import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createMatchInput, selectNextEnemyTarget, pickTouchSwitchTarget } from '../input';
import { createMatchPresenter, TAM_LO_ALLY_IN_BUSH_ALPHA } from '../presenter';
import { createCombatOverlayState, feedCombatOverlayEvents, syncNametagPoolState } from '../../render/vfx/combatOverlay';
import { createTamLoWorld, createWorld, recomputeTamLoVision, step } from '../../sim';
import { TAM_LO_BUSHES } from '../../sim/tamLo/mapConfig';
import type { CharacterAnimController, CharacterModelHandle } from '../../render/character';
import type { VfxSystemHandle } from '../../render/vfx';
import type { FighterState, SimEvent, World } from '../../sim/types';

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
  dispatch(type: string, ev: Record<string, unknown> = {}): void {
    const full = { type, target: this, preventDefault() {}, stopImmediatePropagation() {}, ...ev };
    for (const fn of this.listeners.get(type) ?? []) fn(full);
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

function makeModelStub(): { model: CharacterModelHandle; bodyMat: THREE.MeshStandardMaterial; weaponMat: THREE.MeshStandardMaterial; ctrl: CharacterAnimController } {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff });
  const weaponMat = new THREE.MeshStandardMaterial({ color: 0xcccccc });
  const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), bodyMat);
  const weaponMesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1, 0.2), weaponMat);
  group.add(bodyMesh, weaponMesh);
  const bone = () => new THREE.Object3D();
  const boneMap = {
    hips: bone(),
    chest: bone(),
    head: bone(),
    hand_L: bone(),
    hand_R: bone(),
    foot_L: bone(),
    foot_R: bone(),
    weapon: bone(),
  };
  const model = {
    group,
    weaponTip: new THREE.Object3D(),
    weapon: { headMaterial: weaponMat },
    weaponHeadMesh: weaponMesh,
    backWeapons: { backGroup: new THREE.Group() },
    rig: { boneMap, handAnchors: { L: { gripCenterLocal: new THREE.Vector3() }, R: { gripCenterLocal: new THREE.Vector3() } } },
    dispose: () => {},
  } as unknown as CharacterModelHandle;
  const ctrl = {
    currentAnim: 'idle' as const,
    currentTick: 0,
    play: () => {},
    cut: () => {},
    update: () => {},
    setTick: () => {},
    setPosed: () => false,
    setSkillTarget: () => {},
    setKinhCongRun: () => {},
    getTickLength: () => 60,
    getVisualOffset: () => ({ x: 0, y: 0, z: 0 }),
    dispose: () => {},
  } as unknown as CharacterAnimController;
  return { model, bodyMat, weaponMat, ctrl };
}

function makeVfxSpy(): { vfx: VfxSystemHandle; smokeCalls: Array<[number, number]>; footstepCalls: number; rageCalls: Array<{ id: number; active: boolean; op: number }>; tkCalls: Array<{ id: number; active: boolean; op: number }> } {
  const smokeCalls: Array<[number, number]> = [];
  let footstepCalls = 0;
  const rageCalls: Array<{ id: number; active: boolean; op: number }> = [];
  const tkCalls: Array<{ id: number; active: boolean; op: number }> = [];
  const noop = () => {};
  const vfx = {
    group: new THREE.Group(),
    triggerStealthSmoke: (x: number, z: number) => smokeCalls.push([x, z]),
    triggerFootstep: () => { footstepCalls += 1; },
    setFighterRage: (id: number, _x: number, _z: number, active: boolean, op = 1) => rageCalls.push({ id, active, op }),
    setFighterTocKich: (id: number, _x: number, _z: number, _f: number, active: boolean, op = 1) => tkCalls.push({ id, active, op }),
    setFighterTeamAura: noop,
    clearActorAttackVfx: noop,
    update: noop,
    resetRound: noop,
    dispose: noop,
    getStats: () => ({ activeFx: 0, activeParticles: 0 }),
  } as unknown as VfxSystemHandle;
  return {
    vfx,
    smokeCalls,
    get footstepCalls() { return footstepCalls; },
    rageCalls,
    tkCalls,
  };
}

