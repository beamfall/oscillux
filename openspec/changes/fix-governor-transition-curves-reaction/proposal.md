<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Fix Governor, TransitionScheduler, Curves, and ReactionSampler edge cases

Ticket: CORE-5081.

## Why

Field and conformance audits identified edge-case bugs across five core timing/control modules:
- `WindowGovernor` treated p99 > `interval_ms` (without vsync jitter headroom) as overload, ignored delivery flags or present percentiles when one percentile was `None`, and incremented `stable_streak` on over-budget windows below `demote_windows`.
- `Governor` ignored sustained `250..1000 ms` stalls indefinitely and lacked exponential promotion backoff when bouncing between levels.
- `TransitionScheduler` did not shift active schedules or auto-advance anchors on backward seeks, could hang in `STATE_WAITING` when beat confidence dropped, and lost bar progress across brief confidence dips or tempo changes.
- `Curves` accepted invalid `KIND_ENVELOPE` configurations with `0 < release_at < attack` or `release_at < 0`, and smoothed `WRAP` curves linearly across the wrap seam instead of along the shortest circular arc.
- `ReactionSampler` double-compensated the V4 beat tracker by using `analysis_latency_ms` (`7.7 ms`) instead of its separate `beat_latency_ms` (`3.0 ms`), left `transient_done` stale on backward seeks, and had no upper tempo bound.

## What Changes

- `WindowGovernor`: add `P99_JITTER_FACTOR = 1.05`, evaluate `p95_over`, `p99_over`, `starved`, and `dropping` independently, and increment `stable_streak` only when `!over_budget`.
- `Governor`: add `STALL_CEILING_FACTOR = 4.0` so consecutive `250..1000 ms` frames count as slow samples once `stall_streak >= 2`, and add exponential `promote_backoff_shift` (max `4`) with probation tracking, mirrored in `tools/shader/governor.mjs`.
- `TransitionScheduler`: add `UNCONFIDENT_WAIT_GRACE_SECONDS = 0.5`, shift active schedules and anchors on backward seeks, release `STATE_WAITING` after `0.5 s` without confidence, and retain `last_confident_bar` / `carried_bars`, mirrored in Python, JS, and Swift.
- `Curves`: validate `release_at >= 0.0 && (release_at == 0.0 || release_at >= attack)` for `KIND_ENVELOPE`, extract `wrap_range`, and smooth `WRAP` curves along the shortest circular arc.
- `ReactionSampler`: add `beat_latency_ms` (extensible `ReactionConfig` size `104` with `96`-byte v1 FFI compatibility), `MAX_TEMPO_BPM = 1000.0`, and `transient_done = 0` reset on backward seek.

## Non-goals

- Unified P2/DRS thermal-aware governor is deferred.
- Changing `GovernorConfig` defaults (`pause_gap_ms = 250.0`, `promote_refresh_factor = 1.1`) or breaking `OSCILLUX_ABI_VERSION = 1u`.

## Failure modes

- A v1 FFI caller passing a 96-byte `OscilluxReactionConfig` reads/writes past 96 bytes if `CONFIG_SIZE_V1` is not handled explicitly.
- Cross-language ports (`tools/shader/governor.mjs`, `hosts/web/transition.js`, `TransitionDirector.swift`) drift from Rust if not updated identically.

## Acceptance evidence

- `python3 -I tools/window-governor-vectors.py --check`, `make transition-vectors-check`, `make reaction-vectors-check`, `node tools/shader/test-governor.mjs`.
- `cargo fmt --all --check`, `cargo clippy --workspace --all-targets -- -D warnings`.
- Core unit + vector tests, `make reaction-photon` (DSP 3 & 4), FFI ABI/layout/robustness/realtime tests, and `make spdx`.

## Rollback

Revert the commit on `core-5081/governor-transition-reaction`; v1 96-byte FFI callers remain compatible in both directions.
