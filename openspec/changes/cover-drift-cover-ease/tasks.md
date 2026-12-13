<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Tasks: Cover Drift cover ease (CORE-3393)

- [x] 1.1 Blend `cover-drift` with `PREV` by `2 * u.trailDecay` seconds; 0 disables
- [x] 1.2 Set `trailDecay: 0.4` and add `trailDecay` to `tunables` in `shaders/manifest.json`
- [x] 2.1 Render frames across a cover swap before and after and inspect them
- [x] 2.2 `make shader-test`, `make shader-verify`, `openspec validate --all --strict`
- [ ] 3.1 Run `make gate` on the exact head before merging
- [ ] 3.2 Run `openspec archive cover-drift-cover-ease` after landing
