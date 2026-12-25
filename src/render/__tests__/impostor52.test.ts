import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  TAM_LO_TREE_KINDS,
  createTamLoTreeField,
  getTamLoTouchTreeThresholds,
  getTamLoTreeLodThresholds,
  type TamLoTreeInstance,
  type TamLoTreeKind,
  type TamLoTreeModels,
} from '../arena/tamLoTrees';
import {
  IMPOSTOR_ELEV_RADS,
  TAM_LO_TREE_IMPOSTOR_DIST,
  impostorAtlasCol,
  pickImpostorElevIndex,
  pickImpostorRyIndex,
  shouldUseTreeImpostor,
  wrapAngleDiff,
  type TamLoTreeImpostorAtlas,
} from '../arena/treeImpostors';
import { createVertexLitSceneryMaterial } from '../arena/sceneryMaterial';
import { attachTamLoFogToMaterial, createTamLoFogController } from '../arena/tamLoFog';
import {
  TAM_LO_OCC_RADIUS,
  attachTamLoOcclusionToMaterial,
  createTamLoOcclusionUniforms,
  updateTamLoOcclusionUniforms,
} from '../arena/tamLoOcclusion';

function makeFakeModels(): {
  models: TamLoTreeModels;
  solidMats: Record<TamLoTreeKind, readonly THREE.Material[]>;
  occMats: Record<TamLoTreeKind, readonly THREE.Material[]>;
  dispose(): void;
} {
  const geo0 = new THREE.SphereGeometry(0.5, 8, 6);
  const geo1 = new THREE.SphereGeometry(0.5, 6, 4);
  const geo2 = new THREE.SphereGeometry(0.5, 4, 3);
  geo0.translate(0, 1.0, 0);
  geo1.translate(0, 1.0, 0);
  geo2.translate(0, 1.0, 0);
  geo0.computeBoundingSphere();
  geo1.computeBoundingSphere();
  geo2.computeBoundingSphere();
  const tex0 = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  const tex1 = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1, THREE.RGBAFormat);
  const tex2 = new THREE.DataTexture(new Uint8Array([150, 150, 150, 255]), 1, 1, THREE.RGBAFormat);
  tex0.needsUpdate = true;
  tex1.needsUpdate = true;
  tex2.needsUpdate = true;

  const models = {} as Record<TamLoTreeKind, TamLoTreeModels[TamLoTreeKind]>;
  const solidMats = {} as Record<TamLoTreeKind, readonly THREE.Material[]>;
  const occMats = {} as Record<TamLoTreeKind, readonly THREE.Material[]>;
  for (const k of TAM_LO_TREE_KINDS) {
    models[k] = {
      geometry: geo0,
      map: tex0,
      lods: [
        { geometry: geo1, map: tex1 },
        { geometry: geo2, map: tex2 },
      ],
      crownRadius: 0.5,
      height: 1.5,
    };
    solidMats[k] = [
      new THREE.MeshBasicMaterial({ map: tex0 }),
      new THREE.MeshBasicMaterial({ map: tex1 }),
      new THREE.MeshBasicMaterial({ map: tex2 }),
    ];
    const mkOcc = (map: THREE.Texture) => {
      const m = new THREE.MeshBasicMaterial({ map });
      m.userData._tamLoOcclusionAttached = true;
      return m;
    };
    occMats[k] = [mkOcc(tex0), mkOcc(tex1), mkOcc(tex2)];
  }
  return {
    models: models as TamLoTreeModels,
    solidMats,
    occMats,
    dispose(): void {
      geo0.dispose();
      geo1.dispose();
      geo2.dispose();
      tex0.dispose();
      tex1.dispose();
      tex2.dispose();
      for (const k of TAM_LO_TREE_KINDS) {
        for (const m of solidMats[k]) m.dispose();
        for (const m of occMats[k]) m.dispose();
      }
    },
  };
}

