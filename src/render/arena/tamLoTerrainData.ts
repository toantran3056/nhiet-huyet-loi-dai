import * as THREE from 'three';
import {
  TAM_LO_BOSS_PITS,
  TAM_LO_CAMPS,
  TAM_LO_CELL_BASEWALL,
  TAM_LO_CELL_BUSH,
  TAM_LO_CELL_DIRT,
  TAM_LO_CELL_GRASS,
  TAM_LO_CELL_PLAZA,
  TAM_LO_CELL_ROCK,
  TAM_LO_CELL_TREE,
  TAM_LO_CELL_WATER,
  TAM_LO_GRID,
  TAM_LO_GRID_CELL,
  TAM_LO_GRID_SIZE,
  isTamLoWallClass,
  tamLoCellCenter,
} from '../../sim/tamLo/mapGrid';
import {
  TAM_LO_BASE_WALL_HEIGHT,
  TAM_LO_BASE_WALL_THICKNESS,
  TAM_LO_BASE_WALLS,
} from '../../sim/tamLo/baseShape';
import { TAM_LO_ARENA_HALF_SIZE } from '../../sim/tamLo/mapConfig';
import {
  TAM_LO_RIVER_SPINE_BLUE,
} from '../../sim/tamLo/mapGrid.generated';
import { applyVertexAO, mergeNormalized, transformGeometry } from './geometryUtils';

export const TAM_LO_MAX_ARENA_INSTANCES = 8000;
export const TAM_LO_MASK_SCALE = 4;
export const TAM_LO_MASK_TEX_SIZE = TAM_LO_GRID_SIZE * TAM_LO_MASK_SCALE; // 1280x1280 (8 px/m)
export const TAM_LO_MASK_BLUR_RADIUS_PX = 5; // 5 px = 0.625m (~0.6m Gaussian blur radius)

export interface TamLoTerrainMasks {
  /** RGBA 1280x1280 Gaussian-smoothed mask: R=dirt(0), G=grass/forest/rock/bush(1,2,3,4), B=water(5), A=plaza/basewall(6,7). */
  readonly maskTex: THREE.DataTexture;
  /** RGBA 1280x1280 sub-mask: R=forest/rock floor(2,3), G=rock(2), B=bush(4), A=river shore field (128 = shoreline, +40 per metre into the water, 255 deep / 0 dry). */
  readonly subMaskTex: THREE.DataTexture;
  dispose(): void;
}

export interface TamLoTreePlacement {
  readonly x: number;
  readonly z: number;
  readonly canopyRadius: number;
  readonly heightScale: number;
  readonly ry: number;
  readonly isAutumn: boolean;
  readonly tintHex: number;
  readonly isBorder: boolean;
}

export interface TamLoRockPlacement {
  readonly x: number;
  readonly z: number;
  readonly rx: number;
  readonly ry: number;
  readonly rz: number;
  readonly radiusXZ: number;
  readonly height: number;
  readonly tintHex: number;
  readonly isBorder: boolean;
}

export interface TamLoWallSegmentPlacement {
  readonly x: number;
  readonly z: number;
  readonly sizeX: number;
  readonly sizeZ: number;
  readonly capSizeX: number;
  readonly capSizeZ: number;
  readonly height: number;
  readonly ry: number;
  readonly tintHex: number;
  readonly capTintHex: number;
}

export interface TamLoWallPillarPlacement {
  readonly x: number;
  readonly z: number;
  readonly sizeXZ: number;
  readonly height: number;
  readonly ry: number;
  readonly tintHex: number;
}

export interface TamLoCampPlacement {
  readonly x: number;
  readonly z: number;
  readonly phase: number;
  readonly stones: ReadonlyArray<{ readonly x: number; readonly z: number; readonly scale: number; readonly ry: number }>;
}

export interface TamLoBossPitPlacement {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly rimStones: ReadonlyArray<{
    readonly x: number;
    readonly z: number;
    readonly radiusXZ: number;
    readonly height: number;
    readonly ry: number;
    readonly tintHex: number;
  }>;
}

export interface TamLoGridPropsData {
  readonly trees: readonly TamLoTreePlacement[];
  readonly rocks: readonly TamLoRockPlacement[];
  readonly baseWalls: readonly TamLoWallSegmentPlacement[];
  readonly wallPillars: readonly TamLoWallPillarPlacement[];
  readonly camps: readonly TamLoCampPlacement[];
  readonly bossPits: readonly TamLoBossPitPlacement[];
}

