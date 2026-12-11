// SPDX-License-Identifier: AGPL-3.0-only
// Static lint rejecting GLSL derivative calls (fwidth/dFdx/dFdy and Fine/Coarse variants,
// plus same-file helpers that call them transitively) under fragment-varying control flow.
//
//   node tools/shader/derivative-lint.mjs
//
// Lints shaders/library.glsl and shaders/originals/visuals/*.glsl against
// conformance/shaders/derivative-lint.json. Exits 2 on any unexempt hit or stale
// exemption, else 0.

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const SCHEMA_PATH = join(ROOT, 'conformance', 'packing', 'visual-uniforms.schema.json');
const EXEMPTIONS_PATH = join(ROOT, 'conformance', 'shaders', 'derivative-lint.json');

const UNIFORM_FIELDS = new Set(
  JSON.parse(readFileSync(SCHEMA_PATH, 'utf8')).fields.map(f => f.name),
);

const DERIVATIVE_BUILTINS = new Set([
  'fwidth', 'fwidthFine', 'fwidthCoarse',
  'dFdx', 'dFdxFine', 'dFdxCoarse',
  'dFdy', 'dFdyFine', 'dFdyCoarse',
]);

const GLSL_TYPES = new Set([
  'void', 'bool', 'int', 'uint', 'float', 'double',
  'vec2', 'vec3', 'vec4', 'ivec2', 'ivec3', 'ivec4',
  'uvec2', 'uvec3', 'uvec4', 'bvec2', 'bvec3', 'bvec4',
  'dvec2', 'dvec3', 'dvec4',
  'mat2', 'mat3', 'mat4',
  'mat2x2', 'mat2x3', 'mat2x4',
  'mat3x2', 'mat3x3', 'mat3x4',
  'mat4x2', 'mat4x3', 'mat4x4',
]);

const GLSL_LOOP_SCALAR_TYPES = new Set(['int', 'uint', 'float']);

const GLSL_QUALIFIERS = new Set([
  'const', 'in', 'out', 'inout', 'uniform', 'buffer', 'shared',
  'centroid', 'flat', 'smooth', 'noperspective', 'patch', 'sample',
  'invariant', 'precise', 'highp', 'mediump', 'lowp',
  'coherent', 'volatile', 'restrict', 'readonly', 'writeonly',
]);

const GLSL_PRECISION = new Set(['highp', 'mediump', 'lowp']);

const GLSL_KEYWORDS = new Set([
  'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default',
  'return', 'break', 'continue', 'discard', 'struct', 'layout', 'precision',
]);

const GLSL_BUILTIN_FUNCS = new Set([
  'radians', 'degrees', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan',
  'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh',
  'pow', 'exp', 'log', 'exp2', 'log2', 'sqrt', 'inversesqrt',
  'abs', 'sign', 'floor', 'trunc', 'round', 'roundEven', 'ceil', 'fract', 'mod', 'modf',
  'min', 'max', 'clamp', 'mix', 'step', 'smoothstep', 'isnan', 'isinf',
  'floatBitsToInt', 'floatBitsToUint', 'intBitsToFloat', 'uintBitsToFloat', 'fma',
  'length', 'distance', 'dot', 'cross', 'normalize', 'faceforward', 'reflect', 'refract',
  'matrixCompMult', 'outerProduct', 'transpose', 'determinant', 'inverse',
  'lessThan', 'lessThanEqual', 'greaterThan', 'greaterThanEqual',
  'equal', 'notEqual', 'any', 'all', 'not',
  'bitfieldExtract', 'bitfieldInsert', 'bitfieldReverse', 'bitCount', 'findLSB', 'findMSB',
  'packSnorm2x16', 'unpackSnorm2x16', 'packUnorm2x16', 'unpackUnorm2x16',
  'packHalf2x16', 'unpackHalf2x16',
]);

const SWIZZLE_RE = /^(?:[xyzw]{1,4}|[rgba]{1,4}|[stpq]{1,4})$/;
const GLSL_CONST_RE = /^gl_Max[A-Z]/;

