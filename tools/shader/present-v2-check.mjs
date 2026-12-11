// SPDX-License-Identifier: AGPL-3.0-only
// GPU legs of the present pass v2 checks (CORE-0108). Renders the saturated-colour ramp and the
// dark gradient of present-model.mjs through the real present pass, v1 (the 532a4f4
// shaders/present/present.glsl, kept as conformance/present/present-v1.glsl) and v2 (the working
// tree), on two legs: WebGL2 (the GLSL ES 3.00 pass, presentGLSL300, in the pinned Playwright
// Chromium; CORE-0129) and Metal (present-v2-metal.swift). Each leg is measured on its own:
//
//   hue      the max hue error on 8-bit codes over the ramp, v1 and v2 (no dither)
//   banding  the dark gradient's longest single-code run and visible step, v1 and v2 (dither 1)
//   ends     black and white inputs stay codes 0 and 255 under the dither
//   model    agreement of every rendered code with the model (inputs rounded to half, as the
//            RGBA16F upload stores them): at most one code apart
//   timing   with --timing, the GPU time of one command buffer at 1920x1080: the v1 pass, the v2
//            pass with post effects off, and the bloom chain plus the v2 pass with bloom,
//            aberration, grain and dither on (median and p95 of --iterations after 20 warm-up)
//
// and fails on present-model.mjs's LIMITS (chainMs only with --timing). --evidence DIR writes
// the before/after contact sheet and crops of a synthetic HDR scene there (Metal leg).
// The WebGL2 leg runs on every host. By default Chromium renders with SwiftShader
// (--enable-unsafe-swiftshader); --gpu asks for the hardware backend (ANGLE on Metal on macOS).
// Timing and the evidence scene are Metal only. The WebGL2 leg is required unless --no-webgl
// (hosted CI, which installs no Playwright). Off macOS the Metal leg is skipped with a note; on
// macOS it is required: a missing swift or Metal device fails.
//
//   node tools/shader/present-v2-check.mjs [--gpu | --no-webgl] [--timing] [--iterations N]
//                                          [--evidence DIR] [--v1 FILE] [--json FILE]
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { deflateSync, crc32 } from 'node:zlib';
import { DEFAULT_CONFIG, packOverlay } from '../../hosts/web/overlay.js';
import { withTempDir } from './glsl2msl.mjs';
import {
  GRADIENT, LIMITS, banding, gradientValue, hueError, hueRamp, presentPixel, roundHalf, srgbEncode, tonemapV2,
} from './present-model.mjs';
import {
  BLOOM_BLOCK_SIZE, BLOOM_LEVELS, PRESENT_FUNCTION, PRESENT_HEAD, PRESENT_POST_OFFSET,
  bloomFunction, bloomLevelSize, bloomMSL, presentBlockSize, presentBloom, presentGLSL300, presentMSL, presentPost,
} from './present.mjs';
import { VERTEX_300 } from './wrap.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const { values: opts } = parseArgs({
  options: {
    gpu: { type: 'boolean', default: false },
    'no-webgl': { type: 'boolean', default: false },
    timing: { type: 'boolean', default: false },
    iterations: { type: 'string', default: '200' },
    evidence: { type: 'string' },
    v1: { type: 'string', default: 'conformance/present/present-v1.glsl' },
    json: { type: 'string' },
  },
});
const ITERATIONS = Number(opts.iterations);
const WARMUP = 20;
// The post settings of the timed chain and the "after" scene: a visible but modest look.
const POST_ON = { bloom: 0.12, aberration: 0.004, grain: 0.06, dither: 1, frame: 7 };

// ---------- Inputs ----------

const BLOCK = 4; // each ramp entry fills a BLOCK x BLOCK square, read at an interior pixel
const ramp = hueRamp();
const RAMP_COLS = 48, RAMP_ROWS = Math.ceil(ramp.length / RAMP_COLS);
const RW = RAMP_COLS * BLOCK, RH = RAMP_ROWS * BLOCK;
const { width: GW, rows: GH } = GRADIENT;
const SW = 1920, SH = 1080;
const EW = 256, EH = 64; // black left half, white (64, past the tone map's clip) right half

