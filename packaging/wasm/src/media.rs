// SPDX-License-Identifier: AGPL-3.0-only
use super::*;
use oscillux::lyrics_stage::{
    oscillux_lyrics_line_focus, oscillux_lyrics_stage_backdrop, oscillux_lyrics_word_sweep,
    OscilluxLyricsLineFocus, OscilluxLyricsStageBackdrop, OscilluxLyricsWordSweep,
};
use oscillux::palette_extract::{
    oscillux_palette_contrast_ratio, oscillux_palette_extract,
    oscillux_palette_extract_config_default, OscilluxExtractedPalette,
    OscilluxPaletteExtractConfig, OscilluxRgb8,
};
use oscillux::photo_ambient::{
    oscillux_photo_display_aspect, oscillux_photo_evaluate_transition,
    oscillux_photo_evaluate_window, oscillux_photo_slide_config_default,
    oscillux_photo_transition_config_default, OscilluxPhotoSlideConfig,
    OscilluxPhotoTransitionConfig, OscilluxPhotoTransitionSample, OscilluxPhotoWindow,
};
use oscillux::sweet_fade::{
    oscillux_sweet_fade_config_default, oscillux_sweet_fade_eval_gains, oscillux_sweet_fade_plan,
    OscilluxSweetFadeConfig, OscilluxSweetFadeGains, OscilluxSweetFadePlan, OscilluxSweetFadeTrack,
};
use oscillux::waveform::{
    oscillux_waveform_compute_f32, oscillux_waveform_compute_i16, oscillux_waveform_create,
    oscillux_waveform_destroy, oscillux_waveform_finish, oscillux_waveform_map_markers,
    oscillux_waveform_normalize, oscillux_waveform_push_f32, oscillux_waveform_push_i16,
    oscillux_waveform_resample, oscillux_waveform_reset, OscilluxWaveform, OscilluxWaveformBucket,
    OscilluxWaveformMarker, OscilluxWaveformMarkerSpan, OscilluxWaveformSummary,
};

// ==== Album-art contrast-safe palette extraction =============================================

fn rgb8_to_u32(c: OscilluxRgb8) -> u32 {
    (u32::from(c.r) << 16) | (u32::from(c.g) << 8) | u32::from(c.b)
}

fn u32_to_rgb8(rgb24: u32) -> OscilluxRgb8 {
    OscilluxRgb8 {
        r: ((rgb24 >> 16) & 0xff) as u8,
        g: ((rgb24 >> 8) & 0xff) as u8,
        b: (rgb24 & 0xff) as u8,
        a: 255,
    }
}

/// Configuration for [`extractPalette`].
#[wasm_bindgen]
pub struct PaletteExtractConfig(OscilluxPaletteExtractConfig);

#[wasm_bindgen]
impl PaletteExtractConfig {
    /// Creates the default palette-extraction configuration (`oscillux_palette_extract_config_default`).
    #[wasm_bindgen(constructor)]
    pub fn new() -> PaletteExtractConfig {
        let mut cfg = OscilluxPaletteExtractConfig::default();
        // SAFETY: `cfg` carries its `struct_size` and is exclusive.
        unsafe { oscillux_palette_extract_config_default(&mut cfg) };
        PaletteExtractConfig(cfg)
    }
    /// Ambient backdrop polarity (`0` dark, `1` light, `2` auto).
    #[wasm_bindgen(getter = backdropMode)]
    pub fn backdrop_mode(&self) -> u32 {
        self.0.backdrop_mode
    }
    #[wasm_bindgen(setter = backdropMode)]
    pub fn set_backdrop_mode(&mut self, mode: u32) {
        self.0.backdrop_mode = mode;
    }
    /// Maximum representative swatches (`1..=8`).
    #[wasm_bindgen(getter = maxSwatches)]
    pub fn max_swatches(&self) -> u32 {
        self.0.max_swatches
    }
    #[wasm_bindgen(setter = maxSwatches)]
    pub fn set_max_swatches(&mut self, max_swatches: u32) {
        self.0.max_swatches = max_swatches;
    }
    /// Minimum WCAG 2.1 contrast ratio (`1.0..=21.0`, default `4.5`).
    #[wasm_bindgen(getter = minContrast)]
    pub fn min_contrast(&self) -> f64 {
        self.0.min_contrast
    }
    #[wasm_bindgen(setter = minContrast)]
    pub fn set_min_contrast(&mut self, min_contrast: f64) {
        self.0.min_contrast = min_contrast;
    }
}

impl Default for PaletteExtractConfig {
    fn default() -> Self {
        Self::new()
    }
}

/// Contrast-safe palette extracted from RGBA8 album artwork (`0xRRGGBB` colours).
#[wasm_bindgen]
pub struct ExtractedPalette(OscilluxExtractedPalette);

