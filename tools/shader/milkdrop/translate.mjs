// SPDX-License-Identifier: AGPL-3.0-only
// Curated offline imports only. No project files, include directives or
// runtime compilation tools are needed in the resulting WebGL preview.
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { expandLoops } from "./loops.mjs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

function run(tool, args, cwd) {
	const r = spawnSync(tool, args, {
		cwd,
		encoding: "utf8",
		timeout: 5000,
		maxBuffer: 512 * 1024,
	});
	if (r.error) throw r.error;
	if (r.status !== 0) {
		const detail = (r.stdout + "\n" + r.stderr)
			.split("\n")
			.find((l) => /error/i.test(l));
		throw Error(
			tool + ": " + (detail ?? "shader conversion failed").slice(0, 200),
		);
	}
	return r.stdout;
}
const names = [
	"time",
	"fps",
	"frame",
	"progress",
	"bass",
	"mid",
	"treb",
	"vol",
	"bass_att",
	"mid_att",
	"treb_att",
	"vol_att",
];
for (let i = 1; i <= 32; i++) names.push("q" + i);
const constants = names
	.map(
		(name, i) =>
			"#define " + name + " (uData[" + (i >> 2) + "]." + "xyzw"[i % 4] + ")",
	)
	.join("\n");
const common = () =>
	[
		"cbuffer Params { float4 uData[25]; };",
		constants,
		...Array.from(
			"abcdefgh",
			(c, i) => "#define _q" + c + " (uData[" + (3 + i) + "])",
		),
		"#define M_PI_2 6.283185307179586",
		"#define M_PI 3.141592653589793",
		"#define roam_cos (uData[19])",
		"#define roam_sin (uData[20])",
		"#define slow_roam_cos (uData[21])",
		"#define slow_roam_sin (uData[22])",
		"#define M_INV_PI_2 0.15915494309189535",
		"#define texsize (uData[11])",
		"#define aspect (uData[12])",
		"#define rand_frame (uData[13])",
		"#define rand_preset (uData[14])",
		"#define hue_shader lerp(lerp(uData[16].xyz,uData[15].xyz,original.x),lerp(uData[18].xyz,uData[17].xyz,original.x),original.y)",
		"float lum(float3 c){return dot(c,float3(.32,.49,.29));}",
		"float2 GetPixelSize(){return texsize.zw;}",
		"float3 GetPixel(float2 p){return tex2D(sampler_main,p).xyz;}",
		...[1, 2, 3].map(
			(n) =>
				"float3 GetBlur" +
				n +
				"(float2 p){return tex2D(sampler_blur" +
				n +
				",p).xyz" +
				[
					"*uData[23].x+uData[23].y",
					"*uData[23].z+uData[23].w",
					"*uData[24].x+uData[24].y",
				][n - 1] +
				";}",
		),
	].join("\n");

// Resolve literal branches before scanning for required textures.
function activeLines(rows) {
	const stack = [];
	let enabled = true;
	const lines = [];
	for (const { text } of rows) {
		const directive = text.trim();
		const start = /^#if\s+([01])$/.exec(directive);
		if (start) {
			stack.push({ parent: enabled, alternate: false });
			enabled = enabled && start[1] === "1";
		} else if (directive === "#else") {
			const top = stack.at(-1);
			if (!top || top.alternate) throw Error("unexpected #else");
			top.alternate = true;
			enabled = top.parent && !enabled;
		} else if (directive === "#endif") {
			if (!stack.length) throw Error("unexpected #endif");
			enabled = stack.pop().parent;
		} else if (enabled) lines.push(text);
	}
	if (stack.length) throw Error("missing #endif");
	return lines;
}

// SPIR-V lowers HLSL mul(vector, matrix) to a column product. Restore
// the row product for direct 2D assignments so Metal contracts the same
// multiply and add. Never reorder a chain of products or repeat an operand.
function rowProducts(glsl) {
	return glsl.replace(
		/^(\s*highp vec2 \w+ = )(mat2\(vec2\(cos\(([^()]+)\), sin\(\3\)\), vec2\(-sin\(\3\), cos\(\3\)\)\)) \* ([a-zA-Z_]\w*);/gm,
		"$1$4 * transpose($2);",
	);
}

