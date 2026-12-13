// SPDX-License-Identifier: AGPL-3.0-only
// The visual content rule (CORE-3280, docs/shader-toolchain.md "Visual content rule") without a
// browser: the shared library helpers atLuma and constant-luminance peakWhite, through a JS mirror
// pinned to their GLSL text; no visual keeps its own copy of atLuma; the held-pixel budget of
// limiter-red-audit.mjs (held-budget.mjs); and `make limiter-hold-check` running that budget over
// every visual rather than one (CORE-2670).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { heldBudgetFailures, heldBudgetVerdict } from './held-budget.mjs';

const root = new URL('../../', import.meta.url);
const read = p => readFileSync(new URL(p, root), 'utf8');
const library = read('shaders/library.glsl');

// The text of a top-level GLSL function: its signature line through the closing brace at column 0.
function glslFunction(src, signature) {
  const at = src.indexOf(`\n${signature} {\n`);
  assert.ok(at >= 0, `shaders/library.glsl defines ${signature}`);
  return src.slice(at + 1, src.indexOf('\n}\n', at) + 3);
}

// The mirror below follows these exact bodies; edit both together.
const ATLUMA_GLSL = `vec3 atLuma(vec3 c, float y) {
    c = max(c, vec3(0.0));
    vec3 c1 = c / max(max(c.r, c.g), max(c.b, 1e-4));
    float l1 = luma(c1);
    if (l1 >= y) return c1 * (y / max(l1, 1e-4));
    return mix(c1, vec3(1.0), saturate((y - l1) / max(1.0 - l1, 1e-4))) * max(y, 1.0);
}
`;
const PEAKWHITE_GLSL = `vec3 peakWhite(vec3 col, float peak) {
    // vec3(2.6, 2.35, 2.10) scaled to unit Rec.709 luminance
    const vec3 WARM_WHITE = vec3(1.0901, 0.98528, 0.88047);
    return mix(col, WARM_WHITE * luma(col), saturate(peak));
}
`;

const f32 = Math.fround;
const luma = c => f32(f32(0.2126 * c[0]) + f32(0.7152 * c[1]) + f32(0.0722 * c[2]));
const mix = (a, b, t) => a.map((x, i) => f32(x + (b[i] - x) * t));
const saturate = x => Math.min(1, Math.max(0, x));
function atLuma(c, y) {
  c = c.map(x => Math.max(x, 0));
  const m = Math.max(Math.max(c[0], c[1]), Math.max(c[2], 1e-4));
  const c1 = c.map(x => f32(x / m));
  const l1 = luma(c1);
  if (l1 >= y) return c1.map(x => f32(x * (y / Math.max(l1, 1e-4))));
  return mix(c1, [1, 1, 1], saturate((y - l1) / Math.max(1 - l1, 1e-4))).map(x => f32(x * Math.max(y, 1)));
}
const WARM_WHITE = [1.0901, 0.98528, 0.88047];
const peakWhite = (col, peak) => mix(col, WARM_WHITE.map(w => w * luma(col)), saturate(peak));

// A fixed pseudo-random sequence, so the run is reproducible.
let seed = 0x2c1b3c6d;
const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const colours = [[0, 0, 0], [1, 1, 1], [1, 0, 0], [0, 0, 1], [0.2, -0.3, 0.9], [3, 2, 1]];
for (let i = 0; i < 400; i++) colours.push([rand() * 1.4 - 0.2, rand() * 1.4 - 0.2, rand() * 1.4 - 0.2]);

test('the library atLuma and peakWhite are the bodies the mirror follows', () => {
  assert.equal(glslFunction(library, 'vec3 atLuma(vec3 c, float y)'), ATLUMA_GLSL);
  assert.equal(glslFunction(library, 'vec3 peakWhite(vec3 col, float peak)'), PEAKWHITE_GLSL);
  // luma is defined before the helpers that call it
  assert.ok(library.indexOf('float luma(vec3 c)') < library.indexOf('vec3 atLuma('));
  const l = 0.2126 * 2.6 + 0.7152 * 2.35 + 0.0722 * 2.10;
  WARM_WHITE.forEach((w, i) => assert.ok(Math.abs(w - [2.6, 2.35, 2.10][i] / l) < 1e-4, 'WARM_WHITE is the old warm white at unit luminance'));
});

test('atLuma lands on the target luminance, in gamut, with the hue kept', () => {
  for (const c of colours) {
    for (const y of [0, 0.02, 0.1, 0.13, 0.3, 0.5, 0.8, 1]) {
      const out = atLuma(c, y);
      assert.ok(Math.abs(luma(out) - y) < 1e-5, `luma(atLuma(${c}, ${y})) = ${luma(out)}`);
      for (const x of out) assert.ok(x >= -1e-6 && x <= 1 + 1e-5, `atLuma(${c}, ${y}) = ${out} in gamut`);
      // the hue: the order of the (non-negative) channels is kept
      const p = c.map(x => Math.max(x, 0));
      for (const [a, b] of [[0, 1], [1, 2], [0, 2]]) {
        if (p[a] > p[b] + 1e-3 && y < 1 - 1e-3) assert.ok(out[a] >= out[b] - 1e-6, `atLuma(${c}, ${y}) keeps channel order`);
      }
    }
  }
});

