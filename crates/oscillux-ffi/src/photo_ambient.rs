// SPDX-License-Identifier: AGPL-3.0-only
//! C interface for Photo Ambient & Ken Burns framing and transitions; no call allocates.
use crate::{guard, OSCILLUX_ERR_INVALID_ARGUMENT, OSCILLUX_ERR_NULL, OSCILLUX_OK};
use oscillux_core::photo_ambient::{
    evaluate_transition, evaluate_window, ExifOrientation, FitMode, KenBurnsDirection, SalientRect,
    SlideConfig, TransitionConfig, TransitionStyle,
};

/// `OSCILLUX_PHOTO_FIT_COVER`.
pub const FIT_COVER: u32 = FitMode::Cover as u32;
/// `OSCILLUX_PHOTO_FIT_FILL`.
pub const FIT_FILL: u32 = FitMode::Fill as u32;
/// `OSCILLUX_PHOTO_FIT_PAIR`.
pub const FIT_PAIR: u32 = FitMode::Pair as u32;

/// `OSCILLUX_PHOTO_DIR_ZOOM_IN`.
pub const DIR_ZOOM_IN: u32 = KenBurnsDirection::ZoomIn as u32;
/// `OSCILLUX_PHOTO_DIR_ZOOM_OUT`.
pub const DIR_ZOOM_OUT: u32 = KenBurnsDirection::ZoomOut as u32;
/// `OSCILLUX_PHOTO_DIR_PAN_FORWARD`.
pub const DIR_PAN_FORWARD: u32 = KenBurnsDirection::PanForward as u32;
/// `OSCILLUX_PHOTO_DIR_PAN_REVERSE`.
pub const DIR_PAN_REVERSE: u32 = KenBurnsDirection::PanReverse as u32;

/// `OSCILLUX_PHOTO_TRANSITION_CROSS_DISSOLVE`.
pub const TRANSITION_CROSS_DISSOLVE: u32 = TransitionStyle::CrossDissolve as u32;
/// `OSCILLUX_PHOTO_TRANSITION_LIGHT_SWEEP`.
pub const TRANSITION_LIGHT_SWEEP: u32 = TransitionStyle::LightSweep as u32;
/// `OSCILLUX_PHOTO_TRANSITION_IRIS`.
pub const TRANSITION_IRIS: u32 = TransitionStyle::Iris as u32;
/// `OSCILLUX_PHOTO_TRANSITION_BLUR_DISSOLVE`.
pub const TRANSITION_BLUR_DISSOLVE: u32 = TransitionStyle::BlurDissolve as u32;

/// C configuration for one photo slide framing and Ken Burns trajectory.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct OscilluxPhotoSlideConfig {
    /// Size of this struct as declared in `oscillux.h`.
    pub struct_size: u32,
    /// Raw photo width in pixels.
    pub photo_width: u32,
    /// Raw photo height in pixels.
    pub photo_height: u32,
    /// EXIF orientation tag (`1..=8`).
    pub orientation: u32,
    /// `OSCILLUX_PHOTO_FIT_*`.
    pub fit: u32,
    /// `OSCILLUX_PHOTO_DIR_*`.
    pub direction: u32,
    /// `0` or `1` (`reduce_motion`).
    pub reduce_motion: u32,
    /// Must be `0`.
    pub reserved: u32,
    /// Target viewport aspect ratio (`width / height`).
    pub frame_aspect: f64,
    /// Ken Burns depth in `[0, 1]`.
    pub motion: f64,
    /// Tempo coupling depth in `[0, 1]`.
    pub amplitude: f64,
    /// Beats spanned by the slide's screen time (`>= 1`).
    pub beats: f64,
    /// Salient rect min X in display photo UV.
    pub salient_x0: f64,
    /// Salient rect min Y in display photo UV.
    pub salient_y0: f64,
    /// Salient rect max X in display photo UV.
    pub salient_x1: f64,
    /// Salient rect max Y in display photo UV.
    pub salient_y1: f64,
    /// Deterministic pan X bias in `[-1, 1]`.
    pub pan_bias_x: f64,
    /// Deterministic pan Y bias in `[-1, 1]`.
    pub pan_bias_y: f64,
}

