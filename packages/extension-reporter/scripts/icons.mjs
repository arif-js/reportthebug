// Draws the extension icons as PNG files with no image library: a rounded indigo square with a
// white exclamation mark. Usage: node scripts/icons.mjs <out dir>
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x + 0.5, y + 0.5, size);
      const i = y * (size * 4 + 1) + 1 + x * 4;
      raw[i] = r; raw[i + 1] = g; raw[i + 2] = b; raw[i + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function inRoundRect(x, y, x0, y0, x1, y1, r) {
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}
const out = process.argv[2] ?? 'icons';
mkdirSync(out, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  const s = size;
  writeFileSync(
    join(out, `icon-${size}.png`),
    png(size, (x, y) => {
      if (!inRoundRect(x, y, 0, 0, s, s, s * 0.22)) return [0, 0, 0, 0];
      // Exclamation mark: a rounded bar with a dot under it.
      const half = s * 0.085;
      const bar = inRoundRect(x, y, s / 2 - half, s * 0.2, s / 2 + half, s * 0.6, half);
      const dot = (x - s / 2) ** 2 + (y - s * 0.75) ** 2 <= (s * 0.095) ** 2;
      if (bar || dot) return [255, 255, 255, 255];
      return [79, 70, 229, 255];
    }),
  );
}
console.log(`icons written to ${out}`);
