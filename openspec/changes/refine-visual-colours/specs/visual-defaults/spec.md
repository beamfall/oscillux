<!-- SPDX-License-Identifier: AGPL-3.0-only -->
## ADDED Requirements

### Requirement: Scene-specific colour defaults

The release set SHALL apply individual palette defaults without modifying the shared palette table. Ink and Plasma SHALL retain visible colour in low light. Vinyl and Waveform SHALL limit the intensity of their overlapping highlights at source. Existing palette selection and flash controls SHALL remain available.

#### Scenario: Resolved colours
- **WHEN** a host loads the release defaults
- **THEN** Disco Floor uses rose gold and Bloom uses abyss, while an explicit host palette still takes precedence

#### Scenario: Shadow and highlight separation
- **WHEN** the four lighting changes are rendered with the same frame times, beat and artwork as the previous release under neutral presentation
- **THEN** Ink and Plasma reduce near-black coverage and Vinyl and Waveform reduce near-white coverage in the matched comparison
- **AND** the changed release visuals retain the existing loud-input safety checks
