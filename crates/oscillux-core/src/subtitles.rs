// SPDX-License-Identifier: AGPL-3.0-only
//! Unified subtitle and synced-lyrics parser (SRT, WebVTT, ASS/SSA, LRC/ELRC).
//!
//! Parses subtitle cues and word/syllable karaoke timings into a single canonical representation,
//! preserves UTF-8 bidirectional/RTL control characters and logical character order, strips
//! styling and alignment markup, and sorts cues and words monotonically by timestamp.
//!
//! Playback queries ([`SubtitleTrack::cue_at`], [`SubtitleTrack::active_cues`],
//! [`SubtitleWord::progress_at`]) do not allocate, lock, or perform I/O.

use alloc::string::{String, ToString};
use alloc::vec::Vec;

/// Default duration in milliseconds assigned to the final LRC cue when no trailing ELRC word
/// timestamp or closing empty-timestamp line is present.
pub const DEFAULT_LRC_TAIL_MS: u64 = 5_000;

/// Maximum absolute LRC `[offset:]` shift accepted (1 hour, matching Beat/Beamfall lyric rules).
const MAX_OFFSET_MS: i64 = 3_600_000;

/// Maximum number of leading `[mm:ss.xx]` timestamps honored on a single LRC line.
const MAX_TIMESTAMPS_PER_LINE: usize = 64;

/// Maximum byte length inspected inside an ELRC `<...>` or LRC `[...]` timestamp.
const MAX_LRC_STAMP_INNER_LEN: usize = 32;

/// Supported subtitle and synced-lyric formats.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SubtitleFormat {
    /// SubRip text subtitles (`.srt`).
    Srt,
    /// Web Video Text Tracks (`.vtt`).
    WebVtt,
    /// Advanced SubStation Alpha / SubStation Alpha (`.ass`, `.ssa`).
    Ass,
    /// LyRiCs and Enhanced LRC (`.lrc`, `.elrc`).
    Lrc,
}

/// Dominant writing direction inferred from strong Unicode directional characters.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextDirection {
    /// Left-to-right (Latin, Cyrillic, Greek, CJK, etc.).
    Ltr,
    /// Right-to-left (Arabic, Hebrew, Syriac, Thaana, N'Ko, etc.).
    Rtl,
    /// No strong directional characters found (punctuation, digits, whitespace).
    Neutral,
}

/// Karaoke highlight mode for a timed word or syllable.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KaraokeKind {
    /// Progressive sweep fill across the word's duration (`\kf`, `\K`, ELRC `<mm:ss.xx>`, WebVTT
    /// inline timestamps).
    Sweep,
    /// Instant step highlight at `start_ms` (`\k`).
    Step,
    /// Outline/border highlight prior to fill (`\ko`).
    Outline,
}

/// A single timed word or syllable inside a [`SubtitleCue`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SubtitleWord {
    /// Start timestamp in milliseconds.
    pub start_ms: u64,
    /// End timestamp in milliseconds (`>= start_ms`).
    pub end_ms: u64,
    /// Logical UTF-8 text of the word/syllable, preserving bidi marks and attached spacing.
    pub text: String,
    /// Karaoke sweep/highlight mode.
    pub kind: KaraokeKind,
}

impl SubtitleWord {
    /// Normalized karaoke progress in `[0.0, 1.0]` at `time_ms`.
    #[must_use]
    pub fn progress_at(&self, time_ms: u64) -> f64 {
        if time_ms < self.start_ms {
            return 0.0;
        }
        match self.kind {
            KaraokeKind::Step => 1.0,
            KaraokeKind::Sweep | KaraokeKind::Outline => {
                if time_ms >= self.end_ms || self.end_ms <= self.start_ms {
                    1.0
                } else {
                    (time_ms - self.start_ms) as f64 / (self.end_ms - self.start_ms) as f64
                }
            }
        }
    }
}

/// A single timed subtitle or lyric cue.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SubtitleCue {
    /// Start timestamp in milliseconds.
    pub start_ms: u64,
    /// End timestamp in milliseconds (`>= start_ms`).
    pub end_ms: u64,
    /// Normalized cue text with styling/alignment markup removed and bidi controls preserved.
    pub text: String,
    /// Optional word- or syllable-level karaoke timings sorted monotonically by `(start_ms, end_ms)`.
    pub words: Vec<SubtitleWord>,
    /// Optional speaker or voice label (for example WebVTT `<v Name>` or ASS `Name` field).
    pub speaker: Option<String>,
}

impl SubtitleCue {
    /// Cue duration in milliseconds.
    #[must_use]
    pub const fn duration_ms(&self) -> u64 {
        self.end_ms.saturating_sub(self.start_ms)
    }

    /// Returns `true` when `time_ms` falls in `[start_ms, end_ms)`.
    #[must_use]
    pub const fn is_active_at(&self, time_ms: u64) -> bool {
        time_ms >= self.start_ms && time_ms < self.end_ms
    }

    /// Dominant writing direction of [`Self::text`].
    #[must_use]
    pub fn direction(&self) -> TextDirection {
        detect_text_direction(&self.text)
    }
}

/// Track-level metadata extracted from headers such as LRC tags or ASS `[Script Info]`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SubtitleMetadata {
    /// Track or script title (`[ti:]` or `Title:`).
    pub title: Option<String>,
    /// Artist name (`[ar:]`).
    pub artist: Option<String>,
    /// Album name (`[al:]`).
    pub album: Option<String>,
    /// Lyricist / author / creator (`[au:]` or `[by:]`).
    pub author: Option<String>,
    /// Language tag (`[la:]` or WebVTT `Language:`).
    pub language: Option<String>,
    /// LRC `[offset:]` in milliseconds (positive shifts timestamps earlier).
    pub offset_ms: i64,
}

/// Canonical parsed subtitle or synced-lyric track.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SubtitleTrack {
    /// Detected or requested source format.
    pub format: SubtitleFormat,
    /// Parsed header metadata.
    pub metadata: SubtitleMetadata,
    /// Cues sorted monotonically by `(start_ms, end_ms)`.
    pub cues: Vec<SubtitleCue>,
}

/// An immutable playback view. The prefix maxima identify the first cue
/// that can still be active, even when a short cue ends inside a long one.
pub struct SubtitleIndex<'a> {
    cues: &'a [SubtitleCue],
    latest_ends: Vec<u64>,
}

impl<'a> SubtitleIndex<'a> {
    /// First active cue in track order, in logarithmic time.
    pub fn cue_at(&self, time_ms: u64) -> Option<&'a SubtitleCue> {
        let first = self.latest_ends.partition_point(|&end| end <= time_ms);
        self.cues.get(first).filter(|cue| cue.start_ms <= time_ms)
    }

    /// Visit active cues in track order, skipping expired prefixes.
    pub fn active_cues(&self, time_ms: u64) -> impl Iterator<Item = &'a SubtitleCue> {
        let upper = self.cues.partition_point(|cue| cue.start_ms <= time_ms);
        let first = self.latest_ends[..upper].partition_point(|&end| end <= time_ms);
        self.cues[first..upper]
            .iter()
            .filter(move |cue| time_ms < cue.end_ms)
    }
}

impl SubtitleTrack {
    /// Allocate a playback index once before repeated queries. Rebuild after editing.
    pub fn index(&self) -> SubtitleIndex<'_> {
        let mut latest = 0;
        let latest_ends = self
            .cues
            .iter()
            .map(|cue| {
                latest = latest.max(cue.end_ms);
                latest
            })
            .collect();
        SubtitleIndex {
            cues: &self.cues,
            latest_ends,
        }
    }

    /// Returns the first active cue at `time_ms` (`start_ms <= time_ms < end_ms`), if any.
    #[must_use]
    pub fn cue_at(&self, time_ms: u64) -> Option<&SubtitleCue> {
        self.active_cues(time_ms).next()
    }

    /// Iterates over all active cues at `time_ms` (`start_ms <= time_ms < end_ms`) in track order.
    ///
    /// Uses binary search to skip cues starting after `time_ms`, and performs no allocation.
    pub fn active_cues(&self, time_ms: u64) -> impl Iterator<Item = &SubtitleCue> {
        let upper = self.cues.partition_point(|cue| cue.start_ms <= time_ms);
        self.cues[..upper]
            .iter()
            .filter(move |cue| time_ms < cue.end_ms)
    }
}