// Work on the compiler's flattened uniforms so local variables and
// writes to q registers cannot be mistaken for frame inputs. Moving
// these constant sines out of the fragment preserves Metal's grouping
// of products before a fused multiply-subtract.
function compositeBands(glsl) {
	const direct = /\bsin\(Params\[([12])\]\.([xyzw])\)/g;
	const result = glsl.replace(direct, "oscBandSin$1.$2");
	if (result === glsl) return glsl;
	if (/\boscBandSin[12]\b/.test(glsl))
		throw Error("composite band varying name conflict");
	return result.replace(
		"void main()",
		"flat in highp vec4 oscBandSin1, oscBandSin2;\nvoid main()",
	);
}

// Rewriting -a + b as b - a reorders the texture differences inside
// each operand. Preserve the signed sum in SPIR-V, then bound the local
// to the full finite float range so a later product cannot absorb its
// scale. The bound leaves ordinary negative and HDR values intact.
function preserveSignedSums(body) {
	// Only rewrite unqualified, single declarations. Leave comma-separated
	// declarators and already qualified expressions to the HLSL compiler.
	return body.replace(
		/(?<=^|[;{}])(\s*)(float[234])\s+([a-zA-Z_]\w*)\s*=\s*((?:\(\s*)*-\s*[a-zA-Z_]\w*\s*\+[^;,{}]+);/g,
		"$1precise $2 $3 = clamp($4,-3.40282346e38,3.40282346e38);",
	);
}

// The pinned Metal compiler defers the first register initializer in a
// grouped declaration. The remaining scalars read zero from unbound uniforms.
// Restrict this to simple globals, never a function argument or a local.
function groupedConstants(source) {
	let depth = 0;
	return source.replace(
		/[{}]|\bstatic\s+const\s+float\s+\w+\s*=\s*q(?:[1-9]|[12]\d|3[0-2])\s*(?:,\s*\w+\s*=\s*[^,;(){}]+)+;/g,
		(text) => {
			if (text === "{") depth++;
			if (text === "}") depth--;
			if (depth || text.length === 1) return text;
			return text.replace(/(,\s*\w+\s*=)[^,;]+/g, "$1 0");
		},
	);
}

// Metal passes scalar length through for this warp idiom. Inspect the
// lowered scalar temporaries so vector differences retain their magnitude.
function scalarDifferences(glsl) {
	const scalars = new Set(
		Array.from(glsl.matchAll(/\bfloat\s+(\w+)\s*=/g), (m) => m[1]),
	);
	const scalar = (term) => scalars.has(term) || /\.[xyzwrgba]$/.test(term);
	return glsl.replace(
		/\blength\(abs\((\w+(?:\[\d+\])?(?:\.\w+)?)\) - abs\((\w+(?:\[\d+\])?(?:\.\w+)?)\)\)/g,
		(match, x, y) =>
			scalar(x) && scalar(y) ? `(abs(${x}) - abs(${y}))` : match,
	);
}

// For a color used as both the exponent and accumulator, Metal subtracts
// the unit offset from the texture power first. Bound the intermediate to
// the full float range to keep the driver from reassociating the sum.
function powerOffset(glsl) {
	return glsl.replace(
		/\((\w+) \+ (pow\(abs\(texture\(sampler_main, uv\)\.xyz\), \1\))\) - vec3\(1\.0\)/g,
		"($1 + clamp($2 - vec3(1.0), vec3(-3.40282346e38), vec3(3.40282346e38)))",
	);
}

export function translate(rows, stage, library, toneMap = false) {
	if (!rows.length) return null;
	const raw = activeLines(rows.sort((a, b) => a.number - b.number))
		.join("\n")
		.replace(/\bdouble([1-4]?)\b/g, "float$1")
		.replace(/^\s*#define\s+sat\s+saturate\s*$/gm, "")
		.replace(/\bsat\s*\(/g, "saturate(")
		.replace(/\btex2d\b/gi, "tex2D")
		.replace(/\btex3d\b/gi, "tex3D")
		// HLSL's unary minus needs an explicit numeric cast on a comparison.
		.replace(/-\s*\((lum\(\w+\)\s*[<>]\s*sin\([^()]*\))\)/g, "-float($1)");
	const code = expandLoops(raw, stage);
	if (/#|\\|\b(?:for|while|do|discard|asm|register|RWTexture\w*)\b/.test(code))
		throw Error(stage + ": unsupported shader directive or control flow");
	const parts = code
		.replace(/\bfloat4\s+texsize_\w+\s*;/g, "")
		.replace(/\bsampler(?:2D|3D)?\s+sampler_\w+\s*;/g, "")
		.split(/\bshader_body\b/);
	if (
		parts.length !== 2 ||
		!parts[1].trim().startsWith("{") ||
		!parts[1].trim().endsWith("}")
	)
		throw Error(stage + ": expected shader_body block");
	const bindings = new Set(["main", "blur1", "blur2", "blur3"]);
	for (const m of parts.join("\n").matchAll(/\b(?:sampler|texsize)_(\w+)/g))
		bindings.add(m[1]);
	const declarations = [];
	const sized = new Set();
	for (const name of bindings) {
		const source = name.replace(/^[fp][cw]_/, "");
		if (
			!/^(main|blur[123]|noise_(lq|mq|hq|lq_lite)|noisevol_[lh]q)$/.test(source)
		) {
			const image = library?.resolve(source);
			if (!image) throw Error(stage + ": missing texture " + name);
			const { width: w, height: h } = image;
			for (const alias of [source, name]) {
				if (sized.has(alias)) continue;
				sized.add(alias);
				declarations.push(
					"static const float4 texsize_" +
						alias +
						"=float4(" +
						[w, h, 1 / w, 1 / h].join(",") +
						");",
				);
			}
		}
		declarations.push("sampler2D sampler_" + name + ";");
	}
	for (const name of [
		"noise_lq",
		"noise_mq",
		"noise_hq",
		"noise_lq_lite",
		"noisevol_lq",
		"noisevol_hq",
	]) {
		const n = name.endsWith("lite") ? 32 : 256;
		declarations.push(
			"static const float4 texsize_" +
				name +
				"=float4(" +
				[n, n, 1 / n, 1 / n].join(",") +
				");",
		);
	}
	const body = parts[1].trim().slice(1, -1);
	const source = [
		...declarations,
		// The Metal reference projects volume textures onto the xy plane.
		"#define tex3D(s,p) tex2D(s,(p).xy)",
		// The reference shader compiler defines power on the magnitude.
		"#define pow(x,y) pow(abs(x),(y))",
		common(),
		// MilkDrop globals are writable scratch values, not HLSL uniforms.
		groupedConstants(parts[0])
			.replace(/;[ \t]+(?=float[1-4]?\s+\w+\s*[,;])/g, ";\n")
			.replace(/^(\s*)(float[1-4]?\s+\w+(?:\s*,\s*\w+)*\s*;)/gm, "$1static $2"),
		"float4 main(float2 original:TEXCOORD0,float2 mapped:TEXCOORD1,float vertexRadius:TEXCOORD2,float vertexAngle:TEXCOORD3):SV_Target {",
		"float2 uv_orig=original;float2 uv=" +
			(stage === "warp" ? "mapped" : "original") +
			";",
		"float rad=vertexRadius;",
		stage === "comp"
			? "float ang=vertexAngle;"
			: "float2 centered=(original-.5)*aspect.xy; float ang=atan2(centered.y,centered.x);",
		// Shader writes to q registers are private to the current fragment.
		...names
			.filter(
				(n) =>
					/^q/.test(n) &&
					new RegExp("\\b" + n + "\\s*[-+*/]?=(?!=)").test(parts[1]),
			)
			.map(
				(n) =>
					"float local_" +
					n +
					"=" +
					n +
					";\n#undef " +
					n +
					"\n#define " +
					n +
					" local_" +
					n +
					"\n",
			),
		"float3 ret=0;",
		stage === "comp" ? preserveSignedSums(body) : body,
		toneMap ? "ret=max(ret,0.0); ret=ret/(1.0+ret);" : "",
		"return float4(ret,1.0); }",
	].join("\n");
	const dir = mkdtempSync(join(tmpdir(), "osc-milk-"));
	try {
		writeFileSync(join(dir, "preset.frag.hlsl"), source);
		run(
			"glslangValidator",
			[
				"-D",
				"-V",
				"--hlsl-dx9-compatible",
				"--auto-map-bindings",
				"--auto-map-locations",
				"-e",
				"main",
				"preset.frag.hlsl",
				"-o",
				"preset.spv",
			],
			dir,
		);
		const glsl = run(
			"spirv-cross",
			[
				"preset.spv",
				"--es",
				"--version",
				"300",
				"--flatten-ubo",
				"--rename-interface-variable",
				"in",
				"0",
				"uv",
				"--rename-interface-variable",
				"in",
				"1",
				"sampleUV",
				"--rename-interface-variable",
				"in",
				"2",
				"meshRadius",
				"--rename-interface-variable",
				"in",
				"3",
				"meshAngle",
			],
			dir,
		);
		const highp = glsl.replace(
			"precision mediump float",
			"precision highp float",
		);
		return stage === "comp"
			? compositeBands(rowProducts(powerOffset(highp)))
			: scalarDifferences(highp);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}
