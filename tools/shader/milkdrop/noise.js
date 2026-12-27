// SPDX-License-Identifier: AGPL-3.0-only
// MT19937 with the low-bit rejection sampling used by the Metal build.
function milkRandom(seed) {
	const words = new Uint32Array(624);
	words[0] = seed;
	for (let i = 1; i < words.length; i++) {
		const last = words[i - 1];
		words[i] = Math.imul(1812433253, last ^ (last >>> 30)) + i;
	}
	let index = 0;
	function next() {
		const i = index;
		index = (i + 1) % 624;
		const pair = (words[i] & 0x80000000) | (words[index] & 0x7fffffff);
		let value =
			words[(i + 397) % 624] ^ (pair >>> 1) ^ (pair & 1 ? 0x9908b0df : 0);
		words[i] = value;
		value ^= value >>> 11;
		value ^= (value << 7) & 0x9d2c5680;
		value ^= (value << 15) & 0xefc60000;
		return (value ^ (value >>> 18)) >>> 0;
	}
	function integer(limit) {
		const mask = (1 << (32 - Math.clz32(limit - 1))) - 1;
		let value;
		do value = next() & mask;
		while (value >= limit);
		return value;
	}
	return { next, integer };
}

// Four preset components, then translation, rotation and speed for 20 transforms.
const transformDraws = 20 * 9;
export function milkShaderRandom() {
	const { next, integer } = milkRandom(66);
	const phases = [64841, 53751, 42661, 31571].map((n) => integer(n) * 0.01);
	const vector = () => Array.from({ length: 4 }, () => next() / 4294967296);
	const presetVector = vector();
	for (let i = 0; i < transformDraws; i++) next();
	return { phases: [phases[3], phases[1], phases[2]], presetVector, vector };
}

function smoothNoise(bytes, size, zoom) {
	const f = Math.fround;
	// Toroidal cubic interpolation, quantized after each separable pass.
	for (const horizontal of [true, false]) {
		const stride = horizontal ? 4 : size * 4;
		for (let line = 0; line < size; line += horizontal ? zoom : 1) {
			const start = line * (horizontal ? size * 4 : 4);
			for (let p = 0; p < size; p++) {
				const rem = p % zoom;
				if (!rem) continue;
				const t = rem / zoom;
				const base = p - rem;
				for (let k = 0; k < 4; k++) {
					const at = (offset) =>
						f(
							bytes[
								start + ((base + offset * zoom + size) % size) * stride + k
							] / 255,
						);
					const a = at(-1),
						b = at(0),
						c = at(1),
						d = at(2);
					const cubic = f(f(f(d - c) - a) + b);
					const sq = f(f(a - b) - cubic),
						lin = f(c - a);
					// Round the products in the same order as the Metal host.
					// A one-byte difference here propagates through feedback.
					const t2 = t * t;
					const high = f(f(cubic * t) * t2 + f(sq * t2));
					const value = f(f(high + lin * t) + b);
					bytes[start + p * stride + k] = Math.max(
						0,
						Math.min(255, f(value * 255)),
					);
				}
			}
		}
	}
}

export function milkNoise(requested) {
	const maps = new Map();
	if (!requested.size) return maps;
	// Two empty states are initialized before noise, then the animation
	// generator is reseeded separately when loading the actual preset.
	const { next, integer } = milkRandom(5489);
	for (let i = 0; i < 2 * (4 + transformDraws); i++) next();
	for (const [name, size, zoom] of [
		["noise_lq", 256, 1],
		["noise_lq_lite", 32, 1],
		["noise_mq", 256, 4],
		["noise_hq", 256, 8],
		["noisevol_lq", 256, 1],
		["noisevol_hq", 256, 4],
	]) {
		const range = zoom === 1 ? 256 : 216;
		const pixels = new Uint32Array(size * size);
		const channel = () => integer(range) + range / 2;
		for (let y = 0; y < size; y++) {
			const row = y * size;
			for (let x = 0; x < size; x++) {
				// The original packed BGRA channels overlap at the high bit.
				pixels[row + x] =
					(channel() << 24) | (channel() << 16) | (channel() << 8) | channel();
			}
			for (let x = 0; x < size; x++) {
				const a = row + integer(size),
					b = row + integer(size);
				const tmp = pixels[a];
				pixels[a] = pixels[b];
				pixels[b] = tmp;
			}
		}
		if (!requested.has(name)) continue;
		const bytes = new Uint8Array(4 * pixels.length);
		for (let i = 0; i < pixels.length; i++) {
			const pixel = pixels[i];
			bytes[4 * i] = pixel >>> 16;
			bytes[4 * i + 1] = pixel >>> 8;
			bytes[4 * i + 2] = pixel;
			bytes[4 * i + 3] = pixel >>> 24;
		}
		if (zoom > 1) smoothNoise(bytes, size, zoom);
		maps.set(name, { size, bytes });
		if (maps.size === requested.size) break;
	}
	return maps;
}
