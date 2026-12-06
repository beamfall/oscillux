// SPDX-License-Identifier: AGPL-3.0-only
// Checks the preset schema (preset.mjs) against conformance/presets: the schema vectors, the
// adversarial set over every shipped visual, and the default preset of every shipped visual,
// which must resolve without clamping to the uniforms the reference hosts wrote before presets.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { loadManifest } from './manifest.mjs';
import {
  defaultPreset, evaluateModulations, LEVEL_SOURCES, MAX_MODULATIONS, MODULATION_CURVES, MODULATION_SOURCES,
  PARAM_UNIFORMS, PRESET_DEFAULTS, PRESET_MAX_BYTES, PRESET_RANGES, PRESET_SCHEMA_VERSION, PRESET_UNIFORMS,
  presetMapping, presetModulations, presetUniforms, resolvePreset,
} from './preset.mjs';

const root = new URL('../../', import.meta.url);
const load = name => JSON.parse(readFileSync(new URL(`conformance/presets/${name}`, root)));
const failures = [];
const resolve = (c, catalog, sub = s => s) => resolvePreset(c.text !== undefined ? sub(c.text) : c.input, catalog);

const vectors = load('vectors.json');
const fixture = new Map(vectors.catalog.map(v => [v.id, v]));
for (const c of vectors.cases) {
  const r = resolve(c, fixture);
  const got = r.ok
    ? {
        uniforms: presetUniforms(r.preset, fixture.get(r.preset.visual)),
        mapping: presetMapping(r.preset),
        clamped: r.clamped,
        migratedFrom: r.migratedFrom,
        ...('modulations' in c.expect ? { modulations: presetModulations(r.preset) } : {}),
      }
    : { refuse: { path: r.error.path, code: r.error.code } };
  if (!isDeepStrictEqual(got, c.expect)) failures.push(`vectors ${c.kind} ${c.name}: got ${JSON.stringify(got)}`);
}
const big = `{"schemaVersion":2,"visual":"glow","params":{"glow":0.5${' '.repeat(PRESET_MAX_BYTES)}}}`;
if (resolvePreset(big, fixture).error?.code !== 'size') failures.push('vectors: text over PRESET_MAX_BYTES is not refused');
for (const n of [NaN, Infinity, -Infinity]) {
  if (resolvePreset({ schemaVersion: 2, visual: 'glow', accent: [0, n, 0, 0] }, fixture).error?.code !== 'non-finite') {
    failures.push(`vectors: accent value ${n} is not refused as non-finite`);
  }
}

if (PRESET_SCHEMA_VERSION !== 2 || MAX_MODULATIONS !== 8) {
  failures.push(`constants mismatch: schema=${PRESET_SCHEMA_VERSION} maxMod=${MAX_MODULATIONS}`);
}

