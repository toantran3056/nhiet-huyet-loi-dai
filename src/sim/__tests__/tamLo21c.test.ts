// 21c: pathfinding keeps clear of walls and structures (rubble included), slides along walls at speed.
// Every scenario finds its spots at test time from the live grid (the map may change), no fixed wall coords.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  TAM_LO_BODY_RADIUS,
  clearTamLoNavCache,
  createTamLoWorld,
  hashWorld,
  isTamLoBodyClearAt,
  isTamLoSegmentClear,
  setTamLoNavStructures,
  step,
  stepTamLoWalk,
  tamLoNextWaypoint,
  tamLoStructureBlockRadius,
  type TamLoNavStructure,
} from '../index';
import { TAM_LO_GRID, TAM_LO_GRID_CELL, TAM_LO_GRID_SIZE, isTamLoWallClass } from '../tamLo/mapGrid';
import type { StructureState, World } from '../types';
import {
  TAM_LO_RUBBLE_GROUP_SCALE,
  TAM_LO_RUBBLE_ROCK_RADIUS,
  tamLoRubbleChunkLayout,
} from '../../render/arena/tamLoEntities';

const G = TAM_LO_GRID_SIZE;
const CELL = TAM_LO_GRID_CELL;
const HALF = (G * CELL) / 2;
const BODY = TAM_LO_BODY_RADIUS;

/** Exact distance from (x, z) to the nearest wall cell box (or the map edge), searched within `maxR`. */
function trueClearance(x: number, z: number, maxR = 3): number {
  let best = Math.min(maxR, x + HALF, HALF - x, z + HALF, HALF - z);
  const r0 = Math.floor((x - maxR + HALF) / CELL);
  const r1 = Math.floor((x + maxR + HALF) / CELL);
  const c0 = Math.floor((z - maxR + HALF) / CELL);
  const c1 = Math.floor((z + maxR + HALF) / CELL);
  for (let r = Math.max(0, r0); r <= Math.min(G - 1, r1); r++) {
    const bx0 = -HALF + r * CELL;
    const dx = x < bx0 ? bx0 - x : x > bx0 + CELL ? x - bx0 - CELL : 0;
    if (dx >= best) continue;
    for (let c = Math.max(0, c0); c <= Math.min(G - 1, c1); c++) {
      if (!isTamLoWallClass(TAM_LO_GRID[r * G + c]!)) continue;
      const bz0 = -HALF + c * CELL;
      const dz = z < bz0 ? bz0 - z : z > bz0 + CELL ? z - bz0 - CELL : 0;
      const d = Math.hypot(dx, dz);
      if (d < best) best = d;
    }
  }
  return best;
}

function wallWithin(x: number, z: number, nx: number, nz: number, maxD: number): boolean {
  for (let d = 0; d <= maxD; d += 0.25) {
    const r = Math.floor((x + nx * d + HALF) / CELL);
    const c = Math.floor((z + nz * d + HALF) / CELL);
    if (r < 0 || c < 0 || r >= G || c >= G) return true;
    if (isTamLoWallClass(TAM_LO_GRID[r * G + c]!)) return true;
  }
  return false;
}

function advanceCountdown(world: World): void {
  let guard = 0;
  while (world.phase === 'countdown' && guard < 600) {
    step(world, []);
    guard += 1;
  }
}

const DIRS: readonly [number, number][] = [
  [1, 0],
  [0, 1],
  [Math.SQRT1_2, Math.SQRT1_2],
  [Math.SQRT1_2, -Math.SQRT1_2],
];

interface AroundCase {
  readonly s: StructureState;
  readonly sx: number;
  readonly sz: number;
  readonly gx: number;
  readonly gz: number;
  readonly L: number;
}

