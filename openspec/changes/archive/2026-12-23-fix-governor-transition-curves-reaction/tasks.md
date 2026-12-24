<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Tasks

- [x] Create OpenSpec change `fix-governor-transition-curves-reaction`.
- [x] Update `WindowGovernor`, `tools/window-governor-vectors.py`, `conformance/window-governor/reference.json`, and `window_governor_ffi.rs`.
- [x] Update `Governor` in `governor.rs` and `tools/shader/governor.mjs` with regression tests.
- [x] Update `TransitionScheduler` across Rust, Python, JS, Swift, and `conformance/transition/reference.json`.
- [x] Update `Curves` envelope validation and circular wrap smoothing in `curves.rs`.
- [x] Update `ReactionSampler`, FFI v1/v2 `OscilluxReactionConfig`, `oscillux.h`, `abi-snapshot.txt`, WASM runtime, and `conformance/reaction/vectors.json`.
- [x] Run full verification suite and commit on `core-5081/governor-transition-reaction`.
