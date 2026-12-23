<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# HDR highlight output

Tickets: OSC-0061 (Oscillux queue). First slice of OSC-0018, whose HDR rules this follows.

## Why

Visuals render linear HDR, but the present pass maps every frame into `[0, 1]` and writes 8-bit
sRGB. On an HDR display a flame, a sun or a lamp is no brighter than a white page.

The flash limiter is exact integer work on that 8-bit frame. It must stay the judge of the SDR
picture, and light added after it needs a bound of its own.

## What Changes

- The present pass gains an opt-in third output: the highlight, the light above SDR white that the
  tone map compressed. It is compiled in only with the wrapper option `{ hdr: true }`. Without the
  option the compiled pass does not change.
- A new stage after the limiter, `shaders/hdr/`, in three passes. `demand` adds up every pixel's
  highlight. `cells` splits it into 32 by 18 overlapping parts and bounds how fast each part may
  rise. `compose` adds the bounded highlight to the limiter's output and writes float values where
  1.0 is SDR white.
- `post1.z` carries the display headroom. 1 or less turns the highlight off, as does reduced motion.
- The Apple reference host presents extended linear sRGB when the display has headroom. The web
  reference host presents through a WebGPU canvas with extended tone mapping when the browser
  reports a high dynamic range display. Both keep the SDR path otherwise.
- The `msl` and `glsl300` release legs and the host bundle carry the new passes.

## Safety

- The highlight takes the limiter's result as its colour, so limiter dimming dims it as well.
- A flash is a pair of opposing changes. Falls are free and rises are limited to 0.2 SDR white per
  second in each part, so a part cannot rise by 0.1 more than twice a second.
- The mean highlight over the frame is capped at 0.1 SDR white, so the average picture level stays
  near SDR.
- Text regions, their feather and the lyric layer get no highlight. Neither do saturated reds.
- **Limit:** the limiter does not see the sum. A change just under the limiter's threshold plus a
  highlight change just under this one can together pass 0.1. Light that moves around inside
  one part is not limited either; a part covers about 1/144 of the screen. Judging the sum is
  OSC-0018's reference-white measurement.

## Non-goals

- Display P3 or Rec. 2020 colour, and an HLSL leg (OSC-0018, OSC-SCALE-HIGH-END).
- HDR output in Beamfall clients. Each consumes this from a release.
- Changing the SDR look of any visual.

## Failure modes

- No float target, WebGPU or headroom: the host stays on the SDR path.
- Headroom that changes while running, as with display brightness: the new value applies on the
  next frame and the rise bound smooths it.
- First frame, resize or a restart: the history is empty, so the highlight rises from zero.
