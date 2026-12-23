<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# HDR output

## ADDED Requirements

### Requirement: SDR output is unchanged

The present pass compiled without the HDR option SHALL have the same outputs, bindings and result
as before the option existed.

#### Scenario: A host without HDR

- **WHEN** a host compiles the present pass without the HDR option
- **THEN** the pass writes the presented colour and the history only
- **AND** the presented colour does not depend on `post1.z`

### Requirement: Highlight stays within the headroom

The composed frame SHALL equal the limiter's output, in linear light, wherever the highlight is
zero, and no channel SHALL exceed the headroom.

#### Scenario: Headroom of one

- **WHEN** the headroom is 1 or less, or reduced motion is on
- **THEN** the highlight is zero everywhere

#### Scenario: A very bright pixel

- **WHEN** a scene pixel is far above SDR white and the headroom is 4
- **THEN** its brightest channel is above 1 and at most 4

### Requirement: Limiter dimming dims the highlight

The highlight at a pixel SHALL scale with the luminance the limiter left there relative to the
luminance the present pass wrote.

#### Scenario: A held pixel

- **WHEN** the limiter outputs half the luminance the present pass wrote
- **THEN** the highlight is at most half of what it would have been

### Requirement: Highlight rise is bounded

The highlight SHALL be split into 32 by 18 overlapping parts whose weights sum to 1 at every pixel.
The mean highlight luminance of each part SHALL rise by at most 0.2 SDR white per second, at any
frame rate, and MAY fall at any rate. The mean SHALL count every pixel of the composed frame.

#### Scenario: A strobing highlight

- **WHEN** a highlight switches between zero and full on alternate frames for one second
- **THEN** no part completes more than two pairs of opposing changes of 0.1 SDR white or more

#### Scenario: Thin moving lights

- **WHEN** lights one pixel wide move across a frame with more pixels than the demand target
- **THEN** the light summed from the composed pixels stays within what each part allows

#### Scenario: First frame

- **WHEN** there is no history
- **THEN** the highlight rises from zero

### Requirement: Average highlight is capped

The mean highlight luminance over the frame SHALL settle at or below 0.1 SDR white.

#### Scenario: A bright field

- **WHEN** the whole frame stays far above SDR white
- **THEN** the mean highlight stays at or below 0.1 SDR white

### Requirement: Text and saturated reds get no highlight

The highlight SHALL be zero inside every overlay region and wherever the host layer covers or
changes the picture, whatever the layer's colour, and SHALL fade to zero before the red share
`R / (R + G + B)` reaches 0.8.

#### Scenario: Lyrics over a bright scene

- **WHEN** a light-text region covers part of a scene far above SDR white
- **THEN** every pixel in the region equals the SDR output

#### Scenario: White lyrics over a white scene

- **WHEN** the host layer paints the colour the picture already has
- **THEN** every pixel the layer covers equals the SDR output
