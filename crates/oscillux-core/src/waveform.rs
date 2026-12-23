// SPDX-License-Identifier: AGPL-3.0-only
//! Deterministic audio waveform envelope computation and scrub-bar marker mapping.
//!
//! Computes peak + RMS bucket envelopes from `f32` or `i16` interleaved PCM samples with zero
//! runtime allocations, supports chunked streaming accumulation for long podcasts and audiobooks,
//! resamples existing envelopes for zoom/chapter views, and maps chapter/skip-segment markers onto
//! bucket coordinates.

use libm::{ceil, fabs, floor, sqrt};

/// Maximum number of waveform buckets accepted by one-shot or streaming APIs (~8 MiB).
pub const MAX_BUCKET_COUNT: u32 = 1_000_000;

/// Chapter boundary or spanned chapter marker.
pub const MARKER_CHAPTER: u32 = 0;
/// Intro skip segment.
pub const MARKER_INTRO: u32 = 1;
/// Outro skip segment.
pub const MARKER_OUTRO: u32 = 2;
/// End credits skip segment.
pub const MARKER_CREDITS: u32 = 3;
/// Recap skip segment.
pub const MARKER_RECAP: u32 = 4;
/// Sponsor read skip segment.
pub const MARKER_SPONSOR: u32 = 5;
/// Dynamic advertisement skip segment.
pub const MARKER_AD: u32 = 6;
/// Host-defined custom marker kind.
pub const MARKER_CUSTOM: u32 = 7;

/// Bitmask covering all skip-segment marker kinds (intro, outro, credits, recap, sponsor, ad).
pub const SKIP_MARKER_MASK: u32 = (1 << MARKER_INTRO)
    | (1 << MARKER_OUTRO)
    | (1 << MARKER_CREDITS)
    | (1 << MARKER_RECAP)
    | (1 << MARKER_SPONSOR)
    | (1 << MARKER_AD);

/// One time-slice bucket of an audio waveform envelope.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct WaveformBucket {
    /// Maximum absolute sample amplitude across all channels in this bucket (`0.0..=`).
    pub peak: f32,
    /// Root-mean-square amplitude across all samples in this bucket (`0.0..=`).
    pub rms: f32,
}

/// Summary statistics of a computed or resampled waveform envelope.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct WaveformSummary {
    /// Total PCM frames processed (or `0` when resampled without source frame counts).
    pub frame_count: u64,
    /// Number of buckets populated.
    pub bucket_count: u32,
    /// Number of populated buckets with `peak > 0.0`.
    pub active_buckets: u32,
    /// Maximum `peak` across all buckets.
    pub peak: f32,
    /// Global root-mean-square amplitude across all processed samples.
    pub rms: f32,
}

/// Chapter or skip-segment marker in media time (seconds).
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct WaveformMarker {
    /// Start timestamp in seconds (`>= 0.0`).
    pub start_seconds: f64,
    /// End timestamp in seconds (`>= start_seconds`; equal to `start_seconds` for point markers).
    pub end_seconds: f64,
    /// Marker kind (`MARKER_*`).
    pub kind: u32,
    /// Reserved field; must be `0`.
    pub reserved: u32,
}

/// Marker mapped onto scrub-bar bucket indices and normalized `[0.0, 1.0]` coordinates.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct WaveformMarkerSpan {
    /// Inclusive start bucket index in `0..=bucket_count`.
    pub start_bucket: u32,
    /// Exclusive end bucket index in `start_bucket..=bucket_count`.
    pub end_bucket: u32,
    /// Marker kind copied from [`WaveformMarker::kind`].
    pub kind: u32,
    /// `1` if the marker overlaps `[0, duration_seconds]`, `0` otherwise.
    pub valid: u32,
    /// Normalized start position in `[0.0, 1.0]`.
    pub start_norm: f64,
    /// Normalized end position in `[0.0, 1.0]`.
    pub end_norm: f64,
}

/// Errors returned by waveform envelope and marker functions.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WaveformError {
    /// `channels` was `0`.
    InvalidChannels,
    /// `out` bucket slice was empty (`bucket_count == 0`).
    EmptyBuckets,
    /// Interleaved `samples` length was not divisible by `channels`.
    UnalignedSamples,
    /// A floating-point PCM sample was `NaN` or infinite.
    NonFiniteSample,
    /// Streaming push exceeded `total_frames`.
    TooManyFrames,
    /// `bucket_count` exceeded [`MAX_BUCKET_COUNT`].
    TooManyBuckets,
    /// `duration_seconds` was non-finite or negative.
    InvalidDuration,
    /// A [`WaveformMarker`] had non-finite timestamps, `end < start`, or non-zero `reserved`.
    InvalidMarker,
}

