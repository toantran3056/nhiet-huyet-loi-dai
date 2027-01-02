// Deterministic grid collision & A* navigation helpers for Tam Lộ (static terrain, not world state).
import { hypot2 } from '../hypot';
import {
  TAM_LO_GRID,
  TAM_LO_GRID_CELL,
  TAM_LO_GRID_SIZE,
  isTamLoWallClass,
  tamLoCellAt,
} from './mapGrid';

export const TAM_LO_BODY_RADIUS = 0.4;
/** 21c: string-pulled / straight-line shortcuts keep this much centre clearance from walls & structures. */
export const TAM_LO_NAV_SMOOTH_RADIUS = TAM_LO_BODY_RADIUS + 0.3;
/** 21c: A* adds an extra cost to coarse cells whose anchor is closer than this to a wall (or structure). */
export const TAM_LO_NAV_WALL_BAND = 1.0;
/** 21c: A* extra cost per metre of missing clearance inside the wall band (one straight cell step = 1000). */
export const TAM_LO_NAV_WALL_COST = 2500;
/** 21c: flat A* extra cost for any cell inside the wall band (so a lane centre always beats its edge). */
export const TAM_LO_NAV_WALL_BASE_COST = 500;
/** 21c: past the wall band, a small extra cost up to this clearance keeps routes in the middle of trails. */
export const TAM_LO_NAV_CENTER_BAND = 2.0;
export const TAM_LO_NAV_CENTER_COST = 300;
/** 21c: A* soft cost for a coarse cell whose anchor would overlap a structure's collision circle. */
const TAM_LO_NAV_STRUCT_BLOCK_COST = 40000;
/** 21c: a structure's rubble pile (render: tamLoEntities rubble chunks) spans 0.52 r + 0.40 m from its centre. */
export const TAM_LO_RUBBLE_RING_FACTOR = 0.52;
export const TAM_LO_RUBBLE_CHUNK_REACH = 0.4;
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

// --- 21c: static wall clearance field (metres from each fine-cell centre to the nearest wall cell box) ---
const WALL_DIST_CAP = 3.5;
const WALL_DIST = new Float32Array(TAM_LO_GRID_SIZE * TAM_LO_GRID_SIZE);

function initWallDistance(): void {
  const G = TAM_LO_GRID_SIZE;
  const SPAN = Math.ceil(WALL_DIST_CAP / TAM_LO_GRID_CELL) + 1;
  for (let r = 0; r < G; r++) {
    for (let c = 0; c < G; c++) {
      const i = r * G + c;
      if (WALL_CELL[i] === 1) {
        WALL_DIST[i] = 0;
        continue;
      }
      // Outside the map counts as wall: distance to the grid border.
      const edgeCells = Math.min(r, c, G - 1 - r, G - 1 - c) + 0.5;
      WALL_DIST[i] = Math.min(WALL_DIST_CAP, edgeCells * TAM_LO_GRID_CELL);
    }
  }
  for (let r = 0; r < G; r++) {
    for (let c = 0; c < G; c++) {
      const i = r * G + c;
      if (WALL_CELL[i] === 0) continue;
      // Only wall cells touching open ground matter.
      if (
        (r === 0 || WALL_CELL[i - G] === 1) &&
        (r === G - 1 || WALL_CELL[i + G] === 1) &&
        (c === 0 || WALL_CELL[i - 1] === 1) &&
        (c === G - 1 || WALL_CELL[i + 1] === 1)
      ) {
        continue;
      }
      const r0 = Math.max(0, r - SPAN);
      const r1 = Math.min(G - 1, r + SPAN);
      const c0 = Math.max(0, c - SPAN);
      const c1 = Math.min(G - 1, c + SPAN);
      for (let tr = r0; tr <= r1; tr++) {
        const ar = Math.abs(tr - r) - 0.5;
        const dr = ar > 0 ? ar : 0;
        for (let tc = c0; tc <= c1; tc++) {
          const t = tr * G + tc;
          if (WALL_CELL[t] === 1) continue;
          const ac = Math.abs(tc - c) - 0.5;
          const dc = ac > 0 ? ac : 0;
          const d = Math.sqrt(dr * dr + dc * dc) * TAM_LO_GRID_CELL;
          if (d < WALL_DIST[t]!) WALL_DIST[t] = d;
        }
      }
    }
  }
}

