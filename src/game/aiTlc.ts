import { getCharacter } from '../sim/characters';
import {
  TLC_MAIN_RECT,
  TLC_RALLY_X,
  TLC_TIER_POINTS,
} from '../sim/config';
import type {
  ArenaObstacle,
  Command,
  FighterState,
  TeamId,
  World,
} from '../sim/types';
import { getOpponentProfile } from './aiKnowledge';
import { clampSafeTlcPoint } from './aiTeam';
import type { AiAllyView, AiObservation, AiOpponentView, AiSelfView } from './ai';
import type { AiDifficulty } from './flow';

export const TLC_RECALC_INTERVAL = 8;
export const TLC_HARD_SQUAD_RADIUS = 10.0;
export const TLC_HARD_LOCAL_ENEMY_RADIUS = 14.0;
export const TLC_HARD_HOLD_RANGE = 16.5;
export const TLC_HARD_MIN_HOLD_TICKS = 30;
export const TLC_MAX_AI_PER_TARGET = 3;
export const TLC_HARD_EXPAND_RADIUS = 28.0;

export const TLC_NORMAL_EASY_RADIUS = 15.0;
export const TLC_NORMAL_HOLD_TICKS = 24;

export const TLC_EASY_FLEE_RADIUS = 6.0;
export const TLC_EASY_FLEE_EXIT_RADIUS = 8.5;
export const TLC_EASY_FLEE_HOLD_TICKS = 36;
export const TLC_EASY_FINISHING_HP = 300;
export const TLC_EASY_FINISHING_RATIO = 0.25;
export const TLC_EASY_PREFER_RADIUS = 22.0;

const GATE_WALL_X = 37.5;
const GATE_SAFE_HALF_Z = 2.6;

/** Active combat state check: excludes both dead and invisible respawnHidden fighters. */
export function isTlcFighterActive(
  f: Pick<FighterState, 'state' | 'hp'>
): boolean {
  return f.state !== 'dead' && f.state !== 'respawnHidden' && f.hp > 0;
}

