import { hypot2 } from '../hypot';
import { getCharacter } from '../characters';
import type { FighterItemState, FighterState, TamLoSubSkillState, World } from '../types';
import { TAM_LO_TICKS_PER_REAL_SEC } from './mapConfig';
import { BUFF_ICE_DMG, BUFF_VIKING_DMG, BUFF_EYE_RADIUS, BUFF_EYE_SPEED, BUFF_RED_SLOW, JUNGLE_CAMP_I1, JUNGLE_CAMP_I2, TAM_LO_JUNGLE_CAMPS } from './jungle';

/**
 * 16am Tam Lộ items (ids are ASCII, Vietnamese names live in src/i18n/vi.ts as `item.<id>` / `item.<id>.desc`).
 *
 * ORDER OF APPLICATION (so level and item numbers combine the same way everywhere):
 *   damage dealt  = baseDamage x levelMult(16ak, 1+5%/lvl) x (1 + sum(item dmg%)) x [existing buffs...] x kẹp, then
 *                   per-item hooks (Liên Hoàn kẹp +20%, Phá Giáp vulnerability, Công Thành vs minions, crit x1.6).
 *                   Structures keep "base damage" (no level / % items) except Công Thành Chùy (+40%).
 *   damage taken  = incoming x [existing reductions...] x levelDefence(16ak, -1.5%/lvl, not tower/fountain)
 *                   x (1 - item defence) (applies to every source incl. towers/minions, never to the fountain laser).
 *   max HP        = base + level bonus (6% of base / lvl) + item bonus (% of BASE max HP, healed in when gained).
 *   cooldown      = skill cooldown x (1 - item CDR) (normal attacks have no cooldown -> the kẹp rhythm is untouched).
 *   move speed    = moveSpeed x (1 + item speed [+ Phong Hành Hài out-of-combat bonus]) (Kinh Công x1.4 multiplies on top).
 * Caps: item defence 40%, item CDR 40%, item speed +40%, item evade 30%.
 * All durations below are REAL seconds (x TAM_LO_TICKS_PER_REAL_SEC ticks).
 */
export type TamLoItemCategory = 'attack' | 'defense' | 'support' | 'boots' | 'consumable';
export type TamLoItemTier = 'basic' | 'complete' | 'consumable';

export interface TamLoItemDef {
  readonly id: string;
  readonly tier: TamLoItemTier;
  readonly category: TamLoItemCategory;
  readonly price: number;
  /** Basic components consumed (cost reduced) when the item is bought. */
  readonly components: readonly string[];
  readonly dmg: number;
  readonly hp: number;
  readonly def: number;
  readonly speed: number;
  readonly cdr: number;
  readonly evade: number;
  /** True for the 3 boots (only one allowed). */
  readonly boots?: boolean;
  /** Item is the active (T) item. */
  readonly active?: boolean;
}

function d(
  id: string,
  tier: TamLoItemTier,
  category: TamLoItemCategory,
  price: number,
  components: readonly string[],
  stats: Partial<Pick<TamLoItemDef, 'dmg' | 'hp' | 'def' | 'speed' | 'cdr' | 'evade' | 'boots' | 'active'>>,
): TamLoItemDef {
  return { id, tier, category, price, components, dmg: 0, hp: 0, def: 0, speed: 0, cdr: 0, evade: 0, ...stats };
}

