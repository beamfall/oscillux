<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Player-faithful limiter audit: real present pass, host dt trace, music clips, player size and separating metrics

Ticket: **CORE-3328** (Corvint Tasks, beamfall core queue).

## Why

The 2026-11-23 pipeline audit showed that `tools/shader/limiter-red-audit.mjs` could not see what
the player actually shows:

- It rendered at 480x270 by default and `make gate` passed no player-sized render (`--size`).
- It stepped a fixed `1 / 60` s `dt` while the web player's `dt` varies across frames.
- It blitted a simplified ACES tone map (`tm2` / `tmP` in `beat-lint.mjs`) instead of the shared
  present pass (`shaders/present/present.glsl`, bloom chain, per-visual post tuning, sRGB encode,
  dither and temporal damping history).
- It drove only synthetic beat-clock audio (`lint` / `loud`).
- It reported only held mean/max and pixel-tracker transitions, with no metrics showing how many
  frames hit the area gate, which directions were over, whether any pixels were held outside over
  windows, or whether region-mean luminance actually flashed.

## What Changes

- **Real present pass (`tools/shader/limiter-red-audit.mjs`)**: Render every audited visual
  through `presentGLSL300()` (`shaders/present/present.glsl`) with its `PresentBlock`, per-visual
  `post` tuning (`presentPostFromVisual`), the 5-level `bloomGLSL300` chain when
  `bloomStrength > 0`, and ping-pong `RGBA16F` history.
- **Player size and host `dt` trace (`--size`, `--dt-trace`)**: Add `--size WxH` (default
  `480x270`) and `--dt-trace FILE` to replay recorded host frame intervals (`u.dt`, `u.time`,
  present `frame_interval_ms`, audio sample time, limiter and auditors), with a recorded Chromium
  host trace in `tools/shader/traces/web-player-dt.json`.
- **Short real-music clips (`--audio`, `--audio-clip`)**: Add short real-music clips analyzed
  through Oscillux DSP v4, mapper and reaction sampler (`tools/shader/clips/breakbeat.json`,
  `drop.json`, `rock.json`) and `--audio-clip FILE` via `tools/shader/audio-clips.mjs`.
- **Separating metrics (`tools/shader/audit-metrics.mjs`)**: Report `overFrames`,
  `overByDirection` (`lumaUp`, `lumaDown`, `redUp`, `redDown`), `heldOutsideOver` (`mean`, `max`,
  `maxPx`, `frames`), and `regionLumaIn` / `regionLumaOut` (1/3 x 1/3 field-window mean luminance
  transitions) alongside `heldMean` and `heldMax`.
- **Gate (`Makefile`)**: Add `limiter-player-check` to `GATE_BODY` so `make gate` runs at least
  one player-sized render through the real present pass and host `dt` trace.

## Non-goals

- Changing the frame flash limiter algorithm, conformance vectors, or C ABI.
- Weakening `make limiter-hold-check`'s full-catalog 480x270 check.

## Acceptance evidence

- `openspec validate limiter-audit-player-fidelity --strict` passes.
- `make shader-test` (including `tools/shader/test-red-audit.mjs` and `tools/shader/test-content-rule.mjs`) and `make spdx` pass.
- `make limiter-player-check`, `make limiter-hold-check`, and `make visual-safety-check` pass.
