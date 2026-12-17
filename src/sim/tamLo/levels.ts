import { getCharacter } from '../characters';
import { distanceBetween } from '../entity';
import type { FighterState, MinionKind, SimEvent, StructureState, TeamId, World } from '../types';
import { TAM_LO_BARRACKS_XP, TAM_LO_TICKS_PER_REAL_SEC } from './mapConfig';

/**
 * 16ak Tam Lộ levels (1..18), experience and per-level stats. Pure deterministic integer/float math (no pow/trig).
 *
 * XP CURVE: cumulative XP needed to reach level n (n >= 2) = round(125 * (n - 1)^1.5)
 *   computed as 125 * (n-1) * sqrt(n-1) (Math.sqrt is correctly rounded -> deterministic across engines).
 *
 *   level : cumulative XP     level : cumulative XP
 *      2  :   125                11 :  3953
 *      3  :   354                12 :  4560
 *      4  :   650                13 :  5196
 *      5  :  1000                14 :  5859
 *      6  :  1398                15 :  6548
 *      7  :  1837                16 :  7262
 *      8  :  2315                17 :  8000
 *      9  :  2828                18 :  8762
 *     10  :  3375
 *
 * Solo lane income (one hero eats every minion of its lane; wave every 25s real from 0:20, minions reach the lane contact
 * ~25s after spawning; 3 melee x60 + 2 ranged x35 = 250 per wave, + 100 for the siege minion of waves 7,10,13,...):
 *   3:00 -> 6 waves = 1500 XP -> level 6;  7:00 -> 15 waves + 3 siege = 4050 XP -> level 11;
 *   10:00 -> 23 waves + 6 siege = 6350 XP -> level 14. Two heroes sharing one lane get half (~2 levels lower);
 *   level 18 (8762 XP) needs ~2400 XP more than the 10:00 solo income, i.e. several kills.
 */
export const TAM_LO_MAX_LEVEL = 18;
export const TAM_LO_XP_CURVE_COEF = 125;

/** TAM_LO_XP_THRESHOLDS[n] = cumulative XP needed for level n ([0] and [1] are 0). */
export const TAM_LO_XP_THRESHOLDS: readonly number[] = (() => {
  const t: number[] = [0, 0];
  for (let n = 2; n <= TAM_LO_MAX_LEVEL; n += 1) {
    const k = n - 1;
    t.push(Math.round(TAM_LO_XP_CURVE_COEF * k * Math.sqrt(k)));
  }
  return t;
})();

export function tamLoLevelForXp(xp: number): number {
  let level = 1;
  while (level < TAM_LO_MAX_LEVEL && xp >= TAM_LO_XP_THRESHOLDS[level + 1]!) level += 1;
  return level;
}

// --- XP sources -------------------------------------------------------------------------------------------------------
export const TAM_LO_XP_MELEE = 60;
export const TAM_LO_XP_RANGED = 35;
export const TAM_LO_XP_SIEGE = 100;
/**
 * 16al last-hit rule (user decision 2026-12-15): only a HERO's killing blow pays out. The killer takes 80%;
 * the other 20% is split equally among the killer's living team heroes within 10m of the victim, the killer
 * included (alone = 100%). A kill by a minion/tower/fountain pays nobody. Gold (phase 2) goes 100% to the killer.
 */
export const TAM_LO_XP_KILLER_SHARE = 0.8;
export const TAM_LO_XP_SHARE_RADIUS = 10;
export const TAM_LO_XP_KILL_BASE = 120;
export const TAM_LO_XP_KILL_PER_LEVEL = 25;
/** Assists are still tracked for the kill feed (no XP): a fighter alive within this radius of the victim. */
export const TAM_LO_XP_KILL_RADIUS = 20;
/** A fighter that damaged the victim within this many ticks (10s real) is an assister. */
export const TAM_LO_ASSIST_WINDOW_TICKS = 10 * TAM_LO_TICKS_PER_REAL_SEC;
/** Tower destroyed by a hero's last hit: pool split by the last-hit rule above. */
export const TAM_LO_XP_TOWER = 200;

