// SPDX-License-Identifier: AGPL-3.0-only
//! Whole-file log-mel band summary, the timbre feature of the offline sonic profile (OpenSpec
//! add-sonic-profile): mean log energy of triangular mel bands over the file.

use alloc::vec;
use alloc::vec::Vec;

use super::fft::RealFft;
use super::key::{hann, mono_mix};

/// Analysis window, samples.
const WINDOW: usize = 2048;
/// Hop between windows, samples.
const HOP: usize = 1024;
/// Lowest band edge, Hz.
const MIN_HZ: f64 = 40.0;
/// Highest band edge, Hz, clamped to the Nyquist frequency.
const MAX_HZ: f64 = 16_000.0;
/// Floor added to a band's energy before the logarithm.
const FLOOR: f64 = 1e-10;
/// Shortest input accepted, seconds.
const MIN_SECONDS: f64 = 0.5;

fn hz_to_mel(hz: f64) -> f64 {
    2595.0 * libm::log10(1.0 + hz / 700.0)
}

fn mel_to_hz(mel: f64) -> f64 {
    700.0 * (libm::pow(10.0, mel / 2595.0) - 1.0)
}

/// Mean log-mel energy of `bands` triangular bands over interleaved `pcm`: per window, `log10`
/// of the weighted mean power of the band's bins (a bin amplitude of 1 is full scale), averaged
/// over windows.
///
/// Channels are averaged, then 2048-sample Hann windows with 50 % overlap are transformed; the
/// bands are triangles equally spaced on the mel scale between 40 Hz and 16 kHz (or the Nyquist
/// frequency). Returns `None` for `bands` of 0 or above 64, 0 channels, a length that does not
/// divide into whole sample frames, a rate below 16 kHz, input shorter than 0.5 s and silence
/// (every band at the floor). Pure `f64` arithmetic in a fixed order through `libm`.
pub fn log_mel_bands(
    pcm: &[f32],
    sample_rate_hz: u32,
    channels: usize,
    bands: usize,
) -> Option<Vec<f64>> {
    if bands == 0 || bands > 64 || channels == 0 || pcm.len() % channels != 0 {
        return None;
    }
    if sample_rate_hz < 16_000 {
        return None;
    }
    let mono = mono_mix(pcm, channels);
    if (mono.len() as f64) < MIN_SECONDS * f64::from(sample_rate_hz) || mono.len() < WINDOW {
        return None;
    }
    let rate = f64::from(sample_rate_hz);
    let nyquist = rate / 2.0;
    let weights = filterbank(bands, rate, MAX_HZ.min(nyquist));
    let window = hann(WINDOW);
    let fft = RealFft::new(WINDOW);
    let bins = WINDOW / 2 + 1;
    let mut mags = vec![0.0f64; bins];
    let mut zr = vec![0.0f64; WINDOW / 2];
    let mut zi = vec![0.0f64; WINDOW / 2];
    let mut sums = vec![0.0f64; bands];
    let mut frames = 0usize;
    let mut start = 0;
    while start + WINDOW <= mono.len() {
        let frame = &mono[start..start + WINDOW];
        for n in 0..WINDOW / 2 {
            zr[n] = frame[2 * n] * window[2 * n];
            zi[n] = frame[2 * n + 1] * window[2 * n + 1];
        }
        // Scale so a full-scale sine reads amplitude about 1 in its bin.
        fft.magnitudes(&mut zr, &mut zi, WINDOW as f64 / 4.0, &mut mags);
        for (sum, band) in sums.iter_mut().zip(&weights) {
            let mut power = 0.0;
            let mut total = 0.0;
            for (bin, weight) in band {
                power += weight * mags[*bin] * mags[*bin];
                total += weight;
            }
            *sum += libm::log10(power / total + FLOOR);
        }
        frames += 1;
        start += HOP;
    }
    let out: Vec<f64> = sums.iter().map(|s| s / frames as f64).collect();
    if out.iter().all(|v| *v <= libm::log10(FLOOR) + 1e-9) {
        return None;
    }
    Some(out)
}

/// Per band, the `(bin, weight)` pairs of its triangle. A band that would cover no bin takes the
/// nearest bin to its centre, so every band has at least one entry.
fn filterbank(bands: usize, rate: f64, max_hz: f64) -> Vec<Vec<(usize, f64)>> {
    let (lo, hi) = (hz_to_mel(MIN_HZ), hz_to_mel(max_hz));
    let edge = |i: usize| mel_to_hz(lo + (hi - lo) * i as f64 / (bands + 1) as f64);
    let bin_hz = rate / WINDOW as f64;
    (0..bands)
        .map(|b| {
            let (left, centre, right) = (edge(b), edge(b + 1), edge(b + 2));
            let first = libm::ceil(left / bin_hz) as usize;
            let last = libm::floor(right / bin_hz) as usize;
            let mut taps: Vec<(usize, f64)> = (first..=last.min(WINDOW / 2))
                .filter_map(|bin| {
                    let hz = bin as f64 * bin_hz;
                    let w = if hz <= centre {
                        (hz - left) / (centre - left)
                    } else {
                        (right - hz) / (right - centre)
                    };
                    (w > 0.0).then_some((bin, w))
                })
                .collect();
            if taps.is_empty() {
                let nearest = (libm::round(centre / bin_hz) as usize).min(WINDOW / 2);
                taps.push((nearest, 1.0));
            }
            taps
        })
        .collect()
}
