<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Frame flash limiter: count area luminance change, not moving pixels

Ticket: **CORE-3327** (P1, motion counted as flashing), Corvint Tasks, beamfall core queue. This
change covers the limiter measure (model and GPU passes), its regular-pattern floor and the pixel
auditor's measure. The ADR-0232 amendment is drafted, not ratified; window-scale netting, needed
for the <1.5% held target, is a separate ticket (see "Open").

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
- **Regular-pattern floor.** A 1 px checkerboard moving 1 px a frame is the same signal as one
  reversing in place, so moving texture cannot buy relief at that pitch. Per sub-block row, the
  limiter scans a window two sub-block lengths either side, across the row and down the row's
  centre column, for each channel's runs of one latest direction (the now class first). A channel
  is regular along a line when its runs alternate direction and the starts of each direction's
  runs are evenly spaced, within 1 px, over at least 3 spacings; it is solid when one direction
  covers the line. The row is inside a regular pattern when a channel is regular across and
  regular or solid down, or regular down and solid across (stripes). Then its changing pixels
  count one by one, as before CORE-3327, and only the rest of the sub-block is netted. A pixel
  firing both directions of a channel now (an invalid texel) also counts on the floor. A sub-block
  counts `min(union, floor + net)`. Firing at all puts a change over the luma or red threshold, so
  the pattern's contrast is the thresholds'. Random texture is rarely regular both ways; on the
  probe below the floor moved no held figure by more than its noise.
- **Passes.** `rows.glsl` writes, beside the union and direction bits, the floor in `y >> 8` and
  the netted pixels' luma and red counts (rose now, fell now, rose recently, fell recently) as
  bytes of `z` and `w`; a row of a sub-block column holds at most 128 pixels, so a byte never
  carries. `reduce.glsl` sums them unpacked and writes `min(union, floor + net)` in `x`. The scan
  reads up to 5 sub-block widths across and 4 sub-block heights plus a row down per changing row,
  and skips the down scan when the row is neither regular nor solid across; a still row costs
  nothing more.
  `common.glsl` gains `limiterLatest`. The rows and reduce textures were already `RGBA32UI`, the
  cells, windows, grant and output passes are unchanged, and no pass gains a binding.
- **Model.** `limiter-model.mjs` gains `latestDirections`, `regularScan`, `regularPattern` and
  `ambiguous`, and nets per sub-block in the same order.
