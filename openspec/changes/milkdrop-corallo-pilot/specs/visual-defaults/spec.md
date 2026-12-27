<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Visual defaults

## ADDED Requirements

### Requirement: Corallo visual parity

The catalog SHALL include a portable Corallo Visual derived from the MIT-licensed
Corallo Vivo MilkDrop preset. With identical decoded PCM and frame times, it SHALL preserve
the source's feedback-grown reef, multi-scale shading, colour aging and stereo waveform
rings closely enough to pass a pinned visual comparison. A spectral-only or stateless
approximation SHALL NOT be accepted as parity.

#### Scenario: Reference comparison

- **WHEN** the source preset and Oscillux render pinned synthetic stereo audio and timeline
- **THEN** their captures meet documented colour, structure and motion tolerances
- **AND** selected matching frames receive independent visual review

#### Scenario: Client parity

- **WHEN** the same fixture runs on each Beamfall client that ships this Visual
- **THEN** its visual-capture result meets the Oscillux reference tolerances and safety limits

#### Scenario: Silence and unavailable analysis

- **WHEN** PCM is silent or unavailable
- **THEN** Corallo uses a documented stable fallback without inventing waveform response

#### Scenario: Reduced motion

- **WHEN** the host enables reduced motion
- **THEN** Corallo meets the existing visual-capture motion and flash ceilings
