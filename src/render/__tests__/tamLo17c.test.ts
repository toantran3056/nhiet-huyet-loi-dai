import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createTamLoArena, type TamLoSceneEnv } from '../arena/tamLoArena';
import {
  TAM_LO_BASE_ELEVATION,
  getTamLoBaseGeometrySpec,
  tamLoGroundHeight,
} from '../arena/tamLoHeight';
import { TAM_LO_BASE_WALLS } from '../../sim/tamLo/baseShape';
import {
  TAM_LO_OCC_LERP_SEC,
  TAM_LO_OCC_RADIUS,
  createTamLoOcclusionUniforms,
  updateTamLoOcclusionUniforms,
} from '../arena/tamLoOcclusion';
import { buildTamLoGridProps } from '../arena/tamLoTerrainData';
import type { ArenaTextureSet } from '../materials';
import { TAM_LO_STRUCTURES } from '../../sim/tamLo/mapConfig';
import { createArenaMarkers } from '../../game/markers';
import { raycastTamLoGround } from '../../game/input';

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

describe('17c Tam Lộ ground height, occlusion shader uniforms, and ground picking', () => {
  it('computes 0.6m base elevation, 0m outside, and Blue/Red origin symmetry', () => {
    expect(tamLoGroundHeight(-66, -66)).toBeCloseTo(TAM_LO_BASE_ELEVATION, 6);
    expect(tamLoGroundHeight(66, 66)).toBeCloseTo(TAM_LO_BASE_ELEVATION, 6);
    expect(tamLoGroundHeight(-74, -74)).toBeCloseTo(TAM_LO_BASE_ELEVATION, 6);
    expect(tamLoGroundHeight(74, 74)).toBeCloseTo(TAM_LO_BASE_ELEVATION, 6);

    expect(tamLoGroundHeight(0, 0)).toBe(0);
    expect(tamLoGroundHeight(-10, -10)).toBe(0);
    expect(tamLoGroundHeight(25, -25)).toBe(0);

    // Every inner tower, barracks, and Nexus sits cleanly on the 0.6m elevated plateau
    const elevatedKinds = TAM_LO_STRUCTURES.filter(
      (s) => s.tier === 'inner' || s.structureKind === 'barracks' || s.structureKind === 'nexus',
    );
    expect(elevatedKinds.length).toBe(14);
    for (const s of elevatedKinds) {
      expect(tamLoGroundHeight(s.x, s.z)).toBeCloseTo(TAM_LO_BASE_ELEVATION, 6);
    }

    // Origin symmetry (x, z) <-> (-x, -z) across exits, plateau, walls, and mid
    const sampleCoords: Array<[number, number]> = [
      [-66, -66],
      [-66, -18],
      [-66, -17],
      [-66, -16],
      [-32, -32],
      [-16.4, -66],
      [-15.0, -66],
      [-28, -50],
      [0, 0],
      [-55, -25],
    ];
    for (const [x, z] of sampleCoords) {
      expect(tamLoGroundHeight(x, z)).toBeCloseTo(tamLoGroundHeight(-x, -z), 6);
    }
  });

  it('provides 4 curved D-arc steps (0.48 / 0.36 / 0.24 / 0.12) at all 6 exits and sheer 0.6m drop at retaining walls', () => {
    const spec = getTamLoBaseGeometrySpec();
    expect(spec.exits.length).toBe(6);

    for (const ex of spec.exits) {
      const mx = (ex.e1.x + ex.e2.x) * 0.5;
      const mz = (ex.e1.z + ex.e2.z) * 0.5;
      const atOut = (d: number) => tamLoGroundHeight(mx + ex.out.x * d, mz + ex.out.z * d);

      // Immediately inside chord line -> 0.6m plaza
      expect(atOut(-0.05)).toBeCloseTo(0.6, 6);
      // Center of each curved arc step k=1..4 -> 0.48, 0.36, 0.24, 0.12
      for (let k = 1; k <= ex.steps; k += 1) {
        const dMid = (ex.sagitta * (k - 0.5)) / ex.steps;
        const expectedH = (0.6 * (ex.steps - k + 1)) / (ex.steps + 1);
        expect(atOut(dMid)).toBeCloseTo(expectedH, 6);
      }
      // Immediately outside outermost arc -> 0m ground
      expect(atOut(ex.sagitta + 0.05)).toBe(0);
    }

    // Retaining wall segments outside exits drop sheer from 0.6 to 0
    const blueWalls = spec.retainingWalls.filter((w) => w.team === 'blue' && w.length > 2);
    expect(blueWalls.length).toBeGreaterThan(0);
    for (const wl of blueWalls) {
      const mx = (wl.start.x + wl.end.x) * 0.5;
      const mz = (wl.start.z + wl.end.z) * 0.5;
      expect(tamLoGroundHeight(mx - wl.normal.x * 0.5, mz - wl.normal.z * 0.5)).toBeCloseTo(0.6, 6);
      expect(tamLoGroundHeight(mx + wl.normal.x * 0.4, mz + wl.normal.z * 0.4)).toBe(0);
    }
  });

  it('computes occlusion shader uniforms, ~150ms radius lerp, and disables immediately when hero dies', () => {
    const uniforms = createTamLoOcclusionUniforms();
    const state = { radius: 0 };
    const cam = new THREE.PerspectiveCamera(56, 16 / 9, 0.2, 200);
    cam.position.set(-50, 18, -32);
    cam.lookAt(-50, 0.95, -50);
    cam.updateMatrixWorld();

    // Missing hero disables occlusion
    updateTamLoOcclusionUniforms(uniforms, state, { heroPos: null, isAlive: true, camera: cam, dt: 0.15 });
    expect(uniforms.uTamLoOccEnabled.value).toBe(0);
    expect(uniforms.uTamLoOccRadius.value).toBe(0);

    // Alive hero smoothly lerps radius over ~150ms and centers screen UV
    updateTamLoOcclusionUniforms(uniforms, state, {
      heroPos: { x: -50, y: 0.95, z: -50 },
      isAlive: true,
      camera: cam,
      dt: TAM_LO_OCC_LERP_SEC * 0.5,
    });
    expect(uniforms.uTamLoOccEnabled.value).toBe(1);
    expect(uniforms.uTamLoOccRadius.value).toBeCloseTo(TAM_LO_OCC_RADIUS * 0.5, 4);
    expect(uniforms.uTamLoOccHeroUv.value.x).toBeCloseTo(0.5, 4);
    expect(uniforms.uTamLoOccHeroUv.value.y).toBeCloseTo(0.5, 4);
    expect(uniforms.uTamLoOccHeroDepth.value).toBeCloseTo(Math.hypot(17.05, 18), 3);
    expect(uniforms.uTamLoOccAspect.value).toBeCloseTo(16 / 9, 4);

    // Complete 150ms lerp to full radius
    updateTamLoOcclusionUniforms(uniforms, state, {
      heroPos: { x: -50, y: 0.95, z: -50 },
      isAlive: true,
      camera: cam,
      dt: TAM_LO_OCC_LERP_SEC * 0.5,
    });
    expect(uniforms.uTamLoOccRadius.value).toBeCloseTo(TAM_LO_OCC_RADIUS, 6);

    // Hero dies -> turns off effect immediately
    updateTamLoOcclusionUniforms(uniforms, state, {
      heroPos: { x: -50, y: 0.95, z: -50 },
      isAlive: false,
      camera: cam,
      dt: 0.016,
    });
    expect(uniforms.uTamLoOccEnabled.value).toBe(0);
    expect(uniforms.uTamLoOccRadius.value).toBe(0);
  });

  it('builds elevated arena meshes, attaches occlusion to foliage/rocks/walls, and refines elevated ground clicks', () => {
    const tex = makeStubTextures();
    const arena = createTamLoArena(tex, new THREE.Vector3(0.4, 0.85, 0.3));
    const raised = arena.group.getObjectByName('tam-lo-raised-plazas') as THREE.Mesh;
    const stoneBase = arena.group.getObjectByName('tam-lo-base-retaining-and-stairs') as THREE.Mesh;
    expect(raised).toBeDefined();
    expect(stoneBase).toBeDefined();

    // Every mesh inside tam-lo-arena preserves fog attachment (required by 17b invariant)
    arena.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          expect(m.userData._tamLoFogAttached).toBe(true);
        }
      }
    });

    // Trees, rocks, base walls, gate posts, and solid bushes/bamboo have occlusion shader attached
    for (const name of [
      'tam-lo-tree-trunks',
      'tam-lo-pines',
      'tam-lo-autumn-trees',
      'tam-lo-rocks',
      'tam-lo-base-walls',
      'tam-lo-base-gate-posts',
      'tam-lo-bushes-solid',
      'tam-lo-bamboo-solid',
    ]) {
      const obj = arena.group.getObjectByName(name) as THREE.Mesh;
      expect(obj).toBeDefined();
      const mat = Array.isArray(obj.material) ? obj.material[0]! : obj.material;
      expect(mat.userData._tamLoOcclusionAttached).toBe(true);
    }

    // Markers honor tamLoGroundHeight when tam-lo-arena-root is visible
    const root = new THREE.Group();
    root.name = 'tam-lo-arena-root';
    root.add(arena.group);
    const scene = new THREE.Scene();
    scene.add(root);
    const markers = createArenaMarkers(scene);
    markers.triggerClickMarker(-66, -66);
    const markersGroup = scene.getObjectByName('arena-markers') as THREE.Group;
    const clickObj = markersGroup.children[2]!;
    expect(clickObj.position.y).toBeCloseTo(0.64, 5);
    markers.triggerClickMarker(0, 0);
    expect(clickObj.position.y).toBeCloseTo(0.04, 5);

    // 2-pass ground raycast accurately clicks an elevated point on the Blue base plaza & mid step
    const cam = new THREE.PerspectiveCamera(56, 16 / 9, 0.2, 200);
    cam.position.set(-55, 16, -48);
    cam.lookAt(-66, 0.6, -66);
    cam.updateMatrixWorld();
    const clickRay = new THREE.Ray(
      cam.position.clone(),
      new THREE.Vector3(-66, 0.6, -66).sub(cam.position).normalize(),
    );
    const hit = raycastTamLoGround(clickRay);
    expect(hit).not.toBeNull();
    expect(hit!.x).toBeCloseTo(-66, 4);
    expect(hit!.z).toBeCloseTo(-66, 4);

    // Env occlusion update turns off cleanly on dead hero
    const env = arena.group.userData.tamLoEnv as TamLoSceneEnv;
    env.updateOcclusion({ x: -66, y: 1.55, z: -66 }, true, cam, 0.2);
    expect(env.occlusionUniforms.uTamLoOccEnabled.value).toBe(1);
    env.updateOcclusion({ x: -66, y: 1.55, z: -66 }, false, cam, 0.016);
    expect(env.occlusionUniforms.uTamLoOccEnabled.value).toBe(0);

    markers.dispose();
    arena.dispose();
  });

  it('builds walls directly from TAM_LO_BASE_WALLS polylines at 0.6m elevation with corner/mid pillars and open exits', () => {
    const props = buildTamLoGridProps();
    const expectedSegments = TAM_LO_BASE_WALLS.reduce((sum, line) => sum + Math.max(0, line.length - 1), 0);
    expect(props.baseWalls.length).toBe(expectedSegments);
    expect(props.baseWalls.every((bw) => Math.abs(bw.sizeZ - 1.8) < 1e-6 && bw.capSizeZ >= bw.sizeZ * 1.1)).toBe(true);

    for (const bw of props.baseWalls) {
      expect(tamLoGroundHeight(bw.x, bw.z)).toBeCloseTo(TAM_LO_BASE_ELEVATION, 6);
    }
    for (const wp of props.wallPillars) {
      expect(tamLoGroundHeight(wp.x, wp.z)).toBeCloseTo(TAM_LO_BASE_ELEVATION, 6);
    }

    // No base wall overlaps any of the 6 lane exit midlines
    const spec = getTamLoBaseGeometrySpec();
    for (const ex of spec.exits) {
      const exMidX = (ex.e1.x + ex.e2.x) * 0.5;
      const exMidZ = (ex.e1.z + ex.e2.z) * 0.5;
      for (const bw of props.baseWalls) {
        expect(Math.hypot(bw.x - exMidX, bw.z - exMidZ)).toBeGreaterThan(2.0);
      }
    }
  });
});
