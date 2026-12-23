<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# HDR output

Three passes that run after the flash limiter on a display brighter than SDR white. The picture stays
the limiter's output. These passes only add light where the scene was above SDR white before the
tone map: flames, sparks, lamps.

## Pass order

1. **Present** with the `OSCILLUX_PRESENT_HDR` option (`{ hdr: true }` in `tools/shader/present.mjs`)
   writes the highlight's luminance to colour 2, an R16F target.
2. **Limiter**, unchanged. Its output is `uShown`; a host without the limiter uses the present
   pass's colour.
3. **demand** draws a 384 by 216 RGBA16F target: the light each block of pixels would add. Every
   pixel counts, so the bounds hold for light one pixel wide at any size.
4. **cells** draws a 32 by 18 RGBA16F target. The host keeps two and swaps them; `uCells` is the
   last frame's. Clear both to 0 at the start and after a resize.
5. **compose** draws the output in float, at the size of the present pass's targets; `uCells` is the
   target `cells` just drew.

## Bindings

| Pass | Uniform block | Textures | Sampler |
|---|---|---|---|
| demand | `HdrBlock` (16 bytes), binding 0 | `uShown` 0, `uPresent` 1, `uHighlight` 2 | linear, clamped, 0 |
| cells | the same | `uDemand` 0, `uCells` 1 | the same |
| compose | the same | `uShown` 0, `uPresent` 1, `uHighlight` 2, `uCells` 3 | the same |

`HdrBlock` is `(headroom, seconds since the last frame, encoding, 0)`, packed by `hdrBlock` in
`tools/shader/present-post.mjs`. Headroom is the display's brightest value with SDR white at 1, up
to 16, and must equal the present pass's `post1.z`. Encoding 0 is extended linear sRGB and 1
extended sRGB. The legs are GLSL ES 3.00 and MSL (`tools/shader/hdr.mjs`); there is no HLSL leg yet.

## Bounds

| Bound | Value |
|---|---|
| Brightest channel | the headroom |
| Rise of the mean highlight in one part of the screen | 0.2 SDR white per second; falls are free |
| Mean highlight over the frame | settles at 0.1 SDR white |
| Overlay regions, and pixels a host layer covers or changes | no highlight |
| Red share `R / (R + G + B)` | fades from 0.7, none from 0.8 |
| Headroom 1 or less, reduced motion | no highlight |

Where the limiter dims a pixel, the highlight dims by at least as much. Parts are bilinear and overlap, and
their weights sum to 1 at every pixel.

The limiter judges its own SDR output, not the sum of that and the highlight. The bounds above keep
the highlight's own change below a flash in each part, which covers about 1/144 of the screen.
Light that moves around inside one part is not limited.

`make hdr-check` compares the passes with the model in `tools/shader/hdr-model.mjs`.
