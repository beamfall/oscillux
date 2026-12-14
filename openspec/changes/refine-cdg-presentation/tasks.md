<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Tasks: refine CD+G presentation

- [x] 1.1 Refine `crates/oscillux-core/src/cdg/present.rs` (slope-aware Scale2x, `EDGE_THRESHOLD = 128`, doubled `[1, 2, 1]` shadow, 2x3 CD+G edge feather, ambient dark stage, transparent-table backdrop keying)
- [x] 1.2 Refine `shaders/cdg/cdg-composite.glsl` (analytical edge-aware anti-aliased sampling + soft drop shadow under the contrast halo)
- [x] 1.3 Update `conformance/cdg-present/README.md`, `tools/cdg-present-vectors.py`, and regenerate `conformance/cdg-present/*.expect`
- [x] 1.4 Add regression tests in `crates/oscillux-core/tests/cdg_present.rs` and verify `make gate` checks
