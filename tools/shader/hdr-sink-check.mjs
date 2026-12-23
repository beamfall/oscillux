// SPDX-License-Identifier: AGPL-3.0-only
// Checks how the web host puts HDR frames on screen (OSC-0061): the real hosts/web/hdr-sink.js,
// with its float drawing buffer and its copy from WebGL to a WebGPU canvas.
//
//   node tools/shader/hdr-sink-check.mjs [--require] [--software]
//
// Serves hosts/web (out/hosts/visuals.json from make host-bundle, out/hosts/wasm from make
// host-wasm) with requestAnimationFrame driven by the check, and compares the texture the WebGPU
// canvas shows with the drawing buffer it was copied from:
//   - at start and after a resize, every pixel arrives, the right way up, with the values above
//     SDR white kept;
//   - with reduced motion the host goes back to an 8-bit buffer with the HDR canvas hidden, and
//     returns to HDR without it;
//   - after a lost and restored WebGL context, HDR frames arrive again;
//   - after a lost WebGPU device, the HDR canvas is gone and the host draws SDR;
//   - no page, WebGL or WebGPU error is raised;
//   - where the copy drops values from the start, throws later or raises a WebGPU error later, the
//     host draws SDR with nothing over its canvas.
// Needs a browser that can copy a float WebGL canvas to a WebGPU one, which takes a real GPU
// (SwiftShader cannot, which --software asks for). Where a plain copy without the host fails, it
// checks only that the host draws SDR, prints SKIPPED and passes, or fails with --require. It reads the canvas back, so it says nothing about a real HDR display.
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { values: opts } = parseArgs({ options: { software: { type: 'boolean', default: false }, require: { type: 'boolean', default: false } } });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json' };
// Half floats hold a value to one part in 2048, and the copy may round.
const TOLERANCE = 0.002;
const SIZES = [{ width: 320, height: 180 }, { width: 420, height: 260 }];

const browser = await chromium.launch({ args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required', '--enable-unsafe-webgpu',
  ...(opts.software ? ['--enable-unsafe-swiftshader', '--use-webgpu-adapter=swiftshader'] : ['--enable-gpu', '--ignore-gpu-blocklist'])] });
const failures = [];
const fail = message => { console.error(`FAIL ${message}`); failures.push(message); };
let skipped = null;
try {
  skipped = await run();
} finally {
  await browser.close();
}
if (skipped) {
  console.log(`hdr-sink-check: SKIPPED (${skipped})`);
  process.exit(opts.require || failures.length ? 1 : 0);
}
console.log(failures.length ? `hdr-sink-check: ${failures.length} failures` : 'hdr-sink-check: ok');
process.exit(failures.length ? 1 : 0);

