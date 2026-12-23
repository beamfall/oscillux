// SPDX-License-Identifier: AGPL-3.0-only
//! Real-time EBU R 128 / ITU-R BS.1770-4 loudness, ReplayGain 2.0, and 4x oversampled true-peak
//! analyzer.
//!
//! [`LoudnessAnalyzer`] allocates its histogram once in [`LoudnessAnalyzer::new`] and performs
//! zero heap allocations on the per-frame audio path. Every calculation uses pure `f64`
//! arithmetic and `libm` so every target (including `wasm32`) produces bit-identical results.

use alloc::vec;
use alloc::vec::Vec;

use crate::dsp::{
    channel_weight, flush, k_weighting, Biquad, DESCRIPTOR_MAX_CHANNELS, LOUDNESS_MIN_RATE_HZ,
    LUFS_FLOOR as DSP_LUFS_FLOOR,
};

/// Loudness reported for silence or unmeasurable input, LUFS.
pub const LUFS_FLOOR: f64 = DSP_LUFS_FLOOR;
/// True-peak floor reported for silence, dBTP.
pub const DBTP_FLOOR: f64 = -120.0;
/// Minimum supported sample rate in Hz (below this, K-weighting high-shelf is unrealisable).
pub const MIN_SAMPLE_RATE_HZ: u32 = LOUDNESS_MIN_RATE_HZ;
/// Maximum supported channel count (matches ITU-R BS.2051 / `DESCRIPTOR_MAX_CHANNELS`).
pub const MAX_CHANNELS: usize = DESCRIPTOR_MAX_CHANNELS;
/// BS.1770-4 / EBU R 128 absolute gating threshold, LUFS.
pub const ABSOLUTE_GATE_LUFS: f64 = -70.0;
/// EBU R 128 relative gating offset below the absolutely gated loudness, LU.
pub const RELATIVE_GATE_LU: f64 = 10.0;
/// EBU R 128 reference target loudness, LUFS.
pub const EBU_R128_TARGET_LUFS: f64 = -23.0;
/// ReplayGain 2.0 reference loudness, LUFS.
pub const REPLAYGAIN2_REFERENCE_LUFS: f64 = -18.0;
/// Oversampling factor for true-peak estimation.
pub const TRUE_PEAK_OVERSAMPLE: usize = 4;

/// BS.1770-4 offset that makes a full-scale 997 Hz sine in one channel read -3.01 LUFS.
const OFFSET_LU: f64 = -0.691;
/// Sub-step duration: 10 ms (100 Hz cadence).
const SUB_STEPS_PER_SEC: u32 = 100;
/// Momentary window: 400 ms = 40 sub-steps of 10 ms.
const MOMENTARY_SUB_STEPS: usize = 40;
/// Short-term window: 3.0 s = 300 sub-steps of 10 ms.
const SHORT_TERM_SUB_STEPS: usize = 300;
/// Number of 10 ms sub-steps per 100 ms gating step.
const SUB_STEPS_PER_GATE_STEP: usize = 10;
/// Number of 100 ms steps in one 400 ms gating block (75% overlap).
const GATE_BLOCK_STEPS: usize = 4;
/// Largest accepted sample magnitude (matching `crate::dsp`).
const MAX_SAMPLE: f64 = f32::MAX as f64;

/// Histogram resolution for bounded-memory real-time integrated gated LUFS.
const HIST_MIN_LUFS: f64 = ABSOLUTE_GATE_LUFS;
const HIST_MAX_LUFS: f64 = 20.0;
const HIST_BIN_WIDTH_LU: f64 = 0.01;
const HIST_BINS: usize = 9000; // (20.0 - (-70.0)) / 0.01

/// 12-tap-per-phase 4x oversampling polyphase FIR coefficients (Kaiser-windowed sinc,
/// beta = 5.5, fc = 0.96 * Nyquist). Phase 0 is the exact input sample (`x[n]`).
const TP_TAPS: usize = 12;
const TP_FLUSH_FRAMES: usize = 6;
const TP_PHASE_1: [f64; TP_TAPS] = [
    -6.640795721086758e-04,
    4.455575469041796e-03,
    -1.645874221658616e-02,
    4.749622996241955e-02,
    -1.342348630842979e-01,
    8.678709939519234e-01,
    3.145288187747891e-01,
    -1.237977546365731e-01,
    6.04857833514281e-02,
    -2.757698402171883e-02,
    1.011965686796764e-02,
    -2.224634846284748e-03,
];
const TP_PHASE_2: [f64; TP_TAPS] = [
    -2.743463496434106e-03,
    1.160128816046764e-02,
    -3.275195038243287e-02,
    7.72815039707534e-02,
    -1.78141982406383e-01,
    6.24754604154029e-01,
    6.24754604154029e-01,
    -1.78141982406383e-01,
    7.72815039707534e-02,
    -3.275195038243287e-02,
    1.160128816046764e-02,
    -2.743463496434106e-03,
];
const TP_PHASE_3: [f64; TP_TAPS] = [
    -2.224634846284748e-03,
    1.011965686796764e-02,
    -2.757698402171882e-02,
    6.048578335142809e-02,
    -1.237977546365731e-01,
    3.145288187747891e-01,
    8.678709939519231e-01,
    -1.342348630842979e-01,
    4.749622996241954e-02,
    -1.645874221658616e-02,
    4.455575469041795e-03,
    -6.640795721086757e-04,
];

