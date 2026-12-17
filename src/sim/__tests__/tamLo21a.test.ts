import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createTamLoArena } from '../../render/arena/tamLoArena';
import {
  TAM_LO_AUTUMN_CROWN_RADIUS,
  TAM_LO_CANOPY_MAX_OVERHANG,
  TAM_LO_PINE_CROWN_RADIUS,
  buildTamLoAutumnCrownGeometry,
  buildTamLoPineGeometry,
  tamLoRiverSignedDistance,
} from '../../render/arena/tamLoTerrainData';
import type { ArenaTextureSet } from '../../render/materials';
import {
  TAM_LO_ARENA_HALF_SIZE,
  TAM_LO_CORNER_ARC_RADIUS,
  TAM_LO_LANE_HALF_WIDTH,
  TAM_LO_LANE_POLYLINES,
  TAM_LO_LANE_ROUTES,
  TAM_LO_MINION_ID_BASE,
  type TamLoPoint,
} from '../tamLo/mapConfig';
import {
  TAM_LO_BOSS_PITS,
  TAM_LO_CELL_BUSH,
  TAM_LO_CELL_ROCK,
  TAM_LO_CELL_TREE,
  TAM_LO_CELL_WATER,
  TAM_LO_GRID,
  TAM_LO_GRID_CELL,
  TAM_LO_GRID_SIZE,
  isTamLoWallClass,
  tamLoCellCenter,
} from '../tamLo/mapGrid';
import {
  TAM_LO_BOSS_RIVERWARD,
  TAM_LO_RIVER_FORD_HALF_WIDTH,
  TAM_LO_RIVER_SPINE_BLUE,
  TAM_LO_RIVER_WALL_CLEARANCE,
} from '../tamLo/mapGrid.generated';
import { TAM_LO_MELEE_DMG, TAM_LO_MELEE_HP, createTamLoWorld, step } from '../index';
import type { TamLoLaneId, World } from '../types';

const G = TAM_LO_GRID_SIZE;
const CELL = TAM_LO_GRID_CELL;
const HALF = TAM_LO_ARENA_HALF_SIZE;
const idx = (r: number, c: number): number => r * G + c;
const rowOf = (x: number): number => Math.floor((x + HALF) / CELL);
const colOf = (z: number): number => Math.floor((z + HALF) / CELL);
const classAt = (x: number, z: number): number => {
  const r = rowOf(x);
  const c = colOf(z);
  if (r < 0 || c < 0 || r >= G || c >= G) return TAM_LO_CELL_ROCK;
  return TAM_LO_GRID[idx(r, c)]!;
};

function makeStubTextures(): ArenaTextureSet {
  const tex = () => {
    const t = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1, THREE.RGBAFormat);
    t.needsUpdate = true;
    return t as unknown as THREE.CanvasTexture;
  };
  const bundle = (key: ArenaTextureSet['stone']['key']) => ({ key, map: tex(), normalMap: tex(), aoMap: tex(), emissiveMap: tex() });
  return {
    stone: bundle('courtyard'),
    medallion: bundle('medallion'),
    roofTile: bundle('roofTile'),
    eaveTile: bundle('eaveTile'),
    plaster: bundle('plaster'),
    crimsonColumn: bundle('crimsonColumn'),
    crimsonLacquer: bundle('crimsonLacquer'),
    wood: bundle('wood'),
    window: bundle('window'),
    door: bundle('door'),
    awning: bundle('awning'),
    banner: bundle('banner'),
    carvedStone: bundle('stone'),
    bronze: bundle('bronze'),
    plaque: bundle('plaque'),
    lantern: bundle('lantern'),
    pine: bundle('pine'),
    snow: bundle('snow'),
    dispose: () => undefined,
  };
}