// Deterministic evaluateModulations unit assertions on the fixture `glow` visual.
{
  const glow = fixture.get('glow');
  const near = (a, b, label) => {
    if (!Number.isFinite(a) || Math.abs(a - b) > 1e-12) failures.push(`evaluateModulations ${label}: got ${a}, expected ${b}`);
  };
  const curveFn = {
    linear: s => s,
    easeIn: s => s * s,
    easeOut: s => 1 - (1 - s) * (1 - s),
    smoothstep: s => s * s * (3 - 2 * s),
  };
  for (const curve of MODULATION_CURVES) {
    const r = resolvePreset({
      schemaVersion: 2,
      visual: 'glow',
      modulations: [{ source: 'bass', target: 'param:glow', amount: 0.2, curve }],
    }, fixture);
    if (!r.ok) { failures.push(`evaluateModulations curve ${curve}: ${JSON.stringify(r.error)}`); continue; }
    for (const s of [0.25, 0.75]) {
      const out = evaluateModulations(r.preset, glow, { bass: s });
      near(out.param0, 0.7 + 0.2 * curveFn[curve](s), `curve(${curve}, ${s})`);
    }
  }
  const uni = resolvePreset({
    schemaVersion: 2, visual: 'glow',
    modulations: [{ source: 'bass', target: 'sensitivity', amount: 0.25, bipolar: false }],
  }, fixture);
  const bi = resolvePreset({
    schemaVersion: 2, visual: 'glow',
    modulations: [{ source: 'bass', target: 'sensitivity', amount: 0.5, bipolar: true }],
  }, fixture);
  if (uni.ok && bi.ok) {
    near(evaluateModulations(uni.preset, glow, { bass: 0 }).sensitivity, 1.0, 'unipolar s=0');
    near(evaluateModulations(uni.preset, glow, { bass: 0.5 }).sensitivity, 1.25, 'unipolar s=0.5');
    near(evaluateModulations(uni.preset, glow, { bass: 1 }).sensitivity, 1.5, 'unipolar s=1');
    near(evaluateModulations(bi.preset, glow, { bass: 0 }).sensitivity, 0.5, 'bipolar s=0');
    near(evaluateModulations(bi.preset, glow, { bass: 0.5 }).sensitivity, 1.0, 'bipolar s=0.5');
    near(evaluateModulations(bi.preset, glow, { bass: 1 }).sensitivity, 1.5, 'bipolar s=1');
  }

  // Multi-route accumulation & strict bounds clamping.
  const multiHi = resolvePreset({
    schemaVersion: 2, visual: 'glow',
    modulations: [
      { source: 'bass', target: 'param:glow', amount: 0.8 },
      { source: 'mid', target: 'param:glow', amount: 0.8 },
      { source: 'bass', target: 'sensitivity', amount: 0.9 },
      { source: 'mid', target: 'sensitivity', amount: 0.9 },
      { source: 'bass', target: 'trailDecay', amount: 0.9 },
      { source: 'mid', target: 'trailDecay', amount: 0.9 },
      { source: 'bass', target: 'palettePhase', amount: 0.9 },
      { source: 'mid', target: 'palettePhase', amount: 0.9 },
    ],
  }, fixture);
  if (multiHi.ok) {
    const clampedHi = evaluateModulations(multiHi.preset, glow, { bass: 1, mid: 1 });
    near(clampedHi.param0, 1, 'multi clamp hi param0');
    near(clampedHi.sensitivity, 2, 'multi clamp hi sensitivity');
    near(clampedHi.trailDecay, PRESET_RANGES.trailDecay[1], 'multi clamp hi trailDecay');
    near(clampedHi.palette[2], 32, 'multi clamp hi palettePhase');

    // reducedMotion forces trailDecay to 0 even with positive modulation.
    const rm = evaluateModulations(multiHi.preset, glow, { bass: 1, mid: 1 }, { reducedMotion: true });
    near(rm.trailDecay, 0, 'reducedMotion forces trailDecay=0');

    // Non-finite, non-number, and inherited prototype properties contribute 0.
    const inherited = Object.create({ bass: 0.9, mid: 0.9 });
    for (const sig of [
      { bass: NaN, mid: Infinity },
      { bass: -Infinity, mid: '1' },
      { bass: null, mid: undefined },
      {},
      inherited,
    ]) {
      const baseOut = evaluateModulations(multiHi.preset, glow, sig);
      if (!isDeepStrictEqual(baseOut, presetUniforms(multiHi.preset, glow))) {
        failures.push(`evaluateModulations sanitize failed: ${JSON.stringify(baseOut)}`);
      }
    }
  }
  const zeroRoutes = resolvePreset({ schemaVersion: 2, visual: 'glow' }, fixture);
  if (zeroRoutes.ok) {
    near(evaluateModulations(zeroRoutes.preset, glow, {}, { reducedMotion: true }).trailDecay, 0, 'reducedMotion with 0 routes');
  }
  const multiLo = resolvePreset({
    schemaVersion: 2, visual: 'glow',
    modulations: [
      { source: 'bass', target: 'param:glow', amount: -1 },
      { source: 'bass', target: 'sensitivity', amount: -1 },
      { source: 'bass', target: 'trailDecay', amount: -1 },
      { source: 'bass', target: 'palettePhase', amount: -1 },
    ],
  }, fixture);
  if (multiLo.ok) {
    const clampedLo = evaluateModulations(multiLo.preset, glow, { bass: 1 });
    near(clampedLo.param0, 0, 'multi clamp lo param0');
    near(clampedLo.sensitivity, 0, 'multi clamp lo sensitivity');
    near(clampedLo.trailDecay, 0, 'multi clamp lo trailDecay');
    near(clampedLo.palette[2], 0, 'multi clamp lo palettePhase');
  }
}

