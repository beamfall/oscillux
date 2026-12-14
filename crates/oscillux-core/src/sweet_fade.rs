// SPDX-License-Identifier: AGPL-3.0-only
//! Oscillux Sweet Fades: smart crossfade and gapless-album playback planner.
//!
//! Analyzes [`WaveformBucket`] envelopes and [`LoudnessSnapshot`] (or LUFS) measurements for an
//! outgoing/incoming track pair to detect trailing/leading silence, natural fade-out/intro ramps,
//! optimal overlap timing, and peak-safe loudness-matched linear gains, with automatic gapless
//! bypass for consecutive album tracks.
//!
//! Pure `no_std`, zero heap allocation, deterministic `f64` + `libm` arithmetic across all targets
//! including `wasm32`.

use core::f64::consts::FRAC_PI_2;
use libm::{ceil, cos, pow, sin};

use crate::loudness::{LoudnessSnapshot, LUFS_FLOOR};
use crate::waveform::WaveformBucket;

/// Crossfade curve: constant-power cosine/sine (`cos(p * pi/2)`, `sin(p * pi/2)`).
pub const CURVE_EQUAL_POWER: u32 = 0;
/// Crossfade curve: linear (`1 - p`, `p`).
pub const CURVE_LINEAR: u32 = 1;
/// Crossfade curve: smoothstepped constant-power S-curve.
pub const CURVE_S_CURVE: u32 = 2;

/// Default minimum crossfade overlap when crossfading is active, milliseconds.
pub const DEFAULT_MIN_OVERLAP_MS: f64 = 1_500.0;
/// Default nominal crossfade overlap when neither track has a longer natural fade ramp, ms.
pub const DEFAULT_TARGET_OVERLAP_MS: f64 = 6_000.0;
/// Default maximum crossfade overlap, milliseconds.
pub const DEFAULT_MAX_OVERLAP_MS: f64 = 12_000.0;
/// Default silence detection threshold, dBFS (`-54.0` dBFS ≈ `0.001995` linear).
pub const DEFAULT_SILENCE_THRESHOLD_DB: f64 = -54.0;
/// Default loudness matching target, LUFS.
pub const DEFAULT_TARGET_LUFS: f64 = -14.0;
/// Default true-peak headroom ceiling for loudness matching, dBTP.
pub const DEFAULT_MAX_TRUE_PEAK_DBTP: f64 = -1.0;
/// Default minimum loudness-matching gain adjustment, dB.
pub const DEFAULT_MIN_GAIN_DB: f64 = -18.0;
/// Default maximum loudness-matching gain adjustment, dB.
pub const DEFAULT_MAX_GAIN_DB: f64 = 12.0;

/// Boundary amplitude fraction below plateau required to treat an ending/intro as a ramp.
const RAMP_EDGE_RATIO: f64 = 0.55;
/// Amplitude fraction below plateau considered part of the fade ramp.
const RAMP_PLATEAU_RATIO: f64 = 0.85;
/// Allowed transient dip factor while scanning monotonically away from the track boundary.
const RAMP_DIP_TOLERANCE: f64 = 0.65;
/// Minimum scan window duration for plateau and ramp estimation, milliseconds.
const MIN_SCAN_WINDOW_MS: f64 = 10_000.0;

/// Crossfade gain curve shape.
#[repr(u32)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum SweetFadeCurve {
    /// Constant-power cosine/sine crossfade (`out^2 + in^2 == 1`).
    #[default]
    EqualPower = CURVE_EQUAL_POWER,
    /// Linear amplitude crossfade (`out + in == 1`).
    Linear = CURVE_LINEAR,
    /// Smoothstepped equal-power S-curve (`s = p^2 * (3 - 2p)`).
    SCurve = CURVE_S_CURVE,
}

impl SweetFadeCurve {
    /// Converts a numeric curve identifier (`CURVE_*`) into [`SweetFadeCurve`].
    pub const fn from_u32(value: u32) -> Result<Self, SweetFadeError> {
        match value {
            CURVE_EQUAL_POWER => Ok(Self::EqualPower),
            CURVE_LINEAR => Ok(Self::Linear),
            CURVE_S_CURVE => Ok(Self::SCurve),
            _ => Err(SweetFadeError::InvalidCurve),
        }
    }
}

/// Errors returned by Sweet Fades planning and evaluation.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SweetFadeError {
    /// Curve identifier was outside `0..=2`.
    InvalidCurve,
    /// A track duration was negative or non-finite.
    InvalidDuration,
    /// A configuration field was non-finite or outside its allowed domain.
    InvalidParameter,
    /// A sample bucket, LUFS, true-peak, or progress input was non-finite or invalid.
    NonFiniteInput,
}

