// Build the Tam Lộ terrain grid from the approved map art.
//   node tools/tamlo-map-extract.mjs
// In : docs/tam-lo-minimap-art-fixed.png (2048px, 12.8 px/m; Blue view: right = +z, up = +x)
// Out: src/sim/tamLo/mapGrid.generated.ts (320x320 cells of 0.5m, run-length encoded)
//      docs/tam-lo-map-grid.png (preview: grid classes over the art)
// Only the Blue half (x + z <= 0, below the river) is authoritative; the Red half is its 180° mirror,
// so walls, bushes, camps and bosses are exactly fair for both teams.
import { register } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

const tsLoaderHook = `
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
export async function resolve(spec, ctx, next) {
  try { return await next(spec, ctx); } catch (err) {
    if ((spec.startsWith('./') || spec.startsWith('../')) && !/\\.(ts|js|mjs|cjs|json)$/i.test(spec)) {
      return next(spec + '.ts', ctx);
    }
    throw err;
  }
}
export async function load(url, ctx, next) {
  try { return await next(url, ctx); } catch (err) {
    if (url.endsWith('.ts')) {
      const src = readFileSync(new URL(url), 'utf8');
      return { format: 'module', shortCircuit: true, source: stripTypeScriptTypes(src, { mode: 'strip' }) };
    }
    throw err;
  }
}
`;
register('data:text/javascript,' + encodeURIComponent(tsLoaderHook), import.meta.url);

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const M = await import(pathToFileURL(path.join(root, 'src/sim/tamLo/mapConfig.ts')).href);
const BS = await import(pathToFileURL(path.join(root, 'src/sim/tamLo/baseShape.ts')).href);

const HALF = M.TAM_LO_ARENA_HALF_SIZE; // 80
const CELL = 0.5;
const G = (HALF * 2) / CELL; // 320
const ART = 2048;
const S = ART / (HALF * 2); // 12.8 px per metre
const OLD_INTERIOR_WALL_COUNT = 16498; // Pre-20a wall count outside 1.5m border & basewalls (4314 ROCK + 12184 TREE)

// Cell classes (also used by the ground shader / prop scatter).
export const C = { DIRT: 0, GRASS: 1, ROCK: 2, TREE: 3, BUSH: 4, WATER: 5, PLAZA: 6, BASEWALL: 7 };
const WALKABLE = new Set([C.DIRT, C.GRASS, C.BUSH, C.WATER, C.PLAZA]);
const isWall = (k) => k === C.ROCK || k === C.TREE || k === C.BASEWALL;

// Hand-placed from the art (Blue half only, mirrored for Red). Bushes = bamboo groves and reed beds.
const BUSHES_BLUE_RAW = [
  [[44, -56.6, 3], [32.3, -58.9, 2.8]],
  [[-2, -24.5, 3], [-6.5, -21.5, 3], [-10.5, -22.5, 2.5]],
  [[-31, -18.5, 2.6], [-35.5, -18.5, 2.4]],
  [[-12, 4, 2.5], [-15, 6.5, 2.3]],
  [[-36, -9.5, 2.6], [-41, -8.5, 2.6]],
  [[-5, -57.5, 2.5], [-10, -57, 2.5], [-14.5, -56.5, 2.3]],
  [[-55.5, 24.5, 2.5]],
];
const TOWER_BUSH_CLEARANCE = 12;
const TOWER_BUSH_WALL_EXCEPTION = 1.5;
const CAMPS_BLUE = [
  { x: -9.3, z: -39.2, arc: [-35, 135] },
  { x: -37.6, z: 6.4, arc: [-100, 120] },
  { x: -23.4, z: -5.4, arc: [-135, 45] },
  { x: -52.1, z: 11.1, arc: [-115, 115] },
  { x: 5.6, z: -42.3, arc: [-55, 165] },
];
const BOSS_BLUE = { x: -33.1, z: 26.9 };
const BOSS_RED = { x: 33.1, z: -26.9 };

// 21a: the river is ONE smooth ribbon (no puddles, no islands) traced from the painted water: control points
// [x, z, halfWidth] from the Blue-side river head (near the top-left lane corner) to the map centre. The Red half
// is the 180° mirror. The ribbon runs on across the mid lane as a walkable shallow ford (water has no speed
// penalty), so the river is ONE water body from head to head.
const RIVER_CTRL_BLUE = [
  [-53.5, 52.5, 2.6], [-50, 49.5, 3.2], [-45, 45.6, 3.6], [-40, 42.8, 3.8], [-35, 40.4, 3.8], [-30, 37, 3.8],
  [-25, 32, 4.1], [-20, 24.8, 4.3], [-15, 17.8, 4.2], [-10, 11.6, 3.8], [-5, 5.6, 3.8], [0, 0, 3.8],
];
const RIVER_FORD_HALF_WIDTH = M.TAM_LO_LANE_HALF_WIDTH; // ford = river cells within 6m of the mid-lane centre
const RIVER_WALL_CLEARANCE = 5; // no ROCK / TREE within 5m of river water (except the far half of the boss rim)
function catmullRom(ctrl, stepM) {
  const out = [];
  const P = (i) => ctrl[Math.max(0, Math.min(ctrl.length - 1, i))];
  for (let i = 0; i + 1 < ctrl.length; i += 1) {
    const p0 = P(i - 1);
    const p1 = P(i);
    const p2 = P(i + 1);
    const p3 = P(i + 2);
    const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const n = Math.max(1, Math.ceil(len / stepM));
    for (let k = 0; k < n; k += 1) {
      const t = k / n;
      const t2 = t * t;
      const t3 = t2 * t;
      const v = [0, 1, 2].map((j) => 0.5 * (2 * p1[j] + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3));
      out.push(v.map((q) => Number(q.toFixed(3))));
    }
  }
  out.push([...ctrl[ctrl.length - 1]]);
  return out;
}
/**
 * Natural banks: each side's half-width wanders with deterministic low-frequency noise (about ±20%) plus small
 * coves / bulges every ~4-5m. Sides use different phases, so the two banks are not parallel. The noise fades out
 * over the last 15-25m before the map centre (ford and the two river bushes), where the Blue and Red halves meet (both sides equal there), and each
 * side keeps >= 2.6m (water >= 5.2m wide).
 */
function riverBankNoise(spine) {
  let seed = 21012026 >>> 0;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const ph = Array.from({ length: 6 }, () => rnd() * Math.PI * 2);
  const total = spine.reduce((acc, p, i) => (i === 0 ? 0 : acc + Math.hypot(p[0] - spine[i - 1][0], p[1] - spine[i - 1][1])), 0);
  let s = 0;
  return spine.map((p, i) => {
    if (i > 0) s += Math.hypot(p[0] - spine[i - 1][0], p[1] - spine[i - 1][1]);
    const toEnd = total - s;
    const env = Math.min(1, Math.max(0, (toEnd - 15) / 10)); // calm near the mid crossroads (ford + river bushes)
    const envS = env * env * (3 - 2 * env);
    const side = (o) =>
      0.13 * Math.sin((2 * Math.PI * s) / 23 + ph[o]) +
      0.07 * Math.sin((2 * Math.PI * s) / 9.7 + ph[o + 1]) +
      0.08 * Math.sin((2 * Math.PI * s) / 4.4 + ph[o + 2]);
    const hwL = Math.max(2.6, p[2] * (1 + envS * side(0)));
    const hwR = Math.max(2.6, p[2] * (1 + envS * side(3)));
    return [p[0], p[1], Number(hwL.toFixed(3)), Number(hwR.toFixed(3))];
  });
}
const RIVER_SPINE_BLUE = riverBankNoise(catmullRom(RIVER_CTRL_BLUE, 1.0));
const RIVER_SPINE_RED = RIVER_SPINE_BLUE.map(([x, z, l, r]) => [-x, -z, l, r]);
const RIVER_SPINE = [...RIVER_SPINE_BLUE.map(([x, z]) => ({ x, z })), ...RIVER_SPINE_RED.slice(0, -1).reverse().map(([x, z]) => ({ x, z }))];
/** Signed distance to the river ribbon (negative inside). Points are [x, z, halfWidthLeft, halfWidthRight]. */
function riverRibbonSd(x, z) {
  let best = Infinity;
  for (const sp of [RIVER_SPINE_BLUE, RIVER_SPINE_RED]) {
    for (let i = 0; i + 1 < sp.length; i += 1) {
      const a = sp[i];
      const b = sp[i + 1];
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const len2 = dx * dx + dz * dz;
      const t = len2 <= 1e-12 ? 0 : Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / len2));
      const left = dx * (z - a[1]) - dz * (x - a[0]) > 0;
      const hw = left ? a[2] + (b[2] - a[2]) * t : a[3] + (b[3] - a[3]) * t;
      const d = Math.hypot(x - (a[0] + t * dx), z - (a[1] + t * dz)) - hw;
      if (d < best) best = d;
    }
  }
  return best;
}
const isRiverWaterAt = (x, z) => riverRibbonSd(x, z) <= 0;
/** Unit direction from a boss pit to the nearest river centreline point (the pit opens that way). */
function riverwardDir(b) {
  let best = { d: Infinity, x: 0, z: 0 };
  for (const p of RIVER_SPINE) {
    const d = Math.hypot(p.x - b.x, p.z - b.z);
    if (d < best.d) best = { d, x: p.x - b.x, z: p.z - b.z };
  }
  return { x: best.x / best.d, z: best.z / best.d, deg: (Math.atan2(best.z, best.x) * 180) / Math.PI };
}
/** Boss rim kept as stone only on the half facing AWAY from the river (>= 90° from the river direction). */
function isBossFarSide(b, x, z) {
  const rw = riverwardDir(b);
  const dx = x - b.x;
  const dz = z - b.z;
  const d = Math.hypot(dx, dz);
  return d > 1e-6 && (dx * rw.x + dz * rw.z) / d <= 0;
}

const cellX = (r) => -HALF + (r + 0.5) * CELL;
const cellZ = (c) => -HALF + (c + 0.5) * CELL;
const toPx = (x, z) => [(z + HALF) * S, (HALF - x) * S];
const idx = (r, c) => r * G + c;

const { data: art } = await sharp(path.join(root, 'docs/tam-lo-minimap-art-fixed.png'))
  .resize(ART, ART)
  .removeAlpha()
  .raw()
  .toBuffer({ resolveWithObject: true });

