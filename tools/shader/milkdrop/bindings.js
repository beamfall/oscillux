// SPDX-License-Identifier: AGPL-3.0-only
function milkBindings(gl, program, w, h) {
	const { warp, comp } = preset.translated;
	if (!warp && !comp) return null;
	const stages = [warp, comp].map((code) => (code ? program(code) : null));
	const down = program(`uniform vec2 stepUV;
 void main(){
 vec2 d=stepUV;
 color=.4*texture(image,uv)+.15*(texture(image,uv+d)+texture(image,uv-d)
 +texture(image,uv+vec2(d.x,-d.y))+texture(image,uv+vec2(-d.x,d.y)));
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
	for (let i = 1; i <= 3; i++) {
		const width = Math.max(1, w >> i),
			height = Math.max(1, h >> i);
		const tex = gl.createTexture(),
			fb = gl.createFramebuffer();
		gl.bindTexture(gl.TEXTURE_2D, tex);
		gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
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
			throw Error("Blur target unavailable");
		textures["blur" + i] = tex;
		levels.push({ fb, tex, width, height });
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
	function blur(tex, count) {
		gl.activeTexture(gl.TEXTURE0);
		gl.useProgram(down.p);
		let width = w,
			height = h;
		for (const level of levels) {
			gl.bindFramebuffer(gl.FRAMEBUFFER, level.fb);
			gl.bindTexture(gl.TEXTURE_2D, tex);
			gl.viewport(0, 0, level.width, level.height);
			gl.uniform2f(down.stepUV, 1.5 / width, 1.5 / height);
			gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
			({ tex, width, height } = level);
		}
		gl.viewport(0, 0, w, h);
	}
	function draw(index, s, tex, fb, count) {
		const p = stages[index];
		if (!p) return false;
		if (maps[index].some((b) => b.name.startsWith("blur"))) blur(tex, count);
		gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
		gl.useProgram(p.p);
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
	return draw;
}
