// SPDX-License-Identifier: AGPL-3.0-only
// Pure audit helpers for tools/shader/limiter-red-audit.mjs: CLI size/dt-trace parsing,
// local-hold outside-over counting, and WCAG 1/3 x 1/3 region-mean relative luminance tracking.
// Zero Node imports so Playwright page.route serves it directly into the browser page.
import { BLOCKS_X, BLOCKS_Y, MAX_SIDE, blockOf } from './limiter-model.mjs';

const LIN = Float64Array.from({ length: 256 }, (_, k) => {
  const c = k / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

/** Parse `--size WxH` into [W, H]. */
export function parseSize(raw) {
  const m = /^(\d+)x(\d+)$/.exec(String(raw ?? '').trim());
  if (!m) throw new RangeError(`invalid size "${raw}" (expected WxH, e.g. 1280x720)`);
  const w = Number(m[1]), h = Number(m[2]);
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > MAX_SIDE || h > MAX_SIDE) {
    throw new RangeError(`size ${w}x${h} out of [1..${MAX_SIDE}]`);
  }
  return [w, h];
}

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function timestampsToDts(ts) {
  if (ts.length < 2) throw new RangeError('dt trace timestamp list needs at least 2 entries');
  const diffs = [];
  for (let i = 1; i < ts.length; i++) {
    const d = ts[i] - ts[i - 1];
    if (!Number.isFinite(d) || d <= 0) throw new RangeError(`non-positive timestamp step at index ${i}: ${d}`);
    diffs.push(d);
  }
  return [median(diffs), ...diffs];
}

/**
 * Parse a recorded host dt trace (JSON or plain text numbers) into an array of frame intervals in
 * seconds (> 0). Supports:
 * - JSON object with `deltaMs`, `dtMs`, `dtSeconds`, `dts`, or `frames`
 * - JSON array of numbers, `{ deltaMs | dtMs | dt | nowMs | t }`, or `[nowMs, ...]` host traces
 * - Plain text lines of numbers (`#` comments ignored)
 * When `unitHint` is omitted, values with median > 0.5 are treated as milliseconds and <= 0.5 as seconds.
 */
export function parseDtTrace(text, unitHint = '') {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) throw new RangeError('empty dt trace');
  let raw = [];
  let unit = unitHint || '';

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const doc = JSON.parse(trimmed);
    if (Array.isArray(doc)) {
      if (doc.length === 0) throw new RangeError('empty dt trace');
      if (typeof doc[0] === 'number') {
        raw = doc;
      } else if (Array.isArray(doc[0])) {
        unit ||= 'ms';
        raw = timestampsToDts(doc.map(r => Number(r[0])));
      } else if (doc[0] && typeof doc[0] === 'object') {
        if ('deltaMs' in doc[0]) { unit ||= 'ms'; raw = doc.map(f => f.deltaMs); }
        else if ('dtMs' in doc[0]) { unit ||= 'ms'; raw = doc.map(f => f.dtMs); }
        else if ('dt' in doc[0]) { raw = doc.map(f => f.dt); }
        else if ('nowMs' in doc[0]) { unit ||= 'ms'; raw = timestampsToDts(doc.map(f => f.nowMs)); }
        else if ('t' in doc[0]) { raw = timestampsToDts(doc.map(f => f.t)); }
        else throw new RangeError('dt trace frame objects must contain deltaMs, dtMs, dt, nowMs, or t');
      } else {
        throw new RangeError('unsupported dt trace array elements');
      }
    } else if (doc && typeof doc === 'object') {
      if (typeof doc.unit === 'string') unit = doc.unit;
      if (Array.isArray(doc.deltaMs)) { unit ||= 'ms'; raw = doc.deltaMs; }
      else if (Array.isArray(doc.dtMs)) { unit ||= 'ms'; raw = doc.dtMs; }
      else if (Array.isArray(doc.dtSeconds)) { unit ||= 's'; raw = doc.dtSeconds; }
      else if (Array.isArray(doc.dts)) { raw = doc.dts; }
      else if (Array.isArray(doc.frames)) {
        if (doc.frames.length === 0) throw new RangeError('empty dt trace');
        const first = doc.frames[0];
        if (typeof first === 'number') raw = doc.frames;
        else if (Array.isArray(first)) { unit ||= 'ms'; raw = timestampsToDts(doc.frames.map(r => Number(r[0]))); }
        else if (first && typeof first === 'object') {
          if ('deltaMs' in first) { unit ||= 'ms'; raw = doc.frames.map(f => f.deltaMs); }
          else if ('dtMs' in first) { unit ||= 'ms'; raw = doc.frames.map(f => f.dtMs); }
          else if ('dt' in first) { raw = doc.frames.map(f => f.dt); }
          else if ('nowMs' in first) { unit ||= 'ms'; raw = timestampsToDts(doc.frames.map(f => f.nowMs)); }
          else if ('t' in first) { raw = timestampsToDts(doc.frames.map(f => f.t)); }
          else throw new RangeError('dt trace frame objects must contain deltaMs, dtMs, dt, nowMs, or t');
        } else {
          throw new RangeError('unsupported dt trace frames elements');
        }
      } else {
        throw new RangeError('dt trace JSON object must have deltaMs, dtMs, dtSeconds, dts, or frames');
      }
    } else {
      throw new RangeError('dt trace JSON must be an array or object');
    }
  } else {
    for (const line of trimmed.split(/\r?\n/)) {
      const clean = line.replace(/#.*$/, '').trim();
      if (!clean) continue;
      for (const tok of clean.split(/[\s,]+/)) if (tok) raw.push(Number(tok));
    }
  }

  if (raw.length === 0) throw new RangeError('empty dt trace');
  for (let i = 0; i < raw.length; i++) {
    if (!Number.isFinite(raw[i]) || raw[i] <= 0) {
      throw new RangeError(`invalid dt at index ${i}: ${raw[i]}`);
    }
  }
  if (!unit) unit = median(raw) > 0.5 ? 'ms' : 's';
  if (unit !== 'ms' && unit !== 's') throw new RangeError(`unknown dt trace unit "${unit}"`);
  const scale = unit === 'ms' ? 0.001 : 1;
  return raw.map(v => v * scale);
}

