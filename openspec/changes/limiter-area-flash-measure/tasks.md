<!-- SPDX-License-Identifier: AGPL-3.0-only -->
## 1. Model and passes

- [x] 1.1 Net area per sub-block in `tools/shader/limiter-model.mjs` (`latestDirections`)
- [x] 1.2 The same in `shaders/limiter/common.glsl` (`limiterLatest`), `rows.glsl` and
      `reduce.glsl`, bit for bit; re-record the vectors and the HLSL goldens
- [x] 1.3 Model tests: a drifting fine texture is never held (fails on the parent model); a flash
      beside it is still limited; the fine-pattern cases pinned as known gaps; the paired-grant cases
      on a 20 px checkerboard

## 2. Open before release

- [ ] 2.1 ADR-0232 amendment and its reviewed safety argument (area luminance, opposing pairs)
- [ ] 2.2 A runtime regular-pattern rule for reversing patterns finer than a sub-block
- [ ] 2.3 The pixel auditor's measure (`limiter-audit.mjs` still counts every changing pixel)
- [ ] 2.4 Space Flight and Ocean Glide (64acf22^) at 480x270 and 1224x1176 under loud audio:
      under 1.5% held, lumaOut <= 6, redOut 0
- [ ] 2.5 `limiter-check --metal` and `limiter.mjs --check` with the pinned toolchain
- [ ] 2.6 Host repin tickets, then `openspec archive limiter-area-flash-measure` after landing