#[wasm_bindgen]
impl ExtractedPalette {
    /// Dominant artwork colour as `0xRRGGBB`.
    #[wasm_bindgen(getter)]
    pub fn dominant(&self) -> u32 {
        rgb8_to_u32(self.0.dominant)
    }
    /// Vibrant accent colour as `0xRRGGBB` (`>= minContrast` over backdrop).
    #[wasm_bindgen(getter)]
    pub fn accent(&self) -> u32 {
        rgb8_to_u32(self.0.accent)
    }
    /// Primary ambient backdrop colour as `0xRRGGBB`.
    #[wasm_bindgen(getter)]
    pub fn backdrop(&self) -> u32 {
        rgb8_to_u32(self.0.backdrop)
    }
    /// Secondary ambient backdrop colour as `0xRRGGBB`.
    #[wasm_bindgen(getter = backdropSecondary)]
    pub fn backdrop_secondary(&self) -> u32 {
        rgb8_to_u32(self.0.backdrop_secondary)
    }
    /// Primary foreground ink colour as `0xRRGGBB` (`>= minContrast` over backdrop).
    #[wasm_bindgen(getter)]
    pub fn ink(&self) -> u32 {
        rgb8_to_u32(self.0.ink)
    }
    /// Secondary foreground ink colour as `0xRRGGBB` (`>= minContrast` over backdrop).
    #[wasm_bindgen(getter = inkSecondary)]
    pub fn ink_secondary(&self) -> u32 {
        rgb8_to_u32(self.0.ink_secondary)
    }
    /// Whether the generated ambient backdrop is dark.
    #[wasm_bindgen(getter = isDarkBackdrop)]
    pub fn is_dark_backdrop(&self) -> bool {
        self.0.is_dark_backdrop != 0
    }
    /// Minimum WCAG 2.1 contrast ratio of `ink` across `[backdrop, backdropSecondary]`.
    #[wasm_bindgen(getter = inkContrast)]
    pub fn ink_contrast(&self) -> f32 {
        self.0.ink_contrast
    }
    /// Minimum WCAG 2.1 contrast ratio of `inkSecondary` across `[backdrop, backdropSecondary]`.
    #[wasm_bindgen(getter = inkSecondaryContrast)]
    pub fn ink_secondary_contrast(&self) -> f32 {
        self.0.ink_secondary_contrast
    }
    /// Minimum WCAG 2.1 contrast ratio of `accent` across `[backdrop, backdropSecondary]`.
    #[wasm_bindgen(getter = accentContrast)]
    pub fn accent_contrast(&self) -> f32 {
        self.0.accent_contrast
    }
    /// Number of valid representative swatches.
    #[wasm_bindgen(getter = swatchCount)]
    pub fn swatch_count(&self) -> u32 {
        self.0.swatch_count
    }
    /// Swatch `index` colour as `0xRRGGBB`.
    #[wasm_bindgen(js_name = swatchColor)]
    pub fn swatch_color(&self, index: u32) -> Result<u32, JsError> {
        if index >= self.0.swatch_count {
            return Err(JsError::new("swatch index"));
        }
        Ok(rgb8_to_u32(self.0.swatches[index as usize].color))
    }
    /// Swatch `index` pixel weight fraction in `[0, 1]`.
    #[wasm_bindgen(js_name = swatchWeight)]
    pub fn swatch_weight(&self, index: u32) -> Result<f32, JsError> {
        if index >= self.0.swatch_count {
            return Err(JsError::new("swatch index"));
        }
        Ok(self.0.swatches[index as usize].weight)
    }
}

/// Extracts a deterministic, WCAG contrast-safe palette from RGBA8 `rgba` bytes
/// (`oscillux_palette_extract`).
#[wasm_bindgen(js_name = extractPalette)]
pub fn extract_palette(
    rgba: &[u8],
    config: &PaletteExtractConfig,
) -> Result<ExtractedPalette, JsError> {
    let mut out = OscilluxExtractedPalette::default();
    // SAFETY: `rgba` is a valid slice, `config` and `out` carry valid `struct_size` values.
    let status =
        unsafe { oscillux_palette_extract(rgba.as_ptr(), rgba.len(), &config.0, &mut out) };
    if status != OSCILLUX_OK {
        return Err(refused("palette extract", status));
    }
    Ok(ExtractedPalette(out))
}

/// WCAG 2.1 contrast ratio (`1.0..=21.0`) between two `0xRRGGBB` colours
/// (`oscillux_palette_contrast_ratio`).
#[wasm_bindgen(js_name = paletteContrastRatio)]
pub fn palette_contrast_ratio(
    #[wasm_bindgen(js_name = aRgb24)] a_rgb24: u32,
    #[wasm_bindgen(js_name = bRgb24)] b_rgb24: u32,
) -> f64 {
    let a = u32_to_rgb8(a_rgb24);
    let b = u32_to_rgb8(b_rgb24);
    let mut ratio = 1.0;
    // SAFETY: pointers are valid local objects.
    unsafe { oscillux_palette_contrast_ratio(&a, &b, &mut ratio) };
    ratio
}

// ==== Audio waveform envelope & scrub-bar markers ============================================

/// Streaming audio waveform accumulator (`OscilluxWaveform`) with preallocated bucket output.
#[wasm_bindgen]
pub struct Waveform {
    handle: *mut OscilluxWaveform,
    channels: u32,
    buckets: Box<[OscilluxWaveformBucket]>,
    summary: OscilluxWaveformSummary,
}

#[wasm_bindgen]
impl Waveform {
    /// Creates a streaming waveform accumulator targeting `bucketCount` buckets over `totalFrames`
    /// PCM frames (`oscillux_waveform_create`).
    #[wasm_bindgen(constructor)]
    pub fn new(
        #[wasm_bindgen(js_name = totalFrames)] total_frames: f64,
        channels: u32,
        #[wasm_bindgen(js_name = bucketCount)] bucket_count: u32,
    ) -> Result<Waveform, JsError> {
        if total_frames.is_nan()
            || total_frames < 0.0
            || total_frames.fract() != 0.0
            || total_frames > 9_007_199_254_740_991.0
            || bucket_count == 0
            || bucket_count > oscillux_core::waveform::MAX_BUCKET_COUNT
        {
            return Err(refused("waveform totalFrames", INVALID));
        }
        let mut handle = null_mut();
        // SAFETY: `handle` is valid for writes.
        let status = unsafe {
            oscillux_waveform_create(total_frames as u64, channels, bucket_count, &mut handle)
        };
        if status != OSCILLUX_OK {
            return Err(refused("waveform create", status));
        }
        Ok(Self {
            handle,
            channels,
            buckets: vec![OscilluxWaveformBucket::default(); bucket_count as usize]
                .into_boxed_slice(),
            summary: OscilluxWaveformSummary::default(),
        })
    }

    /// Resets the streaming waveform handle for a new stream without allocating.
    pub fn reset(
        &mut self,
        #[wasm_bindgen(js_name = totalFrames)] total_frames: f64,
        channels: u32,
    ) -> i32 {
        if total_frames.is_nan()
            || total_frames < 0.0
            || total_frames.fract() != 0.0
            || total_frames > 9_007_199_254_740_991.0
        {
            return INVALID;
        }
        // SAFETY: handle is live until drop.
        let status = unsafe { oscillux_waveform_reset(self.handle, total_frames as u64, channels) };
        if status == OSCILLUX_OK {
            self.channels = channels;
            self.buckets.fill(OscilluxWaveformBucket::default());
            self.summary = OscilluxWaveformSummary::default();
        }
        status
    }

