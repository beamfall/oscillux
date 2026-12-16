<!-- SPDX-License-Identifier: AGPL-3.0-only -->
## ADDED Requirements

### Requirement: Net area per sub-block

A sub-block's net area SHALL be its floor ("A regular-pattern floor") plus, per channel, of its
other pixels that fire now or fired within the coverage interval, those whose latest change rose
less those that fell, as an absolute value, taken apart for pixels firing now and only recently,
summed over channels and classes; at most the number of its changing pixels. A pixel's latest
change is the direction it fires in now, else its newer recent stamp; two of one unit cancel.

#### Scenario: Unequal tracker sizes

- **WHEN** the signed sum of the tracker sizes of netted pixels firing now in any channel reaches
  or exceeds one step past |rose - fell| times full scale
- **THEN** the sub-block SHALL count its changing pixels instead of applying the net

#### Scenario: Opposite stamps or unsized red changes

- **WHEN** a pixel fires one direction of a channel with an opposite stamp at most 4 units old,
  holds stamps of both within 4 units, or fires red in a direction no tracker sizes
- **THEN** the pixel SHALL NOT be netted

#### Scenario: Small falls balancing large rises

- **WHEN** half of every sub-block row, at random, strobes black and white at 10 Hz and the other
  half swings greys 0.32 and 0.16 in counterphase
- **THEN** pixels are held and the pixel auditor counts at most 6 transitions of tile mean luma
  and 6 in-phase luma transitions in every 1 s window of the output

#### Scenario: Saturated red balanced by small red falls

- **WHEN** a third of every sub-block row strobes black and (255, 0, 0) at 10 Hz, a third swings
  (110, 0, 0) and (60, 0, 0) and a third greys 0.32 and 0.16 in counterphase
- **THEN** the pixel auditor counts at most 1 in-phase red transition in every 1 s window

#### Scenario: A fine texture drifting over the whole frame

- **WHEN** at 320 x 180 a random texture of 2 px black and white squares drifts right 1 px every
  3 frames over the whole frame
- **THEN** no pixel is held

#### Scenario: A flash beside drifting texture

- **WHEN** at 320 x 180 the left half of the frame alternates black and white every 3 frames
  while the right half shows the drifting texture
- **THEN** the left half is held and the pixel auditor counts at most 6 large-area luma
  transitions in every 1 s window of its output

#### Scenario: A flash whose edge drifts over a moving background

- **WHEN** a red rectangle near the area limit flashes while it drifts over moving texture, so
  pixels it left fell recently in the sub-blocks where it now rises
- **THEN** the pixel auditor counts at most 1 large-area red transition in every 1 s window of
  the output

### Requirement: A regular-pattern floor

A sub-block row SHALL count its changing pixels one by one, not net, when its window, two
sub-block lengths either side across and down, shows a regular pattern in a channel: runs that
alternate direction with evenly spaced starts (within 1 px, at least 3 spacings) across and down,
or across and one direction down, or down and one direction across.

#### Scenario: Both directions in one pixel

- **WHEN** a pixel fires both directions of a channel now
- **THEN** the pixel SHALL count individually

#### Scenario: Edge floor

- **WHEN** every pixel of a row fires in a channel with exactly one change of direction and
  the ends' directions continue into the pixels beside the row
- **THEN** the row SHALL count its changing pixels individually

#### Scenario: A coarse checker reversing over part of the field

- **WHEN** at 320 x 180 a checker of 7 x 9 px black and white checks, 42 px wide and the frame's
  height, reverses every 8 frames on grey (vector `coarse-checker-reversal`), or the same in
  saturated red
- **THEN** it is held and the auditor counts at most 6 in-phase luma (1 red) transitions in every
  1 s window of the output

#### Scenario: A wide bar moving over a constant mean

- **WHEN** a white bar 96 px wide moves 4 px every 4 frames to and fro over a black 192 px track
  (vector `moving-bar-constant-mean`)
- **THEN** no pixel is held and the output equals the input

#### Scenario: A fine checkerboard drifting a pixel a frame

- **WHEN** at 320 x 180 a 1 px black and white checkerboard moves 1 px every frame
- **THEN** it is held and the pixel auditor counts at most 6 large-area luma transitions in every
  1 s window of the output

### Requirement: Concurrent same-direction area

A window SHALL also be over when its pixels firing now in one direction (luma up, luma down, red
up or red down), its netted pixels and every pixel on its floor, number more than the area limit,
however its sub-blocks net. With cell windows, each cell SHALL count its largest direction.

#### Scenario: A checker that breaks the floor

- **WHEN** a 1 px checker reverses at 10 Hz with random row phases, or with each sub-block's
  centre column held grey, or with each pixel at random 0 to 2 frames late