export const TAM_LO_ITEMS: readonly TamLoItemDef[] = [
  // Basic
  d('doanDaoSat', 'basic', 'attack', 400, [], { dmg: 0.08 }),
  d('daiDaTrau', 'basic', 'defense', 400, [], { hp: 0.12 }),
  d('aoBongDay', 'basic', 'defense', 450, [], { def: 0.06 }),
  d('giayCo', 'basic', 'boots', 350, [], { speed: 0.08, boots: true }),
  d('ngocTinhTam', 'basic', 'support', 450, [], { cdr: 0.08 }),
  d('buaHoThan', 'basic', 'support', 400, [], { evade: 0.04 }),
  // Complete
  d('doatMenhDao', 'complete', 'attack', 2300, ['doanDaoSat', 'doanDaoSat'], { dmg: 0.15 }),
  d('huyetAmKiem', 'complete', 'attack', 2200, ['doanDaoSat', 'daiDaTrau'], { dmg: 0.1, hp: 0.08 }),
  d('lienHoanDai', 'complete', 'attack', 2300, ['doanDaoSat', 'ngocTinhTam'], { dmg: 0.08, cdr: 0.15 }),
  d('phaGiapChuy', 'complete', 'attack', 2200, ['doanDaoSat', 'aoBongDay'], { dmg: 0.1 }),
  d('docXaCham', 'complete', 'attack', 2100, ['doanDaoSat', 'buaHoThan'], { dmg: 0.08 }),
  d('tanHuyetPhan', 'complete', 'attack', 1900, ['doanDaoSat', 'daiDaTrau'], { dmg: 0.06, hp: 0.08 }),
  d('thietBoSam', 'complete', 'defense', 2200, ['aoBongDay', 'aoBongDay'], { def: 0.12 }),
  d('kimChungTrao', 'complete', 'defense', 2400, ['aoBongDay', 'ngocTinhTam'], { def: 0.08, cdr: 0.15, active: true }),
  d('longTamGiap', 'complete', 'defense', 2300, ['daiDaTrau', 'daiDaTrau'], { hp: 0.3 }),
  d('hoMenhPhu', 'complete', 'defense', 2000, ['daiDaTrau', 'buaHoThan'], { hp: 0.12, evade: 0.04 }),
  d('batDongNgoa', 'complete', 'boots', 1100, ['giayCo'], { speed: 0.12, boots: true }),
  d('phongHanhHai', 'complete', 'boots', 1100, ['giayCo'], { speed: 0.16, boots: true }),
  d('hoiXuanNgoc', 'complete', 'support', 2000, ['ngocTinhTam', 'daiDaTrau'], { cdr: 0.2, hp: 0.1 }),
  d('congThanhChuy', 'complete', 'attack', 2000, ['doanDaoSat', 'doanDaoSat'], { dmg: 0.1 }),
  // Consumable (separate slot, stack 3)
  d('binhKimSang', 'consumable', 'consumable', 60, [], {}),
  // 24a Mắt canh (vision ward): own counter `inv.wards`, max 2 carried.
  d('matCanh', 'consumable', 'consumable', 75, [], {}),
];

const ITEM_BY_ID: Readonly<Record<string, TamLoItemDef>> = (() => {
  const m: Record<string, TamLoItemDef> = {};
  for (const it of TAM_LO_ITEMS) m[it.id] = it;
  return m;
})();

export function getTamLoItem(id: string): TamLoItemDef | undefined {
  return ITEM_BY_ID[id];
}

export const TAM_LO_START_GOLD = 500;
export const TAM_LO_ITEM_SLOTS = 6;
export const TAM_LO_POTION_MAX = 3;
export const TAM_LO_SELL_RATIO = 0.6;
export const TAM_LO_POTION_ID = 'binhKimSang';
export const TAM_LO_ACTIVE_ITEM_ID = 'kimChungTrao';
/** 24a Mắt canh (vision ward): carried max 2, planted within 7m of the hero on walkable ground, lights 8m for 45s. */
export const TAM_LO_WARD_ID = 'matCanh';
export const TAM_LO_WARD_MAX_HELD = 2;
export const TAM_LO_WARD_MAX_ACTIVE = 2;
export const TAM_LO_WARD_PLACE_RANGE = 7;
export const TAM_LO_WARD_VISION_RADIUS = 8;
export const TAM_LO_WARD_TICKS = 45 * TAM_LO_TICKS_PER_REAL_SEC;
/** 26a: target ids of wards = base + ward id (fighters < 200, structures 200.., minions 1000.., monsters 900000..). */
export const TAM_LO_WARD_TARGET_BASE = 800000;

const T = TAM_LO_TICKS_PER_REAL_SEC;
export const TAM_LO_DEF_CAP = 0.4;
export const TAM_LO_CDR_CAP = 0.4;
export const TAM_LO_SPEED_CAP = 0.4;
export const TAM_LO_EVADE_CAP = 0.3;

