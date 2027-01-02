import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
  DEFAULT_MASTER_GAIN,
  DEFAULT_MUSIC_GAIN,
  DEFAULT_SFX_GAIN,
  createAudioEngine,
} from '../../audio';
import {
  createBackWeaponArray,
  createCharacterAnimController,
  createCharacterRig,
  createLongNguyetKich,
  type ArenaSceneHandle,
  type CharacterModelHandle,
  type CharacterTextureBundle,
  type WeaponMeshAssets,
} from '../../render';
import { createVfxSystem } from '../../render/vfx';
import { createWorld, step } from '../../sim';
import type { SimEvent } from '../../sim/types';
import { formatOpponentDisplayName, formatTeamBotDisplayName } from '../../i18n';
import { createMatchHud, createResultScreen, createSelectScreen, createUiAudioController } from '../../ui';
import { createOrbitCamera } from '../camera';
import {
  DEFAULT_MATCH_CONFIG,
  createFlowMachine,
  getOpponentVariant,
  parseAiDifficultyParam,
} from '../flow';
import { createMatchInput } from '../input';
import { createArenaMarkers } from '../markers';
import { createFixedStepAccumulator, FIXED_DT, MAX_STEPS_PER_FRAME } from '../match';
import { createMatchPresenter, type FighterPoseSample } from '../presenter';
import { SETTINGS_STORAGE_KEY, createSettingsStore } from '../settings';
import { createMatchStatsTracker } from '../stats';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem(k: string) {
      return map.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      map.set(k, v);
    },
  };
}

