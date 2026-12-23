// SPDX-License-Identifier: AGPL-3.0-only
// Checks the host governor port (governor.mjs) against conformance/governor.
import { readFileSync } from 'node:fs';
import { Governor, GOVERNOR_DEFAULTS, validGovernorConfig } from './governor.mjs';

const load = name => JSON.parse(readFileSync(new URL(`../../conformance/governor/${name}`, import.meta.url)));
const ref = load('reference.json');
const failures = [];
const near = (a, b) => (a === null || b === null) ? a === b : Math.abs(a - b) <= ref.tolerance;
const check = (src, label, got, want) => {
  if (got.level !== want.level || !near(got.emaMs, want.emaMs) || !near(got.refreshMs, want.refreshEstimateMs))
    failures.push(`${src} ${label}: got level ${got.level} ema ${got.emaMs} refresh ${got.refreshMs}, want ${JSON.stringify(want)}`);
};

for (const c of ref.cases) {
  const g = new Governor(c.config);
  check(c.source, 'initial', g, c.initial);
  c.steps.forEach((s, i) => {
    for (let n = 0; n < s.count; n++) g.record(s.samples[n % s.samples.length]);
    check(c.source, `step ${i}`, g, s.want);
  });
  if (c.reset) { g.reset(c.reset.level); check(c.source, 'reset', g, c.reset.want); }
}
for (const c of load('validation.json').cases)
  if (validGovernorConfig({ ...GOVERNOR_DEFAULTS, ...c.config }) !== c.valid) failures.push(`validation ${c.name}`);

// Regression: sustained 250..1000 ms stalls demote while isolated hitches and >= 1000 ms pauses are ignored.
{
  const g = new Governor({ demoteFrames: 3, settleFrames: 0 });
  g.record(300);
  if (g.emaMs !== null || g.level !== 3) failures.push('stall: isolated hitch should be ignored');
  g.record(10);
  g.record(300);
  if (g.emaMs !== 10) failures.push('stall: post-normal hitch should be ignored');
  g.record(1000);
  if (g.emaMs !== 10) failures.push('stall: >= 1000 ms pause should be ignored');
  for (let i = 0; i < 7; i++) g.record(300);
  if (g.level !== 2) failures.push(`stall: sustained stalls should demote, got level ${g.level}`);
}

// Regression: promotion bounce applies exponential backoff and decays when probation expires.
{
  const g = new Governor({ demoteFrames: 2, promoteFrames: 6, settleFrames: 0, initialLevel: 1, maxLevel: 2 });
  for (let i = 0; i < 6; i++) g.record(5);
  if (g.level !== 2) failures.push('backoff: initial promote failed');
  for (let i = 0; i < 6 && g.level === 2; i++) g.record(60);
  if (g.level !== 1 || g.promoteBackoffShift !== 1) failures.push('backoff: demote during probation should increment shift');
  g.reset(1);
  g.promoteBackoffShift = 1;
  for (let i = 0; i < 11; i++) g.record(5);
  if (g.level !== 1) failures.push('backoff: 11 frames should not promote with shift=1');
  g.record(5);
  if (g.level !== 2) failures.push('backoff: 12th frame should promote with shift=1');
  for (let i = 0; i < 6; i++) g.record(16);
  if (g.promoteBackoffShift !== 0) failures.push('backoff: surviving probation should decay shift');
}

if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
console.log(`test-governor: ${ref.cases.length} reference cases match`);
