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

## 2. Open before release

- [ ] 2.1 Ratify the ADR-0232 amendment (draft in core-private)
- [ ] 2.2 Window-scale netting toward under 1.5% held on Space Flight and Ocean Glide (P2 ticket)
- [ ] 2.3 `limiter-check --metal` and `limiter.mjs --check` with the pinned toolchain
- [ ] 2.4 Safety review ruling on staggered per-pixel flashing (proposal, Open 4)
- [ ] 2.5 Host repin tickets, then `openspec archive limiter-area-flash-measure` after landing
