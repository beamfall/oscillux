<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Visual defaults

## MODIFIED Requirements

### Requirement: Particles holds little under loud audio

The catalogue Particles (`shaders/manifest.json`) SHALL keep its beat response under the frame
limiter's area budget: through the limiter model with the red audit's loud audio, no frame SHALL
hold more than 20% of the frame's pixels and the mean held fraction SHALL be at most 5%. It SHALL
still pass `beat-lint`.

#### Scenario: Loud audio

- **WHEN** `make limiter-hold-check` runs the visuals through
  `tools/shader/limiter-red-audit.mjs --audio loud --max-held 0.05 --max-held-peak 0.20`
- **THEN** every visual's mean held fraction is at most 0.05, every frame's held fraction is at
  most 0.20, and the check exits 0

#### Scenario: Beat response kept

- **WHEN** `beat-lint` runs on the release-leg Particles
- **THEN** it passes

## ADDED Requirements

### Requirement: Visuals move hue on the beat and hold luminance steady

Visuals in `shaders/originals/manifest.json` SHALL follow the content rule in
`docs/shader-toolchain.md`: structure with `>= 0.1` linear luma contrast moves no faster than one
period per 20 frames (or is filtered over pixel footprint and frame travel), and beat accents on
large areas change hue at fixed luminance. `shaders/library.glsl` SHALL provide `atLuma(c, y)` and
constant-luminance `peakWhite(col, peak)`.

#### Scenario: Shared luma-preserving helpers

- **WHEN** `atLuma(c, y)` is called with a finite RGB colour `c` and target luminance `y` in
  `[0, 1]`
- **THEN** the returned colour has Rec.709 linear luminance `y` (within float32 tolerance) and
  keeps `c`'s hue without clipping channels below 0 or above 1

#### Scenario: Constant-luminance onset whitening

- **WHEN** `peakWhite(col, peak)` is called with a non-negative RGB colour `col` and `peak` in
  `[0, 1]`
- **THEN** the returned colour moves toward warm white while preserving `luma(col)`

### Requirement: Held-pixel budget gate over every visual

`tools/shader/limiter-red-audit.mjs` SHALL enforce `--max-held F` (mean held pixel fraction across
the run) and `--max-held-peak F` (largest held pixel fraction in any single frame), exiting with
code 3 and naming every offending visual when either budget is exceeded. Every visual in
`shaders/originals/manifest.json` SHALL pass `--max-held 0.05 --max-held-peak 0.20` under
`--audio loud --beats 32`, and the gate (`make limiter-hold-check`) SHALL enforce the held-pixel
budget across the catalog.

#### Scenario: Over mean or peak held budget

- **WHEN** `limiter-red-audit.mjs` runs with `--max-held` and `--max-held-peak` and any visual's
  mean held pixel fraction exceeds `--max-held` or any frame's held pixel fraction exceeds
  `--max-held-peak`
- **THEN** the audit prints the offending visual and exits with code 3

#### Scenario: Originals pass under 32 beats of loud audio

- **WHEN** `limiter-red-audit.mjs` runs over `shaders/originals/manifest.json` with
  `--audio loud --beats 32 --max-held 0.05 --max-held-peak 0.20`
- **THEN** every visual passes with mean held fraction at most 0.05 and peak held fraction at most
  0.20, and the audit exits 0
