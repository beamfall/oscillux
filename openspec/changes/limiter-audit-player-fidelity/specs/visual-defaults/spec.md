<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Visual defaults

## ADDED Requirements

### Requirement: Limiter audit renders through the real present pass and replays host dt traces

`tools/shader/limiter-red-audit.mjs` SHALL render visuals through the shared present pass
(`shaders/present/present.glsl`, `presentGLSL300()`), with per-visual `post` tuning, bloom when
enabled, dither, and temporal history, and SHALL accept `--size WxH`, `--dt-trace FILE` to replay
recorded host frame intervals, and short real-music clips via `--audio` or `--audio-clip FILE`.

#### Scenario: Real present pass and variable host dt replay

- **WHEN** `limiter-red-audit.mjs` runs with `--dt-trace` and `--size 1280x720`
- **THEN** each frame steps the visual, bloom, present pass, audio clock, limiter model and
  auditors with that frame's recorded `dt` at 1280x720

### Requirement: Limiter audit reports over-window, local-hold and region-mean metrics

`tools/shader/limiter-red-audit.mjs` SHALL measure and report `overFrames`, `overByDirection`,
`heldOutsideOver` (pixels held outside any sub-block in `overMap`), and `regionLumaIn` /
`regionLumaOut` (transitions in 1/3 x 1/3 viewing-field mean relative luminance) alongside
`heldMean` and `heldMax`.

#### Scenario: Separating measure strictness from real area flashing

- **WHEN** moving high-contrast detail trips the per-pixel area gate without swinging
  viewing-field mean luminance by 0.1
- **THEN** `overFrames` and `overByDirection` count the over frames while `regionLumaIn` remains 0

### Requirement: Gate runs at least one player-sized audit render

`make gate` (`GATE_BODY`) SHALL run at least one player-sized render of
`tools/shader/limiter-red-audit.mjs` (`limiter-player-check`) in addition to the full-catalog
`limiter-hold-check`.

#### Scenario: Player-sized gate target

- **WHEN** `make limiter-player-check` runs as part of `make gate`
- **THEN** `limiter-red-audit.mjs` renders at player resolution (`1280x720` or larger) through the
  real present pass and enforces the held budget
