// SPDX-License-Identifier: AGPL-3.0-only
// `node tools/shader/derivative-lint.mjs` (CORE-4169, CORE-5080): rejects implicit derivatives
// (fwidth, dFdx, dFdy and variants, implicit-LOD texture*/IMG/PREV, and functions that reach one)
// under fragment-varying control flow in shaders/library.glsl, shaders/originals/common.glsl,
// shaders/originals/visuals/*.glsl, shaders/originals/transitions/*.glsl, and un-overridden
// shipped catalog visuals in shaders/manifest.json.
// Exits 2 on a hit not in conformance/shaders/derivative-lint.json or on a stale exemption.
//
// Uniform: literals, consts, #defines, VisualUniforms values, u_* names, locals with a uniform
// initializer that nothing writes later, parameters every call site passes uniformly, and calls
// with only uniform arguments. Varying flow: if/loop/switch on a varying condition, the rest of a
// loop after a varying break/continue (all of it for break), the rest of the function after a
// varying return/discard. Not modelled: the operands of ?:, && and ||.

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EXEMPTIONS_PATH = join(ROOT, 'conformance', 'shaders', 'derivative-lint.json');
const SCHEMA_PATH = join(ROOT, 'conformance', 'packing', 'visual-uniforms.schema.json');
const UNIFORM_FIELDS = new Set(JSON.parse(readFileSync(SCHEMA_PATH, 'utf8')).fields.map(f => f.name));

const DERIVATIVE_RE = /^(?:(?:fwidth|dFdx|dFdy)(?:Fine|Coarse)?|texture(?:2D|Cube|Proj|Offset|ProjOffset)?|IMG|PREV)$/;
const TYPE_RE = /^(?:void|bool|u?int|float|double|[biud]?vec[234]|d?mat[234](?:x[234])?|VisualUniforms)$/;
const QUALIFIER_RE = /^(?:const|in|out|inout|highp|mediump|lowp|precise|flat|smooth)$/;
const ASSIGN_OPS = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=', '++', '--']);
const TOKEN_RE = /[A-Za-z_]\w*|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?\w*|<<=|>>=|[-+*/%&|^<>=!]=|&&|\|\||\+\+|--|\S/g;

// Blank comments and preprocessor lines (keeping line numbers), tokenize, expand #defines.
function tokenize(src) {
  const macros = new Map();
  const clean = src
    .replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, m => m.replace(/[^\n]/g, ' '))
    .replace(/^[ \t]*#(?:[^\n]*\\\n)*[^\n]*/gm, m => {
      const d = m.replace(/\\\n/g, ' ').match(/^\s*#\s*define\s+(\w+)(?:\(([^)]*)\))?(.*)$/);
      if (d) macros.set(d[1], { params: d[2]?.split(',').map(s => s.trim()), body: lex(d[3]) });
      return m.replace(/[^\n]/g, ' ');
    });
  const toks = lex(clean);
  for (let i = 0, budget = 10000; i < toks.length; i++) {
    const mac = macros.get(toks[i].v);
    if (!mac || toks[i - 1]?.v === '.' || (mac.params && toks[i + 1]?.v !== '(') || budget-- <= 0) continue;
    const end = mac.params ? match(toks, i + 1) + 1 : i + 1;
    const args = mac.params ? split(toks.slice(i + 2, end - 1), ',') : [];
    const body = mac.body.flatMap(b => (mac.params?.includes(b.v) ? args[mac.params.indexOf(b.v)] ?? [] : [b]));
    const at = { line: toks[i].line, s: toks[i].s, e: toks[end - 1].e };
    toks.splice(i, end - i, ...body.map(b => ({ ...b, ...at })));
    i--;
  }
  return { clean, toks };
}

function lex(text) {
  const out = [];
  let line = 1;
  let at = 0;
  for (const m of text.matchAll(TOKEN_RE)) {
    for (; at < m.index; at++) if (text[at] === '\n') line++;
    out.push({ v: m[0], ident: /^[A-Za-z_]/.test(m[0]), line, s: m.index, e: m.index + m[0].length });
  }
  return out;
}

function match(toks, open) {
  const [o, c] = { '(': '()', '{': '{}', '[': '[]' }[toks[open]?.v] ?? '';
  for (let i = open, depth = 0; i < toks.length; i++) {
    if (toks[i].v === o) depth++;
    else if (toks[i].v === c && --depth === 0) return i;
  }
  return toks.length - 1;
}

