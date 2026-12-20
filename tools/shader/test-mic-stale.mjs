// SPDX-License-Identifier: AGPL-3.0-only
// Checks hosts/web/audio-capture.js and hosts/web/audio.js MicSource:
//   - audio-capture.js drops partial blocks on missing/empty input and resumes cleanly;
//   - MicSource bounds stale microphone activity at 30, 60 and 120 Hz without firing phantom
//     beats, keeps actual silence on the live DSP path, and recovers smoothly on resumption
//     (both mid-fade and after full clear, including suspended-context same-frame resumes)
//     without replacing or allocating output buffers on the real-time path.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { MicSource } from '../../hosts/web/audio.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');

function blankValues() {
  return {
    amplitude: 0, level: 0, bass: 0, mid: 0, treble: 0, onset: 0, bassImpact: 0, flux: 0, spectralCentroid: 0,
    beat: 0, downbeat: 0, beatPhase: 0, barPhase: 0, beatCount: 0, tempo: 0, confidence: 0, beatInBar: 0,
    locked: false, spectrum: new Float32Array(64),
  };
}

// 1. Verify audio-capture.js resets partial blocks on missing/empty input.
function testAudioCapture() {
  const src = readFileSync(resolve(ROOT, 'hosts/web/audio-capture.js'), 'utf8');
  let Registered = null;
  const posted = [];
  const sandbox = {
    Float32Array,
    currentFrame: 0,
    AudioWorkletProcessor: class {
      constructor() {
        this.port = { postMessage: msg => posted.push(msg) };
      }
    },
    registerProcessor: (name, cls) => {
      assert.equal(name, 'oscillux-capture');
      Registered = cls;
    },
  };
  vm.runInNewContext(src, sandbox);
  assert.ok(Registered, 'oscillux-capture must register');
  const proc = new Registered();

  // Feed 4 quanta (512 samples) of 0.5, then drop input before the 1024-sample block finishes.
  const qHalf = new Float32Array(128).fill(0.5);
  for (let i = 0; i < 4; i++) {
    sandbox.currentFrame = i * 128;
    assert.equal(proc.process([[qHalf]]), true);
  }
  assert.equal(posted.length, 0);

  // Missing inputs (empty array, 0 channels, 0-length channel) must drop the partial block.
  sandbox.currentFrame = 512;
  assert.equal(proc.process([]), true);
  sandbox.currentFrame = 640;
  assert.equal(proc.process([[]]), true);
  sandbox.currentFrame = 768;
  assert.equal(proc.process([[new Float32Array(0)]]), true);
  assert.equal(posted.length, 0);

  // Resumed input of 1.0 for 8 quanta (1024 samples) must post a clean block starting at 1024
  // with no stale 0.5 samples from before the dropout.
  const qOne = new Float32Array(128).fill(1.0);
  for (let i = 0; i < 8; i++) {
    sandbox.currentFrame = 1024 + i * 128;
    assert.equal(proc.process([[qOne]]), true);
  }
  assert.equal(posted.length, 1);
  assert.equal(posted[0].frame, 1024);
  assert.equal(posted[0].samples.length, 1024);
  for (let i = 0; i < 1024; i++) assert.equal(posted[0].samples[i], 1.0);
}