/// Errors returned by loudness and true-peak constructors and push calls.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LoudnessError {
    /// Sample rate was below [`MIN_SAMPLE_RATE_HZ`].
    InvalidSampleRate,
    /// Channel count was 0 or exceeded [`MAX_CHANNELS`].
    InvalidChannelCount,
    /// Interleaved buffer length was not a multiple of the configured channel count.
    BufferChannelMismatch,
}

/// Snapshot of EBU R 128 loudness, ReplayGain 2.0, and 4x oversampled true-peak measurements.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct LoudnessSnapshot {
    /// Momentary loudness (400 ms sliding window), LUFS, at least [`LUFS_FLOOR`].
    pub momentary_lufs: f64,
    /// Short-term loudness (3 s sliding window), LUFS, at least [`LUFS_FLOOR`].
    pub short_term_lufs: f64,
    /// Integrated gated loudness (-70 LUFS absolute / -10 LU relative), LUFS, at least [`LUFS_FLOOR`].
    pub integrated_lufs: f64,
    /// 4x oversampled true-peak magnitude across all channels, linear amplitude.
    pub true_peak_linear: f64,
    /// 4x oversampled true-peak level across all channels, dBTP, at least [`DBTP_FLOOR`].
    pub true_peak_dbtp: f64,
    /// ReplayGain 2.0 track gain (`-18.0 - integrated_lufs`), dB (`0.0` when gated/silent).
    pub replay_gain_db: f64,
    /// ReplayGain linear peak (`true_peak_linear`).
    pub replay_gain_peak: f64,
    /// Total input sample frames processed since construction or last reset.
    pub sample_frames: u64,
}

impl LoudnessSnapshot {
    /// Zeroed snapshot at the loudness and true-peak floors.
    pub const ZERO: LoudnessSnapshot = LoudnessSnapshot {
        momentary_lufs: LUFS_FLOOR,
        short_term_lufs: LUFS_FLOOR,
        integrated_lufs: LUFS_FLOOR,
        true_peak_linear: 0.0,
        true_peak_dbtp: DBTP_FLOOR,
        replay_gain_db: 0.0,
        replay_gain_peak: 0.0,
        sample_frames: 0,
    };
}

/// 4x oversampled ITU-R BS.1770-4 Annex 2 true-peak estimator with zero per-frame allocations.
#[derive(Clone, Debug)]
pub struct TruePeakEstimator {
    channels: usize,
    delay: [[f64; TP_TAPS]; MAX_CHANNELS],
    write_pos: usize,
    max_linear: f64,
    channel_max_linear: [f64; MAX_CHANNELS],
}

impl TruePeakEstimator {
    /// Creates a new 4x oversampled true-peak estimator for `channels` (`1..=MAX_CHANNELS`).
    pub fn new(channels: usize) -> Result<Self, LoudnessError> {
        if channels == 0 || channels > MAX_CHANNELS {
            return Err(LoudnessError::InvalidChannelCount);
        }
        Ok(Self {
            channels,
            delay: [[0.0; TP_TAPS]; MAX_CHANNELS],
            write_pos: 0,
            max_linear: 0.0,
            channel_max_linear: [0.0; MAX_CHANNELS],
        })
    }

    /// Configured channel count.
    pub fn channels(&self) -> usize {
        self.channels
    }

    /// Clears both the FIR delay lines and the held peak values.
    pub fn reset(&mut self) {
        self.delay = [[0.0; TP_TAPS]; MAX_CHANNELS];
        self.write_pos = 0;
        self.max_linear = 0.0;
        self.channel_max_linear = [0.0; MAX_CHANNELS];
    }

    /// Resets only the held peak values while preserving the continuous FIR delay lines.
    pub fn reset_peak(&mut self) {
        self.max_linear = 0.0;
        self.channel_max_linear = [0.0; MAX_CHANNELS];
    }

    /// Feeds interleaved `f32` samples into the true-peak estimator.
    pub fn process_interleaved(&mut self, pcm: &[f32]) -> Result<(), LoudnessError> {
        if pcm.len() % self.channels != 0 {
            return Err(LoudnessError::BufferChannelMismatch);
        }
        for frame in pcm.chunks_exact(self.channels) {
            self.push_frame_f32(frame);
        }
        Ok(())
    }

    /// Feeds interleaved `f64` samples into the true-peak estimator.
    pub fn process_interleaved_f64(&mut self, pcm: &[f64]) -> Result<(), LoudnessError> {
        if pcm.len() % self.channels != 0 {
            return Err(LoudnessError::BufferChannelMismatch);
        }
        for frame in pcm.chunks_exact(self.channels) {
            self.push_frame_f64(frame);
        }
        Ok(())
    }

