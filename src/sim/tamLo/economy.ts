import { distanceBetween } from '../entity';
import type { FighterState, MinionKind, SimEvent, StructureState, World } from '../types';
import {
  TAM_LO_ITEM_SLOTS,
  TAM_LO_POTION_ID,
  TAM_LO_WARD_ID,
  getTamLoItem,
  isFighterShopping,
  quoteTamLoBuy,
  recomputeTamLoItemHp,
  tamLoSellValue,
} from './items';
import { TAM_LO_BARRACKS_GOLD, TAM_LO_FIRST_WAVE_TICKS, TAM_LO_FOUNTAINS, TAM_LO_TICKS_PER_REAL_SEC } from './mapConfig';

/**
 * 16am Tam Lộ economy ("ngân lượng").
 *
 * Income (all of it goes to a HERO's killing blow, 16al last-hit rule; a minion/tower/fountain kill pays nobody;
 * 26a: on a hero kill the assisters also split 50% of the kill gold, rounded down, reason 'assist'):
 *   start 500;  passive 3/s real from 0:20 (integer grid on ticks, speed 0.8 -> 48 ticks per real second)
 *   melee minion 20, ranged minion 15, siege minion 45
 *   hero kill 300 (+50 per victim kill-streak above 2, max +300) and +100 for the first kill of the match ("Khai Huyết")
 *   tower 300 (Tổng đàn pays nothing)
 *
 * 10:00 ESTIMATE (one hero eating ~60% of ONE lane's minions; waves at 0:20 then every 25s -> 24 spawned, 23 reach the lane by 10:00,
 * siege minions on waves 7,10,13,16,19,22 = 6):
 *   lane minion gold  = 23 x (3x20 + 2x15) + 6 x 45                     = 2070 + 270 = 2340
 *   60% share         = 1404
 *   passive           = (600 - 20) x 3                                 = 1740
 *   start             = 500
 *   farm-only total   = 3644 earned  (+ ~330/kill incl. streaks, +300/tower: 2 kills + 1 tower -> ~4600)
 * i.e. about 4000-5000 at 10:00 with a normal amount of fighting = 2 finished items (~2200 each) plus boots.
 */
export const TAM_LO_GOLD_PASSIVE_PER_SEC = 3;
export const TAM_LO_GOLD_PASSIVE_START_TICKS = TAM_LO_FIRST_WAVE_TICKS;
export const TAM_LO_GOLD_MELEE = 20;
export const TAM_LO_GOLD_RANGED = 15;
export const TAM_LO_GOLD_SIEGE = 45;
export const TAM_LO_GOLD_HERO = 300;
export const TAM_LO_GOLD_STREAK_STEP = 50;
export const TAM_LO_GOLD_STREAK_MIN = 3;
export const TAM_LO_GOLD_STREAK_MAX_BONUS = 300;
export const TAM_LO_GOLD_FIRST_BLOOD = 100;
export const TAM_LO_GOLD_TOWER = 300;
/** 16an: brute minion (enlarged melee) pays 40. */
export const TAM_LO_GOLD_BRUTE = 40;

export function tamLoMinionGold(kind: MinionKind): number {
  if (kind === 'brute') return TAM_LO_GOLD_BRUTE;
  if (kind === 'melee') return TAM_LO_GOLD_MELEE;
  if (kind === 'ranged') return TAM_LO_GOLD_RANGED;
  return TAM_LO_GOLD_SIEGE;
}

/** Streak bonus for killing a victim that holds `streak` consecutive kills. */
export function tamLoStreakBonus(streak: number): number {
  if (streak < TAM_LO_GOLD_STREAK_MIN) return 0;
  return Math.min(TAM_LO_GOLD_STREAK_MAX_BONUS, TAM_LO_GOLD_STREAK_STEP * (streak - 2));
}

/**
 * Theoretical gold of one hero at `sec` real seconds that last-hits `share` of ONE lane's minions
 * (wave k spawns at 20 + 25(k-1)s and reaches the lane ~25s later; siege minions on waves 7, 10, 13, ...). Used by tests/docs.
 */
export function tamLoGoldIncomeEstimate(
  sec: number,
  share: number,
): { laneMinionGold: number; share: number; passive: number; farmOnlyTotal: number } {
  let lane = 0;
  for (let k = 1; ; k += 1) {
    const spawn = 20 + 25 * (k - 1);
    if (spawn + 25 > sec) break;
    lane += 3 * TAM_LO_GOLD_MELEE + 2 * TAM_LO_GOLD_RANGED;
    if (k >= 7 && (k - 7) % 3 === 0) lane += TAM_LO_GOLD_SIEGE;
  }
  const passive = Math.max(0, sec - 20) * TAM_LO_GOLD_PASSIVE_PER_SEC;
  const portion = Math.round(lane * share);
  return { laneMinionGold: lane, share: portion, passive, farmOnlyTotal: 500 + passive + portion };
}

function addGold(f: FighterState, amount: number): void {
  f.inv.gold += amount;
  f.inv.goldEarned += amount;
}

/** Passive income: 3/s real from 0:20 for every hero (dead included). Call once per fighting tick before elapsedTicks advances. */
export function stepTamLoPassiveIncome(world: World): void {
  if (world.config.mode !== 'tamLo' || !world.tamLo) return;
  const m = world.tamLo.elapsedTicks - TAM_LO_GOLD_PASSIVE_START_TICKS;
  if (m < 0) return;
  const g =
    Math.floor((TAM_LO_GOLD_PASSIVE_PER_SEC * (m + 1)) / TAM_LO_TICKS_PER_REAL_SEC) -
    Math.floor((TAM_LO_GOLD_PASSIVE_PER_SEC * m) / TAM_LO_TICKS_PER_REAL_SEC);
  if (g <= 0) return;
  for (const f of world.fighters) addGold(f, g);
}