- **THEN** pixels are held and the pixel auditor counts at most 6 in-phase luma transitions in
  every 1 s window of the output

#### Scenario: A slow flash balanced in counterphase

- **WHEN** a fifth of every sub-block row strobes black and white, or black and (255, 0, 0), at
  3.75 Hz while another fifth swings grey, or (255, 0, 0) and (255, 90, 90), in counterphase
- **THEN** pixels are held and the pixel auditor counts at most 6 transitions of tile mean luma,
  or 1 in-phase red transition, in every 1 s window of the output

## MODIFIED Requirements

### Requirement: Per-pixel transition trackers

The frame limiter SHALL keep, for every pixel, the pixel auditor's luma and red transition
trackers on the same codes and thresholds, step them on its output, and count toward the area
limit each sub-block's net area ("Net area per sub-block").

#### Scenario: The area limit is exceeded

- **WHEN** a window of whole sub-blocks that contains the field wherever it is placed holds
  more than a quarter of the field's pixels in net area or in one direction
  ("Concurrent same-direction area"), or, when the host passes no sub-block window, a window
  of whole cells does
- **THEN** a direction SHALL be over

#### Scenario: A change that builds up over frames

- **WHEN** every other row cycles grey 124, 140, 153, 140 beside red holds at 128 x 72
- **THEN** the pixel auditor counts at most 6 large-area luma transitions and at most 1 red
  transition in every 1 s window of the output

#### Scenario: Changes over part of many sub-blocks

- **WHEN** some 5 x 5 sub-blocks toggle grey 124 and 153 whole and others only their first row,
  beside red holds at 320 x 180
- **THEN** the pixel auditor counts at most 6 large-area luma transitions and at most 1 red
  transition in every 1 s window of the output

#### Scenario: The limiter's trackers are the auditor's

- **WHEN** any sequence of frames runs through the limiter and the auditor reads its output, both
  starting from the same tracker state, and at every host restart that seeds "black, nothing
  owed" after 1250 ms of presented exact black the auditor is told of the restart
- **THEN** every pixel's tracker makes the auditor's transition decisions for that pixel, on every
  frame, although a compressed tracker may decode to a different reference

#### Scenario: A host reset is conservative

- **WHEN** the host zeroes the trackers over a presented black frame, whose red memory is then
  unknown
- **THEN** the limiter may count red transitions the auditor, which saw the frames before, does
  not, and never fewer

#### Scenario: A fall below 0.8 after a bright start

- **WHEN** a full frame starts at grey 255 and shows 240, 255 and 229
- **THEN** the trackers count the fall from 255 to 229 as a large-area luma transition

#### Scenario: A reset keeps saturated-red memory

- **WHEN** a full frame shows (60, 0, 0), falls to black, the host starts a frame again with
  every pixel tracked black and then shows (110, 64, 0) and (60, 0, 0)
- **THEN** the pixel auditor counts at most 1 large-area red transition in every 1 s window of the
  output

#### Scenario: A red change after a reset counts when it saturates

- **WHEN** the tracker texture is reset to zero over black, a full frame shows (110, 64, 0) for
  100 frames at 60 Hz, then (90, 0, 0) for one frame, then black
- **THEN** the pixel auditor counts at most 1 large-area red transition in every 1 s window of the
  output

#### Scenario: Saturated red after a black start

- **WHEN** the limiter starts at "black, nothing owed" after 76 frames of black, and a full frame
  then shows 100 frames each of black, (60, 0, 0), black and (110, 64, 0), then (90, 0, 0) for one
  frame, then black
- **THEN** the pixel auditor, told of the restart, counts at most 1 large-area red transition in
  every 1 s window of the output

#### Scenario: A faint red after a black start

- **WHEN** the limiter starts at "black, nothing owed" after 100 frames of black, and a full frame
  then shows (5, 0, 0), (110, 64, 0) and (60, 0, 0) for 100 frames each
- **THEN** the pixel auditor, told of the restart, counts at most 1 large-area red transition in
  every 1 s window of the output

#### Scenario: An unchanged frame makes no transition

- **WHEN** red pixels fall in one area, the next frame raises an adjacent area and a far area, and
  the frame after that is unchanged
- **THEN** the pixel auditor records no transition on the unchanged frame

#### Scenario: Motion over less than a quarter of the field

- **WHEN** at 480 x 270, with the host passing a sub-block window, the pixels that fire now or
  fired within the coverage interval cover at most 20 % of the field's pixels in every window of
  whole sub-blocks that contains the field, each pixel firing at most twice a second
- **THEN** no direction is over and no pixel is held
