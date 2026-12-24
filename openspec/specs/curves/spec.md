# curves Specification

## Purpose

TBD - created by archiving change fix-governor-transition-curves-reaction. Update Purpose after archive.

## Requirements

### Requirement: Envelope release_at validation and circular wrap smoothing

`Curve::validate` for `KIND_ENVELOPE` SHALL require `release_at >= 0.0 && (release_at == 0.0 || release_at >= attack)`.
When `WRAP` is active with `[min, max)` and `smoothing_seconds > 0.0`, `Curve::evaluate` SHALL
smooth along the shortest circular arc across `[min, max)` using `wrap_range`.

#### Scenario: Envelope with release_at before attack is rejected

- **WHEN** a `KIND_ENVELOPE` curve has `0.0 < release_at < attack` or `release_at < 0.0`
- **THEN** `Curve::validate` returns `Err(CurveError)`

#### Scenario: Circular smoothing crosses wrap seam

- **WHEN** a `WRAP` curve in `[0, 360)` with `smoothing_seconds > 0` transitions from `350` to `10`
- **THEN** smoothing interpolates through `0` rather than backward through `180`