// --- Per-level stats (level 1 = base) ---------------------------------------------------------------------------------
/** Max HP per level above 1: +6% of initial character base maxHp + 15 flat. */
export const TAM_LO_LEVEL_HP_PCT = 0.06;
export const TAM_LO_LEVEL_HP_FLAT = 15;
/** Base damage dealt (normal + skills, before clamps/proc) +5% per level (level 18 = +85%). Not applied vs structures. */
export const TAM_LO_LEVEL_DMG_PCT = 0.05;
/** Damage taken -1.5% per level (level 18 = -25.5%), applied after all other reductions; not vs tower shots / fountain. */
export const TAM_LO_LEVEL_DEF_PCT = 0.015;
/** Tower first shot on a hero = 12% of the hero's current maxHp, softened 15% at level 18 so towers stay relevant. */
export const TAM_LO_TOWER_HP_PCT = 0.12;
export const TAM_LO_TOWER_LEVEL_SOFTEN = 0.15;

export function tamLoLevelHpBonus(baseMaxHp: number, level: number): number {
  const above1 = Math.max(1, level) - 1;
  return Math.round(baseMaxHp * TAM_LO_LEVEL_HP_PCT * above1) + TAM_LO_LEVEL_HP_FLAT * above1;
}

export function tamLoLevelDamageMult(level: number): number {
  return 1 + TAM_LO_LEVEL_DMG_PCT * (Math.max(1, level) - 1);
}

export function tamLoLevelDefenseMult(level: number): number {
  return 1 - TAM_LO_LEVEL_DEF_PCT * (Math.max(1, level) - 1);
}

/** Tower first-shot damage on a hero (before the +25%/shot heat ramp). */
export function tamLoTowerDamageVsFighter(maxHp: number, level: number): number {
  const soften = 1 - (TAM_LO_TOWER_LEVEL_SOFTEN * (Math.max(1, level) - 1)) / (TAM_LO_MAX_LEVEL - 1);
  return Math.max(1, Math.round(TAM_LO_TOWER_HP_PCT * maxHp * soften));
}

function isAliveFighter(f: FighterState): boolean {
  return f.state !== 'dead' && f.state !== 'respawnHidden' && f.hp > 0;
}

/** Add XP (tamLo only), level up (max 18), raise maxHp by the HP gain and heal exactly that gain. */
export function grantTamLoXp(world: World, f: FighterState, amount: number, events: SimEvent[]): void {
  if (world.config.mode !== 'tamLo' || amount <= 0 || f.level >= TAM_LO_MAX_LEVEL) return;
  f.xp += amount;
  const newLevel = tamLoLevelForXp(f.xp);
  if (newLevel <= f.level) return;
  const base = getCharacter(f.characterId, world.config.balance, world.config.mode).maxHp;
  for (let lv = f.level + 1; lv <= newLevel; lv += 1) {
    const delta = tamLoLevelHpBonus(base, lv) - tamLoLevelHpBonus(base, lv - 1);
    f.maxHp += delta;
    if (isAliveFighter(f)) f.hp = Math.min(f.maxHp, f.hp + delta);
    f.level = lv;
    events.push({ type: 'levelUp', tick: world.tick, actor: f.id, level: lv });
  }
}

/** 16an: brute minion XP pool. */
export const TAM_LO_XP_BRUTE = 90;

export function tamLoMinionXp(kind: MinionKind): number {
  if (kind === 'brute') return TAM_LO_XP_BRUTE;
  if (kind === 'melee') return TAM_LO_XP_MELEE;
  if (kind === 'ranged') return TAM_LO_XP_RANGED;
  return TAM_LO_XP_SIEGE;
}

/**
 * Pay `total` XP by the last-hit rule: killer (an enemy-team hero) 80%, the remaining 20% split equally among
 * the killer's living team heroes within 10m of the victim (killer included). Non-hero killer: nobody.
 */
export function awardTamLoLastHitXp(
  world: World,
  killerId: number,
  victim: { readonly x: number; readonly z: number; readonly teamId: TeamId },
  total: number,
  events: SimEvent[],
): void {
  if (world.config.mode !== 'tamLo' || total <= 0) return;
  const killer = world.fighters.find((f) => f.id === killerId);
  if (!killer || killer.teamId === victim.teamId) return;
  const sharers: FighterState[] = [];
  for (const f of world.fighters) {
    if (f.teamId !== killer.teamId) continue;
    if (f.id === killer.id || (isAliveFighter(f) && distanceBetween(f, victim) <= TAM_LO_XP_SHARE_RADIUS)) sharers.push(f);
  }
  const pool = total - total * TAM_LO_XP_KILLER_SHARE;
  const each = pool / sharers.length;
  for (const f of sharers) {
    const amount = f.id === killer.id ? total * TAM_LO_XP_KILLER_SHARE + each : each;
    grantTamLoXp(world, f, Math.round(amount), events);
  }
}

