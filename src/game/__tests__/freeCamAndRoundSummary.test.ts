import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createWorld, step } from '../../sim';
import { DEFAULT_CONFIG, ROUND_END_WAIT_TICKS } from '../../sim/config';
import { resetFighterForRound } from '../../sim/entity';
import type { Command, SimEvent } from '../../sim/types';
import { createMatchHud, createRoundSummaryScreen } from '../../ui';
import { createAiController } from '../ai';
import { CAMERA_LIMITS, createOrbitCamera } from '../camera';
import { createMatchInput } from '../input';
import { syncMatchCamera } from '../match';
import { createRoundStatsTracker } from '../roundStats';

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
  totalListenerCount(): number {
    let n = 0;
    for (const s of this.listeners.values()) n += s.size;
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

function installDomEnv() {
  const prevWin = (globalThis as { window?: unknown }).window;
  const prevDoc = (globalThis as { document?: unknown }).document;
  const winStub = Object.assign(new StubEventTarget(), {
    location: { search: '' },
  });
  const docStub = Object.assign(new StubEventTarget(), {
    hidden: false,
    createElement: (tag: string) => new StubElement(tag),
    createElementNS: (_ns: string, tag: string) => new StubElement(tag),
  });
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

describe('13i: Free Camera on Death & 3s Inter-Round Summary', () => {
  let restoreDom: (() => void) | null = null;

  afterEach(() => {
    restoreDom?.();
    restoreDom = null;
  });

  it('keeps camera at exact death pose without switching to teammate, shows hint, and returns to follow player on new round', () => {
    const env = installDomEnv();
    restoreDom = env.restore;
    const baseWinListeners = env.winStub.totalListenerCount();

    const cam = new THREE.PerspectiveCamera(56, 16 / 9, 0.2, 260);
    const canvas = new StubElement('canvas');
    const world = createWorld({
      seed: 1,
      config: { countdownTicks: 0, rounds: 3 },
      fighters: [
        { id: 0, teamId: 0, x: -3.5, z: 2.5, name: 'Bạn' },
        { id: 1, teamId: 0, x: -12, z: -11, name: 'Đồng đội' },
        { id: 2, teamId: 1, x: 4, z: 0, name: 'Địch 1' },
        { id: 3, teamId: 1, x: 8, z: 2, name: 'Địch 2' },
      ],
    });
    const getPos = (id: number) => {
      const f = world.fighters.find((item) => item.id === id)!;
      return { x: f.x, z: f.z };
    };

    const orbit = createOrbitCamera(cam, canvas as unknown as HTMLElement, {
      yaw: 0.75,
      pitchDeg: 34,
      distance: 11,
      target: { x: world.fighters[0].x, y: CAMERA_LIMITS.lowTargetY, z: world.fighters[0].z },
      colliders: [],
    });

    const hudHost = new StubElement('div');
    const hud = createMatchHud({
      playerVariant: 'azure',
      opponentVariant: 'crimson',
      localPlayerId: 0,
      mode: 'team',
      teamSize: 2,
    });
    hud.mount(hudHost as unknown as HTMLElement);

    // Alive: camera tracks local fighter (id=0), free mode off, hint hidden
    expect(syncMatchCamera(orbit, world, 0, getPos)).toBe(false);
    orbit.update(1 / 60);
    hud.update(world, 1 / 60, 0, null, null);
    expect(orbit.isFreeMode()).toBe(false);
    expect(hudHost.querySelector('[data-testid="hud-freecam-hint"]')?.style.display).toBe('none');
    expect(hudHost.querySelector('[data-testid="hud-spectating"]')?.style.display).toBe('none');

    const poseBeforeDeath = orbit.getPose();
    const camPosBeforeDeath = cam.position.clone();
    const camQuatBeforeDeath = cam.quaternion.clone();

    // Local fighter dies while teammate (id=1 at -12,-11) is still alive
    world.fighters[0].hp = 0;
    world.fighters[0].state = 'dead';

    // Must NOT jump camera target to teammate id=1; initializes free cam at exact death pose
    expect(syncMatchCamera(orbit, world, 0, getPos)).toBe(true);
    orbit.update(1 / 60);
    hud.update(world, 1 / 60, 0, null, null);

    expect(orbit.isFreeMode()).toBe(true);
    const poseAtDeath = orbit.getPose();
    expect(poseAtDeath.target.x).toBeCloseTo(poseBeforeDeath.target.x, 6);
    expect(poseAtDeath.target.y).toBeCloseTo(poseBeforeDeath.target.y, 6);
    expect(poseAtDeath.target.z).toBeCloseTo(poseBeforeDeath.target.z, 6);
    expect(poseAtDeath.yaw).toBeCloseTo(poseBeforeDeath.yaw, 6);
    expect(poseAtDeath.pitchDeg).toBeCloseTo(poseBeforeDeath.pitchDeg, 6);
    expect(poseAtDeath.distance).toBeCloseTo(poseBeforeDeath.distance, 6);
    expect(cam.position.distanceTo(camPosBeforeDeath)).toBeLessThan(1e-5);
    expect(cam.quaternion.angleTo(camQuatBeforeDeath)).toBeLessThan(1e-5);

    const hintEl = hudHost.querySelector('[data-testid="hud-freecam-hint"]')!;
    expect(hintEl.style.display).toBe('block');
    expect(hintEl.textContent).toBe(
      'Camera tự do: WASD/mũi tên di chuyển, chuột phải xoay, lăn chuột phóng to.'
    );
    expect(hudHost.querySelector('[data-testid="hud-spectating"]')?.style.display).toBe('none');

    // Pan free camera away from spawn before round 2 starts
    env.winStub.dispatch('keydown', { code: 'KeyW', key: 'w' });
    for (let i = 0; i < 30; i += 1) orbit.update(1 / 60);
    env.winStub.dispatch('keyup', { code: 'KeyW', key: 'w' });
    expect(Math.hypot(orbit.getPose().target.x - (-3.5), orbit.getPose().target.z - 2.5)).toBeGreaterThan(1.5);

    // New round: local fighter resets/respawns -> camera exits free cam & returns to follow local fighter
    const teamIds = world.fighters.map((f) => f.teamId);
    world.fighters.forEach((f, idx) => resetFighterForRound(f, idx, world.config, teamIds));
    world.round = 2;
    world.phase = 'fighting';

    expect(syncMatchCamera(orbit, world, 0, getPos, { yaw: 0, pitchDeg: 40, distance: 14.5 })).toBe(false);
    orbit.update(1 / 60);
    hud.update(world, 1 / 60, 0, null, null);

    expect(orbit.isFreeMode()).toBe(false);
    expect(orbit.getPose().target.x).toBeCloseTo(world.fighters[0].x, 5);
    expect(orbit.getPose().target.z).toBeCloseTo(world.fighters[0].z, 5);
    expect(hintEl.style.display).toBe('none');

    hud.unmount();
    orbit.dispose();
    expect(env.winStub.totalListenerCount()).toBe(baseWinListeners);
    expect(canvas.totalListenerCount()).toBe(0);
  });

  it('pans free camera with WASD/arrows along view direction, allows right-drag/wheel, and clamps within arena bounds', () => {
    const env = installDomEnv();
    restoreDom = env.restore;

    const cam = new THREE.PerspectiveCamera(56, 16 / 9, 0.2, 260);
    const canvas = new StubElement('canvas');
    const orbit = createOrbitCamera(cam, canvas as unknown as HTMLElement, {
      yaw: 0, // camera at +Z looking toward -Z; forward = (0, -1), right = (+1, 0)
      pitchDeg: 40,
      distance: 12,
      target: { x: 0, y: CAMERA_LIMITS.lowTargetY, z: 0 },
      colliders: [],
    });

    orbit.setFreeMode(true);

    // W moves toward -Z when yaw = 0
    env.winStub.dispatch('keydown', { code: 'KeyW', key: 'w' });
    for (let i = 0; i < 30; i += 1) orbit.update(1 / 60);
    env.winStub.dispatch('keyup', { code: 'KeyW', key: 'w' });
    for (let i = 0; i < 60; i += 1) orbit.update(1 / 60);
    expect(orbit.getPose().target.z).toBeLessThan(-3);
    expect(Math.abs(orbit.getPose().target.x)).toBeLessThan(1e-4);

    // ArrowRight moves toward +X when yaw = 0 (and calls preventDefault)
    const zAfterW = orbit.getPose().target.z;
    const arrowRes = env.winStub.dispatch('keydown', { code: 'ArrowRight', key: 'ArrowRight' });
    expect(arrowRes.defaultPrevented).toBe(true);
    for (let i = 0; i < 30; i += 1) orbit.update(1 / 60);
    env.winStub.dispatch('keyup', { code: 'ArrowRight', key: 'ArrowRight' });
    for (let i = 0; i < 60; i += 1) orbit.update(1 / 60);
    expect(orbit.getPose().target.x).toBeGreaterThan(3);
    expect(orbit.getPose().target.z).toBeCloseTo(zAfterW, 3);

    // Rotate yaw to +90 deg (looking toward -X; forward = (-1, 0), right = (0, -1))
    orbit.setPose(Math.PI / 2, 40, 12);
    orbit.setTarget(0, CAMERA_LIMITS.lowTargetY, 0, true);
    env.winStub.dispatch('keydown', { code: 'KeyW', key: 'w' });
    for (let i = 0; i < 20; i += 1) orbit.update(1 / 60);
    env.winStub.dispatch('keyup', { code: 'KeyW', key: 'w' });
    expect(orbit.getPose().target.x).toBeLessThan(-2);
    expect(Math.abs(orbit.getPose().target.z)).toBeLessThan(1e-4);

    // Right-drag rotates yaw/pitch and wheel zooms/changes height in free mode
    const yawBefore = orbit.getPose().yaw;
    const distBefore = orbit.getPose().distance;
    const yBefore = cam.position.y;
    canvas.dispatch('pointerdown', { button: 2, buttons: 2, clientX: 500, clientY: 360 });
    env.winStub.dispatch('pointermove', { button: 2, buttons: 2, clientX: 620, clientY: 300 });
    env.winStub.dispatch('pointerup', { button: 2, buttons: 0, clientX: 620, clientY: 300 });
    canvas.dispatch('wheel', { deltaY: 120, deltaMode: 0 });
    for (let i = 0; i < 30; i += 1) orbit.update(1 / 60);
    expect(Math.abs(orbit.getPose().yaw - yawBefore)).toBeGreaterThan(0.2);
    expect(orbit.getPose().distance).toBeGreaterThan(distBefore);
    expect(cam.position.y).not.toBeCloseTo(yBefore, 1);

    // Bounds clamping: holding W + D for a long duration never exceeds freeBounds and never goes underground
    env.winStub.dispatch('keydown', { code: 'KeyW', key: 'w' });
    env.winStub.dispatch('keydown', { code: 'KeyD', key: 'd' });
    for (let i = 0; i < 300; i += 1) orbit.update(1 / 60);
    env.winStub.dispatch('keyup', { code: 'KeyW', key: 'w' });
    env.winStub.dispatch('keyup', { code: 'KeyD', key: 'd' });

    const clamped = orbit.getPose();
    expect(Math.abs(clamped.target.x)).toBeLessThanOrEqual(CAMERA_LIMITS.freeBounds + 1e-6);
    expect(Math.abs(clamped.target.z)).toBeLessThanOrEqual(CAMERA_LIMITS.freeBounds + 1e-6);
    expect(cam.position.y).toBeGreaterThanOrEqual(CAMERA_LIMITS.minGroundY);
    expect(clamped.distance).toBeLessThanOrEqual(CAMERA_LIMITS.maxDistance);
    expect(clamped.distance).toBeGreaterThanOrEqual(CAMERA_LIMITS.minDistance);

    orbit.dispose();
  });

  it('blocks all skill/potion/target/move commands while dead in free camera (no errors or command spam)', () => {
    const env = installDomEnv();
    restoreDom = env.restore;

    const cam = new THREE.PerspectiveCamera(56, 1280 / 720, 0.2, 260);
    cam.position.set(0, 8, 12);
    cam.lookAt(0, 0.9, 0);
    cam.updateMatrixWorld(true);

    const canvas = new StubElement('canvas');
    const world = createWorld({
      seed: 1,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, x: -3, z: 0, characterId: 'ninja' },
        { id: 1, teamId: 1, x: 0, z: 0 },
      ],
    });

    let groundMarkers = 0;
    const input = createMatchInput({
      domElement: canvas as unknown as HTMLElement,
      camera: cam,
      playerId: 0,
      getWorld: () => world,
      getFighterRenderPos: (id) => {
        const f = world.fighters.find((item) => item.id === id)!;
        return { x: f.x, z: f.z };
      },
      onGroundMoveMarker: () => {
        groundMarkers += 1;
      },
    });

    // Trigger F1 auto-repeat while alive, then die
    env.winStub.dispatch('keydown', { key: 'F1', repeat: false });
    expect(input.pollTickCommands(1)).toHaveLength(1);

    world.fighters[0].hp = 0;
    world.fighters[0].state = 'dead';
    expect(input.pollTickCommands(2)).toEqual([]);

    // Try skill keys, potion key, Tab, left-click opponent, left-click/drag ground, right-click opponent
    const oppVec = new THREE.Vector3(0, 0.9, 0).project(cam);
    const sx = (oppVec.x * 0.5 + 0.5) * 1280;
    const sy = (-oppVec.y * 0.5 + 0.5) * 720;

    env.winStub.dispatch('keydown', { key: 'F1', repeat: false });
    env.winStub.dispatch('keydown', { key: 'F2', repeat: false });
    env.winStub.dispatch('keydown', { key: '1', code: 'Digit1', repeat: false });
    env.winStub.dispatch('keydown', { key: 'Tab', repeat: false });
    canvas.dispatch('pointerdown', { button: 0, buttons: 1, clientX: sx, clientY: sy, timeStamp: 100 });
    env.winStub.dispatch('pointerup', { button: 0, buttons: 0, clientX: sx, clientY: sy, timeStamp: 120 });
    canvas.dispatch('pointerdown', { button: 0, buttons: 1, clientX: 200, clientY: 500, timeStamp: 200 });
    env.winStub.dispatch('pointermove', { button: 0, buttons: 1, clientX: 260, clientY: 520, timeStamp: 250 });
    env.winStub.dispatch('pointerup', { button: 0, buttons: 0, clientX: 260, clientY: 520, timeStamp: 280 });
    canvas.dispatch('pointerdown', { button: 2, buttons: 2, clientX: sx, clientY: sy, timeStamp: 300 });
    env.winStub.dispatch('pointerup', { button: 2, buttons: 0, clientX: sx, clientY: sy, timeStamp: 340 });

    expect(input.pollTickCommands(10)).toEqual([]);
    expect(groundMarkers).toBe(0);

    input.dispose();
  });

  it('enforces exact 180-tick break on non-final round, shows accurate RoundSummary, keeps AI silent, and omits summary on final round', () => {
    const env = installDomEnv();
    restoreDom = env.restore;

    expect(DEFAULT_CONFIG.roundEndWaitTicks).toBe(144);
    expect(ROUND_END_WAIT_TICKS).toBe(144);

    const world = createWorld({
      seed: 7,
      config: { countdownTicks: 0, rounds: 3 },
      fighters: [
        { id: 0, teamId: 0, x: -1, z: 0, name: 'Võ Giả Xanh 1', characterId: 'thietThuong' },
        { id: 1, teamId: 0, x: -1, z: 2, name: 'Võ Giả Xanh 2', characterId: 'kiemKhach' },
        { id: 2, teamId: 1, x: 1, z: 0, name: 'Võ Giả Đỏ 1', characterId: 'cungThu', maxHp: 200, hp: 100 },
        { id: 3, teamId: 1, x: 1, z: 2, name: 'Võ Giả Đỏ 2', characterId: 'quyenSu', maxHp: 60, hp: 60 },
      ],
    });
    // Give fighter 0 a 4-stack kẹp bank so Phong Lôi hit 0 deals 200 dmg (1-shots 200 HP cungThu cleanly)
    world.fighters[0].kepBank = { targetId: 2, count: 4, lastKepTick: 0 };

    const ais = [
      createAiController('easy', 101, 0),
      createAiController('normal', 202, 2),
      createAiController('hard', 303, 3),
    ];

    const tracker = createRoundStatsTracker();
    tracker.initFromWorld(world);

    const host = new StubElement('div');
    const summaryUi = createRoundSummaryScreen({ localPlayerId: 0 });
    summaryUi.mount(host as unknown as HTMLElement);
    const screenEl = host.querySelector('[data-testid="round-summary-screen"]')!;

    const advanceWithEvents = (cmds: Command[]): SimEvent[] => {
      const evs = step(world, cmds);
      tracker.record(evs, world);
      if (world.phase === 'roundEnd') {
        summaryUi.update(tracker.getLastRoundSummary(), world.phaseTicksLeft);
      } else {
        summaryUi.update(null);
      }
      return evs;
    };

    // Round 1 fighting: fighter 2 & 3 drink HP potions, fighters 0 & 1 deal kills/damage
    advanceWithEvents([
      { actor: 2, type: 'potion', kind: 'hp' },
      { actor: 3, type: 'potion', kind: 'hp' },
      { actor: 0, type: 'target', targetId: 2, autoAttack: false },
      { actor: 0, type: 'skill', skillId: 'phongLoi' },
      { actor: 1, type: 'target', targetId: 3, autoAttack: false },
      { actor: 1, type: 'skill', skillId: 'kiemPhap' },
    ]);
    expect(screenEl.dataset.visible).toBe('false');

    for (let t = 0; t < 150 && world.phase === 'fighting'; t += 1) {
      advanceWithEvents([]);
    }

    // Round 1 ended (non-final): phase === 'roundEnd', phaseTicksLeft === 180, summary visible
    expect(world.phase).toBe('roundEnd');
    expect(world.phaseTicksLeft).toBe(144);
    expect(world.scores).toEqual([1, 0]);
    expect(screenEl.dataset.visible).toBe('true');

    const bannerEl = host.querySelector('[data-testid="round-summary-banner"]')!;
    const scoreEl = host.querySelector('[data-testid="round-summary-score"]')!;
    const timerEl = host.querySelector('[data-testid="round-summary-timer"]')!;
    expect(bannerEl.textContent).toBe('Hiệp 1 · Đội Xanh thắng');
    expect(scoreEl.textContent).toBe('Tỉ số hiệp: 1 – 0');
    expect(timerEl.textContent).toBe('Hiệp tiếp theo sau 3s');

    const r1 = tracker.getLastRoundSummary()!;
    expect(r1).not.toBeNull();
    expect(r1.participants.find((p) => p.id === 0)?.kills).toBe(1);
    expect(r1.participants.find((p) => p.id === 1)?.kills).toBe(1);
    expect(r1.participants.find((p) => p.id === 0)?.damage).toBeGreaterThan(0);
    expect(r1.participants.find((p) => p.id === 2)?.hpPotionsUsed).toBeGreaterThanOrEqual(1);
    expect(r1.participants.find((p) => p.id === 3)?.hpPotionsUsed).toBeGreaterThanOrEqual(1);

    // Check rendered row cells for fighter 0 (name, character, damage, kills, potions)
    const row0 = host.querySelector('[data-testid="round-summary-row-0"]')!;
    expect(row0.children.map((c) => c.textContent)).toEqual([
      'Võ Giả Xanh 1 (Bạn)',
      'Thương Khách',
      String(r1.participants.find((p) => p.id === 0)!.damage),
      '1',
      '0',
    ]);
    const row2 = host.querySelector('[data-testid="round-summary-row-2"]')!;
    expect(row2.children[1]?.textContent).toBe('Cung Thủ');
    expect(row2.children[4]?.textContent).toBe(String(r1.participants.find((p) => p.id === 2)!.hpPotionsUsed));

    // During 143 ticks of roundEnd: AI emits NO commands, summary stays visible
    for (let i = 0; i < 143; i += 1) {
      for (const ai of ais) {
        expect(ai.nextCommands(world)).toEqual([]);
      }
      advanceWithEvents([]);
      expect(world.phase).toBe('roundEnd');
      expect(screenEl.dataset.visible).toBe('true');
    }

    // 180th tick transitions to Round 2 and hides RoundSummary
    const r2StartEvs = advanceWithEvents([]);
    expect(r2StartEvs.some((e) => e.type === 'roundStart' && e.round === 2)).toBe(true);
    expect(world.phase).toBe('fighting');
    expect(world.round).toBe(2);
    expect(screenEl.dataset.visible).toBe('false');

    // Round 2: Fighter 0 drinks 1 potion and kills both enemies -> stats reflect Round 2 ONLY
    world.fighters[2]!.maxHp = 40;
    world.fighters[2]!.hp = 40;
    world.fighters[3]!.maxHp = 40;
    world.fighters[3]!.hp = 40;
    advanceWithEvents([
      { actor: 0, type: 'potion', kind: 'hp' },
      { actor: 0, type: 'target', targetId: 2, autoAttack: false },
      { actor: 0, type: 'skill', skillId: 'normal' },
    ]);
    for (let t = 0; t < 150 && world.fighters[2]!.state !== 'dead'; t += 1) {
      advanceWithEvents([]);
    }
    advanceWithEvents([
      { actor: 0, type: 'target', targetId: 3, autoAttack: false },
      { actor: 0, type: 'skill', skillId: 'normal' },
    ]);
    for (let t = 0; t < 150 && world.phase === 'fighting'; t += 1) {
      advanceWithEvents([]);
    }

    // Final round (2-0): phase goes directly to 'matchEnd', RoundSummary MUST NOT appear!
    expect(world.phase).toBe('matchEnd');
    expect(world.scores).toEqual([2, 0]);
    expect(screenEl.dataset.visible).toBe('false');
    // Verify Round 2 tracker recorded only Round 2's 1 potion and 2 kills (isolated from Round 1)
    const r2 = tracker.getLastRoundSummary()!;
    expect(r2.round).toBe(2);
    expect(r2.participants.find((p) => p.id === 0)?.kills).toBe(2);
    expect(r2.participants.find((p) => p.id === 0)?.hpPotionsUsed).toBe(1);
    expect(r2.participants.find((p) => p.id === 2)?.hpPotionsUsed).toBe(0);

    summaryUi.unmount();
  });

  it('supports rollback snapshot/restore in RoundStatsTracker and draw-round summary', () => {
    const world = createWorld({
      seed: 9,
      config: { countdownTicks: 0, rounds: 3 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, hp: 50 },
        { id: 1, teamId: 1, x: 2, z: 0, hp: 50 },
      ],
    });
    const tracker = createRoundStatsTracker();
    tracker.initFromWorld(world);

    const snap0 = tracker.cloneState();
    const evPotion: SimEvent[] = [{ type: 'potion', tick: 0, actor: 0, kind: 'hp', amount: 0 }];
    tracker.record(evPotion, world);
    expect(tracker.buildProvisionalSummary(world).participants[0]?.hpPotionsUsed).toBe(1);

    // Rollback restores pre-tick counts so replay does not double count
    tracker.restoreState(snap0);
    expect(tracker.buildProvisionalSummary(world).participants[0]?.hpPotionsUsed).toBe(0);
    tracker.record(evPotion, world);
    expect(tracker.buildProvisionalSummary(world).participants[0]?.hpPotionsUsed).toBe(1);

    // Simultaneous draw enters 180-tick roundEnd with winnerTeam = null
    step(world, [
      { actor: 0, type: 'skill', skillId: 'normal' },
      { actor: 1, type: 'skill', skillId: 'normal' },
    ]);
    for (let i = 0; i < 35 && world.phase === 'fighting'; i += 1) {
      const evs = step(world, []);
      tracker.record(evs, world);
    }
    expect(world.phase).toBe('roundEnd');
    expect(world.phaseTicksLeft).toBe(144);
    expect(tracker.getLastRoundSummary()?.winnerTeam).toBeNull();
    expect(tracker.getLastRoundSummary()?.scores).toEqual([0, 0]);
  });

  it('68/66: free camera stays active during respawnHidden and Tam Lo matchEnd and moves smoothly with WASD without snapping back', () => {
    const env = installDomEnv();
    restoreDom = env.restore;
    const win = env.winStub;
    const dom = new StubElement('canvas');
    const cam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 200);
    const orbit = createOrbitCamera(cam, dom as unknown as HTMLElement, {
      yaw: 0,
      pitchDeg: 50,
      distance: 20,
      target: { x: 0, y: CAMERA_LIMITS.lowTargetY, z: 0 },
      freeBounds: { minX: -79, maxX: 79, minZ: -79, maxZ: 79 },
      freeMoveSpeed: 26,
      colliders: [],
    });

    const world = createWorld({
      seed: 68,
      config: { countdownTicks: 0, mode: 'tamLo' },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, hp: 0 },
        { id: 1, teamId: 1, x: 10, z: 0, hp: 500 },
      ],
    });
    // Waiting to respawn in Tam Lo (state === 'dead', respawnTicks > 0): free cam must stay ON and WASD must pan cleanly even if a stale lookAt is passed
    world.fighters[0]!.state = 'dead';
    world.fighters[0]!.respawnTicks = 480;
    const freeRespawn = syncMatchCamera(orbit, world, 0, () => ({ x: 0, z: 0 }), undefined, { x: 0, z: 0 });
    expect(freeRespawn).toBe(true);
    expect(orbit.isFreeMode()).toBe(true);

    win.dispatch('keydown', { code: 'KeyW', key: 'w' });
    for (let i = 0; i < 30; i += 1) {
      syncMatchCamera(orbit, world, 0, () => ({ x: 0, z: 0 }), undefined, { x: 0, z: 0 });
      orbit.update(1 / 60);
    }
    win.dispatch('keyup', { code: 'KeyW', key: 'w' });
    // Moved cleanly ~10m+ along -Z without snapping back to (0, 0)
    expect(orbit.getTarget().z).toBeLessThan(-8);

    // Alive hero at Tam Lo matchEnd: free cam must stay enabled
    world.fighters[0]!.state = 'idle';
    world.fighters[0]!.hp = 500;
    world.phase = 'matchEnd';
    const freeEnd = syncMatchCamera(orbit, world, 0, () => ({ x: 0, z: 0 }));
    expect(freeEnd).toBe(true);
    expect(orbit.isFreeMode()).toBe(true);

    orbit.dispose();
  });
});