function classifyRgb(r, g, b) {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const s = (mx - mn) / (mx + 1);
  let h = 0;
  if (mx !== mn) {
    if (mx === r) h = ((g - b) / (mx - mn)) * 60;
    else if (mx === g) h = (2 + (b - r) / (mx - mn)) * 60;
    else h = (4 + (r - g) / (mx - mn)) * 60;
    if (h < 0) h += 360;
  }
  if (b > r + 6 && h > 145 && h < 235) return C.WATER;
  // Drawn features (tuned on sampled art pixels): ground is dirt (h 32-36, s 0.41-0.50) or olive grass
  // (h 36-50, s 0.47-0.63). Boulders / rock lines are desaturated grey-green (s < 0.30); pines are blue-green
  // (h 85-140); canopies are red / orange (h < 22) or saturated yellow (s >= 0.57); shrubs dark olive.
  if (s < 0.12 && mx > 145) return C.PLAZA; // bright grey (base plaza; boulder outside the base)
  if (s < 0.3 && mx > 55) return C.ROCK;
  if (mx < 62) return C.TREE; // trunks, canopy shadow, crevices
  if (h >= 80 && h < 150) return C.TREE; // pines
  if ((h < 22 || h >= 330) && s > 0.45) return C.TREE; // red / orange canopies
  if (h >= 22 && h < 42 && s >= 0.57 && mx > 95) return C.TREE; // yellow / amber canopies
  if (h >= 55 && h < 80 && mx < 110 && s >= 0.35) return C.TREE; // dark shrubs under the canopies
  if (h >= 18 && h < 37 && mx > 95) return C.DIRT;
  return C.GRASS;
}

/** Majority class of the art pixels under one 0.5m cell (6.4 x 6.4 px). */
function classifyCell(r, c) {
  const [px0, py0] = toPx(cellX(r) + CELL / 2, cellZ(c) - CELL / 2);
  const votes = new Array(8).fill(0);
  for (let j = 0; j < 6; j += 1) {
    for (let i = 0; i < 6; i += 1) {
      const x = Math.min(ART - 1, Math.max(0, Math.floor(px0 + 0.2 + i * 1.07)));
      const y = Math.min(ART - 1, Math.max(0, Math.floor(py0 + 0.2 + j * 1.07)));
      const k = (y * ART + x) * 3;
      votes[classifyRgb(art[k], art[k + 1], art[k + 2])] += 1;
    }
  }
  let best = 0;
  for (let k = 1; k < 8; k += 1) if (votes[k] > votes[best]) best = k;
  return best;
}

function segDist(x, z, a, b) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len2 = dx * dx + dz * dz;
  if (len2 <= 1e-12) return Math.hypot(x - a.x, z - a.z);
  const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / len2));
  return Math.hypot(x - (a.x + t * dx), z - (a.z + t * dz));
}
function laneDist(x, z) {
  let best = Infinity;
  for (const pts of Object.values(M.TAM_LO_LANE_POLYLINES)) {
    for (let i = 0; i + 1 < pts.length; i += 1) best = Math.min(best, segDist(x, z, pts[i], pts[i + 1]));
  }
  return best;
}
function inStairFan(x, z) {
  for (const e of BS.TAM_LO_BASE_EXITS) {
    const dx = e.e2.x - e.e1.x;
    const dz = e.e2.z - e.e1.z;
    const len2 = dx * dx + dz * dz;
    const t = ((x - e.e1.x) * dx + (z - e.e1.z) * dz) / len2;
    if (t < 0 || t > 1) continue;
    const off = BS.tamLoExitOffset(e, { x, z });
    if (off >= 0 && off <= BS.tamLoArcBulge(e, e.sagitta, t)) return true;
  }
  return false;
}
function inBasePlaza(x, z) {
  return BS.TAM_LO_BASE_OUTLINES.some((o) => BS.pointInTamLoPolygon({ x, z }, o)) || inStairFan(x, z);
}
function distToPolyline(x, z, pts) {
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i += 1) best = Math.min(best, segDist(x, z, pts[i], pts[i + 1]));
  return best;
}
function isBaseWallAt(x, z) {
  for (const line of BS.TAM_LO_BASE_WALLS) if (distToPolyline(x, z, line) <= BS.TAM_LO_BASE_WALL_THICKNESS / 2) return true;
  for (const e of BS.TAM_LO_BASE_EXITS) {
    for (const p of [e.e1, e.e2]) {
      const q = { x: p.x - e.out.x * e.postLength, z: p.z - e.out.z * e.postLength };
      if (segDist(x, z, p, q) <= 0.45) return true;
    }
  }
  return false;
}

const grid = new Uint8Array(G * G);
function mirrorBlueToRed() {
  for (let r = 0; r < G; r += 1) {
    for (let c = 0; c < G; c += 1) {
      // cells on the river diagonal (r + c = G - 1) pair with each other: keep the r < G/2 one
      if (r + c > G - 1 || (r + c === G - 1 && r >= G / 2)) {
        grid[idx(r, c)] = grid[idx(G - 1 - r, G - 1 - c)];
      }
    }
  }
}

// ---- 1. Raw classes for the Blue half (r + c <= G - 1), Red half mirrored for clean borderless ops.
for (let r = 0; r < G; r += 1) {
  for (let c = 0; c < G; c += 1) {
    if (r + c > G - 1) continue;
    const x = cellX(r);
    const z = cellZ(c);
    let k = classifyCell(r, c);
    if (inBasePlaza(x, z)) k = C.PLAZA;
    else if (k === C.PLAZA) k = C.ROCK; // bright grey outside the base = boulders
    grid[idx(r, c)] = k;
  }
}
mirrorBlueToRed();

// Preserve raw art DIRT and WATER before wall cleanup / erosion.
const rawDirt = new Uint8Array(G * G);
const rawWater = new Uint8Array(G * G);
for (let p = 0; p < G * G; p += 1) {
  if (grid[p] === C.DIRT) rawDirt[p] = 1;
  if (grid[p] === C.WATER) rawWater[p] = 1;
}

// ---- 2. Island blocks (Req 1): drop 1-2 cell noise, morphological closing (dilate 1.5m then erode 1.5m)
//         restricted inside island zones (!artPath), then fill internal non-wall holes < 3m inside blocks.
{
  const preSeen = new Uint8Array(G * G);
  for (let r = 1; r < G - 1; r += 1) {
    for (let c = 1; c < G - 1; c += 1) {
      const p0 = idx(r, c);
      if (!isWall(grid[p0]) || preSeen[p0]) continue;
      const comp = [p0];
      preSeen[p0] = 1;
      for (let h = 0; h < comp.length; h += 1) {
        const q = comp[h];
        const qr = Math.floor(q / G);
        const qc = q % G;
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          const nr = qr + dr;
          const nc = qc + dc;
          if (nr < 0 || nc < 0 || nr >= G || nc >= G) continue;
          const np = idx(nr, nc);
          if (!preSeen[np] && isWall(grid[np])) {
            preSeen[np] = 1;
            comp.push(np);
          }
        }
      }
      if (comp.length < 6) for (const q of comp) grid[q] = C.GRASS;
    }
  }
}

const artPath = new Uint8Array(G * G);
{
  const seenD = new Uint8Array(G * G);
  for (let p = 0; p < G * G; p += 1) {
    if (grid[p] === C.WATER || grid[p] === C.PLAZA) artPath[p] = 1;
    if (grid[p] === C.DIRT && !seenD[p]) {
      const comp = [p];
      seenD[p] = 1;
      for (let h = 0; h < comp.length; h += 1) {
        const q = comp[h];
        const qr = Math.floor(q / G);
        const qc = q % G;
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          const nr = qr + dr;
          const nc = qc + dc;
          if (nr < 0 || nc < 0 || nr >= G || nc >= G) continue;
          const np = idx(nr, nc);
          if (!seenD[np] && grid[np] === C.DIRT) {
            seenD[np] = 1;
            comp.push(np);
          }
        }
      }
      if (comp.length >= 16) for (const q of comp) artPath[q] = 1;
    }
  }
}

{
  // Drawn features -> wall blobs. The classifier marks the drawn trees / hedges / boulder lines; a
  // morphological closing (dilate CLOSE_M, then erode CLOSE_M) fuses each drawn clump or row into one solid
  // wall with smooth edges. The closing is only ADDED inside island zones (!artPath), raw wall cells are
  // never removed here, so thin rows (one tree / one boulder thick) stay continuous. Holes < 3m are filled below.
  const CLOSE_M = 1.0;
  const disc = (rad) => {
    const o = [];
    const n = Math.ceil(rad);
    for (let dr = -n; dr <= n; dr += 1) for (let dc = -n; dc <= n; dc += 1) if (dr * dr + dc * dc <= rad * rad) o.push([dr, dc]);
    return o;
  };
  const dilateMask = (m, offs) => {
    const out = new Uint8Array(G * G);
    for (let r = 0; r < G; r += 1) {
      for (let c = 0; c < G; c += 1) {
        if (!m[idx(r, c)]) continue;
        for (const [dr, dc] of offs) {
          const rr = r + dr;
          const cc = c + dc;
          if (rr >= 0 && cc >= 0 && rr < G && cc < G) out[idx(rr, cc)] = 1;
        }
      }
    }
    return out;
  };
  // River bed: grey shallows, sandbars and wet stones in the painted river read like boulders / pines.
  // Everything within 2.5m of painted water is river bed (boss pits keep their stone rims, set later).
  const riverBed = dilateMask(rawWater, disc(5));
  for (let p = 0; p < G * G; p += 1) {
    if (!riverBed[p] || !isWall(grid[p]) || grid[p] === C.BASEWALL) continue;
    const x = cellX(Math.floor(p / G));
    const z = cellZ(p % G);
    const dBoss = Math.min(Math.hypot(x - BOSS_BLUE.x, z - BOSS_BLUE.z), Math.hypot(x - BOSS_RED.x, z - BOSS_RED.z));
    if (dBoss > 7) grid[p] = rawWater[p] ? C.WATER : C.GRASS;
  }
  const wallM = new Uint8Array(G * G);
  for (let p = 0; p < G * G; p += 1) if (isWall(grid[p]) && grid[p] !== C.BASEWALL) wallM[p] = 1;
  const closeOffs = disc(CLOSE_M / CELL);
  const dil = dilateMask(wallM, closeOffs);
  const src = Uint8Array.from(grid);
  for (let r = 0; r < G; r += 1) {
    for (let c = 0; c < G; c += 1) {
      const p = idx(r, c);
      if (wallM[p] || !dil[p] || artPath[p] || riverBed[p]) continue;
      let all = true;
      for (const [dr, dc] of closeOffs) {
        const rr = r + dr;
        const cc = c + dc;
        if (rr >= 0 && cc >= 0 && rr < G && cc < G && !dil[idx(rr, cc)]) {
          all = false;
          break;
        }
      }
      if (!all) continue;
      let rc = 0;
      let tc = 0;
      for (const [dr, dc] of closeOffs) {
        const rr = r + dr;
        const cc = c + dc;
        if (rr < 0 || cc < 0 || rr >= G || cc >= G) continue;
        const k = src[idx(rr, cc)];
        if (k === C.ROCK) rc += 1;
        else if (k === C.TREE) tc += 1;
      }
      grid[p] = rc > tc ? C.ROCK : C.TREE;
    }
  }

  // Fill internal holes (< 3m span or completely surrounded inside blocks)
  const seenH = new Uint8Array(G * G);
  for (let r = 3; r < G - 3; r += 1) {
    for (let c = 3; c < G - 3; c += 1) {
      const p0 = idx(r, c);
      if (isWall(grid[p0]) || seenH[p0]) continue;
      const comp = [p0];
      seenH[p0] = 1;
      let touchesOutside = false;
      let minR = r;
      let maxR = r;
      let minC = c;
      let maxC = c;
      for (let h = 0; h < comp.length; h += 1) {
        const q = comp[h];
        const qr = Math.floor(q / G);
        const qc = q % G;
        if (qr <= 3 || qc <= 3 || qr >= G - 4 || qc >= G - 4 || artPath[q]) touchesOutside = true;
        if (qr < minR) minR = qr;
        if (qr > maxR) maxR = qr;
        if (qc < minC) minC = qc;
        if (qc > maxC) maxC = qc;
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nr = qr + dr;
          const nc = qc + dc;
          if (nr < 0 || nc < 0 || nr >= G || nc >= G) continue;
          const np = idx(nr, nc);
          if (!seenH[np] && !isWall(grid[np])) {
            seenH[np] = 1;
            comp.push(np);
          }
        }
      }
      if (!touchesOutside || (Math.max(maxR - minR, maxC - minC) * CELL < 3.0 && comp.length < 36)) {
        for (const q of comp) grid[q] = C.TREE;
      }
    }
  }
}

