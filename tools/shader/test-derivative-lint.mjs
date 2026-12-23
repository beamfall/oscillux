// SPDX-License-Identifier: AGPL-3.0-only
// Tests for tools/shader/derivative-lint.mjs (CORE-4169).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { lintSource } from './derivative-lint.mjs';

const LINT_CLI = fileURLToPath(new URL('./derivative-lint.mjs', import.meta.url));

test('planted violation: fwidth under varying if produces exactly one hit', () => {
  const src = `
vec3 visual(vec2 uv, VisualUniforms u) {
    if (uv.x > 0.5) { float w = fwidth(uv.x); }
    return vec3(0.0);
}
`;
  const hits = lintSource(src);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].line, 3);
  assert.equal(hits[0].call, 'fwidth');
  assert.match(hits[0].condition, /uv\.x > 0\.5/);
});

test('derivative at function top level or under uniform-only control flow produces no hit', () => {
  const src = `
const int STEPS = 4;
const float LIMIT = 0.5;
vec3 visual(vec2 uv, VisualUniforms u) {
    float a = fwidth(uv.x);
    float b = dFdx(uv.y);
    float c = dFdyFine(uv.x);
    if (u.param0 > LIMIT) {
        a += fwidth(uv.y);
    }
    if (u_mode > 0 && u.resolution.x > 100.0) {
        a += dFdxCoarse(uv.x);
    }
    if (param1 > 0.25) {
        a += fwidthCoarse(uv.x);
    }
    for (int i = 0; i < STEPS; i++) {
        a += fwidth(uv.x + float(i));
    }
    return vec3(a + b + c);
}
`;
  assert.deepEqual(lintSource(src), []);
});

test('else-branch, early-return-then-derivative, and helper-function-calls-fwidth are flagged', () => {
  const elseSrc = `
vec3 visual(vec2 uv, VisualUniforms u) {
    if (uv.x > 0.5) {
        return vec3(1.0);
    } else {
        float w = dFdy(uv.x);
        return vec3(w);
    }
}
`;
  const elseHits = lintSource(elseSrc);
  assert.equal(elseHits.length, 1);
  assert.equal(elseHits[0].line, 6);
  assert.equal(elseHits[0].call, 'dFdy');
  assert.match(elseHits[0].condition, /uv\.x > 0\.5/);

  const earlyReturnSrc = `
vec3 visual(vec2 uv, VisualUniforms u) {
    if (uv.y < 0.1) return vec3(0.0);
    float w = fwidth(uv.x);
    return vec3(w);
}
`;
  const earlyHits = lintSource(earlyReturnSrc);
  assert.equal(earlyHits.length, 1);
  assert.equal(earlyHits[0].line, 4);
  assert.equal(earlyHits[0].call, 'fwidth');
  assert.match(earlyHits[0].condition, /uv\.y < 0\.1/);

  const helperSrc = `
float leafAA(float d) {
    return fwidth(d);
}
float wrapAA(float d) {
    return leafAA(d);
}
vec3 visual(vec2 uv, VisualUniforms u) {
    float ok = wrapAA(uv.x);
    if (uv.x > 0.5) {
        ok += wrapAA(uv.y);
    }
    return vec3(ok);
}
`;
  const helperHits = lintSource(helperSrc);
  assert.equal(helperHits.length, 1);
  assert.equal(helperHits[0].line, 11);
  assert.equal(helperHits[0].call, 'wrapAA');
  assert.match(helperHits[0].condition, /uv\.x > 0\.5/);
});

test('a comment mentioning fwidth is not flagged', () => {
  const src = `
vec3 visual(vec2 uv, VisualUniforms u) {
    if (uv.x > 0.5) {
        // do not call fwidth(uv.x) here
        /* nor dFdx(uv.x) or
           fwidth(uv.y) in a block comment */
        return vec3(1.0);
    }
    return vec3(0.0);
}
`;
  assert.deepEqual(lintSource(src), []);
});

const lines = src => lintSource(src).map(h => `${h.line}:${h.call}`);

