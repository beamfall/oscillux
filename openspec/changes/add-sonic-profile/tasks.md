<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Tasks

- [x] Owner decisions D1 (server artifact form) and D4 (no model in v1) recorded (CORE-3070,
      2026-12-12: local, offline, open DSP; core runs this WASI command in wazero)
- [ ] Key and mode from accumulated beat-grid chroma, with conformance vectors
- [ ] Whole-file integrated loudness and loudness range (BS.1770 gating), with conformance vectors
- [ ] Log-mel band means, spread, onset rate and pulse clarity, with conformance vectors
- [x] `sonic_profile` and `sonic_vector_v1` with the documented layout and version tag
      (`crates/oscillux-core/src/dsp/vector.rs`; normalisation constants are analytic, the timbre
      reference is pink noise; a corpus fit is a new version)
- [ ] FFI and wasm exports; cross-platform determinism check on the packed vector
- [x] Server-runnable artifact in the release manifest (CORE-3072): `oscillux-sonic.wasm`
      (`profile-v1`, and `vector-v1` from `sonic_vector_v1`); both records are portable WASI tests
