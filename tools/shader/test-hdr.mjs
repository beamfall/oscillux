// SPDX-License-Identifier: AGPL-3.0-only
// Pure-node checks for HDR output (OSC-0061, openspec/changes/hdr-output/): the bounds of the
// highlight in the model (hdr-model.mjs), that the shaders carry the model's constants, the
// HdrBlock, and that the present pass without the option is untouched by it.
// tools/shader/hdr-check.mjs runs the real passes against the same model.
//
//   node tools/shader/test-hdr.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  HDR_LIMITS, cellDemand, cellStep, composePixel, highlightColour, highlightCurve, luminance, modelFrame, opposingPairs,
  partWeights, presentHighlight,
} from './hdr-model.mjs';
import { srgbEncode } from './present-model.mjs';
import { presentGLSL300, presentPost } from './present.mjs';
import { HDR_GRID, HDR_MAX_HEADROOM, hdrBlock } from './present-post.mjs';

const read = f => readFileSync(new URL(`../../shaders/${f}`, import.meta.url), 'utf8');
const W = 64, H = 36;
const frame = (scene, headroom, o = {}) => modelFrame(W, H, scene, headroom, { encode: srgbEncode, ...o });
const mean = a => a.reduce((t, v) => t + v, 0) / a.length;
const bright = () => [40, 34, 24];
const dark = () => [0.01, 0.01, 0.01];

test('the highlight is zero at headroom 1 and stays under the headroom', () => {
  for (const l of [0, 0.5, 1, 4, 1e6]) assert.equal(highlightCurve(l, 1), 0);
  for (const h of [1.5, 2, 4, 8, 16]) {
    let last = 0;
    for (let l = 1; l < 1e4; l *= 1.1) {
      const e = highlightCurve(l, h);
      assert.ok(e >= last && e < h - 1, `l ${l} headroom ${h}: ${e}`);
      last = e;
    }
    for (const s of [[1, 1, 1], [1, 0.6, 0.2], [0.2, 0.9, 0.9], [0.05, 0.03, 0.01]]) {
      const top = Math.max(...highlightColour(s, s, h - 1, h).map((v, i) => v + s[i]));
      assert.ok(top <= h + 1e-9, `${s} headroom ${h}: ${top}`);
    }
  }
});

test('halving the shown luminance at least halves the highlight', () => {
  for (const p of [[1, 0.8, 0.5], [0.3, 0.3, 0.3], [0.03, 0.02, 0.01], [0.01, 0.01, 0.01]]) {
    const full = luminance(highlightColour(p, p, 0.5, 16));
    const held = luminance(highlightColour(p.map(v => v / 2), p, 0.5, 16));
    assert.ok(held <= full / 2 + 1e-12, `${p}: ${held} of ${full}`);
  }
});

test('saturated reds get no highlight', () => {
  assert.ok(presentHighlight([10, 3, 2], 4) > 0);
  for (const x of [[10, 1.5, 1], [10, 0, 0], [80, 10, 10]]) assert.equal(presentHighlight(x, 4), 0);
});

test('the parts cover every pixel once', () => {
  for (let i = 0; i < 500; i++) {
    const total = partWeights((i * 0.618) % 1, (i * 0.414) % 1).reduce((t, [, w]) => t + w, 0);
    assert.ok(Math.abs(total - 1) < 1e-12);
  }
});

test('what the parts allow is the light on screen', () => {
  const f = frame((u, v) => (Math.hypot(u - 0.4, v - 0.6) < 0.15 ? [9, 7, 5] : [0.1, 0.1, 0.1]), 4);
  const cells = cellStep(cellDemand(f, 4), null, 0.1);
  let shown = 0, n = 0;
  for (let y = 0; y < H * 4; y++) {
    for (let x = 0; x < W * 4; x++, n++) {
      const u = (x + 0.5) / (W * 4), v = (y + 0.5) / (H * 4);
      shown += luminance(composePixel(f, cells, u, v, 4)) - luminance(composePixel(f, { scale: cells.scale.map(() => 0) }, u, v, 4));
    }
  }
  const allowed = mean(cells.allowed);
  assert.ok(allowed > 0 && Math.abs(shown / n - allowed) < 0.05 * allowed, `${shown / n} against ${allowed}`);
});

