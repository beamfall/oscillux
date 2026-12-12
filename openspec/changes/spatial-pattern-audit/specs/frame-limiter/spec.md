<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Frame Limiter

## ADDED Requirements

### Requirement: Spatial-pattern auditor interface

`tools/shader/limiter-pattern.mjs` SHALL export `PATTERN_DEFAULTS`, `analyzePatternFrame(rgba, opts)`,
and `createPatternAuditor(opts)` with zero module imports. Invalid dimensions or mismatched
`rgba.length` SHALL throw `RangeError`.

#### Scenario: Invalid input is refused

- **WHEN** `analyzePatternFrame` receives a non-positive `width` or an `rgba` of the wrong length
- **THEN** it throws `RangeError`

### Requirement: Spatial-pattern line scan across four orientations

Given an RGBA8 frame buffer and positive integer `width` and `height`, `analyzePatternFrame` SHALL
convert sRGB channels to Rec.709 relative luminance and scan `vertical`, `horizontal`, `diag45`,
and `diag135` lines via prominence-based alternating extrema detection (`minLumaStep = 0.20`).

#### Scenario: Every orientation is scanned

- **WHEN** a grating runs along any of the four orientations
- **THEN** the scan finds its alternating extrema in that orientation

### Requirement: Spatial-pattern grating thresholds

`analyzePatternFrame` SHALL identify periodic grating runs with at least `minPairs = 5` light-dark
pairs (`10` transitions) within `[minCpd = 0.5, maxCpd = 8.0]` cycles per degree (scaled against a
10-degree `1/3 x 1/3` field window), Michelson contrast `>= 0.50`, dark extremum `< 0.80`, bright
extremum `>= 0.20`, half-period `>= 2` pixels/steps, and local period ratio `<= 1.5`.

#### Scenario: A run below a threshold is not a grating

- **WHEN** a stripe run has only `3` light-dark pairs or contrast below `0.50`
- **THEN** it is not identified as a periodic grating run

### Requirement: Spatial-pattern field coverage

`analyzePatternFrame` SHALL compute the worst-case fraction of pixels covered in any `fw x fh`
field window for each orientation and their pixelwise union, and report `exceeds = true` when the
union maximum field coverage exceeds `areaThreshold = 0.25`.

#### Scenario: High-contrast periodic gratings exceed threshold in each orientation

- **WHEN** a frame presents a full-field square/diagonal grating or checkerboard meeting contrast
  and spatial-frequency thresholds
- **THEN** `analyzePatternFrame` reports `exceeds: true` and >25% worst-field coverage in the
  matching orientation(s)

#### Scenario: Uniform frames, smooth gradients, few stripes, small areas, and white noise stay safe

- **WHEN** a frame contains a uniform colour, smooth gradient, `3` stripe pairs, low contrast, a
  small grating covering `<= 25%` of the field window, or full-frame white noise
- **THEN** `analyzePatternFrame` reports `exceeds: false`

### Requirement: Conformance vectors and optional red-audit pattern budget

`conformance/limiter/pattern/vectors.json` and `tools/shader/test-pattern.mjs` SHALL verify all 11
spatial-pattern conformance scenarios plus multi-frame `createPatternAuditor` summaries and invalid
input errors during `make shader-test`. `tools/shader/limiter-red-audit.mjs` SHALL record
`patternIn` and `patternOut` summaries in `report.json` and fail with exit code `6` when
`--max-pattern-frames` is specified and exceeded, without altering `--check-safety` or
`--write-safety`.

#### Scenario: Red audit records pattern summaries cleanly

- **WHEN** `limiter-red-audit.mjs` runs with or without `--max-pattern-frames`
- **THEN** `patternIn` and `patternOut` summaries are emitted per visual and exit code `6` is
  returned only when `--max-pattern-frames` is exceeded