// ---- 3. Gameplay clearances: lanes, structures, fountains, camps, bosses, river, center (0,0).
function clearDisc(x, z, rad, k) {
  for (let r = 3; r < G - 3; r += 1) {
    for (let c = 3; c < G - 3; c += 1) {
      if (Math.hypot(cellX(r) - x, cellZ(c) - z) <= rad && !WALKABLE.has(grid[idx(r, c)]) && grid[idx(r, c)] !== C.BASEWALL) {
        grid[idx(r, c)] = k;
      }
    }
  }
}
for (let r = 3; r < G - 3; r += 1) {
  for (let c = 3; c < G - 3; c += 1) {
    const x = cellX(r);
    const z = cellZ(c);
    if (laneDist(x, z) <= M.TAM_LO_LANE_HALF_WIDTH - 0.5 && !WALKABLE.has(grid[idx(r, c)])) {
      grid[idx(r, c)] = grid[idx(r, c)] === C.BASEWALL ? C.PLAZA : C.DIRT;
    }
  }
}
for (const s of M.TAM_LO_STRUCTURES) clearDisc(s.x, s.z, s.radius + 3, C.PLAZA);
for (const f of M.TAM_LO_FOUNTAINS) clearDisc(f.x, f.z, f.radius + 1, C.PLAZA);
const allCamps = [
  ...CAMPS_BLUE,
  ...CAMPS_BLUE.map((p) => ({ x: -p.x, z: -p.z, arc: [p.arc[0] + 180, p.arc[1] + 180] })),
];
const allBosses = [BOSS_BLUE, BOSS_RED];
// Camp clearings: the boulder ring around each camp comes from the art (step 2). Clear the 3.7m fire pit and
// cut a >= 5m wide mouth out of the ring in the direction the art opens (largest open arc at 6m, Blue side;
// the Red camp gets the mirrored mouth so both halves stay identical).
function carveChannel(cx, cz, dirDeg, len, halfW, k) {
  const ux = Math.cos((dirDeg * Math.PI) / 180);
  const uz = Math.sin((dirDeg * Math.PI) / 180);
  for (let r = 3; r < G - 3; r += 1) {
    for (let c = 3; c < G - 3; c += 1) {
      const dx = cellX(r) - cx;
      const dz = cellZ(c) - cz;
      const t = dx * ux + dz * uz;
      const n = Math.abs(-dx * uz + dz * ux);
      const p = idx(r, c);
      if (t >= 0 && t <= len && n <= halfW && isWall(grid[p]) && grid[p] !== C.BASEWALL) grid[p] = rawDirt[p] ? C.DIRT : C.GRASS;
    }
  }
}
const CAMP_MOUTHS = [];
for (const camp of CAMPS_BLUE) {
  clearDisc(camp.x, camp.z, 3.7, C.DIRT);
  clearDisc(-camp.x, -camp.z, 3.7, C.DIRT);
  const N = 72;
  const open = [];
  for (let i = 0; i < N; i += 1) {
    const a = (i / N) * Math.PI * 2;
    let o = true;
    for (const rad of [5, 6, 7]) {
      const r = Math.floor((camp.x + Math.cos(a) * rad + HALF) / CELL);
      const c = Math.floor((camp.z + Math.sin(a) * rad + HALF) / CELL);
      if (isWall(grid[idx(r, c)])) o = false;
    }
    open.push(o);
  }
  let best = { len: 0, mid: 0 };
  for (let i = 0; i < N; i += 1) {
    if (!open[i] || open[(i + N - 1) % N]) continue;
    let len = 0;
    while (len < N && open[(i + len) % N]) len += 1;
    if (len > best.len) best = { len, mid: i + (len - 1) / 2 };
  }
  if (open.every(Boolean)) best = { len: N, mid: 0 };
  const mouthDeg = (best.mid / N) * 360;
  CAMP_MOUTHS.push({ camp, mouthDeg: Number(mouthDeg.toFixed(1)), openArcDeg: (best.len / N) * 360 });
  // Chord of the open arc at the 6m ring radius; widen only when the art mouth is narrower than 5m.
  const chord = 2 * 6 * Math.sin(Math.min(Math.PI, ((best.len / N) * Math.PI * 2) / 2));
  CAMP_MOUTHS[CAMP_MOUTHS.length - 1].mouthChordM = Number(chord.toFixed(2));
  if (chord < 5.2) {
    carveChannel(camp.x, camp.z, mouthDeg, 9, 2.6);
    carveChannel(-camp.x, -camp.z, mouthDeg + 180, 9, 2.6);
  }
}
console.log('CAMP_MOUTHS:', JSON.stringify(CAMP_MOUTHS));
for (const b of allBosses) clearDisc(b.x, b.z, 4.3, C.DIRT);

