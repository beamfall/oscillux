// SPDX-License-Identifier: AGPL-3.0-only
// Pass 6, output: one fragment per pixel. A pixel is held when its trackers would fire on the
// input in a direction the grant did not admit and its sub-block lies inside a window over the
// area limit (a 0 bit in the windows pass's mask); every other pixel shows the input exactly. A window that
// is not over lets through at most the limit, so motion away from the over windows is never held
// (CORE-3281). A held pixel shows the input dimmed (limiterDim, common.glsl): its luma moved into
// the band its tracker does not fire in, so the held region shows the current frame at reduced
// contrast and its trackers fire only what the input fires and the grant admitted. (v0.2.9 showed
// the previous output on a held pixel, which froze moving content in place pixel by pixel:
// limiter-dim-hold. Until v0.2.9 the pixels around a hold blended toward the previous output; a
// blended change appeared after the token it spent had refilled: CORE-2543, CORE-2541.) The
// pixel's trackers then step on the output, so they hold the pixel auditor's state, and stamps
// outside the coverage interval clear. Inputs uFrame (RGBA8), uHist (the previous output, RGBA8),
// uTrack (the tracker state after the previous frame), uG (this frame's grant), uW (the windows
// pass's masks of released sub-blocks); outputs oColor (RGBA8, alpha 1), next frame's uHist, and oTrack
// (RGBA32UI, every texel with the marker, z bit 31), next frame's uTrack. A texel no pass wrote at
// 32 bits steps as the zero texel; the red direction is the chromaticity step's when it fires, else
// the 320 rule's.

void main() {
    ivec2 p = ivec2(gl_FragCoord.xy);
    uint grant = LIM_U(uG, ivec2(0)).x;
    uvec4 t = LIM_U(uTrack, p);
    vec3 color = LIM_F(uFrame, p).rgb;
    ivec3 c = limiterBytes(color);
    ivec3 h = limiterBytes(LIM_F(uHist, p).rgb);
    uint now = limiterFires(t, c, h);
    ivec2 size = LIM_SIZE(uFrame);
    ivec2 b = (ivec2(BLOCKS_X, BLOCKS_Y) * (p + 1) - 1) / size;
    uint inOver = (~LIM_U(uW, b / SUB).x >> uint(4 * (b.y % SUB) + b.x % SUB)) & 1u;
    if ((now & ~grant & 15u) != 0u && inOver != 0u) {
        c = limiterDim(t, now & grant, c, h);
        color = vec3(c) / 255.0;
    }
    oColor = vec4(color, 1.0);
    int v = limiterLuma(c);
    int rv = limiterRed(c);
    bool sat = limiterSat(c);
    uvec4 hv;
    uint kb;
    if (limiterUntracked(t)) {
        // The first value: both boxes known, holding it where it is saturated or far.
        limiterUvStep(uvec4(0u, 0u, UV_SBK | UV_FBK, 0u), c, c, hv, kb);
        oTrack = uvec4(uint(v) | (sat ? RED_MEM_HI : 0u), sat ? 0u : RED_MEM_LO, uint(rv) | kb, 0u) | (hv << 16u);
        return;
    }
    if (!limiterValid(t)) t = uvec4(0u);
    int fu = limiterUvStep(t, c, h, hv, kb);
    ivec4 fl = limiterLumaStep(t, v);
    ivec4 fr = limiterRedStep(t, rv, sat);
    int red = fu != 0 ? fu : fr.y;
    uint fired = (fl.w > 0 ? 1u : 0u) | (fl.w < 0 ? 2u : 0u) | (red > 0 ? 4u : 0u) | (red < 0 ? 8u : 0u);
    int unit = int(lu.limiter1.x) >> 4;
    float deltaMs = lu.limiter1.y;
    uint stamps = 0u;
    for (int d = 0; d < 4; d++) {
        uint s = (t.w >> uint(4 * d)) & 15u;
        bool kept = s > 0u && deltaMs <= COVERAGE_MS && (unit - (int(s) - 1) + 15) % 15 < FLASH_UNITS;
        uint keep = ((fired >> uint(d)) & 1u) != 0u ? uint(unit + 1) : kept ? s : 0u;
        stamps |= keep << uint(4 * d);
    }
    // Flashing (limiterFlashing) after this change; with none, while a stamp is kept.
    bool flash = fired != 0u ? limiterFlashing(fired, t.w, (t.y & FLASH) != 0u, unit, deltaMs) : (t.y & FLASH) != 0u && stamps != 0u;
    oTrack = uvec4(uint(fl.x) | (fr.z != 0 ? RED_MEM_HI : 0u), uint(fl.y) | (fl.z != 0 ? LUMA_UP : 0u) | (flash ? FLASH : 0u) | (fr.w != 0 ? RED_MEM_LO : 0u),
        uint(fr.x) | kb, stamps) | (hv << 16u);
}
