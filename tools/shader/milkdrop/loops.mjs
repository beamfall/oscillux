// SPDX-License-Identifier: AGPL-3.0-only
// Expand simple counted loops offline. Generated shader code has no runtime
// loop and no hidden counter. Reject nested loops and ambiguous increments.
export function expandLoops(source, stage) {
	const fail = () => {
		throw Error(stage + ": unsupported shader control flow or loop budget");
	};
	if (!/\b(for|while)\b/.test(source)) return source;
	if (/\/\*|\*\/|\\|#|\b(?:inout|out)\b/.test(source)) fail();
	let budget = 32,
		size = 0;
	const pattern = /\b(for|while)\s*\(([^(){}]*)\)\s*\{([^{}]*)\}/g;
	const result = source.replace(
		pattern,
		(whole, kind, header, body, offset) => {
			if (/\b(for|while|do|continue|break)\b/.test(body)) fail();
			const prefix = source.slice(0, offset);
			function literal(name) {
				if (/^\d+$/.test(name)) return Number(name);
				const declaration = new RegExp(
					"\\b(?:float|int)\\s+" + name + "\\s*=\\s*(\\d+)(?:\\.0*)?\\s*;",
					"g",
				);
				const matches = [...prefix.matchAll(declaration)];
				if (matches.length !== 1) fail();
				const [match] = matches;
				if (
					new RegExp("\\b" + name + "\\b").test(
						prefix.slice(match.index + match[0].length),
					)
				)
					fail();
				return Number(match[1]);
			}
			const counted = kind === "for";
			const parts = counted
				? /^int\s+([A-Za-z_]\w*)\s*=\s*(\d+)\s*;\s*\1\s*(<=?)\s*(\w+)\s*;\s*(?:\1\s*\+\+|\+\+\s*\1)$/.exec(
						header.trim(),
					)
				: /^([A-Za-z_]\w*)\s*(<=?)\s*(\w+)$/.exec(header.trim());
			if (!parts) fail();
			const counter = parts[1],
				limit = parts.at(-1);
			if (counter === limit || !/^(?:\d+|[a-zA-Z_]\w*)$/.test(limit)) fail();
			const start = counted ? Number(parts[2]) : literal(counter);
			const end = literal(limit);
			const count = Math.max(0, end - start + Number(parts.at(-2) === "<="));
			if (
				!Number.isSafeInteger(count) ||
				end > 65535 ||
				start > 65535 ||
				(budget -= count) < 0
			)
				fail();
			if (!counted) {
				const increment = new RegExp("\\b" + counter + "\\s*\\+\\+\\s*;\\s*$");
				if (!increment.test(body)) fail();
				body = body.replace(increment, "");
				if (body.trim() && !body.trimEnd().endsWith(";")) fail();
			}
			for (const name of [counter, limit]) {
				if (/^\d+$/.test(name)) continue;
				if (
					new RegExp(
						"(?:\\+\\+|--)[\\s(]*\\b" +
							name +
							"\\b|\\b" +
							name +
							"[\\s)]*(?:\\.x\\s*)?(?:\\+\\+|--|(?:[-+*/%&|^]|<<|>>)?=(?!=))",
					).test(body)
				)
					fail();
			}
			const step = "{\n" + body + "\n}\n" + counter + "++;\n";
			size += step.length * count;
			if (size > 65536) fail();
			return (
				"{\n" +
				(counted ? "int " + counter + "=" + start + ";\n" : "") +
				step.repeat(count) +
				"}\n"
			);
		},
	);
	if (/\b(for|while)\b/.test(result)) fail();
	return result;
}
