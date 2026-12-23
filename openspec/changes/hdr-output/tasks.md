<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Tasks: HDR highlight output (OSC-0061)

## 1. Shaders

- [ ] 1.1 `OSCILLUX_PRESENT_HDR` output in `shaders/present/present.glsl`, `post1.z` headroom
- [ ] 1.2 `shaders/hdr/` cells and compose passes
- [ ] 1.3 Wrappers for GLSL ES 3.00 and Metal, with the ABI checked

## 2. Hosts and legs

- [ ] 2.1 Host bundle and the `msl` and `glsl300` legs
- [ ] 2.2 Apple reference host
- [ ] 2.3 Web reference host

## 3. Evidence

- [ ] 3.1 Standard-library model and its tests
- [ ] 3.2 WebGL2 check of the passes against the model, in `make gate`
- [ ] 3.3 Docs and CHANGELOG
- [ ] 3.4 Owner review on a real HDR display
