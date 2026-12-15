import * as THREE from 'three';
import { mergeNormalized, transformGeometry } from '../arena/geometryUtils';
import type { CharacterModelHandle } from '../character/model';
import {
  createAfterimageMaterial,
  createAfterimageWeaponMaterial,
  syncSharedVfxIntensityUniform,
} from './shaders';

export const AFTERIMAGE_POOL_SIZE = 12;
export const AFTERIMAGE_DURATION = 0.25;

interface AfterimageSlot {
  active: boolean;
  age: number;
  duration: number;
  actorIdx: number;
  bodyMesh: THREE.SkinnedMesh | null;
  material: THREE.ShaderMaterial | null;
  skeleton: THREE.Skeleton | null;
  weaponMatrix: THREE.Matrix4;
  hasWeapon: boolean;
}

export interface AfterimagePoolHandle {
  readonly group: THREE.Group;
  readonly capacity: number;
  spawn(actorIdx: number, model: CharacterModelHandle, durationSeconds?: number): void;
  warmup(models: readonly CharacterModelHandle[]): void;
  update(deltaSeconds: number): void;
  clear(): void;
  getActiveCount(): number;
  dispose(): void;
}

/**
 * Builds a sleek low-poly silhouette of the 2.40m straight flame-winged spearhead Thương Khách
 * (tip +1.76m, blade base +1.15m, symmetrical wings ±0.165m, pommel -0.64m)
 * in `weapon` bone local space for pooled instanced afterimage weapons.
 */
function createSpearSilhouetteGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const shaft = new THREE.CylinderGeometry(0.02, 0.02, 1.82, 6, 1);
  transformGeometry(shaft, { y: 0.27 });
  parts.push(shaft);

  const pommel = new THREE.ConeGeometry(0.035, 0.14, 6);
  transformGeometry(pommel, { y: -0.57, rx: Math.PI });
  parts.push(pommel);

  // Straight double-edged flame-winged spearhead matching weapon-head.glb silhouette
  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(0.0, 1.76);
  bladeShape.lineTo(0.044, 1.38);
  bladeShape.quadraticCurveTo(0.115, 1.31, 0.165, 1.24);
  bladeShape.quadraticCurveTo(0.095, 1.20, 0.032, 1.15);
  bladeShape.lineTo(-0.032, 1.15);
  bladeShape.quadraticCurveTo(-0.095, 1.20, -0.165, 1.24);
  bladeShape.quadraticCurveTo(-0.115, 1.31, -0.044, 1.38);
  bladeShape.closePath();

  const blade = new THREE.ExtrudeGeometry(bladeShape, {
    depth: 0.016,
    bevelEnabled: false,
    curveSegments: 4,
  });
  transformGeometry(blade, { z: -0.008 });
  parts.push(blade);

  const merged = mergeNormalized(parts);
  for (const p of parts) p.dispose();
  return merged;
}

function findBodySkinnedMesh(model: CharacterModelHandle): THREE.SkinnedMesh | null {
  let found: THREE.SkinnedMesh | null = null;
  model.group.traverse((obj) => {
    if (!found && obj instanceof THREE.SkinnedMesh && obj.name === 'char-body') {
      found = obj;
    }
  });
  if (!found) {
    model.group.traverse((obj) => {
      if (!found && obj instanceof THREE.SkinnedMesh && obj.skeleton === model.rig.skeleton) {
        found = obj;
      }
    });
  }
  return found;
}

/**
 * Pooled cyan-white dash afterimages (`MAX = 12`).
 * Captures the exact skinned character pose via zero-copy `Skeleton.boneMatrices` snapshots
 * (shared geometry, zero per-frame skinning cost) paired with 1 `InstancedMesh` for the halberd silhouette.
 */