    /// Flushes the 6-sample FIR lookahead tail with zeros at end-of-stream.
    pub fn flush(&mut self) {
        let zeros = [0.0f64; MAX_CHANNELS];
        for _ in 0..TP_FLUSH_FRAMES {
            self.push_frame_f64(&zeros[..self.channels]);
        }
    }

    /// Overall maximum linear true peak observed across all channels.
    pub fn true_peak_linear(&self) -> f64 {
        self.max_linear
    }

    /// Overall maximum true peak in dBTP (`20 * log10(linear)`), at least [`DBTP_FLOOR`].
    pub fn true_peak_dbtp(&self) -> f64 {
        linear_to_dbtp(self.max_linear)
    }

    /// Per-channel maximum linear true peak, or `None` if `channel >= channels`.
    pub fn channel_true_peak_linear(&self, channel: usize) -> Option<f64> {
        (channel < self.channels).then(|| self.channel_max_linear[channel])
    }

    /// Per-channel maximum true peak in dBTP, or `None` if `channel >= channels`.
    pub fn channel_true_peak_dbtp(&self, channel: usize) -> Option<f64> {
        (channel < self.channels).then(|| linear_to_dbtp(self.channel_max_linear[channel]))
    }

    #[inline]
    fn push_frame_f32(&mut self, frame: &[f32]) {
        let wp = self.write_pos;
        for (ch, &raw) in frame.iter().enumerate() {
            let x = sanitise_f64(f64::from(raw));
            self.update_channel(ch, wp, x);
        }
        self.write_pos = (wp + 1) % TP_TAPS;
    }

    #[inline]
    fn push_frame_f64(&mut self, frame: &[f64]) {
        let wp = self.write_pos;
        for (ch, &raw) in frame.iter().enumerate() {
            let x = sanitise_f64(raw);
            self.update_channel(ch, wp, x);
        }
        self.write_pos = (wp + 1) % TP_TAPS;
    }

    #[inline]
    fn update_channel(&mut self, ch: usize, wp: usize, x: f64) {
        let line = &mut self.delay[ch];
        line[wp] = x;

        let mut peak = x.abs();
        let mut p1 = 0.0;
        let mut p2 = 0.0;
        let mut p3 = 0.0;
        // Chronological order: oldest sample is at `(wp + 1) % TP_TAPS`, newest (`x`) at `wp`.
        for tap in 0..TP_TAPS {
            let idx = (wp + 1 + tap) % TP_TAPS;
            let s = line[idx];
            p1 += s * TP_PHASE_1[tap];
            p2 += s * TP_PHASE_2[tap];
            p3 += s * TP_PHASE_3[tap];
        }
        peak = peak.max(p1.abs()).max(p2.abs()).max(p3.abs());
        if peak > self.channel_max_linear[ch] {
            self.channel_max_linear[ch] = peak;
        }
        if peak > self.max_linear {
            self.max_linear = peak;
        }
    }
}

#[derive(Clone, Copy, Debug, Default)]
struct HistBin {
    count: u64,
    energy_sum: f64,
}

/// Real-time EBU R 128 / ITU-R BS.1770-4 / ReplayGain 2.0 streaming loudness analyzer.
///
/// Allocates once in [`LoudnessAnalyzer::new`] and performs zero heap allocations during
/// [`LoudnessAnalyzer::process_interleaved`] or any query method.
#[derive(Clone, Debug)]
pub struct LoudnessAnalyzer {
    sample_rate_hz: u32,
    channels: usize,
    filters: [Biquad; 2],
    filter_states: [[[f64; 2]; 2]; MAX_CHANNELS],
    weights: [f64; MAX_CHANNELS],
    /// Exact integer samples per 10 ms sub-step (`round(rate / 100)`).
    sub_step_samples: usize,
    /// Accumulated weighted power in the in-progress 10 ms sub-step.
    cur_sub_power: f64,
    /// Samples accumulated so far in the in-progress 10 ms sub-step.
    cur_sub_count: usize,
    /// Circular buffer of the last 300 completed 10 ms sub-step energies (mean power per sample).
    sub_ring: [f64; SHORT_TERM_SUB_STEPS],
    sub_head: usize,
    sub_len: usize,
    /// Total completed 10 ms sub-steps.
    completed_sub_steps: u64,
    /// Accumulated mean-powers across the current 100 ms gating step (10 sub-steps).
    gate_step_sum: f64,
    gate_step_fill: usize,
    /// Last four 100 ms step powers for 75%-overlapping 400 ms gating blocks.
    gate_ring: [f64; GATE_BLOCK_STEPS],
    gate_head: usize,
    gate_len: usize,
    /// Pre-allocated fixed-size histogram for exact bounded-memory integrated loudness.
    histogram: Vec<HistBin>,
    min_populated_bin: usize,
    max_populated_bin: usize,
    abs_count: u64,
    abs_energy_sum: f64,
    overflow_count: u64,
    overflow_energy_sum: f64,
    cached_integrated_lufs: f64,
    true_peak: TruePeakEstimator,
    total_frames: u64,
}

