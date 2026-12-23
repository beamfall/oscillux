// SPDX-License-Identifier: AGPL-3.0-only
//! Photo Ambient & Ken Burns Core: deterministic Ken Burns pan/zoom trajectories, EXIF-orientation
//! aspect framing, cross-dissolve/blur transition curves, and reduce-motion safe fallbacks.
//!
//! All trajectory, framing and transition math mirrors the portable slideshow contract
//! (`shaders/slideshow/slideshow.glsl`, `conformance/slideshow/README.md`) using deterministic
//! `f64` + `libm` arithmetic so every target (`no_std`, native, `wasm32`) agrees. Per-frame
//! evaluation performs no allocation, locking or I/O.

use core::f64::consts::PI;
use libm::sin;

/// Maximum Ken Burns zoom-in fraction over a slide at `motion = 1` (`1 + 0.18`).
pub const DEFAULT_ZOOM: f64 = 0.18;
/// Salient rectangle expansion factor around its centre before framing.
pub const SALIENT_MARGIN: f64 = 1.2;
/// Tempo-coupling pace swing at `amplitude = 1` (`[0.1, 1.9]` times plain pace; never reverses).
pub const TEMPO_PACE_DEPTH: f64 = 0.9;
/// Gap between two paired portrait photos as a fraction of frame width.
pub const GUTTER_FRACTION: f64 = 0.012;
/// Linear dimming factor applied to the blurred backdrop under [`FitMode::Fill`].
pub const FILL_BACKDROP_DIM: f64 = 0.42;
/// Saturation factor applied to the blurred backdrop under [`FitMode::Fill`].
pub const FILL_BACKDROP_SAT: f64 = 0.7;
/// Maximum linear luminance added by [`TransitionStyle::LightSweep`] over a plain wipe.
pub const MAX_LIGHT_SWEEP_ADDED_LUMA: f64 = 0.04;
/// Default cross-dissolve transition duration in seconds.
pub const DEFAULT_DISSOLVE_SECONDS: f64 = 1.5;
/// Default light-sweep transition duration in seconds.
pub const DEFAULT_LIGHT_SWEEP_SECONDS: f64 = 1.8;
/// Default iris transition duration in seconds.
pub const DEFAULT_IRIS_SECONDS: f64 = 1.6;
/// Default blur-dissolve transition duration in seconds.
pub const DEFAULT_BLUR_DISSOLVE_SECONDS: f64 = 1.6;
/// Reduce-motion safe cross-dissolve duration in seconds (`shaders/slideshow/README.md`).
pub const REDUCE_MOTION_DISSOLVE_SECONDS: f64 = 1.0;
/// Minimum interval in seconds between transition starts.
pub const MIN_SLIDE_INTERVAL_SECONDS: f64 = 5.0;
/// Aspect-ratio mismatch threshold above which [`FitMode::recommend`] selects [`FitMode::Fill`].
pub const FILL_ASPECT_MISMATCH_THRESHOLD: f64 = 1.45;
/// Default normalized blur radius peak for [`TransitionStyle::BlurDissolve`].
pub const DEFAULT_BLUR_DISSOLVE_RADIUS: f64 = 0.35;

/// Errors returned when photo ambient configuration or evaluation inputs are invalid.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PhotoAmbientError {
    /// EXIF orientation tag was outside `1..=8`.
    InvalidOrientation,
    /// Image dimensions or aspect ratio were zero, negative, or non-finite.
    InvalidDimensions,
    /// Fit mode identifier was outside `0..=2`.
    InvalidFitMode,
    /// Ken Burns direction identifier was outside `0..=3`.
    InvalidDirection,
    /// Transition style identifier was outside `0..=3`.
    InvalidTransitionStyle,
    /// A numeric parameter (progress, motion, amplitude, beats, duration, blur) was non-finite
    /// or outside its allowed domain.
    InvalidParameter,
}

/// Standard EXIF orientation tag (`1..=8`).
///
/// Transforms between raw decoded pixel coordinates and display-oriented coordinates (`uv` in
/// `[0, 1]^2` with top-left origin `(0, 0)`, `+u` right, `+v` down).
#[repr(u8)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ExifOrientation {
    /// Tag 1: 0° rotation, unmirrored.
    #[default]
    Normal = 1,
    /// Tag 2: mirrored horizontally.
    FlipHorizontal = 2,
    /// Tag 3: rotated 180°.
    Rotate180 = 3,
    /// Tag 4: mirrored vertically.
    FlipVertical = 4,
    /// Tag 5: transposed (mirrored across main diagonal `u = v`); swaps axes.
    Transpose = 5,
    /// Tag 6: rotated 90° clockwise; swaps axes.
    Rotate90Cw = 6,
    /// Tag 7: transverse (mirrored across anti-diagonal `u + v = 1`); swaps axes.
    Transverse = 7,
    /// Tag 8: rotated 270° clockwise (90° counter-clockwise); swaps axes.
    Rotate270Cw = 8,
}

impl ExifOrientation {
    /// Parses a numeric EXIF orientation tag (`1..=8`).
    pub const fn from_tag(tag: u8) -> Result<Self, PhotoAmbientError> {
        match tag {
            1 => Ok(Self::Normal),
            2 => Ok(Self::FlipHorizontal),
            3 => Ok(Self::Rotate180),
            4 => Ok(Self::FlipVertical),
            5 => Ok(Self::Transpose),
            6 => Ok(Self::Rotate90Cw),
            7 => Ok(Self::Transverse),
            8 => Ok(Self::Rotate270Cw),
            _ => Err(PhotoAmbientError::InvalidOrientation),
        }
    }

    /// Returns the numeric EXIF tag (`1..=8`).
    pub const fn tag(self) -> u8 {
        self as u8
    }

    /// Returns `true` when display orientation swaps raw width and height (`5..=8`).
    pub const fn swaps_axes(self) -> bool {
        matches!(
            self,
            Self::Transpose | Self::Rotate90Cw | Self::Transverse | Self::Rotate270Cw
        )
    }