function rgbaImage(w, h, at) {
  const f = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = at(x, y), o = (y * w + x) * 4;
      f[o] = c[0]; f[o + 1] = c[1]; f[o + 2] = c[2]; f[o + 3] = 1;
    }
  }
  return f;
}

const rampImage = () => rgbaImage(RW, RH, (x, y) => {
  const i = Math.floor(y / BLOCK) * RAMP_COLS + Math.floor(x / BLOCK);
  return i < ramp.length ? ramp[i].x : [0, 0, 0];
});
const endsImage = () => rgbaImage(EW, EH, x => (x < EW / 2 ? [0, 0, 0] : [64, 64, 64]));
const gradientImage = () => rgbaImage(GW, GH, x => { const v = gradientValue(x); return [v, v, v]; });

// The synthetic HDR scene: 24 hue bars over exposures 2^-4 to 2^4 (top half), the dark gradient
// at full width, and bright spots and one-pixel lines on black (bottom).
const SCENE_BARS = 540, SCENE_GRADIENT_END = 810;
function sceneImage() {
  const spots = [];
  for (let i = 0; i < 9; i++) spots.push([100 + i * 210, 900 + (i % 3) * 50, 8 + i * 4, 6 + (i % 4) * 3]);
  return rgbaImage(SW, SH, (x, y) => {
    if (y < SCENE_BARS) {
      const h = Math.floor(x / (SW / 24)) * 15;
      const k = 2 ** (-4 + (8 * y) / (SCENE_BARS - 1));
      const s = (h / 15) % 2 ? 0.75 : 1;
      const f = t => { const u = (t + h / 60) % 6; return 1 - s * Math.max(0, Math.min(u, 4 - u, 1)); };
      return [f(5) * k, f(3) * k, f(1) * k];
    }
    if (y < SCENE_GRADIENT_END) { const v = (0.032 * (x + 0.5)) / SW; return [v, v, v]; }
    let c = 0;
    for (const [sx, sy, peak, r] of spots) c += peak * Math.exp(-((x - sx) ** 2 + (y - sy) ** 2) / (2 * r * r));
    if (x % 240 === 120 && y > 830) c += 4;
    if (y === 1060) c += 2;
    return [c, c * 0.8, c * 0.6];
  });
}

function presentBlock(width, height, post) {
  const f = new Float32Array(presentBlockSize() / 4);
  f.set([1, 1, 1, 0]); // saturation 1, switch done, tone mapped, no vibrance: no grade
  const config = { ...DEFAULT_CONFIG, viewport_width: width, viewport_height: height };
  packOverlay(config, [], new Uint8Array(f.buffer, PRESENT_HEAD, PRESENT_POST_OFFSET - PRESENT_HEAD));
  f.set(presentPost(post), PRESENT_POST_OFFSET / 4);
  return f;
}
const hex = f => Buffer.from(f.buffer, f.byteOffset, f.byteLength).toString('hex');

function bloomBlock(srcW, srcH, threshold) {
  return presentBloom(srcW, srcH, { threshold });
}
if (presentBloom(1, 1).byteLength !== BLOOM_BLOCK_SIZE) throw new Error('bloom block size');

// ---------- Config ----------

function presentPass(program, size, a, post, bloom) {
  return {
    program, targets: [`out${size}`, `hist${size}`],
    textures: { 0: a, 1: a, 2: `zero${size}`, ...(program === 'v2' ? { 4: bloom ?? a } : {}) },
    bytes: { 0: hex(presentBlock(...SIZES[size], post)) },
  };
}
const SIZES = { R: [RW, RH], G: [GW, GH], E: [EW, EH], S: [SW, SH] };
const INPUTS = { R: 'ramp', G: 'gradient', E: 'ends' };
const INPUT_IMAGES = { ramp: rampImage, gradient: gradientImage, ends: endsImage };