/** O(1) lookup when fighter IDs match array indices, falling back to linear scan. */
export function findFighterFast(
  fighters: readonly FighterState[],
  id: number
): FighterState | undefined {
  const direct = fighters[id];
  if (direct !== undefined && direct.id === id) {
    return direct;
  }
  for (let i = 0; i < fighters.length; i += 1) {
    const f = fighters[i]!;
    if (f.id === id) return f;
  }
  return undefined;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Returns an intermediate gate waypoint if the straight line from (selfX, selfZ) to (destX, destZ)
 * would hit the waiting-room jamb wall (x = ±37.5, |z| > 3.5) instead of passing cleanly through
 * the 7m gate opening. Returns null when the path does not cross a gate wall or already clears it.
 */
export function steerThroughTlcGate(
  selfX: number,
  selfZ: number,
  destX: number,
  destZ: number
): { x: number; z: number } | null {
  // Left waiting room wall at x = -37.5
  if (selfX <= -GATE_WALL_X + 0.2 && destX > -GATE_WALL_X + 0.5) {
    const dx = destX - selfX;
    if (dx > 1e-6) {
      const t = (-GATE_WALL_X - selfX) / dx;
      const zCross = selfZ + t * (destZ - selfZ);
      if (Math.abs(zCross) > GATE_SAFE_HALF_Z || (selfX > -38.5 && Math.abs(selfZ) > 3.0)) {
        const gz = clamp(destZ, -2.2, 2.2);
        return selfX > -38.5 && Math.abs(selfZ) > 3.0
          ? { x: -38.8, z: gz }
          : { x: -35.0, z: gz };
      }
    }
  } else if (selfX >= -GATE_WALL_X - 0.2 && destX < -GATE_WALL_X - 0.3) {
    const dx = destX - selfX;
    if (dx < -1e-6) {
      const t = (-GATE_WALL_X - selfX) / dx;
      const zCross = selfZ + t * (destZ - selfZ);
      if (Math.abs(zCross) > GATE_SAFE_HALF_Z || (selfX < -35.5 && Math.abs(selfZ) > 3.0)) {
        const gz = clamp(destZ, -2.0, 2.0);
        return selfX < -35.5 && Math.abs(selfZ) > 3.0
          ? { x: -35.5, z: gz }
          : { x: -39.5, z: gz };
      }
    }
  }

  // Right waiting room wall at x = +37.5
  if (selfX >= GATE_WALL_X - 0.2 && destX < GATE_WALL_X - 0.5) {
    const dx = destX - selfX;
    if (dx < -1e-6) {
      const t = (GATE_WALL_X - selfX) / dx;
      const zCross = selfZ + t * (destZ - selfZ);
      if (Math.abs(zCross) > GATE_SAFE_HALF_Z || (selfX < 38.5 && Math.abs(selfZ) > 3.0)) {
        const gz = clamp(destZ, -2.2, 2.2);
        return selfX < 38.5 && Math.abs(selfZ) > 3.0
          ? { x: 38.8, z: gz }
          : { x: 35.0, z: gz };
      }
    }
  } else if (selfX <= GATE_WALL_X + 0.2 && destX > GATE_WALL_X + 0.3) {
    const dx = destX - selfX;
    if (dx > 1e-6) {
      const t = (GATE_WALL_X - selfX) / dx;
      const zCross = selfZ + t * (destZ - selfZ);
      if (Math.abs(zCross) > GATE_SAFE_HALF_Z || (selfX > 35.5 && Math.abs(selfZ) > 3.0)) {
        const gz = clamp(destZ, -2.0, 2.0);
        return selfX > 35.5 && Math.abs(selfZ) > 3.0
          ? { x: 35.5, z: gz }
          : { x: 39.5, z: gz };
      }
    }
  }

  return null;
}

function isHardTierFighter(f: FighterState, selfId: number): boolean {
  return f.id === selfId || f.tier === 'hard' || f.tier === 'superHard';
}

/**
 * Finds the connected temporary squad of active Hard / SuperHard teammates around `self`
 * within `radius` (default 10m), sorted deterministically by fighter id.
 */
export function findLocalHardSquad(
  self: FighterState,
  fighters: readonly FighterState[],
  radius: number = TLC_HARD_SQUAD_RADIUS,
  outSquad: FighterState[] = [],
  candidatesScratch: FighterState[] = [],
  visitedScratch: Set<number> = new Set()
): FighterState[] {
  outSquad.length = 0;
  candidatesScratch.length = 0;
  visitedScratch.clear();

  for (let i = 0; i < fighters.length; i += 1) {
    const f = fighters[i]!;
    if (f.teamId === self.teamId && isTlcFighterActive(f) && isHardTierFighter(f, self.id)) {
      candidatesScratch.push(f);
    }
  }

  const rSq = radius * radius;
  outSquad.push(self);
  visitedScratch.add(self.id);

  let head = 0;
  while (head < outSquad.length) {
    const cur = outSquad[head]!;
    head += 1;
    for (let i = 0; i < candidatesScratch.length; i += 1) {
      const cand = candidatesScratch[i]!;
      if (visitedScratch.has(cand.id)) continue;
      const dx = cand.x - cur.x;
      const dz = cand.z - cur.z;
      if (dx * dx + dz * dz <= rSq) {
        visitedScratch.add(cand.id);
        outSquad.push(cand);
      }
    }
  }

  if (outSquad.length > 1) {
    outSquad.sort((a, b) => a.id - b.id);
  }
  return outSquad;
}

export interface TlcHardEnemyScore {
  readonly enemyId: number;
  readonly score: number;
  readonly minSquadDist: number;
}

/**
 * Local priority score for Hard / SuperHard AI in Thế Lực Chiến:
 * priority = easy-to-kill (low HP, no dodge, attacked by allies, threatening nearby ally) + tier points - distance.
 * Reads strictly visible state (never opponent kepBank, RNG, or future commands).
 */
export function scoreTlcHardEnemy(
  enemy: FighterState,
  squad: readonly FighterState[],
  squadIds: ReadonlySet<number>,
  allActiveAllies: readonly FighterState[],
  assistRadius: number = 12.0
): TlcHardEnemyScore {
  let minDistSq = Infinity;
  for (let i = 0; i < squad.length; i += 1) {
    const m = squad[i]!;
    const dx = enemy.x - m.x;
    const dz = enemy.z - m.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < minDistSq) minDistSq = d2;
  }
  const minSquadDist = Number.isFinite(minDistSq) ? Math.sqrt(minDistSq) : 0;

  const maxHp = Math.max(1, enemy.maxHp);
  const hpRatio = enemy.hp / maxHp;
  const profile = getOpponentProfile(enemy.characterId);

  const hpScore =
    (1 - hpRatio) * 450 + (enemy.hp <= 450 ? (450 - enemy.hp) * 0.6 : 0);
  const dodgeScore = profile.hasDodge ? 0 : 140;
  const poisonScore = enemy.poisonTicks > 0 ? 35 : 0;

  // Count non-squad active allies nearby attacking this enemy + check if enemy is threatening a nearby ally
  const assistRadSq = assistRadius * assistRadius;
  const enemyThreatR = Math.min(4.0, profile.maxThreatRange + 0.5);
  const enemyThreatRSq = enemyThreatR * enemyThreatR;
  const enemyCastTargetId = enemy.cast !== null ? enemy.cast.targetId : null;

  let nonSquadAttackers = 0;
  let assistBonus = 0;

  for (let i = 0; i < allActiveAllies.length; i += 1) {
    const ally = allActiveAllies[i]!;
    const adx = enemy.x - ally.x;
    const adz = enemy.z - ally.z;
    const ad2 = adx * adx + adz * adz;

    if (!squadIds.has(ally.id) && ad2 <= 16.0 * 16.0) {
      if (ally.targetId === enemy.id || (ally.cast !== null && ally.cast.targetId === enemy.id)) {
        nonSquadAttackers += 1;
      }
    }

    // Check if this ally is close to our squad and being attacked by `enemy`
    let allyNearSquad = false;
    for (let s = 0; s < squad.length; s += 1) {
      const m = squad[s]!;
      const sdx = ally.x - m.x;
      const sdz = ally.z - m.z;
      if (sdx * sdx + sdz * sdz <= assistRadSq) {
        allyNearSquad = true;
        break;
      }
    }
    if (allyNearSquad) {
      const isDirectCast = enemyCastTargetId === ally.id;
      const isCloseThreat = ally.hp < ally.maxHp && ad2 <= enemyThreatRSq;
      if (isDirectCast || isCloseThreat) {
        const urgent = ally.tier === 'human' || ally.hp / Math.max(1, ally.maxHp) < 0.6;
        const b = urgent ? 160 : 110;
        if (b > assistBonus) assistBonus = b;
      }
    }
  }

  const allyAttackBonus = Math.min(2, nonSquadAttackers) * 85;
  const tierScore = (TLC_TIER_POINTS[enemy.tier] ?? 5) * 4;
  const distPenalty = minSquadDist * 25;

  return {
    enemyId: enemy.id,
    score: hpScore + dodgeScore + poisonScore + allyAttackBonus + assistBonus + tierScore - distPenalty,
    minSquadDist,
  };
}

function arenaCenterSpread(id: number): { x: number; z: number } {
  return {
    x: ((id % 5) - 2) * 1.4,
    z: ((Math.floor(id / 5) % 3) - 1) * 1.4,
  };
}

