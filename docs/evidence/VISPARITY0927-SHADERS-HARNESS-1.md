<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# VISPARITY0927-SHADERS-HARNESS-1 evidence

Ticket: CORE-0130. Code commit `4969df7` on top of the OpenSpec change `080c2b6`
(`openspec/changes/parity-harness`); the commit after it adds only this file. Host: Apple M2 Max,
macOS 27.2.1, node 22.24.0, Playwright Chromium from `tools/shader/package-lock.json`. 2026-12-11.

## Contract

- `conformance/visual-capture/v1/schema.json`: the `visual-capture.v1` manifest (host,
  Oscillux build, device, visual tier and rung, track, Reduce Motion, transitions, frames with
  sha256 and dt, per-second general and red flash counts, p50/p95/p99 GPU ms or null, black and
  frozen counts). Producer contract: `docs/visual-capture.md`.
- `tools/parity/analyze.mjs` judges R3, R5 (WCAG 2.3.1 field and ITU-R BT.1702 screen, kept
  apart), R6 and R7 from the PNG frames of any host; producer counts are recomputed and a
  disagreement is a warning.

## Reference set

`node tools/parity/reference.mjs --write`: 63 web visuals, 12 frames each at 480x270, dt 1/60
from t = 0, `sine-440` uniform golden, default preset, visual pass and present pass, on
`ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0)), SwiftShader driver)`. 2 min 50 s.

- `--check` (second full render, 2 min 57 s): exit 0, `byte-identical to reference.json`.
- `conformance/visual-capture/reference.json` sha256 as committed (frame hashes plus the
  calibrated tolerance): `f6a94550c04338c307daf7aefeb60ff65c43b9e276bb220d3fe1e3164ad8c5b8`.

## R3 tolerance

`node tools/parity/reference.mjs --gpu --out out/parity-gpu` rendered the same 63 visuals on
`ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Max)`; `node tools/parity/calibrate.mjs
out/parity-gpu --write` compared them frame by frame.

- Noise floor (95th percentile over visuals of each visual's worst frame): mean 0.389/255,
  share of RGB values over 16/255 0.00368. Median visual: mean 0.029/255.
- Tolerance: mean 2/255 (the ADR-0232 default, which is above twice the floor), share over 16
  0.00736 (twice the floor, above the 0.005 default).
- Over the tolerance on Metal: `starfield` (mean 3.10/255, share 0.043), `photo-gallery`
  (3.80/255, 0.044) and `disco-floor` (0.51/255, share 0.0083). These are cross-backend
  divergences to explain or fix, not noise; they are recorded in `reference.json`.
- `analyze.mjs out/parity-gpu/aurora/capture.json`: R3 PASS (worst mean 0.009/255), R5 and R7
  PASS, R6 not run. `starfield`: R3 FAIL on all 12 frames, exit 1.

## Checks

- `make parity-test`: 14 checks passed (PNG round trip; red and general flashes on both
  geometries; a field-sized patch counted on WCAG only; black and frozen frames inside and
  outside transitions; producer-count warnings; Reduce Motion settle, step bound and not-run;
  R3 pass, fail, short and not-run; reference drift refused; schema errors and a bad frame
  hash exit 2).
- `make spdx`: ok. `openspec validate --all --strict`: `parity-harness` valid; 23 passed, 2
  failed, the two failures (`preset-modulation-routing`, `spatial-pattern-audit`) already on
  `origin/main` before this change.
- Not run: the full `make gate`, Metal or Vulkan captures from the Apple, Android, Windows and
  Linux hosts (they need producers writing `visual-capture.v1`), and SwiftShader byte-identity
  on a second machine.
