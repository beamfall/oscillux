<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Space Flight moves colour, not brightness

Ticket: **CORE-3274** (Corvint Tasks, beamfall core queue). Follows `flights-steady` (CORE-3273..3275)
and `fractal-flight-steady` (CORE-3272).

## Why

After `flights-steady`, Space Flight (`shaders/originals/visuals/space-flight.glsl`) still trips
the ADR-0232 frame limiter heavily under loud audio: measured on `origin/main` with
`tools/shader/limiter-red-audit.mjs --only space-flight --audio loud --beats 32`, `lumaIn` is
40/s, `heldMean` is 0.1045 and `heldMax` is 0.3645 (the target is `heldMean <= 0.015`,
`heldMax <= 0.15`, `lumaOut <= 6/s`, no red transition).

Four concrete causes remain:

1. **Planet body and rings (`sfPlanet`).** The bright inner ring band omits the ring-plane pixel
   footprint `fw`, the audio spectrum adds `1.6 * eq^2 * grooves` of brightness across the entire
   ring plane, and the planet's blazing sunlit limb (`1.6 * dif`, `2.6 * wrapL^3` rim, `1.3` halo)
   sweeps high-luminance contrast across dark space as the world passes the camera.
2. **Asteroid rocks (`sfField`).** Tumbling rocks sweep sharp dark-to-bright transitions across
   the sky (`2.8 * dif` sunlit faces, bright rims, frost glints and `1.8 * bassL` glowing seams).
3. **Star streaks (`sfWarp`).** Streaks brighten with `u.treble` and `u.bassImpact` and accumulate
   bright heads as hundreds of streaks rush outward during bursts, crossing the 0.10 relative
   luminance step across large areas of dark sky.
4. **Nebula audio and beat response (`sfNebula`).** The nebula's brightness currently bounces with
   `u.bassImpact`, `u.mid` and `u.bass` without locking to the beat clock (`beat-lint` reports
   `NO-BEAT`).

## What Changes

- **Recolour at steady luminance (`sfAtLuma`).** Audio drives hue and colour temperature on the
  nebula, rings, rocks and streaks rather than large-area brightness swings.
- **Planet and rings (`sfPlanet`).** Filter the bright inner ring band over `fw`; replace the
  additive `eq^2` ring brightness flash with equal-luminance palette recolouring; soften ring
  groove/gap luminance contrast while keeping vivid chromatic bands; pull the planet surface,
  limb rim and halo luminance toward a steady ceiling with richer shadow fill so the passing
  world stays colourful without slamming pixels across the 0.10 luma step.
- **Rocks (`sfField`).** Keep warm-sunlit vs cool-nebula chromatic contrast on the rocks while
  narrowing their luminance jump against the sky behind them and moving bass seam response toward
  colour rather than brightness spikes.
- **Streaks (`sfWarp`).** Widen minimum streak width slightly for smooth banking anti-aliasing,
  drive streak response via colour/saturation instead of treble/bass brightness multipliers, and
  keep individual streak luminance deltas gentle while preserving the vivid burst tunnel.
- **Nebula and beat response (`sfNebula`).** Move bass/mid nebula response into warm/cool hue
  shifts at steady luminance, carry the scene's overall brightness in the smooth nebula/ambient
  glow so `render.mjs` `meanLuma` stays within 10% of `origin/main` (0.193), and add a gentle
  beat-locked swell (`SF_NEBULA_BEAT`) on the dim nebula so `beat-lint` passes with zero flashes
  and negligible limiting.
- **Portrait consistency.** Use `sfPx1(u)` for visitor glow width (`pxw`) as well as streaks,
  stars, rings and jellies.

Measured on `limiter-red-audit.mjs --only space-flight --audio loud --beats 32`:
- `origin/main` (after `flights-steady`): `lumaIn` 40/s, `heldMean` 0.1045, `heldMax` 0.3645, `beat-lint` `NO-BEAT`, `render.mjs meanLuma` 0.193.
- This change: `redIn` 0, `redOut` 0, `lumaIn` 4/s, `lumaOut` 4/s, `heldMean` 0.0085, `heldMax` 0.122, `beat-lint` `ok` (`luma r=0.801, lag=0, swing=0.0144, flashes/s=0`), `render.mjs meanLuma` 0.193.

## Non-goals

- The frame limiter itself (CORE-3238), Neon Run (CORE-3273) and Ocean Glide (CORE-3275).
- Archiving `flights-steady` (tracked separately once all three flights meet owner review).

## Failure modes

- If Space Flight reads flat, widen the warm-vs-cool hue contrast on planets, rings, rocks and
  streaks rather than raising their luminance jump over the sky.
- If `heldMean` or `heldMax` rises again, check moving foreground layers (planet limb, rings,
  rocks, burst streaks) crossing the 0.10 linear luminance threshold over dark sky.
