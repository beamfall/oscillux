// SPDX-License-Identifier: AGPL-3.0-only
// Pass 1, rows: one fragment per sub-block column and frame row (64 x frame height). Over the
// row's pixels inside the sub-block column [floor(i W / 64), floor((i + 1) W / 64)), counts the
// pixels whose tracker this frame would fire in any direction or that fired in any direction within
// the coverage interval (the union), and ORs the directions firing now, so the reduce pass can
// finish the sub-block over few texels, and the directions with a recent stamp in bits 4..7: a
// channel that changed recently is part of the area, so it is charged with the frame (Codex round
// 14). Of the union it also counts, per channel, the pixels whose latest change rose and fell,
// firing now and recently apart (limiterLatest), so the reduce pass can net them: moving detail
// rises and falls in the same area at once and does not change its area luminance (CORE-3327).
// Rows inside a regular pattern are not netted: a pattern finer than a sub-block that reverses in
// place nets to nothing, and one moving a period a frame looks the same, so when the row's window,
// REGULAR_REACH sub-blocks either side across and down through its centre column, is regular
// (limiter-model.mjs, regularScan and regularPattern) its union is counted pixel by pixel, the
// floor. So is a row one boundary straddles, two larger areas changing apart across it, whose
// coarse pattern escapes that window (limiter-model.mjs, edgeOnly; CORE-3327 r4): across the row every
// pixel fires, or down the block at least two distinct taps agree per row without opposition.
// Direction changes once and continues past both ends. So is
// every pixel firing both directions of a channel now (an invalid texel), every pixel
// that reversed a channel within the coverage interval (limiterReverses: moving detail passes a
// pixel, a pixel that changes back is flashing itself) and every pixel whose red fires now in a
// direction no tracker sizes (CORE-3327 r3). Of the netted pixels firing now it also sums the
// signed sizes of their changes (limiterSizes), so the reduce pass can tell counts that net from
// light that does not.
// Inputs uFrame (RGBA8), uTrack (RGBA32UI, the tracker state after the previous frame), uHist (the
// previous output, RGBA8: the chromaticity step fires only on a changed colour); output
// oR (RGBA32UI) = (union | luma size sum << 8, directions firing now | recent directions << 4 |
// floor << 8 | red size sum << 16, luma counts, red counts), each count byte k of z and w the
// netted pixels with bit k of limiterLatest for that channel: now rose, now fell, recently rose,
// recently fell. A row of a sub-block column holds at most 8192 / 64 = 128 pixels, so a byte does
// not carry, and the size sums, two's complement, fit 24 bits (128 x 32767) and 16 bits
// (128 x 255).

const int REGULAR_SPACINGS = 3;
const int REGULAR_REACH = 2;

// Whether a pixel's change cannot be netted (limiter-model.mjs, ambiguous): it fires both directions
// of a channel now, reversed a channel (bit 9) or has an unsized red change (bit 10).
bool rowsAmbiguous(uint last) {
    return (last & 3u) == 3u || (last & 12u) == 12u || (last & 1536u) != 0u;
}

// Pixel q's latest directions (limiterLatest), bit 8 set for a union pixel, bit 9 when it reversed a
// channel (limiterReverses) and bit 10 when its red fires now in a direction no tracker sizes, 0
// outside the union; ORs its directions firing now and recent directions << 4 into bits. With
// sized, d is the signed luma and red sizes (limiterSizes) of a pixel firing now that can be
// netted, else 0.
uint rowsLast(ivec2 q, int unit, float deltaMs, bool sized, inout uint bits, out ivec2 d) {
    uvec4 t = LIM_U(uTrack, q);
    ivec3 c = limiterBytes(LIM_F(uFrame, q).rgb);
    ivec3 h = limiterBytes(LIM_F(uHist, q).rgb);
    uint now = limiterFires(t, c, h);
    uint recent = 0u;
    for (int k = 0; k < 4; k++) recent |= limiterRecent((t.w >> uint(4 * k)) & 15u, unit, deltaMs) ? 1u << uint(k) : 0u;
    bits |= now | recent << 4u;
    d = ivec2(0);
    if (now == 0u && recent == 0u) return 0u;
    uint last = 256u | limiterLatest(now, t.w, unit, deltaMs) | (limiterReverses(now, t.w, unit, deltaMs) ? 512u : 0u);
    if (sized && now != 0u && !rowsAmbiguous(last)) {
        ivec2 s = limiterSizes(t, c, h);
        if ((now & 3u) != 0u) d.x = (now & 1u) != 0u ? s.x : -s.x;
        if ((now & 12u) != 0u) {
            if (s.y < 0) last |= 1024u;
            else d.y = (now & 4u) != 0u ? s.y : -s.y;
        }
    }
    return last;
}

