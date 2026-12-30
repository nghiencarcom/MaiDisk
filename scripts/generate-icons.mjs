import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function renderIconRGBA(size) {
  const buf = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const rOuter = size * 0.38;
  const rInner = size * 0.14;
  const corner = size * 0.22;
  const pad = size * 0.04;

  function sdRoundedBox(px, py, hw, hh, r) {
    const qx = Math.abs(px) - hw + r;
    const qy = Math.abs(py) - hh + r;
    const ox = Math.max(qx, 0);
    const oy = Math.max(qy, 0);
    return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5 - cx;
      const py = y + 0.5 - cy;
      const dBox = sdRoundedBox(px, py, cx - pad, cy - pad, corner);
      const boxAlpha = Math.max(0, Math.min(1, 0.5 - dBox));

      if (boxAlpha <= 0) continue;

      // Deep slate background gradient
      const t = (y / size) * 0.6 + (x / size) * 0.4;
      let r = 15 + t * 18;
      let g = 23 + t * 28;
      let b = 42 + t * 44;
      let a = boxAlpha;

      // Subtle inner border glow
      if (dBox > -size * 0.035 && dBox < -size * 0.005) {
        r = r * 0.6 + 56 * 0.4;
        g = g * 0.6 + 189 * 0.4;
        b = b * 0.6 + 248 * 0.4;
      }

      // Disk platter ring with 3 distinct partition slices
      const dist = Math.hypot(px, py);
      const dRing = Math.max(dist - rOuter, rInner - dist);
      const ringAlpha = Math.max(0, Math.min(1, 0.5 - dRing));

      if (ringAlpha > 0) {
        let angle = Math.atan2(py, px); // -PI..PI
        if (angle < 0) angle += Math.PI * 2;
        const deg = (angle * 180) / Math.PI;

        // Small gap between partition arcs
        const isGap =
          Math.abs(deg - 0) < 4 ||
          Math.abs(deg - 360) < 4 ||
          Math.abs(deg - 210) < 4 ||
          Math.abs(deg - 305) < 4;

        if (!isGap) {
          let sr, sg, sb;
          if (deg < 210) {
            // Sky blue main partition
            const gt = deg / 210;
            sr = 14 + gt * 42;
            sg = 165 + gt * 24;
            sb = 233 + gt * 15;
          } else if (deg < 305) {
            // Emerald second partition
            sr = 16;
            sg = 185;
            sb = 129;
          } else {
            // Amber/indigo third partition
            sr = 139;
            sg = 92;
            sb = 246;
          }
          // Subtle inner shading
          const shade = 0.88 + 0.18 * ((dist - rInner) / Math.max(1, rOuter - rInner));
          r = r * (1 - ringAlpha) + Math.min(255, sr * shade) * ringAlpha;
          g = g * (1 - ringAlpha) + Math.min(255, sg * shade) * ringAlpha;
          b = b * (1 - ringAlpha) + Math.min(255, sb * shade) * ringAlpha;
        }
      }

      // Center hub dot
      const hubR = size * 0.06;
      const hubAlpha = Math.max(0, Math.min(1, 0.5 - (dist - hubR)));
      if (hubAlpha > 0) {
        r = r * (1 - hubAlpha) + 226 * hubAlpha;
        g = g * (1 - hubAlpha) + 232 * hubAlpha;
        b = b * (1 - hubAlpha) + 240 * hubAlpha;
      }

      const idx = (y * size + x) * 4;
      buf[idx] = Math.round(r);
      buf[idx + 1] = Math.round(g);
      buf[idx + 2] = Math.round(b);
      buf[idx + 3] = Math.round(a * 255);
    }
  }
  return buf;
}

function encodePNG(size, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function buildICO(pngEntries) {
  // Windows ICO supporting embedded PNGs (Vista+)
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(pngEntries.length, 4);

  const dir = Buffer.alloc(16 * pngEntries.length);
  let offset = 6 + dir.length;

  pngEntries.forEach(({ size, data }, i) => {
    const base = i * 16;
    dir[base] = size >= 256 ? 0 : size;
    dir[base + 1] = size >= 256 ? 0 : size;
    dir[base + 2] = 0; // colors
    dir[base + 3] = 0; // reserved
    dir.writeUInt16LE(1, base + 4); // planes
    dir.writeUInt16LE(32, base + 6); // bpp
    dir.writeUInt32LE(data.length, base + 8);
    dir.writeUInt32LE(offset, base + 12);
    offset += data.length;
  });

  return Buffer.concat([header, dir, ...pngEntries.map((e) => e.data)]);
}

const outDir = path.resolve("src-tauri/icons");
fs.mkdirSync(outDir, { recursive: true });

const png16 = encodePNG(16, renderIconRGBA(16));
const png32 = encodePNG(32, renderIconRGBA(32));
const png48 = encodePNG(48, renderIconRGBA(48));
const png128 = encodePNG(128, renderIconRGBA(128));
const png256 = encodePNG(256, renderIconRGBA(256));

fs.writeFileSync(path.join(outDir, "32x32.png"), png32);
fs.writeFileSync(path.join(outDir, "128x128.png"), png128);
fs.writeFileSync(path.join(outDir, "128x128@2x.png"), png256);
fs.writeFileSync(path.join(outDir, "icon.png"), png256);
fs.writeFileSync(
  path.join(outDir, "icon.ico"),
  buildICO([
    { size: 16, data: png16 },
    { size: 32, data: png32 },
    { size: 48, data: png48 },
    { size: 256, data: png256 },
  ])
);

console.log("Generated Mai Disk icons in", outDir);