// The measured runs, on every leg: [name, program, size, post settings]. Each is one present of
// the size's input into a fresh target with a zero history.
const MEASURED = [
  ['ramp-v1', 'v1', 'R', {}],
  ['ramp-v2', 'v2', 'R', {}],
  ['gradient-v1', 'v1', 'G', {}],
  ['gradient-v2', 'v2', 'G', { dither: 1 }],
  ['ends-v2', 'v2', 'E', { dither: 1, frame: 5 }],
];

function chainPasses() {
  const passes = [];
  const lv = k => bloomLevelSize(SW, SH, k);
  passes.push({ program: 'prefilter', targets: ['L0'], textures: { 0: 'scene', 1: 'scene' }, bytes: { 0: hex(bloomBlock(SW, SH)) } });
  for (let k = 1; k < BLOOM_LEVELS; k++) {
    passes.push({ program: 'down', targets: [`L${k}`], textures: { 0: `L${k - 1}` }, bytes: { 0: hex(bloomBlock(...lv(k - 1))) } });
  }
  for (let k = BLOOM_LEVELS - 2; k >= 0; k--) {
    passes.push({ program: 'up', targets: [`L${k}`], load: true, textures: { 0: `L${k + 1}` }, bytes: { 0: hex(bloomBlock(...lv(k + 1))) } });
  }
  passes.push(presentPass('v2', 'S', 'scene', POST_ON, 'L0'));
  return passes;
}

function render(dir) {
  const v1Source = readFileSync(resolve(ROOT, opts.v1), 'utf8');
  const file = (name, text) => { const p = join(dir, name); writeFileSync(p, text); return p; };
  const programs = [
    { name: 'v1', metal: file('v1.metal', presentMSL({ source: v1Source })), function: PRESENT_FUNCTION, formats: ['rgba8Unorm', 'rgba16Float'], blend: 'replace' },
    { name: 'v2', metal: file('v2.metal', presentMSL()), function: PRESENT_FUNCTION, formats: ['rgba8Unorm', 'rgba16Float'], blend: 'replace' },
    ...['prefilter', 'down', 'up'].map(s => ({ name: s, metal: file(`${s}.metal`, bloomMSL(s)), function: bloomFunction(s), formats: ['rgba16Float'], blend: s === 'up' ? 'add' : 'replace' })),
  ];
  const data = (name, f) => { const p = join(dir, name); writeFileSync(p, Buffer.from(f.buffer)); return p; };
  const textures = [
    { name: 'ramp', width: RW, height: RH, format: 'rgba16Float', data: data('ramp.f32', rampImage()) },
    { name: 'gradient', width: GW, height: GH, format: 'rgba16Float', data: data('gradient.f32', gradientImage()) },
    { name: 'ends', width: EW, height: EH, format: 'rgba16Float', data: data('ends.f32', endsImage()) },
  ];
  for (const [k, [w, h]] of Object.entries(SIZES)) {
    textures.push({ name: `out${k}`, width: w, height: h, format: 'rgba8Unorm' });
    textures.push({ name: `hist${k}`, width: w, height: h, format: 'rgba16Float' });
    textures.push({ name: `zero${k}`, width: w, height: h, format: 'rgba16Float' });
  }
  const scene = opts.timing || opts.evidence;
  if (scene) {
    textures.push({ name: 'scene', width: SW, height: SH, format: 'rgba16Float', data: data('scene.f32', sceneImage()) });
    for (let k = 0; k < BLOOM_LEVELS; k++) textures.push({ name: `L${k}`, width: bloomLevelSize(SW, SH, k)[0], height: bloomLevelSize(SW, SH, k)[1], format: 'rgba16Float' });
  }
  const out = name => join(dir, `${name}.out`);
  const once = (name, passes, read) => ({ name, warmup: 0, iterations: 1, passes, read: read.map(([texture, o]) => ({ texture, out: out(o) })) });
  const timed = (name, passes, read) => ({ ...once(name, passes, read), warmup: opts.timing ? WARMUP : 0, iterations: opts.timing ? ITERATIONS : 1 });
  const runs = MEASURED.map(([name, program, size, post]) =>
    once(name, [presentPass(program, size, INPUTS[size], post)], [[`out${size}`, name]]));
  if (scene) {
    runs.push(timed('scene-v1', [presentPass('v1', 'S', 'scene', {})], [['outS', 'scene-v1']]));
    runs.push(timed('scene-v2', [presentPass('v2', 'S', 'scene', { dither: 1, frame: 7 })], [['outS', 'scene-v2']]));
    runs.push(timed('scene-v2-chain', chainPasses(), [['outS', 'scene-v2-chain']]));
  }
  const cfg = file('config.json', JSON.stringify({ programs, textures, runs }));
  const reply = JSON.parse(execFileSync('swift', [join(HERE, 'present-v2-metal.swift'), cfg], { encoding: 'utf8', maxBuffer: 1 << 26 }));
  if (reply.skipped) return reply;
  const read = name => new Uint8Array(readFileSync(out(name)));
  const images = {};
  for (const r of runs) for (const x of r.read) images[x.out.slice(dir.length + 1, -4)] = read(x.out.slice(dir.length + 1, -4));
  return { ...reply, images };
}

