/** Customizable 2-row hotbar: pure layout logic (no DOM) shared by the HUD and the input layer. */
import { getCharacter } from '../sim/characters';

export const HOTBAR_STORAGE_KEY = 'hkghpvp.hotbar.v1';
export const HP_POTION_ACTION = 'hpPotion';
/** 26b Tam Lộ: Mắt canh (vision ward) hotbar entry; same as key J. */
export const WARD_ACTION = 'ward';
/** 70 Tam Lộ: 2 chosen sub-skill hotbar actions (default F6 / F7, fixed keys F / G). */
export const SUB_SKILL_0_ACTION = 'sub0';
export const SUB_SKILL_1_ACTION = 'sub1';
export const SUB_SKILL_ACTIONS = [SUB_SKILL_0_ACTION, SUB_SKILL_1_ACTION] as const;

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
  const skills = getCharacter(characterId, undefined, mode ?? undefined).skills;
  for (let i = 0; i < skills.length && i < FKEY_SLOTS.length; i += 1) layout[FKEY_SLOTS[i]!] = skills[i] ?? null;
  layout.d1 = HP_POTION_ACTION;
  // 26b: Tam Lộ also gets the Mắt canh in the next free slot (key 2; J works everywhere).
  // 70: Tam Lộ gets the 2 sub-skills in F6 and F7 (draggable; fixed keys F and G also work).
  if (mode === 'tamLo') {
    layout.d2 = WARD_ACTION;
    layout.f6 = SUB_SKILL_0_ACTION;
    layout.f7 = SUB_SKILL_1_ACTION;
  }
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
  | { readonly kind: 'subSkill'; readonly slot: 0 | 1 }
  | { readonly kind: 'skill'; readonly skillId: string };

/** 26b: J = Mắt canh in Tam Lộ. */
export function isWardKey(e: { key: string; code?: string }): boolean {
  return e.code === 'KeyJ' || (!e.code && (e.key === 'j' || e.key === 'J'));
}

/** 70: Fixed keys F (slot 0) and G (slot 1) for Tam Lộ sub-skills. */
export function subSkillFixedSlotForKey(e: { key: string; code?: string }): 0 | 1 | null {
  if (e.code === 'KeyF' || (!e.code && (e.key === 'f' || e.key === 'F'))) return 0;
  if (e.code === 'KeyG' || (!e.code && (e.key === 'g' || e.key === 'G'))) return 1;
  return null;
}

/**
 * What a key press does through the hotbar: J (Tam Lộ) = ward; F/G (Tam Lộ) = sub-skills 1/2;
 * F1–F10 / 1–0 = the slot's action. (H for the potion stays in the Tam Lộ item bar's key handler.)
 */
export function resolveHotbarKey(e: { key: string; code?: string }, layout: HotbarLayout, mode?: HotbarMode): HotbarKeyAction | null {
  if (mode === 'tamLo' && isWardKey(e)) return { kind: 'ward' };
  if (mode === 'tamLo') {
    const fixedSub = subSkillFixedSlotForKey(e);
    if (fixedSub !== null) return { kind: 'subSkill', slot: fixedSub };
  }
  const slot = slotForKey(e);
  if (!slot) return null;
  const action = actionForSlot(layout, slot);
  if (action === HP_POTION_ACTION) return { kind: 'potion' };
  if (action === WARD_ACTION) return mode === 'tamLo' ? { kind: 'ward' } : null;
  if (action === SUB_SKILL_0_ACTION) return mode === 'tamLo' ? { kind: 'subSkill', slot: 0 } : null;
  if (action === SUB_SKILL_1_ACTION) return mode === 'tamLo' ? { kind: 'subSkill', slot: 1 } : null;
  return action ? { kind: 'skill', skillId: action } : null;
}

