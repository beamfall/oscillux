// SPDX-License-Identifier: AGPL-3.0-only
//! Album-art contrast-safe palette extraction.
//!
//! Extracts deterministic dominant, accent, ambient backdrop and WCAG 2.1 contrast-safe ink
//! colours from downsampled sRGB RGBA8 pixels using pure integer and `libm` arithmetic with
//! zero heap allocations.

use libm::{fabs, pow, round, sqrt};

/// Maximum number of representative swatches returned in [`ExtractedPalette`].
pub const MAX_SWATCHES: usize = 8;

/// Minimum WCAG 2.1 AA contrast ratio for normal text (`4.5:1`).
pub const MIN_CONTRAST_RATIO: f64 = 4.5;

/// Generate a deep dark ambient backdrop (default).
pub const BACKDROP_DARK: u32 = 0;
/// Generate a soft light ambient backdrop.
pub const BACKDROP_LIGHT: u32 = 1;
/// Choose dark or light ambient backdrop from the image's weighted average luminance.
pub const BACKDROP_AUTO: u32 = 2;

const HIST_SIDE: usize = 8;
const HIST_BINS: usize = HIST_SIDE * HIST_SIDE * HIST_SIDE; // 512
const MAX_SAMPLES: usize = 4096;
const KMEANS_ITERS: usize = 8;
const MERGE_DISTANCE_SQ: f64 = 18.0 * 18.0;

/// An sRGB 8-bit colour (`0..=255` per channel).
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Rgb8 {
    /// Red channel (`0..=255`).
    pub r: u8,
    /// Green channel (`0..=255`).
    pub g: u8,
    /// Blue channel (`0..=255`).
    pub b: u8,
    /// Alpha / padding byte (`255` for opaque extracted colours).
    pub a: u8,
}

impl Rgb8 {
    /// Constructs an opaque [`Rgb8`] colour (`a = 255`).
    #[must_use]
    pub const fn new(r: u8, g: u8, b: u8) -> Self {
        Self { r, g, b, a: 255 }
    }

    /// Packs the colour as `0x00RRGGBB`.
    #[must_use]
    pub const fn to_rgb24(self) -> u32 {
        ((self.r as u32) << 16) | ((self.g as u32) << 8) | (self.b as u32)
    }

    #[inline]
    const fn channels(self) -> [u8; 3] {
        [self.r, self.g, self.b]
    }
}

/// Configuration for [`extract_palette`].
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PaletteExtractConfig {
    /// Ambient backdrop polarity: [`BACKDROP_DARK`], [`BACKDROP_LIGHT`], or [`BACKDROP_AUTO`].
    pub backdrop_mode: u32,
    /// Maximum number of sorted swatches to emit (`1..=8`).
    pub max_swatches: u32,
    /// Minimum WCAG 2.1 contrast ratio guaranteed for `ink`, `ink_secondary` and `accent`
    /// over both `backdrop` and `backdrop_secondary` (`1.0..=21.0`, default `4.5`).
    pub min_contrast: f64,
}

impl Default for PaletteExtractConfig {
    fn default() -> Self {
        Self {
            backdrop_mode: BACKDROP_DARK,
            max_swatches: 6,
            min_contrast: MIN_CONTRAST_RATIO,
        }
    }
}

/// One representative colour swatch from the artwork.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct PaletteSwatch {
    /// Representative sRGB colour of the cluster.
    pub color: Rgb8,
    /// Fraction of alpha-weighted pixels belonging to this cluster (`0.0..=1.0`).
    pub weight: f32,
}

/// Contrast-safe palette extracted from album artwork.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ExtractedPalette {
    /// Number of valid entries in `swatches` (`0..=max_swatches`).
    pub swatch_count: u32,
    /// Primary dominant colour of the artwork.
    pub dominant: Rgb8,
    /// Vibrant accent colour, contrast-adjusted if needed against the ambient backdrop.
    pub accent: Rgb8,
    /// Primary ambient backdrop colour.
    pub backdrop: Rgb8,
    /// Secondary ambient backdrop gradient stop.
    pub backdrop_secondary: Rgb8,
    /// Primary foreground/ink colour with guaranteed contrast `>= min_contrast`.
    pub ink: Rgb8,
    /// Secondary/muted foreground colour with guaranteed contrast `>= min_contrast`.
    pub ink_secondary: Rgb8,
    /// Whether the generated ambient backdrop is dark (`true`) or light (`false`).
    pub is_dark_backdrop: bool,
    /// Minimum WCAG 2.1 contrast ratio of `ink` across `[backdrop, backdrop_secondary]`.
    pub ink_contrast: f32,
    /// Minimum WCAG 2.1 contrast ratio of `ink_secondary` across `[backdrop, backdrop_secondary]`.
    pub ink_secondary_contrast: f32,
    /// Minimum WCAG 2.1 contrast ratio of `accent` across `[backdrop, backdrop_secondary]`.
    pub accent_contrast: f32,
    /// Representative swatches sorted by descending weight.
    pub swatches: [PaletteSwatch; MAX_SWATCHES],
}

/// Errors returned by [`extract_palette`] and config validation.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PaletteExtractError {
    /// `rgba` byte length was not a multiple of 4.
    InvalidPixelBufferLength,
    /// `backdrop_mode` was not [`BACKDROP_DARK`], [`BACKDROP_LIGHT`], or [`BACKDROP_AUTO`].
    InvalidBackdropMode,
    /// `max_swatches` was outside `1..=MAX_SWATCHES`.
    InvalidMaxSwatches,
    /// `min_contrast` was non-finite or outside `[1.0, 21.0]`.
    InvalidMinContrast,
}

