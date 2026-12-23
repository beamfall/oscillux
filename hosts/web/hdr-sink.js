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
      return device ? new HdrSink(canvas, gl, device) : null;
    } catch (e) {
      console.warn(`hdr: no WebGPU device, output stays SDR (${e.message || e})`);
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
    device.lost.then(info => {
      this.lost = true;
      this.canvas.remove();
      console.warn(`hdr: the WebGPU device was lost, output is SDR (${info.message || info.reason})`);
    });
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
    if (this.lost) return;
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    this.device.queue.copyExternalImageToTexture({ source: this.source }, { texture: this.context.getCurrentTexture() }, [W, H]);
  }
}
