<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Visual content rule and held-pixel budget gate

Ticket: **CORE-3280** (Corvint Tasks, beamfall core queue).

## Why

Several visuals ghosted and stuttered under loud audio for one shared reason (Neon Run, Space
Flight, Ocean Glide, Velvet Blinds, Shoji Shadows; CORE-3272..3275): fast-moving or beat-pumped
luminance contrast over a large area tripped the frame flash limiter's hold. Patching visuals one
by one does not converge, and a regression in any visual went unnoticed because `limiter-hold-check`
only audited `particles` and only checked a single peak threshold.

In addition, `peakWhite` in `shaders/library.glsl` (called by `palRolePeak`, `palRoleTreble`,
`palRoleRim`, and dozens of visuals) mixed colours toward HDR warm white `vec3(2.6, 2.35, 2.10)`
(luminance ~2.39), turning onset/beat whitening into a luminance flash. Meanwhile individual
visuals were duplicating local luminance-locking helpers (`dfAtLuma`, `nrAtLuma`, `vbEven`,
`sjEven`).

Baseline held-pixel scan (`--audio loud --beats 8`, 84 originals in `shaders/originals/manifest.json`):
79 of 84 visuals already hold under 2% mean and 10% peak; the 5 offenders are `velvet-blinds`
(0.100 mean / 0.231 peak), `shoji-shadows` (0.087 / 0.410), `neon-run` (0.067 / 0.151; 0.048 / 0.188
at 32 beats), `space-flight` (0.058 / 0.241; 0.105 / 0.365 at 32 beats), and `photo-topo`
(0.033 / 0.130).

## What Changes

- **Library helpers (`shaders/library.glsl`)**:
  - Add shared `vec3 atLuma(vec3 c, float y)` to recolour `c` to Rec.709 linear luminance `y` while
    preserving hue (dropping negative channels, gamut-preserving white mix below `y = 1`). Replace
    per-visual duplicates (`dfAtLuma`, `nrAtLuma`, `vbEven`, `sjEven`) with `atLuma`.
  - Update `vec3 peakWhite(vec3 col, float peak)` to whiten toward warm white at constant Rec.709
    luminance instead of jumping toward `vec3(2.6, 2.35, 2.10)`.
- **Offending originals (`shaders/originals/visuals/`)**:
  - Calm beat-pumped luminance and fast high-contrast motion in `velvet-blinds.glsl`,
    `shoji-shadows.glsl`, `space-flight.glsl`, `neon-run.glsl`, and any other original exceeding
    the budget under `--audio loud --beats 32`, shifting beat accents into hue changes via `atLuma`
    and filtering fast high-contrast structure.
- **Audit budgets and gate (`tools/shader/limiter-red-audit.mjs`, `Makefile`)**:
  - Add `--max-held F` (mean held pixel fraction across the run) and `--max-held-peak F` (largest
    held pixel fraction in any single frame), failing with exit 3 when either is exceeded.
  - Add `--held-only` to run the reference limiter model without the redundant pixel-auditor passes
    when checking held budgets, and skip the safety luminance-delta scan when `--check-safety` and
    `--write-safety` are not requested.
  - Wire the catalog held-pixel budget (`--max-held 0.05 --max-held-peak 0.20`) into
    `make limiter-hold-check` (part of `make gate`) and add pure-node helper/budget checks in
    `tools/shader/test-content-rule.mjs` under `make shader-test`.
- **Documentation (`docs/shader-toolchain.md`)**:
  - Document the visual content rule: structure with `>= 0.1` linear luma contrast moves no faster
    than one period per 20 frames (or is filtered over pixel footprint / frame travel); beat accents
    change hue at fixed luminance using `atLuma` and constant-luma `peakWhite`; enforced by the gate.

## Non-goals

- Changing the frame flash limiter algorithm, conformance vectors, or C ABI.
- Changing calm visuals that already hold 0% of pixels.
- Changing per-visual safety metadata (`shaders/manifest.json` `safety` blocks) beyond what
  remains within declared bounds.

## Failure modes

- If a visual reads flat after locking beat accents to fixed luminance, widen the hue swing (or
  add a dim background swell under the 0.1 step) rather than re-introducing large-area luminance
  pumps.
- If a visual fails `beat-lint` after removing luminance pumps, check whether its hue swing
  produces a measurable response or add a small sub-threshold accent.
- If a future visual regresses into ghosting, `make limiter-hold-check` fails naming the visual
  and its mean/peak held fractions.

## Acceptance evidence

- `openspec validate --all --strict` passes.
- `make shader-test` and `make spdx` pass (including `test-content-rule.mjs` and updated
  `test-android-gles.mjs` source digest).
- `limiter-red-audit.mjs --audio loud --beats 32 --held-only --max-held 0.05 --max-held-peak 0.20`
  passes over every visual in `shaders/originals/manifest.json`.
- `beat-lint.mjs` passes on all modified visuals.

## Rollback

Revert the commits for this change. No ABI, wire format, or persisted state is affected.
