import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createAudioEngine } from '../../audio';
import {
  createMatchPresenter,
  TAM_LO_ALLY_IN_BUSH_ALPHA,
  type FighterPoseSample,
} from '../../game/presenter';
import { createTamLoWorld, recomputeTamLoVision, TAM_LO_BUSHES } from '../../sim';
import {
  createBackWeaponArray,
  createCharacterAnimController,
  createCharacterRig,
  createLongNguyetKich,
  type CharacterModelHandle,
  type CharacterTextureBundle,
  type WeaponMeshAssets,
} from '../character';
import { createVfxSystem } from '../vfx';
import { createSkillFx } from '../vfx/skillFx';

function createHeroTestModel(variant: 'azure' | 'crimson' = 'azure'): CharacterModelHandle {
  const rig = createCharacterRig();
  const texData = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1);
  texData.needsUpdate = true;
  const textures: CharacterTextureBundle = { envMap: texData, dispose: () => texData.dispose() };
  const headGeo = new THREE.ConeGeometry(0.03, 1.0, 4);
  const pomGeo = new THREE.ConeGeometry(0.03, 0.2, 4);
  const headMat = new THREE.MeshStandardMaterial({ color: variant === 'azure' ? 0x3b82f6 : 0xef4444 });
  const pomMat = new THREE.MeshStandardMaterial({ color: 0xffffff });
  const assets: WeaponMeshAssets = {
    headGeometry: headGeo,
    headMaterial: headMat,
    pommelGeometry: pomGeo,
    pommelMaterial: pomMat,
  };
  const weapon = createLongNguyetKich(rig, textures, assets);
  const backWeapons = createBackWeaponArray(rig, textures, assets, variant);
  const group = new THREE.Group();
  group.add(rig.rootBone);
  const bodyMesh = new THREE.SkinnedMesh(
    new THREE.BoxGeometry(0.3, 1.0, 0.3),
    new THREE.MeshStandardMaterial({ color: variant === 'azure' ? 0x3b82f6 : 0xef4444 }),
  );
  bodyMesh.name = 'char-body';
  bodyMesh.bind(rig.skeleton, new THREE.Matrix4());
  group.add(bodyMesh);
  return {
    group,
    variant,
    rig,
    weapon,
    backWeapons,
    weaponTip: weapon.weaponTip,
    stats: {
      drawCalls: 9,
      solidDrawCalls: 9,
      outlineDrawCalls: 0,
      triangles: 100,
      solidTriangles: 100,
      outlineTriangles: 0,
      boneCount: rig.bones.length,
      generationMs: 0,
    },
    dispose: () => {
      bodyMesh.geometry.dispose();
      (bodyMesh.material as THREE.Material).dispose();
      weapon.dispose();
      backWeapons.dispose();
      headGeo.dispose();
      pomGeo.dispose();
      headMat.dispose();
      pomMat.dispose();
      textures.dispose();
    },
  };
}

function collectGroupMaterials(group: THREE.Object3D): THREE.Material[] {
  const out = new Set<THREE.Material>();
  group.traverse((obj) => {
    if (obj.name === 'blade-edge-debug' || obj.parent?.name === 'blade-edge-debug') return;
    if (obj instanceof THREE.Mesh) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) out.add(m);
    }
  });
  return Array.from(out);
}

