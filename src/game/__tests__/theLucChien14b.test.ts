import { DEFAULT_GAME_SPEED, setGameSpeed } from '../../sim/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
  DEFAULT_MATCH_CONFIG,
  createFlowMachine,
} from '../flow';
import {
  buildMatchParticipants,
  syncMatchCamera,
  tlcTierToAiDifficulty,
} from '../match';
import { CAMERA_LIMITS, createOrbitCamera } from '../camera';
import { createMatchInput, selectNextEnemyTarget } from '../input';
import { createMatchPresenter, type FighterPoseSample } from '../presenter';
import {
  createCombatOverlay,
  createCombatOverlayState,
  syncNametagPoolState,
} from '../../render/vfx/combatOverlay';
import {
  createBackWeaponArray,
  createCharacterAnimController,
  createCharacterRig,
  createLongNguyetKich,
  type CharacterModelHandle,
  type CharacterTextureBundle,
  type WeaponMeshAssets,
} from '../../render';
import { createTheLucChienArena } from '../../render/arena/theLucChienArena';
import type { ArenaTextureSet } from '../../render/materials';
import { createMatchHud, createResultScreen, createSelectScreen, type UiAudioController } from '../../ui';
import { createTheLucChienWorld, TLC_TIER_POINTS, createWorld } from '../../sim';
import type { FighterState, SimEvent, World } from '../../sim/types';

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
  dispatch(type: string, ev: Record<string, unknown> = {}) {
    const full = {
      type,
      target: this,
      defaultPrevented: false,
      preventDefault() {
        full.defaultPrevented = true;
      },
      ...ev,
    };
    for (const fn of this.listeners.get(type) ?? []) {
      if (typeof fn === 'function') fn(full as unknown as Event);
      else fn.handleEvent(full as unknown as Event);
    }
    return full;
  }
}

class StubEl extends StubEventTarget {
  tagName: string;
  children: StubEl[] = [];
  parentNode: StubEl | null = null;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  className = '';
  textContent = '';
  disabled = false;
  type = '';
  value = '';
  src = '';
  alt = '';
  colSpan = 1;
  innerHTML = '';

