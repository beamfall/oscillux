// SPDX-License-Identifier: AGPL-3.0-only
//! Synced-Lyrics / Karaoke Stage Timing Core: shared LRC/ELRC word-sweep progress,
//! active-line focus/glow/dim curves, and calm reactive backdrop modulation.
//!
//! Aligns LRC and ELRC lyric presentation across every surface with the CD+G stage aesthetic in
//! [`crate::cdg::present`] (300 ms stage color easing, mutually prime slow glow drift periods,
//! velvet ambient floor, vignette, and WCAG AA contrast safety), using deterministic `f64` + `libm`
//! arithmetic with zero per-frame allocations, locks, or I/O.

use alloc::vec::Vec;
use core::f64::consts::PI;
use libm::{cos, exp, floor, pow, sin};

/// Media time in milliseconds for stage color easing (matches [`crate::cdg::present::EASE_MS`]).
pub const STAGE_EASE_MS: i64 = 300;
/// Base brightness relative to the stage color (matches [`crate::cdg::present::BASE_LEVEL`]).
pub const STAGE_BASE_LEVEL: f64 = 210.0 / 1024.0;
/// Drift periods of the two backdrop glows `[x_ms, y_ms]` (matches
/// [`crate::cdg::present::GLOW_PERIODS_MS`]).
pub const GLOW_PERIODS_MS: [[i64; 2]; 2] = [[23_000, 31_000], [27_000, 37_000]];
/// Primary backdrop glow blend strength at rest (`30_000 / 65_536`).
pub const PRIMARY_GLOW_STRENGTH: f64 = 30_000.0 / 65_536.0;
/// Secondary warm backdrop glow blend strength at rest (`26_000 / 65_536`).
pub const SECONDARY_GLOW_STRENGTH: f64 = 26_000.0 / 65_536.0;
/// Corner vignette darkening strength (`30_000 / 65_536`).
pub const VIGNETTE_STRENGTH: f64 = 30_000.0 / 65_536.0;
/// Primary glow radius as a fraction of the longer viewport edge.
pub const PRIMARY_GLOW_RADIUS: f64 = 0.75;
/// Secondary glow radius as a fraction of the longer viewport edge.
pub const SECONDARY_GLOW_RADIUS: f64 = 0.65;
/// Maximum calm reactive glow strength delta added at full amplitude.
pub const MAX_REACTIVE_GLOW_DELTA: f64 = 0.08;
/// Maximum calm reactive glow radius delta added at full amplitude.
pub const MAX_REACTIVE_RADIUS_DELTA: f64 = 0.04;
/// WCAG AA body-text contrast target (`4.5:1`).
pub const WCAG_AA_CONTRAST: f64 = 4.5;
/// Maximum linear relative luminance allowed anywhere on the backdrop so white text (`1.0`)
/// maintains at least `4.5:1` contrast with safety margin (`1.05 / 4.5 - 0.05 - 0.005`).
pub const MAX_BACKDROP_LUMA_FOR_WHITE: f64 = 1.05 / WCAG_AA_CONTRAST - 0.05 - 0.005;
/// Pre-roll focus ramp duration in milliseconds before a line's start timestamp.
pub const LINE_ANTICIPATION_MS: i64 = 220;
/// Release fade duration in milliseconds after a line's end timestamp.
pub const LINE_RELEASE_MS: i64 = 320;
/// Minimum gap in milliseconds treated as an instrumental interlude.
pub const INTERLUDE_MIN_GAP_MS: i64 = 4_000;
/// Active line scale multiplier when motion is allowed.
pub const ACTIVE_LINE_SCALE: f64 = 1.06;
/// Active line calm glow intensity peak when motion is allowed.
pub const ACTIVE_LINE_GLOW: f64 = 0.35;

/// Errors returned when lyrics stage inputs are invalid.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LyricsStageError {
    /// A floating-point parameter was non-finite or outside its allowed domain.
    InvalidParameter,
    /// A line or word timing interval was malformed (`span_start > span_end`, etc.).
    InvalidTiming,
}

/// Timing span of a single word or syllable in an ELRC track (media milliseconds).
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct WordTiming {
    /// Word start timestamp in media milliseconds.
    pub start_ms: i64,
    /// Word end timestamp in media milliseconds.
    pub end_ms: i64,
}

/// Timing span of a single lyric line in an LRC or ELRC track (media milliseconds).
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct LineTiming {
    /// Line start timestamp in media milliseconds.
    pub start_ms: i64,
    /// Line end timestamp in media milliseconds.
    pub end_ms: i64,
}

/// Configuration for word-sweep progress evaluation.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct WordSweepConfig {
    /// Smooth sweep edge softness in `[0, 0.5]`; controls highlight envelope attack/release.
    pub edge_softness: f64,
    /// Reduce-motion accessibility flag: disables word glow and uses crisp highlight steps.
    pub reduce_motion: bool,
}

impl Default for WordSweepConfig {
    fn default() -> Self {
        Self {
            edge_softness: 0.12,
            reduce_motion: false,
        }
    }
}

impl WordSweepConfig {
    /// Validates configuration parameters.
    pub fn validate(&self) -> Result<(), LyricsStageError> {
        if !self.edge_softness.is_finite() || self.edge_softness < 0.0 || self.edge_softness > 0.5 {
            return Err(LyricsStageError::InvalidParameter);
        }
        Ok(())
    }
}

/// Evaluated sweep state for one word or syllable.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct WordSweepState {
    /// Sweep progress across the word in `[0, 1]` (`0` unsung, `1` fully sung).
    pub progress: f64,
    /// Transient active emphasis in `[0, 1]`, peaking during active sweep.
    pub highlight: f64,
    /// Calm word-level glow in `[0, 1]`; `0` under `reduce_motion`.
    pub glow: f64,
    /// `true` while `now_ms` falls within `[start_ms, end_ms)`.
    pub is_active: bool,
    /// `true` once `now_ms >= end_ms` (or `>= start_ms` for zero-length spans).
    pub is_sung: bool,
}

