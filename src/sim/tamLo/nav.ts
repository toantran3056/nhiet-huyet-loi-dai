// Deterministic grid collision & A* navigation helpers for Tam Lộ (static terrain, not world state).
import {
  TAM_LO_GRID,
  TAM_LO_GRID_CELL,
  TAM_LO_GRID_SIZE,
  isTamLoWallClass,
  tamLoCellAt,
} from './mapGrid';

export const TAM_LO_BODY_RADIUS = 0.4;
const TAM_LO_SMOOTH_RADIUS = 0.48; // 8cm buffer keeps string-pulled shortcuts clear of 0.25m corner grazing
export const TAM_LO_SEG_STEP = 0.25;
export const TAM_LO_NAV_CACHE_LIMIT = 256;

export interface TamLoNavPoint {
  readonly x: number;
  readonly z: number;
}

const GRID_HALF = (TAM_LO_GRID_SIZE * TAM_LO_GRID_CELL) / 2; // 80m
const COARSE_SIZE = TAM_LO_GRID_SIZE >> 1; // 160 cells along each axis
const COARSE_CELL = TAM_LO_GRID_CELL * 2; // 1m per coarse cell
const COARSE_TOTAL = COARSE_SIZE * COARSE_SIZE; // 25600
const COARSE_MAP_LIMIT = GRID_HALF - TAM_LO_BODY_RADIUS - 0.05;
const INV_FINE_CELL = 1 / TAM_LO_GRID_CELL; // 2

// Flat 1-byte wall bitmap for hot raycast inner loops (avoids nested helper overhead).
const WALL_CELL = new Uint8Array(TAM_LO_GRID_SIZE * TAM_LO_GRID_SIZE);
for (let i = 0; i < WALL_CELL.length; i++) {
  if (isTamLoWallClass(TAM_LO_GRID[i]!)) WALL_CELL[i] = 1;
}

// Fixed 8-neighbor traversal order: 4 cardinals first, then 4 diagonals.
const DR: readonly number[] = [1, 0, -1, 0, 1, 1, -1, -1];
const DC: readonly number[] = [0, 1, 0, -1, 1, -1, 1, -1];
const STEP_COST: readonly number[] = [1000, 1000, 1000, 1000, 1414, 1414, 1414, 1414];

function normZero(n: number): number {
  return n === 0 ? 0 : n;
}

function clampWorldCoord(v: number): number {
  if (v < -COARSE_MAP_LIMIT) return -COARSE_MAP_LIMIT;
  if (v > COARSE_MAP_LIMIT) return COARSE_MAP_LIMIT;
  return v;
}

/**
 * Checks whether a circular body of `radius` at `(x, z)` is clear of Tam Lộ terrain walls.
 * Samples center and 4 cardinal perimeter points `(±radius, 0)` and `(0, ±radius)`.
 */
export function isTamLoBodyClearAt(
  x: number,
  z: number,
  radius = TAM_LO_BODY_RADIUS,
): boolean {
  const cx = (x + GRID_HALF) * INV_FINE_CELL;
  const cz = (z + GRID_HALF) * INV_FINE_CELL;
  const px = (x + radius + GRID_HALF) * INV_FINE_CELL;
  const mx = (x - radius + GRID_HALF) * INV_FINE_CELL;
  const pz = (z + radius + GRID_HALF) * INV_FINE_CELL;
  const mz = (z - radius + GRID_HALF) * INV_FINE_CELL;
  if (
    mx < 0 ||
    mz < 0 ||
    px < 0 ||
    pz < 0 ||
    cx < 0 ||
    cz < 0 ||
    mx >= TAM_LO_GRID_SIZE ||
    mz >= TAM_LO_GRID_SIZE ||
    px >= TAM_LO_GRID_SIZE ||
    pz >= TAM_LO_GRID_SIZE ||
    cx >= TAM_LO_GRID_SIZE ||
    cz >= TAM_LO_GRID_SIZE
  ) {
    return false;
  }
  const r0 = cx | 0;
  const c0 = cz | 0;
  const rp = px | 0;
  const rm = mx | 0;
  const cp = pz | 0;
  const cm = mz | 0;
  return (
    WALL_CELL[r0 * TAM_LO_GRID_SIZE + c0] === 0 &&
    WALL_CELL[rp * TAM_LO_GRID_SIZE + c0] === 0 &&
    WALL_CELL[rm * TAM_LO_GRID_SIZE + c0] === 0 &&
    WALL_CELL[r0 * TAM_LO_GRID_SIZE + cp] === 0 &&
    WALL_CELL[r0 * TAM_LO_GRID_SIZE + cm] === 0
  );
}

/**
 * Checks whether moving straight from `(ax, az)` to `(bx, bz)` stays body-clear every `0.25m`.
 */
export function isTamLoSegmentClear(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  radius = TAM_LO_BODY_RADIUS,
): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  const dist = Math.hypot(dx, dz);
  if (dist <= 1e-9) return isTamLoBodyClearAt(bx, bz, radius);
  const steps = Math.max(1, Math.ceil(dist / TAM_LO_SEG_STEP));
  // Early-reject long blocked rays at endpoints and midpoint/quarters before linear walk.
  if (!isTamLoBodyClearAt(bx, bz, radius)) return false;
  if (steps >= 4) {
    const midT = (steps >> 1) / steps;
    if (!isTamLoBodyClearAt(ax + dx * midT, az + dz * midT, radius)) return false;
  }
  if (steps >= 8) {
    const q1T = (steps >> 2) / steps;
    const q3T = ((steps * 3) >> 2) / steps;
    if (
      !isTamLoBodyClearAt(ax + dx * q1T, az + dz * q1T, radius) ||
      !isTamLoBodyClearAt(ax + dx * q3T, az + dz * q3T, radius)
    ) {
      return false;
    }
  }
  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    const px = ax + dx * t;
    const pz = az + dz * t;
    if (!isTamLoBodyClearAt(px, pz, radius)) return false;
  }
  return true;
}

