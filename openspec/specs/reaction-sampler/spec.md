# reaction-sampler Specification

## Purpose
How the reaction sampler's beat follower tracks a reference tempo and a host beat clock: the output
rate slews toward the reference, phase error closes by a bounded slewed correction, and a newly set
beat clock is taken at the next sample, which `conformance/reaction/vectors.json` pins.

## Requirements

### Requirement: Beat follower rate never steps

Between resyncs, the reaction sampler's output beat phase SHALL advance at a rate that slews
towards the tracker's tempo, with the phase error closed by a slewed correction of at most 15% of
that rate. A change of reference tempo or phase SHALL then bend the output's speed over several
frames and never step it from one frame to the next. A residual phase error under 1e-9 beats
SHALL be taken exactly unless that moves the phase backwards.

#### Scenario: Tracker tempo flips

- **WHEN** a tracked reference flips between two tempos while the sampler is sampled at 60 Hz
- **THEN** the output beat phase only moves forward, and its per-frame advance changes by a few
  percent per frame at most, never by a factor of two

#### Scenario: Steady known clock

- **WHEN** a host beat clock at 120 BPM is sampled at 60 Hz for 10 s
- **THEN** the output wraps exactly 20 times, and the beat pulse peaks at each beat

#### Scenario: Replacement clock half a beat away

- **WHEN** a host replaces the beat clock with one half a beat away
- **THEN** the output phase does not jump; it converges over the following frames at no more
  than 15% above or below its rate

### Requirement: Beat count follows wraps and a newly set host clock

`beat_count` SHALL count output wraps and SHALL not decrease between resyncs. A newly set host
beat clock SHALL set the output rate and move the output by whole beats within half a beat while
the phase slews. Without a host clock, a resync SHALL keep the tracker's phase at the whole beat
nearest the reached position, never behind the prior output.

#### Scenario: Replacement clock at another tempo

- **WHEN** a host replaces a 120 BPM clock with a 60 BPM clock of the same origin after 2 s
- **THEN** the next sample reports the new clock's beat 2, and the count then only goes up by
  one at each wrap, reaching 10 at 10 s

#### Scenario: Tracker resync after dropout never loses a beat

- **WHEN** the tracker drops out and later resumes while the output advances near or past a beat
  boundary
- **THEN** the resynchronised output keeps the tracker's fractional phase, selects the whole beat
  nearest the position reached at its previous rate, and never lands behind the prior output

### Requirement: Beat follower holds small backward sample-time steps

When a follower state exists and sample target time steps backwards by at most `100` ms without
a pending resync flag or a newly set host clock targeting an earlier time, the beat follower
SHALL hold its output state unchanged. Steps back over `100` ms or jumps forward over `500` ms
SHALL still resynchronise.

#### Scenario: Backward clock jitter holds while larger seeks resynchronise

- **WHEN** the sampler samples backwards by up to 100 ms relative to the follower's last sample
  time under steady tracking or a steady clock
- **THEN** the follower holds its previous beat count, phase, and rate unchanged, while a step
  back larger than 100 ms or forward jump over 500 ms resynchronises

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