fn smoothstep(x: f64) -> f64 {
    let s = x.clamp(0.0, 1.0);
    s * s * (3.0 - 2.0 * s)
}

fn mix(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}

/// Evaluates word-sweep progress for an ELRC word at `now_ms`.
pub fn evaluate_word_sweep(
    now_ms: i64,
    word: WordTiming,
    config: &WordSweepConfig,
) -> Result<WordSweepState, LyricsStageError> {
    config.validate()?;
    if word.end_ms <= word.start_ms {
        let sung = now_ms >= word.start_ms;
        return Ok(WordSweepState {
            progress: if sung { 1.0 } else { 0.0 },
            highlight: 0.0,
            glow: 0.0,
            is_active: false,
            is_sung: sung,
        });
    }
    if now_ms < word.start_ms {
        return Ok(WordSweepState::default());
    }
    if now_ms >= word.end_ms {
        return Ok(WordSweepState {
            progress: 1.0,
            highlight: 0.0,
            glow: 0.0,
            is_active: false,
            is_sung: true,
        });
    }

    let linear = (now_ms - word.start_ms) as f64 / (word.end_ms - word.start_ms) as f64;
    let linear = linear.clamp(0.0, 1.0);
    if config.reduce_motion {
        return Ok(WordSweepState {
            progress: linear,
            highlight: 1.0,
            glow: 0.0,
            is_active: true,
            is_sung: false,
        });
    }

    // Blend linear vocal tracking (85%) with subtle smoothstep (15%) for fluid syllable sweep
    // without drifting behind fast vocal phrasing.
    let progress = mix(linear, smoothstep(linear), 0.15).clamp(0.0, 1.0);
    let edge = config.edge_softness.max(0.04);
    let ramp_in = smoothstep((linear / edge).clamp(0.0, 1.0));
    let ramp_out = smoothstep(((1.0 - linear) / edge).clamp(0.0, 1.0));
    let envelope = (ramp_in * ramp_out).clamp(0.0, 1.0);
    let arch = sin(PI * linear).clamp(0.0, 1.0);
    let highlight = (0.35 * envelope + 0.65 * arch).clamp(0.0, 1.0);
    let glow = (0.45 * envelope * arch).clamp(0.0, 1.0);

    Ok(WordSweepState {
        progress,
        highlight,
        glow,
        is_active: true,
        is_sung: false,
    })
}

/// Evaluates word-sweep progress for a plain LRC line without ELRC word tags by projecting
/// fractional character/word span `[span_start, span_end]` in `[0, 1]` onto `[line.start_ms,
/// line.end_ms]`.
pub fn evaluate_line_word_sweep(
    now_ms: i64,
    line: LineTiming,
    span_start: f64,
    span_end: f64,
    config: &WordSweepConfig,
) -> Result<WordSweepState, LyricsStageError> {
    if !span_start.is_finite()
        || !span_end.is_finite()
        || span_start < 0.0
        || span_end > 1.0
        || span_start > span_end
    {
        return Err(LyricsStageError::InvalidTiming);
    }
    let dur = (line.end_ms - line.start_ms).max(0) as f64;
    let start_ms = line.start_ms + libm::round(dur * span_start) as i64;
    let end_ms = line.start_ms + libm::round(dur * span_end) as i64;
    evaluate_word_sweep(now_ms, WordTiming { start_ms, end_ms }, config)
}

/// Evaluates all `words` into `out` without allocation, returning the number of words written.
pub fn evaluate_line_words(
    now_ms: i64,
    words: &[WordTiming],
    config: &WordSweepConfig,
    out: &mut [WordSweepState],
) -> Result<usize, LyricsStageError> {
    config.validate()?;
    let n = words.len().min(out.len());
    for i in 0..n {
        out[i] = evaluate_word_sweep(now_ms, words[i], config)?;
    }
    Ok(n)
}

/// Finds the active word index containing `now_ms`, if any.
pub fn find_active_word(now_ms: i64, words: &[WordTiming]) -> Option<usize> {
    if words.is_empty() {
        return None;
    }
    for (i, w) in words.iter().enumerate() {
        if now_ms >= w.start_ms && now_ms < w.end_ms {
            return Some(i);
        }
    }
    None
}

/// Evaluated focus, glow, and dim state for a lyric line.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct LineFocusState {
    /// Active line focus in `[0, 1]` (`1` while active, ramping smoothly on entry and exit).
    pub focus: f64,
    /// Text opacity multiplier in `[0.18, 1.0]`.
    pub opacity: f64,
    /// Complementary dim factor (`1 - opacity`) in `[0, 0.82]`.
    pub dim: f64,
    /// Line scale factor (`1.0` inactive up to [`ACTIVE_LINE_SCALE`]; `1.0` under `reduce_motion`).
    pub scale: f64,
    /// Active line glow intensity in `[0, ACTIVE_LINE_GLOW]`; `0` under `reduce_motion`.
    pub glow: f64,
    /// Normalized depth-of-field blur `[0, 1]` for distant lines; `0` under `reduce_motion`.
    pub blur: f64,
    /// Linear progress within `[line.start_ms, line.end_ms]` clamped to `[0, 1]`.
    pub line_progress: f64,
}

/// Binary-search lookup result across a sorted slice of lyric lines.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct LineLookup {
    /// Index of the currently active line, if `now_ms` falls within a line.
    pub active_index: Option<usize>,
    /// Index of the next upcoming line, if any.
    pub next_index: Option<usize>,
    /// `true` when `now_ms` falls in an instrumental break of at least [`INTERLUDE_MIN_GAP_MS`].
    pub in_interlude: bool,
    /// Normalized progress `[0, 1]` across the current interlude (`0` outside interlude).
    pub interlude_progress: f64,
    /// Remaining milliseconds until the next line starts during an interlude (`0` outside).
    pub interlude_remaining_ms: i64,
}

