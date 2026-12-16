# wasm-packaging Specification

## Purpose

Keep the player runtime within its download budget while allowing hosts to load optional
media features from the same npm package.

## Requirements

### Requirement: Independent runtime and media entry points
The npm package SHALL keep the 0.2.27 runtime interface at its existing entry point and
offer independent media bindings with TypeScript declarations at `@oscillux/core/media.js`.
The packager SHALL reject either WebAssembly module exceeding 102400 gzip bytes and record
both sizes. The native C interface SHALL continue to expose both sets of functions.

#### Scenario: Existing player
- **WHEN** a player initializes the default entry without the optional module
- **THEN** the runtime conformance vectors and documented bindings remain available

#### Scenario: A host opts into media
- **WHEN** a host loads and initializes the media entry
- **THEN** it can use palette extraction, waveform, photo animation, lyrics and Sweet Fades
  with memory independent of the player
