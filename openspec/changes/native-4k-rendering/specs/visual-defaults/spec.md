<!-- SPDX-License-Identifier: AGPL-3.0-only -->
## ADDED Requirements

### Requirement: Native rendering performance evidence
The original scenes SHALL retain their musical timing, framing, palette selection
and safety limits when optimised for a 60 Hz native display.

#### Scenario: Native resolution comparison
- **WHEN** a visual is measured at native 3840 by 2160
- **THEN** all scene pixels are rendered on each step at the top quality setting
- **AND** the measurement distinguishes shader throughput from playback cadence

#### Scenario: Beat and flight continuity
- **WHEN** a track crosses a beat or a 32-beat cycle boundary
- **THEN** flight position follows the integrated speed profile and the scene continues to respond to the current audio