async function run() {
  const page = await browser.newPage({ viewport: SIZES[0] });
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 400)); });
  page.on('pageerror', e => errors.push(String(e).slice(0, 400)));
  // WebGPU needs a secure context, which a localhost name is
  await page.route('http://oscillux.localhost/**', route => {
    const path = join(ROOT, decodeURIComponent(new URL(route.request().url()).pathname));
    if (path === join(ROOT, 'probe')) return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html>' });
    if (!path.startsWith(ROOT + '/')) return route.fulfill({ status: 403 });
    try {
      return route.fulfill({ status: 200, contentType: TYPES[extname(path)] ?? 'application/octet-stream', body: readFileSync(path) });
    } catch {
      return route.fulfill({ status: 404 });
    }
  });
  await page.goto('http://oscillux.localhost/probe');
  const missing = await page.evaluate(probe).catch(e => `the probe failed: ${String(e).slice(0, 200)}`);

  await page.addInitScript(watch);
  const status = () => page.evaluate(() => document.getElementById('status').textContent);
  // `broken` is how the copy fails from the start, if it does
  const open = async (broken = '') => {
    await page.goto(`http://oscillux.localhost/hosts/web/index.html?visual=fireplace&quality=3&hdr=4&broken=${broken}`, { waitUntil: 'load' });
    // the page's own panels are overlay regions, which get no highlight and fill a page this small
    await page.addStyleTag({ content: '[data-overlay] { display: none !important; }' });
    for (let i = 0; i < 600 && !/frame \d+/.test(await status()); i++) {
      await page.evaluate(() => window.__tick(5));
      await page.waitForTimeout(20);
    }
    if (/frame \d+/.test(await status())) return true;
    fail(`the visual never drew: ${await status()} ${await page.evaluate(() => document.getElementById('err').textContent)} ${errors.join(' | ')}`);
    return false;
  };

  // `n` frames, the last one read back from both canvases.
  const hdrFrame = async (name, n = 60) => {
    const r = await page.evaluate(n => window.__sample(n), n);
    if (!r.shown || !r.attached) return fail(`${name}: no frame reached the HDR canvas`);
    if (!r.float || r.hidden) fail(`${name}: drawing buffer ${r.float ? 'float' : '8-bit'}, HDR canvas ${r.hidden ? 'hidden' : 'visible'}`);
    if (r.sink !== r.source) fail(`${name}: the HDR canvas is ${r.sink}, the host's ${r.source}`);
    if (!(r.worst <= TOLERANCE)) fail(`${name}: the shown frame is off by ${r.worst}`);
    if (!(r.peak > 1.05)) fail(`${name}: nothing above SDR white was shown (peak ${r.peak})`);
    if (!(r.flipped > 0.05)) fail(`${name}: the frame looks the same upside down, so its orientation is unchecked`);
    console.log(`${name}: ${r.sink}, off by at most ${r.worst.toFixed(4)}, peak ${r.peak.toFixed(2)}`);
  };
  const sdrFrame = async (name, gone) => {
    const r = await page.evaluate(() => window.__sample(20));
    if (r.shown || r.float) fail(`${name}: ${r.shown ? 'still copies HDR frames' : 'the drawing buffer is still float'}`);
    if (gone ? r.attached : !(r.attached && r.hidden)) fail(`${name}: the HDR canvas is ${gone ? 'still in the page' : r.attached ? 'still visible' : 'gone'}`);
    if (!(r.lit > 0.05)) fail(`${name}: ${(r.lit * 100).toFixed(1)}% of the canvas lit`);
    console.log(`${name}: 8-bit, ${(r.lit * 100).toFixed(0)}% lit`);
  };

  if (!await open()) return missing;
  if (missing) {
    await sdrFrame('no float copy', true);
    return missing;
  }

  // the host hears of the change by an event, after the query already matches
  const motion = async reducedMotion => {
    await page.evaluate(() => { window.__motion = new Promise(r => matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', r, { once: true })); });
    await page.emulateMedia({ reducedMotion });
    await page.evaluate(() => Promise.race([window.__motion.then(() => {}), new Promise(r => setTimeout(r, 5000))]));
  };

  await hdrFrame('start');
  await page.setViewportSize(SIZES[1]);
  await hdrFrame('resized');
  await motion('reduce');
  await sdrFrame('reduced motion', false);
  await motion('no-preference');
  await hdrFrame('motion again');

  await page.evaluate(() => { (window.__lose = document.getElementById('c').getContext('webgl2').getExtension('WEBGL_lose_context')).loseContext(); });
  await page.waitForTimeout(50);
  await page.evaluate(() => { window.__tick(5); window.__lose.restoreContext(); });
  await page.waitForFunction(() => !document.getElementById('c').getContext('webgl2').isContextLost(), null, { timeout: 5000, polling: 50 });
  await hdrFrame('context restored');

  await page.evaluate(async () => { window.__device.destroy(); await window.__device.lost; });
  await sdrFrame('device lost', true);

  errors.push(...await page.evaluate(() => [...window.__errors, document.getElementById('err').textContent].filter(Boolean)));
  if (errors.length) fail(`errors: ${[...new Set(errors)].join(' | ')}`);

  if (await open('drop')) await sdrFrame('copy drops values', true);
  for (const broken of ['throw', 'invalid']) {
    if (!await open()) continue;
    await hdrFrame(`before a copy that fails (${broken})`);
    await page.evaluate(b => { window.__broken = b; window.__tick(1); }, broken);
    await page.waitForFunction(() => !document.getElementById('hdr'), null, { timeout: 5000, polling: 50 }).catch(() => {});
    await sdrFrame(`copy fails (${broken})`, true);
  }
  return null;
}

// Runs in an empty page: copies one value above white as the sink does, without the sink. Returns
// what this browser lacks, or null.
async function probe() {
  if (!navigator.gpu) return 'no WebGPU in this browser';
  const canvas = document.createElement('canvas'), gl = canvas.getContext('webgl2');
  if (!gl?.drawingBufferStorage || !gl.getExtension('EXT_color_buffer_float')) return 'no float WebGL drawing buffer';
  const device = await navigator.gpu.requestAdapter().then(a => a?.requestDevice()).catch(() => null);
  if (!device) return 'no WebGPU device';
  const shown = document.createElement('canvas');
  canvas.width = canvas.height = shown.width = shown.height = 32;
  gl.drawingBufferStorage(gl.RGBA16F, 32, 32);
  gl.clearColor(1.5, 1.5, 1.5, 1); gl.clear(gl.COLOR_BUFFER_BIT);
  device.pushErrorScope('validation');
  const context = shown.getContext('webgpu');
  context.configure({ device, format: 'rgba16float', toneMapping: { mode: 'extended' },
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC });
  const texture = context.getCurrentTexture();
  device.queue.copyExternalImageToTexture({ source: canvas }, { texture }, [32, 32]);
  const buffer = device.createBuffer({ size: 256 * 32, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const encoder = device.createCommandEncoder();
  encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: 256 }, [32, 32]);
  device.queue.submit([encoder.finish()]);
  const error = await device.popErrorScope();
  if (error) return `no float copy to WebGPU: ${error.message.split('\n')[0]}`;
  await buffer.mapAsync(GPUMapMode.READ);
  return new Uint16Array(buffer.getMappedRange())[0] === 0x3E00 ? null : 'a copy to WebGPU does not keep values above white';
}

// Runs in the page before the host: drives its frames, and keeps the last frame the sink copied.
function watch() {
  const queue = [], errors = window.__errors = [];
  let now = 1000, sampling = false, taken = null;
  window.requestAnimationFrame = cb => queue.push(cb);
  window.__tick = n => {
    for (let i = 0; i < n; i++) {
      now += 1000 / 60;
      for (const cb of queue.splice(0)) cb(now);
    }
  };
  window.__broken = new URLSearchParams(location.search).get('broken');
  const drawn = gl => {
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, high = gl.drawingBufferFormat === gl.RGBA16F;
    const px = high ? new Float32Array(W * H * 4) : new Uint8Array(W * H * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, W, H, gl.RGBA, high ? gl.FLOAT : gl.UNSIGNED_BYTE, px);
    return { W, H, px, high };
  };
  const half = h => {
    const e = h >> 10 & 31, m = h & 1023, s = h & 32768 ? -1 : 1;
    return s * (e === 0 ? m * 2 ** -24 : e === 31 ? (m ? NaN : Infinity) : (1 + m / 1024) * 2 ** (e - 15));
  };
  window.__sample = async n => {
    const canvas = document.getElementById('c'), gl = canvas.getContext('webgl2'), hdr = document.getElementById('hdr');
    while (gl.getError() !== gl.NO_ERROR);
    window.__tick(n - 1);
    taken = null; sampling = true;
    window.__tick(1);
    sampling = false;
    const now = drawn(gl);
    for (let e; (e = gl.getError()) !== gl.NO_ERROR;) errors.push(`WebGL error ${e}`);
    const out = { shown: !!taken, float: now.high, hidden: !!hdr?.hidden, attached: !!hdr, source: `${canvas.width}x${canvas.height}` };
    if (!taken) {
      let lit = 0;
      for (let i = 0; i < now.px.length; i += 4) if (now.px[i] + now.px[i + 1] + now.px[i + 2] > (now.high ? 0.1 : 24)) lit++;
      return { ...out, lit: lit / (now.px.length / 4) };
    }
    const { buffer, stride, W, H, source } = taken;
    await buffer.mapAsync(GPUMapMode.READ);
    const px = new Uint16Array(buffer.getMappedRange());
    let worst = 0, flipped = 0, peak = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) {
      const v = half(px[y * stride / 2 + x * 4 + c]);
      // WebGL's first row is the bottom one
      const off = Math.abs(v - source.px[((source.H - 1 - y) * source.W + x) * 4 + c]);
      if (!(off <= worst)) worst = off;
      flipped = Math.max(flipped, Math.abs(v - source.px[(y * source.W + x) * 4 + c]));
      peak = Math.max(peak, v);
    }
    buffer.unmap();
    return { ...out, sink: `${W}x${H}`, worst, flipped, peak };
  };
  if (!navigator.gpu) return;
  const requestDevice = GPUAdapter.prototype.requestDevice;
  GPUAdapter.prototype.requestDevice = async function (...args) {
    const device = window.__device = await requestDevice.apply(this, args);
    device.addEventListener('uncapturederror', e => errors.push(`WebGPU: ${e.error.message}`));
    return device;
  };
  // the canvas texture can only be read back if it is configured for it
  const configure = GPUCanvasContext.prototype.configure;
  GPUCanvasContext.prototype.configure = function (c) {
    return configure.call(this, { ...c, usage: c.usage | GPUTextureUsage.COPY_SRC });
  };
  const copy = GPUQueue.prototype.copyExternalImageToTexture;
  GPUQueue.prototype.copyExternalImageToTexture = function (source, destination, size) {
    if (window.__broken === 'drop') return;
    if (window.__broken === 'throw') throw new DOMException('copy refused by the check', 'OperationError');
    copy.call(this, source, destination, window.__broken === 'invalid' ? [size[0] + 1, size[1]] : size);
    if (!sampling || window.__broken) return;
    const { texture } = destination, stride = Math.ceil(texture.width * 8 / 256) * 256;
    const buffer = window.__device.createBuffer({ size: stride * texture.height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const encoder = window.__device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: stride }, [texture.width, texture.height]);
    this.submit([encoder.finish()]);
    taken = { buffer, stride, W: texture.width, H: texture.height, source: drawn(source.source.getContext('webgl2')) };
  };
}
