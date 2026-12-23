// SPDX-License-Identifier: AGPL-3.0-only
// GPU check for HDR output (OSC-0061, openspec/changes/hdr-output/): draws the present pass with
// its HDR option and both HDR passes (shaders/hdr/) through their GLSL ES 3.00 leg on WebGL2, in
// the pinned Playwright Chromium, and compares every target with hdr-model.mjs. It also checks on
// the drawn pixels that the option leaves the SDR picture as it was, that nothing passes the
// headroom, that overlay regions, a host layer and saturated reds get no highlight, and that a
// strobing scene cannot flash it.
//
//   node tools/shader/hdr-check.mjs [--gpu]
//
// SwiftShader by default; --gpu uses the hardware backend. The Metal leg compiles from the same
// source in `hdr.mjs --check`; no display is needed, the targets are read back as floats.
import { parseArgs } from 'node:util';
import { DEFAULT_CONFIG, packOverlay } from '../../hosts/web/overlay.js';
import { HDR_LIMITS, cellDemand, cellStep, composePixel, opposingPairs, presentHighlight } from './hdr-model.mjs';
import { HDR_BLOCK_SIZE, HDR_PASSES, hdrGLSL300 } from './hdr.mjs';
import { srgbDecode } from './present-model.mjs';
import { HDR_GRID, hdrBlock } from './present-post.mjs';
import { PRESENT_HEAD, PRESENT_POST_OFFSET, presentBlockSize, presentGLSL300, presentPost } from './present.mjs';
import { VERTEX_300 } from './wrap.mjs';

const { values: opts } = parseArgs({ options: { gpu: { type: 'boolean', default: false } } });
const W = 320, H = 180;
// A light-text region without feather over the bright field, and a layer that repaints one strip.
const REGION = { x: 0.1, y: 0.55, width: 0.3, height: 0.25, corner_radius: 0, feather: 0, strength: 1, mode: 1 };
const LAYER = 'vec3 oscillux_present_layer(vec2 uv, vec3 c) { return uv.y > 0.8 ? vec3(0.2) : c; }';

// Top half: hues over exposure, 2^-3 to 2^6. Bottom half: a field far above white with a dark
// gap, and a dim right-hand side.
const SCENES = {
  mixed: (u, v) => {
    if (v < 0.5) {
      const h = Math.floor(u * 12) / 2, k = 2 ** (-3 + 18 * v), f = t => { const q = (t + h) % 6; return 1 - 0.9 * Math.max(0, Math.min(q, 4 - q, 1)); };
      return [f(5) * k, f(3) * k, f(1) * k];
    }
    if (u > 0.6) return [0.05, 0.04, 0.03];
    return Math.abs(u - 0.5) < 0.02 ? [0.02, 0.02, 0.02] : [40, 30, 18];
  },
  spot: (u, v) => { const k = 30 * Math.exp(-((u - 0.3) ** 2 + (v - 0.4) ** 2) / 0.004); return [k + 0.02, 0.8 * k + 0.02, 0.5 * k + 0.02]; },
  field: () => [40, 34, 24],
  dark: () => [0.01, 0.01, 0.01],
};

const CASES = [
  ...[1, 2, 4, 8].map(headroom => ({ name: `headroom ${headroom}`, scene: 'mixed', headroom, frames: 30 })),
  { name: 'limiter holding', scene: 'spot', headroom: 4, frames: 40, dim: 0.7 },
  { name: 'text region', scene: 'mixed', headroom: 4, frames: 60, region: true },
  { name: 'host layer', scene: 'mixed', headroom: 4, frames: 60, layer: true },
  { name: 'bright field', scene: 'field', headroom: 8, frames: 60 },
  { name: 'strobe', scene: 'spot', headroom: 8, frames: 60, half: 1 },
  { name: 'slow strobe', scene: 'spot', headroom: 8, frames: 60, half: 10 },
];

const b64 = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');
const floats = s => { const b = Buffer.from(s, 'base64'); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };

function presentBlock({ headroom, region }) {
  const f = new Float32Array(presentBlockSize() / 4);
  f.set([1, 1, 1, 0]);
  packOverlay({ ...DEFAULT_CONFIG, viewport_width: W, viewport_height: H }, region ? [REGION] : [],
    new Uint8Array(f.buffer, PRESENT_HEAD, PRESENT_POST_OFFSET - PRESENT_HEAD));
  f.set(presentPost({ headroom, dither: 1, frame: 3 }), PRESENT_POST_OFFSET / 4);
  return f;
}

