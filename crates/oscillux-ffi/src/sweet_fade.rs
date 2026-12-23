// SPDX-License-Identifier: AGPL-3.0-only
//! C interface for Oscillux Sweet Fades smart crossfade planning; no call allocates.

use crate::waveform::OscilluxWaveformBucket;
use crate::{buffers, guard, OSCILLUX_ERR_INVALID_ARGUMENT, OSCILLUX_ERR_NULL, OSCILLUX_OK};
use oscillux_core::sweet_fade::{
    self, SweetFadeConfig, SweetFadeCurve, SweetFadeGains, SweetFadePlan, TrackFadeInput,
};

/// `OSCILLUX_SWEET_FADE_CURVE_EQUAL_POWER`.
pub const CURVE_EQUAL_POWER: u32 = sweet_fade::CURVE_EQUAL_POWER;
/// `OSCILLUX_SWEET_FADE_CURVE_LINEAR`.
pub const CURVE_LINEAR: u32 = sweet_fade::CURVE_LINEAR;
/// `OSCILLUX_SWEET_FADE_CURVE_S_CURVE`.
pub const CURVE_S_CURVE: u32 = sweet_fade::CURVE_S_CURVE;

/// C configuration for Oscillux Sweet Fades planning.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct OscilluxSweetFadeConfig {
    /// Size of this struct as declared in `oscillux.h`.
    pub struct_size: u32,
    /// Crossfade curve (`OSCILLUX_SWEET_FADE_CURVE_*`).
    pub curve: u32,
    /// `0` or `1`: whether to apply LUFS loudness matching.
    pub match_loudness: u32,
    /// `0` or `1`: when `1`, forces seamless gapless bypass for consecutive album tracks.
    pub consecutive_album_tracks: u32,
    /// Minimum overlap duration in milliseconds (`>= 0`).
    pub min_overlap_ms: f64,
    /// Nominal overlap duration in milliseconds (`>= 0`; `0` disables overlap).
    pub target_overlap_ms: f64,
    /// Maximum overlap duration in milliseconds (`>= min_overlap_ms`).
    pub max_overlap_ms: f64,
    /// Silence detection threshold in dBFS (`-120.0..=-6.0`).
    pub silence_threshold_db: f64,
    /// Target integrated loudness in LUFS (`-60.0..=0.0`).
    pub target_lufs: f64,
    /// True-peak ceiling in dBTP (`-24.0..=0.0`).
    pub max_true_peak_dbtp: f64,
    /// Minimum loudness-matching gain in dB (`-48.0..=0.0`).
    pub min_gain_db: f64,
    /// Maximum loudness-matching gain in dB (`0.0..=24.0`).
    pub max_gain_db: f64,
}

/// Released size of [`OscilluxSweetFadeConfig`].
pub const SWEET_FADE_CONFIG_SIZE: u32 = core::mem::size_of::<OscilluxSweetFadeConfig>() as u32;

impl Default for OscilluxSweetFadeConfig {
    fn default() -> Self {
        let c = SweetFadeConfig::default();
        Self {
            struct_size: SWEET_FADE_CONFIG_SIZE,
            curve: c.curve as u32,
            match_loudness: u32::from(c.match_loudness),
            consecutive_album_tracks: u32::from(c.consecutive_album_tracks),
            min_overlap_ms: c.min_overlap_ms,
            target_overlap_ms: c.target_overlap_ms,
            max_overlap_ms: c.max_overlap_ms,
            silence_threshold_db: c.silence_threshold_db,
            target_lufs: c.target_lufs,
            max_true_peak_dbtp: c.max_true_peak_dbtp,
            min_gain_db: c.min_gain_db,
            max_gain_db: c.max_gain_db,
        }
    }
}