/// Evaluates whether `now_ms` sits in an instrumental interlude between `prev_end_ms` and
/// `next_start_ms`, returning `(in_interlude, progress, remaining_ms)`.
pub fn evaluate_interlude(now_ms: i64, prev_end_ms: i64, next_start_ms: i64) -> (bool, f64, i64) {
    let gap = next_start_ms.saturating_sub(prev_end_ms);
    if gap < INTERLUDE_MIN_GAP_MS || now_ms < prev_end_ms || now_ms >= next_start_ms {
        return (false, 0.0, 0);
    }
    let progress = ((now_ms.saturating_sub(prev_end_ms)) as f64 / gap as f64).clamp(0.0, 1.0);
    (true, progress, next_start_ms.saturating_sub(now_ms))
}

/// Playback index for a start-ordered slice. Borrowing the lines prevents
/// edits from invalidating the cached ends. Build once outside the render loop.
pub struct LineIndex<'a> {
    lines: &'a [LineTiming],
    latest_ends: Vec<i64>,
}

impl<'a> LineIndex<'a> {
    /// Cache the last time covered by each prefix, including nested lines.
    pub fn new(lines: &'a [LineTiming]) -> Self {
        let mut latest = i64::MIN;
        let latest_ends = (0..lines.len())
            .map(|i| {
                latest = latest.max(line_end(lines, i));
                latest
            })
            .collect();
        Self { lines, latest_ends }
    }

    /// Same result as [`find_active_line`], with logarithmic gap lookup.
    pub fn find_active_line(&self, now_ms: i64) -> LineLookup {
        lookup_line(now_ms, self.lines, &self.latest_ends)
    }
}

fn line_end(lines: &[LineTiming], i: usize) -> i64 {
    let line = lines[i];
    if line.end_ms > line.start_ms {
        line.end_ms
    } else {
        lines.get(i + 1).map_or(i64::MAX, |next| next.start_ms)
    }
}

/// Finds the active and next lyric lines and interlude state at `now_ms`.
///
/// Expects `lines` ordered by `start_ms`. `O(log N)` while the latest started line is active;
/// otherwise, as in a gap, it walks the earlier lines, `O(N)`, so an overlapping longer line is
/// still found.
pub fn find_active_line(now_ms: i64, lines: &[LineTiming]) -> LineLookup {
    lookup_line(now_ms, lines, &[])
}

fn lookup_line(now_ms: i64, lines: &[LineTiming], latest_ends: &[i64]) -> LineLookup {
    if lines.is_empty() {
        return LineLookup::default();
    }
    // Binary search for the last line with start_ms <= now_ms.
    let idx = lines.partition_point(|l| l.start_ms <= now_ms);
    if idx == 0 {
        let first = lines[0];
        let (in_interlude, interlude_progress, interlude_remaining_ms) = if now_ms < 0 {
            (false, 0.0, 0)
        } else {
            evaluate_interlude(now_ms, 0, first.start_ms)
        };
        return LineLookup {
            active_index: None,
            next_index: Some(0),
            in_interlude,
            interlude_progress,
            interlude_remaining_ms,
        };
    }

    let next_index = if idx < lines.len() { Some(idx) } else { None };
    // Scan backwards from idx - 1 so an overlapping shorter/nested cue ending earlier
    // does not hide an enclosing active line.
    let mut latest_end = latest_ends.get(idx - 1).copied().unwrap_or(i64::MIN);
    let in_gap = !latest_ends.is_empty() && latest_end <= now_ms;
    let candidates = if in_gap { 0 } else { idx };
    for c in (0..candidates).rev() {
        let effective_end = line_end(lines, c);
        if effective_end > latest_end {
            latest_end = effective_end;
        }
        if now_ms < effective_end {
            return LineLookup {
                active_index: Some(c),
                next_index,
                in_interlude: false,
                interlude_progress: 0.0,
                interlude_remaining_ms: 0,
            };
        }
    }

    if let Some(n) = next_index {
        let (in_interlude, interlude_progress, interlude_remaining_ms) =
            evaluate_interlude(now_ms, latest_end, lines[n].start_ms);
        return LineLookup {
            active_index: None,
            next_index: Some(n),
            in_interlude,
            interlude_progress,
            interlude_remaining_ms,
        };
    }

    LineLookup {
        active_index: None,
        next_index: None,
        in_interlude: false,
        interlude_progress: 0.0,
        interlude_remaining_ms: 0,
    }
}

