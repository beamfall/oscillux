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
			// Metal indexes the bottom row first, so the shared edge runs
			// from top left to bottom right in this top-origin buffer.
			indices.set([p + stride, p + stride + 1, p, p + stride + 1, p, p + 1], i);
			i += 6;
		}
	gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
	gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
	const radii = warpRadii(nx, ny, w, h);
	gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
	gl.bufferData(gl.ARRAY_BUFFER, radii, gl.STATIC_DRAW);
	gl.enableVertexAttribArray(1);
	gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 0, 0);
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
 layout(location=1) in float radius;
 out float meshRadius;
 uniform bool present;
 out vec2 uv, sampleUV;
 void main(){
   meshRadius=radius;
   uv=point.xy*.5+.5;sampleUV=point.zw;
   gl_Position=vec4(point.xy,0.,1.);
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
	// Metal samples white even for plain geometry. Bypassing the sample
	// changes low bits of the blend, which accumulate in 16-bit feedback.
	const white = gl.createTexture();
	gl.bindTexture(gl.TEXTURE_2D, white);
	gl.texImage2D(
		gl.TEXTURE_2D,
		0,
		gl.RGBA,
		1,
		1,
		0,
		gl.RGBA,
		gl.UNSIGNED_BYTE,
		new Uint8Array([255, 255, 255, 255]),
	);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
	const stroke = makeStrokes(gl, program, w, h, white);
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
	let nextFrame, elapsed;
	const tick = Math.fround(1 / 60);
	function reset() {
		hasMesh = false;
		nextFrame = 0;
		elapsed = 0;
		custom?.reset();
		machine.reset();
		for (const b of buffers) {
			gl.bindFramebuffer(gl.FRAMEBUFFER, b.fb);
			gl.clear(gl.COLOR_BUFFER_BIT);
		}
	}
	const clamp = (v, min = 0, max = 1) => Math.min(max, Math.max(min, v));
	function transform(s) {
		warpMesh(machine, s, mesh, nx, ny, w, h, radii);
		gl.bufferSubData(gl.ARRAY_BUFFER, 0, mesh);
		gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
	}
	const rawWave = new Float32Array(1024),
		stereo = new Float32Array(1024),
		curve = new Float32Array(1920),
		points = new Float32Array(1024);
	function drawWave(s, input, mode, clip) {
		if (mode < 0 || mode > 7)
			throw Error("unsupported dynamic wave mode " + mode);
		const vol = (s.bass + s.mid + s.treb) / 3;
		let alpha = s.wave_a;
		if (s.modwavealphabyvolume)
			alpha *= clamp(
				(vol - s.modwavealphastart) /
					Math.max(0.001, s.modwavealphaend - s.modwavealphastart),
			);
		if (mode === 1) alpha *= 1.25;
		if (mode === 3) alpha *= 1.3 * s.treb * s.treb;
		if (alpha < 0.004) return;
		for (let i = 0; i < 1024; i++)
			rawWave[i] =
				input === undefined
					? coralloSample(s.frame * 735 + 223 + (i >> 1), i & 1)
					: (input?.pcm?.[i] ?? 0);
		const count = prepareWave(
			rawWave,
			stereo,
			mode,
			s.wave_scale,
			s.wave_smoothing,
			clip,
		);
		const thick = (s.wave_thick || s.wave_dots) && w >= 512;
		const color = [s.wave_r, s.wave_g, s.wave_b];
		if (clip)
			for (let k = 0; k < 3; k++) color[k] = clamp(Math.fround(color[k]));
		const max = Math.max(...color);
		const bright = s.maximizewavecolor
			? clip && max <= 0.01
				? 1
				: Math.max(0.001, max)
			: 1;
		for (let k = 0; k < 3; k++) color[k] = clamp(color[k] / bright);
		color.push(clamp(alpha));
		if (clip) for (let k = 0; k < 4; k++) color[k] = layerChannel(color[k]);
		gl.blendFunc(
			gl.SRC_ALPHA,
			s.additivewave ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA,
		);
		for (let ch = 0; ch < (mode === 7 ? 2 : 1); ch++) {
			wavePoints(s, mode, stereo, count, ch, w, h, points, clip);
			const vertices = smoothWave(points, count, curve, 2, clip);
			stroke(
				curve,
				vertices,
				color,
				thick,
				s.wave_dots ? (thick ? 4 : 1) : 0,
				false,
				clip,
			);
		}
	}
	const drawLayers = makeLayers(gl, machine, program, w, h, stroke, white);
	const shaderRandom = milkShaderRandom();
	const custom = milkBindings(
		gl,
		program,
		w,
		h,
		feedbackFormat,
		shaderRandom,
		updateHue,
	);
	const phases = shaderRandom.phases;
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
		return shades;
	}
	function draw(frame, input) {
		const test = input === undefined;
		const bass = test
			? frame === 40 || frame === 210
				? 4
				: 1
			: (input?.bass ?? 0);
		const time = frame === nextFrame ? elapsed : Math.fround(frame / 60);
		nextFrame = frame + 1;
		elapsed = Math.fround(time + tick);
		const s = machine.frame({
			time,
			frame,
			// The port derives fps from its float time step. Truncating
			// fps * 5 gives 299, which can change pixel random ranges.
			fps: Math.fround(1 / tick),
			aspectx: Math.fround(1 / Math.fround(Math.min(1, w / h))),
			aspecty: Math.fround(1 / Math.fround(Math.min(1, h / w))),
			bass,
			bass_att: input?.bass_att ?? bass,
			mid_att: test ? 1 : (input?.mid_att ?? 0),
			treb_att: test ? 1 : (input?.treb_att ?? 0),
			mid: test ? 1 : (input?.mid ?? 0),
			treb: test ? 1 : (input?.treb ?? 0),
		});
		const prev = buffers[frame & 1],
			next = buffers[1 - (frame & 1)];
		// Use one stroke convention for both passes in the fixed stereo
		// pipeline. Other waveform layouts and translated shaders still use
		// normalized points for their feedback geometry.
		const mode = Math.trunc(s.wave_mode);
		const clip =
			!preset.translated?.warp &&
			!preset.translated?.comp &&
			!s.wave_thick &&
			!s.wave_dots &&
			(mode === 2 || mode === 3);
		const count = hasMesh && motionLines(s, mesh, nx, ny, w, h, lines, clip);
		if (count) {
			gl.bindFramebuffer(gl.FRAMEBUFFER, prev.fb);
			gl.enable(gl.BLEND);
			gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
			const ink = [s.mv_r, s.mv_g, s.mv_b, s.mv_a];
			if (clip) {
				for (let i = 0; i < count * 2; i++) lines[i] = lines[i] * 2 - 1;
				for (let i = 0; i < 4; i++) ink[i] = layerChannel(ink[i]);
			}
			stroke(lines, count, ink, false, 0, true, clip);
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
		custom?.blur(prev.tex, next.fb);
		gl.enable(gl.BLEND);
		drawLayers(
			(i, ch) =>
				test
					? coralloSample(frame * 735 + 223 + i, ch)
					: (input?.pcm?.[2 * i + ch] ?? 0),
			prev.tex,
			s.wave_scale,
		);
		const scrolling =
			mode === 4 &&
			Boolean(preset.translated?.warp && preset.translated?.comp) &&
			!s.wave_dots &&
			!s.wave_thick;
		drawWave(s, input, mode, clip || scrolling);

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
			gl.uniform4f(
				borders.outerInk,
				layerChannel(s.ob_r),
				layerChannel(s.ob_g),
				layerChannel(s.ob_b),
				layerChannel(s.ob_a),
			);
			gl.uniform4f(
				borders.innerInk,
				layerChannel(s.ib_r),
				layerChannel(s.ib_g),
				layerChannel(s.ib_b),
				layerChannel(s.ib_a),
			);
			gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
		}
		gl.disable(gl.BLEND);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		// Metal binds the previous image to custom composite shaders until
		// the end-of-frame swap. Fixed display reads the newly drawn image.
		if (custom?.draw(1, s, prev.tex, null, indices.length)) return s;
		gl.bindTexture(gl.TEXTURE_2D, next.tex);
		// Echo may address outside the image. Never inherit the wrap state
		// from the last time this ping-pong target was sampled by warp.
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		gl.useProgram(display.p);
		gl.uniform1i(display.present, 1);
		gl.uniform3fv(display["shades[0]"], updateHue(s.time, s.shader));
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
