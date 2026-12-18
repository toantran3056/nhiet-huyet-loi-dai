import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createTamLoWorld, createWorld } from '../../sim';
import { pickTeamBarColor } from '../../render/teamColors';
import {
  ALL_SLOTS,
  HP_POTION_ACTION,
  WARD_ACTION,
  createHotbarStore,
  defaultLayout,
  hotbarKeyFor,
  resolveHotbarKey,
  swapSlots,
  type StorageLike,
} from '../hotbar';
import { createMatchInput } from '../input';

class StubDomElement {
  listeners = new Map<string, Set<(ev: unknown) => void>>();
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  addEventListener(type: string, fn: (ev: unknown) => void) {
    let s = this.listeners.get(type);
    if (!s) {
      s = new Set();
      this.listeners.set(type, s);
    }
    s.add(fn);
  }
  removeEventListener(type: string, fn: (ev: unknown) => void) {
    this.listeners.get(type)?.delete(fn);
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 1280, height: 720 };
  }
  dispatch(type: string, ev: Record<string, unknown>) {
    const full = { type, target: this, defaultPrevented: false, preventDefault() { full.defaultPrevented = true; }, ...ev };
    for (const fn of this.listeners.get(type) ?? []) fn(full);
    return full;
  }
}

describe('26b: faction colours', () => {
  it('Tam Lộ colours bars by faction whichever side the local player is on', () => {
    // Playing Red: allies (Red) red, enemies (Blue) blue.
    expect(pickTeamBarColor({ mode: 'tamLo', teamId: 1, isAlly: true })).toBe('red');
    expect(pickTeamBarColor({ mode: 'tamLo', teamId: 0, isAlly: false })).toBe('blue');
    // Playing Blue: allies blue, enemies red.
    expect(pickTeamBarColor({ mode: 'tamLo', teamId: 0, isAlly: true })).toBe('blue');
    expect(pickTeamBarColor({ mode: 'tamLo', teamId: 1, isAlly: false })).toBe('red');
    // Own hero keeps its highlight.
    expect(pickTeamBarColor({ mode: 'tamLo', teamId: 1, isAlly: true, isSelf: true })).toBe('self');
  });

  it('other modes keep ally blue / enemy red', () => {
    expect(pickTeamBarColor({ mode: 'theLucChien', teamId: 1, isAlly: true })).toBe('blue');
    expect(pickTeamBarColor({ mode: 'theLucChien', teamId: 0, isAlly: false })).toBe('red');
    expect(pickTeamBarColor({ mode: undefined, teamId: 1, isAlly: false })).toBe('red');
  });
});

describe('26b: Tam Lộ hotbar (potion + ward)', () => {
  it('default Tam Lộ layout holds the potion and the ward; other modes have no ward', () => {
    const tl = defaultLayout('ninja', 'tamLo');
    expect(tl.d1).toBe(HP_POTION_ACTION);
    expect(tl.d2).toBe(WARD_ACTION);
    expect(tl.d3).toBeNull();
    const classic = defaultLayout('ninja');
    expect(ALL_SLOTS.some((s) => classic[s] === WARD_ACTION)).toBe(false);
  });

  it('J and the ward slot key resolve to the ward, the potion slot key to the potion; 3 is a plain slot', () => {
    const tl = defaultLayout('ninja', 'tamLo');
    expect(resolveHotbarKey({ key: 'j', code: 'KeyJ' }, tl, 'tamLo')).toEqual({ kind: 'ward' });
    expect(resolveHotbarKey({ key: '2', code: 'Digit2' }, tl, 'tamLo')).toEqual({ kind: 'ward' });
    expect(resolveHotbarKey({ key: '1', code: 'Digit1' }, tl, 'tamLo')).toEqual({ kind: 'potion' });
    expect(resolveHotbarKey({ key: '3', code: 'Digit3' }, tl, 'tamLo')).toBeNull();
    expect(resolveHotbarKey({ key: 'j', code: 'KeyJ' }, defaultLayout('ninja'))).toBeNull();
  });

  it('swaps persist per mode in storage', () => {
    const mem = new Map<string, string>();
    const storage: StorageLike = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) };
    const a = createHotbarStore(storage);
    a.set('ninja', swapSlots(a.get('ninja', 'tamLo'), 'd2', 'd7'), 'tamLo');
    const b = createHotbarStore(storage);
    expect(b.get('ninja', 'tamLo').d7).toBe(WARD_ACTION);
    expect(b.get('ninja', 'tamLo').d2).toBeNull();
    // The classic layout is untouched.
    expect(b.get('ninja').d7).toBeNull();
    expect(hotbarKeyFor('ninja', 'tamLo')).toBe('tamLo:ninja');
    expect(b.reset('ninja', 'tamLo').d2).toBe(WARD_ACTION);
  });

  it('match input: J / ward slot enter ward aim, potion slot sends useItem; 3 no longer aims', () => {
    const prevWin = (globalThis as { window?: unknown }).window;
    const winStub = new StubDomElement();
    (globalThis as { window?: unknown }).window = winStub;
    try {
      const cam = new THREE.PerspectiveCamera(56, 1280 / 720, 0.2, 260);
      cam.position.set(0, 6, 12);
      cam.lookAt(0, 0.9, 0);
      cam.updateMatrixWorld(true);
      const world = createTamLoWorld({ seed: 5 });
      world.phase = 'fighting';
      const me = world.fighters[0]!;
      me.inv.wards = 1;
      me.inv.potions = 2;
      const input = createMatchInput({
        domElement: new StubDomElement() as unknown as HTMLElement,
        camera: cam,
        playerId: me.id,
        getWorld: () => world,
        getFighterRenderPos: (id) => {
          const f = world.fighters.find((item) => item.id === id)!;
          return { x: f.x, z: f.z };
        },
      });
      winStub.dispatch('keydown', { key: '3', code: 'Digit3', repeat: false });
      expect(input.isWardAiming()).toBe(false);
      winStub.dispatch('keydown', { key: 'j', code: 'KeyJ', repeat: false });
      expect(input.isWardAiming()).toBe(true);
      winStub.dispatch('keydown', { key: 'j', code: 'KeyJ', repeat: false });
      expect(input.isWardAiming()).toBe(false);
      winStub.dispatch('keydown', { key: '2', code: 'Digit2', repeat: false });
      expect(input.isWardAiming()).toBe(true);
      input.cancelWardAim();
      winStub.dispatch('keydown', { key: '1', code: 'Digit1', repeat: false });
      expect(input.pollTickCommands(1)).toEqual([{ actor: me.id, type: 'useItem', kind: 'potion' }]);
      // No wards left: J does nothing.
      me.inv.wards = 0;
      winStub.dispatch('keydown', { key: 'j', code: 'KeyJ', repeat: false });
      expect(input.isWardAiming()).toBe(false);
      input.dispose();

      // Classic mode: slot 1 is still the old potion command.
      const w2 = createWorld({
        seed: 1,
        config: { countdownTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
          { id: 1, teamId: 1, x: 1, z: 0 },
        ],
      });
      const input2 = createMatchInput({
        domElement: new StubDomElement() as unknown as HTMLElement,
        camera: cam,
        playerId: 0,
        getWorld: () => w2,
        getFighterRenderPos: (id) => {
          const f = w2.fighters.find((item) => item.id === id)!;
          return { x: f.x, z: f.z };
        },
      });
      winStub.dispatch('keydown', { key: '1', code: 'Digit1', repeat: false });
      expect(input2.pollTickCommands(1)).toEqual([{ actor: 0, type: 'potion', kind: 'hp' }]);
      input2.dispose();
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
    }
  });
});
