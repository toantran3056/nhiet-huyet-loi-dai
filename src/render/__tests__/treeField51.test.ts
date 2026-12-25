import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  TAM_LO_TREE_KINDS,
  createTamLoTreeField,
  getTamLoTreeLodThresholds,
  pickDistanceLod,
  type TamLoTreeInstance,
  type TamLoTreeKind,
  type TamLoTreeModels,
} from '../arena/tamLoTrees';
import {
  TAM_LO_OCC_RADIUS,
  createTamLoOcclusionUniforms,
  updateTamLoOcclusionUniforms,
} from '../arena/tamLoOcclusion';

function makeFakeModels(missingXaKinds: readonly TamLoTreeKind[] = []): {
  models: TamLoTreeModels;
  lods: Record<TamLoTreeKind, readonly THREE.BufferGeometry[]>;
  solidMats: Record<TamLoTreeKind, readonly THREE.Material[]>;
  occMats: Record<TamLoTreeKind, readonly THREE.Material[]>;
  dispose(): void;
} {
  const geo0 = new THREE.SphereGeometry(0.5, 10, 8);
  const geo1 = new THREE.SphereGeometry(0.5, 6, 5);
  const geo2 = new THREE.SphereGeometry(0.5, 4, 3);
  geo0.translate(0, 0.5, 0);
  geo1.translate(0, 0.5, 0);
  geo2.translate(0, 0.5, 0);
  geo0.computeBoundingSphere();
  geo1.computeBoundingSphere();
  geo2.computeBoundingSphere();
  const tex0 = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  const tex1 = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1, THREE.RGBAFormat);
  const tex2 = new THREE.DataTexture(new Uint8Array([150, 150, 150, 255]), 1, 1, THREE.RGBAFormat);
  tex0.needsUpdate = true;
  tex1.needsUpdate = true;
  tex2.needsUpdate = true;

  const missingSet = new Set(missingXaKinds);
  const models = {} as Record<TamLoTreeKind, TamLoTreeModels[TamLoTreeKind]>;
  const lods = {} as Record<TamLoTreeKind, readonly THREE.BufferGeometry[]>;
  const solidMats = {} as Record<TamLoTreeKind, readonly THREE.Material[]>;
  const occMats = {} as Record<TamLoTreeKind, readonly THREE.Material[]>;
  for (const k of TAM_LO_TREE_KINDS) {
    const hasXa = !missingSet.has(k);
    models[k] = {
      geometry: geo0,
      map: tex0,
      lods: hasXa ? [{ geometry: geo1, map: tex1 }, { geometry: geo2, map: tex2 }] : undefined,
      crownRadius: 0.5,
      height: 1.0,
    };
    lods[k] = hasXa ? [geo0, geo1, geo2] : [geo0];
    solidMats[k] = hasXa
      ? [new THREE.MeshBasicMaterial({ map: tex0 }), new THREE.MeshBasicMaterial({ map: tex1 }), new THREE.MeshBasicMaterial({ map: tex2 })]
      : [new THREE.MeshBasicMaterial({ map: tex0 })];
    const mkOcc = (map: THREE.Texture) => {
      const m = new THREE.MeshBasicMaterial({ map });
      m.userData._tamLoOcclusionAttached = true;
      return m;
    };
    occMats[k] = hasXa ? [mkOcc(tex0), mkOcc(tex1), mkOcc(tex2)] : [mkOcc(tex0)];
  }
  return {
    models: models as TamLoTreeModels,
    lods,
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

function makeTree(x: number, z: number, kind: TamLoTreeKind = 'thong', radius = 0.5): TamLoTreeInstance {
  return { kind, x, y: 0, z, ry: 0, radius, heightScale: 1, tint: new THREE.Color(1, 1, 1) };
}

function makeCamera(pos: [number, number, number], target: [number, number, number]): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(56, 16 / 9, 0.2, 200);
  cam.position.set(pos[0], pos[1], pos[2]);
  cam.lookAt(target[0], target[1], target[2]);
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  return cam;
}

function collectInstances(field: ReturnType<typeof createTamLoTreeField>): Array<{
  mesh: THREE.InstancedMesh;
  lod: number;
  occ: boolean;
  x: number;
  y: number;
  z: number;
  slotIndex: number;
}> {
  const out: Array<{
    mesh: THREE.InstancedMesh;
    lod: number;
    occ: boolean;
    x: number;
    y: number;
    z: number;
    slotIndex: number;
  }> = [];
  const m4 = new THREE.Matrix4();
  for (const mesh of field.meshes) {
    if (!mesh.visible) {
      expect(mesh.count).toBe(0);
      continue;
    }
    const name = mesh.name;
    const occ = name.endsWith('-occ');
    const lod = name.includes('-lod2') ? 2 : name.includes('-lod1') ? 1 : 0;
    for (let i = 0; i < mesh.count; i += 1) {
      mesh.getMatrixAt(i, m4);
      out.push({
        mesh,
        lod,
        occ,
        x: m4.elements[12]!,
        y: m4.elements[13]!,
        z: m4.elements[14]!,
        slotIndex: i,
      });
    }
  }
  return out;
}

