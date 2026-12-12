import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { NodeIO } from '@gltf-transform/core';
import {
  EXTMeshoptCompression,
  EXTTextureWebP,
  KHRMeshQuantization,
} from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { NORMAL_SKILL, PHONG_LOI_SKILL } from '../../../sim/skills';
import {
  ANIM_TICK_LENGTHS,
  CUT_OFFSET_RECOVERY_TICKS,
  HIT_MARKERS,
  PHONG_LOI_TIME_WARP_TABLE,
  clampSkillTargetDistance,
  kiemPhapDashOffset,
  thienMaVisualOffset,
  THIEN_MA_JUMP_HEIGHT,
  createCharacterAnimController,
  parseRetargetedClipBundle,
  parseRetargetedClipJson,
  type ParsedRetargetedClipBundle,
  type PhongLoiSourceClipName,
} from '../anims';
import {
  assignBoneWeights,
  createTaperedTubeGeometry,
  mergeSkinnedGeometries,
} from '../geometry';
import {
  BONE_NAMES,
  GRIP_LEFT_LOCAL_Y,
  GRIP_RIGHT_LOCAL_Y,
  WEAPON_LEFT_GRIP_LOCAL_Y,
  buildCharacterRigFromSkeleton,
  calibrateHandGripAnchorsFromMesh,
  createCharacterRig,
  getLeftHandGripOffset,
  getRightHandGripOffset,
  measureHandGripMetrics,
} from '../rig';
import type { CharacterModelHandle } from '../model';
import type { CharacterTextureBundle } from '../textures';
import {
  BLADE_EDGE_LOCAL,
  WEAPON_BLADE_BASE_LOCAL_Y,
  WEAPON_HEAD_CENTER_LOCAL_Y,
  WEAPON_TIP_LOCAL_Y,
  createBackWeaponArray,
  createLongNguyetKich,
  shouldShowBladeEdgeDebug,
  type WeaponMeshAssets,
} from '../weapon';
import { getCharacterModelConfig, getGripMode } from '../characterModels';

function createDummyTextureBundle(): CharacterTextureBundle {
  const dataTex = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1);
  dataTex.needsUpdate = true;
  return {
    envMap: dataTex,
    dispose: () => dataTex.dispose(),
  };
}

function createRepresentativeWeaponAssets(shaftRadius = 0.0204): {
  assets: WeaponMeshAssets;
  dispose: () => void;
} {
  const shortShaft = new THREE.CylinderGeometry(shaftRadius, shaftRadius, 0.16, 12, 4);
  shortShaft.translate(0, 0.08, 0);
  const tipCone = new THREE.ConeGeometry(0.03, 0.9717, 6);
  tipCone.translate(0, 0.16 + 0.9717 * 0.5, 0);

  const sPos = shortShaft.getAttribute('position');
  const tPos = tipCone.getAttribute('position');
  const pos = new Float32Array((sPos.count + tPos.count) * 3);
  for (let i = 0; i < sPos.count; i++) {
    pos[i * 3 + 0] = sPos.getX(i);
    pos[i * 3 + 1] = sPos.getY(i);
    pos[i * 3 + 2] = sPos.getZ(i);
  }
  for (let i = 0; i < tPos.count; i++) {
    const o = (sPos.count + i) * 3;
    pos[o + 0] = tPos.getX(i);
    pos[o + 1] = tPos.getY(i);
    pos[o + 2] = tPos.getZ(i);
  }
  shortShaft.dispose();
  tipCone.dispose();

  const headGeo = new THREE.BufferGeometry();
  headGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  headGeo.computeVertexNormals();

  const pommelGeo = new THREE.ConeGeometry(0.04, 0.305, 6);
  pommelGeo.rotateX(Math.PI);
  pommelGeo.translate(0, 0.1525, 0);

  const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff });
  const pommelMat = new THREE.MeshStandardMaterial({ color: 0xffffff });

  return {
    assets: {
      headGeometry: headGeo,
      headMaterial: headMat,
      pommelGeometry: pommelGeo,
      pommelMaterial: pommelMat,
    },
    dispose: () => {
      headGeo.dispose();
      pommelGeo.dispose();
      headMat.dispose();
      pommelMat.dispose();
    },
  };
}

async function loadProductionCharacterForTest(): Promise<{
  model: CharacterModelHandle;
  dispose: () => void;
}> {
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions([EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization])
    .registerDependencies({
      'meshopt.encoder': MeshoptDecoder,
      'meshopt.decoder': MeshoptDecoder,
    });

  const [charDoc, headDoc, pomDoc] = await Promise.all([
    io.read('public/models/thiet-thuong.glb'),
    io.read('public/models/weapon-head.glb'),
    io.read('public/models/weapon-pommel.glb'),
  ]);

  const nodes = charDoc.getRoot().listNodes();
  const boneMap = {} as Record<string, THREE.Bone>;
  for (const n of nodes) {
    if (n.getMesh()) continue;
    const b = new THREE.Bone();
    b.name = n.getName();
    b.position.fromArray(n.getTranslation());
    b.quaternion.fromArray(n.getRotation());
    b.scale.fromArray(n.getScale());
    boneMap[b.name] = b;
  }
  for (const n of nodes) {
    if (n.getMesh()) continue;
    const b = boneMap[n.getName()]!;
    for (const ch of n.listChildren()) {
      const cb = boneMap[ch.getName()];
      if (cb) b.add(cb);
    }
  }

  const orderedBones = BONE_NAMES.map((name) => boneMap[name]!);
  const skeleton = new THREE.Skeleton(orderedBones);
  const rootBone = boneMap.hips!;
  rootBone.updateMatrixWorld(true);
  skeleton.calculateInverses();

  const charPrim = charDoc.getRoot().listMeshes()[0]!.listPrimitives()[0]!;
  const charGeo = new THREE.BufferGeometry();
  charGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array(charPrim.getAttribute('POSITION')!.getArray()), 3)
  );
  charGeo.setAttribute(
    'skinIndex',
    new THREE.BufferAttribute(new Uint16Array(charPrim.getAttribute('JOINTS_0')!.getArray()), 4)
  );
  charGeo.setAttribute(
    'skinWeight',
    new THREE.BufferAttribute(new Float32Array(charPrim.getAttribute('WEIGHTS_0')!.getArray()), 4)
  );
  const charMat = new THREE.MeshStandardMaterial();
  const skinnedBody = new THREE.SkinnedMesh(charGeo, charMat);
  skinnedBody.bind(skeleton, new THREE.Matrix4());

  const headPrim = headDoc.getRoot().listMeshes()[0]!.listPrimitives()[0]!;
  const headGeo = new THREE.BufferGeometry();
  headGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array(headPrim.getAttribute('POSITION')!.getArray()), 3)
  );

  const pomPrim = pomDoc.getRoot().listMeshes()[0]!.listPrimitives()[0]!;
  const pomGeo = new THREE.BufferGeometry();
  pomGeo.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array(pomPrim.getAttribute('POSITION')!.getArray()), 3)
  );

  const headMat = new THREE.MeshStandardMaterial();
  const pomMat = new THREE.MeshStandardMaterial();
  const textures = createDummyTextureBundle();
  const assets: WeaponMeshAssets = {
    headGeometry: headGeo,
    headMaterial: headMat,
    pommelGeometry: pomGeo,
    pommelMaterial: pomMat,
  };

  const rig = buildCharacterRigFromSkeleton(skeleton, rootBone);
  const group = new THREE.Group();
  group.add(rootBone);
  group.add(skinnedBody);

  const weapon = createLongNguyetKich(rig, textures, assets, { showEdgeDebug: false });
  calibrateHandGripAnchorsFromMesh(rig, skinnedBody, weapon.shaftRadius);
  const backWeapons = createBackWeaponArray(rig, textures, assets, 'azure');

  const nodeFsId = 'node:fs';
  const nodeFs = (await import(/* @vite-ignore */ nodeFsId)) as {
    existsSync(p: string): boolean;
    readFileSync(p: string, enc: string): string;
  };
  const defaultPhongLoiSourceClips: Partial<
    Record<PhongLoiSourceClipName, ParsedRetargetedClipBundle>
  > = {};
  for (const srcName of [
    'stance_charge',
    'dash_stab',
    'spin_slash',
    'low_sweep',
    'jump_attack',
    'back_flip',
  ] as const) {
    const p = `public/anims/${srcName}.json`;
    if (nodeFs.existsSync(p)) {
      const json = JSON.parse(nodeFs.readFileSync(p, 'utf8')) as Record<string, unknown>;
      defaultPhongLoiSourceClips[srcName] = parseRetargetedClipBundle(json, true);
    }
  }

  const model: CharacterModelHandle = {
    group,
    variant: 'azure',
    rig,
    weapon,
    backWeapons,
    weaponTip: weapon.weaponTip,
    defaultPhongLoiSourceClips,
    stats: {
      drawCalls: 9,
      solidDrawCalls: 9,
      outlineDrawCalls: 0,
      triangles: 78000,
      solidTriangles: 78000,
      outlineTriangles: 0,
      boneCount: BONE_NAMES.length,
      generationMs: 10,
    },
    dispose: () => {},
  };

  return {
    model,
    dispose: () => {
      weapon.dispose();
      backWeapons.dispose();
      charGeo.dispose();
      charMat.dispose();
      headGeo.dispose();
      headMat.dispose();
      pomGeo.dispose();
      pomMat.dispose();
      textures.dispose();
    },
  };
}

