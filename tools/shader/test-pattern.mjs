// SPDX-License-Identifier: AGPL-3.0-only
// Conformance test runner for tools/shader/limiter-pattern.mjs against conformance/limiter/pattern/.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { analyzePatternFrame, createPatternAuditor, PATTERN_DEFAULTS } from './limiter-pattern.mjs';

const root = new URL('../../', import.meta.url);
const vectors = JSON.parse(readFileSync(new URL('conformance/limiter/pattern/vectors.json', root), 'utf8'));

function fillSolid(buf, r, g, b) {
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = r; buf[i + 1] = g; buf[i + 2] = b; buf[i + 3] = 255;
  }
}

function synthesize(c) {
  const { width: W, height: H, generator, params: p } = c;
  const buf = new Uint8ClampedArray(W * H * 4);
  if (generator === 'solid') {
    fillSolid(buf, p.r, p.g, p.b);
    return buf;
  }
  if (generator === 'gradient-x') {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const v = Math.round((x / Math.max(1, W - 1)) * 255);
        const i = (y * W + x) * 4;
        buf[i] = v; buf[i + 1] = v; buf[i + 2] = v; buf[i + 3] = 255;
      }
    }
    return buf;
  }
  if (generator === 'vertical-stripes') {
    const bg = p.bg ?? 0;
    fillSolid(buf, bg, bg, bg);
    const maxW = p.pairs !== undefined ? p.pairs * 2 * p.halfPeriod : W;
    const xStart = p.pairs !== undefined ? Math.floor((W - maxW) / 2) : 0;
    const xEnd = xStart + maxW;
    for (let y = 0; y < H; y++) {
      for (let x = xStart; x < xEnd; x++) {
        const phase = Math.floor((x - xStart) / p.halfPeriod) & 1;
        const v = phase === 0 ? p.hi : p.lo;
        const i = (y * W + x) * 4;
        buf[i] = v; buf[i + 1] = v; buf[i + 2] = v; buf[i + 3] = 255;
      }
    }
    return buf;
  }
  if (generator === 'horizontal-stripes') {
    for (let y = 0; y < H; y++) {
      const phase = Math.floor(y / p.halfPeriod) & 1;
      const v = phase === 0 ? p.hi : p.lo;
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        buf[i] = v; buf[i + 1] = v; buf[i + 2] = v; buf[i + 3] = 255;
      }
    }
    return buf;
  }
  if (generator === 'diag45-stripes') {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const phase = Math.floor((x - y) / p.step) & 1;
        const v = phase === 0 ? p.hi : p.lo;
        const i = (y * W + x) * 4;
        buf[i] = v; buf[i + 1] = v; buf[i + 2] = v; buf[i + 3] = 255;
      }
    }
    return buf;
  }
  if (generator === 'diag135-stripes') {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const phase = Math.floor((x + y) / p.step) & 1;
        const v = phase === 0 ? p.hi : p.lo;
        const i = (y * W + x) * 4;
        buf[i] = v; buf[i + 1] = v; buf[i + 2] = v; buf[i + 3] = 255;
      }
    }
    return buf;
  }
  if (generator === 'checkerboard') {
    for (let y = 0; y < H; y++) {
      const py = Math.floor(y / p.cellH) & 1;
      for (let x = 0; x < W; x++) {
        const px = Math.floor(x / p.cellW) & 1;
        const v = (px ^ py) === 0 ? p.hi : p.lo;
        const i = (y * W + x) * 4;
        buf[i] = v; buf[i + 1] = v; buf[i + 2] = v; buf[i + 3] = 255;
      }
    }
    return buf;
  }
  if (generator === 'box-vertical-stripes') {
    const bg = p.bg ?? 0;
    fillSolid(buf, bg, bg, bg);
    for (let y = p.y0; y < p.y0 + p.boxH; y++) {
      for (let x = p.x0; x < p.x0 + p.boxW; x++) {
        const phase = Math.floor((x - p.x0) / p.halfPeriod) & 1;
        const v = phase === 0 ? p.hi : p.lo;
        const i = (y * W + x) * 4;
        buf[i] = v; buf[i + 1] = v; buf[i + 2] = v; buf[i + 3] = 255;
      }
    }
    return buf;
  }
  if (generator === 'white-noise') {
    let s = p.seed >>> 0;
    const nextByte = () => {
      s ^= s << 13; s >>>= 0;
      s ^= s >>> 17; s >>>= 0;
      s ^= s << 5; s >>>= 0;
      return s & 0xff;
    };
    for (let i = 0; i < buf.length; i += 4) {
      buf[i] = nextByte();
      buf[i + 1] = nextByte();
      buf[i + 2] = nextByte();
      buf[i + 3] = 255;
    }
    return buf;
  }
  throw new Error(`Unknown generator: ${generator}`);
}

