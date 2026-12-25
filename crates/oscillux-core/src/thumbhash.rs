// SPDX-License-Identifier: AGPL-3.0-only
//! Deterministic ThumbHash encoder/decoder and alpha-premultiplied area downscaler.
//!
//! Produces compact (~21–25 byte) artwork placeholders with approximate aspect ratio and average
//! colour, plus an alpha-safe continuous box downscaler so thumbnails look identical across every
//! host surface without dark fringing around transparent edges.
//!
//! All floating-point operations use `libm` for bit-identical determinism across targets
//! including `wasm32`.

use alloc::vec;
use alloc::vec::Vec;
use core::f32::consts::PI;
use core::fmt;

/// Maximum pixel dimension ThumbHash encodes directly; larger inputs are downscaled first via
/// [`downscale_rgba`].
pub const MAX_THUMBHASH_DIM: u32 = 100;

/// Target longest edge in pixels used by [`thumbhash_to_rgba`].
pub const DEFAULT_DECODE_DIM: u32 = 32;

/// Maximum pixel dimension accepted by [`downscale_rgba`] (destination) and
/// [`thumbhash_to_rgba_with_size`].
pub const MAX_DECODE_DIM: u32 = 4096;

/// Errors returned by ThumbHash encoding, decoding, and RGBA downscaling.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ThumbHashError {
    /// Width or height was zero.
    ZeroDimensions,
    /// Requested width or height exceeded [`MAX_DECODE_DIM`].
    DimensionsTooLarge,
    /// `rgba.len()` did not equal `width * height * 4`, or pixel buffer size overflowed.
    InvalidRgbaLength,
    /// ThumbHash byte slice was shorter than required by its header/channel count.
    InvalidHashLength,
    /// ThumbHash header carried an invalid luminance grid dimension.
    InvalidHashHeader,
}

impl fmt::Display for ThumbHashError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::ZeroDimensions => write!(f, "image dimensions must be non-zero"),
            Self::DimensionsTooLarge => {
                write!(f, "image dimensions exceed maximum of {MAX_DECODE_DIM}")
            }
            Self::InvalidRgbaLength => {
                write!(f, "RGBA byte slice length does not match dimensions")
            }
            Self::InvalidHashLength => write!(f, "ThumbHash byte slice is too short"),
            Self::InvalidHashHeader => write!(f, "ThumbHash header has invalid grid dimensions"),
        }
    }
}

impl core::error::Error for ThumbHashError {}

/// Decoded RGBA8 placeholder image produced by [`thumbhash_to_rgba`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DecodedThumbHash {
    /// Decoded placeholder width in pixels.
    pub width: u32,
    /// Decoded placeholder height in pixels.
    pub height: u32,
    /// Straight (un-premultiplied) RGBA8 pixel buffer (`width * height * 4` bytes).
    pub rgba: Vec<u8>,
}

/// Computes aspect-preserving dimensions that fit inside `max_dimension x max_dimension`.
pub fn fit_dimensions(
    src_width: u32,
    src_height: u32,
    max_dimension: u32,
) -> Result<(u32, u32), ThumbHashError> {
    if src_width == 0 || src_height == 0 || max_dimension == 0 {
        return Err(ThumbHashError::ZeroDimensions);
    }
    if src_width <= max_dimension && src_height <= max_dimension {
        return Ok((src_width, src_height));
    }
    if src_width >= src_height {
        let dst_h =
            (libm::roundf((src_height as f32) * (max_dimension as f32) / (src_width as f32))
                as u32)
                .max(1);
        Ok((max_dimension, dst_h))
    } else {
        let dst_w =
            (libm::roundf((src_width as f32) * (max_dimension as f32) / (src_height as f32))
                as u32)
                .max(1);
        Ok((dst_w, max_dimension))
    }
}

