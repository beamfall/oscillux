// SPDX-License-Identifier: AGPL-3.0-only
//! Whole-file spectral summary and stereo width, the spectral, rhythm-density and stereo features
//! of the offline sonic profile (OpenSpec add-sonic-profile): log spectral centroid and spread,
//! mean spectral flux, onset rate, and the onset envelope the tempo estimate reads.

use alloc::vec;
use alloc::vec::Vec;

use super::fft::RealFft;
use super::key::{hann, mono_mix};

/// Analysis window, samples.
const WINDOW: usize = 2048;
/// Hop between windows, samples; the onset envelope runs at `rate / HOP`.
const HOP: usize = 512;
/// Shortest input accepted, seconds.
const MIN_SECONDS: f64 = 0.5;
/// Frames whose magnitude sum is below this are silent and carry no spectral feature.
const SILENT_SUM: f64 = 1e-9;
/// Gain inside the log compression of the onset envelope: `ln(1 + GAIN * |X|)`.
const COMPRESSION_GAIN: f64 = 1000.0;
/// An onset envelope whose standard deviation is below this is flat (window ripple of a steady
/// tone reads about 0.05); real onsets sum rises over about a thousand bins and read tens.
const FLAT_STD: f64 = 0.5;
/// Shortest gap between two onsets, seconds.
const MIN_ONSET_GAP_S: f64 = 0.05;

/// Whole-file spectral features.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SpectralSummary {
    /// Mean over non-silent frames of `Σ log2(f_k)·|X_k| / Σ |X_k|`, bins 1..=N/2: the magnitude
    /// weighted mean frequency in octaves (`log2` of Hz).
    pub log_centroid: f64,
    /// Mean over non-silent frames of the magnitude weighted standard deviation of `log2(f_k)`
    /// around that frame's log centroid, in octaves.
    pub log_spread: f64,
    /// Mean half-wave rectified spectral flux `Σ max(0, |X_k| - |P_k|) / Σ |X_k|` against the
    /// previous frame, in `[0, 1]`, over non-silent frames after the first.
    pub flux: f64,
    /// Onsets per second: peaks of the onset envelope at least one standard deviation above its
    /// mean and 50 ms apart, divided by the duration.
    pub onset_rate_hz: f64,
}

/// The summary together with the onset-strength envelope it was derived from.
pub(super) struct SpectralAnalysis {
    pub summary: SpectralSummary,
    /// Positive rise of the log-compressed magnitude spectrum per frame, one value per hop.
    pub onset: Vec<f64>,
    /// Envelope sample rate, Hz.
    pub onset_rate: f64,
}

/// Spectral summary of interleaved `pcm`.
///
/// Channels are averaged, then 2048-sample Hann windows every 512 samples are transformed
/// (a full-scale sine reads amplitude about 1 in its bin). Returns `None` for 0 channels, a
/// length that does not divide into whole sample frames, a rate below 16 kHz, input shorter than
/// 0.5 s and silence. Pure `f64` arithmetic in a fixed order through `libm`.
pub fn spectral_summary(
    pcm: &[f32],
    sample_rate_hz: u32,
    channels: usize,
) -> Option<SpectralSummary> {
    analyze(pcm, sample_rate_hz, channels).map(|a| a.summary)
}

