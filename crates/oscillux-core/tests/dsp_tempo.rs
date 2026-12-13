// SPDX-License-Identifier: AGPL-3.0-only
//! Vectors for dsp::estimate_tempo on synthetic onset envelopes.

use oscillux_core::dsp::{estimate_tempo, TEMPO_MAX_BPM, TEMPO_MIN_BPM};

const RATE: f64 = 100.0;

/// A pulse every `60 / bpm` seconds for `seconds`, with a deterministic weak off-beat ripple.
fn pulses(bpm: f64, seconds: f64) -> Vec<f64> {
    let n = (seconds * RATE) as usize;
    let mut out = vec![0.05; n];
    let period = 60.0 * RATE / bpm;
    let mut k = 0.0;
    while (k * period) < n as f64 {
        out[(k * period).round() as usize] = 1.0;
        k += 1.0;
    }
    out
}

fn bpm(onset: &[f64]) -> f64 {
    estimate_tempo(onset, RATE).expect("tempo").bpm
}

#[test]
fn pulse_trains_read_their_beat_rate() {
    for want in [75.0, 90.0, 100.0, 120.0, 128.0, 140.0, 170.0] {
        let got = bpm(&pulses(want, 30.0));
        assert!((got - want).abs() <= 1.5, "got {got}, want {want}");
    }
}

#[test]
fn pulse_train_beats_its_slower_multiples() {
    // 60 BPM is a harmonic of 120 BPM and also in range; the comb must pick 120.
    let got = bpm(&pulses(120.0, 30.0));
    assert!((got - 120.0).abs() <= 1.0, "got {got}");
}

#[test]
fn confidence_is_high_for_a_clean_train_and_in_range() {
    let t = estimate_tempo(&pulses(120.0, 30.0), RATE).unwrap();
    assert!(t.confidence > 0.5 && t.confidence <= 1.0, "{t:?}");
    assert!((TEMPO_MIN_BPM..=TEMPO_MAX_BPM).contains(&t.bpm));
}

#[test]
fn degenerate_input_has_no_estimate() {
    assert_eq!(estimate_tempo(&[], RATE), None);
    assert_eq!(estimate_tempo(&vec![0.3; 3000], RATE), None);
    assert_eq!(estimate_tempo(&pulses(120.0, 4.0), RATE), None);
    assert_eq!(estimate_tempo(&pulses(120.0, 30.0), 5.0), None);
    assert_eq!(estimate_tempo(&pulses(120.0, 30.0), f64::NAN), None);
}

#[test]
fn non_finite_samples_read_as_zero_and_result_is_deterministic() {
    let mut env = pulses(120.0, 30.0);
    env[7] = f64::NAN;
    env[9] = f64::INFINITY;
    let a = estimate_tempo(&env, RATE).unwrap();
    let b = estimate_tempo(&env, RATE).unwrap();
    assert_eq!(a.bpm.to_bits(), b.bpm.to_bits());
    assert!((a.bpm - 120.0).abs() <= 1.5);
}
