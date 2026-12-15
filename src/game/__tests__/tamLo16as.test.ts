import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createAudioEngine, type AudioEngineHandle } from '../../audio';
import { createTamLoWorld, step } from '../../sim';
import { PHONG_LOI_SKILL } from '../../sim/skills';
import { createTamLoMinion } from '../../sim/tamLo/tamLo';
import type { SimEvent, World } from '../../sim/types';
import {
  createBackWeaponArray,
  createCharacterAnimController,
  createCharacterRig,
  createLongNguyetKich,
  type CharacterModelHandle,
  type CharacterTextureBundle,
  type WeaponMeshAssets,
} from '../../render';
import { applyTeamColor } from '../../render/character/teamColors';
import { shouldShowTamLoTargetAtPoint } from '../../render/tamLoFogGate';
import { createVfxSystem, type VfxSystemHandle } from '../../render/vfx';
import { createPhongLoiFx, type PhongLoiParticleSink } from '../../render/vfx/phongLoiFx';
import { createMatchPresenter, resolveActorPos } from '../presenter';

function createMockCharacterModel(): { model: CharacterModelHandle; dispose: () => void } {
  const rig = createCharacterRig();
  const texData = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1);
  texData.needsUpdate = true;
  const textures: CharacterTextureBundle = {
    envMap: texData,
    dispose: () => texData.dispose(),
  };

  const headGeo = new THREE.ConeGeometry(0.03, 1.13, 6);
  headGeo.translate(0, 0.565, 0);
  const pomGeo = new THREE.ConeGeometry(0.03, 0.3, 6);
  pomGeo.translate(0, 0.15, 0);
  const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff });
  const pomMat = new THREE.MeshStandardMaterial({ color: 0xffffff });
  const assets: WeaponMeshAssets = {
    headGeometry: headGeo,
    headMaterial: headMat,
    pommelGeometry: pomGeo,
    pommelMaterial: pomMat,
  };

  const weapon = createLongNguyetKich(rig, textures, assets);
  const backWeapons = createBackWeaponArray(rig, textures, assets, 'azure');
  const group = new THREE.Group();
  group.add(rig.rootBone);

  const model: CharacterModelHandle = {
    group,
    variant: 'azure',
    rig,
    weapon,
    backWeapons,
    weaponTip: weapon.weaponTip,
    stats: {
      drawCalls: 9,
      solidDrawCalls: 9,
      outlineDrawCalls: 0,
      triangles: 5000,
      solidTriangles: 5000,
      outlineTriangles: 0,
      boneCount: rig.bones.length,
      generationMs: 1,
    },
    dispose: () => {
      weapon.dispose();
      backWeapons.dispose();
      headGeo.dispose();
      pomGeo.dispose();
      headMat.dispose();
      pomMat.dispose();
      textures.dispose();
    },
  };

  return { model, dispose: () => model.dispose() };
}

