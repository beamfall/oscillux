// SPDX-License-Identifier: AGPL-3.0-only
import { equations, joinedRows } from "./equations.mjs";

const shared = { enabled: 0, r: 1, g: 1, b: 1, a: 1 };
const shapes = {
	...shared,
	sides: 4,
	num_inst: 1,
	additive: 0,
	thickoutline: 0,
	textured: 0,
	x: 0.5,
	y: 0.5,
	rad: 0.1,
	ang: 0,
	tex_ang: 0,
	tex_zoom: 1,
	r2: 1,
	g2: 1,
	b2: 1,
	a2: 1,
	border_r: 1,
	border_g: 1,
	border_b: 1,
	border_a: 0,
};
const waves = {
	...shared,
	samples: 512,
	sep: 0,
	bspectrum: 0,
	busedots: 0,
	bdrawthick: 0,
	badditive: 0,
	scaling: 1,
	smoothing: 0,
};
export function layers(lines, issues) {
	const groups = new Map();
	const textured = new Set();
	for (const line of lines) {
		const match =
			/^\s*shape(?:code)?_(\d+)_(?:textured\s*=\s*([^/]+)|per_frame\d+\s*=.*\btextured\s*=)/i.exec(
				line,
			);
		if (match && Number(match[2]) !== 0) textured.add(match[1]);
	}
	for (const [i, text] of lines.entries()) {
		const m = /^\s*(wave|shape)(code)?_(\d+)_(\w+)\s*=(.*)$/i.exec(text);
		if (!m) continue;
		const kind = m[1].toLowerCase(),
			id = kind + m[3];
		if (!groups.has(id))
			groups.set(id, {
				id,
				kind,
				params: { ...(kind === "shape" ? shapes : waves) },
				init: [],
				frame: [],
				point: [],
				issues: [],
			});
		const layer = groups.get(id),
			key = m[4].toLowerCase(),
			value = m[5].split("//")[0].trim();
		if (m[2]) {
			if (
				kind === "shape" &&
				value &&
				key === "bdrawback" &&
				Number(value) === 0
			)
				continue;
			if (
				kind === "shape" &&
				/^(?:x_wrap_mode|y_wrap_mode|tex_capture|tex_cx|tex_cy)$/.test(key) &&
				!textured.has(m[3])
			)
				continue;
			if (
				!Object.hasOwn(layer.params, key) ||
				!value ||
				!Number.isFinite(Number(value))
			)
				layer.issues.push(
					"line " + (i + 1) + ": unsupported layer parameter " + key,
				);
			else layer.params[key] = Number(value);
		} else if (value) {
			const row = /^(init|per_frame|per_point)_?(\d+)$/.exec(key);
			if (!row || (kind === "shape" && row[1] === "per_point"))
				layer.issues.push("line " + (i + 1) + ": unsupported layer program");
			else
				layer[row[1].replace("per_", "")].push({
					number: +row[2],
					value,
					line: i + 1,
				});
		}
	}
	const active = [];
	for (const layer of groups.values()) {
		const p = layer.params;
		if (!p.enabled) continue;
		if (active.length >= 8) {
			issues.push("too many active layers");
			break;
		}
		if (layer.kind === "shape") {
			if (
				!Number.isInteger(p.num_inst) ||
				p.num_inst < 1 ||
				p.num_inst > 1024 ||
				p.sides < 3 ||
				p.sides > 100
			)
				issues.push("active custom layer outside polygon budget");
		} else if (!Number.isInteger(p.samples) || p.samples < 2 || p.samples > 512)
			issues.push("active custom layer needs 2-512 samples");
		for (const stage of ["init", "frame", "point"]) {
			const joined = joinedRows(
				layer[stage].sort((a, b) => a.number - b.number),
			);
			layer[stage] = joined.flatMap(({ value, line }) => {
				try {
					const program = equations(value, line, false, true, "layer");
					// A frame-only DSP trace never executes layers. Keep shared memory read-only here.
					if (program.some((s) => s.index !== undefined))
						throw Error("line " + line + ": unsupported layer buffer write");
					return program;
				} catch (e) {
					issues.push(e.message);
					return [];
				}
			});
		}
		issues.push(...layer.issues);
		delete layer.issues;
		active.push(layer);
	}
	return active;
}
