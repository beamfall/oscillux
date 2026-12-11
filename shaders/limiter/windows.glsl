// SPDX-License-Identifier: AGPL-3.0-only
// Pass 4, windows: one fragment per cell (16 x 9). Marks which of the cell's 4 x 4 sub-blocks lie
// inside no window over the area limit (bit 4 j + i for the sub-block i right of and j below the
// cell's first): the output pass holds a pixel only in the others (CORE-3281), and the grant pass
// asks the grant when any cell has one. The mask marks the released sub-blocks so that a
// zero-filled R32UI texture a host binds in its place holds frame-wide as before CORE-3281 (an
// unbound uW is not that: left at unit 0 it collides with uFrame and the draw is rejected). With a
// sub-block window (lu.limiter1.zw, bcols x brows sub-blocks) it places each over origin the cells
// pass flagged whose window reaches this cell, from the cells whose origins lie up to a window left
// of and above it: at most (bcols + 6) / 4 x (brows + 6) / 4 cells. Otherwise it sums the cells pass's counts over the cols x rows cells from each origin
// whose window holds this cell, and its cells' largest direction firing now, and marks the whole
// cell when one sum is over the area limit (more than limit pixels); an origin whose window would
// leave the grid counts nothing. Input uC; output
// oW = (sub-blocks inside no over window, 0, 0, 0). The limit is an integer below 2^24, exact in a
// float; a window holds under 2^27 pixels.

void main() {
    ivec2 cell = ivec2(gl_FragCoord.xy);
    ivec2 b0 = cell * SUB;
    uint mask = 0u;
    int bc = int(lu.limiter1.z);
    int br = int(lu.limiter1.w);
    if (bc > 0 && br > 0) {
        // An origin's window reaches this cell when the origin is at most bc - 1 sub-blocks left of
        // its last column and br - 1 above its last row.
        ivec2 o0 = max(b0 - ivec2(bc, br) + 1, ivec2(0)) / SUB;
        // A full mask cannot grow, so the search stops there.
        for (int oy = o0.y; oy <= cell.y && mask != 65535u; oy++) {
            for (int ox = o0.x; ox <= cell.x && mask != 65535u; ox++) {
                uint over = LIM_U(uC, ivec2(ox, oy)).z;
                if (over == 0u) continue;
                for (int k = 0; k < 16; k++) {
                    if (((over >> uint(k)) & 1u) == 0u) continue;
                    // The window from origin (x, y) covers sub-blocks [x, x + bc) x [y, y + br),
                    // here the cell's columns xa..xb and rows ya..yb.
                    ivec2 org = ivec2(ox, oy) * SUB + ivec2(k % SUB, k / SUB);
                    ivec2 lo = max(org, b0) - b0;
                    ivec2 hi = min(org + ivec2(bc, br), b0 + SUB) - b0;
                    if (lo.x >= hi.x || lo.y >= hi.y) continue;
                    uint row = ((1u << uint(hi.x)) - 1u) & ~((1u << uint(lo.x)) - 1u);
                    for (int j = lo.y; j < hi.y; j++) mask |= row << uint(4 * j);
                }
            }
        }
    } else {
        int cols = int(lu.limiter0.x);
        int rows = int(lu.limiter0.y);
        uint limit = uint(lu.limiter0.z);
        for (int oy = max(cell.y - rows + 1, 0); oy <= cell.y && mask == 0u; oy++) {
            for (int ox = max(cell.x - cols + 1, 0); ox <= cell.x && mask == 0u; ox++) {
                if (ox + cols > GRID_X || oy + rows > GRID_Y) continue;
                uint sum = 0u;
                uint dirs = 0u;
                for (int y = oy; y < oy + rows; y++) {
                    for (int x = ox; x < ox + cols; x++) {
                        uvec4 c = LIM_U(uC, ivec2(x, y));
                        sum += c.x;
                        dirs += c.w;
                    }
                }
                if (sum > limit || dirs > limit) mask = 65535u;
            }
        }
    }
    oW = uvec4(~mask & 65535u, 0u, 0u, 0u);
}
