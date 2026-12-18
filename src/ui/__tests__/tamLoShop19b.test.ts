import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTamLoShop } from '../TamLoShop';
import { createTamLoWorld } from '../../sim';
import type { Command } from '../../sim/types';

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
      currentTarget: this,
      defaultPrevented: false,
      propagationStopped: false,
      preventDefault() {
        full.defaultPrevented = true;
      },
      stopPropagation() {
        full.propagationStopped = true;
      },
      ...ev,
    };
    const bubbleUp = (node: StubTarget | null) => {
      if (!node) return;
      full.currentTarget = node;
      for (const fn of node.listeners.get(type) ?? []) {
        fn(full);
      }
      if (!full.propagationStopped && node instanceof StubEl) {
        bubbleUp(node.parentNode);
      }
    };
    bubbleUp(this);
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
  title = '';
  type = '';
  innerHTML = '';

  constructor(tagName: string) {
    super();
    this.tagName = tagName.toUpperCase();
  }

  setAttribute(k: string, v: string): void {
    this.attributes.set(k, v);
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      this.dataset[camel] = v;
    }
  }

  getAttribute(k: string): string | null {
    return this.attributes.get(k) ?? null;
  }

  appendChild(child: StubEl): StubEl {
    if (child.parentNode) child.parentNode.removeChild(child);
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

  querySelector(selector: string): StubEl | null {
    const m = selector.match(/^\[data-testid="([^"]+)"\]$/);
    if (!m) return null;
    const visit = (node: StubEl): StubEl | null => {
      if (node.dataset.testid === m[1]) return node;
      for (const ch of node.children) {
        const hit = visit(ch);
        if (hit) return hit;
      }
      return null;
    };
    return visit(this);
  }
}

