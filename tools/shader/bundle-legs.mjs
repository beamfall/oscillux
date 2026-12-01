// SPDX-License-Identifier: AGPL-3.0-only
// Emits one platform leg of a pinned checkout into OUT with a sha256 index:
//   msl          every manifest visual (.metal), present, bloom stages, limiter passes, switch,
//                slideshow and catalog.json
//   glsl300      every manifest visual (.web.frag) plus vertex.web.vert, present, bloom stages,
//                limiter passes, switch and slideshow, as GLSL ES 3.00 (WebGL2 and GLES 3), and
//                catalog.json
//   hlsl         present, bloom stages, switch (both samplings) and limiter passes as HLSL SM 5.0
//                (host-hlsl.mjs; the D3D11 leg, CORE-0129). The visuals have no HLSL leg yet.
//   android-gles AndroidGlesShaders.kt: the GLES 3.00 visuals and their catalog fields as the
//                Kotlin contract 1.0.0 (android-gles-contract.mjs)
// catalog.json (catalog.mjs) lists every visual's catalog fields in catalogOrder.
// The visuals are the release set (manifest.mjs releaseSet): the catalog's, each overridden
// visual drawn by its rebuilt original (shaders/originals).
// usage: node bundle-legs.mjs <msl|glsl300|hlsl|android-gles> <oscillux-checkout> <out-dir> <tag> <rev>
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const [leg, root, out, tag, rev] = process.argv.slice(2);
if (!['msl', 'glsl300', 'hlsl', 'android-gles'].includes(leg) || !out || !/^[0-9a-f]{40}$/.test(rev ?? '')) {
  console.error('usage: bundle-legs.mjs <msl|glsl300|hlsl|android-gles> <oscillux-checkout> <out-dir> <tag> <40-hex rev>');
  process.exit(64);
}
const T = p => import(pathToFileURL(join(root, 'tools/shader', p)).href);
const { assertShaderToolchain } = await T('glsl2msl.mjs');
const { loadReleaseSet } = await T('manifest.mjs');
const { emitManifest } = await T('emit.mjs');
const P = await T('present.mjs');
const L = await T('limiter.mjs');
const S = await T('switch.mjs');
const SL = await T('slideshow.mjs');
const { catalogDocument } = await T('catalog.mjs');
const A = await T('android-gles-contract.mjs');
const H = leg === 'hlsl' ? await T('host-hlsl.mjs') : null;
const files = new Map();
const m = loadReleaseSet(root);
if (leg === 'msl') {
  assertShaderToolchain();
  for (const [name, text] of emitManifest(m, { msl: true })) if (name.endsWith('.metal')) files.set(`visuals/${name}`, text);
  files.set('post/present.metal', P.presentMSL());
  for (const s of P.BLOOM_STAGES) files.set(`post/bloom-${s}.metal`, P.bloomMSL(s));
  for (const p of L.LIMITER_PASSES) files.set(`limiter/${p.name}.metal`, L.limiterMSL(p));
  files.set('switch/switch.metal', S.switchMSL());
  files.set('slideshow/slideshow.metal', SL.slideshowMSL());
} else if (leg === 'hlsl') {
  assertShaderToolchain();
  const dirOf = id => (id.startsWith('limiter-') ? 'limiter' : id.startsWith('switch') ? 'switch' : 'post');
  for (const p of H.hostPasses()) files.set(`${dirOf(p.id)}/${p.id.replace(/^limiter-/, '')}.hlsl`, H.hostPassHLSL(p));
} else if (leg === 'android-gles') {
  files.set(A.ANDROID_GLES_CONTRACT_PATH, A.renderAndroidGlesContract(A.androidGlesInputs(m, tag, rev)));
} else {
  for (const [name, text] of emitManifest(m)) if (name.endsWith('.web.frag') || name === 'vertex.web.vert') files.set(`visuals/${name}`, text);
  files.set('post/present.frag', P.presentGLSL300());
  for (const s of P.BLOOM_STAGES) files.set(`post/bloom-${s}.frag`, P.bloomGLSL300(s));
  for (const p of L.LIMITER_PASSES) files.set(`limiter/${p.name}.frag`, L.limiterGLSL300(p));
  files.set('switch/switch.frag', S.switchGLSL300());
  files.set('slideshow/slideshow.frag', SL.slideshowGLSL300());
}
if (leg === 'msl' || leg === 'glsl300') files.set('catalog.json', JSON.stringify(catalogDocument(m, tag, rev), null, 2) + '\n');
const index = { schemaVersion: 1, producer: 'oscillux', leg, release: tag, rev, license: 'AGPL-3.0-only',
  generator: `tools/shader/bundle-legs.mjs ${leg} at the pinned rev`, files: [] };
rmSync(out, { recursive: true, force: true });
for (const [name, text] of [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
  const path = join(out, name); mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, text);
  index.files.push({ path: name, sha256: createHash('sha256').update(text).digest('hex'), bytes: Buffer.byteLength(text) });
}
writeFileSync(join(out, 'index.json'), JSON.stringify(index, null, 2) + '\n');
console.log(`${leg}: ${index.files.length} files`);