fn validate_pcm_args(
    sample_len: usize,
    channels: usize,
    bucket_count: usize,
) -> Result<u64, WaveformError> {
    if channels == 0 {
        return Err(WaveformError::InvalidChannels);
    }
    if bucket_count == 0 {
        return Err(WaveformError::EmptyBuckets);
    }
    if bucket_count > MAX_BUCKET_COUNT as usize {
        return Err(WaveformError::TooManyBuckets);
    }
    if sample_len % channels != 0 {
        return Err(WaveformError::UnalignedSamples);
    }
    Ok((sample_len / channels) as u64)
}

#[inline]
fn bucket_end_frame(bucket: usize, total_frames: u64, bucket_count: usize) -> u64 {
    (((bucket as u128 + 1) * u128::from(total_frames)) / (bucket_count as u128)) as u64
}

#[inline]
fn bucket_start_frame(bucket: usize, total_frames: u64, bucket_count: usize) -> u64 {
    ((bucket as u128 * u128::from(total_frames)) / (bucket_count as u128)) as u64
}

/// Computes deterministic peak + RMS envelope buckets from interleaved `f32` PCM `samples`.
///
/// Writes `out.len()` buckets without allocating. Rejects non-finite (`NaN` / `±Inf`) samples.
pub fn compute_f32(
    samples: &[f32],
    channels: usize,
    out: &mut [WaveformBucket],
) -> Result<WaveformSummary, WaveformError> {
    let total_frames = validate_pcm_args(samples.len(), channels, out.len())?;
    for &s in samples {
        if !s.is_finite() {
            return Err(WaveformError::NonFiniteSample);
        }
    }
    let mut acc = WaveformAccumulator::new(total_frames, channels as u32, out.len() as u32)?;
    acc.push_f32(samples, out)?;
    acc.finish(out)
}

/// Computes deterministic peak + RMS envelope buckets from interleaved `i16` PCM `samples`.
///
/// Samples are normalized by `1.0 / 32768.0` (`-32768` maps to `1.0` peak). Writes `out.len()`
/// buckets without allocating.
pub fn compute_i16(
    samples: &[i16],
    channels: usize,
    out: &mut [WaveformBucket],
) -> Result<WaveformSummary, WaveformError> {
    let total_frames = validate_pcm_args(samples.len(), channels, out.len())?;
    let mut acc = WaveformAccumulator::new(total_frames, channels as u32, out.len() as u32)?;
    acc.push_i16(samples, out)?;
    acc.finish(out)
}

/// Zero-allocation streaming waveform accumulator for chunked PCM decoding.
///
/// Produces bit-identical output to [`compute_f32`] and [`compute_i16`] when fed all frames of
/// `total_frames` in any chunk partition.
#[derive(Clone, Debug)]
pub struct WaveformAccumulator {
    total_frames: u64,
    channels: u32,
    bucket_count: u32,
    frames_seen: u64,
    current_bucket: usize,
    next_end_frame: u64,
    bucket_peak: f64,
    bucket_sum_sq: f64,
    bucket_sample_count: u64,
    global_peak: f64,
    global_sum_sq: f64,
    global_sample_count: u64,
    active_buckets: u32,
    finished: bool,
}

impl WaveformAccumulator {
    /// Creates an accumulator targeting `bucket_count` buckets over `total_frames` PCM frames.
    pub fn new(total_frames: u64, channels: u32, bucket_count: u32) -> Result<Self, WaveformError> {
        if channels == 0 {
            return Err(WaveformError::InvalidChannels);
        }
        if bucket_count == 0 {
            return Err(WaveformError::EmptyBuckets);
        }
        if bucket_count > MAX_BUCKET_COUNT {
            return Err(WaveformError::TooManyBuckets);
        }
        let next_end_frame = bucket_end_frame(0, total_frames, bucket_count as usize);
        Ok(Self {
            total_frames,
            channels,
            bucket_count,
            frames_seen: 0,
            current_bucket: 0,
            next_end_frame,
            bucket_peak: 0.0,
            bucket_sum_sq: 0.0,
            bucket_sample_count: 0,
            global_peak: 0.0,
            global_sum_sq: 0.0,
            global_sample_count: 0,
            active_buckets: 0,
            finished: false,
        })
    }

