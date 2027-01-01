import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createMatchInput } from '../input';
import {
  SKY_SWORD_POOL_SIZE,
  SKY_SWORD_SCALE,
  SKY_SWORD_SPAWN_HEIGHT_M,
  createSkySwordFx,
} from '../../render/vfx/skySwordFx';
import { createWorld, recomputeTamLoVision, step } from '../../sim';
import { THIEN_KIEM_CHARGE_TICKS, THIEN_KIEM_DROP_TICKS, THIEN_KIEM_DURATION, THIEN_KIEM_RANGE } from '../../sim/skills';
import { createTamLoMinion } from '../../sim/tamLo/tamLo';
import type { World } from '../../sim/types';

class StubTarget {
  listeners = new Map<string, Set<(ev: unknown) => void>>();
  addEventListener(type: string, fn: (ev: unknown) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }
  removeEventListener(type: string, fn: (ev: unknown) => void): void {
    this.listeners.get(type)?.delete(fn);
  }
  dispatch(type: string, ev: Record<string, unknown> = {}): { prevented: boolean; stopped: boolean } {
    let prevented = false;
    let stopped = false;
    const full = {
      type,
      target: this,
      preventDefault() {
        prevented = true;
      },
      stopPropagation() {
        stopped = true;
      },
      stopImmediatePropagation() {
        stopped = true;
      },
      ...ev,
    };
    for (const fn of this.listeners.get(type) ?? []) fn(full);
    return { prevented, stopped };
  }
}

class StubCanvas extends StubTarget {
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 1280, height: 720 };
  }
}

function projectToScreen(x: number, y: number, z: number, cam: THREE.Camera): { x: number; y: number } {
  cam.updateMatrixWorld();
  const v = new THREE.Vector3(x, y, z).project(cam);
  return {
    x: (v.x * 0.5 + 0.5) * 1280,
    y: (-v.y * 0.5 + 0.5) * 720,
  };
}

function makeCam(): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(56, 16 / 9, 0.1, 300);
  cam.position.set(0, 18, 18);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  return cam;
}

function makeWorld(charId = 'kiemKhach', level = 5): World {
  const w = createWorld({
    seed: 9250,
    config: { mode: 'tamLo', countdownTicks: 0 },
    fighters: [
      { id: 0, teamId: 0, characterId: charId, x: 0, z: 0, hp: 3000, maxHp: 3000 },
      { id: 1, teamId: 1, characterId: 'thietThuong', x: 3, z: 0, hp: 3000, maxHp: 3000 },
      { id: 2, teamId: 1, characterId: 'ninja', x: 9, z: 0, hp: 3000, maxHp: 3000 },
    ],
  });
  w.minions.length = 0;
  w.fighters[0]!.level = level;
  recomputeTamLoVision(w);
  return w;
}

function createHarness(w: World) {
  const cam = makeCam();
  const canvas = new StubCanvas();
  const notices: string[] = [];
  const input = createMatchInput({
    domElement: canvas as unknown as HTMLElement,
    camera: cam,
    playerId: 0,
    getWorld: () => w,
    getFighterRenderPos: (id) => {
      const f = w.fighters.find((x) => x.id === id);
      if (f) return { x: f.x, z: f.z };
      const m = w.minions.find((x) => x.id === id);
      return m ? { x: m.x, z: m.z } : { x: 0, z: 0 };
    },
    onNotice: (text) => notices.push(text),
  });
  return { cam, canvas, notices, input };
}