    /// Computes display `(width, height)` from raw decoded dimensions.
    pub const fn display_dimensions(
        self,
        raw_width: u32,
        raw_height: u32,
    ) -> Result<(u32, u32), PhotoAmbientError> {
        if raw_width == 0 || raw_height == 0 {
            return Err(PhotoAmbientError::InvalidDimensions);
        }
        if self.swaps_axes() {
            Ok((raw_height, raw_width))
        } else {
            Ok((raw_width, raw_height))
        }
    }

    /// Computes display aspect ratio (`display_width / display_height`).
    pub fn display_aspect(self, raw_width: u32, raw_height: u32) -> Result<f64, PhotoAmbientError> {
        let (w, h) = self.display_dimensions(raw_width, raw_height)?;
        Ok(w as f64 / h as f64)
    }

    /// Maps normalized display coordinates `(u, v)` in `[0, 1]^2` (top-left origin) to raw
    /// stored buffer coordinates `(u_raw, v_raw)`.
    pub const fn display_to_raw_uv(self, u: f64, v: f64) -> [f64; 2] {
        match self {
            Self::Normal => [u, v],
            Self::FlipHorizontal => [1.0 - u, v],
            Self::Rotate180 => [1.0 - u, 1.0 - v],
            Self::FlipVertical => [u, 1.0 - v],
            Self::Transpose => [v, u],
            Self::Rotate90Cw => [v, 1.0 - u],
            Self::Transverse => [1.0 - v, 1.0 - u],
            Self::Rotate270Cw => [1.0 - v, u],
        }
    }

    /// Maps raw stored buffer coordinates `(u_raw, v_raw)` in `[0, 1]^2` (top-left origin) to
    /// display-oriented coordinates `(u, v)`.
    pub const fn raw_to_display_uv(self, u_raw: f64, v_raw: f64) -> [f64; 2] {
        match self {
            Self::Normal => [u_raw, v_raw],
            Self::FlipHorizontal => [1.0 - u_raw, v_raw],
            Self::Rotate180 => [1.0 - u_raw, 1.0 - v_raw],
            Self::FlipVertical => [u_raw, 1.0 - v_raw],
            Self::Transpose => [v_raw, u_raw],
            Self::Rotate90Cw => [1.0 - v_raw, u_raw],
            Self::Transverse => [1.0 - v_raw, 1.0 - u_raw],
            Self::Rotate270Cw => [v_raw, 1.0 - u_raw],
        }
    }

    /// Row-major 2x3 affine matrix `[m00, m01, tx, m10, m11, ty]` mapping display `(u, v, 1)` to
    /// raw buffer `(u_raw, v_raw)` for GPU texture sampling.
    pub const fn uv_affine(self) -> [f64; 6] {
        match self {
            Self::Normal => [1.0, 0.0, 0.0, 0.0, 1.0, 0.0],
            Self::FlipHorizontal => [-1.0, 0.0, 1.0, 0.0, 1.0, 0.0],
            Self::Rotate180 => [-1.0, 0.0, 1.0, 0.0, -1.0, 1.0],
            Self::FlipVertical => [1.0, 0.0, 0.0, 0.0, -1.0, 1.0],
            Self::Transpose => [0.0, 1.0, 0.0, 1.0, 0.0, 0.0],
            Self::Rotate90Cw => [0.0, 1.0, 0.0, -1.0, 0.0, 1.0],
            Self::Transverse => [0.0, -1.0, 1.0, -1.0, 0.0, 1.0],
            Self::Rotate270Cw => [0.0, -1.0, 1.0, 1.0, 0.0, 0.0],
        }
    }

    /// Transforms a salient rectangle in raw buffer UV into display-oriented UV, preserving
    /// canonical corner ordering (`x0 <= x1`, `y0 <= y1`) and keeping unknown rects untouched.
    pub fn transform_salient_rect(self, raw_rect: SalientRect) -> SalientRect {
        if !raw_rect.has_positive_area() {
            return SalientRect::UNKNOWN;
        }
        let p0 = self.raw_to_display_uv(raw_rect.x0, raw_rect.y0);
        let p1 = self.raw_to_display_uv(raw_rect.x1, raw_rect.y1);
        SalientRect {
            x0: p0[0].min(p1[0]),
            y0: p0[1].min(p1[1]),
            x1: p0[0].max(p1[0]),
            y1: p0[1].max(p1[1]),
        }
    }
}

/// Normalized salient rectangle (`[0, 1]^2`, origin top-left) enclosing a subject or face.
///
/// Zero or negative area means unknown and falls back to `[0.3, 0.3, 0.7, 0.7]` during framing.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct SalientRect {
    /// Minimum normalized x coordinate.
    pub x0: f64,
    /// Minimum normalized y coordinate.
    pub y0: f64,
    /// Maximum normalized x coordinate.
    pub x1: f64,
    /// Maximum normalized y coordinate.
    pub y1: f64,
}

impl SalientRect {
    /// Sentinel value representing an unknown salient region.
    pub const UNKNOWN: Self = Self {
        x0: 0.0,
        y0: 0.0,
        x1: 0.0,
        y1: 0.0,
    };

    /// Returns `true` when all coordinates are finite and the ordered box has positive area.
    pub fn has_positive_area(self) -> bool {
        if !(self.x0.is_finite()
            && self.y0.is_finite()
            && self.x1.is_finite()
            && self.y1.is_finite())
        {
            return false;
        }
        let w = (self.x1 - self.x0).abs();
        let h = (self.y1 - self.y0).abs();
        w * h > 0.0
    }

