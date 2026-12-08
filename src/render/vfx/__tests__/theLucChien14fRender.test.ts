import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createAudioEngine } from '../../../audio';
import { setSecondaryFxEnabled, setVfxIntensity } from '../../../game/fxSettings';
import { createMatchPresenter, type FighterPoseSample } from '../../../game/presenter';
import { createTheLucChienWorld, createWorld } from '../../../sim';
import type { FighterTier } from '../../../sim/types';
import {
  createBackWeaponArray,
  createCharacterAnimController,
  createCharacterRig,
  createLongNguyetKich,
  type CharacterModelHandle,
  type CharacterTextureBundle,
  type WeaponMeshAssets,
} from '../../character';
import {
  NAMETAG_FAR_HIDE_DIST_M,
  NAMETAG_MIN_FONT_PX,
  TEAM_AURA_PARTICLE_LOD_DIST,
  TEAM_AURA_TIER_SPECS,
  VFX_TEAM_AURA_MAX_SPRITES_PER_ACTOR,
  SHARED_VFX_INTENSITY_UNIFORM,
  computeNametagFontSizePx,
  createCombatOverlay,
  createVfxSystem,
} from '../index';

function createMiniModel(variant: 'azure' | 'crimson' = 'azure'): CharacterModelHandle {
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
      rig.skeleton.dispose();
    },
  };
}