impl LoudnessAnalyzer {
    /// Creates a streaming loudness analyzer for `sample_rate_hz` (e.g., 44,100 / 48,000 / 96,000)
    /// and `channels` (`1..=MAX_CHANNELS`).
    pub fn new(sample_rate_hz: u32, channels: usize) -> Result<Self, LoudnessError> {
        if sample_rate_hz < MIN_SAMPLE_RATE_HZ {
            return Err(LoudnessError::InvalidSampleRate);
        }
        if channels == 0 || channels > MAX_CHANNELS {
            return Err(LoudnessError::InvalidChannelCount);
        }
        let filters = k_weighting(sample_rate_hz);
        let mut weights = [1.0; MAX_CHANNELS];
        for (i, slot) in weights.iter_mut().take(channels).enumerate() {
            *slot = channel_weight(channels, i);
        }
        let sub_step_samples =
            (libm::round(sample_rate_hz as f64 / SUB_STEPS_PER_SEC as f64) as usize).max(1);
        Ok(Self {
            sample_rate_hz,
            channels,
            filters,
            filter_states: [[[0.0; 2]; 2]; MAX_CHANNELS],
            weights,
            sub_step_samples,
            cur_sub_power: 0.0,
            cur_sub_count: 0,
            sub_ring: [0.0; SHORT_TERM_SUB_STEPS],
            sub_head: 0,
            sub_len: 0,
            completed_sub_steps: 0,
            gate_step_sum: 0.0,
            gate_step_fill: 0,
            gate_ring: [0.0; GATE_BLOCK_STEPS],
            gate_head: 0,
            gate_len: 0,
            histogram: vec![HistBin::default(); HIST_BINS],
            min_populated_bin: HIST_BINS,
            max_populated_bin: 0,
            abs_count: 0,
            abs_energy_sum: 0.0,
            overflow_count: 0,
            overflow_energy_sum: 0.0,
            cached_integrated_lufs: LUFS_FLOOR,
            true_peak: TruePeakEstimator::new(channels)?,
            total_frames: 0,
        })
    }

    /// Configured sample rate in Hz.
    pub fn sample_rate_hz(&self) -> u32 {
        self.sample_rate_hz
    }

    /// Configured channel count.
    pub fn channels(&self) -> usize {
        self.channels
    }

    /// Returns the derived ITU-R BS.1770-4 K-weighting biquads `[high_shelf, high_pass]`.
    pub fn k_weighting_biquads(&self) -> [Biquad; 2] {
        self.filters
    }

    /// Resets all filter states, loudness windows, integrated histogram, and true-peak meters
    /// without allocating.
    pub fn reset(&mut self) {
        self.filter_states = [[[0.0; 2]; 2]; MAX_CHANNELS];
        self.cur_sub_power = 0.0;
        self.cur_sub_count = 0;
        self.sub_ring = [0.0; SHORT_TERM_SUB_STEPS];
        self.sub_head = 0;
        self.sub_len = 0;
        self.completed_sub_steps = 0;
        self.gate_step_sum = 0.0;
        self.gate_step_fill = 0;
        self.gate_ring = [0.0; GATE_BLOCK_STEPS];
        self.gate_head = 0;
        self.gate_len = 0;
        self.histogram.fill(HistBin::default());
        self.min_populated_bin = HIST_BINS;
        self.max_populated_bin = 0;
        self.abs_count = 0;
        self.abs_energy_sum = 0.0;
        self.overflow_count = 0;
        self.overflow_energy_sum = 0.0;
        self.cached_integrated_lufs = LUFS_FLOOR;
        self.true_peak.reset();
        self.total_frames = 0;
    }

    /// Processes a chunk of interleaved `f32` audio frames with zero allocations.
    pub fn process_interleaved(&mut self, pcm: &[f32]) -> Result<(), LoudnessError> {
        if pcm.len() % self.channels != 0 {
            return Err(LoudnessError::BufferChannelMismatch);
        }
        for frame in pcm.chunks_exact(self.channels) {
            self.push_frame_f32(frame);
        }
        Ok(())
    }

    /// Processes a chunk of interleaved `f64` audio frames with zero allocations.
    pub fn process_interleaved_f64(&mut self, pcm: &[f64]) -> Result<(), LoudnessError> {
        if pcm.len() % self.channels != 0 {
            return Err(LoudnessError::BufferChannelMismatch);
        }
        for frame in pcm.chunks_exact(self.channels) {
            self.push_frame_f64(frame);
        }
        Ok(())
    }

    /// Flushes the 6-sample true-peak FIR lookahead tail at end-of-stream.
    pub fn flush_true_peak(&mut self) {
        self.true_peak.flush();
    }

