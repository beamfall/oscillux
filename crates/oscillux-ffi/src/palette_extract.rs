// SPDX-License-Identifier: AGPL-3.0-only
//! C interface for album-art contrast-safe palette extraction; no call allocates.

use crate::{buffers, guard, OSCILLUX_ERR_INVALID_ARGUMENT, OSCILLUX_ERR_NULL, OSCILLUX_OK};
use oscillux_core::palette_extract::{
    self, PaletteExtractConfig, Rgb8, BACKDROP_AUTO, BACKDROP_DARK, BACKDROP_LIGHT, MAX_SWATCHES,
};

/// `OSCILLUX_PALETTE_MAX_SWATCHES`.
pub const PALETTE_MAX_SWATCHES: u32 = MAX_SWATCHES as u32;
/// `OSCILLUX_PALETTE_BACKDROP_DARK`.
pub const PALETTE_BACKDROP_DARK: u32 = BACKDROP_DARK;
/// `OSCILLUX_PALETTE_BACKDROP_LIGHT`.
pub const PALETTE_BACKDROP_LIGHT: u32 = BACKDROP_LIGHT;
/// `OSCILLUX_PALETTE_BACKDROP_AUTO`.
pub const PALETTE_BACKDROP_AUTO: u32 = BACKDROP_AUTO;

/// Re-exported `#[repr(C)]` sRGB 8-bit colour (`OscilluxRgb8`).
pub type OscilluxRgb8 = Rgb8;
/// Re-exported `#[repr(C)]` palette swatch (`OscilluxPaletteSwatch`).
pub type OscilluxPaletteSwatch = palette_extract::PaletteSwatch;

/// Configuration for `oscillux_palette_extract`. `struct_size` must be
/// `sizeof(OscilluxPaletteExtractConfig)`.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct OscilluxPaletteExtractConfig {
    /// `sizeof(OscilluxPaletteExtractConfig)`, set by the caller.
    pub struct_size: u32,
    /// `OSCILLUX_PALETTE_BACKDROP_*`.
    pub backdrop_mode: u32,
    /// Maximum swatches in `swatches` (`1..=8`).
    pub max_swatches: u32,
    /// Reserved field; must be `0`.
    pub reserved: u32,
    /// Minimum WCAG 2.1 contrast ratio (`1.0..=21.0`, default `4.5`).
    pub min_contrast: f64,
}

const CONFIG_SIZE: u32 = core::mem::size_of::<OscilluxPaletteExtractConfig>() as u32;

impl Default for OscilluxPaletteExtractConfig {
    fn default() -> Self {
        let d = PaletteExtractConfig::default();
        Self {
            struct_size: CONFIG_SIZE,
            backdrop_mode: d.backdrop_mode,
            max_swatches: d.max_swatches,
            reserved: 0,
            min_contrast: d.min_contrast,
        }
    }
}

/// Output of `oscillux_palette_extract`. `struct_size` must be
/// `sizeof(OscilluxExtractedPalette)` before the call.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct OscilluxExtractedPalette {
    /// `sizeof(OscilluxExtractedPalette)`, set by the caller.
    pub struct_size: u32,
    /// Number of populated entries in `swatches`.
    pub swatch_count: u32,
    /// Dominant artwork colour.
    pub dominant: OscilluxRgb8,
    /// Vibrant accent colour, contrast-adjusted against `backdrop` and `backdrop_secondary`.
    pub accent: OscilluxRgb8,
    /// Primary ambient backdrop colour.
    pub backdrop: OscilluxRgb8,
    /// Secondary ambient backdrop gradient stop.
    pub backdrop_secondary: OscilluxRgb8,
    /// Primary ink colour with guaranteed contrast `>= min_contrast`.
    pub ink: OscilluxRgb8,
    /// Secondary ink colour with guaranteed contrast `>= min_contrast`.
    pub ink_secondary: OscilluxRgb8,
    /// `1` if the generated backdrop is dark, `0` if light.
    pub is_dark_backdrop: u32,
    /// Minimum WCAG contrast ratio of `ink` across `[backdrop, backdrop_secondary]`.
    pub ink_contrast: f32,
    /// Minimum WCAG contrast ratio of `ink_secondary` across `[backdrop, backdrop_secondary]`.
    pub ink_secondary_contrast: f32,
    /// Minimum WCAG contrast ratio of `accent` across `[backdrop, backdrop_secondary]`.
    pub accent_contrast: f32,
    /// Representative swatches sorted by descending weight.
    pub swatches: [OscilluxPaletteSwatch; MAX_SWATCHES],
}

