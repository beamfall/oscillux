## ADDED Requirements

### Requirement: Own capture resources throughout setup

The web host SHALL retire acquired tracks and partial connections on setup failure.

#### Scenario: Module loading fails

- **WHEN** the worklet fails to load after microphone permission succeeds
- **THEN** all acquired tracks stop and the previous source remains available

### Requirement: Bound file playback work

The reference hosts SHALL bound audio allocations and reject unsupported frame counts before narrowing them. The web host SHALL bound synchronous analysis after a playback gap.

#### Scenario: A hidden tab returns

- **WHEN** callbacks resume after a minute of continuous audio
- **THEN** analysis resumes near the audible position with bounded warm-up and lyrics follow that position

#### Scenario: File exceeds supported capacity

- **WHEN** the decoded frame count exceeds the host's representable or supported capacity
- **THEN** opening fails with an actionable error before allocating a second full copy

### Requirement: Measure complete web frames

The web host SHALL include presentation work in the GPU timing used to adapt quality.

#### Scenario: Steady rendering with GPU timers

- **WHEN** a visual runs without a switch
- **THEN** the governor receives a completed sample through the end of composition