function traceTamLoGridRay(
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  radius: number,
): { blocked: boolean; x: number; z: number } {
  if (!isTamLoBodyClearAt(fromX, fromZ, radius)) {
    return { blocked: true, x: normZero(fromX), z: normZero(fromZ) };
  }
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  const dist = Math.hypot(dx, dz);
  if (dist <= 1e-9) return { blocked: false, x: normZero(fromX), z: normZero(fromZ) };
  const steps = Math.max(1, Math.ceil(dist / TAM_LO_SEG_STEP));
  let lastX = fromX;
  let lastZ = fromZ;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const px = i === steps ? toX : fromX + dx * t;
    const pz = i === steps ? toZ : fromZ + dz * t;
    if (!isTamLoBodyClearAt(px, pz, radius)) {
      return { blocked: true, x: normZero(lastX), z: normZero(lastZ) };
    }
    lastX = px;
    lastZ = pz;
  }
  return { blocked: false, x: normZero(toX), z: normZero(toZ) };
}

/**
 * Traces segment `(fromX, fromZ) -> (toX, toZ)` every `0.25m`, returning the last valid point
 * before hitting a terrain wall (prevents dash/knockback/teleport from crossing walls).
 */
export function traceTamLoSegment(
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  radius = TAM_LO_BODY_RADIUS,
): { x: number; z: number } {
  const res = traceTamLoGridRay(fromX, fromZ, toX, toZ, radius);
  return { x: res.x, z: res.z };
}

/**
 * Checks whether a straight ranged line of sight from `(ax, az)` to `(bx, bz)` crosses any hard wall
 * (rock 2, tree 3, base wall 7; bushes 4 and shallow water 5 do NOT block).
 */
export function isTamLoSightClear(ax: number, az: number, bx: number, bz: number): boolean {
  return isTamLoSegmentClear(ax, az, bx, bz, 0);
}

/**
 * Traces a straight ranged projectile/beam ray from `(fromX, fromZ)` toward `(toX, toZ)` against hard walls.
 * When blocked, returns `{ hitWall: true, x, z }` at the last clear point right before wall contact.
 */
export function traceTamLoProjectile(
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
): { hitWall: boolean; x: number; z: number } {
  const res = traceTamLoGridRay(fromX, fromZ, toX, toZ, 0);
  return { hitWall: res.blocked, x: res.x, z: res.z };
}

/**
 * Executes one walking step from `(fromX, fromZ)` toward `(candX, candZ)`.
 * If blocked by a terrain wall, tries sliding along X only, then along Z only; else stays put.
 */
export function stepTamLoWalk(
  fromX: number,
  fromZ: number,
  candX: number,
  candZ: number,
  radius = TAM_LO_BODY_RADIUS,
): { x: number; z: number } {
  const fromValid = isTamLoBodyClearAt(fromX, fromZ, radius);
  if (!fromValid) {
    if (isTamLoBodyClearAt(candX, candZ, radius)) {
      return { x: normZero(candX), z: normZero(candZ) };
    }
    if (Math.abs(candX - fromX) > 1e-9 && isTamLoBodyClearAt(candX, fromZ, radius)) {
      return { x: normZero(candX), z: normZero(fromZ) };
    }
    if (Math.abs(candZ - fromZ) > 1e-9 && isTamLoBodyClearAt(fromX, candZ, radius)) {
      return { x: normZero(fromX), z: normZero(candZ) };
    }
    return { x: normZero(fromX), z: normZero(fromZ) };
  }
  if (isTamLoSegmentClear(fromX, fromZ, candX, candZ, radius)) {
    return { x: normZero(candX), z: normZero(candZ) };
  }
  if (
    Math.abs(candX - fromX) > 1e-9 &&
    isTamLoSegmentClear(fromX, fromZ, candX, fromZ, radius)
  ) {
    return { x: normZero(candX), z: normZero(fromZ) };
  }
  if (
    Math.abs(candZ - fromZ) > 1e-9 &&
    isTamLoSegmentClear(fromX, fromZ, fromX, candZ, radius)
  ) {
    return { x: normZero(fromX), z: normZero(candZ) };
  }
  return { x: normZero(fromX), z: normZero(fromZ) };
}

// --- Static 1m coarse grid derived purely from TAM_LO_GRID ---

const COARSE_WALL = new Uint8Array(COARSE_TOTAL);
const COARSE_WCNT = new Uint8Array(COARSE_TOTAL);
const ANCHOR_VALID = new Uint8Array(COARSE_TOTAL);
const ANCHOR_X = new Float64Array(COARSE_TOTAL);
const ANCHOR_Z = new Float64Array(COARSE_TOTAL);
const ADJ_CLEAR = new Uint8Array(COARSE_TOTAL);
const MAIN_COMP = new Uint8Array(COARSE_TOTAL);

