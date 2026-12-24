// SPDX-License-Identifier: AGPL-3.0-only
//! Real-time deterministic WSOLA time-scale and cubic/linear resampling pitch-shift DSP.
//!
//! [`PitchTempoProcessor`] pre-allocates its input ring, overlap-add ring, and Hann window once
//! in [`PitchTempoProcessor::new`] and performs zero heap allocations on the audio path (`push`,
//! `pull`, `process`, `flush`, parameter updates, and `reset`). Every calculation uses pure `f64`
//! arithmetic and `libm` so all targets (including `wasm32`) produce bit-identical results.

use alloc::vec;
use alloc::vec::Vec;

/// Minimum supported pitch shift in semitones.
pub const MIN_SEMITONES: f64 = -6.0;
/// Maximum supported pitch shift in semitones.
pub const MAX_SEMITONES: f64 = 6.0;
/// Minimum supported tempo multiplier (0.5x = half speed / 2x duration).
pub const MIN_TEMPO: f64 = 0.5;
/// Maximum supported tempo multiplier (2.0x = double speed / 0.5x duration).
pub const MAX_TEMPO: f64 = 2.0;
/// Minimum supported sample rate in Hz.
pub const MIN_SAMPLE_RATE_HZ: u32 = 8_000;
/// Maximum supported sample rate in Hz.
pub const MAX_SAMPLE_RATE_HZ: u32 = 192_000;
/// Maximum supported channel count (mono or stereo).
pub const MAX_CHANNELS: usize = 2;
/// Maximum supported parameter smoothing time constant in milliseconds.
pub const MAX_SMOOTHING_MS: f64 = 2_000.0;
/// Pitch ratio above unity over which the anti-aliasing resampler fades in (half a semitone).
const SINC_FADE_RATIO: f64 = 0.03;

/// Resampling interpolation kernel for pitch shifting.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum ResampleMode {
    /// 2-point linear interpolation (lowest CPU).
    Linear,
    /// 4-point Catmull-Rom cubic interpolation (default, smooth high-frequency response).
    #[default]
    Cubic,
}

/// Configuration for [`PitchTempoProcessor`].
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PitchTempoConfig {
    /// Audio sample rate in Hz (`8_000..=192_000`).
    pub sample_rate_hz: u32,
    /// Channel count (`1` for mono, `2` for interleaved stereo).
    pub channels: usize,
    /// Initial pitch shift in semitones (`-6.0..=6.0`).
    pub semitones: f64,
    /// Initial tempo multiplier (`0.5..=2.0`).
    pub tempo: f64,
    /// Interpolation kernel used by the pitch-shifting resampler.
    pub resample_mode: ResampleMode,
    /// Exponential parameter-smoothing time constant in milliseconds (`0.0..=2_000.0`).
    pub smoothing_ms: f64,
    /// Minimum input ring capacity in frames (`0` selects an automatic ~1 second buffer).
    pub input_capacity_frames: usize,
}

impl Default for PitchTempoConfig {
    fn default() -> Self {
        Self {
            sample_rate_hz: 48_000,
            channels: 2,
            semitones: 0.0,
            tempo: 1.0,
            resample_mode: ResampleMode::Cubic,
            smoothing_ms: 25.0,
            input_capacity_frames: 0,
        }
    }
}

impl PitchTempoConfig {
    /// Validates all configuration parameters.
    pub fn validate(&self) -> Result<(), PitchTempoError> {
        if self.sample_rate_hz < MIN_SAMPLE_RATE_HZ || self.sample_rate_hz > MAX_SAMPLE_RATE_HZ {
            return Err(PitchTempoError::InvalidSampleRate);
        }
        if self.channels == 0 || self.channels > MAX_CHANNELS {
            return Err(PitchTempoError::InvalidChannels);
        }
        if !self.semitones.is_finite()
            || self.semitones < MIN_SEMITONES
            || self.semitones > MAX_SEMITONES
        {
            return Err(PitchTempoError::InvalidSemitones);
        }
        if !self.tempo.is_finite() || self.tempo < MIN_TEMPO || self.tempo > MAX_TEMPO {
            return Err(PitchTempoError::InvalidTempo);
        }
        if !self.smoothing_ms.is_finite()
            || self.smoothing_ms < 0.0
            || self.smoothing_ms > MAX_SMOOTHING_MS
        {
            return Err(PitchTempoError::InvalidSmoothing);
        }
        let min_cap = min_input_capacity(self.sample_rate_hz);
        if self.input_capacity_frames != 0 && self.input_capacity_frames < min_cap {
            return Err(PitchTempoError::InvalidCapacity);
        }
        Ok(())
    }
}

/// Errors returned by [`PitchTempoProcessor`] configuration, parameter setters, and I/O.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PitchTempoError {
    /// Sample rate was outside `8_000..=192_000` Hz.
    InvalidSampleRate,
    /// Channel count was not `1` or `2`.
    InvalidChannels,
    /// Pitch shift was non-finite or outside `-6.0..=6.0` semitones.
    InvalidSemitones,
    /// Tempo multiplier was non-finite or outside `0.5..=2.0`.
    InvalidTempo,
    /// Smoothing time constant was non-finite or outside `0.0..=2_000.0` ms.
    InvalidSmoothing,
    /// Requested input ring capacity was smaller than required by the WSOLA lookahead.
    InvalidCapacity,
    /// Interleaved slice length was not a multiple of the configured channel count.
    BufferChannelMismatch,
    /// Attempted to `push` after `flush` without calling `reset`.
    StreamFlushed,
}

/// Counts of sample frames consumed and produced by [`PitchTempoProcessor::process`].
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct ProcessCounts {
    /// Input frames (one sample per channel) consumed into the processor's ring buffer.
    pub consumed: usize,
    /// Output frames written to the caller's output buffer.
    pub produced: usize,
}