test('atLuma past white scales white to y: continuous at 1, no channel overtakes the dominant one', () => {
  for (const c of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.9, 0.3, 0.1], [0.2, 0.4, 1.5]]) {
    const dom = c.indexOf(Math.max(...c));
    for (const y of [0.5, 1.0, 1.5]) {
      const out = atLuma(c, y);
      assert.ok(Math.abs(luma(out) - y) < 1e-5 * Math.max(1, y), `luma(atLuma(${c}, ${y})) = ${luma(out)}`);
      for (const x of out) assert.ok(x <= out[dom] + 1e-6, `atLuma(${c}, ${y}) = ${out}: channel ${dom} stays dominant`);
      if (y > 1) for (const x of out) assert.ok(Math.abs(x - y) < 1e-5 * y, `atLuma(${c}, ${y}) = ${out} is white at y`);
    }
    // continuous at y = 1: just below, at and just above
    const [lo, at, hi] = [1 - 1e-4, 1, 1 + 1e-4].map(y => atLuma(c, y));
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(lo[i] - at[i]) < 2e-3 && Math.abs(hi[i] - at[i]) < 2e-3, `atLuma(${c}) continuous at 1`);
  }
  // the reviewed case: the mix used to run past white, (1, 1.64, 1.64) for red at 1.5
  const red = atLuma([1, 0, 0], 1.5);
  assert.ok(red[1] <= red[0] + 1e-6 && red[2] <= red[0] + 1e-6, `atLuma(red, 1.5) = ${red}`);
});

test('peakWhite whitens at constant luminance', () => {
  for (const c of colours) {
    const col = c.map(x => Math.max(x, 0));
    for (const peak of [0, 0.1, 0.18, 0.5, 1, 2]) {
      const out = peakWhite(col, peak);
      assert.ok(Math.abs(luma(out) - luma(col)) < 1e-5 * Math.max(1, luma(col)), `luma(peakWhite(${col}, ${peak}))`);
    }
  }
  // full peak is warm white, red above blue, at the colour's luminance
  const w = peakWhite([0, 0, 0.5], 1);
  assert.ok(w[0] > w[1] && w[1] > w[2]);
});

test('no visual keeps its own copy of atLuma', () => {
  for (const dir of ['shaders/visuals/', 'shaders/originals/visuals/']) {
    for (const name of readdirSync(new URL(dir, root)).filter(n => n.endsWith('.glsl'))) {
      const src = read(dir + name);
      assert.doesNotMatch(src, /\bvec3\s+\w*AtLuma\s*\(\s*vec3/, `${dir}${name} defines its own AtLuma helper; use the library's atLuma`);
      assert.doesNotMatch(src, /\bvec3\s+atLuma\s*\(/, `${dir}${name} redefines the library's atLuma`);
    }
  }
});

test('held budget: mean and per-frame peak, on raw pixel counts', () => {
  const pixels = 1000;
  const row = (id, meanPx, maxPx) => ({ id, pixels, heldMeanPx: meanPx, heldMean: meanPx / pixels, heldMaxPx: maxPx, heldMax: maxPx / pixels });
  const rows = [row('calm', 0, 0), row('edge', 50, 200), row('mean', 51, 100), row('peak', 10, 201), row('both', 80, 400)];
  const budget = { maxHeld: 0.05, maxHeldPeak: 0.20 };
  const failures = heldBudgetFailures(rows, budget);
  assert.deepEqual(failures.map(f => f.id), ['mean', 'peak', 'both']);
  assert.match(failures[0].reason, /mean .* over --max-held 0\.05/);
  assert.match(failures[1].reason, /in one frame, over --max-held-peak 0\.2/);
  assert.match(failures[2].reason, /--max-held 0\.05; .*--max-held-peak 0\.2/);
  assert.deepEqual(heldBudgetFailures(rows, {}), []);
  assert.deepEqual(heldBudgetFailures(rows, { maxHeldPeak: 0.20 }).map(f => f.id), ['peak', 'both']);
});

test('make limiter-hold-check gates the held budget over every visual', () => {
  const make = read('Makefile');
  const recipe = make.slice(make.indexOf('\nlimiter-hold-check:'), make.indexOf('\nGATE_BODY += limiter-hold-check'));
  // both manifests (the default), so the originals the release set does not ship are gated too
  assert.match(recipe, /limiter-red-audit\.mjs --audio loud /);
  assert.doesNotMatch(recipe, /--release|manifest\.json/, 'the catalog and the originals, not one manifest');
  assert.match(recipe, /--max-held 0\.05 /);
  assert.match(recipe, /--max-held-peak 0\.20/);
  assert.doesNotMatch(recipe, /--only/, 'every visual, not a chosen few');
});

test('make limiter-player-check gates a player-sized audit render', () => {
  const make = read('Makefile');
  const recipe = make.slice(make.indexOf('\nlimiter-player-check:'), make.indexOf('\nGATE_BODY += limiter-player-check'));
  assert.match(recipe, /limiter-red-audit\.mjs /);
  const m = /--size (\d+)x(\d+)/.exec(recipe);
  assert.ok(m && Number(m[1]) >= 1280 && Number(m[2]) >= 720, 'player-sized render (>= 1280x720)');
  assert.match(recipe, /--dt-trace /);
});

test('held budget allowlist: reported, not failed; a stale entry fails', () => {
  const pixels = 1000;
  const row = (id, meanPx, maxPx) => ({ id, pixels, heldMeanPx: meanPx, heldMean: meanPx / pixels, heldMaxPx: maxPx, heldMax: maxPx / pixels });
  const rows = [row('fixed', 0, 0), row('waiting', 90, 300), row('new', 70, 10)];
  const v = heldBudgetVerdict(rows, { maxHeld: 0.05, maxHeldPeak: 0.20 }, ['waiting', 'fixed', 'gone']);
  assert.deepEqual(v.failures.map(f => f.id), ['new']);
  assert.deepEqual(v.allowed.map(f => f.id), ['waiting']);
  assert.deepEqual(v.stale, ['fixed', 'gone']);
});
