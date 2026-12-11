<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Cross-host render capture and parity analyzer

Ticket: **CORE-0130** (VISPARITY0927-SHADERS-HARNESS-1, Corvint Tasks, beamfall core queue).

## Why

ADR-0232 D4 sets one cross-host bar for every host that shows Oscillux visuals: R3 (frames
within a statistical tolerance of one reference golden set per visual), R5 (no more than 3
general flashes a second and no red flash, measured both on the WCAG 2.3.1 10-degree field and on
the ITU-R BT.1702 displayed-screen area), R6 (Reduce Motion reaches Oscillux and degrades the
output within a bounded number of frames), R7 (no black or frozen frames beyond a transition's
duration) and R8 (evidence as `visual-capture.v1`).

The 2026-09-26 audit tool that measured flashes sat outside any repository, drove only ANGLE
through Playwright on a synthetic audio model, and read back a 96x54 frame, so the Apple,
Android, Windows and Linux hosts' captures could not be judged by the same code. No
`visual-capture.v1` schema, analyzer or reference set exists, which blocks the web and Apple
parity evidence tickets (CORE-0132, CORE-0134).

## What Changes

- `conformance/visual-capture/v1/schema.json`: the `visual-capture.v1` manifest a host writes
  next to its captured PNG frames: host, repository and commit, Oscillux commit, GPU, driver,
  refresh rate, resolution, visual, tier, rung, track id and sha256, each frame's PNG sha256 and
  step, per-second general and red flash counts, p50/p95/p99 GPU ms, black and frozen frame
  counts, Reduce Motion state and the transitions shown.
- `tools/parity/analyze.mjs`: reads any producer's manifest and PNGs and computes R3 against the
  reference set, R5 with the existing pixel auditor (`tools/shader/limiter-audit.mjs`) on both
  geometries, R6 and R7, and checks the producer's own counts against its frames. Exits 1 on a
  failed requirement.
- `tools/parity/reference.mjs`: renders the web reference set, 12 frames per catalog visual at
  480x270 with a 1/60 s step from t = 0 through the visual and the shared present pass, the
  vendored core uniform golden `sine-440` as the fixed audio input, and writes PNGs and
  capture manifests to `out/parity-reference/`. `conformance/visual-capture/reference.json`
  records every frame's sha256 and the calibrated R3 tolerance; `--check` regenerates the set
  and fails on any byte difference.
- `tools/parity/test-analyze.mjs` in `make parity-test`, part of `make gate`: a planted 3 Hz
  red sequence reports red flashes above 0 and a clean sequence 0; black, frozen, Reduce Motion
  and R3 cases; schema and PNG round trips.
- `docs/visual-capture.md`: the producer contract for the Apple, Android, Windows and Linux
  hosts.