/// Detects the most likely [`SubtitleFormat`] of `input`, or `None` if unrecognized.
#[must_use]
pub fn detect_format(input: &str) -> Option<SubtitleFormat> {
    let text = normalize_input(input);
    let trimmed = trim_ascii_ws(&text);
    if trimmed.is_empty() {
        return None;
    }

    if is_webvtt_header(trimmed) {
        return Some(SubtitleFormat::WebVtt);
    }

    for line in trimmed.lines() {
        let l = trim_ascii_ws(line);
        if l.is_empty() {
            continue;
        }
        if eq_ascii_ci(l, "[Script Info]")
            || eq_ascii_ci(l, "[Events]")
            || eq_ascii_ci(l, "[V4+ Styles]")
            || eq_ascii_ci(l, "[V4 Styles]")
            || starts_with_ascii_ci(l, "Dialogue:")
        {
            return Some(SubtitleFormat::Ass);
        }
    }

    for line in trimmed.lines() {
        let l = trim_ascii_ws(line);
        if parse_cue_timing_line(l).is_some() {
            return Some(SubtitleFormat::Srt);
        }
    }

    for line in trimmed.lines() {
        let l = trim_ascii_ws(line);
        if parse_lrc_bracket_stamp(l).is_some() || parse_lrc_tag(l).is_some() {
            return Some(SubtitleFormat::Lrc);
        }
    }

    None
}

/// Auto-detects the format of `input` and parses it into a monotonically sorted [`SubtitleTrack`].
#[must_use]
pub fn parse_subtitles(input: &str) -> SubtitleTrack {
    let format = detect_format(input).unwrap_or(SubtitleFormat::Srt);
    parse_subtitles_with_format(input, format)
}

/// Parses `input` using the specified [`SubtitleFormat`] into a monotonically sorted
/// [`SubtitleTrack`].
#[must_use]
pub fn parse_subtitles_with_format(input: &str, format: SubtitleFormat) -> SubtitleTrack {
    let normalized = normalize_input(input);
    let mut track = match format {
        SubtitleFormat::Srt => parse_srt(&normalized),
        SubtitleFormat::WebVtt => parse_webvtt(&normalized),
        SubtitleFormat::Ass => parse_ass(&normalized),
        SubtitleFormat::Lrc => parse_lrc(&normalized),
    };
    normalize_and_sort_track(&mut track);
    track
}

/// Determines the dominant writing direction of `text` from Unicode strong directional characters
/// and explicit bidi isolates/embeddings without modifying the text.
#[must_use]
pub fn detect_text_direction(text: &str) -> TextDirection {
    for ch in text.chars() {
        if matches!(
            ch,
            '\u{200F}' | '\u{061C}' | '\u{202B}' | '\u{202E}' | '\u{2067}'
        ) || is_strong_rtl_char(ch)
        {
            return TextDirection::Rtl;
        }
        if matches!(ch, '\u{200E}' | '\u{202A}' | '\u{202D}' | '\u{2066}') || is_strong_ltr_char(ch)
        {
            return TextDirection::Ltr;
        }
    }
    TextDirection::Neutral
}

fn normalize_input(input: &str) -> String {
    let stripped = input.strip_prefix('\u{FEFF}').unwrap_or(input);
    let mut out = String::with_capacity(stripped.len());
    let mut chars = stripped.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\r' {
            if chars.peek() == Some(&'\n') {
                chars.next();
            }
            out.push('\n');
        } else {
            out.push(ch);
        }
    }
    out
}

fn normalize_and_sort_track(track: &mut SubtitleTrack) {
    for cue in &mut track.cues {
        if cue.end_ms < cue.start_ms {
            cue.end_ms = cue.start_ms;
        }
        for word in &mut cue.words {
            if word.end_ms < word.start_ms {
                word.end_ms = word.start_ms;
            }
        }
        cue.words
            .sort_by(|a, b| a.start_ms.cmp(&b.start_ms).then(a.end_ms.cmp(&b.end_ms)));
    }
    track
        .cues
        .sort_by(|a, b| a.start_ms.cmp(&b.start_ms).then(a.end_ms.cmp(&b.end_ms)));
}

/// Trims only ASCII spaces, tabs, and newlines, preserving all Unicode bidi controls and
/// zero-width joiners/non-joiners.
fn trim_ascii_ws(s: &str) -> &str {
    s.trim_matches(|c| matches!(c, ' ' | '\t' | '\n' | '\r'))
}

fn trim_ascii_horiz(s: &str) -> &str {
    s.trim_matches(|c| matches!(c, ' ' | '\t'))
}

fn eq_ascii_ci(a: &str, b: &str) -> bool {
    a.eq_ignore_ascii_case(b)
}

fn starts_with_ascii_ci(haystack: &str, prefix: &str) -> bool {
    haystack
        .get(..prefix.len())
        .is_some_and(|head| head.eq_ignore_ascii_case(prefix))
}

fn is_webvtt_header(trimmed: &str) -> bool {
    if let Some(rest) = trimmed.strip_prefix("WEBVTT") {
        rest.is_empty() || rest.starts_with(' ') || rest.starts_with('\t') || rest.starts_with('\n')
    } else {
        false
    }
}

// ================================================================================================
// SRT Parser
// ================================================================================================

fn parse_srt(text: &str) -> SubtitleTrack {
    let mut cues = Vec::new();
    for block in split_blank_line_blocks(text) {
        let lines: Vec<&str> = block.lines().collect();
        let Some((timing_idx, start_ms, end_ms)) = find_block_timing_line(&lines, true) else {
            continue;
        };
        let mut payload = String::new();
        for raw_line in &lines[timing_idx + 1..] {
            let line = trim_ascii_ws(raw_line);
            if line.is_empty() {
                continue;
            }
            let cleaned = clean_srt_line(line);
            let cleaned_trimmed = trim_ascii_ws(&cleaned);
            if cleaned_trimmed.is_empty() {
                continue;
            }
            if !payload.is_empty() {
                payload.push('\n');
            }
            payload.push_str(cleaned_trimmed);
        }
        if payload.is_empty() {
            continue;
        }
        cues.push(SubtitleCue {
            start_ms,
            end_ms: end_ms.max(start_ms),
            text: payload,
            words: Vec::new(),
            speaker: None,
        });
    }

    SubtitleTrack {
        format: SubtitleFormat::Srt,
        metadata: SubtitleMetadata::default(),
        cues,
    }
}

fn clean_srt_line(line: &str) -> String {
    let without_ass = strip_ass_override_blocks(line);
    let without_html = strip_angle_tags(&without_ass);
    decode_html_entities(&without_html)
}

fn strip_ass_override_blocks(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(open) = rest.find("{\\") {
        out.push_str(&rest[..open]);
        if let Some(close_rel) = rest[open..].find('}') {
            rest = &rest[open + close_rel + 1..];
        } else {
            // Unclosed override block: emit remainder verbatim.
            out.push_str(&rest[open..]);
            rest = "";
            break;
        }
    }
    out.push_str(rest);
    out
}

fn is_angle_markup_tag(inner: &str) -> bool {
    let trimmed = inner.trim_start_matches([' ', '\t']);
    let Some(first) = trimmed.as_bytes().first().copied() else {
        return false;
    };
    if first == b'/' {
        return trimmed
            .as_bytes()
            .get(1)
            .is_some_and(u8::is_ascii_alphabetic);
    }
    first.is_ascii_alphabetic() || first == b'!'
}

fn strip_angle_tags(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(open) = rest.find('<') {
        out.push_str(&rest[..open]);
        if let Some(close_rel) = rest[open..].find('>') {
            let inner = &rest[open + 1..open + close_rel];
            if is_angle_markup_tag(inner) {
                rest = &rest[open + close_rel + 1..];
                continue;
            }
        }
        out.push('<');
        rest = &rest[open + 1..];
    }
    out.push_str(rest);
    out
}

// ================================================================================================
// WebVTT Parser
// ================================================================================================

fn parse_webvtt(text: &str) -> SubtitleTrack {
    let mut metadata = SubtitleMetadata::default();
    let mut cues = Vec::new();
    let mut blocks = split_blank_line_blocks(text).into_iter();

    if let Some(header) = blocks.next() {
        let header_trimmed = trim_ascii_ws(header);
        if is_webvtt_header(header_trimmed) {
            for line in header_trimmed.lines().skip(1) {
                let l = trim_ascii_ws(line);
                if let Some((key, val)) = l.split_once(':') {
                    let key = trim_ascii_ws(key);
                    let val = trim_ascii_ws(val);
                    if !val.is_empty() && eq_ascii_ci(key, "Language") {
                        metadata.language = Some(val.to_string());
                    }
                }
            }
        } else {
            parse_webvtt_block(header, &mut cues);
        }
    }

    for block in blocks {
        let trimmed = trim_ascii_ws(block);
        if trimmed.is_empty() {
            continue;
        }
        if is_webvtt_skip_block(trimmed) {
            continue;
        }
        parse_webvtt_block(trimmed, &mut cues);
    }

    SubtitleTrack {
        format: SubtitleFormat::WebVtt,
        metadata,
        cues,
    }
}

fn is_webvtt_skip_block(block: &str) -> bool {
    let first_line = block.lines().next().map(trim_ascii_ws).unwrap_or("");
    for kw in ["NOTE", "STYLE", "REGION"] {
        if let Some(rest) = first_line.strip_prefix(kw) {
            if rest.is_empty() || rest.starts_with(' ') || rest.starts_with('\t') {
                return true;
            }
        }
    }
    false
}