/// Planner configuration for Oscillux Sweet Fades.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SweetFadeConfig {
    /// Crossfade gain curve shape.
    pub curve: SweetFadeCurve,
    /// Minimum overlap duration in milliseconds (`>= 0`).
    pub min_overlap_ms: f64,
    /// Nominal overlap duration in milliseconds (`>= 0`; `0` disables crossfade overlap).
    pub target_overlap_ms: f64,
    /// Maximum overlap duration in milliseconds (`>= min_overlap_ms`).
    pub max_overlap_ms: f64,
    /// Silence threshold in dBFS (`-120.0..=-6.0`).
    pub silence_threshold_db: f64,
    /// Target integrated loudness in LUFS (`-60.0..=0.0`).
    pub target_lufs: f64,
    /// True-peak ceiling in dBTP (`-24.0..=0.0`) used to prevent clipping on positive gain.
    pub max_true_peak_dbtp: f64,
    /// Minimum loudness-matching gain in dB (`-48.0..=0.0`).
    pub min_gain_db: f64,
    /// Maximum loudness-matching gain in dB (`0.0..=24.0`).
    pub max_gain_db: f64,
    /// Whether to compute LUFS loudness-matched linear gains.
    pub match_loudness: bool,
    /// When `true`, bypasses crossfading and silence trimming so consecutive album tracks play
    /// gaplessly (`overlap_ms = 0`, `trim_out_ms = 0`, `trim_in_ms = 0`, unity gains).
    pub consecutive_album_tracks: bool,
}

impl Default for SweetFadeConfig {
    fn default() -> Self {
        Self {
            curve: SweetFadeCurve::EqualPower,
            min_overlap_ms: DEFAULT_MIN_OVERLAP_MS,
            target_overlap_ms: DEFAULT_TARGET_OVERLAP_MS,
            max_overlap_ms: DEFAULT_MAX_OVERLAP_MS,
            silence_threshold_db: DEFAULT_SILENCE_THRESHOLD_DB,
            target_lufs: DEFAULT_TARGET_LUFS,
            max_true_peak_dbtp: DEFAULT_MAX_TRUE_PEAK_DBTP,
            min_gain_db: DEFAULT_MIN_GAIN_DB,
            max_gain_db: DEFAULT_MAX_GAIN_DB,
            match_loudness: true,
            consecutive_album_tracks: false,
        }
    }
}

impl SweetFadeConfig {
    /// Validates every configuration field against its allowed domain.
    pub fn validate(&self) -> Result<(), SweetFadeError> {
        if !self.min_overlap_ms.is_finite() || self.min_overlap_ms < 0.0 {
            return Err(SweetFadeError::InvalidParameter);
        }
        if !self.target_overlap_ms.is_finite() || self.target_overlap_ms < 0.0 {
            return Err(SweetFadeError::InvalidParameter);
        }
        if !self.max_overlap_ms.is_finite() || self.max_overlap_ms < self.min_overlap_ms {
            return Err(SweetFadeError::InvalidParameter);
        }
        if !self.silence_threshold_db.is_finite()
            || self.silence_threshold_db < -120.0
            || self.silence_threshold_db > -6.0
        {
            return Err(SweetFadeError::InvalidParameter);
        }
        if !self.target_lufs.is_finite() || self.target_lufs < -60.0 || self.target_lufs > 0.0 {
            return Err(SweetFadeError::InvalidParameter);
        }
        if !self.max_true_peak_dbtp.is_finite()
            || self.max_true_peak_dbtp < -24.0
            || self.max_true_peak_dbtp > 0.0
        {
            return Err(SweetFadeError::InvalidParameter);
        }
        if !self.min_gain_db.is_finite() || self.min_gain_db < -48.0 || self.min_gain_db > 0.0 {
            return Err(SweetFadeError::InvalidParameter);
        }
        if !self.max_gain_db.is_finite() || self.max_gain_db < 0.0 || self.max_gain_db > 24.0 {
            return Err(SweetFadeError::InvalidParameter);
        }
        Ok(())
    }
}

/// Per-track envelope and loudness inputs for Sweet Fades planning.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TrackFadeInput<'a> {
    /// Track duration in milliseconds (`>= 0`).
    pub duration_ms: f64,
    /// Uniformly spaced waveform buckets covering `[0, duration_ms]`.
    pub buckets: &'a [WaveformBucket],
    /// Integrated loudness in LUFS (values `<= LUFS_FLOOR + 0.5` are treated as unmeasured/silent).
    pub integrated_lufs: f64,
    /// Linear true-peak amplitude (`0.0` skips true-peak headroom clamping).
    pub true_peak_linear: f64,
}

