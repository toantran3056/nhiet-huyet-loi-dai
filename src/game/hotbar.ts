/** Customizable 2-row hotbar: pure layout logic (no DOM) shared by the HUD and the input layer. */
import { getCharacter } from '../sim/characters';

export const HOTBAR_STORAGE_KEY = 'hkghpvp.hotbar.v1';
export const HP_POTION_ACTION = 'hpPotion';
/** 26b Tam Lộ: Mắt canh (vision ward) hotbar entry; same as key J. */
export const WARD_ACTION = 'ward';

/** Hotbar layouts are saved per mode: Tam Lộ has its own (potion = Bình Kim Sang, plus the ward). */
export type HotbarMode = 'tamLo' | null | undefined;

/** Top row F1..F10, bottom row 1..9,0 (ids `d1`..`d9`,`d0`). */
export const FKEY_SLOTS: readonly string[] = Array.from({ length: 10 }, (_, i) => `f${i + 1}`);
export const NUM_SLOTS: readonly string[] = [...Array.from({ length: 9 }, (_, i) => `d${i + 1}`), 'd0'];
export const ALL_SLOTS: readonly string[] = [...FKEY_SLOTS, ...NUM_SLOTS];

/** slotId -> action (skill id or HP_POTION_ACTION), null = empty. */
export type HotbarLayout = Record<string, string | null>;

export function slotLabel(slot: string): string {
  return slot.startsWith('f') ? slot.toUpperCase() : slot.slice(1);
}

export function defaultLayout(characterId: string | null | undefined, mode?: HotbarMode): HotbarLayout {
  const layout: HotbarLayout = {};
  for (const s of ALL_SLOTS) layout[s] = null;
  const skills = getCharacter(characterId).skills;
  for (let i = 0; i < skills.length && i < FKEY_SLOTS.length; i += 1) layout[FKEY_SLOTS[i]!] = skills[i] ?? null;
  layout.d1 = HP_POTION_ACTION;
  // 26b: Tam Lộ also gets the Mắt canh in the next free slot (key 2; J works everywhere).
  if (mode === 'tamLo') layout.d2 = WARD_ACTION;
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

export type HotbarKeyAction =
  | { readonly kind: 'potion' }
  | { readonly kind: 'ward' }
  | { readonly kind: 'skill'; readonly skillId: string };

/** 26b: J = Mắt canh in Tam Lộ. */
export function isWardKey(e: { key: string; code?: string }): boolean {
  return e.code === 'KeyJ' || (!e.code && (e.key === 'j' || e.key === 'J'));
}

/**
 * What a key press does through the hotbar: J (Tam Lộ) = ward; F1–F10 / 1–0 = the slot's action.
 * (H for the potion stays in the Tam Lộ item bar's key handler.)
 */
export function resolveHotbarKey(e: { key: string; code?: string }, layout: HotbarLayout, mode?: HotbarMode): HotbarKeyAction | null {
  if (mode === 'tamLo' && isWardKey(e)) return { kind: 'ward' };
  const slot = slotForKey(e);
  if (!slot) return null;
  const action = actionForSlot(layout, slot);
  if (action === HP_POTION_ACTION) return { kind: 'potion' };
  if (action === WARD_ACTION) return mode === 'tamLo' ? { kind: 'ward' } : null;
  return action ? { kind: 'skill', skillId: action } : null;
}

/** Drop unknown slots / non-string values, fill missing slots with null. */
function sanitize(raw: unknown, characterId: string, mode?: HotbarMode): HotbarLayout {
  const base = defaultLayout(characterId, mode);
  if (!raw || typeof raw !== 'object') return base;
  const out: HotbarLayout = {};
  for (const s of ALL_SLOTS) {
    const v = (raw as Record<string, unknown>)[s];
    out[s] = typeof v === 'string' && (v !== WARD_ACTION || mode === 'tamLo') ? v : null;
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
  get(characterId: string | null | undefined, mode?: HotbarMode): HotbarLayout;
  set(characterId: string | null | undefined, layout: HotbarLayout, mode?: HotbarMode): void;
  reset(characterId: string | null | undefined, mode?: HotbarMode): HotbarLayout;
}

/** Storage key inside the saved map: `<characterId>` for the classic modes, `tamLo:<characterId>` for Tam Lộ. */
export function hotbarKeyFor(characterId: string | null | undefined, mode?: HotbarMode): string {
  const id = getCharacter(characterId).id;
  return mode === 'tamLo' ? `tamLo:${id}` : id;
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
    get(characterId, mode) {
      const id = idOf(characterId);
      const key = hotbarKeyFor(id, mode);
      let l = cache.get(key);
      if (!l) {
        const all = readAll();
        l = key in all ? sanitize(all[key], id, mode) : defaultLayout(id, mode);
        cache.set(key, l);
      }
      return l;
    },
    set(characterId, layout, mode) {
      const key = hotbarKeyFor(characterId, mode);
      cache.set(key, { ...layout });
      const all = readAll();
      all[key] = layout;
      writeAll(all);
    },
    reset(characterId, mode) {
      const id = idOf(characterId);
      const key = hotbarKeyFor(id, mode);
      const l = defaultLayout(id, mode);
      cache.set(key, l);
      const all = readAll();
      delete all[key];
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
