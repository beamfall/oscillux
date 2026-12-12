<!-- SPDX-License-Identifier: AGPL-3.0-only -->
## ADDED Requirements

### Requirement: Offline sonic profile

Oscillux SHALL provide `sonic_profile(pcm, sample_rate, channels)` that analyses a whole decoded
file and returns tempo with confidence, key, mode and key strength, integrated loudness, loudness
range, log spectral centroid and spread, spectral flux, onset rate, stereo width, pulse clarity and
log-mel band means. The same input SHALL give bit-identical output on every supported platform.

#### Scenario: Conformance vector

- **WHEN** a conformance input file is analysed
- **THEN** every feature matches the committed expected value within the documented tolerance

#### Scenario: Silence

- **WHEN** the input is digital silence
- **THEN** the profile reports zero tempo and key confidence and does not fail

### Requirement: Versioned similarity vector

Oscillux SHALL provide `sonic_vector_v1(profile)` returning a fixed-length float32 vector whose
layout, normalisation constants and weights are documented under version 1. Components SHALL be
centred on the published population constants so that cosine similarity spans [-1, 1]. Changing the layout SHALL require a new version.

#### Scenario: Packed vector conformance

- **WHEN** a conformance profile is packed
- **THEN** the vector equals the committed expected bytes

### Requirement: Tempo and key encoding

In the similarity vector, tempo SHALL be octave-folded and key SHALL be placed on the circle of
fifths, each as a (cos, sin) pair, so that half or double tempo and relative major or minor keys
lie close together.

#### Scenario: Half tempo stays close

- **WHEN** two otherwise identical profiles differ only by tempo 120 and 60 BPM
- **THEN** their tempo components are equal

#### Scenario: Relative keys share an angle

- **WHEN** two otherwise identical profiles differ only by a major key and its relative minor
- **THEN** their key angle components are equal and only the mode component differs

### Requirement: Server-runnable sonic analysis command

Oscillux SHALL ship `oscillux-sonic.wasm`, a `wasm32-wasip1` command that reads interleaved
little-endian `f32` PCM on stdin and, for `profile-v1 --rate HZ --channels N`, writes the sonic
profile as 32 little-endian binary64 values in the documented order; for `vector-v1` it writes
`sonic_vector_v1` of the same profile as 32 little-endian binary32 values. The release manifest SHALL
list it with its SHA-256 and size, and the licence and notice texts SHALL ship beside it.

#### Scenario: Same bytes on every target

- **WHEN** the committed fixture excerpt is analysed on the host, on wasm32-wasip1 with the
  shipped code generation, and on the Apple and Android platform-gate targets
- **THEN** every run produces the committed record bits

#### Scenario: Unanalysable input

- **WHEN** stdin is not a whole number of samples, or the input is under 0.5 s, below 16 kHz or
  has no channels
- **THEN** the command writes no record and exits with status 1
