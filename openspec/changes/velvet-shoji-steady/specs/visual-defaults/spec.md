<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Visual defaults

## ADDED Requirements

### Requirement: Velvet Blinds and Shoji Shadows move colour, not brightness

Velvet Blinds (`shaders/originals/visuals/velvet-blinds.glsl`) and Shoji Shadows
(`shaders/originals/visuals/shoji-shadows.glsl`) SHALL use the shared `atLuma` helper from
`shaders/library.glsl` in place of local `vbEven` and `sjEven`, and SHALL answer the beat by
shifting hue at fixed luminance and easing motion rather than pumping whole-frame brightness.

#### Scenario: Still answer the beat

- **WHEN** `tools/shader/beat-lint.mjs --only velvet-blinds,shoji-shadows` runs on the originals
  manifest
- **THEN** both visuals pass with zero flashes

### Requirement: Velvet Blinds and Shoji Shadows need little limiting

Under the red audit's loud audio, Velvet Blinds and Shoji Shadows SHALL make no red transition,
show at most 6 large-area luma transitions in any second after the limiter, hold at most 1.5% of
pixels on average and at most 15% in any frame, and keep rendered mean luminance within 10% of
`origin/main`, with `HELD_ALLOW` empty in `Makefile`.

#### Scenario: Loud audio

- **WHEN** `tools/shader/limiter-red-audit.mjs --only velvet-blinds,shoji-shadows --audio loud --beats 32`
  runs
- **THEN** no red transition occurs, `lumaOut` is at most 6/s, `heldMean` is at most 0.015, and
  `heldMax` is at most 0.15 for both visuals

#### Scenario: Empty allowlist in hold gate

- **WHEN** `make limiter-hold-check` runs with `HELD_ALLOW` empty
- **THEN** every visual passes `--max-held 0.05 --max-held-peak 0.20` and `--allow-held` is omitted
  when `HELD_ALLOW` is empty
