<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Tasks: HDR highlight output (OSC-0061)

## 1. Shaders

- [x] 1.1 `OSCILLUX_PRESENT_HDR` output in `shaders/present/present.glsl`, `post1.z` headroom
- [x] 1.2 `shaders/hdr/` demand, cells and compose passes
- [x] 1.3 Wrappers for GLSL ES 3.00 and Metal, with the ABI checked

## 2. Hosts and legs

- [x] 2.1 Host bundle and the `msl` and `glsl300` legs
- [x] 2.2 Apple reference host
- [x] 2.3 Web reference host

## 3. Evidence

- [x] 3.1 Standard-library model and its tests
- [x] 3.2 WebGL2 check of the passes against the model, in `make gate`
- [x] 3.3 Docs and CHANGELOG
- [x] 3.4 Check of the web host's HDR canvas (`make hdr-sink-check`)
- [ ] 3.5 Owner review on a real HDR display
