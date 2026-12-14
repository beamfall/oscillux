// SPDX-License-Identifier: AGPL-3.0-only
// Pure-node tests for tools/shader/audit-metrics.mjs, tools/shader/audio-clips.mjs and
// tools/shader/limiter-red-audit.mjs (CORE-3328).
//
//   node tools/shader/test-red-audit.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AUDIO_CLIPS, loadAudioClip, sampleClipAt } from './audio-clips.mjs';
import {
  countHeldOutsideOver, createRegionLumaAuditor, parseDtTrace, parseSize, resolveFrameSchedule,
  subBlockLookup,
} from './audit-metrics.mjs';
import { BLOCKS_X, BLOCKS_Y } from './limiter-model.mjs';
import { windowOf } from './limiter-geometry.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

test('parseSize validates WxH dimensions', () => {
  assert.deepEqual(parseSize('480x270'), [480, 270]);
  assert.deepEqual(parseSize('1280x720'), [1280, 720]);
  assert.deepEqual(parseSize('1920x1080'), [1920, 1080]);
  for (const bad of ['', '480', '0x270', '480x0', '9000x100', 'abcxdef', '-10x20']) {
    assert.throws(() => parseSize(bad), RangeError, `should reject "${bad}"`);
  }
});

test('parseDtTrace accepts JSON objects, arrays, host traces and plain text', () => {
  const ms = parseDtTrace(JSON.stringify({ unit: 'ms', deltaMs: [16.5, 33.0, 16.7] }));
  assert.equal(ms.length, 3);
  assert.ok(Math.abs(ms[0] - 0.0165) < 1e-9);
  assert.ok(Math.abs(ms[1] - 0.033) < 1e-9);

  const sec = parseDtTrace(JSON.stringify([1 / 60, 1 / 30, 1 / 60]));
  assert.ok(Math.abs(sec[1] - 1 / 30) < 1e-9);

  const hostArr = parseDtTrace(JSON.stringify([[1000, 0, 1], [1016.5, 0.0165, 1], [1049.5, 0.0495, 1]]));
  assert.equal(hostArr.length, 3);
  assert.ok(Math.abs(hostArr[1] - 0.0165) < 1e-9);
  assert.ok(Math.abs(hostArr[2] - 0.033) < 1e-9);

  const objFrames = parseDtTrace(JSON.stringify({ frames: [{ nowMs: 10 }, { nowMs: 26 }, { nowMs: 42 }] }));
  assert.deepEqual(objFrames.map(x => Math.round(x * 1000)), [16, 16, 16]);

  const plain = parseDtTrace('# comment\n16.0\n20.0\n');
  assert.deepEqual(plain.map(x => Math.round(x * 1000)), [16, 20]);

  assert.throws(() => parseDtTrace(''), RangeError);
  assert.throws(() => parseDtTrace(JSON.stringify({ deltaMs: [16, 0] })), RangeError);
  assert.throws(() => parseDtTrace(JSON.stringify({ frames: [{ nowMs: 10 }, { nowMs: 10 }] })), RangeError);
});

test('resolveFrameSchedule builds fixed and trace-driven schedules', () => {
  const fixed = resolveFrameSchedule({ frames: 60, fps: 60 });
  assert.equal(fixed.dts.length, 60);
  assert.equal(fixed.times[0], 0);
  assert.ok(Math.abs(fixed.durationSec - 1) < 1e-9);

  const slow = resolveFrameSchedule({ frames: 60, fps: 60, beats: 2, bpm: 120, dts: [1 / 30, 1 / 30] });
  assert.equal(slow.dts.length, 30);
  assert.ok(Math.abs(slow.durationSec - 1) < 1e-9);
  assert.ok(Math.abs(slow.times[1] - 1 / 30) < 1e-9);
});

test('countHeldOutsideOver distinguishes holds inside vs outside overMap', () => {
  const W = 64, H = 36;
  const { colBlock, rowBlock } = subBlockLookup(W, H);
  const px = new Uint8Array(W * H * 4);
  const out = new Uint8Array(W * H * 4);
  const overMap = new Uint8Array(BLOCKS_X * BLOCKS_Y);

  // Pixel (0, 0) in sub-block 0 (inside overMap); pixel (63, 35) in last sub-block (outside overMap).
  overMap[0] = 1;
  px[0] = 255; out[0] = 128;
  assert.equal(countHeldOutsideOver(px, out, overMap, W, H, colBlock, rowBlock), 0);

  const last = (W * H - 1) * 4;
  px[last] = 255; out[last] = 120;
  assert.equal(countHeldOutsideOver(px, out, overMap, W, H, colBlock, rowBlock), 1);
});

