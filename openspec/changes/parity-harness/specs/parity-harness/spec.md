<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Parity harness

## ADDED Requirements

### Requirement: Host-agnostic capture manifest

Oscillux SHALL define the `visual-capture.v1` manifest as a JSON schema that every host's capture
validates against, naming the host and its commit, the Oscillux commit, GPU, driver, refresh
rate, resolution, visual, tier, rung, track id and sha256, every frame's PNG sha256, per-second
general and red flash counts, p50, p95 and p99 GPU ms, black and frozen frame counts and the
Reduce Motion state.

#### Scenario: A manifest missing a required field

- **WHEN** the analyzer reads a manifest without the GPU name
- **THEN** it reports the schema error and exits non-zero without judging the frames

#### Scenario: A frame that does not match its recorded hash

- **WHEN** a PNG's sha256 differs from the one its manifest records
- **THEN** the analyzer reports the frame and exits non-zero

### Requirement: Flash analysis on both geometries

The analyzer SHALL count large-area general and red transitions of the captured frames with the
pixel auditor on the WCAG 2.3.1 field window (a third by a third of the frame) and on the
ITU-R BT.1702 displayed-screen area (the whole frame), report them separately, and fail R5 when
either geometry exceeds 6 general transitions (3 flashes) in any 1 s window or shows any red
transition.

#### Scenario: Planted 3 Hz red flashing

- **WHEN** the frames alternate a full-frame saturated red and black at 3 Hz for 2 s
- **THEN** the analyzer reports more than 0 red transitions a second and fails R5

#### Scenario: A clean sequence

- **WHEN** the frames show a slow, small moving gradient
- **THEN** the analyzer reports 0 general and 0 red transitions and passes R5

### Requirement: Reference parity

The analyzer SHALL compare each captured frame with the reference frame of the same visual and
index and fail R3 when the mean absolute channel difference exceeds the calibrated mean
tolerance or the share of channel values differing by more than 16/255 exceeds the calibrated
share. The reference set SHALL regenerate byte-identically on the host that recorded it.

#### Scenario: A frame within tolerance

- **WHEN** a frame differs from its reference by 1/255 on every channel
- **THEN** R3 passes for that frame

#### Scenario: A frame from another visual

- **WHEN** a frame differs from its reference by more than 16/255 on more than the calibrated
  share of channel values
- **THEN** R3 fails and names the frame

### Requirement: Black, frozen and Reduce Motion frames

The analyzer SHALL count black frames and frozen frames (identical to the frame before) outside
the transitions the manifest declares and fail R7 when any remain, and SHALL fail R6 when
Reduce Motion is on and, after its declared settle bound, the frames show any large-area
general or red transition.

#### Scenario: A frozen frame outside a transition

- **WHEN** one frame repeats the frame before it outside any declared transition
- **THEN** R7 fails and reports one frozen frame

#### Scenario: Reduce Motion on with a strobe after the bound

- **WHEN** Reduce Motion is on from frame 0 and the frames strobe after the settle bound
- **THEN** R6 fails
