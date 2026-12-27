<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# MilkDrop import

## ADDED Requirements

### Requirement: Curated preset compilation

Oscillux SHALL compile a supported subset of .milk files offline into a versioned,
inspectable representation of frame, pixel, waveform and shader programs. Unsupported
features SHALL produce a diagnostic before preview. The first fixture is Corallo Vivo.

#### Scenario: Imported audio response

- **WHEN** the same input sequence is replayed after reset
- **THEN** the imported equations reproduce the same envelope and trigger sequence
- **AND** the stereo point equations respond to their respective input channels

#### Scenario: Preview

- **WHEN** a supported preset is compiled
- **THEN** the preview uses its programs for feedback, waveform geometry and display
- **AND** an unsupported equation function is rejected with its source location
