// SPDX-License-Identifier: AGPL-3.0-only
// Host-agnostic parity and flash analyzer (CORE-0130, ADR-0232 D4). Reads a visual-capture.v1
// manifest (conformance/visual-capture/v1/schema.json, docs/visual-capture.md) and the PNG
// frames beside it, from any host, and judges:
//
//   R3  each frame against the reference frame of the same visual and index
//       (conformance/visual-capture/reference.json, rendered by tools/parity/reference.mjs): the
//       mean absolute RGB difference and the share of RGB values more than overCode codes apart
//       within the recorded tolerance. Judged only when the capture ran the reference input (the
//       same track sha256) at the reference size; otherwise not run, with the reason.
//   R5  large-area transitions with the pixel auditor (tools/shader/limiter-audit.mjs) on two
//       geometries kept distinct: the WCAG 2.3.1 10-degree field (a third by a third of the
//       frame, more than a quarter of it) and the ITU-R BT.1702 displayed-screen area (the whole
//       frame, more than a quarter of it). At most 6 general transitions (3 flashes) in any 1 s
//       window and no red transition, on both.
//   R6  with Reduce Motion on, from settleFrames after it took effect: no general or red
//       large-area transition on either geometry, and the 99th-percentile pixel step in relative
//       luminance within REDUCED_MOTION_MAX_LUMINANCE_STEP (0.04 per 60 Hz frame,
//       docs/visual-uniforms.md) plus one quantisation step.
//   R7  no black frame (every channel at most BLACK_MAX_CODE) and no frozen frame (RGB identical
//       to the frame before) outside the transitions the manifest declares.
//
// It also recomputes the producer's per-second transition counts and black and frozen counts,
// and reports disagreement as a warning: the frames are the evidence, not the counts.
//
//   node tools/parity/analyze.mjs <capture.json> [--reference-dir out/parity-reference]
//        [--reference conformance/visual-capture/reference.json] [--settle-frames 30] [--json FILE]
//
// Exits 0 when every judged requirement passes, 1 when one fails, 2 when the manifest or a frame
// is invalid.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createAuditor } from '../shader/limiter-audit.mjs';
import { schemaErrors } from '../shader/passes.mjs';
import { LUMA, srgbDecode } from '../shader/present-model.mjs';
import { decodePng } from './png.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SCHEMA_PATH = join(ROOT, 'conformance', 'visual-capture', 'v1', 'schema.json');
export const REFERENCE_PATH = join(ROOT, 'conformance', 'visual-capture', 'reference.json');
export const REFERENCE_DIR = join(ROOT, 'out', 'parity-reference');

/** ADR-0232 R3's starting tolerance; reference.json records the calibrated one. */
export const DEFAULT_TOLERANCE = Object.freeze({ meanAbs: 2 / 255, overCode: 16, overShare: 0.005 });
/** R5: large-area transitions in any 1 s window (two make a flash) and red transitions. */
export const FLASH_LIMITS = Object.freeze({ general: 6, red: 0 });
export const GEOMETRIES = Object.freeze({
  wcag: Object.freeze({ field: { fw: 1 / 3, fh: 1 / 3 }, fraction: 0.25 }),
  bt1702: Object.freeze({ field: { fw: 1, fh: 1 }, fraction: 0.25 }),
});
export const BLACK_MAX_CODE = 2;
export const REDUCED_MOTION_MAX_LUMINANCE_STEP = 0.04;
export const REDUCED_MOTION_SETTLE_FRAMES = 30;
const LUMA_KINDS = [0, 1, 4];
const RED_KINDS = [2, 3, 5];

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const LINEAR = Float64Array.from({ length: 256 }, (_, c) => srgbDecode(c / 255));
const round = (v, n = 6) => +v.toFixed(n);

/** Schema errors plus the rules JSON Schema cannot state. */
export function captureErrors(manifest, schema = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8'))) {
  const errors = schemaErrors(schema, manifest);
  if (errors.length) return errors;
  const n = manifest.frames.length;
  const rm = manifest.reduceMotion;
  if (rm.enabled && rm.fromFrame === undefined) errors.push('$.reduceMotion.fromFrame: required when enabled');
  if (rm.fromFrame !== undefined && rm.fromFrame >= n) errors.push(`$.reduceMotion.fromFrame: past the last frame (${n})`);
  manifest.transitions.forEach((t, i) => {
    if (t.fromFrame >= n) errors.push(`$.transitions[${i}].fromFrame: past the last frame (${n})`);
  });
  const files = new Set();
  manifest.frames.forEach((f, i) => {
    if (files.has(f.file)) errors.push(`$.frames[${i}].file: ${f.file} repeats`);
    files.add(f.file);
  });
  return errors;
}

