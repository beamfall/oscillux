// SPDX-License-Identifier: AGPL-3.0-only
// Preview interpreter for the offline compiler's scalar programs.
// Odd/even least-squares fits to synthetic Darwin sinf/cosf samples on
// [-π/4,π/4]. Reducing large inputs with the host trig functions avoids
// losing the phase when a point equation multiplies by a large power.
// Above 120 radians use a separate odd fit on [-π/2,π/2]. This models
// single-precision rounding, not a guarantee of correctly rounded trig.
export function legacyTrig(input, cosine) {
	const x = Math.fround(input);
	if (Math.abs(x) >= 120) {
		const t = Math.asin(cosine ? Math.cos(x) : Math.sin(x));
		const z = t * t;
		return Math.fround(
			t *
				(1 +
					z *
						(-0.16666647880541524 +
							z *
								(0.00833278398321927 +
									z *
										(-0.00019790289595971843 + z * 0.0000025660746467095015)))),
		);
	}
	const turns = Math.round(x / (Math.PI / 2));
	const t = x - turns * (Math.PI / 2);
	const z = t * t;
	const quarter = (turns + Number(cosine)) & 3;
	const result =
		quarter & 1
			? 1 +
				z *
					(-0.4999999969483204 +
						z *
							(0.04166662040080973 +
								z * (-0.0013886683157536563 + z * 0.000024383723338165417)))
			: t *
				(1 +
					z *
						(-0.1666665460935179 +
							z * (0.008332160755117177 - z * 0.00019515282878945891)));
	return Math.fround(quarter < 2 ? result : -result);
}

