## ADDED Requirements

### Requirement: Reusable timed text lookup

Playback callers SHALL be able to reuse lookup work across queries on unchanged tracks without allocating on each query.

#### Scenario: Overlapping lines followed by a gap

- **WHEN** playback crosses nested cues, seeks into a gap and returns
- **THEN** indexed queries preserve active order, next line and interlude results of stateless lookup
