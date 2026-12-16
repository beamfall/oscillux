// SPDX-License-Identifier: AGPL-3.0-only
// Red audit of the visual catalog through the frame flash limiter (CORE-0125, CORE-3328).
// Renders each bundled visual under WebGL2 (Playwright Chromium on the hardware GPU where there
// is one, else SwiftShader) through the shared present pass (shaders/present/present.glsl,
// per-visual post tuning, bloom chain when enabled, sRGB encode, dither and temporal history) at
// --size WxH (default 480x270) and either a fixed 60 Hz step or a recorded host dt trace
// (--dt-trace).
// Each frame goes through the reference model (limiter-model.mjs, WCAG geometry, bit-identical to
// the GPU passes by conformance/limiter/frame/) and the independent pixel auditor
// (limiter-audit.mjs, WCAG field), pattern auditor (limiter-pattern.mjs) and region-mean luma
// auditor (audit-metrics.mjs) run on both the input and the limiter's output.
//
// Per visual it reports:
//   - overFrames and overByDirection ({ lumaUp, lumaDown, redUp, redDown })
//   - heldMean, heldMax, heldMaxPx, fromPrev, and heldOutsideOver (Mean/Max/MaxPx/Frames)
//   - regionLumaIn and regionLumaOut (max 1/3 x 1/3 viewing-field mean luma transitions/s)
//   - redIn, redOut, lumaIn, lumaOut, redOverFrames, redOverOutFrames, patternIn, patternOut
//
// --audio lint|loud|calm|breakbeat|drop|rock selects the beat clock, loud full-band mix, calm
// quiet mix, or a short real-music clip analyzed through Oscillux DSP v4, mapper and reaction
// sampler; --audio-clip FILE loads a custom JSON audio clip. --dt-trace FILE (or `web`) replays
// recorded host frame intervals. --size WxH renders at a player's canvas size.
//
//   node tools/shader/limiter-red-audit.mjs [manifest.json ... | --release] [--only id1,id2]
//        [--beats 12] [--bpm 120] [--size 480x270] [--dt-trace FILE|web] [--jobs 6]
//        [--audio lint|loud|calm|breakbeat|drop|rock] [--audio-clip FILE] [--held-only]
//        [--max-held F] [--max-held-peak F] [--allow-held id1,id2] [--max-luma N]
//        [--max-pattern-frames N] [--max-calm-motion F] [--max-calm-motion-peak F]
//        [--max-calm-luma-delta F] [--max-calm-luma-range F] [--max-calm-beat-spike F]
//        [--out out/limiter-red-audit]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { AUDIO_CLIPS, loadAudioClip, sampleClipAt } from './audio-clips.mjs';
import { parseDtTrace, parseSize, resolveFrameSchedule } from './audit-metrics.mjs';
import { lintAudioAt, setUp } from './beat-lint.mjs';
import { heldBudgetVerdict } from './held-budget.mjs';
import { BLOCKS_X, BLOCKS_Y } from './limiter-model.mjs';
import { loadManifest, loadReleaseSet, mergeVisualSets, RELEASE_CATALOG, RELEASE_ORIGINALS, safetyFields } from './manifest.mjs';
import {
  BLOOM_BLOCK_SIZE, BLOOM_LEVELS, PRESENT_HEAD, PRESENT_POST_OFFSET, bloomLevelSize,
  bloomGLSL300, presentBlockSize, presentGLSL300,
} from './present.mjs';
import { VERTEX_300 } from './wrap.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const WEB_TRACE_PATH = join(HERE, 'traces', 'web-player-dt.json');
const USAGE = 'usage: limiter-red-audit.mjs [manifest.json ... | --release] [--only id1,id2] [--beats 12] [--bpm 120]\n' +
  '       [--size 480x270] [--dt-trace FILE|web] [--jobs 6] [--audio lint|loud|calm|breakbeat|drop|rock]\n' +
  '       [--audio-clip FILE] [--held-only] [--max-held F] [--max-held-peak F] [--allow-held id1,id2]\n' +
  '       [--max-luma N] [--max-pattern-frames N] [--max-calm-motion F] [--max-calm-motion-peak F]\n' +
  '       [--max-calm-luma-delta F] [--max-calm-luma-range F] [--max-calm-beat-spike F]\n' +
  '       [--check-safety | --write-safety] [--out DIR]';

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
const { values: opts, positionals } = parseArgs({
  args: isMain ? process.argv.slice(2) : [],
  allowPositionals: true,
  options: {
    out: { type: 'string', default: '' },
    only: { type: 'string', default: '' },
    bpm: { type: 'string', default: '120' },
    beats: { type: 'string', default: '12' },
    size: { type: 'string', default: '480x270' },
    'dt-trace': { type: 'string', default: '' },
    jobs: { type: 'string', default: '6' },
    audio: { type: 'string', default: 'lint' },
    'audio-clip': { type: 'string', default: '' },
    'max-held': { type: 'string', default: '' },
    'max-held-peak': { type: 'string', default: '' },
    'held-only': { type: 'boolean', default: false },
    'allow-held': { type: 'string', default: '' },
    'max-luma': { type: 'string', default: '' },
    'max-pattern-frames': { type: 'string', default: '' },
    'max-calm-motion': { type: 'string', default: '' },
    'max-calm-motion-peak': { type: 'string', default: '' },
    'max-calm-luma-delta': { type: 'string', default: '' },
    'max-calm-luma-range': { type: 'string', default: '' },
    'max-calm-beat-spike': { type: 'string', default: '' },
    release: { type: 'boolean', default: false },
    'check-safety': { type: 'boolean', default: false },
    'write-safety': { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
});
if (opts.help) { console.log(USAGE); process.exit(0); }

let W, H;
try { [W, H] = parseSize(opts.size); }
catch (e) { console.error(`limiter-red-audit: ${e.message}`); process.exit(64); }
if (W < BLOCKS_X || H < BLOCKS_Y) {
  console.error(`limiter-red-audit: --size ${W}x${H} must be at least ${BLOCKS_X}x${BLOCKS_Y} for the frame limiter`);
  process.exit(64);
}

const FPS = 60, BPM = Number(opts.bpm), BEATS = parseInt(opts.beats, 10);
const FRAMES = Math.round(BEATS * FPS * 60 / BPM);
const OUT = opts.out ? resolve(opts.out) : join(ROOT, 'out', 'limiter-red-audit');
const ONLY = opts.only.split(',').filter(Boolean);
const MAX_HELD = opts['max-held'] === '' ? Infinity : Number(opts['max-held']);
const MAX_HELD_PEAK = opts['max-held-peak'] === '' ? Infinity : Number(opts['max-held-peak']);
const HELD_ONLY = opts['held-only'];
const ALLOW_HELD = opts['allow-held'].split(',').filter(Boolean);
const MAX_LUMA = opts['max-luma'] === '' ? Infinity : Number(opts['max-luma']);
const MAX_PATTERN_FRAMES = opts['max-pattern-frames'] === '' ? Infinity : Number(opts['max-pattern-frames']);
const MAX_CALM_MOTION = opts['max-calm-motion'] === '' ? Infinity : Number(opts['max-calm-motion']);
const MAX_CALM_MOTION_PEAK = opts['max-calm-motion-peak'] === '' ? Infinity : Number(opts['max-calm-motion-peak']);
const MAX_CALM_LUMA_DELTA = opts['max-calm-luma-delta'] === '' ? Infinity : Number(opts['max-calm-luma-delta']);
const MAX_CALM_LUMA_RANGE = opts['max-calm-luma-range'] === '' ? Infinity : Number(opts['max-calm-luma-range']);
const MAX_CALM_BEAT_SPIKE = opts['max-calm-beat-spike'] === '' ? Infinity : Number(opts['max-calm-beat-spike']);
const SAFETY = opts['check-safety'] || opts['write-safety'];
const CALM_AUDIT = opts.audio === 'calm' || Number.isFinite(MAX_CALM_MOTION) || Number.isFinite(MAX_CALM_MOTION_PEAK) || Number.isFinite(MAX_CALM_LUMA_DELTA) || Number.isFinite(MAX_CALM_LUMA_RANGE) || Number.isFinite(MAX_CALM_BEAT_SPIKE);
const AUDIO_MODES = ['lint', 'loud', 'calm', ...AUDIO_CLIPS];

if (!(BPM > 0) || !(BEATS > 0) || !(FRAMES > 0)) {
  console.error('limiter-red-audit: --bpm and --beats must be positive');
  process.exit(64);
}
if (!opts['audio-clip'] && !AUDIO_MODES.includes(opts.audio)) {
  console.error(`limiter-red-audit: --audio must be one of ${AUDIO_MODES.join(', ')}`);
  process.exit(64);
}
if (!(MAX_HELD >= 0) || !(MAX_HELD_PEAK >= 0) || !(MAX_LUMA >= 0) || !(MAX_PATTERN_FRAMES >= 0)) {
  console.error('limiter-red-audit: --max-held/--max-held-peak must be fractions, and --max-luma/--max-pattern-frames counts');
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

let tracePath = '', traceDts = null;
if (opts['dt-trace']) {
  tracePath = opts['dt-trace'] === 'web' ? WEB_TRACE_PATH : resolve(opts['dt-trace']);
  try {
    traceDts = parseDtTrace(readFileSync(tracePath, 'utf8'));
  } catch (e) {
    console.error(`limiter-red-audit: --dt-trace ${tracePath}: ${e.message}`);
    process.exit(64);
  }
}
const schedule = resolveFrameSchedule({ frames: FRAMES, fps: FPS, beats: BEATS, bpm: BPM, dts: traceDts });
if (SAFETY && !(schedule.durationSec >= 1)) {
  console.error('limiter-red-audit: safety data needs at least a second of frames (--beats)');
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
const MODULES = new Map([
  ['limiter-model.mjs', join(HERE, 'limiter-model.mjs')],
  ['limiter-geometry.mjs', join(HERE, 'limiter-geometry.mjs')],
  ['limiter-audit.mjs', join(HERE, 'limiter-audit.mjs')],
  ['limiter-pattern.mjs', join(HERE, 'limiter-pattern.mjs')],
  ['audit-metrics.mjs', join(HERE, 'audit-metrics.mjs')],
  ['present-post.mjs', join(HERE, 'present-post.mjs')],
  ['overlay.js', join(ROOT, 'hosts', 'web', 'overlay.js')],
]);

// In the page: compiles the shared present pass and bloom chain once per page, and sets up the
// RGBA8 + RGBA16F history targets plus the 5 bloom mip targets.
async function setUpPresent({
  W, H, vertex, presentFrag, bloomFrags, blockSize, bloomBlockSize, bloomLevels,
  bloomLevelSizes, presentHead, presentPostOffset,
}) {
  const { DEFAULT_CONFIG, packOverlay } = await import('/overlay.js');
  const { presentBloom, presentPostFromVisual } = await import('/present-post.mjs');
  const { gl, quad } = window.lint;

  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      if (gl.isContextLost()) throw new Error('webgl context lost');
      throw new Error(gl.getShaderInfoLog(s));
    }
    return s;
  };
  const link = (vs, fs) => {
    const p = gl.createProgram();
    gl.attachShader(p, vs); gl.attachShader(p, fs); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      if (gl.isContextLost()) throw new Error('webgl context lost');
      throw new Error(gl.getProgramInfoLog(p));
    }
    return p;
  };
  const vs = compile(gl.VERTEX_SHADER, vertex);
  const vsFbo = compile(gl.VERTEX_SHADER, vertex.replace('gl_Position = vec4(aPos, 0.0, 1.0);',
    'gl_Position = vec4(aPos.x, -aPos.y, 0.0, 1.0);'));

  const presentProg = link(vs, compile(gl.FRAGMENT_SHADER, presentFrag));
  gl.useProgram(presentProg);
  gl.uniformBlockBinding(presentProg, gl.getUniformBlockIndex(presentProg, 'PresentBlock'), 0);
  gl.uniform1i(gl.getUniformLocation(presentProg, 'uA'), 0);
  gl.uniform1i(gl.getUniformLocation(presentProg, 'uB'), 1);
  gl.uniform1i(gl.getUniformLocation(presentProg, 'uH'), 2);
  gl.uniform1i(gl.getUniformLocation(presentProg, 'uBloom'), 4);

  const bloomProgs = {};
  for (const [stage, frag] of Object.entries(bloomFrags)) {
    const p = link(vsFbo, compile(gl.FRAGMENT_SHADER, frag));
    gl.useProgram(p);
    gl.uniformBlockBinding(p, gl.getUniformBlockIndex(p, 'BloomBlock'), 0);
    gl.uniform1i(gl.getUniformLocation(p, 'uSrc'), 0);
    if (stage === 'prefilter') gl.uniform1i(gl.getUniformLocation(p, 'uSrcB'), 1);
    bloomProgs[stage] = p;
  }

  const mkTex = (internal, w, h, format, type, filter = gl.LINEAR) => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  };
  const mkFbo = attachments => {
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    attachments.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0));
    if (attachments.length > 1) gl.drawBuffers(attachments.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`present target incomplete (0x${status.toString(16)})`);
    return f;
  };

  const colorTex = mkTex(gl.RGBA8, W, H, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
  const hist = [0, 1].map(() => {
    const t = mkTex(gl.RGBA16F, W, H, gl.RGBA, gl.HALF_FLOAT, gl.NEAREST);
    const f = mkFbo([t]);
    const screenFbo = mkFbo([colorTex, t]);
    return { t, clearFbo: f, screenFbo };
  });
  const bloomTargets = bloomLevelSizes.map(([bw, bh]) => {
    const t = mkTex(gl.RGBA16F, bw, bh, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR);
    const f = mkFbo([t]);
    return { w: bw, h: bh, t, f };
  });

  const presentUbo = gl.createBuffer();
  gl.bindBuffer(gl.UNIFORM_BUFFER, presentUbo);
  gl.bufferData(gl.UNIFORM_BUFFER, blockSize, gl.DYNAMIC_DRAW);
  const bloomUbo = gl.createBuffer();
  gl.bindBuffer(gl.UNIFORM_BUFFER, bloomUbo);
  gl.bufferData(gl.UNIFORM_BUFFER, bloomBlockSize, gl.DYNAMIC_DRAW);

  const presentBlock = new Float32Array(blockSize / 4);
  const overlayBytes = new Uint8Array(presentBlock.buffer, presentHead, presentPostOffset - presentHead);
  const px = new Uint8Array(W * H * 4);

  window.lint.present = {
    compile, link, vs, vsFbo, presentProg, bloomProgs, hist, bloomTargets,
    presentUbo, bloomUbo, presentBlock, overlayBytes, presentPostOffset, bloomLevels,
    px, DEFAULT_CONFIG, packOverlay, presentBloom, presentPostFromVisual,
    bindQuad() {
      gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    },
  };
}