const inRange = (n, [lo, hi]) => Number.isFinite(n) && n >= lo && n <= hi;
function bounded(u, m, v) {
  const bad = [];
  if (!isDeepStrictEqual(Object.keys(u), PRESET_UNIFORMS)) bad.push(`keys ${Object.keys(u)}`);
  if (!inRange(u.sensitivity, PRESET_RANGES.sensitivity)) bad.push('sensitivity');
  PARAM_UNIFORMS.forEach((name, i) => {
    const c = v.controls.find(x => x.uniform === name);
    if (c ? !inRange(u[name], [c.min, c.max]) : u[name] !== v.params[i]) bad.push(name);
  });
  for (const k of ['accent', 'motion']) u[k].forEach((n, i) => { if (!inRange(n, PRESET_RANGES[k][i])) bad.push(`${k}[${i}]`); });
  const [index, y, phase, w] = u.palette;
  if (!Number.isInteger(index) || !inRange(index, PRESET_RANGES.paletteIndex) || y !== 0 || w !== 0
    || !inRange(phase, PRESET_RANGES.palettePhase)) bad.push('palette');
  if (!inRange(u.trailDecay, PRESET_RANGES.trailDecay)) bad.push('trailDecay');
  if (!LEVEL_SOURCES.includes(m.levelSource) || !inRange(m.releaseSeconds, PRESET_RANGES.releaseSeconds)
    || !inRange(m.dbFloor, PRESET_RANGES.dbFloor) || Object.keys(m).length !== 3) bad.push('mapping');
  return bad;
}

const adversarial = load('adversarial.json').cases;
let visuals = 0, runs = 0;
for (const rel of ['shaders/manifest.json', 'shaders/originals/manifest.json', 'examples/shader/manifest.json']) {
  const { visuals: list, byId } = loadManifest(new URL(rel, root).pathname);
  for (const v of list) {
    visuals++;
    const def = resolvePreset(JSON.stringify(defaultPreset(v)), byId);
    const legacy = { sensitivity: 1, param0: v.params[0], param1: v.params[1], param2: v.params[2],
      accent: PRESET_DEFAULTS.accent, motion: [0, 0, 0, 0], palette: v.palette, trailDecay: v.trailDecay };
    if (!def.ok || def.clamped.length || !isDeepStrictEqual(presetUniforms(def.preset, v), legacy)) {
      failures.push(`${rel} ${v.id}: default preset does not resolve to the host uniforms: ${JSON.stringify(def)}`);
    }
    for (const c of adversarial) {
      runs++;
      let input = c.input && JSON.parse(JSON.stringify(c.input).replaceAll('$visual', v.id));
      if (input && '$params' in input) {
        const { $params: n, ...rest } = input;
        input = { ...rest, params: Object.fromEntries(v.controls.map(ctl => [ctl.id, n])) };
      }
      const r = resolve({ ...c, input }, byId, s => s.replaceAll('$visual', v.id));
      if (r.ok !== (c.expect === 'accept')) { failures.push(`${rel} ${v.id} ${c.name}: ${JSON.stringify(r.error ?? 'accepted')}`); continue; }
      if (!r.ok) continue;
      const bad = bounded(presetUniforms(r.preset, v), presetMapping(r.preset), v);
      if (bad.length) failures.push(`${rel} ${v.id} ${c.name}: out of bounds ${bad.join(', ')}`);
      for (const fill of [1e308, -1e308, NaN, 0, 1]) {
        const sig = Object.fromEntries(MODULATION_SOURCES.map(src => [src, fill]));
        const modBad = bounded(evaluateModulations(r.preset, v, sig), presetMapping(r.preset), v);
        if (modBad.length) failures.push(`${rel} ${v.id} ${c.name} eval(${fill}): out of bounds ${modBad.join(', ')}`);
      }
    }
  }
}
if ({}.safeRect !== undefined || {}.x !== undefined) failures.push('Object.prototype was polluted');

if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
console.log(`test-preset: ${vectors.cases.length} vectors match; ${adversarial.length} adversarial presets over ${visuals} visuals (${runs} runs) stay in bounds; ${visuals} default presets resolve to the host uniforms`);