export function createAfterimagePool(
  capacity: number = AFTERIMAGE_POOL_SIZE
): AfterimagePoolHandle {
  syncSharedVfxIntensityUniform();
  const group = new THREE.Group();
  group.name = 'vfx-afterimages';

  const weaponGeo = createSpearSilhouetteGeometry();
  const weaponAlphaArray = new Float32Array(capacity);
  weaponGeo.setAttribute(
    'aAlpha',
    new THREE.InstancedBufferAttribute(weaponAlphaArray, 1)
  );
  const weaponMat = createAfterimageWeaponMaterial();
  const weaponInst = new THREE.InstancedMesh(weaponGeo, weaponMat, capacity);
  weaponInst.name = 'vfx-afterimage-weapons';
  weaponInst.frustumCulled = false;
  weaponInst.layers.set(2);
  weaponInst.count = 0;
  weaponInst.visible = false;
  group.add(weaponInst);

  const slots: AfterimageSlot[] = [];
  for (let i = 0; i < capacity; i += 1) {
    slots.push({
      active: false,
      age: 0,
      duration: AFTERIMAGE_DURATION,
      actorIdx: -1,
      bodyMesh: null,
      material: null,
      skeleton: null,
      weaponMatrix: new THREE.Matrix4(),
      hasWeapon: false,
    });
  }

  let bodyTemplateGeo: THREE.BufferGeometry | null = null;
  let templateBoneCount = 0;
  let warmupFrames = 0;
  const zeroScaleMat = new THREE.Matrix4().makeScale(0.0001, 0.0001, 0.0001);

  const ensureSlotMesh = (
    slot: AfterimageSlot,
    sourceBody: THREE.SkinnedMesh
  ): void => {
    if (!bodyTemplateGeo) {
      // Ghost silhouettes only need the coarsest body LOD (translucent fresnel shell).
      const lodSet = sourceBody.userData.lodSet as { geometries: THREE.BufferGeometry[] } | null | undefined;
      bodyTemplateGeo = lodSet ? lodSet.geometries[lodSet.geometries.length - 1]! : sourceBody.geometry;
      templateBoneCount = sourceBody.skeleton.bones.length;
    }
    if (slot.bodyMesh && slot.skeleton) {
      return;
    }

    const dummyBones: THREE.Bone[] = [];
    for (let b = 0; b < templateBoneCount; b += 1) {
      dummyBones.push(new THREE.Bone());
    }
    const boneInverses = sourceBody.skeleton.boneInverses.map((m) => m.clone());
    const frozenSkeleton = new THREE.Skeleton(dummyBones, boneInverses);
    frozenSkeleton.computeBoneTexture();
    // Freeze skeleton so WebGLObjects.update() never overwrites the snapshotted pose
    frozenSkeleton.update = () => {};

    const mat = createAfterimageMaterial();
    const mesh = new THREE.SkinnedMesh(bodyTemplateGeo, mat);
    mesh.name = 'vfx-afterimage-body';
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.visible = false;
    mesh.layers.set(2);
    mesh.bindMode = sourceBody.bindMode;
    mesh.bind(frozenSkeleton, sourceBody.bindMatrix);

    slot.bodyMesh = mesh;
    slot.material = mat;
    slot.skeleton = frozenSkeleton;
    group.add(mesh);
  };

  const allocateSlot = (): AfterimageSlot => {
    let oldestIdx = 0;
    let oldestProgress = -1;
    for (let i = 0; i < slots.length; i += 1) {
      const s = slots[i]!;
      if (!s.active) return s;
      const p = s.duration > 0 ? s.age / s.duration : 1;
      if (p > oldestProgress) {
        oldestProgress = p;
        oldestIdx = i;
      }
    }
    return slots[oldestIdx]!;
  };

  return {
    group,
    capacity,
    warmup(models: readonly CharacterModelHandle[]): void {
      if (warmupFrames > 0) return;
      for (const m of models) {
        const body = findBodySkinnedMesh(m);
        if (body) {
          ensureSlotMesh(slots[0]!, body);
          const slot = slots[0]!;
          if (slot.bodyMesh && slot.material && slot.skeleton) {
            slot.bodyMesh.matrixWorld.copy(zeroScaleMat);
            slot.bodyMesh.bindMatrix.copy(body.bindMatrix);
            slot.bodyMesh.bindMatrixInverse.copy(zeroScaleMat);
            slot.material.uniforms.uAlpha!.value = 0.0;
            slot.bodyMesh.visible = true;
            weaponInst.setMatrixAt(0, zeroScaleMat);
            weaponInst.instanceMatrix.needsUpdate = true;
            weaponAlphaArray[0] = 0.0;
            (weaponGeo.getAttribute('aAlpha') as THREE.InstancedBufferAttribute).needsUpdate = true;
            weaponInst.count = 1;
            weaponInst.visible = true;
            warmupFrames = 2;
          }
          break;
        }
      }
    },
    spawn(
      actorIdx: number,
      model: CharacterModelHandle,
      durationSeconds: number = AFTERIMAGE_DURATION
    ): void {
      const slot = allocateSlot();
      slot.active = true;
      slot.age = 0;
      slot.duration = Math.max(0.05, durationSeconds);
      slot.actorIdx = actorIdx;

      model.group.updateMatrixWorld(true);
      slot.weaponMatrix.copy(model.rig.boneMap.weapon.matrixWorld);
      slot.hasWeapon = model.weaponFx?.spearGhost ?? true;

      const sourceBody = findBodySkinnedMesh(model);
      if (sourceBody && sourceBody.skeleton && sourceBody.skeleton.boneMatrices) {
        ensureSlotMesh(slot, sourceBody);
        sourceBody.skeleton.update();

        const mesh = slot.bodyMesh!;
        const skel = slot.skeleton!;
        const mat = slot.material!;

        mesh.matrixWorld.copy(sourceBody.matrixWorld);
        mesh.bindMatrix.copy(sourceBody.bindMatrix);
        mesh.bindMatrixInverse.copy(sourceBody.bindMatrixInverse);

        const src = sourceBody.skeleton.boneMatrices;
        const dst = skel.boneMatrices!;
        if (src.length <= dst.length) {
          dst.set(src);
        } else {
          dst.set(src.subarray(0, dst.length));
        }
        if (skel.boneTexture) {
          skel.boneTexture.needsUpdate = true;
        }

        mat.uniforms.uAlpha!.value = 0.84;
        mesh.visible = true;
      }
    },
    update(deltaSeconds: number): void {
      const dt = Math.max(0, deltaSeconds);
      if (warmupFrames > 0) {
        warmupFrames -= 1;
        if (warmupFrames === 0 && !slots[0]!.active && slots[0]!.bodyMesh) {
          slots[0]!.bodyMesh.visible = false;
        }
      }

      let instIdx = 0;
      for (let i = 0; i < slots.length; i += 1) {
        const s = slots[i]!;
        if (!s.active) {
          if (s.bodyMesh && warmupFrames === 0) {
            s.bodyMesh.visible = false;
          }
          continue;
        }

        s.age += dt;
        if (s.age >= s.duration) {
          s.active = false;
          s.hasWeapon = false;
          if (s.bodyMesh) s.bodyMesh.visible = false;
          continue;
        }

        const tNorm = s.age / s.duration;
        const fade = Math.pow(Math.max(0, 1 - tNorm), 1.45);
        const alpha = 0.84 * fade;

        if (s.bodyMesh && s.material) {
          s.material.uniforms.uAlpha!.value = alpha;
          s.bodyMesh.visible = true;
        }

        if (s.hasWeapon) {
          weaponInst.setMatrixAt(instIdx, s.weaponMatrix);
          weaponAlphaArray[instIdx] = alpha * 0.9;
          instIdx += 1;
        }
      }

      if (instIdx > 0) {
        weaponInst.count = instIdx;
        weaponInst.visible = true;
        weaponInst.instanceMatrix.needsUpdate = true;
        (weaponGeo.getAttribute('aAlpha') as THREE.InstancedBufferAttribute).needsUpdate = true;
      } else if (warmupFrames === 0) {
        weaponInst.count = 0;
        weaponInst.visible = false;
      }
    },
    clear(): void {
      for (const s of slots) {
        s.active = false;
        s.hasWeapon = false;
        if (s.bodyMesh) {
          s.bodyMesh.visible = false;
        }
      }
      weaponInst.count = 0;
      weaponInst.visible = false;
    },
    getActiveCount(): number {
      let n = 0;
      for (const s of slots) {
        if (s.active) n += 1;
      }
      return n;
    },
    dispose(): void {
      for (const s of slots) {
        s.skeleton?.dispose();
        s.material?.dispose();
        s.bodyMesh?.removeFromParent();
      }
      weaponGeo.dispose();
      weaponMat.dispose();
      group.removeFromParent();
    },
  };
}
