// SPDX-License-Identifier: AGPL-3.0-only
//! Vectors for dsp::spectral_summary and dsp::stereo_width on synthetic signals.

use oscillux_core::dsp::{spectral_summary, stereo_width};

const RATE: u32 = 48_000;

fn sine(hz: f64, amp: f64, seconds: usize) -> Vec<f32> {
    (0..seconds * RATE as usize)
        .map(|i| (amp * (2.0 * std::f64::consts::PI * hz * i as f64 / RATE as f64).sin()) as f32)
        .collect()
}

fn noise(amp: f64, seconds: usize) -> Vec<f32> {
    let mut state = 0x2545_F491_4F6C_DD1Du64;
    (0..seconds * RATE as usize)
        .map(|_| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (amp * ((state >> 11) as f64 / (1u64 << 53) as f64 * 2.0 - 1.0)) as f32
        })
        .collect()
}

/// Short noise bursts, one every `period_s`, over silence.
fn clicks(period_s: f64, seconds: usize) -> Vec<f32> {
    let mut out = vec![0.0f32; seconds * RATE as usize];
    let burst = noise(0.8, 1);
    let mut t = 0.0;
    while (t * RATE as f64) as usize + 960 < out.len() {
        let at = (t * RATE as f64) as usize;
        out[at..at + 960].copy_from_slice(&burst[..960]);
        t += period_s;
    }
    out
}

#[test]
fn a_sine_centres_on_its_pitch_with_a_narrow_spread() {
    for hz in [250.0, 1_000.0, 4_000.0] {
        let s = spectral_summary(&sine(hz, 0.5, 2), RATE, 1).unwrap();
        assert!((s.log_centroid - hz.log2()).abs() < 0.05, "{hz}: {s:?}");
        assert!(s.log_spread < 0.2, "{hz}: {s:?}");
        assert!(s.flux < 0.01, "{hz}: {s:?}");
    }
}

#[test]
fn higher_pitch_and_broader_spectrum_move_centroid_and_spread() {
    let low = spectral_summary(&sine(300.0, 0.5, 2), RATE, 1).unwrap();
    let high = spectral_summary(&sine(3_000.0, 0.5, 2), RATE, 1).unwrap();
    let white = spectral_summary(&noise(0.5, 2), RATE, 1).unwrap();
    assert!(high.log_centroid > low.log_centroid + 3.0);
    assert!(white.log_spread > 5.0 * high.log_spread);
}

#[test]
fn level_does_not_change_the_summary() {
    let loud = spectral_summary(&noise(0.5, 2), RATE, 1).unwrap();
    let quiet = spectral_summary(&noise(0.05, 2), RATE, 1).unwrap();
    assert!((loud.log_centroid - quiet.log_centroid).abs() < 1e-6);
    assert!((loud.log_spread - quiet.log_spread).abs() < 1e-6);
    assert!((loud.flux - quiet.flux).abs() < 1e-6);
}

#[test]
fn onset_rate_counts_the_clicks_and_a_steady_tone_has_none() {
    for period in [0.5, 0.25] {
        let s = spectral_summary(&clicks(period, 8), RATE, 1).unwrap();
        let want = 1.0 / period;
        assert!(
            (s.onset_rate_hz - want).abs() < 0.2 * want,
            "{period}: {s:?}"
        );
        assert!(s.flux > 0.0);
    }
    assert_eq!(
        spectral_summary(&sine(440.0, 0.5, 4), RATE, 1)
            .unwrap()
            .onset_rate_hz,
        0.0
    );
}

#[test]
fn refuses_what_it_cannot_measure() {
    let tone = sine(440.0, 0.5, 2);
    assert!(spectral_summary(&tone, RATE, 0).is_none());
    assert!(spectral_summary(&tone[..tone.len() - 1], RATE, 2).is_none());
    assert!(spectral_summary(&tone, 8_000, 1).is_none());
    assert!(spectral_summary(&tone[..4_000], RATE, 1).is_none());
    assert!(spectral_summary(&vec![0.0; 96_000], RATE, 1).is_none());
}

#[test]
fn is_deterministic_and_channel_order_free() {
    let mono = noise(0.3, 2);
    let a = spectral_summary(&mono, RATE, 1).unwrap();
    assert_eq!(a, spectral_summary(&mono, RATE, 1).unwrap());
    let stereo: Vec<f32> = mono.iter().flat_map(|&s| [s, s]).collect();
    let b = spectral_summary(&stereo, RATE, 2).unwrap();
    assert!((a.log_centroid - b.log_centroid).abs() < 1e-12);
}

#[test]
fn stereo_width_matches_the_mid_side_definition() {
    let a = noise(0.4, 1);
    let mut b = noise(0.4, 2);
    b.truncate(a.len());
    let interleave = |l: &[f32], r: &[f32]| -> Vec<f32> {
        l.iter().zip(r).flat_map(|(&x, &y)| [x, y]).collect()
    };
    assert_eq!(stereo_width(&interleave(&a, &a), 2), 0.0);
    let anti: Vec<f32> = a.iter().map(|s| -s).collect();
    assert!((stereo_width(&interleave(&a, &anti), 2) - 1.0).abs() < 1e-12);
    let silent = vec![0.0f32; a.len()];
    assert!((stereo_width(&interleave(&a, &silent), 2) - 0.5).abs() < 1e-12);
    // Independent noise of equal power sits near 0.5.
    let other: Vec<f32> = noise(0.4, 1).iter().rev().copied().collect();
    let w = stereo_width(&interleave(&a, &other), 2);
    assert!((w - 0.5).abs() < 0.05, "{w}");
    let _ = b;
}

#[test]
fn stereo_width_is_zero_for_mono_silence_and_bad_layouts() {
    let a = noise(0.4, 1);
    assert_eq!(stereo_width(&a, 1), 0.0);
    assert_eq!(stereo_width(&a, 0), 0.0);
    assert_eq!(stereo_width(&vec![0.0; 1000], 2), 0.0);
    assert_eq!(stereo_width(&a[..a.len() - 1], 2), 0.0);
    let mut bad = vec![0.5f32; 100];
    bad[3] = f32::NAN;
    assert!(stereo_width(&bad, 2).is_finite());
}
