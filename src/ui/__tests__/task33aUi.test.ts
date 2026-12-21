import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPauseMenu } from '../PauseMenu';
import { createTamLoShop } from '../TamLoShop';
import { buildTamLoFeedRowEl } from '../tamLoKillFeedDom';
import { createTamLoWorld } from '../../sim';
import type { Command } from '../../sim/types';
import type { UiAudioController } from '../uiAudio';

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
      stopImmediatePropagation() {
        full.propagationStopped = true;
      },
      ...ev,
    };
    const bubbleUp = (node: StubTarget | null) => {
      if (!node) return;
      full.currentTarget = node;
      for (const fn of [...(node.listeners.get(type) ?? [])]) {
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
  src = '';
  alt = '';
  draggable = false;

  constructor(tagName: string) {
    super();
    this.tagName = tagName.toUpperCase();
  }

  get parentElement(): StubEl | null {
    return this.parentNode;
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

  focus(): void {}

  queryAll(pred: (el: StubEl) => boolean): StubEl[] {
    const out: StubEl[] = [];
    if (pred(this)) out.push(this);
    for (const c of this.children) out.push(...c.queryAll(pred));
    return out;
  }

  findByTestId(id: string): StubEl | null {
    return this.queryAll((el) => el.getAttribute('data-testid') === id || el.dataset.testid === id)[0] ?? null;
  }
}

const dummyAudio: UiAudioController = {
  unlockAndSync: () => {},
  syncVolumes: () => {},
  playClick: () => {},
  playHover: () => {},
  playCountdownStep: () => {},
  dispose: () => {},
};

let bodyEl: StubEl;
let winStub: StubTarget;
const prevDoc = (globalThis as { document?: unknown }).document;
const prevWin = (globalThis as { window?: unknown }).window;

beforeEach(() => {
  bodyEl = new StubEl('body');
  const headEl = new StubEl('head');
  winStub = new StubTarget();
  (globalThis as { document?: unknown }).document = {
    body: bodyEl,
    head: headEl,
    createElement: (tag: string) => new StubEl(tag),
    createElementNS: (_ns: string, tag: string) => new StubEl(tag),
  };
  (globalThis as { window?: unknown }).window = winStub;
});

afterEach(() => {
  (globalThis as { document?: unknown }).document = prevDoc;
  (globalThis as { window?: unknown }).window = prevWin;
});

describe('Task 33a: PauseMenu confirmation modal', () => {
  it('asks OK/Cancel before restart and exit; Cancel and Escape keep the pause menu open', () => {
    const onResume = vi.fn();
    const onOpenSettings = vi.fn();
    const onRestart = vi.fn();
    const onExitToSelect = vi.fn();
    const menu = createPauseMenu({ uiAudio: dummyAudio, onResume, onOpenSettings, onRestart, onExitToSelect });
    menu.mount(bodyEl as unknown as HTMLElement);

    const restartBtn = bodyEl.findByTestId('btn-pause-restart')!;
    expect(restartBtn).not.toBeNull();

    // Click Restart -> opens modal, does NOT call onRestart
    restartBtn.dispatch('click');
    expect(onRestart).not.toHaveBeenCalled();
    expect(bodyEl.findByTestId('confirm-restart-modal')).not.toBeNull();

    // Click Cancel -> closes modal, pause menu stays
    bodyEl.findByTestId('btn-confirm-cancel')!.dispatch('click');
    expect(bodyEl.findByTestId('confirm-restart-modal')).toBeNull();
    expect(bodyEl.findByTestId('pause-menu')).not.toBeNull();
    expect(onRestart).not.toHaveBeenCalled();

    // Click Restart -> Escape cancels modal only
    restartBtn.dispatch('click');
    expect(bodyEl.findByTestId('confirm-restart-modal')).not.toBeNull();
    winStub.dispatch('keydown', { key: 'Escape', repeat: false });
    expect(bodyEl.findByTestId('confirm-restart-modal')).toBeNull();
    expect(bodyEl.findByTestId('pause-menu')).not.toBeNull();
    expect(onRestart).not.toHaveBeenCalled();

    // Click Restart -> OK calls onRestart once
    restartBtn.dispatch('click');
    bodyEl.findByTestId('btn-confirm-ok')!.dispatch('click');
    expect(onRestart).toHaveBeenCalledTimes(1);
    expect(bodyEl.findByTestId('confirm-restart-modal')).toBeNull();

    // Exit to Select -> Escape cancels, then OK confirms
    const exitBtn = bodyEl.findByTestId('btn-pause-select')!;
    exitBtn.dispatch('click');
    expect(onExitToSelect).not.toHaveBeenCalled();
    expect(bodyEl.findByTestId('confirm-exit-modal')).not.toBeNull();
    expect(menu.dismissConfirm()).toBe(true);
    expect(bodyEl.findByTestId('confirm-exit-modal')).toBeNull();
    expect(onExitToSelect).not.toHaveBeenCalled();

    exitBtn.dispatch('click');
    bodyEl.findByTestId('btn-confirm-ok')!.dispatch('click');
    expect(onExitToSelect).toHaveBeenCalledTimes(1);

    menu.unmount();
  });
});

describe('Task 33a: TamLoShop double-click recipe component', () => {
  it('buys a missing component on dblclick, and refuses to buy a second copy when >= 1 is already owned', () => {
    const cmds: Command[] = [];
    const world = createTamLoWorld({ seed: 12 });
    world.phase = 'fighting';
    const me = world.fighters[0]!;
    me.x = -74;
    me.z = -74; // inside blue fountain
    me.inv.gold = 2000;

    const shop = createTamLoShop({ localPlayerId: me.id, onCommand: (c) => cmds.push(c) });
    bodyEl.appendChild(shop.panelElement as unknown as StubEl);
    shop.update(world);
    shop.setOpen(true);

    const panel = shop.panelElement as unknown as StubEl;
    // Switch to attack category and select doatMenhDao (recipe: doanDaoSat + doanDaoSat)
    panel.findByTestId('hud-tamlo-shop-cat-attack')!.dispatch('click');
    panel.findByTestId('hud-tamlo-shop-item-doatMenhDao')!.dispatch('click');

    const comp0 = panel.findByTestId('hud-tamlo-shop-recipe-doanDaoSat-0')!;
    expect(comp0).not.toBeNull();

    // Player owns 0 doanDaoSat -> dblclick emits buy for doanDaoSat
    comp0.dispatch('dblclick');
    expect(cmds).toEqual([{ actor: 0, type: 'buy', itemId: 'doanDaoSat' }]);

    // Simulate owning 1 doanDaoSat in bag -> dblclick on either recipe slot does NOT buy another
    me.inv.slots.push('doanDaoSat');
    shop.update(world);

    const comp0After = panel.findByTestId('hud-tamlo-shop-recipe-doanDaoSat-0')!;
    const comp1After = panel.findByTestId('hud-tamlo-shop-recipe-doanDaoSat-1')!;
    comp0After.dispatch('dblclick');
    comp1After.dispatch('dblclick');

    expect(cmds).toHaveLength(1);
    expect(panel.dataset.lastBuyResult).toBe('component_owned');
    shop.dispose();
  });
});

describe('Task 33a: Kill feed monster portrait icon', () => {
  it('renders an img with the monster webp portrait on boss kill feed rows', () => {
    const rowEl = buildTamLoFeedRowEl(
      { kind: 'monster', teamId: 0, killerId: 0, killerName: 'Thương Khách', monsterKind: 'viking' },
      { styles: {}, portraits: new Map([[0, 'data:image/png;base64,abc']]), objectPortraits: new Map() },
    ) as unknown as StubEl;
    const imgs = rowEl.queryAll((el) => el.tagName === 'IMG');
    expect(imgs.length).toBe(2);
    expect(imgs[1]!.src).toContain('/tamlo/portraits/quai-viking.webp');
  });
});