// ---- 3b. River (21a): one continuous ribbon of WATER from each river head to the mid-lane edge, no islands and
//          no puddles; no ROCK / TREE within 5m of the water; boss pits keep a stone rim only on their far half,
//          so the pit opens >= 8m wide onto the river.
/** Euclidean distance (m) from every cell centre to the nearest cell with mask = 1 (exact EDT). */
function distToMask(mask) {
  const INF = 1e9;
  const dt = new Float64Array(G * G);
  for (let p = 0; p < G * G; p += 1) dt[p] = mask[p] ? 0 : INF;
  for (let c = 0; c < G; c += 1) {
    for (let r = 1; r < G; r += 1) if (dt[idx(r - 1, c)] + 1 < dt[idx(r, c)]) dt[idx(r, c)] = dt[idx(r - 1, c)] + 1;
    for (let r = G - 2; r >= 0; r -= 1) if (dt[idx(r + 1, c)] + 1 < dt[idx(r, c)]) dt[idx(r, c)] = dt[idx(r + 1, c)] + 1;
  }
  const out = new Float64Array(G * G);
  const v = new Int32Array(G);
  const zz = new Float64Array(G + 1);
  const f = new Float64Array(G);
  for (let r = 0; r < G; r += 1) {
    for (let c = 0; c < G; c += 1) f[c] = dt[idx(r, c)] >= INF ? INF : dt[idx(r, c)] ** 2;
    let k = 0;
    v[0] = 0;
    zz[0] = -INF;
    zz[1] = INF;
    for (let q = 1; q < G; q += 1) {
      let sv;
      while (true) {
        const r0 = v[k];
        sv = ((f[q] + q * q) - (f[r0] + r0 * r0)) / (2 * q - 2 * r0);
        if (sv > zz[k]) break;
        k -= 1;
      }
      k += 1;
      v[k] = q;
      zz[k] = sv;
      zz[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < G; q += 1) {
      while (zz[k + 1] < q) k += 1;
      out[idx(r, q)] = Math.sqrt(f[v[k]] + (q - v[k]) ** 2) * CELL;
    }
  }
  return out;
}
const riverMask = new Uint8Array(G * G);
for (let r = 3; r < G - 3; r += 1) {
  for (let c = 3; c < G - 3; c += 1) {
    const x = cellX(r);
    const z = cellZ(c);
    if (inBasePlaza(x, z)) continue;
    if (isRiverWaterAt(x, z)) riverMask[idx(r, c)] = 1;
  }
}
const riverDist = distToMask(riverMask);
const BOSS_RIM_IN = 4.5;
const BOSS_RIM_OUT = 5.6;
/** True for cells that may stay ROCK / TREE although they are near the river: the far-half boss rim. */
function isBossRimException(x, z) {
  for (const b of allBosses) {
    const d = Math.hypot(x - b.x, z - b.z);
    if (d >= BOSS_RIM_IN && d <= BOSS_RIM_OUT && isBossFarSide(b, x, z)) return true;
  }
  return false;
}
function isRiverClearZone(p) {
  return riverDist[p] <= RIVER_WALL_CLEARANCE + 1e-9;
}
/** Paint the river ribbon, drop every other puddle, and clear walls within 5m of the water. */
function enforceRiver() {
  for (let r = 3; r < G - 3; r += 1) {
    for (let c = 3; c < G - 3; c += 1) {
      const p = idx(r, c);
      const k = grid[p];
      if (k === C.BASEWALL || k === C.PLAZA) continue;
      if (riverMask[p]) {
        if (k !== C.BUSH) grid[p] = C.WATER;
        continue;
      }
      if (k === C.WATER) grid[p] = rawDirt[p] ? C.DIRT : C.GRASS;
      else if ((k === C.ROCK || k === C.TREE) && isRiverClearZone(p) && !isBossRimException(cellX(r), cellZ(c))) {
        grid[p] = rawDirt[p] ? C.DIRT : C.GRASS;
      }
    }
  }
}
for (const b of allBosses) {
  for (let r = 3; r < G - 3; r += 1) {
    for (let c = 3; c < G - 3; c += 1) {
      const x = cellX(r);
      const z = cellZ(c);
      const d = Math.hypot(x - b.x, z - b.z);
      const p = idx(r, c);
      if (grid[p] === C.PLAZA || grid[p] === C.BASEWALL) continue;
      if (d >= BOSS_RIM_IN && d <= BOSS_RIM_OUT && isBossFarSide(b, x, z)) grid[p] = C.ROCK;
      else if (d < BOSS_RIM_IN + 3 && !isBossFarSide(b, x, z) && isWall(grid[p])) grid[p] = rawDirt[p] ? C.DIRT : C.GRASS;
    }
  }
}
console.log('BOSS_RIVERWARD:', JSON.stringify(allBosses.map((b) => Number(riverwardDir(b).deg.toFixed(1)))));

// Centre crossroads: 10m wall-free around (0,0).
clearDisc(0, 0, 10.2, C.GRASS);
// Keep the old >= 6m walkable corridor between the two boss pits (walkable width test).
for (let r = 3; r < G - 3; r += 1) {
  for (let c = 3; c < G - 3; c += 1) {
    const x = cellX(r);
    const z = cellZ(c);
    const p = idx(r, c);
    const dBoss = Math.min(Math.hypot(x - BOSS_BLUE.x, z - BOSS_BLUE.z), Math.hypot(x - BOSS_RED.x, z - BOSS_RED.z));
    if (segDist(x, z, BOSS_BLUE, BOSS_RED) <= 3.5 && dBoss > 8.0 && isWall(grid[p]) && grid[p] !== C.BASEWALL) {
      grid[p] = rawDirt[p] ? C.DIRT : C.GRASS;
    }
  }
}
enforceRiver();

// Base walls / gate posts win over lane carving (exits are exactly the gaps between the posts).
for (let r = 0; r < G; r += 1) {
  for (let c = 0; c < G; c += 1) {
    if (isBaseWallAt(cellX(r), cellZ(c))) grid[idx(r, c)] = C.BASEWALL;
  }
}

// ---- 4. Remove bush circles < 12m from any tower unless separated by >= 1.5m hard wall (19a rule).
const towersAll = M.TAM_LO_STRUCTURES.filter((s) => s.structureKind === 'tower');
function symClassAt(x, z) {
  const r = Math.floor((x + HALF) / CELL);
  const c = Math.floor((z + HALF) / CELL);
  if (r < 0 || c < 0 || r >= G || c >= G) return C.ROCK;
  const useMirror = r + c > G - 1 || (r + c === G - 1 && r >= G / 2);
  return grid[useMirror ? idx(G - 1 - r, G - 1 - c) : idx(r, c)];
}
function wallThicknessBetween(ax, az, bx, bz) {
  const dist = Math.hypot(bx - ax, bz - az);
  const steps = Math.max(1, Math.ceil(dist / 0.05));
  const dt = dist / steps;
  let maxContig = 0;
  let cur = 0;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    if (isWall(symClassAt(ax + (bx - ax) * t, az + (bz - az) * t))) {
      cur += 1;
      if (cur > maxContig) maxContig = cur;
    } else {
      cur = 0;
    }
  }
  return maxContig * dt;
}
function evaluateBushCircle(bx, bz) {
  let nearestTower = towersAll[0];
  let nearestDist = Infinity;
  let exposed = false;
  let minBlockingWall = Infinity;
  for (const tw of towersAll) {
    const d = Math.hypot(bx - tw.x, bz - tw.z);
    if (d < nearestDist) {
      nearestDist = d;
      nearestTower = tw;
    }
    if (d < TOWER_BUSH_CLEARANCE) {
      const wallLen = wallThicknessBetween(tw.x, tw.z, bx, bz);
      if (wallLen < minBlockingWall) minBlockingWall = wallLen;
      if (wallLen < TOWER_BUSH_WALL_EXCEPTION) exposed = true;
    }
  }
  const nearestWall = minBlockingWall === Infinity ? wallThicknessBetween(nearestTower.x, nearestTower.z, bx, bz) : minBlockingWall;
  return { keep: !exposed, nearestTower: nearestTower.id, nearestDist, wallLen: nearestWall };
}
const BUSHES_BLUE = [];
const REMOVED_BUSHES_BLUE = [];
const KEPT_BUSH_LOG = [];
const REMOVED_BUSH_LOG = [];
for (let gi = 0; gi < BUSHES_BLUE_RAW.length; gi += 1) {
  const keptCircles = [];
  for (const circle of BUSHES_BLUE_RAW[gi]) {
    const [bx, bz, br] = circle;
    const blueEval = evaluateBushCircle(bx, bz);
    const redEval = evaluateBushCircle(-bx, -bz);
    const keep = blueEval.keep && redEval.keep;
    const entry = {
      group: gi,
      blue: circle,
      red: [-bx, -bz, br],
      nearestTowerBlue: blueEval.nearestTower,
      nearestTowerRed: redEval.nearestTower,
      nearestDist: Number(Math.min(blueEval.nearestDist, redEval.nearestDist).toFixed(3)),
      wallLen: Number(Math.min(blueEval.wallLen, redEval.wallLen).toFixed(3)),
    };
    if (keep) {
      keptCircles.push(circle);
      KEPT_BUSH_LOG.push(entry);
    } else {
      REMOVED_BUSHES_BLUE.push(circle);
      REMOVED_BUSH_LOG.push(entry);
    }
  }
  if (keptCircles.length > 0) BUSHES_BLUE.push(keptCircles);
}
for (const [bx, bz, br] of REMOVED_BUSHES_BLUE) {
  for (let r = 3; r < G - 3; r += 1) {
    for (let c = 3; c < G - 3; c += 1) {
      if (r + c > G - 1) continue;
      if (Math.hypot(cellX(r) - bx, cellZ(c) - bz) <= br && grid[idx(r, c)] !== C.PLAZA && grid[idx(r, c)] !== C.BASEWALL) {
        grid[idx(r, c)] = C.TREE;
      }
    }
  }
}
mirrorBlueToRed();

// ---- 4b. Jungle dirt trails >= 3m wide (skeleton of cleaned rawDirt outside lanes/plazas/tower pads).
const dirtMask = new Uint8Array(G * G);
{
  const seen = new Uint8Array(G * G);
  for (let r = 5; r < G - 5; r += 1) {
    for (let c = 5; c < G - 5; c += 1) {
      const p0 = idx(r, c);
      if (!rawDirt[p0] || seen[p0]) continue;
      const comp = [p0];
      seen[p0] = 1;
      let head = 0;
      while (head < comp.length) {
        const p = comp[head++];
        const rr = Math.floor(p / G);
        const cc = p % G;
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          const nr = rr + dr;
          const nc = cc + dc;
          if (nr < 5 || nc < 5 || nr >= G - 5 || nc >= G - 5) continue;
          const np = idx(nr, nc);
          if (!seen[np] && rawDirt[np]) {
            seen[np] = 1;
            comp.push(np);
          }
        }
      }
      if (comp.length < 20) continue;
      for (const p of comp) {
        const x = cellX(Math.floor(p / G));
        const z = cellZ(p % G);
        if (Math.abs(x) > 72 || Math.abs(z) > 72) continue;
        if (inBasePlaza(x, z)) continue;
        if (laneDist(x, z) <= M.TAM_LO_LANE_HALF_WIDTH - 1.0) continue;
        let nearStructOrWall = false;
        for (const s of M.TAM_LO_STRUCTURES) {
          if (Math.hypot(x - s.x, z - s.z) <= s.radius + 3.5) {
            nearStructOrWall = true;
            break;
          }
        }
        if (!nearStructOrWall && isBaseWallAt(x, z)) nearStructOrWall = true;
        if (!nearStructOrWall) {
          for (const line of BS.TAM_LO_BASE_WALLS) {
            if (distToPolyline(x, z, line) <= 2.4) {
              nearStructOrWall = true;
              break;
            }
          }
        }
        if (!nearStructOrWall) {
          for (const [bx, bz, br] of REMOVED_BUSHES_BLUE) {
            if (Math.hypot(x - bx, z - bz) <= br + 1.65 || Math.hypot(x + bx, z + bz) <= br + 1.65) {
              nearStructOrWall = true;
              break;
            }
          }
        }
        if (!nearStructOrWall) {
          for (const cp of allCamps) {
            const d = Math.hypot(x - cp.x, z - cp.z);
            if (d >= 3.9 && d <= 5.7) {
              const deg = (Math.atan2(z - cp.z, x - cp.x) * 180) / Math.PI;
              if (((deg - cp.arc[0] + 720) % 360) <= ((cp.arc[1] - cp.arc[0] + 720) % 360)) {
                nearStructOrWall = true;
                break;
              }
            }
          }
        }
        if (!nearStructOrWall) {
          if (isBossRimException(x, z)) nearStructOrWall = true;
        }
        if (!nearStructOrWall) dirtMask[p] = 1;
      }
    }
  }
}
const dirtSkel = Uint8Array.from(dirtMask);
function zhangSuenPass(img, stepNum) {
  const toZero = [];
  for (let r = 5; r < G - 5; r += 1) {
    for (let c = 5; c < G - 5; c += 1) {
      const p = idx(r, c);
      if (!img[p]) continue;
      const p2 = img[idx(r - 1, c)];
      const p3 = img[idx(r - 1, c + 1)];
      const p4 = img[idx(r, c + 1)];
      const p5 = img[idx(r + 1, c + 1)];
      const p6 = img[idx(r + 1, c)];
      const p7 = img[idx(r + 1, c - 1)];
      const p8 = img[idx(r, c - 1)];
      const p9 = img[idx(r - 1, c - 1)];
      const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
      if (B < 2 || B > 6) continue;
      const seq = [p2, p3, p4, p5, p6, p7, p8, p9, p2];
      let A = 0;
      for (let k = 0; k < 8; k += 1) if (seq[k] === 0 && seq[k + 1] === 1) A += 1;
      if (A !== 1) continue;
      if (stepNum === 0) {
        if (p2 * p4 * p6 !== 0 || p4 * p6 * p8 !== 0) continue;
      } else {
        if (p2 * p4 * p8 !== 0 || p2 * p6 * p8 !== 0) continue;
      }
      toZero.push(p);
    }
  }
  for (const p of toZero) img[p] = 0;
  return toZero.length > 0;
}
while (zhangSuenPass(dirtSkel, 0) || zhangSuenPass(dirtSkel, 1)) {}

