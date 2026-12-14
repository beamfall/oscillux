// SPDX-License-Identifier: AGPL-3.0-only
//! Oscillux core: audio analysis, flash limiting, uniform packing and transition math.
#![cfg_attr(not(test), no_std)]
#![warn(missing_docs)]

extern crate alloc;

pub mod beatgrid;
pub mod dsp;
pub mod limiter;

/// Crate version, for hosts that log which core they loaded.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

pub mod curves;
pub mod governor;
pub mod loudness;
pub mod lyrics_stage;
pub mod mapping;
pub mod overlay;
pub mod packing;
pub mod palette;
pub mod palette_extract;
pub mod photo_ambient;
pub mod pitch_tempo;
pub mod reaction;
pub mod sweet_fade;
pub mod transition;
pub mod waveform;
pub mod window_governor;

// CD+G lyric graphics decoder (OSC-CDG).
pub mod cdg;
pub mod subtitles;
pub mod thumbhash;