/// Evaluates focus, opacity, dim, scale, glow, and depth blur for a line at `line_offset`
/// (`0` active, negative past, positive upcoming) and media time `now_ms`.
pub fn evaluate_line_focus(
    now_ms: i64,
    line: LineTiming,
    line_offset: i32,
    reduce_motion: bool,
) -> LineFocusState {
    let line_progress = if line.end_ms > line.start_ms {
        (now_ms.saturating_sub(line.start_ms) as f64
            / line.end_ms.saturating_sub(line.start_ms) as f64)
            .clamp(0.0, 1.0)
    } else if now_ms >= line.start_ms {
        1.0
    } else {
        0.0
    };

    let temporal_focus = if now_ms >= line.start_ms && now_ms < line.end_ms {
        1.0
    } else if now_ms < line.start_ms {
        let dist = line.start_ms.saturating_sub(now_ms);
        if dist >= LINE_ANTICIPATION_MS {
            0.0
        } else {
            smoothstep(1.0 - dist as f64 / LINE_ANTICIPATION_MS as f64)
        }
    } else {
        let dist = now_ms.saturating_sub(line.end_ms);
        if dist >= LINE_RELEASE_MS {
            0.0
        } else {
            smoothstep(1.0 - dist as f64 / LINE_RELEASE_MS as f64)
        }
    };

    let focus = if line_offset == 0 {
        temporal_focus.max(if now_ms >= line.start_ms && now_ms <= line.end_ms {
            1.0
        } else {
            0.0
        })
    } else {
        let in_active_window = now_ms >= line.start_ms && now_ms < line.end_ms;
        let dist_weight = match line_offset.unsigned_abs() {
            1 if !in_active_window => 1.0,
            1 => 0.25,
            _ => 0.0,
        };
        temporal_focus * dist_weight
    };

    let base_opacity = match line_offset {
        0 => 1.0,
        1 => 0.62,
        -1 => 0.48,
        2 => 0.36,
        -2 => 0.28,
        _ => 0.18,
    };
    let opacity = mix(base_opacity, 1.0, focus).clamp(0.18, 1.0);
    let dim = (1.0 - opacity).clamp(0.0, 1.0);

    let (scale, glow, blur) = if reduce_motion {
        (1.0, 0.0, 0.0)
    } else {
        let scale = mix(1.0, ACTIVE_LINE_SCALE, focus);
        let glow = ACTIVE_LINE_GLOW * focus;
        let abs_off = line_offset.unsigned_abs();
        let raw_blur = match abs_off {
            0 | 1 => 0.0,
            2 => 0.25,
            3 => 0.55,
            _ => 0.85,
        };
        let blur = raw_blur * (1.0 - focus);
        (scale, glow, blur)
    };

    LineFocusState {
        focus,
        opacity,
        dim,
        scale,
        glow,
        blur,
        line_progress,
    }
}

/// Audio inputs driving calm reactive backdrop modulation.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct StageAudioState {
    /// Overall modulation depth in `[0, 1]`; `0` produces the static CD+G stage feel.
    pub amplitude: f64,
    /// Low-frequency energy in `[0, 1]`.
    pub bass: f64,
    /// Beat phase in `[0, 1)`.
    pub beat_phase: f64,
    /// `true` while audio playback is active.
    pub is_playing: bool,
}

impl StageAudioState {
    /// Sanitizes inputs into valid bounded values, returning `0` modulation when paused.
    fn sanitized(self) -> Self {
        let clean = |v: f64| {
            if v.is_finite() {
                v.clamp(0.0, 1.0)
            } else {
                0.0
            }
        };
        Self {
            amplitude: if self.is_playing {
                clean(self.amplitude)
            } else {
                0.0
            },
            bass: if self.is_playing {
                clean(self.bass)
            } else {
                0.0
            },
            beat_phase: if self.beat_phase.is_finite() {
                self.beat_phase - floor(self.beat_phase)
            } else {
                0.0
            },
            is_playing: self.is_playing,
        }
    }
}

/// Converts a single sRGB channel `[0, 1]` to linear light per WCAG 2.1.
pub fn srgb_to_linear(c: f64) -> f64 {
    let c = c.clamp(0.0, 1.0);
    if c <= 0.04045 {
        c / 12.92
    } else {
        pow((c + 0.055) / 1.055, 2.4)
    }
}

/// Converts a linear light channel `[0, 1]` to sRGB.
pub fn linear_to_srgb(c: f64) -> f64 {
    let c = c.clamp(0.0, 1.0);
    if c <= 0.0031308 {
        c * 12.92
    } else {
        1.055 * pow(c, 1.0 / 2.4) - 0.055
    }
}

/// WCAG 2.1 relative luminance of an sRGB color `[r, g, b]` in `[0, 1]^3`.
pub fn relative_luminance_srgb(rgb: [f64; 3]) -> f64 {
    0.2126 * srgb_to_linear(rgb[0])
        + 0.7152 * srgb_to_linear(rgb[1])
        + 0.0722 * srgb_to_linear(rgb[2])
}

/// WCAG contrast ratio between two relative luminances in `[1, 21]`.
pub fn contrast_ratio(luma_a: f64, luma_b: f64) -> f64 {
    let hi = luma_a.max(luma_b).clamp(0.0, 1.0);
    let lo = luma_a.min(luma_b).clamp(0.0, 1.0);
    (hi + 0.05) / (lo + 0.05)
}

/// Smooth triangle drift in `[0, 1]` matching [`crate::cdg::present`] `drift`.
pub fn drift(millis: i64, period: i64) -> f64 {
    if period <= 0 {
        return 0.5;
    }
    let t = millis.rem_euclid(period) as f64 / period as f64;
    let tri = (2.0 * t - 1.0).abs();
    tri * tri * (3.0 - 2.0 * tri)
}

/// Computes the CD+G-aligned backdrop palette `(base, primary_glow, secondary_glow)` in sRGB
/// `[0, 1]^3` for a stage color.
pub fn backdrop_palette(stage_rgb: [f64; 3]) -> ([f64; 3], [f64; 3], [f64; 3]) {
    let s = [
        stage_rgb[0].clamp(0.0, 1.0),
        stage_rgb[1].clamp(0.0, 1.0),
        stage_rgb[2].clamp(0.0, 1.0),
    ];
    let max_c = s[0].max(s[1]).max(s[2]);
    let darkness = 1.0 - max_c;
    let floor = [5.0 / 255.0, 6.0 / 255.0, 9.0 / 255.0];
    let cool_ambient = [10.0 / 255.0, 16.0 / 255.0, 34.0 / 255.0];
    let warm_ambient = [22.0 / 255.0, 10.0 / 255.0, 28.0 / 255.0];

    let lighten = |v: f64, k: f64| v + (1.0 - v) * (k / 1024.0);
    let mut base = [0.0; 3];
    let mut primary = [0.0; 3];
    let mut secondary = [0.0; 3];
    for c in 0..3 {
        base[c] = (s[c] * STAGE_BASE_LEVEL + floor[c]).clamp(0.0, 1.0);
        primary[c] = (lighten(s[c], 140.0) + cool_ambient[c] * darkness).clamp(0.0, 1.0);
        let shifted = 0.5 * (s[c] + s[(c + 2) % 3]);
        secondary[c] = (lighten(shifted, 70.0) + warm_ambient[c] * darkness).clamp(0.0, 1.0);
    }
    (base, primary, secondary)
}