/** A Tam Lộ minion died: last-hit rule (a minion/tower killing it pays nobody). */
export function awardTamLoMinionXp(
  world: World,
  minion: { readonly x: number; readonly z: number; readonly teamId: TeamId; readonly minionKind: MinionKind },
  killerId: number,
  events: SimEvent[],
): void {
  awardTamLoLastHitXp(world, killerId, minion, tamLoMinionXp(minion.minionKind), events);
}

/** A non-Nexus structure was destroyed: last-hit rule on a 200 XP pool (minion last hit pays nobody). */
export function awardTamLoStructureXp(world: World, structure: StructureState, killerId: number, events: SimEvent[]): void {
  if (world.config.mode !== 'tamLo' || structure.structureKind === 'nexus') return;
  awardTamLoLastHitXp(world, killerId, structure, structure.structureKind === 'barracks' ? TAM_LO_BARRACKS_XP : TAM_LO_XP_TOWER, events);
}

/** Record fighter -> fighter damage for assists (called with the direct damage hook). */
export function recordTamLoAssist(
  world: World,
  attacker: Pick<FighterState, 'id' | 'teamId'>,
  victim: Pick<FighterState, 'id' | 'teamId'>,
): void {
  if (world.config.mode !== 'tamLo' || !world.tamLo || attacker.teamId === victim.teamId) return;
  const list = world.tamLo.assistLog;
  for (let i = 0; i < list.length; i += 1) {
    const rec = list[i]!;
    if (rec.attackerId === attacker.id && rec.victimId === victim.id) {
      rec.tick = world.tick;
      return;
    }
  }
  list.push({ attackerId: attacker.id, victimId: victim.id, attackerTeam: attacker.teamId, tick: world.tick });
  list.sort((a, b) => (a.attackerId !== b.attackerId ? a.attackerId - b.attackerId : a.victimId - b.victimId));
}

export function pruneTamLoAssistLog(world: World): void {
  const list = world.tamLo?.assistLog;
  if (!list || list.length === 0) return;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (world.tick - list[i]!.tick > TAM_LO_ASSIST_WINDOW_TICKS) list.splice(i, 1);
  }
}

/** Fighters (never the killer) that damaged `victim` in the last 10s and are alive within 20m of it. Sorted by id. */
export function collectTamLoAssists(world: World, victim: FighterState, killerId: number): number[] {
  const list = world.tamLo?.assistLog;
  const out: number[] = [];
  if (!list) return out;
  for (const rec of list) {
    if (rec.victimId !== victim.id || rec.attackerId === killerId || rec.attackerTeam === victim.teamId) continue;
    if (world.tick - rec.tick > TAM_LO_ASSIST_WINDOW_TICKS) continue;
    const a = world.fighters.find((f) => f.id === rec.attackerId);
    if (!a || a.teamId === victim.teamId || !isAliveFighter(a)) continue;
    if (distanceBetween(a, victim) > TAM_LO_XP_KILL_RADIUS) continue;
    if (!out.includes(a.id)) out.push(a.id);
  }
  out.sort((a, b) => a - b);
  return out;
}

/** Drop assist records pointing at a dead victim (called after the kill XP is paid). */
export function clearTamLoAssistsOfVictim(world: World, victimId: number): void {
  const list = world.tamLo?.assistLog;
  if (!list) return;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i]!.victimId === victimId) list.splice(i, 1);
  }
}

/** Hero kill XP = 120 + 25 * victim level by the last-hit rule; assisters get no XP (kill feed only). */
export function awardTamLoKillXp(
  world: World,
  victim: FighterState,
  killerId: number,
  _assists: readonly number[],
  events: SimEvent[],
): void {
  if (world.config.mode !== 'tamLo') return;
  awardTamLoLastHitXp(world, killerId, victim, TAM_LO_XP_KILL_BASE + TAM_LO_XP_KILL_PER_LEVEL * victim.level, events);
  clearTamLoAssistsOfVictim(world, victim.id);
}