// Per-item effect numbers.
export const ITEM_CRIT_CHANCE = 0.12;
export const ITEM_CRIT_MULT = 1.6;
export const ITEM_LEECH_HERO = 0.1;
export const ITEM_LEECH_MINION = 0.05;
export const ITEM_KEP_BONUS = 0.2;
export const ITEM_ARMOR_BREAK_PCT = 0.03;
export const ITEM_ARMOR_BREAK_MAX = 4;
export const ITEM_ARMOR_BREAK_TICKS = 4 * T;
export const ITEM_VENOM_PCT = 0.03;
export const ITEM_VENOM_TICKS = 3 * T;
export const ITEM_VENOM_ICD_TICKS = 2 * T;
export const ITEM_HEAL_CUT = 0.4;
export const ITEM_HEAL_CUT_TICKS = 3 * T;
export const ITEM_THORNS_PCT = 0.2;
/** Normal/skill range at or below this counts as a melee hit for Thiết Bố Sam. */
export const ITEM_MELEE_RANGE = 4;
export const ITEM_INVULN_TICKS = 2 * T;
export const ITEM_ACTIVE_CD_TICKS = 90 * T;
export const ITEM_REGEN_CALM_TICKS = 5 * T;
export const ITEM_REGEN_PCT_PER_SEC = 0.02;
export const ITEM_PHU_HP_FRAC = 0.3;
export const ITEM_PHU_SHIELD_PCT = 0.25;
export const ITEM_PHU_SHIELD_TICKS = 4 * T;
export const ITEM_PHU_CD_TICKS = 60 * T;
export const ITEM_CC_REDUCE = 0.3;
export const ITEM_WIND_IDLE_TICKS = 5 * T;
export const ITEM_WIND_BONUS = 0.15;
export const ITEM_AURA_RADIUS = 8;
export const ITEM_AURA_PCT_PER_SEC = 0.005;
export const ITEM_AURA_SKILL_HEAL = 0.15;
export const ITEM_SIEGE_BONUS = 0.4;
export const POTION_HEAL_PCT = 0.3;
export const POTION_HEAL_TICKS = 10 * T;
export const INV_CALM_CAP = 1000;

export function createFighterItems(tamLo: boolean): FighterItemState {
  return {
    gold: tamLo ? TAM_LO_START_GOLD : 0,
    goldEarned: tamLo ? TAM_LO_START_GOLD : 0,
    slots: [],
    potions: 0,
    potionHealTicks: 0,
    potionHealTotal: 0,
    activeCd: 0,
    invulnTicks: 0,
    phuCd: 0,
    phuShield: 0,
    phuShieldTicks: 0,
    calmTicks: INV_CALM_CAP,
    idleTicks: INV_CALM_CAP,
    hpBonus: 0,
    abStacks: 0,
    abTicks: 0,
    venomTicks: 0,
    venomTotal: 0,
    venomSrc: 0,
    venomIcd: 0,
    healCutTicks: 0,
    healCarry: 0,
    streak: 0,
    buffBlue: 0,
    buffRed: 0,
    buffIce: 0,
    buffViking: 0,
    vikingHp: 0,
    eye1: 0,
    eye2: 0,
    burnTicks: 0,
    burnTotal: 0,
    burnSrc: 0,
    burnIcd: 0,
    slowTicks: 0,
    shockTicks: 0,
    wards: 0,
  };
}

/** Death: every temporary effect ends (items, gold, streak and cooldowns stay). */
export function clearTamLoItemTimers(f: Pick<FighterState, 'inv'>): void {
  const it = f.inv;
  it.potionHealTicks = 0;
  it.potionHealTotal = 0;
  it.invulnTicks = 0;
  it.phuShield = 0;
  it.phuShieldTicks = 0;
  it.calmTicks = INV_CALM_CAP;
  it.idleTicks = INV_CALM_CAP;
  it.abStacks = 0;
  it.abTicks = 0;
  it.venomTicks = 0;
  it.venomTotal = 0;
  it.venomSrc = 0;
  it.healCutTicks = 0;
  it.healCarry = 0;
  // 23b: Buff Xanh / Buff Đỏ and the Buff Đỏ burn / slow end on death (Hàn Băng, Viking and Mắt soi sáng stay).
  it.buffBlue = 0;
  it.buffRed = 0;
  it.burnTicks = 0;
  it.burnTotal = 0;
  it.burnSrc = 0;
  it.burnIcd = 0;
  it.slowTicks = 0;
  it.shockTicks = 0;
}

export function cloneFighterItems(it: FighterItemState): FighterItemState {
  return { ...it, slots: it.slots.slice() };
}

