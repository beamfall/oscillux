<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Visual defaults

## ADDED Requirements

### Requirement: Corallo native visual

The catalog SHALL include a portable, audio-reactive coral reef Visual adapted from the
MIT-licensed `Corallo Vivo` MilkDrop preset. It SHALL use Oscillux's fixed input vocabulary,
compile to the four shader targets, and declare a safety manifest and reduced-motion behavior.

#### Scenario: Audio and silence

- **WHEN** the Visual renders with changing spectral input
- **THEN** its reef and ring respond without requiring the MilkDrop runtime or source waveform
- **WHEN** spectral input is silent
- **THEN** it remains a legible, non-flashing reef image

#### Scenario: Reduced motion

- **WHEN** the host enables reduced motion
- **THEN** reef and ring motion stays within the existing Oscillux limits