function makeFakeAtlas(initialReady: boolean, bakeYaw = 0): TamLoTreeImpostorAtlas & {
  setReady(ready: boolean): void;
  readonly lastSawYaw: number | null;
} {
  let ready = initialReady;
  let version = initialReady ? 1 : 0;
  let lastSawYaw: number | null = null;
  const tex = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return {
    cellSize: 256,
    width: 2048,
    height: 1536,
    get version(): number {
      return version;
    },
    get bakeYaw(): number {
      return bakeYaw;
    },
    get texture(): THREE.Texture | null {
      return ready ? tex : null;
    },
    get lastSawYaw(): number | null {
      return lastSawYaw;
    },
    isReady: () => ready,
    needsBake: () => !ready,
    setCameraYaw(yawRad: number): void {
      lastSawYaw = yawRad;
    },
    getFrame: () => ({ halfW: 0.6, halfH: 0.9, centerY: 1.0 }),
    bake: () => {
      ready = true;
      version += 1;
      return true;
    },
    invalidate: () => {
      ready = false;
      version += 1;
    },
    hasAntialias: () => true,
    setReady(next: boolean): void {
      ready = next;
      version += 1;
    },
    dispose(): void {
      tex.dispose();
    },
  };
}

function makeTree(x: number, z: number, kind: TamLoTreeKind = 'thong', ry = 0): TamLoTreeInstance {
  return { kind, x, y: 0, z, ry, radius: 0.5, heightScale: 1, tint: new THREE.Color(0.95, 1.0, 0.98) };
}

function makeCamera(pos: [number, number, number], target: [number, number, number], aspect = 16 / 9): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(56, aspect, 0.2, 200);
  cam.position.set(pos[0], pos[1], pos[2]);
  cam.lookAt(target[0], target[1], target[2]);
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  return cam;
}

function findRealTreeLod(field: ReturnType<typeof createTamLoTreeField>, x: number, z: number): { lod: number; occ: boolean } | null {
  const m4 = new THREE.Matrix4();
  for (const mesh of field.meshes) {
    if (!mesh.visible) continue;
    const occ = mesh.name.endsWith('-occ');
    const lod = mesh.name.includes('-lod2') ? 2 : mesh.name.includes('-lod1') ? 1 : 0;
    for (let i = 0; i < mesh.count; i += 1) {
      mesh.getMatrixAt(i, m4);
      if (Math.abs(m4.elements[12]! - x) < 0.05 && Math.abs(m4.elements[14]! - z) < 0.05) {
        return { lod, occ };
      }
    }
  }
  return null;
}

function totalRealCount(field: ReturnType<typeof createTamLoTreeField>): number {
  return field.meshes.reduce((s, m) => s + m.count, 0);
}