// Deterministic mock wasm module matching Chain's ABI and ReactionSampler's hold-by-contract
// semantics (120 BPM tracker at level 0.75, confidence 0.8 on active PCM; decays on zero PCM).
function createMockWasm() {
  const memory = new ArrayBuffer(1024 * 1024);
  const f32 = new Float32Array(memory);
  const f64 = new Float64Array(memory);
  const dv = new DataView(memory);
  let nextPtr = 64;
  const alloc = bytes => {
    const ptr = (nextPtr + 7) & ~7;
    nextPtr = ptr + bytes;
    return ptr;
  };

  const stats = { beginSegmentStalled: 0, samplerResets: 0 };

  class DspConfig {
    constructor() {
      this.behaviorVersion = 4;
      this.sampleRateHz = 48000;
      this.spectrumMaxHz = 20000;
      this.hopSamples = 512;
    }
    validate() { return null; }
    free() {}
  }

  class MappingConfig {
    static fromDsp() { return new MappingConfig(); }
  }

  class Dsp {
    constructor(dc, sampleCap, frameCap) {
      this.rate = dc.sampleRateHz;
      this.hop = dc.hopSamples;
      this.inPtr = alloc(sampleCap * 4);
      this.outPtr = alloc(frameCap * 32);
      this.frameSize = 32;
      this._consumed = 0;
      this._produced = 0;
      this.segStartMs = 0;
      this.segSamples = 0;
      this.pending = 0;
      this.hopEnergy = [];
    }
    beginSegment(startMs, stalled) {
      if (stalled) stats.beginSegmentStalled++;
      this.segStartMs = startMs;
      this.segSamples = 0;
      this.pending = 0;
      return 0;
    }
    inputPtr() { return this.inPtr; }
    outputPtr() { return this.outPtr; }
    frameBytes() { return this.frameSize; }
    consumed() { return this._consumed; }
    produced() { return this._produced; }
    pushExt(sampleCount, channels) {
      const frames = sampleCount / channels;
      const base = this.inPtr / 4;
      let peak = 0;
      for (let i = 0; i < sampleCount; i++) peak = Math.max(peak, Math.abs(f32[base + i]));
      this._consumed = frames;
      this.pending += frames;
      this._produced = 0;
      this.hopEnergy.length = 0;
      // Require 2048-sample initial window per segment like DSP v4.
      const needed = this.segSamples === 0 ? 2048 : this.hop;
      if (this.pending >= needed) {
        if (this.segSamples === 0) {
          this.segSamples = 2048;
          this.pending -= 2048;
          const mt = this.segStartMs + (this.segSamples / this.rate) * 1000;
          dv.setFloat64(this.outPtr + this._produced * this.frameSize + 16, mt, true);
          this.hopEnergy.push(peak);
          this._produced++;
        }
        while (this.pending >= this.hop) {
          this.segSamples += this.hop;
          this.pending -= this.hop;
          const mt = this.segStartMs + (this.segSamples / this.rate) * 1000;
          dv.setFloat64(this.outPtr + this._produced * this.frameSize + 16, mt, true);
          this.hopEnergy.push(peak);
          this._produced++;
        }
      }
      return 0;
    }
    free() {}
  }

  class Mapper {
    constructor() { this.level = 0; }
    setLevelSource() {}
    processExt(dsp, i) {
      const e = dsp.hopEnergy[i] ?? 0;
      this.level = e > 0.01 ? 0.75 : this.level * 0.85;
      if (this.level < 1e-4) this.level = 0;
      return 0;
    }
    free() {}
  }

  class ReactionConfig {
    constructor() {
      this.capacity = 1024;
      this.outputLatencyMs = 0;
      this.analysisLatencyMs = 7.7;
    }
    free() {}
  }

  class ReactionSampler {
    constructor() {
      this.outPtr = alloc(400);
      this.reset();
    }
    outputPtr() { return this.outPtr; }
    reset() {
      stats.samplerResets++;
      this.lastLevel = 0;
      this.hasHop = false;
      this.originMs = 0;
      this._locked = false;
      this._confidence = 0;
      this._tempo = 0;
      this.beatVal = 0;
      this.downbeatVal = 0;
      this.beatPhaseVal = 0;
      this.barPhaseVal = 0;
      this.beatCountVal = 0;
      this.beatInBarVal = 0;
      this.silentHops = 0;
    }
    pushWithBeat(mt, mapper) {
      this.hasHop = true;
      this.lastLevel = mapper.level;
      if (mapper.level > 0.01) {
        this.silentHops = 0;
        if (!this._locked) this.originMs = mt;
        this._locked = true;
        this._tempo = 120;
        this._confidence = 0.8;
      } else if (this._locked) {
        this.silentHops++;
        if (this.silentHops > 20) this._confidence = 0;
      }
      return 0;
    }
    sample(timeMs) {
      const base64 = this.outPtr / 8;
      const base32 = (this.outPtr + 72) / 4;
      for (let i = 0; i < 9; i++) f64[base64 + i] = this.hasHop ? this.lastLevel : 0;
      for (let i = 0; i < 64; i++) f32[base32 + i] = this.hasHop ? this.lastLevel : 0;
      if (this._locked) {
        // Extrapolate 120 BPM by contract even when no new hops arrive.
        const beats = Math.max(0, (timeMs - this.originMs) / 500);
        const phase = beats - Math.floor(beats);
        this.beatCountVal = Math.floor(beats);
        this.beatInBarVal = this.beatCountVal % 4;
        this.beatPhaseVal = phase;
        this.barPhaseVal = (this.beatInBarVal + phase) / 4;
        if (this._confidence > 0) {
          const decay = Math.exp(-(phase * 500) / (1000 / 9));
          const x = ((1 - phase) * 500) / 30;
          const rise = Math.exp(-(x * x));
          this.beatVal = Math.max(decay, rise);
          this.downbeatVal = this.beatInBarVal === 0 ? decay : (this.beatInBarVal === 3 ? rise : 0);
        } else {
          this.beatVal = 0;
          this.downbeatVal = 0;
        }
      } else {
        this.beatVal = 0;
        this.downbeatVal = 0;
        this.beatPhaseVal = 0;
        this.barPhaseVal = 0;
        this.beatCountVal = 0;
        this.beatInBarVal = 0;
      }
      return 0;
    }
    beat() { return this.beatVal; }
    downbeat() { return this.downbeatVal; }
    beatPhase() { return this.beatPhaseVal; }
    barPhase() { return this.barPhaseVal; }
    beatCount() { return this.beatCountVal; }
    tempoBpm() { return this._tempo; }
    confidence() { return this._confidence; }
    beatInBar() { return this.beatInBarVal; }
    locked() { return this._locked; }
    free() {}
  }

  return {
    stats,
    m: {
      DspConfig,
      Dsp,
      Mapper,
      MappingConfig,
      LevelSource: { Relative: 1 },
      ReactionConfig,
      ReactionSampler,
      wasmMemory: () => ({ buffer: memory }),
    },
  };
}

