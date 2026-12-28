// SPDX-License-Identifier: AGPL-3.0-only
import { equations, joinedRows } from "./equations.mjs";

// Keys are case insensitive in older presets. Map player settings to the
// equation names so each frame starts from the file's initial values.
import { layers } from "./layers.mjs";
import { textureLibrary } from "./textures.mjs";
import { translate } from "./translate.mjs";
const aliases = {
	fgammaadj: "gamma",
	fshader: "shader",
	fdecay: "decay",
	fvideoechozoom: "echo_zoom",
	fvideoechoalpha: "echo_alpha",
	nvideoechoorientation: "echo_orient",
	nwavemode: "wave_mode",
	badditivewaves: "additivewave",
	bwavedots: "wave_dots",
	bwavethick: "wave_thick",
	bmodwavealphabyvolume: "modwavealphabyvolume",
	bmaximizewavecolor: "maximizewavecolor",
	btexwrap: "wrap",
	bdarkencenter: "darken_center",
	bbrighten: "brighten",
	bdarken: "darken",
	bsolarize: "solarize",
	binvert: "invert",
	fwavealpha: "wave_a",
	fwavescale: "wave_scale",
	fwavesmoothing: "wave_smoothing",
	fwaveparam: "wave_mystery",
	fmodwavealphastart: "modwavealphastart",
	fmodwavealphaend: "modwavealphaend",
	fwarpanimspeed: "warpspeed",
	fwarpscale: "warpscale",
	fzoomexponent: "zoomexp",
	nmotionvectorsx: "mv_x",
	nmotionvectorsy: "mv_y",
};
const base = {
	zoom: 1,
	rot: 0,
	cx: 0.5,
	cy: 0.5,
	dx: 0,
	dy: 0,
	sx: 1,
	sy: 1,
	warp: 0,
	wave_x: 0.5,
	wave_y: 0.5,
	wave_r: 1,
	wave_g: 1,
	wave_b: 1,

	mv_a: 0,
	mv_l: 0,
	mv_dx: 0,
	mv_dy: 0,
	mv_r: 1,
	mv_g: 1,
	mv_b: 1,
};
for (const p of ["ob", "ib"])
	for (const k of ["size", "a", "r", "g", "b"]) base[p + "_" + k] = 0;