// Strip // and /* */ comments and preprocessor directives while preserving line numbers.
function stripComments(src) {
  let out = '';
  let i = 0;
  let atLineStart = true;
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === '/' && next === '/') {
      out += '  ';
      i += 2;
      while (i < src.length && src[i] !== '\n') {
        out += ' ';
        i++;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      if (i < src.length) {
        out += '  ';
        i += 2;
      }
      continue;
    }
    if (atLineStart && ch === '#') {
      while (i < src.length) {
        if (src[i] === '\\' && src[i + 1] === '\n') {
          out += ' \n';
          i += 2;
          continue;
        }
        if (src[i] === '\\' && src[i + 1] === '\r' && src[i + 2] === '\n') {
          out += '  \n';
          i += 3;
          continue;
        }
        if (src[i] === '\n') {
          out += '\n';
          i++;
          atLineStart = true;
          break;
        }
        out += ' ';
        i++;
      }
      continue;
    }
    out += ch;
    if (ch === '\n') atLineStart = true;
    else if (ch !== ' ' && ch !== '\t' && ch !== '\r') atLineStart = false;
    i++;
  }
  return out;
}

const THREE_CHAR_OPS = new Set(['<<=', '>>=']);
const TWO_CHAR_OPS = new Set([
  '++', '--', '<=', '>=', '==', '!=', '&&', '||', '<<', '>>',
  '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=',
]);

function tokenize(clean) {
  const tokens = [];
  let i = 0;
  let line = 1;
  while (i < clean.length) {
    const ch = clean[i];
    if (ch === '\n') { line++; i++; continue; }
    if (ch === ' ' || ch === '\t' || ch === '\r') { i++; continue; }
    if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_') {
      const start = i;
      i++;
      while (i < clean.length && /[A-Za-z0-9_]/.test(clean[i])) i++;
      tokens.push({ type: 'ident', value: clean.slice(start, i), line, start, end: i });
      continue;
    }
    if ((ch >= '0' && ch <= '9') || (ch === '.' && clean[i + 1] >= '0' && clean[i + 1] <= '9')) {
      const start = i;
      const slice = clean.slice(i);
      const m = slice.match(
        /^(?:0[xX][0-9a-fA-F]+[uU]?|(?:\d+\.\d*|\.\d+)(?:[eE][+-]?\d+)?(?:lf|LF|[fF])?|\d+[eE][+-]?\d+(?:lf|LF|[fF])?|\d+[uU]?)/,
      );
      i += m ? m[0].length : 1;
      tokens.push({ type: 'number', value: clean.slice(start, i), line, start, end: i });
      continue;
    }
    const three = clean.slice(i, i + 3);
    if (THREE_CHAR_OPS.has(three)) {
      tokens.push({ type: 'punct', value: three, line, start: i, end: i + 3 });
      i += 3;
      continue;
    }
    const two = clean.slice(i, i + 2);
    if (TWO_CHAR_OPS.has(two)) {
      tokens.push({ type: 'punct', value: two, line, start: i, end: i + 2 });
      i += 2;
      continue;
    }
    tokens.push({ type: 'punct', value: ch, line, start: i, end: i + 1 });
    i++;
  }
  return tokens;
}

function findMatching(tokens, openIdx, openVal, closeVal) {
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i++) {
    if (tokens[i].value === openVal) depth++;
    else if (tokens[i].value === closeVal) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return tokens.length - 1;
}

function splitTopLevel(tokens, sep) {
  const parts = [];
  let cur = [];
  let pDepth = 0;
  let bDepth = 0;
  let cDepth = 0;
  for (const t of tokens) {
    if (t.value === '(') pDepth++;
    else if (t.value === ')') pDepth--;
    else if (t.value === '[') bDepth++;
    else if (t.value === ']') bDepth--;
    else if (t.value === '{') cDepth++;
    else if (t.value === '}') cDepth--;
    if (t.value === sep && pDepth === 0 && bDepth === 0 && cDepth === 0) {
      parts.push(cur);
      cur = [];
    } else {
      cur.push(t);
    }
  }
  parts.push(cur);
  return parts;
}

