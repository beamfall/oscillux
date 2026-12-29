## ADDED Requirements

### Requirement: Partly stationary reversals

The limiter SHALL apply its existing reversal limits when a static column
interrupts an otherwise reversing horizontal pattern. This supersedes the
unanimous three-column rule in limiter-hardening. Two distinct agreeing
samples with a stationary third SHALL suffice. One moving sample alone
SHALL leave the horizontal edge test unsatisfied.

#### Scenario: Static middle column

- **WHEN** the horizontal reversal fixtures are doubled on each axis with the third pixel column of every four held grey
- **THEN** at most six general transitions and one red transition occur in each one-second output window, counting both directions together

### Requirement: Overlay baseline after a criterion change

The overlay SHALL evaluate a new change threshold or darker limit from the displayed image and retain unexpired transitions.

#### Scenario: Unchanged image

- **WHEN** only the darker limit changes after a bright rise
- **THEN** repeating the displayed image consumes no transition

### Requirement: Viewport-aware flash coverage

Hosts SHALL be able to include the present pass's three-quarter pixel dilation
in the flash mask without changing existing normalized mask vectors.

#### Scenario: A region ends at a cell boundary

- **WHEN** a host supplies the viewport dimensions and a region ending at a cell boundary
- **THEN** the mask includes the neighbouring pixel centres treated by the shader on either display orientation