/// Released size of [`OscilluxPhotoSlideConfig`].
pub const PHOTO_SLIDE_CONFIG_SIZE: u32 = core::mem::size_of::<OscilluxPhotoSlideConfig>() as u32;

impl Default for OscilluxPhotoSlideConfig {
    fn default() -> Self {
        let c = SlideConfig::default();
        Self {
            struct_size: PHOTO_SLIDE_CONFIG_SIZE,
            photo_width: c.photo_width,
            photo_height: c.photo_height,
            orientation: c.orientation.tag() as u32,
            fit: c.fit as u32,
            direction: c.direction as u32,
            reduce_motion: c.reduce_motion.into(),
            reserved: 0,
            frame_aspect: c.frame_aspect,
            motion: c.motion,
            amplitude: c.amplitude,
            beats: c.beats,
            salient_x0: c.salient_rect.x0,
            salient_y0: c.salient_rect.y0,
            salient_x1: c.salient_rect.x1,
            salient_y1: c.salient_rect.y1,
            pan_bias_x: c.pan_bias[0],
            pan_bias_y: c.pan_bias[1],
        }
    }
}

/// Evaluated Ken Burns framing window in display photo UV (`[0, 1]^2`).
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct OscilluxPhotoWindow {
    /// Window center X in display photo UV.
    pub center_x: f64,
    /// Window center Y in display photo UV.
    pub center_y: f64,
    /// Window half-width in display photo UV.
    pub half_w: f64,
    /// Window half-height in display photo UV.
    pub half_h: f64,
    /// Effective zoom factor relative to the base window.
    pub zoom: f64,
    /// Salient focal point X in normalized viewport `[0, 1]`.
    pub focus_x: f64,
    /// Salient focal point Y in normalized viewport `[0, 1]`.
    pub focus_y: f64,
    /// Effective Ken Burns path progress in `[0, 1]`.
    pub path_progress: f64,
}

/// C configuration for photo transitions.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct OscilluxPhotoTransitionConfig {
    /// Size of this struct as declared in `oscillux.h`.
    pub struct_size: u32,
    /// `OSCILLUX_PHOTO_TRANSITION_*`.
    pub style: u32,
    /// `0` or `1` (`reduce_motion`).
    pub reduce_motion: u32,
    /// Must be `0`.
    pub reserved: u32,
    /// Transition duration in seconds (`> 0`).
    pub duration_seconds: f64,
    /// Peak normalized blur radius (`[0, 1]`) for blur dissolve.
    pub max_blur_radius: f64,
}

/// Released size of [`OscilluxPhotoTransitionConfig`].
pub const PHOTO_TRANSITION_CONFIG_SIZE: u32 =
    core::mem::size_of::<OscilluxPhotoTransitionConfig>() as u32;

impl Default for OscilluxPhotoTransitionConfig {
    fn default() -> Self {
        let c = TransitionConfig::default();
        Self {
            struct_size: PHOTO_TRANSITION_CONFIG_SIZE,
            style: c.style as u32,
            reduce_motion: c.reduce_motion.into(),
            reserved: 0,
            duration_seconds: c.duration_seconds,
            max_blur_radius: c.max_blur_radius,
        }
    }
}

/// Evaluated photo transition curves at one normalized progress value.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct OscilluxPhotoTransitionSample {
    /// Effective `OSCILLUX_PHOTO_TRANSITION_*` after `reduce_motion` fallback.
    pub effective_style: u32,
    /// Always `0`.
    pub reserved: u32,
    /// Effective transition duration in seconds.
    pub effective_duration_seconds: f64,
    /// Smoothstep-eased progress in `[0, 1]`.
    pub eased_progress: f64,
    /// Outgoing slide opacity (`1 - eased_progress`).
    pub outgoing_opacity: f64,
    /// Incoming slide opacity (`eased_progress`).
    pub incoming_opacity: f64,
    /// Outgoing normalized blur radius.
    pub outgoing_blur: f64,
    /// Incoming normalized blur radius.
    pub incoming_blur: f64,
    /// Normalized light-sweep front position.
    pub sweep_position: f64,
    /// Bounded light-sweep band intensity.
    pub sweep_glow: f64,
    /// Iris aperture progress in `[0, 1]`.
    pub iris_progress: f64,
}