impl OscilluxSweetFadeConfig {
    fn to_core(self) -> Result<SweetFadeConfig, i32> {
        if self.struct_size != SWEET_FADE_CONFIG_SIZE
            || self.match_loudness > 1
            || self.consecutive_album_tracks > 1
        {
            return Err(OSCILLUX_ERR_INVALID_ARGUMENT);
        }
        let Ok(curve) = SweetFadeCurve::from_u32(self.curve) else {
            return Err(OSCILLUX_ERR_INVALID_ARGUMENT);
        };
        let cfg = SweetFadeConfig {
            curve,
            min_overlap_ms: self.min_overlap_ms,
            target_overlap_ms: self.target_overlap_ms,
            max_overlap_ms: self.max_overlap_ms,
            silence_threshold_db: self.silence_threshold_db,
            target_lufs: self.target_lufs,
            max_true_peak_dbtp: self.max_true_peak_dbtp,
            min_gain_db: self.min_gain_db,
            max_gain_db: self.max_gain_db,
            match_loudness: self.match_loudness != 0,
            consecutive_album_tracks: self.consecutive_album_tracks != 0,
        };
        cfg.validate().map_err(|_| OSCILLUX_ERR_INVALID_ARGUMENT)?;
        Ok(cfg)
    }
}

/// Per-track metadata passed alongside waveform buckets to [`oscillux_sweet_fade_plan`].
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct OscilluxSweetFadeTrack {
    /// Track duration in milliseconds (`>= 0`).
    pub duration_ms: f64,
    /// Integrated loudness in LUFS.
    pub integrated_lufs: f64,
    /// Linear true-peak amplitude (`0.0` skips true-peak headroom clamping).
    pub true_peak_linear: f64,
}

/// Re-exported `#[repr(C)]` instantaneous crossfade gain pair (`OscilluxSweetFadeGains`).
pub type OscilluxSweetFadeGains = SweetFadeGains;