/// Alpha-premultiplied continuous box/area downscaler for straight RGBA8 images.
///
/// Premultiplies RGB by alpha before area averaging and un-premultiplies at the end, avoiding dark
/// halos around transparent or anti-aliased artwork edges.
pub fn downscale_rgba(
    rgba: &[u8],
    src_width: u32,
    src_height: u32,
    dst_width: u32,
    dst_height: u32,
) -> Result<Vec<u8>, ThumbHashError> {
    if src_width == 0 || src_height == 0 || dst_width == 0 || dst_height == 0 {
        return Err(ThumbHashError::ZeroDimensions);
    }
    if dst_width > MAX_DECODE_DIM || dst_height > MAX_DECODE_DIM {
        return Err(ThumbHashError::DimensionsTooLarge);
    }
    let expected = rgba_byte_len(src_width, src_height)?;
    if rgba.len() != expected {
        return Err(ThumbHashError::InvalidRgbaLength);
    }
    if src_width == dst_width && src_height == dst_height {
        return Ok(rgba.to_vec());
    }

    let sw = src_width as usize;
    let sh = src_height as usize;
    let dw = dst_width as usize;
    let dh = dst_height as usize;

    // Stream the horizontal area filter one source row at a time so temporary memory is
    // O(dst_width) rather than O(dst_width * src_height), preventing tiny tall images (e.g.
    // 1x65536 -> 4096x1) from allocating gigabytes of intermediate f64 buffers while keeping
    // output bit-identical to a full two-pass horizontal-then-vertical filter.
    let row_len = dw.checked_mul(4).ok_or(ThumbHashError::InvalidRgbaLength)?;
    let mut cached_row = vec![0.0_f64; row_len];
    let mut cached_sy: Option<usize> = None;
    let mut acc_row = vec![0.0_f64; row_len];

    let x_spans = build_box_spans(sw, dw);
    let y_spans = build_box_spans(sh, dh);
    let out_len = rgba_byte_len(dst_width, dst_height)?;
    let mut out = vec![0_u8; out_len];

    for (dy, y_span) in y_spans.iter().enumerate() {
        acc_row.fill(0.0);
        let mut acc_w = 0.0_f64;

        for (sy, wy) in y_span.iter() {
            if cached_sy != Some(sy) {
                let src_row = &rgba[sy * sw * 4..(sy + 1) * sw * 4];
                for (dx, span) in x_spans.iter().enumerate() {
                    let mut acc_r = 0.0_f64;
                    let mut acc_g = 0.0_f64;
                    let mut acc_b = 0.0_f64;
                    let mut acc_a = 0.0_f64;
                    let mut xw_sum = 0.0_f64;

                    for (sx, wx) in span.iter() {
                        let p = sx * 4;
                        let a = f64::from(src_row[p + 3]) / 255.0;
                        let wa = wx * a;
                        acc_r += wa * (f64::from(src_row[p]) / 255.0);
                        acc_g += wa * (f64::from(src_row[p + 1]) / 255.0);
                        acc_b += wa * (f64::from(src_row[p + 2]) / 255.0);
                        acc_a += wa;
                        xw_sum += wx;
                    }

                    let inv_w = if xw_sum > 0.0 { 1.0 / xw_sum } else { 0.0 };
                    let idx = dx * 4;
                    cached_row[idx] = acc_r * inv_w;
                    cached_row[idx + 1] = acc_g * inv_w;
                    cached_row[idx + 2] = acc_b * inv_w;
                    cached_row[idx + 3] = acc_a * inv_w;
                }
                cached_sy = Some(sy);
            }

            for (acc, &val) in acc_row.iter_mut().zip(cached_row.iter()) {
                *acc += wy * val;
            }
            acc_w += wy;
        }

        let out_row = &mut out[dy * row_len..(dy + 1) * row_len];
        for dx in 0..dw {
            let p = dx * 4;
            let acc_r = acc_row[p];
            let acc_g = acc_row[p + 1];
            let acc_b = acc_row[p + 2];
            let acc_a = acc_row[p + 3];
            let out_a = if acc_w > 0.0 {
                (acc_a / acc_w).clamp(0.0, 1.0)
            } else {
                0.0
            };
            if acc_a > 1e-9 && out_a > 0.0 {
                // Dividing by acc_a cancels acc_w and un-premultiplies in one step.
                let r = (acc_r / acc_a).clamp(0.0, 1.0);
                let g = (acc_g / acc_a).clamp(0.0, 1.0);
                let b = (acc_b / acc_a).clamp(0.0, 1.0);
                out_row[p] = quantize_u8_f64(r);
                out_row[p + 1] = quantize_u8_f64(g);
                out_row[p + 2] = quantize_u8_f64(b);
                out_row[p + 3] = quantize_u8_f64(out_a);
            } else {
                out_row[p] = 0;
                out_row[p + 1] = 0;
                out_row[p + 2] = 0;
                out_row[p + 3] = 0;
            }
        }
    }

    Ok(out)
}

