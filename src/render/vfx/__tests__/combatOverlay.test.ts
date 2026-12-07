import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createCombatOverlay } from '../combatOverlay';
import { createMatchInput } from '../../../game/input';
import { createMatchHud } from '../../../ui';
import { createWorld, step } from '../../../sim';
import type { SimEvent } from '../../../sim/types';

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

  dispatch(type: string, ev: Record<string, unknown> = {}): Record<string, unknown> {
    const full: Record<string, unknown> = {
      type,
      target: this,
      defaultPrevented: false,
      preventDefault() {
        full.defaultPrevented = true;
      },
      ...ev,
    };
    for (const fn of this.listeners.get(type) ?? []) {
      fn(full);
    }
    return full;
  }
}

class StubEl extends StubTarget {
  tagName: string;
  children: StubEl[] = [];
  parentNode: StubEl | null = null;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  className = '';
  textContent = '';
  type = '';
  title = '';
  src = '';
  alt = '';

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

  appendChild(child: StubEl): StubEl {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  append(...nodes: StubEl[]): void {
    for (const n of nodes) this.appendChild(n);
  }

  replaceChildren(...nodes: StubEl[]): void {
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
    if (this.tagName === 'CANVAS') {
      return { left: 0, top: 0, width: 1280, height: 720 };
    }
    return { left: 0, top: 0, width: 0, height: 0 };
  }

  querySelector(selector: string): StubEl | null {
    const m = selector.match(/^\[data-testid="([^"]+)"\]$/);
    if (!m) return null;
    const targetId = m[1];
    const visit = (node: StubEl): StubEl | null => {
      if (node.dataset.testid === targetId) return node;
      for (const ch of node.children) {
        const hit = visit(ch);
        if (hit) return hit;
      }
      return null;
    };
    return visit(this);
  }

  querySelectorAll(selector: string): StubEl[] {
    const m = selector.match(/^\[data-testid="([^"]+)"\]$/);
    if (!m) return [];
    const targetId = m[1];
    const out: StubEl[] = [];
    const visit = (node: StubEl): void => {
      if (node.dataset.testid === targetId) out.push(node);
      for (const ch of node.children) visit(ch);
    };
    visit(this);
    return out;
  }
}

describe('13k CombatOverlay overhead nametags, target glow frame & lethal damage popup', () => {
  let prevWin: unknown;
  let prevDoc: unknown;
  let winStub: StubTarget & { innerWidth: number; innerHeight: number; location: { search: string } };
  let docStub: StubTarget & {
    hidden: boolean;
    createElementCount: number;
    createElement: (tag: string) => StubEl;
    createElementNS: (_ns: string, tag: string) => StubEl;
  };

  beforeEach(() => {
    prevWin = (globalThis as { window?: unknown }).window;
    prevDoc = (globalThis as { document?: unknown }).document;
    winStub = Object.assign(new StubTarget(), {
      innerWidth: 1280,
      innerHeight: 720,
      location: { search: '' },
    });
    docStub = Object.assign(new StubTarget(), {
      hidden: false,
      createElementCount: 0,
      createElement: (tag: string) => {
        docStub.createElementCount += 1;
        return new StubEl(tag);
      },
      createElementNS: (_ns: string, tag: string) => {
        docStub.createElementCount += 1;
        return new StubEl(tag);
      },
      createTextNode: (text: string) => {
        const node = new StubEl('#text');
        node.textContent = text;
        return node;
      },
    });
    (globalThis as { window?: unknown }).window = winStub;
    (globalThis as { document?: unknown }).document = docStub;
  });

  afterEach(() => {
    if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = prevWin;
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = prevDoc;
  });

  function makeCamera(): THREE.PerspectiveCamera {
    const cam = new THREE.PerspectiveCamera(56, 1280 / 720, 0.2, 260);
    cam.position.set(0, 10, 16);
    cam.lookAt(0, 1, 0);
    cam.updateMatrixWorld(true);
    return cam;
  }

  function getNametagSlots(host: StubEl): StubEl[] {
    const pool = host.querySelector('[data-testid="nametag-pool"]')!;
    return pool.children;
  }

  it('hides overhead HP bars for opponents while keeping names, leaving ally overhead & corner HUD HP bars unchanged', () => {
    const host = new StubEl('div');
    const cam = makeCamera();
    const overlay = createCombatOverlay(host as unknown as HTMLElement, 0);

    const world = createWorld({
      seed: 1,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, name: 'Mình', x: -3, z: 0 },
        { id: 1, teamId: 0, name: 'Đồng Đội', x: -1, z: 0 },
        { id: 2, teamId: 1, name: 'Đối Thủ 1', x: 1, z: 0 },
        { id: 3, teamId: 1, name: 'Đối Thủ 2', x: 3, z: 0 },
      ],
    });
    world.fighters[0].targetId = 2;

    const getPos = (id: number) => {
      const f = world.fighters.find((x) => x.id === id)!;
      return { x: f.x, z: f.z, topY: 1.8 };
    };

    overlay.syncNametags(world, getPos, 0, null);
    overlay.update(cam, 0.016, 1280, 720);

    const slots = getNametagSlots(host);
    // Fighters 0 & 1 (allies): names shown, overhead HP bar stays hidden as before
    for (const idx of [0, 1]) {
      const slot = slots[idx]!;
      expect(slot.style.display).toBe('flex');
      expect(slot.dataset.ally).toBe('true');
      expect(slot.querySelector('[data-testid="nametag-name"]')?.textContent).toBe(world.fighters[idx]!.name);
      expect(slot.querySelector('[data-testid="nametag-hp-bar"]')?.style.display).toBe('none');
    }

    // Fighters 2 & 3 (selected & unselected opponents): names shown, NO overhead HP bar
    for (const idx of [2, 3]) {
      const slot = slots[idx]!;
      expect(slot.style.display).toBe('flex');
      expect(slot.dataset.ally).toBe('false');
      expect(slot.querySelector('[data-testid="nametag-name"]')?.textContent).toBe(world.fighters[idx]!.name);
      expect(slot.querySelector('[data-testid="nametag-hp-bar"]')?.style.display).toBe('none');
    }

    // Corner HUD HP bars remain intact for both player and selected target
    const rects = overlay.getOpponentNametagRects();
    expect(rects).toHaveLength(2);
    for (const r of rects) {
      // Opponent nametag hit rect no longer reserves the extra 9px HP bar height
      expect(r.bottom - r.top).toBeLessThanOrEqual(10);
    }

    const hudHost = new StubEl('div');
    const hud = createMatchHud({ playerVariant: 'azure', opponentVariant: 'crimson' });
    hud.mount(hudHost as unknown as HTMLElement);
    world.fighters[2]!.hp = 600;
    hud.update(world, 0.016, 0);
    expect(hudHost.querySelector('[data-testid="hud-player-frame"]')).not.toBeNull();
    expect(hudHost.querySelector('[data-testid="hud-p1-hp-fill"]')?.style.width).toBe('100.0%');
    expect(hudHost.querySelector('[data-testid="hud-opponent-frame"]')?.style.visibility).toBe('visible');
    expect(hudHost.querySelector('[data-testid="hud-p2-hp-fill"]')?.style.width).toBe('60.0%');

    hud.unmount();
    overlay.dispose();
  });

