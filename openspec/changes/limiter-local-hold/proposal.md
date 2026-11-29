<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Frame flash limiter: hold only inside over windows, from the current frame

Tickets: **CORE-3281** (hold only the over-limit windows; no previous-frame content in a held
pixel) and **CORE-3327** (motion counted as flashing; its no-ghost criterion), Corvint Tasks,
beamfall core queue. CORE-3280 (content rule and held-pixel budget gate) is context only.

## Why

The grant is one decision for the whole frame, and the output pass holds every pixel that fires
in a direction the grant did not admit, anywhere in the frame. Motion in one corner that puts one
window over the area limit therefore holds moving pixels everywhere, including where no window is
over. A held pixel also shows the previous output: a denied fall mixes the input with the previous
output, a denied rise starts from the previous output's hue, and the last fallback is a mix from
the previous output. Owners see the result as ghosts and stutter on moving content.

## What Changes

- **Local hold.** A pixel is held only when it fires in a direction the grant did not admit *and*
  its sub-block lies inside a window that is over the area limit. Every other pixel shows the input.
  The windows pass writes, per cell, a 16-bit mask of the cell's sub-blocks that lie inside no
  over window (exact at sub-block resolution with a sub-block window; whole cells with a cell
  window). It marks the released sub-blocks rather than the held ones so that a zero-filled
  `R32UI` texture bound in its place holds as before this change rather than not at all (a host
  must still bind one: see Hosts). The cells pass's over word becomes a mask of its 16 window origins, so the windows pass
  can place each over window. The output pass reads the windows pass's texture (`uW`, a new fifth
  input). The grant, its tokens and its held bits are unchanged.
- **Held colour from the current frame.** A held pixel's colour depends on the previous output only
  through its luma (the limit of a denied rise, as now) and through the trackers:
  1. a denied rise shows the input scaled toward black to the limit (no mix from the previous
     output's hue);
  2. a denied fall shows the input raised in its own hue: mixed toward the input at full gain
     (brightest channel 255), then toward white, as little as reaches the band's floor (no mix with
     the previous output);
  3. if that colour still fires, the nearest safe mix from the grey of its luma (unchanged);
  4. if that grey fires too (only a red or chromaticity tracker can refuse a grey inside the luma
     band), the nearest safe mix of the input from the previous output, which never fires
     (unchanged). This is the red analogue of the luma bound. The model counts the pixels that take
     it (`stats.fromPrev`), and the red audit reports the count per visual.

- **Spec.** "Per-pixel holds" is replaced by "Local per-pixel holds": two of its scenarios (a denied
  rise keeps the background's hue; a denied fall shows the colour it showed dimmed) describe the
  previous-frame colour this change removes, and a modified requirement cannot drop a scenario.
  The unarchived `limiter-exact-output` delta now points at the new requirement.

## Safety argument (local hold)

Let a window be any `bcols x brows` sub-block window (or `cols x rows` cell window) that lies in the
grid; by construction every placement of the 10° field (clipped to the frame) is inside one. The
count the windows pass compares with the limit is the pixels whose trackers fire on the input now,
or fired on the output within the coverage interval. A pixel shown unheld fires on the output what
it fires on the input; a held pixel fires a subset. So for every field F:

- If no window containing F is over, take any window containing F. The pixels of F that fire on the
  output now or fired on it within the coverage interval are among those the window counts, so
  there are at most the window's count of them, which is at most the limit: no large-area
  transition can be counted in F.
- If some window containing F is over, every sub-block of F lies inside that window, so every
  pixel of F that fires in a direction the grant did not admit is held, exactly as before this
  change. F's output area can exceed the limit only through admitted directions, and the grant
  admits a direction of an over frame only by spending a token.

The token budgets, the joint channel grant, the paired-luma rule and the recent-channel asks are
unchanged, so the bounds of ADR-0232 (6 large-area luma and 1 red transition a second) hold as
before. The pixel auditor (`limiter-audit.mjs`) is unchanged and remains the oracle; the
conformance tests below still prove that full-frame and over-quarter-field luma and red flashes are
limited.

## Not in this change (CORE-3327)

The measure itself (opposing pairs, area luminance, a regular-pattern rule) is not changed. A
direction split admits counter-phase large patches, a window mean admits partial-area flashes, and
sub-block coherence misses fine reversing patterns, and the pixel auditor shares the measure, so
each needs an ADR-0232 amendment and a reviewed safety argument (CORE-3327 criterion 1). Local hold
removes the frame-wide spread of motion holds, and this change records the held fractions it leaves.

## Failure modes

- A held pixel next to an unheld one can differ more than before: the hold now stops at window
  edges, which are sub-block aligned.
- A denied fall to black shows a grey at the band's floor where it showed the previous colour
  dimmed, and a denied fall to a dark colour whose full gain is still under the floor (a deep blue)
  shows that colour mixed toward white.
- The windows pass reads the over-origin mask of up to (bcols + 6) / 4 x (brows + 6) / 4 cells per
  fragment and places up to 16 windows from each; the cost is measured and recorded in
  `shaders/limiter/README.md`.

## Acceptance evidence

- `make limiter-check` (re-recorded vectors; WebGL2 and Metal bit-exact with the model), new model
  tests (local hold; full-frame and over-quarter-field luma and red flashes still limited; held
  colour independent of the previous output's colour beyond its luma), `make limiter-hold-check`
  and the catalogue red audit under loud audio (lumaOut <= 6, redOut <= 1 a second).
- Frames of affected visuals under loud audio, before and after.

## Hosts

The output pass gains a texture input (`uW`, after `uG`). Hosts re-vendor the generated passes and
bind the windows texture to the output pass at texture index 4; repin tickets are filed for each
host. The host must assign `uW` its own texture unit and bind an unsigned integer texture there:
left at its default unit 0, `uW` shares a unit with the floating-point `uFrame` and WebGL2 and
OpenGL ES reject the draw (`INVALID_OPERATION`), so the output is not written at all. A host that
cannot yet bind the windows texture binds a zero-filled `R32UI` texture instead, which reads 0
everywhere and holds frame-wide as before this change.

## Rollback

Revert the change and cut a patch release; hosts re-vendor and drop the binding.
