// SPDX-License-Identifier: AGPL-3.0-only
// Default waveform geometry for the offline mesh preview. A 512-pair input
// block is resampled to the number of points plus each mode's lookahead.
export function prepareWave(pcm, stereo, mode, scale, smoothing) {
	const count = mode <= 1 || mode >= 6 ? 240 : 480;
	const samples =
		count + (mode === 0 ? 24 : mode === 4 ? 25 : mode >= 6 ? 0 : 32);
	const k = Math.min(1, Math.max(0, smoothing));
	for (let ch = 0; ch < 2; ch++) {
		let a = pcm[ch],
			b = a,
			c = a;
		for (let i = 0; i < samples; i++) {
			const p = (i * 512) / samples,
				j = Math.floor(p);
			const l = pcm[2 * j + ch];
			const v = l + (p - j) * (pcm[2 * Math.min(511, j + 1) + ch] - l);
			stereo[2 * i + ch] = scale * (1 - k) * (v + k * (a + k * (b + k * c)));
			c = b;
			b = a;
			a = v;
		}
	}
	return count;
}

// Insert one interpolated point between neighbors. The endpoint samples
// repeat so the curve does not need data from the previous frame.
export function smoothWave(points, count, out, stride = 2) {
	for (let i = 0; i < count; i++) {
		const base = i * stride;
		for (let ch = 0; ch < stride; ch++) {
			const j = base + ch;
			out[2 * base + ch] = points[j];
			if (i + 1 === count) continue;
			// The interpolated point inherits the preceding vertex's color.
			const before = points[i ? j - stride : j],
				after = points[i + 2 < count ? j + 2 * stride : j + stride];
			out[2 * base + stride + ch] =
				ch < 2
					? 0.575 * (points[j] + points[j + stride]) - 0.075 * (before + after)
					: points[j];
		}
	}
	return count * 2 - 1;
}

// Intersect the line through the offset center with a slightly oversized
// viewport, then displace each sample along the normal.
function lineWave(s, mode, stereo, count, channel, points) {
	const angle = 1.57 * s.wave_mystery;
	const dx = Math.cos(angle),
		dy = Math.sin(angle);
	const nx = Math.cos(angle + 1.57),
		ny = Math.sin(angle + 1.57);
	const x0 = (2 * s.wave_x - 1) * nx,
		y0 = (2 * s.wave_x - 1) * ny;
	let lo = -3,
		hi = 3;
	for (let axis = 0; axis < 2; axis++) {
		const offset = axis ? y0 : x0,
			slope = axis ? dy : dx;
		if (Math.abs(slope) < 1e-8) continue;
		const a = (-1.1 - offset) / slope,
			b = (1.1 - offset) / slope;
		lo = Math.max(lo, Math.min(a, b));
		hi = Math.min(hi, Math.max(a, b));
	}
	const separation = s.wave_y * s.wave_y * (channel ? -1 : 1);
	for (let i = 0; i < count; i++) {
		const t = lo + ((hi - lo) * i) / (count - 1);
		const amp =
			mode === 7
				? stereo[2 * i + channel] * 0.25 + separation
				: (stereo[2 * i] + stereo[2 * i + 1]) * 0.25;
		points[2 * i] = 0.5 + 0.5 * (x0 + t * dx + nx * amp);
		points[2 * i + 1] = 0.5 + 0.5 * (y0 + t * dy + ny * amp);
	}
}

export function wavePoints(s, mode, stereo, count, channel, w, h, points) {
	if (mode >= 6) return lineWave(s, mode, stereo, count, channel, points);
	const m = s.wave_mystery;
	const param = Math.abs(m) > 1 ? m - 2 * Math.floor((m + 1) / 2) : m;
	const ax = Math.min(1, h / w) * 0.5,
		ay = Math.min(1, w / h) * 0.5;
	const cs = Math.cos(s.time * 0.3),
		sn = Math.sin(s.time * 0.3);
	for (let i = 0; i < count; i++) {
		const j = i * 2,
			left = stereo[j],
			right = stereo[j + 1];
		let x, y;
		if (mode === 0 || mode === 1) {
			let radius, angle;
			if (mode === 0) {
				let volume = left + right;
				if (i < 24) {
					const tail = stereo[j + 2 * count] + stereo[j + 2 * count + 1];
					volume +=
						(tail - volume) * (0.5 + 0.5 * Math.cos((i * Math.PI) / 24));
				}
				radius = 0.5 + 0.4 * volume + param;
				angle = (i * 6.28) / (count - 1) + s.time * 0.2;
			} else {
				radius = 0.53 + 0.43 * right + param;
				angle = stereo[j + 64] * 1.57 + s.time * 2.3;
			}
			x = radius * Math.cos(angle);
			y = radius * Math.sin(angle);
		} else if (mode === 4) {
			const weight = 0.7 + 0.25 * param;
			x = s.wave_x + i / (count - 1) - 0.5 + 0.22 * stereo[j + 51];
			y = s.wave_y + 0.235 * left;
			points[j] =
				i < 2
					? x
					: x * (1 - weight) + weight * (2 * points[j - 2] - points[j - 4]);
			points[j + 1] =
				i < 2
					? y
					: y * (1 - weight) + weight * (2 * points[j - 1] - points[j - 3]);
			continue;
		} else if (mode === 5) {
			const u = right * stereo[j + 64] + left * stereo[j + 65];
			const v = right * right - stereo[j + 64] ** 2;
			x = u * cs - v * sn;
			y = u * sn + v * cs;
		} else {
			x = left;
			y = stereo[j + 65];
		}
		points[j] = s.wave_x + x * ax;
		points[j + 1] = s.wave_y + y * ay;
	}
	if (mode === 0) {
		points[2 * count - 2] = points[0];
		points[2 * count - 1] = points[1];
	}
}
