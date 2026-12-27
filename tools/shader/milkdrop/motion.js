// SPDX-License-Identifier: AGPL-3.0-only
// Motion vectors use a bottom-origin grid and bilinear displacement.
// The warp mesh is stored in top-origin order.
// Mesh vertices contain clip-space XY followed by the source UV before wrapping.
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
	const f = Math.fround;
	const ax = f(Math.min(1, width / height));
	const ay = f(Math.min(1, height / width));
	const t = s.time * s.warpspeed;
	const scale = 1 / Math.max(0.01, s.warpscale);
	const a = (11.68 + 4 * Math.cos(1.413 * t + 10)) * scale;
	const b = (8.77 + 3 * Math.cos(1.113 * t + 7)) * scale;
	const c = (10.54 + 3 * Math.cos(1.233 * t + 3)) * scale;
	const d = (11.49 + 4 * Math.cos(0.933 * t + 5)) * scale;
	// Evaluate from the bottom up, preserving the top-origin mesh layout.
	for (let j = ny; j >= 0; j--) {
		let i = 4 * j * (nx + 1);
		const vy = f(2 * f((ny - j) / ny) - 1),
			py = f(vy * ay);
		for (let k = 0; k <= nx; k++) {
			const vx = f(2 * f(k / nx) - 1),
				px = f(vx * ax);
			const radiusX = f(f(vx * vx) * ax) * ax;
			const radiusY = f(f(f(vy * vy) * ay) * ay);
			const r = f(Math.sqrt(f(radiusX + radiusY)));
			const v = machine.pixel(
				f(0.5 + px / 2),
				f(0.5 - py / 2),
				r,
				f(Math.atan2(py, px)),
			);
			const power = Math.pow(
				f(Math.min(10, Math.max(0.01, v.zoomexp))),
				f(2 * r - 1),
			);
			const zoom = Math.min(100, Math.max(0.01, v.zoom));
			// Keep the reciprocal finite with room for stretch and aspect scaling.
			// Otherwise even the center becomes NaN when zoom underflows.
			const divisor = f(Math.pow(f(zoom), f(power)));
			const z = f(0.5 / Math.max(1e-30, divisor));
			const cx = f(v.cx),
				cy = f(v.cy);
			const amount = v.warp * 0.0035;
			let u = f(f(f(0.5 + px * z) - cx) / stretch(f(v.sx)) + cx);
			let q = f(f(f(0.5 - py * z) - cy) / stretch(f(v.sy)) + cy);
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
			// Keep the rounding boundaries between warp, rotation and translation.
			const sn = f(Math.sin(f(v.rot))),
				cs = f(Math.cos(f(v.rot)));
			const du = f(f(u) - cx),
				dv = f(f(q) - cy);
			const rx = f(cs * du - f(sn * dv));
			const ry = f(sn * du + f(cs * dv));
			const tx = f(f(rx + cx) - f(v.dx));
			const ty = f(f(ry + cy) - f(v.dy));
			mesh[i++] = vx;
			mesh[i++] = -vy;
			mesh[i++] = 0.5 + f(tx - 0.5) * f(1 / ax);
			mesh[i++] = 0.5 + f(ty - 0.5) * f(1 / ay);
		}
	}
}
