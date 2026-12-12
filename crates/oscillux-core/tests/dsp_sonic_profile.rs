// SPDX-License-Identifier: AGPL-3.0-only
//! Vectors for dsp::sonic_profile: the assembled features of one synthetic file.

use oscillux_core::dsp::{
    estimate_key, estimate_tempo, integrated_loudness, log_mel_bands, sonic_profile,
    spectral_summary, stereo_width, SONIC_MEL_BANDS,
};

const RATE: u32 = 48_000;

/// A 120 BPM kick-like pulse (80 ms decaying 100 Hz burst) over a quiet A minor pad, stereo with
/// a slightly different phase per channel, `seconds` long.
fn song(seconds: usize) -> Vec<f32> {
    let n = seconds * RATE as usize;
    let beat = (RATE as usize) / 2;
    let tau = 2.0 * std::f64::consts::PI;
    let mut out = Vec::with_capacity(2 * n);
    for i in 0..n {
        let t = i as f64 / RATE as f64;
        let since = (i % beat) as f64 / RATE as f64;
        let kick = if since < 0.08 {
            0.6 * libm_exp(-since * 40.0) * (tau * 100.0 * since).sin()
        } else {
            0.0
        };
        let pad: f64 = [220.0, 261.63, 329.63]
            .iter()
            .map(|f| 0.05 * (tau * f * t).sin())
            .sum();
        let side = 0.02 * (tau * 440.0 * t).sin();
        out.push((kick + pad + side) as f32);
        out.push((kick + pad - side) as f32);
    }
    out
}

fn libm_exp(x: f64) -> f64 {
    x.exp()
}

#[test]
fn the_profile_agrees_with_the_individual_estimators() {
    let pcm = song(20);
    let p = sonic_profile(&pcm, RATE, 2).unwrap();
    let key = estimate_key(&pcm, RATE, 2).unwrap();
    assert_eq!(
        (p.key_tonic, p.key_minor, p.key_strength),
        (key.tonic, key.minor, key.strength)
    );
    assert_eq!(p.integrated_lufs, integrated_loudness(&pcm, RATE, 2));
    assert_eq!(p.stereo_width, stereo_width(&pcm, 2));
    let s = spectral_summary(&pcm, RATE, 2).unwrap();
    assert_eq!(
        (p.log_centroid, p.log_spread, p.flux, p.onset_rate_hz),
        (s.log_centroid, s.log_spread, s.flux, s.onset_rate_hz)
    );
    assert_eq!(
        p.mel.to_vec(),
        log_mel_bands(&pcm, RATE, 2, SONIC_MEL_BANDS).unwrap()
    );
}

#[test]
fn the_profile_reads_the_tempo_and_pulse_of_a_steady_beat() {
    let p = sonic_profile(&song(20), RATE, 2).unwrap();
    assert!((p.tempo_bpm - 120.0).abs() < 3.0, "{p:?}");
    assert!(p.tempo_confidence > 0.3, "{p:?}");
    assert!(p.pulse_clarity > 0.3, "{p:?}");
    assert!((p.onset_rate_hz - 2.0).abs() < 0.5, "{p:?}");
    assert!(p.stereo_width > 0.0 && p.stereo_width < 0.2, "{p:?}");
    assert!(
        p.integrated_lufs > -40.0 && p.integrated_lufs < 0.0,
        "{p:?}"
    );
}

#[test]
fn silence_gives_zero_tempo_and_key_confidence() {
    let p = sonic_profile(&vec![0.0f32; 2 * 10 * RATE as usize], RATE, 2).unwrap();
    assert_eq!(p.tempo_bpm, 0.0);
    assert_eq!(p.tempo_confidence, 0.0);
    assert_eq!(p.pulse_clarity, 0.0);
    assert_eq!(p.key_strength, 0.0);
    assert_eq!(p.onset_rate_hz, 0.0);
    assert!(p.mel.iter().all(|&m| m == -10.0));
}

#[test]
fn a_short_file_reports_what_it_can() {
    let p = sonic_profile(&song(2), RATE, 2).unwrap();
    assert_eq!(p.tempo_bpm, 0.0);
    assert!(p.log_centroid > 0.0);
}

#[test]
fn bad_input_is_refused() {
    let pcm = song(2);
    assert!(sonic_profile(&pcm, RATE, 0).is_none());
    assert!(sonic_profile(&pcm[..pcm.len() - 1], RATE, 2).is_none());
    assert!(sonic_profile(&pcm, 8_000, 2).is_none());
    assert!(sonic_profile(&pcm[..2 * 10_000], RATE, 2).is_none());
}

#[test]
fn the_profile_is_deterministic() {
    let pcm = song(10);
    assert_eq!(sonic_profile(&pcm, RATE, 2), sonic_profile(&pcm, RATE, 2));
}

#[test]
fn tempo_clarity_is_high_for_a_pulse_and_low_for_noise() {
    let rate = 100.0;
    let mut pulse = vec![0.05; 3000];
    for k in (0..3000).step_by(50) {
        pulse[k] = 1.0;
    }
    let mut state = 0x9E37_79B9_7F4A_7C15u64;
    let noisy: Vec<f64> = (0..3000)
        .map(|_| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (state >> 11) as f64 / (1u64 << 53) as f64
        })
        .collect();
    let clear = estimate_tempo(&pulse, rate).unwrap().clarity;
    let smeared = estimate_tempo(&noisy, rate).unwrap().clarity;
    assert!(clear > 0.5 && smeared < 0.2, "{clear} {smeared}");
}