/** Build per-frame `dts` (seconds), cumulative timestamps `times` (seconds), and `durationSec`. */
export function resolveFrameSchedule({ frames, fps = 60, beats = null, bpm = 120, dts = null }) {
  if (!dts) {
    const dt = 1 / fps;
    const outDts = new Array(frames).fill(dt);
    const times = Array.from({ length: frames }, (_, fr) => fr / fps);
    return { dts: outDts, times, durationSec: frames / fps };
  }
  const targetSec = beats != null ? beats * 60 / bpm : frames / fps;
  const outDts = [], times = [];
  let elapsed = 0, i = 0;
  while (outDts.length === 0 || elapsed + 1e-9 < targetSec) {
    const dt = dts[i % dts.length];
    times.push(elapsed);
    outDts.push(dt);
    elapsed += dt;
    i++;
  }
  return { dts: outDts, times, durationSec: elapsed };
}

/** Precomputed sub-block index lookup tables for a W x H frame. */
export function subBlockLookup(width, height) {
  return {
    colBlock: Int32Array.from({ length: width }, (_, x) => blockOf(x, width, BLOCKS_X)),
    rowBlock: Int32Array.from({ length: height }, (_, y) => blockOf(y, height, BLOCKS_Y)),
  };
}

/** Count pixels whose output differs from input while their sub-block is not in `overMap`. */
export function countHeldOutsideOver(px, out, overMap, width, height, colBlock, rowBlock) {
  let count = 0;
  for (let y = 0; y < height; y++) {
    const rowBase = rowBlock[y] * BLOCKS_X;
    for (let x = 0, i = y * width * 4; x < width; x++, i += 4) {
      if (px[i] !== out[i] || px[i + 1] !== out[i + 1] || px[i + 2] !== out[i + 2]) {
        if (!overMap[rowBase + colBlock[x]]) count++;
      }
    }
  }
  return count;
}