    /// Momentary loudness over the latest 400 ms window (or the elapsed portion if < 400 ms), LUFS.
    pub fn momentary_lufs(&self) -> f64 {
        self.window_lufs(MOMENTARY_SUB_STEPS)
    }

    /// Short-term loudness over the latest 3 s window (or the elapsed portion if < 3 s), LUFS.
    pub fn short_term_lufs(&self) -> f64 {
        self.window_lufs(SHORT_TERM_SUB_STEPS)
    }

    /// Integrated gated loudness (-70 LUFS absolute / -10 LU relative), LUFS.
    pub fn integrated_lufs(&self) -> f64 {
        self.cached_integrated_lufs
    }

    /// 4x oversampled true-peak amplitude (linear).
    pub fn true_peak_linear(&self) -> f64 {
        self.true_peak.true_peak_linear()
    }

    /// 4x oversampled true-peak level in dBTP, at least [`DBTP_FLOOR`].
    pub fn true_peak_dbtp(&self) -> f64 {
        self.true_peak.true_peak_dbtp()
    }

    /// ReplayGain 2.0 track gain (`-18.0 - integrated_lufs`), dB; returns `0.0` if silent/ungated.
    pub fn replay_gain_db(&self) -> f64 {
        self.replay_gain_db_with_reference(REPLAYGAIN2_REFERENCE_LUFS)
    }

    /// ReplayGain track gain relative to a custom `reference_lufs` (e.g., `-23.0` for EBU R 128), dB.
    pub fn replay_gain_db_with_reference(&self, reference_lufs: f64) -> f64 {
        if self.cached_integrated_lufs <= ABSOLUTE_GATE_LUFS || !reference_lufs.is_finite() {
            0.0
        } else {
            reference_lufs - self.cached_integrated_lufs
        }
    }

    /// Captures all current loudness, ReplayGain, and true-peak metrics in one snapshot.
    pub fn snapshot(&self) -> LoudnessSnapshot {
        LoudnessSnapshot {
            momentary_lufs: self.momentary_lufs(),
            short_term_lufs: self.short_term_lufs(),
            integrated_lufs: self.cached_integrated_lufs,
            true_peak_linear: self.true_peak.true_peak_linear(),
            true_peak_dbtp: self.true_peak.true_peak_dbtp(),
            replay_gain_db: self.replay_gain_db(),
            replay_gain_peak: self.true_peak.true_peak_linear(),
            sample_frames: self.total_frames,
        }
    }

    /// Total input sample frames processed since construction or last reset.
    pub fn sample_frames(&self) -> u64 {
        self.total_frames
    }

    #[inline]
    fn push_frame_f32(&mut self, frame: &[f32]) {
        self.true_peak.push_frame_f32(frame);
        let mut power = 0.0;
        for (c, &raw) in frame.iter().enumerate() {
            let x = sanitise_f64(f64::from(raw));
            let shelved = self.filters[0].run(x, &mut self.filter_states[c][0]);
            let z = self.filters[1].run(shelved, &mut self.filter_states[c][1]);
            power += self.weights[c] * z * z;
        }
        self.accumulate_power(flush(power));
    }

    #[inline]
    fn push_frame_f64(&mut self, frame: &[f64]) {
        self.true_peak.push_frame_f64(frame);
        let mut power = 0.0;
        for (c, &raw) in frame.iter().enumerate() {
            let x = sanitise_f64(raw);
            let shelved = self.filters[0].run(x, &mut self.filter_states[c][0]);
            let z = self.filters[1].run(shelved, &mut self.filter_states[c][1]);
            power += self.weights[c] * z * z;
        }
        self.accumulate_power(flush(power));
    }

    #[inline]
    fn accumulate_power(&mut self, power: f64) {
        self.total_frames += 1;
        self.cur_sub_power += power;
        self.cur_sub_count += 1;
        if self.cur_sub_count == self.sub_step_samples {
            let mean_power = self.cur_sub_power / self.sub_step_samples as f64;
            self.cur_sub_power = 0.0;
            self.cur_sub_count = 0;
            self.push_sub_step(mean_power);
        }
    }

    fn push_sub_step(&mut self, mean_power: f64) {
        let idx = (self.sub_head + self.sub_len) % SHORT_TERM_SUB_STEPS;
        if self.sub_len < SHORT_TERM_SUB_STEPS {
            self.sub_ring[idx] = mean_power;
            self.sub_len += 1;
        } else {
            self.sub_ring[self.sub_head] = mean_power;
            self.sub_head = (self.sub_head + 1) % SHORT_TERM_SUB_STEPS;
        }
        self.completed_sub_steps += 1;

        self.gate_step_sum += mean_power;
        self.gate_step_fill += 1;
        if self.gate_step_fill == SUB_STEPS_PER_GATE_STEP {
            let step_mean = self.gate_step_sum / SUB_STEPS_PER_GATE_STEP as f64;
            self.gate_step_sum = 0.0;
            self.gate_step_fill = 0;
            self.push_gate_step(step_mean);
        }
    }

