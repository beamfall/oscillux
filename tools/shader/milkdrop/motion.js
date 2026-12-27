// SPDX-License-Identifier: AGPL-3.0-only
// Motion vectors use a bottom-origin grid and bilinear displacement.
// The warp mesh is stored in top-origin order.
// Mesh vertices contain screen XY followed by the source UV before wrapping.
export function motionLines(s, mesh, nx, ny, width, _height, lines) {
	const cols = Math.min(64, s.mv_x),
		rows = Math.min(48, s.mv_y);
	if (s.mv_a < 0.0001 || cols < 1 || rows < 1) return 0;
	const stride = 4 * (nx + 1);
	const minLength = 1 / width;
	let used = 0;
	for (let j = 0; j < Math.floor(rows); j++) {
		const y = (j + 0.25) / (rows - 0.75) - s.mv_dy;
		if (y <= 0.0001 || y >= 0.9999) continue;
		const row = Math.floor((1 - y) * ny);
		for (let i = 0; i < Math.floor(cols); i++) {
			const x = (i + 0.25) / (cols - 0.75) + s.mv_dx;
			if (x <= 0.0001 || x >= 0.9999) continue;
			const col = Math.floor(x * nx);
			const u = x * nx - col,
				v = (1 - y) * ny - row;
			const origin = row * stride + col * 4 + 2;
			function sample(k) {
				const i = origin + k,
					j = i + stride;
				return (
					(mesh[i] * (1 - u) + mesh[i + 4] * u) * (1 - v) +
					(mesh[j] * (1 - u) + mesh[j + 4] * u) * v
				);
			}
			let dx = (sample(0) - x) * s.mv_l;
			let dy = (1 - sample(1) - y) * s.mv_l;
			const len = Math.hypot(dx, dy);
			// A stationary vector leaves a small mark even with line smoothing off.
			if (len < 1e-8) {
				dx = minLength;
				dy = minLength;
			} else if (len < minLength) {
				dx *= minLength / len;
				dy *= minLength / len;
			}
			lines[used++] = x;
			lines[used++] = y;
			lines[used++] = x + dx;
			lines[used++] = y + dy;
		}
	}
	return used / 2;
}

function stretch(value) {
	return value < 0 ? Math.min(-0.001, value) : Math.max(0.001, value);
}

// Store top-origin texture coordinates. Only the pixel equations and the
// rotation operate in aspect-correct space. The oscillator uses the full grid.
export function warpMesh(machine, s, mesh, nx, ny, width, height) {
	const ax = Math.min(1, width / height);
	const ay = Math.min(1, height / width);
	const t = s.time * s.warpspeed;
	const scale = 1 / Math.max(0.01, s.warpscale);
	const a = (11.68 + 4 * Math.cos(1.413 * t + 10)) * scale;
	const b = (8.77 + 3 * Math.cos(1.113 * t + 7)) * scale;
	const c = (10.54 + 3 * Math.cos(1.233 * t + 3)) * scale;
	const d = (11.49 + 4 * Math.cos(0.933 * t + 5)) * scale;
	// Evaluate from the bottom up, preserving the top-origin mesh layout.
	for (let j = ny; j >= 0; j--) {
		let i = 4 * j * (nx + 1);
		const y = j / ny,
			vy = 1 - 2 * y,
			py = vy * ay;
		for (let k = 0; k <= nx; k++) {
			const x = k / nx,
				vx = 2 * x - 1,
				px = vx * ax;
			const r = Math.hypot(px, py);
			const v = machine.pixel(
				0.5 + px / 2,
				0.5 - py / 2,
				r,
				Math.atan2(py, px),
			);
			const power = Math.pow(
				Math.min(10, Math.max(0.01, v.zoomexp)),
				2 * r - 1,
			);
			const z = 0.5 / Math.pow(Math.min(100, Math.max(0.01, v.zoom)), power);
			const amount = v.warp * 0.0035;
			let u = (0.5 - v.cx + px * z) / stretch(v.sx);
			let q = (0.5 - v.cy - py * z) / stretch(v.sy);
			if (amount) {
				u +=
					amount *
					(Math.sin(t * 0.333 + vx * a - vy * d) +
						Math.cos(t * 0.753 - vx * b + vy * c));
				q +=
					amount *
					(Math.cos(t * 0.375 - vx * c - vy * b) +
						Math.sin(t * 0.825 + vx * a + vy * d));
			}
			const sn = Math.sin(v.rot),
				cs = Math.cos(v.rot);
			mesh[i++] = x;
			mesh[i++] = y;
			mesh[i++] = 0.5 + (v.cx - v.dx - 0.5 + cs * u - sn * q) / ax;
			mesh[i++] = 0.5 + (v.cy - v.dy - 0.5 + sn * u + cs * q) / ay;
		}
	}
}
