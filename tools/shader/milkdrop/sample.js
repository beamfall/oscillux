// SPDX-License-Identifier: AGPL-3.0-only
// Silent test fixture. Interpolate independent deterministic noise at 44.1 kHz.
// Each frame consumes 735 stereo pairs. The rings use the last 512 pairs.
function coralloSample(index, channel) {
	const interval = channel ? 173 : 137;
	const k = Math.floor(index / interval);
	const t = (index % interval) / interval;
	const blend = t * t * (3 - 2 * t);
	function knot(n) {
		let x = Math.imul(2 * n + channel + 1, 0x9e3779b1);
		x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
		return (x ^ (x >>> 13)) / 2147483648;
	}
	return Math.fround(0.18 * ((1 - blend) * knot(k) + blend * knot(k + 1)));
}