test('the rise is bounded at any frame rate and the average settles under the cap', () => {
  const want = cellDemand(frame(bright, 4), 4);
  assert.ok(want[0] > 0.5);
  for (const fps of [24, 60, 120]) {
    let last = null;
    for (let i = 0; i < 2 * fps; i++) {
      const next = cellStep(want, last, 1 / fps);
      next.allowed.forEach((a, c) => assert.ok(a - (last ? last.allowed[c] : 0) <= HDR_LIMITS.rise / fps + 1e-12));
      last = next;
    }
    assert.ok(mean(last.allowed) <= HDR_LIMITS.frameCap + 1e-9 && mean(last.allowed) > 0.09, `${fps} fps: ${mean(last.allowed)}`);
  }
  // A stalled frame does not bank its time.
  assert.ok(Math.max(...cellStep(want, null, 5).allowed) <= HDR_LIMITS.rise * 0.1 + 1e-12);
});

test('a strobe cannot flash the highlight', () => {
  const on = cellDemand(frame((u, v) => (u < 0.1 && v < 0.2 ? bright() : dark()), 16), 16), off = on.map(() => 0);
  for (const [fps, half] of [[60, 1], [60, 10], [60, 20], [120, 20], [30, 5]]) {
    let last = null;
    const wanted = [], got = Array.from(on, () => []);
    for (let i = 0; i < fps; i++) {
      const want = Math.floor(i / half) % 2 ? off : on;
      last = cellStep(want, last, 1 / fps);
      wanted.push(want[0]);
      last.allowed.forEach((a, c) => got[c].push(a));
    }
    assert.ok(opposingPairs(wanted) >= 1, 'the input strobes');
    assert.ok(Math.max(...got.map(s => opposingPairs(s))) <= 2, `${fps} fps, ${half} frames`);
  }
  assert.equal(opposingPairs([0, 1, 0, 1, 0, 1, 0]), 3);
  assert.equal(opposingPairs([0, 0.09, 0, 0.09, 0]), 0);
});

test('the shaders carry the model\'s constants', () => {
  const cells = read('hdr/cells.glsl'), common = read('hdr/common.glsl'), present = read('present/present.glsl');
  assert.match(cells, new RegExp(`HDR_RISE = ${HDR_LIMITS.rise};`));
  assert.match(cells, new RegExp(`HDR_FRAME_CAP = ${HDR_LIMITS.frameCap};`));
  assert.match(cells, new RegExp(`HDR_TAPS = ${HDR_LIMITS.taps};`));
  assert.ok(common.includes(`HDR_GRID = ivec2(${HDR_GRID.join(', ')});`) && common.includes(`hdrLuma(p), ${HDR_LIMITS.darkest})`));
  assert.ok(present.includes(`smoothstep(${HDR_LIMITS.redStart}, ${HDR_LIMITS.redEnd}, redShare)`));
});

test('the blocks clamp the headroom and zero it under reduced motion', () => {
  assert.deepEqual([...hdrBlock({ headroom: 4, seconds: 0.5 })], [4, 0.5, 0, 0]);
  assert.deepEqual([...hdrBlock({ headroom: 99, seconds: NaN, encoding: 'srgb' })], [HDR_MAX_HEADROOM, 0, 1, 0]);
  assert.equal(hdrBlock({ headroom: 4, seconds: 0, reducedMotion: true })[0], 0);
  assert.equal(presentPost({ headroom: 4, reducedMotion: true })[6], 0);
  assert.equal(presentPost({})[6], 0);
  assert.throws(() => hdrBlock({ headroom: 2, seconds: 0, encoding: 'pq' }));
});

test('without the option the present pass has no HDR output', () => {
  assert.ok(!/#define OSCILLUX_PRESENT_HDR|location = 2/.test(presentGLSL300()));
  assert.match(presentGLSL300({ hdr: true }), /#define OSCILLUX_PRESENT_HDR 1\nlayout\(location = 2\) out vec4 oHdr;/);
  const kept = [], open = [];
  for (const line of presentGLSL300().split('\n')) {
    if (/^#if/.test(line)) open.push(/OSCILLUX_PRESENT_HDR/.test(line));
    else if (/^#endif/.test(line)) open.pop();
    else if (!open.includes(true)) kept.push(line);
  }
  assert.ok(!/post1\.z|highlight|hdrClear|oHdr/i.test(kept.join('\n').replace(/\/\/.*/g, '')), 'HDR code outside the option');
});
