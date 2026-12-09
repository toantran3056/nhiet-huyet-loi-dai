import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../i18n';
import type { LobbyRoomSummary, LobbyRoomView } from '../../net/protocol';
import {
  createOnlineLobbyScreen,
  createOnlineRoomScreen,
  createScoreboardScreen,
  type UiAudioController,
} from '../../ui';
import type { FighterMatchStats, MatchResultSummary } from '../flow';

const emptyFighterStats = (): FighterMatchStats => ({
  totalDamage: 0,
  kepCount: 0,
  maxRelease: 0,
  whiffCount: 0,
  hpPotionsUsed: 0,
});

class StubEventTarget {
  listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  addEventListener(type: string, fn: EventListenerOrEventListenerObject): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }
  removeEventListener(type: string, fn: EventListenerOrEventListenerObject): void {
    this.listeners.get(type)?.delete(fn);
  }
  dispatch(type: string, ev: Record<string, unknown> = {}) {
    const full = {
      type,
      target: this,
      defaultPrevented: false,
      preventDefault() {
        full.defaultPrevented = true;
      },
      stopPropagation() {},
      ...ev,
    };
    for (const fn of this.listeners.get(type) ?? []) {
      if (typeof fn === 'function') fn(full as unknown as Event);
      else fn.handleEvent(full as unknown as Event);
    }
    return full;
  }
}

class StubClassList {
  private set = new Set<string>();
  add(...tokens: string[]): void {
    for (const tok of tokens) this.set.add(tok);
  }
  remove(...tokens: string[]): void {
    for (const tok of tokens) this.set.delete(tok);
  }
  toggle(token: string, force?: boolean): boolean {
    const next = force ?? !this.set.has(token);
    if (next) this.set.add(token);
    else this.set.delete(token);
    return next;
  }
  contains(token: string): boolean {
    return this.set.has(token);
  }
}

class StubElement extends StubEventTarget {
  tagName: string;
  children: StubElement[] = [];
  parentNode: StubElement | null = null;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  classList = new StubClassList();
  private _className = '';
  private _text = '';
  value = '';
  type = '';
  placeholder = '';
  maxLength = 0;
  disabled = false;
  innerHTML = '';

  constructor(tagName: string) {
    super();
    this.tagName = tagName.toUpperCase();
  }
  get className(): string {
    return this._className;
  }
  set className(v: string) {
    this._className = v;
    for (const tok of v.split(/\s+/).filter(Boolean)) this.classList.add(tok);
  }
  get textContent(): string {
    if (this.children.length === 0) return this._text;
    return this._text + this.children.map((c) => c.textContent).join('');
  }
  set textContent(v: string) {
    this._text = String(v ?? '');
    if (this.children.length > 0) {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
    }
  }
  setAttribute(k: string, v: string): void {
    this.attributes.set(k, v);
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this.dataset[camel] = v;
    }
  }
  getAttribute(k: string): string | null {
    return this.attributes.get(k) ?? null;
  }
  appendChild(child: StubElement): StubElement {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  append(...nodes: Array<StubElement | string>): void {
    for (const n of nodes) {
      if (typeof n === 'string') {
        this._text += n;
      } else {
        this.appendChild(n);
      }
    }
  }
  replaceChildren(...nodes: StubElement[]): void {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this._text = '';
    for (const n of nodes) this.appendChild(n);
  }
  remove(): void {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }
  focus(): void {}
  click(): void {
    this.dispatch('click');
  }
  querySelector(selector: string): StubElement | null {
    const hits = this.querySelectorAll(selector);
    return hits[0] ?? null;
  }
  querySelectorAll(selector: string): StubElement[] {
    const exactId = selector.match(/^\[data-testid="([^"]+)"\]$/);
    const results: StubElement[] = [];
    const visit = (node: StubElement): void => {
      if (exactId && node.dataset.testid === exactId[1]) results.push(node);
      else if (selector === 'tr' && node.tagName === 'TR') results.push(node);
      for (const ch of node.children) visit(ch);
    };
    visit(this);
    return results;
  }
}

const dummyUiAudio: UiAudioController = {
  unlockAndSync: vi.fn(),
  syncVolumes: vi.fn(),
  playClick: vi.fn(),
  playHover: vi.fn(),
  playCountdownStep: vi.fn(),
  dispose: vi.fn(),
};

