// SPDX-License-Identifier: AGPL-3.0-only
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compile } from "./import.mjs";
import { milkMachine } from "./runtime.js";
const raw = readFileSync(new URL("./corallo.milk", import.meta.url), "utf8");
const preset = compile(raw);
const input = (time, bass) => ({
	time,
	bass,
	bass_att: bass,
	mid_att: 1,
	treb_att: 1,
	aspectx: 16 / 9,
	aspecty: 1,
});

test("fixture provenance and program substitution", () => {
	assert.equal(
		preset.sha256,
		"aa3c8138a582129671b6da43e07dc7bcded1a7cc8607b78eef2b84e12331fc4d",
	);
	const edited = compile(
		raw
			.replace("q1 = kick", "q1 = 0.77")
			.replace("n*0.06", "n*0.09")
			.replace("c*1.6", "c*1.8")
			.replace("y*5.0", "y*7.0"),
	);
	assert.equal(milkMachine(edited).frame(input(0, 1)).q1, 0.77);
	for (const key of ["warp", "comp", "pixel"])
		assert.notEqual(edited.glsl[key], preset.glsl[key]);
});
test("adaptive trigger, decay, refractory period and reset", () => {
	const machine = milkMachine(JSON.parse(JSON.stringify(preset)));
	function replay() {
		assert.equal(machine.frame(input(0, 1)).trig, 0);
		const hit = { ...machine.frame(input(1 / 60, 4)) };
		assert.equal(hit.trig, 1);
		assert.equal(hit.q1, 1);
		assert.equal(machine.frame(input(2 / 60, 1)).q1, 0.88);
		assert.equal(machine.frame(input(0.1, 5)).trig, 0);
		assert.equal(machine.frame(input(0.4, 8)).trig, 1);
		return hit;
	}
	const first = replay();
	machine.reset();
	assert.deepEqual(replay(), first);
});
test("left and right channels independently perturb their imported rings", () => {
	const machine = milkMachine(preset);
	machine.frame(input(0, 1));
	function points(w, channel) {
		const xy = new Float32Array(1024);
		machine.wave(w, xy, (i, c) => (c === channel && i === 0 ? 0.5 : 0));
		return xy;
	}
	for (const [i, w] of preset.waves.entries()) {
		assert.deepEqual(points(w, -1), points(w, 1 - i));
		assert.notDeepEqual(points(w, -1), points(w, i));
	}
});
test("unsupported inputs fail with source diagnostics", () => {
	for (const [key, change] of [
		["bass-bm", "unknown-bm"],
		["abs(", "mystery("],
		["monitor = kick", "warp = 1"],
		["monitor = kick", "decay = 0.8"],
		["value1*0.40", "value1*rand(2)"],
		["GetBlur1", "GetBlur4"],
		["mv_a=0", "mv_a=1"],
		["wavecode_0_samples=512", "wavecode_0_samples=1024"],
	])
		assert.throws(() => compile(raw.replace(key, change)), /line \d+:/);
	assert.throws(() => compile(raw + "\nwarp_1=bad"), /duplicate/);
});
