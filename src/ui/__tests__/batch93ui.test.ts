import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { t, tMode } from '../../i18n';
import { createSkillIcon } from '../svgIcons';
import { createCharacterInfoPanel } from '../characterInfoPanel';
import { createHotbarStore } from '../../game/hotbar';
import { buildTamLoStatusEffects } from '../tamLoStatusEffects';
import { createMinimapGesture } from '../tamLoMinimapGesture';
import { createTamLoMinimap } from '../TamLoMinimap';
import { createTamLoWorld, createWorld, getSkill } from '../../sim';
import { LONG_QUYEN_DURATION_TICKS } from '../../sim/skills';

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
  dispatchEvent(ev: { type: string; button?: number; clientX?: number; clientY?: number }): boolean {
    const full = {
      target: this,
      preventDefault() {},
      stopPropagation() {},
      stopImmediatePropagation() {},
      ...ev,
    };
    for (const fn of this.listeners.get(ev.type) ?? []) fn(full);
    return true;
  }
}

class StubEl extends StubTarget {
  tagName: string;
  children: StubEl[] = [];
  parentNode: StubEl | null = null;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  className = '';
  title = '';
  width = 270;
  height = 270;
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
  getBoundingClientRect() { return { left: 0, top: 0, width: 270, height: 270, right: 270, bottom: 270 }; }
  getContext() { return null; }
}

const origDoc = globalThis.document;
const origWin = globalThis.window;
let stubWin: StubTarget;

beforeEach(() => {
  stubWin = new StubTarget();
  (globalThis as unknown as Record<string, unknown>).window = stubWin;
  (globalThis as unknown as Record<string, unknown>).document = {
    createElement: (tag: string) => new StubEl(tag),
    createElementNS: (_ns: string, tag: string) => new StubEl(tag),
    createTextNode: (txt: string) => { const e = new StubEl('#text'); e.textContent = txt; return e; },
  };
});

afterEach(() => {
  (globalThis as unknown as Record<string, unknown>).document = origDoc;
  (globalThis as unknown as Record<string, unknown>).window = origWin;
});

