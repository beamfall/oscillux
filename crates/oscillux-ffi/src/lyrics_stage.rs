// SPDX-License-Identifier: AGPL-3.0-only
//! C interface for Synced-Lyrics / Karaoke stage timing and calm reactive backdrop; no call allocates.
use crate::{guard, OSCILLUX_ERR_INVALID_ARGUMENT, OSCILLUX_ERR_NULL, OSCILLUX_OK};
use oscillux_core::lyrics_stage::{
    evaluate_backdrop, evaluate_line_focus, evaluate_word_sweep, LineTiming, StageAudioState,
    WordSweepConfig, WordTiming,
};

const MAX_EXACT_MS: f64 = 9_007_199_254_740_991.0;

fn ms_from_f64(v: f64) -> Result<i64, i32> {
    if !v.is_finite() || v.abs() > MAX_EXACT_MS {
        return Err(OSCILLUX_ERR_INVALID_ARGUMENT);
    }
    Ok(v.round() as i64)
}

fn flag(v: u32) -> Result<bool, i32> {
    match v {
        0 => Ok(false),
        1 => Ok(true),
        _ => Err(OSCILLUX_ERR_INVALID_ARGUMENT),
    }
}

/// Evaluated word-sweep state for one ELRC/LRC word.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct OscilluxLyricsWordSweep {
    /// Sweep progress across the word in `[0, 1]`.
    pub progress: f64,
    /// Transient active emphasis in `[0, 1]`.
    pub highlight: f64,
    /// Calm word-level glow in `[0, 1]`.
    pub glow: f64,
    /// `1` while the word is actively sweeping, else `0`.
    pub is_active: u32,
    /// `1` once the word is fully sung, else `0`.
    pub is_sung: u32,
}

/// Evaluated focus, glow, and dim state for one lyric line.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct OscilluxLyricsLineFocus {
    /// Active line focus in `[0, 1]`.
    pub focus: f64,
    /// Text opacity multiplier in `[0.18, 1.0]`.
    pub opacity: f64,
    /// Complementary dim factor (`1 - opacity`).
    pub dim: f64,
    /// Line scale factor (`1.0` inactive up to `1.06`).
    pub scale: f64,
    /// Active line glow intensity.
    pub glow: f64,
    /// Normalized depth-of-field blur `[0, 1]`.
    pub blur: f64,
    /// Linear progress within the line `[0, 1]`.
    pub line_progress: f64,
}

/// Evaluated CD+G-aligned calm reactive backdrop parameters.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct OscilluxLyricsStageBackdrop {
    /// Base backdrop sRGB color `[0, 1]^3`.
    pub base_rgb: [f64; 3],
    /// Primary glow sRGB color `[0, 1]^3`.
    pub primary_glow_rgb: [f64; 3],
    /// Primary glow normalized center `(x, y)` in `[0, 1]^2`.
    pub primary_center: [f64; 2],
    /// Primary glow radius as a fraction of the longer viewport edge.
    pub primary_radius: f64,
    /// Primary glow blend strength.
    pub primary_strength: f64,
    /// Secondary hue-shifted warm glow sRGB color `[0, 1]^3`.
    pub secondary_glow_rgb: [f64; 3],
    /// Secondary glow normalized center `(x, y)` in `[0, 1]^2`.
    pub secondary_center: [f64; 2],
    /// Secondary glow radius as a fraction of the longer viewport edge.
    pub secondary_radius: f64,
    /// Secondary glow blend strength.
    pub secondary_strength: f64,
    /// Corner vignette darkening strength.
    pub vignette_strength: f64,
    /// Calm reactive modulation envelope in `[0, 1]`.
    pub reactive_pulse: f64,
    /// Viewport aspect ratio (`width / height`).
    pub aspect: f64,
}