// One channel of regularScan: the run it is in, the previous run's direction, the last start of
// each direction's run (-1 none or cut by the window), the spacings' range and number.
struct ScanChannel {
    uint cur;
    uint prev;
    int up;
    int down;
    int lo;
    int hi;
    int n;
    bool bad;
    bool solid;
};

ScanChannel scanStart() {
    return ScanChannel(0u, 0u, -1, -1, 1 << 30, -1, 0, false, true);
}

void scanStep(inout ScanChannel s, uint last, uint c, int i, int a) {
    uint v = (last >> c) & 3u;
    if (v == 0u) v = (last >> (c + 4u)) & 3u;
    if (v == 3u) v = 0u;
    if (v == 0u || (i > a && v != s.cur)) s.solid = false;
    if (v != 0u && v != s.cur && !s.bad) {
        if (s.prev == v) s.bad = true;
        s.prev = v;
        int prior = v == 1u ? s.up : s.down;
        if (prior >= 0) {
            int d = i - prior;
            s.lo = min(s.lo, d);
            s.hi = max(s.hi, d);
            if (s.hi - s.lo > 1) s.bad = true;
            s.n += 1;
        }
        int start = i > a ? i : -1;
        if (v == 1u) s.up = start; else s.down = start;
    }
    s.cur = v;
}

uint scanResult(ScanChannel s, uint k) {
    return (!s.bad && s.n >= REGULAR_SPACINGS ? 1u << k : 0u) | (s.solid ? 4u << k : 0u);
}

// A channel's direction in a pixel's latest directions as regularScan reads it (limiter-model.mjs,
// edgeDir): now, else recent, 0 for none or both.
uint edgeDir(uint last, uint c) {
    uint v = (last >> c) & 3u;
    if (v == 0u) v = (last >> (c + 4u)) & 3u;
    return v == 3u ? 0u : v;
}

// One pixel of the edge floor for one channel (limiter-model.mjs, edgeOnly; CORE-3327 r4): the row's
// first direction, its latest, and the changes between directions, 2 once a pixel has none.
void edgeStep(inout uint first, inout uint prev, inout int turns, uint v) {
    if (v == 0u) turns = 2;
    else if (prev == 0u) first = v;
    else if (v != prev) turns = min(turns + 1, 2);
    prev = v;
}

// Match stripeDirection in limiter-model.mjs. The middle and right
// samples coincide in a two-pixel block and must not get two votes.
uint stripeDirection(uint a, uint b, uint d, int width) {
    if (width < 2) return 0u;
    if (width == 2) return a == d ? a : 0u;
    if ((a | b | d) == 3u) return 0u;
    return (a & b) | (b & d) | (a & d);
}

uvec2 stripeRow(int x0, int x1, int y, int unit, float deltaMs) {
    uint unused = 0u;
    ivec2 none;
    uint a = rowsLast(ivec2(x0, y), unit, deltaMs, false, unused, none);
    uint b = rowsLast(ivec2((x0 + x1) >> 1, y), unit, deltaMs, false, unused, none);
    uint d = rowsLast(ivec2(x1 - 1, y), unit, deltaMs, false, unused, none);
    int width = x1 - x0;
    return uvec2(stripeDirection(edgeDir(a, 0u), edgeDir(b, 0u), edgeDir(d, 0u), width),
                 stripeDirection(edgeDir(a, 2u), edgeDir(b, 2u), edgeDir(d, 2u), width));
}

bool rowsEdgeDown(int x0, int x1, int y0, int y1, int height, int unit, float deltaMs) {
    uint firstL = 0u, prevL = 0u, firstR = 0u, prevR = 0u;
    int turnsL = 0, turnsR = 0;
    for (int y = y0; y < y1; y++) {
        uvec2 edge = stripeRow(x0, x1, y, unit, deltaMs);
        edgeStep(firstL, prevL, turnsL, edge.x);
        edgeStep(firstR, prevR, turnsR, edge.y);
        if (turnsL == 2 && turnsR == 2) return false;
    }
    if (turnsL != 1 && turnsR != 1) return false;
    uvec2 before = y0 > 0 ? stripeRow(x0, x1, y0 - 1, unit, deltaMs) : uvec2(firstL, firstR);
    uvec2 after = y1 < height ? stripeRow(x0, x1, y1, unit, deltaMs) : uvec2(prevL, prevR);
    return (turnsL == 1 && before.x == firstL && after.x == prevL)
        || (turnsR == 1 && before.y == firstR && after.y == prevR);
}