fn parse_webvtt_block(block: &str, cues: &mut Vec<SubtitleCue>) {
    let lines: Vec<&str> = block.lines().collect();
    let Some((timing_idx, start_ms, end_ms)) = find_block_timing_line(&lines, false) else {
        return;
    };
    let end_ms = end_ms.max(start_ms);

    let mut payload_raw = String::new();
    for raw_line in &lines[timing_idx + 1..] {
        let line = trim_ascii_ws(raw_line);
        if line.is_empty() {
            continue;
        }
        if !payload_raw.is_empty() {
            payload_raw.push('\n');
        }
        payload_raw.push_str(line);
    }
    if payload_raw.is_empty() {
        return;
    }

    let (text, words, speaker) = parse_webvtt_payload(&payload_raw, start_ms, end_ms);
    let text_trimmed = trim_ascii_ws(&text);
    if text_trimmed.is_empty() {
        return;
    }

    cues.push(SubtitleCue {
        start_ms,
        end_ms,
        text: text_trimmed.to_string(),
        words,
        speaker,
    });
}

fn parse_webvtt_payload(
    raw: &str,
    cue_start_ms: u64,
    cue_end_ms: u64,
) -> (String, Vec<SubtitleWord>, Option<String>) {
    let mut speaker: Option<String> = None;
    let mut full_text = String::new();
    let mut words: Vec<SubtitleWord> = Vec::new();
    let mut current_word_start: Option<u64> = None;
    let mut current_word_buf = String::new();
    let mut saw_timestamp = false;
    let mut ruby_skip_depth: usize = 0;

    let mut rest = raw;
    while let Some(open) = rest.find('<') {
        if ruby_skip_depth == 0 {
            let plain = decode_html_entities(&rest[..open]);
            full_text.push_str(&plain);
            if saw_timestamp || !plain.is_empty() {
                current_word_buf.push_str(&plain);
            }
        }

        if let Some(close_rel) = rest[open..].find('>') {
            let tag = &rest[open + 1..open + close_rel];
            let tag_trimmed = trim_ascii_ws(tag);
            if let Some(ts_ms) = parse_clock_timestamp(tag_trimmed) {
                if ruby_skip_depth == 0 {
                    let ts = ts_ms.clamp(cue_start_ms, cue_end_ms);
                    if !saw_timestamp {
                        saw_timestamp = true;
                        let prefix_trimmed_start =
                            current_word_buf.trim_start_matches([' ', '\t', '\n', '\r']);
                        if !prefix_trimmed_start
                            .trim_end_matches([' ', '\t', '\n', '\r'])
                            .is_empty()
                        {
                            words.push(SubtitleWord {
                                start_ms: cue_start_ms,
                                end_ms: ts.max(cue_start_ms),
                                text: prefix_trimmed_start.to_string(),
                                kind: KaraokeKind::Sweep,
                            });
                        }
                        current_word_buf.clear();
                        current_word_start = Some(ts);
                    } else if let Some(prev_start) = current_word_start {
                        flush_word_segment(
                            &mut words,
                            &mut current_word_buf,
                            prev_start,
                            ts,
                            KaraokeKind::Sweep,
                        );
                        current_word_start = Some(ts);
                    }
                }
            } else if is_angle_markup_tag(tag) {
                let tag_name = tag_trimmed.split([' ', '\t', '.']).next().unwrap_or("");
                if eq_ascii_ci(tag_name, "rt") || eq_ascii_ci(tag_name, "rp") {
                    ruby_skip_depth += 1;
                } else if eq_ascii_ci(tag_name, "/rt") || eq_ascii_ci(tag_name, "/rp") {
                    ruby_skip_depth = ruby_skip_depth.saturating_sub(1);
                } else if speaker.is_none() {
                    if let Some(voice) = parse_webvtt_voice_tag(tag) {
                        speaker = Some(voice);
                    }
                }
            } else if ruby_skip_depth == 0 {
                // Literal '<' not forming a WebVTT tag or timestamp (e.g. "x < 5").
                full_text.push('<');
                current_word_buf.push('<');
                rest = &rest[open + 1..];
                continue;
            }
            rest = &rest[open + close_rel + 1..];
        } else {
            if ruby_skip_depth == 0 {
                let tail = decode_html_entities(&rest[open..]);
                full_text.push_str(&tail);
                current_word_buf.push_str(&tail);
            }
            rest = "";
            break;
        }
    }

    if ruby_skip_depth == 0 {
        let tail = decode_html_entities(rest);
        full_text.push_str(&tail);
        if saw_timestamp {
            current_word_buf.push_str(&tail);
            if let Some(prev_start) = current_word_start {
                flush_word_segment(
                    &mut words,
                    &mut current_word_buf,
                    prev_start,
                    cue_end_ms.max(prev_start),
                    KaraokeKind::Sweep,
                );
            }
        }
    }

    trim_last_word_trailing_space(&mut words);

    (full_text, words, speaker)
}

fn parse_webvtt_voice_tag(tag: &str) -> Option<String> {
    let trimmed = trim_ascii_ws(tag);
    if !starts_with_ascii_ci(trimmed, "v") {
        return None;
    }
    let after_v = &trimmed[1..];
    if after_v.is_empty() {
        return None;
    }
    if !after_v.starts_with('.') && !after_v.starts_with(' ') && !after_v.starts_with('\t') {
        return None;
    }
    // Format: `v.class1.class2 Speaker Name` or `v Speaker Name`
    let mut parts = after_v.splitn(2, [' ', '\t']);
    let _classes = parts.next()?;
    let name = trim_ascii_ws(parts.next()?);
    if name.is_empty() {
        None
    } else {
        Some(name.to_string())
    }
}

// ================================================================================================
// ASS / SSA Parser
// ================================================================================================

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum AssSection {
    None,
    ScriptInfo,
    Events,
}

#[derive(Debug, Clone, Copy)]
struct AssEventFormat {
    start_idx: usize,
    end_idx: usize,
    name_idx: Option<usize>,
    text_idx: usize,
    total_fields: usize,
}

impl Default for AssEventFormat {
    fn default() -> Self {
        Self {
            start_idx: 1,
            end_idx: 2,
            name_idx: Some(4),
            text_idx: 9,
            total_fields: 10,
        }
    }
}

#[derive(Debug, Clone, Copy)]
enum AssKaraokeOp {
    Tag(KaraokeKind, u64),
    SetOffset(u64),
}

fn parse_ass(text: &str) -> SubtitleTrack {
    let mut metadata = SubtitleMetadata::default();
    let mut cues = Vec::new();
    let mut section = AssSection::None;
    let mut fmt = AssEventFormat::default();

    for raw_line in text.lines() {
        let line = trim_ascii_ws(raw_line);
        if line.is_empty() || line.starts_with(';') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            if eq_ascii_ci(line, "[Script Info]") {
                section = AssSection::ScriptInfo;
            } else if eq_ascii_ci(line, "[Events]") {
                section = AssSection::Events;
            } else {
                section = AssSection::None;
            }
            continue;
        }

        if section == AssSection::ScriptInfo {
            if let Some((k, v)) = line.split_once(':') {
                let k = trim_ascii_ws(k);
                let v = trim_ascii_ws(v);
                if eq_ascii_ci(k, "Title") && !v.is_empty() {
                    metadata.title = Some(v.to_string());
                }
            }
            continue;
        }

        if starts_with_ascii_ci(line, "Format:") && section == AssSection::Events {
            if let Some(parsed_fmt) = parse_ass_event_format(&line["Format:".len()..]) {
                fmt = parsed_fmt;
            }
            continue;
        }

        if starts_with_ascii_ci(line, "Dialogue:") {
            let body = line["Dialogue:".len()..].trim_start_matches([' ', '\t']);
            if let Some(cue) = parse_ass_dialogue(body, fmt) {
                cues.push(cue);
            }
        }
    }

    SubtitleTrack {
        format: SubtitleFormat::Ass,
        metadata,
        cues,
    }
}

fn parse_ass_event_format(spec: &str) -> Option<AssEventFormat> {
    let cols: Vec<&str> = spec.split(',').map(trim_ascii_ws).collect();
    if cols.is_empty() {
        return None;
    }
    let mut start_idx = None;
    let mut end_idx = None;
    let mut name_idx = None;
    let mut text_idx = None;
    for (idx, col) in cols.iter().enumerate() {
        if eq_ascii_ci(col, "Start") {
            start_idx = Some(idx);
        } else if eq_ascii_ci(col, "End") {
            end_idx = Some(idx);
        } else if eq_ascii_ci(col, "Name") || eq_ascii_ci(col, "Actor") {
            name_idx = Some(idx);
        } else if eq_ascii_ci(col, "Text") {
            text_idx = Some(idx);
        }
    }
    Some(AssEventFormat {
        start_idx: start_idx?,
        end_idx: end_idx?,
        name_idx,
        text_idx: text_idx?,
        total_fields: cols.len(),
    })
}

