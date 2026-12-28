// SPDX-License-Identifier: AGPL-3.0-only
// The Metal port uses a periodic Hann window evaluated with sinf. Four
// coefficients round differently with JS Math.sin followed by Math.fround.
// These are window taps, independent of the audio, preset and frame.
const spectrumWindow = Float32Array.from({ length: 512 }, (_, n) => {
	const f = Math.fround;
	const phase = f(n * f(Math.PI / 256) - f(Math.PI / 2));
	return 0.5 + 0.5 * f(Math.sin(phase));
});
spectrumWindow[82] = 0.23250120878219604;
spectrumWindow[104] = 0.3548576533794403;
spectrumWindow[174] = 0.767498791217804;
spectrumWindow[416] = 0.30865827202796936;

// Round each product before the complex sum. Even a small change in the
// twiddle factor accumulates across a row and can move a dot by a pixel.
function productSum(a, b, c, d) {
	return Math.fround(Math.fround(a * b) + Math.fround(c * d));
}

// Window a stereo block and zero pad to 1024 for 512 positive-frequency bins.
export function milkSpectrum(samples) {
	const f = Math.fround;
	const result = new Float32Array(1024);
	const re = new Float32Array(1024),
		im = new Float32Array(1024);
	for (let channel = 0; channel < 2; channel++) {
		re.fill(0);
		im.fill(0);
		for (let n = 0; n < 512; n++) {
			let rev = 0;
			for (let k = 0; k < 10; k++) rev = 2 * rev + ((n >> k) & 1);
			const current = samples[2 * n + channel];
			const previous = n ? samples[2 * (n - 1) + channel] : current;
			re[rev] = 64 * f(current + previous) * spectrumWindow[n];
		}
		for (let size = 2; size <= 1024; size *= 2) {
			const angle = f((-2 * Math.PI) / size);
			const real = f(Math.cos(angle)),
				imag = f(Math.sin(angle));
			let cs = 1,
				sn = 0;
			for (let k = 0; k < size / 2; k++) {
				for (let a = k; a < 1024; a += size) {
					const b = a + size / 2,
						x = productSum(cs, re[b], -sn, im[b]),
						y = productSum(cs, im[b], sn, re[b]);
					re[b] = re[a] - x;
					im[b] = im[a] - y;
					re[a] += x;
					im[a] += y;
				}
				const next = productSum(cs, real, -sn, imag);
				sn = productSum(cs, imag, sn, real);
				cs = next;
			}
		}
		for (let n = 0; n < 512; n++) {
			const power = f(re[n] * re[n] + f(im[n] * im[n]));
			const weight = f(f(-0.02) * f(Math.log(1 - n / 512)));
			result[2 * n + channel] = f(Math.sqrt(power)) * weight;
		}
	}
	return result;
}

// The reference packs colours before interpolation. Values above one
// contribute their low byte, which is visible in bright custom waves.
export function layerChannel(value) {
	return (Math.fround(Math.fround(Math.max(value, 0)) * 255) & 255) / 255;
}

// Keep positions in clip space until rasterization. Rounding to normalized
// coordinates first can move a fan edge and change its interpolated opacity.
export function shapeVertices(v, w, h, vertex, fixed = false) {
	const n = Math.max(3, Math.min(100, Math.trunc(v.sides)));
	const f = Math.fround;
	const x = f(v.x * 2 - 1),
		y = f(1 - v.y * 2);
	const aspect = f(h / w),
		radius = f(v.rad);
	// Keep the previous texture projection for translated shader pairs.
	const z = Math.max(0.001, f(v.tex_zoom)),
		scale = 0.5 / Math.max(0.001, v.tex_zoom);
	vertex(0, x, y, 0.5, 0.5, v.r, v.g, v.b, v.a);
	for (let i = 0; i <= n; i++) {
		// Reuse the starting angle for the closing vertex.
		const angle = (f((i % n) / n) + 0.125) * Math.PI * 2;
		const a = f(angle + f(v.ang)),
			t = f(angle + f(v.tex_ang));
		vertex(
			i + 1,
			x + f(radius * f(Math.cos(a))) * aspect,
			y + radius * f(Math.sin(a)),
			fixed
				? 0.5 + f((0.5 * f(Math.cos(t))) / z) * aspect
				: 0.5 + (Math.cos(t) * scale * h) / w,
			fixed ? 0.5 + f((0.5 * f(Math.sin(t))) / z) : 0.5 + Math.sin(t) * scale,
			v.r2,
			v.g2,
			v.b2,
			v.a2,
		);
	}
	return n;
}

