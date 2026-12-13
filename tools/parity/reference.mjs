// SPDX-License-Identifier: AGPL-3.0-only
// Reference golden set for cross-host parity (CORE-0130, ADR-0232 R3). Renders every web visual
// of shaders/manifest.json through the whole Oscillux frame: the visual's own pass on RGBA16F
// ping-pong targets, then the present pass (presentGLSL300) into an RGBA8 target with its history
// pair, as hosts/web/host.js draws it: the vivid head, the default overlay config with no
// regions, the visual's post block with one code of dither on the frame counter and bloom off.
// Audio comes from conformance/uniforms/sine-440.uniforms.golden.json, one golden frame a tick at
// dt = 1/60 from t = 0 (the goldens carry no beat clock: beat, beatPhase and beatCount are 0).
// Every visual runs its default preset (tools/shader/preset.mjs), as a host does on first play.
//
// Each visual's frames are PNGs (tools/parity/png.mjs, deterministic) under
// out/parity-reference/<id>/ with a visual-capture.v1 manifest, so tools/parity/analyze.mjs reads
// the reference as it reads any host's capture. conformance/visual-capture/reference.json records
// the stage, each frame's sha256 and the cross-host tolerance; the PNGs themselves are not
// tracked, as they regenerate byte for byte on the same host.
//
//   node tools/parity/reference.mjs                 render into out/parity-reference
//   node tools/parity/reference.mjs --check         render and compare with reference.json; exit 1 on drift
//   node tools/parity/reference.mjs --write         render and rewrite reference.json's frame hashes
//   node tools/parity/reference.mjs --gpu --out DIR render on the hardware backend (ANGLE on
//                                                   Metal on macOS) as a second host's capture
//   [--only id1,id2] [--size 480x270] [--frames 12]
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { DEFAULT_CONFIG, packOverlay } from '../../hosts/web/overlay.js';
import { loadManifest } from '../shader/manifest.mjs';
import { VIVID_SATURATION, VIVID_VIBRANCE } from '../shader/palette-tour.mjs';
import { PRESENT_HEAD, PRESENT_POST_OFFSET, presentBlockSize, presentGLSL300, presentPostFromVisual } from '../shader/present.mjs';
import { defaultPreset, presetUniforms } from '../shader/preset.mjs';
import { DEFAULT_TOLERANCE, REFERENCE_DIR, REFERENCE_PATH, captureErrors } from './analyze.mjs';
import { encodePng } from './png.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const INPUT = join(ROOT, 'conformance', 'uniforms', 'sine-440.uniforms.golden.json');
const { values: opts } = parseArgs({
  options: {
    out: { type: 'string', default: '' },
    only: { type: 'string', default: '' },
    size: { type: 'string', default: '480x270' },
    frames: { type: 'string', default: '12' },
    gpu: { type: 'boolean', default: false },
    check: { type: 'boolean', default: false },
    write: { type: 'boolean', default: false },
  },
});
const SIZE = /^(\d+)x(\d+)$/.exec(opts.size);
if (!SIZE) { console.error('reference.mjs: --size must be WxH'); process.exit(64); }
const W = Number(SIZE[1]), H = Number(SIZE[2]), FRAMES = parseInt(opts.frames, 10);
const OUT = opts.out ? resolve(opts.out) : REFERENCE_DIR;
const ONLY = opts.only.split(',').filter(Boolean);
if ((opts.check || opts.write) && (opts.gpu || opts.out || ONLY.length || opts.size !== '480x270' || opts.frames !== '12')) {
  console.error('reference.mjs: --check and --write take the reference stage only (no --gpu, --out, --only, --size or --frames)');
  process.exit(64);
}

const sha256 = b => createHash('sha256').update(b).digest('hex');
const inputBytes = readFileSync(INPUT);
const golden = JSON.parse(inputBytes);
if (golden.frames.length < FRAMES) throw new Error(`${INPUT} has ${golden.frames.length} frames, fewer than --frames ${FRAMES}`);
const audio = golden.frames.slice(0, FRAMES).map(f => ({ ...f.uniforms, beat: 0, beatPhase: 0, beatCount: 0, spectrum: f.spectrum }));

