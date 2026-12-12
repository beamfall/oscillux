<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Tasks

- [ ] Owner decisions D1 (server artifact form) and D4 (no model in v1, reference corpus for the
      normalisation constants) recorded (CORE-3070)
- [ ] Key and mode from accumulated beat-grid chroma, with conformance vectors
- [ ] Whole-file integrated loudness and loudness range (BS.1770 gating), with conformance vectors
- [ ] Log-mel band means, spread, onset rate and pulse clarity, with conformance vectors
- [ ] `sonic_profile` and `sonic_vector_v1` with the documented layout and version tag
- [ ] FFI and wasm exports; cross-platform determinism check on the packed vector
- [x] Server-runnable artifact in the release manifest (CORE-3072): `oscillux-sonic.wasm`
      (`profile-v1`); a `vector-v1` format follows `sonic_vector_v1`
