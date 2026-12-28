// SPDX-License-Identifier: AGPL-3.0-only
import { angleOf } from "./runtime.js";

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

// The display mesh is independent of feedback. Duplicate the center
// axes so no triangle interpolates through a quadrant boundary.
export function compositeMesh() {
	const f = Math.fround;
	function axis(i) {
		const t = f((i - (i >= 16 ? 1 : 0)) * f(1 / 30));
		return f(0.5 + 0.5 * f(f(2 * t - 1) ** 3));
	}
	const vertices = new Float32Array(32 * 32 * 4),
		indices = [];
	for (let j = 0; j < 32; j++)
		for (let i = 0; i < 32; i++) {
			const u = axis(i),
				v = axis(j),
				k = j * 32 + i;
			vertices.set([2 * u - 1, 2 * v - 1, u, v], k * 4);
			if (i === 15 || j === 15 || i === 31 || j === 31) continue;
			// Flip the diagonal in opposite quadrants and at the center cell.
			const flip = i < 16 !== j < 16;
			if (flip || (i === 16 && j === 16))
				indices.push(k, k + 1, k + 33, k + 33, k + 32, k);
			else indices.push(k + 32, k, k + 1, k + 1, k + 33, k + 32);
		}
	return { vertices, indices: new Uint16Array(indices) };
}

// The display grid uses unit radius at the corners. Warp radii are
// unnormalized and belong to a separate, evenly spaced mesh.
export function compositePolar(vertices, w, h) {
	const f = Math.fround,
		ax = f(Math.min(1, w / h)),
		ay = f(Math.min(1, h / w));
	const length = (x, y) => f(Math.sqrt(f(x * x + f(y * y))));
	const corner = length(ax, ay);
	const polar = new Float32Array(vertices.length / 2);
	for (let k = 0; k < polar.length / 2; k++) {
		const x = f(vertices[k * 4] * ax),
			y = f(vertices[k * 4 + 1] * ay);
		polar[2 * k] = length(x, y) / corner;
		// Each quadrant owns its center vertex. The upper half of the
		// positive x axis ends at 2π and the lower half starts at zero.
		const upper = k < 16 * 32,
			left = k % 32 < 16;
		let angle = angleOf(y, x);
		if (!x && !y) angle = Math.PI * (left ? 0.75 : 0.25);
		if (upper && !y) angle = 2 * Math.PI - angle;
		else if (angle < 0) angle += 2 * Math.PI;
		polar[2 * k + 1] = angle;
	}
	return polar;
}

function compositeGeometry(gl, w, h) {
	const { vertices, indices } = compositeMesh();
	const buffer = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
	const vao = gl.createVertexArray();
	gl.bindVertexArray(vao);
	gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
	gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
	gl.enableVertexAttribArray(0);
	gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
	gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
	gl.bufferData(
		gl.ARRAY_BUFFER,
		compositePolar(vertices, w, h),
		gl.STATIC_DRAW,
	);
	gl.enableVertexAttribArray(1);
	gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
	gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
	gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
	gl.bindVertexArray(null);
	gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
	return { vao, count: indices.length };
}

const roamRates = new Float32Array([
	0.329, 1.293, 5.07, 20.051, 0.005, 0.0085, 0.0133, 0.0217,
]);
const roamPhases = new Float32Array([1.2, 3.9, 2.5, 5.4, 2.7, 5.3, 4.5, 3.8]);
// Match the host's frame-wide float uniforms before shader arithmetic.
export function updateRoam(values, time) {
	const f = Math.fround;
	for (let i = 0; i < 8; i++) {
		const angle = f(f(time) * roamRates[i] + roamPhases[i]);
		const offset = 76 + i + (i >= 4 ? 4 : 0);
		values[offset] = 0.5 + 0.5 * f(Math.cos(angle));
		values[offset + 4] = 0.5 + 0.5 * f(Math.sin(angle));
	}
}

