import {
  BAO_DOC_V2_VULN_MULT,
  CHIEN_HON_DEALT_MULT,
  DEFAULT_CHARACTER_ID,
  NO_TAM_DEALT_MULT,
  TU_LUC_DMG_MULT,
  effectiveRange,
  getCharacter,
} from '../sim/characters';
import { RAGE_DAMAGE_DEALT_MULT } from '../sim/config';
import { bossExtraRadius, isActorActive, isFighterActive } from '../sim/entity';
import {
  BACH_PHONG_F1_BASE_DAMAGE,
  BACH_PHONG_F1_SKILL,
  CHUONG_SKILL,
  DAO_PHAP_SKILL,
  HOI_XUAN_DMG_MULT,
  KIEM_PHAP_SKILL,
  LIEN_TIEN_SKILL,
  LUOT_NINJA_SKILL,
  LUOT_SKILL,
  NHAT_KICH_SKILL,
  NORMAL_SKILL,
  PHONG_LOI_SKILL,
  SUY_NHUOC_DMG_MULT,
  SUY_NHUOC_VULN_MULT,
  THAN_CHUONG_SKILL,
  THIEN_MA_QUANG_HUYET_SKILL,
  getSkillFor,
} from '../sim/skills';
import {
  TAM_LO_BUSHES,
  TAM_LO_FOUNTAIN_RADIUS,
  TAM_LO_FOUNTAINS,
  TAM_LO_HOMES,
  TAM_LO_LANE_POLYLINES,
  TAM_LO_PRESSURE_START_TICKS,
  TAM_LO_STRUCTURES,
  TAM_LO_TICKS_PER_REAL_SEC,
  type TamLoPoint,
} from '../sim/tamLo/mapConfig';
import {
  isMinionActive,
  isStructureActive,
  isStructureInvulnerable,
  nearestPointOnLane,
} from '../sim/tamLo/tamLo';
import {
  TAM_LO_ACTIVE_ITEM_ID,
  TAM_LO_ITEM_SLOTS,
  TAM_LO_POTION_ID,
  TAM_LO_POTION_MAX,
  hasTamLoItem,
  isFighterShopping,
  quoteTamLoBuy,
} from '../sim/tamLo/items';
import { tamLoBuildFor } from '../sim/tamLo/itemBuilds';
import { getTamLoBushIndex, isActorVisibleToTeam } from '../sim/tamLo/vision';
import type {
  CombatTarget,
  Command,
  FighterState,
  MinionState,
  SimEvent,
  StructureState,
  TamLoLaneId,
  TeamId,
  World,
} from '../sim/types';
import type { AiAllyView, AiObservation, AiOpponentView, AiSelfView } from './ai';
import {
  TAM_LO_DIFFICULTY_CONFIG,
  type TamLoDifficultyTier,
  type TamLoLevelConfig,
} from './aiConfig';
import { getOpponentProfile } from './aiKnowledge';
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

export type TamLoRole = TamLoLaneId | 'roam';

export const TAM_LO_TOWER_SAFE_MARGIN = 0.75;
export const TAM_LO_TOWER_PUSH_CLEAR_RADIUS = 14.0;
export const TAM_LO_TOWER_DEFEND_RADIUS = 40.0;
export const TAM_LO_ENGAGE_TRIGGER_RADIUS = 10.0;
export const TAM_LO_ADVANTAGE_SCAN_RADIUS = 15.0;
export const TAM_LO_RECALL_SAFE_ENEMY_RADIUS = 12.0;
export const TAM_LO_RECALL_SAFE_MINION_RADIUS = 7.5;
export const TAM_LO_BUSH_AVOID_HP_FRAC = 0.5;
export const TAM_LO_LAST_SEEN_MEMORY_TICKS = 6 * TAM_LO_TICKS_PER_REAL_SEC; // 288 ticks = 6s real
export const TAM_LO_HUMAN_LANE_DETECT_TICKS = 20 * TAM_LO_TICKS_PER_REAL_SEC; // 960 ticks = 20s real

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
    const len = Math.hypot(b.x - a.x, b.z - a.z);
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
  const cx = sx / b.circles.length;
  const cz = sz / b.circles.length;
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
    Math.hypot(f.x - fnt.x, f.z - fnt.z) <= 13.5 &&
    Math.hypot(f.x - home.x, f.z - home.z) <= 16.0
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

