// SPDX-License-Identifier: AGPL-3.0-only
//! The version 1 sonic similarity vector (OpenSpec add-sonic-profile): its encoding scenarios,
//! committed bits for a conformance profile and the derivation of its timbre reference. No
//! filesystem access, so the test runs unchanged under a WASI runtime.

use oscillux_core::dsp::{
    log_mel_bands, sonic_vector_v1, SonicProfile, SONIC_MEL_BANDS, SONIC_VECTOR_V1_DIMS,
    TIMBRE_REFERENCE,
};

/// A conformance profile: a 120 BPM track in A minor at -9 LUFS with a falling spectrum.
fn profile() -> SonicProfile {
    let mut mel = [0.0; SONIC_MEL_BANDS];
    for (i, band) in mel.iter_mut().enumerate() {
        *band = -3.0 - 0.2 * i as f64;
    }
    SonicProfile {
        tempo_bpm: 120.0,
        tempo_confidence: 0.75,
        key_tonic: 9,
        key_minor: true,
        key_strength: 0.625,
        integrated_lufs: -9.0,
        loudness_range_lu: 5.5,
        log_centroid: 10.25,
        log_spread: 2.5,
        flux: 0.125,
        onset_rate_hz: 3.0,
        stereo_width: 0.25,
        pulse_clarity: 0.5,
        mel,
    }
}

/// `f32::to_bits` of `sonic_vector_v1(&profile())`.
const EXPECTED: [u32; SONIC_VECTOR_V1_DIMS] = [
    0x3eb013c6, 0xbe6941e1, 0x3e79999a, 0x00000000, 0xbe79999a, 0x3e6147ae, 0xbda8f5c3, 0xbd888889,
    0x3e19999a, 0xbe0ccccd, 0x3d888889, 0x3e2aaaab, 0x3da3d70a, 0x3e44fa05, 0x3e5ec80c, 0x3e5ba0a5,
    0x3e4b923a, 0x3e33c600, 0x3e183f92, 0x3df0d845, 0x3db4a234, 0x3d6685db, 0x3cb2e9cd, 0xbc60c9da,
    0xbd4d4aa1, 0xbdad2dcb, 0xbdf69446, 0xbe20d994, 0xbe478e9f, 0xbe6cd4aa, 0xbe8a7c5b, 0xbe9dd6e0,
];

#[test]
fn the_conformance_profile_packs_to_the_committed_bits() {
    let bits: Vec<u32> = sonic_vector_v1(&profile())
        .iter()
        .map(|v| v.to_bits())
        .collect();
    assert_eq!(bits, EXPECTED, "{:#010x?}", bits);
}

#[test]
fn half_tempo_gives_the_same_tempo_components() {
    let fast = profile();
    let slow = SonicProfile {
        tempo_bpm: 60.0,
        ..fast
    };
    assert_eq!(sonic_vector_v1(&fast), sonic_vector_v1(&slow));
}

#[test]
fn relative_keys_share_an_angle_and_differ_in_mode() {
    let minor = profile(); // A minor
    let major = SonicProfile {
        key_tonic: 0,
        key_minor: false,
        ..minor
    }; // C major
    let (a, b) = (sonic_vector_v1(&minor), sonic_vector_v1(&major));
    assert_eq!(a[2..4], b[2..4]);
    assert_eq!(a[4], -b[4]);
    let mut rest = (a, b);
    rest.0[4] = 0.0;
    rest.1[4] = 0.0;
    assert_eq!(rest.0, rest.1);
}

#[test]
fn neighbouring_fifths_are_closer_than_a_tritone() {
    let c = SonicProfile {
        key_tonic: 0,
        key_minor: false,
        ..profile()
    };
    let g = SonicProfile { key_tonic: 7, ..c };
    let f_sharp = SonicProfile { key_tonic: 6, ..c };
    let dist = |x: &SonicProfile, y: &SonicProfile| {
        let (a, b) = (sonic_vector_v1(x), sonic_vector_v1(y));
        (a[2] - b[2]).powi(2) + (a[3] - b[3]).powi(2)
    };
    assert!(dist(&c, &g) < dist(&c, &f_sharp));
}

#[test]
fn silence_and_non_finite_features_stay_finite_and_bounded() {
    let silent = SonicProfile {
        tempo_bpm: 0.0,
        tempo_confidence: 0.0,
        key_tonic: 0,
        key_minor: false,
        key_strength: 0.0,
        integrated_lufs: -120.0,
        loudness_range_lu: 0.0,
        log_centroid: 0.0,
        log_spread: 0.0,
        flux: 0.0,
        onset_rate_hz: 0.0,
        stereo_width: 0.0,
        pulse_clarity: 0.0,
        mel: [-10.0; SONIC_MEL_BANDS],
    };
    let broken = SonicProfile {
        tempo_bpm: f64::NAN,
        integrated_lufs: f64::INFINITY,
        ..profile()
    };
    for v in [sonic_vector_v1(&silent), sonic_vector_v1(&broken)] {
        assert!(v.iter().all(|x| x.is_finite() && x.abs() <= 3.0));
        assert!(v.iter().any(|x| *x != 0.0));
    }
}

#[test]
fn a_pink_spectrum_has_zero_timbre() {
    let mut p = profile();
    for (band, r) in p.mel.iter_mut().zip(TIMBRE_REFERENCE) {
        *band = -5.0 + r;
    }
    let v = sonic_vector_v1(&p);
    // The rounded reference sums to -0.002, which leaves a residue of about 3e-5 per band.
    assert!(v[13..].iter().all(|x| x.abs() < 1e-4), "{:?}", &v[13..]);
}

/// 30 s of stereo pink noise at 22.05 kHz: xorshift white noise through Paul Kellet's pink filter.
fn pink_noise() -> Vec<f32> {
    let mut s: u32 = 0x1234_5678;
    let mut b = [0.0f64; 7];
    let mut out = Vec::with_capacity(2 * 30 * 22_050);
    for _ in 0..30 * 22_050 {
        s ^= s << 13;
        s ^= s >> 17;
        s ^= s << 5;
        let w = (f64::from(s) / f64::from(u32::MAX)) * 2.0 - 1.0;
        b[0] = 0.99886 * b[0] + w * 0.0555179;
        b[1] = 0.99332 * b[1] + w * 0.0750759;
        b[2] = 0.96900 * b[2] + w * 0.1538520;
        b[3] = 0.86650 * b[3] + w * 0.3104856;
        b[4] = 0.55000 * b[4] + w * 0.5329522;
        b[5] = -0.7616 * b[5] - w * 0.0168980;
        let p = (b.iter().sum::<f64>() + w * 0.5362) * 0.05;
        b[6] = w * 0.115926;
        out.push(p as f32);
        out.push(p as f32);
    }
    out
}

#[test]
fn the_timbre_reference_is_the_band_shape_of_pink_noise() {
    let bands = log_mel_bands(&pink_noise(), 22_050, 2, SONIC_MEL_BANDS).unwrap();
    let mean = bands.iter().sum::<f64>() / bands.len() as f64;
    for (i, (band, r)) in bands.iter().zip(TIMBRE_REFERENCE).enumerate() {
        assert!(
            (band - mean - r).abs() < 0.002,
            "band {i}: {} against {r}",
            band - mean
        );
    }
}