test('uniform flow the draft lint misread is not flagged', () => {
  // A varying break only diverges the loop, not the code after it.
  assert.deepEqual(lines(`
vec3 visual(vec2 uv, VisualUniforms u) {
    float t = 0.0;
    for (int i = 0; i < 8; i++) { t += uv.x; if (t > 1.0) break; }
    return vec3(fwidth(t));
}
`), []);
  // Locals and loop bounds computed from uniforms through calls, and a parameter every caller passes uniformly.
  assert.deepEqual(lines(`
float detailOf(VisualUniforms u) { return u.param0; }
float shade(vec2 p, float detail) {
    if (detail > 0.5) return fwidth(p.x);
    return 0.0;
}
vec3 visual(vec2 uv, VisualUniforms u) {
    float d = detailOf(u);
    int n = int(mix(2.0, 6.0, d));
    float a = shade(uv, d);
    for (int i = 0; i < n; i++) a += fwidth(uv.y);
    return vec3(a);
}
`), []);
});

test('derivatives the draft lint missed are flagged', () => {
  const lib = 'float aaLine(float d, float w) { return 1.0 - smoothstep(0.0, fwidth(d), d - w); }';
  assert.deepEqual(lintSource(`
vec3 visual(vec2 uv, VisualUniforms u) {
    if (uv.x > 0.5) return vec3(aaLine(uv.y, 0.1));
    return vec3(0.0);
}
`, lib).map(h => `${h.line}:${h.call}`), ['3:aaLine']);
  assert.deepEqual(lines(`
#define AA(x) fwidth(x)
vec3 visual(vec2 uv, VisualUniforms u) {
    vec3 c = vec3(0.0);
    if (uv.x > 0.5) c = IMG(uv).rgb + AA(uv.y);
    return c;
}
`), ['5:IMG', '5:fwidth']);
  // A derivative before a varying break still runs in later, divergent iterations.
  assert.deepEqual(lines(`
vec3 visual(vec2 uv, VisualUniforms u) {
    float t = 0.0;
    for (int i = 0; i < 8; i++) { t += fwidth(uv.x * t); if (t > 1.0) break; }
    return vec3(t);
}
`), ['4:fwidth']);
});

test('transition helper in common.glsl calling derivative under varying flow is flagged', () => {
  const lib = 'float aaLine(float d, float w) { return 1.0 - smoothstep(0.0, fwidth(d), d - w); }';
  const common = 'float trEdge(float d) { return aaLine(d, 0.02); }';
  const trSrc = `
vec3 transition(vec2 uv, float p, VisualUniforms u) {
    if (uv.x > p) return vec3(trEdge(uv.x - p));
    return vec3(0.0);
}
`;
  const hits = lintSource(trSrc, `${lib}\n${common}`);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].line, 3);
  assert.equal(hits[0].call, 'trEdge');
  assert.match(hits[0].condition, /uv\.x > p/);
});

test('CLI follows original visual calls through common.glsl into library.glsl', t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'derivative-lint-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['tools/shader', 'conformance/packing', 'conformance/shaders',
    'shaders/originals/visuals', 'shaders/originals/transitions']) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  const cli = join(root, 'tools/shader/derivative-lint.mjs');
  copyFileSync(LINT_CLI, cli);
  const schema = 'conformance/packing/visual-uniforms.schema.json';
  copyFileSync(new URL(`../../${schema}`, import.meta.url), join(root, schema));
  writeFileSync(join(root, 'conformance/shaders/derivative-lint.json'), '{"known":[]}');
  writeFileSync(join(root, 'shaders/manifest.json'), '{"visuals":[]}');
  writeFileSync(join(root, 'shaders/originals/manifest.json'), '{"visuals":[{"id":"edge"}]}');
  writeFileSync(join(root, 'shaders/library.glsl'), 'float widthOf(float d) { return fwidth(d); }');
  writeFileSync(join(root, 'shaders/originals/common.glsl'), 'float osEdge(float d) { return widthOf(d); }');
  writeFileSync(join(root, 'shaders/originals/visuals/edge.glsl'), `vec3 visual(vec2 uv, VisualUniforms u) {
    if (uv.x > 0.5) return vec3(osEdge(uv.y));
    return vec3(0.0);
}`);
  const res = spawnSync(process.execPath, [cli], { encoding: 'utf8' });
  assert.equal(res.status, 2, res.stderr || res.stdout);
  assert.match(res.stdout, /FAIL shaders\/originals\/visuals\/edge\.glsl:2 osEdge under varying control flow/);
});

test('the real catalog passes with zero exemptions', () => {
  const res = spawnSync(process.execPath, [LINT_CLI], { encoding: 'utf8' });
  assert.equal(res.status, 0, `expected exit 0, got ${res.status}\nstdout:\n${res.stdout}\nstderr:\n${res.stderr}`);
  assert.match(res.stdout, /0 known exemptions/);
});