describe('90b Thích Khách input, click-lock, stealth visibility (3 modes)', () => {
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

  it('click-to-hit sends clicked:true only on tight body hit; hover, Q/Tab, touch switch ignore stealthed ninja; visible target wins priority', () => {
    const w = createWorld({
      seed: 910,
      config: { mode: 'loiDai', countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', name: 'Me' },
        { id: 1, teamId: 1, x: 4, z: 0, characterId: 'ninja', name: 'Stealth' },
      ],
    });
    w.fighters[1]!.tangHinhTicks = 400;

    const cam = new THREE.PerspectiveCamera(56, 16 / 9, 0.1, 200);
    cam.position.set(2, 12, 16);
    cam.lookAt(2, 0.9, 0);
    cam.updateMatrixWorld();

    const canvas = new StubCanvas();
    const notices: string[] = [];
    const input = createMatchInput({
      domElement: canvas as unknown as HTMLElement,
      camera: cam,
      playerId: 0,
      getWorld: () => w,
      getFighterRenderPos: (id) => {
        const f = w.fighters.find((x) => x.id === id)!;
        return { x: f.x, z: f.z };
      },
      onNotice: (m) => notices.push(m),
    });

    // Q / Tab / touch switch ignore stealthed enemy
    expect(selectNextEnemyTarget(w, 0)).toBeNull();
    expect(pickTouchSwitchTarget(w, 0)).toBeNull();

    // Hover directly over stealthed ninja's chest does NOT expose hover / cursor
    const chestPt = projectToScreen(4, 1.0, 0, cam);
    win.dispatch('pointermove', { target: canvas, clientX: chestPt.x, clientY: chestPt.y, button: 0, pointerType: 'mouse' });
    expect(input.getHoveredTargetId()).toBeNull();
    expect(canvas.style.cursor ?? '').toBe('');

    // Off-body click (0.6m beside center: inside normal 0.75m capsule, outside tight 0.44m body capsule) -> move, NOT target
    const offPt = projectToScreen(4.6, 1.0, 0, cam);
    canvas.dispatch('pointerdown', { clientX: offPt.x, clientY: offPt.y, button: 0, pointerType: 'mouse' });
    let cmds = input.pollTickCommands(1);
    expect(cmds.length).toBe(1);
    expect(cmds[0]!.type).toBe('move');

    // Direct body click sends target with clicked: true (and does NOT set hover!)
    canvas.dispatch('pointerdown', { clientX: chestPt.x, clientY: chestPt.y, button: 0, pointerType: 'mouse' });
    expect(input.getHoveredTargetId()).toBeNull();
    cmds = input.pollTickCommands(2);
    expect(cmds).toEqual([{ actor: 0, type: 'target', targetId: 1, autoAttack: false, clicked: true }]);

    // Direct touch tap also sends clicked: true
    input.tapAt(chestPt.x, chestPt.y);
    cmds = input.pollTickCommands(3);
    expect(cmds).toEqual([{ actor: 0, type: 'target', targetId: 1, autoAttack: false, clicked: true }]);

    // Visible target overlapping stealthed ninja ALWAYS wins priority (no clicked:true)
    const wOverlap = createWorld({
      seed: 911,
      config: { mode: 'loiDai', countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', name: 'Me' },
        { id: 1, teamId: 1, x: 4, z: 0, characterId: 'ninja', name: 'Stealth' },
        { id: 2, teamId: 1, x: 4.35, z: 0.1, characterId: 'cungThu', name: 'Visible' },
      ],
    });
    wOverlap.fighters[1]!.tangHinhTicks = 400;
    const inputOverlap = createMatchInput({
      domElement: canvas as unknown as HTMLElement,
      camera: cam,
      playerId: 0,
      getWorld: () => wOverlap,
      getFighterRenderPos: (id) => {
        const f = wOverlap.fighters.find((x) => x.id === id)!;
        return { x: f.x, z: f.z };
      },
    });
    canvas.dispatch('pointerdown', { clientX: chestPt.x, clientY: chestPt.y, button: 0, pointerType: 'mouse' });
    const overlapCmds = inputOverlap.pollTickCommands(4);
    expect(overlapCmds).toEqual([{ actor: 0, type: 'target', targetId: 2, autoAttack: false }]);

    // In Tam Lộ, clicking a stealthed ninja hidden inside a bush (not visible without stealth) MUST NOT hit it
    const wTamLo = createTamLoWorld({
      seed: 912,
      players: [
        { name: 'Me', characterId: 'thietThuong', teamId: 0 },
        { name: 'Stealth', characterId: 'ninja', teamId: 1 },
      ],
    });
    const bush = TAM_LO_BUSHES[0]!.circles[0]!;
    const tlMe = wTamLo.fighters.find((f) => f.id === 0)!;
    const tlNinja = wTamLo.fighters.find((f) => f.teamId === 1)!;
    tlMe.x = bush.x + bush.r + 4;
    tlMe.z = bush.z;
    tlNinja.x = bush.x;
    tlNinja.z = bush.z;
    tlNinja.tangHinhTicks = 400;
    recomputeTamLoVision(wTamLo);
    const tlCam = new THREE.PerspectiveCamera(56, 16 / 9, 0.1, 200);
    tlCam.position.set(bush.x, 12, bush.z + 16);
    tlCam.lookAt(bush.x, 0.9, bush.z);
    tlCam.updateMatrixWorld();
    const tlCanvas = new StubCanvas();
    const tlInput = createMatchInput({
      domElement: tlCanvas as unknown as HTMLElement,
      camera: tlCam,
      playerId: 0,
      getWorld: () => wTamLo,
      getFighterRenderPos: (id) => {
        const f = wTamLo.fighters.find((x) => x.id === id)!;
        return { x: f.x, z: f.z };
      },
    });
    const bushPt = projectToScreen(bush.x, 1.0, bush.z, tlCam);
    tlCanvas.dispatch('pointerdown', { clientX: bushPt.x, clientY: bushPt.y, button: 0, pointerType: 'mouse' });
    const tlCmds = tlInput.pollTickCommands(1);
    expect(tlCmds.some((c) => c.type === 'target' && c.targetId === tlNinja.id)).toBe(false);

    input.dispose();
    inputOverlap.dispose();
    tlInput.dispose();
    expect(notices).toEqual([]);
  });

  it('blocks F2 when docTan === 0 with notice and stops F1 repeat + queued attacks on F4 tangHinh', () => {
    const w = createWorld({
      seed: 913,
      config: { mode: 'loiDai', countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja', name: 'Me' },
        { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', name: 'Opp' },
      ],
    });
    const canvas = new StubCanvas();
    const cam = new THREE.PerspectiveCamera(56, 16 / 9, 0.1, 200);
    cam.position.set(0, 10, 12);
    cam.lookAt(0, 0, 0);
    const notices: string[] = [];
    const input = createMatchInput({
      domElement: canvas as unknown as HTMLElement,
      camera: cam,
      playerId: 0,
      getWorld: () => w,
      getFighterRenderPos: (id) => {
        const f = w.fighters.find((x) => x.id === id)!;
        return { x: f.x, z: f.z };
      },
      onNotice: (m) => notices.push(m),
    });

    // F2 with 0 pellets -> blocked, notice emitted
    w.fighters[0]!.docTan = 0;
    win.dispatch('keydown', { key: 'F2', code: 'F2' });
    expect(input.pollTickCommands(1)).toEqual([]);
    expect(notices).toEqual(['Cần ít nhất 1 viên Độc tán']);

    // F2 with 1 pellet -> allowed
    w.fighters[0]!.docTan = 1;
    win.dispatch('keydown', { key: 'F2', code: 'F2' });
    expect(input.pollTickCommands(2)).toEqual([{ actor: 0, type: 'skill', skillId: 'baoDoc' }]);

    // Start F1 repeat, let it enter casting, then press F4 -> clears queued F1/auto-repeat
    win.dispatch('keydown', { key: 'F1', code: 'F1' });
    expect(input.pollTickCommands(3)).toEqual([{ actor: 0, type: 'skill', skillId: 'nhatKich' }]);
    w.fighters[0]!.targetId = 1;
    w.fighters[0]!.cast = { skillId: 'nhatKich', targetId: 1, tick: 10, committed: true, procs: [], variant: 0 };
    expect(input.pollTickCommands(4)).toEqual([]);
    // Queue an attack before F4
    input.pushCommand({ actor: 0, type: 'target', targetId: 1, autoAttack: true });
    win.dispatch('keydown', { key: 'F4', code: 'F4' });
    const f4Cmds = input.pollTickCommands(5);
    expect(f4Cmds).toEqual([{ actor: 0, type: 'skill', skillId: 'tangHinh' }]);
    // Simulate cast ending while stealthed: F1 MUST NOT repeat
    w.fighters[0]!.cast = null;
    w.fighters[0]!.tangHinhTicks = 600;
    expect(input.pollTickCommands(10)).toEqual([]);
    input.dispose();
  });

  it('presenter & combatOverlay enforce stealth alpha 0.45 (self/ally) and a faint ghost (enemy) in all 3 modes and reveal on matchEnd', () => {
    const modes: Array<'loiDai' | 'theLucChien' | 'tamLo'> = ['loiDai', 'theLucChien', 'tamLo'];
    for (const mode of modes) {
      const w: World =
        mode === 'tamLo'
          ? createTamLoWorld({
              seed: 920,
              players: [
                { name: 'Ninja', characterId: 'ninja', teamId: 0 },
                { name: 'Ally', characterId: 'thietThuong', teamId: 0 },
                { name: 'Enemy', characterId: 'thietThuong', teamId: 1 },
              ],
            })
          : createWorld({
              seed: 920,
              config: { mode, countdownTicks: 0, tlcWaitTicks: 0 },
              fighters: [
                { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja', name: 'Ninja' },
                { id: 1, teamId: 0, x: 1, z: 0, characterId: 'thietThuong', name: 'Ally' },
                { id: 2, teamId: 1, x: 2, z: 0, characterId: 'thietThuong', name: 'Enemy' },
              ],
            });
      const ninja = w.fighters.find((f) => f.id === 0)!;
      const ally = w.fighters.find((f) => f.teamId === 0 && f.id !== 0)!;
      const enemy = w.fighters.find((f) => f.teamId === 1)!;
      ninja.x = 0; ninja.z = 0; ninja.tangHinhTicks = 500; ninja.rageTicks = 100; ninja.tocKichActive = true;
      ally.x = 1; ally.z = 0;
      enemy.x = 2; enemy.z = 0;
      if (mode === 'tamLo') recomputeTamLoVision(w);

      // 1. Viewed by Ally -> alpha 0.45 (body + weapon)
      const stubsAlly = w.fighters.map(() => makeModelStub());
      const vfxAlly = makeVfxSpy();
      const presAlly = createMatchPresenter(
        stubsAlly.map((s) => s.model),
        stubsAlly.map((s) => s.ctrl),
        w.fighters,
        { localPlayerId: ally.id, vfx: vfxAlly.vfx, audio: { playSfx: vi.fn() } as never },
      );
      const poses = w.fighters.map((f) => ({ x: f.x, z: f.z, facing: 0 }));
      presAlly.update(w, poses, poses, 1, 0.016);
      const nIdx = w.fighters.indexOf(ninja);
      expect(stubsAlly[nIdx]!.bodyMat.opacity, mode).toBeCloseTo(TAM_LO_ALLY_IN_BUSH_ALPHA, 5);
      expect(stubsAlly[nIdx]!.weaponMat.opacity, mode).toBeCloseTo(TAM_LO_ALLY_IN_BUSH_ALPHA, 5);
      expect(stubsAlly[nIdx]!.model.group.visible, mode).toBe(true);
      presAlly.dispose();

      // 2. Viewed by Enemy -> 95: barely visible ghost of the body only, rage/tocKich off, smoke on start/end, nametag hidden
      const stubsEnemy = w.fighters.map(() => makeModelStub());
      const vfxEnemy = makeVfxSpy();
      const presEnemy = createMatchPresenter(
        stubsEnemy.map((s) => s.model),
        stubsEnemy.map((s) => s.ctrl),
        w.fighters,
        { localPlayerId: enemy.id, vfx: vfxEnemy.vfx, audio: { playSfx: vi.fn() } as never },
      );
      presEnemy.onTickEvents([{ type: 'tangHinhStart', tick: 1, actor: ninja.id, durationTicks: 900 } as SimEvent], w);
      presEnemy.update(w, poses, poses, 1, 0.016);
      expect(stubsEnemy[nIdx]!.bodyMat.opacity, mode).toBeLessThanOrEqual(0.05);
      expect(stubsEnemy[nIdx]!.weaponMat.opacity, mode).toBeLessThanOrEqual(0.05);
      expect(stubsEnemy[nIdx]!.model.group.visible, mode).toBe(true);
      expect(vfxEnemy.smokeCalls.length, mode).toBe(1);
      expect(vfxEnemy.rageCalls.some((c) => c.id === ninja.id && c.active), mode).toBe(false);
      expect(vfxEnemy.tkCalls.some((c) => c.id === ninja.id && c.active), mode).toBe(false);

      // CombatOverlay hides stealthed enemy nametag & suppresses floating text in all 3 modes
      const ov = createCombatOverlayState(40, Math.max(10, w.fighters.length), enemy.id);
      const posOf = (id: number) => {
        const f = w.fighters.find((x: FighterState) => x.id === id)!;
        return { x: f.x, z: f.z, topY: 1.8 };
      };
      syncNametagPoolState(ov, w, posOf, enemy.id, ninja.id);
      expect(ov.nametags[nIdx]!.active, mode).toBe(false);
      expect(ov.fogHiddenIds.has(ninja.id), mode).toBe(true);
      feedCombatOverlayEvents(
        ov,
        [
          { type: 'rageStart', tick: 2, actor: ninja.id } as SimEvent,
          { type: 'tocKichStart', tick: 2, actor: ninja.id, targetId: enemy.id } as SimEvent,
        ],
        w,
        posOf,
      );
      expect(ov.slots.some((s) => s.active), mode).toBe(false);

      // matchEnd reveals everyone at alpha 1 and shows nametag
      w.phase = 'matchEnd';
      presEnemy.update(w, poses, poses, 1, 0.016);
      expect(stubsEnemy[nIdx]!.bodyMat.opacity, mode).toBe(1);
      expect(stubsEnemy[nIdx]!.model.group.visible, mode).toBe(true);
      syncNametagPoolState(ov, w, posOf, enemy.id, null);
      expect(ov.nametags[nIdx]!.active, mode).toBe(true);

      // Reappear smoke on tangHinhEnd
      ninja.tangHinhTicks = 0;
      presEnemy.onTickEvents([{ type: 'tangHinhEnd', tick: 3, actor: ninja.id, reason: 'expire' } as SimEvent], w);
      expect(vfxEnemy.smokeCalls.length, mode).toBe(2);
      presEnemy.dispose();
    }

    // Smoke test step sanity
    const wt = createWorld({
      seed: 930,
      config: { mode: 'loiDai', countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
        { id: 1, teamId: 1, x: 2, z: 0, characterId: 'thietThuong' },
      ],
    });
    const evs = step(wt, [{ actor: 0, type: 'skill', skillId: 'tangHinh' }]);
    expect(evs.some((e) => e.type === 'tangHinhStart' && e.actor === 0)).toBe(true);
  });
});