initWallDistance();

/**
 * 21c: approximate distance (m) from `(x, z)` to the nearest terrain wall (bilinear over fine-cell centres,
 * capped at 3.5m). Used for the A* wall band and the thick string-pull check; collision itself still
 * uses `isTamLoBodyClearAt`.
 */
export function tamLoWallClearanceAt(x: number, z: number): number {
  const gx = (x + GRID_HALF) * INV_FINE_CELL - 0.5;
  const gz = (z + GRID_HALF) * INV_FINE_CELL - 0.5;
  if (gx < 0 || gz < 0 || gx > TAM_LO_GRID_SIZE - 1 || gz > TAM_LO_GRID_SIZE - 1) return 0;
  const r0 = Math.min(TAM_LO_GRID_SIZE - 2, gx | 0);
  const c0 = Math.min(TAM_LO_GRID_SIZE - 2, gz | 0);
  const fr = gx - r0;
  const fc = gz - c0;
  const i = r0 * TAM_LO_GRID_SIZE + c0;
  const a = WALL_DIST[i]!;
  const b = WALL_DIST[i + 1]!;
  const c = WALL_DIST[i + TAM_LO_GRID_SIZE]!;
  const d = WALL_DIST[i + TAM_LO_GRID_SIZE + 1]!;
  return (a * (1 - fc) + b * fc) * (1 - fr) + (c * (1 - fc) + d * fc) * fr;
}

// --- 21c: structure collision circles (towers, barracks, nexus; destroyed ones keep a rubble footprint) ---

/** Collision radius of a structure: full radius while standing, the rubble pile footprint once destroyed. */
export function tamLoStructureBlockRadius(s: { readonly radius: number; readonly hp: number }): number {
  if (s.radius <= 0) return 0;
  return s.hp > 0 ? s.radius : s.radius * TAM_LO_RUBBLE_RING_FACTOR + TAM_LO_RUBBLE_CHUNK_REACH;
}

export interface TamLoNavStructure {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly hp: number;
}

const DYN_MAX = 32;
const DYN_X = new Float64Array(DYN_MAX);
const DYN_Z = new Float64Array(DYN_MAX);
const DYN_R = new Float64Array(DYN_MAX);
let dynCount = 0;

/** Smallest (centre distance - block radius) over all structure circles; Infinity when none. */
function structClearanceAt(x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < dynCount; i++) {
    const d = hypot2(x - DYN_X[i]!, z - DYN_Z[i]!) - DYN_R[i]!;
    if (d < best) best = d;
  }
  return best;
}

/** 21c: wanted centre clearance for straight shortcuts in open ground (just inside the A* wall band). */
export const TAM_LO_NAV_OPEN_RADIUS = TAM_LO_NAV_WALL_BAND;

/**
 * 21c nav segment check. Always: the real body (static walls, `isTamLoSegmentClear`) and structure circles
 * with body clearance. `clearR` > body radius: additionally keeps that much centre clearance from walls and
 * structures, ramping down to the body radius near either endpoint (slope 0.5) so start/goal points near a
 * wall stay reachable. Moving away from a structure the unit already overlaps is always allowed.
 */
const SEG_DYN = new Int32Array(DYN_MAX);

