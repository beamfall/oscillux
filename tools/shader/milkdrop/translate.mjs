// SPDX-License-Identifier: AGPL-3.0-only
// Curated offline imports only. No project files, include directives or
// runtime compilation tools are needed in the resulting WebGL preview.
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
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
const common = [
	"cbuffer Params { float4 uData[16]; };",
	constants,
	"#define texsize (uData[11])",
	"#define aspect (uData[12])",
	"#define rand_frame (uData[13])",
	"#define rand_preset (uData[14])",
	"#define hue_shader (uData[15].xyz)",
	"float lum(float3 c){return dot(c,float3(.32,.49,.19));}",
	"float2 GetPixelSize(){return texsize.zw;}",
	"float3 GetPixel(float2 p){return tex2D(sampler_main,p).xyz;}",
	...[1, 2, 3].map(
		(n) =>
			"float3 GetBlur" +
			n +
			"(float2 p){return tex2D(sampler_blur" +
			n +
			",p).xyz;}",
	),
].join("\n");

export function translate(rows, stage) {
	if (!rows.length) return null;
	const code = rows
		.sort((a, b) => a.number - b.number)
		.map((r) => r.text)
		.join("\n")
		.replace(/\btex2d\b/gi, "tex2D")
		.replace(/\btex3d\b/gi, "tex3D");
	if (/#|\\|\b(?:for|while|do|discard|asm|register|RWTexture\w*)\b/.test(code))
		throw Error(stage + ": unsupported shader directive or control flow");
	const parts = code
		.replace(/\bsampler(?:2D|3D)?\s+sampler_\w+\s*;/g, "")
		.split(/\bshader_body\b/);
	if (
		parts.length !== 2 ||
		!parts[1].trim().startsWith("{") ||
		!parts[1].trim().endsWith("}")
	)
		throw Error(stage + ": expected shader_body block");
	const bindings = new Set(["main", "blur1", "blur2", "blur3"]);
	for (const m of code.matchAll(/\bsampler_(\w+)/g)) bindings.add(m[1]);
	const declarations = [];
	for (const name of bindings) {
		const source = name.replace(/^[fp][cw]_/, "");
		if (
			!/^(main|blur[123]|noise_(lq|mq|hq|lq_lite)|noisevol_[lh]q)$/.test(source)
		)
			throw Error(stage + ": missing texture " + name);
		declarations.push(
			(source.startsWith("noisevol") ? "sampler3D" : "sampler2D") +
				" sampler_" +
				name +
				";",
		);
	}
	for (const name of [
		"noise_lq",
		"noise_mq",
		"noise_hq",
		"noise_lq_lite",
		"noisevol_lq",
		"noisevol_hq",
	]) {
		const n = name.startsWith("noisevol")
			? 32
			: name.endsWith("lite")
				? 32
				: 256;
		declarations.push(
			"static const float4 texsize_" +
				name +
				"=float4(" +
				[n, n, 1 / n, 1 / n].join(",") +
				");",
		);
	}
	const source = [
		...declarations,
		common,
		parts[0],
		"float4 main(float2 original:TEXCOORD0,float2 mapped:TEXCOORD1):SV_Target {",
		"float2 uv_orig=original;float2 uv=" +
			(stage === "warp" ? "mapped" : "original") +
			";",
		"float2 centered=(original-.5)*aspect.xy; float rad=length(centered)*2; float ang=atan2(centered.y,centered.x);",
		"float3 ret=0;",
		parts[1].trim().slice(1, -1),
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
			],
			dir,
		);
		return glsl.replace("precision mediump float", "precision highp float");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}
