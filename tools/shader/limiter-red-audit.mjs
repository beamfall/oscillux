// SPDX-License-Identifier: AGPL-3.0-only
// Red audit of the visual catalog through the frame flash limiter (CORE-0125). Renders each
// bundled visual with beat-lint.mjs's renderer and beat clock (WebGL2 under Playwright Chromium on
// the hardware GPU where there is one, else SwiftShader; 480 x 270, 60 fps, the visual's default palette and params, tonemapped RGBA8).
// Each frame goes through the reference model (limiter-model.mjs, WCAG geometry, bit-identical to
// the GPU passes by conformance/limiter/frame/) and the independent pixel auditor
// (limiter-audit.mjs, WCAG field) runs on both the input and the limiter's output. Per visual it
// reports the most large-area red and luma transitions in any 1 s window, input and output (exit
// 2 when the output exceeds 1 red or 6 luma transitions a second);
// the frames where the model found red over the area limit, on the input and (a second model
// instance) on the limiter's output; the output auditor's red transition frames; and the mean
// and largest held fraction; and the held pixels that took the limiter's last fallback, a mix from
// the previous output (`fromPrev`, limiter-local-hold).
//
// --audio loud replaces beat-lint's clock values with a loud, full-band mix on the same beat:
// spectrum 0.9 falling to 0.68 across the bins plus the kick, bass, mid and treble near full
// scale, as a live rock master drives the mapper. --max-held F fails (exit 3) any visual whose
// mean held fraction of pixels over the run exceeds F, and --max-held-peak F any visual whose
// largest held fraction in one frame exceeds F; held pixels show the input dimmed (the previous
// frame until v0.2.9), so a large held fraction shows as flattened regions and ghosts (CORE-2409,
// CORE-3280); --allow-held id1,id2 reports those visuals over a held budget without failing them,
// and fails any that is within it (a stale entry). --held-only runs the limiter model alone, without the pixel auditors and the
// pattern auditors, for a held-budget check (no red, luma or pattern verdict). --max-luma N fails (exit 4) any visual
// whose own output, before the limiter, makes more than N large-area luma transitions in a second
// or any large-area red transition: a visual should keep within the general flash limit itself
// (WCAG: 3 flashes, so 6 transitions, a second) rather than lean on the limiter, whose holds show
// as flattened regions. --max-pattern-frames N fails (exit 6) any visual whose limiter output
// exceeds N frames with a spatial grating triggering tools/shader/limiter-pattern.mjs. The full
// audit is optional, not part of gate; `make limiter-hold-check` is, and
// `make visual-flash-check` runs the source flash budget.
//
// --release audits the release legs' visual set (manifest.mjs releaseSet) instead of manifests.
// Without --release or manifest paths, the audit defaults to the host bundle (originals merged
// over the catalog); the measured manifests are stated in stdout and report.json.
// With it, --check-safety fails (exit 5) any visual whose measured photosensitivity data exceeds
// the safety block shaders/manifest.json declares for it (manifest.mjs; CORE-3417), or whose
// declared text-safe band is not measured dark and steady, and --write-safety writes the measured
// values into that block (maxFlashHz and maxLuminanceDelta rounded up; textSafeZone the band
// measured dark and steady), for review in the diff. Both render through the shipped present
// pass's tone map, and both fail when any selected visual was not measured over every frame.
//
//   node tools/shader/limiter-red-audit.mjs [manifest.json ... | --release] [--only id1,id2] [--beats 12]
//        [--jobs 6] [--audio lint|loud] [--held-only] [--max-held F] [--max-held-peak F] [--allow-held id1,id2] [--max-luma N] [--max-pattern-frames N] [--out out/limiter-red-audit]
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { lintAudioAt, renderOne, setUp } from './beat-lint.mjs';
import { heldBudgetVerdict } from './held-budget.mjs';
import { loadManifest, loadReleaseSet, mergeVisualSets, RELEASE_CATALOG, RELEASE_ORIGINALS, safetyFields } from './manifest.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string', default: '' },
    only: { type: 'string', default: '' },
    bpm: { type: 'string', default: '120' },
    beats: { type: 'string', default: '12' },
    jobs: { type: 'string', default: '6' },
    audio: { type: 'string', default: 'lint' },
    'max-held': { type: 'string', default: '' },
    'max-held-peak': { type: 'string', default: '' },
    'held-only': { type: 'boolean', default: false },
    'allow-held': { type: 'string', default: '' },
    'max-luma': { type: 'string', default: '' },
    'max-pattern-frames': { type: 'string', default: '' },
    release: { type: 'boolean', default: false },
    'check-safety': { type: 'boolean', default: false },
    'write-safety': { type: 'boolean', default: false },
  },
});
const W = 480, H = 270, FPS = 60, BPM = Number(opts.bpm);
const FRAMES = Math.round(parseInt(opts.beats, 10) * FPS * 60 / BPM);
const OUT = opts.out ? resolve(opts.out) : join(ROOT, 'out', 'limiter-red-audit');
const ONLY = opts.only.split(',').filter(Boolean);
const MAX_HELD = opts['max-held'] === '' ? Infinity : Number(opts['max-held']);
const MAX_HELD_PEAK = opts['max-held-peak'] === '' ? Infinity : Number(opts['max-held-peak']);
const HELD_ONLY = opts['held-only'];
const ALLOW_HELD = opts['allow-held'].split(',').filter(Boolean);
const MAX_LUMA = opts['max-luma'] === '' ? Infinity : Number(opts['max-luma']);
const MAX_PATTERN_FRAMES = opts['max-pattern-frames'] === '' ? Infinity : Number(opts['max-pattern-frames']);
const SAFETY = opts['check-safety'] || opts['write-safety'];
if (SAFETY && !(FRAMES >= FPS)) {
  console.error('limiter-red-audit: safety data needs at least a second of frames (--beats)');
  process.exit(64);
}
if (!['lint', 'loud'].includes(opts.audio) || !(MAX_HELD >= 0) || !(MAX_HELD_PEAK >= 0) || !(MAX_LUMA >= 0) || !(MAX_PATTERN_FRAMES >= 0)) {
  console.error('limiter-red-audit: --audio must be lint or loud, --max-held/--max-held-peak fractions, and --max-luma/--max-pattern-frames counts');
  process.exit(64);
}
if (HELD_ONLY && (SAFETY || Number.isFinite(MAX_LUMA) || Number.isFinite(MAX_PATTERN_FRAMES))) {
  console.error('limiter-red-audit: --held-only measures held pixels only; it takes no safety, --max-luma or --max-pattern-frames');
  process.exit(64);
}
if (opts.release && positionals.length) {
  console.error('limiter-red-audit: --release takes no manifest path arguments');
  process.exit(64);
}
const manifests = positionals.length
  ? positionals
  : [RELEASE_ORIGINALS, RELEASE_CATALOG].map(p => join(ROOT, p));
