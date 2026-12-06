<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Tasks: preset modulation routing (OSC-TUNE-MODULATION)

## 1. Schema & Evaluator

- [x] 1.1 Bump `PRESET_SCHEMA_VERSION = 2` and add `MIGRATIONS[1]` (v1 -> v2) in `tools/shader/preset.mjs`
- [x] 1.2 Export modulation constants, `presetModulations`, and deterministic `evaluateModulations` without adding any module imports

## 2. Vectors, Tests & Docs

- [x] 2.1 Update `conformance/presets/vectors.json`, `conformance/presets/adversarial.json`, and `conformance/presets/README.md`
- [x] 2.2 Expand `tools/shader/test-preset.mjs` with v2 migration, validation, refusal, evaluation, and extreme-signal adversarial checks
- [x] 2.3 Document schema v2 modulation routings in `docs/shader-toolchain.md`

## 3. Close

- [ ] 3.1 Verify `make shader-test` / CI `shader-tools` on the exact head
- [ ] 3.2 Archive this change (`openspec archive preset-modulation-routing`)
