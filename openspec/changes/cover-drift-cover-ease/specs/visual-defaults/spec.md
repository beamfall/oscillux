<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Visual defaults

## ADDED Requirements

### Requirement: Cover Drift eases to a new cover

`cover-drift` SHALL blend its output with the previous frame by an exponential approach whose time
constant is `2 * u.trailDecay` seconds (default `trailDecay` 0.4), independent of frame rate, so a
change of the image input moves the colours over seconds instead of in one frame. It SHALL apply no
blend when `u.trailDecay` is 0, which is the Reduce Motion value.

#### Scenario: Track change

- **WHEN** the image input changes between two frames at `trailDecay` 0.4
- **THEN** the first frame after the change is within a few percent of the previous frame and the
  colours reach the new cover's within about four seconds

#### Scenario: Reduce Motion

- **WHEN** `u.trailDecay` is 0
- **THEN** the new cover's colours appear on the first frame after the change
