/**
 * Generates the PWA raster icons (PNG) without any native dependencies.
 * The design is simple geometry — full-bleed background, centered die face —
 * rendered with 4x4 supersampling for antialiasing and encoded as PNG using
 * only node:zlib. Run: node scripts/gen-icons.mjs
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(here, '..', 'public', 'icons');

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let crc = -1;
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buf[i]) & 0xff];
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(size, pixelAt) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  let offset = 0;
  for (let y = 0; y < size; y++) {
    raw[offset++] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixelAt(x, y);
      raw[offset++] = r;
      raw[offset++] = g;
      raw[offset++] = b;
      raw[offset++] = a;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Palette: deep indigo felt, ivory die, dark pips.
const BG = [38, 50, 86];
const DIE = [245, 242, 232];
const PIP = [30, 32, 44];

function shapeAt(nx, ny) {
  // normalized coords in [-1, 1]; die is a rounded square, three pips diagonal
  const inDie = Math.abs(nx) < 0.62 && Math.abs(ny) < 0.62;
  if (!inDie) return BG;
  const pipAt = (px, py) => (nx - px) ** 2 + (ny - py) ** 2 < 0.1 ** 2;
  if (pipAt(-0.3, -0.3) || pipAt(0, 0) || pipAt(0.3, 0.3)) return PIP;
  return DIE;
}

function makeIcon(size) {
  const S = 4; // supersampling
  return encodePng(size, (x, y) => {
    let r = 0, g = 0, b = 0;
    for (let sy = 0; sy < S; sy++) {
      for (let sx = 0; sx < S; sx++) {
        const nx = ((x + (sx + 0.5) / S) / size) * 2 - 1;
        const ny = ((y + (sy + 0.5) / S) / size) * 2 - 1;
        const [pr, pg, pb] = shapeAt(nx, ny);
        r += pr; g += pg; b += pb;
      }
    }
    const n = S * S;
    return [Math.round(r / n), Math.round(g / n), Math.round(b / n), 255];
  });
}

mkdirSync(outDir, { recursive: true });
for (const [name, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]]) {
  writeFileSync(join(outDir, name), makeIcon(size));
  console.log(`wrote ${name} (${size}x${size})`);
}