    /// Returns the expanded, clamped salient bounds `([s0_x, s0_y], [s1_x, s1_y])` matching
    /// `shaders/slideshow/slideshow.glsl`.
    pub fn framed_bounds(self) -> ([f64; 2], [f64; 2]) {
        let (ax, bx, ay, by) = if self.has_positive_area() {
            (
                self.x0.min(self.x1),
                self.x0.max(self.x1),
                self.y0.min(self.y1),
                self.y0.max(self.y1),
            )
        } else {
            (0.3, 0.7, 0.3, 0.7)
        };
        let scx = (0.5 * (ax + bx)).clamp(0.0, 1.0);
        let scy = (0.5 * (ay + by)).clamp(0.0, 1.0);
        let shx = 0.5 * SALIENT_MARGIN * (bx - ax);
        let shy = 0.5 * SALIENT_MARGIN * (by - ay);
        (
            [(scx - shx).clamp(0.0, 1.0), (scy - shy).clamp(0.0, 1.0)],
            [(scx + shx).clamp(0.0, 1.0), (scy + shy).clamp(0.0, 1.0)],
        )
    }

    /// Center of the raw salient rect, or `[0.5, 0.5]` when unknown.
    pub fn center(self) -> [f64; 2] {
        if !self.has_positive_area() {
            return [0.5, 0.5];
        }
        let ax = self.x0.min(self.x1);
        let bx = self.x0.max(self.x1);
        let ay = self.y0.min(self.y1);
        let by = self.y0.max(self.y1);
        [
            (0.5 * (ax + bx)).clamp(0.0, 1.0),
            (0.5 * (ay + by)).clamp(0.0, 1.0),
        ]
    }
}

/// Photo layout fit mode within the target viewport (`shaders/slideshow/slideshow.glsl`).
#[repr(u32)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum FitMode {
    /// Fill the frame and crop around the salient rectangle.
    #[default]
    Cover = 0,
    /// Show the whole photo over a dimmed, desaturated blurred cover crop of itself; never bars.
    Fill = 1,
    /// Side-by-side portrait pair separated by [`GUTTER_FRACTION`].
    Pair = 2,
}

impl FitMode {
    /// Parses a numeric fit mode identifier (`0..=2`).
    pub const fn from_u32(v: u32) -> Result<Self, PhotoAmbientError> {
        match v {
            0 => Ok(Self::Cover),
            1 => Ok(Self::Fill),
            2 => Ok(Self::Pair),
            _ => Err(PhotoAmbientError::InvalidFitMode),
        }
    }

    /// Recommends a layout fit mode from frame and display-oriented photo aspect ratios.
    pub fn recommend(
        frame_aspect: f64,
        photo_aspect: f64,
        partner_is_portrait: bool,
    ) -> Result<Self, PhotoAmbientError> {
        if !frame_aspect.is_finite()
            || !photo_aspect.is_finite()
            || frame_aspect <= 0.0
            || photo_aspect <= 0.0
        {
            return Err(PhotoAmbientError::InvalidDimensions);
        }
        if frame_aspect > 1.0 && photo_aspect < 1.0 && partner_is_portrait {
            return Ok(Self::Pair);
        }
        let mismatch = (frame_aspect / photo_aspect).max(photo_aspect / frame_aspect);
        if mismatch >= FILL_ASPECT_MISMATCH_THRESHOLD {
            Ok(Self::Fill)
        } else {
            Ok(Self::Cover)
        }
    }

    /// Effective region aspect ratio for a slide using this fit mode inside `frame_aspect`.
    pub fn region_aspect(self, frame_aspect: f64) -> Result<f64, PhotoAmbientError> {
        if !frame_aspect.is_finite() || frame_aspect <= 0.0 {
            return Err(PhotoAmbientError::InvalidDimensions);
        }
        Ok(match self {
            Self::Pair => frame_aspect * (0.5 - 0.5 * GUTTER_FRACTION),
            Self::Cover | Self::Fill => frame_aspect,
        })
    }
}

/// Deterministic Ken Burns trajectory direction.
#[repr(u32)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum KenBurnsDirection {
    /// Zoom in from the full framing window toward the salient region.
    #[default]
    ZoomIn = 0,
    /// Zoom out from the salient region toward the full framing window.
    ZoomOut = 1,
    /// Pan across the safe framing slack while easing gently in.
    PanForward = 2,
    /// Pan in the opposite direction while easing gently out.
    PanReverse = 3,
}

impl KenBurnsDirection {
    /// Parses a numeric direction identifier (`0..=3`).
    pub const fn from_u32(v: u32) -> Result<Self, PhotoAmbientError> {
        match v {
            0 => Ok(Self::ZoomIn),
            1 => Ok(Self::ZoomOut),
            2 => Ok(Self::PanForward),
            3 => Ok(Self::PanReverse),
            _ => Err(PhotoAmbientError::InvalidDirection),
        }
    }

    /// Selects a deterministic direction for a sequential slide index.
    pub const fn for_slide_index(index: u64) -> Self {
        match index % 4 {
            0 => Self::ZoomIn,
            1 => Self::ZoomOut,
            2 => Self::PanForward,
            _ => Self::PanReverse,
        }
    }
}

/// Deterministic SplitMix64-derived normalized pan bias in `[-0.6, 0.6]^2` from a slide seed.
pub fn deterministic_pan_bias(seed: u64) -> [f64; 2] {
    let mut z = seed.wrapping_add(0x9E37_79B9_7F4A_7C15);
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^= z >> 31;
    let ux = ((z & 0xFFFF_FFFF) as f64) / (u32::MAX as f64);
    let uy = (((z >> 32) & 0xFFFF_FFFF) as f64) / (u32::MAX as f64);
    [(ux * 2.0 - 1.0) * 0.6, (uy * 2.0 - 1.0) * 0.6]
}

