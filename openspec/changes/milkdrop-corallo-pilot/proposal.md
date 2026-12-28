<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Corallo: faithful MilkDrop port and reusable visual techniques

Ticket: OSC-0066

## Why

MilkDrop presets combine persistent image state, multi-scale blur, waveform geometry and
audio-timed injection to produce pictures that a single stateless shader cannot reproduce.
The first single-pass Corallo sketch rendered, but owner visual review rejected its smooth
cells and synthetic rings as a poor match. This change treats visual parity across the
Beamfall clients that host Oscillux as its acceptance target.

## What changes

- Translate custom shader stages offline and render supported custom polygons, audio waves, spectrum and sampler inputs.

- Extend version handling, scalar equations and default feedback/wave rendering. Measure the same 99 files at each revision.
- Offer optional accent shaping at the common reaction sampler so all visuals can use it through existing uniforms.

- Compile curated .milk files offline into versioned programs, including inspectable audio response equations.

- Establish a deterministic reference capture for M0Rf30's MIT-licensed Corallo Vivo preset,
  source commit 3c2c5170f4238363594f4c6bf2f4f0050ecfbc2a, including synthetic stereo
  audio, frame times, source and renderer version.
- Extend Oscillux with portable, declarative multi-pass state and blur targets and a
  time-aligned stereo waveform input. Preserve current visuals' fixed-input contract.
- Port the preset's state update, waveform rings and colour composite into Oscillux shaders.
  Preserve the author's notice and add no runtime .milk loader.
- Capture web and native host output from the same fixture, review visual parity and check
  safety, reduced motion, performance and memory.
- Document the reusable authoring and rendering techniques for later curated ports.

## Risks and constraints

- Replacing the source's blur state or waveform samples with procedural noise or spectrum
  contours cannot meet the parity target.
- Additional render targets cost GPU memory and bandwidth. Each client needs a bounded tier
  budget and a defined fallback when decoded PCM is unavailable.
- Feedback growth may create broad or red flashes. The frame limiter and visual-capture
  checks remain mandatory.

## Extended offline compatibility

Resolve explicit local texture assets and expand deterministic equation evaluation for OSC-0066.

Extend OSC-0066 offline previews with motion vectors driven by the feedback mesh.

Add bounded shader iteration and the legacy fShader hue effect to OSC-0066 previews.

Diagnose remaining OSC-0066 presets with bounded equation memory, shader compatibility and explicit recovery for malformed inputs.

## Matched feedback experiment (OSC-0066)

Use the pinned MilkDrop 2020 Metal captures to evaluate feedback geometry and pass ordering in the offline mesh preview. Keep analysis input, preset hashes, options and capture times fixed. Check additional collections separately without distributing their files.

Support preset blur ranges seen in the additional original and En D collections. Limit changes to offline feedback, including the timing of filtered history.

Correct the custom waveform inputs that feed later warp frames. Use the reference port's stereo amplitude convention and centered smoothing while keeping raw analysis bands fixed.

## Equation and waveform fidelity (OSC-0066)

Match the preview interpreter's random values and isolation to the pinned Metal engine. Trace residual divergence through the waveform and shape passes with the same reference images. Retain deterministic replay and the existing work limits.

## Waveform and motion vector precision (OSC-0066)

Preserve the pinned renderer's stroke coordinates and colors as they enter the feedback buffer. Small changes in edge coverage can spread across the display when a preset repeatedly samples earlier frames.

Match integer remainder precedence in the reference equation parser so coordinate tests select the intended region of the warp mesh.

Apply the existing single-precision rounding policy to the outer zoom power, rotation and cosine inputs. Generate cases from independent mathematical operands and Darwin library results. Keep normalized layer geometry separate from the default stereo waveform.

Limit clip-space strokes to the fixed thin stereo pipeline. Wider changes reduced similarity on other waveform and custom shader paths in the 99-preset comparison.

## Composite radius and shader initializers (OSC-0066)

Match the pinned Metal compiler’s treatment of grouped scalar shader constants and its separate display mesh radius. Preserve the source waveform and textured outline geometry as they reach the next composite. Recheck the paired collection and four complete reference sequences.

Preserve the order of row-vector rotations and interpolate display angles on the same grid as the radius, including the duplicated axes.

## Feedback and fixed display audit (OSC-0066)

Compare the offline renderer across the full curated sample. Correct custom stroke positions, oscillator arithmetic, texture sampling and the way the fixed display draws tint, video echo and filters. Use the pinned Metal renderer as the oracle. Keep the trace profile intact and select corrections by renderer semantics and numeric operands only.

The audit also found duplicate shape rows in recovered presets and mismatches in the fixed circular and rotating waveforms. Follow the reference reader's last assignment rule during recovery, preserve the warning, and use the same packed color and center shading conventions as other fixed strokes.

## Precision in translated feedback pairs (OSC-0066)

Match the pinned Metal renderer on presets that feed stretched coordinates, scalar shader lengths, polar angles and textured polygon positions back into later frames. Compare the original composite without diagnostic tone mapping. Retain explicit tone mapping as a separate option.