/** A Blue structure with open ground on two opposite sides: start in front, goal right behind it. */
function findAroundCase(world: World, L: number): AroundCase {
  for (const s of world.structures) {
    if (s.teamId !== 0 || s.structureKind === 'nexus') continue;
    for (const [ux, uz] of [...DIRS, ...DIRS.map(([a, b]) => [-a, -b] as [number, number])]) {
      const sx = s.x - ux * L;
      const sz = s.z - uz * L;
      const gx = s.x + ux * L;
      const gz = s.z + uz * L;
      if (trueClearance(sx, sz) < 1.6 || trueClearance(gx, gz) < 1.6) continue;
      // The whole detour ring must be open ground so the ideal detour is the tangent-arc route.
      let ringOk = true;
      for (let a = 0; a < 32 && ringOk; a++) {
        const ang = (a / 32) * Math.PI * 2;
        const rr = s.radius + BODY + 0.8;
        if (trueClearance(s.x + Math.cos(ang) * rr, s.z + Math.sin(ang) * rr) < 1.2) ringOk = false;
      }
      if (!ringOk) continue;
      let otherNear = false;
      for (const o of world.structures) {
        if (o.id !== s.id && Math.hypot(o.x - s.x, o.z - s.z) < L + o.radius + 3) otherNear = true;
      }
      if (otherNear) continue;
      return { s, sx, sz, gx, gz, L };
    }
  }
  throw new Error('no structure with open ground on two opposite sides');
}

function idealDetour(L: number, rb: number): number {
  const tangent = Math.sqrt(L * L - rb * rb);
  const arc = Math.PI - 2 * Math.acos(rb / L);
  return 2 * tangent + rb * arc;
}

interface WalkRun {
  readonly ticks: number;
  readonly arrived: boolean;
  readonly minCenterDist: number;
  readonly stepLen: number;
  readonly hashes: number[];
}

function runAround(destroyed: boolean, clearCacheAt = -1): WalkRun & { c: AroundCase } {
  const world = createTamLoWorld({ seed: 2103, teamSize: 5 });
  advanceCountdown(world);
  const c = findAroundCase(world, 3.2);
  if (destroyed) c.s.hp = 0;
  const f = world.fighters.find((x) => x.teamId === 0)!;
  f.x = c.sx;
  f.z = c.sz;
  const hashes: number[] = [];
  let minCenterDist = Infinity;
  let stepLen = 0;
  let arrived = false;
  let ticks = 0;
  for (; ticks < 600; ticks++) {
    if (ticks === clearCacheAt) clearTamLoNavCache();
    const px = f.x;
    const pz = f.z;
    step(world, ticks === 0 ? [{ actor: f.id, type: 'move', x: c.gx, z: c.gz }] : []);
    if (ticks === 0) stepLen = Math.hypot(f.x - px, f.z - pz);
    hashes.push(hashWorld(world));
    minCenterDist = Math.min(minCenterDist, Math.hypot(f.x - c.s.x, f.z - c.s.z));
    if (Math.hypot(f.x - c.gx, f.z - c.gz) < 0.02) {
      arrived = true;
      ticks += 1;
      break;
    }
  }
  return { c, ticks, arrived, minCenterDist, stepLen, hashes };
}

