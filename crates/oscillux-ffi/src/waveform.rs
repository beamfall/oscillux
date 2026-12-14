// SPDX-License-Identifier: AGPL-3.0-only
//! C interface for deterministic audio waveform envelopes and scrub-bar marker mapping.
//!
//! Stateless functions (`compute_*`, `resample`, `normalize`, `map_markers`) never allocate.
//! `oscillux_waveform_create` allocates the streaming bucket scratch once; `reset`, `push_*` and
//! `finish` never allocate.

use crate::{
    buffers, guard, guard_void, OSCILLUX_ERR_INVALID_ARGUMENT, OSCILLUX_ERR_NULL, OSCILLUX_OK,
};
use oscillux_core::waveform::{
    self, WaveformAccumulator, WaveformBucket, WaveformMarker, WaveformMarkerSpan, WaveformSummary,
};

/// `OSCILLUX_WAVEFORM_MARKER_CHAPTER`.
pub const MARKER_CHAPTER: u32 = waveform::MARKER_CHAPTER;
/// `OSCILLUX_WAVEFORM_MARKER_INTRO`.
pub const MARKER_INTRO: u32 = waveform::MARKER_INTRO;
/// `OSCILLUX_WAVEFORM_MARKER_OUTRO`.
pub const MARKER_OUTRO: u32 = waveform::MARKER_OUTRO;
/// `OSCILLUX_WAVEFORM_MARKER_CREDITS`.
pub const MARKER_CREDITS: u32 = waveform::MARKER_CREDITS;
/// `OSCILLUX_WAVEFORM_MARKER_RECAP`.
pub const MARKER_RECAP: u32 = waveform::MARKER_RECAP;
/// `OSCILLUX_WAVEFORM_MARKER_SPONSOR`.
pub const MARKER_SPONSOR: u32 = waveform::MARKER_SPONSOR;
/// `OSCILLUX_WAVEFORM_MARKER_AD`.
pub const MARKER_AD: u32 = waveform::MARKER_AD;
/// `OSCILLUX_WAVEFORM_MARKER_CUSTOM`.
pub const MARKER_CUSTOM: u32 = waveform::MARKER_CUSTOM;
/// `OSCILLUX_WAVEFORM_SKIP_MARKER_MASK`.
pub const SKIP_MARKER_MASK: u32 = waveform::SKIP_MARKER_MASK;

/// Re-exported `#[repr(C)]` bucket (`OscilluxWaveformBucket`).
pub type OscilluxWaveformBucket = WaveformBucket;
/// Re-exported `#[repr(C)]` summary (`OscilluxWaveformSummary`).
pub type OscilluxWaveformSummary = WaveformSummary;
/// Re-exported `#[repr(C)]` marker (`OscilluxWaveformMarker`).
pub type OscilluxWaveformMarker = WaveformMarker;
/// Re-exported `#[repr(C)]` marker span (`OscilluxWaveformMarkerSpan`).
pub type OscilluxWaveformMarkerSpan = WaveformMarkerSpan;

/// Opaque streaming waveform envelope handle.
pub struct OscilluxWaveform {
    acc: WaveformAccumulator,
    buckets: Box<[WaveformBucket]>,
}

/// Computes peak + RMS buckets from `frames` frames of interleaved `f32` PCM (`channels >= 1`).
///
/// # Safety
/// Pointers must be null or valid and aligned for the declared objects/buffers.
#[no_mangle]
pub unsafe extern "C" fn oscillux_waveform_compute_f32(
    samples: *const f32,
    frames: usize,
    channels: u32,
    out_buckets: *mut OscilluxWaveformBucket,
    bucket_count: usize,
    out_summary: *mut OscilluxWaveformSummary,
) -> i32 {
    guard(|| {
        let Some(out_summary) = out_summary.as_mut() else {
            return OSCILLUX_ERR_NULL;
        };
        if channels == 0 || bucket_count == 0 {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        }
        let Some(sample_len) = frames.checked_mul(channels as usize) else {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        };
        let samples = match buffers::input(samples, sample_len) {
            Ok(s) => s,
            Err(code) => return code,
        };
        let out_buckets = match buffers::output(out_buckets, bucket_count) {
            Ok(b) => b,
            Err(code) => return code,
        };
        match waveform::compute_f32(samples, channels as usize, out_buckets) {
            Ok(summary) => {
                *out_summary = summary;
                OSCILLUX_OK
            }
            Err(_) => OSCILLUX_ERR_INVALID_ARGUMENT,
        }
    })
}

