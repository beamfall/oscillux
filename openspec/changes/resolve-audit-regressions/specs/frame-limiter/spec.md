## ADDED Requirements

### Requirement: Partly stationary reversals

The limiter SHALL apply its existing reversal limits when a static column
interrupts an otherwise reversing horizontal pattern.

#### Scenario: Static middle column

- **WHEN** the horizontal reversal fixtures are doubled on each axis with the third pixel column of every four held grey
- **THEN** at most six general transitions and one red transition occur in each one-second output window, counting both directions together

### Requirement: Overlay baseline after a criterion change

The overlay SHALL evaluate a new change threshold or darker limit from the displayed image and retain unexpired transitions.

#### Scenario: Unchanged image

- **WHEN** only the darker limit changes after a bright rise
- **THEN** repeating the displayed image consumes no transition
