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
    raw[y * stride] = 0;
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

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * clamp01(t);
const smoothstep = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

// Smooth superellipse squircle (continuous Apple/Win11 curvature)
function sdSquircle(x, y, half, power) {
  const ax = Math.abs(x) / half;
  const ay = Math.abs(y) / half;
  const k = Math.pow(Math.pow(ax, power) + Math.pow(ay, power), 1 / power);
  return (k - 1) * half;
}

// Horizontal capsule centered at (cx, cy) with spine half-length hl and radius r
function sdCapsuleH(x, y, cx, cy, hl, r) {
  const px = Math.max(Math.abs(x - cx) - hl, 0);
  const py = y - cy;
  return Math.hypot(px, py) - r;
}

function sdCircle(x, y, cx, cy, r) {
  return Math.hypot(x - cx, y - cy) - r;
}

function over(dst, sr, sg, sb, sa) {
  if (sa <= 0) return;
  const inv = 1 - sa;
  const outA = sa + dst[3] * inv;
  if (outA <= 0) return;
  dst[0] = (sr * sa + dst[0] * dst[3] * inv) / outA;
  dst[1] = (sg * sa + dst[1] * dst[3] * inv) / outA;
  dst[2] = (sb * sa + dst[2] * dst[3] * inv) / outA;
  dst[3] = outA;
}

