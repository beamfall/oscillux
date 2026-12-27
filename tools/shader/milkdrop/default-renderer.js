// SPDX-License-Identifier: AGPL-3.0-only
// Offline preview of the default MilkDrop pipeline. Mesh evaluation uses
// the same expression interpreter as the trace tool.
function createPreview(canvas) {
	const gl = canvas.getContext("webgl2", {
		antialias: false,
		preserveDrawingBuffer: true,
	});
	if (!gl) throw Error("WebGL2 required");
	const { width: w, height: h } = canvas;
	const machine = milkMachine(preset);
	const nx = 48,
		ny = 36,
		stride = nx + 1;
	const mesh = new Float32Array(stride * (ny + 1) * 4);
	const indices = new Uint16Array(nx * ny * 6);
	for (let y = 0, i = 0; y < ny; y++)
		for (let x = 0; x < nx; x++) {
			const p = y * stride + x;
			indices.set([p, p + 1, p + stride, p + stride, p + 1, p + stride + 1], i);
			i += 6;
		}
	gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
	gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
	gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
	const lines = new Float32Array(64 * 48 * 4);
	gl.bufferData(
		gl.ARRAY_BUFFER,
		Math.max(lines.byteLength, mesh.byteLength),
		gl.DYNAMIC_DRAW,
	);
	gl.enableVertexAttribArray(0);
	const vertex = `#version 300 es
 layout(location=0) in vec4 point;
 uniform bool present;
 out vec2 uv, sampleUV;
 void main(){
   uv=point.xy;sampleUV=point.zw;
   gl_Position=vec4(uv*2.-1.,0.,1.);
   if(present) gl_Position.y=-gl_Position.y;
   gl_PointSize=2.;
 }`;
	function program(fragment, vs = vertex) {
		const p = gl.createProgram();
		for (const [type, src] of [
			[gl.VERTEX_SHADER, vs],
			[
				gl.FRAGMENT_SHADER,
				fragment.startsWith("#version")
					? fragment
					: `#version 300 es
  precision highp float;
  in vec2 uv,sampleUV;
  out vec4 color;
  uniform sampler2D image;
  ` + fragment,
			],
		]) {
			const sh = gl.createShader(type);
			gl.shaderSource(sh, src);
			gl.compileShader(sh);
			if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS))
				throw Error(gl.getShaderInfoLog(sh));
			gl.attachShader(p, sh);
			gl.deleteShader(sh);
		}
		gl.linkProgram(p);
		if (!gl.getProgramParameter(p, gl.LINK_STATUS))
			throw Error(gl.getProgramInfoLog(p));
		const uniforms = {};
		for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
			const name = gl.getActiveUniform(p, i).name;
			uniforms[name] = gl.getUniformLocation(p, name);
		}
		return { p, ...uniforms };
	}
	const warp = program(`uniform float fade;
 void main(){
 color=vec4(texture(image,sampleUV).rgb*fade,1.);
 }`);
	const wave = program("uniform vec4 ink; void main(){color=ink;}");
	const center = program(`uniform float aspect;
 void main(){
   vec2 d=abs(uv-.5);
   float weight=max(0.,1.-40.*(d.x*aspect+d.y));
   color=vec4(0.,0.,0.,weight*3./32.);
 }`);
	const borders = program(`uniform vec4 outerInk,innerInk;
 uniform vec2 sizes;
 void main(){
 vec2 edge=min(uv,1.-uv);
 float d=min(edge.x,edge.y)*2.;
 if(d>sizes.x+sizes.y)discard;
 color=d<sizes.x?outerInk:innerInk;
 }`);
	const display = program(`uniform vec4 echo, filters;
 uniform float gain;
 uniform vec3 shades[4];
 void main(){
 vec3 c=mix(texture(image,uv).rgb,texture(image,(uv-.5)*echo.zw/echo.x+.5).rgb,echo.y);
 vec3 tint=mix(mix(shades[3],shades[2],uv.x),mix(shades[1],shades[0],uv.x),uv.y);
 c=clamp(c*tint*gain,0.,1.);
 if(filters.x>.5)c=sqrt(c);
 if(filters.y>.5)c*=c;
 if(filters.z>.5)c=4.*c*(1.-c);
 if(filters.w>.5)c=1.-c;
 color=vec4(c,1.);
 }`);
	// Normalized feedback preserves faint trails across repeated decay
	// without changing the saturation behavior of additive drawing.
	const feedbackFormat =
		gl.getExtension("EXT_texture_norm16")?.RGBA16_EXT ?? gl.RGBA8;
	function target() {
		const fb = gl.createFramebuffer(),
			tex = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, tex);
		gl.texStorage2D(gl.TEXTURE_2D, 1, feedbackFormat, w, h);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
		gl.framebufferTexture2D(
			gl.FRAMEBUFFER,
			gl.COLOR_ATTACHMENT0,
			gl.TEXTURE_2D,
			tex,
			0,
		);
		if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
			throw Error("feedback unavailable");
		return { fb, tex };
	}
	const buffers = [target(), target()];
	let hasMesh = false;
	function reset() {
		hasMesh = false;
		custom?.reset();
		machine.reset();
		for (const b of buffers) {
			gl.bindFramebuffer(gl.FRAMEBUFFER, b.fb);
			gl.clear(gl.COLOR_BUFFER_BIT);
		}
	}
	const clamp = (v, min = 0, max = 1) => Math.min(max, Math.max(min, v));
	function transform(s) {
		warpMesh(machine, s, mesh, nx, ny, w, h);
		gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh);
		gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
	}
	const stereo = new Float32Array(1024),
		points = new Float32Array(1024);
	function drawWave(s, input) {
		const mode = Math.trunc(s.wave_mode);
		if (mode < 0 || mode > 7)
			throw Error("unsupported dynamic wave mode " + mode);
		const smooth = clamp(s.wave_smoothing, 0, 0.99);
		for (let i = 0; i < 1024; i++) {
			const value =
				input === undefined
					? coralloSample(s.frame * 735 + 223 + (i >> 1), i & 1)
					: (input?.pcm?.[i] ?? 0);
			stereo[i] =
				value * s.wave_scale * (1 - smooth) +
				(i >= 2 ? stereo[i - 2] * smooth : 0);
		}
		const vol = (s.bass + s.mid + s.treb) / 3;
		let alpha = s.wave_a;
		if (s.modwavealphabyvolume)
			alpha *= clamp(
				(vol - s.modwavealphastart) /
					Math.max(0.001, s.modwavealphaend - s.modwavealphastart),
			);
		if (mode === 3) alpha *= clamp(vol * vol * 0.5);
		const bright = s.maximizewavecolor
			? Math.max(0.001, s.wave_r, s.wave_g, s.wave_b)
			: 1;
		gl.useProgram(wave.p);
		gl.uniform4f(
			wave.ink,
			clamp(s.wave_r / bright),
			clamp(s.wave_g / bright),
			clamp(s.wave_b / bright),
			clamp(alpha),
		);
		gl.blendFunc(
			gl.SRC_ALPHA,
			s.additivewave ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA,
		);
		gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
		for (let ch = 0; ch < (mode === 7 ? 2 : 1); ch++) {
			let prior = 0;
			for (let i = 0; i < 512; i++) {
				const f = i / 511,
					L = stereo[i * 2],
					R = stereo[i * 2 + 1],
					delayed = stereo[((i + 32) % 512) * 2];
				const m = s.wave_mystery;
				let x, y;
				if (mode === 0 || mode === 1) {
					const angle =
						mode === 0
							? f * 2 * Math.PI + s.time * 0.2
							: delayed * 3 + s.time * 2;
					const r = 0.19 + R * 0.23 + m * 0.05;
					x = r * Math.cos(angle);
					y = r * Math.sin(angle);
				} else if (mode === 2 || mode === 3) {
					x = R * 0.5;
					y = delayed * 0.5;
				} else if (mode === 4) {
					x = ((f - 0.5) * w) / h + 0.08 * L;
					y = 0.35 * R + 0.22 * (R - prior);
					prior = R;
				} else if (mode === 5) {
					const a = s.time * 0.3,
						c = Math.cos(a),
						b = Math.sin(a);
					const u = L * R - delayed * delayed,
						v = L * L - R * R;
					x = (u * c - v * b) * 2;
					y = (v * c + u * b) * 2;
				} else {
					const angle = (m * Math.PI) / 2,
						along = (f - 0.5) * Math.hypot(w / h, 1);
					const amp =
						(ch ? R : L) * 0.24 +
						(mode === 7 ? (ch ? 1 : -1) * s.wave_y * s.wave_y * 0.25 : 0);
					x = along * Math.cos(angle) - amp * Math.sin(angle);
					y = along * Math.sin(angle) + amp * Math.cos(angle);
				}
				points[2 * i] = s.wave_x + (x * h) / w;
				points[2 * i + 1] = s.wave_y + y;
			}
			for (let pass = 0; pass < (s.wave_thick ? 4 : 1); pass++) {
				if (pass)
					for (let i = 0; i < 1024; i += 2) {
						points[i] += (pass === 2 ? -1 : 1) / w;
						if (pass === 2) points[i + 1] += 1 / h;
					}
				gl.bufferSubData(gl.ARRAY_BUFFER, 0, points);
				gl.drawArrays(s.wave_dots ? gl.POINTS : gl.LINE_STRIP, 0, 512);
			}
		}
	}
	const drawLayers = makeLayers(gl, machine, program, w, h);
	const custom = milkBindings(gl, program, w, h);
	// Stable phase offsets let a reset replay the same preset-specific hue.
	const phases = [0, 8, 16].map(
		(i) =>
			(parseInt(preset.sha256.slice(i, i + 8), 16) * 2 * Math.PI) / 4294967296,
	);
	const shades = new Float32Array(12);
	function updateHue(time, amount) {
		const strength = clamp(amount);
		if (!strength) shades.fill(1);
		else
			for (let i = 0; i < 4; i++) {
				const r = 0.6 + 0.3 * Math.sin(0.429 * time + 3 + 21 * i + phases[0]);
				const g = 0.6 + 0.3 * Math.sin(0.321 * time + 1 + 13 * i + phases[1]);
				const b = 0.6 + 0.3 * Math.sin(0.387 * time + 6 + 9 * i + phases[2]);
				const peak = Math.max(r, g, b);
				shades[3 * i] = 1 + 0.5 * strength * (r / peak - 1);
				shades[3 * i + 1] = 1 + 0.5 * strength * (g / peak - 1);
				shades[3 * i + 2] = 1 + 0.5 * strength * (b / peak - 1);
			}
		gl.uniform3fv(display["shades[0]"], shades);
	}
	function draw(frame, input) {
		const test = input === undefined;
		const bass = test
			? frame === 40 || frame === 210
				? 4
				: 1
			: (input?.bass ?? 0);
		const s = machine.frame({
			time: frame / 60,
			frame,
			fps: 60,
			aspectx: Math.max(1, h / w),
			aspecty: Math.max(1, w / h),
			bass,
			bass_att: input?.bass_att ?? bass,
			mid_att: test ? 1 : (input?.mid_att ?? 0),
			treb_att: test ? 1 : (input?.treb_att ?? 0),
			mid: test ? 1 : (input?.mid ?? 0),
			treb: test ? 1 : (input?.treb ?? 0),
		});
		const prev = buffers[frame & 1],
			next = buffers[1 - (frame & 1)];
		const count = hasMesh && motionLines(s, mesh, nx, ny, w, h, lines);
		if (count) {
			gl.bindFramebuffer(gl.FRAMEBUFFER, prev.fb);
			gl.enable(gl.BLEND);
			gl.useProgram(wave.p);
			gl.uniform4f(
				wave.ink,
				clamp(s.mv_r),
				clamp(s.mv_g),
				clamp(s.mv_b),
				clamp(s.mv_a),
			);
			gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
			gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
			gl.bufferSubData(gl.ARRAY_BUFFER, 0, lines, 0, count * 2);
			gl.drawArrays(gl.LINES, 0, count);
			gl.disable(gl.BLEND);
		}
		gl.bindFramebuffer(gl.FRAMEBUFFER, next.fb);
		gl.bindTexture(gl.TEXTURE_2D, prev.tex);
		for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
			gl.texParameteri(
				gl.TEXTURE_2D,
				axis,
				s.wrap ? gl.REPEAT : gl.CLAMP_TO_EDGE,
			);
		transform(s);
		hasMesh = true;
		if (!custom?.draw(0, s, prev.tex, next.fb, indices.length)) {
			gl.useProgram(warp.p);
			gl.uniform1f(warp.fade, clamp(s.decay));
			gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
		}
		custom?.blur(prev.tex, next.fb, indices.length);
		gl.enable(gl.BLEND);
		drawLayers(
			(i, ch) =>
				test
					? coralloSample(frame * 735 + 223 + i, ch)
					: (input?.pcm?.[2 * i + ch] ?? 0),
			prev.tex,
			s.wave_scale,
		);
		drawWave(s, input);

		gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh);
		gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
		if (s.darken_center) {
			gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
			gl.useProgram(center.p);
			gl.uniform1f(center.aspect, w / h);
			gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
		}
		if (s.ob_size + s.ib_size > 0) {
			gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
			gl.useProgram(borders.p);
			gl.uniform2f(borders.sizes, s.ob_size, s.ib_size);
			gl.uniform4f(borders.outerInk, s.ob_r, s.ob_g, s.ob_b, s.ob_a);
			gl.uniform4f(borders.innerInk, s.ib_r, s.ib_g, s.ib_b, s.ib_a);
			gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
		}
		gl.disable(gl.BLEND);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.bindTexture(gl.TEXTURE_2D, next.tex);
		if (custom?.draw(1, s, next.tex, null, indices.length)) return s;
		// Echo may address outside the image. Never inherit the wrap state
		// from the last time this ping-pong target was sampled by warp.
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		gl.useProgram(display.p);
		gl.uniform1i(display.present, 1);
		updateHue(s.time, s.shader);
		gl.uniform4f(
			display.echo,
			Math.max(0.01, s.echo_zoom),
			clamp(s.echo_alpha),
			s.echo_orient & 1 ? -1 : 1,
			s.echo_orient & 2 ? -1 : 1,
		);
		gl.uniform4f(display.filters, s.brighten, s.darken, s.solarize, s.invert);
		// Video echo draws its base image once before any extra gamma passes.
		gl.uniform1f(
			display.gain,
			s.echo_alpha > 0.001 ? Math.max(1, s.gamma) : s.gamma,
		);
		gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
		return s;
	}
	reset();
	return { draw, reset };
}
