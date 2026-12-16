// Build the Tam Lộ terrain grid from the approved map art.
//   node --experimental-strip-types tools/tamlo-map-extract.mjs
// In : docs/tam-lo-minimap-art-fixed.png (2048px, 12.8 px/m; Blue view: right = +z, up = +x)
// Out: src/sim/tamLo/mapGrid.generated.ts (320x320 cells of 0.5m, run-length encoded)
//      docs/tam-lo-map-grid.png (preview: grid classes over the art)
// Only the Blue half (x + z < 0, below the river) is read; the Red half is its 180° mirror,
// so walls, bushes, camps and bosses are exactly fair for both teams.
import './ts-resolve-hook.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const M = await import(pathToFileURL(path.join(root, 'src/sim/tamLo/mapConfig.ts')).href);
const BS = await import(pathToFileURL(path.join(root, 'src/sim/tamLo/baseShape.ts')).href);

const HALF = M.TAM_LO_ARENA_HALF_SIZE; // 80
const CELL = 0.5;
const G = (HALF * 2) / CELL; // 320
const ART = 2048;
const S = ART / (HALF * 2); // 12.8 px per metre

// Cell classes (also used by the ground shader / prop scatter).
export const C = { DIRT: 0, GRASS: 1, ROCK: 2, TREE: 3, BUSH: 4, WATER: 5, PLAZA: 6, BASEWALL: 7 };
const WALKABLE = new Set([C.DIRT, C.GRASS, C.BUSH, C.WATER, C.PLAZA]);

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
  { x: -9.3, z: -39.2 },
  { x: -37.6, z: 6.4 },
  { x: -23.4, z: -5.4 },
  { x: -52.1, z: 11.1 },
  { x: 5.6, z: -42.3 },
];
const BOSS_BLUE = { x: -33.1, z: 26.9 };

const cellX = (r) => -HALF + (r + 0.5) * CELL;
const cellZ = (c) => -HALF + (c + 0.5) * CELL;
const toPx = (x, z) => [(z + HALF) * S, (HALF - x) * S];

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
  if (b > r + 8 && h > 150 && h < 230) return C.WATER;
  if (s < 0.16) return mx > 140 ? C.PLAZA : C.ROCK;
  if (h >= 18 && h < 48 && mx > 120) return C.DIRT;
  if (h >= 60 && h < 170 && mx < 95) return C.TREE;
  if (h >= 40 && h < 170) return C.GRASS;
  return mx < 90 ? C.TREE : C.DIRT;
}

