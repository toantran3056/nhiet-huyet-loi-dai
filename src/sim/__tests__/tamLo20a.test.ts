import { describe, expect, it } from 'vitest';
import {
  TAM_LO_BASE_EXITS,
  TAM_LO_BASE_OUTLINES,
  pointInTamLoPolygon,
  tamLoArcBulge,
  tamLoExitOffset,
} from '../tamLo/baseShape';
import { TAM_LO_ARENA_HALF_SIZE, TAM_LO_FOUNTAINS } from '../tamLo/mapConfig';
import {
  TAM_LO_ART_BUSHES,
  TAM_LO_BOSS_PITS,
  TAM_LO_CAMPS,
  TAM_LO_CELL_BUSH,
  TAM_LO_CELL_ROCK,
  TAM_LO_CELL_TREE,
  TAM_LO_GRID,
  TAM_LO_GRID_CELL,
  TAM_LO_GRID_SIZE,
  isTamLoWallClass,
  tamLoCellCenter,
} from '../tamLo/mapGrid';
import { buildTamLoGridProps } from '../../render/arena/tamLoTerrainData';
import {
  TAM_LO_BODY_RADIUS,
  isTamLoBodyClearAt,
  isTamLoSightClear,
  traceTamLoProjectile,
  stepTamLoWalk,
  tamLoNextWaypoint,
} from '../tamLo/nav';

const G = TAM_LO_GRID_SIZE;
const CELL = TAM_LO_GRID_CELL;
const HALF = TAM_LO_ARENA_HALF_SIZE;
// Pre-20a interior wall count outside the 1.5m border (r,c in [3, G-4]) and excluding BASEWALL (4314 ROCK + 12184 TREE).
const OLD_INTERIOR_WALL_COUNT = 16498;

const RIVER_CENTER_SPINE: readonly { readonly x: number; readonly z: number }[] = [
  { x: -46, z: 46 },
  { x: -35, z: 40 },
  { x: -27, z: 33 },
  { x: -21, z: 24 },
  { x: -16, z: 16 },
  { x: 0, z: 0 },
  { x: 16, z: -16 },
  { x: 21, z: -24 },
  { x: 27, z: -33 },
  { x: 35, z: -40 },
  { x: 46, z: -46 },
];

function idx(r: number, c: number): number {
  return r * G + c;
}

function measurePerpWalkableWidth(px: number, pz: number, tx: number, tz: number): number {
  const nx = -tz;
  const nz = tx;
  let pos = 0;
  let neg = 0;
  for (let d = 0.25; d <= 20; d += 0.25) {
    const r = Math.floor((px + nx * d + HALF) / CELL);
    const c = Math.floor((pz + nz * d + HALF) / CELL);
    if (r < 0 || c < 0 || r >= G || c >= G || isTamLoWallClass(TAM_LO_GRID[idx(r, c)]!)) break;
    pos = d;
  }
  for (let d = 0.25; d <= 20; d += 0.25) {
    const r = Math.floor((px - nx * d + HALF) / CELL);
    const c = Math.floor((pz - nz * d + HALF) / CELL);
    if (r < 0 || c < 0 || r >= G || c >= G || isTamLoWallClass(TAM_LO_GRID[idx(r, c)]!)) break;
    neg = d;
  }
  return pos + neg;
}

function inBaseOrStairFan(x: number, z: number): boolean {
  if (TAM_LO_BASE_OUTLINES.some((poly) => pointInTamLoPolygon({ x, z }, poly))) return true;
  for (const e of TAM_LO_BASE_EXITS) {
    const dx = e.e2.x - e.e1.x;
    const dz = e.e2.z - e.e1.z;
    const len2 = dx * dx + dz * dz;
    const t = ((x - e.e1.x) * dx + (z - e.e1.z) * dz) / len2;
    if (t < 0 || t > 1) continue;
    const off = tamLoExitOffset(e, { x, z });
    if (off >= 0 && off <= tamLoArcBulge(e, e.sagitta, t)) return true;
  }
  return false;
}

