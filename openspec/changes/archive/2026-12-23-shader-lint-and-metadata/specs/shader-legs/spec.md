<!-- SPDX-License-Identifier: AGPL-3.0-only -->
## ADDED Requirements

### Requirement: Zero-exemption derivative hygiene

`tools/shader/derivative-lint.mjs` SHALL enforce zero exemptions (`"known": []` in
`conformance/shaders/derivative-lint.json`) across `shaders/library.glsl`,
`shaders/originals/common.glsl`, `shaders/originals/visuals/*.glsl`,
`shaders/originals/transitions/*.glsl`, and all un-overridden shipped catalog visuals in
`shaders/manifest.json`. Varying-branch image reads SHALL use `IMG_BASE` and varying-branch
antialiasing SHALL use analytic ray-footprint widths rather than implicit derivatives.

#### Scenario: Expanded lint passes with zero exemptions

- **WHEN** `node tools/shader/derivative-lint.mjs` runs on the checkout
- **THEN** it checks library, common, originals visuals, transitions, and un-overridden catalog
  visuals and exits 0 with 0 known exemptions

### Requirement: Image-capable metadata alignment

A manifest visual SHALL set `imageCapable: true` only when `imageInput` is `true` and the visual
supports image input.

#### Scenario: Catalog imageCapable matches imageInput

- **WHEN** `shaders/manifest.json` is inspected for `drift`, `lens`, and `liquid-optics`
- **THEN** `drift` (`imageInput: true`) has `imageCapable: true`, and `lens` and `liquid-optics`
  (`imageInput: false`) do not set `imageCapable: true`