function pickCellAnchor(cr: number, cc: number): { ok: boolean; x: number; z: number } {
  const cx = -GRID_HALF + cr + 0.5;
  const cz = -GRID_HALF + cc + 0.5;
  // Prefer dead-center when generously clear (keeps mid-corridor symmetric), else 0.25m subcenters
  // away from 0.5m fine-cell seams, then edge midpoints.
  if (isTamLoBodyClearAt(cx, cz, 0.55)) {
    return { ok: true, x: normZero(cx), z: normZero(cz) };
  }
  const offsets: readonly [number, number][] = [
    [-0.25, -0.25],
    [0.25, -0.25],
    [-0.25, 0.25],
    [0.25, 0.25],
    [0, -0.25],
    [0, 0.25],
    [-0.25, 0],
    [0.25, 0],
    [0, 0],
  ];
  for (const margin of [0.45, TAM_LO_BODY_RADIUS]) {
    for (let i = 0; i < offsets.length; i++) {
      const px = cx + offsets[i]![0];
      const pz = cz + offsets[i]![1];
      if (isTamLoBodyClearAt(px, pz, margin)) {
        return { ok: true, x: normZero(px), z: normZero(pz) };
      }
    }
  }
  return { ok: false, x: normZero(cx), z: normZero(cz) };
}

function initCoarseGrid(): void {
  for (let cr = 0; cr < COARSE_SIZE; cr++) {
    const fx0 = -GRID_HALF + cr + 0.25;
    const fx1 = fx0 + TAM_LO_GRID_CELL;
    for (let cc = 0; cc < COARSE_SIZE; cc++) {
      const fz0 = -GRID_HALF + cc + 0.25;
      const fz1 = fz0 + TAM_LO_GRID_CELL;
      const wcnt =
        (isTamLoWallClass(tamLoCellAt(fx0, fz0)) ? 1 : 0) +
        (isTamLoWallClass(tamLoCellAt(fx1, fz0)) ? 1 : 0) +
        (isTamLoWallClass(tamLoCellAt(fx0, fz1)) ? 1 : 0) +
        (isTamLoWallClass(tamLoCellAt(fx1, fz1)) ? 1 : 0);
      const idx = cr * COARSE_SIZE + cc;
      COARSE_WCNT[idx] = wcnt;
      COARSE_WALL[idx] = wcnt >= 3 ? 1 : 0;
      if (COARSE_WALL[idx] === 0) {
        const anchor = pickCellAnchor(cr, cc);
        if (anchor.ok) {
          ANCHOR_VALID[idx] = 1;
          ANCHOR_X[idx] = anchor.x;
          ANCHOR_Z[idx] = anchor.z;
        }
      }
    }
  }

  for (let cr = 0; cr < COARSE_SIZE; cr++) {
    for (let cc = 0; cc < COARSE_SIZE; cc++) {
      const u = cr * COARSE_SIZE + cc;
      if (ANCHOR_VALID[u] === 0) continue;
      let mask = 0;
      const ux = ANCHOR_X[u]!;
      const uz = ANCHOR_Z[u]!;
      for (let k = 0; k < 8; k++) {
        const nr = cr + DR[k]!;
        const nc = cc + DC[k]!;
        if (nr < 0 || nc < 0 || nr >= COARSE_SIZE || nc >= COARSE_SIZE) continue;
        const v = nr * COARSE_SIZE + nc;
        if (ANCHOR_VALID[v] === 0) continue;
        if (k >= 4) {
          // Forbid cutting across coarse wall corners on diagonals.
          const o1 = (cr + DR[k]!) * COARSE_SIZE + cc;
          const o2 = cr * COARSE_SIZE + (cc + DC[k]!);
          if (COARSE_WALL[o1] !== 0 || COARSE_WALL[o2] !== 0) continue;
        }
        if (isTamLoSegmentClear(ux, uz, ANCHOR_X[v]!, ANCHOR_Z[v]!, TAM_LO_BODY_RADIUS)) {
          mask |= 1 << k;
        }
      }
      ADJ_CLEAR[u] = mask;
    }
  }

  // Enforce strict undirected symmetry on ADJ_CLEAR so ALT landmark distances satisfy the
  // triangle inequality cleanly. OPP_K maps direction k -> opposite direction in DR/DC.
  const OPP_K: readonly number[] = [2, 3, 0, 1, 7, 6, 5, 4];
  for (let cr = 0; cr < COARSE_SIZE; cr++) {
    for (let cc = 0; cc < COARSE_SIZE; cc++) {
      const u = cr * COARSE_SIZE + cc;
      let mask = ADJ_CLEAR[u]!;
      if (mask === 0) continue;
      for (let k = 0; k < 8; k++) {
        if ((mask & (1 << k)) === 0) continue;
        const v = (cr + DR[k]!) * COARSE_SIZE + (cc + DC[k]!);
        if ((ADJ_CLEAR[v]! & (1 << OPP_K[k]!)) === 0) {
          mask &= ~(1 << k);
        }
      }
      ADJ_CLEAR[u] = mask;
    }
  }

  // Compute main connected component seeded from Blue fountain (-71, -71) -> coarse (9, 9).
  const seedCr = Math.floor((-71 + GRID_HALF) / COARSE_CELL);
  const seedCc = Math.floor((-71 + GRID_HALF) / COARSE_CELL);
  const seed = seedCr * COARSE_SIZE + seedCc;
  if (ANCHOR_VALID[seed] === 1) {
    const queue = new Int32Array(COARSE_TOTAL);
    let head = 0;
    let tail = 0;
    MAIN_COMP[seed] = 1;
    queue[tail++] = seed;
    while (head < tail) {
      const u = queue[head++]!;
      const ur = (u / COARSE_SIZE) | 0;
      const uc = u - ur * COARSE_SIZE;
      const mask = ADJ_CLEAR[u]!;
      for (let k = 0; k < 8; k++) {
        if ((mask & (1 << k)) === 0) continue;
        const v = (ur + DR[k]!) * COARSE_SIZE + (uc + DC[k]!);
        if (MAIN_COMP[v] === 0) {
          MAIN_COMP[v] = 1;
          queue[tail++] = v;
        }
      }
    }
  }
}

