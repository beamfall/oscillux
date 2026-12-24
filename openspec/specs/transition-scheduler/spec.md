# transition-scheduler Specification

## Purpose

When a visual transition starts, waits and advances against the music clock, including after seeks
and drops in beat confidence, so that every host switches visuals at the same moment.

## Requirements

### Requirement: TransitionScheduler handles backward seeks, confidence dips, and waiting silence

`TransitionScheduler::update` SHALL shift any active schedule and auto-advance `anchor` by
`delta = t - prev` on backward seeks (`t < prev`), release `STATE_WAITING` to `QUANTISE_NONE`
after `UNCONFIDENT_WAIT_GRACE_SECONDS` (`0.5 s`) without a confident beat, and retain
`last_confident_bar` across brief confidence dips while banking `carried_bars` when `bar` changes.

#### Scenario: Backward seek shifts active schedule and anchor

- **WHEN** `update` receives a `time_seconds` earlier than `last_time`
- **THEN** the active schedule timestamps, `anchor`, and `waiting_unconfident_since` shift by `t - prev`

#### Scenario: Waiting state releases after unconfident grace period

- **WHEN** the scheduler remains in `STATE_WAITING` with `quantise != QUANTISE_NONE` for at least `0.5 s` without a confident beat
- **THEN** it transitions to `STATE_BLENDING` at `t` with `quantise = QUANTISE_NONE` preserving blend duration
