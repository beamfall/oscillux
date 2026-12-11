<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# visual-capture.v1

How a host records what it put on screen, so one analyzer can judge every host against the same
rules (ADR-0232 D4: R3 cross-host parity, R5 flash limits, R6 Reduce Motion, R7 black and frozen
frames, R8 evidence). The web, Apple, Android, Windows and Linux hosts all write the same format;
the analyzer does not know or care which host wrote it.

- Schema: [`conformance/visual-capture/v1/schema.json`](../conformance/visual-capture/v1/schema.json)
- Analyzer: [`tools/parity/analyze.mjs`](../tools/parity/analyze.mjs) (node only, no browser)
- Reference set: [`tools/parity/reference.mjs`](../tools/parity/reference.mjs) and
  [`conformance/visual-capture/reference.json`](../conformance/visual-capture/reference.json)

## What a capture is

One directory per visual run: a `capture.json` manifest and the frames as PNG files beside it.

- **Frames** are what the host presented, after the present pass and the flash limiter, read
  back from the final colour target as 8-bit sRGB RGBA. Write them as PNG (8-bit RGBA or RGB,
  non-interlaced), top row first. Do not scale, crop or re-encode through a lossy step: the
  analyzer compares codes.
- **Every presented frame**, in order, with `dt` the seconds since the frame before it (the first
  frame's `dt` is the host's nominal frame interval). Dropped frames are gaps in time, not
  repeated files: a repeated image means the host presented the same image twice, and counts as
  frozen.
- `frames[].file` is a relative path inside the capture directory (`frame-0000.png`); `sha256`
  is the file's hex digest. The analyzer refuses a capture whose files do not match.

## Manifest fields

| Field | Meaning |
|---|---|
| `schema` | `"visual-capture.v1"` |
| `host` | `name` (free text), `platform` (`web`, `macos`, `ipados`, `ios`, `tvos`, `android`, `android-tv`, `windows`, `linux`), `repo`, `sha` (the host build's commit) |
| `oscillux` | `sha` of the Oscillux build the host ran, and `release` when it was a tagged one |
| `device` | `gpu` and `driver` as the graphics API reports them, `refreshHz`, and the frame `width` and `height` |
| `visual` | `id` from `shaders/manifest.json`, catalog `tier` (`lite`, `standard`, `flagship`), and the quality `rung` the governor ran at |
| `track` | the audio input: an `id` and the `sha256` of its bytes (for the reference set, of the uniform golden) |
| `reduceMotion` | `enabled`, and `fromFrame`, the first frame rendered with Reduce Motion on (required when enabled) |
| `transitions` | each visual or scene transition the host ran: `fromFrame` and `frames` |
| `frames` | the frames, as above |
| `flashTransitions` | the host's own per-second counts, `general[]` and `red[]` (one entry per whole second) |
| `gpuMs` | `p50`, `p95`, `p99` GPU time per frame in ms, or `null` where the host cannot measure it |
| `blackFrames`, `frozenFrames` | the host's own counts over the whole capture |

`flashTransitions`, `blackFrames` and `frozenFrames` are the host's claims. The analyzer
recomputes all three from the frames and reports a disagreement as a warning; the frames are the
evidence.

## What the analyzer judges

`node tools/parity/analyze.mjs <dir>/capture.json [--json report.json]` prints one line per
requirement and exits 0 when everything it judged passed, 1 when something failed, 2 when the
manifest or a frame is invalid.

- **R5 flash limits.** Large-area transitions through the pixel auditor
  (`tools/shader/limiter-audit.mjs`), on two geometries kept apart: the WCAG 2.3.1 10° field (a
  third by a third of the frame) and the ITU-R BT.1702 whole screen, each needing more than a
  quarter of the area to change. At most 6 general transitions (3 flashes) in any 1 s window and
  no red transition, on both.
- **R7 black and frozen frames.** A frame with every channel at most 2/255 is black; a frame
  whose RGB equals the frame before is frozen. Either fails unless it falls inside a declared
  transition.
- **R6 Reduce Motion.** When `reduceMotion.enabled`, from 30 frames after `fromFrame`
  (`--settle-frames`): no general or red large-area transition on either geometry, and the 99th
  percentile per-pixel step in relative luminance within 0.04 per 60 Hz frame
  ([visual-uniforms.md](visual-uniforms.md), Reduce Motion) plus one code of quantisation.
  Not run when Reduce Motion is off.
- **R3 parity.** When the capture ran the reference input (same `track.sha256`) at the reference
  size, each frame is compared with the reference frame of the same visual and index: mean
  absolute RGB difference, and the share of RGB values more than 16 codes apart, each within
  the tolerance in `reference.json`. Not run, with the reason, when the input or size differ or
  the reference frames are not rendered. A capture shorter than the reference fails.

## The reference set

`make parity-reference-check` renders every web visual through the visual pass and the present
pass on SwiftShader WebGL2 (Playwright Chromium, no GPU), 12 frames at 480×270 from t = 0 at
dt = 1/60, with the `sine-440` uniform golden as audio and each visual's default preset, into
`out/parity-reference/<id>/`, and fails unless every frame hashes as `reference.json` records.
`make parity-reference` rewrites the hashes after an intended change. The PNGs are not tracked;
they regenerate byte for byte.

To compare a host with the reference, render the same input (the golden's uniforms, the default
preset, 480×270, dt 1/60 from t = 0, beat clock at 0) and write a capture with
`track.sha256` set to the golden's sha256, as `reference.mjs` does. Then
`node tools/parity/analyze.mjs <capture.json>` judges R3 as well.

## The R3 tolerance

`tools/parity/calibrate.mjs <dir>` compares a second host's render of the whole reference set
with the reference. The noise floor is the 95th percentile, over visuals, of each visual's worst
frame; the tolerance is twice the floor, never tighter than ADR-0232's starting tolerance (mean
2/255, at most 0.5% of values over 16/255). `--write` records it, with the floor, both renderers
and the visuals over it, in `reference.json`. Visuals over the tolerance are parity defects to
fix, not noise to absorb.
