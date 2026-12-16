// SPDX-License-Identifier: AGPL-3.0-only
// Unit and compile tests for the unified HLSL SM 5.0 release leg:
// - glslToHlsl emits valid SM 5.0 with clean headers and rejects broken HLSL when validated;
// - bundle-legs hlsl emits every release-set catalog visual alongside every host pass and
//   catalog.json, checks ABI / cbuffer packing / GLSL-450 binding registers, and compiles every
//   shader through glslang's HLSL front end.
//
//   node tools/shader/test-hlsl-leg.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildLegFiles, writeLegBundle } from './bundle-legs.mjs';
import { catalogDocument } from './catalog.mjs';
import {
  PINNED_GLSLANG, PINNED_SPIRV_CROSS_STAMP, checkHlslABI, glslToHlsl, mslEntryPoint,
  shaderToolchainVersions,
} from './glsl2msl.mjs';
import { checkHostHlslABI, hostPasses } from './host-hlsl.mjs';
import { loadManifest, loadReleaseSet } from './manifest.mjs';
import { checkBundle } from './verify-hlsl-release.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const EXAMPLE = join(ROOT, 'examples', 'shader', 'manifest.json');
const TAG = 'v0.2.27';
const REV = 'd87ead161d3146fa5730b3552de6fd529a1f6fbb';

test('glslToHlsl handles empty/non-empty headers and validates emitted HLSL SM 5.0', () => {
  const m = loadManifest(EXAMPLE);
  const v = m.visuals[0];
  const glsl450 = m.wrapper.wrapGLSL450MSL(v.body, v.imageInput);

  const withHeader = glslToHlsl(glsl450, v.id, '// custom header', { validate: true });
  assert.ok(withHeader.startsWith('// custom header\n// GENERATED from glslangValidator'));

  const bare = glslToHlsl(glsl450, v.id, '', { validate: true });
  assert.ok(bare.startsWith('// GENERATED from glslangValidator'));
  checkHlslABI(bare, mslEntryPoint(v.id));
});

test('bundle-legs hlsl emits and compiles all release-set catalog visuals, host passes and catalog.json', async () => {
  const release = loadReleaseSet(ROOT);
  const { files, index } = await buildLegFiles('hlsl', ROOT, TAG, REV, {
    verifyToolchain: false,
    validateHlsl: true,
  });

  assert.equal(index.schemaVersion, 1);
  assert.equal(index.producer, 'oscillux');
  assert.equal(index.leg, 'hlsl');
  assert.equal(index.release, TAG);
  assert.equal(index.rev, REV);
  assert.equal(index.license, 'AGPL-3.0-only');

  const expectedCatalog = JSON.stringify(catalogDocument(release, TAG, REV), null, 2) + '\n';
  assert.equal(files.get('catalog.json'), expectedCatalog);

  for (const v of release.byTarget.hlsl) {
    const key = `visuals/${v.id}.hlsl`;
    const hlsl = files.get(key);
    assert.ok(hlsl, `missing visual HLSL: ${key}`);
    checkHlslABI(hlsl, mslEntryPoint(v.id));
  }

  // Photo Topo marches up to 120 steps with per-pixel breaks. FXC tries to
  // unroll the whole march if the height field needs implicit gradients.
  const topo = files.get('visuals/photo-topo.hlsl');
  assert.match(topo, /float3 ptAlbedo\([^}]*uImageTex\.SampleLevel\(uSamp, s, 0\.0f\)/);
  assert.match(topo, /fwidth\(lev\)/);
  assert.match(topo, /uImageTex\.Sample\(uSamp, g\)/);

  const passes = hostPasses();
  for (const p of passes) {
    const dir = p.id.startsWith('limiter-') ? 'limiter' : p.id.startsWith('switch') ? 'switch' : 'post';
    const key = `${dir}/${p.id.replace(/^limiter-/, '')}.hlsl`;
    const hlsl = files.get(key);
    assert.ok(hlsl, `missing host pass HLSL: ${key}`);
    checkHostHlslABI(hlsl, p.glsl450(), p.entry);
  }

  assert.equal(files.size, 1 + release.byTarget.hlsl.length + passes.length);
  assert.equal(index.files.length, files.size);
  for (const entry of index.files) {
    const text = files.get(entry.path);
    assert.ok(text !== undefined, `index entry missing from files map: ${entry.path}`);
    assert.equal(entry.sha256, createHash('sha256').update(text).digest('hex'));
    assert.equal(entry.bytes, Buffer.byteLength(text));
  }
});

test('writeLegBundle writes sorted files and index.json for hlsl leg', async () => {
  const versions = shaderToolchainVersions();
  const pinned = versions.glslang.includes(`Glslang Version: 11:${PINNED_GLSLANG}`)
    && versions.spirvCross.includes(`Timestamp: ${PINNED_SPIRV_CROSS_STAMP}`);

  const out = mkdtempSync(join(tmpdir(), 'oscillux-hlsl-leg-'));
  try {
    if (pinned) {
      execFileSync(process.execPath, [join(HERE, 'bundle-legs.mjs'), 'hlsl', ROOT, out, TAG, REV], {
        stdio: 'pipe',
      });
    } else {
      await writeLegBundle('hlsl', ROOT, out, TAG, REV, { verifyToolchain: false, validateHlsl: true });
    }
    const index = JSON.parse(readFileSync(join(out, 'index.json'), 'utf8'));
    assert.equal(index.leg, 'hlsl');
    assert.ok(index.files.some(f => f.path === 'catalog.json'));
    assert.ok(index.files.some(f => f.path === 'post/present.hlsl'));
    assert.ok(index.files.some(f => f.path === 'visuals/pulse.hlsl'));
    const pulse = readFileSync(join(out, 'visuals/pulse.hlsl'), 'utf8');
    checkHlslABI(pulse, mslEntryPoint('pulse'));
    const entries = checkBundle(out, TAG, REV);
    assert.equal(entries.get('visuals/pulse.hlsl'), mslEntryPoint('pulse'));
    assert.equal(entries.size, index.files.length - 1);
    appendFileSync(join(out, 'visuals/pulse.hlsl'), '// corrupt');
    assert.throws(() => checkBundle(out, TAG, REV), /pulse\.hlsl/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
