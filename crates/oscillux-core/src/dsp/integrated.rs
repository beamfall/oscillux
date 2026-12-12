// SPDX-License-Identifier: AGPL-3.0-only
//! Whole-file integrated loudness (ITU-R BS.1770-4 section 5 with the two-stage gating of EBU
//! R 128), the loudness feature of the offline sonic profile (OpenSpec add-sonic-profile).

use alloc::vec;
use alloc::vec::Vec;

use super::descriptors::{channel_weight, flush, k_weighting, DESCRIPTOR_MAX_CHANNELS};
use super::{LOUDNESS_MIN_RATE_HZ, LUFS_FLOOR};

/// Absolute gate, LUFS: blocks at or below it never count.
const ABSOLUTE_GATE_LUFS: f64 = -70.0;
/// The relative gate sits this many LU below the loudness of the absolutely gated blocks.
const RELATIVE_GATE_LU: f64 = 10.0;
/// BS.1770 offset that makes a full-scale 997 Hz sine in one channel read -3.01 LUFS.
const OFFSET_LU: f64 = -0.691;

/// Integrated loudness of interleaved `pcm`, LUFS (full scale 1.0).
///
/// Blocks are 400 ms with 75 % overlap, `rate / 10` samples per step; a tail shorter than one
/// block is ignored. Channels weigh as [`channel_weight`] says. The result is
/// [`LUFS_FLOOR`] for silence, for input shorter than one block, for a rate below
/// [`LOUDNESS_MIN_RATE_HZ`], for 0 or more than [`DESCRIPTOR_MAX_CHANNELS`] channels, and when
/// no block clears the gates. Non-finite samples read as 0. Pure `f64` arithmetic in a fixed
/// order through `libm`, so every target returns the same bits.
pub fn integrated_loudness(pcm: &[f32], sample_rate_hz: u32, channels: usize) -> f64 {
    if channels == 0 || channels > DESCRIPTOR_MAX_CHANNELS || sample_rate_hz < LOUDNESS_MIN_RATE_HZ
    {
        return LUFS_FLOOR;
    }
    let step = (sample_rate_hz / 10) as usize;
    let frames = pcm.len() / channels;
    let steps = frames / step;
    if steps < 4 {
        return LUFS_FLOOR;
    }
    let filters = k_weighting(sample_rate_hz);
    let mut state = vec![[[0.0f64; 2]; 2]; channels];
    let mut step_power: Vec<f64> = vec![0.0; steps];
    for (n, frame) in pcm.chunks_exact(channels).take(steps * step).enumerate() {
        let mut power = 0.0;
        for (c, &sample) in frame.iter().enumerate() {
            let x = if sample.is_finite() {
                f64::from(sample)
            } else {
                0.0
            };
            let shelved = filters[0].run(x, &mut state[c][0]);
            let z = filters[1].run(shelved, &mut state[c][1]);
            power += channel_weight(channels, c) * z * z;
        }
        step_power[n / step] += flush(power);
    }
    let block_len = (4 * step) as f64;
    let blocks: Vec<f64> = step_power
        .windows(4)
        .map(|w| (w[0] + w[1] + w[2] + w[3]) / block_len)
        .collect();
    let gated = |threshold_lufs: f64, blocks: &[f64]| -> (f64, usize) {
        let mut sum = 0.0;
        let mut count = 0;
        for &energy in blocks {
            if loudness(energy) > threshold_lufs {
                sum += energy;
                count += 1;
            }
        }
        (sum, count)
    };
    let (sum, count) = gated(ABSOLUTE_GATE_LUFS, &blocks);
    if count == 0 {
        return LUFS_FLOOR;
    }
    let relative = loudness(sum / count as f64) - RELATIVE_GATE_LU;
    let (sum, count) = gated(relative.max(ABSOLUTE_GATE_LUFS), &blocks);
    if count == 0 {
        return LUFS_FLOOR;
    }
    loudness(sum / count as f64)
}

fn loudness(energy: f64) -> f64 {
    if energy <= 0.0 {
        return LUFS_FLOOR;
    }
    (OFFSET_LU + 10.0 * libm::log10(energy)).max(LUFS_FLOOR)
}