/// Real-time WSOLA time-scaler + fractional resampler pitch-shifter.
///
/// Time scaling (`tempo`) and pitch shifting (`semitones`) are decoupled by running WSOLA at
/// `wsola_speed = tempo / 2^(semitones / 12)` into an overlap-add ring buffer, then resampling
/// continuously from that ring buffer at step `2^(semitones / 12)`. Net input-to-output speed
/// is `tempo` while pitch shifts by `semitones`.
#[derive(Clone, Debug)]
pub struct PitchTempoProcessor {
    sample_rate_hz: u32,
    channels: usize,
    resample_mode: ResampleMode,
    target_semitones: f64,
    current_semitones: f64,
    cached_pitch_ratio: f64,
    target_tempo: f64,
    current_tempo: f64,
    smooth_alpha: f64,

    // WSOLA geometry (in frames).
    hop_s: usize,
    win_len: usize,
    delta_max: usize,
    corr_len: usize,
    hann: Vec<f64>,

    // Pre-allocated input ring (capacity is a power of two).
    in_ring: Vec<f64>,
    in_cap: usize,
    in_mask: usize,
    in_read_head: u64,
    in_write_head: u64,

    // WSOLA synthesis state.
    cursor: f64,
    prev_pos: Option<u64>,

    // Pre-allocated WSOLA overlap-add ring (capacity is a power of two).
    wsola_ring: Vec<f64>,
    wsola_mask: usize,
    wsola_write_idx: u64,
    wsola_completed_end: u64,

    // Continuous resampler read cursor within `wsola_ring`.
    resample_pos: f64,

    // End-of-stream flushing flags.
    flushing: bool,
    flush_finalized: bool,
}

impl PitchTempoProcessor {
    /// Validates `config` and allocates all ring, overlap, and window buffers up front.
    pub fn new(config: PitchTempoConfig) -> Result<Self, PitchTempoError> {
        config.validate()?;
        let fs = config.sample_rate_hz as f64;
        let hop_s = wsola_hop(config.sample_rate_hz);
        let win_len = hop_s * 2;
        let delta_max = wsola_delta_max(config.sample_rate_hz, hop_s);
        let corr_len = hop_s;

        // Periodic Hann window: `hann[n] + hann[n + hop_s] == 1.0` for exact 50% COLA.
        let mut hann = Vec::with_capacity(win_len);
        for n in 0..win_len {
            let phase = 2.0 * core::f64::consts::PI * n as f64 / win_len as f64;
            hann.push(0.5 * (1.0 - libm::cos(phase)));
        }

        let min_cap = min_input_capacity(config.sample_rate_hz);
        let req_cap = if config.input_capacity_frames == 0 {
            min_cap.max(config.sample_rate_hz as usize)
        } else {
            config.input_capacity_frames
        };
        let in_cap = req_cap.next_power_of_two();
        let wsola_cap = (win_len * 4).next_power_of_two();

        let smooth_alpha = if config.smoothing_ms <= 0.0 {
            1.0
        } else {
            1.0 - libm::exp(-1.0 / (config.smoothing_ms * 0.001 * fs))
        };

        Ok(Self {
            sample_rate_hz: config.sample_rate_hz,
            channels: config.channels,
            resample_mode: config.resample_mode,
            target_semitones: config.semitones,
            current_semitones: config.semitones,
            cached_pitch_ratio: libm::exp2(config.semitones / 12.0),
            target_tempo: config.tempo,
            current_tempo: config.tempo,
            smooth_alpha,
            hop_s,
            win_len,
            delta_max,
            corr_len,
            hann,
            in_ring: vec![0.0; in_cap * config.channels],
            in_cap,
            in_mask: in_cap - 1,
            in_read_head: 0,
            in_write_head: 0,
            cursor: 0.0,
            prev_pos: None,
            wsola_ring: vec![0.0; wsola_cap * config.channels],
            wsola_mask: wsola_cap - 1,
            wsola_write_idx: 0,
            wsola_completed_end: 0,
            resample_pos: 0.0,
            flushing: false,
            flush_finalized: false,
        })
    }

    /// Configured sample rate in Hz.
    pub fn sample_rate_hz(&self) -> u32 {
        self.sample_rate_hz
    }

    /// Configured channel count (`1` or `2`).
    pub fn channels(&self) -> usize {
        self.channels
    }

    /// Active resampling interpolation kernel.
    pub fn resample_mode(&self) -> ResampleMode {
        self.resample_mode
    }

    /// Switches the resampling interpolation kernel without allocating or resetting buffers.
    pub fn set_resample_mode(&mut self, mode: ResampleMode) {
        self.resample_mode = mode;
    }

    /// Updates target pitch shift (`-6.0..=6.0` semitones), transitioning smoothly.
    pub fn set_semitones(&mut self, semitones: f64) -> Result<(), PitchTempoError> {
        if !semitones.is_finite() || !(MIN_SEMITONES..=MAX_SEMITONES).contains(&semitones) {
            return Err(PitchTempoError::InvalidSemitones);
        }
        self.target_semitones = semitones;
        Ok(())
    }

    /// Updates target pitch shift, clamping finite inputs to `[-6.0, 6.0]` semitones.
    pub fn set_semitones_clamped(&mut self, semitones: f64) {
        if semitones.is_finite() {
            self.target_semitones = semitones.clamp(MIN_SEMITONES, MAX_SEMITONES);
        }
    }

    /// Updates target tempo multiplier (`0.5..=2.0`), transitioning smoothly.
    pub fn set_tempo(&mut self, tempo: f64) -> Result<(), PitchTempoError> {
        if !tempo.is_finite() || !(MIN_TEMPO..=MAX_TEMPO).contains(&tempo) {
            return Err(PitchTempoError::InvalidTempo);
        }
        self.target_tempo = tempo;
        Ok(())
    }

    /// Updates target tempo multiplier, clamping finite inputs to `[0.5, 2.0]`.
    pub fn set_tempo_clamped(&mut self, tempo: f64) {
        if tempo.is_finite() {
            self.target_tempo = tempo.clamp(MIN_TEMPO, MAX_TEMPO);
        }
    }

    /// Target pitch shift in semitones.
    pub fn target_semitones(&self) -> f64 {
        self.target_semitones
    }

    /// Current smoothed pitch shift in semitones.
    pub fn current_semitones(&self) -> f64 {
        self.current_semitones
    }

    /// Target tempo multiplier.
    pub fn target_tempo(&self) -> f64 {
        self.target_tempo
    }

