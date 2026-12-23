<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Present pass and bloom

`present.glsl` is the shared present pass (CORE-0108) and `bloom.glsl` its bloom chain. The
header of `present.glsl` is the reference for every step; this page gives the pass order, the
bindings and the legs.

## Pass order

Each frame, after the visual has drawn its scene in linear light:

1. **Switch blend** (`shaders/switch/`), only while a visual switch runs; its result is `uA`.
2. **Bloom**: `prefilter` into L0, `down` L0 -> L4 (5 levels, each half the size), then `up`
   L4 -> L0 with additive blending. Skipped when `post0.x` (bloom strength) is 0.
3. **Present**, one draw: switch dissolve, blur regions, bloom add, grade (saturation,
   vibrance), hue-preserving tone map on luminance, desaturate regions, damping against the
   previous presented frame, film grain, text contrast bound, exact sRGB encode, then dither
   (TPDF) or text-region rounding onto the output grid.
4. **Limiter** (`shaders/limiter/`): six passes on the RGBA8 sRGB output, measured linearized.
   It is last, so grain and dither are inside what it measures.
5. **HDR** (`shaders/hdr/`), only on a host with an HDR display: three passes that add the present
   pass's highlight (its `OSCILLUX_PRESENT_HDR` option, colour 2) to the limiter's output.

## Bindings

| Pass | Uniform block | Textures | Sampler |
|---|---|---|---|
| present | `PresentBlock`, binding 0 | `uA` 0, `uB` 1, `uH` 2, `uBloom` 4 (3 is the optional host layer) | `uSamp` |
| bloom | `BloomBlock` (32 bytes), binding 0 | `uSrc` | `uSamp` |

HLSL registers equal the GLSL 450 bindings: block N is `bN`, texture N `tN`, sampler N `sN`
(`host-hlsl.mjs` checks this).

## Legs

`tools/shader/host-hlsl.mjs` lists every host pass. Each has GLSL ES 3.00 (WebGL2 and GLES 3),
GLSL 450, MSL and HLSL SM 5.0 legs; `make shader-verify` validates all four and compares the
HLSL text with `conformance/hlsl/`. `node tools/shader/bundle-legs.mjs msl|glsl300|hlsl` writes
the leg bundles. Regenerate HLSL goldens with `node tools/shader/host-hlsl.mjs --write`.