/** Pay `amount` to the killer when it is a hero of the other team (16al). Returns the killer or null. */
export function awardTamLoGold(
  world: World,
  killerId: number,
  victim: { readonly x: number; readonly z: number; readonly teamId: number },
  amount: number,
  reason: string,
  events: SimEvent[],
): FighterState | null {
  if (world.config.mode !== 'tamLo' || amount <= 0) return null;
  const killer = world.fighters.find((f) => f.id === killerId);
  if (!killer || killer.teamId === victim.teamId) return null;
  addGold(killer, amount);
  events.push({ type: 'gold', tick: world.tick, actor: killer.id, amount, reason, x: victim.x, z: victim.z });
  return killer;
}

export function awardTamLoMinionGold(
  world: World,
  minion: { readonly x: number; readonly z: number; readonly teamId: number; readonly minionKind: MinionKind },
  killerId: number,
  events: SimEvent[],
): void {
  awardTamLoGold(world, killerId, minion, tamLoMinionGold(minion.minionKind), minion.minionKind, events);
}

export function awardTamLoStructureGold(world: World, structure: StructureState, killerId: number, events: SimEvent[]): void {
  if (world.config.mode !== 'tamLo' || structure.structureKind === 'nexus') return;
  // 16an: barracks pay 250 (last-hit rule), towers 300.
  const amount = structure.structureKind === 'barracks' ? TAM_LO_BARRACKS_GOLD : TAM_LO_GOLD_TOWER;
  awardTamLoGold(world, killerId, structure, amount, 'tower', events);
}

/** 26a: assisters split this share of the kill gold. */
export const TAM_LO_GOLD_ASSIST_SHARE = 0.5;

/** A hero died: pay the killing hero (if any) and its assisters, advance its streak, and reset the victim's streak. */
export function awardTamLoKillGold(
  world: World,
  victim: FighterState,
  killerId: number,
  events: SimEvent[],
  assists: readonly number[] = [],
): void {
  if (world.config.mode !== 'tamLo' || !world.tamLo) return;
  const victimStreak = victim.inv.streak;
  victim.inv.streak = 0;
  const killer = world.fighters.find((f) => f.id === killerId);
  if (!killer || killer.teamId === victim.teamId) return;
  killer.inv.streak += 1;
  let amount = TAM_LO_GOLD_HERO + tamLoStreakBonus(victimStreak);
  if (world.tamLo.firstBlood === 0) {
    world.tamLo.firstBlood = 1;
    amount += TAM_LO_GOLD_FIRST_BLOOD;
  }
  awardTamLoGold(world, killerId, victim, amount, 'hero', events);
  if (assists.length === 0) return;
  const each = Math.floor((amount * TAM_LO_GOLD_ASSIST_SHARE) / assists.length);
  if (each <= 0) return;
  for (const id of assists) {
    const a = world.fighters.find((f) => f.id === id);
    if (!a || a.teamId !== killer.teamId) continue;
    addGold(a, each);
    events.push({ type: 'gold', tick: world.tick, actor: a.id, amount: each, reason: 'assist', x: victim.x, z: victim.z });
  }
}

// --- Shop commands ------------------------------------------------------------------------------------------------------
function inShop(world: World, f: FighterState): boolean {
  if (world.config.mode !== 'tamLo' || world.phase === 'matchEnd') return false;
  return isFighterShopping(f, TAM_LO_FOUNTAINS[f.teamId]);
}

export function canTamLoShop(world: World, f: FighterState): boolean {
  return inShop(world, f);
}

/** 'buy' command: at the home fountain or dead; recipes consume owned components and only the missing part is paid. */
export function handleBuyCommand(world: World, f: FighterState, itemId: string, events: SimEvent[]): void {
  if (!inShop(world, f)) return;
  const def = getTamLoItem(itemId);
  if (!def) return;
  const q = quoteTamLoBuy(f, itemId);
  if (!q.ok) return;
  f.inv.gold -= q.cost;
  if (def.tier === 'consumable') {
    if (itemId === TAM_LO_POTION_ID) f.inv.potions += 1;
    else if (itemId === TAM_LO_WARD_ID) f.inv.wards += 1;
  } else {
    const keep = f.inv.slots.filter((_, i) => q.consumed.indexOf(i) < 0);
    keep.push(itemId);
    f.inv.slots = keep.slice(0, TAM_LO_ITEM_SLOTS);
    recomputeTamLoItemHp(world, f);
  }
  events.push({ type: 'proc', tick: world.tick, actor: f.id, procId: 'itemBuy', targetId: f.id, dmg: q.cost });
}

/** 'sell' command: slot index -> 60% of the item's full price. */
export function handleSellCommand(world: World, f: FighterState, slot: number, events: SimEvent[]): void {
  if (!inShop(world, f)) return;
  if (!Number.isInteger(slot) || slot < 0 || slot >= f.inv.slots.length) return;
  const id = f.inv.slots[slot]!;
  f.inv.gold += tamLoSellValue(id);
  f.inv.slots = f.inv.slots.filter((_, i) => i !== slot);
  recomputeTamLoItemHp(world, f);
  events.push({ type: 'proc', tick: world.tick, actor: f.id, procId: 'itemSell', targetId: f.id, dmg: tamLoSellValue(id) });
}

/** Distance helper kept here for UI/AI: distance from a fighter to its home fountain edge (<= 0 means inside the shop radius). */
export function tamLoFountainEdgeDistance(f: Pick<FighterState, 'x' | 'z' | 'teamId'>): number {
  const fo = TAM_LO_FOUNTAINS[f.teamId];
  return distanceBetween(f, fo) - fo.r;
}