impl PaletteExtractConfig {
    /// Validates every configuration field.
    pub fn validate(&self) -> Result<(), PaletteExtractError> {
        if self.backdrop_mode > BACKDROP_AUTO {
            return Err(PaletteExtractError::InvalidBackdropMode);
        }
        if self.max_swatches == 0 || self.max_swatches as usize > MAX_SWATCHES {
            return Err(PaletteExtractError::InvalidMaxSwatches);
        }
        if !self.min_contrast.is_finite() || self.min_contrast < 1.0 || self.min_contrast > 21.0 {
            return Err(PaletteExtractError::InvalidMinContrast);
        }
        Ok(())
    }
}

/// Converts one 8-bit sRGB channel (`0..=255`) to linear light (`0.0..=1.0`) per IEC 61966-2-1 /
/// WCAG 2.1.
#[must_use]
pub fn srgb_to_linear(channel: u8) -> f64 {
    let cs = f64::from(channel) / 255.0;
    if cs <= 0.04045 {
        cs / 12.92
    } else {
        pow((cs + 0.055) / 1.055, 2.4)
    }
}

/// Converts a linear-light channel (`0.0..=1.0`) back to an 8-bit sRGB channel (`0..=255`).
#[must_use]
pub fn linear_to_srgb_u8(linear: f64) -> u8 {
    let c = linear.clamp(0.0, 1.0);
    let s = if c <= 0.003_130_8 {
        12.92 * c
    } else {
        1.055 * pow(c, 1.0 / 2.4) - 0.055
    };
    round(s.clamp(0.0, 1.0) * 255.0) as u8
}

/// WCAG 2.1 relative luminance (`0.0..=1.0`) of an sRGB colour.
#[must_use]
pub fn relative_luminance(rgb: Rgb8) -> f64 {
    0.2126 * srgb_to_linear(rgb.r) + 0.7152 * srgb_to_linear(rgb.g) + 0.0722 * srgb_to_linear(rgb.b)
}

#[inline]
fn contrast_from_luminances(l1: f64, l2: f64) -> f64 {
    let (hi, lo) = if l1 >= l2 { (l1, l2) } else { (l2, l1) };
    (hi + 0.05) / (lo + 0.05)
}

/// WCAG 2.1 contrast ratio (`1.0..=21.0`) between two sRGB colours.
#[must_use]
pub fn contrast_ratio(a: Rgb8, b: Rgb8) -> f64 {
    contrast_from_luminances(relative_luminance(a), relative_luminance(b))
}

/// Worst-case WCAG 2.1 contrast ratio of `fg` against any point whose luminance lies between
/// `bg1` and `bg2` (inclusive).
#[must_use]
pub fn worst_contrast_over_backdrop(fg: Rgb8, bg1: Rgb8, bg2: Rgb8) -> f64 {
    let lf = relative_luminance(fg);
    let l1 = relative_luminance(bg1);
    let l2 = relative_luminance(bg2);
    let (lo, hi) = if l1 <= l2 { (l1, l2) } else { (l2, l1) };
    if lf >= lo && lf <= hi {
        1.0
    } else {
        contrast_from_luminances(lf, lo).min(contrast_from_luminances(lf, hi))
    }
}

#[derive(Clone, Copy, Default)]
struct HistBin {
    weight: u32,
    r_sum: u32,
    g_sum: u32,
    b_sum: u32,
}

#[derive(Clone, Copy)]
struct ActiveBin {
    bin_idx: u16,
    weight: u32,
    rgb: [f64; 3],
}

#[derive(Clone, Copy, Default)]
struct Cluster {
    rgb: [f64; 3],
    weight: u64,
}

fn perceptual_dist_sq(a: [f64; 3], b: [f64; 3]) -> f64 {
    let rmean = 0.5 * (a[0] + b[0]);
    let dr = a[0] - b[0];
    let dg = a[1] - b[1];
    let db = a[2] - b[2];
    (2.0 + rmean / 256.0) * dr * dr + 4.0 * dg * dg + (2.0 + (255.0 - rmean) / 256.0) * db * db
}

fn rgb_to_hsl(rgb: Rgb8) -> (f64, f64, f64) {
    let r = f64::from(rgb.r) / 255.0;
    let g = f64::from(rgb.g) / 255.0;
    let b = f64::from(rgb.b) / 255.0;
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let l = 0.5 * (max + min);
    let d = max - min;
    if d <= 1e-9 {
        return (0.0, 0.0, l);
    }
    let s = if l > 0.5 {
        d / (2.0 - max - min)
    } else {
        d / (max + min)
    };
    let mut h = if (max - r).abs() <= 1e-9 {
        (g - b) / d + if g < b { 6.0 } else { 0.0 }
    } else if (max - g).abs() <= 1e-9 {
        (b - r) / d + 2.0
    } else {
        (r - g) / d + 4.0
    };
    h *= 60.0;
    (h, s, l)
}