    /// Feeds interleaved float32 PCM samples; returns a status.
    pub fn push(&mut self, samples: &[f32]) -> i32 {
        let ch = self.channels as usize;
        if ch == 0 || !samples.len().is_multiple_of(ch) {
            return INVALID;
        }
        let frames = samples.len() / ch;
        // SAFETY: handle is live and `samples` has `frames * channels` elements.
        unsafe { oscillux_waveform_push_f32(self.handle, samples.as_ptr(), frames) }
    }

    /// Feeds interleaved int16 PCM samples; returns a status.
    #[wasm_bindgen(js_name = pushI16)]
    pub fn push_i16(&mut self, samples: &[i16]) -> i32 {
        let ch = self.channels as usize;
        if ch == 0 || !samples.len().is_multiple_of(ch) {
            return INVALID;
        }
        let frames = samples.len() / ch;
        // SAFETY: handle is live and `samples` has `frames * channels` elements.
        unsafe { oscillux_waveform_push_i16(self.handle, samples.as_ptr(), frames) }
    }

    /// Finalizes the stream into the preallocated bucket buffer (`bucketsPtr`) and summary.
    pub fn finish(&mut self) -> i32 {
        // SAFETY: handle is live and buffers match `self.buckets.len()`.
        unsafe {
            oscillux_waveform_finish(
                self.handle,
                self.buckets.as_mut_ptr(),
                self.buckets.len(),
                &mut self.summary,
            )
        }
    }

    /// Normalizes the finalized buckets in place so the peak becomes `1.0`, returning the scale.
    pub fn normalize(&mut self) -> f32 {
        let mut scale = 0.0_f32;
        // SAFETY: `self.buckets` is owned and non-empty.
        unsafe {
            oscillux_waveform_normalize(self.buckets.as_mut_ptr(), self.buckets.len(), &mut scale);
        }
        scale
    }

    /// Byte offset in wasm memory of `[peak0, rms0, peak1, rms1, ...]` (`Float32Array`).
    #[wasm_bindgen(js_name = bucketsPtr)]
    pub fn buckets_ptr(&self) -> u32 {
        self.buckets.as_ptr() as u32
    }
    /// Number of buckets in the buffer.
    #[wasm_bindgen(getter = bucketCount)]
    pub fn bucket_count(&self) -> u32 {
        self.buckets.len() as u32
    }
    /// Peak amplitude of bucket `index`.
    #[wasm_bindgen(js_name = bucketPeak)]
    pub fn bucket_peak(&self, index: u32) -> Result<f32, JsError> {
        self.buckets
            .get(index as usize)
            .map(|b| b.peak)
            .ok_or_else(|| JsError::new("bucket index"))
    }
    /// RMS amplitude of bucket `index`.
    #[wasm_bindgen(js_name = bucketRms)]
    pub fn bucket_rms(&self, index: u32) -> Result<f32, JsError> {
        self.buckets
            .get(index as usize)
            .map(|b| b.rms)
            .ok_or_else(|| JsError::new("bucket index"))
    }
    /// Total frames processed in the finalized summary.
    #[wasm_bindgen(getter = frameCount)]
    pub fn frame_count(&self) -> f64 {
        self.summary.frame_count as f64
    }
    /// Number of active (`peak > 0`) buckets in the finalized summary.
    #[wasm_bindgen(getter = activeBuckets)]
    pub fn active_buckets(&self) -> u32 {
        self.summary.active_buckets
    }
    /// Global peak amplitude from the finalized summary.
    #[wasm_bindgen(getter)]
    pub fn peak(&self) -> f32 {
        self.summary.peak
    }
    /// Global RMS amplitude from the finalized summary.
    #[wasm_bindgen(getter)]
    pub fn rms(&self) -> f32 {
        self.summary.rms
    }
}

impl Drop for Waveform {
    fn drop(&mut self) {
        // SAFETY: the handle came from create and is destroyed once.
        unsafe { oscillux_waveform_destroy(self.handle) }
    }
}

fn pack_buckets_flat(buckets: &[OscilluxWaveformBucket]) -> Vec<f32> {
    let mut flat = Vec::with_capacity(buckets.len() * 2);
    for b in buckets {
        flat.push(b.peak);
        flat.push(b.rms);
    }
    flat
}

/// One-shot float32 PCM waveform envelope: returns flat `[peak0, rms0, ...]`
/// (`oscillux_waveform_compute_f32`).
#[wasm_bindgen(js_name = waveformCompute)]
pub fn waveform_compute(
    samples: &[f32],
    channels: u32,
    #[wasm_bindgen(js_name = bucketCount)] bucket_count: u32,
) -> Result<Vec<f32>, JsError> {
    if channels == 0
        || bucket_count == 0
        || bucket_count > oscillux_core::waveform::MAX_BUCKET_COUNT
        || !samples.len().is_multiple_of(channels as usize)
    {
        return Err(refused("waveform compute", INVALID));
    }
    let frames = samples.len() / channels as usize;
    let mut out = vec![OscilluxWaveformBucket::default(); bucket_count as usize];
    let mut summary = OscilluxWaveformSummary::default();
    // SAFETY: slices and summary pointer are valid.
    let status = unsafe {
        oscillux_waveform_compute_f32(
            samples.as_ptr(),
            frames,
            channels,
            out.as_mut_ptr(),
            out.len(),
            &mut summary,
        )
    };
    if status != OSCILLUX_OK {
        return Err(refused("waveform compute", status));
    }
    Ok(pack_buckets_flat(&out))
}

