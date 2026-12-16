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

export type TamLoDifficultyTier = 'easy' | 'normal' | 'hard' | 'superHard';

export interface TamLoLevelConfig {
  /** Re-evaluation cadence in ticks (10–15 ticks). */
  readonly recalcIntervalTicks: number;
  /** Reaction delay range [min, max] ticks on urgent transitions. */
  readonly reactionDelayTicks: readonly [number, number];
  /** HP ratio below which the bot retreats and attempts Recall. */
  readonly retreatHpFrac: number;
  /** Minimum local combat advantage score required to engage enemy heroes. */
  readonly engageAdvantageThreshold: number;
  /** Whether the bot checks minion HP <= v2 normal damage to prioritize last-hitting. */
  readonly lastHitMinions: boolean;
  /** Offset along lane from lead ally minion (negative = behind toward home, positive = deeper). */
  readonly standDepthOffsetM: number;
  /** Extra meters Easy bots may wander past outer tower without ally minions. */
  readonly pushWithoutWaveMarginM: number;
  /** Prefer routing through safe stealth bushes when retreating. */
  readonly bushRetreatEscape: boolean;
  /** Group onto the lane with the weakest enemy tower from 8:00 real onward. */
  readonly groupPushAt8Min: boolean;
  /** Proactively use nearby lane bushes for ambush when healthy and waiting. */
  readonly lanerBushAmbush: boolean;
  /** Focus-fire priority on low-HP visible enemy heroes. */
  readonly focusFinishLowHp: boolean;
  // ---- 16aq: smarter "hard" logic (all off for easy/normal; normal == the pre-16aq hard) ----
  /** Sec 1: explicit macro intents with a minimum commitment time, hysteresis and idle detection. */
  readonly purposefulPlan: boolean;
  /** Minimum ticks an intent (farm / push / roam / search) is kept unless danger or opportunity interrupts it. */
  readonly planCommitTicks: number;
  /** Ticks without damage, movement progress or healing before a forced re-plan. */
  readonly idleReplanTicks: number;
  /** Sec 2: help allies on adjacent lanes (roam gank). */
  readonly allyAssist: boolean;
  /** Max walk time (ticks) to start an assist; continuing is allowed 25% longer. */
  readonly assistMaxWalkTicks: number;
  /** Min own HP fraction to start an assist (continuing needs 0.1 less). */
  readonly assistMinHpFrac: number;
  /** Max bots of the team roaming at once (including this bot). */
  readonly assistMaxRoamers: number;
  /** Sec 3: estimate the fight outcome (kill / win window) before chasing or engaging. */
  readonly chaseEval: boolean;
  /** Fight evaluation window in ticks (~3-4 s real). */
  readonly chaseWindowTicks: number;
  /** Ticks a chase / disengage decision is kept unless something big changes. */
  readonly chaseCommitTicks: number;
  /** Sec 4: use every off-cooldown damage skill on minions, towers, barracks and the Tổng đàn. */
  readonly skillOnAll: boolean;
  /** Sec 5: recall only from a safe point; walk away from enemies first. */
  readonly safeRecall: boolean;
  /** Safe-recall clearance (m) from visible enemy heroes. */
  readonly recallSafeEnemyRadius: number;
  /** Safe soft recall below this HP fraction (0 = off). */
  readonly softRecallHpFrac: number;
  /** Sec 6: remember enemies that vanished into a brush and search or avoid it. */
  readonly brushMemory: boolean;
  /** How long (ticks) a vanished enemy is assumed to still be inside its brush. */
  readonly brushMemoryTicks: number;
  // ---- 16ar: shared deterministic team macro planner + walk home when close (hard/superHard only) ----
  /** Enable shared deterministic team-level macro planner (SPLIT / DEFEND_LANE / PUSH_TOWER / GROUP_8MIN). */
  readonly teamMacroPlan: boolean;
  /** Cadence (ticks) for refreshing the team macro plan (~1 s real = 48 ticks). */
  readonly teamPlanUpdateTicks: number;
  /** Minimum hold (ticks) for a non-SPLIT team plan mode unless a major interrupt occurs (8 s real = 384 ticks). */
  readonly teamPlanMinHoldTicks: number;
  /** Walk directly to fountain instead of channeling Recall when walk time <= recall channel (6s) + margin. */
  readonly walkHomeWhenClose: boolean;
  /** Extra margin (real seconds) over the 6s recall channel for choosing to walk home. */
  readonly walkHomeMarginSec: number;
  // ---- 19c: safe long navigation, 12m awareness + 2s vanish prediction, coordinated team ambush ----
  /** Use hazard-aware weighted nav for >20m objective routes (avoiding towers, enemies, solo waves; preferring own jungle/bushes <=30%). */
  readonly safeLongNav: boolean;
  /** Enable coordinated 2-3 bot AMBUSH team plan (bait + 1-2 stealth ambushers). */
  readonly teamAmbush: boolean;
  /** Visible enemy distance (m) always explicitly evaluated for fight / space / retreat and forbidding bush entry. */
  readonly enemyAwarenessRadiusM: number;
  /** Ticks (~4.5s real = 216, >= 4s) to remember & predict vanished enemy position (bush or fog). */
  readonly vanishPredictTicks: number;
}

/**
 * Tam Lộ Tranh Hùng tactical behavior configuration per difficulty tier.
 */