for (const k of Object.values(aliases)) base[k] = 0;
Object.assign(base, {
	gamma: 1,
	decay: 0.98,
	echo_zoom: 1,
	wave_scale: 1,
	wave_a: 1,
	warpscale: 1,
	warpspeed: 1,
	zoomexp: 1,
	modwavealphaend: 1,
});
const controls = new Set(
	"zoom rot cx cy dx dy sx sy warp zoomexp x y rad ang".split(" "),
);
export function legacyProfile(
	lines,
	sha256,
	textureDirectory,
	zeroVariables,
	{ recover = false, toneMap = false, guardLayers = false } = {},
) {
	const warnings = [];
	if (toneMap) warnings.push("Reinhard tone mapping on final composite");
	if (recover) {
		const last = new Map();
		let skipped = 0;
		const recovered = lines.slice();
		// Keep the final assignment as PresetReader does. Blank superseded
		// rows in the copy to preserve the original diagnostic line numbers.
		lines.forEach((text, i) => {
			const key = text.split("=")[0].trim().toLowerCase();
			if (!text.includes("=") && /^(per_frame_\d+|wavecode_\d+_)$/.test(key)) {
				warnings.push("Skipped incomplete row " + (i + 1));
				recovered[i] = "";
				return;
			}
			if (!/^(?:shapecode_\d+_\w+|shape_\d+_per_frame\d+)$/.test(key)) return;
			if (last.has(key)) {
				recovered[last.get(key)] = "";
				skipped++;
			}
			last.set(key, i);
		});
		lines = recovered;
		if (skipped)
			warnings.push(
				"Kept final definitions for " + skipped + " repeated shape rows",
			);
	}
	const library = textureLibrary(textureDirectory);
	const settings = { ...base };
	const limits = { b1n: 0, b2n: 0, b3n: 0, b1x: 1, b2x: 1, b3x: 1, b1ed: 0 };
	const rows = { init: [], frame: [], pixel: [] };
	const stages = { warp: [], comp: [] };

	const seen = new Set(),
		issues = [];
	for (const [i, l] of lines.entries()) {
		const line = i + 1;
		const text = l.split("//")[0].trim().toLowerCase();
		if (!text) continue;
		if (text === "[preset00]" && !seen.has(text)) {
			seen.add(text);
			continue;
		}
		const at = text.indexOf("="),
			key = text.slice(0, at).trim(),
			value = text.slice(at + 1).trim();
		const problem = (reason) =>
			issues.push("line " + line + ": " + reason + " " + key);
		if (at <= 0 || seen.has(key)) {
			problem("malformed or duplicate");
			continue;
		}
		seen.add(key);
		const shaderRow = /^(warp|comp)_(\d+)$/.exec(key);
		if (shaderRow) {
			stages[shaderRow[1]].push({
				number: +shaderRow[2],
				text: l
					.slice(l.indexOf("=") + 1)
					.trim()
					.replace(/^\x60/, "")
					.split("//")[0],
			});
			continue;
		}
		const m = /^(per_frame_init_|per_frame_|per_pixel_)(\d+)$/.exec(key);
		if (m) {
			const stage =
				m[1] === "per_frame_"
					? "frame"
					: m[1] === "per_pixel_"
						? "pixel"
						: "init";
			if (value) rows[stage].push({ line, value, index: Number(m[2]) });
			continue;
		}
		if (/^(wave|shape)(code)?_\d+_/.test(key)) {
			continue;
		}
		const n = Number(value);
		if (!value || !Number.isFinite(n)) {
			problem("invalid number");
			continue;
		}
		if (Object.hasOwn(limits, key)) {
			limits[key] = n;
			continue;
		}
		if (
			(/^nechowrap_[xy]$/.test(key) && n === 0) ||
			(/^nwrapmode_[xy]$/.test(key) && n === settings.wrap) ||
			key === "frating" ||
			(key === "bmotionvectorson" && n === 0)
		)
			continue;
		if (key === "bredbluestereo" && n === 0) continue;
		if (
			[
				"milkdrop_preset_version",
				"psversion",
				"psversion_warp",
				"psversion_comp",
			].includes(key)
		) {
			if (
				!(
					key === "milkdrop_preset_version"
						? [100, 101, 104, 200, 201]
						: [0, 2, 3, 4]
				).includes(n)
			)
				problem("unsupported version");
			continue;
		}
		const name = Object.hasOwn(aliases, key) ? aliases[key] : key;
		if (!Object.hasOwn(settings, name)) problem("unsupported setting");
		else settings[name] = n;
	}
	if (!seen.has("[preset00]")) issues.push("missing preset header");
	if (toneMap && !stages.comp.length)
		issues.push("tone mapping needs a custom composite");
	const active = layers(lines, issues);
	if (
		stages.warp.concat(stages.comp).some((r) => /\bdouble[1-4]?\b/.test(r.text))
	) {
		if (!recover) issues.push("double precision requires --recover");
		else warnings.push("WebGL float substituted for double");
	}

	if (guardLayers)
		warnings.push("Finite range guard enabled for layer arithmetic");

	if (
		!Number.isInteger(settings.wave_mode) ||
		settings.wave_mode < 0 ||
		settings.wave_mode > 7
	)
		issues.push("unsupported wave mode");
	const programs = {};
	let loopBudget = 32768;
	for (const [stage, group] of Object.entries(rows)) {
		const joined = joinedRows(group.sort((a, b) => a.index - b.index));
		programs[stage] = joined.flatMap(({ value, line }) => {
			try {
				// Keep the compact representation for simple literal loops. Both paths share a runtime budget.
				const loop = /^loop\s*\(\s*(\d+)\s*,(.*);\s*\)\s*;?$/.exec(value);
				if (
					stage !== "pixel" &&
					loop &&
					!/\b(?:loop|megabuf|while)\s*\(/.test(loop[2])
				) {
					const count = Number(loop[1]);
					const body = equations(loop[2], line, false, true);
					loopBudget -= count * body.length;
					if (!body.length || count > 2048 || loopBudget < 0)
						throw Error("line " + line + ": loop budget exceeded");
					return [{ line, count, body }];
				}
				return equations(value, line, stage === "pixel", true);
			} catch (err) {
				issues.push(err.message);
				return [];
			}
		});
	}
	const implicit = new Set();
	const known = new Set([
		...Object.keys(settings),
		"bass",
		"bass_att",
		"mid",
		"mid_att",
		"treb",
		"treb_att",
		"time",
		"frame",
		"fps",
		"aspectx",
		"aspecty",
		"meshx",
		"meshy",
	]);
	for (const stage of ["init", "frame", "pixel"]) {
		const statements = programs[stage].flatMap((s) => s.body ?? [s]);
		if (stage === "pixel") for (const k of controls) known.add(k);
		for (const s of statements) {
			if (
				stage === "pixel" &&
				Object.hasOwn(settings, s.target) &&
				!controls.has(s.target)
			)
				issues.push("line " + s.line + ": unsupported target " + s.target);
			known.add(s.target);
		}
		function track(node) {
			if (!Array.isArray(node)) return;
			if (node[0] === "set") known.add(node[1]);
			node.slice(1).forEach(track);
		}
		for (const s of statements) track(s.expression);
		function visit(node, line) {
			if (Array.isArray(node) && node[0] === "store") {
				visit(node[2], line);
				visit(node[4], line);
				return;
			}
			if (Array.isArray(node)) node.slice(1).forEach((n) => visit(n, line));
			else if (
				typeof node === "string" &&
				!known.has(node) &&
				!/^q([1-9]|[12]\d|3[0-2])$/.test(node)
			) {
				if (zeroVariables) implicit.add(node);
				else issues.push("line " + line + ": unknown input " + node);
			}
		}
		for (const s of statements) {
			// Monitor is the editor's optional debug display, not a required host input.
			if (s.index !== undefined) visit(s.index, s.line);
			if (s.target !== "monitor") visit(s.expression, s.line);
		}
	}
	// Each level stores a normalized subset of the preceding level.
	const blur = [];
	let low = 0,
		high = 1;
	for (let i = 1; i <= 3; i++) {
		const min = Math.max(low, limits["b" + i + "n"]);
		const max = Math.min(high, limits["b" + i + "x"]);
		if (max - min < 0.0001) issues.push("invalid blur range " + i);
		blur.push({ min, max, edge: i === 1 ? limits.b1ed : 0 });
		low = min;
		high = max;
	}
	if (issues.length) throw Error([...new Set(issues)].join("; "));
	return {
		format: "oscillux-milk/1",
		legacy: true,
		warnings,
		guardLayers,
		layers: active,
		zeroVariables: [...implicit],
		textures: library.images,
		blur,
		translated: {
			warp: translate(stages.warp, "warp", library),
			comp: translate(stages.comp, "comp", library, toneMap),
		},
		sha256,
		settings,
		programs,
		waves: [],
	};
}
