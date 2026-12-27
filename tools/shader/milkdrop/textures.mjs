// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

// Decode only referenced files. Embedding RGBA keeps file previews synchronous
// and independent of browser file permissions and image loading order.
const decoder = `
from PIL import Image
import sys, struct
with Image.open(sys.argv[1], formats=["PNG","JPEG","BMP"]) as im:
    if max(im.size)>2048 or im.width*im.height>int(sys.argv[2]):
        raise ValueError("texture pixel budget exceeded")
    sys.stdout.buffer.write(struct.pack(">II", *im.size))
    sys.stdout.buffer.write(im.convert("RGBA").tobytes())
`;

export function textureLibrary(directory) {
	const images = Object.create(null);
	let remaining = 4194304;
	function resolve(name) {
		if (!directory || !/^\w+$/.test(name)) return;
		if (images[name]) return images[name];
		const matches = readdirSync(directory).filter(
			(file) =>
				/\.(png|jpe?g|bmp)$/i.test(file) &&
				file.split(".").slice(0, -1).join(".").toLowerCase() ===
					name.toLowerCase(),
		);
		if (!matches.length) return;
		if (matches.length !== 1) throw Error("ambiguous texture " + name);
		const file = join(directory, matches[0]);
		const stat = lstatSync(file);
		if (!stat.isFile() || stat.size > 16 * 1024 * 1024)
			throw Error("invalid texture " + name);
		const raw = execFileSync(
			"python3",
			["-c", decoder, file, String(remaining)],
			{ timeout: 5000, maxBuffer: remaining * 4 + 8 },
		);
		const width = raw.readUInt32BE(0),
			height = raw.readUInt32BE(4);
		remaining -= width * height;
		return (images[name] = {
			width,
			height,
			rgba: raw.subarray(8).toString("base64"),
		});
	}
	return { images, resolve };
}