/** Picks the nearest skirmish cluster (or arena center when no skirmish is nearby/active). */
function pickTlcHardTravelDest(
  self: FighterState,
  activeEnemies: readonly FighterState[],
  allActiveAllies: readonly FighterState[],
  obstacles: readonly ArenaObstacle[],
  tick: number
): { x: number; z: number } {
  let bestEnemy: FighterState | null = null;
  let bestScore = -Infinity;
  const clusterRSq = 8.0 * 8.0;

  for (let i = 0; i < activeEnemies.length; i += 1) {
    const e = activeEnemies[i]!;
    const dx = e.x - self.x;
    const dz = e.z - self.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    const inMain = e.x >= TLC_MAIN_RECT.minX && e.x <= TLC_MAIN_RECT.maxX;
    if (!inMain && d > 40.0 && tick < 900) {
      continue;
    }

    let clusterCount = 0;
    for (let j = 0; j < activeEnemies.length; j += 1) {
      const o = activeEnemies[j]!;
      const odx = o.x - e.x;
      const odz = o.z - e.z;
      if (odx * odx + odz * odz <= clusterRSq) clusterCount += 1;
    }
    for (let j = 0; j < allActiveAllies.length; j += 1) {
      const a = allActiveAllies[j]!;
      const adx = a.x - e.x;
      const adz = a.z - e.z;
      if (adx * adx + adz * adz <= clusterRSq) clusterCount += 1;
    }

    const sc = clusterCount * 6.0 - d;
    if (
      sc > bestScore + 1e-6 ||
      (Math.abs(sc - bestScore) <= 1e-6 && (!bestEnemy || e.id < bestEnemy.id))
    ) {
      bestScore = sc;
      bestEnemy = e;
    }
  }

  if (bestEnemy !== null) {
    return clampSafeTlcPoint(bestEnemy.x, bestEnemy.z, obstacles);
  }
  return arenaCenterSpread(self.id);
}

export interface TlcHardPlanResult {
  readonly mode: 'combat' | 'travel';
  readonly targetId: number | null;
  readonly travelDest: { x: number; z: number } | null;
}

/**
 * Pure local target & travel planner for Hard / SuperHard AI in Thế Lực Chiến.
 */
