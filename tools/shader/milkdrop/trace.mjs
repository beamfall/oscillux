// SPDX-License-Identifier: AGPL-3.0-only
// Write one JSON record per frame for comparison against the same band inputs.
import { readFileSync } from "node:fs";
import { compile } from "./import.mjs";
import { milkMachine } from "./runtime.js";
const machine = milkMachine(compile(readFileSync(process.argv[2])));
const frames = JSON.parse(readFileSync(process.argv[3], "utf8"));
let last = -Infinity;
for (const input of frames) {
	const { time, bass, bass_att, mid_att, treb_att } = input;
	if (
		![time, bass, bass_att, mid_att, treb_att].every(Number.isFinite) ||
		time <= last
	)
		throw Error(
			"Expected increasing time and finite bass, bass_att, mid_att, treb_att",
		);
	last = time;
	console.log(
		JSON.stringify(
			machine.frame({
				time,
				bass,
				bass_att,
				mid_att,
				treb_att,
				aspectx: 16 / 9,
				aspecty: 1,
			}),
		),
	);
}