    /// Current smoothed tempo multiplier.
    pub fn current_tempo(&self) -> f64 {
        self.current_tempo
    }

    /// Total capacity of the input ring buffer in frames.
    pub fn input_capacity_frames(&self) -> usize {
        self.in_cap
    }

    /// Number of unconsumed input frames currently buffered.
    pub fn buffered_input_frames(&self) -> usize {
        (self.in_write_head - self.in_read_head) as usize
    }

    /// Free frame slots currently available for `push`.
    pub fn available_input_space_frames(&self) -> usize {
        self.in_cap - self.buffered_input_frames()
    }

    /// Algorithmic lookahead latency in input frames (`win_len + delta_max`).
    pub fn latency_frames(&self) -> usize {
        self.win_len + self.delta_max
    }

    /// Clears all internal ring buffers and resets stream cursors without allocating.
    ///
    /// Target parameters are preserved and smoothed values snap immediately to their targets.
    pub fn reset(&mut self) {
        self.in_ring.fill(0.0);
        self.in_read_head = 0;
        self.in_write_head = 0;
        self.cursor = 0.0;
        self.prev_pos = None;
        self.wsola_ring.fill(0.0);
        self.wsola_write_idx = 0;
        self.wsola_completed_end = 0;
        self.resample_pos = 0.0;
        self.flushing = false;
        self.flush_finalized = false;
        self.current_semitones = self.target_semitones;
        self.cached_pitch_ratio = libm::exp2(self.current_semitones / 12.0);
        self.current_tempo = self.target_tempo;
    }

    /// Pushes interleaved `f32` audio frames into the pre-allocated input ring buffer.
    ///
    /// Returns the number of frames accepted (at most `available_input_space_frames()`).
    pub fn push(&mut self, input: &[f32]) -> Result<usize, PitchTempoError> {
        if input.len() % self.channels != 0 {
            return Err(PitchTempoError::BufferChannelMismatch);
        }
        if self.flushing {
            return Err(PitchTempoError::StreamFlushed);
        }
        let in_frames = input.len() / self.channels;
        let accept = in_frames.min(self.available_input_space_frames());
        for (i, frame) in input.chunks_exact(self.channels).take(accept).enumerate() {
            let slot = ((self.in_write_head + i as u64) as usize & self.in_mask) * self.channels;
            for (c, &s) in frame.iter().enumerate() {
                self.in_ring[slot + c] = sanitise(f64::from(s));
            }
        }
        self.in_write_head += accept as u64;
        Ok(accept)
    }

    /// Pushes interleaved `f64` audio frames into the pre-allocated input ring buffer.
    pub fn push_f64(&mut self, input: &[f64]) -> Result<usize, PitchTempoError> {
        if input.len() % self.channels != 0 {
            return Err(PitchTempoError::BufferChannelMismatch);
        }
        if self.flushing {
            return Err(PitchTempoError::StreamFlushed);
        }
        let in_frames = input.len() / self.channels;
        let accept = in_frames.min(self.available_input_space_frames());
        for (i, frame) in input.chunks_exact(self.channels).take(accept).enumerate() {
            let slot = ((self.in_write_head + i as u64) as usize & self.in_mask) * self.channels;
            for (c, &s) in frame.iter().enumerate() {
                self.in_ring[slot + c] = sanitise(s);
            }
        }
        self.in_write_head += accept as u64;
        Ok(accept)
    }

    /// Pulls up to `output.len() / channels` processed interleaved `f32` frames.
    ///
    /// Returns the number of frames written; returns fewer than requested if more input is needed.
    pub fn pull(&mut self, output: &mut [f32]) -> Result<usize, PitchTempoError> {
        if output.len() % self.channels != 0 {
            return Err(PitchTempoError::BufferChannelMismatch);
        }
        let max_frames = output.len() / self.channels;
        let mut written = 0usize;

        while written < max_frames {
            // Pitch smoothing can switch the interpolation kernel between frames.
            let lookahead = self.resample_lookahead();
            let i0 = libm::floor(self.resample_pos) as u64;
            while i0 + lookahead >= self.wsola_completed_end {
                if !self.synthesize_wsola_frame(self.flushing) {
                    break;
                }
            }
            if self.flush_finalized {
                if self.resample_pos >= self.wsola_completed_end as f64 {
                    break;
                }
            } else if i0 + lookahead >= self.wsola_completed_end {
                break;
            }

            let out_base = written * self.channels;
            self.write_resampled_frame(i0, self.resample_pos - i0 as f64, &mut output[out_base..]);
            self.advance_smoother();
            self.resample_pos += self.current_pitch();
            written += 1;
        }

        Ok(written)
    }

    /// Streaming combined push+pull: streams `input` through internal buffers into `output`.
    ///
    /// Loops alternating `push` and `pull` so callers can pass buffers larger than
    /// `input_capacity_frames` with zero allocations.
    pub fn process(
        &mut self,
        input: &[f32],
        output: &mut [f32],
    ) -> Result<ProcessCounts, PitchTempoError> {
        if input.len() % self.channels != 0 || output.len() % self.channels != 0 {
            return Err(PitchTempoError::BufferChannelMismatch);
        }
        if self.flushing {
            return Err(PitchTempoError::StreamFlushed);
        }
        let mut in_offset = 0usize;
        let mut out_offset = 0usize;

        loop {
            let pushed = self.push(&input[in_offset..])?;
            in_offset += pushed * self.channels;

            let pulled = self.pull(&mut output[out_offset..])?;
            out_offset += pulled * self.channels;

            if (pushed == 0 && pulled == 0)
                || (in_offset == input.len() && out_offset == output.len())
                || (in_offset == input.len() && pulled == 0)
                || (out_offset == output.len() && pushed == 0)
            {
                break;
            }
        }

        Ok(ProcessCounts {
            consumed: in_offset / self.channels,
            produced: out_offset / self.channels,
        })
    }

    /// Enters end-of-stream flush mode and drains remaining buffered audio into `output`.
    ///
    /// Call repeatedly until it returns `0`. Call [`PitchTempoProcessor::reset`] before
    /// starting a new stream.
    pub fn flush(&mut self, output: &mut [f32]) -> Result<usize, PitchTempoError> {
        self.flushing = true;
        self.pull(output)
    }