fn hue_to_rgb(p: f64, q: f64, mut t: f64) -> f64 {
    if t < 0.0 {
        t += 1.0;
    }
    if t > 1.0 {
        t -= 1.0;
    }
    if t < 1.0 / 6.0 {
        p + (q - p) * 6.0 * t
    } else if t < 0.5 {
        q
    } else if t < 2.0 / 3.0 {
        p + (q - p) * (2.0 / 3.0 - t) * 6.0
    } else {
        p
    }
}

fn hsl_to_rgb(h: f64, s: f64, l: f64) -> Rgb8 {
    let s = s.clamp(0.0, 1.0);
    let l = l.clamp(0.0, 1.0);
    if s <= 1e-9 {
        let v = round(l * 255.0) as u8;
        return Rgb8::new(v, v, v);
    }
    let hn = ((h % 360.0) + 360.0) % 360.0 / 360.0;
    let q = if l < 0.5 {
        l * (1.0 + s)
    } else {
        l + s - l * s
    };
    let p = 2.0 * l - q;
    let r = round(hue_to_rgb(p, q, hn + 1.0 / 3.0).clamp(0.0, 1.0) * 255.0) as u8;
    let g = round(hue_to_rgb(p, q, hn).clamp(0.0, 1.0) * 255.0) as u8;
    let b = round(hue_to_rgb(p, q, hn - 1.0 / 3.0).clamp(0.0, 1.0) * 255.0) as u8;
    Rgb8::new(r, g, b)
}

fn rgb_from_f64(rgb: [f64; 3]) -> Rgb8 {
    Rgb8::new(
        round(rgb[0].clamp(0.0, 255.0)) as u8,
        round(rgb[1].clamp(0.0, 255.0)) as u8,
        round(rgb[2].clamp(0.0, 255.0)) as u8,
    )
}

fn linear_mix_srgb(a: Rgb8, b: Rgb8, t: f64) -> Rgb8 {
    let t = t.clamp(0.0, 1.0);
    let la = [
        srgb_to_linear(a.r),
        srgb_to_linear(a.g),
        srgb_to_linear(a.b),
    ];
    let lb = [
        srgb_to_linear(b.r),
        srgb_to_linear(b.g),
        srgb_to_linear(b.b),
    ];
    Rgb8::new(
        linear_to_srgb_u8(la[0] + (lb[0] - la[0]) * t),
        linear_to_srgb_u8(la[1] + (lb[1] - la[1]) * t),
        linear_to_srgb_u8(la[2] + (lb[2] - la[2]) * t),
    )
}

fn scale_linear_to_luminance_range(rgb: Rgb8, min_l: f64, max_l: f64) -> Rgb8 {
    let mut lin = [
        srgb_to_linear(rgb.r),
        srgb_to_linear(rgb.g),
        srgb_to_linear(rgb.b),
    ];
    let l = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
    if l > max_l {
        if max_l <= 0.0 {
            return Rgb8::new(0, 0, 0);
        }
        let scale = max_l / l;
        lin = [lin[0] * scale, lin[1] * scale, lin[2] * scale];
    } else if l < min_l {
        if min_l >= 1.0 {
            return Rgb8::new(255, 255, 255);
        }
        if l <= 1e-6 {
            // Neutral ramp when input is near-black so hue isn't amplified from quantization noise.
            lin = [min_l, min_l, min_l];
        } else {
            let t = ((min_l - l) / (1.0 - l)).clamp(0.0, 1.0);
            lin = [
                lin[0] + (1.0 - lin[0]) * t,
                lin[1] + (1.0 - lin[1]) * t,
                lin[2] + (1.0 - lin[2]) * t,
            ];
        }
    }
    let mut out = Rgb8::new(
        linear_to_srgb_u8(lin[0]),
        linear_to_srgb_u8(lin[1]),
        linear_to_srgb_u8(lin[2]),
    );
    // Correct 1-ULP quantization drift past max_l or below min_l.
    while relative_luminance(out) > max_l && (out.r > 0 || out.g > 0 || out.b > 0) {
        out.r = out.r.saturating_sub(1);
        out.g = out.g.saturating_sub(1);
        out.b = out.b.saturating_sub(1);
    }
    while relative_luminance(out) < min_l && (out.r < 255 || out.g < 255 || out.b < 255) {
        let next = Rgb8::new(
            out.r.saturating_add(1),
            out.g.saturating_add(1),
            out.b.saturating_add(1),
        );
        if relative_luminance(next) > max_l {
            break;
        }
        out = next;
    }
    out
}

fn ensure_contrast(
    candidate: Rgb8,
    bg1: Rgb8,
    bg2: Rgb8,
    is_dark_bg: bool,
    min_contrast: f64,
) -> Rgb8 {
    let target = if min_contrast >= 21.0 {
        21.0
    } else {
        // Add tiny guard so f32 rounding of the reported ratio still meets min_contrast as f32.
        min_contrast + 1e-4
    };
    let meets = |c: Rgb8| worst_contrast_over_backdrop(c, bg1, bg2) >= target.min(21.0);
    if meets(candidate) {
        return candidate;
    }
    let endpoint = if is_dark_bg {
        Rgb8::new(255, 255, 255)
    } else {
        Rgb8::new(0, 0, 0)
    };
    let mut lo = 0.0_f64;
    let mut hi = 1.0_f64;
    for _ in 0..24 {
        let mid = 0.5 * (lo + hi);
        let probe = linear_mix_srgb(candidate, endpoint, mid);
        if meets(probe) {
            hi = mid;
        } else {
            lo = mid;
        }
    }
    let mut out = linear_mix_srgb(candidate, endpoint, hi);
    // Guard against integer quantization step slightly undershooting target.
    while !meets(out) && out != endpoint {
        if is_dark_bg {
            out.r = out.r.saturating_add(1);
            out.g = out.g.saturating_add(1);
            out.b = out.b.saturating_add(1);
        } else {
            out.r = out.r.saturating_sub(1);
            out.g = out.g.saturating_sub(1);
            out.b = out.b.saturating_sub(1);
        }
    }
    out
}