    /// Resets the accumulator for a new stream with the configured `bucket_count`.
    pub fn reset(&mut self, total_frames: u64, channels: u32) -> Result<(), WaveformError> {
        if channels == 0 {
            return Err(WaveformError::InvalidChannels);
        }
        self.total_frames = total_frames;
        self.channels = channels;
        self.frames_seen = 0;
        self.current_bucket = 0;
        self.next_end_frame = bucket_end_frame(0, total_frames, self.bucket_count as usize);
        self.bucket_peak = 0.0;
        self.bucket_sum_sq = 0.0;
        self.bucket_sample_count = 0;
        self.global_peak = 0.0;
        self.global_sum_sq = 0.0;
        self.global_sample_count = 0;
        self.active_buckets = 0;
        self.finished = false;
        Ok(())
    }

    /// Number of buckets configured for this accumulator.
    #[must_use]
    pub const fn bucket_count(&self) -> u32 {
        self.bucket_count
    }

    /// Number of interleaved channels configured for this accumulator.
    #[must_use]
    pub const fn channels(&self) -> u32 {
        self.channels
    }

    /// Number of PCM frames pushed so far.
    #[must_use]
    pub const fn frames_seen(&self) -> u64 {
        self.frames_seen
    }

    fn check_push_preconditions(
        &self,
        sample_len: usize,
        out_len: usize,
    ) -> Result<u64, WaveformError> {
        if out_len < self.bucket_count as usize {
            return Err(WaveformError::EmptyBuckets);
        }
        let ch = self.channels as usize;
        if sample_len % ch != 0 {
            return Err(WaveformError::UnalignedSamples);
        }
        let frames = (sample_len / ch) as u64;
        if self.finished || self.frames_seen.saturating_add(frames) > self.total_frames {
            return Err(WaveformError::TooManyFrames);
        }
        Ok(frames)
    }

    #[inline]
    fn step_frame(&mut self, frame_peak: f64, frame_sum_sq: f64, out: &mut [WaveformBucket]) {
        let ch_count = u64::from(self.channels);
        if frame_peak > self.global_peak {
            self.global_peak = frame_peak;
        }
        self.global_sum_sq += frame_sum_sq;
        self.global_sample_count += ch_count;

        let b_count = self.bucket_count as usize;
        if self.total_frames < self.bucket_count as u64 {
            let f_rms = (sqrt(frame_sum_sq / ch_count as f64) as f32).min(frame_peak as f32);
            let f_peak = frame_peak as f32;
            let frame_idx = self.frames_seen;
            while self.current_bucket < b_count
                && bucket_start_frame(self.current_bucket, self.total_frames, b_count) == frame_idx
            {
                out[self.current_bucket] = WaveformBucket {
                    peak: f_peak,
                    rms: f_rms,
                };
                if f_peak > 0.0 {
                    self.active_buckets += 1;
                }
                self.current_bucket += 1;
            }
            self.frames_seen += 1;
            return;
        }

        if frame_peak > self.bucket_peak {
            self.bucket_peak = frame_peak;
        }
        self.bucket_sum_sq += frame_sum_sq;
        self.bucket_sample_count += ch_count;
        self.frames_seen += 1;

        while self.current_bucket < b_count && self.frames_seen == self.next_end_frame {
            let peak = self.bucket_peak as f32;
            let rms = if self.bucket_sample_count > 0 {
                (sqrt(self.bucket_sum_sq / self.bucket_sample_count as f64) as f32).min(peak)
            } else {
                0.0
            };
            out[self.current_bucket] = WaveformBucket { peak, rms };
            if peak > 0.0 {
                self.active_buckets += 1;
            }
            self.current_bucket += 1;
            self.bucket_peak = 0.0;
            self.bucket_sum_sq = 0.0;
            self.bucket_sample_count = 0;
            if self.current_bucket < b_count {
                self.next_end_frame =
                    bucket_end_frame(self.current_bucket, self.total_frames, b_count);
            }
        }
    }

