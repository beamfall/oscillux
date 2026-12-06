<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Preset modulation routing (Preset Schema v2)

Related tracking context: `OSC-TUNE-MODULATION` (`docs/shader-toolchain.md`).

## Why

Version 1 presets (`tools/shader/preset.mjs`) fix each tunable parameter to a static number, so
tuning cannot respond dynamically to audio descriptors, beat phase, or bar phase without custom
per-host logic. Adding declarative, bounded modulation routings to Preset Schema v2 gives every
host a single validated, deterministic evaluation model while keeping non-tunable uniforms
(`safeRect`, `presentation0`, `presentation1`) and audio uniforms strictly unreachable from presets.

## What Changes

- Bump `PRESET_SCHEMA_VERSION` to `2` in `tools/shader/preset.mjs`, adding optional
  `modulations` (up to `MAX_MODULATIONS = 8` routes per preset).
- Add lossless `MIGRATIONS[1]` migrating schema v1 documents to v2 with `modulations: []` while
  still refusing `modulations` keys inside v1 documents as `unknown-key`.
- Validate each route `{ source, target, amount, curve?, bipolar? }`:
  - `source` from `MODULATION_SOURCES` (`amplitude`, `level`, `bass`, `mid`, `treble`, `onset`,
    `bassImpact`, `flux`, `spectralCentroid`, `beat`, `beatPhase`, `barPhase`, `downbeat`);
  - `target` from `MODULATION_SCALAR_TARGETS` (`sensitivity`, `trailDecay`, `palettePhase`) or
    `'param:' + <control.id>` for a control on the target visual;
  - `amount` clamped to `[-1, 1]`; `curve` in `['linear', 'easeIn', 'easeOut', 'smoothstep']`
    (default `'linear'`); `bipolar` boolean (default `false`).
- Export `presetModulations(preset)` and `evaluateModulations(preset, visual, signals, { reducedMotion })`
  with deterministic curve shaping, non-finite signal sanitization, additive accumulation, strict
  range clamping, and `trailDecay = 0` under `reducedMotion`.
- Update `conformance/presets/{vectors.json,adversarial.json,README.md}`,
  `tools/shader/test-preset.mjs`, and `docs/shader-toolchain.md`.

## Non-goals

- Does not add imports to `tools/shader/preset.mjs` (hosts continue loading it standalone).
- Does not expose `safeRect`, `presentation0`, `presentation1`, audio outputs, or C ABI v1 changes.

## Failure Modes, Acceptance Evidence & Rollback

- Failure modes: prototype pollution in `modulations` or `param:__proto__` targets (blocked by
  `exactKeys`, `Object.hasOwn`, and explicit control-id membership checks); unbounded accumulation
  when multiple routes drive the same target (clamped per target after accumulation); runaway
  `trailDecay` under reduced motion (forced `0` under `reducedMotion: true`).
- Evidence: `node tools/shader/test-preset.mjs` across all conformance vectors, adversarial cases,
  and evaluation checks.
- Rollback: revert this change; v1 callers retain `presetUniforms(preset, visual)` unchanged.
