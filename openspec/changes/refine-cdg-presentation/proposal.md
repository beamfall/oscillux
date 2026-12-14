<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Refine CD+G presentation and live lyric compositing

## Why

The CD+G presenter (`crates/oscillux-core/src/cdg/present.rs`) and the GPU lyric composite shader
(`shaders/cdg/cdg-composite.glsl`) still exhibit visible rough edges and presentation artifacts:

1. In `present.rs`, `EDGE_THRESHOLD = 171` pinches off and severs 1-pixel diagonal strokes (such as
   `X`, `K`, `V`, `N` in standard 5x7 CD+G fonts), dims lone pixels to ~63% opacity, and erodes
   higher-rank fills relative to lower-rank outlines.
2. Standard 1-step Scale2x (EPX) leaves 2x2-block curved strokes (common in 12x24 / doubled karaoke
   fonts) as octagonal stair-steps.
3. The shadow mask is computed at 1x (`288x192`), box-blurred twice, and offset a full CD+G pixel,
   making diagonal shadows blocky and dark outlines heavy; the 1-tile edge feather (`6` x `12` CD+G
   pixels) dims outer-row lyrics and title cards.
4. Black/neutral CD+G backgrounds produce a dull grey backdrop (`#060606` to `#2D2D2D`) whose bright
   grey glow also triggers contrast wash-out on saturated reds. `Define Transparent Colour`
   (`state.transparent`) is ignored by `backdrop_indices`.
5. `shaders/cdg/cdg-composite.glsl` upscales the `288x192` window with nearest-neighbour sampling,
   leaving giant blocky pixels and staircase halos over live visuals.

## What Changes

- **Centered coverage threshold (`EDGE_THRESHOLD = 128`)**: preserves authored stroke weights,
  keeps 1-pixel diagonal strokes connected, renders lone pixels at full opacity, and keeps
  1-pixel counters open (`MIN_RAMP = 256`).
- **Slope-aware Scale2x (`2x2` curve smoothing)**: extends Scale2x to round the adjacent
  subpixels of 2-pixel-thick matching corners, turning staircase blocks into smooth 45-degree arcs
  without thickening 1-pixel fonts.
- **Doubled-resolution `[1, 2, 1]` shadow and tighter edge feather**: builds the shadow mask on the
  `576x384` `x2` buffer with two `[1, 2, 1]` shift-blur passes, half-CD+G-pixel offset, and
  `SHADOW_ALPHA = 96`; narrows the window edge feather to `2` x `3` CD+G pixels.
- **Velvety ambient dark stage and transparent-table keying**: adds a deep slate-indigo/plum ambient
  floor on dark/neutral stages and slightly calmer glow strengths so saturated foreground colours
  keep their chroma; `backdrop_indices` treats indices with transparency `>= 56` (of 63) as
  backdrop.
- **Edge-aware GPU lyric composite (`shaders/cdg/cdg-composite.glsl`)**: replaces nearest-neighbour
  sampling with analytical Scale2x bevels and sub-pixel straight-edge anti-aliasing (zero dark
  fringing on keyed borders) plus a soft drop shadow under the WCAG contrast halo.
- **Conformance & tests**: updates `conformance/cdg-present/README.md`, `tools/cdg-present-vectors.py`,
  `conformance/cdg-present/*.expect`, and adds regression tests in `cdg_present.rs`.

## Non-goals

- Changing the raw CD+G decoder (`conformance/cdg/` remains 100% bit-accurate).
- Changing the public C/FFI or WASM ABI (`make abi-check` stays unchanged).
- Exceeding the 7 ms native worst-case CPU frame budget (`cdg_present_budget`).