    fn push_gate_step(&mut self, step_mean: f64) {
        if self.gate_len < GATE_BLOCK_STEPS {
            self.gate_ring[self.gate_len] = step_mean;
            self.gate_len += 1;
        } else {
            self.gate_ring[self.gate_head] = step_mean;
            self.gate_head = (self.gate_head + 1) % GATE_BLOCK_STEPS;
        }
        if self.gate_len < GATE_BLOCK_STEPS {
            return;
        }

        let block_energy =
            (self.gate_ring[0] + self.gate_ring[1] + self.gate_ring[2] + self.gate_ring[3])
                / GATE_BLOCK_STEPS as f64;
        let block_lufs = energy_to_lufs(block_energy);
        if block_lufs <= ABSOLUTE_GATE_LUFS {
            return;
        }

        self.abs_count += 1;
        self.abs_energy_sum += block_energy;

        if block_lufs >= HIST_MAX_LUFS {
            self.overflow_count += 1;
            self.overflow_energy_sum += block_energy;
        } else {
            let bin =
                (((block_lufs - HIST_MIN_LUFS) / HIST_BIN_WIDTH_LU) as usize).min(HIST_BINS - 1);
            self.histogram[bin].count += 1;
            self.histogram[bin].energy_sum += block_energy;
            if bin < self.min_populated_bin {
                self.min_populated_bin = bin;
            }
            if bin > self.max_populated_bin {
                self.max_populated_bin = bin;
            }
        }

        self.cached_integrated_lufs = self.compute_integrated_lufs();
    }

    fn compute_integrated_lufs(&self) -> f64 {
        if self.abs_count == 0 {
            return LUFS_FLOOR;
        }
        let gamma_a = energy_to_lufs(self.abs_energy_sum / self.abs_count as f64);
        let rel_threshold = (gamma_a - RELATIVE_GATE_LU).max(ABSOLUTE_GATE_LUFS);

        let mut count = self.overflow_count;
        let mut energy_sum = self.overflow_energy_sum;

        if rel_threshold < HIST_MAX_LUFS && self.min_populated_bin <= self.max_populated_bin {
            let start_bin = if rel_threshold <= HIST_MIN_LUFS {
                0
            } else {
                let raw = (rel_threshold - HIST_MIN_LUFS) / HIST_BIN_WIDTH_LU;
                let idx = libm::floor(raw) as usize;
                let center = HIST_MIN_LUFS + (idx as f64 + 0.5) * HIST_BIN_WIDTH_LU;
                if center > rel_threshold {
                    idx
                } else {
                    idx + 1
                }
            };
            let lo = start_bin.max(self.min_populated_bin);
            if lo <= self.max_populated_bin {
                for bin in &self.histogram[lo..=self.max_populated_bin] {
                    if bin.count > 0 {
                        count += bin.count;
                        energy_sum += bin.energy_sum;
                    }
                }
            }
        }

        if count == 0 {
            LUFS_FLOOR
        } else {
            energy_to_lufs(energy_sum / count as f64)
        }
    }

    fn window_lufs(&self, max_sub_steps: usize) -> f64 {
        if self.sub_len == 0 {
            if self.cur_sub_count == 0 {
                return LUFS_FLOOR;
            }
            return energy_to_lufs(self.cur_sub_power / self.cur_sub_count as f64);
        }
        let take = self.sub_len.min(max_sub_steps);
        let start_offset = self.sub_len - take;
        let mut sum = 0.0;
        for i in start_offset..self.sub_len {
            let idx = (self.sub_head + i) % SHORT_TERM_SUB_STEPS;
            sum += self.sub_ring[idx];
        }
        energy_to_lufs(sum / take as f64)
    }
}

#[inline]
fn sanitise_f64(x: f64) -> f64 {
    if x.abs() <= MAX_SAMPLE {
        x
    } else {
        0.0
    }
}

#[inline]
fn energy_to_lufs(energy: f64) -> f64 {
    if energy <= 0.0 || !energy.is_finite() {
        LUFS_FLOOR
    } else {
        (OFFSET_LU + 10.0 * libm::log10(energy)).max(LUFS_FLOOR)
    }
}