initCoarseGrid();

function worldToCoarseCell(x: number, z: number): { cr: number; cc: number } {
  const cx = clampWorldCoord(x);
  const cz = clampWorldCoord(z);
  const cr = Math.max(0, Math.min(COARSE_SIZE - 1, Math.floor((cx + GRID_HALF) / COARSE_CELL)));
  const cc = Math.max(0, Math.min(COARSE_SIZE - 1, Math.floor((cz + GRID_HALF) / COARSE_CELL)));
  return { cr, cc };
}

/**
 * Finds the nearest point `(px, pz)` where a circular body of `radius` is clear of Tam Lộ walls.
 */
export function nearestTamLoWalkablePoint(
  x: number,
  z: number,
  radius = TAM_LO_BODY_RADIUS,
): { x: number; z: number } {
  if (isTamLoBodyClearAt(x, z, radius)) {
    return { x: normZero(x), z: normZero(z) };
  }
  const cx = clampWorldCoord(x);
  const cz = clampWorldCoord(z);
  const baseIx = Math.round(cx / TAM_LO_SEG_STEP);
  const baseIz = Math.round(cz / TAM_LO_SEG_STEP);

  let bestX = cx;
  let bestZ = cz;
  let bestDistSq = Infinity;
  let stopRing = 32; // up to 8m local search before falling back to coarse scan

  for (let ring = 0; ring <= stopRing; ring++) {
    for (let dx = -ring; dx <= ring; dx++) {
      for (let dz = -ring; dz <= ring; dz++) {
        if (ring > 0 && Math.abs(dx) !== ring && Math.abs(dz) !== ring) continue;
        const px = (baseIx + dx) * TAM_LO_SEG_STEP;
        const pz = (baseIz + dz) * TAM_LO_SEG_STEP;
        if (
          px < -COARSE_MAP_LIMIT ||
          px > COARSE_MAP_LIMIT ||
          pz < -COARSE_MAP_LIMIT ||
          pz > COARSE_MAP_LIMIT
        ) {
          continue;
        }
        if (!isTamLoBodyClearAt(px, pz, radius)) continue;
        const dSq = (px - x) * (px - x) + (pz - z) * (pz - z);
        if (
          dSq < bestDistSq - 1e-12 ||
          (Math.abs(dSq - bestDistSq) <= 1e-12 &&
            (px < bestX - 1e-12 || (Math.abs(px - bestX) <= 1e-12 && pz < bestZ)))
        ) {
          bestDistSq = dSq;
          bestX = px;
          bestZ = pz;
          const maxRingNeeded = Math.ceil(Math.sqrt(bestDistSq) / TAM_LO_SEG_STEP) + 1;
          if (maxRingNeeded < stopRing) stopRing = maxRingNeeded;
        }
      }
    }
  }
  if (Number.isFinite(bestDistSq)) {
    return { x: normZero(bestX), z: normZero(bestZ) };
  }

  // Global coarse fallback (e.g., query deep inside a huge rock plateau).
  for (let i = 0; i < COARSE_TOTAL; i++) {
    if (ANCHOR_VALID[i] === 0) continue;
    const px = ANCHOR_X[i]!;
    const pz = ANCHOR_Z[i]!;
    if (radius > TAM_LO_BODY_RADIUS && !isTamLoBodyClearAt(px, pz, radius)) continue;
    const dSq = (px - x) * (px - x) + (pz - z) * (pz - z);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestX = px;
      bestZ = pz;
    }
  }
  return { x: normZero(bestX), z: normZero(bestZ) };
}

function findNearestValidCoarseCell(x: number, z: number, requireMainComp: boolean): number {
  const { cr, cc } = worldToCoarseCell(x, z);
  const direct = cr * COARSE_SIZE + cc;
  if (ANCHOR_VALID[direct] === 1 && (!requireMainComp || MAIN_COMP[direct] === 1)) {
    return direct;
  }
  let bestCell = -1;
  let bestDistSq = Infinity;
  let stopRing = 48;
  for (let ring = 1; ring <= stopRing; ring++) {
    const rMin = Math.max(0, cr - ring);
    const rMax = Math.min(COARSE_SIZE - 1, cr + ring);
    const cMin = Math.max(0, cc - ring);
    const cMax = Math.min(COARSE_SIZE - 1, cc + ring);
    for (let r = rMin; r <= rMax; r++) {
      for (let c = cMin; c <= cMax; c++) {
        if (r !== cr - ring && r !== cr + ring && c !== cc - ring && c !== cc + ring) continue;
        const idx = r * COARSE_SIZE + c;
        if (ANCHOR_VALID[idx] === 0) continue;
        if (requireMainComp && MAIN_COMP[idx] === 0) continue;
        const dx = ANCHOR_X[idx]! - x;
        const dz = ANCHOR_Z[idx]! - z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq - 1e-12 || (Math.abs(dSq - bestDistSq) <= 1e-12 && idx < bestCell)) {
          bestDistSq = dSq;
          bestCell = idx;
          const needed = Math.ceil(Math.sqrt(bestDistSq)) + 2;
          if (needed < stopRing) stopRing = needed;
        }
      }
    }
  }
  if (bestCell >= 0) return bestCell;

  for (let idx = 0; idx < COARSE_TOTAL; idx++) {
    if (ANCHOR_VALID[idx] === 0) continue;
    if (requireMainComp && MAIN_COMP[idx] === 0) continue;
    const dx = ANCHOR_X[idx]! - x;
    const dz = ANCHOR_Z[idx]! - z;
    const dSq = dx * dx + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestCell = idx;
    }
  }
  return bestCell >= 0 ? bestCell : 0;
}

