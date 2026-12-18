<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Refine individual visual colours

CORE-4753

## Why

Under matched playback, the defaults combine competing accents in Disco Floor and Kaleidoscope. Ink and Plasma lose detail in the shadows. Vinyl reflections and Waveform lights wash out.

## What Changes

Choose existing palettes per scene in the resolved release set. Adjust the local lighting of the four named scenes. Keep palette overrides, artwork, timing and limiter controls in place.

## Impact

The generated shader legs pick up the new defaults on their next build. No host changes, public API changes or release updates are required for the isolated preview.