/** Numeric tail of the wire/hash encoding, fixed order. */
export const INV_NUM_KEYS = [
  'potionHealTicks',
  'potionHealTotal',
  'activeCd',
  'invulnTicks',
  'phuCd',
  'phuShield',
  'phuShieldTicks',
  'calmTicks',
  'idleTicks',
  'hpBonus',
  'abStacks',
  'abTicks',
  'venomTicks',
  'venomTotal',
  'venomSrc',
  'venomIcd',
  'healCutTicks',
  'healCarry',
  'streak',
  // 23b jungle buffs (appended: older wire tails decode with 0).
  'buffBlue',
  'buffRed',
  'buffIce',
  'buffViking',
  'vikingHp',
  'eye1',
  'eye2',
  'burnTicks',
  'burnTotal',
  'burnSrc',
  'burnIcd',
  'slowTicks',
  // 24a (appended).
  'wards',
] as const;

export type TamLoInvWire = readonly [gold: number, goldEarned: number, slots: readonly string[], potions: number, ...rest: number[]];

export function encodeFighterItems(it: FighterItemState): TamLoInvWire {
  const rest = INV_NUM_KEYS.map((k) => it[k]);
  // 107: sent and hashed only while it runs, so matches without it keep their old hash.
  if (it.shockTicks > 0) rest.push(it.shockTicks);
  return [it.gold, it.goldEarned, it.slots.slice(), it.potions, ...rest];
}

export function decodeFighterItems(w: TamLoInvWire | undefined, tamLo: boolean): FighterItemState {
  const it = createFighterItems(tamLo);
  if (!w) return it;
  it.gold = w[0];
  it.goldEarned = w[1];
  it.slots = w[2].filter((id) => ITEM_BY_ID[id] !== undefined).slice(0, TAM_LO_ITEM_SLOTS);
  it.potions = w[3];
  INV_NUM_KEYS.forEach((k, i) => {
    const v = w[4 + i];
    if (typeof v === 'number') it[k] = v;
  });
  const shock = w[4 + INV_NUM_KEYS.length];
  if (typeof shock === 'number') it.shockTicks = shock;
  return it;
}

// --- Aggregates --------------------------------------------------------------------------------------------------------
export interface TamLoItemAgg {
  dmg: number;
  hp: number;
  def: number;
  speed: number;
  cdr: number;
  evade: number;
}

const EMPTY_AGG: TamLoItemAgg = { dmg: 0, hp: 0, def: 0, speed: 0, cdr: 0, evade: 0 };

export function tamLoItemAgg(f: Pick<FighterState, 'inv'>): TamLoItemAgg {
  const slots = f.inv.slots;
  if (slots.length === 0) return EMPTY_AGG;
  const a: TamLoItemAgg = { dmg: 0, hp: 0, def: 0, speed: 0, cdr: 0, evade: 0 };
  for (const id of slots) {
    const it = ITEM_BY_ID[id];
    if (!it) continue;
    a.dmg += it.dmg;
    a.hp += it.hp;
    a.def += it.def;
    a.speed += it.speed;
    a.cdr += it.cdr;
    a.evade += it.evade;
  }
  a.def = Math.min(TAM_LO_DEF_CAP, a.def);
  a.cdr = Math.min(TAM_LO_CDR_CAP, a.cdr);
  a.speed = Math.min(TAM_LO_SPEED_CAP, a.speed);
  a.evade = Math.min(TAM_LO_EVADE_CAP, a.evade);
  return a;
}

export function hasTamLoItem(f: Pick<FighterState, 'inv'>, id: string): boolean {
  return f.inv.slots.indexOf(id) >= 0;
}

/** Damage multiplier from % damage items (applies after the level multiplier). */
export function tamLoItemDamageMult(f: FighterState): number {
  // 23b: Buff Hàn Băng (+10%) and Buff Viking (+5%) multiply on top of the item damage.
  const jungle = (f.inv.buffIce > 0 ? 1 + BUFF_ICE_DMG : 1) * (f.inv.buffViking > 0 ? 1 + BUFF_VIKING_DMG : 1);
  return (1 + tamLoItemAgg(f).dmg) * jungle;
}

export function tamLoItemDefenseMult(f: FighterState): number {
  return 1 - tamLoItemAgg(f).def;
}

/** Cooldown after item CDR. */
export function tamLoItemCooldown(world: World, f: FighterState, cooldown: number): number {
  if (world.config.mode !== 'tamLo' || cooldown <= 0 || f.inv.slots.length === 0) return cooldown;
  return Math.max(1, Math.round(cooldown * (1 - tamLoItemAgg(f).cdr)));
}

