// SPDX-License-Identifier: AGPL-3.0-only
function milkBindings(gl, program, w, h) {
	const { warp, comp } = preset.translated;
	if (!warp && !comp) return null;
	const stages = [warp, comp].map((code) => (code ? program(code) : null));
	// Pair adjacent taps using bilinear filtering. The two kernels each
	// sum to 36.6 across both sides of the sample.
	const down = program(`uniform vec2 stepUV, range;
 uniform float edge;
 vec3 pairAt(float distanceUV) {
   vec2 offset=distanceUV*stepUV;
   return texture(image,uv-offset).rgb+texture(image,uv+offset).rgb;
 }
 void main(){
   vec3 c;
   if(stepUV.x>0.){
     c=7.8*pairAt(7.6/7.8)+6.4*pairAt(2.+5.8/6.4)
       +3.1*pairAt(4.+2.4/3.1)+pairAt(6.6);
   }else{
     c=14.2*pairAt(12.8/14.2)+4.1*pairAt(2.+2./4.1);
   }
   vec2 border=min(uv,1.-uv);
   float mask=mix(1.,clamp(sqrt(min(border.x,border.y))*5.,0.,1.),edge);
   color=vec4((c/36.6*range.x+range.y)*mask,1.);
 }`);
	const levels = [];
	const textures = Object.create(null);
	for (const [name, image] of Object.entries(preset.textures ?? {})) {
		const pixels = Uint8Array.from(atob(image.rgba), (c) => c.charCodeAt(0));
		const tex = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, tex);
		gl.texImage2D(
			gl.TEXTURE_2D,
			0,
			gl.RGBA,
			image.width,
			image.height,
			0,
			gl.RGBA,
			gl.UNSIGNED_BYTE,
			pixels,
		);
		textures[name] = tex;
	}
	let seed = 66;
	function random() {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return seed / 4294967296;
	}
	function target(width, height) {
		const tex = gl.createTexture(),
			fb = gl.createFramebuffer();
		gl.bindTexture(gl.TEXTURE_2D, tex);
		gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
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
	function noise(name) {
		const volume = name.startsWith("noisevol");
		const size = volume || name.endsWith("lite") ? 32 : 256;
		const bytes = new Uint8Array(4 * size * size * (volume ? size : 1));
		for (let i = 0; i < bytes.length; i++) bytes[i] = random() * 256;
		const tex = gl.createTexture();
		if (volume) {
			gl.bindTexture(gl.TEXTURE_3D, tex);
			gl.texImage3D(
				gl.TEXTURE_3D,
				0,
				gl.RGBA,
				size,
				size,
				size,
				0,
				gl.RGBA,
				gl.UNSIGNED_BYTE,
				bytes,
			);
		} else {
			gl.bindTexture(gl.TEXTURE_2D, tex);
			gl.texImage2D(
				gl.TEXTURE_2D,
				0,
				gl.RGBA,
				size,
				size,
				0,
				gl.RGBA,
				gl.UNSIGNED_BYTE,
				bytes,
			);
		}
		return tex;
	}
	const maps = stages.map((p) => {
		if (!p) return [];
		const names = Object.keys(p).filter((k) => k.startsWith("sampler_"));
		if (names.length > gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS))
			throw Error("Texture unit budget exceeded");
		return names.map((key, i) => {
			const suffix = key.slice(8),
				name = suffix.replace(/^[fp][cw]_/, "");
			if (name.startsWith("noise")) textures[name] ??= noise(name);
			const sampler = gl.createSampler();
			const filter = /^p[cw]_/.test(suffix) ? gl.NEAREST : gl.LINEAR;
			gl.samplerParameteri(sampler, gl.TEXTURE_MIN_FILTER, filter);
			gl.samplerParameteri(sampler, gl.TEXTURE_MAG_FILTER, filter);
			return { key, sampler, name, i, suffix };
		});
	});
	const values = new Float32Array(64);
	let depth = 0;
	for (const { name } of maps.flat()) {
		if (/^blur[123]$/.test(name)) depth = Math.max(depth, Number(name[4]));
	}
	let low = 0,
		high = 1;
	for (let i = 0; i < depth; i++) {
		const width = Math.max(1, w >> (i + 1));
		const height = Math.max(1, h >> (i + 1));
		const { min, max, edge } = preset.blur[i];
		const temp = target(width, Math.max(1, h >> i));
		const level = target(width, height);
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
		for (const { level } of levels) {
			gl.bindFramebuffer(gl.FRAMEBUFFER, level.fb);
			gl.clear(gl.COLOR_BUFFER_BIT);
		}
	}
	function filter(src, dst, dx, dy, scale, bias, edge, count) {
		gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb);
		gl.bindTexture(gl.TEXTURE_2D, src);
		gl.viewport(0, 0, dst.width, dst.height);
		gl.uniform2f(down.stepUV, dx, dy);
		gl.uniform2f(down.range, scale, bias);
		gl.uniform1f(down.edge, edge);
		gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
	}
	// Warp samples the preceding blur. Composite samples the refreshed
	// history, before the new frame's shapes, waves and borders.
	function blur(tex, fb, count) {
		if (!levels.length) return;
		gl.activeTexture(gl.TEXTURE0);
		gl.useProgram(down.p);
		let width = w;
		for (const { temp, level, scale, bias, edge } of levels) {
			filter(tex, temp, 1 / width, 0, scale, bias, 0, count);
			filter(temp.tex, level, 0, 1 / temp.height, 1, 0, edge, count);
			({ tex, width } = level);
		}
		gl.viewport(0, 0, w, h);
		gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
	}
	function draw(index, s, tex, fb, count) {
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
		values.set([w, h, 1 / w, 1 / h, 1, h / w, 1, w / h], 44);
		seed = (s.frame + 1) * 6547;
		for (let k = 52; k < 56; k++) values[k] = random();
		values.set([0.13, 0.27, 0.59, 0.89], 56);
		for (let k = 0; k < 3; k++)
			values[60 + k] = 0.8 + 0.2 * Math.sin(s.time * 0.65 + k * 2);
		if (p["Params[0]"]) gl.uniform4fv(p["Params[0]"], values);
		for (const { key, sampler, name, i, suffix } of maps[index]) {
			const wrap =
				/^[fp]c_/.test(suffix) || (suffix === "main" && !s.wrap)
					? gl.CLAMP_TO_EDGE
					: gl.REPEAT;
			gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_S, wrap);
			gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_T, wrap);
			gl.activeTexture(gl.TEXTURE0 + i);
			gl.bindSampler(i, sampler);
			gl.bindTexture(
				/^noisevol_[lh]q$/.test(name) ? gl.TEXTURE_3D : gl.TEXTURE_2D,
				name === "main" ? tex : textures[name],
			);
			gl.uniform1i(p[key], i);
		}
		gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
		for (const { i } of maps[index]) gl.bindSampler(i, null);
		gl.activeTexture(gl.TEXTURE0);
		return true;
	}
	return { draw, blur, reset };
}