function createSilentAudioEnv() {
  const oscillators: Array<{ start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }> = [];
  const makeParam = (initial = 1) => {
    const p = {
      value: initial,
      setValueAtTime: vi.fn((v: number) => {
        p.value = v;
      }),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    };
    return p;
  };
  const ctx = {
    state: 'running' as AudioContextState,
    currentTime: 0,
    sampleRate: 44100,
    destination: {} as AudioDestinationNode,
    resume: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    createGain: vi.fn(() => ({ gain: makeParam(1), connect: vi.fn() })),
    createDynamicsCompressor: vi.fn(() => ({
      threshold: makeParam(-14),
      knee: makeParam(18),
      ratio: makeParam(6),
      attack: makeParam(0.003),
      release: makeParam(0.15),
      connect: vi.fn(),
    })),
    createOscillator: vi.fn(() => {
      const node = {
        type: 'sine' as OscillatorType,
        frequency: makeParam(440),
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
      oscillators.push(node);
      return node;
    }),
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
      frequency: makeParam(350),
      Q: makeParam(1),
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

  return { ctx, oscillators };
}

class StubEventTarget {
  listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  addEventListener(type: string, fn: EventListenerOrEventListenerObject): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }
  removeEventListener(type: string, fn: EventListenerOrEventListenerObject): void {
    this.listeners.get(type)?.delete(fn);
  }
  dispatchEvent(ev: { type: string }): void {
    const set = this.listeners.get(ev.type);
    if (!set) return;
    for (const fn of set) {
      if (typeof fn === 'function') fn(ev as Event);
      else fn.handleEvent(ev as Event);
    }
  }
  totalListenerCount(): number {
    let n = 0;
    for (const set of this.listeners.values()) n += set.size;
    return n;
  }
}

class StubElement extends StubEventTarget {
  tagName: string;
  children: StubElement[] = [];
  parentNode: StubElement | null = null;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  className = '';
  textContent = '';
  title = '';
  src = '';
  alt = '';
  type = '';
  disabled = false;

  constructor(tagName: string) {
    super();
    this.tagName = tagName.toUpperCase();
  }
  setAttribute(k: string, v: string): void {
    this.attributes.set(k, v);
  }
  getAttribute(k: string): string | null {
    return this.attributes.get(k) ?? null;
  }
  appendChild(child: StubElement): StubElement {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  append(...nodes: StubElement[]): void {
    for (const n of nodes) this.appendChild(n);
  }
  replaceChildren(...nodes: StubElement[]): void {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    for (const n of nodes) this.appendChild(n);
  }
  remove(): void {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 1280, height: 720 };
  }
  querySelector(selector: string): StubElement | null {
    const m = selector.match(/^\[data-testid="([^"]+)"\]$/);
    if (!m) return null;
    const targetId = m[1];
    const visit = (node: StubElement): StubElement | null => {
      if (node.dataset.testid === targetId) return node;
      for (const ch of node.children) {
        const hit = visit(ch);
        if (hit) return hit;
      }
      return null;
    };
    return visit(this);
  }
}

function installGlobalDomStub() {
  const prevWin = (globalThis as { window?: unknown }).window;
  const prevDoc = (globalThis as { document?: unknown }).document;
  const winStub = Object.assign(new StubEventTarget(), {
    location: { search: '' },
  });
  const docStub = new StubEventTarget() as StubEventTarget & {
    hidden: boolean;
    createElement: (tag: string) => StubElement;
    createElementNS: (_ns: string, tag: string) => StubElement;
    createTextNode: (text: string) => StubElement;
  };
  docStub.hidden = false;
  docStub.createElement = (tag: string) => new StubElement(tag);
  docStub.createElementNS = (_ns: string, tag: string) => new StubElement(tag);
  docStub.createTextNode = (text: string) => {
    const node = new StubElement('#text');
    node.textContent = text;
    return node;
  };

  (globalThis as { window?: unknown }).window = winStub;
  (globalThis as { document?: unknown }).document = docStub;

  return {
    winStub,
    docStub,
    restore: () => {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
      if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = prevDoc;
    },
  };
}

function createMockCharacterModel(): CharacterModelHandle {
  const rig = createCharacterRig();
  const texData = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1);
  texData.needsUpdate = true;
  const textures: CharacterTextureBundle = {
    envMap: texData,
    dispose: () => texData.dispose(),
  };

  const headGeo = new THREE.ConeGeometry(0.03, 1.13, 6);
  const pomGeo = new THREE.ConeGeometry(0.03, 0.3, 6);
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

  return {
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
}

function countSceneObjects(root: THREE.Object3D): number {
  let count = 0;
  root.traverse(() => {
    count += 1;
  });
  return count;
}

describe('Phase 6 Flow Machine, Settings, Stats, HUD, and 5-Rematch Cleanup', () => {
  let restoreDom: (() => void) | null = null;

  afterEach(() => {
    restoreDom?.();
    restoreDom = null;
  });

  it('enforces valid screen transitions across title -> select -> loading -> match <-> paused -> result -> rematch', () => {
    const flow = createFlowMachine();
    const seen: string[] = [];
    const unsub = flow.subscribe((snap) => seen.push(snap.state));

    expect(flow.state).toBe('title');
    // Invalid transitions stay blocked
    expect(flow.dispatch({ type: 'PAUSE' })).toBe(false);
    expect(flow.dispatch({ type: 'LOAD_COMPLETE' })).toBe(false);

    expect(flow.dispatch({ type: 'START_FROM_TITLE' })).toBe(true);
    expect(flow.state).toBe('select');
    expect(getOpponentVariant('crimson')).toBe('azure');
    expect(getOpponentVariant('azure')).toBe('crimson');

    expect(
      flow.dispatch({
        type: 'ENTER_MATCH',
        config: { playerVariant: 'crimson', rounds: 5, aiDifficulty: 'hard', opponentPotions: true },
      })
    ).toBe(true);
    expect(flow.state).toBe('loading');
    expect(flow.config.playerVariant).toBe('crimson');
    expect(flow.config.rounds).toBe(5);
    expect(flow.config.aiDifficulty).toBe('hard');
    expect(flow.config.opponentPotions).toBe(true);

    expect(flow.dispatch({ type: 'LOAD_COMPLETE' })).toBe(true);
    expect(flow.state).toBe('match');

    expect(flow.dispatch({ type: 'PAUSE' })).toBe(true);
    expect(flow.state).toBe('paused');
    expect(flow.dispatch({ type: 'RESUME' })).toBe(true);
    expect(flow.state).toBe('match');

    const summary = {
      winner: 0,
      scores: [3, 1] as const,
      roundsPlayed: 4,
      playerVariant: 'crimson' as const,
      opponentVariant: 'azure' as const,
      stats: [
        { totalDamage: 3200, kepCount: 9, maxRelease: 1120, whiffCount: 1, hpPotionsUsed: 0 },
        { totalDamage: 400, kepCount: 0, maxRelease: 0, whiffCount: 0, hpPotionsUsed: 3 },
      ] as const,
    };
    expect(flow.dispatch({ type: 'MATCH_END', result: summary })).toBe(true);
    expect(flow.state).toBe('result');
    expect(flow.lastResult).toEqual(summary);

    // Rematch goes back through loading preserving match config
    expect(flow.dispatch({ type: 'RESTART' })).toBe(true);
    expect(flow.state).toBe('loading');
    expect(flow.config.playerVariant).toBe('crimson');
    expect(flow.config.rounds).toBe(5);
    expect(flow.dispatch({ type: 'LOAD_COMPLETE' })).toBe(true);
    expect(flow.dispatch({ type: 'PAUSE' })).toBe(true);
    expect(flow.dispatch({ type: 'EXIT_TO_SELECT' })).toBe(true);
    expect(flow.state).toBe('select');

    expect(seen).toEqual([
      'select',
      'loading',
      'match',
      'paused',
      'match',
      'result',
      'loading',
      'match',
      'paused',
      'select',
    ]);
    unsub();
  });

  it('persists settings to localStorage, syncs WebAudio bus gains, and routes UI click/hover/countdown SFX without synthesis', () => {
    const storage = createMemoryStorage();
    const store = createSettingsStore(storage);
    store.update({
      masterVolume: 0.5,
      sfxVolume: 0.6,
      musicVolume: 0.25,
      showDamageNumbers: false,
      quality: 'medium',
    });

    const reloaded = createSettingsStore(storage);
    expect(reloaded.get()).toEqual({
      masterVolume: 0.5,
      sfxVolume: 0.6,
      voiceVolume: 1,
      musicVolume: 0.25,
      showDamageNumbers: false,
      quality: 'medium',
      locale: 'vi',
    });
    expect(storage.getItem(SETTINGS_STORAGE_KEY)).toContain('"quality":"medium"');

    const audioMock = createSilentAudioEnv();
    const engine = createAudioEngine({
      createContext: () => audioMock.ctx,
      storage: createMemoryStorage(),
      fetcher: vi.fn(async () => new Response(null, { status: 404 })),
    });
    const playSpy = vi.spyOn(engine, 'playSfx');
    const uiAudio = createUiAudioController(engine, reloaded);
    uiAudio.playClick();
    uiAudio.playHover();
    uiAudio.playCountdownStep(false);
    uiAudio.playCountdownStep(true);

    const nodes = engine.getNodes()!;
    expect(nodes.masterGain.gain.value).toBeCloseTo(0.5 * DEFAULT_MASTER_GAIN, 4);
    expect(nodes.sfxGain.gain.value).toBeCloseTo(0.6 * DEFAULT_SFX_GAIN, 4);
    expect(nodes.musicGain.gain.value).toBeCloseTo(0.25 * DEFAULT_MUSIC_GAIN, 4);
    expect(playSpy).toHaveBeenCalledWith('ui_click');
    expect(playSpy).toHaveBeenCalledWith('ui_hover');
    expect(playSpy).toHaveBeenCalledWith('countdown');
    expect(playSpy).toHaveBeenCalledWith('fight');
    // No synthesized oscillator tones for UI when file is absent
    expect(audioMock.oscillators.length).toBe(0);

    uiAudio.dispose();
    engine.dispose();
  });

  it('tracks accurate two-sided match statistics from SimEvents', () => {
    const tracker = createMatchStatsTracker();
    const events: SimEvent[] = [
      { type: 'hit', tick: 30, actor: 0, targetId: 1, skillId: 'phongLoi', dmg: 40, evaded: false, hitIndex: 0, multiplier: 1 },
      { type: 'hit', tick: 36, actor: 0, targetId: 1, skillId: 'phongLoi', dmg: 70, evaded: false, hitIndex: 1, multiplier: 1 },
      { type: 'kep', tick: 80, actor: 0, targetId: 1, count: 1 },
      { type: 'whiff', tick: 120, actor: 0, skillId: 'phongLoi' },
      { type: 'kepRelease', tick: 180, actor: 0, targetId: 1, count: 2, multiplier: 3 },
      { type: 'hit', tick: 180, actor: 0, targetId: 1, skillId: 'phongLoi', dmg: 120, evaded: false, hitIndex: 0, multiplier: 3 },
      { type: 'hit', tick: 186, actor: 0, targetId: 1, skillId: 'phongLoi', dmg: 120, evaded: false, hitIndex: 1, multiplier: 3 },
      { type: 'hit', tick: 192, actor: 0, targetId: 1, skillId: 'phongLoi', dmg: 120, evaded: false, hitIndex: 2, multiplier: 3 },
      { type: 'hit', tick: 198, actor: 0, targetId: 1, skillId: 'phongLoi', dmg: 120, evaded: false, hitIndex: 3, multiplier: 3 },
      { type: 'hit', tick: 204, actor: 0, targetId: 1, skillId: 'phongLoi', dmg: 120, evaded: false, hitIndex: 4, multiplier: 3 },
      { type: 'hit', tick: 216, actor: 0, targetId: 1, skillId: 'phongLoi', dmg: 240, evaded: false, hitIndex: 5, multiplier: 3 },
      { type: 'potion', tick: 190, actor: 1, kind: 'hp', amount: 200 },
      { type: 'hit', tick: 200, actor: 1, targetId: 0, skillId: 'normal', dmg: 50, evaded: false, hitIndex: 0, multiplier: 1 },
    ];
    tracker.record(events);
    const [s0, s1] = tracker.getFighterStats();
    expect(s0).toEqual({
      totalDamage: 950,
      kepCount: 1,
      maxRelease: 840,
      whiffCount: 1,
      hpPotionsUsed: 0,
    });
    expect(s1).toEqual({
      totalDamage: 50,
      kepCount: 0,
      maxRelease: 0,
      whiffCount: 0,
      hpPotionsUsed: 1,
    });
  });

  it('renders MatchHud with delayed HP trail (0.4s hold), F1 cooldown sweep, low-MP dim, round gems, and hides opponent kẹp', () => {
    const dom = installGlobalDomStub();
    restoreDom = dom.restore;

    const host = new StubElement('div');
    const hud = createMatchHud({ playerVariant: 'crimson', opponentVariant: 'azure' });
    hud.mount(host as unknown as HTMLElement);

    const world = createWorld({
      seed: 7,
      config: { rounds: 3, countdownTicks: 0 },
      fighters: [{ id: 0 }, { id: 1 }],
    });
    world.scores = [1, 0];
    world.fighters[0].mp = 10; // < 20 MP cost
    world.fighters[0].cooldowns['phongLoi'] = 24;
    world.fighters[0].hpPotionCd = 5;
    world.fighters[0].kepBank = { targetId: 1, count: 2, lastKepTick: 0 };
    world.fighters[1].kepBank = { targetId: 0, count: 1, lastKepTick: 0 };

    // 9p: the target card is hidden until an enemy is selected, then shows that enemy's own data
    hud.update(world, 0.016, 0);
    expect(host.querySelector('[data-testid="hud-opponent-frame"]')?.style.visibility).toBe('hidden');
    world.fighters[0].targetId = 1;

    // Initial full HP & MP (with unlimitedMp=true default, MP bar stays visible & 100% full)
    hud.update(world, 0.016, 0);
    expect(host.querySelector('[data-testid="hud-opponent-frame"]')?.style.visibility).toBe('visible');
    expect(host.querySelector('[data-testid="hud-p2-mp-text"]')?.textContent).toBe('Nội lực: 300/300');
    expect(host.querySelector('[data-testid="hud-p2-mp-fill"]')?.style.width).toBe('100.0%');
    // Drop opponent HP to 600 -> trail should stay at 1000 during 0.4s hold, then drain
    world.fighters[1].hp = 600;
    hud.update(world, 0.2, 2);
    const p2Trail = host.querySelector('[data-testid="hud-p2-hp-trail"]')!;
    expect(Number(p2Trail.dataset.trailHp)).toBe(1000);

    hud.update(world, 0.3, 2.3);
    expect(Number(p2Trail.dataset.trailHp)).toBeLessThan(1000);
    expect(Number(p2Trail.dataset.trailHp)).toBeGreaterThanOrEqual(600);

    // F1 slot dims when low MP and shows 0.4s cooldown
    const f1Slot = host.querySelector('[data-testid="skill-slot-f1"]')!;
    const f1Cd = host.querySelector('[data-testid="skill-f1-cooldown"]')!;
    expect(f1Slot.dataset.noMp).toBe('true');
    expect(f1Cd.style.display).toBe('flex');

    // Potion slot shows ∞ and sweeps 10-tick cooldown
    expect(host.querySelector('[data-testid="potion-1-count"]')?.textContent).toBe('∞');
    expect(host.querySelector('[data-testid="potion-1-cooldown"]')?.style.display).toBe('flex');

    // Player kep bank shown ("Kẹp ×2" + "Xả ×3"), opponent kep bank must NOT exist
    const kepHud = host.querySelector('[data-testid="kep-bank-hud"]')!;
    expect(kepHud.dataset.count).toBe('2');
    expect(kepHud.dataset.multiplier).toBe('3');
    expect(host.querySelector('[data-testid="kep-bank-release-hint"]')?.textContent).toBe('Xả ×3');
    expect(host.querySelector('[data-testid="kep-bank-hud-p2"]')).toBeNull();

    // Round gems (majority 2 for 3 rounds): P1 has 1 lit + 1 unlit
    const p1Gems = host.querySelector('[data-testid="hud-p1-gems"]')!;
    expect(p1Gems.children.length).toBe(2);
    expect(p1Gems.children[0]!.dataset.lit).toBe('true');
    expect(p1Gems.children[1]!.dataset.lit).toBe('false');

    // Target card shows the selected fighter's real name (9p)
    expect(host.querySelector('[data-testid="hud-opponent-name"]')?.textContent).toBe(world.fighters[1].name);
    void formatOpponentDisplayName;
    expect(formatOpponentDisplayName('crimson', 'ai', 'hard')).toBe('Thương Khách (Đỏ) · Máy Khó');
    expect(formatOpponentDisplayName('crimson', 'dummy', 'hard')).toBe('Người Nộm');

    const dummyHudHost = new StubElement('div');
    const dummyHud = createMatchHud({
      playerVariant: 'azure',
      opponentVariant: 'crimson',
      opponentKind: 'dummy',
      aiDifficulty: 'hard',
    });
    dummyHud.mount(dummyHudHost as unknown as HTMLElement);
    expect(dummyHudHost.querySelector('[data-testid="hud-opponent-name"]')?.textContent).toBe(
      'Người Nộm'
    );
    dummyHud.unmount();

    const aiHardHudHost = new StubElement('div');
    const aiHardHud = createMatchHud({
      playerVariant: 'azure',
      opponentVariant: 'crimson',
      opponentKind: 'ai',
      aiDifficulty: 'hard',
    });
    aiHardHud.mount(aiHardHudHost as unknown as HTMLElement);
    expect(aiHardHudHost.querySelector('[data-testid="hud-opponent-name"]')?.textContent).toBe(
      'Thương Khách (Đỏ) · Máy Khó'
    );
    aiHardHud.unmount();

    // Hint fades after 10s
    const hint = host.querySelector('[data-testid="hud-controls-hint"]')!;
    expect(hint.className).not.toContain('controlsHintHidden');
    hud.update(world, 0.016, 10.5);
    expect(hint.className).toContain('controlsHintHidden');

    hud.unmount();
    expect(host.children.length).toBe(0);
  });

  it('cleans up all scene objects, VFX pools, HUD nodes, and DOM/window listeners across 5 consecutive rematches', () => {
    const dom = installGlobalDomStub();
    restoreDom = dom.restore;

    const scene = new THREE.Scene();
    const baseLight = new THREE.HemisphereLight(0xffffff, 0x888888, 1);
    scene.add(baseLight);
    const baselineSceneObjects = countSceneObjects(scene);
    const baselineWinListeners = dom.winStub.totalListenerCount();
    const baselineDocListeners = dom.docStub.totalListenerCount();

    const canvasStub = new StubElement('canvas');
    const hostStub = new StubElement('div');
    const cam = new THREE.PerspectiveCamera(56, 16 / 9, 0.2, 260);

    const mockSceneHandle = {
      scene,
      camera: cam,
      domElement: canvasStub as unknown as HTMLCanvasElement,
    } as unknown as ArenaSceneHandle;
    void mockSceneHandle;

    for (let cycle = 0; cycle < 5; cycle += 1) {
      const world = createWorld({
        seed: 7 + cycle,
        config: { rounds: 3, countdownTicks: 0 },
        fighters: [{ id: 0 }, { id: 1 }],
      });
      const m0 = createMockCharacterModel();
      const m1 = createMockCharacterModel();
      const c0 = createCharacterAnimController(m0);
      const c1 = createCharacterAnimController(m1);
      scene.add(m0.group, m1.group);

      const vfx = createVfxSystem();
      const markers = createArenaMarkers(scene);
      const orbit = createOrbitCamera(cam, canvasStub as unknown as HTMLElement);
      const input = createMatchInput({
        domElement: canvasStub as unknown as HTMLElement,
        camera: cam,
        playerId: 0,
        getWorld: () => world,
        getFighterRenderPos: (id) => {
          const f = world.fighters.find((x) => x.id === id)!;
          return { x: f.x, z: f.z };
        },
      });
      const hud = createMatchHud({ playerVariant: 'azure', opponentVariant: 'crimson' });
      hud.mount(hostStub as unknown as HTMLElement);

      const audioEngine = createAudioEngine({
        createContext: () => createSilentAudioEnv().ctx,
        storage: createMemoryStorage(),
        fetcher: vi.fn(async () => new Response(null, { status: 404 })),
      });
      const presenter = createMatchPresenter([m0, m1], [c0, c1], world.fighters, {
        scene,
        vfx,
        audio: audioEngine,
      });

      const acc = createFixedStepAccumulator(FIXED_DT, MAX_STEPS_PER_FRAME);
      const poses: [FighterPoseSample, FighterPoseSample] = [
        { x: world.fighters[0].x, z: world.fighters[0].z, facing: world.fighters[0].facing },
        { x: world.fighters[1].x, z: world.fighters[1].z, facing: world.fighters[1].facing },
      ];
      acc.advance(FIXED_DT * 2, () => {
        const evs = step(world, [{ actor: 0, type: 'target', targetId: 1 }]);
        presenter.onTickEvents(evs, world);
      });
      presenter.update(world, poses, poses, 0, FIXED_DT, cam);
      hud.update(world, FIXED_DT, cycle);
      expect(countSceneObjects(scene)).toBeGreaterThan(baselineSceneObjects);

      // Full teardown matching MatchSession.dispose()
      input.dispose();
      markers.dispose();
      hud.unmount();
      presenter.dispose();
      vfx.dispose();
      c0.dispose();
      c1.dispose();
      m0.group.removeFromParent();
      m0.rig.skeleton.dispose();
      m0.dispose();
      m1.group.removeFromParent();
      m1.rig.skeleton.dispose();
      m1.dispose();
      orbit.dispose();
      audioEngine.dispose();

      expect(countSceneObjects(scene)).toBe(baselineSceneObjects);
      expect(dom.winStub.totalListenerCount()).toBe(baselineWinListeners);
      expect(dom.docStub.totalListenerCount()).toBe(baselineDocListeners);
      expect(canvasStub.totalListenerCount()).toBe(0);
      expect(hostStub.children.length).toBe(0);
    }
  });

  it('supports opponent selector (Máy / Người nộm luyện tập), hides Phase 7 tag, parses ?ai=, and displays difficulty on ResultScreen', () => {
    const dom = installGlobalDomStub();
    restoreDom = dom.restore;

    expect(DEFAULT_MATCH_CONFIG.opponentKind).toBe('ai');
    expect(DEFAULT_MATCH_CONFIG.aiDifficulty).toBe('normal');
    expect(parseAiDifficultyParam(new URLSearchParams('?ai=easy'))).toBe('easy');
    expect(parseAiDifficultyParam(new URLSearchParams('?ai=normal'))).toBe('normal');
    expect(parseAiDifficultyParam(new URLSearchParams('?ai=hard'))).toBe('hard');
    expect(parseAiDifficultyParam(new URLSearchParams('?ai=invalid'))).toBeNull();

    const audioMock = createSilentAudioEnv();
    const engine = createAudioEngine({
      createContext: () => audioMock.ctx,
      storage: createMemoryStorage(),
      fetcher: vi.fn(async () => new Response(null, { status: 404 })),
    });
    const uiAudio = createUiAudioController(engine, createSettingsStore(createMemoryStorage()));

    const host = new StubElement('div');
    let latestCfg = { ...DEFAULT_MATCH_CONFIG };
    const select = createSelectScreen({
      initialConfig: DEFAULT_MATCH_CONFIG,
      uiAudio,
      onConfigChange: (cfg) => {
        latestCfg = cfg;
      },
      onVariantChange: () => {},
      onRotateDrag: () => {},
      onPreviewSkill: () => {},
      onBack: () => {},
      onEnterMatch: (cfg) => {
        latestCfg = cfg;
      },
    });
    select.mount(host as unknown as HTMLElement);

    // No Phase 7 text anywhere in SelectScreen
    const collectText = (el: StubElement): string =>
      [el.textContent, ...el.children.map(collectText)].join(' ');
    expect(collectText(host)).not.toContain('Phase 7');

    // Default: Máy selected, difficulty visible, dummy potions hidden
    const diffGroup = host.querySelector('[data-testid="ai-difficulty-group"]')!;
    const potRow = host.querySelector('[data-testid="dummy-potions-row"]')!;
    expect(diffGroup.style.display).toBe('flex');
    expect(potRow.style.display).toBe('none');

    // Switch to Người nộm luyện tập -> hides difficulty, shows potions toggle
    host.querySelector('[data-testid="opponent-dummy"]')!.dispatchEvent({ type: 'click' });
    expect(latestCfg.opponentKind).toBe('dummy');
    expect(diffGroup.style.display).toBe('none');
    expect(potRow.style.display).toBe('flex');

    host.querySelector('[data-testid="toggle-opponent-potions"]')!.dispatchEvent({ type: 'click' });
    expect(latestCfg.opponentPotions).toBe(true);

    // Switch back to Máy and select Khó
    host.querySelector('[data-testid="opponent-ai"]')!.dispatchEvent({ type: 'click' });
    host.querySelector('[data-testid="diff-hard"]')!.dispatchEvent({ type: 'click' });
    expect(latestCfg.opponentKind).toBe('ai');
    expect(latestCfg.aiDifficulty).toBe('hard');
    expect(diffGroup.style.display).toBe('flex');
    expect(potRow.style.display).toBe('none');
    select.unmount();

    // ResultScreen shows AI difficulty
    const resultHost = new StubElement('div');
    const result = createResultScreen({
      summary: {
        winner: 0,
        scores: [2, 0],
        roundsPlayed: 2,
        playerVariant: 'azure',
        opponentVariant: 'crimson',
        opponentKind: 'ai',
        aiDifficulty: 'hard',
        stats: [
          { totalDamage: 2240, kepCount: 6, maxRelease: 1120, whiffCount: 0, hpPotionsUsed: 0 },
          { totalDamage: 900, kepCount: 3, maxRelease: 560, whiffCount: 0, hpPotionsUsed: 2 },
        ],
      },
      uiAudio,
      onRematch: () => {},
      onExitToSelect: () => {},
    });
    result.mount(resultHost as unknown as HTMLElement);
    const diffEl = resultHost.querySelector('[data-testid="result-difficulty"]')!;
    expect(diffEl.textContent).toContain('Khó');
    result.unmount();

    uiAudio.dispose();
    engine.dispose();
  });

  it('supports Đấu đội mode selection, 1v1..5v5 team lobby with per-slot difficulty, team corner HUD, and spectator label', () => {
    const dom = installGlobalDomStub();
    restoreDom = dom.restore;

    expect(formatTeamBotDisplayName('hard', 2, 1)).toBe('Máy Đỏ 2 (Khó)');
    expect(formatTeamBotDisplayName('normal', 1, 0)).toBe('Máy Xanh 1 (Thường)');

    const audioMock = createSilentAudioEnv();
    const engine = createAudioEngine({
      createContext: () => audioMock.ctx,
      storage: createMemoryStorage(),
      fetcher: vi.fn(async () => new Response(null, { status: 404 })),
    });
    const uiAudio = createUiAudioController(engine, createSettingsStore(createMemoryStorage()));

    const selectHost = new StubElement('div');
    let cfg = { ...DEFAULT_MATCH_CONFIG };
    const select = createSelectScreen({
      initialConfig: DEFAULT_MATCH_CONFIG,
      uiAudio,
      onConfigChange: (next) => {
        cfg = next;
      },
      onVariantChange: () => {},
      onRotateDrag: () => {},
      onPreviewSkill: () => {},
      onBack: () => {},
      onEnterMatch: (next) => {
        cfg = next;
      },
    });
    select.mount(selectHost as unknown as HTMLElement);

    // Default solo mode hides team lobby
    const teamLobby = selectHost.querySelector('[data-testid="team-lobby"]')!;
    expect(teamLobby.style.display).toBe('none');

    // Switch to Đấu đội -> shows 2-column lobby, defaults to 5v5, slot difficulties default Thường
    selectHost.querySelector('[data-testid="mode-team"]')!.dispatchEvent({ type: 'click' });
    expect(cfg.mode).toBe('team');
    expect(cfg.teamSize).toBe(5);
    expect(teamLobby.style.display).toBe('flex');
    expect(selectHost.querySelector('[data-testid="lobby-blue-slot-4"]')).not.toBeNull();
    expect(selectHost.querySelector('[data-testid="lobby-red-slot-4"]')).not.toBeNull();

    // Change a Red slot difficulty to Khó and change team size to 3v3
    selectHost.querySelector('[data-testid="lobby-red-1-diff-hard"]')!.dispatchEvent({ type: 'click' });
    expect(cfg.redAiDifficulties[1]).toBe('hard');
    selectHost.querySelector('[data-testid="team-size-3"]')!.dispatchEvent({ type: 'click' });
    expect(cfg.teamSize).toBe(3);
    expect(selectHost.querySelector('[data-testid="lobby-blue-slot-3"]')).toBeNull();
    expect(selectHost.querySelector('[data-testid="lobby-red-slot-2"]')).not.toBeNull();
    select.unmount();

    // Team MatchHud: corner rosters, dead strikethrough, and spectator banner
    const hudHost = new StubElement('div');
    const hud = createMatchHud({
      playerVariant: 'azure',
      opponentVariant: 'crimson',
      mode: 'team',
      teamSize: 2,
    });
    hud.mount(hudHost as unknown as HTMLElement);
    const world = createWorld({
      seed: 1,
      config: { countdownTicks: 0, rounds: 3 },
      fighters: [
        { id: 0, teamId: 0, name: 'Thương Khách' },
        { id: 1, teamId: 0, name: 'Thương Khách · Máy Thường 2' },
        { id: 2, teamId: 1, name: 'Thương Khách · Máy Khó 1' },
        { id: 3, teamId: 1, name: 'Thương Khách · Máy Dễ 2' },
      ],
    });
    world.fighters[0].state = 'dead';
    world.fighters[0].hp = 0;
    world.fighters[2]!.hp = 450;

    hud.update(world, 0.016, 0, 'Thương Khách · Máy Thường 2', 1);
    expect(hudHost.querySelector('[data-testid="hud-team-blue"]')?.style.display).toBe('flex');
    expect(hudHost.querySelector('[data-testid="hud-team-red"]')?.style.display).toBe('flex');
    expect(hudHost.querySelector('[data-testid="hud-roster-row-0"]')?.dataset.dead).toBe('true');
    expect(hudHost.querySelector('[data-testid="hud-roster-row-1"]')?.dataset.selected).toBe('true');
    expect(hudHost.querySelector('[data-testid="hud-spectating"]')?.textContent).toBe(
      'Đang xem: Thương Khách · Máy Thường 2'
    );
    hud.unmount();

    // ResultScreen in team mode
    const resHost = new StubElement('div');
    const res = createResultScreen({
      summary: {
        winner: 0,
        scores: [2, 1],
        roundsPlayed: 3,
        playerVariant: 'azure',
        opponentVariant: 'crimson',
        mode: 'team',
        teamSize: 5,
        stats: [
          { totalDamage: 9000, kepCount: 15, maxRelease: 1400, whiffCount: 1, hpPotionsUsed: 4 },
          { totalDamage: 6200, kepCount: 9, maxRelease: 1120, whiffCount: 2, hpPotionsUsed: 5 },
        ],
      },
      uiAudio,
      onRematch: () => {},
      onExitToSelect: () => {},
    });
    res.mount(resHost as unknown as HTMLElement);
    expect(resHost.querySelector('[data-testid="result-difficulty"]')?.textContent).toBe('Đấu đội 5v5');
    res.unmount();

    uiAudio.dispose();
    engine.dispose();
  });
});