/**
 * Track WCAG general-flash transitions (step >= 0.1 relative luminance, darker side < 0.8) on the
 * mean relative luminance of overlapping 1/3 x 1/3 viewing-field regions across the frame.
 * Separates per-pixel/edge measure strictness from real area-luminance flashing.
 */
export function createRegionLumaAuditor({ width: W, height: H, field = { fw: 1 / 3, fh: 1 / 3 }, step = 0.1, dark = 0.8, grid = 5 }) {
  const fw = Math.max(1, Math.min(W, Math.round(field.fw * W)));
  const fh = Math.max(1, Math.min(H, Math.round(field.fh * H)));
  const area = fw * fh;
  const xs = [...new Set(Array.from({ length: grid }, (_, c) => Math.round(c * (W - fw) / Math.max(1, grid - 1))))];
  const ys = [...new Set(Array.from({ length: grid }, (_, r) => Math.round(r * (H - fh) / Math.max(1, grid - 1))))];
  const regions = [];
  for (const y0 of ys) for (const x0 of xs) regions.push({ x0, y0 });

  const Y = new Float64Array(W * H);
  const sum = new Float64Array((W + 1) * (H + 1));
  const dir = new Int8Array(regions.length);
  const ext = new Float64Array(regions.length);
  const ref = new Float64Array(regions.length);
  const times = regions.map(() => []);
  const latestMeans = new Float64Array(regions.length);
  let live = false;
  let clock = 0;

  function push(px, dt) {
    clock += dt * 1000;
    for (let j = 0, i = 0; j < W * H; j++, i += 4) {
      Y[j] = 0.2126 * LIN[px[i]] + 0.7152 * LIN[px[i + 1]] + 0.0722 * LIN[px[i + 2]];
    }
    for (let y = 0; y < H; y++) {
      let run = 0;
      for (let x = 0; x < W; x++) {
        run += Y[y * W + x];
        sum[(y + 1) * (W + 1) + x + 1] = sum[y * (W + 1) + x + 1] + run;
      }
    }
    const R = W + 1;
    for (let k = 0; k < regions.length; k++) {
      const { x0, y0 } = regions[k];
      const v = (sum[(y0 + fh) * R + x0 + fw] - sum[y0 * R + x0 + fw] - sum[(y0 + fh) * R + x0] + sum[y0 * R + x0]) / area;
      latestMeans[k] = v;
      if (!live) {
        dir[k] = -1;
        ext[k] = ref[k] = v;
        continue;
      }
      if (dir[k] > 0) {
        if (ext[k] - v >= step && v < dark) {
          dir[k] = -1; ext[k] = ref[k] = v;
          times[k].push(clock);
        } else {
          ref[k] = Math.min(ref[k], v);
          ext[k] = Math.max(ext[k], v);
          if (ext[k] - ref[k] >= step) {
            const darker = ref[k];
            ref[k] = ext[k];
            if (darker < dark) times[k].push(clock);
          }
        }
      } else {
        if (v - ext[k] >= step && ext[k] < dark) {
          dir[k] = 1; ext[k] = ref[k] = v;
          times[k].push(clock);
        } else {
          ref[k] = Math.max(ref[k], v);
          ext[k] = Math.min(ext[k], v);
          if (ref[k] - ext[k] >= step && ext[k] < dark) {
            ref[k] = ext[k];
            times[k].push(clock);
          }
        }
      }
    }
    live = true;
  }

  function maxPerWindow(seconds = 1) {
    let best = 0;
    const winMs = 1000 * seconds - 1e-6;
    for (const list of times) {
      for (let i = 0, j = 0; i < list.length; i++) {
        while (list[i] - list[j] >= winMs) j++;
        best = Math.max(best, i - j + 1);
      }
    }
    return best;
  }

  return {
    push,
    maxPerWindow,
    get regions() { return regions; },
    lastMeans: () => Array.from(latestMeans),
  };
}