export function makeTamLoRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function hash2(a: number, b: number, seed: number): number {
  let n = (a * 374761393 + b * 668265263 + seed * 1442695041) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/**
 * Upsamples `TAM_LO_GRID` 4x to 1280x1280 (8 px/m) and runs a fast separable 2D Gaussian blur
 * (radius 5 px = 0.625m, sigma = 2.4 px) so water shorelines and terrain transitions curve smoothly
 * without 0.5m grid stair-steps.
 * Texel layout: `tx = col` (+z -> U), `ty = row` (+x -> V), `flipY = false`.
 */
export function createTamLoTerrainMasks(): TamLoTerrainMasks {
  const G = TAM_LO_GRID_SIZE; // 320
  const S = TAM_LO_MASK_SCALE; // 4
  const M = TAM_LO_MASK_TEX_SIZE; // 1280
  const R = TAM_LO_MASK_BLUR_RADIUS_PX; // 5 (~0.625m)
  const sigma = 2.4;

  const kernel = new Float32Array(R * 2 + 1);
  let kSum = 0;
  for (let d = -R; d <= R; d += 1) {
    const w = Math.exp(-(d * d) / (2 * sigma * sigma));
    kernel[d + R] = w;
    kSum += w;
  }
  for (let i = 0; i < kernel.length; i += 1) {
    kernel[i] = kernel[i]! / kSum;
  }

  // Blur 5 scalar channels: [0]=dirt, [1]=water, [2]=plaza, [3]=forest/rock(2,3), [4]=rock(2).
  // Grass group = 1 - dirt - water - plaza (exact partition of unity preserved by linear Gaussian).
  // Because 4x upsampled rows `4*r + 0..3` are identical prior to vertical pass, run horizontal pass on 320 rows!
  const hBuf = new Float32Array(G * M * 5);
  const srcRow = new Float32Array(G * 5);

  for (let r = 0; r < G; r += 1) {
    const gRowOff = r * G;
    for (let c = 0; c < G; c += 1) {
      const cls = TAM_LO_GRID[gRowOff + c]!;
      const off = c * 5;
      srcRow[off] = cls === TAM_LO_CELL_DIRT ? 1 : 0;
      srcRow[off + 1] = cls === TAM_LO_CELL_WATER ? 1 : 0;
      srcRow[off + 2] = cls === TAM_LO_CELL_PLAZA || cls === TAM_LO_CELL_BASEWALL ? 1 : 0;
      srcRow[off + 3] = cls === TAM_LO_CELL_ROCK || cls === TAM_LO_CELL_TREE ? 1 : 0;
      srcRow[off + 4] = cls === TAM_LO_CELL_ROCK ? 1 : 0;
    }

    const dstRowOff = r * M * 5;
    for (let x = 0; x < M; x += 1) {
      let a0 = 0;
      let a1 = 0;
      let a2 = 0;
      let a3 = 0;
      let a4 = 0;
      for (let d = -R; d <= R; d += 1) {
        let sx = x + d;
        if (sx < 0) sx = 0;
        else if (sx >= M) sx = M - 1;
        const c = sx >> 2;
        const sOff = c * 5;
        const w = kernel[d + R]!;
        a0 += srcRow[sOff]! * w;
        a1 += srcRow[sOff + 1]! * w;
        a2 += srcRow[sOff + 2]! * w;
        a3 += srcRow[sOff + 3]! * w;
        a4 += srcRow[sOff + 4]! * w;
      }
      const dOff = dstRowOff + x * 5;
      hBuf[dOff] = a0;
      hBuf[dOff + 1] = a1;
      hBuf[dOff + 2] = a2;
      hBuf[dOff + 3] = a3;
      hBuf[dOff + 4] = a4;
    }
  }

  const maskData = new Uint8Array(M * M * 4);
  const subData = new Uint8Array(M * M * 4);

  // Precompute clamped source row indices (into 320-row hBuf) for vertical convolution
  const rowOffsets = new Int32Array(M * (R * 2 + 1));
  for (let y = 0; y < M; y += 1) {
    for (let d = -R; d <= R; d += 1) {
      let sy = y + d;
      if (sy < 0) sy = 0;
      else if (sy >= M) sy = M - 1;
      rowOffsets[y * (R * 2 + 1) + (d + R)] = (sy >> 2) * M * 5;
    }
  }

  // 21a: river shore field. Cells within ~4m of a water / dry boundary get the exact analytic signed distance to
  // the (noisy-banked) river ribbon per texel; it drives the smooth water coverage (B) and a wide shore gradient
  // stored in subMask.a (128 = shoreline, 40 per metre: wet bank / shallow water bands in the shaders).
  const nearShore = new Uint8Array(G * G);
  {
    const isW = (r: number, c: number): number => (TAM_LO_GRID[r * G + c] === TAM_LO_CELL_WATER ? 1 : 0);
    const N = 9;
    const rowW = new Uint8Array(G * G);
    const rowD = new Uint8Array(G * G);
    for (let r = 0; r < G; r += 1) {
      for (let c = 0; c < G; c += 1) {
        let w = 0;
        let d = 0;
        for (let k = Math.max(0, c - N); k <= Math.min(G - 1, c + N); k += 1) {
          if (isW(r, k)) w = 1;
          else d = 1;
          if (w && d) break;
        }
        rowW[r * G + c] = w;
        rowD[r * G + c] = d;
      }
    }
    for (let c = 0; c < G; c += 1) {
      for (let r = 0; r < G; r += 1) {
        let w = 0;
        let d = 0;
        for (let k = Math.max(0, r - N); k <= Math.min(G - 1, r + N); k += 1) {
          if (rowW[k * G + c]) w = 1;
          if (rowD[k * G + c]) d = 1;
          if (w && d) break;
        }
        nearShore[r * G + c] = w && d ? 1 : 0;
      }
    }
  }
  const riverSdFast = makeTamLoRiverSdLookup(5);
  const texToWorld = (i: number): number => -TAM_LO_ARENA_HALF_SIZE + (i + 0.5) / (M / (TAM_LO_ARENA_HALF_SIZE * 2));

  const taps = R * 2 + 1;
  for (let y = 0; y < M; y += 1) {
    const outRowOff = y * M * 4;
    const tapBase = y * taps;
    const bushRowOff = (y >> 2) * G;
    for (let x = 0; x < M; x += 1) {
      let v0 = 0;
      let v1 = 0;
      let v2 = 0;
      let v3 = 0;
      let v4 = 0;
      const xOff = x * 5;
      for (let t = 0; t < taps; t += 1) {
        const w = kernel[t]!;
        const idx = rowOffsets[tapBase + t]! + xOff;
        v0 += hBuf[idx]! * w;
        v1 += hBuf[idx + 1]! * w;
        v2 += hBuf[idx + 2]! * w;
        v3 += hBuf[idx + 3]! * w;
        v4 += hBuf[idx + 4]! * w;
      }

      // 21a: the river shoreline follows the analytic ribbon (smooth curve along the river centreline), not the
      // 0.5m grid stair-steps; only texels near the shore are evaluated (interior / dry texels keep the blur).
      const cellIdx = bushRowOff + (x >> 2);
      let shoreA = TAM_LO_GRID[cellIdx] === TAM_LO_CELL_WATER ? 255 : 0;
      let sd = Infinity;
      if (nearShore[cellIdx]) {
        sd = riverSdFast(texToWorld(y), texToWorld(x));
        shoreA = Math.max(0, Math.min(255, Math.round(128 - sd * 40)));
      }
      if (v1 > 0.0005 && v1 < 0.9995) {
        if (sd === Infinity) sd = riverSdFast(texToWorld(y), texToWorld(x));
        const cov = Math.max(0, Math.min(1, 0.5 - sd / 0.6));
        const scale = v1 < 1 ? (1 - cov) / Math.max(1e-6, 1 - v1) : 0;
        v0 *= scale;
        v2 *= scale;
        v1 = cov;
      }
      const dirt = Math.max(0, Math.min(255, Math.round(v0 * 255)));
      const water = Math.max(0, Math.min(255 - dirt, Math.round(v1 * 255)));
      const plaza = Math.max(0, Math.min(255 - dirt - water, Math.round(v2 * 255)));
      const grass = Math.max(0, 255 - dirt - water - plaza);

      const outOff = outRowOff + x * 4;
      maskData[outOff] = dirt;
      maskData[outOff + 1] = grass;
      maskData[outOff + 2] = water;
      maskData[outOff + 3] = plaza;

      subData[outOff] = Math.max(0, Math.min(255, Math.round(v3 * 255)));
      subData[outOff + 1] = Math.max(0, Math.min(255, Math.round(v4 * 255)));
      subData[outOff + 2] = TAM_LO_GRID[bushRowOff + (x >> 2)] === TAM_LO_CELL_BUSH ? 255 : 0;
      subData[outOff + 3] = shoreA;
    }
  }
  void S;

  const makeTex = (buf: Uint8Array): THREE.DataTexture => {
    const tex = new THREE.DataTexture(buf, M, M, THREE.RGBAFormat);
    tex.colorSpace = THREE.NoColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    tex.flipY = false;
    tex.needsUpdate = true;
    return tex;
  };

  const maskTex = makeTex(maskData);
  const subMaskTex = makeTex(subData);

  return {
    maskTex,
    subMaskTex,
    dispose(): void {
      maskTex.dispose();
      subMaskTex.dispose();
    },
  };
}

/**
 * Exact minimum Euclidean distance (in metres) from world `(wx, wz)` to the border of any walkable cell in `TAM_LO_GRID`.
 */
export function distToWalkableCellEdge(wx: number, wz: number): number {
  const G = TAM_LO_GRID_SIZE;
  const CELL = TAM_LO_GRID_CELL;
  const HALF = TAM_LO_ARENA_HALF_SIZE;
  const r0 = Math.floor((wx + HALF) / CELL);
  const c0 = Math.floor((wz + HALF) / CELL);
  let bestSq = 1e6;

  for (let dr = -4; dr <= 4; dr += 1) {
    const rr = r0 + dr;
    if (rr < 0 || rr >= G) continue;
    for (let dc = -4; dc <= 4; dc += 1) {
      const cc = c0 + dc;
      if (cc < 0 || cc >= G) continue;
      if (isTamLoWallClass(TAM_LO_GRID[rr * G + cc]!)) continue;
      const cx = -HALF + (rr + 0.5) * CELL;
      const cz = -HALF + (cc + 0.5) * CELL;
      const dx = Math.max(0, Math.abs(wx - cx) - CELL * 0.5);
      const dz = Math.max(0, Math.abs(wz - cz) - CELL * 0.5);
      const sq = dx * dx + dz * dz;
      if (sq < bestSq) bestSq = sq;
    }
  }
  return Math.sqrt(bestSq);
}


// ---- Prop meshes (shared with tamLoArena.ts so the canopy footprint used for placement is the real mesh) ----

/** Pine crown: 3 stacked 8-sided cones; widest cone radius = TAM_LO_PINE_CROWN_RADIUS (vertical, never leaning). */
export const TAM_LO_PINE_CROWN_RADIUS = 1.45;
export function buildTamLoPineGeometry(): THREE.BufferGeometry {
  const cone1 = new THREE.ConeGeometry(TAM_LO_PINE_CROWN_RADIUS, 2.3, 8);
  transformGeometry(cone1, { y: 2.65 });
  const cone2 = new THREE.ConeGeometry(1.12, 1.9, 8);
  transformGeometry(cone2, { y: 3.85 });
  const cone3 = new THREE.ConeGeometry(0.74, 1.45, 8);
  transformGeometry(cone3, { y: 4.85 });
  const pineGeo = mergeNormalized([cone1, cone2, cone3]);
  cone1.dispose();
  cone2.dispose();
  cone3.dispose();
  applyVertexAO(pineGeo, (_x, y) => 0.72 + 0.28 * Math.min(1, Math.max(0, (y - 1.5) / 3.8)));
  return pineGeo;
}

const AUTUMN_LOBES: ReadonlyArray<{ x: number; y: number; z: number; r: number }> = [
  { x: 0, y: 3.15, z: 0, r: 0.78 },
  { x: 0.48, y: 2.75, z: 0.28, r: 0.54 },
  { x: -0.46, y: 2.82, z: 0.24, r: 0.52 },
  { x: 0.05, y: 2.78, z: -0.48, r: 0.54 },
];
/** Horizontal radius of the unscaled autumn crown (outermost lobe sphere). */
export const TAM_LO_AUTUMN_CROWN_RADIUS = Math.max(...AUTUMN_LOBES.map((lb) => Math.hypot(lb.x, lb.z) + lb.r));
export function buildTamLoAutumnCrownGeometry(): THREE.BufferGeometry {
  // Clustered round autumn canopy, resting above trunk at y=2.2..4.1m
  const parts: THREE.BufferGeometry[] = [];
  for (const lb of AUTUMN_LOBES) {
    const g = new THREE.IcosahedronGeometry(lb.r, 1);
    transformGeometry(g, { x: lb.x, y: lb.y, z: lb.z, sy: 0.88 });
    parts.push(g);
  }
  const merged = mergeNormalized(parts);
  for (const p of parts) p.dispose();
  applyVertexAO(merged, (_x, y, _z, _nx, ny) => {
    const heightNorm = Math.max(0, Math.min(1, (y - 2.2) / 1.8));
    return 0.66 + 0.24 * heightNorm + 0.10 * Math.max(0, ny);
  });
  return merged;
}

/** Angular faceted granite boulder normalized to y in [0, 1.0] and horizontal radius ~1.0 (max TAM_LO_BOULDER_XZ_FACTOR). */
export function buildTamLoBoulderGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1.0, 1);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    // Deterministic vertex perturbation keyed strictly by original position so shared vertices stay watertight.
    const h1 = Math.sin(x * 5.3 + y * 3.1 + z * 4.7);
    const h2 = Math.cos(x * 2.9 - y * 6.1 + z * 3.7);
    const taper = y > 0 ? 1.0 - y * 0.24 : 1.0;
    const facXZ = (0.86 + 0.24 * h1 + 0.10 * h2) * taper;
    const ny = y < -0.08 ? -0.08 + (y + 0.08) * 0.14 : y * (0.94 + 0.14 * h2);
    pos.setXYZ(i, x * facXZ, (ny + 0.20) / 1.24, z * facXZ);
  }
  geo.computeVertexNormals();
  applyVertexAO(
    geo,
    (_x, y, _z, _nx, ny) => 0.56 + 0.28 * Math.min(1, Math.max(0, y)) + 0.16 * Math.max(0, ny)
  );
  return geo;
}

