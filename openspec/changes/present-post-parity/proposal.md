<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Present pass post-chain parity: vignette and per-visual bloomThreshold

Follow-up to `openspec/changes/present-pass-v2/` (CORE-0108, CORE-1507).

## Why

The visual manifest (`shaders/manifest.json`) and bundled leg catalogs (`catalog.json`,
`AndroidGlesShaders.kt`) already declare per-visual `bloomThreshold` and `vignette` tuning inside
each visual's `post` block, while `present.glsl` still ignores `vignette` (`post1.yzw` are unused
zeros) and `tools/shader/present.mjs` only packs `post0`/`post1` without a `BloomBlock` threshold
helper or manifest-post adapter. Closing those two gaps lets every host apply the full `post`
block cleanly without per-host reimplementation or changing the 368-byte `PresentBlock` ABI.

## What Changes

- Define `pu.post1.y` in `shaders/present/present.glsl` as the radial edge vignette strength in
  `[0, 1]` (0 keeps the frame unchanged, preserving existing hosts that pass `[frame, 0, 0, 0]`).
- Apply `presentVignette(vUV, aspect, pu.post1.y)` in display-linear space after desaturation and
  before temporal damping and text-region contrast holding (`presentContrast`), so text-region
  contrast bounds still hold at the frame edges.
- Extend `presentPost` in `tools/shader/present.mjs` with an optional `vignette` parameter
  (`post1.y`) and add `presentBloom` (packing `BloomBlock` with clamped `threshold` in `[0, 4]`)
  and `presentPostFromVisual` (converting a manifest `post` object + host flags into
  `{ post, bloomThreshold }`).
- Add `vignetteFactor` and `bloomKnee` to `tools/shader/present-model.mjs` and test them in
  `tools/shader/test-present-v2.mjs`.

## Non-goals

- Does not change the 368-byte `PresentBlock` size, bindings, or C ABI v1 structures.
- Does not change default host rendering in `hosts/web/host.js` or `hosts/apple/Sources/Renderer.swift`.

## Failure Modes, Acceptance Evidence & Rollback

- Failure modes: vignette applied after `presentContrast` could push corner text below its dark
  contrast floor (prevented by running before `PRESENT_HIST` and `presentContrast`); `sin()` or
  non-aspect-corrected radii would cause GPU drift or oval vignetting (prevented by matching
  `presentAberrated`'s aspect-normalized `r2`).
- Evidence: `node tools/shader/test-present-v2.mjs`, Metal + GLSL compilation of `present.glsl` /
  `bloom.glsl` in CI `shader-tools`.
- Rollback: revert this change; `post1.y` defaults to `0`, so callers without `vignette` see zero
  change.