    /// Feeds interleaved `f32` PCM samples, finalizing completed buckets directly into `out`.
    pub fn push_f32(
        &mut self,
        samples: &[f32],
        out: &mut [WaveformBucket],
    ) -> Result<(), WaveformError> {
        let frames = self.check_push_preconditions(samples.len(), out.len())?;
        for &s in samples {
            if !s.is_finite() {
                return Err(WaveformError::NonFiniteSample);
            }
        }
        let ch = self.channels as usize;
        for frame_idx in 0..frames as usize {
            let base = frame_idx * ch;
            let mut f_peak = 0.0_f64;
            let mut f_sq = 0.0_f64;
            for &s in &samples[base..base + ch] {
                let v = f64::from(s);
                let a = fabs(v);
                if a > f_peak {
                    f_peak = a;
                }
                f_sq += v * v;
            }
            self.step_frame(f_peak, f_sq, out);
        }
        Ok(())
    }

    /// Feeds interleaved `i16` PCM samples, finalizing completed buckets directly into `out`.
    pub fn push_i16(
        &mut self,
        samples: &[i16],
        out: &mut [WaveformBucket],
    ) -> Result<(), WaveformError> {
        const INV_I16: f64 = 1.0 / 32768.0;
        let frames = self.check_push_preconditions(samples.len(), out.len())?;
        let ch = self.channels as usize;
        for frame_idx in 0..frames as usize {
            let base = frame_idx * ch;
            let mut f_peak = 0.0_f64;
            let mut f_sq = 0.0_f64;
            for &s in &samples[base..base + ch] {
                let v = f64::from(s) * INV_I16;
                let a = fabs(v);
                if a > f_peak {
                    f_peak = a;
                }
                f_sq += v * v;
            }
            self.step_frame(f_peak, f_sq, out);
        }
        Ok(())
    }

    /// Finalizes any remaining buckets (zero-filling trailing empty buckets if stopped early)
    /// and returns [`WaveformSummary`].
    pub fn finish(&mut self, out: &mut [WaveformBucket]) -> Result<WaveformSummary, WaveformError> {
        let b_count = self.bucket_count as usize;
        if out.len() < b_count {
            return Err(WaveformError::EmptyBuckets);
        }
        if !self.finished {
            if self.current_bucket < b_count && self.bucket_sample_count > 0 {
                let peak = self.bucket_peak as f32;
                let rms =
                    (sqrt(self.bucket_sum_sq / self.bucket_sample_count as f64) as f32).min(peak);
                out[self.current_bucket] = WaveformBucket { peak, rms };
                if peak > 0.0 {
                    self.active_buckets += 1;
                }
                self.current_bucket += 1;
            }
            for bucket in &mut out[self.current_bucket..b_count] {
                *bucket = WaveformBucket::default();
            }
            self.current_bucket = b_count;
            self.finished = true;
        }
        let global_peak = self.global_peak as f32;
        let global_rms = if self.global_sample_count > 0 {
            (sqrt(self.global_sum_sq / self.global_sample_count as f64) as f32).min(global_peak)
        } else {
            0.0
        };
        Ok(WaveformSummary {
            frame_count: self.frames_seen,
            bucket_count: self.bucket_count,
            active_buckets: self.active_buckets,
            peak: global_peak,
            rms: global_rms,
        })
    }
}

/// Resamples (downsamples or upsamples) an existing `src` bucket slice into `dst` without
/// allocation, preserving true max-peak and power-RMS energy.
pub fn resample(
    src: &[WaveformBucket],
    dst: &mut [WaveformBucket],
) -> Result<WaveformSummary, WaveformError> {
    if src.is_empty() || dst.is_empty() {
        return Err(WaveformError::EmptyBuckets);
    }
    if dst.len() > MAX_BUCKET_COUNT as usize {
        return Err(WaveformError::TooManyBuckets);
    }
    for b in src {
        if !b.peak.is_finite() || !b.rms.is_finite() {
            return Err(WaveformError::NonFiniteSample);
        }
    }
    let s_len = src.len();
    let d_len = dst.len();
    let mut global_peak = 0.0_f32;
    let mut global_rms_sq = 0.0_f64;
    let mut active = 0_u32;

    for (di, out) in dst.iter_mut().enumerate() {
        let s0 = ((di as u128 * s_len as u128) / d_len as u128) as usize;
        let s1 = (((di as u128 + 1) * s_len as u128) / d_len as u128) as usize;
        if s_len < d_len || s1 <= s0 {
            let b = src[s0.min(s_len - 1)];
            let peak = b.peak.max(0.0);
            let rms = b.rms.max(0.0).min(peak);
            *out = WaveformBucket { peak, rms };
        } else {
            let mut peak = 0.0_f32;
            let mut sum_sq = 0.0_f64;
            let count = (s1 - s0) as f64;
            for b in &src[s0..s1] {
                let bp = b.peak.max(0.0);
                let br = b.rms.max(0.0).min(bp);
                if bp > peak {
                    peak = bp;
                }
                sum_sq += f64::from(br) * f64::from(br);
            }
            let rms = (sqrt(sum_sq / count) as f32).min(peak);
            *out = WaveformBucket { peak, rms };
        }
        if out.peak > 0.0 {
            active += 1;
            if out.peak > global_peak {
                global_peak = out.peak;
            }
        }
        global_rms_sq += f64::from(out.rms) * f64::from(out.rms);
    }

    let global_rms = (sqrt(global_rms_sq / d_len as f64) as f32).min(global_peak);
    Ok(WaveformSummary {
        frame_count: 0,
        bucket_count: d_len as u32,
        active_buckets: active,
        peak: global_peak,
        rms: global_rms,
    })
}

