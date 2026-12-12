// SPDX-License-Identifier: AGPL-3.0-only
//! The versioned sonic similarity vector (OpenSpec add-sonic-profile, CORE-3071): a
//! [`SonicProfile`] packed into [`SONIC_VECTOR_V1_DIMS`] centred, weighted `f32` values so that the
//! cosine of two vectors compares two files.
//!
//! Layout of version 1, index: component.
//!
//! | Index | Component | Encoding |
//! |---|---|---|
//! | 0, 1 | tempo | `(cos, sin)` of `2π·frac(log2 bpm)`, times tempo confidence; 0 without a tempo |
//! | 2, 3 | key | `(cos, sin)` of the relative major's circle-of-fifths angle, times key strength |
//! | 4 | mode | `+strength` for major, `-strength` for minor |
//! | 5 | integrated loudness | `(LUFS + 14) / 5` |
//! | 6 | loudness range | `(LU - 7) / 4` |
//! | 7 | log spectral centroid | `(octaves - 10.5) / 0.75` |
//! | 8 | log spectral spread | `(octaves - 2.2) / 0.4` |
//! | 9 | spectral flux | `(flux - 0.18) / 0.08` |
//! | 10 | onset rate | `(Hz - 2.5) / 1.5` |
//! | 11 | stereo width | `(width - 0.15) / 0.12` |
//! | 12 | pulse clarity | `(clarity - 0.4) / 0.25` |
//! | 13..=31 | timbre | `(band - mean of bands - REFERENCE[band]) / 0.5`, lowest band first |
//!
//! Every scalar component is clamped to `[-3, 3]` and multiplied by its group weight (tempo
//! [`TEMPO_WEIGHT`], key and mode [`KEY_WEIGHT`], loudness [`LOUDNESS_WEIGHT`], spectral and
//! rhythm [`SPECTRAL_WEIGHT`], timbre [`TIMBRE_WEIGHT`]), so that in expectation the timbre bands
//! carry about a third of the squared length and tempo and key never dominate it. The timbre
//! reference is the band shape of pink noise (`tests/dsp_sonic_vector.rs` derives it), so a
//! file with a pink long-term spectrum has zero timbre components and the overall level is left
//! to the loudness component. The centres and scales are analytic, chosen from each feature's
//! documented range, not fitted to a corpus. Any change to this layout, a constant or a weight
//! is a new version; vectors of different versions are never compared.

use core::f64::consts::PI;

use super::profile::{SonicProfile, SONIC_MEL_BANDS};

/// Number of values in a version 1 vector.
pub const SONIC_VECTOR_V1_DIMS: usize = 13 + SONIC_MEL_BANDS;

/// Weight of the two tempo components.
pub const TEMPO_WEIGHT: f64 = 0.55;
/// Weight of the key and mode components.
pub const KEY_WEIGHT: f64 = 0.39;
/// Weight of the integrated loudness and loudness range components.
pub const LOUDNESS_WEIGHT: f64 = 0.22;
/// Weight of the spectral and rhythm components (indexes 7 to 12).
pub const SPECTRAL_WEIGHT: f64 = 0.20;
/// Weight of each timbre component.
pub const TIMBRE_WEIGHT: f64 = 0.14;

/// Log-mel band shape of pink noise, each band minus the mean of the bands, lowest band first.
pub const TIMBRE_REFERENCE: [f64; SONIC_MEL_BANDS] = [
    1.113, 0.823, 0.634, 0.490, 0.373, 0.269, 0.180, 0.085, -0.001, -0.078, -0.151, -0.221, -0.298,
    -0.370, -0.439, -0.504, -0.574, -0.634, -0.699,
];

/// Scale of a timbre component, `log10` power units (5 dB).
const TIMBRE_SCALE: f64 = 0.5;
/// Largest magnitude of a z-scored component before its weight.
const CLAMP: f64 = 3.0;

/// `(value - centre) / scale`, clamped to `[-CLAMP, CLAMP]`; a non-finite value reads as the centre.
fn z(value: f64, centre: f64, scale: f64) -> f64 {
    let v = (value - centre) / scale;
    if v.is_finite() {
        v.clamp(-CLAMP, CLAMP)
    } else {
        0.0
    }
}

/// `x` clamped to `[0, 1]`; a non-finite value reads as 0.
fn unit(x: f64) -> f64 {
    if x.is_finite() {
        x.clamp(0.0, 1.0)
    } else {
        0.0
    }
}

/// Packs `profile` into the version 1 similarity vector. Deterministic: pure `f64` arithmetic in
/// a fixed order through `libm`, rounded to `f32` once at the end.
pub fn sonic_vector_v1(profile: &SonicProfile) -> [f32; SONIC_VECTOR_V1_DIMS] {
    let mut v = [0.0f64; SONIC_VECTOR_V1_DIMS];

    if profile.tempo_bpm.is_finite() && profile.tempo_bpm > 0.0 {
        let octaves = libm::log2(profile.tempo_bpm);
        let angle = 2.0 * PI * (octaves - libm::floor(octaves));
        let r = TEMPO_WEIGHT * unit(profile.tempo_confidence);
        v[0] = r * libm::cos(angle);
        v[1] = r * libm::sin(angle);
    }

    let strength = unit(profile.key_strength);
    let major_tonic =
        (u32::from(profile.key_tonic % 12) + if profile.key_minor { 3 } else { 0 }) % 12;
    let fifths = (7 * major_tonic) % 12;
    let angle = 2.0 * PI * f64::from(fifths) / 12.0;
    v[2] = KEY_WEIGHT * strength * libm::cos(angle);
    v[3] = KEY_WEIGHT * strength * libm::sin(angle);
    v[4] = KEY_WEIGHT
        * if profile.key_minor {
            -strength
        } else {
            strength
        };

    v[5] = LOUDNESS_WEIGHT * z(profile.integrated_lufs, -14.0, 5.0);
    v[6] = LOUDNESS_WEIGHT * z(profile.loudness_range_lu, 7.0, 4.0);

    v[7] = SPECTRAL_WEIGHT * z(profile.log_centroid, 10.5, 0.75);
    v[8] = SPECTRAL_WEIGHT * z(profile.log_spread, 2.2, 0.4);
    v[9] = SPECTRAL_WEIGHT * z(profile.flux, 0.18, 0.08);
    v[10] = SPECTRAL_WEIGHT * z(profile.onset_rate_hz, 2.5, 1.5);
    v[11] = SPECTRAL_WEIGHT * z(profile.stereo_width, 0.15, 0.12);
    v[12] = SPECTRAL_WEIGHT * z(profile.pulse_clarity, 0.4, 0.25);

    let mean = profile.mel.iter().sum::<f64>() / SONIC_MEL_BANDS as f64;
    for (i, band) in profile.mel.iter().enumerate() {
        v[13 + i] = TIMBRE_WEIGHT * z(band - mean - TIMBRE_REFERENCE[i], 0.0, TIMBRE_SCALE);
    }

    let mut out = [0.0f32; SONIC_VECTOR_V1_DIMS];
    for (slot, value) in out.iter_mut().zip(v) {
        *slot = value as f32;
    }
    out
}
