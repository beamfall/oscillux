// SPDX-License-Identifier: AGPL-3.0-only
// Compile check (CORE-4129): every visual in the release set, wrapped by wrapGLSL300 exactly as the
// glsl300 (web) and android-gles legs ship it, must compile as GLSL ES 3.00 under glslangValidator.
// With `--hlsl`, also emits every release-set visual targeting `hlsl` as HLSL SM 5.0, checks its
// ABI/cbuffer packing, and compiles it through glslang's HLSL front end (plus FXC/DXC if present).
// Fails naming each visual that does not, with the compiler's lines.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileHLSLWithGlslang, hlslValidator, mslEntryPoint, validateHLSL } from './glsl2msl.mjs';
import { loadReleaseSet } from './manifest.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const checkHlsl = process.argv.includes('--hlsl');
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
  if (checkHlsl) {
    const validator = hlslValidator();
    for (const v of set.byTarget.hlsl) {
      try {
        const src = v.wrapper.wrapHLSL(v.id, v.body, v.header, v.imageInput);
        const entry = mslEntryPoint(v.id);
        compileHLSLWithGlslang(src, entry);
        if (validator) validateHLSL(src, entry, validator);
      } catch (e) {
        failures.push(`${v.id} (hlsl):\n${e.message}`);
      }
    }
  }
} finally { rmSync(dir, { recursive: true, force: true }); }
if (failures.length) {
  console.error(`compile-check: ${failures.length} of ${set.visuals.length} release-set visuals fail to compile:\n${failures.join('\n')}`);
  process.exit(1);
}
console.log(
  `compile-check: ${set.visuals.length} release-set visuals compile (GLSL ES 3.00` +
  `${checkHlsl ? `, ${set.byTarget.hlsl.length} HLSL SM 5.0` : ''})`,
);