/** Exact distance (m) from a point to the nearest walkable 0.5m cell square (outside the grid = wall). */
function distToWalkable(x: number, z: number, maxR: number): number {
  const r0 = rowOf(x);
  const c0 = colOf(z);
  const n = Math.ceil(maxR / CELL) + 1;
  let best = Infinity;
  for (let dr = -n; dr <= n; dr += 1) {
    for (let dc = -n; dc <= n; dc += 1) {
      const r = r0 + dr;
      const c = c0 + dc;
      if (r < 0 || c < 0 || r >= G || c >= G) continue;
      if (isTamLoWallClass(TAM_LO_GRID[idx(r, c)]!)) continue;
      const { x: cx, z: cz } = tamLoCellCenter(r, c);
      const dx = Math.max(0, Math.abs(x - cx) - CELL / 2);
      const dz = Math.max(0, Math.abs(z - cz) - CELL / 2);
      best = Math.min(best, Math.hypot(dx, dz));
    }
  }
  return best;
}

function riverSd(x: number, z: number): number {
  let best = Infinity;
  for (const sgn of [1, -1]) {
    for (let i = 0; i + 1 < TAM_LO_RIVER_SPINE_BLUE.length; i += 1) {
      const a = TAM_LO_RIVER_SPINE_BLUE[i]!;
      const b = TAM_LO_RIVER_SPINE_BLUE[i + 1]!;
      const ax = a[0] * sgn;
      const az = a[1] * sgn;
      const dx = b[0] * sgn - ax;
      const dz = b[1] * sgn - az;
      const len2 = dx * dx + dz * dz;
      const t = len2 <= 1e-12 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2));
      const hw = dx * (z - az) - dz * (x - ax) > 0 ? a[2] + (b[2] - a[2]) * t : a[3] + (b[3] - a[3]) * t;
      best = Math.min(best, Math.hypot(x - (ax + t * dx), z - (az + t * dz)) - hw);
    }
  }
  return best;
}
const midLaneDist = (x: number, z: number): number => Math.abs(x - z) / Math.SQRT2;

/** Euclidean distance (m) from every cell centre to the nearest cell centre with mask = 1 (brute force in a window). */
function distToMaskGrid(mask: Uint8Array, maxM: number): Float64Array {
  const out = new Float64Array(G * G).fill(Infinity);
  const n = Math.ceil(maxM / CELL);
  const pts: number[] = [];
  for (let p = 0; p < G * G; p += 1) if (mask[p]) pts.push(p);
  for (const p of pts) {
    const pr = Math.floor(p / G);
    const pc = p % G;
    for (let dr = -n; dr <= n; dr += 1) {
      for (let dc = -n; dc <= n; dc += 1) {
        const r = pr + dr;
        const c = pc + dc;
        if (r < 0 || c < 0 || r >= G || c >= G) continue;
        const d = Math.hypot(dr, dc) * CELL;
        if (d <= maxM && d < out[idx(r, c)]!) out[idx(r, c)] = d;
      }
    }
  }
  return out;
}

const waterMask = new Uint8Array(G * G);
for (let p = 0; p < G * G; p += 1) if (TAM_LO_GRID[p] === TAM_LO_CELL_WATER) waterMask[p] = 1;
const waterDist = distToMaskGrid(waterMask, 9);

function isBossFarRim(x: number, z: number): boolean {
  for (let i = 0; i < TAM_LO_BOSS_PITS.length; i += 1) {
    const b = TAM_LO_BOSS_PITS[i]!;
    const rw = TAM_LO_BOSS_RIVERWARD[i]!;
    const d = Math.hypot(x - b.x, z - b.z);
    if (d >= 4.4 && d <= 5.7 && (x - b.x) * rw.x + (z - b.z) * rw.z <= 0) return true;
  }
  return false;
}

function distToPolyline(x: number, z: number, pts: readonly TamLoPoint[]): { dist: number; progress: number } {
  let best = { dist: Infinity, progress: 0 };
  let acc = 0;
  for (let i = 0; i + 1 < pts.length; i += 1) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (len * len)));
    const d = Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t));
    if (d < best.dist) best = { dist: d, progress: acc + t * len };
    acc += len;
  }
  return best;
}

