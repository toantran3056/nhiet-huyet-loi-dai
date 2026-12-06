import type { AiDifficulty } from './flow';

export type AiMovementStyle = 'close_stroll' | 'approach_retreat' | 'edge_sidestep';
export type AiNormalAttackStyle = 'frequent' | 'mixed' | 'bait_cancel';

export interface AiLevelConfig {
  /** Min/max reaction delay in ticks when responding to round start, hits, or neutral states. */
  readonly reactionDelayTicks: readonly [number, number];
  /** Whether AI attempts to kẹp skills inside the cancel window. */
  readonly canKep: boolean;
  /** Target post-step cast tick inside the 8-tick kẹp window [22..29] (center = 25.5). */
  readonly kepTargetTick: number;
  /** Standard deviation (ticks) for normal-distributed kẹp cancel timing around kepTargetTick. */
  readonly kepTimingStdDev: number;
  /** Inclusive kẹp stack count range before releasing (Normal: [2, 3]). Null when dynamic. */
  readonly targetKepCountRange: readonly [number, number] | null;
  /** Release when estimated 6-hit release damage >= opponent.hp + heal buffer in 36t window (Hard). */
  readonly releaseOnLethalWithPotionBuffer: boolean;
  /** Release when bank age exceeds this many seconds (Hard: > 6.5s). */
  readonly releaseExpireGuardSec: number;
  /** Minimum MP required before attempting a kẹp so MP remains for the release skill. */
  readonly minMpForKep: number;
  /** HP ratio trigger (< fraction * maxHp) for drinking HP potion, or null to use heal deficit. */
  readonly hpPotionFractionThreshold: number | null;
  /** Drink HP potion when hp <= maxHp - hpPotionHeal and cooldown is ready (Hard). */
  readonly optimalPotionAtHealDeficit: boolean;
  /** Extra reaction delay added when drinking HP potion (Easy). */
  readonly extraPotionDelayTicks: readonly [number, number];
  /** Drink immediately with 0 reaction delay when hit by a large damage burst (>= hpPotionHeal). */
  readonly instantPotionOnBigHit: boolean;
  /** Drink immediately whenever off CD while taking release hits with multiplier >= this value (null = off). */
  readonly instantPotionOnReleaseMult: number | null;
  /** Neutral positioning behavior. */
  readonly movementStyle: AiMovementStyle;
  /** Preferred combat distance band [min, max] in meters. */
  readonly preferredRange: readonly [number, number];
  /** Chance to take a movement/spacing step between attacks. */
  readonly repositionChance: number;
  /** How normal attacks are used. */
  readonly normalAttackStyle: AiNormalAttackStyle;
  /** Ratio of picking normal attack when available. */
  readonly normalAttackRatio: number;
  /** Cancel normal attacks mid-animation to bait/cut recovery. */
  readonly cancelNormalBait: boolean;
  /** Sidestep laterally when opponent is casting a skill. */
  readonly sidestepOnOpponentCast: boolean;
}

/**
 * Central tunable AI behavior table for Easy / Normal / Hard levels (PLAN.md Phase 7).
 */
export const AI_DIFFICULTY_CONFIG: Readonly<Record<AiDifficulty, AiLevelConfig>> = {
  easy: {
    reactionDelayTicks: [35, 55],
    canKep: false,
    kepTargetTick: 25.5,
    kepTimingStdDev: 0,
    targetKepCountRange: null,
    releaseOnLethalWithPotionBuffer: false,
    releaseExpireGuardSec: 7.0,
    minMpForKep: 0,
    hpPotionFractionThreshold: 0.35,
    optimalPotionAtHealDeficit: false,
    extraPotionDelayTicks: [20, 40],
    instantPotionOnBigHit: false,
    instantPotionOnReleaseMult: null,
    movementStyle: 'close_stroll',
    preferredRange: [1.4, 2.3],
    repositionChance: 0.15,
    normalAttackStyle: 'frequent',
    normalAttackRatio: 0.45,
    cancelNormalBait: false,
    sidestepOnOpponentCast: false,
  },
  normal: {
    reactionDelayTicks: [18, 30],
    canKep: true,
    kepTargetTick: 27.5,
    kepTimingStdDev: 7.5,
    targetKepCountRange: [2, 3],
    releaseOnLethalWithPotionBuffer: false,
    releaseExpireGuardSec: 6.4,
    minMpForKep: 40,
    hpPotionFractionThreshold: 0.5,
    optimalPotionAtHealDeficit: false,
    extraPotionDelayTicks: [0, 0],
    instantPotionOnBigHit: false,
    instantPotionOnReleaseMult: 3,
    movementStyle: 'approach_retreat',
    preferredRange: [1.5, 2.6],
    repositionChance: 0.62,
    normalAttackStyle: 'mixed',
    normalAttackRatio: 0.62,
    cancelNormalBait: false,
    sidestepOnOpponentCast: false,
  },
  hard: {
    reactionDelayTicks: [8, 14],
    canKep: true,
    kepTargetTick: 25.5,
    kepTimingStdDev: 2,
    targetKepCountRange: null,
    releaseOnLethalWithPotionBuffer: true,
    releaseExpireGuardSec: 6.5,
    minMpForKep: 40,
    hpPotionFractionThreshold: null,
    optimalPotionAtHealDeficit: true,
    extraPotionDelayTicks: [0, 0],
    instantPotionOnBigHit: true,
    instantPotionOnReleaseMult: 3,
    movementStyle: 'edge_sidestep',
    preferredRange: [2.55, 2.9],
    repositionChance: 0.45,
    normalAttackStyle: 'bait_cancel',
    normalAttackRatio: 0.55,
    cancelNormalBait: true,
    sidestepOnOpponentCast: true,
  },
};