impl<'a> TrackFadeInput<'a> {
    /// Builds a [`TrackFadeInput`] directly from a [`LoudnessSnapshot`] and waveform buckets.
    pub const fn from_loudness(
        duration_ms: f64,
        buckets: &'a [WaveformBucket],
        loudness: &LoudnessSnapshot,
    ) -> Self {
        Self {
            duration_ms,
            buckets,
            integrated_lufs: loudness.integrated_lufs,
            true_peak_linear: loudness.true_peak_linear,
        }
    }

    /// Builds a [`TrackFadeInput`] from waveform buckets and a raw integrated LUFS scalar.
    pub const fn from_lufs(
        duration_ms: f64,
        buckets: &'a [WaveformBucket],
        integrated_lufs: f64,
    ) -> Self {
        Self {
            duration_ms,
            buckets,
            integrated_lufs,
            true_peak_linear: 0.0,
        }
    }
}

/// Instantaneous linear gain multipliers for outgoing and incoming tracks.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct SweetFadeGains {
    /// Linear gain multiplier to apply to the outgoing track.
    pub out_gain: f64,
    /// Linear gain multiplier to apply to the incoming track.
    pub in_gain: f64,
}

/// Planned crossfade (or gapless-bypass) schedule for an outgoing/incoming track transition.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct SweetFadePlan {
    /// Curve identifier (`CURVE_*`).
    pub curve: u32,
    /// `true` when `consecutive_album_tracks` forced a seamless gapless bypass.
    pub is_gapless_bypass: bool,
    /// Media timestamp in the outgoing track (ms) where the incoming track begins playback.
    pub out_start_ms: f64,
    /// Duration of the crossfade overlap region in milliseconds (`0.0` for gapless bypass).
    pub overlap_ms: f64,
    /// Trailing silence trimmed from the end of the outgoing track in milliseconds.
    pub trim_out_ms: f64,
    /// Leading silence trimmed from the start of the incoming track in milliseconds.
    pub trim_in_ms: f64,
    /// Detected natural fade-out ramp duration of the outgoing track in milliseconds.
    pub out_fade_ms: f64,
    /// Detected natural intro ramp duration of the incoming track in milliseconds.
    pub in_fade_ms: f64,
    /// Safely clamped loudness-matched linear gain multiplier for the outgoing track.
    pub out_gain: f64,
    /// Safely clamped loudness-matched linear gain multiplier for the incoming track.
    pub in_gain: f64,
}

impl SweetFadePlan {
    /// Evaluates loudness-matched crossfade gains at normalized progress `progress_0_to_1`
    /// (clamped to `[0.0, 1.0]`).
    pub fn eval_gains(&self, progress_0_to_1: f64) -> Result<SweetFadeGains, SweetFadeError> {
        if !progress_0_to_1.is_finite() {
            return Err(SweetFadeError::NonFiniteInput);
        }
        let p = progress_0_to_1.clamp(0.0, 1.0);
        if self.is_gapless_bypass || self.overlap_ms <= 0.0 {
            return Ok(if p < 1.0 {
                SweetFadeGains {
                    out_gain: self.out_gain,
                    in_gain: 0.0,
                }
            } else {
                SweetFadeGains {
                    out_gain: 0.0,
                    in_gain: self.in_gain,
                }
            });
        }
        let curve = SweetFadeCurve::from_u32(self.curve)?;
        let env = eval_curve(curve, p)?;
        Ok(SweetFadeGains {
            out_gain: self.out_gain * env.out_gain,
            in_gain: self.in_gain * env.in_gain,
        })
    }

    /// Evaluates loudness-matched crossfade gains at outgoing track media position `out_position_ms`.
    pub fn eval_gains_at_time_ms(
        &self,
        out_position_ms: f64,
    ) -> Result<SweetFadeGains, SweetFadeError> {
        if !out_position_ms.is_finite() {
            return Err(SweetFadeError::NonFiniteInput);
        }
        let progress = if self.is_gapless_bypass || self.overlap_ms <= 0.0 {
            if out_position_ms < self.out_start_ms {
                0.0
            } else {
                1.0
            }
        } else {
            ((out_position_ms - self.out_start_ms) / self.overlap_ms).clamp(0.0, 1.0)
        };
        self.eval_gains(progress)
    }
}

#[inline]
fn db_to_linear(db: f64) -> f64 {
    pow(10.0, db * 0.05)
}

#[inline]
fn silence_amp(bucket: WaveformBucket) -> f64 {
    f64::from(bucket.peak).max(f64::from(bucket.rms))
}

