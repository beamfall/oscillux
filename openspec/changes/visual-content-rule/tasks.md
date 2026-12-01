<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Tasks: Visual content rule and held-pixel budget gate (CORE-3280)

## 1. Library helpers

- [ ] 1.1 Add `vec3 atLuma(vec3 c, float y)` to `shaders/library.glsl` and update `peakWhite(vec3 col, float peak)` to whiten at constant Rec.709 luminance
- [ ] 1.2 Replace per-visual luma helpers (`dfAtLuma`, `nrAtLuma`, `vbEven`, `sjEven`) with `atLuma`

## 2. Visuals

- [ ] 2.1 Update offending visuals (`velvet-blinds`, `shoji-shadows`, `space-flight`, `neon-run`, and any others over budget at `--beats 32`) to obey the content rule

## 3. Audit tool, gate and documentation

- [ ] 3.1 Add `--max-held` (mean), `--max-held-peak` (peak), and `--held-only` to `tools/shader/limiter-red-audit.mjs`
- [ ] 3.2 Wire held-pixel budget check into `Makefile` (`limiter-hold-check`) and add pure-node helper/budget test `tools/shader/test-content-rule.mjs` to `make shader-test`
- [ ] 3.3 Document the content rule in `docs/shader-toolchain.md`

## 4. Verification and close

- [ ] 4.1 Verify every visual in `shaders/originals/manifest.json` passes `--audio loud --beats 32 --max-held 0.05 --max-held-peak 0.20`
- [ ] 4.2 Run `make shader-test`, `make spdx`, `openspec validate --all --strict`, and `beat-lint` on changed visuals
- [ ] 4.3 Run `make gate` on landing and archive `visual-content-rule`
