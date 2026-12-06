<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Proposal: spatial-pattern-audit

## Why

The frame flash limiter (`tools/shader/limiter-model.mjs` and `limiter-audit.mjs`) measures
temporal luminance and saturated-red flash transitions (`<= 3` general flashes and `<= 1`
saturated red flash per 1 s window), while `docs/shader-toolchain.md` explicitly noted that
"Spatial patterns are not measured." High-contrast periodic stripes or checkerboards in any
orientation (vertical, horizontal, diagonal) are an independent photosensitive-epilepsy trigger
under WCAG 2.1, ISO 9241-391, and ITU-R BT.1702 / Harding guidelines.

## What Changes

1. Add a zero-dependency host/audit module `tools/shader/limiter-pattern.mjs` implementing a
   deterministic spatial-pattern photosensitivity auditor (`analyzePatternFrame`,
   `createPatternAuditor`, `PATTERN_DEFAULTS`) across vertical, horizontal, 45-degree, and
   135-degree scan orientations and a `1/3 x 1/3` WCAG/ITU field window.
2. Add machine-checkable conformance vectors under `conformance/limiter/pattern/` and a Node
   conformance runner `tools/shader/test-pattern.mjs` wired into `make shader-test`.
3. Integrate `createPatternAuditor` into `tools/shader/limiter-red-audit.mjs` (additive `patternIn`
   / `patternOut` report summaries plus optional `--max-pattern-frames` gate returning exit code
   `6`) without changing `--check-safety`, `--write-safety`, the C ABI, or `shaders/manifest.json`.
4. Document spatial-pattern auditing in `docs/shader-toolchain.md`.
