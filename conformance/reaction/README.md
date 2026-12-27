<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Reaction sampler vectors

The reaction sampler (`crates/oscillux-core/src/reaction.rs`, C `oscillux_reaction_*`) turns
mapped analysis hops into the audio values of one display frame at the moment its light reaches
the viewer. This file specifies it; `vectors.json` pins it. `tools/reaction-vectors.py`, an
independent standard-library model written from this file, wrote `vectors.json`; Rust output
was never used as a golden. `make gate` runs `python3 -I tools/reaction-vectors.py --check`
(fails if the model would write a different file) and `crates/oscillux-core/tests/reaction_vectors.rs`
(fails if the sampler does not reproduce every step), which `make test-wasi` also runs on wasm32.

The model evaluates exponentials from the exact binary64 input with 48 decimal digits of
precision, then converts the result to binary64. This keeps the checked-in bytes independent
of the host math library. The sampler still uses its existing real-time implementation.

Tolerance: every float output within `1e-12` absolute (the model's `exp` and the core's
`libm::exp` may differ in the last place), every integer output and every call result exact.
Spectrum bins are compared after rounding to `f32`.

## Optional visual accents

Call `oscillux_reaction_set_visual_accents(sampler, 1)` once after creation or use
`setVisualAccents(true)` in the Apple host, Android or WebAssembly wrapper.
Select 0 to return to the standard response. The switch affects every visual
that consumes this sampler's mapped values. It does not change the catalog,
beat clock, spectrum or shader layout. Visuals must use a shaped field to show a difference.
The vectors below specify the default, disabled mode.

When enabled, after beat sampling, use the transient high-water time in ms. A reset,
backward seek or gap over 500 ms clears history. On first sample copy the three bands.
Then approach each input with exponential attack/release constants in milliseconds
of 25/180 (bass), 35/140 (mid) and 12/80 (treble). Clamp inputs to [0,1]. Zero
amplitude supplies zero input to all five envelopes.

For onset and bass impact separately, use the previous mean and absolute deviation
to compute contrast `((input - mean) / max(deviation, 0.08) - 0.8) / 1.5`.
Strength is zero up to 0.06 and otherwise the greater of input and contrast.
Update mean toward input over 800 ms and deviation toward the absolute difference
from that updated mean over 2500 ms. Release peaks toward zero over 85 and 135 ms.
A rising input with positive strength can raise the peak to the clamped strength.
Allow 30 ms for the same attack, then suppress until 35% of the beat period
(clamped to 55–180 ms, 100 ms without tempo). A suppressed sustained peak cannot
trigger on timeout. All approaches use `target + (old - target) * exp(-dt / tau)`.
The unit tests in `reaction/accents.rs` check cadence, silence and fast retriggers.

## Model

All times are media-timeline milliseconds. Slots: AMPLITUDE 0, LEVEL 1, BASS 2, MID 3, TREBLE 4,
ONSET 5, BASS_IMPACT 6, FLUX 7, CENTROID 8; transients are ONSET, BASS_IMPACT and FLUX (releases
`onset_release_ms`, `bass_impact_release_ms`, `flux_release_ms`), the other six are continuous.
`frac(x) = x - floor(x)` (returning `0` if floating-point rounding reaches `1`), `wrap(x) = x - floor(x + 0.5)`.

**Configuration.** `struct_size` 104 (`96` for v1 FFI callers, defaulting `beat_latency_ms` to
`analysis_latency_ms`), `capacity` in `1..=65536`, the six latencies (output, display,
render-ahead, analysis, onset, beat) finite and `>= 0`, the three releases and the pulse
decay and rise finite and `> 0`, `phase_lock_gain` in `[0, 1]`. Defaults: capacity 256, no
output, display or render-ahead latency, releases 60 / 150 / 60, pulse decay `1000/9`, pulse
rise 30, gain 0.1, and DSP version 3's latencies. `for_dsp(version, rate)` takes the
(analysis, onset, beat) row of version 1 (10.6, 16.0, 10.6), 2 (7.7, 13.3, 7.7), 3 (7.7, 13.3, 7.7)
or 4 (7.7, 13.3, 3.0), each multiplied by `48000 / rate`; another version or rate 0 has none.