/// Computes peak + RMS buckets from `frames` frames of interleaved `i16` PCM (`channels >= 1`).
///
/// # Safety
/// Pointers must be null or valid and aligned for the declared objects/buffers.
#[no_mangle]
pub unsafe extern "C" fn oscillux_waveform_compute_i16(
    samples: *const i16,
    frames: usize,
    channels: u32,
    out_buckets: *mut OscilluxWaveformBucket,
    bucket_count: usize,
    out_summary: *mut OscilluxWaveformSummary,
) -> i32 {
    guard(|| {
        let Some(out_summary) = out_summary.as_mut() else {
            return OSCILLUX_ERR_NULL;
        };
        if channels == 0 || bucket_count == 0 {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        }
        let Some(sample_len) = frames.checked_mul(channels as usize) else {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        };
        let samples = match buffers::input(samples, sample_len) {
            Ok(s) => s,
            Err(code) => return code,
        };
        let out_buckets = match buffers::output(out_buckets, bucket_count) {
            Ok(b) => b,
            Err(code) => return code,
        };
        match waveform::compute_i16(samples, channels as usize, out_buckets) {
            Ok(summary) => {
                *out_summary = summary;
                OSCILLUX_OK
            }
            Err(_) => OSCILLUX_ERR_INVALID_ARGUMENT,
        }
    })
}

/// Resamples `src_count` buckets into `dst_count` buckets while preserving peaks and power RMS.
///
/// # Safety
/// Pointers must be null or valid and aligned for the declared objects/buffers.
#[no_mangle]
pub unsafe extern "C" fn oscillux_waveform_resample(
    src: *const OscilluxWaveformBucket,
    src_count: usize,
    dst: *mut OscilluxWaveformBucket,
    dst_count: usize,
    out_summary: *mut OscilluxWaveformSummary,
) -> i32 {
    guard(|| {
        let Some(out_summary) = out_summary.as_mut() else {
            return OSCILLUX_ERR_NULL;
        };
        if src_count == 0 || dst_count == 0 {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        }
        let src = match buffers::input(src, src_count) {
            Ok(s) => s,
            Err(code) => return code,
        };
        let dst = match buffers::output(dst, dst_count) {
            Ok(d) => d,
            Err(code) => return code,
        };
        match waveform::resample(src, dst) {
            Ok(summary) => {
                *out_summary = summary;
                OSCILLUX_OK
            }
            Err(_) => OSCILLUX_ERR_INVALID_ARGUMENT,
        }
    })
}

/// Normalizes `buckets` in place so the peak becomes `1.0`, writing the gain factor to `out_scale`.
///
/// # Safety
/// Pointers must be null or valid and aligned for the declared objects/buffers.
#[no_mangle]
pub unsafe extern "C" fn oscillux_waveform_normalize(
    buckets: *mut OscilluxWaveformBucket,
    bucket_count: usize,
    out_scale: *mut f32,
) -> i32 {
    guard(|| {
        let Some(out_scale) = out_scale.as_mut() else {
            return OSCILLUX_ERR_NULL;
        };
        if bucket_count == 0 {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        }
        let buckets = match buffers::output(buckets, bucket_count) {
            Ok(b) => b,
            Err(code) => return code,
        };
        *out_scale = waveform::normalize(buckets);
        OSCILLUX_OK
    })
}

/// Maps `marker_count` markers onto `bucket_count` buckets for a track of `duration_seconds`.
///
/// # Safety
/// Pointers must be null or valid and aligned for the declared objects/buffers.
#[no_mangle]
pub unsafe extern "C" fn oscillux_waveform_map_markers(
    markers: *const OscilluxWaveformMarker,
    marker_count: usize,
    duration_seconds: f64,
    bucket_count: u32,
    out_spans: *mut OscilluxWaveformMarkerSpan,
) -> i32 {
    guard(|| {
        if bucket_count == 0 || !duration_seconds.is_finite() || duration_seconds < 0.0 {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        }
        let markers = match buffers::input(markers, marker_count) {
            Ok(m) => m,
            Err(code) => return code,
        };
        let out_spans = match buffers::output(out_spans, marker_count) {
            Ok(o) => o,
            Err(code) => return code,
        };
        match waveform::map_markers(markers, duration_seconds, bucket_count, out_spans) {
            Ok(_) => OSCILLUX_OK,
            Err(_) => OSCILLUX_ERR_INVALID_ARGUMENT,
        }
    })
}

/// Creates a streaming waveform accumulator targeting `bucket_count` buckets over `total_frames`.
///
/// # Safety
/// `out` must be null or valid and aligned for writes of `*mut OscilluxWaveform`.
#[no_mangle]
pub unsafe extern "C" fn oscillux_waveform_create(
    total_frames: u64,
    channels: u32,
    bucket_count: u32,
    out: *mut *mut OscilluxWaveform,
) -> i32 {
    guard(|| {
        let Some(out) = out.as_mut() else {
            return OSCILLUX_ERR_NULL;
        };
        *out = core::ptr::null_mut();
        let Ok(acc) = WaveformAccumulator::new(total_frames, channels, bucket_count) else {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        };
        let buckets = vec![WaveformBucket::default(); bucket_count as usize].into_boxed_slice();
        *out = Box::into_raw(Box::new(OscilluxWaveform { acc, buckets }));
        OSCILLUX_OK
    })
}

