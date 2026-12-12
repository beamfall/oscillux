// SPDX-License-Identifier: AGPL-3.0-only
//! Vectors for dsp::integrated_loudness: the EBU Tech 3341 reference tones and the gates.

use oscillux_core::dsp::{integrated_loudness, LUFS_FLOOR};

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
fn tech3341_stereo_reference_tone_reads_minus_23() {
    near(
        integrated_loudness(&tone(-23.0, 20, 48_000, 2), 48_000, 2),
        -23.0,
        0.1,
    );
    near(
        integrated_loudness(&tone(-23.0, 20, 44_100, 2), 44_100, 2),
        -23.0,
        0.1,
    );
    near(
        integrated_loudness(&tone(-33.0, 20, 48_000, 2), 48_000, 2),
        -33.0,
        0.1,
    );
}

#[test]
fn one_channel_reads_three_lu_below_two() {
    near(
        integrated_loudness(&tone(-23.0, 20, 48_000, 1), 48_000, 1),
        -26.0,
        0.1,
    );
}

#[test]
fn silence_and_degenerate_input_read_the_floor() {
    assert_eq!(
        integrated_loudness(&vec![0.0; 96_000 * 2], 48_000, 2),
        LUFS_FLOOR
    );
    // Three 100 ms steps are less than one 400 ms block.
    assert_eq!(
        integrated_loudness(&tone(-23.0, 1, 48_000, 2)[..14_400 * 2], 48_000, 2),
        LUFS_FLOOR
    );
    assert_eq!(integrated_loudness(&[], 48_000, 2), LUFS_FLOOR);
    assert_eq!(
        integrated_loudness(&tone(-23.0, 5, 48_000, 2), 48_000, 0),
        LUFS_FLOOR
    );
    assert_eq!(
        integrated_loudness(&tone(-23.0, 5, 4_000, 2), 4_000, 2),
        LUFS_FLOOR
    );
}

#[test]
fn absolute_gate_drops_a_tone_below_minus_70() {
    assert_eq!(
        integrated_loudness(&tone(-75.0, 10, 48_000, 2), 48_000, 2),
        LUFS_FLOOR
    );
}

#[test]
fn relative_gate_ignores_a_much_quieter_passage() {
    let mut pcm = tone(-20.0, 10, 48_000, 2);
    pcm.extend(tone(-50.0, 20, 48_000, 2));
    let got = integrated_loudness(&pcm, 48_000, 2);
    near(got, -20.0, 0.15);
    assert!(got < -19.9);
}

#[test]
fn non_finite_samples_read_as_silence() {
    let mut pcm = tone(-23.0, 5, 48_000, 2);
    pcm[10] = f32::NAN;
    pcm[11] = f32::INFINITY;
    near(integrated_loudness(&pcm, 48_000, 2), -23.0, 0.1);
}