/// C crossfade plan output from [`oscillux_sweet_fade_plan`].
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct OscilluxSweetFadePlan {
    /// Curve identifier (`OSCILLUX_SWEET_FADE_CURVE_*`).
    pub curve: u32,
    /// `1` if `consecutive_album_tracks` forced a seamless gapless bypass, `0` otherwise.
    pub is_gapless_bypass: u32,
    /// Media timestamp in the outgoing track (ms) where the incoming track starts.
    pub out_start_ms: f64,
    /// Duration of the crossfade overlap region in milliseconds (`0` for gapless bypass).
    pub overlap_ms: f64,
    /// Trailing silence trimmed from the outgoing track in milliseconds.
    pub trim_out_ms: f64,
    /// Leading silence trimmed from the incoming track in milliseconds.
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

impl From<SweetFadePlan> for OscilluxSweetFadePlan {
    fn from(p: SweetFadePlan) -> Self {
        Self {
            curve: p.curve,
            is_gapless_bypass: u32::from(p.is_gapless_bypass),
            out_start_ms: p.out_start_ms,
            overlap_ms: p.overlap_ms,
            trim_out_ms: p.trim_out_ms,
            trim_in_ms: p.trim_in_ms,
            out_fade_ms: p.out_fade_ms,
            in_fade_ms: p.in_fade_ms,
            out_gain: p.out_gain,
            in_gain: p.in_gain,
        }
    }
}

impl OscilluxSweetFadePlan {
    fn to_core(self) -> Result<SweetFadePlan, i32> {
        if self.is_gapless_bypass > 1
            || !self.out_start_ms.is_finite()
            || !self.overlap_ms.is_finite()
            || self.overlap_ms < 0.0
            || !self.trim_out_ms.is_finite()
            || !self.trim_in_ms.is_finite()
            || !self.out_fade_ms.is_finite()
            || !self.in_fade_ms.is_finite()
            || !self.out_gain.is_finite()
            || self.out_gain < 0.0
            || !self.in_gain.is_finite()
            || self.in_gain < 0.0
        {
            return Err(OSCILLUX_ERR_INVALID_ARGUMENT);
        }
        let _ = SweetFadeCurve::from_u32(self.curve).map_err(|_| OSCILLUX_ERR_INVALID_ARGUMENT)?;
        Ok(SweetFadePlan {
            curve: self.curve,
            is_gapless_bypass: self.is_gapless_bypass != 0,
            out_start_ms: self.out_start_ms,
            overlap_ms: self.overlap_ms,
            trim_out_ms: self.trim_out_ms,
            trim_in_ms: self.trim_in_ms,
            out_fade_ms: self.out_fade_ms,
            in_fade_ms: self.in_fade_ms,
            out_gain: self.out_gain,
            in_gain: self.in_gain,
        })
    }
}

/// Writes default Sweet Fades configuration (`out->struct_size` must equal
/// `sizeof(OscilluxSweetFadeConfig)`). Never allocates.
///
/// # Safety
/// `out` must be null or valid and aligned for `OscilluxSweetFadeConfig`.
#[no_mangle]
pub unsafe extern "C" fn oscillux_sweet_fade_config_default(
    out: *mut OscilluxSweetFadeConfig,
) -> i32 {
    guard(|| {
        if out.is_null() {
            return OSCILLUX_ERR_NULL;
        }
        if core::ptr::addr_of!((*out).struct_size).read() != SWEET_FADE_CONFIG_SIZE {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        }
        out.write(OscilluxSweetFadeConfig::default());
        OSCILLUX_OK
    })
}

/// Plans a Sweet Fades crossfade (or gapless bypass) from outgoing/incoming track metadata and
/// waveform buckets. Never allocates.
///
/// # Safety
/// Pointers must be null or valid and aligned for the declared structs and bucket slices.
#[no_mangle]
pub unsafe extern "C" fn oscillux_sweet_fade_plan(
    config: *const OscilluxSweetFadeConfig,
    outgoing: *const OscilluxSweetFadeTrack,
    out_buckets: *const OscilluxWaveformBucket,
    out_bucket_count: usize,
    incoming: *const OscilluxSweetFadeTrack,
    in_buckets: *const OscilluxWaveformBucket,
    in_bucket_count: usize,
    out_plan: *mut OscilluxSweetFadePlan,
) -> i32 {
    guard(|| {
        if config.is_null() || outgoing.is_null() || incoming.is_null() || out_plan.is_null() {
            return OSCILLUX_ERR_NULL;
        }
        if core::ptr::addr_of!((*config).struct_size).read() != SWEET_FADE_CONFIG_SIZE {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        }
        let config = &*config;
        let outgoing = &*outgoing;
        let incoming = &*incoming;
        let out_plan = &mut *out_plan;
        let cfg = match config.to_core() {
            Ok(c) => c,
            Err(code) => return code,
        };
        let out_slice = match buffers::input(out_buckets, out_bucket_count) {
            Ok(s) => s,
            Err(code) => return code,
        };
        let in_slice = match buffers::input(in_buckets, in_bucket_count) {
            Ok(s) => s,
            Err(code) => return code,
        };
        let out_input = TrackFadeInput {
            duration_ms: outgoing.duration_ms,
            buckets: out_slice,
            integrated_lufs: outgoing.integrated_lufs,
            true_peak_linear: outgoing.true_peak_linear,
        };
        let in_input = TrackFadeInput {
            duration_ms: incoming.duration_ms,
            buckets: in_slice,
            integrated_lufs: incoming.integrated_lufs,
            true_peak_linear: incoming.true_peak_linear,
        };
        match sweet_fade::plan(&out_input, &in_input, &cfg) {
            Ok(planned) => {
                *out_plan = planned.into();
                OSCILLUX_OK
            }
            Err(_) => OSCILLUX_ERR_INVALID_ARGUMENT,
        }
    })
}

/// Evaluates instantaneous loudness-matched crossfade gains at `progress` in `[0.0, 1.0]`.
/// Never allocates.
///
/// # Safety
/// Pointers must be null or valid and aligned for the declared structs.
#[no_mangle]
pub unsafe extern "C" fn oscillux_sweet_fade_eval_gains(
    plan: *const OscilluxSweetFadePlan,
    progress: f64,
    out_gains: *mut OscilluxSweetFadeGains,
) -> i32 {
    guard(|| {
        let Some(plan) = plan.as_ref() else {
            return OSCILLUX_ERR_NULL;
        };
        let Some(out_gains) = out_gains.as_mut() else {
            return OSCILLUX_ERR_NULL;
        };
        let core_plan = match plan.to_core() {
            Ok(p) => p,
            Err(code) => return code,
        };
        match core_plan.eval_gains(progress) {
            Ok(gains) => {
                *out_gains = gains;
                OSCILLUX_OK
            }
            Err(_) => OSCILLUX_ERR_INVALID_ARGUMENT,
        }
    })
}
