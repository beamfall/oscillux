<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Frame flash limiter: count area luminance change, not moving pixels

Ticket: **CORE-3327** (P1, motion counted as flashing), Corvint Tasks, beamfall core queue. This
change covers the limiter measure (model and GPU passes). The ADR-0232 amendment and its safety
review, the runtime regular-pattern rule and the pixel auditor's measure are open (see "Open").

## Why

A pixel that fires now or fired within the coverage interval, in any direction and channel, adds 1
to one area count per sub-block, and a window over a quarter of the field is over. Moving detail
with more than 0.1 relative-luminance contrast puts about half its pixels in "rose recently" and
half in "fell recently", so any moving texture over a quarter of a field puts it over, though the
field's mean luminance barely changes. The 2026-11-23 audit measured Space Flight and Ocean Glide
(64acf22^, 480x270, loud audio) over in 230 and 238 of 240 frames, holding 20.2% and 17.5% of the
frame on average, while the mean of the same 10° windows changed 1 and 3 times a second. WCAG
2.3.1's general flash is a pair of opposing changes in relative luminance over an area; moving
content changes many pixels but does not reverse an area's luminance.

## What Changes

- **Latest direction per pixel.** Per pixel and channel (luma, red), the direction it last changed
  in: the direction it fires in now, else the newer of its recent stamps; two recent stamps of the
  same unit cancel.
- **Net area per sub-block.** Per channel, pixels firing now and pixels that fired only recently
  are netted apart: a sub-block's count is `min(union, sum over channel and class of |rose -
  fell|)`, where `union` is the old count (pixels firing now or recently in any direction or
  channel). It is never more than before. Netting the classes together let the pixels a drifting
  flash had just left (fell recently) offset the pixels it lit (rise now), which admitted a second
  red transition in a second in the CORE-3281 adversarial case 13; apart, they add. Windows sum
  sub-block counts as before, and a cell's count is the sum of its sub-blocks'.
- **Passes.** `rows.glsl` writes, beside the union and direction bits, the luma and red counts
  (rose now, fell now, rose recently, fell recently) as bytes of `z` and `w`; a row of a sub-block
  column holds at most 128 pixels, so a byte never carries. `reduce.glsl` sums them unpacked and
  writes the net count in `x`.
  `common.glsl` gains `limiterLatest`. The rows and reduce textures were already `RGBA32UI`, the
  cells, windows, grant and output passes are unchanged, and no pass gains a binding.
- **Model.** `limiter-model.mjs` gains `latestDirections` and nets per sub-block in the same order.

## Safety argument and its limits

- A full-frame or large-area flash is caught as before: every pixel of a flashing area fires the
  same direction in the same frame, so its sub-blocks net to their union, and the pixels it left
  count as well. A pixel that rose recently and falls now counts as a fall, so a reversal is never
  netted against its own earlier change.
- Opposite-phase patches at least a sub-block across are caught as before: each sub-block nets
  within itself only, and the window sums absolute sub-block counts.
- **Regression: fine reversing patterns.** A pattern finer than a sub-block that reverses in place
  (a 4 px or 1 px checkerboard, stripes over part of every sub-block) nets to near zero and is no
  longer limited. A drifting fine grating and a reversing one are the same signal at the pixel
  level, so the measure cannot both pass motion and limit fine reversals; the ticket assigns them to
  a separate regular-pattern rule, which is not built. "Fine reversing patterns" is removed from the
  spec, and its tests are kept as known gaps that fail loudly once they start passing. The catalogue
  is still screened offline by `limiter-pattern.mjs` (`limiter-red-audit --max-pattern-frames`).
- **Gaming.** Netting counts pixels, not luminance: in a sub-block where as many pixels fall by
  just over a step as rise to white, the area's mean rises by far more than a step and nets to
  zero. Content that does this is a moving or reversing pattern; it is left to the
  regular-pattern rule and the ADR-0232 review.
- **Residual motion cost.** Netting helps only detail finer than a sub-block that moves slowly
  enough for its rising and falling edges to balance inside a sub-block in each class. A model
  probe at 320x180 (random black and white texture, 120 frames) held, on average, 0% of the frame
  for 2 px squares drifting 1 px every 3 frames (43% before), 7% at 1 px every 2 frames (44%), 43%
  at 1 px a frame (47%), and 39% for 4 px squares at 1 px every 2 frames (40%). Coarser or faster
  motion needs window-scale netting of area luminance, which changes the cells and windows passes
  and admits counterphase half-window patches; it is for the ADR-0232 amendment.
- **Auditor.** `limiter-audit.mjs` still counts per pixel in either direction. It now reports
  unheld motion and fine reversals as large-area transitions that the limiter admits, so the
  catalogue red audit's luma ceiling (`--max-luma 6`) can fail on moving visuals until the auditor
  adopts the same area measure. That choice belongs to the ADR-0232 amendment.

## Open (CORE-3327 criteria not met by this change)

1. ADR-0232 amendment and its reviewed safety argument (area luminance, opposing pairs, the
   regular-pattern rule).
2. A runtime regular-pattern rule restoring the fine-pattern limits.
3. The auditor's measure (above).
4. The Space Flight / Ocean Glide hold measurement (under 1.5% held, lumaOut <= 6, redOut 0).

## Acceptance evidence

- `make limiter-check` (re-recorded vectors; WebGL2 and Metal bit-exact with the model).
- New model tests: a fine texture drifting over the whole frame is never held (fails on the parent
  model: 43% held); a 10 Hz flash over half the frame beside the drifting texture is still limited to
  6 luma transitions a second. Every other model test passes unchanged except the fine-pattern
  cases (now pinned as known gaps) and the paired-grant cases, moved to a 20 px checkerboard.

## Hosts

No new binding and no format change. Hosts take the change by re-vendoring the generated rows and
reduce passes (and `common.glsl`, which every pass includes).

## Rollback

Revert the change and cut a patch release; hosts re-vendor.
