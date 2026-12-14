<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Tasks: Velvet Blinds and Shoji Shadows move colour, not brightness (CORE-3279)

## 1. Visuals and Makefile

- [x] 1.1 Replace `vbEven` with `atLuma`, remove whole-frame kick luminance pumps and slat flare,
      and shift beat accents in hue at fixed luminance (`velvet-blinds.glsl`)
- [x] 1.2 Replace `sjEven` with `atLuma`, remove lantern kick `pump`/`grow`/`pen`, soften
      silhouette edge contrast, and shift lantern hue at fixed luminance (`shoji-shadows.glsl`)
- [x] 1.3 Empty `HELD_ALLOW` in `Makefile` and guard `--allow-held` with `$(if $(HELD_ALLOW),...)`

## 2. Evidence

- [x] 2.1 `limiter-red-audit.mjs --audio loud --beats 32 --only velvet-blinds,shoji-shadows`
      passes (`heldMean <= 0.015`, `heldMax <= 0.15`, `lumaOut <= 6/s`, `redOut == 0`)
- [x] 2.2 `beat-lint.mjs --only velvet-blinds,shoji-shadows` passes (`ok`) and `meanLuma` stays
      within 10% of `origin/main`
- [x] 2.3 `make limiter-hold-check` passes with `HELD_ALLOW` empty

## 3. Close

- [x] 3.1 `openspec validate velvet-shoji-steady --type change --strict` passes
- [ ] 3.2 Archive this change after landing