// ---------- WebGL2 leg ----------

// Runs in the page: draws each run through the GLSL ES 3.00 pass as the web host draws it (an
// RGBA8 colour target and an RGBA16F history target, the inputs RGBA16F with the linear clamp
// sampler, as the Metal leg binds them) and returns the colour target's codes, rows top-down.
function webglPage({ vertex, shaders, inputs, runs, blockSize }) {
  const fromB64 = s => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
  const toB64 = u8 => {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const gl = document.createElement('canvas').getContext('webgl2', { antialias: false });
  if (!gl) return { fatal: 'no webgl2' };
  if (!gl.getExtension('EXT_color_buffer_float')) return { fatal: 'no EXT_color_buffer_float' };
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  const compile = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    return sh;
  };
  const vs = compile(gl.VERTEX_SHADER, vertex);
  const programs = {};
  for (const [name, src] of Object.entries(shaders)) {
    const p = gl.createProgram();
    gl.attachShader(p, vs); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, src));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`${name}: ${gl.getProgramInfoLog(p)}`);
    gl.uniformBlockBinding(p, gl.getUniformBlockIndex(p, 'PresentBlock'), 0);
    gl.useProgram(p);
    ['uA', 'uB', 'uH'].forEach((n, i) => gl.uniform1i(gl.getUniformLocation(p, n), i));
    gl.uniform1i(gl.getUniformLocation(p, 'uBloom'), 4);
    programs[name] = p;
  }
  const texture = (internal, w, h, format, type, data = null) => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  };
  // Input rows are stored top-down; VERTEX_300's vUV has its origin top-left, so row y of the
  // upload is the row the pass sees at vUV.y = (y + 0.5) / h.
  const inputTex = Object.fromEntries(Object.entries(inputs).map(([k, { w, h, data }]) =>
    [k, texture(gl.RGBA16F, w, h, gl.RGBA, gl.FLOAT, new Float32Array(fromB64(data).buffer))]));
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const ubo = gl.createBuffer();
  gl.bindBuffer(gl.UNIFORM_BUFFER, ubo);
  gl.bufferData(gl.UNIFORM_BUFFER, blockSize, gl.DYNAMIC_DRAW);
  const images = {};
  for (const run of runs) {
    const { w, h } = inputs[run.input];
    const color = texture(gl.RGBA8, w, h, gl.RGBA, gl.UNSIGNED_BYTE);
    const hist = texture(gl.RGBA16F, w, h, gl.RGBA, gl.HALF_FLOAT);
    const zero = texture(gl.RGBA16F, w, h, gl.RGBA, gl.HALF_FLOAT);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, hist, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return { fatal: `${run.name}: framebuffer incomplete` };
    gl.useProgram(programs[run.program]);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, fromB64(run.block));
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, ubo);
    const a = inputTex[run.input];
    [a, a, zero, null, a].forEach((t, unit) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); });
    gl.viewport(0, 0, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const px = new Uint8Array(w * h * 4);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    // readPixels rows are bottom-up; the metrics read rows top-down, as the Metal leg returns them.
    const top = new Uint8Array(px.length);
    for (let r = 0; r < h; r++) top.set(px.subarray(r * w * 4, (r + 1) * w * 4), (h - 1 - r) * w * 4);
    images[run.name] = toB64(top);
    for (const t of [color, hist, zero]) gl.deleteTexture(t);
    gl.deleteFramebuffer(fbo);
  }
  const error = gl.getError();
  if (error) return { fatal: `GL error 0x${error.toString(16)}` };
  return { renderer, images };
}

