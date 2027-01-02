import { hypot2 } from '../sim/hypot';
import { createMoveSettler, type SettleContext } from './tamLoSettle';
import { aiBatchId } from './aiBatch';
import {
  BAO_DOC_V2_VULN_MULT,
  CHIEN_HON_DEALT_MULT,
  DEFAULT_CHARACTER_ID,
  NO_TAM_DEALT_MULT,
  SKILL_BASE_DAMAGE_V2,
  TU_LUC_DMG_MULT,
  effectiveRange,
  getCharacter,
} from '../sim/characters';
import { RAGE_DAMAGE_DEALT_MULT, TLC_FIGHTER_RADIUS, TOC_KICH_BASE_DMG_MULT, TOC_KICH_SPEED_MULT } from '../sim/config';
import { bossExtraRadius, isActorActive, isFighterActive } from '../sim/entity';
import {
  BACH_PHONG_F1_BASE_DAMAGE,
  BACH_PHONG_F1_SKILL,
  BACH_PHONG_F2_SKILL,
  BIG_ARROW_LENGTH_M,
  BIG_ARROW_SIZE,
  BIG_ARROW_TIP_OFFSET_X,
  CHUONG_COMBO_BONUS,
  CHUONG_SKILL,
  COT_TRAN_MIN_HP,
  COT_TRAN_MIN_LEVEL,
  COT_TRAN_RADIUS,
  COT_TRAN_SKILL,
  COT_TRAN_DRAIN_PER_SEC,
  COT_TRAN_PULSE_INTERVAL_TICKS,
  cotTranCreepDamageAtLevel,
  cotTranDamageAtLevel,
  CUONG_KHI_SKILL,
  CUONG_KHI_MIN_LEVEL,
  CUONG_KHI_SPEED_MULT,
  DAO_PHAP_SKILL,
  HOI_XUAN_DMG_MULT,
  KIEM_PHAP_SKILL,
  kinhCongSpeedMultOf,
  LIEN_TIEN_SKILL,
  LONG_QUYEN_DMG_MULT,
  LONG_QUYEN_MIN_LEVEL,
  LONG_QUYEN_RANGE_BONUS,
  LONG_QUYEN_SKILL,
  LUOT_NINJA_SKILL,
  LUOT_SKILL,
  NHAT_KICH_SKILL,
  NORMAL_SKILL,
  PHONG_LOI_SKILL,
  QUYEN_LIEN_BONUS,
  QUYEN_LIEN_DAMAGE,
  QUYEN_LIEN_SKILL,
  SUY_NHUOC_DMG_MULT,
  SUY_NHUOC_VULN_MULT,
  THAN_CHUONG_SKILL,
  thienMaDamageOf,
  THIEN_KIEM_DMG_MAX,
  THIEN_KIEM_DMG_MIN,
  THIEN_KIEM_MIN_LEVEL,
  THIEN_KIEM_RANGE,
  THIEN_KIEM_SKILL,
  THIEN_LOI_MAX_PER_HERO,
  THIEN_LOI_MIN_LEVEL,
  THIEN_LOI_SKILL,
  THIEN_LOI_TOTAL_MAX,
  THIEN_LOI_TOTAL_MIN,
  THIEN_MA_PER_LEVEL_BONUS,
  THIEN_MA_QUANG_HUYET_SKILL,
  XUYEN_VAN_TIEN_CHARGE_TICKS,
  XUYEN_VAN_TIEN_DMG_MAX,
  XUYEN_VAN_TIEN_DMG_MIN,
  XUYEN_VAN_TIEN_MIN_AIM_DIST,
  XUYEN_VAN_TIEN_SKILL,
  XUYEN_VAN_TIEN_SPEED_MULT,
  getSkillFor as getSkillForMode,
  skillBaseTotal,
} from '../sim/skills';
import {
  TAM_LO_ARENA_HALF_SIZE,
  TAM_LO_BUSHES,
  TAM_LO_FOUNTAIN_RADIUS,
  TAM_LO_FOUNTAINS,
  TAM_LO_HERO_VISION_RADIUS,
  TAM_LO_HOMES,
  TAM_LO_LANE_POLYLINES,
  TAM_LO_MINION_SPEED,
  TAM_LO_PRESSURE_START_TICKS,
  TAM_LO_RECALL_REAL_SEC,
  TAM_LO_STRUCTURES,
  TAM_LO_TICKS_PER_REAL_SEC,
  TAM_LO_TOWER_HEAT_MAX_STACKS,
  TAM_LO_TOWER_HEAT_STEP,
  type TamLoPoint,
} from '../sim/tamLo/mapConfig';
import {
  isMinionActive,
  isStructureActive,
  isStructureInvulnerable,
  nearestPointOnLane,
  tamLoStructureDmgMult,
} from '../sim/tamLo/tamLo';
import {
  ITEM_SIEGE_BONUS,
  TAM_LO_ACTIVE_ITEM_ID,
  TAM_LO_ITEM_SLOTS,
  TAM_LO_POTION_ID,
  TAM_LO_POTION_MAX,
  TAM_LO_WARD_ID,
  TAM_LO_WARD_MAX_HELD,
  hasTamLoItem,
  isFighterShopping,
  quoteTamLoBuy,
  tamLoItemDamageMult,
  tamLoItemDefenseMult,
  tamLoItemSpeedMult,
} from '../sim/tamLo/items';
import { TAM_LO_MELEE_DMG, TAM_LO_RANGED_DMG, computeCharacterBaseDpsV2 } from '../sim/tamLo/balance';
import {
  tamLoLevelDamageMult,
  tamLoLevelDefenseMult,
  tamLoTowerDamageVsFighter,
  tamLoUltDamage,
} from '../sim/tamLo/levels';
import { SUB_FLASH_RANGE, tamLoSubSkillDamageMult } from '../sim/tamLo/subSkills';
import { tamLoBuildFor } from '../sim/tamLo/itemBuilds';
import {
  isTamLoWallClass,
  TAM_LO_CELL_BUSH,
  TAM_LO_CELL_GRASS,
  TAM_LO_GRID,
  TAM_LO_GRID_CELL,
  TAM_LO_GRID_SIZE,
  tamLoCellAt,
  tamLoCellIndexOf,
} from '../sim/tamLo/mapGrid';
import {
  isTamLoBodyClearAt,
  isTamLoNavSegmentClear,
  isTamLoSegmentClear,
  nearestTamLoWalkablePoint,
  TAM_LO_BODY_RADIUS,
  tamLoNextWaypoint,
  tamLoStructureBlockRadius,
  type TamLoNavStructure,
} from '../sim/tamLo/nav';
import { getTamLoBushIndex, isActorVisibleToTeam, isTamLoPointVisibleToTeam } from '../sim/tamLo/vision';
import type {
  CombatTarget,
  Command,
  FighterState,
  MinionState,
  MonsterState,
  SimEvent,
  SkillDef,
  StructureState,
  TamLoLaneId,
  TamLoWardState,
  TeamId,
  World,
} from '../sim/types';
import type { AiAllyView, AiObservation, AiOpponentView, AiSelfView } from './ai';
import {
  TAM_LO_DIFFICULTY_CONFIG,
  TAM_LO_JUNGLE_CONFIG,
  type TamLoJungleLevelConfig,
  type TamLoDifficultyTier,
  type TamLoLevelConfig,
} from './aiConfig';
import { getOpponentProfile, isHeavyWindupSkill } from './aiKnowledge';
import { createAiRng } from './aiRng';
import { clampSafeArenaPoint } from './aiTeam';
import {
  TLC_ALLY_SEPARATION_RADIUS,
  computeAllySeparation,
  createTlcBotPersonality,
  findFighterFast,
  type TlcBotPersonality,
} from './aiTlc';
import type { AiDifficulty } from './flow';
import {
  tamLoEarlyBurst,
  isTamLoBossKind,
  isTamLoRetreatClear,
  isTamLoStealKind,
  pickTamLoStealLurkSpot,
  shouldStartTamLoSteal,
  shouldStrikeTamLoSteal,
  tamLoStealRetreatPoint,
  TAM_LO_STEAL_ALLY_REACH_SEC,
  TAM_LO_STEAL_ENEMY_NEAR_M,
  TAM_LO_STEAL_HP_MEMORY_SEC,
  TAM_LO_STEAL_MIN_HP_FRAC,
  TAM_LO_STEAL_START_M,
  TAM_LO_CAMP_DPS_EFFICIENCY,
  TAM_LO_CAMP_SKIP_TICKS,
  TAM_LO_CAMP_HOLD_ENEMY_M,
  TAM_LO_BOSS_COMMIT_ENEMY_M,
  TAM_LO_BOSS_COMMIT_MIN_HP_FRAC,
  TAM_LO_BOSS_DAMAGER_RECENT_SEC,
  TAM_LO_BOSS_PARTICIPANT_M,
  TAM_LO_OBJ_ARRIVE_HORIZON_SEC,
  TAM_LO_OBJ_GIVE_UP_SEC,
  estimateTamLoBossGroupFight,
  shouldCommitTamLoBoss,
  shouldGiveUpTamLoObjectiveWait,
  estimateTamLoCampFight,
  shouldHoldTamLoCamp,
  shouldStartTamLoCamp,
  tamLoPotionHealOver,
  type TamLoCampFightEstimate,
  campMonstersOf,
  campNearEnemyTower,
  campReadyInTicks,
  decideTamLoInvade,
  enemyCampIndices,
  findTamLoGankTarget,
  hasAlliedWardNear,
  isCampUp,
  isOnTeamHalf,
  laneDistOf,
  nearestLaneOf,
  objectiveStagePoint,
  objectiveWardTargets,
  ownCampIndices,
  pickTamLoGankLane,
  pickTamLoJunglerId,
  pickTamLoObjectiveHelpers,
  pickTamLoWardPoint,
  planTamLoJungleRoute,
  TAM_LO_CAMP_G,
  TAM_LO_CAMP_H,
  tamLoDuelPower,
  tamLoObjectiveState,
  tamLoTeamJungleIntel,
  type TamLoObjectiveState,
  type TamLoTeamJungleIntel,
} from './aiTamLoJungle';
import { JUNGLE_CAMP_I1, JUNGLE_CAMP_I2, JUNGLE_SLAM_RADIUS, TAM_LO_JUNGLE_CAMPS } from '../sim/tamLo/jungle';
import { shouldSwitchTamLoTask, type TamLoTaskKind, type TamLoTaskOption } from './aiTamLoPriority';
import { isTamLoWardSpotValid, isTamLoWardTargetId, isTamLoWardVisibleToTeam, quantizeWardCoord, tamLoWardTargetId } from '../sim/tamLo/wards';

/** 26a: bots break enemy wards within this radius when no enemy hero is visible within the safe distance. */
const TAM_LO_AI_WARD_BREAK_RADIUS_M = 6;
const TAM_LO_AI_WARD_BREAK_SAFE_ENEMY_M = 10;

/** 23a: aiTamLo only runs in Tam Lộ, so every skill lookup uses the Tam Lộ skill table (Thần Chưởng / Đại phu radii / Thiên Mã). */
function getSkillFor(fighter: Parameters<typeof getSkillForMode>[0], skillId: string): SkillDef | undefined {
  return getSkillForMode(fighter, skillId, undefined, undefined, 'tamLo');
}

export type TamLoRole = TamLoLaneId | 'roam';

export const TAM_LO_TOWER_SAFE_MARGIN = 1.5;
export const TAM_LO_TOWER_EXIT_MARGIN = 4.0;
/** 100: at least this HP share (and not outnumbered) to farm / fight right outside an enemy tower's ring. */
export const TAM_LO_PRESS_HP = 0.45;
export const TAM_LO_TOWER_HOLD_TICKS = 120; // >= 2.0s sim (2.5s real) tower pullback lock
export const TAM_LO_SURVIVE_COMMIT_TICKS = 90; // >= 1.5s sim (1.875s real) retreat commit
export const TAM_LO_ENGAGE_MIN_COMMIT_TICKS = 48; // 29: >= 1.0s real engage commit (was 36 = 0.75s)
export const TAM_LO_DUEL_INITIATIVE_BONUS = 0.15;
/** After leaving SỐNG CÒN, re-entering GIAO TRANH needs +25% (not +10%) for 3 real seconds: no retreat-then-turn-back. */
export const TAM_LO_REENGAGE_COOLDOWN_TICKS = 144;
export const TAM_LO_TOWER_PUSH_CLEAR_RADIUS = 14.0;
export const TAM_LO_TOWER_DEFEND_RADIUS = 40.0;
export const TAM_LO_ENGAGE_TRIGGER_RADIUS = 10.0;
export const TAM_LO_ADVANTAGE_SCAN_RADIUS = 15.0;
export const TAM_LO_RECALL_SAFE_ENEMY_RADIUS = 12.0;
export const TAM_LO_RECALL_SAFE_MINION_RADIUS = 7.5;
export const TAM_LO_BUSH_AVOID_HP_FRAC = 0.5;
export const TAM_LO_LAST_SEEN_MEMORY_TICKS = 6 * TAM_LO_TICKS_PER_REAL_SEC; // 288 ticks = 6s real
export const TAM_LO_HUMAN_LANE_DETECT_TICKS = 20 * TAM_LO_TICKS_PER_REAL_SEC; // 960 ticks = 20s real
export const TAM_LO_SAFE_NAV_THRESHOLD_M = 20.0;
export const TAM_LO_ENEMY_AWARENESS_RADIUS = 12.0;
export const TAM_LO_ENEMY_NAV_MEMORY_TICKS = 4 * TAM_LO_TICKS_PER_REAL_SEC; // 192 ticks = 4s real
export const TAM_LO_VANISH_MEMORY_TICKS = Math.round(4.5 * TAM_LO_TICKS_PER_REAL_SEC); // 216 ticks = 4.5s real (>= 4s)
export const TAM_LO_RECENT_ATTACKER_TICKS = 4 * TAM_LO_TICKS_PER_REAL_SEC; // 192 ticks = 4s real
// 21b: step INTO the bush a close enemy just vanished into (hard only)
export const TAM_LO_BUSH_CHASE_RADIUS_M = 8.0; // vanish point within 8m of the bot
export const TAM_LO_BUSH_CHASE_TICKS = Math.round(1.5 * TAM_LO_TICKS_PER_REAL_SEC); // 72 ticks = 1.5s real inside-search window
export const TAM_LO_BUSH_CHASE_INSIDE_TICKS = 20; // > one 15-tick vision refresh spent inside without sight -> enemy left
export const TAM_LO_BUSH_EDGE_IDLE_TICKS = 18; // < 24 ticks (0.5s real): never stand still at a bush rim with a hidden enemy
export const TAM_LO_STEALTH_COST_MULT = 0.78;
// 21d: decisive group play (hard only)
export const TAM_LO_GROUP_CONTACT_RADIUS_M = 9.0;
export const TAM_LO_TEAM_FOCUS_RADIUS_M = 10.0; // bots this close to an enemy add their burst to "can we kill it now"
export const TAM_LO_TEAM_FOCUS_KILL_SEC = 2.5; // focus fire: killable by the group within 2.5s
export const TAM_LO_TEAM_DIVE_KILL_SEC = 2.0; // tower dive: killable by the group within 2s
/** 93b: coordinated group tower dive / hold constants. */
export const TAM_LO_DIVE_GROUP_RADIUS_M = 16.0;
export const TAM_LO_TOWER_GROUP_HOLD_TICKS = 3 * TAM_LO_TICKS_PER_REAL_SEC; // 144 ticks = 3.0s real hold
export const TAM_LO_TOWER_DIVE_KILL_SEC = 3.0; // travel + burst window for a coordinated group dive
export const TAM_LO_TOWER_DIVE_STAGGER_TICKS = 20; // <= 0.42s real follow-up after tank enters (well within 1.5s)
export const TAM_LO_TOWER_DIVE_MAX_TICKS = 5 * TAM_LO_TICKS_PER_REAL_SEC; // 240 ticks = 5.0s real safety cap
export const TAM_LO_THIEN_KIEM_AVOID_HP = THIEN_KIEM_DMG_MAX + 50; // keep > 5m from Kiếm Khách F2 threat
export const TAM_LO_BIG_ARROW_DODGE_HORIZON_SEC = 1.2;
const NINJA_RAGE_DPS_MULT = TOC_KICH_SPEED_MULT * TOC_KICH_BASE_DMG_MULT; // 1.4 * 1.1 = 1.54
const LONG_QUYEN_DUEL_DPS_MULT = LONG_QUYEN_DMG_MULT * 1.11; // x1.15 dmg + ~20pp proc value
export const TAM_LO_GROUP_FIGHT_RADIUS_M = 14.0; // heroes this close to the fight point count in the group strength
export const TAM_LO_GROUP_ARRIVE_SEC = 3.0; // ... plus heroes that can walk in within 3s
export const TAM_LO_OUTNUMBER_RATIO = 1.6; // group strength ratio that counts as outnumbering
export const TAM_LO_OUTNUMBER_SURVIVE_HP = 0.2; // outnumbering: survive only at <= 20% HP with no ally within 6m
export const TAM_LO_OUTNUMBER_ALONE_M = 6.0;
export const TAM_LO_HOME_TOWER_HOLD_MARGIN_M = 4.0; // "inside own tower ring" = within ring + 4m (one step back in)
export const TAM_LO_HOME_TOWER_LEASH_M = 3.0; // holding the tower: engage heroes within ring + 3m (or hitting us)
export const TAM_LO_HOME_TOWER_THREAT_M = 9.0; // ... when the threat is within ring + 9m (it has to come under the tower)
export const TAM_LO_HOME_TOWER_RETREAT_HP = 0.25;
/** 97: a bot that just ran to its tower (or is weak / outnumbered there) fights only from inside the ring for this long. */
export const TAM_LO_HOME_LEASH_TICKS = 8 * TAM_LO_TICKS_PER_REAL_SEC;
export const TAM_LO_HOME_LEASH_HP = 0.5;
export const TAM_LO_HOME_LEASH_KEEP_TICKS = 4 * TAM_LO_TICKS_PER_REAL_SEC;
export const TAM_LO_HOME_TOWER_BREAK_RETREAT_HP = 0.4; // a retreat already running ends at the own tower only >= 40% HP // inside own tower ring: retreat only at <= 25% HP (or adv <= -0.25)
export const TAM_LO_PUSH_MIN_KILLS = 2; // push after >= 2 enemy hero kills in one fight ...
export const TAM_LO_PUSH_KILL_WINDOW_TICKS = 12 * TAM_LO_TICKS_PER_REAL_SEC; // ... within 12s ...
export const TAM_LO_PUSH_MIN_ALLIES = 3; // ... with >= 3 allies alive within 20m
export const TAM_LO_PUSH_ALLY_RADIUS_M = 20.0;
export const TAM_LO_PUSH_STOP_RESPAWN_TICKS = 8 * TAM_LO_TICKS_PER_REAL_SEC; // stop when an enemy respawns in <= 8s
export const TAM_LO_PUSH_STOP_GROUP_HP = 0.4; // ... or group HP < 40%
export const TAM_LO_SCORE_FOCUS_KILL = 260; // 20b target score bonus: killable by the group within 2.5s
export const TAM_LO_SCORE_ALLY_TARGET = 90; // ... an ally within 10m of it is already hitting it
export const TAM_LO_SCORE_TOWER_DIVER = 150; // ... it stands in our tower ring
export const TAM_LO_HOP_DEADBAND_M = 1.6; // hard objective moves: an idle bot ignores a destination closer than this
// 22b: hitting an enemy tower while our minions tank it; safe recall
export const TAM_LO_SIEGE_ENTER_HP = 0.4; // enter at >= 40% HP ...
export const TAM_LO_SIEGE_LEAVE_HP = 0.35; // ... leave below 35%
export const TAM_LO_SIEGE_HERO_RADIUS_M = 12.0; // no enemy hero (seen, or remembered <= 3s) within 12m of the tower
export const TAM_LO_SIEGE_HERO_MEMORY_TICKS = 3 * TAM_LO_TICKS_PER_REAL_SEC;
export const TAM_LO_SIEGE_ENTER_SCAN_M = 22.0; // towers this close are considered
export const TAM_LO_SIEGE_HOLD_TICKS = 36; // an enter / leave decision is held >= 36 ticks (danger exits are immediate)
export const TAM_LO_SIEGE_LAST_MINION_HP = 0.25; // <= 1 minion left under 25% HP -> the tower turns to us next: leave
export const TAM_LO_SAFE_RECALL_VIS_M = 22.0; // recall: no visible enemy hero within 22m ...
export const TAM_LO_SAFE_RECALL_MEM_M = 18.0; // ... no remembered / hidden attacker within 18m in the last 4s ...
export const TAM_LO_SAFE_RECALL_MEM_TICKS = 4 * TAM_LO_TICKS_PER_REAL_SEC;
export const TAM_LO_SAFE_RECALL_MARGIN_M = 4.0; // ... nearest enemy >= its speed x recall time left + 4m
export const TAM_LO_SAFE_RECALL_BACK_M = 4.0; // safe point: own tower centre moved 4m toward home
export const TAM_LO_RECALL_CANCEL_ENEMY_M = 18.0; // channel: an enemy hero within 18m cancels it
export const TAM_LO_RECALL_RETRY_MOVE_M = 8.0; // after a cancel: walk >= 8m (or into an own tower ring) first
export const TAM_LO_PUSH_MAX_TICKS = 45 * TAM_LO_TICKS_PER_REAL_SEC; // >= 2 bots this close to an enemy = already fighting it (no ambush) // 1 / 0.78 = 1.282 <= 1.30 (+30% detour limit)
export const TAM_LO_AMBUSH_MAX_DIST_M = 35.0;
export const TAM_LO_AMBUSH_MAX_ETA_SEC = 8.0;
export const TAM_LO_AMBUSH_SETUP_TIMEOUT_TICKS = 12 * TAM_LO_TICKS_PER_REAL_SEC; // 576 ticks = 12s real
/** 100: extra wait of the dive followers while the tank is still in a skill. */
export const TAM_LO_TOWER_DIVE_TANK_BUSY_TICKS = 60;
export const TAM_LO_AMBUSH_PATIENCE_TICKS = 3 * TAM_LO_TICKS_PER_REAL_SEC;
export const TAM_LO_AMBUSH_COOLDOWN_TICKS = 30 * TAM_LO_TICKS_PER_REAL_SEC; // 1440 ticks = 30s real

// ---- 20b: continuous target scoring + escape-route evaluation (hard / superHard only) ----
/** Every enemy hero seen (or that hit us) within this radius is scored as a target and counted in the advantage. */
export const TAM_LO_TARGET_SCORE_RADIUS = 12.0;
/** Damage-taken window used by the target score and the "drained by a non-target" rule (2s real). */
export const TAM_LO_TARGET_DAMAGE_WINDOW_TICKS = 2 * TAM_LO_TICKS_PER_REAL_SEC; // 96
/** A new target must score >= 25% more than the current one ... */
export const TAM_LO_TARGET_SWITCH_RATIO = 1.25;
/** ... and the current one must have been held >= 0.75s real (anti-flip). */
export const TAM_LO_TARGET_MIN_HOLD_TICKS = 48; // 29: a locked hero target is held >= 1.0s real before a "better score" swap
/** Current target this far outside our range while someone else hits us inside it -> switch at once. */
export const TAM_LO_TARGET_OUT_OF_RANGE_SWITCH_M = 4.0;
/** Losing more than this share of max HP in 2s to non-targets while chasing forces a re-evaluation. */
export const TAM_LO_TARGET_DRAIN_FRAC = 0.15;
/** Walking to the target keeps this far from other (non-target) enemies ... */
export const TAM_LO_NON_TARGET_AVOID_RADIUS = 3.0;
/** ... when the detour costs at most this many extra meters. */
export const TAM_LO_NON_TARGET_DETOUR_MAX_EXTRA = 4.0;
/** Dead-end test: flood-fill radius around a retreat point. */
export const TAM_LO_ESCAPE_FLOOD_RADIUS = 10;
/** Retreat points must stay this far from the map border (unless inside the own base). */
export const TAM_LO_ESCAPE_BORDER_MARGIN = 6.0;
/** The own base region where the border rule does not apply (the way home runs along the corner there). */
export const TAM_LO_ESCAPE_BORDER_EXEMPT_BASE_RADIUS = 36.0;
/** First leg of a retreat must point >= 100 degrees away from the chaser. */
export const TAM_LO_ESCAPE_MIN_AWAY_DEG = 100;
/** Escape evaluations are shared through a cache bucketed by this many ticks (0.5s real). */
export const TAM_LO_ESCAPE_CACHE_TICKS = 24;

const ESCAPE_AWAY_COS = Math.cos((TAM_LO_ESCAPE_MIN_AWAY_DEG * Math.PI) / 180); // -0.174
/** A flood-fill exit must leave >= 70 degrees off the way we came in. */
const ESCAPE_EXIT_COS = Math.cos((70 * Math.PI) / 180); // 0.342

let OUTER_WALL_DIST: Float32Array | null = null;

/**
 * Distance field (m) to the playable edge of the map: the arena square plus every wall cell (rock / tree / base
 * wall) connected to it, i.e. the outer forest ring and anything grown from it. Built once from the static grid
 * (two-pass chamfer over the 0.5 m cells); inner tree clumps do not count as border.
 */
function ensureOuterWallDist(): Float32Array {
  if (OUTER_WALL_DIST !== null) return OUTER_WALL_DIST;
  const n = TAM_LO_GRID_SIZE;
  const cell = TAM_LO_GRID_CELL;
  const outer = new Uint8Array(n * n);
  const queue = new Int32Array(n * n);
  let qh = 0;
  let qt = 0;
  for (let i = 0; i < n; i += 1) {
    for (const k of [i * n, i * n + n - 1, i, (n - 1) * n + i]) {
      if (outer[k] === 0 && isTamLoWallClass(TAM_LO_GRID[k]!)) {
        outer[k] = 1;
        queue[qt++] = k;
      }
    }
  }
  while (qh < qt) {
    const k = queue[qh++]!;
    const r = (k / n) | 0;
    const c = k - r * n;
    const nb = [r > 0 ? k - n : -1, r < n - 1 ? k + n : -1, c > 0 ? k - 1 : -1, c < n - 1 ? k + 1 : -1];
    for (const q of nb) {
      if (q >= 0 && outer[q] === 0 && isTamLoWallClass(TAM_LO_GRID[q]!)) {
        outer[q] = 1;
        queue[qt++] = q;
      }
    }
  }
  const d = new Float32Array(n * n);
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      const k = r * n + c;
      // the arena square itself is a border too
      const edge = (Math.min(r, c, n - 1 - r, n - 1 - c) + 0.5) * cell;
      d[k] = outer[k] === 1 ? 0 : edge;
    }
  }
  const D1 = cell;
  const D2 = cell * Math.SQRT2;
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      const k = r * n + c;
      let v = d[k]!;
      if (r > 0) {
        v = Math.min(v, d[k - n]! + D1);
        if (c > 0) v = Math.min(v, d[k - n - 1]! + D2);
        if (c < n - 1) v = Math.min(v, d[k - n + 1]! + D2);
      }
      if (c > 0) v = Math.min(v, d[k - 1]! + D1);
      d[k] = v;
    }
  }
  for (let r = n - 1; r >= 0; r -= 1) {
    for (let c = n - 1; c >= 0; c -= 1) {
      const k = r * n + c;
      let v = d[k]!;
      if (r < n - 1) {
        v = Math.min(v, d[k + n]! + D1);
        if (c > 0) v = Math.min(v, d[k + n - 1]! + D2);
        if (c < n - 1) v = Math.min(v, d[k + n + 1]! + D2);
      }
      if (c < n - 1) v = Math.min(v, d[k + 1]! + D1);
      d[k] = v;
    }
  }
  OUTER_WALL_DIST = d;
  return d;
}

/** Distance from a point to the playable map border (arena edge or the outer wall ring connected to it). */
export function tamLoBorderDistance(x: number, z: number): number {
  const edge = TAM_LO_ARENA_HALF_SIZE - Math.max(Math.abs(x), Math.abs(z));
  const k = tamLoCellIndexOf(x, z);
  if (k < 0) return Math.min(0, edge);
  return Math.min(edge, ensureOuterWallDist()[k]!);
}

export interface TamLoEscapeEvalOptions {
  /** Walkability predicate (default: real terrain grid with the hero body radius). Tests may pass a synthetic one. */
  readonly isWalkable?: (x: number, z: number) => boolean;
  readonly radius?: number;
  readonly borderMargin?: number;
  /** Points within `borderExemptRadius` of this point ignore the border rule (own base). */
  readonly borderExempt?: TamLoPoint | null;
  readonly borderExemptRadius?: number;
  /** World tick: enables the shared result cache (only with the default walkability). */
  readonly cacheTick?: number;
}

export interface TamLoEscapeEval {
  readonly ok: boolean;
  readonly reason: 'ok' | 'border' | 'blocked' | 'dead_end';
  /** Reachable cells on the outer ring that leave >= 70 deg off the way in. */
  readonly exitCells: number;
  readonly reachableCells: number;
}

const ESCAPE_CACHE = new Map<string, { readonly bucket: number; readonly res: TamLoEscapeEval }>();
const ESCAPE_CACHE_MAX = 4096;

function defaultEscapeWalkable(x: number, z: number): boolean {
  return isTamLoBodyClearAt(x, z);
}

/**
 * Is `(px, pz)` a sane place to run to from `(fromX, fromZ)` with `chasers` behind us?
 * - border: >= 6 m from the arena edge unless inside the own base region;
 * - dead end: flood-fill 1 m cells within 10 m of the point, dropping walls and every cell a chaser (or a pursuer
 *   trailing us along our own path, i.e. our current spot) reaches first; the reachable region must touch the outer
 *   ring (>= radius - 1.5 m) in a direction >= 70 deg off the way we came in. Otherwise it is a pocket ("rọ").
 * Inputs are snapped to 1 m so a cached answer is exactly the answer for the snapped inputs (deterministic).
 */
export function evaluateTamLoEscapePoint(
  px: number,
  pz: number,
  fromX: number,
  fromZ: number,
  chasers: readonly TamLoPoint[],
  opts: TamLoEscapeEvalOptions = {},
): TamLoEscapeEval {
  const R = Math.max(3, Math.round(opts.radius ?? TAM_LO_ESCAPE_FLOOD_RADIUS));
  const margin = opts.borderMargin ?? TAM_LO_ESCAPE_BORDER_MARGIN;
  const exempt = opts.borderExempt ?? null;
  const exemptR = opts.borderExemptRadius ?? TAM_LO_ESCAPE_BORDER_EXEMPT_BASE_RADIUS;
  if (
    tamLoBorderDistance(px, pz) < margin &&
    !(exempt !== null && hypot2(px - exempt.x, pz - exempt.z) <= exemptR)
  ) {
    return { ok: false, reason: 'border', exitCells: 0, reachableCells: 0 };
  }
  const sx = Math.round(px);
  const sz = Math.round(pz);
  const fx = Math.round(fromX);
  const fz = Math.round(fromZ);
  const blockers: TamLoPoint[] = [{ x: fx, z: fz }];
  for (let i = 0; i < chasers.length; i += 1) {
    blockers.push({ x: Math.round(chasers[i]!.x), z: Math.round(chasers[i]!.z) });
  }
  const walkable = opts.isWalkable ?? defaultEscapeWalkable;
  const useCache = opts.isWalkable === undefined && opts.cacheTick !== undefined;
  let key = '';
  if (useCache) {
    key = `${sx},${sz},${R}`;
    for (let i = 0; i < blockers.length; i += 1) key += `|${blockers[i]!.x},${blockers[i]!.z}`;
    const hit = ESCAPE_CACHE.get(key);
    const bucket = Math.floor(opts.cacheTick! / TAM_LO_ESCAPE_CACHE_TICKS);
    if (hit !== undefined && hit.bucket === bucket) return hit.res;
  }

  const N = 2 * R + 1;
  const state = new Uint8Array(N * N); // 0 = open, 1 = blocked, 2 = visited
  for (let i = 0; i < N; i += 1) {
    for (let j = 0; j < N; j += 1) {
      const ox = i - R;
      const oz = j - R;
      const k = i * N + j;
      const dP = hypot2(ox, oz);
      if (dP > R + 0.01) {
        state[k] = 1;
        continue;
      }
      const cx = sx + ox;
      const cz = sz + oz;
      let blocked = false;
      if (dP > 0.01) {
        for (let b = 0; b < blockers.length; b += 1) {
          if (hypot2(cx - blockers[b]!.x, cz - blockers[b]!.z) < dP) {
            blocked = true;
            break;
          }
        }
      }
      if (!blocked && !walkable(cx, cz)) blocked = true;
      state[k] = blocked ? 1 : 0;
    }
  }
  const startK = R * N + R;
  let res: TamLoEscapeEval;
  if (state[startK] === 1) {
    res = { ok: false, reason: 'blocked', exitCells: 0, reachableCells: 0 };
  } else {
    const inX = fx - sx;
    const inZ = fz - sz;
    const inLen = hypot2(inX, inZ);
    const ex = inLen > 0.01 ? inX / inLen : 0;
    const ez = inLen > 0.01 ? inZ / inLen : 0;
    const queue = new Int32Array(N * N);
    let qh = 0;
    let qt = 0;
    queue[qt++] = startK;
    state[startK] = 2;
    let reachable = 0;
    let exits = 0;
    while (qh < qt) {
      const k = queue[qh++]!;
      reachable += 1;
      const i = (k / N) | 0;
      const j = k - i * N;
      const ox = i - R;
      const oz = j - R;
      const d = hypot2(ox, oz);
      if (d >= R - 1.5 && (inLen <= 0.01 || (ox * ex + oz * ez) / d <= ESCAPE_EXIT_COS)) exits += 1;
      if (i > 0 && state[k - N] === 0) {
        state[k - N] = 2;
        queue[qt++] = k - N;
      }
      if (i < N - 1 && state[k + N] === 0) {
        state[k + N] = 2;
        queue[qt++] = k + N;
      }
      if (j > 0 && state[k - 1] === 0) {
        state[k - 1] = 2;
        queue[qt++] = k - 1;
      }
      if (j < N - 1 && state[k + 1] === 0) {
        state[k + 1] = 2;
        queue[qt++] = k + 1;
      }
    }
    res = { ok: exits >= 2, reason: exits >= 2 ? 'ok' : 'dead_end', exitCells: exits, reachableCells: reachable };
  }
  if (useCache) {
    if (ESCAPE_CACHE.size >= ESCAPE_CACHE_MAX) ESCAPE_CACHE.clear();
    ESCAPE_CACHE.set(key, { bucket: Math.floor(opts.cacheTick! / TAM_LO_ESCAPE_CACHE_TICKS), res });
  }
  return res;
}

/**
 * Number of separate ways out of a bush that no enemy blocks: 16 rays from the bush centre, an exit probe 2 m past
 * the bush rim must be walkable, reachable in a straight line, outside every bush, and not closer to an enemy than
 * to the bush (nor within 4.5 m of one). Contiguous open rays form one exit.
 */
const BUSH_EXIT_CACHE = new Map<string, { readonly bucket: number; readonly n: number }>();

export function countTamLoBushExits(
  bushIdx: number,
  rawEnemies: readonly TamLoPoint[],
  isWalkable?: (x: number, z: number) => boolean,
  cacheTick?: number,
): number {
  const bush = TAM_LO_BUSHES[bushIdx];
  if (!bush || bush.circles.length === 0) return 0;
  // enemies snapped to 1 m: a cached answer is exactly the answer for the snapped inputs (deterministic)
  const enemies = rawEnemies.map((p) => ({ x: Math.round(p.x), z: Math.round(p.z) }));
  const useCache = isWalkable === undefined && cacheTick !== undefined;
  const walk = isWalkable ?? defaultEscapeWalkable;
  let key = '';
  if (useCache) {
    key = `${bushIdx}`;
    for (const e of enemies) key += `|${e.x},${e.z}`;
    const hit = BUSH_EXIT_CACHE.get(key);
    if (hit !== undefined && hit.bucket === Math.floor(cacheTick! / TAM_LO_ESCAPE_CACHE_TICKS)) return hit.n;
  }
  let cx = 0;
  let cz = 0;
  for (const c of bush.circles) {
    cx += c.x;
    cz += c.z;
  }
  cx /= bush.circles.length;
  cz /= bush.circles.length;
  const DIRS = 16;
  const open: boolean[] = [];
  for (let k = 0; k < DIRS; k += 1) {
    const a = (k / DIRS) * Math.PI * 2;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    // walk out of the bush along the ray
    let rim = 0;
    for (let t = 0; t <= 14; t += 0.5) {
      if (getTamLoBushIndex(cx + dx * t, cz + dz * t) !== bushIdx) {
        rim = t;
        break;
      }
      rim = t;
    }
    const probeX = cx + dx * (rim + 2.0);
    const probeZ = cz + dz * (rim + 2.0);
    let ok =
      walk(probeX, probeZ) &&
      getTamLoBushIndex(probeX, probeZ) < 0 &&
      isTamLoSegmentClear(cx, cz, probeX, probeZ);
    if (ok) {
      const dBush = hypot2(probeX - cx, probeZ - cz);
      for (let e = 0; e < enemies.length; e += 1) {
        const de = hypot2(probeX - enemies[e]!.x, probeZ - enemies[e]!.z);
        if (de < 4.5 || de < dBush) {
          ok = false;
          break;
        }
      }
    }
    open.push(ok);
  }
  let groups = 0;
  for (let k = 0; k < DIRS; k += 1) {
    if (open[k] && !open[(k + DIRS - 1) % DIRS]) groups += 1;
  }
  if (groups === 0 && open.every(Boolean)) groups = 1;
  if (useCache) {
    if (BUSH_EXIT_CACHE.size >= ESCAPE_CACHE_MAX) BUSH_EXIT_CACHE.clear();
    BUSH_EXIT_CACHE.set(key, { bucket: Math.floor(cacheTick! / TAM_LO_ESCAPE_CACHE_TICKS), n: groups });
  }
  return groups;
}

/**
 * Short-path detour around non-target enemies: if the straight walk from `from` to `to` passes within `radius` of
 * one of `avoid`, returns the first corner of the shortest detour that keeps both legs outside every circle and
 * costs <= `maxExtra` m more; returns `to` when the straight walk is already clear, and null when no detour fits
 * (then the straight walk is the only way within budget). Circles containing `from` or `to` are ignored.
 */
export function planTamLoDetourAroundEnemies(
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  avoid: readonly TamLoPoint[],
  radius = TAM_LO_NON_TARGET_AVOID_RADIUS,
  maxExtra = TAM_LO_NON_TARGET_DETOUR_MAX_EXTRA,
  isClear: (ax: number, az: number, bx: number, bz: number) => boolean = isTamLoSegmentClear,
): TamLoPoint | null {
  const relevant: TamLoPoint[] = [];
  for (let i = 0; i < avoid.length; i += 1) {
    const c = avoid[i]!;
    // deep inside a circle already (or the goal is): nothing a detour can do about that one
    if (hypot2(fromX - c.x, fromZ - c.z) < radius * 0.6) continue;
    if (hypot2(toX - c.x, toZ - c.z) <= radius + 0.05) continue;
    relevant.push(c);
  }
  // A leg may not get closer to a circle centre than min(radius, where it starts): standing on the rim (or just
  // inside it) we may walk along / out of it, never deeper in.
  const legClear = (ax: number, az: number, bx: number, bz: number): boolean => {
    for (let i = 0; i < relevant.length; i += 1) {
      const c = relevant[i]!;
      const r = Math.min(radius, hypot2(ax - c.x, az - c.z) - 0.02);
      if (segmentHitsCircle(ax, az, bx, bz, c.x, c.z, r).hit) return false;
    }
    return true;
  };
  if (legClear(fromX, fromZ, toX, toZ)) return { x: toX, z: toZ };
  const direct = hypot2(toX - fromX, toZ - fromZ);
  if (direct < 0.05) return { x: toX, z: toZ };
  // the first circle hit along the walk decides the side
  let first: TamLoPoint | null = null;
  let firstT = Infinity;
  for (let i = 0; i < relevant.length; i += 1) {
    const h = segmentHitsCircle(fromX, fromZ, toX, toZ, relevant[i]!.x, relevant[i]!.z, radius);
    if (h.hit && h.t < firstT) {
      firstT = h.t;
      first = relevant[i]!;
    }
  }
  if (first === null) return { x: toX, z: toZ };
  const ux = (toX - fromX) / direct;
  const uz = (toZ - fromZ) / direct;
  let best: TamLoPoint | null = null;
  let bestLen = direct + maxExtra;
  for (const side of [1, -1] as const) {
    const nx = -uz * side;
    const nz = ux * side;
    for (const off of [0.6, 1.2, 2.0, 3.0]) {
      for (const along of [-1.5, 0, 1.5]) {
        const wx = first.x + nx * (radius + off) + ux * along;
        const wz = first.z + nz * (radius + off) + uz * along;
        const len = hypot2(wx - fromX, wz - fromZ) + hypot2(toX - wx, toZ - wz);
        if (len > bestLen) continue;
        if (!legClear(fromX, fromZ, wx, wz) || !legClear(wx, wz, toX, toZ)) continue;
        if (!isClear(fromX, fromZ, wx, wz) || !isClear(wx, wz, toX, toZ)) continue;
        bestLen = len;
        best = { x: wx, z: wz };
      }
    }
  }
  return best;
}

const LANES: readonly TamLoLaneId[] = ['top', 'mid', 'bot'];
const RANGE_EPS = 1e-6;

// ---------------------------------------------------------------------------------------------------------------------
// Precomputed lane geometry, structure progress & bush metadata (zero per-tick allocations)
// ---------------------------------------------------------------------------------------------------------------------

interface LaneSegmentInfo {
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
  readonly len: number;
  readonly startProgress: number;
}

interface TeamLaneInfo {
  readonly segments: readonly LaneSegmentInfo[];
  readonly totalLen: number;
}

function buildTeamLaneInfo(teamId: TeamId, lane: TamLoLaneId): TeamLaneInfo {
  const basePts = TAM_LO_LANE_POLYLINES[lane];
  const pts = teamId === 0 ? basePts : [...basePts].reverse();
  const segments: LaneSegmentInfo[] = [];
  let acc = 0;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const len = hypot2(b.x - a.x, b.z - a.z);
    segments.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, len, startProgress: acc });
    acc += len;
  }
  return { segments, totalLen: acc };
}

const TEAM_LANES: Readonly<Record<TeamId, Readonly<Record<TamLoLaneId, TeamLaneInfo>>>> = {
  0: {
    top: buildTeamLaneInfo(0, 'top'),
    mid: buildTeamLaneInfo(0, 'mid'),
    bot: buildTeamLaneInfo(0, 'bot'),
  },
  1: {
    top: buildTeamLaneInfo(1, 'top'),
    mid: buildTeamLaneInfo(1, 'mid'),
    bot: buildTeamLaneInfo(1, 'bot'),
  },
};

export interface LaneProjection {
  readonly progress: number;
  readonly totalLen: number;
  readonly distToLane: number;
  readonly x: number;
  readonly z: number;
}

/** Projects `(x, z)` onto `lane` ordered from `teamId`'s home (0) toward enemy home (`totalLen`). */
export function projectOntoTeamLane(
  x: number,
  z: number,
  teamId: TeamId,
  lane: TamLoLaneId,
): LaneProjection {
  const info = TEAM_LANES[teamId][lane];
  let bestDistSq = Infinity;
  let bestProg = 0;
  let bestX = x;
  let bestZ = z;
  for (let i = 0; i < info.segments.length; i += 1) {
    const seg = info.segments[i]!;
    const vx = seg.bx - seg.ax;
    const vz = seg.bz - seg.az;
    const lenSq = vx * vx + vz * vz;
    let t = lenSq > 1e-12 ? ((x - seg.ax) * vx + (z - seg.az) * vz) / lenSq : 0;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const cx = seg.ax + vx * t;
    const cz = seg.az + vz * t;
    const dSq = (x - cx) * (x - cx) + (z - cz) * (z - cz);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestProg = seg.startProgress + seg.len * t;
      bestX = cx;
      bestZ = cz;
    }
  }
  return {
    progress: bestProg,
    totalLen: info.totalLen,
    distToLane: Math.sqrt(bestDistSq),
    x: bestX,
    z: bestZ,
  };
}

/** Returns world point along `lane` at `progress` meters from `teamId`'s home. */
export function pointAtLaneProgress(
  teamId: TeamId,
  lane: TamLoLaneId,
  progress: number,
): TamLoPoint {
  const info = TEAM_LANES[teamId][lane];
  const p = Math.max(0, Math.min(info.totalLen, progress));
  for (let i = 0; i < info.segments.length; i += 1) {
    const seg = info.segments[i]!;
    if (p <= seg.startProgress + seg.len || i === info.segments.length - 1) {
      const ratio = seg.len > 1e-9 ? Math.max(0, Math.min(1, (p - seg.startProgress) / seg.len)) : 0;
      return {
        x: seg.ax + (seg.bx - seg.ax) * ratio,
        z: seg.az + (seg.bz - seg.az) * ratio,
      };
    }
  }
  return TAM_LO_HOMES[teamId];
}

const STRUCTURE_PROGRESS_BY_ID: ReadonlyMap<number, readonly [number, number]> = (() => {
  const m = new Map<number, readonly [number, number]>();
  for (const s of TAM_LO_STRUCTURES) {
    if (s.lane === 'base') {
      m.set(s.id, [s.teamId === 0 ? 0 : TEAM_LANES[0].mid.totalLen, s.teamId === 1 ? 0 : TEAM_LANES[1].mid.totalLen]);
    } else {
      m.set(s.id, [
        projectOntoTeamLane(s.x, s.z, 0, s.lane).progress,
        projectOntoTeamLane(s.x, s.z, 1, s.lane).progress,
      ]);
    }
  }
  return m;
})();

function getStructureProgress(structId: number, teamId: TeamId): number {
  const pair = STRUCTURE_PROGRESS_BY_ID.get(structId);
  return pair ? pair[teamId] : 0;
}

interface BushMeta {
  readonly id: number;
  readonly cx: number;
  readonly cz: number;
  readonly nearestLane: TamLoLaneId;
  readonly laneDist: number;
}

const BUSH_META: readonly BushMeta[] = TAM_LO_BUSHES.map((b) => {
  let sx = 0;
  let sz = 0;
  for (const c of b.circles) {
    sx += c.x;
    sz += c.z;
  }
  let cx = sx / b.circles.length;
  let cz = sz / b.circles.length;
  // 20a: a multi-circle bush may have a wall between its circles; anchor on the circle nearest the centroid
  // so waiting/patrolling targets a cell that is actually inside this bush.
  if (getTamLoBushIndex(cx, cz) !== b.id) {
    let bestD = Infinity;
    for (const c of b.circles) {
      const d = hypot2(c.x - cx, c.z - cz);
      if (d < bestD) {
        bestD = d;
        cx = c.x;
        cz = c.z;
      }
    }
  }
  let nearestLane: TamLoLaneId = 'mid';
  let laneDist = Infinity;
  for (const lane of LANES) {
    const d = nearestPointOnLane(cx, cz, lane).dist;
    if (d < laneDist) {
      laneDist = d;
      nearestLane = lane;
    }
  }
  return { id: b.id, cx, cz, nearestLane, laneDist };
});

// ---------------------------------------------------------------------------------------------------------------------
// Tier & Lane Assignment (16ai Section 2 & 4)
// ---------------------------------------------------------------------------------------------------------------------

/** Resolve effective Tam Lộ difficulty tier (`superHard` uses `superHard` when controller difficulty is `'hard'`). */
export function resolveTamLoTier(
  self: Pick<FighterState, 'tier'>,
  difficulty: AiDifficulty,
): TamLoDifficultyTier {
  if (difficulty === 'hard' && self.tier === 'superHard') {
    return 'superHard';
  }
  return difficulty;
}

const LANE_AFFINITY: Readonly<Record<string, Readonly<Record<TamLoRole, number>>>> = {
  cungThu: { bot: 100, mid: 45, roam: 20, top: 15 },
  daiPhu: { bot: 100, mid: 55, roam: 25, top: 20 },
  quyenSu: { top: 100, roam: 55, mid: 45, bot: 20 },
  daoKhach: { top: 100, mid: 50, roam: 35, bot: 20 },
  thietThuong: { top: 95, mid: 65, roam: 40, bot: 25 },
  ninja: { roam: 100, mid: 90, top: 35, bot: 20 },
  kiemKhach: { mid: 95, roam: 90, top: 55, bot: 25 },
  bachPhong: { mid: 80, bot: 75, roam: 70, top: 65 },
};

const ROLE_SLOTS_BY_SIZE: Readonly<Record<number, readonly TamLoRole[]>> = {
  1: ['mid'],
  2: ['mid', 'bot'],
  3: ['top', 'mid', 'bot'],
  4: ['top', 'mid', 'bot', 'roam'],
  5: ['top', 'mid', 'bot', 'bot', 'roam'],
};

const ROLE_TIE_ORDER: Readonly<Record<TamLoRole, number>> = {
  top: 4,
  mid: 3,
  bot: 2,
  roam: 1,
};

/**
 * Infers which lane a human fighter is heading toward from their map position.
 * Returns `null` while still inside/around home base (`< 15m` from fountain or ambiguous).
 */
export function detectHumanLaneFromPosition(
  f: Pick<FighterState, 'teamId' | 'x' | 'z'>,
): TamLoLaneId | null {
  const fnt = TAM_LO_FOUNTAINS[f.teamId];
  const home = TAM_LO_HOMES[f.teamId];
  if (
    hypot2(f.x - fnt.x, f.z - fnt.z) <= 13.5 &&
    hypot2(f.x - home.x, f.z - home.z) <= 16.0
  ) {
    return null;
  }
  const dTop = nearestPointOnLane(f.x, f.z, 'top').dist;
  const dMid = nearestPointOnLane(f.x, f.z, 'mid').dist;
  const dBot = nearestPointOnLane(f.x, f.z, 'bot').dist;
  const pairs: Array<{ lane: TamLoLaneId; d: number }> = [
    { lane: 'top', d: dTop },
    { lane: 'mid', d: dMid },
    { lane: 'bot', d: dBot },
  ];
  pairs.sort((a, b) => a.d - b.d);
  const best = pairs[0]!;
  const second = pairs[1]!;
  if (best.d <= 20.0 && best.d + 3.0 < second.d) {
    return best.lane;
  }
  return null;
}

export interface TamLoRoleAssignment {
  readonly roles: ReadonlyMap<number, TamLoRole>;
}

/**
 * Deterministically assigns the 5 Tam Lộ roles (`top`, `mid`, `bot`x2, `roam`) for `teamId`.
 * Real human players (`tier === 'human'`) occupy a slot based on their detected lane (default `'mid'`).
 * Remaining bots are matched via exact optimal permutation over `LANE_AFFINITY`.
 */
export function assignTamLoTeamRoles(
  world: Pick<World, 'fighters'>,
  teamId: TeamId,
  lockedHumanLanes?: ReadonlyMap<number, TamLoLaneId>,
): TamLoRoleAssignment {
  const team = world.fighters
    .filter((f) => f.teamId === teamId)
    .sort((a, b) => a.id - b.id);
  const roles = new Map<number, TamLoRole>();
  if (team.length === 0) {
    return { roles };
  }

  const template = ROLE_SLOTS_BY_SIZE[Math.min(5, team.length)] ?? ROLE_SLOTS_BY_SIZE[5]!;
  const remainingSlots: TamLoRole[] = [...template];
  const bots: FighterState[] = [];

  for (const f of team) {
    if (f.tier === 'human') {
      const humanLane = lockedHumanLanes?.get(f.id) ?? detectHumanLaneFromPosition(f) ?? 'mid';
      let slotIdx = remainingSlots.indexOf(humanLane);
      if (slotIdx < 0) slotIdx = remainingSlots.indexOf('mid');
      if (slotIdx < 0) slotIdx = 0;
      const chosen = remainingSlots.splice(slotIdx, 1)[0] ?? humanLane;
      roles.set(f.id, chosen);
    } else {
      bots.push(f);
    }
  }

  // Handle theoretical >5 teams safely
  while (remainingSlots.length < bots.length) {
    remainingSlots.push('mid');
  }

  if (bots.length === 0) {
    return { roles };
  }

  // 25: the 'roam' slot is the jungler: the bot whose hero best fits the jungle traits (aiTamLoJungle.ts scores);
  // the remaining bots fill the lanes by affinity. Humans are never assigned the jungle.
  const roamIdx = remainingSlots.indexOf('roam');
  if (roamIdx >= 0 && bots.length >= 2) {
    // only bots in the game (not dead for good / gone) can be picked; the role is frozen after 20s anyway
    const junglerId = pickTamLoJunglerId(bots.filter((b) => isFighterActive(b)));
    const jIdx = junglerId === null ? -1 : bots.findIndex((b) => b.id === junglerId);
    if (jIdx >= 0) {
      roles.set(bots[jIdx]!.id, 'roam');
      remainingSlots.splice(roamIdx, 1);
      bots.splice(jIdx, 1);
    }
  }

  let bestScore = -Infinity;
  let bestPerm: TamLoRole[] = remainingSlots.slice(0, bots.length);
  const used = new Uint8Array(remainingSlots.length);
  const cur: TamLoRole[] = new Array(bots.length);

  const search = (idx: number, accScore: number): void => {
    if (idx === bots.length) {
      if (accScore > bestScore + 1e-9) {
        bestScore = accScore;
        bestPerm = cur.slice();
      }
      return;
    }
    const bot = bots[idx]!;
    const table = LANE_AFFINITY[bot.characterId] ?? LANE_AFFINITY[DEFAULT_CHARACTER_ID]!;
    let triedTop = false;
    let triedMid = false;
    let triedBot = false;
    let triedRoam = false;

    for (let s = 0; s < remainingSlots.length; s += 1) {
      if (used[s]) continue;
      const role = remainingSlots[s]!;
      // Prune duplicate role branches (e.g., two 'bot' slots)
      if (role === 'top') {
        if (triedTop) continue;
        triedTop = true;
      } else if (role === 'mid') {
        if (triedMid) continue;
        triedMid = true;
      } else if (role === 'bot') {
        if (triedBot) continue;
        triedBot = true;
      } else {
        if (triedRoam) continue;
        triedRoam = true;
      }

      used[s] = 1;
      cur[idx] = role;
      const tieBonus = ROLE_TIE_ORDER[role] * 1e-4 * (bots.length - idx);
      search(idx + 1, accScore + (table[role] ?? 50) + tieBonus);
      used[s] = 0;
    }
  };

  search(0, 0);
  for (let i = 0; i < bots.length; i += 1) {
    roles.set(bots[i]!.id, bestPerm[i]!);
  }
  return { roles };
}

// ---------------------------------------------------------------------------------------------------------------------
// Structure safety, damage & advantage pure helpers (also unit-tested)
// ---------------------------------------------------------------------------------------------------------------------

/** Exact attack radius from structure center to fighter/minion center (matches `isInStructureRange`). */
export function effectiveStructureAttackRadius(s: Pick<StructureState, 'attackRange' | 'radius'>): number {
  return s.attackRange + bossExtraRadius(s as StructureState);
}

/** Safe entry boundary around an unsafe enemy structure (`attackRadius + 1.5m`). */
export function towerDangerRadius(s: Pick<StructureState, 'attackRange' | 'radius'>): number {
  return effectiveStructureAttackRadius(s) + TAM_LO_TOWER_SAFE_MARGIN;
}

/** Safe exit boundary around an enemy tower (`attackRadius + 4.0m`) for hysteresis pullback. */
export function towerExitRadius(s: Pick<StructureState, 'attackRange' | 'radius'>): number {
  return effectiveStructureAttackRadius(s) + TAM_LO_TOWER_EXIT_MARGIN;
}

/**
 * Single authoritative enemy-tower safety radius check with 1.5m enter / 4.0m exit hysteresis.
 * Returns `0` when the structure does not shoot or is safely diveable.
 */
export function getEnemyTowerSafeRadius(
  world: Pick<World, 'minions'>,
  s: StructureState,
  selfTeamId: TeamId,
  opts?: TamLoClampOpts,
): number {
  // 33b: only structures that actually shoot (towers) have a danger ring; barracks & nexus never shoot.
  if (s.teamId === selfTeamId || !isStructureActive(s) || s.structureKind !== 'tower' || s.attackRange <= 0) return 0;
  if (opts?.exitTowerIds?.has(s.id)) {
    return towerExitRadius(s);
  }
  if (
    opts?.allowDiveStructureId === s.id &&
    (opts?.allowDiveByBurst || opts?.allowRetargetGrace || isEnemyTowerSafeToEnter(world, s, selfTeamId))
  ) {
    return 0;
  }
  return towerDangerRadius(s);
}

/** Counts living allied minions inside `s`'s attack range. */
export function countAllyMinionsInStructureRange(
  world: Pick<World, 'minions'>,
  s: StructureState,
  teamId: TeamId,
): number {
  const maxR = effectiveStructureAttackRadius(s) + 1e-6;
  const maxRSq = maxR * maxR;
  let count = 0;
  for (let i = 0; i < world.minions.length; i += 1) {
    const m = world.minions[i]!;
    if (m.teamId !== teamId || !isMinionActive(m)) continue;
    const dx = m.x - s.x;
    const dz = m.z - s.z;
    if (dx * dx + dz * dz <= maxRSq) count += 1;
  }
  return count;
}

/**
 * True when an enemy tower/nexus is safe for `teamId` to enter:
 * - structure is targeting an active allied minion, AND
 * - at least 2 active allied minions are inside its attack range.
 */
/**
 * 22b: may `self` walk into enemy tower `s` and hit it while our minions tank it? (a) not invulnerable, (b) the tower
 * aims at one of our minions, (c) >= 2 of our minions in its ring or one at >= 50% HP, (d) no visible enemy hero within
 * 12m of the tower (the brain adds its 3s memory), (e) HP >= `minHpFrac`.
 */
export function isTamLoTowerSiegeOpen(world: World, self: FighterState, s: StructureState, minHpFrac: number): boolean {
  if (s.teamId === self.teamId || !isStructureActive(s) || s.structureKind !== 'tower') return false;
  if (isStructureInvulnerable(world, s)) return false;
  if (self.hp < minHpFrac * self.maxHp) return false;
  if (s.targetId === null) return false;
  const ring = effectiveStructureAttackRadius(s);
  let aimedAtOurs = false;
  let n = 0;
  let healthy = false;
  for (let i = 0; i < world.minions.length; i += 1) {
    const m = world.minions[i]!;
    if (m.teamId !== self.teamId || !isMinionActive(m)) continue;
    if (m.id === s.targetId) aimedAtOurs = true;
    if (hypot2(m.x - s.x, m.z - s.z) > ring) continue;
    n += 1;
    if (m.hp >= 0.5 * m.maxHp) healthy = true;
  }
  if (!aimedAtOurs || !(n >= 2 || healthy)) return false;
  for (let i = 0; i < world.fighters.length; i += 1) {
    const e = world.fighters[i]!;
    if (e.teamId === self.teamId || !isFighterActive(e) || !isActorVisibleToTeam(world, e, self.teamId)) continue;
    if (hypot2(e.x - s.x, e.z - s.z) <= TAM_LO_SIEGE_HERO_RADIUS_M) return false;
  }
  return true;
}

/** 22b: the tower is about to turn on us: <= 1 of our minions left in its ring and that one (if any) under 25% HP. */
export function isTamLoTowerAboutToSwitch(world: Pick<World, 'minions'>, s: StructureState, teamId: TeamId): boolean {
  const ring = effectiveStructureAttackRadius(s);
  let n = 0;
  let healthy = false;
  for (let i = 0; i < world.minions.length; i += 1) {
    const m = world.minions[i]!;
    if (m.teamId !== teamId || !isMinionActive(m) || hypot2(m.x - s.x, m.z - s.z) > ring) continue;
    n += 1;
    if (m.hp >= TAM_LO_SIEGE_LAST_MINION_HP * m.maxHp) healthy = true;
  }
  return n === 0 || (n === 1 && !healthy);
}

export function isEnemyTowerSafeToEnter(
  world: Pick<World, 'minions'>,
  s: StructureState,
  teamId: TeamId,
): boolean {
  if (s.teamId === teamId || !isStructureActive(s)) return true;
  if (s.structureKind === 'barracks') return true; // 16an: barracks never shoot
  if (s.structureKind === 'nexus') return true; // 16aq: the Tổng đàn never shoots either
  if (s.targetId === null) return false;
  const batch = aiBatchId(world);
  if (batch === 0) return isTowerHeldByMinions(world, s, teamId);
  let memo = towerHeldMemo.get(s.id);
  if (memo === undefined) {
    memo = { batch: 0, s, held: false };
    towerHeldMemo.set(s.id, memo);
  }
  if (memo.batch !== batch || memo.s !== s) {
    // only the other team ever asks about a tower
    memo.batch = batch;
    memo.s = s;
    memo.held = isTowerHeldByMinions(world, s, teamId);
  }
  return memo.held;
}

const towerHeldMemo = new Map<number, { batch: number; s: StructureState; held: boolean }>();

/** The tower aims at a living minion of `teamId` and at least 2 of them stand in its ring. */
function isTowerHeldByMinions(world: Pick<World, 'minions'>, s: StructureState, teamId: TeamId): boolean {
  let targetIsAllyMinion = false;
  for (let i = 0; i < world.minions.length; i += 1) {
    const m = world.minions[i]!;
    if (m.id === s.targetId && m.teamId === teamId && isMinionActive(m)) {
      targetIsAllyMinion = true;
      break;
    }
  }
  if (!targetIsAllyMinion) return false;
  return countAllyMinionsInStructureRange(world, s, teamId) >= 2;
}

/**
 * Estimates single normal-attack damage against `target` under v2 rules (used for last-hitting minions).
 */
export function estimateNormalDamageV2(
  self: FighterState,
  target: Pick<MinionState, 'suyNhuocTicks' | 'poisonTicks'>,
  world: Pick<World, 'config'>,
): number {
  const def = getCharacter(self.characterId, world.config.balance, world.config.mode);
  let base = def.normalIsF1
    ? BACH_PHONG_F1_BASE_DAMAGE + Math.max(0, self.maxHp - self.hp)
    : (def.normal?.hits[0]?.damage ?? NORMAL_SKILL.hits[0]!.damage);

  if (self.rageTicks > 0) {
    base *= RAGE_DAMAGE_DEALT_MULT;
    if (def.rage) base *= def.rage.dealtMult;
  }
  if (self.hoiXuanTicks > 0) base *= HOI_XUAN_DMG_MULT;
  if (self.suyNhuocTicks > 0) base *= SUY_NHUOC_DMG_MULT;
  if (self.tuLucTicks > 0 && self.phaKhiTicks === 0) base *= TU_LUC_DMG_MULT;
  if (self.chienHonTicks > 0) base *= CHIEN_HON_DEALT_MULT;
  if (self.noTamTicks > 0) base *= NO_TAM_DEALT_MULT;

  if (target.suyNhuocTicks > 0) base *= SUY_NHUOC_VULN_MULT;
  if (world.config.balance === 'v2' && target.poisonTicks > 0) base *= BAO_DOC_V2_VULN_MULT;
  return Math.round(base);
}

/**
 * Computes local 15m combat advantage using strictly visible enemies (`visibleEnemies`),
 * active allied heroes within 15m, and nearby allied/unsafe-enemy structures.
 */
export function computeTamLoCombatAdvantage(params: {
  readonly self: FighterState;
  readonly world: World;
  readonly visibleEnemies: readonly FighterState[];
  readonly nearestVisibleEnemy: FighterState | null;
}): {
  readonly advantage: number;
  readonly allyCount: number;
  readonly enemyCount: number;
  readonly allyHpSum: number;
  readonly enemyHpSum: number;
  readonly nearAllyTower: boolean;
  readonly nearUnsafeEnemyTower: boolean;
} {
  const { self, world, visibleEnemies, nearestVisibleEnemy } = params;
  const rSq = TAM_LO_ADVANTAGE_SCAN_RADIUS * TAM_LO_ADVANTAGE_SCAN_RADIUS;

  let allyCount = 0;
  let allyHpSum = 0;
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (f.teamId !== self.teamId || !isFighterActive(f)) continue;
    const dx = f.x - self.x;
    const dz = f.z - self.z;
    if (dx * dx + dz * dz <= rSq) {
      allyCount += 1;
      allyHpSum += Math.max(0, f.hp) + Math.max(0, f.shield);
    }
  }

  let enemyCount = 0;
  let enemyHpSum = 0;
  for (let i = 0; i < visibleEnemies.length; i += 1) {
    const e = visibleEnemies[i]!;
    const dx = e.x - self.x;
    const dz = e.z - self.z;
    if (dx * dx + dz * dz <= rSq) {
      enemyCount += 1;
      enemyHpSum += Math.max(0, e.hp) + Math.max(0, e.shield);
    }
  }

  let nearAllyTower = false;
  let nearUnsafeEnemyTower = false;
  for (let i = 0; i < world.structures.length; i += 1) {
    const s = world.structures[i]!;
    if (!isStructureActive(s)) continue;
    if (s.teamId === self.teamId) {
      const dSelf = hypot2(s.x - self.x, s.z - self.z);
      const dEnemy = nearestVisibleEnemy
        ? hypot2(s.x - nearestVisibleEnemy.x, s.z - nearestVisibleEnemy.z)
        : Infinity;
      if (dSelf <= 14.0 || dEnemy <= 13.0) {
        nearAllyTower = true;
      }
    } else {
      const dSelf = hypot2(s.x - self.x, s.z - self.z);
      if (dSelf <= towerDangerRadius(s) + 0.5 && !isEnemyTowerSafeToEnter(world, s, self.teamId)) {
        nearUnsafeEnemyTower = true;
      }
    }
  }

  const hpRatio = allyHpSum / Math.max(1, enemyHpSum);
  const countDiff = allyCount - enemyCount;
  const advantage =
    hpRatio -
    1.0 +
    countDiff * 0.45 +
    (nearAllyTower ? 0.5 : 0) -
    (nearUnsafeEnemyTower ? 0.6 : 0);

  return {
    advantage,
    allyCount,
    enemyCount,
    allyHpSum,
    enemyHpSum,
    nearAllyTower,
    nearUnsafeEnemyTower,
  };
}

/**
 * 57: Inspects how many enemy barracks are currently destroyed, which lanes have super-minion pressure
 * vs living barracks, shortest barracks respawn timer, and how many of our minions are already inside
 * the enemy base around the enemy Nexus. Pure & deterministic.
 */
export interface TamLoEnemyBarracksInfo {
  readonly downCount: number;
  readonly downLanes: readonly TamLoLaneId[];
  readonly aliveLanes: readonly TamLoLaneId[];
  readonly minRespawnTicks: number;
  readonly superMinionsAtBase: number;
  readonly waveCountAtBase: number;
}

export function analyzeEnemyBarracksState(
  world: Pick<World, 'structures' | 'minions'>,
  selfTeamId: TeamId,
): TamLoEnemyBarracksInfo {
  const enemyTeam: TeamId = selfTeamId === 0 ? 1 : 0;
  const downLanes: TamLoLaneId[] = [];
  const aliveLanes: TamLoLaneId[] = [];
  let minRespawnTicks = Infinity;
  let enemyNexus: StructureState | null = null;
  for (let i = 0; i < world.structures.length; i += 1) {
    const s = world.structures[i]!;
    if (s.teamId !== enemyTeam) continue;
    if (s.structureKind === 'nexus') {
      enemyNexus = s;
    } else if (s.structureKind === 'barracks' && s.lane !== 'base') {
      if (isStructureActive(s)) {
        aliveLanes.push(s.lane);
      } else {
        downLanes.push(s.lane);
        if (s.respawnTicks > 0 && s.respawnTicks < minRespawnTicks) {
          minRespawnTicks = s.respawnTicks;
        }
      }
    }
  }
  let superMinionsAtBase = 0;
  let waveCountAtBase = 0;
  if (enemyNexus) {
    for (let i = 0; i < world.minions.length; i += 1) {
      const m = world.minions[i]!;
      if (m.teamId !== selfTeamId || !isMinionActive(m)) continue;
      if (hypot2(m.x - enemyNexus.x, m.z - enemyNexus.z) <= 28.0) {
        waveCountAtBase += 1;
        if (m.minionKind === 'brute' || m.minionKind === 'siege') superMinionsAtBase += 1;
      }
    }
  }
  return {
    downCount: downLanes.length,
    downLanes,
    aliveLanes,
    minRespawnTicks: Number.isFinite(minRespawnTicks) ? minRespawnTicks : 0,
    superMinionsAtBase,
    waveCountAtBase,
  };
}

/**
 * 57: True when `self` is healthy (>= 40% HP), grouped with >= 1 living ally within 14m,
 * and at least one visible enemy hero is within 18m of `self` or an accompanying ally
 * (high likelihood of combat right here — do not casually wander off to distant low-priority tasks).
 */
export function detectLocalCombatStandoff(
  world: Pick<World, 'fighters'>,
  self: FighterState,
  visibleEnemies: readonly FighterState[],
): { readonly active: boolean; readonly allyCount: number; readonly enemyCount: number } {
  if (!isFighterActive(self) || self.hp / Math.max(1, self.maxHp) < 0.40 || visibleEnemies.length === 0) {
    return { active: false, allyCount: 1, enemyCount: 0 };
  }
  const nearAllies: FighterState[] = [self];
  for (let i = 0; i < world.fighters.length; i += 1) {
    const a = world.fighters[i]!;
    if (a.id === self.id || a.teamId !== self.teamId || !isFighterActive(a)) continue;
    if (a.hp / Math.max(1, a.maxHp) < 0.35) continue;
    if (hypot2(a.x - self.x, a.z - self.z) <= 14.0) nearAllies.push(a);
  }
  if (nearAllies.length < 2) {
    return { active: false, allyCount: 1, enemyCount: 0 };
  }
  let enemyCount = 0;
  for (let i = 0; i < visibleEnemies.length; i += 1) {
    const e = visibleEnemies[i]!;
    if (!isFighterActive(e)) continue;
    if (hypot2(e.x - self.x, e.z - self.z) > 20.0) continue;
    for (let j = 0; j < nearAllies.length; j += 1) {
      const a = nearAllies[j]!;
      if (hypot2(e.x - a.x, e.z - a.z) <= 18.0) {
        enemyCount += 1;
        break;
      }
    }
  }
  return { active: enemyCount > 0, allyCount: nearAllies.length, enemyCount };
}

export interface TamLoBaseFinishAssessment {
  /** True when our team has broken >= 2 enemy barracks (or exposed Nexus with a wave) and holds clear advantage to push into the enemy base and end (still avoiding fountain). */
  readonly commitAssault: boolean;
  /** True when >= 2 enemy barracks are down but enemies are still full-strength with no wave inside yet -> choke jungle/bosses or reset to buy instead of hovering at the stairs. */
  readonly needMacroChokeOrReset: boolean;
  readonly alliesAtBase: number;
  readonly enemiesAtBase: number;
  readonly deadEnemies: number;
}

export function evaluateBaseFinishOpportunity(
  world: Pick<World, 'fighters' | 'structures' | 'minions'>,
  self: FighterState,
  visibleEnemies: readonly FighterState[],
  barracksInfo: TamLoEnemyBarracksInfo,
): TamLoBaseFinishAssessment {
  const enemyTeam: TeamId = self.teamId === 0 ? 1 : 0;
  const enemyNexus = world.structures.find((s) => s.teamId === enemyTeam && s.structureKind === 'nexus' && isStructureActive(s));
  if (!enemyNexus || isStructureInvulnerable(world, enemyNexus)) {
    return { commitAssault: false, needMacroChokeOrReset: false, alliesAtBase: 0, enemiesAtBase: 0, deadEnemies: 0 };
  }
  let alliesAtBase = 0;
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (f.teamId !== self.teamId || !isFighterActive(f)) continue;
    if (f.hp / Math.max(1, f.maxHp) < 0.38) continue;
    if (hypot2(f.x - enemyNexus.x, f.z - enemyNexus.z) <= 38.0) alliesAtBase += 1;
  }
  let enemiesAtBase = 0;
  for (let i = 0; i < visibleEnemies.length; i += 1) {
    const e = visibleEnemies[i]!;
    if (!isFighterActive(e)) continue;
    if (hypot2(e.x - enemyNexus.x, e.z - enemyNexus.z) <= 34.0) enemiesAtBase += 1;
  }
  let deadEnemies = 0;
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (f.teamId === enemyTeam && !isFighterActive(f)) deadEnemies += 1;
  }
  const hasWavePressure = barracksInfo.superMinionsAtBase >= 1 || barracksInfo.waveCountAtBase >= 4;
  const numericAdvantage =
    (deadEnemies >= 2 && alliesAtBase >= 2) ||
    (alliesAtBase >= 3 && alliesAtBase >= enemiesAtBase + 1) ||
    (barracksInfo.downCount >= 2 && hasWavePressure && alliesAtBase >= 3 && alliesAtBase >= enemiesAtBase) ||
    (barracksInfo.downCount >= 3 && hasWavePressure && alliesAtBase >= 2 && alliesAtBase + 1 >= enemiesAtBase);
  const commitAssault = (barracksInfo.downCount >= 2 || hasWavePressure) && numericAdvantage;
  const needMacroChokeOrReset = barracksInfo.downCount >= 2 && !commitAssault && !hasWavePressure;
  return { commitAssault, needMacroChokeOrReset, alliesAtBase, enemiesAtBase, deadEnemies };
}

/**
 * From 8:00 real onward, picks the lane with the weakest alive vulnerable enemy tower
 * (lowest HP; if all enemy towers are down, returns `'mid'` to push the Nexus).
 * 57: When exactly 1 enemy barracks is down, obey the pro "push the lane without super minions" rule
 * by preferring lanes that still have a living enemy barracks / tower instead of crowding the super-minion lane.
 */
export function pickTamLoWeakestEnemyLane(world: Pick<World, 'structures'>, enemyTeam: TeamId): TamLoLaneId {
  const selfTeam: TeamId = enemyTeam === 0 ? 1 : 0;
  const downBarracksLanes = new Set<TamLoLaneId>();
  const aliveBarracksLanes: TamLoLaneId[] = [];
  for (let i = 0; i < world.structures.length; i += 1) {
    const s = world.structures[i]!;
    if (s.teamId === enemyTeam && s.structureKind === 'barracks' && s.lane !== 'base') {
      if (isStructureActive(s)) aliveBarracksLanes.push(s.lane);
      else downBarracksLanes.add(s.lane);
    }
  }
  const avoidSuperLane = downBarracksLanes.size === 1 && aliveBarracksLanes.length > 0;
  let bestTower: StructureState | null = null;
  for (let i = 0; i < world.structures.length; i += 1) {
    const s = world.structures[i]!;
    if (
      s.teamId !== enemyTeam ||
      s.structureKind !== 'tower' ||
      !isStructureActive(s) ||
      isStructureInvulnerable(world, s)
    ) {
      continue;
    }
    if (avoidSuperLane && s.lane !== 'base' && downBarracksLanes.has(s.lane)) continue;
    if (
      !bestTower ||
      s.hp < bestTower.hp ||
      (s.hp === bestTower.hp && s.id < bestTower.id)
    ) {
      bestTower = s;
    }
  }
  if (bestTower && bestTower.lane !== 'base') {
    return bestTower.lane;
  }
  // 57: If 1 barracks is down and remaining lanes only have vulnerable barracks left, target the weakest living barracks lane.
  if (avoidSuperLane && selfTeam !== enemyTeam) {
    let bestBarracks: StructureState | null = null;
    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (
        s.teamId === enemyTeam &&
        s.structureKind === 'barracks' &&
        isStructureActive(s) &&
        !isStructureInvulnerable(world, s) &&
        s.lane !== 'base'
      ) {
        if (!bestBarracks || s.hp < bestBarracks.hp || (s.hp === bestBarracks.hp && s.id < bestBarracks.id)) {
          bestBarracks = s;
        }
      }
    }
    if (bestBarracks && bestBarracks.lane !== 'base') return bestBarracks.lane;
  }
  return 'mid';
}

// ---------------------------------------------------------------------------------------------------------------------
// 18d: enemy-base bounds & exit routes
// ---------------------------------------------------------------------------------------------------------------------

/** Inside this distance of the enemy home a hero is "in the enemy base" (inner towers sit ~28-30 m out). */
export const TAM_LO_ENEMY_BASE_RADIUS = 36;
/** Hysteresis: a committed base exit ends only past this distance from the enemy home. */
export const TAM_LO_ENEMY_BASE_LEAVE_RADIUS = 42;
/** The enemy inner-tower line: a hero closer than this to its own home (or in its fountain zone) is not chased. */
export const TAM_LO_ENEMY_CORE_RADIUS = 30;
/** Exit gate on each lane (distance from the enemy home along the lane) and the far end used to score the route. */
const TAM_LO_BASE_EXIT_GATE_DIST = 46;
const TAM_LO_BASE_EXIT_SCORE_DIST = 85;

function enemyTeamOf(teamId: TeamId): TeamId {
  return teamId === 0 ? 1 : 0;
}

/** Distance from `(x, z)` to the home of `selfTeamId`'s enemy. */
export function distToEnemyHome(x: number, z: number, selfTeamId: TeamId): number {
  const h = TAM_LO_HOMES[enemyTeamOf(selfTeamId)];
  return hypot2(x - h.x, z - h.z);
}

/** True when `(x, z)` is past the enemy inner-tower line or in the enemy fountain zone (seen from `selfTeamId`). */
export function isInEnemyCore(x: number, z: number, selfTeamId: TeamId): boolean {
  const f = TAM_LO_FOUNTAINS[enemyTeamOf(selfTeamId)];
  return (
    distToEnemyHome(x, z, selfTeamId) <= TAM_LO_ENEMY_CORE_RADIUS ||
    hypot2(x - f.x, z - f.z) <= TAM_LO_FOUNTAIN_RADIUS + 4.0
  );
}

/** Length of segment A->B inside the circle (c, r). */
function segmentLenInsideCircle(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, r: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const len = hypot2(dx, dz);
  if (len < 1e-6) return 0;
  const ux = dx / len;
  const uz = dz / len;
  const fx = ax - cx;
  const fz = az - cz;
  const b = fx * ux + fz * uz;
  const c = fx * fx + fz * fz - r * r;
  const disc = b * b - c;
  if (disc <= 0) return 0;
  const sq = Math.sqrt(disc);
  const t0 = Math.max(0, -b - sq);
  const t1 = Math.min(len, -b + sq);
  return Math.max(0, t1 - t0);
}

/** Straight-line nav waypoints (same A* the sim walks) from `(fx, fz)` to `(tx, tz)`; excludes the start. */
function tamLoNavPolyline(
  fx: number,
  fz: number,
  tx: number,
  tz: number,
  structures: readonly TamLoNavStructure[],
): TamLoPoint[] {
  const pts: TamLoPoint[] = [];
  let cx = fx;
  let cz = fz;
  for (let i = 0; i < 14; i += 1) {
    const w = tamLoNextWaypoint(cx, cz, tx, tz, structures);
    if (hypot2(w.x - cx, w.z - cz) < 0.05) break;
    pts.push(w);
    if (hypot2(w.x - tx, w.z - tz) < 0.5) break;
    cx = w.x;
    cz = w.z;
  }
  return pts;
}

/**
 * Exposure of a walked polyline to the enemy's shooting structures: meters walked inside each living,
 * uncovered enemy tower's danger ring (a ring the walker already stands in counts 0.3x: it has to be left
 * anyway), plus 3x for the enemy fountain zone. Towers tanking >= 2 of our minions count 0 (dive-safe).
 */
export function tamLoRouteTowerExposure(
  world: Pick<World, 'structures' | 'minions'>,
  teamId: TeamId,
  startX: number,
  startZ: number,
  pts: readonly TamLoPoint[],
): number {
  let exposure = 0;
  const addCircle = (cx: number, cz: number, r: number, w: number): void => {
    const inside = hypot2(startX - cx, startZ - cz) <= r;
    const weight = inside ? w * 0.3 : w;
    let px = startX;
    let pz = startZ;
    for (let i = 0; i < pts.length; i += 1) {
      const p = pts[i]!;
      exposure += segmentLenInsideCircle(px, pz, p.x, p.z, cx, cz, r) * weight;
      px = p.x;
      pz = p.z;
    }
  };
  for (let i = 0; i < world.structures.length; i += 1) {
    const s = world.structures[i]!;
    if (s.teamId === teamId || !isStructureActive(s) || s.structureKind !== 'tower') continue;
    if (isEnemyTowerSafeToEnter(world, s, teamId)) continue;
    addCircle(s.x, s.z, towerDangerRadius(s), 1);
  }
  const f = TAM_LO_FOUNTAINS[enemyTeamOf(teamId)];
  addCircle(f.x, f.z, TAM_LO_FOUNTAIN_RADIUS + 2.0, 3);
  return exposure;
}

export interface TamLoBaseExitRoute {
  readonly lane: TamLoLaneId;
  /** Nav waypoints from the start out through the lane gate (the gate is the last point). */
  readonly points: readonly TamLoPoint[];
  /** Tower/fountain exposure over the whole route out to `TAM_LO_BASE_EXIT_SCORE_DIST` from the enemy home. */
  readonly exposure: number;
  readonly length: number;
}

/**
 * The three ways out of the enemy base (one per lane, walked with the sim's own A*), each scored by its exposure
 * to living enemy towers out past the enemy outer tower, then picked: least exposure first (a lane whose towers
 * are destroyed costs 0), shortest second.
 */
export function planTamLoBaseExitRoutes(
  world: Pick<World, 'structures' | 'minions'>,
  teamId: TeamId,
  x: number,
  z: number,
): TamLoBaseExitRoute[] {
  const routes: TamLoBaseExitRoute[] = [];
  for (let li = 0; li < LANES.length; li += 1) {
    const lane = LANES[li]!;
    const total = TEAM_LANES[teamId][lane].totalLen;
    const gate = pointAtLaneProgress(teamId, lane, total - TAM_LO_BASE_EXIT_GATE_DIST);
    const far = pointAtLaneProgress(teamId, lane, total - TAM_LO_BASE_EXIT_SCORE_DIST);
    const toGate = tamLoNavPolyline(x, z, gate.x, gate.z, world.structures);
    const last = toGate.length > 0 ? toGate[toGate.length - 1]! : { x, z };
    const beyond = tamLoNavPolyline(last.x, last.z, far.x, far.z, world.structures);
    const all = [...toGate, ...beyond];
    let length = 0;
    let px = x;
    let pz = z;
    for (let i = 0; i < all.length; i += 1) {
      length += hypot2(all[i]!.x - px, all[i]!.z - pz);
      px = all[i]!.x;
      pz = all[i]!.z;
    }
    routes.push({
      lane,
      points: toGate.length > 0 ? toGate : [gate],
      exposure: tamLoRouteTowerExposure(world, teamId, x, z, all),
      length,
    });
  }
  return routes;
}

export function pickTamLoBaseExitRoute(routes: readonly TamLoBaseExitRoute[]): TamLoBaseExitRoute {
  let best = routes[0]!;
  for (let i = 1; i < routes.length; i += 1) {
    const r = routes[i]!;
    const dExp = r.exposure - best.exposure;
    if (dExp < -0.5 || (Math.abs(dExp) <= 0.5 && r.length < best.length)) best = r;
  }
  return best;
}

// ---------------------------------------------------------------------------------------------------------------------
// Safe clamping & obstacle/tower-aware steering
// ---------------------------------------------------------------------------------------------------------------------

export interface TamLoAvoidCircle {
  readonly x: number;
  readonly z: number;
  readonly r: number;
}

type AvoidCircle = TamLoAvoidCircle;

export interface TamLoClampOpts {
  readonly allowDiveStructureId?: number | null;
  readonly allowDiveByBurst?: boolean;
  readonly allowRetargetGrace?: boolean;
  readonly exitTowerIds?: ReadonlySet<number>;
  readonly suspectedBushes?: ReadonlySet<number>;
  readonly avoidSuspectedBushes?: boolean;
  /** 19c: forbid entering ANY bush (e.g. visible enemy <= 12m), except `allowedBushId`. */
  readonly forbidAllBushes?: boolean;
  readonly allowedBushId?: number | null;
  /** 19c: soft/hard enemy keepout circles for safe non-combat movement. */
  readonly avoidEnemyCircles?: readonly TamLoAvoidCircle[];
}

/**
 * Clamps `(x, z)` inside arena bounds, outside jungle obstacles, outside living structures,
 * outside the enemy fountain, and outside any unsafe enemy tower range (unless safely diving it).
 */
export function clampSafeTamLoPoint(
  x: number,
  z: number,
  world: Pick<World, 'config' | 'structures' | 'minions'>,
  selfTeamId: TeamId,
  opts?: TamLoClampOpts,
): { x: number; z: number } {
  const base = clampSafeArenaPoint(
    x,
    z,
    world.config.arenaHalfSize,
    world.config.obstacles,
    world.config.mode,
  );
  let px = base.x;
  let pz = base.z;
  const limit = Math.max(2, world.config.arenaHalfSize - 1.1);
  const clampCoord = (v: number) => Math.max(-limit, Math.min(limit, v));

  const pushOut = (cx: number, cz: number, safeR: number): void => {
    const dx = px - cx;
    const dz = pz - cz;
    if (dx >= safeR || dx <= -safeR || dz >= safeR || dz <= -safeR) return;
    const d = hypot2(dx, dz);
    if (d < safeR) {
      if (d > 1e-4) {
        px = clampCoord(cx + (dx / d) * safeR);
        pz = clampCoord(cz + (dz / d) * safeR);
      } else {
        const home = TAM_LO_HOMES[selfTeamId];
        const hx = home.x - cx;
        const hz = home.z - cz;
        const hd = hypot2(hx, hz) || 1;
        px = clampCoord(cx + (hx / hd) * safeR);
        pz = clampCoord(cz + (hz / hd) * safeR);
      }
    }
  };

  const enemyFountain = TAM_LO_FOUNTAINS[selfTeamId === 0 ? 1 : 0];
  for (let pass = 0; pass < 3; pass += 1) {
    const passX = px;
    const passZ = pz;
    for (let i = 0; i < world.config.obstacles.length; i += 1) {
      const obs = world.config.obstacles[i]!;
      pushOut(obs.x, obs.z, obs.r + 0.72);
    }
    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (!isStructureActive(s)) continue;
      pushOut(s.x, s.z, s.radius + 0.78);
      if (s.teamId !== selfTeamId) {
        const safeTowerR = getEnemyTowerSafeRadius(world, s, selfTeamId, opts);
        if (safeTowerR > 0) {
          pushOut(s.x, s.z, safeTowerR);
        }
      }
    }
    pushOut(enemyFountain.x, enemyFountain.z, TAM_LO_FOUNTAIN_RADIUS + 1.25);

    if (opts?.forbidAllBushes) {
      for (const bush of TAM_LO_BUSHES) {
        if (bush.id === opts.allowedBushId) continue;
        for (const c of bush.circles) {
          pushOut(c.x, c.z, c.r + 0.55);
        }
      }
    } else if (opts?.avoidSuspectedBushes && opts.suspectedBushes && opts.suspectedBushes.size > 0) {
      for (const bi of opts.suspectedBushes) {
        if (bi === opts.allowedBushId) continue;
        const bush = TAM_LO_BUSHES[bi];
        if (!bush) continue;
        for (const c of bush.circles) {
          pushOut(c.x, c.z, c.r + 0.55);
        }
      }
    }

    if (opts?.avoidEnemyCircles && opts.avoidEnemyCircles.length > 0) {
      for (let i = 0; i < opts.avoidEnemyCircles.length; i += 1) {
        const ec = opts.avoidEnemyCircles[i]!;
        pushOut(ec.x, ec.z, ec.r);
      }
    }

    if (world.config.mode === 'tamLo' && !isTamLoBodyClearAt(px, pz)) {
      const walkable = nearestTamLoWalkablePoint(px, pz);
      px = walkable.x;
      pz = walkable.z;
    }
    // a pass that moved nothing repeats itself
    if (px === passX && pz === passZ) break;
  }

  return { x: px, z: pz };
}

function segmentHitsCircle(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  r: number,
): { hit: boolean; t: number } {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-8) return { hit: false, t: 1 };
  const rawT = ((cx - ax) * dx + (cz - az) * dz) / lenSq;
  const t = Math.max(0, Math.min(1, rawT));
  const px = ax + dx * t;
  const pz = az + dz * t;
  const distSq = (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
  return { hit: distSq < r * r, t };
}

function collectAvoidCircles(
  world: Pick<World, 'config' | 'structures' | 'minions'>,
  selfTeamId: TeamId,
  opts?: TamLoClampOpts,
): AvoidCircle[] {
  const circles: AvoidCircle[] = [];
  for (let i = 0; i < world.config.obstacles.length; i += 1) {
    const o = world.config.obstacles[i]!;
    if (o.r > 0) circles.push({ x: o.x, z: o.z, r: o.r + 0.85 });
  }
  for (let i = 0; i < world.structures.length; i += 1) {
    const s = world.structures[i]!;
    if (!isStructureActive(s)) {
      // 21c: a destroyed structure leaves rubble that still blocks bodies
      const rubbleR = tamLoStructureBlockRadius(s);
      if (rubbleR > 0) circles.push({ x: s.x, z: s.z, r: rubbleR + TAM_LO_BODY_RADIUS + 0.25 });
      continue;
    }
    circles.push({ x: s.x, z: s.z, r: s.radius + 0.9 });
    if (s.teamId !== selfTeamId) {
      const safeTowerR = getEnemyTowerSafeRadius(world, s, selfTeamId, opts);
      if (safeTowerR > 0) {
        circles.push({ x: s.x, z: s.z, r: safeTowerR });
      }
    }
  }
  const enemyFountain = TAM_LO_FOUNTAINS[selfTeamId === 0 ? 1 : 0];
  circles.push({ x: enemyFountain.x, z: enemyFountain.z, r: TAM_LO_FOUNTAIN_RADIUS + 1.25 });

  if (opts?.forbidAllBushes) {
    for (const bush of TAM_LO_BUSHES) {
      if (bush.id === opts.allowedBushId) continue;
      for (const c of bush.circles) {
        circles.push({ x: c.x, z: c.z, r: c.r + 0.55 });
      }
    }
  } else if (opts?.avoidSuspectedBushes && opts.suspectedBushes && opts.suspectedBushes.size > 0) {
    for (const bi of opts.suspectedBushes) {
      if (bi === opts.allowedBushId) continue;
      const bush = TAM_LO_BUSHES[bi];
      if (!bush) continue;
      for (const c of bush.circles) {
        circles.push({ x: c.x, z: c.z, r: c.r + 0.55 });
      }
    }
  }
  if (opts?.avoidEnemyCircles && opts.avoidEnemyCircles.length > 0) {
    for (let i = 0; i < opts.avoidEnemyCircles.length; i += 1) {
      circles.push(opts.avoidEnemyCircles[i]!);
    }
  }
  return circles;
}

function isSegmentClear(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  circles: readonly AvoidCircle[],
  skipCircleIdx = -1,
): boolean {
  for (let i = 0; i < circles.length; i += 1) {
    if (i === skipCircleIdx) continue;
    const c = circles[i]!;
    if (segmentHitsCircle(ax, az, bx, bz, c.x, c.z, c.r).hit) {
      return false;
    }
  }
  return true;
}

/**
 * Computes a clean next steering point from `(self.x, self.z)` toward `(destX, destZ)`,
 * navigating around jungle obstacles, own Nexus, unsafe enemy towers, enemy fountain,
 * and suspected bushes (when `< 50%` HP).
 */
export function steerTamLoDestination(
  self: Pick<FighterState, 'x' | 'z' | 'teamId'>,
  destX: number,
  destZ: number,
  world: Pick<World, 'config' | 'structures' | 'minions'>,
  opts?: TamLoClampOpts,
): { x: number; z: number } {
  const safeDest = clampSafeTamLoPoint(destX, destZ, world, self.teamId, opts);
  const sx = self.x;
  const sz = self.z;
  const dx = safeDest.x - sx;
  const dz = safeDest.z - sz;
  const segLen = hypot2(dx, dz);
  if (segLen <= 0.4) return safeDest;

  const circles = collectAvoidCircles(world, self.teamId, opts);

  let firstIdx = -1;
  let firstT = Infinity;
  for (let i = 0; i < circles.length; i += 1) {
    const c = circles[i]!;
    // Already inside this circle (e.g. escaping tower range): walk straight out instead of detouring sideways.
    if (hypot2(sx - c.x, sz - c.z) < c.r) continue;
    const res = segmentHitsCircle(sx, sz, safeDest.x, safeDest.z, c.x, c.z, c.r);
    if (res.hit && res.t < firstT) {
      firstT = res.t;
      firstIdx = i;
    }
  }

  if (firstIdx < 0) {
    return safeDest;
  }

  // For long cross-map moves blocked by jungle/towers, consider routing via clear map junctions.
  if (segLen > 34) {
    const home = TAM_LO_HOMES[self.teamId];
    const junctions: readonly TamLoPoint[] = [
      { x: -66, z: 66 },
      { x: 66, z: -66 },
      { x: 0, z: 0 },
      home,
    ];
    let bestHub: { x: number; z: number } | null = null;
    let bestHubCost = Infinity;
    for (const j of junctions) {
      if (hypot2(j.x - sx, j.z - sz) < 6 || hypot2(j.x - safeDest.x, j.z - safeDest.z) < 6) {
        continue;
      }
      if (isSegmentClear(sx, sz, j.x, j.z, circles) && isSegmentClear(j.x, j.z, safeDest.x, safeDest.z, circles)) {
        const cost = hypot2(j.x - sx, j.z - sz) + hypot2(safeDest.x - j.x, safeDest.z - j.z);
        // 18b: never detour across the map (e.g. via the opposite corner on the way to the own fountain).
        if (cost > segLen * 1.6) continue;
        if (cost < bestHubCost) {
          bestHubCost = cost;
          bestHub = j;
        }
      }
    }
    if (bestHub) return bestHub;
  }

  // Tangent detour around the earliest blocking circle
  const blocker = circles[firstIdx]!;
  const clearR = blocker.r + 0.75;
  const perpX = -dz / segLen;
  const perpZ = dx / segLen;

  let bestCand: { x: number; z: number } | null = null;
  let bestScore = Infinity;

  for (const sign of [1, -1] as const) {
    const rawX = blocker.x + perpX * sign * clearR;
    const rawZ = blocker.z + perpZ * sign * clearR;
    const cand = clampSafeTamLoPoint(rawX, rawZ, world, self.teamId, opts);
    const d1 = hypot2(cand.x - sx, cand.z - sz);
    if (d1 < 0.35) continue;
    const d2 = hypot2(safeDest.x - cand.x, safeDest.z - cand.z);
    const blockedPenalty = isSegmentClear(sx, sz, cand.x, cand.z, circles, firstIdx) ? 0 : 12;
    const score = d1 + d2 + blockedPenalty;
    if (score < bestScore) {
      bestScore = score;
      bestCand = cand;
    }
  }

  if (bestCand) return bestCand;

  // Fallback radial slide if touching circle center closely
  const rx = sx - blocker.x;
  const rz = sz - blocker.z;
  const rLen = hypot2(rx, rz) || 1;
  const tx = -rz / rLen;
  const tz = rx / rLen;
  const side = tx * dx + tz * dz >= 0 ? 1 : -1;
  return clampSafeTamLoPoint(
    sx + tx * side * 3.5,
    sz + tz * side * 3.5,
    world,
    self.teamId,
    opts,
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// 19c: Weighted 1m Safe Nav Planner for long moves (> 20m) & ambush stealth routes
// ---------------------------------------------------------------------------------------------------------------------

const SAFE_NAV_N = 160;
const SAFE_NAV_HALF = 80;
const SAFE_NAV_TOTAL = SAFE_NAV_N * SAFE_NAV_N;
const SAFE_NAV_MIN_STEP_CORRIDOR = 8.5;

let safeNavWalkable: Uint8Array | null = null;
let safeNavTerrain: Uint8Array | null = null; // bit0=grass, bit1=bush, bit2=blueHalf(x+z<-2), bit3=redHalf(x+z>2)
let safeNavBushPlus1: Int8Array | null = null; // 0 if open/non-bush, bushId+1 if inside bush

let safeNavStamp = 0;
const safeNavBlockedStamp = new Int32Array(SAFE_NAV_TOTAL);
const safeNavPenaltyStamp = new Int32Array(SAFE_NAV_TOTAL);
const safeNavPenalty = new Float32Array(SAFE_NAV_TOTAL);
const safeNavWaveStamp = new Int32Array(SAFE_NAV_TOTAL);
const safeNavClosedStamp = new Int32Array(SAFE_NAV_TOTAL);
const safeNavVisitedStampArr = new Int32Array(SAFE_NAV_TOTAL);
const safeNavBestG = new Float32Array(SAFE_NAV_TOTAL);
const safeNavParent = new Int32Array(SAFE_NAV_TOTAL);
const SAFE_NAV_HEAP_CAP = SAFE_NAV_TOTAL * 2;
const safeNavHeapIdx = new Int32Array(SAFE_NAV_HEAP_CAP);
const safeNavHeapF = new Float32Array(SAFE_NAV_HEAP_CAP);

function ensureSafeNavGrid(): void {
  if (safeNavWalkable !== null) return;
  const walk = new Uint8Array(SAFE_NAV_TOTAL);
  const terr = new Uint8Array(SAFE_NAV_TOTAL);
  const bush = new Int8Array(SAFE_NAV_TOTAL);
  for (let gz = 0; gz < SAFE_NAV_N; gz += 1) {
    const wz = gz - SAFE_NAV_HALF + 0.5;
    for (let gx = 0; gx < SAFE_NAV_N; gx += 1) {
      const wx = gx - SAFE_NAV_HALF + 0.5;
      const idx = gz * SAFE_NAV_N + gx;
      walk[idx] = isTamLoBodyClearAt(wx, wz, TAM_LO_BODY_RADIUS + 0.04) ? 1 : 0;
      const cell = tamLoCellAt(wx, wz);
      const bIdx = getTamLoBushIndex(wx, wz);
      let t = 0;
      if (cell === TAM_LO_CELL_GRASS) t |= 1;
      if (cell === TAM_LO_CELL_BUSH || bIdx >= 0) t |= 2;
      if (wx + wz < -2) t |= 4;
      else if (wx + wz > 2) t |= 8;
      terr[idx] = t;
      bush[idx] = bIdx >= 0 ? bIdx + 1 : 0;
    }
  }
  safeNavWalkable = walk;
  safeNavTerrain = terr;
  safeNavBushPlus1 = bush;
}

function worldToNavCoord(v: number): number {
  return Math.max(0, Math.min(SAFE_NAV_N - 1, Math.floor(v + SAFE_NAV_HALF)));
}

function navCellCenter(g: number): number {
  return g - SAFE_NAV_HALF + 0.5;
}

/** 93b: Total visible raw HP + virtual HP + shields (never divided by defense). */
export function fighterRawEffHp(
  f: Pick<FighterState, 'hp' | 'shield'> & {
    readonly cuongKhiAmount?: number;
    readonly subSkills?: { readonly barrierAmount?: number } | null;
    readonly inv?: { readonly phuShield?: number } | null;
  },
): number {
  return (
    Math.max(0, f.hp) +
    Math.max(0, f.shield) +
    Math.max(0, f.cuongKhiAmount ?? 0) +
    Math.max(0, f.subSkills?.barrierAmount ?? 0) +
    Math.max(0, f.inv?.phuShield ?? 0)
  );
}

/** 93b: True while a fighter has active Cuồng Khí virtual HP remaining. */
export function hasActiveCuongKhiShield(
  f: { readonly cuongKhiTicks?: number; readonly cuongKhiAmount?: number },
): boolean {
  return (f.cuongKhiTicks ?? 0) > 0 && (f.cuongKhiAmount ?? 0) > 0;
}

/** 93b: True while Thương Khách has Tam Lộ F2 Kim Long Quyển active. */
export function isSpearInLongQuyen(
  f: { readonly characterId?: string | null; readonly longQuyenTicks?: number },
): boolean {
  return f.characterId === 'thietThuong' && (f.longQuyenTicks ?? 0) > 0;
}

/** 93b: True while Thích Khách is in Nộ (enables Tốc Kích vs all targets at ~1.54x DPS). */
export function isNinjaInRage(
  f: { readonly characterId?: string | null; readonly rageTicks?: number },
): boolean {
  return f.characterId === 'ninja' && (f.rageTicks ?? 0) > 0;
}

/** Enemy normal attack range (respects Tam Lộ mode overrides such as Cung Thủ 7.25m & Long Quyển +2m). */
export function enemyNavThreatRange(
  world: Pick<World, 'config'>,
  opp: Pick<FighterState, 'characterId'> & { readonly longQuyenTicks?: number },
): number {
  const def = getCharacter(opp.characterId, world.config.balance, world.config.mode);
  const bonus = isSpearInLongQuyen(opp) ? LONG_QUYEN_RANGE_BONUS : 0;
  return (def.attackRange ?? 2.2) + bonus;
}

export function predictTamLoEnemyPosition(
  rec: { readonly x: number; readonly z: number; readonly vx: number; readonly vz: number; readonly tick: number },
  nowTick: number,
  maxTicks = TAM_LO_VANISH_MEMORY_TICKS,
): { readonly x: number; readonly z: number; readonly bushIdx: number } {
  const age = Math.max(0, Math.min(maxTicks, nowTick - rec.tick));
  const speedSq = rec.vx * rec.vx + rec.vz * rec.vz;
  let vx = rec.vx;
  let vz = rec.vz;
  const maxStep = 0.22; // ~10.5 m/real-s cap against delta spikes
  if (speedSq > maxStep * maxStep) {
    const inv = maxStep / Math.sqrt(speedSq);
    vx *= inv;
    vz *= inv;
  }
  let px = Math.max(-SAFE_NAV_HALF + 1.5, Math.min(SAFE_NAV_HALF - 1.5, rec.x + vx * age));
  let pz = Math.max(-SAFE_NAV_HALF + 1.5, Math.min(SAFE_NAV_HALF - 1.5, rec.z + vz * age));
  if (!isTamLoBodyClearAt(px, pz, TAM_LO_BODY_RADIUS)) {
    const w = nearestTamLoWalkablePoint(px, pz, TAM_LO_BODY_RADIUS);
    px = w.x;
    pz = w.z;
  }
  return { x: px, z: pz, bushIdx: getTamLoBushIndex(px, pz) };
}

export interface TamLoNavEnemyThreat {
  readonly id: number;
  readonly x: number;
  readonly z: number;
  readonly range: number;
}

export interface TamLoSafeNavOptions extends TamLoClampOpts {
  /** Visible or recently seen (<= 4s) enemy heroes to avoid (radius = range + 4m, heavy penalty). */
  readonly enemies?: readonly TamLoNavEnemyThreat[];
  /** Solo mode: apply light penalty around visible enemy minion waves along lanes. */
  readonly soloMinionPenalty?: boolean;
  /** Prefer own jungle grass / safe bushes when route length <= 1.30x shortest path. */
  readonly preferStealth?: boolean;
  /** Also prefer off-own-side jungle grass (e.g. Phục sneaking behind target). */
  readonly enemySideStealth?: boolean;
}

export interface TamLoSafeNavResult {
  readonly waypoints: readonly TamLoPoint[];
  readonly totalLength: number;
  readonly usedFallback: boolean;
}

const NAV_DIR_X = new Int32Array([1, -1, 0, 0, 1, 1, -1, -1]);
const NAV_DIR_Z = new Int32Array([0, 0, 1, -1, 1, -1, 1, -1]);
/** By `safeNavBushPlus1` value: 1 when the current route may not enter that bush. */
const safeNavBushBlocked = new Uint8Array(128);

/**
 * 19c weighted 1m A* planner for Tam Lộ safe navigation (`MỤC TIÊU` > 20m & ambush flanking):
 * - Forbidden: living enemy tower firing rings unless dive-allowed (and forbidden bushes).
 * - Heavy penalty: visible / <= 4s enemy heroes (`range + 4m`).
 * - Light penalty: enemy lane minion waves when rotating solo.
 * - Stealth bonus: `0.78x` on own jungle/safe bushes (`<= +28.2% <= 30%` max detour length).
 */
export function planTamLoSafeNavRoute(
  world: Pick<World, 'config' | 'structures' | 'minions' | 'fighters'>,
  selfTeamId: TeamId,
  startX: number,
  startZ: number,
  destX: number,
  destZ: number,
  opts?: TamLoSafeNavOptions,
): TamLoSafeNavResult {
  ensureSafeNavGrid();
  const walk = safeNavWalkable!;
  const terr = safeNavTerrain!;
  const bushArr = safeNavBushPlus1!;

  const safeDest = clampSafeTamLoPoint(destX, destZ, world, selfTeamId, opts);
  const directDist = hypot2(safeDest.x - startX, safeDest.z - startZ);
  if (directDist <= 0.75) {
    return { waypoints: [safeDest], totalLength: directDist, usedFallback: false };
  }

  safeNavStamp += 1;
  if (safeNavStamp >= 0x7fffffff) {
    safeNavBlockedStamp.fill(0);
    safeNavPenaltyStamp.fill(0);
    safeNavWaveStamp.fill(0);
    safeNavClosedStamp.fill(0);
    safeNavStamp = 1;
  }
  const stamp = safeNavStamp;

  const bushBlocked = safeNavBushBlocked;
  bushBlocked.fill(0);
  for (let bi = 0; bi < bushBlocked.length - 1; bi += 1) {
    if (opts?.allowedBushId !== undefined && opts.allowedBushId !== null && bi === opts.allowedBushId) continue;
    if (opts?.forbidAllBushes || (opts?.avoidSuspectedBushes && opts.suspectedBushes?.has(bi))) bushBlocked[bi + 1] = 1;
  }
  const isBushCellBlocked = (idx: number): boolean => bushBlocked[bushArr[idx]!] === 1;

  const paintCircle = (
    cx: number,
    cz: number,
    r: number,
    block: boolean,
    penaltyAt: ((d: number) => number) | null,
  ): void => {
    const minGx = Math.max(0, Math.floor(cx - r + SAFE_NAV_HALF));
    const maxGx = Math.min(SAFE_NAV_N - 1, Math.ceil(cx + r + SAFE_NAV_HALF));
    const minGz = Math.max(0, Math.floor(cz - r + SAFE_NAV_HALF));
    const maxGz = Math.min(SAFE_NAV_N - 1, Math.ceil(cz + r + SAFE_NAV_HALF));
    const rSq = r * r;
    for (let gz = minGz; gz <= maxGz; gz += 1) {
      const wz = navCellCenter(gz);
      const dz = wz - cz;
      for (let gx = minGx; gx <= maxGx; gx += 1) {
        const wx = navCellCenter(gx);
        const dx = wx - cx;
        const dSq = dx * dx + dz * dz;
        if (dSq > rSq) continue;
        const idx = gz * SAFE_NAV_N + gx;
        if (block) {
          safeNavBlockedStamp[idx] = stamp;
        } else if (penaltyAt !== null) {
          const add = penaltyAt(Math.sqrt(dSq));
          if (add > 0) {
            if (safeNavPenaltyStamp[idx] !== stamp) {
              safeNavPenaltyStamp[idx] = stamp;
              safeNavPenalty[idx] = add;
            } else {
              safeNavPenalty[idx] = (safeNavPenalty[idx] ?? 0) + add;
            }
          }
        }
      }
    }
  };

  // 1. Obstacles, structures, enemy fountain & living enemy tower firing rings
  for (let i = 0; i < world.config.obstacles.length; i += 1) {
    const obs = world.config.obstacles[i]!;
    if (obs.r > 0) paintCircle(obs.x, obs.z, obs.r + 0.72, true, null);
  }
  const enemyFnt = TAM_LO_FOUNTAINS[enemyTeamOf(selfTeamId)];
  paintCircle(enemyFnt.x, enemyFnt.z, TAM_LO_FOUNTAIN_RADIUS + 1.25, true, null);

  for (let i = 0; i < world.structures.length; i += 1) {
    const s = world.structures[i]!;
    if (!isStructureActive(s)) continue;
    paintCircle(s.x, s.z, s.radius + 0.78, true, null);
    if (s.teamId !== selfTeamId) {
      const safeTowerR = getEnemyTowerSafeRadius(world, s, selfTeamId, opts);
      if (safeTowerR > 0) {
        const towerBlockR = safeTowerR + 0.35;
        const dStart = hypot2(startX - s.x, startZ - s.z);
        const startIn = dStart <= towerBlockR;
        const destIn = hypot2(safeDest.x - s.x, safeDest.z - s.z) <= towerBlockR;
        if (!startIn && !destIn) {
          paintCircle(s.x, s.z, towerBlockR, true, null);
        } else {
          const innerKeepout = startIn ? Math.min(effectiveStructureAttackRadius(s), Math.max(0, dStart - 0.2)) : 0;
          if (innerKeepout > 0.5) paintCircle(s.x, s.z, innerKeepout, true, null);
          paintCircle(s.x, s.z, towerBlockR, false, (d) => 24 + (towerBlockR - d) * 18);
        }
      }
    }
  }

  // 2. Enemy hero threat zones (visible + <=4s seen, radius = enemyAttackRange + 4m, heavy penalty)
  const enemies: readonly TamLoNavEnemyThreat[] =
    opts?.enemies ??
    world.fighters
      .filter((f) => f.teamId !== selfTeamId && isFighterActive(f) && isActorVisibleToTeam(world, f, selfTeamId))
      .map((f) => ({ id: f.id, x: f.x, z: f.z, range: enemyNavThreatRange(world, f) }));

  for (let i = 0; i < enemies.length; i += 1) {
    const e = enemies[i]!;
    const coreR = e.range + 2.8;
    const outerR = e.range + 4.2;
    paintCircle(e.x, e.z, outerR, false, (d) =>
      d <= coreR ? 34 + (coreR - d) * 10 : 8 + ((outerR - d) / Math.max(0.1, outerR - coreR)) * 22,
    );
  }

  // 3. Solo rotation light penalty for visible enemy lane minions (avoid revealing path across open lanes)
  if (opts?.soloMinionPenalty) {
    const waveR = 8.5;
    const waveRSq = waveR * waveR;
    for (let i = 0; i < world.minions.length; i += 1) {
      const m = world.minions[i]!;
      if (m.teamId === selfTeamId || !isMinionActive(m) || !isActorVisibleToTeam(world, m, selfTeamId)) continue;
      if (hypot2(m.x - safeDest.x, m.z - safeDest.z) <= 10.0) continue;
      const minGx = Math.max(0, Math.floor(m.x - waveR + SAFE_NAV_HALF));
      const maxGx = Math.min(SAFE_NAV_N - 1, Math.ceil(m.x + waveR + SAFE_NAV_HALF));
      const minGz = Math.max(0, Math.floor(m.z - waveR + SAFE_NAV_HALF));
      const maxGz = Math.min(SAFE_NAV_N - 1, Math.ceil(m.z + waveR + SAFE_NAV_HALF));
      for (let gz = minGz; gz <= maxGz; gz += 1) {
        const wz = navCellCenter(gz);
        const dz = wz - m.z;
        for (let gx = minGx; gx <= maxGx; gx += 1) {
          const wx = navCellCenter(gx);
          const dx = wx - m.x;
          if (dx * dx + dz * dz > waveRSq) continue;
          const idx = gz * SAFE_NAV_N + gx;
          if (safeNavWaveStamp[idx] !== stamp) {
            safeNavWaveStamp[idx] = stamp;
            if (safeNavPenaltyStamp[idx] !== stamp) {
              safeNavPenaltyStamp[idx] = stamp;
              safeNavPenalty[idx] = 1.65;
            } else {
              safeNavPenalty[idx] = (safeNavPenalty[idx] ?? 0) + 1.65;
            }
          }
        }
      }
    }
  }

  const findStartGoalCell = (wx: number, wz: number, allowBushHere: boolean): number => {
    const gx0 = worldToNavCoord(wx);
    const gz0 = worldToNavCoord(wz);
    for (let rad = 0; rad <= 6; rad += 1) {
      let best = -1;
      let bestD = Infinity;
      for (let dz = -rad; dz <= rad; dz += 1) {
        const gz = gz0 + dz;
        if (gz < 0 || gz >= SAFE_NAV_N) continue;
        for (let dx = -rad; dx <= rad; dx += 1) {
          const gx = gx0 + dx;
          if (gx < 0 || gx >= SAFE_NAV_N) continue;
          const idx = gz * SAFE_NAV_N + gx;
          if (walk[idx] === 0) continue;
          if (safeNavBlockedStamp[idx] === stamp && rad < 5) continue;
          if (!allowBushHere && isBushCellBlocked(idx) && rad < 5) continue;
          const d = dx * dx + dz * dz;
          if (d < bestD) {
            bestD = d;
            best = idx;
          }
        }
      }
      if (best >= 0) return best;
    }
    return gz0 * SAFE_NAV_N + gx0;
  };

  const sIdx = findStartGoalCell(startX, startZ, true);
  const gIdx = findStartGoalCell(safeDest.x, safeDest.z, opts?.allowedBushId != null);
  const gGx = gIdx % SAFE_NAV_N;
  const gGz = (gIdx / SAFE_NAV_N) | 0;

  // Allow stepping out of sIdx/gIdx even if standing right on a rim
  safeNavBlockedStamp[sIdx] = stamp - 1;
  safeNavBlockedStamp[gIdx] = stamp - 1;

  const preferStealth = opts?.preferStealth ?? true;
  const enemySideStealth = opts?.enemySideStealth ?? false;
  const ownSideBit = selfTeamId === 0 ? 4 : 8;
  const heurScale = preferStealth ? TAM_LO_STEALTH_COST_MULT * 0.99 : 1.0;

  let heapLen = 0;
  const heapPush = (idx: number, f: number): void => {
    if (heapLen >= SAFE_NAV_HEAP_CAP) return;
    let cur = heapLen;
    heapLen += 1;
    while (cur > 0) {
      const par = (cur - 1) >> 1;
      if (safeNavHeapF[par]! <= f) break;
      safeNavHeapIdx[cur] = safeNavHeapIdx[par]!;
      safeNavHeapF[cur] = safeNavHeapF[par]!;
      cur = par;
    }
    safeNavHeapIdx[cur] = idx;
    safeNavHeapF[cur] = f;
  };

  const heapPop = (): number => {
    const top = safeNavHeapIdx[0]!;
    heapLen -= 1;
    if (heapLen > 0) {
      const idx = safeNavHeapIdx[heapLen]!;
      const f = safeNavHeapF[heapLen]!;
      let cur = 0;
      const half = heapLen >> 1;
      while (cur < half) {
        let ch = (cur << 1) + 1;
        const r = ch + 1;
        if (r < heapLen && safeNavHeapF[r]! < safeNavHeapF[ch]!) ch = r;
        if (safeNavHeapF[ch]! >= f) break;
        safeNavHeapIdx[cur] = safeNavHeapIdx[ch]!;
        safeNavHeapF[cur] = safeNavHeapF[ch]!;
        cur = ch;
      }
      safeNavHeapIdx[cur] = idx;
      safeNavHeapF[cur] = f;
    }
    return top;
  };

  safeNavBestG[sIdx] = 0;
  safeNavParent[sIdx] = -1;
  // Track open-set freshness using negative parent sentinel? Use penaltyStamp? Wait: initialize g per visit check using openStamp!
  // Let's use `safeNavClosedStamp`: `stamp` = closed, `stamp - 1` (not touched unless equal). Actually keep a separate openStamp? No: allocate `safeNavOpenStamp` once! Wait - we can compare `safeNavWaveStamp`? Keep a clean `safeNavOpenStamp` right at module scope for crystal clarity.
  heapPush(sIdx, hypot2(gGx - (sIdx % SAFE_NAV_N), gGz - ((sIdx / SAFE_NAV_N) | 0)) * heurScale);

  // Lazy open-stamp check using safeNavVisitedStamp: mark `sIdx` touched
  safeNavVisitedStampArr[sIdx] = stamp;

  let foundGoal = false;
  let exp = 0;
  while (heapLen > 0 && exp < 24000) {
    const u = heapPop();
    if (safeNavClosedStamp[u] === stamp) continue;
    safeNavClosedStamp[u] = stamp;
    exp += 1;
    if (u === gIdx) {
      foundGoal = true;
      break;
    }
    const ugx = u % SAFE_NAV_N;
    const ugz = (u / SAFE_NAV_N) | 0;
    const gU = safeNavBestG[u]!;

    for (let d = 0; d < 8; d += 1) {
      const dx = NAV_DIR_X[d]!;
      const dz = NAV_DIR_Z[d]!;
      const stepLen = d < 4 ? 1 : Math.SQRT2;
      const ngx = ugx + dx;
      const ngz = ugz + dz;
      if (ngx < 0 || ngx >= SAFE_NAV_N || ngz < 0 || ngz >= SAFE_NAV_N) continue;
      const ni = ngz * SAFE_NAV_N + ngx;
      if (safeNavClosedStamp[ni] === stamp) continue;
      if (walk[ni] === 0 && ni !== gIdx) continue;
      if (safeNavBlockedStamp[ni] === stamp && ni !== gIdx) continue;
      if (ni !== gIdx && isBushCellBlocked(ni)) continue;

      if (dx !== 0 && dz !== 0) {
        const c1 = ugz * SAFE_NAV_N + ngx;
        const c2 = ngz * SAFE_NAV_N + ugx;
        if (
          walk[c1] === 0 ||
          walk[c2] === 0 ||
          safeNavBlockedStamp[c1] === stamp ||
          safeNavBlockedStamp[c2] === stamp ||
          isBushCellBlocked(c1) ||
          isBushCellBlocked(c2)
        ) {
          continue;
        }
      }

      const t = terr[ni]!;
      let mult = 1.0;
      if (preferStealth) {
        const isSafeBush = (t & 2) !== 0 && !isBushCellBlocked(ni);
        const isOwnGrass = (t & 1) !== 0 && (t & ownSideBit) !== 0;
        const isEnemyGrass = enemySideStealth && (t & 1) !== 0 && (t & ownSideBit) === 0;
        if (isSafeBush || isOwnGrass) mult = TAM_LO_STEALTH_COST_MULT;
        else if (isEnemyGrass) mult = 0.80;
      }
      const extraPen = safeNavPenaltyStamp[ni] === stamp ? safeNavPenalty[ni]! : 0;
      const ng = gU + stepLen * (mult + extraPen);

      if (safeNavVisitedStampArr[ni] !== stamp || ng < safeNavBestG[ni]!) {
        safeNavVisitedStampArr[ni] = stamp;
        safeNavBestG[ni] = ng;
        safeNavParent[ni] = u;
        const ddx = Math.abs(gGx - ngx);
        const ddz = Math.abs(gGz - ngz);
        const octile = ddx > ddz ? ddx + 0.41421356 * ddz : ddz + 0.41421356 * ddx;
        heapPush(ni, ng + octile * heurScale);
      }
    }
  }

  if (!foundGoal) {
    const fb = steerTamLoDestination({ x: startX, z: startZ, teamId: selfTeamId }, safeDest.x, safeDest.z, world, opts);
    return {
      waypoints: [fb, safeDest],
      totalLength: hypot2(fb.x - startX, fb.z - startZ) + hypot2(safeDest.x - fb.x, safeDest.z - fb.z),
      usedFallback: true,
    };
  }

  // Reconstruct cell path
  const rawPts: TamLoPoint[] = [];
  let trace = gIdx;
  while (trace >= 0 && trace !== sIdx) {
    rawPts.push({
      x: navCellCenter(trace % SAFE_NAV_N),
      z: navCellCenter((trace / SAFE_NAV_N) | 0),
    });
    trace = safeNavParent[trace]!;
  }
  rawPts.reverse();
  if (rawPts.length === 0) {
    return { waypoints: [safeDest], totalLength: directDist, usedFallback: false };
  }
  rawPts[rawPts.length - 1] = safeDest;

  // Smooth path conservatively so straight legs (<= 8.5m) stay out of towers/enemies/bushes
  // AND preserve curved stealth bends along the jungle/bush route.
  const cellPenaltyOf = (wx: number, wz: number): number => {
    const idx = worldToNavCoord(wz) * SAFE_NAV_N + worldToNavCoord(wx);
    return safeNavPenaltyStamp[idx] === stamp ? safeNavPenalty[idx]! : 0;
  };
  const segHazardFree = (a: TamLoPoint, b: TamLoPoint): boolean => {
    const segLen = hypot2(b.x - a.x, b.z - a.z);
    if (segLen > SAFE_NAV_MIN_STEP_CORRIDOR) return false;
    if (segLen > 0.25 && !isTamLoSegmentClear(a.x, a.z, b.x, b.z, TAM_LO_BODY_RADIUS + 0.04)) return false;
    const maxAllowedPen = Math.max(cellPenaltyOf(a.x, a.z), cellPenaltyOf(b.x, b.z)) + 0.4;
    const samples = Math.max(2, Math.ceil(segLen * 2));
    for (let k = 1; k < samples; k += 1) {
      const t = k / samples;
      const sx = a.x + (b.x - a.x) * t;
      const sz = a.z + (b.z - a.z) * t;
      const idx = worldToNavCoord(sz) * SAFE_NAV_N + worldToNavCoord(sx);
      if (walk[idx] === 0 || safeNavBlockedStamp[idx] === stamp || isBushCellBlocked(idx)) return false;
      const pen = safeNavPenaltyStamp[idx] === stamp ? safeNavPenalty[idx]! : 0;
      if (pen > maxAllowedPen) return false;
    }
    return true;
  };

  const fullChain: TamLoPoint[] = [{ x: startX, z: startZ }, ...rawPts];
  const smoothed: TamLoPoint[] = [];
  let curIdx = 0;
  while (curIdx < fullChain.length - 1) {
    let nextIdx = curIdx + 1;
    const anchor = fullChain[curIdx]!;
    for (let probe = fullChain.length - 1; probe > curIdx + 1; probe -= 1) {
      if (segHazardFree(anchor, fullChain[probe]!)) {
        nextIdx = probe;
        break;
      }
    }
    smoothed.push(fullChain[nextIdx]!);
    curIdx = nextIdx;
  }

  let totalLength = 0;
  let px = startX;
  let pz = startZ;
  for (let i = 0; i < smoothed.length; i += 1) {
    const pt = smoothed[i]!;
    totalLength += hypot2(pt.x - px, pt.z - pz);
    px = pt.x;
    pz = pt.z;
  }

  return { waypoints: smoothed, totalLength, usedFallback: false };
}

// ---------------------------------------------------------------------------------------------------------------------
// Structure Defense & Weak-Lane / Guerrilla Helpers
// ---------------------------------------------------------------------------------------------------------------------

interface VisibleEnemyStructAttack {
  readonly structure: StructureState;
  readonly attacker: FighterState;
}

/**
 * Finds all living allied structures currently attacked by at least one VISIBLE active enemy hero.
 */
function findAttackedAllyStructures(
  world: World,
  selfTeamId: TeamId,
  visibleEnemies: readonly FighterState[],
  recentStructHits: ReadonlyMap<number, { readonly attackerId: number; readonly tick: number }>,
): VisibleEnemyStructAttack[] {
  const out: VisibleEnemyStructAttack[] = [];
  for (let i = 0; i < world.structures.length; i += 1) {
    const s = world.structures[i]!;
    if (s.teamId !== selfTeamId || !isStructureActive(s)) continue;

    let attacker: FighterState | null = null;
    for (let j = 0; j < visibleEnemies.length; j += 1) {
      const e = visibleEnemies[j]!;
      if (s.targetId === e.id) {
        attacker = e;
        break;
      }
      const d = hypot2(e.x - s.x, e.z - s.z);
      if (
        d <= 14.8 + bossExtraRadius(s) &&
        (e.targetId === s.id || (e.cast !== null && e.cast.targetId === s.id))
      ) {
        attacker = e;
        break;
      }
    }
    if (!attacker) {
      const rec = recentStructHits.get(s.id);
      if (rec && world.tick - rec.tick <= 120) {
        const vis = visibleEnemies.find(
          (e) => e.id === rec.attackerId && hypot2(e.x - s.x, e.z - s.z) <= 18.0,
        );
        if (vis) attacker = vis;
      }
    }
    if (attacker) {
      out.push({ structure: s, attacker });
    }
  }
  return out;
}

/**
 * Decides whether `self` should rotate/stay to defend an attacked allied structure:
 * - If allied Nexus (Tổng đàn) is under visible attack -> whole team returns (`true`).
 * - If an allied tower is under visible attack and `self` is within 40m:
 *   - Bot assigned to that tower's lane always defends it.
 *   - Among bots assigned to OTHER lanes (or `'roam'`), at most 1 bot rotates to defend.
 */
export function selectTowerDefenseAssignment(params: {
  readonly world: World;
  readonly self: FighterState;
  readonly visibleEnemies: readonly FighterState[];
  readonly roles: ReadonlyMap<number, TamLoRole>;
  readonly recentStructHits: ReadonlyMap<number, { readonly attackerId: number; readonly tick: number }>;
}): VisibleEnemyStructAttack | null {
  const { world, self, visibleEnemies, roles, recentStructHits } = params;
  const attacked = findAttackedAllyStructures(world, self.teamId, visibleEnemies, recentStructHits);
  if (attacked.length === 0) return null;

  // Priority 1: Nexus under attack -> entire team returns!
  const nexusAtk = attacked.find((a) => a.structure.structureKind === 'nexus');
  if (nexusAtk) {
    return nexusAtk;
  }

  // Priority 2: Closest attacked tower within 40m of `self`
  let bestAtk: VisibleEnemyStructAttack | null = null;
  let bestDist = Infinity;
  for (const a of attacked) {
    const d = hypot2(a.structure.x - self.x, a.structure.z - self.z);
    if (d <= TAM_LO_TOWER_DEFEND_RADIUS + RANGE_EPS && d < bestDist) {
      bestDist = d;
      bestAtk = a;
    }
  }
  if (!bestAtk) return null;

  const myRole = roles.get(self.id) ?? 'mid';
  if (myRole === bestAtk.structure.lane) {
    return bestAtk;
  }

  // Cap off-lane rotations to at most 1 teammate (preferring roam, then nearest within 40m)
  const candidates: Array<{ id: number; isRoam: boolean; dist: number }> = [];
  for (const f of world.fighters) {
    if (f.teamId !== self.teamId || !isFighterActive(f)) continue;
    const role = roles.get(f.id) ?? 'mid';
    if (role === bestAtk.structure.lane) continue;
    const d = hypot2(bestAtk.structure.x - f.x, bestAtk.structure.z - f.z);
    if (d <= TAM_LO_TOWER_DEFEND_RADIUS + RANGE_EPS) {
      candidates.push({ id: f.id, isRoam: role === 'roam', dist: d });
    }
  }
  candidates.sort((a, b) => {
    if (a.isRoam !== b.isRoam) return a.isRoam ? -1 : 1;
    if (Math.abs(a.dist - b.dist) > 1e-4) return a.dist - b.dist;
    return a.id - b.id;
  });

  if (candidates[0]?.id === self.id) {
    return bestAtk;
  }
  return null;
}

/**
 * Picks the best safe stealth bush near `lane` closest to `(nearX, nearZ)` and outside unsafe enemy structures.
 */
function pickSafeBushNearLane(
  world: World,
  selfTeamId: TeamId,
  lane: TamLoLaneId,
  nearX: number,
  nearZ: number,
  suspectedBushes: ReadonlySet<number>,
  avoidSuspected: boolean,
): BushMeta | null {
  let best: BushMeta | null = null;
  let bestScore = Infinity;
  for (const bm of BUSH_META) {
    if (bm.nearestLane !== lane && bm.laneDist > 18) continue;
    if (avoidSuspected && suspectedBushes.has(bm.id)) continue;
    let inUnsafeTower = false;
    for (const s of world.structures) {
      if (s.teamId !== selfTeamId && isStructureActive(s)) {
        if (hypot2(bm.cx - s.x, bm.cz - s.z) <= towerDangerRadius(s) + 1.0) {
          inUnsafeTower = true;
          break;
        }
      }
    }
    if (inUnsafeTower) continue;
    const dist = hypot2(bm.cx - nearX, bm.cz - nearZ) + bm.laneDist * 0.4;
    if (dist < bestScore) {
      bestScore = dist;
      best = bm;
    }
  }
  return best;
}

/**
 * Evaluates Du Kích ambush opportunity across the 3 lanes using ONLY visible enemies.
 * Returns `{ lane, bush, target }` or `null` if no opportunity exists (stand behind Mid minions).
 */
export function evaluateDuKichOpportunity(params: {
  readonly world: World;
  readonly self: FighterState;
  readonly visibleEnemies: readonly FighterState[];
  readonly suspectedBushes: ReadonlySet<number>;
  readonly avoidSuspected: boolean;
  readonly prevLane: TamLoLaneId | null;
}): {
  readonly lane: TamLoLaneId;
  readonly bush: BushMeta | null;
  readonly target: FighterState;
} | null {
  const { world, self, visibleEnemies, suspectedBushes, avoidSuspected, prevLane } = params;
  if (visibleEnemies.length === 0) return null;

  let bestScore = -Infinity;
  let bestLane: TamLoLaneId | null = null;
  let bestTarget: FighterState | null = null;

  for (const lane of LANES) {
    let alliesOnLane = 0;
    for (const f of world.fighters) {
      if (f.teamId !== self.teamId || !isFighterActive(f) || f.id === self.id) continue;
      if (nearestPointOnLane(f.x, f.z, lane).dist <= 18.0) alliesOnLane += 1;
    }

    const enemiesOnLane: FighterState[] = [];
    for (const e of visibleEnemies) {
      if (nearestPointOnLane(e.x, e.z, lane).dist <= 18.0) enemiesOnLane.push(e);
    }
    if (enemiesOnLane.length === 0) continue;

    // Pick best target on this lane (lowest HP / furthest from enemy base)
    for (const e of enemiesOnLane) {
      const hpFrac = (e.hp + e.shield) / Math.max(1, e.maxHp);
      const proj = projectOntoTeamLane(e.x, e.z, self.teamId, lane);
      const overextended = proj.progress < proj.totalLen * 0.58;
      const outnumbered = alliesOnLane + 1 > enemiesOnLane.length;
      const lowHp = hpFrac <= 0.65;

      if (!lowHp && !outnumbered && !overextended) continue;

      const travelDist = hypot2(e.x - self.x, e.z - self.z);
      const laneSticky = prevLane === lane ? 25 : 0;
      const score =
        (lowHp ? (1 - hpFrac) * 140 : 0) +
        (alliesOnLane >= enemiesOnLane.length ? 55 : 0) +
        (overextended ? 30 : 0) +
        laneSticky -
        travelDist * 0.45;
      if (score > bestScore) {
        bestScore = score;
        bestLane = lane;
        bestTarget = e;
      }
    }
  }

  if (!bestLane || !bestTarget) return null;

  const bush = pickSafeBushNearLane(
    world,
    self.teamId,
    bestLane,
    bestTarget.x,
    bestTarget.z,
    suspectedBushes,
    avoidSuspected,
  );
  return { lane: bestLane, bush, target: bestTarget };
}

// ---------------------------------------------------------------------------------------------------------------------
// Tam Lộ Brain Factory
// ---------------------------------------------------------------------------------------------------------------------

// ---------------------------------------------------------------------------------------------------------------------
// 16am: item shopping for Tam Lộ bots
// ---------------------------------------------------------------------------------------------------------------------

/** HP fraction under which a bot drinks a Bình Kim Sang (away from the fountain). */
const TAM_LO_AI_POTION_HP_FRAC = 0.45;
/** HP fraction under which a bot pops Kim Chung Tráo when a hero is attacking it. */
const TAM_LO_AI_ACTIVE_HP_FRAC = 0.25;
/** Bots recall to shop at most once per this many ticks (60 real seconds). */
const TAM_LO_AI_SHOP_RECALL_COOLDOWN_TICKS = 60 * TAM_LO_TICKS_PER_REAL_SEC;
/** Bots never recall to shop while under this HP/MP fraction handling (the retreat logic owns low HP). */
const TAM_LO_AI_SHOP_RECALL_MIN_HP_FRAC = 0.4;

export interface TamLoShopper {
  /** Buy / drink / panic commands for this tick (works while dead). */
  commands(world: World, self: FighterState): Command[];
  /** True when the bot should recall to spend its gold (call only when a recall is safe). */
  wantsShopRecall(world: World, self: FighterState): boolean;
  noteRecall(tick: number): void;
  /** 16ar: clear recall cooldown when an uncompleted shop recall is interrupted. */
  resetRecallCooldown?(): void;
}

export interface TamLoShopperOptions {
  /** 25: Mắt canh wards to keep in the bag (0 = never buy). Bought at the fountain after the build item, with spare gold. */
  readonly wardTarget?: (world: World, self: FighterState) => number;
}

export function createTamLoShopper(opts: TamLoShopperOptions = {}): TamLoShopper {
  let buildIdx = 0;
  let lastRecallTick = -1e9;

  const nextBuildItem = (self: FighterState): string | null => {
    const build = tamLoBuildFor(self.characterId);
    while (buildIdx < build.length) {
      const id = build[buildIdx]!;
      const q = quoteTamLoBuy(self, id);
      if (!q.ok && (q.reason === 'owned' || q.reason === 'boots')) {
        buildIdx += 1;
        continue;
      }
      if (self.inv.slots.includes(id)) {
        buildIdx += 1;
        continue;
      }
      return id;
    }
    return null;
  };

  return {
    commands(world, self) {
      const cmds: Command[] = [];
      // The sim ignores shop commands outside the fighting phase, so do not advance the build list then.
      if (world.phase !== 'fighting') return cmds;
      const inv = self.inv;
      const dead = !isFighterActive(self);
      const fountain = TAM_LO_FOUNTAINS[self.teamId];
      const atHome = isFighterShopping(self, fountain);
      if (atHome) {
        const next = nextBuildItem(self);
        let gold = inv.gold;
        if (next) {
          const q = quoteTamLoBuy(self, next);
          if (q.ok) {
            cmds.push({ actor: self.id, type: 'buy', itemId: next });
            buildIdx += 1;
            gold -= q.cost;
          }
        }
        // Potion: needs 2+ free bag slots (so a combine / next item still fits) and spare gold.
        const freeSlots = TAM_LO_ITEM_SLOTS - inv.slots.length;
        const nextCost = next ? quoteTamLoBuy(self, next).cost : 0;
        const spare = inv.potions === 0 ? gold >= 60 : gold >= nextCost + 60;
        if (cmds.length === 0 && freeSlots >= 2 && inv.potions < TAM_LO_POTION_MAX && spare) {
          cmds.push({ actor: self.id, type: 'buy', itemId: TAM_LO_POTION_ID });
          gold -= quoteTamLoBuy(self, TAM_LO_POTION_ID).cost;
        }
        // 25: Mắt canh (75) up to the wanted count, from gold left after this tick's item / potion.
        const wantWards = opts.wardTarget ? Math.min(TAM_LO_WARD_MAX_HELD, opts.wardTarget(world, self)) : 0;
        if (inv.wards < wantWards) {
          const wq = quoteTamLoBuy(self, TAM_LO_WARD_ID);
          if (wq.ok && gold >= wq.cost) cmds.push({ actor: self.id, type: 'buy', itemId: TAM_LO_WARD_ID });
        }
      }
      if (dead || world.phase !== 'fighting') return cmds;
      const hpFrac = self.hp / Math.max(1, self.maxHp);
      if (!atHome && hpFrac < TAM_LO_AI_POTION_HP_FRAC && inv.potions > 0 && inv.potionHealTicks <= 0 && self.camDuocTicks <= 0) {
        cmds.push({ actor: self.id, type: 'useItem', kind: 'potion' });
      }
      if (hpFrac < TAM_LO_AI_ACTIVE_HP_FRAC && hasTamLoItem(self, TAM_LO_ACTIVE_ITEM_ID) && inv.activeCd <= 0) {
        // Under attack by an enemy hero in range.
        for (const f of world.fighters) {
          if (f.teamId === self.teamId || !isFighterActive(f) || !isActorVisibleToTeam(world, f, self.teamId)) continue;
          if (f.targetId === self.id && hypot2(f.x - self.x, f.z - self.z) <= 14) {
            cmds.push({ actor: self.id, type: 'useItem', kind: 'active' });
            break;
          }
        }
      }
      return cmds;
    },
    wantsShopRecall(world, self) {
      if (world.tick - lastRecallTick < TAM_LO_AI_SHOP_RECALL_COOLDOWN_TICKS) return false;
      if (self.hp / Math.max(1, self.maxHp) < TAM_LO_AI_SHOP_RECALL_MIN_HP_FRAC) return false;
      if (self.mp / Math.max(1, self.maxMp) < 0.2) return false;
      if (isFighterShopping(self, TAM_LO_FOUNTAINS[self.teamId])) return false;
      const next = nextBuildItem(self);
      if (!next) return false;
      const q = quoteTamLoBuy(self, next);
      return q.ok;
    },
    noteRecall(tick) {
      lastRecallTick = tick;
    },
    resetRecallCooldown() {
      lastRecallTick = -1e9;
    },
  };
}

export interface ManagedCombatPolicy {
  readonly pickKepMoveDest: (obs: AiObservation) => { x: number; z: number };
  readonly canCastGapCloser: (skillId: string, obs: AiObservation) => boolean;
  readonly pickSpacingMoveDest: (obs: AiObservation) => { x: number; z: number } | null;
  readonly shouldHoldCastForSpacing: (obs: AiObservation) => boolean;
  readonly shouldAbortCastForSafety: (obs: AiObservation) => 'none' | 'kite' | 'urgent';
  readonly shouldAvoidLongCommit?: (obs: AiObservation) => boolean;
  /** 19c: active AMBUSH spring burst — commit CC / gap-closer first without empty kẹp feint. */
  readonly ambushBurstActive?: boolean;
  /** 19c: Mồi briefly holds first damage swing (<0.5s) while Phục finishes closing so both land within <=1s. */
  readonly shouldHoldOpeningHit?: (obs: AiObservation) => boolean;
  /** 33b: commit damage / gap-closer immediately (teamfight with ally engaged, or safe ranged poke). */
  readonly preferImmediateRelease?: (obs: AiObservation) => boolean;
}

export interface TamLoBrainParams {
  readonly difficulty: AiDifficulty;
  readonly actorId: number;
  readonly seed: number;
  readonly personality?: TlcBotPersonality;
  readonly execCombat: (
    obs: AiObservation,
    clampPoint: (x: number, z: number) => { x: number; z: number },
    managedCombat?: ManagedCombatPolicy,
  ) => Command[];
  readonly resetCombatState: () => void;
}

export interface TamLoAiBrain {
  nextCommands(world: World): Command[];
  observeEvents(events: readonly SimEvent[]): void;
  getAssignedRole(): TamLoRole | null;
  /** 16aq: current macro intent name (FARM_LANE, PUSH, DEFEND, ROAM_GANK, RECALL, SHOP_AND_RETURN, ESCAPE, CHASE, SEARCH_BUSH, AMBUSH). */
  getIntent(): string;
  /** 16ar: shared deterministic team macro plan (null for easy/normal tiers). */
  getTeamPlan(): TamLoTeamPlan | null;
  /** 19c: total cached safe-nav replans in this brain instance (verifies event-driven replanning). */
  getNavReplanCount?(): number;
  /** 25: jungle layer snapshot (mode, current camp, planned route, gank / invade state, last ward reason) for tests. */
  getJungleDebug?(): TamLoJungleDebug;
  /** 20b: hard decision-layer snapshot (regime, locked target, target switches, retreat goal) for tests / debug. */
  getHardDebug?(): TamLoHardDebug;
  /** 27: last-hit steal state (phase, monster, reason) for tests / debug. */
  getStealDebug?(): TamLoStealDebug;
}

export interface TamLoStealDebug {
  readonly phase: 'none' | 'lurk' | 'strike' | 'flee';
  readonly monsterId: number | null;
  readonly reason: string;
  /** Monster ids this bot finished with the last hit during a steal. */
  readonly stolen: readonly number[];
  /** Last lurk evaluation: our ~1s burst and the monster HP predicted at our arrival. */
  readonly burst: number;
  readonly hpAtArrival: number;
}

export interface TamLoJungleDebug {
  readonly mode: string;
  readonly camp: number;
  readonly route: readonly number[];
  readonly gankLane: TamLoLaneId | null;
  readonly gankTargetId: number | null;
  readonly invadeCamp: number;
  readonly late: boolean;
  readonly reason: string;
  readonly lastWardReason: string;
}

export interface TamLoHardDebug {
  readonly regime: 'survive' | 'engage' | 'objective';
  readonly lockedTargetId: number | null;
  readonly targetSwitches: number;
  readonly lastSwitchReason: string;
  readonly surviveGoal: TamLoPoint | null;
  readonly awarenessReason: string;
  /** 21d: post-fight push reason while pushing, else null. */
  readonly pushMode?: string | null;
  /** 22b: tower siege state (`siege_hit:<id>` while hitting, else the last exit reason). */
  readonly siege?: string | null;
  /** 29: committed defense (`<source>:<structId>:<travel|site>`) or null. */
  readonly defense?: string | null;
  /** 31: boss commitment `camp:reason` while committed (null otherwise). */
  readonly bossCommit?: string | null;
  /** 31: team-plan assignment declined for the local boss (`boss:camp>call`), null otherwise. */
  readonly planDecline?: string | null;
  /** 101: true while an undecided bot is made to stick to one choice. */
  readonly settling?: boolean;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

function toSelfView(f: FighterState, out: Mutable<AiSelfView>): AiSelfView {
  out.id = f.id;
  out.teamId = f.teamId;
  out.characterId = f.characterId;
  out.x = f.x;
  out.z = f.z;
  out.facing = f.facing;
  out.hp = f.hp;
  out.maxHp = f.maxHp;
  out.mp = f.mp;
  out.maxMp = f.maxMp;
  out.state = f.state;
  out.targetId = f.targetId;
  out.cast = f.cast
    ? {
        skillId: f.cast.skillId,
        targetId: f.cast.targetId,
        tick: f.cast.tick,
        committed: f.cast.committed,
      }
    : null;
  out.kepBank = f.kepBank
    ? {
        targetId: f.kepBank.targetId,
        count: f.kepBank.count,
        lastKepTick: f.kepBank.lastKepTick,
      }
    : null;
  out.phongLoiCd = f.cooldowns.phongLoi ?? 0;
  out.cooldowns = f.cooldowns;
  out.hpPotions = f.hpPotions;
  out.mpPotions = f.mpPotions;
  out.hpPotionCd = f.hpPotionCd;
  out.mpPotionCd = f.mpPotionCd;
  out.combo = f.combo;
  out.comboTicks = f.comboTicks;
  out.nhietDan = f.nhietDan;
  out.poisonTicks = f.poisonTicks;
  out.rootTicks = f.rootTicks;
  out.suyNhuocTicks = f.suyNhuocTicks;
  out.storedBonus = f.storedBonus;
  out.storedBonusTicks = f.storedBonusTicks;
  out.dodgeBuff = f.dodgeBuff;
  out.tocKichTargetId = f.tocKichTargetId;
  out.tocKichElapsedTicks = f.tocKichElapsedTicks;
  out.tocKichGapTicks = f.tocKichGapTicks;
  out.tocKichActive = f.tocKichActive;
  out.docTan = f.docTan;
  out.tangHinhTicks = f.tangHinhTicks;
  out.level = f.level;
  out.rageTicks = f.rageTicks;
  out.cuongKhiTicks = f.cuongKhiTicks;
  out.cuongKhiAmount = f.cuongKhiAmount;
  out.longQuyenTicks = f.longQuyenTicks;
  return out;
}

function toOpponentView(f: FighterState, isV2: boolean): AiOpponentView {
  return {
    id: f.id,
    teamId: f.teamId,
    ...(isV2 ? { balance: 'v2' as const, shield: f.shield } : {}),
    characterId: f.characterId,
    x: f.x,
    z: f.z,
    facing: f.facing,
    hp: f.hp,
    maxHp: f.maxHp,
    mp: f.mp,
    maxMp: f.maxMp,
    state: f.state,
    combo: f.combo,
    isPoisoned: f.poisonTicks > 0,
    isRooted: f.rootTicks > 0,
    level: f.level,
    rageTicks: f.rageTicks,
    cuongKhiTicks: f.cuongKhiTicks,
    cuongKhiAmount: f.cuongKhiAmount,
    longQuyenTicks: f.longQuyenTicks,
    barrierAmount: f.subSkills?.barrierAmount ?? 0,
    phuShield: f.inv.phuShield,
    cast: f.cast
      ? {
          skillId: f.cast.skillId,
          tick: f.cast.tick,
          committed: f.cast.committed,
        }
      : null,
  };
}

function toAllyView(f: FighterState): AiAllyView {
  return {
    id: f.id,
    teamId: f.teamId,
    characterId: f.characterId,
    x: f.x,
    z: f.z,
    facing: f.facing,
    hp: f.hp,
    maxHp: f.maxHp,
    state: f.state,
    combo: f.combo,
    isPoisoned: f.poisonTicks > 0,
    isRooted: f.rootTicks > 0,
    isSuyNhuoc: f.suyNhuocTicks > 0,
  };
}

interface LastSeenEnemyRecord {
  x: number;
  z: number;
  hp: number;
  maxHp: number;
  tick: number;
  bushIdx: number;
  /** `bushesNear` of (x, z), filled on first use (x and z never change in a record). */
  nearBushes?: readonly number[] | undefined;
  /** 16aq: velocity in metres per tick from visible samples, plus what we knew about the hero when last seen. */
  vx: number;
  vz: number;
  shield: number;
  characterId: string;
  dmgMult: number;
  defMult: number;
  /** 16aq: a bot already searched this vanish bush (do not search again). */
  searched: boolean;
}

/**
 * Picks the best non-self-harm damaging skill against a structure (never kẹp, since structures ignore kẹp/procs).
 */
function pickStructureAttackSkill(
  self: FighterState,
  distToStruct: number,
  world: World,
): string {
  const chId = self.characterId ?? DEFAULT_CHARACTER_ID;
  const cd = (id: string): number => self.cooldowns[id] ?? 0;
  const eff = (sk: { readonly range: number; readonly fixedRange?: boolean }, sRadius: number) =>
    effectiveRange(self, sk, world.config.balance, world.config.mode) + Math.max(0, sRadius - 0.45);
  void eff;

  switch (chId) {
    case 'thietThuong':
      if (cd(PHONG_LOI_SKILL.id) === 0 && distToStruct <= 5.0) return PHONG_LOI_SKILL.id;
      return NORMAL_SKILL.id;
    case 'kiemKhach':
      return KIEM_PHAP_SKILL.id;
    case 'cungThu':
      return LIEN_TIEN_SKILL.id;
    case 'ninja':
      return NHAT_KICH_SKILL.id;
    case 'quyenSu':
      return CHUONG_SKILL.id;
    case 'daoKhach':
      return DAO_PHAP_SKILL.id;
    case 'daiPhu':
      return THAN_CHUONG_SKILL.id;
    case 'bachPhong':
      return BACH_PHONG_F1_SKILL.id;
    default:
      return NORMAL_SKILL.id;
  }
}

const GAP_CLOSER_SKILLS: ReadonlySet<string> = new Set([
  LUOT_SKILL.id,
  LUOT_NINJA_SKILL.id,
  THIEN_MA_QUANG_HUYET_SKILL.id,
]);

const NON_DAMAGE_SKILLS: ReadonlySet<string> = new Set([
  'kinhCong',
  'cuongKhi',
  'hoiXuan',
  'giaiDoc',
  'suyNhuoc',
  'khiCong',
  'tangHinh',
  'cotTran',
  'xuyenVanTien',
  'thienKiem',
  'thienLoi',
]);

function tamLoDamageFactorVsFighter(
  world: World,
  self: FighterState,
  target: FighterState,
): number {
  const def = getCharacter(self.characterId, world.config.balance, world.config.mode);
  let mult = 1;
  if (self.rageTicks > 0) {
    mult *= RAGE_DAMAGE_DEALT_MULT;
    if (def.rage) mult *= def.rage.dealtMult;
  }
  if (self.hoiXuanTicks > 0) mult *= HOI_XUAN_DMG_MULT;
  if (isSpearInLongQuyen(self)) mult *= LONG_QUYEN_DMG_MULT;
  if (self.suyNhuocTicks > 0) mult *= SUY_NHUOC_DMG_MULT;
  if (self.tuLucTicks > 0 && self.phaKhiTicks === 0) mult *= TU_LUC_DMG_MULT;
  if (self.chienHonTicks > 0) mult *= CHIEN_HON_DEALT_MULT;
  if (self.noTamTicks > 0) mult *= NO_TAM_DEALT_MULT;
  if (world.config.mode === 'tamLo') {
    mult *= tamLoItemDamageMult(self) * tamLoLevelDamageMult(self.level);
    mult *= tamLoLevelDefenseMult(target.level) * tamLoItemDefenseMult(target);
  }
  if (target.suyNhuocTicks > 0) mult *= SUY_NHUOC_VULN_MULT;
  if (world.config.balance === 'v2' && target.poisonTicks > 0) mult *= BAO_DOC_V2_VULN_MULT;
  return mult;
}

/** 92b: F2 ults ignore every damage-increasing effect; only weakening debuffs and the target's defences count. */
function tamLoUltFactorVsFighter(self: FighterState, target: FighterState): number {
  return (
    (self.suyNhuocTicks > 0 ? SUY_NHUOC_DMG_MULT : 1) *
    tamLoSubSkillDamageMult(self) *
    tamLoLevelDefenseMult(target.level) *
    tamLoItemDefenseMult(target)
  );
}

function estimateSkillTotalDamageVsFighter(
  world: World,
  self: FighterState,
  skillId: string,
  target: FighterState,
): number {
  const def = getCharacter(self.characterId, world.config.balance, world.config.mode);
  const sk = getSkillFor(self, skillId);
  if (!sk) return 0;

  let base: number;
  if (skillId === CHUONG_SKILL.id) {
    base = skillBaseTotal(CHUONG_SKILL, 0) * (1 + (CHUONG_COMBO_BONUS[self.combo] ?? 0));
  } else if (skillId === QUYEN_LIEN_SKILL.id) {
    base = (QUYEN_LIEN_DAMAGE[self.combo] ?? 150) + (self.combo >= 1 ? QUYEN_LIEN_BONUS : 0);
  } else if (skillId === THIEN_MA_QUANG_HUYET_SKILL.id) {
    base = thienMaDamageOf(world.config.mode, self.nhietDan);
  } else if (skillId === BACH_PHONG_F1_SKILL.id || (skillId === NORMAL_SKILL.id && def.normalIsF1)) {
    base = BACH_PHONG_F1_BASE_DAMAGE + Math.max(0, self.maxHp - self.hp);
  } else if (skillId === NORMAL_SKILL.id) {
    base = def.normal?.hits[0]?.damage ?? NORMAL_SKILL.hits[0]!.damage;
  } else {
    const v2Base = world.config.balance === 'v2' ? SKILL_BASE_DAMAGE_V2[skillId] : undefined;
    base = v2Base ?? skillBaseTotal(sk, 0);
  }

  let total = base * tamLoDamageFactorVsFighter(world, self, target);
  if (skillId === THIEN_MA_QUANG_HUYET_SKILL.id && world.config.mode === 'tamLo') {
    const flatBonus = THIEN_MA_PER_LEVEL_BONUS * self.level;
    const targetDef =
      tamLoLevelDefenseMult(target.level) *
      tamLoItemDefenseMult(target) *
      (target.suyNhuocTicks > 0 ? SUY_NHUOC_VULN_MULT : 1) *
      (world.config.balance === 'v2' && target.poisonTicks > 0 ? BAO_DOC_V2_VULN_MULT : 1);
    total += flatBonus * targetDef;
  }
  return Math.round(total);
}

function estimateFighterMoveSpeed(world: World, self: FighterState, allowKinhCongIfReady: boolean): number {
  let speed = world.config.moveSpeed;
  if (world.config.mode === 'tamLo') speed *= tamLoItemSpeedMult(world, self);
  if (self.cuongKhiTicks > 0) speed *= CUONG_KHI_SPEED_MULT;
  const def = getCharacter(self.characterId, world.config.balance, world.config.mode);
  const kcDef = getSkillFor(self, 'kinhCong');
  const kcReady =
    allowKinhCongIfReady &&
    def.skills.includes('kinhCong') &&
    (self.cooldowns.kinhCong ?? 0) <= 0 &&
    self.mp >= (kcDef?.mpCost ?? 0);
  if (self.kinhCongTicks > 0 || kcReady) {
    speed *= kinhCongSpeedMultOf(self);
  }
  return Math.max(1, speed);
}

/**
 * Conservative upper bound of damage `self` can actually land on `target` within `windowSec`
 * using off-cooldown skills and movement (factoring `kinhCong` speed when ready).
 */
export function estimateAvailableBurstDamageInWindow(
  world: World,
  self: FighterState,
  target: FighterState,
  windowSec = 1.2,
): number {
  const tickRate = Math.max(1, world.config.tickRate);
  const windowTicks = Math.max(12, Math.round(windowSec * tickRate));
  const dist = hypot2(target.x - self.x, target.z - self.z);
  const def = getCharacter(self.characterId, world.config.balance, world.config.mode);
  const moveSpeed = estimateFighterMoveSpeed(world, self, true);

  let initWaitTicks = 0;
  if (self.rootTicks > 0) {
    const normalR = effectiveRange(self, getSkillFor(self, NORMAL_SKILL.id) ?? NORMAL_SKILL, world.config.balance, world.config.mode);
    if (dist > normalR) initWaitTicks = Math.max(initWaitTicks, self.rootTicks);
  }
  if (self.cast !== null) {
    const activeSk = getSkillFor(self, self.cast.skillId);
    if (activeSk) {
      initWaitTicks = Math.max(initWaitTicks, Math.max(0, activeSk.commitTick - self.cast.tick));
    }
  }
  if (initWaitTicks >= windowTicks) return 0;

  const kepBonus =
    self.kepBank !== null &&
    self.kepBank.targetId === target.id &&
    world.tick - self.kepBank.lastKepTick < world.config.kepBankExpireTicks
      ? self.kepBank.count * 60
      : 0;

  const normalSk = getSkillFor(self, NORMAL_SKILL.id) ?? NORMAL_SKILL;
  const normalHitTick = normalSk.hits[0]?.tick ?? 12;
  const normalDmg = estimateSkillTotalDamageVsFighter(world, self, NORMAL_SKILL.id, target);
  const candidates: string[] = [NORMAL_SKILL.id];
  for (const sid of def.skills) {
    if (sid !== null && !NON_DAMAGE_SKILLS.has(sid) && sid !== NORMAL_SKILL.id) candidates.push(sid);
  }

  let bestBurst = 0;
  for (const sid of candidates) {
    const sk = getSkillFor(self, sid);
    if (!sk || (sk.minLevel !== undefined && self.level < sk.minLevel)) continue;
    const cd = self.cooldowns[sid] ?? 0;
    if (cd > windowTicks * 0.4 || self.mp < sk.mpCost) continue;
    const skRange = effectiveRange(self, sk, world.config.balance, world.config.mode);
    const gapCloser = GAP_CLOSER_SKILLS.has(sid) && dist <= skRange + 0.1;
    const walkDist = gapCloser ? 0 : Math.max(0, dist - skRange + 0.15);
    const startDelay = initWaitTicks + Math.max(cd, (walkDist / moveSpeed) * tickRate);
    if (startDelay >= windowTicks) continue;

    const totalDmg = estimateSkillTotalDamageVsFighter(world, self, sid, target);
    const hits = sk.hits;
    if (hits.length === 0) continue;
    const baseTotal = Math.max(1, skillBaseTotal(sk, 0));
    let landedDmg = 0;
    for (let i = 0; i < hits.length; i += 1) {
      const h = hits[i]!;
      const hitAt = startDelay + h.tick;
      if (hitAt <= windowTicks) {
        landedDmg += (totalDmg * h.damage) / baseTotal;
      }
    }
    if (landedDmg <= 0) continue;

    let followDmg = 0;
    const afterFirstCommit = startDelay + (gapCloser ? Math.min(sk.commitTick, sk.duration) : sk.duration);
    if (sid !== NORMAL_SKILL.id && afterFirstCommit + normalHitTick <= windowTicks) {
      followDmg = normalDmg;
    } else if (sid === NORMAL_SKILL.id && startDelay + normalSk.duration + normalHitTick <= windowTicks) {
      followDmg = normalDmg;
    }
    const candidateTotal = Math.round(landedDmg + followDmg + (sid !== NORMAL_SKILL.id ? kepBonus : 0));
    if (candidateTotal > bestBurst) bestBurst = candidateTotal;
  }

  return bestBurst;
}

/**
 * Deterministic instant-combo damage available right now within melee/skill range without chasing,
 * used in SỐNG CÒN to allow guaranteed lethal finishes during retreat.
 */
function estimateGuaranteedComboDamage(world: World, self: FighterState, target: FighterState): number {
  if (self.cast !== null) return 0;
  const dist = hypot2(target.x - self.x, target.z - self.z);
  const def = getCharacter(self.characterId, world.config.balance, world.config.mode);
  let best = 0;
  const checkIds: string[] = [NORMAL_SKILL.id];
  for (const sid of def.skills) if (sid !== null) checkIds.push(sid);
  for (const sid of checkIds) {
    if (NON_DAMAGE_SKILLS.has(sid)) continue;
    const sk = getSkillFor(self, sid);
    if (!sk || (self.cooldowns[sid] ?? 0) > 0 || self.mp < sk.mpCost) continue;
    const r = effectiveRange(self, sk, world.config.balance, world.config.mode);
    if (dist > r - 0.15) continue;
    const firstHitTick = sk.hits[0]?.tick ?? sk.commitTick;
    if (firstHitTick > 26 && sk.commitTick > 26) continue;
    const dmg = estimateSkillTotalDamageVsFighter(world, self, sid, target);
    if (dmg > best) best = dmg;
  }
  return best;
}

/**
 * Checks whether `self` is allowed to dive enemy tower `s` to hit/kill `target`:
 * 1) >= 2 allied minions inside tower range currently tanking aggro, OR
 * 2) `target` is killable in <= 1.2s with available burst AND `self` has > 50% HP.
 */
export function canDiveEnemyTower(
  world: World,
  self: FighterState,
  s: StructureState,
  target: FighterState | null,
): { readonly safe: boolean; readonly byMinions: boolean; readonly byBurst: boolean } {
  if (s.teamId === self.teamId || !isStructureActive(s) || s.structureKind !== 'tower') {
    return { safe: true, byMinions: false, byBurst: false };
  }
  if (isEnemyTowerSafeToEnter(world, s, self.teamId)) {
    return { safe: true, byMinions: true, byBurst: false };
  }
  if (!target || !isFighterActive(target)) {
    return { safe: false, byMinions: false, byBurst: false };
  }
  // 21d: short GROUP dive - the bots around the target finish it in <= 2s and can soak the tower meanwhile.
  if (world.config.mode === 'tamLo' && estimateTeamFinishUnderTower(world, self, target).ok) {
    return { safe: true, byMinions: false, byBurst: true };
  }
  const selfHpFrac = self.hp / Math.max(1, self.maxHp);
  if (selfHpFrac <= 0.5) {
    return { safe: false, byMinions: false, byBurst: false };
  }
  const towerShot = tamLoTowerDamageVsFighter(self.maxHp, self.level);
  if (self.hp <= towerShot * 1.15) {
    return { safe: false, byMinions: false, byBurst: false };
  }
  const targetEffHp = fighterRawEffHp(target);
  const oppProfile = getOpponentProfile(target.characterId, world.config.balance === 'v2' ? 'v2' : 'v1');
  const dodgeMult = oppProfile.hasDodge ? Math.max(0.6, 1 - oppProfile.dodgeChance * 0.5) : 1;
  // Healthy divers (>= 70% HP, > 2.2x tower shot) can commit 1.5s to finish low-HP targets instead of halting 1 hit early.
  const diveWindowSec = selfHpFrac >= 0.7 && self.hp > towerShot * 2.2 ? 1.5 : 1.2;
  const burst = Math.round(estimateAvailableBurstDamageInWindow(world, self, target, diveWindowSec) * dodgeMult);
  const byBurst = burst >= targetEffHp;
  return { safe: byBurst, byMinions: false, byBurst };
}

/**
 * 21d: can our heroes within `TAM_LO_TEAM_FOCUS_RADIUS_M` of `target` (self included, >= 2 of them) kill it inside an
 * enemy tower ring in <= `TAM_LO_TEAM_DIVE_KILL_SEC` with damage available now (ready skills included), while their
 * summed HP is >= 2x what the tower deals in that time (1 shot per second, first shot at once) and `self` survives 2
 * shots? Then the dive is short and worth it; the bots leave the ring as soon as the target is down.
 */
/** 21d: an enemy minion is a threat to our heroes only when it targets one of them and no own tower is shooting it. */
export function isEnemyMinionThreatToTeam(world: World, m: MinionState, teamId: TeamId): boolean {
  if (m.teamId === teamId || m.targetId === null || m.targetId >= 200) return false;
  const tgt = findFighterFast(world.fighters, m.targetId);
  if (!tgt || tgt.teamId !== teamId) return false;
  for (let j = 0; j < world.structures.length; j += 1) {
    const st = world.structures[j]!;
    if (st.teamId === teamId && st.targetId === m.id && isStructureActive(st)) return false;
  }
  return true;
}

/** 21d: is `e` inside the ring of a living own tower of `teamId` (being shot, or about to be)? */
export function isEnemyUnderOwnTower(world: World, e: FighterState, teamId: TeamId): boolean {
  for (let i = 0; i < world.structures.length; i += 1) {
    const st = world.structures[i]!;
    if (st.teamId !== teamId || st.structureKind !== 'tower' || !isStructureActive(st) || st.attackRange <= 0) continue;
    if (st.targetId === e.id || hypot2(e.x - st.x, e.z - st.z) <= effectiveStructureAttackRadius(st)) return true;
  }
  return false;
}

/**
 * 21d focus fire: the heroes of `self`'s team within `TAM_LO_TEAM_FOCUS_RADIUS_M` of `e` (self included) kill it within
 * `TAM_LO_TEAM_FOCUS_KILL_SEC` with the damage they have available now (ready skills included).
 */
/** Values of one fighter that every bot asks for in the same tick, each worked out on first use. */
interface FighterFacts {
  batch: number;
  f: FighterState;
  dpsPerSec: number | undefined;
  effHp: number | undefined;
  travelSpeed: number | undefined;
  dmgMult: number | undefined;
  defMult: number | undefined;
  bushIdx: number | undefined;
  nearBushes: readonly number[] | undefined;
  focusKill: boolean | undefined;
}

const fighterFactsById = new Map<number, FighterFacts>();

/** Shared facts of a fighter of the running batch; null outside a batch and for stand-ins built from memory. */
function sharedFighterFacts(world: World, f: object & { readonly id?: number }): FighterFacts | null {
  const batch = aiBatchId(world);
  if (batch === 0 || f.id === undefined) return null;
  const known = fighterFactsById.get(f.id);
  if (known !== undefined && known.batch === batch) return known.f === f ? known : null;
  const real = findFighterFast(world.fighters, f.id);
  if (real === undefined || real !== f) return null;
  const facts: FighterFacts = {
    batch,
    f: real,
    dpsPerSec: undefined,
    effHp: undefined,
    travelSpeed: undefined,
    dmgMult: undefined,
    defMult: undefined,
    bushIdx: undefined,
    nearBushes: undefined,
    focusKill: undefined,
  };
  fighterFactsById.set(real.id, facts);
  return facts;
}

/** Bushes (in map order) whose anchor lies within 6.5 m of a point. */
function bushesNear(x: number, z: number): readonly number[] {
  const out: number[] = [];
  for (const bm of BUSH_META) {
    if (hypot2(x - bm.cx, z - bm.cz) <= 6.5) out.push(bm.id);
  }
  return out;
}

export function isTeamFocusKill(world: World, self: FighterState, e: FighterState): boolean {
  if (!isFighterActive(e) || hypot2(e.x - self.x, e.z - self.z) > TAM_LO_TEAM_FOCUS_RADIUS_M) return false;
  const facts = sharedFighterFacts(world, e);
  if (facts === null) return canTeamBurstDown(world, self.teamId, e);
  // `e` is an enemy of the asking team, so the answer is the same for everyone who asks this tick
  if (e.teamId === self.teamId) return canTeamBurstDown(world, self.teamId, e);
  return (facts.focusKill ??= canTeamBurstDown(world, self.teamId, e));
}

function canTeamBurstDown(world: World, teamId: TeamId, e: FighterState): boolean {
  const effHp = fighterRawEffHp(e);
  const oppProfile = getOpponentProfile(e.characterId, world.config.balance === 'v2' ? 'v2' : 'v1');
  const dodgeMult = oppProfile.hasDodge ? Math.max(0.6, 1 - oppProfile.dodgeChance * 0.5) : 1;
  let burst = 0;
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (f.teamId !== teamId || !isFighterActive(f)) continue;
    if (hypot2(f.x - e.x, f.z - e.z) > TAM_LO_TEAM_FOCUS_RADIUS_M) continue;
    burst += estimateAvailableBurstDamageInWindow(world, f, e, TAM_LO_TEAM_FOCUS_KILL_SEC);
    if (burst * dodgeMult >= effHp) return true;
  }
  return false;
}

export function estimateTeamFinishUnderTower(
  world: World,
  self: FighterState,
  target: FighterState,
): { readonly ok: boolean; readonly burst: number; readonly allies: number } {
  const effHp = fighterRawEffHp(target);
  const oppProfile = getOpponentProfile(target.characterId, world.config.balance === 'v2' ? 'v2' : 'v1');
  const dodgeMult = oppProfile.hasDodge ? Math.max(0.6, 1 - oppProfile.dodgeChance * 0.5) : 1;
  const targetDmg = heroDpsPerSecNow(world, target) * TAM_LO_TEAM_DIVE_KILL_SEC;
  // a diver must survive the tower focusing it for the whole kill window (3 shots with heat) plus the target's damage
  const diverSafe = (f: FighterState): boolean =>
    fighterRawEffHp(f) > towerDamageOverSec(f.maxHp, f.level, TAM_LO_TEAM_DIVE_KILL_SEC) + targetDmg &&
    f.hp > f.maxHp * 0.3;
  let burst = 0;
  let allies = 0;
  let teamHp = 0;
  let towerDmg = 0;
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (f.teamId !== self.teamId || !isFighterActive(f)) continue;
    if (hypot2(f.x - target.x, f.z - target.z) > TAM_LO_TEAM_FOCUS_RADIUS_M || !diverSafe(f)) continue;
    allies += 1;
    teamHp += fighterRawEffHp(f);
    towerDmg = Math.max(towerDmg, towerDamageOverSec(f.maxHp, f.level, TAM_LO_TEAM_DIVE_KILL_SEC));
    burst += estimateAvailableBurstDamageInWindow(world, f, target, TAM_LO_TEAM_DIVE_KILL_SEC);
  }
  const adjBurst = Math.round(burst * dodgeMult);
  if (allies < 2 || !diverSafe(self)) return { ok: false, burst: adjBurst, allies };
  // already on it (targeting it within 6m): keep the dive while the burst covers 80% (no flapping per tick)
  const committed = self.targetId === target.id && hypot2(self.x - target.x, self.z - target.z) <= 6.0;
  const ok = adjBurst >= effHp * (committed ? 0.8 : 1.0) && teamHp >= 2 * towerDmg;
  return { ok, burst: adjBurst, allies };
}

function normalizedHeroCombatPower(world: World, f: FighterState): number {
  // Current effective HP relative to max HP: a shield is a bonus on top, never a penalty when it is down
  // (Cung thủ's Khiên Khí starts / regenerates separately; dividing by maxHp + maxShield made a full-HP archer
  // "lose" every duel before it started).
  const effHpFrac = fighterRawEffHp(f) / Math.max(1, f.maxHp);
  const buffMult =
    (isNinjaInRage(f) ? NINJA_RAGE_DPS_MULT : 1) *
    (isSpearInLongQuyen(f) ? LONG_QUYEN_DUEL_DPS_MULT : 1);
  if (world.config.mode !== 'tamLo') return effHpFrac * Math.sqrt(buffMult);
  const dmgFactor = tamLoLevelDamageMult(f.level) * tamLoItemDamageMult(f) * buffMult;
  const defFactor = Math.max(0.25, tamLoLevelDefenseMult(f.level) * tamLoItemDefenseMult(f));
  return effHpFrac * Math.sqrt(dmgFactor / defFactor);
}

/** 21d: one side's view of a local fight (see computeTamLoGroupStrength). */
export interface TamLoGroupStrength {
  readonly allyStr: number;
  readonly enemyStr: number;
  /** allyStr / enemyStr (9 when no enemy counts). */
  readonly ratio: number;
  /** ratio mapped to an advantage: ratio - 1 when >= 1, else 1 - 1/ratio; clamped to [-2, 2]. */
  readonly groupAdv: number;
  readonly allyN: number;
  readonly enemyN: number;
  /** Expected damage our own tower deals to the enemy it focuses during the fight (0 when no own tower is in play). */
  readonly ownTowerDmg: number;
  /** >= 2 healthy allies vs exactly 1 enemy hero, or ratio >= 1.6. */
  readonly outnumber: boolean;
}

function heroDpsPerSecNow(world: World, f: FighterState): number {
  const facts = sharedFighterFacts(world, f);
  return facts === null ? computeHeroDpsPerSec(world, f) : (facts.dpsPerSec ??= computeHeroDpsPerSec(world, f));
}

function computeHeroDpsPerSec(world: World, f: FighterState): number {
  let base = heroDpsPerTick(f.characterId) * TAM_LO_TICKS_PER_REAL_SEC;
  if (isNinjaInRage(f)) base *= NINJA_RAGE_DPS_MULT;
  if (isSpearInLongQuyen(f)) base *= LONG_QUYEN_DUEL_DPS_MULT;
  if (world.config.mode !== 'tamLo') return base;
  return base * tamLoLevelDamageMult(f.level) * tamLoItemDamageMult(f);
}

function heroEffHpNow(world: World, f: Pick<FighterState, 'hp' | 'shield' | 'level' | 'inv' | 'cuongKhiAmount' | 'subSkills'>): number {
  const facts = sharedFighterFacts(world, f);
  return facts === null ? computeHeroEffHp(world, f) : (facts.effHp ??= computeHeroEffHp(world, f));
}

function computeHeroEffHp(world: World, f: Pick<FighterState, 'hp' | 'shield' | 'level' | 'inv' | 'cuongKhiAmount' | 'subSkills'>): number {
  const raw = fighterRawEffHp(f);
  if (world.config.mode !== 'tamLo') return raw;
  const def = Math.max(0.25, tamLoLevelDefenseMult(f.level) * tamLoItemDefenseMult(f as FighterState));
  return raw / def;
}

/** Sum of consecutive tower shots (first shot + heat ramp) a hero takes in `sec` real seconds. */
function towerDamageOverSec(maxHp: number, level: number, sec: number, heatStacks = 0): number {
  const shot = tamLoTowerDamageVsFighter(maxHp, level);
  const shots = Math.floor(Math.max(0, sec)) + 1;
  let sum = 0;
  for (let k = 0; k < shots; k += 1) sum += shot * (1 + Math.min(TAM_LO_TOWER_HEAT_MAX_STACKS, heatStacks + k) * TAM_LO_TOWER_HEAT_STEP);
  return sum;
}

/**
 * 21d: group strength of both sides around a fight point (fx, fz).
 * - Heroes: Σ effHp × DPS (effHp = (hp + shield) / defence mult, DPS = base rotation DPS × level / item damage mult) of
 *   living heroes within `TAM_LO_GROUP_FIGHT_RADIUS_M` of the fight point, plus allies (and enemies) that can walk in
 *   within `TAM_LO_GROUP_ARRIVE_SEC` (hp >= 30%, not recalling).
 * - Minions: only real damage on heroes - an enemy minion counts (hp × dps) only when it targets one of our counted
 *   heroes and no own tower is shooting it; same for our minions on enemy heroes.
 * - Own tower: when the fight point (or `self`) is inside an own tower's ring, the tower shoots the enemy hero
 *   closest to it for the expected fight time T = clamp(enemy effHp / ally DPS, 2, 4) s (first shot at once, +25% heat
 *   per shot); that damage is taken off that enemy's effHp before multiplying.
 */
export function computeTamLoGroupStrength(
  world: World,
  self: FighterState,
  enemies: readonly FighterState[],
  fx: number,
  fz: number,
): TamLoGroupStrength {
  const R = TAM_LO_GROUP_FIGHT_RADIUS_M;
  const allyIds: number[] = [];
  let allyStr = 0;
  let allyDps = 0;
  let allyN = 0;
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (f.teamId !== self.teamId || !isFighterActive(f)) continue;
    const d = hypot2(f.x - fx, f.z - fz);
    if (f.id !== self.id && d > R) {
      if (f.recallTicks > 0 || f.hp < 0.3 * f.maxHp) continue;
      if (d > R + estimateBotTravelSpeedPerRealSec(world, f) * TAM_LO_GROUP_ARRIVE_SEC) continue;
    }
    const dps = heroDpsPerSecNow(world, f);
    allyIds.push(f.id);
    allyStr += heroEffHpNow(world, f) * dps;
    allyDps += dps;
    if (f.hp >= 0.2 * f.maxHp) allyN += 1;
  }
  const enemyList: FighterState[] = [];
  for (let i = 0; i < enemies.length; i += 1) {
    const e = enemies[i]!;
    if (!isFighterActive(e)) continue;
    const d = hypot2(e.x - fx, e.z - fz);
    if (d > R + estimateBotTravelSpeedPerRealSec(world, e) * TAM_LO_GROUP_ARRIVE_SEC) continue;
    if (d > R && e.hp < 0.3 * e.maxHp) continue;
    enemyList.push(e);
  }
  const enemyIds = enemyList.map((e) => e.id);
  // own tower in play
  let ownTowerDmg = 0;
  let towerTargetId = -1;
  let enemyEffTotal = 0;
  for (let i = 0; i < enemyList.length; i += 1) enemyEffTotal += heroEffHpNow(world, enemyList[i]!);
  for (let i = 0; i < world.structures.length; i += 1) {
    const s = world.structures[i]!;
    if (s.teamId !== self.teamId || s.structureKind !== 'tower' || !isStructureActive(s) || s.attackRange <= 0) continue;
    const ring = effectiveStructureAttackRadius(s);
    const fightInRing = hypot2(fx - s.x, fz - s.z) <= ring + 0.5;
    const holdingRing =
      hypot2(self.x - s.x, self.z - s.z) <= ring + TAM_LO_HOME_TOWER_HOLD_MARGIN_M &&
      hypot2(fx - s.x, fz - s.z) <= ring + TAM_LO_HOME_TOWER_THREAT_M;
    if (!fightInRing && !holdingRing) continue;
    let best: FighterState | null = null;
    let bestD = Infinity;
    for (let j = 0; j < enemyList.length; j += 1) {
      const e = enemyList[j]!;
      const eIn = hypot2(e.x - s.x, e.z - s.z) <= ring;
      // an enemy hidden outside the ring (bush / fog shooter) never walks into the tower for us
      if (!eIn && !isActorVisibleToTeam(world, e, self.teamId)) continue;
      const d = s.targetId === e.id ? -1 : hypot2(e.x - s.x, e.z - s.z);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    if (best === null) continue;
    const T = Math.max(2, Math.min(4, enemyEffTotal / Math.max(1, allyDps)));
    ownTowerDmg = towerDamageOverSec(best.maxHp, best.level, T, s.targetId === best.id ? s.heatStacks : 0);
    towerTargetId = best.id;
    break;
  }
  let enemyStr = 0;
  let enemyN = 0;
  for (let i = 0; i < enemyList.length; i += 1) {
    const e = enemyList[i]!;
    let eff = heroEffHpNow(world, e);
    if (e.id === towerTargetId) eff = Math.max(0, eff - ownTowerDmg);
    enemyStr += eff * heroDpsPerSecNow(world, e);
    enemyN += 1;
  }
  for (let i = 0; i < world.minions.length; i += 1) {
    const m = world.minions[i]!;
    if (m.targetId === null || !isMinionActive(m)) continue;
    const mx = m.x - fx;
    const mz = m.z - fz;
    if (mx > R || mx < -R || mz > R || mz < -R || hypot2(mx, mz) > R) continue;
    const mdps = m.minionKind === 'ranged' ? TAM_LO_RANGED_DMG : TAM_LO_MELEE_DMG;
    if (m.teamId === self.teamId) {
      if (enemyIds.includes(m.targetId)) allyStr += m.hp * mdps;
    } else if (allyIds.includes(m.targetId)) {
      let shotByOwnTower = false;
      for (let j = 0; j < world.structures.length; j += 1) {
        const st = world.structures[j]!;
        if (st.teamId === self.teamId && st.targetId === m.id && isStructureActive(st)) {
          shotByOwnTower = true;
          break;
        }
      }
      if (!shotByOwnTower) enemyStr += m.hp * mdps;
    }
  }
  const ratio = enemyStr > 1e-6 ? allyStr / enemyStr : 9;
  const groupAdv = Math.max(-2, Math.min(2, ratio >= 1 ? ratio - 1 : 1 - 1 / Math.max(1e-3, ratio)));
  const outnumber = enemyN >= 1 && ((allyN >= 2 && enemyN === 1) || ratio >= TAM_LO_OUTNUMBER_RATIO);
  return { allyStr, enemyStr, ratio, groupAdv, allyN, enemyN, ownTowerDmg, outnumber };
}

/**
 * Hard Tam Lộ advantage score using normalized hero combat power (accounts for level, items & maxHP
 * scaling cleanly), local minion wave balance, tower safety, and healthy 1v1 duel initiative bonus.
 */
export function computeTamLoHardAdvantage(params: {
  readonly self: FighterState;
  readonly world: World;
  readonly visibleEnemies: readonly FighterState[];
  readonly target: FighterState | null;
  readonly allowDiveStructureId?: number | null;
}): {
  readonly advantage: number;
  readonly allyCount: number;
  readonly enemyCount: number;
  readonly nearAllyTower: boolean;
  readonly nearUnsafeEnemyTower: boolean;
  readonly group: TamLoGroupStrength;
} {
  const { self, world, visibleEnemies, target, allowDiveStructureId } = params;
  const rSq = TAM_LO_ADVANTAGE_SCAN_RADIUS * TAM_LO_ADVANTAGE_SCAN_RADIUS;

  let allyCount = 0;
  let allyPower = 0;
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (f.teamId !== self.teamId || !isFighterActive(f)) continue;
    const dx = f.x - self.x;
    const dz = f.z - self.z;
    if (dx * dx + dz * dz <= rSq) {
      allyCount += 1;
      allyPower += normalizedHeroCombatPower(world, f);
    }
  }

  let enemyCount = 0;
  let enemyPower = 0;
  for (let i = 0; i < visibleEnemies.length; i += 1) {
    const e = visibleEnemies[i]!;
    const dx = e.x - self.x;
    const dz = e.z - self.z;
    if (dx * dx + dz * dz <= rSq) {
      enemyCount += 1;
      enemyPower += normalizedHeroCombatPower(world, e);
    }
  }

  let allyMinions = 0;
  let enemyMinions = 0;
  const minionSq = 10.0 * 10.0;
  for (let i = 0; i < world.minions.length; i += 1) {
    const m = world.minions[i]!;
    if (!isMinionActive(m)) continue;
    const dx = m.x - self.x;
    const dz = m.z - self.z;
    if (dx * dx + dz * dz > minionSq) continue;
    if (m.teamId === self.teamId) allyMinions += 1;
    else if (isEnemyMinionThreatToTeam(world, m, self.teamId)) enemyMinions += 1; // 21d: only real threats
  }
  const minionBias = Math.max(-0.12, Math.min(0.12, (allyMinions - enemyMinions) * 0.04));

  let nearAllyTower = false;
  let nearUnsafeEnemyTower = false;
  for (let i = 0; i < world.structures.length; i += 1) {
    const s = world.structures[i]!;
    if (!isStructureActive(s)) continue;
    if (s.teamId === self.teamId) {
      // Only counts when the own tower would actually shoot the opponent (it stands inside the tower ring).
      if (s.attackRange <= 0) continue;
      const dEnemy = target ? hypot2(s.x - target.x, s.z - target.z) : Infinity;
      if (dEnemy <= effectiveStructureAttackRadius(s) + 0.5) {
        nearAllyTower = true;
      }
    } else if (s.structureKind === 'tower') {
      const dSelf = hypot2(s.x - self.x, s.z - self.z);
      const dTarget = target ? hypot2(s.x - target.x, s.z - target.z) : Infinity;
      const diveSafe =
        allowDiveStructureId === s.id || isEnemyTowerSafeToEnter(world, s, self.teamId);
      if (!diveSafe && (dSelf <= towerDangerRadius(s) + 0.5 || dTarget <= towerDangerRadius(s))) {
        nearUnsafeEnemyTower = true;
      }
    }
  }

  const powerRatio = enemyCount > 0 ? allyPower / Math.max(0.08, enemyPower) : 2.0;
  const countDiff = allyCount - enemyCount;
  const selfHpFrac = self.hp / Math.max(1, self.maxHp);
  const targetDist = target ? hypot2(target.x - self.x, target.z - self.z) : Infinity;
  const duelBonus =
    target !== null &&
    targetDist <= 14.5 &&
    selfHpFrac >= 0.65 &&
    allyCount >= enemyCount &&
    !nearUnsafeEnemyTower &&
    powerRatio >= 0.88
      ? TAM_LO_DUEL_INITIATIVE_BONUS
      : 0;

  const legacyAdvantage =
    powerRatio -
    1.0 +
    countDiff * 0.45 +
    minionBias +
    (nearAllyTower ? 0.5 : 0) -
    (nearUnsafeEnemyTower ? 0.6 : 0) +
    duelBonus;

  // 21d: the group strength (heroes + arriving allies + own tower + real minion damage) is a floor under the legacy
  // score: it can only make the bot braver, never more cautious. The enemy-tower penalty still applies on top.
  const fightAtTarget = target !== null && hypot2(target.x - self.x, target.z - self.z) <= TAM_LO_GROUP_FIGHT_RADIUS_M;
  const group = computeTamLoGroupStrength(world, self, visibleEnemies, fightAtTarget ? target!.x : self.x, fightAtTarget ? target!.z : self.z);
  // (only where the group matters: >= 2 of us in the fight or our tower in play; a plain 1v1 keeps the legacy score)
  const groupFloor =
    group.enemyN > 0 && (group.allyN >= 2 || group.ownTowerDmg > 0)
      ? group.groupAdv - (nearUnsafeEnemyTower ? 0.6 : 0)
      : -Infinity;
  const advantage = Math.max(legacyAdvantage, groupFloor);

  return {
    advantage,
    allyCount,
    enemyCount,
    nearAllyTower,
    nearUnsafeEnemyTower,
    group,
  };
}

/** 93b: Deterministic shared group decision around an enemy tower defended by a visible enemy hero. */
export interface TamLoTowerGroupDecision {
  readonly towerId: number;
  readonly targetId: number;
  readonly decision: 'dive' | 'hold';
  readonly participantIds: readonly number[];
  readonly tankIds: readonly number[];
  readonly holdSafeRadius: number;
  readonly groupBurst: number;
  readonly targetEffHp: number;
  readonly enemyCountNearTower: number;
}

const TANK_ROLE_PRIORITY: Readonly<Record<string, number>> = {
  quyenSu: 1000,
  daoKhach: 900,
  thietThuong: 600,
  kiemKhach: 300,
  ninja: 100,
  bachPhong: 50,
  daiPhu: 0,
  cungThu: 0,
};

const towerGroupMemo = new Map<string, { batch: number; out: TamLoTowerGroupDecision | null }>();

/**
 * 93b: Pure deterministic group decision for `teamId` against `target` under unsafe enemy `tower`.
 * Every bot on the team calls this on the same unchanged world state and derives the exact same result
 * ('dive' vs 'hold', participantIds, tankIds, and holdSafeRadius). Only reads team-visible info.
 */
export function evaluateTamLoTowerGroupDecision(
  world: World,
  teamId: TeamId,
  tower: StructureState,
  target: FighterState,
): TamLoTowerGroupDecision | null {
  if (tower.teamId === teamId || !isStructureActive(tower) || tower.structureKind !== 'tower') return null;
  if (isEnemyTowerSafeToEnter(world, tower, teamId)) return null;
  if (!isFighterActive(target) || target.teamId === teamId || !isActorVisibleToTeam(world, target, teamId)) return null;

  const batch = aiBatchId(world);
  const key = `${teamId}:${tower.id}:${target.id}`;
  if (batch !== 0) {
    const cached = towerGroupMemo.get(key);
    if (cached !== undefined && cached.batch === batch) return cached.out;
  }

  const effR = effectiveStructureAttackRadius(tower);
  const dangerR = towerDangerRadius(tower);
  let holdSafeRadius = dangerR + 1.2;
  let enemyCountNearTower = 0;
  let otherEnemyDps = 0;

  for (let i = 0; i < world.fighters.length; i += 1) {
    const e = world.fighters[i]!;
    if (e.teamId === teamId || !isFighterActive(e) || !isActorVisibleToTeam(world, e, teamId)) continue;
    const dE = hypot2(e.x - tower.x, e.z - tower.z);
    if (dE <= effR + 6.0) {
      enemyCountNearTower += 1;
      const eRange = enemyNavThreatRange(world, e);
      if (eRange >= 5.0) {
        holdSafeRadius = Math.max(holdSafeRadius, dE + eRange + 1.1);
      }
      if (e.id !== target.id) {
        otherEnemyDps += heroDpsPerSecNow(world, e) * 0.65;
      }
    }
  }

  const windowSec = TAM_LO_TOWER_DIVE_KILL_SEC;
  const targetDmg = heroDpsPerSecNow(world, target) * windowSec + otherEnemyDps * windowSec;
  const maxTowerScan = dangerR + 7.5;
  const candidates: FighterState[] = [];
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (f.teamId !== teamId || !isFighterActive(f) || f.recallTicks > 0) continue;
    if (f.hp < f.maxHp * 0.35) continue;
    const dTarget = hypot2(f.x - target.x, f.z - target.z);
    const dTower = hypot2(f.x - tower.x, f.z - tower.z);
    if (dTarget > TAM_LO_DIVE_GROUP_RADIUS_M || dTower > maxTowerScan) continue;
    candidates.push(f);
  }

  // 96: bots pop Cuồng Khí on a dive only with 3+ allies, so smaller dives must not count on its virtual HP.
  const ckUsable = candidates.length >= 3;
  // Deterministic tankiness ordering: frontline tanks enter first to soak tower aggro.
  const tankScore = (f: FighterState): number => {
    const defM = Math.max(0.3, tamLoLevelDefenseMult(f.level) * tamLoItemDefenseMult(f));
    const ckPot =
      ckUsable && f.characterId === 'quyenSu' && f.level >= CUONG_KHI_MIN_LEVEL && f.cuongKhiTicks <= 0 && (f.cooldowns.cuongKhi ?? 0) <= 0 && f.hp >= f.maxHp * 0.35
        ? f.hp * 0.4
        : 0;
    return (TANK_ROLE_PRIORITY[f.characterId] ?? 0) + ((fighterRawEffHp(f) + ckPot) / (Math.max(1, f.maxHp) * defM)) * 100;
  };
  candidates.sort((a, b) => {
    const diff = tankScore(b) - tankScore(a);
    return Math.abs(diff) > 1e-6 ? diff : a.id - b.id;
  });

  const targetEffHp = fighterRawEffHp(target);
  const oppProfile = getOpponentProfile(target.characterId, world.config.balance === 'v2' ? 'v2' : 'v1');
  const dodgeMult = oppProfile.hasDodge ? Math.max(0.6, 1 - oppProfile.dodgeChance * 0.5) : 1;

  let rawBurst = 0;
  let teamEffHp = 0;
  let maxTowerDmg = 0;
  const participants: FighterState[] = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const f = candidates[i]!;
    const fTowerDmg = towerDamageOverSec(f.maxHp, f.level, 1.5);
    const fCkPot =
      ckUsable && f.characterId === 'quyenSu' && f.level >= CUONG_KHI_MIN_LEVEL && f.cuongKhiTicks <= 0 && (f.cooldowns.cuongKhi ?? 0) <= 0 && f.hp >= f.maxHp * 0.35
        ? f.hp * 0.4
        : 0;
    if (fighterRawEffHp(f) + fCkPot <= fTowerDmg * 0.95) continue;
    participants.push(f);
    teamEffHp += fighterRawEffHp(f) + fCkPot;
    rawBurst += estimateAvailableBurstDamageInWindow(world, f, target, windowSec);
  }
  const groupBurst = Math.round(rawBurst * dodgeMult);
  const estKillSec = Math.max(1.0, Math.min(windowSec, (targetEffHp / Math.max(1, groupBurst)) * windowSec));
  for (let i = 0; i < participants.length; i += 1) {
    maxTowerDmg = Math.max(maxTowerDmg, towerDamageOverSec(participants[i]!.maxHp, participants[i]!.level, estKillSec));
  }

  let primaryTankSurvives = false;
  if (participants.length > 0) {
    const tank = participants[0]!;
    const tankTowerDmg = towerDamageOverSec(tank.maxHp, tank.level, estKillSec);
    const tankCkPot =
      ckUsable && tank.characterId === 'quyenSu' && tank.level >= CUONG_KHI_MIN_LEVEL && tank.cuongKhiTicks <= 0 && (tank.cooldowns.cuongKhi ?? 0) <= 0 && tank.hp >= tank.maxHp * 0.35
        ? tank.hp * 0.4
        : 0;
    const estTargetDmg = heroDpsPerSecNow(world, target) * estKillSec + otherEnemyDps * estKillSec;
    primaryTankSurvives = fighterRawEffHp(tank) + tankCkPot > tankTowerDmg + estTargetDmg * 0.85;
  }
  void targetDmg;

  const tankIds: number[] = [];
  if (participants.length > 0) tankIds.push(participants[0]!.id);
  if (participants.length >= 3 && (TANK_ROLE_PRIORITY[participants[1]!.characterId] ?? 0) >= 600) {
    tankIds.push(participants[1]!.id);
  }

  const canGroupDive =
    participants.length >= 2 &&
    primaryTankSurvives &&
    groupBurst >= targetEffHp * 1.15 &&
    teamEffHp >= maxTowerDmg * 2.0;

  const out: TamLoTowerGroupDecision = {
    towerId: tower.id,
    targetId: target.id,
    decision: canGroupDive ? 'dive' : 'hold',
    participantIds: participants.map((f) => f.id),
    tankIds,
    holdSafeRadius,
    groupBurst,
    targetEffHp,
    enemyCountNearTower,
  };
  if (batch !== 0) towerGroupMemo.set(key, { batch, out });
  return out;
}

/** 96: a team fight worth a long-cooldown skill: this many heroes on BOTH sides around the fight point. */
export const TAM_LO_ULT_BIG_FIGHT = 3;
const TAM_LO_LONG_ULT_BY_CHAR: Readonly<Record<string, string>> = {
  cungThu: XUYEN_VAN_TIEN_SKILL.id,
  kiemKhach: THIEN_KIEM_SKILL.id,
  thietThuong: LONG_QUYEN_SKILL.id,
  quyenSu: CUONG_KHI_SKILL.id,
  daiPhu: THIEN_LOI_SKILL.id,
};
/** 96: after holding a ready long-cooldown skill this long, a 2v2 is good enough (an unused skill is wasted too). */
export const TAM_LO_ULT_HOLD_MAX_TICKS = 90 * TAM_LO_TICKS_PER_REAL_SEC;
/** 96: a lone kill is worth a strike skill only when the target still has this share of the strike's damage left as HP. */
const TAM_LO_ULT_MIN_OVERKILL_SHARE = 0.45;

/** 96: living heroes of both sides within the group-fight radius of (x, z); `me` always counts, only visible enemies do. */
export function countTamLoFightHeroes(world: World, me: FighterState, x: number, z: number): { allies: number; enemies: number } {
  let allies = 1;
  let enemies = 0;
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (f.id === me.id || !isFighterActive(f) || hypot2(f.x - x, f.z - z) > TAM_LO_GROUP_FIGHT_RADIUS_M) continue;
    if (f.teamId === me.teamId) {
      if (f.recallTicks <= 0) allies += 1;
    } else if (isActorVisibleToTeam(world, f, me.teamId)) {
      enemies += 1;
    }
  }
  return { allies, enemies };
}

/** 94: fight-or-avoid thresholds (group strength ratio with the zone counted in) and how long a choice is kept. */
const COT_TRAN_FIGHT_ENTER_RATIO = 0.9;
const COT_TRAN_FIGHT_EXIT_RATIO = 0.55;
/** 102: allies this close to him join the fight within about two seconds. */
const COT_TRAN_ALLY_SCAN_M = 17;
const COT_TRAN_DECISION_HOLD_TICKS = 2 * TAM_LO_TICKS_PER_REAL_SEC;
const COT_TRAN_PASSIVE_TICKS = Math.round(1.5 * TAM_LO_TICKS_PER_REAL_SEC);
/** Inside this distance a bot that avoids the zone walks out... */
const COT_TRAN_AVOID_INNER = COT_TRAN_RADIUS + 0.5;
/** ...and it never walks back closer than this, so it cannot bounce on the rim. */
const COT_TRAN_AVOID_OUTER = COT_TRAN_RADIUS + 1.8;

/**
 * 94: Local group strength (ours / theirs) around an enemy Bách Phong whose U Minh Cốt Trận is on. His zone adds its
 * damage for every one of us who has to stand in it; the HP it costs him over the fight is taken off his side.
 */
export function cotTranFightRatio(world: World, me: FighterState, owner: FighterState): number {
  let allyEff = 0;
  let allyDps = 0;
  let inZone = 0;
  let enemyEff = 0;
  let enemyDps = 0;
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (!isFighterActive(f)) continue;
    // 102: our side is counted from further out. Each hero waiting around the zone used to see only itself against him.
    const scan = f.teamId === me.teamId ? COT_TRAN_ALLY_SCAN_M : 11;
    if (f.id !== me.id && f.id !== owner.id && hypot2(f.x - owner.x, f.z - owner.z) > scan) continue;
    if (f.teamId === me.teamId) {
      if (f.id !== me.id && (f.recallTicks > 0 || f.hp < 0.2 * f.maxHp)) continue;
      allyEff += heroEffHpNow(world, f);
      allyDps += heroDpsPerSecNow(world, f);
      if (effectiveRange(f, NORMAL_SKILL, world.config.balance, world.config.mode) < COT_TRAN_AVOID_OUTER) inZone += 1;
    } else if (f.id === owner.id || isActorVisibleToTeam(world, f, me.teamId)) {
      enemyEff += heroEffHpNow(world, f);
      enemyDps += heroDpsPerSecNow(world, f);
    }
  }
  const zoneDps = !owner.cotTranOn ? 0 : cotTranDamageAtLevel(owner.level) * (TAM_LO_TICKS_PER_REAL_SEC / COT_TRAN_PULSE_INTERVAL_TICKS);
  enemyDps += zoneDps * inZone;
  const fightSec = Math.max(1, Math.min(8, enemyEff / Math.max(1, allyDps)));
  if (owner.cotTranOn) enemyEff = Math.max(1, enemyEff - COT_TRAN_DRAIN_PER_SEC * fightSec);
  return (allyEff * allyDps) / Math.max(1, enemyEff * enemyDps);
}

/** 111: two or more enemies this close = no walking away from them. */
const CORNERED_NEAR_M = 6;
/** Running keeps a hero alive about this many times longer than standing (melee chasers keep missing swings). */
const CORNERED_RUN_FACTOR = 2.5;
const CORNERED_KEEP_TICKS = Math.round(1.5 * TAM_LO_TICKS_PER_REAL_SEC);

/**
 * 111: a hero that cannot get away hits back. Rooted: walking orders do nothing (and break the own windup), so strike whoever
 * is in reach. Chased by two or more with no ally, no Tốc Biến and every shelter farther than it can live: same.
 * Returns the commands that replace the plan, or `null` to keep it.
 */
export function createCorneredFight(): { plan(world: World, me: FighterState, core: readonly Command[], fleeing: boolean): Command[] | null } {
  let keepUntil = -1;

  const noShelterInTime = (world: World, me: FighterState): boolean => {
    let near = 0;
    let dps = 0;
    for (let i = 0; i < world.fighters.length; i += 1) {
      const f = world.fighters[i]!;
      if (f.id === me.id || !isFighterActive(f)) continue;
      const d = hypot2(f.x - me.x, f.z - me.z);
      if (f.teamId === me.teamId) {
        if (d <= 14) return false;
      } else if (d <= CORNERED_NEAR_M && isActorVisibleToTeam(world, f, me.teamId)) {
        near += 1;
        dps += heroDpsPerSecNow(world, f);
      }
    }
    if (near < 2) return false;
    for (const slot of [0, 1] as const) {
      if (me.subSkills?.slots[slot] === 'flash' && me.subSkills.cooldowns[slot] <= 0) return false;
    }
    const home = TAM_LO_FOUNTAINS[me.teamId]!;
    let shelter = hypot2(home.x - me.x, home.z - me.z) - 8;
    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (s.teamId !== me.teamId || s.structureKind !== 'tower' || !isStructureActive(s)) continue;
      shelter = Math.min(shelter, hypot2(s.x - me.x, s.z - me.z) - s.attackRange * 0.6);
    }
    const liveSec = heroEffHpNow(world, me) / Math.max(1, dps);
    return shelter > liveSec * CORNERED_RUN_FACTOR * estimateFighterMoveSpeed(world, me, false);
  };

  return {
    plan(world, me, core, fleeing) {
      if (!isFighterActive(me) || me.inv.invulnTicks > 0 || me.recallTicks > 0 || (me.subSkills?.tpChannelTicks ?? 0) > 0) return null;
      const rooted = me.rootTicks > 0;
      if (!rooted) {
        if (fleeing && me.hp < me.maxHp * 0.6 && noShelterInTime(world, me)) keepUntil = world.tick + CORNERED_KEEP_TICKS;
        if (world.tick >= keepUntil || keepUntil - world.tick > CORNERED_KEEP_TICKS) return null;
      }
      const keep = core.filter((c) => c.type !== 'move' && c.type !== 'target' && c.type !== 'skill' && c.type !== 'recall');
      if (me.cast !== null) return rooted ? core.filter((c) => c.type !== 'move') : keep;
      if (rooted && core.some((c) => c.type === 'skill' || c.type === 'aimSkill')) return core.filter((c) => c.type !== 'move');
      let best: FighterState | null = null;
      let bestSkill = '';
      let bestHp = Infinity;
      for (let i = 0; i < world.fighters.length; i += 1) {
        const e = world.fighters[i]!;
        if (e.teamId === me.teamId || !isFighterActive(e) || e.inv.invulnTicks > 0 || !isActorVisibleToTeam(world, e, me.teamId)) continue;
        const d = hypot2(e.x - me.x, e.z - me.z);
        const pick = pickTamLoDamageSkill(me, world, d, {});
        if (pick.skillId === null || d > pick.range + (rooted ? 0 : 1.5)) continue;
        const hp = heroEffHpNow(world, e);
        if (hp < bestHp) {
          best = e;
          bestSkill = pick.skillId;
          bestHp = hp;
        }
      }
      if (best === null) return null;
      if (me.state === 'chase' && me.targetId === best.id && !rooted) return keep;
      return [
        ...keep,
        { actor: me.id, type: 'target', targetId: best.id, autoAttack: false },
        { actor: me.id, type: 'skill', skillId: bestSkill },
      ];
    },
  };
}

/** 104: what decides the match: stand at our falling nexus, or finish theirs / a nearly dead barracks. */
export interface FinalStand {
  /** Commands that replace the plan, or `null` to keep it. */
  plan(world: World, me: FighterState, core: readonly Command[]): Command[] | null;
  readonly reason: string | null;
}

const FINAL_STAND_NEXUS_HP = 0.6;
/** Below this share of nexus HP nobody saves itself any more. */
const FINAL_STAND_DESPERATE_HP = 0.3;
const FINAL_STAND_RAIDER_M = 13;
const FINAL_STAND_JOIN_M = 32;
const FINISH_JOIN_M = 20;
const FINISH_NEXUS_SEC = 12;
const FINISH_BARRACKS_SEC = 7;

/**
 * 104: Losing the nexus loses the match, so while it is at 60% HP or less with an enemy hero at it, everybody in the base
 * goes for that hero (retreat, distance keeping and fear of numbers are off). The other way round, heroes at an enemy nexus
 * (or a barracks) that falls within seconds keep hitting it instead of leaving for a wave, a chase or a retreat.
 */
export function createFinalStand(): FinalStand {
  let reason: string | null = null;
  let raiderId = -1;
  let finishId = -1;

  const strike = (world: World, me: FighterState, core: readonly Command[], target: FighterState | StructureState): Command[] => {
    const keep = core.filter((k) => k.type === 'potion' || k.type === 'useItem' || k.type === 'buy' || k.type === 'sell');
    if (me.cast !== null) return keep;
    let skillId: string | null;
    if ('structureKind' in target) {
      skillId = pickTamLoNonHeroAttackSkill(me, world, target, { lastStand: true, heroNear: false, aoeMin: 2 });
    } else {
      skillId = pickTamLoDamageSkill(me, world, hypot2(target.x - me.x, target.z - me.z), {}).skillId;
    }
    // still out of reach: run up with a skill ready, else the basic attack is what keeps swinging once we arrive
    if (skillId === null && !getCharacter(me.characterId, world.config.balance, world.config.mode).normalIsF1) {
      skillId = pickTamLoDamageSkill(me, world, 0, {}).skillId;
    }
    const chasing = me.state === 'chase' && me.targetId === target.id;
    if (chasing) return keep;
    const aim: Command = { actor: me.id, type: 'target', targetId: target.id, autoAttack: skillId === null };
    return skillId === null ? [...keep, aim] : [...keep, aim, { actor: me.id, type: 'skill', skillId }];
  };

  const pickRaider = (world: World, me: FighterState): FighterState | null => {
    const nexus = world.structures.find((s) => s.teamId === me.teamId && s.structureKind === 'nexus');
    if (!nexus || !isStructureActive(nexus) || isStructureInvulnerable(world, nexus)) return null;
    const share = nexus.hp / Math.max(1, nexus.maxHp);
    if (share > FINAL_STAND_NEXUS_HP || hypot2(me.x - nexus.x, me.z - nexus.z) > FINAL_STAND_JOIN_M) return null;
    if (share > FINAL_STAND_DESPERATE_HP && me.hp < me.maxHp * 0.3) return null;
    let best: FighterState | null = null;
    let bestScore = Infinity;
    for (let i = 0; i < world.fighters.length; i += 1) {
      const e = world.fighters[i]!;
      if (e.teamId === me.teamId || !isFighterActive(e) || !isActorVisibleToTeam(world, e, me.teamId)) continue;
      if (hypot2(e.x - nexus.x, e.z - nexus.z) > FINAL_STAND_RAIDER_M) continue;
      const score =
        heroEffHpNow(world, e) +
        hypot2(e.x - me.x, e.z - me.z) * 80 -
        (e.targetId === nexus.id ? 900 : 0) -
        (e.id === raiderId ? 500 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }
    return best;
  };

  const pickFinish = (world: World, me: FighterState): StructureState | null => {
    let best: StructureState | null = null;
    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (s.teamId === me.teamId || s.structureKind === 'tower' || !isStructureActive(s) || isStructureInvulnerable(world, s)) continue;
      const nexus = s.structureKind === 'nexus';
      if (hypot2(s.x - me.x, s.z - me.z) > (nexus ? FINISH_JOIN_M : 10)) continue;
      let dps = 0;
      let allies = 0;
      let enemies = 0;
      for (let k = 0; k < world.fighters.length; k += 1) {
        const f = world.fighters[k]!;
        if (!isFighterActive(f) || hypot2(f.x - s.x, f.z - s.z) > 14) continue;
        if (f.teamId === me.teamId) {
          if (f.id !== me.id && (f.recallTicks > 0 || f.hp < f.maxHp * 0.2)) continue;
          allies += 1;
          dps += heroDpsPerSecNow(world, f) * 0.7;
        } else if (isActorVisibleToTeam(world, f, me.teamId)) {
          enemies += 1;
        }
      }
      if (allies === 0) dps = heroDpsPerSecNow(world, me) * 0.7;
      const secs = s.hp / Math.max(1, dps);
      const slack = s.id === finishId ? 1.5 : 1;
      if (nexus) {
        if (secs <= FINISH_NEXUS_SEC * slack) return s;
      } else if (secs <= FINISH_BARRACKS_SEC * slack && enemies <= allies && me.hp >= me.maxHp * 0.4) {
        best = s;
      }
    }
    return best;
  };

  return {
    get reason() {
      return reason;
    },
    plan(world, me, core): Command[] | null {
      reason = null;
      if (world.config.mode !== 'tamLo' || world.phase !== 'fighting' || !isFighterActive(me)) return null;
      const finish = pickFinish(world, me);
      finishId = finish?.id ?? -1;
      // winning now beats saving our own nexus; a barracks does not
      const raider = finish?.structureKind === 'nexus' ? null : pickRaider(world, me);
      raiderId = raider?.id ?? -1;
      if (raider !== null) {
        reason = 'nexus_last_stand';
        return strike(world, me, core, raider);
      }
      if (finish === null) return null;
      reason = finish.structureKind === 'nexus' ? 'finish_nexus' : 'finish_barracks';
      return strike(world, me, core, finish);
    },
  };
}

/** 102: nearest visible enemy hero within 16m that is hitting one of our barracks or the nexus. */
function findBaseRaider(world: World, me: FighterState, visible: readonly FighterState[]): FighterState | null {
  let best: FighterState | null = null;
  let bestD = 16;
  for (let i = 0; i < visible.length; i += 1) {
    const e = visible[i]!;
    if (e.targetId === null || !isFighterActive(e)) continue;
    const d = hypot2(e.x - me.x, e.z - me.z);
    if (d >= bestD) continue;
    const s = world.structures.find((o) => o.id === e.targetId);
    if (!s || s.teamId !== me.teamId || s.structureKind === 'tower' || !isStructureActive(s)) continue;
    if (hypot2(e.x - s.x, e.z - s.z) > 10) continue;
    best = e;
    bestD = d;
  }
  return best;
}

export interface CotTranReaction {
  /** Commands that replace the plan, or `null` to keep the plan as it is. */
  plan(world: World, me: FighterState, core: readonly Command[]): Command[] | null;
}

/** 101: wait at the rim under fire, then fight inside / back off for this long. */
const COT_TRAN_RIM_WAIT_TICKS = Math.round(1.2 * TAM_LO_TICKS_PER_REAL_SEC);
const COT_TRAN_RIM_BRAVE_TICKS = 4 * TAM_LO_TICKS_PER_REAL_SEC;
const COT_TRAN_RIM_BACK_TICKS = 3 * TAM_LO_TICKS_PER_REAL_SEC;

/**
 * 94: How a hard bot treats an enemy U Minh Cốt Trận (one instance per bot; deterministic).
 * - Zone on a living Bách Phong: compare both groups, then either fight him normally (standing in the zone is fine) or
 *   keep clear. The choice is held for 2s with a wide gap between the two thresholds, so it does not flip every tick.
 * - Keeping clear: walk out once, then stay beyond the rim. Attacks that reach from outside still go through; orders that
 *   would walk back in are replaced by waiting or by a way around.
 * - A zone left by a dead Bách Phong is always kept clear of (it disappears after 5s).
 */
export function createCotTranReaction(): CotTranReaction {
  let ownerId = -1;
  let fighting = false;
  let holdUntil = -1;
  let lastHeroTick = -1;
  let lastTick = -1;
  let leaving = false;
  // 101: waiting at the rim is only for when nothing happens to us there. A hero losing HP while it waits either walks in
  // and fights (half HP or more) or backs right off; it used to stand on the line for 5s and take every hit.
  let rimSince = -1;
  let rimTick = -1;
  let rimHp = 0;
  let braveUntil = -1;
  let backUntil = -1;

  const shouldFight = (world: World, me: FighterState, owner: FighterState, core: readonly Command[]): boolean => {
    const now = world.tick;
    const isNew = ownerId !== owner.id || now < lastTick || now - lastTick > 3 * TAM_LO_TICKS_PER_REAL_SEC;
    lastTick = now;
    let onHero = false;
    const heroTarget = (id: number | null): boolean => {
      const t = id === null ? undefined : findFighterFast(world.fighters, id);
      return t !== undefined && t.teamId !== me.teamId && isFighterActive(t);
    };
    if (me.cast !== null || me.state === 'chase' || me.autoAttack) onHero = heroTarget(me.targetId);
    for (let i = 0; i < core.length; i += 1) {
      const k = core[i]!;
      if (k.type === 'target' && heroTarget(k.targetId)) onHero = true;
      // 102: walking up to the hero we target is part of the fight. It counted as idling, so a bot that had decided to
      // fight was stopped at the rim after 1.5s and stood there.
      if (k.type === 'move' && heroTarget(me.targetId)) {
        const t = findFighterFast(world.fighters, me.targetId!)!;
        if (hypot2(k.x - t.x, k.z - t.z) < hypot2(me.x - t.x, me.z - t.z) - 0.3) onHero = true;
      }
    }
    if (onHero || isNew) lastHeroTick = now;

    const eff = fighterRawEffHp(owner);
    const reach = Math.max(effectiveRange(me, NORMAL_SKILL, world.config.balance, world.config.mode) + 1.5, 6.0);
    const finish = eff <= Math.max(450, owner.maxHp * 0.25) && hypot2(owner.x - me.x, owner.z - me.z) <= reach;
    if (isNew || finish || now >= holdUntil) {
      const ratio = cotTranFightRatio(world, me, owner);
      const wasFighting = isNew ? ratio >= (COT_TRAN_FIGHT_ENTER_RATIO + COT_TRAN_FIGHT_EXIT_RATIO) / 2 : fighting;
      const hpFrac = me.hp / Math.max(1, me.maxHp);
      let next = wasFighting ? ratio >= COT_TRAN_FIGHT_EXIT_RATIO : ratio >= COT_TRAN_FIGHT_ENTER_RATIO;
      if (hpFrac < (wasFighting ? 0.2 : 0.35)) next = false;
      if (finish) next = true;
      if (isNew || next !== fighting) holdUntil = now + COT_TRAN_DECISION_HOLD_TICKS;
      fighting = next;
      ownerId = owner.id;
    }
    // Farming or passing by inside the zone without hitting any hero only burns HP: step out until we want to fight.
    return fighting && now - lastHeroTick <= COT_TRAN_PASSIVE_TICKS;
  };

  return {
    plan(world, me, core): Command[] | null {
      if (world.config.mode !== 'tamLo' || world.phase !== 'fighting' || !isFighterActive(me)) return null;
      if (me.rootTicks > 0 || me.inv.invulnTicks > 0) return null;
      let zone: { x: number; z: number } | null = null;
      let zoneD = COT_TRAN_RADIUS + 7;
      let fightOwner: FighterState | null = null;
      for (let i = 0; i < world.fighters.length; i += 1) {
        const f = world.fighters[i]!;
        if (f.teamId === me.teamId || !f.cotTranOn || !isFighterActive(f)) continue;
        if (!isActorVisibleToTeam(world, f, me.teamId)) continue;
        const d = hypot2(me.x - f.x, me.z - f.z);
        if (d < zoneD) {
          zoneD = d;
          zone = f;
          fightOwner = f;
        }
      }
      if (fightOwner !== null && shouldFight(world, me, fightOwner, core)) {
        zone = null;
        zoneD = COT_TRAN_RADIUS + 7;
      }
      for (let i = 0; i < world.cotTranZones.length; i += 1) {
        const z = world.cotTranZones[i]!;
        if (z.teamId === me.teamId || z.ticksLeft <= 0) continue;
        const d = hypot2(me.x - z.x, me.z - z.z);
        if (d >= zoneD || !isTamLoPointVisibleToTeam(world, z.x, z.z, me.teamId)) continue;
        zoneD = d;
        zone = z;
      }
      if (world.tick < braveUntil && braveUntil - world.tick <= COT_TRAN_RIM_BRAVE_TICKS) zone = null;
      if (zone === null) {
        leaving = false;
        return null;
      }
      if (me.cast !== null) return null; // the blow in progress finishes first
      const zx = zone.x;
      const zz = zone.z;
      const d = zoneD;
      const range = effectiveRange(me, NORMAL_SKILL, world.config.balance, world.config.mode);

      /** True when walking straight to (x, z) goes (back) into the kept-clear circle. */
      const entersZone = (x: number, z: number): boolean => {
        const sx = x - me.x;
        const sz = z - me.z;
        const l2 = sx * sx + sz * sz;
        const t = l2 < 1e-6 ? 0 : Math.max(0, Math.min(1, ((zx - me.x) * sx + (zz - me.z) * sz) / l2));
        return hypot2(me.x + sx * t - zx, me.z + sz * t - zz) < Math.min(COT_TRAN_AVOID_OUTER, d) - 0.05;
      };

      if (d <= COT_TRAN_AVOID_INNER) leaving = true;
      else if (d >= COT_TRAN_AVOID_OUTER) leaving = false;
      if (leaving) {
        // Already walking out on our own plan (e.g. a retreat): keep that direction.
        for (let i = 0; i < core.length; i += 1) {
          const k = core[i]!;
          if (k.type === 'move' && hypot2(k.x - zx, k.z - zz) >= COT_TRAN_AVOID_OUTER && !entersZone(k.x, k.z)) return null;
        }
        const home = TAM_LO_HOMES[me.teamId];
        let ang = d > 0.05 ? Math.atan2(me.z - zz, me.x - zx) : Math.atan2(home.z - zz, home.x - zx);
        const homeAng = Math.atan2(home.z - zz, home.x - zx);
        let diff = homeAng - ang;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const side = diff >= 0 ? 1 : -1;
        const half = world.config.arenaHalfSize - 1.5;
        let out = { x: me.x, z: me.z };
        for (let step = 0; step < 5; step += 1) {
          const a = ang + side * step * 0.6;
          const px = Math.max(-half, Math.min(half, zx + Math.cos(a) * (COT_TRAN_AVOID_OUTER + 0.6)));
          const pz = Math.max(-half, Math.min(half, zz + Math.sin(a) * (COT_TRAN_AVOID_OUTER + 0.6)));
          out = nearestTamLoWalkablePoint(px, pz);
          if (hypot2(out.x - zx, out.z - zz) < COT_TRAN_AVOID_INNER) continue;
          let underTower = false;
          for (let i = 0; i < world.structures.length; i += 1) {
            const s = world.structures[i]!;
            if (s.teamId === me.teamId || !isStructureActive(s) || s.attackRange <= 0) continue;
            if (hypot2(out.x - s.x, out.z - s.z) <= towerDangerRadius(s)) underTower = true;
          }
          if (!underTower) break;
        }
        const keep = core.filter((k) => k.type === 'potion' || k.type === 'useItem' || k.type === 'buy' || k.type === 'sell');
        return [...keep, { actor: me.id, type: 'move', x: out.x, z: out.z }];
      }

      // Outside: let everything through except orders that walk back in.
      const stop: Command = { actor: me.id, type: 'move', x: me.x, z: me.z };
      if (world.tick < backUntil && backUntil - world.tick <= COT_TRAN_RIM_BACK_TICKS && d < COT_TRAN_RADIUS + 7 - 0.5) {
        const k = (COT_TRAN_RADIUS + 7) / Math.max(0.5, d);
        const p = nearestTamLoWalkablePoint(zx + (me.x - zx) * k, zz + (me.z - zz) * k);
        return [
          ...core.filter((c) => c.type === 'potion' || c.type === 'useItem' || c.type === 'buy' || c.type === 'sell'),
          { actor: me.id, type: 'move', x: p.x, z: p.z },
        ];
      }
      const chaseEnters = (id: number | null): boolean => {
        const t = id === null ? null : findTamLoActorPos(world, id);
        if (t === null) return false;
        const dist = hypot2(t.x - me.x, t.z - me.z);
        const walk = dist - Math.max(0.5, range - 0.2);
        if (walk <= 0) return false;
        return entersZone(me.x + ((t.x - me.x) / dist) * walk, me.z + ((t.z - me.z) / dist) * walk);
      };
      let changed = false;
      let blockedTarget = false;
      let moves = false;
      const out: Command[] = [];
      for (let i = 0; i < core.length; i += 1) {
        const k = core[i]!;
        if (k.type === 'target') blockedTarget = chaseEnters(k.targetId);
        if (blockedTarget && (k.type === 'target' || k.type === 'skill')) {
          changed = true;
          continue;
        }
        if (k.type === 'move') {
          moves = true;
          if (entersZone(k.x, k.z)) {
            changed = true;
            if (hypot2(k.x - zx, k.z - zz) < COT_TRAN_AVOID_OUTER) {
              out.push(stop);
            } else {
              // go around the circle on the shorter side
              const cross = (k.x - me.x) * (me.z - zz) - (k.z - me.z) * (me.x - zx);
              const a = Math.atan2(me.z - zz, me.x - zx) + (cross > 0 ? -0.7 : 0.7);
              const wp = nearestTamLoWalkablePoint(zx + Math.cos(a) * (COT_TRAN_AVOID_OUTER + 1), zz + Math.sin(a) * (COT_TRAN_AVOID_OUTER + 1));
              out.push({ actor: me.id, type: 'move', x: wp.x, z: wp.z });
            }
            continue;
          }
        }
        out.push(k);
      }
      // An earlier order still walking in (chase or move) is stopped too.
      if (!moves) {
        const going =
          ((me.state === 'chase' || me.autoAttack) && chaseEnters(me.targetId)) ||
          (me.state === 'move' && me.moveTarget !== null && entersZone(me.moveTarget.x, me.moveTarget.z));
        if (going) {
          out.push(stop);
          changed = true;
        }
      }
      if (out.includes(stop)) {
        const now = world.tick;
        if (rimSince < 0 || now < rimTick || now - rimTick > 24) {
          rimSince = now;
          rimHp = me.hp;
        }
        rimTick = now;
        if (now - rimSince >= COT_TRAN_RIM_WAIT_TICKS && me.hp < rimHp - me.maxHp * 0.04) {
          rimSince = -1;
          if (me.hp >= me.maxHp * 0.5) {
            braveUntil = now + COT_TRAN_RIM_BRAVE_TICKS;
            return null;
          }
          backUntil = now + COT_TRAN_RIM_BACK_TICKS;
        }
      }
      return changed ? out : null;
    },
  };
}

function findTamLoActorPos(world: World, id: number): { x: number; z: number } | null {
  return (
    findFighterFast(world.fighters, id) ??
    world.minions.find((m) => m.id === id) ??
    world.tamLo?.monsters.find((m) => m.id === id) ??
    world.structures.find((m) => m.id === id) ??
    null
  );
}

/** 101: this long near one enemy hero without attacking = a stand-off; the fight that ends it is open for this long. */
const TAM_LO_STANDOFF_TICKS = 3 * TAM_LO_TICKS_PER_REAL_SEC;
const TAM_LO_STANDOFF_FIGHT_TICKS = 4 * TAM_LO_TICKS_PER_REAL_SEC;

/** 101: longest time one sidestep is held. */
const BIG_ARROW_DODGE_HOLD_TICKS = TAM_LO_TICKS_PER_REAL_SEC;

/**
 * 93b: Pure geometric dodge planner for flying enemy Xuyên Vân Tiễn arrows (strictly team-visible arrows only).
 * Returns a perpendicular move or lethal-only Flash/dash command, or `null` when safe or impossible to dodge in time.
 */
export function planBigArrowDodge(world: World, me: FighterState): Command[] | null {
  if (world.config.mode !== 'tamLo' || world.bigArrows.length === 0 || !isFighterActive(me)) return null;
  if (me.inv.invulnTicks > 0) return null;
  const halfLen = BIG_ARROW_LENGTH_M * 0.5;
  const noseOff = BIG_ARROW_TIP_OFFSET_X + halfLen; // nose ahead of arrow (x, z)
  const tailOff = BIG_ARROW_TIP_OFFSET_X - halfLen + BIG_ARROW_SIZE; // transparent tail excluded
  const maxHalfW = 0.9 * BIG_ARROW_SIZE + TLC_FIGHTER_RADIUS + 0.15; // lateral danger radius
  const mySpeed = estimateFighterMoveSpeed(world, me, false);
  const myEffHp = fighterRawEffHp(me);
  const myDef = tamLoLevelDefenseMult(me.level) * tamLoItemDefenseMult(me);
  const ownHome = TAM_LO_HOMES[me.teamId];

  let urgentArrow: (typeof world.bigArrows)[number] | null = null;
  let urgentTime = Infinity;
  let urgentNeedPerp = 0;
  let urgentPerpX = 0;
  let urgentPerpZ = 0;
  let urgentPerpSigned = 0;

  for (let i = 0; i < world.bigArrows.length; i += 1) {
    const a = world.bigArrows[i]!;
    if (a.teamId === me.teamId) continue;
    if (!isTamLoPointVisibleToTeam(world, a.x, a.z, me.teamId)) continue;
    const fromSpawn = (me.x - a.spawnX) * a.dx + (me.z - a.spawnZ) * a.dz;
    if (fromSpawn < 0) continue;
    const rx = me.x - a.x;
    const rz = me.z - a.z;
    const along = rx * a.dx + rz * a.dz;
    if (along < tailOff - TLC_FIGHTER_RADIUS - 0.1) continue; // already passed behind me
    const distToNose = Math.max(0, along - (noseOff + TLC_FIGHTER_RADIUS));
    const timeToImpactSec = distToNose / Math.max(1e-3, a.speed);
    if (timeToImpactSec > TAM_LO_BIG_ARROW_DODGE_HORIZON_SEC) continue;
    const perpSigned = rx * -a.dz + rz * a.dx;
    const perpAbs = Math.abs(perpSigned);
    if (perpAbs > maxHalfW) continue;

    if (timeToImpactSec < urgentTime) {
      urgentTime = timeToImpactSec;
      urgentArrow = a;
      urgentPerpSigned = perpSigned;
      urgentNeedPerp = maxHalfW - perpAbs + 0.35;
      const sideSign =
        Math.abs(perpSigned) > 0.05
          ? perpSigned >= 0
            ? 1
            : -1
          : ((ownHome.x - me.x) * -a.dz + (ownHome.z - me.z) * a.dx) >= 0
            ? 1
            : -1;
      urgentPerpX = -a.dz * sideSign;
      urgentPerpZ = a.dx * sideSign;
    }
  }

  if (!urgentArrow) return null;

  // Check if active cast is uninterruptible (neither move nor Flash can cancel it).
  if (me.cast !== null) {
    const activeSk = getSkillForMode(me, me.cast.skillId, me.cast.targetId, Boolean(me.cast.tocKich), 'tamLo');
    if (activeSk?.uninterruptible) return null;
  }

  // 1) Sidestep perpendicularly if walking clears the arrow before impact.
  const timeToWalkOut = urgentNeedPerp / Math.max(1, mySpeed);
  if (me.rootTicks === 0 && timeToWalkOut <= urgentTime + 0.04) {
    const walkDist = Math.min(4.2, Math.max(urgentNeedPerp + 0.4, 2.0));
    const px = me.x + urgentPerpX * walkDist;
    const pz = me.z + urgentPerpZ * walkDist;
    if (isTamLoBodyClearAt(px, pz, TAM_LO_BODY_RADIUS) && isTamLoNavSegmentClear(me.x, me.z, px, pz)) {
      return [{ actor: me.id, type: 'move', x: px, z: pz }];
    }
    const oppNeed = maxHalfW + Math.abs(urgentPerpSigned) + 0.35;
    if (oppNeed / Math.max(1, mySpeed) <= urgentTime + 0.04) {
      const oppDist = Math.min(4.6, Math.max(oppNeed + 0.4, 2.4));
      const oppX = me.x - urgentPerpX * oppDist;
      const oppZ = me.z - urgentPerpZ * oppDist;
      if (isTamLoBodyClearAt(oppX, oppZ, TAM_LO_BODY_RADIUS) && isTamLoNavSegmentClear(me.x, me.z, oppX, oppZ)) {
        return [{ actor: me.id, type: 'move', x: oppX, z: oppZ }];
      }
    }
  }

  // 2) Cannot walk out in time -> only spend Flash / sideways dash if this arrow would kill me.
  let estArrowDmg = urgentArrow.baseDamage * urgentArrow.atkMult * myDef;
  const shooter = findFighterFast(world.fighters, urgentArrow.ownerId);
  if (shooter && isActorVisibleToTeam(world, shooter, me.teamId) && shooter.suyNhuocTicks > 0) {
    estArrowDmg *= SUY_NHUOC_DMG_MULT;
  }
  if (Math.round(estArrowDmg) < myEffHp) return null;

  if (me.rootTicks === 0 && me.subSkills) {
    for (const slot of [0, 1] as const) {
      if (me.subSkills.slots[slot] === 'flash' && me.subSkills.cooldowns[slot] === 0) {
        for (const s of [1, -1]) {
          const fx = me.x + urgentPerpX * s * SUB_FLASH_RANGE;
          const fz = me.z + urgentPerpZ * s * SUB_FLASH_RANGE;
          if (isTamLoBodyClearAt(fx, fz, TAM_LO_BODY_RADIUS)) {
            return [
              {
                actor: me.id,
                type: 'subSkill',
                slot,
                x: Math.round(fx * 10) / 10,
                z: Math.round(fz * 10) / 10,
              },
            ];
          }
        }
      }
    }
  }
  // Targeted sideways dash (luot / luotNinja) if an enemy hero sits clearly outside the arrow path.
  if (me.rootTicks === 0) {
    const dashId =
      me.characterId === 'quyenSu' && (me.cooldowns.luot ?? 0) === 0
        ? LUOT_SKILL.id
        : me.characterId === 'ninja' && (me.cooldowns.luotNinja ?? 0) === 0
          ? LUOT_NINJA_SKILL.id
          : null;
    if (dashId !== null) {
      const sk = getSkillFor(me, dashId);
      if (sk) {
        for (let i = 0; i < world.fighters.length; i += 1) {
          const e = world.fighters[i]!;
          if (e.teamId === me.teamId || !isFighterActive(e) || !isActorVisibleToTeam(world, e, me.teamId)) continue;
          const d = hypot2(e.x - me.x, e.z - me.z);
          if (d < 2.2 || d > sk.range) continue;
          const landPerp = Math.abs((e.x - urgentArrow.x) * -urgentArrow.dz + (e.z - urgentArrow.z) * urgentArrow.dx);
          if (landPerp > maxHalfW + 0.5) {
            return me.targetId === e.id
              ? [{ actor: me.id, type: 'skill', skillId: dashId }]
              : [
                  { actor: me.id, type: 'target', targetId: e.id, autoAttack: false },
                  { actor: me.id, type: 'skill', skillId: dashId },
                ];
          }
        }
      }
    }
  }
  return null;
}

export interface BigArrowDodger {
  /** Commands that replace `core` while an arrow is being dodged, or `null` when none concerns us. */
  plan(world: World, me: FighterState, core: readonly Command[]): Command[] | null;
}

/**
 * 101: dodges with a memory. One step out of the arrow's path the planner was satisfied, the normal plan walked back in, and
 * the next tick it dodged again: the hero shook on the spot 20 times a second. Now the sidestep is finished, and until the
 * arrow has gone by, orders that lead back into its path are dropped.
 */
export function createBigArrowDodger(): BigArrowDodger {
  let goal: { x: number; z: number; until: number } | null = null;
  return {
    plan(world, me, core) {
      const now = world.tick;
      if (world.bigArrows.length === 0 || !isFighterActive(me)) {
        goal = null;
        return null;
      }
      if (goal !== null && (now >= goal.until || goal.until - now > BIG_ARROW_DODGE_HOLD_TICKS || me.rootTicks > 0)) goal = null;
      const keep = core.filter((c) => c.type !== 'move' && c.type !== 'target' && c.type !== 'skill' && c.type !== 'aimSkill' && c.type !== 'recall');
      if (goal !== null) {
        if (hypot2(goal.x - me.x, goal.z - me.z) > 0.4) {
          const going = me.state === 'move' && me.moveTarget !== null && hypot2(me.moveTarget.x - goal.x, me.moveTarget.z - goal.z) < 0.3;
          return going ? keep : [...keep, { actor: me.id, type: 'move', x: goal.x, z: goal.z }];
        }
        goal = null;
      }
      const fresh = planBigArrowDodge(world, me);
      if (fresh !== null) {
        const m = fresh[0];
        if (m?.type === 'move') goal = { x: m.x, z: m.z, until: now + BIG_ARROW_DODGE_HOLD_TICKS };
        return [...keep, ...fresh];
      }
      // beside the path of an arrow about to come by: nothing that steps into it
      const width = 0.9 * BIG_ARROW_SIZE + TLC_FIGHTER_RADIUS + 0.15;
      for (let i = 0; i < world.bigArrows.length; i += 1) {
        const a = world.bigArrows[i]!;
        if (a.teamId === me.teamId || !isTamLoPointVisibleToTeam(world, a.x, a.z, me.teamId)) continue;
        const along = (me.x - a.x) * a.dx + (me.z - a.z) * a.dz;
        if (along < -BIG_ARROW_LENGTH_M || along / Math.max(1e-3, a.speed) > TAM_LO_BIG_ARROW_DODGE_HORIZON_SEC) continue;
        const side = (x: number, z: number): number => (x - a.x) * -a.dz + (z - a.z) * a.dx;
        const mine = side(me.x, me.z);
        if (Math.abs(mine) <= width || Math.abs(mine) > width + 3) continue;
        const entersPath = (x: number, z: number): boolean => side(x, z) * Math.sign(mine) < width;
        const out = core.filter((c) => c.type !== 'move' || !entersPath(c.x, c.z));
        const walkingIn = me.state === 'move' && me.moveTarget !== null && entersPath(me.moveTarget.x, me.moveTarget.z);
        if (walkingIn && !out.some((c) => c.type === 'move')) return [...out, { actor: me.id, type: 'move', x: me.x, z: me.z }];
        if (out.length !== core.length) return out;
      }
      return null;
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// 16aq: smarter hard AI helpers (fight/chase evaluation, damage-skill choice, brush memory)
// ---------------------------------------------------------------------------------------------------------------------

const HERO_DPS_CACHE = new Map<string, number>();

/** Average damage per tick (1 tick = 1/48 real second) of a character's base rotation (no items / level). */
function heroDpsPerTick(characterId: string): number {
  let v = HERO_DPS_CACHE.get(characterId);
  if (v === undefined) {
    const dps = computeCharacterBaseDpsV2(characterId, 12);
    const fallback = NORMAL_SKILL.hits[0]!.damage / (NORMAL_SKILL.duration / TAM_LO_TICKS_PER_REAL_SEC);
    v = (dps > 0 ? dps : fallback) / TAM_LO_TICKS_PER_REAL_SEC;
    HERO_DPS_CACHE.set(characterId, v);
  }
  return v;
}

/** What the AI knows about an enemy hero: a visible hero, or a last-seen memory record (never a hidden live unit). */
export interface TamLoEnemyIntel {
  readonly id: number;
  readonly x: number;
  readonly z: number;
  /** Velocity in metres per tick (from successive visible samples). */
  readonly vx: number;
  readonly vz: number;
  readonly hp: number;
  readonly shield: number;
  readonly maxHp: number;
  readonly characterId: string;
  readonly dmgMult: number;
  /** Damage-taken multiplier (<= 1; lower = tankier). */
  readonly defMult: number;
  /** 93b: optional visible shields/buffs (defaults to 0/false for legacy memory records). */
  readonly virtualHp?: number;
  readonly longQuyenActive?: boolean;
  readonly ninjaRageActive?: boolean;
}

function fighterDmgMult(f: FighterState): number {
  let mult = tamLoLevelDamageMult(f.level) * tamLoItemDamageMult(f);
  if (isNinjaInRage(f)) mult *= NINJA_RAGE_DPS_MULT;
  if (isSpearInLongQuyen(f)) mult *= LONG_QUYEN_DUEL_DPS_MULT;
  return mult;
}

function fighterDefMult(f: FighterState): number {
  return Math.max(0.3, tamLoLevelDefenseMult(f.level) * tamLoItemDefenseMult(f));
}

export function tamLoIntelFromFighter(f: FighterState, vx = 0, vz = 0): TamLoEnemyIntel {
  return {
    id: f.id,
    x: f.x,
    z: f.z,
    vx,
    vz,
    hp: f.hp,
    shield: f.shield,
    maxHp: f.maxHp,
    characterId: f.characterId,
    dmgMult: fighterDmgMult(f),
    defMult: fighterDefMult(f),
    virtualHp: Math.max(0, f.cuongKhiAmount ?? 0) + Math.max(0, f.subSkills?.barrierAmount ?? 0) + Math.max(0, f.inv?.phuShield ?? 0),
    longQuyenActive: isSpearInLongQuyen(f),
    ninjaRageActive: isNinjaInRage(f),
  };
}

export interface TamLoChaseResult {
  /** Chasing / fighting is worth it (committed kill, or a clearly won fight) and affordable. */
  readonly feasible: boolean;
  /** The target dies inside the evaluation window. */
  readonly kill: boolean;
  /** We survive the enemy damage inside the window. */
  readonly survive: boolean;
  /** The target stands inside an alive enemy tower's range that is not safe to enter. */
  readonly underTower: boolean;
  /** Ticks until the kill (incl. closing the gap); Infinity when we cannot catch the target. */
  readonly ticksToKill: number;
  readonly myDamage: number;
  readonly enemyDamage: number;
  readonly effHp: number;
}

/**
 * 16aq Sec 3: estimates a short (windowTicks, ~3-4 s real) fight against `target`:
 * our damage (self + allies within 8 m), the time to close the gap (move speed, target flight, gap closers),
 * enemy damage back (target + other known enemies within 10 m), and enemy tower coverage.
 * Only uses intel the team has (visible heroes or last-seen records).
 */
export function evaluateTamLoChase(params: {
  readonly world: World;
  readonly self: FighterState;
  readonly target: TamLoEnemyIntel;
  readonly others: readonly TamLoEnemyIntel[];
  readonly windowTicks: number;
}): TamLoChaseResult {
  const { world, self, target, others, windowTicks } = params;
  const balance = world.config.balance;
  const def = getCharacter(self.characterId, balance, world.config.mode);
  const mySpeed =
    (self.moveSpeed / world.config.tickRate) *
    (self.kinhCongTicks > 0 ? kinhCongSpeedMultOf(self) : 1) *
    (self.cuongKhiTicks > 0 ? CUONG_KHI_SPEED_MULT : 1);
  const dx = target.x - self.x;
  const dz = target.z - self.z;
  const d = Math.max(1e-6, hypot2(dx, dz));
  const myRange = (def.attackRange ?? 2.2) + (isSpearInLongQuyen(self) ? LONG_QUYEN_RANGE_BONUS : 0);
  const awaySpeed = Math.max(0, (target.vx * dx + target.vz * dz) / d);

  let gapReady = false;
  for (let i = 0; i < def.skills.length; i += 1) {
    const sid = def.skills[i];
    if (!sid || !GAP_CLOSER_SKILLS.has(sid) || (self.cooldowns[sid] ?? 0) > 0) continue;
    const sk = getSkillFor(self, sid);
    if (sk && (sk.minLevel === undefined || self.level >= sk.minLevel) && d <= sk.range) gapReady = true;
  }

  let catchTicks: number;
  if (d <= myRange + 0.6) {
    catchTicks = 0;
  } else if (gapReady) {
    catchTicks = 8;
  } else {
    const rate = mySpeed - awaySpeed;
    catchTicks = rate > 0.01 ? (d - myRange * 0.85) / rate : Infinity;
  }

  const effHp = Math.max(0, target.hp + target.shield + (target.virtualHp ?? 0)) / Math.max(0.3, target.defMult);
  // a nearly dead target is worth a longer finishing window (scales cleanly with +500 flat hero HP in Tam Lộ)
  const horizon = target.hp / Math.max(1, target.maxHp) <= 0.35 ? windowTicks * 1.85 : windowTicks;
  const usable = horizon - catchTicks;

  // enemy tower coverage on the target spot
  let underTower = false;
  let towerShot = 0;
  for (let i = 0; i < world.structures.length; i += 1) {
    const s = world.structures[i]!;
    if (s.teamId === self.teamId || !isStructureActive(s) || s.structureKind !== 'tower') continue;
    if (isEnemyTowerSafeToEnter(world, s, self.teamId)) continue;
    if (hypot2(target.x - s.x, target.z - s.z) <= towerDangerRadius(s)) {
      underTower = true;
      towerShot = Math.max(towerShot, tamLoTowerDamageVsFighter(self.maxHp, self.level));
    }
  }

  if (usable <= 0 || !Number.isFinite(usable)) {
    return { feasible: false, kill: false, survive: true, underTower, ticksToKill: Infinity, myDamage: 0, enemyDamage: 0, effHp };
  }

  let myDps = heroDpsPerTick(self.characterId) * fighterDmgMult(self) * 1.1;
  let allyNear = 0;
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (f.teamId !== self.teamId || f.id === self.id || !isFighterActive(f)) continue;
    if (hypot2(f.x - self.x, f.z - self.z) <= 8 || hypot2(f.x - target.x, f.z - target.z) <= 8) {
      myDps += heroDpsPerTick(f.characterId) * fighterDmgMult(f) * 1.0 * 0.85;
      allyNear += 1;
    }
  }

  const ticksAfterCatch = myDps > 1e-9 ? effHp / myDps : Infinity;
  const kill = ticksAfterCatch * 1.05 <= usable;
  const ticksToKill = catchTicks + ticksAfterCatch;
  const myDamage = myDps * usable;

  const selfDef = fighterDefMult(self);
  const targetDps = heroDpsPerTick(target.characterId) * target.dmgMult * 0.85;
  let othersDps = 0;
  for (let i = 0; i < others.length; i += 1) {
    const o = others[i]!;
    if (o.id === target.id) continue;
    if (hypot2(o.x - target.x, o.z - target.z) > 10) continue;
    othersDps += heroDpsPerTick(o.characterId) * o.dmgMult * 0.85 * 0.8;
  }
  const tTarget = kill ? Math.min(usable, ticksAfterCatch) : usable;
  const enemyDamage = (targetDps * tTarget + othersDps * usable * 0.6) * selfDef;
  const perSelf = enemyDamage / (1 + 0.6 * allyNear);
  const survive = perSelf < fighterRawEffHp(self) * 0.85;

  let feasible: boolean;
  if (underTower) {
    feasible = kill && survive && ticksToKill <= 30 && self.hp > towerShot * 2.2;
  } else {
    feasible = (kill && survive) || (survive && myDamage >= 1.35 * enemyDamage && effHp <= myDamage * 1.6);
  }
  return { feasible, kill, survive, underTower, ticksToKill, myDamage, enemyDamage, effHp };
}

/** 100: heroes whose F1 is free or nearly so (and back within a second): hard bots use it instead of the basic attack. */
const TAM_LO_SPAM_F1: Readonly<Record<string, string>> = { cungThu: 'lienTien', thietThuong: 'phongLoi' };
/** 100: with the F1 back this soon the bot waits for it: a basic attack (60 ticks) would only delay it. */
const TAM_LO_SPAM_F1_WAIT_TICKS = 30;

/** 100: ticks until `self` can use its spammable F1 (0 = now), or null when it has none / cannot pay for it. */
export function tamLoSpamF1Wait(self: FighterState): number | null {
  const id = TAM_LO_SPAM_F1[self.characterId];
  const sk = id === undefined ? undefined : getSkillFor(self, id);
  if (id === undefined || !sk || self.mp < sk.mpCost) return null;
  return Math.max(0, self.cooldowns[id] ?? 0);
}

/** 100: a step this short is never worth the attack it cancels (the archer cast and nudged itself by turns, hitting nothing). */
const TAM_LO_CAST_NUDGE_M = 0.6;

/** 100: drops moves of a few decimetres while `self` is winding up an attack. */
export function dropCastNudges(self: FighterState, cmds: Command[]): Command[] {
  if (self.cast === null) return cmds;
  const isNudge = (c: Command): boolean => c.type === 'move' && hypot2(c.x - self.x, c.z - self.z) <= TAM_LO_CAST_NUDGE_M;
  return cmds.some(isNudge) ? cmds.filter((c) => !isNudge(c)) : cmds;
}

/** 100: replaces basic attacks by the spammable F1 when it is ready, and drops them while it is about to be. */
export function preferTamLoSpamF1(self: FighterState, cmds: Command[]): Command[] {
  const wait = tamLoSpamF1Wait(self);
  if (wait === null || wait > TAM_LO_SPAM_F1_WAIT_TICKS) return cmds;
  const id = TAM_LO_SPAM_F1[self.characterId]!;
  const hasNormal = cmds.some((c) => c.type === 'skill' && c.skillId === NORMAL_SKILL.id);
  const autoOn = cmds.some((c) => c.type === 'target' && c.autoAttack !== false && !isTamLoWardTargetId(c.targetId));
  if (!hasNormal && !autoOn) return cmds;
  const acts = cmds.some((c) => c.type === 'move' || (c.type === 'skill' && c.skillId === id));
  const out: Command[] = [];
  for (const c of cmds) {
    if (c.type === 'skill' && c.skillId === NORMAL_SKILL.id) {
      if (wait <= 0 && !acts) out.push({ ...c, skillId: id });
    } else if (c.type === 'target' && c.autoAttack !== false && !isTamLoWardTargetId(c.targetId)) {
      // the sim's auto-attack is a basic attack
      out.push({ ...c, autoAttack: false });
      if (!hasNormal && wait <= 0 && !acts) out.push({ actor: self.id, type: 'skill', skillId: id });
    } else {
      out.push(c);
    }
  }
  return out;
}

/**
 * 16aq Sec 4: the best off-cooldown damage skill for a minion / tower / barracks / Tổng đàn target.
 * Dashes (gap closers), buffs, self-AoE and HP-cost skills are never spent on minions or structures, so
 * the escape / crowd-control tools stay in reserve. Falls back to the normal attack when nothing is ready or in range.
 */
export function pickTamLoDamageSkill(
  self: FighterState,
  world: Pick<World, 'config'>,
  dist: number,
  opts: { readonly extraRadius?: number; readonly clusterExtra?: number; readonly lastHitHp?: number | null },
): { skillId: string; range: number } {
  const balance = world.config.balance;
  const extra = opts.extraRadius ?? 0;
  const normalSk = getSkillFor(self, NORMAL_SKILL.id) ?? NORMAL_SKILL;
  const normalRange = effectiveRange(self, normalSk, balance, world.config.mode) + extra;
  const fallback = { skillId: NORMAL_SKILL.id, range: normalRange };
  if (opts.lastHitHp != null && tamLoSpamF1Wait(self) !== 0 && opts.lastHitHp <= estimateNormalDamageV2(self, { suyNhuocTicks: 0, poisonTicks: 0 }, world)) {
    return fallback;
  }
  const def = getCharacter(self.characterId, balance, world.config.mode);
  let best: { skillId: string; range: number } | null = null;
  let bestScore = -1;
  for (let i = 0; i < def.skills.length; i += 1) {
    const sid = def.skills[i];
    if (!sid || sid === 'kinhCong' || sid === 'bachPhongF2' || GAP_CLOSER_SKILLS.has(sid)) continue;
    if ((self.cooldowns[sid] ?? 0) > 0) continue;
    const sk = getSkillFor(self, sid);
    if (!sk || (sk.minLevel !== undefined && self.level < sk.minLevel) || sk.instantBuff || sk.selfAoE || sk.aimSkill || sk.hits.length === 0 || self.mp < sk.mpCost) continue;
    if (sid === 'chuong' && self.combo >= 2) continue; // keep the combo for heroes
    const range = effectiveRange(self, sk, balance, world.config.mode) + extra;
    if (dist > range + 0.05) continue;
    let dmg = skillBaseTotal(sk, 0);
    if (sid === 'bachPhongF1') dmg += Math.max(0, self.maxHp - self.hp);
    const aoe = sid === 'daoPhap' ? 1 + 0.6 * (opts.clusterExtra ?? 0) : 1;
    const score = (dmg * aoe) / Math.max(1, sk.duration);
    if (score > bestScore) {
      bestScore = score;
      best = { skillId: sid, range };
    }
  }
  return best ?? fallback;
}

/** 30: the skill id the sim runs for an AI 'skill' command (`normal` is Bách Phong's F1). */
function normalSkillIdOfTamLo(self: FighterState, skillId: string): string {
  if (skillId !== NORMAL_SKILL.id) return skillId;
  const def = getCharacter(self.characterId, undefined, 'tamLo');
  return def.normalIsF1 ? (def.skills[0] ?? NORMAL_SKILL.id) : NORMAL_SKILL.id;
}

/** 30: an enemy hero this close keeps the area crowd-control skills (poison / Suy Nhược) out of minion / monster use. */
export const TAM_LO_SKILL_KEEP_CC_HERO_M = 12;
/** 30: no MP-costing skill on minions / monsters / structures below this MP fraction (except a last-stand defense). */
export const TAM_LO_MINION_SKILL_MIN_MP_FRAC = 0.25;
/** 30: a skill whose range is this much shorter than the target distance is still picked (the sim's chase closes it). */
export const TAM_LO_SKILL_CHASE_SLACK_M = 2.5;

/**
 * 30: the skill a hard bot uses instead of a basic attack on a minion / monster / structure, or null when the basic
 * attack is right (the hit last-hits a unit, nothing ready / affordable, Bách Phong's basic attack already is F1).
 * Area debuffs (poison / Suy Nhược) when >= `aoeMin` enemy units are inside the area and no enemy hero is within
 * `TAM_LO_SKILL_KEEP_CC_HERO_M`; else the best single damage skill (`pickTamLoDamageSkill`: never a dash / leap / buff).
 */
export function pickTamLoNonHeroAttackSkill(
  self: FighterState,
  world: World,
  target: MinionState | MonsterState | StructureState,
  opts: { readonly lastStand: boolean; readonly heroNear: boolean; readonly aoeMin: number; readonly areaOnly?: boolean },
): string | null {
  const balance = world.config.balance;
  const def = getCharacter(self.characterId, balance, world.config.mode);
  if (def.normalIsF1) return null;
  const isStructure = 'structureKind' in target;
  if (!isStructure && !opts.areaOnly && tamLoSpamF1Wait(self) !== 0 && target.hp <= estimateNormalDamageV2(self, { suyNhuocTicks: 0, poisonTicks: 0 }, world)) return null;
  const dist = hypot2(target.x - self.x, target.z - self.z);
  const ext = bossExtraRadius(target as unknown as StructureState);
  const enemyUnitsNear = (cx: number, cz: number, r: number): number => {
    let n = 0;
    for (let i = 0; i < world.minions.length; i += 1) {
      const o = world.minions[i]!;
      if (o.teamId === self.teamId || !isMinionActive(o) || !isActorVisibleToTeam(world, o, self.teamId)) continue;
      if (hypot2(o.x - cx, o.z - cz) <= r) n += 1;
    }
    const ms = world.tamLo?.monsters;
    if (ms) {
      for (let i = 0; i < ms.length; i += 1) {
        const o = ms[i]!;
        if (o.hp <= 0 || !isActorVisibleToTeam(world, o, self.teamId)) continue;
        if (hypot2(o.x - cx, o.z - cz) <= r) n += 1;
      }
    }
    return n;
  };
  if (!isStructure && !opts.heroNear) {
    for (let i = 0; i < def.skills.length; i += 1) {
      const sid = def.skills[i];
      if (!sid || (self.cooldowns[sid] ?? 0) > 0) continue;
      const sk = getSkillFor(self, sid);
      const eff = sk?.effect;
      // 101: Bao Doc needs a Doc Tan stack, else the sim ignores the order and the bot stood there asking for it
      if (sid === 'baoDoc' && self.docTan < 1) continue;
      if (!sk || self.mp < sk.mpCost || (eff?.type !== 'poison' && eff?.type !== 'suyNhuoc')) continue;
      if (!sk.selfAoE && dist > effectiveRange(self, sk, balance, world.config.mode) + ext + 0.5) continue;
      if (enemyUnitsNear(sk.selfAoE ? self.x : target.x, sk.selfAoE ? self.z : target.z, eff.radius) >= opts.aoeMin) return sid;
    }
  }
  if (opts.areaOnly) return null;
  const cluster = isStructure ? 0 : Math.max(0, enemyUnitsNear(target.x, target.z, 2.2) - 1);
  const pick = pickTamLoDamageSkill(self, world, Math.max(0, dist - TAM_LO_SKILL_CHASE_SLACK_M), {
    extraRadius: ext,
    clusterExtra: cluster,
    lastHitHp: isStructure ? null : target.hp,
  });
  if (pick.skillId === NORMAL_SKILL.id) return null;
  const sk = getSkillFor(self, pick.skillId);
  const keepMp = TAM_LO_SPAM_F1[self.characterId] !== undefined ? 2 * (sk?.mpCost ?? 0) : self.maxMp * TAM_LO_MINION_SKILL_MIN_MP_FRAC;
  if (sk && sk.mpCost > 0 && !opts.lastStand && self.mp < keepMp) return null;
  return pick.skillId;
}

/** Nearest walkable point that lies inside bush `bi`, pulled from (x, z) toward the closest lobe centre. */
function pointInsideBush(bi: number, x: number, z: number): TamLoPoint {
  const bush = TAM_LO_BUSHES[bi];
  if (!bush || bush.circles.length === 0) return { x, z };
  if (getTamLoBushIndex(x, z) === bi && isTamLoBodyClearAt(x, z, TAM_LO_BODY_RADIUS)) return { x, z };
  let best: TamLoPoint | null = null;
  let bestD = Infinity;
  for (const c of bush.circles) {
    const dx = x - c.x;
    const dz = z - c.z;
    const d = hypot2(dx, dz);
    const inner = Math.max(0, c.r - 0.9);
    for (const k of [1, 0.6, 0.3, 0]) {
      const rr = Math.min(d, inner * k);
      const px = d > 1e-6 ? c.x + (dx / d) * rr : c.x;
      const pz = d > 1e-6 ? c.z + (dz / d) * rr : c.z;
      if (getTamLoBushIndex(px, pz) !== bi || !isTamLoBodyClearAt(px, pz, TAM_LO_BODY_RADIUS)) continue;
      const dd = hypot2(px - x, pz - z);
      if (dd < bestD) {
        bestD = dd;
        best = { x: px, z: pz };
      }
      break;
    }
  }
  return best ?? { x: bush.circles[0]!.x, z: bush.circles[0]!.z };
}

/**
 * 21b: where a hard bot steps to when it chases an enemy into bush `bi`: first the last seen point (or, when the enemy
 * vanished on the rim, the first inside point along its heading); once there, small steps around it (`sweepIdx`) so the
 * bot keeps moving inside until the next vision refresh shows the enemy (a unit in a bush sees that whole bush).
 */
export function pickBushChaseEntryPoint(
  bi: number,
  rec: { readonly x: number; readonly z: number; readonly vx: number; readonly vz: number },
  pred: { readonly x: number; readonly z: number },
  selfInBush: boolean,
  sweepIdx: number,
): TamLoPoint {
  let first: TamLoPoint | null = null;
  if (getTamLoBushIndex(rec.x, rec.z) === bi) {
    first = { x: rec.x, z: rec.z };
  } else {
    const sp = hypot2(rec.vx, rec.vz);
    if (sp > 0.005) {
      for (let k = 1; k <= 16; k += 1) {
        const px = rec.x + (rec.vx / sp) * 0.25 * k;
        const pz = rec.z + (rec.vz / sp) * 0.25 * k;
        if (getTamLoBushIndex(px, pz) === bi) {
          first = { x: px + (rec.vx / sp) * 0.6, z: pz + (rec.vz / sp) * 0.6 };
          break;
        }
      }
    }
  }
  const entry = pointInsideBush(bi, first?.x ?? rec.x, first?.z ?? rec.z);
  if (sweepIdx <= 0 || !selfInBush) return entry;
  // Inside, the whole bush is in sight: just keep moving in small steps around the entry (never stand still) until
  // the next vision refresh decides whether the enemy is still in here.
  const a = (sweepIdx % 4) * (Math.PI / 2) + (pred.x - entry.x !== 0 || pred.z - entry.z !== 0 ? Math.atan2(pred.z - entry.z, pred.x - entry.x) : 0);
  return pointInsideBush(bi, entry.x + Math.cos(a) * 1.1, entry.z + Math.sin(a) * 1.1);
}

/**
 * 16aq Sec 6: the bush a vanished enemy most plausibly stepped into, from its last visible sample
 * (inside a bush, or heading toward / right next to one). Returns the TAM_LO_BUSHES index or -1.
 */
export function findVanishBush(rec: { x: number; z: number; vx: number; vz: number; bushIdx: number }): number {
  if (rec.bushIdx >= 0) return rec.bushIdx;
  const speed = hypot2(rec.vx, rec.vz);
  let best = -1;
  let bestEdge = Infinity;
  for (let bi = 0; bi < TAM_LO_BUSHES.length; bi += 1) {
    let edge = Infinity;
    let cdx = 0;
    let cdz = 0;
    for (const c of TAM_LO_BUSHES[bi]!.circles) {
      const e = hypot2(c.x - rec.x, c.z - rec.z) - c.r;
      if (e < edge) {
        edge = e;
        cdx = c.x - rec.x;
        cdz = c.z - rec.z;
      }
    }
    if (edge > 4.5) continue;
    if (speed > 0.02) {
      const cl = hypot2(cdx, cdz) || 1;
      if ((rec.vx * cdx + rec.vz * cdz) / (speed * cl) < 0.3) continue;
    } else if (edge > 1.5) {
      continue;
    }
    if (edge < bestEdge) {
      bestEdge = edge;
      best = bi;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------------------------------------------------
// 16ar: walk home when close + shared deterministic team macro planner (hard/superHard only)
// ---------------------------------------------------------------------------------------------------------------------

export type TamLoTeamPlanMode = 'SPLIT' | 'DEFEND_LANE' | 'PUSH_TOWER' | 'GROUP_8MIN' | 'AMBUSH';

export interface TamLoAmbushPlan {
  readonly targetId: number;
  readonly lane: TamLoLaneId;
  readonly spot: TamLoPoint;
  readonly spotBushId: number; // >= 0 if bush, -1 if stealth jungle flanking spot
  readonly baitId: number;
  readonly ambusherIds: readonly number[];
  readonly stage: 'setup' | 'spring';
  readonly springTick: number;
  readonly targetLastSeenTick: number;
  readonly targetLastPos: TamLoPoint;
  readonly targetMinProg: number;
}

export interface TamLoTeamPlan {
  readonly teamId: TeamId;
  readonly mode: TamLoTeamPlanMode;
  readonly lane: TamLoLaneId | null;
  readonly targetStructureId: number | null;
  readonly assignedIds: readonly number[];
  readonly rallyPoint: TamLoPoint | null;
  readonly laneCover: { readonly fighterId: number; readonly lane: TamLoLaneId } | null;
  readonly enteredTick: number;
  readonly updatedTick: number;
  readonly reason: string;
  readonly ambush?: TamLoAmbushPlan | null;
}

export interface TamLoTeamPlannerState {
  readonly plan: TamLoTeamPlan;
  readonly lastUpdateTick: number;
  readonly laneWaveEmptySince: Readonly<Record<TamLoLaneId, number>>;
  readonly prevStructHp: ReadonlyMap<number, number>;
  readonly structLastDamagedTick: ReadonlyMap<number, number>;
  readonly defenseEnemyIds: readonly number[];
  readonly defenseEnemyLastHp: ReadonlyMap<number, number>;
  readonly defenseLane: TamLoLaneId | null;
  readonly defenseStructId: number | null;
  readonly ambushCooldownUntil?: ReadonlyMap<number, number>;
}

const TAM_LO_HERO_BASE_SPEED_PER_REAL_SEC = (7 / 60) * TAM_LO_TICKS_PER_REAL_SEC; // 5.6 m/real s
const TAM_LO_MINION_SPEED_PER_REAL_SEC = (TAM_LO_MINION_SPEED / 60) * TAM_LO_TICKS_PER_REAL_SEC; // 3.6 m/real s
const TAM_LO_PLAN_UPDATE_DEFAULT = 48; // ~1 s real
const TAM_LO_PLAN_MIN_HOLD_DEFAULT = 8 * TAM_LO_TICKS_PER_REAL_SEC; // 384 ticks = 8 s real
const TAM_LO_WAVE_EMPTY_COVER_TICKS = 20 * TAM_LO_TICKS_PER_REAL_SEC; // 960 ticks = 20 s real

/**
 * 16ar Part B: estimates real seconds to walk from `self`'s current position to the own fountain healing rim.
 */
export function estimateWalkHomeSeconds(world: World, self: FighterState): number {
  const fnt = TAM_LO_FOUNTAINS[self.teamId];
  const distToRim = Math.max(0, hypot2(self.x - fnt.x, self.z - fnt.z) - TAM_LO_FOUNTAIN_RADIUS);
  if (distToRim <= 0) return 0;
  const speedMult =
    (self.kinhCongTicks > 0 ? kinhCongSpeedMultOf(self) : 1) *
    (self.cuongKhiTicks > 0 ? CUONG_KHI_SPEED_MULT : 1) *
    tamLoItemSpeedMult(world, self);
  const speedPerTick = (self.moveSpeed * speedMult) / Math.max(1, world.config.tickRate);
  const speedPerRealSec = speedPerTick * TAM_LO_TICKS_PER_REAL_SEC;
  if (speedPerRealSec <= 1e-6) return Infinity;
  const rootDelaySec = self.rootTicks > 0 ? self.rootTicks / TAM_LO_TICKS_PER_REAL_SEC : 0;
  return distToRim / speedPerRealSec + rootDelaySec;
}

/**
 * 16ar Part B: true when walking to the fountain healing zone takes <= recall channel (6s) + margin (1s).
 */
export function shouldWalkHomeInsteadOfRecall(
  world: World,
  self: FighterState,
  cfg: TamLoLevelConfig,
): boolean {
  if (!cfg.walkHomeWhenClose) return false;
  return estimateWalkHomeSeconds(world, self) <= TAM_LO_RECALL_REAL_SEC + cfg.walkHomeMarginSec;
}

function pickNextPushStructure(
  world: Pick<World, 'structures'>,
  enemyTeam: TeamId,
  lane: TamLoLaneId,
): StructureState | null {
  const tiers = ['outer', 'inner', 'barracks', 'nexus'] as const;
  for (let t = 0; t < tiers.length; t += 1) {
    const tier = tiers[t]!;
    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (s.teamId !== enemyTeam || !isStructureActive(s) || s.tier !== tier) continue;
      if (tier !== 'nexus' && s.lane !== lane) continue;
      if (tier === 'nexus') {
        const laneInnerAlive = world.structures.some(
          (st) => st.teamId === enemyTeam && st.tier === 'inner' && st.lane === lane && isStructureActive(st),
        );
        if (laneInnerAlive) continue;
      }
      if (!isStructureInvulnerable(world, s)) return s;
    }
  }
  return null;
}

function estimateGroupStructureDps(
  world: Pick<World, 'minions' | 'tamLo' | 'tick'>,
  bots: readonly FighterState[],
  teamId: TeamId,
  lane: TamLoLaneId,
  targetStruct: StructureState,
): number {
  const elapsed = world.tamLo?.elapsedTicks ?? world.tick;
  const structMult = tamLoStructureDmgMult(elapsed);
  let heroDps = 0;
  for (let i = 0; i < bots.length; i += 1) {
    const b = bots[i]!;
    const base = computeCharacterBaseDpsV2(b.characterId, 12);
    const siegeMult = hasTamLoItem(b, 'congThanhChuy') ? 1 + ITEM_SIEGE_BONUS : 1;
    heroDps += (base > 0 ? base : 100) * siegeMult;
  }
  const structProg = projectOntoTeamLane(targetStruct.x, targetStruct.z, teamId, lane).progress;
  let minionDps = 0;
  for (let i = 0; i < world.minions.length; i += 1) {
    const m = world.minions[i]!;
    if (m.teamId !== teamId || !isMinionActive(m) || m.lane !== lane) continue;
    const d = hypot2(m.x - targetStruct.x, m.z - targetStruct.z);
    const mProg = projectOntoTeamLane(m.x, m.z, teamId, lane).progress;
    if (d <= 32 || (mProg >= structProg - 30 && mProg <= structProg + 22)) {
      minionDps += m.dmg * m.structureDmgMult;
    }
  }
  return (heroDps + minionDps) * structMult;
}

function computePushRallyPoint(
  world: Pick<World, 'minions'>,
  teamId: TeamId,
  lane: TamLoLaneId,
  targetStruct: StructureState,
): TamLoPoint {
  const structProg = projectOntoTeamLane(targetStruct.x, targetStruct.z, teamId, lane).progress;
  // 33b: barracks & nexus never shoot; do not rally 17.75m back behind a non-shooting structure.
  const keepBack =
    targetStruct.structureKind === 'tower' && targetStruct.attackRange > 0
      ? towerDangerRadius(targetStruct) + 2.5
      : targetStruct.radius + 4.5;
  const safeProg = Math.max(12, structProg - keepBack);
  let leadProg = -1;
  for (let i = 0; i < world.minions.length; i += 1) {
    const m = world.minions[i]!;
    if (m.teamId !== teamId || !isMinionActive(m) || m.lane !== lane) continue;
    const p = projectOntoTeamLane(m.x, m.z, teamId, lane).progress;
    if (p <= structProg + 2 && p > leadProg) leadProg = p;
  }
  const desiredProg = leadProg >= 0 ? Math.min(safeProg, Math.max(12, leadProg - 3.0)) : safeProg;
  return pointAtLaneProgress(teamId, lane, desiredProg);
}

function nearestLaneFallback(x: number, z: number): TamLoLaneId {
  let best: TamLoLaneId = 'mid';
  let bestD = Infinity;
  for (let i = 0; i < LANES.length; i += 1) {
    const d = nearestPointOnLane(x, z, LANES[i]!).dist;
    if (d < bestD) {
      bestD = d;
      best = LANES[i]!;
    }
  }
  return best;
}

interface DefendThreatCandidate {
  readonly structure: StructureState;
  readonly lane: TamLoLaneId;
  readonly priority: number;
  readonly enemiesNear15: number;
  readonly assignedIds: readonly number[];
  /** 18d: weighted enemy minion count on the structure (siege 3, brute 2.5, others 1). */
  readonly waveWeight: number;
  /** 18d: real seconds until the wave alone destroys the structure (Infinity when no wave). */
  readonly waveTtdSec: number;
}

/** 18d: how heavily one enemy minion counts toward a siege on an allied structure. */
export function tamLoMinionThreatWeight(kind: MinionState['minionKind']): number {
  return kind === 'siege' ? 3 : kind === 'brute' ? 2.5 : 1;
}

/** Defenders a minion wave needs: one per ~5 weight (a normal wave = 1-2, a big wave with brutes/sieges = 4-6). */
const TAM_LO_WAVE_WEIGHT_PER_DEFENDER = 5;
/** A structure the wave alone would destroy within this many real seconds is defended urgently. */
const TAM_LO_DEFEND_URGENT_TTD_SEC = 25;

/**
 * 29: generic anti-dithering latch for a high-level decision. `enter` / `exit` are evaluated by the caller with
 * DIFFERENT thresholds (hysteresis: e.g. enter at d <= R, exit at d > R + 5), and a flip is only accepted once the
 * current state has been held `minHoldTicks` (commitment) unless `urgent` (CC, about to die, ally to save in range).
 * Returns true when the state changed this call.
 */
export interface TamLoDecisionLatch {
  on: boolean;
  changedTick: number;
}
export function createTamLoDecisionLatch(on = false): TamLoDecisionLatch {
  return { on, changedTick: -1e9 };
}
export function updateTamLoDecisionLatch(
  latch: TamLoDecisionLatch,
  opts: { readonly enter: boolean; readonly exit: boolean; readonly tick: number; readonly minHoldTicks: number; readonly urgent?: boolean },
): boolean {
  const held = opts.tick - latch.changedTick >= opts.minHoldTicks || opts.urgent === true;
  if (!latch.on && opts.enter && held) {
    latch.on = true;
    latch.changedTick = opts.tick;
    return true;
  }
  if (latch.on && opts.exit && held) {
    latch.on = false;
    latch.changedTick = opts.tick;
    return true;
  }
  return false;
}
/** 29: minimum commitment of a high-level decision (strategic goal / attack target): 1 real second. */
export const TAM_LO_DECISION_COMMIT_TICKS = TAM_LO_TICKS_PER_REAL_SEC;
/** 29: a defense with no visible threat left ends after 1.5 real seconds (not on the first empty tick). */
export const TAM_LO_DEFENSE_THREAT_GRACE_TICKS = Math.round(1.5 * TAM_LO_TICKS_PER_REAL_SEC);
/** 29: defense zone = the structure's protected ring (tower range; 12m for barracks); threats count out to +4m. */
export function tamLoDefenseLeash(s: Pick<StructureState, 'attackRange' | 'radius'>): number {
  return s.attackRange > 0 ? effectiveStructureAttackRadius(s) : 12.0;
}
export const TAM_LO_DEFENSE_ZONE_EXTRA_M = 4.0;
/** 29: on-site latch: on at <= leash, off only beyond leash + 7m (a zone minion is <= leash + 5.5m). */
export const TAM_LO_DEFENSE_SITE_EXIT_EXTRA_M = 7.0;

/**
 * 18d: the enemy minion wave on structure `s`: weighted count of enemy minions hitting it or standing within
 * reach of it, and the real seconds until their structure damage (1 hit / real second each, with the minion's
 * structure multiplier and the time-based structure multiplier) destroys it.
 */
export function measureTamLoWaveThreat(
  world: Pick<World, 'tamLo' | 'tick'>,
  s: StructureState,
  enemyMinions: readonly MinionState[],
): { readonly weight: number; readonly count: number; readonly dpsPerSec: number; readonly ttdSec: number } {
  const structMult = tamLoStructureDmgMult(world.tamLo?.elapsedTicks ?? world.tick);
  let weight = 0;
  let count = 0;
  let dps = 0;
  for (let i = 0; i < enemyMinions.length; i += 1) {
    const m = enemyMinions[i]!;
    if (m.targetId !== s.id) {
      const dx = m.x - s.x;
      const dz = m.z - s.z;
      const lim = Math.max(14.0, m.attackRange + s.radius + 3.0);
      // either axis alone beyond the limit already puts the distance beyond it
      if (dx > lim || dx < -lim || dz > lim || dz < -lim || hypot2(dx, dz) > lim) continue;
    }
    count += 1;
    weight += tamLoMinionThreatWeight(m.minionKind);
    dps += m.dmg * m.structureDmgMult * structMult; // TAM_LO_MINION_ATTACK_INTERVAL_TICKS = 1 real second
  }
  return { weight, count, dpsPerSec: dps, ttdSec: dps > 0 ? Math.max(0, s.hp) / dps : Infinity };
}

export interface TamLoStructureThreat {
  readonly triggered: boolean;
  readonly basePriority: number;
  readonly waveCap: number;
  readonly enemiesNear15: number;
  readonly nearestAttacker: FighterState | null;
  readonly wave: ReturnType<typeof measureTamLoWaveThreat>;
  readonly waveUrgent: boolean;
}

/**
 * 29: THE "is this allied structure threatened" test. The team planner (which structure to defend, how many go) and
 * the bot's own defense hold (whether a bot standing there keeps defending) both read this one function, so the
 * two layers can never disagree about the same condition.
 */
export function evaluateTamLoStructureThreat(
  world: Pick<World, 'tamLo' | 'tick'>,
  s: StructureState,
  visibleEnemyHeroes: readonly FighterState[],
  visibleEnemyMinions: readonly MinionState[],
  structLastDamagedTick: ReadonlyMap<number, number> | null,
): TamLoStructureThreat {
  const now = world.tick;
  let enemiesNear15 = 0;
  let nearestAttacker: FighterState | null = null;
  let nearestAttackerDist = Infinity;
  let heroAttacking = false;
  for (let j = 0; j < visibleEnemyHeroes.length; j += 1) {
    const e = visibleEnemyHeroes[j]!;
    const d = hypot2(e.x - s.x, e.z - s.z);
    if (d <= 15.0) {
      enemiesNear15 += 1;
      if (d < nearestAttackerDist) {
        nearestAttackerDist = d;
        nearestAttacker = e;
      }
    }
    if (
      e.targetId === s.id ||
      e.cast?.targetId === s.id ||
      (s.targetId === e.id && d <= 16.0) ||
      d <= 12.5
    ) {
      heroAttacking = true;
    }
  }

  let minionAttacking = false;
  for (let j = 0; j < visibleEnemyMinions.length; j += 1) {
    const m = visibleEnemyMinions[j]!;
    const dx = m.x - s.x;
    const dz = m.z - s.z;
    const lim = m.attackRange + s.radius + 1.5;
    if (m.targetId === s.id || (dx <= lim && dx >= -lim && dz <= lim && dz >= -lim && hypot2(dx, dz) <= lim)) {
      minionAttacking = true;
      break;
    }
  }

  const towerFiring = s.targetId !== null;
  const recentDmg = (structLastDamagedTick?.get(s.id) ?? -1e9) >= now - 96;
  const isBeingHit = heroAttacking || minionAttacking || towerFiring || recentDmg;
  const wave = measureTamLoWaveThreat(world, s, visibleEnemyMinions);
  const waveUrgent = wave.count > 0 && wave.ttdSec < TAM_LO_DEFEND_URGENT_TTD_SEC;

  let triggered = false;
  let basePriority = 0;
  // 18d: defenders a minion wave needs (heroes are counted separately below), capped per structure tier:
  // nexus all 5 bots, barracks 4, inner tower 3, outer tower 2.
  let waveCap = 2;
  if (s.structureKind === 'nexus') {
    triggered = isBeingHit || enemiesNear15 >= 1 || wave.weight >= 3;
    basePriority = 300;
    waveCap = 5;
  } else if (s.structureKind === 'barracks') {
    triggered = isBeingHit || enemiesNear15 >= 1 || wave.weight >= 3;
    basePriority = 200;
    waveCap = 4;
  } else {
    triggered =
      enemiesNear15 >= 2 ||
      (s.hp < s.maxHp * 0.4 && isBeingHit) ||
      (s.tier === 'inner' && wave.weight >= 8) ||
      (waveUrgent && wave.weight >= 4);
    basePriority = s.tier === 'inner' ? 100 : 50;
    waveCap = s.tier === 'inner' ? 3 : 2;
  }
  return { triggered, basePriority, waveCap, enemiesNear15, nearestAttacker, wave, waveUrgent };
}

/** 29: the structure already being defended keeps the plan unless another one is this much more urgent. */
export const TAM_LO_DEFEND_STICKY_PRIORITY = 60;
/** 29: defender HP hysteresis: joins a defense at >= 40% HP, an assigned defender stays down to 30%. */
export const TAM_LO_DEFEND_JOIN_HP_FRAC = 0.4;
export const TAM_LO_DEFEND_STAY_HP_FRAC = 0.3;

function findDefendCandidate(
  world: World,
  teamId: TeamId,
  allyFighters: readonly FighterState[],
  visibleEnemyHeroes: readonly FighterState[],
  visibleEnemyMinions: readonly MinionState[],
  allyStructs: readonly StructureState[],
  structLastDamagedTick: ReadonlyMap<number, number>,
  prevDefense: { readonly structId: number; readonly assignedIds: readonly number[] } | null = null,
): DefendThreatCandidate | null {
  let best: DefendThreatCandidate | null = null;

  for (let i = 0; i < allyStructs.length; i += 1) {
    const s = allyStructs[i]!;
    const threat = evaluateTamLoStructureThreat(world, s, visibleEnemyHeroes, visibleEnemyMinions, structLastDamagedTick);
    if (!threat.triggered) continue;
    const { basePriority, waveCap, enemiesNear15, nearestAttacker, wave, waveUrgent } = threat;
    const sticky = prevDefense !== null && prevDefense.structId === s.id;

    const priority =
      basePriority +
      enemiesNear15 * 10 +
      (1 - s.hp / Math.max(1, s.maxHp)) * 8 +
      Math.min(30, wave.weight * 1.5) +
      (waveUrgent ? 40 : 0) +
      (sticky ? TAM_LO_DEFEND_STICKY_PRIORITY : 0);
    let waveLane: TamLoLaneId | null = null;
    let waveLaneD = Infinity;
    for (let j = 0; j < visibleEnemyMinions.length; j += 1) {
      const m = visibleEnemyMinions[j]!;
      const d = hypot2(m.x - s.x, m.z - s.z);
      if (d < waveLaneD) {
        waveLaneD = d;
        waveLane = m.lane;
      }
    }
    const lane: TamLoLaneId =
      s.lane !== 'base'
        ? s.lane
        : nearestAttacker
          ? nearestLaneFallback(nearestAttacker.x, nearestAttacker.z)
          : (waveLane ?? 'mid');

    if (
      best === null ||
      priority > best.priority + 1e-6 ||
      (Math.abs(priority - best.priority) <= 1e-6 && s.id < best.structure.id)
    ) {
      const heroNeed = Math.min(4, enemiesNear15 + 1);
      const waveNeed = Math.min(
        waveCap,
        Math.ceil(wave.weight / TAM_LO_WAVE_WEIGHT_PER_DEFENDER) + (waveUrgent || s.structureKind !== 'tower' ? 1 : 0),
      );
      const needed = Math.max(1, heroNeed, wave.weight > 0 ? waveNeed : 0);
      // 29: defenders already sent to this structure stay on it (down to 30% HP) before anyone new is picked:
      // re-sorting by distance every replan swapped defenders mid-walk.
      const prevSet = sticky ? new Set(prevDefense!.assignedIds) : null;
      const eligible = allyFighters
        .filter((f) => {
          if (f.tier === 'human' || !isFighterActive(f)) return false;
          const hpFrac = f.hp / Math.max(1, f.maxHp);
          return hpFrac >= (prevSet?.has(f.id) ? TAM_LO_DEFEND_STAY_HP_FRAC : TAM_LO_DEFEND_JOIN_HP_FRAC);
        })
        .sort((a, b) => {
          const pa = prevSet?.has(a.id) ? 0 : 1;
          const pb = prevSet?.has(b.id) ? 0 : 1;
          if (pa !== pb) return pa - pb;
          const da = hypot2(a.x - s.x, a.z - s.z);
          const db = hypot2(b.x - s.x, b.z - s.z);
          if (Math.abs(da - db) > 1e-4) return da - db;
          return a.id - b.id;
        });
      const assignedIds = eligible.slice(0, needed).map((f) => f.id);
      if (assignedIds.length > 0) {
        best = { structure: s, lane, priority, enemiesNear15, assignedIds, waveWeight: wave.weight, waveTtdSec: wave.ttdSec };
      }
    }
  }
  return best;
}

interface PushCandidate {
  readonly lane: TamLoLaneId;
  readonly targetStruct: StructureState;
  readonly assignedIds: readonly number[];
  readonly rallyPoint: TamLoPoint;
  readonly reason: 'dead_window' | 'split_enemies' | 'counter_engage' | 'base_finish';
  readonly score: number;
}

function findPushCandidate(params: {
  readonly world: World;
  readonly teamId: TeamId;
  readonly enemyTeam: TeamId;
  readonly allyFighters: readonly FighterState[];
  readonly visibleEnemyHeroes: readonly FighterState[];
  readonly deadEnemyHeroes: readonly FighterState[];
  readonly totalEnemyHeroes: number;
  readonly prevLane: TamLoLaneId | null;
  readonly forceLane?: TamLoLaneId | null;
  readonly forceCounterEngage?: boolean;
}): PushCandidate | null {
  const {
    world,
    teamId,
    enemyTeam,
    allyFighters,
    visibleEnemyHeroes,
    deadEnemyHeroes,
    totalEnemyHeroes,
    prevLane,
    forceLane = null,
    forceCounterEngage = false,
  } = params;

  const eligible = allyFighters.filter(
    (f) => f.tier !== 'human' && isFighterActive(f) && f.hp / Math.max(1, f.maxHp) >= 0.4,
  );
  const minBots = forceCounterEngage ? 2 : 3;
  if (eligible.length < minBots) return null;

  const deadWith10s = deadEnemyHeroes.filter((e) => e.respawnTicks >= 10 * TAM_LO_TICKS_PER_REAL_SEC);
  const enemyFnt = TAM_LO_FOUNTAINS[enemyTeam];
  const minDeadRespawnSec =
    deadEnemyHeroes.length > 0
      ? Math.min(...deadEnemyHeroes.map((e) => e.respawnTicks / TAM_LO_TICKS_PER_REAL_SEC))
      : Infinity;

  const lanesToTry = forceLane ? [forceLane] : LANES;
  const barracksInfo = analyzeEnemyBarracksState(world, teamId);
  let best: PushCandidate | null = null;

  for (let i = 0; i < lanesToTry.length; i += 1) {
    const lane = lanesToTry[i]!;
    const targetStruct = pickNextPushStructure(world, enemyTeam, lane);
    if (!targetStruct) continue;

    // Require allied minions at/approaching the target tower within <= 8s (unless counter-engaging).
    const structProg = projectOntoTeamLane(targetStruct.x, targetStruct.z, teamId, lane).progress;
    const maxMinionLeadDist = 8 * TAM_LO_MINION_SPEED_PER_REAL_SEC + 2.0; // ~30.8 m
    let hasWave = false;
    for (let mIdx = 0; mIdx < world.minions.length; mIdx += 1) {
      const m = world.minions[mIdx]!;
      if (m.teamId !== teamId || !isMinionActive(m) || m.lane !== lane) continue;
      const d = hypot2(m.x - targetStruct.x, m.z - targetStruct.z);
      const mProg = projectOntoTeamLane(m.x, m.z, teamId, lane).progress;
      if (d <= maxMinionLeadDist || (mProg >= structProg - maxMinionLeadDist && mProg <= structProg + 22)) {
        hasWave = true;
        break;
      }
    }
    const baseFinishWave =
      barracksInfo.downCount >= 2 &&
      (targetStruct.structureKind === 'nexus' || targetStruct.structureKind === 'barracks') &&
      (barracksInfo.superMinionsAtBase >= 1 || barracksInfo.waveCountAtBase >= 4 || hasWave);
    if (!forceCounterEngage && !hasWave && !baseFinishWave) continue;

    let seenNear = 0;
    let seenHealthyNear = 0;
    let minFarDist = Infinity;
    let seenFarCount = 0;
    for (let eIdx = 0; eIdx < visibleEnemyHeroes.length; eIdx += 1) {
      const e = visibleEnemyHeroes[eIdx]!;
      const d = hypot2(e.x - targetStruct.x, e.z - targetStruct.z);
      if (d < 40.0) {
        seenNear += 1;
        if (e.hp / Math.max(1, e.maxHp) >= 0.45) seenHealthyNear += 1;
      } else {
        seenFarCount += 1;
        if (d < minFarDist) minFarDist = d;
      }
    }
    // 57: When >= 2 enemy barracks are down and our super-minion wave is crashing the base with >= 3 healthy bots,
    // allow a coordinated base_finish siege even if multiple enemies are defending inside their base.
    const canBaseFinish =
      baseFinishWave &&
      eligible.length >= 3 &&
      (deadEnemyHeroes.length >= 1 || eligible.length >= seenHealthyNear + 1 || (barracksInfo.downCount >= 3 && eligible.length >= seenHealthyNear));
    if (!forceCounterEngage && !canBaseFinish && seenNear > 1) continue;
    if (forceCounterEngage && seenHealthyNear >= 2) continue;

    let windowSec = 0;
    let reason: PushCandidate['reason'] | null = null;
    if (deadWith10s.length >= 2 && seenNear <= 1) {
      const enemyWalkSec = hypot2(targetStruct.x - enemyFnt.x, targetStruct.z - enemyFnt.z) / TAM_LO_HERO_BASE_SPEED_PER_REAL_SEC;
      windowSec = minDeadRespawnSec + enemyWalkSec;
      reason = 'dead_window';
    } else if (canBaseFinish) {
      windowSec = Infinity;
      reason = 'base_finish';
    } else if (
      seenFarCount >= 2 &&
      deadEnemyHeroes.length + seenFarCount >= Math.max(2, totalEnemyHeroes - 2) &&
      seenNear <= 1
    ) {
      windowSec = minFarDist / TAM_LO_HERO_BASE_SPEED_PER_REAL_SEC;
      reason = 'split_enemies';
    } else if (forceCounterEngage) {
      windowSec = Infinity;
      reason = 'counter_engage';
    }
    if (reason === null) continue;

    const sortedBots = eligible.slice().sort((a, b) => {
      const da = hypot2(a.x - targetStruct.x, a.z - targetStruct.z);
      const db = hypot2(b.x - targetStruct.x, b.z - targetStruct.z);
      if (Math.abs(da - db) > 1e-4) return da - db;
      return a.id - b.id;
    });

    const threeBots = sortedBots.slice(0, Math.min(3, sortedBots.length));
    const dps3 = estimateGroupStructureDps(world, threeBots, teamId, lane, targetStruct);
    const time3 = targetStruct.hp / Math.max(1, dps3);
    const wantFour =
      sortedBots.length >= 4 &&
      (reason === 'base_finish' || deadWith10s.length >= 3 || seenFarCount >= 3 || forceCounterEngage || time3 > windowSec * 0.85);
    const chosenBots = wantFour ? sortedBots.slice(0, 4) : threeBots;
    const totalDps = estimateGroupStructureDps(world, chosenBots, teamId, lane, targetStruct);
    const destroyTimeSec = targetStruct.hp / Math.max(1, totalDps);
    if (!forceCounterEngage && reason !== 'base_finish' && destroyTimeSec > windowSec) continue;

    const avgBotDist =
      chosenBots.reduce((acc, b) => acc + hypot2(b.x - targetStruct.x, b.z - targetStruct.z), 0) /
      Math.max(1, chosenBots.length);
    // 57: When 1 barracks is down, favour lanes with a living barracks instead of crowding the super-minion lane.
    const crossLaneBonus =
      barracksInfo.downCount === 1 && barracksInfo.aliveLanes.includes(lane) ? 18 : 0;
    const score =
      (reason === 'base_finish' ? 65 : reason === 'dead_window' ? 50 : 20) +
      crossLaneBonus +
      (prevLane === lane ? 25 : 0) +
      (hasWave ? 15 : 0) -
      destroyTimeSec -
      avgBotDist * 0.15;
    if (best === null || score > best.score + 1e-6) {
      best = {
        lane,
        targetStruct,
        assignedIds: chosenBots.map((b) => b.id),
        rallyPoint: computePushRallyPoint(world, teamId, lane, targetStruct),
        reason,
        score,
      };
    }
  }
  return best;
}

function computeLaneCover(params: {
  readonly world: World;
  readonly teamId: TeamId;
  readonly mode: TamLoTeamPlanMode;
  readonly assignedIds: readonly number[];
  readonly laneWaveEmptySince: Readonly<Record<TamLoLaneId, number>>;
  readonly allyFighters: readonly FighterState[];
  readonly allyStructs: readonly StructureState[];
}): { readonly fighterId: number; readonly lane: TamLoLaneId } | null {
  const { world, mode, assignedIds, laneWaveEmptySince, allyFighters, allyStructs } = params;
  if (mode === 'PUSH_TOWER' || mode === 'AMBUSH') return null;

  const now = world.tick;
  let coverLane: TamLoLaneId | null = null;
  let oldestSince = Infinity;
  for (let i = 0; i < LANES.length; i += 1) {
    const lane = LANES[i]!;
    const since = laneWaveEmptySince[lane];
    if (since >= 0 && now - since >= TAM_LO_WAVE_EMPTY_COVER_TICKS && since < oldestSince) {
      oldestSince = since;
      coverLane = lane;
    }
  }
  if (coverLane === null) return null;

  const tower =
    allyStructs.find((s) => s.lane === coverLane && s.tier === 'outer') ??
    allyStructs.find((s) => s.lane === coverLane && s.tier === 'inner');
  const tx = tower ? tower.x : TAM_LO_HOMES[params.teamId].x;
  const tz = tower ? tower.z : TAM_LO_HOMES[params.teamId].z;

  const eligible = allyFighters.filter(
    (f) => f.tier !== 'human' && isFighterActive(f) && f.hp / Math.max(1, f.maxHp) >= 0.4,
  );
  if (eligible.length === 0) return null;

  const assignedSet = new Set(assignedIds);
  const groupCandidates = assignedIds.length >= 2 ? eligible.filter((f) => assignedSet.has(f.id)) : [];
  const pool = groupCandidates.length > 0 ? groupCandidates : eligible;

  let best: FighterState | null = null;
  let bestVal = Infinity;
  for (let i = 0; i < pool.length; i += 1) {
    const f = pool[i]!;
    const val = f.level * 100 + f.inv.slots.length * 40 + computeCharacterBaseDpsV2(f.characterId, 12);
    if (
      best === null ||
      val < bestVal - 1e-6 ||
      (Math.abs(val - bestVal) <= 1e-6 &&
        hypot2(f.x - tx, f.z - tz) < hypot2(best.x - tx, best.z - tz) - 1e-4) ||
      (Math.abs(val - bestVal) <= 1e-6 &&
        Math.abs(hypot2(f.x - tx, f.z - tz) - hypot2(best.x - tx, best.z - tz)) <= 1e-4 &&
        f.id < best.id)
    ) {
      bestVal = val;
      best = f;
    }
  }
  return best ? { fighterId: best.id, lane: coverLane } : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// 19c: Coordinated Team Ambush ('AMBUSH') for Hard / SuperHard
// ---------------------------------------------------------------------------------------------------------------------

function isOwnHalfPoint(teamId: TeamId, x: number, z: number): boolean {
  return teamId === 0 ? x + z < -2 : x + z > 2;
}

function estimateBotTravelSpeedPerRealSec(world: World, f: FighterState): number {
  const facts = sharedFighterFacts(world, f);
  return facts === null ? computeTravelSpeed(world, f) : (facts.travelSpeed ??= computeTravelSpeed(world, f));
}

function computeTravelSpeed(world: World, f: FighterState): number {
  const def = getCharacter(f.characterId, world.config.balance, world.config.mode);
  const kcDef = getSkillFor(f, 'kinhCong');
  const kcReady =
    f.kinhCongTicks > 0 ||
    (def.skills.includes('kinhCong') && (f.cooldowns.kinhCong ?? 0) <= 60 && f.mp >= (kcDef?.mpCost ?? 0));
  const speedMult =
    (kcReady ? kinhCongSpeedMultOf(f) : 1.0) *
    (f.cuongKhiTicks > 0 ? CUONG_KHI_SPEED_MULT : 1) *
    tamLoItemSpeedMult(world, f);
  const speedPerTick = (f.moveSpeed * speedMult) / Math.max(1, world.config.tickRate);
  return Math.max(1.0, speedPerTick * TAM_LO_TICKS_PER_REAL_SEC);
}

function computeAmbushAdvantageScore(
  world: World,
  participants: readonly FighterState[],
  visibleEnemyHeroes: readonly FighterState[],
  refX: number,
  refZ: number,
): number {
  let allyPow = 0;
  for (let i = 0; i < participants.length; i += 1) {
    allyPow += normalizedHeroCombatPower(world, participants[i]!);
  }
  let enemyCount = 0;
  let enemyPow = 0;
  for (let i = 0; i < visibleEnemyHeroes.length; i += 1) {
    const e = visibleEnemyHeroes[i]!;
    if (hypot2(e.x - refX, e.z - refZ) <= 24.0) {
      enemyCount += 1;
      enemyPow += normalizedHeroCombatPower(world, e);
    }
  }
  if (enemyCount === 0) return 1.0;
  const powerRatio = allyPow / Math.max(0.08, enemyPow);
  const countDiff = participants.length - enemyCount;
  return powerRatio - 1.0 + countDiff * 0.45;
}

function isParticipantInSurviveForTeamPlan(
  world: World,
  p: FighterState | undefined,
  visibleEnemyHeroes: readonly FighterState[],
): boolean {
  if (!p || !isFighterActive(p) || p.recallTicks > 0) return true;
  const hpFrac = p.hp / Math.max(1, p.maxHp);
  if (hpFrac < 0.45) return true;
  const pAdv = computeTamLoHardAdvantage({
    self: p,
    world,
    visibleEnemies: visibleEnemyHeroes,
    target: null,
  });
  if (pAdv.nearUnsafeEnemyTower) return true;
  if (pAdv.advantage <= -0.25) return true;
  if (hpFrac <= 0.30 && visibleEnemyHeroes.some((e) => hypot2(e.x - p.x, e.z - p.z) <= 16.0)) return true;
  for (let i = 0; i < visibleEnemyHeroes.length; i += 1) {
    const e = visibleEnemyHeroes[i]!;
    if (e.targetId !== p.id) continue;
    const eRange = enemyNavThreatRange(world, e);
    if (hypot2(e.x - p.x, e.z - p.z) <= eRange + 2.0) {
      const aAdv = computeTamLoHardAdvantage({ self: p, world, visibleEnemies: visibleEnemyHeroes, target: e });
      if (aAdv.advantage <= -0.10) return true;
    }
  }
  return false;
}

function pickAmbushSpotForEnemy(
  world: World,
  teamId: TeamId,
  enemy: FighterState,
  lane: TamLoLaneId,
  visibleEnemyMinions: readonly MinionState[],
): { readonly spot: TamLoPoint; readonly spotBushId: number } | null {
  const enemyHome = TAM_LO_HOMES[enemyTeamOf(teamId)];
  const toEHomeX = enemyHome.x - enemy.x;
  const toEHomeZ = enemyHome.z - enemy.z;
  const toEHomeLen = hypot2(toEHomeX, toEHomeZ) || 1;
  const bx = toEHomeX / toEHomeLen;
  const bz = toEHomeZ / toEHomeLen;

  const isSpotSafeFromTowers = (px: number, pz: number): boolean => {
    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (s.teamId === teamId || !isStructureActive(s) || s.structureKind !== 'tower') continue;
      if (hypot2(px - s.x, pz - s.z) <= towerDangerRadius(s) + 1.0) return false;
    }
    return !isInEnemyCore(px, pz, teamId);
  };

  let bestSpot: TamLoPoint | null = null;
  let bestBushId = -1;
  let bestScore = -Infinity;

  // 1. Prefer stealth bushes near enemy (<= 18m), flanking or behind enemy retreat vector
  for (let i = 0; i < BUSH_META.length; i += 1) {
    const bm = BUSH_META[i]!;
    const d = hypot2(bm.cx - enemy.x, bm.cz - enemy.z);
    if (d > 18.0 || d < 2.2) continue;
    if (!isTamLoBodyClearAt(bm.cx, bm.cz, TAM_LO_BODY_RADIUS) || !isSpotSafeFromTowers(bm.cx, bm.cz)) continue;
    const behindDot = ((bm.cx - enemy.x) * bx + (bm.cz - enemy.z) * bz) / Math.max(0.1, d);
    const minionNear = visibleEnemyMinions.some((m) => hypot2(m.x - bm.cx, m.z - bm.cz) <= 6.5);
    const ownSide = isOwnHalfPoint(teamId, bm.cx, bm.cz);
    let score = 20.0;
    if (behindDot >= 0.15) score += 10.0;
    else if (behindDot >= -0.35) score += 5.0; // flank
    if (ownSide) score += 6.0;
    if (d >= 4.5 && d <= 12.5) score += 6.0;
    else score -= Math.abs(d - 8.5) * 0.6;
    if (minionNear) score -= 9.0;
    if (bm.nearestLane === lane) score += 2.0;
    if (score > bestScore + 1e-6) {
      bestScore = score;
      bestSpot = { x: bm.cx, z: bm.cz };
      bestBushId = bm.id;
    }
  }

  if (bestSpot !== null) {
    return { spot: bestSpot, spotBushId: bestBushId };
  }

  // 2. Fallback: own-jungle grass flank point near enemy (off lane center)
  if (isOwnHalfPoint(teamId, enemy.x, enemy.z) || nearestLaneFallback(enemy.x, enemy.z) === lane) {
    for (let r = 8; r <= 12; r += 4) {
      for (let k = 0; k < 8; k += 1) {
        const ang = (k / 8) * Math.PI * 2;
        const px = enemy.x + Math.cos(ang) * r;
        const pz = enemy.z + Math.sin(ang) * r;
        if (!isOwnHalfPoint(teamId, px, pz)) continue;
        if (tamLoCellAt(px, pz) !== TAM_LO_CELL_GRASS) continue;
        if (!isTamLoBodyClearAt(px, pz, TAM_LO_BODY_RADIUS) || !isSpotSafeFromTowers(px, pz)) continue;
        const behindDot = ((px - enemy.x) * bx + (pz - enemy.z) * bz) / r;
        const laneDist = nearestPointOnLane(px, pz, lane).dist;
        const score = 8.0 + behindDot * 6.0 + (laneDist >= 7.0 ? 4.0 : 0) - r * 0.25;
        if (score > bestScore + 1e-6) {
          bestScore = score;
          bestSpot = { x: px, z: pz };
          bestBushId = -1;
        }
      }
    }
  }

  return bestSpot !== null ? { spot: bestSpot, spotBushId: bestBushId } : null;
}

function evaluateActiveAmbushPlan(params: {
  readonly world: World;
  readonly teamId: TeamId;
  readonly now: number;
  readonly enteredTick: number;
  readonly prevAmbush: TamLoAmbushPlan;
  readonly visibleEnemyHeroes: readonly FighterState[];
}): { readonly status: 'active' | 'spring_now'; readonly ambush: TamLoAmbushPlan } | { readonly status: 'cancel'; readonly reason: string } {
  const { world, teamId, now, enteredTick, prevAmbush, visibleEnemyHeroes } = params;
  const target = findFighterFast(world.fighters, prevAmbush.targetId);
  if (!target || !isFighterActive(target)) {
    return { status: 'cancel', reason: 'target_dead' };
  }

  const visTarget = visibleEnemyHeroes.find((e) => e.id === prevAmbush.targetId);
  const targetPos = visTarget ? { x: visTarget.x, z: visTarget.z } : prevAmbush.targetLastPos;
  const targetLastSeenTick = visTarget ? now : prevAmbush.targetLastSeenTick;
  if (now - targetLastSeenTick > 120) {
    return { status: 'cancel', reason: 'target_lost' };
  }

  if (prevAmbush.stage === 'setup' && now - enteredTick > TAM_LO_AMBUSH_SETUP_TIMEOUT_TICKS) {
    return { status: 'cancel', reason: 'ambush_timeout_12s' };
  }

  // Enemy retreated to living enemy tower / core or left ambush zone
  if (isInEnemyCore(targetPos.x, targetPos.z, teamId)) {
    return { status: 'cancel', reason: 'target_tower' };
  }
  for (let i = 0; i < world.structures.length; i += 1) {
    const s = world.structures[i]!;
    if (s.teamId === teamId || !isStructureActive(s) || s.structureKind !== 'tower') continue;
    if (hypot2(targetPos.x - s.x, targetPos.z - s.z) <= towerDangerRadius(s) + 2.0) {
      return { status: 'cancel', reason: 'target_tower' };
    }
  }

  const bait = findFighterFast(world.fighters, prevAmbush.baitId);
  const curProg = projectOntoTeamLane(targetPos.x, targetPos.z, teamId, prevAmbush.lane).progress;
  const targetMinProg = Math.min(prevAmbush.targetMinProg, curProg);
  const dTargetSpot = hypot2(targetPos.x - prevAmbush.spot.x, targetPos.z - prevAmbush.spot.z);
  const retreatedMeters = curProg - targetMinProg;
  if (dTargetSpot > 22.0) {
    return { status: 'cancel', reason: 'target_left_zone' };
  }
  if (
    retreatedMeters >= 4.2 &&
    (!bait || hypot2(targetPos.x - bait.x, targetPos.z - bait.z) > 8.5 || prevAmbush.stage === 'setup')
  ) {
    return { status: 'cancel', reason: 'target_retreated_tower' };
  }

  // Check participant survival & advantage
  const participants: FighterState[] = [];
  if (isParticipantInSurviveForTeamPlan(world, bait, visibleEnemyHeroes)) {
    return { status: 'cancel', reason: 'participant_survive' };
  }
  participants.push(bait!);

  const ambushers: FighterState[] = [];
  for (let i = 0; i < prevAmbush.ambusherIds.length; i += 1) {
    const amb = findFighterFast(world.fighters, prevAmbush.ambusherIds[i]!);
    if (isParticipantInSurviveForTeamPlan(world, amb, visibleEnemyHeroes)) {
      return { status: 'cancel', reason: 'participant_survive' };
    }
    participants.push(amb!);
    ambushers.push(amb!);
  }

  const adv = computeAmbushAdvantageScore(world, participants, visibleEnemyHeroes, targetPos.x, targetPos.z);
  if (adv < 0.10) {
    return { status: 'cancel', reason: 'enemy_reinforcement' };
  }

  if (prevAmbush.stage === 'spring') {
    if (prevAmbush.springTick >= 0 && now - prevAmbush.springTick > 6 * TAM_LO_TICKS_PER_REAL_SEC) {
      return { status: 'cancel', reason: 'ambush_spring_done' };
    }
    return {
      status: 'active',
      ambush: {
        ...prevAmbush,
        targetLastSeenTick,
        targetLastPos: targetPos,
        targetMinProg,
      },
    };
  }

  // Stage === 'setup': test transition to 'spring'
  let allAtSpot = true;
  let maxAmbTargetDist = 0;
  let minAmbTargetDist = Infinity;
  for (let i = 0; i < ambushers.length; i += 1) {
    const amb = ambushers[i]!;
    const dSpot = hypot2(amb.x - prevAmbush.spot.x, amb.z - prevAmbush.spot.z);
    const inSpotBush = prevAmbush.spotBushId >= 0 && getTamLoBushIndex(amb.x, amb.z) === prevAmbush.spotBushId;
    if (dSpot > 2.6 && !inSpotBush) allAtSpot = false;
    const dT = hypot2(amb.x - targetPos.x, amb.z - targetPos.z);
    if (dT > maxAmbTargetDist) maxAmbTargetDist = dT;
    if (dT < minAmbTargetDist) minAmbTargetDist = dT;
  }
  const baitDist = hypot2(bait!.x - targetPos.x, bait!.z - targetPos.z);
  const setupElapsed = now - enteredTick;

  // 21d: the target already on top of the group (>= 2 participants within 9m) or hitting one of them -> strike now.
  let inContact = 0;
  for (let i = 0; i < participants.length; i += 1) {
    const p = participants[i]!;
    if (hypot2(p.x - targetPos.x, p.z - targetPos.z) <= TAM_LO_GROUP_CONTACT_RADIUS_M) inContact += 1;
  }
  const targetHitsParticipant =
    visTarget !== undefined &&
    participants.some((p) => (visTarget.targetId === p.id || visTarget.cast?.targetId === p.id) && hypot2(p.x - visTarget.x, p.z - visTarget.z) <= 9.0);
  const allReadyStrike =
    (allAtSpot &&
      baitDist <= 14.0 &&
      // 100: a target that will not walk any closer is jumped anyway after 3s, instead of both of us watching it for 12s
      dTargetSpot <= (setupElapsed >= TAM_LO_AMBUSH_PATIENCE_TICKS ? 17.0 : setupElapsed >= 96 ? 12.5 : 10.5)) || inContact >= 2 || targetHitsParticipant;
  const walkedIntoZone = dTargetSpot <= 7.2 && maxAmbTargetDist <= 10.5 && baitDist <= 14.0;
  void minAmbTargetDist;

  if (allReadyStrike || walkedIntoZone) {
    return {
      status: 'spring_now',
      ambush: {
        ...prevAmbush,
        stage: 'spring',
        springTick: now,
        targetLastSeenTick,
        targetLastPos: targetPos,
        targetMinProg,
      },
    };
  }

  return {
    status: 'active',
    ambush: {
      ...prevAmbush,
      targetLastSeenTick,
      targetLastPos: targetPos,
      targetMinProg,
    },
  };
}

function findAmbushCandidate(params: {
  readonly world: World;
  readonly teamId: TeamId;
  readonly now: number;
  readonly allyFighters: readonly FighterState[];
  readonly visibleEnemyHeroes: readonly FighterState[];
  readonly visibleEnemyMinions: readonly MinionState[];
  readonly cooldownUntil: ReadonlyMap<number, number>;
}): {
  readonly lane: TamLoLaneId;
  readonly ambush: TamLoAmbushPlan;
  readonly assignedIds: readonly number[];
  readonly score: number;
} | null {
  const { world, teamId, now, allyFighters, visibleEnemyHeroes, visibleEnemyMinions, cooldownUntil } = params;
  const freeBots = allyFighters.filter(
    (f) =>
      f.tier !== 'human' &&
      isFighterActive(f) &&
      f.recallTicks === 0 &&
      f.hp / Math.max(1, f.maxHp) >= 0.55 &&
      !isInEnemyCore(f.x, f.z, teamId),
  );
  if (freeBots.length < 2) return null;

  let best: {
    readonly lane: TamLoLaneId;
    readonly ambush: TamLoAmbushPlan;
    readonly assignedIds: readonly number[];
    readonly score: number;
  } | null = null;

  for (let ei = 0; ei < visibleEnemyHeroes.length; ei += 1) {
    const e = visibleEnemyHeroes[ei]!;
    if ((cooldownUntil.get(e.id) ?? -1) > now) continue;
    if (isInEnemyCore(e.x, e.z, teamId)) continue;

    let insideEnemyTower = false;
    for (let si = 0; si < world.structures.length; si += 1) {
      const s = world.structures[si]!;
      if (s.teamId === teamId || !isStructureActive(s) || s.structureKind !== 'tower') continue;
      if (hypot2(e.x - s.x, e.z - s.z) <= towerDangerRadius(s) + 1.0) {
        insideEnemyTower = true;
        break;
      }
    }
    if (insideEnemyTower) continue;

    // Lone check: no second visible enemy within 24m
    let enemiesNearTarget = 0;
    for (let oj = 0; oj < visibleEnemyHeroes.length; oj += 1) {
      const o = visibleEnemyHeroes[oj]!;
      if (hypot2(o.x - e.x, o.z - e.z) <= 24.0) enemiesNearTarget += 1;
    }
    if (enemiesNearTarget > 1) continue;
    // 21d: two or more of our bots already in contact (<= 9m) -> just fight it now, no sneaking off to a bush.
    let botsInContact = 0;
    for (let bj = 0; bj < freeBots.length; bj += 1) {
      if (hypot2(freeBots[bj]!.x - e.x, freeBots[bj]!.z - e.z) <= TAM_LO_GROUP_CONTACT_RADIUS_M) botsInContact += 1;
    }
    if (botsInContact >= 2) continue;

    const eLane = nearestLaneFallback(e.x, e.z);
    const eProj = projectOntoTeamLane(e.x, e.z, teamId, eLane);
    const eHpFrac = (e.hp + e.shield) / Math.max(1, e.maxHp);
    const deepPush = eProj.distToLane <= 18.0 && eProj.progress / Math.max(1, eProj.totalLen) <= 0.56;
    const inOwnJungleSide = isOwnHalfPoint(teamId, e.x, e.z) && hypot2(e.x, e.z) <= 68.0;
    if (eHpFrac > 0.70 && !deepPush && !inOwnJungleSide) continue;

    const spotInfo = pickAmbushSpotForEnemy(world, teamId, e, eLane, visibleEnemyMinions);
    if (!spotInfo) continue;

    const nearBots = freeBots.filter(
      (b) =>
        hypot2(b.x - e.x, b.z - e.z) <= TAM_LO_AMBUSH_MAX_DIST_M &&
        hypot2(b.x - spotInfo.spot.x, b.z - spotInfo.spot.z) <= TAM_LO_AMBUSH_MAX_DIST_M &&
        !isParticipantInSurviveForTeamPlan(world, b, visibleEnemyHeroes),
    );
    if (nearBots.length < 2) continue;

    // Pick Mồi: free bot already on/closest to eLane & enemy
    const bait = nearBots
      .slice()
      .sort((a, b) => {
        const aProj = projectOntoTeamLane(a.x, a.z, teamId, eLane);
        const bProj = projectOntoTeamLane(b.x, b.z, teamId, eLane);
        const aScore = (aProj.distToLane <= 14.0 ? 0 : 12) + hypot2(a.x - e.x, a.z - e.z);
        const bScore = (bProj.distToLane <= 14.0 ? 0 : 12) + hypot2(b.x - e.x, b.z - e.z);
        if (Math.abs(aScore - bScore) > 1e-4) return aScore - bScore;
        return a.id - b.id;
      })[0]!;

    // Pick 1-2 Phục bots that reach ambush spot within <= 8s along stealth route
    const enemyThreat: TamLoNavEnemyThreat = {
      id: e.id,
      x: e.x,
      z: e.z,
      range: enemyNavThreatRange(world, e),
    };
    const remSorted = nearBots
      .filter((b) => b.id !== bait.id)
      .sort((a, b) => {
        const da = hypot2(a.x - spotInfo.spot.x, a.z - spotInfo.spot.z);
        const db = hypot2(b.x - spotInfo.spot.x, b.z - spotInfo.spot.z);
        if (Math.abs(da - db) > 1e-4) return da - db;
        return a.id - b.id;
      });

    const ambushers: FighterState[] = [];
    for (let ai = 0; ai < remSorted.length && ambushers.length < 2; ai += 1) {
      const cand = remSorted[ai]!;
      const nav = planTamLoSafeNavRoute(world, teamId, cand.x, cand.z, spotInfo.spot.x, spotInfo.spot.z, {
        preferStealth: true,
        enemySideStealth: true,
        forbidAllBushes: false,
        allowedBushId: spotInfo.spotBushId >= 0 ? spotInfo.spotBushId : null,
        enemies: [enemyThreat],
      });
      if (nav.usedFallback) continue;
      const spd = estimateBotTravelSpeedPerRealSec(world, cand);
      const etaSec = nav.totalLength / spd;
      if (etaSec <= TAM_LO_AMBUSH_MAX_ETA_SEC) {
        ambushers.push(cand);
      }
    }
    if (ambushers.length === 0) continue;

    const participants = [bait, ...ambushers];
    const adv = computeAmbushAdvantageScore(world, participants, visibleEnemyHeroes, e.x, e.z);
    if (adv < 0.10) continue;

    const score =
      (1 - eHpFrac) * 40 +
      (deepPush ? 20 : 0) +
      (spotInfo.spotBushId >= 0 ? 12 : 4) +
      ambushers.length * 8 -
      hypot2(ambushers[0]!.x - spotInfo.spot.x, ambushers[0]!.z - spotInfo.spot.z) * 0.4;

    if (best === null || score > best.score + 1e-6) {
      const assignedIds = participants.map((p) => p.id);
      best = {
        lane: eLane,
        assignedIds,
        score,
        ambush: {
          targetId: e.id,
          lane: eLane,
          spot: spotInfo.spot,
          spotBushId: spotInfo.spotBushId,
          baitId: bait.id,
          ambusherIds: ambushers.map((a) => a.id),
          stage: 'setup',
          springTick: -1,
          targetLastSeenTick: now,
          targetLastPos: { x: e.x, z: e.z },
          targetMinProg: eProj.progress,
        },
      };
    }
  }

  return best;
}

/**
 * 16ar Part A: shared, deterministic team-level macro planner.
 * Computes the identical plan for every bot on `teamId` using strictly team-visible `world` info
 * (plus dead enemy respawn timers). Updates on ~48-tick (1s) cadence and holds >= 384 ticks (8s) unless
 * interrupted by a major event (defense emergency, counter-engage, push window closure, tower fall, or ambush cancel).
 */
export function evaluateTamLoTeamPlan(params: TamLoTeamPlanParams): TamLoTeamPlannerState {
  const batch = aiBatchId(params.world);
  if (batch === 0) return computeTamLoTeamPlan(params, observeTamLoTeam(params.world, teamOfPlan(params)));
  const teamId = teamOfPlan(params);
  const shared = sharedTeamObs(params.world, teamId, batch);
  const prevState = params.prevState ?? null;
  for (let i = 0; i < shared.plans.length; i += 1) {
    const p = shared.plans[i]!;
    if (
      p.prevState === prevState &&
      p.updateIntervalTicks === params.updateIntervalTicks &&
      p.minHoldTicks === params.minHoldTicks &&
      p.allowAmbush === params.allowAmbush
    ) {
      return p.state;
    }
  }
  const state = computeTamLoTeamPlan(params, shared);
  shared.plans.push({
    prevState,
    updateIntervalTicks: params.updateIntervalTicks,
    minHoldTicks: params.minHoldTicks,
    allowAmbush: params.allowAmbush,
    state,
  });
  return state;
}

/** What one team can see and own this tick (id order for fighters, world order for the rest). */
interface TamLoTeamObs {
  readonly allyFighters: readonly FighterState[];
  readonly visibleEnemyHeroes: readonly FighterState[];
  readonly deadEnemyHeroes: readonly FighterState[];
  readonly totalEnemyHeroes: number;
  readonly visibleEnemyMinions: readonly MinionState[];
  readonly allyStructs: readonly StructureState[];
}

interface TamLoSharedTeamObs extends TamLoTeamObs {
  /** Team plans already worked out this tick: bots with the same planner state get the same next one. */
  readonly plans: {
    readonly prevState: TamLoTeamPlannerState | null;
    readonly updateIntervalTicks: number | undefined;
    readonly minHoldTicks: number | undefined;
    readonly allowAmbush: boolean | undefined;
    readonly state: TamLoTeamPlannerState;
  }[];
}

function teamOfPlan(params: TamLoTeamPlanParams): TeamId {
  return typeof params.selfOrTeam === 'number' ? params.selfOrTeam : params.selfOrTeam.teamId;
}

function observeTamLoTeam(world: World, teamId: TeamId): TamLoSharedTeamObs {
  const byId = (a: FighterState, b: FighterState): number => a.id - b.id;
  const allyFighters: FighterState[] = [];
  const visibleEnemyHeroes: FighterState[] = [];
  const deadEnemyHeroes: FighterState[] = [];
  let totalEnemyHeroes = 0;
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (f.teamId === teamId) {
      allyFighters.push(f);
      continue;
    }
    totalEnemyHeroes += 1;
    if (!isFighterActive(f)) deadEnemyHeroes.push(f);
    else if (isActorVisibleToTeam(world, f, teamId)) visibleEnemyHeroes.push(f);
  }
  const visibleEnemyMinions: MinionState[] = [];
  for (let i = 0; i < world.minions.length; i += 1) {
    const m = world.minions[i]!;
    if (m.teamId !== teamId && isMinionActive(m) && isActorVisibleToTeam(world, m, teamId)) visibleEnemyMinions.push(m);
  }
  const allyStructs: StructureState[] = [];
  for (let i = 0; i < world.structures.length; i += 1) {
    const s = world.structures[i]!;
    if (s.teamId === teamId && isStructureActive(s)) allyStructs.push(s);
  }
  return {
    allyFighters: allyFighters.sort(byId),
    visibleEnemyHeroes: visibleEnemyHeroes.sort(byId),
    deadEnemyHeroes: deadEnemyHeroes.sort(byId),
    totalEnemyHeroes,
    visibleEnemyMinions,
    allyStructs,
    plans: [],
  };
}

const sharedObsBatch = [0, 0];
const sharedObs: (TamLoSharedTeamObs | null)[] = [null, null];

function sharedTeamObs(world: World, teamId: TeamId, batch: number): TamLoSharedTeamObs {
  const have = sharedObs[teamId];
  if (have && sharedObsBatch[teamId] === batch) return have;
  const obs = observeTamLoTeam(world, teamId);
  sharedObs[teamId] = obs;
  sharedObsBatch[teamId] = batch;
  return obs;
}

interface TamLoTeamPlanParams {
  readonly world: World;
  readonly selfOrTeam: FighterState | TeamId;
  readonly prevState?: TamLoTeamPlannerState | null;
  readonly updateIntervalTicks?: number;
  readonly minHoldTicks?: number;
  readonly allowAmbush?: boolean;
}

function computeTamLoTeamPlan(params: TamLoTeamPlanParams, obs: TamLoTeamObs): TamLoTeamPlannerState {
  const { world, prevState = null, allowAmbush = true } = params;
  const updateInterval = params.updateIntervalTicks ?? TAM_LO_PLAN_UPDATE_DEFAULT;
  const minHold = params.minHoldTicks ?? TAM_LO_PLAN_MIN_HOLD_DEFAULT;
  const teamId = teamOfPlan(params);
  const enemyTeam: TeamId = teamId === 0 ? 1 : 0;
  const now = world.tick;
  const elapsed = world.tamLo?.elapsedTicks ?? now;

  const { allyFighters, visibleEnemyHeroes, deadEnemyHeroes, totalEnemyHeroes, visibleEnemyMinions, allyStructs } = obs;

  const nextAmbushCooldowns = new Map<number, number>();
  if (prevState?.ambushCooldownUntil) {
    for (const [eid, until] of prevState.ambushCooldownUntil) {
      if (until > now) nextAmbushCooldowns.set(eid, until);
    }
  }

  // Track structure HP drops (for detecting attacks identically across teammates)
  const nextPrevStructHp = new Map<number, number>();
  const nextDamagedTick = new Map<number, number>();
  for (let i = 0; i < allyStructs.length; i += 1) {
    const s = allyStructs[i]!;
    const oldHp = prevState?.prevStructHp.get(s.id);
    const prevDmgTick = prevState?.structLastDamagedTick.get(s.id);
    if (oldHp !== undefined && s.hp < oldHp) {
      nextDamagedTick.set(s.id, now);
    } else if (prevDmgTick !== undefined && now - prevDmgTick <= 96) {
      nextDamagedTick.set(s.id, prevDmgTick);
    }
    nextPrevStructHp.set(s.id, s.hp);
  }

  // Track continuous 20s empty-lane enemy waves at outermost allied towers
  const nextWaveSince: Record<TamLoLaneId, number> = { top: -1, mid: -1, bot: -1 };
  for (let i = 0; i < LANES.length; i += 1) {
    const lane = LANES[i]!;
    const tower =
      allyStructs.find((s) => s.lane === lane && s.tier === 'outer') ??
      allyStructs.find((s) => s.lane === lane && s.tier === 'inner');
    if (!tower) continue;
    const hasEnemyWave = visibleEnemyMinions.some(
      (m) => m.lane === lane && hypot2(m.x - tower.x, m.z - tower.z) <= 16.0,
    );
    const hasAllyHero = allyFighters.some(
      (f) => isFighterActive(f) && hypot2(f.x - tower.x, f.z - tower.z) <= 24.0,
    );
    if (hasEnemyWave && !hasAllyHero) {
      const prevSince = prevState?.laneWaveEmptySince[lane] ?? -1;
      nextWaveSince[lane] = prevSince >= 0 ? prevSince : now;
    }
  }

  // Track visible enemies involved in an active DEFEND_LANE fight (for COUNTER_ENGAGE)
  const prevPlan = prevState?.plan ?? null;
  let nextDefEnemyIds: number[] = [];
  const nextDefEnemyLastHp = new Map<number, number>();
  let nextDefLane: TamLoLaneId | null = null;
  let nextDefStructId: number | null = null;

  if (prevPlan?.mode === 'DEFEND_LANE' && prevState?.defenseStructId !== null) {
    nextDefLane = prevPlan.lane;
    nextDefStructId = prevState?.defenseStructId ?? prevPlan.targetStructureId;
    const defStruct = world.structures.find((s) => s.id === nextDefStructId);
    const seenSet = new Set<number>(prevState?.defenseEnemyIds ?? []);
    if (prevState?.defenseEnemyLastHp) {
      for (const [id, hpFrac] of prevState.defenseEnemyLastHp) nextDefEnemyLastHp.set(id, hpFrac);
    }
    if (defStruct) {
      for (let i = 0; i < visibleEnemyHeroes.length; i += 1) {
        const e = visibleEnemyHeroes[i]!;
        if (hypot2(e.x - defStruct.x, e.z - defStruct.z) <= 22.0 || e.targetId === defStruct.id) {
          seenSet.add(e.id);
          nextDefEnemyLastHp.set(e.id, (e.hp + e.shield) / Math.max(1, e.maxHp));
        }
      }
    }
    nextDefEnemyIds = [...seenSet].sort((a, b) => a - b);
  }

  // Check COUNTER_ENGAGE trigger when finishing a DEFEND_LANE fight
  let counterEngagePush: PushCandidate | null = null;
  if (prevPlan?.mode === 'DEFEND_LANE' && nextDefLane !== null && nextDefStructId !== null && nextDefEnemyIds.length > 0) {
    const defStruct = world.structures.find((s) => s.id === nextDefStructId);
    if (defStruct) {
      const healthyNear = visibleEnemyHeroes.filter(
        (e) => hypot2(e.x - defStruct.x, e.z - defStruct.z) <= 18.0 && e.hp / Math.max(1, e.maxHp) > 0.4,
      ).length;
      let deadFromFight = 0;
      let retreatedLow = 0;
      for (let i = 0; i < nextDefEnemyIds.length; i += 1) {
        const eid = nextDefEnemyIds[i]!;
        const f = findFighterFast(world.fighters, eid);
        if (!f || !isFighterActive(f)) {
          deadFromFight += 1;
        } else {
          const vis = visibleEnemyHeroes.find((e) => e.id === eid);
          if (vis) {
            if (hypot2(vis.x - defStruct.x, vis.z - defStruct.z) > 16.0 && vis.hp / Math.max(1, vis.maxHp) <= 0.4) {
              retreatedLow += 1;
            }
          } else if ((nextDefEnemyLastHp.get(eid) ?? 1) <= 0.4) {
            retreatedLow += 1;
          }
        }
      }
      if (healthyNear === 0 && (deadFromFight >= 2 || retreatedLow >= 1 || (deadEnemyHeroes.length >= 2 && deadFromFight >= 1))) {
        let sumHp = 0;
        let sumMaxHp = 0;
        const assignedSet = new Set(prevPlan.assignedIds);
        for (let i = 0; i < allyFighters.length; i += 1) {
          const a = allyFighters[i]!;
          if (!isFighterActive(a)) continue;
          if (hypot2(a.x - defStruct.x, a.z - defStruct.z) <= 26.0 || assignedSet.has(a.id)) {
            sumHp += a.hp;
            sumMaxHp += a.maxHp;
          }
        }
        if (sumMaxHp > 0 && sumHp / sumMaxHp >= 0.6) {
          counterEngagePush = findPushCandidate({
            world,
            teamId,
            enemyTeam,
            allyFighters,
            visibleEnemyHeroes,
            deadEnemyHeroes,
            totalEnemyHeroes,
            prevLane: nextDefLane,
            forceLane: nextDefLane,
            forceCounterEngage: true,
          });
        }
      }
    }
  }

  const defendCandidate = findDefendCandidate(
    world,
    teamId,
    allyFighters,
    visibleEnemyHeroes,
    visibleEnemyMinions,
    allyStructs,
    nextDamagedTick,
    prevPlan?.mode === 'DEFEND_LANE' && prevPlan.targetStructureId !== null
      ? { structId: prevPlan.targetStructureId, assignedIds: prevPlan.assignedIds }
      : null,
  );

  // 29: a counter-push only starts once the defended structure is no longer threatened. Otherwise the plan swapped
  // DEFEND_LANE -> PUSH_TOWER (enemy hero died) -> DEFEND_LANE (wave still on the base = major interrupt) every tick.
  if (counterEngagePush !== null && defendCandidate !== null) counterEngagePush = null;

  // Determine whether a major interrupt ("biến lớn") overrides cadence / 8s hold
  let majorInterrupt = prevPlan === null || counterEngagePush !== null;
  if (!majorInterrupt && prevPlan !== null) {
    if (defendCandidate !== null) {
      const urgentBase = defendCandidate.structure.structureKind !== 'tower';
      if (prevPlan.mode === 'SPLIT' || prevPlan.mode === 'GROUP_8MIN') {
        majorInterrupt = true;
      } else if (prevPlan.mode === 'DEFEND_LANE') {
        if (defendCandidate.structure.id !== prevPlan.targetStructureId && urgentBase) {
          majorInterrupt = true;
        }
      } else if (prevPlan.mode === 'PUSH_TOWER') {
        if (urgentBase || defendCandidate.lane !== prevPlan.lane) {
          majorInterrupt = true;
        }
      }
    }
    if (!majorInterrupt && prevPlan.mode === 'DEFEND_LANE') {
      const defStruct = prevPlan.targetStructureId !== null ? world.structures.find((s) => s.id === prevPlan.targetStructureId) : undefined;
      if (!defStruct || !isStructureActive(defStruct)) {
        majorInterrupt = true;
      } else if (
        defendCandidate !== null &&
        defendCandidate.structure.id === defStruct.id &&
        defendCandidate.assignedIds.length > prevPlan.assignedIds.length
      ) {
        majorInterrupt = true; // 18d: the wave grew, call more defenders now
      } else if (defendCandidate === null && prevPlan.reason === 'defend_wave') {
        // 18d: a minion-only defense ends as soon as the wave is cleared (no camping at base)
        const waveLeft = visibleEnemyMinions.some((m) => hypot2(m.x - defStruct.x, m.z - defStruct.z) <= 16.0);
        const heroNear = visibleEnemyHeroes.some((e) => hypot2(e.x - defStruct.x, e.z - defStruct.z) <= 22.0);
        if (!waveLeft && !heroNear) majorInterrupt = true;
      }
    }
    if (!majorInterrupt && prevPlan.mode === 'PUSH_TOWER') {
      const targetStruct =
        prevPlan.targetStructureId !== null ? world.structures.find((s) => s.id === prevPlan.targetStructureId) : undefined;
      if (!targetStruct || !isStructureActive(targetStruct)) {
        majorInterrupt = true;
      } else {
        let nearAll = 0;
        let nearHealthy = 0;
        let farCount = 0;
        for (let i = 0; i < visibleEnemyHeroes.length; i += 1) {
          const e = visibleEnemyHeroes[i]!;
          const d = hypot2(e.x - targetStruct.x, e.z - targetStruct.z);
          if (d < 40.0) {
            nearAll += 1;
            if (e.hp / Math.max(1, e.maxHp) >= 0.45) nearHealthy += 1;
          } else {
            farCount += 1;
          }
        }
        const splitStillOpen =
          farCount >= 2 &&
          deadEnemyHeroes.length + farCount >= Math.max(2, totalEnemyHeroes - 2) &&
          nearAll <= 1;
        const deadWith3s = deadEnemyHeroes.filter((e) => e.respawnTicks >= 3 * TAM_LO_TICKS_PER_REAL_SEC).length;
        if (prevPlan.reason === 'counter_engage') {
          if (nearHealthy >= 2) majorInterrupt = true;
        } else if (prevPlan.reason === 'dead_window') {
          if (nearAll >= 2 || (deadWith3s < 2 && !splitStillOpen)) majorInterrupt = true;
        } else if (prevPlan.reason === 'split_enemies') {
          if (nearAll >= 2 || !splitStillOpen) majorInterrupt = true;
        }
      }
    }
    if (!majorInterrupt && prevPlan.mode === 'SPLIT' && elapsed >= TAM_LO_PRESSURE_START_TICKS) {
      majorInterrupt = true;
    }
  }

  let activeAmbushNext: TamLoAmbushPlan | null = null;
  let ambushCancelledThisTick = false;
  if (prevPlan?.mode === 'AMBUSH' && prevPlan.ambush) {
    if (!allowAmbush || counterEngagePush !== null || defendCandidate !== null) {
      nextAmbushCooldowns.set(
        prevPlan.ambush.targetId,
        Math.max(nextAmbushCooldowns.get(prevPlan.ambush.targetId) ?? -1, now + TAM_LO_AMBUSH_COOLDOWN_TICKS),
      );
      majorInterrupt = true;
      ambushCancelledThisTick = true;
    } else {
      const evalRes = evaluateActiveAmbushPlan({
        world,
        teamId,
        now,
        enteredTick: prevPlan.enteredTick,
        prevAmbush: prevPlan.ambush,
        visibleEnemyHeroes,
      });
      if (evalRes.status === 'cancel') {
        nextAmbushCooldowns.set(
          prevPlan.ambush.targetId,
          Math.max(nextAmbushCooldowns.get(prevPlan.ambush.targetId) ?? -1, now + TAM_LO_AMBUSH_COOLDOWN_TICKS),
        );
        majorInterrupt = true;
        ambushCancelledThisTick = true;
      } else {
        activeAmbushNext = evalRes.ambush;
        if (evalRes.status === 'spring_now') {
          majorInterrupt = true;
        } else {
          // Keep AMBUSH position/progress tracking up-to-date every tick even between 48t team cadence
          const updatedPlan: TamLoTeamPlan = {
            ...prevPlan,
            updatedTick: now,
            ambush: activeAmbushNext,
          };
          return {
            plan: updatedPlan,
            lastUpdateTick: prevState?.lastUpdateTick ?? now,
            laneWaveEmptySince: nextWaveSince,
            prevStructHp: nextPrevStructHp,
            structLastDamagedTick: nextDamagedTick,
            defenseEnemyIds: nextDefEnemyIds,
            defenseEnemyLastHp: nextDefEnemyLastHp,
            defenseLane: nextDefLane,
            defenseStructId: nextDefStructId,
            ambushCooldownUntil: nextAmbushCooldowns,
          };
        }
      }
    }
  }

  const dueForPeriodic = prevState === null || now < prevState.lastUpdateTick || now - prevState.lastUpdateTick >= updateInterval;

  if (!majorInterrupt && !dueForPeriodic && prevPlan !== null && prevState !== null) {
    return {
      plan: prevPlan,
      lastUpdateTick: prevState.lastUpdateTick,
      laneWaveEmptySince: nextWaveSince,
      prevStructHp: nextPrevStructHp,
      structLastDamagedTick: nextDamagedTick,
      defenseEnemyIds: nextDefEnemyIds,
      defenseEnemyLastHp: nextDefEnemyLastHp,
      defenseLane: nextDefLane,
      defenseStructId: nextDefStructId,
      ambushCooldownUntil: nextAmbushCooldowns,
    };
  }

  const holdActive =
    !majorInterrupt &&
    prevPlan !== null &&
    prevPlan.mode !== 'SPLIT' &&
    prevPlan.mode !== 'AMBUSH' &&
    now - prevPlan.enteredTick < minHold;

  let chosenMode: TamLoTeamPlanMode = 'SPLIT';
  let chosenLane: TamLoLaneId | null = null;
  let chosenStructId: number | null = null;
  let chosenAssigned: readonly number[] = [];
  let chosenRally: TamLoPoint | null = null;
  let chosenReason = 'split';
  let chosenAmbush: TamLoAmbushPlan | null = null;

  if (holdActive && prevPlan !== null) {
    chosenMode = prevPlan.mode;
    chosenLane = prevPlan.lane;
    chosenStructId = prevPlan.targetStructureId;
    chosenReason = prevPlan.reason;
    // 29: an assigned bot stays assigned down to 30% HP (joins at 40%): HP hovering at 40% flipped it in and out.
    const aliveHealthy = new Set(
      allyFighters
        .filter((f) => f.tier !== 'human' && isFighterActive(f) && f.hp / Math.max(1, f.maxHp) >= TAM_LO_DEFEND_STAY_HP_FRAC)
        .map((f) => f.id),
    );
    chosenAssigned = prevPlan.assignedIds.filter((id) => aliveHealthy.has(id));
    if (chosenMode === 'PUSH_TOWER' && chosenLane !== null && chosenStructId !== null) {
      const st = world.structures.find((s) => s.id === chosenStructId && isStructureActive(s));
      chosenRally = st ? computePushRallyPoint(world, teamId, chosenLane, st) : prevPlan.rallyPoint;
    } else {
      chosenRally = prevPlan.rallyPoint;
    }
  } else if (counterEngagePush !== null) {
    chosenMode = 'PUSH_TOWER';
    chosenLane = counterEngagePush.lane;
    chosenStructId = counterEngagePush.targetStruct.id;
    chosenAssigned = counterEngagePush.assignedIds;
    chosenRally = counterEngagePush.rallyPoint;
    chosenReason = 'counter_engage';
  } else if (defendCandidate !== null) {
    chosenMode = 'DEFEND_LANE';
    chosenLane = defendCandidate.lane;
    chosenStructId = defendCandidate.structure.id;
    chosenAssigned = defendCandidate.assignedIds;
    chosenReason = defendCandidate.enemiesNear15 === 0 && defendCandidate.waveWeight > 0 ? 'defend_wave' : 'defend';
  } else {
    const pushCand = findPushCandidate({
      world,
      teamId,
      enemyTeam,
      allyFighters,
      visibleEnemyHeroes,
      deadEnemyHeroes,
      totalEnemyHeroes,
      prevLane: prevPlan?.mode === 'PUSH_TOWER' ? prevPlan.lane : null,
    });
    if (pushCand !== null) {
      chosenMode = 'PUSH_TOWER';
      chosenLane = pushCand.lane;
      chosenStructId = pushCand.targetStruct.id;
      chosenAssigned = pushCand.assignedIds;
      chosenRally = pushCand.rallyPoint;
      chosenReason = pushCand.reason;
    } else if (activeAmbushNext !== null) {
      chosenMode = 'AMBUSH';
      chosenLane = activeAmbushNext.lane;
      chosenAssigned = [activeAmbushNext.baitId, ...activeAmbushNext.ambusherIds];
      chosenRally = activeAmbushNext.spot;
      chosenReason = activeAmbushNext.stage === 'spring' ? 'ambush_spring' : 'ambush_setup';
      chosenAmbush = activeAmbushNext;
    } else if (allowAmbush && !ambushCancelledThisTick) {
      const ambushCand = findAmbushCandidate({
        world,
        teamId,
        now,
        allyFighters,
        visibleEnemyHeroes,
        visibleEnemyMinions,
        cooldownUntil: nextAmbushCooldowns,
      });
      if (ambushCand !== null) {
        chosenMode = 'AMBUSH';
        chosenLane = ambushCand.lane;
        chosenAssigned = ambushCand.assignedIds;
        chosenRally = ambushCand.ambush.spot;
        chosenReason = 'ambush_setup';
        chosenAmbush = ambushCand.ambush;
      } else if (elapsed >= TAM_LO_PRESSURE_START_TICKS) {
        const weakLane = pickTamLoWeakestEnemyLane(world, enemyTeam);
        const targetStruct = pickNextPushStructure(world, enemyTeam, weakLane);
        chosenMode = 'GROUP_8MIN';
        chosenLane = weakLane;
        chosenStructId = targetStruct ? targetStruct.id : null;
        chosenAssigned = allyFighters
          .filter((f) => f.tier !== 'human' && isFighterActive(f) && f.hp / Math.max(1, f.maxHp) >= 0.4)
          .map((f) => f.id);
        chosenRally = targetStruct ? computePushRallyPoint(world, teamId, weakLane, targetStruct) : null;
        chosenReason = 'group_8min';
      }
    } else if (elapsed >= TAM_LO_PRESSURE_START_TICKS) {
      const weakLane = pickTamLoWeakestEnemyLane(world, enemyTeam);
      const targetStruct = pickNextPushStructure(world, enemyTeam, weakLane);
      chosenMode = 'GROUP_8MIN';
      chosenLane = weakLane;
      chosenStructId = targetStruct ? targetStruct.id : null;
      chosenAssigned = allyFighters
        .filter((f) => f.tier !== 'human' && isFighterActive(f) && f.hp / Math.max(1, f.maxHp) >= 0.4)
        .map((f) => f.id);
      chosenRally = targetStruct ? computePushRallyPoint(world, teamId, weakLane, targetStruct) : null;
      chosenReason = 'group_8min';
    }
  }

  const laneCover = computeLaneCover({
    world,
    teamId,
    mode: chosenMode,
    assignedIds: chosenAssigned,
    laneWaveEmptySince: nextWaveSince,
    allyFighters,
    allyStructs,
  });
  if (laneCover !== null && chosenAssigned.includes(laneCover.fighterId)) {
    chosenAssigned = chosenAssigned.filter((id) => id !== laneCover.fighterId);
  }

  const sameAnchor =
    prevPlan !== null &&
    prevPlan.mode === chosenMode &&
    prevPlan.lane === chosenLane &&
    !(chosenMode === 'PUSH_TOWER' && prevPlan.reason !== chosenReason && chosenReason === 'counter_engage');
  const enteredTick = sameAnchor ? prevPlan.enteredTick : now;

  if (chosenMode === 'DEFEND_LANE') {
    if (prevPlan?.mode !== 'DEFEND_LANE' || nextDefStructId !== chosenStructId) {
      nextDefLane = chosenLane;
      nextDefStructId = chosenStructId;
      nextDefEnemyIds = [];
      nextDefEnemyLastHp.clear();
      const defStruct = chosenStructId !== null ? world.structures.find((s) => s.id === chosenStructId) : undefined;
      if (defStruct) {
        for (let i = 0; i < visibleEnemyHeroes.length; i += 1) {
          const e = visibleEnemyHeroes[i]!;
          if (hypot2(e.x - defStruct.x, e.z - defStruct.z) <= 22.0 || e.targetId === defStruct.id) {
            nextDefEnemyIds.push(e.id);
            nextDefEnemyLastHp.set(e.id, (e.hp + e.shield) / Math.max(1, e.maxHp));
          }
        }
        nextDefEnemyIds.sort((a, b) => a - b);
      }
    }
  } else {
    nextDefLane = null;
    nextDefStructId = null;
    nextDefEnemyIds = [];
    nextDefEnemyLastHp.clear();
  }

  const plan: TamLoTeamPlan = {
    teamId,
    mode: chosenMode,
    lane: chosenLane,
    targetStructureId: chosenStructId,
    assignedIds: chosenAssigned,
    rallyPoint: chosenRally,
    laneCover,
    enteredTick,
    updatedTick: now,
    reason: chosenReason,
    ...(chosenAmbush !== null ? { ambush: chosenAmbush } : {}),
  };

  return {
    plan,
    lastUpdateTick: now,
    laneWaveEmptySince: nextWaveSince,
    prevStructHp: nextPrevStructHp,
    structLastDamagedTick: nextDamagedTick,
    defenseEnemyIds: nextDefEnemyIds,
    defenseEnemyLastHp: nextDefEnemyLastHp,
    defenseLane: nextDefLane,
    defenseStructId: nextDefStructId,
    ambushCooldownUntil: nextAmbushCooldowns,
  };
}

/**
 * Creates the tactical lane-aware Tam Lộ Tranh Hùng AI controller.
 */
export function createTamLoAiBrain(params: TamLoBrainParams): TamLoAiBrain {
  const { difficulty, actorId, execCombat, resetCombatState } = params;
  const personality = params.personality ?? createTlcBotPersonality(params.seed, actorId);
  const rng = createAiRng((params.seed ^ 0x6a09e667) >>> 0, actorId);

  let wasFighting = false;
  let lastRound = -1;
  let assignedRole: TamLoRole | null = null;
  let assignedTeamRoles: ReadonlyMap<number, TamLoRole> = new Map();
  let roleFrozen = false;
  const lockedHumanLanes = new Map<number, TamLoLaneId>();

  // Brain-local visibility memory (max 6s real), recent hit sources & structure hit log
  const lastSeenEnemies = new Map<number, LastSeenEnemyRecord>();
  const recentStructHits = new Map<number, { attackerId: number; tick: number }>();
  const suspectedBushes = new Set<number>();
  interface RecentHitSourceRecord {
    attackerId: number;
    tick: number;
    skillId: string;
    dmg: number;
    firstProjX?: number;
    firstProjZ?: number;
    inferredX?: number;
    inferredZ?: number;
    inferredBushIdx: number;
  }
  const recentHitSources = new Map<number, RecentHitSourceRecord>();
  const projectileTrackers = new Map<
    number,
    { attackerId: number; skillId: string; firstX: number; firstZ: number; tick: number }
  >();
  let latestIncomingHitTick = -1000;

  // Macro state & hysteresis
  type MacroMode =
    | 'fight'
    | 'disengage'
    | 'retreat_recall'
    | 'fountain_heal'
    | 'defend'
    | 'push'
    | 'ambush'
    | 'roam_gank'
    | 'search_bush'
    | 'lane';
  let macroMode: MacroMode = 'lane';
  let macroModeEnteredTick = -1000;
  let lastMacroEvalTick = -1000;
  let reactionDelayLeft = 0;
  let healingToFull = false;
  let cachedDest: { x: number; z: number } | null = null;
  let cachedTargetId: number | null = null;
  let cachedAllowDiveStructId: number | null = null;
  let roamOpportunityLane: TamLoLaneId | null = null;
  let roamLastSwitchTick = -1000;

  // 16aq smart-plan state (only touched when the tier config enables the matching flag)
  /** Non-combat intents (farm / push / roam / search) are kept until this tick unless danger or opportunity interrupts. */
  let intentCommitUntil = -1;
  /** A fight / disengage decision is kept until this tick unless something big changes. */
  let decisionCommitUntil = -1;
  let decisionSnap = { hp: 0, allies: 0, enemies: 0 };
  // idle detection
  let idleAnchorX = 0;
  let idleAnchorZ = 0;
  let lastProgressTick = -1;
  let lastDamageDealtTick = -1;
  /** Once idle at a quiet lane the bot keeps a forward posture (no flip-flopping) until a wave shows up. */
  let idleAdvance = false;
  // damage taken tracking (safe recall)
  let prevSelfHp = -1;
  let lastDamagedTick = -1000;
  // roam gank
  let roamAllyId: number | null = null;
  let roamTargetLane: TamLoLaneId | null = null;
  let roamMiss = 0;
  let assistLane: TamLoLaneId | null = null;
  let assistLaneUntil = -1;
  // brush memory
  let searchEnemyId: number | null = null;
  let searchBushIdx = -1;
  let searchInsideSince = -1;
  // 21b: bush chase window (enter the vanish bush <= 72 ticks), then a moving exit guard
  let bushChaseKey = -1;
  let bushChaseStart = -1;
  let bushChaseDone = false;
  let bushChaseLastHitTick = -1;
  let bushChaseInsideSince = -1;
  let bushGuardFlip = 0;
  let bushGuardFlipTick = -1;
  let bushIdleSince = -1;
  let bushIdleX = 0;
  let bushIdleZ = 0;
  let lastHardAdvantage = 0;
  // 21d: decisive group play
  let lastOutnumberHold = false;
  let lastHomeTowerHold = false;
  /** 97: ring of the own tower this bot shelters in right now (null = free to leave it). */
  let homeLeash: { x: number; z: number; r: number } | null = null;
  /** 97: the shelter choice is kept until this tick, so one hero stepping over a counting radius never flips it. */
  let homeLeashUntil = -1;
  let lastAllyEngagedCommit = false;
  let lastRetreatPokeTick = -1000;
  let lastPokeCastEndTick = -1000;
  let pokeCastActive = false;
  const recentHeroDeaths: { id: number; killerId: number | null; assists: readonly number[]; tick: number }[] = [];
  let pushModeSince = -1;
  let pushReason = '';
  // 22b: tower siege under minion cover + safe recall memory
  let siegeStructId: number | null = null;
  let siegeSince = -1;
  let siegeExitTick = -1000;
  let siegeExitStructId: number | null = null;
  let siegeReason = '';
  let recallCancelPos: { x: number; z: number } | null = null;
  let prevRecallTicks = 0;
  let ghostAvoidUntil = -1;
  let shopTripUntil = -1;
  let idleRescueUntil = -1;
  // 16ar team macro planner & walk-home state
  let teamPlannerState: TamLoTeamPlannerState | null = null;
  let prevPlanKey = '';
  let walkingHomeToShop = false;
  let lastRecallWasForShop = false;

  // Movement & anti-stuck state
  let lastMoveIssuedTick = -1000;
  let lastSepMoveTick = -1000;
  let stuckCheckTick = -1;
  let stuckCheckX = 0;
  let stuckCheckZ = 0;
  let stuckUntilTick = -1;
  let stuckSign = actorId % 2 === 0 ? 1 : -1;
  let patrolSign = 1;
  let lastPatrolFlipTick = 0;

  // 18b unified hard-AI state (hard / superHard only)
  const hardBrain = difficulty === 'hard';
  // 30: a branch that deliberately holds its skills this tick (buff / boss secure) sets this to world.tick
  let skillHoldTick = -1;
  type HardRegime = 'survive' | 'engage' | 'objective';
  let hardRegime: HardRegime = 'objective';
  let surviveCommitUntil = -1;
  let engageCommitUntil = -1;
  let lockedTargetId: number | null = null;
  let avoidTowerHoldUntil = new Map<number, number>();
  /** 93b: latched group tower decision ('dive' or 'hold') + visible Kiếm Khách F2 cast observations. */
  interface TowerGroupHoldState {
    readonly towerId: number;
    readonly targetId: number;
    readonly decision: 'dive' | 'hold';
    readonly decidedTick: number;
    readonly snapEnemyCount: number;
    readonly snapTargetHp: number;
    readonly snapAllyCount: number;
    readonly participantIds: readonly number[];
    readonly tankIds: readonly number[];
    readonly holdSafeRadius: number;
  }
  let towerGroupHold: TowerGroupHoldState | null = null;
  let diveActiveThisTick = false;
  let diveTargetIdThisTick: number | null = null;
  let diveWaitOutsideThisTick = false;
  let activeHoldTowerZone: { readonly towerId: number; readonly x: number; readonly z: number; readonly r: number } | null = null;
  const recentMinionHeldTowers = new Set<number>();
  const seenSkySwordCastTick = new Map<number, number>();
  const lastVisibleEnemyIds = new Set<number>();
  // 29: committed base / tower defense (hard): the structure defended, the travel-vs-on-site latch and the minion
  // being cleared. One state for every defense source (team plan, attacked structure, threatened structure we stand at).
  let defStructId: number | null = null;
  let defSinceTick = -1e9;
  let defLastThreatTick = -1e9;
  let defAssigned = false;
  const defSiteLatch = createTamLoDecisionLatch(false);
  let defMinionId: number | null = null;
  let defTravelDest: TamLoPoint | null = null;
  let defTravelDestTick = -1e9;
  let defReason = '';
  let orbitSign: 1 | -1 = actorId % 2 === 0 ? 1 : -1;
  let combatMoveMode: 'kite' | 'approach' | 'hold' = 'hold';
  let lastMoveDirX = 0;
  let lastMoveDirZ = 0;
  const hardEnemyVel = new Map<number, { x: number; z: number; tick: number; vx: number; vz: number }>();
  let surviveGoal: { x: number; z: number } | null = null;
  let surviveGoalTick = -1;
  let lastSurviveExitTick = -100000;
  // 18d: one committed way out of the enemy base, and one combined escape goal out of every tower ring at once
  let baseExit: { route: TamLoBaseExitRoute; idx: number; lastUsedTick: number } | null = null;
  let towerEscapeGoal: { x: number; z: number; tick: number } | null = null;
  let chaseDropTick = -100000;
  // 19c: cached safe nav route + awareness/ambush state
  interface CachedSafeNavRoute {
    readonly destX: number;
    readonly destZ: number;
    readonly waypoints: readonly TamLoPoint[];
    idx: number;
    readonly plannedTick: number;
    readonly towerSig: string;
    readonly knownEnemyIds: ReadonlySet<number>;
    readonly enemyPosAtPlan: ReadonlyMap<number, TamLoPoint>;
    readonly allowDiveStructId: number | null;
    readonly preferStealth: boolean;
    readonly enemySideStealth: boolean;
    readonly allowedBushId: number | null;
    readonly soloMode: boolean;
  }
  let safeNavRoute: CachedSafeNavRoute | null = null;
  let navReplanCount = 0;
  let awarenessDecision: 'none' | 'fight' | 'space' | 'retreat' = 'none';
  let awarenessReason = 'none';
  let activeRetreatBushId = -1;
  // 20b: incoming damage log (2s window) for target scoring, lock age tracking, non-target detour side memory
  const incomingDamageLog: { attackerId: number; tick: number; dmg: number }[] = [];
  let lockTrackId: number | null = null;
  let lockTrackSince = -1;
  let targetSwitchCount = 0;
  let lastTargetSwitchReason = 'none';
  let lastGoalReviewTick = -1000;

  // Reusable scratch buffers
  const visibleEnemiesScratch: FighterState[] = [];
  const visibleMinionsScratch: MinionState[] = [];
  const nearbyAlliesScratch: AiAllyView[] = [];
  const nearbyEnemiesScratch: AiOpponentView[] = [];
  const selfViewScratch = {} as Mutable<AiSelfView>;
  const sepScratch = { x: 0, z: 0 };

  const resetEphemeralState = (fullReset: boolean): void => {
    wasFighting = false;
    resetJungleState();
    macroMode = 'lane';
    macroModeEnteredTick = -1000;
    lastMacroEvalTick = -1000;
    reactionDelayLeft = 0;
    healingToFull = false;
    cachedDest = null;
    cachedTargetId = null;
    cachedAllowDiveStructId = null;
    lastMoveIssuedTick = -1000;
    lastSepMoveTick = -1000;
    stuckCheckTick = -1;
    stuckUntilTick = -1;
    lastSeenEnemies.clear();
    recentStructHits.clear();
    suspectedBushes.clear();
    recentHitSources.clear();
    projectileTrackers.clear();
    latestIncomingHitTick = -1000;
    intentCommitUntil = -1;
    decisionCommitUntil = -1;
    lastProgressTick = -1;
    lastDamageDealtTick = -1;
    idleAdvance = false;
    prevSelfHp = -1;
    lastDamagedTick = -1000;
    roamAllyId = null;
    roamTargetLane = null;
    roamMiss = 0;
    assistLane = null;
    assistLaneUntil = -1;
    searchEnemyId = null;
    searchBushIdx = -1;
    searchInsideSince = -1;
    ghostAvoidUntil = -1;
    shopTripUntil = -1;
    idleRescueUntil = -1;
    walkingHomeToShop = false;
    prevRecallTicks = 0;
    lastRecallWasForShop = false;
    lastOutnumberHold = false;
    lastHomeTowerHold = false;
    homeLeash = null;
    lastAllyEngagedCommit = false;
    lastRetreatPokeTick = -1000;
    lastPokeCastEndTick = -1000;
    pokeCastActive = false;
    hardRegime = 'objective';
    surviveCommitUntil = -1;
    engageCommitUntil = -1;
    lockedTargetId = null;
    avoidTowerHoldUntil.clear();
    shotByTowerUntil.clear();
    siegeDrivenOff.clear();
    detourKeep = null;
    towerGroupHold = null;
    diveActiveThisTick = false;
    diveTargetIdThisTick = null;
    diveWaitOutsideThisTick = false;
    activeHoldTowerZone = null;
    recentMinionHeldTowers.clear();
    seenSkySwordCastTick.clear();
    lastVisibleEnemyIds.clear();
    combatMoveMode = 'hold';
    lastMoveDirX = 0;
    lastMoveDirZ = 0;
    hardEnemyVel.clear();
    surviveGoal = null;
    surviveGoalTick = -1;
    baseExit = null;
    towerEscapeGoal = null;
    chaseDropTick = -100000;
    lastSurviveExitTick = -100000;
    safeNavRoute = null;
    awarenessDecision = 'none';
    awarenessReason = 'none';
    activeRetreatBushId = -1;
    incomingDamageLog.length = 0;
    lockTrackId = null;
    lockTrackSince = -1;
    lastTargetSwitchReason = 'none';
    lastGoalReviewTick = -1000;
    if (fullReset) {
      navReplanCount = 0;
      teamPlannerState = null;
      prevPlanKey = '';
      assignedRole = null;
      assignedTeamRoles = new Map();
      roleFrozen = false;
      lockedHumanLanes.clear();
      roamOpportunityLane = null;
      roamLastSwitchTick = -1000;
    }
    resetCombatState();
  };

  const observeEvents = (events: readonly SimEvent[]): void => {
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i]!;
      if (ev.type === 'death') {
        // 27: a steal target that died by our hand
        if (ev.actor === stealMonsterId && ev.killerId === actorId && !stolenIds.includes(ev.actor)) stolenIds.push(ev.actor);
        lastSeenEnemies.delete(ev.actor);
        recentHitSources.delete(ev.actor);
        seenSkySwordCastTick.delete(ev.actor);
        if (ev.actor < 200) {
          recentHeroDeaths.push({ id: ev.actor, killerId: ev.killerId, assists: ev.assists ?? [], tick: ev.tick });
          if (recentHeroDeaths.length > 16) recentHeroDeaths.shift();
        }
      } else if (ev.type === 'skySwordStart' && ev.actor !== actorId) {
        if (lastVisibleEnemyIds.has(ev.actor) || ev.targetId === actorId) {
          seenSkySwordCastTick.set(ev.actor, ev.tick);
        }
      } else if (ev.type === 'castStart' && ev.skillId === THIEN_KIEM_SKILL.id && ev.actor !== actorId && lastVisibleEnemyIds.has(ev.actor)) {
        seenSkySwordCastTick.set(ev.actor, ev.tick);
      } else if (ev.type === 'hit' && ev.targetId >= 200 && ev.targetId < 300) {
        recentStructHits.set(ev.targetId, { attackerId: ev.actor, tick: ev.tick });
      } else if (ev.type === 'hit' && ev.targetId === actorId && ev.actor > 0 && ev.actor < 200 && ev.actor !== actorId) {
        let firstProjX: number | undefined;
        let firstProjZ: number | undefined;
        for (const pt of projectileTrackers.values()) {
          if (pt.attackerId === ev.actor) {
            firstProjX = pt.firstX;
            firstProjZ = pt.firstZ;
            break;
          }
        }
        recentHitSources.set(ev.actor, {
          attackerId: ev.actor,
          tick: ev.tick,
          skillId: ev.skillId,
          dmg: ev.dmg,
          firstProjX,
          firstProjZ,
          inferredBushIdx: -1,
        });
        lastDamagedTick = Math.max(lastDamagedTick, ev.tick);
        latestIncomingHitTick = Math.max(latestIncomingHitTick, ev.tick);
        if (ev.dmg > 0) {
          incomingDamageLog.push({ attackerId: ev.actor, tick: ev.tick, dmg: ev.dmg });
          if (incomingDamageLog.length > 256) incomingDamageLog.splice(0, incomingDamageLog.length - 256);
        }
      } else if (ev.type === 'cancel' && ev.actor === actorId && ev.skillId === 'recall' && lastRecallWasForShop) {
        shopper.resetRecallCooldown?.();
        lastRecallWasForShop = false;
      }
      if (ev.type === 'hit' && ev.actor === actorId) {
        lastDamageDealtTick = ev.tick;
      }
    }
  };

  /**
   * Infers a fair location (bush or fog direction) for an enemy that hit `self` without currently being visible,
   * using ONLY last-seen memory, incoming flying projectile rays outside stealth bushes, and attack skill reach.
   */
  const inferHiddenAttackerLocation = (
    world: World,
    self: FighterState,
    atk: FighterState,
    hitRec: RecentHitSourceRecord,
  ): { readonly x: number; readonly z: number; readonly bushIdx: number } => {
    const sk = getSkillFor(atk, hitRec.skillId) ?? NORMAL_SKILL;
    const atkR = effectiveRange(atk, sk, world.config.balance, world.config.mode);

    let rayX = 0;
    let rayZ = 0;
    let hasRay = false;
    if (hitRec.firstProjX !== undefined && hitRec.firstProjZ !== undefined) {
      const rx = hitRec.firstProjX - self.x;
      const rz = hitRec.firstProjZ - self.z;
      const rl = hypot2(rx, rz);
      if (rl > 0.25) {
        rayX = rx / rl;
        rayZ = rz / rl;
        hasRay = true;
      }
    }

    const existing = lastSeenEnemies.get(atk.id);
    if (existing !== undefined && world.tick - existing.tick <= TAM_LO_LAST_SEEN_MEMORY_TICKS && !hasRay) {
      const pred = predictTamLoEnemyPosition(existing, world.tick, TAM_LO_VANISH_MEMORY_TICKS);
      const vb = findVanishBush(existing) >= 0 ? findVanishBush(existing) : pred.bushIdx;
      return { x: pred.x, z: pred.z, bushIdx: vb };
    }

    const enemyHome = TAM_LO_HOMES[atk.teamId];
    const hdx = enemyHome.x - self.x;
    const hdz = enemyHome.z - self.z;
    const hLen = hypot2(hdx, hdz) || 1;
    const homeUx = hdx / hLen;
    const homeUz = hdz / hLen;

    let bestBush = -1;
    let bestCircleX = 0;
    let bestCircleZ = 0;
    let bestScore = -Infinity;

    for (let bi = 0; bi < TAM_LO_BUSHES.length; bi += 1) {
      const bush = TAM_LO_BUSHES[bi]!;
      let nearC = bush.circles[0]!;
      let nearDist = Infinity;
      for (let ci = 0; ci < bush.circles.length; ci += 1) {
        const c = bush.circles[ci]!;
        const dc = hypot2(c.x - self.x, c.z - self.z);
        if (dc < nearDist) {
          nearDist = dc;
          nearC = c;
        }
      }
      const edgeDist = Math.max(0, nearDist - nearC.r);
      if (nearDist < 1.0 || edgeDist > atkR + 4.5) continue;

      const ux = (nearC.x - self.x) / (nearDist || 1);
      const uz = (nearC.z - self.z) / (nearDist || 1);
      if (hasRay) {
        const dot = ux * rayX + uz * rayZ;
        if (dot < 0.35) continue;
        const score = dot * 10 - Math.abs(nearDist - Math.min(atkR, nearDist)) * 0.25;
        if (score > bestScore) {
          bestScore = score;
          bestBush = bush.id;
          bestCircleX = nearC.x;
          bestCircleZ = nearC.z;
        }
      } else {
        const homeDot = ux * homeUx + uz * homeUz;
        const score = -edgeDist + homeDot * 0.5;
        if (score > bestScore) {
          bestScore = score;
          bestBush = bush.id;
          bestCircleX = nearC.x;
          bestCircleZ = nearC.z;
        }
      }
    }

    if (bestBush >= 0) {
      const w = isTamLoBodyClearAt(bestCircleX, bestCircleZ, TAM_LO_BODY_RADIUS)
        ? { x: bestCircleX, z: bestCircleZ }
        : nearestTamLoWalkablePoint(bestCircleX, bestCircleZ, TAM_LO_BODY_RADIUS);
      return { x: w.x, z: w.z, bushIdx: bestBush };
    }

    const dirX = hasRay ? rayX : homeUx;
    const dirZ = hasRay ? rayZ : homeUz;
    const estDist = Math.min(atkR, 13.5);
    const w = nearestTamLoWalkablePoint(self.x + dirX * estDist, self.z + dirZ * estDist, TAM_LO_BODY_RADIUS);
    return { x: w.x, z: w.z, bushIdx: getTamLoBushIndex(w.x, w.z) };
  };

  const updateVisibilityMemory = (world: World, self: FighterState): void => {
    visibleEnemiesScratch.length = 0;
    visibleMinionsScratch.length = 0;
    lastVisibleEnemyIds.clear();

    for (let i = 0; i < world.fighters.length; i += 1) {
      const f = world.fighters[i]!;
      if (f.teamId === self.teamId || !isFighterActive(f)) continue;
      if (isActorVisibleToTeam(world, f, self.teamId)) {
        visibleEnemiesScratch.push(f);
        lastVisibleEnemyIds.add(f.id);
        const prev = lastSeenEnemies.get(f.id);
        let vx = 0;
        let vz = 0;
        if (prev !== undefined) {
          const dt = world.tick - prev.tick;
          if (dt >= 1 && dt <= 30) {
            vx = prev.vx * 0.7 + ((f.x - prev.x) / dt) * 0.3;
            vz = prev.vz * 0.7 + ((f.z - prev.z) / dt) * 0.3;
          } else if (dt === 0) {
            vx = prev.vx;
            vz = prev.vz;
          }
        }
        const facts = sharedFighterFacts(world, f);
        const bushIdx = facts === null ? getTamLoBushIndex(f.x, f.z) : (facts.bushIdx ??= getTamLoBushIndex(f.x, f.z));
        lastSeenEnemies.set(f.id, {
          x: f.x,
          z: f.z,
          hp: f.hp,
          maxHp: f.maxHp,
          tick: world.tick,
          bushIdx,
          nearBushes: facts === null ? undefined : (facts.nearBushes ??= bushesNear(f.x, f.z)),
          vx,
          vz,
          shield: f.shield,
          characterId: f.characterId,
          dmgMult: facts === null ? fighterDmgMult(f) : (facts.dmgMult ??= fighterDmgMult(f)),
          defMult: facts === null ? fighterDefMult(f) : (facts.defMult ??= fighterDefMult(f)),
          searched: false,
        });
      }
    }

    const batch = aiBatchId(world);
    if (batch !== 0) {
      const seen = sharedTeamObs(world, self.teamId, batch).visibleEnemyMinions;
      for (let i = 0; i < seen.length; i += 1) visibleMinionsScratch.push(seen[i]!);
    } else {
      for (let i = 0; i < world.minions.length; i += 1) {
        const m = world.minions[i]!;
        if (m.teamId === self.teamId || !isMinionActive(m)) continue;
        if (isActorVisibleToTeam(world, m, self.teamId)) {
          visibleMinionsScratch.push(m);
        }
      }
    }

    // Expire >6s memories and verify bush occupancy
    suspectedBushes.clear();
    const myBush = getTamLoBushIndex(self.x, self.z);
    for (const [eid, rec] of lastSeenEnemies) {
      if (world.tick - rec.tick > TAM_LO_LAST_SEEN_MEMORY_TICKS) {
        lastSeenEnemies.delete(eid);
        continue;
      }
      if (rec.bushIdx >= 0 && rec.bushIdx !== myBush) {
        suspectedBushes.add(rec.bushIdx);
      } else {
        const near = (rec.nearBushes ??= bushesNear(rec.x, rec.z));
        for (let i = 0; i < near.length; i += 1) {
          if (near[i] !== myBush) suspectedBushes.add(near[i]!);
        }
      }
    }
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const bi = lastSeenEnemies.get(visibleEnemiesScratch[i]!.id)!.bushIdx;
      if (bi >= 0 && bi !== myBush) {
        suspectedBushes.add(bi);
      }
    }

    // Prune stale structure hit records (> 150 ticks), projectile trackers & old attacker hit sources
    for (const [sid, rec] of recentStructHits) {
      if (world.tick - rec.tick > 150) {
        recentStructHits.delete(sid);
      }
    }

    // Track incoming projectiles once outside hidden bushes so arrow rays fairly expose shooter direction
    for (let i = 0; i < world.pendingHits.length; i += 1) {
      const ph = world.pendingHits[i]!;
      if (ph.targetId !== self.id || ph.attackerId <= 0 || ph.attackerId >= 200) continue;
      if (ph.projX === undefined || ph.projZ === undefined) continue;
      if (projectileTrackers.has(ph.id)) continue;
      if (getTamLoBushIndex(ph.projX, ph.projZ) >= 0 && hypot2(ph.projX - self.x, ph.projZ - self.z) > 2.5) continue;
      projectileTrackers.set(ph.id, {
        attackerId: ph.attackerId,
        skillId: ph.skillId,
        firstX: ph.projX,
        firstZ: ph.projZ,
        tick: world.tick,
      });
    }
    for (const [pid, pt] of projectileTrackers) {
      if (world.tick - pt.tick > 96) projectileTrackers.delete(pid);
    }

    for (const [aid, hitRec] of recentHitSources) {
      if (world.tick - hitRec.tick > TAM_LO_RECENT_ATTACKER_TICKS) {
        recentHitSources.delete(aid);
        continue;
      }
      const atk = findFighterFast(world.fighters, aid);
      if (!atk || !isFighterActive(atk) || atk.teamId === self.teamId) {
        recentHitSources.delete(aid);
        continue;
      }
      if (!isVisibleNow(aid)) {
        const existingMem = lastSeenEnemies.get(aid);
        if (hitRec.inferredX === undefined || existingMem === undefined || hitRec.tick > existingMem.tick) {
          const loc = inferHiddenAttackerLocation(world, self, atk, hitRec);
          hitRec.inferredX = loc.x;
          hitRec.inferredZ = loc.z;
          hitRec.inferredBushIdx = loc.bushIdx;
          lastSeenEnemies.set(aid, {
            x: loc.x,
            z: loc.z,
            hp: existingMem?.hp ?? atk.maxHp,
            maxHp: atk.maxHp,
            tick: hitRec.tick,
            bushIdx: loc.bushIdx,
            vx: existingMem?.vx ?? 0,
            vz: existingMem?.vz ?? 0,
            shield: existingMem?.shield ?? 0,
            characterId: atk.characterId,
            dmgMult: existingMem?.dmgMult ?? fighterDmgMult(atk),
            defMult: existingMem?.defMult ?? fighterDefMult(atk),
            searched: false,
          });
        }
        if (hitRec.inferredBushIdx >= 0 && hitRec.inferredBushIdx !== myBush) {
          suspectedBushes.add(hitRec.inferredBushIdx);
        }
      }
    }
  };

  const updateTeamRoles = (world: World, self: FighterState): void => {
    const elapsed = world.tamLo?.elapsedTicks ?? world.tick;
    if (!roleFrozen) {
      for (let i = 0; i < world.fighters.length; i += 1) {
        const f = world.fighters[i]!;
        if (f.teamId !== self.teamId || f.tier !== 'human') continue;
        if (!lockedHumanLanes.has(f.id)) {
          const detected = detectHumanLaneFromPosition(f);
          if (detected !== null) {
            lockedHumanLanes.set(f.id, detected);
          }
        }
      }
      const res = assignTamLoTeamRoles(world, self.teamId, lockedHumanLanes);
      assignedTeamRoles = res.roles;
      assignedRole = res.roles.get(self.id) ?? 'mid';
      if (elapsed >= TAM_LO_HUMAN_LANE_DETECT_TICKS) {
        for (let i = 0; i < world.fighters.length; i += 1) {
          const f = world.fighters[i]!;
          if (f.teamId === self.teamId && f.tier === 'human' && !lockedHumanLanes.has(f.id)) {
            lockedHumanLanes.set(f.id, 'mid');
          }
        }
        const finalRes = assignTamLoTeamRoles(world, self.teamId, lockedHumanLanes);
        assignedTeamRoles = finalRes.roles;
        assignedRole = finalRes.roles.get(self.id) ?? 'mid';
        roleFrozen = true;
      }
    }
  };

  const findNearestOwnSafeAnchor = (world: World, self: FighterState, preferLane?: TamLoLaneId): TamLoPoint => {
    let best: TamLoPoint = TAM_LO_FOUNTAINS[self.teamId];
    let bestScore = Infinity;
    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (s.teamId !== self.teamId || !isStructureActive(s)) continue;
      const d = hypot2(s.x - self.x, s.z - self.z);
      const laneBonus = preferLane && s.lane === preferLane ? -12 : 0;
      const score = d + laneBonus;
      if (score < bestScore) {
        bestScore = score;
        best = { x: s.x, z: s.z };
      }
    }
    const ownHome = TAM_LO_HOMES[self.teamId];
    const dirX = ownHome.x - best.x;
    const dirZ = ownHome.z - best.z;
    const len = hypot2(dirX, dirZ);
    if (len > 1e-4) {
      // Stand slightly behind the tower toward own home
      return {
        x: best.x + (dirX / len) * 3.5,
        z: best.z + (dirZ / len) * 3.5,
      };
    }
    return best;
  };

  const pickRetreatDestination = (
    world: World,
    self: FighterState,
    cfg: TamLoLevelConfig,
    laneHint: TamLoLaneId,
    allowRetreatBush = true,
  ): { x: number; z: number } => {
    activeRetreatBushId = -1;
    const anchor = findNearestOwnSafeAnchor(world, self, laneHint);
    const toAnchorX = anchor.x - self.x;
    const toAnchorZ = anchor.z - self.z;
    const toAnchorLen = hypot2(toAnchorX, toAnchorZ);

    if (allowRetreatBush && cfg.bushRetreatEscape && toAnchorLen > 8.0) {
      let bestBush: BushMeta | null = null;
      let bestBushDist = Infinity;
      for (const bm of BUSH_META) {
        if (suspectedBushes.has(bm.id)) continue;
        const bx = bm.cx - self.x;
        const bz = bm.cz - self.z;
        const bd = hypot2(bx, bz);
        if (bd < 2.0 || bd > Math.min(20.0, toAnchorLen)) continue;
        // Must generally lead toward safety (positive dot toward anchor) and not closer to any visible enemy
        const dot = (bx * toAnchorX + bz * toAnchorZ) / (bd * toAnchorLen);
        if (dot < 0.42) continue;
        let closerToEnemy = false;
        for (let ei = 0; ei < visibleEnemiesScratch.length; ei += 1) {
          const e = visibleEnemiesScratch[ei]!;
          if (hypot2(e.x - self.x, e.z - self.z) <= 14.0) {
            if (hypot2(bm.cx - e.x, bm.cz - e.z) <= hypot2(self.x - e.x, self.z - e.z) + 0.5) {
              closerToEnemy = true;
              break;
            }
          }
        }
        if (closerToEnemy) continue;
        let unsafe = false;
        for (const s of world.structures) {
          if (s.teamId !== self.teamId && isStructureActive(s)) {
            if (hypot2(bm.cx - s.x, bm.cz - s.z) <= towerDangerRadius(s)) {
              unsafe = true;
              break;
            }
          }
        }
        if (unsafe) continue;
        // 20b (hard): hide only in a bush with >= 2 ways out that no enemy blocks
        if (hardBrain) {
          const enemyPts: TamLoPoint[] = [];
          for (let ei = 0; ei < visibleEnemiesScratch.length; ei += 1) {
            const e = visibleEnemiesScratch[ei]!;
            if (hypot2(e.x - bm.cx, e.z - bm.cz) <= 24.0) enemyPts.push({ x: e.x, z: e.z });
          }
          if (countTamLoBushExits(bm.id, enemyPts, undefined, world.tick) < 2) continue;
        }
        if (bd < bestBushDist) {
          bestBushDist = bd;
          bestBush = bm;
        }
      }
      if (bestBush) {
        activeRetreatBushId = bestBush.id;
        return { x: bestBush.cx, z: bestBush.cz };
      }
    }
    return anchor;
  };

  const collectNavEnemyThreats = (world: World, cfg: TamLoLevelConfig, extraExcludeId?: number | null): TamLoNavEnemyThreat[] => {
    const threats: TamLoNavEnemyThreat[] = [];
    const seenIds = new Set<number>();
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      seenIds.add(e.id);
      if (extraExcludeId != null && e.id === extraExcludeId) continue;
      threats.push({ id: e.id, x: e.x, z: e.z, range: enemyNavThreatRange(world, e) });
    }
    if (cfg.safeLongNav) {
      for (const [eid, rec] of lastSeenEnemies) {
        if (seenIds.has(eid) || (extraExcludeId != null && eid === extraExcludeId)) continue;
        const age = world.tick - rec.tick;
        if (age <= 0 || age > TAM_LO_ENEMY_NAV_MEMORY_TICKS) continue;
        const pred = predictTamLoEnemyPosition(rec, world.tick, Math.min(age, TAM_LO_VANISH_MEMORY_TICKS));
        const r = getCharacter(rec.characterId, world.config.balance, world.config.mode).attackRange ?? 2.2;
        threats.push({ id: eid, x: pred.x, z: pred.z, range: r });
      }
    }
    return threats;
  };

  const computeLivingTowerSignature = (world: World, selfTeamId: TeamId, opts?: TamLoClampOpts): string => {
    const parts: string[] = [];
    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (s.teamId === selfTeamId || !isStructureActive(s)) continue;
      if (getEnemyTowerSafeRadius(world, s, selfTeamId, opts) > 0) {
        parts.push(String(s.id));
      }
    }
    return parts.join(',');
  };

  const segmentTouchesForbiddenBush = (
    ax: number,
    az: number,
    bx: number,
    bz: number,
    allowedBushId: number | null | undefined,
  ): boolean => {
    for (let bi = 0; bi < TAM_LO_BUSHES.length; bi += 1) {
      const b = TAM_LO_BUSHES[bi]!;
      if (allowedBushId != null && b.id === allowedBushId) continue;
      for (let ci = 0; ci < b.circles.length; ci += 1) {
        const c = b.circles[ci]!;
        if (segmentHitsCircle(ax, az, bx, bz, c.x, c.z, c.r + 0.35).hit) return true;
      }
    }
    return false;
  };

  const issueSafeMove = (
    self: FighterState,
    world: World,
    destX: number,
    destZ: number,
    cmds: Command[],
    opts?: TamLoClampOpts,
    applySep = true,
    safeNavExtra?: {
      readonly cfg?: TamLoLevelConfig;
      readonly forceStealthNav?: boolean;
      readonly enemySideStealth?: boolean;
      readonly threats?: readonly TamLoNavEnemyThreat[];
      readonly bypassSafeNav?: boolean;
      readonly bypassHopDeadband?: boolean;
    },
  ): void => {
    // Anti-stuck recovery override if move stalled against obstacles
    if (world.tick <= stuckUntilTick) {
      safeNavRoute = null;
      const fnt = TAM_LO_HOMES[self.teamId];
      const dx = destX - self.x;
      const dz = destZ - self.z;
      const len = hypot2(dx, dz) || hypot2(fnt.x - self.x, fnt.z - self.z) || 1;
      const ux = (dx || fnt.x - self.x) / len;
      const uz = (dz || fnt.z - self.z) / len;
      const rx = -uz * stuckSign;
      const rz = ux * stuckSign;
      const sidestep = clampSafeTamLoPoint(self.x + rx * 4.5, self.z + rz * 4.5, world, self.teamId, opts);
      if (self.state !== 'move' || world.tick - lastMoveIssuedTick >= 5) {
        lastMoveIssuedTick = world.tick;
        cmds.push({ actor: self.id, type: 'move', x: sidestep.x, z: sidestep.z });
      }
      return;
    }

    const tierCfg = safeNavExtra?.cfg ?? TAM_LO_DIFFICULTY_CONFIG[resolveTamLoTier(self, difficulty)];
    const distToRawDest = hypot2(destX - self.x, destZ - self.z);
    const continuingCached =
      safeNavRoute !== null &&
      hypot2(destX - safeNavRoute.destX, destZ - safeNavRoute.destZ) <= 3.5 &&
      distToRawDest > 2.2;
    const useLongSafeNav =
      !safeNavExtra?.bypassSafeNav &&
      hardBrain &&
      tierCfg.safeLongNav &&
      hardRegime !== 'engage' &&
      (distToRawDest > TAM_LO_SAFE_NAV_THRESHOLD_M || continuingCached || Boolean(safeNavExtra?.forceStealthNav));

    let wp: { x: number; z: number } | null = null;
    if (useLongSafeNav) {
      const threats = safeNavExtra?.threats ?? collectNavEnemyThreats(world, tierCfg);
      const towerSig = computeLivingTowerSignature(world, self.teamId, opts);
      const preferStealth = safeNavExtra?.forceStealthNav ?? true;
      const enemySideStealth = safeNavExtra?.enemySideStealth ?? false;
      const soloMode = !world.fighters.some(
        (f) => f.id !== self.id && f.teamId === self.teamId && isFighterActive(f) && hypot2(f.x - self.x, f.z - self.z) <= 16.0,
      );
      const allowDiveId = opts?.allowDiveStructureId ?? null;
      const allowedBushId = opts?.allowedBushId ?? null;

      let needReplan = false;
      if (
        safeNavRoute === null ||
        hypot2(destX - safeNavRoute.destX, destZ - safeNavRoute.destZ) > 3.5 ||
        safeNavRoute.allowDiveStructId !== allowDiveId ||
        safeNavRoute.towerSig !== towerSig ||
        safeNavRoute.preferStealth !== preferStealth ||
        safeNavRoute.enemySideStealth !== enemySideStealth ||
        safeNavRoute.allowedBushId !== allowedBushId ||
        safeNavRoute.soloMode !== soloMode
      ) {
        needReplan = true;
      } else {
        // Advance waypoint index before testing remaining segments
        const wps = safeNavRoute.waypoints;
        while (safeNavRoute.idx < wps.length - 1 && hypot2(wps[safeNavRoute.idx]!.x - self.x, wps[safeNavRoute.idx]!.z - self.z) < 2.2) {
          safeNavRoute.idx += 1;
        }
        // Check whether a newly spotted or repositioned enemy threatens remaining segments
        for (let ti = 0; ti < threats.length && !needReplan; ti += 1) {
          const th = threats[ti]!;
          const isNew = !safeNavRoute.knownEnemyIds.has(th.id);
          const prevPos = safeNavRoute.enemyPosAtPlan.get(th.id);
          const moved = prevPos ? hypot2(th.x - prevPos.x, th.z - prevPos.z) : Infinity;
          if (!isNew && moved < 2.8) continue;
          const keepoutR = th.range + 4.1;
          let ax = self.x;
          let az = self.z;
          for (let wi = safeNavRoute.idx; wi < wps.length; wi += 1) {
            const b = wps[wi]!;
            if (segmentHitsCircle(ax, az, b.x, b.z, th.x, th.z, keepoutR).hit) {
              needReplan = true;
              break;
            }
            ax = b.x;
            az = b.z;
          }
        }
        // Check whether bush prohibition now touches remaining segments
        if (!needReplan && opts?.forbidAllBushes) {
          let ax = self.x;
          let az = self.z;
          for (let wi = safeNavRoute.idx; wi < wps.length; wi += 1) {
            const b = wps[wi]!;
            if (segmentTouchesForbiddenBush(ax, az, b.x, b.z, allowedBushId)) {
              needReplan = true;
              break;
            }
            ax = b.x;
            az = b.z;
          }
        }
      }

      if (needReplan) {
        navReplanCount += 1;
        const planRes = planTamLoSafeNavRoute(world, self.teamId, self.x, self.z, destX, destZ, {
          ...opts,
          enemies: threats,
          soloMinionPenalty: soloMode && !safeNavExtra?.forceStealthNav,
          preferStealth,
          enemySideStealth,
        });
        const knownIds = new Set<number>();
        const posMap = new Map<number, TamLoPoint>();
        for (let ti = 0; ti < threats.length; ti += 1) {
          const th = threats[ti]!;
          knownIds.add(th.id);
          posMap.set(th.id, { x: th.x, z: th.z });
        }
        safeNavRoute = {
          destX,
          destZ,
          waypoints: planRes.waypoints,
          idx: 0,
          plannedTick: world.tick,
          towerSig,
          knownEnemyIds: knownIds,
          enemyPosAtPlan: posMap,
          allowDiveStructId: allowDiveId,
          preferStealth,
          enemySideStealth,
          allowedBushId,
          soloMode,
        };
      }

      if (safeNavRoute !== null && safeNavRoute.waypoints.length > 0) {
        while (
          safeNavRoute.idx < safeNavRoute.waypoints.length - 1 &&
          hypot2(safeNavRoute.waypoints[safeNavRoute.idx]!.x - self.x, safeNavRoute.waypoints[safeNavRoute.idx]!.z - self.z) < 2.2
        ) {
          safeNavRoute.idx += 1;
        }
        const curWp = safeNavRoute.waypoints[safeNavRoute.idx]!;
        wp = clampSafeTamLoPoint(curWp.x, curWp.z, world, self.teamId, opts);
        if (hypot2(destX - self.x, destZ - self.z) <= 2.2 && safeNavRoute.idx >= safeNavRoute.waypoints.length - 1) {
          safeNavRoute = null;
        }
      }
    } else if (safeNavRoute !== null && (hardRegime !== 'objective' || distToRawDest <= 2.2)) {
      safeNavRoute = null;
    }

    if (wp === null) {
      wp = steerTamLoDestination(self, destX, destZ, world, opts);
      // 101 (hard): two equally long ways round an obstacle: take one and walk it, instead of swapping sides every few ticks
      if (hardBrain && hypot2(wp.x - destX, wp.z - destZ) > 2) {
        const k = detourKeep;
        if (k !== null && world.tick < k.until && hypot2(destX - k.destX, destZ - k.destZ) <= 2 && hypot2(k.x - self.x, k.z - self.z) > 1.2) {
          const safe = clampSafeTamLoPoint(k.x, k.z, world, self.teamId, opts);
          if (hypot2(safe.x - k.x, safe.z - k.z) <= 0.5) wp = safe;
        } else {
          detourKeep = { destX, destZ, x: wp.x, z: wp.z, until: world.tick + 72 };
        }
      } else {
        detourKeep = null;
      }
      if (applySep) {
        const sepLen = computeAllySeparation(self, world.fighters, sepScratch, TLC_ALLY_SEPARATION_RADIUS);
        if (sepLen > 0.05) {
          wp = clampSafeTamLoPoint(wp.x + sepScratch.x * 0.75, wp.z + sepScratch.z * 0.75, world, self.teamId, opts);
        }
      }
    } else if (applySep && hypot2(wp.x - destX, wp.z - destZ) <= 2.0) {
      const sepLen = computeAllySeparation(self, world.fighters, sepScratch, TLC_ALLY_SEPARATION_RADIUS);
      if (sepLen > 0.05) {
        wp = clampSafeTamLoPoint(wp.x + sepScratch.x * 0.65, wp.z + sepScratch.z * 0.65, world, self.teamId, opts);
      }
    }

    if (hypot2(wp.x - self.x, wp.z - self.z) <= 0.4) {
      return;
    }
    // 21d anti-hop (hard, MỤC TIÊU): standing still and the point creeps ahead slowly (e.g. behind the minion wave) ->
    // wait until it is >= 1.6m away, then walk it in one go, instead of a 1-6 tick step + 1-2 tick stop every 8 ticks.
    if (
      hardBrain &&
      !safeNavExtra?.bypassHopDeadband &&
      hardRegime === 'objective' &&
      self.state === 'idle' &&
      hypot2(wp.x - self.x, wp.z - self.z) < TAM_LO_HOP_DEADBAND_M &&
      hypot2(destX - self.x, destZ - self.z) < TAM_LO_HOP_DEADBAND_M + 1.0
    ) {
      return;
    }
    const needNewMove =
      self.state !== 'move' ||
      self.moveTarget === null ||
      hypot2(self.moveTarget.x - wp.x, self.moveTarget.z - wp.z) > (hardBrain ? 1.0 : 1.6) ||
      world.tick - lastMoveIssuedTick >= (hardBrain ? 8 : 10);
    if (needNewMove) {
      lastMoveIssuedTick = world.tick;
      const dx = wp.x - self.x;
      const dz = wp.z - self.z;
      const dl = hypot2(dx, dz);
      if (dl > 0.2) {
        lastMoveDirX = dx / dl;
        lastMoveDirZ = dz / dl;
      }
      cmds.push({ actor: self.id, type: 'move', x: wp.x, z: wp.z });
    }
  };

  const maybeAddKinhCong = (
    self: FighterState,
    world: World,
    cmds: Command[],
    isUrgentRetreatOrDefend: boolean,
    chaseDist: number,
  ): void => {
    if (self.recallTicks > 0 || self.tangHinhTicks > 0 || self.kinhCongTicks > 0 || (self.cooldowns.kinhCong ?? 0) > 0) return;
    if (!getCharacter(self.characterId, world.config.balance, world.config.mode).skills.includes('kinhCong')) return;
    const willMove = self.state === 'move' || self.state === 'chase' || cmds.some((c) => c.type === 'move');
    if (!willMove) return;
    if (isUrgentRetreatOrDefend || chaseDist > 8.5) {
      if (!cmds.some((c) => c.type === 'skill')) {
        cmds.push({ actor: self.id, type: 'skill', skillId: 'kinhCong' });
      }
    }
  };

  const findNearestVisibleEnemyHero = (self: FighterState): { enemy: FighterState | null; dist: number } => {
    let best: FighterState | null = null;
    let bestD = Infinity;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      const d = hypot2(e.x - self.x, e.z - self.z);
      if (d < bestD - 1e-6 || (Math.abs(d - bestD) <= 1e-6 && (!best || e.id < best.id))) {
        best = e;
        bestD = d;
      }
    }
    return { enemy: best, dist: bestD };
  };

  const findNearestVisibleEnemyMinionDist = (self: FighterState): number => {
    let bestD = Infinity;
    for (let i = 0; i < visibleMinionsScratch.length; i += 1) {
      const m = visibleMinionsScratch[i]!;
      const d = hypot2(m.x - self.x, m.z - self.z);
      if (d < bestD) bestD = d;
    }
    return bestD;
  };

  const pickBestVisibleHeroTarget = (
    self: FighterState,
    world: World,
    cfg: TamLoLevelConfig,
    maxRange: number,
  ): FighterState | null => {
    const isV2 = world.config.balance === 'v2';
    const ninjaRage = isNinjaInRage(self);
    const hasNonCuongKhi = visibleEnemiesScratch.some(
      (v) => hypot2(v.x - self.x, v.z - self.z) <= maxRange && !hasActiveCuongKhiShield(v),
    );
    let best: FighterState | null = null;
    let bestScore = -Infinity;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      const d = hypot2(e.x - self.x, e.z - self.z);
      if (d > maxRange) continue;

      // Avoid picking an enemy deep inside an unsafe enemy tower if we're melee
      const selfRange = getCharacter(self.characterId, world.config.balance, world.config.mode).attackRange ?? 2.2;
      let insideUnsafeTower = false;
      if (selfRange < 5.0) {
        for (const s of world.structures) {
          if (s.teamId !== self.teamId && isStructureActive(s) && !isEnemyTowerSafeToEnter(world, s, self.teamId)) {
            if (hypot2(e.x - s.x, e.z - s.z) < towerDangerRadius(s) - 0.5) {
              insideUnsafeTower = true;
              break;
            }
          }
        }
      }
      if (insideUnsafeTower && e.hp > 220) continue;

      const effHp = fighterRawEffHp(e);
      const hpFrac = effHp / Math.max(1, e.maxHp);
      const profile = getOpponentProfile(e.characterId, isV2 ? 'v2' : 'v1');

      let score = 100 - d * 6;
      if (cfg.focusFinishLowHp || ninjaRage) {
        score += (1 - hpFrac) * 140;
        if (effHp <= 300) score += 90;
      } else {
        score += (1 - hpFrac) * 35;
      }
      if (self.kepBank?.targetId === e.id) score += 120;
      if (!ninjaRage && self.tocKichTargetId === e.id && self.tocKichActive) score += 100;
      if (hasNonCuongKhi && hasActiveCuongKhiShield(e)) score -= 150;
      if (!profile.hasDodge) score += 15;
      if (score > bestScore + 1e-6 || (Math.abs(score - bestScore) <= 1e-6 && (!best || e.id < best.id))) {
        bestScore = score;
        best = e;
      }
    }
    return best;
  };

  // ---- 20b: continuous hard target scoring ----
  /** Damage `attackerId` (or everyone but `excludeId` when attackerId < 0) dealt to us within the last 2s real. */
  const recentDamageTaken = (now: number, attackerId: number, excludeId: number | null = null): number => {
    let sum = 0;
    for (let i = incomingDamageLog.length - 1; i >= 0; i -= 1) {
      const rec = incomingDamageLog[i]!;
      if (now - rec.tick > TAM_LO_TARGET_DAMAGE_WINDOW_TICKS) break;
      if (attackerId >= 0 ? rec.attackerId !== attackerId : rec.attackerId === excludeId) continue;
      sum += rec.dmg;
    }
    return sum;
  };

  const isEnemyHittingSelf = (e: FighterState, self: FighterState, now: number): boolean =>
    e.targetId === self.id || e.cast?.targetId === self.id || recentDamageTaken(now, e.id) > 0;

  /**
   * One score for every hard target decision: damage it dealt us in the last 2s (weighted high), how killable it is
   * (low HP, kẹp bank on it), how close it is (in range now vs chase distance), minus standing under an enemy tower
   * we may not enter. Same base terms as `pickBestVisibleHeroTarget` so a quiet fight ranks targets the same way.
   */
  const scoreHardTarget = (world: World, self: FighterState, e: FighterState, selfRange: number, now: number): number => {
    const d = hypot2(e.x - self.x, e.z - self.z);
    const effHp = fighterRawEffHp(e);
    const hpFrac = effHp / Math.max(1, e.maxHp);
    const ninjaRage = isNinjaInRage(self);
    const profile = getOpponentProfile(e.characterId, world.config.balance === 'v2' ? 'v2' : 'v1');
    const hasNonCuongKhi = visibleEnemiesScratch.some(
      (v) => v.id !== e.id && isFighterActive(v) && hypot2(v.x - self.x, v.z - self.z) <= Math.max(12, selfRange + 3) && !hasActiveCuongKhiShield(v),
    );
    let score = 100 - d * 6;
    score += (1 - hpFrac) * (ninjaRage ? 220 : 140);
    if (effHp <= 300) score += 90;
    if (self.kepBank?.targetId === e.id) score += 120;
    if (!ninjaRage && self.tocKichTargetId === e.id && self.tocKichActive) score += 100;
    if (hasNonCuongKhi && hasActiveCuongKhiShield(e)) score -= 150;
    if (!profile.hasDodge) score += 15;
    const dmg = recentDamageTaken(now, e.id);
    score += Math.min(180, (dmg / Math.max(1, self.maxHp)) * 600);
    if (e.targetId === self.id || e.cast?.targetId === self.id) score += 25;
    // 21d: focus fire - killable now by the bots around it, an ally's current target, a hero diving our tower
    if (isTeamFocusKill(world, self, e)) score += TAM_LO_SCORE_FOCUS_KILL;
    for (let i = 0; i < world.fighters.length; i += 1) {
      const a = world.fighters[i]!;
      if (a.id === self.id || a.teamId !== self.teamId || !isFighterActive(a)) continue;
      if (a.targetId !== e.id && a.cast?.targetId !== e.id) continue;
      if (hypot2(a.x - e.x, a.z - e.z) > TAM_LO_TEAM_FOCUS_RADIUS_M) continue;
      score += TAM_LO_SCORE_ALLY_TARGET;
      break;
    }
    if (isEnemyUnderOwnTower(world, e, self.teamId)) score += TAM_LO_SCORE_TOWER_DIVER;
    if (d <= selfRange + 0.5) score += 30;
    else score -= (d - selfRange) * 4;
    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (s.teamId === self.teamId || !isStructureActive(s) || s.structureKind !== 'tower') continue;
      if (cachedAllowDiveStructId === s.id || isEnemyTowerSafeToEnter(world, s, self.teamId)) continue;
      if (hypot2(e.x - s.x, e.z - s.z) < towerDangerRadius(s)) {
        score -= 80;
        break;
      }
    }
    return Math.max(1, score);
  };

  /**
   * Re-scores every visible enemy within 12 m (and the current target) each decision tick and returns the target to
   * use: keeps the current one unless (a) another scores >= 25% more after holding >= 36 ticks, (b) the current one
   * is >= 4 m out of range (or vanished) while another enemy hits us from inside our range, or (c) non-targets took
   * > 15% max HP in 2s (switch to the worst of them; a hidden one drops the lock so the threat logic re-evaluates).
   */
  const reviewHardTarget = (
    world: World,
    self: FighterState,
    current: FighterState | null,
    currentVanishedId: number | null,
    selfRange: number,
    scanRange: number,
  ): { readonly target: FighterState | null; readonly switched: boolean; readonly dropLock: boolean } => {
    const now = world.tick;
    const curId = current?.id ?? currentVanishedId;
    let best: FighterState | null = null;
    let bestScore = -Infinity;
    let bestHitter: FighterState | null = null;
    let bestHitterScore = -Infinity;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      if (!isFighterActive(e)) continue;
      const d = hypot2(e.x - self.x, e.z - self.z);
      const hitting = isEnemyHittingSelf(e, self, now);
      if (d > (hitting ? Math.max(TAM_LO_TARGET_SCORE_RADIUS, scanRange) : scanRange) && e.id !== curId) continue;
      const sc = scoreHardTarget(world, self, e, selfRange, now);
      if (sc > bestScore + 1e-6 || (Math.abs(sc - bestScore) <= 1e-6 && best !== null && e.id < best.id)) {
        bestScore = sc;
        best = e;
      }
      if (e.id !== curId && hitting && d <= selfRange + 0.5 && sc > bestHitterScore) {
        bestHitterScore = sc;
        bestHitter = e;
      }
    }
    if (curId === null) return { target: best, switched: false, dropLock: false };

    // (c) drained by non-targets while chasing. 29: only after the 1s target commitment, and only toward an enemy
    // that out-damages the current target by 25% - two enemies both hitting us made the lock swap every tick.
    const nonTargetDmg = recentDamageTaken(now, -1, curId);
    const curTargetDmg = recentDamageTaken(now, curId);
    if (nonTargetDmg > self.maxHp * TAM_LO_TARGET_DRAIN_FRAC && now - lockTrackSince >= TAM_LO_DECISION_COMMIT_TICKS) {
      let worst: FighterState | null = null;
      let worstDmg = 0;
      let hiddenWorse = false;
      for (const [aid] of recentHitSources) {
        if (aid === curId) continue;
        const dmg = recentDamageTaken(now, aid);
        if (dmg <= worstDmg) continue;
        const f = visibleEnemiesScratch.find((v) => v.id === aid) ?? null;
        worstDmg = dmg;
        worst = f;
        hiddenWorse = f === null;
      }
      if (
        worst !== null &&
        worstDmg > curTargetDmg * 1.25 &&
        hypot2(worst.x - self.x, worst.z - self.z) <= Math.max(TAM_LO_TARGET_SCORE_RADIUS, scanRange)
      ) {
        lastTargetSwitchReason = 'drained_by_other';
        return { target: worst, switched: true, dropLock: false };
      }
      if (hiddenWorse) {
        lastTargetSwitchReason = 'drained_by_hidden';
        return { target: null, switched: true, dropLock: true };
      }
    }
    // (b) chasing far out of range while someone else hits us in range
    const curOutOfRange =
      current === null || hypot2(current.x - self.x, current.z - self.z) >= selfRange + TAM_LO_TARGET_OUT_OF_RANGE_SWITCH_M;
    if (curOutOfRange && bestHitter !== null) {
      lastTargetSwitchReason = 'hit_while_chasing';
      return { target: bestHitter, switched: true, dropLock: false };
    }
    if (current === null) return { target: null, switched: false, dropLock: false };
    // 21d (d) focus: a group-killable enemy (<= 2.5s) is taken at once when the current one is not
    if (
      best !== null &&
      best.id !== current.id &&
      isTeamFocusKill(world, self, best) &&
      !isTeamFocusKill(world, self, current) &&
      hypot2(best.x - self.x, best.z - self.z) <= selfRange + 4.0
    ) {
      lastTargetSwitchReason = 'focus_kill';
      return { target: best, switched: true, dropLock: false };
    }
    // (a) clearly better target after the minimum hold
    if (best !== null && best.id !== current.id && now - lockTrackSince >= TAM_LO_TARGET_MIN_HOLD_TICKS) {
      const curScore = scoreHardTarget(world, self, current, selfRange, now);
      if (bestScore >= curScore * TAM_LO_TARGET_SWITCH_RATIO) {
        lastTargetSwitchReason = 'better_score';
        return { target: best, switched: true, dropLock: false };
      }
    }
    return { target: current, switched: false, dropLock: false };
  };

  /** Visible enemies plus recent hidden attackers (proxy at their inferred spot) within 12 m: the advantage list. */
  const collectAdvantageEnemies = (world: World, self: FighterState): FighterState[] => {
    const out: FighterState[] = visibleEnemiesScratch.slice();
    for (const [aid, h] of recentHitSources) {
      if (world.tick - h.tick > TAM_LO_RECENT_ATTACKER_TICKS || isVisibleNow(aid)) continue;
      const rec = lastSeenEnemies.get(aid);
      const atk = findFighterFast(world.fighters, aid);
      if (!atk || !isFighterActive(atk) || rec === undefined || rec.searched) continue;
      if (hypot2(rec.x - self.x, rec.z - self.z) > TAM_LO_TARGET_SCORE_RADIUS) continue;
      out.push({ ...atk, x: rec.x, z: rec.z, hp: rec.hp, shield: rec.shield, maxHp: rec.maxHp, targetId: null });
    }
    return out;
  };

  /** Next move point toward `wp` that keeps >= 3 m from every non-target enemy when a <= +4 m detour exists. */
  const avoidNonTargetsOnApproach = (
    world: World,
    self: FighterState,
    target: FighterState,
    wp: { x: number; z: number },
    opts: TamLoClampOpts,
  ): { x: number; z: number } => {
    const avoid: TamLoPoint[] = [];
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      if (e.id === target.id || !isFighterActive(e)) continue;
      if (hypot2(e.x - self.x, e.z - self.z) > 20) continue;
      avoid.push({ x: e.x, z: e.z });
    }
    if (avoid.length === 0) return wp;
    const det = planTamLoDetourAroundEnemies(self.x, self.z, wp.x, wp.z, avoid);
    if (det === null) return wp;
    if (Math.abs(det.x - wp.x) < 1e-6 && Math.abs(det.z - wp.z) < 1e-6) return wp;
    return clampSafeTamLoPoint(det.x, det.z, world, self.teamId, opts);
  };

  const buildTamLoCombatObs = (self: FighterState, target: FighterState, world: World): AiObservation => {
    const isV2 = world.config.balance === 'v2';
    const selfView = toSelfView(self, selfViewScratch);
    const oppView = toOpponentView(target, isV2);

    nearbyAlliesScratch.length = 0;
    nearbyEnemiesScratch.length = 0;
    nearbyEnemiesScratch.push(oppView);

    const allyRadSq = 12.0 * 12.0;
    const enemyRadSq = 15.0 * 15.0;

    for (let i = 0; i < world.fighters.length; i += 1) {
      const f = world.fighters[i]!;
      if (f.id === self.id || f.teamId !== self.teamId || !isFighterActive(f)) continue;
      const dx = f.x - self.x;
      const dz = f.z - self.z;
      if (dx * dx + dz * dz <= allyRadSq) {
        nearbyAlliesScratch.push(toAllyView(f));
      }
    }
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      if (e.id === target.id) continue;
      const dx = e.x - self.x;
      const dz = e.z - self.z;
      if (dx * dx + dz * dz <= enemyRadSq) {
        nearbyEnemiesScratch.push(toOpponentView(e, isV2));
      }
    }

    return {
      tick: world.tick,
      round: world.round,
      phase: world.phase,
      arenaHalfSize: world.config.arenaHalfSize,
      obstacles: world.config.obstacles,
      tickRate: world.config.tickRate,
      hpPotionHeal: 0,
      potionCooldownTicks: world.config.potionCooldownTicks,
      kepWindowTicks: world.config.kepWindowTicks,
      kepBankExpireTicks: world.config.kepBankExpireTicks,
      mode: world.config.mode,
      self: selfView,
      opponent: oppView,
      allies: nearbyAlliesScratch,
      enemies: nearbyEnemiesScratch,
    };
  };

  const findThreateningEnemyStructure = (
    world: World,
    self: FighterState,
    opts?: TamLoClampOpts,
  ): StructureState | null => {
    let worst: StructureState | null = null;
    let worstDist = Infinity;
    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (s.teamId === self.teamId || !isStructureActive(s)) continue;
      const d = hypot2(self.x - s.x, self.z - s.z);
      const safeR = getEnemyTowerSafeRadius(world, s, self.teamId, opts);
      if (safeR <= 0 && !(s.targetId === self.id && !opts?.allowDiveByBurst)) continue;
      const targetedByTower = s.targetId === self.id;
      const unsafeInside = safeR > 0 && d <= safeR;
      if (targetedByTower || unsafeInside) {
        if (targetedByTower && (!worst || worst.targetId !== self.id || d < worstDist)) {
          worst = s;
          worstDist = d;
        } else if (!worst || (worst.targetId !== self.id && d < worstDist)) {
          worst = s;
          worstDist = d;
        }
      }
    }
    return worst;
  };

  const isMinionSafeToAttack = (
    world: World,
    self: FighterState,
    m: MinionState,
    normalRange: number,
    avoidBushes: boolean,
  ): boolean => {
    const dx = self.x - m.x;
    const dz = self.z - m.z;
    const d = hypot2(dx, dz);
    let standX = self.x;
    let standZ = self.z;
    if (d > normalRange - 0.15 && d > 1e-4) {
      const need = Math.max(0.4, normalRange - 0.25);
      standX = m.x + (dx / d) * need;
      standZ = m.z + (dz / d) * need;
    }
    if (activeHoldTowerZone !== null && hypot2(standX - activeHoldTowerZone.x, standZ - activeHoldTowerZone.z) <= activeHoldTowerZone.r + 0.05) {
      return false;
    }
    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (s.teamId === self.teamId || !isStructureActive(s) || s.structureKind !== 'tower') continue;
      if (isEnemyTowerSafeToEnter(world, s, self.teamId)) continue;
      // 100: what counts is where WE stand to hit it: outside the danger ring (attack radius + 1.5m) is safe ground. The old
      // rule (stand and minion outside the 15.5m+ exit ring) made melee heroes ignore a whole wave 13..18m from the tower.
      if (hypot2(standX - s.x, standZ - s.z) <= (exitingTowers.has(s.id) ? towerExitRadius(s) : towerDangerRadius(s)) + 0.35) return false;
    }
    const enemyFnt = TAM_LO_FOUNTAINS[self.teamId === 0 ? 1 : 0];
    if (hypot2(standX - enemyFnt.x, standZ - enemyFnt.z) <= TAM_LO_FOUNTAIN_RADIUS + 1.2) {
      return false;
    }
    if (avoidBushes) {
      const bi = getTamLoBushIndex(standX, standZ);
      if (bi >= 0 && suspectedBushes.has(bi)) return false;
    }
    return true;
  };

  const findPushableEnemyStructure = (
    world: World,
    self: FighterState,
    activeLane: TamLoLaneId,
  ): StructureState | null => {
    let best: StructureState | null = null;
    let bestDist = Infinity;
    const enemyTeam: TeamId = self.teamId === 0 ? 1 : 0;
    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (s.teamId === self.teamId || !isStructureActive(s) || isStructureInvulnerable(world, s)) continue;
      const d = hypot2(s.x - self.x, s.z - self.z);
      // 33b: also join a nearby vulnerable barracks / nexus regardless of lane (e.g. wave pushing enemy nexus).
      let minionsAtNexus = false;
      if (s.structureKind === 'nexus' && d <= 42) {
        const reach = (s.attackRange > 0 ? effectiveStructureAttackRadius(s) : s.radius + 6) + 6.0;
        for (let m = 0; m < world.minions.length; m += 1) {
          const mn = world.minions[m]!;
          if (mn.teamId === self.teamId && isMinionActive(mn) && hypot2(mn.x - s.x, mn.z - s.z) <= reach) {
            minionsAtNexus = true;
            break;
          }
        }
      }
      const onLane =
        s.lane === activeLane ||
        (s.structureKind === 'nexus' && (d <= 42 || minionsAtNexus)) ||
        (hardBrain && s.structureKind === 'barracks' && d <= 24);
      if (!onLane) continue;
      if (!isEnemyTowerSafeToEnter(world, s, self.teamId) && !isTowerRetargetGrace(world, self, s)) continue;
      let enemyNearStruct = 0;
      for (let j = 0; j < visibleEnemiesScratch.length; j += 1) {
        const e = visibleEnemiesScratch[j]!;
        if (hypot2(e.x - s.x, e.z - s.z) <= TAM_LO_TOWER_PUSH_CLEAR_RADIUS + RANGE_EPS) {
          enemyNearStruct += 1;
        }
      }
      if (enemyNearStruct > 0) {
        if (!hardBrain) continue;
        // 33b: press the structure when our local force (incl. human player) clearly has the advantage.
        let alliesNear = 0;
        for (let j = 0; j < world.fighters.length; j += 1) {
          const a = world.fighters[j]!;
          if (a.teamId === self.teamId && isFighterActive(a) && hypot2(a.x - s.x, a.z - s.z) <= 18.0) {
            alliesNear += 1;
          }
        }
        const barracksHere = analyzeEnemyBarracksState(world, self.teamId);
        const baseFinishHere = evaluateBaseFinishOpportunity(world, self, visibleEnemiesScratch, barracksHere);
        const localAdvantage =
          (alliesNear >= enemyNearStruct + 1 ||
            (minionsAtNexus && alliesNear >= enemyNearStruct) ||
            (baseFinishHere.commitAssault && (s.structureKind === 'nexus' || s.structureKind === 'barracks'))) &&
          self.hp / Math.max(1, self.maxHp) >= 0.42 &&
          enemyTeam !== self.teamId;
        if (!localAdvantage) continue;
      }
      if (d < bestDist) {
        bestDist = d;
        best = s;
      }
    }
    return best;
  };

  const computeHoldProgressForLane = (world: World, teamId: TeamId, lane: TamLoLaneId): number => {
    let bestTowerProg = -1;
    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (s.teamId !== teamId || !isStructureActive(s) || s.lane !== lane) continue;
      const p = getStructureProgress(s.id, teamId);
      if (p > bestTowerProg) bestTowerProg = p;
    }
    if (bestTowerProg >= 0) {
      return Math.max(8, bestTowerProg - 4.0);
    }
    return 16.0;
  };

  // ---------------------------------------------------------------------------------------------------------------------
  // 16aq smart-plan helpers (only reached when the tier config enables the matching flag)
  // ---------------------------------------------------------------------------------------------------------------------

  const isVisibleNow = (id: number): boolean => {
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      if (visibleEnemiesScratch[i]!.id === id) return true;
    }
    return false;
  };

  const intelOfVisible = (f: FighterState): TamLoEnemyIntel => {
    const rec = lastSeenEnemies.get(f.id);
    return tamLoIntelFromFighter(f, rec?.vx ?? 0, rec?.vz ?? 0);
  };

  /** Other enemies the team knows about near (x, z): visible heroes plus fresh (<= 3.5 s) last-seen memories. */
  const collectOtherIntel = (
    world: World,
    excludeId: number,
    x: number,
    z: number,
    out: TamLoEnemyIntel[],
  ): TamLoEnemyIntel[] => {
    out.length = 0;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      if (e.id !== excludeId && hypot2(e.x - x, e.z - z) <= 12) out.push(intelOfVisible(e));
    }
    for (const [id, rec] of lastSeenEnemies) {
      if (id === excludeId || isVisibleNow(id) || world.tick - rec.tick > 168) continue;
      if (hypot2(rec.x - x, rec.z - z) > 12) continue;
      out.push({
        id,
        x: rec.x,
        z: rec.z,
        vx: 0,
        vz: 0,
        hp: rec.hp,
        shield: rec.shield,
        maxHp: rec.maxHp,
        characterId: rec.characterId,
        dmgMult: rec.dmgMult,
        defMult: rec.defMult,
      });
    }
    return out;
  };
  const otherIntelScratch: TamLoEnemyIntel[] = [];

  /** Idle detection (Sec 1): no damage dealt, no movement progress and no healing for `idleReplanTicks` -> force a re-plan. */
  const updateIdleTracking = (world: World, self: FighterState, cfg: TamLoLevelConfig): void => {
    const now = world.tick;
    if (lastProgressTick < 0) {
      lastProgressTick = now;
      idleAnchorX = self.x;
      idleAnchorZ = self.z;
      return;
    }
    if (hypot2(self.x - idleAnchorX, self.z - idleAnchorZ) > 3.5) {
      idleAnchorX = self.x;
      idleAnchorZ = self.z;
      lastProgressTick = now;
    }
    const fountain = TAM_LO_FOUNTAINS[self.teamId];
    const atFountain = hypot2(self.x - fountain.x, self.z - fountain.z) <= TAM_LO_FOUNTAIN_RADIUS;
    if (
      self.cast !== null ||
      self.recallTicks > 0 ||
      macroMode === 'ambush' ||
      (atFountain && (self.hp < self.maxHp || isFighterShopping(self, fountain)))
    ) {
      lastProgressTick = now;
    }
    if (now - Math.max(lastProgressTick, lastDamageDealtTick) > cfg.idleReplanTicks) {
      lastProgressTick = now;
      idleAdvance = true;
      intentCommitUntil = -1;
      decisionCommitUntil = -1;
      lastMacroEvalTick = -1000;
      idleRescueUntil = now + 288;
    }
  };

  /** 22b: inside a living own tower ring, or behind the own tower line (nearer home than the nearest own tower). */
  const inOwnSafeZone = (world: World, self: FighterState, x: number, z: number): boolean => {
    const home = TAM_LO_HOMES[self.teamId];
    if (hypot2(x - home.x, z - home.z) <= TAM_LO_FOUNTAIN_RADIUS + 6) return true;
    let nearest: StructureState | null = null;
    let nearestD = Infinity;
    for (let i = 0; i < world.structures.length; i += 1) {
      const st = world.structures[i]!;
      if (st.teamId !== self.teamId || st.structureKind !== 'tower' || !isStructureActive(st)) continue;
      const d = hypot2(x - st.x, z - st.z);
      if (d <= effectiveStructureAttackRadius(st)) return true;
      if (d < nearestD) {
        nearestD = d;
        nearest = st;
      }
    }
    if (nearest === null) return false;
    return hypot2(x - home.x, z - home.z) <= hypot2(nearest.x - home.x, nearest.z - home.z) - 2.0;
  };

  /**
   * 22b safe recall (hard): (a) no visible enemy hero within 22m, (b) no remembered / hidden-attacker enemy within 18m
   * seen in the last 4s, (c) standing in the own safe zone, (d) the nearest such enemy is farther than its run speed x
   * the recall time + 4m, and after a cancelled recall we moved >= 8m or stand in an own tower ring.
   */
  const isHardRecallSafe = (world: World, self: FighterState): boolean => {
    const now = world.tick;
    let nearestThreat = Infinity;
    let threatSpeed = 0;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      if (!isFighterActive(e)) continue;
      const d = hypot2(e.x - self.x, e.z - self.z);
      if (d <= TAM_LO_SAFE_RECALL_VIS_M) return false;
      if (d < nearestThreat) {
        nearestThreat = d;
        threatSpeed = estimateBotTravelSpeedPerRealSec(world, e);
      }
    }
    for (const [id, rec] of lastSeenEnemies) {
      if (now - rec.tick > TAM_LO_SAFE_RECALL_MEM_TICKS) continue;
      const f = findFighterFast(world.fighters, id);
      if (!f || !isFighterActive(f) || f.teamId === self.teamId) continue;
      const d = hypot2(rec.x - self.x, rec.z - self.z);
      if (d <= TAM_LO_SAFE_RECALL_MEM_M) return false;
      if (d < nearestThreat) {
        nearestThreat = d;
        threatSpeed = estimateBotTravelSpeedPerRealSec(world, f);
      }
    }
    for (const [aid, h] of recentHitSources) {
      if (now - h.tick <= TAM_LO_SAFE_RECALL_MEM_TICKS && !isVisibleNow(aid)) {
        const rec = lastSeenEnemies.get(aid);
        if (rec === undefined || hypot2(rec.x - self.x, rec.z - self.z) <= TAM_LO_SAFE_RECALL_MEM_M) return false;
      }
    }
    if (!inOwnSafeZone(world, self, self.x, self.z)) return false;
    if (nearestThreat < Infinity && nearestThreat < threatSpeed * TAM_LO_RECALL_REAL_SEC + TAM_LO_SAFE_RECALL_MARGIN_M) return false;
    if (recallCancelPos !== null) {
      let inRing = false;
      for (let i = 0; i < world.structures.length; i += 1) {
        const st = world.structures[i]!;
        if (st.teamId !== self.teamId || st.structureKind !== 'tower' || !isStructureActive(st)) continue;
        if (hypot2(self.x - st.x, self.z - st.z) <= effectiveStructureAttackRadius(st)) inRing = true;
      }
      if (!inRing && hypot2(self.x - recallCancelPos.x, self.z - recallCancelPos.z) < TAM_LO_RECALL_RETRY_MOVE_M) return false;
      recallCancelPos = null;
    }
    return true;
  };

  /** 22b: the safe recall point: behind the own tower nearest to us (4m toward home), or the fountain. */
  const hardSafeRecallPoint = (world: World, self: FighterState): TamLoPoint => {
    const home = TAM_LO_HOMES[self.teamId];
    const selfHomeD = hypot2(self.x - home.x, self.z - home.z);
    let best: StructureState | null = null;
    let bestD = Infinity;
    for (let i = 0; i < world.structures.length; i += 1) {
      const st = world.structures[i]!;
      if (st.teamId !== self.teamId || st.structureKind !== 'tower' || !isStructureActive(st)) continue;
      // only towers between us and home (or the one we stand at): never walk forward to recall
      if (hypot2(st.x - home.x, st.z - home.z) > selfHomeD + 4.0) continue;
      const d = hypot2(st.x - self.x, st.z - self.z);
      if (d < bestD) {
        bestD = d;
        best = st;
      }
    }
    if (best === null) return { x: TAM_LO_FOUNTAINS[self.teamId].x, z: TAM_LO_FOUNTAINS[self.teamId].z };
    const hx = home.x - best.x;
    const hz = home.z - best.z;
    const hl = hypot2(hx, hz) || 1;
    const p = nearestTamLoWalkablePoint(
      best.x + (hx / hl) * TAM_LO_SAFE_RECALL_BACK_M,
      best.z + (hz / hl) * TAM_LO_SAFE_RECALL_BACK_M,
      TAM_LO_BODY_RADIUS,
    );
    return { x: p.x, z: p.z };
  };

  /**
   * Sec 5: a recall spot is safe when no visible enemy hero is close (>= recallSafeEnemyRadius, or >= 10.5 m behind /
   * at our tower), no enemy tower reaches it, no enemy minion is next to us and we were not hit in the last ~0.75 s.
   */
  const isSafeRecallSpot = (
    world: World,
    self: FighterState,
    cfg: TamLoLevelConfig,
    enemyDist: number,
    minionDist: number,
    arrivedAt: { x: number; z: number } | null,
  ): boolean => {
    if (self.cast !== null) return false;
    if (hardBrain && !isHardRecallSafe(world, self)) return false;
    if (!cfg.safeRecall) {
      return enemyDist > TAM_LO_RECALL_SAFE_ENEMY_RADIUS && minionDist > TAM_LO_RECALL_SAFE_MINION_RADIUS;
    }
    if (world.tick - lastDamagedTick < 36) return false;
    const home = TAM_LO_HOMES[self.teamId];
    const selfHomeDist = hypot2(self.x - home.x, self.z - home.z);
    let behindTower = false;
    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (!isStructureActive(s) || s.structureKind !== 'tower') continue;
      const d = hypot2(self.x - s.x, self.z - s.z);
      if (s.teamId !== self.teamId) {
        if (!isEnemyTowerSafeToEnter(world, s, self.teamId) && d <= effectiveStructureAttackRadius(s) + 1.5) return false;
      } else if (d <= 13 && selfHomeDist <= hypot2(s.x - home.x, s.z - home.z) + 1.5) {
        behindTower = true;
      }
    }
    const arrived = arrivedAt !== null && hypot2(self.x - arrivedAt.x, self.z - arrivedAt.z) <= 3.5;
    const enemyClear = enemyDist > cfg.recallSafeEnemyRadius || ((behindTower || arrived) && enemyDist > 10.5);
    if (!enemyClear) return false;
    return minionDist > (behindTower || arrived ? 4.5 : TAM_LO_RECALL_SAFE_MINION_RADIUS);
  };

  const laneDistanceOf = (x: number, z: number, lane: TamLoLaneId): number =>
    projectOntoTeamLane(x, z, 0, lane).distToLane;

  const nearestLaneOfPoint = (x: number, z: number, maxDist: number): TamLoLaneId | null => {
    let best: TamLoLaneId | null = null;
    let bestD = maxDist;
    for (let i = 0; i < LANES.length; i += 1) {
      const d = laneDistanceOf(x, z, LANES[i]!);
      if (d <= bestD) {
        bestD = d;
        best = LANES[i]!;
      }
    }
    return best;
  };

  const lanesAdjacent = (a: TamLoLaneId, b: TamLoLaneId): boolean => a !== b && (a === 'mid' || b === 'mid');

  interface AssistPlan {
    readonly allyId: number;
    readonly lane: TamLoLaneId;
    readonly dest: { x: number; z: number };
  }

  /**
   * Sec 2: should this bot leave its lane to help an adjacent lane? Ally low and fought, ally outnumbered, an enemy
   * diving an ally tower, or a low-HP overextended visible enemy. Conditions are looser when `continuing`.
   */
  const evaluateAssist = (
    world: World,
    self: FighterState,
    cfg: TamLoLevelConfig,
    ownLane: TamLoLaneId,
    continuing: boolean,
    nearestVisEnemyDist: number,
  ): AssistPlan | null => {
    const hpFrac = self.hp / Math.max(1, self.maxHp);
    if (hpFrac < cfg.assistMinHpFrac - (continuing ? 0.1 : 0) || healingToFull) return null;
    const fountain = TAM_LO_FOUNTAINS[self.teamId];
    if (hypot2(self.x - fountain.x, self.z - fountain.z) <= TAM_LO_FOUNTAIN_RADIUS) return null;
    if (nearestVisEnemyDist <= 18) return null; // own lane is not quiet
    for (const [sid] of recentStructHits) {
      const st = world.structures.find((q) => q.id === sid);
      if (st && st.teamId === self.teamId && st.lane === ownLane) return null; // own tower is being hit
    }
    // at most `assistMaxRoamers` bots of the team away from their lane at once (this bot included)
    let others = 0;
    for (let i = 0; i < world.fighters.length; i += 1) {
      const f = world.fighters[i]!;
      if (f.teamId !== self.teamId || f.id === self.id || !isFighterActive(f)) continue;
      const role = assignedTeamRoles.get(f.id);
      if (role === undefined) continue;
      const fnt = TAM_LO_FOUNTAINS[self.teamId];
      if (hypot2(f.x - fnt.x, f.z - fnt.z) <= 22) continue; // freshly (re)spawned / shopping, not roaming
      if (role === 'roam' || laneDistanceOf(f.x, f.z, role) > 18) others += 1;
    }
    if (others + 1 > cfg.assistMaxRoamers) return null;

    const speed =
      (self.moveSpeed / world.config.tickRate) *
      (self.kinhCongTicks > 0 ? kinhCongSpeedMultOf(self) : 1) *
      (self.cuongKhiTicks > 0 ? CUONG_KHI_SPEED_MULT : 1);
    const maxWalk = cfg.assistMaxWalkTicks * (continuing ? 1.25 : 1);
    let best: AssistPlan | null = null;
    let bestScore = -Infinity;

    for (let i = 0; i < world.fighters.length; i += 1) {
      const a = world.fighters[i]!;
      if (a.teamId !== self.teamId || a.id === self.id || !isFighterActive(a)) continue;
      const aLane = nearestLaneOfPoint(a.x, a.z, 16);
      if (aLane === null || !lanesAdjacent(ownLane, aLane)) continue;
      let enemiesNear = 0;
      let enemyDps = 0;
      for (let j = 0; j < visibleEnemiesScratch.length; j += 1) {
        const e = visibleEnemiesScratch[j]!;
        if (hypot2(e.x - a.x, e.z - a.z) <= 13) {
          enemiesNear += 1;
          enemyDps += heroDpsPerTick(e.characterId) * fighterDmgMult(e) * 0.75;
        }
      }
      if (enemiesNear === 0) continue;
      let alliesNear = 1;
      for (let j = 0; j < world.fighters.length; j += 1) {
        const f = world.fighters[j]!;
        if (f.teamId === self.teamId && f.id !== a.id && f.id !== self.id && isFighterActive(f) && hypot2(f.x - a.x, f.z - a.z) <= 10) {
          alliesNear += 1;
        }
      }
      const low = a.hp / Math.max(1, a.maxHp) <= 0.55;
      const outnumbered = enemiesNear >= 2 && enemiesNear > alliesNear;
      let dive = false;
      for (const [sid, rec] of recentStructHits) {
        const st = world.structures.find((q) => q.id === sid);
        if (st && st.teamId === self.teamId && st.lane === aLane && isVisibleNow(rec.attackerId)) dive = true;
      }
      if (!low && !outnumbered && !dive) continue;
      const walk = hypot2(a.x - self.x, a.z - self.z) / Math.max(1e-6, speed);
      if (walk > maxWalk) continue;
      if (!continuing && low && !outnumbered) {
        // the fight must plausibly still be on when we arrive
        const timeToDie = (a.hp + a.shield) / Math.max(1e-6, enemyDps * fighterDefMult(a));
        if (walk > timeToDie + 144) continue;
      }
      const score =
        (low ? 3 : 0) + (outnumbered ? 2 : 0) + (dive ? 2 : 0) + (continuing && roamAllyId === a.id ? 1.5 : 0) - walk / 240;
      if (score > bestScore) {
        bestScore = score;
        best = { allyId: a.id, lane: aLane, dest: { x: a.x, z: a.z } };
      }
    }

    // kill opportunity: a low-HP, overextended, visible enemy hero alone on an adjacent lane
    for (let j = 0; j < visibleEnemiesScratch.length; j += 1) {
      const e = visibleEnemiesScratch[j]!;
      if ((e.hp + e.shield) / Math.max(1, e.maxHp) > 0.4) continue;
      const eLane = nearestLaneOfPoint(e.x, e.z, 14);
      if (eLane === null || !lanesAdjacent(ownLane, eLane)) continue;
      let nearOwnTower = false;
      for (let k = 0; k < world.structures.length; k += 1) {
        const st = world.structures[k]!;
        if (st.teamId === e.teamId && isStructureActive(st) && st.structureKind === 'tower') {
          if (hypot2(e.x - st.x, e.z - st.z) <= towerDangerRadius(st) + 2) nearOwnTower = true;
        }
      }
      if (nearOwnTower) continue;
      let friends = 0;
      for (let k = 0; k < visibleEnemiesScratch.length; k += 1) {
        const o = visibleEnemiesScratch[k]!;
        if (o.id !== e.id && hypot2(o.x - e.x, o.z - e.z) <= 10) friends += 1;
      }
      if (friends > 0) continue;
      const walk = hypot2(e.x - self.x, e.z - self.z) / Math.max(1e-6, speed);
      if (walk > maxWalk) continue;
      const score = 2.5 - walk / 240;
      if (score > bestScore) {
        bestScore = score;
        best = { allyId: -1, lane: eLane, dest: { x: e.x, z: e.z } };
      }
    }
    return best;
  };

  /** Walk through a brush when it lies along the way (not a big detour, not a suspected ambush spot). */
  const pickRouteBush = (self: FighterState, dest: { x: number; z: number }): BushMeta | null => {
    const total = hypot2(dest.x - self.x, dest.z - self.z);
    if (total < 22) return null;
    let best: BushMeta | null = null;
    let bestDetour = 1.12;
    for (const bm of BUSH_META) {
      if (suspectedBushes.has(bm.id)) continue;
      const d1 = hypot2(bm.cx - self.x, bm.cz - self.z);
      const d2 = hypot2(dest.x - bm.cx, dest.z - bm.cz);
      if (d1 < 6 || d2 < 8) continue;
      const detour = (d1 + d2) / total;
      if (detour < bestDetour) {
        bestDetour = detour;
        best = bm;
      }
    }
    return best;
  };

  /**
   * Sec 6: an enemy vanished next to / into a brush within `brushMemoryTicks`. Search it when the chase is still on and
   * we are healthy enough, otherwise back off and keep away from that brush (possible ambush). Returns true when it
   * set the intent for this plan.
   */
  const tryBrushMemory = (
    world: World,
    self: FighterState,
    cfg: TamLoLevelConfig,
    selfHpFrac: number,
    nearestVisEnemyDist = Infinity,
  ): boolean => {
    const enemyIn12m = cfg.enemyAwarenessRadiusM > 0 && nearestVisEnemyDist <= cfg.enemyAwarenessRadiusM;
    const maxAge = cfg.vanishPredictTicks > 0 ? Math.min(cfg.brushMemoryTicks, cfg.vanishPredictTicks) : cfg.brushMemoryTicks;
    let bestId = -1;
    let bestRec: LastSeenEnemyRecord | null = null;
    let bestBush = -1;
    let bestPred: { readonly x: number; readonly z: number; readonly bushIdx: number } | null = null;
    for (const [eid, rec] of lastSeenEnemies) {
      if (rec.searched) continue;
      const age = world.tick - rec.tick;
      if (age < 1 || age > maxAge || isVisibleNow(eid)) continue;
      const pred = predictTamLoEnemyPosition(rec, world.tick, maxAge);
      const bi = findVanishBush(rec) >= 0 ? findVanishBush(rec) : pred.bushIdx;
      if (bi < 0 && cfg.vanishPredictTicks <= 0) continue;
      if (bestRec === null || rec.tick > bestRec.tick || (rec.tick === bestRec.tick && eid < bestId)) {
        bestId = eid;
        bestRec = rec;
        bestBush = bi;
        bestPred = pred;
      }
    }
    if (bestRec === null || bestPred === null) {
      if (macroMode === 'search_bush') {
        macroMode = 'lane';
        macroModeEnteredTick = world.tick;
        cachedDest = null;
        searchEnemyId = null;
        searchBushIdx = -1;
        intentCommitUntil = world.tick;
      }
      return false;
    }

    // 19c Req 2: when enemy visible in 12m, forbidden to jump into bushes to search
    if (bestBush >= 0 && enemyIn12m) {
      return false;
    }

    if (bestBush >= 0) {
      const bush = BUSH_META.find((b) => b.id === bestBush);
      if (!bush) return false;
      // 19c: use predicted pos inside bush (or nearest rim to us) for chase eval
      let rimX = bestPred.x;
      let rimZ = bestPred.z;
      if (getTamLoBushIndex(rimX, rimZ) !== bestBush) {
        let rimBest = Infinity;
        for (const c of TAM_LO_BUSHES[bestBush]!.circles) {
          const dd = hypot2(c.x - self.x, c.z - self.z);
          if (dd < rimBest) {
            rimBest = dd;
            const k = dd > 1e-6 ? Math.max(0, dd - c.r * 0.8) / dd : 0;
            rimX = self.x + (c.x - self.x) * k;
            rimZ = self.z + (c.z - self.z) * k;
          }
        }
      }
      const intel: TamLoEnemyIntel = {
        id: bestId,
        x: rimX,
        z: rimZ,
        vx: bestRec.vx,
        vz: bestRec.vz,
        hp: bestRec.hp,
        shield: bestRec.shield,
        maxHp: bestRec.maxHp,
        characterId: bestRec.characterId,
        dmgMult: bestRec.dmgMult,
        defMult: bestRec.defMult,
      };
      const others = collectOtherIntel(world, bestId, bush.cx, bush.cz, otherIntelScratch);
      const chase = evaluateTamLoChase({ world, self, target: intel, others, windowTicks: cfg.chaseWindowTicks });
      if (selfHpFrac >= 0.45 && chase.feasible) {
        if (macroMode !== 'search_bush' || searchEnemyId !== bestId) {
          macroMode = 'search_bush';
          macroModeEnteredTick = world.tick;
          intentCommitUntil = world.tick + cfg.planCommitTicks;
          searchInsideSince = -1;
        }
        searchEnemyId = bestId;
        searchBushIdx = bestBush;
        cachedTargetId = null;
        cachedDest = getTamLoBushIndex(bestPred.x, bestPred.z) === bestBush ? { x: bestPred.x, z: bestPred.z } : { x: bush.cx, z: bush.cz };
        return true;
      }
      ghostAvoidUntil = world.tick + maxAge;
      if (hypot2(self.x - bush.cx, self.z - bush.cz) <= 12) {
        macroMode = 'disengage';
        macroModeEnteredTick = world.tick;
        cachedTargetId = null;
        cachedDest = pickRetreatDestination(world, self, cfg, baseLaneOf(), false);
        decisionCommitUntil = world.tick + cfg.chaseCommitTicks;
        decisionSnap = { hp: self.hp, allies: 0, enemies: 0 };
        return true;
      }
      return false;
    }

    // 19c: vanished into fog (not a bush), remember for 2s with velocity-predicted position
    if (isInEnemyCore(bestPred.x, bestPred.z, self.teamId)) return false;
    const fogIntel: TamLoEnemyIntel = {
      id: bestId,
      x: bestPred.x,
      z: bestPred.z,
      vx: bestRec.vx,
      vz: bestRec.vz,
      hp: bestRec.hp,
      shield: bestRec.shield,
      maxHp: bestRec.maxHp,
      characterId: bestRec.characterId,
      dmgMult: bestRec.dmgMult,
      defMult: bestRec.defMult,
    };
    const fogOthers = collectOtherIntel(world, bestId, bestPred.x, bestPred.z, otherIntelScratch);
    const fogChase = evaluateTamLoChase({ world, self, target: fogIntel, others: fogOthers, windowTicks: cfg.chaseWindowTicks });
    if (
      selfHpFrac >= 0.5 &&
      !fogChase.underTower &&
      fogChase.feasible &&
      hypot2(bestPred.x - self.x, bestPred.z - self.z) <= 18.0
    ) {
      macroMode = 'roam_gank';
      macroModeEnteredTick = world.tick;
      cachedTargetId = bestId;
      cachedDest = { x: bestPred.x, z: bestPred.z };
      return true;
    }
    return false;
  };

  const baseLaneOf = (): TamLoLaneId => (assignedRole === null || assignedRole === 'roam' ? 'mid' : assignedRole);

  /**
   * Sec 3: engage / chase or disengage decisively. Combines the 15 m advantage score with a short-window fight
   * estimate (kill chance, own survival, enemy tower cover) and keeps the decision for `chaseCommitTicks` unless
   * something big changes (HP swing, allies or enemies arrive).
   */
  const decideSmartEngage = (
    world: World,
    self: FighterState,
    cfg: TamLoLevelConfig,
    heroTarget: FighterState,
    adv: ReturnType<typeof computeTamLoCombatAdvantage>,
    canFinishLow: boolean,
    defendUnderOwnTower: boolean,
    holdHeroFight: boolean,
  ): boolean => {
    const now = world.tick;
    const intel = intelOfVisible(heroTarget);
    const others = collectOtherIntel(world, heroTarget.id, heroTarget.x, heroTarget.z, otherIntelScratch);
    const chase = evaluateTamLoChase({ world, self, target: intel, others, windowTicks: cfg.chaseWindowTicks });
    const bigChange =
      Math.abs(self.hp - decisionSnap.hp) >= 0.25 * self.maxHp ||
      adv.allyCount !== decisionSnap.allies ||
      adv.enemyCount > decisionSnap.enemies;
    const committed = now < decisionCommitUntil && !bigChange && (macroMode === 'fight' || macroMode === 'disengage');
    let engage: boolean;
    if (chase.underTower && !chase.feasible) {
      engage = false; // never chase under an alive enemy tower unless the kill is guaranteed
    } else if (committed) {
      engage = macroMode === 'fight';
    } else {
      const slack = macroMode === 'fight' ? 0.25 : 0; // hysteresis: keep a fight we are already in
      engage =
        chase.feasible ||
        defendUnderOwnTower ||
        ((adv.advantage + slack >= cfg.engageAdvantageThreshold || canFinishLow || holdHeroFight) && chase.survive);
    }
    if (!committed || (macroMode === 'fight') !== engage) {
      decisionCommitUntil = now + cfg.chaseCommitTicks;
      decisionSnap = { hp: self.hp, allies: adv.allyCount, enemies: adv.enemyCount };
    }
    return engage;
  };

  /** The pre-16aq non-combat plan: push a safe structure, du kích for the roam role, otherwise farm the lane. */
  const legacyNonCombatPlan = (
    world: World,
    self: FighterState,
    tier: TamLoDifficultyTier,
    myRole: TamLoRole,
    activeLane: TamLoLaneId,
    avoidBushes: boolean,
  ): void => {
    // Check pushable structure (Rule 5)
    const pushStruct = findPushableEnemyStructure(world, self, activeLane);
    if (pushStruct !== null) {
      macroMode = 'push';
      macroModeEnteredTick = world.tick;
      cachedTargetId = pushStruct.id;
      cachedAllowDiveStructId = pushStruct.id;
      cachedDest = { x: pushStruct.x, z: pushStruct.z };
    } else if (myRole === 'roam') {
      // Du kích opportunity check
      const stickyPrev = world.tick - roamLastSwitchTick < 288 ? roamOpportunityLane : null;
      const opp = evaluateDuKichOpportunity({
        world,
        self,
        visibleEnemies: visibleEnemiesScratch,
        suspectedBushes,
        avoidSuspected: avoidBushes,
        prevLane: stickyPrev,
      });
      if (opp !== null) {
        if (roamOpportunityLane !== opp.lane) {
          roamOpportunityLane = opp.lane;
          roamLastSwitchTick = world.tick;
        }
        const dEnemy = hypot2(opp.target.x - self.x, opp.target.z - self.z);
        const ambushRadius = tier === 'superHard' ? 7.5 : 8.5;
        if (dEnemy <= ambushRadius || (opp.bush && getTamLoBushIndex(self.x, self.z) === opp.bush.id && dEnemy <= 10.5)) {
          macroMode = 'fight';
          macroModeEnteredTick = world.tick;
          cachedTargetId = opp.target.id;
          cachedDest = null;
        } else if (opp.bush) {
          macroMode = 'ambush';
          macroModeEnteredTick = world.tick;
          cachedTargetId = null;
          cachedDest = { x: opp.bush.cx, z: opp.bush.cz };
        } else {
          macroMode = 'lane';
          cachedTargetId = null;
          cachedDest = null;
        }
      } else {
        roamOpportunityLane = null;
        macroMode = 'lane';
        cachedTargetId = null;
        cachedDest = null;
      }
    } else {
      // Standard laner (SuperHard may ambush in nearby safe lane bush when healthy & waiting)
      macroMode = 'lane';
      cachedTargetId = null;
      cachedDest = null;
    }
  };

  /**
   * 16aq Sec 1/2/6: purposeful non-combat planning. Brush memory first, then adjacent-lane assist, then the (committed)
   * push / farm intent. A new intent is kept for at least `planCommitTicks` unless danger or opportunity interrupts.
   */
  const planNonCombat = (
    world: World,
    self: FighterState,
    cfg: TamLoLevelConfig,
    tier: TamLoDifficultyTier,
    myRole: TamLoRole,
    activeLane: TamLoLaneId,
    avoidBushes: boolean,
    selfHpFrac: number,
    nearestVisEnemyDist: number,
    skipRoam = false,
  ): void => {
    const now = world.tick;
    if (hardBrain && nearestVisEnemyDist <= cfg.enemyAwarenessRadiusM && macroMode === 'ambush') {
      macroMode = 'lane';
      cachedDest = null;
      cachedTargetId = null;
      intentCommitUntil = now;
    }
    // a retreat is carried through its commitment window (no half-hearted back-and-forth with the lane plan)
    if (
      macroMode === 'disengage' &&
      now < decisionCommitUntil &&
      cachedDest !== null &&
      hypot2(self.x - cachedDest.x, self.z - cachedDest.z) > 3
    ) {
      return;
    }
    if (cfg.brushMemory && tryBrushMemory(world, self, cfg, selfHpFrac, nearestVisEnemyDist)) return;

    if (cfg.allyAssist && !skipRoam) {
      const wasRoam = macroMode === 'roam_gank';
      const plan = evaluateAssist(world, self, cfg, baseLaneOf(), wasRoam, nearestVisEnemyDist);
      if (plan !== null) {
        roamMiss = 0;
        roamAllyId = plan.allyId;
        roamTargetLane = plan.lane;
        cachedTargetId = null;
        cachedDest = plan.dest;
        if (!wasRoam) {
          macroMode = 'roam_gank';
          macroModeEnteredTick = now;
          intentCommitUntil = now + cfg.planCommitTicks;
        }
        return;
      }
      if (wasRoam) {
        roamMiss += 1;
        if (roamMiss < 3 && now < intentCommitUntil) return; // brief vision loss: keep walking
        // resolved: go back to the own lane, or push the lane we arrived at
        if (roamTargetLane !== null && laneDistanceOf(self.x, self.z, roamTargetLane) <= 16) {
          assistLane = roamTargetLane;
          assistLaneUntil = now + 14 * TAM_LO_TICKS_PER_REAL_SEC;
        }
        roamAllyId = null;
        roamTargetLane = null;
        roamMiss = 0;
        cachedDest = null;
        macroMode = 'lane';
        macroModeEnteredTick = now;
        intentCommitUntil = now;
      }
    }

    if (now < intentCommitUntil && (macroMode === 'lane' || macroMode === 'push' || macroMode === 'ambush')) {
      if (macroMode !== 'push') return;
      const still = findPushableEnemyStructure(world, self, activeLane);
      if (still !== null && still.id === cachedTargetId) return;
    }

    const prevMode = macroMode;
    const blockBushPlan = avoidBushes || (hardBrain && nearestVisEnemyDist <= 14.0);
    legacyNonCombatPlan(world, self, tier, myRole, activeLane, blockBushPlan);
    if (hardBrain && nearestVisEnemyDist <= 14.0 && macroMode === 'ambush') {
      macroMode = 'lane';
      cachedDest = null;
      cachedTargetId = null;
    }
    if (macroMode !== prevMode) intentCommitUntil = now + cfg.planCommitTicks;
  };

  const shopper = createTamLoShopper({
    // 25: Mắt canh (normal+): the jungler keeps 2, lane bots 1
    wardTarget: (world, self) => {
      const jc = TAM_LO_JUNGLE_CONFIG[resolveTamLoTier(self, difficulty)];
      if (!jc.wards) return 0;
      return assignedRole === 'roam' ? jc.junglerWardsHeld : jc.lanerWardsHeld;
    },
  });

  // -------------------------------------------------------------------------------------------------------------------
  // 25: jungler (the 'roam' role) + objectives + Mắt canh wards. Pure helpers live in aiTamLoJungle.ts, numbers in
  // TAM_LO_JUNGLE_CONFIG (aiConfig.ts). Decisions run on the re-evaluation cadence; execution is cheap per tick.
  // -------------------------------------------------------------------------------------------------------------------
  type JungleMode = 'none' | 'clear' | 'gank' | 'invade' | 'objective' | 'group' | 'helper' | 'laneCamp' | 'warnBack';
  let jMode: JungleMode = 'none';
  let jCamp = -1;
  let jRoute: number[] = [];
  let jGankLane: TamLoLaneId | null = null;
  let jGankTargetId: number | null = null;
  let jGankStart = -1;
  let jLastGankTick = -1_000_000;
  let jObjAbortUntil = -1;
  let jInvadeCamp = -1;
  let jInvadeWardDone = false;
  let jLate = false;
  let jPlanTick = -1_000_000;
  let jActiveTick = -1;
  let jReason = '';
  let jEnemyRoamId: number | null = null;
  let jEnemyRolesTick = -1_000_000;
  let lastWardTick = -1_000_000;
  let wardCheckTick = -1_000_000;
  let lastWardReason = '';
  let jGroupPt: TamLoPoint | null = null;
  /** 28: camps the start rule refused, per camp index: skipped by the route planner until this tick. */
  const jCampSkipUntil = new Map<number, number>();
  /** 31: waiting at an objective pit for allies: camp and first tick at the waiting spot (-1 = not waiting). */
  let jObjWaitCamp = -1;
  let jObjWaitSince = -1;
  /** 31: last distance sample of each ally to the pit we wait at (who is on the way). */
  const jAllyPitDist = new Map<number, { d: number; tick: number; approaching: boolean }>();
  /** 31: a helper keeps its helper job for this camp once chosen (no list reshuffle pulling it away). */
  let jHelperCamp = -1;
  let jHelperGiveUpUntil = -1;

  const resetJungleState = (): void => {
    jMode = 'none';
    jCamp = -1;
    jRoute = [];
    jGankTargetId = null;
    jGankStart = -1;
    jInvadeCamp = -1;
    jInvadeWardDone = false;
    jPlanTick = -1_000_000;
    jCampSkipUntil.clear();
  };

  const jungleSpeedPerTick = (world: World, self: FighterState): number =>
    (self.moveSpeed * tamLoItemSpeedMult(world, self)) / Math.max(1, world.config.tickRate);

  /** Enemy hero targetable by our team right now. */
  const monsterVisible = (world: World, self: FighterState, m: MonsterState): boolean =>
    isActorVisibleToTeam(world, m, self.teamId);

  /** 28: clear estimate of camp `campIdx` for this bot (its DPS / defence now). */
  const campFightEstimate = (world: World, self: FighterState, campIdx: number): TamLoCampFightEstimate =>
    estimateTamLoCampFight(
      campMonstersOf(world, campIdx),
      heroDpsPerTick(self.characterId) * fighterDmgMult(self) * TAM_LO_CAMP_DPS_EFFICIENCY,
      fighterDefMult(self),
    );

  /** 28: the bot is already in this camp's fight (it hits a monster of it, or a monster of it hits the bot). */
  const isEngagedInCamp = (world: World, self: FighterState, campIdx: number): boolean => {
    if ((world.tamLo?.camps[campIdx]?.mode ?? 0) !== 1) return false;
    for (const m of campMonstersOf(world, campIdx)) {
      if (m.targetId === self.id || self.targetId === m.id) return true;
      for (const d of m.damagers) if (d.id === self.id) return true;
    }
    return false;
  };

  /**
   * Fight one camp: AoE on 2+ monsters, burst held to secure a buff / boss next to an enemy hero, ranged kite.
   * 28: `gate` (solo clears): a camp not engaged yet is only started when the clear estimate passes the start rule
   * (expected damage taken < 70% of HP + potion heals); otherwise null (the caller picks something else).
   */
  const execCampFight = (
    world: World,
    self: FighterState,
    campIdx: number,
    jc: TamLoJungleLevelConfig,
    clampOpts: TamLoClampOpts,
    gate = false,
  ): Command[] | null => {
    const camp = TAM_LO_JUNGLE_CAMPS[campIdx]!;
    const ms = campMonstersOf(world, campIdx);
    const cmds: Command[] = [];
    if (ms.length === 0) {
      // waiting for the (re)spawn: stand at the camp edge toward our home
      const h = TAM_LO_HOMES[self.teamId];
      const dh = hypot2(h.x - camp.x, h.z - camp.z) || 1;
      // never stand still while waiting: swap between two spots 1.5m apart every 2.5s
      const side = Math.floor(world.tick / 120) % 2 === 0 ? 1 : -1;
      const wx = camp.x + ((h.x - camp.x) / dh) * 3 - ((h.z - camp.z) / dh) * 1.5 * side;
      const wz = camp.z + ((h.z - camp.z) / dh) * 3 + ((h.x - camp.x) / dh) * 1.5 * side;
      if (hypot2(wx - self.x, wz - self.z) > 0.8) issueSafeMove(self, world, wx, wz, cmds, clampOpts, true, { bypassSafeNav: hypot2(wx - self.x, wz - self.z) <= 20 });
      return cmds;
    }
    if (gate && !isEngagedInCamp(world, self, campIdx)) {
      const est = campFightEstimate(world, self, campIdx);
      if (!shouldStartTamLoCamp(est, self.hp + self.shield, tamLoPotionHealOver(self, est.killTicks))) {
        jReason = 'camp_too_strong';
        return null;
      }
    }
    // target: the monster hitting us, else the lowest HP one (ties: lower id)
    let tgt: MonsterState | null = null;
    for (const m of ms) {
      if (m.targetId === self.id && (tgt === null || m.hp < tgt.hp)) tgt = m;
    }
    if (tgt === null) {
      for (const m of ms) {
        if (m.monsterKind === 'daMieu') {
          tgt = m;
          break;
        }
        if (tgt === null || m.hp < tgt.hp || (m.hp === tgt.hp && m.id < tgt.id)) tgt = m;
      }
    }
    const m = tgt!;
    const dist = hypot2(m.x - self.x, m.z - self.z);
    if (!monsterVisible(world, self, m) || dist > camp.leash + 4) {
      issueSafeMove(self, world, m.x, m.z, cmds, clampOpts, true, { bypassSafeNav: dist <= 20 });
      return cmds;
    }
    if (self.cast !== null) return cmds;
    const ext = bossExtraRadius(m as unknown as StructureState);
    const normalSk = getSkillFor(self, NORMAL_SKILL.id) ?? NORMAL_SKILL;
    const normalRange = effectiveRange(self, normalSk, world.config.balance, world.config.mode);
    // ranged kite: a melee monster on us -> step back inside the leash (monsters walk 4.5, heroes 7)
    if (normalRange >= 5 && m.targetId === self.id && dist < 2.6 && m.monsterKind !== 'daMieu') {
      const ax = self.x - m.x;
      const az = self.z - m.z;
      const al = hypot2(ax, az) || 1;
      let kx = m.x + (ax / al) * Math.min(normalRange * 0.75, 5.5);
      let kz = m.z + (az / al) * Math.min(normalRange * 0.75, 5.5);
      const dc = hypot2(kx - camp.x, kz - camp.z);
      const lim = camp.leash - 1.5;
      if (dc > lim) {
        kx = camp.x + ((kx - camp.x) / dc) * lim;
        kz = camp.z + ((kz - camp.z) / dc) * lim;
      }
      if (isTamLoBodyClearAt(kx, kz, TAM_LO_BODY_RADIUS)) {
        cmds.push({ actor: self.id, type: 'move', x: kx, z: kz });
        return cmds;
      }
    }
    if (self.targetId !== m.id || !self.autoAttack) cmds.push({ actor: self.id, type: 'target', targetId: m.id, autoAttack: true });
    // AoE on multi-monster camps (C / D / F): poison / Suy Nhược when >= 2 monsters are close
    if (ms.length >= 2) {
      const def = getCharacter(self.characterId, world.config.balance, world.config.mode);
      for (const sid of def.skills) {
        if (!sid || (self.cooldowns[sid] ?? 0) > 0 || (sid === 'baoDoc' && self.docTan < 1)) continue;
        const sk = getSkillFor(self, sid);
        const eff = sk?.effect;
        if (!sk || self.mp < sk.mpCost || (eff?.type !== 'poison' && eff?.type !== 'suyNhuoc')) continue;
        const r = eff.radius;
        let near = 0;
        for (const o of ms) if (hypot2(o.x - (sk.selfAoE ? self.x : m.x), o.z - (sk.selfAoE ? self.z : m.z)) <= r) near += 1;
        if (near >= 2 && (sk.selfAoE || dist <= effectiveRange(self, sk, world.config.balance, world.config.mode) + ext)) {
          cmds.push({ actor: self.id, type: 'skill', skillId: sid });
          return cmds;
        }
      }
    }
    // secure: buff / boss next to a visible enemy hero -> normal attacks until our burst can take the last HP
    const big = m.monsterKind === 'sonTac' || m.monsterKind === 'thucNhanHoa' || m.monsterKind === 'bacHai' || m.monsterKind === 'viking';
    if (big && jc.secureEnemyM > 0) {
      let enemyNear = false;
      for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
        const e = visibleEnemiesScratch[i]!;
        if (hypot2(e.x - m.x, e.z - m.z) <= jc.secureEnemyM) {
          enemyNear = true;
          break;
        }
      }
      if (enemyNear) {
        const pick = pickTamLoDamageSkill(self, world, dist, { extraRadius: ext });
        const sk = getSkillFor(self, pick.skillId);
        const burst = sk ? skillBaseTotal(sk, 0) * 1.3 + estimateNormalDamageV2(self, { suyNhuocTicks: 0, poisonTicks: 0 }, world) : 0;
        jReason = m.hp <= burst ? 'secure_cast' : 'secure_hold';
        skillHoldTick = world.tick;
        if (pick.skillId !== NORMAL_SKILL.id && m.hp <= burst && dist <= pick.range + 0.05) {
          cmds.push({ actor: self.id, type: 'skill', skillId: pick.skillId });
        }
        return cmds;
      }
    }
    const pick = pickTamLoDamageSkill(self, world, dist, { extraRadius: ext, clusterExtra: ms.length - 1 });
    if (pick.skillId !== NORMAL_SKILL.id && dist <= pick.range + 0.05) cmds.push({ actor: self.id, type: 'skill', skillId: pick.skillId });
    return cmds;
  };

  /** A waiting spot near `p` (shifted by `off`) that swaps 1.5m every 2.5s: bots never stand still while waiting. */
  const waitSpot = (world: World, p: TamLoPoint, off: number): TamLoPoint => {
    const side = Math.floor(world.tick / 120) % 2 === 0 ? 1 : -1;
    for (const k of [1, 0.5, 0]) {
      const x = p.x + off + 1.5 * side * k;
      const z = p.z - off + 1.5 * side * k;
      if (isTamLoBodyClearAt(x, z, TAM_LO_BODY_RADIUS)) return { x, z };
    }
    return p;
  };

  const nearestVisEnemyHeroDist = (self: FighterState): number => {
    let best = Infinity;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      best = Math.min(best, hypot2(e.x - self.x, e.z - self.z));
    }
    return best;
  };

  /** 33b: visible enemy heroes gathering within 18m of pit `idx`. */
  const pitEnemyGatheringCount = (idx: number): number => {
    const c = TAM_LO_JUNGLE_CAMPS[idx]!;
    let enemies = 0;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      if (hypot2(e.x - c.x, e.z - c.z) <= 18) enemies += 1;
    }
    return enemies;
  };

  /** 33b: effective lead time for boss pit `idx` (<= 15s default for hard jungler; up to 45s if >= 2 enemies visibly gather). */
  const objectiveLeadForPit = (idx: number, jc: TamLoJungleLevelConfig): number =>
    hardBrain && pitEnemyGatheringCount(idx) >= 2 ? jc.objectiveContestedLeadTicks : jc.objectiveLeadTicks;

  /** Largest cluster (15m) of active allies other than self: its centre and size (skips unsafe enemy base). */
  const largestAllyGroup = (world: World, self: FighterState): { x: number; z: number; n: number } | null => {
    let best: { x: number; z: number; n: number } | null = null;
    for (const a of world.fighters) {
      if (a.teamId !== self.teamId || a.id === self.id || !isFighterActive(a)) continue;
      if (hardBrain && distToEnemyHome(a.x, a.z, self.teamId) <= TAM_LO_ENEMY_BASE_RADIUS) {
        // 33b: only follow an ally inside the enemy base when a vulnerable structure can actually be pushed there.
        const pushThere = findPushableEnemyStructure(world, a, baseLaneOf());
        if (pushThere === null) continue;
      }
      let n = 0;
      let sx = 0;
      let sz = 0;
      for (const b of world.fighters) {
        if (b.teamId !== self.teamId || b.id === self.id || !isFighterActive(b)) continue;
        if (hypot2(a.x - b.x, a.z - b.z) <= 15) {
          n += 1;
          sx += b.x;
          sz += b.z;
        }
      }
      if (best === null || n > best.n) best = { x: sx / n, z: sz / n, n };
    }
    return best;
  };

  /** The objective the team plays for now: H first, then G (soon / up, not in an abort window). */
  const pickObjectiveCamp = (world: World, jc: TamLoJungleLevelConfig): { idx: number; state: TamLoObjectiveState } | null => {
    if (!jc.objectives) return null;
    for (const idx of [TAM_LO_CAMP_H, TAM_LO_CAMP_G]) {
      const st = tamLoObjectiveState(world, idx, objectiveLeadForPit(idx, jc));
      if (st !== 'none') return { idx, state: st };
    }
    return null;
  };

  /** Our side's heroes / visible enemies near a pit and the average HP of ours. */
  const pitForces = (world: World, self: FighterState, idx: number): { allies: number; enemies: number; groupHp: number } => {
    const c = TAM_LO_JUNGLE_CAMPS[idx]!;
    let allies = 0;
    let hpSum = 0;
    for (const a of world.fighters) {
      if (a.teamId !== self.teamId || !isFighterActive(a)) continue;
      if (hypot2(a.x - c.x, a.z - c.z) <= 16) {
        allies += 1;
        hpSum += a.hp / Math.max(1, a.maxHp);
      }
    }
    let enemies = 0;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      if (hypot2(e.x - c.x, e.z - c.z) <= 18) enemies += 1;
    }
    return { allies, enemies, groupHp: allies > 0 ? hpSum / allies : 0 };
  };

  /**
   * 27: we are finishing this boss / buff: it is fighting, low (<= 2 of our ~1s bursts or <= 15% HP) and we stand at it.
   * Enemies arriving then do not make us walk away and leave the last hit to them.
   */
  const objectiveFinishing = (world: World, self: FighterState, idx: number): boolean => {
    if ((world.tamLo?.camps[idx]?.mode ?? 0) !== 1) return false;
    for (const m of campMonstersOf(world, idx)) {
      if (hypot2(m.x - self.x, m.z - self.z) > 10 || !isActorVisibleToTeam(world, m, self.teamId)) continue;
      if (m.hp <= m.maxHp * 0.15 || m.hp <= 2 * stealBurst(world, self, m).burst) return true;
    }
    return false;
  };

  const objectiveMinAllies = (idx: number, jc: TamLoJungleLevelConfig): number =>
    idx === TAM_LO_CAMP_H ? jc.vikingMinAllies : jLate ? jc.bacHaiMinAlliesLate : jc.bacHaiMinAllies;

  /**
   * 31: soonest arrival (real s) of an ally of any tier (human players included) not yet at pit `idx` (16m): allies
   * walking toward it (distance down >= 0.5m since the last sample) or the team's objective helpers; Infinity if none.
   */
  const soonestAllyArrivalSec = (world: World, self: FighterState, idx: number, jc: TamLoJungleLevelConfig, intel: TamLoTeamJungleIntel): number => {
    const c = TAM_LO_JUNGLE_CAMPS[idx]!;
    const helpers =
      jc.objectiveGroupAllies > 0
        ? pickTamLoObjectiveHelpers(world, self.teamId, intel.junglerId, c, jc.objectiveGroupAllies, jc.objectiveGroupMaxDistM, (e) =>
            isActorVisibleToTeam(world, e, self.teamId),
          )
        : [];
    let best = Infinity;
    for (const a of world.fighters) {
      if (a.teamId !== self.teamId || a.id === self.id || !isFighterActive(a)) continue;
      const d = hypot2(a.x - c.x, a.z - c.z);
      // walking at the pit: closing at >= 85% of its run speed over the last ~0.5s sample (kept between samples)
      const speedTick = jungleSpeedPerTick(world, a);
      let rec = jAllyPitDist.get(a.id);
      if (rec === undefined || world.tick < rec.tick || world.tick - rec.tick > 72) {
        rec = { d, tick: world.tick, approaching: false };
        jAllyPitDist.set(a.id, rec);
      } else if (world.tick - rec.tick >= 24) {
        rec = { d, tick: world.tick, approaching: (rec.d - d) / (world.tick - rec.tick) >= 0.85 * speedTick };
        jAllyPitDist.set(a.id, rec);
      }
      if (d <= 16) continue;
      if (!rec.approaching && !helpers.includes(a.id)) continue;
      const speed = speedTick * TAM_LO_TICKS_PER_REAL_SEC;
      best = Math.min(best, (d - 16) / Math.max(0.5, speed));
    }
    return best;
  };

  /**
   * 31: our side at the pit (16m, human players included) can take the boss now: the configured head count, or >= 2
   * ("có đồng đội tới thì vào đánh ngay cùng") when the group estimate says the bot tanking it survives.
   */
  const pitGroupCanTake = (world: World, self: FighterState, idx: number, allies: number, jc: TamLoJungleLevelConfig): boolean => {
    if (allies >= objectiveMinAllies(idx, jc)) return true;
    if (allies < 2) return false;
    const boss = campMonstersOf(world, idx)[0];
    if (!boss) return false;
    const c = TAM_LO_JUNGLE_CAMPS[idx]!;
    let dps = 0;
    for (const a of world.fighters) {
      if (a.teamId !== self.teamId || !isFighterActive(a) || hypot2(a.x - c.x, a.z - c.z) > 16) continue;
      dps += heroDpsPerTick(a.characterId) * fighterDmgMult(a) * TAM_LO_CAMP_DPS_EFFICIENCY;
    }
    const est = estimateTamLoBossGroupFight(boss, dps, true, true, fighterDefMult(self));
    return est.selfDmgTaken < 0.7 * (self.hp + self.shield + tamLoPotionHealOver(self, est.killTicks));
  };

  /** 31: an own camp up within 25m of objective pit `idx` (closest to the bot), or -1: farmed while allies walk in. */
  const nearPitCamp = (world: World, self: FighterState, idx: number): number => {
    const c = TAM_LO_JUNGLE_CAMPS[idx]!;
    let best = -1;
    let bestD = Infinity;
    for (const ci of ownCampIndices(self.teamId)) {
      if (!isCampUp(world, ci) || world.tick < (jCampSkipUntil.get(ci) ?? -1)) continue;
      const cc = TAM_LO_JUNGLE_CAMPS[ci]!;
      if (hypot2(cc.x - c.x, cc.z - c.z) > 25) continue;
      const d = hypot2(cc.x - self.x, cc.z - self.z);
      if (d < bestD) {
        bestD = d;
        best = ci;
      }
    }
    return best;
  };

  /** Tracking (hard / superHard): last enemy-jungler sighting + lane warnings for our laners. */
  const updateJungleTracking = (world: World, self: FighterState, jc: TamLoJungleLevelConfig, intel: TamLoTeamJungleIntel): void => {
    if (!jc.tracking) return;
    const now = world.tick;
    if (now - jEnemyRolesTick >= 240) {
      jEnemyRolesTick = now;
      jEnemyRoamId = null;
      const enemyRoles = assignTamLoTeamRoles(world, self.teamId === 0 ? 1 : 0).roles;
      for (const [id, r] of enemyRoles) if (r === 'roam') jEnemyRoamId = id;
    }
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      const nl = nearestLaneOf(e.x, e.z);
      const inJungle = nl.dist > 14 && distToEnemyHome(e.x, e.z, self.teamId) > 40 && hypot2(e.x - TAM_LO_HOMES[self.teamId].x, e.z - TAM_LO_HOMES[self.teamId].z) > 40;
      if (e.id !== jEnemyRoamId && !inJungle) continue;
      intel.sighting = { id: e.id, x: e.x, z: e.z, tick: now };
      if (nl.dist <= jc.warnLaneDistM && distToEnemyHome(e.x, e.z, self.teamId) > 30) {
        intel.warnLane = nl.lane;
        intel.warnUntil = now + jc.warnTicks;
      }
    }
  };

  /**
   * The jungler's plan (cadence) + execution. Returns null when it has nothing to do (the lane / du kích logic runs).
   */
  const runJungler = (
    world: World,
    self: FighterState,
    cfg: TamLoLevelConfig,
    jc: TamLoJungleLevelConfig,
    intel: TamLoTeamJungleIntel,
    clampOpts: TamLoClampOpts,
  ): Command[] | null => {
    const now = world.tick;
    const tl = world.tamLo!;
    const elapsed = tl.elapsedTicks;
    const hpFrac = self.hp / Math.max(1, self.maxHp);
    if (!jLate) {
      const gSpawned = elapsed >= TAM_LO_JUNGLE_CAMPS[TAM_LO_CAMP_G]!.spawnTicks;
      if (elapsed >= jc.lateGameTicks || (gSpawned && !isCampUp(world, TAM_LO_CAMP_G) && (tl.camps[TAM_LO_CAMP_G]?.respawnTicks ?? 0) > 0)) jLate = true;
    }
    updateJungleTracking(world, self, jc, intel);
    const due = now - jPlanTick >= cfg.recalcIntervalTicks || now < jPlanTick;
    if (due) {
      jPlanTick = now;
      jReason = '';
      const prevMode = jMode;
      jMode = 'none';
      // 1. objectives (45s before G / H): go, ward, take it when the numbers are right
      let obj = now >= jObjAbortUntil ? pickObjectiveCamp(world, jc) : null;
      // 31: near first: a camp being cleared right here is finished before walking to a far objective, unless the
      // objective outscores it (value x distance, +40% for the camp in progress)
      if (obj !== null && hardBrain && prevMode === 'clear' && jCamp >= 0 && isCampUp(world, jCamp) && (tl.camps[jCamp]?.mode ?? 0) === 1) {
        const cc = TAM_LO_JUNGLE_CAMPS[jCamp]!;
        const oc = TAM_LO_JUNGLE_CAMPS[obj.idx]!;
        const keep = !shouldSwitchTamLoTask(
          { kind: campTaskKind(jCamp), distM: hypot2(cc.x - self.x, cc.z - self.z) },
          { kind: campTaskKind(obj.idx), distM: hypot2(oc.x - self.x, oc.z - self.z) },
        );
        if (keep) {
          obj = null;
          jReason = 'near_camp_first';
        }
      }
      if (obj !== null && hpFrac >= 0.4) {
        const f = pitForces(world, self, obj.idx);
        if (obj.state === 'up' && (f.enemies > f.allies || (f.allies > 0 && f.groupHp < 0.4)) && !objectiveFinishing(world, self, obj.idx)) {
          jObjAbortUntil = now + 15 * TAM_LO_TICKS_PER_REAL_SEC; // losing fight at the pit: leave it
        } else {
          jMode = 'objective';
          jCamp = obj.idx;
        }
      }
      // 2. gank from the jungle
      // (started from the jungle: not while standing on a lane, where the du kích / fight logic already plays)
      const inJungle = nearestLaneOf(self.x, self.z).dist >= 8 || prevMode === 'clear';
      if (jMode === 'none' && hpFrac >= jc.gankMinHpFrac) {
        const continuing = prevMode === 'gank' && jGankTargetId !== null && now - jGankStart <= jc.gankMaxTicks;
        if (continuing || (inJungle && now - jLastGankTick >= jc.gankCooldownTicks)) {
          const g = findTamLoGankTarget({
            world,
            self,
            visibleEnemies: visibleEnemiesScratch,
            maxDist: continuing ? jc.gankMaxDistM * 1.25 : jc.gankMaxDistM,
            lowHpFrac: jc.gankLowHpFrac,
            blocked: (e) => {
              for (const s of world.structures) {
                if (s.teamId === self.teamId || !isStructureActive(s) || s.structureKind !== 'tower') continue;
                if (hypot2(e.x - s.x, e.z - s.z) <= towerDangerRadius(s)) return !canDiveEnemyTower(world, self, s, e).safe;
              }
              return false;
            },
          });
          const gd = g !== null ? hypot2(g.target.x - self.x, g.target.z - self.z) : 0;
          if (g !== null && (continuing || gd > TAM_LO_ENGAGE_TRIGGER_RADIUS + 2) && (!continuing || g.target.id === jGankTargetId || jGankTargetId === null)) {
            if (!continuing || jGankTargetId !== g.target.id) {
              jGankStart = now;
              jLastGankTick = now;
            }
            jGankTargetId = g.target.id;
            jGankLane = g.lane;
            jMode = 'gank';
            jReason = g.reason;
          } else {
            jGankTargetId = null;
          }
        }
      }
      // 3. invade (hard): enemy jungler seen far away, we are even, healthy and no enemy laner close
      if (jMode === 'none' && jc.tracking && !jLate) {
        let best = -1;
        let bestD = jc.invadeMaxDistM;
        for (const idx of enemyCampIndices(self.teamId)) {
          const c = TAM_LO_JUNGLE_CAMPS[idx]!;
          if (!isCampUp(world, idx) || campNearEnemyTower(world, self.teamId, c)) continue;
          const d = hypot2(c.x - self.x, c.z - self.z);
          if (d >= bestD) continue;
          const ej = intel.sighting !== null ? findFighterFast(world.fighters, intel.sighting.id) : undefined;
          let lanerD = Infinity;
          for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
            const e = visibleEnemiesScratch[i]!;
            if (intel.sighting !== null && e.id === intel.sighting.id) continue;
            lanerD = Math.min(lanerD, hypot2(e.x - c.x, e.z - c.z));
          }
          for (const rec of lastSeenEnemies.values()) {
            if (now - rec.tick > TAM_LO_SAFE_RECALL_MEM_TICKS) continue;
            lanerD = Math.min(lanerD, hypot2(rec.x - c.x, rec.z - c.z) + 5);
          }
          const ok = decideTamLoInvade({
            enabled: jc.tracking,
            now,
            camp: c,
            sighting: intel.sighting,
            memoryTicks: jc.trackMemoryTicks,
            seenFarM: jc.invadeSeenFarM,
            selfHpFrac: hpFrac,
            minHpFrac: jc.invadeMinHpFrac,
            selfPower: tamLoDuelPower(self),
            enemyPower: ej ? tamLoDuelPower(ej) : 0,
            nearestEnemyLanerDist: lanerD,
            lanerClearM: jc.invadeLanerClearM,
          });
          if (ok) {
            best = idx;
            bestD = d;
          }
        }
        if (best >= 0) {
          if (jInvadeCamp !== best) jInvadeWardDone = false;
          jInvadeCamp = best;
          jMode = 'invade';
          jCamp = best;
        } else {
          jInvadeCamp = -1;
        }
      }
      // 3b. Mắt soi sáng: Dã miêu (I) in the river is a cheap pick-up when passing by (<= 10m, no enemy hero near)
      if (jMode === 'none' && nearestVisEnemyHeroDist(self) > 12) {
        for (const idx of [JUNGLE_CAMP_I1, JUNGLE_CAMP_I2]) {
          const c = TAM_LO_JUNGLE_CAMPS[idx]!;
          if (isCampUp(world, idx) && hypot2(c.x - self.x, c.z - self.z) <= 10) {
            jMode = 'clear';
            jCamp = idx;
            break;
          }
        }
      }
      // 110 (hard): late, next to a group of allies: no walk to a camp across the map (the group rule turned the bot round
      // 18m later, over and over); it goes on with the team plan instead.
      let stayWithGroup = false;
      // 4. late: move with the largest ally group, clearing only camps near it / on the way
      if (jMode === 'none' && jLate) {
        const grp = largestAllyGroup(world, self);
        if (grp !== null) {
          jCamp = -1;
          // 33b (hard): look farther for farm instead of idling next to an ally; never ping-pong around an 8m circle
          // on a single idle player — only group up with >= 2 allies (or when far away: enter > 18m, stay near <= 10m).
          let bestD = hardBrain ? 28 : jc.lateCampNearGroupM;
          for (const idx of ownCampIndices(self.teamId)) {
            if (now < (jCampSkipUntil.get(idx) ?? -1)) continue;
            const c = TAM_LO_JUNGLE_CAMPS[idx]!;
            if (!isCampUp(world, idx)) continue;
            const dg = hypot2(c.x - grp.x, c.z - grp.z);
            const ds = hypot2(c.x - self.x, c.z - self.z);
            if (Math.min(dg, ds) <= bestD) {
              bestD = Math.min(dg, ds);
              jCamp = idx;
            }
          }
          if (jCamp >= 0) {
            jMode = 'clear';
          } else if (!hardBrain) {
            jMode = 'group';
            jGroupPt = { x: grp.x, z: grp.z };
          } else {
            const dGrp = hypot2(grp.x - self.x, grp.z - self.z);
            stayWithGroup = grp.n >= 2;
            const wantGroup = grp.n >= 2 && (prevMode === 'group' ? dGrp > 10 : dGrp > 18);
            if (wantGroup) {
              jMode = 'group';
              jGroupPt = { x: grp.x, z: grp.z };
            }
          }
        }
      }
      // 5. clear the route (ends next to the gank lane)
      if (jMode === 'none' && !stayWithGroup) {
        const cur = jRoute.length > 0 ? jRoute[0]! : -1;
        if (cur < 0 || campReadyInTicks(world, cur) > jc.campWaitSlackTicks + 2 * TAM_LO_TICKS_PER_REAL_SEC) {
          if (cur >= 0 && !isCampUp(world, cur)) jRoute.shift();
          if (jRoute.length === 0 || campReadyInTicks(world, jRoute[0]!) > jc.campWaitSlackTicks + 2 * TAM_LO_TICKS_PER_REAL_SEC) {
            jGankLane = jc.routeByGankLane ? pickTamLoGankLane(world, self, visibleEnemiesScratch) : null;
            // first spawn: walk there and wait (26a: camps open with the first minion wave, 0:20)
            const firstSpawnTicks = TAM_LO_JUNGLE_CAMPS[ownCampIndices(self.teamId)[0]!]!.spawnTicks;
            const firstSpawn = elapsed < firstSpawnTicks;
            jRoute = planTamLoJungleRoute({
              teamId: self.teamId,
              gankLane: jGankLane,
              fromX: self.x,
              fromZ: self.z,
              readyIn: (idx) => (now < (jCampSkipUntil.get(idx) ?? -1) ? Infinity : campReadyInTicks(world, idx)),
              maxCamps: jc.routeMaxCamps,
              waitSlackTicks: firstSpawn ? firstSpawnTicks : jc.campWaitSlackTicks,
              speedPerTick: jungleSpeedPerTick(world, self),
            });
          }
        }
        if (jRoute.length > 0) {
          jMode = 'clear';
          jCamp = jRoute[0]!;
        }
      }
      if (jMode !== 'gank') jGankTargetId = jMode === 'none' ? null : jGankTargetId;
      intel.junglerCamp = jMode === 'clear' || jMode === 'invade' ? jCamp : -1;
    }
    // ---- execute ----
    if (jMode === 'none') return null;
    jActiveTick = now;
    const cmds: Command[] = [];
    if (jMode === 'gank') {
      const t = jGankTargetId !== null ? findFighterFast(world.fighters, jGankTargetId) : undefined;
      if (!t || !isFighterActive(t) || !isActorVisibleToTeam(world, t, self.teamId)) {
        jMode = 'none';
        jPlanTick = -1_000_000;
        return null;
      }
      const d = hypot2(t.x - self.x, t.z - self.z);
      if (hardBrain && d <= TAM_LO_ENGAGE_TRIGGER_RADIUS + 2) {
        // close enough: the hard engage regime owns the fight from here
        jMode = 'none';
        return null;
      }
      if (d <= 7 && !hardBrain) {
        // in reach: the fight layer takes over (fight mode); start the attack now. Hard bots: the engage regime does.
        macroMode = 'fight';
        macroModeEnteredTick = now;
        cachedTargetId = t.id;
        if (self.targetId !== t.id) cmds.push({ actor: self.id, type: 'target', targetId: t.id, autoAttack: true });
        maybeAddKinhCong(self, world, cmds, false, d);
        return cmds;
      }
      macroMode = 'roam_gank';
      cachedDest = { x: t.x, z: t.z };
      // through bushes / fog (own-side stealth routing on the safe nav)
      issueSafeMove(self, world, t.x, t.z, cmds, clampOpts, true, { cfg, forceStealthNav: hardBrain, enemySideStealth: hardBrain });
      maybeAddKinhCong(self, world, cmds, false, d);
      return cmds;
    }
    if (jMode === 'group') {
      const grp = jGroupPt;
      if (!grp) return null;
      if (hardBrain && hypot2(grp.x - self.x, grp.z - self.z) <= 10) {
        // 33b: never stand idle next to the player/group — fall through to lane / push / farm.
        jMode = 'none';
        return null;
      }
      macroMode = 'lane';
      if (hypot2(grp.x - self.x, grp.z - self.z) > 6) issueSafeMove(self, world, grp.x, grp.z, cmds, clampOpts, true, { cfg });
      return cmds;
    }
    if (jMode === 'objective') {
      const st = tamLoObjectiveState(world, jCamp, objectiveLeadForPit(jCamp, jc));
      if (st === 'none') {
        jMode = 'none';
        jPlanTick = -1_000_000;
        return null;
      }
      macroMode = 'lane';
      const f = pitForces(world, self, jCamp);
      const canTake =
        st === 'up' &&
        (hardBrain ? pitGroupCanTake(world, self, jCamp, f.allies, jc) : f.allies >= objectiveMinAllies(jCamp, jc)) &&
        f.allies >= f.enemies &&
        f.groupHp >= jc.objectiveMinGroupHp;
      const fighting = st === 'up' && (tl.camps[jCamp]?.mode ?? 0) === 1 && (f.allies >= f.enemies || objectiveFinishing(world, self, jCamp));
      if (canTake || fighting) {
        jObjWaitCamp = -1;
        return execCampFight(world, self, jCamp, jc, clampOpts) ?? cmds;
      }
      const stage = waitSpot(world, objectiveStagePoint(jCamp, self.teamId), 0);
      const stage0 = objectiveStagePoint(jCamp, self.teamId);
      const atStage = hypot2(stage0.x - self.x, stage0.z - self.z) <= 5;
      if (st === 'up' && hardBrain) {
        // 31: no idle waiting. At the pit for > 4s with nobody (human players included) due within 10s: give the
        // objective up for 20s (helpers leave too) and do something else.
        if (jObjWaitCamp !== jCamp || !atStage) {
          jObjWaitCamp = atStage ? jCamp : -1;
          jObjWaitSince = now;
        }
        const arrival = soonestAllyArrivalSec(world, self, jCamp, jc, intel);
        if (jObjWaitCamp === jCamp && shouldGiveUpTamLoObjectiveWait((now - jObjWaitSince) / TAM_LO_TICKS_PER_REAL_SEC, arrival)) {
          jObjAbortUntil = now + TAM_LO_OBJ_GIVE_UP_SEC * TAM_LO_TICKS_PER_REAL_SEC;
          intel.objGiveUpCamp = jCamp;
          intel.objGiveUpUntil = jObjAbortUntil;
          jObjWaitCamp = -1;
          jMode = 'none';
          jReason = 'objective_no_allies';
          jPlanTick = -1_000_000;
          return null;
        }
        // waiting for someone on the way: farm a camp next to the pit meanwhile (back in time for the boss)
        if (arrival > 5) {
          const farm = nearPitCamp(world, self, jCamp);
          if (farm >= 0) {
            const farmCmds = execCampFight(world, self, farm, jc, clampOpts, true);
            if (farmCmds !== null) {
              jReason = 'objective_wait_farm';
              return farmCmds;
            }
          }
        }
        jReason = Number.isFinite(arrival) ? 'objective_wait_ally' : 'objective_wait';
      }
      if (hypot2(stage.x - self.x, stage.z - self.z) > 0.8) issueSafeMove(self, world, stage.x, stage.z, cmds, clampOpts, true, { cfg });
      return cmds;
    }
    // clear / invade
    if (jCamp < 0) return null;
    macroMode = 'lane';
    const campCmds = execCampFight(world, self, jCamp, jc, clampOpts, true);
    if (campCmds === null) {
      // 28: not finishable with the HP we have: skip the camp for a while and re-plan (no half-done clears)
      jCampSkipUntil.set(jCamp, now + TAM_LO_CAMP_SKIP_TICKS);
      jRoute = jRoute.filter((c) => c !== jCamp);
      jMode = 'none';
      jCamp = -1;
      jPlanTick = -1_000_000;
      return null;
    }
    return campCmds;
  };

  /** 100: a fallback before the enemy jungler lasts until this tick (no stepping forward again at the middle line). */
  let jWarnHoldUntil = -1;
  /** 101: how long we have been walking around one enemy hero without attacking anything (see `updateStandoff`). */
  let standoffFoe = -1;
  let standoffSince = -1;
  let standoffDist = 0;
  let standoffPath = 0;
  let standoffX = 0;
  let standoffZ = 0;
  let standoffFightUntil = -1;
  /** 101: the side chosen to walk round an obstacle. */
  let detourKeep: { destX: number; destZ: number; x: number; z: number; until: number } | null = null;
  /** 101: enemy towers that just shot at us: our wave does not make them safe to chase a hero into for a while. */
  const shotByTowerUntil = new Map<number, number>();
  /** 101: when danger last drove us off a tower we were hitting, and until when we stay away. */
  const siegeDrivenOff = new Map<number, { readonly tick: number; readonly until: number }>();
  /** 101: how long the camp next to the lane is kept, and when one may be chosen again after giving it up. */
  let jLaneCampUntil = -1;
  let jLaneCampSkipUntil = -1;
  /** Lane bots: objective helpers (hard), the enemy-jungler warning, and an own camp next to an empty lane. */
  const runLaneBotJungle = (
    world: World,
    self: FighterState,
    cfg: TamLoLevelConfig,
    jc: TamLoJungleLevelConfig,
    intel: TamLoTeamJungleIntel,
    activeLane: TamLoLaneId,
    clampOpts: TamLoClampOpts,
    nearestVisEnemyDist: number,
  ): Command[] | null => {
    const now = world.tick;
    const due = now - jPlanTick >= cfg.recalcIntervalTicks || now < jPlanTick;
    if (due) {
      jPlanTick = now;
      // 101: a camp next to the lane, once chosen, is done (or given up) before anything else is weighed again
      const keepCamp =
        hardBrain &&
        jMode === 'laneCamp' &&
        jCamp >= 0 &&
        isCampUp(world, jCamp) &&
        now < jLaneCampUntil &&
        nearestVisEnemyDist > 12 &&
        self.hp >= self.maxHp * 0.4;
      // 101: same for a helper already fighting the pit's monster: it used to walk off and come back twice a second
      const keepHelper =
        hardBrain &&
        jMode === 'helper' &&
        jCamp >= 0 &&
        isCampUp(world, jCamp) &&
        nearestVisEnemyDist > 12 &&
        self.hp >= self.maxHp * 0.35 &&
        (world.tamLo?.monsters.some((m) => m.camp === jCamp && m.hp > 0 && (m.targetId === self.id || self.targetId === m.id)) ?? false);
      if (!keepCamp && !keepHelper) jMode = 'none';
      const jungler = intel.junglerId !== null ? findFighterFast(world.fighters, intel.junglerId) : undefined;
      // objective group-up (hard / superHard): nearest 1-2 allies not under pressure
      if (!keepHelper && jc.objectiveGroupAllies > 0 && jungler && isFighterActive(jungler)) {
        const obj = pickObjectiveCamp(world, jc);
        // 31: the jungler (or this bot) gave the pit up: nobody waits there
        const gaveUp =
          obj !== null && hardBrain && ((intel.objGiveUpCamp === obj.idx && now < intel.objGiveUpUntil) || now < jHelperGiveUpUntil);
        if (obj !== null && !gaveUp) {
          const c = TAM_LO_JUNGLE_CAMPS[obj.idx]!;
          // 31: a chosen helper keeps the job (>= 30% HP, no enemy hero within 12m): the nearest-2 list reshuffling as
          // bots walk around no longer sends a helper back to its lane half-way
          let sticky = hardBrain && jHelperCamp === obj.idx && self.hp >= self.maxHp * 0.3;
          if (sticky) {
            for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
              const e = visibleEnemiesScratch[i]!;
              if (hypot2(e.x - self.x, e.z - self.z) <= 12) sticky = false;
            }
          }
          const helpers = sticky
            ? [self.id]
            : pickTamLoObjectiveHelpers(world, self.teamId, jungler.id, c, jc.objectiveGroupAllies, jc.objectiveGroupMaxDistM, (e) =>
                isActorVisibleToTeam(world, e, self.teamId),
              );
          if (helpers.includes(self.id)) {
            // 33b (hard): helpers depart only in time to arrive <= 5s before boss spawn (unless >= 2 enemies visibly gather).
            let allowNow = !hardBrain || obj.state === 'up' || pitEnemyGatheringCount(obj.idx) >= 2;
            if (!allowNow) {
              const stagePt = objectiveStagePoint(obj.idx, self.teamId);
              const etaTicks = hypot2(stagePt.x - self.x, stagePt.z - self.z) / Math.max(0.05, jungleSpeedPerTick(world, self));
              const respawn = world.tamLo?.camps[obj.idx]?.respawnTicks ?? Infinity;
              allowNow = respawn <= etaTicks + jc.objectiveHelperArriveLeadTicks;
            }
            if (allowNow) {
              jMode = 'helper';
              jCamp = obj.idx;
            }
          }
        }
      }
      jHelperCamp = jMode === 'helper' ? jCamp : -1;
      // enemy jungler likely near my lane: play safer (back behind the middle of the lane) for a while
      if (jMode === 'none' && jc.tracking && intel.warnLane === activeLane && now < intel.warnUntil && nearestVisEnemyDist > 10) {
        // 100 (hard): only a hurt bot on its own falls back, and then it stays back until the warning is over. The old rule
        // ended at the middle line, so the lane plan sent it forward again: back and forth 8 times a second on one spot.
        const own = isOnTeamHalf(self.teamId, self.x, self.z);
        if (!hardBrain) {
          if (!own) jMode = 'warnBack';
        } else if (self.hp < self.maxHp * 0.6 && (!own || now < jWarnHoldUntil)) {
          const escorted =
            world.fighters.some((a) => a.id !== self.id && a.teamId === self.teamId && isFighterActive(a) && hypot2(a.x - self.x, a.z - self.z) <= 14) ||
            world.minions.some((o) => o.teamId === self.teamId && isMinionActive(o) && hypot2(o.x - self.x, o.z - self.z) <= 10);
          if (!escorted) {
            jMode = 'warnBack';
            jWarnHoldUntil = intel.warnUntil;
          }
        }
      }
      // 33b: help a nearby ally (incl. human player) actively clearing a non-boss camp within 12m.
      if (jMode === 'none' && hardBrain && nearestVisEnemyDist > 12 && self.hp / Math.max(1, self.maxHp) >= 0.4 && world.tamLo) {
        let helpCamp = -1;
        let helpD = 14;
        for (const m of world.tamLo.monsters) {
          if (m.hp <= 0 || isTamLoBossKind(m.monsterKind)) continue;
          const dm = hypot2(m.x - self.x, m.z - self.z);
          if (dm > helpD) continue;
          const allyOn = world.fighters.some(
            (a) =>
              a.id !== self.id &&
              a.teamId === self.teamId &&
              isFighterActive(a) &&
              hypot2(a.x - self.x, a.z - self.z) <= 12 &&
              (a.targetId === m.id || m.targetId === a.id),
          );
          if (allyOn) {
            helpD = dm;
            helpCamp = m.camp;
          }
        }
        if (helpCamp >= 0 && now >= jLaneCampSkipUntil) {
          jMode = 'laneCamp';
          jCamp = helpCamp;
          jLaneCampUntil = now + 15 * TAM_LO_TICKS_PER_REAL_SEC;
        }
      }
      // an own camp next to the lane while the wave is gone (never the jungler's camp)
      if (jMode === 'none' && jc.laneCampMaxDistM > 0 && nearestVisEnemyDist > 15 && self.hp / Math.max(1, self.maxHp) >= 0.6) {
        if (findNearestVisibleEnemyMinionDist(self) > 20) {
          let best = -1;
          let bestD = jc.laneCampMaxDistM;
          for (const idx of ownCampIndices(self.teamId)) {
            if (idx === intel.junglerCamp || !isCampUp(world, idx)) continue;
            const c = TAM_LO_JUNGLE_CAMPS[idx]!;
            const d = hypot2(c.x - self.x, c.z - self.z);
            if (d <= bestD) {
              bestD = d;
              best = idx;
            }
          }
          if (best >= 0 && now >= jLaneCampSkipUntil) {
            jMode = 'laneCamp';
            jCamp = best;
            jLaneCampUntil = now + 15 * TAM_LO_TICKS_PER_REAL_SEC;
          }
        }
      }
    }
    if (jMode === 'none') return null;
    jActiveTick = now;
    const cmds: Command[] = [];
    if (jMode === 'warnBack') {
      const proj = projectOntoTeamLane(self.x, self.z, self.teamId, activeLane);
      const p = pointAtLaneProgress(self.teamId, activeLane, proj.totalLen / 2 - 6);
      macroMode = 'lane';
      issueSafeMove(self, world, p.x, p.z, cmds, clampOpts, true, { cfg });
      return cmds;
    }
    if (jMode === 'helper') {
      const leadNow = hardBrain
        ? pitEnemyGatheringCount(jCamp) >= 2
          ? jc.objectiveContestedLeadTicks
          : jc.objectiveHelperArriveLeadTicks +
            hypot2(objectiveStagePoint(jCamp, self.teamId).x - self.x, objectiveStagePoint(jCamp, self.teamId).z - self.z) /
              Math.max(0.05, jungleSpeedPerTick(world, self)) +
            2 * TAM_LO_TICKS_PER_REAL_SEC
        : jc.objectiveLeadTicks;
      const st = tamLoObjectiveState(world, jCamp, leadNow);
      if (st === 'none') {
        jMode = 'none';
        jHelperCamp = -1;
        return null;
      }
      macroMode = 'lane';
      if (st === 'up' && (world.tamLo?.camps[jCamp]?.mode ?? 0) === 1) return execCampFight(world, self, jCamp, jc, clampOpts) ?? cmds;
      const stage = waitSpot(world, objectiveStagePoint(jCamp, self.teamId), ((self.id % 3) - 1) * 2);
      if (st === 'up' && hardBrain) {
        // 31: allies at the pit (human players included) enough to take it: start with them right away
        const f = pitForces(world, self, jCamp);
        if (pitGroupCanTake(world, self, jCamp, f.allies, jc) && f.allies >= f.enemies && f.groupHp >= jc.objectiveMinGroupHp) {
          jObjWaitCamp = -1;
          return execCampFight(world, self, jCamp, jc, clampOpts) ?? cmds;
        }
        // 31: no idle waiting (same rule as the jungler): > 4s at the pit and nobody due within 10s -> back to the lane
        const stage0 = objectiveStagePoint(jCamp, self.teamId);
        const atStage = hypot2(stage0.x - self.x, stage0.z - self.z) <= 7;
        if (jObjWaitCamp !== jCamp || !atStage) {
          jObjWaitCamp = atStage ? jCamp : -1;
          jObjWaitSince = now;
        }
        const arrival = soonestAllyArrivalSec(world, self, jCamp, jc, intel);
        if (jObjWaitCamp === jCamp && shouldGiveUpTamLoObjectiveWait((now - jObjWaitSince) / TAM_LO_TICKS_PER_REAL_SEC, arrival)) {
          jHelperGiveUpUntil = now + TAM_LO_OBJ_GIVE_UP_SEC * TAM_LO_TICKS_PER_REAL_SEC;
          jObjWaitCamp = -1;
          jMode = 'none';
          jHelperCamp = -1;
          return null;
        }
      }
      const sx = stage.x;
      const sz = stage.z;
      if (hypot2(sx - self.x, sz - self.z) > 0.8) issueSafeMove(self, world, sx, sz, cmds, clampOpts, true, { cfg });
      return cmds;
    }
    if (jMode === 'laneCamp') {
      if (!isCampUp(world, jCamp) || nearestVisEnemyDist <= 12) {
        jMode = 'none';
        jLaneCampSkipUntil = now + 5 * TAM_LO_TICKS_PER_REAL_SEC;
        return null;
      }
      macroMode = 'lane';
      const campCmds = execCampFight(world, self, jCamp, jc, clampOpts, true);
      if (campCmds === null) {
        jMode = 'none'; // 28: not finishable now: back to the lane
        jLaneCampSkipUntil = now + 10 * TAM_LO_TICKS_PER_REAL_SEC;
      }
      return campCmds;
    }
    return null;
  };

  /** 25 hook: jungle / objective / lane-camp behaviour for the non-combat part of the plan (null = not active). */
  const runJungleLayer = (
    world: World,
    self: FighterState,
    cfg: TamLoLevelConfig,
    tier: TamLoDifficultyTier,
    activeLane: TamLoLaneId,
    clampOpts: TamLoClampOpts,
    nearestVisEnemyDist: number,
  ): Command[] | null => {
    if (world.config.mode !== 'tamLo' || !world.tamLo || world.tamLo.camps.length === 0) return null;
    const intel = tamLoTeamJungleIntel(world, self.teamId);
    if (!intel) return null;
    const jc = TAM_LO_JUNGLE_CONFIG[tier];
    if (assignedRole === 'roam') {
      intel.junglerId = self.id;
      return runJungler(world, self, cfg, jc, intel, clampOpts);
    }
    return runLaneBotJungle(world, self, cfg, jc, intel, activeLane, clampOpts, nearestVisEnemyDist);
  };

  /**
   * 28: finish what we started. A bot fighting a camp (its target is a monster of it, or a monster of it hits the bot)
   * keeps fighting while `shouldHoldTamLoCamp` says so (camp <= 35% HP, or the rest still finishable), unless HP < 20% or
   * an enemy hero closes in. Runs before the retreat / soft-recall / shopping branches that used to pull bots out of a
   * half-done camp (the cause of "đánh dở chừng rồi bỏ chạy").
   */
  const runCampHold = (world: World, self: FighterState, selfHpFrac: number, clampOpts: TamLoClampOpts): Command[] | null => {
    if (world.config.mode !== 'tamLo' || !world.tamLo || world.tamLo.monsters.length === 0 || !isFighterActive(self)) return null;
    if (self.recallTicks > 0) return null;
    let campIdx = -1;
    for (const m of world.tamLo.monsters) {
      if (m.hp <= 0) continue;
      if (self.targetId === m.id || m.targetId === self.id) {
        campIdx = m.camp;
        if (self.targetId === m.id) break;
      }
    }
    if (campIdx < 0 || !isEngagedInCamp(world, self, campIdx)) return null;
    let enemyClose = false;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      const d = hypot2(e.x - self.x, e.z - self.z);
      if (d <= TAM_LO_CAMP_HOLD_ENEMY_M || (d <= 16 && enemyClosingSpeedVsSelf(self, e) > 0.01)) {
        enemyClose = true;
        break;
      }
    }
    const est = campFightEstimate(world, self, campIdx);
    const hold = shouldHoldTamLoCamp({
      est,
      selfHp: self.hp + self.shield,
      selfHpFrac,
      potionHeal: tamLoPotionHealOver(self, est.killTicks),
      enemyClose,
    });
    if (!hold) return null;
    const jc = TAM_LO_JUNGLE_CONFIG[resolveTamLoTier(self, difficulty)];
    const cmds = execCampFight(world, self, campIdx, jc, clampOpts);
    if (cmds === null) return null;
    macroMode = 'lane';
    jReason = 'camp_hold';
    return cmds;
  };

  // -------------------------------------------------------------------------------------------------------------------
  // 31: "việc gần trước, việc xa sau". A job elsewhere only pulls the bot off its local job (a boss fight, an engaged
  // camp) when its score (aiTamLoPriority.ts: value x distance factor, urgent = x3 without distance) beats the local
  // job's score with its +40% "đang làm dở" bonus.
  // -------------------------------------------------------------------------------------------------------------------
  type FarJob = TamLoTaskOption & { readonly reason: string };
  const RECENT_DAMAGER_TICKS = Math.round(TAM_LO_BOSS_DAMAGER_RECENT_SEC * TAM_LO_TICKS_PER_REAL_SEC);

  /**
   * The most pressing job away from (hereX, hereZ) for this bot, or null:
   * - the defense the team plan gave it (urgent: nexus / barracks / inner tower threatened per evaluateTamLoStructureThreat);
   * - an ally about to die (< 25% HP, a visible enemy hero within 8m of it) within 25m (urgent);
   * - an own buff / a boss seen being taken by enemy heroes with nobody of ours there, within 45m (urgent).
   */
  const findFarJob = (
    world: World,
    self: FighterState,
    teamPlan: TamLoTeamPlan | null,
    inAssignedPlan: boolean,
    hereCamp: number,
  ): FarJob | null => {
    const out: { best: FarJob | null } = { best: null };
    const consider = (o: FarJob): void => {
      const b = out.best;
      if (b === null || (o.urgent === true && b.urgent !== true) || (o.urgent === b.urgent && o.distM < b.distM)) out.best = o;
    };
    if (teamPlan !== null && inAssignedPlan && teamPlan.mode === 'DEFEND_LANE') {
      const call = planCallOption(world, self, teamPlan);
      if (call !== null) consider(call);
    }
    for (const a of world.fighters) {
      if (a.teamId !== self.teamId || a.id === self.id || !isFighterActive(a) || a.hp >= a.maxHp * 0.25) continue;
      const d = hypot2(a.x - self.x, a.z - self.z);
      if (d > 25) continue;
      let threatened = false;
      for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
        const e = visibleEnemiesScratch[i]!;
        if (e.targetId === a.id || hypot2(e.x - a.x, e.z - a.z) <= 8) {
          threatened = true;
          break;
        }
      }
      if (threatened) consider({ kind: 'rescueAlly', distM: d, urgent: true, reason: `rescue:${a.id}` });
    }
    if (world.tamLo) {
      const own = ownCampIndices(self.teamId);
      for (const m of world.tamLo.monsters) {
        if (m.hp <= 0 || m.camp === hereCamp || !isTamLoStealKind(m.monsterKind)) continue;
        if (!isTamLoBossKind(m.monsterKind) && !own.includes(m.camp)) continue;
        if ((world.tamLo.camps[m.camp]?.mode ?? 0) !== 1 || !isActorVisibleToTeam(world, m, self.teamId)) continue;
        const d = hypot2(m.x - self.x, m.z - self.z);
        if (d > 45) continue;
        let enemyOn = false;
        for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
          const e = visibleEnemiesScratch[i]!;
          if (e.targetId === m.id || m.targetId === e.id || hypot2(e.x - m.x, e.z - m.z) <= 6) {
            enemyOn = true;
            break;
          }
        }
        if (!enemyOn) continue;
        let oursThere = false;
        for (const a of world.fighters) {
          if (a.teamId === self.teamId && isFighterActive(a) && hypot2(a.x - m.x, a.z - m.z) <= TAM_LO_BOSS_PARTICIPANT_M) {
            oursThere = true;
            break;
          }
        }
        if (!oursThere) consider({ kind: 'bossContested', distM: d, urgent: true, reason: `contested:${m.camp}` });
      }
    }
    return out.best;
  };

  /**
   * 31: the job a team-plan assignment asks of this bot, as a scored option: DEFEND_LANE (urgent for a really threatened
   * nexus / barracks / inner tower, evaluateTamLoStructureThreat), PUSH_TOWER, AMBUSH. Null for other plans.
   */
  const planCallOption = (world: World, self: FighterState, teamPlan: TamLoTeamPlan): FarJob | null => {
    if (teamPlan.mode === 'DEFEND_LANE' && teamPlan.targetStructureId !== null) {
      const s = world.structures.find((x) => x.id === teamPlan.targetStructureId && isStructureActive(x));
      if (!s) return null;
      const base = s.structureKind !== 'tower' || s.tier === 'inner';
      const minions = world.minions.filter((m) => m.teamId !== self.teamId && isMinionActive(m) && isActorVisibleToTeam(world, m, self.teamId));
      const threat = evaluateTamLoStructureThreat(world, s, visibleEnemiesScratch, minions, teamPlannerState?.structLastDamagedTick ?? null);
      return {
        kind: base ? 'defendBase' : 'defendTower',
        distM: hypot2(s.x - self.x, s.z - self.z),
        urgent: base && threat.triggered,
        reason: `defend:${s.id}`,
      };
    }
    if (teamPlan.mode === 'PUSH_TOWER' && teamPlan.targetStructureId !== null) {
      const s = world.structures.find((x) => x.id === teamPlan.targetStructureId);
      const p = teamPlan.rallyPoint ?? (s ? { x: s.x, z: s.z } : null);
      return p === null ? null : { kind: 'pushTower', distM: hypot2(p.x - self.x, p.z - self.z), reason: `push:${teamPlan.targetStructureId}` };
    }
    if (teamPlan.mode === 'AMBUSH' && teamPlan.ambush) {
      const p = teamPlan.ambush.spot;
      return { kind: 'ambush', distM: hypot2(p.x - self.x, p.z - self.z), reason: `ambush:${teamPlan.ambush.targetId}` };
    }
    return null;
  };

  /**
   * 31: the boss this bot is about to fight / fighting right here (a boss up within 20m: its fight is on, it is the
   * bot's objective / helper job, or >= 2 of our side, human players included, stand at the pit). Null if none.
   */
  const localBossJob = (world: World, self: FighterState): { idx: number; distM: number } | null => {
    if (!world.tamLo) return null;
    for (const idx of [TAM_LO_CAMP_H, TAM_LO_CAMP_G]) {
      if (!isCampUp(world, idx)) continue;
      const c = TAM_LO_JUNGLE_CAMPS[idx]!;
      const d = hypot2(c.x - self.x, c.z - self.z);
      if (d > 20) continue;
      if ((world.tamLo.camps[idx]?.mode ?? 0) === 1 || ((jMode === 'objective' || jMode === 'helper') && jCamp === idx)) return { idx, distM: d };
      let here = 0;
      for (const a of world.fighters) {
        if (a.teamId === self.teamId && isFighterActive(a) && hypot2(a.x - c.x, a.z - c.z) <= 16) here += 1;
      }
      if (here >= 2) return { idx, distM: d };
    }
    return null;
  };

  /** 31/57: plan assignment declined in favour of the local boss job OR an imminent local combat standoff (latched: >= 1s, urgent calls skip the wait). */
  const planDeclineLatch = createTamLoDecisionLatch(false);
  let planDeclineReason = '';
  const declinesPlanCall = (world: World, self: FighterState, teamPlan: TamLoTeamPlan | null, assigned: boolean): boolean => {
    let decline = false;
    let urgent = false;
    if (teamPlan !== null && assigned && isFighterActive(self)) {
      const call = planCallOption(world, self, teamPlan);
      if (call !== null) {
        urgent = call.urgent === true;
        const local = localBossJob(world, self);
        if (local !== null) {
          decline = !shouldSwitchTamLoTask({ kind: campTaskKind(local.idx), distM: local.distM }, call);
          planDeclineReason = decline ? `boss:${local.idx}>${call.reason}` : `${call.reason}>boss:${local.idx}`;
        } else {
          // 57: When grouped with allies next to visible enemies (combat likely right here), stay instead of
          // walking away to a distant non-urgent task.
          const standoff = detectLocalCombatStandoff(world, self, visibleEnemiesScratch);
          if (standoff.active && call.distM > 24.0) {
            decline = !shouldSwitchTamLoTask({ kind: 'imminentCombat', distM: 0 }, call);
            planDeclineReason = decline ? `combat_standoff>${call.reason}` : `${call.reason}>combat_standoff`;
          }
        }
      }
    }
    updateTamLoDecisionLatch(planDeclineLatch, {
      enter: decline,
      exit: !decline,
      tick: world.tick,
      minHoldTicks: TAM_LO_DECISION_COMMIT_TICKS,
      urgent: urgent || teamPlan === null || !assigned,
    });
    return planDeclineLatch.on;
  };

  /** 31: task kind of jungle camp `campIdx` (boss / buff / camp). */
  const campTaskKind = (campIdx: number): TamLoTaskKind => {
    if (campIdx === TAM_LO_CAMP_G) return 'bossBacHai';
    if (campIdx === TAM_LO_CAMP_H) return 'bossViking';
    const c = TAM_LO_JUNGLE_CAMPS[campIdx];
    return c !== undefined && c.slots.some((s) => s.kind === 'sonTac' || s.kind === 'thucNhanHoa') ? 'buffCamp' : 'camp';
  };

  /** 31: our side's participants in the fight on boss `m` (any tier incl. human players, self included) + their DPS. */
  const bossParticipants = (world: World, self: FighterState, m: MonsterState): { n: number; dpsPerTick: number } => {
    let n = 0;
    let dps = 0;
    for (const a of world.fighters) {
      if (a.teamId !== self.teamId || !isFighterActive(a)) continue;
      let part = a.targetId === m.id || m.targetId === a.id || hypot2(a.x - m.x, a.z - m.z) <= TAM_LO_BOSS_PARTICIPANT_M + m.radius;
      if (!part) {
        for (const d of m.damagers) {
          if (d.id === a.id && world.tick - d.tick <= RECENT_DAMAGER_TICKS) {
            part = true;
            break;
          }
        }
      }
      if (!part) continue;
      n += 1;
      dps += heroDpsPerTick(a.characterId) * fighterDmgMult(a) * TAM_LO_CAMP_DPS_EFFICIENCY;
    }
    return { n, dpsPerTick: dps };
  };

  const bossCommitLatch = createTamLoDecisionLatch(false);
  let bossCommitCamp = -1;
  /** Last tick the commitment drove the bot (intent OBJECTIVE, no steal / ward-break overlay that tick). */
  let bossCommitTick = -1_000_000;
  let bossCommitReason = '';

  /**
   * 31: boss commitment (hard / superHard). Once the bot is in a boss fight that is a group fight (>= 2 of our side,
   * human players included) or that the group estimate says it survives, it stays until the boss dies. Exits: HP < 20%,
   * enemy heroes outnumbering us within 15m, the boss resetting / gone, or an urgent job elsewhere (findFarJob). Runs
   * before every other objective branch (retreat / soft recall / shopping / team plan / steal), which used to pull bots
   * off a boss half-way ("đánh 1–2 chiêu rồi quay đi").
   */
  const runBossCommit = (
    world: World,
    self: FighterState,
    selfHpFrac: number,
    teamPlan: TamLoTeamPlan | null,
    inAssignedPlan: boolean,
    clampOpts: TamLoClampOpts,
  ): Command[] | null => {
    const now = world.tick;
    const tl = world.tamLo;
    let m: MonsterState | null = null;
    if (tl && isFighterActive(self) && self.recallTicks === 0) {
      for (const o of tl.monsters) {
        if (o.hp <= 0 || !isTamLoBossKind(o.monsterKind) || (tl.camps[o.camp]?.mode ?? 0) !== 1) continue;
        let engaged = self.targetId === o.id || o.targetId === self.id;
        if (!engaged) {
          for (const d of o.damagers) {
            if (d.id === self.id && now - d.tick <= RECENT_DAMAGER_TICKS) {
              engaged = true;
              break;
            }
          }
        }
        if (!engaged && bossCommitLatch.on && bossCommitCamp === o.camp) {
          const camp = TAM_LO_JUNGLE_CAMPS[o.camp]!;
          engaged = hypot2(o.x - self.x, o.z - self.z) <= camp.leash + 4;
        }
        if (engaged) {
          m = o;
          break;
        }
      }
    }
    let want = false;
    let hardExit = false;
    let reason = '';
    if (m === null || !isActorVisibleToTeam(world, m, self.teamId)) {
      hardExit = true;
      reason = 'no_boss';
    } else if (selfHpFrac < TAM_LO_BOSS_COMMIT_MIN_HP_FRAC) {
      hardExit = true;
      reason = 'low_hp';
    } else {
      let enemies = 0;
      let enemyAttackingSelf = false;
      const nearbyEnemies: FighterState[] = [];
      for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
        const e = visibleEnemiesScratch[i]!;
        if (hypot2(e.x - self.x, e.z - self.z) <= TAM_LO_BOSS_COMMIT_ENEMY_M || hypot2(e.x - m.x, e.z - m.z) <= TAM_LO_BOSS_COMMIT_ENEMY_M) {
          enemies += 1;
          nearbyEnemies.push(e);
          if (e.targetId === self.id || e.cast?.targetId === self.id || isEnemyHittingSelf(e, self, now)) {
            enemyAttackingSelf = true;
          }
        }
      }
      const bossAllies: FighterState[] = [];
      if (enemies > 0) {
        for (const a of world.fighters) {
          if (a.teamId === self.teamId && isFighterActive(a) && hypot2(a.x - m.x, a.z - m.z) <= TAM_LO_BOSS_COMMIT_ENEMY_M) {
            bossAllies.push(a);
          }
        }
      }
      const allies = bossAllies.length;
      if (enemies > allies) {
        hardExit = true;
        reason = 'outnumbered';
      } else if (enemies > 0) {
        // 61: Never let the whole squad ignore an enemy hero harassing/hitting us at a boss pit.
        // Split deterministically: keep 1 bot on the boss (or up to 2 when boss <= 35% HP to finish it fast)
        // preferring bots NOT directly targeted by enemies; everyone else (and the attacked bot) turns to fight the enemy.
        const bossHpFrac = m.hp / Math.max(1, m.maxHp);
        const keepOnBoss =
          allies <= 2
            ? 0
            : bossHpFrac <= 0.35
              ? Math.min(2, Math.max(1, allies - Math.max(1, enemies)))
              : 1;
        let stayOnBoss = false;
        if (keepOnBoss > 0 && !enemyAttackingSelf) {
          const botAllies = bossAllies
            .filter((a) => a.tier !== 'human')
            .sort((a, b) => {
              const aHit = nearbyEnemies.some((e) => e.targetId === a.id || e.cast?.targetId === a.id) ? 1 : 0;
              const bHit = nearbyEnemies.some((e) => e.targetId === b.id || e.cast?.targetId === b.id) ? 1 : 0;
              if (aHit !== bHit) return aHit - bHit;
              const da = hypot2(a.x - m.x, a.z - m.z);
              const db = hypot2(b.x - m.x, b.z - m.z);
              if (Math.abs(da - db) > 1e-4) return da - db;
              return a.id - b.id;
            });
          const rank = botAllies.findIndex((a) => a.id === self.id);
          stayOnBoss = rank >= 0 && rank < keepOnBoss;
        }
        if (!stayOnBoss) {
          hardExit = true;
          reason = 'boss_peel_enemy';
        }
      }
      if (!hardExit) {
        const part = bossParticipants(world, self, m);
        const d = hypot2(m.x - self.x, m.z - self.z);
        const est = estimateTamLoBossGroupFight(m, part.dpsPerTick, m.targetId === self.id, d <= JUNGLE_SLAM_RADIUS + m.radius + 0.5, fighterDefMult(self));
        want = shouldCommitTamLoBoss({
          participants: part.n,
          est,
          selfHp: self.hp + self.shield,
          selfHpFrac,
          potionHeal: tamLoPotionHealOver(self, est.killTicks),
        });
        reason = want ? `group:${part.n}` : 'solo_too_strong';
        const far = findFarJob(world, self, teamPlan, inAssignedPlan, m.camp);
        if (far !== null && shouldSwitchTamLoTask({ kind: campTaskKind(m.camp), distM: d }, far)) {
          want = false;
          hardExit = far.urgent === true;
          reason = `far:${far.reason}`;
        }
      }
    }
    updateTamLoDecisionLatch(bossCommitLatch, {
      enter: want,
      exit: !want,
      tick: now,
      minHoldTicks: TAM_LO_DECISION_COMMIT_TICKS,
      urgent: hardExit,
    });
    if (reason !== bossCommitReason && (bossCommitLatch.on || want || bossCommitCamp >= 0)) bossCommitReason = reason;
    if (!bossCommitLatch.on || m === null) {
      if (!bossCommitLatch.on) bossCommitCamp = -1;
      return null;
    }
    bossCommitCamp = m.camp;
    const jc = TAM_LO_JUNGLE_CONFIG[resolveTamLoTier(self, difficulty)];
    const cmds = execCampFight(world, self, m.camp, jc, clampOpts) ?? [];
    bossCommitTick = now;
    macroMode = 'lane';
    return cmds;
  };

  /** 31: the bot holds an engaged camp unless the defense the team gave it outscores that camp (camp it is in now). */
  const campHoldYieldsToDefense = (world: World, self: FighterState, teamPlan: TamLoTeamPlan | null, inAssignedPlan: boolean): boolean => {
    if (!world.tamLo) return true;
    let campIdx = -1;
    let campD = Infinity;
    for (const m of world.tamLo.monsters) {
      if (m.hp <= 0) continue;
      if (self.targetId === m.id || m.targetId === self.id) {
        campIdx = m.camp;
        campD = hypot2(m.x - self.x, m.z - self.z);
        if (self.targetId === m.id) break;
      }
    }
    if (campIdx < 0) return true;
    const far = findFarJob(world, self, teamPlan, inAssignedPlan, campIdx);
    return far === null || shouldSwitchTamLoTask({ kind: campTaskKind(campIdx), distM: campD }, far);
  };

  /** 26a: per enemy ward id, whether this bot decided to break it (normal bots roll once, 50%). */
  const wardBreakDecision = new Map<number, boolean>();
  const maybeBreakEnemyWard = (world: World, self: FighterState, tier: TamLoDifficultyTier): Command[] | null => {
    if (world.config.mode !== 'tamLo' || !world.tamLo || world.tamLo.wards.length === 0 || !isFighterActive(self)) return null;
    if (tier !== 'normal' && tier !== 'hard' && tier !== 'superHard') return null;
    // not in a fight: not retreating / recalling / fighting, low HP excluded, no visible enemy hero within 10m
    if (macroMode === 'fight' || macroMode === 'disengage' || macroMode === 'retreat_recall' || self.recallTicks > 0) return null;
    if (self.hp < self.maxHp * 0.35) return null;
    for (const e of world.fighters) {
      if (e.teamId === self.teamId || !isFighterActive(e) || !isActorVisibleToTeam(world, e, self.teamId)) continue;
      if (hypot2(e.x - self.x, e.z - self.z) <= TAM_LO_AI_WARD_BREAK_SAFE_ENEMY_M) return null;
    }
    let best: TamLoWardState | null = null;
    let bestD = TAM_LO_AI_WARD_BREAK_RADIUS_M;
    for (const w of world.tamLo.wards) {
      if (w.teamId === self.teamId || w.hp <= 0 || !isTamLoWardVisibleToTeam(world, w, self.teamId)) continue;
      const d = hypot2(w.x - self.x, w.z - self.z);
      if (d > bestD + 1e-9) continue;
      let want = wardBreakDecision.get(w.id);
      if (want === undefined) {
        want = tier === 'normal' ? rng.chance(0.5) : true;
        wardBreakDecision.set(w.id, want);
      }
      if (!want) continue;
      best = w;
      bestD = d;
    }
    if (best === null) return null;
    const tid = tamLoWardTargetId(best);
    if (self.targetId === tid && self.autoAttack) return [];
    return [{ actor: self.id, type: 'target', targetId: tid, autoAttack: true }];
  };

  // -------------------------------------------------------------------------------------------------------------------
  // 27: "rình cướp" — last-hit steal of a buff / boss the enemy team is taking while we cannot contest it.
  // Uses only what our team sees (fog mask) plus guesses (an enemy hero lost from sight near the pit, or the monster seen
  // losing HP in the last 5s). Phases: lurk on the 8–11m ring (bush / fog first) -> strike when the HP left at our
  // arrival fits in our ~1s burst -> flee toward our nearest tower. hard / superHard: buffs + bosses; normal: bosses with
  // a 50% roll per monster; easy: never.
  // -------------------------------------------------------------------------------------------------------------------
  type StealPhase = 'none' | 'lurk' | 'strike' | 'flee';
  let stealPhase: StealPhase = 'none';
  let stealMonsterId: number | null = null;
  let stealSince = -1;
  let stealReason = '';
  let stealCooldownUntil = -1;
  let stealCheckTick = -1_000_000;
  let stealLurk: TamLoPoint | null = null;
  let stealLurkTick = -1_000_000;
  let stealRetreat: TamLoPoint | null = null;
  const stealDecision = new Map<number, boolean>();
  const stolenIds: number[] = [];
  let stealLastEval = { burst: 0, atArrival: 0 };
  /**
   * Observed monster HP while seen: samples (tick, hp) of the last 2s (HP loss rate over that window = the enemy team's
   * damage on it) and the last tick it was seen losing HP.
   */
  const monsterHpSeen = new Map<number, { samples: { tick: number; hp: number }[]; dropTick: number; dps: number; chunk: number }>();
  const STEAL_DPS_WINDOW_TICKS = 2 * TAM_LO_TICKS_PER_REAL_SEC;

  const observeStealMonsters = (world: World, self: FighterState): void => {
    const now = world.tick;
    for (const m of world.tamLo!.monsters) {
      if (m.hp <= 0 || !isTamLoStealKind(m.monsterKind) || !isActorVisibleToTeam(world, m, self.teamId)) continue;
      let rec = monsterHpSeen.get(m.id);
      if (rec === undefined) {
        rec = { samples: [], dropTick: m.hp < m.maxHp ? now : -1_000_000, dps: 0, chunk: 0 };
        monsterHpSeen.set(m.id, rec);
      }
      const last = rec.samples.length > 0 ? rec.samples[rec.samples.length - 1]! : null;
      if (last !== null && last.tick === now) continue;
      if (last !== null && now - last.tick > 30) rec.samples.length = 0; // lost sight for a while: restart the window
      if (last !== null && m.hp < last.hp) rec.dropTick = now;
      rec.samples.push({ tick: now, hp: m.hp });
      while (rec.samples.length > 1 && now - rec.samples[0]!.tick > STEAL_DPS_WINDOW_TICKS) rec.samples.shift();
      const first = rec.samples[0]!;
      const span = now - first.tick;
      rec.dps = span >= 24 ? Math.max(0, first.hp - m.hp) / span : 0;
      // biggest single-tick HP loss in the window: the size of the enemy team's hits we race against
      let chunk = 0;
      for (let i = 1; i < rec.samples.length; i += 1) chunk = Math.max(chunk, rec.samples[i - 1]!.hp - rec.samples[i]!.hp);
      rec.chunk = chunk;
    }
  };

  /** Enemy heroes taking monster `m`: seen within 12m (or lost from sight there in the last 3s). */
  const stealEnemiesNear = (world: World, m: MonsterState): number => {
    const now = world.tick;
    let n = 0;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      if (hypot2(e.x - m.x, e.z - m.z) <= TAM_LO_STEAL_ENEMY_NEAR_M) n += 1;
    }
    for (const [id, rec] of lastSeenEnemies) {
      if (rec.tick >= now || now - rec.tick > 3 * TAM_LO_TICKS_PER_REAL_SEC) continue;
      const e = findFighterFast(world.fighters, id);
      if (!e || !isFighterActive(e)) continue;
      if (hypot2(rec.x - m.x, rec.z - m.z) <= TAM_LO_STEAL_ENEMY_NEAR_M) n += 1;
    }
    return n;
  };

  /** Unseen monster: enemy heroes guessed at it (lost from sight within 15m in the last 8s), or 1 if it was seen losing HP. */
  const stealGuessEnemies = (world: World, self: FighterState, m: MonsterState): number => {
    const now = world.tick;
    let n = 0;
    for (const [id, rec] of lastSeenEnemies) {
      if (now - rec.tick > 8 * TAM_LO_TICKS_PER_REAL_SEC) continue;
      const e = findFighterFast(world.fighters, id);
      // only heroes we lost from sight (a seen one is counted by stealEnemiesNear)
      if (!e || !isFighterActive(e) || e.teamId === self.teamId || isActorVisibleToTeam(world, e, self.teamId)) continue;
      if (hypot2(rec.x - m.x, rec.z - m.z) <= 15) n += 1;
    }
    const seen = monsterHpSeen.get(m.id);
    if (n === 0 && seen !== undefined && now - seen.dropTick <= TAM_LO_STEAL_HP_MEMORY_SEC * TAM_LO_TICKS_PER_REAL_SEC) n = 1;
    return n;
  };

  const stealAlliesReach = (world: World, self: FighterState, m: MonsterState): number => {
    const reach = jungleSpeedPerTick(world, self) * TAM_LO_STEAL_ALLY_REACH_SEC * TAM_LO_TICKS_PER_REAL_SEC;
    let n = 0;
    for (const a of world.fighters) {
      if (a.teamId !== self.teamId || !isFighterActive(a)) continue;
      if (a.id === self.id || hypot2(a.x - m.x, a.z - m.z) <= reach + TAM_LO_STEAL_ENEMY_NEAR_M * 0.5) n += 1;
    }
    return n;
  };

  /** Damage the bot can land on `m` within ~1s (one normal hit + the best ready damage skill) and its reach. */
  const stealBurst = (world: World, self: FighterState, m: MonsterState): { burst: number; reach: number; skillId: string; skillRange: number } => {
    const ext = bossExtraRadius(m as unknown as StructureState);
    const normalSk = getSkillFor(self, NORMAL_SKILL.id) ?? NORMAL_SKILL;
    const normalRange = effectiveRange(self, normalSk, world.config.balance, world.config.mode) + ext + m.radius;
    const normal = estimateNormalDamageV2(self, { suyNhuocTicks: m.suyNhuocTicks, poisonTicks: m.poisonTicks }, world);
    const pick = pickTamLoDamageSkill(self, world, 0, { extraRadius: ext + m.radius });
    const sk = pick.skillId !== NORMAL_SKILL.id ? getSkillFor(self, pick.skillId) : null;
    // what lands in the first ~0.5s of the cast (the last hit is a race against the enemy team's swings)
    const skillDmg = sk && self.mp >= sk.mpCost && (self.cooldowns[sk.id] ?? 0) <= 0 ? tamLoEarlyBurst(sk, 24) : 0;
    const normalEarly = Math.min(normal, tamLoEarlyBurst(normalSk, 24) > 0 ? normal : 0);
    return {
      burst: skillDmg > 0 ? skillDmg : normalEarly,
      reach: normalRange,
      skillId: skillDmg > 0 ? pick.skillId : NORMAL_SKILL.id,
      skillRange: pick.range,
    };
  };

  const endSteal = (now: number, reason: string, cooldownSec: number): void => {
    stealPhase = 'none';
    stealMonsterId = null;
    stealLurk = null;
    stealReason = reason;
    stealCooldownUntil = now + Math.round(cooldownSec * TAM_LO_TICKS_PER_REAL_SEC);
  };

  const startFlee = (world: World, self: FighterState, reason: string): void => {
    stealPhase = 'flee';
    stealSince = world.tick;
    stealReason = reason;
    stealRetreat = tamLoStealRetreatPoint(world, self);
  };

  const maybeStealMonster = (world: World, self: FighterState, tier: TamLoDifficultyTier): Command[] | null => {
    if (world.config.mode !== 'tamLo' || !world.tamLo || world.phase !== 'fighting') return null;
    if (tier !== 'normal' && tier !== 'hard' && tier !== 'superHard') return null;
    const now = world.tick;
    if (!isFighterActive(self)) {
      if (stealPhase !== 'none') endSteal(now, 'dead', 0);
      return null;
    }
    observeStealMonsters(world, self);
    const hpFrac = self.hp / Math.max(1, self.maxHp);
    const cmds: Command[] = [];
    if (stealPhase === 'flee') {
      const r = stealRetreat ?? tamLoStealRetreatPoint(world, self);
      const el = now - stealSince;
      const near = nearestVisEnemyHeroDist(self);
      if (el >= 10 * TAM_LO_TICKS_PER_REAL_SEC || hypot2(r.x - self.x, r.z - self.z) <= 6 || (el >= 4 * TAM_LO_TICKS_PER_REAL_SEC && near > 18)) {
        endSteal(now, 'safe', 6);
        return null;
      }
      issueSafeMove(self, world, r.x, r.z, cmds, undefined, true);
      maybeAddKinhCong(self, world, cmds, near <= 12, 0);
      return cmds;
    }
    if (stealPhase === 'none') {
      if (now < stealCooldownUntil || now - stealCheckTick < 12) return null;
      stealCheckTick = now;
      if (self.recallTicks > 0 || macroMode === 'fight' || hpFrac < TAM_LO_STEAL_MIN_HP_FRAC) return null;
      let best: MonsterState | null = null;
      let bestD = TAM_LO_STEAL_START_M;
      for (const m of world.tamLo.monsters) {
        if (m.hp <= 0 || !isTamLoStealKind(m.monsterKind)) continue;
        if (tier === 'normal' && !isTamLoBossKind(m.monsterKind)) continue;
        const d = hypot2(m.x - self.x, m.z - self.z);
        if (d > bestD) continue;
        const visible = isActorVisibleToTeam(world, m, self.teamId);
        // a monster at full HP nobody is hitting is not being taken
        if (visible && m.hp >= m.maxHp && (m.targetId === null || findFighterFast(world.fighters, m.targetId)?.teamId === self.teamId)) continue;
        const enemiesNear = visible ? stealEnemiesNear(world, m) : stealGuessEnemies(world, self, m);
        const retreat = tamLoStealRetreatPoint(world, self);
        const ok = shouldStartTamLoSteal({
          enemiesNear,
          alliesReach: stealAlliesReach(world, self, m),
          selfHpFrac: hpFrac,
          distToMonster: d,
          retreatClear: isTamLoRetreatClear(self.x, self.z, retreat, visibleEnemiesScratch),
        });
        if (!ok) continue;
        let want = stealDecision.get(m.id);
        if (want === undefined) {
          want = tier === 'normal' ? rng.chance(0.5) : true;
          stealDecision.set(m.id, want);
        }
        if (!want) continue;
        best = m;
        bestD = d;
      }
      if (best === null) return null;
      stealPhase = 'lurk';
      stealMonsterId = best.id;
      stealSince = now;
      stealReason = isActorVisibleToTeam(world, best, self.teamId) ? 'lurk_seen' : 'lurk_guess';
      stealLurk = null;
      stealLurkTick = -1_000_000;
    }
    const m = stealMonsterId !== null ? world.tamLo.monsters.find((o) => o.id === stealMonsterId) : undefined;
    const fleeNow = (reason: string): Command[] => {
      startFlee(world, self, reason);
      const r = stealRetreat ?? tamLoStealRetreatPoint(world, self);
      const out: Command[] = [];
      issueSafeMove(self, world, r.x, r.z, out, undefined, true);
      maybeAddKinhCong(self, world, out, true, 0);
      return out;
    };
    if (stealPhase === 'strike') {
      if (!m || m.hp <= 0) return fleeNow('strike_done');
      if (hpFrac < TAM_LO_STEAL_MIN_HP_FRAC || now - stealSince > 4 * TAM_LO_TICKS_PER_REAL_SEC) return fleeNow('strike_abort');
      if (!isActorVisibleToTeam(world, m, self.teamId)) {
        issueSafeMove(self, world, m.x, m.z, cmds, undefined, true, { bypassSafeNav: true });
        return cmds;
      }
      const b = stealBurst(world, self, m);
      const dist = hypot2(m.x - self.x, m.z - self.z);
      if (dist <= b.reach + 0.3 && m.hp > b.burst && self.cast === null) {
        // at the monster but its HP is still above our burst: hold (a swing now only softens it for them)
        if (self.state === 'chase' || self.state === 'move' || self.autoAttack) cmds.push({ actor: self.id, type: 'move', x: self.x, z: self.z });
        stealReason = 'strike_hold';
        skillHoldTick = now;
        return cmds;
      }
      if (self.targetId !== m.id || !self.autoAttack) cmds.push({ actor: self.id, type: 'target', targetId: m.id, autoAttack: true });
      if (self.cast === null && b.skillId !== NORMAL_SKILL.id && dist <= b.skillRange + 0.05) cmds.push({ actor: self.id, type: 'skill', skillId: b.skillId });
      return cmds;
    }
    // lurk
    if (!m || m.hp <= 0) {
      endSteal(now, 'gone', 4);
      return null;
    }
    const visible = isActorVisibleToTeam(world, m, self.teamId);
    const retreat = tamLoStealRetreatPoint(world, self);
    const enemiesNear = visible ? stealEnemiesNear(world, m) : stealGuessEnemies(world, self, m);
    const stillOk =
      now - stealSince <= 25 * TAM_LO_TICKS_PER_REAL_SEC &&
      shouldStartTamLoSteal({
        enemiesNear,
        alliesReach: stealAlliesReach(world, self, m),
        selfHpFrac: hpFrac,
        distToMonster: Math.min(hypot2(m.x - self.x, m.z - self.z), TAM_LO_STEAL_START_M),
        retreatClear: isTamLoRetreatClear(self.x, self.z, retreat, visibleEnemiesScratch),
      });
    if (!stillOk) {
      endSteal(now, 'lurk_abort', 5);
      return null;
    }
    if (visible) {
      const b = stealBurst(world, self, m);
      const dist = hypot2(m.x - self.x, m.z - self.z);
      const travel = Math.max(0, dist - b.reach) / Math.max(1e-3, jungleSpeedPerTick(world, self));
      const seen = monsterHpSeen.get(m.id);
      stealLastEval = { burst: b.burst, atArrival: m.hp - (seen?.dps ?? 0) * travel };
      // our burst must be worth the race: at least ~their single hit (else a normal-attack-only bot just gets caught)
      if (seen !== undefined && seen.chunk > 0 && b.burst < seen.chunk * 0.8) {
        endSteal(now, 'burst_too_small', 8);
        return null;
      }
      if (shouldStrikeTamLoSteal(m.hp, seen?.dps ?? 0, travel, b.burst)) {
        stealPhase = 'strike';
        stealSince = now;
        stealReason = 'strike';
        cmds.push({ actor: self.id, type: 'target', targetId: m.id, autoAttack: true });
        if (b.skillId !== NORMAL_SKILL.id && dist <= b.skillRange + 0.05 && self.cast === null) cmds.push({ actor: self.id, type: 'skill', skillId: b.skillId });
        maybeAddKinhCong(self, world, cmds, false, dist);
        return cmds;
      }
    }
    if (stealLurk === null || now - stealLurkTick >= 24) {
      stealLurkTick = now;
      // a spot with a straight walkable dash to the monster (the strike must not path around the pit walls)
      const clear = (x: number, z: number): boolean => {
        if (!isTamLoBodyClearAt(x, z, TAM_LO_BODY_RADIUS)) return false;
        const d = hypot2(x - m.x, z - m.z) || 1;
        return isTamLoNavSegmentClear(x, z, m.x + ((x - m.x) / d) * 1.5, m.z + ((z - m.z) / d) * 1.5);
      };
      stealLurk = pickTamLoStealLurkSpot(m.x, m.z, self, retreat, visibleEnemiesScratch, TAM_LO_HERO_VISION_RADIUS, clear) ?? { x: self.x, z: self.z };
    }
    const lurk = stealLurk!;
    if (hypot2(lurk.x - self.x, lurk.z - self.z) > 0.8) {
      issueSafeMove(self, world, lurk.x, lurk.z, cmds, undefined, true, { bypassSafeNav: true });
    } else if (self.targetId !== null && self.autoAttack) {
      cmds.push({ actor: self.id, type: 'move', x: self.x, z: self.z });
    }
    return cmds;
  };

  /** 25 Mắt canh placement (normal+): bush chase, objective pit, invade entrance, laner river / side bush. */
  const maybeWardCommand = (world: World, self: FighterState): Command | null => {
    const now = world.tick;
    if (world.config.mode !== 'tamLo' || !world.tamLo || world.phase !== 'fighting' || !isFighterActive(self)) return null;
    if (self.inv.wards <= 0 || now - wardCheckTick < 6) return null;
    wardCheckTick = now;
    const tier = resolveTamLoTier(self, difficulty);
    const jc = TAM_LO_JUNGLE_CONFIG[tier];
    if (!jc.wards || now - lastWardTick < jc.wardCooldownTicks) return null;
    const wards = world.tamLo.wards;
    const place = (p: TamLoPoint | null, reason: string): Command | null => {
      if (p === null) return null;
      lastWardTick = now;
      lastWardReason = reason;
      return { actor: self.id, type: 'placeWard', x: p.x, z: p.z };
    };
    const tryExact = (x: number, z: number): TamLoPoint | null => {
      const qx = quantizeWardCoord(x);
      const qz = quantizeWardCoord(z);
      if (!isTamLoWardSpotValid(self, qx, qz) || hasAlliedWardNear(wards, self.teamId, qx, qz, jc.wardAllySpacingM)) return null;
      return { x: qx, z: qz };
    };
    // 1. chasing an enemy that just vanished into a bush within 7m: ward that bush
    for (const [id, rec] of lastSeenEnemies) {
      if (now - rec.tick > TAM_LO_BUSH_CHASE_TICKS || now - rec.tick < 1) continue;
      if (id !== self.targetId && id !== lockedTargetId && id !== cachedTargetId && id !== searchEnemyId) continue;
      const e = findFighterFast(world.fighters, id);
      if (!e || !isFighterActive(e) || isActorVisibleToTeam(world, e, self.teamId)) continue;
      const bi = findVanishBush(rec);
      if (bi < 0) continue;
      const p = pointInsideBush(bi, rec.x, rec.z);
      if (hypot2(p.x - self.x, p.z - self.z) > 7) continue;
      const w = tryExact(p.x, p.z);
      if (w) return place(w, 'bush_chase');
    }
    if (assignedRole === 'roam') {
      // 2. objective pit
      if (jMode === 'objective' && jCamp >= 0) {
        for (const t of objectiveWardTargets(jCamp)) {
          if (hypot2(t.x - self.x, t.z - self.z) > 6.9) continue;
          const w = tryExact(t.x, t.z);
          if (w) return place(w, 'objective');
        }
        // at the stage with no ring spot in reach (walls): the farthest accepted point toward the pit centre
        const c = TAM_LO_JUNGLE_CAMPS[jCamp]!;
        const stage = objectiveStagePoint(jCamp, self.teamId);
        if (hypot2(stage.x - self.x, stage.z - self.z) <= 2.5) {
          const w = pickTamLoWardPoint(self, c.x, c.z, wards, jc.wardAllySpacingM);
          if (w) return place(w, 'objective');
        }
      }
      // 3. invade: the enemy jungle entrance behind the camp (where its owners come from)
      if (jMode === 'invade' && !jInvadeWardDone && jCamp >= 0) {
        const c = TAM_LO_JUNGLE_CAMPS[jCamp]!;
        if (hypot2(c.x - self.x, c.z - self.z) <= 12) {
          const eh = TAM_LO_HOMES[self.teamId === 0 ? 1 : 0];
          const w = pickTamLoWardPoint(self, self.x + (eh.x - self.x) * 0.1, self.z + (eh.z - self.z) * 0.1, wards, jc.wardAllySpacingM);
          jInvadeWardDone = true;
          if (w) return place(w, 'invade');
        }
      }
      return null;
    }
    // 4. laner past the middle of the lane: river / side bush on the gank path, none of ours nearby
    if (assignedRole === null) return null;
    const lane: TamLoLaneId = assignedRole;
    const proj = projectOntoTeamLane(self.x, self.z, self.teamId, lane);
    if (proj.distToLane > 10 || proj.progress < proj.totalLen / 2) return null;
    if (hasAlliedWardNear(wards, self.teamId, self.x, self.z, 20)) return null;
    let best: TamLoPoint | null = null;
    let bestD = 7;
    for (let bi = 0; bi < TAM_LO_BUSHES.length; bi += 1) {
      for (const c of TAM_LO_BUSHES[bi]!.circles) {
        if (hypot2(c.x - self.x, c.z - self.z) > 7 + c.r) continue;
        const ld = laneDistOf(c.x, c.z, lane);
        if (ld < 3 || ld > 20) continue;
        const p = pointInsideBush(bi, self.x, self.z);
        const d = hypot2(p.x - self.x, p.z - self.z);
        if (d < bestD) {
          bestD = d;
          best = p;
        }
      }
    }
    if (best === null) return null;
    return place(tryExact(best.x, best.z), 'lane_bush');
  };

  const executeObjectiveMode = (
    world: World,
    self: FighterState,
    cfg: TamLoLevelConfig,
    activeLane: TamLoLaneId,
    avoidBushes: boolean,
    clampOpts: TamLoClampOpts,
    clampPointFn: (x: number, z: number) => { x: number; z: number },
    skipIdlePatrolNearHeldTower = false,
  ): Command[] => {
    if (macroMode === 'defend') {
      const target =
        cachedTargetId !== null ? findFighterFast(world.fighters, cachedTargetId) : undefined;
      if (!hardBrain && target && isFighterActive(target) && isActorVisibleToTeam(world, target, self.teamId)) {
        // (hard: fighting the attacker is GIAO TRANH's job, see decideTamLoHardState)
        const d = hypot2(target.x - self.x, target.z - self.z);
        if (d <= 11.0) {
          const obs = buildTamLoCombatObs(self, target, world);
          return execCombat(obs, clampPointFn);
        }
      }
      if (cachedDest !== null && (cachedTargetId !== null || hypot2(cachedDest.x - self.x, cachedDest.z - self.z) > 9.5)) {
        const cmds: Command[] = [];
        issueSafeMove(self, world, cachedDest.x, cachedDest.z, cmds, clampOpts);
        maybeAddKinhCong(self, world, cmds, true, 0);
        return cmds;
      }
    }

    if (macroMode === 'push' && cachedTargetId === null && cachedDest !== null) {
      if (hypot2(cachedDest.x - self.x, cachedDest.z - self.z) > 8.5) {
        const cmds: Command[] = [];
        issueSafeMove(self, world, cachedDest.x, cachedDest.z, cmds, clampOpts);
        maybeAddKinhCong(self, world, cmds, false, hypot2(cachedDest.x - self.x, cachedDest.z - self.z));
        return cmds;
      }
    }

    if (macroMode === 'push' && cachedTargetId !== null) {
      const s = world.structures.find((st) => st.id === cachedTargetId);
      const sSafe =
        s !== undefined &&
        isStructureActive(s) &&
        !isStructureInvulnerable(world, s) &&
        (isEnemyTowerSafeToEnter(world, s, self.teamId) || isTowerRetargetGrace(world, self, s));
      if (s && sSafe) {
        const cmds: Command[] = [];
        if (self.targetId !== s.id) {
          cmds.push({ actor: self.id, type: 'target', targetId: s.id, autoAttack: false });
        }
        if (self.cast !== null) {
          return cmds;
        }
        const dist = hypot2(s.x - self.x, s.z - self.z);
        let skillId: string;
        let effRange: number;
        if (cfg.skillOnAll) {
          const pick = pickTamLoDamageSkill(self, world, dist, { extraRadius: bossExtraRadius(s) });
          skillId = pick.skillId;
          effRange = pick.range;
        } else {
          skillId = pickStructureAttackSkill(self, dist, world);
          const sk = getSkillFor(self, skillId);
          effRange = (sk ? effectiveRange(self, sk, world.config.balance, world.config.mode) : 2.2) + bossExtraRadius(s);
        }
        if (dist <= effRange + 0.05) {
          cmds.push({ actor: self.id, type: 'skill', skillId });
        } else {
          const before = cmds.length;
          issueSafeMove(self, world, s.x, s.z, cmds, {
            allowDiveStructureId: s.id,
            allowRetargetGrace: !isEnemyTowerSafeToEnter(world, s, self.teamId),
            exitTowerIds: clampOpts.exitTowerIds,
            suspectedBushes,
            avoidSuspectedBushes: avoidBushes,
          });
          // 33b: if rubble / clamp prevented a step while pushing a safe vulnerable structure, let sim A* walk around & hit.
          if (hardBrain && cmds.length === before && self.state === 'idle') {
            cmds.push({ actor: self.id, type: 'target', targetId: s.id, autoAttack: true });
          } else if (hardBrain && dist <= effRange + 4.5 && s.structureKind !== 'tower' && self.state !== 'chase') {
            const tIdx = cmds.findIndex((c) => c.type === 'target' && c.targetId === s.id);
            if (tIdx >= 0) cmds[tIdx] = { actor: self.id, type: 'target', targetId: s.id, autoAttack: true };
            else if (self.targetId !== s.id || !self.autoAttack) cmds.push({ actor: self.id, type: 'target', targetId: s.id, autoAttack: true });
          }
        }
        return cmds;
      }
    }

    if (macroMode === 'roam_gank' && cachedDest !== null) {
      const cmds: Command[] = [];
      const via = !hardBrain ? pickRouteBush(self, cachedDest) : null;
      const wp = via !== null ? { x: via.cx, z: via.cz } : cachedDest;
      issueSafeMove(self, world, wp.x, wp.z, cmds, clampOpts);
      maybeAddKinhCong(self, world, cmds, false, hypot2(cachedDest.x - self.x, cachedDest.z - self.z));
      return cmds;
    }

    if (macroMode === 'search_bush' && cachedDest !== null) {
      const cmds: Command[] = [];
      if (getTamLoBushIndex(self.x, self.z) === searchBushIdx) {
        if (searchInsideSince < 0) searchInsideSince = world.tick;
        if (world.tick - searchInsideSince > 36) {
          const rec = searchEnemyId !== null ? lastSeenEnemies.get(searchEnemyId) : undefined;
          if (rec) rec.searched = true;
          macroMode = 'lane';
          cachedDest = null;
          searchEnemyId = null;
          searchBushIdx = -1;
          searchInsideSince = -1;
          intentCommitUntil = world.tick;
          lastMacroEvalTick = -1000;
        }
      } else {
        issueSafeMove(
          self,
          world,
          cachedDest.x,
          cachedDest.z,
          cmds,
          { ...clampOpts, allowedBushId: searchBushIdx, avoidSuspectedBushes: false, forbidAllBushes: false },
        );
      }
      return cmds;
    }

    if (macroMode === 'ambush' && cachedDest !== null && !clampOpts.forbidAllBushes) {
      const cmds: Command[] = [];
      const dBush = hypot2(cachedDest.x - self.x, cachedDest.z - self.z);
      if (dBush > 1.8) {
        issueSafeMove(self, world, cachedDest.x, cachedDest.z, cmds, clampOpts);
      } else if (world.tick - lastPatrolFlipTick >= 140 && self.state !== 'move') {
        lastPatrolFlipTick = world.tick;
        patrolSign = -patrolSign;
        issueSafeMove(self, world, cachedDest.x + patrolSign * 1.1, cachedDest.z - patrolSign * 1.1, cmds, clampOpts);
      }
      return cmds;
    }

    // Default 'lane' mode: Farm minions (last-hit priority) + wave positioning
    const holdProgress = computeHoldProgressForLane(world, self.teamId, activeLane);
    let leadAllyMinionProg = -1;
    let leadAllyMinion: MinionState | null = null;
    for (let i = 0; i < world.minions.length; i += 1) {
      const m = world.minions[i]!;
      if (m.teamId !== self.teamId || !isMinionActive(m) || m.lane !== activeLane) continue;
      const proj = projectOntoTeamLane(m.x, m.z, self.teamId, activeLane);
      if (proj.progress > leadAllyMinionProg) {
        leadAllyMinionProg = proj.progress;
        leadAllyMinion = m;
      }
    }

    const hasWaveAhead = leadAllyMinion !== null && leadAllyMinionProg >= holdProgress - 6.0;
    const normalSkill = getSkillFor(self, NORMAL_SKILL.id) ?? NORMAL_SKILL;
    const normalRange = effectiveRange(self, normalSkill, world.config.balance, world.config.mode);

    let killableMinion: MinionState | null = null;
    let killableHp = Infinity;
    let killableDist = Infinity;
    let nearestSafeMinion: MinionState | null = null;
    let nearestSafeMinionDist = Infinity;

    const myTower = world.structures.find(
      (s) => s.teamId === self.teamId && isStructureActive(s) && s.lane === activeLane,
    );

    for (let i = 0; i < visibleMinionsScratch.length; i += 1) {
      const m = visibleMinionsScratch[i]!;
      const d = hypot2(m.x - self.x, m.z - self.z);
      const searchCap = Math.max(normalRange + 5.5, 11.5);
      if (d > searchCap) continue;

      const nearAllyWave =
        (leadAllyMinion !== null && hypot2(m.x - leadAllyMinion.x, m.z - leadAllyMinion.z) <= 9.0) ||
        // 100 (hard): a wave fight right here is joined whatever lane we were on our way to
        (hardBrain && world.minions.some((o) => o.teamId === self.teamId && isMinionActive(o) && hypot2(m.x - o.x, m.z - o.z) <= 7.0));
      const nearOwnTower = myTower !== undefined && hypot2(m.x - myTower.x, m.z - myTower.z) <= 15.0;
      const mProj = projectOntoTeamLane(m.x, m.z, self.teamId, activeLane);
      const safeDepth =
        hasWaveAhead
          ? mProj.progress <= leadAllyMinionProg + 5.5
          : nearOwnTower || mProj.progress <= holdProgress + cfg.pushWithoutWaveMarginM + 3.0;

      if (!nearAllyWave && !nearOwnTower && !safeDepth) continue;
      if (!isMinionSafeToAttack(world, self, m, normalRange, avoidBushes)) continue;

      if (cfg.lastHitMinions) {
        const dmg = estimateNormalDamageV2(self, m, world);
        if (m.hp <= dmg && d <= Math.max(normalRange + 4.5, 10.5)) {
          if (m.hp < killableHp || (m.hp === killableHp && d < killableDist)) {
            killableMinion = m;
            killableHp = m.hp;
            killableDist = d;
          }
        }
      }

      // 30 (hard): a minion hitting one of our structures is engaged from the whole search radius (the bot used to wait
      // ~5s behind its tower for the wave to walk into 6.5m)
      const hitsOurs =
        hardBrain && m.targetId !== null && world.structures.some((st) => st.id === m.targetId && st.teamId === self.teamId);
      // 101 (hard): also when our own wave is fighting it: a melee hero used to stand 7m behind that fight and watch
      if (d <= (hitsOurs || (hardBrain && nearAllyWave) ? searchCap : Math.max(normalRange + 3.0, 6.5)) && d < nearestSafeMinionDist) {
        nearestSafeMinion = m;
        nearestSafeMinionDist = d;
      }
    }

    const chosenMinion = killableMinion ?? nearestSafeMinion;
    if (chosenMinion !== null) {
      const cmds: Command[] = [];
      if (self.targetId !== chosenMinion.id) {
        cmds.push({ actor: self.id, type: 'target', targetId: chosenMinion.id, autoAttack: false });
      }
      if (self.cast !== null) {
        return cmds;
      }
      const d = hypot2(chosenMinion.x - self.x, chosenMinion.z - self.z);
      let minionSkill = 'normal';
      let minionRange = normalRange;
      if (cfg.skillOnAll) {
        let cluster = 0;
        for (let i = 0; i < visibleMinionsScratch.length; i += 1) {
          const o = visibleMinionsScratch[i]!;
          if (o.id !== chosenMinion.id && hypot2(o.x - chosenMinion.x, o.z - chosenMinion.z) <= 2.2) cluster += 1;
        }
        // 30: the skill is picked for the minion, not for this exact distance: a target 0.5m out of F1 reach used to
        // fall back to a basic attack that the sim's chase then carried out
        const pick = pickTamLoDamageSkill(self, world, hardBrain ? Math.max(0, d - TAM_LO_SKILL_CHASE_SLACK_M) : d, {
          clusterExtra: cluster,
          lastHitHp: chosenMinion.hp,
        });
        minionSkill = pick.skillId;
        minionRange = Math.max(normalRange, pick.range);
      }
      // 30 (hard): within 1.5m of reach the sim's chase closes the gap; re-issuing "step" / "attack" on alternate ticks
      // (the step had a deadband) is gone, and a chase already running this skill is left alone
      // 101: a chase started from further out is left alone too (a step back toward the lane spot used to cancel it each time)
      const chasingIt = self.state === 'chase' && self.targetId === chosenMinion.id;
      if (hardBrain && (chasingIt || d <= minionRange + 1.5)) {
        if (!(self.state === 'chase' && self.targetId === chosenMinion.id && self.chaseSkillId === normalSkillIdOfTamLo(self, minionSkill))) {
          cmds.push({ actor: self.id, type: 'skill', skillId: minionSkill });
        }
        return cmds;
      }
      if (d <= minionRange) {
        cmds.push({ actor: self.id, type: 'skill', skillId: minionSkill });
        return cmds;
      }
      const dx = self.x - chosenMinion.x;
      const dz = self.z - chosenMinion.z;
      const len = d || 1;
      const standR = Math.max(0.4, normalRange - 0.25);
      const before = cmds.length;
      issueSafeMove(
        self,
        world,
        chosenMinion.x + (dx / len) * standR,
        chosenMinion.z + (dz / len) * standR,
        cmds,
        clampOpts,
        true,
        { bypassHopDeadband: true },
      );
      // 26a: the safe clamp left no step toward a minion just out of melee reach (bot froze ~14s next to the wave):
      // attack it anyway, the sim's chase covers the last metre.
      // 101 (hard): from any distance, it was checked to be safe above.
      if (cmds.length === before && self.state !== 'move' && (hardBrain || d <= minionRange + 1.5)) cmds.push({ actor: self.id, type: 'skill', skillId: minionSkill });
      // Target minion is outside attack reach and blocked by safety clamp: fall through to lane positioning instead of freezing.
      if (!(cmds.length === before && self.state === 'idle')) {
        return cmds;
      }
    }

    if (hasWaveAhead) idleAdvance = false;
    const desiredProg = hasWaveAhead
      ? Math.max(8, leadAllyMinionProg + cfg.standDepthOffsetM)
      : holdProgress + cfg.pushWithoutWaveMarginM + (cfg.purposefulPlan && idleAdvance ? 9 : 0);
    const selfProj = projectOntoTeamLane(self.x, self.z, self.teamId, activeLane);

    if (cfg.lanerBushAmbush && !avoidBushes && !clampOpts.forbidAllBushes && !hasWaveAhead && selfProj.distToLane <= 12) {
      let recentEnemyNear = false;
      if (hardBrain) {
        for (let ei = 0; ei < visibleEnemiesScratch.length; ei += 1) {
          const e = visibleEnemiesScratch[ei]!;
          if (hypot2(e.x - self.x, e.z - self.z) <= 16.0) {
            recentEnemyNear = true;
            break;
          }
        }
        if (!recentEnemyNear) {
          for (const rec of lastSeenEnemies.values()) {
            if (world.tick - rec.tick <= cfg.vanishPredictTicks && hypot2(rec.x - self.x, rec.z - self.z) <= 16.0) {
              recentEnemyNear = true;
              break;
            }
          }
        }
      }
      const targetPtPreview = pointAtLaneProgress(self.teamId, activeLane, desiredProg);
      const bush = !recentEnemyNear
        ? pickSafeBushNearLane(
            world,
            self.teamId,
            activeLane,
            targetPtPreview.x,
            targetPtPreview.z,
            suspectedBushes,
            avoidBushes,
          )
        : null;
      if (bush && hypot2(bush.cx - self.x, bush.cz - self.z) <= 18) {
        const cmds: Command[] = [];
        const dBush = hypot2(bush.cx - self.x, bush.cz - self.z);
        if (dBush > 1.8) {
          issueSafeMove(self, world, bush.cx, bush.cz, cmds, clampOpts);
        } else if (world.tick - lastPatrolFlipTick >= 140 && self.state !== 'move') {
          lastPatrolFlipTick = world.tick;
          patrolSign = -patrolSign;
          issueSafeMove(self, world, bush.cx + patrolSign * 1.1, bush.cz - patrolSign * 1.1, cmds, clampOpts);
        }
        return cmds;
      }
    }

    let destPt: TamLoPoint;
    if (!cfg.safeLongNav && selfProj.distToLane <= 10 && Math.abs(desiredProg - selfProj.progress) > 20) {
      const stepProg =
        desiredProg > selfProj.progress
          ? Math.min(desiredProg, selfProj.progress + 18)
          : Math.max(desiredProg, selfProj.progress - 18);
      destPt = pointAtLaneProgress(self.teamId, activeLane, stepProg);
    } else {
      destPt = pointAtLaneProgress(self.teamId, activeLane, desiredProg);
    }

    // 93b: Keep lane destination strictly outside any unsafe enemy tower's exit ring (and any active hold zone),
    // so farm / lane / pullback all agree on one boundary and never tug-of-war across exitRadius.
    // While holding outside, sway tangentially every ~2.5s (0 radial reversal) so bots never appear frozen/AFK.
    // 110 (hard): "already waiting outside" only holds next to the ring; a bot called from another lane walks there first.
    const waitReachM = hardBrain ? 6 : Infinity;
    const tangentWaitMove = (cx: number, cz: number): Command[] => {
      if (world.tick - lastPatrolFlipTick < 120 || self.state === 'move') return [];
      lastPatrolFlipTick = world.tick;
      patrolSign = -patrolSign;
      const dx = self.x - cx;
      const dz = self.z - cz;
      const len = hypot2(dx, dz) || 1;
      const cmds: Command[] = [];
      issueSafeMove(self, world, self.x + (-dz / len) * patrolSign * 1.8, self.z + (dx / len) * patrolSign * 1.8, cmds, clampOpts);
      return cmds;
    };
    if (activeHoldTowerZone !== null) {
      const hz = activeHoldTowerZone;
      const dDest = hypot2(destPt.x - hz.x, destPt.z - hz.z);
      if (dDest < hz.r + 0.65) {
        const dSelf = hypot2(self.x - hz.x, self.z - hz.z);
        if (dSelf >= hz.r + 0.15 && dSelf <= hz.r + 0.9 + waitReachM) {
          return tangentWaitMove(hz.x, hz.z); // already holding safely outside the tower + enemy reach zone
        }
        const safeOut = hz.r + 0.9;
        const ox = dSelf > 0.1 ? (self.x - hz.x) / dSelf : (TAM_LO_HOMES[self.teamId].x - hz.x) / (hypot2(TAM_LO_HOMES[self.teamId].x - hz.x, TAM_LO_HOMES[self.teamId].z - hz.z) || 1);
        const oz = dSelf > 0.1 ? (self.z - hz.z) / dSelf : (TAM_LO_HOMES[self.teamId].z - hz.z) / (hypot2(TAM_LO_HOMES[self.teamId].x - hz.x, TAM_LO_HOMES[self.teamId].z - hz.z) || 1);
        destPt = nearestTamLoWalkablePoint(hz.x + ox * safeOut, hz.z + oz * safeOut, TAM_LO_BODY_RADIUS);
      }
    }
    for (let i = 0; i < world.structures.length; i += 1) {
      const ts = world.structures[i]!;
      if (ts.teamId === self.teamId || !isStructureActive(ts) || ts.structureKind !== 'tower') continue;
      if (isEnemyTowerSafeToEnter(world, ts, self.teamId) || isTowerRetargetGrace(world, self, ts)) continue;
      const minR = towerExitRadius(ts) + 0.7;
      // 100: any spot outside the danger ring is fine to wait on (farming brings us there); only a bot that just left the
      // ring under fire goes all the way out to the exit ring.
      const waitR = exitingTowers.has(ts.id) ? towerExitRadius(ts) + 0.1 : towerDangerRadius(ts) + 0.3;
      const dDest = hypot2(destPt.x - ts.x, destPt.z - ts.z);
      if (dDest < minR) {
        const dSelf = hypot2(self.x - ts.x, self.z - ts.z);
        if (dSelf >= waitR && dSelf <= minR + waitReachM) {
          return tangentWaitMove(ts.x, ts.z); // stay put just outside exitRadius until minions hold the tower
        }
        const ox = dSelf > 0.1 ? (self.x - ts.x) / dSelf : (TAM_LO_HOMES[self.teamId].x - ts.x) / (hypot2(TAM_LO_HOMES[self.teamId].x - ts.x, TAM_LO_HOMES[self.teamId].z - ts.z) || 1);
        const oz = dSelf > 0.1 ? (self.z - ts.z) / dSelf : (TAM_LO_HOMES[self.teamId].z - ts.z) / (hypot2(TAM_LO_HOMES[self.teamId].x - ts.x, TAM_LO_HOMES[self.teamId].z - ts.z) || 1);
        destPt = nearestTamLoWalkablePoint(ts.x + ox * (minR + 0.3), ts.z + oz * (minR + 0.3), TAM_LO_BODY_RADIUS);
      } else {
        // 93b: Already standing just outside exitRadius (16.3..21m) waiting for minions -> don't step 1.5m inward to 18m.
        const dSelf = hypot2(self.x - ts.x, self.z - ts.z);
        if (dSelf > dDest && dSelf <= towerExitRadius(ts) + 4.8 && dDest >= towerExitRadius(ts) && dSelf - dDest <= 3.0) {
          return tangentWaitMove(ts.x, ts.z);
        }
      }
    }

    const cmds: Command[] = [];
    const distToDest = hypot2(destPt.x - self.x, destPt.z - self.z);
    if (distToDest > 2.2) {
      issueSafeMove(self, world, destPt.x, destPt.z, cmds, clampOpts);
      maybeAddKinhCong(self, world, cmds, false, distToDest);
    } else if (!skipIdlePatrolNearHeldTower && activeHoldTowerZone === null && world.tick - lastPatrolFlipTick >= 120 && self.state !== 'move') {
      lastPatrolFlipTick = world.tick;
      patrolSign = -patrolSign;
      const latPt = pointAtLaneProgress(self.teamId, activeLane, Math.max(4, desiredProg - 1.5));
      const perpX = activeLane === 'top' ? 1 : activeLane === 'bot' ? 0 : Math.SQRT1_2;
      const perpZ = activeLane === 'top' ? 0 : activeLane === 'bot' ? 1 : -Math.SQRT1_2;
      issueSafeMove(
        self,
        world,
        latPt.x + perpX * patrolSign * 1.8,
        latPt.z + perpZ * patrolSign * 1.8,
        cmds,
        clampOpts,
        true,
        { bypassHopDeadband: true },
      );
    } else if (
      self.state !== 'move' &&
      world.tick - lastSepMoveTick >= 16 &&
      computeAllySeparation(self, world.fighters, sepScratch, TLC_ALLY_SEPARATION_RADIUS) > 0.1
    ) {
      lastSepMoveTick = world.tick;
      issueSafeMove(self, world, self.x + sepScratch.x, self.z + sepScratch.z, cmds, clampOpts, false);
    }
    return cmds;
  };

  // -------------------------------------------------------------------------------------------------------------------
  // 18b Hard/SuperHard unified combat + tower + spacing engine
  // -------------------------------------------------------------------------------------------------------------------

  const recordHeading = (self: FighterState, tx: number, tz: number): void => {
    const dx = tx - self.x;
    const dz = tz - self.z;
    const len = hypot2(dx, dz);
    if (len > 0.25) {
      lastMoveDirX = dx / len;
      lastMoveDirZ = dz / len;
    }
  };

  const enemyClosingSpeedVsSelf = (self: FighterState, opp: FighterState): number => {
    const vel = hardEnemyVel.get(opp.id);
    if (!vel) return 0;
    const dx = self.x - opp.x;
    const dz = self.z - opp.z;
    const d = hypot2(dx, dz);
    if (d < 0.05) return 0;
    return (vel.vx * dx + vel.vz * dz) / d;
  };

  const enemyMaxThreatRadius = (world: World, opp: FighterState): number => {
    const def = getCharacter(opp.characterId, world.config.balance, world.config.mode);
    let maxR = def.attackRange ?? 2.2;
    for (const sid of def.skills) {
      if (sid === null) continue;
      const sk = getSkillFor(opp, sid);
      if (!sk || NON_DAMAGE_SKILLS.has(sid)) continue;
      const r = effectiveRange(opp, sk, world.config.balance, world.config.mode);
      if (r > maxR) maxR = r;
    }
    return maxR;
  };

  const pickSmoothKiteDest = (
    world: World,
    self: FighterState,
    opp: { x: number; z: number },
    desiredDist: number,
    opts: TamLoClampOpts,
    laneHint: TamLoLaneId,
  ): { x: number; z: number } => {
    const d = hypot2(self.x - opp.x, self.z - opp.z);
    const anchor = findNearestOwnSafeAnchor(world, self, laneHint);
    const toHomeX = anchor.x - self.x;
    const toHomeZ = anchor.z - self.z;
    const toHomeLen = hypot2(toHomeX, toHomeZ) || 1;
    const hx = toHomeX / toHomeLen;
    const hz = toHomeZ / toHomeLen;

    const ux = d > 0.05 ? (self.x - opp.x) / d : hx;
    const uz = d > 0.05 ? (self.z - opp.z) / d : hz;
    const rawPx = d < desiredDist * 0.95 ? ux * 0.92 + hx * 0.08 : ux * 0.78 + hx * 0.22;
    const rawPz = d < desiredDist * 0.95 ? uz * 0.92 + hz * 0.08 : uz * 0.78 + hz * 0.22;
    const pLen = hypot2(rawPx, rawPz) || 1;
    const px = rawPx / pLen;
    const pz = rawPz / pLen;

    const stepLen = Math.max(3.6, Math.min(6.2, desiredDist - d + 3.4));
    const offsets = [0, 0.42 * orbitSign, -0.42 * orbitSign, 0.85 * orbitSign, -0.85 * orbitSign, 1.28 * orbitSign, -1.28 * orbitSign];
    const avoidCircles = opts.forbidAllBushes || opts.avoidSuspectedBushes ? collectAvoidCircles(world, self.teamId, opts) : null;
    let best: { x: number; z: number } | null = null;
    let bestScore = -Infinity;
    let bestSignUsed: number = 0;

    for (const ang of offsets) {
      const cosA = Math.cos(ang);
      const sinA = Math.sin(ang);
      const rx = px * cosA - pz * sinA;
      const rz = px * sinA + pz * cosA;
      const cand = clampSafeTamLoPoint(self.x + rx * stepLen, self.z + rz * stepLen, world, self.teamId, opts);
      const moveLen = hypot2(cand.x - self.x, cand.z - self.z);
      if (moveLen < 1.0 || !isTamLoBodyClearAt(cand.x, cand.z)) continue;
      if (avoidCircles !== null && !isSegmentClear(self.x, self.z, cand.x, cand.z, avoidCircles)) continue;
      const mx = (cand.x - self.x) / moveLen;
      const mz = (cand.z - self.z) / moveLen;
      const awayDot = mx * ux + mz * uz;
      if (awayDot < -0.15) continue;
      const homeDot = mx * hx + mz * hz;
      const inertiaDot =
        lastMoveDirX !== 0 || lastMoveDirZ !== 0 ? mx * lastMoveDirX + mz * lastMoveDirZ : awayDot;
      const segClear = isTamLoNavSegmentClear(self.x, self.z, cand.x, cand.z);
      const newOppDist = hypot2(cand.x - opp.x, cand.z - opp.z);
      const score =
        awayDot * 3.0 +
        homeDot * 1.1 +
        inertiaDot * 1.8 -
        (inertiaDot < -0.35 ? 2.5 : 0) -
        (segClear ? 0 : 4.0) +
        (newOppDist > d ? 0.8 : -0.5) -
        // 20b: do not kite into the map border / corner (outside the own base)
        (tamLoBorderDistance(cand.x, cand.z) < TAM_LO_ESCAPE_BORDER_MARGIN &&
        hypot2(cand.x - TAM_LO_HOMES[self.teamId].x, cand.z - TAM_LO_HOMES[self.teamId].z) > TAM_LO_ESCAPE_BORDER_EXEMPT_BASE_RADIUS
          ? 3.0
          : 0);
      if (score > bestScore) {
        bestScore = score;
        best = cand;
        bestSignUsed = ang;
      }
    }

    if (bestSignUsed !== 0 && Math.sign(bestSignUsed) !== orbitSign) {
      orbitSign = bestSignUsed > 0 ? 1 : -1;
    }
    if (!best) {
      best = steerTamLoDestination(self, anchor.x, anchor.z, world, opts);
    }
    recordHeading(self, best.x, best.z);
    return best;
  };

  /**
   * A chaser that just left vision: an enemy hero last seen <= `maxAgeTicks` ago within `radius` whose last known
   * velocity was closing on us. (A recall would only be interrupted when it walks back into view.)
   */
  const rememberedEnemyNear = (world: World, self: FighterState, radius: number, maxAgeTicks: number): boolean => {
    for (const rec of lastSeenEnemies.values()) {
      const age = world.tick - rec.tick;
      if (age <= 0 || age > maxAgeTicks) continue;
      const dx = self.x - rec.x;
      const dz = self.z - rec.z;
      const d = hypot2(dx, dz);
      if (d > radius || d < 0.05) continue;
      if ((rec.vx * dx + rec.vz * dz) / d > 0.01) return true;
    }
    return false;
  };

  /** 20b: the chasers an escape is judged against: visible enemies within 16 m plus the given threat point. */
  const collectEscapeChasers = (
    self: FighterState,
    nearestEnemy: { readonly x: number; readonly z: number } | null,
  ): TamLoPoint[] => {
    const out: TamLoPoint[] = [];
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      if (!isFighterActive(e) || hypot2(e.x - self.x, e.z - self.z) > 16.0) continue;
      out.push({ x: e.x, z: e.z });
    }
    if (nearestEnemy !== null && !out.some((p) => hypot2(p.x - nearestEnemy.x, p.z - nearestEnemy.z) < 0.5)) {
      out.push({ x: nearestEnemy.x, z: nearestEnemy.z });
    }
    return out;
  };

  /** 20b: a point `maxLen` m along the sim's nav route from `self` to `(tx, tz)` (the route's end if shorter). */
  const pointAlongNavRoute = (
    world: Pick<World, 'structures'>,
    self: FighterState,
    tx: number,
    tz: number,
    maxLen: number,
  ): TamLoPoint | null => {
    const pts = tamLoNavPolyline(self.x, self.z, tx, tz, world.structures);
    // waypoint ping-pong (a gap the body cannot pass): no usable route
    for (let i = 2; i < pts.length; i += 1) {
      for (let j = 0; j < i - 1; j += 1) {
        if (hypot2(pts[i]!.x - pts[j]!.x, pts[i]!.z - pts[j]!.z) < 0.1) return null;
      }
    }
    let ax = self.x;
    let az = self.z;
    let acc = 0;
    for (let i = 0; i < pts.length; i += 1) {
      const b = pts[i]!;
      const seg = hypot2(b.x - ax, b.z - az);
      if (acc + seg >= maxLen && seg > 1e-6) {
        const t = (maxLen - acc) / seg;
        return { x: ax + (b.x - ax) * t, z: az + (b.z - az) * t };
      }
      acc += seg;
      ax = b.x;
      az = b.z;
    }
    return pts.length > 0 ? pts[pts.length - 1]! : { x: tx, z: tz };
  };

  /**
   * SỐNG CÒN goal (hard). Candidates lie on a nav route toward safety: 18 m home-ward along a nearby own lane (past
   * the own towers), a healthy ally standing behind us, the nearest own tower anchor, the fountain. Each one is
   * checked for (1) first leg >= 100 deg away from the chaser, (2) >= 6 m from the map border unless inside the own
   * base, (3) not a dead-end pocket (`evaluateTamLoEscapePoint`). If the way home runs at the chaser, side steps of
   * 10-15 m that pass the same checks are used; the angle rule is relaxed only when no candidate passes it.
   * The goal is committed: re-planned on arrival, a fresh hit from another side, the chaser cutting in front of it,
   * or every ~2 real seconds.
   */
  const pickHardRetreatDestination = (
    world: World,
    self: FighterState,
    activeLane: TamLoLaneId,
    opts: TamLoClampOpts,
    nearestEnemy: FighterState | { readonly x: number; readonly z: number } | null,
  ): { x: number; z: number } => {
    void opts;
    const now = world.tick;
    const enemyD = nearestEnemy ? hypot2(nearestEnemy.x - self.x, nearestEnemy.z - self.z) : Infinity;
    const ax = nearestEnemy ? (self.x - nearestEnemy.x) / (enemyD || 1) : 0;
    const az = nearestEnemy ? (self.z - nearestEnemy.z) / (enemyD || 1) : 0;
    if (
      surviveGoal !== null &&
      now - surviveGoalTick < 2 * TAM_LO_TICKS_PER_REAL_SEC &&
      hypot2(surviveGoal.x - self.x, surviveGoal.z - self.z) > 3.0
    ) {
      let validCached = true;
      const gdx = surviveGoal.x - self.x;
      const gdz = surviveGoal.z - self.z;
      const gl = hypot2(gdx, gdz) || 1;
      if (nearestEnemy !== null && now - latestIncomingHitTick <= 2) {
        if ((gdx / gl) * ax + (gdz / gl) * az < 0.15) validCached = false;
      }
      // 20b: the chaser cut in front of the committed goal (we would run at it): re-plan, at most every 12 ticks
      if (validCached && nearestEnemy !== null && enemyD <= 10.0 && now - lastGoalReviewTick >= 12) {
        lastGoalReviewTick = now;
        if (-((gdx / gl) * ax + (gdz / gl) * az) > 0.5) validCached = false;
      }
      if (validCached) return surviveGoal;
    }
    const fnt = TAM_LO_FOUNTAINS[self.teamId];
    const ownHome = TAM_LO_HOMES[self.teamId];
    const chasers = collectEscapeChasers(self, nearestEnemy);
    const chaserClose = nearestEnemy !== null && enemyD <= 15.0;
    const evalOpts: TamLoEscapeEvalOptions = { borderExempt: ownHome, cacheTick: now };
    const evalHomeOpts: TamLoEscapeEvalOptions = { borderMargin: 0, cacheTick: now };

    interface RetreatCand {
      readonly x: number;
      readonly z: number;
      readonly score: number;
      readonly awayOk: boolean;
      readonly escapeOk: boolean;
      readonly cleanRoute: boolean;
      readonly borderOk: boolean;
      readonly reachable: boolean;
    }
    const cands: RetreatCand[] = [];
    // The walk to a candidate follows the sim's own nav route: its first leg must point >= 100 deg away from the
    // chaser, the route must really get there, and (69) avoid U-shaped pocket detours that hook in and loop back out.
    const routeCheck = (
      tx: number,
      tz: number,
    ): { readonly awayOk: boolean; readonly reachable: boolean; readonly detourPenalty: number; readonly cleanRoute: boolean } => {
      const pts = tamLoNavPolyline(self.x, self.z, tx, tz, world.structures);
      let reachable = pts.length > 0 || hypot2(tx - self.x, tz - self.z) < 0.5;
      for (let i = 2; i < pts.length && reachable; i += 1) {
        for (let j = 0; j < i - 1; j += 1) {
          if (hypot2(pts[i]!.x - pts[j]!.x, pts[i]!.z - pts[j]!.z) < 0.1) {
            reachable = false;
            break;
          }
        }
      }
      if (reachable && pts.length > 0 && pts.length < 14) {
        const last = pts[pts.length - 1]!;
        const snapped = nearestTamLoWalkablePoint(tx, tz, TAM_LO_BODY_RADIUS);
        if (hypot2(last.x - snapped.x, last.z - snapped.z) > 1.5) reachable = false;
      }
      const straightDist = hypot2(tx - self.x, tz - self.z);
      let routeLen = 0;
      let hasUTurn = false;
      let prevX = self.x;
      let prevZ = self.z;
      let prevUx = 0;
      let prevUz = 0;
      let hasPrevDir = false;
      for (let i = 0; i < pts.length; i += 1) {
        const pt = pts[i]!;
        const sx = pt.x - prevX;
        const sz = pt.z - prevZ;
        const segLen = hypot2(sx, sz);
        routeLen += segLen;
        if (segLen > 0.75) {
          const ux = sx / segLen;
          const uz = sz / segLen;
          if (hasPrevDir && ux * prevUx + uz * prevUz < -0.35) {
            hasUTurn = true;
          }
          prevUx = ux;
          prevUz = uz;
          hasPrevDir = true;
        }
        prevX = pt.x;
        prevZ = pt.z;
      }
      const detourRatio = straightDist > 2.0 ? routeLen / straightDist : 1.0;
      const isUPocket = hasUTurn || detourRatio > 2.0;
      const detourPenalty = isUPocket ? 40 : 0;
      const cleanRoute = reachable && !isUPocket;
      if (!chaserClose) return { awayOk: true, reachable, detourPenalty, cleanRoute };
      let dx = (pts[0]?.x ?? tx) - self.x;
      let dz = (pts[0]?.z ?? tz) - self.z;
      if (hypot2(dx, dz) < 0.5) {
        dx = tx - self.x;
        dz = tz - self.z;
      }
      const l = hypot2(dx, dz);
      if (l < 0.5) return { awayOk: true, reachable, detourPenalty, cleanRoute };
      return { awayOk: (dx / l) * -ax + (dz / l) * -az <= ESCAPE_AWAY_COS, reachable, detourPenalty, cleanRoute };
    };
    // The outer lanes run ~6 m from the outer forest ring: a home-route point is nudged (<= 5 m) off the border
    // band; if it cannot be, the border is the way home and the point stays allowed.
    const pushOffBorder = (px: number, pz: number): TamLoPoint => {
      if (tamLoBorderDistance(px, pz) >= TAM_LO_ESCAPE_BORDER_MARGIN) return { x: px, z: pz };
      for (let r = 1; r <= 5; r += 1) {
        for (let k = 0; k < 16; k += 1) {
          const ang = (k / 16) * Math.PI * 2;
          const qx = px + Math.cos(ang) * r;
          const qz = pz + Math.sin(ang) * r;
          if (tamLoBorderDistance(qx, qz) >= TAM_LO_ESCAPE_BORDER_MARGIN && isTamLoBodyClearAt(qx, qz)) {
            return { x: qx, z: qz };
          }
        }
      }
      return { x: px, z: pz };
    };
    const addCand = (rawX: number, rawZ: number, score: number, onHomeRoute = true): void => {
      const p = onHomeRoute ? pushOffBorder(rawX, rawZ) : { x: rawX, z: rawZ };
      const x = p.x;
      const z = p.z;
      const nearFountain = hypot2(x - fnt.x, z - fnt.z) <= TAM_LO_FOUNTAIN_RADIUS + 4.0;
      const esc = evaluateTamLoEscapePoint(x, z, self.x, self.z, chasers, onHomeRoute ? evalHomeOpts : evalOpts);
      const route = routeCheck(x, z);
      cands.push({
        x,
        z,
        score: (route.reachable ? score : score + 200) + route.detourPenalty,
        awayOk: route.awayOk && route.reachable,
        escapeOk: route.reachable && (esc.ok || (nearFountain && esc.reason !== 'blocked')),
        cleanRoute: route.cleanRoute,
        borderOk: esc.reason !== 'border',
        reachable: route.reachable,
      });
    };

    // 60: Near the two 90-degree minion corners (top-left / bot-right), prefer direct A* routes to tower/fountain
    // and maximizing distance from the chaser rather than tracing right-angle minion waypoints.
    const nearCornerForRetreat =
      hypot2(self.x + 68, self.z - 68) <= 36 || hypot2(self.x - 68, self.z + 68) <= 36;
    const chaserGapBonus = (px: number, pz: number): number => {
      if (!nearCornerForRetreat || nearestEnemy === null) return 0;
      const gain = hypot2(px - nearestEnemy.x, pz - nearestEnemy.z) - enemyD;
      return Math.max(-10, Math.min(18, gain)) * 0.45;
    };
    for (const lane of ['top', 'mid', 'bot'] as const) {
      const proj = projectOntoTeamLane(self.x, self.z, self.teamId, lane);
      if (proj.distToLane > 14 || proj.progress <= 14) continue;
      const cand = pointAtLaneProgress(self.teamId, lane, proj.progress - 18);
      const cornerPenalty = nearCornerForRetreat && lane !== 'mid' ? 28 : 0;
      addCand(
        cand.x,
        cand.z,
        cornerPenalty + tamLoRouteTowerExposure(world, self.teamId, self.x, self.z, [cand]) * 10 + proj.distToLane - chaserGapBonus(cand.x, cand.z),
      );
    }
    const fntStep = pointAlongNavRoute(world, self, fnt.x, fnt.z, 18);
    if (fntStep !== null) {
      addCand(
        fntStep.x,
        fntStep.z,
        (nearCornerForRetreat ? 4 : 20) + tamLoRouteTowerExposure(world, self.teamId, self.x, self.z, [fntStep]) * 10 - chaserGapBonus(fntStep.x, fntStep.z),
      );
    }
    const anchor = findNearestOwnSafeAnchor(world, self, activeLane);
    const anchorStep = pointAlongNavRoute(world, self, anchor.x, anchor.z, 18);
    if (anchorStep !== null) {
      addCand(
        anchorStep.x,
        anchorStep.z,
        (nearCornerForRetreat ? 2 : 22) + tamLoRouteTowerExposure(world, self.teamId, self.x, self.z, [anchorStep]) * 10 - chaserGapBonus(anchorStep.x, anchorStep.z),
      );
    }
    if (nearCornerForRetreat && nearestEnemy !== null) {
      const hx = ownHome.x - self.x;
      const hz = ownHome.z - self.z;
      const hl = hypot2(hx, hz) || 1;
      const bx = ax * 0.72 + (hx / hl) * 0.28;
      const bz = az * 0.72 + (hz / hl) * 0.28;
      const bl = hypot2(bx, bz) || 1;
      for (const dist of [16, 12]) {
        const rawX = self.x + (bx / bl) * dist;
        const rawZ = self.z + (bz / bl) * dist;
        const p = nearestTamLoWalkablePoint(rawX, rawZ, TAM_LO_BODY_RADIUS);
        if (hypot2(p.x - rawX, p.z - rawZ) <= 3.0 && hypot2(p.x - self.x, p.z - self.z) >= 6.0) {
          addCand(
            p.x,
            p.z,
            5 + tamLoRouteTowerExposure(world, self.teamId, self.x, self.z, [p]) * 10 - chaserGapBonus(p.x, p.z),
            false,
          );
        }
      }
    }

    if (nearestEnemy !== null) {
      // A healthy ally standing behind us (away from the chaser) beats the lane point.
      const homeDist = hypot2(fnt.x - self.x, fnt.z - self.z);
      for (let i = 0; i < world.fighters.length; i += 1) {
        const ally = world.fighters[i]!;
        if (ally.id === self.id || ally.teamId !== self.teamId || !isFighterActive(ally)) continue;
        if (ally.hp / Math.max(1, ally.maxHp) < 0.45) continue;
        const dAlly = hypot2(ally.x - self.x, ally.z - self.z);
        if (dAlly < 2.5 || dAlly > Math.min(20.0, homeDist)) continue;
        const dotAway = ((ally.x - self.x) / dAlly) * ax + ((ally.z - self.z) / dAlly) * az;
        if (dotAway < 0.35) continue;
        const allyEnemyD = hypot2(ally.x - nearestEnemy.x, ally.z - nearestEnemy.z);
        if (allyEnemyD <= enemyD + 1.0) continue;
        addCand(ally.x, ally.z, -10 - (dotAway * 2.0 - dAlly * 0.05));
      }
    }

    let chosen: RetreatCand | null = null;
    const pickBest = (pred: (c: RetreatCand) => boolean): RetreatCand | null => {
      let best: RetreatCand | null = null;
      for (let i = 0; i < cands.length; i += 1) {
        const c = cands[i]!;
        if (pred(c) && (best === null || c.score < best.score)) best = c;
      }
      return best;
    };
    chosen = pickBest((c) => c.awayOk && c.escapeOk && c.cleanRoute) ?? pickBest((c) => c.awayOk && c.escapeOk);
    if (chosen === null && chaserClose) {
      // The way home runs at the chaser: step aside (>= 100 deg off the chaser) onto open ground with a way on.
      const hx = ownHome.x - self.x;
      const hz = ownHome.z - self.z;
      const hl = hypot2(hx, hz) || 1;
      const homeBase = cands.length;
      for (let k = 0; k < 16; k += 1) {
        const ang = (k / 16) * Math.PI * 2;
        const dx = Math.cos(ang);
        const dz = Math.sin(ang);
        if (dx * -ax + dz * -az > ESCAPE_AWAY_COS) continue;
        for (const dist of [10, 15]) {
          const rawX = self.x + dx * dist;
          const rawZ = self.z + dz * dist;
          const p = nearestTamLoWalkablePoint(rawX, rawZ, TAM_LO_BODY_RADIUS);
          if (hypot2(p.x - rawX, p.z - rawZ) > 3.0) continue;
          const pl = hypot2(p.x - self.x, p.z - self.z) || 1;
          const homeDot = ((p.x - self.x) / pl) * (hx / hl) + ((p.z - self.z) / pl) * (hz / hl);
          const chaserGap = Math.min(25, hypot2(p.x - nearestEnemy!.x, p.z - nearestEnemy!.z));
          addCand(
            p.x,
            p.z,
            40 - homeDot * 6 - chaserGap * 0.4 + tamLoRouteTowerExposure(world, self.teamId, self.x, self.z, [p]) * 10,
            false,
          );
        }
      }
      chosen = pickBest((c) => c.awayOk && c.escapeOk && c.cleanRoute) ?? pickBest((c) => c.awayOk && c.escapeOk);
      if (chosen === null) {
        // only routes running near the chaser are left: take the open, non-pocket one among the home-ward routes
        chosen = pickBest((c) => c.escapeOk && c.cleanRoute && cands.indexOf(c) < homeBase) ?? pickBest((c) => c.escapeOk && cands.indexOf(c) < homeBase);
      }
    }
    if (chosen === null) chosen = pickBest((c) => c.escapeOk);
    if (chosen === null) chosen = pickBest((c) => c.awayOk && c.borderOk);
    if (chosen === null) chosen = pickBest((c) => c.reachable && c.borderOk);
    if (chosen === null) chosen = pickBest(() => true);
    const chosenDest = chosen !== null ? { x: chosen.x, z: chosen.z } : { x: fnt.x, z: fnt.z };
    surviveGoal = chosenDest;
    surviveGoalTick = now;
    return chosenDest;
  };

  /** Inside the enemy base (wider while a base exit is committed, so the exit never flickers at the edge). */
  const isSelfInEnemyBase = (self: FighterState): boolean =>
    distToEnemyHome(self.x, self.z, self.teamId) <= (baseExit !== null ? TAM_LO_ENEMY_BASE_LEAVE_RADIUS : TAM_LO_ENEMY_BASE_RADIUS);

  /**
   * The committed way out of the enemy base: planned once over the three lane exits (least tower exposure, then
   * shortest), then followed waypoint by waypoint until the bot is out of the base. Never re-planned while it is
   * being followed, so the bot cannot alternate between two exits.
   */
  const followBaseExit = (world: World, self: FighterState): { x: number; z: number; exposed: boolean } => {
    const now = world.tick;
    if (baseExit === null || now - baseExit.lastUsedTick > TAM_LO_TICKS_PER_REAL_SEC) {
      const route = pickTamLoBaseExitRoute(planTamLoBaseExitRoutes(world, self.teamId, self.x, self.z));
      baseExit = { route, idx: 0, lastUsedTick: now };
    }
    baseExit.lastUsedTick = now;
    const pts = baseExit.route.points;
    // advance past reached waypoints (also skip ahead when a later one is already close)
    for (let j = pts.length - 1; j > baseExit.idx; j -= 1) {
      if (hypot2(pts[j]!.x - self.x, pts[j]!.z - self.z) < 3.0) {
        baseExit.idx = Math.min(pts.length - 1, j + 1);
        break;
      }
    }
    while (baseExit.idx < pts.length - 1 && hypot2(pts[baseExit.idx]!.x - self.x, pts[baseExit.idx]!.z - self.z) < 3.0) {
      baseExit.idx += 1;
    }
    const p = pts[baseExit.idx]!;
    return { x: p.x, z: p.z, exposed: baseExit.route.exposure > 0.5 };
  };

  /** Walks the committed base exit: a plain move along the sim's own nav waypoints (the route was chosen safe). */
  const issueBaseExitMove = (world: World, self: FighterState, cmds: Command[]): void => {
    const dest = followBaseExit(world, self);
    cachedDest = { x: dest.x, z: dest.z };
    cachedTargetId = null;
    recordHeading(self, dest.x, dest.z);
    const needNewMove =
      self.state !== 'move' ||
      self.moveTarget === null ||
      hypot2(self.moveTarget.x - dest.x, self.moveTarget.z - dest.z) > 0.5 ||
      world.tick - lastMoveIssuedTick >= 12;
    if (needNewMove && hypot2(dest.x - self.x, dest.z - self.z) > 0.4) {
      lastMoveIssuedTick = world.tick;
      cmds.push({ actor: self.id, type: 'move', x: dest.x, z: dest.z });
    }
  };

  /**
   * One combined way out of every enemy tower ring the bot stands in (outside the enemy base): the nearest
   * reachable point that clears all of those rings at once, biased toward home, held until reached. Replaces the
   * old per-tower pull-back points that alternated between two towers.
   */
  /** The combined tower escape stays in force until its goal is reached (no flip at a ring's edge). */
  const isTowerEscapeActive = (world: World, self: FighterState): boolean => {
    if (towerEscapeGoal === null) return false;
    if (world.tick - towerEscapeGoal.tick >= 3 * TAM_LO_TICKS_PER_REAL_SEC || hypot2(towerEscapeGoal.x - self.x, towerEscapeGoal.z - self.z) <= 1.0) {
      towerEscapeGoal = null;
      return false;
    }
    return true;
  };

  const towerEscapeDest = (world: World, self: FighterState, exitTowerIds: ReadonlySet<number>): { x: number; z: number } => {
    const now = world.tick;
    const rings: StructureState[] = [];
    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (s.teamId === self.teamId || !isStructureActive(s) || s.structureKind !== 'tower') continue;
      if (isEnemyTowerSafeToEnter(world, s, self.teamId)) continue;
      if (siegeStructId === s.id && s.targetId !== self.id) continue; // 22b
      rings.push(s);
    }
    const penetration = (x: number, z: number): number => {
      let pen = 0;
      for (let i = 0; i < rings.length; i += 1) {
        const s = rings[i]!;
        let r = exitTowerIds.has(s.id) ? towerExitRadius(s) : towerDangerRadius(s);
        if (activeHoldTowerZone !== null && activeHoldTowerZone.towerId === s.id) {
          r = Math.max(r, activeHoldTowerZone.r);
        }
        pen += Math.max(0, r - hypot2(x - s.x, z - s.z));
      }
      return pen;
    };
    if (
      towerEscapeGoal !== null &&
      now - towerEscapeGoal.tick < 3 * TAM_LO_TICKS_PER_REAL_SEC &&
      hypot2(towerEscapeGoal.x - self.x, towerEscapeGoal.z - self.z) > 1.0 &&
      penetration(towerEscapeGoal.x, towerEscapeGoal.z) <= 0.05
    ) {
      return towerEscapeGoal;
    }
    const home = pickHardRetreatDestination(world, self, 'mid', {}, null);
    const hd = hypot2(home.x - self.x, home.z - self.z) || 1;
    const hx = (home.x - self.x) / hd;
    const hz = (home.z - self.z) / hd;
    let best: { x: number; z: number } | null = null;
    let bestCost = Infinity;
    for (let k = 0; k < 24; k += 1) {
      const ang = (k / 24) * Math.PI * 2;
      const dx = Math.cos(ang);
      const dz = Math.sin(ang);
      for (let rad = 2; rad <= 21; rad += 1.5) {
        const px = self.x + dx * rad;
        const pz = self.z + dz * rad;
        if (!isTamLoBodyClearAt(px, pz, TAM_LO_BODY_RADIUS) || !isTamLoNavSegmentClear(self.x, self.z, px, pz)) break;
        const pen = penetration(px, pz);
        if (pen > 0.05 && rad < 21) continue;
        let crossNew = 0;
        for (let i = 0; i < rings.length; i += 1) {
          const s = rings[i]!;
          if (hypot2(self.x - s.x, self.z - s.z) <= towerDangerRadius(s)) continue;
          crossNew += segmentLenInsideCircle(self.x, self.z, px, pz, s.x, s.z, towerDangerRadius(s));
        }
        const cost = pen * 10 + crossNew * 10 + rad * 0.25 - (dx * hx + dz * hz) * 3.0;
        if (cost < bestCost) {
          bestCost = cost;
          best = { x: px, z: pz };
        }
        break; // the nearest clearing radius per direction
      }
    }
    const goal = best ?? home;
    towerEscapeGoal = { x: goal.x, z: goal.z, tick: now };
    return towerEscapeGoal;
  };

  const pickHardKepMoveDest = (
    world: World,
    self: FighterState,
    target: FighterState,
    opts: TamLoClampOpts,
    activeLane: TamLoLaneId,
  ): { x: number; z: number } => {
    if (hardRegime !== 'engage') {
      return findNearestOwnSafeAnchor(world, self, activeLane);
    }
    const d = hypot2(target.x - self.x, target.z - self.z);
    const selfRange = effectiveRange(self, getSkillFor(self, NORMAL_SKILL.id) ?? NORMAL_SKILL, world.config.balance, world.config.mode);
    const targetRange = getCharacter(target.characterId, world.config.balance, world.config.mode).attackRange ?? 2.2;
    const isSpearKite =
      self.characterId === 'thietThuong' &&
      targetRange <= 2.5 &&
      ((self.cooldowns.phongLoi ?? 0) <= 20 || self.kepBank !== null);

    if (selfRange >= 5.0 || isSpearKite) {
      const idealFloor = selfRange >= 5.0 ? selfRange * 0.88 : 3.05;
      const desired = selfRange >= 5.0 ? selfRange * 0.94 : 3.35;
      if (d < idealFloor) {
        return pickSmoothKiteDest(world, self, target, desired, opts, activeLane);
      }
      const rx = d > 0.2 ? (self.x - target.x) / d : 1;
      const rz = d > 0.2 ? (self.z - target.z) / d : 0;
      const tx = -rz * orbitSign;
      const tz = rx * orbitSign;
      const maxKepDist = selfRange >= 5.0 ? selfRange * 0.95 : d + 0.3;
      const rawStepX = self.x + (tx * 0.65 + rx * 0.76) * 0.95;
      const rawStepZ = self.z + (tz * 0.65 + rz * 0.76) * 0.95;
      const rawStepDist = hypot2(rawStepX - target.x, rawStepZ - target.z);
      const clampedX =
        rawStepDist > maxKepDist
          ? target.x + ((rawStepX - target.x) / rawStepDist) * maxKepDist
          : rawStepX;
      const clampedZ =
        rawStepDist > maxKepDist
          ? target.z + ((rawStepZ - target.z) / rawStepDist) * maxKepDist
          : rawStepZ;
      const cand = clampSafeTamLoPoint(clampedX, clampedZ, world, self.teamId, opts);
      if (isTamLoNavSegmentClear(self.x, self.z, cand.x, cand.z) && hypot2(cand.x - target.x, cand.z - target.z) >= idealFloor - 0.1) {
        recordHeading(self, cand.x, cand.z);
        return cand;
      }
      orbitSign = orbitSign === 1 ? -1 : 1;
      return pickSmoothKiteDest(world, self, target, desired, opts, activeLane);
    }

    const idealR = Math.max(0.85, Math.min(selfRange * 0.72, 1.45));
    const rx = d > 0.2 ? (self.x - target.x) / d : 1;
    const rz = d > 0.2 ? (self.z - target.z) / d : 0;
    const tryOrbit = (sign: 1 | -1): { x: number; z: number } => {
      const ang = sign * 0.95;
      const cosA = Math.cos(ang);
      const sinA = Math.sin(ang);
      const ox = rx * cosA - rz * sinA;
      const oz = rx * sinA + rz * cosA;
      return clampSafeTamLoPoint(target.x + ox * idealR, target.z + oz * idealR, world, self.teamId, opts);
    };

    const primary = tryOrbit(orbitSign);
    if (hypot2(primary.x - self.x, primary.z - self.z) >= 0.35 && isTamLoNavSegmentClear(self.x, self.z, primary.x, primary.z)) {
      recordHeading(self, primary.x, primary.z);
      return primary;
    }
    const flipped: 1 | -1 = orbitSign === 1 ? -1 : 1;
    const alt = tryOrbit(flipped);
    if (hypot2(alt.x - self.x, alt.z - self.z) >= 0.35 && isTamLoNavSegmentClear(self.x, self.z, alt.x, alt.z)) {
      orbitSign = flipped;
      recordHeading(self, alt.x, alt.z);
      return alt;
    }
    recordHeading(self, primary.x, primary.z);
    return primary;
  };

  /**
   * Ranged spacing state machine (hard only). Band: shoot from [0.80R, R]; kite when the opponent is inside 0.78R
   * (or closing inside 0.85R); stop kiting only at 0.92R; approach above R - 0.2 and stop approaching at 0.9R.
   * Kiting is pointless without a speed edge once the opponent is already on top of us (< 0.45R): then we shoot.
   */
  const updateRangedSpacingMode = (world: World, self: FighterState, target: FighterState, selfRange: number): 'kite' | 'approach' | 'hold' => {
    const d = hypot2(target.x - self.x, target.z - self.z);
    const closing = enemyClosingSpeedVsSelf(self, target);
    const speedEdge =
      (self.kinhCongTicks > 0 && target.kinhCongTicks <= 0) ||
      target.cast !== null ||
      target.rootTicks > 0;
    const hopelessDist = Math.min(3.0, selfRange * 0.35);
    if (d < hopelessDist && !speedEdge) {
      combatMoveMode = 'hold';
      return combatMoveMode;
    }
    // 101: stepping back from a hero that shoots as far as we do gains nothing: two archers did it to each other and went
    // round in circles for 10s. Against ranged heroes: in reach = stand and shoot.
    if ((getCharacter(target.characterId, world.config.balance, world.config.mode).attackRange ?? 2.2) >= 5.0) {
      combatMoveMode = d > selfRange - (combatMoveMode === 'approach' ? 0.45 : 0.05) ? 'approach' : 'hold';
      return combatMoveMode;
    }
    if (combatMoveMode === 'kite') {
      if (d >= selfRange * 0.965) combatMoveMode = 'hold';
    } else if (combatMoveMode === 'approach') {
      if (d <= selfRange * 0.94) combatMoveMode = 'hold';
    } else if (d < selfRange * 0.85 || (closing > 0.015 && d < selfRange * 0.92)) {
      combatMoveMode = 'kite';
    } else if (d > selfRange - 0.12) {
      combatMoveMode = 'approach';
    }
    return combatMoveMode;
  };

  const pickHardSpacingMoveDest = (
    obs: AiObservation,
    world: World,
    self: FighterState,
    target: FighterState,
    opts: TamLoClampOpts,
    activeLane: TamLoLaneId,
  ): { x: number; z: number } | null => {
    const d = hypot2(target.x - self.x, target.z - self.z);
    const selfRange = effectiveRange(self, getSkillFor(self, NORMAL_SKILL.id) ?? NORMAL_SKILL, world.config.balance, world.config.mode);
    const targetRange = getCharacter(target.characterId, world.config.balance, world.config.mode).attackRange ?? 2.2;
    const closingSpeed = enemyClosingSpeedVsSelf(self, target);

    const smoothReturn = (rawWp: { x: number; z: number }): { x: number; z: number } | null => {
      let wp = rawWp;
      if (
        (opts.forbidAllBushes || opts.avoidSuspectedBushes) &&
        segmentTouchesForbiddenBush(self.x, self.z, wp.x, wp.z, opts.allowedBushId)
      ) {
        const nav = planTamLoSafeNavRoute(world, self.teamId, self.x, self.z, wp.x, wp.z, {
          ...opts,
          enemies: [],
          preferStealth: false,
        });
        if (nav.waypoints.length > 0) {
          wp =
            nav.waypoints.find((p) => hypot2(p.x - self.x, p.z - self.z) >= 2.0) ??
            nav.waypoints[nav.waypoints.length - 1]!;
        }
      }
      if (
        self.state === 'move' &&
        self.moveTarget !== null &&
        hypot2(self.moveTarget.x - wp.x, self.moveTarget.z - wp.z) < 0.45 &&
        hypot2(self.moveTarget.x - self.x, self.moveTarget.z - self.z) > 0.4
      ) {
        return null;
      }
      recordHeading(self, wp.x, wp.z);
      return wp;
    };

    // Dodge heavy windup skill pro-actively BEFORE getting hit
    if (target.cast !== null && !target.cast.committed && target.cast.targetId === self.id) {
      const oppSkill = getSkillFor(target, target.cast.skillId);
      if (oppSkill && isHeavyWindupSkill(oppSkill.id)) {
        const threatR = oppSkill.id === 'baoDoc' ? 2.8 : effectiveRange(target, oppSkill, world.config.balance, world.config.mode);
        if (selfRange >= 5.0 && d < threatR + 1.8) {
          combatMoveMode = 'kite';
          return smoothReturn(pickSmoothKiteDest(world, self, target, threatR + 2.5, opts, activeLane));
        }
        if (selfRange < 5.0 && oppSkill.id === 'baoDoc' && d < 2.8) {
          combatMoveMode = 'kite';
          return smoothReturn(pickSmoothKiteDest(world, self, target, 3.05, opts, activeLane));
        }
        if (selfRange < 5.0 && oppSkill.id !== 'nhatKich' && oppSkill.commitTick - target.cast.tick <= 24 && d <= threatR + 0.5) {
          const rx = d > 0.2 ? (self.x - target.x) / d : 1;
          const rz = d > 0.2 ? (self.z - target.z) / d : 0;
          const perp = clampSafeTamLoPoint(
            self.x + (-rz * orbitSign) * 1.7,
            self.z + (rx * orbitSign) * 1.7,
            world,
            self.teamId,
            opts,
          );
          if (isTamLoNavSegmentClear(self.x, self.z, perp.x, perp.z)) {
            return smoothReturn(perp);
          }
        }
      }
    }

    // 1. Ranged spacing: one hysteresis state machine (updateRangedSpacingMode) shared with the cast gates.
    if (selfRange >= 5.0) {
      const mode = updateRangedSpacingMode(world, self, target, selfRange);
      if (mode === 'kite') {
        return smoothReturn(pickSmoothKiteDest(world, self, target, selfRange * 0.965, opts, activeLane));
      }
      if (mode === 'approach') {
        if (!isTamLoNavSegmentClear(self.x, self.z, target.x, target.z)) {
          const navStep = pointAlongNavRoute(world, self, target.x, target.z, 12);
          if (navStep !== null) {
            return smoothReturn(clampSafeTamLoPoint(navStep.x, navStep.z, world, self.teamId, opts));
          }
        }
        const rx = d > 0.2 ? (self.x - target.x) / d : 0;
        const rz = d > 0.2 ? (self.z - target.z) / d : 1;
        const standR = selfRange * 0.935;
        const wp = steerTamLoDestination(self, target.x + rx * standR, target.z + rz * standR, world, opts);
        return smoothReturn(avoidNonTargetsOnApproach(world, self, target, wp, opts));
      }
      return null;
    }

    // 2. Thiet Thuong spear spacing vs short melee
    const isSpearKite =
      self.characterId === 'thietThuong' &&
      targetRange <= 2.5 &&
      ((self.cooldowns.phongLoi ?? 0) <= 20 || self.kepBank !== null);
    if (isSpearKite) {
      if (combatMoveMode === 'kite') {
        if (d >= 3.30) combatMoveMode = d > 3.85 ? 'approach' : 'hold';
      } else if (combatMoveMode === 'approach') {
        if (d <= 3.40) combatMoveMode = 'hold';
      } else {
        if (d < 2.65 || (d < 3.10 && closingSpeed > 0.015)) combatMoveMode = 'kite';
        else if (d > 3.85) combatMoveMode = 'approach';
      }

      if (combatMoveMode === 'kite') {
        return smoothReturn(pickSmoothKiteDest(world, self, target, 3.35, opts, activeLane));
      }
      if (combatMoveMode === 'approach') {
        const rx = d > 0.2 ? (self.x - target.x) / d : 0;
        const rz = d > 0.2 ? (self.z - target.z) / d : 1;
        const wp = steerTamLoDestination(self, target.x + rx * 3.30, target.z + rz * 3.30, world, opts);
        return smoothReturn(avoidNonTargetsOnApproach(world, self, target, wp, opts));
      }
      if (self.state === 'move' && self.moveTarget !== null && d < 3.55) {
        return { x: self.x, z: self.z };
      }
      return null;
    }

    // 3. Standard melee close cleanly without random pacing inside range
    const standR = Math.max(0.75, Math.min(selfRange * 0.65, 1.35));
    if (d > selfRange - 0.15) {
      combatMoveMode = 'approach';
      const rx = d > 0.2 ? (self.x - target.x) / d : 0;
      const rz = d > 0.2 ? (self.z - target.z) / d : 1;
      const wp = steerTamLoDestination(self, target.x + rx * standR, target.z + rz * standR, world, opts);
      return smoothReturn(avoidNonTargetsOnApproach(world, self, target, wp, opts));
    }
    combatMoveMode = 'hold';
    return null;
  };

  interface TowerAssessment {
    readonly diveStructId: number | null;
    readonly diveByBurst: boolean;
    readonly retargetGrace: boolean;
    readonly diveActive: boolean;
    readonly diveTargetId: number | null;
    readonly diveWaitOutside: boolean;
    readonly holdTowerZone: { readonly towerId: number; readonly x: number; readonly z: number; readonly r: number } | null;
    readonly mustEscapeTower: StructureState | null;
    readonly unsafeTargetTower: StructureState | null;
    readonly pullBackTower: StructureState | null;
    readonly exitTowerIds: Set<number>;
  }

  /** 93b: Gap-closer purpose gate (never solo-dash into a healthy >50% HP enemy standing inside an unsafe tower). */
  const isGapCloserAllowedForTarget = (world: World, self: FighterState, target: FighterState): boolean => {
    const targetEffHp = fighterRawEffHp(target);
    let insideUnsafeTower = false;
    let towerId = -1;
    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (s.teamId === self.teamId || !isStructureActive(s) || s.structureKind !== 'tower') continue;
      if (isEnemyTowerSafeToEnter(world, s, self.teamId)) continue;
      if (hypot2(target.x - s.x, target.z - s.z) <= towerDangerRadius(s)) {
        insideUnsafeTower = true;
        towerId = s.id;
        break;
      }
    }
    if (!insideUnsafeTower) return true;
    // Allowed when participating in an active group DIVE decision (and cleared to enter).
    if (
      diveActiveThisTick &&
      !diveWaitOutsideThisTick &&
      towerGroupHold !== null &&
      towerGroupHold.decision === 'dive' &&
      towerGroupHold.towerId === towerId &&
      towerGroupHold.targetId === target.id
    ) {
      return true;
    }
    // Allowed if an ally is already healthy and following/close inside 10m AND burst can finish.
    let healthyAlliesNear = 0;
    for (let i = 0; i < world.fighters.length; i += 1) {
      const a = world.fighters[i]!;
      if (a.id === self.id || a.teamId !== self.teamId || !isFighterActive(a) || a.recallTicks > 0) continue;
      if (a.hp < a.maxHp * 0.4) continue;
      if (hypot2(a.x - target.x, a.z - target.z) <= 10.5 || hypot2(a.x - self.x, a.z - self.z) <= 8.5) {
        healthyAlliesNear += 1;
      }
    }
    // Hard block: solo + target > 50% HP under an unsafe enemy tower.
    if (healthyAlliesNear === 0 && targetEffHp > target.maxHp * 0.5) return false;
    // Otherwise allow only if lethal burst finishes target now or healthy ally is following and tower dive is safe.
    const burst = estimateAvailableBurstDamageInWindow(world, self, target, 1.3);
    if (burst >= targetEffHp && self.hp > tamLoTowerDamageVsFighter(self.maxHp, self.level) * 1.15) return true;
    return healthyAlliesNear >= 1 && towerGroupHold?.decision === 'dive' && !diveWaitOutsideThisTick;
  };

  /** 93b: True when an empty tower recently held by minions is still safely tanked by healthy allied minion(s). */
  const isTowerRetargetGrace = (world: World, self: FighterState, s: StructureState): boolean =>
    s.structureKind === 'tower' &&
    recentMinionHeldTowers.has(s.id) &&
    s.targetId !== self.id &&
    !enemyHeroNearTower(world, self, s) &&
    !isTamLoTowerAboutToSwitch(world, s, self.teamId) &&
    (s.targetId === null ||
      world.minions.some((m) => m.id === s.targetId && m.teamId === self.teamId && isMinionActive(m)));

  /** 93b: True when an enemy Kiếm Khách may have F2 Thiên Kiếm Giáng ready and we are below ~1300 eff HP. */
  const isEnemyKiemF2Threat = (world: World, self: FighterState, e: FighterState): boolean => {
    if (world.config.mode !== 'tamLo' || e.characterId !== 'kiemKhach' || e.level < THIEN_KIEM_MIN_LEVEL) return false;
    if (fighterRawEffHp(self) > TAM_LO_THIEN_KIEM_AVOID_HP) return false;
    const seenAt = seenSkySwordCastTick.get(e.id);
    if (seenAt !== undefined && world.tick - seenAt < Math.round((getSkillForMode(e, 'thienKiem', undefined, undefined, 'tamLo')?.cooldown ?? 0) * 0.9)) return false;
    const d = hypot2(e.x - self.x, e.z - self.z);
    if (d > 8.5) return false;
    return (
      e.targetId === self.id ||
      e.cast?.skillId === THIEN_KIEM_SKILL.id ||
      enemyClosingSpeedVsSelf(self, e) > 0.01 ||
      d <= 6.2
    );
  };

  /** 100: tick of a deliberate quick basic-attack poke while backing off (the F1 would root us too long). */
  let quickPokeTick = -1;
  /** 100: enemy towers we were just shot by / stood under: keep to their wider exit ring for a moment. */
  let exitingTowers: ReadonlySet<number> = new Set<number>();
  const assessEnemyTowersForHard = (
    world: World,
    self: FighterState,
    candTarget: FighterState | null,
  ): TowerAssessment => {
    const now = world.tick;
    diveActiveThisTick = false;
    diveTargetIdThisTick = null;
    diveWaitOutsideThisTick = false;
    activeHoldTowerZone = null;
    // 100: healthy and not outnumbered: the ring of the tower is the limit, not the reach of the hero standing next to it.
    const fightN = countTamLoFightHeroes(world, self, self.x, self.z);
    const press = self.hp >= self.maxHp * TAM_LO_PRESS_HP && fightN.allies >= fightN.enemies;
    const reach = effectiveRange(self, getSkillFor(self, NORMAL_SKILL.id) ?? NORMAL_SKILL, world.config.balance, world.config.mode);

    const exitTowerIds = new Set<number>();
    exitingTowers = exitTowerIds;
    for (const [id, until] of avoidTowerHoldUntil) {
      if (now < until) exitTowerIds.add(id);
      else avoidTowerHoldUntil.delete(id);
    }

    // Clear stale group hold if target/tower vanished or tower became minion-safe.
    if (towerGroupHold !== null) {
      const tw = world.structures.find((st) => st.id === towerGroupHold!.towerId);
      const tgt = findFighterFast(world.fighters, towerGroupHold.targetId);
      if (
        !tw ||
        !isStructureActive(tw) ||
        isEnemyTowerSafeToEnter(world, tw, self.teamId) ||
        !tgt ||
        !isFighterActive(tgt) ||
        !isActorVisibleToTeam(world, tgt, self.teamId) ||
        hypot2(tgt.x - tw.x, tgt.z - tw.z) > effectiveStructureAttackRadius(tw) + 4.0
      ) {
        if (towerGroupHold.decision === 'dive' && tw && isStructureActive(tw) && !isEnemyTowerSafeToEnter(world, tw, self.teamId)) {
          // Dive finished (target dead / escaped): leave the tower ring immediately!
          const dSelf = hypot2(self.x - tw.x, self.z - tw.z);
          if (dSelf <= towerDangerRadius(tw) || tw.targetId === self.id) {
            avoidTowerHoldUntil.set(tw.id, Math.max(avoidTowerHoldUntil.get(tw.id) ?? -1, now + TAM_LO_TOWER_HOLD_TICKS));
            exitTowerIds.add(tw.id);
          }
        }
        towerGroupHold = null;
      }
    }

    let diveStructId: number | null = null;
    let diveByBurst = false;
    let retargetGraceFlag = false;
    let diveActive = false;
    let diveTargetId: number | null = null;
    let diveWaitOutside = false;
    let holdTowerZone: { readonly towerId: number; readonly x: number; readonly z: number; readonly r: number } | null = null;
    let mustEscapeTower: StructureState | null = null;
    let unsafeTargetTower: StructureState | null = null;
    let pullBackTower: StructureState | null = null;

    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (s.teamId === self.teamId || !isStructureActive(s) || s.attackRange <= 0) continue; // barracks never shoot
      if (s.structureKind !== 'tower') {
        const dSelf = hypot2(self.x - s.x, self.z - s.z);
        if (s.targetId === self.id || (dSelf <= towerDangerRadius(s) && !isEnemyTowerSafeToEnter(world, s, self.teamId))) {
          mustEscapeTower = s;
        }
        continue;
      }

      if (siegeStructId === s.id && s.targetId !== self.id) {
        if (isEnemyTowerSafeToEnter(world, s, self.teamId)) recentMinionHeldTowers.add(s.id);
        diveStructId = s.id;
        avoidTowerHoldUntil.delete(s.id);
        exitTowerIds.delete(s.id);
        continue;
      }

      const dSelf = hypot2(self.x - s.x, self.z - s.z);
      const dTarget = candTarget ? hypot2(candTarget.x - s.x, candTarget.z - s.z) : Infinity;
      // 100: a hero on the rim that we can hit from safe ground is a normal target
      const targetInTower = dTarget <= (press ? towerDangerRadius(s) + 0.4 - Math.max(0, reach - 0.4) : towerDangerRadius(s));
      const selfInDanger = dSelf <= towerDangerRadius(s) || s.targetId === self.id;
      const holdingThis = towerGroupHold !== null && towerGroupHold.towerId === s.id;

      if (targetInTower || selfInDanger || holdingThis) {
        if (s.targetId === self.id) shotByTowerUntil.set(s.id, now + 5 * TAM_LO_TICKS_PER_REAL_SEC);
        const shotAt = hardBrain && candTarget !== null && targetInTower && now < (shotByTowerUntil.get(s.id) ?? -1);
        const heldNow = !shotAt && isEnemyTowerSafeToEnter(world, s, self.teamId);
        const retargetGrace = !heldNow && !shotAt && isTowerRetargetGrace(world, self, s);
        if (heldNow) recentMinionHeldTowers.add(s.id);
        else if (!retargetGrace) recentMinionHeldTowers.delete(s.id);
        if (heldNow || retargetGrace) {
          diveStructId = s.id;
          if (retargetGrace) retargetGraceFlag = true;
          avoidTowerHoldUntil.delete(s.id);
          exitTowerIds.delete(s.id);
          continue;
        }

        // Resolve the target under this tower (keep latched dive target if still valid).
        const effTarget =
          holdingThis && towerGroupHold !== null
            ? findFighterFast(world.fighters, towerGroupHold.targetId) ?? candTarget
            : candTarget;

        // Solo lethal finish check (fast 1.2s/1.5s kill without group overhead).
        const soloDive =
          effTarget !== null && !holdingThis
            ? (() => {
                const selfHpFrac = self.hp / Math.max(1, self.maxHp);
                const shot = tamLoTowerDamageVsFighter(self.maxHp, self.level);
                if (selfHpFrac <= 0.5 || self.hp <= shot * 1.15) return false;
                const oppProf = getOpponentProfile(effTarget.characterId, world.config.balance === 'v2' ? 'v2' : 'v1');
                const dodgeMult = oppProf.hasDodge ? Math.max(0.6, 1 - oppProf.dodgeChance * 0.5) : 1;
                const win = selfHpFrac >= 0.7 && self.hp > shot * 2.2 ? 1.5 : 1.2;
                return Math.round(estimateAvailableBurstDamageInWindow(world, self, effTarget, win) * dodgeMult) >= fighterRawEffHp(effTarget);
              })()
            : false;

        if (soloDive && effTarget !== null) {
          diveStructId = s.id;
          diveByBurst = true;
          diveActive = true;
          diveTargetId = effTarget.id;
          diveActiveThisTick = true;
          diveTargetIdThisTick = effTarget.id;
          avoidTowerHoldUntil.delete(s.id);
          exitTowerIds.delete(s.id);
          continue;
        }

        // Shared deterministic group decision with commitment hysteresis (no flapping!).
        if (effTarget !== null && isFighterActive(effTarget) && isActorVisibleToTeam(world, effTarget, self.teamId)) {
          const fresh = evaluateTamLoTowerGroupDecision(world, self.teamId, s, effTarget);
          if (fresh !== null) {
            let needUpdate = towerGroupHold === null || towerGroupHold.towerId !== s.id || towerGroupHold.targetId !== effTarget.id;
            if (!needUpdate && towerGroupHold !== null) {
              if (towerGroupHold.decision === 'dive') {
                // Keep DIVE until real change: new enemy arrives, < 2 alive participants, self dying, or > 5s cap.
                let aliveParticipants = 0;
                for (let pi = 0; pi < towerGroupHold.participantIds.length; pi += 1) {
                  const pf = findFighterFast(world.fighters, towerGroupHold.participantIds[pi]!);
                  if (pf && isFighterActive(pf) && pf.hp > pf.maxHp * 0.2) aliveParticipants += 1;
                }
                const selfTowerShot = tamLoTowerDamageVsFighter(self.maxHp, self.level);
                const selfDying = (s.targetId === self.id && self.hp <= selfTowerShot * 1.15) || self.hp <= self.maxHp * 0.22;
                const newEnemyArrived = fresh.enemyCountNearTower > towerGroupHold.snapEnemyCount;
                const timedOut = now - towerGroupHold.decidedTick > TAM_LO_TOWER_DIVE_MAX_TICKS;
                if (aliveParticipants < 2 || selfDying || newEnemyArrived || timedOut) {
                  towerGroupHold = {
                    towerId: s.id,
                    targetId: effTarget.id,
                    decision: 'hold',
                    decidedTick: now,
                    snapEnemyCount: fresh.enemyCountNearTower,
                    snapTargetHp: fighterRawEffHp(effTarget),
                    snapAllyCount: fresh.participantIds.length,
                    participantIds: fresh.participantIds,
                    tankIds: fresh.tankIds,
                    holdSafeRadius: fresh.holdSafeRadius,
                  };
                  if (selfInDanger) {
                    avoidTowerHoldUntil.set(s.id, Math.max(avoidTowerHoldUntil.get(s.id) ?? -1, now + TAM_LO_TOWER_HOLD_TICKS));
                    exitTowerIds.add(s.id);
                  }
                }
              } else {
                // Keep HOLD for at least 3.0s real unless target drops sharply or more allies arrive enabling DIVE.
                const holdExpired = now - towerGroupHold.decidedTick >= TAM_LO_TOWER_GROUP_HOLD_TICKS;
                const curTargetEff = fighterRawEffHp(effTarget);
                const targetDroppedLow = curTargetEff <= towerGroupHold.snapTargetHp * 0.65 || effTarget.hp <= effTarget.maxHp * 0.35;
                const moreAlliesAndDive = fresh.participantIds.length > towerGroupHold.snapAllyCount && fresh.decision === 'dive';
                if ((holdExpired || targetDroppedLow || moreAlliesAndDive) && fresh.decision === 'dive') {
                  needUpdate = true;
                } else if (holdExpired) {
                  towerGroupHold = {
                    ...towerGroupHold,
                    decidedTick: now,
                    snapEnemyCount: fresh.enemyCountNearTower,
                    snapTargetHp: curTargetEff,
                    snapAllyCount: fresh.participantIds.length,
                    holdSafeRadius: fresh.holdSafeRadius,
                  };
                }
              }
            }
            if (needUpdate) {
              towerGroupHold = {
                towerId: s.id,
                targetId: effTarget.id,
                decision: fresh.decision,
                decidedTick: now,
                snapEnemyCount: fresh.enemyCountNearTower,
                snapTargetHp: fighterRawEffHp(effTarget),
                snapAllyCount: fresh.participantIds.length,
                participantIds: fresh.participantIds,
                tankIds: fresh.tankIds,
                holdSafeRadius: fresh.holdSafeRadius,
              };
            }

            if (towerGroupHold !== null && towerGroupHold.decision === 'dive' && towerGroupHold.participantIds.includes(self.id)) {
              const isTank = towerGroupHold.tankIds.includes(self.id);
              const effR = effectiveStructureAttackRadius(s);
              const tankInside = towerGroupHold.tankIds.some((tid) => {
                const tf = findFighterFast(world.fighters, tid);
                return tf && isFighterActive(tf) && (s.targetId === tid || hypot2(tf.x - s.x, tf.z - s.z) <= effR + 1.0);
              });
              // 100: a tank still finishing a skill (on the wave in front of the tower) is waited for, up to one skill longer.
              const diveAge = now - towerGroupHold.decidedTick;
              const tankBusy = towerGroupHold.tankIds.some((tid) => {
                const tf = findFighterFast(world.fighters, tid);
                return tf !== undefined && isFighterActive(tf) && tf.cast !== null;
              });
              const staggerDone =
                diveAge >= TAM_LO_TOWER_DIVE_STAGGER_TICKS + (tankBusy ? TAM_LO_TOWER_DIVE_TANK_BUSY_TICKS : 0);
              diveActive = true;
              diveTargetId = effTarget.id;
              diveActiveThisTick = true;
              diveTargetIdThisTick = effTarget.id;
              avoidTowerHoldUntil.delete(s.id);
              exitTowerIds.delete(s.id);
              if (isTank || tankInside || staggerDone || selfInDanger) {
                diveStructId = s.id;
                diveByBurst = true;
                continue;
              }
              // Non-tank follower walks up to the ring rim for <= 20 ticks while tank draws aggro.
              diveWaitOutside = true;
              diveWaitOutsideThisTick = true;
              holdTowerZone = { towerId: s.id, x: s.x, z: s.z, r: towerDangerRadius(s) + 0.4 };
              activeHoldTowerZone = holdTowerZone;
              continue;
            }
          }
        }

        // HOLD branch: only lock exitTowerIds / pullBackTower when SELF is actually in danger (never because target stands inside).
        const safeHoldR = press && !exitTowerIds.has(s.id) ? towerDangerRadius(s) + 0.3 : Math.max(
          towerGroupHold !== null && towerGroupHold.towerId === s.id ? towerGroupHold.holdSafeRadius : towerDangerRadius(s) + 1.2,
          exitTowerIds.has(s.id) ? towerExitRadius(s) : 0,
        );
        holdTowerZone = { towerId: s.id, x: s.x, z: s.z, r: safeHoldR };
        activeHoldTowerZone = holdTowerZone;
        if (selfInDanger) {
          avoidTowerHoldUntil.set(s.id, Math.max(avoidTowerHoldUntil.get(s.id) ?? -1, now + TAM_LO_TOWER_HOLD_TICKS));
          exitTowerIds.add(s.id);
          mustEscapeTower = s;
        }
        if (targetInTower) unsafeTargetTower = s;
      }

      if (exitTowerIds.has(s.id) && dSelf < towerExitRadius(s) - 0.1) {
        pullBackTower = s;
      }
    }

    return {
      diveStructId,
      diveByBurst,
      retargetGrace: retargetGraceFlag,
      diveActive,
      diveTargetId,
      diveWaitOutside,
      holdTowerZone,
      mustEscapeTower,
      unsafeTargetTower,
      pullBackTower,
      exitTowerIds,
    };
  };

  const pointBlockedByUnsafeEnemyTower = (
    world: World,
    self: FighterState,
    x: number,
    z: number,
    towers: TowerAssessment,
  ): boolean => {
    if (isInEnemyCore(x, z, self.teamId)) return true;
    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (s.teamId === self.teamId || !isStructureActive(s) || s.structureKind !== 'tower') continue;
      if (s.id === towers.diveStructId || isEnemyTowerSafeToEnter(world, s, self.teamId)) continue;
      if (hypot2(x - s.x, z - s.z) <= towerDangerRadius(s) - 0.1) return true;
    }
    return false;
  };

  /**
   * Computes a smart bush-search / exit-guard point on the enemy-tower escape vector of `bushIdx`.
   * Healthy melee (`range < 5m`) with no other visible enemy in 12m steps onto the exit edge to reveal;
   * ranged / cautious / flanked bots guard right outside the exit rim without blind face-checking.
   */
  const pickBushExitGuardDest = (
    world: World,
    self: FighterState,
    bushIdx: number,
    pred: { readonly x: number; readonly z: number },
    enemyIn12m: boolean,
    selfNormalRange: number,
    selfHpFrac: number,
    activeLane: TamLoLaneId,
    forceOutside = false,
    orbitStepRad = 0,
  ): { readonly x: number; readonly z: number; readonly canEnter: boolean } => {
    const bush = TAM_LO_BUSHES[bushIdx];
    if (!bush) return { x: pred.x, z: pred.z, canEnter: false };
    let bestC = bush.circles[0]!;
    let bestD = Infinity;
    for (let i = 0; i < bush.circles.length; i += 1) {
      const c = bush.circles[i]!;
      const dc = hypot2(c.x - pred.x, c.z - pred.z);
      if (dc < bestD) {
        bestD = dc;
        bestC = c;
      }
    }
    const enemyTeam: TeamId = self.teamId === 0 ? 1 : 0;
    let escTarget: { readonly x: number; readonly z: number } = TAM_LO_HOMES[enemyTeam];
    let bestEscD = Infinity;
    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (s.teamId !== enemyTeam || !isStructureActive(s)) continue;
      const laneBoost = s.lane === activeLane ? -12 : 0;
      const ds = hypot2(s.x - bestC.x, s.z - bestC.z) + laneBoost;
      if (ds < bestEscD) {
        bestEscD = ds;
        escTarget = s;
      }
    }
    const edx = escTarget.x - bestC.x;
    const edz = escTarget.z - bestC.z;
    const el = hypot2(edx, edz) || 1;
    let ux = edx / el;
    let uz = edz / el;
    if (orbitStepRad !== 0) {
      // 21b: moving guard - swing around the rim on both sides of the escape exit
      const ca = Math.cos(orbitStepRad);
      const sa = Math.sin(orbitStepRad);
      const rx0 = ux * ca - uz * sa;
      const rz0 = ux * sa + uz * ca;
      ux = rx0;
      uz = rz0;
    }

    const canEnter = !forceOutside && selfNormalRange < 5.0 && selfHpFrac >= 0.5 && !enemyIn12m;
    const rawOffset = canEnter ? Math.min(0.75, bestC.r * 0.42) : bestC.r + 0.55;
    const rx = bestC.x + ux * rawOffset;
    const rz = bestC.z + uz * rawOffset;
    const w = isTamLoBodyClearAt(rx, rz, TAM_LO_BODY_RADIUS)
      ? { x: rx, z: rz }
      : nearestTamLoWalkablePoint(rx, rz, TAM_LO_BODY_RADIUS);
    return { x: w.x, z: w.z, canEnter };
  };

  interface VanishedTargetContext {
    readonly id: number;
    readonly rec: LastSeenEnemyRecord;
    readonly pred: { readonly x: number; readonly z: number; readonly bushIdx: number };
    readonly bushIdx: number;
    readonly fromHit: boolean;
  }

  /**
   * 101: two heroes of equal strength both found the fight not worth starting, and both wanted to get past the other: they
   * walked round each other for 10s and more. After 3s of walking near one enemy with nothing attacked, the fight is taken.
   */
  const updateStandoff = (world: World, self: FighterState, foe: FighterState | null, dist: number, selfHpFrac: number): boolean => {
    const now = world.tick;
    if (foe === null || dist > 16 || hardRegime !== 'objective' || self.cast !== null || selfHpFrac < 0.4) {
      standoffFoe = -1;
      return now < standoffFightUntil && standoffFightUntil - now <= TAM_LO_STANDOFF_FIGHT_TICKS;
    }
    if (foe.id !== standoffFoe || now < standoffSince || Math.abs(dist - standoffDist) > 5) {
      standoffFoe = foe.id;
      standoffSince = now;
      standoffDist = dist;
      standoffPath = 0;
    } else {
      standoffPath += hypot2(self.x - standoffX, self.z - standoffZ);
    }
    standoffX = self.x;
    standoffZ = self.z;
    if (now - standoffSince >= TAM_LO_STANDOFF_TICKS && standoffPath >= 6) {
      standoffFoe = -1;
      standoffFightUntil = now + TAM_LO_STANDOFF_FIGHT_TICKS;
    }
    return now < standoffFightUntil && standoffFightUntil - now <= TAM_LO_STANDOFF_FIGHT_TICKS;
  };

  /**
   * ONE unified regime decision function for Hard / SuperHard:
   * Priority 1: SỐNG CÒN ('survive') -> Priority 2: GIAO TRANH ('engage') -> Priority 3: MỤC TIÊU ('objective').
   */
  const decideTamLoHardState = (
    world: World,
    self: FighterState,
    cfg: TamLoLevelConfig,
    selfHpFrac: number,
    nearestVisEnemy: FighterState | null,
    nearestVisEnemyDist: number,
    candTarget: FighterState | null,
    towers: TowerAssessment,
    ambushCtx?: {
      readonly setupRole: 'bait' | 'ambusher' | null;
      readonly springTargetId: number | null;
      readonly vanishedTarget: VanishedTargetContext | null;
    },
  ): {
    readonly adv: ReturnType<typeof computeTamLoHardAdvantage>;
    readonly defendInfo: ReturnType<typeof selectTowerDefenseAssignment>;
    readonly surviveThreat: { readonly x: number; readonly z: number; readonly threatR: number } | null;
  } => {
    const now = world.tick;
    const isEmergencyTower = towers.mustEscapeTower !== null;
    const vanishedTarget = ambushCtx?.vanishedTarget ?? null;

    let engageCandidate = candTarget;
    if (towers.unsafeTargetTower !== null) {
      lockedTargetId = null;
      engageCandidate = null;
    }

    // Refuse locking a target near a held enemy tower unless legitimately diving
    if (engageCandidate !== null && towers.diveStructId === null && towers.exitTowerIds.size > 0) {
      const selfR = effectiveRange(self, getSkillFor(self, NORMAL_SKILL.id) ?? NORMAL_SKILL, world.config.balance, world.config.mode);
      for (const tid of towers.exitTowerIds) {
        const ts = world.structures.find((s) => s.id === tid);
        if (!ts) continue;
        const blockR = selfR >= 5.0 ? towerDangerRadius(ts) : towerExitRadius(ts);
        if (hypot2(engageCandidate.x - ts.x, engageCandidate.z - ts.z) <= blockR) {
          lockedTargetId = null;
          engageCandidate = null;
          break;
        }
      }
    }

    // 20b: every enemy within 12 m counts in the advantage, including one hitting us from a bush / fog
    const advEnemies = collectAdvantageEnemies(world, self);
    const adv = computeTamLoHardAdvantage({
      self,
      world,
      visibleEnemies: advEnemies,
      target: engageCandidate ?? nearestVisEnemy,
      allowDiveStructureId: towers.diveStructId,
    });

    const defendInfo = selectTowerDefenseAssignment({
      world,
      self,
      visibleEnemies: advEnemies,
      roles: assignedTeamRoles,
      recentStructHits,
    });

    const hasNearbyEnemy = nearestVisEnemy !== null && nearestVisEnemyDist <= 16.0;
    const enemyThreatR = nearestVisEnemy ? enemyMaxThreatRadius(world, nearestVisEnemy) : 0;
    const safeOutsideEnemies = nearestVisEnemy === null || nearestVisEnemyDist > enemyThreatR + 3.0;
    const safeOutsideTowers = towers.mustEscapeTower === null && towers.pullBackTower === null;
    const peacefulHealNeed = selfHpFrac < cfg.retreatHpFrac || healingToFull;

    // Under attack there is no neutral band: visible attacker (targeting us OR recent hit <= 4s) OR inferred
    // hidden bush/fog attacker triggers immediate SỐNG CÒN or GIAO TRANH.
    let attacker: FighterState | null = null;
    let attackerHitTick = -1e9;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      if (!isFighterActive(e)) continue;
      const hitRec = recentHitSources.get(e.id);
      const hitRecent = hitRec !== undefined && now - hitRec.tick <= TAM_LO_RECENT_ATTACKER_TICKS;
      if (e.targetId !== self.id && e.cast?.targetId !== self.id && !hitRecent) continue;
      if (hypot2(e.x - self.x, e.z - self.z) <= enemyMaxThreatRadius(world, e) + 3.5) {
        const th = hitRecent ? hitRec!.tick : now;
        if (attacker === null || th > attackerHitTick) {
          attacker = e;
          attackerHitTick = th;
        }
      }
    }
    const attackerAdv =
      attacker === null
        ? null
        : attacker === (engageCandidate ?? nearestVisEnemy)
          ? adv
          : computeTamLoHardAdvantage({
              self,
              world,
              visibleEnemies: advEnemies,
              target: attacker,
              allowDiveStructureId: towers.diveStructId,
            });
    const attackerBehindUnsafeTower =
      attacker !== null &&
      towers.unsafeTargetTower !== null &&
      hypot2(attacker.x - self.x, attacker.z - self.z) <= enemyMaxThreatRadius(world, attacker) + 2.0;

    // Inspect hidden (bush/fog) recent attacker when no visible attacker is hitting us
    let hiddenAttacker: {
      readonly fighter: FighterState;
      readonly proxy: FighterState;
      readonly rec: LastSeenEnemyRecord;
      readonly adv: ReturnType<typeof computeTamLoHardAdvantage>;
      readonly threatR: number;
      readonly dist: number;
      readonly unsafeTower: boolean;
      readonly tick: number;
    } | null = null;
    if (attacker === null) {
      let bestHit: RecentHitSourceRecord | null = null;
      for (const h of recentHitSources.values()) {
        if (now - h.tick > TAM_LO_RECENT_ATTACKER_TICKS) continue;
        if (bestHit === null || h.tick > bestHit.tick) bestHit = h;
      }
      if (bestHit !== null && !isVisibleNow(bestHit.attackerId)) {
        const atk = findFighterFast(world.fighters, bestHit.attackerId);
        const rec = lastSeenEnemies.get(bestHit.attackerId);
        if (atk && isFighterActive(atk) && rec !== undefined && !rec.searched) {
          const proxy: FighterState = {
            ...atk,
            x: rec.x,
            z: rec.z,
            hp: rec.hp,
            shield: rec.shield,
            maxHp: rec.maxHp,
            targetId: null,
          };
          const visWithHidden = advEnemies.some((e) => e.id === proxy.id) ? advEnemies : [...advEnemies, proxy];
          const hiddenAdv = computeTamLoHardAdvantage({
            self,
            world,
            visibleEnemies: visWithHidden,
            target: proxy,
            allowDiveStructureId: towers.diveStructId,
          });
          hiddenAttacker = {
            fighter: atk,
            proxy,
            rec,
            adv: hiddenAdv,
            threatR: enemyMaxThreatRadius(world, proxy),
            dist: hypot2(rec.x - self.x, rec.z - self.z),
            unsafeTower: pointBlockedByUnsafeEnemyTower(world, self, rec.x, rec.z, towers),
            tick: bestHit.tick,
          };
        }
      }
    }

    // Evaluate vanished target (<= 15m or locked enemy that vanished into bush/fog within cfg.vanishPredictTicks)
    let vanishedEval: {
      readonly target: VanishedTargetContext;
      readonly refX: number;
      readonly refZ: number;
      readonly proxy: FighterState;
      readonly adv: ReturnType<typeof computeTamLoHardAdvantage>;
      readonly chase: TamLoChaseResult;
      readonly threatR: number;
      readonly dist: number;
      readonly unsafeTower: boolean;
    } | null = null;
    if (vanishedTarget !== null && !vanishedTarget.rec.searched) {
      const atk = findFighterFast(world.fighters, vanishedTarget.id);
      if (atk && isFighterActive(atk)) {
        let refX = vanishedTarget.pred.x;
        let refZ = vanishedTarget.pred.z;
        if (vanishedTarget.bushIdx >= 0) {
          const bush = TAM_LO_BUSHES[vanishedTarget.bushIdx];
          if (bush && getTamLoBushIndex(refX, refZ) !== vanishedTarget.bushIdx) {
            let bc = bush.circles[0]!;
            let bd = Infinity;
            for (const c of bush.circles) {
              const d = hypot2(c.x - vanishedTarget.pred.x, c.z - vanishedTarget.pred.z);
              if (d < bd) {
                bd = d;
                bc = c;
              }
            }
            refX = bc.x;
            refZ = bc.z;
          }
        }
        const proxy: FighterState = {
          ...atk,
          x: refX,
          z: refZ,
          hp: vanishedTarget.rec.hp,
          shield: vanishedTarget.rec.shield,
          maxHp: vanishedTarget.rec.maxHp,
          targetId: null,
        };
        const visWithVan = advEnemies.some((e) => e.id === proxy.id) ? advEnemies : [...advEnemies, proxy];
        const vAdv = computeTamLoHardAdvantage({
          self,
          world,
          visibleEnemies: visWithVan,
          target: proxy,
          allowDiveStructureId: towers.diveStructId,
        });
        const intel: TamLoEnemyIntel = {
          id: vanishedTarget.id,
          x: refX,
          z: refZ,
          vx: vanishedTarget.rec.vx,
          vz: vanishedTarget.rec.vz,
          hp: vanishedTarget.rec.hp,
          shield: vanishedTarget.rec.shield,
          maxHp: vanishedTarget.rec.maxHp,
          characterId: vanishedTarget.rec.characterId,
          dmgMult: vanishedTarget.rec.dmgMult,
          defMult: vanishedTarget.rec.defMult,
        };
        const others = collectOtherIntel(world, vanishedTarget.id, refX, refZ, otherIntelScratch);
        const chase = evaluateTamLoChase({ world, self, target: intel, others, windowTicks: cfg.chaseWindowTicks });
        vanishedEval = {
          target: vanishedTarget,
          refX,
          refZ,
          proxy,
          adv: vAdv,
          chase,
          threatR: enemyMaxThreatRadius(world, proxy),
          dist: hypot2(refX - self.x, refZ - self.z),
          unsafeTower: pointBlockedByUnsafeEnemyTower(world, self, refX, refZ, towers),
        };
      }
    }

    const hiddenUrgentRetreat =
      hiddenAttacker !== null &&
      hiddenAttacker.dist <= Math.max(15.0, hiddenAttacker.threatR + 4.0) &&
      (hiddenAttacker.adv.advantage <= -0.10 || selfHpFrac <= 0.42 || hiddenAttacker.unsafeTower);
    const vanishedDisadvRetreat =
      attacker === null &&
      hiddenAttacker === null &&
      engageCandidate === null &&
      vanishedEval !== null &&
      (vanishedEval.adv.advantage <= -0.10 || selfHpFrac < 0.45) &&
      vanishedEval.dist <= Math.max(12.0, vanishedEval.threatR + 2.5);

    const activeSurviveThreat =
      hiddenUrgentRetreat && hiddenAttacker !== null
        ? { x: hiddenAttacker.rec.x, z: hiddenAttacker.rec.z, threatR: hiddenAttacker.threatR }
        : vanishedDisadvRetreat && vanishedEval !== null
          ? { x: vanishedEval.refX, z: vanishedEval.refZ, threatR: vanishedEval.threatR }
          : nearestVisEnemy !== null
            ? { x: nearestVisEnemy.x, z: nearestVisEnemy.z, threatR: enemyThreatR }
            : null;
    const safeOutsideMemoryThreat =
      activeSurviveThreat === null ||
      hypot2(activeSurviveThreat.x - self.x, activeSurviveThreat.z - self.z) > activeSurviveThreat.threatR + 2.5;

    // 21d: group / home-tower guards. Outnumbering (>= 2 healthy allies vs 1 enemy, or group strength >= 1.6x around
    // the attacker / nearest enemy) never flees from a single chaser unless we are at <= 20% HP with no ally within 6m.
    // Inside our own tower ring the tower counts, and we only leave at adv <= -0.25 (tower included) or HP <= 25%.
    const groupRef = attacker ?? engageCandidate ?? nearestVisEnemy;
    const groupAdvInfo =
      groupRef === null
        ? adv
        : attackerAdv !== null && groupRef === attacker
          ? attackerAdv
          : adv;
    let allyWithin6 = false;
    for (let i = 0; i < world.fighters.length; i += 1) {
      const f = world.fighters[i]!;
      if (f.id === self.id || f.teamId !== self.teamId || !isFighterActive(f)) continue;
      if (hypot2(f.x - self.x, f.z - self.z) <= TAM_LO_OUTNUMBER_ALONE_M) {
        allyWithin6 = true;
        break;
      }
    }
    const outnumberHold =
      groupRef !== null &&
      groupAdvInfo.group.outnumber &&
      !(selfHpFrac <= TAM_LO_OUTNUMBER_SURVIVE_HP && !allyWithin6) &&
      !isEmergencyTower &&
      !attackerBehindUnsafeTower;
    // 33b/69: an ally (incl. human player) actively fighting an enemy hero within 12m (or 26m/28m with hysteresis
    // across the river when our own nexus/barracks is not under a minion wave siege).
    const urgentBaseWaveHere = world.structures.some(
      (st) =>
        st.teamId === self.teamId &&
        isStructureActive(st) &&
        (st.structureKind === 'nexus' || st.structureKind === 'barracks') &&
        world.minions.some(
          (m) => m.teamId !== self.teamId && isMinionActive(m) && hypot2(m.x - st.x, m.z - st.z) <= 22.0,
        ),
    );
    const allyFightRadius =
      urgentBaseWaveHere || defendInfo !== null || macroMode === 'defend' || now - lastSurviveExitTick < TAM_LO_REENGAGE_COOLDOWN_TICKS
        ? 12.0
        : hardRegime === 'engage'
          ? 27.0
          : 24.0;
    let allyFightingNear = false;
    let allyFightEnemy: FighterState | null = null;
    let allyFightEnemyDist = Infinity;
    for (let i = 0; i < world.fighters.length; i += 1) {
      const a = world.fighters[i]!;
      if (a.id === self.id || a.teamId !== self.teamId || !isFighterActive(a)) continue;
      const dAlly = hypot2(a.x - self.x, a.z - self.z);
      if (dAlly > allyFightRadius) continue;
      const tgtId = a.cast?.targetId ?? a.targetId;
      if (tgtId !== null) {
        const tf = findFighterFast(world.fighters, tgtId);
        if (
          tf &&
          tf.teamId !== self.teamId &&
          isFighterActive(tf) &&
          isActorVisibleToTeam(world, tf, self.teamId) &&
          (dAlly <= 12.0 || hypot2(tf.x - a.x, tf.z - a.z) <= 10.0)
        ) {
          const dTf = hypot2(tf.x - self.x, tf.z - self.z);
          if (dTf <= allyFightRadius + 2.0) {
            allyFightingNear = true;
            if (dTf < allyFightEnemyDist) {
              allyFightEnemyDist = dTf;
              allyFightEnemy = tf;
            }
          }
        }
      }
      for (let j = 0; j < visibleEnemiesScratch.length; j += 1) {
        const e = visibleEnemiesScratch[j]!;
        if (
          (e.targetId === a.id || e.cast?.targetId === a.id) &&
          hypot2(e.x - a.x, e.z - a.z) <= Math.max(4.5, enemyNavThreatRange(world, e) + 1.5)
        ) {
          const dE = hypot2(e.x - self.x, e.z - self.z);
          if (dE <= allyFightRadius + 2.0) {
            allyFightingNear = true;
            if (dE < allyFightEnemyDist) {
              allyFightEnemyDist = dE;
              allyFightEnemy = e;
            }
          }
        }
      }
    }
    const allyFightAdvInfo =
      allyFightEnemy !== null && groupRef === null
        ? computeTamLoHardAdvantage({
            self,
            world,
            visibleEnemies: advEnemies,
            target: allyFightEnemy,
            allowDiveStructureId: towers.diveStructId,
          })
        : groupAdvInfo;
    const allyEngagedCommit =
      allyFightingNear &&
      (groupRef !== null || allyFightEnemy !== null) &&
      (allyFightAdvInfo.group.ratio >= 0.72 || outnumberHold || allyFightAdvInfo.group.outnumber) &&
      selfHpFrac >= 0.35 &&
      !isEmergencyTower &&
      !attackerBehindUnsafeTower;
    lastAllyEngagedCommit = allyEngagedCommit;
    let homeTowerHold = false;
    // (the fight must be AT the tower: the visible threat within ring + 6m; a hidden bush / fog shooter never counts)
    const towerThreat = attacker ?? nearestVisEnemy;
    if (
      !isEmergencyTower &&
      selfHpFrac > TAM_LO_HOME_TOWER_RETREAT_HP &&
      hasNearbyEnemy &&
      towerThreat !== null &&
      hiddenAttacker === null
    ) {
      for (let i = 0; i < world.structures.length; i += 1) {
        const st = world.structures[i]!;
        if (st.teamId !== self.teamId || st.structureKind !== 'tower' || !isStructureActive(st) || st.attackRange <= 0) continue;
        const ring = effectiveStructureAttackRadius(st);
        if (
          hypot2(self.x - st.x, self.z - st.z) <= ring + TAM_LO_HOME_TOWER_HOLD_MARGIN_M &&
          hypot2(towerThreat.x - st.x, towerThreat.z - st.z) <= ring + TAM_LO_HOME_TOWER_THREAT_M
        ) {
          homeTowerHold = true;
          break;
        }
      }
    }
    // 97: sheltering at the own tower (just retreated, weak or outnumbered): heroes we can only reach by leaving the
    // ring are not worth it. Without this the bot dashed out at the rim, felt unsafe, ran back in and dashed out again.
    homeLeash = null;
    let homeLeashRetreat = false;
    if (!isEmergencyTower && nearestVisEnemy !== null) {
      for (let i = 0; i < world.structures.length; i += 1) {
        const st = world.structures[i]!;
        if (st.teamId !== self.teamId || st.structureKind !== 'tower' || !isStructureActive(st) || st.attackRange <= 0) continue;
        const ring = effectiveStructureAttackRadius(st);
        if (hypot2(self.x - st.x, self.z - st.z) > ring + TAM_LO_HOME_TOWER_HOLD_MARGIN_M) continue;
        const n = countTamLoFightHeroes(world, self, self.x, self.z);
        const sheltering =
          hardRegime === 'survive' ||
          now - lastSurviveExitTick < TAM_LO_HOME_LEASH_TICKS ||
          selfHpFrac < TAM_LO_HOME_LEASH_HP ||
          n.enemies > n.allies;
        if (homeLeashUntil > now + TAM_LO_HOME_LEASH_KEEP_TICKS) homeLeashUntil = -1;
        if (sheltering && !(n.allies > n.enemies && selfHpFrac >= 0.35)) homeLeashUntil = now + TAM_LO_HOME_LEASH_KEEP_TICKS;
        if (now < homeLeashUntil) homeLeash = { x: st.x, z: st.z, r: ring };
        break;
      }
    }
    if (homeLeash !== null) {
      const selfReach = effectiveRange(self, getSkillFor(self, NORMAL_SKILL.id) ?? NORMAL_SKILL, world.config.balance, world.config.mode);
      const fightR = homeLeash.r - 0.5 + selfReach;
      let inReach: FighterState | null = null;
      let inReachDist = Infinity;
      let underFire = false;
      for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
        const e = visibleEnemiesScratch[i]!;
        if (!isFighterActive(e)) continue;
        const d = hypot2(e.x - self.x, e.z - self.z);
        if (d <= enemyNavThreatRange(world, e) + 1.5 || isEnemyHittingSelf(e, self, now)) underFire = true;
        // entry is 1.5m tighter than staying on the same target, so a hero standing on the line does not flip us
        const reachR = lockedTargetId === e.id ? fightR + 0.5 : fightR - 1.0;
        if (hypot2(e.x - homeLeash.x, e.z - homeLeash.z) <= reachR && d < inReachDist) {
          inReach = e;
          inReachDist = d;
        }
      }
      if (
        engageCandidate === null ||
        hypot2(engageCandidate.x - homeLeash.x, engageCandidate.z - homeLeash.z) > (lockedTargetId === engageCandidate.id ? fightR + 0.5 : fightR - 1.0)
      ) {
        engageCandidate = inReach;
        if (lockedTargetId !== null && lockedTargetId !== inReach?.id) lockedTargetId = null;
      }
      if (inReach === null) {
        homeTowerHold = false;
        homeLeashRetreat = underFire; // shot at from outside the ring: step back behind the tower instead of going out
      }
    }
    lastOutnumberHold = outnumberHold;
    lastHomeTowerHold = homeTowerHold;

    // 1. Priority: SỐNG CÒN ('survive')
    const urgentSurviveTrigger = homeLeashRetreat
      ? true
      : outnumberHold
      ? false
      : homeTowerHold
        ? adv.advantage <= -0.25 && (attackerAdv === null || attackerAdv.advantage <= -0.25)
        : isEmergencyTower ||
          (adv.advantage <= -0.25 && !(allyEngagedCommit && groupAdvInfo.group.groupAdv > -0.5)) ||
          (selfHpFrac <= 0.30 && hasNearbyEnemy) ||
          (attackerAdv !== null && attackerAdv.advantage <= -0.1 && !(allyEngagedCommit && groupAdvInfo.group.groupAdv > -0.45)) ||
          attackerBehindUnsafeTower ||
          hiddenUrgentRetreat ||
          vanishedDisadvRetreat;

    if (urgentSurviveTrigger) {
      hardRegime = 'survive';
      lockedTargetId = null;
      awarenessDecision = 'retreat';
      awarenessReason = isEmergencyTower
        ? 'survive_tower'
        : hiddenUrgentRetreat
          ? 'survive_hidden_attacker'
          : vanishedDisadvRetreat
            ? 'survive_vanished_threat'
            : adv.advantage <= -0.25
              ? 'survive_disadvantage'
              : (attackerAdv !== null && attackerAdv.advantage <= -0.1) || attackerBehindUnsafeTower
                ? 'survive_under_attack'
                : 'survive_low_hp';
      // 93b: Healthy bot exiting an empty enemy tower only holds long enough to clear towerExitRadius (~16.5m),
      // instead of sprinting 12m past the ring to 28m and bouncing back to the wave.
      const pureTowerExit = isEmergencyTower && !hasNearbyEnemy && selfHpFrac > 0.35;
      surviveCommitUntil = Math.max(
        surviveCommitUntil,
        now +
          (pureTowerExit
            ? 12
            : hiddenUrgentRetreat || vanishedDisadvRetreat
              ? Math.min(36, TAM_LO_SURVIVE_COMMIT_TICKS)
              : TAM_LO_SURVIVE_COMMIT_TICKS),
      );
      return { adv, defendInfo, surviveThreat: activeSurviveThreat };
    }

    // (a running retreat is only broken by the group, or by the own tower when still >= 40% HP)
    // 97: nor by numbers alone right after sheltering at the tower, or when weak with every enemy already far away
    const leftShelter = now < homeLeashUntil && homeLeashUntil <= now + TAM_LO_HOME_LEASH_KEEP_TICKS;
    const numbersBreak = outnumberHold && !leftShelter && (selfHpFrac >= 0.4 || nearestVisEnemyDist <= 10.0);
    const breakSurvive = numbersBreak || (allyEngagedCommit && !leftShelter && selfHpFrac >= 0.4) || (homeTowerHold && selfHpFrac >= TAM_LO_HOME_TOWER_BREAK_RETREAT_HP);
    if (hardRegime === 'survive' && breakSurvive) {
      // 21d: a sticky retreat ends at once when the group / own tower makes the fight winnable
      surviveCommitUntil = now;
      healingToFull = false;
    } else if (hardRegime === 'survive') {
      const commitActive = now < surviveCommitUntil;
      if (commitActive || !safeOutsideEnemies || !safeOutsideMemoryThreat || !safeOutsideTowers || peacefulHealNeed) {
        if (selfHpFrac < cfg.retreatHpFrac) healingToFull = true;
        awarenessDecision = 'retreat';
        awarenessReason = 'survive_hold';
        return { adv, defendInfo, surviveThreat: activeSurviveThreat };
      }
    } else if (peacefulHealNeed && !(breakSurvive && hasNearbyEnemy)) {
      if (selfHpFrac < cfg.retreatHpFrac) healingToFull = true;
      hardRegime = 'survive';
      lockedTargetId = null;
      awarenessDecision = 'retreat';
      awarenessReason = 'survive_heal';
      return { adv, defendInfo, surviveThreat: activeSurviveThreat };
    }

    if (hardRegime === 'survive') lastSurviveExitTick = now;
    surviveGoal = null; // left SỐNG CÒN: the next retreat plans a fresh goal

    // 2. Priority: GIAO TRANH ('engage')
    // Wait silently in ambush setup unless directly attacked (no breaking stealth early for Mồi/Phục)
    if (ambushCtx?.setupRole === 'ambusher' && attacker === null && hiddenAttacker === null && defendInfo === null) {
      hardRegime = 'objective';
      lockedTargetId = null;
      combatMoveMode = 'hold';
      awarenessDecision = nearestVisEnemy !== null && nearestVisEnemyDist <= cfg.enemyAwarenessRadiusM ? 'space' : 'none';
      awarenessReason = 'ambush_setup_stealth';
      return { adv, defendInfo, surviveThreat: null };
    }
    if (ambushCtx?.setupRole === 'bait' && attacker === null && hiddenAttacker === null && defendInfo === null) {
      hardRegime = 'objective';
      lockedTargetId = null;
      combatMoveMode = 'hold';
      awarenessDecision = nearestVisEnemy !== null && nearestVisEnemyDist <= cfg.enemyAwarenessRadiusM ? 'space' : 'none';
      awarenessReason = 'ambush_setup_bait';
      return { adv, defendInfo, surviveThreat: null };
    }

    // Hidden attacker engage when healthy/even+ (zero farm fallthrough)
    if (hiddenAttacker !== null && engageCandidate === null && !hiddenAttacker.unsafeTower) {
      hardRegime = 'engage';
      lockedTargetId = hiddenAttacker.fighter.id;
      engageCommitUntil = Math.max(engageCommitUntil, now + TAM_LO_ENGAGE_MIN_COMMIT_TICKS);
      combatMoveMode = 'hold';
      awarenessDecision = 'fight';
      awarenessReason = hiddenAttacker.rec.bushIdx >= 0 ? 'hidden_attacker_bush_engage' : 'hidden_attacker_fog_engage';
      return { adv: hiddenAttacker.adv, defendInfo, surviveThreat: null };
    }

    // Vanished target pursuit (>= 4s memory when locked OR advantaged nearby enemy stepped into bush/fog)
    if (
      engageCandidate === null &&
      vanishedEval !== null &&
      !vanishedEval.unsafeTower &&
      towers.unsafeTargetTower === null &&
      towers.pullBackTower === null &&
      ((hardRegime === 'engage' && lockedTargetId === vanishedEval.target.id) ||
        (selfHpFrac >= 0.45 && (vanishedEval.adv.advantage >= 0.1 || vanishedEval.chase.feasible)))
    ) {
      hardRegime = 'engage';
      lockedTargetId = vanishedEval.target.id;
      awarenessDecision = 'fight';
      awarenessReason = vanishedEval.target.bushIdx >= 0 ? 'vanished_bush_pursuit' : 'vanished_fog_pursuit';
      return { adv: vanishedEval.adv, defendInfo, surviveThreat: null };
    }

    // Defending an own structure: its visible attacker within 12 m is the engage candidate and the entry bar drops
    // to the exit bar (-10%), because holding the structure is the objective anyway.
    // 20b: the target itself comes from the continuous scoring in nextCommandsHard (reviewHardTarget), which already
    // weighs who is hitting us; the attacker only fills in when nothing was scored (e.g. it stands beyond scan range).
    let defendBias = false;
    const outsideLeash = (e: FighterState): boolean =>
      homeLeash !== null &&
      hypot2(e.x - homeLeash.x, e.z - homeLeash.z) >
        homeLeash.r - 0.5 + effectiveRange(self, getSkillFor(self, NORMAL_SKILL.id) ?? NORMAL_SKILL, world.config.balance, world.config.mode);
    if (attacker !== null && towers.unsafeTargetTower === null && engageCandidate === null && !outsideLeash(attacker)) {
      engageCandidate = attacker;
    }
    // 69: If a nearby ally (within 28m, e.g. across the river) is actively fighting a visible enemy and we have no
    // closer target, assist them instead of continuing to farm minions — unless we are urgently defending our own base
    // against a minion wave right on top of our nexus/barracks.
    if (
      engageCandidate === null &&
      allyEngagedCommit &&
      allyFightEnemy !== null &&
      !outsideLeash(allyFightEnemy) &&
      defendInfo === null &&
      !urgentBaseWaveHere &&
      !pointBlockedByUnsafeEnemyTower(world, self, allyFightEnemy.x, allyFightEnemy.z, towers)
    ) {
      engageCandidate = allyFightEnemy;
    }
    if (
      engageCandidate !== null &&
      ((attacker !== null && engageCandidate.id === attacker.id) || isEnemyHittingSelf(engageCandidate, self, now))
    ) {
      defendBias = true;
    }
    if (
      defendInfo !== null &&
      isFighterActive(defendInfo.attacker) &&
      !outsideLeash(defendInfo.attacker) &&
      towers.unsafeTargetTower === null &&
      hypot2(defendInfo.attacker.x - self.x, defendInfo.attacker.z - self.z) <= 12.0
    ) {
      engageCandidate = defendInfo.attacker;
      defendBias = true;
    }
    // Chase bound: a hero past its inner-tower line or in its fountain zone is not followed, unless the kill is
    // guaranteed right now and the way back out of the base is clear of living towers. Dropping it leaves the bot
    // in MỤC TIÊU, which walks the committed base exit.
    // 33b/57: when an ally (incl. human) is actively fighting inside the enemy base OUTSIDE the fountain zone and outside
    // living enemy tower rings, OR when >= 2 enemy barracks are down and our squad has base-finish advantage with a wave,
    // join/open the fight instead of hovering back at the stairs.
    const barracksState = analyzeEnemyBarracksState(world, self.teamId);
    const baseFinish = evaluateBaseFinishOpportunity(world, self, visibleEnemiesScratch, barracksState);
    if (engageCandidate !== null && isInEnemyCore(engageCandidate.x, engageCandidate.z, self.teamId)) {
      const enemyFnt = TAM_LO_FOUNTAINS[self.teamId === 0 ? 1 : 0];
      const inEnemyFountainZone = hypot2(engageCandidate.x - enemyFnt.x, engageCandidate.z - enemyFnt.z) <= TAM_LO_FOUNTAIN_RADIUS + 4.0;
      const allowCoreHelp =
        !inEnemyFountainZone &&
        towers.unsafeTargetTower === null &&
        ((hypot2(engageCandidate.x - self.x, engageCandidate.z - self.z) <= 13.5 &&
          ((adv.group.allyN >= 2 && outnumberHold) || allyEngagedCommit)) ||
          (baseFinish.commitAssault &&
            selfHpFrac >= 0.42 &&
            hypot2(engageCandidate.x - self.x, engageCandidate.z - self.z) <= 18.0));
      if (!allowCoreHelp) {
        const effHp = Math.max(0, engageCandidate.hp) + Math.max(0, engageCandidate.shield);
        const dTarget = hypot2(engageCandidate.x - self.x, engageCandidate.z - self.z);
        const selfR = effectiveRange(self, getSkillFor(self, NORMAL_SKILL.id) ?? NORMAL_SKILL, world.config.balance, world.config.mode);
        const killNow =
          selfHpFrac > 0.5 &&
          dTarget <= selfR + 1.0 &&
          estimateGuaranteedComboDamage(world, self, engageCandidate) >= effHp;
        const exitClear =
          killNow &&
          pickTamLoBaseExitRoute(planTamLoBaseExitRoutes(world, self.teamId, self.x, self.z)).exposure <= 0.5;
        if (!(killNow && exitClear)) {
          chaseDropTick = now; // a hero hiding in its core nearby: no lone objective here either
          lockedTargetId = null;
          engageCandidate = null;
          defendBias = false;
        }
      }
    }
    // 21d: holding our tower we do not walk out after a hero standing beyond the ring (+3m) that is not hitting us;
    // the wave under the tower is the job until it steps in.
    if (
      homeTowerHold &&
      engageCandidate !== null &&
      !isEnemyHittingSelf(engageCandidate, self, now) &&
      !isTeamFocusKill(world, self, engageCandidate)
    ) {
      let nearRing = false;
      for (let i = 0; i < world.structures.length; i += 1) {
        const st = world.structures[i]!;
        if (st.teamId !== self.teamId || st.structureKind !== 'tower' || !isStructureActive(st) || st.attackRange <= 0) continue;
        if (hypot2(engageCandidate.x - st.x, engageCandidate.z - st.z) <= effectiveStructureAttackRadius(st) + TAM_LO_HOME_TOWER_LEASH_M) {
          nearRing = true;
          break;
        }
      }
      if (!nearRing) {
        if (lockedTargetId === engageCandidate.id) lockedTargetId = null;
        engageCandidate = null;
        defendBias = false;
      }
    }
    // 93b: Coordinated group dive commits all participants together until target dies or real change occurs.
    if (!isEmergencyTower && towers.diveActive && towers.diveTargetId !== null) {
      const diveTgt = findFighterFast(world.fighters, towers.diveTargetId);
      if (diveTgt && isFighterActive(diveTgt) && isActorVisibleToTeam(world, diveTgt, self.teamId)) {
        const diveAdv =
          diveTgt === (engageCandidate ?? nearestVisEnemy)
            ? adv
            : computeTamLoHardAdvantage({
                self,
                world,
                visibleEnemies: advEnemies,
                target: diveTgt,
                allowDiveStructureId: towers.diveStructId,
              });
        hardRegime = 'engage';
        lockedTargetId = diveTgt.id;
        engageCommitUntil = Math.max(engageCommitUntil, now + TAM_LO_ENGAGE_MIN_COMMIT_TICKS);
        combatMoveMode = 'hold';
        awarenessDecision = 'fight';
        awarenessReason = towers.diveWaitOutside ? 'group_dive_wait_tank' : 'group_dive_commit';
        return { adv: diveAdv, defendInfo, surviveThreat: null };
      }
    }

    // 93b: Low eff HP (<= ~1350) near an enemy Kiếm Khách whose F2 Thiên Kiếm Giáng may be ready -> keep > 5m distance when possible.
    if (
      !isEmergencyTower &&
      nearestVisEnemy !== null &&
      isEnemyKiemF2Threat(world, self, nearestVisEnemy) &&
      !isTeamFocusKill(world, self, nearestVisEnemy) &&
      nearestVisEnemyDist < 5.4
    ) {
      hardRegime = 'objective';
      lockedTargetId = null;
      combatMoveMode = 'hold';
      awarenessDecision = 'space';
      awarenessReason = 'avoid_kiem_f2';
      return { adv, defendInfo, surviveThreat: null };
    }

    // 102: an enemy hero hitting our barracks or nexus is fought by whoever is near when the local fight is even or better.
    // Lone defenders used to stand 9m away at full HP and watch the building go down.
    let baseDefense = false;
    if (selfHpFrac >= 0.45 && !isEmergencyTower && towers.unsafeTargetTower === null) {
      const raider = findBaseRaider(world, self, visibleEnemiesScratch);
      if (raider !== null && !outsideLeash(raider) && cotTranFightRatio(world, self, raider) >= (lockedTargetId === raider.id ? 0.7 : 1.0)) {
        baseDefense = true;
        defendBias = true;
        engageCandidate = raider;
      }
    }
    const standoffFight =
      updateStandoff(world, self, nearestVisEnemy, nearestVisEnemyDist, selfHpFrac) &&
      nearestVisEnemy !== null &&
      towers.unsafeTargetTower === null &&
      towers.exitTowerIds.size === 0 &&
      !isEmergencyTower;
    if (standoffFight && engageCandidate === null) engageCandidate = nearestVisEnemy;
    const ambushSpringMatch = ambushCtx?.springTargetId != null && engageCandidate?.id === ambushCtx.springTargetId;
    if (engageCandidate !== null) {
      const targetAdv =
        engageCandidate === nearestVisEnemy || engageCandidate === (candTarget ?? null)
          ? adv
          : computeTamLoHardAdvantage({
              self,
              world,
              visibleEnemies: advEnemies,
              target: engageCandidate,
              allowDiveStructureId: towers.diveStructId,
            });
      // 93b: Don't take a losing 1v1 duel into Thương Khách's 20s Kim Long Quyển (+2m range, +20% HP, x1.1 dmg, +15pp procs); stall/kite instead.
      const losingVsLongQuyen =
        isSpearInLongQuyen(engageCandidate) &&
        targetAdv.allyCount <= 1 &&
        targetAdv.advantage < 0.25 &&
        !homeTowerHold &&
        !isTeamFocusKill(world, self, engageCandidate) &&
        fighterRawEffHp(engageCandidate) > engageCandidate.maxHp * 0.25;
      if (losingVsLongQuyen) {
        hardRegime = 'objective';
        lockedTargetId = null;
        combatMoveMode = 'hold';
        awarenessDecision = 'space';
        awarenessReason = 'enemy_long_quyen_stall';
        return { adv: targetAdv, defendInfo, surviveThreat: null };
      }
      const alreadyLockedThis = hardRegime === 'engage' && lockedTargetId === engageCandidate.id;
      const canDive = towers.diveStructId !== null;
      const groupEngageReady =
        towers.unsafeTargetTower === null &&
        selfHpFrac >= 0.45 &&
        (baseFinish.commitAssault ||
          (targetAdv.group.allyN >= 2 &&
            (targetAdv.group.ratio >= 1.15 || targetAdv.group.allyN > targetAdv.group.enemyN)));
      if (alreadyLockedThis) {
        if (
          targetAdv.advantage > -0.10 ||
          (now < engageCommitUntil && (canDive || allyEngagedCommit || groupEngageReady)) ||
          ambushSpringMatch ||
          outnumberHold ||
          allyEngagedCommit ||
          baseDefense ||
          (homeTowerHold && isEnemyUnderOwnTower(world, engageCandidate, self.teamId)) ||
          isTeamFocusKill(world, self, engageCandidate)
        ) {
          awarenessDecision = 'fight';
          awarenessReason = ambushSpringMatch ? 'ambush_spring' : defendBias ? 'defend_structure' : allyEngagedCommit ? 'ally_engaged_commit' : 'engage_hold';
          return { adv: targetAdv, defendInfo, surviveThreat: null };
        }
        // Exit engage on advantage <= -0.10 (-0.25 handled by Priority 1)
        lockedTargetId = null;
      } else if (
        ambushSpringMatch ||
        targetAdv.advantage >=
          (allyEngagedCommit
            ? -0.25
            : defendBias || outnumberHold || standoffFight
              ? -0.1
              : groupEngageReady && now - lastSurviveExitTick >= TAM_LO_REENGAGE_COOLDOWN_TICKS
                ? 0.0
                : now - lastSurviveExitTick < TAM_LO_REENGAGE_COOLDOWN_TICKS
                  ? 0.25
                  : 0.1) ||
        canDive ||
        baseDefense ||
        // 21d: an enemy hero under our tower is the priority target while we hold the tower
        (homeTowerHold && isEnemyUnderOwnTower(world, engageCandidate, self.teamId)) ||
        // 21d: focus - the bots around it kill it within 2.5s
        isTeamFocusKill(world, self, engageCandidate)
      ) {
        hardRegime = 'engage';
        lockedTargetId = engageCandidate.id;
        engageCommitUntil = now + TAM_LO_ENGAGE_MIN_COMMIT_TICKS;
        combatMoveMode = 'hold';
        awarenessDecision = 'fight';
        awarenessReason = ambushSpringMatch ? 'ambush_spring' : defendBias ? 'defend_structure' : allyEngagedCommit ? 'ally_engaged_commit' : 'advantage_engage';
        return { adv: targetAdv, defendInfo, surviveThreat: null };
      }
    }

    // 3. Priority: MỤC TIÊU ('objective')
    // 19c Req 2: every visible enemy within 12m is explicitly accounted for (fight / keep distance / retreat)
    hardRegime = 'objective';
    lockedTargetId = null;
    combatMoveMode = 'hold';
    if (nearestVisEnemy !== null && nearestVisEnemyDist <= cfg.enemyAwarenessRadiusM) {
      awarenessDecision = 'space';
      awarenessReason =
        towers.unsafeTargetTower !== null
          ? 'enemy_under_tower_keep_distance'
          : now - lastSurviveExitTick < TAM_LO_REENGAGE_COOLDOWN_TICKS
            ? 'post_survive_keep_distance'
            : 'neutral_keep_distance';
    } else {
      awarenessDecision = 'none';
      awarenessReason = 'clear';
    }
    return { adv, defendInfo, surviveThreat: null };
  };

  /** 22b: an enemy hero seen now, or remembered in the last 3s, within 12m of `s`. */
  const enemyHeroNearTower = (world: World, self: FighterState, s: StructureState): boolean => {
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      if (isFighterActive(e) && hypot2(e.x - s.x, e.z - s.z) <= TAM_LO_SIEGE_HERO_RADIUS_M) return true;
    }
    for (const [id, rec] of lastSeenEnemies) {
      if (world.tick - rec.tick > TAM_LO_SIEGE_HERO_MEMORY_TICKS) continue;
      const f = findFighterFast(world.fighters, id);
      if (!f || !isFighterActive(f) || f.teamId === self.teamId) continue;
      if (hypot2(rec.x - s.x, rec.z - s.z) <= TAM_LO_SIEGE_HERO_RADIUS_M) return true;
    }
    return false;
  };

  /**
   * 22b siege: walk in and hit an enemy tower while our minions tank it (`isTamLoTowerSiegeOpen` + 3s hero memory).
   * Danger exits are immediate (tower aims at us / is about to, an enemy hero within 12m of it, HP < 35%); any other
   * enter / leave decision is held >= 36 ticks so the bot does not flicker at the ring edge.
   */
  const updateTowerSiege = (
    world: World,
    self: FighterState,
  ): { readonly mode: 'hit' | 'leave'; readonly s: StructureState } | null => {
    const now = world.tick;
    if (siegeStructId !== null) {
      const s = world.structures.find((st) => st.id === siegeStructId);
      if (!s || !isStructureActive(s)) {
        siegeStructId = null;
        siegeReason = 'siege_done';
        return null;
      }
      let danger = '';
      if (s.targetId === self.id) danger = 'siege_tower_on_me';
      else if (isTamLoTowerAboutToSwitch(world, s, self.teamId)) danger = 'siege_last_minion';
      else if (enemyHeroNearTower(world, self, s)) danger = 'siege_enemy_hero';
      else if (self.hp < TAM_LO_SIEGE_LEAVE_HP * self.maxHp) danger = 'siege_low_hp';
      else if (
        !(s.targetId === null && countAllyMinionsInStructureRange(world, s, self.teamId) >= 2) &&
        !isTowerRetargetGrace(world, self, s) &&
        !isTamLoTowerSiegeOpen(world, self, s, TAM_LO_SIEGE_LEAVE_HP) &&
        now - siegeSince >= TAM_LO_SIEGE_HOLD_TICKS
      ) {
        danger = 'siege_cover_gone';
      }
      if (danger === '') return { mode: 'hit', s };
      siegeReason = danger;
      siegeStructId = null;
      siegeExitTick = now;
      siegeExitStructId = s.id;
      // 101: driven off: not back at that tower for 4s, 8s when it happens again soon (it went in and out every second)
      const again = now - (siegeDrivenOff.get(s.id)?.tick ?? -1_000_000) < 12 * TAM_LO_TICKS_PER_REAL_SEC;
      siegeDrivenOff.set(s.id, { tick: now, until: now + (again ? 8 : 4) * TAM_LO_TICKS_PER_REAL_SEC });
      return { mode: 'leave', s };
    }
    // just left: walk out of that ring and stay out for the hold
    if (siegeExitStructId !== null && now - siegeExitTick < TAM_LO_SIEGE_HOLD_TICKS) {
      const s = world.structures.find((st) => st.id === siegeExitStructId);
      if (s && isStructureActive(s) && hypot2(self.x - s.x, self.z - s.z) <= towerDangerRadius(s) + 1.0) {
        return { mode: 'leave', s };
      }
      return null;
    }
    let best: StructureState | null = null;
    let bestD = TAM_LO_SIEGE_ENTER_SCAN_M;
    for (let i = 0; i < world.structures.length; i += 1) {
      const st = world.structures[i]!;
      if (st.teamId === self.teamId || st.structureKind !== 'tower' || !isStructureActive(st)) continue;
      if (now < (avoidTowerHoldUntil.get(st.id) ?? -1)) continue;
      if (now < (siegeDrivenOff.get(st.id)?.until ?? -1)) continue;
      const d = hypot2(st.x - self.x, st.z - self.z);
      if (d >= bestD) continue;
      if (isInEnemyCore(st.x, st.z, self.teamId) && st.tier === 'inner') {
        // inner towers are fine too; the base guard elsewhere still applies
      }
      if (!isTamLoTowerSiegeOpen(world, self, st, TAM_LO_SIEGE_ENTER_HP)) continue;
      if (isTamLoTowerAboutToSwitch(world, st, self.teamId) || enemyHeroNearTower(world, self, st)) continue;
      bestD = d;
      best = st;
    }
    if (best === null) return null;
    siegeStructId = best.id;
    siegeSince = now;
    siegeReason = 'siege_hit';
    return { mode: 'hit', s: best };
  };

  /** 22b: where to stand while hitting `s`: on our minions' side, never nearer the tower than our nearest minion. */
  const siegeStandPoint = (world: World, self: FighterState, s: StructureState, reach: number): TamLoPoint => {
    const ring = effectiveStructureAttackRadius(s);
    let cx = 0;
    let cz = 0;
    let n = 0;
    let nearest = Infinity;
    for (let i = 0; i < world.minions.length; i += 1) {
      const m = world.minions[i]!;
      if (m.teamId !== self.teamId || !isMinionActive(m)) continue;
      const d = hypot2(m.x - s.x, m.z - s.z);
      if (d > ring) continue;
      cx += m.x;
      cz += m.z;
      n += 1;
      nearest = Math.min(nearest, d);
    }
    let ux = self.x - s.x;
    let uz = self.z - s.z;
    if (n > 0) {
      ux = cx / n - s.x;
      uz = cz / n - s.z;
    }
    const ul = hypot2(ux, uz) || 1;
    const dist = Math.max(Math.min(reach - 0.3, Math.max(nearest, 0)), s.radius + TAM_LO_BODY_RADIUS + 0.3);
    const p = nearestTamLoWalkablePoint(s.x + (ux / ul) * dist, s.z + (uz / ul) * dist, TAM_LO_BODY_RADIUS);
    return { x: p.x, z: p.z };
  };

  const executeTowerSiege = (
    world: World,
    self: FighterState,
    cfg: TamLoLevelConfig,
    siege: { readonly mode: 'hit' | 'leave'; readonly s: StructureState },
  ): Command[] => {
    const s = siege.s;
    const cmds: Command[] = [];
    if (siege.mode === 'leave') {
      macroMode = 'lane';
      cachedTargetId = null;
      cachedDest = null;
      const home = TAM_LO_HOMES[self.teamId];
      let ux = self.x - s.x;
      let uz = self.z - s.z;
      if (hypot2(ux, uz) < 0.5) {
        ux = home.x - s.x;
        uz = home.z - s.z;
      }
      const ul = hypot2(ux, uz) || 1;
      const r = towerDangerRadius(s) + 2.0;
      const p = nearestTamLoWalkablePoint(s.x + (ux / ul) * r, s.z + (uz / ul) * r, TAM_LO_BODY_RADIUS);
      if (self.targetId === s.id) cmds.push({ actor: self.id, type: 'move', x: p.x, z: p.z });
      issueSafeMove(self, world, p.x, p.z, cmds, { suspectedBushes, avoidSuspectedBushes: true }, false, { bypassSafeNav: true });
      if (!cmds.some((c) => c.type === 'move')) cmds.push({ actor: self.id, type: 'move', x: p.x, z: p.z });
      return cmds;
    }
    macroMode = 'push';
    macroModeEnteredTick = world.tick;
    cachedTargetId = s.id;
    cachedAllowDiveStructId = s.id;
    cachedDest = { x: s.x, z: s.z };
    const dist = hypot2(s.x - self.x, s.z - self.z);
    let skillId: string;
    let effRange: number;
    if (cfg.skillOnAll) {
      const pick = pickTamLoDamageSkill(self, world, dist, { extraRadius: bossExtraRadius(s) });
      skillId = pick.skillId;
      effRange = pick.range;
    } else {
      skillId = pickStructureAttackSkill(self, dist, world);
      const sk = getSkillFor(self, skillId);
      effRange = (sk ? effectiveRange(self, sk, world.config.balance, world.config.mode) : 2.2) + bossExtraRadius(s);
    }
    const normalSk = getSkillFor(self, NORMAL_SKILL.id) ?? NORMAL_SKILL;
    const reach = effectiveRange(self, normalSk, world.config.balance, world.config.mode) + bossExtraRadius(s);
    const stand = siegeStandPoint(world, self, s, Math.max(reach, effRange));
    if (self.cast !== null) return cmds;
    if (dist <= effRange + 0.05) {
      if (self.targetId !== s.id) cmds.push({ actor: self.id, type: 'target', targetId: s.id, autoAttack: true });
      cmds.push({ actor: self.id, type: 'skill', skillId });
      return cmds;
    }
    if (hypot2(stand.x - self.x, stand.z - self.z) <= 1.2 || dist <= reach + 1.5) {
      // last step: let the sim's own chase close the gap to attack range (it walks around the tower body)
      if (self.targetId !== s.id || self.state !== 'chase') {
        cmds.push({ actor: self.id, type: 'target', targetId: s.id, autoAttack: true });
      }
      return cmds;
    }
    if (self.targetId !== s.id) cmds.push({ actor: self.id, type: 'target', targetId: s.id, autoAttack: false });
    const opts: TamLoClampOpts = { allowDiveStructureId: s.id, allowDiveByBurst: true, suspectedBushes, avoidSuspectedBushes: true };
    issueSafeMove(self, world, stand.x, stand.z, cmds, opts, false, { bypassSafeNav: true });
    maybeAddKinhCong(self, world, cmds, false, hypot2(stand.x - self.x, stand.z - self.z));
    return cmds;
  };

  /**
   * 21d post-fight push. Starts when >= 2 enemy heroes died within 12s (killed by our team) while >= 3 of us are alive
   * within 20m; runs until a dead enemy hero respawns within 8s, the group (allies within 20m) drops below 40% HP, or
   * 45s pass. Target: the nearest active enemy tower / nexus with >= 1 of our minions within its ring + 3m.
   */
  const updatePostFightPush = (world: World, self: FighterState): StructureState | null => {
    const now = world.tick;
    const enemyTeam: TeamId = self.teamId === 0 ? 1 : 0;
    let allies = 0;
    let groupHp = 0;
    let groupMax = 0;
    for (let i = 0; i < world.fighters.length; i += 1) {
      const f = world.fighters[i]!;
      if (f.teamId !== self.teamId || !isFighterActive(f)) continue;
      if (hypot2(f.x - self.x, f.z - self.z) > TAM_LO_PUSH_ALLY_RADIUS_M) continue;
      allies += 1;
      groupHp += f.hp;
      groupMax += f.maxHp;
    }
    if (pushModeSince < 0) {
      let kills = 0;
      for (let i = 0; i < recentHeroDeaths.length; i += 1) {
        const d = recentHeroDeaths[i]!;
        if (now - d.tick > TAM_LO_PUSH_KILL_WINDOW_TICKS) continue;
        const dead = findFighterFast(world.fighters, d.id);
        if (!dead || dead.teamId !== enemyTeam) continue;
        const killer = d.killerId !== null ? findFighterFast(world.fighters, d.killerId) : undefined;
        const ours =
          (killer !== undefined && killer.teamId === self.teamId) ||
          d.assists.some((a) => findFighterFast(world.fighters, a)?.teamId === self.teamId);
        if (ours) kills += 1;
      }
      if (kills >= TAM_LO_PUSH_MIN_KILLS && allies >= TAM_LO_PUSH_MIN_ALLIES) {
        pushModeSince = now;
        pushReason = 'push_after_kills';
        recentHeroDeaths.length = 0; // these kills are spent
      }
    }
    if (pushModeSince < 0) return null;
    let stop = '';
    if (now - pushModeSince > TAM_LO_PUSH_MAX_TICKS) stop = 'push_timeout';
    else if (groupMax > 0 && groupHp / groupMax < TAM_LO_PUSH_STOP_GROUP_HP) stop = 'push_group_hp';
    else {
      for (let i = 0; i < world.fighters.length; i += 1) {
        const f = world.fighters[i]!;
        if (f.teamId !== enemyTeam) continue;
        if ((f.state === 'dead' || f.state === 'respawnHidden') && f.respawnTicks <= TAM_LO_PUSH_STOP_RESPAWN_TICKS) {
          stop = 'push_enemy_respawn';
          break;
        }
      }
    }
    let best: StructureState | null = null;
    if (stop === '') {
      let bestD = Infinity;
      for (let i = 0; i < world.structures.length; i += 1) {
        const st = world.structures[i]!;
        if (st.teamId !== enemyTeam || !isStructureActive(st) || isStructureInvulnerable(world, st)) continue;
        if (st.structureKind !== 'tower' && st.structureKind !== 'nexus') continue;
        const reach = (st.attackRange > 0 ? effectiveStructureAttackRadius(st) : st.radius + 6) + 3.0;
        let mine = false;
        for (let j = 0; j < world.minions.length; j += 1) {
          const m = world.minions[j]!;
          if (m.teamId === self.teamId && isMinionActive(m) && hypot2(m.x - st.x, m.z - st.z) <= reach) {
            mine = true;
            break;
          }
        }
        if (!mine) continue;
        const d = hypot2(st.x - self.x, st.z - self.z);
        if (d < bestD) {
          bestD = d;
          best = st;
        }
      }
      if (best === null) return null; // keep the mode: the next wave may reach a structure
    }
    if (stop !== '') {
      pushModeSince = -1;
      pushReason = stop;
      return null;
    }
    return best;
  };

  /**
   * 21d: holding the home tower (enemy hero within 20m) the wave is farmed from inside the ring: moves past the ring
   * (- 0.5m) are pulled back onto it, and minion targets beyond ring + 1.5m are dropped.
   */
  const leashToOwnTower = (world: World, self: FighterState, cmds: Command[]): void => {
    let heroNear = false;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      if (isFighterActive(e) && hypot2(e.x - self.x, e.z - self.z) <= 20) {
        heroNear = true;
        break;
      }
    }
    if (!heroNear) return;
    let tower: StructureState | null = null;
    let bestD = Infinity;
    for (let i = 0; i < world.structures.length; i += 1) {
      const st = world.structures[i]!;
      if (st.teamId !== self.teamId || st.structureKind !== 'tower' || !isStructureActive(st) || st.attackRange <= 0) continue;
      const d = hypot2(self.x - st.x, self.z - st.z);
      if (d <= effectiveStructureAttackRadius(st) + TAM_LO_HOME_TOWER_HOLD_MARGIN_M && d < bestD) {
        bestD = d;
        tower = st;
      }
    }
    if (tower === null) return;
    const ring = effectiveStructureAttackRadius(tower);
    const t = tower;
    const pull = (x: number, z: number, inset: number): { x: number; z: number } => {
      const d = hypot2(x - t.x, z - t.z);
      if (d <= ring - 0.5) return { x, z };
      const k = (ring - inset) / Math.max(1e-6, d);
      const p = nearestTamLoWalkablePoint(t.x + (x - t.x) * k, t.z + (z - t.z) * k, TAM_LO_BODY_RADIUS);
      return { x: p.x, z: p.z };
    };
    // no micro-moves: a pulled move that lands within 0.6m of us is dropped (no stop / go flicker)
    for (let i = cmds.length - 1; i >= 0; i -= 1) {
      const c = cmds[i]!;
      if (c.type === 'move') {
        const p = pull(c.x, c.z, 1.0);
        if (hypot2(p.x - self.x, p.z - self.z) < 0.6) cmds.splice(i, 1);
        else cmds[i] = { ...c, x: p.x, z: p.z };
      } else if (c.type === 'target' && c.targetId !== null && c.targetId >= 200) {
        const m = world.minions.find((mm) => mm.id === c.targetId);
        if (m && hypot2(m.x - t.x, m.z - t.z) > ring + 1.5) cmds.splice(i, 1);
      }
    }
    if (cmds.some((c) => c.type === 'move' || c.type === 'skill' || c.type === 'recall')) return;
    if (bestD > ring + 0.5) {
      const p = pull(self.x, self.z, 1.5);
      cmds.push({ actor: self.id, type: 'move', x: p.x, z: p.z });
      return;
    }
    // still walking / chasing out of the ring on an older order -> one stop (then idle stays idle)
    const mt = self.moveTarget;
    const chasingOut =
      self.state === 'chase' &&
      self.targetId !== null &&
      (() => {
        const m = world.minions.find((mm) => mm.id === self.targetId);
        return m !== undefined && hypot2(m.x - t.x, m.z - t.z) > ring + 1.5;
      })();
    if ((self.state === 'move' && mt !== null && hypot2(mt.x - t.x, mt.z - t.z) > ring - 0.5) || chasingOut) {
      cmds.push({ actor: self.id, type: 'move', x: self.x, z: self.z });
    }
  };

  /** 29: visible enemy minions inside the defense zone of `s` (or hitting it). */
  const defenseZoneMinions = (s: StructureState, out: MinionState[]): MinionState[] => {
    out.length = 0;
    const zoneR = tamLoDefenseLeash(s) + TAM_LO_DEFENSE_ZONE_EXTRA_M;
    for (let i = 0; i < visibleMinionsScratch.length; i += 1) {
      const m = visibleMinionsScratch[i]!;
      if (m.targetId === s.id || hypot2(m.x - s.x, m.z - s.z) <= zoneR) out.push(m);
    }
    return out;
  };
  const defZoneScratch: MinionState[] = [];
  const defenseHasThreat = (s: StructureState): boolean => {
    if (defenseZoneMinions(s, defZoneScratch).length > 0) return true;
    const zoneR = tamLoDefenseLeash(s) + TAM_LO_DEFENSE_ZONE_EXTRA_M;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      if (e.targetId === s.id || hypot2(e.x - s.x, e.z - s.z) <= zoneR) return true;
    }
    return false;
  };
  const clearHardDefense = (): void => {
    defStructId = null;
    defAssigned = false;
    defSiteLatch.on = false;
    defSiteLatch.changedTick = -1e9;
    defMinionId = null;
    defTravelDest = null;
  };

  /**
   * 29: which allied structure this bot defends right now (or null). Sources, in order: the team plan assigned us
   * (DEFEND_LANE), a visible hero attacks a structure we were picked to defend (selectTowerDefenseAssignment), or we
   * stand at a structure that is threatened (evaluateTamLoStructureThreat - the planner's own test).
   * Commitment: a defense is kept while assigned, or while a threat was seen <= 1.5s ago and we are still at it;
   * switching to another structure needs >= 1s on the current one and is skipped while we are clearing a wave here
   * (except a nexus / barracks call that outranks a tower).
   */
  const updateHardDefense = (
    world: World,
    self: FighterState,
    teamPlan: TamLoTeamPlan | null,
    inAssignedPlan: boolean,
    defendInfo: VisibleEnemyStructAttack | null,
  ): StructureState | null => {
    const now = world.tick;
    let cand: StructureState | null = null;
    let candAssigned = false;
    let candReason = '';
    if (teamPlan !== null && inAssignedPlan && teamPlan.mode === 'DEFEND_LANE' && teamPlan.targetStructureId !== null) {
      const ps = world.structures.find((x) => x.id === teamPlan.targetStructureId && isStructureActive(x));
      if (ps) {
        cand = ps;
        candAssigned = true;
        candReason = 'plan';
      }
    }
    if (cand === null && defendInfo !== null && isStructureActive(defendInfo.structure) && defenseHasThreat(defendInfo.structure)) {
      cand = defendInfo.structure;
      candReason = 'attacked';
    }
    if (cand === null) {
      let bestD = Infinity;
      for (let i = 0; i < world.structures.length; i += 1) {
        const st = world.structures[i]!;
        if (st.teamId !== self.teamId || !isStructureActive(st)) continue;
        const d = hypot2(st.x - self.x, st.z - self.z);
        if (d > tamLoDefenseLeash(st) + TAM_LO_DEFENSE_ZONE_EXTRA_M || d >= bestD) continue;
        const threat = evaluateTamLoStructureThreat(
          world,
          st,
          visibleEnemiesScratch,
          visibleMinionsScratch,
          teamPlannerState?.structLastDamagedTick ?? null,
        );
        if (!threat.triggered) continue;
        bestD = d;
        cand = st;
        candReason = 'local';
      }
    }

    const cur = defStructId !== null ? world.structures.find((x) => x.id === defStructId && isStructureActive(x)) ?? null : null;
    if (cur !== null) {
      const leash = tamLoDefenseLeash(cur);
      if (defenseHasThreat(cur)) defLastThreatTick = now;
      const assignedHere = candAssigned && cand !== null && cand.id === cur.id;
      const threatAlive = now - defLastThreatTick <= TAM_LO_DEFENSE_THREAT_GRACE_TICKS;
      const atCur = hypot2(cur.x - self.x, cur.z - self.z) <= leash + TAM_LO_DEFENSE_SITE_EXIT_EXTRA_M + 3;
      const committed = now - defSinceTick < TAM_LO_DECISION_COMMIT_TICKS;
      const keep = assignedHere || (threatAlive && (atCur || (cand !== null && cand.id === cur.id) || committed));
      if (keep) {
        defAssigned = assignedHere;
        if (cand === null || cand.id === cur.id || committed) return cur;
        // another structure calls: move only for a plan / attacked call, and not while clearing a wave here unless the
        // call is the nexus / a barracks and we hold a tower
        const clearingHere = atCur && defenseZoneMinions(cur, defZoneScratch).length > 0;
        const outranks = cur.structureKind === 'tower' && cand.structureKind !== 'tower';
        if (candReason === 'local' || (clearingHere && !outranks)) return cur;
      }
    }
    if (cand === null) {
      if (defStructId !== null) clearHardDefense();
      return null;
    }
    if (cur === null || cand.id !== cur.id) {
      clearHardDefense();
      defStructId = cand.id;
      defSinceTick = now;
      defLastThreatTick = defenseHasThreat(cand) ? now : -1e9;
    }
    defAssigned = candAssigned;
    defReason = candReason;
    return cand;
  };

  /**
   * 29: defend structure `s`: walk to it (committed spot between it and the threat), then clear the wave from inside
   * its protected ring - one committed minion at a time (kept until dead / out of the zone + 1.5m / unseen), AoE when
   * >= 3 minions are bunched, never chasing out past the ring + 1m.
   */
  const executeHardDefense = (
    world: World,
    self: FighterState,
    s: StructureState,
    clampOpts: TamLoClampOpts,
  ): Command[] => {
    const now = world.tick;
    const leash = tamLoDefenseLeash(s);
    const zoneR = leash + TAM_LO_DEFENSE_ZONE_EXTRA_M;
    const dS = hypot2(s.x - self.x, s.z - self.z);
    updateTamLoDecisionLatch(defSiteLatch, {
      enter: dS <= leash,
      exit: dS > leash + TAM_LO_DEFENSE_SITE_EXIT_EXTRA_M,
      tick: now,
      minHoldTicks: Math.round(TAM_LO_DECISION_COMMIT_TICKS / 2),
    });
    macroMode = 'defend';
    macroModeEnteredTick = now;
    cachedTargetId = null;
    const threats = defenseZoneMinions(s, defZoneScratch);
    const cmds: Command[] = [];

    // aim point: the wave's centre, else the nearest visible enemy hero near the structure, else our own side
    let ax = 0;
    let az = 0;
    let an = 0;
    for (let i = 0; i < threats.length; i += 1) {
      ax += threats[i]!.x;
      az += threats[i]!.z;
      an += 1;
    }
    if (an === 0) {
      let bestD = 24.0;
      for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
        const e = visibleEnemiesScratch[i]!;
        const d = hypot2(e.x - s.x, e.z - s.z);
        if (d < bestD) {
          bestD = d;
          ax = e.x;
          az = e.z;
          an = 1;
        }
      }
    }
    const aimX = an > 0 ? ax / an : self.x;
    const aimZ = an > 0 ? az / an : self.z;
    const holdPoint = (): TamLoPoint => {
      const dx = aimX - s.x;
      const dz = aimZ - s.z;
      const dl = hypot2(dx, dz);
      const r = Math.min(Math.max(leash - 3.5, 3.0), Math.max(3.0, dl));
      const px = dl > 0.5 ? s.x + (dx / dl) * r : s.x + 3.0;
      const pz = dl > 0.5 ? s.z + (dz / dl) * r : s.z;
      const w = nearestTamLoWalkablePoint(px, pz, TAM_LO_BODY_RADIUS);
      return { x: w.x, z: w.z };
    };

    if (!defSiteLatch.on) {
      // travel: committed destination, refreshed at most once a second and only when it moved > 3m
      const fresh = holdPoint();
      if (
        defTravelDest === null ||
        (now - defTravelDestTick >= TAM_LO_DECISION_COMMIT_TICKS &&
          hypot2(fresh.x - defTravelDest.x, fresh.z - defTravelDest.z) > 3.0)
      ) {
        defTravelDest = fresh;
        defTravelDestTick = now;
      }
      cachedDest = defTravelDest;
      defMinionId = null;
      issueSafeMove(self, world, defTravelDest.x, defTravelDest.z, cmds, clampOpts);
      maybeAddKinhCong(self, world, cmds, true, hypot2(defTravelDest.x - self.x, defTravelDest.z - self.z));
      return cmds;
    }
    defTravelDest = null;

    // committed minion target
    let tgt: MinionState | null = null;
    if (defMinionId !== null) {
      for (let i = 0; i < visibleMinionsScratch.length; i += 1) {
        const m = visibleMinionsScratch[i]!;
        if (m.id !== defMinionId) continue;
        if (m.targetId === s.id || hypot2(m.x - s.x, m.z - s.z) <= zoneR + 1.5) tgt = m;
        break;
      }
    }
    const normalSk = getSkillFor(self, NORMAL_SKILL.id) ?? NORMAL_SKILL;
    const normalRange = effectiveRange(self, normalSk, world.config.balance, world.config.mode);
    if (tgt === null) {
      const normalDmg = estimateNormalDamageV2(self, { suyNhuocTicks: 0, poisonTicks: 0 }, world);
      let bestScore = Infinity;
      for (let i = 0; i < threats.length; i += 1) {
        const m = threats[i]!;
        const score =
          hypot2(m.x - self.x, m.z - self.z) -
          (m.minionKind === 'siege' ? 4 : m.minionKind === 'brute' ? 2 : 0) -
          (m.targetId === s.id ? 2 : 0) -
          (m.hp <= normalDmg ? 3 : 0);
        if (score < bestScore - 1e-6 || (Math.abs(score - bestScore) <= 1e-6 && tgt !== null && m.id < tgt.id)) {
          bestScore = score;
          tgt = m;
        }
      }
    }
    defMinionId = tgt?.id ?? null;
    if (tgt === null) {
      // no minion to clear: hold between the structure and the threat, inside the ring (deadband 2m)
      cachedDest = holdPoint();
      if (hypot2(cachedDest.x - self.x, cachedDest.z - self.z) > 2.0 && self.cast === null) {
        issueSafeMove(self, world, cachedDest.x, cachedDest.z, cmds, clampOpts);
      }
      return cmds;
    }
    cachedTargetId = null;
    cachedDest = { x: tgt.x, z: tgt.z };
    if (self.targetId !== tgt.id) cmds.push({ actor: self.id, type: 'target', targetId: tgt.id, autoAttack: false });
    if (self.cast !== null) return cmds;
    const d = hypot2(tgt.x - self.x, tgt.z - self.z);

    // AoE first: radius skills (poison / Suy Nhược) when >= 2 wave minions are inside the area (30: was 3), kept for
    // heroes when an enemy hero is within 12m
    let heroNear = false;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      if (hypot2(e.x - self.x, e.z - self.z) <= TAM_LO_SKILL_KEEP_CC_HERO_M) heroNear = true;
    }
    if (threats.length >= 2 && !heroNear) {
      const def = getCharacter(self.characterId, world.config.balance, world.config.mode);
      for (const sid of def.skills) {
        if (!sid || (self.cooldowns[sid] ?? 0) > 0 || (sid === 'baoDoc' && self.docTan < 1)) continue;
        const sk = getSkillFor(self, sid);
        const eff = sk?.effect;
        if (!sk || self.mp < sk.mpCost || (eff?.type !== 'poison' && eff?.type !== 'suyNhuoc')) continue;
        const cx = sk.selfAoE ? self.x : tgt.x;
        const cz = sk.selfAoE ? self.z : tgt.z;
        let near = 0;
        for (let i = 0; i < threats.length; i += 1) {
          if (hypot2(threats[i]!.x - cx, threats[i]!.z - cz) <= eff.radius) near += 1;
        }
        if (near >= 2 && (sk.selfAoE || d <= effectiveRange(self, sk, world.config.balance, world.config.mode))) {
          cmds.push({ actor: self.id, type: 'skill', skillId: sid });
          return cmds;
        }
      }
    }
    let cluster = 0;
    for (let i = 0; i < threats.length; i += 1) {
      const o = threats[i]!;
      if (o.id !== tgt.id && hypot2(o.x - tgt.x, o.z - tgt.z) <= 2.2) cluster += 1;
    }
    // 30: the best damage skill on every wave minion (the basic attack only last-hits / fills cooldowns; MP-costing
    // skills keep 25% MP except at the nexus / a barracks). Was: skills only with >= 3 minions in the zone.
    let pick = pickTamLoDamageSkill(self, world, Math.max(0, d - TAM_LO_SKILL_CHASE_SLACK_M), { clusterExtra: cluster, lastHitHp: tgt.hp });
    const pickSk = pick.skillId !== NORMAL_SKILL.id ? getSkillFor(self, pick.skillId) : undefined;
    if (pickSk && pickSk.mpCost > 0 && s.structureKind === 'tower' && self.mp < self.maxMp * TAM_LO_MINION_SKILL_MIN_MP_FRAC) {
      pick = { skillId: NORMAL_SKILL.id, range: normalRange };
    }
    const range = Math.max(normalRange, pick.range);
    // the sim's own chase covers the last metres to a zone minion: re-issuing walk commands against it made the bot
    // alternate "attack" / "step" every tick at the edge of its range (30: unless the chase runs another attack)
    if (self.state === 'chase' && self.targetId === tgt.id && self.chaseSkillId === normalSkillIdOfTamLo(self, pick.skillId)) return cmds;
    if (d <= range + 2.5) {
      cmds.push({ actor: self.id, type: 'skill', skillId: pick.skillId });
      return cmds;
    }
    // step to attack range, never past the ring + 1m
    const dl = d || 1;
    let px = tgt.x + ((self.x - tgt.x) / dl) * Math.max(0.4, normalRange - 0.25);
    let pz = tgt.z + ((self.z - tgt.z) / dl) * Math.max(0.4, normalRange - 0.25);
    const dps = hypot2(px - s.x, pz - s.z);
    if (dps > leash + 1.0) {
      px = s.x + ((px - s.x) / dps) * (leash + 1.0);
      pz = s.z + ((pz - s.z) / dps) * (leash + 1.0);
    }
    const before = cmds.length;
    issueSafeMove(self, world, px, pz, cmds, clampOpts);
    if (cmds.length === before && d <= range + 1.5) cmds.push({ actor: self.id, type: 'skill', skillId: pick.skillId });
    return cmds;
  };

  const nextCommandsHard = (world: World, self: FighterState, tier: TamLoDifficultyTier, cfg: TamLoLevelConfig): Command[] => {
    const now = world.tick;
    if (hardRegime !== 'engage' && self.state === 'move' && self.rootTicks === 0 && self.cast === null && self.recallTicks === 0) {
      if (stuckCheckTick < 0 || now - stuckCheckTick >= 30) {
        const moved = hypot2(self.x - stuckCheckX, self.z - stuckCheckZ);
        if (stuckCheckTick >= 0 && moved < 0.2) {
          stuckSign = stuckSign === 1 ? -1 : 1;
          stuckUntilTick = now + 14;
        }
        stuckCheckTick = now;
        stuckCheckX = self.x;
        stuckCheckZ = self.z;
      }
    } else {
      stuckCheckTick = now;
      stuckCheckX = self.x;
      stuckCheckZ = self.z;
    }

    updateVisibilityMemory(world, self);
    if (baseExit !== null && distToEnemyHome(self.x, self.z, self.teamId) > TAM_LO_ENEMY_BASE_LEAVE_RADIUS) baseExit = null;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      const prev = hardEnemyVel.get(e.id);
      const dt = prev ? Math.max(1, now - prev.tick) : 1;
      const rawVx = prev && dt <= 6 ? (e.x - prev.x) / dt : 0;
      const rawVz = prev && dt <= 6 ? (e.z - prev.z) / dt : 0;
      const vx = prev && dt <= 6 ? prev.vx * 0.5 + rawVx * 0.5 : 0;
      const vz = prev && dt <= 6 ? prev.vz * 0.5 + rawVz * 0.5 : 0;
      hardEnemyVel.set(e.id, { x: e.x, z: e.z, tick: now, vx, vz });
    }

    updateTeamRoles(world, self);
    if (cfg.teamMacroPlan) {
      teamPlannerState = evaluateTamLoTeamPlan({
        world,
        selfOrTeam: self,
        prevState: teamPlannerState,
        updateIntervalTicks: cfg.teamPlanUpdateTicks,
        minHoldTicks: cfg.teamPlanMinHoldTicks,
        allowAmbush: cfg.teamAmbush,
      });
    } else {
      teamPlannerState = null;
    }
    const teamPlan = cfg.teamMacroPlan ? (teamPlannerState?.plan ?? null) : null;
    // 31: an assignment that does not outscore the boss fight the bot is at right now is declined (near first)
    const declinedPlan = declinesPlanCall(world, self, teamPlan, teamPlan !== null && teamPlan.assignedIds.includes(self.id));
    const inAssignedPlan = teamPlan !== null && teamPlan.assignedIds.includes(self.id) && !declinedPlan;
    const isLaneCover = teamPlan?.laneCover?.fighterId === self.id;
    const ambushPlan = teamPlan?.mode === 'AMBUSH' ? (teamPlan.ambush ?? null) : null;
    const isAmbushBait = ambushPlan !== null && ambushPlan.baitId === self.id && !declinedPlan;
    const isAmbushAmbusher = ambushPlan !== null && ambushPlan.ambusherIds.includes(self.id) && !declinedPlan;
    const inActiveAmbush = isAmbushBait || isAmbushAmbusher;
    const ambushRoleTag = isAmbushBait ? 'b' : isAmbushAmbusher ? 'a' : '';
    const inCriticalTeamPlan =
      teamPlan !== null &&
      (isLaneCover ||
        (inAssignedPlan &&
          (teamPlan.mode === 'DEFEND_LANE' || teamPlan.mode === 'PUSH_TOWER' || teamPlan.mode === 'AMBUSH')));
    const nextPlanKey = teamPlan
      ? `${teamPlan.mode}:${teamPlan.lane ?? ''}:${teamPlan.targetStructureId ?? ''}:${ambushPlan?.stage ?? ''}:${ambushRoleTag}:${inAssignedPlan ? 1 : 0}:${isLaneCover ? 1 : 0}`
      : '';
    if (nextPlanKey !== prevPlanKey) {
      prevPlanKey = nextPlanKey;
      intentCommitUntil = -1;
      lastMacroEvalTick = -1000;
      if (inCriticalTeamPlan) {
        assistLane = null;
        roamAllyId = null;
        roamTargetLane = null;
        roamMiss = 0;
      }
    }

    const ownFountain = TAM_LO_FOUNTAINS[self.teamId];
    if (
      prevRecallTicks > 0 &&
      self.recallTicks === 0 &&
      lastRecallWasForShop &&
      !isFighterShopping(self, ownFountain)
    ) {
      shopper.resetRecallCooldown?.();
      lastRecallWasForShop = false;
    }
    // 22b: a recall that ended away from the fountain was cancelled here: no new recall until we moved >= 8m
    if (prevRecallTicks > 0 && self.recallTicks === 0 && hypot2(self.x - ownFountain.x, self.z - ownFountain.z) > TAM_LO_FOUNTAIN_RADIUS) {
      recallCancelPos = { x: self.x, z: self.z };
    }
    prevRecallTicks = self.recallTicks;

    if (prevSelfHp >= 0 && self.hp < prevSelfHp - 0.5) lastDamagedTick = now;
    prevSelfHp = self.hp;
    if (cfg.purposefulPlan) updateIdleTracking(world, self, cfg);

    const selfHpFrac = self.hp / Math.max(1, self.maxHp);
    if (healingToFull && self.hp >= self.maxHp) {
      healingToFull = false;
    }
    const avoidBushes = selfHpFrac < TAM_LO_BUSH_AVOID_HP_FRAC;
    const myRole: TamLoRole = assignedRole ?? 'mid';
    const baseLane: TamLoLaneId = myRole === 'roam' ? 'mid' : myRole;
    const elapsed = world.tamLo?.elapsedTicks ?? now;
    let activeLane: TamLoLaneId = baseLane;
    if (teamPlan !== null) {
      if (isLaneCover && teamPlan.laneCover) {
        activeLane = teamPlan.laneCover.lane;
      } else if (
        inAssignedPlan &&
        teamPlan.lane !== null &&
        (teamPlan.mode === 'DEFEND_LANE' || teamPlan.mode === 'PUSH_TOWER' || teamPlan.mode === 'GROUP_8MIN')
      ) {
        activeLane = teamPlan.lane;
      } else if (teamPlan.mode === 'SPLIT' && cfg.allyAssist && assistLane !== null) {
        if (now < assistLaneUntil) activeLane = assistLane;
        else assistLane = null;
      }
    } else {
      activeLane =
        cfg.groupPushAt8Min && elapsed >= TAM_LO_PRESSURE_START_TICKS
          ? pickTamLoWeakestEnemyLane(world, self.teamId === 0 ? 1 : 0)
          : baseLane;
      if (cfg.allyAssist && assistLane !== null) {
        if (now < assistLaneUntil) activeLane = assistLane;
        else assistLane = null;
      }
    }

    const { enemy: nearestVisEnemy, dist: nearestVisEnemyDist } = findNearestVisibleEnemyHero(self);

    // Maintain locked combat target if still active & visible (or remembered >= 4s in bush or fog)
    const selfNormalRange = effectiveRange(
      self,
      getSkillFor(self, NORMAL_SKILL.id) ?? NORMAL_SKILL,
      world.config.balance,
      world.config.mode,
    );
    const engageScanRange = Math.max(13.5, selfNormalRange + 3.0);
    let candTarget: FighterState | null = null;
    let vanishedTarget: VanishedTargetContext | null = null;

    if (lockedTargetId !== null) {
      const existing = findFighterFast(world.fighters, lockedTargetId);
      if (existing && isFighterActive(existing)) {
        if (
          isActorVisibleToTeam(world, existing, self.teamId) &&
          hypot2(existing.x - self.x, existing.z - self.z) <= Math.max(16.0, selfNormalRange + 4.5)
        ) {
          candTarget = existing;
        } else if (cfg.vanishPredictTicks > 0) {
          const mem = lastSeenEnemies.get(existing.id);
          const age = mem !== undefined ? now - mem.tick : Infinity;
          if (mem !== undefined && !mem.searched && age >= 0 && age <= cfg.vanishPredictTicks) {
            const pred = predictTamLoEnemyPosition(mem, now, cfg.vanishPredictTicks);
            const vBush = findVanishBush(mem) >= 0 ? findVanishBush(mem) : pred.bushIdx;
            if (hypot2(pred.x - self.x, pred.z - self.z) <= 22.0) {
              vanishedTarget = {
                id: existing.id,
                rec: mem,
                pred,
                bushIdx: vBush,
                fromHit: recentHitSources.has(existing.id),
              };
            } else {
              lockedTargetId = null;
            }
          } else {
            lockedTargetId = null;
          }
        } else {
          lockedTargetId = null;
        }
      } else {
        lockedTargetId = null;
      }
    }
    let ambushSpringTarget = false;
    if (inActiveAmbush && ambushPlan !== null && ambushPlan.stage === 'spring') {
      const ambTarget = findFighterFast(world.fighters, ambushPlan.targetId);
      if (ambTarget && isFighterActive(ambTarget) && isActorVisibleToTeam(world, ambTarget, self.teamId)) {
        candTarget = ambTarget;
        vanishedTarget = null;
        ambushSpringTarget = true;
      }
    }
    // 20b: continuous target scoring (every decision tick, not only when the old target dies or vanishes)
    if (lockedTargetId !== lockTrackId) {
      lockTrackId = lockedTargetId;
      lockTrackSince = now;
    }
    while (incomingDamageLog.length > 0 && now - incomingDamageLog[0]!.tick > TAM_LO_TARGET_DAMAGE_WINDOW_TICKS) {
      incomingDamageLog.shift();
    }
    // 93b: Keep latched dive target sticky while a coordinated group dive is running.
    if (towerGroupHold !== null && towerGroupHold.decision === 'dive') {
      const dtgt = findFighterFast(world.fighters, towerGroupHold.targetId);
      const dtw = world.structures.find((st) => st.id === towerGroupHold!.towerId);
      if (
        dtgt &&
        isFighterActive(dtgt) &&
        isActorVisibleToTeam(world, dtgt, self.teamId) &&
        dtw &&
        isStructureActive(dtw) &&
        hypot2(dtgt.x - dtw.x, dtgt.z - dtw.z) <= effectiveStructureAttackRadius(dtw) + 4.0
      ) {
        candTarget = dtgt;
        vanishedTarget = null;
        lockedTargetId = dtgt.id;
        ambushSpringTarget = true;
      }
    }
    if (!ambushSpringTarget) {
      const engagedId = hardRegime === 'engage' ? lockedTargetId : null;
      const review = reviewHardTarget(
        world,
        self,
        engagedId !== null ? candTarget : null,
        engagedId !== null && candTarget === null && vanishedTarget !== null ? vanishedTarget.id : null,
        selfNormalRange,
        engageScanRange,
      );
      if (review.switched) {
        targetSwitchCount += 1;
        candTarget = review.target;
        vanishedTarget = null;
        if (review.dropLock || review.target === null) {
          lockedTargetId = null;
        } else {
          // stays in GIAO TRANH on the new target (re-checked against the -10% exit bar in decideTamLoHardState)
          lockedTargetId = review.target.id;
          engageCommitUntil = Math.max(engageCommitUntil, now + TAM_LO_ENGAGE_MIN_COMMIT_TICKS);
        }
        lockTrackId = lockedTargetId;
        lockTrackSince = now;
      } else if (candTarget === null && vanishedTarget === null) {
        candTarget = review.target;
      }
    }
    if (candTarget === null && vanishedTarget === null) {
      if (candTarget === null) {
        const far = pickBestVisibleHeroTarget(self, world, cfg, 16.0);
        if (far !== null && (far.hp + far.shield) / Math.max(1, far.maxHp) <= 0.45) {
          candTarget = far;
        }
      }
    }
    if (candTarget === null && vanishedTarget === null && cfg.vanishPredictTicks > 0) {
      // Detect any nearby (<= 15m) enemy that just stepped into a bush or fog (even if not yet locked)
      let bestVanId = -1;
      let bestVanRec: LastSeenEnemyRecord | null = null;
      for (const [eid, rec] of lastSeenEnemies) {
        if (rec.searched || isVisibleNow(eid)) continue;
        const age = now - rec.tick;
        if (age < 1 || age > cfg.vanishPredictTicks) continue;
        const f = findFighterFast(world.fighters, eid);
        if (!f || !isFighterActive(f)) continue;
        const fromHit = recentHitSources.has(eid);
        const dVan = hypot2(rec.x - self.x, rec.z - self.z);
        if (!fromHit && dVan > 15.0) continue;
        if (bestVanRec === null || rec.tick > bestVanRec.tick || (rec.tick === bestVanRec.tick && eid < bestVanId)) {
          bestVanId = eid;
          bestVanRec = rec;
        }
      }
      if (bestVanRec !== null && bestVanId > 0) {
        const pred = predictTamLoEnemyPosition(bestVanRec, now, cfg.vanishPredictTicks);
        const vBush = findVanishBush(bestVanRec) >= 0 ? findVanishBush(bestVanRec) : pred.bushIdx;
        vanishedTarget = {
          id: bestVanId,
          rec: bestVanRec,
          pred,
          bushIdx: vBush,
          fromHit: recentHitSources.has(bestVanId),
        };
      }
    }

    const towers = assessEnemyTowersForHard(world, self, candTarget);
    cachedAllowDiveStructId = towers.diveStructId;

    // Recall channel guard
    if (self.recallTicks > 0) {
      const threatClose =
        nearestVisEnemy !== null &&
        (nearestVisEnemyDist <= TAM_LO_RECALL_CANCEL_ENEMY_M || // 22b: an enemy within 18m cancels the channel
          (nearestVisEnemyDist <= 14.0 && enemyClosingSpeedVsSelf(self, nearestVisEnemy) > 0.01));
      const towerThreat = towers.mustEscapeTower !== null;
      const hitWhileChanneling =
        cfg.safeRecall && now - lastDamagedTick < 12 && nearestVisEnemy !== null && nearestVisEnemyDist <= cfg.recallSafeEnemyRadius;
      if (threatClose || towerThreat || hitWhileChanneling) {
        hardRegime = 'survive';
        macroMode = 'disengage';
        surviveCommitUntil = Math.max(surviveCommitUntil, now + TAM_LO_SURVIVE_COMMIT_TICKS);
        recallCancelPos = { x: self.x, z: self.z };
        const abortDest = shouldWalkHomeInsteadOfRecall(world, self, cfg)
          ? ownFountain
          : nearestVisEnemyDist > 10.0
            ? hardSafeRecallPoint(world, self) // 22b: on to the next safe point
            : pickHardRetreatDestination(world, self, activeLane, { exitTowerIds: towers.exitTowerIds, suspectedBushes, avoidSuspectedBushes: true }, nearestVisEnemy);
        const cmds: Command[] = [];
        issueSafeMove(self, world, abortDest.x, abortDest.z, cmds, {
          exitTowerIds: towers.exitTowerIds,
          suspectedBushes,
          avoidSuspectedBushes: true,
        });
        return cmds;
      }
      return [];
    }

    const enemyIn12m = nearestVisEnemy !== null && nearestVisEnemyDist <= cfg.enemyAwarenessRadiusM;
    const isAmbushSeatedSetup =
      isAmbushAmbusher &&
      ambushPlan !== null &&
      ambushPlan.stage === 'setup' &&
      ambushPlan.spotBushId >= 0 &&
      getTamLoBushIndex(self.x, self.z) === ambushPlan.spotBushId;

    let clampOpts: TamLoClampOpts = {
      allowDiveStructureId: towers.diveStructId,
      allowDiveByBurst: towers.diveByBurst,
      allowRetargetGrace: towers.retargetGrace,
      exitTowerIds: towers.exitTowerIds.size > 0 ? towers.exitTowerIds : undefined,
      avoidEnemyCircles:
        towers.holdTowerZone !== null
          ? [{ x: towers.holdTowerZone.x, z: towers.holdTowerZone.z, r: towers.holdTowerZone.r }]
          : undefined,
      suspectedBushes,
      avoidSuspectedBushes: avoidBushes || now < ghostAvoidUntil,
      forbidAllBushes: enemyIn12m,
      allowedBushId: isAmbushSeatedSetup ? ambushPlan!.spotBushId : null,
    };
    // 21b: while fighting an enemy we can only see because we share its bush, combat moves stay inside that bush.
    let stayInBushIdx = -1;
    const clampPointFn = (x: number, z: number): { x: number; z: number } => {
      const p = clampSafeTamLoPoint(x, z, world, self.teamId, clampOpts);
      if (stayInBushIdx >= 0 && getTamLoBushIndex(p.x, p.z) !== stayInBushIdx) {
        return pointInsideBush(stayInBushIdx, p.x, p.z);
      }
      return p;
    };

    // 31: a group boss fight is finished before anything but HP < 20%, enemies outnumbering us or an urgent job elsewhere.
    {
      const commitCmds = runBossCommit(world, self, selfHpFrac, teamPlan, inAssignedPlan, clampOpts);
      if (commitCmds !== null) {
        hardRegime = 'objective';
        lockedTargetId = null;
        return commitCmds;
      }
    }
    // 28: finish an engaged camp before any retreat / recall / regime switch (HP >= 20%, no enemy hero closing in).
    // 29 / 31: a defense the team sent us to only pulls us out when it outscores the camp (urgent base defense always,
    // an outer tower only when close: "việc gần trước, việc xa sau").
    if (!(inAssignedPlan && teamPlan?.mode === 'DEFEND_LANE') || !campHoldYieldsToDefense(world, self, teamPlan, inAssignedPlan)) {
      const holdCmds = runCampHold(world, self, selfHpFrac, clampOpts);
      if (holdCmds !== null) {
        hardRegime = 'objective';
        lockedTargetId = null;
        return holdCmds;
      }
    }

    // Unified regime selection (Priority: SỐNG CÒN -> GIAO TRANH -> MỤC TIÊU)
    const { adv: hardDecisionAdv, defendInfo, surviveThreat } = decideTamLoHardState(
      world,
      self,
      cfg,
      selfHpFrac,
      nearestVisEnemy,
      nearestVisEnemyDist,
      candTarget,
      towers,
      {
        setupRole:
          ambushPlan?.stage === 'setup'
            ? isAmbushBait
              ? 'bait'
              : isAmbushAmbusher
                ? 'ambusher'
                : null
            : null,
        springTargetId: ambushPlan?.stage === 'spring' && inActiveAmbush ? ambushPlan.targetId : null,
        vanishedTarget,
      },
    );
    lastHardAdvantage = hardDecisionAdv.advantage;
    if (pokeCastActive && self.cast === null) {
      pokeCastActive = false;
      lastPokeCastEndTick = now;
    }

    /** 33b: quick ranged poke skill (duration <= maxDuration so we never self-root for 3.75s just to poke). */
    const pickRangedPokeSkill = (opp: FighterState, allowLongSkill: boolean, maxDuration = 100): string | null => {
      if (selfNormalRange < 5.0 || self.cast !== null) return null;
      const dOpp = hypot2(opp.x - self.x, opp.z - self.z);
      const def = getCharacter(self.characterId, world.config.balance, world.config.mode);
      let bestId: string | null = null;
      let bestDmg = -1;
      for (const sid of def.skills) {
        if (!sid || sid === 'kinhCong' || sid === 'bachPhongF2') continue;
        const sk = getSkillFor(self, sid);
        if (!sk || sk.instantBuff || sk.selfAoE || sk.aimSkill || sk.effect?.type === 'dash' || sk.hits.length === 0) continue;
        if ((self.cooldowns[sid] ?? 0) > 0 || self.mp < sk.mpCost) continue;
        if (!allowLongSkill && sk.duration > maxDuration) continue;
        const effR = effectiveRange(self, sk, world.config.balance, world.config.mode);
        if (dOpp > effR + 0.15) continue;
        const dmg = skillBaseTotal(sk, 0);
        if (dmg > bestDmg) {
          bestDmg = dmg;
          bestId = sid;
        }
      }
      if (bestId !== null) return bestId;
      if (dOpp > selfNormalRange + 0.15) return null;
      quickPokeTick = now;
      return NORMAL_SKILL.id;
    };

    const distToOwnFountain = hypot2(self.x - ownFountain.x, self.z - ownFountain.z);

    // 69: Do not cancel an in-progress non-kẹp or long-CD skill (>45% windup) by issuing a move command on a
    // non-emergency regime switch (e.g. survive_disadvantage or objective). Only tower aggro or critical HP interrupts it.
    if (self.cast !== null && !self.cast.committed && towers.mustEscapeTower === null && selfHpFrac > 0.25) {
      const activeCastSk = getSkillFor(self, self.cast.skillId);
      if (
        activeCastSk &&
        (!activeCastSk.canKep || activeCastSk.cooldown >= 180) &&
        self.cast.tick >= Math.floor(activeCastSk.commitTick * 0.45) &&
        hardRegime !== 'engage'
      ) {
        return [];
      }
    }

    // Execute 1: SỐNG CÒN ('survive')
    if (hardRegime === 'survive') {
      walkingHomeToShop = false;
      // 33b: ranged bot facing outnumbered / disadvantage at safe max range (outside melee reach & tower danger)
      // lands a quick poke shot and kites back right after (never when low HP, hit recently, or escaping a tower).
      if (selfNormalRange >= 5.0 && pokeCastActive && self.cast !== null) {
        const oppAtkR = nearestVisEnemy !== null ? enemyNavThreatRange(world, nearestVisEnemy) : 0;
        if (
          towers.mustEscapeTower === null &&
          selfHpFrac >= 0.45 &&
          (nearestVisEnemy === null || nearestVisEnemyDist > oppAtkR + 0.8)
        ) {
          macroMode = 'disengage';
          return [];
        }
        pokeCastActive = false;
      }
      // 33b: ranged bot facing solo disadvantage before engage at safe max range (outside melee reach & tower danger)
      // lands a quick poke shot and kites back right after (never mid-teamfight, low HP, hit recently, or escaping a tower).
      if (
        selfNormalRange >= 5.0 &&
        (awarenessReason === 'survive_disadvantage' || awarenessReason === 'survive_hold') &&
        !lastAllyEngagedCommit &&
        towers.mustEscapeTower === null &&
        selfHpFrac >= 0.55 &&
        nearestVisEnemy !== null &&
        self.cast === null &&
        now - lastDamagedTick > 24 &&
        now - lastPokeCastEndTick >= 24 &&
        now - lastRetreatPokeTick >= 48
      ) {
        const oppAtkR = enemyNavThreatRange(world, nearestVisEnemy);
        const minPokeDist = Math.max(oppAtkR + 2.4, selfNormalRange * 0.72);
        const allyNearFight = world.fighters.some(
          (a) => a.id !== self.id && a.teamId === self.teamId && isFighterActive(a) && hypot2(a.x - self.x, a.z - self.z) <= 12,
        );
        if (
          !allyNearFight &&
          oppAtkR < selfNormalRange - 1.5 &&
          nearestVisEnemyDist >= minPokeDist &&
          nearestVisEnemyDist <= selfNormalRange + 0.25 &&
          !pointBlockedByUnsafeEnemyTower(world, self, self.x, self.z, towers)
        ) {
          // Use a fast attack (<= 64 ticks) while retreating from disadvantage so chasing melees stay outside reach.
          const pokeSid = pickRangedPokeSkill(nearestVisEnemy, false, 64);
          if (pokeSid !== null) {
            lastRetreatPokeTick = now;
            pokeCastActive = true;
            macroMode = 'disengage';
            return [
              { actor: self.id, type: 'target', targetId: nearestVisEnemy.id, autoAttack: false },
              { actor: self.id, type: 'skill', skillId: pokeSid },
            ];
          }
        }
      }
      // Recall/walk-home is still "retreating" (no turning back), so the survive commit window does not block it;
      // only a nearby threat does.
      const chaserClosing =
        nearestVisEnemy !== null && nearestVisEnemyDist <= 26.0 && enemyClosingSpeedVsSelf(self, nearestVisEnemy) > 0.01;
      const inCommitOrThreat =
        towers.mustEscapeTower !== null ||
        nearestVisEnemyDist <= 18.0 ||
        chaserClosing ||
        rememberedEnemyNear(world, self, 20.0, Math.round(2.5 * TAM_LO_TICKS_PER_REAL_SEC)) ||
        surviveThreat !== null;
      // Optional guaranteed-lethal finish exception during retreat commit (only if safe from towers and instant kill)
      if (towers.mustEscapeTower === null && nearestVisEnemy !== null && nearestVisEnemyDist <= selfNormalRange + 2.0) {
        const effTargetHp = Math.max(0, nearestVisEnemy.hp) + Math.max(0, nearestVisEnemy.shield);
        const guaranteedDmg = estimateGuaranteedComboDamage(world, self, nearestVisEnemy);
        if (guaranteedDmg > 0 && effTargetHp <= guaranteedDmg && self.hp > self.maxHp * 0.12) {
          const obs = buildTamLoCombatObs(self, nearestVisEnemy, world);
          // the finisher only borrows the skill/target choice; movement stays with SỐNG CÒN
          const cmds = execCombat(obs, clampPointFn).filter((c) => c.type !== 'move');
          if (cmds.some((c) => c.type === 'skill')) {
            macroMode = 'disengage';
            return cmds;
          }
        }
      }

      if (distToOwnFountain <= TAM_LO_FOUNTAIN_RADIUS - 1.2) {
        macroMode = 'fountain_heal';
        const cmds: Command[] = [];
        if (distToOwnFountain > 3.5) {
          issueSafeMove(self, world, ownFountain.x, ownFountain.z, cmds, clampOpts);
        }
        return cmds;
      }

      if (!inCommitOrThreat && (selfHpFrac < cfg.retreatHpFrac || healingToFull)) {
        macroMode = 'retreat_recall';
        const nearestEnemyMinionDist = findNearestVisibleEnemyMinionDist(self);
        // 22b: walk to the safe point behind the nearest own tower, recall there
        let retreatDest = hardSafeRecallPoint(world, self);
        const surviveOpts: TamLoClampOpts = {
          exitTowerIds: towers.exitTowerIds,
          suspectedBushes,
          avoidSuspectedBushes: true,
          forbidAllBushes: enemyIn12m,
          allowedBushId: activeRetreatBushId >= 0 ? activeRetreatBushId : null,
        };
        if (shouldWalkHomeInsteadOfRecall(world, self, cfg)) {
          lastRecallWasForShop = false;
          const cmds: Command[] = [];
          issueSafeMove(self, world, ownFountain.x, ownFountain.z, cmds, surviveOpts);
          maybeAddKinhCong(self, world, cmds, nearestVisEnemyDist <= TAM_LO_RECALL_SAFE_ENEMY_RADIUS, 0);
          return cmds;
        }
        if (isSafeRecallSpot(world, self, cfg, nearestVisEnemyDist, nearestEnemyMinionDist, cfg.safeRecall ? retreatDest : null)) {
          lastRecallWasForShop = false;
          return [{ actor: self.id, type: 'recall' }];
        }
        if (cfg.safeRecall && hypot2(self.x - retreatDest.x, self.z - retreatDest.z) <= 3.5) {
          retreatDest = { x: ownFountain.x, z: ownFountain.z };
        }
        if (isSelfInEnemyBase(self)) {
          const cmds: Command[] = [];
          issueBaseExitMove(world, self, cmds);
          return cmds;
        }
        const cmds: Command[] = [];
        issueSafeMove(self, world, retreatDest.x, retreatDest.z, cmds, surviveOpts);
        maybeAddKinhCong(self, world, cmds, nearestVisEnemyDist <= TAM_LO_RECALL_SAFE_ENEMY_RADIUS, 0);
        return cmds;
      }

      macroMode = selfHpFrac < cfg.retreatHpFrac || healingToFull ? 'retreat_recall' : 'disengage';
      if (isSelfInEnemyBase(self)) {
        // Deep in the enemy base the lanes converge: leave by the committed exit route (least tower exposure).
        const cmds: Command[] = [];
        issueBaseExitMove(world, self, cmds);
        maybeAddKinhCong(self, world, cmds, true, 0);
        return cmds;
      }
      const escDest = towers.mustEscapeTower !== null || isTowerEscapeActive(world, self)
        ? towerEscapeDest(world, self, towers.exitTowerIds)
        : pickHardRetreatDestination(
            world,
            self,
            activeLane,
            { exitTowerIds: towers.exitTowerIds, suspectedBushes, avoidSuspectedBushes: true, forbidAllBushes: enemyIn12m },
            nearestVisEnemy ?? surviveThreat,
          );
      cachedDest = escDest;
      cachedTargetId = null;
      const cmds: Command[] = [];
      issueSafeMove(
        self,
        world,
        escDest.x,
        escDest.z,
        cmds,
        { exitTowerIds: towers.exitTowerIds, suspectedBushes, avoidSuspectedBushes: true, forbidAllBushes: enemyIn12m },
        true,
        { cfg, bypassSafeNav: towers.mustEscapeTower !== null || isTowerEscapeActive(world, self) },
      );
      maybeAddKinhCong(self, world, cmds, true, 0);
      return cmds;
    }

    // Execute 2: GIAO TRANH ('engage')
    if (hardRegime === 'engage' && lockedTargetId !== null) {
      const target = findFighterFast(world.fighters, lockedTargetId);
      if (target && isFighterActive(target) && isActorVisibleToTeam(world, target, self.teamId)) {
        // 93b: Non-tank follower in a group dive walks up to the rim while the tank steps in first (<= 20 ticks).
        if (towers.diveWaitOutside && towers.holdTowerZone !== null) {
          macroMode = 'fight';
          cachedTargetId = target.id;
          const hz = towers.holdTowerZone;
          const dx = self.x - hz.x;
          const dz = self.z - hz.z;
          const dl = hypot2(dx, dz) || 1;
          const waitR = hz.r + 0.35;
          const waitPt = nearestTamLoWalkablePoint(hz.x + (dx / dl) * waitR, hz.z + (dz / dl) * waitR, TAM_LO_BODY_RADIUS);
          cachedDest = waitPt;
          const cmds: Command[] = [];
          if (self.targetId !== target.id) cmds.push({ actor: self.id, type: 'target', targetId: target.id, autoAttack: false });
          if (hypot2(waitPt.x - self.x, waitPt.z - self.z) > 0.6) {
            issueSafeMove(self, world, waitPt.x, waitPt.z, cmds, clampOpts, true, { cfg, bypassSafeNav: true });
          }
          maybeAddKinhCong(self, world, cmds, true, hypot2(target.x - self.x, target.z - self.z));
          return cmds;
        }
        macroMode = 'fight';
        searchEnemyId = null;
        searchBushIdx = -1;
        searchInsideSince = -1;
        bushIdleSince = -1;
        // 21b: a target seen inside a bush (revealed, or we stepped in) may be fought in THAT bush - do not let the
        // 12m no-bush rule push us back out of the bush and lose sight again.
        const targetBush = getTamLoBushIndex(target.x, target.z);
        if (targetBush >= 0) {
          clampOpts = { ...clampOpts, allowedBushId: targetBush };
          if (getTamLoBushIndex(self.x, self.z) === targetBush && (target.revealTicks?.[self.teamId] ?? 0) <= 12) {
            stayInBushIdx = targetBush;
          }
        }
        cachedTargetId = target.id;
        cachedDest = null;
        const obs = buildTamLoCombatObs(self, target, world);
        const isAmbushSpring =
          ambushPlan !== null &&
          ambushPlan.stage === 'spring' &&
          inActiveAmbush &&
          target.id === ambushPlan.targetId;

        const managedPolicy: ManagedCombatPolicy = {
          pickKepMoveDest: () => pickHardKepMoveDest(world, self, target, clampOpts, activeLane),
          canCastGapCloser: (skillId) => {
            if (!isGapCloserAllowedForTarget(world, self, target)) return false;
            const sk = getSkillFor(self, skillId);
            if (!sk || (sk.minLevel !== undefined && self.level < sk.minLevel)) return false;
            const d = hypot2(target.x - self.x, target.z - self.z);
            const dirX = d > 0.1 ? (target.x - self.x) / d : 0;
            const dirZ = d > 0.1 ? (target.z - self.z) / d : 0;
            const dashDist = skillId === THIEN_MA_QUANG_HUYET_SKILL.id ? d : Math.min(d, sk.range);
            const endX = self.x + dirX * dashDist;
            const endZ = self.z + dirZ * dashDist;
            const clampedEnd = clampSafeTamLoPoint(endX, endZ, world, self.teamId, clampOpts);
            if (hypot2(clampedEnd.x - endX, clampedEnd.z - endZ) > 0.65) return false;
            // 97: sheltering at the own tower: never dash out of its ring
            if (homeLeash !== null && hypot2(clampedEnd.x - homeLeash.x, clampedEnd.z - homeLeash.z) > homeLeash.r) return false;
            // 20b: never dash right past another (non-target) enemy
            for (let ei = 0; ei < visibleEnemiesScratch.length; ei += 1) {
              const e = visibleEnemiesScratch[ei]!;
              if (e.id === target.id || !isFighterActive(e)) continue;
              if (hypot2(e.x - self.x, e.z - self.z) <= TAM_LO_NON_TARGET_AVOID_RADIUS) continue;
              if (
                segmentHitsCircle(self.x, self.z, clampedEnd.x, clampedEnd.z, e.x, e.z, TAM_LO_NON_TARGET_AVOID_RADIUS).hit
              ) {
                return false;
              }
            }
            return isTamLoNavSegmentClear(self.x, self.z, clampedEnd.x, clampedEnd.z);
          },
          pickSpacingMoveDest: (curObs) => pickHardSpacingMoveDest(curObs, world, self, target, clampOpts, activeLane),
          shouldHoldCastForSpacing: (curObs) => {
            if (stayInBushIdx >= 0) return false; // 21b: shoot while the shared bush gives sight
            const selfR = effectiveRange(self, getSkillFor(self, NORMAL_SKILL.id) ?? NORMAL_SKILL, world.config.balance, world.config.mode);
            if (selfR < 5.0) return false;
            const oppHpFrac = curObs.opponent.hp / Math.max(1, curObs.opponent.maxHp);
            if (oppHpFrac <= 0.22) return false; // finishing shot beats spacing
            const spacing = updateRangedSpacingMode(world, self, target, selfR);
            // 30: 'approach' only closes in on a target out of reach. Inside it the shot locks on: a ranged bot used to
            // follow a retreating hero at 8.2m (range 8.25) for seconds without ever shooting.
            if (spacing === 'approach') return hypot2(target.x - self.x, target.z - self.z) > selfR + 0.6;
            return spacing !== 'hold';
          },
          shouldAbortCastForSafety: (curObs) => {
            if (towers.mustEscapeTower !== null) return 'urgent';
            const selfR = effectiveRange(self, getSkillFor(self, NORMAL_SKILL.id) ?? NORMAL_SKILL, world.config.balance, world.config.mode);
            const d = hypot2(target.x - self.x, target.z - self.z);
            if (target.cast !== null && !target.cast.committed && target.cast.targetId === self.id) {
              const oppSk = getSkillFor(target, target.cast.skillId);
              if (oppSk && isHeavyWindupSkill(oppSk.id)) {
                const threatR = oppSk.id === 'baoDoc' ? 2.8 : effectiveRange(target, oppSk, world.config.balance, world.config.mode);
                if (selfR >= 5.0 && d < threatR + 1.5) return 'urgent';
                if (oppSk.id === 'baoDoc' && d < 2.6) return 'urgent';
              }
            }
            if (selfR >= 5.0) {
              // Always abort cleanly at kẹp window when kiting (never pre-window whiff that loses banked stacks).
              // 101: the same "finishing shot beats spacing" as above, else the shot is ordered and dropped by turns
              if (curObs.opponent.hp / Math.max(1, curObs.opponent.maxHp) <= 0.22) return 'none';
              return updateRangedSpacingMode(world, self, target, selfR) === 'kite' && d < selfR * 0.93 ? 'kite' : 'none';
            }
            if (self.characterId === 'thietThuong' && combatMoveMode === 'kite' && d < 2.9) return 'kite';
            return 'none';
          },
          shouldAvoidLongCommit: () => {
            const selfR = effectiveRange(self, getSkillFor(self, NORMAL_SKILL.id) ?? NORMAL_SKILL, world.config.balance, world.config.mode);
            const targetR = getCharacter(target.characterId, world.config.balance, world.config.mode).attackRange ?? 2.2;
            const d = hypot2(target.x - self.x, target.z - self.z);
            const closing = enemyClosingSpeedVsSelf(self, target);
            // 33b: if an ally is already frontlining/fighting the target, or melee is already on top of us / we hold our
            // own tower (kiting cannot shake it), commit instead of kẹp-cancelling forever.
            const allyFrontlining =
              target.targetId !== self.id &&
              world.fighters.some(
                (a) => a.id !== self.id && a.teamId === self.teamId && isFighterActive(a) && hypot2(a.x - target.x, a.z - target.z) <= Math.max(4.5, d - 1.0),
              );
            if (allyFrontlining || lastAllyEngagedCommit || lastHomeTowerHold || d < Math.min(3.0, selfR * 0.35)) return false;
            // Ranged vs close melee: don't self-root for 2s on a non-lethal skill while melee can walk onto our face.
            const bankCount = self.kepBank?.count ?? 0;
            const oppLowOrKillable = target.hp <= 520 || target.hp / Math.max(1, target.maxHp) <= 0.35;
            return (
              (selfR >= 5.0 &&
                targetR <= 3.5 &&
                d < selfR * 0.97 &&
                !oppLowOrKillable &&
                (bankCount < 4 || closing > 0.015 || target.hp > 520)) ||
              towers.diveByBurst
            );
          },
          preferImmediateRelease: () => {
            const selfR = effectiveRange(self, getSkillFor(self, NORMAL_SKILL.id) ?? NORMAL_SKILL, world.config.balance, world.config.mode);
            const targetR = getCharacter(target.characterId, world.config.balance, world.config.mode).attackRange ?? 2.2;
            const d = hypot2(target.x - self.x, target.z - self.z);
            const closing = enemyClosingSpeedVsSelf(self, target);
            // 33b: join ally fights immediately without empty kẹp feints; ranged bots poke cleanly only when safe
            // (not against a melee actively closing straight onto us in a 1v1 duel). After Đại phu lands Suy Nhược,
            // follow through with Thần Chưởng instead of endlessly kẹp-cancelling.
            if (lastAllyEngagedCommit || isTeamFocusKill(world, self, target)) return true;
            if (self.characterId === 'daiPhu' && target.suyNhuocTicks > 0 && d <= selfR + 0.15) return true;
            if (selfR >= 5.0 && targetR <= 3.5 && closing <= 0.015 && d >= Math.max(targetR + 2.4, selfR * 0.85)) return true;
            return false;
          },
          ambushBurstActive: isAmbushSpring,
          shouldHoldOpeningHit: () => {
            if (!isAmbushSpring || !isAmbushBait || ambushPlan === null) return false;
            const springAge = now - ambushPlan.springTick;
            if (springAge < 0 || springAge >= 22) return false;
            if (target.hp / Math.max(1, target.maxHp) <= 0.20) return false;
            for (let ai = 0; ai < ambushPlan.ambusherIds.length; ai += 1) {
              const amb = findFighterFast(world.fighters, ambushPlan.ambusherIds[ai]!);
              if (!amb || !isFighterActive(amb)) continue;
              const ambDef = getCharacter(amb.characterId, world.config.balance, world.config.mode);
              const hasLuot = amb.characterId === 'quyenSu' && (amb.cooldowns.luot ?? 0) === 0;
              const hasLuotNinja = amb.characterId === 'ninja' && (amb.cooldowns.luotNinja ?? 0) === 0;
              const reach = hasLuot ? 7.8 : hasLuotNinja ? 6.8 : Math.max(2.6, ambDef.attackRange ?? 2.2);
              if (hypot2(amb.x - target.x, amb.z - target.z) > reach) {
                return true;
              }
            }
            return false;
          },
        };

        // 69: When target is on the other side of a wall and outside direct attack reach, path around the wall
        // via A* instead of jittering straight into the wall inside execCombat.
        const wallBetween = !isTamLoNavSegmentClear(self.x, self.z, target.x, target.z);
        const rawTargetDist = hypot2(target.x - self.x, target.z - self.z);
        if (wallBetween && rawTargetDist > selfNormalRange + 0.1) {
          const navPts = tamLoNavPolyline(self.x, self.z, target.x, target.z, world.structures);
          let navLen = 0;
          let px = self.x;
          let pz = self.z;
          for (let ni = 0; ni < navPts.length; ni += 1) {
            const np = navPts[ni]!;
            navLen += hypot2(np.x - px, np.z - pz);
            px = np.x;
            pz = np.z;
          }
          const navStep = pointAlongNavRoute(world, self, target.x, target.z, 12);
          if (navStep !== null && navLen > rawTargetDist + 1.5 && navLen <= 38.0) {
            const cmds: Command[] = [];
            if (self.targetId !== target.id) {
              cmds.push({ actor: self.id, type: 'target', targetId: target.id, autoAttack: false });
            }
            issueSafeMove(self, world, navStep.x, navStep.z, cmds, clampOpts, true, { cfg, bypassHopDeadband: true });
            maybeAddKinhCong(self, world, cmds, true, navLen);
            return cmds;
          }
        }

        const cmds = execCombat(obs, clampPointFn, managedPolicy);
        for (let i = 0; i < cmds.length; i += 1) {
          const c = cmds[i]!;
          if (c.type === 'move') {
            let moveX = c.x;
            let moveZ = c.z;
            if (hypot2(moveX - self.x, moveZ - self.z) >= 2.5 && !isTamLoNavSegmentClear(self.x, self.z, moveX, moveZ)) {
              const navStep = pointAlongNavRoute(world, self, moveX, moveZ, 10);
              if (navStep !== null) {
                moveX = navStep.x;
                moveZ = navStep.z;
              }
            }
            const clamped = clampPointFn(moveX, moveZ);
            cmds[i] = { actor: self.id, type: 'move', x: clamped.x, z: clamped.z };
            recordHeading(self, clamped.x, clamped.z);
          } else if (c.type === 'skill' && GAP_CLOSER_SKILLS.has(c.skillId) && !managedPolicy.canCastGapCloser(c.skillId, obs)) {
            const safeMove = pickHardSpacingMoveDest(obs, world, self, target, clampOpts, activeLane);
            if (safeMove) {
              cmds[i] = { actor: self.id, type: 'move', x: safeMove.x, z: safeMove.z };
            } else {
              cmds.splice(i, 1);
              i -= 1;
            }
          }
        }
        const tDist = hypot2(target.x - self.x, target.z - self.z);
        maybeAddKinhCong(self, world, cmds, isAmbushSpring || combatMoveMode === 'kite' || towers.diveByBurst, target.hp <= 380 || isAmbushSpring ? tDist : 0);
        return cmds;
      }
      if (vanishedTarget !== null && vanishedTarget.id === lockedTargetId) {
        if (vanishedTarget.bushIdx >= 0) {
          macroMode = 'search_bush';
          cachedTargetId = vanishedTarget.id;
          searchEnemyId = vanishedTarget.id;
          searchBushIdx = vanishedTarget.bushIdx;
          const bi = vanishedTarget.bushIdx;
          const rec = vanishedTarget.rec;
          // 21b: one chase window per vanish (a re-seen / re-vanished enemy gets a fresh record tick).
          const chaseKey = vanishedTarget.id * 1_000_000 + rec.tick;
          if (chaseKey !== bushChaseKey) {
            bushChaseKey = chaseKey;
            bushChaseStart = -1;
            bushChaseDone = false;
            bushIdleSince = -1;
          }
          const vanishAge = now - rec.tick;
          const dLastSeen = hypot2(rec.x - self.x, rec.z - self.z);
          const hitRec = recentHitSources.get(vanishedTarget.id);
          const hitFromBush = hitRec !== undefined && now - hitRec.tick <= TAM_LO_RECENT_ATTACKER_TICKS;
          // GIAO TRANH with an edge: healthy and not behind on the (memory-inclusive) advantage.
          const advantaged = selfHpFrac >= 0.45 && lastHardAdvantage >= 0;
          // A fresh hit from inside the bush re-opens the window (hit from the bush with the edge -> go in and answer).
          if (hitFromBush && hitRec !== undefined && hitRec.tick > bushChaseLastHitTick) {
            bushChaseLastHitTick = hitRec.tick;
            if (bushChaseDone || bushChaseStart >= 0) {
              bushChaseDone = false;
              bushChaseStart = -1;
            }
          }
          if (
            bushChaseStart < 0 &&
            !bushChaseDone &&
            advantaged &&
            ((dLastSeen <= TAM_LO_BUSH_CHASE_RADIUS_M && vanishAge <= TAM_LO_BUSH_CHASE_TICKS) || hitFromBush)
          ) {
            bushChaseStart = now;
            bushChaseInsideSince = -1;
            bushGuardFlip = 0;
          }
          if (bushChaseStart >= 0 && (now - bushChaseStart >= TAM_LO_BUSH_CHASE_TICKS || !advantaged)) {
            bushChaseStart = -1;
            bushChaseDone = true;
          }
          const inTargetBush = getTamLoBushIndex(self.x, self.z) === bi;
          // Inside the bush the whole bush is visible: after one vision refresh (15 ticks) with no sight of it, the enemy
          // has left this bush -> stop searching inside, guard the exit / move on.
          if (bushChaseStart >= 0 && inTargetBush) {
            if (bushChaseInsideSince < 0) bushChaseInsideSince = now;
            if (now - bushChaseInsideSince >= TAM_LO_BUSH_CHASE_INSIDE_TICKS) {
              bushChaseStart = -1;
              bushChaseDone = true;
            }
          } else {
            bushChaseInsideSince = -1;
          }
          const entering = bushChaseStart >= 0;

          // Never stand still at the rim: no progress for 18 ticks -> entering gives up (stuck) / the guard swings on.
          if (self.cast === null) {
            if (bushIdleSince < 0 || hypot2(self.x - bushIdleX, self.z - bushIdleZ) > 0.35) {
              bushIdleSince = now;
              bushIdleX = self.x;
              bushIdleZ = self.z;
            } else if (now - bushIdleSince >= TAM_LO_BUSH_EDGE_IDLE_TICKS) {
              if (entering) {
                bushChaseStart = -1;
                bushChaseDone = true;
              } else {
                bushGuardFlip += 1;
                bushGuardFlipTick = now;
              }
              bushIdleSince = now;
            }
          } else {
            bushIdleSince = -1;
          }

          const cmds: Command[] = [];
          if (bushChaseStart >= 0) {
            // ENTER: last seen point inside the bush (or the nearest inside point along the enemy's heading),
            // then sweep toward the predicted spot / the other bush lobes until the vision refresh shows it.
            const entry = pickBushChaseEntryPoint(bi, rec, vanishedTarget.pred, inTargetBush, bushGuardFlip);
            if (inTargetBush && hypot2(entry.x - self.x, entry.z - self.z) <= 0.8) {
              bushGuardFlip += 1;
            }
            cachedDest = entry;
            issueSafeMove(
              self,
              world,
              entry.x,
              entry.z,
              cmds,
              { ...clampOpts, allowedBushId: bi, forbidAllBushes: true, avoidSuspectedBushes: false },
              true,
              { cfg, bypassSafeNav: true },
            );
            awarenessReason = 'bush_chase_enter';
            return cmds;
          }

          // GUARD (window used up / not advantaged enough to step in): watch the escape exit while moving along the rim.
          if (bushGuardFlipTick < 0 || now - bushGuardFlipTick >= 40) {
            bushGuardFlip += 1;
            bushGuardFlipTick = now;
          }
          const swing = [0, 0.7, 0, -0.7][bushGuardFlip & 3]!;
          const guard = pickBushExitGuardDest(
            world,
            self,
            bi,
            vanishedTarget.pred,
            enemyIn12m,
            selfNormalRange,
            selfHpFrac,
            activeLane,
            true,
            swing,
          );
          cachedDest = { x: guard.x, z: guard.z };
          const dGuard = hypot2(guard.x - self.x, guard.z - self.z);
          if (dGuard <= 0.75) {
            bushGuardFlip += 1;
            bushGuardFlipTick = now;
          }
          awarenessReason = 'bush_chase_guard';
          if (self.cast === null && dGuard <= 5.5) {
            const def = getCharacter(self.characterId, world.config.balance, world.config.mode);
            for (const sid of def.skills) {
              if (!sid || (self.cooldowns[sid] ?? 0) > 0) continue;
              const sk = getSkillFor(self, sid);
              if (sk && sk.selfAoE && sid !== THIEN_LOI_SKILL.id && !sk.aimSkill && self.mp >= sk.mpCost && hypot2(rec.x - self.x, rec.z - self.z) <= sk.range) {
                cmds.push({ actor: self.id, type: 'skill', skillId: sid });
                return cmds;
              }
            }
          }
          if (dGuard > 0.3) {
            issueSafeMove(
              self,
              world,
              guard.x,
              guard.z,
              cmds,
              { ...clampOpts, allowedBushId: null, forbidAllBushes: true, avoidSuspectedBushes: false },
              true,
              { cfg, bypassSafeNav: dGuard <= 22.0 },
            );
            maybeAddKinhCong(self, world, cmds, false, dGuard);
          }
          return cmds;
        }
        macroMode = 'fight';
        cachedTargetId = vanishedTarget.id;
        cachedDest = vanishedTarget.pred;
        const cmds: Command[] = [];
        const predDist = hypot2(vanishedTarget.pred.x - self.x, vanishedTarget.pred.z - self.z);
        if (predDist > 0.8) {
          issueSafeMove(self, world, vanishedTarget.pred.x, vanishedTarget.pred.z, cmds, clampOpts);
          maybeAddKinhCong(self, world, cmds, false, predDist);
        }
        return cmds;
      }
      hardRegime = 'objective';
      lockedTargetId = null;
    }

    // Execute 3: MỤC TIÊU ('objective')
    // Build enemy keepout circles for safe MỤC TIÊU travel (steer around enemies we didn't choose to fight)
    const navThreatsForObj = collectNavEnemyThreats(world, cfg);
    // 93b: Also keep `exitTowerIds` out of clamp circles with a small pad when not diving, so waypoints never dip across exitRadius.
    const objAvoidCircles: TamLoAvoidCircle[] = [];
    if (activeHoldTowerZone !== null) {
      objAvoidCircles.push({ x: activeHoldTowerZone.x, z: activeHoldTowerZone.z, r: activeHoldTowerZone.r });
    }
    if (towers.diveStructId === null) {
      for (const tid of towers.exitTowerIds) {
        const ts = world.structures.find((st) => st.id === tid);
        if (ts && isStructureActive(ts) && !isEnemyTowerSafeToEnter(world, ts, self.teamId)) {
          objAvoidCircles.push({ x: ts.x, z: ts.z, r: towerExitRadius(ts) + 0.5 });
        }
      }
    }
    for (let ti = 0; ti < navThreatsForObj.length; ti += 1) {
      const th = navThreatsForObj[ti]!;
      objAvoidCircles.push({ x: th.x, z: th.z, r: th.range + 2.8 });
    }
    const objectiveClampOpts: TamLoClampOpts = {
      ...clampOpts,
      avoidEnemyCircles: objAvoidCircles.length > 0 ? objAvoidCircles : undefined,
    };
    // 18d: called back to defend the own base (barracks / nexus / inner tower): when walking there would take longer
    // than a recall plus the walk from the fountain, recall now (if the spot is safe). Outranks push/farm/jungle.
    if (teamPlan !== null && inAssignedPlan && teamPlan.mode === 'DEFEND_LANE' && teamPlan.targetStructureId !== null && self.cast === null) {
      const defStruct = world.structures.find((s) => s.id === teamPlan.targetStructureId && isStructureActive(s));
      if (defStruct && (defStruct.structureKind !== 'tower' || defStruct.tier === 'inner')) {
        const speedPerRealSec =
          ((self.moveSpeed * tamLoItemSpeedMult(world, self)) / Math.max(1, world.config.tickRate)) * TAM_LO_TICKS_PER_REAL_SEC;
        const walkSec = hypot2(defStruct.x - self.x, defStruct.z - self.z) / Math.max(0.1, speedPerRealSec);
        const viaRecallSec =
          TAM_LO_RECALL_REAL_SEC + hypot2(defStruct.x - ownFountain.x, defStruct.z - ownFountain.z) / Math.max(0.1, speedPerRealSec);
        if (
          walkSec > viaRecallSec + 2.0 &&
          isSafeRecallSpot(world, self, cfg, nearestVisEnemyDist, findNearestVisibleEnemyMinionDist(self), null)
        ) {
          macroMode = 'defend';
          lastRecallWasForShop = false;
          return [{ actor: self.id, type: 'recall' }];
        }
      }
    }
    // In the enemy base a bot stays only to hit a structure it may hit right now (vulnerable, safe / minion-covered),
    // healthy and not just after dropping a chase; otherwise it leaves by the committed exit route.
    const objBarracksInfo = analyzeEnemyBarracksState(world, self.teamId);
    const objBaseFinish = evaluateBaseFinishOpportunity(world, self, visibleEnemiesScratch, objBarracksInfo);
    const objCombatStandoff = detectLocalCombatStandoff(world, self, visibleEnemiesScratch);
    if (isSelfInEnemyBase(self)) {
      const pushPlanned = teamPlan !== null && inAssignedPlan && teamPlan.mode === 'PUSH_TOWER';
      const pushableHere = findPushableEnemyStructure(world, self, activeLane);
      const allyPushingHere =
        pushableHere !== null &&
        world.fighters.some(
          (a) =>
            a.id !== self.id &&
            a.teamId === self.teamId &&
            isFighterActive(a) &&
            hypot2(a.x - pushableHere.x, a.z - pushableHere.z) <= 14.0 &&
            (a.targetId === pushableHere.id || a.cast?.targetId === pushableHere.id),
        );
      const minStayHp = siegeStructId !== null ? TAM_LO_SIEGE_LEAVE_HP : objBaseFinish.commitAssault ? 0.42 : 0.5;
      const mayStay =
        selfHpFrac >= minStayHp &&
        now - chaseDropTick > 4 * TAM_LO_TICKS_PER_REAL_SEC &&
        towers.pullBackTower === null &&
        towers.mustEscapeTower === null &&
        !(inAssignedPlan && teamPlan?.mode === 'DEFEND_LANE') &&
        // 101: also while hitting a tower our wave holds (its ring reaches outside the base: in and out every second before)
        (pushPlanned || pushableHere !== null || allyPushingHere || objBaseFinish.commitAssault || siegeStructId !== null);
      if (!mayStay) {
        macroMode = 'lane';
        const cmds: Command[] = [];
        issueBaseExitMove(world, self, cmds);
        return cmds;
      }
    }
    // 29: THỦ NHÀ - a committed defense of a threatened own structure outranks siege / recall / shop / spacing /
    // ambush / jungle / lane (only SỐNG CÒN and GIAO TRANH above, and the enemy-tower escape just below, come first).
    const defenseStruct = updateHardDefense(world, self, teamPlan, inAssignedPlan, defendInfo);
    // 22b: hit the enemy tower while our minions tank it (before the generic pull-back out of held rings). A critical
    // team plan (DEFEND_LANE / PUSH_TOWER with its rally wait / AMBUSH) keeps the lead.
    if (!inCriticalTeamPlan && defenseStruct === null) {
      const siege = updateTowerSiege(world, self);
      if (siege !== null) return executeTowerSiege(world, self, cfg, siege);
    } else if (siegeStructId !== null) {
      siegeStructId = null;
    }
    // Complete pullback out of every held enemy tower ring (>= 4m) before lane/push actions: one combined goal
    if (towers.pullBackTower !== null || isTowerEscapeActive(world, self)) {
      const pullDest = towerEscapeDest(world, self, towers.exitTowerIds);
      macroMode = 'lane';
      cachedTargetId = null;
      cachedDest = null;
      const cmds: Command[] = [];
      issueSafeMove(self, world, pullDest.x, pullDest.z, cmds, clampOpts);
      return cmds;
    }
    if (defenseStruct !== null) return executeHardDefense(world, self, defenseStruct, clampOpts);

    // Soft recall / shopping trip only when safely out of combat (57: never abandon allies during a local combat standoff;
    // when >= 2 enemy barracks are down but base assault isn't open yet, reset to spend gold / top off HP instead of hovering at the stairs).
    const wantLateReset =
      objBaseFinish.needMacroChokeOrReset &&
      !objCombatStandoff.active &&
      nearestVisEnemyDist > 12 &&
      (selfHpFrac < 0.65 || self.inv.gold >= 1200);
    if (!inCriticalTeamPlan && !objCombatStandoff.active && cfg.safeRecall && cfg.softRecallHpFrac > 0 && self.cast === null) {
      const softThr = now < idleRescueUntil ? Math.max(cfg.softRecallHpFrac, 0.7) : cfg.softRecallHpFrac;
      if ((selfHpFrac < softThr && nearestVisEnemyDist > 10) || wantLateReset) {
        if (shouldWalkHomeInsteadOfRecall(world, self, cfg)) {
          healingToFull = true;
          macroMode = 'retreat_recall';
          const cmds: Command[] = [];
          issueSafeMove(self, world, ownFountain.x, ownFountain.z, cmds, clampOpts);
          return cmds;
        }
        const softDest = hardSafeRecallPoint(world, self); // 22b
        if (isSafeRecallSpot(world, self, cfg, nearestVisEnemyDist, findNearestVisibleEnemyMinionDist(self), softDest)) {
          healingToFull = true;
          lastRecallWasForShop = false;
          return [{ actor: self.id, type: 'recall' }];
        }
        macroMode = 'retreat_recall';
        const cmds: Command[] = [];
        const arrived = hypot2(self.x - softDest.x, self.z - softDest.z) <= 3.5;
        issueSafeMove(self, world, arrived ? ownFountain.x : softDest.x, arrived ? ownFountain.z : softDest.z, cmds, clampOpts);
        return cmds;
      }
    }

    // 19c Req 3: Coordinated Team AMBUSH ('setup' phase for Phục and Mồi)
    if (inActiveAmbush && ambushPlan !== null && ambushPlan.stage === 'setup') {
      if (isAmbushAmbusher) {
        macroMode = 'ambush';
        macroModeEnteredTick = now;
        cachedTargetId = ambushPlan.targetId;
        cachedDest = ambushPlan.spot;
        const inSpotBush = ambushPlan.spotBushId >= 0 && getTamLoBushIndex(self.x, self.z) === ambushPlan.spotBushId;
        const dSpot = hypot2(ambushPlan.spot.x - self.x, ambushPlan.spot.z - self.z);
        if (inSpotBush || dSpot <= 1.8) {
          safeNavRoute = null;
          return []; // silently wait in bush/flank spot
        }
        const ambushTarget = findFighterFast(world.fighters, ambushPlan.targetId);
        const stealthThreats: TamLoNavEnemyThreat[] = [];
        for (let ti = 0; ti < navThreatsForObj.length; ti += 1) {
          const th = navThreatsForObj[ti]!;
          stealthThreats.push(
            th.id === ambushPlan.targetId
              ? { ...th, range: Math.max(th.range, 6.0) }
              : th,
          );
        }
        if (
          ambushTarget &&
          isFighterActive(ambushTarget) &&
          !stealthThreats.some((th) => th.id === ambushTarget.id)
        ) {
          stealthThreats.push({
            id: ambushTarget.id,
            x: ambushPlan.targetLastPos.x,
            z: ambushPlan.targetLastPos.z,
            range: Math.max(enemyNavThreatRange(world, ambushTarget), 6.0),
          });
        }
        const phucOpts: TamLoClampOpts = {
          ...clampOpts,
          forbidAllBushes: enemyIn12m,
          allowedBushId: !enemyIn12m && ambushPlan.spotBushId >= 0 ? ambushPlan.spotBushId : null,
          avoidEnemyCircles: objAvoidCircles.length > 0 ? objAvoidCircles : undefined,
        };
        const cmds: Command[] = [];
        issueSafeMove(self, world, ambushPlan.spot.x, ambushPlan.spot.z, cmds, phucOpts, true, {
          cfg,
          forceStealthNav: true,
          enemySideStealth: true,
          threats: stealthThreats,
        });
        maybeAddKinhCong(self, world, cmds, false, dSpot);
        return cmds;
      }
      if (isAmbushBait) {
        const ambTarget = findFighterFast(world.fighters, ambushPlan.targetId);
        if (ambTarget && isFighterActive(ambTarget)) {
          macroMode = 'lane';
          cachedTargetId = ambTarget.id;
          cachedDest = { x: ambTarget.x, z: ambTarget.z };
          const dT = hypot2(ambTarget.x - self.x, ambTarget.z - self.z);
          const oppThreatR = enemyMaxThreatRadius(world, ambTarget);
          const holdDist = Math.max(4.2, Math.min(8.8, selfNormalRange >= 5.0 ? selfNormalRange * 0.90 : 6.2));
          const baitClampOpts: TamLoClampOpts = {
            ...clampOpts,
            forbidAllBushes: enemyIn12m,
            allowedBushId: null,
          };
          if (dT > holdDist + 1.4) {
            const dx = self.x - ambTarget.x;
            const dz = self.z - ambTarget.z;
            const dl = hypot2(dx, dz) || 1;
            const destX = ambTarget.x + (dx / dl) * holdDist;
            const destZ = ambTarget.z + (dz / dl) * holdDist;
            const cmds: Command[] = [];
            issueSafeMove(self, world, destX, destZ, cmds, baitClampOpts);
            return cmds;
          }
          // 100: the back-off line stays inside the walk-up line; a dash threat (9m) above it made the bait pace to and fro
          if (dT < Math.max(2.6, Math.min(oppThreatR + 0.4, holdDist - 1.5))) {
            const cmds: Command[] = [];
            const kiteDest = pickSmoothKiteDest(world, self, ambTarget, holdDist, baitClampOpts, activeLane);
            issueSafeMove(self, world, kiteDest.x, kiteDest.z, cmds, baitClampOpts, true, { cfg, bypassSafeNav: true });
            return cmds;
          }
          // Hold visible pressure in range without chasing into towers or fleeing out of sight; 100: and keep hitting the
          // wave meanwhile, like any laner would
          const farm = executeObjectiveMode(world, self, cfg, activeLane, avoidBushes, baitClampOpts, clampPointFn, true);
          return farm.some((c) => c.type === 'skill') ? farm : [];
        }
      }
    }

    // 19c Req 2 / 93b: Never forget a visible opponent in 12m — maintain spacing / handle enemy cleanly without tower-edge bouncing
    if (awarenessDecision === 'space' && nearestVisEnemy !== null) {
      const opp = nearestVisEnemy;
      // 93b: Holding outside an unsafe enemy tower with a unified hold zone: avoid bouncing 16m <-> 19m!
      if (awarenessReason === 'enemy_under_tower_keep_distance' && activeHoldTowerZone !== null) {
        const hz = activeHoldTowerZone;
        const dToTw = hypot2(self.x - hz.x, self.z - hz.z);
        const oppAtkR = enemyNavThreatRange(world, opp);
        const safeOutsideTw = dToTw >= hz.r - 0.15;
        if (!safeOutsideTw) {
          macroMode = 'disengage';
          cachedTargetId = null;
          const ox = dToTw > 0.1 ? (self.x - hz.x) / dToTw : (ownFountain.x - hz.x) / (hypot2(ownFountain.x - hz.x, ownFountain.z - hz.z) || 1);
          const oz = dToTw > 0.1 ? (self.z - hz.z) / dToTw : (ownFountain.z - hz.z) / (hypot2(ownFountain.x - hz.x, ownFountain.z - hz.z) || 1);
          const dest = nearestTamLoWalkablePoint(hz.x + ox * (hz.r + 0.8), hz.z + oz * (hz.r + 0.8), TAM_LO_BODY_RADIUS);
          cachedDest = dest;
          const cmds: Command[] = [];
          issueSafeMove(self, world, dest.x, dest.z, cmds, clampOpts, true, { cfg, bypassSafeNav: true });
          return cmds;
        }
        // Ranged heroes may poke from strictly outside the tower danger ring when in range.
        if (
          selfNormalRange >= 5.0 &&
          dToTw >= towerDangerRadius(world.structures.find((s) => s.id === hz.towerId) ?? { attackRange: 11.5, radius: 1.125 }) + 0.5 &&
          selfHpFrac >= 0.45 &&
          nearestVisEnemyDist <= selfNormalRange + 0.25 &&
          self.cast === null
        ) {
          const pokeSid = pickRangedPokeSkill(opp, oppAtkR < selfNormalRange - 1.5);
          if (pokeSid !== null) {
            pokeCastActive = true;
            macroMode = 'lane';
            return [
              { actor: self.id, type: 'target', targetId: opp.id, autoAttack: false },
              { actor: self.id, type: 'skill', skillId: pokeSid },
            ];
          }
        }
        // Already safely outside holdTowerZone: fall through to clear safe minions outside holdTowerZone or hold steady!
      } else {
        const oppThreat = enemyMaxThreatRadius(world, opp);
        const oppAtkR = enemyNavThreatRange(world, opp);
        const isRangedPoke = selfNormalRange >= 5.0 && oppAtkR < selfNormalRange - 1.5;
        const pokeMinDist = Math.max(oppAtkR + 2.0, selfNormalRange * 0.72);
        const safeSpaceDist =
          awarenessReason === 'avoid_kiem_f2'
            ? 5.6
            : awarenessReason === 'enemy_long_quyen_stall'
              ? oppAtkR + 1.4
              : isRangedPoke
                ? pokeMinDist
                : Math.max(oppAtkR + 2.2, oppThreat + 1.2, 6.2);
        const spaceClampOpts: TamLoClampOpts = {
          ...clampOpts,
          forbidAllBushes: true,
          allowedBushId: null,
        };
        if (
          awarenessReason !== 'avoid_kiem_f2' &&
          awarenessReason !== 'enemy_long_quyen_stall' &&
          isRangedPoke &&
          towers.unsafeTargetTower === null &&
          selfHpFrac >= 0.45 &&
          nearestVisEnemyDist >= pokeMinDist &&
          nearestVisEnemyDist <= selfNormalRange + 0.35 &&
          self.cast === null
        ) {
          const pokeSid = pickRangedPokeSkill(opp, enemyClosingSpeedVsSelf(self, opp) <= 0.015);
          if (pokeSid !== null) {
            pokeCastActive = true;
            macroMode = 'lane';
            return [
              { actor: self.id, type: 'target', targetId: opp.id, autoAttack: false },
              { actor: self.id, type: 'skill', skillId: pokeSid },
            ];
          }
        }
        // 101: a long-range enemy already in our reach is shot at: the distance wanted below is out of reach for both, so two
        // archers used to circle each other at the edge of it without a single shot
        if (
          awarenessReason !== 'avoid_kiem_f2' &&
          awarenessReason !== 'enemy_long_quyen_stall' &&
          towers.unsafeTargetTower === null &&
          selfNormalRange >= 5.0 &&
          oppAtkR >= 5.0 &&
          selfHpFrac >= 0.45 &&
          self.cast === null &&
          nearestVisEnemyDist <= selfNormalRange + 0.35
        ) {
          const pokeSid = pickRangedPokeSkill(opp, false);
          if (pokeSid !== null) {
            pokeCastActive = true;
            macroMode = 'lane';
            return [
              { actor: self.id, type: 'target', targetId: opp.id, autoAttack: false },
              { actor: self.id, type: 'skill', skillId: pokeSid },
            ];
          }
        }
        if (nearestVisEnemyDist < safeSpaceDist - 0.35) {
          macroMode = 'disengage';
          cachedTargetId = null;
          const cmds: Command[] = [];
          const kiteDist = isRangedPoke ? selfNormalRange * 0.94 : safeSpaceDist + 0.8;
          const kitePt = pickSmoothKiteDest(world, self, opp, kiteDist, spaceClampOpts, activeLane);
          cachedDest = kitePt;
          issueSafeMove(self, world, kitePt.x, kitePt.z, cmds, spaceClampOpts, true, { cfg, bypassSafeNav: true });
          if (isRangedPoke && enemyClosingSpeedVsSelf(self, opp) > 0.01) maybeAddKinhCong(self, world, cmds, true, 0);
          return cmds;
        }
        if (
          awarenessReason !== 'avoid_kiem_f2' &&
          awarenessReason !== 'enemy_long_quyen_stall' &&
          towers.unsafeTargetTower === null &&
          selfNormalRange >= 5.0 &&
          self.cast === null &&
          nearestVisEnemyDist <= selfNormalRange + 0.35
        ) {
          const pokeSid = pickRangedPokeSkill(opp, false);
          if (pokeSid !== null) {
            pokeCastActive = true;
            macroMode = 'lane';
            return [
              { actor: self.id, type: 'target', targetId: opp.id, autoAttack: false },
              { actor: self.id, type: 'skill', skillId: pokeSid },
            ];
          }
        }
        const isRotatingObjective =
          safeNavRoute !== null ||
          (teamPlan !== null && inAssignedPlan && (teamPlan.mode === 'DEFEND_LANE' || teamPlan.mode === 'PUSH_TOWER')) ||
          (assistLane !== null && now < assistLaneUntil);
        if (!isRotatingObjective || nearestVisEnemyDist < oppAtkR + 2.4) {
          if (nearestVisEnemyDist < oppAtkR + 2.4 && awarenessReason !== 'avoid_kiem_f2') {
            macroMode = 'lane';
            const cmds: Command[] = [];
            const kitePt = pickSmoothKiteDest(world, self, opp, oppAtkR + 2.8, spaceClampOpts, activeLane);
            issueSafeMove(self, world, kitePt.x, kitePt.z, cmds, spaceClampOpts, true, { cfg, bypassSafeNav: true });
            return cmds;
          }
        }
      }
    }

    if (walkingHomeToShop) {
      if (isFighterShopping(self, ownFountain) || now >= shopTripUntil || nearestVisEnemyDist <= 10 || inCriticalTeamPlan) {
        walkingHomeToShop = false;
      } else {
        macroMode = 'retreat_recall';
        const cmds: Command[] = [];
        issueSafeMove(self, world, ownFountain.x, ownFountain.z, cmds, clampOpts);
        maybeAddKinhCong(self, world, cmds, false, distToOwnFountain);
        return cmds;
      }
    }
    if (
      !inCriticalTeamPlan &&
      world.tamLo !== undefined &&
      isSafeRecallSpot(world, self, cfg, nearestVisEnemyDist, findNearestVisibleEnemyMinionDist(self), null) &&
      nearestVisEnemyDist > 22 &&
      shopper.wantsShopRecall(world, self)
    ) {
      shopper.noteRecall(now);
      shopTripUntil = now + 12 * TAM_LO_TICKS_PER_REAL_SEC;
      if (shouldWalkHomeInsteadOfRecall(world, self, cfg)) {
        walkingHomeToShop = true;
        lastRecallWasForShop = false;
        macroMode = 'retreat_recall';
        const cmds: Command[] = [];
        issueSafeMove(self, world, ownFountain.x, ownFountain.z, cmds, clampOpts);
        maybeAddKinhCong(self, world, cmds, false, distToOwnFountain);
        return cmds;
      }
      lastRecallWasForShop = true;
      return [{ actor: self.id, type: 'recall' }];
    }

    // Plan objective sub-mode (defend / push / roam_gank / search_bush / ambush / lane)
    if (defendInfo !== null) {
      let resolvedDefend: VisibleEnemyStructAttack | null = defendInfo;
      if (teamPlan !== null && teamPlan.mode === 'DEFEND_LANE') {
        if (inAssignedPlan && teamPlan.targetStructureId !== null) {
          const defStruct = world.structures.find((s) => s.id === teamPlan.targetStructureId && isStructureActive(s));
          if (defStruct) {
            let bestAtk: FighterState | null = null;
            let bestAtkDist = 24.0;
            for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
              const e = visibleEnemiesScratch[i]!;
              const d = hypot2(e.x - defStruct.x, e.z - defStruct.z);
              if (d < bestAtkDist) {
                bestAtkDist = d;
                bestAtk = e;
              }
            }
            if (bestAtk) resolvedDefend = { structure: defStruct, attacker: bestAtk };
          }
        } else if (defendInfo.structure.lane === teamPlan.lane) {
          resolvedDefend = null;
        }
      }
      if (resolvedDefend !== null) {
        macroMode = 'defend';
        macroModeEnteredTick = now;
        cachedTargetId = resolvedDefend.attacker.id;
        const sx = resolvedDefend.structure.x;
        const sz = resolvedDefend.structure.z;
        const ax = resolvedDefend.attacker.x;
        const az = resolvedDefend.attacker.z;
        const ad = hypot2(ax - sx, az - sz) || 1;
        cachedDest = hypot2(ax - self.x, az - self.z) <= 12.5
          ? null
          : { x: sx + ((ax - sx) / ad) * 3.5, z: sz + ((az - sz) / ad) * 3.5 };
        return executeObjectiveMode(world, self, cfg, activeLane, avoidBushes, clampOpts, clampPointFn, towers.exitTowerIds.size > 0);
      }
    }

    // 21d: won a fight (>= 2 enemy heroes down) with >= 3 of us around -> push the nearest structure our minions hit
    const pushStruct21d = updatePostFightPush(world, self);
    if (pushStruct21d !== null) {
      const safe =
        !isStructureInvulnerable(world, pushStruct21d) &&
        (isEnemyTowerSafeToEnter(world, pushStruct21d, self.teamId) || isTowerRetargetGrace(world, self, pushStruct21d));
      macroMode = 'push';
      macroModeEnteredTick = now;
      if (safe) {
        cachedTargetId = pushStruct21d.id;
        cachedAllowDiveStructId = pushStruct21d.id;
        cachedDest = { x: pushStruct21d.x, z: pushStruct21d.z };
      } else {
        // wait right outside the ring until the wave tanks the tower
        const d = hypot2(self.x - pushStruct21d.x, self.z - pushStruct21d.z) || 1;
        const r = towerDangerRadius(pushStruct21d) + 1.0;
        const w = nearestTamLoWalkablePoint(
          pushStruct21d.x + ((self.x - pushStruct21d.x) / d) * r,
          pushStruct21d.z + ((self.z - pushStruct21d.z) / d) * r,
          TAM_LO_BODY_RADIUS,
        );
        cachedTargetId = null;
        cachedDest = { x: w.x, z: w.z };
      }
      return executeObjectiveMode(world, self, cfg, activeLane, avoidBushes, clampOpts, clampPointFn, towers.exitTowerIds.size > 0);
    }

    if (teamPlan !== null && inAssignedPlan && teamPlan.mode === 'DEFEND_LANE' && teamPlan.targetStructureId !== null) {
      const defStruct = world.structures.find((s) => s.id === teamPlan.targetStructureId && isStructureActive(s));
      if (defStruct && hypot2(defStruct.x - self.x, defStruct.z - self.z) > 10.5) {
        macroMode = 'defend';
        macroModeEnteredTick = now;
        cachedTargetId = null;
        cachedDest = { x: defStruct.x, z: defStruct.z };
        return executeObjectiveMode(world, self, cfg, activeLane, avoidBushes, clampOpts, clampPointFn, towers.exitTowerIds.size > 0);
      }
    }

    if (teamPlan !== null && inAssignedPlan && teamPlan.mode === 'PUSH_TOWER' && teamPlan.targetStructureId !== null) {
      const pushStruct = world.structures.find((s) => s.id === teamPlan.targetStructureId && isStructureActive(s));
      if (pushStruct) {
        const rally = teamPlan.rallyPoint ?? { x: pushStruct.x, z: pushStruct.z };
        let activeAssigned = 0;
        let readyCount = 0;
        for (let i = 0; i < teamPlan.assignedIds.length; i += 1) {
          const mate = findFighterFast(world.fighters, teamPlan.assignedIds[i]!);
          if (!mate || !isFighterActive(mate) || mate.hp / Math.max(1, mate.maxHp) < cfg.retreatHpFrac) continue;
          activeAssigned += 1;
          if (hypot2(mate.x - rally.x, mate.z - rally.z) <= 16.0 || hypot2(mate.x - pushStruct.x, mate.z - pushStruct.z) <= 18.0) {
            readyCount += 1;
          }
        }
        const neededGathered =
          teamPlan.reason === 'base_finish'
            ? Math.min(activeAssigned, 2)
            : Math.min(activeAssigned, Math.max(2, activeAssigned - 1));
        const towerSafe =
          !isStructureInvulnerable(world, pushStruct) &&
          (isEnemyTowerSafeToEnter(world, pushStruct, self.teamId) || isTowerRetargetGrace(world, self, pushStruct));
        if (towerSafe && readyCount >= neededGathered) {
          macroMode = 'push';
          macroModeEnteredTick = now;
          cachedTargetId = pushStruct.id;
          cachedAllowDiveStructId = pushStruct.id;
          cachedDest = { x: pushStruct.x, z: pushStruct.z };
          return executeObjectiveMode(world, self, cfg, activeLane, avoidBushes, clampOpts, clampPointFn, towers.exitTowerIds.size > 0);
        }
        if (hypot2(rally.x - self.x, rally.z - self.z) > 9.5) {
          macroMode = 'push';
          macroModeEnteredTick = now;
          cachedTargetId = null;
          cachedDest = rally;
          return executeObjectiveMode(world, self, cfg, activeLane, avoidBushes, clampOpts, clampPointFn, towers.exitTowerIds.size > 0);
        }
        // Hold behind minions at the rally point until enough assigned teammates gather and the tower is safe.
        macroMode = 'lane';
        cachedTargetId = null;
        cachedDest = null;
        // 101: nothing to farm here: wait at the rally point itself. The lane plan below led back to our own lane, and 9.5m
        // later the rally called again: to and fro until the team was complete.
        if (findNearestVisibleEnemyMinionDist(self) > 11) {
          const cmds: Command[] = [];
          const spot = waitSpot(world, rally, ((self.id % 3) - 1) * 2);
          if (hypot2(spot.x - self.x, spot.z - self.z) > 0.8) issueSafeMove(self, world, spot.x, spot.z, cmds, clampOpts);
          return cmds;
        }
        return executeObjectiveMode(world, self, cfg, activeLane, avoidBushes, clampOpts, clampPointFn, towers.exitTowerIds.size > 0);
      }
    }

    // 25/57: jungler / objective / lane-camp layer (null = nothing to do: plain lane / du kích plan).
    // Never wander off into jungle camps when grouped with allies in an imminent local combat standoff.
    if (!inCriticalTeamPlan && !objCombatStandoff.active) {
      const jungleCmds = runJungleLayer(world, self, cfg, tier, activeLane, objectiveClampOpts, nearestVisEnemyDist);
      if (jungleCmds !== null) return jungleCmds;
    }
    const skipRoam = isLaneCover || (teamPlan !== null && teamPlan.mode !== 'SPLIT');
    planNonCombat(world, self, cfg, tier, myRole, activeLane, avoidBushes, selfHpFrac, nearestVisEnemyDist, skipRoam);
    // Guard against legacy roam check sneaking macroMode into 'fight' outside Priority 2
    if (macroMode === 'fight') {
      macroMode = 'lane';
      cachedTargetId = null;
      cachedDest = null;
    }
    return executeObjectiveMode(
      world,
      self,
      cfg,
      activeLane,
      avoidBushes,
      objectiveClampOpts,
      (x, z) => clampSafeTamLoPoint(x, z, world, self.teamId, objectiveClampOpts),
      towers.exitTowerIds.size > 0,
    );
  };

  /**
   * 30 (hard / superHard): every branch that attacks a minion / monster / structure ends here. A basic attack it asked
   * for (an explicit 'normal', or the sim's auto-attack it switched on) becomes the best ready skill
   * (`pickTamLoNonHeroAttackSkill`). With auto-attack on, the sim starts the next basic attack in the same tick a cast
   * ends (before the AI can answer), so the skill is queued in the last 2 ticks of the current cast. Hero fights stay
   * with the combat layer (combo / kẹp); a tick with a move / other skill, or a deliberate hold (`skillHoldTick`), is
   * left alone.
   */
  const upgradeNonHeroAttacks = (world: World, self: FighterState, cmds: Command[]): void => {
    if (skillHoldTick === world.tick || self.recallTicks > 0 || self.tangHinhTicks > 0) return;
    let normalIdx = -1;
    // a single-target damage skill a branch picked may still become an area skill (lane farm has no area pick)
    let damageIdx = -1;
    let tgtCmd: Extract<Command, { type: 'target' }> | null = null;
    for (let i = 0; i < cmds.length; i += 1) {
      const c = cmds[i]!;
      if (c.type === 'move' || c.type === 'recall' || c.type === 'placeWard' || c.type === 'aimSkill') return;
      if (c.type === 'skill') {
        if (c.skillId === NORMAL_SKILL.id) normalIdx = i;
        else if (c.skillId === 'kinhCong') continue;
        else if (damageIdx < 0 && (getSkillFor(self, c.skillId)?.hits.length ?? 0) > 0) damageIdx = i;
        else return;
      } else if (c.type === 'target') {
        tgtCmd = c;
      }
    }
    if (normalIdx >= 0 && damageIdx >= 0) return;
    const tid = tgtCmd !== null ? tgtCmd.targetId : self.targetId;
    if (tid === null || isTamLoWardTargetId(tid)) return;
    const auto = tgtCmd !== null ? tgtCmd.autoAttack !== false : self.autoAttack;
    if (normalIdx < 0 && damageIdx < 0 && !auto) return;
    if (findFighterFast(world.fighters, tid) !== undefined) return; // heroes: the combat layer
    let target: MinionState | MonsterState | StructureState | undefined;
    for (let i = 0; i < world.minions.length && target === undefined; i += 1) if (world.minions[i]!.id === tid) target = world.minions[i];
    const monsters = world.tamLo?.monsters;
    if (target === undefined && monsters) for (let i = 0; i < monsters.length && target === undefined; i += 1) if (monsters[i]!.id === tid) target = monsters[i];
    if (target === undefined) target = world.structures.find((s) => s.id === tid);
    if (target === undefined || target.hp <= 0 || target.teamId === self.teamId) return;
    if (normalIdx < 0 && damageIdx < 0) {
      if (self.cast !== null) {
        if (self.cast.targetId !== tid || self.queuedSkillId !== null) return;
        const cur = getSkillForMode(self, self.cast.skillId, self.cast.targetId, self.cast.tocKich, 'tamLo');
        if (!cur || cur.duration - self.cast.tick > 2) return;
      } else if (self.state === 'chase') {
        if (self.chaseSkillId !== null && self.chaseSkillId !== NORMAL_SKILL.id) return;
        // the tower siege (22b) walks the last metres with the sim's chase for a quick first basic hit under minion
        // cover; the following attacks become skills at the end of each cast
        if ('structureKind' in target) return;
      } else if (self.state !== 'idle') {
        return;
      }
    }
    let heroNear = false;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      if (hypot2(e.x - self.x, e.z - self.z) <= TAM_LO_SKILL_KEEP_CC_HERO_M) {
        heroNear = true;
        break;
      }
    }
    const defended = defStructId !== null ? world.structures.find((s) => s.id === defStructId) : undefined;
    const holdingTower =
      defended !== undefined ||
      ('targetId' in target && target.targetId !== null && world.structures.some((s) => s.id === (target as MinionState).targetId && s.teamId === self.teamId));
    const siegeWave = 'minionKind' in target && target.minionKind === 'siege';
    const lastStand = defended !== undefined && defended.structureKind !== 'tower';
    const want = pickTamLoNonHeroAttackSkill(self, world, target, {
      lastStand,
      heroNear,
      aoeMin: holdingTower || siegeWave ? 2 : 3,
      areaOnly: damageIdx >= 0,
    });
    if (want === null) return;
    if (damageIdx >= 0) cmds[damageIdx] = { actor: self.id, type: 'skill', skillId: want };
    else if (normalIdx >= 0) cmds[normalIdx] = { actor: self.id, type: 'skill', skillId: want };
    else cmds.push({ actor: self.id, type: 'skill', skillId: want });
  };

  let world0Tick = 0;
  const nextCommandsCore = (world: World): Command[] => {
    world0Tick = world.tick;
    if (world.phase !== 'fighting') {
      if (wasFighting || world.round !== lastRound) {
        resetEphemeralState(world.round !== lastRound || world.tick === 0);
      }
      return [];
    }

    const self = findFighterFast(world.fighters, actorId);
    if (!self) {
      if (wasFighting) {
        resetEphemeralState(false);
      }
      return [];
    }

    const tier = resolveTamLoTier(self, difficulty);
    const cfg = TAM_LO_DIFFICULTY_CONFIG[tier];

    if (!isFighterActive(self)) {
      if (wasFighting) {
        resetEphemeralState(false);
      }
      // Keep team role & team plan synchronized even while this bot is dead.
      updateTeamRoles(world, self);
      if (cfg.teamMacroPlan) {
        teamPlannerState = evaluateTamLoTeamPlan({
          world,
          selfOrTeam: self,
          prevState: teamPlannerState,
          updateIntervalTicks: cfg.teamPlanUpdateTicks,
          minHoldTicks: cfg.teamPlanMinHoldTicks,
          allowAmbush: cfg.teamAmbush,
        });
      }
      return [];
    }

    if (!wasFighting || world.round !== lastRound) {
      wasFighting = true;
      lastRound = world.round;
      stuckCheckTick = world.tick;
      stuckCheckX = self.x;
      stuckCheckZ = self.z;
    }

    if (tier === 'hard' || tier === 'superHard') {
      const cmds = nextCommandsHard(world, self, tier, cfg);
      if (hardRegime === 'objective' && lastHomeTowerHold) leashToOwnTower(world, self, cmds);
      upgradeNonHeroAttacks(world, self, cmds);
      // Outside GIAO TRANH nobody may keep the sim's auto-chase of an enemy hero running (it would walk the bot
      // after the hero, e.g. into its tower): stop it unless this tick already gave a new order.
      if (
        hardRegime !== 'engage' &&
        self.state === 'chase' &&
        self.targetId !== null &&
        findFighterFast(world.fighters, self.targetId)?.teamId !== undefined &&
        findFighterFast(world.fighters, self.targetId)!.teamId !== self.teamId &&
        !cmds.some((c) => c.type === 'move' || c.type === 'skill' || c.type === 'recall')
      ) {
        cmds.push({ actor: self.id, type: 'move', x: self.x, z: self.z });
      }
      return cmds;
    }

    // Update anti-stuck check every 16 ticks while actively trying to move
    if (self.state === 'move' && self.rootTicks === 0 && self.cast === null && self.recallTicks === 0) {
      if (stuckCheckTick < 0 || world.tick - stuckCheckTick >= 16) {
        const moved = hypot2(self.x - stuckCheckX, self.z - stuckCheckZ);
        if (stuckCheckTick >= 0 && moved < 0.25) {
          stuckSign = stuckSign === 1 ? -1 : 1;
          stuckUntilTick = world.tick + 14;
        }
        stuckCheckTick = world.tick;
        stuckCheckX = self.x;
        stuckCheckZ = self.z;
      }
    } else {
      stuckCheckTick = world.tick;
      stuckCheckX = self.x;
      stuckCheckZ = self.z;
    }

    // 1. Collect strictly visible world information & update role assignment + shared team plan
    updateVisibilityMemory(world, self);
    updateTeamRoles(world, self);
    if (cfg.teamMacroPlan) {
      teamPlannerState = evaluateTamLoTeamPlan({
        world,
        selfOrTeam: self,
        prevState: teamPlannerState,
        updateIntervalTicks: cfg.teamPlanUpdateTicks,
        minHoldTicks: cfg.teamPlanMinHoldTicks,
        allowAmbush: cfg.teamAmbush,
      });
    } else {
      teamPlannerState = null;
    }
    const teamPlan = cfg.teamMacroPlan ? (teamPlannerState?.plan ?? null) : null;
    const inAssignedPlan = teamPlan !== null && teamPlan.assignedIds.includes(self.id);
    const isLaneCover = teamPlan?.laneCover?.fighterId === self.id;
    const ambushPlan = teamPlan?.mode === 'AMBUSH' ? (teamPlan.ambush ?? null) : null;
    const isAmbushBait = ambushPlan !== null && ambushPlan.baitId === self.id;
    const isAmbushAmbusher = ambushPlan !== null && ambushPlan.ambusherIds.includes(self.id);
    const inActiveAmbush = isAmbushBait || isAmbushAmbusher;
    const ambushRoleTag = isAmbushBait ? 'b' : isAmbushAmbusher ? 'a' : '';
    const inCriticalTeamPlan =
      teamPlan !== null &&
      (isLaneCover ||
        (inAssignedPlan &&
          (teamPlan.mode === 'DEFEND_LANE' || teamPlan.mode === 'PUSH_TOWER' || teamPlan.mode === 'AMBUSH')));
    const nextPlanKey = teamPlan
      ? `${teamPlan.mode}:${teamPlan.lane ?? ''}:${teamPlan.targetStructureId ?? ''}:${ambushPlan?.stage ?? ''}:${ambushRoleTag}:${inAssignedPlan ? 1 : 0}:${isLaneCover ? 1 : 0}`
      : '';
    if (nextPlanKey !== prevPlanKey) {
      prevPlanKey = nextPlanKey;
      intentCommitUntil = -1;
      lastMacroEvalTick = -1000;
      if (inCriticalTeamPlan) {
        assistLane = null;
        roamAllyId = null;
        roamTargetLane = null;
        roamMiss = 0;
      }
    }

    const ownFountain = TAM_LO_FOUNTAINS[self.teamId];
    if (
      prevRecallTicks > 0 &&
      self.recallTicks === 0 &&
      lastRecallWasForShop &&
      !isFighterShopping(self, ownFountain)
    ) {
      shopper.resetRecallCooldown?.();
      lastRecallWasForShop = false;
    }
    prevRecallTicks = self.recallTicks;

    if (prevSelfHp >= 0 && self.hp < prevSelfHp - 0.5) lastDamagedTick = world.tick;
    prevSelfHp = self.hp;
    if (cfg.purposefulPlan) updateIdleTracking(world, self, cfg);

    const selfHpFrac = self.hp / Math.max(1, self.maxHp);
    const avoidBushes = selfHpFrac < TAM_LO_BUSH_AVOID_HP_FRAC;
    const myRole: TamLoRole = assignedRole ?? 'mid';
    const baseLane: TamLoLaneId = myRole === 'roam' ? 'mid' : myRole;
    const elapsed = world.tamLo?.elapsedTicks ?? world.tick;
    let activeLane: TamLoLaneId = baseLane;
    if (teamPlan !== null) {
      if (isLaneCover && teamPlan.laneCover) {
        activeLane = teamPlan.laneCover.lane;
      } else if (
        inAssignedPlan &&
        teamPlan.lane !== null &&
        (teamPlan.mode === 'DEFEND_LANE' || teamPlan.mode === 'PUSH_TOWER' || teamPlan.mode === 'GROUP_8MIN')
      ) {
        activeLane = teamPlan.lane;
      } else if (teamPlan.mode === 'SPLIT' && cfg.allyAssist && assistLane !== null) {
        if (world.tick < assistLaneUntil) activeLane = assistLane;
        else assistLane = null;
      }
    } else {
      activeLane =
        cfg.groupPushAt8Min && elapsed >= TAM_LO_PRESSURE_START_TICKS
          ? pickTamLoWeakestEnemyLane(world, self.teamId === 0 ? 1 : 0)
          : baseLane;
      if (cfg.allyAssist && assistLane !== null) {
        // 16aq: after a roam the bot pushes / farms the lane it arrived at for a short while, then returns
        if (world.tick < assistLaneUntil) activeLane = assistLane;
        else assistLane = null;
      }
    }

    const { enemy: nearestVisEnemy, dist: nearestVisEnemyDist } = findNearestVisibleEnemyHero(self);

    // 2. EMERGENCY: Active Recall channel protection
    if (self.recallTicks > 0) {
      const threatClose = nearestVisEnemy !== null && nearestVisEnemyDist <= 8.5;
      const towerThreat = findThreateningEnemyStructure(world, self) !== null;
      // 16aq: hit during the channel with a visible enemy around -> abort and walk to a safer spot
      const hitWhileChanneling =
        cfg.safeRecall && world.tick - lastDamagedTick < 12 && nearestVisEnemy !== null && nearestVisEnemyDist <= cfg.recallSafeEnemyRadius;
      if (threatClose || towerThreat || hitWhileChanneling) {
        const abortDest = shouldWalkHomeInsteadOfRecall(world, self, cfg)
          ? ownFountain
          : pickRetreatDestination(world, self, cfg, activeLane);
        const cmds: Command[] = [];
        issueSafeMove(self, world, abortDest.x, abortDest.z, cmds, {
          suspectedBushes,
          avoidSuspectedBushes: true,
        });
        return cmds;
      }
      // Keep channeling Recall uninterrupted
      return [];
    }

    // 3. EMERGENCY: Tower aggro or unsafe enemy tower / enemy fountain escape (every tick!)
    const structThreat = findThreateningEnemyStructure(world, self);
    if (structThreat !== null) {
      const awayX = self.x - structThreat.x;
      const awayZ = self.z - structThreat.z;
      const awayLen = hypot2(awayX, awayZ);
      const home = TAM_LO_HOMES[self.teamId];
      const safeDist = towerDangerRadius(structThreat) + 1.5;
      const escX =
        awayLen > 0.2
          ? structThreat.x + (awayX / awayLen) * safeDist
          : structThreat.x + ((home.x - structThreat.x) / (hypot2(home.x - structThreat.x, home.z - structThreat.z) || 1)) * safeDist;
      const escZ =
        awayLen > 0.2
          ? structThreat.z + (awayZ / awayLen) * safeDist
          : structThreat.z + ((home.z - structThreat.z) / (hypot2(home.x - structThreat.x, home.z - structThreat.z) || 1)) * safeDist;
      const cmds: Command[] = [];
      issueSafeMove(self, world, escX, escZ, cmds, {
        suspectedBushes,
        avoidSuspectedBushes: avoidBushes,
      });
      return cmds;
    }

    const distToOwnFountain = hypot2(self.x - ownFountain.x, self.z - ownFountain.z);
    if (healingToFull && self.hp >= self.maxHp) {
      healingToFull = false;
    }

    // 28: finish an engaged camp before the retreat / soft recall / shopping branches (HP >= 20%, no enemy closing in)
    {
      const holdCmds = runCampHold(world, self, selfHpFrac, { suspectedBushes, avoidSuspectedBushes: avoidBushes });
      if (holdCmds !== null) return holdCmds;
    }

    // 4. Retreat & Recall (or walk home when close) when HP below difficulty threshold (or finishing heal at fountain)
    if (selfHpFrac < cfg.retreatHpFrac || healingToFull) {
      if (selfHpFrac < cfg.retreatHpFrac) {
        healingToFull = true;
      }
      walkingHomeToShop = false;
      if (distToOwnFountain <= TAM_LO_FOUNTAIN_RADIUS - 1.2) {
        macroMode = 'fountain_heal';
        const cmds: Command[] = [];
        // Keep near fountain center while healing to full
        if (distToOwnFountain > 3.5) {
          issueSafeMove(self, world, ownFountain.x, ownFountain.z, cmds);
        } else if (world.tick - lastPatrolFlipTick >= 120 && self.state !== 'move') {
          lastPatrolFlipTick = world.tick;
          patrolSign = -patrolSign;
          issueSafeMove(self, world, ownFountain.x + patrolSign * 1.6, ownFountain.z - patrolSign * 1.6, cmds);
        }
        return cmds;
      }

      macroMode = 'retreat_recall';
      const nearestEnemyMinionDist = findNearestVisibleEnemyMinionDist(self);
      let retreatDest = pickRetreatDestination(world, self, cfg, activeLane);
      const safeToRecall = isSafeRecallSpot(
        world,
        self,
        cfg,
        nearestVisEnemyDist,
        nearestEnemyMinionDist,
        cfg.safeRecall ? retreatDest : null,
      );

      if (shouldWalkHomeInsteadOfRecall(world, self, cfg)) {
        lastRecallWasForShop = false;
        const cmds: Command[] = [];
        issueSafeMove(self, world, ownFountain.x, ownFountain.z, cmds, {
          suspectedBushes,
          avoidSuspectedBushes: true,
        });
        maybeAddKinhCong(self, world, cmds, nearestVisEnemyDist <= TAM_LO_RECALL_SAFE_ENEMY_RADIUS, 0);
        return cmds;
      }

      if (safeToRecall) {
        lastRecallWasForShop = false;
        return [{ actor: self.id, type: 'recall' }];
      }

      const cmds: Command[] = [];
      if (cfg.safeRecall && hypot2(self.x - retreatDest.x, self.z - retreatDest.z) <= 3.5) {
        // reached the tower anchor but still unsafe: keep walking home instead of idling there
        retreatDest = { x: ownFountain.x, z: ownFountain.z };
      }
      issueSafeMove(self, world, retreatDest.x, retreatDest.z, cmds, {
        suspectedBushes,
        avoidSuspectedBushes: true,
      });
      maybeAddKinhCong(self, world, cmds, nearestVisEnemyDist <= TAM_LO_RECALL_SAFE_ENEMY_RADIUS, 0);
      return cmds;
    }

    // 4a. 16aq soft recall: low-ish HP and a safe spot -> recall (or walk home when close) before the next fight.
    if (!inCriticalTeamPlan && cfg.safeRecall && cfg.softRecallHpFrac > 0 && self.cast === null) {
      const softThr = world.tick < idleRescueUntil ? Math.max(cfg.softRecallHpFrac, 0.7) : cfg.softRecallHpFrac;
      const inWinningFight = macroMode === 'fight' && nearestVisEnemy !== null && nearestVisEnemyDist <= 12;
      if (selfHpFrac < softThr && !inWinningFight && nearestVisEnemyDist > 10) {
        if (shouldWalkHomeInsteadOfRecall(world, self, cfg)) {
          healingToFull = true;
          macroMode = 'retreat_recall';
          const cmds: Command[] = [];
          issueSafeMove(self, world, ownFountain.x, ownFountain.z, cmds, {
            suspectedBushes,
            avoidSuspectedBushes: true,
          });
          return cmds;
        }
        const softDest = pickRetreatDestination(world, self, cfg, activeLane);
        if (isSafeRecallSpot(world, self, cfg, nearestVisEnemyDist, findNearestVisibleEnemyMinionDist(self), softDest)) {
          healingToFull = true;
          lastRecallWasForShop = false;
          return [{ actor: self.id, type: 'recall' }];
        }
        macroMode = 'retreat_recall';
        const cmds: Command[] = [];
        const arrived = hypot2(self.x - softDest.x, self.z - softDest.z) <= 3.5;
        issueSafeMove(self, world, arrived ? ownFountain.x : softDest.x, arrived ? ownFountain.z : softDest.z, cmds, {
          suspectedBushes,
          avoidSuspectedBushes: true,
        });
        return cmds;
      }
    }

    // 4b. 16am/16ar: enough gold for the next build item -> walk home if close, else recall when safe.
    if (walkingHomeToShop) {
      if (
        isFighterShopping(self, ownFountain) ||
        world.tick >= shopTripUntil ||
        nearestVisEnemyDist <= 10 ||
        inCriticalTeamPlan
      ) {
        walkingHomeToShop = false;
      } else {
        macroMode = 'retreat_recall';
        const cmds: Command[] = [];
        issueSafeMove(self, world, ownFountain.x, ownFountain.z, cmds, {
          suspectedBushes,
          avoidSuspectedBushes: true,
        });
        maybeAddKinhCong(self, world, cmds, false, distToOwnFountain);
        return cmds;
      }
    }
    if (
      !inCriticalTeamPlan &&
      world.tamLo !== undefined &&
      isSafeRecallSpot(world, self, cfg, nearestVisEnemyDist, findNearestVisibleEnemyMinionDist(self), null) &&
      (!cfg.safeRecall || (macroMode !== 'fight' && nearestVisEnemyDist > 22)) &&
      shopper.wantsShopRecall(world, self)
    ) {
      shopper.noteRecall(world.tick);
      shopTripUntil = world.tick + 12 * TAM_LO_TICKS_PER_REAL_SEC;
      if (shouldWalkHomeInsteadOfRecall(world, self, cfg)) {
        walkingHomeToShop = true;
        lastRecallWasForShop = false;
        macroMode = 'retreat_recall';
        const cmds: Command[] = [];
        issueSafeMove(self, world, ownFountain.x, ownFountain.z, cmds, {
          suspectedBushes,
          avoidSuspectedBushes: true,
        });
        maybeAddKinhCong(self, world, cmds, false, distToOwnFountain);
        return cmds;
      }
      lastRecallWasForShop = true;
      return [{ actor: self.id, type: 'recall' }];
    }

    // 5. Evaluate whether a full macro re-decision should run on this tick (every 10-15 ticks + urgent triggers)
    const urgentHeroEnter =
      nearestVisEnemy !== null &&
      nearestVisEnemyDist <= TAM_LO_ENGAGE_TRIGGER_RADIUS &&
      macroMode !== 'fight' &&
      macroMode !== 'disengage';
    const targetLost =
      (macroMode === 'fight' || macroMode === 'push' || macroMode === 'defend') &&
      cachedTargetId !== null &&
      (() => {
        const t =
          findFighterFast(world.fighters, cachedTargetId) ??
          world.structures.find((s) => s.id === cachedTargetId) ??
          null;
        return !t || !isActorActive(t) || (!('structureKind' in t) && !isActorVisibleToTeam(world, t, self.teamId));
      })();

    const dueForRecalc =
      lastMacroEvalTick < 0 ||
      world.tick < lastMacroEvalTick ||
      world.tick - lastMacroEvalTick >= cfg.recalcIntervalTicks;

    if (dueForRecalc || urgentHeroEnter || targetLost) {
      if (urgentHeroEnter && !dueForRecalc && reactionDelayLeft === 0) {
        const dMin = cfg.reactionDelayTicks[0];
        const dMax = cfg.reactionDelayTicks[1];
        reactionDelayLeft = dMax > dMin ? rng.nextInt(dMin, dMax) : dMin;
      }

      if (reactionDelayLeft > 0 && !dueForRecalc) {
        reactionDelayLeft -= 1;
      } else {
        reactionDelayLeft = 0;
        lastMacroEvalTick = world.tick;
        cachedAllowDiveStructId = null;

        // Check defending allied structures (Rule 6 + 16ar team DEFEND_LANE override)
        let defendInfo = selectTowerDefenseAssignment({
          world,
          self,
          visibleEnemies: visibleEnemiesScratch,
          roles: assignedTeamRoles,
          recentStructHits,
        });
        if (teamPlan !== null && teamPlan.mode === 'DEFEND_LANE') {
          if (inAssignedPlan && teamPlan.targetStructureId !== null) {
            const defStruct = world.structures.find(
              (s) => s.id === teamPlan.targetStructureId && isStructureActive(s),
            );
            if (defStruct) {
              let bestAtk: FighterState | null = null;
              let bestAtkDist = 24.0;
              for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
                const e = visibleEnemiesScratch[i]!;
                const d = hypot2(e.x - defStruct.x, e.z - defStruct.z);
                if (d < bestAtkDist) {
                  bestAtkDist = d;
                  bestAtk = e;
                }
              }
              if (bestAtk) {
                defendInfo = { structure: defStruct, attacker: bestAtk };
              }
            }
          } else if (defendInfo !== null && defendInfo.structure.lane === teamPlan.lane) {
            defendInfo = null;
          }
        }

        // Check combat within 10m (or 11m if holding active kẹp bank)
        const combatCheckRange =
          self.kepBank !== null ? 11.2 : TAM_LO_ENGAGE_TRIGGER_RADIUS;
        let heroTarget = pickBestVisibleHeroTarget(self, world, cfg, combatCheckRange);
        // 16aq: a visible low-HP hero a bit farther away is a chase candidate (decided below, never a forced retreat)
        let chaseOnly = false;
        if (heroTarget === null && cfg.chaseEval) {
          const far = pickBestVisibleHeroTarget(self, world, cfg, 15.0);
          if (far !== null && (far.hp + far.shield) / Math.max(1, far.maxHp) <= 0.45) {
            heroTarget = far;
            chaseOnly = true;
          }
        }
        const holdHeroFight =
          macroMode === 'fight' &&
          world.tick - macroModeEnteredTick < 18 &&
          heroTarget !== null;

        let smartEngage: boolean | null = null;
        let heroAdv: ReturnType<typeof computeTamLoCombatAdvantage> | null = null;
        if (heroTarget !== null) {
          heroAdv = computeTamLoCombatAdvantage({
            self,
            world,
            visibleEnemies: visibleEnemiesScratch,
            nearestVisibleEnemy: heroTarget,
          });
          if (cfg.chaseEval) {
            const canFinishLowS =
              !heroAdv.nearUnsafeEnemyTower &&
              heroTarget.hp + heroTarget.shield <= 260 &&
              selfHpFrac >= cfg.retreatHpFrac + 0.08;
            smartEngage = decideSmartEngage(
              world,
              self,
              cfg,
              heroTarget,
              heroAdv,
              canFinishLowS,
              defendInfo !== null && heroAdv.nearAllyTower,
              holdHeroFight,
            );
            if (chaseOnly && !smartEngage) {
              heroTarget = null; // a far candidate we cannot catch: simply ignore it
              smartEngage = null;
            }
          }
        }

        if (heroTarget !== null && heroAdv !== null) {
          const adv = heroAdv;
          const canFinishLow =
            !adv.nearUnsafeEnemyTower &&
            heroTarget.hp + heroTarget.shield <= 260 &&
            selfHpFrac >= cfg.retreatHpFrac + 0.08;
          const defendUnderOwnTower = defendInfo !== null && adv.nearAllyTower;
          const engageNow =
            smartEngage !== null
              ? smartEngage
              : adv.advantage >= cfg.engageAdvantageThreshold || canFinishLow || defendUnderOwnTower || holdHeroFight;
          if (engageNow) {
            if (macroMode !== 'fight') {
              macroMode = 'fight';
              macroModeEnteredTick = world.tick;
            }
            cachedTargetId = heroTarget.id;
            cachedDest = null;
          } else {
            if (macroMode !== 'disengage') {
              macroMode = 'disengage';
              macroModeEnteredTick = world.tick;
            }
            cachedTargetId = null;
            cachedDest = pickRetreatDestination(world, self, cfg, activeLane);
          }
        } else if (defendInfo !== null) {
          macroMode = 'defend';
          macroModeEnteredTick = world.tick;
          const distAttacker = hypot2(defendInfo.attacker.x - self.x, defendInfo.attacker.z - self.z);
          if (distAttacker <= 12.5) {
            cachedTargetId = defendInfo.attacker.id;
            cachedDest = null;
          } else {
            cachedTargetId = defendInfo.attacker.id;
            // Position between structure and own home/attacker safely
            const sx = defendInfo.structure.x;
            const sz = defendInfo.structure.z;
            const ax = defendInfo.attacker.x;
            const az = defendInfo.attacker.z;
            const ad = hypot2(ax - sx, az - sz) || 1;
            cachedDest = {
              x: sx + ((ax - sx) / ad) * 3.5,
              z: sz + ((az - sz) / ad) * 3.5,
            };
          }
        } else if (
          teamPlan !== null &&
          inAssignedPlan &&
          teamPlan.mode === 'DEFEND_LANE' &&
          teamPlan.targetStructureId !== null
        ) {
          const defStruct = world.structures.find(
            (s) => s.id === teamPlan.targetStructureId && isStructureActive(s),
          );
          if (defStruct && hypot2(defStruct.x - self.x, defStruct.z - self.z) > 10.5) {
            macroMode = 'defend';
            macroModeEnteredTick = world.tick;
            cachedTargetId = null;
            cachedDest = { x: defStruct.x, z: defStruct.z };
          } else {
            planNonCombat(world, self, cfg, tier, myRole, activeLane, avoidBushes, selfHpFrac, nearestVisEnemyDist, true);
          }
        } else if (
          teamPlan !== null &&
          inAssignedPlan &&
          teamPlan.mode === 'PUSH_TOWER' &&
          teamPlan.targetStructureId !== null
        ) {
          const pushStruct = world.structures.find(
            (s) => s.id === teamPlan.targetStructureId && isStructureActive(s),
          );
          if (pushStruct) {
            const rally = teamPlan.rallyPoint ?? { x: pushStruct.x, z: pushStruct.z };
            let activeAssigned = 0;
            let readyCount = 0;
            for (let i = 0; i < teamPlan.assignedIds.length; i += 1) {
              const mate = findFighterFast(world.fighters, teamPlan.assignedIds[i]!);
              if (!mate || !isFighterActive(mate) || mate.hp / Math.max(1, mate.maxHp) < cfg.retreatHpFrac) continue;
              activeAssigned += 1;
              if (
                hypot2(mate.x - rally.x, mate.z - rally.z) <= 16.0 ||
                hypot2(mate.x - pushStruct.x, mate.z - pushStruct.z) <= 18.0
              ) {
                readyCount += 1;
              }
            }
            const neededGathered = Math.min(activeAssigned, Math.max(2, activeAssigned - 1));
            const towerSafe =
              !isStructureInvulnerable(world, pushStruct) &&
              isEnemyTowerSafeToEnter(world, pushStruct, self.teamId);
            if (towerSafe && readyCount >= neededGathered) {
              macroMode = 'push';
              macroModeEnteredTick = world.tick;
              cachedTargetId = pushStruct.id;
              cachedAllowDiveStructId = pushStruct.id;
              cachedDest = { x: pushStruct.x, z: pushStruct.z };
            } else if (hypot2(rally.x - self.x, rally.z - self.z) > 9.5) {
              macroMode = 'push';
              macroModeEnteredTick = world.tick;
              cachedTargetId = null;
              cachedDest = rally;
            } else {
              // Hold behind minions at rallyPoint until enough assigned teammates gather and tower is safe.
              macroMode = 'lane';
              cachedTargetId = null;
              cachedDest = null;
            }
          } else {
            planNonCombat(world, self, cfg, tier, myRole, activeLane, avoidBushes, selfHpFrac, nearestVisEnemyDist, true);
          }
        } else if (cfg.purposefulPlan) {
          const skipRoam =
            isLaneCover ||
            (teamPlan !== null && teamPlan.mode !== 'SPLIT');
          planNonCombat(world, self, cfg, tier, myRole, activeLane, avoidBushes, selfHpFrac, nearestVisEnemyDist, skipRoam);
        } else {
          legacyNonCombatPlan(world, self, tier, myRole, activeLane, avoidBushes);
        }
      }
    }

    const clampOpts: TamLoClampOpts = {
      allowDiveStructureId: cachedAllowDiveStructId,
      suspectedBushes,
      // 16aq: keep away from a brush an enemy vanished into when we decided not to chase it
      avoidSuspectedBushes: avoidBushes || world.tick < ghostAvoidUntil,
    };
    const clampPointFn = (x: number, z: number): { x: number; z: number } =>
      clampSafeTamLoPoint(x, z, world, self.teamId, clampOpts);

    // 6. Execute active macro mode
    if (macroMode === 'fight') {
      const target =
        (cachedTargetId !== null ? findFighterFast(world.fighters, cachedTargetId) : undefined) ??
        pickBestVisibleHeroTarget(self, world, cfg, 13.0);
      if (target && isFighterActive(target) && isActorVisibleToTeam(world, target, self.teamId)) {
        const obs = buildTamLoCombatObs(self, target, world);
        const cmds = execCombat(obs, clampPointFn);
        // Prevent gap-closers from lunging straight into unsafe enemy tower range
        for (let i = 0; i < cmds.length; i += 1) {
          const c = cmds[i]!;
          if (c.type === 'skill' && GAP_CLOSER_SKILLS.has(c.skillId)) {
            let targetInUnsafeTower = false;
            for (const s of world.structures) {
              if (s.teamId !== self.teamId && isStructureActive(s) && !isEnemyTowerSafeToEnter(world, s, self.teamId)) {
                if (hypot2(target.x - s.x, target.z - s.z) <= towerDangerRadius(s)) {
                  targetInUnsafeTower = true;
                  break;
                }
              }
            }
            if (targetInUnsafeTower) {
              const safeMove = clampPointFn(target.x, target.z);
              cmds[i] = { actor: self.id, type: 'move', x: safeMove.x, z: safeMove.z };
            }
          }
        }
        const tDist = hypot2(target.x - self.x, target.z - self.z);
        maybeAddKinhCong(self, world, cmds, false, target.hp <= 380 ? tDist : 0);
        return cmds;
      }
    }

    if (macroMode === 'disengage' && cachedDest !== null) {
      const cmds: Command[] = [];
      issueSafeMove(self, world, cachedDest.x, cachedDest.z, cmds, clampOpts);
      maybeAddKinhCong(self, world, cmds, nearestVisEnemyDist <= 12.0, 0);
      return cmds;
    }

    // 25: jungler / objective / lane-camp layer while no fight / push / defend is running
    if (!inCriticalTeamPlan && (macroMode === 'lane' || macroMode === 'roam_gank' || macroMode === 'ambush')) {
      const jungleCmds = runJungleLayer(world, self, cfg, tier, activeLane, clampOpts, nearestVisEnemyDist);
      if (jungleCmds !== null) return jungleCmds;
    }

    return executeObjectiveMode(world, self, cfg, activeLane, avoidBushes, clampOpts, clampPointFn, false);
  };

  /** 70: Deterministic Tam Lộ AI usage of the 2 equipped sub-skills in basic combat / escape / defense situations. */
  const maybeSubSkillCommand = (world: World, me: FighterState): Command | null => {
    if (world.phase !== 'fighting' || !isFighterActive(me) || !me.subSkills) return null;
    if (me.inv.invulnTicks > 0 || me.subSkills.tpChannelTicks > 0 || me.subSkills.tpFlying) return null;
    const s = me.subSkills;
    const hpFrac = me.hp / Math.max(1, me.maxHp);
    let nearEnemy: FighterState | null = null;
    let nearEnemyDist = Infinity;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      if (!isFighterActive(e)) continue;
      const d = hypot2(e.x - me.x, e.z - me.z);
      if (d < nearEnemyDist) {
        nearEnemyDist = d;
        nearEnemy = e;
      }
    }
    for (const slot of [0, 1] as const) {
      if (s.cooldowns[slot] > 0) continue;
      const id = s.slots[slot];
      if (id === 'cleanse') {
        const hasCcOrDebuff =
          me.rootTicks > 0 ||
          me.suyNhuocTicks > 0 ||
          s.exhaustTicks > 0 ||
          (s.igniteTicks > 0 && hpFrac < 0.55);
        if (hasCcOrDebuff) return { actor: me.id, type: 'subSkill', slot };
      } else if (id === 'barrier') {
        if (nearEnemy !== null && nearEnemyDist <= 12.0 && hpFrac <= 0.42) {
          return { actor: me.id, type: 'subSkill', slot };
        }
      } else if (id === 'heal') {
        const needSelf = nearEnemy !== null && nearEnemyDist <= 14.0 && hpFrac <= 0.38;
        const needAlly = world.fighters.some(
          (a) =>
            a.id !== me.id &&
            a.teamId === me.teamId &&
            isFighterActive(a) &&
            hypot2(a.x - me.x, a.z - me.z) <= 12.0 &&
            a.hp / Math.max(1, a.maxHp) <= 0.32,
        );
        if (needSelf || needAlly) return { actor: me.id, type: 'subSkill', slot };
      } else if (id === 'flash') {
        if (
          me.rootTicks === 0 &&
          nearEnemy !== null &&
          nearEnemyDist <= 7.0 &&
          hpFrac <= 0.28 &&
          (hardRegime === 'survive' || macroMode === 'disengage')
        ) {
          const fnt = TAM_LO_FOUNTAINS[me.teamId];
          const ax = me.x - nearEnemy.x;
          const az = me.z - nearEnemy.z;
          const al = hypot2(ax, az) || 1;
          const hx = fnt.x - me.x;
          const hz = fnt.z - me.z;
          const hl = hypot2(hx, hz) || 1;
          const dx = (ax / al) * 0.6 + (hx / hl) * 0.4;
          const dz = (az / al) * 0.6 + (hz / hl) * 0.4;
          const dl = hypot2(dx, dz) || 1;
          return {
            actor: me.id,
            type: 'subSkill',
            slot,
            x: Math.round((me.x + (dx / dl) * 7.0) * 10) / 10,
            z: Math.round((me.z + (dz / dl) * 7.0) * 10) / 10,
          };
        }
      } else if (id === 'ghost') {
        const fleeBoost =
          nearEnemy !== null &&
          nearEnemyDist <= 12.0 &&
          hpFrac <= 0.45 &&
          (hardRegime === 'survive' || macroMode === 'disengage');
        const chaseBoost =
          nearEnemy !== null &&
          hardRegime === 'engage' &&
          nearEnemyDist >= 5.0 &&
          nearEnemyDist <= 14.0 &&
          nearEnemy.hp / Math.max(1, nearEnemy.maxHp) <= 0.45 &&
          isGapCloserAllowedForTarget(world, me, nearEnemy);
        if (fleeBoost || chaseBoost) return { actor: me.id, type: 'subSkill', slot };
      } else if (id === 'ignite') {
        if (
          nearEnemy !== null &&
          nearEnemyDist <= 8.2 &&
          nearEnemy.hp / Math.max(1, nearEnemy.maxHp) <= 0.55 &&
          (!nearEnemy.subSkills || nearEnemy.subSkills.igniteTicks === 0)
        ) {
          return { actor: me.id, type: 'subSkill', slot, targetId: nearEnemy.id };
        }
      } else if (id === 'exhaust') {
        if (
          nearEnemy !== null &&
          nearEnemyDist <= 8.2 &&
          (hpFrac <= 0.65 || nearEnemy.cast !== null) &&
          (!nearEnemy.subSkills || nearEnemy.subSkills.exhaustTicks === 0)
        ) {
          return { actor: me.id, type: 'subSkill', slot, targetId: nearEnemy.id };
        }
      } else if (id === 'teleport') {
        const fnt = TAM_LO_FOUNTAINS[me.teamId];
        if (hpFrac >= 0.85 && nearEnemyDist > 18.0 && hypot2(me.x - fnt.x, me.z - fnt.z) <= 18.0) {
          const threatenedTower = world.structures.find(
            (st) =>
              st.teamId === me.teamId &&
              isStructureActive(st) &&
              st.structureKind === 'tower' &&
              hypot2(st.x - me.x, st.z - me.z) >= 45.0 &&
              visibleEnemiesScratch.some((e) => isFighterActive(e) && hypot2(e.x - st.x, e.z - st.z) <= 12.0),
          );
          if (threatenedTower) {
            return { actor: me.id, type: 'subSkill', slot, targetId: threatenedTower.id };
          }
        }
      }
    }
    return null;
  };

  /** 96: tick since which this bot's long-cooldown skill has been ready (-1 = on cooldown). */
  let ultReadySince = -1;
  const trackUltReady = (world: World, ready: boolean): void => {
    if (!ready) ultReadySince = -1;
    else if (ultReadySince < 0 || world.tick < ultReadySince) ultReadySince = world.tick;
  };
  /** 96: hard bots keep 110-150s skills for fights of 3v3 and up; a 2v2 is enough once the skill has been idle for 90s. */
  const isUltFight = (world: World, me: FighterState, x: number, z: number): boolean => {
    const n = countTamLoFightHeroes(world, me, x, z);
    const size = Math.min(n.allies, n.enemies);
    if (size >= TAM_LO_ULT_BIG_FIGHT) return true;
    return size >= 2 && ultReadySince >= 0 && world.tick - ultReadySince >= TAM_LO_ULT_HOLD_MAX_TICKS;
  };
  /** 96: 3+ allies wait outside a tower and only this strike makes the group dive on the hero under it deadly enough. */
  const isUltDiveOpener = (world: World, me: FighterState, e: FighterState, estDmg: number): boolean => {
    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (s.teamId === me.teamId || s.structureKind !== 'tower' || s.hp <= 0) continue;
      if (hypot2(s.x - e.x, s.z - e.z) > s.attackRange) continue;
      const d = evaluateTamLoTowerGroupDecision(world, me.teamId, s, e);
      return d !== null && d.decision === 'hold' && d.participantIds.length >= 3 && d.groupBurst >= (d.targetEffHp - estDmg) * 1.15;
    }
    return false;
  };
  /** 96: outside a team fight a strike skill is only for a real kill, never for poking or finishing a nearly dead hero. */
  const isUltKill = (world: World, me: FighterState, e: FighterState, estDmg: number): boolean => {
    const eff = fighterRawEffHp(e);
    if (estDmg * 0.95 < eff) return false;
    // a healthy bot with the target in normal reach wins without it: keep it for the next team fight
    const normalReach = effectiveRange(me, NORMAL_SKILL, world.config.balance, world.config.mode) + 1.5;
    if (me.hp > me.maxHp * 0.5 && hypot2(e.x - me.x, e.z - me.z) <= normalReach) return false;
    if (eff >= estDmg * TAM_LO_ULT_MIN_OVERKILL_SHARE) return true;
    // a smaller target only when it is getting away from everyone who could finish it normally
    for (let i = 0; i < world.fighters.length; i += 1) {
      const a = world.fighters[i]!;
      if (a.teamId !== me.teamId || !isFighterActive(a)) continue;
      const reach = a.characterId === 'cungThu' ? 10 : 6;
      if (hypot2(a.x - e.x, a.z - e.z) <= reach) return false;
    }
    return eff >= estDmg * 0.2;
  };

  /** 91a: Cung Thủ bot F2 Xuyên Vân Tiễn state (<= 2 checks/sec per bot; strictly visible-only velocity tracking). */
  let lastBigArrowCheckTick = -30;
  const bigArrowEnemySamples = new Map<number, { x: number; z: number; tick: number }>();

  const maybeBigArrowCommand = (world: World, me: FighterState, tier: TamLoDifficultyTier): Command | null => {
    if (world.config.mode !== 'tamLo' || world.phase !== 'fighting' || !isFighterActive(me)) return null;
    if (me.characterId !== 'cungThu' || tier === 'easy') return null;
    if (world.tick < lastBigArrowCheckTick) {
      lastBigArrowCheckTick = -30;
      bigArrowEnemySamples.clear();
    }
    if (world.tick - lastBigArrowCheckTick < 30) return null;
    const prevTick = lastBigArrowCheckTick;
    lastBigArrowCheckTick = world.tick;

    // Sample visible enemies for deterministic velocity estimate (drop enemies no longer visible).
    const seenIds = new Set<number>();
    const velocities = new Map<number, { vx: number; vz: number }>();
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      if (!isFighterActive(e)) continue;
      seenIds.add(e.id);
      const prev = bigArrowEnemySamples.get(e.id);
      let vx = 0;
      let vz = 0;
      if (prev !== undefined && world.tick > prev.tick && world.tick - prev.tick <= 60) {
        const dtSec = (world.tick - prev.tick) / world.config.tickRate;
        vx = (e.x - prev.x) / dtSec;
        vz = (e.z - prev.z) / dtSec;
        const speed = hypot2(vx, vz);
        if (speed > 20) {
          vx = (vx / speed) * 20;
          vz = (vz / speed) * 20;
        }
      }
      velocities.set(e.id, { vx, vz });
      bigArrowEnemySamples.set(e.id, { x: e.x, z: e.z, tick: world.tick });
    }
    if (prevTick >= 0) {
      for (const id of bigArrowEnemySamples.keys()) {
        if (!seenIds.has(id)) bigArrowEnemySamples.delete(id);
      }
    }

    if (
      me.level < (XUYEN_VAN_TIEN_SKILL.minLevel ?? 1) ||
      me.rootTicks > 0 ||
      me.inv.invulnTicks > 0 ||
      me.recallTicks > 0 ||
      (me.subSkills && (me.subSkills.tpChannelTicks > 0 || me.subSkills.tpFlying)) ||
      (me.cooldowns.xuyenVanTien ?? 0) > 0 ||
      me.cast?.skillId === XUYEN_VAN_TIEN_SKILL.id ||
      me.queuedSkillId === XUYEN_VAN_TIEN_SKILL.id
    ) {
      return null;
    }

    const baseEst = tamLoUltDamage(XUYEN_VAN_TIEN_DMG_MIN, XUYEN_VAN_TIEN_DMG_MAX, me.level);
    const saveUlt = tier === 'hard' || tier === 'superHard';
    let bestTarget: FighterState | null = null;
    let bestHpFrac = Infinity;
    let bestDist = Infinity;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      if (!isFighterActive(e)) continue;
      const d = hypot2(e.x - me.x, e.z - me.z);
      if (d < 8 || d > 40) continue;
      const estDmg = Math.round(baseEst * tamLoUltFactorVsFighter(me, e));
      const targetEffHp = fighterRawEffHp(e);
      if (saveUlt) {
        if (isUltFight(world, me, e.x, e.z)) {
          if (targetEffHp - estDmg > e.maxHp * 0.5) continue;
        } else if (!isUltKill(world, me, e, estDmg) && !isUltDiveOpener(world, me, e, estDmg)) continue;
      } else if (targetEffHp - estDmg > e.maxHp * 0.25) continue;
      const hpFrac = targetEffHp / Math.max(1, e.maxHp);
      if (
        hpFrac < bestHpFrac - 1e-6 ||
        (Math.abs(hpFrac - bestHpFrac) <= 1e-6 &&
          (d < bestDist - 1e-6 || (Math.abs(d - bestDist) <= 1e-6 && bestTarget !== null && e.id < bestTarget.id)))
      ) {
        bestTarget = e;
        bestHpFrac = hpFrac;
        bestDist = d;
      }
    }
    if (!bestTarget) return null;

    const vel = velocities.get(bestTarget.id) ?? { vx: 0, vz: 0 };
    const chargeSec = XUYEN_VAN_TIEN_CHARGE_TICKS / world.config.tickRate;
    const arrowSpeed = world.config.moveSpeed * XUYEN_VAN_TIEN_SPEED_MULT;
    const t0 = chargeSec + bestDist / arrowSpeed;
    const px1 = bestTarget.x + vel.vx * t0;
    const pz1 = bestTarget.z + vel.vz * t0;
    const d1 = hypot2(px1 - me.x, pz1 - me.z);
    const t1 = chargeSec + d1 / arrowSpeed;
    const leadScale = tier === 'normal' ? 0.55 : 1.0;
    let rx = bestTarget.x + vel.vx * t1 * leadScale - me.x;
    let rz = bestTarget.z + vel.vz * t1 * leadScale - me.z;
    if (tier === 'normal') {
      const jitter = rng.nextRange(-0.08, 0.08);
      const c = Math.cos(jitter);
      const s = Math.sin(jitter);
      const jx = rx * c - rz * s;
      const jz = rx * s + rz * c;
      rx = jx;
      rz = jz;
    }
    const rLen = hypot2(rx, rz);
    if (rLen < XUYEN_VAN_TIEN_MIN_AIM_DIST) return null;
    const half = world.config.arenaHalfSize;
    const qx = quantizeWardCoord(Math.max(-half, Math.min(half, me.x + rx)));
    const qz = quantizeWardCoord(Math.max(-half, Math.min(half, me.z + rz)));
    if (hypot2(qx - me.x, qz - me.z) < XUYEN_VAN_TIEN_MIN_AIM_DIST) return null;
    return { actor: me.id, type: 'aimSkill', skillId: XUYEN_VAN_TIEN_SKILL.id, x: qx, z: qz };
  };

  /** 92: Kiếm Khách bot F2 Thiên Kiếm Giáng state (<= 2 checks/sec per bot; normal/hard/superHard; level >= 5). */
  let lastSkySwordCheckTick = -30;
  const maybeSkySwordCommands = (world: World, me: FighterState, tier: TamLoDifficultyTier): Command[] | null => {
    if (world.config.mode !== 'tamLo' || world.phase !== 'fighting' || !isFighterActive(me)) return null;
    if (me.characterId !== 'kiemKhach' || tier === 'easy' || me.level < THIEN_KIEM_MIN_LEVEL) return null;
    if (world.tick < lastSkySwordCheckTick) lastSkySwordCheckTick = -30;
    if (world.tick - lastSkySwordCheckTick < 30) return null;
    lastSkySwordCheckTick = world.tick;
    if (
      me.inv.invulnTicks > 0 ||
      me.recallTicks > 0 ||
      (me.subSkills && (me.subSkills.tpChannelTicks > 0 || me.subSkills.tpFlying)) ||
      (me.cooldowns.thienKiem ?? 0) > 0 ||
      me.cast?.skillId === THIEN_KIEM_SKILL.id ||
      me.queuedSkillId === THIEN_KIEM_SKILL.id ||
      me.chaseSkillId === THIEN_KIEM_SKILL.id
    ) {
      return null;
    }
    const baseEst = tamLoUltDamage(THIEN_KIEM_DMG_MIN, THIEN_KIEM_DMG_MAX, me.level);
    const saveUlt = tier === 'hard' || tier === 'superHard';
    let bestTarget: FighterState | null = null;
    let bestHpFrac = Infinity;
    let bestDist = Infinity;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      if (!isFighterActive(e)) continue;
      const d = hypot2(e.x - me.x, e.z - me.z);
      if (d > 7) continue;
      if (me.rootTicks > 0 && d > THIEN_KIEM_RANGE) continue;
      const estDmg = Math.round(baseEst * tamLoUltFactorVsFighter(me, e));
      const targetEffHp = fighterRawEffHp(e);
      if (saveUlt) {
        if (isUltFight(world, me, e.x, e.z)) {
          if (targetEffHp - estDmg > e.maxHp * 0.55) continue;
        } else if (!isUltKill(world, me, e, estDmg)) continue;
      } else if (targetEffHp - estDmg > e.maxHp * 0.35) continue;
      // 93b: Don't initiate a long chase (>5m) into an unsafe enemy tower when solo & target >50% HP and ult doesn't finish.
      if (d > THIEN_KIEM_RANGE && estDmg < targetEffHp && !isGapCloserAllowedForTarget(world, me, e)) continue;
      const hpFrac = targetEffHp / Math.max(1, e.maxHp);
      if (
        hpFrac < bestHpFrac - 1e-6 ||
        (Math.abs(hpFrac - bestHpFrac) <= 1e-6 &&
          (d < bestDist - 1e-6 || (Math.abs(d - bestDist) <= 1e-6 && bestTarget !== null && e.id < bestTarget.id)))
      ) {
        bestTarget = e;
        bestHpFrac = hpFrac;
        bestDist = d;
      }
    }
    if (!bestTarget) return null;
    return [
      { actor: me.id, type: 'target', targetId: bestTarget.id, autoAttack: false },
      { actor: me.id, type: 'skill', skillId: THIEN_KIEM_SKILL.id },
    ];
  };

  /**
   * 107: Đại Phu F4 Thiên Lôi Chưởng (level 5+, easy never). It hits every living enemy wherever they are, so a fight of 3v3 and up
   * anywhere on the map counts, and outside one it is only for real kills. Needs 3s of standing still: never with a foe at arm's length.
   */
  let lastThienLoiCheckTick = -30;
  const maybeThienLoiCommand = (world: World, me: FighterState, tier: TamLoDifficultyTier): Command | null => {
    if (world.config.mode !== 'tamLo' || world.phase !== 'fighting' || !isFighterActive(me)) return null;
    if (me.characterId !== 'daiPhu' || tier === 'easy' || me.level < THIEN_LOI_MIN_LEVEL) return null;
    if (world.tick < lastThienLoiCheckTick) lastThienLoiCheckTick = -30;
    if (world.tick - lastThienLoiCheckTick < 24) return null;
    lastThienLoiCheckTick = world.tick;
    if (
      (me.cooldowns.thienLoi ?? 0) > 0 ||
      me.cast?.skillId === THIEN_LOI_SKILL.id ||
      me.queuedSkillId === THIEN_LOI_SKILL.id ||
      me.inv.invulnTicks > 0 ||
      me.recallTicks > 0 ||
      (me.subSkills && (me.subSkills.tpChannelTicks > 0 || me.subSkills.tpFlying))
    ) {
      return null;
    }
    let alive = 0;
    for (const f of world.fighters) if (f.teamId !== me.teamId && isFighterActive(f)) alive += 1;
    if (alive === 0) return null;
    // standing for 3s next to a foe or under a hostile tower gets the caster killed before the strike
    const hpFrac = me.hp / Math.max(1, me.maxHp);
    let closest = Infinity;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      if (isFighterActive(e)) closest = Math.min(closest, hypot2(e.x - me.x, e.z - me.z));
    }
    if (closest < (hpFrac < 0.45 ? 9 : hpFrac < 0.7 ? 5 : 3)) return null;
    for (const s of world.structures) {
      if (s.teamId !== me.teamId && s.attackRange > 0 && isStructureActive(s) && hypot2(s.x - me.x, s.z - me.z) <= s.attackRange + 1) return null;
    }
    const each = Math.min(THIEN_LOI_MAX_PER_HERO, tamLoUltDamage(THIEN_LOI_TOTAL_MIN, THIEN_LOI_TOTAL_MAX, me.level) / alive);
    let kills = 0;
    let bigFight = false;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      if (!isFighterActive(e)) continue;
      const estDmg = Math.round(each * tamLoUltFactorVsFighter(me, e));
      const eff = fighterRawEffHp(e);
      // a nearly dead hero is left to whoever is already on it
      if (estDmg * 0.95 >= eff && eff >= estDmg * 0.3) kills += 1;
      if (bigFight || eff > e.maxHp * 0.9) continue;
      const n = countTamLoFightHeroes(world, me, e.x, e.z);
      const near = hypot2(me.x - e.x, me.z - e.z) <= TAM_LO_GROUP_FIGHT_RADIUS_M;
      if (Math.min(near ? n.allies : n.allies - 1, n.enemies) >= TAM_LO_ULT_BIG_FIGHT) bigFight = true;
    }
    const heldLong = ultReadySince >= 0 && world.tick - ultReadySince >= TAM_LO_ULT_HOLD_MAX_TICKS;
    if (!bigFight && kills < (heldLong ? 1 : 2)) return null;
    return { actor: me.id, type: 'skill', skillId: THIEN_LOI_SKILL.id };
  };

  /** 93b: Thương Khách F2 Kim Long Quyển (Tam Lộ, level >= 5, hard/normal; easy never uses it). */
  const maybeLongQuyenCommand = (world: World, me: FighterState, tier: TamLoDifficultyTier): Command | null => {
    if (world.config.mode !== 'tamLo' || world.phase !== 'fighting' || !isFighterActive(me)) return null;
    if (tier === 'easy' || me.characterId !== 'thietThuong' || me.level < LONG_QUYEN_MIN_LEVEL) return null;
    if (me.longQuyenTicks > 0 || (me.cooldowns.longQuyen ?? 0) > 0 || me.recallTicks > 0 || me.inv.invulnTicks > 0) return null;
    if (!getCharacter(me.characterId, world.config.balance, world.config.mode).skills.includes(LONG_QUYEN_SKILL.id)) return null;
    const hpFrac = me.hp / Math.max(1, me.maxHp);
    if (hpFrac < 0.35 || hardRegime === 'survive') return null;

    const f1Range = effectiveRange(me, PHONG_LOI_SKILL, world.config.balance, world.config.mode);
    const heroTriggerR = f1Range + 3.0; // ~7m (tầm F1 + 3m)
    let nearEnemyDist = Infinity;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      if (!isFighterActive(e)) continue;
      const d = hypot2(e.x - me.x, e.z - me.z);
      if (d < nearEnemyDist) nearEnemyDist = d;
    }
    if (tier === 'normal') {
      return hpFrac >= 0.4 && nearEnemyDist <= heroTriggerR
        ? { actor: me.id, type: 'skill', skillId: LONG_QUYEN_SKILL.id }
        : null;
    }
    // Hard / superHard (96): kept for team fights of 3v3 and up. Alone only to turn a close duel for our life.
    const bigFight = isUltFight(world, me, me.x, me.z);
    const closeDuel =
      hpFrac <= 0.55 &&
      world.tick - lastDamagedTick <= 48 &&
      visibleEnemiesScratch.some(
        (e) => isFighterActive(e) && hypot2(e.x - me.x, e.z - me.z) <= f1Range + 1.5 && e.hp >= e.maxHp * 0.25 && e.hp <= me.hp * 1.6,
      );
    if (
      (bigFight || closeDuel) &&
      (hardRegime === 'engage' || diveActiveThisTick) &&
      nearEnemyDist <= (diveActiveThisTick ? heroTriggerR + 2.5 : heroTriggerR)
    ) {
      return { actor: me.id, type: 'skill', skillId: LONG_QUYEN_SKILL.id };
    }
    const monsters = world.tamLo?.monsters;
    if (monsters && monsters.length > 0) {
      for (let i = 0; i < monsters.length; i += 1) {
        const m = monsters[i]!;
        if (m.hp <= 0 || !isTamLoBossKind(m.monsterKind)) continue;
        if (hypot2(m.x - me.x, m.z - me.z) > 12.0) continue;
        const fightingThisBoss =
          bossCommitLatch.on || jMode === 'objective' || me.targetId === m.id || m.targetId === me.id;
        if (!fightingThisBoss) continue;
        const contested = visibleEnemiesScratch.some(
          (e) => isFighterActive(e) && hypot2(e.x - m.x, e.z - m.z) <= 16.0,
        );
        const atBoss = countTamLoFightHeroes(world, me, m.x, m.z);
        if (contested && atBoss.allies >= 2 && atBoss.enemies >= 2) return { actor: me.id, type: 'skill', skillId: LONG_QUYEN_SKILL.id };
      }
    }
    return null;
  };

  /** 93b: Quyền Sư F4 Cuồng Khí in Tam Lộ hard/superHard: trigger at dive start or when focused while HP >= 35%. */
  const maybeCuongKhiCommand = (world: World, me: FighterState, tier: TamLoDifficultyTier): Command | null => {
    if (world.config.mode !== 'tamLo' || world.phase !== 'fighting' || !isFighterActive(me)) return null;
    if (tier !== 'hard' && tier !== 'superHard') return null;
    if (me.characterId !== 'quyenSu' || me.level < CUONG_KHI_MIN_LEVEL || me.cuongKhiTicks > 0 || (me.cooldowns.cuongKhi ?? 0) > 0) return null;
    if (me.recallTicks > 0 || me.inv.invulnTicks > 0) return null;
    if (!getCharacter(me.characterId, world.config.balance, world.config.mode).skills.includes(CUONG_KHI_SKILL.id)) return null;
    const hpFrac = me.hp / Math.max(1, me.maxHp);
    if (hpFrac < 0.35) return null;
    // Trigger immediately when starting a tower dive (virtual HP = 40% current HP, so pop while healthy!).
    const fight = countTamLoFightHeroes(world, me, me.x, me.z);
    const bigFight = isUltFight(world, me, me.x, me.z);
    if (diveActiveThisTick && !diveWaitOutsideThisTick && (bigFight || fight.allies >= 3)) {
      return { actor: me.id, type: 'skill', skillId: CUONG_KHI_SKILL.id };
    }
    // Trigger when focused / taking damage in a real fight (do NOT trigger while fleeing unpressured — saves -10% speed).
    const hitRecently = world.tick - lastDamagedTick <= 48;
    const targetedByEnemy = visibleEnemiesScratch.some(
      (e) => isFighterActive(e) && (e.targetId === me.id || e.cast?.targetId === me.id) && hypot2(e.x - me.x, e.z - me.z) <= 10.5,
    );
    const inDiveOrFight = hardRegime === 'engage' && visibleEnemiesScratch.some((e) => isFighterActive(e) && hypot2(e.x - me.x, e.z - me.z) <= 8.5);
    const enemyInFace =
      hpFrac <= 0.75 &&
      visibleEnemiesScratch.some((e) => isFighterActive(e) && hypot2(e.x - me.x, e.z - me.z) <= 6.5);
    // 96: outside a team fight only as a life saver (the virtual HP is 40% of the HP still left, so not too late).
    if (!bigFight) {
      return hitRecently && targetedByEnemy && hpFrac <= 0.5 ? { actor: me.id, type: 'skill', skillId: CUONG_KHI_SKILL.id } : null;
    }
    if ((hitRecently && targetedByEnemy) || (inDiveOrFight && (targetedByEnemy || hpFrac <= 0.85)) || enemyInFace) {
      return { actor: me.id, type: 'skill', skillId: CUONG_KHI_SKILL.id };
    }
    return null;
  };

  /** 93c: Bách Phong F3 U Minh Cốt Trận toggle state (hold >= 1.5s real, no toggle on ambush/recall). */
  const cotTranReaction = createCotTranReaction();
  const arrowDodger = createBigArrowDodger();
  const finalStand = createFinalStand();
  const corneredFight = createCorneredFight();
  let arrowDodgeTick = -1;
  let lastCotTranToggleTick = -999;
  let cotTranEmptySince = -1;
  const COT_TRAN_HOLD_TICKS = Math.round(1.5 * TAM_LO_TICKS_PER_REAL_SEC); // 72 ticks

  const maybeCotTranCommand = (world: World, me: FighterState, tier: TamLoDifficultyTier): Command | null => {
    if (world.config.mode !== 'tamLo' || world.phase !== 'fighting' || !isFighterActive(me)) return null;
    if (tier === 'easy' || me.characterId !== 'bachPhong' || me.level < COT_TRAN_MIN_LEVEL) return null;
    if ((me.cooldowns.cotTran ?? 0) > 0) return null;
    if (world.tick < lastCotTranToggleTick) lastCotTranToggleTick = -999;
    if (world.tick - lastCotTranToggleTick < COT_TRAN_HOLD_TICKS) return null;

    let heroesIn5 = 0;
    let heroesIn6 = 0;
    let canFinishSoon = false;
    const pulseDmg4 = cotTranDamageAtLevel(me.level) * 4;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      if (!isFighterActive(e)) continue;
      const d = hypot2(e.x - me.x, e.z - me.z);
      if (d <= 6.0) {
        heroesIn6 += 1;
        if (d <= 5.2) heroesIn5 += 1;
        const eff = fighterRawEffHp(e);
        if (eff <= Math.max(450, e.maxHp * 0.25, pulseDmg4)) canFinishSoon = true;
      }
    }
    // 94: only creeps that die within ~3s of pulses are worth the 90 HP/s.
    const creepReach = cotTranCreepDamageAtLevel(me.level) * 12;
    let creepsIn5 = 0;
    let creepsIn6 = 0;
    for (let i = 0; i < world.minions.length; i += 1) {
      const m = world.minions[i]!;
      if (m.teamId === me.teamId || m.hp <= 0 || m.hp > creepReach) continue;
      const d = hypot2(m.x - me.x, m.z - me.z);
      if (d <= 6.0) {
        creepsIn6 += 1;
        if (d <= 5.0) creepsIn5 += 1;
      }
    }
    const monsters = world.tamLo?.monsters;
    if (monsters) {
      for (let i = 0; i < monsters.length; i += 1) {
        const mon = monsters[i]!;
        if (mon.hp <= 0 || mon.hp > creepReach || !isActorVisibleToTeam(world, mon, me.teamId)) continue;
        const d = hypot2(mon.x - me.x, mon.z - me.z);
        if (d <= 6.0) {
          creepsIn6 += 1;
          if (d <= 5.0) creepsIn5 += 1;
        }
      }
    }

    const inBushAmbush =
      macroMode === 'ambush' ||
      (getTamLoBushIndex(me.x, me.z) >= 0 && world.tick - lastDamagedTick > 96 && me.cast === null && me.targetId === null);
    const isRecalling = me.recallTicks > 0 || macroMode === 'retreat_recall' || macroMode === 'fountain_heal';

    if (!me.cotTranOn) {
      if (isRecalling || inBushAmbush || me.rootTicks > 0 || me.inv.invulnTicks > 0 || me.hp < COT_TRAN_MIN_HP) {
        return null;
      }
      if (tier === 'normal') {
        if (me.hp >= 480 && (heroesIn5 >= 1 || (creepsIn5 >= 3 && me.hp > me.maxHp * 0.6))) {
          lastCotTranToggleTick = world.tick;
          cotTranEmptySince = -1;
          return { actor: me.id, type: 'skill', skillId: COT_TRAN_SKILL.id };
        }
        return null;
      }
      const inFight =
        hardRegime === 'engage' ||
        world.tick - lastDamagedTick <= 96 ||
        me.cast !== null ||
        (me.targetId !== null && heroesIn5 >= 1);
      const wantHero = heroesIn5 >= 1 && inFight && (me.hp >= 650 || canFinishSoon);
      const wantWave = creepsIn5 >= 3 && me.hp > me.maxHp * 0.6;
      if (wantHero || wantWave) {
        lastCotTranToggleTick = world.tick;
        cotTranEmptySince = -1;
        return { actor: me.id, type: 'skill', skillId: COT_TRAN_SKILL.id };
      }
      return null;
    }

    // Active: check turn-off conditions.
    if (heroesIn6 > 0 || creepsIn6 > 0) {
      cotTranEmptySince = -1;
    } else if (cotTranEmptySince < 0 || world.tick < cotTranEmptySince) {
      cotTranEmptySince = world.tick;
    }
    const emptyTooLong = cotTranEmptySince >= 0 && world.tick - cotTranEmptySince >= TAM_LO_TICKS_PER_REAL_SEC;
    const lowHpLeave = me.hp < 500 && !canFinishSoon;
    if (isRecalling || inBushAmbush || emptyTooLong || lowHpLeave) {
      lastCotTranToggleTick = world.tick;
      cotTranEmptySince = -1;
      return { actor: me.id, type: 'skill', skillId: COT_TRAN_SKILL.id };
    }
    return null;
  };

  const settler = createMoveSettler();
  /** 101: what an undecided bot should choose: fight the nearest enemy hero, or leave. */
  const settleContext = (world: World, me: FighterState): SettleContext => {
    let foe: FighterState | null = null;
    let foeDist = Infinity;
    for (const f of world.fighters) {
      if (f.teamId === me.teamId || !isFighterActive(f) || !isActorVisibleToTeam(world, f, me.teamId)) continue;
      const d = hypot2(f.x - me.x, f.z - me.z);
      if (d < foeDist) {
        foe = f;
        foeDist = d;
      }
    }
    const normal = getSkillFor(me, NORMAL_SKILL.id) ?? NORMAL_SKILL;
    const reach = effectiveRange(me, normal, world.config.balance, world.config.mode);
    if (foeDist > reach + 3) foe = null;
    const near = countTamLoFightHeroes(world, me, me.x, me.z);
    const hp = me.hp / Math.max(1, me.maxHp);
    const underTower = (p: FighterState): boolean =>
      world.structures.some(
        (s) =>
          s.teamId !== me.teamId &&
          s.attackRange > 0 &&
          isStructureActive(s) &&
          hypot2(p.x - s.x, p.z - s.z) <= towerDangerRadius(s) + (p === me ? 0 : reach * -0.5) &&
          !isEnemyTowerSafeToEnter(world, s, me.teamId),
      );
    const foeHp = foe === null ? 1 : foe.hp / Math.max(1, foe.maxHp);
    const shouldLeave =
      underTower(me) || (foe !== null && (near.enemies > near.allies || underTower(foe) || hp < 0.3 || (hp < 0.5 && hp < foeHp - 0.15)));
    return {
      foe,
      skillId: foe === null ? null : pickTamLoDamageSkill(me, world, foeDist, {}).skillId,
      reach,
      home: TAM_LO_FOUNTAINS[me.teamId]!,
      shouldLeave,
    };
  };
  const nextCommands = (world: World): Command[] => {
    const cmds = planCommands(world);
    if (world.config.mode !== 'tamLo' || difficulty !== 'hard' || cmds.length === 0) return cmds;
    const me = findFighterFast(world.fighters, actorId);
    if (!me) return cmds;
    // dodging a giant arrow goes first (only then: an arrow flying elsewhere on the map changes nothing here)
    const settled = arrowDodgeTick === world.tick ? cmds : settler.apply(world, me, cmds, () => settleContext(world, me));
    const steady = dropCastNudges(me, settled);
    return quickPokeTick !== world.tick ? preferTamLoSpamF1(me, steady) : steady;
  };
  const planCommands = (world: World): Command[] => {
    const core = nextCommandsCore(world);
    if (world.config.mode !== 'tamLo') return core;
    const me = findFighterFast(world.fighters, actorId);
    if (!me) return core;
    const tier = resolveTamLoTier(me, difficulty);
    const shop = shopper.commands(world, me);
    const ultId = TAM_LO_LONG_ULT_BY_CHAR[me.characterId];
    if (ultId !== undefined) {
      trackUltReady(world, isFighterActive(me) && me.level >= 5 && (me.cooldowns[ultId] ?? 0) <= 0);
    }
    const cotTranCmd = maybeCotTranCommand(world, me, tier);
    // 93b: Urgent big-arrow dodge (only for hard/superHard; only when visible arrow threatens us and is dodgeable).
    if ((tier === 'hard' || tier === 'superHard') && world.bigArrows.length > 0) {
      const dodgeCmds = arrowDodger.plan(world, me, core);
      if (dodgeCmds !== null) arrowDodgeTick = world.tick;
      if (dodgeCmds !== null) return [...shop, ...dodgeCmds];
    }
    // 94: Hard/superHard bots weigh the fight before they stand in or keep clear of an enemy U Minh Cốt Trận.
    if (tier === 'hard' || tier === 'superHard') {
      const stand = finalStand.plan(world, me, core);
      if (stand !== null) {
        const buffs = [maybeLongQuyenCommand(world, me, tier), maybeCuongKhiCommand(world, me, tier), maybeThienLoiCommand(world, me, tier), cotTranCmd].filter((c) => c !== null);
        return [...shop, ...stand, ...buffs];
      }
      const avoidCot = cotTranReaction.plan(world, me, core);
      if (avoidCot !== null) {
        return cotTranCmd && me.cotTranOn ? [...shop, ...avoidCot, cotTranCmd] : [...shop, ...avoidCot];
      }
    }
    const subCmd = maybeSubSkillCommand(world, me);
    const longQuyenCmd = maybeLongQuyenCommand(world, me, tier);
    const cuongKhiCmd = maybeCuongKhiCommand(world, me, tier);
    const extraBuffs: Command[] = [];
    if (subCmd !== null) extraBuffs.push(subCmd);
    if (longQuyenCmd !== null) extraBuffs.push(longQuyenCmd);
    if (cuongKhiCmd !== null) extraBuffs.push(cuongKhiCmd);
    if (cotTranCmd !== null) extraBuffs.push(cotTranCmd);
    if (tier === 'hard' || tier === 'superHard') {
      const cornered = corneredFight.plan(world, me, core, hardRegime === 'survive');
      if (cornered !== null) return [...shop, ...cornered, ...extraBuffs];
    }
    const withSub = extraBuffs.length === 0 ? core : [...core, ...extraBuffs];
    // 31: a committed boss fight is not interrupted by the steal / ward-break overlays.
    if (bossCommitTick === world.tick) return [...shop, ...withSub];
    // 27: last-hit steal of an enemy-contested buff / boss (overrides the plan while lurking / striking / fleeing).
    const stealCmds = maybeStealMonster(world, me, tier);
    if (stealCmds !== null) return [...shop, ...stealCmds, ...extraBuffs.filter((c) => c.type === 'skill')];
    // 26a: break a seen enemy Mắt canh within 6m while not fighting (hard / superHard always; normal 50% per ward).
    const breakCmds = maybeBreakEnemyWard(world, me, tier);
    if (breakCmds !== null) return [...shop, ...breakCmds];
    const bigArrowCmd = maybeBigArrowCommand(world, me, tier);
    if (bigArrowCmd !== null) {
      const cleaned = withSub.filter((c) => c.type !== 'move' && !(c.type === 'skill' && (c.skillId === 'lienTien' || c.skillId === 'normal')));
      return [...shop, ...cleaned, bigArrowCmd];
    }
    if (me.state === 'chase' && me.chaseSkillId === THIEN_KIEM_SKILL.id && me.targetId !== null) {
      const chaseTgt = findFighterFast(world.fighters, me.targetId);
      if (
        chaseTgt &&
        isFighterActive(chaseTgt) &&
        isActorVisibleToTeam(world, chaseTgt, me.teamId) &&
        hypot2(chaseTgt.x - me.x, chaseTgt.z - me.z) <= 7.5
      ) {
        const cleaned = withSub.filter((c) => c.type !== 'move' && c.type !== 'target' && !(c.type === 'skill' && (c.skillId === 'kiemPhap' || c.skillId === 'normal')));
        return shop.length === 0 && cleaned.length === 0 ? [] : [...shop, ...cleaned];
      }
    }
    const skySwordCmds = maybeSkySwordCommands(world, me, tier);
    if (skySwordCmds !== null) {
      const cleaned = withSub.filter((c) => c.type !== 'move' && c.type !== 'target' && !(c.type === 'skill' && (c.skillId === 'kiemPhap' || c.skillId === 'normal')));
      return [...shop, ...cleaned, ...skySwordCmds];
    }
    const thienLoiCmd = maybeThienLoiCommand(world, me, tier);
    if (thienLoiCmd !== null || me.queuedSkillId === THIEN_LOI_SKILL.id) {
      // nothing may push the charge out of the queue while the current palm finishes
      const cleaned = withSub.filter((c) => c.type !== 'move' && c.type !== 'target' && c.type !== 'skill');
      return thienLoiCmd === null ? [...shop, ...cleaned] : [...shop, ...cleaned, thienLoiCmd];
    }
    const ward = maybeWardCommand(world, me);
    if (shop.length === 0 && ward === null && extraBuffs.length === 0) return core;
    return ward === null ? [...shop, ...withSub] : [...shop, ...withSub, ward];
  };

  return {
    nextCommands,
    observeEvents,
    getAssignedRole: () => assignedRole,
    getTeamPlan: () => teamPlannerState?.plan ?? null,
    getNavReplanCount: () => navReplanCount,
    getJungleDebug: () => ({
      mode: jMode,
      camp: jCamp,
      route: jRoute.slice(),
      gankLane: jGankLane,
      gankTargetId: jGankTargetId,
      invadeCamp: jInvadeCamp,
      late: jLate,
      reason: jReason,
      lastWardReason,
    }),
    getStealDebug: () => ({
      phase: stealPhase,
      monsterId: stealMonsterId,
      reason: stealReason,
      stolen: stolenIds.slice(),
      burst: stealLastEval.burst,
      hpAtArrival: stealLastEval.atArrival,
    }),
    getHardDebug: () => ({
      regime: hardRegime,
      lockedTargetId,
      targetSwitches: targetSwitchCount,
      lastSwitchReason: lastTargetSwitchReason,
      surviveGoal: surviveGoal === null ? null : { x: surviveGoal.x, z: surviveGoal.z },
      awarenessReason: finalStand.reason ?? awarenessReason,
      pushMode: pushModeSince >= 0 ? pushReason : null,
      siege: siegeStructId !== null ? `${siegeReason}:${siegeStructId}` : siegeReason || null,
      defense: defStructId !== null ? `${defReason}:${defStructId}:${defSiteLatch.on ? 'site' : 'travel'}` : null,
      bossCommit: bossCommitLatch.on ? `${bossCommitCamp}:${bossCommitReason}` : null,
      planDecline: planDeclineLatch.on ? planDeclineReason : null,
      settling: settler.holding,
    }),
    getIntent: () => {
      if (bossCommitTick === world0Tick) return 'OBJECTIVE';
      if (jActiveTick === world0Tick && jMode !== 'none') {
        if (jMode === 'gank') return 'ROAM_GANK';
        if (jMode === 'invade') return 'INVADE';
        if (jMode === 'objective' || jMode === 'helper') return 'OBJECTIVE';
        if (jMode === 'group') return 'GROUP';
        if (jMode === 'warnBack') return 'FARM_LANE';
        return 'JUNGLE';
      }
      if (world0Tick < shopTripUntil && (macroMode === 'retreat_recall' || macroMode === 'fountain_heal')) return 'SHOP_AND_RETURN';
      switch (macroMode) {
        case 'lane':
          return 'FARM_LANE';
        case 'push':
          return 'PUSH';
        case 'defend':
          return 'DEFEND';
        case 'roam_gank':
          return 'ROAM_GANK';
        case 'retreat_recall':
        case 'fountain_heal':
          return 'RECALL';
        case 'disengage':
          return 'ESCAPE';
        case 'fight':
          return 'CHASE';
        case 'search_bush':
          return 'SEARCH_BUSH';
        case 'ambush':
          return 'AMBUSH';
      }
    },
  };
}