let boulderVertsCache: Float32Array | null = null;
function boulderVerts(): Float32Array {
  if (!boulderVertsCache) {
    const g = buildTamLoBoulderGeometry();
    boulderVertsCache = Float32Array.from(g.getAttribute('position').array as ArrayLike<number>);
    g.dispose();
  }
  return boulderVertsCache;
}
/** Exact horizontal footprint radius (m) of a placed boulder: mesh vertices through its rotation + scale. */
export function tamLoRockFootprintRadius(rk: Pick<TamLoRockPlacement, 'rx' | 'ry' | 'rz' | 'radiusXZ' | 'height'>): number {
  const v = boulderVerts();
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(0, 0, 0),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rk.rx, rk.ry, rk.rz)),
    new THREE.Vector3(rk.radiusXZ, rk.height, rk.radiusXZ),
  );
  const e = m.elements;
  let best = 0;
  for (let i = 0; i + 2 < v.length; i += 3) {
    const x = v[i]!;
    const y = v[i + 1]!;
    const z = v[i + 2]!;
    const wx = e[0]! * x + e[4]! * y + e[8]! * z;
    const wz = e[2]! * x + e[6]! * y + e[10]! * z;
    const d = Math.hypot(wx, wz);
    if (d > best) best = d;
  }
  return best;
}
/** Canopy overhang allowed over walkable cells (21a). */
export const TAM_LO_CANOPY_MAX_OVERHANG = 0.3;