function parseDeclaratorNames(tokens, startIdx, endIdx) {
  const names = [];
  let i = startIdx;
  // Skip optional array suffix on the type itself, e.g. `float[4] a = ...`
  while (i < endIdx && tokens[i].value === '[') {
    i = findMatching(tokens, i, '[', ']') + 1;
  }
  let pDepth = 0;
  let bDepth = 0;
  let cDepth = 0;
  let expectName = true;
  while (i < endIdx) {
    const v = tokens[i].value;
    if (v === '(') pDepth++;
    else if (v === ')') pDepth--;
    else if (v === '[') bDepth++;
    else if (v === ']') bDepth--;
    else if (v === '{') cDepth++;
    else if (v === '}') cDepth--;
    else if (pDepth === 0 && bDepth === 0 && cDepth === 0) {
      if (v === ',') {
        expectName = true;
      } else if (expectName && tokens[i].type === 'ident') {
        names.push(v);
        expectName = false;
      }
    }
    i++;
  }
  return names;
}

function findStatementEnd(tokens, startIdx, limit) {
  let pDepth = 0;
  let bDepth = 0;
  let cDepth = 0;
  for (let i = startIdx; i < limit; i++) {
    const v = tokens[i].value;
    if (v === '(') pDepth++;
    else if (v === ')') pDepth--;
    else if (v === '[') bDepth++;
    else if (v === ']') bDepth--;
    else if (v === '{') cDepth++;
    else if (v === '}') {
      if (cDepth === 0) return i;
      cDepth--;
    } else if (v === ';' && pDepth === 0 && bDepth === 0 && cDepth === 0) {
      return i;
    }
  }
  return limit;
}

function parseFunctionParams(paramTokens) {
  const uniformStructParams = new Set();
  const nonUniformParams = new Set();
  if (!paramTokens.length) return { uniformStructParams, nonUniformParams };
  for (const part of splitTopLevel(paramTokens, ',')) {
    if (!part.length) continue;
    if (part.length === 1 && part[0].value === 'void') continue;
    let isUniformStruct = false;
    let lastIdent = null;
    let bDepth = 0;
    for (const t of part) {
      if (t.value === '[') bDepth++;
      else if (t.value === ']') bDepth--;
      else if (bDepth === 0 && t.type === 'ident') {
        if (t.value === 'VisualUniforms') isUniformStruct = true;
        if (!GLSL_QUALIFIERS.has(t.value) && !GLSL_TYPES.has(t.value) && t.value !== 'VisualUniforms') {
          lastIdent = t.value;
        }
      }
    }
    if (lastIdent) {
      if (isUniformStruct) uniformStructParams.add(lastIdent);
      else nonUniformParams.add(lastIdent);
    }
  }
  return { uniformStructParams, nonUniformParams };
}

function parseTopLevel(tokens) {
  const topConsts = new Set();
  const structTypes = new Set(['VisualUniforms']);
  const functions = [];

  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    if (tok.type === 'ident' && tok.value === 'struct') {
      if (tokens[i + 1]?.type === 'ident') structTypes.add(tokens[i + 1].value);
      const braceIdx = tokens.findIndex((t, idx) => idx > i && (t.value === '{' || t.value === ';'));
      if (braceIdx < 0) break;
      if (tokens[braceIdx].value === '{') {
        const close = findMatching(tokens, braceIdx, '{', '}');
        const semi = findStatementEnd(tokens, close + 1, tokens.length);
        i = Math.min(semi + 1, tokens.length);
      } else {
        i = braceIdx + 1;
      }
      continue;
    }
    if (tok.type === 'ident' && tok.value === 'const') {
      const semi = findStatementEnd(tokens, i, tokens.length);
      let j = i + 1;
      while (j < semi && GLSL_QUALIFIERS.has(tokens[j].value)) j++;
      if (j < semi && tokens[j].type === 'ident') {
        j++; // skip type
        for (const name of parseDeclaratorNames(tokens, j, semi)) topConsts.add(name);
      }
      i = Math.min(semi + 1, tokens.length);
      continue;
    }
    if (tok.value === '{') {
      // Top-level interface block (e.g. uniform Block { ... } ub;)
      const close = findMatching(tokens, i, '{', '}');
      i = close + 1;
      continue;
    }
    if (
      tok.type === 'ident' &&
      !GLSL_KEYWORDS.has(tok.value) &&
      !GLSL_QUALIFIERS.has(tok.value) &&
      !GLSL_TYPES.has(tok.value) &&
      tokens[i + 1]?.value === '('
    ) {
      const prev = tokens[i - 1];
      const looksLikeDecl = prev && (prev.type === 'ident' || prev.value === ']');
      if (looksLikeDecl) {
        const closeParen = findMatching(tokens, i + 1, '(', ')');
        if (tokens[closeParen + 1]?.value === '{') {
          const bodyStart = closeParen + 1;
          const bodyEnd = findMatching(tokens, bodyStart, '{', '}');
          const paramTokens = tokens.slice(i + 2, closeParen);
          const { uniformStructParams, nonUniformParams } = parseFunctionParams(paramTokens);
          functions.push({
            name: tok.value,
            bodyStart,
            bodyEnd,
            uniformStructParams,
            nonUniformParams,
          });
          i = bodyEnd + 1;
          continue;
        }
      }
    }
    i++;
  }
  return { topConsts, structTypes, functions };
}

