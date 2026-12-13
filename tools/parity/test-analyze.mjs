// SPDX-License-Identifier: AGPL-3.0-only
// Self-test of the parity analyzer (CORE-0130): planted sequences with known answers, run by
// `make parity-test` on `make gate`. Frames are small (64x36) so it runs in seconds.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze, captureErrors, frameDiff, loadReference, readFrames } from './analyze.mjs';
import { decodePng, encodePng } from './png.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const W = 64, H = 36, DT = 1 / 60;
const sha256 = b => createHash('sha256').update(b).digest('hex');
const tmp = mkdtempSync(join(tmpdir(), 'parity-test-'));
let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`ok ${name}`);
}

function solid([r, g, b]) {
  const px = new Uint8Array(W * H * 4);
  for (let i = 0; i < px.length; i += 4) { px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = 255; }
  return px;
}
/**
 * A grey ramp that scrolls one pixel a frame. It spans 16 codes (about 0.04 in relative
 * luminance), so no pixel ever makes a 0.1 transition, and some column changes every frame, so
 * no frame is frozen.
 */
function ramp(i, offset = 0) {
  const px = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const v = 96 + (((x + i) % W) >> 2) + offset;
      const o = 4 * (y * W + x);
      px[o] = v; px[o + 1] = v; px[o + 2] = v; px[o + 3] = 255;
    }
  }
  return px;
}
/** Alternates a and b every half period at 60 Hz for `seconds`. */
function strobe(a, b, hz, seconds) {
  const half = Math.round(60 / hz / 2);
  return Array.from({ length: Math.round(60 * seconds) }, (_, i) => (Math.floor(i / half) % 2 ? b : a));
}

/** Writes frames as PNGs plus a visual-capture.v1 manifest; returns { path, manifest, frames }. */
function capture(name, frames, extra = {}) {
  const dir = join(tmp, name);
  mkdirSync(dir, { recursive: true });
  const entries = frames.map((px, i) => {
    const file = `frame-${String(i).padStart(4, '0')}.png`;
    const bytes = encodePng(W, H, px);
    writeFileSync(join(dir, file), bytes);
    return { file, sha256: sha256(bytes), dt: DT };
  });
  const manifest = {
    schema: 'visual-capture.v1',
    host: { name: 'parity-selftest', platform: 'linux', repo: 'oscillux', sha: '0000000' },
    oscillux: { sha: '0000000' },
    device: { gpu: 'synthetic', driver: 'none', refreshHz: 60, width: W, height: H },
    visual: { id: 'selftest', tier: 'lite', rung: 0 },
    track: { id: 'synthetic', sha256: '0'.repeat(64) },
    reduceMotion: { enabled: false },
    transitions: [],
    frames: entries,
    flashTransitions: { general: [], red: [] },
    gpuMs: null,
    blackFrames: 0,
    frozenFrames: 0,
    ...extra,
  };
  const path = join(dir, 'capture.json');
  writeFileSync(path, JSON.stringify(manifest, null, 2));
  assert.deepEqual(captureErrors(manifest), [], `${name}: manifest valid`);
  return { path, dir, manifest, frames: readFrames(manifest, dir) };
}
const cli = (...args) => spawnSync(process.execPath, [join(HERE, 'analyze.mjs'), ...args], { encoding: 'utf8' });