function navSegmentClear(ax: number, az: number, bx: number, bz: number, clearR: number): boolean {
  const thick = clearR > TAM_LO_BODY_RADIUS + 1e-9;
  // Thin checks: cheap static body check first (endpoint/mid/quarter early rejects). Thick checks run the
  // (stricter, cheaper per sample) clearance field first and confirm with the body check only on success.
  if (!thick && !isTamLoSegmentClear(ax, az, bx, bz, TAM_LO_BODY_RADIUS)) return false;
  const dx = bx - ax;
  const dz = bz - az;
  const dist = hypot2(dx, dz);
  // Only structure circles that come within reach of this segment.
  let nDyn = 0;
  const lenSq = dx * dx + dz * dz;
  for (let i = 0; i < dynCount; i++) {
    const cx = DYN_X[i]!;
    const cz = DYN_Z[i]!;
    let t = lenSq > 1e-12 ? ((cx - ax) * dx + (cz - az) * dz) / lenSq : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const lim = DYN_R[i]! + clearR;
    const qx = ax + dx * t - cx;
    const qz = az + dz * t - cz;
    if (qx * qx + qz * qz < lim * lim) SEG_DYN[nDyn++] = i;
  }
  if (!thick && nDyn === 0) return true;
  const steps = Math.max(1, Math.ceil(dist / TAM_LO_SEG_STEP));
  const extra = clearR - TAM_LO_BODY_RADIUS;
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const px = ax + dx * t;
    const pz = az + dz * t;
    let req = TAM_LO_BODY_RADIUS;
    if (thick) {
      const dEnd = Math.min(t, 1 - t) * dist;
      req += Math.min(extra, dEnd * 0.5);
      // +0.05m: the bilinear clearance field can read a few cm high next to convex wall corners.
      if (req > TAM_LO_BODY_RADIUS + 1e-9 && tamLoWallClearanceAt(px, pz) < req + 0.05) return false;
    }
    for (let k = 0; k < nDyn; k++) {
      const i = SEG_DYN[k]!;
      const ox = px - DYN_X[i]!;
      const oz = pz - DYN_Z[i]!;
      const lim = DYN_R[i]! + req;
      if (ox * ox + oz * oz >= lim * lim) continue;
      // Already inside the band and heading outward: distance only grows from here (convex along a line).
      if (ox * dx + oz * dz >= 0) continue;
      return false;
    }
  }
  return !thick || isTamLoSegmentClear(ax, az, bx, bz, TAM_LO_BODY_RADIUS);
}

/**
 * Like `isTamLoSegmentClear` for a walking body, but also respecting structure circles (destroyed ones by
 * their rubble). `clearR` (default: body radius) asks for extra clearance from walls/structures.
 */
