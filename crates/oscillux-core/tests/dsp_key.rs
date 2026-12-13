// SPDX-License-Identifier: AGPL-3.0-only
//! Vectors for dsp::estimate_key on synthetic pitch-class mixtures.

use oscillux_core::dsp::estimate_key;

const RATE: u32 = 44_100;
const MAJOR: [f64; 12] = [
    6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88,
];
const MINOR: [f64; 12] = [
    6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17,
];

/// Mono audio of `seconds` with each pitch class sounding in octaves 3 and 4 at the weight of
/// `weights` rotated to `tonic`.
fn key_signal(weights: &[f64; 12], tonic: usize, seconds: usize) -> Vec<f32> {
    let n = seconds * RATE as usize;
    let mut partials = Vec::new();
    for class in 0..12 {
        let w = weights[(class + 12 - tonic) % 12];
        for octave in [3, 4] {
            // C3 = 130.81 Hz; MIDI 48 + class + 12 * (octave - 3).
            let midi = 48 + class + 12 * (octave - 3);
            let hz = 440.0 * 2f64.powf((midi as f64 - 69.0) / 12.0);
            partials.push((hz, w));
        }
    }
    (0..n)
        .map(|i| {
            let t = i as f64 / RATE as f64;
            let v: f64 = partials
                .iter()
                .map(|(hz, w)| w * (2.0 * std::f64::consts::PI * hz * t).sin())
                .sum();
            (v * 0.02) as f32
        })
        .collect()
}

#[test]
fn every_major_and_minor_key_is_recognised() {
    for tonic in 0..12 {
        let k = estimate_key(&key_signal(&MAJOR, tonic, 4), RATE, 1).expect("major");
        assert_eq!((k.tonic as usize, k.minor), (tonic, false), "{k:?}");
        assert!(k.strength > 0.8, "{k:?}");
        let k = estimate_key(&key_signal(&MINOR, tonic, 4), RATE, 1).expect("minor");
        assert_eq!((k.tonic as usize, k.minor), (tonic, true), "{k:?}");
    }
}

#[test]
fn channel_layout_does_not_change_the_key() {
    let mono = key_signal(&MAJOR, 7, 4);
    let stereo: Vec<f32> = mono.iter().flat_map(|&s| [s, s]).collect();
    assert_eq!(estimate_key(&mono, RATE, 1), estimate_key(&stereo, RATE, 2));
}

#[test]
fn degenerate_input_has_no_key() {
    assert_eq!(estimate_key(&[], RATE, 1), None);
    assert_eq!(estimate_key(&vec![0.0; 3 * RATE as usize], RATE, 1), None);
    assert_eq!(estimate_key(&key_signal(&MAJOR, 0, 4), RATE, 0), None);
    assert_eq!(estimate_key(&key_signal(&MAJOR, 0, 4), 8_000, 1), None);
    assert_eq!(
        estimate_key(&key_signal(&MAJOR, 0, 4)[..1000], RATE, 1),
        None
    );
    // Not a whole number of stereo frames.
    assert_eq!(
        estimate_key(&vec![0.1; 2 * RATE as usize + 1], RATE, 2),
        None
    );
}

#[test]
fn non_finite_samples_read_as_zero_and_result_is_deterministic() {
    let mut pcm = key_signal(&MINOR, 9, 4);
    pcm[10] = f32::NAN;
    pcm[11] = f32::INFINITY;
    let a = estimate_key(&pcm, RATE, 1);
    assert_eq!(a, estimate_key(&pcm, RATE, 1));
    let k = a.expect("key");
    assert_eq!((k.tonic, k.minor), (9, true));
}
