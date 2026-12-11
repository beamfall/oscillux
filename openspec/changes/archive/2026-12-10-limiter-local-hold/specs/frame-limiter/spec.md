<!-- SPDX-License-Identifier: AGPL-3.0-only -->
## REMOVED Requirements

### Requirement: Per-pixel holds

**Reason**: It held every pixel that fired outside the grant anywhere in the frame, and a held
pixel showed the previous output's colour, so motion in one window put holds and ghosts on moving
content everywhere (CORE-3281, CORE-3327).

**Migration**: Hosts re-vendor the generated passes and bind the windows pass's texture to the
output pass (`uW`, after `uG`); see "Local per-pixel holds".

## ADDED Requirements

### Requirement: Local per-pixel holds

The frame limiter SHALL hold a pixel when its trackers would fire on the input in a direction the
grant did not admit and its sub-block lies inside some window, of those it compares with the area
limit, whose count is over the limit. It SHALL show the input at every other pixel. At a held
pixel the limiter SHALL show a colour on which the pixel's trackers fire only in directions that
the input fires and the grant admitted, and SHALL step the trackers on that colour.

#### Scenario: Choosing the output colour for a held pixel

- **WHEN** the frame limiter holds a pixel
- **THEN** it SHALL choose the first of these that qualifies, in 8-bit display codes:

  1. the input with its luma code moved into the band the pixel's luma tracker allows. Above the
     ceiling: the input scaled toward black to the greatest scale whose luma is at most a limit.
     With L the luma code of the previous output, V that of the input and C the ceiling, the
     limit is C when L is not below C, else
     C - (((C - L) * floor(min(256, floor(768 * L / C)) * (V - C) / V)) >> 8). Below the floor:
     the nearest mix of the input toward the input at full gain whose luma reaches the floor, and
     when the full-gain input does not reach it, the nearest mix of that toward white that does.
     At full gain each channel c of a colour whose brightest channel is m becomes
     floor((510 * c + m) / (2 * m)), 255 times c over m rounded half up, and black stays black;
  2. the mix of colour 1 and the grey of its luma that is nearest colour 1;
  3. the mix of the input and the previous output that is nearest the input.

  A mix has 256 steps between its two colours, each rounded to display codes, so the steps that
  qualify need not be contiguous. The limiter SHALL search each mix above from the input's end
  without assuming they are: the 16 steps nearest the input in order, then every 16th step, then
  the 15 steps between the first of those that qualifies and the step tested before it, again from
  the input's end. It SHALL take the first step that qualifies, and the mix's other end when none
  does.

  The band's floor is 0 when a fall is allowed, else the lower of the dark threshold and one code
  more than a step below the tracker's high. Its ceiling is the top code when a rise is allowed or
  the tracker's low is at or above the dark threshold, else one code less than a step above the
  tracker's low.

#### Scenario: Motion outside the over window is not held

- **WHEN** a white strobe over half the TV field puts one window over the limit and is held, while
  a bar moves over black far from it, outside every window that is over
- **THEN** every pixel of the moving bar shows the input

#### Scenario: A held strobe beside a drifting background

- **WHEN** a 10 Hz white strobe over half the TV field is held while the background beside it
  drifts
- **THEN** every background pixel, including those in sub-blocks the strobe overlaps, shows the
  input

#### Scenario: Real flashes are still limited

- **WHEN** a full-frame white and black flash, a flash over more than a quarter of the field, a
  saturated red flash over more than a quarter of the field, or opposite-phase luma and red
  patches run at 10 Hz through the limiter
- **THEN** the pixel auditor counts at most 6 large-area luma and at most 1 large-area red
  transition in every 1 s window of the output

#### Scenario: A paused host settles

- **WHEN** a granted full-frame luma rise holds no pixel
- **THEN** the grant's held bits (`G.x` bits 4 to 7) are clear, although only the luma-up
  admission bit is set

#### Scenario: A denied rise shows the input dimmed

- **WHEN** a bright bar moves onto black pixels on a frame whose rise is not admitted
- **THEN** each of those pixels shows the bar's colour dimmed, with a luma code above black and
  less than a step above it, and not the black of the previous output

#### Scenario: A denied rise shows the input's hue

- **WHEN** a near-white line moves onto pixels showing a dim saturated colour on a frame whose
  rise is not admitted
- **THEN** each of those pixels shows the line's colour scaled toward black, and none of the
  saturated colour it showed

#### Scenario: A bright line over a lit background leaves little trace

- **WHEN** a near-white line moves onto pixels showing a colour whose luma code is over a third
  of their ceiling on a frame whose rise is not admitted
- **THEN** each of those pixels shows a luma code nearer the one it showed than its ceiling

#### Scenario: A denied fall shows the current frame raised

- **WHEN** a bright magenta area turns a dim cyan on a frame whose fall is not admitted
- **THEN** each of its pixels shows the cyan raised in its own hue to less than a step below the
  luma it had, none of the magenta it showed, and the pixel auditor counts no transition there

#### Scenario: A denied fall to black shows grey

- **WHEN** a bright magenta area turns black on a frame whose fall is not admitted
- **THEN** each of its pixels shows a grey less than a step below the luma it had, none of the hue
  it showed, and the pixel auditor counts no transition there

#### Scenario: Held colours from the current frame

- **WHEN** a frame of (240, 123, 247) turns (31, 167, 125) and the fall is not admitted, or a
  frame of (23, 189, 209) turns (12, 250, 58) and the rise is not admitted
- **THEN** the pixels show (31, 168, 126), the input two steps toward its full gain
  (47, 255, 191), and (10, 214, 50), the input scaled toward black to the limit

#### Scenario: A mix that qualifies is found past ones that do not

- **WHEN** a frame of (154, 194, 79) turns (251, 130, 9) and the red rise is not admitted
- **THEN** the pixels show (247, 132, 16), the safe mix from the grey 12 steps from colour 1, past
  unsafe steps on both sides

#### Scenario: The held colour does not carry the previous frame

- **WHEN** a held pixel's colour 1 or 2 qualifies
- **THEN** the colour depends on the previous output only through its luma code, through whether
  a colour tried equals it, and through the trackers: the same tracker state, input and grant with
  any previous output of the same luma code that equals none of the colours tried give the same
  colour

#### Scenario: Nothing fires outside the grant

- **WHEN** any input runs through the limiter
- **THEN** on every frame each pixel's trackers fire on the output only in directions they fire
  on the input and the grant admitted, or, where the output is the input, at a pixel whose
  sub-block lies inside no window over the limit