describe('Character skeleton, weapons & animation controller', () => {
  it('HIT_MARKERS imports exact hit ticks from src/sim/skills.ts', () => {
    expect(HIT_MARKERS.normal).toEqual(NORMAL_SKILL.hits.map((h) => h.tick));
    expect(HIT_MARKERS.phongLoi).toEqual(PHONG_LOI_SKILL.hits.map((h) => h.tick));
    expect(ANIM_TICK_LENGTHS.normal).toBe(NORMAL_SKILL.duration);
    // 16v: the Phong Lôi clip keeps 150 ticks of body motion; the 96-tick cast cuts its tail.
    expect(ANIM_TICK_LENGTHS.phongLoi).toBe(150);
  });

  it('creates complete skeleton with all 33 required hierarchical bones', () => {
    const rig = createCharacterRig();
    expect(rig.bones.length).toBe(BONE_NAMES.length);
    expect(rig.skeleton.bones.length).toBe(BONE_NAMES.length);

    for (const name of BONE_NAMES) {
      expect(rig.boneMap).toHaveProperty(name);
    }

    expect(rig.boneMap.weapon.parent).toBe(rig.boneMap.hand_R);
    expect(rig.boneMap.back_weapons.parent).toBe(rig.boneMap.chest);
    expect(rig.boneMap.head.parent).toBe(rig.boneMap.neck);
    expect(rig.boneMap.skirt_front.parent).toBe(rig.boneMap.hips);
    expect(rig.boneMap.skirt_back.parent).toBe(rig.boneMap.hips);
    expect(GRIP_RIGHT_LOCAL_Y - GRIP_LEFT_LOCAL_Y).toBeCloseTo(0.45, 4);
    expect(WEAPON_LEFT_GRIP_LOCAL_Y).toBe(GRIP_LEFT_LOCAL_Y);
    expect(BLADE_EDGE_LOCAL.toArray()).toEqual([-1, 0, 0]);
  });

  it('builds 2.40m Long Nguyệt Kích with clearcoat shaft, edge debug arrow flag, and outward back halberd blades', () => {
    const rig = createCharacterRig();
    const textures = createDummyTextureBundle();
    const expectedShaftRadius = 0.0204;
    const { assets, dispose: disposeAssets } =
      createRepresentativeWeaponAssets(expectedShaftRadius);

    expect(shouldShowBladeEdgeDebug('?debug=1&edge=1')).toBe(true);
    expect(shouldShowBladeEdgeDebug('?edge=1')).toBe(true);
    expect(shouldShowBladeEdgeDebug('?debug=1')).toBe(false);
    expect(shouldShowBladeEdgeDebug('?debug=0&edge=1')).toBe(false);

    const mainWeapon = createLongNguyetKich(rig, textures, assets, { showEdgeDebug: true });
    expect(mainWeapon.weaponGroup.getObjectByName('blade-edge-debug')).toBeDefined();

    const shaftMesh = mainWeapon.weaponGroup.getObjectByName('weapon-shaft') as THREE.Mesh;
    expect(shaftMesh).toBeDefined();
    const shaftMat = shaftMesh.material as THREE.MeshPhysicalMaterial;
    expect(shaftMat.isMeshPhysicalMaterial).toBe(true);
    expect(shaftMat.clearcoat).toBeGreaterThan(0.5);

    const shaftBox = new THREE.Box3().setFromObject(shaftMesh);
    const measuredShaftRadius = (shaftBox.max.x - shaftBox.min.x) * 0.5;
    expect(measuredShaftRadius).toBeCloseTo(expectedShaftRadius, 3);

    const headMesh = mainWeapon.weaponGroup.getObjectByName('weapon-head') as THREE.Mesh;
    expect(headMesh.scale.x).toBeCloseTo(1.35, 3);
    const expectedRepTipY = 1.76 + 1.1317 * 0.35;
    const box = new THREE.Box3().setFromObject(mainWeapon.weaponGroup);
    expect(box.max.y - box.min.y).toBeCloseTo(2.4 + 1.1317 * 0.35, 2);
    expect(mainWeapon.weaponTip.position.y).toBeCloseTo(expectedRepTipY, 2);
    expect(mainWeapon.weaponGroup.parent).toBe(rig.boneMap.weapon);

    const backWeapons = createBackWeaponArray(rig, textures, assets, 'azure');
    expect(backWeapons.backGroup.parent).toBe(rig.boneMap.back_weapons);
    expect(backWeapons.backGroup.getObjectByName('back-weapon-harness')).toBeDefined();
    const backHeads = backWeapons.backGroup.getObjectByName(
      'back-weapon-heads'
    ) as THREE.InstancedMesh;
    expect(backHeads).toBeDefined();
    expect(backHeads.isInstancedMesh).toBe(true);
    expect(backHeads.count).toBe(4);

    // Verify miniature back head height scale ~0.45m and BLADE_EDGE_LOCAL points outward
    const mat4 = new THREE.Matrix4();
    const posV = new THREE.Vector3();
    const quatV = new THREE.Quaternion();
    const scaleV = new THREE.Vector3();
    for (let idx = 0; idx < 4; idx++) {
      backHeads.getMatrixAt(idx, mat4);
      mat4.decompose(posV, quatV, scaleV);
      if (idx === 0) {
        expect(scaleV.y * 1.1317).toBeCloseTo(0.45, 2);
      }
      const edgeDir = BLADE_EDGE_LOCAL.clone().applyQuaternion(quatV);
      // Left back slots (idx 0, 2) have xBase < 0 so edge points -X; right slots (1, 3) have +X
      if (idx === 0 || idx === 2) {
        expect(edgeDir.x).toBeLessThan(-0.7);
      } else {
        expect(edgeDir.x).toBeGreaterThan(0.7);
      }
    }

    expect(mainWeapon.meshes.length + backWeapons.meshes.length).toBeLessThanOrEqual(8);

    const backBox = new THREE.Box3().setFromObject(backWeapons.backGroup);
    expect(backBox.max.y - backBox.min.y).toBeGreaterThan(0.8);
    expect(backBox.max.x - backBox.min.x).toBeGreaterThan(0.7);

    mainWeapon.dispose();
    backWeapons.dispose();
    disposeAssets();
    textures.dispose();
  });

  it('builds valid merged skinned geometries and animates play/setTick/cut on adapted skeleton', () => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0.2, 0),
    ]);
    const tube = createTaperedTubeGeometry(curve, 3, 5, () => ({ rx: 0.01, ry: 0.01 }));
    assignBoneWeights(tube, 'weapon');
    const merged = mergeSkinnedGeometries([tube]);
    expect(merged.getAttribute('skinIndex')).toBeDefined();
    expect(merged.getAttribute('skinWeight')).toBeDefined();
    tube.dispose();
    merged.dispose();

    const rig = createCharacterRig();
    rig.boneMap.hips.position.y = 0.785;
    const adaptedRig = buildCharacterRigFromSkeleton(rig.skeleton, rig.rootBone);
    expect(adaptedRig.restPose.hips.position.y).toBeCloseTo(0.785, 3);

    const textures = createDummyTextureBundle();
    const { assets, dispose: disposeAssets } = createRepresentativeWeaponAssets();
    const weapon = createLongNguyetKich(adaptedRig, textures, assets);
    const backWeapons = createBackWeaponArray(adaptedRig, textures, assets, 'azure');

    const group = new THREE.Group();
    group.add(adaptedRig.rootBone);
    const model: CharacterModelHandle = {
      group,
      variant: 'azure',
      rig: adaptedRig,
      weapon,
      backWeapons,
      weaponTip: weapon.weaponTip,
      stats: {
        drawCalls: 9,
        solidDrawCalls: 9,
        outlineDrawCalls: 0,
        triangles: 78000,
        solidTriangles: 78000,
        outlineTriangles: 0,
        boneCount: BONE_NAMES.length,
        generationMs: 50,
      },
      dispose: () => {},
    };

    const ctrl = createCharacterAnimController(model);
    expect(ctrl.currentAnim).toBe('idle');
    ctrl.play('phongLoi', 61);
    expect(ctrl.currentAnim).toBe('phongLoi');
    expect(ctrl.currentTick).toBe(61);
    const jumpHipsY = adaptedRig.boneMap.hips.position.y;
    const jumpHipsZ = adaptedRig.boneMap.hips.position.z;
    expect(jumpHipsY).toBeGreaterThan(1.4);
    expect(jumpHipsZ).toBeGreaterThan(0.35);

    // Cut mid-leap into 'run': upper/lower anim switches immediately, while hips offset decays smoothly over 4 ticks
    ctrl.cut('run');
    expect(ctrl.currentAnim).toBe('run');
    expect(ctrl.currentTick).toBe(0);
    expect(adaptedRig.boneMap.hips.position.y).toBeCloseTo(jumpHipsY, 3);
    expect(adaptedRig.boneMap.hips.position.z).toBeCloseTo(jumpHipsZ, 3);

    for (let t = 1; t <= CUT_OFFSET_RECOVERY_TICKS; t++) {
      ctrl.update(1 / 60);
    }
    expect(adaptedRig.boneMap.hips.position.y).toBeLessThan(0.82);
    expect(adaptedRig.boneMap.hips.position.y).toBeGreaterThan(0.68);
    expect(adaptedRig.boneMap.hips.position.z).toBeCloseTo(adaptedRig.restPose.hips.position.z, 3);

    ctrl.dispose();
    weapon.dispose();
    backWeapons.dispose();
    disposeAssets();
    textures.dispose();
  });

  it('keeps BOTH palms at shaftRadius ± 1.5cm across 20 time samples on ALL 7 anims and points BLADE_EDGE_LOCAL into slashes/outward', async () => {
    const { model, dispose } = await loadProductionCharacterForTest();
    const ctrl = createCharacterAnimController(model);

    const shaftR = model.rig.shaftRadius;
    expect(shaftR).toBeGreaterThan(0.015);
    expect(shaftR).toBeLessThan(0.030);

    const offsetL = getLeftHandGripOffset(model.rig);
    const offsetR = getRightHandGripOffset(model.rig);
    // Calibrated wrist-to-palm hollow offset (~2.7cm inside closed fist between wrist & knuckles).
    expect(offsetL.length()).toBeGreaterThan(0.018);
    expect(offsetR.length()).toBeGreaterThan(0.018);
    expect(offsetL.length()).toBeLessThan(0.055);
    expect(offsetR.length()).toBeLessThan(0.055);

    const anims = ['idle', 'run', 'normal', 'phongLoi', 'hit', 'death', 'victory'] as const;
    const SAMPLES_PER_ANIM = 20;

    let minLeftCm = Infinity;
    let maxLeftCm = -Infinity;
    let minRightCm = Infinity;
    let maxRightCm = -Infinity;
    let maxGripErrCm = 0;

    const perAnimSummary: string[] = [];

    for (const anim of anims) {
      const totalTicks = ANIM_TICK_LENGTHS[anim];
      let aMinL = Infinity;
      let aMaxL = -Infinity;
      let aMinR = Infinity;
      let aMaxR = -Infinity;

      for (let s = 0; s < SAMPLES_PER_ANIM; s++) {
        const tick = (s / (SAMPLES_PER_ANIM - 1)) * (totalTicks - 0.01);
        ctrl.play(anim, tick);
        const m = ctrl.measureGrip();

        const lCm = m.leftPalmToShaftDist * 100;
        const rCm = m.rightPalmToShaftDist * 100;
        minLeftCm = Math.min(minLeftCm, lCm);
        maxLeftCm = Math.max(maxLeftCm, lCm);
        minRightCm = Math.min(minRightCm, rCm);
        maxRightCm = Math.max(maxRightCm, rCm);
        aMinL = Math.min(aMinL, lCm);
        aMaxL = Math.max(aMaxL, lCm);
        aMinR = Math.min(aMinR, rCm);
        aMaxR = Math.max(aMaxR, rCm);
        maxGripErrCm = Math.max(
          maxGripErrCm,
          m.leftGripPosError * 100,
          m.rightGripPosError * 100
        );

        expect(m.gripSeparation).toBeCloseTo(0.45, 3);
        expect(
          Math.abs(m.leftPalmToShaftDist - shaftR),
          `${anim}@${tick.toFixed(1)} left palm dist ${(lCm).toFixed(2)}cm vs shaftR ${(shaftR * 100).toFixed(2)}cm`
        ).toBeLessThanOrEqual(0.015);
        expect(
          Math.abs(m.rightPalmToShaftDist - shaftR),
          `${anim}@${tick.toFixed(1)} right palm dist ${(rCm).toFixed(2)}cm vs shaftR ${(shaftR * 100).toFixed(2)}cm`
        ).toBeLessThanOrEqual(0.015);
      }

      perAnimSummary.push(
        `${anim}: L=[${aMinL.toFixed(2)}..${aMaxL.toFixed(2)}cm] R=[${aMinR.toFixed(2)}..${aMaxR.toFixed(2)}cm]`
      );
    }

    console.log(
      `[Grip Measure] shaftRadius=${(shaftR * 100).toFixed(2)}cm (allowed: ${((shaftR - 0.015) * 100).toFixed(2)}..${((shaftR + 0.015) * 100).toFixed(2)}cm) | ` +
        `LEFT min/max=${minLeftCm.toFixed(3)}/${maxLeftCm.toFixed(3)}cm | ` +
        `RIGHT min/max=${minRightCm.toFixed(3)}/${maxRightCm.toFixed(3)}cm | ` +
        `maxGripPosErr=${maxGripErrCm.toFixed(3)}cm`
    );
    console.log(`[Grip Per-Anim] ${perAnimSummary.join(' ; ')}`);

    // Verify blade sharp edge (BLADE_EDGE_LOCAL = -X) orientation in idle, run, phongLoi 36/48/66
    const edgeWorld = new THREE.Vector3();
    const headWorld = new THREE.Vector3();
    const chestWorld = new THREE.Vector3();
    const tipWorld = new THREE.Vector3();
    const pommelWorld = new THREE.Vector3();

    const checkEdgeNotFacingChest = (anim: (typeof anims)[number], tick: number) => {
      ctrl.play(anim, tick);
      model.group.updateMatrixWorld(true);
      edgeWorld.copy(BLADE_EDGE_LOCAL).transformDirection(model.rig.boneMap.weapon.matrixWorld);
      headWorld.set(0, 1.38, 0).applyMatrix4(model.rig.boneMap.weapon.matrixWorld);
      model.rig.boneMap.chest.getWorldPosition(chestWorld);
      const toBody = chestWorld.clone().sub(headWorld).normalize();
      expect(
        edgeWorld.dot(toBody),
        `${anim}@${tick} sharp edge must NOT point toward torso`
      ).toBeLessThan(0.1);
      expect(edgeWorld.z, `${anim}@${tick} sharp edge points forward`).toBeGreaterThan(0.3);
    };

    checkEdgeNotFacingChest('idle', 0);
    checkEdgeNotFacingChest('idle', 60);
    for (const runTick of [0, 4, 9, 14]) {
      checkEdgeNotFacingChest('run', runTick);
      tipWorld.set(0, 1.76, 0).applyMatrix4(model.rig.boneMap.weapon.matrixWorld);
      pommelWorld.set(0, -0.64, 0).applyMatrix4(model.rig.boneMap.weapon.matrixWorld);
      expect(tipWorld.z, `run@${runTick} tip forward of pommel`).toBeGreaterThan(pommelWorld.z + 0.8);
    }

    // Verify sharp blade edge stays away from chest at idle/run and faces downward at phongLoi slam tick 66
    ctrl.setSkillTarget(2.8);
    ctrl.play('phongLoi', 66);
    model.group.updateMatrixWorld(true);
    edgeWorld.copy(BLADE_EDGE_LOCAL).transformDirection(model.rig.boneMap.weapon.matrixWorld);
    expect(edgeWorld.y).toBeLessThan(-0.35);

    ctrl.dispose();
    dispose();
  });

  it('retargets Mixamo FBX (sample + real public/anims/*.json), removes root motion, preserves vertical hips, and keeps 2-hand IK locked', async () => {
    interface RetargetModule {
      loadTargetRigFromGlb(glbPath: string): Promise<unknown>;
      createSampleMixamoAsciiFbx(): ArrayBuffer;
      validateRetargetedClipMotion(
        clip: THREE.AnimationClip,
        opts?: { minLegRangeDeg?: number; minAnyBoneRangeDeg?: number }
      ): { legRangesDeg: Record<string, number> };
      retargetMixamoFbxBuffer(
        fbxBuffer: ArrayBuffer,
        targetRig: unknown,
        opts: { name: string; fps: number }
      ): {
        clip: Record<string, unknown>;
        meta: {
          rootMotionRemoved: boolean;
          hipsVerticalPreserved: boolean;
          mappedBones: string[];
          legRangesDeg?: Record<string, number>;
        };
      };
    }
    const retargetPath = '../../../../tools/retarget-mixamo.mjs';
    const retargetMod = (await import(/* @vite-ignore */ retargetPath)) as RetargetModule;
    const nodeFsId = 'node:fs';
    const fs = (await import(/* @vite-ignore */ nodeFsId)) as {
      existsSync(p: string): boolean;
      readFileSync(p: string, enc: string): string;
    };

    const targetRig = await retargetMod.loadTargetRigFromGlb('public/models/thiet-thuong.glb');
    const sampleBuf = retargetMod.createSampleMixamoAsciiFbx();
    const retargeted = retargetMod.retargetMixamoFbxBuffer(sampleBuf, targetRig, {
      name: 'sample_run',
      fps: 30,
    });

    expect(retargeted.meta.rootMotionRemoved).toBe(true);
    expect(retargeted.meta.hipsVerticalPreserved).toBe(true);
    expect(retargeted.meta.mappedBones.length).toBeGreaterThanOrEqual(19);
    for (const legBone of ['thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R']) {
      expect(retargeted.meta.legRangesDeg?.[legBone] ?? 0, `sample leg ${legBone} > 15°`).toBeGreaterThan(15);
    }

    // Verify frozen-clip validation rejects static leg tracks (> 15° requirement)
    const frozenClip = new THREE.AnimationClip('frozen_run', 0.3, [
      new THREE.QuaternionKeyframeTrack('thigh_L.quaternion', [0, 0.15, 0.3], [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
    ]);
    expect(() => retargetMod.validateRetargetedClipMotion(frozenClip)).toThrow();

    const parsedSample = parseRetargetedClipJson(retargeted);
    const { model, dispose } = await loadProductionCharacterForTest();
    const ctrl = createCharacterAnimController(model, {
      overrideClips: { run: parsedSample },
    });

    const restHipX = model.rig.restPose.hips.position.x;
    const restHipZ = model.rig.restPose.hips.position.z;
    let minHipY = Infinity;
    let maxHipY = -Infinity;
    const shaftR = model.rig.shaftRadius;

    for (let s = 0; s < 20; s++) {
      const tick = (s / 19) * 23;
      ctrl.play('run', tick);
      model.group.updateMatrixWorld(true);

      // Root motion X/Z removed; vertical hips bounce preserved
      expect(model.rig.boneMap.hips.position.x).toBeCloseTo(restHipX, 4);
      expect(model.rig.boneMap.hips.position.z).toBeCloseTo(restHipZ, 4);
      minHipY = Math.min(minHipY, model.rig.boneMap.hips.position.y);
      maxHipY = Math.max(maxHipY, model.rig.boneMap.hips.position.y);

      // Even though sample Mixamo FBX swings arms 70 deg, 2-hand IK weapon layer keeps both palms on shaft
      const m = ctrl.measureGrip();
      expect(Math.abs(m.leftPalmToShaftDist - shaftR)).toBeLessThanOrEqual(0.015);
      expect(Math.abs(m.rightPalmToShaftDist - shaftR)).toBeLessThanOrEqual(0.015);
    }
    expect(maxHipY - minHipY).toBeGreaterThan(0.03);

    // Also verify ALL 4 real retargeted Mixamo JSONs in public/anims/ + phongLoi metrics
    const requiredJson = ['idle', 'run', 'normal', 'victory'] as const;
    if (requiredJson.every((n) => fs.existsSync(`public/anims/${n}.json`))) {
      for (const n of requiredJson) {
        const j = JSON.parse(fs.readFileSync(`public/anims/${n}.json`, 'utf8'));
        ctrl.setOverrideClip(n, parseRetargetedClipJson(j, n !== 'normal'));
      }

      let mMinL = Infinity;
      let mMaxL = -Infinity;
      let mMinR = Infinity;
      let mMaxR = -Infinity;
      let mMaxErr = 0;

      const measureClipGripAndSafety = (animName: (typeof requiredJson)[number] | 'phongLoi') => {
        const len = ctrl.getTickLength(animName);
        let aMinL = Infinity;
        let aMaxL = -Infinity;
        let aMinR = Infinity;
        let aMaxR = -Infinity;
        let minBladeY = Infinity;
        const tipV = new THREE.Vector3();
        const bladeBaseV = new THREE.Vector3();

        for (let t = 0; t <= len; t++) {
          const sampleT = animName === 'idle' || animName === 'run' ? Math.min(t, len - 0.05) : t;
          if (t === 0) ctrl.play(animName, sampleT);
          else ctrl.setTick(sampleT);
          model.group.updateMatrixWorld(true);
          const m = ctrl.measureGrip();
          const lCm = m.leftPalmToShaftDist * 100;
          const rCm = m.rightPalmToShaftDist * 100;
          mMinL = Math.min(mMinL, lCm);
          mMaxL = Math.max(mMaxL, lCm);
          mMinR = Math.min(mMinR, rCm);
          mMaxR = Math.max(mMaxR, rCm);
          aMinL = Math.min(aMinL, lCm);
          aMaxL = Math.max(aMaxL, lCm);
          aMinR = Math.min(aMinR, rCm);
          aMaxR = Math.max(aMaxR, rCm);
          mMaxErr = Math.max(mMaxErr, m.leftGripPosError * 100, m.rightGripPosError * 100);

          expect(m.gripSeparation).toBeCloseTo(0.45, 3);
          expect(
            Math.abs(m.leftPalmToShaftDist - shaftR),
            `${animName}@${t} left palm ${(lCm).toFixed(2)}cm vs ${(shaftR * 100).toFixed(2)}cm`
          ).toBeLessThanOrEqual(0.015);
          expect(
            Math.abs(m.rightPalmToShaftDist - shaftR),
            `${animName}@${t} right palm ${(rCm).toFixed(2)}cm vs ${(shaftR * 100).toFixed(2)}cm`
          ).toBeLessThanOrEqual(0.015);

          tipV.set(0, 1.76, 0).applyMatrix4(model.rig.boneMap.weapon.matrixWorld);
          bladeBaseV.set(0, 0.72, 0).applyMatrix4(model.rig.boneMap.weapon.matrixWorld);
          minBladeY = Math.min(minBladeY, tipV.y, bladeBaseV.y);
          expect(minBladeY, `${animName}@${t} blade below -5cm ground limit`).toBeGreaterThanOrEqual(-0.05);
        }
        return `${animName}: L=[${aMinL.toFixed(2)}..${aMaxL.toFixed(2)}cm] R=[${aMinR.toFixed(2)}..${aMaxR.toFixed(2)}cm] minBladeY=${minBladeY.toFixed(3)}m`;
      };

      const mixamoSummaries = [
        measureClipGripAndSafety('idle'),
        measureClipGripAndSafety('run'),
        measureClipGripAndSafety('normal'),
        measureClipGripAndSafety('victory'),
        measureClipGripAndSafety('phongLoi'),
      ];
      console.log(
        `[04b-2 Grip Mixamo+PhongLoi] L=${mMinL.toFixed(3)}..${mMaxL.toFixed(3)}cm | R=${mMinR.toFixed(3)}..${mMaxR.toFixed(3)}cm | maxErr=${mMaxErr.toFixed(3)}cm`
      );
      console.log(`[04b-2 Grip Per-Clip] ${mixamoSummaries.join(' ; ')}`);

      // Measure tip speed peaks around normal (tick 24) and phongLoi ([30, 36, 42, 48, 54, 66])
      const sampleTipSpeeds = (animName: 'normal' | 'phongLoi') => {
        const len = ctrl.getTickLength(animName);
        const tips: THREE.Vector3[] = [];
        for (let t = 0; t <= len; t++) {
          ctrl.play(animName, t);
          model.group.updateMatrixWorld(true);
          const tip = new THREE.Vector3();
          model.weaponTip.getWorldPosition(tip);
          tips.push(tip);
        }
        const speeds: number[] = [0];
        for (let t = 1; t < len; t++) {
          speeds.push(tips[t + 1]!.distanceTo(tips[t - 1]!) * 30);
        }
        speeds.push(0);
        return { tips, speeds };
      };

      const findPeakNear = (speeds: number[], marker: number, window = 3) => {
        let bestT = marker;
        let bestV = -1;
        for (let t = Math.max(1, marker - window); t <= Math.min(speeds.length - 2, marker + window); t++) {
          if (speeds[t]! > bestV) {
            bestV = speeds[t]!;
            bestT = t;
          }
        }
        return { bestT, bestV };
      };

      const normalTrace = sampleTipSpeeds('normal');
      const normalPeak = findPeakNear(normalTrace.speeds, HIT_MARKERS.normal[0]!, 4);
      console.log(
        `[04b-2 Normal Peak] marker=${HIT_MARKERS.normal[0]} -> peakTick=${normalPeak.bestT} (diff=${normalPeak.bestT - HIT_MARKERS.normal[0]!}, speed=${normalPeak.bestV.toFixed(2)}m/s, tipZ=${normalTrace.tips[HIT_MARKERS.normal[0]!]!.z.toFixed(2)}m)`
      );
      expect(Math.abs(normalPeak.bestT - HIT_MARKERS.normal[0]!)).toBeLessThanOrEqual(1);
      expect(normalTrace.tips[HIT_MARKERS.normal[0]!]!.z).toBeGreaterThan(0.9);

      // Verify 4-tick cut recovery from phongLoi tick 61 (high leap + forward lunge) into Mixamo 'run'
      ctrl.play('phongLoi', 61);
      const preCutY = model.rig.boneMap.hips.position.y;
      const preCutZ = model.rig.boneMap.hips.position.z;
      expect(preCutY).toBeGreaterThan(2.0);
      expect(preCutZ).toBeGreaterThan(1.5);
      ctrl.cut('run');
      expect(ctrl.currentAnim).toBe('run');
      expect(model.rig.boneMap.hips.position.y).toBeCloseTo(preCutY, 3);
      expect(model.rig.boneMap.hips.position.z).toBeCloseTo(preCutZ, 3);
      for (let t = 0; t < CUT_OFFSET_RECOVERY_TICKS; t++) {
        ctrl.update(1 / 60);
      }
      expect(model.rig.boneMap.hips.position.z).toBeCloseTo(restHipZ, 3);
      expect(model.rig.boneMap.hips.position.y).toBeLessThan(0.82);
    }

    ctrl.dispose();
    dispose();
  });

  it('keeps idle upright, stabilizes run upper torso, and satisfies phongLoi target/dash/jump/grip rules', async () => {
    const nodeFsId = 'node:fs';
    const fs = (await import(/* @vite-ignore */ nodeFsId)) as {
      existsSync(p: string): boolean;
      readFileSync(p: string, enc: string): string;
    };
    const { model, dispose } = await loadProductionCharacterForTest();
    const ctrl = createCharacterAnimController(model);
    const requiredJson = ['idle', 'run', 'normal', 'victory'] as const;
    for (const n of requiredJson) {
      if (fs.existsSync(`public/anims/${n}.json`)) {
        const j = JSON.parse(fs.readFileSync(`public/anims/${n}.json`, 'utf8'));
        ctrl.setOverrideClip(n, parseRetargetedClipJson(j, n !== 'normal'));
      }
    }

    const bm = model.rig.boneMap;
    const shaftR = model.rig.shaftRadius;

    // 1. Idle upright posture
    const idleLen = ctrl.getTickLength('idle');
    const idleHipsRef = new THREE.Vector3();
    let maxIdleHnDeg = 0;
    let maxIdleNhDeg = 0;
    let maxIdleShoulderDy = 0;
    for (let t = 0; t < idleLen; t++) {
      if (t === 0) ctrl.play('idle', 0);
      else ctrl.setTick(t);
      model.group.updateMatrixWorld(true);
      const h = new THREE.Vector3();
      const n = new THREE.Vector3();
      const hd = new THREE.Vector3();
      const sL = new THREE.Vector3();
      const sR = new THREE.Vector3();
      bm.hips.getWorldPosition(h);
      bm.neck.getWorldPosition(n);
      bm.head.getWorldPosition(hd);
      bm.shoulder_L.getWorldPosition(sL);
      bm.shoulder_R.getWorldPosition(sR);
      if (t === 0) idleHipsRef.copy(h);
      const hn = n.clone().sub(h).normalize();
      const nh = hd.clone().sub(n).normalize();
      maxIdleHnDeg = Math.max(maxIdleHnDeg, THREE.MathUtils.radToDeg(Math.acos(Math.min(1, Math.max(-1, hn.y)))));
      maxIdleNhDeg = Math.max(maxIdleNhDeg, THREE.MathUtils.radToDeg(Math.acos(Math.min(1, Math.max(-1, nh.y)))));
      maxIdleShoulderDy = Math.max(maxIdleShoulderDy, Math.abs(sL.y - sR.y));

      const headFwd = new THREE.Vector3(0, 0, 1).transformDirection(bm.head.matrixWorld);
      const headPitchDeg = THREE.MathUtils.radToDeg(Math.asin(Math.max(-1, Math.min(1, headFwd.y))));
      expect(headPitchDeg, `idle head look pitch at t=${t}`).toBeGreaterThanOrEqual(-5.0);
      expect(headPitchDeg, `idle head look pitch at t=${t}`).toBeLessThanOrEqual(3.0);
    }
    expect(maxIdleHnDeg).toBeLessThanOrEqual(6.0);
    expect(maxIdleNhDeg).toBeLessThanOrEqual(8.0);
    expect(maxIdleShoulderDy).toBeLessThanOrEqual(0.03);

    // 2. Run upper-body stabilization + leg range > 15 deg
    const runJsonData = JSON.parse(fs.readFileSync('public/anims/run.json', 'utf8')) as {
      meta: { legRangesDeg: Record<string, number> };
    };
    for (const legBone of ['thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R']) {
      expect(runJsonData.meta.legRangesDeg[legBone] ?? 0).toBeGreaterThan(15);
    }
    const runLen = ctrl.getTickLength('run');
    const runYaws: number[] = [];
    const runRolls: number[] = [];
    const runLeans: number[] = [];
    for (let t = 0; t <= runLen; t++) {
      const sampleT = t === runLen ? runLen - 0.001 : t;
      if (t === 0) ctrl.play('run', sampleT);
      else ctrl.setTick(sampleT);
      model.group.updateMatrixWorld(true);
      const h = new THREE.Vector3();
      const n = new THREE.Vector3();
      const sL = new THREE.Vector3();
      const sR = new THREE.Vector3();
      bm.hips.getWorldPosition(h);
      bm.neck.getWorldPosition(n);
      bm.shoulder_L.getWorldPosition(sL);
      bm.shoulder_R.getWorldPosition(sR);
      const vSh = sR.clone().sub(sL);
      runYaws.push(THREE.MathUtils.radToDeg(Math.atan2(vSh.z, -vSh.x)));
      runRolls.push(THREE.MathUtils.radToDeg(Math.atan2(vSh.y, Math.hypot(vSh.x, vSh.z))));
      const hn = n.clone().sub(h).normalize();
      runLeans.push(THREE.MathUtils.radToDeg(Math.atan2(hn.z, hn.y)));

      const headFwd = new THREE.Vector3(0, 0, 1).transformDirection(bm.head.matrixWorld);
      const headPitchDeg = THREE.MathUtils.radToDeg(Math.asin(Math.max(-1, Math.min(1, headFwd.y))));
      expect(headPitchDeg, `run head look pitch at t=${sampleT}`).toBeGreaterThanOrEqual(-5.0);
      expect(headPitchDeg, `run head look pitch at t=${sampleT}`).toBeLessThanOrEqual(3.0);
      const headYawDeg = THREE.MathUtils.radToDeg(Math.atan2(headFwd.x, headFwd.z));
      expect(Math.abs(headYawDeg), `run head look yaw at t=${sampleT}`).toBeLessThanOrEqual(3.0);
    }
    expect(Math.max(...runYaws) - Math.min(...runYaws)).toBeLessThanOrEqual(10);
    // Upper body twisted ~25 deg to the character's right (negative yaw) to follow the hip line.
    const runYawMean = runYaws.reduce((a, b) => a + b, 0) / runYaws.length;
    expect(runYawMean).toBeLessThanOrEqual(-20);
    expect(runYawMean).toBeGreaterThanOrEqual(-30);
    expect(Math.max(...runRolls) - Math.min(...runRolls)).toBeLessThanOrEqual(8);
    expect(Math.min(...runLeans)).toBeGreaterThanOrEqual(12);
    expect(Math.max(...runLeans)).toBeLessThanOrEqual(22);

    // 3. Reworked phongLoi choreography (D = 2.8m & target clamping)
    expect(clampSkillTargetDistance(0.5)).toBe(1.2);
    expect(clampSkillTargetDistance(5.0)).toBe(3.2);
    expect(clampSkillTargetDistance(undefined)).toBe(2.8);

    const D = 2.8;
    ctrl.setSkillTarget(D);
    const phongLen = ctrl.getTickLength('phongLoi');
    const pHips: THREE.Vector3[] = [];
    const pTips: THREE.Vector3[] = [];
    const pBases: THREE.Vector3[] = [];
    const pHipsFwdXZ: THREE.Vector2[] = [];
    const pChestTwistDeg: number[] = [];
    const pChestUp: THREE.Vector3[] = [];
    const pShaftDir: THREE.Vector3[] = [];
    for (let t = 0; t <= phongLen; t++) {
      if (t === 0) ctrl.play('phongLoi', 0);
      else ctrl.setTick(t);
      model.group.updateMatrixWorld(true);
      const h = new THREE.Vector3();
      const tip = new THREE.Vector3();
      const base = new THREE.Vector3(0, 0.72, 0).applyMatrix4(bm.weapon.matrixWorld);
      bm.hips.getWorldPosition(h);
      model.weaponTip.getWorldPosition(tip);
      pHips.push(h);
      pTips.push(tip);
      pBases.push(base);

      const hFwd = new THREE.Vector3(0, 0, 1).transformDirection(bm.hips.matrixWorld);
      const cFwd = new THREE.Vector3(0, 0, 1).transformDirection(bm.chest.matrixWorld);
      const hLen = Math.hypot(hFwd.x, hFwd.z) || 1;
      const cLen = Math.hypot(cFwd.x, cFwd.z) || 1;
      const hx = hFwd.x / hLen;
      const hz = hFwd.z / hLen;
      const cx = cFwd.x / cLen;
      const cz = cFwd.z / cLen;
      pHipsFwdXZ.push(new THREE.Vector2(hx, hz));
      pChestTwistDeg.push(THREE.MathUtils.radToDeg(Math.atan2(cx * hz - cz * hx, cx * hx + cz * hz)));
      pChestUp.push(new THREE.Vector3(0, 1, 0).transformDirection(bm.chest.matrixWorld).normalize());
      pShaftDir.push(tip.clone().sub(base).normalize());

      const g = ctrl.measureGrip();
      expect(g.leftPalmToShaftDist).toBeLessThanOrEqual(shaftR + 0.015);
      expect(g.rightPalmToShaftDist).toBeLessThanOrEqual(shaftR + 0.015);
      expect(tip.y).toBeGreaterThanOrEqual(-0.05);
    }

    const distSegXZ = (px: number, pz: number, a: THREE.Vector3, b: THREE.Vector3) => {
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const lenSq = abx * abx + abz * abz;
      const u = lenSq > 1e-10 ? Math.max(0, Math.min(1, ((px - a.x) * abx + (pz - a.z) * abz) / lenSq)) : 0;
      return Math.hypot(px - (a.x + u * abx), pz - (a.z + u * abz));
    };
    for (const hTick of [30, 36, 42, 48, 54]) {
      const minD = Math.min(
        distSegXZ(0, D, pBases[hTick - 1]!, pTips[hTick - 1]!),
        distSegXZ(0, D, pBases[hTick]!, pTips[hTick]!),
        distSegXZ(0, D, pBases[hTick + 1]!, pTips[hTick + 1]!)
      );
      expect(minD, `phongLoi blade->P at hit ${hTick}`).toBeLessThanOrEqual(0.35);
    }
    for (const [t0, t1] of [[24, 31], [33, 37], [39, 43], [43, 49], [49, 55]] as const) {
      const dx = pHips[t1]!.x - pHips[t0]!.x;
      const dz = pHips[t1]!.z - pHips[t0]!.z;
      expect(pHips[t0]!.x * dx + (pHips[t0]!.z - D) * dz).toBeLessThan(0);
      expect(pHips[t1]!.x * dx + (pHips[t1]!.z - D) * dz).toBeGreaterThan(0);
    }
    const peakJumpY = Math.max(...pHips.slice(58, 64).map((h) => h.y));
    expect(peakJumpY - idleHipsRef.y).toBeGreaterThanOrEqual(1.5);
    expect(Math.hypot(pHips[61]!.x, pHips[61]!.z - D)).toBeLessThanOrEqual(0.8);
    for (let t = 125; t <= 150; t++) {
      expect(Math.hypot(pHips[t]!.x - idleHipsRef.x, pHips[t]!.z - idleHipsRef.z)).toBeLessThanOrEqual(0.01);
      expect(Math.abs(pHips[t]!.y - idleHipsRef.y)).toBeLessThanOrEqual(0.01);
    }

    // 04b-6 fluidity & no-spin checks
    for (const [w0, w1] of [[20, 31], [31, 37], [37, 43], [43, 49], [49, 56]] as const) {
      let peakTwist = 0;
      for (let t = w0; t <= w1; t++) {
        peakTwist = Math.max(peakTwist, Math.abs(pChestTwistDeg[t]!));
      }
      expect(peakTwist, `phongLoi torso twist [${w0}..${w1}]`).toBeGreaterThanOrEqual(25);
    }
    for (const hTick of [30, 36, 42, 48, 54]) {
      let shaftRotDeg = 0;
      for (let t = hTick - 3; t <= hTick; t++) {
        const d = Math.max(-1, Math.min(1, pShaftDir[t - 1]!.dot(pShaftDir[t]!)));
        shaftRotDeg += THREE.MathUtils.radToDeg(Math.acos(d));
      }
      expect(shaftRotDeg, `phongLoi shaft rotation [hit-4..hit] at ${hTick}`).toBeGreaterThanOrEqual(60);
    }
    const chestBendDeg = THREE.MathUtils.radToDeg(
      Math.acos(Math.max(-1, Math.min(1, pChestUp[62]!.dot(pChestUp[66]!))))
    );
    expect(chestBendDeg).toBeGreaterThanOrEqual(70);

    let totalTailHipsYawDeg = 0;
    const prevTailQInv = new THREE.Quaternion();
    const dqTailYaw = new THREE.Quaternion();
    const curTailQ = new THREE.Quaternion();
    const prevTailQ = new THREE.Quaternion();
    for (let t = 70; t <= 150; t++) {
      ctrl.play('phongLoi', t);
      model.group.updateMatrixWorld(true);
      bm.hips.getWorldQuaternion(curTailQ);
      if (t > 70) {
        prevTailQInv.copy(prevTailQ).invert();
        dqTailYaw.multiplyQuaternions(curTailQ, prevTailQInv);
        let dy = 2 * Math.atan2(dqTailYaw.y, dqTailYaw.w);
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        totalTailHipsYawDeg += Math.abs(THREE.MathUtils.radToDeg(dy));
      }
      prevTailQ.copy(curTailQ);
    }
    expect(totalTailHipsYawDeg).toBeLessThanOrEqual(45);

    ctrl.dispose();
    dispose();
  });

  it('validates optimized straight spearhead weapon-head.glb budget, dimensions, symmetry, gem emissive, and VFX anchors', async () => {
    const nodeFsId = 'node:fs';
    const fs = (await import(/* @vite-ignore */ nodeFsId)) as {
      statSync(p: string): { size: number };
    };
    const fileSize = fs.statSync('public/models/weapon-head.glb').size;
    expect(fileSize).toBeLessThanOrEqual(800 * 1024);

    await MeshoptDecoder.ready;
    const io = new NodeIO()
      .registerExtensions([EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization])
      .registerDependencies({
        'meshopt.encoder': MeshoptDecoder,
        'meshopt.decoder': MeshoptDecoder,
      });
    const headDoc = await io.read('public/models/weapon-head.glb');
    const headPrim = headDoc.getRoot().listMeshes()[0]!.listPrimitives()[0]!;
    const headMat = headDoc.getRoot().listMaterials()[0]!;
    const tris = headPrim.getIndices()!.getCount() / 3;
    expect(tris).toBeLessThanOrEqual(15000);
    expect(headMat.getEmissiveTexture()).not.toBeNull();

    const pos = headPrim.getAttribute('POSITION')!.getArray();
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let tipXSum = 0;
    let tipZSum = 0;
    let tipN = 0;
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i]!;
      const y = pos[i + 1]!;
      const z = pos[i + 2]!;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    for (let i = 0; i < pos.length; i += 3) {
      if (pos[i + 1]! >= maxY - 0.004) {
        tipXSum += pos[i]!;
        tipZSum += pos[i + 2]!;
        tipN++;
      }
    }

    const headLength = maxY - minY;
    const wingWidth = maxX - minX;
    expect(maxY).toBeGreaterThanOrEqual(0.55);
    expect(maxY).toBeLessThanOrEqual(0.65);
    expect(headLength).toBeGreaterThanOrEqual(0.55);
    expect(headLength).toBeLessThanOrEqual(0.65);
    expect(wingWidth).toBeGreaterThanOrEqual(0.30);
    expect(wingWidth).toBeLessThanOrEqual(0.38);
    expect(Math.abs(minX + maxX)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(minZ + maxZ)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(tipXSum / tipN)).toBeLessThanOrEqual(0.01);
    expect(Math.abs(tipZSum / tipN)).toBeLessThanOrEqual(0.01);

    const { model, dispose } = await loadProductionCharacterForTest();
    const box = new THREE.Box3().setFromObject(model.weapon.weaponGroup);
    expect(box.max.y - box.min.y).toBeCloseTo(2.62, 2);
    expect(model.weaponTip.position.y).toBeCloseTo(WEAPON_TIP_LOCAL_Y, 2);
    expect(WEAPON_BLADE_BASE_LOCAL_Y).toBeGreaterThanOrEqual(1.10);
    expect(WEAPON_BLADE_BASE_LOCAL_Y).toBeLessThan(WEAPON_HEAD_CENTER_LOCAL_Y);
    expect(WEAPON_HEAD_CENTER_LOCAL_Y).toBeLessThan(WEAPON_TIP_LOCAL_Y);
    expect(model.weapon.meshes.length + model.backWeapons.meshes.length).toBeLessThanOrEqual(8);

    const backHeads = model.backWeapons.backGroup.getObjectByName(
      'back-weapon-heads'
    ) as THREE.InstancedMesh;
    expect(backHeads.isInstancedMesh).toBe(true);
    expect(backHeads.count).toBe(4);
    dispose();
  });

  it('verifies all 6 retargeted phongLoi Mixamo JSONs strip arms, extract horizontal root motion, detect key moments, and cover 0..150 time-warp table', async () => {
    const nodeFsId = 'node:fs';
    const fs = (await import(/* @vite-ignore */ nodeFsId)) as {
      existsSync(p: string): boolean;
      readFileSync(p: string, enc: string): string;
    };

    const clipNames: PhongLoiSourceClipName[] = [
      'stance_charge',
      'dash_stab',
      'spin_slash',
      'low_sweep',
      'jump_attack',
      'back_flip',
    ];
    for (const name of clipNames) {
      const p = `public/anims/${name}.json`;
      expect(fs.existsSync(p), `Missing retargeted clip ${p}`).toBe(true);
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as {
        clip: { tracks: { name: string }[] };
        meta: {
          armsStripped: boolean;
          rootMotionRemoved: boolean;
          hipsVerticalPreserved: boolean;
          horizontalRootMotion: { xMeters: number[]; zMeters: number[]; totalPathMeters: number };
          hipsHeightRange: { minY: number; maxY: number };
          keyMoments: {
            maxHandRSpeed: { frame: number; speedMps: number };
            maxHipsYawSpeed: { frame: number; degPerSec: number };
            peakHipY: { frame: number; y: number };
            landing: { frame: number; footY: number } | null;
          };
          legRangesDeg: Record<string, number>;
        };
      };
      expect(parsed.meta.armsStripped).toBe(true);
      expect(parsed.meta.rootMotionRemoved).toBe(true);
      expect(parsed.meta.hipsVerticalPreserved).toBe(true);
      expect(parsed.meta.horizontalRootMotion.xMeters.length).toBeGreaterThan(10);
      expect(parsed.meta.hipsHeightRange.maxY).toBeGreaterThanOrEqual(
        parsed.meta.hipsHeightRange.minY
      );
      expect(
        parsed.clip.tracks.some((tr) => /^(shoulder|upperArm|forearm|hand)_/.test(tr.name))
      ).toBe(false);
      for (const legBone of ['thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R']) {
        expect(parsed.meta.legRangesDeg[legBone] ?? 0, `${name} ${legBone}`).toBeGreaterThan(15);
      }
      if (name === 'jump_attack' || name === 'back_flip') {
        expect(parsed.meta.keyMoments.landing).not.toBeNull();
      }
    }

    expect(PHONG_LOI_TIME_WARP_TABLE[0]?.tickStart).toBe(0);
    expect(PHONG_LOI_TIME_WARP_TABLE[PHONG_LOI_TIME_WARP_TABLE.length - 1]?.tickEnd).toBe(150);
    expect(PHONG_LOI_TIME_WARP_TABLE.some((s) => s.mirror)).toBe(true);
  });
});