/// Encodes a straight RGBA8 image into a compact (~21–25 byte) ThumbHash.
///
/// Images larger than `100 x 100` are automatically downscaled via [`downscale_rgba`] while
/// preserving aspect ratio.
pub fn rgba_to_thumbhash(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, ThumbHashError> {
    if width == 0 || height == 0 {
        return Err(ThumbHashError::ZeroDimensions);
    }
    let expected = rgba_byte_len(width, height)?;
    if rgba.len() != expected {
        return Err(ThumbHashError::InvalidRgbaLength);
    }

    let (w, h, scaled_buf);
    let pixels: &[u8] = if width > MAX_THUMBHASH_DIM || height > MAX_THUMBHASH_DIM {
        let (tw, th) = fit_dimensions(width, height, MAX_THUMBHASH_DIM)?;
        scaled_buf = downscale_rgba(rgba, width, height, tw, th)?;
        w = tw as usize;
        h = th as usize;
        &scaled_buf
    } else {
        w = width as usize;
        h = height as usize;
        rgba
    };

    Ok(encode_small_rgba(w, h, pixels))
}

/// Decodes a ThumbHash into an approximate-aspect-ratio straight RGBA8 placeholder.
pub fn thumbhash_to_rgba(hash: &[u8]) -> Result<DecodedThumbHash, ThumbHashError> {
    let ratio = thumbhash_to_approximate_aspect_ratio(hash)?;
    let (w, h) = if ratio > 1.0 {
        (
            DEFAULT_DECODE_DIM,
            (libm::roundf(DEFAULT_DECODE_DIM as f32 / ratio) as u32).max(1),
        )
    } else {
        (
            (libm::roundf(DEFAULT_DECODE_DIM as f32 * ratio) as u32).max(1),
            DEFAULT_DECODE_DIM,
        )
    };
    let rgba = thumbhash_to_rgba_with_size(hash, w, h)?;
    Ok(DecodedThumbHash {
        width: w,
        height: h,
        rgba,
    })
}

/// Decodes a ThumbHash directly at the requested `width x height` RGBA8 dimensions.
pub fn thumbhash_to_rgba_with_size(
    hash: &[u8],
    width: u32,
    height: u32,
) -> Result<Vec<u8>, ThumbHashError> {
    if width == 0 || height == 0 {
        return Err(ThumbHashError::ZeroDimensions);
    }
    if width > MAX_DECODE_DIM || height > MAX_DECODE_DIM {
        return Err(ThumbHashError::DimensionsTooLarge);
    }
    let header = parse_hash_header(hash)?;
    let out_len = rgba_byte_len(width, height)?;

    let mut ac_index = 0usize;
    let ac_start = if header.has_alpha { 6 } else { 5 };
    let l_ac = decode_ac_channel(
        hash,
        ac_start,
        &mut ac_index,
        header.lx,
        header.ly,
        header.l_scale,
    );
    let p_ac = decode_ac_channel(hash, ac_start, &mut ac_index, 3, 3, header.p_scale);
    let q_ac = decode_ac_channel(hash, ac_start, &mut ac_index, 3, 3, header.q_scale);
    let a_ac = if header.has_alpha {
        Some(decode_ac_channel(
            hash,
            ac_start,
            &mut ac_index,
            5,
            5,
            header.a_scale,
        ))
    } else {
        None
    };

    let w = width as usize;
    let h = height as usize;
    let nx_max = header.lx.max(5);
    let ny_max = header.ly.max(5);

    let mut fx_table = vec![0.0_f32; w * nx_max];
    for x in 0..w {
        let base = x * nx_max;
        for cx in 0..nx_max {
            let scale = if cx > 0 { 2.0 } else { 1.0 };
            fx_table[base + cx] =
                libm::cosf(PI / (w as f32) * (x as f32 + 0.5) * (cx as f32)) * scale;
        }
    }
    let mut fy_table = vec![0.0_f32; h * ny_max];
    for y in 0..h {
        let base = y * ny_max;
        for cy in 0..ny_max {
            let scale = if cy > 0 { 2.0 } else { 1.0 };
            fy_table[base + cy] =
                libm::cosf(PI / (h as f32) * (y as f32 + 0.5) * (cy as f32)) * scale;
        }
    }

    let mut rgba = vec![0_u8; out_len];
    for y in 0..h {
        let fy = &fy_table[y * ny_max..(y + 1) * ny_max];
        for x in 0..w {
            let fx = &fx_table[x * nx_max..(x + 1) * nx_max];
            let l = header.l_dc + eval_ac(header.lx, header.ly, &l_ac, fx, fy);
            let p = header.p_dc + eval_ac(3, 3, &p_ac, fx, fy);
            let q = header.q_dc + eval_ac(3, 3, &q_ac, fx, fy);
            let a = match &a_ac {
                Some(ac) => header.a_dc + eval_ac(5, 5, ac, fx, fy),
                None => 1.0,
            };

            let (r, g, b) = lpq_to_rgb(l, p, q);
            let idx = (y * w + x) * 4;
            rgba[idx] = quantize_u8_f32(r);
            rgba[idx + 1] = quantize_u8_f32(g);
            rgba[idx + 2] = quantize_u8_f32(b);
            rgba[idx + 3] = quantize_u8_f32(a);
        }
    }

    Ok(rgba)
}

/// Extracts the approximate width-to-height aspect ratio encoded in a ThumbHash.
pub fn thumbhash_to_approximate_aspect_ratio(hash: &[u8]) -> Result<f32, ThumbHashError> {
    let header = parse_hash_header(hash)?;
    Ok((header.aspect_lx as f32) / (header.aspect_ly as f32))
}

/// Extracts the average straight RGBA8 color from a ThumbHash's DC components.
pub fn thumbhash_to_average_rgba(hash: &[u8]) -> Result<[u8; 4], ThumbHashError> {
    let header = parse_hash_header(hash)?;
    let (r, g, b) = lpq_to_rgb(header.l_dc, header.p_dc, header.q_dc);
    Ok([
        quantize_u8_f32(r),
        quantize_u8_f32(g),
        quantize_u8_f32(b),
        quantize_u8_f32(header.a_dc),
    ])
}

// ================================================================================================
// Internal ThumbHash Implementation
// ================================================================================================

struct HashHeader {
    l_dc: f32,
    p_dc: f32,
    q_dc: f32,
    l_scale: f32,
    p_scale: f32,
    q_scale: f32,
    a_dc: f32,
    a_scale: f32,
    has_alpha: bool,
    lx: usize,
    ly: usize,
    aspect_lx: usize,
    aspect_ly: usize,
}

fn parse_hash_header(hash: &[u8]) -> Result<HashHeader, ThumbHashError> {
    if hash.len() < 5 {
        return Err(ThumbHashError::InvalidHashLength);
    }
    let header24 = u32::from(hash[0]) | (u32::from(hash[1]) << 8) | (u32::from(hash[2]) << 16);
    let header16 = u16::from(hash[3]) | (u16::from(hash[4]) << 8);

    let has_alpha = (header24 >> 23) != 0;
    if has_alpha && hash.len() < 6 {
        return Err(ThumbHashError::InvalidHashLength);
    }

    let is_landscape = (header16 >> 15) != 0;
    let l_max = if has_alpha { 5usize } else { 7usize };
    let l_min = usize::from(header16 & 7);
    if l_min == 0 || l_min > l_max {
        return Err(ThumbHashError::InvalidHashHeader);
    }

    let aspect_lx = if is_landscape { l_max } else { l_min };
    let aspect_ly = if is_landscape { l_min } else { l_max };
    let lx = aspect_lx.max(3);
    let ly = aspect_ly.max(3);

    let ac_count = ac_coeff_count(lx, ly)
        + ac_coeff_count(3, 3) * 2
        + if has_alpha { ac_coeff_count(5, 5) } else { 0 };
    let ac_start = if has_alpha { 6 } else { 5 };
    let needed_bytes = ac_start + ac_count.div_ceil(2);
    if hash.len() < needed_bytes {
        return Err(ThumbHashError::InvalidHashLength);
    }

    let l_dc = (header24 & 63) as f32 / 63.0;
    let p_dc = ((header24 >> 6) & 63) as f32 / 31.5 - 1.0;
    let q_dc = ((header24 >> 12) & 63) as f32 / 31.5 - 1.0;
    let l_scale = ((header24 >> 18) & 31) as f32 / 31.0;

    let p_scale = ((header16 >> 3) & 63) as f32 / 63.0 * 1.25;
    let q_scale = ((header16 >> 9) & 63) as f32 / 63.0 * 1.25;

    let (a_dc, a_scale) = if has_alpha {
        (
            f32::from(hash[5] & 15) / 15.0,
            f32::from(hash[5] >> 4) / 15.0,
        )
    } else {
        (1.0, 0.0)
    };

    Ok(HashHeader {
        l_dc,
        p_dc,
        q_dc,
        l_scale,
        p_scale,
        q_scale,
        a_dc,
        a_scale,
        has_alpha,
        lx,
        ly,
        aspect_lx,
        aspect_ly,
    })
}

fn encode_small_rgba(w: usize, h: usize, rgba: &[u8]) -> Vec<u8> {
    let pixel_count = w * h;
    let mut avg_r = 0.0_f32;
    let mut avg_g = 0.0_f32;
    let mut avg_b = 0.0_f32;
    let mut avg_a = 0.0_f32;

    for px in rgba.chunks_exact(4) {
        let alpha = f32::from(px[3]) / 255.0;
        avg_r += alpha / 255.0 * f32::from(px[0]);
        avg_g += alpha / 255.0 * f32::from(px[1]);
        avg_b += alpha / 255.0 * f32::from(px[2]);
        avg_a += alpha;
    }
    if avg_a > 0.0 {
        avg_r /= avg_a;
        avg_g /= avg_a;
        avg_b /= avg_a;
    }

    let has_alpha = avg_a < (pixel_count as f32);
    let l_limit = if has_alpha { 5usize } else { 7usize };
    let max_dim = w.max(h) as f32;
    let lx_raw = (libm::roundf((l_limit * w) as f32 / max_dim) as usize).max(1);
    let ly_raw = (libm::roundf((l_limit * h) as f32 / max_dim) as usize).max(1);
    let lx = lx_raw.max(3);
    let ly = ly_raw.max(3);

    let mut l = vec![0.0_f32; pixel_count];
    let mut p = vec![0.0_f32; pixel_count];
    let mut q = vec![0.0_f32; pixel_count];
    let mut a = vec![0.0_f32; pixel_count];

    for (i, px) in rgba.chunks_exact(4).enumerate() {
        let alpha = f32::from(px[3]) / 255.0;
        let r = avg_r * (1.0 - alpha) + alpha / 255.0 * f32::from(px[0]);
        let g = avg_g * (1.0 - alpha) + alpha / 255.0 * f32::from(px[1]);
        let b = avg_b * (1.0 - alpha) + alpha / 255.0 * f32::from(px[2]);
        l[i] = (r + g + b) / 3.0;
        p[i] = (r + g) / 2.0 - b;
        q[i] = r - g;
        a[i] = alpha;
    }

    let (l_dc, l_ac, l_scale) = encode_channel(&l, w, h, lx, ly);
    let (_p_dc, p_ac, p_scale) = encode_channel(&p, w, h, 3, 3);
    let (_q_dc, q_ac, q_scale) = encode_channel(&q, w, h, 3, 3);
    let p_dc = _p_dc;
    let q_dc = _q_dc;
    let (a_dc, a_ac, a_scale) = if has_alpha {
        encode_channel(&a, w, h, 5, 5)
    } else {
        (1.0, Vec::new(), 0.0)
    };

    let is_landscape = w > h;
    let l_min = if is_landscape { ly_raw } else { lx_raw } as u16;
    let header24 = (libm::roundf(63.0 * l_dc.clamp(0.0, 1.0)) as u32)
        | ((libm::roundf(31.5 + 31.5 * p_dc.clamp(-1.0, 1.0)) as u32) << 6)
        | ((libm::roundf(31.5 + 31.5 * q_dc.clamp(-1.0, 1.0)) as u32) << 12)
        | ((libm::roundf(31.0 * l_scale.clamp(0.0, 1.0)) as u32) << 18)
        | (u32::from(has_alpha) << 23);
    let header16 = l_min
        | ((libm::roundf(63.0 * (p_scale / 1.25).clamp(0.0, 1.0)) as u16) << 3)
        | ((libm::roundf(63.0 * (q_scale / 1.25).clamp(0.0, 1.0)) as u16) << 9)
        | (u16::from(is_landscape) << 15);

    let mut hash = Vec::with_capacity(26);
    hash.push((header24 & 0xFF) as u8);
    hash.push(((header24 >> 8) & 0xFF) as u8);
    hash.push(((header24 >> 16) & 0xFF) as u8);
    hash.push((header16 & 0xFF) as u8);
    hash.push(((header16 >> 8) & 0xFF) as u8);

    if has_alpha {
        let a_dc_q = libm::roundf(15.0 * a_dc.clamp(0.0, 1.0)) as u8;
        let a_scale_q = libm::roundf(15.0 * a_scale.clamp(0.0, 1.0)) as u8;
        hash.push(a_dc_q | (a_scale_q << 4));
    }

    let mut is_odd = false;
    let channels: &[&[f32]] = if has_alpha {
        &[&l_ac, &p_ac, &q_ac, &a_ac]
    } else {
        &[&l_ac, &p_ac, &q_ac]
    };
    for ac in channels {
        for &val in *ac {
            let nibble = libm::roundf(15.0 * val.clamp(0.0, 1.0)) as u8;
            if is_odd {
                if let Some(last) = hash.last_mut() {
                    *last |= nibble << 4;
                }
            } else {
                hash.push(nibble);
            }
            is_odd = !is_odd;
        }
    }

    hash
}

fn encode_channel(
    channel: &[f32],
    w: usize,
    h: usize,
    nx: usize,
    ny: usize,
) -> (f32, Vec<f32>, f32) {
    let mut dc = 0.0_f32;
    let mut ac = Vec::with_capacity(ac_coeff_count(nx, ny));
    let mut scale = 0.0_f32;
    let mut fx = vec![0.0_f32; w];

    for cy in 0..ny {
        let mut cx = 0usize;
        while cx * ny < nx * (ny - cy) {
            let mut f = 0.0_f32;
            for (x, slot) in fx.iter_mut().enumerate() {
                *slot = libm::cosf(PI / (w as f32) * (x as f32 + 0.5) * (cx as f32));
            }
            for y in 0..h {
                let fy = libm::cosf(PI / (h as f32) * (y as f32 + 0.5) * (cy as f32));
                let row = &channel[y * w..(y + 1) * w];
                for x in 0..w {
                    f += row[x] * fx[x] * fy;
                }
            }
            f /= (w * h) as f32;
            if cx > 0 || cy > 0 {
                ac.push(f);
                scale = scale.max(libm::fabsf(f));
            } else {
                dc = f;
            }
            cx += 1;
        }
    }

    for v in &mut ac {
        if scale > 0.0 {
            *v = 0.5 + 0.5 / scale * *v;
        } else {
            *v = 0.5;
        }
    }

    (dc, ac, scale)
}

fn decode_ac_channel(
    hash: &[u8],
    ac_start: usize,
    ac_index: &mut usize,
    nx: usize,
    ny: usize,
    scale: f32,
) -> Vec<f32> {
    let count = ac_coeff_count(nx, ny);
    let mut ac = Vec::with_capacity(count);
    for _ in 0..count {
        let idx = *ac_index;
        let byte = hash[ac_start + (idx >> 1)];
        let nibble = (byte >> ((idx & 1) << 2)) & 15;
        let val = (f32::from(nibble) / 7.5 - 1.0) * scale;
        ac.push(val);
        *ac_index = idx + 1;
    }
    ac
}

fn eval_ac(nx: usize, ny: usize, ac: &[f32], fx: &[f32], fy: &[f32]) -> f32 {
    let mut sum = 0.0_f32;
    let mut j = 0usize;
    for (cy, &fy_val) in fy.iter().enumerate().take(ny) {
        let mut cx = if cy > 0 { 0 } else { 1 };
        while cx * ny < nx * (ny - cy) {
            sum += ac[j] * fx[cx] * fy_val;
            j += 1;
            cx += 1;
        }
    }
    sum
}

const fn ac_coeff_count(nx: usize, ny: usize) -> usize {
    let mut count = 0usize;
    let mut cy = 0usize;
    while cy < ny {
        let mut cx = if cy > 0 { 0 } else { 1 };
        while cx * ny < nx * (ny - cy) {
            count += 1;
            cx += 1;
        }
        cy += 1;
    }
    count
}

fn lpq_to_rgb(l: f32, p: f32, q: f32) -> (f32, f32, f32) {
    let b = l - (2.0 / 3.0) * p;
    let r = (3.0 * l - b + q) / 2.0;
    let g = r - q;
    (r, g, b)
}

fn quantize_u8_f32(v: f32) -> u8 {
    libm::roundf(255.0 * v.clamp(0.0, 1.0)) as u8
}

fn quantize_u8_f64(v: f64) -> u8 {
    libm::round(255.0 * v.clamp(0.0, 1.0)) as u8
}

fn rgba_byte_len(width: u32, height: u32) -> Result<usize, ThumbHashError> {
    (width as usize)
        .checked_mul(height as usize)
        .and_then(|n| n.checked_mul(4))
        .ok_or(ThumbHashError::InvalidRgbaLength)
}

struct BoxSpan {
    start: usize,
    weights: Vec<f64>,
}

impl BoxSpan {
    fn iter(&self) -> impl Iterator<Item = (usize, f64)> + '_ {
        self.weights
            .iter()
            .enumerate()
            .map(move |(offset, &w)| (self.start + offset, w))
    }
}

