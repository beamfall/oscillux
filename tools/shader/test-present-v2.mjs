// SPDX-License-Identifier: AGPL-3.0-only
// Pure-node checks for present pass v2 (CORE-0108): the hue error on a saturated-colour ramp and
// the banding of a dark gradient, v1 against v2, through the colour-path model
// (present-model.mjs); that shaders/present/present.glsl carries the model's tone map, hash and
// dither; the post block and reduced-motion policy; and the bloom pass graph. The GPU leg,
// tools/shader/present-v2-check.mjs, renders the same inputs through the real pass and compares
// them with the model.
//
//   node tools/shader/test-present-v2.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  LIMITS, banding, bloomKnee, gradientModel, hue, hueError, hueRamp, presentHash, presentNoise, presentPixel,
  srgbDecode, srgbEncode, tonemapV1, tonemapV2, vignetteFactor,
} from './present-model.mjs';
import {
  BLOOM_BLOCK_SIZE, BLOOM_PATH, BLOOM_STAGES, PRESENT_BLOOM_GRAPH, PRESENT_PATH, PRESENT_POST_OFFSET, bloomGLSL300,
  bloomLevelSize, presentBlockSize, presentBloom, presentGLSL300, presentPost, presentPostFromVisual, presentTrailDecay,
} from './present.mjs';
import { loadManifest } from './manifest.mjs';

const { hueFloat: HUE_LIMIT_FLOAT, hueCodes: HUE_LIMIT_CODES, bandStep: BAND_STEP_LIMIT, bandRun: BAND_RUN_LIMIT } = LIMITS;

const ramp = hueRamp();
const rampOut = (version, levels) => ramp.map(r => presentPixel(r.x, { version, levels }));

test('v2 keeps the hue of saturated colours; v1 does not', () => {
  const v1 = hueError(ramp, rampOut(1, 0));
  const v2 = hueError(ramp, rampOut(2, 0));
  const v2codes = hueError(ramp, rampOut(2, 255), { levels: 255 });
  assert.ok(v1.max > 20, `the metric no longer sees v1's shift (${v1.max} degrees)`);
  assert.ok(v2.max <= HUE_LIMIT_FLOAT, `v2 hue error ${v2.max} degrees`);
  assert.ok(v2codes.max <= HUE_LIMIT_CODES, `v2 hue error on codes ${v2codes.max} degrees`);
  assert.ok(v2.counted > ramp.length * 0.8 && v2codes.counted > ramp.length * 0.6, 'too few ramp entries counted');
});

test('v2 maps greys as v1 did and keeps luminance where it does not clip', () => {
  for (let v = 0; v <= 16; v += 1 / 64) assert.ok(Math.abs(tonemapV2([v, v, v])[0] - tonemapV1([v, v, v])[0]) < 1e-12, `grey ${v}`);
  const x = [0.3, 0.12, 0.05];
  const lum = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  assert.ok(Math.abs(lum(tonemapV2(x)) - tonemapV1([lum(x), 0, 0])[0]) < 1e-12);
  // A clipping colour moves toward its grey: in range, same hue.
  const z = [4, 0.5, 0], y = tonemapV2(z);
  assert.ok(Math.max(...y) === 1 && y[2] > 0 && Math.abs(hue(y) - hue(z)) < 1e-9, `${y}`);
});

test('the triangular dither removes the dark gradient\'s bands', () => {
  const v1 = gradientModel({ version: 1 });
  const v2 = gradientModel({ version: 2, dither: 1 });
  const b1 = banding(v1.rows, v1.ideal), b2 = banding(v2.rows, v2.ideal);
  assert.ok(b1.localStep > 0.3 && b1.maxRun > 2 * BAND_RUN_LIMIT, `the metric no longer sees v1's bands (${JSON.stringify(b1)})`);
  assert.ok(b2.localStep <= BAND_STEP_LIMIT, `dithered step ${b2.localStep} codes`);
  assert.ok(b2.maxRun <= BAND_RUN_LIMIT, `dithered run ${b2.maxRun} px`);
});

