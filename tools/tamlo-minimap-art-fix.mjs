// Fix the AI-painted Tam Lộ map art so it matches the real game layout.
//   node --experimental-strip-types tools/tamlo-minimap-art-fix.mjs
// In : docs/tam-lo-minimap-art.webp (user's art, any square size)
// Out: docs/tam-lo-minimap-art-fixed.png (2048x2048, 12.8 px per metre, Blue view: right = +z, up = +x)
// Steps: Red base = Blue base rotated 180°; painted tower pads moved onto the real tower spots;
// hall at each Tổng đàn, fountain at each spawn, square foundations at the barracks; watermark removed;
// centre bridge replaced by an open shallow ford; Red half = Blue half rotated 180°.
import './ts-resolve-hook.mjs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const M = await import(pathToFileURL(path.join(root, 'src/sim/tamLo/mapConfig.ts')).href);
const N = 2048;
const S = N / (M.TAM_LO_ARENA_HALF_SIZE * 2);
const P = (x, z) => [(z + M.TAM_LO_ARENA_HALF_SIZE) * S, (M.TAM_LO_ARENA_HALF_SIZE - x) * S];

const orig = await sharp(path.join(root, 'docs/tam-lo-minimap-art.webp')).resize(N, N).ensureAlpha().raw().toBuffer();
const img = Buffer.from(orig);

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
function px(buf, x, y) {
  x = Math.max(0, Math.min(N - 1, Math.round(x)));
  y = Math.max(0, Math.min(N - 1, Math.round(y)));
  const i = (y * N + x) * 4;
  return [buf[i], buf[i + 1], buf[i + 2]];
}
function put(x, y, c, a) {
  if (x < 0 || y < 0 || x >= N || y >= N || a <= 0) return;
  const i = (y * N + x) * 4;
  for (let k = 0; k < 3; k += 1) img[i + k] = Math.round(img[i + k] * (1 - a) + c[k] * a);
}
/** Copy a soft-edged disc of radius r (feather f) from (sx,sy) in `from` to (dx,dy). */
function disc(from, sx, sy, dx, dy, r, f = 14) {
  for (let j = -r - f; j <= r + f; j += 1) {
    for (let i = -r - f; i <= r + f; i += 1) {
      const d = Math.hypot(i, j);
      const a = clamp01((r + f - d) / f);
      if (a > 0) put(Math.round(dx + i), Math.round(dy + j), px(from, sx + i, sy + j), a);
    }
  }
}
/** Copy a soft-edged square (half size h) from (sx,sy) to (dx,dy). */
function square(from, sx, sy, dx, dy, h, f = 8) {
  for (let j = -h - f; j <= h + f; j += 1) {
    for (let i = -h - f; i <= h + f; i += 1) {
      const d = Math.max(Math.abs(i), Math.abs(j));
      const a = clamp01((h + f - d) / f);
      if (a > 0) put(Math.round(dx + i), Math.round(dy + j), px(from, sx + i, sy + j), a);
    }
  }
}

// ---- 1. Red base = Blue base rotated 180° (soft polygon mask around the Blue base walls).
const BASE_POLY = [
  [0, 1235], [280, 1235], [540, 1320], [660, 1540], [790, 1740], [800, 2048], [0, 2048],
];
const FEATHER = 36;
function polyAlpha(x, y) {
  let inside = false;
  let best = Infinity;
  for (let a = 0, b = BASE_POLY.length - 1; a < BASE_POLY.length; b = a, a += 1) {
    const [xa, ya] = BASE_POLY[a];
    const [xb, yb] = BASE_POLY[b];
    if (ya > y !== yb > y && x < ((xb - xa) * (y - ya)) / (yb - ya) + xa) inside = !inside;
    const dx = xb - xa;
    const dy = yb - ya;
    const t = clamp01(((x - xa) * dx + (y - ya) * dy) / (dx * dx + dy * dy));
    best = Math.min(best, Math.hypot(x - (xa + t * dx), y - (ya + t * dy)));
  }
  return inside ? clamp01(best / FEATHER) : 0;
}

// Sprites captured from the untouched art before anything is overwritten.
const HALL_SRC = { x: 1836, y: 246, w: 200, h: 196 }; // Red main hall (light from the upper left)
const FOUNTAIN_SRC = { x: 205, y: 1828, r: 62 }; // Blue spring fountain
const PAD_SRC = { x: 596, y: 124 }; // clean tower pad on the top road
const TILE_SRC = { x: 166, y: 1473 }; // ornate square floor tile (barracks foundation)

// 1a. Blue base clean-up: cover the old fountain and the corner pavilion with plain paving.
disc(orig, 150, 1640, FOUNTAIN_SRC.x, FOUNTAIN_SRC.y, 66, 16); // paving from the left strip
disc(orig, 500, 1870, 84, 1958, 80, 18); // corner pavilion -> paving from the bottom plaza

