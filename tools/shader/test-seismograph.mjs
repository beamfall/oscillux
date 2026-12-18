// SPDX-License-Identifier: AGPL-3.0-only
// Run with the same Playwright installation as beat-lint. Verify the rendered
// feedback image, including a frame displacement smaller than a single pixel.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { lintAudioAt, renderOne, setUp } from './beat-lint.mjs';
import { loadReleaseSet } from './manifest.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const scene = loadReleaseSet(root).byId.get('seismograph');
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--mute-audio'] });
try {
  for (const [W, H, FPS, speed] of [[320, 180, 60, 0.45], [144, 256, 120, 0], [288, 162, 30, 0.45]]) {
    const page = await browser.newPage();
    await page.evaluate(setUp, { W, H });
    // Each register gets one burst. Change tempo halfway through the
    // recording while leaving the paper speed and input timestamps alone.
    const audio = Array.from({ length: 2 * FPS }, (_, i) => {
      const seconds = i / FPS;
      const beats = 1.25 * Math.min(seconds, 1) + 3 * Math.max(seconds - 1, 0);
      const bpm = seconds < 1 ? 75 : 180;
      const frame = lintAudioAt(beats * 3600 / bpm, bpm);
      frame.beat = 0;
      frame.level = 0;
      frame.spectrum = frame.spectrum.map((_, j) => {
        const start = j < 16 ? 1.2 : j < 40 ? 0.7 : 0.2;
        return i / FPS > start && i / FPS < start + 0.32 ? 0.68 : 0;
      });
      return frame;
    });
    const v = {
      fragment: scene.wrapper.wrapGLSL300(scene.body, scene.imageInput),
      vertex: scene.wrapper.VERTEX_300, palette: scene.palette,
      params: [speed, 0.55, 0.5], trailDecay: scene.trailDecay,
    };
    await page.evaluate(() => { window.lint.onFrame = pixels => { window.lastFrame = pixels; }; });
    const result = await page.evaluate(renderOne, { v, W, H, FPS, audio, tonemap: 'present' });
    assert.ifError(result.error);
    const positions = await page.evaluate(({ W, H }) => [0, 1, 2].map(row => {
      // Measure the bright stroke in the deflected row, excluding the live
      // pen and stationary labels. WebGL readback begins at the bottom.
      const center = Math.floor((row + 0.70 - 0.68 * 1.4 * 0.51) * H / 3);
      const p = window.lastFrame;
      let mass = 0, moment = 0;
      for (let x = 0; x < 0.87 * W; x++) {
        let bright = 0;
        for (let j = -2; j <= 2; j++) {
          const k = 4 * (x + W * (H - 1 - center - j));
          bright = Math.max(bright, p[k], p[k + 1], p[k + 2]);
        }
        mass += Math.max(0, bright - 70);
        moment += (x + 0.5) * Math.max(0, bright - 70);
      }
      return mass ? moment / (W * mass) : -1;
    }), { W, H });
    positions.forEach((x, row) => {
      const expected = 0.88 - (0.13 + 0.29 * speed) * (2 - 0.36 - 0.5 * row);
      assert.ok(Math.abs(x - expected) < 0.025, `${W}x${H} at ${FPS} Hz, row ${row} at ${x}, expected ${expected}`);
    });
    await page.close();
  }
} finally {
  await browser.close();
}
console.log('Seismograph recorded independent high, middle and low bursts at 30, 60 and 120 Hz');
