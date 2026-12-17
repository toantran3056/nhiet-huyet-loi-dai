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

export const TAM_LO_MAX_ARENA_INSTANCES = 8000;
export const TAM_LO_MASK_SCALE = 4;
export const TAM_LO_MASK_TEX_SIZE = TAM_LO_GRID_SIZE * TAM_LO_MASK_SCALE; // 1280x1280 (8 px/m)
export const TAM_LO_MASK_BLUR_RADIUS_PX = 5; // 5 px = 0.625m (~0.6m Gaussian blur radius)

export interface TamLoTerrainMasks {
  /** RGBA 1280x1280 Gaussian-smoothed mask: R=dirt(0), G=grass/forest/rock/bush(1,2,3,4), B=water(5), A=plaza/basewall(6,7). */
  readonly maskTex: THREE.DataTexture;
  /** RGBA 1280x1280 Gaussian-smoothed sub-mask: R=forest/rock floor(2,3), G=rock(2), B=bush(4), A=255. */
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
      subData[outOff + 3] = 255;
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

  // 1. Interior trees (class 3): dense forest, trunks >= 1.9m apart with canopy radius 1.3–1.8m, so
  //    neighbouring canopies always touch; ~25% autumn red/orange broadleaf.
  const treeCands = scatterGridClass(TAM_LO_CELL_TREE, 1.9, 0.25, 101);
  const trees: TamLoTreePlacement[] = [];
  for (const pt of treeCands) {
    const isAutumn = rng() < 0.25;
    const canopyRadius = 1.3 + rng() * 0.5;
    const heightScale = 0.88 + rng() * 0.48;
    const ry = rng() * Math.PI * 2;
    const palette = isAutumn ? AUTUMN_TINTS : PINE_TINTS;
    const tintHex = palette[Math.floor(rng() * palette.length)]!;
    trees.push({
      x: pt.x,
      z: pt.z,
      canopyRadius,
      heightScale,
      ry,
      isAutumn,
      tintHex,
      isBorder: false,
    });
  }

  // 2. Interior rocks (class 2): grey stone clusters (2–4 staggered boulders per cluster, height 0.6–1.8m, radius 0.5–1.4m)
  const rockClusterSeeds = scatterGridClass(TAM_LO_CELL_ROCK, 2.6, 0.25, 202);
  const rocks: TamLoRockPlacement[] = [];
  for (const pt of rockClusterSeeds) {
    const tierCount = 1 + Math.floor(rng() * 2); // 1..2 staggered boulders
    for (let k = 0; k < tierCount; k += 1) {
      let rxPos = pt.x;
      let rzPos = pt.z;
      let dw = pt.dw;
      if (k > 0) {
        const ang = (k / (tierCount - 1)) * Math.PI * 2 + rng() * 0.9;
        const off = 0.45 + rng() * 0.55;
        const candX = pt.x + Math.cos(ang) * off;
        const candZ = pt.z + Math.sin(ang) * off;
        const rr = Math.floor((candX + half) / CELL);
        const cc = Math.floor((candZ + half) / CELL);
        if (rr < 0 || cc < 0 || rr >= G || cc >= G) continue;
        if (TAM_LO_GRID[rr * G + cc] !== TAM_LO_CELL_ROCK) continue;
        const candDw = distToWalkableCellEdge(candX, candZ);
        if (candDw < 0.25) continue;
        rxPos = candX;
        rzPos = candZ;
        dw = candDw;
      }
      const isMain = k === 0;
      const height = isMain ? 1.05 + rng() * 0.75 : 0.60 + rng() * 0.70; // strictly 0.6..1.8m
      const maxSafeR = Math.max(0.7, Math.min(1.40, dw * 1.15));
      const rawR = isMain ? 0.78 + rng() * 0.62 : 0.50 + rng() * 0.48; // strictly 0.5..1.4m
      const radiusXZ = Math.min(maxSafeR, rawR);
      rocks.push({
        x: rxPos,
        z: rzPos,
        rx: (rng() - 0.5) * 0.16,
        ry: rng() * Math.PI * 2,
        rz: (rng() - 0.5) * 0.16,
        radiusXZ,
        height,
        tintHex: ROCK_TINTS[Math.floor(rng() * ROCK_TINTS.length)]!,
        isBorder: false,
      });
    }
  }