/** Drop unknown slots / non-string values, fill missing slots with null. */
function sanitize(raw: unknown, characterId: string, mode?: HotbarMode): HotbarLayout {
  const base = defaultLayout(characterId, mode);
  if (!raw || typeof raw !== 'object') return base;
  const out: HotbarLayout = {};
  for (const s of ALL_SLOTS) {
    const v = (raw as Record<string, unknown>)[s];
    const isTamLoOnly =
      v === WARD_ACTION ||
      v === SUB_SKILL_0_ACTION ||
      v === SUB_SKILL_1_ACTION ||
      v === 'xuyenVanTien' ||
      v === 'thienKiem' ||
      v === 'thienLoi' ||
      v === 'longQuyen' ||
      v === 'cotTran';
    out[s] = typeof v === 'string' && (!isTamLoOnly || mode === 'tamLo') ? v : null;
  }
  // 91a/92/93a/93c: Tam Lộ F2/F3 ultimates exist only in Tam Lộ.
  if (mode === 'tamLo') {
    for (const ultId of ['xuyenVanTien', 'thienKiem', 'longQuyen'] as const) {
      if (
        getCharacter(characterId, undefined, 'tamLo').skills.includes(ultId) &&
        !ALL_SLOTS.some((s) => out[s] === ultId)
      ) {
        const target = out.f2 === null ? 'f2' : ALL_SLOTS.find((s) => out[s] === null);
        if (target) out[target] = ultId;
      }
    }
    if (
      getCharacter(characterId, undefined, 'tamLo').skills.includes('cotTran') &&
      !ALL_SLOTS.some((s) => out[s] === 'cotTran')
    ) {
      const target = out.f3 === null ? 'f3' : ALL_SLOTS.find((s) => out[s] === null);
      if (target) out[target] = 'cotTran';
    }
  }
  // 107: Đại Phu F4 Thiên Lôi Chưởng (Tam Lộ only); layouts saved before it existed get it in F4.
  if (
    mode === 'tamLo' &&
    getCharacter(characterId, undefined, 'tamLo').skills.includes('thienLoi') &&
    !ALL_SLOTS.some((s) => out[s] === 'thienLoi')
  ) {
    const target = out.f4 === null ? 'f4' : ALL_SLOTS.find((s) => out[s] === null);
    if (target) out[target] = 'thienLoi';
  }
  // 91a: Quyền Sư F4 Cuồng Khí exists in all 3 modes.
  if (getCharacter(characterId).skills.includes('cuongKhi') && !ALL_SLOTS.some((s) => out[s] === 'cuongKhi')) {
    const target = out.f4 === null ? 'f4' : ALL_SLOTS.find((s) => out[s] === null);
    if (target) out[target] = 'cuongKhi';
  }
  // 90a: layouts saved before F4 Tàng Hình existed get it in F4 if empty, else the first free slot.
  if (getCharacter(characterId).skills.includes('tangHinh') && !ALL_SLOTS.some((s) => out[s] === 'tangHinh')) {
    const target = out.f4 === null ? 'f4' : ALL_SLOTS.find((s) => out[s] === null);
    if (target) out[target] = 'tangHinh';
  }
  // 16f: layouts saved before F5 Kinh Công existed get it in the empty F5 slot.
  if (getCharacter(characterId).skills.includes('kinhCong') && out.f5 === null && !ALL_SLOTS.some((s) => out[s] === 'kinhCong')) {
    out.f5 = 'kinhCong';
  }
  // 70: layouts saved before Tam Lộ sub-skills existed get them in F6 / F7 (or first free slots).
  if (mode === 'tamLo') {
    if (!ALL_SLOTS.some((s) => out[s] === SUB_SKILL_0_ACTION)) {
      const target = out.f6 === null ? 'f6' : ALL_SLOTS.find((s) => out[s] === null);
      if (target) out[target] = SUB_SKILL_0_ACTION;
    }
    if (!ALL_SLOTS.some((s) => out[s] === SUB_SKILL_1_ACTION)) {
      const target = out.f7 === null ? 'f7' : ALL_SLOTS.find((s) => out[s] === null);
      if (target) out[target] = SUB_SKILL_1_ACTION;
    }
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
