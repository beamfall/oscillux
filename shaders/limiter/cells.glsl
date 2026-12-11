// SPDX-License-Identifier: AGPL-3.0-only
// Pass 3, cells: one fragment per cell (16 x 9). Sums the counts of the cell's 16 sub-blocks and
// notes which directions any of them requests, and sums each direction's pixels firing now (the
// reduce pass's z and w) and keeps the largest of the four: a window of whole cells is over when
// the sum of either over its cells is, which counts a direction at least as much as its own sum.
// With a sub-block window (lu.limiter1.zw, columns x rows of sub-blocks), it also flags which of
// the window origins at its 4 x 4 sub-blocks hold more than limit pixels by count or in one
// direction (bit 4 j + i for the origin i sub-blocks right of and j below the cell's first), so the
// windows pass can place every window that is over; an origin whose window would leave the grid
// flags nothing. Each column's sums for the 4 origin rows are streamed into the 16 origins' sums,
// one measure at a time, so a fragment reads at most 5 x (cols + 3) x (rows + 3) sub-blocks.
// Input uS (RGBA32UI); output oC (RGBA32UI) = (count, requests, over origins, largest direction).
// A window holds under 2^27 pixels.

// Measure q of sub-block texel s: 0 its count, 1..4 its pixels firing now luma up, luma down, red
// up, red down.
uint cellsMeasure(uvec4 s, int q) {
    if (q == 0) return s.x;
    uint v = q < 3 ? s.z : s.w;
    return (q & 1) != 0 ? v & 65535u : v >> 16u;
}

void main() {
    ivec2 cell = ivec2(gl_FragCoord.xy);
    ivec2 b0 = cell * SUB;
    uint count = 0u;
    uint asks = 0u;
    uvec4 dirs = uvec4(0u);
    for (int j = 0; j < SUB; j++) {
        for (int i = 0; i < SUB; i++) {
            uvec4 s = LIM_U(uS, b0 + ivec2(i, j));
            count += s.x;
            asks |= s.y;
            dirs += uvec4(s.z & 65535u, s.z >> 16u, s.w & 65535u, s.w >> 16u);
        }
    }
    int bc = int(lu.limiter1.z);
    int br = int(lu.limiter1.w);
    uint over = 0u;
    if (bc > 0 && br > 0) {
        uint limit = uint(lu.limiter0.z);
        int x1 = min(b0.x + SUB - 1 + bc, BLOCKS_X);
        int y1 = min(b0.y + SUB - 1 + br, BLOCKS_Y);
        for (int q = 0; q < 5; q++) {
            uint win[16];
            for (int k = 0; k < 16; k++) win[k] = 0u;
            for (int x = b0.x; x < x1; x++) {
                uint col0 = 0u, col1 = 0u, col2 = 0u, col3 = 0u;
                for (int y = b0.y; y < y1; y++) {
                    uint v = cellsMeasure(LIM_U(uS, ivec2(x, y)), q);
                    int d = y - b0.y;
                    if (d < br) col0 += v;
                    if (d >= 1 && d < 1 + br) col1 += v;
                    if (d >= 2 && d < 2 + br) col2 += v;
                    if (d >= 3 && d < 3 + br) col3 += v;
                }
                for (int i = 0; i < SUB; i++) {
                    int e = x - b0.x - i;
                    if (e >= 0 && e < bc) {
                        win[i] += col0;
                        win[4 + i] += col1;
                        win[8 + i] += col2;
                        win[12 + i] += col3;
                    }
                }
            }
            for (int j = 0; j < SUB; j++) {
                for (int i = 0; i < SUB; i++) {
                    if (b0.x + i + bc <= BLOCKS_X && b0.y + j + br <= BLOCKS_Y && win[4 * j + i] > limit) over |= 1u << uint(4 * j + i);
                }
            }
        }
    }
    oC = uvec4(count, asks & 255u, over, max(max(dirs.x, dirs.y), max(dirs.z, dirs.w)));
}