function createMockVfx() {
  const group = new THREE.Group();
  const triggerPhongLoiRain = vi.fn();
  const trackPhongLoiFx = vi.fn();
  const triggerPhongLoiBlast = vi.fn();
  const cancelPhongLoiFx = vi.fn();
  const triggerHit = vi.fn();
  const triggerHitFire = vi.fn();
  const triggerSlam66 = vi.fn();
  const triggerLightning = vi.fn();
  const triggerGroundCracks = vi.fn();
  const triggerKepRelease = vi.fn();
  const triggerReflect = vi.fn();
  const triggerHealAura = vi.fn();
  const triggerSpearLaunch = vi.fn();
  const setFighterRage = vi.fn();
  const setFighterTocKich = vi.fn();
  const triggerDeathDissolve = vi.fn();

  const vfx: VfxSystemHandle = {
    group,
    poolCaps: {
      particles: 0,
      afterimages: 0,
      rings: 0,
      pillars: 0,
      baguaSeals: 0,
      dashStreaks: 0,
      footprints: 0,
      whirlwinds: 0,
      lightningBolts: 0,
      groundCracks: 0,
      poisonMists: 0,
      rageAuras: 0,
      tocKichAuras: 0,
      teamAuras: 0,
      bladeTrails: 0,
      dashRibbons: 0,
    },
    warmup: vi.fn(),
    spawnAfterimage: vi.fn(),
    spawnDashStreak: vi.fn(),
    pushDashRibbonSample: vi.fn(),
    pushBladeTrailSample: vi.fn(),
    clearActorAttackVfx: vi.fn(),
    triggerHit,
    triggerSpearLaunch,
    getActiveSpears: () => 0,
    setSwordGlow: vi.fn(),
    triggerSwordSlash: vi.fn(),
    triggerSwordSparks: vi.fn(),
    triggerGlint: vi.fn(),
    triggerSwordFlash: vi.fn(),
    triggerDaoSlash: vi.fn(),
    triggerDaoSplashRing: vi.fn(),
    triggerThienMaQuangHuyet: vi.fn(),
    triggerReflect,
    triggerHitFire,
    triggerWhirlwind: vi.fn(),
    triggerLightning,
    triggerGroundCracks,
    triggerKepRelease,
    triggerLongNham: vi.fn(),
    triggerBangPhien: vi.fn(),
    triggerReleaseLastHitFlash: vi.fn(),
    triggerSlam66,
    triggerPhongLoiRain,
    trackPhongLoiFx,
    triggerPhongLoiBlast,
    cancelPhongLoiFx,
    getActivePhongLoiFx: () => 0,
    triggerLandingDust: vi.fn(),
    triggerKepSparkles: vi.fn(),
    triggerKepWindowRing: vi.fn(),
    triggerHealAura,
    triggerBaoDocMist: vi.fn(),
    setFighterRage,
    setFighterTocKich,
    setFighterTeamAura: vi.fn(),
    triggerDeathDissolve,
    triggerFootstep: vi.fn(),
    emitKinhCongDust: vi.fn(),
    resetRound: vi.fn(),
    update: vi.fn(),
    getStats: () => ({
      activeEffects: 0,
      activeParticles: 0,
      particles: 0,
      afterimages: 0,
      rings: 0,
      pillars: 0,
      baguaSeals: 0,
      dashStreaks: 0,
      footprints: 0,
      whirlwinds: 0,
      lightningBolts: 0,
      groundCracks: 0,
      poisonMists: 0,
      rageAuras: 0,
      tocKichAuras: 0,
      teamAuras: 0,
      bladeTrails: 0,
      dashRibbons: 0,
    }),
    dispose: vi.fn(),
  };

  return {
    vfx,
    triggerPhongLoiRain,
    trackPhongLoiFx,
    triggerPhongLoiBlast,
    cancelPhongLoiFx,
    triggerHit,
    triggerHitFire,
    triggerSlam66,
    triggerLightning,
    triggerGroundCracks,
    triggerKepRelease,
    triggerReflect,
    triggerHealAura,
    triggerSpearLaunch,
    setFighterRage,
    setFighterTocKich,
    triggerDeathDissolve,
  };
}

function createSilentAudio(): AudioEngineHandle {
  const mockParam = () => ({
    value: 0,
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
  });
  const ctx = {
    state: 'running' as AudioContextState,
    currentTime: 0,
    sampleRate: 44100,
    destination: {} as AudioDestinationNode,
    resume: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    createGain: vi.fn(() => ({ gain: mockParam(), connect: vi.fn() })),
    createDynamicsCompressor: vi.fn(() => ({
      threshold: mockParam(),
      knee: mockParam(),
      ratio: mockParam(),
      attack: mockParam(),
      release: mockParam(),
      connect: vi.fn(),
    })),
    createOscillator: vi.fn(() => ({
      type: 'sine',
      frequency: mockParam(),
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    })),
    createBufferSource: vi.fn(() => ({
      buffer: null,
      loop: false,
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    })),
    createBiquadFilter: vi.fn(() => ({
      type: 'lowpass',
      frequency: mockParam(),
      Q: mockParam(),
      connect: vi.fn(),
    })),
    createBuffer: vi.fn((c: number, len: number, sr: number) => ({
      numberOfChannels: c,
      length: len,
      sampleRate: sr,
      duration: len / sr,
      getChannelData: () => new Float32Array(len),
    })),
    decodeAudioData: vi.fn(async () => null),
  } as unknown as AudioContext;
  const audio = createAudioEngine({
    createContext: () => ctx,
    storage: { getItem: () => null, setItem: () => {} },
    fetcher: vi.fn(async () => new Response(null, { status: 404 })),
  });
  audio.setMuted(true);
  return audio;
}

function makeTamLoWorld(): World {
  const world = createTamLoWorld({
    seed: 1645,
    players: [
      { name: 'Hero', characterId: 'thietThuong', teamId: 0 },
      { name: 'Enemy', characterId: 'thietThuong', teamId: 1 },
    ],
  });
  for (let i = 0; i < 300 && world.phase !== 'fighting'; i += 1) step(world);
  return world;
}

