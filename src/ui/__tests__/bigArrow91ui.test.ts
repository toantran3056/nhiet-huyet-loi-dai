import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { t, tBalance } from '../../i18n';
import { CUONG_KHI_DURATION_TICKS, createWorld, getBigArrowRay, recomputeTamLoVision } from '../../sim';
import { createMatchHud } from '../MatchHud';
import { createTamLoMinimap, worldToMinimapPx } from '../TamLoMinimap';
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
  rect = { left: 0, top: 0, right: 270, bottom: 270, width: 270, height: 270 };
  ctx2d: Record<string, unknown> | null = null;

  constructor(tagName: string) {
    super();
    this.tagName = tagName.toUpperCase();
    const self = this;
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
    return this.ctx2d;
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
}

describe('91b UI: Xuyên Vân Tiễn minimap ray, Touch drag, Cương Khí virtual HP, text & icons', () => {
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

  it('minimap draws Xuyên Vân Tiễn ray to map edge (both Blue and Red rotated), and click confirms instead of move/pan', () => {
    for (const team of [0, 1] as const) {
      const w = createWorld({
        seed: 9110,
        config: { mode: 'tamLo', countdownTicks: 0 },
        fighters: [
          { id: 0, teamId: team, characterId: 'cungThu', x: 10, z: -15 },
          { id: 1, teamId: team === 0 ? 1 : 0, characterId: 'thietThuong', x: 0, z: 0 },
        ],
      });
      recomputeTamLoVision(w);

      const moves: Array<[number, number]> = [];
      const looks: unknown[] = [];
      const confirms: Array<[number, number]> = [];
      const strokes: Array<readonly [number, number, number, number]> = [];
      let lastMove: [number, number] = [0, 0];
      const ctx2d = {
        clearRect: () => {},
        fillRect: () => {},
        strokeRect: () => {},
        drawImage: () => {},
        save: () => {},
        restore: () => {},
        translate: () => {},
        rotate: () => {},
        beginPath: () => {},
        closePath: () => {},
        moveTo: (x: number, y: number) => {
          lastMove = [x, y];
        },
        lineTo: (x: number, y: number) => {
          strokes.push([lastMove[0], lastMove[1], x, y]);
        },
        arc: () => {},
        ellipse: () => {},
        clip: () => {},
        fill: () => {},
        stroke: () => {},
        fillText: () => {},
        strokeText: () => {},
        createImageData: (gw: number, gh: number) => ({ data: new Uint8ClampedArray(gw * gh * 4) }),
        putImageData: () => {},
        strokeStyle: '',
        fillStyle: '',
        lineWidth: 1,
        lineCap: 'butt',
        font: '',
        textAlign: 'center',
        textBaseline: 'middle',
      };

      const stubDoc = (globalThis as unknown as { document: { createElement: (tag: string) => StubEl } }).document;
      const origCreate = stubDoc.createElement;
      stubDoc.createElement = (tag: string) => {
        const el = origCreate(tag);
        if (tag.toLowerCase() === 'canvas') el.ctx2d = ctx2d;
        return el;
      };
      const mm = createTamLoMinimap({
        sizePx: 270,
        localPlayerId: 0,
        isArrowAiming: () => true,
        getArrowAim: () => ({ dx: 0.6, dz: 0.8 }),
        onMoveTo: (x, z) => moves.push([x, z]),
        onCameraLook: (p) => looks.push(p),
        onArrowAimConfirm: (x, z) => confirms.push([x, z]),
      });
      stubDoc.createElement = origCreate;
      mm.update(w);

      const expected = getBigArrowRay(10, -15, 16, -7, w.config.arenaHalfSize)!;
      expect(mm.canvas.dataset.arrowAimRay).toBe(`${expected.endX.toFixed(1)},${expected.endZ.toFixed(1)}`);
      const endPx = worldToMinimapPx(expected.endX, expected.endZ, 270, w.config.arenaHalfSize, team);
      expect(strokes.some((s) => Math.abs(s[2] - endPx.px) < 0.6 && Math.abs(s[3] - endPx.py) < 0.6)).toBe(true);

      // Click on minimap while aiming triggers confirm only (no move, no camera pan)
      const down = (mm.canvas as unknown as StubEl).dispatch('pointerdown', { button: 0, clientX: 200, clientY: 60 });
      expect(down.prevented).toBe(true);
      expect(down.stopped).toBe(true);
      win.dispatch('pointerup', { button: 0, clientX: 200, clientY: 60 });
      expect(confirms).toHaveLength(1);
      expect(moves).toHaveLength(0);
      expect(looks).toHaveLength(0);
      mm.dispose();
    }
  });

  it('renders Quyền Sư F4 virtual HP pale-yellow continuation bar on self frame, target frame, and overhead nametag for every viewer', () => {
    const w = createWorld({
      seed: 9112,
      config: { mode: 'tamLo', countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, characterId: 'quyenSu', x: 0, z: 0, hp: 1000, maxHp: 1000 },
        { id: 1, teamId: 1, characterId: 'quyenSu', x: 3, z: 0, hp: 700, maxHp: 1000 },
      ],
    });
    w.fighters[0]!.cuongKhiAmount = 400;
    w.fighters[0]!.cuongKhiTicks = CUONG_KHI_DURATION_TICKS;
    w.fighters[0]!.targetId = 1;
    w.fighters[1]!.cuongKhiAmount = 280;
    w.fighters[1]!.cuongKhiTicks = 300;
    recomputeTamLoVision(w);

    const host = new StubEl('div');
    const hud = createMatchHud({
      playerVariant: 'azure',
      opponentVariant: 'crimson',
      localPlayerId: 0,
      mode: 'tamLo',
    });
    hud.mount(host as unknown as HTMLElement);
    hud.update(w, 0.016, 1, null, null);

    const p1v = host.querySelector('[data-testid="hud-p1-virtual-hp-fill"]')!;
    const p2v = host.querySelector('[data-testid="hud-p2-virtual-hp-fill"]')!;
    expect(p1v.style.display).toBe('block');
    expect(p1v.dataset.amount).toBe('400');
    expect(parseFloat(p1v.style.left ?? '0')).toBeCloseTo((1000 / 1400) * 100, 0);
    expect(parseFloat(p1v.style.width ?? '0')).toBeCloseTo((400 / 1400) * 100, 0);
    expect(p2v.style.display).toBe('block');
    expect(p2v.dataset.amount).toBe('280');
    expect(parseFloat(p2v.style.left ?? '0')).toBeCloseTo(70, 0);
    expect(parseFloat(p2v.style.width ?? '0')).toBeCloseTo(28, 0);

    // Tam Lộ status effects include cuongKhi countdown
    const statusList = buildTamLoStatusEffects(w.fighters[0]!, { balance: 'v2' });
    const ckStatus = statusList.find((s) => s.key === 'cuongKhi');
    expect(ckStatus).toBeDefined();
    expect(ckStatus?.ticks).toBe(CUONG_KHI_DURATION_TICKS);
    expect(ckStatus?.total).toBe(CUONG_KHI_DURATION_TICKS);
    expect(ckStatus?.amount).toBeUndefined();
    expect(ckStatus?.name).toBe('Cương Khí Hộ Thân');

    // Overhead nametag shows virtual HP for BOTH self and visible enemy
    const overlayHost = new StubEl('div');
    const overlay = createCombatOverlay(overlayHost as unknown as HTMLElement, 2);
    const cam = new THREE.PerspectiveCamera(56, 16 / 9, 0.1, 200);
    cam.position.set(1.5, 10, 14);
    cam.lookAt(1.5, 1, 0);
    cam.updateMatrixWorld();
    overlay.syncNametags(w, (id) => ({ x: id === 0 ? 0 : 3, z: 0, topY: 1.8 }), 0, null);
    overlay.update(cam, 0.016, 1280, 720);
    const slot0 = overlayHost.querySelector('[data-testid="nametag-slot-0"]')!;
    const slot1 = overlayHost.querySelector('[data-testid="nametag-slot-1"]')!;
    expect(slot0.querySelector('[data-testid="nametag-virtual-hp-fill"]')!.style.display).toBe('block');
    expect(slot1.querySelector('[data-testid="nametag-virtual-hp-fill"]')!.style.display).toBe('block');

    overlay.dispose();
    hud.unmount();
  });

  it('TouchControls: hides F2 for Cung Thủ outside Tam Lộ; supports drag-aim-fire and drag-back-cancel from button centre in Tam Lộ', () => {
    const canvas = new StubEl('canvas');
    const aimCalls: Array<{ skillId: string; v: { x: number; y: number } | null }> = [];
    const releases: boolean[] = [];
    const actions: unknown[] = [];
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
      onArrowAim: (skillId, v) => aimCalls.push({ skillId, v }),
      onArrowRelease: (fire) => releases.push(fire),
      isArrowAiming: () => false,
      isArrowReady: () => true,
    });
    const w = createWorld({
      seed: 9115,
      config: { mode: 'tamLo', countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, characterId: 'cungThu', x: 0, z: 0 },
        { id: 1, teamId: 1, characterId: 'thietThuong', x: 8, z: 0 },
      ],
    });
    w.fighters[0]!.level = 5;
    tc.update(w);

    const f2Btn = body.querySelector('[data-testid="touch-skill-2"]')!;
    expect(f2Btn.style.display).not.toBe('none');
    f2Btn.rect = { left: 100, top: 100, right: 160, bottom: 160, width: 60, height: 60 }; // centre (130, 130)

    // Drag outward from button centre -> aim vector = (0, -70), release fires
    f2Btn.dispatch('pointerdown', { pointerId: 7, clientX: 130, clientY: 130 });
    f2Btn.dispatch('pointermove', { pointerId: 7, clientX: 130, clientY: 60 });
    expect(aimCalls.at(-1)).toEqual({ skillId: 'xuyenVanTien', v: { x: 0, y: -70 } });
    f2Btn.dispatch('pointerup', { pointerId: 7, clientX: 130, clientY: 60 });
    expect(releases.at(-1)).toBe(true);

    // Drag outward then pull back near centre -> cancels (false)
    f2Btn.dispatch('pointerdown', { pointerId: 8, clientX: 130, clientY: 130 });
    f2Btn.dispatch('pointermove', { pointerId: 8, clientX: 130, clientY: 60 });
    f2Btn.dispatch('pointermove', { pointerId: 8, clientX: 132, clientY: 131 });
    expect(aimCalls.at(-1)).toEqual({ skillId: 'xuyenVanTien', v: null });
    f2Btn.dispatch('pointerup', { pointerId: 8, clientX: 132, clientY: 131 });
    expect(releases.at(-1)).toBe(false);

    // Quick tap toggles aim mode via onAction
    f2Btn.dispatch('pointerdown', { pointerId: 9, clientX: 130, clientY: 130 });
    f2Btn.dispatch('pointerup', { pointerId: 9, clientX: 132, clientY: 131 });
    expect(actions.at(-1)).toEqual({ skillId: 'xuyenVanTien' });
    tc.dispose();

    // Outside Tam Lộ (Lôi Đài & TLC), Cung Thủ has NO F2 button
    for (const mode of ['loiDai', 'theLucChien'] as const) {
      const tcOther = createTouchControls({
        localPlayerId: 0,
        tamLo: false,
        canPause: true,
        hasScoreboard: mode === 'theLucChien',
        canvas: canvas as unknown as HTMLElement,
        onAction: () => {},
        onStick: () => {},
        onTap: () => {},
        onCameraDrag: () => {},
        onCameraZoom: () => {},
        onWardAim: () => {},
        onWardRelease: () => {},
      });
      const wm = createWorld({
        seed: 9116,
        config: { mode, countdownTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, characterId: 'cungThu', x: 0, z: 0 },
          { id: 1, teamId: 1, characterId: 'thietThuong', x: 8, z: 0 },
        ],
      });
      tcOther.update(wm);
      expect(body.querySelector('[data-testid="touch-skill-2"]')!.style.display).toBe('none');
      tcOther.dispose();
    }
  });

  it('has Vietnamese text, icons, non-Tam Lộ cuongKhi buff badge, and character info panel entries', () => {
    expect(t('skill.xuyenVanTien')).toBe('Xuyên Vân Tiễn');
    expect(t('skill.cuongKhi')).toBe('Cương Khí Hộ Thân');
    expect(t('tamLo.xuyenVanTien.aimHint')).toBe('Chuột trái: bắn · F2: hủy');
    expect(createSkillIcon('xuyenVanTien')).not.toBeNull();
    expect(createSkillIcon('cuongKhi')).not.toBeNull();
    expect(tBalance('charinfo.cungThu.f2', 'v1')).toContain('Tam Lộ');
    expect(tBalance('charinfo.cungThu.pass', 'v1')).toContain('Phân Tiễn');
    expect(tBalance('charinfo.v2.cungThu.f2', 'v2')).toContain('Tam Lộ');
    expect(tBalance('charinfo.v2.cungThu.pass', 'v2')).toContain('Phân Tiễn');

    const textOf = (el: StubEl): string => el.textContent + el.children.map(textOf).join(' ');
    const panel = createCharacterInfoPanel();
    panel.paint('cungThu', 'v2');
    const txtCung = textOf(panel.element as unknown as StubEl);
    expect(txtCung).toContain('Xuyên Vân Tiễn');
    expect(txtCung).toContain('Phân Tiễn');
    expect(txtCung).toContain('Tam Lộ');
    panel.paint('quyenSu', 'v2');
    const txtQs = textOf(panel.element as unknown as StubEl);
    expect(txtQs).toContain('Cương Khí Hộ Thân');
    panel.dispose();

    // Non-Tam Lộ HUD shows cuongKhi countdown badge
    const host = new StubEl('div');
    const hud = createMatchHud({
      playerVariant: 'azure',
      opponentVariant: 'crimson',
      localPlayerId: 0,
      mode: 'solo',
    });
    hud.mount(host as unknown as HTMLElement);
    const ld = createWorld({
      seed: 9118,
      config: { mode: 'loiDai', countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, characterId: 'quyenSu', x: 0, z: 0 },
        { id: 1, teamId: 1, characterId: 'thietThuong', x: 4, z: 0 },
      ],
    });
    ld.fighters[0]!.cuongKhiAmount = 440;
    ld.fighters[0]!.cuongKhiTicks = 420;
    hud.update(ld, 0.016, 1, null, null);
    const badge = host.querySelector('[data-testid="hud-cuong-khi-buff"]')!;
    expect(badge.style.display).toBe('flex');
    expect(badge.children[2]!.textContent).toBe('9');
    hud.unmount();
  });
});