async function renderWebGL() {
  const v1Source = readFileSync(resolve(ROOT, opts.v1), 'utf8');
  const b64 = f => Buffer.from(f.buffer, f.byteOffset, f.byteLength).toString('base64');
  const inputs = Object.fromEntries(Object.entries(INPUTS).map(([size, name]) => {
    const [w, h] = SIZES[size];
    return [name, { w, h, data: b64(INPUT_IMAGES[name]()) }];
  }));
  const runs = MEASURED.map(([name, program, size, post]) =>
    ({ name, program, input: INPUTS[size], block: b64(presentBlock(...SIZES[size], post)) }));
  const args = [...(opts.gpu ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--enable-unsafe-swiftshader']), '--mute-audio'];
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ args });
  try {
    const page = await browser.newPage();
    const reply = await page.evaluate(webglPage, {
      vertex: VERTEX_300, shaders: { v1: presentGLSL300({ source: v1Source }), v2: presentGLSL300() },
      inputs, runs, blockSize: presentBlockSize(),
    });
    if (reply.fatal) return { skipped: reply.fatal };
    const images = Object.fromEntries(Object.entries(reply.images).map(([k, v]) => [k, new Uint8Array(Buffer.from(v, 'base64'))]));
    return { device: reply.renderer, images };
  } finally {
    await browser.close();
  }
}

// ---------- Metrics ----------

const codesAt = (img, w, x, y) => { const o = (y * w + x) * 4; return [img[o], img[o + 1], img[o + 2]]; };
const rampCodes = img => ramp.map((_, i) => codesAt(img, RW, (i % RAMP_COLS) * BLOCK + 1, Math.floor(i / RAMP_COLS) * BLOCK + 1));
const gradientRows = img => Array.from({ length: GH }, (_, y) => Array.from({ length: GW }, (_, x) => img[(y * GW + x) * 4]));
const ideal = Array.from({ length: GW }, (_, i) => { const v = gradientValue(i); return srgbEncode(tonemapV2([v, v, v])[0]); });

function agreement(got, want) {
  let max = 0, off = 0;
  got.forEach((g, i) => g.forEach((v, c) => { const d = Math.abs(v - want[i][c]); if (d > max) max = d; if (d) off++; }));
  return { maxCodes: max, differing: off, of: got.length * 3 };
}

const stats = ms => {
  const s = [...ms].sort((a, b) => a - b);
  const q = p => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { median: q(0.5), p95: q(0.95), min: s[0], n: s.length };
};

// ---------- PNG ----------

function png(path, w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w * 3; x++) raw[y * (w * 3 + 1) + 1 + x] = rgb[y * w * 3 + x];
  }
  const chunk = (type, body) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
    const tb = Buffer.concat([Buffer.from(type, 'ascii'), body]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(tb) >>> 0);
    return Buffer.concat([len, tb, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  writeFileSync(path, Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]));
}

// A w x h tile of an RGBA8 image: (x0, y0) top-left, step source pixels per tile pixel (point
// sampled), codes times gain.
function tile(img, iw, x0, y0, w, h, step = 1, gain = 1) {
  const t = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = ((y0 + y * step) * iw + x0 + x * step) * 4;
      for (let c = 0; c < 3; c++) t[(y * w + x) * 3 + c] = Math.min(255, img[o + c] * gain);
    }
  }
  return t;
}