// --- Preallocated deterministic A* scratch buffers + 256-entry path cache ---

const G_SCORE = new Int32Array(COARSE_TOTAL);
const PARENT = new Int32Array(COARSE_TOTAL);
const SEEN_STAMP = new Uint32Array(COARSE_TOTAL);
const CLOSED_STAMP = new Uint32Array(COARSE_TOTAL);
const HEAP_NODE = new Int32Array(COARSE_TOTAL * 2);
const HEAP_F = new Int32Array(COARSE_TOTAL * 2);
let astarStamp = 0;

function heapPush(size: number, node: number, f: number): number {
  let i = size;
  while (i > 0) {
    const p = (i - 1) >> 1;
    const pf = HEAP_F[p]!;
    const pn = HEAP_NODE[p]!;
    if (f > pf || (f === pf && node >= pn)) break;
    HEAP_NODE[i] = pn;
    HEAP_F[i] = pf;
    i = p;
  }
  HEAP_NODE[i] = node;
  HEAP_F[i] = f;
  return size + 1;
}

function heapPop(size: number): { nextSize: number; node: number } {
  const top = HEAP_NODE[0]!;
  const lastSize = size - 1;
  if (lastSize > 0) {
    const node = HEAP_NODE[lastSize]!;
    const f = HEAP_F[lastSize]!;
    let i = 0;
    const half = lastSize >> 1;
    while (i < half) {
      let c = (i << 1) + 1;
      const r = c + 1;
      if (
        r < lastSize &&
        (HEAP_F[r]! < HEAP_F[c]! || (HEAP_F[r]! === HEAP_F[c]! && HEAP_NODE[r]! < HEAP_NODE[c]!))
      ) {
        c = r;
      }
      const cf = HEAP_F[c]!;
      const cn = HEAP_NODE[c]!;
      if (f < cf || (f === cf && node <= cn)) break;
      HEAP_NODE[i] = cn;
      HEAP_F[i] = cf;
      i = c;
    }
    HEAP_NODE[i] = node;
    HEAP_F[i] = f;
  }
  return { nextSize: lastSize, node: top };
}

const INF_DIST = 0x3fffffff;
const LANDMARK_COORDS: readonly [number, number][] = [
  [-70, -70],
  [70, 70],
  [-70, 70],
  [70, -70],
  [0, 0],
  [-42, 0],
  [42, 0],
  [0, -42],
  [0, 42],
  [-35, 35],
  [35, -35],
  [-62, 18],
  [62, -18],
];
const CELL_R = new Uint8Array(COARSE_TOTAL);
const CELL_C = new Uint8Array(COARSE_TOTAL);
for (let i = 0; i < COARSE_TOTAL; i++) {
  CELL_R[i] = (i / COARSE_SIZE) | 0;
  CELL_C[i] = i - CELL_R[i]! * COARSE_SIZE;
}
const LANDMARK_DISTS: Int32Array[] = [];

function initLandmarks(): void {
  for (let li = 0; li < LANDMARK_COORDS.length; li++) {
    const [lx, lz] = LANDMARK_COORDS[li]!;
    const seed = findNearestValidCoarseCell(lx, lz, true);
    const dists = new Int32Array(COARSE_TOTAL);
    dists.fill(INF_DIST);
    if (MAIN_COMP[seed] === 1) {
      astarStamp++;
      const stamp = astarStamp;
      SEEN_STAMP[seed] = stamp;
      dists[seed] = 0;
      let heapSize = heapPush(0, seed, 0);
      while (heapSize > 0) {
        const popped = heapPop(heapSize);
        heapSize = popped.nextSize;
        const u = popped.node;
        if (CLOSED_STAMP[u] === stamp) continue;
        CLOSED_STAMP[u] = stamp;
        const ur = (u / COARSE_SIZE) | 0;
        const uc = u - ur * COARSE_SIZE;
        const baseG = dists[u]!;
        const adjMask = ADJ_CLEAR[u]!;
        for (let k = 0; k < 8; k++) {
          if ((adjMask & (1 << k)) === 0) continue;
          const v = (ur + DR[k]!) * COARSE_SIZE + (uc + DC[k]!);
          if (CLOSED_STAMP[v] === stamp) continue;
          const tentG = baseG + STEP_COST[k]!;
          if (tentG < dists[v]!) {
            dists[v] = tentG;
            SEEN_STAMP[v] = stamp;
            heapSize = heapPush(heapSize, v, tentG);
          }
        }
      }
    }
    LANDMARK_DISTS.push(dists);
  }
}

initLandmarks();

function altHeuristic(u: number, goalCell: number, goalR: number, goalC: number, useAlt: boolean): number {
  const ur = CELL_R[u]!;
  const uc = CELL_C[u]!;
  const dr = Math.abs(ur - goalR);
  const dc = Math.abs(uc - goalC);
  const minD = dr < dc ? dr : dc;
  const maxD = dr > dc ? dr : dc;
  let best = 1000 * maxD + 414 * minD;
  if (useAlt) {
    for (let li = 0; li < LANDMARK_DISTS.length; li++) {
      const ld = LANDMARK_DISTS[li]!;
      const du = ld[u]!;
      const dg = ld[goalCell]!;
      if (du < INF_DIST && dg < INF_DIST) {
        const diff = du >= dg ? du - dg : dg - du;
        if (diff > best) best = diff;
      }
    }
  }
  return best;
}

