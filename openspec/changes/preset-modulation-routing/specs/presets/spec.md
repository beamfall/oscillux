<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Presets

## ADDED Requirements

### Requirement: Preset schema version 2 migration

`tools/shader/preset.mjs` SHALL define `PRESET_SCHEMA_VERSION = 2` with optional `modulations`
(at most `MAX_MODULATIONS = 8` routes). Version 0 presets SHALL migrate `0 -> 1 -> 2` and
version 1 presets SHALL migrate `1 -> 2` with `modulations: []` while refusing unknown v1 keys
such as `modulations` on a version 1 document.

#### Scenario: Version 1 preset migrates cleanly to version 2

- **WHEN** a valid version 1 preset is passed to `resolvePreset`
- **THEN** `ok` is `true`, `migratedFrom` is `1`, `preset.schemaVersion` is `2`, and
  `presetModulations(preset)` returns `[]`

### Requirement: Modulation route validation

Each modulation route SHALL require `{ source, target, amount }` and optionally allow `curve`
(default `'linear'`) and `bipolar` (default `false`). `resolvePreset` SHALL clamp finite `amount`
values to `[-1, 1]`.

`resolvePreset` SHALL refuse invalid sources, unknown or disallowed targets (such as `safeRect`
or `presentation0`), unknown route keys, non-boolean `bipolar`, non-finite `amount`, or more than
`8` routes.

#### Scenario: Forbidden targets and excess routes are refused

- **WHEN** a version 2 preset targets `"safeRect"`, `"presentation0"`, or an unknown param id, or
  specifies 9 routes
- **THEN** `resolvePreset` refuses it with `{ ok: false }` before returning uniforms

### Requirement: Deterministic modulation evaluation

`evaluateModulations(preset, visual, signals, { reducedMotion })` SHALL shape each route signal
(sanitizing non-finite inputs to `0` and clamping finite values to `[0, 1]`) via `linear`,
`easeIn`, `easeOut`, or `smoothstep`, and accumulate scaled unipolar `[0, 1]` or bipolar `[-1, 1]`
deltas per target.

#### Scenario: Signals are shaped and accumulated

- **WHEN** a route's signal is non-finite or outside `[0, 1]`
- **THEN** it contributes `0` or is clamped to `[0, 1]` before its curve and amount apply

### Requirement: Modulation target bounds

`evaluateModulations` SHALL clamp every target strictly into its documented bounds (control
`[min, max]` for params, `[0, 2]` for `sensitivity`, `[0, 0.96]` for `trailDecay`, `[0, 32]` for
`palette[2]`), and force `trailDecay` to `0` when `reducedMotion` is `true`.

#### Scenario: Multi-route accumulation clamps within valid bounds and honours reducedMotion

- **WHEN** multiple routes target the same param or scalar or signals pass extreme/non-finite doubles
- **THEN** every returned uniform stays finite and within its target range, non-finite signals
  contribute `0`, and `reducedMotion: true` forces `trailDecay` to `0`
