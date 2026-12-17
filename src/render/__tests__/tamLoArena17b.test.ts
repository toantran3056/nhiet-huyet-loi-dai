import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createTamLoArena, TAM_LO_BUSH_FADE_OPACITY, type TamLoSceneEnv } from '../arena/tamLoArena';
import {
  TAM_LO_MASK_SCALE,
  TAM_LO_MASK_TEX_SIZE,
  TAM_LO_MAX_ARENA_INSTANCES,
  buildTamLoGridProps,
  createTamLoTerrainMasks,
  distToWalkableCellEdge,
} from '../arena/tamLoTerrainData';
import { loadOptionalTamLoImageTexture } from '../arena/tamLoTextures';
import type { ArenaTextureSet } from '../materials';
import { createTamLoWorld } from '../../sim';
import {
  TAM_LO_BOSS_PITS,
  TAM_LO_CAMPS,
  TAM_LO_CELL_DIRT,
  TAM_LO_CELL_GRASS,
  TAM_LO_CELL_PLAZA,
  TAM_LO_CELL_WATER,
  TAM_LO_GRID,
  TAM_LO_GRID_SIZE,
  tamLoCellCenter,
} from '../../sim/tamLo/mapGrid';

function makeStubTextures(): ArenaTextureSet {
  const tex = () => {
    const t = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1, THREE.RGBAFormat);
    t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t as unknown as THREE.CanvasTexture;
  };
  const bundle = (key: ArenaTextureSet['stone']['key']) => ({
    key,
    map: tex(),
    normalMap: tex(),
    aoMap: tex(),
    emissiveMap: tex(),
  });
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