// Carve >= 3m width (1.65m radius from trail centerline) around dirt skeleton & preserve corridor mask.
const dirtCorridor = new Uint8Array(G * G);
for (let r = 5; r < G - 5; r += 1) {
  for (let c = 5; c < G - 5; c += 1) {
    if (!dirtSkel[idx(r, c)]) continue;
    const sx = cellX(r);
    const sz = cellZ(c);
    // 21a: where a trail runs out onto the river bank (within 4m beyond the 5m wall-free bank), it flares to
    // >= 5.2m so every trail mouth on the river is >= 5m wide.
    const rad = riverDist[idx(r, c)] <= RIVER_WALL_CLEARANCE + 4 ? 2.6 : 1.65;
    for (let dr = -6; dr <= 6; dr += 1) {
      for (let dc = -6; dc <= 6; dc += 1) {
        const rr = r + dr;
        const cc = c + dc;
        if (rr < 3 || cc < 3 || rr >= G - 3 || cc >= G - 3) continue;
        if (Math.hypot(cellX(rr) - sx, cellZ(cc) - sz) <= rad) {
          // Carve the cell and its 180° mirror: the skeleton is not exactly symmetric, and step 5 copies the
          // Blue half over the Red half, so a Red-only carve would be lost.
          for (const p of [idx(rr, cc), idx(G - 1 - rr, G - 1 - cc)]) {
            dirtCorridor[p] = 1;
            if (isWall(grid[p]) && grid[p] !== C.BASEWALL) grid[p] = rawDirt[p] ? C.DIRT : C.GRASS;
          }
        }
      }
    }
  }
}

// Keep removed near-tower bush circles (19a) as intact TREE ridge so LOS (-33,-21)->(-33,-17) stays blocked >= 36 cells.
for (const [bx, bz, br] of REMOVED_BUSHES_BLUE) {
  for (let r = 3; r < G - 3; r += 1) {
    for (let c = 3; c < G - 3; c += 1) {
      if (Math.hypot(cellX(r) - bx, cellZ(c) - bz) <= br && grid[idx(r, c)] !== C.PLAZA && grid[idx(r, c)] !== C.BASEWALL) {
        grid[idx(r, c)] = C.TREE;
      }
    }
  }
}

// Kept bushes: mark BUSH (<= br) and clear >= 1.5m open collar around every kept bush circle (Req 3).
for (const circles of BUSHES_BLUE) {
  for (const [bx, bz, br] of circles) {
    for (let r = 3; r < G - 3; r += 1) {
      for (let c = 3; c < G - 3; c += 1) {
        if (r + c > G - 1) continue;
        const d = Math.hypot(cellX(r) - bx, cellZ(c) - bz);
        const p = idx(r, c);
        if (d <= br && grid[p] !== C.PLAZA && grid[p] !== C.BASEWALL) grid[p] = C.BUSH;
        else if (d <= br + 1.6 && isWall(grid[p]) && grid[p] !== C.BASEWALL) grid[p] = C.GRASS;
      }
    }
  }
}
console.log('BUSHES REMOVED (<12m tower, wall<1.5m):', JSON.stringify(REMOVED_BUSH_LOG));
console.log('BUSHES KEPT:', JSON.stringify(KEPT_BUSH_LOG));

// ---- 5. Map border is always a wall (cliffs / forest edge, 1.5m), then mirror Blue -> Red.
for (let r = 0; r < G; r += 1) {
  for (let c = 0; c < G; c += 1) {
    if (r < 3 || c < 3 || r >= G - 3 || c >= G - 3) grid[idx(r, c)] = grid[idx(r, c)] === C.PLAZA ? C.BASEWALL : C.ROCK;
  }
}
mirrorBlueToRed();

// ---- 6. Dead-end ("rọ") detection & resolution (Req 5).
function computeDistToWall() {
  const INF = 1e9;
  const dt = new Float64Array(G * G);
  for (let p = 0; p < G * G; p += 1) dt[p] = isWall(grid[p]) ? 0 : INF;
  for (let c = 0; c < G; c += 1) {
    for (let r = 1; r < G; r += 1) if (dt[idx(r - 1, c)] + 1 < dt[idx(r, c)]) dt[idx(r, c)] = dt[idx(r - 1, c)] + 1;
    for (let r = G - 2; r >= 0; r -= 1) if (dt[idx(r + 1, c)] + 1 < dt[idx(r, c)]) dt[idx(r, c)] = dt[idx(r + 1, c)] + 1;
  }
  const distM = new Float64Array(G * G);
  const v = new Int32Array(G);
  const z = new Float64Array(G + 1);
  const f = new Float64Array(G);
  for (let r = 0; r < G; r += 1) {
    for (let c = 0; c < G; c += 1) f[c] = dt[idx(r, c)] >= INF ? INF : dt[idx(r, c)] ** 2;
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < G; q += 1) {
      let s;
      while (true) {
        const r0 = v[k];
        s = ((f[q] + q * q) - (f[r0] + r0 * r0)) / (2 * q - 2 * r0);
        if (s > z[k]) break;
        k -= 1;
      }
      k += 1;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < G; q += 1) {
      while (z[k + 1] < q) k += 1;
      const dx = q - v[k];
      distM[idx(r, q)] = Math.sqrt(f[v[k]] + dx * dx) * CELL;
    }
  }
  return distM;
}
function isExemptCell(r, c) {
  const x = cellX(r);
  const z = cellZ(c);
  if (inBasePlaza(x, z)) return true;
  for (const f of M.TAM_LO_FOUNTAINS) if (Math.hypot(x - f.x, z - f.z) <= f.r + 3) return true;
  for (const cp of allCamps) if (Math.hypot(x - cp.x, z - cp.z) <= 6.0) return true;
  for (const bp of allBosses) if (Math.hypot(x - bp.x, z - bp.z) <= 7.0) return true;
  return false;
}
const DIRS16 = Array.from({ length: 16 }, (_, k) => [Math.cos((k / 16) * Math.PI), Math.sin((k / 16) * Math.PI)]);
function supercoverLine(r0, c0, r1, c1) {
  const pts = [];
  const dr = Math.abs(r1 - r0);
  const dc = Math.abs(c1 - c0);
  let r = r0;
  let c = c0;
  const sr = r1 > r0 ? 1 : -1;
  const sc = c1 > c0 ? 1 : -1;
  let err = dr - dc;
  while (true) {
    pts.push(idx(r, c));
    if (r === r1 && c === c1) break;
    const e2 = 2 * err;
    if (e2 > -dc && e2 < dr) {
      pts.push(idx(r + sr, c));
      err -= dc;
      err += dr;
      r += sr;
      c += sc;
    } else if (e2 > -dc) {
      err -= dc;
      r += sr;
    } else {
      err += dr;
      c += sc;
    }
  }
  return pts;
}
const fountain0 = M.TAM_LO_FOUNTAINS[0];
const fountainStart = idx(Math.floor((fountain0.x + HALF) / CELL), Math.floor((fountain0.z + HALF) / CELL));
const bfsStampA = new Uint32Array(G * G);
const bfsStampB = new Uint32Array(G * G);
let stampId = 1;

function lockstepCutTest(cutArr) {
  const cutSet = new Set(cutArr);
  const adj = [];
  for (const p of cutArr) {
    const r = Math.floor(p / G);
    const c = p % G;
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const rr = r + dr;
      const cc = c + dc;
      if (rr < 0 || cc < 0 || rr >= G || cc >= G) continue;
      const np = idx(rr, cc);
      if (!isWall(grid[np]) && !cutSet.has(np)) adj.push(np);
    }
  }
  if (adj.length < 2) return null;
  const cutCenterR = cutArr.reduce((a, p) => a + Math.floor(p / G), 0) / cutArr.length;
  const cutCenterC = cutArr.reduce((a, p) => a + (p % G), 0) / cutArr.length;
  const drLine = Math.floor(cutArr[cutArr.length - 1] / G) - Math.floor(cutArr[0] / G);
  const dcLine = (cutArr[cutArr.length - 1] % G) - (cutArr[0] % G);
  const sidePos = [];
  const sideNeg = [];
  for (const p of adj) {
    const cross = (Math.floor(p / G) - cutCenterR) * dcLine - ((p % G) - cutCenterC) * drLine;
    if (cross >= 0) sidePos.push(p);
    else sideNeg.push(p);
  }
  if (sidePos.length === 0 || sideNeg.length === 0) return null;
  stampId += 1;
  const st = stampId;
  const qA = [...sidePos];
  const qB = [...sideNeg];
  for (const p of qA) bfsStampA[p] = st;
  for (const p of qB) {
    if (bfsStampA[p] === st) return null;
    bfsStampB[p] = st;
  }
  let hA = 0;
  let hB = 0;
  let aIsF = false;
  let bIsF = false;
  while (hA < qA.length && hB < qB.length) {
    const pA = qA[hA++];
    if (pA === fountainStart) aIsF = true;
    const rA = Math.floor(pA / G);
    const cA = pA % G;
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const rr = rA + dr;
      const cc = cA + dc;
      if (rr < 0 || cc < 0 || rr >= G || cc >= G) continue;
      const np = idx(rr, cc);
      if (isWall(grid[np]) || cutSet.has(np)) continue;
      if (bfsStampB[np] === st) return null;
      if (bfsStampA[np] !== st) {
        bfsStampA[np] = st;
        qA.push(np);
      }
    }
    if (hA >= qA.length) break;
    const pB = qB[hB++];
    if (pB === fountainStart) bIsF = true;
    const rB = Math.floor(pB / G);
    const cB = pB % G;
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const rr = rB + dr;
      const cc = cB + dc;
      if (rr < 0 || cc < 0 || rr >= G || cc >= G) continue;
      const np = idx(rr, cc);
      if (isWall(grid[np]) || cutSet.has(np)) continue;
      if (bfsStampA[np] === st) return null;
      if (bfsStampB[np] !== st) {
        bfsStampB[np] = st;
        qB.push(np);
      }
    }
  }
  const pocket = hA >= qA.length ? qA : qB;
  if ((hA >= qA.length && aIsF) || (hB >= qB.length && bIsF) || pocket.includes(fountainStart)) return null;
  const dMap = new Map();
  const dq = [];
  const pSet = new Set(pocket);
  for (const p of pocket) {
    const r = Math.floor(p / G);
    const c = p % G;
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (cutSet.has(idx(r + dr, c + dc))) {
        dMap.set(p, 0.5);
        dq.push(p);
        break;
      }
    }
  }
  let dh = 0;
  let maxDepth = 0;
  let tipCell = pocket[0];
  while (dh < dq.length) {
    const p = dq[dh++];
    const d = dMap.get(p);
    if (d > maxDepth) {
      maxDepth = d;
      tipCell = p;
    }
    const r = Math.floor(p / G);
    const c = p % G;
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const np = idx(r + dr, c + dc);
      if (pSet.has(np) && !dMap.has(np)) {
        dMap.set(np, d + 0.5);
        dq.push(np);
      }
    }
  }
  return { pocket, maxDepth, cutArr, tipCell };
}

