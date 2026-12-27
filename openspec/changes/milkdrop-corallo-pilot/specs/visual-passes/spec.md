<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Visual passes

## ADDED Requirements

### Requirement: Portable feedback targets

An Oscillux Visual MAY declare ordered passes with persistent intermediate targets. The
contract SHALL define target format, dimensions, filter, clear state, feedback lifetime
and per-pass input bindings. Web and native hosts SHALL execute the same pass graph and
reset it on the same events. A host SHALL refuse an unsupported graph instead of silently
dropping a pass or sampling a different frame.

#### Scenario: Feedback frame

- **WHEN** a pass reads a feedback target's previous value and writes its current value
- **THEN** every host samples the completed previous frame and makes the new value visible
  only to later passes in the current frame

#### Scenario: Reset

- **WHEN** the Visual changes, playback seeks, or analysis reports a gap
- **THEN** feedback targets reset to their declared clear values before the next visual frame

### Requirement: Time-aligned waveform input

Hosts with decoded PCM SHALL supply a fixed-size stereo waveform window aligned to the
same audible time as the visual's spectrum and beat inputs. The portable contract SHALL
pin resampling, channel order, amplitude range, behavior at short windows and gaps, and a
neutral unavailable value. The legacy VisualUniforms mapping remains unchanged.

#### Scenario: Stereo ring response

- **WHEN** left and right input samples differ
- **THEN** a Visual can draw distinct geometry for the two channels on every supported host
- **WHEN** the host cannot tap decoded PCM
- **THEN** it marks the waveform unavailable and supplies neutral samples
