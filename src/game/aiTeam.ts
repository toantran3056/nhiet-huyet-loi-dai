import { getCharacter } from '../sim/characters';
import {
  TLC_LEFT_GATE_CORRIDOR_RECT,
  TLC_LEFT_WAIT_WALK_RECT,
  TLC_MAIN_WALK_RECT,
  TLC_RIGHT_GATE_CORRIDOR_RECT,
  TLC_RIGHT_WAIT_WALK_RECT,
} from '../sim/config';
import { BAO_DOC_SKILL } from '../sim/skills';
import { nearestTamLoWalkablePoint } from '../sim/tamLo/nav';
import type { ArenaObstacle, ArenaRect, BalanceId, FighterPhaseState, SimMatchMode, TeamId } from '../sim/types';
import { getOpponentProfile } from './aiKnowledge';

export const TEAM_RECALC_TICKS = 10;
export const TEAM_MIN_HOLD_TICKS = 30;
export const TEAM_STICKY_BONUS = 180;
export const TEAM_HOLD_LOCK_BONUS = 450;
export const MAX_AI_PER_TARGET = 3;
export const WEAK_FINISH_AI_CAP = 2;
export const WEAK_FINISH_HP = 220;

export const TEAM_WEAK_HP_ABS = 450;
export const TEAM_WEAK_HP_RATIO = 0.45;
export const TEAM_REACHABLE_DIST = 15.0;
export const TEAM_TOO_FAR_DIST = 16.5;

const BAO_DOC_RADIUS = (BAO_DOC_SKILL.effect as { readonly radius: number }).radius;
const BAO_DOC_MOVE_RADIUS_SAFE = BAO_DOC_RADIUS - 0.06;
const BAO_DOC_CAST_RANGE = 1.3;
const BAO_DOC_CAST_RANGE_SAFE = 1.25;

export type TeamTargetTier = 'a' | 'b' | 'c';

export interface TeamMemberSnapshot {
  readonly id: number;
  readonly teamId: TeamId;
  readonly x: number;
  readonly z: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly state: FighterPhaseState;
  readonly characterId?: string;
}

export interface TeamEnemySnapshot {
  readonly id: number;
  readonly teamId: TeamId;
  readonly x: number;
  readonly z: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly state: FighterPhaseState;
  readonly characterId?: string;
  readonly isPoisoned?: boolean;
  /** 16r: 'v2' in a "Mới" match (profile lookup) and the enemy's visible shield. */
  readonly balance?: BalanceId;
  readonly shield?: number;
}

export interface EnemyPriorityEval {
  readonly enemyId: number;
  readonly tier: TeamTargetTier;
  readonly score: number;
  readonly minTeamDist: number;
}

export interface TeamTargetPlan {
  readonly round: number;
  readonly lastPlanTick: number;
  readonly switchedAtTick: number;
  readonly primaryTargetId: number | null;
  readonly focusOrder: readonly number[];
  readonly assignments: Readonly<Record<number, number>>;
}

export interface BaoDocSpot {
  readonly x: number;
  readonly z: number;
  readonly anchorId: number;
  readonly coveredCount: number;
  readonly unpoisonedCount: number;
  readonly coveredIds: readonly number[];
  readonly distFromSelf: number;
}

function clamp(val: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, val));
}

function pushOutsideObstacles(
  x: number,
  z: number,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  obstacles: readonly ArenaObstacle[]
): { x: number; z: number } {
  let px = clamp(x, minX, maxX);
  let pz = clamp(z, minZ, maxZ);

  for (let pass = 0; pass < 2; pass += 1) {
    for (const obs of obstacles) {
      const safeR = obs.r + 0.65;
      const dx = px - obs.x;
      const dz = pz - obs.z;
      const d = Math.hypot(dx, dz);
      if (d < safeR) {
        if (d > 1e-4) {
          px = clamp(obs.x + (dx / d) * safeR, minX, maxX);
          pz = clamp(obs.z + (dz / d) * safeR, minZ, maxZ);
        } else {
          pz = clamp(obs.z - safeR, minZ, maxZ);
        }
      }
    }
  }

  return { x: px, z: pz };
}