const manifest = loadManifest(join(ROOT, 'shaders', 'manifest.json'));
const unknown = ONLY.filter(id => !manifest.byId.has(id));
if (unknown.length) throw new Error(`unknown --only visual id(s): ${unknown.join(', ')}`);
const visuals = manifest.byTarget.web.filter(v => !ONLY.length || ONLY.includes(v.id)).map(v => ({
  id: v.id,
  tier: v.catalog?.tier ?? 'standard',
  fragment: manifest.wrapper.wrapGLSL300(v.body, v.imageInput),
  tuning: presetUniforms(defaultPreset(v), v),
  // The present block for every frame: the host's head, the packed default overlay, the post.
  blocks: Array.from({ length: FRAMES }, (_, frame) => {
    const f = new Float32Array(presentBlockSize() / 4);
    f.set([VIVID_SATURATION, 1, 1, VIVID_VIBRANCE]);
    packOverlay({ ...DEFAULT_CONFIG, viewport_width: W, viewport_height: H }, [],
      new Uint8Array(f.buffer, PRESENT_HEAD, PRESENT_POST_OFFSET - PRESENT_HEAD));
    const { post } = presentPostFromVisual(v.post, { dither: 1, frame, reducedMotion: false });
    post[0] = 0;
    f.set(post, PRESENT_POST_OFFSET / 4);
    return Array.from(f);
  }),
}));

let oscilluxSha = 'unknown';
try { oscilluxSha = execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { /* not a checkout */ }

// Page side: one WebGL2 context, set up once; renderVisual draws one visual's frames.
function setup({ vertex, presentSrc, W, H, blockSize }) {
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  // Kept in the document: a detached canvas is collected between evaluate calls and loses its context.
  document.body.appendChild(canvas);
  const gl = canvas.getContext('webgl2', { antialias: false });
  if (!gl) return { fatal: 'no webgl2' };
  if (!gl.getExtension('EXT_color_buffer_float')) return { fatal: 'no EXT_color_buffer_float' };
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  const vendor = info ? gl.getParameter(info.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR);
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const link = (v, fs) => {
    const p = gl.createProgram();
    gl.attachShader(p, v); gl.attachShader(p, fs);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  };
  const vs = compile(gl.VERTEX_SHADER, vertex);
  // Scene targets store rows in vUV order, as the hosts and render.mjs do.
  const vsFbo = compile(gl.VERTEX_SHADER, vertex.replace('gl_Position = vec4(aPos, 0.0, 1.0);',
    'gl_Position = vec4(aPos.x, -aPos.y, 0.0, 1.0);'));
  const texture = (internal, w, h, format, type, filter, data = null) => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  };
  const scene = [0, 1].map(() => {
    const t = texture(gl.RGBA16F, W, H, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR);
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { t, f };
  });
  // The artwork stand-in render.mjs uses.
  const ipix = new Uint8Array(64 * 64 * 4);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    const i = (y * 64 + x) * 4;
    ipix[i] = 40 + x * 2.5; ipix[i + 1] = 30 + y * 1.8; ipix[i + 2] = 120 + ((x + y) & 15) * 6; ipix[i + 3] = 255;
  }
  const imgTex = texture(gl.RGBA8, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR, ipix);
  const present = link(vs, compile(gl.FRAGMENT_SHADER, presentSrc));
  gl.uniformBlockBinding(present, gl.getUniformBlockIndex(present, 'PresentBlock'), 0);
  gl.useProgram(present);
  ['uA', 'uB', 'uH'].forEach((n, i) => gl.uniform1i(gl.getUniformLocation(present, n), i));
  gl.uniform1i(gl.getUniformLocation(present, 'uBloom'), 4);
  const ubo = gl.createBuffer();
  gl.bindBuffer(gl.UNIFORM_BUFFER, ubo);
  gl.bufferData(gl.UNIFORM_BUFFER, blockSize, gl.DYNAMIC_DRAW);
  const color = texture(gl.RGBA8, W, H, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
  const hist = [0, 1].map(() => texture(gl.RGBA16F, W, H, gl.RGBA, gl.HALF_FLOAT, gl.NEAREST));
  const fbos = hist.map(ht => {
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, ht, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    return f;
  });
  const drawQuad = () => {
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const b64 = u8 => {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const KEYS = ['amplitude', 'bass', 'mid', 'treble', 'beat', 'beatPhase', 'onset', 'bassImpact', 'level', 'spectralCentroid', 'flux', 'beatCount'];
  window.renderVisual = ({ fragment, tuning, blocks, audio, dt }) => {
    let prog;
    try { prog = link(vsFbo, compile(gl.FRAGMENT_SHADER, fragment)); } catch (e) { return { error: `${gl.isContextLost() ? 'context lost: ' : ''}${String(e.message || e).slice(0, 600)}` }; }
    for (const s of scene) { gl.bindFramebuffer(gl.FRAMEBUFFER, s.f); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
    for (const f of fbos) { gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]); }
    let [a, b] = scene, cur = 0;
    const px = new Uint8Array(W * H * 4), frames = [];
    for (let fr = 0; fr < audio.length; fr++) {
      gl.useProgram(prog);
      const U = n => gl.getUniformLocation(prog, n);
      gl.uniform2f(U('u.resolution'), W, H);
      gl.uniform1f(U('u.sensitivity'), tuning.sensitivity);
      gl.uniform1f(U('u.param0'), tuning.param0); gl.uniform1f(U('u.param1'), tuning.param1); gl.uniform1f(U('u.param2'), tuning.param2);
      gl.uniform1f(U('u.trailDecay'), tuning.trailDecay);
      gl.uniform4f(U('u.accent'), ...tuning.accent);
      gl.uniform4f(U('u.motion'), ...tuning.motion);
      gl.uniform4f(U('u.palette'), ...tuning.palette);
      gl.uniform4f(U('u.presentation0'), 0, 1, 0, 0);
      gl.uniform4f(U('u.presentation1'), 1, 0, 0, 0);
      gl.uniform4f(U('u.safeRect'), 0.05, 0.05, 0.05, 0.05);
      gl.uniform1i(U('uImage'), 0);
      gl.uniform1i(U('uPrev'), 1);
      gl.uniform1f(U('u.time'), fr * dt); gl.uniform1f(U('u.dt'), dt);
      for (const k of KEYS) gl.uniform1f(U('u.' + k), audio[fr][k]);
      gl.uniform4fv(U('u.spectrum[0]'), new Float32Array(audio[fr].spectrum));
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, imgTex);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, a.t);
      gl.bindFramebuffer(gl.FRAMEBUFFER, b.f);
      gl.viewport(0, 0, W, H);
      drawQuad();
      [a, b] = [b, a];
      gl.useProgram(present);
      gl.bindBuffer(gl.UNIFORM_BUFFER, ubo);
      gl.bufferSubData(gl.UNIFORM_BUFFER, 0, new Float32Array(blocks[fr]));
      gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, ubo);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, a.t);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, a.t);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, hist[cur]);
      gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, a.t);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbos[cur ^ 1]);
      gl.viewport(0, 0, W, H);
      drawQuad();
      cur ^= 1;
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
      frames.push(b64(px));
    }
    gl.deleteProgram(prog);
    const err = gl.getError();
    return err ? { error: `GL error 0x${err.toString(16)}` } : { frames };
  };
  return { renderer, vendor };
}