// 1b. Blue Tổng đàn hall + spawn fountain at the real spots.
const [nbx, nby] = P(M.TAM_LO_HOMES[0].x, M.TAM_LO_HOMES[0].z);
const [fbx, fby] = P(M.TAM_LO_FOUNTAINS[0].x, M.TAM_LO_FOUNTAINS[0].z);
disc(orig, FOUNTAIN_SRC.x, FOUNTAIN_SRC.y, fbx, fby, FOUNTAIN_SRC.r, 10);
function stampHall(cx, cy) {
  const { x, y, w, h } = HALL_SRC;
  for (let j = -h / 2; j < h / 2; j += 1) {
    for (let i = -w / 2; i < w / 2; i += 1) {
      const e = Math.min(w / 2 - Math.abs(i), h / 2 - Math.abs(j));
      put(Math.round(cx + i), Math.round(cy + j), px(orig, x + i, y + j), clamp01(e / 16));
    }
  }
}
stampHall(nbx, nby);

// 1c. Rotate the finished Blue base into the Red corner.
const blueBase = Buffer.from(img);
for (let y = 0; y < N; y += 1) {
  for (let x = 0; x < N; x += 1) {
    const a = polyAlpha(N - 1 - x, N - 1 - y);
    if (a > 0) put(x, y, px(blueBase, N - 1 - x, N - 1 - y), a);
  }
}
// Re-stamp the hall unrotated at the Red Tổng đàn so lighting stays consistent.
const [nrx, nry] = P(M.TAM_LO_HOMES[1].x, M.TAM_LO_HOMES[1].z);
stampHall(nrx, nry);

// ---- 2. Remove the 12 painted tower pads (patch with road texture from along the road).
const OLD_PADS = [
  [596, 124, 716, 124], [1104, 196, 984, 196], [124, 596, 124, 716], [1361, 652, 1281, 732],
  [1240, 868, 1320, 788], [1848, 908, 1848, 1028], [200, 1124, 200, 1004], [823, 1167, 743, 1247],
  [700, 1376, 780, 1296], [1924, 1412, 1924, 1292], [965, 1840, 1085, 1840], [1464, 1916, 1344, 1916],
];
const work = Buffer.from(img);
for (const [x, y, sx, sy] of OLD_PADS) {
  // Pads inside a base were already replaced by the base copy; only patch pads still outside.
  disc(work, sx, sy, x, y, 50, 16);
}

// ---- 3. Tower pads on every real tower; square foundations on the barracks.
for (const s of M.TAM_LO_STRUCTURES) {
  const [x, y] = P(s.x, s.z);
  if (s.structureKind === 'tower') disc(orig, PAD_SRC.x, PAD_SRC.y, x, y, 40, 8);
  else if (s.structureKind === 'barracks') square(orig, TILE_SRC.x, TILE_SRC.y, x, y, 26, 6);
}

// ---- 4. Watermark in the bottom-right corner.
disc(Buffer.from(img), 1850, 1952, 1916, 1952, 30, 12);

// ---- 5. No bridge at the centre crossroads (open shallow ford): paste a pebbly river stretch
// from downstream (shift along the river) over the bridge, ellipse across the river.
{
  const from = Buffer.from(img);
  const [cx, cy, a, b, f, ox, oy] = [1022, 1030, 150, 105, 26, 330, 200];
  for (let y = cy - 200; y < cy + 200; y += 1) {
    for (let x = cx - 200; x < cx + 200; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      const p = (dx * 0.87 - dy * 0.5) / a;
      const q = (dx * 0.5 + dy * 0.87) / b;
      const al = clamp01(((1 - Math.hypot(p, q)) * Math.min(a, b)) / f);
      if (al > 0) put(x, y, px(from, x + ox, y + oy), al);
    }
  }
}

// ---- 6. Whole map point-symmetric: the river runs along the px = py diagonal, so the Red half
// (above the river) becomes the Blue half rotated 180°, feathered across the river. Fair walls
// for both teams and a minimap that matches the game everywhere.
{
  const from = Buffer.from(img);
  const F = 48;
  for (let y = 0; y < N; y += 1) {
    for (let x = 0; x < N; x += 1) {
      const a = clamp01(((x - y) / Math.SQRT2 + F / 2) / F);
      if (a > 0) put(x, y, px(from, N - 1 - x, N - 1 - y), a);
    }
  }
  stampHall(nrx, nry); // keep the Red hall lit from the same side as the Blue one
}

await sharp(img, { raw: { width: N, height: N, channels: 4 } })
  .removeAlpha()
  .png()
  .toFile(path.join(root, 'docs/tam-lo-minimap-art-fixed.png'));
console.log('wrote docs/tam-lo-minimap-art-fixed.png');
