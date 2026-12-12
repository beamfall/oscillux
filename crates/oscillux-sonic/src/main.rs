// SPDX-License-Identifier: AGPL-3.0-only
//! `oscillux-sonic`: reads decoded PCM on stdin and writes its offline sonic profile to stdout.
//!
//! ```text
//! oscillux-sonic profile-v1|vector-v1 --rate HZ --channels N
//! ```
//!
//! Stdin is interleaved little-endian `f32` samples of one whole file (or excerpt). Stdout is one
//! record of the named format ([`oscillux_sonic`] documents both layouts). Exit status 0 on success, 1 when
//! the input cannot be read or analysed, 2 on a usage error. Built for `wasm32-wasip1` so a server
//! can run it in a WebAssembly runtime with no file or network access.

use std::io::{self, Read, Write};
use std::process::ExitCode;

use oscillux_sonic::{decode_f32le, profile_v1, vector_v1};

/// The record formats this command writes.
#[derive(Clone, Copy)]
enum Format {
    ProfileV1,
    VectorV1,
}

fn parse(args: &[String]) -> Result<(Format, u32, usize), String> {
    const USE: &str = "use profile-v1 or vector-v1";
    let (format, flags) = args
        .split_first()
        .ok_or_else(|| format!("missing format; {USE}"))?;
    let format = match format.as_str() {
        "profile-v1" => Format::ProfileV1,
        "vector-v1" => Format::VectorV1,
        _ => return Err(format!("unknown format {format}; {USE}")),
    };
    let (mut rate, mut channels) = (None, None);
    let mut it = flags.iter();
    while let Some(flag) = it.next() {
        let value = it.next().ok_or_else(|| format!("{flag} needs a value"))?;
        let bad = || format!("bad value for {flag}: {value}");
        match flag.as_str() {
            "--rate" => rate = Some(value.parse().map_err(|_| bad())?),
            "--channels" => channels = Some(value.parse().map_err(|_| bad())?),
            _ => return Err(format!("unknown argument {flag}")),
        }
    }
    match (rate, channels) {
        (Some(rate), Some(channels)) => Ok((format, rate, channels)),
        _ => Err("--rate and --channels are required".into()),
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (format, rate, channels) = match parse(&args) {
        Ok(options) => options,
        Err(message) => {
            eprintln!("oscillux-sonic: {message}");
            return ExitCode::from(2);
        }
    };
    let mut bytes = Vec::new();
    if let Err(error) = io::stdin().lock().read_to_end(&mut bytes) {
        eprintln!("oscillux-sonic: reading stdin: {error}");
        return ExitCode::from(1);
    }
    let Some(pcm) = decode_f32le(&bytes) else {
        eprintln!("oscillux-sonic: stdin is not a whole number of f32 samples");
        return ExitCode::from(1);
    };
    drop(bytes);
    let record = match format {
        Format::ProfileV1 => profile_v1(&pcm, rate, channels).map(|r| r.to_vec()),
        Format::VectorV1 => vector_v1(&pcm, rate, channels).map(|r| r.to_vec()),
    };
    let Some(record) = record else {
        eprintln!("oscillux-sonic: input not analysable (needs 1+ channels, whole frames, 16 kHz+, over 0.5 s)");
        return ExitCode::from(1);
    };
    let mut out = io::stdout().lock();
    if let Err(error) = out.write_all(&record).and_then(|()| out.flush()) {
        eprintln!("oscillux-sonic: writing stdout: {error}");
        return ExitCode::from(1);
    }
    ExitCode::SUCCESS
}
