// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { equations, pixelGLSL } from "./equations.mjs";
import { shader } from "./shader.mjs";

import { legacyProfile } from "./legacy.mjs";
const defaults = {
	MILKDROP_PRESET_VERSION: 201,
	PSVERSION: 4,
	PSVERSION_WARP: 4,
	PSVERSION_COMP: 4,
	fGammaAdj: 1,
	fDecay: 1,
	fVideoEchoZoom: 1,
	bTexWrap: 1,
	fWaveScale: 1,
	fWaveSmoothing: 0.5,
	fModWaveAlphaStart: 0.75,
	fModWaveAlphaEnd: 0.95,
	fWarpAnimSpeed: 1,
	fWarpScale: 1,
	fZoomExponent: 1,
	sx: 1,
	sy: 1,
	wave_x: 0.5,
	wave_y: 0.5,
	mv_r: 1,
	mv_g: 1,
	mv_b: 1,
	nMotionVectorsX: 12,
	nMotionVectorsY: 9,
	b1x: 1,
	b2x: 1,
	b3x: 1,
};
for (const key of "fVideoEchoAlpha nVideoEchoOrientation nWaveMode bAdditiveWaves bWaveDots bWaveThick bModWaveAlphaByVolume bMaximizeWaveColor bDarkenCenter bRedBlueStereo bBrighten bDarken bSolarize bInvert fWaveAlpha fWaveParam fShader warp wave_r wave_g wave_b ob_size ob_r ob_g ob_b ob_a ib_size ib_r ib_g ib_b ib_a mv_dx mv_dy mv_l mv_a b1n b2n b3n b1ed".split(
	" ",
))
	defaults[key] = 0;

