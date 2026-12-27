// SPDX-License-Identifier: AGPL-3.0-only
import { pathToFileURL } from "node:url";
// node tools/shader/capture-corallo.mjs NEW_DIRECTORY IMPORTED_HTML
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

const dir = process.argv[2];
assert(
	dir && process.argv[3],
	"Supply a new output directory and imported HTML path",
);
await mkdir(dir);
const browser = await chromium.launch({
	args: process.platform === "darwin" ? ["--use-angle=metal"] : [],
});
try {
	const page = await browser.newPage();
	page.on("pageerror", (error) => console.error(error));
	await page.goto(pathToFileURL(process.argv[3]).href);
	const png = (n) =>
		page.evaluate((count) => {
			while (frame < count) step();
			const canvas = document.querySelector("canvas");
			const gl = canvas.getContext("webgl2");
			if (gl.isContextLost() || gl.getError())
				throw Error("Corallo render failed");
			return canvas.toDataURL().split(",")[1];
		}, n);
	let first;
	for (const n of [60, 480, 1200]) {
		const data = await png(n);
		first ??= data;
		await writeFile(
			join(dir, "frame-" + n + ".png"),
			Buffer.from(data, "base64"),
		);
	}
	await page.click("#reset");
	if ((await png(60)) !== first) throw Error("Reset changed frame 60");
	// Feed to the pinned upstream renderer with AUDIO=... FPS=60.
	const pcm = await page.evaluate(() => {
		const bytes = new Uint8Array(44100 * 20 * 8);
		const view = new DataView(bytes.buffer);
		for (let i = 0; i < 44100 * 20; i++) {
			view.setFloat32(i * 8, coralloSample(i, 0), true);
			view.setFloat32(i * 8 + 4, coralloSample(i, 1), true);
		}
		let binary = "";
		for (let i = 0; i < bytes.length; i += 8192)
			binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
		return btoa(binary);
	});
	await writeFile(join(dir, "stereo.f32"), Buffer.from(pcm, "base64"));
	console.log(browser.version(), "reset replay matched frame 60");
} finally {
	await browser.close();
}
