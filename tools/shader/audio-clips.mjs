// SPDX-License-Identifier: AGPL-3.0-only
// Loads and samples short real-music clips (analyzed through Oscillux DSP v4, mapper and
// reaction sampler) at arbitrary frame timestamps `t`, supporting variable host `dt` traces.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const CLIPS_DIR = join(HERE, 'clips');
export const AUDIO_CLIPS = Object.freeze(['breakbeat', 'drop', 'rock']);

const CONTINUOUS = [
  'amplitude', 'level', 'bass', 'mid', 'treble',
  'onset', 'bassImpact', 'flux', 'spectralCentroid',
  'beat', 'downbeat',
];

export function loadAudioClip(nameOrPath) {
  const path = AUDIO_CLIPS.includes(nameOrPath)
    ? join(CLIPS_DIR, `${nameOrPath}.json`)
    : resolve(nameOrPath);
  const doc = JSON.parse(readFileSync(path, 'utf8'));
  const frames = Array.isArray(doc) ? doc : doc?.frames;
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new Error(`audio clip "${nameOrPath}" has no frames`);
  }
  const dtSec = Number(doc.dtSec) > 0 ? Number(doc.dtSec) : (frames.length > 1 && frames[1].t > frames[0].t ? frames[1].t - frames[0].t : 1 / 60);
  const durationSec = Number(doc.durationSec) > 0 ? Number(doc.durationSec) : frames.length * dtSec;
  const beatsPerLoop = Number.isFinite(doc.beatsPerLoop) ? doc.beatsPerLoop : Math.max(0, frames.at(-1).beatCount ?? 0);
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (!Array.isArray(f.spectrum) || f.spectrum.length !== 64) {
      throw new Error(`audio clip "${nameOrPath}" frame ${i}: spectrum must have 64 bins`);
    }
  }
  return {
    id: doc.id ?? nameOrPath,
    title: doc.title ?? nameOrPath,
    dtSec,
    durationSec,
    beatsPerLoop,
    frames,
  };
}

const lerp = (a, b, t) => a + (b - a) * t;
function lerpPhase(a, b, t) {
  const d = ((b - a + 1.5) % 1 + 1) % 1 - 0.5;
  return (((a + d * t) % 1) + 1) % 1;
}

/** Sample `clip` at timestamp `t` seconds (wrapping smoothly across loops). */
export function sampleClipAt(clip, t) {
  const { frames, durationSec, beatsPerLoop } = clip;
  const loops = Math.floor(t / durationSec);
  const u = t - loops * durationSec;
  let lo = 0, hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((frames[mid].t ?? mid * clip.dtSec) <= u) lo = mid;
    else hi = mid - 1;
  }
  const f0 = frames[lo];
  const nextIdx = (lo + 1) % frames.length;
  const f1 = frames[nextIdx];
  const t0 = f0.t ?? lo * clip.dtSec;
  const t1 = nextIdx === 0 ? durationSec : (f1.t ?? nextIdx * clip.dtSec);
  const span = Math.max(1e-6, t1 - t0);
  const alpha = Math.min(1, Math.max(0, (u - t0) / span));

  const out = {};
  for (const k of CONTINUOUS) out[k] = lerp(f0[k] ?? 0, f1[k] ?? 0, alpha);
  out.beatPhase = lerpPhase(f0.beatPhase ?? 0, f1.beatPhase ?? 0, alpha);
  out.barPhase = lerpPhase(f0.barPhase ?? 0, f1.barPhase ?? 0, alpha);
  const wrappedBeat = (f1.beatPhase ?? 0) < (f0.beatPhase ?? 0) && alpha >= 0.5;
  const baseBeat = wrappedBeat && f1.beatCount !== undefined && nextIdx > 0 ? f1.beatCount : (f0.beatCount ?? 0);
  out.beatCount = baseBeat + loops * beatsPerLoop;
  out.spectrum = new Array(64);
  for (let i = 0; i < 64; i++) out.spectrum[i] = lerp(f0.spectrum[i], f1.spectrum[i], alpha);
  return out;
}