/**
 * Fast river signed distance for bulk evaluation: segments bucketed in 4m bins (each bin keeps the segments that
 * can be nearer than `reachM` + the widest bank). Exact (same formula as tamLoRiverSignedDistance) within reachM of
 * the shore; farther points return a value >= reachM in magnitude.
 */
export function makeTamLoRiverSdLookup(reachM: number): (x: number, z: number) => number {
  const BIN = 4;
  const NB = Math.ceil((TAM_LO_ARENA_HALF_SIZE * 2) / BIN);
  const segs: number[][] = [];
  for (const sgn of [1, -1]) {
    const sp = TAM_LO_RIVER_SPINE_BLUE;
    for (let i = 0; i + 1 < sp.length; i += 1) {
      const a = sp[i]!;
      const b = sp[i + 1]!;
      segs.push([a[0] * sgn, a[1] * sgn, b[0] * sgn, b[1] * sgn, a[2], b[2], a[3], b[3]]);
    }
  }
  const bins: number[][] = Array.from({ length: NB * NB }, () => []);
  for (let k = 0; k < segs.length; k += 1) {
    const sg = segs[k]!;
    const pad = Math.max(sg[4]!, sg[5]!, sg[6]!, sg[7]!) + reachM + BIN;
    const bx0 = Math.max(0, Math.floor((Math.min(sg[0]!, sg[2]!) - pad + TAM_LO_ARENA_HALF_SIZE) / BIN));
    const bx1 = Math.min(NB - 1, Math.floor((Math.max(sg[0]!, sg[2]!) + pad + TAM_LO_ARENA_HALF_SIZE) / BIN));
    const bz0 = Math.max(0, Math.floor((Math.min(sg[1]!, sg[3]!) - pad + TAM_LO_ARENA_HALF_SIZE) / BIN));
    const bz1 = Math.min(NB - 1, Math.floor((Math.max(sg[1]!, sg[3]!) + pad + TAM_LO_ARENA_HALF_SIZE) / BIN));
    for (let bx = bx0; bx <= bx1; bx += 1) for (let bz = bz0; bz <= bz1; bz += 1) bins[bx * NB + bz]!.push(k);
  }
  return (x: number, z: number): number => {
    const bx = Math.min(NB - 1, Math.max(0, Math.floor((x + TAM_LO_ARENA_HALF_SIZE) / BIN)));
    const bz = Math.min(NB - 1, Math.max(0, Math.floor((z + TAM_LO_ARENA_HALF_SIZE) / BIN)));
    const list = bins[bx * NB + bz]!;
    let best = reachM + 1;
    for (let i = 0; i < list.length; i += 1) {
      const sg = segs[list[i]!]!;
      const ax = sg[0]!;
      const az = sg[1]!;
      const dx = sg[2]! - ax;
      const dz = sg[3]! - az;
      const len2 = dx * dx + dz * dz;
      const t = len2 <= 1e-12 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2));
      const hw = dx * (z - az) - dz * (x - ax) > 0 ? sg[4]! + (sg[5]! - sg[4]!) * t : sg[6]! + (sg[7]! - sg[6]!) * t;
      const d = Math.hypot(x - (ax + t * dx), z - (az + t * dz)) - hw;
      if (d < best) best = d;
    }
    return best;
  };
}

/** Signed distance (m) to the river ribbon (negative = in the water), including the mid-lane ford. */
export function tamLoRiverSignedDistance(x: number, z: number): number {
  let best = Infinity;
  for (const sgn of [1, -1]) {
    const sp = TAM_LO_RIVER_SPINE_BLUE;
    for (let i = 0; i + 1 < sp.length; i += 1) {
      const a = sp[i]!;
      const b = sp[i + 1]!;
      const ax = a[0] * sgn;
      const az = a[1] * sgn;
      const dx = b[0] * sgn - ax;
      const dz = b[1] * sgn - az;
      const len2 = dx * dx + dz * dz;
      const t = len2 <= 1e-12 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2));
      // [x, z, halfWidthLeft, halfWidthRight]: left / right of the head -> centre direction (kept by the 180° mirror)
      const hw = dx * (z - az) - dz * (x - ax) > 0 ? a[2] + (b[2] - a[2]) * t : a[3] + (b[3] - a[3]) * t;
      const d = Math.hypot(x - (ax + t * dx), z - (az + t * dz)) - hw;
      if (d < best) best = d;
    }
  }
  // 21a: the ribbon continues across the mid lane as a shallow ford (one continuous river).
  return best;
}

const PINE_TINTS = [0xe8f6e4, 0xd4ecd0, 0xf2fae6, 0xc8e4c4] as const;
const AUTUMN_TINTS = [0xd64b2c, 0xdf712d, 0xe39434, 0xbd3a26] as const;
// Neutral-cool stone greys matching docs/tam-lo-minimap-art-fixed.png (never muddy brown)
const ROCK_TINTS = [0x8a8a84, 0x93928b, 0x9d9b93, 0xa8a59c] as const;
const BORDER_ROCK_TINTS = [0x868680, 0x8f8e88, 0x97958e, 0x9e9c95] as const;
const WALL_TINTS = [0xf4f4f2, 0xf1f1ef, 0xf7f7f5] as const;
const WALL_CAP_TINTS = [0xe4e4e2, 0xe7e7e5] as const;

interface ScatterCandidate {
  readonly x: number;
  readonly z: number;
  readonly dw: number;
  readonly key: number;
}

