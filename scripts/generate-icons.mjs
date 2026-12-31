import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const outDir = path.resolve("src-tauri", "icons");
fs.mkdirSync(outDir, { recursive: true });

// CRC32 table for valid PNG chunks
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter none
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", compressed),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

function blendPixel(buf, idx, r, g, b, a) {
  const srcA = a / 255;
  const dstA = buf[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  buf[idx] = Math.round((r * srcA + buf[idx] * dstA * (1 - srcA)) / outA);
  buf[idx + 1] = Math.round((g * srcA + buf[idx + 1] * dstA * (1 - srcA)) / outA);
  buf[idx + 2] = Math.round((b * srcA + buf[idx + 2] * dstA * (1 - srcA)) / outA);
  buf[idx + 3] = Math.round(outA * 255);
}

// Render Orbit Widgets rounded icon (dark plum tile + pink ringed planet)
function renderIconRgba(size) {
  const buf = Buffer.alloc(size * size * 4);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const radius = size * 0.22;
  const half = size * 0.48;
  const planetR = size * 0.22;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = Math.abs(x - cx) - (half - radius);
      const dy = Math.abs(y - cy) - (half - radius);
      const distRect =
        Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - radius;

      const idx = (y * size + x) * 4;
      if (distRect <= 0.7) {
        const edgeAlpha = Math.max(0, Math.min(1, 0.7 - distRect));
        const t = (x + y) / (2 * size);
        const bgR = Math.round(24 + t * 28);
        const bgG = Math.round(18 + t * 14);
        const bgB = Math.round(44 + t * 44);
        buf[idx] = bgR;
        buf[idx + 1] = bgG;
        buf[idx + 2] = bgB;
        buf[idx + 3] = Math.round(edgeAlpha * 255);

        // Soft top-right lavender glow
        const glow = Math.max(0, 1 - Math.hypot(x - size * 0.78, y - size * 0.22) / (size * 0.65));
        if (glow > 0) {
          blendPixel(buf, idx, 168, 118, 240, Math.round(glow * glow * 90 * edgeAlpha));
        }
      } else {
        continue;
      }

      // Back half of Saturn ring (above center)
      const rx = (x - cx) / (size * 0.37);
      const ry = (y - cy) / (size * 0.115);
      const ringDist = Math.abs(Math.hypot(rx, ry) - 1);
      const ringStroke = Math.max(0.08, 1.8 / (size * 0.18));

      const distPlanet = Math.hypot(x - cx, y - cy) - planetR;

      if (y < cy && ringDist < ringStroke) {
        const a = Math.max(0, Math.min(1, (ringStroke - ringDist) / (ringStroke * 0.55)));
        blendPixel(buf, idx, 245, 236, 255, Math.round(a * 220));
      }

      // Planet sphere
      if (distPlanet <= 0.75) {
        const a = Math.max(0, Math.min(1, 0.75 - distPlanet));
        const shade = Math.max(0, Math.min(1, 0.85 - (y - (cy - planetR)) / (planetR * 2.4)));
        const pr = Math.round(236 + shade * 18);
        const pg = Math.round(122 + shade * 34);
        const pb = Math.round(186 + shade * 24);
        blendPixel(buf, idx, pr, pg, pb, Math.round(a * 255));
      }

      // Front half of Saturn ring (below center)
      if (y >= cy && ringDist < ringStroke) {
        const a = Math.max(0, Math.min(1, (ringStroke - ringDist) / (ringStroke * 0.55)));
        blendPixel(buf, idx, 250, 242, 255, Math.round(a * 240));
      }
    }
  }
  return buf;
}

function encodeIco(pngEntries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // icon type
  header.writeUInt16LE(pngEntries.length, 4);

  const dir = Buffer.alloc(pngEntries.length * 16);
  let offset = 6 + dir.length;

  pngEntries.forEach((entry, i) => {
    const pos = i * 16;
    dir[pos] = entry.size >= 256 ? 0 : entry.size;
    dir[pos + 1] = entry.size >= 256 ? 0 : entry.size;
    dir[pos + 2] = 0;
    dir[pos + 3] = 0;
    dir.writeUInt16LE(1, pos + 4);
    dir.writeUInt16LE(32, pos + 6);
    dir.writeUInt32LE(entry.png.length, pos + 8);
    dir.writeUInt32LE(offset, pos + 12);
    offset += entry.png.length;
  });

  return Buffer.concat([header, dir, ...pngEntries.map((e) => e.png)]);
}

const png32 = encodePng(32, 32, renderIconRgba(32));
const png128 = encodePng(128, 128, renderIconRgba(128));
const png256 = encodePng(256, 256, renderIconRgba(256));
const ico = encodeIco([
  { size: 32, png: png32 },
  { size: 128, png: png128 },
  { size: 256, png: png256 },
]);

fs.writeFileSync(path.join(outDir, "32x32.png"), png32);
fs.writeFileSync(path.join(outDir, "128x128.png"), png128);
fs.writeFileSync(path.join(outDir, "128x128@2x.png"), png256);
fs.writeFileSync(path.join(outDir, "icon.png"), png256);
fs.writeFileSync(path.join(outDir, "icon.ico"), ico);

console.log("Generated Tauri icons in src-tauri/icons/");
