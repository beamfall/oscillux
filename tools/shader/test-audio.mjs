// SPDX-License-Identifier: AGPL-3.0-only
// Exercise the web host with the production Wasm runtime, a manual audio clock
// and instrumented media devices. No microphone, network or wall-clock timing.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Audio } from '../../hosts/web/audio.js';

const wasm = resolve(process.argv[2] ?? 'out/hosts/wasm');
const m = await import(pathToFileURL(resolve(wasm, 'oscillux.js')));
await m.default({ module_or_path: readFileSync(resolve(wasm, 'oscillux_bg.wasm')) });
const audio = new Audio(m);
audio.interval = 0;
audio.clock = { ctxSec: ms => ms / 1000 };

let failure, tracks, nodes, decoded;
const failAt = stage => { if (failure === stage) throw new Error(stage); };
class Node {
  constructor(kind) {
    failAt(kind);
    this.kind = kind;
    this.connected = false;
    nodes.push(this);
  }
  connect(next) {
    this.connected = true;
    failAt(this.kind + '.connect');
    return next;
  }
  disconnect() { this.connected = false; }
}
globalThis.AudioWorkletNode = class extends Node {
  constructor() { super('worklet'); this.port = {}; }
};
Object.defineProperty(navigator, 'mediaDevices', { value: {
  async getUserMedia() {
    tracks = [0, 1].map(() => ({ stops: 0, stop() { this.stops++; } }));
    nodes = [];
    const acquired = tracks;
    return { getTracks: () => acquired };
  },
} });
audio.ctx = {
  async resume() {}, sampleRate: 48000, currentTime: 0, baseLatency: 0.01, outputLatency: 0.15,
  audioWorklet: { async addModule() { failAt('module'); } },
  createMediaStreamSource: () => new Node('source'),
  createGain: () => Object.assign(new Node('mute'), { gain: {} }),
  createBufferSource: () => ({ connect() {}, start() { failAt('start'); }, stop() {}, disconnect() {} }),
  async decodeAudioData() { return decoded; },
};
const released = () => {
  assert.equal(tracks.length, 2);
  assert.ok(tracks.every(t => t.stops === 1));
  assert.ok(nodes.every(n => !n.connected));
};

// First prove the capture fixture installs every connection and retires it.
assert.equal(await audio.openMic(), true);
assert.equal(nodes.length, 3);
assert.ok(nodes.every(n => n.connected));
assert.ok(tracks.every(t => !t.stops));
nodes[0].port.onmessage({ data: { frame: 48000, samples: new Float32Array(4096) } });
assert.ok(audio.source.chain.lastM >= 1000);
audio.synthetic();
released();
const previous = audio.source;
for (failure of ['module', 'worklet', 'source', 'mute', 'source.connect', 'worklet.connect', 'mute.connect', 'chain']) {
  audio.m = { ...m, ReactionSampler: class extends m.ReactionSampler {
    constructor(config) { failAt('chain'); super(config); }
  } };
  await assert.rejects(audio.openMic(), e => e.message === failure);
  released();
  assert.equal(audio.source, previous);
  audio.frame(0);
}
audio.m = m;
failure = null;
const loading = Promise.withResolvers(), installed = Promise.withResolvers();
audio.ctx.audioWorklet.addModule = () => { loading.resolve(); return installed.promise; };
const pending = audio.openMic();
await loading.promise;
audio.synthetic();
released();
installed.resolve();
assert.equal(await pending, false);
released();

// A stream can also arrive after its request has been superseded.
const requested = Promise.withResolvers(), allowed = Promise.withResolvers();
const acquire = navigator.mediaDevices.getUserMedia;
navigator.mediaDevices.getUserMedia = async () => {
  requested.resolve();
  await allowed.promise;
  return acquire();
};
const waiting = audio.openMic();
await requested.promise;
audio.synthetic();
allowed.resolve();
assert.equal(await waiting, false);
released();

const file = { name: 'loop', async arrayBuffer() { return new ArrayBuffer(0); } };
const rate = 48000;
const sample = (c, i) => ((i % 64) - 32) / (c ? -32 : 32);
for (const length of [48001, 13, 12 * 60 * rate]) {
  decoded = {
    numberOfChannels: 2, length, sampleRate: rate, duration: length / rate,
    copyFromChannel(dest, c, start) {
      assert.ok(dest.length <= 4096);
      for (let i = 0; i < dest.length && start + i < length; i++) dest[i] = sample(c, start + i);
    },
  };
  assert.equal(await audio.openFile(file), true);
  const source = audio.source, chain = source.chain;
  assert.equal(source.pcm.byteLength + source.channel.byteLength, 4096 * 3 * 4);
  let work = 0;
  const feed = chain.feed.bind(chain);
  chain.feed = (src, at, count) => {
    work += count;
    for (let i = 0; i < count; i++) {
      for (let c = 0; c < 2; c++) assert.equal(src[(at + i) * 2 + c], sample(c, (source.fed + i) % length));
    }
    feed(src, at, count);
  };
  for (const now of [250, 266, 400, 10400, 70400, 70416]) {
    work = 0;
    audio.frame(now);
    const heard = now - 50 - 160; // start delay and device latency
    assert.ok(Math.abs(audio.mediaMs - heard % (decoded.duration * 1000)) < 1e-6);
    assert.equal(source.chain, chain);
    assert.ok(chain.lastM - chain.analysisMs > heard - 1e-6);
    assert.ok(work <= rate / 2, `${work} frames at ${now} ms`);
    if (now === 10400 || now === 70400) assert.ok(work > 0);
  }
}
const playing = audio.source;
failure = 'start';
await assert.rejects(audio.openFile(file), /start/);
assert.equal(audio.source, playing);
failure = null;
decoded = { ...decoded, length: 512 * 1024 * 1024 / 8 + 1 };
await assert.rejects(audio.openFile(file), /512 MiB/);
assert.equal(audio.source, playing);
audio.source.free();
console.log('audio: capture cleanup, cancellation, bounded file analysis, loop and latency passed');