// Split at top-level `sep` (outside (), [] and {}).
function split(toks, sep) {
  const parts = [[]];
  let depth = 0;
  for (const t of toks) {
    if ('([{'.includes(t.v)) depth++;
    else if (')]}'.includes(t.v)) depth--;
    if (t.v === sep && depth === 0) parts.push([]);
    else parts.at(-1).push(t);
  }
  return parts;
}

// Index just past the statement starting at i.
function skip(toks, i) {
  const v = toks[i]?.v;
  if (v === '{') return match(toks, i) + 1;
  if (v === 'if') {
    const n = skip(toks, match(toks, i + 1) + 1);
    return toks[n]?.v === 'else' ? skip(toks, n + 1) : n;
  }
  if (v === 'for' || v === 'while' || v === 'switch') return skip(toks, match(toks, i + 1) + 1);
  if (v === 'do') return match(toks, skip(toks, i + 1) + 1) + 2;
  let j = i;
  while (j < toks.length && toks[j].v !== ';' && toks[j].v !== '}') j = '([{'.includes(toks[j].v) ? match(toks, j) + 1 : j + 1;
  return toks[j]?.v === ';' ? j + 1 : j;
}

const isCall = (toks, k) => toks[k].ident && toks[k + 1]?.v === '(' && toks[k - 1]?.v !== '.';

// Top level: function definitions, global consts and struct names.
function parseFunctions(toks, consts, types) {
  const fns = [];
  for (let i = 0; i < toks.length;) {
    let j = i;
    while (j < toks.length && toks[j].v !== ';') {
      const close = toks[j].v === '(' && toks[j - 1]?.ident && j - 1 > i ? match(toks, j) : -1;
      if (toks[close + 1]?.v === '{') {
        const end = match(toks, close + 1);
        const params = split(toks.slice(j + 1, close), ',').map(p => {
          const ids = p.filter(t => t.ident && !QUALIFIER_RE.test(t.v));
          return { name: ids[1]?.v, uniform: ids[0]?.v === 'VisualUniforms', out: p.some(t => /^(?:in)?out$/.test(t.v)) };
        }).filter(p => p.name);
        const callees = new Set();
        for (let k = close + 1; k < end; k++) if (isCall(toks, k)) callees.add(toks[k].v);
        fns.push({ name: toks[j - 1].v, params, start: close + 1, end, callees });
        j = end;
        break;
      }
      j = close >= 0 ? close + 1 : toks[j].v === '{' ? match(toks, j) + 1 : j + 1;
    }
    if (toks[i].v === 'struct') types.add(toks[i + 1].v);
    if (toks[i].v === 'const') {
      let k = i + 1;
      while (QUALIFIER_RE.test(toks[k]?.v)) k++;
      for (const d of split(toks.slice(k + 1, j), ',')) if (d[0]?.ident) consts.add(d[0].v);
    }
    i = j + 1;
  }
  return fns;
}

// Token indices at which each name is written: assignment, ++/--, or an out argument.
function writes(toks, fn, outParams) {
  const w = new Map();
  const add = (name, k) => w.set(name, [...(w.get(name) ?? []), k]);
  for (let k = fn.start; k < fn.end; k++) {
    if (!toks[k].ident || toks[k - 1]?.v === '.') continue;
    let j = k + 1;
    while (toks[j]?.v === '.' || toks[j]?.v === '[') j = toks[j].v === '.' ? j + 2 : match(toks, j) + 1;
    if (ASSIGN_OPS.has(toks[j]?.v) || toks[k - 1]?.v === '++' || toks[k - 1]?.v === '--') add(toks[k].v, k);
    if (outParams.has(toks[k].v) && toks[k + 1]?.v === '(') {
      split(toks.slice(k + 2, match(toks, k + 1)), ',').forEach((arg, a) => {
        if (outParams.get(toks[k].v)[a]?.out && arg[0]?.ident) add(arg[0].v, k);
      });
    }
  }
  return w;
}