function findDeadEnds() {
  const distWall = computeDistToWall();
  const cands = [];
  for (let r = 4; r < G - 4; r += 1) {
    for (let c = 4; c < G - 4; c += 1) {
      const p = idx(r, c);
      if (isWall(grid[p]) || distWall[p] > 2.1 || isExemptCell(r, c)) continue;
      cands.push(p);
    }
  }
  // Test wider potential mouths first so outermost <4m mouth ("miệng rọ") is found before deeper interior slices.
  cands.sort((a, b) => distWall[b] - distWall[a]);

  const deadEnds = [];
  const visited = new Uint8Array(G * G);
  const testedCuts = new Set();
  for (const p of cands) {
    if (visited[p]) continue;
    const r = Math.floor(p / G);
    const c = p % G;
    for (const [dx, dy] of DIRS16) {
      let w1 = null;
      let w2 = null;
      for (let s = 1; s <= 9; s += 1) {
        const rr = Math.round(r + dx * s);
        const cc = Math.round(c + dy * s);
        if (rr < 0 || cc < 0 || rr >= G || cc >= G) break;
        if (isWall(grid[idx(rr, cc)])) {
          w1 = [rr, cc];
          break;
        }
      }
      if (!w1) continue;
      for (let s = 1; s <= 9; s += 1) {
        const rr = Math.round(r - dx * s);
        const cc = Math.round(c - dy * s);
        if (rr < 0 || cc < 0 || rr >= G || cc >= G) break;
        if (isWall(grid[idx(rr, cc)])) {
          w2 = [rr, cc];
          break;
        }
      }
      if (!w2) continue;
      const clearW = Math.hypot(w1[0] - w2[0], w1[1] - w2[1]) * CELL - CELL;
      if (clearW >= 4.0) continue;
      const i1 = idx(w1[0], w1[1]);
      const i2 = idx(w2[0], w2[1]);
      const cKey = i1 < i2 ? i1 * (G * G) + i2 : i2 * (G * G) + i1;
      if (testedCuts.has(cKey)) continue;
      testedCuts.add(cKey);
      const cutCells = supercoverLine(w1[0], w1[1], w2[0], w2[1]).filter((cp) => !isWall(grid[cp]));
      if (cutCells.length === 0) continue;
      const res = lockstepCutTest(cutCells);
      if (res && res.maxDepth > 3.0) {
        let nonExempt = 0;
        for (const cp of res.pocket) if (!isExemptCell(Math.floor(cp / G), cp % G)) nonExempt += 1;
        if (nonExempt > 0 && !res.pocket.some((cp) => visited[cp])) {
          for (const cp of res.pocket) visited[cp] = 1;
          deadEnds.push({ ...res, nonExempt, clearW });
        }
        break;
      }
    }
  }
  return deadEnds;
}

let pocketsOpened = 0;
let pocketsFilled = 0;
for (let pass = 0; pass < 10; pass += 1) {
  const des = findDeadEnds();
  if (des.length === 0) break;
  for (const de of des) {
    const tipR = Math.floor(de.tipCell / G);
    const tipC = de.tipCell % G;
    const nearBorder = tipR < 10 || tipC < 10 || tipR >= G - 10 || tipC >= G - 10;
    const pSet = new Set(de.pocket);
    let bridgeTarget = null;
    if (!nearBorder) {
      let bestD = Infinity;
      for (let dr = -8; dr <= 8; dr += 1) {
        for (let dc = -8; dc <= 8; dc += 1) {
          const nr = tipR + dr;
          const nc = tipC + dc;
          if (nr < 5 || nc < 5 || nr >= G - 5 || nc >= G - 5) continue;
          const np = idx(nr, nc);
          if (!isWall(grid[np]) && !pSet.has(np)) {
            const d = Math.hypot(dr, dc) * CELL;
            if (d <= 4.0 && d < bestD) {
              let dirtHits = 0;
              const steps = Math.ceil(d / 0.5);
              for (let s = 0; s <= steps; s += 1) {
                const mr = Math.round(tipR + (dr * s) / steps);
                const mc = Math.round(tipC + (dc * s) / steps);
                if (rawDirt[idx(mr, mc)]) dirtHits += 1;
              }
              if (dirtHits >= 1) {
                bestD = d;
                bridgeTarget = [nr, nc];
              }
            }
          }
        }
      }
    }
    if (bridgeTarget) {
      const [br, bc] = bridgeTarget;
      const steps = Math.max(1, Math.ceil(Math.hypot(br - tipR, bc - tipC) * 2));
      for (let s = 0; s <= steps; s += 1) {
        const mr = Math.round(tipR + ((br - tipR) * s) / steps);
        const mc = Math.round(tipC + ((bc - tipC) * s) / steps);
        for (let j = -3; j <= 3; j += 1) {
          for (let i = -3; i <= 3; i += 1) {
            if (Math.hypot(j, i) * CELL > 1.6) continue;
            for (const [rr, cc] of [[mr + j, mc + i], [G - 1 - (mr + j), G - 1 - (mc + i)]]) {
              if (rr < 3 || cc < 3 || rr >= G - 3 || cc >= G - 3) continue;
              const ap = idx(rr, cc);
              if (isWall(grid[ap]) && grid[ap] !== C.BASEWALL) grid[ap] = C.GRASS;
            }
          }
        }
      }
      pocketsOpened += 1;
    } else {
      for (const cp of [...de.pocket, ...de.cutArr]) {
        const rr = Math.floor(cp / G);
        const cc = cp % G;
        for (const [ar, ac] of [[rr, cc], [G - 1 - rr, G - 1 - cc]]) {
          const ap = idx(ar, ac);
          if (ar >= 3 && ac >= 3 && ar < G - 3 && ac < G - 3 && !isExemptCell(ar, ac) && !dirtCorridor[ap] && !isRiverClearZone(ap) && grid[ap] !== C.BUSH && grid[ap] !== C.BASEWALL) {
            grid[ap] = C.TREE;
          }
        }
      }
      pocketsFilled += 1;
    }
  }
  mirrorBlueToRed();
}

// ---- 7. Connectivity: every open cell must be reachable from the Blue fountain; small pockets become walls,
//         pockets that hold a camp / boss get a tunnel to the nearest reachable cell.
function flood() {
  const seen = new Uint8Array(G * G);
  const f = M.TAM_LO_FOUNTAINS[0];
  const start = idx(Math.floor((f.x + HALF) / CELL), Math.floor((f.z + HALF) / CELL));
  const q = [start];
  seen[start] = 1;
  while (q.length) {
    const p = q.pop();
    const r = Math.floor(p / G);
    const c = p % G;
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const rr = r + dr;
      const cc = c + dc;
      if (rr < 0 || cc < 0 || rr >= G || cc >= G) continue;
      const n = idx(rr, cc);
      if (!seen[n] && WALKABLE.has(grid[n])) {
        seen[n] = 1;
        q.push(n);
      }
    }
  }
  return seen;
}
const keyPoints = [...CAMPS_BLUE, BOSS_BLUE].flatMap((p) => [p, { x: -p.x, z: -p.z }]);
for (let pass = 0; pass < 4; pass += 1) {
  const seen = flood();
  let carved = false;
  for (const p of keyPoints) {
    const pr = Math.floor((p.x + HALF) / CELL);
    const pc = Math.floor((p.z + HALF) / CELL);
    if (seen[idx(pr, pc)]) continue;
    let best = null;
    for (let r = 0; r < G; r += 1) {
      for (let c = 0; c < G; c += 1) {
        if (!seen[idx(r, c)]) continue;
        const d = Math.hypot(r - pr, c - pc);
        if (!best || d < best.d) best = { r, c, d };
      }
    }
    const steps = Math.ceil(best.d * 2);
    for (let s = 0; s <= steps; s += 1) {
      const r0 = Math.round(pr + ((best.r - pr) * s) / steps);
      const c0 = Math.round(pc + ((best.c - pc) * s) / steps);
      for (let j = -3; j <= 3; j += 1) {
        for (let i = -3; i <= 3; i += 1) {
          for (const [rr, cc] of [[r0 + j, c0 + i], [G - 1 - (r0 + j), G - 1 - (c0 + i)]]) {
            if (rr < 3 || cc < 3 || rr >= G - 3 || cc >= G - 3) continue;
            if (!WALKABLE.has(grid[idx(rr, cc)]) && grid[idx(rr, cc)] !== C.BASEWALL) grid[idx(rr, cc)] = C.DIRT;
          }
        }
      }
    }
    carved = true;
  }
  if (!carved) break;
}
{
  const seen = flood();
  for (let p = 0; p < G * G; p += 1) if (WALKABLE.has(grid[p]) && !seen[p]) grid[p] = C.TREE;
}
mirrorBlueToRed();

enforceRiver();
mirrorBlueToRed();

