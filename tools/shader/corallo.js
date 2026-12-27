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
  uniform vec2 pixel, seed, origin;
  uniform float time, q1, q2, q3, q6, q7, zoom;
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
  void main(){
    vec2 center = .5+vec2(.08*sin(time*.031),.06*cos(time*.023));
    float a=.0004*sin(time*.05);
    vec2 p=center+mat2(cos(a),sin(a),-sin(a),cos(a))*(uv-center)/zoom;
    p-=.0006*vec2(.6*sin(uv.y*5.+time*.13),.4*cos(uv.x*4.-time*.11));
    vec3 px=texture(state,p).rgb;
    float b1=blur1(p).x;
    float wide=mix(blur2(p).x,blur3(p).x,q2);
    float u=px.x+(b1-wide)*(.55+.25*q1)+(px.x-b1)*.25;
    u=mix(u,smoothstep(.30,.70,u),.22);
    vec2 cell=gl_FragCoord.xy*.5+seed;
    u+=(noiseAt(floor(cell))-.5)*.06;
    float d=length((uv-origin)*vec2(1.,pixel.x/pixel.y));
    float r=(d-(1.-q6)*.18)/.012;
    float ring=exp(-r*r)*q6;
    float red=saturate(u+ring*.35);
    float sp=step(.9985-.0015*saturate(q3-.9),noiseAt(floor(cell*1.7)));
    color=vec4(red,saturate(px.y*.985+red*.022),saturate(px.z*.90+sp*.9+ring*.08),1.);
  }`,
	);
	const display = program(
		header +
			`
  void main(){
    float rad=length((uv-.5)*2.)*.70710678;
  vec2 d = pixel*2.0;
  float h = blur1(uv).x;
  float hx = blur1(uv + vec2(d.x,0)).x - blur1(uv - vec2(d.x,0)).x;
  float hy = blur1(uv + vec2(0,d.y)).x - blur1(uv - vec2(0,d.y)).x;
  vec3 nrm = normalize(vec3(-hx*6.0, -hy*6.0, 1.0));
  vec3 L = normalize(vec3(-0.5, 0.6, 0.65));
  float dif = saturate(dot(nrm, L));
  float spec = pow(saturate(dot(reflect(-L, nrm), vec3(0,0,1))), 24.0);
  vec3 px = texture(state,uv).rgb;
  float age = blur2(uv).y;
  vec3 sea = mix(vec3(0.0,0.03,0.07), vec3(0.0,0.16,0.22), saturate(1.0 - uv.y*1.1));
  float hv = blur3(uv).y*2.5 + uv.x*0.6 - uv.y*0.3 + q7*0.8;
  vec3 young = mix(vec3(1.0,0.42,0.22), vec3(1.0,0.78,0.30), 0.5 + 0.5*sin(hv*3.0));
  vec3 old = mix(vec3(0.60,0.08,0.30), vec3(0.35,0.10,0.55), 0.5 + 0.5*sin(hv*2.0 + 1.7));
  vec3 coral = mix(young, old, saturate(age*1.6));
  float m = smoothstep(0.35, 0.65, px.x);
  vec3 c = mix(sea*(0.6 + 0.4*dif), coral*(0.22 + 1.0*dif), m);
  c += spec*m*vec3(1.0,0.85,0.7)*0.7;
  vec2 cu = uv*vec2(7.0,5.0);
  float ca = sin(cu.x + sin(cu.y*1.3 + q7*9.0)*1.4) + sin(cu.y*1.1 + sin(cu.x*0.9 - q7*7.0)*1.6);
  float caus = pow(saturate(1.0 - abs(ca)*0.9), 6.0);
  c += vec3(0.30,0.65,0.70)*caus*(0.15 + 0.5*m)*(1.0 - uv.y*0.7);
  c += vec3(0.4,0.9,1.0)*blur1(uv).z*0.5 + vec3(0.6,1.0,1.0)*px.z*0.7;
  c *= 1.0 - 0.55*rad*rad;
  color = vec4(1.0 - exp(-c*1.6),1.0);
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
	let kick, mean, deviation, last, x, y, bass, mid, treble, random;
	function reset() {
		for (const t of [prev, next, ...horizontal, ...levels]) {
			gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
			gl.clear(gl.COLOR_BUFFER_BIT);
		}
		kick = bass = mid = treble = 0;
		mean = 1;
		deviation = 0.2;
		last = -10;
		x = y = 0.5;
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
		mean += (low - mean) * (1 - Math.exp(-1 / 48));
		deviation += (Math.abs(low - mean) - deviation) * (1 - Math.exp(-1 / 150));
		kick = Math.max(
			kick * 0.88,
			Math.min(1, ((low - mean) / Math.max(deviation, 0.1) - 0.8) / 1.5),
		);
		if (kick > 0.55 && time > last + 0.35) {
			last = time;
			x = 0.2 + 0.6 * rand();
			y = 0.2 + 0.6 * rand();
		}
		bass = 0.97 * bass + 0.03 * low;
		mid = 0.98 * mid + 0.02 * (test ? 1 : (input?.mid ?? 0));
		treble = 0.9 * treble + 0.1 * (test ? 1 : (input?.treble ?? 0));
		const mix = Math.max(
			0,
			Math.min(1, 0.5 + 0.35 * Math.sin(time * 0.043) + 0.15 * (mid - 1)),
		);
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
		gl.uniform2f(u.seed, rand() * 256, rand() * 256);
		gl.uniform2f(u.origin, x, y);
		gl.uniform1f(u.q1, kick);
		gl.uniform1f(u.q2, mix);
		gl.uniform1f(u.q3, treble);
		gl.uniform1f(u.q6, Math.exp((last - time) * 2.5));
		gl.uniform1f(u.zoom, 1.0004 + 0.0004 * bass);
		gl.uniform1f(u.time, time);
		gl.drawArrays(gl.TRIANGLES, 0, 3);

		gl.useProgram(rings.p);
		gl.enableVertexAttribArray(0);
		gl.enable(gl.BLEND);
		gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
		const cx = 0.28 * Math.sin(time * 0.071) + 0.08 * Math.sin(time * 0.23);
		const cy = 0.22 * Math.cos(time * 0.053) + 0.08 * Math.cos(time * 0.19);
		for (let channel = 0; channel < 2; channel++) {
			const sign = channel ? -1 : 1;
			let value = 0;
			for (let i = 0; i < 512; i++) {
				const sample = test
					? coralloSample(frame * 735 + 223 + i, channel)
					: (input?.pcm?.[2 * i + channel] ?? 0);
				value = 0.7 * value + 0.3 * sample;
				const angle = (i * 2 * Math.PI) / 511;
				const radius = channel
					? 0.1 + 0.3 * value
					: 0.16 + 0.06 * mix + 0.4 * value;
				points[2 * i] = 2 * sign * (cx + (radius * Math.cos(angle) * h) / w);
				points[2 * i + 1] = 2 * sign * (cy + radius * Math.sin(angle));
			}
			gl.bufferSubData(gl.ARRAY_BUFFER, 0, points);
			gl.uniform4f(
				rings.uniforms.ink,
				1,
				0,
				channel ? 0.6 : 0,
				channel ? 1 : 0.55 + 0.4 * mix,
			);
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
		gl.uniform1f(d.q7, time * 0.05);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
		const swap = prev;
		prev = next;
		next = swap;
	}
	reset();
	return { draw, reset };
}