describe('93a — UI, Hotbar, Status, Descriptions, Minimap matchEnd click', () => {
  it('1/4/5/6/7. i18n descriptions, icon SVG, info panel, status effect countdown, hotbar migration, level locks', () => {
    expect(tMode('skilldesc.thienKiem', 'v1', 'tamLo')).toContain('1300');
    expect(t('skilldesc.cuongKhi')).toContain('20 giây');
    expect(t('skilldesc.cuongKhi')).toContain('0,9');
    expect(t('skill.longQuyen')).toBe('Kim Long Quyển');
    expect(tMode('skilldesc.longQuyen', 'v2', 'tamLo')).toContain('20 giây');
    expect(t('skilldesc.kinhCong.daoKhach')).toContain('65%');
    expect(t('skilldesc.kinhCong.daoKhach')).toContain('12 giây');
    expect(tMode('skilldesc.thienMaQuangHuyet', 'v2', 'tamLo')).toContain('30×cấp');

    expect(createSkillIcon('longQuyen')).not.toBeNull();
    expect(getSkill('thienMaQuangHuyet', 'loiDai')?.minLevel).toBeUndefined();
    expect(getSkill('thienMaQuangHuyet', 'theLucChien')?.minLevel).toBeUndefined();
    expect(getSkill('thienMaQuangHuyet', 'tamLo')?.minLevel).toBe(5);

    const panel = createCharacterInfoPanel();
    panel.paint('thietThuong', 'v2');
    expect(panel.element.textContent).toContain('Kim Long Quyển');
    panel.paint('thietThuong', 'v1');
    expect(panel.element.textContent).toContain('Kim Long Quyển');
    panel.dispose();

    // Hotbar migration adds longQuyen to Tam Lộ saved thietThuong layout and strips it outside Tam Lộ
    const mem = new Map<string, string>();
    const store = createHotbarStore({
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => { mem.set(k, v); },
    });
    mem.set('hkghpvp.hotbar.v1', JSON.stringify({
      'tamLo:thietThuong': { f1: 'phongLoi', f2: null, f5: 'kinhCong', d1: 'hpPotion' },
      thietThuong: { f1: 'phongLoi', f2: 'longQuyen', f5: 'kinhCong', d1: 'hpPotion' },
    }));
    expect(store.get('thietThuong', 'tamLo').f2).toBe('longQuyen');
    expect(store.get('thietThuong', null).f2).toBeNull();

    // Tam Lộ status effect includes longQuyen countdown
    const w = createTamLoWorld({
      seed: 93,
      teamSize: 1,
      players: [
        { id: 0, name: 'A', teamId: 0, characterId: 'thietThuong' },
        { id: 1, name: 'B', teamId: 1, characterId: 'daiPhu' },
      ],
      config: { countdownTicks: 0, warmupTicks: 0 },
    });
    w.fighters[0]!.longQuyenTicks = LONG_QUYEN_DURATION_TICKS;
    const fx = buildTamLoStatusEffects(w.fighters[0]!, { balance: 'v2' });
    const lq = fx.find((e) => e.key === 'longQuyen');
    expect(lq).toBeDefined();
    expect(lq?.name).toBe('Kim Long Quyển');
    expect(lq?.ticks).toBe(LONG_QUYEN_DURATION_TICKS);

    // Classic world keeps no longQuyen in status bar / character skill list
    const ld = createWorld({ seed: 1, fighters: [{ id: 0, characterId: 'thietThuong' }, { id: 1 }] });
    expect(ld.fighters[0]!.longQuyenTicks).toBe(0);
  });

  it('8. TamLoMinimap single quick click/tap during matchEnd (even alive) moves camera and stays; drag works; alive fighting keeps move click', () => {
    const looks: { x: number; z: number }[] = [];
    const clicks: { x: number; z: number }[] = [];
    let releases = 0;
    let now = 1000;
    const mm = createTamLoMinimap({
      localPlayerId: 0,
      nowMs: () => now,
      onMoveTo: (x, z) => clicks.push({ x, z }),
      onCameraLook: (p) => {
        if (p) looks.push(p);
        else releases += 1;
      },
    });
    const w = createTamLoWorld({
      seed: 93,
      teamSize: 1,
      players: [
        { id: 0, name: 'A', teamId: 0, characterId: 'thietThuong' },
        { id: 1, name: 'B', teamId: 1, characterId: 'daiPhu' },
      ],
      config: { countdownTicks: 0, warmupTicks: 0 },
    });
    const fireCanvas = (type: string, x = 135, y = 135) => {
      (mm.canvas as unknown as StubEl).dispatchEvent({ type, button: 0, clientX: x, clientY: y });
    };
    const fireWin = (type: string, x = 135, y = 135) => {
      stubWin.dispatchEvent({ type, button: 0, clientX: x, clientY: y });
    };

    // Alive & fighting: short click -> move order (no look)
    mm.update(w);
    fireCanvas('pointerdown', 135, 135);
    now += 40;
    fireWin('pointerup', 135, 135);
    expect(clicks).toHaveLength(1);
    expect(looks).toHaveLength(0);

    // Alive & matchEnd: single quick click/tap -> camera moves immediately and stays on release!
    w.phase = 'matchEnd';
    mm.update(w);
    fireCanvas('pointerdown', 200, 80);
    now += 40;
    fireWin('pointerup', 200, 80);
    expect(looks).toHaveLength(1);
    expect(releases).toBe(0);
    expect(clicks).toHaveLength(1); // no move order at matchEnd

    // Drag while held at matchEnd updates camera
    fireCanvas('pointerdown', 100, 100);
    fireWin('pointermove', 160, 120);
    fireWin('pointerup', 160, 120);
    expect(looks.length).toBeGreaterThanOrEqual(2);
    expect(releases).toBe(0);

    // Pure gesture sanity for dead mode
    let gRel = 0;
    const g = createMinimapGesture({
      onClick: () => {},
      onLook: () => {},
      onRelease: () => { gRel += 1; },
    });
    g.down(0, { x: 10, z: 10 }, true);
    g.up(20, { x: 10, z: 10 }, true);
    expect(gRel).toBe(0);
    mm.dispose();
  });
});
