'use strict';
/**
 * tools/make-icons.js — Sıfır bağımlılık PNG ikon üreticisi.
 *
 * public/icon.svg (64x64 viewBox) çizimini yeniden render eder ve PWA/iOS için
 * gereken PNG'leri üretir. Node'un yerleşik `zlib` modülünü kullanır; hiçbir
 * npm paketi veya sistem aracı (rsvg-convert/ImageMagick) gerekmez.
 *
 *   node tools/make-icons.js            # tüm boyutları üret
 *   node tools/make-icons.js --check    # dosyalar var mı, bozuk mu? (CI/test)
 *
 * Çıktılar (public/):
 *   apple-touch-icon.png    180x180  tam kare, opak (iOS kendi maskesini uygular)
 *   icon-192.png            192x192  manifest
 *   icon-512.png            512x512  manifest
 *   icon-maskable-512.png   512x512  manifest (purpose: maskable, %80 güvenli alan)
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT_DIR = path.join(__dirname, '..', 'public');
const VB = 64;                       // icon.svg viewBox boyutu

/* ------------------------------ renk ------------------------------- */

const BG = [0x0b, 0x0e, 0x13];       // #0b0e13
// icon.svg gradyanı: #2f9bff → #1156b0 (çapraz)
const GRAD_A = [0x2f, 0x9b, 0xff];
const GRAD_B = [0x11, 0x56, 0xb0];

/* --------------------------- SDF yardımcıları ---------------------- */
/* Tüm geometri SVG birimi (0..64) cinsinden; pozitif = yüzeyden dışarı. */

function sdRoundRect(px, py, x0, y0, x1, y1, r) {
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const hx = (x1 - x0) / 2 - r, hy = (y1 - y0) / 2 - r;
  const dx = Math.abs(px - cx) - hx;
  const dy = Math.abs(py - cy) - hy;
  const ax = Math.max(dx, 0), ay = Math.max(dy, 0);
  return Math.min(Math.max(dx, dy), 0) + Math.hypot(ax, ay) - r;
}

function sdCircle(px, py, cx, cy, r) {
  return Math.hypot(px - cx, py - cy) - r;
}

/** Yuvarlak uçlu doğru parçası (kapsül) SDF'i. */
function sdSegment(px, py, ax, ay, bx, by, halfWidth) {
  const vx = bx - ax, vy = by - ay;
  const wx = px - ax, wy = py - ay;
  const len2 = vx * vx + vy * vy;
  let t = len2 > 0 ? (wx * vx + wy * vy) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(wx - vx * t, wy - vy * t) - halfWidth;
}

/** Çapraz lineer gradyan (t: 0..1) — icon.svg'deki gradyan rengine karşılık gelir. */
function gradientAt(px, py, gx0, gy0, gx1, gy1) {
  const vx = gx1 - gx0, vy = gy1 - gy0;
  const len2 = vx * vx + vy * vy || 1;
  let t = ((px - gx0) * vx + (py - gy0) * vy) / len2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return [
    GRAD_A[0] + (GRAD_B[0] - GRAD_A[0]) * t,
    GRAD_A[1] + (GRAD_B[1] - GRAD_A[1]) * t,
    GRAD_A[2] + (GRAD_B[2] - GRAD_A[2]) * t
  ];
}

/* ---------------------------- ikon çizimi -------------------------- */

/**
 * icon.svg'in 64x64 viewBox çizimini yeniden render eder.
 * @param {number} size   çıktı piksel boyutu
 * @param {object} opts   { fullBleed, contentScale }
 *   fullBleed    → arka plan tam kare (rx=0); iOS apple-touch-icon kendi maskesini uygular
 *   contentScale → içeriği merkezden küçültür (maskable güvenli alan için 0.8)
 */