/// Evaluated stage backdrop parameters matching the CD+G stage feel.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct StageBackdropState {
    /// Base backdrop sRGB color.
    pub base_rgb: [f64; 3],
    /// Primary glow sRGB color.
    pub primary_glow_rgb: [f64; 3],
    /// Primary glow normalized center `(x, y)` in `[0, 1]^2`.
    pub primary_center: [f64; 2],
    /// Primary glow radius as a fraction of the longer viewport edge.
    pub primary_radius: f64,
    /// Primary glow blend strength in `[0, 1]`.
    pub primary_strength: f64,
    /// Secondary hue-shifted warm glow sRGB color.
    pub secondary_glow_rgb: [f64; 3],
    /// Secondary glow normalized center `(x, y)` in `[0, 1]^2`.
    pub secondary_center: [f64; 2],
    /// Secondary glow radius as a fraction of the longer viewport edge.
    pub secondary_radius: f64,
    /// Secondary glow blend strength in `[0, 1]`.
    pub secondary_strength: f64,
    /// Corner vignette darkening strength in `[0, 1]`.
    pub vignette_strength: f64,
    /// Calm reactive modulation envelope in `[0, 1]`.
    pub reactive_pulse: f64,
    /// Viewport aspect ratio (`width / height`) used for circular glow distance.
    pub aspect: f64,
}

impl StageBackdropState {
    /// Samples the backdrop sRGB color `[r, g, b]` at normalized viewport coordinates `(u, v)` in
    /// `[0, 1]^2` (top-left origin), matching [`crate::cdg::present`] `Backdrop::sample`.
    pub fn sample_rgb(&self, u: f64, v: f64) -> [f64; 3] {
        let u = u.clamp(0.0, 1.0);
        let v = v.clamp(0.0, 1.0);
        let aspect = self.aspect.max(1e-4);
        let (sx, sy) = if aspect >= 1.0 {
            (aspect, 1.0)
        } else {
            (1.0, 1.0 / aspect)
        };
        let long = sx.max(sy);

        let mut c = self.base_rgb;
        for (color, center, radius, strength) in [
            (
                self.primary_glow_rgb,
                self.primary_center,
                self.primary_radius,
                self.primary_strength,
            ),
            (
                self.secondary_glow_rgb,
                self.secondary_center,
                self.secondary_radius,
                self.secondary_strength,
            ),
        ] {
            let r = (long * radius).max(1e-4);
            let dx = (u - center[0]) * sx;
            let dy = (v - center[1]) * sy;
            let d2 = (dx * dx + dy * dy) / (r * r);
            let q = (1.0 - d2.min(1.0)).max(0.0);
            let a = q * q * strength;
            for ch in 0..3 {
                c[ch] += (color[ch] - c[ch]) * a;
            }
        }

        let du = u - 0.5;
        let dv = v - 0.5;
        let vig = 1.0 - self.vignette_strength * ((du * du + dv * dv) / 0.5).clamp(0.0, 1.0);
        [
            (c[0] * vig).clamp(0.0, 1.0),
            (c[1] * vig).clamp(0.0, 1.0),
            (c[2] * vig).clamp(0.0, 1.0),
        ]
    }
}

fn clamp_backdrop_for_contrast(
    base: &mut [f64; 3],
    primary: &mut [f64; 3],
    secondary: &mut [f64; 3],
    primary_strength: f64,
    secondary_strength: f64,
) {
    // Peak channel values happen over the 4 glow combinations with vignette = 1.
    let mut peak = [0.0_f64; 3];
    for mask in 0..4u32 {
        let a0 = if mask & 1 != 0 { primary_strength } else { 0.0 };
        let a1 = if mask & 2 != 0 {
            secondary_strength
        } else {
            0.0
        };
        for ch in 0..3 {
            let mut v = base[ch];
            v += (primary[ch] - v) * a0;
            v += (secondary[ch] - v) * a1;
            peak[ch] = peak[ch].max(v);
        }
    }
    let peak_luma = relative_luminance_srgb(peak);
    if peak_luma > MAX_BACKDROP_LUMA_FOR_WHITE {
        let scale = (MAX_BACKDROP_LUMA_FOR_WHITE / peak_luma).clamp(0.0, 1.0);
        for rgb in [base, primary, secondary] {
            for ch in rgb.iter_mut() {
                *ch = linear_to_srgb(srgb_to_linear(*ch) * scale);
            }
        }
    }
}

