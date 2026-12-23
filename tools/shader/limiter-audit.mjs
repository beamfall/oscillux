// SPDX-License-Identifier: AGPL-3.0-only
// Independent flash auditor for the frame flash limiter's output. It knows nothing of cells or
// sub-blocks: every pixel has its own transition tracker (WCAG 2.x general flash: a change of at
// least 0.1 relative luminance whose darker side is below 0.8; red flash: a change of at least 20
// in 320 * max(0, R - G - B) on pixels with R / (R + G + B) >= 0.8, where R, G, B are the
// linearised channels, as in WCAG's relative-luminance definition; and WCAG 2.1 and 2.2's working
// chromaticity rule, one state saturated red and the two more than 0.2 apart in CIE 1976 u'v',
// kept with the limiter's boxes from the same functions: uvStep). A pixel's red direction is the
// chromaticity rule's when it fires, else the 320 rule's.
// A direction makes a large-area transition at a frame where some placement of the field window
// holds more than `fraction` of the window's pixels that made that transition within the coverage
// interval (1000/15 ms, as the limiter) and after the direction's previous large-area transition.
// Pixels flash together whichever way and in whichever channel they change, so a channel also
// makes one where the window holds more than `fraction` of pixels that made either of its
// transitions, and the frame makes one where it holds more than `fraction` of pixels that made any
// transition (WCAG's combined area), though no narrower count does; a combined transition is
// charged to the channels that made one of its pixel transitions.
// A pixel therefore counts towards one large-area transition per change it makes, and sustained
// flashing counts every time a fresh large area changes. (Until CORE-1623 a transition was the
// rising edge of the over-area condition, which stays true while flashing is sustained, so a
// 30 Hz full-frame strobe counted 2 transitions in total and the limiter, by breaking such runs
// up, appeared to add transitions.)
// The field window is fw x fh of the frame (default the WCAG reference: a third by a third);
// setGeometry(field) changes it on a live display, and each transition is judged in the field
// shown when it happened.
// restart(seed) is the host's restart of the limiter (its first start, or the start after a Frame
// change) with the tracker seed it wrote, 'black' (BLACK_TEXEL) or 'zero'. At a black restart each
// pixel that has shown exact (0, 0, 0) for blackLongEnough on the presented timeline, up to the
// restart's first frame, has both trackers reseeded to the black seed: red falling at 0, nothing
// owed, no saturated state since. Every other pixel keeps its history, and a zero restart reseeds
// nothing (the limiter's unknown red memory is conservative) except that it makes every pixel's
// chromaticity boxes unknown, as the zero seed does. Nothing expires during playback.
// lastRestart reports the latest restart: { seed, reseeded, kept }, filled at its first frame
// (openspec/changes/limiter-red-expire-black/). A black reseed also empties both chromaticity
// boxes and makes them known, as BLACK_TEXEL does.
// Red counts one large-area transition a frame: the limiter admits one red direction a frame, and
// pixels rising and falling at the same frame change together.
// Area is net area, as the limiter counts it (CORE-3327): moving detail rises in some pixels and
// falls in others of the same area, which does not change the area's luminance. Over the
// limiter's sub-block grid each pixel takes its latest fresh direction per channel (firing now,
// else the newer fresh one; two at one time cancel), and a sub-block's pixels count towards an
// area by its net change: in a direction test, its excess of that direction over the other, now
// and earlier apart; in a channel test, |rose - fell|; in the combined test, the channels' sum,
// each spread evenly over the pixels the test counts there. The floor counts pixel by pixel: a
// sub-block row inside a regular pattern (limiter-model.mjs, regularScan and regularPattern), as a
// fine pattern moving a period a frame looks the same as one reversing in place, a row one boundary
// of a coarser pattern straddles (edgeOnly, CORE-3327 r4), and a pixel
// changing both ways in one channel at one time.

import { BLOCKS_X, BLOCKS_Y, LUMA_DARK, LUMA_STEP, REGULAR_REACH, RED_STEP, UV_FBK, UV_SBK, ambiguous, blackLongEnough,
  blockOf, edgeOnly, lumaCode, redCode, redSat, regularPattern, regularScan, uvFirst, uvStep } from './limiter-model.mjs';

