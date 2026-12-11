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
// Inputs uFrame (RGBA8), uTrack (RGBA32UI, the tracker state after the previous frame), uHist (the
// previous output, RGBA8: the chromaticity step fires only on a changed colour); output
// oR (RGBA32UI) = (union, directions firing now | recent directions << 4, luma counts, red counts),
// each count byte k of z and w the pixels with bit k of limiterLatest for that channel: now rose,
// now fell, recently rose, recently fell. A row of a sub-block column holds at most 8192 / 64 = 128
// pixels, so a byte does not carry.

void main() {
    ivec2 p = ivec2(gl_FragCoord.xy);
    int width = LIM_SIZE(uFrame).x;
    int x0 = p.x * width / BLOCKS_X;
    int x1 = (p.x + 1) * width / BLOCKS_X;
    int unit = int(lu.limiter1.x) >> 4;
    float deltaMs = lu.limiter1.y;
    uint count = 0u;
    uint bits = 0u;
    uint luma = 0u;
    uint red = 0u;
    for (int x = x0; x < x1; x++) {
        ivec2 q = ivec2(x, p.y);
        uvec4 t = LIM_U(uTrack, q);
        uint now = limiterFires(t, limiterBytes(LIM_F(uFrame, q).rgb), limiterBytes(LIM_F(uHist, q).rgb));
        bits |= now;
        uint recent = 0u;
        for (int d = 0; d < 4; d++) recent |= limiterRecent((t.w >> uint(4 * d)) & 15u, unit, deltaMs) ? 1u << uint(d) : 0u;
        bits |= recent << 4u;
        if (now != 0u || recent != 0u) {
            count += 1u;
            uint last = limiterLatest(now, t.w, unit, deltaMs);
            luma += (last & 1u) + (((last >> 1u) & 1u) << 8u) + (((last >> 4u) & 1u) << 16u) + (((last >> 5u) & 1u) << 24u);
            red += ((last >> 2u) & 1u) + (((last >> 3u) & 1u) << 8u) + (((last >> 6u) & 1u) << 16u) + (((last >> 7u) & 1u) << 24u);
        }
    }
    oR = uvec4(count, bits, luma, red);
}
