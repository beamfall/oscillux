// SPDX-License-Identifier: AGPL-3.0-only
// Pass 2, reduce: one fragment per sub-block (64 x 36). Sums the rows pass's counts over the
// sub-block's rows [floor(j H / 36), floor((j + 1) H / 36)) and ORs its directions firing now:
// the sub-block requests each direction one of its pixels fires in. Its count is the net change of
// its area luminance and red, |rose - fell| summed over the channels and over pixels firing now and
// recently apart, plus its floor (rows inside a regular pattern and ambiguous pixels, counted pixel
// by pixel), at most the union of its changing pixels (CORE-3327). The net holds only while the
// netted pixels firing now change the light no more than their net count can: the signed sum of
// their sizes under a step past |rose - fell| times full scale, per channel (limiter-model.mjs,
// lightNets); a few large rises against many small falls net in count, not in light, and the
// sub-block counts its whole union. Its pixels firing now in each direction, the netted ones and
// all of its floor, go to the cells pass apart: however they net, those firing the same way at
// once flash together, and the windows sum them (CORE-3327 r3). Input uRows (RGBA32UI, 64 x frame
// height, the rows pass's counts); output oS (RGBA32UI) = (count, directions, luma up | luma down
// << 16, red up | red down << 16). A sub-block holds at most 128 x 228 pixels, under 2^16.

// A two's complement field of `bits` bits.
int reduceSigned(uint v, int bits) {
    int s = int(v);
    return s >= 1 << (bits - 1) ? s - (1 << bits) : s;
}

void main() {
    ivec2 b = ivec2(gl_FragCoord.xy);
    int height = LIM_USIZE(uRows).y;
    int y0 = b.y * height / BLOCKS_Y;
    int y1 = (b.y + 1) * height / BLOCKS_Y;
    uint count = 0u;
    uint bits = 0u;
    uint floorCount = 0u;
    int dl = 0;
    int dr = 0;
    uvec4 luma = uvec4(0u);
    uvec4 red = uvec4(0u);
    for (int y = y0; y < y1; y++) {
        uvec4 r = LIM_U(uRows, ivec2(b.x, y));
        count += r.x & 255u;
        dl += reduceSigned(r.x >> 8u, 24);
        bits |= r.y & 255u;
        floorCount += (r.y >> 8u) & 255u;
        dr += reduceSigned(r.y >> 16u, 16);
        luma += (uvec4(r.z) >> uvec4(0u, 8u, 16u, 24u)) & 255u;
        red += (uvec4(r.w) >> uvec4(0u, 8u, 16u, 24u)) & 255u;
    }
    ivec4 l = ivec4(luma);
    ivec4 c = ivec4(red);
    uint area = count;
    if (abs(dl) < abs(l.x - l.y) * LUMA_MAX + LUMA_STEP && abs(dr) < abs(c.x - c.y) * RED_MAX + RED_STEP) {
        int net = int(floorCount) + abs(l.x - l.y) + abs(l.z - l.w) + abs(c.x - c.y) + abs(c.z - c.w);
        area = min(count, uint(net));
    }
    oS = uvec4(area, bits, (floorCount + luma.x) | (floorCount + luma.y) << 16u, (floorCount + red.x) | (floorCount + red.y) << 16u);
}