function scatterGridClass(
  targetClass: number,
  spacingM: number,
  minWalkDistM: number,
  seed: number,
): ScatterCandidate[] {
  const G = TAM_LO_GRID_SIZE;
  const HALF = TAM_LO_ARENA_HALF_SIZE;
  const cands: ScatterCandidate[] = [];

  for (let r = 0; r < G; r += 1) {
    for (let c = 0; c < G; c += 1) {
      if (TAM_LO_GRID[r * G + c] !== targetClass) continue;
      const center = tamLoCellCenter(r, c);
      const jx = (hash2(r, c, seed) - 0.5) * 0.34;
      const jz = (hash2(r, c, seed + 17) - 0.5) * 0.34;
      let wx = center.x + jx;
      let wz = center.z + jz;
      let dw = distToWalkableCellEdge(wx, wz);
      if (dw < minWalkDistM) {
        wx = center.x;
        wz = center.z;
        dw = distToWalkableCellEdge(wx, wz);
        if (dw < minWalkDistM) continue;
      }
      cands.push({ x: wx, z: wz, dw, key: hash2(r, c, seed + 43) });
    }
  }

  cands.sort((a, b) => a.key - b.key);

  const bins = new Map<number, ScatterCandidate[]>();
  const accepted: ScatterCandidate[] = [];
  const spacingSq = spacingM * spacingM;

  for (let i = 0; i < cands.length; i += 1) {
    const cand = cands[i]!;
    const bx = Math.floor((cand.x + HALF) / spacingM);
    const bz = Math.floor((cand.z + HALF) / spacingM);
    let blocked = false;
    for (let dx = -1; dx <= 1 && !blocked; dx += 1) {
      for (let dz = -1; dz <= 1 && !blocked; dz += 1) {
        const list = bins.get((bx + dx) * 1024 + (bz + dz));
        if (!list) continue;
        for (let k = 0; k < list.length; k += 1) {
          const other = list[k]!;
          const ddx = cand.x - other.x;
          const ddz = cand.z - other.z;
          if (ddx * ddx + ddz * ddz < spacingSq) {
            blocked = true;
            break;
          }
        }
      }
    }
    if (blocked) continue;
    accepted.push(cand);
    const binKey = bx * 1024 + bz;
    let bucket = bins.get(binKey);
    if (!bucket) {
      bucket = [];
      bins.set(binKey, bucket);
    }
    bucket.push(cand);
  }

  return accepted;
}

/**
 * Generates deterministic seeded props from `TAM_LO_GRID`, `TAM_LO_CAMPS`, and `TAM_LO_BOSS_PITS`.
 */