describe('16as resolveActorPos pure helper', () => {
  it('returns null when actor is absent from world and no visual/tamLo/cached pos exists', () => {
    const world = makeTamLoWorld();
    expect(resolveActorPos(world, 999999)).toBeNull();
    expect(resolveActorPos(world, 999999, null, null, null)).toBeNull();
  });

  it('prefers visualPos > tamLoPos > live world actor > cachedPos', () => {
    const world = makeTamLoWorld();
    const minion = createTamLoMinion(8801, 'melee', 'mid', 1, 24, -18, 0, 0);
    world.minions.push(minion);

    expect(resolveActorPos(world, minion.id, { x: 1, z: 2 }, { x: 3, z: 4 }, { x: 5, z: 6 })).toEqual({ x: 1, z: 2 });
    expect(resolveActorPos(world, minion.id, null, { x: 3, z: 4 }, { x: 5, z: 6 })).toEqual({ x: 3, z: 4 });
    expect(resolveActorPos(world, minion.id, null, null, { x: 5, z: 6 })).toEqual({ x: 24, z: -18 });

    world.minions.length = 0;
    expect(resolveActorPos(world, minion.id, null, null, { x: 5, z: 6 })).toEqual({ x: 5, z: 6 });
    expect(resolveActorPos(world, minion.id)).toBeNull();
  });
});