test('the dither keeps black and white exact and is unbiased', () => {
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      assert.equal(presentPixel([0, 0, 0], { dither: 1, px: x, py: y })[0], 0);
      assert.equal(presentPixel([64, 64, 64], { dither: 1, px: x, py: y })[0], 255);
    }
  }
  for (const v of [0.0005, 0.004, 0.02, 0.2, 0.9]) {
    const ideal = srgbEncode(tonemapV2([v, v, v])[0]) * 255;
    let sum = 0;
    for (let i = 0; i < 4096; i++) sum += presentPixel([v, v, v], { dither: 1, px: i & 63, py: i >> 6, frame: 3 })[0];
    assert.ok(Math.abs(sum / 4096 - ideal) < 0.03, `mean ${sum / 4096} against ${ideal}`);
  }
});

test('the hash matches its vectors and the noise is in range', () => {
  assert.deepEqual(presentHash(0, 0, 0), [2813634668, 1314218842, 2614921617]);
  assert.deepEqual(presentHash(1919, 1079, 123456), [2468651880, 416649370, 3557656586]);
  for (let i = 0; i < 1000; i++) {
    const n = presentNoise(i, i * 7, i * 13);
    assert.ok(n.dither > -1 && n.dither < 1 && n.grain > -1 && n.grain < 1 && n.rect >= -0.5 && n.rect < 0.5);
  }
});