fn default_palette(config: PaletteExtractConfig) -> ExtractedPalette {
    let is_dark = config.backdrop_mode != BACKDROP_LIGHT;
    let min_c = config.min_contrast;
    let (dominant, accent_seed, bg1_seed, bg2_seed) = if is_dark {
        (
            Rgb8::new(28, 32, 44),
            Rgb8::new(112, 168, 255),
            Rgb8::new(14, 16, 24),
            Rgb8::new(22, 26, 38),
        )
    } else {
        (
            Rgb8::new(228, 232, 240),
            Rgb8::new(36, 92, 184),
            Rgb8::new(240, 242, 247),
            Rgb8::new(226, 231, 240),
        )
    };
    let (backdrop, backdrop_secondary) = clamp_backdrop_pair(bg1_seed, bg2_seed, is_dark, min_c);
    let ink_seed = if is_dark {
        Rgb8::new(244, 246, 250)
    } else {
        Rgb8::new(18, 20, 26)
    };
    let ink_sec_seed = if is_dark {
        Rgb8::new(196, 202, 214)
    } else {
        Rgb8::new(62, 68, 82)
    };
    let ink = ensure_contrast(ink_seed, backdrop, backdrop_secondary, is_dark, min_c);
    let ink_secondary = ensure_contrast(ink_sec_seed, backdrop, backdrop_secondary, is_dark, min_c);
    let accent = ensure_contrast(accent_seed, backdrop, backdrop_secondary, is_dark, min_c);
    ExtractedPalette {
        swatch_count: 0,
        dominant,
        accent,
        backdrop,
        backdrop_secondary,
        ink,
        ink_secondary,
        is_dark_backdrop: is_dark,
        ink_contrast: worst_contrast_over_backdrop(ink, backdrop, backdrop_secondary) as f32,
        ink_secondary_contrast: worst_contrast_over_backdrop(
            ink_secondary,
            backdrop,
            backdrop_secondary,
        ) as f32,
        accent_contrast: worst_contrast_over_backdrop(accent, backdrop, backdrop_secondary) as f32,
        swatches: [PaletteSwatch::default(); MAX_SWATCHES],
    }
}

fn clamp_backdrop_pair(
    bg1_seed: Rgb8,
    bg2_seed: Rgb8,
    is_dark: bool,
    min_contrast: f64,
) -> (Rgb8, Rgb8) {
    if is_dark {
        let l_limit = (1.05 / min_contrast - 0.05).max(0.0);
        let l_max = (0.045_f64).min(l_limit * 0.75).max(0.0);
        let l_min = (0.010_f64).min(l_max);
        let b1 = scale_linear_to_luminance_range(bg1_seed, l_min, l_max);
        let b2 = scale_linear_to_luminance_range(bg2_seed, l_min, l_max);
        (b1, b2)
    } else {
        let l_limit = (0.05 * min_contrast - 0.05).clamp(0.0, 1.0);
        let l_min = (0.78_f64)
            .max((l_limit + (1.0 - l_limit) * 0.25).min(1.0))
            .min(1.0);
        let l_max = (0.94_f64).max(l_min);
        let b1 = scale_linear_to_luminance_range(bg1_seed, l_min, l_max);
        let b2 = scale_linear_to_luminance_range(bg2_seed, l_min, l_max);
        (b1, b2)
    }
}