**Push** `(m, mapped, beat?)` is refused (state unchanged) as *invalid* when `m` is not finite or
below the last pushed `m`, a mapped value or bin is not finite, or the beat has a non-finite
tempo, phase, bar phase or confidence, tempo `< 0` or `> 1000` or positive tempo with
`tempo / 60000 == 0`, a phase outside `[0, 1)` or `beat_in_bar >= 16`; then as *full* when
`capacity` hops are queued. Otherwise the hop is queued.

**Beat clock** `set(clock?)`: a clock is *invalid* unless its time, tempo and phases are
finite, `0 < tempo <= 1000` with `tempo / 60000 > 0`, both phases in `[0, 1)`, `beats_per_bar`
in `1..=16` and `reserved` 0. A valid clock, or none, replaces the stored one. **Reset** empties the
queue and returns every state below to its initial value; the configuration stays.

**Sample** `(time)`: a non-finite time or a non-finite `t = time + render_ahead + display - output`
is *invalid* and changes nothing. Otherwise let `last_t` be the transient high-water mark (initially
none): if `last_t` exists and `last_t - t > 100` (a backward seek), reset all three transient peaks
to initial, reset queued transient consumption (`transient_done = 0`), and set `last_t = t`,
`transient_t = t`; else if `last_t` exists and `t < last_t` (small backward jitter of at most `100` ms),
keep `last_t` and set `transient_t = last_t`; otherwise set `last_t = t`, `transient_t = t`. Then, in order:

1. *Transients.* Walk the queued hops not yet used for transients, oldest first, while
   `m - onset_latency <= t`. For each transient slot, if the hop's value `v >= level(peak, transient_t)`
   the peak becomes `{value v, hold_until m, release_from none}`.
2. *Continuous.* Pop the oldest hop while `m - analysis_latency <= t`; if it was not yet used for
   transients, apply step 1's rule to it now. Then *accept* it (below) as the current hop.
3. *Values.* With a current hop `a` and a next queued hop `b` with `b.m > a.m`:
   `w = clamp((t - (a.m - analysis_latency)) / (b.m - a.m), 0, 1)` and each continuous slot is
   `x + (y - x) * w`; each bin is the same in double precision, rounded to `f32`. With no such
   `b` the slots and bins hold `a`'s. With no current hop they are 0. For each transient: if
   `release_from` is none and `transient_t >= hold_until`, `release_from = transient_t`; the slot
   is `level(peak, transient_t)`, where `level` is `value * exp(-(x - from) / release)` when
   `release_from = from` and `x > from`, else `value`. The initial peak is `{0, -inf, none}`.
4. *Beat* (below).

**Accept** a hop at `m`, `beat_event = m - beat_latency`, `continuous_event = m - analysis_latency`.
With a beat of tempo `> 0`: the bar length is `n = floor((beat_in_bar + beat_phase) / bar_phase + 0.5)`
when `bar_phase > 0`, `1 <= n <= 16` and `beat_in_bar < n`, else `max(fallback, beat_in_bar + 1)` with fallback the
previous tracker reference's bar length or 4. If a previous tracker reference exists and the
tempo differs from its tempo by more than 6% of it, the lock offset becomes 0. The tracker
reference becomes `{origin beat_event, tempo, beats beat_phase, bar_beats beat_in_bar + beat_phase,
bar length n, confidence, active confidence > 0}`. With a beat of tempo 0 the tracker reference
and the lock offset are cleared; a hop without a beat keeps both. Then the phase lock: with a
tracker reference that is active, gain `> 0`, this hop's ONSET `>= 0.5` and the previous accepted
hop's `< 0.5` (initially 0), `err = wrap(beats_at(continuous_event) + lock_offset)`; if `|err| < 0.15`,
`lock_offset = wrap(lock_offset - gain * err)`. A reference at `x` has
`beats_at(x) = beats + (x - origin) * tempo / 60000` and `bar_at(x)` the same from `bar_beats`.