  it('highlights only the selected opponent nametag with a glowing frame on click/Tab, clears on deselect/death, and allocates zero DOM nodes per frame', () => {
    const host = new StubEl('div');
    const canvas = new StubEl('canvas');
    const cam = makeCamera();
    const overlay = createCombatOverlay(host as unknown as HTMLElement, 0);

    const world = createWorld({
      seed: 2,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, name: 'Mình', x: -4, z: 0 },
        { id: 1, teamId: 0, name: 'Đồng Đội', x: -2, z: 0 },
        { id: 2, teamId: 1, name: 'Địch A', x: 1.5, z: 0 },
        { id: 3, teamId: 1, name: 'Địch B', x: 4.5, z: 0 },
      ],
    });
    const getPos = (id: number) => {
      const f = world.fighters.find((x) => x.id === id)!;
      return { x: f.x, z: f.z, topY: 1.8 };
    };

    const input = createMatchInput({
      domElement: canvas as unknown as HTMLElement,
      camera: cam,
      playerId: 0,
      getWorld: () => world,
      getFighterRenderPos: getPos,
      getOpponentNametagRects: () => overlay.getOpponentNametagRects(),
    });

    const createdBeforeUpdates = docStub.createElementCount;
    const syncAndRender = () => {
      overlay.syncNametags(world, getPos, 0, input.getHoveredTargetId());
      overlay.update(cam, 0.016, 1280, 720);
    };

    const getSelectedSlots = () =>
      getNametagSlots(host).filter((s) => s.dataset.selected === 'true');

    // 1. Initially no target selected -> 0 highlighted nametags
    syncAndRender();
    expect(getSelectedSlots()).toHaveLength(0);
    for (const s of getNametagSlots(host)) {
      const nameEl = s.querySelector('[data-testid="nametag-name"]')!;
      expect(nameEl.className).toBe('');
      expect(nameEl.style.border).toBe('1.5px solid transparent');
      expect(nameEl.style.boxShadow).toBe('none');
    }

