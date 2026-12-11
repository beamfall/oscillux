<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Tasks: Visual content rule and held-pixel budget gate (CORE-3280)

## 1. Library helpers

- [x] 1.1 Add `vec3 atLuma(vec3 c, float y)` to `shaders/library.glsl` and update `peakWhite(vec3 col, float peak)` to whiten at constant Rec.709 luminance
- [ ] 1.2 Replace per-visual luma helpers (`dfAtLuma`, `nrAtLuma`, `vbEven`, `sjEven`) with `atLuma`
  (`dfAtLuma`, `nrAtLuma` and `sfAtLuma` done in CORE-3280; `vbEven` and `sjEven` go with the velvet-blinds and shoji-shadows tuning in CORE-3279)

## 2. Visuals

- [ ] 2.1 Update offending visuals (`velvet-blinds`, `shoji-shadows`, `space-flight`, `neon-run`, and any others over budget at `--beats 32`) to obey the content rule
  (measured 2026-12-11: neon-run and space-flight within budget after CORE-3273/3274; velvet-blinds and shoji-shadows remain over it and are listed in `HELD_ALLOW` until CORE-3279)

## 3. Audit tool, gate and documentation

- [x] 3.1 Add `--max-held` (mean), `--max-held-peak` (peak), and `--held-only` to `tools/shader/limiter-red-audit.mjs`
- [x] 3.2 Wire held-pixel budget check into `Makefile` (`limiter-hold-check`) and add pure-node helper/budget test `tools/shader/test-content-rule.mjs` to `make shader-test`
- [x] 3.3 Document the content rule in `docs/shader-toolchain.md`

## 4. Verification and close

- [ ] 4.1 Verify every visual in `shaders/originals/manifest.json` passes `--audio loud --beats 32 --max-held 0.05 --max-held-peak 0.20`
  (measured 2026-12-11 over the catalog and the originals: all within budget except velvet-blinds and shoji-shadows, CORE-3279)
- [x] 4.2 Run `make shader-test`, `make spdx`, `openspec validate --all --strict`, and `beat-lint` on changed visuals
- [ ] 4.3 Run `make gate` on landing and archive `visual-content-rule`
