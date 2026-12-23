<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Tasks: limiter-hardening (CORE-5079)

## 1. OpenSpec

- [x] 1.1 Create `openspec/changes/limiter-hardening/{proposal.md,tasks.md,specs/frame-limiter/spec.md}`

## 2. Vertical `edgeOnly` floor

- [x] 2.1 Add `rowsEdgeDown(...)` in `shaders/limiter/rows.glsl`
- [x] 2.2 Add `edgeOnly(down, y0, y1, H)` in `tools/shader/limiter-model.mjs` and `tools/shader/limiter-audit.mjs`
- [x] 2.3 Add `reversingHorizontalStripes` vectors and regression tests in `tools/shader/limiter-vectors.mjs` and `tools/shader/test-limiter.mjs`

## 3. Near-black luminance floor (`UV_LUMA_FLOOR = 10`)

- [x] 3.1 Add `UV_LUMA_FLOOR = 10` guard in `shaders/limiter/common.glsl` and `tools/shader/limiter-model.mjs`
- [x] 3.2 Update `tools/shader/test-limiter.mjs` and regenerate `conformance/limiter/frame/vectors.json`

## 4. Axis-accurate `degPx` in `limiter-pattern.mjs`

- [x] 4.1 Pass `degPxX`, `degPxY`, and `degPxDiag` per axis into `scanLine` in `tools/shader/limiter-pattern.mjs`
- [x] 4.2 Update `conformance/limiter/pattern/README.md` and add 480x270 aspect-ratio assertions in `tools/shader/test-pattern.mjs`

## 5. CPU `FlashAnalyzer` combined area, `CHROMA_LUMA_FLOOR`, and `RedRule::Both`

- [x] 5.1 Add `CHROMA_LUMA_FLOOR`, `RedRule::Both = 2`, and combined `general || red` area check in `crates/oscillux-core/src/limiter/{mod.rs,regions.rs}`
- [x] 5.2 Add `OSCILLUX_FLASH_RED_RULE_BOTH = 2u` in `crates/oscillux-ffi/src/limiter.rs`, `ffi/include/oscillux.h`, `crates/oscillux-ffi/tests/header_constants.rs`, and refresh `ffi/abi-snapshot.txt`
- [x] 5.3 Update `tools/limiter-region-vectors.py`, regenerate `conformance/limiter/region-sequences.json`, and update tests

## 6. Verification

- [x] 6.1 Run JS, Python, Cargo, SPDX, and OpenSpec checks