function installDomEnv() {
  const prevWin = (globalThis as { window?: unknown }).window;
  const prevDoc = (globalThis as { document?: unknown }).document;
  const winStub = Object.assign(new StubEventTarget(), {
    location: { search: '' },
  });
  const docStub = Object.assign(new StubEventTarget(), {
    hidden: false,
    createElement: (tag: string) => new StubElement(tag),
    createElementNS: (_ns: string, tag: string) => new StubElement(tag),
  });
  (globalThis as { window?: unknown }).window = winStub;
  (globalThis as { document?: unknown }).document = docStub;

  return {
    root: new StubElement('div'),
    restore: () => {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
      if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = prevDoc;
    },
  };
}

describe('14d: UI Sảnh / Phòng chờ / Bảng kết quả Thế Lực Chiến Online', () => {
  let restoreDom: (() => void) | null = null;

  afterEach(() => {
    restoreDom?.();
    restoreDom = null;
  });

  it('OnlineLobbyScreen: chọn chế độ Thế Lực Chiến ẩn số ván, hiện huy hiệu chế độ + quân số mỗi phe', () => {
    const env = installDomEnv();
    restoreDom = env.restore;
    const onCreate = vi.fn();
    const screen = createOnlineLobbyScreen({
      uiAudio: dummyUiAudio,
      nick: 'Tester',
      serverUrl: 'ws://localhost:8787',
      onCreate,
      onJoin: vi.fn(),
      onRefresh: vi.fn(),
      onBack: vi.fn(),
    });
    screen.mount(env.root as unknown as HTMLElement);

    const el = env.root;
    el.querySelector('[data-testid="btn-create-room"]')!.click();

    const modeLoiDai = el.querySelector('[data-testid="create-mode-loiDai"]')!;
    const modeTlc = el.querySelector('[data-testid="create-mode-theLucChien"]')!;
    expect(modeLoiDai).toBeTruthy();
    expect(modeTlc).toBeTruthy();
    expect(el.querySelector('[data-testid="create-tlc-hint"]')!.style.display).toBe('none');

    modeTlc.click();
    expect(el.querySelector('[data-testid="create-tlc-hint"]')!.style.display).not.toBe('none');

    const nameInput = el.querySelector('[data-testid="create-name"]')!;
    nameInput.value = 'Chiến trường 18v18';
    el.querySelector('[data-testid="create-submit"]')!.click();

    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onCreate).toHaveBeenCalledWith('Chiến trường 18v18', '', 1, 'theLucChien');

    const rooms: LobbyRoomSummary[] = [
      { id: 'rLd', name: 'Phòng Lôi Đài', size: 5, humans: 2, slots: 10, fighters: [2, 1], locked: false, stage: 'waiting' },
      { id: 'rTlc', name: 'Phòng TLC', mode: 'theLucChien', size: 18, humans: 3, slots: 36, fighters: [2, 1], locked: false, stage: 'waiting' },
      { id: 'rTlc6', name: 'Phòng TLC 6', mode: 'theLucChien', size: 6, humans: 3, slots: 12, fighters: [2, 1], locked: false, stage: 'waiting' },
    ];
    screen.setRooms(rooms);

    const badgeLd = el.querySelector('[data-testid="room-mode-rLd"]')!;
    const badgeTlc = el.querySelector('[data-testid="room-mode-rTlc"]')!;
    const rowTlc = el.querySelector('[data-testid="room-row-rTlc"]')!;
    const rowTlc6 = el.querySelector('[data-testid="room-row-rTlc6"]')!;
    expect(badgeLd.textContent).toBe(t('online.modeLoiDai'));
    expect(badgeTlc.textContent).toBe(t('online.modeTheLucChien'));
    expect(rowTlc.textContent).toContain('2/18');
    expect(rowTlc.textContent).toContain('1/18');
    expect(rowTlc6.textContent).toContain('2/6');
    expect(rowTlc6.textContent).toContain('1/6');

    screen.unmount();
  });

  it('OnlineRoomScreen: phòng TLC hiện 18v18 tự động thêm máy và ẩn nút thêm bot thủ công; chủ phòng đổi thể thức & quân số N=6', () => {
    const env = installDomEnv();
    restoreDom = env.restore;
    const onSetMode = vi.fn();
    const screen = createOnlineRoomScreen({
      uiAudio: dummyUiAudio,
      onSwitchTeam: vi.fn(),
      onReady: vi.fn(),
      onCharacter: vi.fn(),
      onAddBot: vi.fn(),
      onRemoveBot: vi.fn(),
      onKick: vi.fn(),
      onSetMode,
      onStart: vi.fn(),
      onLeave: vi.fn(),
    });
    screen.mount(env.root as unknown as HTMLElement);

    const tlcRoom: LobbyRoomView = {
      id: 'tlc1',
      name: 'ChienTruong',
      mode: 'theLucChien',
      size: 18,
      rounds: 1,
      locked: false,
      stage: 'waiting',
      isHost: true,
      mySlot: 0,
      canStart: true,
      slots: Array.from({ length: 36 }, (_, idx) => ({
        slot: idx,
        team: (idx < 18 ? 0 : 1) as 0 | 1,
        kind: idx === 0 ? ('human' as const) : ('empty' as const),
        name: idx === 0 ? 'Host' : '',
        diff: null,
        ready: idx === 0,
        connected: true,
        onSummary: false,
        isHost: idx === 0,
        char: 'thietThuong',
      })),
    };
    screen.setRoom(tlcRoom);

    const el = env.root;
    expect(el.querySelector('[data-testid="room-meta"]')!.textContent).toContain(t('online.modeTheLucChien'));
    expect(el.querySelector('[data-testid="team-0-auto-bots"]')!.textContent).toBe(t('online.tlcAutoBots', { n: 17 }));
    expect(el.querySelector('[data-testid="team-1-auto-bots"]')!.textContent).toBe(t('online.tlcAutoBots', { n: 18 }));
    expect(el.querySelector('[data-testid="team-0-add-bot"]')).toBeNull();
    expect(el.querySelector('[data-testid="team-1-add-bot"]')).toBeNull();
    expect(el.querySelector('[data-testid="btn-start-online"]')!.disabled).toBe(false);
    expect(el.querySelector('[data-testid="room-tlc-size-wrap"]')!.style.display).not.toBe('none');
    const sizeSelect = el.querySelector('[data-testid="room-tlc-size"]')!;
    expect(sizeSelect.value).toBe('18');
    sizeSelect.value = '6';
    sizeSelect.dispatch('change');
    expect(onSetMode).toHaveBeenCalledWith('theLucChien', 6);

    // Chuyển sang phòng TLC N=6 có 2 người Xanh: "+ k máy tự động" đúng theo 6 và option <2 bị khoá
    const tlc6Room: LobbyRoomView = {
      ...tlcRoom,
      size: 6,
      slots: Array.from({ length: 12 }, (_, idx) => ({
        slot: idx,
        team: (idx < 6 ? 0 : 1) as 0 | 1,
        kind: idx < 2 ? ('human' as const) : ('empty' as const),
        name: idx < 2 ? `P${idx}` : '',
        diff: null,
        ready: false,
        connected: true,
        onSummary: false,
        isHost: idx === 0,
        char: 'thietThuong',
      })),
    };
    screen.setRoom(tlc6Room);
    expect(el.querySelector('[data-testid="room-meta"]')!.textContent).toContain('6v6');
    expect(el.querySelector('[data-testid="team-0-auto-bots"]')!.textContent).toBe(t('online.tlcAutoBots', { n: 4 }));
    expect(el.querySelector('[data-testid="team-1-auto-bots"]')!.textContent).toBe(t('online.tlcAutoBots', { n: 6 }));
    expect(sizeSelect.children[0]!.disabled).toBe(true); // 1v1 khoá vì Xanh đang có 2 người
    expect(sizeSelect.children[1]!.disabled).toBe(false); // 2v2 hợp lệ

    // Chủ phòng bấm chuyển sang Lôi đài
    el.querySelector('[data-testid="room-mode-loiDai"]')!.click();
    expect(onSetMode).toHaveBeenCalledWith('loiDai');

    // Chuyển sang Lôi đài 5v5: nút thêm bot thủ công xuất hiện bình thường, ô quân số TLC ẩn đi
    const ldRoom: LobbyRoomView = {
      id: 'ld1',
      name: 'LoiDai',
      mode: 'loiDai',
      size: 5,
      rounds: 3,
      locked: false,
      stage: 'waiting',
      isHost: false,
      mySlot: 1,
      canStart: false,
      slots: Array.from({ length: 10 }, (_, idx) => ({
        slot: idx,
        team: (idx < 5 ? 0 : 1) as 0 | 1,
        kind: idx === 0 ? ('human' as const) : ('empty' as const),
        name: idx === 0 ? 'Host' : '',
        diff: null,
        ready: false,
        connected: true,
        onSummary: false,
        isHost: idx === 0,
        char: 'thietThuong',
      })),
    };
    screen.setRoom(ldRoom);
    expect(el.querySelector('[data-testid="team-0-auto-bots"]')).toBeNull();
    expect(el.querySelector('[data-testid="team-0-add-bot"]')).toBeNull(); // guest không thấy nút +
    expect(el.querySelector('[data-testid="room-tlc-size-wrap"]')!.style.display).toBe('none');
    expect(el.querySelector('[data-testid="room-mode-loiDai"]')!.disabled).toBe(true);
    expect(el.querySelector('[data-testid="room-mode-theLucChien"]')!.disabled).toBe(true);

    screen.setRoom({ ...ldRoom, isHost: true, mySlot: 0 });
    expect(el.querySelector('[data-testid="team-0-add-bot"]')).toBeTruthy();
    expect(el.querySelector('[data-testid="team-1-add-bot"]')).toBeTruthy();
    expect(el.querySelector('[data-testid="room-mode-theLucChien"]')!.disabled).toBe(false);

    screen.unmount();
  });

  it('ScoreboardScreen: hiển thị bảng xếp hạng TLC + nút Trở lại gọi callback về phòng', () => {
    const env = installDomEnv();
    restoreDom = env.restore;
    const onBack = vi.fn();

    const summary: MatchResultSummary = {
      mode: 'theLucChien',
      winner: 0,
      winnerTeam: 0,
      localFighterId: 0,
      roundsPlayed: 1,
      playerVariant: 'azure',
      opponentVariant: 'crimson',
      scores: [140, 110],
      stats: [emptyFighterStats(), emptyFighterStats()],
      participants: [
        {
          id: 0,
          name: 'XanhA',
          teamId: 0,
          characterId: 'thietThuong',
          tier: 'human',
          kills: 3,
          deaths: 1,
          damage: 1800,
          bestKep: 0,
          contribution: 75,
        },
        {
          id: 18,
          name: 'DoBoss',
          teamId: 1,
          characterId: 'daoKhach',
          tier: 'superHard',
          kills: 2,
          deaths: 2,
          damage: 2200,
          bestKep: 1,
          contribution: 20,
        },
      ],
    };

    const sb = createScoreboardScreen({
      summary,
      uiAudio: dummyUiAudio,
      onBack,
    });
    sb.mount(env.root as unknown as HTMLElement);

    const el = env.root;
    expect(el.querySelector('[data-testid="score-banner"]')!.textContent).toBe(t('tlc.winBlue'));
    const dual = el.querySelector('[data-testid="tlc-leaderboard"]')!;
    expect(dual.children[0]!.dataset.testid).toBe('tlc-leaderboard-panel-blue');
    expect(dual.children[1]!.dataset.testid).toBe('tlc-leaderboard-panel-red');
    expect(el.querySelector('[data-testid="tlc-score-blue"]')!.textContent).toContain('140');
    expect(el.querySelector('[data-testid="tlc-score-red"]')!.textContent).toContain('110');
    const blueTable = el.querySelector('[data-testid="tlc-leaderboard-table-blue"]')!;
    const redTable = el.querySelector('[data-testid="tlc-leaderboard-table-red"]')!;
    expect(blueTable.textContent).toContain('XanhA');
    expect(blueTable.textContent).not.toContain('DoBoss');
    expect(redTable.textContent).toContain('DoBoss');
    expect(redTable.textContent).not.toContain('XanhA');

    const backBtn = el.querySelector('[data-testid="btn-score-back"]')!;
    expect(backBtn.textContent).toBe(t('score.back'));
    backBtn.click();
    expect(onBack).toHaveBeenCalledTimes(1);
    sb.unmount();
  });
});