describe('21a Tam Lộ: canopies off the paths, no rocks on the river banks, one continuous river, smooth minion corners', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()!();
  });

  it('(a) every tree / rock mesh overhangs walkable cells by <= 0.3m (real mesh footprint after scale)', () => {
    // Crown meshes: canopyRadius is the real horizontal radius of the scaled crown.
    const maxXZ = (g: THREE.BufferGeometry): number => {
      const pos = g.getAttribute('position');
      let m = 0;
      for (let i = 0; i < pos.count; i += 1) m = Math.max(m, Math.hypot(pos.getX(i), pos.getZ(i)));
      g.dispose();
      return m;
    };
    expect(maxXZ(buildTamLoPineGeometry())).toBeCloseTo(TAM_LO_PINE_CROWN_RADIUS, 4);
    expect(maxXZ(buildTamLoAutumnCrownGeometry())).toBeLessThanOrEqual(TAM_LO_AUTUMN_CROWN_RADIUS + 1e-6);

    const tex = makeStubTextures();
    const arena = createTamLoArena(tex, new THREE.Vector3(0.4, 0.8, 0.3));
    cleanups.push(() => {
      arena.dispose();
      tex.dispose();
    });
    const names = ['tam-lo-pines', 'tam-lo-autumn-trees', 'tam-lo-tree-trunks', 'tam-lo-rocks', 'tam-lo-boss-pit-stones'];
    const m4 = new THREE.Matrix4();
    const v = new THREE.Vector3();
    let worst = { overhang: -Infinity, name: '', x: 0, z: 0, r: 0 };
    let checked = 0;
    const perMesh: Record<string, number> = {};
    for (const name of names) {
      const inst = arena.group.getObjectByName(name) as THREE.InstancedMesh | undefined;
      expect(inst, name).toBeDefined();
      const pos = inst!.geometry.getAttribute('position');
      let meshWorst = -Infinity;
      for (let i = 0; i < inst!.count; i += 1) {
        inst!.getMatrixAt(i, m4);
        const cx = m4.elements[12]!;
        const cz = m4.elements[14]!;
        let r = 0;
        for (let k = 0; k < pos.count; k += 1) {
          v.set(pos.getX(k), pos.getY(k), pos.getZ(k)).applyMatrix4(m4);
          r = Math.max(r, Math.hypot(v.x - cx, v.z - cz));
        }
        const overhang = r - distToWalkable(cx, cz, r + 0.5);
        checked += 1;
        meshWorst = Math.max(meshWorst, overhang);
        if (overhang > worst.overhang) worst = { overhang, name, x: cx, z: cz, r };
      }
      perMesh[name] = Number(meshWorst.toFixed(3));
    }
    console.log(`[21a] max canopy/rock overhang over walkable ${worst.overhang.toFixed(3)}m (${worst.name} at ${worst.x.toFixed(2)},${worst.z.toFixed(2)} r ${worst.r.toFixed(2)}); per mesh ${JSON.stringify(perMesh)}; ${checked} instances`);
    expect(checked).toBeGreaterThan(2000);
    expect(worst.overhang).toBeLessThanOrEqual(TAM_LO_CANOPY_MAX_OVERHANG + 1e-3);

    // River-bank decor (pebbles + reed tufts): small (< 0.4m tall), on the shore band, never on the ford, and the
    // whole arena stays inside the instance budget.
    let decorCount = 0;
    let decorMaxH = 0;
    let decorWorstSd = 0;
    for (const name of ['tam-lo-shore-pebbles', 'tam-lo-shore-reeds']) {
      const inst = arena.group.getObjectByName(name) as THREE.InstancedMesh | undefined;
      expect(inst, name).toBeDefined();
      expect(inst!.count, name).toBeGreaterThan(60);
      const pos = inst!.geometry.getAttribute('position');
      for (let i = 0; i < inst!.count; i += 1) {
        inst!.getMatrixAt(i, m4);
        const cx = m4.elements[12]!;
        const cz = m4.elements[14]!;
        let top = -Infinity;
        let bottom = Infinity;
        for (let k = 0; k < pos.count; k += 1) {
          v.set(pos.getX(k), pos.getY(k), pos.getZ(k)).applyMatrix4(m4);
          top = Math.max(top, v.y);
          bottom = Math.min(bottom, v.y);
        }
        decorMaxH = Math.max(decorMaxH, top - Math.max(bottom, m4.elements[13]!));
        const sd = tamLoRiverSignedDistance(cx, cz);
        decorWorstSd = Math.max(decorWorstSd, Math.abs(sd));
        expect(Math.abs(cx - cz) / Math.SQRT2).toBeGreaterThanOrEqual(8);
        decorCount += 1;
      }
    }
    const total = arena.group.userData.tamLoInstanceCount as number;
    console.log(`[21a] shore decor ${decorCount} pieces, tallest ${decorMaxH.toFixed(3)}m, farthest ${decorWorstSd.toFixed(2)}m from the waterline; arena instances ${total}`);
    expect(decorMaxH).toBeLessThan(0.4);
    expect(decorWorstSd).toBeLessThanOrEqual(1.0);
    expect(total).toBeLessThanOrEqual(8000);
  });

  it('(b) the river is one continuous ribbon of WATER from head to head (shallow ford across the mid lane), >= 5m wide, no islands, no puddles', () => {
    // No puddles: every water cell lies on the ribbon; no islands: every cell well inside the ribbon is water.
    let puddles = 0;
    let islands = 0;
    for (let r = 0; r < G; r += 1) {
      for (let c = 0; c < G; c += 1) {
        const { x, z } = tamLoCellCenter(r, c);
        const k = TAM_LO_GRID[idx(r, c)]!;
        const sd = riverSd(x, z);
        if (k === TAM_LO_CELL_WATER && sd > 0.01) puddles += 1;
        if (k !== TAM_LO_CELL_WATER && sd <= -0.01) islands += 1;
      }
    }
    expect(puddles).toBe(0);
    expect(islands).toBe(0);

    // Components (4-connected): ONE river, head to head, crossing the mid lane as a shallow walkable ford.
    const comp = new Int32Array(G * G).fill(-1);
    const sizes: number[] = [];
    for (let p0 = 0; p0 < G * G; p0 += 1) {
      if (TAM_LO_GRID[p0] !== TAM_LO_CELL_WATER || comp[p0]! >= 0) continue;
      const id = sizes.length;
      const stack = [p0];
      comp[p0] = id;
      let n = 0;
      while (stack.length > 0) {
        const p = stack.pop()!;
        n += 1;
        const pr = Math.floor(p / G);
        const pc = p % G;
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const q = idx(pr + dr, pc + dc);
          if (TAM_LO_GRID[q] === TAM_LO_CELL_WATER && comp[q]! < 0) {
            comp[q] = id;
            stack.push(q);
          }
        }
      }
      sizes.push(n);
    }
    console.log(`[21a] river water components ${sizes.length} (cells ${sizes.join(', ')})`);
    expect(sizes.length).toBe(1);
    const head = TAM_LO_RIVER_SPINE_BLUE[0]!;
    expect(comp[idx(rowOf(head[0]), colOf(head[1]))]).toBe(0);
    expect(comp[idx(rowOf(-head[0]), colOf(-head[1]))]).toBe(0);
    // The ford: water right across the mid lane (centre and both lane edges), walkable.
    let fordCells = 0;
    for (let p = 0; p < G * G; p += 1) {
      if (TAM_LO_GRID[p] !== TAM_LO_CELL_WATER) continue;
      const { x, z } = tamLoCellCenter(Math.floor(p / G), p % G);
      if (midLaneDist(x, z) < TAM_LO_RIVER_FORD_HALF_WIDTH) fordCells += 1;
    }
    console.log(`[21a] mid-lane ford water cells ${fordCells}`);
    // Points on the river centreline across the lane (river runs along x = -z there): -6m..+6m from the lane centre.
    for (const t of [-6, -3, 0, 3, 6]) {
      const x = -t * Math.SQRT1_2;
      const z = t * Math.SQRT1_2;
      expect(classAt(x, z), `ford at lane offset ${t}`).toBe(TAM_LO_CELL_WATER);
    }
    expect(fordCells).toBeGreaterThan(200);

    // Width >= 5m everywhere from head to head, across the ford too (perpendicular to the centreline).
    let minW = Infinity;
    for (const sgn of [1, -1]) {
      const sp = TAM_LO_RIVER_SPINE_BLUE;
      for (let i = 0; i + 1 < sp.length; i += 1) {
        const a = sp[i]!;
        const b = sp[i + 1]!;
        const px = a[0] * sgn;
        const pz = a[1] * sgn;
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const tx = ((b[0] - a[0]) * sgn) / len;
        const tz = ((b[1] - a[1]) * sgn) / len;
        if (Math.hypot(a[0] - sp[0]![0], a[1] - sp[0]![1]) < 2.5) continue; // round head cap
        let w = -0.25;
        for (const dir of [1, -1]) {
          for (let d = 0; d <= 12; d += 0.25) {
            if (classAt(px - tz * d * dir, pz + tx * d * dir) !== TAM_LO_CELL_WATER) break;
            w += 0.25;
          }
        }
        minW = Math.min(minW, w);
      }
    }
    console.log(`[21a] river min water width ${minW.toFixed(2)}m`);
    expect(minW).toBeGreaterThanOrEqual(5.0);
  });

  it('(c) no rock / tree cell within 5m of the river water except the far-half boss rim; boss pits open >= 8m onto the river', () => {
    let violations = 0;
    let nearestNonRim = Infinity;
    let nearestAny = Infinity;
    for (let r = 3; r < G - 3; r += 1) {
      for (let c = 3; c < G - 3; c += 1) {
        const k = TAM_LO_GRID[idx(r, c)]!;
        if (k !== TAM_LO_CELL_ROCK && k !== TAM_LO_CELL_TREE) continue;
        const d = waterDist[idx(r, c)]!;
        nearestAny = Math.min(nearestAny, d);
        const { x, z } = tamLoCellCenter(r, c);
        if (isBossFarRim(x, z)) continue;
        nearestNonRim = Math.min(nearestNonRim, d);
        if (d <= TAM_LO_RIVER_WALL_CLEARANCE) violations += 1;
      }
    }
    console.log(`[21a] nearest rock/tree cell to river water: ${nearestNonRim.toFixed(2)}m (boss far rim ${nearestAny.toFixed(2)}m)`);
    expect(violations).toBe(0);
    expect(nearestNonRim).toBeGreaterThan(TAM_LO_RIVER_WALL_CLEARANCE);

    for (let i = 0; i < TAM_LO_BOSS_PITS.length; i += 1) {
      const b = TAM_LO_BOSS_PITS[i]!;
      const rw = TAM_LO_BOSS_RIVERWARD[i]!;
      // Longest open arc on the rim circle; it must face the river and span a >= 8m chord.
      for (const rad of [4.75, 5.25, 5.6]) {
        const N = 360;
        const open: boolean[] = [];
        for (let a = 0; a < N; a += 1) {
          const ang = (a / N) * Math.PI * 2;
          open.push(!isTamLoWallClass(classAt(b.x + Math.cos(ang) * rad, b.z + Math.sin(ang) * rad)));
        }
        const rwA = Math.round(((Math.atan2(rw.z, rw.x) / (Math.PI * 2)) * N + N) % N);
        expect(open[rwA], `boss ${i} open toward the river`).toBe(true);
        let lo = 0;
        let hi = 0;
        while (lo < N && open[(rwA - lo - 1 + N) % N]) lo += 1;
        while (hi < N && open[(rwA + hi + 1) % N]) hi += 1;
        const arc = Math.min(N, lo + hi + 1);
        const chord = 2 * rad * Math.sin(Math.min(Math.PI, ((arc / N) * Math.PI * 2) / 2));
        expect(chord, `boss ${i} mouth at r ${rad}`).toBeGreaterThanOrEqual(8);
      }
      // And the far half is still a stone rim (the pit reads as a pit).
      let rimCells = 0;
      let farCells = 0;
      for (let a = 0; a < 72; a += 1) {
        const ang = (a / 72) * Math.PI * 2;
        const dx = Math.cos(ang);
        const dz = Math.sin(ang);
        if (dx * rw.x + dz * rw.z > -0.2) continue;
        farCells += 1;
        if (classAt(b.x + dx * 5.05, b.z + dz * 5.05) === TAM_LO_CELL_ROCK) rimCells += 1;
      }
      expect(rimCells / farCells, `boss ${i} far rim`).toBeGreaterThanOrEqual(0.85);
    }
  });

  it('(d) every trail running onto the river bank has a mouth >= 5m wide', () => {
    // The bank is wall-free for 5m; a mouth is where walkable ground leaves the bank between two wall blocks.
    // Sample the ring of walkable cells 5.5-6.5m from the water: each connected run of it is one opening onto the
    // bank, and its span must be >= 5m, unless it is a shallow notch in a wall edge (nothing walkable behind it).
    const ringMask = new Uint8Array(G * G);
    for (let p = 0; p < G * G; p += 1) {
      const d = waterDist[p]!;
      if (d > 5.5 && d <= 6.5 && !isTamLoWallClass(TAM_LO_GRID[p]!)) ringMask[p] = 1;
    }
    const seen = new Uint8Array(G * G);
    const narrow: string[] = [];
    let mouths = 0;
    let minMouth = Infinity;
    for (let p0 = 0; p0 < G * G; p0 += 1) {
      if (!ringMask[p0] || seen[p0]) continue;
      const cells = [p0];
      seen[p0] = 1;
      for (let h = 0; h < cells.length; h += 1) {
        const p = cells[h]!;
        const pr = Math.floor(p / G);
        const pc = p % G;
        for (let dr = -1; dr <= 1; dr += 1) {
          for (let dc = -1; dc <= 1; dc += 1) {
            const q = idx(pr + dr, pc + dc);
            if (ringMask[q] && !seen[q]) {
              seen[q] = 1;
              cells.push(q);
            }
          }
        }
      }
      // Does the opening lead anywhere (walkable cells >= 8m from the water right behind it)?
      let leads = false;
      for (const p of cells) {
        const pr = Math.floor(p / G);
        const pc = p % G;
        for (let dr = -5; dr <= 5 && !leads; dr += 1) {
          for (let dc = -5; dc <= 5 && !leads; dc += 1) {
            const q = idx(pr + dr, pc + dc);
            if (waterDist[q]! >= 8 && !isTamLoWallClass(TAM_LO_GRID[q]!)) leads = true;
          }
        }
        if (leads) break;
      }
      if (!leads) continue;
      let span = 0;
      for (const a of cells) {
        for (const b of cells) {
          span = Math.max(span, Math.hypot(Math.floor(a / G) - Math.floor(b / G), (a % G) - (b % G)) * CELL);
        }
      }
      span += CELL;
      mouths += 1;
      minMouth = Math.min(minMouth, span);
      if (span < 5) {
        const { x, z } = tamLoCellCenter(Math.floor(cells[0]! / G), cells[0]! % G);
        narrow.push(`(${x.toFixed(1)}, ${z.toFixed(1)}) ${span.toFixed(2)}m`);
      }
    }
    console.log(`[21a] river bank openings ${mouths}, narrowest ${minMouth.toFixed(2)}m`);
    expect(narrow).toEqual([]);
    expect(mouths).toBeGreaterThanOrEqual(4);
  });

  it('(e) side-lane minions round the map corner on a ~14m arc inside the lane, both teams mirrored', () => {
    const lanes: Array<'top' | 'bot'> = ['top', 'bot'];
    let maxLaneDist = 0;
    for (const team of [0, 1] as const) {
      for (const lane of lanes) {
        const wps = TAM_LO_LANE_ROUTES[team][lane].waypoints;
        expect(wps.length).toBe(11);
        const corner = lane === 'top' ? { x: -66, z: 66 } : { x: 66, z: -66 };
        const centre = { x: corner.x - Math.sign(corner.x) * TAM_LO_CORNER_ARC_RADIUS, z: corner.z - Math.sign(corner.z) * TAM_LO_CORNER_ARC_RADIUS };
        for (let i = 0; i < wps.length - 1; i += 1) {
          const p = wps[i]!;
          expect(Math.hypot(p.x - centre.x, p.z - centre.z)).toBeCloseTo(TAM_LO_CORNER_ARC_RADIUS, 2);
          const d = distToPolyline(p.x, p.z, TAM_LO_LANE_POLYLINES[lane]).dist;
          maxLaneDist = Math.max(maxLaneDist, d);
          expect(d).toBeLessThanOrEqual(TAM_LO_LANE_HALF_WIDTH);
          if (i > 0) {
            const step = Math.hypot(p.x - wps[i - 1]!.x, p.z - wps[i - 1]!.z);
            expect(step).toBeGreaterThanOrEqual(2);
            expect(step).toBeLessThanOrEqual(3);
          }
        }
        // 180° symmetry: Red's other side lane is Blue's route mirrored.
        const other = TAM_LO_LANE_ROUTES[team === 0 ? 1 : 0][lane === 'top' ? 'bot' : 'top'].waypoints;
        expect(other.map((p) => [-p.x + 0, -p.z + 0])).toEqual(wps.map((p) => [p.x + 0, p.z + 0]));
      }
    }
    console.log(`[21a] corner arc radius ${TAM_LO_CORNER_ARC_RADIUS}m, max distance from lane centre ${maxLaneDist.toFixed(2)}m`);
  });

  it('(f) a minion walking the top / bottom corner stays in the lane and its lane progress only increases', () => {
    const results: string[] = [];
    for (const [team, lane] of [[0, 'top'], [1, 'top'], [0, 'bot'], [1, 'bot']] as const) {
      const world: World = createTamLoWorld({ seed: 21 });
      while (world.phase === 'countdown') step(world);
      world.tamLo!.elapsedTicks = 1;
      // Start 30m before the corner on the incoming leg, heading for the first arc point.
      const route = TAM_LO_LANE_ROUTES[team][lane as TamLoLaneId];
      const first = route.waypoints[0]!;
      const start = { x: first.x - route.forward.x * 16, z: first.z - route.forward.z * 16 };
      world.minions = [
        { id: TAM_LO_MINION_ID_BASE + 1, minionKind: 'melee', characterId: 'minionMelee', teamId: team, lane, x: start.x, z: start.z, facing: 0, hp: TAM_LO_MELEE_HP, maxHp: TAM_LO_MELEE_HP, radius: 0.38, moveSpeed: 4.5, attackRange: 1.5, dmg: TAM_LO_MELEE_DMG, structureDmgMult: 1.85, waypointIndex: 0, targetId: null, attackCooldown: 0, retargetCooldown: 0, returning: false, hitReactTicks: 0, rootTicks: 0, poisonTicks: 0, suyNhuocTicks: 0, suyNhuocHpCut: 0 },
      ];
      const poly = team === 0 ? TAM_LO_LANE_POLYLINES[lane] : [...TAM_LO_LANE_POLYLINES[lane]].reverse();
      let prev = distToPolyline(start.x, start.z, poly).progress;
      let maxD = 0;
      for (let t = 0; t < 900; t += 1) {
        step(world);
        const m = world.minions.find((q) => q.id === TAM_LO_MINION_ID_BASE + 1)!;
        const pr = distToPolyline(m.x, m.z, poly);
        maxD = Math.max(maxD, pr.dist);
        expect(pr.progress, `${team}/${lane} tick ${t}`).toBeGreaterThanOrEqual(prev - 1e-6);
        prev = pr.progress;
      }
      const m = world.minions[0]!;
      // Well past the corner on the outgoing leg.
      const corner = lane === 'top' ? { x: -66, z: 66 } : { x: 66, z: -66 };
      expect(Math.hypot(m.x - corner.x, m.z - corner.z)).toBeGreaterThan(20);
      expect(maxD).toBeLessThanOrEqual(TAM_LO_LANE_HALF_WIDTH);
      results.push(`${team}/${lane} max ${maxD.toFixed(2)}m end (${m.x.toFixed(1)}, ${m.z.toFixed(1)}) phase ${world.phase} n ${world.minions.length}`);
    }
    console.log(`[21a] minion corner walk: ${results.join(', ')}`);
  });

  it('(g) keeps the mid crossroads open, the river bushes and 180-degree symmetry', () => {
    for (let r = 0; r < G; r += 1) {
      for (let c = 0; c < G; c += 1) {
        expect(TAM_LO_GRID[idx(r, c)]).toBe(TAM_LO_GRID[idx(G - 1 - r, G - 1 - c)]);
        const { x, z } = tamLoCellCenter(r, c);
        if (Math.hypot(x, z) <= 10) expect(isTamLoWallClass(TAM_LO_GRID[idx(r, c)]!)).toBe(false);
      }
    }
    // The two reed beds at the river / mid-lane junction are still there.
    expect(classAt(-12, 4)).toBe(TAM_LO_CELL_BUSH);
    expect(classAt(12, -4)).toBe(TAM_LO_CELL_BUSH);
  });
});