function collectCallees(tokens, start, end) {
  const callees = new Set();
  for (let i = start; i < end; i++) {
    const t = tokens[i];
    if (
      t.type === 'ident' &&
      tokens[i + 1]?.value === '(' &&
      tokens[i - 1]?.value !== '.' &&
      !GLSL_KEYWORDS.has(t.value) &&
      !GLSL_TYPES.has(t.value)
    ) {
      callees.add(t.value);
    }
  }
  return callees;
}

function computeDerivativeCallees(tokens, functions) {
  const fnCallees = functions.map(fn => ({
    name: fn.name,
    callees: collectCallees(tokens, fn.bodyStart + 1, fn.bodyEnd),
  }));
  const derivativeFns = new Set(DERIVATIVE_BUILTINS);
  let changed = true;
  while (changed) {
    changed = false;
    for (const fn of fnCallees) {
      if (derivativeFns.has(fn.name)) continue;
      for (const c of fn.callees) {
        if (derivativeFns.has(c)) {
          derivativeFns.add(fn.name);
          changed = true;
          break;
        }
      }
    }
  }
  return derivativeFns;
}

function isUniformExpr(exprTokens, ctx) {
  if (!exprTokens.length) return false;
  for (let k = 0; k < exprTokens.length; k++) {
    const t = exprTokens[k];
    if (t.type === 'number' || t.type === 'punct') continue;
    // Member access after `.`
    if (k > 0 && exprTokens[k - 1].value === '.') {
      if (SWIZZLE_RE.test(t.value)) continue;
      if (t.value === 'length' && exprTokens[k + 1]?.value === '(') continue;
      return false;
    }
    // VisualUniforms struct member access: u.<field> or ub.<field> or <param>.<field>
    if (
      (t.value === 'u' || t.value === 'ub' || ctx.uniformStructParams.has(t.value)) &&
      exprTokens[k + 1]?.value === '.' &&
      exprTokens[k + 2]?.type === 'ident'
    ) {
      if (!UNIFORM_FIELDS.has(exprTokens[k + 2].value)) return false;
      k += 2;
      continue;
    }
    if (t.value === 'true' || t.value === 'false') continue;
    if (GLSL_TYPES.has(t.value)) continue;
    if (GLSL_CONST_RE.test(t.value)) continue;
    if (GLSL_BUILTIN_FUNCS.has(t.value) && exprTokens[k + 1]?.value === '(') continue;
    if (ctx.consts.has(t.value)) continue;
    if (ctx.uniformLoopVars.has(t.value)) continue;
    if (t.value.startsWith('u_')) continue;
    if (UNIFORM_FIELDS.has(t.value) && !ctx.nonUniformLocals.has(t.value)) continue;
    return false;
  }
  return true;
}