fn flag(v: u32) -> Result<bool, i32> {
    match v {
        0 => Ok(false),
        1 => Ok(true),
        _ => Err(OSCILLUX_ERR_INVALID_ARGUMENT),
    }
}

impl OscilluxPhotoSlideConfig {
    fn core_config(&self) -> Result<SlideConfig, i32> {
        if self.struct_size != PHOTO_SLIDE_CONFIG_SIZE || self.reserved != 0 {
            return Err(OSCILLUX_ERR_INVALID_ARGUMENT);
        }
        let orientation = u8::try_from(self.orientation)
            .ok()
            .and_then(|t| ExifOrientation::from_tag(t).ok())
            .ok_or(OSCILLUX_ERR_INVALID_ARGUMENT)?;
        let fit = FitMode::from_u32(self.fit).map_err(|_| OSCILLUX_ERR_INVALID_ARGUMENT)?;
        let direction = KenBurnsDirection::from_u32(self.direction)
            .map_err(|_| OSCILLUX_ERR_INVALID_ARGUMENT)?;
        let cfg = SlideConfig {
            photo_width: self.photo_width,
            photo_height: self.photo_height,
            orientation,
            frame_aspect: self.frame_aspect,
            fit,
            direction,
            salient_rect: SalientRect {
                x0: self.salient_x0,
                y0: self.salient_y0,
                x1: self.salient_x1,
                y1: self.salient_y1,
            },
            motion: self.motion,
            amplitude: self.amplitude,
            beats: self.beats,
            pan_bias: [self.pan_bias_x, self.pan_bias_y],
            reduce_motion: flag(self.reduce_motion)?,
        };
        cfg.validate().map_err(|_| OSCILLUX_ERR_INVALID_ARGUMENT)?;
        Ok(cfg)
    }
}

impl OscilluxPhotoTransitionConfig {
    fn core_config(&self) -> Result<TransitionConfig, i32> {
        if self.struct_size != PHOTO_TRANSITION_CONFIG_SIZE || self.reserved != 0 {
            return Err(OSCILLUX_ERR_INVALID_ARGUMENT);
        }
        let style =
            TransitionStyle::from_u32(self.style).map_err(|_| OSCILLUX_ERR_INVALID_ARGUMENT)?;
        let cfg = TransitionConfig {
            style,
            duration_seconds: self.duration_seconds,
            max_blur_radius: self.max_blur_radius,
            reduce_motion: flag(self.reduce_motion)?,
        };
        cfg.validate().map_err(|_| OSCILLUX_ERR_INVALID_ARGUMENT)?;
        Ok(cfg)
    }
}

/// Writes default slide framing settings; `out->struct_size` must hold [`PHOTO_SLIDE_CONFIG_SIZE`].
///
/// # Safety
/// `out` must be null or valid and aligned for reads and writes of `struct_size` bytes.
#[no_mangle]
pub unsafe extern "C" fn oscillux_photo_slide_config_default(
    out: *mut OscilluxPhotoSlideConfig,
) -> i32 {
    guard(|| {
        if out.is_null() {
            return OSCILLUX_ERR_NULL;
        }
        if core::ptr::addr_of!((*out).struct_size).read() != PHOTO_SLIDE_CONFIG_SIZE {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        }
        out.write(OscilluxPhotoSlideConfig::default());
        OSCILLUX_OK
    })
}