fn build_box_spans(src_len: usize, dst_len: usize) -> Vec<BoxSpan> {
    let mut spans = Vec::with_capacity(dst_len);
    let src_f = src_len as f64;
    let dst_f = dst_len as f64;
    for d in 0..dst_len {
        let s0 = (d as f64) * src_f / dst_f;
        let s1 = ((d + 1) as f64) * src_f / dst_f;
        let start = (libm::floor(s0) as usize).min(src_len - 1);
        let end = (libm::ceil(s1) as usize).clamp(start + 1, src_len);
        let mut weights = Vec::with_capacity(end - start);
        for s in start..end {
            let sf0 = s as f64;
            let sf1 = (s + 1) as f64;
            let overlap = (s1.min(sf1) - s0.max(sf0)).max(0.0);
            weights.push(overlap);
        }
        spans.push(BoxSpan { start, weights });
    }
    spans
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn downscaler_preserves_opaque_color_over_transparent_without_dark_halo() {
        // Left pixel: opaque pure white (255,255,255,255).
        // Right pixel: transparent black (0,0,0,0).
        // Alpha-premultiplied area average must be pure white at ~50% alpha, NOT gray (128,128,128,128).
        let src = [255, 255, 255, 255, 0, 0, 0, 0];
        let out = downscale_rgba(&src, 2, 1, 1, 1).unwrap();
        assert_eq!(out, vec![255, 255, 255, 128]);
    }

    #[test]
    fn downscaler_clears_rgb_for_fully_transparent_output() {
        let src = [200, 100, 50, 0, 10, 20, 30, 0, 0, 0, 0, 0, 255, 255, 255, 0];
        let out = downscale_rgba(&src, 2, 2, 1, 1).unwrap();
        assert_eq!(out, vec![0, 0, 0, 0]);
    }

    #[test]
    fn downscaler_non_integer_ratio_preserves_solid_fill() {
        let mut src = Vec::with_capacity(17 * 13 * 4);
        for _ in 0..(17 * 13) {
            src.extend_from_slice(&[42, 137, 211, 255]);
        }
        let out = downscale_rgba(&src, 17, 13, 5, 4).unwrap();
        assert_eq!(out.len(), 5 * 4 * 4);
        for px in out.chunks_exact(4) {
            assert_eq!(px, [42, 137, 211, 255]);
        }
    }

    #[test]
    fn thumbhash_opaque_square_roundtrips_compact_24_byte_hash() {
        // 32x32 smooth horizontal + vertical gradient
        let w = 32u32;
        let h = 32u32;
        let mut rgba = Vec::with_capacity((w * h * 4) as usize);
        for y in 0..h {
            for x in 0..w {
                let r = (x * 255 / (w - 1)) as u8;
                let g = (y * 255 / (h - 1)) as u8;
                let b = 128u8;
                rgba.extend_from_slice(&[r, g, b, 255]);
            }
        }

        let hash = rgba_to_thumbhash(w, h, &rgba).unwrap();
        assert_eq!(hash.len(), 24);
        let ratio = thumbhash_to_approximate_aspect_ratio(&hash).unwrap();
        assert!((ratio - 1.0).abs() < 1e-6);

        let decoded = thumbhash_to_rgba(&hash).unwrap();
        assert_eq!((decoded.width, decoded.height), (32, 32));
        assert_eq!(decoded.rgba.len(), 32 * 32 * 4);

        // Verify average color and corner accuracy
        let avg = thumbhash_to_average_rgba(&hash).unwrap();
        assert!(avg[0].abs_diff(128) <= 8, "avg r={}", avg[0]);
        assert!(avg[1].abs_diff(128) <= 8, "avg g={}", avg[1]);
        assert!(avg[2].abs_diff(128) <= 8, "avg b={}", avg[2]);
        assert_eq!(avg[3], 255);

        // Top-left (low r, low g), top-right (red > green), bottom-left (green > red), bottom-right (high r, high g)
        let tl = &decoded.rgba[0..4];
        let tr = &decoded.rgba[31 * 4..32 * 4];
        let bl = &decoded.rgba[31 * 32 * 4..(31 * 32 + 1) * 4];
        let br = &decoded.rgba[(32 * 32 - 1) * 4..];
        assert!(tl[0] < 80 && tl[1] < 80, "tl={tl:?}");
        assert!(tr[0] > tr[1] + 80, "tr={tr:?}");
        assert!(bl[1] > bl[0] + 80, "bl={bl:?}");
        assert!(br[0] > 180 && br[1] > 180, "br={br:?}");
    }

    #[test]
    fn thumbhash_auto_downscales_large_artwork_and_preserves_aspect_ratio() {
        // 200x100 landscape image -> downscaled to 100x50 before hashing
        let w = 200u32;
        let h = 100u32;
        let mut rgba = Vec::with_capacity((w * h * 4) as usize);
        for y in 0..h {
            for x in 0..w {
                let r = if x < w / 2 { 220 } else { 30 };
                let g = if y < h / 2 { 40 } else { 200 };
                rgba.extend_from_slice(&[r, g, 90, 255]);
            }
        }

        let hash = rgba_to_thumbhash(w, h, &rgba).unwrap();
        let ratio = thumbhash_to_approximate_aspect_ratio(&hash).unwrap();
        assert!((ratio - (7.0 / 4.0)).abs() < 1e-5, "ratio={ratio}");

        let decoded = thumbhash_to_rgba(&hash).unwrap();
        assert_eq!(decoded.width, 32);
        assert_eq!(decoded.height, 18);
    }

    #[test]
    fn thumbhash_with_alpha_encodes_25_bytes_and_recovers_transparency() {
        let w = 20u32;
        let h = 20u32;
        let mut rgba = Vec::with_capacity((w * h * 4) as usize);
        for y in 0..h {
            for x in 0..w {
                let inside = (5..15).contains(&x) && (5..15).contains(&y);
                if inside {
                    rgba.extend_from_slice(&[240, 80, 40, 255]);
                } else {
                    rgba.extend_from_slice(&[0, 0, 0, 0]);
                }
            }
        }

        let hash = rgba_to_thumbhash(w, h, &rgba).unwrap();
        assert_eq!(hash.len(), 25);

        let decoded = thumbhash_to_rgba(&hash).unwrap();
        assert_eq!((decoded.width, decoded.height), (32, 32));
        // Center pixel should be opaque warm color, corner pixel near transparent.
        let center_idx = (16 * 32 + 16) * 4;
        let center = &decoded.rgba[center_idx..center_idx + 4];
        let corner = &decoded.rgba[0..4];
        assert!(center[3] > 200, "center={center:?}");
        assert!(center[0] > 180, "center={center:?}");
        assert!(corner[3] < 60, "corner={corner:?}");
    }

    #[test]
    fn thumbhash_rejects_invalid_inputs() {
        assert_eq!(
            rgba_to_thumbhash(0, 10, &[]),
            Err(ThumbHashError::ZeroDimensions)
        );
        assert_eq!(
            rgba_to_thumbhash(4, 4, &[0; 12]),
            Err(ThumbHashError::InvalidRgbaLength)
        );
        assert_eq!(
            thumbhash_to_rgba(&[1, 2, 3]),
            Err(ThumbHashError::InvalidHashLength)
        );
        // Valid 5 bytes, but l_min == 0 is invalid
        assert_eq!(
            thumbhash_to_rgba(&[0, 0, 0, 0, 0]),
            Err(ThumbHashError::InvalidHashHeader)
        );
    }

    #[test]
    fn thumbhash_wide_banner_and_tall_portrait_use_min_3_luminance_dct_grid() {
        // 100x20 opaque banner: l_min == 1, but DCT grid is 7x3 -> 14 L-AC + 8 P/Q-AC = 22 AC = 16 bytes.
        let banner: Vec<u8> = [128u8, 128, 128, 255].repeat(100 * 20);
        let banner_hash = rgba_to_thumbhash(100, 20, &banner).unwrap();
        let expected_banner_len = 5 + (ac_coeff_count(7, 3) + 2 * ac_coeff_count(3, 3)).div_ceil(2);
        assert_eq!(banner_hash.len(), expected_banner_len);
        assert!((thumbhash_to_approximate_aspect_ratio(&banner_hash).unwrap() - 7.0).abs() < 1e-4);
        let decoded_banner = thumbhash_to_rgba(&banner_hash).unwrap();
        assert!(decoded_banner.width > decoded_banner.height);

        // 20x100 transparent portrait: l_min == 1, DCT grid 3x5.
        let portrait: Vec<u8> = [128u8, 128, 128, 128].repeat(20 * 100);
        let portrait_hash = rgba_to_thumbhash(20, 100, &portrait).unwrap();
        let expected_len = 6
            + (ac_coeff_count(3, 5) + 2 * ac_coeff_count(3, 3) + ac_coeff_count(5, 5)).div_ceil(2);
        assert_eq!(portrait_hash.len(), expected_len);
        assert!(
            (thumbhash_to_approximate_aspect_ratio(&portrait_hash).unwrap() - 0.2).abs() < 1e-4
        );
        let decoded_portrait = thumbhash_to_rgba(&portrait_hash).unwrap();
        assert!(decoded_portrait.height > decoded_portrait.width);
    }

    #[test]
    fn downscale_rgba_handles_tall_thin_to_wide_thin_without_huge_buffer() {
        // Previously allocated dst_width * src_height * 4 * 8 bytes (~8 GiB) for `horiz`.
        let src_h = 65_536u32;
        let dst_w = MAX_DECODE_DIM;
        let mut src = vec![0u8; (src_h * 4) as usize];
        for px in src.chunks_exact_mut(4) {
            px[0] = 64;
            px[1] = 128;
            px[2] = 192;
            px[3] = 255;
        }
        let out = downscale_rgba(&src, 1, src_h, dst_w, 1).unwrap();
        assert_eq!(out.len(), (dst_w * 4) as usize);
        for px in out.chunks_exact(4) {
            assert_eq!(px, [64, 128, 192, 255]);
        }
    }

    #[test]
    fn rejects_excessive_decode_and_downscale_dimensions() {
        let pixel = [255u8, 0, 0, 255];
        assert_eq!(
            downscale_rgba(&pixel, 1, 1, MAX_DECODE_DIM + 1, 1),
            Err(ThumbHashError::DimensionsTooLarge)
        );
        assert_eq!(
            downscale_rgba(&pixel, 1, 1, 1, MAX_DECODE_DIM + 1),
            Err(ThumbHashError::DimensionsTooLarge)
        );

        let hash = rgba_to_thumbhash(1, 1, &pixel).unwrap();
        assert_eq!(
            thumbhash_to_rgba_with_size(&hash, MAX_DECODE_DIM + 1, 1),
            Err(ThumbHashError::DimensionsTooLarge)
        );
        assert_eq!(
            thumbhash_to_rgba_with_size(&hash, 1, MAX_DECODE_DIM + 1),
            Err(ThumbHashError::DimensionsTooLarge)
        );
    }
}