export function compile(
	source,
	textureDirectory,
	zeroVariables = false,
	options = {},
) {
	if (source.length > 262144) throw Error("preset exceeds 256 KiB");
	const lines = source.toString().split(/\r\n?|\n/);
	const sha256 = createHash("sha256").update(source).digest("hex");
	// The original lightweight shader translator remains available for straight-line
	// feedback programs. The mesh renderer owns mixed and multi-layer presets.
	const mixed = lines.some((line) => {
		const limit = /^\s*(b[123][nx]|b1ed)\s*=\s*([^/]+)/i.exec(line);
		if (limit && Number(limit[2]) !== (/x$/i.test(limit[1]) ? 1 : 0))
			return true;
		const match =
			/^\s*(shapecode_\d+_enabled|fwavealpha|mv_a|fshader|fvideoechoalpha|wavecode_\d+_bspectrum)\s*=\s*([^/]+)/i.exec(
				line,
			);
		return match && Number(match[2]) > 0;
	});
	if (
		mixed ||
		options.mesh ||
		options.toneMap ||
		options.guardLayers ||
		options.recover ||
		lines.some((l) =>
			/^\s*per_frame_(?:init_)?\d+\s*=.*\bmv_a\b/i.test(l.split("//")[0]),
		) ||
		lines.some(
			(l) =>
				/^\s*(warp|comp)_\d+\s*=/.test(l) &&
				/\b(?:for|while)\b|\bsampler_(?!(?:pw_)?noise_lq\b)/.test(
					l.split("//")[0],
				),
		) ||
		!lines.some((l) => /^\s*warp_\d+\s*=/i.test(l)) ||
		!lines.some((l) => /^\s*comp_\d+\s*=/i.test(l))
	)
		return legacyProfile(
			lines,
			sha256,
			textureDirectory,
			zeroVariables,
			options,
		);
	const disabled = new Set();
	for (const l of lines) {
		const m =
			/^\s*(wave|shape)code_(\d+)_enabled\s*=\s*0(?:\.0*)?\s*(?:\/\/.*)?$/i.exec(
				l,
			);
		if (m) disabled.add(m[1].toLowerCase() + m[2]);
	}
	const groups = new Map(),
		seen = new Set();
	const settings = { zoom: 1, rot: 0, cx: 0.5, cy: 0.5, dx: 0, dy: 0 };
	const waves = new Map();
	let section = false;
	for (const [i, raw] of lines.entries()) {
		const line = i + 1;
		const text = raw.replace(/\/\/.*$/, "").trim();
		if (!text) continue;
		if (text === "[preset00]" && !section) {
			section = true;
			continue;
		}
		const split = text.indexOf("=");
		const key = text.slice(0, split).trim(),
			value = text.slice(split + 1).trim();
		const fail = () => {
			throw Error("line " + line + ": unsupported or duplicate " + text);
		};
		const block = /^(wave|shape)(?:code)?_(\d+)_/i.exec(key);
		if (
			block &&
			disabled.has(block[1].toLowerCase() + block[2]) &&
			!key.endsWith("_enabled")
		)
			continue;
		if (!value && /^(per_frame_|per_pixel_|wave_\d+_per_)/.test(key)) continue;
		if (split < 1 || !value || seen.has(key)) fail();
		seen.add(key);
		const m =
			/^(per_frame_init_|per_frame_|per_pixel_|warp_|comp_|wave_[0-3]_per_(?:frame|point))([1-9]\d*)$/.exec(
				key,
			);
		if (m) {
			if (!groups.has(m[1])) groups.set(m[1], []);
			groups.get(m[1]).push({
				index: Number(m[2]),
				text: value.replace(/^`/, "").trim(),
				line,
			});
			continue;
		}
		const n = Number(value);
		if (!Number.isFinite(n)) fail();
		if (block && disabled.has(block[1].toLowerCase() + block[2]) && n === 0)
			continue;
		if (/^PSVERSION(_WARP|_COMP)?$/.test(key) && [2, 3, 4].includes(n))
			continue;
		if (key === "MILKDROP_PRESET_VERSION" && [200, 201].includes(n)) continue;
		const wave = /^wavecode_([0-3])_(\w+)$/.exec(key);
		if (wave) {
			const [, id, k] = wave;
			if (!waves.has(id)) waves.set(id, {});
			const rules = {
				enabled: 1,
				samples: 512,
				sep: 0,
				bSpectrum: 0,
				bUseDots: 0,
				bDrawThick: 1,
				bAdditive: 1,
			};
			if (
				Object.hasOwn(rules, k)
					? rules[k] !== n
					: !["r", "g", "b", "a", "scaling", "smoothing"].includes(k)
			)
				fail();
			if (k === "smoothing" && (n < 0 || n > 1)) fail();
			waves.get(id)[k] = n;
		} else if (Object.hasOwn(settings, key)) settings[key] = n;
		else if (
			key !== "fRating" &&
			(!Object.hasOwn(defaults, key) || defaults[key] !== n)
		)
			fail();
	}
	if (!section || !seen.has("MILKDROP_PRESET_VERSION"))
		throw Error("missing preset header");
	function rows(k) {
		const list = groups.get(k) ?? [];
		groups.delete(k);
		return list.sort((a, b) => a.index - b.index);
	}
	const code = (k) =>
		rows(k).flatMap((r) => equations(r.text, r.line, k === "per_pixel_"));
	const programs = {
		init: code("per_frame_init_"),
		frame: code("per_frame_"),
		pixel: code("per_pixel_"),
	};
	const channels = Array.from(waves)
		.sort(([a], [b]) => Number(a) - Number(b))
		.map(([id, params]) => {
			const frame = code("wave_" + id + "_per_frame"),
				point = code("wave_" + id + "_per_point");
			if (
				!params.enabled ||
				!params.samples ||
				!params.bAdditive ||
				!params.bDrawThick ||
				!["x", "y"].every((k) => point.some((s) => s.target === k))
			)
				throw Error("incomplete wave " + id);
			for (const s of frame)
				if (!["r", "g", "b", "a"].includes(s.target))
					throw Error("line " + s.line + ": unsupported wave frame target");
			for (const s of point)
				if (["r", "g", "b", "a"].includes(s.target))
					throw Error("line " + s.line + ": per-point color unsupported");
			return {
				id,
				params: { r: 1, g: 1, b: 1, a: 1, smoothing: 0, scaling: 1, ...params },
				frame,
				point,
			};
		});
	// A missing host input must not masquerade as silence.
	const shared = new Set([
		"time",
		"aspectx",
		"aspecty",
		"bass",
		"bass_att",
		"mid_att",
		"treb_att",
		...Object.keys(settings),
	]);
	function check(program, initial, wave = false) {
		const known = new Set([...initial, ...program.map((s) => s.target)]);
		function visit(node, line) {
			if (wave && Array.isArray(node) && node[0] === "rand")
				throw Error("line " + line + ": random wave equations unsupported");
			if (Array.isArray(node)) node.slice(1).forEach((n) => visit(n, line));
			else if (typeof node === "string" && !known.has(node))
				throw Error("line " + line + ": unknown input " + node);
		}
		for (const s of program) visit(s.expression, s.line);
		return known;
	}
	const frameProgram = [...programs.init, ...programs.frame];
	// These MilkDrop names change host rendering, not private scratch variables.
	const unsupportedControls = new Set([
		...Object.keys(defaults).map((name) => name.toLowerCase()),
		"decay",
		"gamma",
		"zoomexp",
		"echo_zoom",
		"echo_alpha",
		"echo_orient",
		"wave_a",
		"wave_x",
		"wave_y",
		"wave_mode",
		"wrap",
		"invert",
		"brighten",
		"darken",
		"solarize",
		"darken_center",
		"wave_dots",
		"wave_thick",
		"additivewave",
	]);
	for (const { target, line } of frameProgram) {
		if (unsupportedControls.has(target.toLowerCase()))
			throw Error("line " + line + ": unsupported frame control " + target);
	}
	const globals = check(frameProgram, shared);
	for (const w of channels) {
		const local = check(w.frame, [...globals, ...Object.keys(w.params)], true);
		check(w.point, [...local, "sample", "value1", "value2"], true);
	}
	const warp = rows("warp_"),
		comp = rows("comp_");
	if (groups.size) throw Error("unbound program " + groups.keys().next().value);
	const glsl = {
		warp: shader(warp, "warp"),
		comp: shader(comp, "comp"),
		pixel: programs.pixel
			.map((s) => s.target + " = " + pixelGLSL(s.expression) + ";")
			.join("\n"),
	};
	return {
		format: "oscillux-milk/1",
		sha256,
		settings,
		programs,
		waves: channels,
		warp,
		comp,
		glsl,
	};
}

if (
	process.argv[1] &&
	resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
	const args = process.argv.slice(2);
	const flags = new Set(args.filter((a) => a.startsWith("--")));
	const zeroVariables = flags.has("--zero-variables");
	const options = {
		mesh: flags.has("--mesh"),
		recover: flags.has("--recover"),
		toneMap: flags.has("--tone-map"),
		guardLayers: flags.has("--guard-layers"),
	};
	for (const flag of flags)
		if (
			![
				"--mesh",
				"--zero-variables",
				"--recover",
				"--tone-map",
				"--guard-layers",
			].includes(flag)
		)
			throw Error("unknown option " + flag);
	const [file, out, textureDirectory] = args.filter((a) => !a.startsWith("--"));
	if (!file || !out)
		throw Error(
			"usage: node import.mjs INPUT.milk NEW_DIRECTORY [TEXTURE_DIRECTORY] [--mesh] [--zero-variables] [--recover] [--tone-map] [--guard-layers]",
		);
	const preset = compile(
		readFileSync(file),
		textureDirectory,
		zeroVariables,
		options,
	);
	for (const warning of preset.warnings ?? []) console.warn(warning);
	if (preset.zeroVariables?.length)
		console.warn(
			"Zero-initialized variables: " + preset.zeroVariables.join(", "),
		);
	const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
	const title =
		preset.sha256 ===
		"aa3c8138a582129671b6da43e07dc7bcded1a7cc8607b78eef2b84e12331fc4d"
			? "Corallo Vivo · M0Rf30"
			: "MilkDrop preview";
	const html = read("preview.html.in")
		.replace("MilkDrop preview", title)
		.replace(
			"<!-- program -->",
			() =>
				"<script>\nconst preset = " +
				JSON.stringify(preset).replaceAll("<", "\\u003c") +
				";\n" +
				read("runtime.js").replaceAll("export function ", "function ") +
				"\n" +
				read("sample.js") +
				"\n" +
				(preset.legacy
					? [
							"wave.js",
							"motion.js",
							"layer-renderer.js",
							"strokes.js",
							"noise.js",
							"bindings.js",
						]
							.map((name) =>
								read(name)
									.replace(
										/^import \{ [\w, ]+ \} from "\.\/runtime\.js";$/m,
										"",
									)
									.replaceAll("export function ", "function "),
							)
							.join("\n")
					: "") +
				"\n" +
				"\n" +
				(preset.legacy ? read("default-renderer.js") : read("../corallo.js")) +
				"\n</script>",
		);
	mkdirSync(out);
	writeFileSync(
		join(out, "preset.json"),
		JSON.stringify(preset, null, 2) + "\n",
	);
	writeFileSync(join(out, "index.html"), html);
}