pub(super) fn analyze(
    pcm: &[f32],
    sample_rate_hz: u32,
    channels: usize,
) -> Option<SpectralAnalysis> {
    if channels == 0 || pcm.len() % channels != 0 || sample_rate_hz < 16_000 {
        return None;
    }
    let mono = mono_mix(pcm, channels);
    let rate = f64::from(sample_rate_hz);
    if (mono.len() as f64) < MIN_SECONDS * rate || mono.len() < WINDOW {
        return None;
    }
    let window = hann(WINDOW);
    let fft = RealFft::new(WINDOW);
    let bins = WINDOW / 2 + 1;
    let log_f: Vec<f64> = (0..bins)
        .map(|k| {
            if k == 0 {
                0.0
            } else {
                libm::log2(k as f64 * rate / WINDOW as f64)
            }
        })
        .collect();
    let mut mags = vec![0.0f64; bins];
    let mut previous = vec![0.0f64; bins];
    let mut compressed_previous = vec![0.0f64; bins];
    let mut zr = vec![0.0f64; WINDOW / 2];
    let mut zi = vec![0.0f64; WINDOW / 2];
    let mut onset = Vec::new();
    let (mut centroid_sum, mut spread_sum, mut live) = (0.0, 0.0, 0usize);
    let (mut flux_sum, mut flux_frames) = (0.0, 0usize);
    let mut start = 0;
    let mut first = true;
    while start + WINDOW <= mono.len() {
        let frame = &mono[start..start + WINDOW];
        for n in 0..WINDOW / 2 {
            zr[n] = frame[2 * n] * window[2 * n];
            zi[n] = frame[2 * n + 1] * window[2 * n + 1];
        }
        fft.magnitudes(&mut zr, &mut zi, WINDOW as f64 / 4.0, &mut mags);
        let total: f64 = mags[1..].iter().sum();
        let mut rise = 0.0;
        let mut compressed_rise = 0.0;
        for k in 1..bins {
            if mags[k] > previous[k] {
                rise += mags[k] - previous[k];
            }
            let compressed = libm::log(1.0 + COMPRESSION_GAIN * mags[k]);
            if compressed > compressed_previous[k] {
                compressed_rise += compressed - compressed_previous[k];
            }
            compressed_previous[k] = compressed;
        }
        // The first frame has no predecessor: it opens the envelope at 0.
        onset.push(if first { 0.0 } else { compressed_rise });
        if total > SILENT_SUM {
            let mean: f64 = (1..bins).map(|k| mags[k] * log_f[k]).sum::<f64>() / total;
            let var: f64 = (1..bins)
                .map(|k| mags[k] * (log_f[k] - mean) * (log_f[k] - mean))
                .sum::<f64>()
                / total;
            centroid_sum += mean;
            spread_sum += libm::sqrt(var);
            live += 1;
            if !first {
                flux_sum += (rise / total).clamp(0.0, 1.0);
                flux_frames += 1;
            }
        }
        previous.copy_from_slice(&mags);
        first = false;
        start += HOP;
    }
    if live == 0 {
        return None;
    }
    let onset_rate = rate / HOP as f64;
    let seconds = mono.len() as f64 / rate;
    Some(SpectralAnalysis {
        summary: SpectralSummary {
            log_centroid: centroid_sum / live as f64,
            log_spread: spread_sum / live as f64,
            flux: if flux_frames > 0 {
                flux_sum / flux_frames as f64
            } else {
                0.0
            },
            onset_rate_hz: count_onsets(&onset, onset_rate) as f64 / seconds,
        },
        onset,
        onset_rate,
    })
}

/// Peaks of `env` (sampled at `rate_hz`) at least one standard deviation above the mean and
/// `MIN_ONSET_GAP_S` apart; a stronger peak inside the gap replaces the earlier one.
fn count_onsets(env: &[f64], rate_hz: f64) -> usize {
    let n = env.len();
    if n < 3 {
        return 0;
    }
    let mean = env.iter().sum::<f64>() / n as f64;
    let var = env.iter().map(|v| (v - mean) * (v - mean)).sum::<f64>() / n as f64;
    let std = libm::sqrt(var);
    if std <= FLAT_STD {
        return 0;
    }
    let threshold = mean + std;
    let gap = libm::ceil(MIN_ONSET_GAP_S * rate_hz) as usize;
    let mut count = 0;
    let mut last: Option<usize> = None;
    for i in 1..n - 1 {
        if env[i] < threshold || env[i] <= env[i - 1] || env[i] < env[i + 1] {
            continue;
        }
        match last {
            Some(prev) if i - prev < gap => {
                if env[i] > env[prev] {
                    last = Some(i);
                }
            }
            _ => {
                count += 1;
                last = Some(i);
            }
        }
    }
    count
}

/// Whole-file stereo width of interleaved `pcm`: the side energy fraction
/// `E_S / (E_M + E_S)` of the first two channels, `M = (L + R) / 2`, `S = (L - R) / 2`, in
/// `[0, 1]`: 0 for identical channels, 0.5 for uncorrelated equal channels or one silent
/// channel, 1 for anti-phase. Unweighted, unlike the K-weighted per-frame descriptor. 0 for
/// mono, silence, 0 channels and a length that does not divide into whole sample frames;
/// non-finite samples read as 0.
pub fn stereo_width(pcm: &[f32], channels: usize) -> f64 {
    if channels < 2 || pcm.len() % channels != 0 {
        return 0.0;
    }
    let (mut side, mut both) = (0.0f64, 0.0f64);
    for frame in pcm.chunks_exact(channels) {
        let clean = |s: f32| if s.is_finite() { f64::from(s) } else { 0.0 };
        let (l, r) = (clean(frame[0]), clean(frame[1]));
        let s = (l - r) * 0.5;
        side += s * s;
        both += (l * l + r * r) * 0.5;
    }
    if both > 0.0 {
        (side / both).clamp(0.0, 1.0)
    } else {
        0.0
    }
}