/** Clamps a point inside playable arena boundaries, outside circular obstacles, and walkable on Tam Lộ grid walls. */
export function clampSafeArenaPoint(
  x: number,
  z: number,
  arenaHalfSize: number,
  obstacles: readonly ArenaObstacle[],
  mode?: SimMatchMode,
): { x: number; z: number } {
  const limit = Math.max(2, arenaHalfSize - 1.1);
  const clamped = pushOutsideObstacles(x, z, -limit, limit, -limit, limit, obstacles);
  if (mode === 'tamLo') {
    return nearestTamLoWalkablePoint(clamped.x, clamped.z);
  }
  return clamped;
}

const TLC_SAFE_INSET = 0.15;

function insetTlcRect(r: ArenaRect, insetX: number, insetZ: number): ArenaRect {
  return {
    minX: r.minX + insetX,
    maxX: r.maxX - insetX,
    minZ: r.minZ + insetZ,
    maxZ: r.maxZ - insetZ,
  };
}

function pickTlcSafeRect(x: number, z: number): ArenaRect {
  if (
    Math.abs(z) <= TLC_LEFT_GATE_CORRIDOR_RECT.maxZ &&
    x >= TLC_LEFT_GATE_CORRIDOR_RECT.minX - 0.1 &&
    x <= TLC_LEFT_GATE_CORRIDOR_RECT.maxX + 0.1
  ) {
    return TLC_LEFT_GATE_CORRIDOR_RECT;
  }
  if (
    Math.abs(z) <= TLC_RIGHT_GATE_CORRIDOR_RECT.maxZ &&
    x >= TLC_RIGHT_GATE_CORRIDOR_RECT.minX - 0.1 &&
    x <= TLC_RIGHT_GATE_CORRIDOR_RECT.maxX + 0.1
  ) {
    return TLC_RIGHT_GATE_CORRIDOR_RECT;
  }
  if (x <= TLC_LEFT_WAIT_WALK_RECT.maxX + 0.25 && Math.abs(z) <= TLC_LEFT_WAIT_WALK_RECT.maxZ + 0.3) {
    return insetTlcRect(TLC_LEFT_WAIT_WALK_RECT, TLC_SAFE_INSET, TLC_SAFE_INSET);
  }
  if (x >= TLC_RIGHT_WAIT_WALK_RECT.minX - 0.25 && Math.abs(z) <= TLC_RIGHT_WAIT_WALK_RECT.maxZ + 0.3) {
    return insetTlcRect(TLC_RIGHT_WAIT_WALK_RECT, TLC_SAFE_INSET, TLC_SAFE_INSET);
  }
  return insetTlcRect(TLC_MAIN_WALK_RECT, TLC_SAFE_INSET, TLC_SAFE_INSET);
}

/** Clamps a point inside playable Thế Lực Chiến bounds (main hall + waiting rooms) and outside obstacles. */
export function clampSafeTlcPoint(
  x: number,
  z: number,
  obstacles: readonly ArenaObstacle[] = []
): { x: number; z: number } {
  const r = pickTlcSafeRect(x, z);
  return pushOutsideObstacles(x, z, r.minX, r.maxX, r.minZ, r.maxZ, obstacles);
}

function isAlive(f: { readonly state: FighterPhaseState; readonly hp: number }): boolean {
  return f.state !== 'dead' && f.state !== 'respawnHidden' && f.hp > 0;
}

function minDistanceFromTeam(
  enemy: { readonly x: number; readonly z: number },
  teamMembers: readonly TeamMemberSnapshot[]
): number {
  if (teamMembers.length === 0) return 0;
  let minDist = Infinity;
  for (const m of teamMembers) {
    const d = Math.hypot(enemy.x - m.x, enemy.z - m.z);
    if (d < minDist) minDist = d;
  }
  return Number.isFinite(minDist) ? minDist : 0;
}

/**
 * Scores an alive enemy for team target prioritization:
 * - Tier (a) [3000+]: weak & killable within reachable distance
 * - Tier (b) [2000+]: high-damage characters WITHOUT dodge (Quyền sư, Thương Khách, Đao khách, Cung thủ...)
 * - Tier (c) [1000+]: characters WITH dodge (Ninja, Kiếm khách)
 */