/// Evaluates the calm reactive stage backdrop for `stage_rgb` at `now_ms`.
pub fn evaluate_backdrop(
    stage_rgb: [f64; 3],
    now_ms: i64,
    aspect: f64,
    audio: &StageAudioState,
    reduce_motion: bool,
) -> Result<StageBackdropState, LyricsStageError> {
    if !stage_rgb.iter().all(|c| c.is_finite()) || !aspect.is_finite() || aspect <= 0.0 {
        return Err(LyricsStageError::InvalidParameter);
    }

    let audio = audio.sanitized();
    let (mut base_rgb, mut primary_glow_rgb, mut secondary_glow_rgb) = backdrop_palette(stage_rgb);

    let (primary_center, secondary_center, reactive_pulse) = if reduce_motion {
        ([0.26, 0.30], [0.75, 0.71], 0.0)
    } else {
        let p0 = GLOW_PERIODS_MS[0];
        let p1 = GLOW_PERIODS_MS[1];
        let c0 = [
            mix(0.18, 0.34, drift(now_ms, p0[0])),
            mix(
                0.20,
                0.40,
                drift(now_ms.rem_euclid(p0[1]) + p0[0] / 3, p0[1]),
            ),
        ];
        let c1 = [
            mix(0.66, 0.84, drift(now_ms, p1[0])),
            mix(
                0.60,
                0.82,
                drift(now_ms.rem_euclid(p1[1]) + p1[0] / 3, p1[1]),
            ),
        ];
        let beat_wave = 0.5 + 0.5 * cos(2.0 * PI * audio.beat_phase);
        let energy = 0.55 * audio.amplitude + 0.45 * audio.bass;
        let pulse = (audio.amplitude * (0.45 * energy + 0.55 * energy * beat_wave)).clamp(0.0, 1.0);
        (c0, c1, pulse)
    };

    let primary_strength =
        (PRIMARY_GLOW_STRENGTH + MAX_REACTIVE_GLOW_DELTA * reactive_pulse).clamp(0.0, 1.0);
    let secondary_strength =
        (SECONDARY_GLOW_STRENGTH + 0.8 * MAX_REACTIVE_GLOW_DELTA * reactive_pulse).clamp(0.0, 1.0);
    let primary_radius = PRIMARY_GLOW_RADIUS + MAX_REACTIVE_RADIUS_DELTA * reactive_pulse;
    let secondary_radius = SECONDARY_GLOW_RADIUS + 0.8 * MAX_REACTIVE_RADIUS_DELTA * reactive_pulse;

    clamp_backdrop_for_contrast(
        &mut base_rgb,
        &mut primary_glow_rgb,
        &mut secondary_glow_rgb,
        primary_strength,
        secondary_strength,
    );

    Ok(StageBackdropState {
        base_rgb,
        primary_glow_rgb,
        primary_center,
        primary_radius,
        primary_strength,
        secondary_glow_rgb,
        secondary_center,
        secondary_radius,
        secondary_strength,
        vignette_strength: VIGNETTE_STRENGTH,
        reactive_pulse,
        aspect,
    })
}

/// Real-time-safe controller smoothing stage color transitions (`STAGE_EASE_MS`) and reactive
/// audio energy across frames without allocation.
#[derive(Clone, Copy, Debug)]
pub struct LyricsStageController {
    last_ms: Option<i64>,
    from_rgb: [f64; 3],
    to_rgb: [f64; 3],
    current_rgb: [f64; 3],
    ease_start_ms: i64,
    smoothed_energy: f64,
}

impl Default for LyricsStageController {
    fn default() -> Self {
        Self::new([0.08, 0.10, 0.18])
    }
}

impl LyricsStageController {
    /// Creates a controller initialized at `initial_stage_rgb`.
    pub fn new(initial_stage_rgb: [f64; 3]) -> Self {
        let clamped = [
            initial_stage_rgb[0].clamp(0.0, 1.0),
            initial_stage_rgb[1].clamp(0.0, 1.0),
            initial_stage_rgb[2].clamp(0.0, 1.0),
        ];
        Self {
            last_ms: None,
            from_rgb: clamped,
            to_rgb: clamped,
            current_rgb: clamped,
            ease_start_ms: 0,
            smoothed_energy: 0.0,
        }
    }

    /// Resets smoothed state back to `stage_rgb`.
    pub fn reset(&mut self, stage_rgb: [f64; 3]) {
        *self = Self::new(stage_rgb);
    }

    /// Advances stage color easing (snapping on backward seek or first frame, matching CD+G)
    /// and smooths reactive audio energy, returning the evaluated [`StageBackdropState`].
    pub fn step(
        &mut self,
        target_stage_rgb: [f64; 3],
        now_ms: i64,
        aspect: f64,
        audio: &StageAudioState,
        reduce_motion: bool,
    ) -> Result<StageBackdropState, LyricsStageError> {
        if !target_stage_rgb.iter().all(|c| c.is_finite()) || !aspect.is_finite() || aspect <= 0.0 {
            return Err(LyricsStageError::InvalidParameter);
        }
        let target = [
            target_stage_rgb[0].clamp(0.0, 1.0),
            target_stage_rgb[1].clamp(0.0, 1.0),
            target_stage_rgb[2].clamp(0.0, 1.0),
        ];
        let snap = self.last_ms.is_none_or(|prev| now_ms < prev) || reduce_motion;
        let dt_ms = self
            .last_ms
            .map(|prev| (now_ms - prev).clamp(0, 1000))
            .unwrap_or(0);
        self.last_ms = Some(now_ms);

        if snap {
            self.from_rgb = target;
            self.to_rgb = target;
            self.current_rgb = target;
            self.ease_start_ms = now_ms;
        } else {
            let changed = (target[0] - self.to_rgb[0]).abs() > 1e-6
                || (target[1] - self.to_rgb[1]).abs() > 1e-6
                || (target[2] - self.to_rgb[2]).abs() > 1e-6;
            if changed {
                self.from_rgb = self.current_rgb;
                self.to_rgb = target;
                self.ease_start_ms = now_ms;
            }
            let elapsed = (now_ms - self.ease_start_ms).clamp(0, STAGE_EASE_MS);
            let t = smoothstep(elapsed as f64 / STAGE_EASE_MS as f64);
            for ch in 0..3 {
                self.current_rgb[ch] = mix(self.from_rgb[ch], self.to_rgb[ch], t);
            }
        }

        let clean_audio = audio.sanitized();
        let target_energy = if reduce_motion || !clean_audio.is_playing {
            0.0
        } else {
            clean_audio.amplitude
        };
        let target_bass = if reduce_motion || !clean_audio.is_playing {
            0.0
        } else {
            clean_audio.bass
        };
        if snap {
            self.smoothed_energy = target_energy;
        } else if dt_ms > 0 {
            let dt_s = dt_ms as f64 / 1000.0;
            let tau = if target_energy > self.smoothed_energy {
                0.18
            } else {
                0.45
            };
            let alpha = 1.0 - exp(-dt_s / tau);
            self.smoothed_energy += (target_energy - self.smoothed_energy) * alpha;
        }
        let smoothed_bass = if clean_audio.amplitude > 1e-6 {
            (target_bass * (self.smoothed_energy / clean_audio.amplitude)).clamp(0.0, 1.0)
        } else {
            target_bass.min(self.smoothed_energy)
        };

        let smoothed_audio = StageAudioState {
            amplitude: self.smoothed_energy,
            bass: smoothed_bass,
            ..clean_audio
        };
        evaluate_backdrop(
            self.current_rgb,
            now_ms,
            aspect,
            &smoothed_audio,
            reduce_motion,
        )
    }