/// Per-slide framing and Ken Burns configuration.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SlideConfig {
    /// Raw decoded photo width in pixels (`> 0`).
    pub photo_width: u32,
    /// Raw decoded photo height in pixels (`> 0`).
    pub photo_height: u32,
    /// EXIF orientation tag of the decoded photo (`1..=8`).
    pub orientation: ExifOrientation,
    /// Target frame aspect ratio (`width / height`, `> 0`).
    pub frame_aspect: f64,
    /// Layout fit mode (`Cover`, `Fill`, `Pair`).
    pub fit: FitMode,
    /// Trajectory direction.
    pub direction: KenBurnsDirection,
    /// Display-oriented salient rectangle in `[0, 1]^2` (or [`SalientRect::UNKNOWN`]).
    pub salient_rect: SalientRect,
    /// Ken Burns motion depth in `[0, 1]`; `0` holds the photo completely still.
    pub motion: f64,
    /// Tempo coupling depth in `[0, 1]`; `0` (default) ignores beat inputs.
    pub amplitude: f64,
    /// Beats spanned by the slide's full screen time (`>= 1`).
    pub beats: f64,
    /// Deterministic pan offset bias in `[-1, 1]^2`; `[0, 0]` centers purely on the salient rect.
    pub pan_bias: [f64; 2],
    /// Reduce-motion accessibility flag: forces `motion = 0` and `amplitude = 0`.
    pub reduce_motion: bool,
}

impl Default for SlideConfig {
    fn default() -> Self {
        Self {
            photo_width: 1600,
            photo_height: 1200,
            orientation: ExifOrientation::Normal,
            frame_aspect: 16.0 / 9.0,
            fit: FitMode::Cover,
            direction: KenBurnsDirection::ZoomIn,
            salient_rect: SalientRect::UNKNOWN,
            motion: 1.0,
            amplitude: 0.0,
            beats: 1.0,
            pan_bias: [0.0, 0.0],
            reduce_motion: false,
        }
    }
}

impl SlideConfig {
    /// Validates every field of the slide configuration.
    pub fn validate(&self) -> Result<(), PhotoAmbientError> {
        let _ = self
            .orientation
            .display_dimensions(self.photo_width, self.photo_height)?;
        if !self.frame_aspect.is_finite() || self.frame_aspect <= 0.0 {
            return Err(PhotoAmbientError::InvalidDimensions);
        }
        if !self.motion.is_finite()
            || !self.amplitude.is_finite()
            || !self.beats.is_finite()
            || !self.pan_bias[0].is_finite()
            || !self.pan_bias[1].is_finite()
            || self.beats < 1.0
        {
            return Err(PhotoAmbientError::InvalidParameter);
        }
        Ok(())
    }

    /// Returns a copy configured with `reduce_motion` safe settings.
    pub const fn with_reduce_motion(mut self, reduce_motion: bool) -> Self {
        self.reduce_motion = reduce_motion;
        if reduce_motion {
            self.motion = 0.0;
            self.amplitude = 0.0;
        }
        self
    }
}

/// Evaluated photo framing window in display-oriented UV coordinates (`[0, 1]^2`).
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct FramedWindow {
    /// Window center X in display photo UV `[0, 1]`.
    pub center_x: f64,
    /// Window center Y in display photo UV `[0, 1]`.
    pub center_y: f64,
    /// Window half-width in display photo UV.
    pub half_w: f64,
    /// Window half-height in display photo UV.
    pub half_h: f64,
    /// Effective zoom factor relative to the base window (`>= 1.0`).
    pub zoom: f64,
    /// Salient focal point X in normalized viewport coordinates `[0, 1]`.
    pub focus_x: f64,
    /// Salient focal point Y in normalized viewport coordinates `[0, 1]`.
    pub focus_y: f64,
    /// Effective Ken Burns path progress `e` in `[0, 1]` after tempo coupling.
    pub path_progress: f64,
}

impl FramedWindow {
    /// Returns `[u_min, v_min, u_max, v_max]` in display photo UV.
    pub fn uv_bounds(&self) -> [f64; 4] {
        [
            self.center_x - self.half_w,
            self.center_y - self.half_h,
            self.center_x + self.half_w,
            self.center_y + self.half_h,
        ]
    }

    /// Maps normalized viewport coordinates `(qx, qy)` in `[0, 1]^2` into display photo UV.
    pub fn sample_uv(&self, qx: f64, qy: f64) -> [f64; 2] {
        [
            self.center_x + (qx - 0.5) * 2.0 * self.half_w,
            self.center_y + (qy - 0.5) * 2.0 * self.half_h,
        ]
    }
}

/// Evaluates the Ken Burns path position `e` in `[0, 1]` from linear progress `k`.
///
/// Mirrors `oscSlidePath` in `shaders/slideshow/slideshow.glsl`: when `amplitude > 0` and
/// `reduce_motion` is false, modulates pace strictly monotonically on `beat_phase` without
/// changing the `0` and `1` endpoints.
pub fn evaluate_path(
    k: f64,
    beats: f64,
    amplitude: f64,
    beat_phase: f64,
    reduce_motion: bool,
) -> Result<f64, PhotoAmbientError> {
    if !k.is_finite() || !beats.is_finite() || !amplitude.is_finite() || !beat_phase.is_finite() {
        return Err(PhotoAmbientError::InvalidParameter);
    }
    let e = k.clamp(0.0, 1.0);
    if reduce_motion || amplitude <= 0.0 {
        return Ok(e);
    }
    let b = beats.max(1.0);
    let c = TEMPO_PACE_DEPTH * amplitude.clamp(0.0, 1.0) / (2.0 * PI * b + PI);
    Ok((e + c * sin(2.0 * PI * beat_phase) * sin(PI * e)).clamp(0.0, 1.0))
}

fn slide_centre_axis(target: f64, hs: f64, s0: f64, s1: f64) -> f64 {
    if hs >= 0.5 {
        return 0.5;
    }
    let lo = s1 - hs;
    let hi = s0 + hs;
    let c = if lo <= hi {
        target.clamp(lo, hi)
    } else {
        0.5 * (s0 + s1)
    };
    c.clamp(hs.min(0.5), (1.0 - hs).max(0.5))
}

fn slide_centre(target: [f64; 2], hs: [f64; 2], s0: [f64; 2], s1: [f64; 2]) -> [f64; 2] {
    [
        slide_centre_axis(target[0], hs[0], s0[0], s1[0]),
        slide_centre_axis(target[1], hs[1], s0[1], s1[1]),
    ]
}

