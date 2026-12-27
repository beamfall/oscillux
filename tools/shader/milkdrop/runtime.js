// SPDX-License-Identifier: AGPL-3.0-only
// Preview interpreter for the offline compiler's scalar programs.
export function milkMachine(preset) {
	let seed = 66;
	function random() {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return seed / 4294967296;
	}
	if (preset.format !== "oscillux-milk/1")
		throw Error("Unsupported MilkDrop program");
	let state;
	let buffer;
	const localBuffers = new Map();
	let owner, remaining;
	function memory(kind) {
		if (kind === "gmegabuf") return (buffer ??= new Float64Array(65536));
		if (!localBuffers.has(owner))
			localBuffers.set(owner, new Float64Array(65536));
		return localBuffers.get(owner);
	}
	function spend() {
		if (--remaining < 0) throw Error("equation work budget exceeded");
	}
	function address(value) {
		const i = Math.trunc(value);
		if (!Number.isFinite(i) || i < 0 || i >= 65536)
			throw Error("gmegabuf index out of range");
		return i;
	}
	const binary = {
		"&": (a, b) => Math.trunc(a) & Math.trunc(b),
		"<": (a, b) => Number(a < b),
		">": (a, b) => Number(a > b),
		"<=": (a, b) => Number(a <= b),
		">=": (a, b) => Number(a >= b),
		"==": (a, b) => Number(Math.abs(a - b) < 1e-5),
		"!=": (a, b) => Number(Math.abs(a - b) >= 1e-5),
		"+": (a, b) => a + b,
		"-": (a, b) => a - b,
		"*": (a, b) => a * b,
		"/": (a, b) => (b === 0 ? 0 : a / b),
		"%": (a, b) =>
			Math.trunc(b) === 0 ? 0 : Math.abs(Math.trunc(a) % Math.trunc(b)),
		below: (a, b) => Number(a < b),
		equal: (a, b) => Number(Math.abs(a - b) < 1e-5),
		atan2: (a, b) => (a === 0 && b === 0 ? 0 : Math.atan2(a, b)),
		bor: (a, b) => Number(Math.abs(a) >= 1e-5 || Math.abs(b) >= 1e-5),
		band: (a, b) => Number(Math.abs(a) >= 1e-5 && Math.abs(b) >= 1e-5),
		sigmoid: (a, b) => 1 / (1 + Math.exp(-a * b)),
		above: (a, b) => Number(a > b),
		pow: (a, b) => {
			const p = Math.pow(a, b);
			return Number.isFinite(p) ? p : 0;
		},
		min: Math.min,
		max: Math.max,
	};
	const unary = {
		gmegabuf: (n) => (buffer ??= new Float64Array(65536))[address(n)],
		int: Math.trunc,
		floor: Math.floor,
		ceil: Math.ceil,
		log10: (a) => Math.log10(Math.max(1e-20, Math.abs(a))),
		acos: (a) => Math.acos(Math.min(1, Math.max(-1, a))),
		sqrt: (a) => Math.sqrt(Math.abs(a)),
		sqr: (a) => a * a,
		bnot: (a) => Number(Math.abs(a) < 1e-5),
		tan: Math.tan,
		asin: (a) => Math.asin(Math.min(1, Math.max(-1, a))),
		sign: Math.sign,
		atan: Math.atan,
		log: (a) => Math.log(Math.max(1e-20, Math.abs(a))),
		neg: (a) => -a,
		sin: Math.sin,
		cos: Math.cos,
		abs: Math.abs,
		exp: Math.exp,
		rand: (n) => Math.floor(random() * n),
	};
	function finite(value, message) {
		if (preset.guardLayers && owner !== preset && Math.abs(value) > 1e30)
			return Math.sign(value) * 1e30;
		if (!Number.isFinite(value))
			throw Error(
				typeof message === "number"
					? "non-finite value on line " + message
					: message,
			);
		return value;
	}
	function evaluate(node, env) {
		if (typeof node === "number") return node;
		if (typeof node === "string") return env[node] ?? state[node] ?? 0;
		const op = node[0];
		if (op === "seq" || op === "exec2") {
			let last = 0;
			for (let j = 1; j < node.length; j++) last = evaluate(node[j], env);
			return last;
		}
		if (op === "set") {
			const v = evaluate(node[2], env);
			return (env[node[1]] = finite(v, "non-finite assignment"));
		}
		if (op === "store") {
			const index = Math.trunc(evaluate(node[2], env));
			const v = evaluate(node[4], env);
			// Legacy initializers sometimes clear negative, nonexistent cells.
			if (index < 0 && v === 0 && !node[3]) return 0;
			const cell = address(index),
				mem = memory(node[1]);
			const next = node[3] ? binary[node[3]](mem[cell], v) : v;
			return (mem[cell] = finite(next, "non-finite buffer value"));
		}
		if (op === "while") {
			let value;
			do {
				spend();
				value = evaluate(node[1], env);
			} while (Math.abs(value) >= 1e-5);
			return value;
		}
		const a = evaluate(node[1], env);
		if (op === "megabuf") return memory(op)[address(a)];
		if (op === "loop") {
			const count = Math.trunc(a);
			if (count > remaining) throw Error("loop budget exceeded");
			let value = 0;
			for (let j = 0; j < count; j++) {
				spend();
				value = evaluate(node[2], env);
			}
			return value;
		}
		if (op === "&&")
			return Number(
				Math.abs(a) >= 1e-5 && Math.abs(evaluate(node[2], env)) >= 1e-5,
			);
		if (op === "||")
			return Number(
				Math.abs(a) >= 1e-5 || Math.abs(evaluate(node[2], env)) >= 1e-5,
			);
		if (node[0] === "if")
			return evaluate(Math.abs(a) >= 1e-5 ? node[2] : node[3], env);
		return node.length === 2
			? unary[node[0]](a)
			: binary[node[0]](a, evaluate(node[2], env));
	}
	function run(program, env) {
		for (const statement of program) {
			if (statement.body) {
				for (let i = 0; i < statement.count; i++) {
					spend();
					run(statement.body, env);
				}
				continue;
			}
			const index =
				statement.index === undefined
					? undefined
					: address(evaluate(statement.index, env));
			const value = finite(evaluate(statement.expression, env), statement.line);
			if (index === undefined) env[statement.target] = value;
			else (buffer ??= new Float64Array(65536))[index] = value;
		}
		return env;
	}
	function frame(inputs) {
		owner = preset;
		remaining = 32768;
		const init = !state;
		state ??= Object.create(null);
		Object.assign(state, preset.settings, inputs);
		if (preset.legacy) {
			state.meshx = 48;
			state.meshy = 36;
			state.fps = inputs.fps ?? 60;
			state.frame = inputs.frame ?? Math.round(inputs.time * state.fps);
			state.mid = inputs.mid ?? inputs.mid_att;
			state.treb = inputs.treb ?? inputs.treb_att;
		}
		if (init) run(preset.programs.init, state);
		remaining = 8192;
		return run(preset.programs.frame, state);
	}
	function wave(w, points, sample) {
		const env = Object.assign(Object.create(null), state, w.params);
		run(w.frame, env);
		let left = 0,
			right = 0;
		const { smoothing, scaling, samples } = w.params;
		for (let i = 0; i < samples; i++) {
			left = smoothing * left + (1 - smoothing) * sample(i, 0) * scaling;
			right = smoothing * right + (1 - smoothing) * sample(i, 1) * scaling;
			env.sample = i / (samples - 1);
			env.value1 = left;
			env.value2 = right;
			run(w.point, env);
			points[i * 2] = 2 * env.x - 1;
			points[i * 2 + 1] = 2 * env.y - 1;
		}
		return env;
	}
	// Pixel-local writes never leak into the next mesh vertex or frame.
	const local = Object.create(null);
	const targets = [...new Set(preset.programs.pixel.map((s) => s.target))];
	function pixel(x, y, rad, ang) {
		for (const name of targets) local[name] = state[name] ?? 0;
		for (const key of [
			"zoom",
			"rot",
			"dx",
			"dy",
			"sx",
			"sy",
			"cx",
			"cy",
			"warp",
			"zoomexp",
		])
			local[key] = state[key];
		local.x = x;
		local.y = y;
		local.rad = rad;
		local.ang = ang;
		const saved = seed;
		seed = pixelSeed;
		run(preset.programs.pixel, local);
		pixelSeed = seed;
		seed = saved;
		return local;
	}
	const instances = new Map();
	let layerSeed = 71,
		pixelSeed = 73;
	function layer(spec, instance) {
		owner = spec;
		let table = instances.get(spec);
		if (!table) {
			table = [];
			instances.set(spec, table);
		}
		const first = !table[instance];
		const env = (table[instance] ??= Object.create(null));
		Object.assign(env, spec.params, { instance });
		// Separate layer randomness from the frame-only DSP trace.
		const saved = seed;
		seed = layerSeed;
		if (first) run(spec.init, env);
		run(spec.frame, env);
		layerSeed = seed;
		seed = saved;
		return env;
	}
	function point(spec, env) {
		owner = spec;
		const saved = seed;
		seed = layerSeed;
		run(spec.point, env);
		layerSeed = seed;
		seed = saved;
	}
	return {
		layer,
		point,
		pixel,
		frame,
		wave,
		reset() {
			instances.clear();
			localBuffers.clear();
			buffer = undefined;
			pixelSeed = 73;
			layerSeed = 71;
			state = undefined;
			seed = 66;
		},
	};
}