/// One-shot int16 PCM waveform envelope: returns flat `[peak0, rms0, ...]`
/// (`oscillux_waveform_compute_i16`).
#[wasm_bindgen(js_name = waveformComputeI16)]
pub fn waveform_compute_i16(
    samples: &[i16],
    channels: u32,
    #[wasm_bindgen(js_name = bucketCount)] bucket_count: u32,
) -> Result<Vec<f32>, JsError> {
    if channels == 0
        || bucket_count == 0
        || bucket_count > oscillux_core::waveform::MAX_BUCKET_COUNT
        || !samples.len().is_multiple_of(channels as usize)
    {
        return Err(refused("waveform compute i16", INVALID));
    }
    let frames = samples.len() / channels as usize;
    let mut out = vec![OscilluxWaveformBucket::default(); bucket_count as usize];
    let mut summary = OscilluxWaveformSummary::default();
    // SAFETY: slices and summary pointer are valid.
    let status = unsafe {
        oscillux_waveform_compute_i16(
            samples.as_ptr(),
            frames,
            channels,
            out.as_mut_ptr(),
            out.len(),
            &mut summary,
        )
    };
    if status != OSCILLUX_OK {
        return Err(refused("waveform compute i16", status));
    }
    Ok(pack_buckets_flat(&out))
}

/// Resamples flat `[peak0, rms0, ...]` buckets into `dstBucketCount` buckets
/// (`oscillux_waveform_resample`).
#[wasm_bindgen(js_name = waveformResample)]
pub fn waveform_resample(
    #[wasm_bindgen(js_name = srcFlat)] src_flat: &[f32],
    #[wasm_bindgen(js_name = dstBucketCount)] dst_bucket_count: u32,
) -> Result<Vec<f32>, JsError> {
    if src_flat.is_empty()
        || !src_flat.len().is_multiple_of(2)
        || dst_bucket_count == 0
        || dst_bucket_count > oscillux_core::waveform::MAX_BUCKET_COUNT
    {
        return Err(refused("waveform resample", INVALID));
    }
    let src: Vec<OscilluxWaveformBucket> = src_flat
        .as_chunks::<2>()
        .0
        .iter()
        .map(|c| OscilluxWaveformBucket {
            peak: c[0],
            rms: c[1],
        })
        .collect();
    let mut dst = vec![OscilluxWaveformBucket::default(); dst_bucket_count as usize];
    let mut summary = OscilluxWaveformSummary::default();
    // SAFETY: slices and summary pointer are valid.
    let status = unsafe {
        oscillux_waveform_resample(
            src.as_ptr(),
            src.len(),
            dst.as_mut_ptr(),
            dst.len(),
            &mut summary,
        )
    };
    if status != OSCILLUX_OK {
        return Err(refused("waveform resample", status));
    }
    Ok(pack_buckets_flat(&dst))
}

/// Maps flat `[startSec0, endSec0, kind0, ...]` markers onto `bucketCount` buckets over
/// `durationSeconds`; returns flat `[startBucket, endBucket, kind, valid, startNorm, endNorm, ...]`
/// (`oscillux_waveform_map_markers`).
#[wasm_bindgen(js_name = waveformMapMarkers)]
pub fn waveform_map_markers(
    #[wasm_bindgen(js_name = markersFlat)] markers_flat: &[f64],
    #[wasm_bindgen(js_name = durationSeconds)] duration_seconds: f64,
    #[wasm_bindgen(js_name = bucketCount)] bucket_count: u32,
) -> Result<Vec<f64>, JsError> {
    if !markers_flat.len().is_multiple_of(3) || bucket_count == 0 {
        return Err(refused("waveform map markers", INVALID));
    }
    let mut markers = Vec::with_capacity(markers_flat.len() / 3);
    for chunk in markers_flat.as_chunks::<3>().0 {
        let kind = chunk[2];
        if !kind.is_finite() || kind < 0.0 || kind.fract() != 0.0 || kind > f64::from(u32::MAX) {
            return Err(refused("waveform marker kind", INVALID));
        }
        markers.push(OscilluxWaveformMarker {
            start_seconds: chunk[0],
            end_seconds: chunk[1],
            kind: kind as u32,
            reserved: 0,
        });
    }
    let mut spans = vec![OscilluxWaveformMarkerSpan::default(); markers.len()];
    // SAFETY: slices are valid and matched in length.
    let status = unsafe {
        oscillux_waveform_map_markers(
            markers.as_ptr(),
            markers.len(),
            duration_seconds,
            bucket_count,
            spans.as_mut_ptr(),
        )
    };
    if status != OSCILLUX_OK {
        return Err(refused("waveform map markers", status));
    }
    let mut flat = Vec::with_capacity(spans.len() * 6);
    for s in spans {
        flat.push(f64::from(s.start_bucket));
        flat.push(f64::from(s.end_bucket));
        flat.push(f64::from(s.kind));
        flat.push(f64::from(s.valid));
        flat.push(s.start_norm);
        flat.push(s.end_norm);
    }
    Ok(flat)
}

// ==== Photo Ambient & Ken Burns ==============================================================

/// Configuration for Photo Ambient & Ken Burns framing.
#[wasm_bindgen]
#[derive(Clone, Copy, Default)]
pub struct PhotoSlideConfig(OscilluxPhotoSlideConfig);

#[wasm_bindgen]
impl PhotoSlideConfig {
    /// Creates defaults via `oscillux_photo_slide_config_default`.
    #[wasm_bindgen(constructor)]
    pub fn new() -> Result<PhotoSlideConfig, JsError> {
        let mut inner = OscilluxPhotoSlideConfig::default();
        // SAFETY: `inner` has `struct_size` set by `Default`.
        let status = unsafe { oscillux_photo_slide_config_default(&mut inner) };
        if status != OSCILLUX_OK {
            return Err(refused("photo slide config", status));
        }
        Ok(Self(inner))
    }
}

fields!(PhotoSlideConfig {
    photo_width, set_photo_width, photoWidth: u32;
    photo_height, set_photo_height, photoHeight: u32;
    orientation, set_orientation, orientation: u32;
    fit, set_fit, fit: u32;
    direction, set_direction, direction: u32;
    reduce_motion, set_reduce_motion, reduceMotion: u32;
    frame_aspect, set_frame_aspect, frameAspect: f64;
    motion, set_motion, motion: f64;
    amplitude, set_amplitude, amplitude: f64;
    beats, set_beats, beats: f64;
    salient_x0, set_salient_x0, salientX0: f64;
    salient_y0, set_salient_y0, salientY0: f64;
    salient_x1, set_salient_x1, salientX1: f64;
    salient_y1, set_salient_y1, salientY1: f64;
    pan_bias_x, set_pan_bias_x, panBiasX: f64;
    pan_bias_y, set_pan_bias_y, panBiasY: f64;
});