/** Move speed multiplier of items (Phong Hành Hài bonus when out of combat >= 5s). */
export function tamLoItemSpeedMult(world: World, f: FighterState): number {
  if (world.config.mode !== 'tamLo') return 1;
  const jungle = tamLoJungleSpeedMult(f);
  let sub = 1;
  if (f.subSkills) {
    const s = f.subSkills;
    if (s.ghostTicks > 0) {
      const lv = Math.max(1, Math.min(18, f.level));
      sub *= 1 + 0.24 + (0.24 * (lv - 1)) / 17;
    }
    if (s.healSpeedTicks > 0) sub *= 1.3;
    if (s.tpLandSpeedTicks > 0) sub *= 1.5;
    if (s.exhaustTicks > 0) sub *= 0.6;
  }
  if (f.inv.slots.length === 0) return jungle * sub;
  let m = 1 + tamLoItemAgg(f).speed;
  if (hasTamLoItem(f, 'phongHanhHai') && f.inv.idleTicks >= ITEM_WIND_IDLE_TICKS) m += ITEM_WIND_BONUS;
  return m * jungle * sub;
}

/** 107: Đại Phu F4 lightning slow (mirrors THIEN_LOI_SLOW in skills.ts). */
export const TAM_LO_SHOCK_SLOW = 0.15;
/** 23b: Buff Đỏ slow (x0.8), lightning slow (x0.85) and Mắt soi sáng (+15% inside 18m of a lit Dã miêu camp). 1 when neither applies. */
export function tamLoJungleSpeedMult(f: Pick<FighterState, 'inv' | 'x' | 'z'>): number {
  const inv = f.inv;
  let m = 1;
  if (inv.slowTicks > 0) m *= 1 - BUFF_RED_SLOW;
  if (inv.shockTicks > 0) m *= 1 - TAM_LO_SHOCK_SLOW;
  if (inv.eye1 > 0 || inv.eye2 > 0) {
    const r2 = BUFF_EYE_RADIUS * BUFF_EYE_RADIUS + 1e-9;
    for (const [ticks, idx] of [
      [inv.eye1, JUNGLE_CAMP_I1],
      [inv.eye2, JUNGLE_CAMP_I2],
    ] as const) {
      if (ticks <= 0) continue;
      const c = TAM_LO_JUNGLE_CAMPS[idx]!;
      if ((f.x - c.x) * (f.x - c.x) + (f.z - c.z) * (f.z - c.z) <= r2) {
        m *= 1 + BUFF_EYE_SPEED;
        break;
      }
    }
  }
  return m;
}

/** Crowd-control duration after Bất Động Ngoa (-30%). `victim` may be any combat target. */
export function tamLoCcTicks(victim: { readonly inv?: FighterItemState; readonly subSkills?: TamLoSubSkillState }, ticks: number): number {
  if (ticks <= 0) return ticks;
  let out = ticks;
  if (victim.inv && victim.inv.slots.length > 0 && victim.inv.slots.indexOf('batDongNgoa') >= 0) {
    out = Math.max(1, Math.round(out * (1 - ITEM_CC_REDUCE)));
  }
  if (victim.subSkills && victim.subSkills.cleanseTenacityTicks > 0) {
    out = Math.max(1, Math.round(out * 0.25));
  }
  return out;
}

/** Incoming one-off heal after Tán Huyết Phấn (-40% while the debuff lasts). */
export function tamLoHealAmount(f: Pick<FighterState, 'inv'>, amount: number): number {
  if (amount <= 0) return 0;
  return f.inv.healCutTicks > 0 ? Math.round(amount * (1 - ITEM_HEAL_CUT)) : amount;
}

/**
 * Heal a fighter over time by `amount` (per-tick amounts are 0/1-ish, so the -40% of Tán Huyết Phấn is applied with a
 * fractional carry instead of rounding every tick); returns the HP actually gained.
 */
export function healTamLoFighter(f: FighterState, amount: number): number {
  let raw = amount;
  if (amount > 0 && f.inv.healCutTicks > 0) {
    const scaled = amount * (1 - ITEM_HEAL_CUT) + f.inv.healCarry;
    raw = Math.floor(scaled + 1e-9);
    f.inv.healCarry = Math.max(0, scaled - raw);
  }
  const gained = Math.max(0, Math.min(f.maxHp - f.hp, raw));
  f.hp += gained;
  return gained;
}

/** Evade bonus of items for the per-hit evade roll. */
export function tamLoItemEvade(world: World, f: FighterState): number {
  if (world.config.mode !== 'tamLo' || f.inv.slots.length === 0) return 0;
  return tamLoItemAgg(f).evade;
}