describe('16as stray VFX at (0,0) prevention & fog gate', () => {
  it('never spawns Phong Loi rain, blast, slam, lightning, or actor VFX at (0,0) when target minion never existed', () => {
    const world = makeTamLoWorld();
    const hero = world.fighters.find((f) => f.teamId === 0)!;
    const enemy = world.fighters.find((f) => f.teamId === 1)!;
    hero.x = -30;
    hero.z = -30;

    const m0 = createMockCharacterModel();
    const m1 = createMockCharacterModel();
    const scene = new THREE.Scene();
    scene.add(m0.model.group, m1.model.group);
    const mockVfx = createMockVfx();
    const audio = createSilentAudio();

    const presenter = createMatchPresenter(
      [m0.model, m1.model],
      [createCharacterAnimController(m0.model), createCharacterAnimController(m1.model)],
      [hero, enemy],
      { scene, vfx: mockVfx.vfx, audio, localPlayerId: hero.id, skipTamLoAssetFetch: true }
    );

    const missingMinionId = 999001;
    world.pendingHits.push({
      id: 1,
      attackerId: hero.id,
      targetId: missingMinionId,
      skillId: 'phongLoi',
      hitIndex: 0,
      triggerTick: 66,
      baseDamage: 280,
      multiplier: 2,
      bonus: 0,
      procs: [],
    });

    const events: SimEvent[] = [
      { type: 'commit', tick: 30, actor: hero.id, targetId: missingMinionId, skillId: 'phongLoi' },
      {
        type: 'hit',
        tick: 66,
        actor: hero.id,
        targetId: missingMinionId,
        skillId: 'phongLoi',
        dmg: 560,
        evaded: false,
        hitIndex: PHONG_LOI_SKILL.hits.length - 1,
        multiplier: 2,
      },
      { type: 'kepRelease', tick: 30, actor: hero.id, targetId: missingMinionId, count: 1, multiplier: 2 },
      { type: 'potion', tick: 31, actor: 999002, kind: 'hp', amount: 200 },
      { type: 'reflect', tick: 32, actor: 999002, attackerId: hero.id, dmg: 0 },
      { type: 'rageStart', tick: 33, actor: 999002 },
      { type: 'tocKichStart', tick: 34, actor: 999002, targetId: missingMinionId },
      { type: 'proc', tick: 35, actor: 999002, targetId: missingMinionId, procId: 'hutMau', dmg: 0 },
      { type: 'proc', tick: 36, actor: 999002, targetId: missingMinionId, procId: 'nhatDiem' },
    ];

    presenter.onTickEvents(events, world);

    expect(mockVfx.triggerPhongLoiRain).not.toHaveBeenCalled();
    expect(mockVfx.triggerPhongLoiBlast).not.toHaveBeenCalled();
    expect(mockVfx.triggerSlam66).not.toHaveBeenCalled();
    expect(mockVfx.triggerLightning).not.toHaveBeenCalled();
    expect(mockVfx.triggerHit).not.toHaveBeenCalled();
    expect(mockVfx.triggerHitFire).not.toHaveBeenCalled();
    expect(mockVfx.triggerKepRelease).not.toHaveBeenCalled();
    expect(mockVfx.triggerHealAura).not.toHaveBeenCalled();
    expect(mockVfx.triggerReflect).not.toHaveBeenCalled();
    expect(mockVfx.triggerSpearLaunch).not.toHaveBeenCalled();
    expect(mockVfx.setFighterRage).not.toHaveBeenCalled();
    expect(mockVfx.setFighterTocKich).not.toHaveBeenCalled();

    presenter.dispose();
    m0.dispose();
    m1.dispose();
  });

  it('uses last-known minion position when Phong Loi target dies between castStart and commit/hit', () => {
    const world = makeTamLoWorld();
    const hero = world.fighters.find((f) => f.teamId === 0)!;
    const enemy = world.fighters.find((f) => f.teamId === 1)!;
    hero.x = 24;
    hero.z = -17;
    const minion = createTamLoMinion(8802, 'melee', 'mid', 1, 27.5, -19.25, 0, 0);
    minion.visibleMask = 3; // visible to team 0
    world.minions.push(minion);

    const m0 = createMockCharacterModel();
    const m1 = createMockCharacterModel();
    const scene = new THREE.Scene();
    scene.add(m0.model.group, m1.model.group);
    const mockVfx = createMockVfx();
    const audio = createSilentAudio();

    const presenter = createMatchPresenter(
      [m0.model, m1.model],
      [createCharacterAnimController(m0.model), createCharacterAnimController(m1.model)],
      [hero, enemy],
      { scene, vfx: mockVfx.vfx, audio, localPlayerId: hero.id, skipTamLoAssetFetch: true }
    );

    presenter.onTickEvents(
      [{ type: 'castStart', tick: 1, actor: hero.id, targetId: minion.id, skillId: 'phongLoi' }],
      world
    );

    // Minion dies and is removed from world.minions before commit
    world.minions = world.minions.filter((m) => m.id !== minion.id);
    world.pendingHits.push({
      id: 2,
      attackerId: hero.id,
      targetId: minion.id,
      skillId: 'phongLoi',
      hitIndex: 0,
      triggerTick: 66,
      baseDamage: 280,
      multiplier: 1,
      bonus: 0,
      procs: [],
    });

    presenter.onTickEvents(
      [{ type: 'commit', tick: 30, actor: hero.id, targetId: minion.id, skillId: 'phongLoi' }],
      world
    );
    expect(mockVfx.triggerPhongLoiRain).toHaveBeenCalledTimes(1);
    expect(mockVfx.triggerPhongLoiRain.mock.calls[0]![1]).toBeCloseTo(27.5, 4);
    expect(mockVfx.triggerPhongLoiRain.mock.calls[0]![2]).toBeCloseTo(-19.25, 4);

    presenter.onTickEvents(
      [
        {
          type: 'hit',
          tick: 66,
          actor: hero.id,
          targetId: minion.id,
          skillId: 'phongLoi',
          dmg: 280,
          evaded: false,
          hitIndex: PHONG_LOI_SKILL.hits.length - 1,
          multiplier: 1,
        },
      ],
      world
    );
    expect(mockVfx.triggerPhongLoiBlast).toHaveBeenCalledTimes(1);
    expect(mockVfx.triggerPhongLoiBlast.mock.calls[0]![1]).toBeCloseTo(27.5, 4);
    expect(mockVfx.triggerPhongLoiBlast.mock.calls[0]![2]).toBeCloseTo(-19.25, 4);
    expect(mockVfx.triggerSlam66).toHaveBeenCalledWith(27.5, -19.25);

    presenter.dispose();
    m0.dispose();
    m1.dispose();
  });

  it('suppresses VFX at unseen fog points even when target minion was removed after death', () => {
    const world = makeTamLoWorld();
    const hero = world.fighters.find((f) => f.teamId === 0)!;
    const enemy = world.fighters.find((f) => f.teamId === 1)!;
    hero.x = -74;
    hero.z = -74;
    enemy.x = 68;
    enemy.z = 68;
    enemy.visibleMask = 2; // hidden in fog from team 0

    const fogMinion = createTamLoMinion(8803, 'melee', 'mid', 1, 66, 66, 0, 0);
    fogMinion.visibleMask = 2;
    world.minions.push(fogMinion);

    const m0 = createMockCharacterModel();
    const m1 = createMockCharacterModel();
    const scene = new THREE.Scene();
    scene.add(m0.model.group, m1.model.group);
    const mockVfx = createMockVfx();
    const audio = createSilentAudio();

    const presenter = createMatchPresenter(
      [m0.model, m1.model],
      [createCharacterAnimController(m0.model), createCharacterAnimController(m1.model)],
      [hero, enemy],
      { scene, vfx: mockVfx.vfx, audio, localPlayerId: hero.id, skipTamLoAssetFetch: true }
    );

    presenter.onTickEvents(
      [{ type: 'castStart', tick: 1, actor: enemy.id, targetId: fogMinion.id, skillId: 'phongLoi' }],
      world
    );
    world.minions = world.minions.filter((m) => m.id !== fogMinion.id);
    expect(shouldShowTamLoTargetAtPoint(world, fogMinion.id, 66, 66, 0)).toBe(false);

    world.pendingHits.push({
      id: 3,
      attackerId: enemy.id,
      targetId: fogMinion.id,
      skillId: 'phongLoi',
      hitIndex: 0,
      triggerTick: 66,
      baseDamage: 280,
      multiplier: 1,
      bonus: 0,
      procs: [],
    });

    presenter.onTickEvents(
      [
        { type: 'commit', tick: 30, actor: enemy.id, targetId: fogMinion.id, skillId: 'phongLoi' },
        {
          type: 'hit',
          tick: 66,
          actor: enemy.id,
          targetId: fogMinion.id,
          skillId: 'phongLoi',
          dmg: 280,
          evaded: false,
          hitIndex: PHONG_LOI_SKILL.hits.length - 1,
          multiplier: 1,
        },
      ],
      world
    );

    expect(mockVfx.triggerPhongLoiRain).not.toHaveBeenCalled();
    expect(mockVfx.triggerPhongLoiBlast).not.toHaveBeenCalled();
    expect(mockVfx.triggerHit).not.toHaveBeenCalled();

    presenter.dispose();
    m0.dispose();
    m1.dispose();
  });
});