function makeMic(m, rate = 48000) {
  const ctx = { sampleRate: rate, currentTime: 0 };
  const clock = { ctxSec: ms => ms / 1000 };
  const node = { port: { onmessage: null }, disconnect() {} };
  const stream = { getTracks: () => [{ stop() {} }] };
  const noop = { disconnect() {} };
  const mic = new MicSource(m, ctx, clock, stream, node, noop, noop);
  return { mic, ctx, node };
}

function testMicMissingPushesAndRecovery() {
  const rate = 48000;
  const blockLen = 1024;
  const activeBlock = new Float32Array(blockLen).fill(0.5);
  const silentBlock = new Float32Array(blockLen);

  for (const hz of [30, 60, 120]) {
    const stepMs = 1000 / hz;

    // A. Missing pushes after 2 s of 120 BPM input -> bounded decay, clear, and smooth recovery.
    {
      const { m, stats } = createMockWasm();
      const { mic, ctx, node } = makeMic(m, rate);
      const values = blankValues();
      const spectrumRef = values.spectrum;
      let frameIdx = 0;

      const pushUpTo = tMs => {
        const targetFrame = Math.floor((tMs / 1000) * rate);
        while (frameIdx + blockLen <= targetFrame) {
          node.port.onmessage({ data: { frame: frameIdx, samples: activeBlock } });
          frameIdx += blockLen;
        }
      };

      let activePeakBeat = 0;
      let activePeakLevel = 0;
      for (let t = 0; t <= 2000; t += stepMs) {
        ctx.currentTime = t / 1000;
        pushUpTo(t);
        mic.frame(values, t);
        if (t >= 1000) {
          activePeakBeat = Math.max(activePeakBeat, values.beat);
          activePeakLevel = Math.max(activePeakLevel, values.level);
        }
      }
      assert.ok(activePeakBeat > 0.9, `hz=${hz}: expected active beat > 0.9, got ${activePeakBeat}`);
      assert.ok(activePeakLevel > 0.7, `hz=${hz}: expected active level > 0.7, got ${activePeakLevel}`);
      assert.equal(values.locked, true, `hz=${hz}: expected locked before stall`);

      // Stop pushing for 10 s.
      let maxDropPerFrame = 0;
      let prevLevel = values.level;
      let finalSecPeakBeat = 0;
      let finalSecPeakLevel = 0;
      let finalLocked = true;
      for (let t = 2000 + stepMs; t <= 12000; t += stepMs) {
        ctx.currentTime = t / 1000;
        mic.frame(values, t);
        assert.equal(values.spectrum, spectrumRef, `hz=${hz}: spectrum buffer must not reallocate`);
        const drop = prevLevel - values.level;
        maxDropPerFrame = Math.max(maxDropPerFrame, drop);
        prevLevel = values.level;
        if (t >= 11000) {
          finalSecPeakBeat = Math.max(finalSecPeakBeat, values.beat);
          finalSecPeakLevel = Math.max(finalSecPeakLevel, values.level);
          finalLocked = values.locked;
        }
      }
      assert.equal(finalSecPeakBeat, 0, `hz=${hz}: final second beat must be 0, got ${finalSecPeakBeat}`);
      assert.equal(finalSecPeakLevel, 0, `hz=${hz}: final second level must be 0, got ${finalSecPeakLevel}`);
      assert.equal(finalLocked, false, `hz=${hz}: final second must be unlocked`);
      // Smooth decay: single-frame drop must be bounded well below an instant 0.75 -> 0 step.
      assert.ok(maxDropPerFrame < 0.25, `hz=${hz}: decay dropped too abruptly (${maxDropPerFrame})`);

      // Resume after full clear (with gap in frame index) and check smooth recovery.
      const stalledBefore = stats.beginSegmentStalled;
      const resetsBefore = stats.samplerResets;
      frameIdx = Math.floor((12000 / 1000) * rate);
      let maxRisePerFrame = 0;
      let prevRecLevel = values.level;
      for (let t = 12000 + stepMs; t <= 13000; t += stepMs) {
        ctx.currentTime = t / 1000;
        pushUpTo(t);
        mic.frame(values, t);
        assert.equal(values.spectrum, spectrumRef, `hz=${hz}: spectrum buffer must not reallocate on recovery`);
        maxRisePerFrame = Math.max(maxRisePerFrame, values.level - prevRecLevel);
        prevRecLevel = values.level;
      }
      assert.ok(stats.beginSegmentStalled > stalledBefore, `hz=${hz}: recovery must start a stalled segment`);
      assert.ok(stats.samplerResets > resetsBefore, `hz=${hz}: recovery must reset sampler`);
      assert.ok(maxRisePerFrame < 0.45, `hz=${hz}: recovery jumped too abruptly (${maxRisePerFrame})`);
      assert.ok(values.level > 0.7, `hz=${hz}: expected recovered level > 0.7, got ${values.level}`);
      assert.equal(values.locked, true, `hz=${hz}: expected lock restored after recovery`);

      mic.free();
    }

    // B. Mid-fade recovery when AudioContext was suspended (resumed frame === expectedFrame).
    {
      const { m, stats } = createMockWasm();
      const { mic, ctx, node } = makeMic(m, rate);
      const values = blankValues();
      let frameIdx = 0;
      for (let t = 0; t <= 1500; t += stepMs) {
        ctx.currentTime = t / 1000;
        const target = Math.floor((t / 1000) * rate);
        while (frameIdx + blockLen <= target) {
          node.port.onmessage({ data: { frame: frameIdx, samples: activeBlock } });
          frameIdx += blockLen;
        }
        mic.frame(values, t);
      }
      // Suspend AudioContext for 500 ms (currentTime frozen, rAF advances into mid-fade).
      const frozenTime = ctx.currentTime;
      for (let t = 1500 + stepMs; t <= 2000; t += stepMs) {
        ctx.currentTime = frozenTime;
        mic.frame(values, t);
      }
      assert.equal(mic.stale, true, `hz=${hz}: must enter stale state when context is suspended`);
      assert.ok(values.level > 0.05 && values.level < 0.65, `hz=${hz}: expected mid-fade level, got ${values.level}`);

      // Resume at the exact same frameIdx (no frame gap, only stale recovery).
      const stalledBefore = stats.beginSegmentStalled;
      for (let dt = stepMs; dt <= 600; dt += stepMs) {
        const t = 2000 + dt;
        ctx.currentTime = frozenTime + dt / 1000;
        const target = Math.floor(ctx.currentTime * rate);
        while (frameIdx + blockLen <= target) {
          node.port.onmessage({ data: { frame: frameIdx, samples: activeBlock } });
          frameIdx += blockLen;
        }
        mic.frame(values, t);
      }
      assert.ok(stats.beginSegmentStalled > stalledBefore, `hz=${hz}: same-frame resume from stale must start stalled segment`);
      assert.equal(mic.stale, false, `hz=${hz}: must exit stale state on resume`);
      assert.ok(values.level > 0.7, `hz=${hz}: must recover level after mid-fade resume, got ${values.level}`);
      mic.free();
    }

    // C. Actual silence (zero PCM blocks keep arriving) stays on the live DSP path (never marked stale).
    {
      const { m } = createMockWasm();
      const { mic, ctx, node } = makeMic(m, rate);
      const values = blankValues();
      let frameIdx = 0;
      for (let t = 0; t <= 4000; t += stepMs) {
        ctx.currentTime = t / 1000;
        const block = t <= 1500 ? activeBlock : silentBlock;
        const target = Math.floor((t / 1000) * rate);
        while (frameIdx + blockLen <= target) {
          node.port.onmessage({ data: { frame: frameIdx, samples: block } });
          frameIdx += blockLen;
        }
        mic.frame(values, t);
        assert.equal(mic.stale, false, `hz=${hz}: live silence must not trigger stale-input path`);
      }
      assert.equal(values.beat, 0, `hz=${hz}: sustained silence must stop pulsing`);
      assert.equal(values.level, 0, `hz=${hz}: sustained silence must decay level to 0`);
      mic.free();
    }
  }
}

