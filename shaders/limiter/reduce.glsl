// SPDX-License-Identifier: AGPL-3.0-only
// Pass 2, reduce: one fragment per sub-block (64 x 36). Sums the rows pass's counts over the
// sub-block's rows [floor(j H / 36), floor((j + 1) H / 36)) and ORs its directions firing now:
// the sub-block requests each direction one of its pixels fires in. Its count is the net change of
// its area luminance and red, |rose - fell| summed over the channels and over pixels firing now and
// recently apart, plus its floor (rows inside a regular pattern and ambiguous pixels, counted pixel
// by pixel), at most the union of its changing pixels (CORE-3327). Input uRows (RGBA32UI, 64 x
// frame height, the rows pass's counts); output oS (RGBA32UI) = (count, directions, 0, 0).

void main() {
    ivec2 b = ivec2(gl_FragCoord.xy);
    int height = LIM_USIZE(uRows).y;
    int y0 = b.y * height / BLOCKS_Y;
    int y1 = (b.y + 1) * height / BLOCKS_Y;
    uint count = 0u;
    uint bits = 0u;
    uint floorCount = 0u;
    uvec4 luma = uvec4(0u);
    uvec4 red = uvec4(0u);
    for (int y = y0; y < y1; y++) {
        uvec4 r = LIM_U(uRows, ivec2(b.x, y));
        count += r.x;
        bits |= r.y & 255u;
        floorCount += r.y >> 8u;
        luma += (uvec4(r.z) >> uvec4(0u, 8u, 16u, 24u)) & 255u;
        red += (uvec4(r.w) >> uvec4(0u, 8u, 16u, 24u)) & 255u;
    }
    ivec4 l = ivec4(luma);
    ivec4 c = ivec4(red);
    int net = int(floorCount) + abs(l.x - l.y) + abs(l.z - l.w) + abs(c.x - c.y) + abs(c.z - c.w);
    oS = uvec4(min(count, uint(net)), bits, 0u, 0u);
}