  constructor(tagName: string) {
    super();
    this.tagName = tagName.toUpperCase();
  }
  width = 64;
  height = 64;
  getContext(_kind: string) {
    const noop = () => undefined;
    const grad = () => ({ addColorStop: noop });
    return {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: '',
      textBaseline: '',
      globalAlpha: 1,
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: noop,
      getImageData: (x: number, y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
      clearRect: noop,
      fillRect: noop,
      strokeRect: noop,
      fillText: noop,
      strokeText: noop,
      beginPath: noop,
      closePath: noop,
      moveTo: noop,
      lineTo: noop,
      quadraticCurveTo: noop,
      bezierCurveTo: noop,
      arc: noop,
      rect: noop,
      fill: noop,
      stroke: noop,
      save: noop,
      restore: noop,
      translate: noop,
      rotate: noop,
      scale: noop,
      clip: noop,
      setLineDash: noop,
      drawImage: noop,
      createLinearGradient: grad,
      createRadialGradient: grad,
    };
  }
  appendChild(child: StubEl): StubEl {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  append(...nodes: Array<StubEl | string>): void {
    for (const n of nodes) {
      if (typeof n !== 'string') this.appendChild(n);
    }
  }
  replaceChildren(...nodes: Array<StubEl | string>): void {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this.append(...nodes);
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
  setAttribute(k: string, v: string): void {
    this.attributes.set(k, v);
  }
  getAttribute(k: string): string | null {
    return this.attributes.get(k) ?? null;
  }
  closest(selector: string): StubEl | null {
    const want = selector.match(/\[data-testid="([^"]+)"\]/)?.[1];
    let cur: StubEl | null = this;
    while (cur) {
      if (want && cur.dataset.testid === want) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 1280, height: 720, right: 1280, bottom: 720 };
  }
  querySelector(selector: string): StubEl | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  querySelectorAll(selector: string): StubEl[] {
    const res: StubEl[] = [];
    const tid = selector.match(/\[data-testid="([^"]+)"\]/)?.[1];
    const tag = !tid ? selector.toUpperCase() : null;
    const visit = (node: StubEl) => {
      for (const c of node.children) {
        if (tid && c.dataset.testid === tid) res.push(c);
        else if (tag && c.tagName === tag) res.push(c);
        visit(c);
      }
    };
    visit(this);
    return res;
  }
}

const origDocument = globalThis.document;
const origWindow = globalThis.window;

function installDomEnv() {
  const winTarget = new StubEventTarget();
  const body = new StubEl('body');
  const docStub = {
    body,
    hidden: false,
    createElement(tag: string) {
      return new StubEl(tag);
    },
    createElementNS(_ns: string, tag: string) {
      return new StubEl(tag);
    },
    addEventListener: winTarget.addEventListener.bind(winTarget),
    removeEventListener: winTarget.removeEventListener.bind(winTarget),
  };
  const winStub = {
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1,
    location: { search: '' },
    addEventListener: winTarget.addEventListener.bind(winTarget),
    removeEventListener: winTarget.removeEventListener.bind(winTarget),
  };
  Object.defineProperty(globalThis, 'document', { value: docStub, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'window', { value: winStub, configurable: true, writable: true });
  return { body, docStub, winTarget };
}

function makeSilentUiAudio(): UiAudioController {
  return {
    unlockAndSync: vi.fn(),
    playHover: vi.fn(),
    playClick: vi.fn(),
    playCountdownStep: vi.fn(),
    syncVolumes: vi.fn(),
    dispose: vi.fn(),
  };
}

function makeFakeCharacterModel(characterId = 'thietThuong', variant: 'azure' | 'crimson' = 'azure'): CharacterModelHandle {
  const rig = createCharacterRig();
  const texData = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1);
  texData.needsUpdate = true;
  const textures: CharacterTextureBundle = {
    envMap: texData,
    dispose: () => texData.dispose(),
  };
  const headGeo = new THREE.ConeGeometry(0.03, 1.13, 6);
  const pomGeo = new THREE.ConeGeometry(0.03, 0.3, 6);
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
  const bodyMat = new THREE.MeshStandardMaterial({ color: variant === 'azure' ? 0x3b82f6 : 0xef4444 });
  const bodyMesh = new THREE.SkinnedMesh(new THREE.BoxGeometry(0.4, 1.4, 0.4), bodyMat);
  bodyMesh.bind(rig.skeleton);
  group.add(rig.rootBone, bodyMesh);
  return {
    group,
    rig,
    weapon,
    backWeapons,
    weaponTip: weapon.weaponTip,
    variant,
    characterId,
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
    dispose(): void {
      bodyMesh.geometry.dispose();
      bodyMat.dispose();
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

function makeDummyTextureSet(): ArenaTextureSet {
  const tex = () => {
    const t = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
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
    dispose(): void {},
  };
}

afterEach(() => {
  Object.defineProperty(globalThis, 'document', { value: origDocument, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true, writable: true });
});

describe('14b Thế Lực Chiến offline visual + UI flow', () => {
  it('chọn chế độ Thế Lực Chiến tạo đúng 36 fighter từ buildTheLucChienRoster và ánh xạ AI siêu khó -> khó', () => {
    const { body } = installDomEnv();
    const uiAudio = makeSilentUiAudio();
    const flow = createFlowMachine('select');
    const onEnterMatch = vi.fn((cfg) => flow.dispatch({ type: 'ENTER_MATCH', config: cfg }));
    const select = createSelectScreen({
      initialConfig: flow.config,
      uiAudio,
      onConfigChange: (cfg) => flow.updateConfig(cfg),
      onPreviewSkill: vi.fn(),
      onBack: vi.fn(),
      onEnterMatch,
    });
    select.mount(body as unknown as HTMLElement);

    // Chế độ Lôi đài vẫn có sẵn nút cũ (mode-solo, mode-team)
    expect(body.querySelector('[data-testid="mode-solo"]')).toBeTruthy();
    expect(body.querySelector('[data-testid="mode-team"]')).toBeTruthy();

    // Chuyển sang Thế Lực Chiến + chọn Phe Đỏ + chọn Kiếm Khách
    body.querySelector('[data-testid="mode-the-luc-chien"]')!.dispatch('click');
    body.querySelector('[data-testid="tlc-team-red"]')!.dispatch('click');
    const kiemBtn = body.querySelector('[data-testid="char-kiemKhach"]');
    if (kiemBtn) kiemBtn.dispatch('click');

    expect(flow.config.mode).toBe('theLucChien');
    expect(flow.config.playerTeam).toBe(1);
    expect(flow.config.playerVariant).toBe('crimson');

    const participants = buildMatchParticipants(
      flow.config,
      'Người Chơi',
      'Đối Thủ',
      'crimson',
      'azure'
    );
    expect(participants).toHaveLength(36);
    expect(participants.filter((p) => p.init.teamId === 0)).toHaveLength(18);
    expect(participants.filter((p) => p.init.teamId === 1)).toHaveLength(18);
    expect(participants.filter((p) => p.aiDifficulty === null)).toHaveLength(1);

    // 16a: chỉnh quân số TLC offline (tlc-size-select) từ 1..18 -> đội hình thu nhỏ tương ứng
    const sizeSelect = body.querySelector('[data-testid="tlc-size-select"]')!;
    expect(sizeSelect).toBeTruthy();
    expect(sizeSelect.value).toBe('18');
    sizeSelect.value = '5';
    sizeSelect.dispatch('change');
    expect(flow.config.tlcTeamSize).toBe(5);
    const shrunkParticipants = buildMatchParticipants(
      flow.config,
      'Người Chơi',
      'Đối Thủ',
      'crimson',
      'azure'
    );
    expect(shrunkParticipants).toHaveLength(10);
    expect(shrunkParticipants.filter((p) => p.init.teamId === 0)).toHaveLength(5);
    expect(shrunkParticipants.filter((p) => p.init.teamId === 1)).toHaveLength(5);
    expect(shrunkParticipants.filter((p) => p.init.tier === 'easy' || p.init.tier === 'normal')).toHaveLength(0);

    const localSpec = participants.find((p) => p.aiDifficulty === null)!;
    expect(localSpec.init.id).toBe(0);
    expect(localSpec.init.teamId).toBe(1);
    expect(localSpec.variant).toBe('crimson');

    // Siêu khó dùng AI khó
    expect(tlcTierToAiDifficulty('superHard')).toBe('hard');
    expect(tlcTierToAiDifficulty('hard')).toBe('hard');
    expect(tlcTierToAiDifficulty('normal')).toBe('normal');
    expect(tlcTierToAiDifficulty('easy')).toBe('easy');
    expect(tlcTierToAiDifficulty('human')).toBeNull();

    const superHardBots = participants.filter((p) => p.init.tier === 'superHard');
    expect(superHardBots.length).toBeGreaterThanOrEqual(2);
    for (const bot of superHardBots) {
      expect(bot.aiDifficulty).toBe('hard');
    }

    select.unmount();
  });

  it('HUD hiển thị điểm 2 phe, đồng hồ 9:00 + đếm ngược mở cổng 10s, Đếm ngược tái chiến và kill feed', () => {
    const { body } = installDomEnv();
    const world = createTheLucChienWorld({
      seed: 19,
      players: [{ id: 0, teamId: 0, characterId: 'thietThuong', name: 'HeroChính' }],
    });
    const hud = createMatchHud({
      playerVariant: 'azure',
      opponentVariant: 'crimson',
      localPlayerId: 0,
      playerName: 'HeroChính',
      mode: 'theLucChien',
    });
    hud.mount(body as unknown as HTMLElement);

    // 16c: the TLC clock shows real time at the default 0.8 game speed.
    setGameSpeed(DEFAULT_GAME_SPEED);
    // 10s đầu (tlcWait = 600 ticks): thay roundCenterPill bằng tlcScorePill + hiện "Cổng mở sau 10s" + "09:00"
    hud.update(world, 0.016, 0);
    const roundPill = body.querySelector('[data-testid="hud-round-pill"]')!;
    const tlcPill = body.querySelector('[data-testid="hud-tlc-pill"]')!;
    expect(roundPill.style.display).toBe('none');
    expect(tlcPill.style.display).toBe('flex');
    expect(body.querySelector('[data-testid="hud-team-blue"]')!.style.display).toBe('none');
    expect(body.querySelector('[data-testid="hud-team-red"]')!.style.display).toBe('none');
    expect(body.querySelector('[data-testid="hud-tlc-score-blue"]')!.textContent).toBe('0');
    expect(body.querySelector('[data-testid="hud-tlc-score-red"]')!.textContent).toBe('0');
    expect(body.querySelector('[data-testid="hud-tlc-timer"]')!.textContent).toBe('09:00');
    expect(body.querySelector('[data-testid="hud-tlc-wait"]')!.textContent).toBe('Cổng mở sau 10s');

    // Khi giao tranh đang diễn ra (fighting, 8:55 còn lại, điểm 25 - 15)
    world.phase = 'fighting';
    world.phaseTicksLeft = Math.round(535 * 60 * DEFAULT_GAME_SPEED);
    world.scores = [25, 15];
    hud.update(world, 0.016, 12);
    expect(body.querySelector('[data-testid="hud-tlc-score-blue"]')!.textContent).toBe('25');
    expect(body.querySelector('[data-testid="hud-tlc-score-red"]')!.textContent).toBe('15');
    expect(body.querySelector('[data-testid="hud-tlc-timer"]')!.textContent).toBe('08:55');
    setGameSpeed(1);
    expect(body.querySelector('[data-testid="hud-tlc-wait"]')!.style.display).toBe('none');

    // Thông báo hạ gục góc phải
    const redEnemy = world.fighters.find((f) => f.teamId === 1)!;
    const deathEv: SimEvent = {
      type: 'death',
      tick: 700,
      actor: redEnemy.id,
      killerId: 0,
    };
    hud.onTickEvents([deathEv], world);
    hud.update(world, 0.016, 14);
    const feedItem = body.querySelector('[data-testid="tlc-kill-feed-item-0"]')!;
    const expectedPts = TLC_TIER_POINTS[redEnemy.tier];
    expect(feedItem.textContent).toBe(`HeroChính hạ ${redEnemy.name} +${expectedPts}`);

    // Chết 4s đầu (state === 'dead'): hiện freeCamHint + "Tái chiến sau Xs"
    const p0 = world.fighters.find((f) => f.id === 0)!;
    p0.state = 'dead';
    p0.hp = 0;
    p0.respawnTicks = 420; // 7s
    hud.update(world, 0.016, 15);
    expect(body.querySelector('[data-testid="hud-freecam-hint"]')!.style.display).toBe('block');
    expect(body.querySelector('[data-testid="hud-tlc-respawn"]')!.style.display).toBe('block');
    expect(body.querySelector('[data-testid="hud-tlc-respawn"]')!.textContent).toBe('Tái chiến sau 7s');

    // 4s vô hình (respawnHidden): ẩn freeCamHint (camera về người) nhưng vẫn giữ "Tái chiến sau Xs"
    p0.state = 'respawnHidden';
    p0.respawnTicks = 180; // 3s
    hud.update(world, 0.016, 19);
    expect(body.querySelector('[data-testid="hud-freecam-hint"]')!.style.display).toBe('none');
    expect(body.querySelector('[data-testid="hud-tlc-respawn"]')!.textContent).toBe('Tái chiến sau 3s');

    hud.unmount();
  });

  it('bảng xếp hạng Thế Lực Chiến tách 2 phe (Xanh trái, Đỏ phải), cột Hạng 1..N theo phe, đủ 8 cột, đánh dấu dòng mình và có nút Về sảnh', () => {
    const { body } = installDomEnv();
    const uiAudio = makeSilentUiAudio();
    const onExit = vi.fn();
    const screen = createResultScreen({
      summary: {
        winner: null,
        winnerTeam: 0,
        scores: [140, 95],
        roundsPlayed: 1,
        playerVariant: 'azure',
        opponentVariant: 'crimson',
        mode: 'theLucChien',
        localFighterId: 0,
        stats: [
          { totalDamage: 12000, kepCount: 5, maxRelease: 900, whiffCount: 1, hpPotionsUsed: 2 },
          { totalDamage: 9000, kepCount: 3, maxRelease: 700, whiffCount: 2, hpPotionsUsed: 4 },
        ],
        participants: [
          { id: 1, name: 'Bot A', teamId: 0, kills: 1, deaths: 3, damage: 1800, bestKep: 2, characterId: 'thietThuong', tier: 'easy', contribution: 20 },
          { id: 2, name: 'Bot B', teamId: 1, kills: 6, deaths: 1, damage: 7200, bestKep: 4, characterId: 'ninja', tier: 'superHard', contribution: 125 },
          { id: 0, name: 'Bạn Chính', teamId: 0, kills: 4, deaths: 1, damage: 5400, bestKep: 5, characterId: 'kiemKhach', tier: 'human', contribution: 85 },
          { id: 3, name: 'Bot C', teamId: 1, kills: 2, deaths: 2, damage: 3100, bestKep: 1, characterId: 'cungThu', tier: 'hard', contribution: 50 },
        ],
      },
      uiAudio,
      onRematch: vi.fn(),
      onExitToSelect: onExit,
    });
    screen.mount(body as unknown as HTMLElement);

    expect(body.querySelector('[data-testid="result-outcome"]')!.textContent).toBe('Phe Xanh chiến thắng!');
    const dual = body.querySelector('[data-testid="tlc-leaderboard"]')!;
    expect(dual.children[0]!.dataset.testid).toBe('tlc-leaderboard-panel-blue');
    expect(dual.children[1]!.dataset.testid).toBe('tlc-leaderboard-panel-red');
    expect(body.querySelector('[data-testid="tlc-score-blue"]')!.textContent).toContain('140');
    expect(body.querySelector('[data-testid="tlc-score-red"]')!.textContent).toContain('95');

    const blueTable = body.querySelector('[data-testid="tlc-leaderboard-table-blue"]')!;
    const redTable = body.querySelector('[data-testid="tlc-leaderboard-table-red"]')!;
    const ths = blueTable.querySelectorAll('th').map((th) => th.textContent);
    expect(ths).toEqual(['Hạng', 'Tên', 'Nhân vật', 'Độ khó / Người', 'Hạ', 'Bị hạ', 'Sát thương', 'Cống hiến']);
    expect(redTable.querySelectorAll('th').map((th) => th.textContent)).toEqual(ths);

    const blueTbody = body.querySelector('[data-testid="tlc-leaderboard-tbody-blue"]')!;
    expect(blueTbody.children.map((tr) => Number(tr.dataset.contribution))).toEqual([85, 20]);
    expect(blueTbody.children.map((tr) => tr.children[0]!.textContent)).toEqual(['1', '2']);
    expect(blueTbody.children[0]!.dataset.testid).toBe('score-row-0');
    expect(blueTbody.children[0]!.dataset.me).toBe('1');
    expect(blueTbody.children[0]!.children[2]!.textContent).toBe('Kiếm Khách');
    expect(blueTbody.children[0]!.children[3]!.textContent).toBe('Người');

    const redTbody = body.querySelector('[data-testid="tlc-leaderboard-tbody-red"]')!;
    expect(redTbody.children.map((tr) => Number(tr.dataset.contribution))).toEqual([125, 50]);
    expect(redTbody.children.map((tr) => tr.children[0]!.textContent)).toEqual(['1', '2']);

    const backBtn = body.querySelector('[data-testid="btn-result-select"]')!;
    expect(backBtn.textContent).toBe('Về sảnh');
    backBtn.dispatch('click');
    expect(onExit).toHaveBeenCalledTimes(1);

    screen.unmount();
  });

  it('nhân vật vô hình (respawnHidden): ẩn model/nametag/chọn với đối thủ, mờ ~0.35 + thấy nametag với đồng đội, camera thoát tự do về X', () => {
    const { body } = installDomEnv();
    const world = createWorld({
      seed: 11,
      config: { mode: 'theLucChien', tlcWaitTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, name: 'P0', characterId: 'thietThuong', x: -5, z: 0 },
        { id: 1, teamId: 0, name: 'Ally1', characterId: 'thietThuong', x: -42.5, z: 0 },
        { id: 2, teamId: 1, name: 'Enemy2', characterId: 'thietThuong', x: 42.5, z: 0 },
      ],
    });
    world.phase = 'fighting';
    world.fighters[1]!.state = 'respawnHidden';
    world.fighters[1]!.hp = 0;
    world.fighters[1]!.respawnTicks = 120;
    world.fighters[2]!.state = 'respawnHidden';
    world.fighters[2]!.hp = 0;
    world.fighters[2]!.respawnTicks = 120;

    // 1. Nametag: đồng đội vô hình hiện, đối thủ vô hình ẩn
    const state = createCombatOverlayState(40, 36, 0);
    syncNametagPoolState(
      state,
      world,
      (id) => {
        const f = world.fighters.find((x) => x.id === id)!;
        return { x: f.x, z: f.z };
      },
      0,
      2
    );
    expect(state.nametags[0]!.active).toBe(true);
    expect(state.nametags[1]!.active).toBe(true);
    expect(state.nametags[1]!.isAlly).toBe(true);
    expect(state.nametags[2]!.active).toBe(false);
    expect(state.nametags[2]!.isHovered).toBe(false);

    // 1b. Mount real CombatOverlay DOM với pool 36 cho TLC và kiểm tra 36 slot nametag được cấp phát
    const overlayDom = createCombatOverlay(body as unknown as HTMLElement, 0, { nametagPoolSize: 36 });
    const camOverlay = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 200);
    camOverlay.position.set(0, 12, 22);
    camOverlay.lookAt(0, 0, 0);
    overlayDom.syncNametags(world, (id) => {
      const f = world.fighters.find((x) => x.id === id)!;
      return { x: f.x, z: f.z };
    }, 0, 2);
    overlayDom.update(camOverlay, 0.016, 1280, 720);
    expect(body.querySelector('[data-testid="nametag-pool"]')!.children).toHaveLength(36);
    overlayDom.dispose();

    // 2. Không chọn được mục tiêu respawnHidden (chỉ có boss active nếu còn boss, và null khi không có boss)
    expect(selectNextEnemyTarget(world, 0)?.id).not.toBe(2);
    const savedBosses = world.bosses.splice(0, world.bosses.length);
    expect(selectNextEnemyTarget(world, 0)).toBeNull();
    world.bosses.push(...savedBosses);
    const scene = new THREE.Scene();
    const models = world.fighters.map((f) => makeFakeCharacterModel(f.characterId, f.teamId === 0 ? 'azure' : 'crimson'));
    const ctrls = models.map((m) => createCharacterAnimController(m));
    const presenter = createMatchPresenter(models, ctrls, world.fighters, {
      scene,
      localPlayerId: 0,
    });
    const poses: FighterPoseSample[] = world.fighters.map((f) => ({ x: f.x, z: f.z, facing: f.facing }));
    presenter.update(world, poses, poses, 1, 0.016);

    // Đồng đội vô hình: visible + mờ ~0.35
    expect(models[1]!.group.visible).toBe(true);
    expect((models[1]!.weapon.headMaterial as THREE.MeshStandardMaterial).opacity).toBeCloseTo(0.35, 2);
    // Đối thủ vô hình: ẩn hoàn toàn
    expect(models[2]!.group.visible).toBe(false);
    expect((models[2]!.weapon.headMaterial as THREE.MeshStandardMaterial).opacity).toBe(0);

    // 3. Camera 4s dead tự do -> 4s respawnHidden về bám nhân vật tại X
    const cam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 200);
    const orbitCam = createOrbitCamera(cam, body as unknown as HTMLElement, {
      colliders: [],
      freeBounds: { minX: -58, maxX: 58, minZ: -23, maxZ: 23 },
    });
    expect(DEFAULT_MATCH_CONFIG.playerTeam).toBe(0);
    const p0 = world.fighters[0]!;
    p0.state = 'dead';
    p0.hp = 0;
    p0.respawnTicks = 400;
    expect(syncMatchCamera(orbitCam, world, 0, () => ({ x: p0.x, z: p0.z }))).toBe(true);
    expect(orbitCam.isFreeMode()).toBe(true);

    // Sang respawnHidden tại điểm tập trung (-47.5, 0)
    p0.state = 'respawnHidden';
    p0.x = -47.5;
    p0.z = 0;
    p0.respawnTicks = 240;
    expect(syncMatchCamera(orbitCam, world, 0, () => ({ x: p0.x, z: p0.z }))).toBe(false);
    expect(orbitCam.isFreeMode()).toBe(false);
    expect(orbitCam.getPose().target.x).toBeCloseTo(-47.5, 2);
    expect(orbitCam.getPose().target.z).toBeCloseTo(0, 2);

    // 4. Input không cho chọn/ra lệnh khi bản thân đang respawnHidden
    const input = createMatchInput({
      domElement: body as unknown as HTMLElement,
      camera: cam,
      getWorld: () => world,
      getFighterRenderPos: (id) => {
        const f = world.fighters.find((x) => x.id === id)!;
        return { x: f.x, z: f.z };
      },
      playerId: 0,
    });
    body.dispatch('pointerdown', { button: 0, clientX: 640, clientY: 360 });
    expect(input.pollTickCommands(1)).toHaveLength(0);

    input.dispose();
    orbitCam.dispose();
    presenter.dispose();
  });

  it('bản đồ 3D Thế Lực Chiến đúng kích thước sim và 2 cổng đóng ban đầu rồi mở animation khi gateOpen', { timeout: 20000 }, () => {
    installDomEnv();
    const textures = makeDummyTextureSet();
    const arena = createTheLucChienArena(textures, new THREE.Vector3(1, 2, 1));
    const floor = arena.group.getObjectByName('tlc-courtyard-floor') as THREE.Mesh;
    const box = new THREE.Box3().setFromObject(floor);
    expect(box.min.x).toBeLessThanOrEqual(-57.5);
    expect(box.max.x).toBeGreaterThanOrEqual(57.5);
    expect(box.min.z).toBeLessThanOrEqual(-22.5);
    expect(box.max.z).toBeGreaterThanOrEqual(22.5);

    const blueRally = arena.group.getObjectByName('tlc-rally-x-blue') as THREE.Mesh;
    const redRally = arena.group.getObjectByName('tlc-rally-x-red') as THREE.Mesh;
    expect(blueRally).toBeTruthy();
    expect(redRally).toBeTruthy();
    const blueBox = new THREE.Box3().setFromObject(blueRally);
    expect((blueBox.min.x + blueBox.max.x) * 0.5).toBeCloseTo(-47.5, 1);
    const redBox = new THREE.Box3().setFromObject(redRally);
    expect((redBox.min.x + redBox.max.x) * 0.5).toBeCloseTo(47.5, 1);

    const wnLeaf = arena.group.getObjectByName('tlc-gate-west-north')!;
    const enLeaf = arena.group.getObjectByName('tlc-gate-east-north')!;
    expect(wnLeaf.rotation.y).toBeCloseTo(0, 6);
    expect(enLeaf.rotation.y).toBeCloseTo(0, 6);
    expect(arena.isGatesOpen()).toBe(false);

    // Đảm bảo geometry được gộp/instanced gọn nhẹ (cùng ngân sách mesh với Lôi đài)
    let meshCount = 0;
    arena.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh || (o as THREE.InstancedMesh).isInstancedMesh) meshCount += 1;
    });
    expect(meshCount).toBeLessThanOrEqual(32);

    arena.setGatesOpen(true);
    arena.update(0.5, 0.5);
    expect(Math.abs(wnLeaf.rotation.y)).toBeGreaterThan(0.3);
    expect(Math.abs(wnLeaf.rotation.y)).toBeLessThan(1.62);
    arena.update(1.5, 1.0);
    expect(wnLeaf.rotation.y).toBeCloseTo(1.62, 2);
    expect(enLeaf.rotation.y).toBeCloseTo(-1.62, 2);

    // 16j: time-driven gates — closed while waiting, swing open, then fade and hide; same result at any frame order.
    arena.setGateElapsed(null);
    expect(wnLeaf.rotation.y).toBeCloseTo(0, 6);
    expect(wnLeaf.visible).toBe(true);
    arena.setGateElapsed(0.5);
    expect(Math.abs(wnLeaf.rotation.y)).toBeGreaterThan(0.3);
    expect(wnLeaf.visible).toBe(true);
    arena.setGateElapsed(1.8);
    expect(wnLeaf.rotation.y).toBeCloseTo(1.62, 2);
    expect(wnLeaf.visible).toBe(true);
    arena.setGateElapsed(10);
    expect(wnLeaf.visible).toBe(false);
    arena.update(0, 1); // update() no longer touches time-driven gates
    expect(wnLeaf.visible).toBe(false);
    arena.setGateElapsed(null); // new match
    expect(wnLeaf.visible).toBe(true);
    expect(wnLeaf.rotation.y).toBeCloseTo(0, 6);

    arena.dispose();
  });
});
