// SPDX-License-Identifier: AGPL-3.0-only
//! Offline sonic profile (OpenSpec add-sonic-profile): every whole-file feature of one decoded
//! file, assembled from the individual estimators.

use super::integrated::{integrated_loudness, loudness_range};
use super::key::estimate_key;
use super::mel::log_mel_bands;
use super::spectral::{self, stereo_width};
use super::tempo::estimate_tempo;

/// Number of log-mel band means in a [`SonicProfile`].
pub const SONIC_MEL_BANDS: usize = 19;
/// Value a log-mel band reads when the file is silent: `log10` of the analysis floor.
const MEL_FLOOR: f64 = -10.0;

/// Whole-file features of one decoded file. A feature that cannot be measured reads its neutral
/// value: 0 for rates, strengths and confidences, [`super::LUFS_FLOOR`] for integrated loudness and
/// `-10` for a log-mel band of a silent file.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SonicProfile {
    /// Tempo, BPM within 60..=180 as [`super::estimate_tempo`] reports it; 0 when the input is
    /// shorter than 6 s or its onset envelope is flat.
    pub tempo_bpm: f64,
    /// Tempo confidence in `[0, 1]`; 0 with the tempo.
    pub tempo_confidence: f64,
    /// Tonic pitch class, 0 = C ... 11 = B; 0 when there is no key estimate.
    pub key_tonic: u8,
    /// `true` for a minor key.
    pub key_minor: bool,
    /// Key correlation in `[0, 1]`; 0 when there is no key estimate.
    pub key_strength: f64,
    /// Integrated loudness, LUFS.
    pub integrated_lufs: f64,
    /// Loudness range, LU.
    pub loudness_range_lu: f64,
    /// Log spectral centroid, octaves ([`super::SpectralSummary::log_centroid`]).
    pub log_centroid: f64,
    /// Log spectral spread, octaves ([`super::SpectralSummary::log_spread`]).
    pub log_spread: f64,
    /// Mean spectral flux in `[0, 1]`.
    pub flux: f64,
    /// Onsets per second.
    pub onset_rate_hz: f64,
    /// Stereo width in `[0, 1]`.
    pub stereo_width: f64,
    /// Pulse clarity in `[0, 1]` ([`super::Tempo::clarity`]); 0 with the tempo.
    pub pulse_clarity: f64,
    /// Mean log10 band power of [`SONIC_MEL_BANDS`] mel bands, lowest first.
    pub mel: [f64; SONIC_MEL_BANDS],
}

/// Analyse interleaved `pcm` as one whole file.
///
/// Returns `None` for 0 channels, a length that does not divide into whole sample frames, a
/// rate below 16 kHz and input shorter than 0.5 s. Digital silence returns a profile with zero
/// tempo and key confidence, not `None`. Deterministic: pure `f64` arithmetic in a fixed order
/// through `libm`, so every target returns the same bits.
pub fn sonic_profile(pcm: &[f32], sample_rate_hz: u32, channels: usize) -> Option<SonicProfile> {
    if channels == 0 || pcm.len() % channels != 0 || sample_rate_hz < 16_000 {
        return None;
    }
    if (pcm.len() / channels) as f64 <= 0.5 * f64::from(sample_rate_hz) {
        return None;
    }
    let mut profile = SonicProfile {
        tempo_bpm: 0.0,
        tempo_confidence: 0.0,
        key_tonic: 0,
        key_minor: false,
        key_strength: 0.0,
        integrated_lufs: integrated_loudness(pcm, sample_rate_hz, channels),
        loudness_range_lu: loudness_range(pcm, sample_rate_hz, channels),
        log_centroid: 0.0,
        log_spread: 0.0,
        flux: 0.0,
        onset_rate_hz: 0.0,
        stereo_width: stereo_width(pcm, channels),
        pulse_clarity: 0.0,
        mel: [MEL_FLOOR; SONIC_MEL_BANDS],
    };
    if let Some(analysis) = spectral::analyze(pcm, sample_rate_hz, channels) {
        let s = analysis.summary;
        profile.log_centroid = s.log_centroid;
        profile.log_spread = s.log_spread;
        profile.flux = s.flux;
        profile.onset_rate_hz = s.onset_rate_hz;
        if let Some(tempo) = estimate_tempo(&analysis.onset, analysis.onset_rate) {
            profile.tempo_bpm = tempo.bpm;
            profile.tempo_confidence = tempo.confidence;
            profile.pulse_clarity = tempo.clarity;
        }
    }
    if let Some(key) = estimate_key(pcm, sample_rate_hz, channels) {
        profile.key_tonic = key.tonic;
        profile.key_minor = key.minor;
        profile.key_strength = key.strength;
    }
    if let Some(bands) = log_mel_bands(pcm, sample_rate_hz, channels, SONIC_MEL_BANDS) {
        profile.mel.copy_from_slice(&bands);
    }
    Some(profile)
}