export function planTlcHardLocalDecision(params: {
  readonly self: FighterState;
  readonly world: World;
  readonly prevTargetId: number | null;
  readonly targetSwitchedTick: number;
  readonly squadScratch?: FighterState[];
  readonly candidatesScratch?: FighterState[];
  readonly visitedScratch?: Set<number>;
  readonly alliesScratch?: FighterState[];
  readonly enemiesScratch?: FighterState[];
}): TlcHardPlanResult {
  const { self, world, prevTargetId, targetSwitchedTick } = params;
  const fighters = world.fighters;

  const allies = params.alliesScratch ?? [];
  const enemies = params.enemiesScratch ?? [];
  allies.length = 0;
  enemies.length = 0;

  for (let i = 0; i < fighters.length; i += 1) {
    const f = fighters[i]!;
    if (!isTlcFighterActive(f)) continue;
    if (f.teamId === self.teamId) {
      allies.push(f);
    } else {
      enemies.push(f);
    }
  }

  if (enemies.length === 0) {
    return {
      mode: 'travel',
      targetId: null,
      travelDest: arenaCenterSpread(self.id),
    };
  }

  // Keep active kẹp bank target when alive & within range
  if (self.kepBank !== null) {
    const bankTarget = findFighterFast(fighters, self.kepBank.targetId);
    if (bankTarget && bankTarget.teamId !== self.teamId && isTlcFighterActive(bankTarget)) {
      const dx = bankTarget.x - self.x;
      const dz = bankTarget.z - self.z;
      if (dx * dx + dz * dz <= 11.5 * 11.5) {
        return { mode: 'combat', targetId: bankTarget.id, travelDest: null };
      }
    }
  }

  const squadIds = params.visitedScratch ?? new Set<number>();
  const squad = findLocalHardSquad(
    self,
    fighters,
    TLC_HARD_SQUAD_RADIUS,
    params.squadScratch,
    params.candidatesScratch,
    squadIds
  );

  // Collect local enemies within 14m of at least one squad member
  const localRSq = TLC_HARD_LOCAL_ENEMY_RADIUS * TLC_HARD_LOCAL_ENEMY_RADIUS;
  const localEvals: Array<{ enemy: FighterState; evalData: TlcHardEnemyScore }> = [];
  for (let i = 0; i < enemies.length; i += 1) {
    const e = enemies[i]!;
    let nearAny = false;
    for (let s = 0; s < squad.length; s += 1) {
      const m = squad[s]!;
      const dx = e.x - m.x;
      const dz = e.z - m.z;
      if (dx * dx + dz * dz <= localRSq) {
        nearAny = true;
        break;
      }
    }
    if (nearAny) {
      localEvals.push({
        enemy: e,
        evalData: scoreTlcHardEnemy(e, squad, squadIds, allies),
      });
    }
  }

  if (localEvals.length === 0) {
    return {
      mode: 'travel',
      targetId: null,
      travelDest: pickTlcHardTravelDest(self, enemies, allies, world.config.obstacles, world.tick),
    };
  }

  localEvals.sort((a, b) => {
    const diff = b.evalData.score - a.evalData.score;
    if (Math.abs(diff) > 1e-6) return diff;
    return a.enemy.id - b.enemy.id;
  });

  // Single fighter (no nearby Hard allies) -> simple personal best + hysteresis
  if (squad.length === 1) {
    const top = localEvals[0]!;
    if (prevTargetId !== null && prevTargetId !== top.enemy.id) {
      const curEval = localEvals.find((x) => x.enemy.id === prevTargetId);
      if (curEval) {
        const holdWindow = world.tick >= targetSwitchedTick && world.tick - targetSwitchedTick < TLC_HARD_MIN_HOLD_TICKS;
        const dx = curEval.enemy.x - self.x;
        const dz = curEval.enemy.z - self.z;
        const curDist = Math.sqrt(dx * dx + dz * dz);
        if (curDist <= TLC_HARD_HOLD_RANGE && (holdWindow ? top.evalData.score - curEval.evalData.score < 320 : top.evalData.score - curEval.evalData.score < 160)) {
          return { mode: 'combat', targetId: curEval.enemy.id, travelDest: null };
        }
      }
    }
    return { mode: 'combat', targetId: top.enemy.id, travelDest: null };
  }

  // Coordinated local squad assignment (max 3 per target)
  const topScore = localEvals[0]!.evalData.score;
  const countById = new Map<number, number>();
  const scoreById = new Map<number, number>();
  const evalById = new Map<number, FighterState>();
  for (let i = 0; i < localEvals.length; i += 1) {
    const item = localEvals[i]!;
    countById.set(item.enemy.id, 0);
    scoreById.set(item.enemy.id, item.evalData.score);
    evalById.set(item.enemy.id, item.enemy);
  }

  const assignments = new Map<number, number>();
  const holdRSq = TLC_HARD_HOLD_RANGE * TLC_HARD_HOLD_RANGE;

  // Pass 1: sticky preservation of visible ally targets within competitive margin
  for (let s = 0; s < squad.length; s += 1) {
    const m = squad[s]!;
    if (m.targetId === null) continue;
    const targetEnemy = evalById.get(m.targetId);
    if (!targetEnemy) continue;
    const dx = targetEnemy.x - m.x;
    const dz = targetEnemy.z - m.z;
    if (dx * dx + dz * dz > holdRSq) continue;
    const curCount = countById.get(targetEnemy.id) ?? 0;
    if (curCount >= TLC_MAX_AI_PER_TARGET) continue;
    const sc = scoreById.get(targetEnemy.id) ?? -Infinity;
    if (topScore - sc < 180) {
      assignments.set(m.id, targetEnemy.id);
      countById.set(targetEnemy.id, curCount + 1);
    }
  }

  // Pass 2: fill remaining squad members in priority order up to cap 3
  for (let i = 0; i < localEvals.length; i += 1) {
    const enemy = localEvals[i]!.enemy;
    while ((countById.get(enemy.id) ?? 0) < TLC_MAX_AI_PER_TARGET) {
      let bestMember: FighterState | null = null;
      let bestCost = Infinity;
      for (let s = 0; s < squad.length; s += 1) {
        const m = squad[s]!;
        if (assignments.has(m.id)) continue;
        const d = Math.hypot(enemy.x - m.x, enemy.z - m.z);
        const range = getCharacter(m.characterId).attackRange ?? 2.5;
        const cost = d <= range ? d * 0.45 : d;
        if (
          cost < bestCost - 1e-6 ||
          (Math.abs(cost - bestCost) <= 1e-6 && (!bestMember || m.id < bestMember.id))
        ) {
          bestCost = cost;
          bestMember = m;
        }
      }
      if (!bestMember) break;
      assignments.set(bestMember.id, enemy.id);
      countById.set(enemy.id, (countById.get(enemy.id) ?? 0) + 1);
    }
  }

  // Pass 3: excess squad members beyond local cap -> try wider horizon (<= 28m) before overflowing local cap
  if (assignments.size < squad.length) {
    const expandRSq = TLC_HARD_EXPAND_RADIUS * TLC_HARD_EXPAND_RADIUS;
    const extraEnemies: FighterState[] = [];
    for (let i = 0; i < enemies.length; i += 1) {
      const e = enemies[i]!;
      if (evalById.has(e.id)) continue;
      for (let s = 0; s < squad.length; s += 1) {
        const m = squad[s]!;
        const dx = e.x - m.x;
        const dz = e.z - m.z;
        if (dx * dx + dz * dz <= expandRSq) {
          extraEnemies.push(e);
          countById.set(e.id, 0);
          break;
        }
      }
    }
    extraEnemies.sort((a, b) => a.id - b.id);
    for (let i = 0; i < extraEnemies.length; i += 1) {
      const e = extraEnemies[i]!;
      while ((countById.get(e.id) ?? 0) < TLC_MAX_AI_PER_TARGET && assignments.size < squad.length) {
        let bestMember: FighterState | null = null;
        let bestD = Infinity;
        for (let s = 0; s < squad.length; s += 1) {
          const m = squad[s]!;
          if (assignments.has(m.id)) continue;
          const d = Math.hypot(e.x - m.x, e.z - m.z);
          if (d < bestD - 1e-6 || (Math.abs(d - bestD) <= 1e-6 && (!bestMember || m.id < bestMember.id))) {
            bestD = d;
            bestMember = m;
          }
        }
        if (!bestMember) break;
        assignments.set(bestMember.id, e.id);
        countById.set(e.id, (countById.get(e.id) ?? 0) + 1);
      }
    }
  }

  if (assignments.size < squad.length) {
    for (let s = 0; s < squad.length; s += 1) {
      const m = squad[s]!;
      if (assignments.has(m.id)) continue;
      let fallback = localEvals[0]!.enemy;
      let minCount = Infinity;
      for (let i = 0; i < localEvals.length; i += 1) {
        const e = localEvals[i]!.enemy;
        const c = countById.get(e.id) ?? 0;
        if (c < minCount) {
          minCount = c;
          fallback = e;
        }
      }
      assignments.set(m.id, fallback.id);
      countById.set(fallback.id, (countById.get(fallback.id) ?? 0) + 1);
    }
  }

  let assignedId = assignments.get(self.id) ?? localEvals[0]!.enemy.id;

  // Apply personal hold hysteresis against minor jitter if prevTargetId wasn't capped out
  if (prevTargetId !== null && prevTargetId !== assignedId) {
    const prevEnemy = evalById.get(prevTargetId);
    const assignedScore = scoreById.get(assignedId);
    const prevScore = scoreById.get(prevTargetId);
    if (
      prevEnemy &&
      assignedScore !== undefined &&
      prevScore !== undefined &&
      (countById.get(prevTargetId) ?? 0) < TLC_MAX_AI_PER_TARGET &&
      world.tick >= targetSwitchedTick &&
      world.tick - targetSwitchedTick < TLC_HARD_MIN_HOLD_TICKS &&
      assignedScore - prevScore < 320
    ) {
      assignedId = prevTargetId;
    }
  }

  return { mode: 'combat', targetId: assignedId, travelDest: null };
}