export function lintSource(src, librarySrc = '') {
  const { clean, toks } = tokenize(src);
  const consts = new Set();
  const types = new Set(['VisualUniforms']);
  const fns = parseFunctions(toks, consts, types);
  const all = [...(librarySrc ? parseFunctions(tokenize(librarySrc).toks, new Set(), new Set()) : []), ...fns];
  const outParams = new Map(all.filter(f => f.params.some(p => p.out)).map(f => [f.name, f.params]));
  const derivFns = new Set();
  const derivative = name => DERIVATIVE_RE.test(name) || derivFns.has(name);
  for (let grew = true; grew;) {
    grew = false;
    for (const f of all) {
      if (!derivFns.has(f.name) && [...f.callees].some(derivative)) grew = !!derivFns.add(f.name);
    }
  }
  const text = ts => clean.slice(ts[0].s, ts.at(-1).e).replace(/\s+/g, ' ').trim();
  const callArgs = new Map(); // function -> per parameter: every call site so far passes a uniform value
  const hits = [];

  // GLSL declares before use and has no recursion, so walking the file backwards reaches every
  // caller of a function before the function itself.
  for (const [index, fn] of [...fns.entries()].reverse()) {
    const written = writes(toks, fn, outParams);
    const writtenIn = (name, a, b) => (written.get(name) ?? []).some(k => k >= a && k < b);
    const callersDone = fns.every((g, gi) => gi > index || !g.callees.has(fn.name));
    const params = new Map(fn.params.map((p, k) => [p.name,
      p.uniform || (callersDone && callArgs.get(fn.name)?.[k] === true && !written.has(p.name))]));
    const st = { fnTaint: null, loopTaint: null, loopBroke: null };

    const isUniform = (name, ctx) => (ctx.locals.has(name) ? ctx.locals.get(name)
      : params.has(name) ? params.get(name)
        : consts.has(name) || types.has(name) || TYPE_RE.test(name) || UNIFORM_FIELDS.has(name)
          || /^(?:u_|gl_Max)|^(?:true|false)$/.test(name));
    const uniform = (ts, ctx) => ts.every((t, k) => !t.ident || ts[k - 1]?.v === '.' || ts[k + 1]?.v === '('
      || isUniform(t.v, ctx));
    const flow = ctx => ctx.cond ?? st.loopTaint ?? st.fnTaint;

    // Flag derivatives in [a, b) under varying flow, and record call-site argument uniformity.
    const check = (a, b, ctx) => {
      const why = flow(ctx);
      for (let k = a; k < b; k++) {
        if (!isCall(toks, k)) continue;
        if (why && derivative(toks[k].v)) hits.push({ line: toks[k].line, call: toks[k].v, condition: why });
        const callee = fns.find(f => f.name === toks[k].v);
        if (!callee) continue;
        const args = split(toks.slice(k + 2, match(toks, k + 1)), ',').map(arg => uniform(arg, ctx));
        const prev = callArgs.get(callee.name);
        callArgs.set(callee.name, callee.params.map((_, p) => (prev?.[p] ?? true) && args[p] === true));
      }
    };

    // A varying break or return in a loop body makes every later iteration varying: walk it again.
    const loop = (ctx, cond, body) => {
      const saved = [st.loopTaint, st.loopBroke];
      const mark = hits.length;
      st.loopTaint = st.loopBroke = null;
      body({ ...ctx, cond: cond ?? ctx.cond });
      if (st.loopBroke && !cond && !ctx.cond) {
        hits.length = mark;
        body({ ...ctx, cond: st.loopBroke });
      }
      [st.loopTaint, st.loopBroke] = saved;
    };

    const block = (a, b, ctx) => {
      const outer = ctx.locals;
      ctx.locals = new Map(outer);
      for (let i = a; i < b; i = Math.max(statement(i, ctx), i + 1));
      ctx.locals = outer;
    };

    // A declared local is uniform when its initializer is and nothing writes it in [from, to).
    const declare = (decls, from, to, ctx) => {
      for (const d of decls.filter(d => d[0]?.ident)) {
        const eq = d.findIndex(t => t.v === '=');
        ctx.locals.set(d[0].v, eq > 0 && uniform(d.slice(eq + 1), ctx) && !writtenIn(d[0].v, from, to));
      }
    };
    const isType = t => t && (TYPE_RE.test(t.v) || types.has(t.v));

    const statement = (i, ctx) => {
      const v = toks[i].v;
      const next = skip(toks, i);
      const c = ['if', 'for', 'while', 'switch'].includes(v) ? match(toks, i + 1) : -1;
      const cond = toks.slice(i + 2, c);
      if (v === '{') block(i + 1, next - 1, ctx);
      else if (v === 'if') {
        check(i + 2, c, ctx);
        const inner = { ...ctx, cond: uniform(cond, ctx) ? ctx.cond : text(cond) };
        const n = statement(c + 1, inner);
        if (toks[n]?.v === 'else') statement(n + 1, inner);
      } else if (v === 'for') {
        const [init = [], test = [], step = []] = split(cond, ';');
        const inner = { ...ctx, locals: new Map(ctx.locals) };
        check(i + 2, i + 2 + init.length, ctx);
        if (isType(init[0])) declare(split(init.slice(1), ','), c + 1, next, inner);
        const varying = uniform(test, inner) && uniform(step, inner) ? null : text(test.length ? test : step);
        loop(inner, varying, lc => { check(i + 3 + init.length, c, lc); block(c + 1, next, lc); });
      } else if (v === 'while' || v === 'switch') {
        if (v === 'switch') check(i + 2, c, ctx);
        loop(ctx, uniform(cond, ctx) ? null : text(cond), lc => { if (v === 'while') check(i + 2, c, lc); block(c + 1, next, lc); });
      } else if (v === 'do') {
        const w = skip(toks, i + 1);
        const test = toks.slice(w + 2, next - 2);
        loop(ctx, uniform(test, ctx) ? null : text(test), lc => { block(i + 1, w, lc); check(w + 2, next - 2, lc); });
      } else {
        check(i, next, ctx);
        const why = flow(ctx);
        if (why && (v === 'return' || v === 'discard')) st.fnTaint ??= `early ${v}: ${why}`;
        if (why && (v === 'return' || v === 'discard' || v === 'break')) st.loopBroke ??= `early ${v}: ${why}`;
        if (why && (v === 'break' || v === 'continue')) st.loopTaint ??= `early ${v}: ${why}`;
        let k = i;
        while (QUALIFIER_RE.test(toks[k].v)) k++;
        if (isType(toks[k]) && (toks[k + 1]?.ident || toks[k + 1]?.v === '[')) {
          const d = toks[k + 1].v === '[' ? match(toks, k + 1) + 1 : k + 1;
          declare(split(toks.slice(d, next - 1), ','), next, fn.end, ctx);
        }
      }
      return next;
    };

    block(fn.start + 1, fn.end, { cond: null, locals: new Map() });
  }
  return hits.sort((a, b) => a.line - b.line);
}