/// Normalizes `buckets` in place so the highest `peak` becomes `1.0` while preserving peak/RMS
/// ratios. Returns the applied gain factor (`0.0` if every bucket is silent or unscalable).
pub fn normalize(buckets: &mut [WaveformBucket]) -> f32 {
    let mut max_peak = 0.0_f32;
    for b in buckets.iter() {
        if b.peak.is_finite() && b.peak > max_peak {
            max_peak = b.peak;
        }
    }
    if max_peak <= 0.0 {
        return 0.0;
    }
    let scale_f64 = 1.0_f64 / f64::from(max_peak);
    if !scale_f64.is_finite() || scale_f64 > f64::from(f32::MAX) {
        return 0.0;
    }
    let scale = scale_f64 as f32;
    for b in buckets.iter_mut() {
        if !b.peak.is_finite() || b.peak <= 0.0 {
            b.peak = 0.0;
            b.rms = 0.0;
        } else {
            b.peak = ((f64::from(b.peak) * scale_f64).min(1.0)) as f32;
            let rms = if b.rms.is_finite() && b.rms > 0.0 {
                (f64::from(b.rms) * scale_f64) as f32
            } else {
                0.0
            };
            b.rms = rms.min(b.peak);
        }
    }
    scale
}

/// Maps one chapter or skip-segment marker onto scrub-bar bucket coordinates.
pub fn map_marker(
    marker: WaveformMarker,
    duration_seconds: f64,
    bucket_count: u32,
) -> Result<WaveformMarkerSpan, WaveformError> {
    if !duration_seconds.is_finite() || duration_seconds < 0.0 {
        return Err(WaveformError::InvalidDuration);
    }
    if bucket_count == 0 {
        return Err(WaveformError::EmptyBuckets);
    }
    if bucket_count > MAX_BUCKET_COUNT {
        return Err(WaveformError::TooManyBuckets);
    }
    if !marker.start_seconds.is_finite()
        || !marker.end_seconds.is_finite()
        || marker.end_seconds < marker.start_seconds
        || marker.reserved != 0
    {
        return Err(WaveformError::InvalidMarker);
    }
    if duration_seconds == 0.0
        || marker.end_seconds < 0.0
        || marker.start_seconds > duration_seconds
        || (marker.end_seconds > marker.start_seconds
            && (marker.end_seconds <= 0.0 || marker.start_seconds >= duration_seconds))
    {
        return Ok(WaveformMarkerSpan {
            start_bucket: 0,
            end_bucket: 0,
            kind: marker.kind,
            valid: 0,
            start_norm: 0.0,
            end_norm: 0.0,
        });
    }

    let s = marker.start_seconds.clamp(0.0, duration_seconds);
    let e = marker.end_seconds.clamp(s, duration_seconds);
    let start_norm = (s / duration_seconds).clamp(0.0, 1.0);
    let end_norm = (e / duration_seconds).clamp(start_norm, 1.0);
    let bc = f64::from(bucket_count);
    let start_bucket = (floor(start_norm * bc) as u32).min(bucket_count - 1);
    let end_bucket = if e == s {
        start_bucket
    } else {
        (ceil(end_norm * bc) as u32).clamp(start_bucket, bucket_count)
    };
    Ok(WaveformMarkerSpan {
        start_bucket,
        end_bucket,
        kind: marker.kind,
        valid: 1,
        start_norm,
        end_norm,
    })
}

