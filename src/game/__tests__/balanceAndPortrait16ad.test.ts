import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createAudioEngine } from '../../audio';
import { t } from '../../i18n';
import {
  clearCharacterPortraitCache,
  getCachedCharacterPortrait,
  renderCharacterFullBodyPortrait,
  renderCharacterPortrait,
} from '../../render/character/portrait';
import { DEFAULT_CONFIG, createWorld, resolveConfig } from '../../sim';
import { createSelectScreen, createSettingsModal, createUiAudioController } from '../../ui';
import {
  BALANCE_STORAGE_KEY,
  getBalanceSetting,
  onBalanceSettingChange,
  setBalanceSetting,
} from '../balanceSettings';
import { DEFAULT_MATCH_CONFIG } from '../flow';
import { createSettingsStore } from '../settings';

class StubNode {
  tagName: string;
  children: StubNode[] = [];
  parentNode: StubNode | null = null;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  className = '';
  textContent = '';
  type = '';
  min = '';
  max = '';
  step = '';
  value = '';
  checked = false;
  disabled = false;
  listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
  }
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
  setAttribute(k: string, v: string): void {
    this.attributes.set(k, v);
  }
  appendChild(ch: StubNode): StubNode {
    ch.parentNode = this;
    this.children.push(ch);
    return ch;
  }
  append(...nodes: StubNode[]): void {
    for (const n of nodes) this.appendChild(n);
  }
  replaceChildren(...nodes: StubNode[]): void {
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
  querySelector(selector: string): StubNode | null {
    const m = selector.match(/^\[data-testid="([^"]+)"\]$/);
    if (!m) return null;
    const visit = (n: StubNode): StubNode | null => {
      if (n.dataset.testid === m[1]) return n;
      for (const ch of n.children) {
        const hit = visit(ch);
        if (hit) return hit;
      }
      return null;
    };
    return visit(this);
  }
}

function installDom() {
  const prevWin = (globalThis as { window?: unknown }).window;
  const prevDoc = (globalThis as { document?: unknown }).document;
  (globalThis as { window?: unknown }).window = {
    location: { search: '' },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  (globalThis as { document?: unknown }).document = {
    hidden: false,
    createElement: (tag: string) => new StubNode(tag),
    createElementNS: (_ns: string, tag: string) => new StubNode(tag),
  };
  return () => {
    if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = prevWin;
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = prevDoc;
  };
}

function makeSilentUiAudio() {
  const mem = new Map<string, string>();
  const storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
  };
  const audio = createAudioEngine({
    createContext: () => null,
    storage,
    fetcher: vi.fn(async () => new Response(null, { status: 404 })),
  });
  const settingsStore = createSettingsStore(storage);
  const uiAudio = createUiAudioController(audio, settingsStore);
  return {
    settingsStore,
    uiAudio,
    dispose: () => {
      uiAudio.dispose();
      audio.dispose();
    },
  };
}