// Evaluate Sela Notch icon at normalized coordinate (nx, ny) in [-1, 1]
// Deep Obsidian Glass squircle + razor-crisp interlocking Dynamic-Pill "S" emblem
function sampleSelaIcon(nx, ny, aa, isSmall) {
  const col = [0, 0, 0, 0];

  // Outer squircle — fuller fill on tiny tray icons so it looks substantial next to OS icons
  const tileHalf = isSmall ? 0.94 : 0.915;
  const dTile = sdSquircle(nx, ny, tileHalf, 4.9);
  const tileAlpha = 1 - smoothstep(-aa, aa, dTile);
  if (tileAlpha <= 0) return col;

  // Deep Obsidian Graphite base gradient (rich dark charcoal-slate, matches app's Obsidian theme)
  const gradT = clamp01((nx * 0.25 + ny * 0.75 + 1) * 0.5);
  let bgR = lerp(0.082, 0.026, gradT);
  let bgG = lerp(0.102, 0.034, gradT);
  let bgB = lerp(0.148, 0.056, gradT);

  // Tight focused ambient cobalt/sky glow radiating behind the emblem
  const glowCenter = Math.exp(-((nx - 0.04) ** 2 * 2.5 + (ny + 0.16) ** 2 * 3.1));
  bgR += glowCenter * 0.032;
  bgG += glowCenter * 0.105;
  bgB += glowCenter * 0.235;

  const glowLower = Math.exp(-((nx + 0.2) ** 2 * 3.2 + (ny - 0.24) ** 2 * 3.4));
  bgR += glowLower * 0.022;
  bgG += glowLower * 0.075;
  bgB += glowLower * 0.195;

  // Subtle top glass sheen (restrained, crisp)
  const sheenMask = smoothstep(-0.08, -0.84, ny) * smoothstep(1.05, 0.15, Math.abs(nx));
  bgR += sheenMask * 0.032;
  bgG += sheenMask * 0.038;
  bgB += sheenMask * 0.052;

  over(col, clamp01(bgR), clamp01(bgG), clamp01(bgB), tileAlpha);

  // Razor-thin specular inner glass rim (crisp 1.5px stroke, NOT pillowy!)
  const rimT = isSmall ? 0.048 : 0.022;
  const rimOuter = 1 - smoothstep(-aa, aa, dTile);
  const rimInner = smoothstep(-rimT - aa, -rimT + aa, dTile);
  const rimStroke = rimOuter * rimInner;
  if (rimStroke > 0) {
    const topLight = smoothstep(0.3, -0.9, ny);
    const botLight = smoothstep(-0.1, 0.92, ny);
    const rimA = (0.11 + topLight * 0.28 + botLight * 0.08) * rimStroke;
    const rimR = lerp(0.58, 0.96, topLight);
    const rimG = lerp(0.76, 0.98, topLight);
    const rimB = 1.0;
    over(col, rimR, rimG, rimB, rimA);
  }

  // --- Sela Notch Foreground Emblem ---
  // Bold geometric interlocking Dynamic-Notch capsules + live indicator dots forming an iconic "S"
  const r = isSmall ? 0.132 : 0.124;
  const rowY = isSmall ? 0.23 : 0.22;
  const dotX = isSmall ? 0.42 : 0.41;
  const pillX = isSmall ? 0.165 : 0.165;
  const pillHL = isSmall ? 0.25 : 0.245;

  // Top row: Electric Cyan Live Dot (left) + Crisp Ice-White Dynamic Pill (right)
  const dDotTop = sdCircle(nx, ny, -dotX, -rowY, r);
  const dPillTop = sdCapsuleH(nx, ny, pillX, -rowY, pillHL, r);

  // Bottom row: Vivid Electric Sky-Blue Dynamic Pill (left) + Crisp Ice-White Live Dot (right)
  const dPillBot = sdCapsuleH(nx, ny, -pillX, rowY, pillHL, r);
  const dDotBot = sdCircle(nx, ny, dotX, rowY, r);

  // Tight luminous halos behind the colored sky/blue marks
  const cyanHalo = Math.exp(-Math.max(0, dDotTop + 0.03) * 6.5);
  over(col, 0.22, 0.74, 0.98, cyanHalo * 0.28 * tileAlpha);

  const blueHalo = Math.exp(-Math.max(0, dPillBot + 0.03) * 5.6);
  over(col, 0.23, 0.52, 0.98, blueHalo * 0.28 * tileAlpha);

  // Crisp subtle drop shadow underneath emblem for floating glass elevation
  if (!isSmall) {
    const shOff = 0.034;
    const dSh = Math.min(
      sdCircle(nx, ny - shOff, -dotX, -rowY, r),
      sdCapsuleH(nx, ny - shOff, pillX, -rowY, pillHL, r),
      sdCapsuleH(nx, ny - shOff, -pillX, rowY, pillHL, r),
      sdCircle(nx, ny - shOff, dotX, rowY, r)
    );
    const shAlpha = (1 - smoothstep(-0.015, 0.07, dSh)) * 0.44 * tileAlpha;
    over(col, 0.008, 0.012, 0.025, shAlpha);
  }

  // 1) Top-left Electric Sky-Cyan Live Dot (unified satin glass material)
  const aDotTop = (1 - smoothstep(-aa, aa, dDotTop)) * tileAlpha;
  if (aDotTop > 0) {
    const shade = clamp01((ny - (-rowY - r)) / (r * 2));
    const topGloss = smoothstep(0.36, 0.0, shade) * 0.16;
    const cr = clamp01(lerp(0.42, 0.1, shade) + topGloss);
    const cg = clamp01(lerp(0.88, 0.64, shade) + topGloss);
    const cb = clamp01(lerp(1.0, 0.96, shade) + topGloss * 0.4);
    over(col, cr, cg, cb, aDotTop);
  }

  // 2) Top-right Pure Crisp White Dynamic Pill
  const aPillTop = (1 - smoothstep(-aa, aa, dPillTop)) * tileAlpha;
  if (aPillTop > 0) {
    const shade = clamp01((ny - (-rowY - r)) / (r * 2));
    const pr = lerp(1.0, 0.87, shade);
    const pg = lerp(1.0, 0.92, shade);
    const pb = lerp(1.0, 0.99, shade * 0.85);
    over(col, pr, pg, pb, aPillTop);
  }

  // 3) Bottom-left Electric Sky-to-Cobalt Dynamic Pill
  const aPillBot = (1 - smoothstep(-aa, aa, dPillBot)) * tileAlpha;
  if (aPillBot > 0) {
    const shade = clamp01((ny - (rowY - r)) / (r * 2));
    const horiz = clamp01((nx + 0.54) / 0.72);
    const br = lerp(0.34, 0.15, shade * 0.55 + horiz * 0.45);
    const bg = lerp(0.78, 0.46, shade * 0.6 + horiz * 0.4);
    const bb = lerp(1.0, 0.96, shade * 0.45 + horiz * 0.25);
    const topGloss = smoothstep(0.34, 0.0, shade) * 0.15;
    over(
      col,
      clamp01(br + topGloss),
      clamp01(bg + topGloss),
      clamp01(bb + topGloss * 0.5),
      aPillBot
    );
  }

  // 4) Bottom-right Pure Crisp White Live Dot
  const aDotBot = (1 - smoothstep(-aa, aa, dDotBot)) * tileAlpha;
  if (aDotBot > 0) {
    const shade = clamp01((ny - (rowY - r)) / (r * 2));
    const dr = lerp(1.0, 0.84, shade);
    const dg = lerp(1.0, 0.9, shade);
    const db = lerp(1.0, 0.98, shade);
    over(col, dr, dg, db, aDotBot);
  }

  return col;
}