test('present.glsl carries the model\'s tone map, hash, dither and grain', () => {
  const src = readFileSync(PRESENT_PATH, 'utf8').replace(/\s+/g, ' ');
  for (const s of [
    'float presentAces(float v) { return clamp((v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14), 0.0, 1.0); }',
    'if (l <= 1e-6) return x * (0.03 / 0.14);',
    'if (m > 1.0) c = vec3(t) + (c - vec3(t)) * ((1.0 - t) / (m - t));',
    'h ^= h >> 16u; h *= 0xa7d471dbu; h ^= h >> 14u; h *= 0x76a997d3u; h ^= h >> 16u;',
    'uint k = presentMix(presentMix(presentMix(v.x ^ 0xed81fd3au) ^ v.y) ^ v.z);',
    'return uvec3(presentMix(k ^ 0x6294a626u), presentMix(k ^ 0xbe633942u), presentMix(k ^ 0xa97a7369u));',
    '0x9e3779b9u',
    'float(h >> 8u) * (1.0 / 16777216.0)',
    'q < 1.0 || q > levels - 1.0',
    'if (q < 1.0 / 1024.0 || q > levels - 1.0 / 1024.0) return q < 0.5 * levels ? 0.0 : 1.0;',
    'floor(q + 0.5 + pu.post0.w * r)',
    'pu.post0.z * (1.0 - pu.overlay3.z)',
  ]) assert.ok(src.includes(s), `present.glsl lacks: ${s}`);
  assert.ok(!/\bsin\s*\(/.test(src), 'present.glsl uses sin');
  assert.ok(!/2\.51 \* x\b/.test(src), 'present.glsl still maps each channel with ACES');
});

test('post block, reduced motion and wrappers', () => {
  assert.equal(PRESENT_POST_OFFSET, 336);
  assert.equal(presentBlockSize(), 368);
  assert.deepEqual([...presentPost({ bloom: 0.5, aberration: 0.25, grain: 0.125, dither: 1, frame: 16777217 })], [0.5, 0.25, 0.125, 1, 1, 0, 0, 0]);
  assert.equal(presentPost({ grain: 0.1, reducedMotion: true })[2], 0);
  assert.equal(presentTrailDecay(0.8, true), 0);
  assert.equal(presentTrailDecay(0.8, false), 0.8);
  const web = presentGLSL300();
  assert.ok(web.includes('uniform sampler2D uA, uB, uH, uBloom;') && web.includes('vec4 post0;') && web.includes('vec4 post1;'));
});

test('bloom pass graph: five levels, down then additive up, sizes from the output', () => {
  const g = PRESENT_BLOOM_GRAPH;
  assert.deepEqual(g.targets.map(t => [t.id, t.scale, t.format]), [0, 1, 2, 3, 4].map(k => [`L${k}`, 1 / 2 ** (k + 1), 'rgba16f']));
  assert.deepEqual([0, 1, 2, 3, 4].map(k => bloomLevelSize(1920, 1080, k)), [[960, 540], [480, 270], [240, 135], [120, 68], [60, 34]]);
  assert.deepEqual(g.passes.map(p => `${p.stage}:${Object.values(p.inputs).join('+')}>${p.output}:${p.blend}`), [
    'prefilter:incoming+outgoing>L0:replace',
    'down:L0>L1:replace', 'down:L1>L2:replace', 'down:L2>L3:replace', 'down:L3>L4:replace',
    'up:L4>L3:add', 'up:L3>L2:add', 'up:L2>L1:add', 'up:L1>L0:add',
    'present:incoming+outgoing+history+L0>screen:replace',
  ]);
  for (const [i, stage] of BLOOM_STAGES.entries()) {
    const src = bloomGLSL300(stage);
    assert.ok(src.includes(`#define BLOOM_STAGE ${i}\n`) && src.includes('uniform BloomBlock'), stage);
    assert.equal(src.includes('uSrcB'), stage === 'prefilter', stage);
  }
  assert.ok(!/\bsin\s*\(/.test(readFileSync(BLOOM_PATH, 'utf8')));
});

test('present.glsl carries aspect-corrected vignette on post1.y before temporal damping and contrast', () => {
  const src = readFileSync(PRESENT_PATH, 'utf8');
  assert.ok(src.includes('float presentVignette(vec2 uv, float aspect, float strength)'));
  assert.ok(src.includes('pu.post1.y'));
  const body = src.slice(src.indexOf('void main()'));
  const vigAt = body.indexOf('c *= presentVignette(vUV, aspect, pu.post1.y);');
  const histAt = body.indexOf('PRESENT_HIST(');
  const contrastAt = body.indexOf('vec3 visual = presentContrast(');
  assert.ok(vigAt > 0 && vigAt < histAt && histAt < contrastAt, 'vignette must run before damping and contrast');

  assert.equal(vignetteFactor(0, 0, 16 / 9, 0), 1);
  assert.equal(vignetteFactor(0.5, 0.5, 16 / 9, 0.75), 1);
  for (const [cx, cy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    assert.ok(Math.abs(vignetteFactor(cx, cy, 16 / 9, 0.45) - 0.55) < 1e-12, `corner (${cx},${cy})`);
  }
  assert.ok(vignetteFactor(0.1, 0.5, 16 / 9, 0.5) < vignetteFactor(0.5, 0.1, 16 / 9, 0.5), 'aspect symmetry');
  assert.ok(vignetteFactor(0.25, 0.5, 1, 0.5) > vignetteFactor(0.1, 0.5, 1, 0.5), 'monotonic radius');
  assert.equal(vignetteFactor(0, 0, 1, 5), 0);

  const corner = presentPixel([2, 0.6, 0.2], { levels: 0, vignette: 0.4, u: 0, v: 0, aspect: 16 / 9 }).map(srgbDecode);
  const center = presentPixel([2, 0.6, 0.2], { levels: 0, vignette: 0.4, u: 0.5, v: 0.5, aspect: 16 / 9 }).map(srgbDecode);
  assert.ok(Math.abs(hue(corner) - hue(center)) < 1e-9, 'vignette must preserve hue');
  assert.ok(Math.abs(corner[0] - center[0] * 0.6) < 1e-9);
  assert.equal(presentPixel([0, 0, 0], { levels: 255, dither: 1, vignette: 0.9, u: 0, v: 0 })[0], 0);
});

test('presentPost, presentBloom, bloomKnee, and presentPostFromVisual wire post tuning', () => {
  assert.deepEqual([...presentPost({ bloom: 0.5, aberration: 0.25, grain: 0.125, dither: 1, frame: 10, vignette: 0.45 })],
    [0.5, 0.25, 0.125, 1, 10, Math.fround(0.45), 0, 0]);
  assert.equal(presentPost({ vignette: 2 })[5], 1);
  assert.equal(presentPost({ vignette: -1 })[5], 0);

  const b = presentBloom(1920, 1080, { threshold: 2.5, knee: 0.25, progress: 0.75, radius: 1.5 });
  assert.equal(b.byteLength, BLOOM_BLOCK_SIZE);
  assert.ok(Math.abs(b[0] - 1 / 1920) < 1e-6 && Math.abs(b[1] - 1 / 1080) < 1e-6);
  assert.equal(b[2], 2.5);
  assert.equal(b[3], 0.25);
  assert.equal(b[4], 0.75);
  assert.equal(b[5], 1.5);
  assert.equal(presentBloom(100, 100, { threshold: 10, knee: 0 })[2], 4);
  assert.ok(presentBloom(100, 100, { threshold: -1, knee: 0 })[3] >= 1e-4 - 1e-7);

  const sample = [1.8, 0.9, 0.3];
  const outputs = [0, 0.5, 1, 2, 4].map(t => bloomKnee(sample, t, 0.5));
  for (let i = 1; i < outputs.length; i++) {
    assert.ok(outputs[i][0] <= outputs[i - 1][0], 'bloomKnee must be non-increasing with threshold');
  }
  assert.ok(Math.abs(hue(outputs[0]) - hue(sample)) < 1e-9);

  const catalog = loadManifest(new URL('../../shaders/manifest.json', import.meta.url).pathname);
  for (const v of catalog.visuals) {
    const active = presentPostFromVisual(v.post, { dither: 1, frame: 99, reducedMotion: false });
    assert.equal(active.bloomThreshold, v.post.bloomThreshold);
    assert.ok(Math.abs(active.post[0] - v.post.bloomStrength) < 1e-6);
    assert.ok(Math.abs(active.post[1] - v.post.chroma) < 1e-6);
    assert.ok(Math.abs(active.post[2] - v.post.grain) < 1e-6);
    assert.ok(Math.abs(active.post[5] - v.post.vignette) < 1e-6);

    const rm = presentPostFromVisual(v.post, { dither: 1, frame: 99, reducedMotion: true });
    assert.equal(rm.post[2], 0, 'reducedMotion must zero grain');
    assert.ok(Math.abs(rm.post[5] - v.post.vignette) < 1e-6);
  }
});

test('present-post.mjs has zero node imports and matches hosts/web/host.js wiring', async () => {
  const postUrl = new URL('./present-post.mjs', import.meta.url);
  const postSrc = readFileSync(postUrl.pathname, 'utf8');
  assert.ok(!/\bnode:/.test(postSrc) && !/\b(?:import|from)\s+['"]node:/.test(postSrc), 'present-post.mjs must remain browser-safe without node:* imports');
  const direct = await import(postUrl.href);
  assert.equal(direct.presentPost, presentPost);
  assert.equal(direct.presentPostFromVisual, presentPostFromVisual);
  assert.equal(direct.presentTrailDecay, presentTrailDecay);
  assert.equal(direct.presentBloom, presentBloom);
  assert.equal(direct.bloomLevelSize, bloomLevelSize);
  assert.equal(direct.PRESENT_BLOOM_GRAPH, PRESENT_BLOOM_GRAPH);

  const webHostSrc = readFileSync(new URL('../../hosts/web/host.js', import.meta.url).pathname, 'utf8');
  assert.ok(webHostSrc.includes('present-post.mjs'), 'web host must import present-post.mjs');
  assert.ok(webHostSrc.includes('presentPostFromVisual('), 'web host must pack post via presentPostFromVisual');
  assert.ok(webHostSrc.includes('evaluateModulations('), 'web host must evaluate preset modulations');
  assert.ok(webHostSrc.includes('post[0] = 0'), 'web host must zero bloom while texture 4 binds cur.targets[0]');
});