#[inline]
fn ramp_amp(bucket: WaveformBucket) -> f64 {
    if bucket.rms > 0.0 {
        f64::from(bucket.rms)
    } else {
        f64::from(bucket.peak)
    }
}

fn validate_track(track: &TrackFadeInput<'_>) -> Result<(), SweetFadeError> {
    if !track.duration_ms.is_finite() || track.duration_ms < 0.0 {
        return Err(SweetFadeError::InvalidDuration);
    }
    if !track.integrated_lufs.is_finite()
        || !track.true_peak_linear.is_finite()
        || track.true_peak_linear < 0.0
    {
        return Err(SweetFadeError::NonFiniteInput);
    }
    validate_buckets(track.buckets)
}

fn validate_buckets(buckets: &[WaveformBucket]) -> Result<(), SweetFadeError> {
    for &b in buckets {
        if !b.peak.is_finite() || b.peak < 0.0 || !b.rms.is_finite() || b.rms < 0.0 {
            return Err(SweetFadeError::NonFiniteInput);
        }
    }
    Ok(())
}

/// Evaluates raw unscaled crossfade curve multipliers in `[0.0, 1.0]` for `progress_0_to_1`.
pub fn eval_curve(
    curve: SweetFadeCurve,
    progress_0_to_1: f64,
) -> Result<SweetFadeGains, SweetFadeError> {
    if !progress_0_to_1.is_finite() {
        return Err(SweetFadeError::NonFiniteInput);
    }
    let p = progress_0_to_1.clamp(0.0, 1.0);
    if p <= 0.0 {
        return Ok(SweetFadeGains {
            out_gain: 1.0,
            in_gain: 0.0,
        });
    }
    if p >= 1.0 {
        return Ok(SweetFadeGains {
            out_gain: 0.0,
            in_gain: 1.0,
        });
    }
    let (out_gain, in_gain) = match curve {
        SweetFadeCurve::EqualPower => {
            let angle = p * FRAC_PI_2;
            (cos(angle), sin(angle))
        }
        SweetFadeCurve::Linear => (1.0 - p, p),
        SweetFadeCurve::SCurve => {
            let s = p * p * (3.0 - 2.0 * p);
            let angle = s * FRAC_PI_2;
            (cos(angle), sin(angle))
        }
    };
    Ok(SweetFadeGains { out_gain, in_gain })
}

/// Computes a safely clamped linear loudness-matching gain multiplier for one track.
pub fn compute_loudness_gain(
    integrated_lufs: f64,
    true_peak_linear: f64,
    config: &SweetFadeConfig,
) -> Result<f64, SweetFadeError> {
    config.validate()?;
    if !integrated_lufs.is_finite() || !true_peak_linear.is_finite() || true_peak_linear < 0.0 {
        return Err(SweetFadeError::NonFiniteInput);
    }
    if !config.match_loudness || integrated_lufs <= LUFS_FLOOR + 0.5 {
        return Ok(1.0);
    }
    let min_gain_linear = db_to_linear(config.min_gain_db);
    let max_gain_linear = db_to_linear(config.max_gain_db);
    let delta_db =
        (config.target_lufs - integrated_lufs).clamp(config.min_gain_db, config.max_gain_db);
    let mut gain = db_to_linear(delta_db);
    if true_peak_linear > 0.0 {
        let peak_ceiling = db_to_linear(config.max_true_peak_dbtp);
        let max_safe_gain = peak_ceiling / true_peak_linear;
        gain = gain.min(max_safe_gain);
    }
    Ok(gain.clamp(min_gain_linear, max_gain_linear))
}

fn scan_buckets_count(scan_ms: f64, bucket_ms: f64, max_len: usize) -> usize {
    if max_len == 0 || bucket_ms <= 0.0 {
        return 0;
    }
    let count = ceil(scan_ms / bucket_ms);
    if count >= max_len as f64 {
        max_len
    } else {
        (count as usize).max(1)
    }
}

