<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Spatial-pattern photosensitivity vectors

Conformance fixtures for `tools/shader/limiter-pattern.mjs`, run by `tools/shader/test-pattern.mjs`
as part of `make shader-test`.

`vectors.json` defines 11 deterministic frame generators (`480 x 270`, corresponding to a
`160 x 90` 10-degree field window at `16 px/deg` horizontally, `9 px/deg` vertically, and
`~11.08 px/deg` diagonally) covering safe steady/gradient inputs, sub-pair
or low-contrast stripes, dangerous periodic gratings in all four scan orientations
(`vertical`, `horizontal`, `diag45`, `diag135`, plus `checkerboard`), sub-threshold spatial area,
and full-frame white noise.
