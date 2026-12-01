// SPDX-License-Identifier: AGPL-3.0-only
// The host passes on every generated leg (CORE-0129, OSC-0024): present, the bloom stages, the
// switch transition and the seven limiter passes, each as
//   glsl300  GLSL ES 3.00, the WebGL2 and GLES 3 leg (Android, the web)
//   glsl450  GLSL 450, the Vulkan source of the other legs
//   msl      Metal, through the pinned glslangValidator and SPIRV-Cross
//   hlsl     HLSL SM 5.0 from the same SPIR-V, the D3D11 leg (ADR-0232 D2)
// The HLSL keeps every resource at its GLSL 450 binding: the uniform block at b<binding>, each
// texture at t<binding>, each sampler at s<binding>, so a D3D11 host binds the same slots as a
// Metal host. conformance/hlsl/<id>.hlsl holds the reviewed output; `make shader-verify` fails
// when the pinned toolchain emits anything else.
//
//   node tools/shader/host-hlsl.mjs --write   regenerate conformance/hlsl/
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PINNED_GLSLANG, PINNED_SPIRV_CROSS_STAMP, compileGLSLToSPV, run, withTempDir } from './glsl2msl.mjs';
import { LIMITER_PASSES, limiterFunction, limiterGLSL300, limiterGLSL450, limiterMSL } from './limiter.mjs';
import {
  BLOOM_STAGES, PRESENT_FUNCTION, bloomFunction, bloomGLSL300, bloomGLSL450, bloomMSL, presentGLSL300,
  presentGLSL450, presentMSL,
} from './present.mjs';
import { SWITCH_FUNCTION, switchGLSL300, switchGLSL450, switchMSL } from './switch.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const HLSL_GOLDENS = join(ROOT, 'conformance', 'hlsl');

/** Every host pass: { id, source (the GLSL it is authored in), entry, glsl300, glsl450, msl }.
 * The sources are thunks, since the Metal leg runs the toolchain. */
export function hostPasses() {
  return [
    { id: 'present', source: 'shaders/present/present.glsl', entry: PRESENT_FUNCTION,
      glsl300: () => presentGLSL300(), glsl450: () => presentGLSL450(), msl: () => presentMSL() },
    ...BLOOM_STAGES.map(s => ({ id: `bloom-${s}`, source: 'shaders/present/bloom.glsl', entry: bloomFunction(s),
      glsl300: () => bloomGLSL300(s), glsl450: () => bloomGLSL450(s), msl: () => bloomMSL(s) })),
    // The switch in both samplings: 'linear' filters the frames, 'fetch' reads texels (README).
    ...['linear', 'fetch'].map(sampling => ({ id: sampling === 'linear' ? 'switch' : 'switch-fetch',
      source: 'shaders/switch/switch.glsl', entry: SWITCH_FUNCTION, glsl300: () => switchGLSL300({ sampling }),
      glsl450: () => switchGLSL450({ sampling }), msl: () => switchMSL({ sampling }) })),
    ...LIMITER_PASSES.map(p => ({ id: `limiter-${p.name}`, source: `shaders/limiter/${p.name}.glsl`,
      entry: limiterFunction(p), glsl300: () => limiterGLSL300(p), glsl450: () => limiterGLSL450(p),
      msl: () => limiterMSL(p) })),
  ];
}

// GLSL 450 resource declarations: name -> HLSL register letter and number.
function glslBindings(glsl) {
  const want = new Map();
  for (const [, binding, rest] of glsl.matchAll(/layout\(set = 0, binding = (\d+)(?:, std140)?\) uniform ([^;{]+)/g)) {
    const m = rest.trim().match(/^(\w+)(?:\s+(\w+))?$/);
    if (!m) continue;
    if (m[2] === undefined) want.set(m[1], `b${binding}`);
    else want.set(m[2], `${m[1] === 'sampler' ? 's' : 't'}${binding}`);
  }
  return want;
}

/** Checks that every resource the HLSL declares sits at its GLSL 450 binding, and the entry. */
export function checkHostHlslABI(hlsl, glsl, entry) {
  const want = glslBindings(glsl);
  const got = [...hlsl.matchAll(/^(?:cbuffer (\w+)|(?:Texture2D<\w+>|SamplerState) (\w+)) : register\((\w\d+)\)/gm)]
    .map(([, block, res, reg]) => [block ?? res, reg]);
  if (!got.length) throw new Error(`${entry}: HLSL declares no resources`);
  for (const [name, reg] of got) {
    if (want.get(name) !== reg) throw new Error(`${entry}: HLSL ${name} at ${reg}, GLSL 450 binds ${want.get(name)}`);
  }
  if (!new RegExp(`\\bSPIRV_Cross_Output ${entry}\\(`).test(hlsl)) throw new Error(`HLSL has no entry point ${entry}`);
}

/** HLSL SM 5.0 for one host pass, entry point pass.entry; checks the bindings. */
export function hostPassHLSL(pass) {
  const glsl = pass.glsl450();
  return withTempDir(`hlsl-${pass.id}`, dir => {
    const spv = compileGLSLToSPV(glsl, dir);
    const hlsl = run('spirv-cross', [spv, '--hlsl', '--shader-model', '50', '--rename-entry-point', 'main', pass.entry, 'frag']);
    checkHostHlslABI(hlsl, glsl, pass.entry);
    return `// SPDX-License-Identifier: AGPL-3.0-only
// GENERATED from ${pass.source} by glslangValidator ${PINNED_GLSLANG} + SPIRV-Cross ${PINNED_SPIRV_CROSS_STAMP} (HLSL SM 5.0).
// Regenerate with node tools/shader/host-hlsl.mjs --write; do not hand-edit.

${hlsl}`;
  });
}

/** Compiles the GLSL ES 3.00 leg with glslang's ES front end (the GLES 3 and WebGL2 language). */
export function validateGLSL300(src, id) {
  withTempDir(`gles-${id}`, dir => {
    const frag = join(dir, 'shader.frag');
    writeFileSync(frag, src);
    run('glslangValidator', ['-S', 'frag', frag]);
  });
}

/** Throws when the pass's HLSL differs from its reviewed golden. */
export function checkHlslGolden(pass, hlsl) {
  const path = join(HLSL_GOLDENS, `${pass.id}.hlsl`);
  if (hlsl !== readFileSync(path, 'utf8')) {
    throw new Error(`${pass.id}: HLSL differs from ${path}; regenerate with node tools/shader/host-hlsl.mjs --write and review the diff`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] !== '--write') {
    console.error('usage: host-hlsl.mjs --write');
    process.exit(64);
  }
  mkdirSync(HLSL_GOLDENS, { recursive: true });
  for (const pass of hostPasses()) writeFileSync(join(HLSL_GOLDENS, `${pass.id}.hlsl`), hostPassHLSL(pass));
  console.log(`wrote ${hostPasses().length} HLSL goldens to ${HLSL_GOLDENS}`);
}
