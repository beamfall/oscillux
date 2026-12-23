<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Fireplace and Festive Fireplace

Tickets: OSC-0062

## Why

The owner asked for a realistic fireplace, and a festive version, that make a TV feel like a
fireplace. Nothing in the catalogue is a real scene that suits a room with or without music.

## What Changes

- Add `shaders/visuals/fireplace.glsl`: a brick hearth whose opening nearly fills the frame, logs,
  an ember bed, flames, sparks, thin smoke, and the fire's light on the brick. Flames and embers
  go above 1 in linear light, so an HDR host (`hdr-output`) shows them brighter than SDR white.
- Add two catalogue entries on that body: `fireplace` (Decorations 0) and `fireplace-festive`
  (Decorations 1: fir, fairy lights, stockings). Both have Fire size, Room light and Decorations.
- Neither answers the beat. The smoothed level gently changes the fire's size.
- Raise the catalogue count from 63 to 65 wherever it is pinned.

## Non-goals

- No sound of a fire.
- No palette control: a fire's colour is the scene.
- No Beamfall change. Core lists these visuals after a release and a repin.

## Failure modes

- Flicker near the flash threshold: the light on the room comes from a slow, smooth function, and
  the safety audit measures the rates.
- Saturated red held by the limiter: `fpOffRed` keeps green plus blue at 0.55 of red or more.
- Silence: time alone moves the fire.
- Reduced motion: hosts slow the clock as for any calm visual.
- Hosts that pin 63 visuals fail their count check when they repin, and must update it.

## Rollback

Revert the visual's commit. No ABI, uniform or persistent state changes.
