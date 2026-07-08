// Prozeduraler Textur-Generator: erzeugt kachelbare PNG-Texturen für die
// 3D-Szene (Asphalt, Wiese, Beton) nach public/textures/ – ohne Dependencies,
// deterministisch (fester Seed), damit der Output reproduzierbar ist.
//
//   npm run gen:textures
//
// PNG-Encoding von Hand (zlib aus Node), Rauschen als periodisches
// Value-Noise, damit alle Texturen nahtlos kacheln.

import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'textures');
mkdirSync(OUT_DIR, { recursive: true });

// ---------------------------------------------------------------- PNG-Writer

const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** RGB-Pixel (Uint8Array, 3 Byte/Pixel) als PNG speichern. */
function writePng(name, width, height, rgb) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // Bittiefe
  ihdr[9] = 2; // Farbtyp: Truecolor RGB
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 3)] = 0; // Filter: none
    rgb.subarray(y * width * 3, (y + 1) * width * 3).copy?.(raw, y * (1 + width * 3) + 1) ??
      raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (1 + width * 3) + 1);
  }
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  const path = join(OUT_DIR, name);
  writeFileSync(path, png);
  console.log(`  ${name}  ${width}x${height}  ${(png.length / 1024).toFixed(1)} kB`);
}

// ------------------------------------------------------- Rauschen & Helfer

/** Deterministischer Integer-Hash -> [0,1). */
function hash2(x, y, seed) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const smooth = (t) => t * t * (3 - 2 * t);

/** Periodisches Value-Noise: kachelt exakt bei u,v in [0,1). */
function pnoise(u, v, period, seed) {
  const x = u * period;
  const y = v * period;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smooth(x - x0);
  const fy = smooth(y - y0);
  const xa = ((x0 % period) + period) % period;
  const xb = (xa + 1) % period;
  const ya = ((y0 % period) + period) % period;
  const yb = (ya + 1) % period;
  const v00 = hash2(xa, ya, seed);
  const v10 = hash2(xb, ya, seed);
  const v01 = hash2(xa, yb, seed);
  const v11 = hash2(xb, yb, seed);
  return (
    v00 * (1 - fx) * (1 - fy) + v10 * fx * (1 - fy) + v01 * (1 - fx) * fy + v11 * fx * fy
  );
}

/** fraktales Rauschen (mehrere Oktaven), Ergebnis ~[0,1]. */
function fbm(u, v, basePeriod, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * pnoise(u, v, basePeriod << o, seed + o * 101);
    total += amp;
    amp *= 0.5;
  }
  return sum / total;
}

/** Mulberry32-PRNG für Streu-Elemente (Steinchen, Halme, Flecken). */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);

/** Pixel additiv einfärben (mit Torus-Wrap für nahtlose Kacheln). */
function blend(rgbBuf, size, x, y, dr, dg, db, alpha) {
  const xi = ((Math.round(x) % size) + size) % size;
  const yi = ((Math.round(y) % size) + size) % size;
  const i = (yi * size + xi) * 3;
  rgbBuf[i] = clamp255(rgbBuf[i] + dr * alpha);
  rgbBuf[i + 1] = clamp255(rgbBuf[i + 1] + dg * alpha);
  rgbBuf[i + 2] = clamp255(rgbBuf[i + 2] + db * alpha);
}

// ------------------------------------------------------------------ Asphalt

function genAsphalt(size = 512) {
  const px = new Uint8Array(size * size * 3);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      // große, weiche Flickigkeit + feine Körnung
      const patch = fbm(u, v, 4, 3, 11) - 0.5;
      const grain = fbm(u, v, 64, 3, 23) - 0.5;
      const micro = hash2(x, y, 7) - 0.5;
      let val = 106 + patch * 26 + grain * 38 + micro * 22;
      // dunkle Reparatur-/Teerflecken, weich und dezent
      const stain = fbm(u, v, 3, 3, 41);
      if (stain > 0.58) val -= (stain - 0.58) * 55;
      const i = (y * size + x) * 3;
      px[i] = clamp255(val * 0.99);
      px[i + 1] = clamp255(val);
      px[i + 2] = clamp255(val * 1.04);
    }
  }
  // helle Zuschlags-Steinchen + einzelne dunkle Poren
  const r = rng(1234);
  for (let n = 0; n < 2600; n++) {
    const x = r() * size;
    const y = r() * size;
    const b = 30 + r() * 60;
    blend(px, size, x, y, b, b, b * 0.95, 0.9);
    if (r() < 0.3) blend(px, size, x + 1, y, b, b, b * 0.95, 0.5);
  }
  for (let n = 0; n < 900; n++) {
    const x = r() * size;
    const y = r() * size;
    const d = -(20 + r() * 40);
    blend(px, size, x, y, d, d, d, 0.85);
  }
  writePng('asphalt.png', size, size, px);

  // Bump-Map: gleiche Körnung als Graustufen-Höhenbild
  const bump = new Uint8Array(size * size * 3);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const g = fbm(u, v, 64, 3, 23) * 0.7 + (hash2(x, y, 7) - 0.5) * 0.25 + 0.15;
      const val = clamp255(g * 255);
      const i = (y * size + x) * 3;
      bump[i] = bump[i + 1] = bump[i + 2] = val;
    }
  }
  writePng('asphalt_bump.png', size, size, bump);
}