fn median_cut_seed(active: &mut [ActiveBin], max_k: usize) -> ([Cluster; MAX_SWATCHES], usize) {
    let mut boxes: [(usize, usize); MAX_SWATCHES] = [(0, 0); MAX_SWATCHES];
    boxes[0] = (0, active.len());
    let mut box_count = 1usize;

    while box_count < max_k {
        let mut best_box = None;
        let mut best_score = 0.0_f64;
        let mut best_ch = 0usize;

        for (bi, &(start, end)) in boxes.iter().enumerate().take(box_count) {
            if end - start <= 1 {
                continue;
            }
            let mut min_c = [255.0_f64; 3];
            let mut max_c = [0.0_f64; 3];
            let mut w_sum = 0_u64;
            for item in &active[start..end] {
                w_sum += u64::from(item.weight);
                for ch in 0..3 {
                    min_c[ch] = min_c[ch].min(item.rgb[ch]);
                    max_c[ch] = max_c[ch].max(item.rgb[ch]);
                }
            }
            let spans = [
                max_c[0] - min_c[0],
                max_c[1] - min_c[1],
                max_c[2] - min_c[2],
            ];
            let mut ch = 0usize;
            if spans[1] > spans[ch] {
                ch = 1;
            }
            if spans[2] > spans[ch] {
                ch = 2;
            }
            let max_span = spans[ch];
            if max_span <= 0.0 {
                continue;
            }
            let score = (w_sum as f64) * max_span;
            if score > best_score {
                best_score = score;
                best_box = Some(bi);
                best_ch = ch;
            }
        }

        let Some(bi) = best_box else {
            break;
        };
        let (start, end) = boxes[bi];
        active[start..end].sort_unstable_by(|a, b| {
            a.rgb[best_ch]
                .total_cmp(&b.rgb[best_ch])
                .then_with(|| a.bin_idx.cmp(&b.bin_idx))
        });
        let total_w: u64 = active[start..end].iter().map(|b| u64::from(b.weight)).sum();
        let half = total_w / 2;
        let mut acc = 0_u64;
        let mut split = start + 1;
        for (i, item) in active.iter().enumerate().take(end - 1).skip(start) {
            acc += u64::from(item.weight);
            split = i + 1;
            if acc >= half {
                break;
            }
        }
        boxes[bi] = (start, split);
        boxes[box_count] = (split, end);
        box_count += 1;
    }

    let mut clusters = [Cluster::default(); MAX_SWATCHES];
    for (ci, &(start, end)) in boxes.iter().enumerate().take(box_count) {
        let mut w_sum = 0_u64;
        let mut sums = [0.0_f64; 3];
        for item in &active[start..end] {
            let w = f64::from(item.weight);
            w_sum += u64::from(item.weight);
            sums[0] += item.rgb[0] * w;
            sums[1] += item.rgb[1] * w;
            sums[2] += item.rgb[2] * w;
        }
        if w_sum > 0 {
            let wf = w_sum as f64;
            clusters[ci] = Cluster {
                rgb: [sums[0] / wf, sums[1] / wf, sums[2] / wf],
                weight: w_sum,
            };
        }
    }
    (clusters, box_count)
}

fn refine_kmeans(active: &[ActiveBin], clusters: &mut [Cluster; MAX_SWATCHES], k: usize) {
    for _ in 0..KMEANS_ITERS {
        let mut acc_w = [0_u64; MAX_SWATCHES];
        let mut acc_rgb = [[0.0_f64; 3]; MAX_SWATCHES];
        for item in active {
            let mut best_idx = 0usize;
            let mut best_dist = f64::INFINITY;
            for (ci, cl) in clusters.iter().enumerate().take(k) {
                let d = perceptual_dist_sq(item.rgb, cl.rgb);
                if d < best_dist {
                    best_dist = d;
                    best_idx = ci;
                }
            }
            let w = f64::from(item.weight);
            acc_w[best_idx] += u64::from(item.weight);
            acc_rgb[best_idx][0] += item.rgb[0] * w;
            acc_rgb[best_idx][1] += item.rgb[1] * w;
            acc_rgb[best_idx][2] += item.rgb[2] * w;
        }
        for ci in 0..k {
            if acc_w[ci] > 0 {
                let wf = acc_w[ci] as f64;
                clusters[ci].rgb = [
                    acc_rgb[ci][0] / wf,
                    acc_rgb[ci][1] / wf,
                    acc_rgb[ci][2] / wf,
                ];
                clusters[ci].weight = acc_w[ci];
            } else {
                clusters[ci].weight = 0;
            }
        }
    }
}

