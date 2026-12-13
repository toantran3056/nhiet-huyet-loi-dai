import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createAudioEngine, type SfxKind } from '../../../audio';
import { createMatchDebugHud } from '../../../game/debugHud';
import { createMatchPresenter, type FighterPoseSample } from '../../../game/presenter';
import { createWorld, step } from '../../../sim';
import { PHONG_LOI_SKILL } from '../../../sim/skills';
import type { SimEvent } from '../../../sim/types';
import {
  createCharacterAnimController,
  createCharacterRig,
  createBackWeaponArray,
  createLongNguyetKich,
  type CharacterModelHandle,
  type CharacterTextureBundle,
  type WeaponMeshAssets,
} from '../../character';
import {
  VFX_AFTERIMAGE_POOL_SIZE,
  VFX_BAGUA_POOL_SIZE,
  VFX_DASH_STREAK_POOL_SIZE,
  VFX_FOOTPRINT_POOL_SIZE,
  VFX_GROUND_CRACK_POOL_SIZE,
  VFX_LIGHTNING_POOL_SIZE,
  VFX_PARTICLE_POOL_SIZE,
  VFX_PILLAR_POOL_SIZE,
  VFX_RING_POOL_SIZE,
  VFX_WHIRLWIND_POOL_SIZE,
  createVfxSystem,
  getVfxDebugTelemetry,
} from '../index';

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