// -------------------------------------------------------------------- Wiese

function genGrass(size = 512) {
  const px = new Uint8Array(size * size * 3);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      // Flecken zwischen sattem und gelblichem Grün
      const patch = fbm(u, v, 5, 3, 31);
      const fine = fbm(u, v, 48, 3, 57) - 0.5;
      const t = patch; // 0 = tiefgrün, 1 = hell/gelblich
      let rC = 88 + t * 52 + fine * 34;
      let gC = 118 + t * 44 + fine * 40;
      let bC = 58 + t * 22 + fine * 20;
      // vereinzelte erdige Stellen
      const dirt = fbm(u, v, 7, 2, 71);
      if (dirt > 0.66) {
        const k = Math.min((dirt - 0.66) * 4, 0.5);
        rC = rC * (1 - k) + 128 * k;
        gC = gC * (1 - k) + 106 * k;
        bC = bC * (1 - k) + 74 * k;
      }
      const i = (y * size + x) * 3;
      px[i] = clamp255(rC);
      px[i + 1] = clamp255(gC);
      px[i + 2] = clamp255(bC);
    }
  }
  // Grashalme: kurze, leicht schräge Striche (hell und dunkel)
  const r = rng(4321);
  for (let n = 0; n < 5200; n++) {
    const x0 = r() * size;
    const y0 = r() * size;
    const len = 3 + r() * 7;
    const slope = (r() - 0.5) * 0.9;
    const light = r() < 0.45;
    const dr = light ? 26 : -24;
    const dg = light ? 34 : -26;
    const db = light ? 12 : -16;
    for (let t = 0; t < len; t++) {
      blend(px, size, x0 + slope * t, y0 + t, dr, dg, db, 0.55 * (1 - t / len));
    }
  }
  // ein paar Gänseblümchen-Tupfer
  for (let n = 0; n < 60; n++) {
    const x = r() * size;
    const y = r() * size;
    blend(px, size, x, y, 140, 140, 120, 0.9);
    blend(px, size, x + 1, y, 120, 120, 100, 0.6);
    blend(px, size, x, y + 1, 120, 120, 100, 0.6);
  }
  writePng('grass.png', size, size, px);
}

// -------------------------------------------------------------------- Beton

/**
 * Heller, fast neutraler Beton – wird im Material mit der Hindernis-Farbe
 * multipliziert, damit farbige Hindernisse farbig bleiben.
 */
function genConcrete(size = 256) {
  const px = new Uint8Array(size * size * 3);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const patch = fbm(u, v, 4, 3, 91) - 0.5;
      const fine = fbm(u, v, 32, 3, 97) - 0.5;
      // vertikale Sinter-/Wasserstreifen
      const streak = (fbm(u, v * 0.08, 8, 2, 103) - 0.5) * (0.4 + 0.6 * fbm(u, v, 6, 2, 107));
      let val = 232 + patch * 22 + fine * 18 + streak * -26;
      const i = (y * size + x) * 3;
      px[i] = clamp255(val);
      px[i + 1] = clamp255(val);
      px[i + 2] = clamp255(val * 0.99);
    }
  }
  // Poren / Lunker
  const r = rng(777);
  for (let n = 0; n < 700; n++) {
    const x = r() * size;
    const y = r() * size;
    const d = -(18 + r() * 36);
    blend(px, size, x, y, d, d, d, 0.8);
    if (r() < 0.4) blend(px, size, x + 1, y, d, d, d, 0.4);
  }
  writePng('concrete.png', size, size, px);

  const bump = new Uint8Array(size * size * 3);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const g = fbm(u, v, 32, 3, 97) * 0.6 + 0.35;
      const val = clamp255(g * 255);
      const i = (y * size + x) * 3;
      bump[i] = bump[i + 1] = bump[i + 2] = val;
    }
  }
  writePng('concrete_bump.png', size, size, bump);
}

console.log('Generiere Texturen nach public/textures/ …');
genAsphalt();
genGrass();
genConcrete();
console.log('Fertig.');
