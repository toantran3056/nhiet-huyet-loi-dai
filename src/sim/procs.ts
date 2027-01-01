import { getCharacter } from './characters';
import { LONG_QUYEN_CHANCE_BONUS, RAGE_CHANCE_BONUS, TLC_SUPER_HARD_CHANCE_BONUS } from './config';
import { findAnyCombatTarget } from './entity';
import { nextRandom } from './rng';
import { NO_CHUONG_CHANCE_HIGH, NO_CHUONG_HIGH_COMBO } from './skills';
import type { FighterState, FighterTier, World } from './types';

/** Adjust a character ability probability for Nộ (+0.05), superHard (+0.05), and Kim Long Quyển (+0.15), clamped to [0, 1]. */
export function rageAdjustedChance(
  baseChance: number,
  fighter: Pick<FighterState, 'rageTicks'> & {
    readonly tier?: FighterTier;
    readonly characterId?: string | null;
    readonly longQuyenTicks?: number;
  },
): number {
  let raw = baseChance;
  if (fighter.rageTicks > 0) raw += RAGE_CHANCE_BONUS;
  if (fighter.tier === 'superHard') raw += TLC_SUPER_HARD_CHANCE_BONUS;
  if ((fighter.longQuyenTicks ?? 0) > 0 && fighter.characterId === 'thietThuong') {
    raw += LONG_QUYEN_CHANCE_BONUS;
  }
  return Math.max(0, Math.min(1, raw));
}

/** 16d: bot-tier scale for proc chances. 'damage' = procs that add damage (crit, multi-hit, hút máu); 'avoid' = dodge/reflect. */
export type ProcChanceKind = 'damage' | 'avoid';

/**
 * Absolute percentage-point penalty (16d rev): normal bots −15 points on damage and avoid chances;
 * easy bots −25 points on damage, −30 points on avoid. human/hard/superHard unchanged.
 */
export function procChancePenalty(fighter: { readonly tier?: FighterTier }, kind: ProcChanceKind): number {
  if (fighter.tier === 'normal') return 0.15;
  if (fighter.tier === 'easy') return kind === 'damage' ? 0.25 : 0.3;
  return 0;
}

/** Rage/superHard/Kim Long Quyển-adjusted chance minus the tier penalty (percentage points), clamped to [0, 1]. */
export function scaledProcChance(
  baseChance: number,
  fighter: Pick<FighterState, 'rageTicks'> & {
    readonly tier?: FighterTier;
    readonly characterId?: string | null;
    readonly longQuyenTicks?: number;
  },
  kind: ProcChanceKind,
): number {
  return Math.max(0, Math.min(1, rageAdjustedChance(baseChance, fighter) - procChancePenalty(fighter, kind)));
}

/** Debug-only: force these proc ids on every roll (offline `?forceProc=`); never set online. */
let forcedProcs: readonly string[] | null = null;
/** `[]` forces no procs; `null` restores normal rolling. */
export function setForcedProcs(ids: readonly string[] | null): void {
  forcedProcs = ids;
}
/** 16s: the forced list (null = normal rolling), so once-per-cast abilities outside rollProcs honour it too. */
export function getForcedProcs(): readonly string[] | null {
  return forcedProcs;
}

/**
 * Roll a character's procs for `skillId`. Consumes exactly one RNG draw per exclusive group,
 * one per independent proc and one per upgrade proc (Liệt Phong, Song Diệu, Liên Sát), so the RNG stream does not
 * depend on outcomes. `targetId` (16r) lets `vsChar` procs (Khắc Chế) apply only against their character.
 */
export function rollProcs(world: World, fighter: FighterState, skillId: string, targetId?: number): string[] {
  const procs = getCharacter(fighter.characterId, world.config.balance, world.config.mode).procs.filter((p) => p.skillId === skillId);
  if (procs.length === 0) return [];
  // 16s v2 Phá Khí: every attack proc / passive of the fighter is off (no draws are consumed).
  if (fighter.phaKhiTicks > 0) return [];
  const out: string[] = [];

  const exclusive = procs.filter((p) => p.group === 'exclusive' && p.upgradeOf === undefined);
  if (exclusive.length > 0) {
    const roll = nextRandom(world.rngState);
    world.rngState = roll.nextState;
    const chances = exclusive.map((p) =>
      p.status ? rageAdjustedChance(p.chance, fighter) : scaledProcChance(p.chance, fighter, 'damage'),
    );
    const total = chances.reduce((a, b) => a + b, 0);
    const scale = total > 1 ? 1 / total : 1;
    let acc = 0;
    for (let i = 0; i < exclusive.length; i += 1) {
      acc += chances[i]! * scale;
      if (roll.value < acc) {
        out.push(exclusive[i]!.id);
        break;
      }
    }
  }
  const target = targetId !== undefined ? findAnyCombatTarget(world, targetId) : undefined;
  for (const p of procs) {
    if (p.group !== 'independent' || p.upgradeOf !== undefined) continue;
    const roll = nextRandom(world.rngState);
    world.rngState = roll.nextState;
    // Nộ Chưởng on the Chưởng cast: 65% (v2: 55%) with combo stack 4-5, else the base 35%.
    const baseChance =
      p.id === 'noChuong' && skillId === 'chuong' && fighter.combo >= NO_CHUONG_HIGH_COMBO
        ? (p.highChance ?? NO_CHUONG_CHANCE_HIGH)
        : p.chance;
    const chance = p.status ? rageAdjustedChance(baseChance, fighter) : scaledProcChance(baseChance, fighter, 'damage');
    if (p.needCombo !== undefined && fighter.combo < p.needCombo) continue;
    if (p.vsChar !== undefined && (target === undefined || target.characterId !== p.vsChar)) continue;
    if (roll.value < chance) out.push(p.id);
  }
  // 16r upgrade procs: only meaningful when their parent fired; the draw is always consumed.
  for (const p of procs) {
    if (p.upgradeOf === undefined) continue;
    const roll = nextRandom(world.rngState);
    world.rngState = roll.nextState;
    if (out.includes(p.upgradeOf) && roll.value < scaledProcChance(p.chance, fighter, 'damage')) out.push(p.id);
  }

  if (forcedProcs !== null) {
    const forced = forcedProcs.filter((id) => procs.some((p) => p.id === id));
    return forced;
  }
  return out;
}

// Phong Lôi proc numbers (derived from the 280 total damage of a cast).
export const NHAT_DIEM_BONUS = 560; // 200% of 280
export const BAO_KICH_BONUS = 224; // 80% of 280
export const NGU_TINH_RADIUS = 6;
export const NGU_TINH_MAX_TARGETS = 4;
export const NGU_TINH_HIT_DAMAGE = 280;
/** Shared ticks from Phong Lôi commit (spear launch) until flying spears touch target(s) in both sim & VFX. */
export const SPEAR_FLIGHT_TICKS = 36;
