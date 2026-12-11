<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# VISPARITY0927-SHADERS-POST-1 evidence

Ticket: CORE-0129. Branch `claude/cl-0129`. Code commit
`0e12fe39920e52e44bea9549e4e832961141c25b` (the commit after it adds only this file). Host:
Apple M2 Max, macOS; glslangValidator 16.6.0, SPIRV-Cross 1.4.357.0. 2026-12-01.

## Checks

| Check | Result |
|---|---|
| `make shader-verify` | ok: 12 GLSL ES 3.00 host passes, 16 GLSL 450, 16 MSL, 14 HLSL; HLSL goldens match; DXC/FXC validation SKIPPED (not on this host) |
| `make present-v2-check` | ok |
| `make present-v2-gpu` | ok; contact sheets in `out/present-v2/` |
| `make switch-transition-check` | ok: Metal vs vectors, 75 cases, max diff 1.535e-6 |
| `node tools/shader/test-limiter.mjs` | ok: 110/110, including the OSC-0030 one-pixel red checker |
| `make limiter-check` | ok, run step by step (each target step, rc 0): vectors 44 cases match the model; uv check; `limiter.mjs --check`; `limiter-check.mjs --metal` ran WebGL2 (SwiftShader) and Metal, all 44 cases match |
| `openspec validate --all --strict` | 18 passed |

## Limiter (OSC-0029, OSC-0030, OSC-0032)

Reference model, auditor transitions per 1 s window, input -> output:

| Case | Input | Output |
|---|---|---|
| 1 px red checker, 60 Hz (OSC-0030, planted sub-block red) | red 60 | red 1 |
| orange/blue 10 Hz | red 20 | red 1 |
| 15 frames red / 15 green | red 20 | red 1 |
| white/black 30 Hz | luma 60 | luma 6 |
| opposite-phase patches | luma 16 | luma 4 |
| strips at 384 x 216 | luma 20 | luma 6 |

The planted checker keeps every 2x2 sub-block mean constant; the limiter still holds it to 1 red
transition a second (the auditor's 1 s budget admits one). New vector `red-pixel-checker-60hz`.

## Post-chain parity (OSC-POST-PARITY)

Metal present pass vs the reference model (`present-model.mjs`), 8-bit codes:

| Image | Max diff | Differing |
|---|---|---|
| ramp v1 / v2 | 0 / 0 codes | 0/2448, 0/2448 |
| gradient v1 / v2 | 0 / 1 code | 0/368640, 1/368640 |

Retired upstream chain (beamfall-web before `3a05405`: per-channel ACES fit, chroma split,
vignette) vs v2: per-channel ACES (v1) shifts hue up to 43.4 degrees (mean 8.8) and bands in
runs of 71 px; v2 keeps hue within 1.6 degrees (mean 0.19) with runs of 29 px. 1/255 parity
with the upstream goldens would undo CORE-0108's hue-preserving tone map, so it is not a
target: an owner decision. Parity here is cross-leg, model vs Metal within 1 code.

## Leg sha256 (first 16 hex; full values in each bundle's `index.json`)

Bundles from `bundle-legs.mjs <leg> . <out> v0-cl0129 0e12fe3...`. `index.json` sha256:
msl `118863e5ab51463361980ee7a265fc7c3b4447222ce75178936d9ca02d68f4a4`, glsl300
`5eea16753626f6c2f9287065b7b62a56db9aaf83becb2b09dd8a7a24c4240a60`, hlsl
`a6f8ec08e290bd6ed434cbcd080d910279a7b63ed2228ad265b760509b884ea1`.

| Pass | msl | glsl300 | hlsl |
|---|---|---|---|
| `limiter/cells` | `5cd770c6098dbc93` | `ec670899794c73d6` | `9b5757f1c977a5e2` |
| `limiter/grant` | `01401c56a741238b` | `e3420f7656c68469` | `76f4c552cad6b2be` |
| `limiter/output` | `6d4ba177461f3582` | `520223d6f65319c7` | `6c776f118cee8a6c` |
| `limiter/reduce` | `c46c905d9b43b07c` | `4a557a4c25eafbc0` | `2d9634382776022d` |
| `limiter/rows` | `947b01bf7d25e7bb` | `b9a91a7476f28aa6` | `5a5abe38b4268217` |
| `limiter/windows` | `dc52a229b3d53562` | `f1c3cab2a7940d62` | `a25d9e420d301f1a` |
| `post/bloom-down` | `591cc6fe475536ae` | `c9de3b132e895cb0` | `dd30ddb4b6e744b7` |
| `post/bloom-prefilter` | `2874873fc6d9b011` | `b2dcbbbad6c808d5` | `04b89797209116f0` |
| `post/bloom-up` | `274989bf4c718923` | `e3930471875df89c` | `0d16b037c493fae4` |
| `post/present` | `c3608b621989a184` | `8b1d056b72716883` | `78bbb3973766cb1f` |
| `switch/switch` | `5fe6ba747e257857` | `81d08c2fec7c9111` | `28e25a537c70fc8e` |
| `switch/switch-fetch` | `-` | `-` | `905c94306af041b6` |

## Deferred

- HLSL compiler validation with DXC/FXC (OSC-0024 residual): needs a Windows host.
- WebGL2 present pass vs model (the web leg of the parity row): closed by the CORE-0129 follow-up.
  `make present-v2-check` now renders the ramp, gradient and ends through the GLSL ES 3.00 pass in
  the pinned Playwright Chromium and holds every code to at most 1 from the model (SwiftShader,
  2026-12-11: ramps 0 codes, dithered gradient max 1 code on 1 of 368640 channels, ends exact).
- 1/255 parity with the retired upstream chain: not a target (see above), owner decision.