fn parse_ass_dialogue(body: &str, fmt: AssEventFormat) -> Option<SubtitleCue> {
    let mut fields: Vec<&str> = Vec::with_capacity(fmt.total_fields);
    let mut rest = body;
    for _ in 0..fmt.total_fields.saturating_sub(1) {
        let comma = rest.find(',')?;
        fields.push(&rest[..comma]);
        rest = &rest[comma + 1..];
    }
    fields.push(rest);

    let start_ms = parse_clock_timestamp(trim_ascii_ws(fields.get(fmt.start_idx)?))?;
    let end_ms = parse_clock_timestamp(trim_ascii_ws(fields.get(fmt.end_idx)?))?.max(start_ms);
    let raw_text = *fields.get(fmt.text_idx)?;
    let speaker = fmt
        .name_idx
        .and_then(|idx| fields.get(idx))
        .map(|s| trim_ascii_ws(s))
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);

    let (clean_text, words) = parse_ass_text_and_karaoke(raw_text, start_ms, end_ms);
    let trimmed = trim_ascii_ws(&clean_text);
    if trimmed.is_empty() {
        return None;
    }

    Some(SubtitleCue {
        start_ms,
        end_ms,
        text: trimmed.to_string(),
        words,
        speaker,
    })
}

fn parse_ass_text_and_karaoke(
    raw: &str,
    cue_start_ms: u64,
    cue_end_ms: u64,
) -> (String, Vec<SubtitleWord>) {
    let mut clean_text = String::with_capacity(raw.len());
    let mut words: Vec<SubtitleWord> = Vec::new();
    let mut in_drawing = false;

    let mut saw_karaoke = false;
    let mut cursor_ms = cue_start_ms;
    let mut active_kind = KaraokeKind::Sweep;
    let mut active_dur_ms: Option<u64> = None;
    let mut segment_buf = String::new();

    let bytes = raw.as_bytes();
    let mut i = 0;
    let mut no_more_close_brace = false;
    while i < bytes.len() {
        if bytes[i] == b'{' && !no_more_close_brace {
            if let Some(close_rel) = raw[i..].find('}') {
                let block = &raw[i + 1..i + close_rel];
                let (drawing_after, ops) = parse_ass_override_block(block, in_drawing);
                in_drawing = drawing_after;
                for op in ops {
                    match op {
                        AssKaraokeOp::SetOffset(offset_ms) => {
                            if saw_karaoke && (active_dur_ms.is_some() || !segment_buf.is_empty()) {
                                flush_ass_karaoke_segment(
                                    &mut words,
                                    &mut segment_buf,
                                    &mut cursor_ms,
                                    active_dur_ms,
                                    active_kind,
                                    cue_start_ms,
                                    cue_end_ms,
                                );
                            } else if !segment_buf.is_empty() {
                                flush_ass_karaoke_segment(
                                    &mut words,
                                    &mut segment_buf,
                                    &mut cursor_ms,
                                    Some(0),
                                    KaraokeKind::Sweep,
                                    cue_start_ms,
                                    cue_end_ms,
                                );
                            }
                            saw_karaoke = true;
                            active_dur_ms = None;
                            cursor_ms = cue_start_ms.saturating_add(offset_ms).min(cue_end_ms);
                        }
                        AssKaraokeOp::Tag(kind, dur_ms) => {
                            if saw_karaoke && (active_dur_ms.is_some() || !segment_buf.is_empty()) {
                                flush_ass_karaoke_segment(
                                    &mut words,
                                    &mut segment_buf,
                                    &mut cursor_ms,
                                    active_dur_ms,
                                    active_kind,
                                    cue_start_ms,
                                    cue_end_ms,
                                );
                            } else if !saw_karaoke && !segment_buf.is_empty() {
                                flush_ass_karaoke_segment(
                                    &mut words,
                                    &mut segment_buf,
                                    &mut cursor_ms,
                                    Some(0),
                                    kind,
                                    cue_start_ms,
                                    cue_end_ms,
                                );
                            } else {
                                segment_buf.clear();
                            }
                            saw_karaoke = true;
                            active_kind = kind;
                            active_dur_ms = Some(dur_ms);
                        }
                    }
                }
                i += close_rel + 1;
                continue;
            } else {
                no_more_close_brace = true;
            }
        }

        if in_drawing {
            let ch = raw[i..].chars().next().unwrap_or('\0');
            i += ch.len_utf8();
            continue;
        }

        if bytes[i] == b'\\' && i + 1 < bytes.len() {
            match bytes[i + 1] {
                b'N' => {
                    clean_text.push('\n');
                    segment_buf.push('\n');
                    i += 2;
                    continue;
                }
                b'n' => {
                    clean_text.push(' ');
                    segment_buf.push(' ');
                    i += 2;
                    continue;
                }
                b'h' => {
                    clean_text.push('\u{00A0}');
                    segment_buf.push('\u{00A0}');
                    i += 2;
                    continue;
                }
                _ => {}
            }
        }

        let ch = raw[i..].chars().next().unwrap_or('\0');
        clean_text.push(ch);
        segment_buf.push(ch);
        i += ch.len_utf8();
    }

    if saw_karaoke {
        flush_ass_karaoke_segment(
            &mut words,
            &mut segment_buf,
            &mut cursor_ms,
            active_dur_ms,
            active_kind,
            cue_start_ms,
            cue_end_ms,
        );
        trim_last_word_trailing_space(&mut words);
    }

    (clean_text, words)
}

fn flush_ass_karaoke_segment(
    words: &mut Vec<SubtitleWord>,
    buf: &mut String,
    cursor_ms: &mut u64,
    dur_ms: Option<u64>,
    kind: KaraokeKind,
    cue_start_ms: u64,
    cue_end_ms: u64,
) {
    let dur = dur_ms.unwrap_or_else(|| cue_end_ms.saturating_sub(*cursor_ms));
    let seg_start = (*cursor_ms).clamp(cue_start_ms, cue_end_ms);
    let seg_end = cursor_ms.saturating_add(dur).clamp(seg_start, cue_end_ms);
    *cursor_ms = cursor_ms.saturating_add(dur).min(cue_end_ms);

    flush_word_segment(words, buf, seg_start, seg_end, kind);
}

fn parse_ass_override_block(block: &str, mut in_drawing: bool) -> (bool, Vec<AssKaraokeOp>) {
    let mut ops = Vec::new();
    let bytes = block.as_bytes();
    let mut i = 0;

    while i < bytes.len() {
        if bytes[i] != b'\\' {
            i += 1;
            continue;
        }
        i += 1;
        if i >= bytes.len() {
            break;
        }

        // Skip nested parenthesized transform args like \t(...) without misparsing tags inside.
        if (bytes[i] == b'k' || bytes[i] == b'K') && is_ass_karaoke_prefix(&bytes[i..]) {
            if let Some((op, next_i)) = parse_ass_karaoke_tag(block, i) {
                ops.push(op);
                i = next_i;
                continue;
            }
        }

        if bytes[i] == b'p' {
            let (digits, next_i) = read_ascii_digits(block, i + 1);
            if digits.is_empty() {
                // Bare `\p` (without digits) resets ASS drawing mode to 0.
                if next_i == block.len() || matches!(bytes[next_i], b'\\' | b'}') {
                    in_drawing = false;
                    i = next_i;
                    continue;
                }
            } else if let Ok(level) = digits.parse::<u32>() {
                in_drawing = level > 0;
                i = next_i;
                continue;
            }
        }

        // Advance past non-karaoke tag, respecting (...) so \t(0,500,\kf50) isn't treated as top-level karaoke.
        let mut paren_depth = 0usize;
        while i < bytes.len() {
            match bytes[i] {
                b'(' => {
                    paren_depth += 1;
                    i += 1;
                }
                b')' => {
                    paren_depth = paren_depth.saturating_sub(1);
                    i += 1;
                }
                b'\\' if paren_depth == 0 => break,
                _ => i += 1,
            }
        }
    }

    (in_drawing, ops)
}

fn is_ass_karaoke_prefix(slice: &[u8]) -> bool {
    match slice {
        [b'K', rest @ ..] => rest.first().is_some_and(u8::is_ascii_digit),
        [b'k', b'f' | b'o' | b't', rest @ ..] => rest.first().is_some_and(u8::is_ascii_digit),
        [b'k', rest @ ..] => rest.first().is_some_and(u8::is_ascii_digit),
        _ => false,
    }
}

fn parse_ass_karaoke_tag(block: &str, pos: usize) -> Option<(AssKaraokeOp, usize)> {
    let bytes = block.as_bytes();
    let (kind_or_offset, num_start) = match bytes.get(pos)? {
        b'K' => (Some(KaraokeKind::Sweep), pos + 1),
        b'k' => match bytes.get(pos + 1) {
            Some(b'f') => (Some(KaraokeKind::Sweep), pos + 2),
            Some(b'o') => (Some(KaraokeKind::Outline), pos + 2),
            Some(b't') => (None, pos + 2),
            _ => (Some(KaraokeKind::Step), pos + 1),
        },
        _ => return None,
    };

    let (digits, next_i) = read_ascii_digits(block, num_start);
    if digits.is_empty() {
        return None;
    }
    let centis = digits.parse::<u64>().ok()?;
    let ms = centis.saturating_mul(10);
    let op = match kind_or_offset {
        Some(kind) => AssKaraokeOp::Tag(kind, ms),
        None => AssKaraokeOp::SetOffset(ms),
    };
    Some((op, next_i))
}