fn mix(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}

/// Evaluates the Ken Burns framing window for `config` at linear progress `k` in `[0, 1]`.
pub fn evaluate_window(
    config: &SlideConfig,
    k: f64,
    beat_phase: f64,
) -> Result<FramedWindow, PhotoAmbientError> {
    config.validate()?;
    let photo_aspect = config
        .orientation
        .display_aspect(config.photo_width, config.photo_height)?;
    let region_aspect = config.fit.region_aspect(config.frame_aspect)?;
    let e = evaluate_path(
        k,
        config.beats,
        config.amplitude,
        beat_phase,
        config.reduce_motion,
    )?;

    let contain = config.fit == FitMode::Fill;
    let r = region_aspect.max(1e-4) / photo_aspect.max(1e-4);
    let full = if contain {
        [1.0_f64.max(r), 1.0_f64.max(1.0 / r)]
    } else {
        [1.0_f64.min(r), 1.0_f64.min(1.0 / r)]
    };
    let h0 = [0.5 * full[0], 0.5 * full[1]];
    let (raw_s0, raw_s1) = config.salient_rect.framed_bounds();
    // When saliency is unknown on extreme portrait/panorama Cover frames, shrink the virtual
    // framing box inside `h0` so Ken Burns still has headroom to zoom and pan instead of freezing.
    let (s0, s1) = if !config.salient_rect.has_positive_area() && !contain {
        let half_x = (0.5 * (raw_s1[0] - raw_s0[0])).min(h0[0] * 0.85).max(1e-4);
        let half_y = (0.5 * (raw_s1[1] - raw_s0[1])).min(h0[1] * 0.85).max(1e-4);
        ([0.5 - half_x, 0.5 - half_y], [0.5 + half_x, 0.5 + half_y])
    } else {
        (raw_s0, raw_s1)
    };
    let half_s = [
        (0.5 * (s1[0] - s0[0])).max(1e-4),
        (0.5 * (s1[1] - s0[1])).max(1e-4),
    ];

    let m = if config.reduce_motion {
        0.0
    } else {
        config.motion.clamp(0.0, 1.0)
    };

    let max_zoom = match config.direction {
        KenBurnsDirection::ZoomIn | KenBurnsDirection::ZoomOut => 1.0 + DEFAULT_ZOOM * m,
        KenBurnsDirection::PanForward | KenBurnsDirection::PanReverse => {
            1.0 + 0.5 * DEFAULT_ZOOM * m
        }
    };
    let z = (h0[0] / half_s[0])
        .min(h0[1] / half_s[1])
        .clamp(1.0, max_zoom);
    let h1 = [h0[0] / z, h0[1] / z];

    let salient_mid = [0.5 * (s0[0] + s1[0]), 0.5 * (s0[1] + s1[1])];
    let bias = [
        config.pan_bias[0].clamp(-1.0, 1.0),
        config.pan_bias[1].clamp(-1.0, 1.0),
    ];

    let (c0, c1, f) = match config.direction {
        KenBurnsDirection::ZoomIn | KenBurnsDirection::ZoomOut => {
            let start_target = [0.5 + 0.15 * m * bias[0], 0.5 + 0.15 * m * bias[1]];
            let c0 = slide_centre(start_target, h0, s0, s1);
            let c1 = slide_centre(
                [mix(c0[0], salient_mid[0], m), mix(c0[1], salient_mid[1], m)],
                h1,
                s0,
                s1,
            );
            let f = if config.direction == KenBurnsDirection::ZoomIn {
                e
            } else {
                1.0 - e
            };
            (c0, c1, f)
        }
        KenBurnsDirection::PanForward | KenBurnsDirection::PanReverse => {
            let effective_bias = if bias[0] == 0.0 && bias[1] == 0.0 {
                [0.5, 0.0]
            } else {
                bias
            };
            let span = [0.22 * m * effective_bias[0], 0.22 * m * effective_bias[1]];
            let c0 = slide_centre(
                [salient_mid[0] - span[0], salient_mid[1] - span[1]],
                h0,
                s0,
                s1,
            );
            let c1 = slide_centre(
                [
                    mix(c0[0], salient_mid[0] + span[0], m),
                    mix(c0[1], salient_mid[1] + span[1], m),
                ],
                h1,
                s0,
                s1,
            );
            let f = if config.direction == KenBurnsDirection::PanForward {
                e
            } else {
                1.0 - e
            };
            (c0, c1, f)
        }
    };

    let center_x = mix(c0[0], c1[0], f);
    let center_y = mix(c0[1], c1[1], f);
    let half_w = mix(h0[0], h1[0], f);
    let half_h = mix(h0[1], h1[1], f);

    let sc = config.salient_rect.center();
    let focus_x = if config.fit == FitMode::Cover {
        (0.5 + (sc[0] - center_x) / (2.0 * half_w)).clamp(0.0, 1.0)
    } else {
        0.5
    };
    let focus_y = if config.fit == FitMode::Cover {
        (0.5 + (sc[1] - center_y) / (2.0 * half_h)).clamp(0.0, 1.0)
    } else {
        0.5
    };

    let effective_zoom = (h0[0] / half_w.max(1e-6)).max(1.0);

    Ok(FramedWindow {
        center_x,
        center_y,
        half_w,
        half_h,
        zoom: effective_zoom,
        focus_x,
        focus_y,
        path_progress: e,
    })
}

/// Photo transition style.
#[repr(u32)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum TransitionStyle {
    /// Plain linear cross-dissolve (also the reduce-motion fallback).
    #[default]
    CrossDissolve = 0,
    /// Soft diagonal wipe with a luminance-bounded warm band.
    LightSweep = 1,
    /// Soft circular aperture opening on the incoming photo's salient center.
    Iris = 2,
    /// Cross-dissolve paired with a smooth bell-shaped mid-transition blur curve.
    BlurDissolve = 3,
}

