<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Visual defaults

## ADDED Requirements

### Requirement: Space Flight moves colour, not brightness

Space Flight (`shaders/originals/visuals/space-flight.glsl`) SHALL answer the music by changing
the colour of its nebula, rings, rocks, stars and streaks at a near-constant luminance, with at
most a gentle beat-locked swell on the dim nebula, and SHALL filter ring bands and sub-pixel
streaks over the pixel footprint so moving foreground layers do not strobe the limiter.

#### Scenario: Still answers the beat

- **WHEN** `tools/shader/beat-lint.mjs --only space-flight` runs on the originals manifest
- **THEN** it passes with zero flashes

### Requirement: Space Flight needs little limiting

Under the red audit's loud audio, Space Flight SHALL make no red transition, and through the
limiter model it SHALL show at most 6 large-area luma transitions in any second, hold at most
1.5% of its pixels on average and at most 15% in any frame, while keeping its rendered mean
luminance within 10% of `origin/main`.

#### Scenario: Loud audio

- **WHEN** `tools/shader/limiter-red-audit.mjs --only space-flight --audio loud --beats 32` runs
- **THEN** no transition is red, the limiter's output makes at most 6 large-area luma transitions
  in any second, the mean held fraction of pixels is at most 0.015 and the largest at most 0.15