/// Evaluates word-sweep progress for `[start_ms, end_ms]` at `now_ms`.
///
/// # Safety
/// `out` must be null or valid and aligned for one [`OscilluxLyricsWordSweep`] write.
#[no_mangle]
pub unsafe extern "C" fn oscillux_lyrics_word_sweep(
    now_ms: f64,
    start_ms: f64,
    end_ms: f64,
    edge_softness: f64,
    reduce_motion: u32,
    out: *mut OscilluxLyricsWordSweep,
) -> i32 {
    guard(|| {
        let Some(out) = out.as_mut() else {
            return OSCILLUX_ERR_NULL;
        };
        let (Ok(now), Ok(start), Ok(end), Ok(rm)) = (
            ms_from_f64(now_ms),
            ms_from_f64(start_ms),
            ms_from_f64(end_ms),
            flag(reduce_motion),
        ) else {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        };
        let cfg = WordSweepConfig {
            edge_softness,
            reduce_motion: rm,
        };
        match evaluate_word_sweep(
            now,
            WordTiming {
                start_ms: start,
                end_ms: end,
            },
            &cfg,
        ) {
            Ok(s) => {
                *out = OscilluxLyricsWordSweep {
                    progress: s.progress,
                    highlight: s.highlight,
                    glow: s.glow,
                    is_active: s.is_active.into(),
                    is_sung: s.is_sung.into(),
                };
                OSCILLUX_OK
            }
            Err(_) => OSCILLUX_ERR_INVALID_ARGUMENT,
        }
    })
}

/// Evaluates focus, opacity, dim, scale, glow, and blur for a lyric line at `line_offset`.
///
/// # Safety
/// `out` must be null or valid and aligned for one [`OscilluxLyricsLineFocus`] write.
#[no_mangle]
pub unsafe extern "C" fn oscillux_lyrics_line_focus(
    now_ms: f64,
    start_ms: f64,
    end_ms: f64,
    line_offset: i32,
    reduce_motion: u32,
    out: *mut OscilluxLyricsLineFocus,
) -> i32 {
    guard(|| {
        let Some(out) = out.as_mut() else {
            return OSCILLUX_ERR_NULL;
        };
        let (Ok(now), Ok(start), Ok(end), Ok(rm)) = (
            ms_from_f64(now_ms),
            ms_from_f64(start_ms),
            ms_from_f64(end_ms),
            flag(reduce_motion),
        ) else {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        };
        let f = evaluate_line_focus(
            now,
            LineTiming {
                start_ms: start,
                end_ms: end,
            },
            line_offset,
            rm,
        );
        *out = OscilluxLyricsLineFocus {
            focus: f.focus,
            opacity: f.opacity,
            dim: f.dim,
            scale: f.scale,
            glow: f.glow,
            blur: f.blur,
            line_progress: f.line_progress,
        };
        OSCILLUX_OK
    })
}

/// Evaluates the calm reactive stage backdrop parameters for `stage_rgb` at `now_ms`.
///
/// # Safety
/// `out` must be null or valid and aligned for one [`OscilluxLyricsStageBackdrop`] write.
#[allow(clippy::too_many_arguments)]
#[no_mangle]
pub unsafe extern "C" fn oscillux_lyrics_stage_backdrop(
    stage_r: f64,
    stage_g: f64,
    stage_b: f64,
    now_ms: f64,
    aspect: f64,
    amplitude: f64,
    bass: f64,
    beat_phase: f64,
    is_playing: u32,
    reduce_motion: u32,
    out: *mut OscilluxLyricsStageBackdrop,
) -> i32 {
    guard(|| {
        let Some(out) = out.as_mut() else {
            return OSCILLUX_ERR_NULL;
        };
        let (Ok(now), Ok(playing), Ok(rm)) =
            (ms_from_f64(now_ms), flag(is_playing), flag(reduce_motion))
        else {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        };
        let audio = StageAudioState {
            amplitude,
            bass,
            beat_phase,
            is_playing: playing,
        };
        match evaluate_backdrop([stage_r, stage_g, stage_b], now, aspect, &audio, rm) {
            Ok(b) => {
                *out = OscilluxLyricsStageBackdrop {
                    base_rgb: b.base_rgb,
                    primary_glow_rgb: b.primary_glow_rgb,
                    primary_center: b.primary_center,
                    primary_radius: b.primary_radius,
                    primary_strength: b.primary_strength,
                    secondary_glow_rgb: b.secondary_glow_rgb,
                    secondary_center: b.secondary_center,
                    secondary_radius: b.secondary_radius,
                    secondary_strength: b.secondary_strength,
                    vignette_strength: b.vignette_strength,
                    reactive_pulse: b.reactive_pulse,
                    aspect: b.aspect,
                };
                OSCILLUX_OK
            }
            Err(_) => OSCILLUX_ERR_INVALID_ARGUMENT,
        }
    })
}
