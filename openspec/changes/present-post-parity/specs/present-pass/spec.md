<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Present pass

## ADDED Requirements

### Requirement: Radial vignette in PresentBlock

`shaders/present/present.glsl` SHALL read `pu.post1.y` (clamped to `[0, 1]`) as a radial edge
vignette strength and attenuate display-linear colour by
`1 - strength * clamp(r2, 0, 1)` where `r2` is the aspect-corrected squared distance from centre
(`0` at `(0.5, 0.5)`, `1` at the four corners), after tone mapping and desaturation and before
temporal damping and `presentContrast`.

#### Scenario: Vignette at zero leaves pixels unchanged and corners darken proportionally

- **WHEN** `pu.post1.y` is `0` or omitted
- **THEN** the vignette multiplier is `1.0` across the entire viewport
- **WHEN** `pu.post1.y` is `s` in `(0, 1]`
- **THEN** the multiplier is `1.0` at `(0.5, 0.5)` and `1 - s` at every viewport corner, HSV hue
  is preserved, and pure black stays `0`

#### Scenario: Vignette obeys text-region contrast bounds

- **WHEN** a dark text region touches a frame edge with `vignette > 0`
- **THEN** `presentContrast` runs after vignetting so the output meets the dark-text floor

### Requirement: Per-visual BloomBlock and Post adapter

`tools/shader/present.mjs` SHALL export `presentBloom(srcWidth, srcHeight, { threshold, knee, progress, radius })`
returning the 32-byte `BloomBlock` with `threshold` clamped to `[0, 4]` and `knee` floored at
`1e-4`, and `presentPostFromVisual(post, options)` converting a visual's manifest `post` tuning
into `{ post, bloomThreshold }` while forcing `grain` to `0` under `reducedMotion`.

#### Scenario: Manifest post tuning converts without clamping valid ranges

- **WHEN** a visual's `post` object from `shaders/manifest.json` is passed to
  `presentPostFromVisual`
- **THEN** `post[0..7]` matches `[bloomStrength, chroma, grain_or_0, dither, frame_mod, vignette, 0, 0]`
  and `bloomThreshold` matches `post.bloomThreshold`