function main() {
  const known = new Map();
  for (const e of JSON.parse(readFileSync(EXEMPTIONS_PATH, 'utf8')).known ?? []) {
    if (typeof e.id !== 'string' || !Number.isInteger(e.line) || !e.reason?.trim()) throw new Error(`${EXEMPTIONS_PATH}: entry needs id, line, reason`);
    known.set(`${e.id}:${e.line}`, e);
  }
  const library = readFileSync(join(ROOT, 'shaders', 'library.glsl'), 'utf8');
  const common = readFileSync(join(ROOT, 'shaders', 'originals', 'common.glsl'), 'utf8');
  const originalsPrelude = `${library}\n${common}`;
  const originalsDir = join(ROOT, 'shaders', 'originals', 'visuals');
  const transitionsDir = join(ROOT, 'shaders', 'originals', 'transitions');
  const catalogManifest = JSON.parse(readFileSync(join(ROOT, 'shaders', 'manifest.json'), 'utf8'));
  const originalsManifest = JSON.parse(readFileSync(join(ROOT, 'shaders', 'originals', 'manifest.json'), 'utf8'));
  const overriddenIds = new Set(originalsManifest.visuals.filter(v => v.overrides).map(v => v.id));
  const seenCatalogBodies = new Set();
  const catalogFiles = [];
  for (const v of catalogManifest.visuals) {
    if (overriddenIds.has(v.id) || seenCatalogBodies.has(v.body)) continue;
    seenCatalogBodies.add(v.body);
    catalogFiles.push([v.id, `shaders/${v.body}`, readFileSync(join(ROOT, 'shaders', v.body), 'utf8'), library]);
  }
  const files = [
    ['library', 'shaders/library.glsl', library, ''],
    ['common', 'shaders/originals/common.glsl', common, library],
    ...readdirSync(originalsDir).filter(n => n.endsWith('.glsl')).sort()
      .map(n => [n.slice(0, -5), `shaders/originals/visuals/${n}`, readFileSync(join(originalsDir, n), 'utf8'), originalsPrelude]),
    ...readdirSync(transitionsDir).filter(n => n.endsWith('.glsl')).sort()
      .map(n => [`transition-${n.slice(0, -5)}`, `shaders/originals/transitions/${n}`, readFileSync(join(transitionsDir, n), 'utf8'), originalsPrelude]),
    ...catalogFiles,
  ];
  const matched = new Set();
  const failures = [];
  for (const [id, rel, src, lib] of files) {
    for (const hit of lintSource(src, lib)) {
      if (known.has(`${id}:${hit.line}`)) matched.add(`${id}:${hit.line}`);
      else failures.push(`${rel}:${hit.line} ${hit.call} under varying control flow (${hit.condition})`);
    }
  }
  for (const [key, e] of known) if (!matched.has(key)) failures.push(`stale exemption ${key} (${e.reason})`);
  for (const f of failures) console.log(`FAIL ${f}`);
  if (failures.length) process.exit(2);
  console.log(`derivative-lint: ok (${files.length} files, ${matched.size} known exemptions)`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
