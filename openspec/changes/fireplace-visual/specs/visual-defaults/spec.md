<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Visual defaults

## ADDED Requirements

### Requirement: Fireplace runs without audio

`fireplace` and `fireplace-festive` SHALL draw a moving fire when `level` is 0 and no beat arrives,
and SHALL NOT change luminance on a beat.

#### Scenario: Silence

- **WHEN** either visual renders two frames one second apart with silent audio uniforms
- **THEN** both frames are non-black and they differ

### Requirement: Fireplace decorations

The two visuals SHALL share one body, `shaders/visuals/fireplace.glsl`, and differ only in catalogue
text and the default of `param2` (Decorations): 0 for `fireplace` and 1 for `fireplace-festive`.

#### Scenario: Same setting, same picture

- **WHEN** both visuals render the same frame with the same Decorations value
- **THEN** the frames are identical

### Requirement: Fire light stays off saturated red

The flames, embers and lit surfaces SHALL keep green plus blue at 0.55 of red or more in linear
light, so the frame flash limiter does not read the fire as a saturated red field.

#### Scenario: Limiter hold

- **WHEN** `make limiter-hold-check` runs both visuals
- **THEN** neither exceeds the held-pixel limits
