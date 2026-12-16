import {
  TAM_LO_BASE_EXITS,
  TAM_LO_BASE_OUTLINES,
  TAM_LO_PLAZA_HEIGHT,
  pointInTamLoPolygon,
  tamLoArcBulge,
  tamLoExitOffset,
  type TamLoBaseExit,
  type TamLoXZ,
} from '../../sim/tamLo/baseShape.js';

export type TamLoVec2 = TamLoXZ;

export interface TamLoWallSegmentSpec {
  readonly team: 'blue' | 'red';
  readonly edgeIndex: number;
  readonly start: TamLoVec2;
  readonly end: TamLoVec2;
  readonly startInner: TamLoVec2;
  readonly endInner: TamLoVec2;
  readonly tangent: TamLoVec2;
  readonly normal: TamLoVec2;
  readonly length: number;
}

export interface TamLoBaseGeometrySpec {
  readonly bluePoly: readonly TamLoVec2[];
  readonly redPoly: readonly TamLoVec2[];
  readonly exits: readonly TamLoBaseExit[];
  readonly retainingWalls: readonly TamLoWallSegmentSpec[];
}

export const TAM_LO_BASE_ELEVATION = TAM_LO_PLAZA_HEIGHT;

const BOUNDARY_EPS = 1e-6;
const RETAINING_WALL_DEPTH = 0.36;

function distPointToSegSq(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const c1 = vx * wx + vz * wz;
  if (c1 <= 0) return wx * wx + wz * wz;
  const c2 = vx * vx + vz * vz;
  if (c2 <= c1) {
    const dx = px - bx;
    const dz = pz - bz;
    return dx * dx + dz * dz;
  }
  const t = c1 / c2;
  const projX = ax + t * vx;
  const projZ = az + t * vz;
  const dx = px - projX;
  const dz = pz - projZ;
  return dx * dx + dz * dz;
}

function isOnPolyBoundary(p: TamLoXZ, poly: readonly TamLoXZ[]): boolean {
  const epsSq = BOUNDARY_EPS * BOUNDARY_EPS;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    if (distPointToSegSq(p.x, p.z, a.x, a.z, b.x, b.z) <= epsSq) {
      return true;
    }
  }
  return false;
}

const BLUE_POLY = TAM_LO_BASE_OUTLINES[0]!;
const RED_POLY = TAM_LO_BASE_OUTLINES[1]!;
const BLUE_EXITS = TAM_LO_BASE_EXITS.slice(0, 3);

function isExitChord(a: TamLoXZ, b: TamLoXZ, exits: readonly TamLoBaseExit[]): boolean {
  for (const e of exits) {
    const d1 = Math.hypot(a.x - e.e1.x, a.z - e.e1.z) + Math.hypot(b.x - e.e2.x, b.z - e.e2.z);
    const d2 = Math.hypot(a.x - e.e2.x, a.z - e.e2.z) + Math.hypot(b.x - e.e1.x, b.z - e.e1.z);
    if (d1 < 1e-3 || d2 < 1e-3) return true;
  }
  return false;
}

function isMapBorderEdge(a: TamLoXZ, b: TamLoXZ): boolean {
  return (
    (Math.abs(Math.abs(a.x) - 80) < 1e-3 && Math.abs(Math.abs(b.x) - 80) < 1e-3) ||
    (Math.abs(Math.abs(a.z) - 80) < 1e-3 && Math.abs(Math.abs(b.z) - 80) < 1e-3)
  );
}

