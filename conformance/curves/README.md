<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Curve vectors

263 independently evaluated cases: 242 `smartPresetEval` samples extracted from
all positive vendored behavior fixtures at TypeScript revision `7caa4d1`, plus
21 explicit boundary cases. The original fixture basename and sample index are
retained in `source`; `reference_want` retains the original published value.
The deliberately perturbed negative fixture was excluded from valid inputs.

The pinned `evaluateCurve` was executed through Node's type stripping; its result
is `want`. The pinned Swift `evaluateSmartPresetCurve` at `ce290a3` was compiled
and executed on the same cases; its result is `swift_want`. The Swift source test
`testFullBehaviorMatrixReproducesReferenceTraces` checks those same published
curve samples. No Rust output generated an expected value.

Boundary cases cover negative-half rounding, signed zero, wrap, clamp, single
bounds, smoothing order, negative envelope time, optional envelope peak, every
easing and every LFO shape in beat units. TypeScript wins the two negative-half
rounding disagreements. Published comparison tolerance is 1e-6; the explicit
negative-half and signed-zero tests are exact.

Five additional `Oscillux:` cases and two invalid envelopes are hand-calculated.
With a one-second time constant and delta ln(2), smoothing moves halfway along
the short arc: 350 to 390 gives 10 modulo 360, -170 to -210 gives 170 in
[-180, 180), and 7 to 9 gives 0 modulo 8. A zero release time holds the peak;
release starting at attack completion leaves 3/4 after one of four seconds.
Negative release times and positive times before attack completion are invalid.

The scratch generator/evaluator programs remain outside this repository. The
fixture file records both pinned revisions through this README and its metadata.
See `docs/portable-math.md` for tag meanings and rejected input behavior.
