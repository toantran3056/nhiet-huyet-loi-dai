import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { t, tMode } from '../../i18n';
import { createSkillIcon } from '../svgIcons';
import { createCharacterInfoPanel } from '../characterInfoPanel';
import { createHotbarStore } from '../../game/hotbar';
import { buildTamLoStatusEffects } from '../tamLoStatusEffects';
import { createTamLoWorld } from '../../sim';
import { createTouchControls } from '../TouchControls';
import { createMatchHud } from '../MatchHud';

class StubTarget {
  listeners = new Map<string, Set<(ev: unknown) => void>>();
  addEventListener(type: string, fn: (ev: unknown) => void): void {
    let set = this.listeners.get(type);
    if (!set) { set = new Set(); this.listeners.set(type, set); }
    set.add(fn);
  }
  removeEventListener(type: string, fn: (ev: unknown) => void): void {
    this.listeners.get(type)?.delete(fn);
  }
}

class StubClassList {
  private set = new Set<string>();
  add(...names: string[]): void { names.forEach((n) => this.set.add(n)); }
  remove(...names: string[]): void { names.forEach((n) => this.set.delete(n)); }
  toggle(name: string, force?: boolean): boolean {
    const on = force === undefined ? !this.set.has(name) : force;
    if (on) this.set.add(name); else this.set.delete(name);
    return on;
  }
  contains(name: string): boolean { return this.set.has(name); }
}

class StubEl extends StubTarget {
  tagName: string;
  children: StubEl[] = [];
  parentNode: StubEl | null = null;
  style: Record<string, unknown> = {
    setProperty(k: string, v: string) { this[k] = v; },
    removeProperty(k: string) { delete this[k]; },
  };
  dataset: Record<string, string> = {};
  className = '';
  classList = new StubClassList();
  id = '';
  title = '';
  type = '';
  innerHTML = '';
  private _text = '';
  constructor(tag: string) { super(); this.tagName = tag.toUpperCase(); }
  set textContent(v: string | null) { this._text = v ?? ''; this.children = []; }
  get textContent(): string { return this._text + this.children.map((c) => c.textContent).join(''); }
  setAttribute(): void {}
  getAttribute(): string | null { return null; }
  append(...nodes: (StubEl | string)[]): void {
    for (const n of nodes) {
      if (typeof n === 'string') this._text += n;
      else { n.parentNode = this; this.children.push(n); }
    }
  }
  appendChild(n: StubEl): StubEl { n.parentNode = this; this.children.push(n); return n; }
  replaceChildren(...nodes: (StubEl | string)[]): void {
    this._text = '';
    this.children = [];
    this.append(...nodes);
  }
  remove(): void {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
  }
  querySelector(sel: string): StubEl | null {
    const m = /^\[data-testid="([^"]+)"\]$/.exec(sel);
    const want = m?.[1];
    const walk = (node: StubEl): StubEl | null => {
      if (want && node.dataset.testid === want) return node;
      for (const c of node.children) {
        const hit = walk(c);
        if (hit) return hit;
      }
      return null;
    };
    return walk(this);
  }
  getContext() { return null; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 56, height: 56, right: 56, bottom: 56 }; }
}

const origDoc = globalThis.document;
const origWin = globalThis.window;
const origGcs = (globalThis as unknown as Record<string, unknown>).getComputedStyle;
let body: StubEl;

beforeEach(() => {
  body = new StubEl('body');
  const head = new StubEl('head');
  const docEl = new StubEl('html');
  (globalThis as unknown as Record<string, unknown>).getComputedStyle = () => ({ paddingLeft: '0px' });
  (globalThis as unknown as Record<string, unknown>).window = {
    location: { search: '?touch=1' },
    matchMedia: () => ({ matches: true }),
    innerWidth: 1204,
    innerHeight: 753,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return true; },
  };
  (globalThis as unknown as Record<string, unknown>).document = {
    body,
    head,
    documentElement: docEl,
    fullscreenEnabled: false,
    createElement: (tag: string) => new StubEl(tag),
    createElementNS: (_ns: string, tag: string) => new StubEl(tag),
    getElementById: () => null,
    querySelector: (s: string) => body.querySelector(s),
  };
});

afterEach(() => {
  (globalThis as unknown as Record<string, unknown>).document = origDoc;
  (globalThis as unknown as Record<string, unknown>).window = origWin;
  (globalThis as unknown as Record<string, unknown>).getComputedStyle = origGcs;
});

