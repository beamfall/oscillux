// SPDX-License-Identifier: AGPL-3.0-only
// R3 tolerance calibration (CORE-0130, ADR-0232 R3). Compares a second host's render of the
// reference set (for example `node tools/parity/reference.mjs --gpu --out out/parity-gpu`) with
// out/parity-reference, frame by frame, and reports each visual's worst frame. The cross-host
// noise floor is the 95th percentile over visuals of those worst frames, so a few visuals that
// genuinely diverge do not set it; the tolerance is twice the floor, and never tighter than
// ADR-0232's starting tolerance (DEFAULT_TOLERANCE). Visuals over the tolerance are listed: they
// are parity defects to fix, not noise.
//
//   node tools/parity/calibrate.mjs <other-dir> [--write]
//
// --write records the tolerance and its calibration in conformance/visual-capture/reference.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { DEFAULT_TOLERANCE, REFERENCE_DIR, REFERENCE_PATH, frameDiff, readFrames } from './analyze.mjs';

const { values: opts, positionals } = parseArgs({ allowPositionals: true, options: { write: { type: 'boolean', default: false } } });
if (positionals.length !== 1) { console.error('usage: calibrate.mjs <other-dir> [--write]'); process.exit(64); }
const OTHER = resolve(positionals[0]);
const ref = JSON.parse(readFileSync(REFERENCE_PATH, 'utf8'));
const load = (dir, id) => {
  const m = JSON.parse(readFileSync(join(dir, id, 'capture.json'), 'utf8'));
  return { m, frames: readFrames(m, join(dir, id)) };
};

const rows = Object.keys(ref.visuals).map(id => {
  const a = load(REFERENCE_DIR, id), b = load(OTHER, id);
  if (a.frames.length !== b.frames.length) throw new Error(`${id}: ${b.frames.length} frames, the reference ${a.frames.length}`);
  const d = a.frames.map((f, i) => frameDiff(f, b.frames[i], DEFAULT_TOLERANCE.overCode));
  return { id, meanAbs: Math.max(...d.map(x => x.meanAbs)), overShare: Math.max(...d.map(x => x.overShare)), device: b.m.device.gpu };
});
const p95 = key => {
  const s = rows.map(r => r[key]).sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(0.95 * s.length))];
};
const floor = { meanAbs: p95('meanAbs'), overShare: p95('overShare') };
const tolerance = {
  meanAbs: Math.max(DEFAULT_TOLERANCE.meanAbs, 2 * floor.meanAbs),
  overCode: DEFAULT_TOLERANCE.overCode,
  overShare: Math.max(DEFAULT_TOLERANCE.overShare, +(2 * floor.overShare).toFixed(5)),
};
const over = rows.filter(r => r.meanAbs > tolerance.meanAbs || r.overShare > tolerance.overShare).map(r => r.id).sort();

for (const r of [...rows].sort((x, y) => y.meanAbs - x.meanAbs).slice(0, 8)) {
  console.log(`  ${r.id.padEnd(22)} worst mean ${(r.meanAbs * 255).toFixed(3)}/255, worst share over ${DEFAULT_TOLERANCE.overCode} ${r.overShare.toFixed(5)}`);
}
console.log(`floor (p95 of ${rows.length} visuals): mean ${(floor.meanAbs * 255).toFixed(3)}/255, share ${floor.overShare.toFixed(5)}`);
console.log(`tolerance: mean ${(tolerance.meanAbs * 255).toFixed(3)}/255, share over ${tolerance.overCode} ${tolerance.overShare}`);
console.log(`over the tolerance: ${over.length ? over.join(', ') : 'none'}`);

if (opts.write) {
  ref.tolerance = {
    ...tolerance,
    calibration: {
      method: 'max(ADR-0232 R3 default, 2 x the p95 over visuals of each visual\'s worst-frame difference between two hosts)',
      reference: ref.stage.renderer,
      other: rows[0]?.device ?? 'unknown',
      floor: { meanAbs: +floor.meanAbs.toFixed(6), overShare: +floor.overShare.toFixed(6) },
      over,
    },
  };
  writeFileSync(REFERENCE_PATH, JSON.stringify(ref, null, 2) + '\n');
  console.log(`wrote the tolerance into ${REFERENCE_PATH}`);
}