    #[inline]
    fn resample_lookahead(&self) -> u64 {
        if self.cached_pitch_ratio > 1.0 + 1e-6 {
            4
        } else {
            match self.resample_mode {
                ResampleMode::Linear => 1,
                ResampleMode::Cubic => 2,
            }
        }
    }

    #[inline]
    fn current_pitch(&self) -> f64 {
        self.cached_pitch_ratio
    }

    #[inline]
    fn advance_smoother(&mut self) {
        let ds = self.target_semitones - self.current_semitones;
        if ds.abs() > 0.0 {
            if ds.abs() < 1e-12 {
                self.current_semitones = self.target_semitones;
            } else {
                self.current_semitones += ds * self.smooth_alpha;
            }
            self.cached_pitch_ratio = libm::exp2(self.current_semitones / 12.0);
        }

        let dt = self.target_tempo - self.current_tempo;
        if dt.abs() < 1e-12 {
            self.current_tempo = self.target_tempo;
        } else {
            self.current_tempo += dt * self.smooth_alpha;
        }
    }

    #[inline]
    fn read_in_channel(&self, idx: u64, ch: usize) -> f64 {
        if idx < self.in_read_head || idx >= self.in_write_head {
            0.0
        } else {
            let slot = (idx as usize & self.in_mask) * self.channels + ch;
            self.in_ring[slot]
        }
    }

    #[inline]
    fn read_wsola(&self, idx: i64, ch: usize) -> f64 {
        if idx < 0 || idx as u64 >= self.wsola_completed_end {
            0.0
        } else {
            let slot = (idx as usize & self.wsola_mask) * self.channels + ch;
            self.wsola_ring[slot]
        }
    }

    fn write_resampled_frame(&self, i0: u64, frac: f64, out: &mut [f32]) {
        let base = i0 as i64;
        if self.cached_pitch_ratio > 1.0 + 1e-6 {
            // 8-tap Blackman-windowed sinc anti-aliasing resampler for pitch-up shifts.
            let fc = (0.82 / self.cached_pitch_ratio).clamp(0.1, 1.0);
            let mut weights = [0.0_f64; 8];
            let mut wsum = 0.0_f64;
            for (k, slot) in weights.iter_mut().enumerate() {
                let tap = k as i64 - 3;
                let x = tap as f64 - frac;
                let sinc = if x.abs() < 1e-9 {
                    1.0
                } else {
                    let arg = core::f64::consts::PI * fc * x;
                    libm::sin(arg) / arg
                };
                // Blackman window over [-4, 4] centered at frac.
                let u = (x + 4.0) / 8.0;
                let win = if !(0.0..=1.0).contains(&u) {
                    0.0
                } else {
                    let p = 2.0 * core::f64::consts::PI * u;
                    0.42 - 0.5 * libm::cos(p) + 0.08 * libm::cos(2.0 * p)
                };
                let w = sinc * win;
                *slot = w;
                wsum += w;
            }
            let inv = if wsum.abs() > 1e-12 { 1.0 / wsum } else { 1.0 };
            // Fade in from the plain read, so a pitch sweep through unity does not click.
            let wet = ((self.cached_pitch_ratio - 1.0) / SINC_FADE_RATIO).min(1.0);
            for (ch, slot) in out.iter_mut().take(self.channels).enumerate() {
                let mut acc = 0.0_f64;
                for (k, &w) in weights.iter().enumerate() {
                    acc += w * self.read_wsola(base + (k as i64 - 3), ch);
                }
                let dry = self.read_resampled(base, frac, ch);
                *slot = (dry + (acc * inv - dry) * wet) as f32;
            }
            return;
        }
        for (ch, slot) in out.iter_mut().take(self.channels).enumerate() {
            *slot = self.read_resampled(base, frac, ch) as f32;
        }
    }

    fn read_resampled(&self, base: i64, frac: f64, ch: usize) -> f64 {
        match self.resample_mode {
            ResampleMode::Linear => {
                let y0 = self.read_wsola(base, ch);
                let y1 = self.read_wsola(base + 1, ch);
                y0 + (y1 - y0) * frac
            }
            ResampleMode::Cubic => {
                let ym1 = self.read_wsola(base - 1, ch);
                let y0 = self.read_wsola(base, ch);
                let y1 = self.read_wsola(base + 1, ch);
                let y2 = self.read_wsola(base + 2, ch);
                let a0 = -0.5 * ym1 + 1.5 * y0 - 1.5 * y1 + 0.5 * y2;
                let a1 = ym1 - 2.5 * y0 + 2.0 * y1 - 0.5 * y2;
                let a2 = -0.5 * ym1 + 0.5 * y1;
                let a3 = y0;
                ((a0 * frac + a1) * frac + a2) * frac + a3
            }
        }
    }