function isExemptFromDeadEndCheck(r: number, c: number): boolean {
  const { x, z } = tamLoCellCenter(r, c);
  if (inBaseOrStairFan(x, z)) return true;
  for (const f of TAM_LO_FOUNTAINS) if (Math.hypot(x - f.x, z - f.z) <= f.r + 3) return true;
  for (const cp of TAM_LO_CAMPS) if (Math.hypot(x - cp.x, z - cp.z) <= 6.0) return true;
  for (const bp of TAM_LO_BOSS_PITS) if (Math.hypot(x - bp.x, z - bp.z) <= 7.0) return true;
  return false;
}

function computeWallDistGrid(): Float64Array {
  const INF = 1e9;
  const dt = new Float64Array(G * G);
  for (let p = 0; p < G * G; p += 1) dt[p] = isTamLoWallClass(TAM_LO_GRID[p]!) ? 0 : INF;
  for (let c = 0; c < G; c += 1) {
    for (let r = 1; r < G; r += 1) dt[idx(r, c)] = Math.min(dt[idx(r, c)]!, dt[idx(r - 1, c)]! + 1);
    for (let r = G - 2; r >= 0; r -= 1) dt[idx(r, c)] = Math.min(dt[idx(r, c)]!, dt[idx(r + 1, c)]! + 1);
  }
  const distM = new Float64Array(G * G);
  const v = new Int32Array(G);
  const z = new Float64Array(G + 1);
  const f = new Float64Array(G);
  for (let r = 0; r < G; r += 1) {
    for (let c = 0; c < G; c += 1) f[c] = dt[idx(r, c)]! >= INF ? INF : dt[idx(r, c)]! ** 2;
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < G; q += 1) {
      let s: number;
      while (true) {
        const r0 = v[k]!;
        s = (f[q]! + q * q - (f[r0]! + r0 * r0)) / (2 * q - 2 * r0);
        if (s > z[k]!) break;
        k -= 1;
      }
      k += 1;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < G; q += 1) {
      while (z[k + 1]! < q) k += 1;
      distM[idx(r, q)] = Math.sqrt(f[v[k]!]! + (q - v[k]!) ** 2) * CELL;
    }
  }
  return distM;
}

