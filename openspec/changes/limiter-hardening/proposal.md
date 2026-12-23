<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Proposal: limiter-hardening (CORE-5079)

## Why

CORE-5079 hardens the GPU and CPU photosensitivity limiters across four edge cases and records
the post-limiter overlay contrast preservation audit finding:

1. **Vertical `edgeOnly` floor:** `rows.glsl` and the JS reference/audit models checked
   `edgeOnly(across, x0, x1, W)` for coarse reversing boundaries straddling a sub-block row,
   but did not check `edgeOnly(down, y0, y1, H)` along the column, allowing coarse horizontal
   stripes reversing across a vertical sub-block boundary to net away.
2. **Near-black luminance floor (`UV_LUMA_FLOOR = 10`):** `limiterUvStep` / `uvStep` treated
   only exact `(0, 0, 0)` as black, so 1-bit near-black dithering (e.g. `(1, 0, 0) <-> (0, 0, 1)`)
   triggered chromaticity transitions and held pixels.
3. **Axis-accurate `degPx` in `limiter-pattern.mjs`:** Isotropic `Math.sqrt(fieldPx) / 10`
   mis-scaled horizontal, vertical, and diagonal spatial frequencies on non-square viewports
   such as `480 x 270`.
4. **CPU `FlashAnalyzer` combined area, `CHROMA_LUMA_FLOOR`, and `RedRule::Both`:**
   `FlashAnalyzer` checked general and red areas separately instead of their combined union,
   lacked a near-black luma floor in `RegionColor::chromaticity`, and lacked `RedRule::Both`
   to unite WCAG 2.0 and ISO 9241-391.
5. **Post-limiter overlay contrast preservation audit:** `light-text` steady state preserves
   `Y <= cap`, while initial onset and `dark-text` fallback #2/#3 dips are documented.

## What Changes

1. Add vertical `rowsEdgeDown` / `edgeOnly(down, y0, y1, H)` in `shaders/limiter/rows.glsl`,
   `tools/shader/limiter-model.mjs`, and `tools/shader/limiter-audit.mjs`, plus conformance
   vectors and regression tests.
2. Add `UV_LUMA_FLOOR = 10` in `shaders/limiter/common.glsl` and `tools/shader/limiter-model.mjs`,
   update `tools/shader/test-limiter.mjs`, and regenerate `conformance/limiter/frame/vectors.json`.
3. Use axis-accurate `degPxX`, `degPxY`, and `degPxDiag` in `tools/shader/limiter-pattern.mjs`,
   update `conformance/limiter/pattern/README.md`, and add 480x270 aspect-ratio assertions in
   `tools/shader/test-pattern.mjs`.
4. Add `CHROMA_LUMA_FLOOR`, `RedRule::Both = 2` (`OSCILLUX_FLASH_RED_RULE_BOTH = 2u`), and
   combined `general || red` area checking in `oscillux-core`, `oscillux-ffi`, `ffi/include/oscillux.h`,
   `ffi/abi-snapshot.txt`, and `tools/limiter-region-vectors.py` / `conformance/limiter/region-sequences.json`.
