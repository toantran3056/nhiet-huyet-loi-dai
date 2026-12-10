/** Customizable 2-row hotbar: pure layout logic (no DOM) shared by the HUD and the input layer. */
import { getCharacter } from '../sim/characters';

export const HOTBAR_STORAGE_KEY = 'hkghpvp.hotbar.v1';
export const HP_POTION_ACTION = 'hpPotion';

/** Top row F1..F10, bottom row 1..9,0 (ids `d1`..`d9`,`d0`). */
export const FKEY_SLOTS: readonly string[] = Array.from({ length: 10 }, (_, i) => `f${i + 1}`);
export const NUM_SLOTS: readonly string[] = [...Array.from({ length: 9 }, (_, i) => `d${i + 1}`), 'd0'];
export const ALL_SLOTS: readonly string[] = [...FKEY_SLOTS, ...NUM_SLOTS];

/** slotId -> action (skill id or HP_POTION_ACTION), null = empty. */
export type HotbarLayout = Record<string, string | null>;

export function slotLabel(slot: string): string {
  return slot.startsWith('f') ? slot.toUpperCase() : slot.slice(1);
}

export function defaultLayout(characterId: string | null | undefined): HotbarLayout {
  const layout: HotbarLayout = {};
  for (const s of ALL_SLOTS) layout[s] = null;
  const skills = getCharacter(characterId).skills;
  for (let i = 0; i < skills.length && i < FKEY_SLOTS.length; i += 1) layout[FKEY_SLOTS[i]!] = skills[i] ?? null;
  layout.d1 = HP_POTION_ACTION;
  return layout;
}

/** Swap two slots (moves into an empty slot when the target is empty). Returns a new layout. */
export function swapSlots(layout: HotbarLayout, a: string, b: string): HotbarLayout {
  const next = { ...layout };
  next[a] = layout[b] ?? null;
  next[b] = layout[a] ?? null;
  return next;
}

/** Slot for a keyboard event (F1..F10, Digit0-9 / Numpad0-9), or null. */
export function slotForKey(e: { key: string; code?: string }): string | null {
  const f = /^F(10|[1-9])$/.exec(e.key);
  if (f) return `f${f[1]}`;
  const d = /^(?:Digit|Numpad)([0-9])$/.exec(e.code ?? '');
  if (d) return `d${d[1]}`;
  if (/^[0-9]$/.test(e.key)) return `d${e.key}`;
  return null;
}

export function actionForSlot(layout: HotbarLayout, slot: string): string | null {
  return layout[slot] ?? null;
}

/** Drop unknown slots / non-string values, fill missing slots with null. */
function sanitize(raw: unknown, characterId: string): HotbarLayout {
  const base = defaultLayout(characterId);
  if (!raw || typeof raw !== 'object') return base;
  const out: HotbarLayout = {};
  for (const s of ALL_SLOTS) {
    const v = (raw as Record<string, unknown>)[s];
    out[s] = typeof v === 'string' ? v : null;
  }
  // 16f: layouts saved before F5 Kinh Công existed get it in the empty F5 slot.
  if (getCharacter(characterId).skills.includes('kinhCong') && out.f5 === null && !ALL_SLOTS.some((s) => out[s] === 'kinhCong')) {
    out.f5 = 'kinhCong';
  }
  return out;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface HotbarStore {
  get(characterId: string | null | undefined): HotbarLayout;
  set(characterId: string | null | undefined, layout: HotbarLayout): void;
  reset(characterId: string | null | undefined): HotbarLayout;
}

export function createHotbarStore(storage: StorageLike | null): HotbarStore {
  const cache = new Map<string, HotbarLayout>();
  const readAll = (): Record<string, unknown> => {
    try {
      const raw = storage?.getItem(HOTBAR_STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  };
  const writeAll = (m: Record<string, unknown>): void => {
    try {
      storage?.setItem(HOTBAR_STORAGE_KEY, JSON.stringify(m));
    } catch {
      /* ignore quota / privacy errors */
    }
  };
  const idOf = (c: string | null | undefined): string => getCharacter(c).id;
  return {
    get(characterId) {
      const id = idOf(characterId);
      let l = cache.get(id);
      if (!l) {
        const all = readAll();
        l = id in all ? sanitize(all[id], id) : defaultLayout(id);
        cache.set(id, l);
      }
      return l;
    },
    set(characterId, layout) {
      const id = idOf(characterId);
      cache.set(id, { ...layout });
      const all = readAll();
      all[id] = layout;
      writeAll(all);
    },
    reset(characterId) {
      const id = idOf(characterId);
      const l = defaultLayout(id);
      cache.set(id, l);
      const all = readAll();
      delete all[id];
      writeAll(all);
      return l;
    },
  };
}

let shared: HotbarStore | null = null;
/** App-wide store backed by localStorage (in-memory only when unavailable). */
export function getHotbarStore(): HotbarStore {
  if (!shared) {
    let storage: StorageLike | null = null;
    try {
      storage = typeof localStorage !== 'undefined' ? localStorage : null;
    } catch {
      storage = null;
    }
    shared = createHotbarStore(storage);
  }
  return shared;
}