/// Maps `markers` into `out` (`out.len() >= markers.len()`); returns the number of spans written.
pub fn map_markers(
    markers: &[WaveformMarker],
    duration_seconds: f64,
    bucket_count: u32,
    out: &mut [WaveformMarkerSpan],
) -> Result<usize, WaveformError> {
    if out.len() < markers.len() {
        return Err(WaveformError::EmptyBuckets);
    }
    for (idx, &m) in markers.iter().enumerate() {
        out[idx] = map_marker(m, duration_seconds, bucket_count)?;
    }
    Ok(markers.len())
}

/// Returns the index of the first marker whose `[start_seconds, end_seconds)` contains
/// `time_seconds` and whose `kind` bit is set in `kind_mask`.
#[must_use]
pub fn active_marker_index(
    markers: &[WaveformMarker],
    time_seconds: f64,
    kind_mask: u32,
) -> Option<usize> {
    if !time_seconds.is_finite() {
        return None;
    }
    for (idx, m) in markers.iter().enumerate() {
        let bit = 1_u32.checked_shl(m.kind).unwrap_or(0);
        if (bit & kind_mask) != 0 && m.start_seconds <= time_seconds && time_seconds < m.end_seconds
        {
            return Some(idx);
        }
    }
    None
}

/// Returns the index of the active chapter (`kind == MARKER_CHAPTER`) at `time_seconds`.
///
/// Works for both ranged chapters (`start <= t < end`) and point chapter boundaries
/// (`start == end`), picking the latest chapter whose `start_seconds <= time_seconds`.
#[must_use]
pub fn active_chapter_index(markers: &[WaveformMarker], time_seconds: f64) -> Option<usize> {
    if !time_seconds.is_finite() {
        return None;
    }
    let mut best: Option<(usize, f64)> = None;
    for (idx, m) in markers.iter().enumerate() {
        if m.kind != MARKER_CHAPTER {
            continue;
        }
        if m.end_seconds > m.start_seconds {
            if m.start_seconds <= time_seconds && time_seconds < m.end_seconds {
                return Some(idx);
            }
        } else if m.start_seconds <= time_seconds
            && best.is_none_or(|(_, prev_start)| m.start_seconds >= prev_start)
        {
            best = Some((idx, m.start_seconds));
        }
    }
    best.map(|(idx, _)| idx)
}

#[cfg(test)]
mod tests {
    use super::*;
    use alloc::vec;
    use alloc::vec::Vec;
    use libm::sin;

    #[test]
    fn validates_errors() {
        let mut out = [WaveformBucket::default(); 4];
        assert_eq!(
            compute_f32(&[], 0, &mut out),
            Err(WaveformError::InvalidChannels)
        );
        assert_eq!(
            compute_f32(&[], 1, &mut []),
            Err(WaveformError::EmptyBuckets)
        );
        assert_eq!(
            compute_f32(&[0.1, 0.2, 0.3], 2, &mut out),
            Err(WaveformError::UnalignedSamples)
        );
        assert_eq!(
            compute_f32(&[0.1, f32::NAN], 1, &mut out),
            Err(WaveformError::NonFiniteSample)
        );
        assert_eq!(
            compute_f32(&[f32::INFINITY, 0.0], 1, &mut out),
            Err(WaveformError::NonFiniteSample)
        );
        assert_eq!(
            compute_i16(&[1, 2, 3], 2, &mut out),
            Err(WaveformError::UnalignedSamples)
        );
    }

    #[test]
    fn empty_input_zeroes_buckets() {
        let mut out = [WaveformBucket {
            peak: 9.0,
            rms: 9.0,
        }; 8];
        let summary = compute_f32(&[], 2, &mut out).unwrap();
        assert_eq!(summary.frame_count, 0);
        assert_eq!(summary.bucket_count, 8);
        assert_eq!(summary.active_buckets, 0);
        assert_eq!(summary.peak, 0.0);
        assert_eq!(summary.rms, 0.0);
        assert!(out.iter().all(|b| b.peak == 0.0 && b.rms == 0.0));
    }