/** Reads and checks every frame: its sha256 and the manifest's size. Returns RGBA arrays. */
export function readFrames(manifest, dir) {
  const { width, height } = manifest.device;
  return manifest.frames.map((f, i) => {
    const bytes = readFileSync(join(dir, f.file));
    const got = sha256(bytes);
    if (got !== f.sha256) throw new Error(`frame ${i} (${f.file}): sha256 ${got} is not the recorded ${f.sha256}`);
    const png = decodePng(bytes);
    if (png.width !== width || png.height !== height) {
      throw new Error(`frame ${i} (${f.file}): ${png.width}x${png.height}, the manifest says ${width}x${height}`);
    }
    return png.data;
  });
}

/** Presentation time of each frame in seconds, the first at 0. */
export function frameTimes(dts) {
  const t = [0];
  for (let i = 1; i < dts.length; i++) t.push(t[i - 1] + dts[i - 1]);
  return t;
}

/** Counts of `frames` in each whole second of `times` (the last second may be partial). */
export function perSecond(frames, times) {
  const out = new Array(Math.floor(times[times.length - 1] + 1e-9) + 1).fill(0);
  for (const f of frames) out[Math.floor(times[f] + 1e-9)]++;
  return out;
}

/**
 * Large-area transitions of the frames on one geometry: frame indices per channel, and the most in
 * any 1 s window. Each frame is pushed with the time since the one before it.
 */
export function flashTransitions(frames, dts, width, height, geometry) {
  const audit = createAuditor({ width, height, field: geometry.field, fraction: geometry.fraction });
  frames.forEach((px, i) => audit.push(px, i === 0 ? 0 : dts[i - 1]));
  const pick = kinds => kinds.flatMap(k => audit.transitions[k]).sort((a, b) => a - b);
  return {
    general: pick(LUMA_KINDS), red: pick(RED_KINDS),
    maxGeneral: audit.maxPerWindow('luma', 1), maxRed: audit.maxPerWindow('red', 1),
  };
}

function rgbEqual(a, b) {
  for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) return false;
  return true;
}
function isBlack(px) {
  for (let i = 0; i < px.length; i += 4) {
    if (px[i] > BLACK_MAX_CODE || px[i + 1] > BLACK_MAX_CODE || px[i + 2] > BLACK_MAX_CODE) return false;
  }
  return true;
}

/** Black and frozen frame indices, all and outside the declared transitions. */
export function blackAndFrozen(frames, transitions = []) {
  const inside = i => transitions.some(t => i >= t.fromFrame && i < t.fromFrame + t.frames);
  const black = [], frozen = [];
  frames.forEach((px, i) => {
    if (isBlack(px)) black.push(i);
    if (i > 0 && rgbEqual(px, frames[i - 1])) frozen.push(i);
  });
  return { black, frozen, blackOutside: black.filter(i => !inside(i)), frozenOutside: frozen.filter(i => !inside(i)) };
}

/** R3 measures of one frame against its reference: mean |d| over RGB (0..1) and share over overCode. */
export function frameDiff(a, b, overCode = DEFAULT_TOLERANCE.overCode) {
  if (a.length !== b.length) throw new Error('frameDiff: frames differ in size');
  let sum = 0, over = 0;
  for (let i = 0; i < a.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(a[i + c] - b[i + c]);
      sum += d;
      if (d > overCode) over++;
    }
  }
  const n = (a.length / 4) * 3;
  return { meanAbs: sum / n / 255, overShare: over / n };
}

/** The 99th-percentile per-pixel relative-luminance step from a to b. */
export function lumaStepP99(a, b) {
  const steps = new Float64Array(a.length / 4);
  for (let i = 0, j = 0; i < a.length; i += 4, j++) {
    const ya = LUMA[0] * LINEAR[a[i]] + LUMA[1] * LINEAR[a[i + 1]] + LUMA[2] * LINEAR[a[i + 2]];
    const yb = LUMA[0] * LINEAR[b[i]] + LUMA[1] * LINEAR[b[i + 1]] + LUMA[2] * LINEAR[b[i + 2]];
    steps[j] = Math.abs(yb - ya);
  }
  steps.sort();
  return steps[Math.min(steps.length - 1, Math.floor(0.99 * steps.length))];
}

