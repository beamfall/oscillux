<!-- SPDX-License-Identifier: AGPL-3.0-only -->
## ADDED Requirements

### Requirement: Musical composition and scalable rendering

Oscillux SHALL preserve visual IDs, palette overrides and safety limits while giving the nine recomposed scenes distinct foreground subjects. Detail reduction SHALL preserve the main subject.

#### Scenario: Artwork and mobile framing
- **WHEN** a single cover is displayed in landscape or portrait
- **THEN** Drift magnifies a recognisable crop, Gallery shows a primary print, and Curtain and Particles break up the edges without a regular high-contrast grid

#### Scenario: Musical articulation
- **WHEN** a track moves from quiet to a strong pulse
- **THEN** Helix lights paired strands, Ink opens plumes, Lens bends stars and Plasma flexes a ribbon
- **AND** Seismograph scrolls independent spectrum traces using elapsed time

#### Scenario: Large render targets
- **WHEN** expensive scenes run on a large display with a limited frame budget
- **THEN** the renderer can reduce secondary detail or internal render size while retaining the composition and output aspect ratio