impl TransitionStyle {
    /// Parses a numeric transition style identifier (`0..=3`).
    pub const fn from_u32(v: u32) -> Result<Self, PhotoAmbientError> {
        match v {
            0 => Ok(Self::CrossDissolve),
            1 => Ok(Self::LightSweep),
            2 => Ok(Self::Iris),
            3 => Ok(Self::BlurDissolve),
            _ => Err(PhotoAmbientError::InvalidTransitionStyle),
        }
    }

    /// Suggested transition duration in seconds; under `reduce_motion` always returns
    /// [`REDUCE_MOTION_DISSOLVE_SECONDS`].
    pub const fn suggested_duration_seconds(self, reduce_motion: bool) -> f64 {
        if reduce_motion {
            return REDUCE_MOTION_DISSOLVE_SECONDS;
        }
        match self {
            Self::CrossDissolve => DEFAULT_DISSOLVE_SECONDS,
            Self::LightSweep => DEFAULT_LIGHT_SWEEP_SECONDS,
            Self::Iris => DEFAULT_IRIS_SECONDS,
            Self::BlurDissolve => DEFAULT_BLUR_DISSOLVE_SECONDS,
        }
    }
}

/// Configuration for evaluating photo transitions.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TransitionConfig {
    /// Requested transition style.
    pub style: TransitionStyle,
    /// Transition duration in seconds (`> 0`).
    pub duration_seconds: f64,
    /// Peak normalized blur radius (`[0, 1]`) for [`TransitionStyle::BlurDissolve`].
    pub max_blur_radius: f64,
    /// Reduce-motion safe fallback: forces [`TransitionStyle::CrossDissolve`], zero blur and
    /// [`REDUCE_MOTION_DISSOLVE_SECONDS`].
    pub reduce_motion: bool,
}

impl Default for TransitionConfig {
    fn default() -> Self {
        Self {
            style: TransitionStyle::CrossDissolve,
            duration_seconds: DEFAULT_DISSOLVE_SECONDS,
            max_blur_radius: DEFAULT_BLUR_DISSOLVE_RADIUS,
            reduce_motion: false,
        }
    }
}

impl TransitionConfig {
    /// Validates configuration parameters.
    pub fn validate(&self) -> Result<(), PhotoAmbientError> {
        if !self.duration_seconds.is_finite()
            || self.duration_seconds <= 0.0
            || !self.max_blur_radius.is_finite()
            || self.max_blur_radius < 0.0
            || self.max_blur_radius > 1.0
        {
            return Err(PhotoAmbientError::InvalidParameter);
        }
        Ok(())
    }

    /// Returns a reduce-motion safe copy of this transition configuration.
    pub const fn with_reduce_motion(mut self, reduce_motion: bool) -> Self {
        self.reduce_motion = reduce_motion;
        if reduce_motion {
            self.style = TransitionStyle::CrossDissolve;
            self.duration_seconds = REDUCE_MOTION_DISSOLVE_SECONDS;
            self.max_blur_radius = 0.0;
        }
        self
    }
}

/// Evaluated transition curves at a normalized progress value.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct TransitionSample {
    /// Effective style after applying `reduce_motion` fallback.
    pub effective_style: u32,
    /// Effective transition duration in seconds.
    pub effective_duration_seconds: f64,
    /// Smoothstep-eased progress `p` in `[0, 1]`.
    pub eased_progress: f64,
    /// Outgoing slide opacity (`1 - eased_progress`).
    pub outgoing_opacity: f64,
    /// Incoming slide opacity (`eased_progress`).
    pub incoming_opacity: f64,
    /// Outgoing normalized blur radius (zero at endpoints and under `reduce_motion`).
    pub outgoing_blur: f64,
    /// Incoming normalized blur radius (zero at endpoints and under `reduce_motion`).
    pub incoming_blur: f64,
    /// Normalized light-sweep front position `s` in `[-0.14, 1.14]`; `0` for non-sweep styles.
    pub sweep_position: f64,
    /// Bounded light-sweep band intensity (`<= 0.035`, guaranteeing `<= 0.04` added luma).
    pub sweep_glow: f64,
    /// Iris aperture progress in `[0, 1]`; `0` for non-iris styles.
    pub iris_progress: f64,
}

/// Cubic Hermite smoothstep clamped to `[0, 1]`.
pub fn smoothstep(x: f64) -> f64 {
    let s = x.clamp(0.0, 1.0);
    s * s * (3.0 - 2.0 * s)
}

/// Quintic smootherstep clamped to `[0, 1]`.
pub fn smootherstep(x: f64) -> f64 {
    let s = x.clamp(0.0, 1.0);
    s * s * s * (s * (s * 6.0 - 15.0) + 10.0)
}

/// Evaluates transition curves at raw normalized progress `raw_progress` (clamped to `[0, 1]`).
pub fn evaluate_transition(
    config: &TransitionConfig,
    raw_progress: f64,
) -> Result<TransitionSample, PhotoAmbientError> {
    config.validate()?;
    if !raw_progress.is_finite() {
        return Err(PhotoAmbientError::InvalidParameter);
    }
    let effective_style = if config.reduce_motion {
        TransitionStyle::CrossDissolve
    } else {
        config.style
    };
    let effective_duration_seconds = if config.reduce_motion {
        REDUCE_MOTION_DISSOLVE_SECONDS
    } else {
        config.duration_seconds
    };

    let linear = raw_progress.clamp(0.0, 1.0);
    let eased = if linear <= 0.0 {
        0.0
    } else if linear >= 1.0 {
        1.0
    } else {
        smoothstep(linear)
    };

    let (outgoing_blur, incoming_blur) = if effective_style == TransitionStyle::BlurDissolve {
        // Bell curve peaking at mid-transition (`eased = 0.5`) and strictly 0 at both endpoints.
        let env = 4.0 * eased * (1.0 - eased);
        let peak = config.max_blur_radius;
        (
            peak * env * (1.0 - 0.35 * eased),
            peak * env * (0.65 + 0.35 * eased),
        )
    } else {
        (0.0, 0.0)
    };

    let (sweep_position, sweep_glow) = if effective_style == TransitionStyle::LightSweep {
        let w = 0.14;
        (mix(-w, 1.0 + w, eased), 0.035 * 4.0 * eased * (1.0 - eased))
    } else {
        (0.0, 0.0)
    };

    let iris_progress = if effective_style == TransitionStyle::Iris {
        eased
    } else {
        0.0
    };

    Ok(TransitionSample {
        effective_style: effective_style as u32,
        effective_duration_seconds,
        eased_progress: eased,
        outgoing_opacity: 1.0 - eased,
        incoming_opacity: eased,
        outgoing_blur,
        incoming_blur,
        sweep_position,
        sweep_glow,
        iris_progress,
    })
}