  // 2b. Coverage (20a): every drawn tree row / rock line must read as a continuous, impassable wall. Any wall
  //     cell not yet under a canopy (tree trunk within 1.25m, canopy radius >= 1.3m) or a boulder gets its own
  //     tree / boulder at the cell centre, so a one-tree-thick row has touching canopies with no visual gap.
  const COVER_BIN = 2;
  const coverBins = new Map<number, Array<{ x: number; z: number; r: number }>>();
  const binKeyOf = (x: number, z: number): number =>
    Math.floor((x + half) / COVER_BIN) * 1024 + Math.floor((z + half) / COVER_BIN);
  const addCover = (x: number, z: number, r: number): void => {
    const k = binKeyOf(x, z);
    let list = coverBins.get(k);
    if (!list) {
      list = [];
      coverBins.set(k, list);
    }
    list.push({ x, z, r });
  };
  const isCovered = (x: number, z: number): boolean => {
    const bx = Math.floor((x + half) / COVER_BIN);
    const bz = Math.floor((z + half) / COVER_BIN);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const list = coverBins.get((bx + dx) * 1024 + (bz + dz));
        if (!list) continue;
        for (const o of list) if (Math.hypot(x - o.x, z - o.z) <= o.r) return true;
      }
    }
    return false;
  };
  for (const t of trees) addCover(t.x, t.z, 1.25);
  for (const rk of rocks) addCover(rk.x, rk.z, rk.radiusXZ * 0.95);
  const coverCells: Array<{ r: number; c: number; key: number }> = [];
  for (let r = 0; r < G; r += 1) {
    for (let c = 0; c < G; c += 1) {
      const cls = TAM_LO_GRID[r * G + c];
      if (cls === TAM_LO_CELL_TREE || cls === TAM_LO_CELL_ROCK) coverCells.push({ r, c, key: hash2(r, c, 977) });
    }
  }
  coverCells.sort((a, b) => a.key - b.key);
  for (const cell of coverCells) {
    const ctr = tamLoCellCenter(cell.r, cell.c);
    if (isCovered(ctr.x, ctr.z)) continue;
    const dw = distToWalkableCellEdge(ctr.x, ctr.z);
    if (dw < 0.25 - 1e-6) continue;
    if (TAM_LO_GRID[cell.r * G + cell.c] === TAM_LO_CELL_TREE) {
      const isAutumn = rng() < 0.25;
      const palette = isAutumn ? AUTUMN_TINTS : PINE_TINTS;
      trees.push({
        x: ctr.x,
        z: ctr.z,
        canopyRadius: 1.3 + rng() * 0.4,
        heightScale: 0.88 + rng() * 0.48,
        ry: rng() * Math.PI * 2,
        isAutumn,
        tintHex: palette[Math.floor(rng() * palette.length)]!,
        isBorder: false,
      });
      addCover(ctr.x, ctr.z, 1.25);
    } else {
      const radiusXZ = 1.1 + rng() * 0.3;
      rocks.push({
        x: ctr.x,
        z: ctr.z,
        rx: (rng() - 0.5) * 0.16,
        ry: rng() * Math.PI * 2,
        rz: (rng() - 0.5) * 0.16,
        radiusXZ,
        height: 0.9 + rng() * 0.7,
        tintHex: ROCK_TINTS[Math.floor(rng() * ROCK_TINTS.length)]!,
        isBorder: false,
      });
      addCover(ctr.x, ctr.z, radiusXZ * 0.95);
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
      rimStones.push({
        x: sx + (rng() - 0.5) * 0.25,
        z: sz + (rng() - 0.5) * 0.25,
        radiusXZ: 0.72 + rng() * 0.36,
        height: 0.85 + rng() * 0.75,
        ry: rng() * Math.PI * 2,
        tintHex: ROCK_TINTS[Math.floor(rng() * ROCK_TINTS.length)]!,
      });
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
