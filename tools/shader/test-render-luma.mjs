// SPDX-License-Identifier: AGPL-3.0-only
// render.mjs reports relative luminance (linear sRGB, BT.709 weights) and names its backend
// flag (CORE-0118).
//
//   node tools/shader/test-render-luma.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { relativeLuminance } from './luminance.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

test('pure red, green and blue weigh 0.2126, 0.7152 and 0.0722', () => {
  for (const [rgb, want] of [[[255, 0, 0], 0.2126], [[0, 255, 0], 0.7152], [[0, 0, 255], 0.0722]]) {
    assert.ok(Math.abs(relativeLuminance(...rgb) - want) <= 0.001, `${rgb}: ${relativeLuminance(...rgb)}`);
  }
  assert.equal(relativeLuminance(0, 0, 0), 0);
  assert.ok(Math.abs(relativeLuminance(255, 255, 255) - 1) < 1e-9);
  // linear light, not 8-bit code values: sRGB mid-grey 128 is about 0.216
  assert.ok(Math.abs(relativeLuminance(128, 128, 128) - 0.2158605) < 1e-6);
});

test('render.mjs --help names the backend flag', () => {
  const run = spawnSync(process.execPath, [join(HERE, 'render.mjs'), '--help'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /--backend gpu\|swiftshader/);
});