/// Evaluated Ken Burns window in display photo UV `[0, 1]^2`.
#[wasm_bindgen]
pub struct PhotoWindow(OscilluxPhotoWindow);

#[wasm_bindgen]
impl PhotoWindow {
    /// Window center X.
    #[wasm_bindgen(getter = centerX)]
    pub fn center_x(&self) -> f64 {
        self.0.center_x
    }
    /// Window center Y.
    #[wasm_bindgen(getter = centerY)]
    pub fn center_y(&self) -> f64 {
        self.0.center_y
    }
    /// Window half-width.
    #[wasm_bindgen(getter = halfW)]
    pub fn half_w(&self) -> f64 {
        self.0.half_w
    }
    /// Window half-height.
    #[wasm_bindgen(getter = halfH)]
    pub fn half_h(&self) -> f64 {
        self.0.half_h
    }
    /// Effective zoom factor.
    #[wasm_bindgen(getter)]
    pub fn zoom(&self) -> f64 {
        self.0.zoom
    }
    /// Salient focal point X in viewport `[0, 1]`.
    #[wasm_bindgen(getter = focusX)]
    pub fn focus_x(&self) -> f64 {
        self.0.focus_x
    }
    /// Salient focal point Y in viewport `[0, 1]`.
    #[wasm_bindgen(getter = focusY)]
    pub fn focus_y(&self) -> f64 {
        self.0.focus_y
    }
    /// Effective Ken Burns path progress in `[0, 1]`.
    #[wasm_bindgen(getter = pathProgress)]
    pub fn path_progress(&self) -> f64 {
        self.0.path_progress
    }
}

/// Evaluates the Ken Burns window (`oscillux_photo_evaluate_window`).
#[wasm_bindgen(js_name = photoEvaluateWindow)]
pub fn photo_evaluate_window(
    config: &PhotoSlideConfig,
    progress: f64,
    beat_phase: f64,
) -> Result<PhotoWindow, JsError> {
    let mut out = OscilluxPhotoWindow::default();
    // SAFETY: `config.0` and `out` are valid initialized structs.
    let status =
        unsafe { oscillux_photo_evaluate_window(&config.0, progress, beat_phase, &mut out) };
    if status != OSCILLUX_OK {
        return Err(refused("photo evaluate window", status));
    }
    Ok(PhotoWindow(out))
}

/// Configuration for Photo Ambient transitions.
#[wasm_bindgen]
#[derive(Clone, Copy, Default)]
pub struct PhotoTransitionConfig(OscilluxPhotoTransitionConfig);

#[wasm_bindgen]
impl PhotoTransitionConfig {
    /// Creates defaults via `oscillux_photo_transition_config_default`.
    #[wasm_bindgen(constructor)]
    pub fn new() -> Result<PhotoTransitionConfig, JsError> {
        let mut inner = OscilluxPhotoTransitionConfig::default();
        // SAFETY: `inner` has `struct_size` set by `Default`.
        let status = unsafe { oscillux_photo_transition_config_default(&mut inner) };
        if status != OSCILLUX_OK {
            return Err(refused("photo transition config", status));
        }
        Ok(Self(inner))
    }
}

fields!(PhotoTransitionConfig {
    style, set_style, style: u32;
    reduce_motion, set_reduce_motion, reduceMotion: u32;
    duration_seconds, set_duration_seconds, durationSeconds: f64;
    max_blur_radius, set_max_blur_radius, maxBlurRadius: f64;
});

/// Evaluated Photo Ambient transition curves.
#[wasm_bindgen]
pub struct PhotoTransitionSample(OscilluxPhotoTransitionSample);

#[wasm_bindgen]
impl PhotoTransitionSample {
    /// Effective transition style after `reduceMotion`.
    #[wasm_bindgen(getter = effectiveStyle)]
    pub fn effective_style(&self) -> u32 {
        self.0.effective_style
    }
    /// Effective duration in seconds.
    #[wasm_bindgen(getter = effectiveDurationSeconds)]
    pub fn effective_duration_seconds(&self) -> f64 {
        self.0.effective_duration_seconds
    }
    /// Eased progress in `[0, 1]`.
    #[wasm_bindgen(getter = easedProgress)]
    pub fn eased_progress(&self) -> f64 {
        self.0.eased_progress
    }
    /// Outgoing slide opacity.
    #[wasm_bindgen(getter = outgoingOpacity)]
    pub fn outgoing_opacity(&self) -> f64 {
        self.0.outgoing_opacity
    }
    /// Incoming slide opacity.
    #[wasm_bindgen(getter = incomingOpacity)]
    pub fn incoming_opacity(&self) -> f64 {
        self.0.incoming_opacity
    }
    /// Outgoing normalized blur radius.
    #[wasm_bindgen(getter = outgoingBlur)]
    pub fn outgoing_blur(&self) -> f64 {
        self.0.outgoing_blur
    }
    /// Incoming normalized blur radius.
    #[wasm_bindgen(getter = incomingBlur)]
    pub fn incoming_blur(&self) -> f64 {
        self.0.incoming_blur
    }
    /// Light-sweep position.
    #[wasm_bindgen(getter = sweepPosition)]
    pub fn sweep_position(&self) -> f64 {
        self.0.sweep_position
    }
    /// Light-sweep glow intensity.
    #[wasm_bindgen(getter = sweepGlow)]
    pub fn sweep_glow(&self) -> f64 {
        self.0.sweep_glow
    }
    /// Iris aperture progress.
    #[wasm_bindgen(getter = irisProgress)]
    pub fn iris_progress(&self) -> f64 {
        self.0.iris_progress
    }
}

/// Evaluates photo transition curves (`oscillux_photo_evaluate_transition`).
#[wasm_bindgen(js_name = photoEvaluateTransition)]
pub fn photo_evaluate_transition(
    config: &PhotoTransitionConfig,
    raw_progress: f64,
) -> Result<PhotoTransitionSample, JsError> {
    let mut out = OscilluxPhotoTransitionSample::default();
    // SAFETY: `config.0` and `out` are valid initialized structs.
    let status = unsafe { oscillux_photo_evaluate_transition(&config.0, raw_progress, &mut out) };
    if status != OSCILLUX_OK {
        return Err(refused("photo evaluate transition", status));
    }
    Ok(PhotoTransitionSample(out))
}