    /// Returns the current eased stage sRGB color.
    pub fn current_stage_rgb(&self) -> [f64; 3] {
        self.current_rgb
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn elrc_word_sweep_tracks_boundaries_and_monotonic_progress() {
        let cfg = WordSweepConfig::default();
        let word = WordTiming {
            start_ms: 1000,
            end_ms: 2000,
        };
        let before = evaluate_word_sweep(999, word, &cfg).unwrap();
        assert_eq!(before.progress, 0.0);
        assert!(!before.is_active);
        assert!(!before.is_sung);

        let mut prev = -1.0;
        for t in (1000..2000).step_by(50) {
            let st = evaluate_word_sweep(t, word, &cfg).unwrap();
            assert!(st.is_active);
            assert!(!st.is_sung);
            assert!(st.progress >= prev);
            prev = st.progress;
        }
        let mid = evaluate_word_sweep(1500, word, &cfg).unwrap();
        assert!((mid.progress - 0.5).abs() < 1e-12);
        assert!(mid.highlight > 0.9);
        assert!(mid.glow > 0.0);

        let after = evaluate_word_sweep(2000, word, &cfg).unwrap();
        assert_eq!(after.progress, 1.0);
        assert!(!after.is_active);
        assert!(after.is_sung);
        assert_eq!(after.glow, 0.0);
    }

    #[test]
    fn plain_lrc_line_word_sweep_projects_spans_cleanly() {
        let cfg = WordSweepConfig::default();
        let line = LineTiming {
            start_ms: 10_000,
            end_ms: 14_000,
        };
        let first_half = evaluate_line_word_sweep(11_000, line, 0.0, 0.5, &cfg).unwrap();
        let second_half = evaluate_line_word_sweep(11_000, line, 0.5, 1.0, &cfg).unwrap();
        assert!(first_half.is_active);
        assert!((first_half.progress - 0.5).abs() < 1e-12);
        assert_eq!(second_half.progress, 0.0);
        assert!(!second_half.is_active);
    }

    #[test]
    fn word_sweep_handles_zero_length_and_reduce_motion() {
        let rm = WordSweepConfig {
            reduce_motion: true,
            ..WordSweepConfig::default()
        };
        let instant = WordTiming {
            start_ms: 500,
            end_ms: 500,
        };
        assert!(!evaluate_word_sweep(499, instant, &rm).unwrap().is_sung);
        assert!(evaluate_word_sweep(500, instant, &rm).unwrap().is_sung);

        let span = WordTiming {
            start_ms: 1000,
            end_ms: 2000,
        };
        let st = evaluate_word_sweep(1500, span, &rm).unwrap();
        assert_eq!(st.progress, 0.5);
        assert_eq!(st.glow, 0.0);
        assert_eq!(st.highlight, 1.0);
    }

    #[test]
    fn batch_word_evaluation_writes_without_allocation() {
        let words = [
            WordTiming {
                start_ms: 0,
                end_ms: 500,
            },
            WordTiming {
                start_ms: 500,
                end_ms: 1000,
            },
            WordTiming {
                start_ms: 1000,
                end_ms: 1500,
            },
        ];
        let mut out = [WordSweepState::default(); 4];
        let written =
            evaluate_line_words(750, &words, &WordSweepConfig::default(), &mut out).unwrap();
        assert_eq!(written, 3);
        assert!(out[0].is_sung);
        assert!(out[1].is_active);
        assert!(!out[2].is_sung && !out[2].is_active);
        assert_eq!(find_active_word(750, &words), Some(1));
        assert_eq!(find_active_word(2000, &words), None);
    }

    #[test]
    fn indexed_lines_match_seeks_across_overlaps_gaps_and_implicit_ends() {
        let lines = [(10, 500), (20, 40), (6000, 0), (7000, 0)]
            .map(|(start_ms, end_ms)| LineTiming { start_ms, end_ms });
        for n in 0..=lines.len() {
            let lines = &lines[..n];
            let index = LineIndex::new(lines);
            for t in [40, 9, 10, 20, 500, 7001, 6000, 7000, 3000, i64::MAX, -1] {
                assert_eq!(index.find_active_line(t), find_active_line(t, lines));
            }
        }
    }

    #[test]
    fn line_lookup_handles_active_lines_and_instrumental_interludes() {
        let lines = [
            LineTiming {
                start_ms: 6_000,
                end_ms: 9_000,
            },
            LineTiming {
                start_ms: 15_000,
                end_ms: 18_000,
            },
            LineTiming {
                start_ms: 18_500,
                end_ms: 21_000,
            },
        ];
        let lead = find_active_line(3_000, &lines);
        assert_eq!(lead.active_index, None);
        assert_eq!(lead.next_index, Some(0));
        assert!(lead.in_interlude);
        assert!((lead.interlude_progress - 0.5).abs() < 1e-12);

        let first = find_active_line(7_500, &lines);
        assert_eq!(first.active_index, Some(0));
        assert!(!first.in_interlude);

        let mid_break = find_active_line(12_000, &lines);
        assert_eq!(mid_break.active_index, None);
        assert_eq!(mid_break.next_index, Some(1));
        assert!(mid_break.in_interlude);
        assert!((mid_break.interlude_progress - 0.5).abs() < 1e-12);
        assert_eq!(mid_break.interlude_remaining_ms, 3_000);

        let short_gap = find_active_line(18_200, &lines);
        assert!(!short_gap.in_interlude);
    }

    #[test]
    fn line_focus_curve_prioritizes_active_and_upcoming_and_respects_reduce_motion() {
        let line = LineTiming {
            start_ms: 2_000,
            end_ms: 4_000,
        };
        let active = evaluate_line_focus(3_000, line, 0, false);
        let next = evaluate_line_focus(3_000, line, 1, false);
        let prev = evaluate_line_focus(3_000, line, -1, false);
        let far = evaluate_line_focus(3_000, line, 4, false);

        assert_eq!(active.focus, 1.0);
        assert_eq!(active.opacity, 1.0);
        assert!(active.scale > 1.0);
        assert!(active.glow > 0.0);
        assert_eq!(active.blur, 0.0);

        assert!(next.opacity > prev.opacity);
        assert!(prev.opacity > far.opacity);
        assert!(far.blur > 0.0);

        let rm = evaluate_line_focus(3_000, line, 0, true);
        assert_eq!(rm.scale, 1.0);
        assert_eq!(rm.glow, 0.0);
        assert_eq!(rm.blur, 0.0);
    }

    #[test]
    fn calm_reactive_backdrop_guarantees_wcag_aa_contrast_and_shared_cdg_feel() {
        let loud = StageAudioState {
            amplitude: 1.0,
            bass: 1.0,
            beat_phase: 0.0,
            is_playing: true,
        };
        // Test across dark, saturated, and pure-white stage palettes.
        for stage in [[0.0, 0.0, 0.0], [0.1, 0.4, 0.9], [1.0, 1.0, 1.0]] {
            let state = evaluate_backdrop(stage, 12_345, 16.0 / 9.0, &loud, false).unwrap();
            for vy in 0..=4 {
                for vx in 0..=4 {
                    let px = state.sample_rgb(vx as f64 / 4.0, vy as f64 / 4.0);
                    let ratio = contrast_ratio(1.0, relative_luminance_srgb(px));
                    assert!(
                        ratio >= WCAG_AA_CONTRAST,
                        "stage={stage:?} px={px:?} contrast={ratio:.2} < 4.5"
                    );
                }
            }
        }

        // Reduce motion freezes glow drift and disables reactive modulation.
        let a = evaluate_backdrop([0.2, 0.3, 0.6], 1_000, 16.0 / 9.0, &loud, true).unwrap();
        let b = evaluate_backdrop([0.2, 0.3, 0.6], 20_000, 16.0 / 9.0, &loud, true).unwrap();
        assert_eq!(a, b);
        assert_eq!(a.reactive_pulse, 0.0);
    }

    #[test]
    fn stage_controller_eases_over_300ms_and_snaps_on_seek_back() {
        let mut ctrl = LyricsStageController::new([0.0, 0.0, 0.0]);
        let audio = StageAudioState::default();
        let _ = ctrl
            .step([0.0, 0.0, 0.0], 1000, 16.0 / 9.0, &audio, false)
            .unwrap();
        let _ = ctrl
            .step([0.6, 0.3, 0.9], 1150, 16.0 / 9.0, &audio, false)
            .unwrap();
        assert_eq!(ctrl.current_stage_rgb(), [0.0, 0.0, 0.0]);

        let _ = ctrl
            .step([0.6, 0.3, 0.9], 1300, 16.0 / 9.0, &audio, false)
            .unwrap();
        let mid = ctrl.current_stage_rgb();
        assert!(mid[0] > 0.0 && mid[0] < 0.6);

        let _ = ctrl
            .step([0.6, 0.3, 0.9], 1450, 16.0 / 9.0, &audio, false)
            .unwrap();
        assert_eq!(ctrl.current_stage_rgb(), [0.6, 0.3, 0.9]);

        // Backward seek snaps immediately like cdg::present::Presenter.
        let _ = ctrl
            .step([0.1, 0.2, 0.3], 500, 16.0 / 9.0, &audio, false)
            .unwrap();
        assert_eq!(ctrl.current_stage_rgb(), [0.1, 0.2, 0.3]);
    }

    #[test]
    fn line_focus_is_continuous_across_boundaries_and_nested_lines_stay_active() {
        let line = LineTiming {
            start_ms: 2_000,
            end_ms: 4_000,
        };
        let pre = evaluate_line_focus(1_999, line, 1, false);
        let at_start = evaluate_line_focus(2_000, line, 0, false);
        let at_end = evaluate_line_focus(4_000, line, -1, false);
        assert!(
            (pre.focus - at_start.focus).abs() < 0.02,
            "pre={} start={}",
            pre.focus,
            at_start.focus
        );
        assert!(
            (at_start.focus - at_end.focus).abs() < 0.02,
            "start={} end={}",
            at_start.focus,
            at_end.focus
        );

        let nested = [
            LineTiming {
                start_ms: 1_000,
                end_ms: 8_000,
            },
            LineTiming {
                start_ms: 3_000,
                end_ms: 5_000,
            },
            LineTiming {
                start_ms: 15_000,
                end_ms: 17_000,
            },
        ];
        let during_outer = find_active_line(6_000, &nested);
        assert_eq!(during_outer.active_index, Some(0));
        assert!(!during_outer.in_interlude);

        let negative_time = find_active_line(-500, &nested);
        assert!(!negative_time.in_interlude);
    }
}
