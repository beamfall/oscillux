// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";
import {
	compositeMesh,
	compositePolar,
	externalPixels,
	updateRoam,
} from "./bindings.js";
import { strokeMesh } from "./strokes.js";
import { translate } from "./translate.mjs";
import { milkNoise, milkShaderRandom } from "./noise.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { compile } from "./import.mjs";
import { expandLoops } from "./loops.mjs";
import {
	motionLines,
	zoomPower,
	radialPower,
	warpMesh,
	warpRadii,
} from "./motion.js";
import {
	filterWave,
	milkSpectrum,
	layerChannel,
	shapeVertices,
} from "./layer-renderer.js";
import { angleOf, milkMachine } from "./runtime.js";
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
		["mv_a=0", "mv_a=invalid"],
		["wavecode_0_samples=512", "wavecode_0_samples=1024"],
	])
		assert.throws(() => compile(raw.replace(key, change)), /line \d+:/);
	assert.throws(() => compile(raw + "\nwarp_1=bad"), /duplicate/);
});

const basic = `[preset00]
nWaveMode=2
fDecay=0.96
fGammaAdj=2
wavecode_0_enabled=0
wavecode_0_samples=256
per_frame_1=q1=if(above(bass,1),int(3.7),
per_frame_2=rand(10)); q2=equal(frame%16,0);
per_frame_3=
per_pixel_1=zoom=zoom+rad;rot=rot+atan2(y,x);
`;
test("default profile handles continuations, lazy branches and isolated pixels", () => {
	const result = compile(basic);
	assert.equal(result.legacy, true);
	assert.equal(result.settings.wave_a, 1);
	assert.equal(compile(basic + "fWaveAlpha=0").settings.wave_a, 0);
	assert.throws(
		() => compile(raw.replace("y*5.0", "y%5.0")),
		/pixel remainder/,
	);
	const m = milkMachine(result);
	const state = m.frame(input(0, 2));
	assert.equal(state.q1, 3);
	assert.equal(state.q2, 1);
	assert.equal(m.pixel(1, 0, 1, 0).zoom, 2);
	assert.equal(m.pixel(0, 0, 0, 0).zoom, 1);
	assert.equal(state.zoom, 1);
	const next = m.frame(input(1 / 60, 0));
	assert.equal(next.q2, 0);
	assert.equal(next.q1, milkMachine(result).frame(input(0, 0)).q1);
});
test("older shader versions retain custom program checks", () => {
	for (const version of [2, 3]) {
		const edited = raw.replace(
			/PSVERSION(_WARP|_COMP)?=4/g,
			(s) => s.slice(0, -1) + version,
		);
		assert.deepEqual(compile(edited).glsl, preset.glsl);
		assert.throws(
			() => compile(edited.replace("GetBlur1", "UnknownBlur")),
			/unsupported shader symbol/,
		);
	}
});
test("active content is never silently downgraded to a basic visual", () => {
	assert.throws(
		() =>
			compile(
				basic
					.replace("enabled=0", "enabled=1")
					.replace("samples=256", "samples=999"),
			),
		/active custom layer/,
	);
	assert.throws(
		() => compile(basic + "per_pixel_2=mv_a=1;"),
		/unsupported target mv_a/,
	);
	assert.throws(() => compile(basic + "warp_1=bad"), /line|shader_body/);
	assert.throws(
		() => compile(basic + "per_pixel_2=zoom=unknown;"),
		/unknown input/,
	);
});

test("custom polygon instances and sampled wave equations keep separate state", () => {
	const p = compile(`[preset00]
shapecode_0_enabled=1
shapecode_0_num_inst=2
shape_0_init1=t1=instance;
shape_0_per_frame1=t1=t1+1;x=t1/10;
wavecode_0_enabled=1
wavecode_0_samples=32
wavecode_0_bSpectrum=1
wave_0_per_point1=x=sample;y=value2;r=value1;`);
	const m = milkMachine(p);
	const [shape, wave] = p.layers;
	m.frame(input(0, 1));
	assert.equal(m.layer(shape, 0).x, 0.1);
	assert.equal(m.layer(shape, 1).x, 0.2);
	assert.equal(m.layer(shape, 0).x, 0.2);
	const v = m.layer(wave, 0);
	Object.assign(v, { sample: 0.3, value1: 0.7, value2: 0.2 });
	m.point(wave, v);
	assert.deepEqual([v.x, v.y, v.r], [0.3, 0.2, 0.7]);
	m.reset();
	m.frame(input(0, 1));
	assert.equal(m.layer(shape, 0).x, 0.1);
});
test("external textures and unsupported control flow fail before compilation", () => {
	const src =
		"[preset00]\\nfWaveAlpha=1\\nwarp_1=shader_body { ret=tex2D(sampler_missing,uv).xyz; }".replaceAll(
			"\\n",
			"\n",
		);
	assert.throws(() => compile(src), /missing texture/);
	assert.throws(
		() => compile(src.replace("ret=", "while(true)ret=")),
		/control flow/,
	);
});

