// SPDX-License-Identifier: AGPL-3.0-only
// Emits one platform leg of a pinned checkout into OUT with a sha256 index:
//   msl          every manifest visual (.metal), present and its HDR option, the HDR passes, bloom
//                stages, limiter passes, switch,
//                slideshow and catalog.json
//   glsl300      every manifest visual (.web.frag) plus vertex.web.vert, present and its HDR
//                option, the HDR passes, bloom stages,
//                limiter passes, switch and slideshow, as GLSL ES 3.00 (WebGL2 and GLES 3), and
//                catalog.json
//   hlsl         every manifest visual (.hlsl), present, bloom stages, switch (both samplings) and
//                limiter passes as HLSL SM 5.0 (D3D11 leg), and catalog.json
//   android-gles AndroidGlesShaders.kt: the GLES 3.00 visuals and their catalog fields as the
//                Kotlin contract 1.0.0 (android-gles-contract.mjs)
// catalog.json (catalog.mjs) lists every visual's catalog fields in catalogOrder.
// The visuals are the release set (manifest.mjs releaseSet): the catalog's, each overridden
// visual drawn by its rebuilt original (shaders/originals).
// usage: node bundle-legs.mjs <msl|glsl300|hlsl|android-gles> <oscillux-checkout> <out-dir> <tag> <rev>
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const LEGS = Object.freeze(['msl', 'glsl300', 'hlsl', 'android-gles']);

export async function buildLegFiles(
  leg,
  root,
  tag,
  rev,
  { verifyToolchain = true, validateHlsl = true } = {},
) {
  if (!LEGS.includes(leg) || !/^[0-9a-f]{40}$/.test(rev ?? '')) {
    throw new Error('bundle-legs: invalid leg or revision');
  }
  const T = p => import(pathToFileURL(join(root, 'tools/shader', p)).href);
  const { assertShaderToolchain, compileHLSLWithGlslang, mslEntryPoint } = await T('glsl2msl.mjs');
  const { loadReleaseSet } = await T('manifest.mjs');
  const { emitManifest } = await T('emit.mjs');
  const P = await T('present.mjs');
  const L = await T('limiter.mjs');
  // A checkout from before the HDR passes has none to bundle.
  const D = existsSync(join(root, 'tools/shader/hdr.mjs')) ? await T('hdr.mjs') : null;
  const S = await T('switch.mjs');
  const SL = await T('slideshow.mjs');
  const { catalogDocument } = await T('catalog.mjs');
  const A = await T('android-gles-contract.mjs');
  const H = leg === 'hlsl' ? await T('host-hlsl.mjs') : null;

  const files = new Map();
  const m = loadReleaseSet(root);
  if (leg === 'msl') {
    if (verifyToolchain) assertShaderToolchain();
    for (const [name, text] of emitManifest(m, { msl: true })) {
      if (name.endsWith('.metal')) files.set(`visuals/${name}`, text);
    }
    files.set('post/present.metal', P.presentMSL());
    if (D) {
      files.set('post/present-hdr.metal', P.presentMSL({ hdr: true }));
      for (const p of D.HDR_PASSES) files.set(`hdr/${p.name}.metal`, D.hdrMSL(p));
    }
    for (const s of P.BLOOM_STAGES) files.set(`post/bloom-${s}.metal`, P.bloomMSL(s));
    for (const p of L.LIMITER_PASSES) files.set(`limiter/${p.name}.metal`, L.limiterMSL(p));
    files.set('switch/switch.metal', S.switchMSL());
    files.set('slideshow/slideshow.metal', SL.slideshowMSL());
  } else if (leg === 'hlsl') {
    if (verifyToolchain) assertShaderToolchain();
    for (const [name, text] of emitManifest(m, { hlsl: true })) {
      if (!name.endsWith('.hlsl')) continue;
      if (validateHlsl) {
        const id = name.slice(0, -'.hlsl'.length);
        compileHLSLWithGlslang(text, mslEntryPoint(id));
      }
      files.set(`visuals/${name}`, text);
    }
    const dirOf = id => (id.startsWith('limiter-') ? 'limiter' : id.startsWith('switch') ? 'switch' : 'post');
    for (const p of H.hostPasses()) {
      const text = H.hostPassHLSL(p);
      if (validateHlsl) compileHLSLWithGlslang(text, p.entry);
      files.set(`${dirOf(p.id)}/${p.id.replace(/^limiter-/, '')}.hlsl`, text);
    }
  } else if (leg === 'android-gles') {
    files.set(A.ANDROID_GLES_CONTRACT_PATH, A.renderAndroidGlesContract(A.androidGlesInputs(m, tag, rev)));
  } else {
    for (const [name, text] of emitManifest(m)) {
      if (name.endsWith('.web.frag') || name === 'vertex.web.vert') files.set(`visuals/${name}`, text);
    }
    files.set('post/present.frag', P.presentGLSL300());
    if (D) {
      files.set('post/present-hdr.frag', P.presentGLSL300({ hdr: true }));
      for (const p of D.HDR_PASSES) files.set(`hdr/${p.name}.frag`, D.hdrGLSL300(p));
    }
    for (const s of P.BLOOM_STAGES) files.set(`post/bloom-${s}.frag`, P.bloomGLSL300(s));
    for (const p of L.LIMITER_PASSES) files.set(`limiter/${p.name}.frag`, L.limiterGLSL300(p));
    files.set('switch/switch.frag', S.switchGLSL300());
    files.set('slideshow/slideshow.frag', SL.slideshowGLSL300());
  }

  if (leg === 'msl' || leg === 'glsl300' || leg === 'hlsl') {
    files.set('catalog.json', JSON.stringify(catalogDocument(m, tag, rev), null, 2) + '\n');
  }

  const sorted = new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  const index = {
    schemaVersion: 1,
    producer: 'oscillux',
    leg,
    release: tag,
    rev,
    license: 'AGPL-3.0-only',
    generator: `tools/shader/bundle-legs.mjs ${leg} at the pinned rev`,
    files: [...sorted].map(([name, text]) => ({
      path: name,
      sha256: createHash('sha256').update(text).digest('hex'),
      bytes: Buffer.byteLength(text),
    })),
  };
  return { files: sorted, index };
}

export async function writeLegBundle(leg, root, out, tag, rev, options = {}) {
  const { files, index } = await buildLegFiles(leg, root, tag, rev, options);
  rmSync(out, { recursive: true, force: true });
  for (const [name, text] of files) {
    const path = join(out, name);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, text);
  }
  writeFileSync(join(out, 'index.json'), JSON.stringify(index, null, 2) + '\n');
  return index;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [leg, root, out, tag, rev] = process.argv.slice(2);
  if (!LEGS.includes(leg) || !out || !/^[0-9a-f]{40}$/.test(rev ?? '')) {
    console.error('usage: bundle-legs.mjs <msl|glsl300|hlsl|android-gles> <oscillux-checkout> <out-dir> <tag> <40-hex rev>');
    process.exit(64);
  }
  const index = await writeLegBundle(leg, root, out, tag, rev);
  console.log(`${leg}: ${index.files.length} files`);
}