function createSilentMockAudioContext(): AudioContext {
  const mockParam = () => ({
    value: 0,
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
  });
  return {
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
}

describe('Pooled VFX System & Presenter Event/Audio Integration', () => {
  it('enforces hard pool capacity caps under massive VFX bursts and preserves sim RNG', () => {
    const world = createWorld({
      seed: 13,
      config: { countdownTicks: 0 },
      fighters: [{ id: 0 }, { id: 1 }],
    });
    const initialRng = world.rngState;
    const { model, dispose } = createMockCharacterModel();
    const vfx = createVfxSystem();

    for (let i = 0; i < 400; i += 1) {
      vfx.triggerHit(1, 1.1, 2, 1, 0, i % 2 === 0);
      vfx.triggerKepRelease(2, 2);
      vfx.triggerSlam66(2, 2);
      vfx.triggerLandingDust(0, 0, 12);
      vfx.triggerKepSparkles(0, 0);
      vfx.triggerKepWindowRing(0.5, 1.5, 0.5);
      vfx.triggerHealAura(0, 0);
      vfx.triggerDeathDissolve(1, 1);
      vfx.triggerFootstep(i * 0.1, 0, 0);
      vfx.triggerHitFire(1, 1.1, 2, 1, 0);
      vfx.triggerWhirlwind(1, 1);
      vfx.triggerLightning(2, 2, true);
      vfx.triggerGroundCracks(2, 2);
      vfx.spawnAfterimage(0, model);
      vfx.spawnDashStreak(0, 1, 0, 0, 0, 1, 2.5);
    }

    const stats = vfx.getStats();
    expect(stats.particles).toBeLessThanOrEqual(VFX_PARTICLE_POOL_SIZE);
    expect(stats.afterimages).toBeLessThanOrEqual(VFX_AFTERIMAGE_POOL_SIZE);
    expect(stats.rings).toBeLessThanOrEqual(VFX_RING_POOL_SIZE);
    expect(stats.pillars).toBeLessThanOrEqual(VFX_PILLAR_POOL_SIZE);
    expect(stats.baguaSeals).toBeLessThanOrEqual(VFX_BAGUA_POOL_SIZE);
    expect(stats.dashStreaks).toBeLessThanOrEqual(VFX_DASH_STREAK_POOL_SIZE);
    expect(stats.footprints).toBeLessThanOrEqual(VFX_FOOTPRINT_POOL_SIZE);
    expect(stats.whirlwinds).toBeLessThanOrEqual(VFX_WHIRLWIND_POOL_SIZE);
    expect(stats.lightningBolts).toBeLessThanOrEqual(VFX_LIGHTNING_POOL_SIZE);
    expect(stats.groundCracks).toBeLessThanOrEqual(VFX_GROUND_CRACK_POOL_SIZE);
    expect(stats.activeParticles).toBe(stats.particles);
    expect(world.rngState).toBe(initialRng);

    // Advancing 2 seconds drains all pools cleanly back to 0
    vfx.update(2.0);
    const cleared = vfx.getStats();
    expect(cleared.particles).toBe(0);
    expect(cleared.afterimages).toBe(0);
    expect(cleared.rings).toBe(0);
    expect(cleared.pillars).toBe(0);
    expect(cleared.baguaSeals).toBe(0);
    expect(cleared.dashStreaks).toBe(0);
    expect(cleared.footprints).toBe(0);
    expect(cleared.whirlwinds).toBe(0);
    expect(cleared.lightningBolts).toBe(0);
    expect(cleared.groundCracks).toBe(0);
    expect(cleared.activeEffects).toBe(0);

    vfx.dispose();
    dispose();
  });

  it('activates matching VFX & audio for every sim event, cuts trails smoothly in 3 ticks, and measures <= 1 frame kepWindow latency', () => {
    const m0 = createMockCharacterModel();
    const m1 = createMockCharacterModel();
    const c0 = createCharacterAnimController(m0.model);
    const c1 = createCharacterAnimController(m1.model);
    const scene = new THREE.Scene();
    scene.add(m0.model.group, m1.model.group);

    const world = createWorld({
      seed: 7,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, x: 0, z: 0 },
        { id: 1, x: 0, z: 2.5 },
      ],
    });

    const vfx = createVfxSystem();
    const audioEngine = createAudioEngine({
      createContext: createSilentMockAudioContext,
      storage: { getItem: () => null, setItem: () => {} },
      fetcher: vi.fn(async () => new Response(null, { status: 404 })),
    });
    audioEngine.unlock();

    const playedSfx: SfxKind[] = [];
    const origPlay = audioEngine.playSfx.bind(audioEngine);
    const spyAudio = {
      ...audioEngine,
      playSfx(kind: SfxKind) {
        playedSfx.push(kind);
        return origPlay(kind);
      },
    };

    const presenter = createMatchPresenter(
      [m0.model, m1.model],
      [c0, c1],
      world.fighters,
      { scene, vfx, audio: spyAudio }
    );

    const poses: [FighterPoseSample, FighterPoseSample] = [
      { x: world.fighters[0].x, z: world.fighters[0].z, facing: world.fighters[0].facing },
      { x: world.fighters[1].x, z: world.fighters[1].z, facing: world.fighters[1].facing },
    ];

    // 1. castStart (normal + phongLoi) -> whoosh_light / attack_voice
    presenter.onTickEvents(
      [{ type: 'castStart', tick: 1, actor: 0, targetId: 1, skillId: 'normal' }],
      world
    );
    presenter.onTickEvents(
      [{ type: 'castStart', tick: 2, actor: 0, targetId: 1, skillId: 'phongLoi' }],
      world
    );
    expect(playedSfx).toContain('whoosh_light');
    expect(playedSfx).toContain('attack_voice');

    // 2. Kẹp window opening at tick commit - 8 (22 for phongLoi) -> kep_window SFX (<= 1 frame) + thin spearhead ring
    world.fighters[0].cast = { skillId: 'phongLoi', targetId: 1, tick: 22, committed: false, procs: [], variant: 0 };
    world.fighters[0].state = 'startup';
    presenter.onTickEvents([], world);
    expect(playedSfx).toContain('kep_window');
    expect(audioEngine.getStatus().lastKepWindowLatencyMs!).toBeLessThanOrEqual(16.67);
    expect(vfx.getStats().rings).toBeGreaterThanOrEqual(1);

    // 3. Blade trail activates on fast swing and cuts cleanly within 3 ticks on kep
    vfx.pushBladeTrailSample(0, new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 2, 0));
    vfx.pushBladeTrailSample(0, new THREE.Vector3(0.4, 1, 0.2), new THREE.Vector3(0.8, 2, 0.4));
    expect(vfx.getStats().bladeTrails).toBe(1);

    presenter.onTickEvents(
      [{ type: 'kep', tick: 25, actor: 0, targetId: 1, count: 1 }],
      world
    );
    expect(playedSfx).toContain('kep');
    expect(vfx.getStats().particles).toBeGreaterThanOrEqual(10);
    // Advance 3 ticks (0.05s) -> cut blade trail must vanish
    vfx.update(3 / 60 + 0.005);
    expect(vfx.getStats().bladeTrails).toBe(0);

    // 4. whiff + kepLost -> whiff & kep_lost SFX
    presenter.onTickEvents(
      [
        { type: 'whiff', tick: 30, actor: 0, skillId: 'phongLoi' },
        { type: 'kepLost', tick: 30, actor: 0, targetId: 1, reason: 'whiff' },
      ],
      world
    );
    expect(playedSfx).toContain('whiff');
    expect(playedSfx).toContain('kep_lost');

    // 5. hit (normal, crit, and hit 66 slam) + hurt_voice throttled to max 1 per 0.6s
    vfx.resetRound();
    const hurtCountBefore = playedSfx.filter((k) => k === 'hurt_voice').length;
    presenter.onTickEvents(
      [
        {
          type: 'hit',
          tick: 40,
          actor: 0,
          targetId: 1,
          skillId: 'phongLoi',
          dmg: 40,
          
          evaded: false,
          hitIndex: 0,
          multiplier: 1,
        },
        {
          type: 'hit',
          tick: 46,
          actor: 0,
          targetId: 1,
          skillId: 'phongLoi',
          dmg: 70,
          proc: 'nguTinh',
          evaded: false,
          hitIndex: 1,
          multiplier: 1,
        },
        {
          type: 'hit',
          tick: 66,
          actor: 0,
          targetId: 1,
          skillId: PHONG_LOI_SKILL.id,
          dmg: 80,
          
          evaded: false,
          hitIndex: PHONG_LOI_SKILL.hits.length - 1,
          multiplier: 1,
        },
      ],
      world
    );
    expect(playedSfx).toContain('hit');
    expect(playedSfx).toContain('hit_crit');
    expect(playedSfx).toContain('slam');
    expect(playedSfx).toContain('fx_fire');
    expect(playedSfx).toContain('fx_lightning');
    expect(playedSfx.filter((k) => k === 'hurt_voice').length - hurtCountBefore).toBe(1);
    expect(vfx.getStats().pillars).toBeGreaterThanOrEqual(1);
    expect(vfx.getStats().rings).toBeGreaterThanOrEqual(3);
    expect(vfx.getStats().lightningBolts).toBeGreaterThanOrEqual(2);
    // Slam at multiplier=1 must NOT spawn golden ground cracks (requires multiplier >= 3)
    expect(vfx.getStats().groundCracks).toBe(0);

    // Verify fx_fire throttle (at most once per 6 ticks)
    const fireBeforeThrottle = playedSfx.filter((k) => k === 'fx_fire').length;
    presenter.onTickEvents(
      [
        {
          type: 'hit',
          tick: 70,
          actor: 0,
          targetId: 1,
          skillId: 'phongLoi',
          dmg: 40,
          
          evaded: false,
          hitIndex: 0,
          multiplier: 1,
        },
        {
          type: 'hit',
          tick: 73,
          actor: 0,
          targetId: 1,
          skillId: 'phongLoi',
          dmg: 40,
          
          evaded: false,
          hitIndex: 1,
          multiplier: 1,
        },
        {
          type: 'hit',
          tick: 76,
          actor: 0,
          targetId: 1,
          skillId: 'phongLoi',
          dmg: 40,
          
          evaded: false,
          hitIndex: PHONG_LOI_SKILL.hits.length - 1,
          multiplier: 1,
        },
      ],
      world
    );
    expect(playedSfx.filter((k) => k === 'fx_fire').length - fireBeforeThrottle).toBe(1);

    // 6. kepRelease -> Bagua seal + tall pillars + petals/snowflakes + kep_release SFX; last hit of release adds extra flash
    vfx.resetRound();
    presenter.onTickEvents(
      [
        { type: 'kepRelease', tick: 100, actor: 0, targetId: 1, count: 4, multiplier: 5 },
        {
          type: 'hit',
          tick: 100,
          actor: 0,
          targetId: 1,
          skillId: PHONG_LOI_SKILL.id,
          dmg: 200,
          
          evaded: false,
          hitIndex: 0,
          multiplier: 5,
        },
      ],
      world
    );
    expect(playedSfx).toContain('kep_release');
    expect(vfx.getStats().baguaSeals).toBe(1);
    expect(vfx.getStats().pillars).toBe(3); // 2 from kepRelease + 1 from the slam (the single Phong Lôi hit is also the last hit)
    expect(vfx.getStats().particles).toBeGreaterThanOrEqual(35);

    vfx.resetRound();
    presenter.onTickEvents(
      [
        {
          type: 'hit',
          tick: 136,
          actor: 0,
          targetId: 1,
          skillId: PHONG_LOI_SKILL.id,
          dmg: 400,
          
          evaded: false,
          hitIndex: PHONG_LOI_SKILL.hits.length - 1,
          multiplier: 5,
        },
      ],
      world
    );
    // Final hit of release triggers Bagua=0 (only on hit #0) + extra release flash rings, lightning & golden ground cracks
    expect(vfx.getStats().baguaSeals).toBe(0);
    expect(vfx.getStats().rings).toBeGreaterThanOrEqual(4);
    expect(vfx.getStats().lightningBolts).toBeGreaterThanOrEqual(2);
    expect(vfx.getStats().groundCracks).toBe(1);
    expect(vfx.getStats().particles).toBeGreaterThanOrEqual(30);

    // 7. potion (hp) -> green heal aura + potion SFX
    vfx.resetRound();
    presenter.onTickEvents([{ type: 'potion', tick: 110, actor: 0, kind: 'hp', amount: 200 }], world);
    expect(playedSfx).toContain('potion');
    expect(vfx.getStats().rings).toBe(1);
    expect(vfx.getStats().pillars).toBe(1);
    expect(vfx.getStats().particles).toBeGreaterThanOrEqual(10);

    // 8. death + roundEnd -> dissolve motes + death_voice + ko SFX (once per tick) + round_win
    vfx.resetRound();
    const koCountBefore = playedSfx.filter((k) => k === 'ko').length;
    presenter.onTickEvents(
      [
        { type: 'death', tick: 120, actor: 1, killerId: 0 },
        { type: 'roundEnd', tick: 120, round: 1, winner: 0 },
      ],
      world
    );
    expect(playedSfx).toContain('death_voice');
    expect(playedSfx).toContain('round_win');
    expect(playedSfx.filter((k) => k === 'ko').length - koCountBefore).toBe(1);
    expect(vfx.getStats().particles).toBeGreaterThanOrEqual(18);

    // 9. Running full phongLoi sim step -> update() generates afterimages + blade trail + dash/whoosh_heavy/jump/land SFX
    vfx.resetRound();
    world.fighters[0].state = 'idle';
    world.fighters[0].cast = null;
    world.fighters[1].hp = 1000;
    world.fighters[1].state = 'idle';
    const castEvs = step(world, [
      { actor: 0, type: 'target', targetId: 1 },
      { actor: 0, type: 'skill', skillId: 'phongLoi' },
    ]);
    presenter.onTickEvents(castEvs, world);
    let maxAfterimagesSeen = 0;
    let maxBladeTrailsSeen = 0;
    let maxWhirlwindsSeen = 0;
    for (let t = 0; t < 105; t += 1) {
      const evs: SimEvent[] = step(world, []);
      presenter.onTickEvents(evs, world);
      poses[0] = { x: world.fighters[0].x, z: world.fighters[0].z, facing: world.fighters[0].facing };
      poses[1] = { x: world.fighters[1].x, z: world.fighters[1].z, facing: world.fighters[1].facing };
      presenter.update(world, poses, poses, 0, 1 / 60);
      const st = presenter.getVfxStats();
      maxAfterimagesSeen = Math.max(maxAfterimagesSeen, st.afterimages);
      maxBladeTrailsSeen = Math.max(maxBladeTrailsSeen, st.bladeTrails);
      maxWhirlwindsSeen = Math.max(maxWhirlwindsSeen, st.whirlwinds);
    }
    expect(maxAfterimagesSeen).toBeGreaterThanOrEqual(3);
    expect(maxBladeTrailsSeen).toBe(1);
    expect(maxWhirlwindsSeen).toBeGreaterThanOrEqual(1);
    expect(playedSfx).toContain('dash');
    expect(playedSfx).toContain('whoosh_heavy');
    expect(playedSfx).toContain('land');
    expect(playedSfx).toContain('fx_whirlwind');

    // Shared debug telemetry reflects active stats for debugHud
    const telem = getVfxDebugTelemetry();
    expect(telem.activeEffects).toBe(presenter.getVfxStats().activeEffects);
    expect(telem.activeParticles).toBe(presenter.getVfxStats().activeParticles);

    if (typeof document !== 'undefined') {
      const container = document.createElement('div');
      const hud = createMatchDebugHud(container, true);
      hud.update(world, {
        fps: 60,
        hit: 0,
        kep: 0,
        kepRelease: 0,
        kepLost: 0,
        whiff: 0,
        totalDamageP0: 0,
        scriptMode: null,
        scriptDone: false,
        recentEvents: [],
      });
      const vfxEl = container.querySelector('[data-testid="debug-vfx-stats"]') as HTMLElement | null;
      expect(vfxEl).not.toBeNull();
      expect(vfxEl!.textContent).toContain('VFX:');
      expect(vfxEl!.textContent).toContain('Hạt:');
      hud.dispose();
    }

    presenter.dispose();
    audioEngine.dispose();
    m0.dispose();
    m1.dispose();
  });
});