const displayPath = p => {
  const abs = resolve(p), rel = relative(ROOT, abs);
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel.replaceAll('\\', '/') : abs;
};
const ORIGIN = 'http://limiter-audit.test';
const MODULES = ['limiter-model.mjs', 'limiter-geometry.mjs', 'limiter-audit.mjs', 'limiter-pattern.mjs'];

// In the page: the model and all auditors on every rendered frame.
async function attach({ W, H, heldOnly, safety }) {
  const { createLimiter } = await import('/limiter-model.mjs');
  const { createAuditor } = await import('/limiter-audit.mjs');
  const { createPatternAuditor } = await import('/limiter-pattern.mjs');
  // Over is one flag for every direction: a frame is red-over only where red pixels fire in it too,
  // so luma-only activity is not labelled red (Codex round 14).
  // Red is asked of the grant when it fires now or, with something else firing, changed recently.
  const redOver = st => st.over[2] && (st.asked & 12) !== 0;
  // Safety measures (CORE-3417): the largest change in mean relative luminance of a WCAG field
  // window (a third by a third, at every pixel origin) against each of the frames within the
  // coverage interval before it, and each band's mean relative luminance and frame-to-frame
  // change. Rows come bottom-up from readPixels: the upper band is the last third of the rows.
  const lin = Float64Array.from({ length: 256 }, (_, k) => { const c = k / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  const SPAN = 4, fw = Math.round(W / 3), fh = Math.round(H / 3), R = W + 1;
  // The largest |mean(a) - mean(b)| over every field-sized window, from two summed-area tables.
  function fieldDeltaMax(a, b) {
    let m = 0;
    for (let y = 0; y + fh <= H; y++) {
      for (let x = 0; x + fw <= W; x++) {
        const i0 = y * R + x, i1 = y * R + x + fw, i2 = (y + fh) * R + x, i3 = (y + fh) * R + x + fw;
        const d = Math.abs((a[i3] - a[i1] - a[i2] + a[i0]) - (b[i3] - b[i1] - b[i2] + b[i0]));
        if (d > m) m = d;
      }
    }
    return m / (fw * fh);
  }
  function luminance(px, Y, sum) {
    for (let j = 0, i = 0; j < W * H; j++, i += 4) Y[j] = 0.2126 * lin[px[i]] + 0.7152 * lin[px[i + 1]] + 0.0722 * lin[px[i + 2]];
    for (let y = 0; y < H; y++) {
      let run = 0;
      for (let x = 0; x < W; x++) { run += Y[y * W + x]; sum[(y + 1) * (W + 1) + x + 1] = sum[y * (W + 1) + x + 1] + run; }
    }
    const box = (x, y, w, h) => (sum[(y + h) * (W + 1) + x + w] - sum[y * (W + 1) + x + w] - sum[(y + h) * (W + 1) + x] + sum[y * (W + 1) + x]) / (w * h);
    return { sum, lower: box(0, 0, W, fh), center: box(0, fh, W, fh), upper: box(0, H - fh, W, fh) };
  }
  window.audit = {
    start() {
      const s = { lim: createLimiter({ width: W, height: H }), inA: createAuditor({ width: W, height: H }),
        outA: createAuditor({ width: W, height: H }), outLim: createLimiter({ width: W, height: H }),
        patIn: createPatternAuditor({ width: W, height: H }), patOut: createPatternAuditor({ width: W, height: H }),
        redOver: 0, redOverOut: 0, held: 0, heldMax: 0, heldMaxPx: 0, fromPrev: 0, pixels: W * H, frames: 0,
        Y: new Float64Array(W * H), spare: [], recent: [], prev: null,
        lumaDeltaMax: 0, band: { upper: [0, 0], center: [0, 0], lower: [0, 0] } };
      window.lint.onFrame = px => {
        const r = s.lim.step(px, 1 / 60);
        s.held += r.held / (W * H);
        s.heldMax = Math.max(s.heldMax, r.held / (W * H));
        s.heldMaxPx = Math.max(s.heldMaxPx, r.held);
        s.fromPrev += r.stats.fromPrev;
        s.frames++;
        if (heldOnly) return;
        s.inA.push(px, 1 / 60);
        s.outA.push(r.out, 1 / 60);
        s.patIn.push(px);
        s.patOut.push(r.out);
        if (redOver(r.stats)) s.redOver++;
        const o = s.outLim.step(r.out, 1 / 60).stats;
        if (redOver(o)) s.redOverOut++;
        // The safety measures only when a safety verdict is asked for: the field scan is the
        // slowest step of a frame.
        if (!safety) return;
        const m = luminance(px, s.Y, s.spare.pop() ?? new Float64Array((W + 1) * (H + 1)));
        for (const p of s.recent) s.lumaDeltaMax = Math.max(s.lumaDeltaMax, fieldDeltaMax(m.sum, p.sum));
        s.recent.push(m); if (s.recent.length > SPAN) s.spare.push(s.recent.shift().sum);
        for (const b of ['upper', 'center', 'lower']) {
          s.band[b][0] += m[b];
          if (s.prev) s.band[b][1] += Math.abs(m[b] - s.prev[b]);
        }
        s.prev = m;
      };
      window.audit.state = s;
    },
    finish() {
      const s = window.audit.state;
      window.lint.onFrame = null;
      const held = { heldMean: +(s.held / s.frames).toFixed(4), heldMeanPx: s.held * W * H / s.frames,
        heldMax: +s.heldMax.toFixed(4), heldMaxPx: s.heldMaxPx, fromPrev: s.fromPrev, pixels: s.pixels, frames: s.frames };
      if (heldOnly) {
        const none = { exceedFrames: 0, maxArea: 0, maxAreaOrientation: 'none' };
        return { redIn: 0, redOut: 0, lumaIn: 0, lumaOut: 0, redOverFrames: 0, redOverOutFrames: 0, redOutAt: [],
          ...held, lumaDeltaMax: 0, patternIn: none, patternOut: none };
      }
      return {
        redIn: s.inA.maxPerWindow('red'), redOut: s.outA.maxPerWindow('red'),
        lumaIn: s.inA.maxPerWindow('luma'), lumaOut: s.outA.maxPerWindow('luma'),
        redOverFrames: s.redOver, redOverOutFrames: s.redOverOut,
        redOutAt: [...s.outA.transitions[2], ...s.outA.transitions[3], ...s.outA.transitions[5]].sort((a, b) => a - b),
        ...held,
        lumaDeltaMax: s.lumaDeltaMax,
        bands: Object.fromEntries(Object.entries(s.band).map(([b, [l, d]]) => [b, { mean: l / s.frames, change: d / Math.max(1, s.frames - 1) }])),
        patternIn: s.patIn.summary(),
        patternOut: s.patOut.summary(),
      };
    },
  };
}

// --release: the web visuals the release legs ship (manifest.mjs releaseSet).
function releaseVisuals() {
  return loadReleaseSet(ROOT).visuals.filter(v => v.targets.includes('web')).map(v => ({
    id: v.id, fragment: v.wrapper.wrapGLSL300(v.body, v.imageInput), vertex: v.wrapper.VERTEX_300,
    palette: v.palette, params: v.params, trailDecay: v.trailDecay, overrides: false,
  }));
}

// beat-lint's clock with the levels of a loud master: the same beat, kick, onset and bassImpact,
// every band near full scale.
export function loudAudioAt(fr, bpm) {
  const a = lintAudioAt(fr, bpm);
  const kick = Math.exp(-a.beatPhase * (60000 / bpm) / 120);
  return {
    ...a, amplitude: Math.min(1, 0.85 + 0.2 * kick), level: 0.85, bass: Math.min(1, 0.68 + 0.3 * kick),
    mid: 0.68, treble: 0.6, spectrum: a.spectrum.map((_, i) => Math.min(1, 0.85 * (1 - 0.25 * i / 63) + 0.4 * kick * Math.exp(-i / 10))),
  };
}

// The safety block a visual's measures support (manifest.mjs): flashes are half the luma
// transitions in a second; text sits in the darkest steady band of center and upper, or nowhere.
const TEXT_MEAN = 0.18, TEXT_CHANGE = 0.004;
const steadyBand = (r, b) => r.bands[b].mean <= TEXT_MEAN && r.bands[b].change <= TEXT_CHANGE;
export function measuredSafety(r) {
  const steady = b => steadyBand(r, b);
  const zone = ['center', 'upper'].filter(steady).sort((a, b) => r.bands[a].mean - r.bands[b].mean)[0] ?? 'none';
  return { maxFlashHz: Math.ceil(r.lumaIn / 2), maxRedFlashHz: Math.ceil(r.redIn / 2), maxLuminanceDelta: Math.ceil(r.lumaDeltaMax * 100) / 100, textSafeZone: zone };
}

function safety(results) {
  if (!opts.release) { console.error('limiter-red-audit: --check-safety and --write-safety need --release'); process.exit(64); }
  // Every selected visual measured over every frame, or no safety verdict at all.
  const unmeasured = results.filter(r => r.error || r.frames !== FRAMES);
  for (const r of unmeasured) console.log(`SAFETY ${r.id}: not measured (${r.error ?? `${r.frames} of ${FRAMES} frames`})`);
  if (unmeasured.length) process.exit(5);
  const path = join(ROOT, 'shaders', 'manifest.json');
  const doc = JSON.parse(readFileSync(path, 'utf8'));
  const byId = new Map(results.map(r => [r.id, r]));
  if (opts['write-safety']) {
    const blocks = new Map();
    for (const [id, r] of byId) {
      const block = measuredSafety(r);
      try { safetyFields(block, `${id}.safety`); } catch (e) { console.log(`SAFETY ${e.message}: measured ${JSON.stringify(block)}`); process.exit(5); }
      blocks.set(id, block);
    }
    for (const v of doc.visuals) if (blocks.has(v.id)) v.safety = blocks.get(v.id);
    writeFileSync(path, JSON.stringify(doc, null, 2) + '\n');
    console.log(`wrote measured safety for ${byId.size} visuals to ${path}`);
    return;
  }
  const over = [];
  for (const v of doc.visuals) {
    const r = byId.get(v.id), d = v.safety;
    if (!r) continue;
    const m = measuredSafety(r);
    const zoneOk = d && (d.textSafeZone === 'none' || ((d.textSafeZone === 'upper' || d.textSafeZone === 'center') && steadyBand(r, d.textSafeZone)));
    if (!d || !zoneOk || m.maxFlashHz > d.maxFlashHz || m.maxRedFlashHz > d.maxRedFlashHz || m.maxLuminanceDelta > d.maxLuminanceDelta) over.push(`${v.id}: measured ${JSON.stringify(m)}, declared ${JSON.stringify(d)}`);
  }
  for (const o of over) console.log(`SAFETY ${o}`);
  if (over.length) process.exit(5);
  console.log(`safety: ${byId.size} visuals within their declared photosensitivity data`);
}

async function main() {
  const sets = opts.release ? [releaseVisuals()] : manifests.map(path => {
    const m = loadManifest(path);
    return m.visuals.filter(v => v.targets.includes('web')).map(v => ({
      id: v.id, fragment: m.wrapper.wrapGLSL300(v.body, v.imageInput), vertex: m.wrapper.VERTEX_300,
      palette: v.palette, params: v.params, trailDecay: v.trailDecay, overrides: v.overrides,
    }));
  });
  const merged = mergeVisualSets(sets);
  const unknown = [...ONLY, ...ALLOW_HELD].filter(id => !merged.some(v => v.id === id));
  if (unknown.length) { console.error(`limiter-red-audit: --only or --allow-held names no visual: ${unknown.join(', ')}`); process.exit(64); }
  const visuals = merged.filter(v => !ONLY.length || ONLY.includes(v.id));
  const audio = Array.from({ length: FRAMES }, (_, fr) => (opts.audio === 'loud' ? loudAudioAt : lintAudioAt)(fr, BPM));
  const results = new Array(visuals.length);
  let next = 0, renderer = '';
  const job = async () => {
    const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--mute-audio'] });
    const page = await browser.newPage();
    await page.route(`${ORIGIN}/**`, route => {
      const name = new URL(route.request().url()).pathname.slice(1);
      if (MODULES.includes(name)) {
        return route.fulfill({ contentType: 'text/javascript', body: readFileSync(join(HERE, name), 'utf8') });
      }
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>audit</title>' });
    });
    await page.goto(`${ORIGIN}/`);
    await page.evaluate(setUp, { W, H });
    await page.evaluate(attach, { W, H, heldOnly: HELD_ONLY, safety: SAFETY });
    renderer ||= await page.evaluate(() => {
      const gl = window.lint.gl, ext = gl.getExtension('WEBGL_debug_renderer_info');
      return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    });
    while (next < visuals.length) {
      const i = next++, v = visuals[i];
      await page.evaluate(() => window.audit.start());
      const got = await page.evaluate(renderOne, { v, audio, W, H, FPS, tonemap: SAFETY ? 'present' : 'lint' });
      const r = await page.evaluate(() => window.audit.finish());
      results[i] = got.error ? { id: v.id, error: got.error.split('\n')[0] } : { id: v.id, ...r };
    }
    await browser.close();
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(parseInt(opts.jobs, 10) || 1, visuals.length)) }, job));

  const measuredManifests = opts.release ? [RELEASE_CATALOG, RELEASE_ORIGINALS] : manifests.map(displayPath);
  const manifestLine = opts.release
    ? `release set (${RELEASE_CATALOG} with ${RELEASE_ORIGINALS} overrides)`
    : measuredManifests.join(', ');
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'report.json'), JSON.stringify({
    renderer, manifests: measuredManifests, ...(opts.release ? { release: true } : {}),
    width: W, height: H, bpm: BPM, audio: opts.audio, frames: FRAMES, results,
  }, null, 2));
  const ok = results.filter(r => !r.error);
  for (const r of results) {
    if (r.error) { console.log(`${r.id.padEnd(22)} COMPILE-FAIL ${r.error}`); continue; }
    if (r.redIn || r.redOut || r.redOverFrames) {
      console.log(`${r.id.padEnd(22)} red/s in ${r.redIn} out ${r.redOut}  red-over frames in ${r.redOverFrames} out ${r.redOverOutFrames}  ` +
        `luma/s in ${r.lumaIn} out ${r.lumaOut}  held ${r.heldMean}  from previous ${r.fromPrev}`);
    } else if (r.fromPrev) console.log(`${r.id.padEnd(22)} held ${r.heldMean}  from previous ${r.fromPrev}`);
  }
  console.log(`\nrenderer: ${renderer}`);
  console.log(`manifests: ${manifestLine}`);
  if (SAFETY) safety(results);
  const count = f => ok.filter(f).length;
  console.log(`${results.length} visuals, ${FRAMES} frames each at ${W} x ${H}: ` +
    `${count(r => r.redIn > 0)} show large-area red transitions unlimited (max ${Math.max(0, ...ok.map(r => r.redIn))}/s), ` +
    `${count(r => r.redOut > 0)} after the limiter; ${count(r => r.redOverFrames > 0)} trip the red area gate (${count(r => r.redOverOutFrames > 0)} with the limiter's output); ` +
    `luma over 6 transitions/s: ${count(r => r.lumaIn > 6)} in, ${count(r => r.lumaOut > 6)} out; ` +
    `spatial pattern exceed frames: ${count(r => r.patternIn.exceedFrames > 0)} in, ${count(r => r.patternOut.exceedFrames > 0)} out; ` +
    `${results.length - ok.length} compile failures. Report in ${join(OUT, 'report.json')}`);
  const budgeted = Number.isFinite(MAX_HELD) || Number.isFinite(MAX_HELD_PEAK);
  const held = heldBudgetVerdict(ok, { maxHeld: MAX_HELD, maxHeldPeak: MAX_HELD_PEAK }, budgeted ? ALLOW_HELD.filter(id => visuals.some(v => v.id === id)) : []);
  for (const f of held.allowed) console.log(`${f.id.padEnd(22)} held (allowed by --allow-held) ${f.reason}`);
  for (const f of held.failures) console.log(`${f.id.padEnd(22)} HELD ${f.reason}`);
  for (const id of held.stale) console.log(`${id.padEnd(22)} STALE --allow-held entry: within the held budget, remove it`);
  const overHeld = [...held.failures, ...held.stale];
  if (budgeted) {
    console.log(`${opts.audio} audio: largest mean held fraction ${Math.max(0, ...ok.map(r => r.heldMean))} (budget ${MAX_HELD}), ` +
      `largest held fraction in a frame ${Math.max(0, ...ok.map(r => r.heldMax))} (budget ${MAX_HELD_PEAK})`);
  }
  const flashing = Number.isFinite(MAX_LUMA) ? ok.filter(r => r.lumaIn > MAX_LUMA || r.redIn > 0) : [];
  for (const r of flashing) console.log(`${r.id.padEnd(22)} FLASHES luma/s ${r.lumaIn} red/s ${r.redIn} before the limiter, over --max-luma ${MAX_LUMA} or any red`);
  const overPattern = Number.isFinite(MAX_PATTERN_FRAMES) ? ok.filter(r => r.patternOut.exceedFrames > MAX_PATTERN_FRAMES) : [];
  for (const r of overPattern) {
    console.log(`${r.id.padEnd(22)} PATTERN ${r.patternOut.exceedFrames} frames (maxArea ${r.patternOut.maxArea} ${r.patternOut.maxAreaOrientation}), over --max-pattern-frames ${MAX_PATTERN_FRAMES}`);
  }
  // The limiter's output keeps WCAG's budgets: 1 red and 6 luma transitions a second (exit 2),
  // separately from the stricter source budget of --max-luma (Codex round 16). It is judged
  // before a compile failure's exit, which would hide it (Codex round 17).
  const overBudget = ok.filter(r => r.redOut > 1 || r.lumaOut > 6);
  for (const r of overBudget) console.log(`${r.id.padEnd(22)} OUTPUT red/s ${r.redOut} luma/s ${r.lumaOut}, over 1 red or 6 luma a second`);
  if (overBudget.length) process.exit(2);
  if (results.length > ok.length && (Number.isFinite(MAX_HELD) || Number.isFinite(MAX_HELD_PEAK) || Number.isFinite(MAX_LUMA) || Number.isFinite(MAX_PATTERN_FRAMES))) process.exit(3);
  process.exit(overBudget.length ? 2 : overHeld.length ? 3 : flashing.length ? 4 : overPattern.length ? 6 : 0);
}

await main();