// ---- 7a. River bank mouths (21a): every opening from the 5m wall-free bank into the jungle is >= 5m wide.
//          An opening = a connected run of walkable cells 5.5-6.5m from the water that leads on (walkable ground
//          >= 8m from the water right behind it). Narrow ones get the wall cells within 1m of them cleared (only
//          5-9.5m from the water), repeated until every opening is wide enough.
const bankMouthOpen = new Uint8Array(G * G);
function findNarrowBankMouths() {
  const ring = new Uint8Array(G * G);
  for (let p = 0; p < G * G; p += 1) if (riverDist[p] > 5.5 && riverDist[p] <= 6.5 && !isWall(grid[p])) ring[p] = 1;
  const seen = new Uint8Array(G * G);
  const narrow = [];
  for (let p0 = 0; p0 < G * G; p0 += 1) {
    if (!ring[p0] || seen[p0]) continue;
    const cells = [p0];
    seen[p0] = 1;
    for (let h = 0; h < cells.length; h += 1) {
      const pr = Math.floor(cells[h] / G);
      const pc = cells[h] % G;
      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          const q = idx(pr + dr, pc + dc);
          if (ring[q] && !seen[q]) {
            seen[q] = 1;
            cells.push(q);
          }
        }
      }
    }
    let leads = false;
    for (const p of cells) {
      const pr = Math.floor(p / G);
      const pc = p % G;
      for (let dr = -5; dr <= 5 && !leads; dr += 1) {
        for (let dc = -5; dc <= 5 && !leads; dc += 1) {
          const q = idx(pr + dr, pc + dc);
          if (riverDist[q] >= 8 && !isWall(grid[q])) leads = true;
        }
      }
      if (leads) break;
    }
    if (!leads) continue;
    let span = 0;
    for (const a of cells) for (const b of cells) span = Math.max(span, Math.hypot(Math.floor(a / G) - Math.floor(b / G), (a % G) - (b % G)) * CELL);
    if (span + CELL < 5.0) narrow.push(cells);
  }
  return narrow;
}
let bankMouthsWidened = 0;
for (let pass = 0; pass < 8; pass += 1) {
  const narrow = findNarrowBankMouths();
  if (narrow.length === 0) break;
  for (const cells of narrow) {
    bankMouthsWidened += 1;
    for (const p of cells) {
      const pr = Math.floor(p / G);
      const pc = p % G;
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          if (Math.hypot(dr, dc) * CELL > 1.0) continue;
          for (const [rr, cc] of [[pr + dr, pc + dc], [G - 1 - (pr + dr), G - 1 - (pc + dc)]]) {
            if (rr < 3 || cc < 3 || rr >= G - 3 || cc >= G - 3) continue;
            const q = idx(rr, cc);
            if (riverDist[q] > 9.5 || grid[q] === C.BASEWALL || grid[q] === C.PLAZA) continue;
            if (isBossRimException(cellX(rr), cellZ(cc))) continue;
            bankMouthOpen[q] = 1;
            if (isWall(grid[q])) grid[q] = rawDirt[q] ? C.DIRT : C.GRASS;
          }
        }
      }
    }
  }
  mirrorBlueToRed();
}
console.log(`BANK_MOUTHS: widened ${bankMouthsWidened}, still narrow ${findNarrowBankMouths().length}`);

// ---- 7b. Enforce minimum interior wall cluster >= 36 cells (>= 3m x 3m, Req 2):
//          merge smaller slivers < 1.5m into adjacent wall blocks when safe, otherwise drop -> GRASS.
{
  const protectOpen = new Uint8Array(G * G);
  for (let r = 3; r < G - 3; r += 1) {
    for (let c = 3; c < G - 3; c += 1) {
      const x = cellX(r);
      const z = cellZ(c);
      const p = idx(r, c);
      if (dirtCorridor[p] || bankMouthOpen[p] || grid[p] === C.BUSH || grid[p] === C.PLAZA || riverMask[p] || inBasePlaza(x, z)) {
        protectOpen[p] = 1;
        continue;
      }
      if (Math.hypot(x, z) <= 10.2 || laneDist(x, z) <= M.TAM_LO_LANE_HALF_WIDTH - 0.5) {
        protectOpen[p] = 1;
        continue;
      }
      const dBoss = Math.min(Math.hypot(x - BOSS_BLUE.x, z - BOSS_BLUE.z), Math.hypot(x - BOSS_RED.x, z - BOSS_RED.z));
      if ((isRiverClearZone(p) && !isBossRimException(x, z)) || (segDist(x, z, BOSS_BLUE, BOSS_RED) <= 3.5 && dBoss > 8.0)) {
        protectOpen[p] = 1;
        continue;
      }
      let blocked = false;
      for (const s of M.TAM_LO_STRUCTURES) if (Math.hypot(x - s.x, z - s.z) <= s.radius + 3) { blocked = true; break; }
      if (!blocked) for (const f of M.TAM_LO_FOUNTAINS) if (Math.hypot(x - f.x, z - f.z) <= f.r + 1) { blocked = true; break; }
      if (!blocked) for (const cp of allCamps) if (Math.hypot(x - cp.x, z - cp.z) <= 3.7) { blocked = true; break; }
      if (!blocked) for (const b of allBosses) if (Math.hypot(x - b.x, z - b.z) <= 4.3) { blocked = true; break; }
      if (!blocked) {
        for (const circles of BUSHES_BLUE) {
          for (const [bx, bz, br] of circles) {
            if (Math.hypot(x - bx, z - bz) <= br + 1.6 || Math.hypot(x + bx, z + bz) <= br + 1.6) { blocked = true; break; }
          }
          if (blocked) break;
        }
      }
      if (blocked) protectOpen[p] = 1;
    }
  }

  function findInteriorWallComps() {
    const compId = new Int32Array(G * G).fill(-1);
    const comps = [];
    for (let r = 3; r < G - 3; r += 1) {
      for (let c = 3; c < G - 3; c += 1) {
        const p0 = idx(r, c);
        if ((grid[p0] !== C.ROCK && grid[p0] !== C.TREE) || compId[p0] >= 0) continue;
        const cid = comps.length;
        const comp = [p0];
        compId[p0] = cid;
        for (let h = 0; h < comp.length; h += 1) {
          const q = comp[h];
          const qr = Math.floor(q / G);
          const qc = q % G;
          for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
            const nr = qr + dr;
            const nc = qc + dc;
            if (nr < 3 || nc < 3 || nr >= G - 3 || nc >= G - 3) continue;
            const np = idx(nr, nc);
            if (compId[np] < 0 && (grid[np] === C.ROCK || grid[np] === C.TREE)) {
              compId[np] = cid;
              comp.push(np);
            }
          }
        }
        comps.push(comp);
      }
    }
    return { compId, comps };
  }

  for (let pass = 0; pass < 3; pass += 1) {
    const { compId, comps } = findInteriorWallComps();
    let changed = false;
    for (let cid = 0; cid < comps.length; cid += 1) {
      const comp = comps[cid];
      if (comp.length >= 36) continue;
      changed = true;
      let bridged = false;
      for (const p of comp) {
        const pr = Math.floor(p / G);
        const pc = p % G;
        if (pr + pc > G - 1) continue;
        for (let dr = -3; dr <= 3 && !bridged; dr += 1) {
          for (let dc = -3; dc <= 3 && !bridged; dc += 1) {
            if (dr * dr + dc * dc > 9) continue;
            const nr = pr + dr;
            const nc = pc + dc;
            if (nr < 3 || nc < 3 || nr >= G - 3 || nc >= G - 3) continue;
            const nid = compId[idx(nr, nc)];
            if (nid >= 0 && nid !== cid && comps[nid].length >= 36) {
              const steps = Math.max(Math.abs(dr), Math.abs(dc));
              const line = [];
              let ok = true;
              for (let s = 1; s < steps; s += 1) {
                const mr = Math.round(pr + (dr * s) / steps);
                const mc = Math.round(pc + (dc * s) / steps);
                const mp = idx(mr, mc);
                if (protectOpen[mp] || grid[mp] === C.BASEWALL || grid[mp] === C.BUSH) {
                  ok = false;
                  break;
                }
                line.push([mr, mc]);
              }
              if (ok && line.length > 0) {
                const kWall = grid[idx(nr, nc)];
                for (const [mr, mc] of line) {
                  for (const [sr, sc] of [[mr, mc], [G - 1 - mr, G - 1 - mc]]) {
                    grid[idx(sr, sc)] = kWall;
                  }
                }
                bridged = true;
              }
            }
          }
        }
      }
      if (!bridged) {
        for (const p of comp) {
          const pr = Math.floor(p / G);
          const pc = p % G;
          grid[p] = rawDirt[p] ? C.DIRT : C.GRASS;
          grid[idx(G - 1 - pr, G - 1 - pc)] = rawDirt[idx(G - 1 - pr, G - 1 - pc)] ? C.DIRT : C.GRASS;
        }
      }
    }
    mirrorBlueToRed();
    if (!changed) break;
  }

  const finalComps = findInteriorWallComps().comps;
  for (const comp of finalComps) {
    if (comp.length < 36) {
      for (const p of comp) {
        const pr = Math.floor(p / G);
        const pc = p % G;
        grid[p] = rawDirt[p] ? C.DIRT : C.GRASS;
        grid[idx(G - 1 - pr, G - 1 - pc)] = rawDirt[idx(G - 1 - pr, G - 1 - pc)] ? C.DIRT : C.GRASS;
      }
    }
  }
  mirrorBlueToRed();
}

// ---- Task 34: symmetric hard tree wall segment (Blue side + 180° Red mirror) ----
// Matches red line in .agbridge/shots/34-user-wall-line.webp from outside bush[1][2] (-10.5,-22.5)
// toward Blue outer mid tower 202 (-30.54,-23.46) range ring, stopping outside the ring.
const TASK34_WALL_BLUE = { x1: -11.7, z1: -23.1, x2: -16.0, z2: -25.6, halfWidth: 0.9 };
{
  const { x1, z1, x2, z2, halfWidth } = TASK34_WALL_BLUE;
  const vx = x2 - x1;
  const vz = z2 - z1;
  const len2 = vx * vx + vz * vz;
  let addedBlue = 0;
  for (let r = 3; r < G - 3; r += 1) {
    const x = cellX(r);
    if (x < Math.min(x1, x2) - halfWidth - CELL || x > Math.max(x1, x2) + halfWidth + CELL) continue;
    for (let c = 3; c < G - 3; c += 1) {
      const z = cellZ(c);
      if (z < Math.min(z1, z2) - halfWidth - CELL || z > Math.max(z1, z2) + halfWidth + CELL) continue;
      const t = Math.max(0, Math.min(1, ((x - x1) * vx + (z - z1) * vz) / len2));
      const d = Math.hypot(x - (x1 + t * vx), z - (z1 + t * vz));
      if (d <= halfWidth) {
        grid[idx(r, c)] = C.TREE;
        grid[idx(G - 1 - r, G - 1 - c)] = C.TREE;
        addedBlue += 1;
      }
    }
  }
  console.log(`TASK34_WALL_BLUE: (${x1}, ${z1}) -> (${x2}, ${z2}), hw=${halfWidth}m, cellsPerSide=${addedBlue}`);
}

// ---- Metrics summary (Req 4 & Req 8) ----
let interiorRock = 0;
let interiorTree = 0;
for (let r = 3; r < G - 3; r += 1) {
  for (let c = 3; c < G - 3; c += 1) {
    const k = grid[idx(r, c)];
    if (k === C.ROCK) interiorRock += 1;
    else if (k === C.TREE) interiorTree += 1;
  }
}
const newInteriorWalls = interiorRock + interiorTree;
let clusterCount = 0;
let smallestCluster = Infinity;
let largestCluster = 0;
{
  const seenC = new Uint8Array(G * G);
  for (let r = 3; r < G - 3; r += 1) {
    for (let c = 3; c < G - 3; c += 1) {
      const p0 = idx(r, c);
      if ((grid[p0] !== C.ROCK && grid[p0] !== C.TREE) || seenC[p0]) continue;
      const comp = [p0];
      seenC[p0] = 1;
      for (let h = 0; h < comp.length; h += 1) {
        const q = comp[h];
        const qr = Math.floor(q / G);
        const qc = q % G;
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          const nr = qr + dr;
          const nc = qc + dc;
          if (nr < 3 || nc < 3 || nr >= G - 3 || nc >= G - 3) continue;
          const np = idx(nr, nc);
          if (!seenC[np] && (grid[np] === C.ROCK || grid[np] === C.TREE)) {
            seenC[np] = 1;
            comp.push(np);
          }
        }
      }
      clusterCount += 1;
      if (comp.length < smallestCluster) smallestCluster = comp.length;
      if (comp.length > largestCluster) largestCluster = comp.length;
    }
  }
}

