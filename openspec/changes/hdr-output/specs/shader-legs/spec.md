<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Shader legs

## ADDED Requirements

### Requirement: HDR passes in the msl and glsl300 legs

The `msl` and `glsl300` legs SHALL carry the present pass with the HDR option and the three HDR passes,
beside the unchanged SDR present pass.

#### Scenario: Building a leg

- **WHEN** `bundle-legs.mjs msl` or `bundle-legs.mjs glsl300` runs
- **THEN** the output has `post/present-hdr`, `hdr/demand`, `hdr/cells` and `hdr/compose` with the leg's suffix