    // 2. Left-click Địch A -> targetId=2 -> ONLY Địch A has glowing selection frame (even while hovered)
    const pA = new THREE.Vector3(1.5, 0.9, 0).project(cam);
    const clickX = (pA.x * 0.5 + 0.5) * 1280;
    const clickY = (-pA.y * 0.5 + 0.5) * 720;
    winStub.dispatch('pointermove', { target: canvas, clientX: clickX, clientY: clickY, buttons: 0 });
    canvas.dispatch('pointerdown', { button: 0, buttons: 1, clientX: clickX, clientY: clickY, timeStamp: 10 });
    winStub.dispatch('pointerup', { button: 0, buttons: 0, clientX: clickX, clientY: clickY, timeStamp: 20 });
    step(world, input.pollTickCommands(world.tick));
    expect(world.fighters[0].targetId).toBe(2);

    syncAndRender();
    expect(getSelectedSlots().map((s) => s.dataset.fighterId)).toEqual(['2']);
    const slotsAfterClick = getNametagSlots(host);
    const nameA = slotsAfterClick[2]!.querySelector('[data-testid="nametag-name"]')!;
    const nameB = slotsAfterClick[3]!.querySelector('[data-testid="nametag-name"]')!;
    expect(nameA.dataset.selected).toBe('true');
    expect(nameA.className).toContain('nametagNameSelected');
    expect(nameA.style.border).toBe('1.5px solid #fbbf24');
    expect(nameA.style.boxShadow).not.toBe('none');
    expect(nameB.dataset.selected).toBe('false');
    expect(nameB.className).toBe('');
    expect(nameB.style.border).toBe('1.5px solid transparent');

    // 3. Press Tab -> switches to Địch B -> ONLY Địch B has glowing frame, Địch A clears immediately
    winStub.dispatch('keydown', { key: 'Tab', repeat: false });
    step(world, input.pollTickCommands(world.tick));
    expect(world.fighters[0].targetId).toBe(3);

    syncAndRender();
    expect(getSelectedSlots().map((s) => s.dataset.fighterId)).toEqual(['3']);
    expect(nameA.dataset.selected).toBe('false');
    expect(nameA.className).toBe('');
    expect(nameA.style.border).toBe('1.5px solid transparent');
    expect(nameA.style.boxShadow).toBe('none');
    expect(nameB.dataset.selected).toBe('true');
    expect(nameB.className).toContain('nametagNameSelected');
    expect(nameB.style.border).toBe('1.5px solid #fbbf24');
    expect(nameB.style.boxShadow).not.toBe('none');

    // 4. Deselect target -> 0 highlighted nametags
    world.fighters[0].targetId = null;
    syncAndRender();
    expect(getSelectedSlots()).toHaveLength(0);
    expect(nameB.className).toBe('');
    expect(nameB.style.border).toBe('1.5px solid transparent');

    // 5. Re-select Địch B and kill Địch B -> nametag hidden and selection cleared
    world.fighters[0].targetId = 3;
    syncAndRender();
    expect(getSelectedSlots().map((s) => s.dataset.fighterId)).toEqual(['3']);

    world.fighters[3]!.hp = 0;
    world.fighters[3]!.state = 'dead';
    world.fighters[0].targetId = null;
    syncAndRender();
    expect(slotsAfterClick[3]!.style.display).toBe('none');
    expect(getSelectedSlots()).toHaveLength(0);
    expect(nameB.dataset.selected).toBe('false');
    expect(nameB.className).toBe('');
    expect(nameB.style.boxShadow).toBe('none');

    // 6. Local player dies while targeting Địch A -> selection clears
    world.fighters[0].targetId = 2;
    syncAndRender();
    expect(getSelectedSlots().map((s) => s.dataset.fighterId)).toEqual(['2']);
    world.fighters[0].hp = 0;
    world.fighters[0].state = 'dead';
    syncAndRender();
    expect(getSelectedSlots()).toHaveLength(0);
    expect(nameA.className).toBe('');

    // Zero new DOM elements created after overlay mount
    expect(docStub.createElementCount).toBe(createdBeforeUpdates);