function supercoverLine(r0: number, c0: number, r1: number, c1: number): number[] {
  const pts: number[] = [];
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

describe('20a Tam Lộ geometry cleanup, river clearance & dead-end removal', () => {
  it('(a) has zero wall cells within 10m of mid crossroads (0,0) except BUSH', () => {
    const violations: Array<{ x: number; z: number; cls: number }> = [];
    for (let r = 0; r < G; r += 1) {
      for (let c = 0; c < G; c += 1) {
        const { x, z } = tamLoCellCenter(r, c);
        if (Math.hypot(x, z) > 10.0) continue;
        const cls = TAM_LO_GRID[idx(r, c)]!;
        if (cls !== TAM_LO_CELL_BUSH && isTamLoWallClass(cls)) {
          violations.push({ x, z, cls });
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('(b) keeps perpendicular walkable width >= 6m along river from Blue boss to Red boss (excluding 8m pit zones)', () => {
    const b0 = TAM_LO_BOSS_PITS[0]!;
    const b1 = TAM_LO_BOSS_PITS[1]!;
    const segments: Array<readonly [{ readonly x: number; readonly z: number }, { readonly x: number; readonly z: number }]> = [
      [b0, b1],
      ...RIVER_CENTER_SPINE.slice(0, -1).map((p, i) => [p, RIVER_CENTER_SPINE[i + 1]!] as const),
    ];

    let minMeasured = Infinity;
    for (const [a, b] of segments) {
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      const tx = dx / len;
      const tz = dz / len;
      for (let s = 0; s <= len; s += 2) {
        const px = a.x + tx * s;
        const pz = a.z + tz * s;
        if (Math.hypot(px - b0.x, pz - b0.z) <= 8.0 || Math.hypot(px - b1.x, pz - b1.z) <= 8.0) continue;
        const w = measurePerpWalkableWidth(px, pz, tx, tz);
        if (w < minMeasured) minMeasured = w;
        expect(w, `river width at (${px.toFixed(1)}, ${pz.toFixed(1)})`).toBeGreaterThanOrEqual(6.0);
      }
    }
    expect(minMeasured).toBeGreaterThanOrEqual(6.0);
  });

  it('(c) nav.ts A* path connects every jungle camp and boss pit to its team fountain', () => {
    const starts: Array<{ label: string; x: number; z: number; team: 0 | 1 }> = [
      ...TAM_LO_CAMPS.map((cp, i) => ({
        label: `camp-${i}`,
        x: cp.x,
        z: cp.z,
        team: (i < 5 ? 0 : 1) as 0 | 1,
      })),
      ...TAM_LO_BOSS_PITS.map((bp, i) => ({
        label: `boss-${i}`,
        x: bp.x,
        z: bp.z,
        team: (i === 0 ? 0 : 1) as 0 | 1,
      })),
    ];

    for (const s of starts) {
      const f = TAM_LO_FOUNTAINS[s.team]!;
      expect(isTamLoBodyClearAt(s.x, s.z, TAM_LO_BODY_RADIUS), `${s.label} walkable`).toBe(true);
      let cx = s.x;
      let cz = s.z;
      let reached = false;
      for (let step = 0; step < 260; step += 1) {
        if (Math.hypot(cx - f.x, cz - f.z) <= 2.0) {
          reached = true;
          break;
        }
        const wp = tamLoNextWaypoint(cx, cz, f.x, f.z);
        const dx = wp.x - cx;
        const dz = wp.z - cz;
        const d = Math.hypot(dx, dz);
        expect(d, `${s.label} step ${step} non-zero waypoint`).toBeGreaterThan(1e-4);
        const move = Math.min(d, 1.0);
        const next = stepTamLoWalk(cx, cz, cx + (dx / d) * move, cz + (dz / d) * move, TAM_LO_BODY_RADIUS);
        expect(
          Math.hypot(next.x - cx, next.z - cz),
          `${s.label} step ${step} makes progress`,
        ).toBeGreaterThan(0.05);
        expect(
          isTamLoBodyClearAt(next.x, next.z, TAM_LO_BODY_RADIUS),
          `${s.label} step ${step} clear body`,
        ).toBe(true);
        cx = next.x;
        cz = next.z;
      }
      expect(reached, `${s.label} reached team fountain`).toBe(true);
    }
  });

  it('(d) has zero non-exempt open cells trapped in 1-exit dead-end pockets (exit < 4m, depth > 3m) & keeps >= 1.5m bush openings', () => {
    const distWall = computeWallDistGrid();
    const fountain0 = TAM_LO_FOUNTAINS[0];
    const fountainStart = idx(Math.floor((fountain0.x + HALF) / CELL), Math.floor((fountain0.z + HALF) / CELL));
    const dirs16 = Array.from({ length: 16 }, (_, k) => [Math.cos((k / 16) * Math.PI), Math.sin((k / 16) * Math.PI)] as const);

    const bfsStampA = new Uint32Array(G * G);
    const bfsStampB = new Uint32Array(G * G);
    let stampId = 1;

    const cands: number[] = [];
    for (let r = 4; r < G - 4; r += 1) {
      for (let c = 4; c < G - 4; c += 1) {
        const p = idx(r, c);
        if (isTamLoWallClass(TAM_LO_GRID[p]!) || distWall[p]! > 2.1 || isExemptFromDeadEndCheck(r, c)) continue;
        cands.push(p);
      }
    }
    cands.sort((a, b) => distWall[b]! - distWall[a]!);

    const testedCuts = new Set<number>();
    const foundPockets: Array<{ cells: number; depth: number; clearW: number }> = [];

    for (const p of cands) {
      const r = Math.floor(p / G);
      const c = p % G;
      for (const [dx, dy] of dirs16) {
        let w1: [number, number] | null = null;
        let w2: [number, number] | null = null;
        for (let s = 1; s <= 9; s += 1) {
          const rr = Math.round(r + dx * s);
          const cc = Math.round(c + dy * s);
          if (rr < 0 || cc < 0 || rr >= G || cc >= G) break;
          if (isTamLoWallClass(TAM_LO_GRID[idx(rr, cc)]!)) {
            w1 = [rr, cc];
            break;
          }
        }
        if (!w1) continue;
        for (let s = 1; s <= 9; s += 1) {
          const rr = Math.round(r - dx * s);
          const cc = Math.round(c - dy * s);
          if (rr < 0 || cc < 0 || rr >= G || cc >= G) break;
          if (isTamLoWallClass(TAM_LO_GRID[idx(rr, cc)]!)) {
            w2 = [rr, cc];
            break;
          }
        }
        if (!w2) continue;
        const clearW = Math.hypot(w1[0] - w2[0], w1[1] - w2[1]) * CELL - CELL;
        if (clearW >= 4.0) continue;

        const i1 = idx(w1[0], w1[1]);
        const i2 = idx(w2[0], w2[1]);
        const key = i1 < i2 ? i1 * (G * G) + i2 : i2 * (G * G) + i1;
        if (testedCuts.has(key)) continue;
        testedCuts.add(key);

        const cutArr = supercoverLine(w1[0], w1[1], w2[0], w2[1]).filter(
          (cp) => !isTamLoWallClass(TAM_LO_GRID[cp]!),
        );
        if (cutArr.length === 0) continue;

        const cutSet = new Set(cutArr);
        const adj: number[] = [];
        for (const cp of cutArr) {
          const cr = Math.floor(cp / G);
          const cc = cp % G;
          for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            const nr = cr + dr;
            const nc = cc + dc;
            if (nr < 0 || nc < 0 || nr >= G || nc >= G) continue;
            const np = idx(nr, nc);
            if (!isTamLoWallClass(TAM_LO_GRID[np]!) && !cutSet.has(np)) adj.push(np);
          }
        }
        if (adj.length < 2) continue;

        const cutCenterR = cutArr.reduce((acc, cp) => acc + Math.floor(cp / G), 0) / cutArr.length;
        const cutCenterC = cutArr.reduce((acc, cp) => acc + (cp % G), 0) / cutArr.length;
        const drLine = Math.floor(cutArr[cutArr.length - 1]! / G) - Math.floor(cutArr[0]! / G);
        const dcLine = (cutArr[cutArr.length - 1]! % G) - (cutArr[0]! % G);
        const sidePos: number[] = [];
        const sideNeg: number[] = [];
        for (const np of adj) {
          const cross = (Math.floor(np / G) - cutCenterR) * dcLine - ((np % G) - cutCenterC) * drLine;
          if (cross >= 0) sidePos.push(np);
          else sideNeg.push(np);
        }
        if (sidePos.length === 0 || sideNeg.length === 0) continue;

        stampId += 1;
        const st = stampId;
        const qA = [...sidePos];
        const qB = [...sideNeg];
        let hitOverlap = false;
        for (const np of qA) bfsStampA[np] = st;
        for (const np of qB) {
          if (bfsStampA[np] === st) {
            hitOverlap = true;
            break;
          }
          bfsStampB[np] = st;
        }
        if (hitOverlap) continue;

        let hA = 0;
        let hB = 0;
        let aIsF = false;
        let bIsF = false;
        let connected = false;
        while (hA < qA.length && hB < qB.length) {
          const pA = qA[hA++]!;
          if (pA === fountainStart) aIsF = true;
          const rA = Math.floor(pA / G);
          const cA = pA % G;
          for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            const nr = rA + dr;
            const nc = cA + dc;
            if (nr < 0 || nc < 0 || nr >= G || nc >= G) continue;
            const np = idx(nr, nc);
            if (isTamLoWallClass(TAM_LO_GRID[np]!) || cutSet.has(np)) continue;
            if (bfsStampB[np] === st) {
              connected = true;
              break;
            }
            if (bfsStampA[np] !== st) {
              bfsStampA[np] = st;
              qA.push(np);
            }
          }
          if (connected || hA >= qA.length) break;

          const pB = qB[hB++]!;
          if (pB === fountainStart) bIsF = true;
          const rB = Math.floor(pB / G);
          const cB = pB % G;
          for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            const nr = rB + dr;
            const nc = cB + dc;
            if (nr < 0 || nc < 0 || nr >= G || nc >= G) continue;
            const np = idx(nr, nc);
            if (isTamLoWallClass(TAM_LO_GRID[np]!) || cutSet.has(np)) continue;
            if (bfsStampA[np] === st) {
              connected = true;
              break;
            }
            if (bfsStampB[np] !== st) {
              bfsStampB[np] = st;
              qB.push(np);
            }
          }
          if (connected) break;
        }
        if (connected) continue;

        const pocket = hA >= qA.length ? qA : qB;
        if ((hA >= qA.length && aIsF) || (hB >= qB.length && bIsF) || pocket.includes(fountainStart)) continue;

        const pSet = new Set(pocket);
        const dMap = new Map<number, number>();
        const dq: number[] = [];
        let hasNonExempt = false;
        for (const cp of pocket) {
          const cr = Math.floor(cp / G);
          const cc = cp % G;
          if (!isExemptFromDeadEndCheck(cr, cc)) hasNonExempt = true;
          for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            if (cutSet.has(idx(cr + dr, cc + dc))) {
              dMap.set(cp, 0.5);
              dq.push(cp);
              break;
            }
          }
        }
        if (!hasNonExempt) continue;

        let maxDepth = 0;
        for (let dh = 0; dh < dq.length; dh += 1) {
          const cp = dq[dh]!;
          const d = dMap.get(cp)!;
          if (d > maxDepth) maxDepth = d;
          const cr = Math.floor(cp / G);
          const cc = cp % G;
          for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            const np = idx(cr + dr, cc + dc);
            if (pSet.has(np) && !dMap.has(np)) {
              dMap.set(np, d + 0.5);
              dq.push(np);
            }
          }
        }
        if (maxDepth > 3.0) {
          foundPockets.push({ cells: pocket.length, depth: maxDepth, clearW });
        }
      }
    }
    expect(foundPockets).toEqual([]);

    // Bush collar requirement (Req 3): >= 1.5m open space in >= 2 directions around each kept bush circle.
    for (const group of TAM_LO_ART_BUSHES) {
      for (const [bx, bz, br] of group) {
        let clearDirs = 0;
        for (let k = 0; k < 8; k += 1) {
          const a = (k / 8) * Math.PI * 2;
          let dirOk = true;
          for (let d = br + 0.25; d <= br + 1.5; d += 0.25) {
            const r = Math.floor((bx + Math.cos(a) * d + HALF) / CELL);
            const c = Math.floor((bz + Math.sin(a) * d + HALF) / CELL);
            if (r < 0 || c < 0 || r >= G || c >= G || isTamLoWallClass(TAM_LO_GRID[idx(r, c)]!)) {
              dirOk = false;
              break;
            }
          }
          if (dirOk) clearDirs += 1;
        }
        expect(clearDirs).toBeGreaterThanOrEqual(2);
      }
    }

    // Boss pits have a >= 5m wide entrance mouth.
    for (const bp of TAM_LO_BOSS_PITS) {
      let maxOpenChord = 0;
      let curOpen = 0;
      const samples = 36;
      const flags: boolean[] = [];
      for (let k = 0; k < samples; k += 1) {
        const a = (k / samples) * Math.PI * 2;
        const r = Math.floor((bp.x + Math.cos(a) * 5.0 + HALF) / CELL);
        const c = Math.floor((bp.z + Math.sin(a) * 5.0 + HALF) / CELL);
        flags.push(r >= 0 && c >= 0 && r < G && c < G && !isTamLoWallClass(TAM_LO_GRID[idx(r, c)]!));
      }
      for (let k = 0; k < samples * 2; k += 1) {
        if (flags[k % samples]) {
          curOpen = Math.min(samples, curOpen + 1);
          const chord = 2 * 5.0 * Math.sin(Math.min(Math.PI, (curOpen * Math.PI * 2) / samples) / 2);
          if (chord > maxOpenChord) maxOpenChord = chord;
        } else {
          curOpen = 0;
        }
      }
      expect(maxOpenChord).toBeGreaterThanOrEqual(5.0);
    }
  });

  it('(e) follows the art: drawn forest/rock is wall, yet the playable interior stays mostly open', () => {
    // 20a follow-up: walls are traced from the drawn trees / hedges / boulder lines of the map art, so the
    // count is no longer forced below the pre-20a baseline (that rule emptied the jungle). It is reported and
    // bounded: >= 70% of the cells farther than 8m from the map edge stay walkable.
    let interiorWalls = 0;
    for (let r = 3; r < G - 3; r += 1) {
      for (let c = 3; c < G - 3; c += 1) {
        const k = TAM_LO_GRID[idx(r, c)]!;
        if (k === TAM_LO_CELL_ROCK || k === TAM_LO_CELL_TREE) interiorWalls += 1;
      }
    }
    let inner = 0;
    let innerOpen = 0;
    for (let r = 16; r < G - 16; r += 1) {
      for (let c = 16; c < G - 16; c += 1) {
        inner += 1;
        if (!isTamLoWallClass(TAM_LO_GRID[idx(r, c)]!)) innerOpen += 1;
      }
    }
    console.log(`[20a] interior walls ${interiorWalls} (pre-20a ${OLD_INTERIOR_WALL_COUNT}), inner open ${((innerOpen / inner) * 100).toFixed(1)}%`);
    expect(interiorWalls).toBeGreaterThan(OLD_INTERIOR_WALL_COUNT * 0.6);
    expect(innerOpen / inner).toBeGreaterThanOrEqual(0.7);
  });

  it('(f) preserves exact 180-degree origin symmetry across all 320x320 cells', () => {
    for (let r = 0; r < G; r += 1) {
      for (let c = 0; c < G; c += 1) {
        expect(TAM_LO_GRID[idx(r, c)]).toBe(TAM_LO_GRID[idx(G - 1 - r, G - 1 - c)]);
      }
    }
  });
  it('(g) has no interior wall speck: every 8-connected rock/tree component inside the border is >= 36 cells', () => {
    const seen = new Uint8Array(G * G);
    let smallest = Infinity;
    let count = 0;
    const isInner = (k: number): boolean => k === TAM_LO_CELL_ROCK || k === TAM_LO_CELL_TREE;
    for (let r = 3; r < G - 3; r += 1) {
      for (let c = 3; c < G - 3; c += 1) {
        const p0 = idx(r, c);
        if (seen[p0] || !isInner(TAM_LO_GRID[p0]!)) continue;
        const stack = [p0];
        seen[p0] = 1;
        let size = 0;
        while (stack.length > 0) {
          const p = stack.pop()!;
          size += 1;
          const pr = Math.floor(p / G);
          const pc = p % G;
          for (let dr = -1; dr <= 1; dr += 1) {
            for (let dc = -1; dc <= 1; dc += 1) {
              const nr = pr + dr;
              const nc = pc + dc;
              if (nr < 3 || nc < 3 || nr >= G - 3 || nc >= G - 3) continue;
              const np = idx(nr, nc);
              if (!seen[np] && isInner(TAM_LO_GRID[np]!)) {
                seen[np] = 1;
                stack.push(np);
              }
            }
          }
        }
        count += 1;
        smallest = Math.min(smallest, size);
      }
    }
    console.log(`[20a] interior wall components ${count}, smallest ${smallest}`);
    expect(smallest).toBeGreaterThanOrEqual(36);
  });

  it('(h) puts a 3D tree canopy or boulder over every interior wall cell (no empty wall, no tree on walkable ground)', () => {
    const props = buildTamLoGridProps();
    const trees = props.trees.filter((t) => !t.isBorder);
    const rocks = props.rocks.filter((rk) => !rk.isBorder);
    for (const t of trees) {
      const r = Math.floor((t.x + HALF) / CELL);
      const c = Math.floor((t.z + HALF) / CELL);
      expect(TAM_LO_GRID[idx(r, c)], `tree at (${t.x.toFixed(2)}, ${t.z.toFixed(2)}) on a tree cell`).toBe(TAM_LO_CELL_TREE);
    }
    let uncovered = 0;
    for (let r = 3; r < G - 3; r += 1) {
      for (let c = 3; c < G - 3; c += 1) {
        const k = TAM_LO_GRID[idx(r, c)]!;
        if (k !== TAM_LO_CELL_ROCK && k !== TAM_LO_CELL_TREE) continue;
        const { x, z } = tamLoCellCenter(r, c);
        const covered =
          trees.some((t) => Math.abs(t.x - x) < 2 && Math.abs(t.z - z) < 2 && Math.hypot(t.x - x, t.z - z) <= t.canopyRadius) ||
          rocks.some((rk) => Math.abs(rk.x - x) < 2 && Math.abs(rk.z - z) < 2 && Math.hypot(rk.x - x, rk.z - z) <= rk.radiusXZ);
        if (!covered) uncovered += 1;
      }
    }
    // Only one-cell slivers hugging walkable ground may be left to the neighbouring canopy overhang.
    expect(uncovered).toBeLessThanOrEqual(40);
  });

  it('(i) the drawn hedge / tree row around the camp at (-9.3,-39.2) is a continuous wall with touching trees (and its mirror)', () => {
    const props = buildTamLoGridProps();
    const trees = props.trees.filter((t) => !t.isBorder);
    const rocks = props.rocks.filter((rk) => !rk.isBorder);
    // Sample points on the L-shaped row (art), and a ray crossing the row at each point.
    const samples: Array<{ p: [number, number]; a: [number, number]; b: [number, number] }> = [
      { p: [-10, -48], a: [-10, -53], b: [-10, -43] },
      { p: [-20, -40], a: [-15, -40], b: [-26, -40] },
      { p: [-20, -33], a: [-15.5, -33], b: [-25.5, -33] },
    ];
    for (const sgn of [1, -1]) {
      for (const s of samples) {
        const [px, pz] = [s.p[0] * sgn, s.p[1] * sgn];
        const [ax, az] = [s.a[0] * sgn, s.a[1] * sgn];
        const [bx, bz] = [s.b[0] * sgn, s.b[1] * sgn];
        const r = Math.floor((px + HALF) / CELL);
        const c = Math.floor((pz + HALF) / CELL);
        expect(isTamLoWallClass(TAM_LO_GRID[idx(r, c)]!), `row cell (${px}, ${pz}) is wall`).toBe(true);
        expect(isTamLoBodyClearAt(ax, az, TAM_LO_BODY_RADIUS), `ray start (${ax}, ${az}) walkable`).toBe(true);
        expect(isTamLoBodyClearAt(bx, bz, TAM_LO_BODY_RADIUS), `ray end (${bx}, ${bz}) walkable`).toBe(true);
        expect(isTamLoSightClear(ax, az, bx, bz), `sight across row at (${px}, ${pz}) blocked`).toBe(false);
        expect(traceTamLoProjectile(ax, az, bx, bz).hitWall).toBe(true);
      }
    }
    // Tree row: walk the row's tree cells inside the camp box; each must sit under a canopy, so trees along
    // the row are never farther apart than a canopy diameter.
    for (const sgn of [1, -1]) {
      for (let x = -24; x <= -6; x += 0.5) {
        for (let z = -50; z <= -28; z += 0.5) {
          const wx = (x + 0.25) * sgn;
          const wz = (z + 0.25) * sgn;
          const r = Math.floor((wx + HALF) / CELL);
          const c = Math.floor((wz + HALF) / CELL);
          const k = TAM_LO_GRID[idx(r, c)]!;
          if (k !== TAM_LO_CELL_TREE && k !== TAM_LO_CELL_ROCK) continue;
          const { x: cx, z: cz } = tamLoCellCenter(r, c);
          const covered =
            trees.some((t) => Math.hypot(t.x - cx, t.z - cz) <= t.canopyRadius) ||
            rocks.some((rk) => Math.hypot(rk.x - cx, rk.z - cz) <= rk.radiusXZ);
          expect(covered, `row cell (${cx}, ${cz}) under a canopy / boulder`).toBe(true);
        }
      }
    }
  });
});