/** Safe stay-outside radius around an unsafe enemy structure (11.5m + body extra + margin). */
export function towerDangerRadius(s: Pick<StructureState, 'attackRange' | 'radius'>): number {
  return effectiveStructureAttackRadius(s) + TAM_LO_TOWER_SAFE_MARGIN;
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
export function isEnemyTowerSafeToEnter(
  world: Pick<World, 'minions'>,
  s: StructureState,
  teamId: TeamId,
): boolean {
  if (s.teamId === teamId || !isStructureActive(s)) return true;
  if (s.structureKind === 'barracks') return true; // 16an: barracks never shoot
  if (s.targetId === null) return false;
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
  const def = getCharacter(self.characterId, world.config.balance);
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
      const dSelf = Math.hypot(s.x - self.x, s.z - self.z);
      const dEnemy = nearestVisibleEnemy
        ? Math.hypot(s.x - nearestVisibleEnemy.x, s.z - nearestVisibleEnemy.z)
        : Infinity;
      if (dSelf <= 14.0 || dEnemy <= 13.0) {
        nearAllyTower = true;
      }
    } else {
      const dSelf = Math.hypot(s.x - self.x, s.z - self.z);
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
 * From 8:00 real onward, picks the lane with the weakest alive vulnerable enemy tower
 * (lowest HP; if all enemy towers are down, returns `'mid'` to push the Nexus).
 */
export function pickTamLoWeakestEnemyLane(world: Pick<World, 'structures'>, enemyTeam: TeamId): TamLoLaneId {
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
  return 'mid';
}

// ---------------------------------------------------------------------------------------------------------------------
// Safe clamping & obstacle/tower-aware steering
// ---------------------------------------------------------------------------------------------------------------------

interface AvoidCircle {
  readonly x: number;
  readonly z: number;
  readonly r: number;
}

export interface TamLoClampOpts {
  readonly allowDiveStructureId?: number | null;
  readonly suspectedBushes?: ReadonlySet<number>;
  readonly avoidSuspectedBushes?: boolean;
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
  const base = clampSafeArenaPoint(x, z, world.config.arenaHalfSize, world.config.obstacles);
  let px = base.x;
  let pz = base.z;
  const limit = Math.max(2, world.config.arenaHalfSize - 1.1);
  const clampCoord = (v: number) => Math.max(-limit, Math.min(limit, v));

  const pushOut = (cx: number, cz: number, safeR: number): void => {
    const dx = px - cx;
    const dz = pz - cz;
    const d = Math.hypot(dx, dz);
    if (d < safeR) {
      if (d > 1e-4) {
        px = clampCoord(cx + (dx / d) * safeR);
        pz = clampCoord(cz + (dz / d) * safeR);
      } else {
        const home = TAM_LO_HOMES[selfTeamId];
        const hx = home.x - cx;
        const hz = home.z - cz;
        const hd = Math.hypot(hx, hz) || 1;
        px = clampCoord(cx + (hx / hd) * safeR);
        pz = clampCoord(cz + (hz / hd) * safeR);
      }
    }
  };

  const enemyFountain = TAM_LO_FOUNTAINS[selfTeamId === 0 ? 1 : 0];
  for (let pass = 0; pass < 3; pass += 1) {
    for (let i = 0; i < world.config.obstacles.length; i += 1) {
      const obs = world.config.obstacles[i]!;
      pushOut(obs.x, obs.z, obs.r + 0.72);
    }
    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (!isStructureActive(s)) continue;
      pushOut(s.x, s.z, s.radius + 0.78);
      if (s.teamId !== selfTeamId) {
        const allowDive =
          opts?.allowDiveStructureId === s.id && isEnemyTowerSafeToEnter(world, s, selfTeamId);
        if (!allowDive) {
          pushOut(s.x, s.z, towerDangerRadius(s));
        }
      }
    }
    pushOut(enemyFountain.x, enemyFountain.z, TAM_LO_FOUNTAIN_RADIUS + 1.25);

    if (opts?.avoidSuspectedBushes && opts.suspectedBushes && opts.suspectedBushes.size > 0) {
      for (const bi of opts.suspectedBushes) {
        const bush = TAM_LO_BUSHES[bi];
        if (!bush) continue;
        for (const c of bush.circles) {
          pushOut(c.x, c.z, c.r + 0.55);
        }
      }
    }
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
    if (!isStructureActive(s)) continue;
    circles.push({ x: s.x, z: s.z, r: s.radius + 0.9 });
    if (s.teamId !== selfTeamId) {
      const allowDive =
        opts?.allowDiveStructureId === s.id && isEnemyTowerSafeToEnter(world, s, selfTeamId);
      if (!allowDive) {
        circles.push({ x: s.x, z: s.z, r: towerDangerRadius(s) });
      }
    }
  }
  const enemyFountain = TAM_LO_FOUNTAINS[selfTeamId === 0 ? 1 : 0];
  circles.push({ x: enemyFountain.x, z: enemyFountain.z, r: TAM_LO_FOUNTAIN_RADIUS + 1.25 });

  if (opts?.avoidSuspectedBushes && opts.suspectedBushes && opts.suspectedBushes.size > 0) {
    for (const bi of opts.suspectedBushes) {
      const bush = TAM_LO_BUSHES[bi];
      if (!bush) continue;
      for (const c of bush.circles) {
        circles.push({ x: c.x, z: c.z, r: c.r + 0.55 });
      }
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
  const segLen = Math.hypot(dx, dz);
  if (segLen <= 0.4) return safeDest;

  const circles = collectAvoidCircles(world, self.teamId, opts);

  let firstIdx = -1;
  let firstT = Infinity;
  for (let i = 0; i < circles.length; i += 1) {
    const c = circles[i]!;
    // Already inside this circle (e.g. escaping tower range): walk straight out instead of detouring sideways.
    if (Math.hypot(sx - c.x, sz - c.z) < c.r) continue;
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
      if (Math.hypot(j.x - sx, j.z - sz) < 6 || Math.hypot(j.x - safeDest.x, j.z - safeDest.z) < 6) {
        continue;
      }
      if (isSegmentClear(sx, sz, j.x, j.z, circles) && isSegmentClear(j.x, j.z, safeDest.x, safeDest.z, circles)) {
        const cost = Math.hypot(j.x - sx, j.z - sz) + Math.hypot(safeDest.x - j.x, safeDest.z - j.z);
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
    const d1 = Math.hypot(cand.x - sx, cand.z - sz);
    if (d1 < 0.35) continue;
    const d2 = Math.hypot(safeDest.x - cand.x, safeDest.z - cand.z);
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
  const rLen = Math.hypot(rx, rz) || 1;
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
      const d = Math.hypot(e.x - s.x, e.z - s.z);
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
          (e) => e.id === rec.attackerId && Math.hypot(e.x - s.x, e.z - s.z) <= 18.0,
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
    const d = Math.hypot(a.structure.x - self.x, a.structure.z - self.z);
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
    const d = Math.hypot(bestAtk.structure.x - f.x, bestAtk.structure.z - f.z);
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
        if (Math.hypot(bm.cx - s.x, bm.cz - s.z) <= towerDangerRadius(s) + 1.0) {
          inUnsafeTower = true;
          break;
        }
      }
    }
    if (inUnsafeTower) continue;
    const dist = Math.hypot(bm.cx - nearX, bm.cz - nearZ) + bm.laneDist * 0.4;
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

      const travelDist = Math.hypot(e.x - self.x, e.z - self.z);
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
}

export function createTamLoShopper(): TamLoShopper {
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
        }
      }
      if (dead || world.phase !== 'fighting') return cmds;
      const hpFrac = self.hp / Math.max(1, self.maxHp);
      if (!atHome && hpFrac < TAM_LO_AI_POTION_HP_FRAC && inv.potions > 0 && inv.potionHealTicks <= 0) {
        cmds.push({ actor: self.id, type: 'useItem', kind: 'potion' });
      }
      if (hpFrac < TAM_LO_AI_ACTIVE_HP_FRAC && hasTamLoItem(self, TAM_LO_ACTIVE_ITEM_ID) && inv.activeCd <= 0) {
        // Under attack by an enemy hero in range.
        for (const f of world.fighters) {
          if (f.teamId === self.teamId || !isFighterActive(f)) continue;
          if (f.targetId === self.id && Math.hypot(f.x - self.x, f.z - self.z) <= 14) {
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
  };
}

export interface TamLoBrainParams {
  readonly difficulty: AiDifficulty;
  readonly actorId: number;
  readonly seed: number;
  readonly personality?: TlcBotPersonality;
  readonly execCombat: (
    obs: AiObservation,
    clampPoint: (x: number, z: number) => { x: number; z: number },
  ) => Command[];
  readonly resetCombatState: () => void;
}

export interface TamLoAiBrain {
  nextCommands(world: World): Command[];
  observeEvents(events: readonly SimEvent[]): void;
  getAssignedRole(): TamLoRole | null;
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
    effectiveRange(self, sk, world.config.balance) + Math.max(0, sRadius - 0.45);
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

  // Brain-local visibility memory (max 6s real) & structure hit log
  const lastSeenEnemies = new Map<number, LastSeenEnemyRecord>();
  const recentStructHits = new Map<number, { attackerId: number; tick: number }>();
  const suspectedBushes = new Set<number>();

  // Macro state & hysteresis
  type MacroMode =
    | 'fight'
    | 'disengage'
    | 'retreat_recall'
    | 'fountain_heal'
    | 'defend'
    | 'push'
    | 'ambush'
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

  // Reusable scratch buffers
  const visibleEnemiesScratch: FighterState[] = [];
  const visibleMinionsScratch: MinionState[] = [];
  const nearbyAlliesScratch: AiAllyView[] = [];
  const nearbyEnemiesScratch: AiOpponentView[] = [];
  const selfViewScratch = {} as Mutable<AiSelfView>;
  const sepScratch = { x: 0, z: 0 };

  const resetEphemeralState = (fullReset: boolean): void => {
    wasFighting = false;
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
    if (fullReset) {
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
        lastSeenEnemies.delete(ev.actor);
      } else if (ev.type === 'hit' && ev.targetId >= 200 && ev.targetId < 300) {
        recentStructHits.set(ev.targetId, { attackerId: ev.actor, tick: ev.tick });
      }
    }
  };

  const updateVisibilityMemory = (world: World, self: FighterState): void => {
    visibleEnemiesScratch.length = 0;
    visibleMinionsScratch.length = 0;

    for (let i = 0; i < world.fighters.length; i += 1) {
      const f = world.fighters[i]!;
      if (f.teamId === self.teamId || !isFighterActive(f)) continue;
      if (isActorVisibleToTeam(world, f, self.teamId)) {
        visibleEnemiesScratch.push(f);
        lastSeenEnemies.set(f.id, {
          x: f.x,
          z: f.z,
          hp: f.hp,
          maxHp: f.maxHp,
          tick: world.tick,
          bushIdx: getTamLoBushIndex(f.x, f.z),
        });
      }
    }

    for (let i = 0; i < world.minions.length; i += 1) {
      const m = world.minions[i]!;
      if (m.teamId === self.teamId || !isMinionActive(m)) continue;
      if (isActorVisibleToTeam(world, m, self.teamId)) {
        visibleMinionsScratch.push(m);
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
        for (const bm of BUSH_META) {
          if (bm.id === myBush) continue;
          if (Math.hypot(rec.x - bm.cx, rec.z - bm.cz) <= 6.5) {
            suspectedBushes.add(bm.id);
          }
        }
      }
    }
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      const bi = getTamLoBushIndex(e.x, e.z);
      if (bi >= 0 && bi !== myBush) {
        suspectedBushes.add(bi);
      }
    }

    // Prune stale structure hit records (> 150 ticks)
    for (const [sid, rec] of recentStructHits) {
      if (world.tick - rec.tick > 150) {
        recentStructHits.delete(sid);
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
      const d = Math.hypot(s.x - self.x, s.z - self.z);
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
    const len = Math.hypot(dirX, dirZ);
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
  ): { x: number; z: number } => {
    const anchor = findNearestOwnSafeAnchor(world, self, laneHint);
    const toAnchorX = anchor.x - self.x;
    const toAnchorZ = anchor.z - self.z;
    const toAnchorLen = Math.hypot(toAnchorX, toAnchorZ);

    if (cfg.bushRetreatEscape && toAnchorLen > 8.0) {
      let bestBush: BushMeta | null = null;
      let bestBushDist = Infinity;
      for (const bm of BUSH_META) {
        if (suspectedBushes.has(bm.id)) continue;
        const bx = bm.cx - self.x;
        const bz = bm.cz - self.z;
        const bd = Math.hypot(bx, bz);
        if (bd < 2.0 || bd > Math.min(20.0, toAnchorLen)) continue;
        // Must generally lead toward safety (positive dot toward anchor) and not through enemy tower
        const dot = (bx * toAnchorX + bz * toAnchorZ) / (bd * toAnchorLen);
        if (dot < 0.35) continue;
        let unsafe = false;
        for (const s of world.structures) {
          if (s.teamId !== self.teamId && isStructureActive(s)) {
            if (Math.hypot(bm.cx - s.x, bm.cz - s.z) <= towerDangerRadius(s)) {
              unsafe = true;
              break;
            }
          }
        }
        if (unsafe) continue;
        if (bd < bestBushDist) {
          bestBushDist = bd;
          bestBush = bm;
        }
      }
      if (bestBush) {
        return { x: bestBush.cx, z: bestBush.cz };
      }
    }
    return anchor;
  };

  const issueSafeMove = (
    self: FighterState,
    world: World,
    destX: number,
    destZ: number,
    cmds: Command[],
    opts?: TamLoClampOpts,
    applySep = true,
  ): void => {
    // Anti-stuck recovery override if move stalled against obstacles
    if (world.tick <= stuckUntilTick) {
      const fnt = TAM_LO_HOMES[self.teamId];
      const dx = destX - self.x;
      const dz = destZ - self.z;
      const len = Math.hypot(dx, dz) || Math.hypot(fnt.x - self.x, fnt.z - self.z) || 1;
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

    let wp = steerTamLoDestination(self, destX, destZ, world, opts);
    if (applySep) {
      const sepLen = computeAllySeparation(self, world.fighters, sepScratch, TLC_ALLY_SEPARATION_RADIUS);
      if (sepLen > 0.05) {
        wp = clampSafeTamLoPoint(wp.x + sepScratch.x * 0.75, wp.z + sepScratch.z * 0.75, world, self.teamId, opts);
      }
    }
    if (Math.hypot(wp.x - self.x, wp.z - self.z) <= 0.4) {
      return;
    }
    const needNewMove =
      self.state !== 'move' ||
      self.moveTarget === null ||
      Math.hypot(self.moveTarget.x - wp.x, self.moveTarget.z - wp.z) > 1.6 ||
      world.tick - lastMoveIssuedTick >= 10;
    if (needNewMove) {
      lastMoveIssuedTick = world.tick;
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
    if (self.recallTicks > 0 || self.kinhCongTicks > 0 || (self.cooldowns.kinhCong ?? 0) > 0) return;
    if (!getCharacter(self.characterId, world.config.balance).skills.includes('kinhCong')) return;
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
      const d = Math.hypot(e.x - self.x, e.z - self.z);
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
      const d = Math.hypot(m.x - self.x, m.z - self.z);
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
    let best: FighterState | null = null;
    let bestScore = -Infinity;
    for (let i = 0; i < visibleEnemiesScratch.length; i += 1) {
      const e = visibleEnemiesScratch[i]!;
      const d = Math.hypot(e.x - self.x, e.z - self.z);
      if (d > maxRange) continue;

      // Avoid picking an enemy deep inside an unsafe enemy tower if we're melee
      const selfRange = getCharacter(self.characterId, world.config.balance).attackRange ?? 2.2;
      let insideUnsafeTower = false;
      if (selfRange < 5.0) {
        for (const s of world.structures) {
          if (s.teamId !== self.teamId && isStructureActive(s) && !isEnemyTowerSafeToEnter(world, s, self.teamId)) {
            if (Math.hypot(e.x - s.x, e.z - s.z) < towerDangerRadius(s) - 0.5) {
              insideUnsafeTower = true;
              break;
            }
          }
        }
      }
      if (insideUnsafeTower && e.hp > 220) continue;

      const effHp = e.hp + e.shield;
      const hpFrac = effHp / Math.max(1, e.maxHp);
      const profile = getOpponentProfile(e.characterId, isV2 ? 'v2' : 'v1');

      let score = 100 - d * 6;
      if (cfg.focusFinishLowHp) {
        score += (1 - hpFrac) * 140;
        if (effHp <= 300) score += 90;
      } else {
        score += (1 - hpFrac) * 35;
      }
      if (self.kepBank?.targetId === e.id) score += 120;
      if (self.tocKichTargetId === e.id && self.tocKichActive) score += 100;
      if (!profile.hasDodge) score += 15;
      if (score > bestScore + 1e-6 || (Math.abs(score - bestScore) <= 1e-6 && (!best || e.id < best.id))) {
        bestScore = score;
        best = e;
      }
    }
    return best;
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
      self: selfView,
      opponent: oppView,
      allies: nearbyAlliesScratch,
      enemies: nearbyEnemiesScratch,
    };
  };

  const findThreateningEnemyStructure = (world: World, self: FighterState): StructureState | null => {
    let worst: StructureState | null = null;
    let worstDist = Infinity;
    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (s.teamId === self.teamId || !isStructureActive(s)) continue;
      const d = Math.hypot(self.x - s.x, self.z - s.z);
      const targetedByTower = s.targetId === self.id;
      const unsafeInside = d <= towerDangerRadius(s) && !isEnemyTowerSafeToEnter(world, s, self.teamId);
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
    const d = Math.hypot(dx, dz);
    let standX = self.x;
    let standZ = self.z;
    if (d > normalRange - 0.15 && d > 1e-4) {
      const need = Math.max(0.4, normalRange - 0.25);
      standX = m.x + (dx / d) * need;
      standZ = m.z + (dz / d) * need;
    }
    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (s.teamId === self.teamId || !isStructureActive(s)) continue;
      if (isEnemyTowerSafeToEnter(world, s, self.teamId)) continue;
      if (Math.hypot(standX - s.x, standZ - s.z) <= towerDangerRadius(s)) {
        return false;
      }
    }
    const enemyFnt = TAM_LO_FOUNTAINS[self.teamId === 0 ? 1 : 0];
    if (Math.hypot(standX - enemyFnt.x, standZ - enemyFnt.z) <= TAM_LO_FOUNTAIN_RADIUS + 1.2) {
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
    for (let i = 0; i < world.structures.length; i += 1) {
      const s = world.structures[i]!;
      if (s.teamId === self.teamId || !isStructureActive(s) || isStructureInvulnerable(world, s)) continue;
      const d = Math.hypot(s.x - self.x, s.z - self.z);
      const onLane = s.lane === activeLane || (s.structureKind === 'nexus' && d <= 42);
      if (!onLane) continue;
      if (!isEnemyTowerSafeToEnter(world, s, self.teamId)) continue;
      let enemyNearStruct = false;
      for (let j = 0; j < visibleEnemiesScratch.length; j += 1) {
        const e = visibleEnemiesScratch[j]!;
        if (Math.hypot(e.x - s.x, e.z - s.z) <= TAM_LO_TOWER_PUSH_CLEAR_RADIUS + RANGE_EPS) {
          enemyNearStruct = true;
          break;
        }
      }
      if (enemyNearStruct) continue;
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

  const shopper = createTamLoShopper();

  const nextCommandsCore = (world: World): Command[] => {
    if (world.phase !== 'fighting') {
      if (wasFighting || world.round !== lastRound) {
        resetEphemeralState(world.round !== lastRound || world.tick === 0);
      }
      return [];
    }

    const self = findFighterFast(world.fighters, actorId);
    if (!self || !isFighterActive(self)) {
      if (wasFighting) {
        resetEphemeralState(false);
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

    const tier = resolveTamLoTier(self, difficulty);
    const cfg = TAM_LO_DIFFICULTY_CONFIG[tier];

    // Update anti-stuck check every 16 ticks while actively trying to move
    if (self.state === 'move' && self.rootTicks === 0 && self.cast === null && self.recallTicks === 0) {
      if (stuckCheckTick < 0 || world.tick - stuckCheckTick >= 16) {
        const moved = Math.hypot(self.x - stuckCheckX, self.z - stuckCheckZ);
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

    // 1. Collect strictly visible world information & update role assignment
    updateVisibilityMemory(world, self);
    updateTeamRoles(world, self);

    const selfHpFrac = self.hp / Math.max(1, self.maxHp);
    const avoidBushes = selfHpFrac < TAM_LO_BUSH_AVOID_HP_FRAC;
    const myRole: TamLoRole = assignedRole ?? 'mid';
    const baseLane: TamLoLaneId = myRole === 'roam' ? 'mid' : myRole;
    const elapsed = world.tamLo?.elapsedTicks ?? world.tick;
    const activeLane: TamLoLaneId =
      cfg.groupPushAt8Min && elapsed >= TAM_LO_PRESSURE_START_TICKS
        ? pickTamLoWeakestEnemyLane(world, self.teamId === 0 ? 1 : 0)
        : baseLane;

    const { enemy: nearestVisEnemy, dist: nearestVisEnemyDist } = findNearestVisibleEnemyHero(self);

    // 2. EMERGENCY: Active Recall channel protection
    if (self.recallTicks > 0) {
      const threatClose = nearestVisEnemy !== null && nearestVisEnemyDist <= 8.5;
      const towerThreat = findThreateningEnemyStructure(world, self) !== null;
      if (threatClose || towerThreat) {
        const retreatDest = pickRetreatDestination(world, self, cfg, activeLane);
        const cmds: Command[] = [];
        issueSafeMove(self, world, retreatDest.x, retreatDest.z, cmds, {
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
      const awayLen = Math.hypot(awayX, awayZ);
      const home = TAM_LO_HOMES[self.teamId];
      const safeDist = towerDangerRadius(structThreat) + 1.5;
      const escX =
        awayLen > 0.2
          ? structThreat.x + (awayX / awayLen) * safeDist
          : structThreat.x + ((home.x - structThreat.x) / (Math.hypot(home.x - structThreat.x, home.z - structThreat.z) || 1)) * safeDist;
      const escZ =
        awayLen > 0.2
          ? structThreat.z + (awayZ / awayLen) * safeDist
          : structThreat.z + ((home.z - structThreat.z) / (Math.hypot(home.x - structThreat.x, home.z - structThreat.z) || 1)) * safeDist;
      const cmds: Command[] = [];
      issueSafeMove(self, world, escX, escZ, cmds, {
        suspectedBushes,
        avoidSuspectedBushes: avoidBushes,
      });
      return cmds;
    }

    const ownFountain = TAM_LO_FOUNTAINS[self.teamId];
    const distToOwnFountain = Math.hypot(self.x - ownFountain.x, self.z - ownFountain.z);
    if (healingToFull && self.hp >= self.maxHp) {
      healingToFull = false;
    }

    // 4. Retreat & Recall when HP below difficulty threshold (or finishing heal at fountain)
    if (selfHpFrac < cfg.retreatHpFrac || healingToFull) {
      if (selfHpFrac < cfg.retreatHpFrac) {
        healingToFull = true;
      }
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
      const safeToRecall =
        nearestVisEnemyDist > TAM_LO_RECALL_SAFE_ENEMY_RADIUS &&
        nearestEnemyMinionDist > TAM_LO_RECALL_SAFE_MINION_RADIUS &&
        self.cast === null;

      if (safeToRecall) {
        return [{ actor: self.id, type: 'recall' }];
      }

      const cmds: Command[] = [];
      const retreatDest = pickRetreatDestination(world, self, cfg, activeLane);
      issueSafeMove(self, world, retreatDest.x, retreatDest.z, cmds, {
        suspectedBushes,
        avoidSuspectedBushes: true,
      });
      maybeAddKinhCong(self, world, cmds, nearestVisEnemyDist <= TAM_LO_RECALL_SAFE_ENEMY_RADIUS, 0);
      return cmds;
    }

    // 4b. 16am: enough gold for the next build item -> recall to the fountain shop (rarely, only when safe).
    if (
      world.tamLo !== undefined &&
      self.cast === null &&
      nearestVisEnemyDist > TAM_LO_RECALL_SAFE_ENEMY_RADIUS &&
      findNearestVisibleEnemyMinionDist(self) > TAM_LO_RECALL_SAFE_MINION_RADIUS &&
      shopper.wantsShopRecall(world, self)
    ) {
      shopper.noteRecall(world.tick);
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

        // Check defending allied structures (Rule 6)
        const defendInfo = selectTowerDefenseAssignment({
          world,
          self,
          visibleEnemies: visibleEnemiesScratch,
          roles: assignedTeamRoles,
          recentStructHits,
        });

        // Check combat within 10m (or 11m if holding active kẹp bank)
        const combatCheckRange =
          self.kepBank !== null ? 11.2 : TAM_LO_ENGAGE_TRIGGER_RADIUS;
        const heroTarget = pickBestVisibleHeroTarget(self, world, cfg, combatCheckRange);
        const holdHeroFight =
          macroMode === 'fight' &&
          world.tick - macroModeEnteredTick < 18 &&
          heroTarget !== null;

        if (heroTarget !== null) {
          const adv = computeTamLoCombatAdvantage({
            self,
            world,
            visibleEnemies: visibleEnemiesScratch,
            nearestVisibleEnemy: heroTarget,
          });
          const canFinishLow =
            !adv.nearUnsafeEnemyTower &&
            heroTarget.hp + heroTarget.shield <= 260 &&
            selfHpFrac >= cfg.retreatHpFrac + 0.08;
          const defendUnderOwnTower = defendInfo !== null && adv.nearAllyTower;
          if (adv.advantage >= cfg.engageAdvantageThreshold || canFinishLow || defendUnderOwnTower || holdHeroFight) {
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
          const distAttacker = Math.hypot(defendInfo.attacker.x - self.x, defendInfo.attacker.z - self.z);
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
            const ad = Math.hypot(ax - sx, az - sz) || 1;
            cachedDest = {
              x: sx + ((ax - sx) / ad) * 3.5,
              z: sz + ((az - sz) / ad) * 3.5,
            };
          }
        } else {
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
              const dEnemy = Math.hypot(opp.target.x - self.x, opp.target.z - self.z);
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
        }
      }
    }

    const clampOpts: TamLoClampOpts = {
      allowDiveStructureId: cachedAllowDiveStructId,
      suspectedBushes,
      avoidSuspectedBushes: avoidBushes,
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
                if (Math.hypot(target.x - s.x, target.z - s.z) <= towerDangerRadius(s)) {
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
        const tDist = Math.hypot(target.x - self.x, target.z - self.z);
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

    if (macroMode === 'defend') {
      const target =
        cachedTargetId !== null ? findFighterFast(world.fighters, cachedTargetId) : undefined;
      if (target && isFighterActive(target) && isActorVisibleToTeam(world, target, self.teamId)) {
        const d = Math.hypot(target.x - self.x, target.z - self.z);
        if (d <= 11.0) {
          const obs = buildTamLoCombatObs(self, target, world);
          return execCombat(obs, clampPointFn);
        }
      }
      if (cachedDest !== null) {
        const cmds: Command[] = [];
        issueSafeMove(self, world, cachedDest.x, cachedDest.z, cmds, clampOpts);
        maybeAddKinhCong(self, world, cmds, true, 0);
        return cmds;
      }
    }

    if (macroMode === 'push' && cachedTargetId !== null) {
      const s = world.structures.find((st) => st.id === cachedTargetId);
      if (s && isStructureActive(s) && !isStructureInvulnerable(world, s) && isEnemyTowerSafeToEnter(world, s, self.teamId)) {
        const cmds: Command[] = [];
        if (self.targetId !== s.id) {
          cmds.push({ actor: self.id, type: 'target', targetId: s.id, autoAttack: false });
        }
        if (self.cast !== null) {
          return cmds;
        }
        const dist = Math.hypot(s.x - self.x, s.z - self.z);
        const skillId = pickStructureAttackSkill(self, dist, world);
        const sk = getSkillFor(self, skillId);
        const effRange = (sk ? effectiveRange(self, sk, world.config.balance) : 2.2) + bossExtraRadius(s);
        if (dist <= effRange + 0.05) {
          cmds.push({ actor: self.id, type: 'skill', skillId });
        } else {
          issueSafeMove(self, world, s.x, s.z, cmds, {
            allowDiveStructureId: s.id,
            suspectedBushes,
            avoidSuspectedBushes: avoidBushes,
          });
        }
        return cmds;
      }
    }

    if (macroMode === 'ambush' && cachedDest !== null) {
      const cmds: Command[] = [];
      const dBush = Math.hypot(cachedDest.x - self.x, cachedDest.z - self.z);
      if (dBush > 1.8) {
        issueSafeMove(self, world, cachedDest.x, cachedDest.z, cmds, clampOpts);
      } else if (world.tick - lastPatrolFlipTick >= 140 && self.state !== 'move') {
        lastPatrolFlipTick = world.tick;
        patrolSign = -patrolSign;
        issueSafeMove(self, world, cachedDest.x + patrolSign * 1.1, cachedDest.z - patrolSign * 1.1, cmds, clampOpts);
      }
      return cmds;
    }

    // 7. Default 'lane' mode: Farm minions (last-hit priority) + wave positioning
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
    const normalRange = effectiveRange(self, normalSkill, world.config.balance);

    // Search visible enemy minions to last-hit or clear safely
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
      const d = Math.hypot(m.x - self.x, m.z - self.z);
      const searchCap = Math.max(normalRange + 5.5, 11.5);
      if (d > searchCap) continue;

      const nearAllyWave = leadAllyMinion !== null && Math.hypot(m.x - leadAllyMinion.x, m.z - leadAllyMinion.z) <= 9.0;
      const nearOwnTower = myTower !== undefined && Math.hypot(m.x - myTower.x, m.z - myTower.z) <= 15.0;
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

      if (d <= Math.max(normalRange + 3.0, 6.5) && d < nearestSafeMinionDist) {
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
      const d = Math.hypot(chosenMinion.x - self.x, chosenMinion.z - self.z);
      if (d <= normalRange) {
        cmds.push({ actor: self.id, type: 'skill', skillId: 'normal' });
      } else {
        const dx = self.x - chosenMinion.x;
        const dz = self.z - chosenMinion.z;
        const len = d || 1;
        const standR = Math.max(0.4, normalRange - 0.25);
        issueSafeMove(
          self,
          world,
          chosenMinion.x + (dx / len) * standR,
          chosenMinion.z + (dz / len) * standR,
          cmds,
          clampOpts,
        );
      }
      return cmds;
    }

    // No minion target to attack -> move to lane posture
    const desiredProg = hasWaveAhead
      ? Math.max(8, leadAllyMinionProg + cfg.standDepthOffsetM)
      : holdProgress + cfg.pushWithoutWaveMarginM;
    const selfProj = projectOntoTeamLane(self.x, self.z, self.teamId, activeLane);

    // SuperHard laner bush ambush when waiting safely at >=50% HP near a lane bush
    if (cfg.lanerBushAmbush && !avoidBushes && !hasWaveAhead && selfProj.distToLane <= 12) {
      const targetPtPreview = pointAtLaneProgress(self.teamId, activeLane, desiredProg);
      const bush = pickSafeBushNearLane(
        world,
        self.teamId,
        activeLane,
        targetPtPreview.x,
        targetPtPreview.z,
        suspectedBushes,
        avoidBushes,
      );
      if (bush && Math.hypot(bush.cx - self.x, bush.cz - self.z) <= 18) {
        const cmds: Command[] = [];
        const dBush = Math.hypot(bush.cx - self.x, bush.cz - self.z);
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

    // If far off-lane or behind lane waypoint (e.g. Top/Bot corner), step along lane waypoints cleanly
    let destPt: TamLoPoint;
    if (selfProj.distToLane <= 10 && Math.abs(desiredProg - selfProj.progress) > 20) {
      const stepProg =
        desiredProg > selfProj.progress
          ? Math.min(desiredProg, selfProj.progress + 18)
          : Math.max(desiredProg, selfProj.progress - 18);
      destPt = pointAtLaneProgress(self.teamId, activeLane, stepProg);
    } else {
      destPt = pointAtLaneProgress(self.teamId, activeLane, desiredProg);
    }

    const cmds: Command[] = [];
    const distToDest = Math.hypot(destPt.x - self.x, destPt.z - self.z);
    if (distToDest > 2.2) {
      issueSafeMove(self, world, destPt.x, destPt.z, cmds, clampOpts);
      maybeAddKinhCong(self, world, cmds, false, distToDest);
    } else if (world.tick - lastPatrolFlipTick >= 120 && self.state !== 'move') {
      // Gentle micro-step behind tower/wave so bot stays responsive and never freezes >5s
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

  const nextCommands = (world: World): Command[] => {
    const core = nextCommandsCore(world);
    if (world.config.mode !== 'tamLo') return core;
    const me = findFighterFast(world.fighters, actorId);
    if (!me) return core;
    const shop = shopper.commands(world, me);
    return shop.length === 0 ? core : [...shop, ...core];
  };

  return {
    nextCommands,
    observeEvents,
    getAssignedRole: () => assignedRole,
  };
}
