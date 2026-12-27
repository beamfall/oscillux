// SPDX-License-Identifier: AGPL-3.0-only
const arity = {
	if: 3,
	equal: 2,
	below: 2,
	int: 1,
	sqrt: 1,
	sqr: 1,
	bnot: 1,
	tan: 1,
	bor: 2,
	band: 2,
	sigmoid: 2,
	asin: 1,
	atan2: 2,
	sign: 1,
	atan: 1,
	log: 1,
	floor: 1,
	gmegabuf: 1,
	ceil: 1,
	log10: 1,
	acos: 1,
	sin: 1,
	cos: 1,
	abs: 1,
	exp: 1,
	rand: 1,
	pow: 2,
	min: 2,
	max: 2,
	above: 2,
};
const priority = new Map([
	["+", 1],
	["-", 1],
	["*", 2],
	["/", 2],
	["%", 2],
]);

// Prefix trees contain only numbers, names, and the operators below.
export function equations(text, line, pixel = false, legacy = false) {
	const tokens =
		text
			.toLowerCase()
			.match(/[a-z_]\w*|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|<=|>=|==|!=|\S/gi) ??
		[];
	const precedence = legacy
		? new Map([
				...priority,
				...["<", ">", "<=", ">=", "==", "!="].map((op) => [op, 0.5]),
			])
		: priority;
	let i = 0;
	function fail(msg) {
		throw Error("line " + line + ": " + msg);
	}
	function take(t) {
		if (tokens[i++] !== t) fail("expected " + t);
	}
	function name(t) {
		if (!/^[a-z_]\w*$/i.test(t ?? "")) fail("expected name");
		return t;
	}
	function expr(min = 0, depth = 0) {
		if (depth > 32) fail("expression too deep");
		const t = tokens[i++];
		let node;
		if (t === "(") {
			node = expr(0, depth + 1);
			take(")");
		} else if (legacy && t === "+") node = expr(3, depth + 1);
		else if (t === "-") node = ["neg", expr(3, depth + 1)];
		else if (Number.isFinite(Number(t))) node = Number(t);
		else if (tokens[i] === "(") {
			if (
				!Object.hasOwn(arity, t) ||
				(t === "gmegabuf" && pixel) ||
				(pixel &&
					((t === "rand" && !legacy) ||
						(!legacy &&
							!["sin", "cos", "abs", "exp", "pow", "min", "max"].includes(t))))
			)
				fail("unsupported function " + t);
			i++;
			node = [t];
			for (let j = 0; j < arity[t]; j++) {
				if (j) take(",");
				node.push(expr(0, depth + 1));
			}
			take(")");
		} else {
			node = name(t);
			if (
				pixel &&
				!legacy &&
				!/^(x|y|dx|dy|time|q([1-9]|[12]\d|3[0-2]))$/.test(node)
			)
				fail("unsupported pixel input " + node);
		}
		while (precedence.get(tokens[i]) > min) {
			const op = tokens[i++];
			if (pixel && !legacy && op === "%")
				fail("unsupported custom pixel remainder");
			node = [op, node, expr(precedence.get(op), depth + 1)];
		}
		return node;
	}
	if (tokens.length > 512) fail("equation too long");
	const result = [];
	while (i < tokens.length) {
		if (tokens[i] === ";") {
			i++;
			continue;
		}
		if (legacy && !pixel && tokens[i] === "gmegabuf" && tokens[i + 1] === "(") {
			i += 2;
			const index = expr();
			take(")");
			take("=");
			result.push({ target: "gmegabuf", index, line, expression: expr() });
			if (i < tokens.length) take(";");
			continue;
		}
		if (
			legacy &&
			["+", "-", "*", "/"].includes(tokens[i + 1]) &&
			tokens[i + 2] === "="
		) {
			const target = name(tokens[i++]);
			const op = tokens[i++];
			take("=");
			result.push({ target, line, expression: [op, target, expr()] });
			if (i < tokens.length) take(";");
			continue;
		}
		if (legacy && tokens[i + 1] !== "=") {
			const expression = expr();
			result.push({ target: "_discard", line, expression });
			if (i < tokens.length) take(";");
			continue;
		}
		const target = name(tokens[i++]);
		if (pixel && !legacy && !["dx", "dy"].includes(target))
			fail("unsupported pixel target " + target);
		take("=");
		result.push({ target, line, expression: expr() });
		if (i < tokens.length) take(";");
	}
	return result;
}

export function pixelGLSL(node) {
	if (typeof node === "number")
		return Number.isInteger(node) ? node.toFixed(1) : String(node);
	if (typeof node === "string") return node;
	const [op, ...args] = node;
	const a = args.map(pixelGLSL);
	if (op === "neg") return "(-" + a[0] + ")";
	if (priority.has(op)) return "(" + a.join(" " + op + " ") + ")";
	return op + "(" + a.join(",") + ")";
}