describe('21c Tam Lộ pathing: clearance, structures, rubble, wall slide', () => {
  it('(a) walks around a standing tower within 1.3x the ideal detour, never overlapping it', () => {
    const run = runAround(false);
    const rb = tamLoStructureBlockRadius(run.c.s) + BODY;
    const ideal = idealDetour(run.c.L, rb);
    expect(run.arrived).toBe(true);
    expect(run.stepLen).toBeGreaterThan(0.01);
    expect(run.ticks * run.stepLen).toBeLessThanOrEqual(1.3 * ideal);
    // The body circle never overlaps the structure's collision circle.
    expect(run.minCenterDist).toBeGreaterThanOrEqual(rb - 0.02);
  });

  it('(b) same around a destroyed tower, using its rubble collision radius', () => {
    const run = runAround(true);
    const r = tamLoStructureBlockRadius(run.c.s);
    expect(r).toBeLessThan(run.c.s.radius);
    expect(r).toBeGreaterThan(0.5);
    const rb = r + BODY;
    const ideal = idealDetour(run.c.L, rb);
    expect(run.arrived).toBe(true);
    expect(run.ticks * run.stepLen).toBeLessThanOrEqual(1.3 * ideal);
    expect(run.minCenterDist).toBeGreaterThanOrEqual(rb - 0.02);
  });

  it('(b2) rubble collision matches the rubble mesh footprint within 0.3m', () => {
    const geo = new THREE.DodecahedronGeometry(TAM_LO_RUBBLE_ROCK_RADIUS, 0);
    const pos = geo.attributes.position!;
    const v = new THREE.Vector3();
    for (const radius of [1.125, 2.25]) {
      const group = new THREE.Group();
      group.scale.setScalar(TAM_LO_RUBBLE_GROUP_SCALE);
      for (const c of tamLoRubbleChunkLayout(radius)) {
        const m = new THREE.Mesh(geo);
        m.position.set(c.x, c.y, c.z);
        m.scale.set(c.sx, c.sy, c.sz);
        m.rotation.set(c.rx, c.ry, c.rz);
        group.add(m);
      }
      group.updateMatrixWorld(true);
      let footprint = 0;
      for (const m of group.children) {
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
          footprint = Math.max(footprint, Math.hypot(v.x, v.z));
        }
      }
      const simR = tamLoStructureBlockRadius({ radius, hp: 0 });
      expect(Math.abs(footprint - simR)).toBeLessThanOrEqual(0.3);
    }
  });

  it('(c) A* path through a >= 3m trail keeps >= 0.9m from the walls', () => {
    setTamLoNavStructures([]);
    // Find the longest straight trail (>= 6m): centre line with >= 1.5m clearance (>= 3m wide) and walls on
    // both sides within 3.5m (a trail, not open ground).
    let found: { px: number; pz: number; ux: number; uz: number; nx: number; nz: number; len: number } | null = null;
    for (let x = -70; x <= 70; x += 1) {
      for (let z = -70; z <= 70; z += 1) {
        if (trueClearance(x, z) < 1.5) continue;
        for (const [ux, uz] of DIRS) {
          const nx = -uz;
          const nz = ux;
          let len = 0;
          for (let s = 0; s <= 20; s += 0.5) {
            const qx = x + ux * s;
            const qz = z + uz * s;
            if (trueClearance(qx, qz) < 1.5) break;
            if (!wallWithin(qx, qz, nx, nz, 3.5) || !wallWithin(qx, qz, -nx, -nz, 3.5)) break;
            len = s;
          }
          if (len >= 6 && (!found || len > found.len)) found = { px: x, pz: z, ux, uz, nx, nz, len };
        }
      }
    }
    expect(found).not.toBeNull();
    const t = found!;
    // Start and goal hug the same (+n) wall at the two ends of the trail.
    const hug = (bx: number, bz: number): { x: number; z: number } => {
      let best = { x: bx, z: bz };
      for (let o = 0; o <= 2.6; o += 0.05) {
        const qx = bx + t.nx * o;
        const qz = bz + t.nz * o;
        if (!isTamLoBodyClearAt(qx, qz) || trueClearance(qx, qz) < 0.5) break;
        best = { x: qx, z: qz };
      }
      return best;
    };
    const a = hug(t.px, t.pz);
    const b = hug(t.px + t.ux * t.len, t.pz + t.uz * t.len);
    expect(trueClearance(a.x, a.z)).toBeLessThan(0.8);
    let x = a.x;
    let z = a.z;
    const pts: { x: number; z: number }[] = [];
    let arrived = false;
    for (let i = 0; i < 800; i++) {
      const wp = tamLoNextWaypoint(x, z, b.x, b.z);
      const d = Math.hypot(wp.x - x, wp.z - z);
      if (d < 1e-6) break;
      const k = Math.min(1, 0.1 / d);
      const next = stepTamLoWalk(x, z, x + (wp.x - x) * k, z + (wp.z - z) * k);
      x = next.x;
      z = next.z;
      pts.push({ x, z });
      if (Math.hypot(x - b.x, z - b.z) < 0.02) {
        arrived = true;
        break;
      }
    }
    expect(arrived).toBe(true);
    let checked = 0;
    let minClr = Infinity;
    for (const p of pts) {
      const along = (p.x - t.px) * t.ux + (p.z - t.pz) * t.uz;
      if (along < 2 || along > t.len - 2) continue;
      checked++;
      minClr = Math.min(minClr, trueClearance(p.x, p.z));
    }
    expect(checked).toBeGreaterThan(15);
    expect(minClr).toBeGreaterThanOrEqual(0.9);
  });

  it('(d) a diagonal push into a straight wall slides along it at >= 85% speed', () => {
    // Find a straight wall face: 6m run with the body hugging it (clearance 0.42..0.6).
    let found: { x: number; z: number; ux: number; uz: number; nx: number; nz: number } | null = null;
    for (let x = -70; x <= 70 && !found; x += 0.5) {
      for (let z = -70; z <= 70 && !found; z += 0.5) {
        for (const [ux, uz] of [
          [1, 0],
          [0, 1],
          [-1, 0],
          [0, -1],
        ] as const) {
          // wall on the +n side
          for (const sgn of [1, -1]) {
            const nx = -uz * sgn;
            const nz = ux * sgn;
            let ok = true;
            for (let s = 0; s <= 6 && ok; s += 0.25) {
              const qx = x + ux * s;
              const qz = z + uz * s;
              if (!isTamLoBodyClearAt(qx, qz)) ok = false;
              else {
                const cl = trueClearance(qx, qz, 1.5);
                if (cl < 0.42 || cl > 0.6) ok = false;
                else if (trueClearance(qx + nx * 0.7, qz + nz * 0.7, 0.3) > 0.01) ok = false; // wall is on +n
                else if (trueClearance(qx - nx * 1.2, qz - nz * 1.2, 1.0) < 0.6) ok = false; // open on -n
              }
            }
            if (ok) {
              found = { x, z, ux, uz, nx, nz };
              break;
            }
          }
          if (found) break;
        }
      }
    }
    expect(found).not.toBeNull();
    const w = found!;
    const dirX = (w.ux + w.nx) * Math.SQRT1_2;
    const dirZ = (w.uz + w.nz) * Math.SQRT1_2;
    const stepLen = 0.1;
    let x = w.x;
    let z = w.z;
    let travelled = 0;
    const ticks = 50;
    for (let i = 0; i < ticks; i++) {
      const next = stepTamLoWalk(x, z, x + dirX * stepLen, z + dirZ * stepLen);
      travelled += Math.hypot(next.x - x, next.z - z);
      x = next.x;
      z = next.z;
    }
    expect(travelled / (ticks * stepLen)).toBeGreaterThanOrEqual(0.85);
    // ... and it actually went along the wall, not back into the open.
    expect((x - w.x) * w.ux + (z - w.z) * w.uz).toBeGreaterThanOrEqual(0.85 * ticks * stepLen * 0.9);
  });

  it('(e) a 1.2m gap between two blockers is still walkable', () => {
    // Open ground big enough for the test rig.
    let P: { x: number; z: number } | null = null;
    for (let x = -60; x <= 60 && !P; x += 1) {
      for (let z = -60; z <= 60 && !P; z += 1) {
        const px = x + 0.5;
        const pz = z + 0.5;
        if (trueClearance(px, pz, 4) >= 3.9) P = { x: px, z: pz };
      }
    }
    expect(P).not.toBeNull();
    const r = 5;
    const gap = 1.2;
    // Two big circles left/right of P along x, leaving a 1.2m gap centred on P; walk along z through it.
    const blockers: TamLoNavStructure[] = [
      { x: P!.x - gap / 2 - r, z: P!.z, radius: r, hp: 1 },
      { x: P!.x + gap / 2 + r, z: P!.z, radius: r, hp: 1 },
    ];
    setTamLoNavStructures(blockers);
    const ax = P!.x;
    const az = P!.z - 3.2;
    const bx = P!.x;
    const bz = P!.z + 3.2;
    let x = ax;
    let z = az;
    let arrived = false;
    let ticks = 0;
    for (; ticks < 400; ticks++) {
      const wp = tamLoNextWaypoint(x, z, bx, bz);
      const d = Math.hypot(wp.x - x, wp.z - z);
      if (d < 1e-6) break;
      const k = Math.min(1, 0.1 / d);
      let next = stepTamLoWalk(x, z, x + (wp.x - x) * k, z + (wp.z - z) * k);
      for (const c of blockers) {
        const ox = next.x - c.x;
        const oz = next.z - c.z;
        const dd = Math.hypot(ox, oz);
        if (dd < c.radius) next = { x: c.x + (ox / dd) * c.radius, z: c.z + (oz / dd) * c.radius };
      }
      x = next.x;
      z = next.z;
      if (Math.hypot(x - bx, z - bz) < 0.02) {
        arrived = true;
        ticks += 1;
        break;
      }
    }
    setTamLoNavStructures([]);
    expect(arrived).toBe(true);
    // Straight through the gap, not around the 10m-wide blockers.
    expect(ticks * 0.1).toBeLessThanOrEqual(6.4 * 1.3);
    expect(isTamLoSegmentClear(ax, az, bx, bz)).toBe(true);
  });

  it('(f) deterministic: same world hashes across two runs and across a mid-run cache clear', () => {
    const a = runAround(true);
    const b = runAround(true);
    const c = runAround(true, 7);
    expect(b.hashes).toEqual(a.hashes);
    expect(c.hashes).toEqual(a.hashes);
  });
});
