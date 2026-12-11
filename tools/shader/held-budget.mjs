// SPDX-License-Identifier: AGPL-3.0-only
// The held-pixel budget of limiter-red-audit.mjs (CORE-2670, CORE-3280): a visual fails when the
// mean fraction of pixels the limiter held over the run exceeds maxHeld, or the largest fraction
// held in any one frame exceeds maxHeldPeak. Judged on raw pixel counts, since a rounded fraction
// could pass a few pixels over the budget. Pure, so tools/shader/test-content-rule.mjs checks it
// without a browser.

// results: limiter-red-audit rows ({ id, heldMean, heldMeanPx, heldMax, heldMaxPx, pixels }).
// Returns one { id, reason } per failing visual, in input order; an infinite budget never fails.
export function heldBudgetFailures(results, { maxHeld = Infinity, maxHeldPeak = Infinity } = {}) {
  const failures = [];
  for (const r of results) {
    const reasons = [];
    if (r.heldMeanPx > maxHeld * r.pixels) reasons.push(`mean ${r.heldMean} of the pixels, over --max-held ${maxHeld}`);
    if (r.heldMaxPx > maxHeldPeak * r.pixels) reasons.push(`${r.heldMax} of the pixels in one frame, over --max-held-peak ${maxHeldPeak}`);
    if (reasons.length) failures.push({ id: r.id, reason: reasons.join('; ') });
  }
  return failures;
}

// The verdict with an allowlist (the Makefile's HELD_ALLOW): an allowed visual over the budget is
// reported but does not fail; one that is not over the budget, or not measured at all, is a stale
// entry and fails, so the list shrinks as visuals are fixed.
export function heldBudgetVerdict(results, budget, allow = []) {
  const over = heldBudgetFailures(results, budget);
  const allowSet = new Set(allow);
  const measured = new Set(results.map(r => r.id));
  return {
    failures: over.filter(f => !allowSet.has(f.id)),
    allowed: over.filter(f => allowSet.has(f.id)),
    stale: allow.filter(id => !measured.has(id) || !over.some(f => f.id === id)),
  };
}