describe('Phong Loi presenter dispatch (16y)', () => {
  it('commit starts the rain from the pending hit, hit blasts it, evaded cancels it', () => {
    const m0 = createMockCharacterModel();
    const m1 = createMockCharacterModel();
    const scene = new THREE.Scene();
    scene.add(m0.model.group, m1.model.group);
    const world = createWorld({
      seed: 7,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, x: 0, z: 0 },
        { id: 1, x: 0, z: 2.5 },
      ],
    });
    const vfx = createVfxSystem();
    const presenter = createMatchPresenter(
      [m0.model, m1.model],
      [createCharacterAnimController(m0.model), createCharacterAnimController(m1.model)],
      world.fighters,
      { scene, vfx }
    );
    const commit: SimEvent = { type: 'commit', tick: 30, actor: 0, targetId: 1, skillId: 'phongLoi' };
    // No scheduled hit (dodged / nothing queued): no rain.
    presenter.onTickEvents([commit], world);
    expect(vfx.getActivePhongLoiFx()).toBe(0);

    world.pendingHits.push({
      id: 1, attackerId: 0, targetId: 1, skillId: 'phongLoi', hitIndex: 0, triggerTick: 66,
      baseDamage: 280, multiplier: 1, bonus: 0, procs: [],
    });
    presenter.onTickEvents([commit], world);
    expect(vfx.getActivePhongLoiFx()).toBe(1);
    const hit: SimEvent = {
      type: 'hit', tick: 66, actor: 0, targetId: 1, skillId: 'phongLoi', dmg: 280,
      evaded: false, hitIndex: PHONG_LOI_SKILL.hits.length - 1, multiplier: 1,
    };
    presenter.onTickEvents([hit], world);
    expect(vfx.getActivePhongLoiFx()).toBe(1);

    vfx.resetRound();
    presenter.onTickEvents([commit], world);
    presenter.onTickEvents([{ ...hit, evaded: true } as SimEvent], world);
    vfx.update(0.1);
    vfx.update(2);
    expect(vfx.getActivePhongLoiFx()).toBe(0);
    presenter.dispose();
    vfx.dispose();
    m0.dispose();
    m1.dispose();
  });
});