- **Auditor.** `limiter-audit.mjs` counts the same net area over the limiter's sub-block grid:
  each pixel's latest fresh direction per channel, the same floor, and the remaining pixels of a
  sub-block weighted so the sub-block adds its net change (in a direction test its excess of that
  direction, in a channel test `|rose - fell|`, in the combined test the channels' sum), so the
  runtime and the auditor agree.

## Safety argument and its limits

- A full-frame or large-area flash is caught as before: every pixel of a flashing area fires the
  same direction in the same frame, so its sub-blocks net to their union, and the pixels it left
  count as well. A pixel that rose recently and falls now counts as a fall, so a reversal is never
  netted against its own earlier change.
- Opposite-phase patches at least a sub-block across are caught as before: each sub-block nets
  within itself only, and the window sums absolute sub-block counts.
- **Fine reversing patterns stay limited.** The floor keeps the per-pixel count for regular,
  high-contrast patterns at or below sub-block pitch, so the 1 px red checker (OSC-0030) and the
  4 px checker (CORE-2515) are held exactly as before (their vectors are unchanged), and a 1 px
  checker drifting a pixel a frame is held like one reversing in place. Net-area relief applies
  only to texture that is irregular or below the thresholds' contrast.
- **Coarse reversing patterns stay limited (r4).** Checks of one to two sub-blocks (6 to 10 px at
  320 x 180, about 0.5 to 1°) are too wide for the floor's window to see three periods, yet their
  boundaries cut sub-blocks so rise and fall net: r3 held none of a 4 Hz checker of 6, 7 or 10 px
  checks over 0.35 of the frame width, which the parent held. The edge floor counts a row pixel
  by pixel when every pixel fires in a channel with exactly one change of direction and each end's
  direction continues past the row; drifting fine texture almost never satisfies all three, so
  its relief is unchanged (0 held), and vector `coarse-checker-reversal` is held again.
- **Gaming (r3).** The r2 review showed that netting counts alone admits four flashes the
  per-pixel limiter held: in a sub-block where as many pixels fall by just over a step as rise to
  white, or red falls as little as saturated red rises, the counts net and the area's mean still
  swings at 10 Hz; a 1 px checker with random row phases or a static column per sub-block breaks
  the floor's exact alternation and nets to nothing. Three rules close them:
  - *Light check.* A sub-block's netted pixels firing now must change the light no more than their
    net count can: the signed sum of their luma sizes (and red sizes) under a step past |rose -
    fell| times full scale. Otherwise the sub-block counts its union. Sizes are the trackers' own
    distances from their references, so this is the general-flash and red-flash measure itself.
  - *Reversal.* A pixel that fires one way with an opposite stamp no older than 4 units (of 15 a
    second), or holds near stamps of both, is flashing itself, not passed by moving detail: it is
    not netted. Moving detail crosses a pixel once; 4 units keeps a 2 px texture drifting 1 px
    every 3 frames unheld.
  - *Concurrent area.* However a window nets, its pixels firing now in one direction (luma up,
    luma down, red up, red down; netted pixels and the whole floor) flash together, so a window
    is also over when one direction's count is over the limit. With sub-block windows the sum is
    exact; with cell windows each cell gives its largest direction, which counts at least as much.
  A red change no tracker sizes (the chromaticity step, or a red memory the tracker lost) is not
  netted.
- **Residual motion cost (partial relief, accepted).** Netting helps only detail finer than a
  sub-block that moves slowly enough for its rising and falling edges to balance inside a
  sub-block in each class. A model probe at 320x180 (random black and white texture, 120 frames)
  held, on average, 0% of the frame for 2 px squares drifting 1 px every 3 frames (43% before),
  6% at 1 px every 2 frames (44%), 39% at 1 px a frame (47%), and 38% for 4 px squares at 1 px
  every 2 frames (40%). Coarser or faster motion needs window-scale netting of area luminance,
  which changes the cells and windows passes and admits counterphase half-window patches; it is a
  separate ticket.
- **Auditor agreement.** The auditor's net weights spread a sub-block's net change over the
  pixels a test counts there, so its windows hold the limiter's sub-block counts wherever a window
  covers whole sub-blocks, and partial sub-blocks pro rata. Its floor is the limiter's rule on its
  own trackers.

## Open (CORE-3327 criteria not met by this change)

1. Ratifying the ADR-0232 amendment (drafted in core-private) and its reviewed safety argument.
2. Window-scale netting for the <1.5% held target on Space Flight and Ocean Glide (separate P2).
3. `limiter-check --metal` and `limiter.mjs --check` with the pinned glslang 16.6.0. Homebrew's
   16.7.0 reproduces every r2 HLSL golden byte for byte.
4. **Staggered per-pixel flashing (r3 residual).** A 1 px checker whose pixels reverse 0 to 2
   frames apart at 3.75 Hz stays under the reversal window and never fires one direction over the
   limit in one frame: under r3 about a third of a tile's output pixels each still change more than
   3 times a second, though in-phase area transitions stay within 6 (the per-pixel limiter: none).
   The same per-pixel measure reads 37% for the drifting texture the change exists to pass, so it
   is the price of motion tolerance, not of these rules; it needs the safety review's ruling.
5. The pixel auditor (`limiter-audit.mjs`) still nets counts the r2 way; recent classes net counts
   only (no stored sizes).

## Acceptance evidence

- Re-recorded vectors equal to the parent's (the floor restores the two checker cases); WebGL2
  bit-exact with the model.
- New model tests: a fine texture drifting over the whole frame is never held (fails on the parent
  model: 43% held); a 10 Hz flash over half the frame beside it is still limited to 6 luma
  transitions a second; a 1 px checker drifting a pixel a frame is held (fails on net area without
  the floor). Every other model test passes unchanged, the fine-pattern cases included.
- r3: the r2 review's four attacks (irregular luma and red balancing, a checker with random row
  phases, a checker with a static column) and three more (a checker staggered by up to 2 frames,
  a 3.75 Hz luma balance over a fifth of the area, saturated red balanced by desaturating red) are
  held, each also held by the per-pixel limiter, while the drifting texture is still never held.

## Hosts

No new binding and no format change. Hosts take the change by re-vendoring the generated rows and
reduce passes (and `common.glsl`, which every pass includes).

## Rollback

Revert the change and cut a patch release; hosts re-vendor.
