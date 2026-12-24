# governor Specification

## Purpose
The frame-window governor's contract: how the C ABI classifies a window of frame times and
delivery health into hold, demote or promote decisions, while hosts keep the choice of steps.

## Requirements

### Requirement: Host-directed frame-window decisions

Oscillux SHALL expose a separate C ABI to configure, create, record, reset, and destroy a
frame-window governor. It SHALL validate an extensible configuration and provide a default
writer. Record SHALL be allocation-, lock-, and I/O-free. Hosts SHALL own which steps to apply.

#### Scenario: A host records one telemetry window

- **WHEN** a host supplies optional p95 and p99 durations, the current interval, a prospective promotion budget (zero when unavailable), delivery flags, and a monotonic timestamp
- **THEN** the governor returns HOLD, DEMOTE, or PROMOTE, the window's over-budget classification, and the post-record counts of consecutive over-budget windows, consecutive promotion-eligible windows, and stable windows since a change
- **AND** `at_floor` defaults to zero and the host sets it to one when no lower step is available

#### Scenario: Sustained budget pressure

- **WHEN** `p95_ms` (if present) exceeds `0.85 * interval_ms`, `p99_ms` (if present) exceeds `1.05 * interval_ms` (`P99_JITTER_FACTOR`), or `starved` or `dropping` is set
- **THEN** the default governor classifies the window as over budget independently of whether the other percentile is absent, clears the promotion streak, and does not increment `stable_streak`
- **AND** it returns DEMOTE once at least 30 consecutive windows are over budget and `at_floor` is zero

#### Scenario: Sustained pressure with no lower step

- **WHEN** the over-budget streak reaches or exceeds the demotion threshold and the host sets `at_floor` to one
- **THEN** the governor returns HOLD and continues to count over-budget windows
- **AND** it preserves the stable count and the timestamp of the most recent change

#### Scenario: Sustained headroom against the next step

- **WHEN** a window is within budget, a prospective budget exists, and p95 is strictly below 0.60 times that budget
- **THEN** the default governor returns PROMOTE once 300 consecutive windows qualify and at least five seconds have elapsed since creation, reset, or the most recent step
- **AND** p99 is compared with the current interval even when the prospective budget is smaller

#### Scenario: Timing data is missing or a condition breaks

- **WHEN** either percentile is absent and neither the present percentile nor delivery flags are over budget
- **THEN** the governor returns HOLD, marks the sample within budget, clears the promotion streak, and counts the window toward stability

#### Scenario: A step or reset starts a new measurement period

- **WHEN** the governor returns DEMOTE or PROMOTE, or the host resets it
- **THEN** all streak counts clear and the timestamp becomes the new reference for the promotion cooldown

#### Scenario: A host supplies different thresholds

- **WHEN** a host creates a governor with a valid configuration
- **THEN** it uses the supplied demotion and promotion fractions, consecutive-window counts, and promotion cooldown

### Requirement: Per-frame governor handles sustained stalls and damps promotion bounce

The per-frame `Governor` SHALL keep `pause_gap_ms = 250.0` and `promote_refresh_factor = 1.1`
defaults, treat consecutive `[pause_gap_ms, pause_gap_ms * STALL_CEILING_FACTOR)` frames as
slow samples once `stall_streak >= 2` while ignoring isolated hitches and true pauses
(`>= pause_gap_ms * STALL_CEILING_FACTOR`), and apply exponential `promote_backoff_shift`
(max `4`) when demoted during post-promotion probation, decaying the shift when probation expires.

#### Scenario: Sustained stalls demote while isolated hitches and long pauses are ignored

- **WHEN** a single `300 ms` frame or a `>= 1000 ms` pause is recorded
- **THEN** `Governor` ignores it, whereas consecutive `250..1000 ms` frames count as slow samples once `stall_streak >= 2`

#### Scenario: Promotion bounce doubles promotion threshold

- **WHEN** `Governor` demotes during post-promotion probation
- **THEN** `promote_backoff_shift` increments (up to `4`) and decays by `1` when probation expires without demotion
