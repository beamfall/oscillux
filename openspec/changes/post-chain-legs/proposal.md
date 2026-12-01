<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Post chain legs

Ticket: **CORE-0129** (VISPARITY0927-SHADERS-POST-1). Closes OSC-0024; adds the OSC-0030 vector.

## Why

The host passes (present, bloom, switch and the six limiter passes) ship as GLSL 450 with MSL
and GLSL ES 3.00 legs, but no HLSL leg, and `make shader-verify` only checks the switch pass on
the host side. Windows hosts would hand-port them, and Oscillux is the only source of effects.
The limiter has no planted vector for red detail finer than a 2x2 sub-block (OSC-0030).

## What Changes

- Generate an HLSL SM 5.0 leg for every host pass with SPIRV-Cross, check its register ABI
  against the GLSL bindings, and keep byte goldens in `conformance/hlsl/`.
- `make shader-verify` validates every host pass: GLSL ES 3.00 with glslang, MSL with the Metal
  compiler, HLSL with glslang (and DXC or FXC when present), plus the golden compare.
- `bundle-legs.mjs hlsl` emits the HLSL leg bundle.
- Add a one-pixel red checker limiter vector that the limiter holds to at most 1 red
  transition per second.
- Document the pass order and the limiter state textures.

## Impact

Tooling, goldens and docs only; no shader source changes, so the MSL and GLSL ES legs keep
their bytes.