export function isTamLoNavSegmentClear(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  clearR = TAM_LO_BODY_RADIUS,
): boolean {
  return navSegmentClear(ax, az, bx, bz, clearR);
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
  const dist = hypot2(dx, dz);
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
  const dist = hypot2(dx, dz);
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

const SLIDE_COS: number[] = [];
const SLIDE_SIN: number[] = [];
const SLIDE_SCALE: number[] = [];
for (let deg = 15; deg <= 75; deg += 15) {
  const a = (deg * Math.PI) / 180;
  SLIDE_COS.push(Math.cos(a));
  SLIDE_SIN.push(Math.sin(a));
  SLIDE_SCALE.push(Math.min(1, Math.cos(a) * Math.SQRT2));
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
  // 21c: slide along the wall instead of stalling. Rotate the step toward the wall tangent in 15° steps
  // (closest angle first, + side before - side); up to 45° off the wanted heading keeps the full step,
  // steeper deflections shrink it (cos·√2), so pushing straight into a wall still stops.
  const mx = candX - fromX;
  const mz = candZ - fromZ;
  const stepLen = hypot2(mx, mz);
  if (stepLen > 1e-9) {
    for (let k = 0; k < SLIDE_COS.length; k++) {
      const cs = SLIDE_COS[k]!;
      const sn = SLIDE_SIN[k]!;
      const scale = SLIDE_SCALE[k]!;
      for (let side = 0; side < 2; side++) {
        const s = side === 0 ? sn : -sn;
        const rx = (mx * cs - mz * s) * scale;
        const rz = (mx * s + mz * cs) * scale;
        const tx = fromX + rx;
        const tz = fromZ + rz;
        if (isTamLoSegmentClear(fromX, fromZ, tx, tz, radius)) {
          return { x: normZero(tx), z: normZero(tz) };
        }
      }
    }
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

// --- 21c: per-cell A* extra cost (wall band + structure circles) ---
const STATIC_PEN = new Int32Array(COARSE_TOTAL);
const NODE_PEN = new Int32Array(COARSE_TOTAL);

function bandPenalty(clearance: number): number {
  if (clearance >= TAM_LO_NAV_CENTER_BAND) return 0;
  if (clearance >= TAM_LO_NAV_WALL_BAND) {
    // Gentle pull toward the middle of lanes up to 4m wide (never more than a third of a cell step).
    return Math.round((TAM_LO_NAV_CENTER_BAND - clearance) * TAM_LO_NAV_CENTER_COST);
  }
  if (clearance < TAM_LO_BODY_RADIUS) return TAM_LO_NAV_STRUCT_BLOCK_COST;
  return TAM_LO_NAV_WALL_BASE_COST + Math.round((TAM_LO_NAV_WALL_BAND - clearance) * TAM_LO_NAV_WALL_COST);
}

for (let i = 0; i < COARSE_TOTAL; i++) {
  if (ANCHOR_VALID[i] === 0) continue;
  const clr = tamLoWallClearanceAt(ANCHOR_X[i]!, ANCHOR_Z[i]!);
  // Static anchors are always body-clear; never price them as blocked.
  const pen = clr >= TAM_LO_BODY_RADIUS ? bandPenalty(clr) : bandPenalty(TAM_LO_BODY_RADIUS);
  STATIC_PEN[i] = pen;
  NODE_PEN[i] = pen;
}

let dynTouched: number[] = [];
/** x, z, block radius of the registered structures, in order. */
const dynRegistered = new Float64Array(DYN_MAX * 3);
let dynRegisteredCount = 0;
let navCache = new Map<number, readonly TamLoNavPoint[]>();

/**
 * Layouts (structure circles, cell costs, found routes) seen lately. Rooms played at the same time have different
 * fallen towers: going back and forth between them must not throw the routes away on every tick.
 */
interface NavLayout {
  readonly nodePen: Int32Array;
  readonly dynX: Float64Array;
  readonly dynZ: Float64Array;
  readonly dynR: Float64Array;
  readonly dynCount: number;
  readonly dynTouched: number[];
  readonly cache: Map<number, readonly TamLoNavPoint[]>;
}
const NAV_LAYOUT_LIMIT = 12;
const navLayouts = new Map<string, NavLayout>();

/**
 * 21c: registers the structure circles (towers, barracks, nexus; rubble radius once destroyed) used by
 * `tamLoNextWaypoint`. Called at the start of every Tam Lộ sim step (world.step). Pure function of the
 * structures' positions/radius/alive flag, so the A* cache only resets when one of them changes state.
 */
export function setTamLoNavStructures(structures: readonly TamLoNavStructure[]): void {
  const count = Math.min(structures.length, DYN_MAX);
  let same = count === dynRegisteredCount;
  for (let i = 0; same && i < count; i++) {
    const s = structures[i]!;
    same =
      dynRegistered[i * 3] === s.x &&
      dynRegistered[i * 3 + 1] === s.z &&
      dynRegistered[i * 3 + 2] === tamLoStructureBlockRadius(s);
  }
  if (same) return;
  let sig = '';
  dynRegisteredCount = count;
  for (let i = 0; i < count; i++) {
    const s = structures[i]!;
    const r = tamLoStructureBlockRadius(s);
    dynRegistered[i * 3] = s.x;
    dynRegistered[i * 3 + 1] = s.z;
    dynRegistered[i * 3 + 2] = r;
    sig += `${s.x},${s.z},${r};`;
  }
  const known = navLayouts.get(sig);
  if (known !== undefined) {
    navLayouts.delete(sig);
    navLayouts.set(sig, known);
    NODE_PEN.set(known.nodePen);
    DYN_X.set(known.dynX);
    DYN_Z.set(known.dynZ);
    DYN_R.set(known.dynR);
    dynCount = known.dynCount;
    dynTouched = known.dynTouched;
    navCache = known.cache;
    return;
  }
  for (let k = 0; k < dynTouched.length; k++) {
    const i = dynTouched[k]!;
    NODE_PEN[i] = STATIC_PEN[i]!;
  }
  dynTouched = [];
  dynCount = 0;
  for (let i = 0; i < structures.length && i < DYN_MAX; i++) {
    const s = structures[i]!;
    const r = tamLoStructureBlockRadius(s);
    if (r <= 0) continue;
    DYN_X[dynCount] = s.x;
    DYN_Z[dynCount] = s.z;
    DYN_R[dynCount] = r;
    dynCount++;
  }
  for (let j = 0; j < dynCount; j++) {
    const reach = DYN_R[j]! + TAM_LO_NAV_WALL_BAND + 1;
    const { cr: r0, cc: c0 } = worldToCoarseCell(DYN_X[j]! - reach, DYN_Z[j]! - reach);
    const { cr: r1, cc: c1 } = worldToCoarseCell(DYN_X[j]! + reach, DYN_Z[j]! + reach);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const i = r * COARSE_SIZE + c;
        if (ANCHOR_VALID[i] === 0) continue;
        const clr = Math.min(
          Math.max(TAM_LO_BODY_RADIUS, tamLoWallClearanceAt(ANCHOR_X[i]!, ANCHOR_Z[i]!)),
          structClearanceAt(ANCHOR_X[i]!, ANCHOR_Z[i]!),
        );
        const pen = bandPenalty(clr);
        if (pen > NODE_PEN[i]!) {
          if (NODE_PEN[i] === STATIC_PEN[i]) dynTouched.push(i);
          NODE_PEN[i] = pen;
        }
      }
    }
  }
  navCache = new Map();
  if (navLayouts.size >= NAV_LAYOUT_LIMIT) navLayouts.delete(navLayouts.keys().next().value!);
  navLayouts.set(sig, {
    nodePen: NODE_PEN.slice(),
    dynX: DYN_X.slice(),
    dynZ: DYN_Z.slice(),
    dynR: DYN_R.slice(),
    dynCount,
    dynTouched,
    cache: navCache,
  });
}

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
          // Symmetric edge cost incl. the static wall-band cost, so ALT bounds stay admissible and tight.
          const tentG = baseG + STEP_COST[k]! + ((STATIC_PEN[u]! + STATIC_PEN[v]!) >> 1);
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

/** Clears the static module-level coarse path cache (determinism/testing utility). */
export function clearTamLoNavCache(): void {
  navCache.clear();
  for (const layout of navLayouts.values()) layout.cache.clear();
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
      const tentG = baseG + STEP_COST[k]! + wPenalty + ((NODE_PEN[u]! + NODE_PEN[v]!) >> 1);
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
  // 21c: a shortcut over raw[i..j] must keep the clearance the A* route itself had there (minus 0.1m),
  // capped to [TAM_LO_NAV_SMOOTH_RADIUS, TAM_LO_NAV_OPEN_RADIUS]: wide lanes stay centred, narrow ones
  // still allow body + 0.3m.
  const clr = new Float64Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    const p = raw[i]!;
    clr[i] = Math.min(tamLoWallClearanceAt(p.x, p.z), structClearanceAt(p.x, p.z));
  }
  const prefMin = new Float64Array(raw.length);
  // Always keep raw[0] (start cell anchor) so heroes tucked near a wall corner still have a
  // nearby visible fallback point without triggering local fine BFS.
  const out: TamLoNavPoint[] = [raw[0]!];
  let idx = 0;
  const lastIdx = raw.length - 1;
  while (idx < lastIdx) {
    const anchor = raw[idx]!;
    // Interior anchors only (the endpoints are covered by the ramp in navSegmentClear).
    let m = Infinity;
    for (let j = idx + 1; j <= lastIdx; j++) {
      prefMin[j] = m;
      if (clr[j]! < m) m = clr[j]!;
    }
    const clearFor = (j: number): boolean => {
      const need = Math.max(TAM_LO_NAV_SMOOTH_RADIUS, Math.min(TAM_LO_NAV_OPEN_RADIUS, prefMin[j]! - 0.1));
      const cand = raw[j]!;
      return navSegmentClear(anchor.x, anchor.z, cand.x, cand.z, need);
    };
    // Exponential jump + binary search finds furthest contiguous clear LOS in O(log step) checks.
    let step = 2;
    let lo = idx + 1;
    let hi = lastIdx;
    while (idx + step <= lastIdx) {
      if (clearFor(idx + step)) {
        lo = idx + step;
        step <<= 1;
      } else {
        hi = idx + step - 1;
        break;
      }
    }
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (clearFor(mid)) {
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
  let bestScore = hypot2(targetX - fromX, targetZ - fromZ);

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
      navSegmentClear(ux, uz, targetX, targetZ, TAM_LO_BODY_RADIUS)
    ) {
      bestIdx = u;
      break;
    }

    const dToTarget = hypot2(targetX - ux, targetZ - uz);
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
      if (dynCount > 0) {
        const clr = structClearanceAt(vx, vz);
        if (clr < TAM_LO_BODY_RADIUS && clr < structClearanceAt(ux, uz)) continue;
      }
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
    if (navSegmentClear(fromX, fromZ, wx, wz, TAM_LO_BODY_RADIUS)) {
      return { x: normZero(wx), z: normZero(wz) };
    }
  }
  return { x: normZero(BFS_PX[nodes[1]!]!), z: normZero(BFS_PZ[nodes[1]!]!) };
}

