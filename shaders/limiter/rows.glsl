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
// floor. So is every pixel firing both directions of a channel now (an invalid texel).
// Inputs uFrame (RGBA8), uTrack (RGBA32UI, the tracker state after the previous frame), uHist (the
// previous output, RGBA8: the chromaticity step fires only on a changed colour); output
// oR (RGBA32UI) = (union, directions firing now | recent directions << 4 | floor << 8, luma counts,
// red counts), each count byte k of z and w the netted pixels with bit k of limiterLatest for that
// channel: now rose, now fell, recently rose, recently fell. A row of a sub-block column holds at
// most 8192 / 64 = 128 pixels, so a byte does not carry.

const int REGULAR_SPACINGS = 3;
const int REGULAR_REACH = 2;

// Pixel q's latest directions (limiterLatest), bit 8 set for a union pixel, 0 outside the union;
// ORs its directions firing now and recent directions << 4 into bits.
uint rowsLast(ivec2 q, int unit, float deltaMs, inout uint bits) {
    uvec4 t = LIM_U(uTrack, q);
    uint now = limiterFires(t, limiterBytes(LIM_F(uFrame, q).rgb), limiterBytes(LIM_F(uHist, q).rgb));
    uint recent = 0u;
    for (int d = 0; d < 4; d++) recent |= limiterRecent((t.w >> uint(4 * d)) & 15u, unit, deltaMs) ? 1u << uint(d) : 0u;
    bits |= now | recent << 4u;
    return now != 0u || recent != 0u ? 256u | limiterLatest(now, t.w, unit, deltaMs) : 0u;
}

bool rowsAmbiguous(uint last) {
    return (last & 3u) == 3u || (last & 12u) == 12u;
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

// regularScan over positions a..b-1 of row `at` (across) or column `at` (down).
uint rowsScan(bool down, int at, int a, int b, int unit, float deltaMs) {
    ScanChannel l = scanStart();
    ScanChannel r = scanStart();
    uint unused = 0u;
    for (int i = a; i < b; i++) {
        uint last = rowsLast(down ? ivec2(at, i) : ivec2(i, at), unit, deltaMs, unused);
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
    for (int x = x0; x < x1; x++) {
        uint last = rowsLast(ivec2(x, p.y), unit, deltaMs, bits);
        if (last == 0u) continue;
        count += 1u;
        if (rowsAmbiguous(last)) {
            ambiguous += 1u;
            continue;
        }
        luma += (last & 1u) + (((last >> 1u) & 1u) << 8u) + (((last >> 4u) & 1u) << 16u) + (((last >> 5u) & 1u) << 24u);
        red += ((last >> 2u) & 1u) + (((last >> 3u) & 1u) << 8u) + (((last >> 6u) & 1u) << 16u) + (((last >> 7u) & 1u) << 24u);
    }
    uint floorCount = ambiguous;
    if (count > ambiguous) {
        int reachX = REGULAR_REACH * (x1 - x0);
        uint across = rowsScan(false, p.y, max(0, x0 - reachX), min(size.x, x1 + reachX), unit, deltaMs);
        if (across != 0u) {
            int reachY = REGULAR_REACH * (size.y / BLOCKS_Y);
            uint down = rowsScan(true, (x0 + x1) >> 1, max(0, p.y - reachY), min(size.y, p.y + reachY + 1), unit, deltaMs);
            if ((((across & (down | down >> 2u)) | (down & across >> 2u)) & 3u) != 0u) {
                floorCount = count;
                luma = 0u;
                red = 0u;
            }
        }
    }
    oR = uvec4(count, bits | floorCount << 8u, luma, red);
}