**Reference.** A stored clock gives `{origin time, tempo, beats beat_index + beat_phase,
bar_beats bar_phase * beats_per_bar, beats_per_bar, confidence 1, active}` (absolute mode).
Otherwise the tracker reference with the lock offset added to `beats` and `bar_beats`.

**Beat.** Without a reference: set the resync flag and leave every beat output 0 (`locked` 0). With one, `p = tempo / 60000`, bar length `B`,
`bar_index(bb, ph) = min(k mod B, B - 1)` with `k = floor(bb - ph + 0.5)` (mod into `[0, B)`).
Storing a clock sets a re-anchor flag, which every sample clears. The follower resyncs when there is
none, the resync flag is set, `last_t - t > 100`, `t - last_t > 500`, or the re-anchor flag is
set with `t < last_t`; the resync flag is then cleared. When not resyncing and `t < last_t` (a
backward step of at most `100` ms), the follower state stays held. Resync: `beats = beats_at(t)`
in absolute mode; in tracker mode, `phase = frac(beats_at(t))`, `beats = phase` when there was no
previous follower, or `phase + floor(reached - phase + 0.5)` with `reached = prev_beats + max(t - prev_last_t, 0) * prev_rate`
(plus `1` if `beats < prev_beats`); `in_bar = bar_index(bar_at(t), frac(beats))`; `rate = p`, `corr = 0`; not pulsed. Otherwise with `dt = t - last_t`:
`R = beats_at(t)`; in absolute mode with the re-anchor flag set, `rate = p` and
`beats += floor(R - (beats + dt * rate) + 0.5)`; `rate += (p - rate) * (1 - exp(-dt / 1000))`; `err = wrap(R - (beats + dt * rate))`,
`corr += (clamp(err / (500 * rate), -0.15, 0.15) - corr) * (1 - exp(-dt / 250))` (target 0 when
`rate` is 0), `n = beats + dt * rate * (1 + corr)`, `s = R + floor(n - R + 0.5)`; `beats = s` when
`|n - s| < 1e-9` and `s >= beats`, else `beats = n`; when `floor(beats)` increased, `in_bar = bar_index(bar_at(t), frac(beats))`, `pulsed = active`,
`pulsed_down = active and in_bar == 0`. Either way `last_t = t` and `in_bar` is reduced mod `B`.
Outputs with `ph = frac(beats)` and `v = rate * (1 + corr)`: when `v > 0`, `decay = exp(-(ph / v) / pulse_decay)` and
`rise = exp(-(((1 - ph) / v) / pulse_rise)^2)` (both `0` when `v <= 0`); `beat = max(pulsed ? decay : 0, active ? rise : 0)`,
`downbeat` the same with `pulsed_down` and `active and (in_bar + 1) mod B == 0`;
`beat_phase = ph`, `bar_phase = min((in_bar + ph) / B, 1 - 2^-53)`, tempo, confidence, `beat_in_bar = in_bar`,
`beat_count = floor(beats)`, `locked` 1.

## Vectors

`vectors.json` holds `for_dsp` rows, configuration validity cases and scenarios. A scenario has
a full `config` and `steps`: `push` (media time, nine values, optional 64-bin spectrum, optional
beat, expected `ok` / `invalid` / `full`), `clock` (a clock or null, expected result), `reset`,
and `sample` (time and either `invalid` or every output, the number of queued hops after it and,
when the scenario carries spectra, the 64 bins). Non-finite inputs are the strings `NaN`,
`Infinity` and `-Infinity`. The scenarios cover tracked click trains at 30, 60 and 120 Hz with
output, display and render-ahead latency, the phase lock, a host clock and its replacement and
removal, seeks back and forward, small backward jitter hold, tracker dropout resync, reset, tempo
changes, a zero-tempo beat, beats without a tracker output, bar-length inference and fallback,
onset latency below analysis latency, interpolated spectra, equal hop times and every refusal.