/// Evaluates the Ken Burns window at `progress` (`[0, 1]`) and `beat_phase` (`[0, 1)`).
///
/// # Safety
/// Pointers must be null or valid and aligned for their declared structs.
#[no_mangle]
pub unsafe extern "C" fn oscillux_photo_evaluate_window(
    config: *const OscilluxPhotoSlideConfig,
    progress: f64,
    beat_phase: f64,
    out: *mut OscilluxPhotoWindow,
) -> i32 {
    guard(|| {
        let Some(out) = out.as_mut() else {
            return OSCILLUX_ERR_NULL;
        };
        if config.is_null() {
            return OSCILLUX_ERR_NULL;
        }
        if core::ptr::addr_of!((*config).struct_size).read() != PHOTO_SLIDE_CONFIG_SIZE {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        }
        let cfg = match (*config).core_config() {
            Ok(c) => c,
            Err(status) => return status,
        };
        match evaluate_window(&cfg, progress, beat_phase) {
            Ok(w) => {
                *out = OscilluxPhotoWindow {
                    center_x: w.center_x,
                    center_y: w.center_y,
                    half_w: w.half_w,
                    half_h: w.half_h,
                    zoom: w.zoom,
                    focus_x: w.focus_x,
                    focus_y: w.focus_y,
                    path_progress: w.path_progress,
                };
                OSCILLUX_OK
            }
            Err(_) => OSCILLUX_ERR_INVALID_ARGUMENT,
        }
    })
}

/// Writes default transition config; `out->struct_size` must hold [`PHOTO_TRANSITION_CONFIG_SIZE`].
///
/// # Safety
/// `out` must be null or valid and aligned for reads and writes of `struct_size` bytes.
#[no_mangle]
pub unsafe extern "C" fn oscillux_photo_transition_config_default(
    out: *mut OscilluxPhotoTransitionConfig,
) -> i32 {
    guard(|| {
        if out.is_null() {
            return OSCILLUX_ERR_NULL;
        }
        if core::ptr::addr_of!((*out).struct_size).read() != PHOTO_TRANSITION_CONFIG_SIZE {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        }
        out.write(OscilluxPhotoTransitionConfig::default());
        OSCILLUX_OK
    })
}

/// Evaluates photo transition curves at `raw_progress`.
///
/// # Safety
/// Pointers must be null or valid and aligned for their declared structs.
#[no_mangle]
pub unsafe extern "C" fn oscillux_photo_evaluate_transition(
    config: *const OscilluxPhotoTransitionConfig,
    raw_progress: f64,
    out: *mut OscilluxPhotoTransitionSample,
) -> i32 {
    guard(|| {
        let Some(out) = out.as_mut() else {
            return OSCILLUX_ERR_NULL;
        };
        if config.is_null() {
            return OSCILLUX_ERR_NULL;
        }
        if core::ptr::addr_of!((*config).struct_size).read() != PHOTO_TRANSITION_CONFIG_SIZE {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        }
        let cfg = match (*config).core_config() {
            Ok(c) => c,
            Err(status) => return status,
        };
        match evaluate_transition(&cfg, raw_progress) {
            Ok(s) => {
                *out = OscilluxPhotoTransitionSample {
                    effective_style: s.effective_style,
                    reserved: 0,
                    effective_duration_seconds: s.effective_duration_seconds,
                    eased_progress: s.eased_progress,
                    outgoing_opacity: s.outgoing_opacity,
                    incoming_opacity: s.incoming_opacity,
                    outgoing_blur: s.outgoing_blur,
                    incoming_blur: s.incoming_blur,
                    sweep_position: s.sweep_position,
                    sweep_glow: s.sweep_glow,
                    iris_progress: s.iris_progress,
                };
                OSCILLUX_OK
            }
            Err(_) => OSCILLUX_ERR_INVALID_ARGUMENT,
        }
    })
}

/// Writes display aspect ratio (`display_width / display_height`) for EXIF `orientation` (`1..=8`).
///
/// # Safety
/// `out_aspect` must be null or valid and aligned for one `f64` write.
#[no_mangle]
pub unsafe extern "C" fn oscillux_photo_display_aspect(
    orientation: u32,
    raw_width: u32,
    raw_height: u32,
    out_aspect: *mut f64,
) -> i32 {
    guard(|| {
        let Some(out_aspect) = out_aspect.as_mut() else {
            return OSCILLUX_ERR_NULL;
        };
        let Some(orient) = u8::try_from(orientation)
            .ok()
            .and_then(|t| ExifOrientation::from_tag(t).ok())
        else {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        };
        match orient.display_aspect(raw_width, raw_height) {
            Ok(aspect) => {
                *out_aspect = aspect;
                OSCILLUX_OK
            }
            Err(_) => OSCILLUX_ERR_INVALID_ARGUMENT,
        }
    })
}