function approachPointOutsideStructures(
  x: number,
  z: number,
  fromX: number,
  fromZ: number,
): { x: number; z: number } {
  if (dynCount === 0) return { x, z };
  let px = x;
  let pz = z;
  let moved = false;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < dynCount; i++) {
      const cx = DYN_X[i]!;
      const cz = DYN_Z[i]!;
      const lim = DYN_R[i]! + TAM_LO_BODY_RADIUS + 0.05;
      let ox = px - cx;
      let oz = pz - cz;
      if (ox >= lim || ox <= -lim || oz >= lim || oz <= -lim) continue;
      let d = hypot2(ox, oz);
      if (d >= lim) continue;
      if (d < 1e-6) {
        ox = fromX - cx;
        oz = fromZ - cz;
        d = hypot2(ox, oz);
        if (d < 1e-6) {
          ox = 0;
          oz = 1;
          d = 1;
        }
      }
      px = cx + (ox / d) * lim;
      pz = cz + (oz / d) * lim;
      moved = true;
    }
  }
  if (!moved) return { x, z };
  if (!isTamLoBodyClearAt(px, pz, TAM_LO_BODY_RADIUS)) {
    const w = nearestTamLoWalkablePoint(px, pz, TAM_LO_BODY_RADIUS);
    px = w.x;
    pz = w.z;
  }
  return { x: normZero(px), z: normZero(pz) };
}