/**
 * Normal AI target selection in Thế Lực Chiến:
 * Free-for-all (no team coordination), prioritizes nearby enemy Easy bots (<= 15m), else nearest active enemy.
 */
export function chooseTlcNormalTargetId(
  self: FighterState,
  fighters: readonly FighterState[],
  currentTargetId: number | null,
  tick: number,
  targetSwitchedTick: number
): number | null {
  if (self.kepBank !== null) {
    const bankTarget = findFighterFast(fighters, self.kepBank.targetId);
    if (bankTarget && bankTarget.teamId !== self.teamId && isTlcFighterActive(bankTarget)) {
      const dx = bankTarget.x - self.x;
      const dz = bankTarget.z - self.z;
      if (dx * dx + dz * dz <= 11.5 * 11.5) {
        return bankTarget.id;
      }
    }
  }

  const easyRSq = TLC_NORMAL_EASY_RADIUS * TLC_NORMAL_EASY_RADIUS;
  let nearestEasy: FighterState | null = null;
  let nearestEasyD2 = Infinity;
  let nearestAny: FighterState | null = null;
  let nearestAnyD2 = Infinity;
  let currentTarget: FighterState | null = null;
  let currentD2 = Infinity;

  for (let i = 0; i < fighters.length; i += 1) {
    const f = fighters[i]!;
    if (f.teamId === self.teamId || !isTlcFighterActive(f)) continue;
    const dx = f.x - self.x;
    const dz = f.z - self.z;
    const d2 = dx * dx + dz * dz;

    if (f.id === currentTargetId) {
      currentTarget = f;
      currentD2 = d2;
    }
    if (f.tier === 'easy' && d2 <= easyRSq) {
      if (d2 < nearestEasyD2 - 1e-6 || (Math.abs(d2 - nearestEasyD2) <= 1e-6 && (!nearestEasy || f.id < nearestEasy.id))) {
        nearestEasyD2 = d2;
        nearestEasy = f;
      }
    }
    if (d2 < nearestAnyD2 - 1e-6 || (Math.abs(d2 - nearestAnyD2) <= 1e-6 && (!nearestAny || f.id < nearestAny.id))) {
      nearestAnyD2 = d2;
      nearestAny = f;
    }
  }

  const best = nearestEasy ?? nearestAny;
  if (!best) return null;

  if (
    currentTarget !== null &&
    currentTarget.id !== best.id &&
    tick >= targetSwitchedTick &&
    tick - targetSwitchedTick < TLC_NORMAL_HOLD_TICKS
  ) {
    // Switch immediately if a nearby easy bot is found while current target is not easy; otherwise hold briefly
    if (!(nearestEasy !== null && currentTarget.tier !== 'easy') && currentD2 <= 8.0 * 8.0) {
      return currentTarget.id;
    }
  }

  return best.id;
}

export interface TlcEasyFleeState {
  readonly shouldFlee: boolean;
  readonly fleeHoldTicks: number;
  readonly fleeDest: { x: number; z: number } | null;
}

function isFinishingTarget(self: FighterState, threat: FighterState): boolean {
  if (threat.id !== self.targetId && (self.cast === null || self.cast.targetId !== threat.id)) {
    return false;
  }
  return (
    threat.hp <= TLC_EASY_FINISHING_HP ||
    threat.hp / Math.max(1, threat.maxHp) <= TLC_EASY_FINISHING_RATIO
  );
}

/**
 * Evaluates whether Easy AI should flee from nearby Hard/SuperHard/Human enemies (<= 6m,
 * unless already finishing that low-HP target) with hysteresis so it doesn't jitter back and forth.
 */
