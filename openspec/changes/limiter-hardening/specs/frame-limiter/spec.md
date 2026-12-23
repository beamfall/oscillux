<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Frame Limiter

## MODIFIED Requirements

### Requirement: Red chromaticity transitions

Each pixel SHALL box saturated codes since its last definite red fall and far codes since its
last definite rise. A changed colour SHALL count down if the saturated box may hold a code over
a possible step away, and a changed saturated colour up if the far box may. A fire SHALL set red
direction and clear a box only if definite from owed codes, else clip it within 3285 codes of the
colour per axis. Luma codes below `UV_LUMA_FLOOR` SHALL leave chromaticity state unchanged.

#### Scenario: Black keeps the boxes

- **WHEN** a pixel shows (255, 0, 0), then black for 1.5 s with no restart, then (0, 255, 0)
- **THEN** the pixel auditor counts a red fall at black and another at (0, 255, 0)

#### Scenario: Near-black dithering changes nothing

- **WHEN** pixels alternate between near-black colours with luma code below `UV_LUMA_FLOOR` (such as `(1, 0, 0)` and `(0, 0, 1)` or `(1, 1, 1)`), or between `(60, 0, 0)` and `(0, 0, 1)`
- **THEN** the chromaticity step produces 0 red transitions and 0 held pixels

#### Scenario: Staggered intermediate states

- **WHEN** two 16-column stripes show (60, 0, 18), then (35, 0, 32) from frames 1 and 7, then
  (0, 0, 60) together at frame 8, every 24 frames
- **THEN** neither stripe alone is held, both ask red down at frame 8 and not at frames 1 or 7, and
  the pixel auditor counts at most 1 red transition a second in the output

#### Scenario: A saturated intermediate extreme

- **WHEN** two patches show (60, 0, 0), then (60, 25, 0) from frames 1 and 16, then (60, 50, 0)
  together at frame 17
- **THEN** both ask red down at frame 17 and not at frames 1 or 16, and the pixel auditor counts at
  most 1 red transition a second in the output

#### Scenario: An early-band intermediate

- **WHEN** the same patches show (61, 42, 0), 0.19957 from (60, 0, 0), in place of (60, 25, 0)
- **THEN** both still ask red down at frame 17

#### Scenario: A real red flash

- **WHEN** the left half of the frame alternates between (180, 0, 0) and (90, 90, 90) at 5 Hz
- **THEN** the pixel auditor counts at least 9 red transitions a second in the input and at most 1
  in the output

#### Scenario: Two patches after fires that crossed nothing

- **WHEN** two adjacent 8 x 5 patches at 240 Hz repeat a 58-frame cycle in which each fires once
  without a transition, then rises to saturated red and falls more than 0.2 away together
- **THEN** both patches together make at most one red flash a second, by a float u'v' reference

#### Scenario: A saturated and near-saturated alternation

- **WHEN** a pixel alternates between two colours 0.094 apart in u'v', one saturated and one far
- **THEN** it is never held

#### Scenario: A rise by one rule and a fall by the other

- **WHEN** a full-frame 10 Hz strobe alternates between (5, 0, 0) and (255, 0, 230)
- **THEN** the pixel auditor counts at least 18 red transitions a second in the input and at most
  1 in the output

## ADDED Requirements

### Requirement: Vertical edge floor

In addition to the horizontal sub-block row boundary check, `rows.glsl`, `limiter-model.mjs`, and
`limiter-audit.mjs` SHALL check vertical `edgeOnly` across the sub-block column `[y0, y1)` when
`!whole && count > ambiguous`, placing the sub-block row on the floor when a single boundary
straddles it vertically.

#### Scenario: Coarse horizontal stripes reversing are limited

- **WHEN** coarse horizontal stripes reverse across a vertical sub-block boundary
- **THEN** the limiter holds pixels (`held > 0`) and keeps `maxPerWindow` within the configured limit, while `moving-bar-constant-mean` remains at `0` held pixels

#### Scenario: A column of moving texture is not taken for an edge

- **WHEN** `rows.glsl` or `limiter-model.mjs` checks the middle column of a sub-block
- **THEN** the floor applies only where the first and last columns agree with it row by row, while `limiter-audit.mjs` keeps the stricter single-column check

### Requirement: Axis-accurate spatial-pattern frequency scaling

`tools/shader/limiter-pattern.mjs` SHALL scale spatial frequencies per scan axis using
`degPxX = fw / 10`, `degPxY = fh / 10`, and `degPxDiag = Math.SQRT2 / Math.hypot(1 / degPxX, 1 / degPxY)`
rather than an isotropic `Math.sqrt(fieldPx) / 10` approximation.

#### Scenario: Non-square 480x270 viewport scales each axis accurately

- **WHEN** `analyzePatternFrame` scans horizontal, vertical, and diagonal gratings at `480 x 270`
- **THEN** `dominantCpd` reflects `16 px/deg` horizontally, `9 px/deg` vertically, and `Math.SQRT2 / Math.hypot(1 / 16, 1 / 9)` diagonally

### Requirement: Region analyzer combined area and red-rule parity

`FlashAnalyzer` SHALL treat a region as transitioning when either its general or red flag is set
(combined `general || red` summed-area check), treat colors with linear luminance `Y < CHROMA_LUMA_FLOOR`
(`10.0 / 32767.5`) as black with no chromaticity, and support `RedRule::Both = 2` (`OSCILLUX_FLASH_RED_RULE_BOTH = 2u`)
uniting WCAG 2.0 and ISO 9241-391.

#### Scenario: Combined area triggers transition

- **WHEN** disjoint general and red regions together exceed `max_field_area` within a field window
- **THEN** `FlashAnalyzer` reports both general and red transitions as active for that window

#### Scenario: RedRule::Both unites WCAG 2.0 and ISO 9241-391 with near-black floor

- **WHEN** `RedRule::Both` is configured
- **THEN** both WCAG 2.0 and ISO 9241-391 red transitions are detected, and colors below `CHROMA_LUMA_FLOOR` change nothing in chromaticity