    #[test]
    fn peak_and_rms_accuracy_mono_and_stereo() {
        // Constant 0.5 mono -> peak=0.5, rms=0.5
        let mono = vec![0.5_f32; 400];
        let mut out = [WaveformBucket::default(); 10];
        let s = compute_f32(&mono, 1, &mut out).unwrap();
        assert_eq!(s.frame_count, 400);
        assert_eq!(s.active_buckets, 10);
        assert!((s.peak - 0.5).abs() < 1e-6);
        assert!((s.rms - 0.5).abs() < 1e-6);
        for b in out {
            assert!((b.peak - 0.5).abs() < 1e-6);
            assert!((b.rms - 0.5).abs() < 1e-6);
        }

        // Hard-panned stereo: L=1.0, R=0.0 -> peak=1.0, rms=sqrt(0.5)
        let mut stereo = Vec::with_capacity(200);
        for _ in 0..100 {
            stereo.push(1.0);
            stereo.push(0.0);
        }
        let mut out2 = [WaveformBucket::default(); 5];
        let s2 = compute_f32(&stereo, 2, &mut out2).unwrap();
        assert!((s2.peak - 1.0).abs() < 1e-6);
        assert!((s2.rms - sqrt(0.5) as f32).abs() < 1e-5);
        for b in out2 {
            assert!((b.peak - 1.0).abs() < 1e-6);
            assert!((b.rms - sqrt(0.5) as f32).abs() < 1e-5);
            assert!(b.rms <= b.peak);
        }
    }

    #[test]
    fn i16_matches_f32_scaled() {
        let i16_samples: Vec<i16> = vec![-32768, 16384, 0, -16384, 32767, 0, 8192, -8192];
        let f32_samples: Vec<f32> = i16_samples
            .iter()
            .map(|&v| f32::from(v) / 32768.0)
            .collect();
        let mut b_i16 = [WaveformBucket::default(); 4];
        let mut b_f32 = [WaveformBucket::default(); 4];
        let s_i16 = compute_i16(&i16_samples, 2, &mut b_i16).unwrap();
        let s_f32 = compute_f32(&f32_samples, 2, &mut b_f32).unwrap();
        assert_eq!(s_i16, s_f32);
        assert_eq!(b_i16, b_f32);
    }

    #[test]
    fn streaming_matches_one_shot_bit_for_bit() {
        // Non-divisible frame count (1373 frames, stereo) across uneven chunk sizes.
        let total_frames = 1373;
        let mut pcm = Vec::with_capacity(total_frames * 2);
        for i in 0..total_frames {
            let t = i as f64 * 0.037;
            pcm.push((0.8 * sin(t)) as f32);
            pcm.push((0.4 * sin(t * 2.3 + 0.5)) as f32);
        }
        let mut expected = [WaveformBucket::default(); 47];
        let exp_sum = compute_f32(&pcm, 2, &mut expected).unwrap();

        let mut streamed = [WaveformBucket::default(); 47];
        let mut acc = WaveformAccumulator::new(total_frames as u64, 2, 47).unwrap();
        let mut frame_off = 0;
        for chunk_frames in [1, 13, 128, 255, 7, 500, 9999] {
            if frame_off >= total_frames {
                break;
            }
            let take = chunk_frames.min(total_frames - frame_off);
            let s0 = frame_off * 2;
            let s1 = (frame_off + take) * 2;
            acc.push_f32(&pcm[s0..s1], &mut streamed).unwrap();
            frame_off += take;
        }
        let str_sum = acc.finish(&mut streamed).unwrap();
        assert_eq!(str_sum, exp_sum);
        assert_eq!(streamed, expected);
    }

    #[test]
    fn fewer_frames_than_buckets_matches_streaming() {
        let pcm = [0.2_f32, -0.8, 0.5];
        let mut one_shot = [WaveformBucket::default(); 10];
        let s1 = compute_f32(&pcm, 1, &mut one_shot).unwrap();

        let mut streamed = [WaveformBucket::default(); 10];
        let mut acc = WaveformAccumulator::new(3, 1, 10).unwrap();
        acc.push_f32(&pcm[..1], &mut streamed).unwrap();
        acc.push_f32(&pcm[1..], &mut streamed).unwrap();
        let s2 = acc.finish(&mut streamed).unwrap();
        assert_eq!(s1, s2);
        assert_eq!(one_shot, streamed);
        assert!(one_shot.iter().all(|b| b.peak > 0.0));
    }