assert.equal(PATTERN_DEFAULTS.minPairs, 5);
assert.equal(PATTERN_DEFAULTS.areaThreshold, 0.25);

const frameCache = new Map();
for (const c of vectors.cases) {
  const rgba = synthesize(c);
  frameCache.set(c.name, rgba);
  const got = analyzePatternFrame(rgba, { width: c.width, height: c.height });
  assert.equal(got.exceeds, c.expect.exceeds, `${c.name}: exceeds=${got.exceeds}, maxArea=${got.maxArea}`);
  if (c.expect.maxAreaMin !== undefined) {
    assert(got.maxArea >= c.expect.maxAreaMin, `${c.name}: maxArea ${got.maxArea} < ${c.expect.maxAreaMin}`);
  }
  if (c.expect.maxAreaMax !== undefined) {
    assert(got.maxArea <= c.expect.maxAreaMax, `${c.name}: maxArea ${got.maxArea} > ${c.expect.maxAreaMax}`);
  }
  if (c.expect.expectedOrientation !== undefined) {
    assert.equal(got.maxAreaOrientation, c.expect.expectedOrientation, `${c.name}: orientation=${got.maxAreaOrientation}`);
  }
  if (c.expect.orientationMin) {
    for (const [ori, minFrac] of Object.entries(c.expect.orientationMin)) {
      assert(got.orientations[ori] >= minFrac, `${c.name}: orientations.${ori}=${got.orientations[ori]} < ${minFrac}`);
    }
  }
}

// Multi-frame createPatternAuditor summary checks.
{
  const aud = createPatternAuditor({ width: 480, height: 270 });
  aud.push(frameCache.get('uniform-white'));
  aud.push(frameCache.get('diag45-grating-exceeds'));
  aud.push(frameCache.get('small-area-grating-safe'));
  aud.push(frameCache.get('vertical-grating-exceeds'));
  const sum = aud.summary();
  assert.equal(sum.frames, 4);
  assert.equal(sum.exceedFrames, 2);
  assert(sum.maxArea > 0.9, `summary.maxArea=${sum.maxArea}`);
  assert(sum.maxAreaFrame === 1 || sum.maxAreaFrame === 3, `unexpected maxAreaFrame=${sum.maxAreaFrame}`);
  assert(sum.orientations.vertical > 0.9);
  assert(sum.orientations.diag45 > 0.8);
}

// Invalid input validation checks.
assert.throws(() => createPatternAuditor({ width: 0, height: 270 }), RangeError);
assert.throws(() => createPatternAuditor({ width: 480, height: -1 }), RangeError);
assert.throws(() => analyzePatternFrame(new Uint8Array(12), { width: 480, height: 270 }), RangeError);

// 480x270 aspect-ratio regression: axis-accurate degPxX=16, degPxY=9, degPxDiag.
{
  const vert = analyzePatternFrame(
    synthesize({ width: 480, height: 270, generator: 'vertical-stripes', params: { hi: 255, lo: 0, halfPeriod: 12 } }),
    { width: 480, height: 270 },
  );
  assert(vert.orientations.vertical > 0.9 && vert.orientations.diag45 === 0);
  assert(Math.abs(vert.dominantCpd - 16 / 24) < 1e-6, `vertical 480x270 cpd=${vert.dominantCpd}`);

  const horiz = analyzePatternFrame(
    synthesize({ width: 480, height: 270, generator: 'horizontal-stripes', params: { hi: 255, lo: 0, halfPeriod: 8 } }),
    { width: 480, height: 270 },
  );
  assert(horiz.orientations.horizontal > 0.9 && horiz.orientations.diag45 === 0);
  assert(Math.abs(horiz.dominantCpd - 9 / 16) < 0.01, `horizontal 480x270 cpd=${horiz.dominantCpd}`);

  // Diagonal grating with step=12: horizontal (9/24 = 0.375 cpd < 0.5) is filtered out,
  // while vertical (16/24) and diag45 (degPxDiag / (12 * SQRT2)) both qualify.
  const diag = analyzePatternFrame(
    synthesize({ width: 480, height: 270, generator: 'diag45-stripes', params: { hi: 255, lo: 0, step: 12 } }),
    { width: 480, height: 270 },
  );
  assert(diag.orientations.diag45 > 0.8 && diag.orientations.horizontal === 0);
  const expectedDiagCpd = (Math.SQRT2 / Math.hypot(1 / 16, 1 / 9)) / (12 * Math.SQRT2);
  assert(expectedDiagCpd >= 0.5 && diag.dominantCpd < 16 / 24, `diag45 480x270 cpd=${diag.dominantCpd}`);
}

console.log(`test-pattern: ${vectors.cases.length} conformance vectors + multi-frame auditor + error validation PASS`);