/**
 * Returns the next deterministic straight-line waypoint `{ x, z }` from `(fromX, fromZ)` toward
 * `(toX, toZ)` on the Tam Lộ grid.
 * - Snaps `(toX, toZ)` to the nearest walkable point if inside a terrain wall.
 * - Goes straight when the line keeps `TAM_LO_NAV_SMOOTH_RADIUS` clearance from walls and structures;
 *   otherwise follows the (cached) A* route, which avoids structure circles (rubble included) and prefers
 *   cells at least `TAM_LO_NAV_WALL_BAND` from walls. Narrow passages fall back to the real body radius.
 * - `structures`: optional explicit structure list (else the set registered by `setTamLoNavStructures`).
 */
/**
 * 21c: start cell for A* = the nearest coarse anchor the unit can actually walk to in a straight line
 * (within 3 cells), so a unit tucked in a wall pocket does not start its route from an anchor behind the wall.
 */
function findVisibleStartCell(x: number, z: number): number {
  const { cr, cc } = worldToCoarseCell(x, z);
  const direct = cr * COARSE_SIZE + cc;
  if (ANCHOR_VALID[direct] === 1 && navSegmentClear(x, z, ANCHOR_X[direct]!, ANCHOR_Z[direct]!, TAM_LO_BODY_RADIUS)) {
    return direct;
  }
  let best = -1;
  let bestD = Infinity;
  for (let dr = -3; dr <= 3; dr++) {
    for (let dc = -3; dc <= 3; dc++) {
      const r = cr + dr;
      const c = cc + dc;
      if (r < 0 || c < 0 || r >= COARSE_SIZE || c >= COARSE_SIZE) continue;
      const i = r * COARSE_SIZE + c;
      if (ANCHOR_VALID[i] === 0) continue;
      const d = hypot2(ANCHOR_X[i]! - x, ANCHOR_Z[i]! - z);
      if (d >= bestD - 1e-12) continue;
      if (!navSegmentClear(x, z, ANCHOR_X[i]!, ANCHOR_Z[i]!, TAM_LO_BODY_RADIUS)) continue;
      best = i;
      bestD = d;
    }
  }
  return best >= 0 ? best : findNearestValidCoarseCell(x, z, false);
}

/**
 * From a point inside the wall band whose route ahead has no open-ground line: a short (1m) step turned
 * 30-75° off the heading to `(wx, wz)`, toward the side with more room, that gains >= 0.2m clearance.
 * Null when not in the band, the target is close, or no such step is free.
 */