function buildRetainingWallsForTeam(
  team: 'blue' | 'red',
  poly: readonly TamLoXZ[],
  exits: readonly TamLoBaseExit[],
): TamLoWallSegmentSpec[] {
  const nVerts = poly.length;
  const tangents: TamLoXZ[] = [];
  const normals: TamLoXZ[] = [];
  for (let i = 0; i < nVerts; i += 1) {
    const a = poly[i]!;
    const b = poly[(i + 1) % nVerts]!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    const tx = dx / len;
    const tz = dz / len;
    tangents.push({ x: tx, z: tz });
    normals.push({ x: tz, z: -tx });
  }

  // Exact mitered inward vertices so retaining wall corners join cleanly with zero outward bulge
  const innerVerts: TamLoXZ[] = [];
  for (let i = 0; i < nVerts; i += 1) {
    const prevIdx = (i - 1 + nVerts) % nVerts;
    const nPrev = normals[prevIdx]!;
    const tPrev = tangents[prevIdx]!;
    const nCurr = normals[i]!;
    const tCurr = tangents[i]!;
    const p = poly[i]!;

    const det = tPrev.z * tCurr.x - tPrev.x * tCurr.z;
    if (Math.abs(det) > 1e-4) {
      const p1x = p.x - nPrev.x * RETAINING_WALL_DEPTH;
      const p1z = p.z - nPrev.z * RETAINING_WALL_DEPTH;
      const p2x = p.x - nCurr.x * RETAINING_WALL_DEPTH;
      const p2z = p.z - nCurr.z * RETAINING_WALL_DEPTH;
      const s = ((p2x - p1x) * -tCurr.z - (p2z - p1z) * -tCurr.x) / det;
      const ix = p1x + s * tPrev.x;
      const iz = p1z + s * tPrev.z;
      if (Math.hypot(ix - p.x, iz - p.z) <= RETAINING_WALL_DEPTH * 2.5) {
        innerVerts.push({ x: ix, z: iz });
        continue;
      }
    }
    const nx = nPrev.x + nCurr.x;
    const nz = nPrev.z + nCurr.z;
    const nl = Math.hypot(nx, nz) || 1;
    innerVerts.push({
      x: p.x - (nx / nl) * RETAINING_WALL_DEPTH,
      z: p.z - (nz / nl) * RETAINING_WALL_DEPTH,
    });
  }

  const walls: TamLoWallSegmentSpec[] = [];
  for (let i = 0; i < nVerts; i += 1) {
    const a = poly[i]!;
    const b = poly[(i + 1) % nVerts]!;
    if (isMapBorderEdge(a, b) || isExitChord(a, b, exits)) continue;
    walls.push({
      team,
      edgeIndex: i,
      start: a,
      end: b,
      startInner: innerVerts[i]!,
      endInner: innerVerts[(i + 1) % nVerts]!,
      tangent: tangents[i]!,
      normal: normals[i]!,
      length: Math.hypot(b.x - a.x, b.z - a.z),
    });
  }
  return walls;
}

const ALL_RETAINING_WALLS: TamLoWallSegmentSpec[] = [
  ...buildRetainingWallsForTeam('blue', BLUE_POLY, BLUE_EXITS),
  ...buildRetainingWallsForTeam('red', RED_POLY, TAM_LO_BASE_EXITS.slice(3, 6)),
];

const BASE_GEOMETRY_SPEC: TamLoBaseGeometrySpec = {
  bluePoly: BLUE_POLY,
  redPoly: RED_POLY,
  exits: TAM_LO_BASE_EXITS,
  retainingWalls: ALL_RETAINING_WALLS,
};

/** Returns exact traced polygon outlines, curved-arc exits, and retaining wall specifications from baseShape.ts. */
export function getTamLoBaseGeometrySpec(): TamLoBaseGeometrySpec {
  return BASE_GEOMETRY_SPEC;
}

function evalBlueHeight(x: number, z: number): number {
  const pt: TamLoXZ = { x, z };
  if (pointInTamLoPolygon(pt, BLUE_POLY) || isOnPolyBoundary(pt, BLUE_POLY)) {
    return TAM_LO_PLAZA_HEIGHT;
  }

  let best = 0;
  for (let i = 0; i < BLUE_EXITS.length; i += 1) {
    const e = BLUE_EXITS[i]!;
    const dx = e.e2.x - e.e1.x;
    const dz = e.e2.z - e.e1.z;
    const lenSq = dx * dx + dz * dz;
    const t = ((x - e.e1.x) * dx + (z - e.e1.z) * dz) / lenSq;
    if (t < -BOUNDARY_EPS || t > 1 + BOUNDARY_EPS) continue;
    const tc = Math.min(1, Math.max(0, t));

    const offset = tamLoExitOffset(e, pt);
    if (offset < -BOUNDARY_EPS) continue;
    const maxBulge = tamLoArcBulge(e, e.sagitta, tc);
    if (offset > maxBulge + BOUNDARY_EPS) continue;

    for (let k = 1; k <= e.steps; k += 1) {
      const outerArc = tamLoArcBulge(e, (e.sagitta * k) / e.steps, tc);
      if (offset <= outerArc + (k === e.steps ? BOUNDARY_EPS : 0)) {
        const h = (TAM_LO_PLAZA_HEIGHT * (e.steps - k + 1)) / (e.steps + 1);
        if (h > best) best = h;
        break;
      }
    }
  }
  return best;
}

/**
 * Pure visual ground height at world (x, z) for Tam Lộ mode:
 * - Inside Blue or Red elevated base outline: 0.6m
 * - Inside curved D-shaped stair fan of an exit: step k in [1..4] -> 0.48 / 0.36 / 0.24 / 0.12m
 * - Elsewhere: 0m
 */
export function tamLoGroundHeight(x: number, z: number): number {
  if (x < -10 && z < -10) {
    return evalBlueHeight(x, z);
  }
  if (x > 10 && z > 10) {
    return evalBlueHeight(-x, -z);
  }
  return 0;
}
