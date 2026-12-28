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
   color=vec4(0.,0.,0.,weight*23./255.);
 }`);
	const borders = program(`uniform vec4 outerInk,innerInk;
 uniform vec2 sizes,viewport;
 void main(){
 // Include left/top edge pixels and exclude right/bottom edge pixels.
 vec2 outer=viewport*(sizes.x*.5);
 vec2 inner=viewport*((sizes.x+sizes.y)*.5);
 if(all(greaterThanEqual(gl_FragCoord.xy,inner)) && all(lessThan(gl_FragCoord.xy,viewport-inner)))discard;
 bool border=any(lessThan(gl_FragCoord.xy,outer)) || any(greaterThanEqual(gl_FragCoord.xy,viewport-outer));
 color=border?outerInk:innerInk;
 color.rgb*=texture(image,vec2(0.)).rgb;
 }`);
	// Each pass is a single strip. Vertex color quantization precedes
	// interpolation, and the display target rounds between additive draws.
	const display = program(
		`in vec3 tint;
 void main(){color=vec4(texture(image,sampleUV).rgb*tint,1.);}`,
		`#version 300 es
 uniform vec4 bounds;
 uniform vec3 shades[4];
 out vec3 tint;
 out vec2 sampleUV;
 void main(){
   int i=gl_VertexID;
   vec2 p=vec2(i&1,1-(i>>1));
   gl_Position=vec4(p*2.-1.,0.,1.);
   sampleUV=vec2(p.x==0.?bounds.x:bounds.z,p.y==0.?bounds.y:bounds.w);
   tint=shades[i];
 }`,
	);
	const colors = new Float32Array(12);
	function present(s, tex) {
		// Match the reference raster direction before flipping for the canvas.
		gl.bindFramebuffer(gl.FRAMEBUFFER, screen.fb);
		const f = Math.fround,
			echo = clamp(f(s.echo_alpha)),
			gain = clamp(f(s.gamma), 0, 8);
		const doubled = echo > 0.001;
		const levels = doubled
			? Math.trunc(f(gain - f(0.0001)))
			: Math.trunc(f(gain - f(0.001)));
		const tint = updateHue(s.time, s.shader);
		gl.useProgram(display.p);
		gl.bindTexture(gl.TEXTURE_2D, tex);
		for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
			gl.texParameteri(gl.TEXTURE_2D, axis, gl.REPEAT);
		for (let layer = 0; layer <= (doubled ? 1 : 0); layer++) {
			const zoom = layer ? Math.max(0.01, f(s.echo_zoom)) : 1;
			const lo = f(0.5 - f(0.5 / zoom)),
				hi = f(0.5 + f(0.5 / zoom));
			const flipX = layer && s.echo_orient & 1,
				flipY = layer && s.echo_orient & 2;
			gl.uniform4f(
				display.bounds,
				flipX ? f(1 - lo) : lo,
				flipY ? f(1 - lo) : lo,
				flipX ? f(1 - hi) : hi,
				flipY ? f(1 - hi) : hi,
			);
			const weight = doubled ? (layer ? echo : f(1 - echo)) : 1;
			for (let pass = 0; pass <= levels; pass++) {
				const gamma =
					pass === levels && (!doubled || pass > 0) ? f(gain - levels) : 1;
				for (let i = 0; i < 12; i++)
					colors[i] = layerChannel(f(gamma * weight) * tint[i]);
				gl.uniform3fv(display["shades[0]"], colors);
				gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
				if (!layer && !pass) {
					gl.enable(gl.BLEND);
					gl.blendFunc(gl.ONE, gl.ONE);
				}
			}
		}
		if (s.brighten || s.darken || s.solarize || s.invert) {
			gl.bindTexture(gl.TEXTURE_2D, white);
			gl.uniform3fv(display["shades[0]"], colors.fill(1));
			function filter(src, dst) {
				gl.blendFuncSeparate(src, dst, gl.ONE, gl.ZERO);
				gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
			}
			if (s.brighten) {
				filter(gl.ONE_MINUS_DST_COLOR, gl.ZERO);
				filter(gl.ZERO, gl.DST_COLOR);
				filter(gl.ONE_MINUS_DST_COLOR, gl.ZERO);
			}
			if (s.darken) filter(gl.ZERO, gl.DST_COLOR);
			if (s.solarize) {
				filter(gl.ZERO, gl.ONE_MINUS_DST_COLOR);
				filter(gl.DST_COLOR, gl.ONE);
			}
			if (s.invert) filter(gl.ONE_MINUS_DST_COLOR, gl.ZERO);
		}
		gl.disable(gl.BLEND);
		gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
		gl.blitFramebuffer(0, 0, w, h, 0, h, w, 0, gl.COLOR_BUFFER_BIT, gl.NEAREST);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
	}
	// Normalized feedback preserves faint trails across repeated decay
	// without changing the saturation behavior of additive drawing.
	const feedbackFormat =
		gl.getExtension("EXT_texture_norm16")?.RGBA16_EXT ?? gl.RGBA8;
	function target(format = feedbackFormat) {
		const fb = gl.createFramebuffer(),
			tex = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, tex);
		gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h);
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
	const buffers = [target(), target()],
		screen = preset.translated?.comp ? null : target(gl.RGBA8);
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
		const fixedCurve =
			(mode === 0 || mode === 5) &&
			!preset.translated?.warp &&
			!preset.translated?.comp &&
			!s.wave_dots &&
			!s.wave_thick;
		const scrolling =
			mode === 4 &&
			Boolean(preset.translated?.warp && preset.translated?.comp) &&
			!s.wave_dots &&
			!s.wave_thick;
		drawWave(s, input, mode, clip || scrolling || fixedCurve);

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
			gl.bindTexture(gl.TEXTURE_2D, white);
			gl.uniform2f(borders.viewport, w, h);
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
		present(s, next.tex);
		return s;
	}
	reset();
	return { draw, reset };
}
