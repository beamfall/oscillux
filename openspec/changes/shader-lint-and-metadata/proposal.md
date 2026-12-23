<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Shader Derivative-Lint Zero-Exemptions, Coverage Expansion, and `imageCapable` Fix

Tickets: **CORE-5080** (Phase 1) and **CORE-4438** (Corvint Tasks, beamfall core queue).

## Why

`tools/shader/derivative-lint.mjs` previously checked only `shaders/library.glsl` and
`shaders/originals/visuals/*.glsl`, while carrying 20 known exemptions in
`conformance/shaders/derivative-lint.json` (14 `IMG` calls under per-pixel branches and 6
`aaLine`/`aaLineCyclic` calls under per-pixel ray/surface branches). Implicit-LOD texture reads and
`fwidth()` inside varying control flow are undefined in GLSL ES 3.00 and caused driver-dependent
artifacts (e.g. SwiftShader vanishing-point noise).

Additionally:
- `shaders/originals/common.glsl`, all 30 `shaders/originals/transitions/*.glsl`, and un-overridden
  shipped catalog visuals in `shaders/manifest.json` (`cover-drift`, `fireplace`) were not covered
  by `derivative-lint.mjs`.
- Three catalog visuals in `shaders/manifest.json` had mismatched `imageCapable` metadata (`drift`
  had `imageInput: true` without `imageCapable: true`; `lens` and `liquid-optics` had
  `imageCapable: true` while `imageInput` was `false`).

Note: `osFlight` already landed in `v0.2.30`. Phase 2 (which requires Playwright and the pinned
shader toolchain) is deferred: `releaseSet` `post`/bloom alignment, the remaining 22 originals and
30 transitions, and HLSL `slideshow` goldens.

## What Changes

- **Retire all 20 `conformance/shaders/derivative-lint.json` exemptions (`"known": []`)**:
  - Replace `IMG` with `IMG_BASE` inside per-pixel branches in `memory-tunnel.glsl`,
    `photo-glass.glsl`, `photo-lens.glsl`, and `photo-topo.glsl` (preserving `ptKey`'s `IMG(g)` for
    `test-hlsl-leg.mjs`).
  - Replace `aaLine`/`aaLineCyclic` inside per-pixel branches with analytic ray-footprint
    antialiasing in `glyph.glsl`, `spectrum.glsl`, and `terrain.glsl`.
- **Expand `tools/shader/derivative-lint.mjs` coverage**:
  - Include `shaders/originals/common.glsl` (with `library.glsl`), all 30
    `shaders/originals/transitions/*.glsl` (with `library.glsl` + `common.glsl`), and
    un-overridden shipped catalog visuals derived dynamically from `shaders/manifest.json`.
  - Add unit test coverage in `tools/shader/test-derivative-lint.mjs` and assert zero exemptions.
- **Fix `imageCapable` metadata in `shaders/manifest.json`**:
  - Set `"imageCapable": true` on `drift`; remove `"imageCapable": true` from `lens` and
    `liquid-optics`.
- **Update pinned digests in `tools/shader/test-android-gles.mjs`**:
  - Refresh `CATALOG_SHA256_BASE64` and `SOURCE_SHA256_BASE64` to match the updated catalog and
    fixed shader bodies.

## Non-goals

- Phase 2 items deferred to a later change with Playwright and the pinned toolchain: `releaseSet`
  `post`/bloom alignment, the 22 originals and 30 transitions, and HLSL `slideshow` goldens.
- Modifying `ptKey` `IMG(g)` in `photo-topo.glsl` (kept intact for `test-hlsl-leg.mjs`).

## Acceptance evidence

- `node tools/shader/derivative-lint.mjs` passes with 0 known exemptions across all 118 files.
- `node tools/shader/test-derivative-lint.mjs`, `test-wrap.mjs`, `test-passes.mjs`,
  `test-safety.mjs`, `test-content-rule.mjs`, and `test-android-gles.mjs` pass.
- `make spdx` and `openspec validate --all --strict` pass.

## Rollback

Revert the commit for this change. No ABI or wire format is affected.
