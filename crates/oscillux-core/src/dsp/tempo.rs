// SPDX-License-Identifier: AGPL-3.0-only
//! Whole-file tempo estimate from an onset-strength envelope, the tempo feature of the offline
//! sonic profile (OpenSpec add-sonic-profile). Autocorrelation with a harmonic comb, so a
//! pulse train reads at its beat rate and not at a multiple of its period.

use alloc::vec::Vec;

/// Slowest tempo considered, BPM.
pub const TEMPO_MIN_BPM: f64 = 60.0;
/// Fastest tempo considered, BPM.
pub const TEMPO_MAX_BPM: f64 = 180.0;
/// Shortest envelope accepted, seconds: enough for a few beats at the slowest tempo.
const MIN_SECONDS: f64 = 6.0;
/// Weight of the autocorrelation at 2x and 3x the lag in a candidate's score.
const COMB_WEIGHTS: [f64; 2] = [0.5, 0.25];

/// A tempo estimate.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Tempo {
    /// Beats per minute within [`TEMPO_MIN_BPM`], [`TEMPO_MAX_BPM`].
    pub bpm: f64,
    /// Autocorrelation at the chosen lag relative to lag 0, in `[0, 1]`.
    pub confidence: f64,
    /// Pulse clarity: how far the autocorrelation peak stands above the mean autocorrelation over
    /// the whole lag range, `(peak - mean) / (1 - mean)`, in `[0, 1]`. A steady pulse reads near
    /// 1, a smeared or random envelope near 0.
    pub clarity: f64,
}

/// Estimate the tempo of `onset`, an onset-strength envelope sampled at `frame_rate_hz`.
///
/// The envelope is mean-removed, its autocorrelation is scored over the lags of
/// [`TEMPO_MIN_BPM`]..[`TEMPO_MAX_BPM`] as `ac(L) + 0.5 ac(2L) + 0.25 ac(3L)`, and the best
/// lag is refined by parabolic interpolation. Returns `None` for a rate that cannot resolve the
/// range (below 10 Hz or not finite), an envelope shorter than 6 s, a flat envelope, and
/// non-finite samples (which read as 0). Pure `f64` arithmetic in a fixed order through `libm`.
pub fn estimate_tempo(onset: &[f64], frame_rate_hz: f64) -> Option<Tempo> {
    if !frame_rate_hz.is_finite() || frame_rate_hz < 10.0 {
        return None;
    }
    let n = onset.len();
    if (n as f64) < MIN_SECONDS * frame_rate_hz {
        return None;
    }
    let clean: Vec<f64> = onset
        .iter()
        .map(|&x| if x.is_finite() { x } else { 0.0 })
        .collect();
    let mean = clean.iter().sum::<f64>() / n as f64;
    let x: Vec<f64> = clean.iter().map(|v| v - mean).collect();
    let energy: f64 = x.iter().map(|v| v * v).sum();
    if energy <= 1e-12 {
        return None;
    }
    let min_lag = libm::ceil(frame_rate_hz * 60.0 / TEMPO_MAX_BPM) as usize;
    let max_lag = libm::floor(frame_rate_hz * 60.0 / TEMPO_MIN_BPM) as usize;
    let max_lag = max_lag.min(n / 2);
    if min_lag < 1 || min_lag + 1 >= max_lag {
        return None;
    }
    // Biased autocorrelation (decays with lag, so a faster multiple wins a tie) up to 3 * max_lag + 1, normalised by lag 0.
    let top = (3 * max_lag + 1).min(n - 1);
    let mut ac = alloc::vec![0.0f64; top + 1];
    for (lag, slot) in ac.iter_mut().enumerate() {
        let mut sum = 0.0;
        for i in 0..n - lag {
            sum += x[i] * x[i + lag];
        }
        *slot = sum / energy;
    }
    let at = |lag: usize| ac.get(lag).copied().unwrap_or(0.0);
    let score =
        |lag: usize| at(lag) + COMB_WEIGHTS[0] * at(2 * lag) + COMB_WEIGHTS[1] * at(3 * lag);
    let mut best = min_lag;
    let mut best_score = f64::NEG_INFINITY;
    for lag in min_lag..=max_lag {
        let s = score(lag);
        if s > best_score {
            best_score = s;
            best = lag;
        }
    }
    let mut refined = best as f64;
    if best > min_lag && best < max_lag {
        let (a, b, c) = (score(best - 1), score(best), score(best + 1));
        let denom = a - 2.0 * b + c;
        if denom < 0.0 {
            refined += (0.5 * (a - c) / denom).clamp(-0.5, 0.5);
        }
    }
    let range = (max_lag - min_lag + 1) as f64;
    let range_mean = (min_lag..=max_lag).map(at).sum::<f64>() / range;
    let clarity = if range_mean < 1.0 {
        ((at(best) - range_mean) / (1.0 - range_mean)).clamp(0.0, 1.0)
    } else {
        0.0
    };
    Some(Tempo {
        clarity,
        bpm: (frame_rate_hz * 60.0 / refined).clamp(TEMPO_MIN_BPM, TEMPO_MAX_BPM),
        confidence: at(best).clamp(0.0, 1.0),
    })
}
