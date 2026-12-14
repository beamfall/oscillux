<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# CD+G presentation

## MODIFIED Requirements

### Requirement: Backdrop indices

Besides the background index, every index covering at least a quarter of the edge ring and every
index whose `Define Transparent Colour` value is at least `56` (of `63`) SHALL be a backdrop index.
Backdrop indices SHALL NOT be drawn as graphics or cast a shadow.

#### Scenario: Two-colour painted backdrop

- **WHEN** the window is tiled in colours 1 and 2, each covering about half of the ring, with
  lyrics in colour 7
- **THEN** only colour 7 is drawn over the backdrop

#### Scenario: Transparent-table key

- **WHEN** `Define Transparent Colour` marks an index with transparency `>= 56`
- **THEN** that index is included in `backdrop_indices` and not drawn as foreground graphics

### Requirement: Backdrop and easing

The presenter SHALL fill the whole output frame with a backdrop derived from the background colour:
a dark tinted base with a deep slate-indigo ambient floor on dark/neutral stages, two soft glows
that drift with media time and a vignette, ordered dithered to 8 bits. When the background colour
changes the backdrop tint SHALL ease from the previous colour to the new one over 300 ms of media
time. On the first frame, or when media time moves backwards, it SHALL take the new colour at once.

#### Scenario: Colour change

- **WHEN** the background changes from blue to red and frames are presented 100 ms apart
- **THEN** the stage colour reaches red on the third frame after the change and lies strictly
  between blue and red on the frames before it

#### Scenario: Seek back

- **WHEN** media time moves backwards across a colour change
- **THEN** the stage colour equals the background colour on that frame

#### Scenario: Dark stage keeps chroma

- **WHEN** the background colour is black (`0x000`)
- **THEN** the backdrop stays dark enough for saturated red (`0xF00`) foreground graphics to pass
  contrast without desaturation

### Requirement: Magnified graphics and shadow

The presenter SHALL magnify the 288 x 192 window with an ink-priority, 2x2-curve-aware Scale2x and
draw each non-backdrop colour as `[1, 4, 1]`-blurred, thresholded coverage in rank order into a
centred 3:2 rectangle, softly feathered at its edges, without colour fringing. A twice-`[1, 2, 1]`
blurred doubled-resolution ink mask SHALL cast a translucent black shadow offset half a window
pixel down and right. Output SHALL be opaque RGBA8.

#### Scenario: Deterministic frames

- **WHEN** a conformance stream is presented at the sizes in `conformance/cdg-present/` on the
  host and on wasm32
- **THEN** each frame's digest equals the one recorded there

#### Scenario: No per-frame allocation

- **WHEN** `present` runs after `Presenter::new`, including after a backwards seek
- **THEN** it does not allocate

#### Scenario: No fringe

- **WHEN** white lyrics are drawn and red graphics are elsewhere in the window
- **THEN** no red is mixed into the edges of the white lyrics

#### Scenario: Unweighted taps

- **WHEN** a frame pixel samples the doubled grid with a zero bilinear fraction and a different
  colour lies only under a tap with zero weight
- **THEN** that colour is not drawn there

#### Scenario: Diagonal strokes stay connected

- **WHEN** a 1-pixel diagonal glyph such as `X` is presented at 960 x 540
- **THEN** its diagonal intersection remains connected without missing rows

### Requirement: Sharp edges

The coverage threshold SHALL sit at `128` of `255`, preserving authored stroke weights, keeping
1-pixel diagonals connected and counters open, and drawing lone pixels at full opacity where the
window rectangle is at least twice the window (576 x 384) outside the edge feather. The ramp
SHALL be under one frame pixel wide at magnified sizes and take filled areas to full coverage.

#### Scenario: Crisp letter edges

- **WHEN** a glyph edge is drawn at a magnified frame size
- **THEN** its coverage goes from none to full in less than one frame pixel around its authored
  boundary

#### Scenario: Lone pixel

- **WHEN** a single window pixel of a graphics colour, outside the feather band at the window
  edge, has eight neighbours of one index and the window rectangle is at least 576 x 384
- **THEN** it is drawn with some coverage

#### Scenario: Solid interiors at small sizes

- **WHEN** a frame is smaller than the 288 x 192 window
- **THEN** the inside of a filled area is drawn in its exact colour
