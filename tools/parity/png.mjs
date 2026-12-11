// SPDX-License-Identifier: AGPL-3.0-only
// A small PNG reader and writer for the parity tools, on node:zlib only. The reader takes the
// frames any host's capture writes: 8-bit greyscale, grey and alpha, RGB, RGBA or palette, not
// interlaced, every row filter. It returns top-down RGBA bytes. The writer writes 8-bit RGBA with
// filter 0 at zlib level 9, so the same pixels give the same bytes on the same Node.
import { deflateSync, inflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Decodes a PNG to { width, height, data } with data top-down RGBA bytes. */
export function decodePng(bytes) {
  const buf = Buffer.from(bytes);
  if (buf.length < 8 || !buf.subarray(0, 8).equals(SIGNATURE)) throw new Error('png: not a PNG');
  let pos = 8, ihdr = null, palette = null, trns = null;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos), type = buf.toString('latin1', pos + 4, pos + 8);
    if (pos + 12 + len > buf.length) throw new Error(`png: truncated ${type} chunk`);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (crc32(buf.subarray(pos + 4, pos + 8 + len)) !== buf.readUInt32BE(pos + 8 + len)) {
      throw new Error(`png: bad CRC in ${type}`);
    }
    if (type === 'IHDR') {
      ihdr = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], color: body[9],
        interlace: body[12] };
    } else if (type === 'PLTE') palette = body;
    else if (type === 'tRNS') trns = body;
    else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (!ihdr) throw new Error('png: no IHDR');
  const { width: w, height: h, depth, color, interlace } = ihdr;
  const ch = CHANNELS[color];
  if (depth !== 8 || !ch) throw new Error(`png: only 8-bit images are read (depth ${depth}, colour type ${color})`);
  if (interlace !== 0) throw new Error('png: interlaced images are not read');
  if (color === 3 && !palette) throw new Error('png: palette image without PLTE');
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * ch;
  if (raw.length < h * (stride + 1)) throw new Error('png: image data too short');
  const rows = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = rows.subarray(y * stride, (y + 1) * stride);
    const up = y > 0 ? rows.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? out[x - ch] : 0, b = up ? up[x] : 0, c = up && x >= ch ? up[x - ch] : 0;
      let v;
      switch (filter) {
        case 0: v = src[x]; break;
        case 1: v = src[x] + a; break;
        case 2: v = src[x] + b; break;
        case 3: v = src[x] + ((a + b) >> 1); break;
        case 4: {
          const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
          v = src[x] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default: throw new Error(`png: unknown row filter ${filter}`);
      }
      out[x] = v & 0xff;
    }
  }
  const data = new Uint8Array(w * h * 4);
  for (let i = 0, j = 0; i < w * h; i++, j += ch) {
    let r, g, b, a = 255;
    if (color === 0) { r = g = b = rows[j]; }
    else if (color === 4) { r = g = b = rows[j]; a = rows[j + 1]; }
    else if (color === 2) { r = rows[j]; g = rows[j + 1]; b = rows[j + 2]; }
    else if (color === 6) { r = rows[j]; g = rows[j + 1]; b = rows[j + 2]; a = rows[j + 3]; }
    else {
      const k = rows[j];
      if (3 * k + 2 >= palette.length) throw new Error(`png: palette index ${k} out of range`);
      r = palette[3 * k]; g = palette[3 * k + 1]; b = palette[3 * k + 2];
      if (trns && k < trns.length) a = trns[k];
    }
    data[4 * i] = r; data[4 * i + 1] = g; data[4 * i + 2] = b; data[4 * i + 3] = a;
  }
  return { width: w, height: h, data };
}

function chunk(type, body) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, crc]);
}

/** Encodes top-down RGBA bytes as an 8-bit RGBA PNG. */
export function encodePng(width, height, data) {
  if (data.length !== width * height * 4) throw new Error('png: data is not width x height RGBA');
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) {
    Buffer.from(data.buffer, data.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))]);
}
