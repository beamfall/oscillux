<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Shader legs

## ADDED Requirements

### Requirement: HLSL leg for host passes

Every host pass (present, bloom prefilter, down and up, switch, switch-fetch and the six limiter
passes) SHALL have a generated HLSL SM 5.0 leg whose constant buffers, textures and samplers use
the registers of their GLSL bindings, and the generated text SHALL match its golden in
`conformance/hlsl/`.

#### Scenario: Verify host passes

- **WHEN** `make shader-verify` runs
- **THEN** every host pass passes GLSL ES 3.00 validation, compiles to MSL, generates HLSL with
  a matching register ABI and matches its HLSL golden

### Requirement: Sub-block red detail

The frame flash limiter SHALL hold red detail finer than a sub-block to at most 1 red
transition per second.

#### Scenario: One-pixel red checker

- **WHEN** a one-pixel red and black checker inverts every frame at 60 Hz
- **THEN** the limited output has at most 1 red transition in any one-second window
