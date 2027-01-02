import { realTicks } from '../../sim/config';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { t, tBalance } from '../../i18n';
import {
  DOC_TAN_CHARGE_TICKS,
  DOC_TAN_MAX,
  TANG_HINH_DURATION_TICKS,
  createTamLoWorld,
  createWorld,
} from '../../sim';
import { createMatchHud } from '../MatchHud';
import { createTouchControls } from '../TouchControls';
import { createCharacterInfoPanel } from '../characterInfoPanel';
import { createSkillIcon } from '../svgIcons';
import { buildTamLoStatusEffects } from '../tamLoStatusEffects';
import { createCombatOverlay } from '../../render/vfx/combatOverlay';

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
    const full = {
      type,
      target: this,
      preventDefault() {},
      stopPropagation() {},
      ...ev,
    };
    for (const fn of this.listeners.get(type) ?? []) fn(full);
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
  styleWrites = 0;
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
  offsetWidth = 100;
  offsetHeight = 100;
  scrollHeight = 100;

  constructor(tagName: string) {
    super();
    this.tagName = tagName.toUpperCase();
    const self = this;
    this.style = new Proxy(this.rawStyle, {
      set(target, prop, value) {
        self.styleWrites += 1;
        target[String(prop)] = String(value);
        return true;
      },
      get(target, prop) {
        if (prop === 'setProperty') {
          return (k: string, v: string) => {
            self.styleWrites += 1;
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
    return { left: 0, top: 0, right: 1204, bottom: 753, width: 1204, height: 753 };
  }

  contains(node: StubEl | null): boolean {
    if (!node) return false;
    if (node === this) return true;
    return this.children.some((c) => c.contains(node));
  }

  closest(_sel: string): StubEl | null {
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

  querySelectorAll(selector: string): StubEl[] {
    const m = selector.match(/^\[data-testid=(?:"([^"]+)"|([^\]\s]+))\]$/);
    if (!m) return [];
    const want = m[1] ?? m[2];
    const out: StubEl[] = [];
    const visit = (n: StubEl): void => {
      if (n.dataset.testid === want) out.push(n);
      for (const c of n.children) visit(c);
    };
    visit(this);
    return out;
  }
}

describe('90b Thích Khách UI: Độc tán, Tàng Hình, mô tả & cảm ứng', () => {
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

  it('MatchHud renders 5 Độc tán orbs below rage bar only for ninja, flashes on gain, and updates quantized charge', () => {
    const w = createWorld({
      seed: 901,
      config: { mode: 'loiDai', countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja', name: 'TK' },
        { id: 1, teamId: 1, x: 3, z: 0, characterId: 'thietThuong', name: 'Thuong' },
      ],
    });
    const host = new StubEl('div');
    const hud = createMatchHud({
      playerVariant: 'azure',
      opponentVariant: 'crimson',
      localPlayerId: 0,
      mode: 'solo',
    });
    hud.mount(host as unknown as HTMLElement);
    const p0 = w.fighters[0]!;
    p0.docTan = 3;
    p0.docTanTicks = Math.floor(realTicks(DOC_TAN_CHARGE_TICKS) * 0.55); // 11/20
    hud.update(w, 0.016, 0);

    const row = host.querySelector('[data-testid="hud-doc-tan"]')!;
    expect(row.style.display).toBe('flex');
    expect(row.dataset.count).toBe('3');
    expect(row.dataset.charge).toBe('11');
    const orb = (i: number) => host.querySelector(`[data-testid="hud-doc-tan-orb-${i}"]`)!;
    expect(orb(0).dataset.state).toBe('full');
    expect(orb(1).dataset.state).toBe('full');
    expect(orb(2).dataset.state).toBe('full');
    expect(orb(3).dataset.state).toBe('charging');
    expect(orb(4).dataset.state).toBe('empty');
    expect(orb(3).children[0]!.style.height).toBe('55%');

    // Same quantized value (still 11/20): no extra DOM writes
    const writesBefore = orb(3).children[0]!.styleWrites;
    p0.docTanTicks = Math.floor(realTicks(DOC_TAN_CHARGE_TICKS) * 0.58); // still 11/20
    hud.update(w, 0.016, 0);
    expect(orb(3).children[0]!.styleWrites).toBe(writesBefore);

    // Gain 1 pellet -> orb 3 flashes (~0.3s) then stops flashing
    p0.docTan = 4;
    p0.docTanTicks = 0;
    hud.update(w, 0.016, 0);
    expect(orb(3).dataset.state).toBe('full');
    expect(orb(3).dataset.flash).toBe('1');
    hud.update(w, 0.35, 0);
    expect(orb(3).dataset.flash).toBe('0');

    // Non-ninja player: row completely hidden
    const wNon = createWorld({
      seed: 902,
      config: { mode: 'loiDai', countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', name: 'Thuong' },
        { id: 1, teamId: 1, x: 3, z: 0, characterId: 'ninja', name: 'TK' },
      ],
    });
    const hostNon = new StubEl('div');
    const hudNon = createMatchHud({
      playerVariant: 'azure',
      opponentVariant: 'crimson',
      localPlayerId: 0,
      mode: 'solo',
    });
    hudNon.mount(hostNon as unknown as HTMLElement);
    hudNon.update(wNon, 0.016, 0);
    expect(hostNon.querySelector('[data-testid="hud-doc-tan"]')!.style.display).toBe('none');

    // F2 hotbar slot shows pellet count, dims at 0, and emits notice when clicked at 0
    p0.docTan = 0;
    hud.update(w, 0.016, 0);
    const f2Slot = host.querySelector('[data-testid="skill-slot-f2"]')!;
    const f2Count = host.querySelector('[data-testid="skill-f2-count"]')!;
    expect(f2Slot.dataset.empty).toBe('true');
    expect(f2Count.textContent).toBe('0');
    f2Slot.dispatch('click');
    const notice = host.querySelector('[data-testid="hud-notice"]')!;
    expect(notice.style.display).toBe('block');
    expect(notice.textContent).toBe(t('ninja.needDocTan'));

    // Stealth buff badge outside Tam Lộ
    p0.tangHinhTicks = 600; // 10s
    hud.update(w, 0.016, 0);
    const buffEl = host.querySelector('[data-testid="hud-tang-hinh-buff"]')!;
    expect(buffEl.style.display).toBe('flex');
    expect(buffEl.children[2]!.textContent).toBe('13');
    p0.tangHinhTicks = 0;
    hud.update(w, 0.016, 0);
    expect(buffEl.style.display).toBe('none');

    // Target card hides click-locked stealthed enemy ninja
    const wLock = createWorld({
      seed: 903,
      config: { mode: 'loiDai', countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', name: 'A' },
        { id: 1, teamId: 1, x: 2, z: 0, characterId: 'ninja', name: 'StealthEnemy' },
      ],
    });
    wLock.fighters[0]!.targetId = 1;
    wLock.fighters[0]!.clickLockId = 1;
    wLock.fighters[1]!.tangHinhTicks = 300;
    hudNon.update(wLock, 0.016, 0);
    expect(hostNon.querySelector('[data-testid="hud-opponent-frame"]')!.style.visibility).toBe('hidden');

    hud.unmount();
    hudNon.unmount();
  });

  it('combatOverlay shows mini Độc tán orbs ONLY for local ninja and skips redundant DOM writes', () => {
    const w = createTamLoWorld({
      seed: 904,
      players: [
        { name: 'MeNinja', characterId: 'ninja', teamId: 0 },
        { name: 'AllyNinja', characterId: 'ninja', teamId: 0 },
        { name: 'EnemyNinja', characterId: 'ninja', teamId: 1 },
      ],
    });
    const me = w.fighters.find((f) => f.id === 0)!;
    const ally = w.fighters.find((f) => f.teamId === 0 && f.id !== 0)!;
    const enemy = w.fighters.find((f) => f.teamId === 1)!;
    me.x = 0; me.z = 0; me.docTan = 2; me.docTanTicks = 120; // 10/20 (5 real seconds = 240 ticks)
    ally.x = 2; ally.z = 0; ally.docTan = 4; ally.docTanTicks = 200;
    enemy.x = 4; enemy.z = 0; enemy.docTan = 5; enemy.docTanTicks = 0;
    enemy.visibleMask = 3;

    const host = new StubEl('div');
    const overlay = createCombatOverlay(host as unknown as HTMLElement, 0);
    const cam = new THREE.PerspectiveCamera(56, 16 / 9, 0.1, 200);
    cam.position.set(2, 12, 16);
    cam.lookAt(2, 1, 0);
    cam.updateMatrixWorld();
    const posOf = (id: number) => {
      const f = w.fighters.find((x) => x.id === id)!;
      return { x: f.x, z: f.z, topY: 1.8 };
    };
    overlay.syncNametags(w, posOf, 0, null);
    overlay.update(cam, 0.016, 1280, 720);

    const slots = host.querySelectorAll('[data-testid="nametag-doc-tan"]');
    const shown = slots.filter((el) => el.style.display === 'flex');
    expect(shown.length).toBe(1);
    expect(shown[0]!.dataset.count).toBe('2');
    expect(shown[0]!.dataset.charge).toBe('10');

    // No redundant write when charge stays within same 1/20 bucket
    const dot2 = shown[0]!.children[2]!;
    const writes0 = dot2.styleWrites;
    me.docTanTicks = 125; // still 10/20
    overlay.syncNametags(w, posOf, 0, null);
    overlay.update(cam, 0.016, 1280, 720);
    expect(dot2.styleWrites).toBe(writes0);

    // Advances to 11/20 -> writes once
    me.docTanTicks = 135;
    overlay.syncNametags(w, posOf, 0, null);
    overlay.update(cam, 0.016, 1280, 720);
    expect(dot2.dataset.progress).toBe('11');
    expect(dot2.styleWrites).toBeGreaterThan(writes0);

    // Cap at 5
    me.docTan = DOC_TAN_MAX;
    me.docTanTicks = 120;
    overlay.syncNametags(w, posOf, 0, null);
    overlay.update(cam, 0.016, 1280, 720);
    expect(shown[0]!.dataset.count).toBe('5');
    expect(shown[0]!.dataset.charge).toBe('0');

    overlay.dispose();
  });

  it('TouchControls displays F4 Tàng Hình and dims F2 with pellet count when 0', () => {
    const w = createWorld({
      seed: 905,
      config: { mode: 'loiDai', countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja', name: 'TK' },
        { id: 1, teamId: 1, x: 3, z: 0, characterId: 'thietThuong', name: 'Opp' },
      ],
    });
    const canvas = new StubEl('canvas');
    const tc = createTouchControls({
      localPlayerId: 0,
      tamLo: false,
      canPause: true,
      hasScoreboard: false,
      canvas: canvas as unknown as HTMLElement,
      onAction: () => {},
      onStick: () => {},
      onTap: () => {},
      onCameraDrag: () => {},
      onCameraZoom: () => {},
      onWardAim: () => {},
      onWardRelease: () => {},
    });
    w.fighters[0]!.docTan = 0;
    tc.update(w);

    const f2Btn = body.querySelector('[data-testid="touch-skill-2"]')!;
    const f4Btn = body.querySelector('[data-testid="touch-skill-4"]')!;
    expect(f4Btn.style.display).not.toBe('none');
    expect(f2Btn.classList.contains('dim')).toBe(true);
    expect(f2Btn.classList.contains('nomp')).toBe(true);
    expect(f2Btn.children[2]!.textContent).toBe('0');

    w.fighters[0]!.docTan = 3;
    tc.update(w);
    expect(f2Btn.classList.contains('dim')).toBe(false);
    expect(f2Btn.children[2]!.textContent).toBe('3');
    tc.dispose();
  });

  it('icons, status buff, character info panel, and vi.ts descriptions match spec', () => {
    const icon = createSkillIcon('tangHinh');
    expect(icon).not.toBeNull();
    expect(t('skill.tangHinh')).toBe('Tàng Hình');
    expect(t('ninja.needDocTan')).toBe('Cần ít nhất 1 viên Độc tán');
    expect(t('skill.kinhCong')).toBe('Khinh Công');
    expect(t('char.ninja')).toBe('Thích Khách');

    for (const key of ['skilldesc.baoDoc', 'skilldesc.v2.baoDoc', 'charinfo.ninja.f2', 'charinfo.v2.ninja.f2']) {
      expect(t(key), key).toContain('15');
      expect(t(key), key).toContain('6');
      expect(t(key), key).toContain('Độc tán');
    }
    expect(t('skilldesc.v2.baoDoc')).toContain('50 + 5/cấp');
    expect(t('charinfo.v2.ninja.f2')).toContain('50 + 5/cấp');
    expect(t('charinfo.ninja.f4')).toContain('F4 Tàng Hình');
    expect(t('charinfo.ninja.pass')).toContain('Độc tán');
    expect(tBalance('charinfo.ninja.f4', 'v2')).toContain('F4 Tàng Hình');

    const panel = createCharacterInfoPanel();
    panel.paint('ninja', 'v1');
    const allText = (el: StubEl): string => [el.textContent, ...el.children.map(allText)].join(' ');
    const panelText = allText(panel.element as unknown as StubEl);
    expect(panelText).toContain('F4 Tàng Hình');
    expect(panelText).toContain('Độc tán');
    panel.dispose();

    const w = createTamLoWorld({
      seed: 906,
      players: [
        { name: 'TK', characterId: 'ninja', teamId: 0 },
        { name: 'Opp', characterId: 'thietThuong', teamId: 1 },
      ],
    });
    w.fighters[0]!.tangHinhTicks = TANG_HINH_DURATION_TICKS;
    const status = buildTamLoStatusEffects(w.fighters[0]!);
    const th = status.find((e) => e.key === 'tangHinh');
    expect(th).toBeDefined();
    expect(th?.kind).toBe('buff');
    expect(th?.ticks).toBe(TANG_HINH_DURATION_TICKS);
    expect(th?.name).toBe('Tàng Hình');
    expect(th?.tip).not.toContain('{');
  });
});