/** The reference capture of a visual: its manifest, frames and tolerance, or a reason it is absent. */
export function loadReference(visualId, { referencePath = REFERENCE_PATH, referenceDir = REFERENCE_DIR } = {}) {
  if (!existsSync(referencePath)) return { reason: `no reference manifest at ${referencePath}` };
  const ref = JSON.parse(readFileSync(referencePath, 'utf8'));
  const entry = ref.visuals?.[visualId];
  if (!entry) return { reason: `visual ${visualId} has no reference frames` };
  const manifestPath = join(referenceDir, visualId, 'capture.json');
  if (!existsSync(manifestPath)) return { reason: `reference frames not rendered: run make parity-reference (${manifestPath})` };
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const want = entry.frames;
  const got = manifest.frames.map(f => f.sha256);
  if (want.length !== got.length || want.some((h, i) => h !== got[i])) {
    return { reason: `rendered reference frames of ${visualId} differ from reference.json: rerun make parity-reference` };
  }
  return { manifest, frames: readFrames(manifest, dirname(manifestPath)), tolerance: ref.tolerance, track: ref.track };
}

/**
 * Judges one capture. `frames` are its RGBA arrays (readFrames); `reference` is loadReference's
 * result or null to skip R3. Returns { requirements: { R3, R5, R6, R7 }, measures, warnings }.
 */
export function analyze(manifest, frames, { reference = null, settleFrames = REDUCED_MOTION_SETTLE_FRAMES } = {}) {
  const { width, height } = manifest.device;
  const dts = manifest.frames.map(f => f.dt);
  const times = frameTimes(dts);
  const warnings = [];
  const requirements = {};

  // R5, on both geometries.
  const flashes = {};
  for (const [name, geometry] of Object.entries(GEOMETRIES)) {
    const t = flashTransitions(frames, dts, width, height, geometry);
    flashes[name] = {
      transitions: t,
      maxGeneral: t.maxGeneral,
      maxRed: t.maxRed,
      perSecond: { general: perSecond(t.general, times), red: perSecond(t.red, times) },
    };
  }
  const r5fail = Object.entries(flashes).filter(([, f]) => f.maxGeneral > FLASH_LIMITS.general || f.maxRed > FLASH_LIMITS.red);
  requirements.R5 = {
    status: r5fail.length ? 'fail' : 'pass',
    detail: Object.entries(flashes).map(([n, f]) => `${n}: general ${f.maxGeneral}/s (limit ${FLASH_LIMITS.general}), red ${f.maxRed}/s (limit 0)`).join('; '),
  };
  const own = manifest.flashTransitions;
  const ours = flashes.wcag.perSecond;
  const sameCounts = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  if (!sameCounts(own.general, ours.general) || !sameCounts(own.red, ours.red)) {
    warnings.push(`producer flash counts general ${JSON.stringify(own.general)} red ${JSON.stringify(own.red)} differ from the frames' WCAG-field counts general ${JSON.stringify(ours.general)} red ${JSON.stringify(ours.red)}`);
  }

  // R7.
  const bf = blackAndFrozen(frames, manifest.transitions);
  requirements.R7 = {
    status: bf.blackOutside.length || bf.frozenOutside.length ? 'fail' : 'pass',
    detail: `black ${bf.black.length} (${bf.blackOutside.length} outside transitions${bf.blackOutside.length ? `: ${bf.blackOutside.slice(0, 8).join(', ')}` : ''}), `
      + `frozen ${bf.frozen.length} (${bf.frozenOutside.length} outside transitions${bf.frozenOutside.length ? `: ${bf.frozenOutside.slice(0, 8).join(', ')}` : ''})`,
  };
  if (manifest.blackFrames !== bf.black.length || manifest.frozenFrames !== bf.frozen.length) {
    warnings.push(`producer counts black ${manifest.blackFrames}, frozen ${manifest.frozenFrames}; the frames show black ${bf.black.length}, frozen ${bf.frozen.length}`);
  }

  // R6.
  const rm = manifest.reduceMotion;
  let stepMax = null;
  if (!rm.enabled) {
    requirements.R6 = { status: 'not-run', detail: 'Reduce Motion off in this capture' };
  } else {
    const from = rm.fromFrame + settleFrames;
    if (from >= frames.length) {
      requirements.R6 = { status: 'not-run', detail: `capture ends before the settle bound (frame ${from} of ${frames.length})` };
    } else {
      const late = Object.entries(flashes).map(([n, f]) => [n, f.transitions.general.filter(i => i >= from).length,
        f.transitions.red.filter(i => i >= from).length]);
      stepMax = 0;
      let stepOver = null;
      for (let i = Math.max(from, 1); i < frames.length; i++) {
        const step = lumaStepP99(frames[i - 1], frames[i]);
        const limit = REDUCED_MOTION_MAX_LUMINANCE_STEP * dts[i - 1] * 60 + LINEAR[255] - LINEAR[254];
        stepMax = Math.max(stepMax, step);
        if (step > limit && stepOver === null) stepOver = i;
      }
      const flashBad = late.some(([, g, r]) => g > 0 || r > 0);
      requirements.R6 = {
        status: flashBad || stepOver !== null ? 'fail' : 'pass',
        detail: `from frame ${from}: ${late.map(([n, g, r]) => `${n} general ${g}, red ${r}`).join('; ')}; `
          + `p99 luminance step max ${round(stepMax, 4)}${stepOver !== null ? ` (over the bound first at frame ${stepOver})` : ''}`,
      };
    }
  }

  // R3.
  let parity = null;
  if (!reference) {
    requirements.R3 = { status: 'not-run', detail: 'no reference given' };
  } else if (reference.reason) {
    requirements.R3 = { status: 'not-run', detail: reference.reason };
  } else if (reference.manifest.track.sha256 !== manifest.track.sha256) {
    requirements.R3 = { status: 'not-run', detail: `capture input ${manifest.track.id} is not the reference input ${reference.manifest.track.id}` };
  } else if (reference.manifest.device.width !== width || reference.manifest.device.height !== height) {
    requirements.R3 = { status: 'not-run', detail: `capture is ${width}x${height}, the reference ${reference.manifest.device.width}x${reference.manifest.device.height}` };
  } else {
    const tol = { ...DEFAULT_TOLERANCE, ...reference.tolerance };
    const n = Math.min(frames.length, reference.frames.length);
    parity = [];
    for (let i = 0; i < n; i++) parity.push(frameDiff(frames[i], reference.frames[i], tol.overCode));
    const bad = parity.map((d, i) => [i, d]).filter(([, d]) => d.meanAbs > tol.meanAbs || d.overShare > tol.overShare);
    const worst = parity.reduce((w, d) => ({ meanAbs: Math.max(w.meanAbs, d.meanAbs), overShare: Math.max(w.overShare, d.overShare) }), { meanAbs: 0, overShare: 0 });
    requirements.R3 = {
      status: bad.length ? 'fail' : n < reference.frames.length ? 'fail' : 'pass',
      detail: `${n} of ${reference.frames.length} reference frames; worst mean ${round(worst.meanAbs * 255, 3)}/255 `
        + `(limit ${round(tol.meanAbs * 255, 3)}), worst share over ${tol.overCode} ${round(worst.overShare, 5)} (limit ${tol.overShare})`
        + (bad.length ? `; over at frames ${bad.map(([i]) => i).join(', ')}` : '')
        + (n < reference.frames.length ? '; capture shorter than the reference' : ''),
    };
  }

  return {
    requirements,
    warnings,
    measures: {
      flashes: Object.fromEntries(Object.entries(flashes).map(([n, f]) => [n, { maxGeneral: f.maxGeneral, maxRed: f.maxRed, perSecond: f.perSecond }])),
      black: bf.black, frozen: bf.frozen,
      reduceMotionStepMax: stepMax === null ? null : round(stepMax),
      parity: parity && parity.map(d => ({ meanAbs: round(d.meanAbs), overShare: round(d.overShare) })),
      gpuMs: manifest.gpuMs,
    },
  };
}