// 2. When out/hosts/wasm is built, also exercise MicSource with the real WASM DSP v4 + Mapper + ReactionSampler.
async function testMicWithRealWasm() {
  const wasmJs = resolve(ROOT, 'out/hosts/wasm/oscillux.js');
  const wasmBin = resolve(ROOT, 'out/hosts/wasm/oscillux_bg.wasm');
  if (!existsSync(wasmJs) || !existsSync(wasmBin)) return false;

  const m = await import(wasmJs);
  await m.default({ module_or_path: readFileSync(wasmBin) });

  const rate = 48000;
  const blockLen = 1024;
  const clickLen = Math.round(0.010 * rate);
  const makeClickBlock = startFrame => {
    const out = new Float32Array(blockLen);
    for (let i = 0; i < blockLen; i++) {
      const f = startFrame + i;
      const inBeat = f % (rate / 2);
      if (inBeat < clickLen) {
        out[i] = 0.8 * Math.sin(2 * Math.PI * 100 * inBeat / rate);
      }
    }
    return out;
  };

  for (const hz of [30, 60, 120]) {
    const stepMs = 1000 / hz;
    const { mic, ctx, node } = makeMic(m, rate);
    const values = blankValues();
    let frameIdx = 0;
    let activeBeat = 0;
    for (let t = 0; t <= 6000; t += stepMs) {
      ctx.currentTime = t / 1000;
      const target = Math.floor((t / 1000) * rate);
      while (frameIdx + blockLen <= target) {
        node.port.onmessage({ data: { frame: frameIdx, samples: makeClickBlock(frameIdx) } });
        frameIdx += blockLen;
      }
      mic.frame(values, t);
      if (t >= 3000) activeBeat = Math.max(activeBeat, values.beat);
    }
    assert.ok(activeBeat > 0.5, `wasm hz=${hz}: expected active beat > 0.5, got ${activeBeat}`);

    let finalBeat = 0;
    for (let t = 6000 + stepMs; t <= 16000; t += stepMs) {
      ctx.currentTime = t / 1000;
      mic.frame(values, t);
      if (t >= 15000) finalBeat = Math.max(finalBeat, values.beat);
    }
    assert.equal(finalBeat, 0, `wasm hz=${hz}: expected 0 beat in final second of stall, got ${finalBeat}`);
    assert.equal(values.locked, false, `wasm hz=${hz}: expected unlocked after stall`);
    mic.free();
  }
  return true;
}

testAudioCapture();
testMicMissingPushesAndRecovery();
const ranWasm = await testMicWithRealWasm();
console.log(`test-mic-stale: ok (30/60/120 Hz, capture + MicSource${ranWasm ? ' + real wasm' : ''})`);