// Playwright is tools/shader's pinned dependency (make tools/shader/node_modules).
const { chromium } = createRequire(join(ROOT, 'tools', 'shader', 'package.json'))('playwright');
const args = [...(opts.gpu ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--enable-unsafe-swiftshader']), '--mute-audio'];
const browser = await chromium.launch({ args });
const failures = [];
const rendered = {};
let device;
try {
  const page = await browser.newPage();
  page.on('console', m => { if (m.type() === 'error') console.error('[page]', m.text().slice(0, 400)); });
  device = await page.evaluate(setup, { vertex: manifest.wrapper.VERTEX_300, presentSrc: presentGLSL300(), W, H, blockSize: presentBlockSize() });
  if (device.fatal) throw new Error(device.fatal);
  console.log(`reference: ${visuals.length} visuals, ${FRAMES} frames at ${W}x${H} on ${device.renderer}`);
  rmSync(OUT, { recursive: true, force: true });
  for (const v of visuals) {
    const r = await page.evaluate(arg => window.renderVisual(arg), { fragment: v.fragment, tuning: v.tuning, blocks: v.blocks, audio, dt: 1 / 60 });
    if (r.error) { failures.push(`${v.id}: ${r.error}`); continue; }
    const dir = join(OUT, v.id);
    mkdirSync(dir, { recursive: true });
    const frames = r.frames.map((s, i) => {
      // readPixels rows run bottom-up; PNG rows top-down.
      const raw = Buffer.from(s, 'base64'), px = new Uint8Array(raw.length), row = W * 4;
      for (let y = 0; y < H; y++) px.set(raw.subarray(y * row, (y + 1) * row), (H - 1 - y) * row);
      const bytes = encodePng(W, H, px);
      const file = `frame-${String(i).padStart(4, '0')}.png`;
      writeFileSync(join(dir, file), bytes);
      return { file, sha256: sha256(bytes), dt: 1 / 60, px };
    });
    let black = 0, frozen = 0;
    frames.forEach((f, i) => {
      if (f.px.every((c, k) => k % 4 === 3 || c <= 2)) black++;
      if (i > 0 && Buffer.compare(Buffer.from(f.px), Buffer.from(frames[i - 1].px)) === 0) frozen++;
    });
    const capture = {
      schema: 'visual-capture.v1',
      host: { name: opts.gpu ? 'oscillux-reference-gpu' : 'oscillux-reference', platform: 'web', repo: 'oscillux', sha: oscilluxSha.slice(0, 40) },
      oscillux: { sha: oscilluxSha.slice(0, 40) },
      device: { gpu: device.renderer, driver: device.vendor, refreshHz: 60, width: W, height: H },
      visual: { id: v.id, tier: v.tier, rung: 0 },
      track: { id: 'conformance/uniforms/sine-440.uniforms.golden.json', sha256: sha256(inputBytes) },
      reduceMotion: { enabled: false },
      transitions: [],
      frames: frames.map(({ file, sha256: h, dt }) => ({ file, sha256: h, dt })),
      // 12 frames are a fifth of a second: flash counts are the analyzer's to make.
      flashTransitions: { general: [0], red: [0] },
      gpuMs: null,
      blackFrames: black,
      frozenFrames: frozen,
    };
    const errors = captureErrors(capture);
    if (errors.length) throw new Error(`${v.id}: reference capture is invalid: ${errors.join('; ')}`);
    writeFileSync(join(dir, 'capture.json'), JSON.stringify(capture, null, 2) + '\n');
    rendered[v.id] = capture.frames.map(f => f.sha256);
  }
} finally {
  await browser.close();
}
for (const f of failures) console.error(`  ${f}`);
console.log(`reference: ${Object.keys(rendered).length} rendered, ${failures.length} failed, into ${OUT}`);
if (failures.length) process.exit(1);

if (opts.check || opts.write) {
  const old = existsSync(REFERENCE_PATH) ? JSON.parse(readFileSync(REFERENCE_PATH, 'utf8')) : null;
  if (opts.write) {
    const doc = {
      schema: 'oscillux-parity-reference.v1',
      description: 'The cross-host reference golden set (ADR-0232 R3): written by tools/parity/reference.mjs --write; frames regenerate into out/parity-reference.',
      stage: {
        renderer: device.renderer, vendor: device.vendor, backend: 'Playwright Chromium WebGL2, SwiftShader',
        width: W, height: H, frames: FRAMES, dt: 1 / 60,
        input: { id: 'conformance/uniforms/sine-440.uniforms.golden.json', sha256: sha256(inputBytes), beatClock: 'zero' },
        pipeline: 'visual pass (default preset, RGBA16F ping-pong) -> present pass (vivid head, DEFAULT_CONFIG overlay without regions, visual post block, dither 1 on the frame counter, bloom off) -> RGBA8',
      },
      tolerance: old?.tolerance ?? { ...DEFAULT_TOLERANCE, calibration: 'ADR-0232 R3 default, not yet calibrated' },
      visuals: Object.fromEntries(Object.entries(rendered).sort(([a], [b]) => a.localeCompare(b)).map(([id, frames]) => [id, { frames }])),
    };
    writeFileSync(REFERENCE_PATH, JSON.stringify(doc, null, 2) + '\n');
    console.log(`reference: wrote ${REFERENCE_PATH} (sha256 ${sha256(readFileSync(REFERENCE_PATH))})`);
  } else {
    if (!old) { console.error(`reference: no ${REFERENCE_PATH}; run with --write`); process.exit(1); }
    const drift = [];
    const ids = new Set([...Object.keys(old.visuals), ...Object.keys(rendered)]);
    for (const id of ids) {
      const want = old.visuals[id]?.frames, got = rendered[id];
      if (!want) drift.push(`${id}: rendered but not in reference.json`);
      else if (!got) drift.push(`${id}: in reference.json but not rendered`);
      else want.forEach((h, i) => { if (h !== got[i]) drift.push(`${id} frame ${i}: ${got[i]} is not ${h}`); });
    }
    for (const d of drift.slice(0, 20)) console.error(`  ${d}`);
    console.log(`reference: ${drift.length ? `${drift.length} drifted` : 'byte-identical to reference.json'}`);
    if (drift.length) process.exit(1);
  }
}
