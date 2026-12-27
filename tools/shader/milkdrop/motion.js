// SPDX-License-Identifier: AGPL-3.0-only
// Sample the same two triangles per cell that the feedback pass rasterizes.
// Mesh vertices contain screen XY followed by the source UV before wrapping.
export function motionLines(s, mesh, nx, ny, width, height, lines) {
	const cols = Math.min(64, s.mv_x),
		rows = Math.min(48, s.mv_y);
	if (s.mv_a < 0.0001 || cols < 1 || rows < 1) return 0;
	const stride = 4 * (nx + 1);
	const minLength = 1.25 * Math.hypot(1 / width, 1 / height);
	let used = 0;
	for (let j = 0; j < Math.floor(rows); j++) {
		const y = (j + 0.25) / (rows - 0.75) - s.mv_dy;
		if (y <= 0.0001 || y >= 0.9999) continue;
		const row = Math.floor(y * ny);
		for (let i = 0; i < Math.floor(cols); i++) {
			const x = (i + 0.25) / (cols - 0.75) + s.mv_dx;
			if (x <= 0.0001 || x >= 0.9999) continue;
			const col = Math.floor(x * nx);
			let u = x * nx - col,
				v = y * ny - row;
			let origin = row * stride + col * 4 + 2,
				step = 1;
			if (u + v > 1) {
				origin += stride + 4;
				step = -1;
				u = 1 - u;
				v = 1 - v;
			}
			const across = origin + 4 * step,
				up = origin + stride * step;
			const a = 1 - u - v;
			let dx =
				(mesh[origin] * a + mesh[across] * u + mesh[up] * v - x) * s.mv_l;
			let dy =
				(mesh[origin + 1] * a + mesh[across + 1] * u + mesh[up + 1] * v - y) *
				s.mv_l;
			const len = Math.hypot(dx, dy);
			// A stationary vector leaves a small mark even with line smoothing off.
			if (len < 1e-8) {
				dx = minLength;
				dy = 0;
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