function sheet(tiles, cols, w, h, gap = 8) {
  const rows = Math.ceil(tiles.length / cols);
  const W = cols * w + (cols + 1) * gap, H = rows * h + (rows + 1) * gap;
  const s = new Uint8Array(W * H * 3).fill(48);
  tiles.forEach((t, i) => {
    const ox = gap + (i % cols) * (w + gap), oy = gap + Math.floor(i / cols) * (h + gap);
    for (let y = 0; y < h; y++) s.set(t.subarray(y * w * 3, (y + 1) * w * 3), ((oy + y) * W + ox) * 3);
  });
  return { W, H, s };
}

function writeEvidence(dir, images) {
  mkdirSync(dir, { recursive: true });
  const names = ['scene-v1', 'scene-v2', 'scene-v2-chain'];
  for (const n of names) png(join(dir, `${n}-half.png`), SW / 2, SH / 2, tile(images[n], SW, 0, 0, SW / 2, SH / 2, 2));
  // Contact sheet, columns v1 | v2 (post off, dither 1) | v2 chain (bloom, aberration, grain):
  // the scene at quarter size; the dark gradient at full size, codes x8; the hue bars' bright
  // end at full size.
  const tiles = [];
  for (const n of names) tiles.push(tile(images[n], SW, 0, 0, 480, 270, 4));
  for (const n of names) tiles.push(tile(images[n], SW, 0, SCENE_BARS, 480, 270, 1, 8));
  for (const n of names) tiles.push(tile(images[n], SW, 720, SCENE_BARS - 270, 480, 270));
  const { W, H, s } = sheet(tiles, 3, 480, 270);
  png(join(dir, 'contact.png'), W, H, s);
}

// ---------- Main ----------

// The hue, banding, ends and model measurements of one leg's images; failures are prefixed with
// the leg.
function measure(leg, images, fail) {
  const out = {};
  const r1 = rampCodes(images['ramp-v1']), r2 = rampCodes(images['ramp-v2']);
  const rampIn = ramp.map(r => r.x.map(roundHalf));
  out.hue = {
    v1: hueError(ramp, r1, { levels: 255 }),
    v2: hueError(ramp, r2, { levels: 255 }),
  };
  out.model = {
    rampV1: agreement(r1, rampIn.map(x => presentPixel(x, { version: 1 }))),
    rampV2: agreement(r2, rampIn.map(x => presentPixel(x, { version: 2 }))),
  };
  for (const v of ['v1', 'v2']) delete out.hue[v].worst;

  const g1 = gradientRows(images['gradient-v1']), g2 = gradientRows(images['gradient-v2']);
  out.banding = { v1: banding(g1, ideal), v2: banding(g2, ideal) };
  const gWant = (version, dither) => g1.map((row, y) => row.map((_, x) => {
    const v = roundHalf(gradientValue(x));
    return presentPixel([v, v, v], { version, dither, px: x, py: y })[0];
  }));
  const flat = rows => rows.flat().map(v => [v]);
  out.model.gradientV1 = agreement(flat(g1), flat(gWant(1, 0)));
  out.model.gradientV2 = agreement(flat(g2), flat(gWant(2, 1)));

  let endsOff = 0;
  const ends = images['ends-v2'];
  for (let i = 0; i < EW * EH; i++) {
    const want = i % EW < EW / 2 ? 0 : 255;
    for (let c = 0; c < 3; c++) if (ends[i * 4 + c] !== want) endsOff++;
  }
  out.ends = { differing: endsOff, of: EW * EH * 3 };
  const bad = m => fail.push(`${leg}: ${m}`);
  if (endsOff) bad(`${endsOff} black or white channel(s) off 0 or 255 under the dither`);

  const h2 = out.hue.v2, b2 = out.banding.v2;
  if (!(out.hue.v1.max > 20)) bad(`the hue metric no longer sees v1's shift (${out.hue.v1.max})`);
  if (h2.max > LIMITS.hueCodes) bad(`v2 hue error on codes ${h2.max.toFixed(3)} > ${LIMITS.hueCodes} degrees`);
  if (h2.counted < ramp.length * 0.6) bad(`only ${h2.counted} ramp entries counted`);
  if (b2.localStep > LIMITS.bandStep) bad(`v2 dithered step ${b2.localStep.toFixed(3)} > ${LIMITS.bandStep} codes`);
  if (b2.maxRun > LIMITS.bandRun) bad(`v2 dithered run ${b2.maxRun} > ${LIMITS.bandRun} px`);
  for (const [k, a] of Object.entries(out.model)) if (a.maxCodes > 1) bad(`${k}: GPU and model ${a.maxCodes} codes apart`);
  return out;
}