fn read_ascii_digits(s: &str, start: usize) -> (&str, usize) {
    let bytes = s.as_bytes();
    let mut end = start;
    while end < bytes.len() && bytes[end].is_ascii_digit() {
        end += 1;
    }
    (&s[start..end], end)
}

// ================================================================================================
// LRC / ELRC Parser
// ================================================================================================

struct RawLrcEntry {
    start_ms: u64,
    text: String,
    words: Vec<SubtitleWord>,
    explicit_word_end_ms: Option<u64>,
    is_end_marker: bool,
}

fn parse_lrc(text: &str) -> SubtitleTrack {
    let mut metadata = SubtitleMetadata::default();
    let mut raw_entries: Vec<RawLrcEntry> = Vec::new();

    for raw_line in text.lines() {
        let trimmed = trim_ascii_ws(raw_line);
        if trimmed.is_empty() {
            continue;
        }

        if parse_lrc_bracket_stamp(trimmed).is_none() {
            if let Some((tag, value)) = parse_lrc_tag(trimmed) {
                apply_lrc_metadata_tag(&mut metadata, tag, value);
                continue;
            }
        }

        let mut starts = Vec::new();
        let mut rest = trimmed;
        let mut malformed = false;
        while rest.starts_with('[') {
            if let Some((ms, consumed)) = parse_lrc_bracket_stamp(rest) {
                if starts.len() < MAX_TIMESTAMPS_PER_LINE {
                    starts.push(ms);
                }
                rest = &rest[consumed..];
            } else {
                // Reject lines with an out-of-range numeric bracket stamp like [00:65.00].
                if looks_like_numeric_lrc_stamp(rest) {
                    malformed = true;
                }
                break;
            }
        }
        if malformed || starts.is_empty() {
            continue;
        }

        let base_start = starts[0];
        let (clean_body, base_words, base_word_end) = parse_elrc_body(rest, base_start);
        let body_trimmed = trim_ascii_ws(&clean_body);

        for start in starts {
            if body_trimmed.is_empty() {
                raw_entries.push(RawLrcEntry {
                    start_ms: start,
                    text: String::new(),
                    words: Vec::new(),
                    explicit_word_end_ms: None,
                    is_end_marker: true,
                });
                continue;
            }

            let delta = start as i64 - base_start as i64;
            let shifted_words = base_words
                .iter()
                .map(|w| SubtitleWord {
                    start_ms: shift_time_i64(w.start_ms, delta),
                    end_ms: shift_time_i64(w.end_ms, delta),
                    text: w.text.clone(),
                    kind: w.kind,
                })
                .collect();
            let shifted_end = base_word_end.map(|e| shift_time_i64(e, delta));

            raw_entries.push(RawLrcEntry {
                start_ms: start,
                text: body_trimmed.to_string(),
                words: shifted_words,
                explicit_word_end_ms: shifted_end,
                is_end_marker: false,
            });
        }
    }

    let offset = metadata.offset_ms;
    for entry in &mut raw_entries {
        entry.start_ms = shift_time_i64(entry.start_ms, -offset);
        if let Some(end_ms) = entry.explicit_word_end_ms {
            entry.explicit_word_end_ms = Some(shift_time_i64(end_ms, -offset));
        }
        for w in &mut entry.words {
            w.start_ms = shift_time_i64(w.start_ms, -offset);
            w.end_ms = shift_time_i64(w.end_ms, -offset);
        }
    }

    raw_entries.sort_by_key(|a| a.start_ms);

    let mut next_starts = alloc::vec![None; raw_entries.len()];
    let mut next_distinct_start: Option<u64> = None;
    for i in (0..raw_entries.len()).rev() {
        let cur_start = raw_entries[i].start_ms;
        if i + 1 < raw_entries.len() && raw_entries[i + 1].start_ms > cur_start {
            next_distinct_start = Some(raw_entries[i + 1].start_ms);
        }
        next_starts[i] = next_distinct_start;
    }

    let mut cues = Vec::new();
    for i in 0..raw_entries.len() {
        if raw_entries[i].is_end_marker {
            continue;
        }
        let start_ms = raw_entries[i].start_ms;
        let next_start = next_starts[i];

        let end_ms = match (raw_entries[i].explicit_word_end_ms, next_start) {
            (Some(word_end), Some(ns)) if word_end > start_ms => word_end.min(ns),
            (Some(word_end), None) if word_end > start_ms => word_end,
            (_, Some(ns)) => ns,
            (_, None) => start_ms.saturating_add(DEFAULT_LRC_TAIL_MS),
        };

        let mut words = core::mem::take(&mut raw_entries[i].words);
        for w in &mut words {
            w.start_ms = w.start_ms.clamp(start_ms, end_ms);
            w.end_ms = w.end_ms.clamp(w.start_ms, end_ms);
        }
        if raw_entries[i].explicit_word_end_ms.is_none() {
            if let Some(last) = words.last_mut() {
                last.end_ms = end_ms.max(last.start_ms);
            }
        }

        cues.push(SubtitleCue {
            start_ms,
            end_ms,
            text: core::mem::take(&mut raw_entries[i].text),
            words,
            speaker: None,
        });
    }

    SubtitleTrack {
        format: SubtitleFormat::Lrc,
        metadata,
        cues,
    }
}

fn parse_elrc_body(raw: &str, line_start_ms: u64) -> (String, Vec<SubtitleWord>, Option<u64>) {
    let mut full_text = String::with_capacity(raw.len());
    let mut words: Vec<SubtitleWord> = Vec::new();
    let mut current_start: Option<u64> = None;
    let mut current_buf = String::new();
    let mut explicit_end_ms: Option<u64> = None;
    let mut saw_word_stamp = false;

    let trimmed = trim_ascii_horiz(raw);
    let mut pos = 0usize;
    let mut next_close = trimmed.find('>');
    while let Some(open_rel) = trimmed[pos..].find('<') {
        let open = pos + open_rel;
        if next_close.is_some_and(|c| c < open) {
            next_close = trimmed[open..].find('>').map(|r| open + r);
        }
        if let Some(close) = next_close {
            let inside = &trimmed[open + 1..close];
            if inside.len() <= MAX_LRC_STAMP_INNER_LEN {
                if let Some(ts_ms) = parse_lrc_stamp_inner(inside) {
                    let before = &trimmed[pos..open];
                    full_text.push_str(before);
                    if !saw_word_stamp {
                        saw_word_stamp = true;
                        let prefix_trimmed = trim_ascii_horiz(before);
                        if !prefix_trimmed.is_empty() {
                            words.push(SubtitleWord {
                                start_ms: line_start_ms,
                                end_ms: ts_ms.max(line_start_ms),
                                text: before.trim_start_matches([' ', '\t']).to_string(),
                                kind: KaraokeKind::Sweep,
                            });
                        }
                        current_start = Some(ts_ms);
                        current_buf.clear();
                    } else if let Some(prev_start) = current_start {
                        current_buf.push_str(before);
                        flush_word_segment(
                            &mut words,
                            &mut current_buf,
                            prev_start,
                            ts_ms,
                            KaraokeKind::Sweep,
                        );
                        current_start = Some(ts_ms);
                    }
                    explicit_end_ms = Some(ts_ms);
                    pos = close + 1;
                    continue;
                }
            }
        }
        // Not a valid ELRC <timestamp>: emit up to and including '<' literally.
        full_text.push_str(&trimmed[pos..=open]);
        if saw_word_stamp {
            current_buf.push_str(&trimmed[pos..=open]);
        }
        pos = open + 1;
    }

    let rest = &trimmed[pos..];

    full_text.push_str(rest);
    if saw_word_stamp {
        current_buf.push_str(rest);
        if let Some(prev_start) = current_start {
            if !trim_ascii_ws(&current_buf).is_empty() {
                // No trailing end timestamp; temporarily set end_ms = prev_start and let
                // `parse_lrc` expand the last word to `cue.end_ms`.
                explicit_end_ms = None;
                flush_word_segment(
                    &mut words,
                    &mut current_buf,
                    prev_start,
                    prev_start,
                    KaraokeKind::Sweep,
                );
            }
        }
    }

    trim_last_word_trailing_space(&mut words);

    (full_text, words, explicit_end_ms)
}