    input.dispose();
    overlay.dispose();
  });

  it('keeps killing-blow damage popup active, rising, and smoothly fading out until duration ends after target death', () => {
    const host = new StubEl('div');
    const cam = makeCamera();
    const overlay = createCombatOverlay(host as unknown as HTMLElement, 0);

    const world = createWorld({
      seed: 9,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, name: 'Mình', x: 0, z: 0 },
        { id: 1, teamId: 1, name: 'Địch', x: 1.5, z: 0, hp: 30 },
      ],
    });
    const getPos = (id: number) => {
      const f = world.fighters.find((x) => x.id === id)!;
      return { x: f.x, z: f.z, topY: 1.8 };
    };

    // Execute real sim ticks until fighter 1 takes a lethal normal hit (hit + death + roundEnd)
    let events: SimEvent[] = [];
    for (let t = 0; t < 60; t += 1) {
      const cmds = t === 0 ? ([{ actor: 0, type: 'target', targetId: 1, autoAttack: true }] as const) : [];
      const evs = step(world, cmds);
      if (evs.some((e) => e.type === 'death' && e.actor === 1)) {
        events = evs;
        break;
      }
    }
    const lethalHit = events.find((e) => e.type === 'hit' && e.targetId === 1 && !e.evaded);
    expect(lethalHit).toBeDefined();
    expect(world.fighters[1].state).toBe('dead');

    overlay.onTickEvents(events, world, getPos);
    overlay.syncNametags(world, getPos, 0);
    overlay.update(cam, 0.016, 1280, 720);

    // Dead fighter's nametag is hidden, but killing-blow damage popup remains active & visible
    const slots = getNametagSlots(host);
    expect(slots[1]!.style.display).toBe('none');
    expect(overlay.getActiveCount()).toBe(1);

    const popupPool = host.querySelector('[data-testid="combat-popup-pool"]')!;
    const activePopups = () => popupPool.children.filter((el) => el.style.display === 'block');
    expect(activePopups()).toHaveLength(1);

    const popupEl = activePopups()[0]!;
    const initialScreenY = Number(popupEl.dataset.screenY);
    expect(Number(popupEl.style.opacity)).toBe(1);

    // Advance across the fade phase (fadeStart = 0.25 of 0.9s = 0.225s) -> still active, rising, opacity decreasing
    const opacities: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      overlay.syncNametags(world, getPos, 0);
      overlay.update(cam, 0.1, 1280, 720);
      expect(overlay.getActiveCount()).toBe(1);
      expect(popupEl.style.display).toBe('block');
      opacities.push(Number(popupEl.style.opacity));
      ys.push(Number(popupEl.dataset.screenY));
    }
    // After 0.016 + 0.6 = 0.616s (past 0.225s fadeStart, before 0.9s end), opacity has strictly dropped and popup rose
    expect(ys[ys.length - 1]!).toBeLessThan(initialScreenY);
    expect(opacities[0]!).toBe(1);
    expect(opacities[opacities.length - 1]!).toBeGreaterThan(0);
    expect(opacities[opacities.length - 1]!).toBeLessThan(opacities[2]!);

    // Advance past 0.9s duration -> popup cleanly expires
    overlay.update(cam, 0.4, 1280, 720);
    expect(overlay.getActiveCount()).toBe(0);
    expect(popupEl.style.display).toBe('none');

    // Also verify killing release hit (multiplier > 1) stays active & fades smoothly after death
    const relEvent: SimEvent[] = [
      {
        type: 'hit',
        tick: 100,
        actor: 0,
        targetId: 1,
        skillId: 'phongLoi',
        dmg: 200,
        evaded: false,
        hitIndex: 5,
        multiplier: 5,
      },
      { type: 'death', tick: 100, actor: 1, killerId: 0 },
      { type: 'roundEnd', tick: 100, round: 1, winner: 0, winnerTeam: 0 },
    ];
    overlay.onTickEvents(relEvent, world, getPos);
    overlay.syncNametags(world, getPos, 0);
    overlay.update(cam, 0.016, 1280, 720);
    expect(overlay.getActiveCount()).toBe(1);
    const relEl = activePopups()[0]!;
    expect(relEl.dataset.kind).toBe('release');
    expect(Number(relEl.style.opacity)).toBe(1);
    overlay.update(cam, 0.6, 1280, 720);
    expect(overlay.getActiveCount()).toBe(1);
    expect(relEl.style.display).toBe('block');
    const midOpacity = Number(relEl.style.opacity);
    expect(midOpacity).toBeGreaterThan(0);
    expect(midOpacity).toBeLessThan(1);
    overlay.update(cam, 0.6, 1280, 720);
    expect(overlay.getActiveCount()).toBe(0);
    expect(relEl.style.display).toBe('none');

    overlay.dispose();
  });
});
