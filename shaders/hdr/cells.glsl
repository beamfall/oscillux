// SPDX-License-Identifier: AGPL-3.0-only
// Bounds how fast the highlight may brighten. Target: 32 by 18, one texel per part of the screen.
//   r  the mean highlight luminance the part may show this frame
//   g  the mean it asked for
//   b  the scale compose applies, r / g
//   a  1 (0 means no history: a cleared target)
// The parts are bilinear tents centred on the cells. Their weights sum to 1 at every pixel, so
// the light on screen is exactly the sum of what the parts allow.
// A flash needs a rise and a fall. Falls are free and rises are limited, so a part cannot make
// more than two pairs of changes of 0.1 SDR white in a second.

const float HDR_RISE = 0.2;       // SDR white per second
const float HDR_FRAME_CAP = 0.1;  // mean highlight over the frame, SDR white

void main() {
    ivec2 cell = ivec2(gl_FragCoord.xy);
    // A part reaches the next centre each way: 2 * HDR_BLOCKS blocks per axis.
    float sum = 0.0;
    for (int j = 0; j < 2 * HDR_BLOCKS; j++) {
        for (int i = 0; i < 2 * HDR_BLOCKS; i++) {
            ivec2 block = cell * HDR_BLOCKS - HDR_BLOCKS / 2 + ivec2(i, j);
            if (any(lessThan(block, ivec2(0))) || any(greaterThanEqual(block, HDR_GRID * HDR_BLOCKS))) continue;
            vec2 g = (vec2(block) + 0.5) / float(HDR_BLOCKS) - 0.5 - vec2(cell);
            // The weight at the block's centre and its slope across the block. Past the outermost
            // centres the edge part takes the whole weight.
            vec2 near = clamp(g, -vec2(cell), vec2(HDR_GRID - 1 - cell));
            vec2 w = 1.0 - abs(near), k = -sign(g) * vec2(equal(near, g)) / float(HDR_BLOCKS);
            vec4 d = HDR_FETCH(uDemand, block);
            sum += dot(d, vec4(w.x * w.y, k.x * w.y, w.x * k.y, k.x * k.y));
        }
    }
    float want = max(sum / float(HDR_BLOCKS * HDR_BLOCKS), 0.0);

    // The frame cap uses last frame's demand, so it needs no pass of its own.
    float total = 0.0;
    for (int y = 0; y < HDR_GRID.y; y++) {
        for (int x = 0; x < HDR_GRID.x; x++) total += HDR_FETCH(uCells, ivec2(x, y)).g;
    }
    float mean = total / float(HDR_GRID.x * HDR_GRID.y);
    float share = mean > HDR_FRAME_CAP ? HDR_FRAME_CAP / mean : 1.0;

    vec4 last = HDR_FETCH(uCells, cell);
    float held = last.a > 0.5 ? last.r : 0.0;
    float allowed = min(want * share, held + HDR_RISE * clamp(hu.hdr0.y, 0.0, 0.1));
    oColor = vec4(allowed, want, want > 1e-6 ? allowed / want : 0.0, 1.0);
}