fn apply_lrc_metadata_tag(meta: &mut SubtitleMetadata, tag: &str, val: &str) {
    let val_trimmed = trim_ascii_ws(val);
    if eq_ascii_ci(tag, "ti") {
        if !val_trimmed.is_empty() {
            meta.title = Some(val_trimmed.to_string());
        }
    } else if eq_ascii_ci(tag, "ar") {
        if !val_trimmed.is_empty() {
            meta.artist = Some(val_trimmed.to_string());
        }
    } else if eq_ascii_ci(tag, "al") {
        if !val_trimmed.is_empty() {
            meta.album = Some(val_trimmed.to_string());
        }
    } else if eq_ascii_ci(tag, "au") || eq_ascii_ci(tag, "by") {
        if !val_trimmed.is_empty() {
            meta.author = Some(val_trimmed.to_string());
        }
    } else if eq_ascii_ci(tag, "la") {
        if !val_trimmed.is_empty() {
            meta.language = Some(val_trimmed.to_string());
        }
    } else if eq_ascii_ci(tag, "offset") {
        if let Ok(v) = val_trimmed.parse::<i64>() {
            if (-MAX_OFFSET_MS..=MAX_OFFSET_MS).contains(&v) {
                meta.offset_ms = v;
            }
        }
    }
}

fn parse_lrc_tag(line: &str) -> Option<(&str, &str)> {
    let inner = line.strip_prefix('[')?.strip_suffix(']')?;
    let (key, val) = inner.split_once(':')?;
    if key.is_empty() || !key.bytes().all(|b| b.is_ascii_alphabetic() || b == b'#') {
        return None;
    }
    Some((key, val))
}

fn parse_lrc_bracket_stamp(s: &str) -> Option<(u64, usize)> {
    let after_open = s.strip_prefix('[')?;
    let close = after_open.find(']')?;
    let ms = parse_lrc_stamp_inner(&after_open[..close])?;
    Some((ms, close + 2))
}

fn looks_like_numeric_lrc_stamp(s: &str) -> bool {
    let Some(after_open) = s.strip_prefix('[') else {
        return false;
    };
    let Some(close) = after_open.find(']') else {
        return false;
    };
    let inner = &after_open[..close];
    let Some((m, _rest)) = inner.split_once(':') else {
        return false;
    };
    !m.is_empty() && m.bytes().all(|b| b.is_ascii_digit())
}

fn parse_lrc_stamp_inner(inner: &str) -> Option<u64> {
    if inner.len() > MAX_LRC_STAMP_INNER_LEN {
        return None;
    }
    let colon = inner.bytes().take(5).position(|b| b == b':')?;
    let (min_str, rest) = (&inner[..colon], &inner[colon + 1..]);
    if min_str.is_empty() || min_str.len() > 4 || !min_str.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let minutes: u64 = min_str.parse().ok()?;
    let (sec_str, frac_str) = match rest.find(['.', ':']) {
        Some(sep) => (&rest[..sep], Some(&rest[sep + 1..])),
        None => (rest, None),
    };
    if sec_str.is_empty() || sec_str.len() > 2 || !sec_str.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let seconds: u64 = sec_str.parse().ok()?;
    if seconds >= 60 {
        return None;
    }
    let ms = match frac_str {
        None => 0,
        Some(frac) => parse_fraction_ms(frac)?,
    };
    Some((minutes * 60 + seconds) * 1000 + ms)
}

// ================================================================================================
// Shared Helpers (Timestamps, Blocks, Entities, Word Segments, Bidi)
// ================================================================================================

fn flush_word_segment(
    words: &mut Vec<SubtitleWord>,
    buf: &mut String,
    start_ms: u64,
    end_ms: u64,
    kind: KaraokeKind,
) {
    if buf.is_empty() {
        return;
    }
    if buf.chars().all(|c| matches!(c, ' ' | '\t')) {
        if let Some(prev) = words.last_mut() {
            prev.text.push_str(buf);
        }
        buf.clear();
        return;
    }
    let text = if words.is_empty() {
        buf.trim_start_matches([' ', '\t']).to_string()
    } else {
        buf.clone()
    };
    buf.clear();
    if !text.is_empty() {
        words.push(SubtitleWord {
            start_ms,
            end_ms: end_ms.max(start_ms),
            text,
            kind,
        });
    }
}

fn trim_last_word_trailing_space(words: &mut [SubtitleWord]) {
    if let Some(last) = words.last_mut() {
        let trimmed_len = last.text.trim_end_matches([' ', '\t']).len();
        last.text.truncate(trimmed_len);
    }
}

fn shift_time_i64(t: u64, delta: i64) -> u64 {
    let signed = (t as i128) + (delta as i128);
    if signed <= 0 {
        0
    } else if signed >= u64::MAX as i128 {
        u64::MAX
    } else {
        signed as u64
    }
}

fn split_blank_line_blocks(text: &str) -> Vec<&str> {
    let mut blocks = Vec::new();
    let mut start = 0usize;
    let mut offset = 0usize;
    for line in text.split_inclusive('\n') {
        let stripped = line.strip_suffix('\n').unwrap_or(line);
        if trim_ascii_ws(stripped).is_empty() {
            if offset > start {
                blocks.push(&text[start..offset]);
            }
            start = offset + line.len();
        }
        offset += line.len();
    }
    if start < text.len() && !trim_ascii_ws(&text[start..]).is_empty() {
        blocks.push(&text[start..]);
    }
    blocks
}

fn find_block_timing_line(lines: &[&str], require_numeric_id: bool) -> Option<(usize, u64, u64)> {
    for (idx, line) in lines.iter().enumerate() {
        let trimmed = trim_ascii_ws(line);
        if let Some((start_ms, end_ms)) = parse_cue_timing_line(trimmed) {
            return Some((idx, start_ms, end_ms));
        }
        if idx > 0 {
            return None;
        }
        if require_numeric_id && !trimmed.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
    }
    None
}

fn parse_cue_timing_line(line: &str) -> Option<(u64, u64)> {
    let (lhs, rhs) = line.split_once("-->")?;
    let start_token = trim_ascii_ws(lhs);
    let end_token = trim_ascii_ws(rhs).split([' ', '\t']).next()?;
    let start_ms = parse_clock_timestamp(start_token)?;
    let end_ms = parse_clock_timestamp(end_token)?;
    Some((start_ms, end_ms))
}

/// Parses `HH:MM:SS.mmm`, `HH:MM:SS,mmm`, `H:MM:SS.cc` (ASS), or `MM:SS.mmm` (WebVTT).
fn parse_clock_timestamp(token: &str) -> Option<u64> {
    let mut parts = token.split(':');
    let first = parts.next()?;
    let second = parts.next()?;
    let third = parts.next();
    if parts.next().is_some() {
        return None;
    }

    let (hours, minutes, sec_and_frac) = match third {
        Some(sec) => (first, second, sec),
        None => ("0", first, second),
    };

    if hours.is_empty() || !hours.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    if minutes.is_empty() || minutes.len() > 2 || !minutes.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }

    let (sec_str, frac_str) = match sec_and_frac.find(['.', ',']) {
        Some(sep) => (&sec_and_frac[..sep], Some(&sec_and_frac[sep + 1..])),
        None => (sec_and_frac, None),
    };
    if sec_str.is_empty() || sec_str.len() > 2 || !sec_str.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }

    let h: u64 = hours.parse().ok()?;
    let m: u64 = minutes.parse().ok()?;
    let s: u64 = sec_str.parse().ok()?;
    if m >= 60 || s >= 60 {
        return None;
    }
    let ms = match frac_str {
        None => 0,
        Some(frac) => parse_fraction_ms(frac)?,
    };
    Some(((h * 3600) + (m * 60) + s) * 1000 + ms)
}

fn parse_fraction_ms(frac: &str) -> Option<u64> {
    if frac.is_empty() || !frac.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    match frac.len() {
        1 => Some(frac.parse::<u64>().ok()? * 100),
        2 => Some(frac.parse::<u64>().ok()? * 10),
        3 => frac.parse::<u64>().ok(),
        _ => frac[..3].parse::<u64>().ok(),
    }
}

fn decode_html_entities(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(amp) = rest.find('&') {
        out.push_str(&rest[..amp]);
        let after_amp = &rest[amp + 1..];
        if let Some(semi) = after_amp.find(';') {
            if semi <= 12 {
                let entity = &after_amp[..semi];
                if let Some(ch) = decode_single_entity(entity) {
                    out.push(ch);
                    rest = &after_amp[semi + 1..];
                    continue;
                }
            }
        }
        out.push('&');
        rest = after_amp;
    }
    out.push_str(rest);
    out
}

fn decode_single_entity(entity: &str) -> Option<char> {
    match entity {
        "amp" => Some('&'),
        "lt" => Some('<'),
        "gt" => Some('>'),
        "quot" => Some('"'),
        "apos" => Some('\''),
        "nbsp" => Some('\u{00A0}'),
        "lrm" => Some('\u{200E}'),
        "rlm" => Some('\u{200F}'),
        "zwj" => Some('\u{200D}'),
        "zwnj" => Some('\u{200C}'),
        _ => {
            if let Some(hex) = entity
                .strip_prefix("#x")
                .or_else(|| entity.strip_prefix("#X"))
            {
                u32::from_str_radix(hex, 16).ok().and_then(char::from_u32)
            } else if let Some(dec) = entity.strip_prefix('#') {
                dec.parse::<u32>().ok().and_then(char::from_u32)
            } else {
                None
            }
        }
    }
}