test('createRegionLumaAuditor separates counter-phase detail from real area flashes', () => {
  const W = 90, H = 90;
  const fill = (px, at) => {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const v = at(x, y), i = (y * W + x) * 4;
        px[i] = px[i + 1] = px[i + 2] = v; px[i + 3] = 255;
      }
    }
  };

  // Counter-phase 1px checkerboard reversing every frame: per-pixel luminance swings 0..1,
  // but region mean luminance stays ~0.5, so 0 region-mean luma transitions.
  const checker = createRegionLumaAuditor({ width: W, height: H });
  const px = new Uint8Array(W * H * 4);
  for (let fr = 0; fr < 60; fr++) {
    fill(px, (x, y) => ((x + y + fr) & 1) ? 255 : 0);
    checker.push(px, 1 / 60);
  }
  assert.equal(checker.maxPerWindow(1), 0);

  // Real 10 Hz full-frame black/white strobe: 20 region-mean luma transitions/s.
  const strobe = createRegionLumaAuditor({ width: W, height: H });
  for (let fr = 0; fr < 120; fr++) {
    const v = Math.floor(fr / 3) & 1 ? 255 : 0;
    fill(px, () => v);
    strobe.push(px, 1 / 60);
  }
  assert.equal(strobe.maxPerWindow(1), 20);

  // Above 0.8 relative luminance (235 vs 255): WCAG excludes changes whose darker side >= 0.8.
  const bright = createRegionLumaAuditor({ width: W, height: H });
  for (let fr = 0; fr < 120; fr++) {
    const v = fr & 1 ? 255 : 235;
    fill(px, () => v);
    bright.push(px, 1 / 60);
  }
  assert.equal(bright.maxPerWindow(1), 0);
});

test('real-music clips load and sample smoothly across variable timestamps', () => {
  for (const id of AUDIO_CLIPS) {
    const clip = loadAudioClip(id);
    assert.ok(clip.frames.length >= 300, `${id} has >= 300 frames`);
    const a = sampleClipAt(clip, 0);
    const b = sampleClipAt(clip, clip.durationSec + 0.0173);
    assert.equal(a.spectrum.length, 64);
    assert.equal(b.spectrum.length, 64);
    assert.ok(b.beatCount >= a.beatCount, `${id} beatCount advances across loop wrap`);
    for (const v of [...a.spectrum, ...b.spectrum, a.amplitude, b.amplitude, a.beat, b.beat]) {
      assert.ok(Number.isFinite(v) && v >= 0 && v <= 1, `${id} value in [0, 1]: ${v}`);
    }
  }
});

test('committed web-player dt trace parses cleanly', () => {
  const trace = parseDtTrace(
    spawnSync(process.execPath, ['-e', `console.log(require('fs').readFileSync(${JSON.stringify(join(HERE, 'traces', 'web-player-dt.json'))}, 'utf8'))`], { encoding: 'utf8' }).stdout,
  );
  assert.ok(trace.length >= 60);
  assert.ok(trace.every(dt => dt > 0.005 && dt < 0.1));
});

test('limiter-red-audit.mjs --help lists player fidelity and calm audit flags', () => {
  const run = spawnSync(process.execPath, [join(HERE, 'limiter-red-audit.mjs'), '--help'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /--size /);
  assert.match(run.stdout, /--dt-trace /);
  assert.match(run.stdout, /--audio-clip /);
  assert.match(run.stdout, /breakbeat/);
  assert.match(run.stdout, /calm/);
  assert.match(run.stdout, /--max-calm-motion /);
  assert.match(run.stdout, /--max-calm-beat-spike /);

  const tiny = spawnSync(process.execPath, [join(HERE, 'limiter-red-audit.mjs'), '--size', '32x32'], { encoding: 'utf8' });
  assert.equal(tiny.status, 64);
  assert.match(tiny.stderr, /64x36/);
});

test('windowOf adapts phone viewing geometry to portrait orientation', () => {
  const land = windowOf('phone', 844, 390);
  const port = windowOf('phone', 390, 844);
  assert.equal(land.fwPx, port.fhPx);
  assert.equal(land.fhPx, port.fwPx);
});

test('calmAudioAtTime produces quiet, low-transient signals with active beat clock', async () => {
  const { calmAudioAtTime } = await import('./limiter-red-audit.mjs');
  for (let i = 0; i < 60; i++) {
    const a = calmAudioAtTime(i / 60, 120);
    assert.ok(a.level >= 0.08 && a.level <= 0.20, `calm level low: ${a.level}`);
    assert.ok(a.amplitude >= 0.05 && a.amplitude <= 0.20, `calm amplitude low: ${a.amplitude}`);
    assert.ok(a.onset <= 0.025 && a.bassImpact <= 0.025 && a.flux <= 0.05, 'calm transients stay small');
    assert.equal(a.spectrum.length, 64);
    assert.ok(a.spectrum.every(v => v >= 0 && v <= 0.25));
  }
});
