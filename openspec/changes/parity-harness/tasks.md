<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Tasks: cross-host render capture and parity analyzer (CORE-0130)

## 1. Contract

- [x] 1.1 `visual-capture.v1` schema in `conformance/visual-capture/v1/schema.json`
- [x] 1.2 Producer contract in `docs/visual-capture.md`

## 2. Analyzer

- [x] 2.1 PNG reader and writer in `tools/parity/png.mjs`
- [x] 2.2 R3, R5 (both geometries), R6 and R7 in `tools/parity/analyze.mjs`
- [x] 2.3 Self-test `tools/parity/test-analyze.mjs` in `make parity-test`, on `make gate`

## 3. Reference set

- [x] 3.1 `tools/parity/reference.mjs`: 12 frames per visual at 480x270, dt 1/60 from t = 0,
  visual and present pass, `sine-440` uniform golden as input
- [x] 3.2 `conformance/visual-capture/reference.json` with every frame's sha256; `--check`
  regenerates byte-identically
- [x] 3.3 Calibrate the R3 tolerance at twice the measured SwiftShader to hardware-GPU noise floor

## 4. Evidence

- [x] 4.1 `docs/evidence/VISPARITY0927-SHADERS-HARNESS-1.md`: schema, reference manifest sha256,
  calibrated tolerance