function analyzeForHeader(headerTokens, ctx) {
  const parts = splitTopLevel(headerTokens, ';');
  if (parts.length !== 3) return { uniform: false, loopVars: new Set(), condTokens: headerTokens };
  const [initTokens, condTokens, stepTokens] = parts;
  const loopVars = new Set();
  if (initTokens.length > 0) {
    let j = 0;
    while (j < initTokens.length && GLSL_PRECISION.has(initTokens[j].value)) j++;
    if (j >= initTokens.length || !GLSL_LOOP_SCALAR_TYPES.has(initTokens[j].value)) {
      return { uniform: false, loopVars: new Set(), condTokens };
    }
    j++;
    const decls = splitTopLevel(initTokens.slice(j), ',');
    const localCtx = {
      ...ctx,
      uniformLoopVars: new Set(ctx.uniformLoopVars),
    };
    for (const d of decls) {
      const eq = d.findIndex(t => t.value === '=');
      if (eq !== 1 || d[0]?.type !== 'ident' || eq + 1 >= d.length) {
        return { uniform: false, loopVars: new Set(), condTokens };
      }
      if (!isUniformExpr(d.slice(eq + 1), localCtx)) {
        return { uniform: false, loopVars: new Set(), condTokens };
      }
      loopVars.add(d[0].value);
      localCtx.uniformLoopVars.add(d[0].value);
    }
  }
  const forCtx = {
    ...ctx,
    uniformLoopVars: new Set([...ctx.uniformLoopVars, ...loopVars]),
  };
  const uniform =
    condTokens.length > 0 &&
    stepTokens.length > 0 &&
    isUniformExpr(condTokens, forCtx) &&
    isUniformExpr(stepTokens, forCtx);
  return { uniform, loopVars: uniform ? loopVars : new Set(), condTokens };
}

function sliceCondition(clean, toks) {
  if (!toks.length) return '';
  return clean.slice(toks[0].start, toks[toks.length - 1].end).replace(/\s+/g, ' ').trim();
}