export const AUDIT_COVERAGE_MS = 1000 / 15;
/** The zero texel's red memory, unknown: a change counts at once, and so does the first saturated
 * state with no change, in the tracker's direction (limiter-model.mjs, redStep). */
const RED_UNKNOWN = 2;
// The measures are the limiter's codes (limiter-model.mjs: lumaCode, redCode, redSat), and the
// codes are the measure: luma steps of 3275 15-bit codes (0.1 relative luminance) with the darker
// side below 26215 (0.8); red steps of 15 codes (20 of WCAG's 320 scale) of (R - G - B) >> 8
// wherever R > G + B, each the WCAG threshold less the codes' error. Every red step moves the
// pixel's red tracker; it counts as a red transition when the new state or one since the previous
// step is saturated red, or, when it did not, at the first saturated state before the next step: a
// superset of WCAG's saturated-red transitions. Until v0.2.9 the auditor measured in floating
// point, so a change within a rounding of a threshold could fire one tracker and not the other.
export function createAuditor({ width: W, height: H, field = { fw: 1 / 3, fh: 1 / 3 }, fraction = 0.25 }) {
  const N = W * H;
  let fwPx, fhPx, limit;
  const shape = f => {
    fwPx = Math.max(1, Math.min(W, Math.round(f.fw * W)));
    fhPx = Math.max(1, Math.min(H, Math.round(f.fh * H)));
    limit = fraction * fwPx * fhPx;
  };
  shape(field);
  // Per pixel and channel (0 luma, 1 red): the direction of the last transition (1 up, -1 down;
  // a pixel starts as if it fell to its first value), the extreme since it and the level at it.
  const ext = [new Float64Array(N), new Float64Array(N)], ref = [new Float64Array(N), new Float64Array(N)];
  const dir = [new Int8Array(N), new Int8Array(N)];
  // Per pixel: whether the red tracker's latest step counted (1), did not (0) or is unknown
  // (RED_UNKNOWN), and whether a saturated red state was seen since it.
  const redCounted = new Uint8Array(N), anySat = new Uint8Array(N);
  // Per pixel: the chromaticity boxes as the tracker texel's high halves, their known bits, and the
  // previous colour.
  const uvh = [new Uint16Array(N), new Uint16Array(N), new Uint16Array(N), new Uint16Array(N)];
  const uvk = new Uint16Array(N), prev = new Uint8Array(3 * N), uv = [0, 0, 0, 0, 0];
  const setUv = j => { for (let k = 0; k < 4; k++) uvh[k][j] = uv[k]; uvk[j] = uv[4]; };
  // Per pixel: the clock at the first frame of its current exact-black run, NaN when not black.
  const blackSince = new Float64Array(N).fill(NaN);
  let pending = null, lastRestart = null;
  const last = [new Float64Array(N).fill(-Infinity), new Float64Array(N).fill(-Infinity),
    new Float64Array(N).fill(-Infinity), new Float64Array(N).fill(-Infinity)]; // luma up, down, red up, down
  const integral = new Float64Array((W + 1) * (H + 1));
  // Net area (CORE-3327): per pixel its latest fresh directions (limiter-model.mjs,
  // latestDirections: now bits 0..3, earlier bits 4..7) with bit 8 for a fresh pixel, and its
  // weight in each direction test, channel test and the combined test.
  const latest = new Uint16Array(N), onFloor = new Uint8Array(N);
  const wDir = [0, 1, 2, 3].map(() => new Float64Array(N)), wChannel = [new Float64Array(N), new Float64Array(N)];
  const wAny = new Float64Array(N);
  const tileCol = Int32Array.from({ length: W }, (_, x) => blockOf(x, W, BLOCKS_X));
  const tileRow = Int32Array.from({ length: H }, (_, y) => blockOf(y, H, BLOCKS_Y));
  // Per sub-block: fresh pixels off the floor per direction and channel (6), latest directions per
  // channel now and earlier, rose and fell (8), and fresh pixels off the floor in any channel.
  const TILE = 15, tiles = new Int32Array(TILE * BLOCKS_X * BLOCKS_Y);
  const mask = new Uint8Array(N);
  // A charge consumes only the evidence inside the placements over the limit: a pixel's change is
  // forgotten once it has counted towards one, and kept everywhere else, so a charge in one field
  // or direction cannot erase another's pending area (Codex rounds 16, 17).
  const diff = new Int32Array((W + 1) * (H + 1));
  const firedNow = [false, false];
  // The channels (bit 0 luma, bit 1 red) each pixel fires in on this frame: a pixel fires now by
  // frame identity, not by its stamp, which an earlier frame shares when dt is 0 (Codex round 20).
  const firing = new Uint8Array(N);

  let live = false, clock = 0;
  // Frame indices and times: luma up, luma down, red up, red down, then combined-only luma and red.
  const transitions = [[], [], [], [], [], []];
  const times = [[], [], [], [], [], []];
  let frame = -1;

  const fresh = t => clock - t <= AUDIT_COVERAGE_MS;
  // The pixels inside some field placement over the limit of the integral `sum` and passing
  // `keep(x, y)`, or null when there is none.
  function cover(sum, keep = () => true) {
    diff.fill(0);
    let any = false;
    for (let y = 0; y + fhPx <= H; y++) {
      for (let x = 0; x + fwPx <= W; x++) {
        if (box(sum, x, y) <= limit || !keep(x, y)) continue;
        any = true;
        diff[y * (W + 1) + x]++; diff[y * (W + 1) + x + fwPx]--;
        diff[(y + fhPx) * (W + 1) + x]--; diff[(y + fhPx) * (W + 1) + x + fwPx]++;
      }
    }
    if (!any) return null;
    const out = new Uint8Array(N), row = new Int32Array(W + 1);
    for (let y = 0; y < H; y++) {
      let run = 0;
      for (let x = 0; x < W; x++) {
        run += diff[y * (W + 1) + x];
        row[x] += run;
        out[y * W + x] = row[x] > 0 ? 1 : 0;
      }
    }
    return out;
  }
  // The pixels inside some field placement holding more than the limit of pixels fresh in a
  // direction of `dirs`, or null.
  function large(dirs) {
    fill(integral, j => dirs.some(d => fresh(last[d][j])), wDir[dirs[0]]);
    return cover(integral);
  }

  const sums = [new Int32Array((W + 1) * (H + 1)), new Int32Array((W + 1) * (H + 1))];
  const nowSum = new Int32Array((W + 1) * (H + 1));
  const freshIn = c => j => fresh(last[2 * c][j]) || fresh(last[2 * c + 1][j]);
  const firedIn = cs => j => cs.some(c => (firing[j] >> c) & 1);
  // The pixels inside some field placement over the limit of pixels fresh in either direction of
  // channel c in which a pixel of the channel fires now: an area in which nothing changes makes no
  // transition, so a channel area left over from a frame that charged its channel another way is
  // not charged again on a frame that shows nothing new (Codex round 19).
  function channelArea(c) {
    if (!firedNow[c]) return null;
    fill(nowSum, firedIn([c]));
    fill(integral, freshIn(c), wChannel[c]);
    return cover(integral, (x, y) => box(nowSum, x, y) > 0);
  }
  // The integral of `test`, each pixel counting its `weight` (net area) or 1.
  function fill(sum, test, weight = null) {
    for (let y = 0; y < H; y++) {
      let run = 0;
      for (let x = 0; x < W; x++) {
        const j = y * W + x;
        run += test(j) ? weight ? weight[j] : 1 : 0;
        sum[(y + 1) * (W + 1) + x + 1] = sum[y * (W + 1) + x + 1] + run;
      }
    }
  }
  const box = (sum, x, y) => sum[(y + fhPx) * (W + 1) + x + fwPx] - sum[y * (W + 1) + x + fwPx]
    - sum[(y + fhPx) * (W + 1) + x] + sum[y * (W + 1) + x];
  // The channels with a fresh pixel inside some field placement whose fresh pixels, in any channel
  // and direction, are over the limit and one of which fires now: the combined area is charged to
  // them, whatever happens elsewhere in the frame (Codex rounds 15, 19).
  function combined() {
    const lumaFresh = freshIn(0), redFresh = freshIn(1);
    fill(nowSum, firedIn([0, 1]));
    fill(integral, j => lumaFresh(j) || redFresh(j), wAny);
    fill(sums[0], lumaFresh);
    fill(sums[1], redFresh);
    return [0, 1].map(c => cover(integral, (x, y) => box(sums[c], x, y) > 0 && box(nowSum, x, y) > 0));
  }
  // Forgets the changes in directions `dirs` inside `area`: they have counted.
  function consume(area, dirs) {
    if (area) for (let j = 0; j < N; j++) if (area[j]) for (const d of dirs) last[d][j] = -Infinity;
  }

  // The latest fresh directions of every pixel, the floor, and every pixel's net-area weights.
  function netWeights() {
    for (let j = 0; j < N; j++) {
      let bits = 0;
      for (let c = 0; c < 2; c++) {
        const up = last[2 * c][j], down = last[2 * c + 1][j];
        if ((firing[j] >> c) & 1) bits |= ((up === clock ? 1 : 0) | (down === clock ? 2 : 0)) << (2 * c);
        else if (fresh(up) || fresh(down)) bits |= (up > down ? 1 : up < down ? 2 : 0) << (2 * c + 4);
        if (fresh(up) || fresh(down)) bits |= 256;
      }
      latest[j] = bits;
    }
    onFloor.fill(0);
    let row = 0, col = 0;
    const across = i => latest[row + i], down = i => latest[i * W + col];
    const reachY = REGULAR_REACH * Math.floor(H / BLOCKS_Y);
    for (let y = 0; y < H; y++) {
      row = y * W;
      const by = tileRow[y];
      const y0 = Math.floor(by * H / BLOCKS_Y), y1 = Math.floor((by + 1) * H / BLOCKS_Y);
      for (let bx = 0; bx < BLOCKS_X; bx++) {
        const x0 = Math.floor(bx * W / BLOCKS_X), x1 = Math.floor((bx + 1) * W / BLOCKS_X);
        let count = 0, amb = 0;
        for (let x = x0; x < x1; x++) {
          const l = latest[row + x];
          if (l) { count++; if (ambiguous(l)) { amb++; onFloor[row + x] = 1; } }
        }
        if (count <= amb) continue;
        col = (x0 + x1) >> 1;
        if (edgeOnly(across, x0, x1, W) || edgeOnly(down, y0, y1, H)) {
          for (let x = x0; x < x1; x++) onFloor[row + x] = 1;
          continue;
        }
        const reachX = REGULAR_REACH * (x1 - x0);
        const ra = regularScan(across, Math.max(0, x0 - reachX), Math.min(W, x1 + reachX));
        if (ra && regularPattern(ra, regularScan(down, Math.max(0, y - reachY), Math.min(H, y + reachY + 1)))) {
          for (let x = x0; x < x1; x++) onFloor[row + x] = 1;
        }
      }
    }
    tiles.fill(0);
    for (let y = 0; y < H; y++) {
      for (let x = 0, j = y * W; x < W; x++, j++) {
        if (onFloor[j]) continue;
        const t = TILE * (tileRow[y] * BLOCKS_X + tileCol[x]), l = latest[j];
        for (let d = 0; d < 4; d++) if (fresh(last[d][j])) tiles[t + d]++;
        for (let c = 0; c < 2; c++) if (fresh(last[2 * c][j]) || fresh(last[2 * c + 1][j])) tiles[t + 4 + c]++;
        for (let b = 0; b < 8; b++) tiles[t + 6 + b] += (l >> b) & 1;
        if (l) tiles[t + 14]++;
      }
    }
    const share = (n, of) => (of > 0 ? Math.min(1, n / of) : 0);
    for (let y = 0; y < H; y++) {
      for (let x = 0, j = y * W; x < W; x++, j++) {
        if (onFloor[j]) {
          for (let d = 0; d < 4; d++) wDir[d][j] = 1;
          wChannel[0][j] = wChannel[1][j] = wAny[j] = 1;
          continue;
        }
        const t = TILE * (tileRow[y] * BLOCKS_X + tileCol[x]);
        let any = 0;
        for (let c = 0; c < 2; c++) {
          // Latest counts: now rose, now fell (bits 2c, 2c + 1), earlier rose, fell (2c + 4, 2c + 5).
          const nu = tiles[t + 6 + 2 * c], nd = tiles[t + 7 + 2 * c], eu = tiles[t + 10 + 2 * c], ed = tiles[t + 11 + 2 * c];
          const net = Math.abs(nu - nd) + Math.abs(eu - ed);
          wDir[2 * c][j] = share(Math.max(0, nu - nd) + Math.max(0, eu - ed), tiles[t + 2 * c]);
          wDir[2 * c + 1][j] = share(Math.max(0, nd - nu) + Math.max(0, ed - eu), tiles[t + 2 * c + 1]);
          wChannel[c][j] = share(net, tiles[t + 4 + c]);
          any += net;
        }
        wAny[j] = share(any, tiles[t + 14]);
      }
    }
  }

  function record(k) { transitions[k].push(frame); times[k].push(clock); }

  // One tracker step; returns 1 rising, -1 falling, 0 none. A step of the threshold is a transition
  // against the last one's direction (from the extreme since it) or onward from the level at it,
  // or the furthest the value has gone back since: a rise, a pause and a further rise of a step
  // are two (Codex round 16), and so are a dip short of a step and a step up from it (round 17).
  function track(c, j, v) {
    const step = c === 0 ? LUMA_STEP : RED_STEP, dark = c === 0 ? LUMA_DARK : Infinity;
    const e = ext[c], r = ref[c], d = dir[c];
    if (d[j] > 0) {
      if (e[j] - v >= step && v < dark) { d[j] = -1; e[j] = r[j] = v; return -1; }
      r[j] = Math.min(r[j], v);
      e[j] = Math.max(e[j], v);
      if (e[j] - r[j] < step) return 0;
      const darker = r[j];
      r[j] = e[j];
      return darker < dark ? 1 : 0;
    }
    if (v - e[j] >= step && e[j] < dark) { d[j] = 1; e[j] = r[j] = v; return 1; }
    r[j] = Math.max(r[j], v);
    e[j] = Math.min(e[j], v);
    if (r[j] - e[j] < step || e[j] >= dark) return 0; // a fall above dark keeps its high side (Codex round 18)
    r[j] = e[j];
    return -1;
  }

  function push(px, dt) {
    frame++;
    clock += dt * 1000;
    firedNow[0] = firedNow[1] = false;
    firing.fill(0);
    for (let j = 0, i = 0; j < N; j++, i += 4) {
      const r = px[i], g = px[i + 1], b = px[i + 2];
      const v = lumaCode(r, g, b), rv = redCode(r, g, b), sat = redSat(r, g, b);
      // A restart reads the black run as it stood before this frame: black on frames b..t-1 has
      // been on screen from clock_b to clock_t. NaN compares false.
      if (pending === 'black' && blackLongEnough(clock - blackSince[j])) {
        ext[0][j] = ref[0][j] = 0; ext[1][j] = ref[1][j] = 0; dir[0][j] = dir[1][j] = -1;
        redCounted[j] = 1; anySat[j] = 0;
        for (let k = 0; k < 4; k++) uvh[k][j] = k === 2 ? 32768 : 0;
        uvk[j] = UV_SBK | UV_FBK;
        lastRestart.reseeded++;
      } else if (pending !== null) {
        lastRestart.kept++;
        // A zero restart leaves the limiter's boxes unknown; the auditor's become unknown too, a
        // superset of the codes it kept, so both step the same state (design.md, section 13).
        if (pending === 'zero') { for (let k = 0; k < 4; k++) uvh[k][j] = 0; uvk[j] = 0; }
      }
      if (r !== 0 || g !== 0 || b !== 0) blackSince[j] = NaN;
      else if (Number.isNaN(blackSince[j])) blackSince[j] = clock;
      if (!live && pending !== 'zero') {
        ext[0][j] = ref[0][j] = v; ext[1][j] = ref[1][j] = rv; dir[0][j] = dir[1][j] = -1;
        redCounted[j] = 1; anySat[j] = sat ? 1 : 0;
        uvFirst(r, g, b, uv);
        setUv(j);
        prev[3 * j] = r; prev[3 * j + 1] = g; prev[3 * j + 2] = b;
        continue;
      }
      if (!live) {
        // A zero restart before the first frame is the seed: the limiter steps its first output from
        // the zero texel, tracked black (falling at 0, the red memory and the boxes unknown), so the
        // auditor takes that state and steps the frame from black (Codex design round 3, code
        // rounds 1 and 2). The boxes were made unknown above.
        ext[0][j] = ref[0][j] = 0; ext[1][j] = ref[1][j] = 0; dir[0][j] = dir[1][j] = -1;
        redCounted[j] = RED_UNKNOWN; anySat[j] = 0;
        prev[3 * j] = prev[3 * j + 1] = prev[3 * j + 2] = 0;
      }
      const fl = track(0, j, v);
      if (fl !== 0) { last[fl > 0 ? 0 : 1][j] = clock; firing[j] |= 1; firedNow[0] = true; }
      const fu = uvStep(uvh[0][j], uvh[1][j], uvh[2][j], uvh[3][j], uvk[j], r, g, b, prev[3 * j], prev[3 * j + 1],
        prev[3 * j + 2], uv);
      setUv(j);
      prev[3 * j] = r; prev[3 * j + 1] = g; prev[3 * j + 2] = b;
      const fr = track(1, j, rv);
      let count = 0;
      if (fr !== 0) {
        const unknown = redCounted[j] === RED_UNKNOWN;
        redCounted[j] = sat || anySat[j] ? 1 : 0;
        if (redCounted[j] || unknown) count = fr;
        anySat[j] = sat ? 1 : 0;
      } else {
        if (redCounted[j] !== 1 && sat) { count = dir[1][j]; redCounted[j] = 1; }
        if (sat) anySat[j] = 1;
      }
      if (fu !== 0) count = fu;
      if (count !== 0) { last[count > 0 ? 2 : 3][j] = clock; firing[j] |= 2; firedNow[1] = true; }
    }
    live = true;
    pending = null;
    // Every test reads the counts as they stood before this frame's charges, so a large area in one
    // field cannot hide another field's narrower or combined area (Codex round 15).
    netWeights();
    const now = [large([0]), large([1]), large([2]), large([3])];
    const channel = [channelArea(0), channelArea(1)];
    // The combined area, only on a frame where something changed: it is charged to every channel
    // with a fresh pixel in an over placement, so staggering red a frame behind luma charges both
    // (Codex round 14).
    const more = firedNow[0] || firedNow[1] ? combined() : [null, null];
    const both = [false, false];
    for (let d = 0; d < 4; d++) if (now[d] && !(d === 3 && now[2])) record(d);
    for (let c = 0; c < 2; c++) {
      both[c] = !now[2 * c] && !now[2 * c + 1] && Boolean(channel[c] || more[c]);
      if (both[c]) record(4 + c);
    }
    for (let d = 0; d < 4; d++) consume(now[d], [d]);
    // A combined charge consumes only the channels it was charged to, and only when it was recorded:
    // the others' pixels have not been counted (Codex rounds 16, 18).
    for (let c = 0; c < 2; c++) {
      if (both[c]) { consume(channel[c], [2 * c, 2 * c + 1]); consume(more[c], [2 * c, 2 * c + 1]); }
    }
    return now.map(Boolean);
  }

  /** Most large-area transitions of a channel ('luma' or 'red') in any `seconds` window. */
  function maxPerWindow(channel, seconds = 1) {
    const ks = channel === 'luma' ? [0, 1, 4] : [2, 3, 5];
    const all = ks.flatMap(k => times[k]).sort((a, b) => a - b);
    let best = 0;
    for (let i = 0, j = 0; i < all.length; i++) {
      while (all[i] - all[j] >= 1000 * seconds - 1e-6) j++;
      best = Math.max(best, i - j + 1);
    }
    return best;
  }

  /** A new viewing field on a live display: transitions from before it were judged in the old one. */
  function setGeometry(f) {
    shape(f);
    for (const l of last) l.fill(-Infinity);
  }

  /** The host restarted the limiter before the next frame, writing `seed` ('black' or 'zero'). */
  function restart(seed) {
    if (seed !== 'black' && seed !== 'zero') throw new Error(`audit: unknown restart seed ${seed}`);
    pending = seed;
    lastRestart = { seed, reseeded: 0, kept: 0 };
  }

  return {
    push, maxPerWindow, setGeometry, restart, transitions,
    get lastRestart() { return lastRestart; },
    get window() { return { fwPx, fhPx, limit }; },
  };
}
