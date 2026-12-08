import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { t } from '../../i18n';
import { createTheLucChienWorld, createWorld, step } from '../../sim';
import type { Command, SimEvent } from '../../sim/types';
import {
  TLC_DAMAGE_FONT_SCALE,
  TLC_EFFECT_FONT_SCALE,
  createCombatOverlay,
  createCombatOverlayState,
  feedCombatOverlayEvents,
} from '../../render/vfx';
import { createMatchHud, TLC_LEADERBOARD_COL_KEYS } from '../../ui';
import { createAiController } from '../ai';
import {
  TLC_ALLY_SEPARATION_RADIUS,
  computeAllySeparation,
  createTlcAiBrain,
  createTlcBotPersonality,
  evaluateTlcEasyFlee,
  scoreTlcHardEnemy,
  chooseTlcNormalTargetId,
} from '../aiTlc';
import { createMatchInput } from '../input';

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

describe('14g Thế Lực Chiến: Tab bảng xếp hạng, chữ nổi nhỏ hơn, AI mỗi con một kiểu', () => {
  let prevWin: unknown;
  let prevDoc: unknown;
  let winStub: StubTarget & { innerWidth: number; innerHeight: number; location: { search: string } };
  let docStub: StubTarget & {
    hidden: boolean;
    createElementCount: number;
    createElement: (tag: string) => StubEl;
    createElementNS: (_ns: string, tag: string) => StubEl;
    createTextNode: (text: string) => StubEl;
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

  describe('1. Tab = bảng xếp hạng tạm thời & Q đổi mục tiêu (TLC)', () => {
    it('Tab bật/tắt bảng xếp hạng tạm thời (cả khi tlcWait, chết, vô hình), cập nhật sống không tạo DOM lại, và khóa hành vi mặc định trình duyệt', () => {
      const world = createTheLucChienWorld({ seed: 101 });
      const hud = createMatchHud({
        playerVariant: 'azure',
        opponentVariant: 'crimson',
        localPlayerId: 0,
        mode: 'theLucChien',
      });
      const container = new StubEl('div');
      hud.mount(container as unknown as HTMLElement);
      hud.update(world, 0.016, 0.1);

      const hint = container.querySelector('[data-testid="hud-controls-hint"]')!;
      expect(hint.textContent).toBe(t('hud.controlsShortTlc'));
      expect(hint.textContent).toContain('Q');
      expect(hint.textContent).toContain('Tab');

      // Initially Tab opens scoreboard even during tlcWait
      const tabEv1 = winStub.dispatch('keydown', { key: 'Tab', code: 'Tab' });
      expect(tabEv1.defaultPrevented).toBe(true);

      const board = container.querySelector('[data-testid="tlc-tab-scoreboard"]')!;
      expect(board.dataset.visible).toBe('true');
      expect(board.style.display).toBe('flex');

      // Verify 2 faction panels (Blue left, Red right), 8 header columns (starting with Hạng), own row + target row highlighted
      const grid = container.querySelector('[data-testid="tlc-tab-grid"]')!;
      expect(grid.children[0]!.dataset.testid).toBe('tlc-tab-panel-blue');
      expect(grid.children[1]!.dataset.testid).toBe('tlc-tab-panel-red');

      const blueTable = container.querySelector('[data-testid="tlc-tab-table-blue"]')!;
      const redTable = container.querySelector('[data-testid="tlc-tab-table-red"]')!;
      const ths = blueTable.children[0]!.children[0]!.children;
      expect(ths.map((th) => th.textContent)).toEqual(TLC_LEADERBOARD_COL_KEYS.map((k) => t(k)));
      expect(redTable.children[0]!.children[0]!.children.map((th) => th.textContent)).toEqual(
        TLC_LEADERBOARD_COL_KEYS.map((k) => t(k))
      );

      const blueScoreEl = container.querySelector('[data-testid="tlc-tab-score-blue"]')!;
      const redScoreEl = container.querySelector('[data-testid="tlc-tab-score-red"]')!;
      expect(blueScoreEl.textContent).toContain('0');
      expect(redScoreEl.textContent).toContain('0');

      const blueTbody = container.querySelector('[data-testid="tlc-tab-tbody-blue"]')!;
      const redTbody = container.querySelector('[data-testid="tlc-tab-tbody-red"]')!;
      expect(blueTbody.children).toHaveLength(18);
      expect(redTbody.children).toHaveLength(18);
      expect(blueTbody.children.map((tr) => tr.children[0]!.textContent)).toEqual(
        Array.from({ length: 18 }, (_, i) => String(i + 1))
      );
      expect(redTbody.children.map((tr) => tr.children[0]!.textContent)).toEqual(
        Array.from({ length: 18 }, (_, i) => String(i + 1))
      );
      const myRow = blueTbody.children.find((tr) => tr.dataset.testid === 'tlc-tab-row-0')!;
      expect(myRow.dataset.me).toBe('1');

      // Snapshot DOM creation count after table has been built
      const createdAfterFirstOpen = docStub.createElementCount;

      // Switch to active fighting, update stats/scores/target & run frames for ~1.1s simulated time
      world.phase = 'fighting';
      world.phaseTicksLeft = 32000;
      world.scores = [40, 25];
      world.fighters[5]!.stats.kills = 2;
      world.fighters[5]!.stats.damage = 1850;
      world.fighters[5]!.stats.contribution = 40;
      world.fighters[20]!.stats.kills = 1;
      world.fighters[20]!.stats.damage = 990;
      world.fighters[20]!.stats.contribution = 25;
      world.fighters[0]!.targetId = world.fighters[20]!.id;
      world.fighters[0]!.stats.deaths = 1;
      world.fighters[0]!.state = 'dead';
      world.fighters[0]!.hp = 0;

      // Throttle <= 4 updates/sec (~250ms per refresh)
      for (let i = 0; i < 60; i += 1) {
        hud.update(world, 1 / 60, 2 + i / 60);
      }
      expect(docStub.createElementCount).toBe(createdAfterFirstOpen);
      const refreshesAfter1s = Number(board.dataset.refreshCount);
      expect(refreshesAfter1s).toBeGreaterThanOrEqual(4);
      expect(refreshesAfter1s).toBeLessThanOrEqual(6);

      // Highest contributor moved to row 0 in each faction with rank 1, target highlighted, and stats text updated cleanly
      expect(blueScoreEl.textContent).toContain('40');
      expect(redScoreEl.textContent).toContain('25');
      expect(blueTbody.children[0]!.dataset.testid).toBe('tlc-tab-row-5');
      expect(blueTbody.children[0]!.children[0]!.textContent).toBe('1');
      expect(blueTbody.children[0]!.children[4]!.textContent).toBe('2');
      expect(blueTbody.children[0]!.children[6]!.textContent).toBe('1850');
      expect(blueTbody.children[0]!.children[7]!.textContent).toBe('40');
      expect(redTbody.children[0]!.dataset.testid).toBe(`tlc-tab-row-${world.fighters[20]!.id}`);
      expect(redTbody.children[0]!.dataset.target).toBe('1');
      expect(redTbody.children[0]!.children[0]!.textContent).toBe('1');

      // Changing target updates highlighted row immediately without recreating DOM
      world.fighters[0]!.targetId = world.fighters[21]!.id;
      hud.update(world, 1 / 60, 3.02);
      expect(docStub.createElementCount).toBe(createdAfterFirstOpen);
      expect(redTbody.children[0]!.dataset.target).toBeUndefined();
      const nextTargetRow = redTbody.children.find(
        (tr) => tr.dataset.testid === `tlc-tab-row-${world.fighters[21]!.id}`
      )!;
      expect(nextTargetRow.dataset.target).toBe('1');

      // While dead or respawnHidden, Tab closes and re-opens without recreating DOM
      const tabClose = winStub.dispatch('keydown', { key: 'Tab', code: 'Tab' });
      expect(tabClose.defaultPrevented).toBe(true);
      expect(board.dataset.visible).toBe('false');
      expect(board.style.display).toBe('none');

      world.fighters[0]!.state = 'respawnHidden';
      winStub.dispatch('keydown', { key: 'Tab', code: 'Tab' });
      expect(board.dataset.visible).toBe('true');
      expect(docStub.createElementCount).toBe(createdAfterFirstOpen);

      // Auto-closes on Pause and on matchEnd
      hud.setPaused?.(true);
      expect(board.dataset.visible).toBe('false');
      winStub.dispatch('keydown', { key: 'Tab', code: 'Tab' });
      expect(board.dataset.visible).toBe('false');
      hud.setPaused?.(false);
      winStub.dispatch('keydown', { key: 'Tab', code: 'Tab' });
      expect(board.dataset.visible).toBe('true');
      world.phase = 'matchEnd';
      hud.update(world, 0.3, 100);
      expect(board.dataset.visible).toBe('false');

      hud.unmount();
    });

    it('trong TLC Tab KHÔNG gửi lệnh chọn mục tiêu, phím Q chuyển mục tiêu (trừ tàng hình/chết); Lôi đài vẫn dùng Tab đổi mục tiêu', () => {
      // 1) Thế Lực Chiến input
      const tlcWorld = createWorld({
        seed: 102,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0 },
          { id: 1, teamId: 1, x: 3, z: 0, name: 'Địch 1' },
          { id: 2, teamId: 1, x: 6, z: 0, name: 'Địch 2' },
          { id: 3, teamId: 1, x: 2, z: 2, name: 'Ẩn' },
        ],
      });
      tlcWorld.fighters[3]!.state = 'respawnHidden';
      const tlcDom = new StubEl('canvas');
      const cam = makeCamera();
      const tlcInput = createMatchInput({
        domElement: tlcDom as unknown as HTMLElement,
        camera: cam,
        playerId: 0,
        getWorld: () => tlcWorld,
        getFighterRenderPos: (id) => {
          const f = tlcWorld.fighters.find((x) => x.id === id)!;
          return { x: f.x, z: f.z };
        },
      });

      const tabInTlc = winStub.dispatch('keydown', { key: 'Tab', code: 'Tab' });
      expect(tabInTlc.defaultPrevented).toBe(true);
      expect(tlcInput.pollTickCommands(1)).toEqual([]);

      // Q selects nearest visible enemy first (id 1), skips hidden id 3, cycles to id 2
      winStub.dispatch('keydown', { key: 'q', code: 'KeyQ' });
      const qCmds1 = tlcInput.pollTickCommands(2);
      expect(qCmds1).toEqual([{ actor: 0, type: 'target', targetId: 1, autoAttack: false }]);
      tlcWorld.fighters[0]!.targetId = 1;

      winStub.dispatch('keydown', { key: 'Q', code: 'KeyQ' });
      const qCmds2 = tlcInput.pollTickCommands(3);
      expect(qCmds2).toEqual([{ actor: 0, type: 'target', targetId: 2, autoAttack: false }]);
      tlcInput.dispose();

      // 2) Lôi đài untouched: Tab still cycles target, Q does not trigger target switch, HUD hint unchanged
      const loiWorld = createWorld({
        seed: 103,
        config: { countdownTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: -2, z: 0 },
          { id: 1, teamId: 1, x: 2, z: 0 },
        ],
      });
      const loiDom = new StubEl('canvas');
      const loiInput = createMatchInput({
        domElement: loiDom as unknown as HTMLElement,
        camera: cam,
        playerId: 0,
        getWorld: () => loiWorld,
        getFighterRenderPos: (id) => {
          const f = loiWorld.fighters.find((x) => x.id === id)!;
          return { x: f.x, z: f.z };
        },
      });

      winStub.dispatch('keydown', { key: 'q', code: 'KeyQ' });
      expect(loiInput.pollTickCommands(1)).toEqual([]);
      const tabInLoi = winStub.dispatch('keydown', { key: 'Tab', code: 'Tab' });
      expect(tabInLoi.defaultPrevented).toBe(true);
      expect(loiInput.pollTickCommands(2)).toEqual([
        { actor: 0, type: 'target', targetId: 1, autoAttack: false },
      ]);
      loiInput.dispose();

      const loiHud = createMatchHud({
        playerVariant: 'azure',
        opponentVariant: 'crimson',
        localPlayerId: 0,
      });
      const loiContainer = new StubEl('div');
      loiHud.mount(loiContainer as unknown as HTMLElement);
      loiHud.update(loiWorld, 0.016, 0.1);
      expect(loiContainer.querySelector('[data-testid="hud-controls-hint"]')!.textContent).toBe(
        t('hud.controlsShort')
      );
      expect(loiContainer.querySelector('[data-testid="tlc-tab-scoreboard"]')).toBeNull();
      loiHud.unmount();
    });
  });

  describe('2. Chữ nổi nhỏ hơn trong Thế Lực Chiến (máu -50%, hiệu ứng -40%, Lôi đài giữ nguyên)', () => {
    it('giảm cỡ chữ số sát thương/hồi máu còn 50% và tên hiệu ứng/kẹp còn 60% ở TLC, giữ Lôi đài nguyên cỡ cũ', () => {
      const cam = makeCamera();
      const buildScenario = (mode: 'loiDai' | 'theLucChien') => {
        const host = new StubEl('div');
        const overlay = createCombatOverlay(host as unknown as HTMLElement, 0);
        const world = createWorld({
          seed: 201,
          config: { mode, countdownTicks: 0, tlcWaitTicks: 0 },
          fighters: [
            { id: 0, teamId: 0, x: -1, z: 0, characterId: 'thietThuong' },
            { id: 1, teamId: 1, x: 1, z: 0, characterId: 'quyenSu' },
          ],
        });
        const events: SimEvent[] = [
          {
            tick: 1,
            type: 'hit',
            actor: 0,
            targetId: 1,
            skillId: 'phongLoi',
            dmg: 240,
            multiplier: 3,
            evaded: false,
            hitIndex: 0,
          },
          {
            tick: 1,
            type: 'hit',
            actor: 0,
            targetId: 1,
            skillId: 'normal',
            dmg: 95,
            multiplier: 1,
            evaded: false,
            hitIndex: 0,
          },
          {
            tick: 1,
            type: 'proc',
            actor: 0,
            targetId: 1,
            procId: 'hutMau',
            heal: 180,
          },
          {
            tick: 1,
            type: 'kep',
            actor: 0,
            targetId: 1,
            count: 2,
          },
        ];
        const getPos = (id: number) => {
          const f = world.fighters.find((x) => x.id === id)!;
          return { x: f.x, z: f.z, topY: 1.8 };
        };
        overlay.onTickEvents(events, world, getPos);
        overlay.syncNametags(world, getPos, 0);
        overlay.update(cam, 0.016, 1280, 720);

        const pool = host.querySelector('[data-testid="combat-popup-pool"]')!;
        const active = pool.children.filter((el) => el.style.display === 'block');
        return { overlay, active };
      };

      const loi = buildScenario('loiDai');
      const tlc = buildScenario('theLucChien');

      const findSize = (els: StubEl[], kind: string): number => {
        const match = els.find((e) => e.dataset.kind === kind)!;
        expect(match).toBeDefined();
        return parseFloat(match.style.fontSize ?? '0');
      };
      const findEl = (els: StubEl[], kind: string): StubEl =>
        els.find((e) => e.dataset.kind === kind)!;

      expect(TLC_DAMAGE_FONT_SCALE).toBe(0.5);
      expect(TLC_EFFECT_FONT_SCALE).toBe(0.6);

      // Numbers: damage/release/heal = 50% of Lôi đài
      expect(findSize(tlc.active, 'damage')).toBeCloseTo(
        Math.round(findSize(loi.active, 'damage') * 0.5 * 10) / 10,
        1
      );
      expect(findSize(tlc.active, 'release')).toBeCloseTo(
        Math.round(findSize(loi.active, 'release') * 0.5 * 10) / 10,
        1
      );
      expect(findSize(tlc.active, 'heal')).toBeCloseTo(
        Math.round(findSize(loi.active, 'heal') * 0.5 * 10) / 10,
        1
      );

      // Effects: proc / kep = 60% of Lôi đài
      expect(findSize(tlc.active, 'proc')).toBeCloseTo(
        Math.round(findSize(loi.active, 'proc') * 0.6 * 10) / 10,
        1
      );
      expect(findSize(tlc.active, 'kep')).toBeCloseTo(
        Math.round(findSize(loi.active, 'kep') * 0.6 * 10) / 10,
        1
      );

      // Thin outline on TLC popups vs thick stroke on Lôi đài
      expect(findEl(tlc.active, 'release').style.webkitTextStroke).toBe('0px');
      expect(findEl(tlc.active, 'release').style.textShadow).toContain('1px');
      expect(findEl(loi.active, 'release').style.webkitTextStroke).not.toBe('0px');

      // Stacking push step scales down cleanly with smaller popup font sizes in TLC
      const makeStackDelta = (mode: 'loiDai' | 'theLucChien'): number => {
        const st = createCombatOverlayState();
        const w = createWorld({
          seed: 202,
          config: { mode, countdownTicks: 0, tlcWaitTicks: 0 },
          fighters: [
            { id: 0, teamId: 0, x: -1, z: 0 },
            { id: 1, teamId: 1, x: 1, z: 0 },
          ],
        });
        const stackEvs: SimEvent[] = [
          { tick: 1, type: 'hit', actor: 0, targetId: 1, skillId: 'normal', dmg: 110, multiplier: 1, evaded: false, hitIndex: 0 },
          { tick: 1, type: 'hit', actor: 0, targetId: 1, skillId: 'normal', dmg: 120, multiplier: 1, evaded: false, hitIndex: 1 },
        ];
        feedCombatOverlayEvents(st, stackEvs, w, (id) => ({ x: id === 0 ? -1 : 1, z: 0, topY: 1.8 }));
        const used = st.slots.filter((s) => s.active).map((s) => s.stackPushPxY).sort((a, b) => a - b);
        return used[1]! - used[0]!;
      };
      const loiStep = makeStackDelta('loiDai');
      const tlcStep = makeStackDelta('theLucChien');
      expect(tlcStep).toBeGreaterThan(0);
      expect(tlcStep).toBeLessThan(loiStep);

      loi.overlay.dispose();
      tlc.overlay.dispose();
    });
  });

  describe('3. AI mỗi con một kiểu (phân kỳ, tách đám < 1.6m, toả hướng chạy, chống lắc 30–70 nhịp, tất định)', () => {
    it('hai bot cùng cấp, cùng nhân vật, đứng cùng tình huống tạo ra chuỗi quyết định/thời điểm khác nhau và giữ tất định', () => {
      for (const difficulty of ['easy', 'normal', 'hard'] as const) {
        const makePairWorld = () =>
          createWorld({
            seed: 901,
            config: { mode: 'theLucChien', tlcWaitTicks: 0 },
            fighters: [
              { id: 0, teamId: 0, x: -3.2, z: 0, characterId: 'quyenSu', tier: difficulty, maxHp: 5000, hp: 5000 },
              { id: 1, teamId: 0, x: -3.2, z: 0, characterId: 'quyenSu', tier: difficulty, maxHp: 5000, hp: 5000 },
              { id: 2, teamId: 1, x: 4.5, z: 1.5, characterId: 'thietThuong', tier: 'normal', maxHp: 5000, hp: 5000 },
              { id: 3, teamId: 1, x: 4.5, z: -1.5, characterId: 'daoKhach', tier: 'normal', maxHp: 5000, hp: 5000 },
            ],
          });

        const wA = makePairWorld();
        const ai0A = createAiController(difficulty, 777, 0);
        const ai1A = createAiController(difficulty, 777, 1);
        const seq0A: string[] = [];
        const seq1A: string[] = [];
        let rngMutated = false;

        for (let t = 0; t < 80; t += 1) {
          const rngBefore = wA.rngState;
          const c0 = ai0A.nextCommands(wA);
          const c1 = ai1A.nextCommands(wA);
          if (wA.rngState !== rngBefore) rngMutated = true;
          seq0A.push(JSON.stringify(c0.map((c) => ({ ...c, actor: -1 }))));
          seq1A.push(JSON.stringify(c1.map((c) => ({ ...c, actor: -1 }))));
          step(wA, [...c0, ...c1]);
        }

        expect(rngMutated).toBe(false);
        expect(seq0A).not.toEqual(seq1A);

        // Identical replay with same seed + actorId
        const wB = makePairWorld();
        const ai0B = createAiController(difficulty, 777, 0);
        const ai1B = createAiController(difficulty, 777, 1);
        const seq0B: string[] = [];
        const seq1B: string[] = [];
        for (let t = 0; t < 80; t += 1) {
          const c0 = ai0B.nextCommands(wB);
          const c1 = ai1B.nextCommands(wB);
          seq0B.push(JSON.stringify(c0.map((c) => ({ ...c, actor: -1 }))));
          seq1B.push(JSON.stringify(c1.map((c) => ({ ...c, actor: -1 }))));
          step(wB, [...c0, ...c1]);
        }
        expect(seq0A).toEqual(seq0B);
        expect(seq1A).toEqual(seq1B);
      }

      // Reaction delay offset spans [0..12] and Hard/Normal tie-breaking varies across personalities
      const delays = new Set<number>();
      for (let id = 0; id < 40; id += 1) {
        const p = createTlcBotPersonality(12345, id);
        expect(p.reactionDelayOffset).toBeGreaterThanOrEqual(0);
        expect(p.reactionDelayOffset).toBeLessThanOrEqual(12);
        expect(p.modeSwitchHoldTicks).toBeGreaterThanOrEqual(30);
        expect(p.modeSwitchHoldTicks).toBeLessThanOrEqual(70);
        delays.add(p.reactionDelayOffset);
      }
      expect(delays.size).toBeGreaterThanOrEqual(8);

      // Symmetrical enemies: tie-break noise allows two personalities to split between identical tied targets
      const wTie = createWorld({
        seed: 902,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: 'normal' },
          { id: 1, teamId: 1, x: 5, z: 2, characterId: 'quyenSu', tier: 'normal' },
          { id: 2, teamId: 1, x: 5, z: -2, characterId: 'quyenSu', tier: 'normal' },
        ],
      });
      const normalChoices = new Set<number>();
      const hardTop = new Set<number>();
      for (let id = 0; id < 20; id += 1) {
        const p = createTlcBotPersonality(555, id);
        const nChoice = chooseTlcNormalTargetId(wTie.fighters[0]!, wTie.fighters, null, 0, -100, { personality: p });
        if (nChoice !== null) normalChoices.add(nChoice);
        const s1 = scoreTlcHardEnemy(wTie.fighters[1]!, [wTie.fighters[0]!], new Set([0]), [wTie.fighters[0]!], { personality: p, self: wTie.fighters[0]! }).score;
        const s2 = scoreTlcHardEnemy(wTie.fighters[2]!, [wTie.fighters[0]!], new Set([0]), [wTie.fighters[0]!], { personality: p, self: wTie.fighters[0]! }).score;
        hardTop.add(s1 >= s2 ? 1 : 2);
      }
      expect(normalChoices.size).toBe(2);
      expect(hardTop.size).toBe(2);
    });

    it('đồng đội đứng sát < 1.6m bị đẩy giãn và nhiều máy dễ bỏ chạy toả ra các hướng khác nhau', () => {
      // 1) Pure computeAllySeparation pushes even exact overlaps (< 1e-6) in opposite directions
      const wOverlap = createWorld({
        seed: 903,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: 'normal' },
          { id: 1, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: 'normal' },
          { id: 2, teamId: 1, x: 25, z: 0, characterId: 'thietThuong', tier: 'normal' },
        ],
      });
      const out0 = { x: 0, z: 0 };
      const out1 = { x: 0, z: 0 };
      expect(computeAllySeparation(wOverlap.fighters[0]!, wOverlap.fighters, out0, TLC_ALLY_SEPARATION_RADIUS)).toBeGreaterThan(0.5);
      expect(computeAllySeparation(wOverlap.fighters[1]!, wOverlap.fighters, out1, TLC_ALLY_SEPARATION_RADIUS)).toBeGreaterThan(0.5);
      expect(out0.x * out1.x + out0.z * out1.z).toBeLessThan(0);

      // Run two closely stacked teammates in combat/travel -> distance grows >= 1.6m
      const ai0 = createAiController('hard', 88, 0);
      const ai1 = createAiController('hard', 88, 1);
      for (let t = 0; t < 45; t += 1) {
        const c0 = ai0.nextCommands(wOverlap);
        const c1 = ai1.nextCommands(wOverlap);
        step(wOverlap, [...c0, ...c1]);
      }
      const sepDist = Math.hypot(
        wOverlap.fighters[0]!.x - wOverlap.fighters[1]!.x,
        wOverlap.fighters[0]!.z - wOverlap.fighters[1]!.z
      );
      expect(sepDist).toBeGreaterThanOrEqual(TLC_ALLY_SEPARATION_RADIUS);

      // 2) Multiple fleeing Easy bots at identical origin fan out to distinct escape coordinates
      const wFleeSpread = createWorld({
        seed: 904,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: 'easy' },
          { id: 1, teamId: 1, x: 3.5, z: 0, characterId: 'quyenSu', tier: 'hard' },
        ],
      });
      const zValues = new Set<number>();
      for (let id = 0; id < 8; id += 1) {
        const p = createTlcBotPersonality(4242, id);
        const res = evaluateTlcEasyFlee(
          { ...wFleeSpread.fighters[0]!, id },
          wFleeSpread.fighters,
          false,
          0,
          wFleeSpread.config.obstacles,
          0,
          0,
          p
        );
        expect(res.shouldFlee).toBe(true);
        expect(res.fleeDest).not.toBeNull();
        zValues.add(Number(res.fleeDest!.z.toFixed(2)));
      }
      expect(zValues.size).toBeGreaterThanOrEqual(5);
    });

    it('chống lắc chạy <-> đánh: giữ tối thiểu modeSwitchHoldTicks (30–70) trừ khi máu tụt mạnh', () => {
      const pHold = createTlcBotPersonality(1010, 3);
      expect(pHold.modeSwitchHoldTicks).toBeGreaterThanOrEqual(30);
      expect(pHold.modeSwitchHoldTicks).toBeLessThanOrEqual(70);

      // 1) Easy bot triggers flee at t=0, threat vanishes immediately at t=1 -> Easy MUST keep fleeing until hold ticks elapse
      const wHoldFlee = createWorld({
        seed: 905,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 3, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: 'easy', maxHp: 5000, hp: 5000 },
          { id: 1, teamId: 1, x: 3.5, z: 0, characterId: 'quyenSu', tier: 'hard', maxHp: 5000, hp: 5000 },
        ],
      });
      let attackTickCount = 0;
      const brain = createTlcAiBrain({
        difficulty: 'easy',
        actorId: 3,
        personality: { ...pHold, reactionDelayOffset: 0 },
        execCombat() {
          attackTickCount += 1;
          return [{ actor: 3, type: 'skill', skillId: 'phongLoi' }];
        },
        evalPotionOnly: () => null,
        resetCombatState: () => {},
      });

      // Tick 0 enters flee
      brain.nextCommands(wHoldFlee);
      // Move threat out past exit radius at tick 1 and keep world stepping until hold - 2 ticks
      wHoldFlee.fighters[1]!.x = 12;
      for (let t = 1; t < pHold.modeSwitchHoldTicks; t += 1) {
        wHoldFlee.tick = t;
        brain.nextCommands(wHoldFlee);
      }
      // During minimum hold window [0 .. modeSwitchHoldTicks - 1], bot held flee and never flipped back to fight
      expect(attackTickCount).toBe(0);

      // Past modeSwitchHoldTicks -> switches cleanly back to fight
      for (let t = pHold.modeSwitchHoldTicks; t <= pHold.modeSwitchHoldTicks + 4; t += 1) {
        wHoldFlee.tick = t;
        brain.nextCommands(wHoldFlee);
      }
      expect(attackTickCount).toBeGreaterThan(0);

      // 2) Normal bot with low HP switching flee -> fight holds fight unless HP drops sharply (>= 22% maxHp)
      const wHoldFight = createWorld({
        seed: 906,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 3, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: 'normal', maxHp: 1000, hp: 200 },
          { id: 1, teamId: 1, x: 4, z: 0, characterId: 'quyenSu', tier: 'normal', maxHp: 1000, hp: 900 },
          { id: 2, teamId: 1, x: 5, z: 1, characterId: 'daoKhach', tier: 'normal', maxHp: 1000, hp: 900 },
        ],
      });
      const nPers = { ...createTlcBotPersonality(2020, 3), tacticalRetreatHpFraction: 0.35, fightBackSelfHpFraction: 0.52, reengageCooldownTicks: 5, reactionDelayOffset: 0 };
      const actions: string[] = [];
      const nBrain = createTlcAiBrain({
        difficulty: 'normal',
        actorId: 3,
        personality: nPers,
        execCombat() {
          actions.push('fight');
          return [{ actor: 3, type: 'skill', skillId: 'phongLoi' }];
        },
        evalPotionOnly: () => null,
        resetCombatState: () => {},
      });

      // t=0: low HP + outnumbered -> enters flee
      wHoldFight.tick = 0;
      const c0 = nBrain.nextCommands(wHoldFight);
      expect(c0.some((c) => c.type === 'move')).toBe(true);

      // Heal above fightBackSelfHpFraction after holdTicks so it transitions flee -> fight
      wHoldFight.tick = nPers.modeSwitchHoldTicks + 5;
      wHoldFight.fighters[0]!.hp = 600;
      actions.length = 0;
      nBrain.nextCommands(wHoldFight);
      expect(actions).toContain('fight');

      // Minor HP dip (600 -> 340, < 22% wait -> test < 22% dip first: let's drop at burst tick vs gentle dip below tacticalRetreat? Wait: reengageCooldownTicks=5 expires, at hp=340 with peak=600 dip=260>=220! Set hp=500 -> peak=500? Even simpler: enter fight at hp=550, dip slightly by 100 HP (<220) stays fighting; drop by 250 HP (>=220) overrides hold to flee!)
      const wSharp = createWorld({
        seed: 907,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 4, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: 'normal', maxHp: 1000, hp: 320 },
          { id: 1, teamId: 1, x: 4, z: 0, characterId: 'quyenSu', tier: 'normal', maxHp: 1000, hp: 900 },
          { id: 2, teamId: 1, x: 5, z: 1, characterId: 'daoKhach', tier: 'normal', maxHp: 1000, hp: 900 },
        ],
      });
      const sharpPers = { ...createTlcBotPersonality(3030, 4), modeSwitchHoldTicks: 50, tacticalRetreatHpFraction: 0.35, fightBackSelfHpFraction: 0.36, reengageCooldownTicks: 5, reactionDelayOffset: 0 };
      let sharpExecFight = 0;
      const sharpBrain = createTlcAiBrain({
        difficulty: 'normal',
        actorId: 4,
        personality: sharpPers,
        execCombat() {
          sharpExecFight += 1;
          return [{ actor: 4, type: 'skill', skillId: 'phongLoi' }];
        },
        evalPotionOnly: () => null,
        resetCombatState: () => {},
      });
      // Start fleeing at t=0
      wSharp.tick = 0;
      sharpBrain.nextCommands(wSharp);
      // Recover to 370 after hold -> transitions flee -> fight at t=55
      wSharp.tick = 55;
      wSharp.fighters[0]!.hp = 370;
      sharpBrain.nextCommands(wSharp);
      expect(sharpExecFight).toBe(1);

      // At t=62 (< hold 50 after 55), drop gradually by only 40 HP (to 330, below 350 retreat, NOT sharp < 220): hold prevents oscillating back to flee!
      wSharp.tick = 62;
      wSharp.fighters[0]!.hp = 330;
      sharpBrain.nextCommands(wSharp);
      expect(sharpExecFight).toBe(2);

      // At t=65, sharp HP burst drop >= 220 from peak 370 (370 -> 140 = 230 drop): overrides hold and immediately retreats!
      wSharp.tick = 65;
      wSharp.fighters[0]!.hp = 140;
      const fleeCmds = sharpBrain.nextCommands(wSharp);
      expect(sharpExecFight).toBe(2);
      expect(fleeCmds.some((c) => c.type === 'move')).toBe(true);
    });
  });
});