/// Extracts a deterministic, WCAG contrast-safe palette from sRGB `rgba` pixels (`[R, G, B, A, ...]`).
///
/// Never allocates on the heap. Empty or fully transparent inputs return a deterministic fallback
/// palette whose ink and accent colours still satisfy `config.min_contrast`.
pub fn extract_palette(
    rgba: &[u8],
    config: PaletteExtractConfig,
) -> Result<ExtractedPalette, PaletteExtractError> {
    config.validate()?;
    if rgba.len() % 4 != 0 {
        return Err(PaletteExtractError::InvalidPixelBufferLength);
    }
    let total_pixels = rgba.len() / 4;
    if total_pixels == 0 {
        return Ok(default_palette(config));
    }

    let mut bins = [HistBin::default(); HIST_BINS];
    let sample_count = total_pixels.min(MAX_SAMPLES);
    let mut total_weight = 0_u64;
    let mut weighted_lum_sum = 0.0_f64;

    for i in 0..sample_count {
        let px = if total_pixels <= MAX_SAMPLES {
            i
        } else {
            // 1D golden-ratio Weyl sequence avoids power-of-2 column aliasing (e.g. 512x512..4096x4096).
            let frac = ((i as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15) >> 11) as f64
                * (1.0 / ((1u64 << 53) as f64));
            ((frac * total_pixels as f64) as usize).min(total_pixels - 1)
        };
        let off = px * 4;
        let r = rgba[off];
        let g = rgba[off + 1];
        let b = rgba[off + 2];
        let a = rgba[off + 3];
        if a == 0 {
            continue;
        }
        let w = u32::from(a);
        let idx =
            ((usize::from(r) >> 5) << 6) | ((usize::from(g) >> 5) << 3) | (usize::from(b) >> 5);
        bins[idx].weight += w;
        bins[idx].r_sum += u32::from(r) * w;
        bins[idx].g_sum += u32::from(g) * w;
        bins[idx].b_sum += u32::from(b) * w;
        total_weight += u64::from(w);
        weighted_lum_sum += relative_luminance(Rgb8::new(r, g, b)) * f64::from(w);
    }

    if total_weight == 0 {
        return Ok(default_palette(config));
    }

    let mut active = [ActiveBin {
        bin_idx: 0,
        weight: 0,
        rgb: [0.0; 3],
    }; HIST_BINS];
    let mut active_len = 0usize;
    for (idx, bin) in bins.iter().enumerate() {
        if bin.weight > 0 {
            let wf = f64::from(bin.weight);
            active[active_len] = ActiveBin {
                bin_idx: idx as u16,
                weight: bin.weight,
                rgb: [
                    f64::from(bin.r_sum) / wf,
                    f64::from(bin.g_sum) / wf,
                    f64::from(bin.b_sum) / wf,
                ],
            };
            active_len += 1;
        }
    }

    let (mut clusters, k) = median_cut_seed(&mut active[..active_len], MAX_SWATCHES);
    refine_kmeans(&active[..active_len], &mut clusters, k);

    // Sort descending by weight; break ties deterministically by RGB.
    clusters[..k].sort_unstable_by(|a, b| {
        b.weight.cmp(&a.weight).then_with(|| {
            rgb_from_f64(a.rgb)
                .to_rgb24()
                .cmp(&rgb_from_f64(b.rgb).to_rgb24())
        })
    });

    // Drop empty clusters and merge near-duplicates into the heavier cluster.
    let mut merged = [Cluster::default(); MAX_SWATCHES];
    let mut merged_len = 0usize;
    for cl in clusters.iter().take(k) {
        if cl.weight == 0 {
            continue;
        }
        let mut into = None;
        for (mi, m) in merged.iter().enumerate().take(merged_len) {
            if perceptual_dist_sq(cl.rgb, m.rgb) < MERGE_DISTANCE_SQ {
                into = Some(mi);
                break;
            }
        }
        if let Some(mi) = into {
            let total_w = merged[mi].weight + cl.weight;
            let w1 = merged[mi].weight as f64;
            let w2 = cl.weight as f64;
            let wt = total_w as f64;
            for ch in 0..3 {
                merged[mi].rgb[ch] = (merged[mi].rgb[ch] * w1 + cl.rgb[ch] * w2) / wt;
            }
            merged[mi].weight = total_w;
        } else {
            merged[merged_len] = *cl;
            merged_len += 1;
        }
    }
    merged[..merged_len].sort_unstable_by_key(|a| core::cmp::Reverse(a.weight));

    let swatch_count = merged_len.min(config.max_swatches as usize);
    let mut swatches = [PaletteSwatch::default(); MAX_SWATCHES];
    for i in 0..swatch_count {
        swatches[i] = PaletteSwatch {
            color: rgb_from_f64(merged[i].rgb),
            weight: (merged[i].weight as f64 / total_weight as f64) as f32,
        };
    }

    let dominant = rgb_from_f64(merged[0].rgb);

    // Pick accent swatch by chroma + weight, preferring a distinct vibrant cluster.
    let mut best_accent_idx = 0usize;
    let mut best_accent_score = -1.0_f64;
    let mut max_chroma = 0.0_f64;
    for (i, cl) in merged.iter().enumerate().take(merged_len) {
        let c = rgb_from_f64(cl.rgb);
        let [r, g, b] = c.channels().map(f64::from);
        let chroma = (r.max(g).max(b) - r.min(g).min(b)) / 255.0;
        if chroma > max_chroma {
            max_chroma = chroma;
        }
        let (_, sat, _) = rgb_to_hsl(c);
        let weight_frac = (cl.weight as f64 / total_weight as f64).clamp(0.0, 1.0);
        let mut score = chroma * (0.5 + 0.5 * sat) * (0.35 + 0.65 * sqrt(weight_frac));
        if i > 0 && perceptual_dist_sq(cl.rgb, merged[0].rgb) > 28.0 * 28.0 {
            score *= 1.15;
        }
        if score > best_accent_score {
            best_accent_score = score;
            best_accent_idx = i;
        }
    }
    let accent_raw = rgb_from_f64(merged[best_accent_idx].rgb);

    let avg_lum = weighted_lum_sum / (total_weight as f64);
    let is_dark = match config.backdrop_mode {
        BACKDROP_DARK => true,
        BACKDROP_LIGHT => false,
        _ => avg_lum < 0.55,
    };

    // Ambient backdrop seeds: softened dominant + secondary (or hue-shifted dominant).
    let (dom_h, dom_s, dom_l) = rgb_to_hsl(dominant);
    let neutral_anchor = if is_dark {
        Rgb8::new(22, 24, 30)
    } else {
        Rgb8::new(236, 238, 244)
    };
    let bg1_tinted = if dom_s < 0.08 {
        linear_mix_srgb(dominant, neutral_anchor, 0.4)
    } else {
        let capped_s = dom_s.min(0.68);
        let bg_color = hsl_to_rgb(dom_h, capped_s, dom_l.clamp(0.18, 0.62));
        linear_mix_srgb(bg_color, neutral_anchor, 0.22)
    };
    let bg2_source = if merged_len > 1 && best_accent_idx != 0 {
        accent_raw
    } else if merged_len > 1 {
        rgb_from_f64(merged[1].rgb)
    } else {
        hsl_to_rgb(
            (dom_h + 24.0) % 360.0,
            dom_s.min(0.62),
            dom_l.clamp(0.20, 0.60),
        )
    };
    let (s_h, s_s, s_l) = rgb_to_hsl(bg2_source);
    let bg2_tinted = if s_s < 0.08 {
        linear_mix_srgb(bg2_source, neutral_anchor, 0.45)
    } else {
        let bg2_color = hsl_to_rgb(s_h, s_s.min(0.64), s_l.clamp(0.18, 0.60));
        linear_mix_srgb(bg2_color, neutral_anchor, 0.28)
    };
    let (backdrop, backdrop_secondary) =
        clamp_backdrop_pair(bg1_tinted, bg2_tinted, is_dark, config.min_contrast);

    let (ink_base, ink_sec_base) = if is_dark {
        (Rgb8::new(248, 249, 252), Rgb8::new(200, 206, 218))
    } else {
        (Rgb8::new(14, 16, 22), Rgb8::new(56, 62, 76))
    };
    let dom_tint = if dom_s > 0.08 {
        hsl_to_rgb(dom_h, dom_s.min(0.45), if is_dark { 0.85 } else { 0.22 })
    } else {
        ink_base
    };
    let ink_seed = linear_mix_srgb(ink_base, dom_tint, 0.12);
    let ink_sec_seed = linear_mix_srgb(ink_sec_base, dom_tint, 0.24);

    let accent_seed = if max_chroma < 12.0 / 255.0 {
        if is_dark {
            Rgb8::new(196, 208, 228)
        } else {
            Rgb8::new(48, 68, 108)
        }
    } else {
        let (ah, asat, al) = rgb_to_hsl(accent_raw);
        let lifted_l = if is_dark { al.max(0.56) } else { al.min(0.42) };
        let boosted_s = if fabs(asat) < 0.25 { 0.35 } else { asat };
        hsl_to_rgb(ah, boosted_s, lifted_l)
    };

    let min_c = config.min_contrast;
    let ink = ensure_contrast(ink_seed, backdrop, backdrop_secondary, is_dark, min_c);
    let ink_secondary = ensure_contrast(ink_sec_seed, backdrop, backdrop_secondary, is_dark, min_c);
    let accent = ensure_contrast(accent_seed, backdrop, backdrop_secondary, is_dark, min_c);

    Ok(ExtractedPalette {
        swatch_count: swatch_count as u32,
        dominant,
        accent,
        backdrop,
        backdrop_secondary,
        ink,
        ink_secondary,
        is_dark_backdrop: is_dark,
        ink_contrast: worst_contrast_over_backdrop(ink, backdrop, backdrop_secondary) as f32,
        ink_secondary_contrast: worst_contrast_over_backdrop(
            ink_secondary,
            backdrop,
            backdrop_secondary,
        ) as f32,
        accent_contrast: worst_contrast_over_backdrop(accent, backdrop, backdrop_secondary) as f32,
        swatches,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloc::vec;
    use alloc::vec::Vec;

    fn solid_rgba(r: u8, g: u8, b: u8, a: u8, count: usize) -> Vec<u8> {
        let mut out = Vec::with_capacity(count * 4);
        for _ in 0..count {
            out.extend_from_slice(&[r, g, b, a]);
        }
        out
    }

    fn assert_wcag_safe(pal: &ExtractedPalette, min_ratio: f64) {
        let ink_c = worst_contrast_over_backdrop(pal.ink, pal.backdrop, pal.backdrop_secondary);
        let sec_c =
            worst_contrast_over_backdrop(pal.ink_secondary, pal.backdrop, pal.backdrop_secondary);
        let acc_c = worst_contrast_over_backdrop(pal.accent, pal.backdrop, pal.backdrop_secondary);
        assert!(ink_c >= min_ratio, "ink contrast {ink_c} < {min_ratio}");
        assert!(
            sec_c >= min_ratio,
            "ink_secondary contrast {sec_c} < {min_ratio}"
        );
        assert!(acc_c >= min_ratio, "accent contrast {acc_c} < {min_ratio}");
        assert!(f64::from(pal.ink_contrast) >= min_ratio - 1e-5);
        assert!(f64::from(pal.ink_secondary_contrast) >= min_ratio - 1e-5);
        assert!(f64::from(pal.accent_contrast) >= min_ratio - 1e-5);
    }

    #[test]
    fn empty_and_transparent_inputs_are_wcag_safe() {
        for mode in [BACKDROP_DARK, BACKDROP_LIGHT, BACKDROP_AUTO] {
            let cfg = PaletteExtractConfig {
                backdrop_mode: mode,
                ..Default::default()
            };
            let empty = extract_palette(&[], cfg).unwrap();
            assert_eq!(empty.swatch_count, 0);
            assert_wcag_safe(&empty, 4.5);

            let transparent = solid_rgba(255, 0, 0, 0, 64);
            let trans_pal = extract_palette(&transparent, cfg).unwrap();
            assert_eq!(trans_pal.swatch_count, 0);
            assert_wcag_safe(&trans_pal, 4.5);
        }
    }

    #[test]
    fn validates_inputs_and_configs() {
        assert_eq!(
            extract_palette(&[1, 2, 3], PaletteExtractConfig::default()),
            Err(PaletteExtractError::InvalidPixelBufferLength)
        );
        assert_eq!(
            PaletteExtractConfig {
                backdrop_mode: 9,
                ..Default::default()
            }
            .validate(),
            Err(PaletteExtractError::InvalidBackdropMode)
        );
        assert_eq!(
            PaletteExtractConfig {
                max_swatches: 0,
                ..Default::default()
            }
            .validate(),
            Err(PaletteExtractError::InvalidMaxSwatches)
        );
        assert_eq!(
            PaletteExtractConfig {
                max_swatches: 9,
                ..Default::default()
            }
            .validate(),
            Err(PaletteExtractError::InvalidMaxSwatches)
        );
        for bad in [0.99, 21.1, f64::NAN, f64::INFINITY] {
            assert_eq!(
                PaletteExtractConfig {
                    min_contrast: bad,
                    ..Default::default()
                }
                .validate(),
                Err(PaletteExtractError::InvalidMinContrast)
            );
        }
    }

    #[test]
    fn contrast_ratio_matches_wcag_extremes() {
        let black = Rgb8::new(0, 0, 0);
        let white = Rgb8::new(255, 255, 255);
        assert!((contrast_ratio(black, white) - 21.0).abs() < 1e-9);
        assert!((contrast_ratio(white, white) - 1.0).abs() < 1e-9);
        assert!((contrast_ratio(black, black) - 1.0).abs() < 1e-9);
    }

    #[test]
    fn dominant_and_accent_extracted_from_two_tone_art() {
        // 75% deep teal + 25% vibrant coral
        let mut rgba = solid_rgba(18, 56, 72, 255, 192);
        rgba.extend_from_slice(&solid_rgba(240, 88, 64, 255, 64));

        let pal = extract_palette(&rgba, PaletteExtractConfig::default()).unwrap();
        assert!(pal.swatch_count >= 2);
        assert_eq!(pal.dominant, Rgb8::new(18, 56, 72));
        assert!(pal.accent.r > 200 && pal.accent.r > pal.accent.b);
        assert!(pal.is_dark_backdrop);
        assert_wcag_safe(&pal, 4.5);
    }

    #[test]
    fn light_and_auto_modes_satisfy_contrast_across_pathological_colours() {
        let samples = [
            [0, 0, 0],
            [255, 255, 255],
            [255, 255, 0],
            [0, 255, 255],
            [255, 0, 0],
            [0, 255, 0],
            [0, 0, 255],
            [128, 128, 128],
            [250, 240, 210],
            [24, 12, 36],
        ];
        for [r, g, b] in samples {
            let rgba = solid_rgba(r, g, b, 255, 256);
            for mode in [BACKDROP_DARK, BACKDROP_LIGHT, BACKDROP_AUTO] {
                for min_c in [4.5, 7.0, 12.0, 21.0] {
                    let cfg = PaletteExtractConfig {
                        backdrop_mode: mode,
                        max_swatches: 4,
                        min_contrast: min_c,
                    };
                    let pal = extract_palette(&rgba, cfg).unwrap();
                    assert_wcag_safe(&pal, min_c);
                }
            }
        }
    }

    #[test]
    fn deterministic_on_large_multi_cluster_image() {
        // 128x128 synthetic cover (> MAX_SAMPLES = 4096) with 6 distinct clusters.
        let mut rgba = vec![0u8; 128 * 128 * 4];
        let colors = [
            [24, 34, 68],
            [225, 72, 92],
            [40, 180, 150],
            [245, 200, 75],
            [140, 90, 210],
            [235, 235, 240],
        ];
        for y in 0..128 {
            for x in 0..128 {
                let c = colors[((x / 22) + (y / 32) * 3) % colors.len()];
                let i = (y * 128 + x) * 4;
                rgba[i] = c[0];
                rgba[i + 1] = c[1];
                rgba[i + 2] = c[2];
                rgba[i + 3] = 255;
            }
        }
        let cfg = PaletteExtractConfig::default();
        let a = extract_palette(&rgba, cfg).unwrap();
        let b = extract_palette(&rgba, cfg).unwrap();
        assert_eq!(a, b);
        assert_eq!(a.swatch_count, 6);
        assert_wcag_safe(&a, 4.5);
        // Swatch weights must sum to ~1.0 and be sorted descending.
        let sum: f32 = a.swatches[..a.swatch_count as usize]
            .iter()
            .map(|s| s.weight)
            .sum();
        assert!((sum - 1.0).abs() < 1e-4, "sum={sum}");
        for w in a.swatches[..a.swatch_count as usize].windows(2) {
            assert!(w[0].weight >= w[1].weight);
        }
    }

    #[test]
    fn power_of_two_image_does_not_alias_onto_left_column_and_high_contrast_holds() {
        // 512x512 image where only column x = 0 is bright red and all other 511 columns are blue.
        let mut rgba = vec![0u8; 512 * 512 * 4];
        for y in 0..512 {
            for x in 0..512 {
                let off = (y * 512 + x) * 4;
                if x == 0 {
                    rgba[off] = 240;
                    rgba[off + 1] = 20;
                    rgba[off + 2] = 20;
                } else {
                    rgba[off] = 24;
                    rgba[off + 1] = 72;
                    rgba[off + 2] = 220;
                }
                rgba[off + 3] = 255;
            }
        }
        let pal = extract_palette(&rgba, PaletteExtractConfig::default()).unwrap();
        assert!(
            pal.dominant.b > pal.dominant.r,
            "dominant should be blue, got {:?}",
            pal.dominant
        );

        let cfg = PaletteExtractConfig {
            backdrop_mode: BACKDROP_DARK,
            max_swatches: 4,
            min_contrast: 20.9,
        };
        let high = extract_palette(&rgba, cfg).unwrap();
        assert_wcag_safe(&high, 20.9);
    }
}
