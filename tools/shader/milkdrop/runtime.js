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
	const binary = {
		"+": (a, b) => a + b,
		"-": (a, b) => a - b,
		"*": (a, b) => a * b,
		"/": (a, b) => (b === 0 ? 0 : a / b),
		above: (a, b) => Number(a > b),
		pow: Math.pow,
		min: Math.min,
		max: Math.max,
	};
	const unary = {
		neg: (a) => -a,
		sin: Math.sin,
		cos: Math.cos,
		abs: Math.abs,
		exp: Math.exp,
		rand: (n) => Math.floor(random() * n),
	};
	function evaluate(node, env) {
		if (typeof node === "number") return node;
		if (typeof node === "string") return env[node] ?? 0;
		const a = evaluate(node[1], env);
		return node.length === 2
			? unary[node[0]](a)
			: binary[node[0]](a, evaluate(node[2], env));
	}
	function run(program, env) {
		for (const statement of program) {
			const value = evaluate(statement.expression, env);
			if (!Number.isFinite(value))
				throw Error("non-finite value on line " + statement.line);
			env[statement.target] = value;
		}
		return env;
	}
	function frame(inputs) {
		const init = !state;
		state ??= Object.create(null);
		Object.assign(state, preset.settings, inputs);
		if (init) run(preset.programs.init, state);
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
	return {
		frame,
		wave,
		reset() {
			state = undefined;
			seed = 66;
		},
	};
}
