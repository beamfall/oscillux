<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Cover Drift eases to a new cover

Tickets: CORE-3393

## Why

On tvOS the music stage shows `cover-drift` behind the player. When the track changes the host
binds the new artwork and the visual's four colour fields jump to the new cover's colours in one
frame. The host may not add its own crossfade (visual effects live only in Oscillux), and the
visual sees one image only, so the ease belongs in the visual itself.

## What Changes

- `shaders/visuals/cover-drift.glsl` blends its result with the previous frame (`PREV`) by an
  exponential approach with time constant `2 * u.trailDecay` seconds, frame-rate independent. A
  new cover therefore glides to its colours over about three to four seconds. `trailDecay` 0
  disables the ease.
- `shaders/manifest.json`: `cover-drift` gets `trailDecay: 0.4` (0.8 s time constant) and lists
  `trailDecay` in `tunables`. Reduced motion already forces `trailDecay` to 0
  (`evaluateModulations`), so Reduce Motion keeps the hard swap and no motion is added.

## Non-goals

- No new uniform, ABI change, second image input or host code. No change to the limiter, present
  pass or switch transitions.

## Failure modes

- A host that does not bind a feedback texture for `PREV` reads black, so the visual would sit
  dark. Hosts already supply `PREV` to every visual (`uPrev`); a host with `trailDecay` forced to 0
  never reads it.
- First frame after the visual is chosen eases up from the previous frame's content (or black), a
  short fade-in rather than a pop.

## Acceptance evidence

- Frames across a cover swap (warm to cool artwork): before, one frame jumps; after, the colours
  move through a muted midpoint over ~3 s and settle within 1 unit of 255 of the un-eased frame.
- `make shader-test`, `make shader-verify`, `openspec validate --all --strict`.

## Rollback

Revert the commit: restores `trailDecay: 0` and removes the blend.