test("external sampler embeds real pixels and honors size and filtering prefix", () => {
	const dir = mkdtempSync(join(tmpdir(), "osc-texture-"));
	try {
		const path = join(dir, "Tile.png");
		writeFileSync(
			path,
			Buffer.from(
				"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
				"base64",
			),
		);
		const src =
			"[preset00]\nwarp_1=shader_body { ret=tex2D(sampler_pc_tile,uv*texsize_tile.zw).xyz; }\ncomp_1=shader_body {ret=GetPixel(uv);}";
		const p = compile(src, dir);
		assert.deepEqual(p.textures.tile, {
			width: 1,
			height: 1,
			rgba: "AAAA/w==",
		});
		assert.match(p.translated.warp, /sampler_pc_tile/);
		writeFileSync(join(dir, "tile.jpg"), "");
		assert.throws(() => compile(src, dir), /ambiguous texture/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
test("bounded loops share memory with layers and reset cleanly", () => {
	const src = `[preset00]
shapecode_0_enabled=1
shape_0_per_frame1=x=gmegabuf(2);
per_frame_1=i=0;old=gmegabuf(2);
per_frame_2=loop(3,
per_frame_3=gmegabuf(i)=floor(2.4)+log10(100)+(i>=2);
per_frame_4=i+=1;);
per_pixel_1=dx=rand(10000)+meshx+meshy;`;
	const m = milkMachine(compile(src));
	const shape = compile(src).layers[0];
	assert.equal(m.frame(input(0, 1)).old, 0);
	assert.equal(m.layer(shape, 0).x, 5);
	const x = m.pixel(0, 0, 0, 0).dx;
	assert.ok(x >= 84);
	assert.equal(m.frame(input(1, 1)).old, 5);
	m.reset();
	assert.equal(m.frame(input(0, 1)).old, 0);
	assert.equal(m.pixel(0, 0, 0, 0).dx, x);
	assert.throws(
		() => compile(src.replace("loop(3", "loop(2049")),
		/loop budget/,
	);
	assert.throws(
		() =>
			milkMachine(compile(src.replace("gmegabuf(i)", "gmegabuf(65536)"))).frame(
				input(0, 1),
			),
		/out of range/,
	);
});
test("implicit zero variables need explicit opt-in", () => {
	const src = "[preset00]\nper_frame_1=q1=undeclared+2;";
	assert.throws(() => compile(src), /unknown input/);
	const p = compile(src, undefined, true);
	assert.deepEqual(p.zeroVariables, ["undeclared"]);
	assert.equal(milkMachine(p).frame(input(0, 1)).q1, 2);
});

test("ignore inactive texture references and route filtered main samplers", () => {
	const p = compile(`[preset00]
warp_1=sampler sampler_unused;
warp_2=shader_body {
warp_3=#if 0
warp_4=ret=tex2D(sampler_missing,uv).xyz;
warp_5=#else
warp_6=ret=tex2D(sampler_pc_main,uv).xyz;
warp_7=#endif
warp_8=}
comp_1=shader_body { ret=GetPixel(uv); }`);
	assert.match(p.translated.warp, /sampler_pc_main/);
	assert.deepEqual(Object.keys(p.textures), []);
	assert.throws(
		() =>
			compile(
				"[preset00]\nshapecode_0_enabled=1\nshape_0_per_frame1=gmegabuf(2)=1;",
			),
		/layer buffer write/,
	);
});

test("motion controls follow frame equations, including initially invisible presets", () => {
	const p = compile(
		"[preset00]\nnMotionVectorsX=3.2\nnMotionVectorsY=48\nmv_a=0\nper_frame_1=mv_a=above(bass,1);mv_r=time;mv_x=mv_x+1;\nwarp_1=shader_body {ret=GetPixel(uv);}\ncomp_1=shader_body {ret=GetPixel(uv);}",
	);
	const m = milkMachine(p);
	assert.equal(m.frame(input(0, 1)).mv_a, 0);
	const s = m.frame(input(0.25, 2));
	assert.deepEqual([s.mv_a, s.mv_r, s.mv_x, s.mv_y], [1, 0.25, 4.2, 48]);
	m.reset();
	assert.equal(m.frame(input(0, 1)).mv_a, 0);
});
test("motion vectors use bottom-origin bilinear displacement and signed length", () => {
	// Only the lower-right mesh corner moves. Its weight is x * (1 - y).
	const mesh = [0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 1, 1, 0.75, 1];
	const lines = new Float32Array(64 * 48 * 4);
	const grid = {
		mv_x: 1.25,
		mv_y: 1.25,
		mv_a: 1,
		mv_l: 2,
		mv_dx: 0.25,
		mv_dy: -0.25,
	};
	const draw = (overrides) =>
		motionLines({ ...grid, ...overrides }, mesh, 1, 1, 800, 600, lines);
	assert.equal(draw({}), 2);
	assert.deepEqual([...lines.slice(0, 4)], [0.75, 0.75, 0.65625, 0.75]);
	assert.equal(draw({ mv_l: -1 }), 2);
	assert.equal(lines[2], 0.796875);
	assert.equal(draw({ mv_dx: -0.25, mv_dy: 0.25 }), 2);
	assert.equal(lines[2], 0.15625);
	assert.equal(draw({ mv_a: 0 }), 0);
	assert.equal(draw({ mv_y: 0 }), 0);
	assert.equal(draw({ mv_dx: 2 }), 0);
	assert.equal(
		draw({ mv_x: 10000, mv_y: 10000, mv_dx: -0.001, mv_dy: 0.001 }),
		64 * 48 * 2,
	);
});

test("projectM grid clips marks exactly on viewport edges at zero offset", () => {
	// https://github.com/projectM-visualizer/projectm/blob/master/src/libprojectM/MilkdropPreset/MotionVectors.cpp
	const mesh = [0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 1, 1, 1, 1];
	const lines = new Float32Array(64 * 48 * 4);
	function count(mv_x, mv_y) {
		return (
			motionLines(
				{ mv_x, mv_y, mv_dx: 0, mv_dy: 0, mv_l: 0, mv_a: 1 },
				mesh,
				1,
				1,
				960,
				540,
				lines,
			) / 2
		);
	}
	assert.equal(count(1, 1), 0);
	assert.equal(count(2, 2), 1);
	assert.equal(count(64, 48), 63 * 47);
	assert.equal(count(64, 1.25), 63);
});

test("counted shader loops expand with block scope and inclusive bounds", () => {
	const forLoop = "for(int i=0;i<3;i++){float v=float(i);ret+=v;}";
	const whileLoop = "float n=1; int end=3; while(n<=end){ret+=n;n++;}";
	for (const src of [forLoop, whileLoop]) {
		const paired = compile(
			"[preset00]\nwarp_1=shader_body {ret=GetPixel(uv);}\ncomp_1=shader_body {" +
				src +
				"}",
		);
		assert.ok(paired.translated.comp);
		const expanded = expandLoops(src, "comp");
		assert.equal(expanded.match(/ret\+=/g).length, 3);
		assert.doesNotMatch(expanded, /\b(?:for|while)\b/);
		const p = compile(basic + "comp_1=shader_body {" + src + "}");
		assert.match(p.translated.comp, /void main/);
	}
	assert.equal(
		expandLoops("for(int i=5;i<2;i++){ret+=1;}", "warp").includes("ret"),
		false,
	);
});
test("reject variable, mutated, nested and over-budget shader loops", () => {
	for (const src of [
		"while(true){ret++;}",
		"for(int i=0;i<4;i++){(i)++;ret+=1;}",
		"for(int i=0;i<4;i++){(i) += 1;ret+=1;}",
		"int n=0; while(n<=n){n++;}",
		"int n=0; while(n<time){n++;}",
		"int n=0; while(n<3){if(time>0)n++;}",
		"int n=0; while(n<2){n=0;n++;}",
		"int end=2;int n=0;while(n<end){end++;n++;}",
		"for(int i=0;i<2;i++){while(true){}}",
		"for(int i=0;i<33;i++){ret++;}",
		"for(int i=0;i<17;i++){ret++;}".repeat(2),
	])
		assert.throws(() => expandLoops(src, "warp"), /control flow/);
});
test("legacy fShader survives frame evaluation and reset", () => {
	for (const amount of [0, 0.2, 1]) {
		const m = milkMachine(compile(basic + "fShader=" + amount));
		assert.equal(m.frame(input(0, 1)).shader, amount);
		m.reset();
		assert.equal(m.frame(input(0, 1)).shader, amount);
	}
});

test("legacy masks and default wave coordinates allow missing point programs", () => {
	const p = compile(
		basic.replace("enabled=0", "enabled=1") + "per_pixel_2=dx=7&3;",
	);
	const m = milkMachine(p);
	m.frame(input(0, 1));
	assert.equal(m.pixel(0, 0, 0, 0).dx, 3);
	const v = m.layer(p.layers[0], 0);
	Object.assign(v, { x: 0.2, y: 0.4 });
	m.point(p.layers[0], v);
	assert.deepEqual([v.x, v.y], [0.2, 0.4]);
});
test("nested loops, sequence assignments and local memory reset independently", () => {
	const p = compile(`[preset00]
shapecode_0_enabled=1
shape_0_per_frame1=x=megabuf(1);megabuf(1)=gmegabuf(1);
per_frame_init_1=megabuf(1)=5;
per_frame_1=n=0;loop(2,
per_frame_2=loop(2,megabuf(1)+=1;);n+=1;);
per_frame_3=while(exec2(n+=1;,n<4));
per_frame_4=if(n==4 && megabuf(1)>0,gmegabuf(1)=megabuf(1);q1=n;,0);
`);
	const m = milkMachine(p),
		shape = p.layers[0];
	assert.equal(m.frame(input(0, 1)).q1, 4);
	assert.equal(m.layer(shape, 0).x, 0);
	m.frame(input(1, 1));
	assert.equal(m.layer(shape, 0).x, 9);
	m.reset();
	m.frame(input(0, 1));
	assert.equal(m.layer(shape, 0).x, 0);
});
test("unbounded EEL fails at the execution limit and layer writes stay local", () => {
	for (const code of ["while(1);", "n=100000;loop(n,n+=1;);"]) {
		const m = milkMachine(compile("[preset00]\nper_frame_1=" + code));
		assert.throws(() => m.frame(input(0, 1)), /budget/);
	}
	assert.throws(
		() =>
			compile(
				"[preset00]\nshapecode_0_enabled=1\nshape_0_per_frame1=if(1,gmegabuf(2)=1;,0);",
			),
		/layer buffer write/,
	);
});
test("malformed rows, shader precision and range recovery require opt-in", () => {
	const src =
		basic + "per_frame_8\nshapecode_0_enabled=1\nshapecode_0_enabled=0";
	assert.throws(() => compile(src), /malformed/);
	const recovered = compile(src, undefined, false, { recover: true });
	assert.equal(recovered.layers.length, 0);
	assert.match(recovered.warnings.join(" "), /final definitions for 1/);
	const active = compile(
		basic +
			"shapecode_0_enabled=0\nshapecode_0_enabled=1\nshape_0_per_frame1=x=0.1;\nshape_0_per_frame1=x=0.7;",
		undefined,
		false,
		{ recover: true },
	);
	assert.deepEqual(
		active.layers[0].frame.map((row) => row.expression),
		[0.7],
	);
	assert.equal(recovered.warnings.length, 2);
	const shader = basic + "comp_1=shader_body {double3 x=GetPixel(uv);ret=x;}";
	assert.throws(() => compile(shader), /double precision/);
	const mapped = compile(shader, undefined, false, {
		recover: true,
		toneMap: true,
	});
	assert.equal(mapped.warnings.length, 2);
	const runaway =
		basic + "shapecode_0_enabled=1\nshape_0_per_frame1=t1=1e29*100;";
	for (const guardLayers of [false, true]) {
		const p = compile(runaway, undefined, false, { guardLayers });
		const m = milkMachine(p);
		m.frame(input(0, 1));
		assert.equal(m.layer(p.layers[0], 0).t1, guardLayers ? 1e30 : 1e29 * 100);
	}
});

test("literal and dynamic loops consume the same per-frame work allowance", () => {
	const src =
		"[preset00]\n" +
		Array.from(
			{ length: 4 },
			(_, i) => "per_frame_" + i + "=loop(2048,q1+=1;);",
		).join("\n");
	const m = milkMachine(compile(src + "\nper_frame_5=n=1;loop(n,q1+=1;);"));
	assert.throws(() => m.frame(input(0, 1)), /budget/);
});
test("layer range guard applies inside sequences and local memory", () => {
	const p = compile(
		basic +
			"shapecode_0_enabled=1\nshape_0_per_frame1=x=1e29*100;megabuf(0)=-1e31;y=megabuf(0)/2;",
		undefined,
		false,
		{ guardLayers: true },
	);
	const m = milkMachine(p);
	m.frame(input(0, 1));
	const { x, y } = m.layer(p.layers[0], 0);
	assert.deepEqual([x, y], [1e30, -5e29]);
});

test("mesh evaluates aspect-correct pixel inputs and rotates in pixel units", () => {
	const mesh = new Float32Array(36);
	const controls = {
		zoom: 1,
		zoomexp: 1,
		cx: 0.5,
		cy: 0.5,
		sx: 1,
		sy: 1,
		dx: 0,
		dy: 0,
		warp: 0,
		rot: 0,
	};
	const inputs = [];
	const machine = {
		pixel(...args) {
			inputs.push(args);
			return controls;
		},
	};
	const state = { time: 0, warpspeed: 1, warpscale: 1 };
	const draw = () => warpMesh(machine, state, mesh, 2, 2, 800, 400);
	draw();
	assert.deepEqual(inputs[1], [0.5, 0.75, 0.5, Math.fround(-Math.PI / 2)]);
	for (let i = 0; i < mesh.length; i += 4) {
		assert.equal(0.5 + mesh[i] / 2, mesh[i + 2]);
		assert.equal(0.5 + mesh[i + 1] / 2, mesh[i + 3]);
	}
	// A radial exponent of 100 at the center can underflow the zoom divisor.
	for (const zoomexp of [0.01, 10]) {
		controls.zoom = 0.01;
		controls.zoomexp = zoomexp;
		draw();
		assert.ok(mesh.every(Number.isFinite));
		assert.deepEqual([...mesh.slice(18, 20)], [0.5, 0.5]);
	}
	controls.zoom = controls.zoomexp = 1;
	controls.rot = Math.PI / 2;
	draw();
	assert.deepEqual([...mesh.slice(6, 8)], [0.75, 0.5]);
	// At the center and t=0 the displacement is (+.0035,+.0035).
	// Rotation precedes translation, and only then is Y expanded.
	controls.warp = 1;
	controls.dx = 0.1;
	controls.dy = 0.2;
	draw();
	assert.ok(Math.abs(mesh[18] - 0.3965) < 1e-6);
	assert.ok(Math.abs(mesh[19] - 0.107) < 1e-6);
});

test("filtered history nests blur ranges and rejects empty intersections", () => {
	const p = compile(
		basic +
			"b1n=.2\nb1x=.8\nb2x=.6\nb1ed=.25\ncomp_1=shader_body {ret=GetBlur2(uv);}",
	);
	assert.deepEqual(p.blur, [
		{ min: 0.2, max: 0.8, edge: 0.25 },
		{ min: 0.2, max: 0.6, edge: 0 },
		{ min: 0.2, max: 0.6, edge: 0 },
	]);
	assert.match(p.translated.comp, /sampler_blur2/);
	assert.throws(
		() => compile(basic + "b1x=.4\nb2n=.6"),
		/invalid blur range 2/,
	);
});

test("custom waveform resamples centered stereo and holds the last sample", () => {
	const input = new Float32Array(1024),
		output = new Float32Array(1024);
	const wave = { sep: 0, scaling: 1, smoothing: 0 };
	for (let i = 0; i < 512; i++) {
		input[2 * i] = i;
		input[2 * i + 1] = -i;
	}
	filterWave(input, output, 2, wave, 1);
	assert.ok(Math.abs(output[0] - ((239 * 512) / 480) * 0.004) < 1e-6);
	assert.ok(Math.abs(output[3] + 256 * 0.004) < 1e-6);
	filterWave(input, output, 512, wave, 1);
	assert.equal(output[958], output[1022]);
	for (let i = 0; i < 512; i++) {
		input[2 * i] = 1;
		input[2 * i + 1] = -2;
	}
	filterWave(input, output, 512, { ...wave, smoothing: 0.8 }, 2);
	for (let i = 0; i < 512; i++) {
		assert.equal(output[i * 2], Math.fround(0.008));
		assert.equal(output[i * 2 + 1], Math.fround(-0.016));
	}
});

test("near-zero signed stretch keeps mesh coordinates finite", () => {
	const mesh = new Float32Array(16);
	const p = {
		sx: -1e-40,
		sy: 1e-40,
		zoom: 1,
		zoomexp: 1,
		cx: 0.5,
		cy: 0.5,
		dx: 0,
		dy: 0,
		rot: 0,
		warp: 0,
	};
	warpMesh(
		{ pixel: () => p },
		{ time: 0, warpspeed: 1, warpscale: 1 },
		mesh,
		1,
		1,
		800,
		400,
	);
	assert.ok(mesh.every(Number.isFinite));
	assert.ok(mesh[2] > 0.5 && mesh[3] < 0.5);
});
test("non-default blur forces the mesh renderer even with two shader stages", () => {
	const p = compile(raw.replace("b1n=0.000000", "b1n=0.1"));
	assert.equal(p.legacy, true);
	assert.equal(p.blur[0].min, 0.1);
});

import { prepareWave, wavePoints, smoothWave } from "./wave.js";
test("fractional random streams follow equation contexts and reset", () => {
	const m = milkMachine(
		compile("[preset00]\nper_frame_1=q1=rand(0);\nper_pixel_1=dx=rand(2.9);"),
	);
	const shape = () => ({
		params: {},
		init: [],
		frame: [{ target: "x", expression: ["rand", 1] }],
	});
	const a = shape(),
		b = shape();
	for (let replay = 0; replay < 2; replay++) {
		const first = 12345 / 2147483647;
		assert.equal(m.frame(input(0, 1)).q1, first);
		assert.equal(m.pixel(0, 0, 0, 0).dx, 2 * first);
		assert.equal(m.layer(a, 0).x, first);
		const second = m.layer(a, 1).x;
		assert.notEqual(first, second);
		assert.equal(m.layer(b, 0).x, first);
		assert.equal(m.frame(input(1, 1)).q1, second);
		m.reset();
	}
});
test("all default waves use bounded stereo lookahead and close the radial ring", () => {
	const pcm = new Float32Array(1024),
		stereo = new Float32Array(1024);
	const points = new Float32Array(960),
		curve = new Float32Array(1920);
	for (let i = 0; i < 512; i++) {
		pcm[i * 2] = 0.25;
		pcm[i * 2 + 1] = -0.125;
	}
	for (let mode = 0; mode < 8; mode++) {
		stereo.fill(NaN);
		points.fill(NaN);
		curve.fill(NaN);
		const n = prepareWave(pcm, stereo, mode, 1, 0);
		assert.equal(n, mode < 2 || mode >= 6 ? 240 : 480);
		wavePoints(
			{ wave_x: 0.5, wave_y: 0.5, wave_mystery: 0, time: 0 },
			mode,
			stereo,
			n,
			0,
			800,
			400,
			points,
		);
		if (mode === 0)
			assert.deepEqual(points.slice(0, 2), points.slice(478, 480));
		if (mode === 2) assert.deepEqual([...points.slice(0, 2)], [0.5625, 0.4375]);
		const size = smoothWave(points, n, curve);
		assert.equal(size, 2 * n - 1);
		assert.ok(curve.subarray(0, size * 2).every(Number.isFinite));
	}
});

test("Metal waveform smoothing uses four weighted taps including the endpoint", () => {
	const block = new Float32Array(1024).fill(1);
	const samples = new Float32Array(1024);
	prepareWave(block, samples, 2, 1, 0.5);
	assert.equal(samples[0], 0.9375);
	// SampleBuffer::Smooth derives all four weights from (1 - smoothing).
	prepareWave(block, samples, 2, 1, 1);
	assert.ok(samples.every((value) => value === 0));
});

// SHA-256 of the six RGBA readbacks from milkdrop2020 9354242, Apple Metal.
test("shader noise matches the reference across quality levels and sampler order", () => {
	const hashes = {
		noise_hq:
			"ed9b3f60889a02a08fd97c053f01642ac26e659524011de651e3f1a05c9f96de",
		noise_lq:
			"193650f20ddff7de2e556a15eb24c8fbb2c98fd47cad7f480683f02acf54dc3f",
		noise_lq_lite:
			"a75bcff1dc8e243070878dc984e23ca480458afa0c68d8acf6ff04ee77043cd6",
		noise_mq:
			"e0110d70a8779e5b73bfb48ced62e5dffc4fe3b6be9a265a1666b6990dfcc4c6",
		noisevol_hq:
			"4f9cd655cd29dbe211806303024882d2881f2ab8dff765763405831a23f0d5bc",
		noisevol_lq:
			"5a2bf738dc9344822d30ae1acc6a93edc9111fa17836123be531f47e5df9caca",
	};
	const all = milkNoise(new Set(Object.keys(hashes)));
	for (const [name, expected] of Object.entries(hashes)) {
		const { size, bytes } = all.get(name);
		assert.equal(size, name === "noise_lq_lite" ? 32 : 256);
		assert.equal(
			createHash("sha256").update(bytes).digest("hex"),
			expected,
			name,
		);
	}
	const one = milkNoise(new Set(["noise_hq"]));
	assert.equal(one.size, 1);
	assert.deepEqual(one.get("noise_hq"), all.get("noise_hq"));
});

test("shader frame vectors match Metal after setup and restart", () => {
	const first = [0.7362973094, 0.5663794875, 0.4822073281, 0.3995325565].map(
		Math.fround,
	);
	const second = [0.8397371769, 0.698900938, 0.7521598935, 0.5861299038].map(
		Math.fround,
	);
	const stream = milkShaderRandom();
	assert.deepEqual(stream.vector().map(Math.fround), first);
	assert.deepEqual(stream.vector().map(Math.fround), second);
	assert.deepEqual(milkShaderRandom().vector().map(Math.fround), first);
});

test("stroke coverage resets at disconnected segments and fades the edges", () => {
	const out = new Float32Array(4 * 4 * 6);
	strokeMesh(
		[0, 0, 1, 0, 1, 0, 1, 1],
		4,
		[1, 0.5, 0, 1],
		true,
		false,
		100,
		100,
		out,
	);
	assert.ok(Math.abs(out[1] - 0.0075) < 1e-7);
	assert.deepEqual([out[5], out[11], out[17], out[23]], [0, 1, 1, 0]);
	assert.equal(out[24], 1);
	assert.equal(out[49], 0);
	assert.ok(out[48] < 1);
});
test("custom wave midpoints hold the earlier vertex color", () => {
	const input = [0, 0, 0, 0, 1, 0, 0, 1, 1, 1, 0, 0, 0, 1, 0, 0.5];
	const result = new Float32Array(24);
	assert.equal(smoothWave(input, 2, result, 8), 3);
	assert.deepEqual([...result.slice(8, 16)], [0.5, 0.5, 0, 0, 1, 0, 0, 1]);
	assert.deepEqual([...result.slice(16)], input.slice(8));
});
test("translated volume noise uses the reference plane and magnitude power", () => {
	const source = translate(
		[
			{
				number: 1,
				text: "shader_body { float z=uv.x-.5; ret=tex3D(sampler_noisevol_hq,float3(uv*texsize_noisevol_hq.z,z)).rgb*pow(z,.7); }",
			},
		],
		"comp",
	);
	assert.match(source, /sampler2D sampler_noisevol_hq/);
	assert.match(source, /0\.00390625/);
	assert.match(source, /abs\(/);
});

test("mesh preview preserves the straight-line fixture hash and leaves recovery off", () => {
	const mesh = compile(raw, undefined, false, { mesh: true });
	assert.equal(mesh.sha256, preset.sha256);
	assert.ok(mesh.legacy && mesh.translated.warp && mesh.translated.comp);
	assert.deepEqual(mesh.warnings, []);
	assert.throws(() =>
		compile(raw + "\nunsupported_field=1", undefined, false, { mesh: true }),
	);
});

test("mesh scratch survives vertices while frame registers restart from init", () => {
	const p = compile(`[preset00]
per_frame_init_1=q1=4;
per_frame_1=q1=q1+1;q8=q8+1;count=90;
per_pixel_1=count=count+1;dx=dx+count;q1=q1+1;dy=q1;`);
	const m = milkMachine(p);
	for (let replay = 0; replay < 2; replay++) {
		const frame = m.frame(input(0, 1));
		assert.equal(frame.q8, 1);
		const vertex = () => {
			const { dx, dy } = m.pixel(0, 0, 0, 0);
			return [dx, dy];
		};
		assert.deepEqual(vertex(), [1, 6]);
		assert.deepEqual(vertex(), [2, 7]);
		assert.equal(frame.q1, 5);
		m.frame(input(1, 1));
		assert.deepEqual(vertex(), [3, 6]);
		m.reset();
	}
});

test("shape instances advance private scratch and wave points ignore frame scratch", () => {
	const p = compile(`[preset00]
per_frame_1=q1=bass;offset=100;
shapecode_0_enabled=1
shapecode_0_num_inst=2
shape_0_init1=offset=2;t1=instance;
shape_0_per_frame1=offset=offset+1;x=x+offset;y=t1;
wavecode_0_enabled=1
wave_0_per_point1=offset=offset+q1;x=offset;`);
	const m = milkMachine(p);
	const [shape, wave] = p.layers;
	for (let i = 0; i < 2; i++) {
		m.frame(input(0, 3));
		const first = m.layer(shape, 0);
		const second = m.layer(shape, 1);
		assert.deepEqual([first.x, second.x, first.y, second.y], [3.5, 4.5, 0, 1]);
		m.frame(input(1, 3));
		assert.equal(m.layer(shape, 0).x, 5.5);
		const v = m.layer(wave, 0);
		m.point(wave, v);
		assert.equal(v.x, 3);
		m.point(wave, v);
		assert.equal(v.x, 6);
		m.reset();
	}
});

test("vertical pixel slopes retain sign without storing infinities", () => {
	const m = milkMachine(
		compile("[preset00]\nper_pixel_1=dx=atan(y/x);dy=y/x;"),
	);
	m.frame(input(0, 1));
	for (const y of [-1, 0, 1]) {
		const v = m.pixel(0, y, 0, 0);
		assert.equal(v.dx, Math.fround((y * Math.PI) / 2));
		assert.equal(v.dy, 0);
	}
});

test("spectrum smooths each channel before windowing and weighting", () => {
	const samples = new Float32Array(1024);
	for (let n = 0; n < 512; n++) samples[2 * n] = 1;
	const bins = milkSpectrum(samples);
	// Periodic Hann at bin 2 of the padded transform has magnitude 512/4.
	assert.ok(
		Math.abs(bins[4] - 128 * 128 * (-0.02 * Math.log(510 / 512))) < 1e-6,
	);
	assert.ok(bins[0] === 0);
	assert.ok(bins.every((v, i) => i % 2 === 0 || v === 0));
	for (let i = 0; i < 512; i++) samples[i * 2] = i % 2 === 0 ? 1 : -1;
	assert.ok(milkSpectrum(samples).every((v) => v === 0));
});

test("stereo spectrum preserves reference bins through the final butterfly", () => {
	// Synthetic stereo ramp, measured with MilkDrop 2020 fft.cpp at 9354242.
	const samples = Float32Array.from(
		{ length: 1024 },
		(_, i) => (((i * 37) % 257) - 128) / 256,
	);
	const bins = milkSpectrum(samples);
	for (const [n, left, right] of [
		[1, 0.0006471764645539224, 0.0005648804362863302],
		[128, 0.5749292373657227, 0.4618832767009735],
		[457, 0.5048796534538269, 0.277424693107605],
		[509, 0.10387101769447327, 0.07706723362207413],
		[511, 0.11955179274082184, 0.09244094789028168],
	]) {
		assert.equal(bins[2 * n], left);
		assert.equal(bins[2 * n + 1], right);
	}
});

test("spectrum gain retains packed opacity on either side of a byte boundary", () => {
	const bins = new Float32Array(1024),
		values = new Float32Array(1024);
	bins[2 * 509] = 0.18813587725162506;
	bins[2 * 511] = 0.030085261911153793;
	filterWave(
		bins,
		values,
		512,
		{ bspectrum: 1, scaling: 1, smoothing: 0, sep: 0 },
		1.286,
	);
	assert.equal(values[2 * 509], 0.03629141300916672);
	assert.equal(values[2 * 511], 0.005803447682410479);
	assert.equal(layerChannel(values[2 * 509] * 4), 37 / 255);
	assert.equal(layerChannel(values[2 * 511] * 4), 5 / 255);
	assert.equal(layerChannel(0.014), 3 / 255);
});

test("polygon clip positions preserve the Metal fan and close at the first edge", () => {
	// Captured before rasterization at 960 by 540. The fan crosses the viewport.
	const points = [];
	const sides = shapeVertices(
		{
			x: 0.305,
			y: 0.134,
			sides: 34,
			rad: 0.88027,
			ang: 0,
			tex_ang: 0,
			tex_zoom: 1,
		},
		960,
		540,
		(i, x, y, u, v) => {
			points[i] = [x, y, u, v].map(Math.fround);
		},
	);
	assert.equal(sides, 34);
	assert.equal(points.length, sides + 2);
	assert.deepEqual(
		points[0],
		[-0.38999998569488525, 0.7319999933242798, 0.5, 0.5],
	);
	assert.deepEqual(
		points[1].slice(0, 2),
		[-0.03987474739551544, 1.3544448614120483],
	);
	assert.deepEqual(
		points[2].slice(0, 2),
		[-0.11017162352800369, 1.4582204818725586],
	);
	assert.deepEqual(points.at(-1), points[1]);
});

test("custom colours use low bytes after single-precision scaling", () => {
	assert.equal(layerChannel(0.5), 127 / 255);
	assert.equal(layerChannel(1), 1);
	assert.equal(layerChannel(1.5), 126 / 255);
	assert.equal(layerChannel(-1), 0);
});

test("external image upload reverses rows without changing pixel or channel order", () => {
	const top = [1, 2, 3, 4, 5, 6, 7, 8],
		bottom = [9, 10, 11, 12, 13, 14, 15, 16];
	const rgba = Buffer.from([...top, ...bottom]).toString("base64");
	const image = { width: 2, height: 2, rgba };
	assert.deepEqual([...externalPixels(image)], [...bottom, ...top]);
	assert.equal(image.rgba, rgba);
});

test("radial powers round on the same side of float boundaries as Darwin", () => {
	const base = Math.fround(0.24832);
	const exponent = 1.0087697505950928;
	assert.equal(radialPower(base, exponent), 0.24530482292175293);
	assert.equal(radialPower(base, 1), base);
	assert.equal(radialPower(2, exponent), Math.fround(2 ** exponent));
});

test("display grid covers all quadrants without interpolating across seams", () => {
	const { vertices, indices } = compositeMesh();
	assert.equal(vertices.length, 32 * 32 * 4);
	assert.equal(indices.length, 30 * 30 * 6);
	assert.deepEqual([...vertices.slice(0, 4)], [-1, -1, 0, 0]);
	assert.deepEqual([...vertices.slice(-4)], [1, 1, 1, 1]);
	assert.equal(vertices[6], 0.09348148107528687);
	for (const stride of [4, 4 * 32]) {
		assert.equal(vertices[15 * stride + (stride === 4 ? 2 : 3)], 0.5);
		assert.equal(vertices[16 * stride + (stride === 4 ? 2 : 3)], 0.5);
	}
	for (let i = 0; i < indices.length; i += 3) {
		const corners = indices.subarray(i, i + 3);
		const quadrant = (k) => Number(k % 32 >= 16) + 2 * Number(k >= 512);
		assert.ok(
			corners.every((k) => k < 1024 && quadrant(k) === quadrant(corners[0])),
		);
	}
	assert.deepEqual([...indices.slice(0, 6)], [32, 0, 1, 1, 33, 32]);
	const center = 6 * (15 * 30 + 15);
	assert.deepEqual(
		[...indices.slice(center, center + 6)],
		[528, 529, 561, 561, 560, 528],
	);
});

test("roaming channels follow the shader constant layout and preserve hue", () => {
	const values = new Float32Array(23 * 4).fill(-1);
	updateRoam(values, 1);
	assert.equal(values[75], -1);
	assert.deepEqual(
		[values[76], values[80], values[84], values[88]],
		[
			0.5208920836448669, 0.9995633363723755, 0.04690110683441162,
			0.7114270329475403,
		],
	);
	const source = translate(
		[
			{
				number: 1,
				text: "shader_body { ret=roam_cos.xyz+roam_sin.xyz+slow_roam_cos.xyz+slow_roam_sin.xyz; }",
			},
		],
		"comp",
	);
	for (let i = 19; i <= 22; i++)
		assert.ok(source.includes("Params[" + i + "]"));
	assert.doesNotMatch(source, /\b(?:sin|cos)\(/);
});

test("only direct composite band sines move to the vertex shader", () => {
	const rows = [
		{
			number: 1,
			text: "shader_body { ret=float3(sin(bass_att),sin(vol),sin(mid_att+uv.x)); }",
		},
	];
	const comp = translate(rows, "comp");
	assert.match(comp, /flat in highp vec4 oscBandSin1, oscBandSin2;/);
	assert.match(comp, /oscBandSin2\.x/);
	assert.match(comp, /oscBandSin1\.w/);
	assert.match(comp, /sin\(Params\[2\]\.y \+ uv\.x\)/);
	const warp = translate(rows, "warp");
	assert.doesNotMatch(warp, /oscBandSin/);
	assert.match(warp, /sin\(Params\[2\]\.x\)/);
});

test("warp shader interpolates the same radius as the pixel grid", () => {
	const wide = warpRadii(2, 2, 800, 400),
		tall = warpRadii(2, 2, 400, 800);
	assert.deepEqual([wide[1], wide[3], wide[4]], [0.5, 1, 0]);
	assert.deepEqual([tall[1], tall[3], tall[4]], [1, 0.5, 0]);
	assert.equal(wide[0], Math.fround(Math.sqrt(1.25)));
	assert.equal(warpRadii(48, 36, 960, 540)[21 * 49], 1.0043848752975464);
	const src = [{ number: 1, text: "shader_body {ret=float3(rad,uv.x,uv.y);}" }];
	assert.match(translate(src, "warp"), /in highp float meshRadius;/);
	assert.match(translate(src, "comp"), /in highp float meshRadius;/);
});

test("display polar coordinates separate the seam and four center vertices", () => {
	const { vertices } = compositeMesh(),
		data = compositePolar(vertices, 800, 400);
	const at = (i, j) => data.slice((32 * j + i) * 2, (32 * j + i) * 2 + 2);
	assert.equal(at(0, 0)[0], 1);
	assert.equal(at(31, 15)[0], Math.fround(1 / Math.fround(Math.sqrt(1.25))));
	assert.equal(at(31, 15)[1], Math.fround(2 * Math.PI));
	assert.equal(at(31, 16)[1], 0);
	for (const [i, j, k] of [
		[15, 15, 5],
		[16, 15, 7],
		[15, 16, 3],
		[16, 16, 1],
	])
		assert.deepEqual([...at(i, j)], [0, Math.fround((k * Math.PI) / 4)]);
});

test("only grouped global register initializers leave trailing scalars unbound", () => {
	const decl = "static const float a=q1,b=q2,c=0.9;";
	const sample = "ret=float3(a,b,c);";
	const comp = (text) => translate([{ number: 1, text }], "comp");
	assert.match(
		comp(`${decl}shader_body {${sample}}`),
		/vec4\(Params\[3\]\.x, 0\.0, 0\.0, 1\.0\)/,
	);
	assert.match(comp(`shader_body {${decl}${sample}}`), /Params\[3\]\.y/);
	assert.match(
		comp(`static const float a=1,b=q2,c=0.9;shader_body {${sample}}`),
		/Params\[3\]\.y/,
	);
});

test("composite rotation retains a row product and the display grid angle", () => {
	const text =
		"shader_body {float2 u=mul(uv,float2x2(cos(q7),sin(q7),-sin(q7),cos(q7)));ret=float3(u.x,u.x*u.x,ang);}";
	const comp = translate([{ number: 1, text }], "comp");
	assert.match(comp, /uv \* transpose\(mat2\(/);
	assert.match(comp, /in highp float meshAngle;/);
	assert.doesNotMatch(
		translate([{ number: 1, text }], "warp"),
		/meshAngle|transpose/,
	);
});

test("scrolling strokes accumulate the fractional sample step through the lookahead", () => {
	const pcm = Float32Array.from({ length: 1024 }, (_, i) =>
		i % 2 ? i / 1024 : -i / 1024,
	);
	const stereo = new Float32Array(1010),
		points = new Float32Array(960);
	const count = prepareWave(pcm, stereo, 4, 1, 0, true);
	assert.equal(stereo[1009], 0.998991847038269);
	wavePoints(
		{ wave_x: 0.5, wave_y: 0.5, wave_mystery: 0 },
		4,
		stereo,
		count,
		0,
		960,
		540,
		points,
		true,
	);
	assert.equal(points[0], -0.9777881503105164);
	assert.deepEqual(
		[...points.slice(-2)],
		[1.439556360244751, 0.44579997658729553],
	);
});

test("blur reads preserve shader scale and bias for all three levels", () => {
	const code = "shader_body {ret=GetBlur1(uv)+GetBlur2(uv)+GetBlur3(uv);}";
	for (const stage of ["warp", "comp"]) {
		const shader = translate([{ number: 1, text: code }], stage);
		for (const uniform of [
			"Params[23].x",
			"Params[23].y",
			"Params[23].z",
			"Params[23].w",
			"Params[24].x",
			"Params[24].y",
		])
			assert.ok(shader.includes(uniform), uniform);
	}
});

test("frame inverse sine matches signed Darwin endpoints without changing layers", () => {
	const p = compile(
		basic +
			`per_frame_4=q3=asin(1);q4=asin(-1);q5=asin(2);q6=cos(q3/2);
shapecode_0_enabled=1
shape_0_per_frame1=t1=asin(1);
`,
	);
	const m = milkMachine(p);
	const s = m.frame(input(0, 1));
	assert.equal(s.q3, 1.570796251296997);
	assert.equal(s.q4, -s.q3);
	assert.equal(s.q5, s.q3);
	assert.equal(s.q6, 0.7071068286895752);
	assert.equal(m.layer(p.layers[0], 0).t1, Math.PI / 2);
});

test("composite signed sums keep operand order and the full float range", () => {
	const rows = [
		{
			number: 1,
			text: `shader_body {
 float3 left=GetBlur1(uv)-GetBlur1(uv+0.1);
 float3 right=GetBlur1(uv)-GetBlur1(uv+0.2);
 float3 offset=(-left + right + 2.0)*1.5;
 ret=GetPixel(uv)*offset.x;
 }`,
		},
	];
	const comp = translate(rows, "comp");
	assert.match(comp, /clamp\(\(+[-]/);
	const bounds = comp.match(/-?3\.402823\d*e\+38/g);
	assert.deepEqual(
		bounds?.map(Number),
		[-3.4028234663852886e38, 3.4028234663852886e38],
	);
	assert.ok(comp.indexOf("0.100000") < comp.indexOf("0.200000"));
	assert.doesNotMatch(translate(rows, "warp"), /clamp\(/);
});

test("composite precision handling leaves grouped declarations intact", () => {
	const src = translate(
		[
			{
				number: 1,
				text: `shader_body {
 float3 left=GetPixel(uv);
 float3 delta=-left+1, gain=left+2;
 ret=delta*gain;
 }`,
			},
		],
		"comp",
	);
	assert.match(src, /sampler_main/);
	assert.doesNotMatch(src, /clamp\(/);
});

test("integer remainder binds before scaling a fractional coordinate", () => {
	const machine = milkMachine(
		compile(
			basic.replace(
				"zoom=zoom+rad;rot=rot+atan2(y,x);",
				"dx=2*x%2;dy=(2*x)%2;",
			),
		),
	);
	machine.frame(input(0, 1));
	const { dx, dy } = machine.pixel(0.75, 0.5, 0, 0);
	assert.equal(dx, 0);
	assert.equal(dy, 1);
});

test("stereo placement and joins stay in clip space through expansion", () => {
	const stereo = new Float32Array(1024);
	stereo[0] = -0.125;
	stereo[65] = 0.25;
	stereo[2] = 0.125;
	stereo[67] = -0.125;
	const points = new Float32Array(4);
	wavePoints(
		{ wave_x: 0.25, wave_y: 0.5 },
		2,
		stereo,
		2,
		0,
		800,
		400,
		points,
		true,
	);
	assert.deepEqual([...points], [-0.5625, -0.25, -0.4375, 0.125]);
	const curve = new Float32Array(6);
	assert.equal(smoothWave(points, 2, curve, 2, true), 3);
	// Each weighted term is accumulated in float precision before halving.
	assert.equal(curve[2], -0.4999999701976776);
	const out = new Float32Array(72);
	strokeMesh(curve, 3, [1, 1, 1, 1], false, false, 800, 400, out, true);
	assert.equal(out[0], Math.fround(-0.5625 - (1.5 * 3) / Math.sqrt(10) / 800));
	assert.equal(out[1], Math.fround(-0.25 + 1.5 / Math.sqrt(10) / 400));
});

test("fractional motion grid uses the preceding mesh and rejects invisible vectors", () => {
	const state = { mv_x: 3.2, mv_y: 48, mv_l: 3.5, mv_a: 1, mv_dx: 0, mv_dy: 0 };
	const mesh = new Float32Array([
		0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 1, 1, 1, 1,
	]);
	const lines = new Float32Array(600);
	assert.equal(motionLines(state, mesh, 1, 1, 960, 540, lines, true), 282);
	assert.equal(lines[0], Math.fround(0.25 / Math.fround(2.45)));
	assert.equal(lines[1], Math.fround(0.25 / 47.25));
	assert.equal(
		motionLines({ ...state, mv_a: 0.0009 }, mesh, 1, 1, 960, 540, lines, true),
		0,
	);
});

test("outer zoom rounding applies only to the matching pair of operands", () => {
	const base = Math.fround(0.998531);
	assert.equal(zoomPower(base, 1.0107800960540771), 0.9985151290893555);
	assert.equal(zoomPower(base, 1), base);
	assert.equal(zoomPower(2, 3), 8);
});

test("custom point powers round before driving large periodic phases", () => {
	const preset = compile(
		"[preset00]\n" +
			"wavecode_0_enabled=1\nwave_0_per_point1=x=pow(6.28318530718,21);y=sin(sample*x);\n",
	);
	const m = milkMachine(preset);
	m.frame({ time: 0, bass: 1, mid: 1, treb: 1 });
	const wave = preset.layers[0],
		v = m.layer(wave, 0);
	v.sample = 0.5;
	m.point(wave, v);
	assert.equal(v.x, Math.fround(Math.pow(Math.fround(6.28318530718), 21)));
	assert.ok(Math.abs(v.y - Math.sin(Math.fround(v.x * 0.5))) < 1e-6);
});

test("fixed circular and rotating strokes use clip space", () => {
	const pcm = new Float32Array(1024),
		stereo = new Float32Array(1024),
		pts = new Float32Array(1024);
	const state = { time: 0, wave_x: 0.5, wave_y: 0.5, wave_mystery: 0 };
	const count = prepareWave(pcm, stereo, 0, 1, 0, true);
	wavePoints(state, 0, stereo, count, 0, 800, 400, pts, true);
	assert.equal(pts[0], 0.25);
	assert.deepEqual(pts.slice(0, 2), pts.slice(count * 2 - 2, count * 2));
	stereo[1] = 0.5;
	wavePoints(state, 5, stereo, 480, 0, 800, 400, pts, true);
	assert.equal(pts[1], -0.25);
});

test("scalar warp lengths preserve direction while vector lengths stay unsigned", () => {
	const warp = (body) =>
		translate([{ number: 1, text: `shader_body { ${body} }` }], "warp");
	const scalar = warp("float2 a=uv-.5; ret=length(abs(a.x)-abs(a.y));");
	assert.doesNotMatch(scalar, /\blength\(/);
	assert.match(scalar, /abs\(\w+\.x\) - abs\(\w+\.y\)/);
	assert.match(
		warp("ret=length(abs(uv.x)-abs(aspect.x));"),
		/= \(abs\(sampleUV\.x\) - abs\(Params\[12\]\.x\)\)/,
	);
	assert.match(
		warp("ret=length(abs(aspect.xy)-abs(uv));"),
		/length\(abs\(Params\[12\]\.xy\) - abs\(sampleUV\)\)/,
	);
	assert.match(
		warp("ret=length(abs(uv)-abs(uv_orig));"),
		/length\(abs\(sampleUV\) - abs\(uv\)\)/,
	);
});

test("the texture power offset is grouped before accumulation", () => {
	const shader = (power) =>
		translate(
			[
				{
					number: 1,
					text: `shader_body { ret=GetBlur1(uv);ret+=pow(GetPixel(uv),${power});ret-=1; }`,
				},
			],
			"comp",
		);
	assert.match(shader("ret"), /\+ clamp\(pow\(.+\) - vec3\(1\.0\),/);
	assert.doesNotMatch(shader("ret.yzx"), /clamp\(pow\(/);
});

test("legacy angle and exponent rounding preserve quadrants and signs", () => {
	assert.equal(angleOf(0, -1), 3.141592502593994);
	assert.equal(angleOf(-0, -1), -3.141592502593994);
	assert.equal(
		angleOf(-1.1373631298435454, -0.4158432316560306),
		-1.9213186502456665,
	);
	const m = milkMachine(
		compile(
			"[preset00]\nper_frame_1=q1=pow(-0.6435012221336365,3);q2=pow(0.99,0.5);q3=pow(2,3);\n",
		),
	);
	const state = m.frame({ time: 0, bass: 1, mid: 1, treb: 1 });
	assert.equal(state.q1, -0.2664698660373688);
	assert.equal(state.q2, Math.fround(Math.sqrt(Math.fround(0.99))));
	assert.equal(state.q3, 8);
});
