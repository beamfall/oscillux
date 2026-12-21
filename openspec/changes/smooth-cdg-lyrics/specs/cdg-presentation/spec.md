## ADDED Requirements

### Requirement: Magnified lyric edge exception

Above twice the source window width, one- and two-layer screens SHALL use a separable
`[1, 2, 1]` coverage mask and a wider antialiasing ramp centred on level 128.
Other screens SHALL retain the existing mask and ramp. All modes SHALL keep full
coverage inside solid strokes.

#### Scenario: Highlight sweep

- **WHEN** a second ink starts crossing magnified single-colour lettering
- **THEN** the edge filter stays the same and the two ink colours remain distinct

#### Scenario: Small screens and artwork

- **WHEN** the window rectangle is at most 576 pixels wide or has more than two layers
- **THEN** the previous edge treatment is preserved
