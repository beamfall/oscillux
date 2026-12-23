<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# reaction-sampler Specification Delta

## ADDED Requirements

### Requirement: Separate beat latency avoids double-compensating V4 tracker

`ReactionConfig` SHALL include `beat_latency_ms` (extending `CONFIG_SIZE` to `104` bytes while
preserving `CONFIG_SIZE_V1 = 96` byte FFI caller compatibility), `AnalysisLatency` SHALL carry
`beat_ms` (`3.0` for V4 while keeping `analysis_ms = 7.7`), and `accept` SHALL use
`m - beat_latency_ms` for `Reference.origin_ms` and `m - analysis_latency_ms` for onset
phase-lock.

#### Scenario: V4 configuration uses separate beat latency

- **WHEN** `ReactionConfig::for_dsp(DSP_BEHAVIOR_V4, 48_000)` is constructed
- **THEN** `analysis_latency_ms` is `7.7` and `beat_latency_ms` is `3.0`

### Requirement: Backward seeks reset queued transient consumption and tempo is bounded

`ReactionSampler` SHALL cap `tempo_bpm <= MAX_TEMPO_BPM` (`1000.0`) in both tracker beats and
host beat clocks, and SHALL reset `transient_done = 0` alongside clearing peaks when a backward
seek exceeds `HOLD_BACK_MS`.

#### Scenario: Backward seek re-arms queued transients

- **WHEN** `sample` seeks backwards by more than `HOLD_BACK_MS`
- **THEN** `transient_done` resets to `0` so queued transient hops are re-evaluated on subsequent forward samples