// In the page: renders one visual through the real present pass (with bloom when enabled, post
// tuning, dither and temporal history) using `dts` and `times`, invoking window.lint.onFrame.
function renderWithPresent({ v, audio, dts, times, W, H }) {
  const { gl, img, present } = window.lint;
  const {
    compile, link, vsFbo, presentProg, bloomProgs, hist, bloomTargets,
    presentUbo, bloomUbo, presentBlock, overlayBytes, presentPostOffset, bloomLevels,
    px, DEFAULT_CONFIG, packOverlay, presentBloom, presentPostFromVisual, bindQuad,
  } = present;

  let prog;
  try {
    prog = link(vsFbo, compile(gl.FRAGMENT_SHADER, v.fragment));
  } catch (e) {
    if (gl.isContextLost() || e.message === 'null' || e.message === '') return { error: 'webgl context lost' };
    return { error: String(e.message || e).slice(0, 600) };
  }

  const target = () => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, W, H, 0, gl.RGBA, gl.HALF_FLOAT, null);
    for (const [k, val] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, val);
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    return { t, f };
  };

  let a = target(), b = target();
  const fail = why => {
    gl.deleteProgram(prog);
    for (const t of [a, b]) { gl.deleteTexture(t.t); gl.deleteFramebuffer(t.f); }
    const lost = gl.isContextLost();
    for (let i = 0; i < 16 && gl.getError() !== gl.NO_ERROR; i++);
    return { error: lost ? 'webgl context lost' : why };
  };
  if (gl.isContextLost()) return fail('webgl context lost');
  for (const t of [a, b]) {
    if (!t.t || !t.f) return fail('render target not allocated');
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.f);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) return fail(`render target incomplete (0x${status.toString(16)})`);
  }

  for (const h of hist) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, h.clearFbo);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  gl.useProgram(prog);
  bindQuad();
  const U = n => gl.getUniformLocation(prog, n);
  gl.uniform2f(U('u.resolution'), W, H);
  gl.uniform1f(U('u.sensitivity'), 1);
  gl.uniform1f(U('u.param0'), v.params[0]); gl.uniform1f(U('u.param1'), v.params[1]); gl.uniform1f(U('u.param2'), v.params[2]);
  gl.uniform1f(U('u.trailDecay'), v.trailDecay);
  gl.uniform4f(U('u.accent'), 0.15, 0.9, 0.72, 1);
  gl.uniform4f(U('u.motion'), 0, 0, 0, 0);
  gl.uniform4f(U('u.palette'), ...v.palette);
  gl.uniform4f(U('u.presentation0'), 0, 1, 0, 0);
  gl.uniform4f(U('u.presentation1'), 1, 0, 0, 0);
  gl.uniform4f(U('u.safeRect'), 0.05, 0.05, 0.05, 0.05);
  gl.uniform1i(U('uImage'), 0);
  gl.uniform1i(U('uPrev'), 1);
  const names = ['amplitude', 'bass', 'mid', 'treble', 'beat', 'beatPhase', 'onset', 'bassImpact', 'level',
    'spectralCentroid', 'flux', 'beatCount', 'barPhase', 'downbeat'];
  const loc = Object.fromEntries(names.map(k => [k, U('u.' + k)]));
  const locTime = U('u.time'), locDt = U('u.dt'), locSpec = U('u.spectrum[0]');

  const setupError = gl.getError();
  if (setupError !== gl.NO_ERROR) return fail(`webgl setup error 0x${setupError.toString(16)}`);

  const bloomOn = (v.post?.bloomStrength ?? 0) > 0;
  let histIdx = 0;

  for (let fr = 0; fr < audio.length; fr++) {
    const au = audio[fr];
    const dt = dts[fr];
    const visualDt = Math.min(0.1, Math.max(1e-6, dt));
    gl.disable(gl.BLEND);
    gl.useProgram(prog);
    bindQuad();
    gl.uniform1f(locTime, times[fr]);
    gl.uniform1f(locDt, visualDt);
    for (const k of names) gl.uniform1f(loc[k], au[k]);
    gl.uniform4fv(locSpec, new Float32Array(au.spectrum));
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, img);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, a.t);
    gl.bindFramebuffer(gl.FRAMEBUFFER, b.f);
    gl.viewport(0, 0, W, H);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    [a, b] = [b, a];

    const { post, bloomThreshold } = presentPostFromVisual(v.post, { dither: 1, frame: fr, reducedMotion: false });
    if (bloomOn) {
      const drawBloom = (stage, srcTex, srcB, srcW, srcH, dst) => {
        gl.useProgram(bloomProgs[stage]);
        bindQuad();
        gl.bindBuffer(gl.UNIFORM_BUFFER, bloomUbo);
        gl.bufferSubData(gl.UNIFORM_BUFFER, 0, presentBloom(srcW, srcH, { threshold: bloomThreshold }));
        gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, bloomUbo);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, srcTex);
        if (srcB) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, srcB); }
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.f);
        gl.viewport(0, 0, dst.w, dst.h);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      };
      gl.disable(gl.BLEND);
      drawBloom('prefilter', a.t, a.t, W, H, bloomTargets[0]);
      for (let k = 1; k < bloomLevels; k++) {
        const src = bloomTargets[k - 1];
        drawBloom('down', src.t, null, src.w, src.h, bloomTargets[k]);
      }
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      for (let k = bloomLevels - 2; k >= 0; k--) {
        const src = bloomTargets[k + 1];
        drawBloom('up', src.t, null, src.w, src.h, bloomTargets[k]);
      }
      gl.disable(gl.BLEND);
    }

    presentBlock.set([1, 1, 1, 0], 0);
    packOverlay({
      ...DEFAULT_CONFIG,
      viewport_width: W,
      viewport_height: H,
      frame_interval_ms: Math.min(1000, Math.max(1e-3, dt * 1000)),
      reduced_motion: false,
    }, [], overlayBytes);
    presentBlock.set(post, presentPostOffset / 4);

    gl.useProgram(presentProg);
    bindQuad();
    gl.bindBuffer(gl.UNIFORM_BUFFER, presentUbo);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, presentBlock);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, presentUbo);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, a.t);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, a.t);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, hist[histIdx].t);
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, bloomOn ? bloomTargets[0].t : a.t);

    const dst = hist[histIdx ^ 1];
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst.screenFbo);
    gl.viewport(0, 0, W, H);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    histIdx ^= 1;

    if (window.lint.onFrame) window.lint.onFrame(px, fr, dt, au);
  }

  const glError = gl.getError();
  if (glError !== gl.NO_ERROR || gl.isContextLost()) return fail(`webgl error 0x${glError.toString(16)}`);
  gl.deleteProgram(prog);
  for (const t of [a, b]) { gl.deleteTexture(t.t); gl.deleteFramebuffer(t.f); }
  return { ok: true };
}

