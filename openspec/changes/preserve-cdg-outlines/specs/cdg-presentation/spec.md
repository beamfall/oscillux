## MODIFIED Requirements

### Requirement: Outlined colours keep theirs

A graphics colour outlined by a contrasting colour that is itself legible on the backdrop SHALL
keep its disc colour until the background index or palette changes.

#### Scenario: Outlined lyrics

- **WHEN** a dark fill is outlined in white on a dark background
- **THEN** the fill keeps its disc colour

#### Scenario: Outline goes away

- **WHEN** the palette changes so the outline no longer contrasts with the fill
- **THEN** the fill is fixed exactly as a new presenter would fix it

#### Scenario: Bright stage with no achievable 3.5:1 colour

- **WHEN** no colour reaches 3.5:1 across the backdrop and a contrasting outline achieves the maximum possible worst-case contrast
- **THEN** the presenter SHALL treat that outline as legible for fill protection and apply the usual correction to exposed, unprotected colours

#### Scenario: Multicolour artwork on a bright stage

- **WHEN** no colour reaches 3.5:1 across the backdrop and at least three graphics colours share contrasting boundaries
- **THEN** the presenter SHALL preserve the authored palette of the artwork instead of collapsing its edges to a single colour
- **AND** the backdrop SHALL mix three parts eased disc colour with one part shaded backdrop before interpolation to keep dark captions readable