/** Majority class of the art pixels under one 0.5m cell (6.4 x 6.4 px). */
function classifyCell(r, c) {
  const [px0, py0] = toPx(cellX(r) + CELL / 2, cellZ(c) - CELL / 2);
  const votes = new Array(8).fill(0);
  for (let j = 0; j < 6; j += 1) {
    for (let i = 0; i < 6; i += 1) {
      const x = Math.min(ART - 1, Math.floor(px0 + 0.2 + i * 1.07));
      const y = Math.min(ART - 1, Math.floor(py0 + 0.2 + j * 1.07));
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
  const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(x - (a.x + t * dx), z - (a.z + t * dz));
}
function laneDist(x, z) {
  let best = Infinity;
  for (const pts of Object.values(M.TAM_LO_LANE_POLYLINES)) {
    for (let i = 0; i + 1 < pts.length; i += 1) best = Math.min(best, segDist(x, z, pts[i], pts[i + 1]));
  }
  return best;
}

// Base plaza (inside the traced outline, plus the stair fans) and its walls / gate posts (baseShape.ts).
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

// ---- 1. Raw classes for the Blue half (r + c <= G - 1), Red half mirrored afterwards.
const grid = new Uint8Array(G * G);
const idx = (r, c) => r * G + c;
for (let r = 0; r < G; r += 1) {
  for (let c = 0; c < G; c += 1) {
    if (r + c > G - 1) continue;
    const x = cellX(r);
    const z = cellZ(c);
    const [px, py] = toPx(x, z);
    let k = classifyCell(r, c);
    if (inBasePlaza(x, z)) {
      k = C.PLAZA;
    } else if (k === C.PLAZA) {
      k = C.ROCK; // bright grey outside the base = boulders
    }
    grid[idx(r, c)] = k;
  }
}

// ---- 2. Smooth: majority over 3x3 cells for wall vs open, so stray pixels do not make walls.
const isWall = (k) => k === C.ROCK || k === C.TREE || k === C.BASEWALL;
{
  const src = Uint8Array.from(grid);
  for (let r = 1; r < G - 1; r += 1) {
    for (let c = 1; c < G - 1; c += 1) {
      if (r + c > G - 1) continue;
      let walls = 0;
      for (let j = -1; j <= 1; j += 1) for (let i = -1; i <= 1; i += 1) if (isWall(src[idx(r + j, c + i)])) walls += 1;
      const k = src[idx(r, c)];
      if (isWall(k) && walls <= 3) grid[idx(r, c)] = C.GRASS;
      else if (!isWall(k) && k !== C.WATER && k !== C.PLAZA && walls >= 7) grid[idx(r, c)] = C.TREE;
    }
  }
}

// ---- 3. Gameplay clearances (always walkable).
function clearDisc(x, z, rad, k) {
  for (let r = 0; r < G; r += 1) {
    for (let c = 0; c < G; c += 1) {
      if (r + c > G - 1) continue;
      if (Math.hypot(cellX(r) - x, cellZ(c) - z) <= rad && !WALKABLE.has(grid[idx(r, c)])) grid[idx(r, c)] = k;
    }
  }
}
for (let r = 0; r < G; r += 1) {
  for (let c = 0; c < G; c += 1) {
    if (r + c > G - 1) continue;
    const x = cellX(r);
    const z = cellZ(c);
    if (laneDist(x, z) <= M.TAM_LO_LANE_HALF_WIDTH - 0.5 && !WALKABLE.has(grid[idx(r, c)])) {
      grid[idx(r, c)] = grid[idx(r, c)] === C.BASEWALL ? C.PLAZA : C.DIRT;
    }
  }
}
for (const s of M.TAM_LO_STRUCTURES) if (s.x + s.z < 0) clearDisc(s.x, s.z, s.radius + 3, C.PLAZA);
clearDisc(M.TAM_LO_FOUNTAINS[0].x, M.TAM_LO_FOUNTAINS[0].z, M.TAM_LO_FOUNTAINS[0].radius + 1, C.PLAZA);
for (const camp of CAMPS_BLUE) clearDisc(camp.x, camp.z, 3.5, C.DIRT);
clearDisc(BOSS_BLUE.x, BOSS_BLUE.z, 5, C.DIRT);

// Base walls / gate posts win over lane carving (exits are exactly the gaps between the posts).
for (let r = 0; r < G; r += 1) {
  for (let c = 0; c < G; c += 1) {
    if (r + c > G - 1) continue;
    if (isBaseWallAt(cellX(r), cellZ(c))) grid[idx(r, c)] = C.BASEWALL;
  }
}

// ---- 4. Remove bush circles < 12m from any tower unless separated by >= 1.5m hard wall; turn removed discs to TREE.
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
  for (let r = 0; r < G; r += 1) {
    for (let c = 0; c < G; c += 1) {
      if (r + c > G - 1) continue;
      if (Math.hypot(cellX(r) - bx, cellZ(c) - bz) <= br && grid[idx(r, c)] !== C.PLAZA && grid[idx(r, c)] !== C.BASEWALL) {
        grid[idx(r, c)] = C.TREE;
      }
    }
  }
}
for (const circles of BUSHES_BLUE) {
  for (const [bx, bz, br] of circles) {
    for (let r = 0; r < G; r += 1) {
      for (let c = 0; c < G; c += 1) {
        if (r + c > G - 1) continue;
        if (Math.hypot(cellX(r) - bx, cellZ(c) - bz) <= br && grid[idx(r, c)] !== C.PLAZA) grid[idx(r, c)] = C.BUSH;
      }
    }
  }
}
console.log('BUSHES REMOVED (<12m tower, wall<1.5m):', JSON.stringify(REMOVED_BUSH_LOG));
console.log('BUSHES KEPT:', JSON.stringify(KEPT_BUSH_LOG));

// ---- 5. Map border is always a wall (cliffs / forest edge, 1.5m).
for (let r = 0; r < G; r += 1) {
  for (let c = 0; c < G; c += 1) {
    if (r < 3 || c < 3 || r >= G - 3 || c >= G - 3) grid[idx(r, c)] = grid[idx(r, c)] === C.PLAZA ? C.BASEWALL : C.ROCK;
  }
}

// ---- 6. Mirror Blue half -> Red half.
for (let r = 0; r < G; r += 1) {
  for (let c = 0; c < G; c += 1) {
    // cells on the river diagonal (r + c = G - 1) pair with each other: keep the r < G/2 one
    if (r + c > G - 1 || (r + c === G - 1 && r >= G / 2)) grid[idx(r, c)] = grid[idx(G - 1 - r, G - 1 - c)];
  }
}

// ---- 7. Connectivity: every open cell must be reachable from the Blue fountain; small pockets become walls,
// pockets that hold a camp / boss get a 3-cell-wide tunnel to the nearest reachable cell.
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
      for (let j = -2; j <= 2; j += 1) {
        for (let i = -2; i <= 2; i += 1) {
          for (const [rr, cc] of [[r0 + j, c0 + i], [G - 1 - (r0 + j), G - 1 - (c0 + i)]]) {
            if (rr < 3 || cc < 3 || rr >= G - 3 || cc >= G - 3) continue;
            if (!WALKABLE.has(grid[idx(rr, cc)])) grid[idx(rr, cc)] = C.DIRT;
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
export const TAM_LO_CAMPS: readonly { readonly x: number; readonly z: number }[] = ${JSON.stringify([...CAMPS_BLUE, ...CAMPS_BLUE.map(mirrorPt)])};
/** Boss pits (stone rings in the river). */
export const TAM_LO_BOSS_PITS: readonly { readonly x: number; readonly z: number }[] = ${JSON.stringify([BOSS_BLUE, mirrorPt(BOSS_BLUE)])};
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
console.log(`grid ${G}x${G}, runs ${runs.length}, walkable ${((open / (G * G)) * 100).toFixed(1)}%`);
