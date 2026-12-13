<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# VISAUDIT0926-SHADERS-RENDER-HOST-STATS-1 evidence

Ticket: CORE-0118. This file goes in with the code commit. Host: Apple M2 Max, macOS 27.2.1,
node 22.24.0, Playwright 1.61.1 Chromium from `tools/shader/package-lock.json`. 2026-12-11.

## Change

- `tools/shader/render.mjs` reports `luma` (and the 8x8 grid behind `blob`) as linear relative
  luminance with BT.709 weights, from `tools/shader/luminance.mjs`. This is the measure the
  flash and limiter tools use. Two things keep BT.601: `coverage`, and the Metal render diff,
  which must match `metal-smoke.swift`.
- `--backend gpu|swiftshader`. `gpu` is the default (ANGLE Metal on macOS, `--enable-gpu
  --ignore-gpu-blocklist`, the same flags `limiter-check.mjs` passes for GPU runs).
  `swiftshader` is the old CPU path. Each run prints the backend and the WebGL renderer.
  `--help` prints the usage and exits 0.
- Nothing recorded reads render.mjs stats. No conformance or limiter vectors moved.

## Stats line per backend

`node tools/shader/render.mjs shaders/manifest.json --only aurora --frames 96 --backend B`:

| backend | renderer | stats line |
|---|---|---|
| gpu | ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Max, Unspecified Version) | `aurora ok coverage=0.676 clip=0 blob=0 luma=0.027` |
| swiftshader | ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver) | `aurora ok coverage=0.676 clip=0 blob=0 luma=0.027` |

The origin/main tool (BT.601 on code values, SwiftShader) printed `luma=0.109` for the same visual.

All three runs exit 2 because of the same MSL-FAIL: this host has no Metal Toolchain (`xcrun
metal`: "missing Metal Toolchain"). That is a host problem and predates this change.

## Checks

- `node tools/shader/test-render-luma.mjs`: 2/2. Pure red, green and blue give 0.2126, 0.7152
  and 0.0722 (±0.001), and `render.mjs --help` names `--backend gpu|swiftshader`. The test is
  wired into `make shader-test`.
- `make shader-test`: exit 0. `make spdx`: ok, 436 files.
- Not run: the full Oscillux `make gate`. Per the lane rules, only scoped checks run on the Mac.