const navCache = new Map<number, readonly TamLoNavPoint[]>();

/** Clears the static module-level coarse path cache (determinism/testing utility). */
export function clearTamLoNavCache(): void {
  navCache.clear();
}

function runCoarseAStar(startCell: number, goalCell: number, strictClear: boolean): readonly TamLoNavPoint[] {
  if (startCell === goalCell) {
    return ANCHOR_VALID[startCell] === 1
      ? [{ x: ANCHOR_X[startCell]!, z: ANCHOR_Z[startCell]! }]
      : [];
  }
  astarStamp++;
  if (astarStamp >= 0xfffffffe) {
    SEEN_STAMP.fill(0);
    CLOSED_STAMP.fill(0);
    astarStamp = 1;
  }
  const stamp = astarStamp;
  const goalR = (goalCell / COARSE_SIZE) | 0;
  const goalC = goalCell - goalR * COARSE_SIZE;
  const useAlt = strictClear && MAIN_COMP[startCell] === 1 && MAIN_COMP[goalCell] === 1;

  SEEN_STAMP[startCell] = stamp;
  G_SCORE[startCell] = 0;
  PARENT[startCell] = -1;
  let heapSize = heapPush(0, startCell, altHeuristic(startCell, goalCell, goalR, goalC, useAlt));

  let found = false;
  while (heapSize > 0) {
    const popped = heapPop(heapSize);
    heapSize = popped.nextSize;
    const u = popped.node;
    if (CLOSED_STAMP[u] === stamp) continue;
    CLOSED_STAMP[u] = stamp;
    if (u === goalCell) {
      found = true;
      break;
    }
    const ur = CELL_R[u]!;
    const uc = CELL_C[u]!;
    const baseG = G_SCORE[u]!;
    const adjMask = ADJ_CLEAR[u]!;

    for (let k = 0; k < 8; k++) {
      const clearEdge = (adjMask & (1 << k)) !== 0;
      if (strictClear && !clearEdge) continue;
      const nr = ur + DR[k]!;
      const nc = uc + DC[k]!;
      if (nr < 0 || nc < 0 || nr >= COARSE_SIZE || nc >= COARSE_SIZE) continue;
      const v = nr * COARSE_SIZE + nc;
      if (CLOSED_STAMP[v] === stamp) continue;
      if (ANCHOR_VALID[v] === 0) continue;
      if (k >= 4) {
        const o1 = (ur + DR[k]!) * COARSE_SIZE + uc;
        const o2 = ur * COARSE_SIZE + (uc + DC[k]!);
        if (COARSE_WALL[o1] !== 0 || COARSE_WALL[o2] !== 0) continue;
      }

      const wPenalty = strictClear ? 0 : COARSE_WCNT[v]! * 120 + (clearEdge ? 0 : 4000);
      const tentG = baseG + STEP_COST[k]! + wPenalty;
      if (SEEN_STAMP[v] !== stamp || tentG < G_SCORE[v]!) {
        SEEN_STAMP[v] = stamp;
        G_SCORE[v] = tentG;
        PARENT[v] = u;
        heapSize = heapPush(heapSize, v, tentG + altHeuristic(v, goalCell, goalR, goalC, useAlt));
      }
    }
  }

  if (!found) return [];
  const reversed: TamLoNavPoint[] = [];
  let cur = goalCell;
  while (cur >= 0) {
    reversed.push({ x: ANCHOR_X[cur]!, z: ANCHOR_Z[cur]! });
    cur = PARENT[cur]!;
  }
  reversed.reverse();
  return reversed;
}

function smoothCoarsePath(raw: readonly TamLoNavPoint[]): readonly TamLoNavPoint[] {
  if (raw.length <= 2) return raw;
  // Always keep raw[0] (start cell anchor) so heroes tucked near a wall corner still have a
  // nearby visible fallback point without triggering local fine BFS.
  const out: TamLoNavPoint[] = [raw[0]!];
  let idx = 0;
  const lastIdx = raw.length - 1;
  while (idx < lastIdx) {
    const anchor = raw[idx]!;
    // Exponential jump + binary search finds furthest contiguous clear LOS in O(log step) checks.
    let step = 2;
    let lo = idx + 1;
    let hi = lastIdx;
    while (idx + step <= lastIdx) {
      const cand = raw[idx + step]!;
      if (isTamLoSegmentClear(anchor.x, anchor.z, cand.x, cand.z, TAM_LO_SMOOTH_RADIUS)) {
        lo = idx + step;
        step <<= 1;
      } else {
        hi = idx + step - 1;
        break;
      }
    }
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      const cand = raw[mid]!;
      if (isTamLoSegmentClear(anchor.x, anchor.z, cand.x, cand.z, TAM_LO_SMOOTH_RADIUS)) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    out.push(raw[lo]!);
    idx = lo;
  }
  return out;
}

