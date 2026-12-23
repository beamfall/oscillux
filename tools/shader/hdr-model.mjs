// SPDX-License-Identifier: AGPL-3.0-only
// Standard-library model of the HDR output path: the present pass's highlight
// (OSCILLUX_PRESENT_HDR in shaders/present/present.glsl) and the three passes after the flash
// limiter (shaders/hdr/). test-hdr.mjs checks its behaviour and hdr-check.mjs compares the real
// passes with it. Frames are { w, h, shown, present, highlight }: shown and present are encoded
// sRGB, three values per pixel, top row first; highlight is one luminance per pixel.
import { LUMA, srgbDecode, tonemapV2 } from './present-model.mjs';
import { HDR_GRID } from './present-post.mjs';

export const HDR_LIMITS = Object.freeze({ rise: 0.2, frameCap: 0.1, darkest: 0.02, redStart: 0.7, redEnd: 0.8 });

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const luminance = c => LUMA[0] * c[0] + LUMA[1] * c[1] + LUMA[2] * c[2];

/** Highlight luminance for graded scene luminance l. */
export function highlightCurve(l, headroom) {
  const room = headroom - 1;
  if (room <= 0 || l <= 1) return 0;
  let over = Math.min(l, 1e4) - 1;
  over = (over * over) / (over + 0.5);
  return (room * over) / (over + room);
}

/** The present pass's highlight for graded linear colour x, outside regions and undamped. */
export function presentHighlight(x, headroom) {
  const red = x[0] / Math.max(x[0] + x[1] + x[2], 1e-6);
  return highlightCurve(luminance(x), headroom) * (1 - smoothstep(HDR_LIMITS.redStart, HDR_LIMITS.redEnd, red));
}

/** The linear colour a highlight e adds to shown pixel s, given presented pixel p (linear). */
export function highlightColour(s, p, e, headroom) {
  if (e <= 0) return [0, 0, 0];
  const scale = e / Math.max(luminance(p), HDR_LIMITS.darkest, luminance(s));
  const add = s.map(v => v * scale);
  const fit = clamp((headroom - Math.max(...s)) / Math.max(...add, 1e-6), 0, 1);
  return add.map(v => v * fit);
}

/** Bilinear, clamped sample of an n-channel image, as the host's sampler takes it. */
function sample(img, w, h, n, u, v) {
  const x = u * w - 0.5, y = v * h - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const xa = clamp(x0, 0, w - 1), xb = clamp(x0 + 1, 0, w - 1), ya = clamp(y0, 0, h - 1) * w, yb = clamp(y0 + 1, 0, h - 1) * w;
  return Array.from({ length: n }, (_, c) =>
    (img[(ya + xa) * n + c] * (1 - fx) + img[(ya + xb) * n + c] * fx) * (1 - fy)
    + (img[(yb + xa) * n + c] * (1 - fx) + img[(yb + xb) * n + c] * fx) * fy);
}

function added(frame, u, v, headroom) {
  const { w, h } = frame;
  const e = sample(frame.highlight, w, h, 1, u, v)[0];
  if (e <= 0) return { s: sample(frame.shown, w, h, 3, u, v).map(srgbDecode), add: [0, 0, 0] };
  const s = sample(frame.shown, w, h, 3, u, v).map(srgbDecode);
  return { s, add: highlightColour(s, sample(frame.present, w, h, 3, u, v).map(srgbDecode), e, headroom) };
}

/** The mean highlight luminance each part asks for (demand.glsl and cells.glsl's want), row by row. */
export function cellDemand(frame, headroom) {
  const [gw, gh] = HDR_GRID, { w, h } = frame, out = new Float64Array(gw * gh);
  // Every pixel counts, spread over the two nearest parts per axis; past the outer centres the
  // edge takes all.
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (frame.highlight[y * w + x] <= 0) continue;
      const u = (x + 0.5) / w, v = (y + 0.5) / h;
      const light = luminance(added(frame, u, v, headroom).add);
      for (const [c, weight] of partWeights(u, v)) out[c] += weight * light;
    }
  }
  return out.map(t => t * gw * gh / (w * h));
}

/** The four parts around (u, v) and their weights, which sum to 1. */
export function partWeights(u, v) {
  const [gw, gh] = HDR_GRID;
  const x = clamp(u * gw - 0.5, 0, gw - 1), y = clamp(v * gh - 0.5, 0, gh - 1);
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const at = (cx, cy) => Math.min(cy, gh - 1) * gw + Math.min(cx, gw - 1);
  return [[at(x0, y0), (1 - fx) * (1 - fy)], [at(x0 + 1, y0), fx * (1 - fy)],
    [at(x0, y0 + 1), (1 - fx) * fy], [at(x0 + 1, y0 + 1), fx * fy]];
}

/** One step of the cells pass: { allowed, want, scale } per part. last is null for no history. */
export function cellStep(want, last, seconds) {
  const n = want.length;
  const mean = last ? last.want.reduce((a, b) => a + b, 0) / n : 0;
  const share = mean > HDR_LIMITS.frameCap ? HDR_LIMITS.frameCap / mean : 1;
  const rise = HDR_LIMITS.rise * clamp(seconds, 0, 0.1);
  const allowed = want.map((v, i) => Math.min(v * share, (last ? last.allowed[i] : 0) + rise));
  return { allowed, want, scale: allowed.map((a, i) => (want[i] > 1e-6 ? a / want[i] : 0)) };
}

/** compose.glsl at (u, v): extended linear sRGB. */
export function composePixel(frame, cells, u, v, headroom) {
  const { s, add } = added(frame, u, v, headroom);
  const scale = partWeights(u, v).reduce((t, [c, w]) => t + w * cells.scale[c], 0);
  return s.map((x, i) => x + add[i] * scale);
}

/** Pairs of opposing changes of at least `step` in a series: the flash count of WCAG 2.3.1. */
export function opposingPairs(series, step = 0.1) {
  let changes = 0, direction = 0, lo = series[0], hi = series[0];
  for (const v of series) {
    lo = Math.min(lo, v); hi = Math.max(hi, v);
    if (direction <= 0 && v - lo >= step) { changes++; direction = 1; hi = v; lo = v; }
    else if (direction >= 0 && hi - v >= step) { changes++; direction = -1; lo = v; hi = v; }
    else if (direction > 0) lo = hi;
    else if (direction < 0) hi = lo;
  }
  return Math.floor(changes / 2);
}

/** A frame from a linear scene (u, v) => [r, g, b]; the limiter's output is `dim` times the picture. */
export function modelFrame(w, h, scene, headroom, { dim = 1, encode } = {}) {
  const shown = new Float64Array(w * h * 3), present = new Float64Array(w * h * 3), highlight = new Float64Array(w * h);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      const c = scene((x + 0.5) / w, (y + 0.5) / h), t = tonemapV2(c);
      highlight[i] = presentHighlight(c, headroom);
      for (let k = 0; k < 3; k++) { present[i * 3 + k] = encode(t[k]); shown[i * 3 + k] = encode(t[k] * dim); }
    }
  }
  return { w, h, shown, present, highlight };
}