function milkBindings(gl, program, w, h, feedbackFormat, random, updateHue) {
	const { warp, comp } = preset.translated;
	if (!warp && !comp) return null;
	const stages = [
		warp ? program(warp) : null,
		comp
			? program(
					comp,
					`#version 300 es
 layout(location=0) in vec4 point;
 layout(location=1) in vec2 polar;
 out float meshRadius, meshAngle;
 out vec2 uv, sampleUV;
 uniform highp vec4 Params[25];
 flat out highp vec4 oscBandSin1, oscBandSin2;
 void main(){
   oscBandSin1=sin(Params[1]);
   oscBandSin2=sin(Params[2]);
   meshRadius=polar.x;
   meshAngle=polar.y;
   uv=point.zw;
   sampleUV=uv;
   gl_Position=vec4(point.xy,0.,1.);
 }`,
				)
			: null,
	];
	// Pair adjacent taps using bilinear filtering. The two kernels each
	// sum to 36.6 across both sides of the sample.
	// Pass the single-precision kernel as uniforms as in the Metal port.
	// Folding the weights into the shader changes rounding in later passes.
	// Blur interpolates across one quad. Reusing the warp grid introduces
	// small UV changes that grow through repeated feedback.
	const down = program(
		`uniform vec2 stepUV, origin, range;
 uniform vec3 edge;
 uniform float normalization;
 uniform vec4 weights, distances;
 vec3 pairAt(float distanceUV) {
   vec2 offset=distanceUV*stepUV;
   return texture(image,uv+origin+offset).rgb+texture(image,uv+origin-offset).rgb;
 }
 void main(){
   if(stepUV.x>0.) {
     vec3 c=weights.x*pairAt(distances.x)+weights.y*pairAt(distances.y)
       +weights.z*pairAt(distances.z)+weights.w*pairAt(distances.w);
     color=vec4(c*normalization*range.x+range.y,1.);
   } else {
     vec3 c=weights.x*pairAt(distances.x)+weights.y*pairAt(distances.y);
     float dist=min(min(uv.x,uv.y),1.-max(uv.x,uv.y));
     float mask=edge.x+edge.y*clamp(sqrt(dist)*edge.z,0.,1.);
     color=vec4(c*normalization*mask,1.);
   }
 }`,
		`#version 300 es
 out vec2 uv;
 void main(){
   uv=vec2(gl_VertexID&1,gl_VertexID>>1);
   // Two flips restore orientation. The intermediate row order affects
   // the edge fade and the precision of interpolated coordinates.
   gl_Position=vec4(uv*2.-1.,0.,1.);
   gl_Position.y=-gl_Position.y;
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
	function target(width, height, format = feedbackFormat) {
		const tex = gl.createTexture(),
			fb = gl.createFramebuffer();
		gl.bindTexture(gl.TEXTURE_2D, tex);
		gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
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
			throw Error("Render target unavailable");
		return { fb, tex, width, height };
	}
	const display = comp
		? { ...compositeGeometry(gl, w, h), ...target(w, h, gl.RGBA8) }
		: null;
	gl.bindFramebuffer(gl.FRAMEBUFFER, null);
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
	const values = new Float32Array(25 * 4);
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
		// Keep the read transform uniform even for an identity range. Folding
		// it away changes rounding in expressions consuming the filtered texel.
		values[92 + 2 * i] = Math.fround(max) - Math.fround(min);
		values[93 + 2 * i] = min;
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
		gl.uniform3f(down.edge, 1 - edge, edge, 5);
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
			updateRoam(values, s.time);
			values.set(random.vector(), 52);
			values.set(random.presetVector, 56);
			const shades = updateHue(s.time, 1);
			for (let i = 0; i < 12; i++)
				values[60 + i + Math.floor(i / 3)] = shades[i];
		}
		const p = stages[index];
		if (!p) return false;
		gl.bindFramebuffer(gl.FRAMEBUFFER, index ? display.fb : fb);
		gl.useProgram(p.p);
		if (!index) gl.uniform1i(p.present, 0);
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
		if (index) {
			// Flip after rasterization so both GPUs interpolate in the same row order.
			gl.bindVertexArray(display.vao);
			gl.drawElements(gl.TRIANGLES, display.count, gl.UNSIGNED_SHORT, 0);
			gl.bindVertexArray(null);
			gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fb);
			gl.blitFramebuffer(
				0,
				0,
				w,
				h,
				0,
				h,
				w,
				0,
				gl.COLOR_BUFFER_BIT,
				gl.NEAREST,
			);
			gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
		} else gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
		for (const { i } of maps[index]) gl.bindSampler(i, null);
		gl.activeTexture(gl.TEXTURE0);
		return true;
	}
	return { draw, blur, reset };
}