// In the page: the model and all auditors on every rendered frame.
async function attach({ W, H, heldOnly, safety, calmAudit, warmFrames }) {
  const { createLimiter } = await import('/limiter-model.mjs');
  const { createAuditor } = await import('/limiter-audit.mjs');
  const { createPatternAuditor } = await import('/limiter-pattern.mjs');
  const { countHeldOutsideOver, createRegionLumaAuditor, subBlockLookup } = await import('/audit-metrics.mjs');
  const redOver = st => st.over[2] && (st.asked & 12) !== 0;
  const lin = Float64Array.from({ length: 256 }, (_, k) => { const c = k / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  const SPAN = 4, fw = Math.round(W / 3), fh = Math.round(H / 3), R = W + 1;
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
  const { colBlock, rowBlock } = subBlockLookup(W, H);
  window.audit = {
    start() {
      const s = {
        lim: createLimiter({ width: W, height: H }),
        inA: heldOnly ? null : createAuditor({ width: W, height: H }),
        outA: heldOnly ? null : createAuditor({ width: W, height: H }),
        outLim: heldOnly ? null : createLimiter({ width: W, height: H }),
        patIn: heldOnly ? null : createPatternAuditor({ width: W, height: H }),
        patOut: heldOnly ? null : createPatternAuditor({ width: W, height: H }),
        regIn: heldOnly ? null : createRegionLumaAuditor({ width: W, height: H }),
        regOut: heldOnly ? null : createRegionLumaAuditor({ width: W, height: H }),
        overFrames: 0,
        overByDirection: { lumaUp: 0, lumaDown: 0, redUp: 0, redDown: 0 },
        heldOutsideOverSum: 0, heldOutsideOverMax: 0, heldOutsideOverMaxPx: 0, heldOutsideOverFrames: 0,
        redOver: 0, redOverOut: 0, held: 0, heldMax: 0, heldMaxPx: 0, fromPrev: 0, pixels: W * H, frames: 0,
        Y: new Float64Array(W * H), prevY: calmAudit ? new Float64Array(W * H) : null, hasPrevY: false,
        spare: [], recent: [], prev: null,
        lumaDeltaMax: 0, band: { upper: [0, 0], center: [0, 0], lower: [0, 0] },
        calm: calmAudit ? {
          count: 0, lumaSum: 0, lumaMin: Infinity, lumaMax: 0, prevMeanY: null,
          lumaFrameDeltaMax: 0, motionSum: 0, motionMax: 0, motionCount: 0,
          beatMotionSum: 0, beatMotionN: 0, offMotionSum: 0, offMotionN: 0,
          beatLumaSum: 0, beatLumaN: 0, offLumaSum: 0, offLumaN: 0,
        } : null,
      };
      window.lint.onFrame = (px, fr, dt, au) => {
        const r = s.lim.step(px, dt);
        const isOver = r.stats.over.some(Boolean);
        if (isOver) {
          s.overFrames++;
          if (r.stats.asked & 1) s.overByDirection.lumaUp++;
          if (r.stats.asked & 2) s.overByDirection.lumaDown++;
          if (r.stats.asked & 4) s.overByDirection.redUp++;
          if (r.stats.asked & 8) s.overByDirection.redDown++;
        }
        const outside = r.held > 0 ? countHeldOutsideOver(px, r.out, r.overMap, W, H, colBlock, rowBlock) : 0;
        if (outside > 0) {
          s.heldOutsideOverFrames++;
          s.heldOutsideOverSum += outside / s.pixels;
          s.heldOutsideOverMax = Math.max(s.heldOutsideOverMax, outside / s.pixels);
          s.heldOutsideOverMaxPx = Math.max(s.heldOutsideOverMaxPx, outside);
        }
        s.held += r.held / s.pixels;
        s.heldMax = Math.max(s.heldMax, r.held / s.pixels);
        s.heldMaxPx = Math.max(s.heldMaxPx, r.held);
        s.fromPrev += r.stats.fromPrev;
        s.frames++;
        if (s.calm) {
          let sumY = 0;
          let sumMotion = 0;
          for (let j = 0, i = 0; j < s.pixels; j++, i += 4) {
            const y = 0.2126 * lin[px[i]] + 0.7152 * lin[px[i + 1]] + 0.0722 * lin[px[i + 2]];
            s.Y[j] = y;
            sumY += y;
            if (s.hasPrevY) sumMotion += Math.abs(y - s.prevY[j]);
          }
          const meanY = sumY / s.pixels;
          const motion = s.hasPrevY ? sumMotion / s.pixels : 0;
          if (fr >= warmFrames) {
            const c = s.calm;
            c.count++;
            c.lumaSum += meanY;
            c.lumaMin = Math.min(c.lumaMin, meanY);
            c.lumaMax = Math.max(c.lumaMax, meanY);
            const onBeat = (au?.beat ?? 0) >= 0.35;
            if (onBeat) { c.beatLumaSum += meanY; c.beatLumaN++; }
            else { c.offLumaSum += meanY; c.offLumaN++; }
            if (c.prevMeanY !== null) {
              c.lumaFrameDeltaMax = Math.max(c.lumaFrameDeltaMax, Math.abs(meanY - c.prevMeanY));
            }
            c.prevMeanY = meanY;
            if (s.hasPrevY) {
              c.motionSum += motion;
              c.motionMax = Math.max(c.motionMax, motion);
              c.motionCount++;
              if (onBeat) { c.beatMotionSum += motion; c.beatMotionN++; }
              else { c.offMotionSum += motion; c.offMotionN++; }
            }
          }
          s.prevY.set(s.Y);
          s.hasPrevY = true;
        }
        if (heldOnly) return;
        s.inA.push(px, dt);
        s.outA.push(r.out, dt);
        s.regIn.push(px, dt);
        s.regOut.push(r.out, dt);
        s.patIn.push(px);
        s.patOut.push(r.out);
        if (redOver(r.stats)) s.redOver++;
        const o = s.outLim.step(r.out, dt).stats;
        if (redOver(o)) s.redOverOut++;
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
      const held = {
        heldMean: +(s.held / s.frames).toFixed(4),
        heldMeanPx: s.held * W * H / s.frames,
        heldMax: +s.heldMax.toFixed(4),
        heldMaxPx: s.heldMaxPx,
        fromPrev: s.fromPrev,
        overFrames: s.overFrames,
        overByDirection: s.overByDirection,
        heldOutsideOverMean: +(s.heldOutsideOverSum / s.frames).toFixed(4),
        heldOutsideOverMax: +s.heldOutsideOverMax.toFixed(4),
        heldOutsideOverMaxPx: s.heldOutsideOverMaxPx,
        heldOutsideOverFrames: s.heldOutsideOverFrames,
        pixels: s.pixels,
        frames: s.frames,
      };
      const calm = s.calm ? (() => {
        const c = s.calm;
        const lumaMean = c.count ? c.lumaSum / c.count : 0;
        const lumaRange = c.count ? Math.max(0, c.lumaMax - c.lumaMin) : 0;
        const motionMean = c.motionCount ? c.motionSum / c.motionCount : 0;
        const beatMotion = c.beatMotionN ? c.beatMotionSum / c.beatMotionN : motionMean;
        const offMotion = c.offMotionN ? c.offMotionSum / c.offMotionN : motionMean;
        const beatLuma = c.beatLumaN ? c.beatLumaSum / c.beatLumaN : lumaMean;
        const offLuma = c.offLumaN ? c.offLumaSum / c.offLumaN : lumaMean;
        return {
          calm: {
            lumaMean: +lumaMean.toFixed(5),
            lumaPeak: +(c.count ? c.lumaMax : 0).toFixed(5),
            lumaRange: +lumaRange.toFixed(5),
            lumaFrameDeltaMax: +c.lumaFrameDeltaMax.toFixed(5),
            motionMean: +motionMean.toFixed(5),
            motionMax: +c.motionMax.toFixed(5),
            beatMotionSpike: +Math.max(0, beatMotion - offMotion).toFixed(5),
            beatLumaSwing: +Math.abs(beatLuma - offLuma).toFixed(5),
          },
        };
      })() : {};
      if (heldOnly) {
        const none = { exceedFrames: 0, maxArea: 0, maxAreaOrientation: 'none' };
        return {
          redIn: 0, redOut: 0, lumaIn: 0, lumaOut: 0, regionLumaIn: 0, regionLumaOut: 0,
          redOverFrames: 0, redOverOutFrames: 0, redOutAt: [],
          ...held, ...calm, lumaDeltaMax: 0, patternIn: none, patternOut: none,
        };
      }
      return {
        redIn: s.inA.maxPerWindow('red'), redOut: s.outA.maxPerWindow('red'),
        lumaIn: s.inA.maxPerWindow('luma'), lumaOut: s.outA.maxPerWindow('luma'),
        regionLumaIn: s.regIn.maxPerWindow(1), regionLumaOut: s.regOut.maxPerWindow(1),
        redOverFrames: s.redOver, redOverOutFrames: s.redOverOut,
        redOutAt: [...s.outA.transitions[2], ...s.outA.transitions[3], ...s.outA.transitions[5]].sort((a, b) => a - b),
        ...held, ...calm,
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
    palette: v.palette, params: v.params, trailDecay: v.trailDecay, post: v.post, overrides: false,
  }));
}

export function lintAudioAtTime(t, bpm) {
  return lintAudioAt(t * 60, bpm);
}

export function loudAudioAtTime(t, bpm) {
  const a = lintAudioAtTime(t, bpm);
  const kick = Math.exp(-a.beatPhase * (60000 / bpm) / 120);
  return {
    ...a, amplitude: Math.min(1, 0.85 + 0.2 * kick), level: 0.85, bass: Math.min(1, 0.68 + 0.3 * kick),
    mid: 0.68, treble: 0.6, spectrum: a.spectrum.map((_, i) => Math.min(1, 0.85 * (1 - 0.25 * i / 63) + 0.4 * kick * Math.exp(-i / 10))),
  };
}

export function loudAudioAt(fr, bpm) {
  return loudAudioAtTime(fr / 60, bpm);
}

export function calmAudioAtTime(t, bpm) {
  const a = lintAudioAtTime(t, bpm);
  const swell = 0.5 + 0.5 * Math.sin(2 * Math.PI * t / 4);
  return {
    ...a,
    amplitude: 0.10 + 0.05 * swell,
    level: 0.12 + 0.04 * swell,
    bass: 0.14 + 0.05 * swell,
    mid: 0.12 + 0.04 * swell,
    treble: 0.08 + 0.03 * swell,
    onset: 0.02 * a.onset,
    bassImpact: 0.02 * a.bassImpact,
    flux: 0.03 * swell,
    spectralCentroid: 0.25 + 0.05 * swell,
    spectrum: a.spectrum.map((_, i) => Math.max(0, Math.min(1, (0.14 - 0.08 * (i / 63)) * (0.85 + 0.3 * swell)))),
  };
}

export function calmAudioAt(fr, bpm) {
  return calmAudioAtTime(fr / 60, bpm);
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

function safety(results, expectedFrames) {
  if (!opts.release) { console.error('limiter-red-audit: --check-safety and --write-safety need --release'); process.exit(64); }
  const unmeasured = results.filter(r => r.error || r.frames !== expectedFrames);
  for (const r of unmeasured) console.log(`SAFETY ${r.id}: not measured (${r.error ?? `${r.frames} of ${expectedFrames} frames`})`);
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

function buildAudioFrames(times) {
  if (opts['audio-clip'] || AUDIO_CLIPS.includes(opts.audio)) {
    const clip = loadAudioClip(opts['audio-clip'] || opts.audio);
    return {
      label: opts['audio-clip'] ? displayPath(opts['audio-clip']) : opts.audio,
      frames: times.map(t => sampleClipAt(clip, t)),
    };
  }
  const fn = opts.audio === 'loud' ? loudAudioAtTime : opts.audio === 'calm' ? calmAudioAtTime : lintAudioAtTime;
  return { label: opts.audio, frames: times.map(t => fn(t, BPM)) };
}

async function main() {
  const sets = opts.release ? [releaseVisuals()] : manifests.map(path => {
    const m = loadManifest(path);
    return m.visuals.filter(v => v.targets.includes('web')).map(v => ({
      id: v.id, fragment: m.wrapper.wrapGLSL300(v.body, v.imageInput), vertex: m.wrapper.VERTEX_300,
      palette: v.palette, params: v.params, trailDecay: v.trailDecay, post: v.post, overrides: v.overrides,
    }));
  });
  const merged = mergeVisualSets(sets);
  const unknown = [...ONLY, ...ALLOW_HELD].filter(id => !merged.some(v => v.id === id));
  if (unknown.length) { console.error(`limiter-red-audit: --only or --allow-held names no visual: ${unknown.join(', ')}`); process.exit(64); }
  const visuals = merged.filter(v => !ONLY.length || ONLY.includes(v.id));

  const { dts, times, durationSec } = schedule;
  const { label: audioLabel, frames: audio } = buildAudioFrames(times);
  const presentFrag = presentGLSL300();
  const bloomFrags = {
    prefilter: bloomGLSL300('prefilter'),
    down: bloomGLSL300('down'),
    up: bloomGLSL300('up'),
  };
  const bloomLevelSizes = Array.from({ length: BLOOM_LEVELS }, (_, k) => bloomLevelSize(W, H, k));
  const blockSize = presentBlockSize();

  const { chromium } = await import('playwright');
  const results = new Array(visuals.length);
  let next = 0, renderer = '';
  const job = async () => {
    const open = async () => {
      const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--mute-audio'] });
      const page = await browser.newPage();
      await page.route(`${ORIGIN}/**`, route => {
        const name = new URL(route.request().url()).pathname.slice(1);
        const filePath = MODULES.get(name);
        if (filePath) {
          return route.fulfill({ contentType: 'text/javascript', body: readFileSync(filePath, 'utf8') });
        }
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>audit</title>' });
      });
      await page.goto(`${ORIGIN}/`);
      await page.evaluate(setUp, { W, H });
      await page.evaluate(setUpPresent, {
        W, H, vertex: VERTEX_300, presentFrag, bloomFrags, blockSize,
        bloomBlockSize: BLOOM_BLOCK_SIZE, bloomLevels: BLOOM_LEVELS,
        bloomLevelSizes, presentHead: PRESENT_HEAD, presentPostOffset: PRESENT_POST_OFFSET,
      });
      await page.evaluate(attach, { W, H, heldOnly: HELD_ONLY, safety: SAFETY, calmAudit: CALM_AUDIT, warmFrames: Math.min(Math.floor(times.length / 4), 60) });
      renderer ||= await page.evaluate(() => {
        const gl = window.lint.gl, ext = gl.getExtension('WEBGL_debug_renderer_info');
        return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      });
      return { browser, page };
    };
    let b = await open();
    try {
      while (next < visuals.length) {
        const i = next++, v = visuals[i];
        let got, r;
        for (let attempt = 0; attempt <= 2; attempt++) {
          if (attempt) {
            await b.browser.close();
            b = await open();
          }
          await b.page.evaluate(() => window.audit.start());
          got = await b.page.evaluate(renderWithPresent, { v, audio, dts, times, W, H });
          if (got.error !== 'webgl context lost') {
            if (!got.error) r = await b.page.evaluate(() => window.audit.finish());
            break;
          }
        }
        results[i] = got.error ? { id: v.id, error: got.error.split('\n')[0] } : { id: v.id, ...r };
      }
    } finally {
      await b.browser.close();
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(parseInt(opts.jobs, 10) || 1, visuals.length)) }, job));

  const measuredManifests = opts.release ? [RELEASE_CATALOG, RELEASE_ORIGINALS] : manifests.map(displayPath);
  const manifestLine = opts.release
    ? `release set (${RELEASE_CATALOG} with ${RELEASE_ORIGINALS} overrides)`
    : measuredManifests.join(', ');
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'report.json'), JSON.stringify({
    renderer, presentPass: true, manifests: measuredManifests, ...(opts.release ? { release: true } : {}),
    width: W, height: H, bpm: BPM, audio: audioLabel,
    ...(tracePath ? { dtTrace: displayPath(tracePath) } : {}),
    frames: dts.length, durationSec: +durationSec.toFixed(4), results,
  }, null, 2));
  const ok = results.filter(r => !r.error);
  for (const r of results) {
    if (r.error) { console.log(`${r.id.padEnd(22)} COMPILE-FAIL ${r.error}`); continue; }
    if (r.calm) {
      const c = r.calm;
      console.log(`${r.id.padEnd(22)} luma=${c.lumaMean.toFixed(4)}..${c.lumaPeak.toFixed(4)} ` +
        `range=${c.lumaRange.toFixed(4)} dLuma=${c.lumaFrameDeltaMax.toFixed(4)} ` +
        `motion=${c.motionMean.toFixed(4)} (max ${c.motionMax.toFixed(4)}) ` +
        `beatSpike=${c.beatMotionSpike.toFixed(4)} beatLuma=${c.beatLumaSwing.toFixed(4)} ` +
        `held=${r.heldMax} luma/s=${r.lumaIn}`);
    } else if (ONLY.length || r.redIn || r.redOut || r.redOverFrames || r.overFrames || r.heldMaxPx || r.fromPrev || r.regionLumaIn || r.regionLumaOut) {
      const d = r.overByDirection;
      console.log(`${r.id.padEnd(22)} held ${r.heldMean} max ${r.heldMax}  over ${r.overFrames} ` +
        `(up ${d.lumaUp} down ${d.lumaDown} redUp ${d.redUp} redDown ${d.redDown})  ` +
        `held-outside ${r.heldOutsideOverMean} (max ${r.heldOutsideOverMax})  ` +
        `region-luma/s in ${r.regionLumaIn} out ${r.regionLumaOut}  ` +
        `luma/s in ${r.lumaIn} out ${r.lumaOut}  red/s in ${r.redIn} out ${r.redOut}  ` +
        `red-over in ${r.redOverFrames} out ${r.redOverOutFrames}  fromPrev ${r.fromPrev}`);
    }
  }
  console.log(`\nrenderer: ${renderer}`);
  console.log(`manifests: ${manifestLine}`);
  if (SAFETY) safety(results, dts.length);
  const count = f => ok.filter(f).length;
  const maxRegionIn = Math.max(0, ...ok.map(r => r.regionLumaIn));
  const maxRegionOut = Math.max(0, ...ok.map(r => r.regionLumaOut));
  console.log(`${results.length} visuals, ${dts.length} frames (${durationSec.toFixed(2)} s) at ${W} x ${H}` +
    `${tracePath ? ` (dt trace: ${displayPath(tracePath)})` : ''}, audio ${audioLabel}: ` +
    `${count(r => r.overFrames > 0)} hit the area gate (max ${Math.max(0, ...ok.map(r => r.overFrames))} frames over), ` +
    `${count(r => r.heldOutsideOverFrames > 0)} held outside over windows, ` +
    `region-mean luma over 6/s: ${count(r => r.regionLumaIn > 6)} in (max ${maxRegionIn}/s), ${count(r => r.regionLumaOut > 6)} out (max ${maxRegionOut}/s); ` +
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
    console.log(`${audioLabel} audio: largest mean held fraction ${Math.max(0, ...ok.map(r => r.heldMean))} (budget ${MAX_HELD}), ` +
      `largest held fraction in a frame ${Math.max(0, ...ok.map(r => r.heldMax))} (budget ${MAX_HELD_PEAK})`);
  }
  const flashing = Number.isFinite(MAX_LUMA) ? ok.filter(r => r.lumaIn > MAX_LUMA || r.redIn > 0) : [];
  for (const r of flashing) console.log(`${r.id.padEnd(22)} FLASHES luma/s ${r.lumaIn} red/s ${r.redIn} before the limiter, over --max-luma ${MAX_LUMA} or any red`);
  const overPattern = Number.isFinite(MAX_PATTERN_FRAMES) ? ok.filter(r => r.patternOut.exceedFrames > MAX_PATTERN_FRAMES) : [];
  for (const r of overPattern) {
    console.log(`${r.id.padEnd(22)} PATTERN ${r.patternOut.exceedFrames} frames (maxArea ${r.patternOut.maxArea} ${r.patternOut.maxAreaOrientation}), over --max-pattern-frames ${MAX_PATTERN_FRAMES}`);
  }
  const overCalm = CALM_AUDIT ? ok.filter(r => r.calm && (
    r.calm.motionMean > MAX_CALM_MOTION
    || r.calm.motionMax > MAX_CALM_MOTION_PEAK
    || r.calm.lumaFrameDeltaMax > MAX_CALM_LUMA_DELTA
    || r.calm.lumaRange > MAX_CALM_LUMA_RANGE
    || r.calm.beatMotionSpike > MAX_CALM_BEAT_SPIKE
  )) : [];
  for (const r of overCalm) {
    console.log(`${r.id.padEnd(22)} CALM motion=${r.calm.motionMean} max=${r.calm.motionMax} dLuma=${r.calm.lumaFrameDeltaMax} range=${r.calm.lumaRange} beatSpike=${r.calm.beatMotionSpike}`);
  }
  if (CALM_AUDIT && ok.some(r => r.calm)) {
    console.log(`calm audio: max motionMean ${Math.max(0, ...ok.map(r => r.calm?.motionMean ?? 0)).toFixed(5)}, ` +
      `max motionMax ${Math.max(0, ...ok.map(r => r.calm?.motionMax ?? 0)).toFixed(5)}, ` +
      `max lumaFrameDeltaMax ${Math.max(0, ...ok.map(r => r.calm?.lumaFrameDeltaMax ?? 0)).toFixed(5)}, ` +
      `max lumaRange ${Math.max(0, ...ok.map(r => r.calm?.lumaRange ?? 0)).toFixed(5)}, ` +
      `max beatMotionSpike ${Math.max(0, ...ok.map(r => r.calm?.beatMotionSpike ?? 0)).toFixed(5)}`);
  }
  const overBudget = ok.filter(r => r.redOut > 1 || r.lumaOut > 6);
  for (const r of overBudget) console.log(`${r.id.padEnd(22)} OUTPUT red/s ${r.redOut} luma/s ${r.lumaOut}, over 1 red or 6 luma a second`);
  if (overBudget.length) process.exit(2);
  if (results.length > ok.length && (Number.isFinite(MAX_HELD) || Number.isFinite(MAX_HELD_PEAK) || Number.isFinite(MAX_LUMA) || Number.isFinite(MAX_PATTERN_FRAMES) || overCalm.length)) process.exit(3);
  process.exit(overBudget.length ? 2 : overHeld.length ? 3 : flashing.length ? 4 : overPattern.length ? 6 : overCalm.length ? 7 : 0);
}

if (isMain) await main();
