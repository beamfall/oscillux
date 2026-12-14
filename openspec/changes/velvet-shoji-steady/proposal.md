<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Velvet Blinds and Shoji Shadows move colour, not brightness

Ticket: **CORE-3279** (Corvint Tasks, beamfall core queue). Completes the remaining `HELD_ALLOW`
items from `visual-content-rule` (CORE-3280).

## Why

After `visual-content-rule` (CORE-3280), `velvet-blinds` and `shoji-shadows` remained in the
Makefile's `HELD_ALLOW` because both pumped whole-frame luminance on every kick (`pump`,
`backlight`, slat flare in Velvet Blinds; lantern `pump`, `grow`, `pen` and beat shadow dips in
Shoji Shadows) and still defined local luminance helpers (`vbEven`, `sjEven`) instead of `atLuma`:

- `velvet-blinds` on `origin/main` (`5bb6e44`): `lumaIn` 10/s, `lumaOut` 2/s, `heldMean` 0.067,
  `heldMax` 0.2461, `meanLuma` 0.1437.
- `shoji-shadows` on `origin/main` (`5bb6e44`): `lumaIn` 19/s, `lumaOut` 4/s, `heldMean` 0.1415,
  `heldMax` 0.5661, `meanLuma` 0.3307.

## What Changes

- **Velvet Blinds (`shaders/originals/visuals/velvet-blinds.glsl`)**:
  - Replace `vbEven` with shared `atLuma(..., 0.3)` from `shaders/library.glsl`.
  - Remove whole-frame kick luminance pumps on `open` (slat tilt now eases smoothly on each bar),
    `pump`, curtain backlight, halo and rim, replacing beat accents with fixed-luminance hue
    shifts via `atLuma` while keeping her dance sway and dip.
- **Shoji Shadows (`shaders/originals/visuals/shoji-shadows.glsl`)**:
  - Replace `sjEven` with shared `atLuma(..., 0.3)` from `shaders/library.glsl`.
  - Remove the whole-frame kick luminance `pump`, `grow` shadow swell and `pen` edge hardening,
    soften silhouette penumbra and paper-scattered shadow contrast so moving silhouettes stay below
    the 0.10 luminance step, and shift lantern light hue at fixed luminance on the kick.
- **Hold gate (`Makefile`)**:
  - Empty `HELD_ALLOW :=` and guard `--allow-held` with `$(if $(HELD_ALLOW),--allow-held $(HELD_ALLOW))`
    so an empty allowlist never swallows `--jobs 4`.

Measured on `limiter-red-audit.mjs --audio loud --beats 32` and `beat-lint.mjs`:
- `velvet-blinds`: `redIn` 0, `redOut` 0, `lumaIn` 0/s, `lumaOut` 0/s, `heldMean` 0, `heldMax` 0,
  `beat-lint` `ok` (`luma r=0.423 lag=1 swing=0.0050`, `motion r=0.709 lag=0 swing=0.0083`,
  `Y-swing=0.001`, `flashes/s=0`), `meanLuma` 0.1472 (+2.4% vs 0.1437).
- `shoji-shadows`: `redIn` 0, `redOut` 0, `lumaIn` 1/s, `lumaOut` 1/s, `heldMean` 0.0048,
  `heldMax` 0.0582, `beat-lint` `ok` (`motion r=0.541 lag=0 swing=0.0031`, `Y-swing=0.002`,
  `flashes/s=0`), `meanLuma` 0.3274 (-1.0% vs 0.3307).

## Non-goals

- Changing the frame flash limiter algorithm or `shaders/library.glsl`.
- Restoring beat response in the 52 `NO-BEAT` originals (CORE-3303).

## Failure modes

- If either scene reads flat under music, widen the `atLuma` hue contrast between base and beat
  accent rather than re-introducing whole-frame luminance pumps.
- If `heldMean` or `heldMax` rises again, `make limiter-hold-check` fails naming the visual.