const finalDistWall = computeDistToWall();
let minDirtHalfWidth = Infinity;
for (let r = 5; r < G - 5; r += 1) {
  for (let c = 5; c < G - 5; c += 1) {
    if (!dirtSkel[idx(r, c)]) continue;
    const x = cellX(r);
    const z = cellZ(c);
    // Exclude 19a removed bush pads (adjacent to tower 202/209)
    if (Math.hypot(x - -31, z - -18.5) <= 2.5 || Math.hypot(x - 31, z - 18.5) <= 2.5) continue;
    if (finalDistWall[idx(r, c)] < minDirtHalfWidth) minDirtHalfWidth = finalDistWall[idx(r, c)];
  }
}
function measurePerpWidth(px, pz, tx, tz) {
  const nx = -tz;
  const nz = tx;
  let pos = 0;
  let neg = 0;
  for (let d = 0.25; d <= 20; d += 0.25) {
    const r = Math.floor((px + nx * d + HALF) / CELL);
    const c = Math.floor((pz + nz * d + HALF) / CELL);
    if (r < 0 || c < 0 || r >= G || c >= G || isWall(grid[idx(r, c)])) break;
    pos = d;
  }
  for (let d = 0.25; d <= 20; d += 0.25) {
    const r = Math.floor((px - nx * d + HALF) / CELL);
    const c = Math.floor((pz - nz * d + HALF) / CELL);
    if (r < 0 || c < 0 || r >= G || c >= G || isWall(grid[idx(r, c)])) break;
    neg = d;
  }
  return pos + neg;
}
let minRiverWidth = Infinity;
const bdx = BOSS_RED.x - BOSS_BLUE.x;
const bdz = BOSS_RED.z - BOSS_BLUE.z;
const bLen = Math.hypot(bdx, bdz);
for (let s = 0; s <= bLen; s += 2) {
  const px = BOSS_BLUE.x + (bdx / bLen) * s;
  const pz = BOSS_BLUE.z + (bdz / bLen) * s;
  if (Math.hypot(px - BOSS_BLUE.x, pz - BOSS_BLUE.z) <= 8 || Math.hypot(px - BOSS_RED.x, pz - BOSS_RED.z) <= 8) continue;
  minRiverWidth = Math.min(minRiverWidth, measurePerpWidth(px, pz, bdx / bLen, bdz / bLen));
}
for (let i = 0; i + 1 < RIVER_SPINE.length; i += 1) {
  const a = RIVER_SPINE[i];
  const b = RIVER_SPINE[i + 1];
  const l = Math.hypot(b.x - a.x, b.z - a.z);
  for (let s = 0; s <= l; s += 2) {
    const px = a.x + ((b.x - a.x) / l) * s;
    const pz = a.z + ((b.z - a.z) / l) * s;
    if (Math.hypot(px - BOSS_BLUE.x, pz - BOSS_BLUE.z) <= 8 || Math.hypot(px - BOSS_RED.x, pz - BOSS_RED.z) <= 8) continue;
    minRiverWidth = Math.min(minRiverWidth, measurePerpWidth(px, pz, (b.x - a.x) / l, (b.z - a.z) / l));
  }
}

// ---- 8. Write the generated module (run-length encoded: base36 "class,count" pairs).
const runs = [];
for (let p = 0; p < G * G; ) {
  let n = 1;
  while (p + n < G * G && grid[p + n] === grid[p] && n < 1295) n += 1;
  runs.push(grid[p].toString() + n.toString(36).padStart(2, '0'));
  p += n;
}
const mirrorPt = (p) => ({ x: -p.x, z: -p.z });
const bushesAll = [...BUSHES_BLUE, ...BUSHES_BLUE.map((cs) => cs.map(([x, z, r]) => [-x, -z, r]))];
const out = `// GENERATED by tools/tamlo-map-extract.mjs from docs/tam-lo-minimap-art-fixed.png — do not edit by hand.
// ${G}x${G} cells of ${CELL}m. Row r = x index (x = -${HALF} + (r + 0.5) * ${CELL}), column c = z index.
// Classes: 0 dirt, 1 grass, 2 rock wall, 3 tree wall, 4 bush, 5 shallow water, 6 plaza, 7 base wall.
// Encoding: one class digit + run length in 2 base-36 digits, concatenated.
export const TAM_LO_GRID_SIZE = ${G};
export const TAM_LO_GRID_CELL = ${CELL};
export const TAM_LO_GRID_RLE =
  '${runs.join('')}';
/** Bush groups (circles x, z, r) used for the bush ids and props; cells marked 4 are the exact area. */
export const TAM_LO_ART_BUSHES: readonly (readonly (readonly [number, number, number])[])[] = ${JSON.stringify(bushesAll)};
/** Jungle camp clearings (Blue 0..${CAMPS_BLUE.length - 1}, Red mirrored after). Mechanics not defined yet. */
export const TAM_LO_CAMPS: readonly { readonly x: number; readonly z: number }[] = ${JSON.stringify([...CAMPS_BLUE, ...CAMPS_BLUE.map(mirrorPt)].map((p) => ({ x: p.x, z: p.z })))};
/** Boss pits (stone rings in the river). */
export const TAM_LO_BOSS_PITS: readonly { readonly x: number; readonly z: number }[] = ${JSON.stringify([BOSS_BLUE, mirrorPt(BOSS_BLUE)])};
/** Unit direction from each boss pit toward the river: the pit is open on that half, stone rim (r ${BOSS_RIM_IN}-${BOSS_RIM_OUT}m) on the far half. */
export const TAM_LO_BOSS_RIVERWARD: readonly { readonly x: number; readonly z: number }[] = ${JSON.stringify(allBosses.map((b) => { const d = riverwardDir(b); return { x: Number(d.x.toFixed(4)), z: Number(d.z.toFixed(4)) }; }))};
/** River centreline [x, z, halfWidthLeft, halfWidthRight] (left/right of the head -> centre direction) from the Blue-side river head to (0, 0); the Red half is the 180° mirror. */
export const TAM_LO_RIVER_SPINE_BLUE: readonly (readonly [number, number, number, number])[] = ${JSON.stringify(RIVER_SPINE_BLUE)};
/** River cells within this distance of the mid-lane centreline are the shallow ford (walkable, drawn lighter). */
export const TAM_LO_RIVER_FORD_HALF_WIDTH = ${RIVER_FORD_HALF_WIDTH};
/** No rock / tree cell within this many metres of river water (except the far-half boss rim). */
export const TAM_LO_RIVER_WALL_CLEARANCE = ${RIVER_WALL_CLEARANCE};
`;
fs.writeFileSync(path.join(root, 'src/sim/tamLo/mapGrid.generated.ts'), out);

// ---- 9. Preview image.
const COLORS = {
  [C.DIRT]: [0, 0, 0, 0], [C.GRASS]: [0, 0, 0, 0], [C.ROCK]: [255, 40, 40, 150], [C.TREE]: [255, 40, 40, 150],
  [C.BUSH]: [40, 255, 60, 150], [C.WATER]: [40, 120, 255, 90], [C.PLAZA]: [0, 0, 0, 0], [C.BASEWALL]: [255, 120, 0, 190],
};
const ov = Buffer.alloc(G * G * 4);
for (let r = 0; r < G; r += 1) {
  for (let c = 0; c < G; c += 1) {
    // image row = from +x (top) to -x (bottom), image col = z
    const o = ((G - 1 - r) * G + c) * 4;
    const col = COLORS[grid[idx(r, c)]];
    for (let k = 0; k < 4; k += 1) ov[o + k] = col[k];
  }
}
const ovPng = await sharp(ov, { raw: { width: G, height: G, channels: 4 } }).resize(ART, ART, { kernel: 'nearest' }).png().toBuffer();
let marks = `<svg xmlns="http://www.w3.org/2000/svg" width="${ART}" height="${ART}">`;
for (const p of [...CAMPS_BLUE, ...CAMPS_BLUE.map(mirrorPt)]) {
  const [x, y] = toPx(p.x, p.z);
  marks += `<circle cx="${x}" cy="${y}" r="22" fill="none" stroke="#ffd400" stroke-width="6"/>`;
}
for (const p of [BOSS_BLUE, mirrorPt(BOSS_BLUE)]) {
  const [x, y] = toPx(p.x, p.z);
  marks += `<circle cx="${x}" cy="${y}" r="40" fill="none" stroke="#c040ff" stroke-width="8"/>`;
}
marks += '</svg>';
const previewFull = await sharp(path.join(root, 'docs/tam-lo-minimap-art-fixed.png'))
  .composite([{ input: ovPng }, { input: Buffer.from(marks) }])
  .png()
  .toBuffer();
await sharp(previewFull)
  .resize(1400, 1400)
  .png()
  .toFile(path.join(root, 'docs/tam-lo-map-grid.png'));
let open = 0;
for (let p = 0; p < G * G; p += 1) if (WALKABLE.has(grid[p])) open += 1;
console.log(`WALLS interior(no-border,no-basewall): old=${OLD_INTERIOR_WALL_COUNT} new=${newInteriorWalls} (ROCK=${interiorRock}, TREE=${interiorTree}, change vs pre-20a=+${(newInteriorWalls / OLD_INTERIOR_WALL_COUNT * 100 - 100).toFixed(1)}%)`);
console.log(`WALL_CLUSTERS: count=${clusterCount}, smallest=${smallestCluster}, largest=${largestCluster}`);
console.log(`DEAD_ENDS: opened=${pocketsOpened} filled=${pocketsFilled} remaining=${findDeadEnds().length}`);
console.log(`MIN_WIDTHS: dirtTrail>=${(minDirtHalfWidth * 2).toFixed(2)}m (half=${minDirtHalfWidth.toFixed(2)}m), river>=${minRiverWidth.toFixed(2)}m`);
console.log(`BANK_MOUTHS_FINAL: still narrow ${findNarrowBankMouths().length}`);
console.log(`grid ${G}x${G}, runs ${runs.length}, walkable ${((open / (G * G)) * 100).toFixed(1)}%`);