describe('19b Tam Lộ bush stealth opacity for self, allies, weapons, and attached VFX', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()!();
  });

  it('fades body, weapons, and attached VFX on bush entry with material.needsUpdate and restores cleanly on exit', () => {
    const world = createTamLoWorld({ seed: 19 });
    world.phase = 'fighting';
    const scene = new THREE.Scene();
    const audio = createAudioEngine({ createContext: () => null, storage: null });
    const vfx = createVfxSystem({ maxActors: 10 });
    cleanups.push(() => {
      vfx.dispose();
      audio.dispose();
    });

    const spyAura = vi.spyOn(vfx, 'setFighterTeamAura');
    const spyRage = vi.spyOn(vfx, 'setFighterRage');
    const spyTocKich = vi.spyOn(vfx, 'setFighterTocKich');

    const models = world.fighters.map((f) => createHeroTestModel(f.teamId === 0 ? 'azure' : 'crimson'));
    const ctrls = models.map((m) => createCharacterAnimController(m));
    const presenter = createMatchPresenter(models, ctrls, world.fighters, {
      scene,
      vfx,
      audio,
      localPlayerId: 0,
      skipTamLoAssetFetch: true,
    });
    cleanups.push(() => {
      presenter.dispose();
      ctrls.forEach((c) => c.dispose());
      models.forEach((m) => m.dispose());
    });

    const bushCenter = TAM_LO_BUSHES[2]!.circles[0]!;
    const openPoint = { x: bushCenter.x + bushCenter.r + 4.0, z: bushCenter.z };

    // Start outside any bush (first sync)
    for (let i = 0; i < world.fighters.length; i += 1) {
      const f = world.fighters[i]!;
      f.x = f.teamId === 0 ? openPoint.x - i * 0.5 : 64;
      f.z = f.teamId === 0 ? openPoint.z : 64;
      f.state = 'idle';
      f.rageTicks = i === 0 ? 120 : 0;
      f.characterId = i === 1 ? 'ninja' : f.characterId;
      if (i === 1) f.tocKichActive = true;
    }
    recomputeTamLoVision(world);

    const poses = (): FighterPoseSample[] => world.fighters.map((f) => ({ x: f.x, z: f.z, facing: f.facing }));
    const cam = new THREE.PerspectiveCamera(52, 16 / 9, 0.2, 380);
    cam.position.set(bushCenter.x, 18, bushCenter.z + 18);
    cam.lookAt(bushCenter.x, 0, bushCenter.z);

    presenter.update(world, poses(), poses(), 1, 1 / 60, cam);

    const f0Mats = collectGroupMaterials(models[0]!.group);
    const f1Mats = collectGroupMaterials(models[1]!.group);
    const f2Mats = collectGroupMaterials(models[2]!.group);
    const f5Mats = collectGroupMaterials(models[5]!.group);
    expect(f0Mats.length).toBeGreaterThanOrEqual(5);

    const f0InitVer = f0Mats.map((m) => m.version);
    const f1InitVer = f1Mats.map((m) => m.version);
    const f2InitVer = f2Mats.map((m) => m.version);
    for (const m of f0Mats) {
      expect(m.transparent).toBe(false);
      expect(m.opacity).toBe(1);
    }

    // Move self (0), ally (1), AND enemy (5, same bush so visible to team 0) into Bush 2; keep ally (2) outside!
    spyAura.mockClear();
    spyRage.mockClear();
    spyTocKich.mockClear();

    world.fighters[0]!.x = bushCenter.x;
    world.fighters[0]!.z = bushCenter.z;
    world.fighters[1]!.x = bushCenter.x + 0.4;
    world.fighters[1]!.z = bushCenter.z - 0.3;
    world.fighters[5]!.x = bushCenter.x - 0.4;
    world.fighters[5]!.z = bushCenter.z + 0.3;
    recomputeTamLoVision(world);

    presenter.update(world, poses(), poses(), 1, 1 / 60, cam);

    // Self & ally in bush fade to TAM_LO_ALLY_IN_BUSH_ALPHA (0.45) and bump material.version (drops #define OPAQUE)
    f0Mats.forEach((m, idx) => {
      expect(m.transparent).toBe(true);
      expect(m.opacity).toBeCloseTo(TAM_LO_ALLY_IN_BUSH_ALPHA, 6);
      expect(m.version).toBeGreaterThan(f0InitVer[idx]!);
    });
    f1Mats.forEach((m, idx) => {
      expect(m.transparent).toBe(true);
      expect(m.opacity).toBeCloseTo(TAM_LO_ALLY_IN_BUSH_ALPHA, 6);
      expect(m.version).toBeGreaterThan(f1InitVer[idx]!);
    });

    // Ally outside bush remains solid & untouched
    f2Mats.forEach((m, idx) => {
      expect(m.transparent).toBe(false);
      expect(m.opacity).toBe(1);
      expect(m.version).toBe(f2InitVer[idx]!);
    });

    // Enemy spotted inside the same bush stays solid 1.0 (not dimmed for viewer's team)
    for (const m of f5Mats) {
      expect(m.transparent).toBe(false);
      expect(m.opacity).toBe(1);
    }

    // Attached VFX also fade to TAM_LO_ALLY_IN_BUSH_ALPHA for stealthed self/ally
    const aura0 = spyAura.mock.calls.find((c) => c[0] === 0);
    const aura1 = spyAura.mock.calls.find((c) => c[0] === 1);
    const aura2 = spyAura.mock.calls.find((c) => c[0] === 2);
    expect(aura0?.[5]).toBeCloseTo(TAM_LO_ALLY_IN_BUSH_ALPHA, 6);
    expect(aura1?.[5]).toBeCloseTo(TAM_LO_ALLY_IN_BUSH_ALPHA, 6);
    expect(aura2?.[5]).toBe(1);

    const rage0 = spyRage.mock.calls.find((c) => c[0] === 0);
    expect(rage0?.[3]).toBe(true);
    expect(rage0?.[4]).toBeCloseTo(TAM_LO_ALLY_IN_BUSH_ALPHA, 6);

    const tk1 = spyTocKich.mock.calls.find((c) => c[0] === 1);
    expect(tk1?.[4]).toBe(true);
    expect(tk1?.[5]).toBeCloseTo(TAM_LO_ALLY_IN_BUSH_ALPHA, 6);

    // Exit bush -> opacity restores to 1, transparent=false, version bumps again to restore #define OPAQUE
    const f0InBushVer = f0Mats.map((m) => m.version);
    spyAura.mockClear();
    spyRage.mockClear();
    world.fighters[0]!.x = openPoint.x;
    world.fighters[0]!.z = openPoint.z;
    world.fighters[1]!.x = openPoint.x - 0.8;
    world.fighters[1]!.z = openPoint.z;
    recomputeTamLoVision(world);

    presenter.update(world, poses(), poses(), 1, 1 / 60, cam);

    f0Mats.forEach((m, idx) => {
      expect(m.transparent).toBe(false);
      expect(m.opacity).toBe(1);
      expect(m.version).toBeGreaterThan(f0InBushVer[idx]!);
    });
    expect(spyAura.mock.calls.find((c) => c[0] === 0)?.[5]).toBe(1);
    expect(spyRage.mock.calls.find((c) => c[0] === 0)?.[4]).toBe(1);
  });

  it('scales status and Bach Phong cast attached effects cleanly via skillFx opacityScale', () => {
    const sfx = createSkillFx();
    cleanups.push(() => sfx.dispose());

    const collectStatusMeshes = (): THREE.Mesh[] => {
      const out: THREE.Mesh[] = [];
      sfx.group.traverse((obj) => {
        if (
          obj instanceof THREE.Mesh &&
          obj.visible &&
          obj.material instanceof THREE.MeshBasicMaterial
        ) {
          out.push(obj);
        }
      });
      return out;
    };

    sfx.setStatus(0, 0, 0, true, false, false, false, true, 1);
    sfx.setBachPhongCast(1, true, 0.5, 5, false, 0, 0, 1);
    sfx.update(0.016, () => null);
    const fullOpacities = collectStatusMeshes().map((m) => (m.material as THREE.MeshBasicMaterial).opacity);
    expect(fullOpacities.length).toBeGreaterThanOrEqual(4);

    sfx.setStatus(0, 0, 0, true, false, false, false, true, TAM_LO_ALLY_IN_BUSH_ALPHA);
    sfx.setBachPhongCast(1, true, 0.5, 5, false, 0, 0, TAM_LO_ALLY_IN_BUSH_ALPHA);
    sfx.update(0.016, () => null);
    const fadedOpacities = collectStatusMeshes().map((m) => (m.material as THREE.MeshBasicMaterial).opacity);
    expect(fadedOpacities.length).toBe(fullOpacities.length);
    for (let i = 0; i < fadedOpacities.length; i += 1) {
      expect(fadedOpacities[i]!).toBeCloseTo(fullOpacities[i]! * TAM_LO_ALLY_IN_BUSH_ALPHA, 6);
    }

    sfx.setStatus(0, 0, 0, true, false, false, false, true, 1);
    sfx.setBachPhongCast(1, true, 0.5, 5, false, 0, 0, 1);
    sfx.update(0.016, () => null);
    const restoredOpacities = collectStatusMeshes().map((m) => (m.material as THREE.MeshBasicMaterial).opacity);
    for (let i = 0; i < restoredOpacities.length; i += 1) {
      expect(restoredOpacities[i]!).toBeCloseTo(fullOpacities[i]!, 6);
    }
  });
});