describe('9u kiemPhapDashOffset', () => {
  it('dashes 1m past the target by hit 1, holds through hit 2, is back home by tick 75', () => {
    expect(kiemPhapDashOffset(0, 1.3)).toBe(0);
    expect(kiemPhapDashOffset(20, 1.3)).toBe(0);
    expect(kiemPhapDashOffset(33, 1.3)).toBeCloseTo(2.3, 5);
    expect(kiemPhapDashOffset(39, 1.3)).toBeCloseTo(2.3, 5);
    expect(kiemPhapDashOffset(75, 1.3)).toBe(0);
    expect(kiemPhapDashOffset(108, 1.3)).toBe(0);
  });
});

describe('11a thienMaVisualOffset', () => {
  it('stays grounded outside 15..82, arcs to ~1.65m at peak ~45..48, and returns to 0 on cancel', () => {
    expect(thienMaVisualOffset(0, 7)).toEqual({ y: 0, z: 0 });
    expect(thienMaVisualOffset(15, 7)).toEqual({ y: 0, z: 0 });
    const peak47 = thienMaVisualOffset(47, 7);
    expect(peak47.y).toBeCloseTo(THIEN_MA_JUMP_HEIGHT, 1);
    expect(peak47.z).toBeGreaterThan(0);
    expect(thienMaVisualOffset(82, 7).y).toBe(0);
    expect(thienMaVisualOffset(86, 7)).toEqual({ y: 0, z: 0 });
    expect(thienMaVisualOffset(96, 7)).toEqual({ y: 0, z: 0 });
  });
});