function mkTamLo() {
  return createTamLoWorld({
    seed: 93,
    teamSize: 1,
    players: [
      { id: 0, teamId: 0, characterId: 'bachPhong', name: 'BP' },
      { id: 1, teamId: 1, characterId: 'kiemKhach', name: 'KK' },
    ],
    config: { countdownTicks: 0, warmupTicks: 0, balance: 'v2' },
  });
}

describe('93c Bách Phong F3 U Minh Cốt Trận (UI)', () => {
  it('has Vietnamese name, description, skull SVG icon, character info lines, and hotbar migration', () => {
    expect(t('skill.cotTran')).toBe('U Minh Cốt Trận');
    expect(t('bachPhong.needHp300')).toBe('Cần ít nhất 300 máu');
    expect(tMode('skilldesc.cotTran', 'v1', 'tamLo')).toContain('Tam Lộ, từ cấp 5');
    expect(createSkillIcon('cotTran')).not.toBeNull();

    for (const bal of ['v1', 'v2'] as const) {
      const panel = createCharacterInfoPanel();
      panel.paint('bachPhong', bal);
      expect(panel.element.textContent).toContain('Tam Lộ, từ cấp 5');
      expect(panel.element.textContent).toContain('U Minh Cốt Trận');
      panel.dispose();
    }

    // Hotbar migration: saved Tam Lộ layout without cotTran gets it on F3; classic modes strip it
    const mem = new Map<string, string>();
    mem.set('hkghpvp.hotbar.v1', JSON.stringify({
      'tamLo:bachPhong': { f1: 'bachPhongF1', f2: 'bachPhongF2', f3: null, f5: 'kinhCong', d1: 'hpPotion' },
      bachPhong: { f1: 'bachPhongF1', f2: 'bachPhongF2', f3: 'cotTran', f5: 'kinhCong', d1: 'hpPotion' },
    }));
    const store = createHotbarStore({
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => { mem.set(k, v); },
    });
    expect(store.get('bachPhong', 'tamLo').f3).toBe('cotTran');
    expect(store.get('bachPhong', null).f3).toBeNull();
  });

  it('shows HUD status badge, locks F3 "Cấp 5" at level 4, and lights active border on both HUD and TouchControls', () => {
    const w = mkTamLo();
    const bp = w.fighters[0]!;
    bp.level = 4;
    bp.cotTranOn = false;

    const hudContainer = new StubEl('div');
    const hud = createMatchHud({
      playerVariant: 'azure',
      opponentVariant: 'crimson',
      localPlayerId: 0,
      mode: 'tamLo',
    });
    hud.mount(hudContainer as unknown as HTMLElement);
    hud.update(w, 0.016, 1, null, null);
    const f3Slot = hudContainer.querySelector('[data-testid="skill-slot-f3"]')!;
    expect(f3Slot.dataset.locked).toBe('true');
    expect(f3Slot.textContent).toContain('Cấp 5');

    bp.level = 5;
    bp.cotTranOn = true;
    hud.update(w, 0.016, 1, null, null);
    expect(f3Slot.dataset.locked).toBe('false');
    expect(f3Slot.dataset.active).toBe('true');

    const status = buildTamLoStatusEffects(bp, { balance: w.config.balance, fighters: w.fighters });
    expect(status.some((s) => s.key === 'cotTran')).toBe(true);

    const tc = createTouchControls({
      localPlayerId: 0,
      tamLo: true,
      canPause: false,
      hasScoreboard: true,
      canvas: new StubEl('canvas') as unknown as HTMLElement,
      onAction() {},
      onStick() {},
      onTap() {},
      onCameraDrag() {},
      onCameraZoom() {},
      onWardAim() {},
      onWardRelease() {},
    });
    bp.level = 4; bp.cotTranOn = false;
    tc.update(w);
    const tcF3 = body.querySelector('[data-testid="touch-skill-3"]')!;
    expect(tcF3.dataset.locked).toBe('true');
    expect(tcF3.textContent).toContain('Cấp 5');

    bp.level = 5; bp.cotTranOn = true;
    tc.update(w);
    expect(tcF3.dataset.locked).toBe('false');
    expect(tcF3.dataset.active).toBe('true');
    expect(tcF3.classList.contains('active')).toBe(true);

    tc.dispose();
    hud.unmount();
  });
});