/// Evaluates transition curves at `elapsed_seconds` using `config`'s effective duration.
pub fn evaluate_transition_at(
    config: &TransitionConfig,
    elapsed_seconds: f64,
) -> Result<TransitionSample, PhotoAmbientError> {
    config.validate()?;
    if !elapsed_seconds.is_finite() {
        return Err(PhotoAmbientError::InvalidParameter);
    }
    let duration = if config.reduce_motion {
        REDUCE_MOTION_DISSOLVE_SECONDS
    } else {
        config.duration_seconds
    };
    evaluate_transition(config, (elapsed_seconds / duration).clamp(0.0, 1.0))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exif_orientation_transforms_and_inverses_round_trip() {
        let pts = [[0.13, 0.27], [0.85, 0.42], [0.0, 1.0], [1.0, 0.0]];
        for tag in 1..=8u8 {
            let orient = ExifOrientation::from_tag(tag).unwrap();
            assert_eq!(orient.tag(), tag);
            let m = orient.uv_affine();
            for [u, v] in pts {
                let raw = orient.display_to_raw_uv(u, v);
                let back = orient.raw_to_display_uv(raw[0], raw[1]);
                assert!((back[0] - u).abs() < 1e-12, "tag {tag} u mismatch");
                assert!((back[1] - v).abs() < 1e-12, "tag {tag} v mismatch");

                let mat_u = m[0] * u + m[1] * v + m[2];
                let mat_v = m[3] * u + m[4] * v + m[5];
                assert!((mat_u - raw[0]).abs() < 1e-12, "tag {tag} matrix u");
                assert!((mat_v - raw[1]).abs() < 1e-12, "tag {tag} matrix v");
            }
        }
        assert_eq!(
            ExifOrientation::from_tag(0),
            Err(PhotoAmbientError::InvalidOrientation)
        );
        assert_eq!(
            ExifOrientation::from_tag(9),
            Err(PhotoAmbientError::InvalidOrientation)
        );
    }

    #[test]
    fn exif_orientation_swaps_aspect_for_rotated_photos() {
        let raw_w = 4000;
        let raw_h = 3000;
        for tag in 1..=4 {
            let orient = ExifOrientation::from_tag(tag).unwrap();
            assert!(!orient.swaps_axes());
            assert_eq!(
                orient.display_dimensions(raw_w, raw_h).unwrap(),
                (4000, 3000)
            );
            assert!((orient.display_aspect(raw_w, raw_h).unwrap() - 4.0 / 3.0).abs() < 1e-12);
        }
        for tag in 5..=8 {
            let orient = ExifOrientation::from_tag(tag).unwrap();
            assert!(orient.swaps_axes());
            assert_eq!(
                orient.display_dimensions(raw_w, raw_h).unwrap(),
                (3000, 4000)
            );
            assert!((orient.display_aspect(raw_w, raw_h).unwrap() - 0.75).abs() < 1e-12);
        }
        // Rotate 90 CW: raw top-left quadrant [0..0.4, 0..0.2] becomes display top-right [0.8..1.0, 0..0.4].
        let rotated = ExifOrientation::Rotate90Cw.transform_salient_rect(SalientRect {
            x0: 0.0,
            y0: 0.0,
            x1: 0.4,
            y1: 0.2,
        });
        assert!((rotated.x0 - 0.8).abs() < 1e-12);
        assert!((rotated.y0 - 0.0).abs() < 1e-12);
        assert!((rotated.x1 - 1.0).abs() < 1e-12);
        assert!((rotated.y1 - 0.4).abs() < 1e-12);
    }

    #[test]
    fn fit_mode_recommendation_pairs_portraits_and_fills_extreme_aspects() {
        assert_eq!(
            FitMode::recommend(16.0 / 9.0, 0.75, true).unwrap(),
            FitMode::Pair
        );
        assert_eq!(
            FitMode::recommend(16.0 / 9.0, 0.75, false).unwrap(),
            FitMode::Fill
        );
        assert_eq!(
            FitMode::recommend(16.0 / 9.0, 1.5, false).unwrap(),
            FitMode::Cover
        );
        assert_eq!(
            FitMode::recommend(0.0, 1.0, false),
            Err(PhotoAmbientError::InvalidDimensions)
        );
    }

    #[test]
    fn ken_burns_path_is_monotone_under_tempo_coupling_and_ignores_audio_at_zero() {
        for beats in [1.0, 2.0, 6.5, 24.0, 180.0] {
            let steps = 5000;
            let mut prev = -1.0;
            for i in 0..=steps {
                let k = i as f64 / steps as f64;
                let beat_phase = (beats * k) % 1.0;
                let e = evaluate_path(k, beats, 1.0, beat_phase, false).unwrap();
                assert!(e > prev, "beats={beats} k={k} e={e} prev={prev}");
                prev = e;
            }
            assert!((prev - 1.0).abs() < 1e-12);
        }

        // amplitude = 0 must ignore beat_phase completely.
        for k in [0.0, 0.25, 0.5, 0.75, 1.0] {
            assert_eq!(
                evaluate_path(k, 12.0, 0.0, 0.0, false).unwrap(),
                evaluate_path(k, 12.0, 0.0, 0.37, false).unwrap()
            );
        }
    }

    #[test]
    fn ken_burns_window_keeps_salient_rect_in_view_and_stays_in_unit_square() {
        let rect = SalientRect {
            x0: 0.58,
            y0: 0.18,
            x1: 0.82,
            y1: 0.44,
        };
        let cfg = SlideConfig {
            photo_width: 3000,
            photo_height: 2000,
            orientation: ExifOrientation::Normal,
            frame_aspect: 16.0 / 9.0,
            fit: FitMode::Cover,
            direction: KenBurnsDirection::ZoomIn,
            salient_rect: rect,
            motion: 1.0,
            amplitude: 0.0,
            beats: 16.0,
            pan_bias: [0.0, 0.0],
            reduce_motion: false,
        };
        for dir in [
            KenBurnsDirection::ZoomIn,
            KenBurnsDirection::ZoomOut,
            KenBurnsDirection::PanForward,
            KenBurnsDirection::PanReverse,
        ] {
            let c = SlideConfig {
                direction: dir,
                pan_bias: deterministic_pan_bias(42),
                ..cfg
            };
            for step in 0..=10 {
                let w = evaluate_window(&c, step as f64 / 10.0, 0.25).unwrap();
                let [u0, v0, u1, v1] = w.uv_bounds();
                assert!(u0 >= -1e-9 && v0 >= -1e-9 && u1 <= 1.0 + 1e-9 && v1 <= 1.0 + 1e-9);
                assert!(u0 <= rect.x0 + 1e-9 && u1 >= rect.x1 - 1e-9);
                assert!(v0 <= rect.y0 + 1e-9 && v1 >= rect.y1 - 1e-9);
            }
        }
    }

    #[test]
    fn reduce_motion_locks_trajectory_and_falls_back_to_safe_dissolve() {
        let cfg = SlideConfig {
            motion: 1.0,
            amplitude: 1.0,
            pan_bias: [0.6, -0.4],
            reduce_motion: true,
            ..SlideConfig::default()
        };
        let w0 = evaluate_window(&cfg, 0.0, 0.1).unwrap();
        let w1 = evaluate_window(&cfg, 0.5, 0.7).unwrap();
        let w2 = evaluate_window(&cfg, 1.0, 0.9).unwrap();
        assert_eq!(w0.uv_bounds(), w1.uv_bounds());
        assert_eq!(w1.uv_bounds(), w2.uv_bounds());
        assert_eq!(w0.zoom, 1.0);
        assert_eq!(w1.zoom, 1.0);
        assert_eq!(w2.zoom, 1.0);

        let tr = TransitionConfig {
            style: TransitionStyle::BlurDissolve,
            duration_seconds: 1.8,
            max_blur_radius: 0.5,
            reduce_motion: true,
        };
        let s = evaluate_transition(&tr, 0.5).unwrap();
        assert_eq!(s.effective_style, TransitionStyle::CrossDissolve as u32);
        assert_eq!(s.effective_duration_seconds, REDUCE_MOTION_DISSOLVE_SECONDS);
        assert_eq!(s.outgoing_blur, 0.0);
        assert_eq!(s.incoming_blur, 0.0);
        assert_eq!(s.sweep_glow, 0.0);
        assert!((s.outgoing_opacity + s.incoming_opacity - 1.0).abs() < 1e-12);
    }

    #[test]
    fn transition_curves_hit_exact_endpoints_and_blur_peaks_midway() {
        let cfg = TransitionConfig {
            style: TransitionStyle::BlurDissolve,
            duration_seconds: DEFAULT_BLUR_DISSOLVE_SECONDS,
            max_blur_radius: 0.4,
            reduce_motion: false,
        };
        let start = evaluate_transition(&cfg, 0.0).unwrap();
        assert_eq!(start.eased_progress, 0.0);
        assert_eq!(start.outgoing_opacity, 1.0);
        assert_eq!(start.incoming_opacity, 0.0);
        assert_eq!(start.outgoing_blur, 0.0);
        assert_eq!(start.incoming_blur, 0.0);

        let mid = evaluate_transition(&cfg, 0.5).unwrap();
        assert!((mid.eased_progress - 0.5).abs() < 1e-12);
        assert!(mid.outgoing_blur > 0.25 && mid.incoming_blur > 0.25);

        let end = evaluate_transition(&cfg, 1.0).unwrap();
        assert_eq!(end.eased_progress, 1.0);
        assert_eq!(end.outgoing_opacity, 0.0);
        assert_eq!(end.incoming_opacity, 1.0);
        assert_eq!(end.outgoing_blur, 0.0);
        assert_eq!(end.incoming_blur, 0.0);

        let sweep = TransitionConfig {
            style: TransitionStyle::LightSweep,
            ..cfg
        };
        let sweep_mid = evaluate_transition(&sweep, 0.5).unwrap();
        assert!(sweep_mid.sweep_glow > 0.0 && sweep_mid.sweep_glow <= MAX_LIGHT_SWEEP_ADDED_LUMA);
    }

    #[test]
    fn extreme_portrait_and_panorama_in_cover_mode_still_have_ken_burns_motion() {
        for (pw, ph) in [(750u32, 1000u32), (2000u32, 500u32)] {
            let cfg = SlideConfig {
                photo_width: pw,
                photo_height: ph,
                frame_aspect: 16.0 / 9.0,
                fit: FitMode::Cover,
                direction: KenBurnsDirection::PanForward,
                motion: 1.0,
                ..SlideConfig::default()
            };
            let start = evaluate_window(&cfg, 0.0, 0.0).unwrap();
            let end = evaluate_window(&cfg, 1.0, 0.0).unwrap();
            let moved = (start.center_x - end.center_x).abs() > 1e-3
                || (start.center_y - end.center_y).abs() > 1e-3
                || (start.half_w - end.half_w).abs() > 1e-3;
            assert!(moved, "{pw}x{ph} froze: start={start:?} end={end:?}");
        }
    }
}
