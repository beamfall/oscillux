// SPDX-License-Identifier: AGPL-3.0-only
// Verify the extracted release archive, including every host pass, before compiling its bytes.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalogDocument } from './catalog.mjs';
import { mslEntryPoint, validateHLSL } from './glsl2msl.mjs';
import { hostPasses } from './host-hlsl.mjs';
import { loadReleaseSet } from './manifest.mjs';

export function checkBundle(dir, tag, rev) {
  const manifest = loadReleaseSet(process.cwd());
  const entries = new Map(manifest.byTarget.hlsl.map(v => [`visuals/${v.id}.hlsl`, mslEntryPoint(v.id)]));
  for (const { id, entry } of hostPasses()) {
    const folder = id.startsWith('limiter-') ? 'limiter' : id.startsWith('switch') ? 'switch' : 'post';
    entries.set(`${folder}/${id.replace(/^limiter-/, '')}.hlsl`, entry);
  }
  const index = JSON.parse(readFileSync(join(dir, 'index.json')));
  assert.equal(index.leg, 'hlsl');
  assert.equal(index.release, tag);
  assert.equal(index.rev, rev);
  assert.equal(index.license, 'AGPL-3.0-only');
  assert.deepEqual(index.files.map(f => f.path), [...entries.keys(), 'catalog.json'].sort());
  for (const file of index.files) {
    const bytes = readFileSync(join(dir, file.path));
    assert.equal(bytes.length, file.bytes, file.path);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256, file.path);
    if (file.path === 'catalog.json') assert.deepEqual(JSON.parse(bytes), catalogDocument(manifest, tag, rev));
  }
  return entries;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [dir, tag, rev] = process.argv.slice(2);
  const entries = checkBundle(dir, tag, rev);
  for (const kind of ['fxc', 'dxc']) {
    const path = process.env[`OSCILLUX_${kind.toUpperCase()}`];
    assert.ok(path, `missing Windows SDK compiler: ${kind}`);
    for (const [name, entry] of entries) {
      validateHLSL(readFileSync(join(dir, name), 'utf8'), entry, { kind, path });
    }
    console.log(`${kind} verified ${entries.size} release shaders`);
  }
}