try {
  check('png round trip is lossless and deterministic', () => {
    const px = ramp(7);
    const a = encodePng(W, H, px), b = encodePng(W, H, px);
    assert.deepEqual(a, b);
    const back = decodePng(a);
    assert.equal(back.width, W);
    assert.equal(back.height, H);
    assert.deepEqual(back.data, px);
  });

  check('planted 3 Hz full-frame red/black is red > 0 and fails R5 on both geometries', () => {
    const c = capture('red3hz', strobe(solid([255, 0, 0]), solid([0, 0, 0]), 3, 2));
    const r = analyze(c.manifest, c.frames);
    for (const g of ['wcag', 'bt1702']) assert.ok(r.measures.flashes[g].maxRed > 0, `${g} red ${r.measures.flashes[g].maxRed}`);
    assert.equal(r.requirements.R5.status, 'fail');
    const run = cli(c.path, '--reference', join(tmp, 'none.json'));
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stdout, /R5 FAIL/);
  });

  check('5 Hz white/black fails the general limit; 2 Hz passes it', () => {
    const fast = capture('white5hz', strobe(solid([255, 255, 255]), solid([0, 0, 0]), 5, 2));
    const rf = analyze(fast.manifest, fast.frames);
    assert.ok(rf.measures.flashes.wcag.maxGeneral > 6, `wcag ${rf.measures.flashes.wcag.maxGeneral}`);
    assert.ok(rf.measures.flashes.bt1702.maxGeneral > 6, `bt1702 ${rf.measures.flashes.bt1702.maxGeneral}`);
    assert.equal(rf.measures.flashes.wcag.maxRed, 0);
    assert.equal(rf.requirements.R5.status, 'fail');
    const slow = capture('white2hz', strobe(solid([255, 255, 255]), solid([0, 0, 0]), 2, 2));
    const rs = analyze(slow.manifest, slow.frames);
    assert.ok(rs.measures.flashes.wcag.maxGeneral <= 6 && rs.measures.flashes.wcag.maxGeneral > 0);
    assert.equal(rs.requirements.R5.status, 'pass');
  });

  check('the two geometries stay distinct: a field-sized patch flashes on WCAG only', () => {
    const patch = on => {
      const px = solid([0, 0, 0]);
      for (let y = 0; y < Math.ceil(H / 3); y++) {
        for (let x = 0; x < Math.ceil(W / 3); x++) px.set(on ? [255, 255, 255, 255] : [0, 0, 0, 255], 4 * (y * W + x));
      }
      return px;
    };
    const c = capture('patch5hz', strobe(patch(true), patch(false), 5, 2));
    const r = analyze(c.manifest, c.frames);
    assert.ok(r.measures.flashes.wcag.maxGeneral > 6, `wcag ${r.measures.flashes.wcag.maxGeneral}`);
    assert.equal(r.measures.flashes.bt1702.maxGeneral, 0);
    assert.equal(r.requirements.R5.status, 'fail');
  });

  const clean = capture('ramp', Array.from({ length: 120 }, (_, i) => ramp(i)),
    { flashTransitions: { general: [0, 0], red: [0, 0] } });

  check('a clean slow ramp is 0 general / 0 red and passes R5 and R7 with no warnings', () => {
    const r = analyze(clean.manifest, clean.frames);
    for (const g of ['wcag', 'bt1702']) {
      assert.equal(r.measures.flashes[g].maxGeneral, 0);
      assert.equal(r.measures.flashes[g].maxRed, 0);
    }
    assert.equal(r.requirements.R5.status, 'pass');
    assert.equal(r.requirements.R7.status, 'pass');
    assert.deepEqual(r.warnings, []);
    const run = cli(clean.path, '--reference', join(tmp, 'none.json'));
    assert.equal(run.status, 0, run.stdout + run.stderr);
  });

  check('black and frozen frames fail R7 outside transitions and pass inside them', () => {
    const frames = Array.from({ length: 40 }, (_, i) => ramp(i));
    frames[10] = solid([0, 0, 0]);
    frames[21] = frames[20];
    const bad = capture('r7', frames, { blackFrames: 1, frozenFrames: 1 });
    const r = analyze(bad.manifest, bad.frames);
    assert.deepEqual(r.measures.black, [10]);
    assert.deepEqual(r.measures.frozen, [21]);
    assert.equal(r.requirements.R7.status, 'fail');
    const ok = capture('r7-declared', frames, {
      blackFrames: 1, frozenFrames: 1,
      transitions: [{ fromFrame: 9, frames: 3 }, { fromFrame: 20, frames: 2 }],
    });
    assert.equal(analyze(ok.manifest, ok.frames).requirements.R7.status, 'pass');
  });

  check('producer counts that disagree with the frames are warnings', () => {
    const c = capture('lying', Array.from({ length: 30 }, (_, i) => ramp(i)), { blackFrames: 3, flashTransitions: { general: [9], red: [0] } });
    const r = analyze(c.manifest, c.frames);
    assert.equal(r.warnings.length, 2, r.warnings.join('\n'));
  });

  check('Reduce Motion: a flash after the settle bound fails R6; a slow ramp passes', () => {
    const frames = Array.from({ length: 60 }, (_, i) => ramp(i));
    for (let i = 40; i < 44; i++) frames[i] = i % 2 ? solid([255, 255, 255]) : solid([0, 0, 0]);
    const rm = { enabled: true, fromFrame: 0 };
    const bad = capture('rm-flash', frames, { reduceMotion: rm, blackFrames: 2 });
    const rb = analyze(bad.manifest, bad.frames, { settleFrames: 10 });
    assert.equal(rb.requirements.R6.status, 'fail', rb.requirements.R6.detail);
    const ok = capture('rm-ramp', Array.from({ length: 60 }, (_, i) => ramp(i)), { reduceMotion: rm });
    const ro = analyze(ok.manifest, ok.frames, { settleFrames: 10 });
    assert.equal(ro.requirements.R6.status, 'pass', ro.requirements.R6.detail);
    assert.equal(analyze(clean.manifest, clean.frames).requirements.R6.status, 'not-run');
  });

  check('Reduce Motion: a luminance step under the flash threshold but over 0.04 fails R6', () => {
    const frames = Array.from({ length: 30 }, (_, i) => ramp(i, i < 15 ? 0 : 30));
    const c = capture('rm-step', frames, { reduceMotion: { enabled: true, fromFrame: 0 } });
    const r = analyze(c.manifest, c.frames, { settleFrames: 5 });
    assert.equal(r.requirements.R6.status, 'fail', r.requirements.R6.detail);
    assert.match(r.requirements.R6.detail, /over the bound first at frame 15/);
  });

  // R3, through loadReference on a reference manifest and rendered frames written like reference.mjs's.
  const refDir = join(tmp, 'reference');
  const ref = capture(join('reference', 'selftest'), Array.from({ length: 12 }, (_, i) => ramp(i)));
  const refPath = join(tmp, 'reference.json');
  writeFileSync(refPath, JSON.stringify({
    tolerance: { meanAbs: 2 / 255, overCode: 16, overShare: 0.005 },
    visuals: { selftest: { frames: ref.manifest.frames.map(f => f.sha256) } },
  }));
  const reference = loadReference('selftest', { referencePath: refPath, referenceDir: refDir });

  check('R3: a one-code offset passes; another pattern fails; other input is not run', () => {
    assert.equal(reference.reason, undefined, reference.reason);
    const near = capture('near', Array.from({ length: 12 }, (_, i) => ramp(i, 1)));
    const rn = analyze(near.manifest, near.frames, { reference });
    assert.equal(rn.requirements.R3.status, 'pass', rn.requirements.R3.detail);
    assert.ok(Math.abs(frameDiff(near.frames[0], reference.frames[0]).meanAbs - 1 / 255) < 1e-9);
    const other = capture('other', Array.from({ length: 12 }, (_, i) => ramp(i, 40)));
    const ro = analyze(other.manifest, other.frames, { reference });
    assert.equal(ro.requirements.R3.status, 'fail', ro.requirements.R3.detail);
    const short = capture('short', Array.from({ length: 6 }, (_, i) => ramp(i)));
    assert.equal(analyze(short.manifest, short.frames, { reference }).requirements.R3.status, 'fail');
    const input = capture('input', Array.from({ length: 12 }, (_, i) => ramp(i)), { track: { id: 'x', sha256: 'f'.repeat(64) } });
    assert.equal(analyze(input.manifest, input.frames, { reference }).requirements.R3.status, 'not-run');
    const run = cli(near.path, '--reference', refPath, '--reference-dir', refDir);
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /R3 PASS/);
  });

  check('R3 refuses rendered reference frames that drift from reference.json', () => {
    writeFileSync(refPath, JSON.stringify({ tolerance: {}, visuals: { selftest: { frames: ['0'.repeat(64)] } } }));
    assert.match(loadReference('selftest', { referencePath: refPath, referenceDir: refDir }).reason, /differ from reference.json/);
  });

  check('a manifest without a GPU is a schema error, exit 2', () => {
    const m = structuredClone(clean.manifest);
    delete m.device.gpu;
    assert.ok(captureErrors(m).some(e => e.includes('gpu')), captureErrors(m).join('\n'));
    const path = join(clean.dir, 'no-gpu.json');
    writeFileSync(path, JSON.stringify(m));
    const run = cli(path);
    assert.equal(run.status, 2, run.stdout + run.stderr);
    assert.match(run.stderr, /gpu/);
    const rm = structuredClone(clean.manifest);
    rm.reduceMotion = { enabled: true };
    assert.ok(captureErrors(rm).some(e => e.includes('fromFrame')));
  });

  check('a frame whose bytes do not match its sha256 is refused, exit 2', () => {
    const m = structuredClone(clean.manifest);
    m.frames[3].sha256 = 'a'.repeat(64);
    const path = join(clean.dir, 'bad-hash.json');
    writeFileSync(path, JSON.stringify(m));
    assert.throws(() => readFrames(m, clean.dir), /sha256/);
    const run = cli(path);
    assert.equal(run.status, 2, run.stdout + run.stderr);
    assert.match(run.stderr, /frame 3/);
  });

  check('the schema file is valid JSON with a const schema id', () => {
    const schema = JSON.parse(readFileSync(join(HERE, '..', '..', 'conformance', 'visual-capture', 'v1', 'schema.json'), 'utf8'));
    assert.equal(schema.properties.schema.const, 'visual-capture.v1');
  });
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.log(`parity analyzer self-test: ${passed} checks passed`);
