<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Add an offline sonic profile and a versioned similarity vector

Ticket: CORE-3071 (server artifact: CORE-3072; owner decisions: CORE-3070). Host side: Beamfall
core OpenSpec change `core-1974-sonic-similarity`.

## Why

Hosts want "sonically similar" lists and similarity-ordered mixes built from audio analysis, on
the user's own machine, without telemetry. Audio analysis belongs in Oscillux (ADR-0228), and the
vector it produces must be identical on every host and platform so a server and its clients agree.
Oscillux already analyses whole files for the beat grid (tempo, local tempo, per-frame chroma,
meter) and measures loudness, width, centroid and flux per block, but has no key estimate, no
whole-file integrated loudness, no timbre summary and no fixed-length vector to compare.

## What changes

- `sonic_profile(pcm, sample_rate, channels)` analyses a whole decoded file offline and returns
  named features: tempo and its confidence, key, mode and key strength (chroma key-profile
  correlation), integrated loudness and loudness range (BS.1770 gating), log spectral centroid and
  spread, spectral flux, onset rate, stereo width, pulse clarity and about 19 log-mel band means.
- `sonic_vector_v1(profile)` packs a profile into a fixed-length float32 vector (about 32 values):
  each feature z-scored with fixed population constants, tempo octave-folded and key placed on the
  circle of fifths as (cos, sin) pairs, per-group weights. The layout carries a version tag; a new
  layout is a new version, never a silent change.
- Both are exposed through `oscillux-ffi` and the wasm package, with conformance vectors for every
  feature and for the packed vector.
- A server-runnable artifact (form per owner decision D1: a WASI module or a CLI reading PCM on
  stdin) is built and checksummed in the release manifest (CORE-3072).

## Non-goals

- Learned embeddings or shipped model weights (owner decision D4).
- Storage, scheduling, nearest-neighbour search or UI: hosts own those.
- Real-time use: this is an offline whole-file analysis.
