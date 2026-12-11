// SPDX-License-Identifier: AGPL-3.0-only
// Deterministic RGBA8 test signals for the frame flash limiter (conformance/limiter/frame/).
// renderSignal uses only integer arithmetic and Math.floor, so a browser page that is handed its
// source text (Function.prototype.toString) draws exactly the bytes Node draws. Rows are top first.
//
// Specs (colours are 8-bit display values [r, g, b]; rect and size are frame fractions):
//   { kind: 'solid', color }
//   { kind: 'gradient' }                      static horizontal/vertical ramp
//   { kind: 'steps', colors }                 the whole frame shows colors[t], the last from then on
//   { kind: 'runs', runs: [[n, color], ...] } the whole frame shows each color for n frames in
//                                             turn, the last from then on
//   { kind: 'square', hz, on, off, bg?, bgStep?, rect?, rects?, until?, after? }
//       rect (default the whole frame), and each of rects when given in its place, shows `on` in
//       the first half period and `off` in the second,
//       at 60 frames a second; from frame `until` on it shows `after` ('on' or 'off'). bgStep
//       [r, g, b] drifts the background by bgStep * (t % 60), so pixels beside a hold differ from
//       the previous output and the feather shows.
//   { kind: 'checker', hz, size: [w, h], on, off }
//       a checkerboard of w x h squares whose phase inverts every half period.
//   { kind: 'stripes', hz, every, width, on, off, bg }
//       one-pixel-column stripes: columns with x % every < width show `on` in the first half
//       period and `off` in the second; the rest show `bg`. Unlike `checker`, nothing in a
//       sub-block moves the other way, so its mean moves by the stripes' share of the change.
//   { kind: 'balanced', hz, parts, keys: [[on, off], ...], bg, delays? }
//       pixel (x, y) is in group ((7 x^2 + 13 y^2 + 3 x y + x + 5 y) % 31) % parts, an irregular
//       interleave; group g < keys.length shows keys[g][0] in the first half period and
//       keys[g][1] in the second, the rest `bg`: changes that balance pixel for pixel in a
//       sub-block (CORE-3327 r3). delays[g] (default 0) holds group g at keys[g][0] for that many
//       frames, then runs it that many frames late: a stagger (CORE-3327 r4).
//   { kind: 'drift', every, seed }
//       a fixed texture of 2 x 2 px squares of pseudo-random greys drifting right 1 px every
//       `every` frames (CORE-3327 r4).
//   { kind: 'bands', period, bands: [{ rect, keys: [[from, color], ...] }, ...], bg }
//       each band's rect shows, at frame t, the color of its last key with from <= t % period,
//       over a `bg` frame: patches whose colour changes are staggered in time.

export function renderSignal(spec, t, W, H, out) {
  const fill = (x0, y0, x1, y1, c) => {
    for (let y = y0; y < y1; y++) {
      for (let x = x0, i = (y * W + x0) * 4; x < x1; x++, i += 4) {
        out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = 255;
      }
    }
  };
  // Half periods elapsed at frame t, at 60 frames a second.
  const halves = hz => Math.floor((2 * hz * t) / 60);
  if (spec.kind === 'solid') {
    fill(0, 0, W, H, spec.color);
  } else if (spec.kind === 'steps') {
    fill(0, 0, W, H, spec.colors[Math.min(t, spec.colors.length - 1)]);
  } else if (spec.kind === 'runs') {
    let k = 0;
    for (let n = spec.runs[0][0]; k < spec.runs.length - 1 && t >= n; n += spec.runs[k][0]) k++;
    fill(0, 0, W, H, spec.runs[k][1]);
  } else if (spec.kind === 'gradient') {
    for (let y = 0; y < H; y++) {
      for (let x = 0, i = y * W * 4; x < W; x++, i += 4) {
        out[i] = Math.floor((x * 255) / (W - 1)); out[i + 1] = Math.floor((y * 255) / (H - 1));
        out[i + 2] = 128; out[i + 3] = 255;
      }
    }
  } else if (spec.kind === 'square') {
    const rs = spec.rects || [spec.rect || [0, 0, 1, 1]];
    let on = halves(spec.hz) % 2 === 0;
    if (spec.until !== undefined && t >= spec.until) on = spec.after === 'on';
    const bg = spec.bg || [0, 0, 0], st = spec.bgStep || [0, 0, 0];
    if (spec.rect || spec.rects) fill(0, 0, W, H, [0, 1, 2].map(c => bg[c] + st[c] * (t % 60)));
    for (const r of rs) fill(Math.floor(r[0] * W), Math.floor(r[1] * H), Math.floor(r[2] * W), Math.floor(r[3] * H), on ? spec.on : spec.off);
  } else if (spec.kind === 'checker') {
    const sw = Math.max(1, Math.floor(spec.size[0] * W)), sh = Math.max(1, Math.floor(spec.size[1] * H));
    const phase = halves(spec.hz) % 2;
    for (let y = 0; y < H; y++) {
      const row = Math.floor(y / sh);
      for (let x = 0, i = y * W * 4; x < W; x++, i += 4) {
        const c = (Math.floor(x / sw) + row + phase) % 2 === 0 ? spec.on : spec.off;
        out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = 255;
      }
    }
  } else if (spec.kind === 'stripes') {
    const c = halves(spec.hz) % 2 === 0 ? spec.on : spec.off;
    for (let y = 0; y < H; y++) {
      for (let x = 0, i = y * W * 4; x < W; x++, i += 4) {
        const k = x % spec.every < spec.width ? c : spec.bg;
        out[i] = k[0]; out[i + 1] = k[1]; out[i + 2] = k[2]; out[i + 3] = 255;
      }
    }
  } else if (spec.kind === 'balanced') {
    const delays = spec.delays || [];
    for (let y = 0; y < H; y++) {
      for (let x = 0, i = y * W * 4; x < W; x++, i += 4) {
        const g = ((7 * x * x + 13 * y * y + 3 * x * y + x + 5 * y) % 31) % spec.parts;
        const k = Math.floor((2 * spec.hz * Math.max(0, t - (delays[g] || 0))) / 60) % 2;
        const c = g < spec.keys.length ? spec.keys[g][k] : spec.bg;
        out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = 255;
      }
    }
  } else if (spec.kind === 'drift') {
    const s = Math.floor(t / spec.every);
    for (let y = 0; y < H; y++) {
      for (let x = 0, i = y * W * 4; x < W; x++, i += 4) {
        const u = (((x - s) % 4096) + 4096) % 4096 >> 1, v = y >> 1;
        const h = (u * 1103 + v * 2917 + spec.seed * 7919) % 65521;
        const c = ((h * h + u * 31 + v * 17) % 65521) % 256;
        out[i] = c; out[i + 1] = c; out[i + 2] = c; out[i + 3] = 255;
      }
    }
  } else if (spec.kind === 'bands') {
    fill(0, 0, W, H, spec.bg);
    const p = t % spec.period;
    for (const band of spec.bands) {
      let c = band.keys[0][1];
      for (const [from, k] of band.keys) if (p >= from) c = k;
      const r = band.rect;
      fill(Math.floor(r[0] * W), Math.floor(r[1] * H), Math.floor(r[2] * W), Math.floor(r[3] * H), c);
    }
  } else {
    throw new Error(`renderSignal: unknown kind ${spec.kind}`);
  }
  return out;
}
