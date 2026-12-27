// SPDX-License-Identifier: AGPL-3.0-only
// Window a stereo block and zero pad to 1024 for 512 positive-frequency bins.
export function milkSpectrum(samples) {
	const result = new Float32Array(1024);
	const re = new Float64Array(1024),
		im = new Float64Array(1024);
	for (let channel = 0; channel < 2; channel++) {
		re.fill(0);
		im.fill(0);
		for (let n = 0; n < 512; n++) {
			let rev = 0;
			for (let k = 0; k < 10; k++) rev = 2 * rev + ((n >> k) & 1);
			// Attenuate alternating samples before the periodic Hann window.
			const current = samples[2 * n + channel];
			const previous = n ? samples[2 * (n - 1) + channel] : current;
			re[rev] =
				64 *
				(current + previous) *
				(0.5 - 0.5 * Math.cos((2 * Math.PI * n) / 512));
		}
		for (let size = 2; size <= 1024; size *= 2) {
			for (let k = 0; k < size / 2; k++) {
				const angle = (-2 * Math.PI * k) / size,
					cs = Math.cos(angle),
					sn = Math.sin(angle);
				for (let a = k; a < 1024; a += size) {
					const b = a + size / 2,
						x = cs * re[b] - sn * im[b],
						y = cs * im[b] + sn * re[b];
					re[b] = re[a] - x;
					im[b] = im[a] - y;
					re[a] += x;
					im[a] += y;
				}
			}
		}
		for (let n = 0; n < 512; n++)
			result[2 * n + channel] =
				Math.hypot(re[n], im[n]) * (-0.02 * Math.log(1 - n / 512));
	}
	return result;
}

// The reference packs colours before interpolation. Values above one
// contribute their low byte, which is visible in bright custom waves.
export function layerChannel(value) {
	return (Math.fround(Math.fround(Math.max(value, 0)) * 255) & 255) / 255;
}

function makeLayers(gl, machine, program, w, h, stroke) {
	const layers = [
		...preset.layers.filter((spec) => spec.kind === "shape"),
		...preset.layers.filter((spec) => spec.kind === "wave"),
	];
	if (!layers.length) return () => {};
	const layer = program(
		`in vec4 tint;
 uniform bool textured;
 void main(){color=tint;if(textured)color.rgb*=texture(image,sampleUV).rgb;}`,
		`#version 300 es
 layout(location=0) in vec4 point;
 layout(location=1) in vec4 rgba;
 out vec2 sampleUV;
 out vec4 tint;
 void main(){gl_Position=vec4((point.xy*2.-1.)*vec2(1.,-1.),0.,1.);sampleUV=point.zw;tint=rgba;gl_PointSize=2.;}`,
	);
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
	function outline(points, count, additive, thick, dots = 0) {
		gl.blendFunc(gl.SRC_ALPHA, additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
		stroke(points, count, null, thick, dots);
		gl.bindVertexArray(vao);
		gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
		gl.useProgram(layer.p);
	}
	function polygon(v) {
		const n = Math.max(3, Math.min(100, Math.trunc(v.sides)));
		vertex(0, v.x, v.y, 0.5, 0.5, v.r, v.g, v.b, v.a);
		for (let i = 0; i <= n; i++) {
			const angle = (i / n + 0.125) * Math.PI * 2;
			const a = angle + v.ang,
				t = angle + v.tex_ang,
				z = 0.5 / Math.max(0.001, v.tex_zoom);
			vertex(
				i + 1,
				v.x + (v.rad * 0.5 * Math.cos(a) * h) / w,
				v.y - v.rad * 0.5 * Math.sin(a),
				0.5 + (Math.cos(t) * z * h) / w,
				0.5 + Math.sin(t) * z,
				v.r2,
				v.g2,
				v.b2,
				v.a2,
			);
		}
		gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, (n + 2) * 8);
		gl.blendFunc(gl.SRC_ALPHA, v.additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
		gl.uniform1i(layer.textured, v.textured ? 1 : 0);
		gl.drawArrays(gl.TRIANGLE_FAN, 0, n + 2);
		if (v.border_a > 0) {
			for (let i = 0; i <= n; i++)
				vertex(
					i,
					data[(i + 1) * 8],
					data[(i + 1) * 8 + 1],
					0,
					0,
					v.border_r,
					v.border_g,
					v.border_b,
					v.border_a,
				);
			outline(data, n + 1, v.additive, v.thickoutline);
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
				0.5 + (v.x - 0.5) * Math.max(1, h / w),
				0.5 + (v.y - 0.5) * Math.max(1, w / h),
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
			);
		else
			outline(
				curve,
				smoothWave(data, count, curve, 8),
				v.badditive,
				v.bdrawthick,
			);
	}
	const samples = new Float32Array(1024);
	return (sample, feedback, scale) => {
		const saved = meshBuffer;
		gl.bindVertexArray(vao);
		gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, feedback);
		gl.useProgram(layer.p);
		let spectrum;
		for (let i = 0; i < 1024; i++) samples[i] = sample(i >> 1, i & 1);
		for (const spec of layers) {
			if (spec.kind === "shape") {
				for (let i = 0; i < spec.params.num_inst; i++)
					polygon(machine.layer(spec, i));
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
		gl.bindVertexArray(null);
		gl.bindBuffer(gl.ARRAY_BUFFER, saved);
	};
}

// The Metal reference resamples its stereo input to 480 waveform values.
// Short waves read a centered span. A longer wave holds the final sample.
export function filterWave(input, output, count, wave, scale) {
	const mix = Math.sqrt(0.98 * Math.min(1, Math.max(0, wave.smoothing)));
	const sep = Math.trunc(wave.sep);
	const gain = wave.scaling * scale * (wave.bspectrum ? 0.15 : 0.004);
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
