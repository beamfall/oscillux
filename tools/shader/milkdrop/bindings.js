// SPDX-License-Identifier: AGPL-3.0-only
// Metal flips file images on load. Reverse only these rows so generated
// noise and feedback never inherit a WebGL pixel-store flag.
export function externalPixels({ width, height, rgba }) {
	const bytes = atob(rgba);
	const out = new Uint8Array(bytes.length);
	const stride = width * 4;
	for (let row = 0; row < height; row++) {
		const from = (height - 1 - row) * stride;
		for (let i = 0; i < stride; i++)
			out[row * stride + i] = bytes.charCodeAt(from + i);
	}
	return out;
}

function milkBindings(gl, program, w, h, feedbackFormat, random, updateHue) {
	const { warp, comp } = preset.translated;
	if (!warp && !comp) return null;
	const stages = [warp, comp].map((code) => (code ? program(code) : null));
	// Pair adjacent taps using bilinear filtering. The two kernels each
	// sum to 36.6 across both sides of the sample.
	// Pass the single-precision kernel as uniforms as in the Metal port.
	// Folding the weights into the shader changes rounding in later passes.
	// Blur interpolates across one quad. Reusing the warp grid introduces
	// small UV changes that grow through repeated feedback.
	const down = program(
		`uniform vec2 stepUV, origin, range;
 uniform float edge, normalization;
 uniform vec4 weights, distances;
 vec3 pairAt(float distanceUV) {
   vec2 offset=distanceUV*stepUV;
   return texture(image,uv+origin-offset).rgb+texture(image,uv+origin+offset).rgb;
 }
 void main(){
   vec3 c;
   if(stepUV.x>0.){
     c=weights.x*pairAt(distances.x)+weights.y*pairAt(distances.y)
       +weights.z*pairAt(distances.z)+weights.w*pairAt(distances.w);
   }else{
     c=weights.x*pairAt(distances.x)+weights.y*pairAt(distances.y);
   }
   vec2 border=min(uv,1.-uv);
   float mask=mix(1.,clamp(sqrt(min(border.x,border.y))*5.,0.,1.),edge);
   color=vec4((c*normalization*range.x+range.y)*mask,1.);
 }`,
		`#version 300 es
 out vec2 uv;
 void main(){
   uv=vec2(gl_VertexID&1,gl_VertexID>>1);
   gl_Position=vec4(uv*2.-1.,0.,1.);
 }`,
	);
	const levels = [];
	const textures = Object.create(null);
	function upload(name, width, height, pixels) {
		const tex = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, tex);
		gl.texImage2D(
			gl.TEXTURE_2D,
			0,
			gl.RGBA,
			width,
			height,
			0,
			gl.RGBA,
			gl.UNSIGNED_BYTE,
			pixels,
		);
		textures[name] = tex;
	}
	for (const [name, image] of Object.entries(preset.textures ?? {}))
		upload(name, image.width, image.height, externalPixels(image));
	function target(width, height) {
		const tex = gl.createTexture(),
			fb = gl.createFramebuffer();
		gl.bindTexture(gl.TEXTURE_2D, tex);
		gl.texStorage2D(gl.TEXTURE_2D, 1, feedbackFormat, width, height);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
		gl.framebufferTexture2D(
			gl.FRAMEBUFFER,
			gl.COLOR_ATTACHMENT0,
			gl.TEXTURE_2D,
			tex,
			0,
		);
		if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
			throw Error("Blur target unavailable");
		return { fb, tex, width, height };
	}
	const maps = stages.map((p) => {
		if (!p) return [];
		const names = Object.keys(p).filter((k) => k.startsWith("sampler_"));
		if (names.length > gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS))
			throw Error("Texture unit budget exceeded");
		return names.map((key, i) => {
			const suffix = key.slice(8),
				name = suffix.replace(/^[fp][cw]_/, "");
			const sampler = gl.createSampler();
			const filter = /^p[cw]_/.test(suffix) ? gl.NEAREST : gl.LINEAR;
			gl.samplerParameteri(sampler, gl.TEXTURE_MIN_FILTER, filter);
			gl.samplerParameteri(sampler, gl.TEXTURE_MAG_FILTER, filter);
			const wrap =
				/^[fp]c_/.test(suffix) || /^blur[123]$/.test(suffix)
					? gl.CLAMP_TO_EDGE
					: gl.REPEAT;
			gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_S, wrap);
			gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_T, wrap);
			return { key, sampler, name, i };
		});
	});
	const values = new Float32Array(19 * 4);
	let depth = 0;
	const wanted = new Set();
	for (const { name } of maps.flat()) {
		if (name.startsWith("noise") && !textures[name]) wanted.add(name);
		if (/^blur[123]$/.test(name)) depth = Math.max(depth, Number(name[4]));
	}
	for (const [name, { size, bytes }] of milkNoise(wanted))
		upload(name, size, size, bytes);
	const clampSampler = gl.createSampler();
	gl.samplerParameteri(clampSampler, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
	for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
		gl.samplerParameteri(clampSampler, axis, gl.CLAMP_TO_EDGE);
	let low = 0,
		high = 1;
	// Only the first horizontal pass halves the source. Vertical passes
	// halve both axes. Alignment affects storage, not the next logical size.
	let width = w,
		height = h;
	function blurTarget(halve) {
		if (halve) {
			width = Math.max(16, width >> 1);
			height = Math.max(16, height >> 1);
		}
		return target((width + 3) & ~15, (height + 3) & ~3);
	}
	for (let i = 0; i < depth; i++) {
		const { min, max, edge } = preset.blur[i];
		const temp = blurTarget(i === 0);
		const level = blurTarget(true);
		textures["blur" + (i + 1)] = level.tex;
		levels.push({
			temp,
			level,
			edge,
			scale: (high - low) / (max - min),
			bias: (low - min) / (max - min),
		});
		low = min;
		high = max;
	}
	function reset() {
		random = milkShaderRandom();
		for (const { level } of levels) {
			gl.bindFramebuffer(gl.FRAMEBUFFER, level.fb);
			gl.clear(gl.COLOR_BUFFER_BIT);
		}
	}
	function filter(src, dst, dx, dy, ox, oy, scale, bias, edge) {
		gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb);
		gl.bindTexture(gl.TEXTURE_2D, src);
		gl.viewport(0, 0, dst.width, dst.height);
		gl.uniform2f(down.stepUV, dx, dy);
		gl.uniform2f(down.origin, ox, oy);
		gl.uniform2f(down.range, scale, bias);
		gl.uniform1f(down.edge, edge);
		if (dx) {
			gl.uniform4f(down.weights, 7.8, 6.4, 3.1, 1);
			gl.uniform4f(
				down.distances,
				0.9743589162826538,
				2.90625,
				4.77419376373291,
				6.6,
			);
		} else {
			gl.uniform4f(down.weights, 14.200000762939453, 4.1, 0, 0);
			gl.uniform4f(down.distances, 0.9014084339141846, 2.487804889678955, 0, 0);
		}
		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
	}
	// Warp samples the preceding blur. Composite samples the refreshed
	// history, before the new frame's shapes, waves and borders.
	function blur(tex, fb) {
		if (!levels.length) return;
		gl.activeTexture(gl.TEXTURE0);
		gl.useProgram(down.p);
		gl.uniform1f(down.normalization, 0.027322402223944664);
		gl.bindSampler(0, clampSampler);
		let width = w,
			height = h;
		for (const { temp, level, scale, bias, edge } of levels) {
			filter(tex, temp, 1 / width, 0, 1 / width, 1 / height, scale, bias, 0);
			filter(
				temp.tex,
				level,
				0,
				1 / temp.height,
				1 / temp.width,
				0,
				1,
				0,
				edge,
			);
			({ tex, width, height } = level);
		}
		gl.bindSampler(0, null);
		gl.viewport(0, 0, w, h);
		gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
	}
	function draw(index, s, tex, fb, count) {
		// Prepare shared uniforms before either stage, including composite-only
		// programs. Warp must never inherit the last composite's hue on reset.
		if (index === 0) {
			values.set(random.vector(), 52);
			values.set(random.presetVector, 56);
			const shades = updateHue(s.time, 1);
			for (let i = 0; i < 12; i++)
				values[60 + i + Math.floor(i / 3)] = shades[i];
		}
		const p = stages[index];
		if (!p) return false;
		gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
		gl.useProgram(p.p);
		gl.uniform1i(p.present, index);
		const vol = (s.bass + s.mid + s.treb) / 3;
		values.set([
			s.time,
			s.fps,
			s.frame,
			// The preview spans a nominal 20 seconds, then holds the final progress.
			Math.min(1, s.time / 20),
			s.bass,
			s.mid,
			s.treb,
			vol,
			s.bass_att,
			s.mid_att,
			s.treb_att,
			(s.bass_att + s.mid_att + s.treb_att) / 3,
		]);
		for (let n = 1; n <= 32; n++) values[n + 11] = s["q" + n] ?? 0;
		const ax = Math.min(1, w / h),
			ay = Math.min(1, h / w);
		values.set([w, h, 1 / w, 1 / h, ax, ay, 1 / ax, 1 / ay], 44);
		if (p["Params[0]"]) gl.uniform4fv(p["Params[0]"], values);
		for (const { key, sampler, name, i } of maps[index]) {
			gl.activeTexture(gl.TEXTURE0 + i);
			gl.bindSampler(i, sampler);
			gl.bindTexture(gl.TEXTURE_2D, name === "main" ? tex : textures[name]);
			gl.uniform1i(p[key], i);
		}
		gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
		for (const { i } of maps[index]) gl.bindSampler(i, null);
		gl.activeTexture(gl.TEXTURE0);
		return true;
	}
	return { draw, blur, reset };
}