const PALETTE_SIZE: u32 = core::mem::size_of::<OscilluxExtractedPalette>() as u32;

impl Default for OscilluxExtractedPalette {
    fn default() -> Self {
        Self {
            struct_size: PALETTE_SIZE,
            swatch_count: 0,
            dominant: OscilluxRgb8::default(),
            accent: OscilluxRgb8::default(),
            backdrop: OscilluxRgb8::default(),
            backdrop_secondary: OscilluxRgb8::default(),
            ink: OscilluxRgb8::default(),
            ink_secondary: OscilluxRgb8::default(),
            is_dark_backdrop: 1,
            ink_contrast: 0.0,
            ink_secondary_contrast: 0.0,
            accent_contrast: 0.0,
            swatches: [OscilluxPaletteSwatch::default(); MAX_SWATCHES],
        }
    }
}

/// Writes the default palette-extraction configuration to `out`.
///
/// # Safety
/// `out` must be null or valid for a read of `struct_size` and, when matching, one write.
#[no_mangle]
pub unsafe extern "C" fn oscillux_palette_extract_config_default(
    out: *mut OscilluxPaletteExtractConfig,
) -> i32 {
    guard(|| {
        if out.is_null() {
            return OSCILLUX_ERR_NULL;
        }
        if core::ptr::addr_of!((*out).struct_size).read() != CONFIG_SIZE {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        }
        out.write(OscilluxPaletteExtractConfig::default());
        OSCILLUX_OK
    })
}

/// Extracts a deterministic, WCAG contrast-safe palette from `byte_len` bytes of sRGB RGBA8
/// pixels (`[R, G, B, A, ...]`) into `out`. Does not allocate.
///
/// # Safety
/// Pointers must be null or valid and aligned for the declared objects/buffers.
/// `out` must have `out->struct_size == sizeof(OscilluxExtractedPalette)` before the call.
#[no_mangle]
pub unsafe extern "C" fn oscillux_palette_extract(
    rgba: *const u8,
    byte_len: usize,
    config: *const OscilluxPaletteExtractConfig,
    out: *mut OscilluxExtractedPalette,
) -> i32 {
    guard(|| {
        if config.is_null() || out.is_null() {
            return OSCILLUX_ERR_NULL;
        }
        if core::ptr::addr_of!((*config).struct_size).read() != CONFIG_SIZE {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        }
        let config = &*config;
        if config.reserved != 0 {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        }
        if core::ptr::addr_of!((*out).struct_size).read() != PALETTE_SIZE {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        }
        let pixels = match buffers::input(rgba, byte_len) {
            Ok(p) => p,
            Err(code) => return code,
        };
        let core_cfg = PaletteExtractConfig {
            backdrop_mode: config.backdrop_mode,
            max_swatches: config.max_swatches,
            min_contrast: config.min_contrast,
        };
        let Ok(pal) = palette_extract::extract_palette(pixels, core_cfg) else {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        };
        out.write(OscilluxExtractedPalette {
            struct_size: PALETTE_SIZE,
            swatch_count: pal.swatch_count,
            dominant: pal.dominant,
            accent: pal.accent,
            backdrop: pal.backdrop,
            backdrop_secondary: pal.backdrop_secondary,
            ink: pal.ink,
            ink_secondary: pal.ink_secondary,
            is_dark_backdrop: u32::from(pal.is_dark_backdrop),
            ink_contrast: pal.ink_contrast,
            ink_secondary_contrast: pal.ink_secondary_contrast,
            accent_contrast: pal.accent_contrast,
            swatches: pal.swatches,
        });
        OSCILLUX_OK
    })
}

/// Computes the WCAG 2.1 contrast ratio (`1.0..=21.0`) between `*a` and `*b` into `*out_ratio`.
///
/// # Safety
/// Pointers must be null or valid and aligned for the declared objects.
#[no_mangle]
pub unsafe extern "C" fn oscillux_palette_contrast_ratio(
    a: *const OscilluxRgb8,
    b: *const OscilluxRgb8,
    out_ratio: *mut f64,
) -> i32 {
    guard(|| {
        let (Some(a), Some(b), Some(out_ratio)) = (a.as_ref(), b.as_ref(), out_ratio.as_mut())
        else {
            return OSCILLUX_ERR_NULL;
        };
        *out_ratio = palette_extract::contrast_ratio(*a, *b);
        OSCILLUX_OK
    })
}