export function scoreTeamEnemy(
  enemy: TeamEnemySnapshot,
  teamMembers: readonly TeamMemberSnapshot[],
  anyEnemyClose: boolean
): EnemyPriorityEval {
  const profile = getOpponentProfile(enemy.characterId, enemy.balance);
  // 16r: a v2 Cung thủ's shield counts as extra HP (0 for everyone in v1).
  const shield = enemy.shield ?? 0;
  const maxHp = Math.max(1, enemy.maxHp + profile.maxShield);
  const hpRatio = (enemy.hp + shield) / maxHp;
  const minTeamDist = minDistanceFromTeam(enemy, teamMembers);

  const isWeak = enemy.hp <= TEAM_WEAK_HP_ABS || hpRatio <= TEAM_WEAK_HP_RATIO;
  const isReachable = minTeamDist <= TEAM_REACHABLE_DIST || !anyEnemyClose;

  if (isWeak && isReachable) {
    const absHpBonus = (500 - Math.min(500, enemy.hp)) * 0.8;
    const ratioBonus = (1 - hpRatio) * 300;
    const dodgeBonus = profile.hasDodge ? 0 : 40;
    const poisonBonus = enemy.isPoisoned ? 40 : 0;
    const distPenalty = minTeamDist * 18;
    return {
      enemyId: enemy.id,
      tier: 'a',
      score: 3000 + absHpBonus + ratioBonus + dodgeBonus + poisonBonus - distPenalty,
      minTeamDist,
    };
  }

  const tier: TeamTargetTier = profile.hasDodge ? 'c' : 'b';
  const baseScore = tier === 'b' ? 2000 : 1000;
  const hpBonus = (1 - hpRatio) * 250 + (1200 - Math.min(1200, enemy.hp)) * 0.08;
  const poisonBonus = enemy.isPoisoned ? 60 : 0;
  const farPenalty =
    anyEnemyClose && minTeamDist > TEAM_TOO_FAR_DIST
      ? (minTeamDist - TEAM_TOO_FAR_DIST) * 35
      : 0;
  const distPenalty = minTeamDist * 14 + farPenalty;

  return {
    enemyId: enemy.id,
    tier,
    score: baseScore + profile.teamThreatWeight + hpBonus + poisonBonus - distPenalty,
    minTeamDist,
  };
}

function targetCapFor(
  enemy: TeamEnemySnapshot,
  aliveEnemyCount: number,
  aliveTeamCount: number
): number {
  if (aliveEnemyCount >= 2 && aliveTeamCount >= 3 && enemy.hp <= WEAK_FINISH_HP) {
    return WEAK_FINISH_AI_CAP;
  }
  return MAX_AI_PER_TARGET;
}

function canReusePreviousPlan(
  prevPlan: TeamTargetPlan,
  aliveTeam: readonly TeamMemberSnapshot[],
  aliveEnemyMap: ReadonlyMap<number, TeamEnemySnapshot>,
  anyEnemyClose: boolean,
  tick: number,
  round: number
): boolean {
  if (prevPlan.round !== round) return false;
  if (tick < prevPlan.lastPlanTick || tick - prevPlan.lastPlanTick >= TEAM_RECALC_TICKS) {
    return false;
  }
  if (prevPlan.primaryTargetId === null) return false;

  const primary = aliveEnemyMap.get(prevPlan.primaryTargetId);
  if (!primary) return false;
  if (anyEnemyClose && minDistanceFromTeam(primary, aliveTeam) > TEAM_TOO_FAR_DIST) {
    return false;
  }

  for (const m of aliveTeam) {
    const assignedId = prevPlan.assignments[m.id];
    if (assignedId === undefined) return false;
    const assignedEnemy = aliveEnemyMap.get(assignedId);
    if (!assignedEnemy) return false;
    if (anyEnemyClose && minDistanceFromTeam(assignedEnemy, [m]) > TEAM_TOO_FAR_DIST + 2.0) {
      return false;
    }
  }

  return true;
}

