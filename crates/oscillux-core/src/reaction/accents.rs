// SPDX-License-Identifier: AGPL-3.0-only
//! Optional visual response after latency correction. Never feed these
//! presentation envelopes back into the onset detector or beat clock.
use super::{Reaction, AMPLITUDE, BASS, BASS_IMPACT, MID, ONSET, TREBLE};

#[derive(Clone, Copy, Debug, Default)]
pub(super) struct Accents {
    last_ms: Option<f64>,
    bands: [f64; 3],
    peaks: [Accent; 2],
}

#[derive(Clone, Copy, Debug, Default)]
struct Accent {
    mean: f64,
    deviation: f64,
    previous: f64,
    last_hit: Option<f64>,
    envelope: f64,
}

fn follow(previous: f64, input: f64, dt: f64, tau: f64) -> f64 {
    input + (previous - input) * libm::exp(-dt / tau)
}

impl Accent {
    fn update(&mut self, input: f64, now: f64, dt: f64, spacing: f64, release: f64) -> f64 {
        // The mapper already normalized the detector. Relative contrast can
        // lift a quiet edge, but a busy passage must not erase a full hit.
        let contrast = ((input - self.mean) / self.deviation.max(0.08) - 0.8) / 1.5;
        let strength = if input > 0.06 {
            input.max(contrast)
        } else {
            0.0
        };
        self.mean = follow(self.mean, input, dt, 800.0);
        self.deviation = follow(self.deviation, (input - self.mean).abs(), dt, 2500.0);
        self.envelope = follow(self.envelope, 0.0, dt, release);
        // Only a rising edge can fire. A sustained peak suppressed inside
        // the refractory window must not reappear when the window ends.
        if input > self.previous && strength > 0.0 {
            if self.last_hit.is_none_or(|t| now - t >= spacing) {
                self.last_hit = Some(now);
                self.envelope = self.envelope.max(strength.min(1.0));
            } else if self.last_hit.is_some_and(|t| now - t <= 30.0) {
                // Track the attack of this same transient.
                self.envelope = self.envelope.max(strength.min(1.0));
            }
        }
        self.envelope
    }
}

impl Accents {
    pub(super) fn apply(&mut self, now: f64, out: &mut Reaction) {
        if self.last_ms.is_some_and(|t| now < t || now - t > 500.0) {
            *self = Self::default();
        }
        let dt = self.last_ms.map_or(0.0, |t| now - t);
        let values = &mut out.mapped.values;
        let audible = values[AMPLITUDE] > 0.0;
        for (i, (slot, attack, release)) in [
            (BASS, 25.0, 180.0),
            (MID, 35.0, 140.0),
            (TREBLE, 12.0, 80.0),
        ]
        .into_iter()
        .enumerate()
        {
            let input = if audible {
                values[slot].clamp(0.0, 1.0)
            } else {
                0.0
            };
            let tau = if input > self.bands[i] {
                attack
            } else {
                release
            };
            self.bands[i] = if self.last_ms.is_none() {
                input
            } else {
                follow(self.bands[i], input, dt, tau)
            };
            values[slot] = self.bands[i];
        }
        self.last_ms = Some(now);
        let spacing = if out.tempo_bpm > 0.0 {
            (21000.0 / out.tempo_bpm).clamp(55.0, 180.0)
        } else {
            100.0
        };
        for (i, (slot, release)) in [(ONSET, 85.0), (BASS_IMPACT, 135.0)]
            .into_iter()
            .enumerate()
        {
            let input = if audible {
                values[slot].clamp(0.0, 1.0)
            } else {
                0.0
            };
            // The sampler can still be releasing a previous peak during silence.
            // Remember that raw level so unmuting cannot create a rising edge.
            let raw = values[slot].clamp(0.0, 1.0);
            values[slot] = self.peaks[i].update(input, now, dt, spacing, release);
            self.peaks[i].previous = raw;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn elapsed_time_and_silent_release() {
        for fps in [30, 60, 120] {
            let mut shape = Accents::default();
            let mut r = Reaction::ZERO;
            r.mapped.values[AMPLITUDE] = 1.0;
            r.mapped.values[BASS] = 1.0;
            r.mapped.values[ONSET] = 1.0;
            shape.apply(0.0, &mut r);
            assert_eq!(r.mapped.values[ONSET], 1.0);
            for i in 1..=fps {
                r = Reaction::ZERO;
                r.mapped.values[ONSET] = 1.0;
                shape.apply(f64::from(i) * 1000.0 / f64::from(fps), &mut r);
            }
            assert!((r.mapped.values[BASS] - libm::exp(-1000.0 / 180.0)).abs() < 1e-12);
            assert!((r.mapped.values[ONSET] - libm::exp(-1000.0 / 85.0)).abs() < 1e-12);
        }
    }

    #[test]
    fn no_delayed_retrigger_and_fast_beats_survive() {
        let mut a = Accents::default();
        let mut r = Reaction::ZERO;
        r.tempo_bpm = 200.0;
        r.mapped.values[AMPLITUDE] = 1.0;
        for beat in 0..12 {
            for offset in [0, 40, 80, 120, 200] {
                r.mapped.values[BASS_IMPACT] = if offset == 40 || offset == 200 {
                    0.0
                } else {
                    1.0
                };
                a.apply(f64::from(beat * 300 + offset), &mut r);
                let peak = r.mapped.values[BASS_IMPACT];
                if offset == 0 {
                    assert!(peak > 0.8);
                } else {
                    assert!(peak < 0.8);
                }
            }
        }
    }
}