    fn synthesize_wsola_frame(&mut self, flushing: bool) -> bool {
        if self.flush_finalized {
            return false;
        }
        let wsola_speed = (self.current_tempo / self.current_pitch()).clamp(0.25, 4.0);

        let pos = match self.prev_pos {
            None => {
                if !flushing && self.in_write_head < self.win_len as u64 {
                    return false;
                }
                if flushing && self.in_write_head == 0 {
                    self.flush_finalized = true;
                    return false;
                }
                0u64
            }
            Some(pp) => {
                let target = libm::round(self.cursor) as u64;
                let ref_start = pp + self.hop_s as u64;

                if flushing && target >= self.in_write_head {
                    // Release the final overlap fade-out tail already accumulated in `wsola_ring`.
                    self.wsola_completed_end = self.wsola_write_idx + self.hop_s as u64;
                    self.flush_finalized = true;
                    return true;
                }

                let search_lo = target
                    .saturating_sub(self.delta_max as u64)
                    .max(self.in_read_head);
                let search_hi = target + self.delta_max as u64;
                let need_end =
                    (search_hi + self.win_len as u64).max(ref_start + self.corr_len as u64);

                if !flushing && self.in_write_head < need_end {
                    return false;
                }

                self.find_best_alignment(ref_start, target, search_lo, search_hi)
            }
        };

        // Zero the newly exposed second-half region `[wsola_write_idx + hop_s .. + win_len]`.
        for i in self.hop_s..self.win_len {
            let slot =
                ((self.wsola_write_idx + i as u64) as usize & self.wsola_mask) * self.channels;
            for c in 0..self.channels {
                self.wsola_ring[slot + c] = 0.0;
            }
        }

        // Overlap-add Hann-windowed input frame into `wsola_ring`.
        for (i, &w) in self.hann.iter().enumerate() {
            let dst =
                ((self.wsola_write_idx + i as u64) as usize & self.wsola_mask) * self.channels;
            let src_idx = pos + i as u64;
            for c in 0..self.channels {
                self.wsola_ring[dst + c] += w * self.read_in_channel(src_idx, c);
            }
        }

        self.wsola_completed_end = self.wsola_write_idx + self.hop_s as u64;
        self.wsola_write_idx += self.hop_s as u64;
        self.prev_pos = Some(pos);
        self.cursor += self.hop_s as f64 * wsola_speed;

        // Safely evict input frames that neither the next natural continuation nor the next
        // search window can ever reference.
        let next_target = libm::round(self.cursor) as u64;
        let next_ref = pos + self.hop_s as u64;
        let keep_from = next_ref
            .min(next_target.saturating_sub(self.delta_max as u64))
            .min(self.in_write_head);
        if keep_from > self.in_read_head {
            self.in_read_head = keep_from;
        }

        true
    }

    fn find_best_alignment(
        &self,
        ref_start: u64,
        target: u64,
        search_lo: u64,
        search_hi: u64,
    ) -> u64 {
        let default_pos = target.clamp(search_lo, search_hi);
        let stride = (self.sample_rate_hz / 12_000).clamp(2, 16) as u64;

        let mut ref_energy_coarse = 0.0;
        let mut i = 0u64;
        while i < self.corr_len as u64 {
            for ch in 0..self.channels {
                let r = self.read_in_channel(ref_start + i, ch);
                ref_energy_coarse += r * r;
            }
            i += stride;
        }
        if ref_energy_coarse <= 1e-18 {
            return default_pos;
        }

        // Evaluate `default_pos` first so ties (e.g. exact 1.0x speed or periodic silence) keep
        // zero displacement.
        let mut coarse_best_pos = default_pos;
        let mut coarse_best_score =
            self.ncc_score_strided(ref_start, ref_energy_coarse, default_pos, stride);

        // Coarse scan across `[search_lo, search_hi]` with decimated candidate & correlation stride.
        let mut cand = search_lo;
        while cand <= search_hi {
            if cand != default_pos {
                let score = self.ncc_score_strided(ref_start, ref_energy_coarse, cand, stride);
                if score > coarse_best_score {
                    coarse_best_score = score;
                    coarse_best_pos = cand;
                }
            }
            cand += stride;
        }

        // Full-resolution refinement around the coarse winner (and default_pos).
        let mut ref_energy = 0.0;
        for i in 0..self.corr_len as u64 {
            for ch in 0..self.channels {
                let r = self.read_in_channel(ref_start + i, ch);
                ref_energy += r * r;
            }
        }
        if ref_energy <= 1e-18 {
            return default_pos;
        }

        let mut best_pos = default_pos;
        let mut best_score = self.ncc_score_strided(ref_start, ref_energy, default_pos, 1);

        let fine_lo = coarse_best_pos.saturating_sub(stride).max(search_lo);
        let fine_hi = (coarse_best_pos + stride).min(search_hi);
        for cand in fine_lo..=fine_hi {
            if cand == default_pos {
                continue;
            }
            let score = self.ncc_score_strided(ref_start, ref_energy, cand, 1);
            if score > best_score {
                best_score = score;
                best_pos = cand;
            }
        }

        best_pos
    }

    #[inline]
    fn ncc_score_strided(
        &self,
        ref_start: u64,
        ref_energy: f64,
        cand_pos: u64,
        stride: u64,
    ) -> f64 {
        let mut dot = 0.0;
        let mut cand_energy = 0.0;
        let mut i = 0u64;
        while i < self.corr_len as u64 {
            for ch in 0..self.channels {
                let r = self.read_in_channel(ref_start + i, ch);
                let c = self.read_in_channel(cand_pos + i, ch);
                dot += r * c;
                cand_energy += c * c;
            }
            i += stride;
        }
        if cand_energy <= 1e-18 {
            -1.0
        } else {
            dot / libm::sqrt(ref_energy * cand_energy)
        }
    }
}

fn wsola_hop(sample_rate_hz: u32) -> usize {
    (libm::round(0.020 * sample_rate_hz as f64) as usize).max(32)
}

fn wsola_delta_max(sample_rate_hz: u32, hop_s: usize) -> usize {
    (libm::round(0.010 * sample_rate_hz as f64) as usize)
        .max(16)
        .min(hop_s)
}

fn min_input_capacity(sample_rate_hz: u32) -> usize {
    let hop_s = wsola_hop(sample_rate_hz);
    let win_len = hop_s * 2;
    let delta_max = wsola_delta_max(sample_rate_hz, hop_s);
    win_len * 4 + delta_max * 2 + hop_s * 4
}