function veerOffWall(ox: number, oz: number, wx: number, wz: number): TamLoNavPoint | null {
  const clr = tamLoWallClearanceAt(ox, oz);
  if (clr >= TAM_LO_NAV_OPEN_RADIUS) return null;
  const dx = wx - ox;
  const dz = wz - oz;
  const dl = hypot2(dx, dz);
  if (dl < 1.5) return null;
  const ux = dx / dl;
  const uz = dz / dl;
  // Left normal (-uz, ux) vs right normal (uz, -ux): probe which side has more room.
  const left = tamLoWallClearanceAt(ox - uz * 0.5, oz + ux * 0.5);
  const right = tamLoWallClearanceAt(ox + uz * 0.5, oz - ux * 0.5);
  const firstSign = left >= right ? 1 : -1;
  const want = Math.min(TAM_LO_NAV_OPEN_RADIUS, clr + 0.2);
  for (let k = 1; k < VEER_COS.length; k++) {
    for (let side = 0; side < 2; side++) {
      const sg = side === 0 ? firstSign : -firstSign;
      const cs = VEER_COS[k]!;
      const sn = VEER_SIN[k]! * sg;
      const px = ox + ux * cs - uz * sn;
      const pz = oz + ux * sn + uz * cs;
      if (tamLoWallClearanceAt(px, pz) < want) continue;
      if (!navSegmentClear(ox, oz, px, pz, TAM_LO_BODY_RADIUS)) continue;
      return { x: normZero(px), z: normZero(pz) };
    }
  }
  return null;
}

// Veer angles 15°(unused, index 0), 30°, 45°, 60°, 75° (same table as the wall slide).
const VEER_COS = SLIDE_COS;
const VEER_SIN = SLIDE_SIN;

const NAV_PASS_RADII: readonly number[] =[TAM_LO_NAV_OPEN_RADIUS, TAM_LO_NAV_SMOOTH_RADIUS, TAM_LO_BODY_RADIUS];