    #[test]
    fn resample_and_normalize_preserve_energy_and_peaks() {
        let src = [
            WaveformBucket {
                peak: 0.2,
                rms: 0.1,
            },
            WaveformBucket {
                peak: 0.5,
                rms: 0.3,
            },
            WaveformBucket {
                peak: 0.1,
                rms: 0.05,
            },
            WaveformBucket {
                peak: 0.4,
                rms: 0.2,
            },
        ];
        let mut dst = [WaveformBucket::default(); 2];
        let summary = resample(&src, &mut dst).unwrap();
        assert!((dst[0].peak - 0.5).abs() < 1e-6);
        assert!((dst[1].peak - 0.4).abs() < 1e-6);
        assert!((summary.peak - 0.5).abs() < 1e-6);
        assert!(dst[0].rms <= dst[0].peak && dst[1].rms <= dst[1].peak);

        let scale = normalize(&mut dst);
        assert!((scale - 2.0).abs() < 1e-6);
        assert!((dst[0].peak - 1.0).abs() < 1e-6);
        assert!((dst[1].peak - 0.8).abs() < 1e-6);
    }

    #[test]
    fn markers_map_chapters_and_skip_segments() {
        let markers = [
            WaveformMarker {
                start_seconds: 0.0,
                end_seconds: 0.0,
                kind: MARKER_CHAPTER,
                reserved: 0,
            },
            WaveformMarker {
                start_seconds: 5.0,
                end_seconds: 25.0,
                kind: MARKER_INTRO,
                reserved: 0,
            },
            WaveformMarker {
                start_seconds: 60.0,
                end_seconds: 60.0,
                kind: MARKER_CHAPTER,
                reserved: 0,
            },
            WaveformMarker {
                start_seconds: 100.0,
                end_seconds: 120.0,
                kind: MARKER_CREDITS,
                reserved: 0,
            },
            WaveformMarker {
                start_seconds: 130.0,
                end_seconds: 140.0,
                kind: MARKER_OUTRO,
                reserved: 0,
            },
        ];
        let mut spans = [WaveformMarkerSpan::default(); 5];
        let n = map_markers(&markers, 120.0, 120, &mut spans).unwrap();
        assert_eq!(n, 5);
        assert_eq!(spans[0].valid, 1);
        assert_eq!(spans[0].start_bucket, 0);
        assert_eq!(spans[0].end_bucket, 0);
        assert_eq!(spans[1].valid, 1);
        assert_eq!(spans[1].start_bucket, 5);
        assert_eq!(spans[1].end_bucket, 25);
        assert_eq!(spans[3].start_bucket, 100);
        assert_eq!(spans[3].end_bucket, 120);
        assert_eq!(spans[4].valid, 0);

        assert_eq!(
            active_marker_index(&markers, 10.0, SKIP_MARKER_MASK),
            Some(1)
        );
        assert_eq!(active_marker_index(&markers, 40.0, SKIP_MARKER_MASK), None);
        assert_eq!(
            active_marker_index(&markers, 110.0, SKIP_MARKER_MASK),
            Some(3)
        );
        assert_eq!(active_chapter_index(&markers, 10.0), Some(0));
        assert_eq!(active_chapter_index(&markers, 60.0), Some(2));
    }

    #[test]
    fn guards_subnormal_normalize_nan_resample_max_buckets_and_end_point_marker() {
        assert_eq!(
            WaveformAccumulator::new(100, 1, MAX_BUCKET_COUNT + 1).unwrap_err(),
            WaveformError::TooManyBuckets
        );

        // Subnormal max_peak must not blow up silent buckets to 1.0.
        let mut subnormal = [
            WaveformBucket {
                peak: 0.0,
                rms: 0.0,
            },
            WaveformBucket {
                peak: 1e-40,
                rms: 1e-40,
            },
        ];
        assert_eq!(normalize(&mut subnormal), 0.0);
        assert_eq!(subnormal[0].peak, 0.0);

        // Non-finite buckets must be rejected in resample and sanitized in normalize.
        let bad = [WaveformBucket {
            peak: f32::NAN,
            rms: 0.0,
        }];
        let mut dst = [WaveformBucket::default(); 1];
        assert_eq!(
            resample(&bad, &mut dst).unwrap_err(),
            WaveformError::NonFiniteSample
        );

        // Point marker at exact duration_seconds must stay in-bounds (< bucket_count).
        let end_point = WaveformMarker {
            start_seconds: 120.0,
            end_seconds: 120.0,
            kind: MARKER_CHAPTER,
            reserved: 0,
        };
        let span = map_marker(end_point, 120.0, 16).unwrap();
        assert_eq!(span.valid, 1);
        assert_eq!(span.start_bucket, 15);
        assert_eq!(span.end_bucket, 15);
    }
}