/// Analyzes trailing buckets of the outgoing track, returning `(trim_out_ms, out_fade_ms)`.
pub fn analyze_trailing(
    buckets: &[WaveformBucket],
    duration_ms: f64,
    config: &SweetFadeConfig,
) -> Result<(f64, f64), SweetFadeError> {
    config.validate()?;
    if !duration_ms.is_finite() || duration_ms < 0.0 {
        return Err(SweetFadeError::InvalidDuration);
    }
    validate_buckets(buckets)?;
    if buckets.is_empty() || duration_ms <= 0.0 {
        return Ok((0.0, 0.0));
    }

    let n = buckets.len();
    let bucket_ms = duration_ms / (n as f64);
    let silence_linear = db_to_linear(config.silence_threshold_db);

    let mut silent_buckets = 0usize;
    for b in buckets.iter().rev() {
        if silence_amp(*b) <= silence_linear {
            silent_buckets += 1;
        } else {
            break;
        }
    }

    let trim_out_ms = ((silent_buckets as f64) * bucket_ms).min(duration_ms);
    let active_end = n - silent_buckets;
    if active_end == 0 {
        return Ok((trim_out_ms, 0.0));
    }

    let plateau_window_ms = (config.max_overlap_ms * 2.0).max(MIN_SCAN_WINDOW_MS);
    let plateau_len = scan_buckets_count(plateau_window_ms, bucket_ms, active_end);
    let plateau_start = active_end - plateau_len;
    let mut plateau = 0.0f64;
    for b in &buckets[plateau_start..active_end] {
        plateau = plateau.max(ramp_amp(*b));
    }
    if plateau <= silence_linear {
        return Ok((trim_out_ms, 0.0));
    }

    let edge_amp = ramp_amp(buckets[active_end - 1]);
    if edge_amp >= plateau * RAMP_EDGE_RATIO {
        return Ok((trim_out_ms, 0.0));
    }

    let ramp_scan_ms = config.max_overlap_ms.max(MIN_SCAN_WINDOW_MS);
    let max_ramp_buckets = scan_buckets_count(ramp_scan_ms, bucket_ms, active_end);
    let scan_start = active_end - max_ramp_buckets;
    let plateau_entry = plateau * RAMP_PLATEAU_RATIO;

    let mut fade_buckets = 0usize;
    let mut max_seen = edge_amp;
    for b in buckets[scan_start..active_end].iter().rev() {
        let amp = ramp_amp(*b);
        if amp >= plateau_entry || amp < max_seen * RAMP_DIP_TOLERANCE {
            break;
        }
        fade_buckets += 1;
        if amp > max_seen {
            max_seen = amp;
        }
    }

    let out_fade_ms = ((fade_buckets as f64) * bucket_ms).min(duration_ms - trim_out_ms);
    Ok((trim_out_ms, out_fade_ms.max(0.0)))
}

/// Analyzes leading buckets of the incoming track, returning `(trim_in_ms, in_fade_ms)`.
pub fn analyze_leading(
    buckets: &[WaveformBucket],
    duration_ms: f64,
    config: &SweetFadeConfig,
) -> Result<(f64, f64), SweetFadeError> {
    config.validate()?;
    if !duration_ms.is_finite() || duration_ms < 0.0 {
        return Err(SweetFadeError::InvalidDuration);
    }
    validate_buckets(buckets)?;
    if buckets.is_empty() || duration_ms <= 0.0 {
        return Ok((0.0, 0.0));
    }

    let n = buckets.len();
    let bucket_ms = duration_ms / (n as f64);
    let silence_linear = db_to_linear(config.silence_threshold_db);

    let mut silent_buckets = 0usize;
    for b in buckets.iter() {
        if silence_amp(*b) <= silence_linear {
            silent_buckets += 1;
        } else {
            break;
        }
    }

    let trim_in_ms = ((silent_buckets as f64) * bucket_ms).min(duration_ms);
    let active_start = silent_buckets;
    let active_len = n - active_start;
    if active_len == 0 {
        return Ok((trim_in_ms, 0.0));
    }

    let plateau_window_ms = (config.max_overlap_ms * 2.0).max(MIN_SCAN_WINDOW_MS);
    let plateau_len = scan_buckets_count(plateau_window_ms, bucket_ms, active_len);
    let plateau_end = active_start + plateau_len;
    let mut plateau = 0.0f64;
    for b in &buckets[active_start..plateau_end] {
        plateau = plateau.max(ramp_amp(*b));
    }
    if plateau <= silence_linear {
        return Ok((trim_in_ms, 0.0));
    }

    let edge_amp = ramp_amp(buckets[active_start]);
    if edge_amp >= plateau * RAMP_EDGE_RATIO {
        return Ok((trim_in_ms, 0.0));
    }

    let ramp_scan_ms = config.max_overlap_ms.max(MIN_SCAN_WINDOW_MS);
    let max_ramp_buckets = scan_buckets_count(ramp_scan_ms, bucket_ms, active_len);
    let scan_end = active_start + max_ramp_buckets;
    let plateau_entry = plateau * RAMP_PLATEAU_RATIO;

    let mut fade_buckets = 0usize;
    let mut max_seen = edge_amp;
    for b in &buckets[active_start..scan_end] {
        let amp = ramp_amp(*b);
        if amp >= plateau_entry || amp < max_seen * RAMP_DIP_TOLERANCE {
            break;
        }
        fade_buckets += 1;
        if amp > max_seen {
            max_seen = amp;
        }
    }

    let in_fade_ms = ((fade_buckets as f64) * bucket_ms).min(duration_ms - trim_in_ms);
    Ok((trim_in_ms, in_fade_ms.max(0.0)))
}