export function tamLoNextWaypoint(
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  structures?: readonly TamLoNavStructure[],
): { x: number; z: number } {
  if (structures !== undefined) setTamLoNavStructures(structures);
  const rawDest = isTamLoBodyClearAt(toX, toZ, TAM_LO_BODY_RADIUS)
    ? { x: normZero(toX), z: normZero(toZ) }
    : nearestTamLoWalkablePoint(toX, toZ, TAM_LO_BODY_RADIUS);

  if (hypot2(rawDest.x - fromX, rawDest.z - fromZ) <= 1e-6) {
    return rawDest;
  }

  const fromClear = isTamLoBodyClearAt(fromX, fromZ, TAM_LO_BODY_RADIUS);
  const origin = fromClear
    ? { x: normZero(fromX), z: normZero(fromZ) }
    : nearestTamLoWalkablePoint(fromX, fromZ, TAM_LO_BODY_RADIUS);

  // A goal on/inside a structure (e.g. walking up to a tower): route to the near side of its circle, then
  // finish with the raw goal so the collision push-out stops the unit there (arrival semantics unchanged).
  const approach = approachPointOutsideStructures(rawDest.x, rawDest.z, origin.x, origin.z);
  const snapped = approach.x !== rawDest.x || approach.z !== rawDest.z;
  const dest = snapped ? approach : rawDest;
  if (snapped && hypot2(dest.x - origin.x, dest.z - origin.z) <= 0.6) {
    return rawDest;
  }

  if (navSegmentClear(origin.x, origin.z, dest.x, dest.z, TAM_LO_NAV_OPEN_RADIUS)) {
    return dest;
  }
  // Short hops (under 1.5m) never need a detour when the body itself fits.
  const directThin = navSegmentClear(origin.x, origin.z, dest.x, dest.z, TAM_LO_BODY_RADIUS);
  if (directThin && hypot2(dest.x - origin.x, dest.z - origin.z) <= 1.5) {
    return dest;
  }

  const startCell = findVisibleStartCell(origin.x, origin.z);
  const goalCell = findNearestValidCoarseCell(dest.x, dest.z, false);
  const coarsePath = getCoarsePathCached(startCell, goalCell);

  if (coarsePath.length > 0) {
    // Skip waypoints we are standing on.
    let startIdx = 0;
    while (
      startIdx < coarsePath.length &&
      hypot2(coarsePath[startIdx]!.x - origin.x, coarsePath[startIdx]!.z - origin.z) <= 0.05
    ) {
      startIdx++;
    }
    // Pass 1 (open-ground clearance): furthest waypoint visible from `origin`, scanning forward along the
    // smoothed corners (typical ticks: 1-2 short raycasts). Passes 2-3 (body + 0.3m, then body only, for
    // narrow lanes) only take the next waypoint: the smoothed route already keeps the clearance that fits,
    // a longer thin shortcut would hug the wall.
    for (let pass = 0; pass < NAV_PASS_RADII.length; pass++) {
      const thick = NAV_PASS_RADII[pass]!;
      let best: TamLoNavPoint | null = null;
      const first = Math.max(1, startIdx);
      const last = pass === 0 ? coarsePath.length - 1 : Math.min(first, coarsePath.length - 1);
      for (let i = first; i <= last; i++) {
        const wp = coarsePath[i]!;
        if (!navSegmentClear(origin.x, origin.z, wp.x, wp.z, thick)) break;
        best = wp;
      }
      // 101: the next corner lies back against the route (its start cell is beside or behind us) and the corner after it
      // is already in sight: skip it. Stepping back and forth between the two every tick froze heroes at tower rubble.
      if (pass > 0 && best !== null && first + 1 < coarsePath.length) {
        const after = coarsePath[first + 1]!;
        const back = (best.x - origin.x) * (after.x - best.x) + (best.z - origin.z) * (after.z - best.z) < 0;
        if (back && navSegmentClear(origin.x, origin.z, after.x, after.z, thick)) best = after;
      }
      if (best !== null) {
        const target =
          best === coarsePath[coarsePath.length - 1] &&
          (pass === 0 || hypot2(best.x - origin.x, best.z - origin.z) <= 0.75) &&
          navSegmentClear(origin.x, origin.z, dest.x, dest.z, thick)
            ? dest
            : best;
        if (pass > 0) {
          // Hugging a wall with the route ahead along it: veer out of the wall band while advancing.
          const veer = veerOffWall(origin.x, origin.z, target.x, target.z);
          if (veer !== null) return veer;
        }
        return target;
      }
    }
    // Downstream waypoints (indices >= 1) before coarsePath[0] (current cell anchor) so tiny corner grazing
    // never pulls the unit backward into an oscillation loop.
    for (let i = coarsePath.length - 1; i >= 1; i--) {
      const wp = coarsePath[i]!;
      if (
        hypot2(wp.x - origin.x, wp.z - origin.z) > 0.05 &&
        navSegmentClear(origin.x, origin.z, wp.x, wp.z, TAM_LO_BODY_RADIUS)
      ) {
        return wp;
      }
    }
    if (directThin) return dest;
    // Thin corner or narrow bottleneck between `origin` and downstream coarse route: bypass locally forward.
    for (let i = 1; i < Math.min(coarsePath.length, 6); i++) {
      const wp = coarsePath[i]!;
      if (hypot2(wp.x - origin.x, wp.z - origin.z) <= 16) {
        const bypass = fineLocalBypass(origin.x, origin.z, wp.x, wp.z);
        if (bypass) return bypass;
      }
    }
    if (
      hypot2(coarsePath[0]!.x - origin.x, coarsePath[0]!.z - origin.z) > 0.05 &&
      navSegmentClear(origin.x, origin.z, coarsePath[0]!.x, coarsePath[0]!.z, TAM_LO_BODY_RADIUS)
    ) {
      return coarsePath[0]!;
    }
    if (hypot2(coarsePath[0]!.x - origin.x, coarsePath[0]!.z - origin.z) <= 16) {
      const bypass = fineLocalBypass(origin.x, origin.z, coarsePath[0]!.x, coarsePath[0]!.z);
      if (bypass) return bypass;
    }
  } else if (directThin) {
    return dest;
  }

  const directBypass = fineLocalBypass(origin.x, origin.z, dest.x, dest.z);
  if (directBypass) return directBypass;

  return coarsePath.length > 0 ? coarsePath[0]! : dest;
}
