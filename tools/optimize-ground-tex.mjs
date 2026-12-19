import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

/**
 * Task 32: 7 ground detail textures for Tam Lo (`docs/models-src/tamlotrangtri/tl-tex-*.png`, 2048x2048 seamless,
 * each with a small white translucent star watermark in the bottom-right corner).
 * Steps per texture: paint the watermark out (copy a patch from a far-away part of the same tile, colour-matched to the
 * ring around the star and feathered; the tile edges are not touched so it stays seamless), downscale to 1024x1024,
 * write `public/tamlo/tex/<name>.webp` (<= 300 KB) and print the mean linear RGB (the shader divides by it so the detail
 * layer only adds contrast and never shifts the map colours).
 *
 * Usage: node tools/optimize-ground-tex.mjs
 */

const SRC_DIR = 'docs/models-src/tamlotrangtri';
const DST_DIR = 'public/tamlo/tex';
const SIZE = 1024;
const MAX_BYTES = 300 * 1024;
const TEXTURES = [
  { key: 'co', src: 'tl-tex-co.png' },
  { key: 'rung', src: 'tl-tex-rung.png' },
  { key: 'duong', src: 'tl-tex-duong.png' },
  { key: 'daLat', src: 'tl-tex-da-lat.png', out: 'da-lat' },
  { key: 'vachDa', src: 'tl-tex-vach-da.png', out: 'vach-da' },
  { key: 'soiSuoi', src: 'tl-tex-soi-suoi.png', out: 'soi-suoi' },
  { key: 'boSuoi', src: 'tl-tex-bo-suoi.png', out: 'bo-suoi' },
];

// Watermark: a 4-point star (astroid) centred ~ (1935, 1935) in the 2048 image, ~100px across.
const CX = 1935;
const CY = 1935;
const STAR_HALF = 54; // astroid half extent in px
const GROW = 9; // dilate the mask to cover the soft halo
const FEATHER = 7;
// Source offset of the patch (dx, dy): pulled from a far region of the same tile.
const OFFSETS = { co: [-700, -820], rung: [-760, -640], duong: [-820, -700], daLat: [-900, -600], vachDa: [-700, -900], soiSuoi: [-880, -760], boSuoi: [-640, -880] };

/** Signed "inside" value: < 0 inside the astroid grown by `grow` px. Uses |x/a|^(2/3)+|y/a|^(2/3) = 1. */
function starField(dx, dy, grow) {
  const a = STAR_HALF + grow;
  const v = Math.pow(Math.abs(dx) / a, 2 / 3) + Math.pow(Math.abs(dy) / a, 2 / 3);
  return (v - 1) * a * 0.5; // roughly px distance, negative inside
}

function removeWatermark(data, w, ch, key) {
  const [ox, oy] = OFFSETS[key];
  const R = STAR_HALF + GROW + FEATHER + 6;
  // ring statistics: pixels just outside the grown mask (dest) vs the same ring in the source patch
  const sumD = [0, 0, 0];
  const sumS = [0, 0, 0];
  let n = 0;
  for (let y = -R; y <= R; y++) {
    for (let x = -R; x <= R; x++) {
      const f = starField(x, y, GROW);
      if (f < FEATHER * 0.8 || f > FEATHER * 0.8 + 16) continue;
      const di = ((CY + y) * w + (CX + x)) * ch;
      const si = ((CY + y + oy) * w + (CX + x + ox)) * ch;
      for (let c = 0; c < 3; c++) {
        sumD[c] += data[di + c];
        sumS[c] += data[si + c];
      }
      n++;
    }
  }
  const corr = [0, 1, 2].map((c) => (sumD[c] - sumS[c]) / Math.max(1, n));
  for (let y = -R; y <= R; y++) {
    for (let x = -R; x <= R; x++) {
      const f = starField(x, y, GROW);
      if (f > FEATHER) continue;
      const t = f <= 0 ? 1 : 1 - f / FEATHER; // 1 inside, feathered to 0
      const di = ((CY + y) * w + (CX + x)) * ch;
      const si = ((CY + y + oy) * w + (CX + x + ox)) * ch;
      for (let c = 0; c < 3; c++) {
        const v = data[si + c] + corr[c];
        data[di + c] = Math.max(0, Math.min(255, Math.round(data[di + c] * (1 - t) + v * t)));
      }
    }
  }
}

const srgbToLinear = (v) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
};

fs.mkdirSync(DST_DIR, { recursive: true });
const avg = {};
const rows = [];
for (const t of TEXTURES) {
  const raw = await sharp(path.join(SRC_DIR, t.src)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h, channels: ch } = raw.info;
  if (w !== 2048 || h !== 2048) throw new Error(`${t.src}: unexpected size ${w}x${h}`);
  removeWatermark(raw.data, w, ch, t.key);
  if (process.env.GROUND_TEX_DEBUG) {
    await sharp(raw.data, { raw: { width: w, height: h, channels: ch } })
      .extract({ left: w - 360, top: h - 360, width: 360, height: 360 })
      .png()
      .toFile(`${process.env.GROUND_TEX_DEBUG}/clean-${t.key}.png`);
  }
  const out = path.join(DST_DIR, `${t.out ?? t.key}.webp`);
  let quality = 76;
  let buf;
  for (;;) {
    buf = await sharp(raw.data, { raw: { width: w, height: h, channels: ch } })
      .removeAlpha()
      .resize(SIZE, SIZE, { kernel: 'lanczos3' })
      .webp({ quality, effort: 6, smartSubsample: true })
      .toBuffer();
    if (buf.byteLength <= MAX_BYTES || quality <= 40) break;
    quality -= 6;
  }
  fs.writeFileSync(out, buf);
  // mean linear RGB of the final image
  const small = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
  const m = [0, 0, 0];
  const px = small.info.width * small.info.height;
  for (let i = 0; i < px; i++) for (let c = 0; c < 3; c++) m[c] += srgbToLinear(small.data[i * small.info.channels + c]);
  avg[t.key] = m.map((v) => +(v / px).toFixed(4));
  rows.push({ file: out, kb: (buf.byteLength / 1024).toFixed(1), quality, avgLinear: avg[t.key].join(',') });
}
console.table(rows);
console.log('TAM_LO_GROUND_TEX_AVG =', JSON.stringify(avg));