/// Computes a smart crossfade plan (or gapless bypass when `config.consecutive_album_tracks` is
/// `true`) from outgoing and incoming track envelopes and loudness measurements.
pub fn plan(
    outgoing: &TrackFadeInput<'_>,
    incoming: &TrackFadeInput<'_>,
    config: &SweetFadeConfig,
) -> Result<SweetFadePlan, SweetFadeError> {
    config.validate()?;
    validate_track(outgoing)?;
    validate_track(incoming)?;

    if config.consecutive_album_tracks {
        return Ok(SweetFadePlan {
            curve: config.curve as u32,
            is_gapless_bypass: true,
            out_start_ms: outgoing.duration_ms,
            overlap_ms: 0.0,
            trim_out_ms: 0.0,
            trim_in_ms: 0.0,
            out_fade_ms: 0.0,
            in_fade_ms: 0.0,
            out_gain: 1.0,
            in_gain: 1.0,
        });
    }

    let (trim_out_ms, out_fade_ms) =
        analyze_trailing(outgoing.buckets, outgoing.duration_ms, config)?;
    let (trim_in_ms, in_fade_ms) = analyze_leading(incoming.buckets, incoming.duration_ms, config)?;

    let out_active_end_ms = (outgoing.duration_ms - trim_out_ms).max(0.0);
    let in_active_len_ms = (incoming.duration_ms - trim_in_ms).max(0.0);

    let desired_overlap_ms = if config.target_overlap_ms <= 0.0 || config.max_overlap_ms <= 0.0 {
        0.0
    } else {
        let ramp_hint_ms = out_fade_ms.max(in_fade_ms);
        let raw = if ramp_hint_ms > 0.0 {
            ramp_hint_ms
        } else {
            config.target_overlap_ms
        };
        raw.clamp(config.min_overlap_ms, config.max_overlap_ms)
    };

    let max_track_overlap_ms = (out_active_end_ms * 0.5).min(in_active_len_ms * 0.5);
    let overlap_ms = desired_overlap_ms.min(max_track_overlap_ms).max(0.0);
    let out_start_ms = (out_active_end_ms - overlap_ms).max(0.0);

    let out_gain =
        compute_loudness_gain(outgoing.integrated_lufs, outgoing.true_peak_linear, config)?;
    let in_gain =
        compute_loudness_gain(incoming.integrated_lufs, incoming.true_peak_linear, config)?;

    Ok(SweetFadePlan {
        curve: config.curve as u32,
        is_gapless_bypass: false,
        out_start_ms,
        overlap_ms,
        trim_out_ms,
        trim_in_ms,
        out_fade_ms,
        in_fade_ms,
        out_gain,
        in_gain,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use libm::fabs;

    fn bucket(amp: f32) -> WaveformBucket {
        WaveformBucket {
            peak: amp,
            rms: amp * 0.707,
        }
    }

    fn silent_bucket() -> WaveformBucket {
        WaveformBucket {
            peak: 0.0,
            rms: 0.0,
        }
    }

    #[test]
    fn consecutive_album_tracks_returns_gapless_bypass() {
        let out_buckets = [bucket(0.8), bucket(0.5), bucket(0.1), silent_bucket()];
        let in_buckets = [silent_bucket(), bucket(0.1), bucket(0.5), bucket(0.8)];
        let out_track = TrackFadeInput::from_lufs(180_000.0, &out_buckets, -20.0);
        let in_track = TrackFadeInput::from_lufs(210_000.0, &in_buckets, -10.0);

        let cfg = SweetFadeConfig {
            consecutive_album_tracks: true,
            ..SweetFadeConfig::default()
        };
        let p = plan(&out_track, &in_track, &cfg).unwrap();
        assert!(p.is_gapless_bypass);
        assert_eq!(p.overlap_ms, 0.0);
        assert_eq!(p.trim_out_ms, 0.0);
        assert_eq!(p.trim_in_ms, 0.0);
        assert_eq!(p.out_fade_ms, 0.0);
        assert_eq!(p.in_fade_ms, 0.0);
        assert_eq!(p.out_start_ms, 180_000.0);
        assert_eq!(p.out_gain, 1.0);
        assert_eq!(p.in_gain, 1.0);

        let g0 = p.eval_gains(0.0).unwrap();
        assert_eq!(
            g0,
            SweetFadeGains {
                out_gain: 1.0,
                in_gain: 0.0
            }
        );
        let g1 = p.eval_gains(1.0).unwrap();
        assert_eq!(
            g1,
            SweetFadeGains {
                out_gain: 0.0,
                in_gain: 1.0
            }
        );
    }

    #[test]
    fn detects_trailing_and_leading_silence_and_ramps() {
        // 20 buckets over 20_000 ms => 1_000 ms/bucket.
        // Outgoing: 12 loud buckets, 6 fade-out buckets, 2 silent buckets.
        let mut out_buckets = [bucket(0.6); 20];
        out_buckets[12] = bucket(0.45);
        out_buckets[13] = bucket(0.35);
        out_buckets[14] = bucket(0.25);
        out_buckets[15] = bucket(0.15);
        out_buckets[16] = bucket(0.08);
        out_buckets[17] = bucket(0.02);
        out_buckets[18] = silent_bucket();
        out_buckets[19] = silent_bucket();

        // Incoming: 3 silent buckets, 4 intro ramp buckets, 13 loud buckets.
        let mut in_buckets = [bucket(0.6); 20];
        in_buckets[0] = silent_bucket();
        in_buckets[1] = silent_bucket();
        in_buckets[2] = silent_bucket();
        in_buckets[3] = bucket(0.03);
        in_buckets[4] = bucket(0.12);
        in_buckets[5] = bucket(0.24);
        in_buckets[6] = bucket(0.38);

        let cfg = SweetFadeConfig::default();
        let out_track = TrackFadeInput::from_lufs(20_000.0, &out_buckets, -14.0);
        let in_track = TrackFadeInput::from_lufs(20_000.0, &in_buckets, -14.0);
        let p = plan(&out_track, &in_track, &cfg).unwrap();

        assert!(!p.is_gapless_bypass);
        assert!((p.trim_out_ms - 2_000.0).abs() < 1e-9);
        assert!((p.out_fade_ms - 6_000.0).abs() < 1e-9);
        assert!((p.trim_in_ms - 3_000.0).abs() < 1e-9);
        assert!((p.in_fade_ms - 4_000.0).abs() < 1e-9);
        assert!((p.overlap_ms - 6_000.0).abs() < 1e-9);
        assert!((p.out_start_ms - 12_000.0).abs() < 1e-9);
        assert!(((p.out_start_ms + p.overlap_ms + p.trim_out_ms) - 20_000.0).abs() < 1e-9);
        assert!((p.out_gain - 1.0).abs() < 1e-12);
        assert!((p.in_gain - 1.0).abs() < 1e-12);
    }

    #[test]
    fn cold_ending_and_hard_intro_use_target_overlap() {
        let out_buckets = [bucket(0.7); 20];
        let in_buckets = [bucket(0.7); 20];
        let out_track = TrackFadeInput::from_lufs(40_000.0, &out_buckets, -14.0);
        let in_track = TrackFadeInput::from_lufs(40_000.0, &in_buckets, -14.0);

        let cfg = SweetFadeConfig {
            target_overlap_ms: 5_000.0,
            ..SweetFadeConfig::default()
        };
        let p = plan(&out_track, &in_track, &cfg).unwrap();
        assert_eq!(p.trim_out_ms, 0.0);
        assert_eq!(p.trim_in_ms, 0.0);
        assert_eq!(p.out_fade_ms, 0.0);
        assert_eq!(p.in_fade_ms, 0.0);
        assert_eq!(p.overlap_ms, 5_000.0);
        assert_eq!(p.out_start_ms, 35_000.0);
    }

    #[test]
    fn loudness_matching_and_true_peak_clamping() {
        let cfg = SweetFadeConfig {
            target_lufs: -14.0,
            max_true_peak_dbtp: -1.0,
            min_gain_db: -18.0,
            max_gain_db: 12.0,
            ..SweetFadeConfig::default()
        };

        // Track at -20 LUFS with plenty of peak headroom (0.1 linear) gets +6 dB (~1.995x).
        let snap_quiet = LoudnessSnapshot {
            integrated_lufs: -20.0,
            true_peak_linear: 0.1,
            ..LoudnessSnapshot::ZERO
        };
        let g_quiet = compute_loudness_gain(
            snap_quiet.integrated_lufs,
            snap_quiet.true_peak_linear,
            &cfg,
        )
        .unwrap();
        assert!((g_quiet - pow(10.0, 6.0 / 20.0)).abs() < 1e-9);

        // Track at -20 LUFS but already peaking at 0.9 linear is clamped to -1 dBTP / 0.9.
        let snap_hot_peak = LoudnessSnapshot {
            integrated_lufs: -20.0,
            true_peak_linear: 0.9,
            ..LoudnessSnapshot::ZERO
        };
        let g_clamped = compute_loudness_gain(
            snap_hot_peak.integrated_lufs,
            snap_hot_peak.true_peak_linear,
            &cfg,
        )
        .unwrap();
        let expected_cap = pow(10.0, -1.0 / 20.0) / 0.9;
        assert!((g_clamped - expected_cap).abs() < 1e-9);

        // Extremely quiet track (-50 LUFS) is capped at +max_gain_db (+12 dB).
        let g_max_boost = compute_loudness_gain(-50.0, 0.0, &cfg).unwrap();
        assert!((g_max_boost - pow(10.0, 12.0 / 20.0)).abs() < 1e-9);

        // Extremely loud track (+4 LUFS) is capped at min_gain_db (-18 dB).
        let g_max_cut = compute_loudness_gain(4.0, 0.0, &cfg).unwrap();
        assert!((g_max_cut - pow(10.0, -18.0 / 20.0)).abs() < 1e-9);

        // Unmeasured/silent track at LUFS_FLOOR returns unity gain.
        assert_eq!(compute_loudness_gain(LUFS_FLOOR, 0.0, &cfg).unwrap(), 1.0);
    }

    #[test]
    fn eval_gains_equal_power_linear_and_s_curve() {
        let mut p = SweetFadePlan {
            curve: CURVE_EQUAL_POWER,
            is_gapless_bypass: false,
            out_start_ms: 10_000.0,
            overlap_ms: 4_000.0,
            trim_out_ms: 0.0,
            trim_in_ms: 0.0,
            out_fade_ms: 0.0,
            in_fade_ms: 0.0,
            out_gain: 0.8,
            in_gain: 1.2,
        };

        // Equal power: out^2 + in^2 == 1 before per-track gain scaling.
        let mid = p.eval_gains(0.5).unwrap();
        let norm_out = mid.out_gain / 0.8;
        let norm_in = mid.in_gain / 1.2;
        assert!(fabs(norm_out * norm_out + norm_in * norm_in - 1.0) < 1e-12);

        // Endpoints snap exactly.
        assert_eq!(
            p.eval_gains(-0.5).unwrap(),
            SweetFadeGains {
                out_gain: 0.8,
                in_gain: 0.0
            }
        );
        assert_eq!(
            p.eval_gains(1.5).unwrap(),
            SweetFadeGains {
                out_gain: 0.0,
                in_gain: 1.2
            }
        );

        // Linear: out + in == 1 before scaling.
        p.curve = CURVE_LINEAR;
        let lin = p.eval_gains(0.25).unwrap();
        assert!((lin.out_gain - 0.6).abs() < 1e-12);
        assert!((lin.in_gain - 0.3).abs() < 1e-12);

        // S-curve: midpoint is symmetric equal-power at 0.5.
        p.curve = CURVE_S_CURVE;
        let scurve_mid = p.eval_gains(0.5).unwrap();
        assert!((scurve_mid.out_gain - mid.out_gain).abs() < 1e-12);
        assert!((scurve_mid.in_gain - mid.in_gain).abs() < 1e-12);

        // Time-based helper maps out_start_ms .. out_start_ms + overlap_ms.
        let at_quarter = p.eval_gains_at_time_ms(11_000.0).unwrap();
        let by_progress = p.eval_gains(0.25).unwrap();
        assert_eq!(at_quarter, by_progress);
    }

    #[test]
    fn short_tracks_clamp_overlap_safely_and_reject_invalid_inputs() {
        let short = [bucket(0.5); 4];
        let cfg = SweetFadeConfig::default();
        let out_t = TrackFadeInput::from_loudness(2_000.0, &short, &LoudnessSnapshot::ZERO);
        let in_t = TrackFadeInput::from_loudness(10_000.0, &short, &LoudnessSnapshot::ZERO);
        let p = plan(&out_t, &in_t, &cfg).unwrap();
        assert_eq!(p.overlap_ms, 1_000.0);
        assert_eq!(p.out_start_ms, 1_000.0);

        let bad_dur = TrackFadeInput::from_lufs(-1.0, &short, -14.0);
        assert_eq!(
            plan(&bad_dur, &in_t, &cfg),
            Err(SweetFadeError::InvalidDuration)
        );

        let nan_bucket = [WaveformBucket {
            peak: f32::NAN,
            rms: 0.0,
        }];
        let bad_b = TrackFadeInput::from_lufs(1_000.0, &nan_bucket, -14.0);
        assert_eq!(
            plan(&bad_b, &in_t, &cfg),
            Err(SweetFadeError::NonFiniteInput)
        );
        assert_eq!(p.eval_gains(f64::NAN), Err(SweetFadeError::NonFiniteInput));
    }
}