export function buildTamLoGridProps(): TamLoGridPropsData {
  const rng = makeTamLoRng(20261216);
  const G = TAM_LO_GRID_SIZE;
  const CELL = TAM_LO_GRID_CELL;
  const half = TAM_LO_ARENA_HALF_SIZE;

  // 21a: every canopy / boulder may overhang walkable ground by at most TAM_LO_CANOPY_MAX_OVERHANG (0.3m), measured
  // with the real mesh footprint (canopyRadius IS the crown's horizontal radius; rocks use their transformed
  // vertices). Trees near a path are smaller or sit deeper in the wall block, so a trail between two tree rows
  // stays visibly open. Small trees are also shorter so they read as a hedge row rather than a spike.
  const allowedRadius = (x: number, z: number): number => distToWalkableCellEdge(x, z) + TAM_LO_CANOPY_MAX_OVERHANG;
  const treeHeight = (radius: number, base: number): number => base * Math.max(0.55, Math.min(1, radius / 1.3));

  // 1. Interior trees (class 3): dense forest, trunks >= 1.9m apart with canopy radius up to 1.3–1.8m (capped by
  //    the overhang rule), so neighbouring canopies always touch; ~25% autumn red/orange broadleaf.
  const treeCands = scatterGridClass(TAM_LO_CELL_TREE, 1.9, 0.25, 101);
  const trees: TamLoTreePlacement[] = [];
  for (const pt of treeCands) {
    const isAutumn = rng() < 0.25;
    const wantRadius = 1.3 + rng() * 0.5;
    const heightScale = 0.88 + rng() * 0.48;
    const ry = rng() * Math.PI * 2;
    const palette = isAutumn ? AUTUMN_TINTS : PINE_TINTS;
    const tintHex = palette[Math.floor(rng() * palette.length)]!;
    const canopyRadius = Math.min(wantRadius, allowedRadius(pt.x, pt.z));
    if (canopyRadius < 1.0) continue; // thin rows are covered by the coverage pass below
    trees.push({
      x: pt.x,
      z: pt.z,
      canopyRadius,
      heightScale: treeHeight(canopyRadius, heightScale),
      ry,
      isAutumn,
      tintHex,
      isBorder: false,
    });
  }

  // 2. Interior rocks (class 2): grey stone clusters (1–2 staggered boulders per cluster, height 0.6–1.8m)
  const rocks: TamLoRockPlacement[] = [];
  /** Shrinks radiusXZ until the real footprint respects the overhang rule; null if too small to place. */
  const fitRock = (rk: TamLoRockPlacement): TamLoRockPlacement | null => {
    const allowed = allowedRadius(rk.x, rk.z);
    let cur = rk;
    for (let it = 0; it < 4; it += 1) {
      const foot = tamLoRockFootprintRadius(cur);
      if (foot <= allowed + 1e-6) return cur;
      cur = { ...cur, radiusXZ: cur.radiusXZ * (allowed / foot) * 0.995 };
    }
    return tamLoRockFootprintRadius(cur) <= allowed + 1e-6 && cur.radiusXZ >= 0.3 ? cur : null;
  };
  const rockClusterSeeds = scatterGridClass(TAM_LO_CELL_ROCK, 2.6, 0.25, 202);
  for (const pt of rockClusterSeeds) {
    const tierCount = 1 + Math.floor(rng() * 2); // 1..2 staggered boulders
    for (let k = 0; k < tierCount; k += 1) {
      let rxPos = pt.x;
      let rzPos = pt.z;
      if (k > 0) {
        const ang = (k / (tierCount - 1)) * Math.PI * 2 + rng() * 0.9;
        const off = 0.45 + rng() * 0.55;
        const candX = pt.x + Math.cos(ang) * off;
        const candZ = pt.z + Math.sin(ang) * off;
        const rr = Math.floor((candX + half) / CELL);
        const cc = Math.floor((candZ + half) / CELL);
        if (rr < 0 || cc < 0 || rr >= G || cc >= G) continue;
        if (TAM_LO_GRID[rr * G + cc] !== TAM_LO_CELL_ROCK) continue;
        if (distToWalkableCellEdge(candX, candZ) < 0.25) continue;
        rxPos = candX;
        rzPos = candZ;
      }
      const isMain = k === 0;
      const height = isMain ? 1.05 + rng() * 0.75 : 0.60 + rng() * 0.70; // strictly 0.6..1.8m
      const rawR = isMain ? 0.78 + rng() * 0.62 : 0.50 + rng() * 0.48; // at most 1.4m
      const placed = fitRock({
        x: rxPos,
        z: rzPos,
        rx: (rng() - 0.5) * 0.16,
        ry: rng() * Math.PI * 2,
        rz: (rng() - 0.5) * 0.16,
        radiusXZ: rawR,
        height,
        tintHex: ROCK_TINTS[Math.floor(rng() * ROCK_TINTS.length)]!,
        isBorder: false,
      });
      if (placed) rocks.push(placed);
    }
  }

  // 2b. Coverage (20a): every drawn tree row / rock line must read as a continuous, impassable wall. Each wall
  //     cell not yet under a canopy or a boulder gets one: the prop goes on the nearby same-class wall cell that
  //     covers the most still-bare wall cells (largest crown the overhang rule allows), so a one-tree-thick row
  //     gets a chain of touching crowns with no visual gap and as few instances as possible.
  const covered = new Uint8Array(G * G);
  const markCovered = (x: number, z: number, r: number): void => {
    const n = Math.ceil(r / CELL) + 1;
    const r0 = Math.floor((x + half) / CELL);
    const c0 = Math.floor((z + half) / CELL);
    for (let dr = -n; dr <= n; dr += 1) {
      for (let dc = -n; dc <= n; dc += 1) {
        const rr = r0 + dr;
        const cc = c0 + dc;
        if (rr < 0 || cc < 0 || rr >= G || cc >= G) continue;
        const ctr = tamLoCellCenter(rr, cc);
        if (Math.hypot(ctr.x - x, ctr.z - z) <= r) covered[rr * G + cc] = 1;
      }
    }
  };
  const countBare = (x: number, z: number, r: number): number => {
    const n = Math.ceil(r / CELL) + 1;
    const r0 = Math.floor((x + half) / CELL);
    const c0 = Math.floor((z + half) / CELL);
    let k = 0;
    for (let dr = -n; dr <= n; dr += 1) {
      for (let dc = -n; dc <= n; dc += 1) {
        const rr = r0 + dr;
        const cc = c0 + dc;
        if (rr < 0 || cc < 0 || rr >= G || cc >= G) continue;
        if (covered[rr * G + cc] || !isTamLoWallClass(TAM_LO_GRID[rr * G + cc]!)) continue;
        const ctr = tamLoCellCenter(rr, cc);
        if (Math.hypot(ctr.x - x, ctr.z - z) <= r) k += 1;
      }
    }
    return k;
  };
  for (const t of trees) markCovered(t.x, t.z, t.canopyRadius * 0.96);
  for (const rk of rocks) markCovered(rk.x, rk.z, rk.radiusXZ * 0.95);
  const dwCache = new Float32Array(G * G).fill(-1);
  const dwOfCell = (r: number, c: number): number => {
    const p = r * G + c;
    if (dwCache[p]! < 0) {
      const ctr = tamLoCellCenter(r, c);
      dwCache[p] = distToWalkableCellEdge(ctr.x, ctr.z);
    }
    return dwCache[p]!;
  };
  const coverCells: Array<{ r: number; c: number; dw: number; key: number }> = [];
  for (let r = 0; r < G; r += 1) {
    for (let c = 0; c < G; c += 1) {
      const cls = TAM_LO_GRID[r * G + c];
      if (cls !== TAM_LO_CELL_TREE && cls !== TAM_LO_CELL_ROCK) continue;
      coverCells.push({ r, c, dw: Math.min(2, dwOfCell(r, c)), key: hash2(r, c, 977) });
    }
  }
  coverCells.sort((a, b) => b.dw - a.dw || a.key - b.key);
  const COVER_SEARCH = 3; // cells (1.5m)
  for (const cell of coverCells) {
    if (covered[cell.r * G + cell.c]) continue;
    const cls = TAM_LO_GRID[cell.r * G + cell.c]!;
    const isTree = cls === TAM_LO_CELL_TREE;
    const target = tamLoCellCenter(cell.r, cell.c);
    let best: { x: number; z: number; allowed: number; score: number; key: number } | null = null;
    for (let dr = -COVER_SEARCH; dr <= COVER_SEARCH; dr += 1) {
      for (let dc = -COVER_SEARCH; dc <= COVER_SEARCH; dc += 1) {
        const rr = cell.r + dr;
        const cc = cell.c + dc;
        if (rr < 0 || cc < 0 || rr >= G || cc >= G) continue;
        if (TAM_LO_GRID[rr * G + cc] !== cls) continue;
        const dw = dwOfCell(rr, cc);
        if (dw < 0.25 - 1e-6) continue;
        const allowed = Math.min(isTree ? 1.7 : 1.3, dw + TAM_LO_CANOPY_MAX_OVERHANG);
        const ctr = tamLoCellCenter(rr, cc);
        const reach = (isTree ? allowed * 0.96 : (allowed / 1.25) * 0.95);
        if (Math.hypot(ctr.x - target.x, ctr.z - target.z) > reach) continue;
        const score = countBare(ctr.x, ctr.z, reach);
        const key = hash2(rr, cc, 991);
        if (!best || score > best.score || (score === best.score && (allowed > best.allowed || (allowed === best.allowed && key < best.key)))) {
          best = { x: ctr.x, z: ctr.z, allowed, score, key };
        }
      }
    }
    if (!best) continue;
    if (isTree) {
      const isAutumn = rng() < 0.25;
      const palette = isAutumn ? AUTUMN_TINTS : PINE_TINTS;
      // never smaller than needed to reach the bare cell it was placed for
      const need = Math.hypot(best.x - target.x, best.z - target.z) / 0.96 + 1e-3;
      const canopyRadius = Math.min(best.allowed, Math.max(need, 1.3 + rng() * 0.4));
      trees.push({
        x: best.x,
        z: best.z,
        canopyRadius,
        heightScale: treeHeight(canopyRadius, 0.88 + rng() * 0.48),
        ry: rng() * Math.PI * 2,
        isAutumn,
        tintHex: palette[Math.floor(rng() * palette.length)]!,
        isBorder: false,
      });
      markCovered(best.x, best.z, canopyRadius * 0.96);
      covered[cell.r * G + cell.c] = 1;
    } else {
      const placed = fitRock({
        x: best.x,
        z: best.z,
        rx: (rng() - 0.5) * 0.16,
        ry: rng() * Math.PI * 2,
        rz: (rng() - 0.5) * 0.16,
        radiusXZ: 1.1 + rng() * 0.3,
        height: 0.9 + rng() * 0.7,
        tintHex: ROCK_TINTS[Math.floor(rng() * ROCK_TINTS.length)]!,
        isBorder: false,
      });
      if (placed) {
        rocks.push(placed);
        markCovered(best.x, best.z, placed.radiusXZ * 0.95);
      }
      covered[cell.r * G + cell.c] = 1;
    }
  }

  // 3. Outer map border grey mountain crags & dense forest ring (outside [-80, 80] grid)
  for (let side = 0; side < 4; side += 1) {
    const stepM = 3.4;
    for (let u = -half - 7; u <= half + 7; u += stepM) {
      for (let ring = 0; ring < 2; ring += 1) {
        const out = 1.6 + ring * 4.2 + rng() * 2.1;
        const j = (rng() - 0.5) * 1.9;
        const x =
          side === 0 ? u + j : side === 1 ? u + j : side === 2 ? -half - out : half + out;
        const z =
          side === 0 ? -half - out : side === 1 ? half + out : u + j;
        if (Math.abs(x) < half + 0.8 && Math.abs(z) < half + 0.8) continue;

        // Main crag + 1 staggered secondary crag in same neutral stone grey palette
        rocks.push({
          x,
          z,
          rx: (rng() - 0.5) * 0.18,
          ry: rng() * Math.PI * 2,
          rz: (rng() - 0.5) * 0.18,
          radiusXZ: 1.7 + rng() * 1.3,
          height: 2.2 + ring * 1.2 + rng() * 1.6,
          tintHex: BORDER_ROCK_TINTS[Math.floor(rng() * BORDER_ROCK_TINTS.length)]!,
          isBorder: true,
        });

        if (ring === 1 || rng() < 0.72) {
          const tx = x + (rng() - 0.5) * 2.5;
          const tz = z + (rng() - 0.5) * 2.5;
          if (Math.abs(tx) >= half + 0.9 || Math.abs(tz) >= half + 0.9) {
            const isAutumn = rng() < 0.22;
            const palette = isAutumn ? AUTUMN_TINTS : PINE_TINTS;
            trees.push({
              x: tx,
              z: tz,
              canopyRadius: 1.40 + rng() * 0.75,
              heightScale: 1.15 + rng() * 0.65,
              ry: rng() * Math.PI * 2,
              isAutumn,
              tintHex: palette[Math.floor(rng() * palette.length)]!,
              isBorder: true,
            });
          }
        }
      }
    }
  }

  // 4. Base walls & bastion pillars: built directly from traced polylines in TAM_LO_BASE_WALLS (baseShape.ts)
  const baseWalls: TamLoWallSegmentPlacement[] = [];
  const wallPillars: TamLoWallPillarPlacement[] = [];
  const WALL_PILLAR_HEIGHT = 1.54;

  for (const line of TAM_LO_BASE_WALLS) {
    if (line.length < 2) continue;

    // Segment wall bodies + ~10% wider coping caps + ~5m intermediate bastion pillars on long spans
    for (let i = 0; i < line.length - 1; i += 1) {
      const a = line[i]!;
      const b = line[i + 1]!;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len <= 1e-4) continue;
      const ry = Math.atan2(-dz, dx);
      const tintHex = WALL_TINTS[Math.floor(rng() * WALL_TINTS.length)]!;
      const capTintHex = WALL_CAP_TINTS[Math.floor(rng() * WALL_CAP_TINTS.length)]!;
      baseWalls.push({
        x: (a.x + b.x) * 0.5,
        z: (a.z + b.z) * 0.5,
        sizeX: len,
        sizeZ: TAM_LO_BASE_WALL_THICKNESS,
        capSizeX: len + 0.04,
        capSizeZ: TAM_LO_BASE_WALL_THICKNESS * 1.12,
        height: TAM_LO_BASE_WALL_HEIGHT,
        ry,
        tintHex,
        capTintHex,
      });

      const midCount = Math.floor(len / 5.0) - 1;
      for (let m = 1; m <= midCount; m += 1) {
        const frac = m / (midCount + 1);
        wallPillars.push({
          x: a.x + dx * frac,
          z: a.z + dz * frac,
          sizeXZ: 1.98,
          height: WALL_PILLAR_HEIGHT,
          ry,
          tintHex: WALL_TINTS[Math.floor(rng() * WALL_TINTS.length)]!,
        });
      }
    }

    // Bastion pillars at every polyline vertex to bridge segment corners cleanly
    for (let i = 0; i < line.length; i += 1) {
      const curr = line[i]!;
      const prev = i > 0 ? line[i - 1]! : null;
      const next = i < line.length - 1 ? line[i + 1]! : null;
      let tx = 0;
      let tz = 0;
      if (prev) {
        const l = Math.hypot(curr.x - prev.x, curr.z - prev.z) || 1;
        tx += (curr.x - prev.x) / l;
        tz += (curr.z - prev.z) / l;
      }
      if (next) {
        const l = Math.hypot(next.x - curr.x, next.z - curr.z) || 1;
        tx += (next.x - curr.x) / l;
        tz += (next.z - curr.z) / l;
      }
      const tl = Math.hypot(tx, tz) || 1;
      const ry = Math.atan2(-(tz / tl), tx / tl);
      wallPillars.push({
        x: curr.x,
        z: curr.z,
        sizeXZ: 2.04,
        height: WALL_PILLAR_HEIGHT,
        ry,
        tintHex: WALL_TINTS[Math.floor(rng() * WALL_TINTS.length)]!,
      });
    }
  }

  // 5. Jungle camp campfires (TAM_LO_CAMPS)
  const camps: TamLoCampPlacement[] = TAM_LO_CAMPS.map((cp, idx) => {
    const stones: Array<{ x: number; z: number; scale: number; ry: number }> = [];
    const ringCount = 8;
    const baseRot = rng() * Math.PI;
    for (let k = 0; k < ringCount; k += 1) {
      const ang = baseRot + (k / ringCount) * Math.PI * 2 + (rng() - 0.5) * 0.18;
      const rad = 0.60 + (rng() - 0.5) * 0.08;
      stones.push({
        x: cp.x + Math.cos(ang) * rad,
        z: cp.z + Math.sin(ang) * rad,
        scale: 0.16 + rng() * 0.07,
        ry: rng() * Math.PI * 2,
      });
    }
    return {
      x: cp.x,
      z: cp.z,
      phase: idx * 1.37,
      stones,
    };
  });

  // 6. Boss pits (TAM_LO_BOSS_PITS): circular stone ring radius ~5m (boulders only on non-walkable wall cells)
  const bossPits: TamLoBossPitPlacement[] = TAM_LO_BOSS_PITS.map((bp) => {
    const rimStones: Array<{
      x: number;
      z: number;
      radiusXZ: number;
      height: number;
      ry: number;
      tintHex: number;
    }> = [];
    const segs = 20;
    const radius = 5.0;
    for (let k = 0; k < segs; k += 1) {
      const ang = (k / segs) * Math.PI * 2;
      const sx = bp.x + Math.cos(ang) * radius;
      const sz = bp.z + Math.sin(ang) * radius;
      const rr = Math.floor((sx + half) / CELL);
      const cc = Math.floor((sz + half) / CELL);
      const cellClass = rr >= 0 && cc >= 0 && rr < G && cc < G ? TAM_LO_GRID[rr * G + cc]! : TAM_LO_CELL_ROCK;
      if (!isTamLoWallClass(cellClass)) continue;
      const stX = sx + (rng() - 0.5) * 0.25;
      const stZ = sz + (rng() - 0.5) * 0.25;
      const ryS = rng() * Math.PI * 2;
      const heightS = 0.85 + rng() * 0.75;
      let radiusXZ = 0.72 + rng() * 0.36;
      const tintHex = ROCK_TINTS[Math.floor(rng() * ROCK_TINTS.length)]!;
      // 21a: rim stones stay on the stone rim (overhang <= 0.3m over the pit floor / bank).
      const allowed = distToWalkableCellEdge(stX, stZ) + TAM_LO_CANOPY_MAX_OVERHANG;
      for (let it = 0; it < 4; it += 1) {
        const foot = tamLoRockFootprintRadius({ rx: 0, ry: ryS, rz: 0, radiusXZ, height: heightS });
        if (foot <= allowed + 1e-6) break;
        radiusXZ *= (allowed / foot) * 0.995;
      }
      rimStones.push({ x: stX, z: stZ, radiusXZ, height: heightS, ry: ryS, tintHex });
    }
    return { x: bp.x, z: bp.z, radius, rimStones };
  });

  return {
    trees,
    rocks,
    baseWalls,
    wallPillars,
    camps,
    bossPits,
  };
}