describe('51a Tam Lo instanced tree field (baked LODs, per-level materials, occlusion split, front-to-back, driver)', () => {
  it('(a) selects lower baked LOD with its own material at far distance, higher LOD near, applies 8% hysteresis, and falls back to level 1 when -xa is missing', () => {
    const touchT = getTamLoTreeLodThresholds(true);
    const deskT = getTamLoTreeLodThresholds(false);
    expect(touchT).toEqual({ d1: 11, d2: 21 });
    expect(deskT).toEqual({ d1: 18, d2: 34 });

    expect(pickDistanceLod(10.5, 0, touchT, 3)).toBe(0);
    expect(pickDistanceLod(11.1, 0, touchT, 3)).toBe(1);
    expect(pickDistanceLod(10.3, 1, touchT, 3)).toBe(1);
    expect(pickDistanceLod(10.0, 1, touchT, 3)).toBe(0);
    expect(pickDistanceLod(21.5, 1, touchT, 3)).toBe(2);
    expect(pickDistanceLod(19.5, 2, touchT, 3)).toBe(2);
    expect(pickDistanceLod(19.2, 2, touchT, 3)).toBe(1);

    // `lieu` missing `-xa.glb` -> must stay on level 1 even at 45m while `thong` switches across levels 0/1/2
    const fake = makeFakeModels(['lieu']);
    const trees = [
      makeTree(0, -10, 'thong'), // near (~10m)
      makeTree(0, -25, 'thong'), // mid (~25m)
      makeTree(0, -45, 'thong'), // far (~45m)
      makeTree(0, -17.5, 'thong'), // boundary hysteresis test tree
      makeTree(2, -45, 'lieu'), // far, missing -xa.glb -> stays LOD0
    ];
    const field = createTamLoTreeField(fake.models, trees, fake.solidMats, 'tam-lo-tree', {
      thresholds: deskT,
    });

    field.refresh(makeCamera([0, 0.5, 0], [0, 0.5, -30]));
    const first = collectInstances(field);
    const lodAt = (x: number, z: number) => first.find((e) => Math.abs(e.x - x) < 0.01 && Math.abs(e.z - z) < 0.01)?.lod;
    expect(lodAt(0, -10)).toBe(0);
    expect(lodAt(0, -17.5)).toBe(0);
    expect(lodAt(0, -25)).toBe(1);
    expect(lodAt(0, -45)).toBe(2);
    expect(lodAt(2, -45)).toBe(0);

    // Each LOD uses its own distinct baked material/texture
    const m0 = field.meshes.find((m) => m.name === 'tam-lo-tree-thong')!;
    const m1 = field.meshes.find((m) => m.name === 'tam-lo-tree-thong-lod1')!;
    const m2 = field.meshes.find((m) => m.name === 'tam-lo-tree-thong-lod2')!;
    expect(m0.material).toBe(fake.solidMats.thong[0]);
    expect(m1.material).toBe(fake.solidMats.thong[1]);
    expect(m2.material).toBe(fake.solidMats.thong[2]);
    expect(m0.renderOrder).toBeLessThan(m1.renderOrder);
    expect(m1.renderOrder).toBeLessThan(m2.renderOrder);
    expect(m2.renderOrder).toBeLessThan(1);

    // Hysteresis check on boundary tree at z = -17.5
    field.refresh(makeCamera([0, 0.5, 1], [0, 0.5, -30]));
    expect(collectInstances(field).find((e) => Math.abs(e.z + 17.5) < 0.01)?.lod).toBe(1);
    field.refresh(makeCamera([0, 0.5, 0], [0, 0.5, -30]));
    expect(collectInstances(field).find((e) => Math.abs(e.z + 17.5) < 0.01)?.lod).toBe(1);
    field.refresh(makeCamera([0, 0.5, -1.2], [0, 0.5, -30]));
    expect(collectInstances(field).find((e) => Math.abs(e.z + 17.5) < 0.01)?.lod).toBe(0);

    // Shadow casters: `thong` uses level 2 (`lod1`), missing `lieu` stays on level 1 (`lod0`)
    const thongCaster = field.group.getObjectByName('tam-lo-tree-thong-shadow') as THREE.InstancedMesh;
    const lieuCaster = field.group.getObjectByName('tam-lo-tree-lieu-shadow') as THREE.InstancedMesh;
    expect(thongCaster.geometry).toBe(fake.lods.thong[1]);
    expect(lieuCaster.geometry).toBe(fake.lods.lieu[0]);

    field.dispose();
    fake.dispose();
  });

  it('(b) puts only camera-to-hero occluding trees in the occlusion group (with per-level occ material), excludes behind/off-axis and all when disabled', () => {
    const fake = makeFakeModels();
    const occUniforms = createTamLoOcclusionUniforms();
    const occState = { radius: 0 };
    const cam = makeCamera([0, 3, 20], [0, 1, 0]);
    const trees = [
      makeTree(0, 8, 'thong'), // directly between camera (z=20) and hero (z=0) -> OCCLUDED
      makeTree(0, -10, 'thong'), // directly behind hero -> NOT occluded
      makeTree(7, 8, 'thong'), // closer than hero and inside frustum, far off to the right -> NOT occluded
    ];
    const field = createTamLoTreeField(fake.models, trees, fake.solidMats, 'tam-lo-tree', {
      occlusionMaterials: fake.occMats,
      occlusionUniforms: occUniforms,
      thresholds: { d1: 50, d2: 80 },
    });

    updateTamLoOcclusionUniforms(occUniforms, occState, {
      heroPos: null,
      isAlive: false,
      camera: cam,
      dt: 0.2,
    });
    field.refresh(cam);
    let insts = collectInstances(field);
    expect(insts.length).toBe(3);
    expect(insts.filter((e) => e.occ).length).toBe(0);

    updateTamLoOcclusionUniforms(occUniforms, occState, {
      heroPos: { x: 0, y: 1, z: 0 },
      isAlive: true,
      camera: cam,
      dt: 0.2,
    });
    expect(occUniforms.uTamLoOccEnabled.value).toBe(1);
    expect(occUniforms.uTamLoOccRadius.value).toBeCloseTo(TAM_LO_OCC_RADIUS, 6);

    field.refresh(cam);
    insts = collectInstances(field);
    expect(insts.length).toBe(3);
    const byKey = (x: number, z: number) => insts.find((e) => Math.abs(e.x - x) < 0.01 && Math.abs(e.z - z) < 0.01)!;
    expect(byKey(0, 8).occ).toBe(true);
    expect(byKey(0, 8).mesh.material).toBe(fake.occMats.thong[0]);
    expect((byKey(0, 8).mesh.material as THREE.Material).userData._tamLoOcclusionAttached).toBe(true);
    expect(byKey(0, -10).occ).toBe(false);
    expect((byKey(0, -10).mesh.material as THREE.Material).userData._tamLoOcclusionAttached).toBeUndefined();
    expect(byKey(7, 8).occ).toBe(false);

    updateTamLoOcclusionUniforms(occUniforms, occState, {
      heroPos: { x: 0, y: 1, z: 0 },
      isAlive: false,
      camera: cam,
      dt: 0.016,
    });
    field.refresh(cam);
    expect(collectInstances(field).filter((e) => e.occ).length).toBe(0);

    // outer-meadow style (no occlusionMaterials) creates zero -occ meshes while keeping per-level baked materials
    const outerField = createTamLoTreeField(fake.models, trees, fake.solidMats, 'outer-meadow-tree');
    expect(outerField.meshes.some((m) => m.name.endsWith('-occ'))).toBe(false);
    expect(outerField.meshes.find((m) => m.name === 'outer-meadow-tree-thong-lod2')!.material).toBe(fake.solidMats.thong[2]);

    outerField.dispose();
    field.dispose();
    fake.dispose();
  });

  it('(c) orders instances front-to-back inside each mesh', () => {
    const fake = makeFakeModels();
    const zPositions = [-28, -8, -22, -14, -6, -19, -11, -26];
    const trees = zPositions.map((z) => makeTree(0.5, z, 'thong'));
    const field = createTamLoTreeField(fake.models, trees, fake.solidMats, 'tam-lo-tree', {
      thresholds: { d1: 100, d2: 200 },
    });
    field.refresh(makeCamera([0, 0.5, 0], [0, 0.5, -20]));

    const insts = collectInstances(field);
    expect(insts.length).toBe(zPositions.length);
    const dists = insts.map((e) => Math.hypot(e.x, e.y - 0.5, e.z));
    for (let i = 1; i < dists.length; i += 1) {
      expect(dists[i]!).toBeGreaterThanOrEqual(dists[i - 1]! - 1.0);
    }
    expect(dists[0]!).toBeLessThan(8);
    expect(dists[dists.length - 1]!).toBeGreaterThan(25);

    field.dispose();
    fake.dispose();
  });

  it('(d) hides empty meshes when turning away from the forest and restores all trees on turning back via the THREE.LOD driver', () => {
    const fake = makeFakeModels();
    const trees = [
      makeTree(-2, -15, 'thong'),
      makeTree(2, -18, 'phongDo'),
      makeTree(0, -30, 'lieu'),
    ];
    const field = createTamLoTreeField(fake.models, trees, fake.solidMats, 'tam-lo-tree', {
      thresholds: { d1: 12, d2: 24 },
    });

    const driver = field.group.getObjectByName('tam-lo-tree-driver') as THREE.LOD;
    expect(driver).toBeDefined();
    expect(driver.isLOD).toBe(true);
    expect(driver.autoUpdate).toBe(true);
    expect(driver.visible).toBe(true);

    driver.update(makeCamera([0, 2, 0], [0, 1, -20]));
    expect(field.visibleCount()).toBe(3);
    expect(field.meshes.some((m) => m.visible)).toBe(true);

    driver.update(makeCamera([0, 2, 0], [0, 1, 20]));
    expect(field.visibleCount()).toBe(0);
    expect(field.meshes.every((m) => m.count === 0 && !m.visible)).toBe(true);
    expect(driver.visible).toBe(true);

    const ortho = new THREE.OrthographicCamera(-100, 100, 100, -100, 1, 200);
    ortho.position.set(0, 50, -15);
    ortho.lookAt(0, 0, -15);
    ortho.updateMatrixWorld();
    driver.update(ortho);
    expect(field.visibleCount()).toBe(0);

    driver.update(makeCamera([0, 2, 0], [0, 1, -20]));
    expect(field.visibleCount()).toBe(3);
    expect(collectInstances(field).length).toBe(3);

    field.dispose();
    fake.dispose();
  });

  it('(e) sums instances across all meshes to exactly the frustum-visible count with no duplicates or omissions, and recomputes when async LODs arrive', async () => {
    const fake = makeFakeModels();
    const occUniforms = createTamLoOcclusionUniforms();
    const occState = { radius: 0 };
    const cam = makeCamera([0, 2, 0], [0, 1, -25]);
    updateTamLoOcclusionUniforms(occUniforms, occState, {
      heroPos: { x: 0, y: 1, z: -20 },
      isAlive: true,
      camera: cam,
      dt: 0.2,
    });

    const inFront: TamLoTreeInstance[] = [
      makeTree(0, -10, 'thong'),
      makeTree(3, -12, 'thongNon'),
      makeTree(-4, -15, 'phongDo'),
      makeTree(2, -19, 'nganHanh'),
      makeTree(-1, -22, 'lieu'),
      makeTree(5, -24, 'bui'),
      makeTree(-6, -28, 'thong'),
      makeTree(4, -36, 'thongNon'),
      makeTree(0, -40, 'phongDo'),
      makeTree(-8, -44, 'bui'),
    ];
    const behind: TamLoTreeInstance[] = [
      makeTree(0, 10, 'thong'),
      makeTree(3, 15, 'phongDo'),
      makeTree(-4, 20, 'lieu'),
      makeTree(1, 25, 'bui'),
    ];
    const allTrees = [...inFront, ...behind];

    let resolveLods!: (v: Record<TamLoTreeKind, readonly THREE.BufferGeometry[]>) => void;
    const lodPromise = new Promise<Record<TamLoTreeKind, readonly THREE.BufferGeometry[]>>((res) => {
      resolveLods = res;
    });

    const field = createTamLoTreeField(fake.models, allTrees, fake.solidMats, 'tam-lo-tree', {
      occlusionMaterials: fake.occMats,
      occlusionUniforms: occUniforms,
      thresholds: { d1: 18, d2: 34 },
      loadLods: () => lodPromise,
    });

    field.refresh(cam);
    let insts = collectInstances(field);
    expect(field.visibleCount()).toBe(inFront.length);
    expect(insts.length).toBe(inFront.length);
    expect(insts.every((e) => e.lod === 0)).toBe(true);

    resolveLods(fake.lods);
    await lodPromise;
    await Promise.resolve();
    field.refresh(cam);

    insts = collectInstances(field);
    const totalCount = field.meshes.reduce((s, m) => s + m.count, 0);
    expect(totalCount).toBe(inFront.length);
    expect(field.visibleCount()).toBe(inFront.length);
    expect(insts.some((e) => e.lod === 0)).toBe(true);
    expect(insts.some((e) => e.lod === 1)).toBe(true);
    expect(insts.some((e) => e.lod === 2)).toBe(true);

    const expectedKeys = new Set(inFront.map((t) => `${t.x.toFixed(1)},${t.z.toFixed(1)}`));
    const seenKeys = new Set<string>();
    for (const e of insts) {
      const k = `${e.x.toFixed(1)},${e.z.toFixed(1)}`;
      expect(seenKeys.has(k), `duplicate tree at ${k}`).toBe(false);
      expect(expectedKeys.has(k), `unexpected tree at ${k}`).toBe(true);
      seenKeys.add(k);
    }
    expect(seenKeys.size).toBe(inFront.length);

    field.dispose();
    fake.dispose();
  });
});
