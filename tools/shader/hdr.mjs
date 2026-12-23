// SPDX-License-Identifier: AGPL-3.0-only
// Wraps the HDR passes (shaders/hdr/, README.md there) for the hosts: GLSL ES 3.00 for WebGL2, and
// GLSL 450 compiled through glslangValidator and SPIRV-Cross to Metal, as limiter.mjs wraps the
// limiter passes.
//
// Every pass: HdrBlock (16 bytes, hdrBlock in present-post.mjs) at buffer 0 (WebGL2: uniform
// block binding 0); its textures at textures 0.. in HDR_PASSES order; one linear, clamped sampler
// at sampler 0; colour 0 is RGBA16F (rgba16Float).
//
//   node tools/shader/hdr.mjs --check   compiles the passes and the present pass's HDR option as
//                                       GLSL ES 3.00 and as Metal, with the pinned toolchain on PATH
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertShaderToolchain, compileGLSLToSPV, PINNED_GLSLANG, PINNED_SPIRV_CROSS_STAMP, run, withTempDir } from './glsl2msl.mjs';
import { presentGLSL300, presentMSL } from './present.mjs';
import { cdgPresentLayer } from './cdg-layer.mjs';
import { HDR_TEXTURES } from './present-post.mjs';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'shaders', 'hdr');
export const HDR_BLOCK_SIZE = 16;

/** Pass order, target size ('demand' is HDR_GRID times HDR_BLOCKS, 'cells' HDR_GRID) and textures.
 * uShown is the limiter's output (the present pass's on a host without the limiter), uPresent the
 * present pass's colour, uHighlight its colour 2, uDemand the demand target and uCells the cells
 * target: the last frame's in cells, this frame's in compose. */
export const HDR_PASSES = Object.freeze([
  { name: 'demand', size: 'demand', textures: HDR_TEXTURES.demand },
  { name: 'cells', size: 'cells', textures: HDR_TEXTURES.cells },
  { name: 'compose', size: 'frame', textures: HDR_TEXTURES.compose },
]);
export const hdrFunction = pass => `oscillux_hdr_${pass.name}`;

const body = pass => ['common', pass.name].map(f => readFileSync(join(DIR, `${f}.glsl`), 'utf8')).join('');

export function hdrGLSL300(pass) {
  return `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
layout(std140) uniform HdrBlock { vec4 hdr0; } hu;
uniform sampler2D ${pass.textures.join(', ')};
in vec2 vUV;
layout(location = 0) out vec4 oColor;
#define HDR_TEX(t, uv) textureLod(t, uv, 0.0)
#define HDR_FETCH(t, px) texelFetch(t, px, 0)
#define HDR_SIZE(t) textureSize(t, 0)
${body(pass)}`;
}

export function hdrGLSL450(pass) {
  return `#version 450
layout(set = 0, binding = 0, std140) uniform HdrBlock { vec4 hdr0; } hu;
${pass.textures.map((n, i) => `layout(set = 0, binding = ${i}) uniform texture2D ${n};`).join('\n')}
layout(set = 0, binding = 0) uniform sampler uSamp;
layout(location = 0) in vec2 vUV;
layout(location = 0) out vec4 oColor;
#define HDR_TEX(t, uv) textureLod(sampler2D(t, uSamp), uv, 0.0)
#define HDR_FETCH(t, px) texelFetch(sampler2D(t, uSamp), px, 0)
#define HDR_SIZE(t) textureSize(sampler2D(t, uSamp), 0)
${body(pass)}`;
}

/** Metal source for one pass, entry point hdrFunction(pass); checks the reflected ABI. */
export function hdrMSL(pass) {
  return withTempDir(`hdr-${pass.name}`, dir => {
    const spv = compileGLSLToSPV(hdrGLSL450(pass), dir);
    const reflection = JSON.parse(run('spirv-cross', [spv, '--reflect']));
    const msl = run('spirv-cross', [
      spv, '--msl', '--msl-decoration-binding', '--msl-force-native-arrays',
      '--rename-entry-point', 'main', hdrFunction(pass), 'frag',
    ]);
    pass.textures.forEach((name, i) => {
      const found = (reflection.separate_images || []).find(r => r.name === name);
      if (!found || found.binding !== i) throw new Error(`hdr ${pass.name}: SPIR-V binding of ${name} is not ${i}`);
    });
    const ubo = (reflection.ubos || []).find(r => r.name === 'HdrBlock');
    if (!ubo || ubo.binding !== 0 || ubo.block_size !== HDR_BLOCK_SIZE) throw new Error(`hdr ${pass.name}: HdrBlock binding/size`);
    if (!new RegExp(`fragment\\s+\\w+\\s+${hdrFunction(pass)}\\(`).test(msl)) throw new Error(`hdr ${pass.name}: MSL entry point`);
    return `// SPDX-License-Identifier: AGPL-3.0-only
// GENERATED from shaders/hdr/${pass.name}.glsl by glslangValidator ${PINNED_GLSLANG} + SPIRV-Cross ${PINNED_SPIRV_CROSS_STAMP}.

${msl}`;
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.argv.includes('--check')) {
    console.error('usage: hdr.mjs --check');
    process.exit(2);
  }
  assertShaderToolchain();
  const layer = cdgPresentLayer();
  const all = [
    ...HDR_PASSES.map(p => [`hdr ${p.name}`, hdrGLSL300(p), () => hdrMSL(p)]),
    ['present with highlight', presentGLSL300({ hdr: true }), () => presentMSL({ hdr: true })],
    ['lyric present with highlight', presentGLSL300({ layer, hdr: true }), () => presentMSL({ layer, hdr: true })],
  ];
  for (const [name, web, msl] of all) {
    withTempDir('hdr-es', dir => {
      const frag = join(dir, 'pass.frag');
      writeFileSync(frag, web);
      run('glslangValidator', ['-S', 'frag', frag]);
    });
    console.log(`ok   ${name}: GLSL ES 3.00, Metal ${msl().split('\n').length} lines`);
  }
}