export function evaluateTlcEasyFlee(
  self: FighterState,
  fighters: readonly FighterState[],
  wasFleeing: boolean,
  prevHoldTicks: number,
  obstacles: readonly ArenaObstacle[]
): TlcEasyFleeState {
  const enterRSq = TLC_EASY_FLEE_RADIUS * TLC_EASY_FLEE_RADIUS;
  const exitRSq = TLC_EASY_FLEE_EXIT_RADIUS * TLC_EASY_FLEE_EXIT_RADIUS;

  let hasEnterThreat = false;
  let nearestThreatD2 = Infinity;
  let awayX = 0;
  let awayZ = 0;

  for (let i = 0; i < fighters.length; i += 1) {
    const f = fighters[i]!;
    if (f.teamId === self.teamId || !isTlcFighterActive(f)) continue;
    if (f.tier !== 'hard' && f.tier !== 'superHard' && f.tier !== 'human') continue;
    if (isFinishingTarget(self, f)) continue;

    const dx = self.x - f.x;
    const dz = self.z - f.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < nearestThreatD2) nearestThreatD2 = d2;

    if (d2 <= enterRSq) {
      hasEnterThreat = true;
    }
    if (d2 <= 10.0 * 10.0) {
      const d = Math.sqrt(d2);
      const w = 1 / Math.max(0.5, d2);
      if (d > 1e-4) {
        awayX += (dx / d) * w;
        awayZ += (dz / d) * w;
      } else {
        awayX += self.teamId === 0 ? -1 : 1;
      }
    }
  }

  let shouldFlee = false;
  let fleeHoldTicks = Math.max(0, prevHoldTicks - 1);

  if (hasEnterThreat) {
    shouldFlee = true;
    fleeHoldTicks = TLC_EASY_FLEE_HOLD_TICKS;
  } else if (wasFleeing && (fleeHoldTicks > 0 || nearestThreatD2 <= exitRSq)) {
    shouldFlee = true;
  } else {
    fleeHoldTicks = 0;
  }

  if (!shouldFlee) {
    return { shouldFlee: false, fleeHoldTicks: 0, fleeDest: null };
  }

  const awayLen = Math.hypot(awayX, awayZ);
  if (awayLen > 1e-4) {
    awayX /= awayLen;
    awayZ /= awayLen;
  } else {
    awayX = self.teamId === 0 ? -1 : 1;
    awayZ = 0;
  }

  // Prefer a safe dense ally cluster (>= 2 allies near each other, >= 7m away from threats, not through threat)
  let bestAllyCluster: { x: number; z: number } | null = null;
  let bestClusterScore = -Infinity;
  const clusterRSq = 8.0 * 8.0;

  for (let i = 0; i < fighters.length; i += 1) {
    const a = fighters[i]!;
    if (a.teamId !== self.teamId || a.id === self.id || !isTlcFighterActive(a)) continue;

    const dx = a.x - self.x;
    const dz = a.z - self.z;
    const dSelf = Math.sqrt(dx * dx + dz * dz);
    if (dSelf < 2.0 || dSelf > 32.0) continue;

    const dot = (dx * awayX + dz * awayZ) / dSelf;
    if (dot < -0.25) continue;

    let allyCount = 1;
    for (let j = 0; j < fighters.length; j += 1) {
      const o = fighters[j]!;
      if (o.teamId !== self.teamId || o.id === a.id || o.id === self.id || !isTlcFighterActive(o)) continue;
      const odx = o.x - a.x;
      const odz = o.z - a.z;
      if (odx * odx + odz * odz <= clusterRSq) allyCount += 1;
    }
    if (allyCount < 2) continue;

    let minThreatFromAllyD2 = Infinity;
    for (let j = 0; j < fighters.length; j += 1) {
      const e = fighters[j]!;
      if (e.teamId === self.teamId || !isTlcFighterActive(e)) continue;
      if (e.tier !== 'hard' && e.tier !== 'superHard' && e.tier !== 'human') continue;
      const edx = e.x - a.x;
      const edz = e.z - a.z;
      const ed2 = edx * edx + edz * edz;
      if (ed2 < minThreatFromAllyD2) minThreatFromAllyD2 = ed2;
    }
    if (minThreatFromAllyD2 < 7.0 * 7.0) continue;

    const sc = allyCount * 8.0 + dot * 6.0 - dSelf * 0.6;
    if (sc > bestClusterScore) {
      bestClusterScore = sc;
      bestAllyCluster = { x: a.x, z: a.z };
    }
  }

  if (bestAllyCluster !== null) {
    return {
      shouldFlee: true,
      fleeHoldTicks,
      fleeDest: clampSafeTlcPoint(bestAllyCluster.x, bestAllyCluster.z, obstacles),
    };
  }

  // Otherwise flee toward own waiting-room rally point if path is not directly blocked by the threat
  const rallyX = self.teamId === 0 ? -TLC_RALLY_X : TLC_RALLY_X;
  const rallyZ = 0;
  const rdx = rallyX - self.x;
  const rdz = rallyZ - self.z;
  const dRally = Math.sqrt(rdx * rdx + rdz * rdz);
  const rallyDot = dRally > 1e-4 ? (rdx * awayX + rdz * awayZ) / dRally : 0;

  if (dRally > 3.0 && rallyDot > -0.25) {
    return {
      shouldFlee: true,
      fleeHoldTicks,
      fleeDest: { x: rallyX, z: rallyZ },
    };
  }

  // Threat blocks direct path to rally (or already near rally) -> escape directly away inside safe bounds
  const escapePt = clampSafeTlcPoint(self.x + awayX * 12.0, self.z + awayZ * 12.0, obstacles);
  return {
    shouldFlee: true,
    fleeHoldTicks,
    fleeDest: escapePt,
  };
}

/**
 * Easy AI target selection in Thế Lực Chiến:
 * Prioritizes enemy Easy bots (within ~22m or within +16m over non-easy), else nearest active enemy.
 */
export function chooseTlcEasyTargetId(
  self: FighterState,
  fighters: readonly FighterState[]
): number | null {
  let nearestEasy: FighterState | null = null;
  let nearestEasyD = Infinity;
  let nearestAny: FighterState | null = null;
  let nearestAnyD = Infinity;

  for (let i = 0; i < fighters.length; i += 1) {
    const f = fighters[i]!;
    if (f.teamId === self.teamId || !isTlcFighterActive(f)) continue;
    const d = Math.hypot(f.x - self.x, f.z - self.z);

    if (f.tier === 'easy') {
      if (d < nearestEasyD - 1e-6 || (Math.abs(d - nearestEasyD) <= 1e-6 && (!nearestEasy || f.id < nearestEasy.id))) {
        nearestEasyD = d;
        nearestEasy = f;
      }
    }
    if (d < nearestAnyD - 1e-6 || (Math.abs(d - nearestAnyD) <= 1e-6 && (!nearestAny || f.id < nearestAny.id))) {
      nearestAnyD = d;
      nearestAny = f;
    }
  }

  if (!nearestAny) return null;
  if (nearestEasy && (nearestEasyD <= TLC_EASY_PREFER_RADIUS || nearestEasyD <= nearestAnyD + 16.0)) {
    return nearestEasy.id;
  }
  return nearestAny.id;
}