function makeLayers(gl, machine, program, w, h, stroke, white) {
	const layers = [
		...preset.layers.filter((spec) => spec.kind === "shape"),
		...preset.layers.filter((spec) => spec.kind === "wave"),
	];
	if (!layers.length) return () => {};
	const layer = program(
		`in vec4 tint;
 void main(){color=vec4(tint.rgb*texture(image,sampleUV).rgb,tint.a);}`,
		`#version 300 es
 layout(location=0) in vec4 point;
 layout(location=1) in vec4 rgba;
 out vec2 sampleUV;
 out vec4 tint;
 void main(){gl_Position=vec4(point.xy,0.,1.);sampleUV=point.zw;tint=rgba;gl_PointSize=2.;}`,
	);
	// The reference polygon sampler repeats even when the warp clamps.
	// Keep that override local to the textured draw.
	const repeat = gl.createSampler();
	gl.samplerParameteri(repeat, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
	const meshBuffer = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
	const vao = gl.createVertexArray(),
		buffer = gl.createBuffer();
	const data = new Float32Array(512 * 8);
	gl.bindVertexArray(vao);
	gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
	gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
	for (let i = 0; i < 2; i++) {
		gl.enableVertexAttribArray(i);
		gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, 16 * i);
	}
	gl.bindVertexArray(null);
	gl.bindBuffer(gl.ARRAY_BUFFER, meshBuffer);
	function vertex(i, x, y, u, v, r, g, b, a) {
		const j = i * 8;
		data[j] = x;
		data[j + 1] = y;
		data[j + 2] = u;
		data[j + 3] = v;
		data[j + 4] = layerChannel(r);
		data[j + 5] = layerChannel(g);
		data[j + 6] = layerChannel(b);
		data[j + 7] = layerChannel(a);
	}
	function outline(points, count, additive, thick, dots = 0, clip = false) {
		gl.blendFunc(gl.SRC_ALPHA, additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
		stroke(points, count, null, thick, dots, false, clip);
		gl.bindVertexArray(vao);
		gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
		gl.useProgram(layer.p);
	}
	function polygon(v, feedback) {
		const clip = Boolean(
			v.textured && preset.translated?.warp && preset.translated?.comp,
		);
		const n = shapeVertices(
			v,
			w,
			h,
			vertex,
			!preset.translated?.warp && !preset.translated?.comp,
		);
		gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, (n + 2) * 8);
		gl.blendFunc(gl.SRC_ALPHA, v.additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
		gl.bindTexture(gl.TEXTURE_2D, v.textured ? feedback : white);
		if (clip) gl.bindSampler(0, repeat);
		gl.drawArrays(gl.TRIANGLE_FAN, 0, n + 2);
		if (clip) gl.bindSampler(0, null);
		if (v.border_a > 0) {
			for (let i = 0; i <= n; i++)
				vertex(
					i,
					clip ? data[(i + 1) * 8] : 0.5 + data[(i + 1) * 8] / 2,
					clip ? data[(i + 1) * 8 + 1] : 0.5 - data[(i + 1) * 8 + 1] / 2,
					0,
					0,
					v.border_r,
					v.border_g,
					v.border_b,
					v.border_a,
				);
			outline(data, n + 1, v.additive, v.thickoutline, 0, clip);
		}
	}
	const curve = new Float32Array(1023 * 8);
	const filtered = new Float32Array(1024);
	function wave(spec, v, samples, scale) {
		const count = Math.max(2, Math.min(512, Math.trunc(v.samples)));
		filterWave(samples, filtered, count, v, scale);
		const { r, g, b, a } = v;
		// The rounded reciprocal is reused even for high-frequency equations.
		const step = Math.fround(1 / (count - 1));
		for (let i = 0; i < count; i++) {
			const t = Math.fround(i * step);
			v.r = r;
			v.g = g;
			v.b = b;
			v.a = a;
			v.sample = t;
			v.value1 = filtered[2 * i];
			v.value2 = filtered[2 * i + 1];
			v.x = 0.5 + v.value1;
			v.y = 0.5 + v.value2;
			machine.point(spec, v);
			// Custom wave coordinates are measured in units of the longer axis.
			vertex(
				i,
				Math.fround(v.x * 2 - 1) * Math.fround(Math.max(1, h / w)),
				Math.fround(1 - v.y * 2) * Math.fround(Math.max(1, w / h)),
				0,
				0,
				v.r,
				v.g,
				v.b,
				v.a,
			);
		}
		if (v.busedots)
			outline(
				data,
				count,
				v.badditive,
				false,
				(w >= 1024 ? 2 : 1) + (v.bdrawthick ? 1 : 0),
				true,
			);
		else
			outline(
				curve,
				smoothWave(data, count, curve, 8, true),
				v.badditive,
				v.bdrawthick,
				0,
				true,
			);
	}
	const samples = new Float32Array(1024);
	return (sample, feedback, scale) => {
		const saved = meshBuffer;
		gl.bindVertexArray(vao);
		gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
		gl.activeTexture(gl.TEXTURE0);
		gl.useProgram(layer.p);
		let spectrum;
		for (let i = 0; i < 1024; i++) samples[i] = sample(i >> 1, i & 1);
		for (const spec of layers) {
			if (spec.kind === "shape") {
				for (let i = 0; i < spec.params.num_inst; i++)
					polygon(machine.layer(spec, i), feedback);
			} else {
				const v = machine.layer(spec, 0);
				wave(
					spec,
					v,
					v.bspectrum ? (spectrum ??= milkSpectrum(samples)) : samples,
					scale,
				);
			}
		}
		gl.bindTexture(gl.TEXTURE_2D, feedback);
		gl.bindVertexArray(null);
		gl.bindBuffer(gl.ARRAY_BUFFER, saved);
	};
}

// The Metal reference resamples its stereo input to 480 waveform values.
// Short waves read a centered span. A longer wave holds the final sample.
export function filterWave(input, output, count, wave, scale) {
	const mix = Math.sqrt(0.98 * Math.min(1, Math.max(0, wave.smoothing)));
	const sep = Math.trunc(wave.sep);
	const f = Math.fround;
	const gain = wave.bspectrum
		? f(f(f(0.15) * f(wave.scaling)) * f(scale))
		: wave.scaling * scale * 0.004;
	for (let ch = 0; ch < 2; ch++) {
		const start = Math.max(
			0,
			Math.trunc((480 - count) / 2) + (ch ? 1 : -1) * Math.trunc(sep / 2),
		);
		for (let i = 0; i < count; i++) {
			const pos = wave.bspectrum
				? Math.min(511, Math.max(0, Math.trunc((i * (512 - sep)) / count)))
				: (Math.min(479, start + i) * 512) / 480;
			const k = Math.floor(pos);
			const left = input[2 * k + ch];
			const value =
				left + (pos - k) * (input[2 * Math.min(511, k + 1) + ch] - left);
			const j = 2 * i + ch;
			output[j] = i ? value * (1 - mix) + output[j - 2] * mix : value;
		}
		// Reverse smoothing removes the phase delay from the forward pass.
		for (let j = 2 * (count - 2) + ch; j >= 0; j -= 2)
			output[j] = output[j] * (1 - mix) + output[j + 2] * mix;
	}
	for (let j = 0; j < 2 * count; j++) output[j] *= gain;
}
