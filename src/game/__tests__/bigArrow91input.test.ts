import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createMatchInput } from '../input';
import {
  BIG_ARROW_POOL_SIZE,
  createBigArrowFx,
  orientBigArrowAxialBillboard,
} from '../../render/vfx/bigArrowFx';
import { createWorld, getBigArrowRay, recomputeTamLoVision, step } from '../../sim';
import { XUYEN_VAN_TIEN_COOLDOWN } from '../../sim/skills';
import { createInitialSubSkillState } from '../../sim/tamLo/subSkills';
import { minimapPxToWorld, worldToMinimapPx } from '../../ui/TamLoMinimap';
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

function makeTamLoWorld(teamId: 0 | 1 = 0, charId = 'cungThu'): World {
  const w = createWorld({
    seed: 9101,
    config: { mode: 'tamLo', countdownTicks: 0 },
    fighters: [
      { id: 0, teamId, characterId: charId, x: 0, z: 0, hp: 2000, maxHp: 2000 },
      { id: 1, teamId: teamId === 0 ? 1 : 0, characterId: 'thietThuong', x: 20, z: 0, hp: 2000, maxHp: 2000 },
    ],
  });
  w.minions.length = 0;
  w.fighters[0]!.level = 5;
  w.fighters[0]!.inv.wards = 2;
  w.fighters[0]!.subSkills = createInitialSubSkillState(['flash', 'teleport']);
  recomputeTamLoVision(w);
  return w;
}

function makeCam(): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(56, 16 / 9, 0.1, 300);
  cam.position.set(-14, 22, 0);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  return cam;
}

