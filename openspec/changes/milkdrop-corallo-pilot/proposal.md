<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Corallo pilot: adapt a licensed MilkDrop preset

Ticket: OSC-0066

## Why

Oscillux has no coral reef Visual. A single adaptation tests whether a MilkDrop preset can add
valuable visual range within Oscillux's compiled shader, audio and safety contracts.

## What changes

- Add a catalog Visual based on M0Rf30's MIT-licensed `Corallo Vivo` preset, source commit
  `3c2c5170f4238363594f4c6bf2f4f0050ecfbc2a`.
- Translate the organic reef pattern and wandering audio-reactive ring to a native portable
  shader. Use Oscillux's spectral inputs in place of MilkDrop's stereo waveform.
- Keep the visual within the existing tier, motion, palette, flash and reduced-motion contracts.
- Record the original author's copyright and MIT permission notice.

## Limits

This pilot does not load `.milk` files, embed projectM, or add host wiring. Oscillux has no
MilkDrop blur buffers or raw stereo waveform uniform, so exact preset fidelity is outside scope.