export const TAM_LO_DIFFICULTY_CONFIG: Readonly<Record<TamLoDifficultyTier, TamLoLevelConfig>> = {
  easy: {
    recalcIntervalTicks: 15,
    reactionDelayTicks: [6, 10],
    retreatHpFrac: 0.2,
    engageAdvantageThreshold: -0.55,
    lastHitMinions: false,
    standDepthOffsetM: 1.0,
    pushWithoutWaveMarginM: 14.0,
    bushRetreatEscape: false,
    groupPushAt8Min: false,
    lanerBushAmbush: false,
    focusFinishLowHp: false,
    purposefulPlan: false,
    planCommitTicks: 0,
    idleReplanTicks: 0,
    allyAssist: false,
    assistMaxWalkTicks: 0,
    assistMinHpFrac: 1,
    assistMaxRoamers: 0,
    chaseEval: false,
    chaseWindowTicks: 0,
    chaseCommitTicks: 0,
    skillOnAll: false,
    safeRecall: false,
    recallSafeEnemyRadius: 12,
    softRecallHpFrac: 0,
    brushMemory: false,
    brushMemoryTicks: 0,
    teamMacroPlan: false,
    teamPlanUpdateTicks: 0,
    teamPlanMinHoldTicks: 0,
    walkHomeWhenClose: false,
    walkHomeMarginSec: 0,
    safeLongNav: false,
    teamAmbush: false,
    enemyAwarenessRadiusM: 0,
    vanishPredictTicks: 0,
  },
  // 16aq: 'normal' is exactly the pre-16aq 'hard' (same numbers, none of the new smart flags).
  normal: {
    recalcIntervalTicks: 11,
    reactionDelayTicks: [1, 3],
    retreatHpFrac: 0.3,
    engageAdvantageThreshold: -0.05,
    lastHitMinions: true,
    standDepthOffsetM: -3.0,
    pushWithoutWaveMarginM: 0,
    bushRetreatEscape: true,
    groupPushAt8Min: true,
    lanerBushAmbush: false,
    focusFinishLowHp: true,
    purposefulPlan: false,
    planCommitTicks: 0,
    idleReplanTicks: 0,
    allyAssist: false,
    assistMaxWalkTicks: 0,
    assistMinHpFrac: 1,
    assistMaxRoamers: 0,
    chaseEval: false,
    chaseWindowTicks: 0,
    chaseCommitTicks: 0,
    skillOnAll: false,
    safeRecall: false,
    recallSafeEnemyRadius: 12,
    softRecallHpFrac: 0,
    brushMemory: false,
    brushMemoryTicks: 0,
    teamMacroPlan: false,
    teamPlanUpdateTicks: 0,
    teamPlanMinHoldTicks: 0,
    walkHomeWhenClose: false,
    walkHomeMarginSec: 0,
    safeLongNav: false,
    teamAmbush: false,
    enemyAwarenessRadiusM: 0,
    vanishPredictTicks: 0,
  },
  hard: {
    recalcIntervalTicks: 11,
    reactionDelayTicks: [1, 3],
    retreatHpFrac: 0.3,
    engageAdvantageThreshold: -0.05,
    lastHitMinions: true,
    standDepthOffsetM: -3.0,
    pushWithoutWaveMarginM: 0,
    bushRetreatEscape: true,
    groupPushAt8Min: true,
    lanerBushAmbush: false,
    focusFinishLowHp: true,
    purposefulPlan: true,
    planCommitTicks: 168,
    idleReplanTicks: 192,
    allyAssist: true,
    assistMaxWalkTicks: 528,
    assistMinHpFrac: 0.5,
    assistMaxRoamers: 2,
    chaseEval: true,
    chaseWindowTicks: 192,
    chaseCommitTicks: 144,
    skillOnAll: true,
    safeRecall: true,
    recallSafeEnemyRadius: 14,
    softRecallHpFrac: 0.45,
    brushMemory: true,
    brushMemoryTicks: 216,
    teamMacroPlan: true,
    teamPlanUpdateTicks: 48,
    teamPlanMinHoldTicks: 384,
    walkHomeWhenClose: true,
    walkHomeMarginSec: 1.0,
    safeLongNav: true,
    teamAmbush: true,
    enemyAwarenessRadiusM: 12.0,
    vanishPredictTicks: 216,
  },
  superHard: {
    recalcIntervalTicks: 10,
    reactionDelayTicks: [0, 2],
    retreatHpFrac: 0.35,
    engageAdvantageThreshold: -0.08,
    lastHitMinions: true,
    standDepthOffsetM: -3.0,
    pushWithoutWaveMarginM: 0,
    bushRetreatEscape: true,
    groupPushAt8Min: true,
    lanerBushAmbush: true,
    focusFinishLowHp: true,
    purposefulPlan: true,
    planCommitTicks: 144,
    idleReplanTicks: 160,
    allyAssist: true,
    assistMaxWalkTicks: 576,
    assistMinHpFrac: 0.5,
    assistMaxRoamers: 2,
    chaseEval: true,
    chaseWindowTicks: 192,
    chaseCommitTicks: 120,
    skillOnAll: true,
    safeRecall: true,
    recallSafeEnemyRadius: 14,
    softRecallHpFrac: 0.5,
    brushMemory: true,
    brushMemoryTicks: 240,
    teamMacroPlan: true,
    teamPlanUpdateTicks: 48,
    teamPlanMinHoldTicks: 384,
    walkHomeWhenClose: true,
    walkHomeMarginSec: 1.0,
    safeLongNav: true,
    teamAmbush: true,
    enemyAwarenessRadiusM: 12.0,
    vanishPredictTicks: 216,
  },
};