// Stratified supersampling with tight SDF edge width -> razor-sharp at 16px, 32px, AND 256px!
function renderIconRgba(size) {
  const buf = Buffer.alloc(size * size * 4);
  const isSmall = size <= 32;
  const ss = size <= 48 ? 6 : 4;
  const invSS = 1 / ss;
  // Tiny sub-pixel SDF ramp so MSAA does the anti-aliasing cleanly without blurring small icons
  const aa = 0.55 / size;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let ar = 0;
      let ag = 0;
      let ab = 0;
      let aaSum = 0;

      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const px = x + (sx + 0.5) * invSS;
          const py = y + (sy + 0.5) * invSS;
          const nx = (px / size) * 2 - 1;
          const ny = (py / size) * 2 - 1;
          const s = sampleSelaIcon(nx, ny, aa, isSmall);
          ar += s[0] * s[3];
          ag += s[1] * s[3];
          ab += s[2] * s[3];
          aaSum += s[3];
        }
      }

      const samples = ss * ss;
      const outA = aaSum / samples;
      const idx = (y * size + x) * 4;
      if (outA > 0.0005) {
        buf[idx] = Math.round(clamp01(ar / aaSum) * 255);
        buf[idx + 1] = Math.round(clamp01(ag / aaSum) * 255);
        buf[idx + 2] = Math.round(clamp01(ab / aaSum) * 255);
        buf[idx + 3] = Math.round(clamp01(outA) * 255);
      }
    }
  }
  return buf;
}

function encodeIco(pngEntries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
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

const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const pngBySize = new Map();
for (const sz of icoSizes) {
  pngBySize.set(sz, encodePng(sz, sz, renderIconRgba(sz)));
}

const ico = encodeIco(icoSizes.map((size) => ({ size, png: pngBySize.get(size) })));

fs.writeFileSync(path.join(outDir, "32x32.png"), pngBySize.get(32));
fs.writeFileSync(path.join(outDir, "128x128.png"), pngBySize.get(128));
fs.writeFileSync(path.join(outDir, "128x128@2x.png"), pngBySize.get(256));
fs.writeFileSync(path.join(outDir, "icon.png"), pngBySize.get(256));
fs.writeFileSync(path.join(outDir, "icon.ico"), ico);

// Crisp 256x256 PNG in docs/logo.png for README showcase
const docsDir = path.resolve("docs");
fs.mkdirSync(docsDir, { recursive: true });
fs.writeFileSync(path.join(docsDir, "logo.png"), pngBySize.get(256));

console.log("Generated razor-sharp Sela Notch icons in src-tauri/icons/ and docs/logo.png");