export interface TlcBrainParams {
  readonly difficulty: AiDifficulty;
  readonly actorId: number;
  readonly execCombat: (obs: AiObservation) => Command[];
  readonly evalPotionOnly: (self: AiSelfView, opp: AiOpponentView | null, world: World) => Command | null;
  readonly resetCombatState: () => void;
}

export interface TlcAiBrain {
  nextCommands(world: World): Command[];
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
  out.storedBonus = f.storedBonus;
  out.storedBonusTicks = f.storedBonusTicks;
  out.dodgeBuff = f.dodgeBuff;
  return out;
}

function toOpponentView(f: FighterState): AiOpponentView {
  return {
    id: f.id,
    teamId: f.teamId,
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
  };
}

/**
 * Creates a fast, deterministic, mode-specific AI controller state machine for Thế Lực Chiến.
 */
export function createTlcAiBrain(params: TlcBrainParams): TlcAiBrain {
  const { difficulty, actorId, execCombat, evalPotionOnly, resetCombatState } = params;

  let lastPlanTick = -1;
  let lastRound = -1;
  let wasAliveActive = false;

  let cachedMode: 'combat' | 'travel' | null = null;
  let cachedTargetId: number | null = null;
  let cachedTravelDest: { x: number; z: number } | null = null;
  let targetSwitchedTick = -100;

  let isFleeing = false;
  let fleeHoldTicks = 0;
  let lastFleeMoveTick = -100;
  let lastTravelMoveTick = -100;

  // Reusable per-controller scratch buffers to minimize GC under 35 concurrent AIs
  const squadScratch: FighterState[] = [];
  const candidatesScratch: FighterState[] = [];
  const visitedScratch = new Set<number>();
  const alliesScratch: FighterState[] = [];
  const enemiesScratch: FighterState[] = [];
  const nearbyAlliesScratch: AiAllyView[] = [];
  const nearbyEnemiesScratch: AiOpponentView[] = [];
  const selfViewScratch = {} as Mutable<AiSelfView>;

  const resetAll = (): void => {
    lastPlanTick = -1;
    wasAliveActive = false;
    cachedMode = null;
    cachedTargetId = null;
    cachedTravelDest = null;
    targetSwitchedTick = -100;
    isFleeing = false;
    fleeHoldTicks = 0;
    lastFleeMoveTick = -100;
    lastTravelMoveTick = -100;
    resetCombatState();
  };

  const issueTravelMove = (
    self: FighterState,
    world: World,
    dest: { x: number; z: number },
    cmds: Command[]
  ): void => {
    const wp = steerThroughTlcGate(self.x, self.z, dest.x, dest.z) ?? dest;
    if (Math.hypot(wp.x - self.x, wp.z - self.z) <= 0.45) {
      return;
    }
    const needNewMove =
      self.state !== 'move' ||
      self.moveTarget === null ||
      Math.hypot(self.moveTarget.x - wp.x, self.moveTarget.z - wp.z) > 1.8 ||
      world.tick - lastTravelMoveTick >= TLC_RECALC_INTERVAL;
    if (needNewMove) {
      lastTravelMoveTick = world.tick;
      cmds.push({ actor: self.id, type: 'move', x: wp.x, z: wp.z });
    }
  };

  const buildCombatObs = (self: FighterState, target: FighterState, world: World): AiObservation => {
    const selfView = toSelfView(self, selfViewScratch);
    const oppView = toOpponentView(target);

    nearbyAlliesScratch.length = 0;
    nearbyEnemiesScratch.length = 0;
    nearbyEnemiesScratch.push(oppView);

    const enemyRadSq = 14.5 * 14.5;
    const allyRadSq = 6.5 * 6.5;

    for (let i = 0; i < world.fighters.length; i += 1) {
      const f = world.fighters[i]!;
      if (f.id === self.id || f.id === target.id || !isTlcFighterActive(f)) continue;
      const dx = f.x - self.x;
      const dz = f.z - self.z;
      const d2 = dx * dx + dz * dz;
      if (f.teamId === self.teamId) {
        if (d2 <= allyRadSq) nearbyAlliesScratch.push(toAllyView(f));
      } else {
        if (d2 <= enemyRadSq) nearbyEnemiesScratch.push(toOpponentView(f));
      }
    }

    return {
      tick: world.tick,
      round: world.round,
      phase: world.phase,
      arenaHalfSize: world.config.arenaHalfSize,
      obstacles: world.config.obstacles,
      tickRate: world.config.tickRate,
      hpPotionHeal: world.config.hpPotionHeal,
      potionCooldownTicks: world.config.potionCooldownTicks,
      kepWindowTicks: world.config.kepWindowTicks,
      kepBankExpireTicks: world.config.kepBankExpireTicks,
      self: selfView,
      opponent: oppView,
      allies: nearbyAlliesScratch,
      enemies: nearbyEnemiesScratch,
    };
  };

  const nextCommands = (world: World): Command[] => {
    if (world.phase !== 'fighting') {
      if (wasAliveActive) resetAll();
      return [];
    }

    const self = findFighterFast(world.fighters, actorId);
    if (!self || !isTlcFighterActive(self)) {
      if (wasAliveActive) resetAll();
      return [];
    }

    if (!wasAliveActive || world.round !== lastRound) {
      lastRound = world.round;
      wasAliveActive = true;
      lastPlanTick = -1;
      cachedMode = null;
      cachedTargetId = null;
      cachedTravelDest = null;
      isFleeing = false;
      fleeHoldTicks = 0;
    }

    const isStaggeredRecalcTick =
      lastPlanTick < 0 ||
      world.tick < lastPlanTick ||
      world.tick - lastPlanTick >= TLC_RECALC_INTERVAL ||
      (world.tick + actorId) % TLC_RECALC_INTERVAL === 0;

    // --- Easy AI: check flee first (every tick using O(N) squared-dist scan, zero allocations) ---
    if (difficulty === 'easy') {
      const flee = evaluateTlcEasyFlee(
        self,
        world.fighters,
        isFleeing,
        fleeHoldTicks,
        world.config.obstacles
      );
      isFleeing = flee.shouldFlee;
      fleeHoldTicks = flee.fleeHoldTicks;

      if (flee.shouldFlee && flee.fleeDest !== null) {
        const cmds: Command[] = [];
        const pot = evalPotionOnly(toSelfView(self, selfViewScratch), null, world);
        if (pot) cmds.push(pot);

        const wp =
          steerThroughTlcGate(self.x, self.z, flee.fleeDest.x, flee.fleeDest.z) ?? flee.fleeDest;
        const needMove =
          self.state !== 'move' ||
          self.moveTarget === null ||
          Math.hypot(self.moveTarget.x - wp.x, self.moveTarget.z - wp.z) > 1.8 ||
          world.tick - lastFleeMoveTick >= 12;
        if (needMove) {
          lastFleeMoveTick = world.tick;
          cmds.push({ actor: self.id, type: 'move', x: wp.x, z: wp.z });
        }
        return cmds;
      }
    }

    // --- Validate cached target ---
    let resolvedTarget: FighterState | null = null;
    if (cachedTargetId !== null) {
      const cand = findFighterFast(world.fighters, cachedTargetId);
      if (cand && cand.teamId !== self.teamId && isTlcFighterActive(cand)) {
        resolvedTarget = cand;
      } else {
        cachedTargetId = null;
        if (cachedMode === 'combat') cachedMode = null;
      }
    }

    // --- Periodic staggered target / local-squad recalculation ---
    const needUrgentRecalc =
      cachedMode === null ||
      (cachedMode === 'combat' && resolvedTarget === null);

    if (needUrgentRecalc || isStaggeredRecalcTick) {
      lastPlanTick = world.tick;

      if (difficulty === 'hard') {
        const plan = planTlcHardLocalDecision({
          self,
          world,
          prevTargetId: cachedTargetId,
          targetSwitchedTick,
          squadScratch,
          candidatesScratch,
          visitedScratch,
          alliesScratch,
          enemiesScratch,
        });
        cachedMode = plan.mode;
        if (plan.targetId !== cachedTargetId) {
          if (plan.targetId !== null) targetSwitchedTick = world.tick;
          cachedTargetId = plan.targetId;
        }
        cachedTravelDest = plan.travelDest;
        resolvedTarget =
          cachedTargetId !== null
            ? (findFighterFast(world.fighters, cachedTargetId) ?? null)
            : null;
      } else if (difficulty === 'normal') {
        const chosenId = chooseTlcNormalTargetId(
          self,
          world.fighters,
          cachedTargetId,
          world.tick,
          targetSwitchedTick
        );
        if (chosenId !== cachedTargetId) {
          if (chosenId !== null) targetSwitchedTick = world.tick;
          cachedTargetId = chosenId;
        }
        resolvedTarget =
          cachedTargetId !== null
            ? (findFighterFast(world.fighters, cachedTargetId) ?? null)
            : null;
        cachedMode = resolvedTarget ? 'combat' : 'travel';
        cachedTravelDest = resolvedTarget ? null : arenaCenterSpread(self.id);
      } else {
        const chosenId = chooseTlcEasyTargetId(self, world.fighters);
        if (chosenId !== cachedTargetId) {
          if (chosenId !== null) targetSwitchedTick = world.tick;
          cachedTargetId = chosenId;
        }
        resolvedTarget =
          cachedTargetId !== null
            ? (findFighterFast(world.fighters, cachedTargetId) ?? null)
            : null;
        cachedMode = resolvedTarget ? 'combat' : 'travel';
        cachedTravelDest = resolvedTarget ? null : arenaCenterSpread(self.id);
      }
    }

    // --- Travel / Gate Exit (no local combat target or need to pass through gate) ---
    if (cachedMode === 'travel' || resolvedTarget === null) {
      const cmds: Command[] = [];
      const pot = evalPotionOnly(toSelfView(self, selfViewScratch), null, world);
      if (pot) cmds.push(pot);
      const dest = cachedTravelDest ?? arenaCenterSpread(self.id);
      issueTravelMove(self, world, dest, cmds);
      return cmds;
    }

    // If path to target is blocked by the waiting-room gate jamb wall, steer cleanly through the gate first
    const gateWp = steerThroughTlcGate(self.x, self.z, resolvedTarget.x, resolvedTarget.z);
    const tdx = resolvedTarget.x - self.x;
    const tdz = resolvedTarget.z - self.z;
    const distSqToTarget = tdx * tdx + tdz * tdz;
    const farTravelForStandard =
      difficulty !== 'hard' &&
      distSqToTarget > TLC_HARD_LOCAL_ENEMY_RADIUS * TLC_HARD_LOCAL_ENEMY_RADIUS &&
      self.cast === null &&
      self.state !== 'chase' &&
      self.kepBank === null;

    if (gateWp !== null || farTravelForStandard) {
      const cmds: Command[] = [];
      if (self.targetId !== resolvedTarget.id && self.state !== 'chase') {
        cmds.push({ actor: self.id, type: 'target', targetId: resolvedTarget.id, autoAttack: false });
      }
      const pot = evalPotionOnly(
        toSelfView(self, selfViewScratch),
        toOpponentView(resolvedTarget),
        world
      );
      if (pot) cmds.push(pot);
      issueTravelMove(self, world, gateWp ?? { x: resolvedTarget.x, z: resolvedTarget.z }, cmds);
      return cmds;
    }

    // --- Execute character combat using shared 12c / standard playbooks ---
    const obs = buildCombatObs(self, resolvedTarget, world);
    return execCombat(obs);
  };

  return { nextCommands };
}
