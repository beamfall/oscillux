// SPDX-License-Identifier: AGPL-3.0-only
// Compile check (CORE-4129): every visual in the release set, wrapped by wrapGLSL300 exactly as the
// glsl300 (web) and android-gles legs ship it, must compile as GLSL ES 3.00 under glslangValidator.
// Fails naming each visual that does not, with the compiler's lines. Needs only glslangValidator.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadReleaseSet } from './manifest.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const set = loadReleaseSet(ROOT);
const dir = mkdtempSync(join(tmpdir(), 'osc-compile-'));
const failures = [];
try {
  for (const v of set.visuals) {
    const file = join(dir, `${v.id}.frag`);
    writeFileSync(file, v.wrapper.wrapGLSL300(v.body, v.imageInput));
    const r = spawnSync('glslangValidator', ['-S', 'frag', file], { encoding: 'utf8' });
    if (r.error) { console.error(`compile-check: cannot run glslangValidator: ${r.error.message}`); process.exit(2); }
    if (r.status !== 0) failures.push(`${v.id}:\n${(r.stdout + r.stderr).trim().replaceAll(file, `${v.id}.frag`)}`);
  }
} finally { rmSync(dir, { recursive: true, force: true }); }
if (failures.length) {
  console.error(`compile-check: ${failures.length} of ${set.visuals.length} release-set visuals fail to compile (wrapGLSL300):\n${failures.join('\n')}`);
  process.exit(1);
}
console.log(`compile-check: ${set.visuals.length} release-set visuals compile (GLSL ES 3.00)`);
