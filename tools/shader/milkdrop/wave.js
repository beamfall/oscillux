// SPDX-License-Identifier: AGPL-3.0-only
// Default waveform geometry for the offline mesh preview. A 512-pair input
// block is resampled to the number of points plus each mode's lookahead.
export function prepareWave(pcm, stereo, mode, scale, smoothing, clip = false) {
	const count = mode <= 1 || mode >= 6 ? 240 : 480;
	const samples =
		count + (mode === 0 ? 24 : mode === 4 ? 25 : mode >= 6 ? 0 : 32);
	const f = clip ? Math.fround : (value) => value;
	// Metal scales the samples before applying four independently rounded taps.
	const k = f(Math.min(1, Math.max(0, smoothing)));
	const k0 = f(1 - k),
		k1 = f(k0 * k),
		k2 = f(k1 * k),
		k3 = f(k2 * k);
	scale = f(scale);
	for (let ch = 0; ch < 2; ch++) {
		let a = f(pcm[ch] * scale),
			b = a,
			c = a;
		let position = 0;
		const step = f(512 / samples);
		for (let i = 0; i < samples; i++) {
			const p = clip ? position : (i * 512) / samples,
				j = Math.floor(p);
			const l = pcm[2 * j + ch];
			const r = pcm[2 * Math.min(511, j + 1) + ch],
				t = p - j;
			const sample = clip ? f(f(l * f(1 - t)) + f(r * t)) : l + t * (r - l);
			const v = f(scale * sample);
			position = f(position + step);
			stereo[2 * i + ch] = f(f(f(v * k0) + f(a * k1)) + f(b * k2)) + f(c * k3);
			c = b;
			b = a;
			a = v;
		}
	}
	return count;
}

// Insert one interpolated point between neighbors. The endpoint samples
// repeat so the curve does not need data from the previous frame.
function waveMidpoint(a, b, c, d) {
	const f = Math.fround;
	const rim = f(-0.15),
		center = f(1.15);
	return f(f(f(rim * a + f(center * b)) + center * c) + rim * d) * 0.5;
}
export function smoothWave(points, count, out, stride = 2, clip = false) {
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
					? clip
						? waveMidpoint(before, points[j], points[j + stride], after)
						: 0.575 * (points[j] + points[j + stride]) -
							0.075 * (before + after)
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

export function wavePoints(
	s,
	mode,
	stereo,
	count,
	channel,
	w,
	h,
	points,
	clip = false,
) {
	if (mode >= 6) return lineWave(s, mode, stereo, count, channel, points);
	// Keep stereo displacement in clip space: converting back from [0,1]
	// before computing a join can change its normal.
	if (clip) {
		const f = Math.fround,
			cx = f(2 * f(s.wave_x) - 1),
			cy = f(2 * f(s.wave_y) - 1);
		if (mode === 4) {
			// The scrolling wave predicts its next position from two rounded
			// vertices. Even the reciprocal is rounded before multiplying by i.
			const inv = f(1 / (count - 1));
			const m = f(s.wave_mystery);
			const param = Math.abs(m) > 1 ? m - 2 * Math.floor((m + 1) / 2) : m;
			const weight = f(f(0.45) + 0.5 * f(0.5 * param + 0.5));
			const rest = f(1 - weight);
			for (let i = 0; i < count; i++) {
				const j = i * 2;
				const x = f(f(2 * f(i * inv) - 1) + cx);
				points[j] = x + stereo[j + 51] * f(0.44);
				points[j + 1] = -(stereo[j] * f(0.47) + cy);
				if (i < 2) continue;
				for (let k = j; k < j + 2; k++) {
					const predicted = f(2 * points[k - 2] - points[k - 4]);
					points[k] = points[k] * rest + f(weight * predicted);
				}
			}
			return;
		}
		const ax = f(Math.min(1, h / w)),
			ay = f(Math.min(1, w / h));
		if (mode === 0 || mode === 5) {
			const m = f(s.wave_mystery);
			const param = Math.abs(m) > 1 ? m - 2 * Math.floor((m + 1) / 2) : m;
			const inv = f(1 / (count - 1)),
				phase = f(s.time * f(0.3));
			const cs = f(Math.cos(phase)),
				sn = f(Math.sin(phase));
			function radius(j) {
				return f(f(0.5 + f(0.4) * f(stereo[j] + stereo[j + 1])) + param);
			}
			for (let i = 0; i < count; i++) {
				const j = 2 * i;
				let x, y;
				if (mode === 0) {
					let r = radius(j);
					if (i < 24) {
						const mix = f(0.5 - 0.5 * f(Math.cos(f(f(i / 24) * Math.PI))));
						r = f(radius(j + 2 * count) * f(1 - mix) + f(r * mix));
					}
					const angle = f(f(i * inv) * f(6.28) + f(s.time * f(0.2)));
					x = f(r * f(Math.cos(angle)));
					y = f(r * f(Math.sin(angle)));
				} else {
					const u = f(
						stereo[j + 1] * stereo[j + 64] + f(stereo[j] * stereo[j + 65]),
					);
					const v = f(stereo[j + 1] ** 2 - f(stereo[j + 64] ** 2));
					x = f(u * cs - f(v * sn));
					y = f(u * sn + f(v * cs));
				}
				points[j] = x * ax + cx;
				points[j + 1] = -(y * ay + cy);
			}
			if (mode === 0) points.copyWithin(2 * count - 2, 0, 2);
			return;
		}
		for (let i = 0; i < count * 2; i += 2) {
			points[i] = stereo[i] * ax + cx;
			points[i + 1] = -(stereo[i + 65] * ay + cy);
		}
		return;
	}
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