/// Computes display aspect ratio (`oscillux_photo_display_aspect`).
#[wasm_bindgen(js_name = photoDisplayAspect)]
pub fn photo_display_aspect(
    orientation: u32,
    raw_width: u32,
    raw_height: u32,
) -> Result<f64, JsError> {
    let mut out = 0.0;
    // SAFETY: `out` holds one f64.
    let status =
        unsafe { oscillux_photo_display_aspect(orientation, raw_width, raw_height, &mut out) };
    if status != OSCILLUX_OK {
        return Err(refused("photo display aspect", status));
    }
    Ok(out)
}

/// Evaluated ELRC/LRC word-sweep state.
#[wasm_bindgen]
pub struct LyricsWordSweep(OscilluxLyricsWordSweep);

#[wasm_bindgen]
impl LyricsWordSweep {
    /// Word progress in `[0, 1]`.
    #[wasm_bindgen(getter)]
    pub fn progress(&self) -> f64 {
        self.0.progress
    }
    /// Active highlight envelope in `[0, 1]`.
    #[wasm_bindgen(getter)]
    pub fn highlight(&self) -> f64 {
        self.0.highlight
    }
    /// Calm glow in `[0, 1]`.
    #[wasm_bindgen(getter)]
    pub fn glow(&self) -> f64 {
        self.0.glow
    }
    /// Whether the word is currently sweeping.
    #[wasm_bindgen(getter = isActive)]
    pub fn is_active(&self) -> bool {
        self.0.is_active != 0
    }
    /// Whether the word is fully sung.
    #[wasm_bindgen(getter = isSung)]
    pub fn is_sung(&self) -> bool {
        self.0.is_sung != 0
    }
}

/// Evaluates word-sweep progress (`oscillux_lyrics_word_sweep`).
#[wasm_bindgen(js_name = lyricsWordSweep)]
pub fn lyrics_word_sweep(
    now_ms: f64,
    start_ms: f64,
    end_ms: f64,
    edge_softness: f64,
    reduce_motion: bool,
) -> Result<LyricsWordSweep, JsError> {
    let mut out = OscilluxLyricsWordSweep::default();
    // SAFETY: `out` is a valid initialized struct.
    let status = unsafe {
        oscillux_lyrics_word_sweep(
            now_ms,
            start_ms,
            end_ms,
            edge_softness,
            u32::from(reduce_motion),
            &mut out,
        )
    };
    if status != OSCILLUX_OK {
        return Err(refused("lyrics word sweep", status));
    }
    Ok(LyricsWordSweep(out))
}

/// Evaluated lyric line focus/glow/dim state.
#[wasm_bindgen]
pub struct LyricsLineFocus(OscilluxLyricsLineFocus);

#[wasm_bindgen]
impl LyricsLineFocus {
    /// Active line focus in `[0, 1]`.
    #[wasm_bindgen(getter)]
    pub fn focus(&self) -> f64 {
        self.0.focus
    }
    /// Opacity multiplier in `[0.18, 1.0]`.
    #[wasm_bindgen(getter)]
    pub fn opacity(&self) -> f64 {
        self.0.opacity
    }
    /// Complementary dim factor.
    #[wasm_bindgen(getter)]
    pub fn dim(&self) -> f64 {
        self.0.dim
    }
    /// Scale multiplier.
    #[wasm_bindgen(getter)]
    pub fn scale(&self) -> f64 {
        self.0.scale
    }
    /// Glow intensity.
    #[wasm_bindgen(getter)]
    pub fn glow(&self) -> f64 {
        self.0.glow
    }
    /// Normalized blur `[0, 1]`.
    #[wasm_bindgen(getter)]
    pub fn blur(&self) -> f64 {
        self.0.blur
    }
    /// Linear line progress in `[0, 1]`.
    #[wasm_bindgen(getter = lineProgress)]
    pub fn line_progress(&self) -> f64 {
        self.0.line_progress
    }
}

/// Evaluates line focus, glow, and dim state (`oscillux_lyrics_line_focus`).
#[wasm_bindgen(js_name = lyricsLineFocus)]
pub fn lyrics_line_focus(
    now_ms: f64,
    start_ms: f64,
    end_ms: f64,
    line_offset: i32,
    reduce_motion: bool,
) -> Result<LyricsLineFocus, JsError> {
    let mut out = OscilluxLyricsLineFocus::default();
    // SAFETY: `out` is a valid initialized struct.
    let status = unsafe {
        oscillux_lyrics_line_focus(
            now_ms,
            start_ms,
            end_ms,
            line_offset,
            u32::from(reduce_motion),
            &mut out,
        )
    };
    if status != OSCILLUX_OK {
        return Err(refused("lyrics line focus", status));
    }
    Ok(LyricsLineFocus(out))
}

/// Evaluated CD+G-aligned calm reactive backdrop parameters.
#[wasm_bindgen]
pub struct LyricsStageBackdrop(OscilluxLyricsStageBackdrop);