function renderIcon(size, opts = {}) {
  const fullBleed = !!opts.fullBleed;
  const k = opts.contentScale || 1;                 // içerik ölçeği
  const px = size / VB;                             // SVG birimi → piksel
  const SS = 3;                                     // sürelendirme: 3x3 alt örnek
  const map = (v) => VB / 2 + (v - VB / 2) * k;    // merkeze göre ölçekle

  const buf = Buffer.alloc(size * size * 4);
  const gx0 = map(10), gy0 = map(14), gx1 = map(54), gy1 = map(52);   // gradyan karesi

  // şekiller (SVG birimi)
  const tvX0 = map(10), tvY0 = map(14), tvX1 = map(54), tvY1 = map(44);
  const tvR = map(4) * k;
  const stroke = 3.5 * k;                           // icon.svg stroke-width
  const innerR = Math.max(0.5, tvR - stroke);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let covBg = 0, covInk = 0;
      let ir = 0, ig = 0, ib = 0;

      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const ux = (x + (sx + 0.5) / SS) / px;
          const uy = (y + (sy + 0.5) / SS) / px;

          if (fullBleed || sdRoundRect(ux, uy, 0, 0, VB, VB, 14) < 0) covBg += 1;

          // mürekkep (gradyan dolgusu): TV çerçevesi + ayak + taban + daire
          let ink = false;
          const dOuter = sdRoundRect(ux, uy, tvX0, tvY0, tvX1, tvY1, tvR);
          const dInner = sdRoundRect(ux, uy, tvX0 + stroke, tvY0 + stroke, tvX1 - stroke, tvY1 - stroke, innerR);
          if (dOuter < 0 && dInner >= 0) ink = true;                       // çerçeve
          if (sdSegment(ux, uy, map(24), map(52), map(40), map(52), stroke / 2) < 0) ink = true;
          if (sdSegment(ux, uy, map(32), map(44), map(32), map(52), stroke / 2) < 0) ink = true;
          if (sdCircle(ux, uy, map(32), map(29), map(5) * k) < 0) ink = true;

          if (ink) {
            covInk += 1;
            const c = gradientAt(ux, uy, gx0, gy0, gx1, gy1);
            ir += c[0]; ig += c[1]; ib += c[2];
          }
        }
      }

      const n = SS * SS;
      // arka plan (opak) → mürekkep alpha blend
      let r = BG[0], g = BG[1], b = BG[2];
      if (covInk > 0) {
        const a = covInk / n;
        r = r * (1 - a) + (ir / covInk) * a;
        g = g * (1 - a) + (ig / covInk) * a;
        b = b * (1 - a) + (ib / covInk) * a;
      }

      const i = (y * size + x) * 4;
      buf[i] = Math.round(r);
      buf[i + 1] = Math.round(g);
      buf[i + 2] = Math.round(b);
      buf[i + 3] = 255;
    }
  }
  return { width: size, height: size, data: buf };
}
/* ---------------------------- PNG encoder -------------------------- */
/* RGBA8, filtersiz — Node'un yerleşik zlib'i ile; harici bağımlılık yok. */

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePNG({ width, height, data }) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;    // bit derinliği
  ihdr[9] = 6;    // renk tipi: RGBA
  ihdr[10] = 0;   // sıkıştırma
  ihdr[11] = 0;   // filtre
  ihdr[12] = 0;   // interlace

  // Her tarama satırının başına filter byte (0 = None)
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    data.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }

  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

/* ------------------------------ hedefler --------------------------- */

const TARGETS = [
  { file: 'apple-touch-icon.png', size: 180, fullBleed: true },
  { file: 'icon-192.png', size: 192, fullBleed: false },
  { file: 'icon-512.png', size: 512, fullBleed: false },
  { file: 'icon-maskable-512.png', size: 512, fullBleed: true, contentScale: 0.8 }
];

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Üretilmiş PNG'leri doğrular: imza + IHDR boyutu. */
function checkOnly() {
  let bad = 0;
  for (const t of TARGETS) {
    const f = path.join(OUT_DIR, t.file);
    if (!fs.existsSync(f)) { console.log(`  EKSIK   ${t.file}`); bad++; continue; }
    const buf = fs.readFileSync(f);
    const sigOk = buf.slice(0, 8).equals(PNG_SIG);
    const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
    const ok = sigOk && w === t.size && h === t.size;
    console.log(`  ${ok ? 'OK     ' : 'BOZUK  '} ${t.file} (${w}x${h}, ${buf.length} bayt)`);
    if (!ok) bad++;
  }
  if (bad) { console.log(`\n${bad} dosya eksik/bozuk — "node tools/make-icons.js" ile üretin.`); }
  process.exit(bad ? 1 : 0);
}

function main() {
  if (process.argv.includes('--check')) return checkOnly();
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });
  console.log('İkonlar üretiliyor (public/icon.svg referans alınarak):');
  for (const t of TARGETS) {
    const t0 = Date.now();
    const img = renderIcon(t.size, { fullBleed: t.fullBleed, contentScale: t.contentScale });
    const png = encodePNG(img);
    fs.writeFileSync(path.join(OUT_DIR, t.file), png);
    console.log(`  ${t.file.padEnd(24)} ${t.size}x${t.size}  ${String(png.length).padStart(7)} bayt  (${Date.now() - t0} ms)`);
  }
  console.log('Tamam.');
}

main();