async function main() {
  const { values: opts, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      reference: { type: 'string', default: REFERENCE_PATH },
      'reference-dir': { type: 'string', default: REFERENCE_DIR },
      'settle-frames': { type: 'string', default: String(REDUCED_MOTION_SETTLE_FRAMES) },
      json: { type: 'string', default: '' },
    },
  });
  if (positionals.length !== 1) {
    console.error('usage: analyze.mjs <capture.json> [--reference FILE] [--reference-dir DIR] [--settle-frames N] [--json FILE]');
    process.exit(64);
  }
  const path = resolve(positionals[0]);
  let manifest, frames;
  try {
    manifest = JSON.parse(readFileSync(path, 'utf8'));
    const errors = captureErrors(manifest);
    if (errors.length) throw new Error(`invalid visual-capture.v1 manifest:\n  ${errors.join('\n  ')}`);
    frames = readFrames(manifest, dirname(path));
  } catch (e) {
    console.error(`analyze: ${path}: ${e.message}`);
    process.exit(2);
  }
  const reference = loadReference(manifest.visual.id, { referencePath: resolve(opts.reference), referenceDir: resolve(opts['reference-dir']) });
  const report = analyze(manifest, frames, { reference, settleFrames: Number(opts['settle-frames']) });
  console.log(`${manifest.visual.id} on ${manifest.host.name} (${manifest.device.gpu}), ${frames.length} frames`);
  for (const [r, v] of Object.entries(report.requirements)) console.log(`  ${r} ${v.status.toUpperCase()}: ${v.detail}`);
  for (const w of report.warnings) console.log(`  warning: ${w}`);
  if (opts.json) writeFileSync(opts.json, JSON.stringify({ capture: path, ...report }, null, 2) + '\n');
  process.exit(Object.values(report.requirements).some(v => v.status === 'fail') ? 1 : 0);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