#[wasm_bindgen]
impl LyricsStageBackdrop {
    /// Base backdrop sRGB `[r, g, b]`.
    #[wasm_bindgen(getter = baseRgb)]
    pub fn base_rgb(&self) -> Vec<f64> {
        self.0.base_rgb.to_vec()
    }
    /// Primary glow sRGB `[r, g, b]`.
    #[wasm_bindgen(getter = primaryGlowRgb)]
    pub fn primary_glow_rgb(&self) -> Vec<f64> {
        self.0.primary_glow_rgb.to_vec()
    }
    /// Primary glow center `[x, y]`.
    #[wasm_bindgen(getter = primaryCenter)]
    pub fn primary_center(&self) -> Vec<f64> {
        self.0.primary_center.to_vec()
    }
    /// Primary glow radius.
    #[wasm_bindgen(getter = primaryRadius)]
    pub fn primary_radius(&self) -> f64 {
        self.0.primary_radius
    }
    /// Primary glow strength.
    #[wasm_bindgen(getter = primaryStrength)]
    pub fn primary_strength(&self) -> f64 {
        self.0.primary_strength
    }
    /// Secondary glow sRGB `[r, g, b]`.
    #[wasm_bindgen(getter = secondaryGlowRgb)]
    pub fn secondary_glow_rgb(&self) -> Vec<f64> {
        self.0.secondary_glow_rgb.to_vec()
    }
    /// Secondary glow center `[x, y]`.
    #[wasm_bindgen(getter = secondaryCenter)]
    pub fn secondary_center(&self) -> Vec<f64> {
        self.0.secondary_center.to_vec()
    }
    /// Secondary glow radius.
    #[wasm_bindgen(getter = secondaryRadius)]
    pub fn secondary_radius(&self) -> f64 {
        self.0.secondary_radius
    }
    /// Secondary glow strength.
    #[wasm_bindgen(getter = secondaryStrength)]
    pub fn secondary_strength(&self) -> f64 {
        self.0.secondary_strength
    }
    /// Vignette strength.
    #[wasm_bindgen(getter = vignetteStrength)]
    pub fn vignette_strength(&self) -> f64 {
        self.0.vignette_strength
    }
    /// Aspect ratio used for the backdrop evaluation.
    #[wasm_bindgen(getter)]
    pub fn aspect(&self) -> f64 {
        self.0.aspect
    }
    /// Calm reactive pulse in `[0, 1]`.
    #[wasm_bindgen(getter = reactivePulse)]
    pub fn reactive_pulse(&self) -> f64 {
        self.0.reactive_pulse
    }
}

/// Evaluates calm reactive stage backdrop parameters (`oscillux_lyrics_stage_backdrop`).
#[wasm_bindgen(js_name = lyricsStageBackdrop)]
#[allow(clippy::too_many_arguments)]
pub fn lyrics_stage_backdrop(
    stage_r: f64,
    stage_g: f64,
    stage_b: f64,
    now_ms: f64,
    aspect: f64,
    amplitude: f64,
    bass: f64,
    beat_phase: f64,
    is_playing: bool,
    reduce_motion: bool,
) -> Result<LyricsStageBackdrop, JsError> {
    let mut out = OscilluxLyricsStageBackdrop::default();
    // SAFETY: `out` is a valid initialized struct.
    let status = unsafe {
        oscillux_lyrics_stage_backdrop(
            stage_r,
            stage_g,
            stage_b,
            now_ms,
            aspect,
            amplitude,
            bass,
            beat_phase,
            u32::from(is_playing),
            u32::from(reduce_motion),
            &mut out,
        )
    };
    if status != OSCILLUX_OK {
        return Err(refused("lyrics stage backdrop", status));
    }
    Ok(LyricsStageBackdrop(out))
}

// ==== Sweet Fades ============================================================================

/// Crossfade gain curve shape (`OSCILLUX_SWEET_FADE_CURVE_*`).
#[wasm_bindgen]
pub enum SweetFadeCurve {
    EqualPower = 0,
    Linear = 1,
    SCurve = 2,
}

/// Configuration for Oscillux Sweet Fades (`OscilluxSweetFadeConfig`).
#[wasm_bindgen]
#[derive(Clone, Copy, Default)]
pub struct SweetFadeConfig(OscilluxSweetFadeConfig);

#[wasm_bindgen]
impl SweetFadeConfig {
    /// Creates defaults via `oscillux_sweet_fade_config_default`.
    #[wasm_bindgen(constructor)]
    pub fn new() -> Result<SweetFadeConfig, JsError> {
        let mut inner = OscilluxSweetFadeConfig::default();
        // SAFETY: `inner` has `struct_size` set by `Default`.
        let status = unsafe { oscillux_sweet_fade_config_default(&mut inner) };
        if status != OSCILLUX_OK {
            return Err(refused("sweet fade config", status));
        }
        Ok(Self(inner))
    }

    /// Whether to apply LUFS loudness matching.
    #[wasm_bindgen(getter = matchLoudness)]
    pub fn match_loudness(&self) -> bool {
        self.0.match_loudness != 0
    }
    #[wasm_bindgen(setter = matchLoudness)]
    pub fn set_match_loudness(&mut self, value: bool) {
        self.0.match_loudness = u32::from(value);
    }

    /// When `true`, forces a seamless gapless bypass for consecutive album tracks.
    #[wasm_bindgen(getter = consecutiveAlbumTracks)]
    pub fn consecutive_album_tracks(&self) -> bool {
        self.0.consecutive_album_tracks != 0
    }
    #[wasm_bindgen(setter = consecutiveAlbumTracks)]
    pub fn set_consecutive_album_tracks(&mut self, value: bool) {
        self.0.consecutive_album_tracks = u32::from(value);
    }
}

fields!(SweetFadeConfig {
    curve, set_curve, curve: u32;
    min_overlap_ms, set_min_overlap_ms, minOverlapMs: f64;
    target_overlap_ms, set_target_overlap_ms, targetOverlapMs: f64;
    max_overlap_ms, set_max_overlap_ms, maxOverlapMs: f64;
    silence_threshold_db, set_silence_threshold_db, silenceThresholdDb: f64;
    target_lufs, set_target_lufs, targetLufs: f64;
    max_true_peak_dbtp, set_max_true_peak_dbtp, maxTruePeakDbtp: f64;
    min_gain_db, set_min_gain_db, minGainDb: f64;
    max_gain_db, set_max_gain_db, maxGainDb: f64;
});

/// Per-track metadata for Sweet Fades planning (`OscilluxSweetFadeTrack`).
#[wasm_bindgen]
#[derive(Clone, Copy, Default)]
pub struct SweetFadeTrack(OscilluxSweetFadeTrack);

#[wasm_bindgen]
impl SweetFadeTrack {
    /// Creates a track metadata record for `sweetFadePlan`.
    #[wasm_bindgen(constructor)]
    pub fn new(
        #[wasm_bindgen(js_name = durationMs)] duration_ms: f64,
        #[wasm_bindgen(js_name = integratedLufs)] integrated_lufs: f64,
        #[wasm_bindgen(js_name = truePeakLinear)] true_peak_linear: f64,
    ) -> SweetFadeTrack {
        Self(OscilluxSweetFadeTrack {
            duration_ms,
            integrated_lufs,
            true_peak_linear,
        })
    }
}

