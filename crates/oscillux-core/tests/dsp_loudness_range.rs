// SPDX-License-Identifier: AGPL-3.0-only
//! Vectors for dsp::loudness_range: EBU Tech 3342 style programmes and the gates.

use oscillux_core::dsp::loudness_range;

fn tone(db: f64, seconds: usize, rate: u32, channels: usize) -> Vec<f32> {
    let amp = 10f64.powf(db / 20.0);
    let n = seconds * rate as usize;
    let mut out = Vec::with_capacity(n * channels);
    for i in 0..n {
        let s = (amp * (2.0 * std::f64::consts::PI * 997.0 * i as f64 / rate as f64).sin()) as f32;
        out.extend(std::iter::repeat_n(s, channels));
    }
    out
}

fn near(got: f64, want: f64, tol: f64) {
    assert!((got - want).abs() <= tol, "got {got}, want {want} +- {tol}");
}

#[test]
fn constant_tone_has_zero_range() {
    near(
        loudness_range(&tone(-23.0, 20, 48_000, 2), 48_000, 2),
        0.0,
        0.05,
    );
}

#[test]
fn tech3342_case1_two_levels_ten_lu_apart_read_10() {
    let mut pcm = tone(-20.0, 20, 48_000, 2);
    pcm.extend(tone(-30.0, 20, 48_000, 2));
    near(loudness_range(&pcm, 48_000, 2), 10.0, 0.1);
    let mut pcm = tone(-20.0, 20, 44_100, 2);
    pcm.extend(tone(-30.0, 20, 44_100, 2));
    near(loudness_range(&pcm, 44_100, 2), 10.0, 0.1);
}

#[test]
fn tech3342_case2_fifteen_lu_apart_read_15() {
    let mut pcm = tone(-40.0, 20, 48_000, 2);
    pcm.extend(tone(-25.0, 20, 48_000, 2));
    near(loudness_range(&pcm, 48_000, 2), 15.0, 0.1);
}

#[test]
fn relative_gate_drops_a_passage_more_than_20_lu_below() {
    // -50 LUFS is 30 LU under the loud part, so it is gated away and the range stays flat.
    let mut pcm = tone(-20.0, 30, 48_000, 2);
    pcm.extend(tone(-50.0, 6, 48_000, 2));
    near(loudness_range(&pcm, 48_000, 2), 0.0, 0.5);
}

#[test]
fn absolute_gate_and_degenerate_input_read_zero() {
    assert_eq!(loudness_range(&tone(-80.0, 20, 48_000, 2), 48_000, 2), 0.0);
    assert_eq!(loudness_range(&[], 48_000, 2), 0.0);
    // Shorter than one 3 s window.
    assert_eq!(loudness_range(&tone(-20.0, 2, 48_000, 2), 48_000, 2), 0.0);
    assert_eq!(loudness_range(&tone(-20.0, 5, 48_000, 2), 48_000, 0), 0.0);
    assert_eq!(loudness_range(&tone(-20.0, 5, 4_000, 2), 4_000, 2), 0.0);
}

#[test]
fn non_finite_samples_read_as_silence() {
    let mut pcm = tone(-20.0, 10, 48_000, 2);
    pcm[1000] = f32::NAN;
    pcm[2000] = f32::INFINITY;
    assert!(loudness_range(&pcm, 48_000, 2).is_finite());
}

#[test]
fn result_is_deterministic() {
    let mut pcm = tone(-20.0, 10, 48_000, 2);
    pcm.extend(tone(-28.0, 10, 48_000, 2));
    assert_eq!(
        loudness_range(&pcm, 48_000, 2).to_bits(),
        loudness_range(&pcm, 48_000, 2).to_bits()
    );
}
