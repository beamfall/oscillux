<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Tasks: Player-faithful limiter audit (CORE-3328)

## 1. OpenSpec and fixtures

- [x] 1.1 Create OpenSpec change `limiter-audit-player-fidelity` and validate strictly
- [x] 1.2 Generate short real-music audio clips in `tools/shader/clips/` via `oscillux-core` DSP v4, mapper and reaction sampler
- [x] 1.3 Record a representative Chromium web-player `dt` trace in `tools/shader/traces/web-player-dt.json`

## 2. Audit implementation and metrics

- [x] 2.1 Add `tools/shader/audit-metrics.mjs` (`parseSize`, `parseDtTrace`, `resolveFrameSchedule`, `countHeldOutsideOver`, `createRegionLumaAuditor`)
- [x] 2.2 Add `tools/shader/audio-clips.mjs` to load and sample clips at arbitrary `t`
- [x] 2.3 Update `tools/shader/limiter-red-audit.mjs` to render through the real present pass (with bloom/post/history), support `--size`, `--dt-trace`, `--audio <clip>` / `--audio-clip`, and report `overFrames`, `overByDirection`, `heldOutsideOver*`, `regionLumaIn`, `regionLumaOut`

## 3. Gate and tests

- [x] 3.1 Add `limiter-player-check` to `Makefile` (`GATE_BODY`) running a player-sized render
- [x] 3.2 Add `tools/shader/test-red-audit.mjs` to `make shader-test` and update `tools/shader/test-content-rule.mjs`
- [x] 3.3 Run `make shader-test`, `make spdx`, `make limiter-player-check`, `make limiter-hold-check`, `make visual-safety-check`, and `openspec validate limiter-audit-player-fidelity --strict`