fields!(SweetFadeTrack {
    duration_ms, set_duration_ms, durationMs: f64;
    integrated_lufs, set_integrated_lufs, integratedLufs: f64;
    true_peak_linear, set_true_peak_linear, truePeakLinear: f64;
});

/// Instantaneous loudness-matched crossfade gain pair (`OscilluxSweetFadeGains`).
#[wasm_bindgen]
pub struct SweetFadeGains(OscilluxSweetFadeGains);

#[wasm_bindgen]
impl SweetFadeGains {
    /// Outgoing track linear gain multiplier.
    #[wasm_bindgen(getter = outGain)]
    pub fn out_gain(&self) -> f64 {
        self.0.out_gain
    }
    /// Incoming track linear gain multiplier.
    #[wasm_bindgen(getter = inGain)]
    pub fn in_gain(&self) -> f64 {
        self.0.in_gain
    }
}

/// Planned crossfade or gapless-album bypass schedule (`OscilluxSweetFadePlan`).
#[wasm_bindgen]
pub struct SweetFadePlan(OscilluxSweetFadePlan);

#[wasm_bindgen]
impl SweetFadePlan {
    /// Curve identifier (`SweetFadeCurve`).
    #[wasm_bindgen(getter)]
    pub fn curve(&self) -> u32 {
        self.0.curve
    }
    /// Whether `consecutiveAlbumTracks` forced a gapless bypass.
    #[wasm_bindgen(getter = isGaplessBypass)]
    pub fn is_gapless_bypass(&self) -> bool {
        self.0.is_gapless_bypass != 0
    }
    /// Media timestamp in the outgoing track (ms) where the incoming track begins.
    #[wasm_bindgen(getter = outStartMs)]
    pub fn out_start_ms(&self) -> f64 {
        self.0.out_start_ms
    }
    /// Crossfade overlap duration in milliseconds (`0` for gapless bypass).
    #[wasm_bindgen(getter = overlapMs)]
    pub fn overlap_ms(&self) -> f64 {
        self.0.overlap_ms
    }
    /// Trailing silence trimmed from the outgoing track in milliseconds.
    #[wasm_bindgen(getter = trimOutMs)]
    pub fn trim_out_ms(&self) -> f64 {
        self.0.trim_out_ms
    }
    /// Leading silence trimmed from the incoming track in milliseconds.
    #[wasm_bindgen(getter = trimInMs)]
    pub fn trim_in_ms(&self) -> f64 {
        self.0.trim_in_ms
    }
    /// Detected natural fade-out ramp duration of the outgoing track in milliseconds.
    #[wasm_bindgen(getter = outFadeMs)]
    pub fn out_fade_ms(&self) -> f64 {
        self.0.out_fade_ms
    }
    /// Detected natural intro ramp duration of the incoming track in milliseconds.
    #[wasm_bindgen(getter = inFadeMs)]
    pub fn in_fade_ms(&self) -> f64 {
        self.0.in_fade_ms
    }
    /// Loudness-matched linear gain multiplier for the outgoing track.
    #[wasm_bindgen(getter = outGain)]
    pub fn out_gain(&self) -> f64 {
        self.0.out_gain
    }
    /// Loudness-matched linear gain multiplier for the incoming track.
    #[wasm_bindgen(getter = inGain)]
    pub fn in_gain(&self) -> f64 {
        self.0.in_gain
    }
    /// Evaluates loudness-matched crossfade gains at normalized progress in `[0, 1]`
    /// (`oscillux_sweet_fade_eval_gains`).
    #[wasm_bindgen(js_name = evalGains)]
    pub fn eval_gains(&self, progress: f64) -> Result<SweetFadeGains, JsError> {
        let mut out = OscilluxSweetFadeGains::default();
        // SAFETY: `self.0` and `out` are valid initialized structs.
        let status = unsafe { oscillux_sweet_fade_eval_gains(&self.0, progress, &mut out) };
        if status != OSCILLUX_OK {
            return Err(refused("sweet fade eval gains", status));
        }
        Ok(SweetFadeGains(out))
    }
}

fn buckets_from_flat(flat: &[f32]) -> Result<Vec<OscilluxWaveformBucket>, JsError> {
    if !flat.len().is_multiple_of(2) {
        return Err(refused("sweet fade buckets", INVALID));
    }
    Ok(flat
        .as_chunks::<2>()
        .0
        .iter()
        .map(|c| OscilluxWaveformBucket {
            peak: c[0],
            rms: c[1],
        })
        .collect())
}

/// Plans a smart crossfade or gapless-album bypass from track metadata and flat `[peak, rms, ...]`
/// waveform buckets (`oscillux_sweet_fade_plan`).
#[wasm_bindgen(js_name = sweetFadePlan)]
pub fn sweet_fade_plan(
    config: &SweetFadeConfig,
    outgoing: &SweetFadeTrack,
    #[wasm_bindgen(js_name = outBucketsFlat)] out_buckets_flat: &[f32],
    incoming: &SweetFadeTrack,
    #[wasm_bindgen(js_name = inBucketsFlat)] in_buckets_flat: &[f32],
) -> Result<SweetFadePlan, JsError> {
    let out_buckets = buckets_from_flat(out_buckets_flat)?;
    let in_buckets = buckets_from_flat(in_buckets_flat)?;
    let mut plan = OscilluxSweetFadePlan::default();
    // SAFETY: config, track metadata, bucket slices and output plan are valid.
    let status = unsafe {
        oscillux_sweet_fade_plan(
            &config.0,
            &outgoing.0,
            out_buckets.as_ptr(),
            out_buckets.len(),
            &incoming.0,
            in_buckets.as_ptr(),
            in_buckets.len(),
            &mut plan,
        )
    };
    if status != OSCILLUX_OK {
        return Err(refused("sweet fade plan", status));
    }
    Ok(SweetFadePlan(plan))
}
