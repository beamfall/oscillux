// SPDX-License-Identifier: AGPL-3.0-only
//! The record formats of the `oscillux-sonic` WASI command (OpenSpec add-sonic-profile, CORE-3071,
//! CORE-3072).
//!
//! `profile-v1` is [`oscillux_core::dsp::sonic_profile`] as [`PROFILE_V1_FIELDS`] little-endian
//! IEEE 754 binary64 values, in this order:
//!
//! | Index | Field |
//! |---|---|
//! | 0 | tempo, BPM (0 when unmeasured) |
//! | 1 | tempo confidence |
//! | 2 | key tonic pitch class, 0 = C ... 11 = B |
//! | 3 | 1 for a minor key, 0 for major |
//! | 4 | key strength |
//! | 5 | integrated loudness, LUFS |
//! | 6 | loudness range, LU |
//! | 7 | log spectral centroid, octaves |
//! | 8 | log spectral spread, octaves |
//! | 9 | mean spectral flux |
//! | 10 | onset rate, per second |
//! | 11 | stereo width |
//! | 12 | pulse clarity |
//! | 13..=31 | log-mel band means, lowest band first |
//!
//! The layout is fixed for `profile-v1`; a different layout is a new format name.
//!
//! `vector-v1` is [`oscillux_core::dsp::sonic_vector_v1`] of the same profile as
//! [`VECTOR_V1_DIMS`] little-endian IEEE 754 binary32 values, in the layout `sonic_vector_v1`
//! documents. It is what a server stores and compares; `profile-v1` keeps the raw features.

use oscillux_core::dsp::{
    sonic_profile, sonic_vector_v1, SonicProfile, SONIC_MEL_BANDS, SONIC_VECTOR_V1_DIMS,
};

/// Number of values in a `profile-v1` record.
pub const PROFILE_V1_FIELDS: usize = 13 + SONIC_MEL_BANDS;
/// Size of a `profile-v1` record in bytes.
pub const PROFILE_V1_BYTES: usize = 8 * PROFILE_V1_FIELDS;

/// Number of values in a `vector-v1` record.
pub const VECTOR_V1_DIMS: usize = SONIC_VECTOR_V1_DIMS;
/// Size of a `vector-v1` record in bytes.
pub const VECTOR_V1_BYTES: usize = 4 * VECTOR_V1_DIMS;

/// The values of a `profile-v1` record, in record order.
pub fn profile_v1_values(p: &SonicProfile) -> [f64; PROFILE_V1_FIELDS] {
    let mut values = [0.0; PROFILE_V1_FIELDS];
    values[..13].copy_from_slice(&[
        p.tempo_bpm,
        p.tempo_confidence,
        f64::from(p.key_tonic),
        if p.key_minor { 1.0 } else { 0.0 },
        p.key_strength,
        p.integrated_lufs,
        p.loudness_range_lu,
        p.log_centroid,
        p.log_spread,
        p.flux,
        p.onset_rate_hz,
        p.stereo_width,
        p.pulse_clarity,
    ]);
    values[13..].copy_from_slice(&p.mel);
    values
}

/// Decodes interleaved little-endian `f32` samples. `None` when the byte count is not a whole
/// number of samples.
pub fn decode_f32le(bytes: &[u8]) -> Option<Vec<f32>> {
    if bytes.len() % 4 != 0 {
        return None;
    }
    Some(
        bytes
            .chunks_exact(4)
            .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            .collect(),
    )
}

/// The `profile-v1` record of interleaved `pcm`, or `None` when [`sonic_profile`] refuses the
/// input (0 channels, a partial sample frame, a rate below 16 kHz or under 0.5 s of audio).
pub fn profile_v1(
    pcm: &[f32],
    sample_rate_hz: u32,
    channels: usize,
) -> Option<[u8; PROFILE_V1_BYTES]> {
    let profile = sonic_profile(pcm, sample_rate_hz, channels)?;
    let mut record = [0u8; PROFILE_V1_BYTES];
    for (slot, value) in record.chunks_exact_mut(8).zip(profile_v1_values(&profile)) {
        slot.copy_from_slice(&value.to_le_bytes());
    }
    Some(record)
}

/// The `vector-v1` record of interleaved `pcm`, or `None` when [`sonic_profile`] refuses the
/// input, as for [`profile_v1`].
pub fn vector_v1(
    pcm: &[f32],
    sample_rate_hz: u32,
    channels: usize,
) -> Option<[u8; VECTOR_V1_BYTES]> {
    let profile = sonic_profile(pcm, sample_rate_hz, channels)?;
    let mut record = [0u8; VECTOR_V1_BYTES];
    for (slot, value) in record.chunks_exact_mut(4).zip(sonic_vector_v1(&profile)) {
        slot.copy_from_slice(&value.to_le_bytes());
    }
    Some(record)
}