fn is_strong_rtl_char(ch: char) -> bool {
    let cp = ch as u32;
    if matches!(
        cp,
        0x0591..=0x05C7 // Hebrew niqqud & cantillation (NSM)
            | 0x064B..=0x065F // Arabic harakat / combining marks (NSM)
            | 0x0660..=0x0669 // Arabic-Indic digits (AN)
            | 0x0670 // Arabic superscript alef (NSM)
            | 0xFEFF
    ) {
        return false;
    }
    matches!(
        cp,
        0x0590..=0x05FF // Hebrew
            | 0x0600..=0x06FF // Arabic
            | 0x0700..=0x074F // Syriac
            | 0x0750..=0x077F // Arabic Supplement
            | 0x0780..=0x07BF // Thaana
            | 0x07C0..=0x07FF // N'Ko
            | 0x0800..=0x083F // Samaritan
            | 0x0840..=0x085F // Mandaic
            | 0x08A0..=0x08FF // Arabic Extended-A
            | 0xFB1D..=0xFB4F // Hebrew Presentation Forms
            | 0xFB50..=0xFDFF // Arabic Presentation Forms-A
            | 0xFE70..=0xFEFF // Arabic Presentation Forms-B
            | 0x10800..=0x10FFF // Cypriot/Phoenician/Kharoshthi/etc. RTL blocks
            | 0x1E800..=0x1EFFF // Mende Kikakui / Adlam
    )
}

