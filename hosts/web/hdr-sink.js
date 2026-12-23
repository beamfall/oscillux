// SPDX-License-Identifier: AGPL-3.0-only
// Shows the WebGL host's frames in HDR. A WebGL2 canvas can draw in float (drawingBufferStorage)
// but browsers do not yet show values above SDR white from it, and a WebGPU canvas they do
// (toneMapping 'extended'). So the host composes into its own float drawing buffer, and this
// copies that, unclamped, to a WebGPU canvas laid over it. The copy stays on the GPU.
// The frames are extended sRGB: 1.0 is SDR white, and the browser brings what the display cannot
// reach down to what it can.
export class HdrSink {
  /** A sink over `canvas`, or null where the browser cannot show HDR this way. */
  static async create(canvas, gl) {
    if (!navigator.gpu || !gl.drawingBufferStorage) return null;
    try {
      const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      const device = await adapter?.requestDevice();
      if (!device) return null;
      const failure = await copyFailure(device);
      if (!failure) return new HdrSink(canvas, gl, device);
      device.destroy();
      console.warn(`hdr: this browser cannot show float frames, output stays SDR (${failure})`);
      return null;
    } catch (e) {
      console.warn(`hdr: WebGPU is not usable, output stays SDR (${e.message || e})`);
      return null;
    }
  }

  constructor(canvas, gl, device) {
    this.source = canvas;
    this.gl = gl;
    this.device = device;
    this.lost = false;
    this.canvas = document.createElement('canvas');
    this.canvas.id = 'hdr';
    this.canvas.hidden = true;
    this.context = this.canvas.getContext('webgpu');
    this.context.configure({
      device, format: 'rgba16float', colorSpace: 'srgb', alphaMode: 'opaque', toneMapping: { mode: 'extended' },
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST,
    });
    canvas.after(this.canvas);
    device.lost.then(info => this.fail(`the WebGPU device was lost: ${info.message || info.reason}`));
    device.addEventListener('uncapturederror', e => this.fail(e.error.message));
  }

  /** Takes the sink's canvas away for good, uncovering the source; the host then draws SDR. */
  fail(reason) {
    if (this.lost) return;
    this.lost = true;
    this.canvas.remove();
    this.device.destroy();
    console.warn(`hdr: output is SDR (${reason})`);
  }

  /** Switches the WebGL drawing buffer to half float, or back to 8 bits with the sink hidden. */
  setFloat(on) {
    const { gl } = this;
    this.canvas.hidden = !on;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.drawingBufferStorage(on ? gl.RGBA16F : gl.RGBA8, this.source.width, this.source.height);
  }

  /** Shows the frame just drawn into the WebGL canvas. */
  show(W, H) {
    if (this.lost || this.gl.isContextLost()) return;
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    try {
      this.device.queue.copyExternalImageToTexture({ source: this.source }, { texture: this.context.getCurrentTexture() }, [W, H]);
    } catch (e) {
      this.fail(e.message || e);
    }
  }
}

// Copies one value above SDR white from a float WebGL canvas and reads it back. A browser can have
// both APIs and still fail this (software WebGPU does), so it is tried before anything covers the
// host's canvas. Returns what went wrong, or null.
async function copyFailure(device) {
  const size = 4, source = document.createElement('canvas');
  source.width = source.height = size;
  const gl = source.getContext('webgl2');   // drawingBufferStorage needs its default alpha
  if (!gl?.getExtension('EXT_color_buffer_float') && !gl?.getExtension('EXT_color_buffer_half_float')) return 'no float WebGL canvas';
  device.pushErrorScope('validation');
  let buffer, thrown = null;
  try {
    gl.drawingBufferStorage(gl.RGBA16F, size, size);
    gl.clearColor(1.5, 1.5, 1.5, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const texture = device.createTexture({ size: [size, size], format: 'rgba16float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC });
    device.queue.copyExternalImageToTexture({ source }, { texture }, [size, size]);
    buffer = device.createBuffer({ size: 256 * size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: 256 }, [size, size]);
    device.queue.submit([encoder.finish()]);
  } catch (e) {
    thrown = String(e.message || e);
  }
  const error = await device.popErrorScope();
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  if (thrown || error) return thrown ?? error.message;
  await buffer.mapAsync(GPUMapMode.READ);
  const red = new Uint16Array(buffer.getMappedRange())[0];
  return red === 0x3E00 ? null : 'values above white do not survive the copy';   // 1.5 as a half float
}
