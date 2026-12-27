// SPDX-License-Identifier: AGPL-3.0-only
/* Adapted from M0Rf30/projectm-presets, presets/M0Rf30 - Corallo Vivo.milk
   at 3c2c5170f4238363594f4c6bf2f4f0050ecfbc2a.
MIT License

Copyright (c) 2026 Gianluca Boiano (M0Rf30)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/

// Silent test fixture. Interpolate independent deterministic noise at 44.1 kHz.
// Each frame consumes 735 stereo pairs. The rings use the last 512 pairs.
function coralloSample(index, channel) {
	const interval = channel ? 173 : 137;
	const k = Math.floor(index / interval);
	const t = (index % interval) / interval;
	const blend = t * t * (3 - 2 * t);
	function knot(n) {
		let x = Math.imul(2 * n + channel + 1, 0x9e3779b1);
		x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
		return (x ^ (x >>> 13)) / 2147483648;
	}
	return Math.fround(0.18 * ((1 - blend) * knot(k) + blend * knot(k + 1)));
}

// Isolated WebGL2 study. The display texture never feeds the simulation.
function createCorallo(canvas) {
	const gl = canvas.getContext("webgl2", {
		antialias: false,
		preserveDrawingBuffer: true,
	});
	if (!gl) throw Error("WebGL2 required");
	const { width: w, height: h } = canvas;
	const vertex = `#version 300 es
  out vec2 uv;
  void main(){
    uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    gl_Position = vec4(uv*2.-1.,0.,1.);
  }`;
	const header = `#version 300 es
  precision highp float;
  in vec2 uv;
  out vec4 color;
  uniform sampler2D state, nearField, middleField, farField;
  uniform vec2 pixel, seed;
  uniform float time, zoom, rot, cx, cy, baseDX, baseDY;
  uniform float ${Array.from({ length: 32 }, (_, i) => "q" + (i + 1)).join(",")};
  vec3 sampleState(vec2 p){return texture(state,p).rgb;}
  const int sampler_noise_lq=0, sampler_pw_noise_lq=1;
  float milkPow(float a,float b){return b==2.0?a*a:pow(a,b);}
  float saturate(float x){return clamp(x,0.,1.);}
  vec3 blur1(vec2 p){return texture(nearField,p).rgb;}
  vec3 blur2(vec2 p){return texture(middleField,p).rgb;}
  vec3 blur3(vec2 p){return texture(farField,p).rgb;}
  `;
	function program(fragment, vert = vertex) {
		const p = gl.createProgram();
		for (const [type, source] of [
			[gl.VERTEX_SHADER, vert],
			[gl.FRAGMENT_SHADER, fragment],
		]) {
			const shader = gl.createShader(type);
			gl.shaderSource(shader, source);
			gl.compileShader(shader);
			if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
				throw Error(gl.getShaderInfoLog(shader));
			gl.attachShader(p, shader);
			gl.deleteShader(shader);
		}
		gl.linkProgram(p);
		if (!gl.getProgramParameter(p, gl.LINK_STATUS))
			throw Error(gl.getProgramInfoLog(p));
		gl.useProgram(p);
		const uniforms = {};
		for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
			const name = gl.getActiveUniform(p, i).name;
			uniforms[name] = gl.getUniformLocation(p, name);
		}
		for (const [i, key] of [
			"state",
			"nearField",
			"middleField",
			"farField",
		].entries())
			if (uniforms[key]) gl.uniform1i(uniforms[key], i);
		return { p, uniforms };
	}
	const soften = program(
		header +
			`
  uniform vec2 axis;
  void main(){
    vec2 d = pixel*axis;
    color = (texture(state,uv+d*.96)+texture(state,uv-d*.96))*.19
          + (texture(state,uv+d*2.91)+texture(state,uv-d*2.91))*.15
          + (texture(state,uv+d*4.88)+texture(state,uv-d*4.88))*.10
          + (texture(state,uv+d*6.84)+texture(state,uv-d*6.84))*.06;
  }`,
	);
	const evolve = program(
		header +
			`
  float noiseAt(vec2 p){
    vec3 f=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
    f+=dot(f,f.yzx+33.33);
    return fract((f.x+f.y)*f.z);
  }
  vec4 sampleNoise(int kind, vec2 p){
    vec2 grid=p*256.;
    vec2 cell=floor(grid);
    float n=noiseAt(cell);
    if(kind==sampler_noise_lq){
      vec2 f=fract(grid);
      n=mix(mix(n,noiseAt(cell+vec2(1.,0.)),f.x),
            mix(noiseAt(cell+vec2(0.,1.)),noiseAt(cell+vec2(1.)),f.x),f.y);
    }
    return vec4(n,noiseAt(cell+vec2(37.,23.)),0.,1.);
  }
  void main(){
    vec2 uv_orig=uv;
    float x=uv.x, y=uv.y, dx=baseDX, dy=baseDY;
    ${preset.glsl.pixel}
    vec2 center=vec2(cx,cy);
    vec2 uv=center+mat2(cos(rot),sin(rot),-sin(rot),cos(rot))*(uv_orig-center)/zoom-vec2(dx,dy);
    vec4 texsize=vec4(1./pixel,pixel),texsize_noise_lq=vec4(256.,256.,1./256.,1./256.);
    vec2 rand_frame=seed,aspect=vec2(1.,pixel.x/pixel.y);
    vec3 ret=vec3(0.);
    ${preset.glsl.warp}
    color=vec4(ret,1.);
  }`,
	);
	const display = program(
		header +
			`
  void main(){
    float rad=length((uv-.5)*2.)*.70710678;
    vec4 texsize=vec4(1./pixel,pixel);
    vec3 ret=vec3(0.);
    ${preset.glsl.comp}
    color=vec4(ret,1.);
  }`,
	);
	const rings = program(
		`#version 300 es
  precision highp float;
  uniform vec4 ink;
  out vec4 color;
  void main(){ color=ink; }`,
		`#version 300 es
  layout(location=0) in vec2 point;
  uniform vec2 offset;
  void main(){ gl_Position=vec4(point+offset,0.,1.); }`,
	);
	const points = new Float32Array(1024);
	gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
	gl.bufferData(gl.ARRAY_BUFFER, points.byteLength, gl.DYNAMIC_DRAW);
	gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
	function target(scale, vertical = scale) {
		const width = Math.floor(w / scale),
			height = Math.floor(h / vertical);
		const tex = gl.createTexture(),
			fb = gl.createFramebuffer();
		gl.bindTexture(gl.TEXTURE_2D, tex);
		gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
		for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
			gl.texParameteri(gl.TEXTURE_2D, filter, gl.LINEAR);
		gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
		gl.framebufferTexture2D(
			gl.FRAMEBUFFER,
			gl.COLOR_ATTACHMENT0,
			gl.TEXTURE_2D,
			tex,
			0,
		);
		if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
			throw Error("Missing target");
		return { width, height, fb, tex };
	}
	let prev = target(1),
		next = target(1);
	const horizontal = [target(2, 1), target(4, 2), target(8, 4)];
	const levels = [target(2), target(4), target(8)];
	function bind(pass, out, source) {
		gl.useProgram(pass.p);
		gl.bindFramebuffer(gl.FRAMEBUFFER, out?.fb ?? null);
		gl.viewport(0, 0, out?.width ?? w, out?.height ?? h);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, source.tex);
		const u = pass.uniforms;
		if (u.pixel) gl.uniform2f(u.pixel, 1 / source.width, 1 / source.height);
		return u;
	}
	let random;
	const machine = milkMachine(preset);
	function reset() {
		for (const t of [prev, next, ...horizontal, ...levels]) {
			gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
			gl.clear(gl.COLOR_BUFFER_BIT);
		}
		machine.reset();
		random = 66;
	}
	function rand() {
		random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
		return random / 4294967296;
	}
	function draw(frame, input) {
		const time = frame / 60;
		// Silent diagnostic sequence with isolated transients and asymmetric PCM.
		const test = input === undefined;
		const low = test
			? frame === 40 || frame === 210
				? 4
				: 1
			: (input?.bass ?? 0);
		const values = machine.frame({
			time,
			aspectx: w / h,
			aspecty: 1,
			bass: low,
			bass_att: input?.bass_att ?? low,
			mid_att: test ? 1 : (input?.mid_att ?? 0),
			treb_att: test ? 1 : (input?.treb_att ?? 0),
		});
		function upload(uniforms) {
			for (const key in values)
				if (uniforms[key] && /^(q[0-9]+|time|zoom|rot|cx|cy)$/.test(key))
					gl.uniform1f(uniforms[key], values[key]);
		}
		let source = prev;
		for (let i = 0; i < levels.length; i++) {
			const level = levels[i];
			bind(soften, horizontal[i], source);
			gl.uniform2f(soften.uniforms.axis, 1, 0);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
			bind(soften, level, horizontal[i]);
			gl.uniform2f(soften.uniforms.axis, 0, 1);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
			source = level;
		}
		for (let i = 0; i < 3; i++) {
			gl.activeTexture(gl.TEXTURE1 + i);
			gl.bindTexture(gl.TEXTURE_2D, levels[i].tex);
		}
		const u = bind(evolve, next, prev);
		gl.uniform2f(u.seed, rand(), rand());
		gl.uniform1f(u.baseDX, values.dx);
		gl.uniform1f(u.baseDY, values.dy);
		upload(u);
		gl.drawArrays(gl.TRIANGLES, 0, 3);

		gl.useProgram(rings.p);
		gl.enableVertexAttribArray(0);
		gl.enable(gl.BLEND);
		gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
		const sample = (i, channel) =>
			test
				? coralloSample(frame * 735 + 223 + i, channel)
				: (input?.pcm?.[2 * i + channel] ?? 0);
		for (const wave of preset.waves) {
			const ink = machine.wave(wave, points, sample);
			gl.bufferSubData(gl.ARRAY_BUFFER, 0, points);
			gl.uniform4f(rings.uniforms.ink, ink.r, ink.g, ink.b, ink.a);
			for (let j = 0; j < 4; j++) {
				gl.uniform2f(
					rings.uniforms.offset,
					((j & 1) * 2) / w,
					((j >> 1) * 2) / h,
				);
				gl.drawArrays(gl.LINE_STRIP, 0, 512);
			}
		}
		gl.disable(gl.BLEND);
		gl.disableVertexAttribArray(0);
		const d = bind(display, null, next);
		upload(d);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
		const swap = prev;
		prev = next;
		next = swap;
		return values;
	}
	reset();
	return { draw, reset };
}
