// SPDX-License-Identifier: AGPL-3.0-only
// Adds up the light compose would put on screen, before any bound. Target: HDR_GRID * HDR_BLOCKS.
// Every pixel counts once, in the block its centre is in: a line one pixel wide at 4K is as much
// light as it draws, which no fixed set of samples would find.
//   r    the block's light, over the pixels of an average block
//   gba  the same weighted by the pixel's x, y and x * y from the block's centre, in blocks. A part's
//        weight is linear in each across a block, so cells.glsl recovers it for every pixel.

void main() {
    ivec2 block = ivec2(gl_FragCoord.xy), size = HDR_SIZE(uHighlight), n = HDR_GRID * HDR_BLOCKS;
    // Pixel p is in the block when block <= (p + 0.5) * n / size < block + 1.
    ivec2 lo = (2 * block * size + n - 1) / (2 * n), hi = (2 * (block + 1) * size + n - 1) / (2 * n);
    vec4 sum = vec4(0.0);
    for (int y = lo.y; y < hi.y; y++) {
        for (int x = lo.x; x < hi.x; x++) {
            ivec2 px = ivec2(x, y);
            float e = HDR_FETCH(uHighlight, px).r;
            if (e <= 0.0) continue;
            vec3 s = hdrDecode(HDR_FETCH(uShown, px).rgb), p = hdrDecode(HDR_FETCH(uPresent, px).rgb);
            vec2 at = (vec2(px) + 0.5) * vec2(n) / vec2(size) - vec2(block) - 0.5;
            sum += hdrLuma(hdrHighlight(s, p, e, hu.hdr0.x)) * vec4(1.0, at, at.x * at.y);
        }
    }
    oColor = sum * (float(n.x) / float(size.x)) * (float(n.y) / float(size.y));
}
