import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { t, tBalance, tMode } from '../../i18n';
import { createWorld, recomputeTamLoVision } from '../../sim';
import { createMatchHud } from '../MatchHud';
import { createTouchControls } from '../TouchControls';
import { createCharacterInfoPanel } from '../characterInfoPanel';
import { createSkillIcon } from '../svgIcons';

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

class StubClassList {
  private readonly set = new Set<string>();
  add(...names: string[]): void {
    for (const n of names) if (n) this.set.add(n);
  }
  remove(...names: string[]): void {
    for (const n of names) this.set.delete(n);
  }
  toggle(name: string, force?: boolean): boolean {
    if (force === true) {
      this.set.add(name);
      return true;
    }
    if (force === false) {
      this.set.delete(name);
      return false;
    }
    if (this.set.has(name)) {
      this.set.delete(name);
      return false;
    }
    this.set.add(name);
    return true;
  }
  contains(name: string): boolean {
    return this.set.has(name);
  }
}

class StubEl extends StubTarget {
  tagName: string;
  id = '';
  children: StubEl[] = [];
  parentNode: StubEl | null = null;
  private rawStyle: Record<string, string> = {};
  style: Record<string, string>;
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  classList = new StubClassList();
  className = '';
  textContent = '';
  innerHTML = '';
  type = '';
  title = '';
  src = '';
  alt = '';
  draggable = false;
  width = 270;
  height = 270;
  offsetWidth = 100;
  offsetHeight = 100;
  scrollHeight = 100;
  rect = { left: 0, top: 0, right: 60, bottom: 60, width: 60, height: 60 };
  constructor(tagName: string) {
    super();
    this.tagName = tagName.toUpperCase();
    this.style = new Proxy(this.rawStyle, {
      set(target, prop, value) {
        target[String(prop)] = String(value);
        return true;
      },
      get(target, prop) {
        if (prop === 'setProperty') {
          return (k: string, v: string) => {
            target[k] = String(v);
          };
        }
        if (prop === 'removeProperty') {
          return (k: string) => {
            delete target[k];
          };
        }
        return target[String(prop)] ?? '';
      },
    });
  }
  getContext(): unknown {
    return null;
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
    return this.rect;
  }
  contains(node: StubEl | null): boolean {
    if (!node) return false;
    if (node === this) return true;
    return this.children.some((c) => c.contains(node));
  }
  closest(): StubEl | null {
    return null;
  }
  querySelector(selector: string): StubEl | null {
    const m = selector.match(/^\[data-testid=(?:"([^"]+)"|([^\]\s]+))\]$/);
    if (!m) return null;
    const want = m[1] ?? m[2];
    const visit = (n: StubEl): StubEl | null => {
      if (n.dataset.testid === want) return n;
      for (const c of n.children) {
        const hit = visit(c);
        if (hit) return hit;
      }
      return null;
    };
    return visit(this);
  }
}

const textOf = (el: StubEl): string => el.textContent + el.children.map(textOf).join(' ');

describe('92c UI: level-5 lock overlay, Thiên Kiếm Giáng text/icon, updated Cung Thủ F2 text, TouchControls', () => {
  const prevDoc = (globalThis as Record<string, unknown>).document;
  const prevWin = (globalThis as Record<string, unknown>).window;
  const prevGetComputedStyle = (globalThis as Record<string, unknown>).getComputedStyle;
  let head: StubEl;
  let body: StubEl;
  let html: StubEl;
  let win: StubTarget & { [key: string]: unknown };

  beforeEach(() => {
    head = new StubEl('head');
    body = new StubEl('body');
    html = new StubEl('html');
    win = Object.assign(new StubTarget(), {
      location: { search: '?touch=1' },
      matchMedia: () => ({ matches: true }),
      innerWidth: 1204,
      innerHeight: 753,
      setTimeout: (fn: () => void) => {
        fn();
        return 1;
      },
      clearTimeout: () => {},
      localStorage: { getItem: () => null, setItem: () => {} },
    }) as unknown as StubTarget & { [key: string]: unknown };
    (globalThis as Record<string, unknown>).getComputedStyle = () => ({ paddingLeft: '0px' });
    (globalThis as Record<string, unknown>).document = {
      documentElement: html,
      head,
      body,
      fullscreenEnabled: false,
      createElement: (tag: string) => new StubEl(tag),
      createElementNS: (_ns: string, tag: string) => new StubEl(tag),
      getElementById: (id: string) => head.children.find((c) => c.id === id) ?? body.children.find((c) => c.id === id) ?? null,
      querySelector: (sel: string) => body.querySelector(sel),
    };
    (globalThis as Record<string, unknown>).window = win;
  });

  afterEach(() => {
    if (prevDoc === undefined) delete (globalThis as Record<string, unknown>).document;
    else (globalThis as Record<string, unknown>).document = prevDoc;
    if (prevWin === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = prevWin;
    if (prevGetComputedStyle === undefined) delete (globalThis as Record<string, unknown>).getComputedStyle;
    else (globalThis as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
  });

  it('has updated Vietnamese copy, icon, and character info entries with no stale 6x/1800 text', () => {
    expect(t('skill.thienKiem')).toBe('Thiên Kiếm Giáng');
    expect(t('skill.lockBadge', { level: 5 })).toBe('Cấp 5');
    expect(t('skill.lockedLevel', { level: 5 })).toBe('Mở khóa ở cấp 5');
    expect(t('tamLo.thienKiem.aimHint')).toBe('Chọn tướng địch · F2: hủy');
    expect(createSkillIcon('thienKiem')).not.toBeNull();

    for (const key of ['skilldesc.xuyenVanTien', 'skilldesc.tamLo.xuyenVanTien'] as const) {
      const s = t(key);
      expect(s).toContain('1000 ở cấp 5, tăng đều tới 2000 ở cấp 18');
      expect(s).not.toContain('6×');
      expect(s).not.toContain('1800');
    }
    expect(tMode('skilldesc.thienKiem', 'v1', 'tamLo')).toContain('800 ở cấp 5, tăng đều tới 1500 ở cấp 18');

    for (const bal of ['v1', 'v2'] as const) {
      const kkF2 = tBalance(bal === 'v2' ? 'charinfo.v2.kiemKhach.f2' : 'charinfo.kiemKhach.f2', bal);
      expect(kkF2).toContain('Tam Lộ, từ cấp 5');
      expect(kkF2).toContain('Thiên Kiếm Giáng');
      const ctF2 = tBalance(bal === 'v2' ? 'charinfo.v2.cungThu.f2' : 'charinfo.cungThu.f2', bal);
      expect(ctF2).toContain('1000 ở cấp 5, tăng đều tới 2000 ở cấp 18');
      expect(ctF2).not.toContain('6×');
      expect(ctF2).not.toContain('1800');
    }

    const panel = createCharacterInfoPanel();
    panel.paint('kiemKhach', 'v2');
    const txt = textOf(panel.element as unknown as StubEl);
    expect(txt).toContain('Thiên Kiếm Giáng');
    expect(txt).toContain('Tam Lộ, từ cấp 5');
    panel.dispose();
  });

  it('HUD dims F2 with lock badge "Cấp 5" at level 4, shows notice without calling onAimSkill, and unlocks at level 5', () => {
    for (const ch of ['kiemKhach', 'cungThu'] as const) {
      const w = createWorld({
        seed: 9260,
        config: { mode: 'tamLo', countdownTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, characterId: ch, x: 0, z: 0 },
          { id: 1, teamId: 1, characterId: 'thietThuong', x: 5, z: 0 },
        ],
      });
      w.fighters[0]!.level = 4;
      recomputeTamLoVision(w);

      const aimCalls: string[] = [];
      const host = new StubEl('div');
      const hud = createMatchHud({
        playerVariant: 'azure',
        opponentVariant: 'crimson',
        localPlayerId: 0,
        mode: 'tamLo',
        onAimSkill: (skillId) => aimCalls.push(skillId),
      });
      hud.mount(host as unknown as HTMLElement);
      hud.update(w, 0.016, 1, null, null);

      const slot = host.querySelector('[data-testid="skill-slot-f2"]')!;
      const lock = host.querySelector('[data-testid="skill-f2-lock"]')!;
      expect(slot.dataset.locked).toBe('true');
      expect(slot.dataset.minLevel).toBe('5');
      expect(lock.style.display).toBe('flex');
      expect(textOf(lock)).toContain('Cấp 5');

      // Clicking locked slot emits notice and does NOT invoke onAimSkill
      slot.dispatch('click');
      expect(aimCalls).toHaveLength(0);
      expect(host.querySelector('[data-testid="hud-tamlo-alert"]')!.textContent).toBe('Mở khóa ở cấp 5');

      // Level up to 5 -> unlocked and clickable
      w.fighters[0]!.level = 5;
      hud.update(w, 0.016, 1, null, null);
      expect(slot.dataset.locked).toBe('false');
      expect(lock.style.display).toBe('none');
      slot.dispatch('click');
      expect(aimCalls).toEqual([ch === 'kiemKhach' ? 'thienKiem' : 'xuyenVanTien']);
      hud.unmount();
    }
  });

  it('TouchControls locks F2 at level 4 (shows Cấp 5 & notifies without aiming) and taps F2 at level 5 for Kiếm Khách', () => {
    const canvas = new StubEl('canvas');
    for (const ch of ['kiemKhach', 'cungThu'] as const) {
      const actions: unknown[] = [];
      const aims: unknown[] = [];
      const tc = createTouchControls({
        localPlayerId: 0,
        tamLo: true,
        canPause: false,
        hasScoreboard: true,
        canvas: canvas as unknown as HTMLElement,
        onAction: (a) => actions.push(a),
        onStick: () => {},
        onTap: () => {},
        onCameraDrag: () => {},
        onCameraZoom: () => {},
        onWardAim: () => {},
        onWardRelease: () => {},
        onArrowAim: (skillId, v) => aims.push({ skillId, v }),
        onArrowRelease: () => {},
        isArrowAiming: () => false,
        isArrowReady: () => true,
      });
      const w = createWorld({
        seed: 9261,
        config: { mode: 'tamLo', countdownTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, characterId: ch, x: 0, z: 0 },
          { id: 1, teamId: 1, characterId: 'thietThuong', x: 5, z: 0 },
        ],
      });
      w.fighters[0]!.level = 4;
      tc.update(w);

      const f2 = body.querySelector('[data-testid="touch-skill-2"]')!;
      expect(f2.dataset.locked).toBe('true');
      expect(textOf(f2)).toContain('Cấp 5');

      // Drag/tap on locked button does NOT enter aim, only fires onAction for notice
      f2.dispatch('pointerdown', { pointerId: 1, clientX: 30, clientY: 30 });
      f2.dispatch('pointermove', { pointerId: 1, clientX: 30, clientY: -40 });
      f2.dispatch('pointerup', { pointerId: 1, clientX: 30, clientY: -40 });
      expect(aims).toHaveLength(0);
      expect(actions.at(-1)).toEqual({ skillId: ch === 'kiemKhach' ? 'thienKiem' : 'xuyenVanTien' });

      // At level 5 unlocked; tapping Kiếm Khách F2 fires onAction({ skillId: 'thienKiem' })
      w.fighters[0]!.level = 5;
      tc.update(w);
      expect(f2.dataset.locked).toBe('false');
      if (ch === 'kiemKhach') {
        f2.dispatch('pointerdown', { pointerId: 2, clientX: 30, clientY: 30 });
        f2.dispatch('pointerup', { pointerId: 2, clientX: 32, clientY: 31 });
        expect(actions.at(-1)).toEqual({ skillId: 'thienKiem' });
      }
      tc.dispose();
    }
  });
});
