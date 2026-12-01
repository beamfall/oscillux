<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Tasks: Space Flight moves colour, not brightness (CORE-3274)

## 1. Visual

- [x] 1.1 Filter the inner ring band over `fw`, replace additive spectrum ring brightness with
      equal-luminance colour shifts, and bound planet/ring luminance swings (`space-flight.glsl`)
- [x] 1.2 Narrow rock and streak luminance jumps against the sky while keeping vivid warm/cool
      colour contrast and portrait-safe pixel widths (`space-flight.glsl`)
- [x] 1.3 Hold nebula audio response at steady luminance with a gentle beat-locked swell so
      `beat-lint` passes without raising the held fraction (`space-flight.glsl`)

## 2. Evidence

- [x] 2.1 `limiter-red-audit.mjs --only space-flight --audio loud --beats 32` passes (`heldMean <= 0.015`, `heldMax <= 0.15`, `lumaOut <= 6/s`, no red)
- [x] 2.2 `beat-lint.mjs --only space-flight` passes; `render.mjs --only space-flight` `meanLuma` within 10% of `origin/main`
- [ ] 2.3 Owner acceptance in the web preview

## 3. Close

- [ ] 3.1 Archive this change after owner acceptance
