// SPDX-License-Identifier: AGPL-3.0-only
// Tests for tools/shader/derivative-lint.mjs (CORE-4169).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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

test('the real catalog passes with the exemption list', () => {
  const res = spawnSync(process.execPath, [LINT_CLI], { encoding: 'utf8' });
  assert.equal(res.status, 0, `expected exit 0, got ${res.status}\nstdout:\n${res.stdout}\nstderr:\n${res.stderr}`);
});