/**
 * Deterministic team focus-fire target planner for Hard AI teams (>= 3 allies, or multi-target coordination).
 * Ensures priority order a -> b -> c, max 3 AIs per target (2 when finishing <=220 HP), and hysteresis
 * so teammates do not oscillate targets on every tick.
 */
export function planTeamTargets(
  teamMembers: readonly TeamMemberSnapshot[],
  enemies: readonly TeamEnemySnapshot[],
  prevPlan: TeamTargetPlan | null,
  tick: number,
  round: number
): TeamTargetPlan {
  const aliveTeam = teamMembers.filter(isAlive).sort((a, b) => a.id - b.id);
  const aliveEnemies = enemies.filter(isAlive).sort((a, b) => a.id - b.id);

  if (aliveTeam.length === 0 || aliveEnemies.length === 0) {
    return {
      round,
      lastPlanTick: tick,
      switchedAtTick: tick,
      primaryTargetId: null,
      focusOrder: [],
      assignments: {},
    };
  }

  const aliveEnemyMap = new Map<number, TeamEnemySnapshot>();
  for (const e of aliveEnemies) aliveEnemyMap.set(e.id, e);

  const anyEnemyClose = aliveEnemies.some(
    (e) => minDistanceFromTeam(e, aliveTeam) <= TEAM_TOO_FAR_DIST
  );

  if (prevPlan && canReusePreviousPlan(prevPlan, aliveTeam, aliveEnemyMap, anyEnemyClose, tick, round)) {
    return prevPlan;
  }

  const prevFocusSet = new Set<number>();
  if (prevPlan && prevPlan.round === round) {
    if (prevPlan.primaryTargetId !== null) prevFocusSet.add(prevPlan.primaryTargetId);
    for (const tid of Object.values(prevPlan.assignments)) {
      prevFocusSet.add(tid);
    }
  }
  const inHoldLock =
    prevPlan !== null &&
    prevPlan.round === round &&
    tick >= prevPlan.switchedAtTick &&
    tick - prevPlan.switchedAtTick < TEAM_MIN_HOLD_TICKS;

  const evals = aliveEnemies.map((enemy) => {
    const baseEval = scoreTeamEnemy(enemy, aliveTeam, anyEnemyClose);
    const tooFar = anyEnemyClose && baseEval.minTeamDist > TEAM_TOO_FAR_DIST;
    const isPrevPrimary = prevPlan !== null && prevPlan.round === round && prevPlan.primaryTargetId === enemy.id;
    const isPrevAssigned = prevFocusSet.has(enemy.id);

    let effectiveScore = baseEval.score;
    if (!tooFar && isPrevPrimary) {
      effectiveScore += TEAM_STICKY_BONUS + (inHoldLock ? TEAM_HOLD_LOCK_BONUS : 0);
    } else if (!tooFar && isPrevAssigned) {
      effectiveScore += TEAM_STICKY_BONUS * 0.5;
    }

    return {
      enemy,
      baseEval,
      effectiveScore,
      tooFar,
    };
  });

  evals.sort((a, b) => {
    const diff = b.effectiveScore - a.effectiveScore;
    if (Math.abs(diff) > 1e-6) return diff;
    return a.enemy.id - b.enemy.id;
  });

  const sortedEnemies = evals.map((ev) => ev.enemy);
  const focusOrder = sortedEnemies.map((e) => e.id);
  const primaryTargetId = focusOrder[0] ?? null;
  const primaryEval = evals[0]!;
  const scoreById = new Map<number, number>();
  for (const ev of evals) scoreById.set(ev.enemy.id, ev.effectiveScore);

  const capById = new Map<number, number>();
  const countById = new Map<number, number>();
  for (const e of sortedEnemies) {
    capById.set(e.id, targetCapFor(e, sortedEnemies.length, aliveTeam.length));
    countById.set(e.id, 0);
  }

  const assignments: Record<number, number> = {};
  const assignedMembers = new Set<number>();

  // Pass 1: Keep stable assignments for allies whose previous target is still alive, reachable, and competitive.
  if (prevPlan && prevPlan.round === round) {
    for (const m of aliveTeam) {
      const prevTid = prevPlan.assignments[m.id];
      if (prevTid === undefined) continue;
      const targetEnemy = aliveEnemyMap.get(prevTid);
      if (!targetEnemy) continue;
      const mDist = Math.hypot(targetEnemy.x - m.x, targetEnemy.z - m.z);
      if (anyEnemyClose && mDist > TEAM_TOO_FAR_DIST) continue;

      const cap = capById.get(prevTid) ?? MAX_AI_PER_TARGET;
      const curCount = countById.get(prevTid) ?? 0;
      if (curCount >= cap) continue;

      const tScore = scoreById.get(prevTid) ?? 0;
      // Preserve if same as primary or within same tier margin (do not stick if a new Tier (a) urgent kill appeared).
      if (prevTid === primaryTargetId || primaryEval.effectiveScore - tScore < 550) {
        assignments[m.id] = prevTid;
        countById.set(prevTid, curCount + 1);
        assignedMembers.add(m.id);
      }
    }
  }

  // Pass 2: Assign remaining allies in priority order (up to each target's cap), picking closest available allies.
  for (const enemy of sortedEnemies) {
    const cap = capById.get(enemy.id) ?? MAX_AI_PER_TARGET;
    while ((countById.get(enemy.id) ?? 0) < cap) {
      let bestAlly: TeamMemberSnapshot | null = null;
      let bestCost = Infinity;
      for (const m of aliveTeam) {
        if (assignedMembers.has(m.id)) continue;
        const d = Math.hypot(enemy.x - m.x, enemy.z - m.z);
        const range = getCharacter(m.characterId).attackRange ?? 2.5;
        // Ranged allies (e.g. Cung thủ 11m) pay less travel penalty when target is already inside attack range.
        const cost = d <= range ? d * 0.45 : d;
        if (cost < bestCost - 1e-6 || (Math.abs(cost - bestCost) <= 1e-6 && (!bestAlly || m.id < bestAlly.id))) {
          bestCost = cost;
          bestAlly = m;
        }
      }
      if (!bestAlly) break;
      assignments[bestAlly.id] = enemy.id;
      countById.set(enemy.id, (countById.get(enemy.id) ?? 0) + 1);
      assignedMembers.add(bestAlly.id);
    }
  }

  // Pass 3: Overflow when aliveTeam.length > total cap across alive enemies (e.g. 5 allies vs 1 enemy).
  if (assignedMembers.size < aliveTeam.length) {
    for (const m of aliveTeam) {
      if (assignedMembers.has(m.id)) continue;
      let bestTarget = sortedEnemies[0]!;
      let minCount = Infinity;
      for (const e of sortedEnemies) {
        const c = countById.get(e.id) ?? 0;
        if (c < minCount) {
          minCount = c;
          bestTarget = e;
        }
      }
      assignments[m.id] = bestTarget.id;
      countById.set(bestTarget.id, (countById.get(bestTarget.id) ?? 0) + 1);
      assignedMembers.add(m.id);
    }
  }

  const switchedAtTick =
    prevPlan && prevPlan.round === round && prevPlan.primaryTargetId === primaryTargetId
      ? prevPlan.switchedAtTick
      : tick;

  return {
    round,
    lastPlanTick: tick,
    switchedAtTick,
    primaryTargetId,
    focusOrder,
    assignments,
  };
}