export function lintSource(src) {
  const clean = stripComments(src);
  const tokens = tokenize(clean);
  const { topConsts, structTypes, functions } = parseTopLevel(tokens);
  const derivativeFns = computeDerivativeCallees(tokens, functions);
  const hits = [];

  for (const fn of functions) {
    const stack = [];
    let earlyExit = null;
    let consts = new Set(topConsts);
    let nonUniformLocals = new Set(fn.nonUniformParams);
    for (const p of fn.nonUniformParams) consts.delete(p);

    const activeLoopVars = () => {
      const vars = new Set();
      for (const frame of stack) {
        if (frame.loopVars) {
          for (const v of frame.loopVars) vars.add(v);
        }
      }
      return vars;
    };

    const currentCtx = () => ({
      consts,
      uniformLoopVars: activeLoopVars(),
      uniformStructParams: fn.uniformStructParams,
      nonUniformLocals,
    });

    const innermostVaryingFrame = () => {
      for (let s = stack.length - 1; s >= 0; s--) {
        if (stack[s].varying) return stack[s];
      }
      return null;
    };

    const currentVaryingCondition = () => {
      const vf = innermostVaryingFrame();
      if (vf) return vf.condition;
      if (earlyExit) return earlyExit.condition;
      return null;
    };

    const checkCalls = (toks) => {
      const cond = currentVaryingCondition();
      if (cond === null) return;
      for (let k = 0; k < toks.length; k++) {
        const t = toks[k];
        if (
          t.type === 'ident' &&
          toks[k + 1]?.value === '(' &&
          toks[k - 1]?.value !== '.' &&
          derivativeFns.has(t.value)
        ) {
          hits.push({ line: t.line, call: t.value, condition: cond });
        }
      }
    };

    const recordLocalDecl = (start, end) => {
      let j = start;
      while (j < end && GLSL_QUALIFIERS.has(tokens[j].value) && tokens[j].value !== 'const') j++;
      if (j >= end) return;
      if (tokens[j].value === 'const') {
        j++;
        while (j < end && GLSL_QUALIFIERS.has(tokens[j].value)) j++;
        if (j < end && tokens[j].type === 'ident') {
          j++;
          for (const name of parseDeclaratorNames(tokens, j, end)) {
            consts.add(name);
            nonUniformLocals.delete(name);
          }
        }
        return;
      }
      if (
        tokens[j].type === 'ident' &&
        (GLSL_TYPES.has(tokens[j].value) || structTypes.has(tokens[j].value)) &&
        tokens[j + 1]?.value !== '('
      ) {
        j++;
        for (const name of parseDeclaratorNames(tokens, j, end)) {
          nonUniformLocals.add(name);
          consts.delete(name);
        }
      }
    };

    const skipStatementEnd = (idx, limit) => {
      if (idx >= limit) return limit;
      if (tokens[idx].value === '{') return findMatching(tokens, idx, '{', '}') + 1;
      const semi = findStatementEnd(tokens, idx, limit);
      return tokens[semi]?.value === ';' ? semi + 1 : semi;
    };

    const parseStatement = (idx, limit) => {
      if (idx >= limit) return limit;
      const tok = tokens[idx];

      if (tok.value === ';') return idx + 1;

      if (tok.value === '{') {
        const close = findMatching(tokens, idx, '{', '}');
        const prevConsts = new Set(consts);
        const prevLocals = new Set(nonUniformLocals);
        let p = idx + 1;
        while (p < close) {
          const next = parseStatement(p, close);
          p = next > p ? next : p + 1;
        }
        consts = prevConsts;
        nonUniformLocals = prevLocals;
        return close + 1;
      }

      if (tok.type === 'ident' && tok.value === 'if' && tokens[idx + 1]?.value === '(') {
        const closeParen = findMatching(tokens, idx + 1, '(', ')');
        const condTokens = tokens.slice(idx + 2, closeParen);
        const condText = sliceCondition(clean, condTokens);
        checkCalls(condTokens);
        const isVarying = !isUniformExpr(condTokens, currentCtx());
        stack.push({ kind: 'if', condition: condText, varying: isVarying });
        let next = parseStatement(closeParen + 1, limit);
        stack.pop();
        if (next < limit && tokens[next].type === 'ident' && tokens[next].value === 'else') {
          stack.push({ kind: 'else', condition: condText, varying: isVarying });
          next = parseStatement(next + 1, limit);
          stack.pop();
        }
        return next;
      }

      if (tok.type === 'ident' && tok.value === 'for' && tokens[idx + 1]?.value === '(') {
        const closeParen = findMatching(tokens, idx + 1, '(', ')');
        const headerTokens = tokens.slice(idx + 2, closeParen);
        const parts = splitTopLevel(headerTokens, ';');
        if (parts.length === 3) checkCalls(parts[0]);
        const { uniform, loopVars, condTokens } = analyzeForHeader(headerTokens, currentCtx());
        const condText = sliceCondition(clean, condTokens.length ? condTokens : headerTokens);
        stack.push({ kind: 'for', condition: condText, varying: !uniform, loopVars });
        if (parts.length === 3) {
          checkCalls(parts[1]);
          checkCalls(parts[2]);
        }
        const next = parseStatement(closeParen + 1, limit);
        stack.pop();
        return next;
      }

      if (tok.type === 'ident' && tok.value === 'while' && tokens[idx + 1]?.value === '(') {
        const closeParen = findMatching(tokens, idx + 1, '(', ')');
        const condTokens = tokens.slice(idx + 2, closeParen);
        const condText = sliceCondition(clean, condTokens);
        const isVarying = !isUniformExpr(condTokens, currentCtx());
        stack.push({ kind: 'while', condition: condText, varying: isVarying });
        checkCalls(condTokens);
        const next = parseStatement(closeParen + 1, limit);
        stack.pop();
        return next;
      }

      if (tok.type === 'ident' && tok.value === 'do') {
        const afterBody = skipStatementEnd(idx + 1, limit);
        let condTokens = [];
        let condText = 'do-while';
        let isVarying = true;
        if (tokens[afterBody]?.value === 'while' && tokens[afterBody + 1]?.value === '(') {
          const closeParen = findMatching(tokens, afterBody + 1, '(', ')');
          condTokens = tokens.slice(afterBody + 2, closeParen);
          condText = sliceCondition(clean, condTokens);
          isVarying = !isUniformExpr(condTokens, currentCtx());
        }
        stack.push({ kind: 'do', condition: condText, varying: isVarying });
        let next = parseStatement(idx + 1, limit);
        if (tokens[next]?.value === 'while' && tokens[next + 1]?.value === '(') {
          const closeParen = findMatching(tokens, next + 1, '(', ')');
          checkCalls(tokens.slice(next + 2, closeParen));
          next = closeParen + 1;
          if (tokens[next]?.value === ';') next++;
        }
        stack.pop();
        return next;
      }

      if (tok.type === 'ident' && tok.value === 'switch' && tokens[idx + 1]?.value === '(') {
        const closeParen = findMatching(tokens, idx + 1, '(', ')');
        const condTokens = tokens.slice(idx + 2, closeParen);
        const condText = sliceCondition(clean, condTokens);
        checkCalls(condTokens);
        const isVarying = !isUniformExpr(condTokens, currentCtx());
        stack.push({ kind: 'switch', condition: condText, varying: isVarying });
        const next = parseStatement(closeParen + 1, limit);
        stack.pop();
        return next;
      }

      if (tok.type === 'ident' && (tok.value === 'case' || tok.value === 'default')) {
        let j = idx + 1;
        let pDepth = 0;
        while (j < limit) {
          if (tokens[j].value === '(') pDepth++;
          else if (tokens[j].value === ')') pDepth--;
          else if (tokens[j].value === ':' && pDepth === 0) return j + 1;
          j++;
        }
        return limit;
      }

      if (
        tok.type === 'ident' &&
        (tok.value === 'return' || tok.value === 'break' || tok.value === 'continue' || tok.value === 'discard')
      ) {
        const semi = findStatementEnd(tokens, idx, limit);
        checkCalls(tokens.slice(idx, semi));
        const vf = innermostVaryingFrame();
        if (vf && !earlyExit) {
          earlyExit = { keyword: tok.value, condition: `early ${tok.value}: ${vf.condition}` };
        }
        return tokens[semi]?.value === ';' ? semi + 1 : semi;
      }

      // Simple statement (declaration or expression)
      const semi = findStatementEnd(tokens, idx, limit);
      checkCalls(tokens.slice(idx, semi));
      recordLocalDecl(idx, semi);
      return tokens[semi]?.value === ';' ? semi + 1 : semi;
    };

    let p = fn.bodyStart + 1;
    while (p < fn.bodyEnd) {
      const next = parseStatement(p, fn.bodyEnd);
      p = next > p ? next : p + 1;
    }
  }

  return hits;
}

