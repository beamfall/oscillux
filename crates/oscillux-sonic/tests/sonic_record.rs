// SPDX-License-Identifier: AGPL-3.0-only
//! The `profile-v1` record of a fixture excerpt, as committed bits. tools/test-wasi.py and
//! tools/platform-gate.py run this on wasm32-wasip1 (the shipped `oscillux-sonic.wasm` code
//! generation), the Apple simulators and the Android emulator, so the same input gives the same
//! bytes on every target.

use oscillux_core::dsp::{sonic_profile, sonic_vector_v1};
use oscillux_sonic::{
    decode_f32le, profile_v1, profile_v1_values, vector_v1, PROFILE_V1_BYTES, PROFILE_V1_FIELDS,
    VECTOR_V1_BYTES, VECTOR_V1_DIMS,
};

/// The sample rate the Beamfall server decodes excerpts at.
const RATE: u32 = 22_050;

/// `seconds` of stereo audio built only from exact integer and power-of-two arithmetic, so the
/// fixture itself is bit-identical on every target: a 120 BPM square-wave kick, a triangle pad
/// near 220 Hz and quiet xorshift noise, wider on the right channel.
fn fixture(seconds: usize) -> Vec<f32> {
    let n = seconds * RATE as usize;
    let beat = RATE as usize / 2;
    let mut state: u32 = 0x9E37_79B9;
    let mut out = Vec::with_capacity(2 * n);
    for i in 0..n {
        let since = i % beat;
        let kick = if since < 1_764 {
            // 100 Hz square burst, 80 ms, halving every 441 samples.
            let sign = if (since / 110) % 2 == 0 { 1.0 } else { -1.0 };
            sign * 0.5 / (1u32 << (since / 441)) as f32
        } else {
            0.0
        };
        let phase = (i % 100) as f32; // 220.5 Hz triangle
        let pad = (if phase < 50.0 { phase } else { 100.0 - phase } - 25.0) / 256.0;
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        let noise = ((state >> 16) as f32 - 32_768.0) / 1_048_576.0;
        out.push(kick + pad + noise);
        out.push(kick + pad - noise / 2.0);
    }
    out
}

/// `f64::to_bits` of the committed record, in record order.
const EXPECTED: [u64; PROFILE_V1_FIELDS] = [
    0x404e0bdc47711dc4,
    0x3feba39175fc6e53,
    0x4022000000000000,
    0x0000000000000000,
    0x3fe706e47f4595e0,
    0xc03019ae05c3bb2f,
    0x3f80187fbb969000,
    0x4023e3fcf91e8b90,
    0x4002af584c3f9fbb,
    0x3fc4bd1aeb26c408,
    0x3ffe000000000000,
    0x3f866b173b77f0e7,
    0x3feb893288770aff,
    0xc009868ffebb3149,
    0xc00a3d7c569aa46d,
    0xc01962abee190d25,
    0xc0141db3e7c1cad3,
    0xc015138ea0b9c876,
    0xc0178f5c5171d878,
    0xc01832ec5899206c,
    0xc0190049142326ac,
    0xc01a19ae318e313d,
    0xc01a5dfd0a819722,
    0xc01ab85f6d465019,
    0xc01afd749ed4ec88,
    0xc01b22b8fd4b9f0f,
    0xc01b5a2798004e18,
    0xc01b7a26c4352813,
    0xc01b8c45421d882a,
    0xc01ba8418a740e9d,
    0xc01bb49bc4511b5e,
    0xc01bbe4acbcea3d6,
];

#[test]
fn the_record_matches_the_committed_bits() {
    let record = profile_v1(&fixture(8), RATE, 2).unwrap();
    let bits: Vec<u64> = record
        .chunks_exact(8)
        .map(|b| u64::from_le_bytes(b.try_into().unwrap()))
        .collect();
    assert_eq!(
        bits,
        EXPECTED,
        "values: {:?}",
        bits.iter().map(|b| f64::from_bits(*b)).collect::<Vec<_>>()
    );
}

/// `f32::to_bits` of the committed `vector-v1` record of the same fixture.
const EXPECTED_VECTOR: [u32; VECTOR_V1_DIMS] = [
    0x3ecca225, 0xbe837674, 0x239e7f3e, 0x3e8fb021, 0x3e8fb021, 0xbdbd4366, 0xbec4e610, 0xbe177915,
    0x3d8adf59, 0xbd381aca, 0xbdaaaaab, 0xbe6d516d, 0x3ebc9eb0, 0x3ed70a3d, 0x3ed70a3d, 0xbe7ad76c,
    0x3e282850, 0x3e04dd4f, 0xbc75773b, 0xbd0e7bf7, 0xbd83c4a7, 0xbdf00895, 0xbdea2191, 0xbdf2e29e,
    0xbdf16e48, 0xbdda253d, 0xbdcfe654, 0xbdba4024, 0xbd9f1fa8, 0xbd86a79c, 0xbd5654d6, 0xbd16a144,
];

#[test]
fn the_vector_record_matches_the_committed_bits() {
    let record = vector_v1(&fixture(8), RATE, 2).unwrap();
    assert_eq!(record.len(), VECTOR_V1_BYTES);
    let bits: Vec<u32> = record
        .chunks_exact(4)
        .map(|b| u32::from_le_bytes(b.try_into().unwrap()))
        .collect();
    assert_eq!(bits, EXPECTED_VECTOR, "{:#010x?}", bits);
}

#[test]
fn the_vector_record_is_the_packed_profile() {
    let pcm = fixture(8);
    let packed = sonic_vector_v1(&sonic_profile(&pcm, RATE, 2).unwrap());
    let record = vector_v1(&pcm, RATE, 2).unwrap();
    for (slot, value) in record.chunks_exact(4).zip(packed) {
        assert_eq!(slot, value.to_le_bytes());
    }
    assert!(vector_v1(&pcm, RATE, 0).is_none());
}

#[test]
fn the_record_is_the_profile_in_layout_order() {
    let pcm = fixture(8);
    let profile = sonic_profile(&pcm, RATE, 2).unwrap();
    let record = profile_v1(&pcm, RATE, 2).unwrap();
    assert_eq!(record.len(), PROFILE_V1_BYTES);
    let values = profile_v1_values(&profile);
    assert_eq!(values[0], profile.tempo_bpm);
    assert_eq!(values[2], f64::from(profile.key_tonic));
    assert_eq!(values[3], if profile.key_minor { 1.0 } else { 0.0 });
    assert_eq!(values[5], profile.integrated_lufs);
    assert_eq!(values[12], profile.pulse_clarity);
    assert_eq!(&values[13..], &profile.mel[..]);
    for (slot, value) in record.chunks_exact(8).zip(values) {
        assert_eq!(slot, value.to_le_bytes());
    }
}

#[test]
fn stdin_bytes_decode_as_little_endian_f32() {
    let pcm = fixture(1);
    let bytes: Vec<u8> = pcm.iter().flat_map(|s| s.to_le_bytes()).collect();
    assert_eq!(decode_f32le(&bytes).unwrap(), pcm);
    assert!(decode_f32le(&bytes[..bytes.len() - 1]).is_none());
}

#[test]
fn unanalysable_input_gives_no_record() {
    let pcm = fixture(1);
    assert!(profile_v1(&pcm, RATE, 0).is_none());
    assert!(profile_v1(&pcm[..pcm.len() - 1], RATE, 2).is_none());
    assert!(profile_v1(&pcm, 8_000, 2).is_none());
    assert!(profile_v1(&pcm[..2 * 10_000], RATE, 2).is_none());
}