/**
 * Finds the best valid cast position for Ninja's Bạo Độc (2m AoE around Ninja at commit, 1.3m cast range to an anchor enemy).
 * Prioritizes covering the maximum number of enemies in 2m (especially >= 2 in team fights and unpoisoned enemies).
 */
export function findBestBaoDocSpot(params: {
  readonly self: { readonly x: number; readonly z: number; readonly hp: number; readonly maxHp: number };
  readonly enemies: readonly TeamEnemySnapshot[];
  readonly arenaHalfSize: number;
  readonly obstacles: readonly ArenaObstacle[];
  readonly clampPoint?: (x: number, z: number) => { x: number; z: number };
  readonly maxNearbyNeighbors?: number;
}): BaoDocSpot | null {
  const aliveEnemies = params.enemies.filter(isAlive).sort((a, b) => a.id - b.id);
  if (aliveEnemies.length === 0) return null;

  const { self, arenaHalfSize, obstacles, maxNearbyNeighbors } = params;
  const clampFn =
    params.clampPoint ??
    ((x: number, z: number) => clampSafeArenaPoint(x, z, arenaHalfSize, obstacles));
  const selfHpLow = self.hp <= 0.36 * Math.max(1, self.maxHp);

  interface Candidate {
    readonly x: number;
    readonly z: number;
    readonly isCurrentPos: boolean;
  }

  const candidates: Candidate[] = [{ x: self.x, z: self.z, isCurrentPos: true }];

  for (const anchor of aliveEnemies) {
    const pAnchor = clampFn(anchor.x, anchor.z);
    candidates.push({ x: pAnchor.x, z: pAnchor.z, isCurrentPos: false });

    let nearby = aliveEnemies.filter(
      (o) => o.id !== anchor.id && Math.hypot(o.x - anchor.x, o.z - anchor.z) <= BAO_DOC_RADIUS * 2.0
    );
    if (maxNearbyNeighbors !== undefined && nearby.length > maxNearbyNeighbors) {
      nearby.sort(
        (a, b) =>
          Math.hypot(a.x - anchor.x, a.z - anchor.z) - Math.hypot(b.x - anchor.x, b.z - anchor.z) ||
          a.id - b.id
      );
      nearby = nearby.slice(0, maxNearbyNeighbors);
    }

    for (const other of nearby) {
      const dx = other.x - anchor.x;
      const dz = other.z - anchor.z;
      const d = Math.hypot(dx, dz);
      if (d > 1e-4) {
        for (const stepDist of [Math.min(d * 0.5, BAO_DOC_CAST_RANGE_SAFE), BAO_DOC_CAST_RANGE_SAFE * 0.92]) {
          const pt = clampFn(
            anchor.x + (dx / d) * stepDist,
            anchor.z + (dz / d) * stepDist
          );
          candidates.push({ x: pt.x, z: pt.z, isCurrentPos: false });
        }
      }
    }

    if (nearby.length >= 2) {
      for (let i = 0; i < nearby.length; i += 1) {
        for (let j = i + 1; j < nearby.length; j += 1) {
          const e2 = nearby[i]!;
          const e3 = nearby[j]!;
          let cx = (anchor.x + e2.x + e3.x) / 3;
          let cz = (anchor.z + e2.z + e3.z) / 3;
          const dx = cx - anchor.x;
          const dz = cz - anchor.z;
          const d = Math.hypot(dx, dz);
          if (d > BAO_DOC_CAST_RANGE_SAFE) {
            cx = anchor.x + (dx / d) * BAO_DOC_CAST_RANGE_SAFE;
            cz = anchor.z + (dz / d) * BAO_DOC_CAST_RANGE_SAFE;
          }
          const pt = clampFn(cx, cz);
          candidates.push({ x: pt.x, z: pt.z, isCurrentPos: false });
        }
      }
    }
  }

  let bestSpot: BaoDocSpot | null = null;
  let bestScore = -Infinity;

  for (const cand of candidates) {
    const castRangeLimit = cand.isCurrentPos ? BAO_DOC_CAST_RANGE - 0.02 : BAO_DOC_CAST_RANGE_SAFE;
    const aoeLimit = cand.isCurrentPos ? BAO_DOC_RADIUS - 0.01 : BAO_DOC_MOVE_RADIUS_SAFE;

    // Must have at least one anchor enemy within 1.3m so casting baoDoc commits right at this spot.
    let anchor: TeamEnemySnapshot | null = null;
    let anchorDist = Infinity;
    for (const e of aliveEnemies) {
      const d = Math.hypot(e.x - cand.x, e.z - cand.z);
      if (d <= castRangeLimit && (d < anchorDist - 1e-6 || (Math.abs(d - anchorDist) <= 1e-6 && (!anchor || e.id < anchor.id)))) {
        anchor = e;
        anchorDist = d;
      }
    }
    if (!anchor) continue;

    const coveredIds: number[] = [];
    let unpoisonedCount = 0;
    let reflectRiskPenalty = 0;
    for (const e of aliveEnemies) {
      if (Math.hypot(e.x - cand.x, e.z - cand.z) <= aoeLimit) {
        coveredIds.push(e.id);
        if (!e.isPoisoned) unpoisonedCount += 1;
        if (selfHpLow && getOpponentProfile(e.characterId, e.balance).hasReflect) {
          reflectRiskPenalty += 120;
        }
      }
    }
    if (coveredIds.length === 0) continue;

    const distFromSelf = Math.hypot(cand.x - self.x, cand.z - self.z);
    const score =
      coveredIds.length * 1000 +
      unpoisonedCount * 350 -
      distFromSelf * 18 -
      reflectRiskPenalty;

    if (
      score > bestScore + 1e-6 ||
      (Math.abs(score - bestScore) <= 1e-6 &&
        bestSpot !== null &&
        (coveredIds.length > bestSpot.coveredCount ||
          (coveredIds.length === bestSpot.coveredCount && anchor.id < bestSpot.anchorId)))
    ) {
      bestScore = score;
      bestSpot = {
        x: cand.x,
        z: cand.z,
        anchorId: anchor.id,
        coveredCount: coveredIds.length,
        unpoisonedCount,
        coveredIds,
        distFromSelf,
      };
    }
  }

  return bestSpot;
}

