<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Tasks: Neon Run, Space Flight and Ocean Glide hold their light steady (CORE-3273..3275)

## 1. Visuals

- [x] 1.1 Neon Run: lights and billboard bars recoloured at a fixed luminance; window grid (horizontal
      and vertical), billboards, strips, roofs, kerb, traffic, gates and wet-road reflections filtered
      over the pixel footprint and the frame's travel (`neon-run.glsl`)
- [x] 1.2 Space Flight: streaks and stars at least a pixel wide at equal energy, treble as
      tint, rings filtered over the pixel footprint (`space-flight.glsl`)
- [x] 1.3 Ocean Glide: water luminance held to the calm mirror, band-limited GGX wave-crest
      specular over pixel footprint and frame travel (`ocean-glide.glsl`, CORE-3339)

## 2. Evidence

- [x] 2.1 `limiter-red-audit.mjs --only V --audio loud --beats 32` before and after, each visual
      (including Ocean Glide multi-resolution coverage at `480x270`, `1280x720`, `1920x1080`)
- [x] 2.2 `beat-lint --only V`; render mean luma before and after
- [ ] 2.3 Owner acceptance in the web preview

## 3. Close

- [x] 3.1 CHANGELOG entry
- [ ] 3.2 Archive this change
