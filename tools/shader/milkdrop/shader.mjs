// SPDX-License-Identifier: AGPL-3.0-only
// Straight-line shader_body profile. Keep original statements in the IR so
// another backend can lower them without reparsing an entire preset.
const aliases = new Map(
	Object.entries({
		float2: "vec2",
		float3: "vec3",
		lerp: "mix",
		GetPixel: "sampleState",
		GetBlur1: "blur1",
		GetBlur2: "blur2",
		GetBlur3: "blur3",
		far: "wideBlur",
		tex2D: "sampleNoise",
		pow: "milkPow",
	}),
);
const builtins = new Set(
	"uv texsize time ret saturate smoothstep exp sin cos step dot normalize length reflect abs min max".split(
		" ",
	),
);
export function shader(rows, stage) {
	const body = rows.slice();
	if (body[0]?.text === "sampler sampler_pw_noise_lq;") body.shift();
	if (
		body.shift()?.text !== "shader_body" ||
		body.shift()?.text !== "{" ||
		body.pop()?.text !== "}"
	)
		throw Error(stage + ": expected shader_body block");
	const names = new Set(builtins);
	if (stage === "warp")
		for (const k of [
			"uv_orig",
			"texsize_noise_lq",
			"rand_frame",
			"aspect",
			"sampler_noise_lq",
			"sampler_pw_noise_lq",
		])
			names.add(k);
	else names.add("rad");
	let output = false;
	const statements = body.map(({ text, line }) => {
		const fail = (msg) => {
			throw Error("line " + line + ": " + msg);
		};
		const m =
			/^(?:(float[23]?)\s+)?([A-Za-z_]\w*)(\.[xyzrgb])?\s*([+*\-\/]?=)\s*([^;]+);$/.exec(
				text,
			);
		if (!m) fail("unsupported shader statement");
		const [, type, id, field = "", op, rhs] = m;
		if (type) {
			if (
				names.has(id) ||
				(aliases.has(id) && id !== "far") ||
				field ||
				op !== "="
			)
				fail("invalid declaration " + id);
		} else if (id !== "ret" && !names.has(id)) fail("unknown target " + id);
		if (id === "ret") output = true;
		const tokens =
			rhs.match(/\.([xyzwrgba]{1,4})\b|\d+(?:\.\d*)?|[a-z_]\w*|\S/gi) ?? [];
		const result = tokens.map((t) => {
			if (
				/^(?:[0-9]+(?:\.\d*)?|[()+*,\/-]|\.[xyzwrgba]{1,4}|q(?:[1-9]|[12]\d|3[0-2]))$/.test(
					t,
				)
			)
				return t;
			if (
				(stage === "comp" && t === "tex2D") ||
				(!names.has(t) && !aliases.has(t))
			)
				fail("unsupported shader symbol " + t);
			return aliases.get(t) ?? t;
		});
		names.add(id);
		return (
			(type ? (aliases.get(type) ?? type) + " " : "") +
			(aliases.get(id) ?? id) +
			field +
			" " +
			op +
			" " +
			result.join(" ") +
			";"
		);
	});
	if (!output) throw Error(stage + ": no output");
	return statements.join("\n");
}