describe('16as pooled VFX visibility before start', () => {
  it('keeps PhongLoiFx and VfxSystem pooled meshes hidden until active', () => {
    const sink: PhongLoiParticleSink = { spark: () => {}, puff: () => {} };
    const pl = createPhongLoiFx(sink);
    const plMeshes = pl.group.children.filter((c): c is THREE.Mesh => c instanceof THREE.Mesh);
    expect(plMeshes.length).toBeGreaterThan(0);
    for (const m of plMeshes) expect(m.visible).toBe(false);

    pl.start(0, 10, 12, 0.6, 1, true);
    pl.update(0.2);
    expect(plMeshes.some((m) => m.visible)).toBe(true);

    pl.clear();
    for (const m of plMeshes) expect(m.visible).toBe(false);
    pl.dispose();

    const isEffectivelyVisible = (obj: THREE.Object3D): boolean => {
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (!cur.visible) return false;
        cur = cur.parent;
      }
      return true;
    };

    const vfx = createVfxSystem();
    const visibleAtInit: string[] = [];
    vfx.group.traverse((obj) => {
      if ((obj instanceof THREE.Mesh || obj instanceof THREE.Points) && isEffectivelyVisible(obj)) {
        visibleAtInit.push(obj.name || obj.type);
      }
    });
    expect(visibleAtInit).toEqual([]);

    vfx.triggerHit(10, 1, 10, 1, 0, false);
    vfx.update(0.016);
    vfx.resetRound();
    const visibleAfterReset: string[] = [];
    vfx.group.traverse((obj) => {
      if ((obj instanceof THREE.Mesh || obj instanceof THREE.Points) && isEffectivelyVisible(obj)) {
        visibleAfterReset.push(obj.name || obj.type);
      }
    });
    expect(visibleAfterReset).toEqual([]);
    vfx.dispose();
  });
});

describe('16as red minion cape tinting', () => {
  it('leaves azure minions untouched and applies hue-masked shader to crimson minions while keeping roughness', () => {
    const azMat = new THREE.MeshStandardMaterial({ roughness: 0.82 });
    expect(applyTeamColor(azMat, 'minionMelee', 'azure')).toBe(false);
    expect(applyTeamColor(azMat, 'minionRanged', 'azure')).toBe(false);

    const crMelee = new THREE.MeshStandardMaterial({ roughness: 0.82 });
    const crRanged = new THREE.MeshStandardMaterial({ roughness: 0.82 });
    expect(applyTeamColor(crMelee, 'minionMelee', 'crimson')).toBe(true);
    expect(applyTeamColor(crRanged, 'minionRanged', 'crimson')).toBe(true);
    expect(crMelee.roughness).toBeCloseTo(0.82, 5);
    expect(crRanged.roughness).toBeCloseTo(0.82, 5);
    expect(crMelee.customProgramCacheKey?.()).toContain('minionMelee-crimson');
    expect(crRanged.customProgramCacheKey?.()).toContain('minionRanged-crimson');

    azMat.dispose();
    crMelee.dispose();
    crRanged.dispose();
  });
});