describe('16ad: balance v2 everywhere, hidden v1 selectors, and portrait WebGL safety', () => {
  let restoreDom: (() => void) | null = null;
  const prevStorage = (globalThis as { localStorage?: unknown }).localStorage;

  afterEach(() => {
    restoreDom?.();
    restoreDom = null;
    if (prevStorage === undefined) delete (globalThis as { localStorage?: unknown }).localStorage;
    else (globalThis as { localStorage?: unknown }).localStorage = prevStorage;
    clearCharacterPortraitCache();
    vi.restoreAllMocks();
  });

  it('(a) getBalanceSetting() always returns v2 even when localStorage contains v1 or setBalanceSetting(v1) is called', () => {
    const store = new Map<string, string>([[BALANCE_STORAGE_KEY, 'v1']]);
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };

    expect(BALANCE_STORAGE_KEY).toBe('hkghpvp.balance.v1');
    expect(getBalanceSetting()).toBe('v2');

    const unsub = onBalanceSettingChange(() => {});
    setBalanceSetting('v1');
    expect(getBalanceSetting()).toBe('v2');
    unsub();

    // Sim defaults stay untouched at v1 for existing sim tests
    expect(DEFAULT_CONFIG.balance).toBe('v1');
    expect(resolveConfig().balance).toBe('v1');
    expect(createWorld({ seed: 7, fighters: [{ id: 0 }, { id: 1 }] }).config.balance).toBe('v1');
  });

  it('SettingsModal hides the old Bộ thông số selector and offline SelectScreen displays v2 character text', () => {
    restoreDom = installDom();
    const { settingsStore, uiAudio, dispose } = makeSilentUiAudio();

    const modalHost = new StubNode('div');
    const modal = createSettingsModal({
      settingsStore,
      uiAudio,
      onClose: () => {},
    });
    modal.mount(modalHost as unknown as HTMLElement);
    expect(modalHost.querySelector('[data-testid="balance-v1"]')).toBeNull();
    expect(modalHost.querySelector('[data-testid="balance-v2"]')).toBeNull();
    modal.unmount();

    const selectHost = new StubNode('div');
    const select = createSelectScreen({
      initialConfig: DEFAULT_MATCH_CONFIG,
      uiAudio,
      onConfigChange: () => {},
      onPreviewSkill: () => {},
      onBack: () => {},
      onEnterMatch: () => {},
    });
    select.mount(selectHost as unknown as HTMLElement);
    const collectText = (n: StubNode): string => [n.textContent, ...n.children.map(collectText)].join(' ');
    expect(collectText(selectHost)).toContain(t('charinfo.v2.thietThuong.desc'));
    select.unmount();

    dispose();
  });

  it('portrait fullBody mode returns null without console errors when WebGL is unavailable', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fakeRendererNull = {
      getContext: () => null,
    } as unknown as THREE.WebGLRenderer;
    const fakeRendererThrow = {
      getContext: () => {
        throw new Error('no webgl');
      },
    } as unknown as THREE.WebGLRenderer;

    expect(await renderCharacterFullBodyPortrait(null, 'thietThuong', 'azure')).toBeNull();
    expect(await renderCharacterFullBodyPortrait(fakeRendererNull, 'thietThuong', 'azure')).toBeNull();
    expect(await renderCharacterFullBodyPortrait(fakeRendererThrow, 'kiemKhach', 'crimson')).toBeNull();

    // Missing document / renderer in renderCharacterPortrait also returns null quietly
    const fakeModel = { characterId: 'thietThuong', variant: 'azure' } as never;
    const fakeCtrl = {} as never;
    expect(renderCharacterPortrait(fakeRendererNull, fakeModel, fakeCtrl, { mode: 'fullBody' })).toBeNull();
    expect(getCachedCharacterPortrait('azure', 'thietThuong', 'fullBody')).toBeNull();
    expect(errSpy).not.toHaveBeenCalled();
  });

  it('renderCharacterPortrait fullBody mode uses larger 360x440 transparent target and separate cache per characterId:variant', () => {
    const prevDoc = (globalThis as { document?: unknown }).document;
    const prevWin = (globalThis as { window?: unknown }).window;
    const canvases: Array<{ width: number; height: number; pixels?: Uint8ClampedArray }> = [];
    (globalThis as { window?: unknown }).window = { location: { search: '' } };
    (globalThis as { document?: unknown }).document = {
      createElement: (tag: string) => {
        if (tag === 'canvas') {
          const rec: { width: number; height: number; pixels?: Uint8ClampedArray } = { width: 0, height: 0 };
          canvases.push(rec);
          return {
            set width(v: number) {
              rec.width = v;
            },
            get width() {
              return rec.width;
            },
            set height(v: number) {
              rec.height = v;
            },
            get height() {
              return rec.height;
            },
            getContext: () => ({
              createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
              putImageData: (img: { data: Uint8ClampedArray }) => {
                rec.pixels = img.data;
              },
            }),
            toDataURL: () => `data:image/png;base64,${rec.width}x${rec.height}`,
          };
        }
        return new StubNode(tag);
      },
    };

    try {
      const clearCalls: Array<{ alpha: number }> = [];
      const renderFn = vi.fn();
      const fakeRenderer = {
        getContext: () => ({ isContextLost: () => false }),
        getRenderTarget: () => null,
        getClearAlpha: () => 1,
        getClearColor: (c: THREE.Color) => c.setHex(0),
        setRenderTarget: vi.fn(),
        setClearColor: (_c: unknown, a = 1) => clearCalls.push({ alpha: a }),
        clear: vi.fn(),
        render: renderFn,
        readRenderTargetPixels: (_rt: unknown, _x: number, _y: number, w: number, h: number, buf: Uint8Array) => {
          // Leave pixel (0,0) transparent (alpha 0) and center pixel opaque
          const mid = (Math.floor(h / 2) * w + Math.floor(w / 2)) * 4;
          buf[mid] = 200;
          buf[mid + 1] = 150;
          buf[mid + 2] = 100;
          buf[mid + 3] = 255;
        },
        shadowMap: { enabled: true },
        toneMapping: THREE.NoToneMapping,
      } as unknown as THREE.WebGLRenderer;

      const group = new THREE.Group();
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.8, 0.4), new THREE.MeshBasicMaterial());
      mesh.position.y = 0.9;
      group.add(mesh);
      const model = { group, characterId: 'kiemKhach', variant: 'crimson' } as never;
      const ctrl = {
        currentAnim: 'idle',
        currentTick: 0,
        isPaused: false,
        play: vi.fn(),
        setPaused: vi.fn(),
      } as never;

      const fullUrl = renderCharacterPortrait(fakeRenderer, model, ctrl, { mode: 'fullBody' });
      const faceUrl = renderCharacterPortrait(fakeRenderer, model, ctrl, { mode: 'face' });

      expect(fullUrl).toBe('data:image/png;base64,360x440');
      expect(faceUrl).toBe('data:image/png;base64,192x192');
      expect(getCachedCharacterPortrait('crimson', 'kiemKhach', 'fullBody')).toBe(fullUrl);
      expect(getCachedCharacterPortrait('crimson', 'kiemKhach', 'face')).toBe(faceUrl);
      expect(clearCalls[0]?.alpha).toBe(0);
      expect(canvases[0]?.pixels?.[3]).toBe(0);
      expect(renderFn).toHaveBeenCalledTimes(2);

      // Cached fullBody call does not re-render
      expect(renderCharacterPortrait(fakeRenderer, model, ctrl, { mode: 'fullBody' })).toBe(fullUrl);
      expect(renderFn).toHaveBeenCalledTimes(2);
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
      if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = prevDoc;
    }
  });
});