function getCoarsePathCached(startCell: number, goalCell: number): readonly TamLoNavPoint[] {
  const key = startCell * COARSE_TOTAL + goalCell;
  const hit = navCache.get(key);
  if (hit !== undefined) {
    // LRU promotion in deterministic insertion order.
    navCache.delete(key);
    navCache.set(key, hit);
    return hit;
  }

  const bothMain = MAIN_COMP[startCell] === 1 && MAIN_COMP[goalCell] === 1;
  let raw: readonly TamLoNavPoint[];
  if (bothMain) {
    raw = runCoarseAStar(startCell, goalCell, true);
  } else {
    // Only attempt raw non-strict coarse A* when very close (e.g. stepping inside a pit mouth);
    // cross-map trips route via MAIN_COMP directly with ALT heuristic to avoid whole-map scans.
    const dr = Math.abs(CELL_R[startCell]! - CELL_R[goalCell]!);
    const dc = Math.abs(CELL_C[startCell]! - CELL_C[goalCell]!);
    raw = dr + dc <= 16 ? runCoarseAStar(startCell, goalCell, false) : [];
    if (raw.length === 0) {
      const safeStart =
        MAIN_COMP[startCell] === 1
          ? startCell
          : findNearestValidCoarseCell(ANCHOR_X[startCell]!, ANCHOR_Z[startCell]!, true);
      const safeGoal =
        MAIN_COMP[goalCell] === 1
          ? goalCell
          : findNearestValidCoarseCell(ANCHOR_X[goalCell]!, ANCHOR_Z[goalCell]!, true);
      raw = runCoarseAStar(safeStart, safeGoal, true);
    }
  }
  const path = smoothCoarsePath(raw);
  if (navCache.size >= TAM_LO_NAV_CACHE_LIMIT) {
    const oldestKey = navCache.keys().next().value;
    if (oldestKey !== undefined) navCache.delete(oldestKey);
  }
  navCache.set(key, path);
  return path;
}

const BFS_MAX_SPAN = 64; // ±16m on 0.25m lattice
const BFS_STRIDE = BFS_MAX_SPAN * 2 + 1;
const BFS_TOTAL = BFS_STRIDE * BFS_STRIDE;
const BFS_SEEN_STAMP = new Uint32Array(BFS_TOTAL);
const BFS_PARENT = new Int32Array(BFS_TOTAL);
const BFS_PX = new Float64Array(BFS_TOTAL);
const BFS_PZ = new Float64Array(BFS_TOTAL);
const BFS_Q = new Int32Array(BFS_TOTAL);
let bfsStamp = 0;

/**
 * Local 0.25m 8-direction BFS fallback used when coarse anchors cannot connect directly
 * (e.g., 1m-wide boss pit mouths or thin corners between exact float coordinates).
 */
function fineLocalBypass(
  fromX: number,
  fromZ: number,
  targetX: number,
  targetZ: number,
): TamLoNavPoint | null {
  bfsStamp++;
  if (bfsStamp >= 0xfffffffe) {
    BFS_SEEN_STAMP.fill(0);
    bfsStamp = 1;
  }
  const stamp = bfsStamp;
  const maxSpan = BFS_MAX_SPAN;
  const stride = BFS_STRIDE;
  const startIx = Math.round(fromX / TAM_LO_SEG_STEP);
  const startIz = Math.round(fromZ / TAM_LO_SEG_STEP);
  const goalIx = Math.round(targetX / TAM_LO_SEG_STEP);
  const goalIz = Math.round(targetZ / TAM_LO_SEG_STEP);

  const sIdx = maxSpan * stride + maxSpan;
  BFS_SEEN_STAMP[sIdx] = stamp;
  BFS_PARENT[sIdx] = -1;
  BFS_PX[sIdx] = fromX;
  BFS_PZ[sIdx] = fromZ;
  let head = 0;
  let tail = 1;
  BFS_Q[0] = sIdx;

  let bestIdx = -1;
  let bestScore = Math.hypot(targetX - fromX, targetZ - fromZ);

  const maxPops = 2400;
  let pops = 0;
  while (head < tail && pops < maxPops) {
    const u = BFS_Q[head++]!;
    pops++;
    const ur = (u / stride) | 0;
    const uc = u - ur * stride;
    const ux = BFS_PX[u]!;
    const uz = BFS_PZ[u]!;
    const gx = startIx + (ur - maxSpan);
    const gz = startIz + (uc - maxSpan);

    if (
      u !== sIdx &&
      Math.abs(gx - goalIx) <= 1 &&
      Math.abs(gz - goalIz) <= 1 &&
      isTamLoSegmentClear(ux, uz, targetX, targetZ, TAM_LO_BODY_RADIUS)
    ) {
      bestIdx = u;
      break;
    }

    const dToTarget = Math.hypot(targetX - ux, targetZ - uz);
    if (u !== sIdx && dToTarget < bestScore - 0.15) {
      bestScore = dToTarget;
      bestIdx = u;
    }

    for (let k = 0; k < 8; k++) {
      const nr = ur + DR[k]!;
      const nc = uc + DC[k]!;
      if (nr < 0 || nc < 0 || nr >= stride || nc >= stride) continue;
      const v = nr * stride + nc;
      if (BFS_SEEN_STAMP[v] === stamp) continue;
      const vx = (startIx + (nr - maxSpan)) * TAM_LO_SEG_STEP;
      const vz = (startIz + (nc - maxSpan)) * TAM_LO_SEG_STEP;
      if (!isTamLoBodyClearAt(vx, vz, TAM_LO_BODY_RADIUS)) continue;
      if (k >= 4) {
        const ax = (startIx + (ur + DR[k]! - maxSpan)) * TAM_LO_SEG_STEP;
        const bz = (startIz + (uc + DC[k]! - maxSpan)) * TAM_LO_SEG_STEP;
        if (!isTamLoBodyClearAt(ax, uz, TAM_LO_BODY_RADIUS) || !isTamLoBodyClearAt(ux, bz, TAM_LO_BODY_RADIUS)) {
          continue;
        }
      }
      BFS_SEEN_STAMP[v] = stamp;
      BFS_PARENT[v] = u;
      BFS_PX[v] = vx;
      BFS_PZ[v] = vz;
      BFS_Q[tail++] = v;
    }
  }

  if (bestIdx < 0) return null;
  const nodes: number[] = [];
  let cur = bestIdx;
  while (cur >= 0) {
    nodes.push(cur);
    cur = BFS_PARENT[cur]!;
  }
  nodes.reverse();
  for (let i = nodes.length - 1; i >= 1; i--) {
    const idx = nodes[i]!;
    const wx = BFS_PX[idx]!;
    const wz = BFS_PZ[idx]!;
    if (isTamLoSegmentClear(fromX, fromZ, wx, wz, TAM_LO_BODY_RADIUS)) {
      return { x: normZero(wx), z: normZero(wz) };
    }
  }
  return { x: normZero(BFS_PX[nodes[1]!]!), z: normZero(BFS_PZ[nodes[1]!]!) };
}