function sceneImage(scene) {
  const f = new Float32Array(W * H * 4);
  for (let y = 0, o = 0; y < H; y++) for (let x = 0; x < W; x++, o += 4) f.set([...scene((x + 0.5) / W, (y + 0.5) / H), 1], o);
  return f;
}

// Runs in the page. Every pass draws top row first, so a target's row y is vUV.y = (y + 0.5) / h.
function hdrPage({ vertex, programs, scenes, cases, W, H, grid, sizes }) {
  const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const out = a => {
    const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    let s = '';
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const gl = document.createElement('canvas').getContext('webgl2', { antialias: false });
  if (!gl) return { fatal: 'no webgl2' };
  if (!gl.getExtension('EXT_color_buffer_float') || !gl.getExtension('OES_texture_float_linear')) return { fatal: 'no float targets' };
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const vs = compile(gl.VERTEX_SHADER, vertex.replace('vec4(aPos, 0.0, 1.0)', 'vec4(aPos.x, -aPos.y, 0.0, 1.0)'));
  const units = { uA: 0, uB: 1, uH: 2, uL: 3, uBloom: 4, uShown: 0, uPresent: 1, uHighlight: 2, uCells: 3 };
  const prog = Object.fromEntries(Object.entries(programs).map(([name, { source, block }]) => {
    const p = gl.createProgram();
    gl.attachShader(p, vs); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, source)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`${name}: ${gl.getProgramInfoLog(p)}`);
    gl.uniformBlockBinding(p, gl.getUniformBlockIndex(p, block), 0);
    gl.useProgram(p);
    for (const [n, unit] of Object.entries(units)) { const l = gl.getUniformLocation(p, n); if (l) gl.uniform1i(l, unit); }
    return [name, p];
  }));
  const texture = (internal, w, h, format, type, data = null) => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  };
  const target = (w, h, codes) => (codes ? texture(gl.RGBA8, w, h, gl.RGBA, gl.UNSIGNED_BYTE) : texture(gl.RGBA16F, w, h, gl.RGBA, gl.FLOAT));
  const framebuffer = textures => {
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    textures.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0));
    gl.drawBuffers(textures.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('framebuffer incomplete');
    return f;
  };
  const read = (f, index, w, h, codes) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.readBuffer(gl.COLOR_ATTACHMENT0 + index);
    const px = codes ? new Uint8Array(w * h * 4) : new Float32Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, codes ? gl.UNSIGNED_BYTE : gl.FLOAT, px);
    return px;
  };
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const ubo = Object.fromEntries(Object.entries(sizes).map(([k, size]) => {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.UNIFORM_BUFFER, b); gl.bufferData(gl.UNIFORM_BUFFER, size, gl.DYNAMIC_DRAW);
    return [k, b];
  }));
  const draw = (name, block, data, textures, f, w, h) => {
    gl.useProgram(prog[name]);
    gl.bindBuffer(gl.UNIFORM_BUFFER, ubo[block]);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, data);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, ubo[block]);
    textures.forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); });
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.viewport(0, 0, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const input = Object.fromEntries(Object.entries(scenes).map(([k, s]) =>
    [k, texture(gl.RGBA16F, W, H, gl.RGBA, gl.FLOAT, new Float32Array(bytes(s).buffer))]));
  const none = target(W, H), hist = target(W, H);
  const results = cases.map(c => {
    const block = bytes(c.presentBlock), hdr = bytes(c.hdrBlock), layer = c.layer ? 'Layer' : '';
    const scene = name => {
      const a = input[name], color = target(W, H, true), highlight = target(W, H), sdr = target(W, H, true);
      const f = framebuffer([color, hist, highlight]);
      draw(`hdr${layer}`, 'present', block, [a, a, none, none, a], f, W, H);
      const present = read(f, 0, W, H, true), fs = framebuffer([sdr, hist]);
      draw(`sdr${layer}`, 'present', block, [a, a, none, none, a], fs, W, H);
      const shown = present.map((v, i) => (i % 4 === 3 ? v : Math.floor(v * c.dim)));
      return {
        color, highlight, shown: texture(gl.RGBA8, W, H, gl.RGBA, gl.UNSIGNED_BYTE, shown),
        data: { present: out(present), shown: out(shown), sdr: out(read(fs, 0, W, H, true)), highlight: out(read(f, 2, W, H)) },
      };
    };
    const lit = scene(c.scene), off = c.half ? scene('dark') : null;
    let cells = [0, 1].map(() => { const t = target(...grid); return { t, f: framebuffer([t]) }; });
    for (const { f } of cells) { gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    const history = [];
    let composed;
    const o = target(W, H), fo = framebuffer([o]);
    for (let i = 0; i < c.frames; i++) {
      const s = c.half && Math.floor(i / c.half) % 2 ? off : lit;
      const [last, next] = cells;
      draw('cells', 'hdr', hdr, [s.shown, s.color, s.highlight, last.t], next.f, ...grid);
      history.push(out(read(next.f, 0, ...grid)));
      if (s === lit) {
        draw('compose', 'hdr', hdr, [s.shown, s.color, s.highlight, next.t], fo, W, H);
        composed = { frame: i, pixels: null };
        if (i + 1 >= c.frames - (c.half || 0)) composed.pixels = out(read(fo, 0, W, H));
      }
      cells = [next, last];
    }
    if (!composed.pixels) composed.pixels = out(read(fo, 0, W, H));
    return { name: c.name, ...lit.data, history, composed };
  });
  const error = gl.getError();
  if (error) return { fatal: `GL error 0x${error.toString(16)}` };
  return { renderer: gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER), results };
}