/**
 * Finds the best position on the engagement circle around `target` that maximizes the number of
 * other alive enemies within `radius` (e.g. 6m Ngũ Tinh Thương splash for Thương Khách).
 */
export function findBestClusterEngagementPoint(params: {
  readonly self: { readonly x: number; readonly z: number; readonly id: number };
  readonly target: { readonly id: number; readonly x: number; readonly z: number; readonly facing: number };
  readonly enemies: readonly TeamEnemySnapshot[];
  readonly allies: readonly TeamMemberSnapshot[];
  readonly desiredRadius: number;
  readonly splashRadius: number;
  readonly arenaHalfSize: number;
  readonly obstacles: readonly ArenaObstacle[];
  readonly clampPoint?: (x: number, z: number) => { x: number; z: number };
}): { x: number; z: number } {
  const { self, target, enemies, allies, desiredRadius, splashRadius, arenaHalfSize, obstacles } = params;
  const clampFn =
    params.clampPoint ??
    ((x: number, z: number) => clampSafeArenaPoint(x, z, arenaHalfSize, obstacles));
  const dx = self.x - target.x;
  const dz = self.z - target.z;
  const d = Math.hypot(dx, dz);
  const baseAngle = d > 1e-4 ? Math.atan2(dz, dx) : target.facing;

  const otherEnemies = enemies.filter((e) => e.id !== target.id && isAlive(e));
  const aliveAllies = allies.filter(isAlive);

  let bestPt = clampFn(
    target.x + Math.cos(baseAngle) * desiredRadius,
    target.z + Math.sin(baseAngle) * desiredRadius
  );
  let bestScore = -Infinity;

  const OFFSETS = [0, 0.55, -0.55, 1.1, -1.1, 1.75, -1.75, 2.4, -2.4, Math.PI];
  for (const off of OFFSETS) {
    const ang = baseAngle + off;
    const pt = clampFn(
      target.x + Math.cos(ang) * desiredRadius,
      target.z + Math.sin(ang) * desiredRadius
    );

    let splashCount = 0;
    for (const oe of otherEnemies) {
      if (Math.hypot(oe.x - pt.x, oe.z - pt.z) <= splashRadius - 0.15) {
        splashCount += 1;
      }
    }

    let minAllyD = Infinity;
    for (const a of aliveAllies) {
      const ad = Math.hypot(pt.x - a.x, pt.z - a.z);
      if (ad < minAllyD) minAllyD = ad;
    }
    const spreadScore = aliveAllies.length > 0 ? Math.min(minAllyD, 2.2) * 2.5 : 0;
    const score = splashCount * 10 + spreadScore - Math.abs(off) * 0.35;
    if (score > bestScore + 1e-6) {
      bestScore = score;
      bestPt = pt;
    }
  }

  return bestPt;
}