/**
 * Returns the next deterministic straight-line waypoint `{ x, z }` from `(fromX, fromZ)` toward
 * `(toX, toZ)` on the Tam Lộ grid.
 * - Snaps `(toX, toZ)` to the nearest walkable point if inside a terrain wall.
 * - Returns that destination directly if straight-line movement (`0.4m` body) is unobstructed.
 */
export function tamLoNextWaypoint(
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
): { x: number; z: number } {
  const dest = isTamLoBodyClearAt(toX, toZ, TAM_LO_BODY_RADIUS)
    ? { x: normZero(toX), z: normZero(toZ) }
    : nearestTamLoWalkablePoint(toX, toZ, TAM_LO_BODY_RADIUS);

  if (Math.hypot(dest.x - fromX, dest.z - fromZ) <= 1e-6) {
    return dest;
  }

  const fromClear = isTamLoBodyClearAt(fromX, fromZ, TAM_LO_BODY_RADIUS);
  const origin = fromClear
    ? { x: normZero(fromX), z: normZero(fromZ) }
    : nearestTamLoWalkablePoint(fromX, fromZ, TAM_LO_BODY_RADIUS);

  if (isTamLoSegmentClear(origin.x, origin.z, dest.x, dest.z, TAM_LO_BODY_RADIUS)) {
    return dest;
  }

  const startCell = findNearestValidCoarseCell(origin.x, origin.z, false);
  const goalCell = findNearestValidCoarseCell(dest.x, dest.z, false);
  const coarsePath = getCoarsePathCached(startCell, goalCell);

  // Build candidate targets along the coarse route ending at `dest` and string-pull from the end
  // to pick the furthest waypoint directly reachable in a straight line from `origin`.
  if (coarsePath.length > 0) {
    // Advance past any waypoint we are already standing on, then scan forward along the
    // smoothed corners so typical ticks make only 1-2 short raycasts instead of full tail checks.
    let startIdx = 0;
    while (
      startIdx < coarsePath.length &&
      Math.hypot(coarsePath[startIdx]!.x - origin.x, coarsePath[startIdx]!.z - origin.z) <= 0.05
    ) {
      startIdx++;
    }
    if (startIdx + 1 < coarsePath.length) {
      const wNext = coarsePath[startIdx + 1]!;
      if (isTamLoSegmentClear(origin.x, origin.z, wNext.x, wNext.z, TAM_LO_BODY_RADIUS)) {
        let best = wNext;
        for (let i = startIdx + 2; i < coarsePath.length; i++) {
          const wp = coarsePath[i]!;
          if (!isTamLoSegmentClear(origin.x, origin.z, wp.x, wp.z, TAM_LO_BODY_RADIUS)) break;
          best = wp;
        }
        return best;
      }
    }
    // Try downstream waypoints (indices >= 1) before falling back to coarsePath[0] (current cell anchor)
    // so tiny corner grazing never pulls the unit backward into an oscillation loop.
    for (let i = coarsePath.length - 1; i >= 1; i--) {
      const wp = coarsePath[i]!;
      if (
        Math.hypot(wp.x - origin.x, wp.z - origin.z) > 0.05 &&
        isTamLoSegmentClear(origin.x, origin.z, wp.x, wp.z, TAM_LO_BODY_RADIUS)
      ) {
        return wp;
      }
    }
    // Thin corner or narrow bottleneck between `origin` and downstream coarse route: bypass locally forward.
    for (let i = 1; i < Math.min(coarsePath.length, 6); i++) {
      const wp = coarsePath[i]!;
      if (Math.hypot(wp.x - origin.x, wp.z - origin.z) <= 16) {
        const bypass = fineLocalBypass(origin.x, origin.z, wp.x, wp.z);
        if (bypass) return bypass;
      }
    }
    if (
      Math.hypot(coarsePath[0]!.x - origin.x, coarsePath[0]!.z - origin.z) > 0.05 &&
      isTamLoSegmentClear(origin.x, origin.z, coarsePath[0]!.x, coarsePath[0]!.z, TAM_LO_BODY_RADIUS)
    ) {
      return coarsePath[0]!;
    }
    if (Math.hypot(coarsePath[0]!.x - origin.x, coarsePath[0]!.z - origin.z) <= 16) {
      const bypass = fineLocalBypass(origin.x, origin.z, coarsePath[0]!.x, coarsePath[0]!.z);
      if (bypass) return bypass;
    }
  }

  const directBypass = fineLocalBypass(origin.x, origin.z, dest.x, dest.z);
  if (directBypass) return directBypass;

  return coarsePath.length > 0 ? coarsePath[0]! : dest;
}