export function milkMachine(preset) {
	// Each equation context owns a random register. Init shares it with
	// frame code, and all instances of a shape advance the same register.
	const seeds = new Map();
	let context = preset;
	function random(n) {
		const seed = (Math.imul(seeds.get(context) ?? 0, 1103515245) + 12345) >>> 0;
		seeds.set(context, seed);
		return ((seed & 0x7fffffff) / 0x7fffffff) * Math.max(1, Math.floor(n));
	}
	if (preset.format !== "oscillux-milk/1")
		throw Error("Unsupported MilkDrop program");
	let state;
	const common = Object.create(null);
	const initialQ = Object.create(null);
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
	const customPoint = () =>
		preset.legacy && owner.kind === "wave" && context === owner.point;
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
			// The reference custom point kernel calls powf. Large phase
			// multipliers lose entire cycles when evaluated as doubles.
			const p = customPoint()
				? Math.fround(Math.pow(Math.fround(a), Math.fround(b)))
				: Math.pow(a, b);
			return Number.isFinite(p) ? p : 0;
		},
		min: Math.min,
		max: Math.max,
	};
	// The mesh interpreter uses single-precision trig even though its
	// equation registers are doubles. The trace compiler keeps JS precision.
	const trig = (fn) =>
		preset.legacy ? (x) => Math.fround(fn(Math.fround(x))) : fn;
	// Darwin asinf rounds the positive endpoint to the float just below
	// pi/2. Its cosine can move a noise lookup across a texel boundary.
	const frameAsin = trig((x) => {
		const clamped = Math.min(1, Math.max(-1, x));
		if (preset.legacy && Math.abs(clamped) === 1)
			return clamped * 1.570796251296997;
		return Math.asin(clamped);
	});
	// Single-precision cosine boundary verified by radial.py --operands.
	const sine = trig(Math.sin),
		cosine = trig((x) =>
			preset.legacy && Math.abs(x) === 0.9500749111175537
				? 0.5816221237182617
				: Math.cos(x),
		);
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
		tan: trig(Math.tan),
		// Layers and pixel programs have independent arithmetic contexts.
		asin: (x) =>
			context === preset
				? frameAsin(x)
				: Math.asin(Math.min(1, Math.max(-1, x))),
		sign: Math.sign,
		atan: trig(Math.atan),
		log: (a) => Math.log(Math.max(1e-20, Math.abs(a))),
		neg: (a) => -a,
		sin: (x) => (customPoint() ? legacyTrig(x, false) : sine(x)),
		cos: (x) => (customPoint() ? legacyTrig(x, true) : cosine(x)),
		abs: Math.abs,
		exp: Math.exp,
		rand: random,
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
	// Instances have separate parameters and registers. Only private
	// scratch belongs to the shape and advances across instances.
	function assign(env, key, value) {
		if (
			context.kind === "shape" &&
			!Object.hasOwn(env, key) &&
			!/^[qt]\d+$/.test(key)
		)
			return (Object.getPrototypeOf(env)[key] = value);
		return (env[key] = value);
	}
	function evaluate(node, env) {
		if (typeof node === "number") return node;
		if (typeof node === "string")
			return env[node] ?? (preset.legacy ? 0 : (state[node] ?? 0));
		const op = node[0];
		if (op === "seq" || op === "exec2") {
			let last = 0;
			for (let j = 1; j < node.length; j++) last = evaluate(node[j], env);
			return last;
		}
		if (op === "set") {
			const v = evaluate(node[2], env);
			return assign(env, node[1], finite(v, "non-finite assignment"));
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
		// Let atan consume a vertical slope without storing an infinity.
		if (preset.legacy && op === "atan" && node[1][0] === "/") {
			const y = evaluate(node[1][1], env);
			const x = evaluate(node[1][2], env);
			return x === 0 && y === 0 ? 0 : unary.atan(y / x);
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
			if (index === undefined) assign(env, statement.target, value);
			else (buffer ??= new Float64Array(65536))[index] = value;
		}
		return env;
	}
	function frame(inputs) {
		context = preset;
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
		if (preset.legacy && init) {
			for (let i = 1; i <= 32; i++) initialQ["q" + i] = state["q" + i] ?? 0;
		} else if (preset.legacy) {
			Object.assign(state, initialQ);
		}
		remaining = 8192;
		run(preset.programs.frame, state);
		if (preset.legacy) {
			for (const name of [
				"time",
				"frame",
				"fps",
				"progress",
				"bass",
				"mid",
				"treb",
				"bass_att",
				"mid_att",
				"treb_att",
				"meshx",
				"meshy",
				"pixelsx",
				"pixelsy",
				"aspectx",
				"aspecty",
			])
				common[name] = state[name] ?? 0;
			for (let i = 1; i <= 32; i++) common["q" + i] = state["q" + i] ?? 0;
			Object.assign(local, common);
		}
		return state;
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
	// Custom variables live in the pixel kernel. Only the vertex inputs
	// are reloaded at every invocation.
	let local = Object.create(null);
	function pixel(x, y, rad, ang) {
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
		context = preset.programs.pixel;
		run(preset.programs.pixel, local);
		return local;
	}
	const instances = new Map();
	function layer(spec, instance) {
		owner = spec;
		let table = instances.get(spec);
		const firstLayer = !table;
		if (!table) {
			table = { scratch: Object.create(null), rows: [] };
			instances.set(spec, table);
		}
		const first = !table.rows[instance];
		const env = (table.rows[instance] ??= Object.create(table.scratch));
		Object.assign(env, common, spec.params, { instance });
		context = spec;
		if (first && spec.init.length) {
			if (firstLayer) run(spec.init, env);
			else {
				// Later instances initialize their own registers without
				// rewinding the path accumulated by earlier instances.
				const scratch = Object.create(null);
				const initial = Object.assign(Object.create(scratch), env);
				run(spec.init, initial);
				Object.assign(env, initial);
			}
		}
		run(spec.frame, env);
		return env;
	}
	function point(spec, env) {
		owner = spec;
		context = spec.point;
		run(spec.point, env);
	}
	return {
		layer,
		point,
		pixel,
		frame,
		wave,
		reset() {
			local = Object.create(null);
			instances.clear();
			localBuffers.clear();
			buffer = undefined;
			seeds.clear();
			state = undefined;
			context = preset;
		},
	};
}