const SECONDS = 1 / 60;
const cases = CASES.map(c => ({
  dim: 1, ...c, presentBlock: b64(presentBlock(c)), hdrBlock: b64(hdrBlock({ headroom: c.headroom, seconds: SECONDS })),
}));
const programs = {
  sdr: { source: presentGLSL300(), block: 'PresentBlock' },
  hdr: { source: presentGLSL300({ hdr: true }), block: 'PresentBlock' },
  sdrLayer: { source: presentGLSL300({ layer: LAYER }), block: 'PresentBlock' },
  hdrLayer: { source: presentGLSL300({ layer: LAYER, hdr: true }), block: 'PresentBlock' },
  ...Object.fromEntries(HDR_PASSES.map(p => [p.name, { source: hdrGLSL300(p), block: 'HdrBlock' }])),
};

const { chromium } = await import('playwright');
const browser = await chromium.launch({
  args: [...(opts.gpu ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--enable-unsafe-swiftshader']), '--mute-audio'],
});
let reply;
try {
  const page = await browser.newPage();
  reply = await page.evaluate(hdrPage, {
    vertex: VERTEX_300, programs, cases, W, H, grid: HDR_GRID,
    scenes: Object.fromEntries(Object.entries(SCENES).map(([k, s]) => [k, b64(sceneImage(s))])),
    sizes: { present: presentBlockSize(), hdr: HDR_BLOCK_SIZE },
  });
} finally {
  await browser.close();
}
if (reply.fatal) {
  console.error(`hdr-check: ${reply.fatal}`);
  process.exit(1);
}

const failures = [];
const check = (ok, message) => { if (!ok) failures.push(message); };
// Half-float targets and the GPU's pow keep a composed channel within this of the model.
const near = (a, b) => Math.abs(a - b) <= 0.004 + 0.01 * Math.abs(b);
const inRegion = (x, y) => {
  const u = (x + 0.5) / W, v = (y + 0.5) / H;
  return u > REGION.x && u < REGION.x + REGION.width && v > REGION.y && v < REGION.y + REGION.height;
};

console.log(`hdr-check on ${reply.renderer}`);
for (const [n, r] of reply.results.entries()) {
  const c = cases[n], scene = SCENES[c.scene];
  const present = Buffer.from(r.present, 'base64'), shown = Buffer.from(r.shown, 'base64'), sdr = Buffer.from(r.sdr, 'base64');
  const highlight = floats(r.highlight), out = floats(r.composed.pixels), history = r.history.map(floats);
  check(present.equals(sdr), `${c.name}: the HDR option changed the SDR picture`);

  // The frame the passes saw, for the model.
  const frame = { w: W, h: H, shown: new Float64Array(W * H * 3), present: new Float64Array(W * H * 3), highlight: new Float64Array(W * H) };
  let lit = 0, worstHighlight = 0;
  for (let i = 0; i < W * H; i++) {
    for (let k = 0; k < 3; k++) { frame.shown[i * 3 + k] = shown[i * 4 + k] / 255; frame.present[i * 3 + k] = present[i * 4 + k] / 255; }
    const e = highlight[i * 4], x = i % W, y = (i - x) / W, u = (x + 0.5) / W, v = (y + 0.5) / H;
    frame.highlight[i] = e;
    if (e > 0) lit++;
    // Region edges are dilated by three quarters of a pixel, so the model leaves out a border.
    const skip = (c.region && REGION.x - 0.01 < u && u < REGION.x + REGION.width + 0.01 && REGION.y - 0.01 < v && v < REGION.y + REGION.height + 0.01)
      || (c.layer && v > 0.8);
    const want = skip ? 0 : presentHighlight(scene(u, v), c.headroom);
    if (!skip) worstHighlight = Math.max(worstHighlight, Math.abs(e - want) / Math.max(want, 0.5));
    if (c.region && inRegion(x, y)) check(e === 0, `${c.name}: highlight ${e} inside the region at ${x},${y}`);
    if (c.layer && v > 0.81) check(e === 0, `${c.name}: highlight ${e} under the layer at ${x},${y}`);
  }
  check(worstHighlight < 0.01, `${c.name}: highlight ${worstHighlight} from the model`);
  check(c.headroom > 1 ? lit > 0 : lit === 0, `${c.name}: ${lit} pixels with a highlight`);

  // The cells pass, every frame.
  const on = cellDemand(frame, c.headroom), off = on.map(() => 0);
  let last = null, atCompose = null, worstCell = 0, worstRise = 0;
  history.forEach((h, i) => {
    last = cellStep(c.half && Math.floor(i / c.half) % 2 ? off : on, last, SECONDS);
    if (i === r.composed.frame) atCompose = last;
    last.allowed.forEach((a, j) => {
      worstCell = Math.max(worstCell, Math.abs(h[j * 4] - a), Math.abs(h[j * 4 + 1] - last.want[j]) / Math.max(1, last.want[j]));
      worstRise = Math.max(worstRise, h[j * 4] - (i ? history[i - 1][j * 4] : 0));
    });
  });
  check(worstCell < 0.004, `${c.name}: a part is ${worstCell} from the model`);
  check(worstRise <= HDR_LIMITS.rise * SECONDS + 5e-4, `${c.name}: a part rose ${worstRise} in one frame`);
  const parts = on.length, end = history.at(-1);
  const pairs = Math.max(...Array.from({ length: parts }, (_, j) => opposingPairs(history.map(h => h[j * 4]))));
  check(pairs <= 2, `${c.name}: ${pairs} pairs of opposing changes`);
  const mean = Array.from({ length: parts }, (_, j) => end[j * 4]).reduce((a, b) => a + b, 0) / parts;
  check(mean <= HDR_LIMITS.frameCap + 0.002, `${c.name}: mean highlight ${mean}`);

  // The composed frame.
  let top = 0, worstPixel = 0;
  for (let i = 0; i < W * H; i++) {
    const x = i % W, y = (i - x) / W;
    const want = composePixel(frame, atCompose, (x + 0.5) / W, (y + 0.5) / H, c.headroom);
    for (let k = 0; k < 3; k++) {
      const got = out[i * 4 + k];
      top = Math.max(top, got);
      if (frame.highlight[i] === 0) check(Math.abs(got - srgbDecode(frame.shown[i * 3 + k])) < 1e-3, `${c.name}: SDR pixel ${x},${y} changed`);
      if (!near(got, want[k])) worstPixel = Math.max(worstPixel, Math.abs(got - want[k]));
    }
  }
  check(worstPixel === 0, `${c.name}: a pixel is ${worstPixel} from the model`);
  check(top <= c.headroom + 0.004 * c.headroom, `${c.name}: ${top} passes the headroom`);
  console.log(`  ${c.name.padEnd(16)} highlight off by ${worstHighlight.toFixed(4)}, parts ${worstCell.toFixed(4)}; peak ${top.toFixed(2)}, mean highlight ${mean.toFixed(3)}, pairs ${pairs}`);
}

if (failures.length) {
  for (const f of failures.slice(0, 20)) console.error(`FAIL ${f}`);
  console.error(`hdr-check: ${failures.length} failures`);
  process.exit(1);
}
console.log('hdr-check: ok');
