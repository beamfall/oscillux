<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Tasks: present pass post-chain parity

## 1. Shader & Wrappers

- [x] 1.1 Add aspect-corrected `presentVignette` on `pu.post1.y` before temporal damping and `presentContrast` in `shaders/present/present.glsl`
- [x] 1.2 Extend `presentPost` with `vignette` and export `presentBloom` and `presentPostFromVisual` in `tools/shader/present.mjs`
- [x] 1.3 Export `vignetteFactor` and `bloomKnee` and wire optional `vignette` in `presentPixel` in `tools/shader/present-model.mjs`
- [x] 1.4 Use `presentBloom` in `tools/shader/present-v2-check.mjs`

## 2. Verification & Docs

- [x] 2.1 Add unit/model/shader checks in `tools/shader/test-present-v2.mjs`
- [x] 2.2 Document `post1.y`, `presentBloom`, and `presentPostFromVisual` in `docs/shader-toolchain.md`

## 3. Close

- [ ] 3.1 Verify CI `shader-tools` / `make gate` on the exact head
- [ ] 3.2 Archive this change (`openspec archive present-post-parity`)
