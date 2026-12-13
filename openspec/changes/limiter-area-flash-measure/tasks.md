<!-- SPDX-License-Identifier: AGPL-3.0-only -->
## 1. Model and passes

- [x] 1.1 Net area per sub-block in `tools/shader/limiter-model.mjs` (`latestDirections`)
- [x] 1.2 The regular-pattern floor (`regularScan`, `regularPattern`, `ambiguous`)
- [x] 1.3 The same in `shaders/limiter/common.glsl` (`limiterLatest`), `rows.glsl` and
      `reduce.glsl`, bit for bit; re-record the vectors and the HLSL goldens
- [x] 1.4 The pixel auditor's net-area weights and floor (`limiter-audit.mjs`)
- [x] 1.5 Model tests: a drifting fine texture is never held (fails on the parent model); a flash
      beside it is still limited; a drifting 1 px checker is held (fails without the floor)

- [x] 1.6 r3: light check (`lightNets`), reversal (`reverses`), unsized red and window-level
      concurrent area (`bconc`), model and rows, reduce, cells and windows passes; seven attack
      tests (four from the r2 review), each held by the per-pixel limiter

- [x] 1.7 r4 (safety review 2026-12-12): the edge floor (`edgeOnly`) in the model, `rows.glsl` and
      the auditor; vectors `luma-4hz`, `coarse-checker-reversal`, `red-coarse-checker-reversal`,
      `moving-bar-constant-mean` and their model tests (the coarse checker fails on r3)
- [x] 1.8 `conformance/hlsl/limiter-rows.hlsl` regenerated with Homebrew glslang 16.7.0 (the other
      eleven goldens unchanged); recheck with the pinned 16.6.0 under 2.3

## 2. Open before release

- [ ] 2.1 Ratify the ADR-0232 amendment (r2 draft in core-private; the r4 text supersedes it)
- [ ] 2.2 Window-scale netting toward under 1.5% held on Space Flight and Ocean Glide (P2 ticket)
- [ ] 2.3 `limiter-check --metal` and `limiter.mjs --check` with the pinned toolchain
- [ ] 2.4 Safety review ruling on staggered per-pixel flashing (proposal, Open 4)
- [ ] 2.5 Host repin tickets, then `openspec archive limiter-area-flash-measure` after landing
