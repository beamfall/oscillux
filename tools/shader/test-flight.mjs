// SPDX-License-Identifier: AGPL-3.0-only
// Run the production speed function in WebGL, including the wrap at beat 32.
// Transform feedback retains the shader's float precision without a colour conversion.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const common = readFileSync(new URL('../../shaders/originals/common.glsl', import.meta.url), 'utf8');
const speedFn = /float osBeatSpeed\(float n\) \{[\s\S]+?\n\}/.exec(common);
const table = /OS_FLIGHT_DIST\[33\]\s*=\s*float\[33\]\(([^)]+)\)/.exec(common);
assert.ok(speedFn && table);

const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  const speed = await page.evaluate(fn => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const program = gl.createProgram();
    function attach(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, '#version 300 es\n' + source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    attach(gl.VERTEX_SHADER, fn + '\nout float speed; void main(){speed=osBeatSpeed(float(gl_VertexID));gl_Position=vec4(0.0);}');
    attach(gl.FRAGMENT_SHADER, 'void main(){}');
    gl.transformFeedbackVaryings(program, ['speed'], gl.INTERLEAVED_ATTRIBS);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const values = new Float32Array(33);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, buffer);
    gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, values.byteLength, gl.STREAM_READ);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, buffer);
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, values.length);
    gl.endTransformFeedback();
    gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, values);
    if (gl.getError() !== gl.NO_ERROR) throw Error('flight speed readback failed');
    return Array.from(values);
  }, speedFn[0]);
  assert.equal(speed[32], speed[0]);
  const expected = [0];
  for (let k = 0; k < 32; k++) {
    const area = Math.fround(speed[k] + speed[k + 1]) * 0.5;
    expected.push(Math.fround(expected[k] + area));
  }
  assert.deepEqual(table[1].split(',').map(Number).map(Math.fround), expected);
} finally {
  await browser.close();
}