const f = (v, d = 3) => v.toFixed(d);
function print(leg, device, r) {
  const h2 = r.hue.v2, b2 = r.banding.v2;
  console.log(`present-v2-check ${leg} on ${device}`);
  console.log(`  hue error on codes (max/mean, degrees): v1 ${f(r.hue.v1.max)}/${f(r.hue.v1.mean)}  v2 ${f(h2.max)}/${f(h2.mean)}  (${h2.counted}/${ramp.length} counted)`);
  console.log(`  banding (max run px, step codes): v1 ${r.banding.v1.maxRun}, ${f(r.banding.v1.localStep)}  v2 ${b2.maxRun}, ${f(b2.localStep)}`);
  console.log(`  ends: ${r.ends.differing}/${r.ends.of} black/white channels off`);
  for (const [k, a] of Object.entries(r.model)) console.log(`  model ${k}: max ${a.maxCodes} code(s), ${a.differing}/${a.of} differ`);
}

const fail = [];
const report = { v1: opts.v1, limits: LIMITS, legs: {} };

// WebGL2: every host. A browser without WebGL2 or float render targets fails: the leg is required.
const web = opts['no-webgl'] ? { off: true } : await renderWebGL();
if (web.off) {
  console.log('present-v2-check: WebGL2 skipped (--no-webgl)');
} else if (web.skipped) {
  fail.push(`webgl2: leg did not run (${web.skipped})`);
} else {
  report.legs.webgl2 = { device: web.device, ...measure('webgl2', web.images, fail) };
  print('webgl2', web.device, report.legs.webgl2);
}

// Metal: off macOS it cannot run, so it is skipped. On macOS (the gate host) it is required.
if (process.platform !== 'darwin') {
  console.log(`present-v2-check: Metal skipped (${process.platform} host, Metal is macOS only)`);
} else if (spawnSync('swift', ['--version'], { stdio: 'ignore' }).error) {
  fail.push('metal: swift not on PATH; the Metal leg is required on macOS');
} else {
  const result = withTempDir('present-v2-check', render);
  if (result.skipped) {
    fail.push(`metal: leg did not run (${result.skipped}); it is required on macOS`);
  } else {
    const { images } = result;
    const metal = report.legs.metal = { device: result.device, ...measure('metal', images, fail) };
    if (opts.timing) {
      metal.timing = {
        what: `GPU time of one command buffer (gpuEndTime - gpuStartTime), ${SW}x${SH}, ${WARMUP} warm-up then ${ITERATIONS} iterations, on ${result.device}`,
        runs: Object.fromEntries(result.runs.filter(r => r.name.startsWith('scene')).map(r => [r.name, stats(r.gpuMs)])),
      };
      const chain = metal.timing.runs['scene-v2-chain'];
      if (chain.median > LIMITS.chainMs) fail.push(`metal: chain median ${chain.median.toFixed(3)} ms > ${LIMITS.chainMs} ms`);
    }
    if (opts.evidence) writeEvidence(resolve(opts.evidence), images);
    print('metal', result.device, metal);
    if (metal.timing) for (const [k, t] of Object.entries(metal.timing.runs)) console.log(`  ${k}: median ${f(t.median)} ms, p95 ${f(t.p95)} ms, min ${f(t.min)} ms (n ${t.n})`);
  }
}
if (opts.json) writeFileSync(opts.json, `${JSON.stringify(report, null, 2)}\n`);

if (fail.length) {
  for (const m of fail) console.error(`FAIL ${m}`);
  process.exit(1);
}
console.log(`present-v2-check: ok (${Object.keys(report.legs).join(', ')})`);