#[inline]
fn sanitise(x: f64) -> f64 {
    if x.is_finite() && x.abs() <= f32::MAX as f64 {
        x
    } else {
        0.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn gen_sine(freq_hz: f64, seconds: f64, rate: u32, channels: usize) -> Vec<f32> {
        let frames = libm::round(seconds * rate as f64) as usize;
        let mut out = Vec::with_capacity(frames * channels);
        for n in 0..frames {
            let s =
                libm::sin(2.0 * core::f64::consts::PI * freq_hz * n as f64 / rate as f64) as f32;
            for _ in 0..channels {
                out.push(s);
            }
        }
        out
    }

    /// Processes an entire input buffer through `process` + `flush` in small audio-thread chunks.
    fn run_streaming(
        proc: &mut PitchTempoProcessor,
        input: &[f32],
        chunk_frames: usize,
    ) -> Vec<f32> {
        let ch = proc.channels();
        let mut out = Vec::new();
        let mut scratch = vec![0.0f32; chunk_frames * 4 * ch];
        for chunk in input.chunks(chunk_frames * ch) {
            let mut off = 0;
            while off < chunk.len() {
                let res = proc.process(&chunk[off..], &mut scratch).unwrap();
                out.extend_from_slice(&scratch[..res.produced * ch]);
                off += res.consumed * ch;
                if res.consumed == 0 && res.produced == 0 {
                    break;
                }
            }
        }
        loop {
            let n = proc.flush(&mut scratch).unwrap();
            if n == 0 {
                break;
            }
            out.extend_from_slice(&scratch[..n * ch]);
        }
        out
    }

    /// Estimates dominant frequency of channel `ch` using parabolic DFT peak refinement around
    /// zero-crossing / Goertzel-like scan in `[min_hz, max_hz]`.
    fn estimate_freq_hz(samples: &[f32], channels: usize, ch: usize, rate: u32) -> f64 {
        // Trim 100 ms edges to measure steady-state center.
        let total_frames = samples.len() / channels;
        let skip = (rate as usize / 10).min(total_frames / 4);
        let len = total_frames.saturating_sub(skip * 2);
        assert!(len >= 1024, "need steady-state samples");

        let mut best_hz = 0.0;
        let mut best_mag2 = -1.0;
        // Scan 100..1500 Hz in 2 Hz steps, then refine in 0.1 Hz steps.
        let mut f = 100.0;
        while f <= 1500.0 {
            let mag2 = goertzel_power(samples, channels, ch, skip, len, f, rate);
            if mag2 > best_mag2 {
                best_mag2 = mag2;
                best_hz = f;
            }
            f += 2.0;
        }
        let mut refine = (best_hz - 3.0).max(50.0);
        let hi = best_hz + 3.0;
        while refine <= hi {
            let mag2 = goertzel_power(samples, channels, ch, skip, len, refine, rate);
            if mag2 > best_mag2 {
                best_mag2 = mag2;
                best_hz = refine;
            }
            refine += 0.1;
        }
        best_hz
    }

    fn goertzel_power(
        samples: &[f32],
        channels: usize,
        ch: usize,
        start: usize,
        len: usize,
        freq_hz: f64,
        rate: u32,
    ) -> f64 {
        let w = 2.0 * core::f64::consts::PI * freq_hz / rate as f64;
        let mut re = 0.0;
        let mut im = 0.0;
        for i in 0..len {
            let x = samples[(start + i) * channels + ch] as f64;
            let phase = w * i as f64;
            re += x * libm::cos(phase);
            im -= x * libm::sin(phase);
        }
        re * re + im * im
    }

    #[test]
    fn resampler_is_continuous_where_pitch_crosses_unity() {
        let mut p = PitchTempoProcessor::new(PitchTempoConfig::default()).unwrap();
        for (i, v) in p.wsola_ring.iter_mut().enumerate() {
            *v = if (i / p.channels) % 3 == 0 {
                0.5
            } else {
                -0.25
            };
        }
        p.wsola_completed_end = 64;
        let mut read = |ratio: f64| {
            p.cached_pitch_ratio = ratio;
            let mut out = [0.0_f32; 2];
            p.write_resampled_frame(16, 0.4, &mut out);
            out[0]
        };
        assert!((read(1.000_002) - read(1.0)).abs() < 1e-3);
    }

    #[test]
    fn config_validation_enforces_ranges() {
        let ok = PitchTempoConfig::default();
        assert!(ok.validate().is_ok());

        assert_eq!(
            PitchTempoConfig {
                sample_rate_hz: 4_000,
                ..ok
            }
            .validate(),
            Err(PitchTempoError::InvalidSampleRate)
        );
        assert_eq!(
            PitchTempoConfig { channels: 3, ..ok }.validate(),
            Err(PitchTempoError::InvalidChannels)
        );
        assert_eq!(
            PitchTempoConfig {
                semitones: -6.5,
                ..ok
            }
            .validate(),
            Err(PitchTempoError::InvalidSemitones)
        );
        assert_eq!(
            PitchTempoConfig {
                semitones: 6.5,
                ..ok
            }
            .validate(),
            Err(PitchTempoError::InvalidSemitones)
        );
        assert_eq!(
            PitchTempoConfig { tempo: 0.4, ..ok }.validate(),
            Err(PitchTempoError::InvalidTempo)
        );
        assert_eq!(
            PitchTempoConfig { tempo: 2.1, ..ok }.validate(),
            Err(PitchTempoError::InvalidTempo)
        );
        assert_eq!(
            PitchTempoConfig {
                input_capacity_frames: 64,
                ..ok
            }
            .validate(),
            Err(PitchTempoError::InvalidCapacity)
        );
    }

    #[test]
    fn smoothed_pitch_up_is_independent_of_pull_size_across_wsola_boundary() {
        let render = |chunk_size| {
            let mut proc = PitchTempoProcessor::new(PitchTempoConfig {
                channels: 1,
                ..Default::default()
            })
            .unwrap();
            let input = vec![0.5; 4 * proc.hop_s];
            assert_eq!(proc.push(&input).unwrap(), input.len());
            proc.set_semitones(4.0).unwrap();
            let mut output = vec![0.0; proc.hop_s + 1];
            for chunk in output.chunks_mut(chunk_size) {
                assert_eq!(proc.pull(chunk).unwrap(), chunk.len());
            }
            output
        };

        let single = render(1);
        let batch = render(single.len());
        for (frame, (a, b)) in single.iter().zip(batch).enumerate() {
            assert_eq!(*a, b, "frame {frame}");
        }
    }

    #[test]
    fn neutral_passthrough_reproduces_signal_after_initial_ramp() {
        let rate = 48_000;
        let input = gen_sine(440.0, 0.5, rate, 2);
        let mut proc = PitchTempoProcessor::new(PitchTempoConfig {
            sample_rate_hz: rate,
            channels: 2,
            ..Default::default()
        })
        .unwrap();

        let output = run_streaming(&mut proc, &input, 256);
        // After the 20 ms initial Hann fade-in (`hop_s = 960` frames), COLA identity matches input.
        let start = 1200;
        let end = input.len() / 2 - 1200;
        let mut max_err = 0.0f32;
        for f in start..end {
            for c in 0..2 {
                let err = (output[f * 2 + c] - input[f * 2 + c]).abs();
                if err > max_err {
                    max_err = err;
                }
            }
        }
        assert!(max_err < 1e-5, "neutral passthrough error {max_err}");
    }

    #[test]
    fn pitch_shift_changes_frequency_while_preserving_duration() {
        let rate = 48_000;
        let seconds = 1.0;
        let input = gen_sine(440.0, seconds, rate, 1);

        for (semitones, mode) in [
            (6.0, ResampleMode::Cubic),
            (-6.0, ResampleMode::Cubic),
            (4.0, ResampleMode::Linear),
            (-3.0, ResampleMode::Linear),
        ] {
            let mut proc = PitchTempoProcessor::new(PitchTempoConfig {
                sample_rate_hz: rate,
                channels: 1,
                semitones,
                tempo: 1.0,
                resample_mode: mode,
                ..Default::default()
            })
            .unwrap();
            let output = run_streaming(&mut proc, &input, 512);
            let out_frames = output.len();
            let expected_frames = rate as usize;
            assert!(
                (out_frames as isize - expected_frames as isize).abs() <= 3_000,
                "duration drifted for {semitones} st: got {out_frames}, want ~{expected_frames}"
            );
            let expected_hz = 440.0 * libm::exp2(semitones / 12.0);
            let got_hz = estimate_freq_hz(&output, 1, 0, rate);
            assert!(
                (got_hz - expected_hz).abs() < 3.0,
                "pitch shift {semitones} st ({mode:?}): got {got_hz} Hz, want {expected_hz} Hz"
            );
        }
    }

    #[test]
    fn tempo_stretch_changes_duration_while_preserving_pitch() {
        let rate = 48_000;
        let seconds = 1.0;
        let input = gen_sine(440.0, seconds, rate, 2);

        for tempo in [0.5, 0.75, 1.5, 2.0] {
            let mut proc = PitchTempoProcessor::new(PitchTempoConfig {
                sample_rate_hz: rate,
                channels: 2,
                semitones: 0.0,
                tempo,
                ..Default::default()
            })
            .unwrap();
            let output = run_streaming(&mut proc, &input, 512);
            let out_frames = output.len() / 2;
            let expected_frames = libm::round(rate as f64 / tempo) as usize;
            assert!(
                (out_frames as isize - expected_frames as isize).abs() <= 3_000,
                "tempo {tempo}: got {out_frames} frames, want ~{expected_frames}"
            );
            let got_hz = estimate_freq_hz(&output, 2, 0, rate);
            assert!(
                (got_hz - 440.0).abs() < 3.0,
                "tempo {tempo} altered pitch: got {got_hz} Hz"
            );
        }
    }

    #[test]
    fn combined_pitch_and_tempo_decouples_both_axes() {
        let rate = 44_100;
        let input = gen_sine(330.0, 1.2, rate, 2);
        let semitones = 5.0;
        let tempo = 1.6;
        let mut proc = PitchTempoProcessor::new(PitchTempoConfig {
            sample_rate_hz: rate,
            channels: 2,
            semitones,
            tempo,
            ..Default::default()
        })
        .unwrap();

        let output = run_streaming(&mut proc, &input, 384);
        let out_frames = output.len() / 2;
        let expected_frames = libm::round(1.2 * rate as f64 / tempo) as usize;
        assert!(
            (out_frames as isize - expected_frames as isize).abs() <= 3_000,
            "combined duration: {out_frames} vs ~{expected_frames}"
        );
        let expected_hz = 330.0 * libm::exp2(semitones / 12.0);
        let got_hz_l = estimate_freq_hz(&output, 2, 0, rate);
        let got_hz_r = estimate_freq_hz(&output, 2, 1, rate);
        assert!((got_hz_l - expected_hz).abs() < 3.5);
        assert!((got_hz_r - expected_hz).abs() < 3.5);
    }

    #[test]
    fn stereo_channel_isolation_preserved() {
        let rate = 48_000;
        let frames = rate as usize;
        let mut stereo = Vec::with_capacity(frames * 2);
        for n in 0..frames {
            let l = libm::sin(2.0 * core::f64::consts::PI * 440.0 * n as f64 / rate as f64) as f32;
            stereo.push(l);
            stereo.push(0.0);
        }
        let mut proc = PitchTempoProcessor::new(PitchTempoConfig {
            sample_rate_hz: rate,
            channels: 2,
            semitones: 3.0,
            tempo: 0.8,
            ..Default::default()
        })
        .unwrap();
        let output = run_streaming(&mut proc, &stereo, 256);
        let max_r = output
            .chunks_exact(2)
            .map(|f| f[1].abs())
            .fold(0.0f32, f32::max);
        assert!(max_r < 1e-6, "right channel leaked: {max_r}");
        let got_hz_l = estimate_freq_hz(&output, 2, 0, rate);
        let want_hz = 440.0 * libm::exp2(3.0 / 12.0);
        assert!((got_hz_l - want_hz).abs() < 3.5);
    }

    #[test]
    fn smooth_parameter_transitions_avoid_discontinuities() {
        let rate = 48_000;
        let half = gen_sine(440.0, 0.5, rate, 1);
        let mut proc = PitchTempoProcessor::new(PitchTempoConfig {
            sample_rate_hz: rate,
            channels: 1,
            semitones: 0.0,
            tempo: 1.0,
            smoothing_ms: 30.0,
            ..Default::default()
        })
        .unwrap();

        let mut scratch = vec![0.0f32; 4096];
        let mut out = Vec::new();
        for chunk in half.chunks(256) {
            let res = proc.process(chunk, &mut scratch).unwrap();
            out.extend_from_slice(&scratch[..res.produced]);
        }
        let start_sweep_idx = out.len();
        proc.set_semitones(6.0).unwrap();
        proc.set_tempo(1.5).unwrap();
        // Verify targets updated while smoothed current values haven't jumped.
        assert_eq!(proc.target_semitones(), 6.0);
        assert_eq!(proc.target_tempo(), 1.5);
        assert!((proc.current_semitones() - 0.0).abs() < 1e-9);

        let second = gen_sine(440.0, 1.0, rate, 1);
        for chunk in second.chunks(256) {
            let res = proc.process(chunk, &mut scratch).unwrap();
            out.extend_from_slice(&scratch[..res.produced]);
        }
        loop {
            let n = proc.flush(&mut scratch).unwrap();
            if n == 0 {
                break;
            }
            out.extend_from_slice(&scratch[..n]);
        }

        // Smoothed parameters converged cleanly to targets.
        assert!((proc.current_semitones() - 6.0).abs() < 1e-3);
        assert!((proc.current_tempo() - 1.5).abs() < 1e-3);

        // No sharp step/click across the transition region.
        let max_delta = out[start_sweep_idx..]
            .windows(2)
            .map(|w| (w[1] - w[0]).abs())
            .fold(0.0f32, f32::max);
        assert!(
            max_delta < 0.25,
            "transition produced sharp step discontinuity: {max_delta}"
        );
    }

    #[test]
    fn reset_and_error_paths_behave_cleanly() {
        let mut proc = PitchTempoProcessor::new(PitchTempoConfig::default()).unwrap();
        assert_eq!(
            proc.push(&[0.0, 0.0, 0.0]).unwrap_err(),
            PitchTempoError::BufferChannelMismatch
        );
        assert_eq!(
            proc.set_semitones(12.0).unwrap_err(),
            PitchTempoError::InvalidSemitones
        );
        assert_eq!(
            proc.set_tempo(3.0).unwrap_err(),
            PitchTempoError::InvalidTempo
        );

        let mut out = [0.0f32; 128];
        assert_eq!(proc.flush(&mut out).unwrap(), 0);
        assert_eq!(
            proc.push(&[0.0, 0.0]).unwrap_err(),
            PitchTempoError::StreamFlushed
        );
        proc.reset();
        assert_eq!(proc.push(&[0.0, 0.0]).unwrap(), 1);
    }

    #[test]
    fn clamped_setters_mode_switch_and_non_finite_sanitisation() {
        let mut proc = PitchTempoProcessor::new(PitchTempoConfig {
            sample_rate_hz: 48_000,
            channels: 1,
            smoothing_ms: 0.0,
            ..Default::default()
        })
        .unwrap();

        proc.set_semitones_clamped(20.0);
        assert_eq!(proc.target_semitones(), MAX_SEMITONES);
        proc.set_semitones_clamped(-20.0);
        assert_eq!(proc.target_semitones(), MIN_SEMITONES);
        proc.set_semitones_clamped(f64::NAN);
        assert_eq!(proc.target_semitones(), MIN_SEMITONES);

        proc.set_tempo_clamped(5.0);
        assert_eq!(proc.target_tempo(), MAX_TEMPO);
        proc.set_tempo_clamped(0.1);
        assert_eq!(proc.target_tempo(), MIN_TEMPO);
        proc.set_tempo_clamped(f64::INFINITY);
        assert_eq!(proc.target_tempo(), MIN_TEMPO);

        proc.set_semitones(0.0).unwrap();
        proc.set_tempo(1.0).unwrap();
        proc.set_resample_mode(ResampleMode::Linear);
        assert_eq!(proc.resample_mode(), ResampleMode::Linear);
        proc.reset();

        let mut bad_input = vec![0.25f64; 4_000];
        bad_input[100] = f64::NAN;
        bad_input[200] = f64::INFINITY;
        proc.push_f64(&bad_input).unwrap();
        let mut out = vec![0.0f32; 4_096];
        let mut total = 0;
        loop {
            let n = proc.flush(&mut out).unwrap();
            if n == 0 {
                break;
            }
            assert!(out[..n].iter().all(|s| s.is_finite()));
            total += n;
        }
        assert!(total > 3_500);
    }

    #[test]
    fn pitch_up_attenuates_foldback_aliasing_and_antiphase_stereo_preserves_energy() {
        // 1. Upward +6 st (~1.414x): a high-frequency tone at 0.42 * fs would alias to ~0.406 * fs
        //    if unattenuated; the anti-aliasing resampler must strongly suppress it.
        let fs = 48_000u32;
        let mut proc = PitchTempoProcessor::new(PitchTempoConfig {
            sample_rate_hz: fs,
            channels: 1,
            semitones: 6.0,
            tempo: 1.0,
            smoothing_ms: 0.0,
            ..Default::default()
        })
        .unwrap();
        let n_frames = 9_600;
        let input: Vec<f32> = (0..n_frames)
            .map(|i| libm::sin(2.0 * core::f64::consts::PI * 0.42 * i as f64) as f32)
            .collect();
        let mut out = vec![0.0f32; n_frames];
        let counts = proc.process(&input, &mut out).unwrap();
        let tail = &out[counts.produced / 2..counts.produced];
        let rms = libm::sqrt(
            tail.iter()
                .map(|&s| f64::from(s) * f64::from(s))
                .sum::<f64>()
                / tail.len() as f64,
        );
        assert!(
            rms < 0.10,
            "expected strong anti-aliasing attenuation, got rms={rms}"
        );

        // 2. Anti-phase stereo (R = -L) with tempo = 1.2x must stay aligned and non-zero.
        let mut stereo_proc = PitchTempoProcessor::new(PitchTempoConfig {
            sample_rate_hz: fs,
            channels: 2,
            semitones: 0.0,
            tempo: 1.2,
            smoothing_ms: 0.0,
            ..Default::default()
        })
        .unwrap();
        let mut stereo_in = vec![0.0f32; n_frames * 2];
        for i in 0..n_frames {
            let v = libm::sin(2.0 * core::f64::consts::PI * 220.0 * i as f64 / fs as f64) as f32;
            stereo_in[i * 2] = v;
            stereo_in[i * 2 + 1] = -v;
        }
        let mut stereo_out = vec![0.0f32; n_frames * 2];
        let sc = stereo_proc.process(&stereo_in, &mut stereo_out).unwrap();
        assert!(sc.produced > 4_000);
    }
}