describe('92b Kiếm Khách F2 Thiên Kiếm Giáng input & skySwordFx', () => {
  const prevWin = (globalThis as Record<string, unknown>).window;
  let win: StubTarget;

  beforeEach(() => {
    win = new StubTarget();
    (globalThis as Record<string, unknown>).window = Object.assign(win, {
      localStorage: { getItem: () => null, setItem: () => {} },
    });
  });

  afterEach(() => {
    if (prevWin === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = prevWin;
  });

  it('rejects level-4 F2 for both Kiếm Khách and Cung Thủ with notice and no waiting/aiming state', () => {
    const wk = makeWorld('kiemKhach', 4);
    const hk = createHarness(wk);
    win.dispatch('keydown', { key: 'F2', code: 'F2', repeat: false });
    expect(hk.notices).toEqual(['Mở khóa ở cấp 5']);
    expect(hk.input.isSkySwordActive()).toBe(false);
    expect(hk.input.pollTickCommands(wk.tick)).toHaveLength(0);
    hk.input.dispose();

    const wc = makeWorld('cungThu', 4);
    const hc = createHarness(wc);
    win.dispatch('keydown', { key: 'F2', code: 'F2', repeat: false });
    expect(hc.notices).toEqual(['Mở khóa ở cấp 5']);
    expect(hc.input.isArrowAiming()).toBe(false);
    expect(hc.input.pollTickCommands(wc.tick)).toHaveLength(0);
    hc.input.dispose();
  });

  it('handles (a) locked hero <= 5m immediate cast, (b) locked hero > 5m chase, and (c) no hero locked wait mode', () => {
    // (a) locked enemy hero at 3m -> immediate skill command
    const wa = makeWorld('kiemKhach', 5);
    wa.fighters[0]!.targetId = 1;
    const ha = createHarness(wa);
    win.dispatch('keydown', { key: 'F2', code: 'F2', repeat: false });
    const cmdsA = ha.input.pollTickCommands(wa.tick);
    expect(cmdsA).toEqual([{ actor: 0, type: 'skill', skillId: 'thienKiem' }]);
    expect(ha.input.isSkySwordActive()).toBe(false);
    ha.input.dispose();

    // (b) locked enemy hero at 9m -> chase state
    const wb = makeWorld('kiemKhach', 5);
    wb.fighters[0]!.targetId = 2;
    const hb = createHarness(wb);
    win.dispatch('keydown', { key: 'F2', code: 'F2', repeat: false });
    const cmdsB = hb.input.pollTickCommands(wb.tick);
    expect(cmdsB).toEqual([{ actor: 0, type: 'skill', skillId: 'thienKiem' }]);
    step(wb, cmdsB);
    expect(wb.fighters[0]!.chaseSkillId).toBe('thienKiem');
    expect(hb.input.getSkySwordState()).toEqual({ mode: 'chase', targetId: 2, range: THIEN_KIEM_RANGE });
    hb.input.dispose();

    // (c) minion locked (not hero) -> client-only wait mode, no command emitted, no auto-target
    const wc = makeWorld('kiemKhach', 5);
    const minion = createTamLoMinion(wc.tamLo!.nextMinionId++, 'melee', 'mid', 1, 2, 2, 0, 0);
    wc.minions.push(minion);
    wc.fighters[0]!.targetId = minion.id;
    const hc = createHarness(wc);
    win.dispatch('keydown', { key: 'F2', code: 'F2', repeat: false });
    expect(hc.input.pollTickCommands(wc.tick)).toHaveLength(0);
    expect(hc.input.getSkySwordState()).toEqual({ mode: 'wait', targetId: null, range: THIEN_KIEM_RANGE });
    hc.input.dispose();
  });

  it('switches hero target on left/right click & tap in (b)/(c), ignores non-heroes, and updates crosshair cursor on hover', () => {
    const w = makeWorld('kiemKhach', 5);
    const minion = createTamLoMinion(w.tamLo!.nextMinionId++, 'melee', 'mid', 1, -4, 0, 0, 0);
    w.minions.push(minion);
    recomputeTamLoVision(w);
    const h = createHarness(w);

    // Enter wait mode (c)
    win.dispatch('keydown', { key: 'F2', code: 'F2', repeat: false });
    expect(h.input.isSkySwordActive()).toBe(true);

    // Hover over enemy hero -> crosshair
    const pHero1 = projectToScreen(3, 0.9, 0, h.cam);
    win.dispatch('pointermove', { target: h.canvas, pointerType: 'mouse', clientX: pHero1.x, clientY: pHero1.y });
    expect(h.canvas.style.cursor).toBe('crosshair');

    // Click on non-hero minion -> ignored, stays in wait mode
    const pMin = projectToScreen(-4, 0.5, 0, h.cam);
    h.canvas.dispatch('pointerdown', { button: 0, pointerType: 'mouse', clientX: pMin.x, clientY: pMin.y });
    win.dispatch('pointerup', { button: 0, pointerType: 'mouse', clientX: pMin.x, clientY: pMin.y });
    expect(h.input.pollTickCommands(w.tick)).toHaveLength(0);
    expect(h.input.getSkySwordState()?.mode).toBe('wait');

    // Right-click enemy hero 2 (9m) -> target + skill (chase)
    const pHero2 = projectToScreen(9, 0.9, 0, h.cam);
    h.canvas.dispatch('pointerdown', { button: 2, pointerType: 'mouse', clientX: pHero2.x, clientY: pHero2.y });
    win.dispatch('pointerup', { button: 2, pointerType: 'mouse', clientX: pHero2.x, clientY: pHero2.y });
    const c2 = h.input.pollTickCommands(w.tick);
    expect(c2).toEqual([
      { actor: 0, type: 'target', targetId: 2, autoAttack: false },
      { actor: 0, type: 'skill', skillId: 'thienKiem' },
    ]);
    step(w, c2);
    expect(h.input.getSkySwordState()?.mode).toBe('chase');

    // Left-click enemy hero 1 (3m) while chasing -> switches and casts immediately
    h.canvas.dispatch('pointerdown', { button: 0, pointerType: 'mouse', clientX: pHero1.x, clientY: pHero1.y });
    win.dispatch('pointerup', { button: 0, pointerType: 'mouse', clientX: pHero1.x, clientY: pHero1.y });
    const c1 = h.input.pollTickCommands(w.tick);
    expect(c1).toEqual([
      { actor: 0, type: 'target', targetId: 1, autoAttack: false },
      { actor: 0, type: 'skill', skillId: 'thienKiem' },
    ]);

    step(w, c1);
    expect(w.fighters[0]!.cast?.skillId).toBe('thienKiem');
    expect(h.input.getSkySwordState()).toBeNull();

    // Tap on enemy hero in wait mode also sends target + skill
    w.fighters[0]!.targetId = null;
    w.fighters[0]!.chaseSkillId = null;
    w.fighters[0]!.cast = null;
    w.fighters[0]!.cooldowns.thienKiem = 0;
    w.fighters[0]!.state = 'idle';
    win.dispatch('keydown', { key: 'F2', code: 'F2', repeat: false });
    expect(h.input.getSkySwordState()?.mode).toBe('wait');
    h.input.tapAt(pHero1.x, pHero1.y);
    const cTap = h.input.pollTickCommands(w.tick);
    expect(cTap).toEqual([
      { actor: 0, type: 'target', targetId: 1, autoAttack: false },
      { actor: 0, type: 'skill', skillId: 'thienKiem' },
    ]);

    h.input.dispose();
  });

  it('ground/minimap move cancels (b) chase but keeps (c) wait; Esc/F2 cancel both without CD; losing target returns (b) -> (c)', () => {
    const w = makeWorld('kiemKhach', 5);
    const h = createHarness(w);

    // (c) Wait mode: ground move keeps wait mode
    win.dispatch('keydown', { key: 'F2', code: 'F2', repeat: false });
    expect(h.input.getSkySwordState()?.mode).toBe('wait');
    h.input.issueMoveCommand(-5, -5);
    const mvWait = h.input.pollTickCommands(w.tick);
    expect(mvWait).toHaveLength(1);
    expect(mvWait[0]!.type).toBe('move');
    expect(h.input.getSkySwordState()?.mode).toBe('wait');

    // Esc cancels (c)
    win.dispatch('keydown', { key: 'Escape', code: 'Escape', repeat: false });
    expect(h.input.isSkySwordActive()).toBe(false);

    // Enter (b) chasing hero 2
    w.fighters[0]!.targetId = 2;
    win.dispatch('keydown', { key: 'F2', code: 'F2', repeat: false });
    step(w, h.input.pollTickCommands(w.tick));
    expect(h.input.getSkySwordState()?.mode).toBe('chase');

    // Minimap/ground move cancels (b)
    h.input.issueMoveCommand(-6, 0);
    const mvChase = h.input.pollTickCommands(w.tick);
    expect(mvChase[0]!.type).toBe('move');
    step(w, mvChase);
    expect(w.fighters[0]!.chaseSkillId).toBeNull();
    expect(h.input.isSkySwordActive()).toBe(false);
    expect(w.fighters[0]!.cooldowns.thienKiem ?? 0).toBe(0);

    // Re-enter (b), then target dies -> transitions (b) -> (c)
    w.fighters[0]!.targetId = 2;
    win.dispatch('keydown', { key: 'F2', code: 'F2', repeat: false });
    step(w, h.input.pollTickCommands(w.tick));
    expect(h.input.getSkySwordState()?.mode).toBe('chase');
    w.fighters[2]!.hp = 0;
    w.fighters[2]!.state = 'dead';
    step(w, []);
    expect(h.input.getSkySwordState()?.mode).toBe('wait');

    // Second F2 cancels (c)
    win.dispatch('keydown', { key: 'F2', code: 'F2', repeat: false });
    expect(h.input.isSkySwordActive()).toBe(false);
    expect(w.fighters[0]!.cooldowns.thienKiem ?? 0).toBe(0);

    // Self death clears active state
    win.dispatch('keydown', { key: 'F2', code: 'F2', repeat: false });
    expect(h.input.isSkySwordActive()).toBe(true);
    w.fighters[0]!.hp = 0;
    w.fighters[0]!.state = 'dead';
    expect(h.input.isSkySwordActive()).toBe(false);

    h.input.dispose();
  });

  it('skySwordFx enforces pool cap 6, 5x hand scale, <= 3 draw calls per sword, fog hide, charge cancel, and post-commit persistence', () => {
    const w = makeWorld('kiemKhach', 5);
    const fx = createSkySwordFx();
    const cam = makeCam();
    // Each pool slot has exactly 3 meshes (sword + aura + column) => 6 * 3 = 18 meshes total.
    expect(fx.group.children.length).toBe(SKY_SWORD_POOL_SIZE * 3);

    // Spawn 8 swords -> pool clamps active count to 6
    for (let i = 0; i < 8; i += 1) {
      fx.onStart({ type: 'skySwordStart', tick: w.tick, actor: 0, targetId: 1, landTick: w.tick + THIEN_KIEM_DURATION }, w);
    }
    expect(fx.getActiveCount()).toBe(SKY_SWORD_POOL_SIZE);

    fx.clear();
    expect(fx.getActiveCount()).toBe(0);

    // Start 1 sword, check scale = 1.3 * 5, spawn height ~14m, accelerating drop, and fog hiding
    w.fighters[0]!.cast = { skillId: 'thienKiem', targetId: 1, tick: 0, committed: false, procs: [], variant: 0 };
    fx.onStart({ type: 'skySwordStart', tick: w.tick, actor: 0, targetId: 1, landTick: w.tick + THIEN_KIEM_DURATION }, w);
    fx.update(w, 0, 0.016, cam, () => true, () => 0, (id) => (id === 1 ? { x: 3, z: 0 } : null));
    const visMeshes = fx.group.children.filter((m) => m.visible);
    expect(visMeshes.length).toBeLessThanOrEqual(3);
    const swordMesh = visMeshes.find((m) => m instanceof THREE.Mesh && m.scale.x === SKY_SWORD_SCALE) as THREE.Mesh;
    expect(swordMesh).toBeDefined();
    expect(swordMesh.scale.x).toBeCloseTo(1.3 * 5, 5);
    expect(swordMesh.rotation.x).toBeCloseTo(Math.PI, 5);
    const tipYStart = swordMesh.position.y - 1.05 * SKY_SWORD_SCALE;
    expect(tipYStart).toBeGreaterThan(SKY_SWORD_SPAWN_HEIGHT_M - 1);

    // Hidden when target point is in fog
    fx.update(w, 0, 0.016, cam, () => false, () => 0, () => ({ x: 3, z: 0 }));
    expect(fx.group.children.filter((m) => m.visible)).toHaveLength(0);

    // Caster death BEFORE commit hides/cancels sword
    w.fighters[0]!.state = 'dead';
    w.fighters[0]!.hp = 0;
    fx.update(w, 0, 0.016, cam, () => true, () => 0, () => ({ x: 3, z: 0 }));
    expect(fx.getActiveCount()).toBe(0);

    // Caster death AFTER commit keeps sword falling until landing, standing, and fading out
    w.fighters[0]!.state = 'recovery';
    w.fighters[0]!.hp = 1000;
    w.fighters[0]!.cast = { skillId: 'thienKiem', targetId: 1, tick: THIEN_KIEM_CHARGE_TICKS, committed: true, procs: [], variant: 0 };
    fx.onStart({ type: 'skySwordStart', tick: w.tick, actor: 0, targetId: 1, landTick: w.tick + THIEN_KIEM_DURATION }, w);
    w.tick += THIEN_KIEM_CHARGE_TICKS;
    fx.update(w, 0, 0.016, cam, () => true, () => 0, () => ({ x: 3, z: 0 }));
    // Kill caster now — sword MUST stay active!
    w.fighters[0]!.state = 'dead';
    w.fighters[0]!.hp = 0;
    w.fighters[0]!.cast = null;
    w.tick += Math.floor(THIEN_KIEM_DROP_TICKS * 0.5);
    fx.update(w, 0, 0.016, cam, () => true, () => 0, () => ({ x: 3, z: 0 }));
    expect(fx.getActiveCount()).toBe(1);
    w.tick += Math.ceil(THIEN_KIEM_DROP_TICKS * 0.5);
    fx.onLand({ type: 'skySwordLand', tick: w.tick, actor: 0, targetId: 1, x: 3, z: 0 }, w);
    fx.update(w, 0, 0.016, cam, () => true, () => 0, () => ({ x: 3, z: 0 }));
    expect(fx.getActiveCount()).toBe(1);
    fx.update(w, 0, 0.85, cam, () => true, () => 0, () => ({ x: 3, z: 0 }));
    expect(fx.getActiveCount()).toBe(0);

    fx.dispose();
  });
});
