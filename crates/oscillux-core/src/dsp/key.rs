// SPDX-License-Identifier: AGPL-3.0-only
//! Whole-file key and mode estimate, the key feature of the offline sonic profile (OpenSpec
//! add-sonic-profile): a pitch-class profile accumulated over the file, matched against the
//! Krumhansl-Schmuckler major and minor key profiles.

use alloc::vec;
use alloc::vec::Vec;
use core::f64::consts::PI;

use super::fft::RealFft;

/// Analysis window, samples. At 44.1 and 48 kHz one bin is about 5 Hz.
const WINDOW: usize = 8192;
/// Lowest frequency that votes, Hz. Below it a bin is wider than a semitone.
const MIN_HZ: f64 = 100.0;
/// Highest frequency that votes, Hz.
const MAX_HZ: f64 = 2000.0;
/// Shortest input accepted, seconds.
const MIN_SECONDS: f64 = 1.0;

/// Krumhansl-Kessler major key profile, tonic first.
const MAJOR: [f64; 12] = [
    6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88,
];
/// Krumhansl-Kessler minor key profile, tonic first.
const MINOR: [f64; 12] = [
    6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17,
];

/// A key estimate.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Key {
    /// Tonic pitch class, 0 = C, 1 = C sharp, ... 11 = B.
    pub tonic: u8,
    /// `true` for minor, `false` for major.
    pub minor: bool,
    /// Correlation of the pitch-class profile with the winning key profile, in `[0, 1]`.
    pub strength: f64,
}

/// Average of the channels of interleaved `pcm`; non-finite samples read as 0.
pub(super) fn mono_mix(pcm: &[f32], channels: usize) -> Vec<f64> {
    pcm.chunks_exact(channels)
        .map(|frame| {
            let sum: f64 = frame
                .iter()
                .map(|&s| if s.is_finite() { f64::from(s) } else { 0.0 })
                .sum();
            sum / channels as f64
        })
        .collect()
}

/// Hann window of `n` samples (periodic).
pub(super) fn hann(n: usize) -> Vec<f64> {
    (0..n)
        .map(|i| 0.5 - 0.5 * libm::cos(2.0 * PI * i as f64 / n as f64))
        .collect()
}

/// Estimate the key of interleaved `pcm`.
///
/// Channels are averaged, then 8192-sample Hann frames with 50 % overlap vote their magnitude
/// spectrum between 100 and 2000 Hz into 12 pitch classes (A4 = 440 Hz, nearest semitone). The
/// accumulated profile is Pearson-correlated with the 24 rotated Krumhansl-Kessler profiles and
/// the best wins, ties going to the lower tonic and to major. Returns `None` for 0 channels, a
/// length that does not divide into whole sample frames, a rate below 16 kHz, input shorter
/// than 1 s and silence. Pure `f64` arithmetic in a fixed order through `libm`.
pub fn estimate_key(pcm: &[f32], sample_rate_hz: u32, channels: usize) -> Option<Key> {
    if channels == 0 || pcm.len() % channels != 0 || sample_rate_hz < 16_000 {
        return None;
    }
    let mono = mono_mix(pcm, channels);
    if (mono.len() as f64) < MIN_SECONDS * f64::from(sample_rate_hz) || mono.len() < WINDOW {
        return None;
    }
    let rate = f64::from(sample_rate_hz);
    let nyquist_bin = WINDOW / 2;
    let class_of_bin: Vec<Option<usize>> = (0..=nyquist_bin)
        .map(|k| {
            let hz = k as f64 * rate / WINDOW as f64;
            if !(MIN_HZ..=MAX_HZ).contains(&hz) {
                return None;
            }
            let semitones = libm::round(12.0 * libm::log2(hz / 440.0)) as i64;
            Some((semitones + 9).rem_euclid(12) as usize)
        })
        .collect();
    let window = hann(WINDOW);
    let fft = RealFft::new(WINDOW);
    let mut mags = vec![0.0f64; nyquist_bin + 1];
    let mut profile = [0.0f64; 12];
    let mut zr = vec![0.0f64; WINDOW / 2];
    let mut zi = vec![0.0f64; WINDOW / 2];
    let hop = WINDOW / 2;
    let mut start = 0;
    while start + WINDOW <= mono.len() {
        let frame = &mono[start..start + WINDOW];
        for n in 0..WINDOW / 2 {
            zr[n] = frame[2 * n] * window[2 * n];
            zi[n] = frame[2 * n + 1] * window[2 * n + 1];
        }
        fft.magnitudes(&mut zr, &mut zi, 1.0, &mut mags);
        for (class, mag) in class_of_bin.iter().zip(&mags) {
            if let Some(class) = class {
                profile[*class] += mag;
            }
        }
        start += hop;
    }
    best_key(&profile)
}

/// The best-correlating key for a 12-bin pitch-class profile, `None` when it is flat.
fn best_key(profile: &[f64; 12]) -> Option<Key> {
    let mean = profile.iter().sum::<f64>() / 12.0;
    let centred: Vec<f64> = profile.iter().map(|v| v - mean).collect();
    let norm = libm::sqrt(centred.iter().map(|v| v * v).sum::<f64>());
    if norm <= 1e-9 {
        return None;
    }
    let mut best: Option<Key> = None;
    let mut best_r = f64::NEG_INFINITY;
    for tonic in 0..12 {
        for minor in [false, true] {
            let template = if minor { &MINOR } else { &MAJOR };
            let r = correlation(&centred, norm, template, tonic);
            if r > best_r {
                best_r = r;
                best = Some(Key {
                    tonic: tonic as u8,
                    minor,
                    strength: r.clamp(0.0, 1.0),
                });
            }
        }
    }
    best
}

/// Pearson correlation of a mean-removed profile (with its norm) against `template` rotated so
/// its tonic sits at pitch class `tonic`.
fn correlation(centred: &[f64], norm: f64, template: &[f64; 12], tonic: usize) -> f64 {
    let t_mean = template.iter().sum::<f64>() / 12.0;
    let mut dot = 0.0;
    let mut t_norm = 0.0;
    for (class, value) in centred.iter().enumerate() {
        let t = template[(class + 12 - tonic) % 12] - t_mean;
        dot += value * t;
        t_norm += t * t;
    }
    dot / (norm * libm::sqrt(t_norm))
}