/// Frees a live `OscilluxWaveform` handle once; null is ignored.
///
/// # Safety
/// `handle` must be null or a live handle returned by `oscillux_waveform_create`.
#[no_mangle]
pub unsafe extern "C" fn oscillux_waveform_destroy(handle: *mut OscilluxWaveform) {
    guard_void(|| {
        if !handle.is_null() {
            drop(Box::from_raw(handle));
        }
    })
}

/// Resets a streaming waveform handle for a new stream with `total_frames` and `channels`.
///
/// # Safety
/// `handle` must be null or valid.
#[no_mangle]
pub unsafe extern "C" fn oscillux_waveform_reset(
    handle: *mut OscilluxWaveform,
    total_frames: u64,
    channels: u32,
) -> i32 {
    guard(|| {
        let Some(handle) = handle.as_mut() else {
            return OSCILLUX_ERR_NULL;
        };
        match handle.acc.reset(total_frames, channels) {
            Ok(()) => {
                handle.buckets.fill(WaveformBucket::default());
                OSCILLUX_OK
            }
            Err(_) => OSCILLUX_ERR_INVALID_ARGUMENT,
        }
    })
}

/// Feeds `frames` frames of interleaved `f32` PCM into a streaming waveform handle.
///
/// # Safety
/// `handle` and `samples` must be null or valid and aligned.
#[no_mangle]
pub unsafe extern "C" fn oscillux_waveform_push_f32(
    handle: *mut OscilluxWaveform,
    samples: *const f32,
    frames: usize,
) -> i32 {
    guard(|| {
        let Some(handle) = handle.as_mut() else {
            return OSCILLUX_ERR_NULL;
        };
        let Some(sample_len) = frames.checked_mul(handle.acc.channels() as usize) else {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        };
        let samples = match buffers::input(samples, sample_len) {
            Ok(s) => s,
            Err(code) => return code,
        };
        match handle.acc.push_f32(samples, &mut handle.buckets) {
            Ok(()) => OSCILLUX_OK,
            Err(_) => OSCILLUX_ERR_INVALID_ARGUMENT,
        }
    })
}

/// Feeds `frames` frames of interleaved `i16` PCM into a streaming waveform handle.
///
/// # Safety
/// `handle` and `samples` must be null or valid and aligned.
#[no_mangle]
pub unsafe extern "C" fn oscillux_waveform_push_i16(
    handle: *mut OscilluxWaveform,
    samples: *const i16,
    frames: usize,
) -> i32 {
    guard(|| {
        let Some(handle) = handle.as_mut() else {
            return OSCILLUX_ERR_NULL;
        };
        let Some(sample_len) = frames.checked_mul(handle.acc.channels() as usize) else {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        };
        let samples = match buffers::input(samples, sample_len) {
            Ok(s) => s,
            Err(code) => return code,
        };
        match handle.acc.push_i16(samples, &mut handle.buckets) {
            Ok(()) => OSCILLUX_OK,
            Err(_) => OSCILLUX_ERR_INVALID_ARGUMENT,
        }
    })
}

/// Finalizes a streaming waveform handle and copies its buckets and summary to the caller.
///
/// `bucket_count` must equal the `bucket_count` passed to `oscillux_waveform_create`.
///
/// # Safety
/// Pointers must be null or valid and aligned for the declared objects/buffers.
#[no_mangle]
pub unsafe extern "C" fn oscillux_waveform_finish(
    handle: *mut OscilluxWaveform,
    out_buckets: *mut OscilluxWaveformBucket,
    bucket_count: usize,
    out_summary: *mut OscilluxWaveformSummary,
) -> i32 {
    guard(|| {
        let Some(handle) = handle.as_mut() else {
            return OSCILLUX_ERR_NULL;
        };
        let Some(out_summary) = out_summary.as_mut() else {
            return OSCILLUX_ERR_NULL;
        };
        if bucket_count != handle.buckets.len() {
            return OSCILLUX_ERR_INVALID_ARGUMENT;
        }
        let out_buckets = match buffers::output(out_buckets, bucket_count) {
            Ok(b) => b,
            Err(code) => return code,
        };
        match handle.acc.finish(&mut handle.buckets) {
            Ok(summary) => {
                out_buckets.copy_from_slice(&handle.buckets);
                *out_summary = summary;
                OSCILLUX_OK
            }
            Err(_) => OSCILLUX_ERR_INVALID_ARGUMENT,
        }
    })
}