export interface TamLoShoreDecor {
  x: number;
  z: number;
  ry: number;
  /** Uniform scale; the decor mesh is ~1 unit, scaled so every piece stays under 0.4m tall. */
  scale: number;
  tintHex: number;
}

/** Tallest allowed river-bank decor piece (m): pebbles and reed tufts are pure decoration (no collision, no walls). */
export const TAM_LO_SHORE_DECOR_MAX_HEIGHT = 0.4;

/**
 * 21a: small decorative pebbles and reed / grass tufts scattered along both river banks (seeded, deterministic).
 * They sit on the wet band (~-0.3m .. +0.9m from the waterline), skip the mid-lane ford, walls, bushes and the base
 * plaza. Decor only: they never enter the sim grid.
 */
export function buildTamLoShoreDecor(): { pebbles: TamLoShoreDecor[]; reeds: TamLoShoreDecor[] } {
  const rng = makeTamLoRng(21122026);
  const pebbles: TamLoShoreDecor[] = [];
  const reeds: TamLoShoreDecor[] = [];
  const pebbleTints = [0x9a958a, 0x8a8478, 0xa9a394, 0x7d786d, 0xb3ab99];
  const reedTints = [0x7f9a52, 0x6f8b48, 0x93a560, 0x889a4c];
  for (const sgn of [1, -1]) {
    const sp = TAM_LO_RIVER_SPINE_BLUE;
    let carry = 0;
    for (let i = 0; i + 1 < sp.length; i += 1) {
      const a = sp[i]!;
      const b = sp[i + 1]!;
      const ax = a[0] * sgn;
      const az = a[1] * sgn;
      const dx = (b[0] - a[0]) * sgn;
      const dz = (b[1] - a[1]) * sgn;
      const len = Math.hypot(dx, dz);
      if (len < 1e-6) continue;
      const nx = -dz / len;
      const nz = dx / len;
      // left normal (+) uses hw index 2, right (-) uses index 3 (matches tamLoRiverSignedDistance's side test)
      let t = carry;
      while (t < len) {
        const f = t / len;
        const px = ax + dx * f;
        const pz = az + dz * f;
        const side = rng() < 0.5 ? 1 : -1;
        const hw = side > 0 ? a[2] + (b[2] - a[2]) * f : a[3] + (b[3] - a[3]) * f;
        const isReed = rng() < 0.55;
        const off = isReed ? -0.3 + rng() * 0.75 : -0.2 + rng() * 1.1;
        const x = px + nx * side * (hw + off);
        const z = pz + nz * side * (hw + off);
        t += 0.45 + rng() * 0.9;
        const ry = rng() * Math.PI * 2;
        const sz = rng();
        const tint = rng();
        if (Math.abs(x - z) / Math.SQRT2 < 8) continue; // keep the ford clean
        const sd = tamLoRiverSignedDistance(x, z);
        if (sd < -0.45 || sd > 1.0) continue;
        const r = Math.floor((x + TAM_LO_ARENA_HALF_SIZE) / TAM_LO_GRID_CELL);
        const c = Math.floor((z + TAM_LO_ARENA_HALF_SIZE) / TAM_LO_GRID_CELL);
        if (r < 0 || c < 0 || r >= TAM_LO_GRID_SIZE || c >= TAM_LO_GRID_SIZE) continue;
        const k = TAM_LO_GRID[r * TAM_LO_GRID_SIZE + c]!;
        if (isTamLoWallClass(k) || k === TAM_LO_CELL_BUSH || k === TAM_LO_CELL_PLAZA) continue;
        if (isReed) {
          reeds.push({ x, z, ry, scale: 0.2 + sz * 0.1, tintHex: reedTints[Math.floor(tint * reedTints.length)]! });
          // a smaller companion tuft so the reeds read as clumps
          if (sz > 0.45) {
            reeds.push({ x: x + Math.cos(ry) * 0.22, z: z + Math.sin(ry) * 0.22, ry: ry + 1.3, scale: 0.16 + sz * 0.05, tintHex: reedTints[Math.floor((1 - tint) * reedTints.length * 0.999)]! });
          }
        } else {
          pebbles.push({ x, z, ry, scale: 0.09 + sz * 0.13, tintHex: pebbleTints[Math.floor(tint * pebbleTints.length)]! });
        }
      }
      carry = t - len;
    }
  }
  return { pebbles, reeds };
}