describe('19b TamLoShop click stability, pointerup purchase & leak blocking', () => {
  let prevWin: unknown;
  let prevDoc: unknown;
  let winStub: StubTarget;
  let bodyStub: StubEl;

  beforeEach(() => {
    prevWin = (globalThis as { window?: unknown }).window;
    prevDoc = (globalThis as { document?: unknown }).document;
    winStub = new StubTarget();
    bodyStub = new StubEl('body');
    (globalThis as { window?: unknown }).window = winStub;
    (globalThis as { document?: unknown }).document = {
      body: bodyStub,
      head: new StubEl('head'),
      createElement: (tag: string) => new StubEl(tag),
    };
  });

  afterEach(() => {
    if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = prevWin;
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = prevDoc;
  });

  it('preserves DOM element identity across gold updates & selections, buys on matching pointerdown+pointerup, and blocks leaks', () => {
    const world = createTamLoWorld({ seed: 12 });
    world.phase = 'fighting';
    const me = world.fighters[0]!;
    me.x = -74;
    me.z = -74;
    me.inv.gold = 900;

    const cmds: Command[] = [];
    let parentPointerEvents = 0;
    const hudHost = new StubEl('div');
    hudHost.addEventListener('pointerdown', () => { parentPointerEvents += 1; });
    hudHost.addEventListener('pointerup', () => { parentPointerEvents += 1; });
    hudHost.addEventListener('click', () => { parentPointerEvents += 1; });
    hudHost.addEventListener('wheel', () => { parentPointerEvents += 1; });

    const shop = createTamLoShop({
      localPlayerId: me.id,
      onCommand: (cmd) => cmds.push(cmd),
    });
    hudHost.append(shop.barElement as unknown as StubEl, shop.panelElement as unknown as StubEl);
    shop.update(world);
    shop.setOpen(true);

    const panel = shop.panelElement as unknown as StubEl;
    const catAttack = panel.querySelector('[data-testid="hud-tamlo-shop-cat-attack"]')!;
    catAttack.dispatch('pointerdown', { button: 0, pointerId: 1 });
    catAttack.dispatch('pointerup', { button: 0, pointerId: 1 });

    const tileSword = panel.querySelector('[data-testid="hud-tamlo-shop-item-doanDaoSat"]')!;
    const tileHammer = panel.querySelector('[data-testid="hud-tamlo-shop-item-doatMenhDao"]')!;
    const buyBtn = panel.querySelector('[data-testid="hud-tamlo-shop-buy"]')!;
    const feedback = panel.querySelector('[data-testid="hud-tamlo-shop-feedback"]')!;

    // 1. Gold updates mid-press (pointerdown -> multiple gold ticks -> pointerup) MUST NOT replace DOM elements
    tileSword.dispatch('pointerdown', { button: 0, pointerId: 1 });
    for (let g = 0; g < 10; g += 1) {
      me.inv.gold += 3;
      shop.update(world);
    }
    tileSword.dispatch('pointerup', { button: 0, pointerId: 1 });
    expect(panel.querySelector('[data-testid="hud-tamlo-shop-item-doanDaoSat"]')).toBe(tileSword);
    expect(panel.dataset.selectedItem).toBe('doanDaoSat');

    // 2. Buy button pointerdown -> gold tick -> pointerup buys the selected item on the exact same node
    buyBtn.dispatch('pointerdown', { button: 0, pointerId: 1 });
    me.inv.gold += 6;
    shop.update(world);
    buyBtn.dispatch('pointerup', { button: 0, pointerId: 1 });
    expect(panel.querySelector('[data-testid="hud-tamlo-shop-buy"]')).toBe(buyBtn);
    expect(cmds).toEqual([{ actor: me.id, type: 'buy', itemId: 'doanDaoSat' }]);
    expect(panel.dataset.lastBuyResult).toBe('bought');

    // 3. Mismatched pointerdown -> pointerup (started on sword tile, released on buyBtn or vice versa) MUST NOT trigger buy
    cmds.length = 0;
    tileSword.dispatch('pointerdown', { button: 0, pointerId: 1 });
    buyBtn.dispatch('pointerup', { button: 0, pointerId: 1 });
    expect(cmds).toHaveLength(0);

    // 4. Selecting an unaffordable item & pressing Mua registers feedback (insufficient gold), never silent drop
    tileHammer.dispatch('pointerdown', { button: 0, pointerId: 1 });
    tileHammer.dispatch('pointerup', { button: 0, pointerId: 1 });
    buyBtn.dispatch('pointerdown', { button: 0, pointerId: 1 });
    me.inv.gold += 3;
    shop.update(world);
    buyBtn.dispatch('pointerup', { button: 0, pointerId: 1 });
    expect(cmds).toHaveLength(0);
    expect(panel.dataset.lastBuyResult).toBe('insufficient_gold');
    expect(feedback.textContent).toContain('Không đủ ngân lượng');

    // 5. All pointer/wheel events on panel & bar were stopped from leaking to parent/game
    panel.dispatch('wheel', { deltaY: -120 });
    expect(parentPointerEvents).toBe(0);

    shop.dispose();
  });
  it('26b: H drinks the Bình Kim Sang; the ward slot shows key J', () => {
    const world = createTamLoWorld({ seed: 12 });
    world.phase = 'fighting';
    const me = world.fighters[0]!;
    const cmds: Command[] = [];
    const shop = createTamLoShop({ localPlayerId: me.id, onCommand: (cmd) => cmds.push(cmd) });
    shop.update(world);
    winStub.dispatch('keydown', { key: 'h', code: 'KeyH', repeat: false });
    expect(cmds).toEqual([{ actor: me.id, type: 'useItem', kind: 'potion' }]);
    const ward = (shop.barElement as unknown as StubEl).querySelector('[data-testid="hud-tamlo-ward"]')!;
    const keyText = (n: StubEl): string[] => [n.textContent, ...n.children.flatMap(keyText)];
    expect(keyText(ward)).toContain('J');
    shop.dispose();
  });
});