describe('17b Tam Lo terrain masks, grid props & arena', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()!();
    vi.restoreAllMocks();
  });

  it('builds 1280x1280 Gaussian-smoothed RGBA terrain masks matching TAM_LO_GRID', () => {
    const masks = createTamLoTerrainMasks();
    cleanups.push(() => masks.dispose());

    expect(masks.maskTex.image.width).toBe(TAM_LO_MASK_TEX_SIZE);
    expect(masks.maskTex.image.height).toBe(TAM_LO_MASK_TEX_SIZE);
    expect(masks.maskTex.image.width).toBe(1280);
    expect(masks.maskTex.magFilter).toBe(THREE.LinearFilter);
    expect(masks.maskTex.minFilter).toBe(THREE.LinearFilter);
    expect(masks.maskTex.flipY).toBe(false);

    const data = masks.maskTex.image.data as Uint8Array;
    const sub = masks.subMaskTex.image.data as Uint8Array;
    const S = TAM_LO_MASK_TEX_SIZE;
    let waterEdgeTexels = 0;
    let minSum = 999;
    let maxSum = 0;
    for (let i = 0; i < S * S; i += 1) {
      const off = i * 4;
      const sum = data[off]! + data[off + 1]! + data[off + 2]! + data[off + 3]!;
      if (sum < minSum) minSum = sum;
      if (sum > maxSum) maxSum = sum;
      const wb = data[off + 2]!;
      if (wb > 15 && wb < 240) waterEdgeTexels += 1;
    }
    expect(minSum).toBeGreaterThanOrEqual(253);
    expect(maxSum).toBeLessThanOrEqual(257);
    expect(waterEdgeTexels).toBeGreaterThan(2000);

    // Interior cell centers surrounded by same-class neighbors keep exact 255 class weights
    const G = TAM_LO_GRID_SIZE;
    let interiorChecked = 0;
    let interiorMismatches = 0;
    for (let r = 2; r < G - 2; r += 2) {
      for (let c = 2; c < G - 2; c += 2) {
        const cls = TAM_LO_GRID[r * G + c]!;
        let uniform = true;
        for (let dr = -2; dr <= 2 && uniform; dr += 1) {
          for (let dc = -2; dc <= 2; dc += 1) {
            if (TAM_LO_GRID[(r + dr) * G + (c + dc)] !== cls) {
              uniform = false;
              break;
            }
          }
        }
        if (!uniform) continue;
        interiorChecked += 1;
        const tr = r * TAM_LO_MASK_SCALE + 1;
        const tc = c * TAM_LO_MASK_SCALE + 1;
        const off = (tr * S + tc) * 4;
        if (cls === TAM_LO_CELL_DIRT && data[off] !== 255) interiorMismatches += 1;
        if (cls === TAM_LO_CELL_GRASS && (data[off + 1] !== 255 || sub[off] !== 0)) interiorMismatches += 1;
        if (cls === TAM_LO_CELL_WATER && data[off + 2] !== 255) interiorMismatches += 1;
        if (cls === TAM_LO_CELL_PLAZA && data[off + 3] !== 255) interiorMismatches += 1;
      }
    }
    expect(interiorChecked).toBeGreaterThan(1000);
    expect(interiorMismatches).toBe(0);
  });

  it('scatters deterministic trees, rocks, base walls, camps and boss pits respecting walkable clearance', () => {
    const a = buildTamLoGridProps();
    const b = buildTamLoGridProps();
    expect(a.trees.length).toBe(b.trees.length);
    expect(a.rocks.length).toBe(b.rocks.length);
    expect(a.baseWalls.length).toBe(b.baseWalls.length);
    expect(a.trees[0]).toEqual(b.trees[0]);
    expect(a.rocks[0]).toEqual(b.rocks[0]);

    const interiorTrees = a.trees.filter((t) => !t.isBorder);
    const interiorRocks = a.rocks.filter((r) => !r.isBorder);
    expect(interiorTrees.length).toBeGreaterThan(600);
    expect(interiorRocks.length).toBeGreaterThan(400);

    const autumnRatio = interiorTrees.filter((t) => t.isAutumn).length / interiorTrees.length;
    expect(autumnRatio).toBeGreaterThan(0.18);
    expect(autumnRatio).toBeLessThan(0.32);

    // 21a: a crown may overhang walkable ground by <= 0.3m, so trees on a one-cell (0.5m) tree row are small
    // (radius >= 0.25 + 0.3 = 0.55m); the 1.0m floor of 17b contradicts that rule.
    for (const t of interiorTrees) {
      expect(t.canopyRadius).toBeGreaterThanOrEqual(0.55 - 1e-6);
      expect(t.canopyRadius).toBeLessThanOrEqual(1.8);
      expect(distToWalkableCellEdge(t.x, t.z)).toBeGreaterThanOrEqual(0.25 - 1e-6);
    }
    for (const r of interiorRocks) {
      expect(r.height).toBeGreaterThanOrEqual(0.6);
      expect(r.height).toBeLessThanOrEqual(1.8);
      expect(r.radiusXZ).toBeGreaterThanOrEqual(0.3); // 21a: boulders on thin rock lines shrink to the 0.3m overhang rule
      expect(r.radiusXZ).toBeLessThanOrEqual(1.4);
      expect(distToWalkableCellEdge(r.x, r.z)).toBeGreaterThanOrEqual(0.25 - 1e-6);
    }
    for (const bw of a.baseWalls) {
      expect(bw.height).toBeGreaterThanOrEqual(1.3);
      expect(bw.height).toBeLessThanOrEqual(1.55);
      const wideCap = bw.capSizeX >= bw.sizeX * 1.1 - 1e-6 || bw.capSizeZ >= bw.sizeZ * 1.1 - 1e-6;
      expect(wideCap).toBe(true);
    }
    expect(a.wallPillars.length).toBeGreaterThan(10);
    for (const wp of a.wallPillars) {
      expect(wp.height).toBeGreaterThanOrEqual(1.4);
      expect(wp.sizeXZ).toBeGreaterThanOrEqual(1.0);
    }

    expect(a.camps.length).toBe(TAM_LO_CAMPS.length);
    for (const c of a.camps) {
      expect(c.stones.length).toBe(8);
    }
    expect(a.bossPits.length).toBe(TAM_LO_BOSS_PITS.length);
    for (const bp of a.bossPits) {
      expect(bp.radius).toBeCloseTo(5.0, 2);
      expect(bp.rimStones.length).toBeGreaterThan(4);
    }

    // Sanity check cell center mapping on corners
    expect(tamLoCellCenter(0, 0)).toEqual({ x: -79.75, z: -79.75 });
  });

  it('creates grid-based Tam Lo arena <= 8000 instances with water, fogged materials, bamboo bushes and no old obstacle meshes', () => {
    const tex = makeStubTextures();
    const arena = createTamLoArena(tex, new THREE.Vector3(0.4, 0.8, 0.3));
    cleanups.push(() => {
      arena.dispose();
      tex.dispose();
    });

    const g = arena.group;
    expect(g.getObjectByName('tam-lo-ground')).toBeDefined();
    const water = g.getObjectByName('tam-lo-water') as THREE.Mesh | undefined;
    expect(water).toBeDefined();
    expect(water!.position.y).toBeCloseTo(0.05, 4);
    expect((water!.material as THREE.Material).transparent).toBe(true);
    expect((water!.material as THREE.Material).depthWrite).toBe(false);

    expect(g.getObjectByName('tam-lo-tree-trunks')).toBeDefined();
    expect(g.getObjectByName('tam-lo-pines')).toBeDefined();
    expect(g.getObjectByName('tam-lo-autumn-trees')).toBeDefined();
    expect(g.getObjectByName('tam-lo-rocks')).toBeDefined();
    expect(g.getObjectByName('tam-lo-base-walls')).toBeDefined();
    expect(g.getObjectByName('tam-lo-base-wall-caps')).toBeDefined();
    expect(g.getObjectByName('tam-lo-base-wall-pillars')).toBeDefined();
    expect(g.getObjectByName('tam-lo-camp-stones')).toBeDefined();
    expect(g.getObjectByName('tam-lo-camp-embers')).toBeDefined();
    expect(g.getObjectByName('tam-lo-camp-flames')).toBeDefined();
    expect(g.getObjectByName('tam-lo-boss-pit-rings')).toBeDefined();
    expect(g.getObjectByName('tam-lo-boss-pit-stones')).toBeDefined();
    expect(g.getObjectByName('tam-lo-bushes-solid')).toBeDefined();
    expect(g.getObjectByName('tam-lo-bushes-faded')).toBeDefined();
    expect(g.getObjectByName('tam-lo-bamboo-solid')).toBeDefined();
    expect(g.getObjectByName('tam-lo-bamboo-faded')).toBeDefined();

    // Old circular obstacle meshes must be removed
    expect(g.getObjectByName('tam-lo-obstacle-rocks')).toBeUndefined();
    expect(g.getObjectByName('tam-lo-obstacle-rims')).toBeUndefined();
    expect(g.getObjectByName('tam-lo-obstacle-trunks')).toBeUndefined();
    expect(g.getObjectByName('tam-lo-obstacle-foliage')).toBeUndefined();

    // Count all InstancedMesh instances and verify TamLo fog is attached on every material
    let instanceSum = 0;
    const matSet = new Set<THREE.Material>();
    g.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) {
        instanceSum += obj.count;
      }
      if (obj instanceof THREE.Mesh) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m) matSet.add(m);
        }
      }
    });
    expect(instanceSum).toBeGreaterThan(2000);
    expect(instanceSum).toBeLessThanOrEqual(TAM_LO_MAX_ARENA_INSTANCES);
    for (const m of matSet) {
      expect((m.userData as { _tamLoFogAttached?: boolean })._tamLoFogAttached).toBe(true);
    }

    // Bush + bamboo fade mechanism works cleanly when standing in bush 0
    const world = createTamLoWorld({ seed: 5 });
    const env = g.userData.tamLoEnv as TamLoSceneEnv;
    env.syncVision(world, 0, 0, 0.05);
    const bushFaded = g.getObjectByName('tam-lo-bushes-faded') as THREE.InstancedMesh;
    const bambooFaded = g.getObjectByName('tam-lo-bamboo-faded') as THREE.InstancedMesh;
    expect(bushFaded.count).toBeGreaterThan(0);
    expect(bambooFaded.count).toBeGreaterThan(0);
    expect((bushFaded.material as THREE.MeshStandardMaterial).opacity).toBeCloseTo(TAM_LO_BUSH_FADE_OPACITY, 4);
    expect((bambooFaded.material as THREE.MeshStandardMaterial).opacity).toBeCloseTo(TAM_LO_BUSH_FADE_OPACITY, 4);

    arena.update(2.5);
  });

  it('silently falls back when optional /tamlo/tex/*.webp files are missing or return HTML fallback', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const prevWin = (globalThis as { window?: unknown }).window;
    const prevLoc = (globalThis as { location?: unknown }).location;
    const prevImg = (globalThis as { Image?: unknown }).Image;
    const prevFetch = globalThis.fetch;

    cleanups.push(() => {
      (globalThis as { window?: unknown }).window = prevWin;
      (globalThis as { location?: unknown }).location = prevLoc;
      (globalThis as { Image?: unknown }).Image = prevImg;
      globalThis.fetch = prevFetch;
    });

    (globalThis as { window?: unknown }).window = {};
    (globalThis as { location?: unknown }).location = { href: 'http://localhost:5173/' };
    (globalThis as { Image?: unknown }).Image = class {};

    // Vite SPA HTML fallback on missing file -> must return null without errors
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      headers: { get: () => 'text/html; charset=utf-8' },
      blob: async () => new Blob(['<html></html>'], { type: 'text/html' }),
    })) as unknown as typeof fetch;
    expect(await loadOptionalTamLoImageTexture('/tamlo/tex/grass.webp', { repeat: true })).toBeNull();

    // 404 response -> must return null without errors
    globalThis.fetch = vi.fn(async () => ({
      ok: false,
      status: 404,
      headers: { get: () => 'text/plain' },
    })) as unknown as typeof fetch;
    expect(await loadOptionalTamLoImageTexture('/tamlo/tex/dirt.webp', { repeat: true })).toBeNull();

    expect(errSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  });
});
