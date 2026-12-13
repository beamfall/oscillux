// SPDX-License-Identifier: AGPL-3.0-only
//! Vectors for dsp::log_mel_bands on synthetic signals.

use oscillux_core::dsp::log_mel_bands;

const RATE: u32 = 48_000;

fn sine(hz: f64, amp: f64, seconds: usize) -> Vec<f32> {
    (0..seconds * RATE as usize)
        .map(|i| (amp * (2.0 * std::f64::consts::PI * hz * i as f64 / RATE as f64).sin()) as f32)
        .collect()
}

fn noise(amp: f64, seconds: usize) -> Vec<f32> {
    // Deterministic xorshift white noise.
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

fn argmax(v: &[f64]) -> usize {
    (0..v.len()).max_by(|&a, &b| v[a].total_cmp(&v[b])).unwrap()
}

#[test]
fn a_sine_peaks_in_its_band_and_higher_pitch_moves_the_peak_up() {
    let low = log_mel_bands(&sine(200.0, 0.5, 2), RATE, 1, 20).unwrap();
    let mid = log_mel_bands(&sine(2_000.0, 0.5, 2), RATE, 1, 20).unwrap();
    let high = log_mel_bands(&sine(8_000.0, 0.5, 2), RATE, 1, 20).unwrap();
    assert_eq!(low.len(), 20);
    assert!(argmax(&low) < argmax(&mid) && argmax(&mid) < argmax(&high));
}

#[test]
fn level_scales_every_band_by_the_same_log_step() {
    let loud = log_mel_bands(&noise(0.5, 2), RATE, 1, 20).unwrap();
    let quiet = log_mel_bands(&noise(0.05, 2), RATE, 1, 20).unwrap();
    for (l, q) in loud.iter().zip(&quiet) {
        // 20 dB in amplitude is 2 in log10 of power.
        assert!((l - q - 2.0).abs() < 0.02, "{l} {q}");
    }
}

#[test]
fn white_noise_is_roughly_flat_across_bands() {
    let bands = log_mel_bands(&noise(0.5, 4), RATE, 1, 20).unwrap();
    let (lo, hi) = bands
        .iter()
        .fold((f64::MAX, f64::MIN), |(lo, hi), &v| (lo.min(v), hi.max(v)));
    assert!(hi - lo < 0.3, "{bands:?}");
}

#[test]
fn channels_are_averaged_and_output_is_deterministic() {
    let mono = sine(1_000.0, 0.4, 2);
    let stereo: Vec<f32> = mono.iter().flat_map(|&s| [s, s]).collect();
    let a = log_mel_bands(&mono, RATE, 1, 20);
    assert_eq!(a, log_mel_bands(&stereo, RATE, 2, 20));
    assert_eq!(a, log_mel_bands(&mono, RATE, 1, 20));
}

#[test]
fn degenerate_input_has_no_bands() {
    let pcm = sine(1_000.0, 0.4, 2);
    assert_eq!(log_mel_bands(&[], RATE, 1, 20), None);
    assert_eq!(
        log_mel_bands(&vec![0.0; 2 * RATE as usize], RATE, 1, 20),
        None
    );
    assert_eq!(log_mel_bands(&pcm, RATE, 0, 20), None);
    assert_eq!(log_mel_bands(&pcm, RATE, 1, 0), None);
    assert_eq!(log_mel_bands(&pcm, RATE, 1, 65), None);
    assert_eq!(log_mel_bands(&pcm, 8_000, 1, 20), None);
    assert_eq!(log_mel_bands(&pcm[..1000], RATE, 1, 20), None);
}