describe('52a tree impostors, throttled refresh, conservative bounds, vertex-lit scenery material', () => {
  it('picks atlas cells accurately across rotation angles, elevations, and off-axis view yaw', () => {
    expect(pickImpostorElevIndex(12)).toBe(0);
    expect(pickImpostorElevIndex(23.4)).toBe(0);
    expect(pickImpostorElevIndex(23.5)).toBe(1);
    expect(pickImpostorElevIndex(35)).toBe(1);

    // Straight ahead (viewYaw === bakeYaw)
    expect(pickImpostorRyIndex(0, 0, 0)).toBe(0);
    expect(pickImpostorRyIndex(Math.PI * 0.5, 0, 0)).toBe(1);
    expect(pickImpostorRyIndex(Math.PI, 0, 0)).toBe(2);
    expect(pickImpostorRyIndex(Math.PI * 1.5, 0, 0)).toBe(3);
    expect(pickImpostorRyIndex(-0.1, 0, 0)).toBe(0);
    expect(pickImpostorRyIndex(Math.PI * 0.24, 0, 0)).toBe(0);
    expect(pickImpostorRyIndex(Math.PI * 0.26, 0, 0)).toBe(1);

    // Off-axis camera: tree seen 90 deg from the right relative to bakeYaw shifts slot by +1
    expect(pickImpostorRyIndex(0, -Math.PI * 0.5, 0)).toBe(1);
    expect(wrapAngleDiff(Math.PI, -Math.PI)).toBeCloseTo(0, 6);

    const cols = new Set<number>();
    for (let e = 0; e < 2; e += 1) {
      for (let r = 0; r < 4; r += 1) {
        cols.add(impostorAtlasCol(e, r));
      }
    }
    expect(cols.size).toBe(8);
  });

  it('enforces 27 m impostor threshold with 8% hysteresis, excludes occluding trees, and falls back to LOD 3 when unbaked', () => {
    expect(shouldUseTreeImpostor(27.0, false, false, true)).toBe(false);
    expect(shouldUseTreeImpostor(27.1, false, false, true)).toBe(true);
    expect(shouldUseTreeImpostor(25.0, true, false, true)).toBe(true); // >= 27 * 0.92 = 24.84
    expect(shouldUseTreeImpostor(24.8, true, false, true)).toBe(false);
    expect(shouldUseTreeImpostor(40.0, false, true, true)).toBe(false);
    expect(shouldUseTreeImpostor(40.0, true, true, true)).toBe(false);
    expect(shouldUseTreeImpostor(40.0, false, false, false)).toBe(false);

    const fake = makeFakeModels();
    const atlas = makeFakeAtlas(false, 0);
    const occUniforms = createTamLoOcclusionUniforms();
    const occState = { radius: 0 };
    const cam = makeCamera([0, 2, 0], [0, 1, -40]);
    updateTamLoOcclusionUniforms(occUniforms, occState, {
      heroPos: { x: 0, y: 1, z: -40 },
      isAlive: true,
      camera: cam,
      dt: 0.2,
    });

    const trees = [
      makeTree(-5, -8, 'thong'), // 9.4m -> LOD0
      makeTree(-5, -13, 'thong'), // 13.9m -> LOD1
      makeTree(-5, -20, 'thong'), // 20.6m -> LOD2
      makeTree(-12, -32, 'thong', Math.PI * 0.5), // 34.2m, clearly off hero ray -> impostor once ready
      makeTree(0, -30, 'phongDo'), // 30m, directly on hero line -> occluding, never impostor
    ];

    const field = createTamLoTreeField(fake.models, trees, fake.solidMats, 'tam-lo-tree', {
      occlusionMaterials: fake.occMats,
      occlusionUniforms: occUniforms,
      thresholds: getTamLoTouchTreeThresholds(),
      impostorAtlas: atlas,
      impostorDist: TAM_LO_TREE_IMPOSTOR_DIST,
    });

    // Atlas NOT ready -> far non-occluding tree falls back to LOD2 (level 3)
    field.refresh(cam);
    expect(field.impostorMesh).toBeDefined();
    expect(field.impostorMesh!.count).toBe(0);
    expect(field.impostorMesh!.visible).toBe(false);
    expect(findRealTreeLod(field, -5, -8)?.lod).toBe(0);
    expect(findRealTreeLod(field, -5, -13)?.lod).toBe(1);
    expect(findRealTreeLod(field, -5, -20)?.lod).toBe(2);
    expect(findRealTreeLod(field, -12, -32)?.lod).toBe(2);
    expect(findRealTreeLod(field, 0, -30)).toEqual({ lod: 2, occ: true });
    expect(field.visibleCount()).toBe(5);

    // Atlas becomes ready -> non-occluding far tree becomes impostor; occluding tree stays real geometry
    atlas.setReady(true);
    field.refresh(cam);
    expect(field.impostorMesh!.count).toBe(1);
    expect(field.impostorMesh!.visible).toBe(true);
    expect(field.impostorMesh!.renderOrder).toBeLessThan(1);
    expect(totalRealCount(field)).toBe(4);
    expect(field.visibleCount()).toBe(5);
    expect(findRealTreeLod(field, -12, -32)).toBeNull();
    expect(findRealTreeLod(field, 0, -30)).toEqual({ lod: 2, occ: true });

    const cells = (field.impostorMesh!.geometry.getAttribute('aCell') as THREE.BufferAttribute).array as Float32Array;
    expect(cells[1]).toBe(TAM_LO_TREE_KINDS.indexOf('thong'));
    expect(cells[2]).toBeCloseTo(IMPOSTOR_ELEV_RADS[0], 5);

    // Hysteresis: move camera closer so (-12, -32) is at ~25.9m (inside [24.84, 27]) -> stays impostor
    const camBand = makeCamera([0, 2, -9.0], [0, 1, -40]);
    field.refresh(camBand);
    expect(findRealTreeLod(field, -12, -32)).toBeNull();
    expect(field.impostorMesh!.count).toBe(1);

    // Move closer to ~24.2m (< 24.84) -> reverts cleanly back to real LOD2 geometry
    const camNear = makeCamera([0, 2, -11.0], [0, 1, -40]);
    field.refresh(camNear);
    expect(field.impostorMesh!.count).toBe(0);
    expect(findRealTreeLod(field, -12, -32)?.lod).toBe(2);

    field.dispose();
    atlas.dispose();
    fake.dispose();
  });

  it('skips refresh when camera moves 0.1 m, runs when camera moves 0.6 m, and pads frustum edges so sub-threshold shifts never miss trees', () => {
    const fake = makeFakeModels();
    const cam0 = makeCamera([0, 2, 0], [0, 1, -30]);
    const halfFovH = Math.atan(Math.tan((56 * Math.PI) / 360) * (16 / 9));
    // Place tree slightly outside right frustum edge at z=-20 so exact frustum would cull it,
    // but padded sphere (1.0 + 20 * 0.012 = 1.24m) includes it for camera moves up to 0.5m / 0.6deg.
    const exactEdgeX = 20 * Math.tan(halfFovH);
    const treeNearEdge = makeTree(exactEdgeX + 0.9, -20, 'thong');
    const treeCenter = makeTree(0, -15, 'phongDo');

    const field = createTamLoTreeField(fake.models, [treeCenter, treeNearEdge], fake.solidMats, 'tam-lo-tree', {
      thresholds: getTamLoTouchTreeThresholds(),
    });

    field.refresh(cam0);
    expect(field.visibleCount()).toBe(2);
    const lod1Mesh = field.meshes.find((m) => m.name === 'tam-lo-tree-phongDo-lod1')!;
    const vBefore = lod1Mesh.instanceMatrix.version;

    // Move 0.1 m -> refresh MUST be skipped (buffer version unchanged)
    const camTiny = makeCamera([0.1, 2, 0], [0.1, 1, -30]);
    field.refresh(camTiny);
    expect(lod1Mesh.instanceMatrix.version).toBe(vBefore);

    // Move 0.45 m toward right edge -> still skipped, AND treeNearEdge is already packed (no pop / missing tree!)
    const camSubThreshold = makeCamera([0.45, 2, 0], [0.45, 1, -30]);
    field.refresh(camSubThreshold);
    expect(lod1Mesh.instanceMatrix.version).toBe(vBefore);
    expect(findRealTreeLod(field, treeNearEdge.x, treeNearEdge.z)).not.toBeNull();

    // Move 0.6 m -> refresh MUST execute (buffer version increments)
    const camMove = makeCamera([0.6, 2, 0], [0.6, 1, -30]);
    field.refresh(camMove);
    expect(lod1Mesh.instanceMatrix.version).toBeGreaterThan(vBefore);

    // Rotate 1.0 deg (> 0.6 deg) at same position -> refresh executes
    const vAfterMove = lod1Mesh.instanceMatrix.version;
    const rad = (1.0 * Math.PI) / 180;
    const camRot = makeCamera([0.6, 2, 0], [0.6 + Math.sin(rad) * 30, 1, -Math.cos(rad) * 30]);
    field.refresh(camRot);
    expect(lod1Mesh.instanceMatrix.version).toBeGreaterThan(vAfterMove);

    // Occlusion UV / depth threshold checks
    const occUniforms = createTamLoOcclusionUniforms();
    const occState = { radius: TAM_LO_OCC_RADIUS };
    occUniforms.uTamLoOccEnabled.value = 1;
    occUniforms.uTamLoOccHeroUv.value.set(0.5, 0.5);
    occUniforms.uTamLoOccHeroDepth.value = 20;
    occUniforms.uTamLoOccRadius.value = TAM_LO_OCC_RADIUS;
    occUniforms.uTamLoOccAspect.value = 16 / 9;

    const occField = createTamLoTreeField(fake.models, [treeCenter], fake.solidMats, 'tam-lo-tree-occ', {
      occlusionMaterials: fake.occMats,
      occlusionUniforms: occUniforms,
      thresholds: getTamLoTouchTreeThresholds(),
    });
    occField.refresh(camMove);
    const occMesh = occField.meshes.find((m) => m.name === 'tam-lo-tree-occ-phongDo-lod1-occ')!;
    const ov0 = occMesh.instanceMatrix.version;

    // Small UV shift (0.005 <= 0.01) & small depth shift (0.1 <= 0.3) -> skipped
    occUniforms.uTamLoOccHeroUv.value.set(0.505, 0.5);
    occUniforms.uTamLoOccHeroDepth.value = 20.1;
    occField.refresh(camMove);
    expect(occMesh.instanceMatrix.version).toBe(ov0);

    // Large depth shift (0.4 > 0.3) -> runs
    occUniforms.uTamLoOccHeroDepth.value = 20.4;
    occField.refresh(camMove);
    expect(occMesh.instanceMatrix.version).toBeGreaterThan(ov0);

    const ov1 = occMesh.instanceMatrix.version;
    // Large UV shift (0.02 > 0.01) -> runs
    occUniforms.uTamLoOccHeroUv.value.set(0.525, 0.5);
    occField.refresh(camMove);
    expect(occMesh.instanceMatrix.version).toBeGreaterThan(ov1);

    // Projection change -> runs
    const ov2 = occMesh.instanceMatrix.version;
    const camResize = makeCamera([0.6, 2, 0], [0.6, 1, -30], 4 / 3);
    occField.refresh(camResize);
    expect(occMesh.instanceMatrix.version).toBeGreaterThan(ov2);

    occField.dispose();
    field.dispose();
    fake.dispose();
    void occState;
  });

  it('does not create impostors for desktop tier (full) and keeps vertex-lit scenery hooks compatible with fog + occlusion', () => {
    const fake = makeFakeModels();
    const deskT = getTamLoTreeLodThresholds(false);
    expect(deskT).toEqual({ d1: 18, d2: 34 });

    const field = createTamLoTreeField(fake.models, [makeTree(0, -40, 'thong')], fake.solidMats, 'tam-lo-tree', {
      thresholds: deskT,
    });
    expect(field.impostorMesh).toBeUndefined();
    expect(field.group.getObjectByName('tam-lo-tree-impostor')).toBeUndefined();
    field.refresh(makeCamera([0, 2, 0], [0, 1, -40]));
    expect(findRealTreeLod(field, 0, -40)?.lod).toBe(2);

    // Verify sceneryMaterial keeps standard #include hooks when composed with fog + occlusion.
    const fog = createTamLoFogController(8);
    const occUniforms = createTamLoOcclusionUniforms();
    const mat = createVertexLitSceneryMaterial({
      color: 0xffffff,
      vertexColors: true,
      rockTriplanarMajorAxis: true,
      rimStrength: 0.06,
      specularStrength: 0.04,
      shininess: 18,
      cacheTag: 'rock-test',
    });
    attachTamLoFogToMaterial(mat, fog.uniforms, 'rock-test');
    attachTamLoOcclusionToMaterial(mat, occUniforms, 'rock-test');

    const fakeShader = {
      uniforms: {} as Record<string, THREE.IUniform>,
      vertexShader: '',
      fragmentShader: '',
    };
    mat.onBeforeCompile(fakeShader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    expect(fakeShader.vertexShader).toContain('vRockUv');
    expect(fakeShader.vertexShader).toContain('vTamLoWorldXZ');
    expect(fakeShader.vertexShader).toContain('vTamLoOccViewZ');
    expect(fakeShader.fragmentShader).toContain('sunShadowSoft');
    expect(fakeShader.fragmentShader).toContain('uTamLoFogTex');
    expect(fakeShader.fragmentShader).toContain('uTamLoOccEnabled');
    expect(fakeShader.fragmentShader).toContain('texture2D( map, vRockUv )');

    mat.dispose();
    fog.dispose();
    field.dispose();
    fake.dispose();
  });
});
