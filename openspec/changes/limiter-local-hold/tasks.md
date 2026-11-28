<!-- SPDX-License-Identifier: AGPL-3.0-only -->
## 1. Model and passes

- [ ] 1.1 Local hold in `tools/shader/limiter-model.mjs`: per-origin over flags, the over-window
      sub-block map, holds only inside it
- [ ] 1.2 Held colour from the current frame in the model (a pure, exported function)
- [ ] 1.3 The same in `shaders/limiter/cells.glsl`, `windows.glsl`, `output.glsl` and
      `common.glsl`, bit for bit; `uW` on the output pass in `LIMITER_PASSES` and both GPU harnesses
- [ ] 1.4 Model tests: local hold, real flashes still limited, held colour independent of the
      previous output's colour beyond its luma; re-record the vectors
- [ ] 1.5 READMEs and the changelog

## 2. Verify and close

- [ ] 2.1 Run `make limiter-check`, `make limiter-hold-check` and the catalogue red audit
- [ ] 2.2 Frames of affected visuals under loud audio, before and after
- [ ] 2.3 File host repin tickets
- [ ] 2.4 Run `openspec archive limiter-local-hold` after landing
