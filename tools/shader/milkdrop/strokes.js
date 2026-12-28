// SPDX-License-Identifier: AGPL-3.0-only
// Expand normalized or clip-space lines like the Metal draw buffer. Each cross
// section has two opaque vertices and two transparent outside edges.
export function strokeMesh(
	input,
	count,
	ink,
	segments,
	thick,
	w,
	h,
	out,
	clip = false,
) {
	// Normalized layer vertices keep their original precision. Only strokes
	// supplied directly in clip space use the reference float boundaries.
	const f = clip ? Math.fround : (value) => value;
	const sx = f(1 / w),
		sy = f(1 / h);
	// Multiplying by a rounded reciprocal changes near-reversals on
	// normalized curves. Preserve division there, including at the joins.
	function lengthFactor(x, y) {
		if (!clip) return Math.hypot(x, y) || 1;
		const length = f(Math.sqrt(f(x * x + f(y * y))));
		return length ? f(1 / length) : 0;
	}
	const stride = ink ? 2 : 8;
	const inner = thick ? 3.5 : 0.5;
	let px = 0,
		py = 0;
	for (let i = 0; i < count; i++) {
		const j = i * stride;
		const first = segments ? i % 2 === 0 : i === 0;
		const last = segments ? i % 2 === 1 : i === count - 1;
		let nx = px,
			ny = py;
		if (!last) {
			const dx = f(input[j + stride] - input[j]);
			const dy = f(input[j + stride + 1] - input[j + 1]);
			const factor = lengthFactor(dx, dy);
			nx = clip ? f(dy * factor) : dy / factor;
			ny = clip ? f(-dx * factor) : -dx / factor;
		}
		if (first) {
			px = nx;
			py = ny;
		}
		let mx = nx,
			my = ny,
			scale = 1;
		if (!segments) {
			const x = clip ? f((px + nx) / 2) : px + nx,
				y = clip ? f((py + ny) / 2) : py + ny;
			const factor = lengthFactor(x, y);
			mx = clip ? f(x * factor) : x / factor;
			my = clip ? f(y * factor) : y / factor;
			const dot = f(nx * mx + f(ny * my));
			scale = dot ? Math.max(-4, Math.min(4, f(1 / dot))) : 0;
		}
		px = nx;
		py = ny;
		for (let k = 0; k < 4; k++) {
			const offset =
				(k < 2 ? -1 : 1) * (k === 0 || k === 3 ? inner + 1 : inner) * scale;
			const base = (i * 4 + k) * 6;
			out[base] =
				input[j] + (clip ? f(f(mx * sx) * f(offset)) : (offset * mx) / (2 * w));
			out[base + 1] =
				input[j + 1] +
				(clip ? f(f(my * sy) * f(offset)) : (offset * my) / (2 * h));
			for (let c = 0; c < 4; c++)
				out[base + 2 + c] = ink ? ink[c] : input[j + 4 + c];
			if (k === 0 || k === 3) out[base + 5] = 0;
		}
	}
}

function makeStrokes(gl, program, w, h, white) {
	const shader = program(
		`in vec4 tint;void main(){color=vec4(tint.rgb*texture(image,vec2(0.)).rgb,tint.a);}`,
		`#version 300 es
 layout(location=0) in vec2 xy;
 layout(location=1) in vec4 rgba;
 out vec4 tint;
 uniform float direction, pointSize;
 void main(){gl_Position=vec4(direction==0.?xy:(xy*2.-1.)*vec2(1.,direction),0.,1.);gl_PointSize=pointSize;tint=clamp(rgba,0.,1.);}`,
	);
	const capacity = 64 * 48 * 2;
	const vertices = new Float32Array(capacity * 4 * 6);
	const vao = gl.createVertexArray(),
		buffer = gl.createBuffer();
	const mesh = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
	gl.bindVertexArray(vao);
	gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
	gl.bufferData(gl.ARRAY_BUFFER, vertices.byteLength, gl.DYNAMIC_DRAW);
	gl.enableVertexAttribArray(0);
	gl.enableVertexAttribArray(1);
	gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0);
	gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 24, 8);
	// Waves have at most 1023 points after smoothing. Motion vectors
	// reuse the same vertices with an index list that skips each join.
	const stripCount = 1023;
	const indices = new Uint16Array(18 * (stripCount - 1 + capacity / 2));
	let offset = 0;
	function segment(i) {
		for (let j = 4 * i; j < 4 * i + 3; j++) {
			indices.set([j, j + 1, j + 4, j + 1, j + 4, j + 5], offset);
			offset += 6;
		}
	}
	for (let i = 0; i < stripCount - 1; i++) segment(i);
	const listOffset = offset * 2;
	for (let i = 0; i < capacity; i += 2) segment(i);
	gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
	gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
	gl.bindVertexArray(null);
	gl.bindBuffer(gl.ARRAY_BUFFER, mesh);

	return (input, count, ink, thick, dots, segments = false, clip = false) => {
		if (count > (segments ? capacity : stripCount) || (segments && count % 2))
			throw Error("Stroke capacity exceeded");
		gl.bindVertexArray(vao);
		gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
		gl.useProgram(shader.p);
		gl.bindTexture(gl.TEXTURE_2D, white);
		gl.uniform1f(shader.direction, clip ? 0 : segments ? 1 : -1);
		gl.uniform1f(shader.pointSize, dots || 1);
		if (dots) {
			for (let i = 0; i < count; i++) {
				const j = i * (ink ? 2 : 8);
				vertices[6 * i] = input[j];
				vertices[6 * i + 1] = input[j + 1];
				for (let k = 0; k < 4; k++)
					vertices[6 * i + 2 + k] = ink ? ink[k] : input[j + 4 + k];
			}
			gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices, 0, count * 6);
			gl.drawArrays(gl.POINTS, 0, count);
		} else {
			strokeMesh(input, count, ink, segments, thick, w, h, vertices, clip);
			gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices, 0, count * 24);
			gl.drawElements(
				gl.TRIANGLES,
				(segments ? count / 2 : count - 1) * 18,
				gl.UNSIGNED_SHORT,
				segments ? listOffset : 0,
			);
		}
		gl.bindVertexArray(null);
		gl.bindBuffer(gl.ARRAY_BUFFER, mesh);
	};
}