describe('10c weapon GLBs, grip modes & scale-invariant hand anchor calibration', () => {
  it('assigns expected GripMode and weapon mounts across all 5 characters', () => {
    expect(getGripMode(getCharacterModelConfig('thietThuong'))).toBe('twoHand');
    expect(getGripMode(getCharacterModelConfig('kiemKhach'))).toBe('oneHand');
    expect(getGripMode(getCharacterModelConfig('cungThu'))).toBe('oneHandL');
    expect(getGripMode(getCharacterModelConfig('ninja'))).toBe('dualHand');
    expect(getGripMode(getCharacterModelConfig('quyenSu'))).toBe('none');
    expect(getGripMode(getCharacterModelConfig('daoKhach'))).toBe('oneHand');
    expect(getGripMode(getCharacterModelConfig('daiPhu'))).toBe('oneHand');

    expect(getCharacterModelConfig('kiemKhach').weapons[0]!.scale).toEqual([1.3, 1.3, 1.3]);
    expect(getCharacterModelConfig('cungThu').weapons[0]!.scale).toEqual([1.3, 1.3, 1.3]);
    expect(getCharacterModelConfig('ninja').weapons[0]!.scale).toEqual([1.3, 1.3, 1.3]);
    expect(getCharacterModelConfig('daoKhach').weapons[0]!.url).toContain('dao-dao-khach.glb');
    expect(getCharacterModelConfig('daiPhu').weapons[0]!.url).toContain('fan-dai-phu.glb');

    const cungCfg = getCharacterModelConfig('cungThu');
    expect(cungCfg.weapons).toHaveLength(1);
    expect(cungCfg.weapons[0]!.hand).toBe('L');
    expect(cungCfg.weapons[0]!.url).toContain('bow-cung-thu.glb');

    const ninjaCfg = getCharacterModelConfig('ninja');
    expect(ninjaCfg.weapons).toHaveLength(2);
    expect(ninjaCfg.weapons.map((w) => w.hand)).toEqual(['R', 'L']);
    expect(ninjaCfg.weapons.every((w) => w.url.includes('sword-ninja.glb'))).toBe(true);
  });

  it('keeps calibrateHandGripAnchorsFromMesh invariant under parent group scale', () => {
    const buildTestRig = (parentScale: number) => {
      const { skeleton, rootBone, boneMap } = createCharacterRig();
      const group = new THREE.Group();
      group.scale.setScalar(parentScale);
      group.add(rootBone);

      const handIdx = skeleton.bones.indexOf(boneMap.hand_L);
      expect(handIdx).toBeGreaterThanOrEqual(0);

      // Compute bind-pose vertices in root/mesh coordinates around hand_L palm (-0.017, -0.05, -0.003).
      group.updateMatrixWorld(true);
      const handMatrix = boneMap.hand_L.matrixWorld.clone();
      const invParent = group.matrixWorld.clone().invert();
      const bindFromHand = invParent.multiply(handMatrix);

      const positions: number[] = [];
      const skinIndices: number[] = [];
      const skinWeights: number[] = [];
      const v = new THREE.Vector3();
      for (let ix = 0; ix < 3; ix++) {
        for (let iy = 0; iy < 3; iy++) {
          for (let iz = 0; iz < 3; iz++) {
            v.set(
              -0.017 + (ix - 1) * 0.012,
              -0.05 + (iy - 1) * 0.015,
              -0.003 + (iz - 1) * 0.012
            ).applyMatrix4(bindFromHand);
            positions.push(v.x, v.y, v.z);
            skinIndices.push(handIdx, 0, 0, 0);
            skinWeights.push(1, 0, 0, 0);
          }
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
      geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));

      const skinned = new THREE.SkinnedMesh(geo, new THREE.MeshBasicMaterial());
      skinned.add(rootBone);
      skinned.bind(skeleton);

      const rig = buildCharacterRigFromSkeleton(skeleton, rootBone);
      group.add(skinned);
      group.updateMatrixWorld(true);
      calibrateHandGripAnchorsFromMesh(rig, skinned);
      return rig.handAnchors.L.gripCenterLocal.clone();
    };

    // Build unscaled vs 1.06x scaled after updating matrixWorld; both must produce identical local anchors.
    const anchor1 = buildTestRig(1.0);
    // For 1.06x, verify anchor matches expected hand_L local space (-0.017, -0.05, -0.003) when bind-pose vertices are unscaled.
    expect(anchor1.x).toBeCloseTo(-0.017, 4);
    expect(anchor1.y).toBeCloseTo(-0.05, 4);
    expect(anchor1.z).toBeCloseTo(-0.003, 4);

    // Also re-run calibrateHandGripAnchorsFromMesh on the SAME rig after scaling the parent group.
    const { skeleton, rootBone, boneMap } = createCharacterRig();
    const group = new THREE.Group();
    group.add(rootBone);
    group.updateMatrixWorld(true);
    const handIdx = skeleton.bones.indexOf(boneMap.hand_L);
    const handWorld = boneMap.hand_L.matrixWorld.clone();
    const positions: number[] = [];
    const skinIndices: number[] = [];
    const skinWeights: number[] = [];
    const v = new THREE.Vector3();
    for (let ix = 0; ix < 3; ix++) {
      for (let iy = 0; iy < 3; iy++) {
        for (let iz = 0; iz < 3; iz++) {
          v.set(
            -0.017 + (ix - 1) * 0.012,
            -0.05 + (iy - 1) * 0.015,
            -0.003 + (iz - 1) * 0.012
          ).applyMatrix4(handWorld);
          positions.push(v.x, v.y, v.z);
          skinIndices.push(handIdx, 0, 0, 0);
          skinWeights.push(1, 0, 0, 0);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
    const skinned = new THREE.SkinnedMesh(geo, new THREE.MeshBasicMaterial());
    skinned.bind(skeleton);
    group.add(skinned);

    const rigUnscaled = buildCharacterRigFromSkeleton(skeleton, rootBone);
    calibrateHandGripAnchorsFromMesh(rigUnscaled, skinned);
    const beforeScale = rigUnscaled.handAnchors.L.gripCenterLocal.clone();

    group.scale.setScalar(1.06);
    group.updateMatrixWorld(true);
    const rigScaled = buildCharacterRigFromSkeleton(skeleton, rootBone);
    calibrateHandGripAnchorsFromMesh(rigScaled, skinned);
    const afterScale = rigScaled.handAnchors.L.gripCenterLocal.clone();

    expect(afterScale.distanceTo(beforeScale)).toBeLessThan(1e-5);
  });

  it('validates optimized 10c weapon GLBs stay within triangle, file size, WebP texture, and origin bounds', async () => {
    const nodeFsId = 'node:fs';
    const fs = (await import(/* @vite-ignore */ nodeFsId)) as {
      statSync(p: string): { size: number };
    };

    await MeshoptDecoder.ready;
    const io = new NodeIO()
      .registerExtensions([EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization])
      .registerDependencies({
        'meshopt.encoder': MeshoptDecoder,
        'meshopt.decoder': MeshoptDecoder,
      });

    const specs = [
      { path: 'public/models/sword-kiem-khach.glb', expectedHeight: 1.46, maxTris: 12000 },
      { path: 'public/models/bow-cung-thu.glb', expectedHeight: 1.26, maxTris: 12000 },
      { path: 'public/models/sword-ninja.glb', expectedHeight: 0.72, maxTris: 12000 },
      { path: 'public/models/dao-dao-khach.glb', expectedHeight: 1.65, maxTris: 20000 },
      { path: 'public/models/fan-dai-phu.glb', expectedHeight: 0.72, maxTris: 20000 },
    ];

    for (const spec of specs) {
      const fileSize = fs.statSync(spec.path).size;
      expect(fileSize).toBeLessThanOrEqual(734_003); // <= 0.7 MiB

      const doc = await io.read(spec.path);
      let tris = 0;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const mesh of doc.getRoot().listMeshes()) {
        for (const prim of mesh.listPrimitives()) {
          const idx = prim.getIndices();
          expect(idx).not.toBeNull();
          tris += idx!.getCount() / 3;
          const pos = prim.getAttribute('POSITION')!.getArray();
          for (let i = 1; i < pos.length; i += 3) {
            const y = pos[i]!;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      expect(tris).toBeLessThanOrEqual(spec.maxTris);
      expect(maxY - minY).toBeCloseTo(spec.expectedHeight, 2);
      expect(minY).toBeLessThan(0);
      expect(maxY).toBeGreaterThan(0);

      const textures = doc.getRoot().listTextures();
      expect(textures.length).toBeGreaterThan(0);
      for (const tex of textures) {
        expect(tex.getMimeType()).toBe('image/webp');
        const size = tex.getSize();
        if (size) {
          expect(size[0]).toBeLessThanOrEqual(1024);
          expect(size[1]).toBeLessThanOrEqual(1024);
        }
      }
    }
  });

  it('measures Đại Phu right hand-to-fan grip <= 3cm across ALL clips (idle, run, normal, thanChuong, suyNhuoc, giaiDoc)', async () => {
    const nodeFsId = 'node:fs';
    const fs = (await import(/* @vite-ignore */ nodeFsId)) as {
      readFileSync(p: string, enc: string): string;
    };
    await MeshoptDecoder.ready;
    const io = new NodeIO()
      .registerExtensions([EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization])
      .registerDependencies({ 'meshopt.encoder': MeshoptDecoder, 'meshopt.decoder': MeshoptDecoder });

    const [charDoc, fanDoc] = await Promise.all([
      io.read('public/models/dai-phu.glb'),
      io.read('public/models/fan-dai-phu.glb'),
    ]);

    const nodes = charDoc.getRoot().listNodes();
    const boneMap = {} as Record<string, THREE.Bone>;
    for (const n of nodes) {
      if (n.getMesh()) continue;
      const b = new THREE.Bone();
      b.name = n.getName();
      b.position.fromArray(n.getTranslation());
      b.quaternion.fromArray(n.getRotation());
      b.scale.fromArray(n.getScale());
      boneMap[b.name] = b;
    }
    for (const n of nodes) {
      if (n.getMesh()) continue;
      const b = boneMap[n.getName()]!;
      for (const ch of n.listChildren()) {
        const cb = boneMap[ch.getName()];
        if (cb) b.add(cb);
      }
    }
    const orderedBones = BONE_NAMES.map((name) => boneMap[name]!);
    const skeleton = new THREE.Skeleton(orderedBones);
    const rootBone = boneMap.hips!;
    rootBone.updateMatrixWorld(true);
    skeleton.calculateInverses();

    const charPrim = charDoc.getRoot().listMeshes()[0]!.listPrimitives()[0]!;
    const charGeo = new THREE.BufferGeometry();
    charGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(charPrim.getAttribute('POSITION')!.getArray()), 3));
    charGeo.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(charPrim.getAttribute('JOINTS_0')!.getArray()), 4));
    charGeo.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(charPrim.getAttribute('WEIGHTS_0')!.getArray()), 4));
    const skinnedBody = new THREE.SkinnedMesh(charGeo, new THREE.MeshStandardMaterial());
    skinnedBody.bind(skeleton, new THREE.Matrix4());

    const fanPrim = fanDoc.getRoot().listMeshes()[0]!.listPrimitives()[0]!;
    const fanGeo = new THREE.BufferGeometry();
    fanGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(fanPrim.getAttribute('POSITION')!.getArray()), 3));
    const fanMesh = new THREE.Mesh(fanGeo, new THREE.MeshStandardMaterial());
    fanMesh.rotation.y = Math.PI;
    fanMesh.position.y = GRIP_RIGHT_LOCAL_Y;

    const rig = buildCharacterRigFromSkeleton(skeleton, rootBone);
    const group = new THREE.Group();
    group.add(rootBone);
    group.add(skinnedBody);
    rig.boneMap.weapon.add(fanMesh);
    const shaftR = 0.013;
    rig.shaftRadius = shaftR;
    calibrateHandGripAnchorsFromMesh(rig, skinnedBody, shaftR, true);

    const clipNames = ['idle', 'run', 'normal', 'thanChuong', 'suyNhuoc', 'giaiDoc'] as const;
    const overrideClips: Partial<Record<(typeof clipNames)[number], THREE.AnimationClip>> = {};
    for (const cname of clipNames) {
      const json = JSON.parse(fs.readFileSync(`public/anims/daiPhu-${cname}.json`, 'utf8')) as Record<string, unknown>;
      overrideClips[cname] = parseRetargetedClipJson(json, false);
    }

    const dummyWeapon: ReturnType<typeof createLongNguyetKich> = {
      weaponGroup: new THREE.Group(),
      weaponTip: new THREE.Object3D(),
      shaftRadius: shaftR,
      headMaterial: new THREE.MeshStandardMaterial(),
      meshes: [fanMesh],
      solidTriangles: 0,
      outlineTriangles: 0,
      dispose: () => {},
    };
    dummyWeapon.weaponTip.position.set(0, 0.61, 0);
    rig.boneMap.weapon.add(dummyWeapon.weaponTip);

    const model: CharacterModelHandle = {
      group,
      variant: 'azure',
      rig,
      weapon: dummyWeapon,
      backWeapons: [],
      weaponTip: dummyWeapon.weaponTip,
      gripMode: 'oneHand',
      bodyTriangles: 0,
      outlineTriangles: 0,
      materials: [],
      stats: { bodyTriangles: 0, outlineTriangles: 0, weaponTriangles: 0, backWeaponTriangles: 0, totalTriangles: 0 },
      dispose: () => {},
    } as unknown as CharacterModelHandle;

    const ctrl = createCharacterAnimController(model, { overrideClips });
    const gripWorld = new THREE.Vector3();
    const weaponPivotWorld = new THREE.Vector3();
    const summaries: string[] = [];

    for (const cname of clipNames) {
      const len = ctrl.getTickLength(cname);
      let maxHandErrCm = 0;
      let maxGripDiffCm = 0;
      for (let t = 0; t <= len; t++) {
        const sampleT = cname === 'idle' || cname === 'run' ? Math.min(t, len - 0.05) : t;
        if (t === 0) ctrl.play(cname, sampleT);
        else ctrl.setTick(sampleT);
        model.group.updateMatrixWorld(true);
        const m = ctrl.measureGrip();
        gripWorld.copy(rig.handAnchors.R.gripCenterLocal).applyMatrix4(rig.boneMap.hand_R.matrixWorld);
        weaponPivotWorld.set(0, GRIP_RIGHT_LOCAL_Y, 0).applyMatrix4(rig.boneMap.weapon.matrixWorld);
        const pivotDist = gripWorld.distanceTo(weaponPivotWorld);
        const surfErr = Math.abs(m.rightPalmToShaftDist - shaftR);
        maxHandErrCm = Math.max(maxHandErrCm, pivotDist * 100);
        maxGripDiffCm = Math.max(maxGripDiffCm, surfErr * 100);
        expect(pivotDist, `${cname}@${t} R hand-to-fan-handle ${(pivotDist * 100).toFixed(2)}cm`).toBeLessThanOrEqual(0.03);
        expect(surfErr, `${cname}@${t} R palm-to-shaft ${(surfErr * 100).toFixed(2)}cm`).toBeLessThanOrEqual(0.03);
      }
      summaries.push(`${cname}: maxPivot=${maxHandErrCm.toFixed(2)}cm, maxSurfErr=${maxGripDiffCm.toFixed(2)}cm`);
    }
    console.log(`[15b Đại Phu Grip] ${summaries.join(' ; ')}`);
    ctrl.dispose();
  });
});