describe('91b Cung Thủ F2 Xuyên Vân Tiễn input & bigArrowFx', () => {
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

  it('enters aim on F2 and cancels cleanly on second F2, Esc, right-click, death, ward aim, and teleport aim without spending cooldown', () => {
    const w = makeTamLoWorld(0);
    const cam = makeCam();
    const canvas = new StubCanvas();
    const input = createMatchInput({
      domElement: canvas as unknown as HTMLElement,
      camera: cam,
      playerId: 0,
      getWorld: () => w,
      getFighterRenderPos: (id) => {
        const f = w.fighters.find((x) => x.id === id)!;
        return { x: f.x, z: f.z };
      },
    });

    // F2 enters aim mode
    win.dispatch('keydown', { key: 'F2', code: 'F2', repeat: false });
    expect(input.isArrowAiming()).toBe(true);
    expect(input.getArrowAim()?.skillId).toBe('xuyenVanTien');
    expect(w.fighters[0]!.cooldowns.xuyenVanTien ?? 0).toBe(0);

    // Second F2 cancels
    win.dispatch('keydown', { key: 'F2', code: 'F2', repeat: false });
    expect(input.isArrowAiming()).toBe(false);

    // Esc cancels
    expect(input.toggleArrowAim('xuyenVanTien')).toBe(true);
    win.dispatch('keydown', { key: 'Escape', code: 'Escape', repeat: false });
    expect(input.isArrowAiming()).toBe(false);

    // Right-click on canvas cancels and stops propagation so camera/target don't react
    expect(input.toggleArrowAim('xuyenVanTien')).toBe(true);
    const rc = canvas.dispatch('pointerdown', { button: 2, pointerType: 'mouse', clientX: 500, clientY: 300 });
    expect(rc.prevented).toBe(true);
    expect(rc.stopped).toBe(true);
    expect(input.isArrowAiming()).toBe(false);
    win.dispatch('pointerup', { button: 2, pointerType: 'mouse', clientX: 500, clientY: 300 });
    expect(input.pollTickCommands(w.tick)).toHaveLength(0);

    // Selecting ward aim cancels arrow aim
    expect(input.toggleArrowAim('xuyenVanTien')).toBe(true);
    expect(input.toggleWardAim()).toBe(true);
    expect(input.isArrowAiming()).toBe(false);
    input.cancelWardAim();

    // Selecting teleport cancels arrow aim
    expect(input.toggleArrowAim('xuyenVanTien')).toBe(true);
    win.dispatch('keydown', { key: 'g', code: 'KeyG', repeat: false });
    expect(input.isTeleportAiming()).toBe(true);
    expect(input.isArrowAiming()).toBe(false);
    win.dispatch('keydown', { key: 'Escape', code: 'Escape', repeat: false });

    // Death cancels arrow aim
    expect(input.toggleArrowAim('xuyenVanTien')).toBe(true);
    w.fighters[0]!.state = 'dead';
    w.fighters[0]!.hp = 0;
    expect(input.isArrowAiming()).toBe(false);
    expect(input.getArrowAim()).toBeNull();
    expect(w.fighters[0]!.cooldowns.xuyenVanTien ?? 0).toBe(0);

    input.dispose();
  });

  it('does not enter aim while on cooldown or outside Tam Lộ', () => {
    const w = makeTamLoWorld(0);
    w.fighters[0]!.cooldowns.xuyenVanTien = XUYEN_VAN_TIEN_COOLDOWN;
    const cam = makeCam();
    const canvas = new StubCanvas();
    const input = createMatchInput({
      domElement: canvas as unknown as HTMLElement,
      camera: cam,
      playerId: 0,
      getWorld: () => w,
      getFighterRenderPos: () => ({ x: 0, z: 0 }),
    });
    win.dispatch('keydown', { key: 'F2', code: 'F2', repeat: false });
    expect(input.isArrowAiming()).toBe(false);
    expect(input.isArrowReady('xuyenVanTien')).toBe(false);
    expect(input.pollTickCommands(w.tick)).toHaveLength(0);
    input.dispose();

    const ld = createWorld({
      seed: 9102,
      config: { mode: 'loiDai', countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, characterId: 'cungThu', x: 0, z: 0 },
        { id: 1, teamId: 1, characterId: 'thietThuong', x: 8, z: 0 },
      ],
    });
    const inputLd = createMatchInput({
      domElement: canvas as unknown as HTMLElement,
      camera: cam,
      playerId: 0,
      getWorld: () => ld,
      getFighterRenderPos: () => ({ x: 0, z: 0 }),
    });
    expect(inputLd.toggleArrowAim('xuyenVanTien')).toBe(false);
    expect(inputLd.isArrowAiming()).toBe(false);
    inputLd.dispose();
  });

  it('left-click on 3D map sends exact aimSkill and does NOT emit move/target (even on drag/release), and cursor off-map keeps prior dir', () => {
    const w = makeTamLoWorld(0);
    const cam = makeCam();
    const canvas = new StubCanvas();
    const input = createMatchInput({
      domElement: canvas as unknown as HTMLElement,
      camera: cam,
      playerId: 0,
      getWorld: () => w,
      getFighterRenderPos: () => ({ x: 0, z: 0 }),
    });

    expect(input.toggleArrowAim('xuyenVanTien')).toBe(true);
    const pTarget = projectToScreen(10, 0, 10, cam);
    win.dispatch('pointermove', { target: canvas, pointerType: 'mouse', clientX: pTarget.x, clientY: pTarget.y });
    const aim1 = input.getArrowAim()!;
    expect(aim1.dx).toBeCloseTo(Math.SQRT1_2, 2);
    expect(aim1.dz).toBeCloseTo(Math.SQRT1_2, 2);

    // Moving cursor onto another UI element keeps previous direction
    const otherUi = new StubCanvas();
    win.dispatch('pointermove', { target: otherUi, pointerType: 'mouse', clientX: 50, clientY: 50 });
    const aim2 = input.getArrowAim()!;
    expect(aim2.dx).toBeCloseTo(aim1.dx, 5);
    expect(aim2.dz).toBeCloseTo(aim1.dz, 5);

    // Left click on map confirms shot, prevents move/target/drag
    const downRes = canvas.dispatch('pointerdown', { button: 0, pointerType: 'mouse', clientX: pTarget.x, clientY: pTarget.y });
    expect(downRes.prevented).toBe(true);
    expect(downRes.stopped).toBe(true);
    expect(input.isArrowAiming()).toBe(false);
    win.dispatch('pointerup', { button: 0, pointerType: 'mouse', clientX: pTarget.x, clientY: pTarget.y });

    const cmds = input.pollTickCommands(w.tick + 1);
    expect(cmds).toHaveLength(1);
    const cmd = cmds[0]!;
    expect(cmd.type).toBe('aimSkill');
    if (cmd.type !== 'aimSkill') throw new Error('expected aimSkill');
    expect(cmd.skillId).toBe('xuyenVanTien');
    const len = Math.hypot(cmd.x, cmd.z);
    expect(cmd.x / len).toBeCloseTo(Math.SQRT1_2, 2);
    expect(cmd.z / len).toBeCloseTo(Math.SQRT1_2, 2);

    input.dispose();
  });

  it('minimap hover/confirm works accurately for both Blue and Red rotated teams', () => {
    for (const team of [0, 1] as const) {
      const w = makeTamLoWorld(team);
      const cam = makeCam();
      const canvas = new StubCanvas();
      const input = createMatchInput({
        domElement: canvas as unknown as HTMLElement,
        camera: cam,
        playerId: 0,
        getWorld: () => w,
        getFighterRenderPos: () => ({ x: 0, z: 0 }),
      });

      const half = w.config.arenaHalfSize;
      // Pick a minimap corner/quadrant point in screen space and verify world round-trip
      const px = worldToMinimapPx(30, -20, 270, half, team);
      const worldPt = minimapPxToWorld(px.px, px.py, 270, half, team);

      expect(input.toggleArrowAim('xuyenVanTien')).toBe(true);
      expect(input.updateArrowAimWorld(worldPt.x, worldPt.z)).toBe(true);
      const ray = getBigArrowRay(0, 0, worldPt.x, worldPt.z, half)!;
      expect(input.getArrowAim()!.dx).toBeCloseTo(ray.dx, 4);
      expect(input.getArrowAim()!.dz).toBeCloseTo(ray.dz, 4);

      expect(input.confirmArrowAimAt(worldPt.x, worldPt.z)).toBe(true);
      expect(input.isArrowAiming()).toBe(false);
      const cmds = input.pollTickCommands(w.tick + 1);
      expect(cmds).toHaveLength(1);
      const cmd = cmds[0]!;
      expect(cmd.type).toBe('aimSkill');
      if (cmd.type !== 'aimSkill') throw new Error('expected aimSkill');
      const len = Math.hypot(cmd.x, cmd.z);
      expect(cmd.x / len).toBeCloseTo(ray.dx, 2);
      expect(cmd.z / len).toBeCloseTo(ray.dz, 2);
      input.dispose();
    }
  });

  it('touch drag fires aimed direction, dragging back to cancel drops without cooldown, and joystick stays live', () => {
    const w = makeTamLoWorld(0);
    const cam = makeCam();
    const canvas = new StubCanvas();
    const input = createMatchInput({
      domElement: canvas as unknown as HTMLElement,
      camera: cam,
      playerId: 0,
      getWorld: () => w,
      getFighterRenderPos: () => ({ x: 0, z: 0 }),
    });

    // Joystick moves while aiming
    input.setStick({ x: 1, y: 0 });
    expect(input.aimArrowBy('xuyenVanTien', { x: 0, y: -60 })).toBe(true);
    expect(input.isArrowAiming()).toBe(true);
    // For cam at (-14,22,0) looking at (0,0,0), screen-up (0,-1) points along +X.
    const aim = input.getArrowAim()!;
    expect(aim.dx).toBeCloseTo(1, 3);
    expect(aim.dz).toBeCloseTo(0, 3);

    // Drag back near centre cancels
    expect(input.aimArrowBy('xuyenVanTien', null)).toBe(false);
    expect(input.getArrowAim()).toBeNull();
    expect(input.releaseArrow(false)).toBe(false);
    expect(input.isArrowAiming()).toBe(false);
    expect(w.fighters[0]!.cooldowns.xuyenVanTien ?? 0).toBe(0);

    // Drag out and release fires aimSkill AND stick still emits move
    expect(input.aimArrowBy('xuyenVanTien', { x: 40, y: -40 })).toBe(true);
    expect(input.releaseArrow(true)).toBe(true);
    expect(input.isArrowAiming()).toBe(false);
    const cmds = input.pollTickCommands(w.tick + 1);
    expect(cmds.some((c) => c.type === 'aimSkill')).toBe(true);
    expect(cmds.some((c) => c.type === 'move')).toBe(true);

    input.dispose();
  });

  it('orientBigArrowAxialBillboard maps +X to flight dir and faces camera; bigArrowFx caps at 10, respects fog, and interpolates smoothly', () => {
    const q = new THREE.Quaternion();
    const xAxis = new THREE.Vector3();
    const zAxis = new THREE.Vector3();
    const dirs: ReadonlyArray<readonly [number, number]> = [
      [1, 0],
      [0, 1],
      [Math.SQRT1_2, Math.SQRT1_2],
      [-Math.SQRT1_2, Math.SQRT1_2],
    ];
    for (const [dx, dz] of dirs) {
      orientBigArrowAxialBillboard(q, dx, dz, 0, 1, 0, -14, 22, 0);
      xAxis.set(1, 0, 0).applyQuaternion(q);
      zAxis.set(0, 0, 1).applyQuaternion(q);
      expect(xAxis.x).toBeCloseTo(dx, 5);
      expect(xAxis.y).toBeCloseTo(0, 5);
      expect(xAxis.z).toBeCloseTo(dz, 5);
      const toCam = new THREE.Vector3(-14, 21, 0).normalize();
      expect(zAxis.dot(toCam)).toBeGreaterThan(0.1);
    }

    // Pool cap = 10, fog culling, smooth interpolation
    const w = makeTamLoWorld(0);
    w.bigArrows = Array.from({ length: 14 }, (_, i) => ({
      id: i + 1,
      ownerId: 0,
      teamId: 0,
      x: i,
      z: 0,
      dx: 1,
      dz: 0,
      speed: 14,
      baseDamage: 1800,
      bonus: 0,
      atkMult: 1,
      spawnX: i,
      spawnZ: 0,
      ageTicks: 20,
    }));
    const fx = createBigArrowFx();
    const cam = makeCam();
    // Hide arrows with interpolated x >= 4.5 in fog (id=1..5 have x=0..4 -> interpolated <= 3.88; id=6 has x=5 -> interpolated ~4.88)
    fx.update(w, 0.5, 0.016, cam, (x) => x < 4.5, () => 0, null);
    const arrowMeshes = fx.group.children.filter((c) => c instanceof THREE.Mesh && c.geometry instanceof THREE.PlaneGeometry);
    const visibleArrows = arrowMeshes.filter((m) => m.visible);
    expect(visibleArrows.length).toBeLessThanOrEqual(BIG_ARROW_POOL_SIZE);
    expect(visibleArrows.length).toBe(5);
    // Check midpoint interpolation: back-projected prev = x - 14/60
    const first = visibleArrows.find((m) => Math.abs(m.position.x - (0 - (14 / 60) * 0.5)) < 0.05);
    expect(first).toBeDefined();

    // Advance tick and check alpha=0.5 interpolates smoothly
    step(w, []);
    fx.update(w, 0.5, 0.016, cam, () => true, () => 0, null);
    const allVisible = arrowMeshes.filter((m) => m.visible);
    expect(allVisible.length).toBeLessThanOrEqual(BIG_ARROW_POOL_SIZE);
    fx.dispose();
  });
});