#[inline]
fn linear_to_dbtp(linear: f64) -> f64 {
    if linear <= 0.0 || !linear.is_finite() {
        DBTP_FLOOR
    } else {
        (20.0 * libm::log10(linear)).max(DBTP_FLOOR)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dsp::integrated_loudness;

    fn sine_interleaved(
        db: f64,
        freq_hz: f64,
        seconds: f64,
        rate: u32,
        channels: usize,
    ) -> Vec<f32> {
        let amp = libm::pow(10.0, db / 20.0);
        let frames = libm::round(seconds * rate as f64) as usize;
        let mut out = Vec::with_capacity(frames * channels);
        for n in 0..frames {
            let s = (amp
                * libm::sin(2.0 * core::f64::consts::PI * freq_hz * n as f64 / rate as f64))
                as f32;
            for _ in 0..channels {
                out.push(s);
            }
        }
        out
    }

    fn assert_near(got: f64, want: f64, tol: f64, label: &str) {
        assert!(
            (got - want).abs() <= tol,
            "{label}: got {got}, want {want} +- {tol}"
        );
    }

    #[test]
    fn k_weighting_biquads_cover_44k1_48k_and_96k() {
        for rate in [44_100u32, 48_000, 96_000] {
            let analyzer = LoudnessAnalyzer::new(rate, 2).unwrap();
            let [shelf, hp] = analyzer.k_weighting_biquads();
            assert!(shelf.b.iter().all(|v| v.is_finite()));
            assert!(shelf.a.iter().all(|v| v.is_finite()));
            assert!(hp.b.iter().all(|v| v.is_finite()));
            assert!(hp.a.iter().all(|v| v.is_finite()));
        }
        // Verify 48 kHz published BS.1770-4 shelf coefficients.
        let a48 = LoudnessAnalyzer::new(48_000, 2).unwrap();
        let [shelf, hp] = a48.k_weighting_biquads();
        assert_near(shelf.b[0], 1.53512485958697, 1e-12, "48k shelf b0");
        assert_near(hp.a[0], -1.99004745483398, 1e-12, "48k hp a1");
    }

    #[test]
    fn invalid_configurations_rejected() {
        assert_eq!(
            LoudnessAnalyzer::new(4_000, 2).unwrap_err(),
            LoudnessError::InvalidSampleRate
        );
        assert_eq!(
            LoudnessAnalyzer::new(48_000, 0).unwrap_err(),
            LoudnessError::InvalidChannelCount
        );
        assert_eq!(
            LoudnessAnalyzer::new(48_000, MAX_CHANNELS + 1).unwrap_err(),
            LoudnessError::InvalidChannelCount
        );
        let mut analyzer = LoudnessAnalyzer::new(48_000, 2).unwrap();
        assert_eq!(
            analyzer.process_interleaved(&[0.0, 0.0, 0.0]).unwrap_err(),
            LoudnessError::BufferChannelMismatch
        );
    }

    #[test]
    fn tech3341_reference_tones_across_44k1_48k_96k() {
        for rate in [44_100u32, 48_000, 96_000] {
            let pcm = sine_interleaved(-23.0, 997.0, 6.0, rate, 2);
            let mut analyzer = LoudnessAnalyzer::new(rate, 2).unwrap();
            // Feed in realistic real-time audio-thread chunks (e.g. 256 frames).
            for chunk in pcm.chunks(256 * 2) {
                analyzer.process_interleaved(chunk).unwrap();
            }
            analyzer.flush_true_peak();
            let snap = analyzer.snapshot();
            assert_near(snap.momentary_lufs, -23.0, 0.1, "momentary");
            assert_near(snap.short_term_lufs, -23.0, 0.1, "short_term");
            assert_near(snap.integrated_lufs, -23.0, 0.1, "integrated");
            assert_near(snap.replay_gain_db, 5.0, 0.1, "replay_gain_db");
            let offline = integrated_loudness(&pcm, rate, 2);
            assert_near(snap.integrated_lufs, offline, 0.02, "matches offline");
        }
    }

    #[test]
    fn integrated_loudness_applies_absolute_and_relative_gates() {
        let rate = 48_000u32;
        // Below -70 LUFS absolute gate.
        let quiet = sine_interleaved(-75.0, 997.0, 4.0, rate, 2);
        let mut a = LoudnessAnalyzer::new(rate, 2).unwrap();
        a.process_interleaved(&quiet).unwrap();
        assert_eq!(a.integrated_lufs(), LUFS_FLOOR);
        assert_eq!(a.replay_gain_db(), 0.0);

        // -20 LUFS passage followed by long -50 LUFS passage: -50 is dropped by -10 LU relative gate.
        let mut mixed = sine_interleaved(-20.0, 997.0, 6.0, rate, 2);
        mixed.extend(sine_interleaved(-50.0, 997.0, 14.0, rate, 2));
        a.reset();
        for chunk in mixed.chunks(512 * 2) {
            a.process_interleaved(chunk).unwrap();
        }
        assert_near(a.integrated_lufs(), -20.0, 0.12, "relative gate");
        assert!(a.integrated_lufs() < -19.9);
        assert_near(a.momentary_lufs(), -50.0, 0.12, "momentary tracks tail");
        assert_near(a.short_term_lufs(), -50.0, 0.12, "short_term tracks tail");
        assert_near(a.replay_gain_db(), 2.0, 0.12, "rg2 gain (-18 - -20)");
    }

    #[test]
    fn momentary_and_short_term_windows_evolve_with_step_level() {
        let rate = 48_000u32;
        let mut a = LoudnessAnalyzer::new(rate, 2).unwrap();
        // 3s of -14 LUFS, then 0.5s of -34 LUFS:
        // Momentary (400 ms) should reflect -34 LUFS; short-term (3 s) should be dominated by -14 LUFS.
        let loud = sine_interleaved(-14.0, 997.0, 3.0, rate, 2);
        let soft = sine_interleaved(-34.0, 997.0, 0.5, rate, 2);
        a.process_interleaved(&loud).unwrap();
        a.process_interleaved(&soft).unwrap();
        assert_near(a.momentary_lufs(), -34.0, 0.15, "momentary 400ms");
        // 2.5s @ -14 + 0.5s @ -34 => mean power ~ (5/6)*10^(-1.4) + (1/6)*10^(-3.4) => ~ -14.78 LUFS.
        assert!(a.short_term_lufs() > -16.0 && a.short_term_lufs() < -14.3);
    }

    #[test]
    fn true_peak_4x_oversampling_catches_intersample_peak() {
        // Worst-case 0 dBFS sine at fs/4 sampled at pi/4 phase (with smooth Hann edges so
        // step-edge Gibbs overshoot does not obscure the steady-state true-peak accuracy):
        // Sample values are +/- sqrt(2)/2 = 0.707107 (-3.01 dBFS), true peak is 1.0 (0.0 dBTP).
        let n = 400;
        let ramp = 32;
        let mut pcm = Vec::with_capacity(n);
        for i in 0..n {
            let env = if i < ramp {
                0.5 * (1.0 - libm::cos(core::f64::consts::PI * i as f64 / ramp as f64))
            } else if i >= n - ramp {
                0.5 * (1.0 - libm::cos(core::f64::consts::PI * (n - 1 - i) as f64 / ramp as f64))
            } else {
                1.0
            };
            let s = (env
                * libm::sin(
                    2.0 * core::f64::consts::PI * 0.25 * i as f64 + core::f64::consts::FRAC_PI_4,
                )) as f32;
            pcm.push(s);
        }
        let sample_peak = pcm.iter().map(|s| s.abs() as f64).fold(0.0, f64::max);
        assert_near(
            sample_peak,
            core::f64::consts::FRAC_1_SQRT_2,
            1e-5,
            "raw peak",
        );

        let mut tp = TruePeakEstimator::new(1).unwrap();
        tp.process_interleaved(&pcm).unwrap();
        tp.flush();
        assert_near(tp.true_peak_linear(), 1.0, 0.005, "4x true peak linear");
        assert_near(tp.true_peak_dbtp(), 0.0, 0.05, "4x true peak dBTP");
    }

    #[test]
    fn handles_silence_non_finite_samples_and_reset() {
        let mut a = LoudnessAnalyzer::new(48_000, 2).unwrap();
        assert_eq!(a.snapshot(), LoudnessSnapshot::ZERO);

        let mut pcm = sine_interleaved(-23.0, 997.0, 1.0, 48_000, 2);
        pcm[100] = f32::NAN;
        pcm[101] = f32::INFINITY;
        a.process_interleaved(&pcm).unwrap();
        assert_near(a.integrated_lufs(), -23.0, 0.15, "non-finite ignored");
        assert!(a.true_peak_linear().is_finite());

        a.reset();
        assert_eq!(a.snapshot(), LoudnessSnapshot::ZERO);
    }

    #[test]
    fn multichannel_weights_exclude_lfe_and_track_per_channel_true_peak() {
        let rate = 48_000u32;
        let frames = rate as usize;
        // 5.1 layout: L, R, C, LFE, Ls, Rs. Put a loud 997 Hz tone ONLY in LFE (channel 3).
        let mut pcm_lfe = vec![0.0f64; frames * 6];
        for n in 0..frames {
            pcm_lfe[n * 6 + 3] =
                0.5 * libm::sin(2.0 * core::f64::consts::PI * 997.0 * n as f64 / rate as f64);
        }
        let mut a = LoudnessAnalyzer::new(rate, 6).unwrap();
        a.process_interleaved_f64(&pcm_lfe).unwrap();
        assert_eq!(a.integrated_lufs(), LUFS_FLOOR);
        assert_eq!(a.momentary_lufs(), LUFS_FLOOR);
        // True peak still monitors all channels including LFE.
        assert_near(a.true_peak_linear(), 0.5, 0.01, "LFE true peak");

        let mut tp = TruePeakEstimator::new(2).unwrap();
        let stereo = [0.25f32, 0.5f32, -0.25, -0.5, 0.0, 0.0];
        tp.process_interleaved(&stereo).unwrap();
        tp.flush();
        assert!(tp.channel_true_peak_linear(0).unwrap() >= 0.25);
        assert!(tp.channel_true_peak_linear(1).unwrap() >= 0.5);
        assert!(tp.channel_true_peak_dbtp(2).is_none());
        tp.reset_peak();
        assert_eq!(tp.true_peak_linear(), 0.0);
        assert_eq!(tp.true_peak_dbtp(), DBTP_FLOOR);
    }
}