class StubEl {
  tagName: string;
  children: StubEl[] = [];
  parentNode: StubEl | null = null;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  className = '';
  textContent = '';

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
  }
  appendChild(child: StubEl): StubEl {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  append(...nodes: StubEl[]): void {
    for (const n of nodes) this.appendChild(n);
  }
  removeChild(child: StubEl): StubEl {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }
  remove(): void {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  querySelector(selector: string): StubEl | null {
    const m = selector.match(/^\[data-testid="([^"]+)"\]$/);
    if (!m) return null;
    const visit = (node: StubEl): StubEl | null => {
      if (node.dataset.testid === m[1]) return node;
      for (const ch of node.children) {
        const hit = visit(ch);
        if (hit) return hit;
      }
      return null;
    };
    return visit(this);
  }
}

describe('14f Render: hào quang phe theo cấp & nametag dễ đọc', () => {
  let prevWin: unknown;
  let prevDoc: unknown;

  beforeEach(() => {
    setSecondaryFxEnabled(true);
    setVfxIntensity(0.5);
    prevWin = (globalThis as { window?: unknown }).window;
    prevDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { window?: unknown }).window = {
      innerWidth: 1280,
      innerHeight: 720,
      location: { search: '' },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    (globalThis as { document?: unknown }).document = {
      createElement: (tag: string) => new StubEl(tag),
      createElementNS: (_ns: string, tag: string) => new StubEl(tag),
      createTextNode: (text: string) => {
        const n = new StubEl('#text');
        n.textContent = text;
        return n;
      },
    };
  });

  afterEach(() => {
    if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = prevWin;
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = prevDoc;
    setSecondaryFxEnabled(true);
    setVfxIntensity(0.5);
  });

  it('hào quang phe TLC: kích thước Dễ < Thường < Khó < Siêu khó = Người, chỉ Khó/Siêu khó/Người có nhịp & hạt lửa bốc lên', () => {
    const tiers: readonly FighterTier[] = ['easy', 'normal', 'hard', 'human', 'superHard'];
    expect(TEAM_AURA_TIER_SPECS.easy.groundScale).toBeLessThan(TEAM_AURA_TIER_SPECS.normal.groundScale);
    expect(TEAM_AURA_TIER_SPECS.normal.groundScale).toBeLessThan(TEAM_AURA_TIER_SPECS.hard.groundScale);
    expect(TEAM_AURA_TIER_SPECS.human.groundScale).toBe(TEAM_AURA_TIER_SPECS.superHard.groundScale);
    expect(TEAM_AURA_TIER_SPECS.hard.groundScale).toBeLessThan(TEAM_AURA_TIER_SPECS.superHard.groundScale);

    expect(TEAM_AURA_TIER_SPECS.easy.bodyScaleX).toBeLessThan(TEAM_AURA_TIER_SPECS.normal.bodyScaleX);
    expect(TEAM_AURA_TIER_SPECS.normal.bodyScaleX).toBeLessThan(TEAM_AURA_TIER_SPECS.hard.bodyScaleX);
    expect(TEAM_AURA_TIER_SPECS.human.bodyScaleX).toBe(TEAM_AURA_TIER_SPECS.superHard.bodyScaleX);
    expect(TEAM_AURA_TIER_SPECS.hard.bodyScaleX).toBeLessThan(TEAM_AURA_TIER_SPECS.superHard.bodyScaleX);

    expect(TEAM_AURA_TIER_SPECS.easy.pulsing).toBe(false);
    expect(TEAM_AURA_TIER_SPECS.normal.pulsing).toBe(false);
    expect(TEAM_AURA_TIER_SPECS.hard.pulsing).toBe(true);
    expect(TEAM_AURA_TIER_SPECS.human.pulsing).toBe(true);
    expect(TEAM_AURA_TIER_SPECS.superHard.pulsing).toBe(true);

    const vfx = createVfxSystem({ maxActors: 10 });
    const auraInst = vfx.group.getObjectByName('vfx-team-aura') as THREE.InstancedMesh;
    expect(auraInst).toBeDefined();
    const auraGeo = auraInst.geometry;
    const paramsAttr = auraGeo.getAttribute('aParams') as THREE.InstancedBufferAttribute;
    const colAttr = auraGeo.getAttribute('aColor') as THREE.InstancedBufferAttribute;
    const auraMat = auraInst.material as THREE.ShaderMaterial;
    expect(auraMat.uniforms.uVfxIntensity).toBe(SHARED_VFX_INTENSITY_UNIFORM);
    expect(auraMat.fragmentShader).toContain('uVfxIntensity');

    const cam = new THREE.PerspectiveCamera(56, 1280 / 720, 0.2, 260);
    cam.position.set(0, 8, 12);
    cam.lookAt(0, 1, 0);
    cam.updateMatrixWorld(true);

    // Measure actual ground & body scales and pulse behavior per tier individually
    const m4 = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();

    const measuredGroundScales: Record<string, number> = {};
    const measuredBodyScales: Record<string, number> = {};
    const measuredCounts: Record<string, number> = {};

    for (const tier of tiers) {
      vfx.resetRound();
      vfx.setFighterTeamAura(0, 0, 0, 0, tier, 1, true);
      vfx.update(0.016, cam);
      const count0 = auraInst.count;
      measuredCounts[tier] = count0;

      auraInst.getMatrixAt(0, m4);
      m4.decompose(p, q, sc);
      const ground0 = sc.x;
      const op0 = paramsAttr.getZ(0);
      const phase0 = paramsAttr.getX(0);

      auraInst.getMatrixAt(1, m4);
      m4.decompose(p, q, sc);
      const body0 = sc.x;

      measuredGroundScales[tier] = ground0;
      measuredBodyScales[tier] = body0;

      // Advance time and observe whether pulsing / rising embers occur
      let maxGroundDelta = 0;
      let maxOpacityDelta = 0;
      let maxPhaseDelta = 0;
      for (let stepIdx = 0; stepIdx < 12; stepIdx += 1) {
        vfx.update(0.08, cam);
        auraInst.getMatrixAt(0, m4);
        m4.decompose(p, q, sc);
        maxGroundDelta = Math.max(maxGroundDelta, Math.abs(sc.x - ground0));
        maxOpacityDelta = Math.max(maxOpacityDelta, Math.abs(paramsAttr.getZ(0) - op0));
        maxPhaseDelta = Math.max(maxPhaseDelta, Math.abs(paramsAttr.getX(0) - phase0));
      }

      if (tier === 'easy' || tier === 'normal') {
        expect(count0).toBe(2); // ground disc + body halo only, 0 embers
        expect(maxGroundDelta).toBe(0);
        expect(maxOpacityDelta).toBe(0);
        expect(maxPhaseDelta).toBe(0);
      } else {
        expect(count0).toBe(2 + TEAM_AURA_TIER_SPECS[tier].emberCount);
        expect(maxGroundDelta).toBeGreaterThan(0.01);
        expect(maxOpacityDelta).toBeGreaterThan(0.02);
        expect(maxPhaseDelta).toBeGreaterThan(0.1);
        // Verify rising ember sprite kind = 2
        expect(paramsAttr.getY(2)).toBe(2);
      }
    }

    expect(measuredGroundScales.easy!).toBeLessThan(measuredGroundScales.normal!);
    expect(measuredGroundScales.normal!).toBeLessThan(measuredGroundScales.hard!);
    expect(measuredGroundScales.human!).toBeCloseTo(measuredGroundScales.superHard!, 6);
    expect(measuredGroundScales.hard!).toBeLessThan(measuredGroundScales.superHard!);

    expect(measuredBodyScales.easy!).toBeLessThan(measuredBodyScales.normal!);
    expect(measuredBodyScales.normal!).toBeLessThan(measuredBodyScales.hard!);
    expect(measuredBodyScales.human!).toBeCloseTo(measuredBodyScales.superHard!, 6);
    expect(measuredBodyScales.hard!).toBeLessThan(measuredBodyScales.superHard!);

    // Verify Blue vs Red team colors
    vfx.resetRound();
    vfx.setFighterTeamAura(0, -1, 0, 0, 'normal', 1, true); // Blue
    vfx.setFighterTeamAura(1, 1, 0, 1, 'normal', 1, true); // Red
    vfx.update(0.016, cam);
    expect(colAttr.getZ(0)).toBeGreaterThan(colAttr.getX(0)); // Blue > Red
    expect(colAttr.getX(2)).toBeGreaterThan(colAttr.getZ(2)); // Red > Blue

    // Verify LOD drops rising embers when camera is beyond TEAM_AURA_PARTICLE_LOD_DIST
    vfx.resetRound();
    vfx.setFighterTeamAura(0, 0, 0, 0, 'superHard', 1, true);
    cam.position.set(0, 10, TEAM_AURA_PARTICLE_LOD_DIST + 12);
    cam.lookAt(0, 1, 0);
    cam.updateMatrixWorld(true);
    vfx.update(0.05, cam);
    expect(auraInst.count).toBe(2); // Embers dropped at distance, ground + body kept

    // Verify secondaryFx = false drops rising embers even close to camera
    cam.position.set(0, 8, 10);
    cam.lookAt(0, 1, 0);
    cam.updateMatrixWorld(true);
    setSecondaryFxEnabled(false);
    vfx.update(0.05, cam);
    expect(auraInst.count).toBe(2);

    // Verify vfxIntensity uniform linkage
    setVfxIntensity(0.9);
    expect(auraMat.uniforms.uVfxIntensity!.value).toBeCloseTo(0.9, 6);

    vfx.dispose();
  });

  it('presenter tích hợp: 36 nhân vật TLC dùng 1 draw call, ẩn khi vô hình với địch, mờ theo đồng đội, không hiện ở Lôi đài', () => {
    const worldTlc = createTheLucChienWorld({
      seed: 12,
      players: [{ id: 0, teamId: 0, characterId: 'thietThuong', name: 'Hero' }],
      config: { tlcWaitTicks: 0 },
    });
    expect(worldTlc.fighters).toHaveLength(36);

    const models = worldTlc.fighters.map((f) => createMiniModel(f.teamId === 0 ? 'azure' : 'crimson'));
    const ctrls = models.map((m) => createCharacterAnimController(m));
    const scene = new THREE.Scene();
    for (const m of models) scene.add(m.group);
    const vfx = createVfxSystem({ maxActors: 36 });
    const audio = createAudioEngine({ createContext: () => null, storage: { getItem: () => null, setItem: () => {} } });
    const presenter = createMatchPresenter(models, ctrls, worldTlc.fighters, {
      scene,
      vfx,
      audio,
      localPlayerId: 0,
    });
    expect(vfx.poolCaps.teamAuras).toBe(36 * VFX_TEAM_AURA_MAX_SPRITES_PER_ACTOR);

    const cam = new THREE.PerspectiveCamera(56, 1280 / 720, 0.2, 260);
    cam.position.set(-47.5, 4, 8);
    cam.lookAt(-47.5, 1, 0);
    cam.updateMatrixWorld(true);

    // Put all 36 fighters within close range of camera so LOD doesn't drop particles, and verify 1 InstancedMesh draws all 36
    const poses: FighterPoseSample[] = worldTlc.fighters.map((f, idx) => {
      f.x = -47.5 + ((idx % 6) - 2.5) * 1.5;
      f.z = (Math.floor(idx / 6) - 2.5) * 1.5;
      return { x: f.x, z: f.z, facing: f.facing };
    });
    presenter.update(worldTlc, poses, poses, 1, 0.016, cam);
    const statsAll = vfx.getStats();
    const expectedSprites = worldTlc.fighters.reduce(
      (sum, f) => sum + 2 + TEAM_AURA_TIER_SPECS[f.tier].emberCount,
      0,
    );
    expect(statsAll.teamAuras).toBe(expectedSprites);

    // Put ally 1 & enemy 18 into respawnHidden, and enemy 19 into dead:
    const ally1 = worldTlc.fighters.find((f) => f.id !== 0 && f.teamId === 0 && f.tier === 'easy')!;
    const enemy18 = worldTlc.fighters.find((f) => f.teamId === 1 && f.tier === 'easy')!;
    const enemy19 = worldTlc.fighters.find((f) => f.teamId === 1 && f.id !== enemy18.id && f.tier === 'easy')!;
    ally1.state = 'respawnHidden';
    ally1.hp = 0;
    enemy18.state = 'respawnHidden';
    enemy18.hp = 0;
    enemy19.state = 'dead';
    enemy19.hp = 0;

    presenter.update(worldTlc, poses, poses, 1, 0.016, cam);
    // enemy18 (respawnHidden enemy) & enemy19 (dead enemy) each lose 2 sprites -> expectedSprites - 4; ally1 keeps its 2 dimmed sprites
    expect(vfx.getStats().teamAuras).toBe(expectedSprites - 4);
    const auraInst = vfx.group.getObjectByName('vfx-team-aura') as THREE.InstancedMesh;
    const paramsAttr = auraInst.geometry.getAttribute('aParams') as THREE.InstancedBufferAttribute;
    // Ally1's ground opacity should be dimmed by ~0.35 compared to full Easy ground opacity (0.48 * 0.35 = 0.168)
    let foundDimmedAlly = false;
    for (let i = 0; i < auraInst.count; i += 1) {
      if (paramsAttr.getY(i) === 0 && Math.abs(paramsAttr.getZ(i) - 0.48 * 0.35) < 0.01) {
        foundDimmedAlly = true;
        break;
      }
    }
    expect(foundDimmedAlly).toBe(true);

    presenter.dispose();
    vfx.dispose();

    // Lôi đài mode MUST NOT emit any team aura
    const wLoiDai = createWorld({
      seed: 3,
      config: { mode: 'loiDai', countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, x: -2, z: 0 },
        { id: 1, teamId: 1, x: 2, z: 0 },
      ],
    });
    const mLd = [createMiniModel('azure'), createMiniModel('crimson')];
    const cLd = mLd.map((m) => createCharacterAnimController(m));
    const vfxLd = createVfxSystem();
    const pLd = createMatchPresenter(mLd, cLd, wLoiDai.fighters, { scene: new THREE.Scene(), vfx: vfxLd, audio });
    pLd.update(
      wLoiDai,
      [
        { x: -2, z: 0, facing: 0 },
        { x: 2, z: 0, facing: 0 },
      ],
      [
        { x: -2, z: 0, facing: 0 },
        { x: 2, z: 0, facing: 0 },
      ],
      1,
      0.016,
    );
    expect(vfxLd.getStats().teamAuras).toBe(0);
    pLd.dispose();
    vfxLd.dispose();
  });

  it('nametag dễ đọc: giữ nguyên cỡ chữ 6px, không viền dày nhoè, nền viên thuốc tối + chữ sáng pha phe, ẩn >26m trừ mục tiêu/đồng đội gần, giảm opacity khi chồng', () => {
    expect(NAMETAG_MIN_FONT_PX).toBe(6);
    expect(computeNametagFontSizePx(5)).toBe(6);
    expect(computeNametagFontSizePx(30)).toBe(6);

    const host = new StubEl('div');
    const overlay = createCombatOverlay(host as unknown as HTMLElement, 0, { nametagPoolSize: 36 });

    const cam = new THREE.PerspectiveCamera(56, 1280 / 720, 0.2, 260);
    cam.position.set(0, 8, 12);
    cam.lookAt(0, 1, 0);
    cam.updateMatrixWorld(true);

    const world = createWorld({
      seed: 4,
      config: { mode: 'theLucChien', tlcWaitTicks: 0 },
      fighters: [
        // 0: local player near camera (~14.4m)
        { id: 0, teamId: 0, name: 'NgườiChơi', x: -3, z: 0 },
        // 1: nearby ally within 12m of player
        { id: 1, teamId: 0, name: 'ĐồngĐộiGần', x: -1, z: -2 },
        // 2: close enemy (~14.4m)
        { id: 2, teamId: 1, name: 'ĐịchGần', x: 1, z: 0 },
        // 3: enemy right behind enemy 2 along camera view ray -> overlaps screen position, deeper from camera
        { id: 3, teamId: 1, name: 'ĐịchChồngSau', x: 1.02, z: -2.2 },
        // 4: far unselected enemy (> NAMETAG_FAR_HIDE_DIST_M from camera)
        { id: 4, teamId: 1, name: 'ĐịchXa', x: 0, z: -28 },
        // 5: far selected enemy (> NAMETAG_FAR_HIDE_DIST_M from camera, MUST remain visible!)
        { id: 5, teamId: 1, name: 'ĐịchĐangChọnXa', x: 2, z: -28 },
        // 6: far unselected ally (> NAMETAG_FAR_HIDE_DIST_M from camera and >12m from local player -> hidden)
        { id: 6, teamId: 0, name: 'ĐồngĐộiXa', x: -2, z: -28 },
      ],
    });
    world.fighters[0]!.targetId = 5;

    const getPos = (id: number) => {
      const f = world.fighters.find((x) => x.id === id)!;
      return { x: f.x, z: f.z, topY: 1.8 };
    };

    overlay.syncNametags(world, getPos, 0, null);
    overlay.update(cam, 0.016, 1280, 720);

    const pool = host.querySelector('[data-testid="nametag-pool"]')!;
    const slotOf = (idx: number) => pool.children[idx]!;
    const nameOf = (idx: number) => slotOf(idx).querySelector('[data-testid="nametag-name"]')!;

    // Verify readable crisp styling with unchanged 6px size
    expect(nameOf(0).style.fontSize).toBe('6px');
    expect(nameOf(0).style.fontWeight).toBe('400');
    expect(nameOf(0).style.webkitTextStroke).toBe('0px');
    expect(nameOf(0).style.borderRadius).toBe('999px');
    expect(nameOf(0).style.background).toContain('rgba(');
    expect(nameOf(0).style.filter).toBe('none');
    expect(slotOf(0).style.transform).not.toContain('scale(');
    expect(nameOf(0).style.color).not.toBe(nameOf(2).style.color);

    // Distance hiding (>26m): 4 (far enemy) & 6 (far ally) hidden; 5 (far selected enemy) stays visible with 13k border!
    expect(slotOf(0).style.display).toBe('flex');
    expect(slotOf(1).style.display).toBe('flex');
    expect(slotOf(2).style.display).toBe('flex');
    expect(slotOf(4).style.display).toBe('none');
    expect(slotOf(5).style.display).toBe('flex');
    expect(nameOf(5).style.border).toBe('1.5px solid #fbbf24');
    expect(nameOf(5).className).toContain('nametagNameSelected');
    expect(slotOf(6).style.display).toBe('none');

    // Also test nearby ally exemption even when camera zooms far (>26m from camera, <=12m from local player)
    cam.position.set(0, 12, 26);
    cam.lookAt(0, 1, 0);
    cam.updateMatrixWorld(true);
    expect(cam.position.distanceTo(new THREE.Vector3(-1, 2.15, -2))).toBeGreaterThan(NAMETAG_FAR_HIDE_DIST_M);
    overlay.syncNametags(world, getPos, 0, null);
    overlay.update(cam, 0.016, 1280, 720);
    expect(slotOf(1).style.display).toBe('flex'); // Đồng đội gần <= 12m stays visible!
    expect(slotOf(2).style.display).toBe('none'); // Non-selected enemy > 26m from camera hides

    // Overlap dimming: return camera close and put enemy 2 & 3 at identical screen projection
    cam.position.set(0, 8, 12);
    cam.lookAt(0, 1, 0);
    cam.updateMatrixWorld(true);
    world.fighters[3]!.x = 1.0;
    world.fighters[3]!.z = -0.3;
    overlay.syncNametags(world, getPos, 0, null);
    overlay.update(cam, 0.016, 1280, 720);
    expect(slotOf(2).style.opacity).toBe('1');
    expect(Number(slotOf(3).style.opacity)).toBeLessThan(1);

    overlay.dispose();
  });
});