fn is_strong_ltr_char(ch: char) -> bool {
    let cp = ch as u32;
    ch.is_ascii_alphabetic()
        || matches!(
            cp,
            0x00C0..=0x02AF // Latin Extended / IPA
                | 0x0370..=0x052F // Greek, Coptic, Cyrillic
                | 0x0530..=0x058F // Armenian
                | 0x0900..=0x17FF // Indic, Thai, Lao, Tibetan, Myanmar, Georgian, Hangul Jamo, Ethiopic, Cherokee, etc.
                | 0x1E00..=0x1EFF // Latin Extended Additional (Vietnamese)
                | 0x3040..=0x30FF // Hiragana, Katakana
                | 0x3400..=0x9FFF // CJK Unified Ideographs
                | 0xAC00..=0xD7AF // Hangul Syllables
                | 0xFF21..=0xFF3A // Fullwidth Latin Uppercase
                | 0xFF41..=0xFF5A // Fullwidth Latin Lowercase
                | 0xFF66..=0xFF9F // Halfwidth Katakana
                | 0x20000..=0x2FA1F // CJK Extension B+
        )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cue_edited_after_parsing_stays_active_until_its_new_end() {
        let mut track = parse_subtitles("1\n00:00:01,000 --> 00:00:02,000\nOne\n");
        assert!(track.index().cue_at(2_500).is_none());
        track.cues[0].end_ms = 3_000;
        assert_eq!(track.index().cue_at(2_500), track.cue_at(2_500));
        assert_eq!(track.cue_at(2_500).map(|c| c.text.as_str()), Some("One"));
    }

    #[test]
    fn srt_parses_multicue_strips_markup_and_sorts_monotonically() {
        let srt = "\u{FEFF}2\r\n00:00:05,500 --> 00:00:08,000\r\n{\\an8}<i>Second</i> &amp; <b>bold</b>\r\nLine two\r\n\r\n1\r\n00:00:01.250 --> 00:00:03.750 X1:10 Y1:20\r\nFirst &lt;cue&gt;\r\n";
        let track = parse_subtitles(srt);
        assert_eq!(track.format, SubtitleFormat::Srt);
        assert_eq!(track.cues.len(), 2);

        assert_eq!(track.cues[0].start_ms, 1_250);
        assert_eq!(track.cues[0].end_ms, 3_750);
        assert_eq!(track.cues[0].text, "First <cue>");

        assert_eq!(track.cues[1].start_ms, 5_500);
        assert_eq!(track.cues[1].end_ms, 8_000);
        assert_eq!(track.cues[1].text, "Second & bold\nLine two");
    }

    #[test]
    fn webvtt_parses_header_skips_notes_extracts_voice_and_word_sweep() {
        let vtt = "WEBVTT - Demo\nLanguage: en\n\nNOTE\nIgnored comment block\n\nSTYLE\n::cue { color: yellow; }\n\ncue-2\n00:05.000 --> 00:07.500 align:center\n<v.loud Alice>Hello <00:05.800><i>world</i></v>\n\n00:01.000 --> 00:03.000\nIntro line\n";
        let track = parse_subtitles(vtt);
        assert_eq!(track.format, SubtitleFormat::WebVtt);
        assert_eq!(track.metadata.language.as_deref(), Some("en"));
        assert_eq!(track.cues.len(), 2);

        assert_eq!(track.cues[0].start_ms, 1_000);
        assert_eq!(track.cues[0].text, "Intro line");
        assert!(track.cues[0].words.is_empty());

        let second = &track.cues[1];
        assert_eq!(second.start_ms, 5_000);
        assert_eq!(second.end_ms, 7_500);
        assert_eq!(second.speaker.as_deref(), Some("Alice"));
        assert_eq!(second.text, "Hello world");
        assert_eq!(second.words.len(), 2);
        assert_eq!(second.words[0].text, "Hello ");
        assert_eq!(second.words[0].start_ms, 5_000);
        assert_eq!(second.words[0].end_ms, 5_800);
        assert_eq!(second.words[0].kind, KaraokeKind::Sweep);
        assert_eq!(second.words[1].text, "world");
        assert_eq!(second.words[1].start_ms, 5_800);
        assert_eq!(second.words[1].end_ms, 7_500);
    }

    #[test]
    fn ass_parses_karaoke_tags_strips_style_alignment_and_drawing() {
        let ass = "[Script Info]\nTitle: Karaoke Demo\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Text, Name\nComment: 0,0:00:00.00,0:00:01.00,Ignored comment,Singer\nDialogue: 0,0:00:10.00,0:00:14.00,{\\an8\\pos(640,680)\\k50}{\\kf100\\c&H00FFFF&}Hel{\\b1}lo {\\ko120}world!\\N{\\p1}m 0 0 l 100 100{\\p0}Next, line,Singer A\n";
        // Notice: Text was before Name in custom Format; let's test standard comma behavior where Text is last:
        let ass_std = "[Script Info]\nTitle: Karaoke Demo\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nComment: 0,0:00:00.00,0:00:01.00,Default,,0,0,0,,Ignored\nDialogue: 0,0:00:10.00,0:00:14.00,Default,Singer A,0,0,0,,{\\an8\\pos(640,680)\\k50}{\\kf100\\c&H00FFFF&}Hel{\\b1}lo {\\ko120}world!\\N{\\p1}m 0 0 l 100 100{\\p0}Next, line\n";
        let _ = ass; // keep example readable; run standard ASS with Text as last column:
        let track = parse_subtitles(ass_std);
        assert_eq!(track.format, SubtitleFormat::Ass);
        assert_eq!(track.metadata.title.as_deref(), Some("Karaoke Demo"));
        assert_eq!(track.cues.len(), 1);

        let cue = &track.cues[0];
        assert_eq!(cue.start_ms, 10_000);
        assert_eq!(cue.end_ms, 14_000);
        assert_eq!(cue.speaker.as_deref(), Some("Singer A"));
        assert_eq!(cue.text, "Hello world!\nNext, line");
        assert_eq!(cue.words.len(), 2);

        // Lead-in {\k50} (500ms) had empty text so it advances cursor from 10_000 to 10_500.
        assert_eq!(cue.words[0].text, "Hello ");
        assert_eq!(cue.words[0].start_ms, 10_500);
        assert_eq!(cue.words[0].end_ms, 11_500);
        assert_eq!(cue.words[0].kind, KaraokeKind::Sweep);

        assert_eq!(cue.words[1].text, "world!\nNext, line");
        assert_eq!(cue.words[1].start_ms, 11_500);
        assert_eq!(cue.words[1].end_ms, 12_700);
        assert_eq!(cue.words[1].kind, KaraokeKind::Outline);
    }

    #[test]
    fn ass_parses_k_step_uppercase_k_sweep_and_kt_offset() {
        let ass = "[Events]\nDialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,{\\k50}One {\\K80}two {\\kt200\\kf100}three\n";
        let track = parse_subtitles(ass);
        assert_eq!(track.cues.len(), 1);
        let words = &track.cues[0].words;
        assert_eq!(words.len(), 3);
        assert_eq!(words[0].kind, KaraokeKind::Step);
        assert_eq!((words[0].start_ms, words[0].end_ms), (1_000, 1_500));
        assert_eq!(words[1].kind, KaraokeKind::Sweep);
        assert_eq!((words[1].start_ms, words[1].end_ms), (1_500, 2_300));
        assert_eq!(words[2].kind, KaraokeKind::Sweep);
        assert_eq!((words[2].start_ms, words[2].end_ms), (3_000, 4_000));
        assert_eq!(words[0].progress_at(999), 0.0);
        assert_eq!(words[0].progress_at(1_000), 1.0); // Step lights immediately
        assert!((words[1].progress_at(1_900) - 0.5).abs() < 1e-12);
    }

    #[test]
    fn lrc_and_elrc_parse_metadata_offset_repeats_and_words() {
        let lrc = "[ti:Midnight]\n[ar:Luna]\n[offset:+500]\n[00:20.00]Second line\n[00:10.00]<00:10.00>First <00:10.50>word<00:11.20>\n[00:15.00][00:30.00]Chorus\n[00:35.00]\n[00:65.00]Invalid seconds\n";
        let track = parse_subtitles(lrc);
        assert_eq!(track.format, SubtitleFormat::Lrc);
        assert_eq!(track.metadata.title.as_deref(), Some("Midnight"));
        assert_eq!(track.metadata.artist.as_deref(), Some("Luna"));
        assert_eq!(track.metadata.offset_ms, 500);
        assert_eq!(track.cues.len(), 4);

        // Shifted earlier by 500ms and sorted monotonically:
        assert_eq!(track.cues[0].start_ms, 9_500);
        assert_eq!(track.cues[0].end_ms, 10_700);
        assert_eq!(track.cues[0].text, "First word");
        assert_eq!(track.cues[0].words.len(), 2);
        assert_eq!(track.cues[0].words[0].text, "First ");
        assert_eq!(
            (
                track.cues[0].words[0].start_ms,
                track.cues[0].words[0].end_ms
            ),
            (9_500, 10_000)
        );
        assert_eq!(track.cues[0].words[1].text, "word");
        assert_eq!(
            (
                track.cues[0].words[1].start_ms,
                track.cues[0].words[1].end_ms
            ),
            (10_000, 10_700)
        );

        assert_eq!(track.cues[1].start_ms, 14_500);
        assert_eq!(track.cues[1].end_ms, 19_500);
        assert_eq!(track.cues[1].text, "Chorus");

        assert_eq!(track.cues[2].start_ms, 19_500);
        assert_eq!(track.cues[2].end_ms, 29_500);
        assert_eq!(track.cues[2].text, "Second line");

        // Closed by empty [00:35.00] shifted by -500ms -> 34_500
        assert_eq!(track.cues[3].start_ms, 29_500);
        assert_eq!(track.cues[3].end_ms, 34_500);
        assert_eq!(track.cues[3].text, "Chorus");
    }

    #[test]
    fn preserves_rtl_bidi_controls_zwnj_and_diacritics_across_formats() {
        let arabic_bidi = "\u{2067}مَرْحَبًا \u{2066}Beamfall\u{2069}!\u{2069}\u{200F}";
        let persian_zwnj = "می\u{200C}خواهم";
        let hebrew_niqqud = "\u{200F}שָׁלוֹם";

        let srt = format!(
            "1\n00:00:01,000 --> 00:00:04,000\n{{\\an2}}<b>{arabic_bidi}</b>\n{persian_zwnj}\n"
        );
        let srt_track = parse_subtitles(&srt);
        assert_eq!(
            srt_track.cues[0].text,
            format!("{arabic_bidi}\n{persian_zwnj}")
        );
        assert_eq!(srt_track.cues[0].direction(), TextDirection::Rtl);

        let ass = format!(
            "[Events]\nDialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,{{\\kf100}}{hebrew_niqqud} {{\\kf100}}עוֹלָם\n"
        );
        let ass_track = parse_subtitles(&ass);
        assert_eq!(ass_track.cues[0].words[0].text, format!("{hebrew_niqqud} "));
        assert_eq!(ass_track.cues[0].words[1].text, "עוֹלָם");
        assert_eq!(ass_track.cues[0].direction(), TextDirection::Rtl);

        let vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n&rlm;اختبار &lrm;123\n";
        let vtt_track = parse_subtitles(vtt);
        assert_eq!(vtt_track.cues[0].text, "\u{200F}اختبار \u{200E}123");
        assert_eq!(vtt_track.cues[0].direction(), TextDirection::Rtl);
    }

    #[test]
    fn binary_search_cue_lookup_handles_overlapping_and_boundary_times() {
        let srt = "1\n00:00:01,000 --> 00:00:05,000\nBase\n\n2\n00:00:02,000 --> 00:00:04,000\nOverlay\n\n3\n00:00:05,000 --> 00:00:07,000\nNext\n";
        let track = parse_subtitles(srt);
        let index = track.index();
        for t in [5_000, 999, 1_000, 2_500, 4_000, 7_000, 4_999, u64::MAX] {
            assert_eq!(index.cue_at(t), track.cue_at(t));
            assert!(index.active_cues(t).eq(track.active_cues(t)));
        }
        assert!(track.cue_at(999).is_none());
        assert_eq!(track.cue_at(1_000).map(|c| c.text.as_str()), Some("Base"));

        let at_2500: Vec<&str> = track.active_cues(2_500).map(|c| c.text.as_str()).collect();
        assert_eq!(at_2500, vec!["Base", "Overlay"]);

        // Half-open [start, end): at 5_000, Base ends and Next starts.
        let at_5000: Vec<&str> = track.active_cues(5_000).map(|c| c.text.as_str()).collect();
        assert_eq!(at_5000, vec!["Next"]);
        assert!(track.cue_at(7_000).is_none());
    }

    #[test]
    fn preserves_angle_math_skips_ruby_furigana_exits_ass_drawing_and_detects_vietnamese_ltr() {
        let srt = "1\n00:00:01,000 --> 00:00:03,000\nx < 5 and y > 2\n";
        let srt_track = parse_subtitles(srt);
        assert_eq!(srt_track.cues[0].text, "x < 5 and y > 2");

        let vtt =
            "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<ruby>漢字<rt>かんじ</rt></ruby> x < 5\n";
        let vtt_track = parse_subtitles(vtt);
        assert_eq!(vtt_track.cues[0].text, "漢字 x < 5");

        let ass =
            "[Events]\nDialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,{\\p1}m 0 0{\\p}ok\n";
        let ass_track = parse_subtitles(ass);
        assert_eq!(ass_track.cues[0].text, "ok");

        assert_eq!(detect_text_direction("Tiếng Việt"), TextDirection::Ltr);
        assert_eq!(detect_text_direction("٠١٢٣"), TextDirection::Neutral);
    }

    #[test]
    fn lrc_caps_timestamps_per_line_without_leaking_into_text() {
        let mut line = String::new();
        for i in 0..(MAX_TIMESTAMPS_PER_LINE + 20) {
            let mins = i / 60;
            let secs = i % 60;
            line.push_str(&format!("[{mins:02}:{secs:02}.00]"));
        }
        line.push_str("Chorus");
        let track = parse_subtitles(&line);
        assert_eq!(track.format, SubtitleFormat::Lrc);
        assert_eq!(track.cues.len(), MAX_TIMESTAMPS_PER_LINE);
        assert!(track.cues.iter().all(|c| c.text == "Chorus"));
    }

    #[test]
    fn lrc_next_start_reverse_pass_handles_duplicate_timestamps() {
        let mut lrc = String::new();
        for i in 0..200 {
            lrc.push_str(&format!("[00:05.00]Same {i}\n"));
        }
        lrc.push_str("[00:10.00]Next\n");
        let track = parse_subtitles(&lrc);
        assert_eq!(track.cues.len(), 201);
        for cue in &track.cues[..200] {
            assert_eq!(cue.start_ms, 5_000);
            assert_eq!(cue.end_ms, 10_000);
        }
        assert_eq!(track.cues[200].start_ms, 10_000);
        assert_eq!(track.cues[200].end_ms, 10_000 + DEFAULT_LRC_TAIL_MS);
    }

    #[test]
    fn unclosed_delimiters_in_ass_and_elrc_preserve_text_in_linear_time() {
        let braces = "{".repeat(5_000);
        let ass =
            format!("[Events]\nDialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,{braces}end\n");
        let ass_track = parse_subtitles(&ass);
        assert_eq!(ass_track.cues.len(), 1);
        assert_eq!(ass_track.cues[0].text, format!("{braces}end"));

        let angles = "<".repeat(5_000);
        let elrc_unclosed = format!("[00:01.00]{angles}end\n");
        let elrc_track = parse_subtitles(&elrc_unclosed);
        assert_eq!(elrc_track.cues.len(), 1);
        assert_eq!(elrc_track.cues[0].text, format!("{angles}end"));

        let elrc_far_close = format!("[00:01.00]{angles}not-a-time>\n");
        let elrc_far_track = parse_subtitles(&elrc_far_close);
        assert_eq!(elrc_far_track.cues.len(), 1);
        assert_eq!(elrc_far_track.cues[0].text, format!("{angles}not-a-time>"));
    }
}