// regularScan over positions a..b-1 of row `at` (across) or column `at` (down).
uint rowsScan(bool down, int at, int a, int b, int unit, float deltaMs) {
    ScanChannel l = scanStart();
    ScanChannel r = scanStart();
    uint unused = 0u;
    ivec2 none;
    for (int i = a; i < b; i++) {
        uint last = rowsLast(down ? ivec2(at, i) : ivec2(i, at), unit, deltaMs, false, unused, none);
        scanStep(l, last, 0u, i, a);
        scanStep(r, last, 2u, i, a);
        if (l.bad && r.bad && !l.solid && !r.solid) return 0u;
    }
    return scanResult(l, 0u) | scanResult(r, 1u);
}

void main() {
    ivec2 p = ivec2(gl_FragCoord.xy);
    ivec2 size = LIM_SIZE(uFrame);
    int x0 = p.x * size.x / BLOCKS_X;
    int x1 = (p.x + 1) * size.x / BLOCKS_X;
    int unit = int(lu.limiter1.x) >> 4;
    float deltaMs = lu.limiter1.y;
    uint count = 0u;
    uint ambiguous = 0u;
    uint bits = 0u;
    uint luma = 0u;
    uint red = 0u;
    ivec2 sizes = ivec2(0);
    uint firstL = 0u, prevL = 0u, firstR = 0u, prevR = 0u;
    int turnsL = 0, turnsR = 0;
    for (int x = x0; x < x1; x++) {
        ivec2 d;
        uint last = rowsLast(ivec2(x, p.y), unit, deltaMs, true, bits, d);
        edgeStep(firstL, prevL, turnsL, edgeDir(last, 0u));
        edgeStep(firstR, prevR, turnsR, edgeDir(last, 2u));
        if (last == 0u) continue;
        count += 1u;
        if (rowsAmbiguous(last)) {
            ambiguous += 1u;
            continue;
        }
        luma += (last & 1u) + (((last >> 1u) & 1u) << 8u) + (((last >> 4u) & 1u) << 16u) + (((last >> 5u) & 1u) << 24u);
        red += ((last >> 2u) & 1u) + (((last >> 3u) & 1u) << 8u) + (((last >> 6u) & 1u) << 16u) + (((last >> 7u) & 1u) << 24u);
        sizes += d;
    }
    uint floorCount = ambiguous;
    bool whole = false;
    if (count > ambiguous && (turnsL == 1 || turnsR == 1)) {
        uint unused = 0u;
        ivec2 none;
        uint before = x0 > 0 ? rowsLast(ivec2(x0 - 1, p.y), unit, deltaMs, false, unused, none) : 0u;
        uint after = x1 < size.x ? rowsLast(ivec2(x1, p.y), unit, deltaMs, false, unused, none) : 0u;
        whole = (turnsL == 1 && (x0 == 0 || edgeDir(before, 0u) == firstL) && (x1 >= size.x || edgeDir(after, 0u) == prevL))
            || (turnsR == 1 && (x0 == 0 || edgeDir(before, 2u) == firstR) && (x1 >= size.x || edgeDir(after, 2u) == prevR));
    }
    if (!whole && count > ambiguous) {
        int by = (BLOCKS_Y * (p.y + 1) - 1) / size.y;
        int y0 = by * size.y / BLOCKS_Y;
        int y1 = (by + 1) * size.y / BLOCKS_Y;
        whole = rowsEdgeDown(x0, x1, y0, y1, size.y, unit, deltaMs);
    }
    if (whole) {
        floorCount = count;
        luma = 0u;
        red = 0u;
        sizes = ivec2(0);
    } else if (count > ambiguous) {
        int reachX = REGULAR_REACH * (x1 - x0);
        uint across = rowsScan(false, p.y, max(0, x0 - reachX), min(size.x, x1 + reachX), unit, deltaMs);
        if (across != 0u) {
            int reachY = REGULAR_REACH * (size.y / BLOCKS_Y);
            uint down = rowsScan(true, (x0 + x1) >> 1, max(0, p.y - reachY), min(size.y, p.y + reachY + 1), unit, deltaMs);
            if ((((across & (down | down >> 2u)) | (down & across >> 2u)) & 3u) != 0u) {
                floorCount = count;
                luma = 0u;
                red = 0u;
                sizes = ivec2(0);
            }
        }
    }
    oR = uvec4(count | uint(sizes.x) << 8u, bits | floorCount << 8u | uint(sizes.y) << 16u, luma, red);
}
