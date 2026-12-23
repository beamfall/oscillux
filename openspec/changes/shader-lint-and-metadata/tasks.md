<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Tasks

- [x] 1. Create OpenSpec change `openspec/changes/shader-lint-and-metadata/` (`proposal.md`, `tasks.md`, `specs/shader-legs/spec.md`).
- [x] 2. Expand `tools/shader/derivative-lint.mjs` to cover `shaders/originals/common.glsl`, `shaders/originals/transitions/*.glsl`, and un-overridden shipped catalog visuals from `shaders/manifest.json`, and add unit tests in `tools/shader/test-derivative-lint.mjs`.
- [x] 3. Retire all 20 exemptions in `conformance/shaders/derivative-lint.json` (`"known": []`) by switching varying-branch `IMG` to `IMG_BASE` in `memory-tunnel.glsl`, `photo-glass.glsl`, `photo-lens.glsl`, and `photo-topo.glsl`, and using analytic ray-footprint AA in `glyph.glsl`, `spectrum.glsl`, and `terrain.glsl`.
- [x] 4. Fix `imageCapable` metadata in `shaders/manifest.json` for `drift`, `lens`, and `liquid-optics`.
- [x] 5. Update pinned `CATALOG_SHA256_BASE64` and `SOURCE_SHA256_BASE64` digests in `tools/shader/test-android-gles.mjs`.
- [x] 6. Run shader unit tests, `make spdx`, and `openspec validate --all --strict`.