function catalogFiles() {
  const files = [
    { id: 'library', relPath: 'shaders/library.glsl', absPath: join(ROOT, 'shaders', 'library.glsl') },
  ];
  const dir = join(ROOT, 'shaders', 'originals', 'visuals');
  for (const name of readdirSync(dir).filter(n => n.endsWith('.glsl')).sort()) {
    files.push({
      id: name.slice(0, -5),
      relPath: `shaders/originals/visuals/${name}`,
      absPath: join(dir, name),
    });
  }
  return files;
}

function loadExemptions() {
  const doc = JSON.parse(readFileSync(EXEMPTIONS_PATH, 'utf8'));
  const known = new Map();
  for (const [i, e] of (doc.known ?? []).entries()) {
    if (typeof e.id !== 'string' || !Number.isInteger(e.line) || typeof e.reason !== 'string' || !e.reason.trim()) {
      throw new Error(`${EXEMPTIONS_PATH}: known[${i}] needs string id, integer line, and reason`);
    }
    const key = `${e.id}:${e.line}`;
    if (known.has(key)) throw new Error(`${EXEMPTIONS_PATH}: duplicate entry ${key}`);
    known.set(key, e);
  }
  return known;
}

function main() {
  const known = loadExemptions();
  const matched = new Set();
  const files = catalogFiles();
  let failures = 0;

  for (const file of files) {
    const src = readFileSync(file.absPath, 'utf8');
    const hits = lintSource(src);
    for (const hit of hits) {
      const key = `${file.id}:${hit.line}`;
      if (known.has(key)) {
        matched.add(key);
        continue;
      }
      console.log(`FAIL ${file.relPath}:${hit.line} ${hit.call} under varying control flow (${hit.condition})`);
      failures++;
    }
  }

  let stale = 0;
  for (const [key, entry] of known.entries()) {
    if (!matched.has(key)) {
      console.log(`FAIL stale exemption ${entry.id}:${entry.line} (${entry.reason})`);
      stale++;
    }
  }

  if (failures || stale) {
    process.exit(2);
  }
  console.log(`derivative-lint: ok (${files.length} files, ${matched.size} known exemptions)`);
  process.exit(0);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