/** Recompute the item max-HP bonus (% of the character's BASE max HP); heal in a gain, clamp on a loss. */
export function recomputeTamLoItemHp(world: World, f: FighterState): void {
  const base = getCharacter(f.characterId, world.config.balance, world.config.mode).maxHp;
  const bonus = Math.round(base * tamLoItemAgg(f).hp);
  const delta = bonus - f.inv.hpBonus;
  if (delta === 0) return;
  f.inv.hpBonus = bonus;
  f.maxHp = Math.max(1, f.maxHp + delta);
  if (delta > 0) {
    if (f.state !== 'dead' && f.state !== 'respawnHidden' && f.hp > 0) f.hp = Math.min(f.maxHp, f.hp + delta);
  } else {
    f.hp = Math.min(f.hp, f.maxHp);
  }
}

/** True when `f` may buy/sell: inside its own fountain radius or dead. */
export function isFighterShopping(
  f: Pick<FighterState, 'state' | 'x' | 'z'>,
  fountain: { readonly x: number; readonly z: number; readonly r: number },
): boolean {
  if (f.state === 'dead' || f.state === 'respawnHidden') return true;
  return hypot2(f.x - fountain.x, f.z - fountain.z) <= fountain.r + 1e-9;
}

// --- Shop rules (pure) -------------------------------------------------------------------------------------------------
export interface TamLoBuyQuote {
  readonly ok: boolean;
  readonly reason?: 'unknown' | 'owned' | 'boots' | 'full' | 'potionMax' | 'wardMax' | 'gold';
  /** Gold actually charged (price minus owned components). */
  readonly cost: number;
  /** Slot indices (into the current slots) consumed as components. */
  readonly consumed: readonly number[];
}

function isBoots(id: string): boolean {
  return ITEM_BY_ID[id]?.boots === true;
}

/** What buying `itemId` would do for `f` (ignores location). */
export function quoteTamLoBuy(f: Pick<FighterState, 'inv'>, itemId: string): TamLoBuyQuote {
  const def = ITEM_BY_ID[itemId];
  if (!def) return { ok: false, reason: 'unknown', cost: 0, consumed: [] };
  const inv = f.inv;
  if (def.tier === 'consumable') {
    if (itemId === TAM_LO_WARD_ID) {
      if (inv.wards >= TAM_LO_WARD_MAX_HELD) return { ok: false, reason: 'wardMax', cost: def.price, consumed: [] };
    } else if (inv.potions >= TAM_LO_POTION_MAX) return { ok: false, reason: 'potionMax', cost: def.price, consumed: [] };
    return inv.gold >= def.price
      ? { ok: true, cost: def.price, consumed: [] }
      : { ok: false, reason: 'gold', cost: def.price, consumed: [] };
  }
  if (def.tier === 'complete' && inv.slots.indexOf(itemId) >= 0) return { ok: false, reason: 'owned', cost: def.price, consumed: [] };
  const consumed: number[] = [];
  let discount = 0;
  for (const comp of def.components) {
    const idx = inv.slots.findIndex((s, i) => s === comp && consumed.indexOf(i) < 0);
    if (idx >= 0) {
      consumed.push(idx);
      discount += ITEM_BY_ID[comp]!.price;
    }
  }
  const cost = def.price - discount;
  if (def.boots) {
    const ownedBootsIdx = inv.slots.findIndex((s) => isBoots(s));
    if (ownedBootsIdx >= 0 && consumed.indexOf(ownedBootsIdx) < 0) return { ok: false, reason: 'boots', cost, consumed };
  }
  if (inv.slots.length - consumed.length + 1 > TAM_LO_ITEM_SLOTS) return { ok: false, reason: 'full', cost, consumed };
  if (inv.gold < cost) return { ok: false, reason: 'gold', cost, consumed };
  return { ok: true, cost, consumed };
}

export function tamLoSellValue(itemId: string): number {
  const def = ITEM_BY_ID[itemId];
  return def ? Math.floor(def.price * TAM_LO_SELL_RATIO) : 0;
}

/** Items (ids) that complete items list as recipe parts of `basicId` (for the shop "builds into" view). */
export function tamLoItemsBuiltFrom(basicId: string): string[] {
  return TAM_LO_ITEMS.filter((it) => it.components.indexOf(basicId) >= 0).map((it) => it.id);
}

/** Shop category column order. */
export const TAM_LO_SHOP_CATEGORIES: readonly TamLoItemCategory[] = ['attack', 'defense', 'support', 'boots', 'consumable'];
