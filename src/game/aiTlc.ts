import { hypot2 } from '../sim/hypot';
import {
  findBoss,
  isBossActive,
  isBossActor,
  isPointInSmallBossZone,
  isPointInWaitZone,
} from '../sim/boss';
import { getCharacter } from '../sim/characters';
import {
  TLC_BOSS_ID_BASE,
  TLC_GATE_PASS_HALF_Z,
  TLC_LEFT_WAIT_WALK_RECT,
  TLC_MAIN_RECT,
  TLC_MAIN_WALK_RECT,
  TLC_RALLY_X,
  TLC_RIGHT_WAIT_WALK_RECT,
  TLC_TIER_POINTS,
} from '../sim/config';
import { findCombatTarget, isActorActive } from '../sim/entity';
import { isActorVisibleToTeam } from '../sim/tamLo/vision';
import type {
  ArenaObstacle,
  BalanceId,
  BossState,
  CombatTarget,
  Command,
  FighterState,
  TeamId,
  World,
} from '../sim/types';
import { getOpponentProfile } from './aiKnowledge';
import { createAiRng } from './aiRng';
import { clampSafeArenaPoint, clampSafeTlcPoint } from './aiTeam';
import type { AiAllyView, AiObservation, AiOpponentView, AiSelfView } from './ai';
import type { AiDifficulty } from './flow';

export const TLC_RECALC_INTERVAL = 8;
export const TLC_ALLY_SEPARATION_RADIUS = 1.6;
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
export const TLC_EASY_MAX_FLEE_TICKS = 180;
export const TLC_EASY_REENGAGE_TICKS = 180;
export const TLC_EASY_FINISHING_HP = 300;
export const TLC_EASY_FINISHING_RATIO = 0.25;
export const TLC_EASY_PREFER_RADIUS = 22.0;

export const TLC_CHASE_MAX_TICKS = 180;
export const TLC_CHASE_MAX_ANCHOR_DIST = 12.0;
export const TLC_ABANDON_COOLDOWN_TICKS = 180;

export interface TlcObservedVel {
  vx: number;
  vz: number;
  lastX: number;
  lastZ: number;
}

/**
 * Deterministic per-bot personality profile in Thế Lực Chiến keyed by `(seed, actorId)`.
 * Never touches `world` RNG; modulates reaction delay, decision phase, combat range,
 * chase leash, flee threshold/spread, flank preference, boldness, and target tie-breaking.
 */
export interface TlcBotPersonality {
  readonly seed: number;
  readonly actorId: number;
  readonly reactionDelayOffset: number;
  readonly decisionIntervalTicks: number;
  readonly decisionPhaseTicks: number;
  readonly fleeTriggerRadius: number;
  readonly fleeHpThreshold: number;
  readonly fightBackTargetHpRatio: number;
  readonly tacticalRetreatHpFraction: number;
  readonly fightBackSelfHpFraction: number;
  readonly preferredRangeScale: number;
  readonly chaseMaxTicks: number;
  readonly chaseMaxAnchorDist: number;
  readonly maxFleeTicks: number;
  readonly reengageCooldownTicks: number;
  readonly boldness: number;
  readonly flankSign: 1 | -1;
  readonly flankAngleRad: number;
  readonly fleeSpreadAngleRad: number;
  readonly modeSwitchHoldTicks: number;
  readonly targetTieSeed: number;
}

/** Creates an isolated deterministic personality for one Thế Lực Chiến bot. */
export function createTlcBotPersonality(seed: number, actorId: number): TlcBotPersonality {
  const pRng = createAiRng((seed ^ 0x517cc1b7) >>> 0, actorId);
  const boldness = pRng.nextFloat();
  const decisionIntervalTicks = pRng.nextInt(6, 11);
  const decisionPhaseTicks = pRng.nextInt(0, decisionIntervalTicks - 1);
  const flankSign: 1 | -1 = pRng.chance(0.5) ? 1 : -1;

  // Bold bots trigger flee slightly closer/lower-HP and hold slightly tighter preferred range
  const fleeTriggerRadius = Number((5.3 + (1 - boldness) * 1.3 + pRng.nextRange(-0.15, 0.15)).toFixed(3));
  const fleeHpThreshold = Number((0.46 + (1 - boldness) * 0.28 + pRng.nextRange(-0.04, 0.04)).toFixed(3));
  const tacticalRetreatHpFraction = Number((0.18 + (1 - boldness) * 0.14 + pRng.nextRange(-0.02, 0.02)).toFixed(3));
  const fightBackSelfHpFraction = Number((tacticalRetreatHpFraction + 0.16 + boldness * 0.08).toFixed(3));
  const preferredRangeScale = Number((0.86 + (1 - boldness) * 0.24 + pRng.nextRange(-0.03, 0.06)).toFixed(3));
  const chaseMaxTicks = Math.round(145 + boldness * 52 + pRng.nextRange(-5, 12));
  const chaseMaxAnchorDist = Number((9.6 + boldness * 4.2 + pRng.nextRange(-0.2, 0.5)).toFixed(2));
  const maxFleeTicks = pRng.nextInt(132, 170);
  const reengageCooldownTicks = pRng.nextInt(150, 215);

  const rawTie = Math.imul((seed ^ 0x9e3779b9) >>> 0, (actorId + 31) >>> 0) ^ (actorId * 0x85ebca6b);

  return {
    seed,
    actorId,
    reactionDelayOffset: pRng.nextInt(0, 12),
    decisionIntervalTicks,
    decisionPhaseTicks,
    fleeTriggerRadius,
    fleeHpThreshold,
    fightBackTargetHpRatio: Number((0.19 + boldness * 0.13).toFixed(3)),
    tacticalRetreatHpFraction,
    fightBackSelfHpFraction,
    preferredRangeScale,
    chaseMaxTicks,
    chaseMaxAnchorDist,
    maxFleeTicks,
    reengageCooldownTicks,
    boldness: Number(boldness.toFixed(4)),
    flankSign,
    flankAngleRad: Number(pRng.nextRange(0.24, 0.68).toFixed(3)),
    fleeSpreadAngleRad: Number(pRng.nextRange(-0.68, 0.68).toFixed(3)),
    modeSwitchHoldTicks: pRng.nextInt(30, 70),
    targetTieSeed: rawTie >>> 0,
  };
}

/** Deterministic zero-allocation tie-break noise in [-1, 1] per `(seed, entityId)`. */
export function tieBreakNoise(seed: number, entityId: number): number {
  let h = (seed ^ Math.imul((entityId + 1) >>> 0, 0x45d9f3b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
  h ^= h >>> 16;
  return (h / 0xffffffff) * 2 - 1;
}

function rotateVec2(x: number, z: number, angleRad: number): { x: number; z: number } {
  if (Math.abs(angleRad) <= 1e-5) return { x, z };
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  return { x: x * c - z * s, z: x * s + z * c };
}

/**
 * Computes gentle crowd-separation push away from active teammates closer than `radius` (default 1.6m).
 * Uses zero heap allocations and guarantees anti-symmetric repulsion even on exact position overlap.
 */
export function computeAllySeparation(
  self: FighterState,
  fighters: readonly FighterState[],
  out: { x: number; z: number },
  radius = TLC_ALLY_SEPARATION_RADIUS
): number {
  let pushX = 0;
  let pushZ = 0;
  const rSq = radius * radius;
  for (let i = 0; i < fighters.length; i += 1) {
    const f = fighters[i]!;
    if (f.id === self.id || f.teamId !== self.teamId || !isTlcFighterActive(f)) continue;
    const dx = self.x - f.x;
    const dz = self.z - f.z;
    const dSq = dx * dx + dz * dz;
    if (dSq >= rSq) continue;
    if (dSq <= 1e-6) {
      const lo = Math.min(self.id, f.id) + 1;
      const sign = self.id < f.id ? -1 : 1;
      const angle = ((lo * 1.6180339) % 1) * Math.PI * 2;
      pushX += Math.cos(angle) * sign * radius;
      pushZ += Math.sin(angle) * sign * radius;
    } else {
      const d = Math.sqrt(dSq);
      const weight = ((radius - d) / radius) * 1.25;
      pushX += (dx / d) * weight;
      pushZ += (dz / d) * weight;
    }
  }
  const len = hypot2(pushX, pushZ);
  if (len <= 1e-5) {
    out.x = 0;
    out.z = 0;
    return 0;
  }
  // Cap push step to ~1.55m so movement nudges remain smooth
  const capped = Math.min(1.55, Math.max(0.65, len));
  out.x = (pushX / len) * capped;
  out.z = (pushZ / len) * capped;
  return len;
}

const GATE_WALL_X = TLC_MAIN_RECT.maxX; // 37.5 divider wall center
const GATE_SAFE_HALF_Z = Math.max(2.0, TLC_GATE_PASS_HALF_Z - 0.55); // 2.5m safe AI steer margin

function radialAwaySpeed(
  fromX: number,
  fromZ: number,
  target: Pick<FighterState, 'id' | 'x' | 'z'>,
  velMap?: ReadonlyMap<number, TlcObservedVel>
): number {
  if (!velMap) return 0;
  const v = velMap.get(target.id);
  if (!v) return 0;
  const dx = target.x - fromX;
  const dz = target.z - fromZ;
  const d = hypot2(dx, dz);
  if (d <= 0.1) return 0;
  return (dx * v.vx + dz * v.vz) / d;
}

function observedSpeed(id: number, velMap?: ReadonlyMap<number, TlcObservedVel>): number {
  if (!velMap) return 0;
  const v = velMap.get(id);
  if (!v) return 0;
  return hypot2(v.vx, v.vz);
}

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

function clampModeSafePoint(world: World, x: number, z: number): { x: number; z: number } {
  return world.config.mode === 'tamLo'
    ? clampSafeArenaPoint(x, z, world.config.arenaHalfSize, world.config.obstacles)
    : clampSafeTlcPoint(x, z, world.config.obstacles);
}

function steerAroundTamLoObstacle(
  world: World,
  selfX: number,
  selfZ: number,
  destX: number,
  destZ: number
): { x: number; z: number } | null {
  const dx = destX - selfX;
  const dz = destZ - selfZ;
  const segLenSq = dx * dx + dz * dz;
  if (segLenSq < 1e-4) return null;

  let bestT = Infinity;
  let bestCx = 0;
  let bestCz = 0;
  let bestClearR = 0;
  const checkCircle = (cx: number, cz: number, r: number) => {
    const clearR = r + 0.85;
    const t = clamp(((cx - selfX) * dx + (cz - selfZ) * dz) / segLenSq, 0, 1);
    if (t <= 0.02 || t >= 0.98) return;
    const px = selfX + dx * t;
    const pz = selfZ + dz * t;
    const dSq = (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
    if (dSq < clearR * clearR && t < bestT) {
      bestT = t;
      bestCx = cx;
      bestCz = cz;
      bestClearR = r + 1.45;
    }
  };
  for (const obs of world.config.obstacles) checkCircle(obs.x, obs.z, obs.r);
  for (const s of world.structures) {
    if (s.hp > 0) checkCircle(s.x, s.z, s.radius);
  }
  if (!Number.isFinite(bestT)) return null;

  const segLen = Math.sqrt(segLenSq);
  const perpX = -dz / segLen;
  const perpZ = dx / segLen;
  const sign = (selfX - bestCx) * perpX + (selfZ - bestCz) * perpZ >= 0 ? 1 : -1;
  return clampSafeArenaPoint(
    bestCx + perpX * sign * bestClearR,
    bestCz + perpZ * sign * bestClearR,
    world.config.arenaHalfSize,
    world.config.obstacles
  );
}

function steerTravelDestForMode(
  world: World,
  selfX: number,
  selfZ: number,
  destX: number,
  destZ: number
): { x: number; z: number } | null {
  if (world.config.mode === 'tamLo') {
    return steerAroundTamLoObstacle(world, selfX, selfZ, destX, destZ);
  }
  return steerThroughTlcGate(selfX, selfZ, destX, destZ);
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
  const leftWaitMaxX = TLC_LEFT_WAIT_WALK_RECT.maxX; // -38.61
  const mainMinX = TLC_MAIN_WALK_RECT.minX; // -36.39
  const mainMaxX = TLC_MAIN_WALK_RECT.maxX; // 36.39
  const rightWaitMinX = TLC_RIGHT_WAIT_WALK_RECT.minX; // 38.61

  // Left waiting room divider wall at x = -37.5 (walkable edges -38.61 | -36.39)
  if (selfX <= mainMinX && destX > leftWaitMaxX + 0.3) {
    const dx = destX - selfX;
    if (dx > 1e-6) {
      const t = (-GATE_WALL_X - selfX) / dx;
      const zCross = selfZ + t * (destZ - selfZ);
      const nearWallOutside = selfX > leftWaitMaxX - 1.2 && Math.abs(selfZ) > GATE_SAFE_HALF_Z;
      if (Math.abs(zCross) > GATE_SAFE_HALF_Z || nearWallOutside) {
        const gz = clamp(destZ, -2.1, 2.1);
        return nearWallOutside
          ? { x: leftWaitMaxX - 0.6, z: gz }
          : { x: mainMinX + 1.4, z: gz };
      }
    }
  } else if (selfX >= leftWaitMaxX && destX < mainMinX - 0.3) {
    const dx = destX - selfX;
    if (dx < -1e-6) {
      const t = (-GATE_WALL_X - selfX) / dx;
      const zCross = selfZ + t * (destZ - selfZ);
      const nearWallMain = selfX < mainMinX + 1.2 && Math.abs(selfZ) > GATE_SAFE_HALF_Z;
      if (Math.abs(zCross) > GATE_SAFE_HALF_Z || nearWallMain) {
        const gz = clamp(destZ, -2.0, 2.0);
        return nearWallMain
          ? { x: mainMinX + 1.0, z: gz }
          : { x: leftWaitMaxX - 1.0, z: gz };
      }
    }
  }

  // Right waiting room divider wall at x = +37.5 (walkable edges 36.39 | 38.61)
  if (selfX >= mainMaxX && destX < rightWaitMinX - 0.3) {
    const dx = destX - selfX;
    if (dx < -1e-6) {
      const t = (GATE_WALL_X - selfX) / dx;
      const zCross = selfZ + t * (destZ - selfZ);
      const nearWallOutside = selfX < rightWaitMinX + 1.2 && Math.abs(selfZ) > GATE_SAFE_HALF_Z;
      if (Math.abs(zCross) > GATE_SAFE_HALF_Z || nearWallOutside) {
        const gz = clamp(destZ, -2.1, 2.1);
        return nearWallOutside
          ? { x: rightWaitMinX + 0.6, z: gz }
          : { x: mainMaxX - 1.4, z: gz };
      }
    }
  } else if (selfX <= rightWaitMinX && destX > mainMaxX + 0.3) {
    const dx = destX - selfX;
    if (dx > 1e-6) {
      const t = (GATE_WALL_X - selfX) / dx;
      const zCross = selfZ + t * (destZ - selfZ);
      const nearWallMain = selfX > mainMaxX - 1.2 && Math.abs(selfZ) > GATE_SAFE_HALF_Z;
      if (Math.abs(zCross) > GATE_SAFE_HALF_Z || nearWallMain) {
        const gz = clamp(destZ, -2.0, 2.0);
        return nearWallMain
          ? { x: mainMaxX - 1.0, z: gz }
          : { x: rightWaitMinX + 1.0, z: gz };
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

// ---------------------------------------------------------------------------
// 16q: backline hunters. Hard / SuperHard groups detach 1-2 mobile fighters to kill outer-ring ranged "cannons".
// Everything below is a pure function of the visible world state (no RNG, no kepBank / future commands) so every
// member of a group derives the same assignment. Hysteresis comes from visible state: a group member whose
// `targetId` already is the shooter stays a hunter until a drop condition fires.
// ---------------------------------------------------------------------------
export const TLC_HUNTER_CLUSTER_RADIUS = 6.0;
export const TLC_HUNTER_CLUSTER_MIN = 4;
export const TLC_HUNTER_CLUSTER_KEEP_MIN = 3;
export const TLC_HUNTER_CLUSTER_MAX_GROUP_DIST = 12.0;
export const TLC_HUNTER_MIN_RANGE = 5;
export const TLC_HUNTER_OUTER_DIST = 5.0;
export const TLC_HUNTER_KEEP_OUTER_DIST = 3.5;
export const TLC_HUNTER_REACH_MARGIN = 3.0;
export const TLC_HUNTER_GROUP_RADIUS = 18.0;
export const TLC_HUNTER_START_DIST = 16.0;
export const TLC_HUNTER_DROP_DIST = 18.0;
export const TLC_HUNTER_START_HP = 0.5;
export const TLC_HUNTER_DROP_HP = 0.35;
export const TLC_HUNTER_DETOUR_RADIUS = 7.5;
export const TLC_HUNTER_AVOID_RADIUS = 5.8;
/** Minimum hold (ticks at 30 Hz, ~3s) a bot keeps hunting before the brain accepts a re-plan that drops it. */
export const TLC_HUNTER_MIN_HOLD_TICKS = 90;

const TLC_HUNTER_MOBILE_IDS: ReadonlySet<string> = new Set([
  'ninja',
  'kiemKhach',
  'quyenSu',
  'thietThuong',
  'daoKhach',
]);

export interface TlcBacklineHunt {
  readonly shooterId: number;
  readonly hunterIds: readonly number[];
  readonly centerX: number;
  readonly centerZ: number;
}

const hGroupScratch: FighterState[] = [];
const hCandScratch: FighterState[] = [];
const hVisitedScratch = new Set<number>();
const hHunterScratch: FighterState[] = [];

function fighterAttackRange(f: FighterState): number {
  return getCharacter(f.characterId).attackRange ?? 2.5;
}

function hunterRank(a: FighterState, b: FighterState, sx: number, sz: number): number {
  const ca = TLC_HUNTER_MOBILE_IDS.has(a.characterId) ? 0 : 1;
  const cb = TLC_HUNTER_MOBILE_IDS.has(b.characterId) ? 0 : 1;
  if (ca !== cb) return ca - cb;
  const da = hypot2(a.x - sx, a.z - sz);
  const db = hypot2(b.x - sx, b.z - sz);
  if (Math.abs(da - db) > 1e-6) return da - db;
  return a.id - b.id;
}

/**
 * Pure backline-hunter assignment for the Hard / SuperHard group around `self` (connected within 18m).
 * Returns null when nothing should be detached. All members of the same group get the same answer.
 */
export function computeTlcBacklineHunt(
  self: FighterState,
  world: World,
  abandonedUntil?: ReadonlyMap<number, number>
): TlcBacklineHunt | null {
  const fighters = world.fighters;

  // Cheap early exit: any living visible enemy with a long attack range?
  let anyRanged = false;
  for (let i = 0; i < fighters.length; i += 1) {
    const f = fighters[i]!;
    if (
      f.teamId !== self.teamId &&
      isTlcFighterActive(f) &&
      isActorVisibleToTeam(world, f, self.teamId) &&
      fighterAttackRange(f) >= TLC_HUNTER_MIN_RANGE
    ) {
      anyRanged = true;
      break;
    }
  }
  if (!anyRanged) return null;

  const group = findLocalHardSquad(
    self,
    fighters,
    TLC_HUNTER_GROUP_RADIUS,
    hGroupScratch,
    hCandScratch,
    hVisitedScratch
  );
  const cap = group.length >= 5 ? 2 : group.length >= 3 ? 1 : 0;
  if (cap === 0) return null;

  // Cluster: >= 4 fighters (both teams, ignoring enemy ranged shooters) within 6m of a fighter, nearest to the group.
  const rSq = TLC_HUNTER_CLUSTER_RADIUS * TLC_HUNTER_CLUSTER_RADIUS;
  const maxGroupSq = TLC_HUNTER_CLUSTER_MAX_GROUP_DIST * TLC_HUNTER_CLUSTER_MAX_GROUP_DIST;
  let strictD = Infinity;
  let strictX = 0;
  let strictZ = 0;
  let keepD = Infinity;
  let keepX = 0;
  let keepZ = 0;
  for (let i = 0; i < fighters.length; i += 1) {
    const a = fighters[i]!;
    if (!isTlcFighterActive(a)) continue;
    if (a.teamId !== self.teamId && fighterAttackRange(a) >= TLC_HUNTER_MIN_RANGE) continue;
    let n = 0;
    let sx = 0;
    let sz = 0;
    let allies = 0;
    let foes = 0;
    for (let j = 0; j < fighters.length; j += 1) {
      const b = fighters[j]!;
      if (!isTlcFighterActive(b)) continue;
      const bIsFoe = b.teamId !== self.teamId;
      if (bIsFoe && (!isActorVisibleToTeam(world, b, self.teamId) || fighterAttackRange(b) >= TLC_HUNTER_MIN_RANGE)) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      if (dx * dx + dz * dz > rSq) continue;
      n += 1;
      sx += b.x;
      sz += b.z;
      if (bIsFoe) foes += 1;
      else allies += 1;
    }
    if (n < TLC_HUNTER_CLUSTER_KEEP_MIN || allies === 0 || foes === 0) continue;
    const cx = sx / n;
    const cz = sz / n;
    let gd = Infinity;
    for (let g = 0; g < group.length; g += 1) {
      const m = group[g]!;
      const d2 = (m.x - cx) * (m.x - cx) + (m.z - cz) * (m.z - cz);
      if (d2 < gd) gd = d2;
    }
    if (gd > maxGroupSq) continue;
    if (n >= TLC_HUNTER_CLUSTER_MIN && gd < strictD - 1e-9) {
      strictD = gd;
      strictX = cx;
      strictZ = cz;
    }
    if (gd < keepD - 1e-9) {
      keepD = gd;
      keepX = cx;
      keepZ = cz;
    }
  }
  const hasStrict = Number.isFinite(strictD);
  if (!hasStrict && !Number.isFinite(keepD)) return null;

  // Shooter candidates
  const enemyTeam = self.teamId === 0 ? 1 : 0;
  const waitBlocked = isEnemyWaitZonePushBlocked(world);
  let best: FighterState | null = null;
  let bestScore = -Infinity;
  let bestCx = 0;
  let bestCz = 0;
  for (let i = 0; i < fighters.length; i += 1) {
    const e = fighters[i]!;
    if (e.teamId === self.teamId || !isTlcFighterActive(e) || !isActorVisibleToTeam(world, e, self.teamId)) continue;
    const range = fighterAttackRange(e);
    if (range < TLC_HUNTER_MIN_RANGE) continue;
    if (abandonedUntil !== undefined && (abandonedUntil.get(e.id) ?? -1) > world.tick) continue;
    if (waitBlocked && isPointInWaitZone(enemyTeam, e.x, e.z)) continue;

    let incumbent = false;
    for (let g = 0; g < group.length; g += 1) {
      if (group[g]!.targetId === e.id) {
        incumbent = true;
        break;
      }
    }
    // Relaxed cluster only counts for a shooter we are already hunting (keeps the hold through a single death).
    const cx = hasStrict ? strictX : incumbent ? keepX : NaN;
    const cz = hasStrict ? strictZ : incumbent ? keepZ : NaN;
    if (Number.isNaN(cx)) continue;
    const d = hypot2(e.x - cx, e.z - cz);
    if (d <= (incumbent ? TLC_HUNTER_KEEP_OUTER_DIST : TLC_HUNTER_OUTER_DIST)) continue;

    const castAlly = e.cast !== null ? findFighterFast(fighters, e.cast.targetId) : undefined;
    const tgtAlly = e.targetId !== null ? findFighterFast(fighters, e.targetId) : undefined;
    const shootsAlly =
      (castAlly !== undefined && castAlly.teamId === self.teamId) ||
      (tgtAlly !== undefined && tgtAlly.teamId === self.teamId && isTlcFighterActive(tgtAlly));
    if (d > range + TLC_HUNTER_REACH_MARGIN && !shootsAlly) continue;

    const score =
      (TLC_TIER_POINTS[e.tier] ?? 5) * 4 +
      Math.min(240, e.stats.damage / 25) +
      (shootsAlly ? 120 : 0) +
      (incumbent ? 220 : 0) -
      d * 4;
    if (score > bestScore + 1e-6 || (Math.abs(score - bestScore) <= 1e-6 && best !== null && e.id < best.id)) {
      best = e;
      bestScore = score;
      bestCx = cx;
      bestCz = cz;
    }
  }
  if (best === null) return null;

  // Hunters: incumbents (already targeting the shooter) keep their slot, then fresh healthy volunteers.
  const hunters = hHunterScratch;
  hunters.length = 0;
  const sx = best.x;
  const sz = best.z;
  const dropSq = TLC_HUNTER_DROP_DIST * TLC_HUNTER_DROP_DIST;
  const startSq = TLC_HUNTER_START_DIST * TLC_HUNTER_START_DIST;
  for (let g = 0; g < group.length; g += 1) {
    const m = group[g]!;
    if (m.targetId !== best.id) continue;
    if (m.hp / Math.max(1, m.maxHp) < TLC_HUNTER_DROP_HP) continue;
    if ((m.x - sx) * (m.x - sx) + (m.z - sz) * (m.z - sz) > dropSq) continue;
    hunters.push(m);
  }
  hunters.sort((a, b) => hunterRank(a, b, sx, sz));
  if (hunters.length > cap) hunters.length = cap;
  if (hunters.length < cap) {
    const fresh: FighterState[] = [];
    for (let g = 0; g < group.length; g += 1) {
      const m = group[g]!;
      if (m.kepBank !== null || hunters.includes(m)) continue;
      if (m.hp / Math.max(1, m.maxHp) < TLC_HUNTER_START_HP) continue;
      if ((m.x - sx) * (m.x - sx) + (m.z - sz) * (m.z - sz) > startSq) continue;
      fresh.push(m);
    }
    fresh.sort((a, b) => hunterRank(a, b, sx, sz));
    for (let i = 0; i < fresh.length && hunters.length < cap; i += 1) hunters.push(fresh[i]!);
  }
  if (hunters.length === 0) return null;
  const hunterIds: number[] = [];
  for (let i = 0; i < hunters.length; i += 1) hunterIds.push(hunters[i]!.id);
  return { shooterId: best.id, hunterIds, centerX: bestCx, centerZ: bestCz };
}

/**
 * Waypoint that walks around the rim of the fight cluster toward `target` instead of straight through the crowd.
 * Returns null when the straight line already stays clear of the cluster.
 */
export function computeTlcHunterDetour(
  sx: number,
  sz: number,
  tx: number,
  tz: number,
  cx: number,
  cz: number,
  preferSign: 1 | -1
): { x: number; z: number } | null {
  const dx = tx - sx;
  const dz = tz - sz;
  const len2 = dx * dx + dz * dz;
  if (len2 < 1e-6) return null;
  const t = clamp(((cx - sx) * dx + (cz - sz) * dz) / len2, 0, 1);
  if (hypot2(sx + dx * t - cx, sz + dz * t - cz) >= TLC_HUNTER_AVOID_RADIUS) return null;
  const rs = hypot2(sx - cx, sz - cz);
  const as = Math.atan2(sz - cz, sx - cx);
  const at = Math.atan2(tz - cz, tx - cx);
  let delta = at - as;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  let dir: number = Math.sign(delta);
  if (dir === 0 || Math.abs(Math.abs(delta) - Math.PI) < 0.35) dir = preferSign;
  const R = Math.max(TLC_HUNTER_DETOUR_RADIUS, Math.min(rs, 10));
  // Still inside the crowd: mostly step radially out first, then slide along the rim.
  const step = Math.min(Math.abs(delta), rs < R - 1.0 ? 0.35 : 0.9);
  const ang = as + dir * step;
  const wx = cx + Math.cos(ang) * R;
  const wz = cz + Math.sin(ang) * R;
  if (hypot2(wx - sx, wz - sz) < 1.0) return null;
  return { x: wx, z: wz };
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
export interface TlcHardScoreOpts {
  readonly assistRadius?: number;
  readonly velMap?: ReadonlyMap<number, TlcObservedVel>;
  readonly abandonedUntil?: ReadonlyMap<number, number>;
  readonly tick?: number;
  readonly self?: FighterState;
  readonly personality?: TlcBotPersonality;
  /** 16r: balance set of the match (passive profile lookup; shield counts as HP). */
  readonly balance?: BalanceId;
}

export function scoreTlcHardEnemy(
  enemy: FighterState,
  squad: readonly FighterState[],
  squadIds: ReadonlySet<number>,
  allActiveAllies: readonly FighterState[],
  assistRadiusOrOpts: number | TlcHardScoreOpts = 12.0
): TlcHardEnemyScore {
  const opts: TlcHardScoreOpts =
    typeof assistRadiusOrOpts === 'number'
      ? { assistRadius: assistRadiusOrOpts }
      : assistRadiusOrOpts;
  const assistRadius = opts.assistRadius ?? 12.0;

  let minDistSq = Infinity;
  let nearestSquadMember: FighterState | null = null;
  let sqCx = 0;
  let sqCz = 0;
  for (let i = 0; i < squad.length; i += 1) {
    const m = squad[i]!;
    sqCx += m.x;
    sqCz += m.z;
    const dx = enemy.x - m.x;
    const dz = enemy.z - m.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < minDistSq) {
      minDistSq = d2;
      nearestSquadMember = m;
    }
  }
  const minSquadDist = Number.isFinite(minDistSq) ? Math.sqrt(minDistSq) : 0;
  if (squad.length > 0) {
    sqCx /= squad.length;
    sqCz /= squad.length;
  }

  const profile = getOpponentProfile(enemy.characterId, opts.balance);
  const maxHp = Math.max(1, enemy.maxHp + profile.maxShield);
  const hpRatio = (enemy.hp + (profile.maxShield > 0 ? enemy.shield : 0)) / maxHp;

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
  let chasedFarAlly = false;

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

    // Check if enemy is actively chasing an ally far away from our squad centroid
    if (enemy.targetId === ally.id && enemy.cast === null) {
      const targetToSquad = hypot2(ally.x - sqCx, ally.z - sqCz);
      if (targetToSquad > 11.0 && minSquadDist > 6.0) {
        chasedFarAlly = true;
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

  // Anti-conga-line priority: reward stationary/engaged fighters, penalize fleeing targets & distant chasers
  const selfRange = opts.self ? (getCharacter(opts.self.characterId).attackRange ?? 2.5) : 2.5;
  const selfDist = opts.self ? hypot2(enemy.x - opts.self.x, enemy.z - opts.self.z) : minSquadDist;
  const inShooterRange = selfRange >= 8.0 && selfDist <= selfRange - 0.2;
  const speed = observedSpeed(enemy.id, opts.velMap);
  const awaySpeed =
    nearestSquadMember !== null
      ? radialAwaySpeed(nearestSquadMember.x, nearestSquadMember.z, enemy, opts.velMap)
      : 0;

  const isEngaged = enemy.cast !== null || speed < 1.2;
  const engagedBonus = isEngaged ? 95 : 0;
  const retreatPenalty =
    !inShooterRange && awaySpeed > 1.4 && minSquadDist > 3.0 ? Math.min(260, awaySpeed * 48) : 0;
  const chasingOtherPenalty =
    !inShooterRange && (chasedFarAlly || (awaySpeed > 1.3 && minSquadDist > 7.5 && enemy.state === 'chase'))
      ? 240
      : 0;
  const abandonedPenalty =
    opts.abandonedUntil && opts.tick !== undefined && (opts.abandonedUntil.get(enemy.id) ?? -1) > opts.tick
      ? 420
      : 0;

  const allyAttackBonus = Math.min(2, nonSquadAttackers) * 85;
  const tocKichKeepBonus =
    opts.self?.characterId === 'ninja' && opts.self.tocKichTargetId === enemy.id
      ? opts.self.tocKichActive
        ? 260
        : opts.self.tocKichElapsedTicks >= 180
          ? 180
          : 70
      : 0;
  const tierScore = (TLC_TIER_POINTS[enemy.tier] ?? 5) * 4;
  const pers = opts.personality;
  const distScale = pers ? 1.0 + (0.5 - pers.boldness) * 0.24 : 1.0;
  const distPenalty = minSquadDist * 28 * distScale;
  const tieNoise = pers ? tieBreakNoise(pers.targetTieSeed, enemy.id) * 18 : 0;

  return {
    enemyId: enemy.id,
    score:
      hpScore +
      dodgeScore +
      poisonScore +
      allyAttackBonus +
      tocKichKeepBonus +
      assistBonus +
      tierScore +
      engagedBonus +
      tieNoise -
      retreatPenalty -
      chasingOtherPenalty -
      abandonedPenalty -
      distPenalty,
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
  world: World,
  obstacles: readonly ArenaObstacle[]
): { x: number; z: number } {
  let bestEnemy: FighterState | null = null;
  let bestScore = -Infinity;
  const clusterRSq = 8.0 * 8.0;

  for (let i = 0; i < activeEnemies.length; i += 1) {
    const e = activeEnemies[i]!;
    const dx = e.x - self.x;
    const dz = e.z - self.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    const isTamLo = world.config.mode === 'tamLo';
    const inMain = isTamLo || (e.x >= TLC_MAIN_RECT.minX && e.x <= TLC_MAIN_RECT.maxX);
    if (!inMain && d > 40.0 && world.tick < 900) {
      continue;
    }

    const enemyTeam: TeamId = self.teamId === 0 ? 1 : 0;
    if (!isTamLo && world.tick < world.config.tlcWaitTicks + 10800 && isPointInWaitZone(enemyTeam, e.x, e.z)) {
      continue;
    }

    const allyBoost = self.characterId === 'daiPhu' ? 2.5 : 1.0;
    let enemyNear = 0;
    let allyNear = 0;
    for (let j = 0; j < activeEnemies.length; j += 1) {
      const o = activeEnemies[j]!;
      const odx = o.x - e.x;
      const odz = o.z - e.z;
      if (odx * odx + odz * odz <= clusterRSq) enemyNear += 1;
    }
    for (let j = 0; j < allActiveAllies.length; j += 1) {
      const a = allActiveAllies[j]!;
      const adx = a.x - e.x;
      const adz = a.z - e.z;
      if (adx * adx + adz * adz <= clusterRSq) allyNear += 1;
    }

    const sc = (enemyNear + allyNear * allyBoost) * 6.0 - d;
    if (
      sc > bestScore + 1e-6 ||
      (Math.abs(sc - bestScore) <= 1e-6 && (!bestEnemy || e.id < bestEnemy.id))
    ) {
      bestScore = sc;
      bestEnemy = e;
    }
  }

  if (bestEnemy !== null) {
    return clampModeSafePoint(world, bestEnemy.x, bestEnemy.z);
  }
  return arenaCenterSpread(self.id);
}

const TLC_BOT_PUSH_WAIT_ZONE_TICKS = 10800; // 3 minutes (600 + 10800 = 11400 in standard match)
const TLC_BOSS_NEARBY_ENEMY_RADIUS = 12.0;
const TLC_SMALL_BOSS_ENGAGE_RADIUS = 18.0;
const TLC_LARGE_BOSS_AVOID_STREAK_TICKS = 360;

function isEnemyWaitZonePushBlocked(world: World): boolean {
  if (world.config.mode === 'tamLo') return false;
  return world.tick < world.config.tlcWaitTicks + TLC_BOT_PUSH_WAIT_ZONE_TICKS;
}

function hasEnemyFighterWithin(world: World, self: FighterState, radius: number): boolean {
  const rSq = radius * radius;
  const fighters = world.fighters;
  for (let i = 0; i < fighters.length; i += 1) {
    const f = fighters[i]!;
    if (f.teamId === self.teamId || !isTlcFighterActive(f) || !isActorVisibleToTeam(world, f, self.teamId)) continue;
    const dx = f.x - self.x;
    const dz = f.z - self.z;
    if (dx * dx + dz * dz <= rSq) return true;
  }
  return false;
}

function findEnemyBoss(world: World, selfTeamId: TeamId, kind: 'large' | 'small'): BossState | null {
  for (let i = 0; i < world.bosses.length; i += 1) {
    const b = world.bosses[i]!;
    if (b.teamId !== selfTeamId && b.kind === kind && isBossActive(b)) return b;
  }
  return null;
}

function isEnemyLargeBossDanger(world: World, selfTeamId: TeamId): boolean {
  const b = findEnemyBoss(world, selfTeamId, 'large');
  if (!b) return false;
  return (b.streakActive && b.streakElapsed > TLC_LARGE_BOSS_AVOID_STREAK_TICKS) || b.state === 'skill';
}

function applyEnemyWaitGuard(
  rawCmds: Command[],
  world: World,
  selfTeamId: TeamId,
  allowEnemyWaitZone: boolean
): Command[] {
  if (world.config.mode === 'tamLo' || allowEnemyWaitZone || rawCmds.length === 0) return rawCmds;
  for (let i = 0; i < rawCmds.length; i += 1) {
    const c = rawCmds[i]!;
    if (c.type === 'move') {
      const clamped = clampWaitDestIfNeeded(world, selfTeamId, c.x, c.z, false);
      if (clamped !== null && (clamped.x !== c.x || clamped.z !== c.z)) {
        rawCmds[i] = { actor: c.actor, type: 'move', x: clamped.x, z: clamped.z };
      }
    }
  }
  return rawCmds;
}

function clampWaitDestIfNeeded(
  world: World,
  selfTeamId: TeamId,
  x: number,
  z: number,
  allowEnemyWaitZone: boolean
): { x: number; z: number } | null {
  if (world.config.mode === 'tamLo' || allowEnemyWaitZone) return null;
  const enemyTeam: TeamId = selfTeamId === 0 ? 1 : 0;
  if (enemyTeam === 1 ? x < TLC_MAIN_RECT.maxX : x > TLC_MAIN_RECT.minX) return null;
  if (!isPointInWaitZone(enemyTeam, x, z)) return null;
  const clampedX = enemyTeam === 1 ? Math.min(x, TLC_MAIN_WALK_RECT.maxX) : Math.max(x, TLC_MAIN_WALK_RECT.minX);
  return clampSafeTlcPoint(clampedX, z, world.config.obstacles);
}

// ---- 16z: Hard / SuperHard lone raid on the enemy small boss ----
export const TLC_SPLIT_START_DELAY_TICKS = 600;
export const TLC_SPLIT_BOSS_QUIET_RADIUS = 18.0;
export const TLC_SPLIT_SELF_QUIET_RADIUS = 10.0;
export const TLC_SPLIT_TEAM_ENEMY_RADIUS = 14.0;
export const TLC_SPLIT_TEAM_ALLY_RADIUS = 10.0;
export const TLC_SPLIT_HP_START_HARD = 0.7;
export const TLC_SPLIT_HP_START_SUPER = 0.6;
export const TLC_SPLIT_HP_KEEP = 0.4;
export const TLC_SPLIT_KEEP_SELF_ENEMY_RADIUS = 9.0;
export const TLC_SPLIT_KEEP_BOSS_ENEMY_RADIUS = 12.0;
export const TLC_SPLIT_NEAR_BOSS_DIST = 30.0;
export const TLC_SPLIT_BOSS_HP_OPPORTUNITY = 0.5;
export const TLC_SPLIT_BOSS_HP_TWO_SLOTS = 0.35;
export const TLC_SPLIT_BOSS_HP_FINISH = 0.2;
/** 40 real seconds at 0.8 time-scale and 60 Hz. */
export const TLC_SPLIT_MAX_TICKS = 3000;
/** 10 real seconds at 0.8 time-scale and 60 Hz. */
export const TLC_SPLIT_COOLDOWN_TICKS = 750;

export interface TlcSplitResult {
  readonly active: boolean;
  readonly bossId: number | null;
}

const SPLIT_INACTIVE: TlcSplitResult = { active: false, bossId: null };

function isSplitBot(f: Pick<FighterState, 'tier'>): boolean {
  return f.tier === 'hard' || f.tier === 'superHard';
}

function countEnemiesWithin(
  world: World,
  teamId: TeamId,
  x: number,
  z: number,
  radius: number
): number {
  const rSq = radius * radius;
  const fighters = world.fighters;
  let n = 0;
  for (let i = 0; i < fighters.length; i += 1) {
    const f = fighters[i]!;
    if (f.teamId === teamId || !isTlcFighterActive(f) || !isActorVisibleToTeam(world, f, teamId)) continue;
    const dx = f.x - x;
    const dz = f.z - z;
    if (dx * dx + dz * dz <= rSq) n += 1;
  }
  return n;
}

/** Start conditions a-f for one bot (everything but the election). */
function splitMeetsStart(f: FighterState, world: World, boss: BossState, enemyActive: number, allyActive: number): boolean {
  if (!isSplitBot(f) || !isTlcFighterActive(f)) return false;
  if (world.tick < world.config.tlcWaitTicks + TLC_SPLIT_START_DELAY_TICKS) return false;
  const hpFrac = f.hp / Math.max(1, f.maxHp);
  if (hpFrac < (f.tier === 'superHard' ? TLC_SPLIT_HP_START_SUPER : TLC_SPLIT_HP_START_HARD)) return false;
  const fs = world.fighters;
  if (countEnemiesWithin(world, f.teamId, boss.x, boss.z, TLC_SPLIT_BOSS_QUIET_RADIUS) > 0) return false;
  if (countEnemiesWithin(world, f.teamId, f.x, f.z, TLC_SPLIT_SELF_QUIET_RADIUS) > 0) return false;
  const localEnemies = countEnemiesWithin(world, f.teamId, f.x, f.z, TLC_SPLIT_TEAM_ENEMY_RADIUS);
  if (localEnemies > 0) {
    let allies = 0;
    const aSq = TLC_SPLIT_TEAM_ALLY_RADIUS * TLC_SPLIT_TEAM_ALLY_RADIUS;
    for (let i = 0; i < fs.length; i += 1) {
      const a = fs[i]!;
      if (a.id === f.id || a.teamId !== f.teamId || !isTlcFighterActive(a)) continue;
      const dx = a.x - f.x;
      const dz = a.z - f.z;
      if (dx * dx + dz * dz <= aSq) allies += 1;
    }
    if (allies < localEnemies) return false;
  }
  const bossFrac = boss.hp / Math.max(1, boss.maxHp);
  if (bossFrac <= TLC_SPLIT_BOSS_HP_OPPORTUNITY || f.tier === 'superHard') return true;
  const dx = f.x - boss.x;
  const dz = f.z - boss.z;
  return dx * dx + dz * dz <= TLC_SPLIT_NEAR_BOSS_DIST * TLC_SPLIT_NEAR_BOSS_DIST && enemyActive <= allyActive;
}

/** Keep conditions (looser than start): hp floor + no enemy spotted near self or boss. */
function splitMeetsKeep(f: FighterState, world: World, boss: BossState): boolean {
  if (!isSplitBot(f) || !isTlcFighterActive(f)) return false;
  if (f.hp / Math.max(1, f.maxHp) < TLC_SPLIT_HP_KEEP) return false;
  const fs = world.fighters;
  if (countEnemiesWithin(world, f.teamId, f.x, f.z, TLC_SPLIT_KEEP_SELF_ENEMY_RADIUS) > 0) return false;
  if (countEnemiesWithin(world, f.teamId, boss.x, boss.z, TLC_SPLIT_KEEP_BOSS_ENEMY_RADIUS) > 0) return false;
  return true;
}

/**
 * 16z: pure, deterministic decision whether a Hard / SuperHard bot should break off and raid the enemy
 * small boss alone. Every brain evaluates the same candidate list from the world, so the election agrees
 * without any shared state. `startTick` (brain state) only feeds the 40 s time-out of an active raid.
 * Cooldown after giving up is the brain's job.
 */
export function evaluateTlcSmallBossSplit(
  self: FighterState,
  world: World,
  prevActive: boolean,
  startTick: number = -1
): TlcSplitResult {
  if (!isSplitBot(self) || !isTlcFighterActive(self)) return SPLIT_INACTIVE;
  const boss = findEnemyBoss(world, self.teamId, 'small');
  if (!boss) return SPLIT_INACTIVE;
  const bossFrac = boss.hp / Math.max(1, boss.maxHp);

  if (prevActive) {
    if (!splitMeetsKeep(self, world, boss)) return SPLIT_INACTIVE;
    if (startTick >= 0 && world.tick - startTick > TLC_SPLIT_MAX_TICKS && bossFrac > TLC_SPLIT_BOSS_HP_FINISH) {
      return SPLIT_INACTIVE;
    }
  }

  const fs = world.fighters;
  let enemyActive = 0;
  let allyActive = 0;
  for (let i = 0; i < fs.length; i += 1) {
    const f = fs[i]!;
    if (!isTlcFighterActive(f)) continue;
    if (f.teamId === self.teamId) allyActive += 1;
    else enemyActive += 1;
  }

  if (!prevActive && !splitMeetsStart(self, world, boss, enemyActive, allyActive)) return SPLIT_INACTIVE;

  // Election: score (lower is better) = distance to boss - hp bonus - SuperHard bonus; ties -> smaller id.
  const slots = bossFrac <= TLC_SPLIT_BOSS_HP_TWO_SLOTS ? 2 : 1;
  const scoreOf = (f: FighterState, sticky: boolean): number => {
    const d = hypot2(f.x - boss.x, f.z - boss.z);
    const hpFrac = f.hp / Math.max(1, f.maxHp);
    return d - hpFrac * 8 - (f.tier === 'superHard' ? 12 : 0) - (sticky ? 1000 : 0);
  };
  const selfScore = scoreOf(self, prevActive);
  let better = 0;
  for (let i = 0; i < fs.length; i += 1) {
    const f = fs[i]!;
    if (f.id === self.id || f.teamId !== self.teamId || !isSplitBot(f) || !isTlcFighterActive(f)) continue;
    // Another bot counts as a rival if it qualifies fresh, or it already looks engaged near the boss (likely
    // holding a seat) while still passing the keep conditions.
    const dEng = hypot2(f.x - boss.x, f.z - boss.z);
    const engaged = dEng <= TLC_SPLIT_KEEP_BOSS_ENEMY_RADIUS && splitMeetsKeep(f, world, boss);
    if (!engaged && !splitMeetsStart(f, world, boss, enemyActive, allyActive)) continue;
    const sc = scoreOf(f, engaged);
    if (sc < selfScore || (sc === selfScore && f.id < self.id)) {
      better += 1;
      if (better >= slots) return SPLIT_INACTIVE;
    }
  }
  return { active: true, bossId: boss.id };
}

function pickSecondaryBossTarget(
  self: FighterState,
  world: World,
  difficulty: AiDifficulty
): BossState | null {
  if (world.bosses.length === 0) return null;

  const enemyTeam: TeamId = self.teamId === 0 ? 1 : 0;
  let candBoss: BossState | null = null;
  if (
    !isEnemyWaitZonePushBlocked(world) &&
    (enemyTeam === 1 ? self.x >= TLC_MAIN_RECT.maxX : self.x <= TLC_MAIN_RECT.minX) &&
    isPointInWaitZone(enemyTeam, self.x, self.z) &&
    !(difficulty === 'easy' && isEnemyLargeBossDanger(world, self.teamId))
  ) {
    candBoss = findEnemyBoss(world, self.teamId, 'large');
  }
  if (!candBoss) {
    const enemySmall = findEnemyBoss(world, self.teamId, 'small');
    if (enemySmall) {
      const dx = self.x - enemySmall.x;
      const dz = self.z - enemySmall.z;
      const inRangeOrZone =
        isPointInSmallBossZone(enemyTeam, self.x, self.z) ||
        dx * dx + dz * dz <= TLC_SMALL_BOSS_ENGAGE_RADIUS * TLC_SMALL_BOSS_ENGAGE_RADIUS;
      if (inRangeOrZone) {
        candBoss = enemySmall;
      }
    }
  }
  if (!candBoss) return null;
  return hasEnemyFighterWithin(world, self, TLC_BOSS_NEARBY_ENEMY_RADIUS) ? null : candBoss;
}

export interface TlcHardPlanResult {
  readonly mode: 'combat' | 'travel';
  readonly targetId: number | null;
  readonly travelDest: { x: number; z: number } | null;
  /** 16q: set for backline hunters: centre of the fight cluster to walk around. */
  readonly huntCenter?: { x: number; z: number } | null;
}

/**
 * Pure local target & travel planner for Hard / SuperHard AI in Thế Lực Chiến.
 */
export function planTlcHardLocalDecision(params: {
  readonly self: FighterState;
  readonly world: World;
  readonly prevTargetId: number | null;
  readonly targetSwitchedTick: number;
  readonly velMap?: ReadonlyMap<number, TlcObservedVel>;
  readonly abandonedUntil?: ReadonlyMap<number, number>;
  readonly personality?: TlcBotPersonality;
  readonly squadScratch?: FighterState[];
  readonly candidatesScratch?: FighterState[];
  readonly visitedScratch?: Set<number>;
  readonly alliesScratch?: FighterState[];
  readonly enemiesScratch?: FighterState[];
}): TlcHardPlanResult {
  const { self, world, prevTargetId, targetSwitchedTick, velMap, abandonedUntil, personality } = params;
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
    } else if (isActorVisibleToTeam(world, f, self.teamId)) {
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
    if (bankTarget && bankTarget.teamId !== self.teamId && isTlcFighterActive(bankTarget) && isActorVisibleToTeam(world, bankTarget, self.teamId)) {
      const dx = bankTarget.x - self.x;
      const dz = bankTarget.z - self.z;
      if (dx * dx + dz * dz <= 11.5 * 11.5) {
        return { mode: 'combat', targetId: bankTarget.id, travelDest: null };
      }
    }
  }

  // 14h: Hard AI Ninja preserves its Tốc Kích target when near/active
  if (
    self.characterId === 'ninja' &&
    self.tocKichTargetId !== null &&
    (self.tocKichActive || self.tocKichElapsedTicks >= 180)
  ) {
    const tkTarget = findFighterFast(fighters, self.tocKichTargetId);
    if (tkTarget && tkTarget.teamId !== self.teamId && isTlcFighterActive(tkTarget) && isActorVisibleToTeam(world, tkTarget, self.teamId)) {
      const dx = tkTarget.x - self.x;
      const dz = tkTarget.z - self.z;
      const maxKeep = (self.cooldowns.luotNinja ?? 0) === 0 ? 10.5 : 7.5;
      if (dx * dx + dz * dz <= maxKeep * maxKeep) {
        return { mode: 'combat', targetId: tkTarget.id, travelDest: null };
      }
    }
  }

  // 16q: backline hunters (detach 1-2 mobile fighters to kill outer-ring ranged shooters)
  const hunt = computeTlcBacklineHunt(self, world, abandonedUntil);
  if (hunt !== null && hunt.hunterIds.includes(self.id)) {
    return {
      mode: 'combat',
      targetId: hunt.shooterId,
      travelDest: null,
      huntCenter: { x: hunt.centerX, z: hunt.centerZ },
    };
  }
  if (hunt !== null) {
    // Everyone else keeps fighting the cluster: the shooter is not their business.
    for (let i = enemies.length - 1; i >= 0; i -= 1) {
      if (enemies[i]!.id === hunt.shooterId) enemies.splice(i, 1);
    }
    if (enemies.length === 0) {
      return { mode: 'travel', targetId: null, travelDest: arenaCenterSpread(self.id) };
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
  if (hunt !== null) {
    for (let i = squad.length - 1; i >= 0; i -= 1) {
      const m = squad[i]!;
      if (m.id !== self.id && hunt.hunterIds.includes(m.id)) {
        squad.splice(i, 1);
        squadIds.delete(m.id);
      }
    }
  }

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
        evalData: scoreTlcHardEnemy(e, squad, squadIds, allies, {
          velMap,
          abandonedUntil,
          tick: world.tick,
          self,
          personality,
          balance: world.config.balance,
        }),
      });
    }
  }

  if (localEvals.length === 0) {
    return {
      mode: 'travel',
      targetId: null,
      travelDest: pickTlcHardTravelDest(self, enemies, allies, world, world.config.obstacles),
    };
  }

  localEvals.sort((a, b) => {
    const diff = b.evalData.score - a.evalData.score;
    if (Math.abs(diff) > 1e-6) return diff;
    return a.enemy.id - b.enemy.id;
  });

  const top = localEvals[0]!;
  // Do not stay locked onto a fleeing/abandoned target when another engaged local enemy scores clearly better
  if (squad.length === 1) {
    if (prevTargetId !== null && prevTargetId !== top.enemy.id) {
      const curEval = localEvals.find((x) => x.enemy.id === prevTargetId);
      if (curEval) {
        const isAbandoned = abandonedUntil !== undefined && (abandonedUntil.get(prevTargetId) ?? -1) > world.tick;
        const holdWindow =
          world.tick >= targetSwitchedTick &&
          world.tick - targetSwitchedTick <
            (personality
              ? Math.max(20, Math.round(TLC_HARD_MIN_HOLD_TICKS * (0.85 + (1 - personality.boldness) * 0.3)))
              : TLC_HARD_MIN_HOLD_TICKS);
        const dx = curEval.enemy.x - self.x;
        const dz = curEval.enemy.z - self.z;
        const curDist = Math.sqrt(dx * dx + dz * dz);
        const away = radialAwaySpeed(self.x, self.z, curEval.enemy, velMap);
        const curRetreatingFar = curDist > (getCharacter(self.characterId).attackRange ?? 2.5) + 0.8 && away > 1.5;
        if (
          !isAbandoned &&
          !curRetreatingFar &&
          curDist <= TLC_HARD_HOLD_RANGE &&
          (holdWindow ? top.evalData.score - curEval.evalData.score < 320 : top.evalData.score - curEval.evalData.score < 160)
        ) {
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
        const d = hypot2(enemy.x - m.x, enemy.z - m.z);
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
          const d = hypot2(e.x - m.x, e.z - m.z);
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

export interface TlcNormalTargetOpts {
  readonly velMap?: ReadonlyMap<number, TlcObservedVel>;
  readonly abandonedUntil?: ReadonlyMap<number, number>;
  readonly personality?: TlcBotPersonality;
  readonly isVisible?: (f: FighterState) => boolean;
}

/**
 * Normal AI target selection in Thế Lực Chiến:
 * Free-for-all (no team coordination): prioritizes engaged nearby targets over retreating runners,
 * drops targets running far away via chase cooldown, and lets ranged (Cung thủ) fire on runners in range.
 */
export function chooseTlcNormalTargetId(
  self: FighterState,
  fighters: readonly FighterState[],
  currentTargetId: number | null,
  tick: number,
  targetSwitchedTick: number,
  opts?: TlcNormalTargetOpts
): number | null {
  if (self.kepBank !== null) {
    const bankTarget = findFighterFast(fighters, self.kepBank.targetId);
    if (
      bankTarget &&
      bankTarget.teamId !== self.teamId &&
      isTlcFighterActive(bankTarget) &&
      (!opts?.isVisible || opts.isVisible(bankTarget))
    ) {
      const dx = bankTarget.x - self.x;
      const dz = bankTarget.z - self.z;
      if (dx * dx + dz * dz <= 11.5 * 11.5) {
        return bankTarget.id;
      }
    }
  }

  const velMap = opts?.velMap;
  const abandonedUntil = opts?.abandonedUntil;
  const personality = opts?.personality;
  const selfRange = getCharacter(self.characterId).attackRange ?? 2.5;
  const isRanged = selfRange >= 8.0;

  const easyRSq = TLC_NORMAL_EASY_RADIUS * TLC_NORMAL_EASY_RADIUS;
  let nearestEasy: FighterState | null = null;
  let nearestEasyEffD = Infinity;
  let nearestAny: FighterState | null = null;
  let nearestAnyEffD = Infinity;
  let fallbackAny: FighterState | null = null;
  let fallbackAnyD = Infinity;
  let currentTarget: FighterState | null = null;
  let currentD2 = Infinity;
  let currentAbandoned = false;
  let currentRunningFar = false;

  for (let i = 0; i < fighters.length; i += 1) {
    const f = fighters[i]!;
    if (f.teamId === self.teamId || !isTlcFighterActive(f)) continue;
    if (opts?.isVisible && !opts.isVisible(f)) continue;
    const dx = f.x - self.x;
    const dz = f.z - self.z;
    const d2 = dx * dx + dz * dz;
    const d = Math.sqrt(d2);

    if (d < fallbackAnyD - 1e-6 || (Math.abs(d - fallbackAnyD) <= 1e-6 && (!fallbackAny || f.id < fallbackAny.id))) {
      fallbackAnyD = d;
      fallbackAny = f;
    }

    const isAbandoned = abandonedUntil !== undefined && (abandonedUntil.get(f.id) ?? -1) > tick;
    const away = radialAwaySpeed(self.x, self.z, f, velMap);
    const speed = observedSpeed(f.id, velMap);
    const inRangedShot = isRanged && d <= selfRange - 0.2;
    const runningOutOfRange = !inRangedShot && d > selfRange + 0.6 && away > 1.5;

    if (f.id === currentTargetId) {
      currentTarget = f;
      currentD2 = d2;
      currentAbandoned = isAbandoned;
      currentRunningFar = runningOutOfRange && d > 6.5;
    }
    if (isAbandoned) continue;

    // Penalize runners outside attack range and reward stationary/engaged fighters so brawls don't scatter
    const engagedAdj = (speed < 1.2 || f.cast !== null) ? -1.5 : 0;
    const retreatPenalty = runningOutOfRange ? away * 2.2 : 0;
    // Keep tie-break noise bounded <= +-0.20m so Easy-priority margin (5.0m) stays invariant
    const tieNoise = personality ? tieBreakNoise(personality.targetTieSeed, f.id) * 0.2 : 0;
    const effD = d + engagedAdj + retreatPenalty + tieNoise;

    if (f.tier === 'easy' && d2 <= easyRSq && effD <= TLC_NORMAL_EASY_RADIUS) {
      if (effD < nearestEasyEffD - 1e-6 || (Math.abs(effD - nearestEasyEffD) <= 1e-6 && (!nearestEasy || f.id < nearestEasy.id))) {
        nearestEasyEffD = effD;
        nearestEasy = f;
      }
    }
    if (effD < nearestAnyEffD - 1e-6 || (Math.abs(effD - nearestAnyEffD) <= 1e-6 && (!nearestAny || f.id < nearestAny.id))) {
      nearestAnyEffD = effD;
      nearestAny = f;
    }
  }

  // Only pick a far-fleeing Easy bot if it still beats/matches closer fighting enemies after retreat penalty
  let best = nearestAny;
  if (nearestEasy !== null) {
    if (!nearestAny || nearestEasy.id === nearestAny.id || nearestEasyEffD <= nearestAnyEffD + 5.0) {
      best = nearestEasy;
    }
  }
  best = best ?? fallbackAny;
  if (!best) return null;

  if (
    currentTarget !== null &&
    !currentAbandoned &&
    !currentRunningFar &&
    currentTarget.id !== best.id &&
    tick >= targetSwitchedTick &&
    tick - targetSwitchedTick < TLC_NORMAL_HOLD_TICKS
  ) {
    if (!(nearestEasy !== null && best.id === nearestEasy.id && currentTarget.tier !== 'easy') && currentD2 <= 8.0 * 8.0) {
      return currentTarget.id;
    }
  }

  return best.id;
}

export interface TlcEasyFleeState {
  readonly shouldFlee: boolean;
  readonly fleeHoldTicks: number;
  readonly fleeDest: { x: number; z: number } | null;
  readonly continuousFleeTicks: number;
  readonly fleeCooldownTicks: number;
}

function isFinishingTarget(
  self: FighterState,
  threat: FighterState,
  finishingRatio = TLC_EASY_FINISHING_RATIO
): boolean {
  if (threat.id !== self.targetId && (self.cast === null || self.cast.targetId !== threat.id)) {
    return false;
  }
  return (
    threat.hp <= TLC_EASY_FINISHING_HP ||
    threat.hp / Math.max(1, threat.maxHp) <= finishingRatio
  );
}

function isNearArenaCorner(x: number, z: number): boolean {
  if (x <= TLC_MAIN_WALK_RECT.minX + 2.5 || x >= TLC_MAIN_WALK_RECT.maxX - 2.5) {
    return Math.abs(z) >= TLC_MAIN_WALK_RECT.maxZ - 3.5;
  }
  if (x <= TLC_LEFT_WAIT_WALK_RECT.maxX) {
    return (
      (x <= TLC_LEFT_WAIT_WALK_RECT.minX + 2.0 || x >= TLC_LEFT_WAIT_WALK_RECT.maxX - 2.0) &&
      Math.abs(z) >= TLC_LEFT_WAIT_WALK_RECT.maxZ - 2.5
    );
  }
  if (x >= TLC_RIGHT_WAIT_WALK_RECT.minX) {
    return (
      (x <= TLC_RIGHT_WAIT_WALK_RECT.minX + 2.0 || x >= TLC_RIGHT_WAIT_WALK_RECT.maxX - 2.0) &&
      Math.abs(z) >= TLC_RIGHT_WAIT_WALK_RECT.maxZ - 2.5
    );
  }
  return false;
}

/**
 * Evaluates whether Easy AI should flee from nearby Hard/SuperHard/Human enemies (<= 6m,
 * unless already finishing that low-HP target), heading toward the largest safe ally group
 * without fleeing indefinitely into corners (stops to stand/fight after ~3s or when cornered).
 */
export function evaluateTlcEasyFlee(
  self: FighterState,
  fighters: readonly FighterState[],
  wasFleeing: boolean,
  prevHoldTicks: number,
  obstacles: readonly ArenaObstacle[],
  prevContinuousFleeTicks = 0,
  prevFleeCooldownTicks = 0,
  personality?: TlcBotPersonality,
  arenaHalfSize?: number,
  isVisible?: (f: FighterState) => boolean
): TlcEasyFleeState {
  if (prevFleeCooldownTicks > 0) {
    return {
      shouldFlee: false,
      fleeHoldTicks: 0,
      fleeDest: null,
      continuousFleeTicks: 0,
      fleeCooldownTicks: prevFleeCooldownTicks - 1,
    };
  }

  const baseEnterR = personality ? personality.fleeTriggerRadius : TLC_EASY_FLEE_RADIUS;
  const selfHpFrac = self.hp / Math.max(1, self.maxHp);
  const hpAdjust =
    personality && selfHpFrac <= personality.fleeHpThreshold
      ? 0.7
      : personality
        ? -(personality.boldness - 0.5) * 0.5
        : 0;
  const enterR = Math.max(4.8, baseEnterR + hpAdjust);
  const exitR = enterR + (TLC_EASY_FLEE_EXIT_RADIUS - TLC_EASY_FLEE_RADIUS);
  const enterRSq = enterR * enterR;
  const exitRSq = exitR * exitR;
  const finishingRatio = personality ? personality.fightBackTargetHpRatio : TLC_EASY_FINISHING_RATIO;
  const maxFlee = personality ? personality.maxFleeTicks : TLC_EASY_MAX_FLEE_TICKS;
  const reengageCd = personality ? personality.reengageCooldownTicks : TLC_EASY_REENGAGE_TICKS;
  const minHold = personality ? personality.modeSwitchHoldTicks : TLC_EASY_FLEE_HOLD_TICKS;

  let hasEnterThreat = false;
  let nearestThreatD2 = Infinity;
  let awayX = 0;
  let awayZ = 0;

  for (let i = 0; i < fighters.length; i += 1) {
    const f = fighters[i]!;
    if (f.teamId === self.teamId || !isTlcFighterActive(f)) continue;
    if (isVisible && !isVisible(f)) continue;
    if (f.tier !== 'hard' && f.tier !== 'superHard' && f.tier !== 'human') continue;
    if (isFinishingTarget(self, f, finishingRatio)) continue;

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
    fleeHoldTicks = minHold;
  } else if (wasFleeing && (fleeHoldTicks > 0 || nearestThreatD2 <= exitRSq)) {
    shouldFlee = true;
  } else {
    fleeHoldTicks = 0;
  }

  if (!shouldFlee) {
    return {
      shouldFlee: false,
      fleeHoldTicks: 0,
      fleeDest: null,
      continuousFleeTicks: 0,
      fleeCooldownTicks: 0,
    };
  }

  const nextContinuousFleeTicks = prevContinuousFleeTicks + 1;
  const corneredAfterMinHold =
    wasFleeing && prevContinuousFleeTicks >= minHold && isNearArenaCorner(self.x, self.z);
  if (nextContinuousFleeTicks > maxFlee || corneredAfterMinHold) {
    // Max flee duration or backed into corner -> stop running and fight back (with cooldown hysteresis)
    return {
      shouldFlee: false,
      fleeHoldTicks: 0,
      fleeDest: null,
      continuousFleeTicks: 0,
      fleeCooldownTicks: reengageCd,
    };
  }

  const awayLen = hypot2(awayX, awayZ);
  if (awayLen > 1e-4) {
    awayX /= awayLen;
    awayZ /= awayLen;
  } else {
    awayX = self.teamId === 0 ? -1 : 1;
    awayZ = 0;
  }
  if (personality) {
    const fanned = rotateVec2(awayX, awayZ, personality.fleeSpreadAngleRad);
    awayX = fanned.x;
    awayZ = fanned.z;
  }

  // Prefer the densest safe ally group centroid (largest cluster of teammates, avoiding straight-through threats)
  let bestAllyCluster: { x: number; z: number } | null = null;
  let bestClusterScore = -Infinity;
  const clusterRSq = 9.0 * 9.0;

  for (let i = 0; i < fighters.length; i += 1) {
    const a = fighters[i]!;
    if (a.teamId !== self.teamId || a.id === self.id || !isTlcFighterActive(a)) continue;

    const dx = a.x - self.x;
    const dz = a.z - self.z;
    const dSelf = Math.sqrt(dx * dx + dz * dz);
    if (dSelf < 1.5 || dSelf > 36.0) continue;

    const dot = (dx * awayX + dz * awayZ) / dSelf;
    if (dot < -0.4) continue;

    let allyCount = 1;
    let sumX = a.x;
    let sumZ = a.z;
    for (let j = 0; j < fighters.length; j += 1) {
      const o = fighters[j]!;
      if (o.teamId !== self.teamId || o.id === a.id || o.id === self.id || !isTlcFighterActive(o)) continue;
      const odx = o.x - a.x;
      const odz = o.z - a.z;
      if (odx * odx + odz * odz <= clusterRSq) {
        allyCount += 1;
        sumX += o.x;
        sumZ += o.z;
      }
    }
    const cx = sumX / allyCount;
    const cz = sumZ / allyCount;

    let minThreatFromClusterD2 = Infinity;
    for (let j = 0; j < fighters.length; j += 1) {
      const e = fighters[j]!;
      if (e.teamId === self.teamId || !isTlcFighterActive(e)) continue;
      if (e.tier !== 'hard' && e.tier !== 'superHard' && e.tier !== 'human') continue;
      const edx = e.x - cx;
      const edz = e.z - cz;
      const ed2 = edx * edx + edz * edz;
      if (ed2 < minThreatFromClusterD2) minThreatFromClusterD2 = ed2;
    }
    if (minThreatFromClusterD2 < (allyCount >= 2 ? 6.5 * 6.5 : 8.0 * 8.0)) continue;

    const multiBonus = allyCount >= 2 ? 40 : 0;
    const sc = multiBonus + allyCount * 12.0 + dot * 7.0 - dSelf * 0.55;
    if (sc > bestClusterScore) {
      bestClusterScore = sc;
      bestAllyCluster = { x: cx, z: cz };
    }
  }

  const clampEscape = (px: number, pz: number) =>
    arenaHalfSize !== undefined
      ? clampSafeArenaPoint(px, pz, arenaHalfSize, obstacles)
      : clampSafeTlcPoint(px, pz, obstacles);

  if (bestAllyCluster !== null) {
    const fanAngle = personality ? personality.fleeSpreadAngleRad * 4.5 : 0;
    const fanRadius = personality ? 1.5 : 0;
    const tx = bestAllyCluster.x + Math.cos(fanAngle) * fanRadius;
    const tz = bestAllyCluster.z + Math.sin(fanAngle) * fanRadius;
    return {
      shouldFlee: true,
      fleeHoldTicks,
      fleeDest: clampEscape(tx, tz),
      continuousFleeTicks: nextContinuousFleeTicks,
      fleeCooldownTicks: 0,
    };
  }

  // Otherwise flee toward own waiting-room rally point if path is not directly blocked by the threat
  const rallyX = arenaHalfSize !== undefined ? (self.teamId === 0 ? -66 : 66) : self.teamId === 0 ? -TLC_RALLY_X : TLC_RALLY_X;
  const rallyZ = arenaHalfSize !== undefined ? (self.teamId === 0 ? -66 : 66) : personality ? Math.sin(personality.fleeSpreadAngleRad) * 6.5 : 0;
  const rdx = rallyX - self.x;
  const rdz = rallyZ - self.z;
  const dRally = Math.sqrt(rdx * rdx + rdz * rdz);
  const rallyDot = dRally > 1e-4 ? (rdx * awayX + rdz * awayZ) / dRally : 0;

  if (dRally > 3.0 && rallyDot > -0.25) {
    return {
      shouldFlee: true,
      fleeHoldTicks,
      fleeDest: clampEscape(rallyX, rallyZ),
      continuousFleeTicks: nextContinuousFleeTicks,
      fleeCooldownTicks: 0,
    };
  }

  // Keep interior escape destination away from sharp arena corners by biasing back toward center if near outer wall
  let rawX = self.x + awayX * 10.0;
  let rawZ = self.z + awayZ * 10.0;
  const maxZEdge = arenaHalfSize !== undefined ? arenaHalfSize - 4.0 : TLC_MAIN_WALK_RECT.maxZ - 3.5;
  if (Math.abs(rawZ) > maxZEdge) {
    rawZ = Math.sign(rawZ) * Math.max(4, maxZEdge - 0.5);
  }
  const escapePt = clampEscape(rawX, rawZ);
  return {
    shouldFlee: true,
    fleeHoldTicks,
    fleeDest: escapePt,
    continuousFleeTicks: nextContinuousFleeTicks,
    fleeCooldownTicks: 0,
  };
}

/**
 * Easy AI target selection in Thế Lực Chiến:
 * Prioritizes enemy Easy bots (within ~22m or within +16m over non-easy), else nearest active enemy.
 */
export function chooseTlcEasyTargetId(
  self: FighterState,
  fighters: readonly FighterState[],
  personality?: TlcBotPersonality,
  isVisible?: (f: FighterState) => boolean
): number | null {
  let nearestEasy: FighterState | null = null;
  let nearestEasyD = Infinity;
  let nearestAny: FighterState | null = null;
  let nearestAnyD = Infinity;

  for (let i = 0; i < fighters.length; i += 1) {
    const f = fighters[i]!;
    if (f.teamId === self.teamId || !isTlcFighterActive(f)) continue;
    if (isVisible && !isVisible(f)) continue;
    const rawD = hypot2(f.x - self.x, f.z - self.z);
    const d = rawD + (personality ? tieBreakNoise(personality.targetTieSeed, f.id) * 0.35 : 0);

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
  readonly seed?: number;
  readonly personality?: TlcBotPersonality;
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
  return out;
}

function toOpponentView(f: CombatTarget): AiOpponentView {
  if (isBossActor(f)) {
    const isLarge = f.kind === 'large';
    return {
      id: f.id,
      teamId: f.teamId,
      characterId: f.characterId,
      x: f.x,
      z: f.z,
      facing: f.facing,
      hp: f.hp,
      maxHp: f.maxHp,
      mp: 300,
      maxMp: 300,
      state:
        f.state === 'dead'
          ? 'dead'
          : f.state === 'attack'
            ? 'startup'
            : f.state === 'skill'
              ? 'recovery'
              : f.state === 'move'
                ? 'move'
                : 'idle',
      combo: 0,
      isPoisoned: f.poisonTicks > 0,
      isRooted: f.rootTicks > 0,
      cast:
        f.state === 'skill'
          ? { skillId: isLarge ? 'longNham' : 'bangPhien', tick: f.actionTick, committed: f.actionDealt }
          : null,
    };
  }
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
    isSuyNhuoc: f.suyNhuocTicks > 0,
  };
}

/**
 * Creates a fast, deterministic, mode-specific AI controller state machine for Thế Lực Chiến.
 */
export function createTlcAiBrain(params: TlcBrainParams): TlcAiBrain {
  const { difficulty, actorId, execCombat, evalPotionOnly, resetCombatState } = params;
  const personality = params.personality ?? createTlcBotPersonality(params.seed ?? 0, actorId);

  let lastPlanTick = -1;
  let lastRound = -1;
  let wasAliveActive = false;

  let cachedMode: 'combat' | 'travel' | null = null;
  let cachedTargetId: number | null = null;
  let cachedTravelDest: { x: number; z: number } | null = null;
  let targetSwitchedTick = -100;
  let cachedHuntCenter: { x: number; z: number } | null = null;
  let cachedHuntTargetId: number | null = null;

  // 16z: lone small-boss raid state (brain-local, never in world/snapshot)
  let splitActive = false;
  let splitStartTick = -1;
  let splitCooldownUntil = -1;

  let isFleeing = false;
  let fleeHoldTicks = 0;
  let continuousFleeTicks = 0;
  let fleeCooldownTicks = 0;
  let lastFleeMoveTick = -100;
  let lastTravelMoveTick = -100;
  let lastSepMoveTick = -100;

  let behaviorMode: 'fight' | 'flee' = 'fight';
  let modeEnteredTick = -1000;
  let modePeakHp = -1;
  let prevFrameHp = -1;
  let fleeReactionWait = 0;
  let tacticalFleeUntilTick = -1;
  let tacticalFleeCooldownUntil = -1;
  let tacticalFleeDest: { x: number; z: number } | null = null;

  let chaseTargetId: number | null = null;
  let chaseStartTick = 0;
  let chaseAnchorX = 0;
  let chaseAnchorZ = 0;
  let lastMotionSampleTick = -100;
  const observedVelMap = new Map<number, TlcObservedVel>();
  const abandonedUntilMap = new Map<number, number>();

  // Reusable per-controller scratch buffers to minimize GC under 35 concurrent AIs
  const squadScratch: FighterState[] = [];
  const candidatesScratch: FighterState[] = [];
  const visitedScratch = new Set<number>();
  const alliesScratch: FighterState[] = [];
  const enemiesScratch: FighterState[] = [];
  const nearbyAlliesScratch: AiAllyView[] = [];
  const nearbyEnemiesScratch: AiOpponentView[] = [];
  const selfViewScratch = {} as Mutable<AiSelfView>;
  const sepScratch = { x: 0, z: 0 };

  const resetAll = (): void => {
    lastPlanTick = -1;
    wasAliveActive = false;
    cachedMode = null;
    cachedTargetId = null;
    cachedTravelDest = null;
    cachedHuntCenter = null;
    cachedHuntTargetId = null;
    splitActive = false;
    splitStartTick = -1;
    splitCooldownUntil = -1;
    targetSwitchedTick = -100;
    isFleeing = false;
    fleeHoldTicks = 0;
    continuousFleeTicks = 0;
    fleeCooldownTicks = 0;
    lastFleeMoveTick = -100;
    lastTravelMoveTick = -100;
    lastSepMoveTick = -100;
    behaviorMode = 'fight';
    modeEnteredTick = -1000;
    modePeakHp = -1;
    prevFrameHp = -1;
    fleeReactionWait = 0;
    tacticalFleeUntilTick = -1;
    tacticalFleeCooldownUntil = -1;
    tacticalFleeDest = null;
    chaseTargetId = null;
    chaseStartTick = 0;
    chaseAnchorX = 0;
    chaseAnchorZ = 0;
    lastMotionSampleTick = -100;
    observedVelMap.clear();
    abandonedUntilMap.clear();
    resetCombatState();
  };

  const sampleObservedMotion = (world: World, selfTeamId: TeamId): void => {
    if (lastMotionSampleTick < 0 || world.tick < lastMotionSampleTick) {
      observedVelMap.clear();
      for (let i = 0; i < world.fighters.length; i += 1) {
        const f = world.fighters[i]!;
        if (!isTlcFighterActive(f)) continue;
        if (f.teamId !== selfTeamId && !isActorVisibleToTeam(world, f, selfTeamId)) continue;
        observedVelMap.set(f.id, { vx: 0, vz: 0, lastX: f.x, lastZ: f.z });
      }
      lastMotionSampleTick = world.tick;
      return;
    }
    const dTicks = world.tick - lastMotionSampleTick;
    if (dTicks < 4) return;
    const dtSec = dTicks / Math.max(1, world.config.tickRate);
    for (let i = 0; i < world.fighters.length; i += 1) {
      const f = world.fighters[i]!;
      if (!isTlcFighterActive(f)) continue;
      if (f.teamId !== selfTeamId && !isActorVisibleToTeam(world, f, selfTeamId)) continue;
      const entry = observedVelMap.get(f.id);
      if (entry) {
        entry.vx = (f.x - entry.lastX) / dtSec;
        entry.vz = (f.z - entry.lastZ) / dtSec;
        entry.lastX = f.x;
        entry.lastZ = f.z;
      } else {
        observedVelMap.set(f.id, { vx: 0, vz: 0, lastX: f.x, lastZ: f.z });
      }
    }
    lastMotionSampleTick = world.tick;
  };

  const applyTlcSepToPoint = (
    self: FighterState,
    world: World,
    pt: { x: number; z: number },
    strength = 1.0
  ): { x: number; z: number } => {
    const sepLen = computeAllySeparation(self, world.fighters, sepScratch, TLC_ALLY_SEPARATION_RADIUS);
    if (sepLen <= 1e-4) return pt;
    const dx = pt.x - self.x;
    const dz = pt.z - self.z;
    const dist = hypot2(dx, dz);
    if (dist > 3.6) {
      const step = 3.2;
      const baseX = self.x + (dx / dist) * step;
      const baseZ = self.z + (dz / dist) * step;
      return clampModeSafePoint(
        world,
        baseX + sepScratch.x * strength * 1.4,
        baseZ + sepScratch.z * strength * 1.4
      );
    }
    return clampModeSafePoint(
      world,
      pt.x + sepScratch.x * strength,
      pt.z + sepScratch.z * strength
    );
  };

  const computeTacticalRetreatDest = (self: FighterState, world: World): { x: number; z: number } => {
    let awayX = 0;
    let awayZ = 0;
    for (let i = 0; i < world.fighters.length; i += 1) {
      const f = world.fighters[i]!;
      if (f.teamId === self.teamId || !isTlcFighterActive(f) || !isActorVisibleToTeam(world, f, self.teamId)) continue;
      const dx = self.x - f.x;
      const dz = self.z - f.z;
      const d2 = dx * dx + dz * dz;
      if (d2 <= 12.0 * 12.0 && d2 > 1e-4) {
        const d = Math.sqrt(d2);
        const w = 1 / Math.max(0.5, d2);
        awayX += (dx / d) * w;
        awayZ += (dz / d) * w;
      }
    }
    const len = hypot2(awayX, awayZ);
    if (len > 1e-4) {
      awayX /= len;
      awayZ /= len;
    } else {
      awayX = self.teamId === 0 ? -1 : 1;
      awayZ = 0;
    }
    const fanned = rotateVec2(awayX, awayZ, personality.fleeSpreadAngleRad);
    return applyTlcSepToPoint(
      self,
      world,
      clampModeSafePoint(world, self.x + fanned.x * 8.5, self.z + fanned.z * 8.5)
    );
  };

  const issueTravelMove = (
    self: FighterState,
    world: World,
    dest: { x: number; z: number },
    cmds: Command[]
  ): void => {
    const wpRaw = steerTravelDestForMode(world, self.x, self.z, dest.x, dest.z) ?? dest;
    const wp = applyTlcSepToPoint(self, world, wpRaw, 0.9);
    const hasSep = sepScratch.x !== 0 || sepScratch.z !== 0;
    if (hypot2(wp.x - self.x, wp.z - self.z) <= 0.45 && !(hasSep && self.state !== 'move')) {
      return;
    }
    const needNewMove =
      self.state !== 'move' ||
      self.moveTarget === null ||
      hypot2(self.moveTarget.x - wp.x, self.moveTarget.z - wp.z) > 1.8 ||
      world.tick - lastTravelMoveTick >= personality.decisionIntervalTicks;
    if (needNewMove) {
      lastTravelMoveTick = world.tick;
      cmds.push({ actor: self.id, type: 'move', x: wp.x, z: wp.z });
    }
  };

  const buildCombatObs = (self: FighterState, target: CombatTarget, world: World): AiObservation => {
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
      } else if (isActorVisibleToTeam(world, f, self.teamId)) {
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
      splitActive = false;
      splitStartTick = -1;
      splitCooldownUntil = -1;
      isFleeing = false;
      fleeHoldTicks = 0;
      continuousFleeTicks = 0;
      fleeCooldownTicks = 0;
      behaviorMode = 'fight';
      modeEnteredTick = world.tick - personality.modeSwitchHoldTicks;
      modePeakHp = self.hp;
      prevFrameHp = self.hp;
      fleeReactionWait = 0;
      tacticalFleeUntilTick = -1;
      tacticalFleeCooldownUntil = -1;
      tacticalFleeDest = null;
      chaseTargetId = null;
      chaseStartTick = world.tick;
      chaseAnchorX = self.x;
      chaseAnchorZ = self.z;
    }

    sampleObservedMotion(world, self.teamId);

    const enemyTeam: TeamId = self.teamId === 0 ? 1 : 0;
    const waitZoneBlocked = isEnemyWaitZonePushBlocked(world);
    const easyDanger =
      difficulty === 'easy' && !waitZoneBlocked && isEnemyLargeBossDanger(world, self.teamId);
    const allowEnemyWaitZone = !waitZoneBlocked && !easyDanger;

    if (
      world.config.mode !== 'tamLo' &&
      (enemyTeam === 1 ? self.x >= TLC_MAIN_RECT.maxX : self.x <= TLC_MAIN_RECT.minX) &&
      (waitZoneBlocked || easyDanger) &&
      isPointInWaitZone(enemyTeam, self.x, self.z)
    ) {
      cachedTargetId = null;
      cachedMode = 'travel';
      const safeOut = clampSafeTlcPoint(enemyTeam === 1 ? 30 : -30, 0, world.config.obstacles);
      cachedTravelDest = safeOut;
      const retreatCmds: Command[] = [];
      const pot = evalPotionOnly(toSelfView(self, selfViewScratch), null, world);
      if (pot) retreatCmds.push(pot);
      issueTravelMove(self, world, safeOut, retreatCmds);
      return applyEnemyWaitGuard(retreatCmds, world, self.teamId, allowEnemyWaitZone);
    }

    const innerCommands = (): Command[] => {

    const singleTickDrop = prevFrameHp > 0 ? prevFrameHp - self.hp : 0;
    if (self.hp > modePeakHp) modePeakHp = self.hp;
    const peakDrop = modePeakHp > 0 ? modePeakHp - self.hp : 0;
    prevFrameHp = self.hp;
    const maxHpSafe = Math.max(1, self.maxHp);
    const sharpHpDrop =
      singleTickDrop >= maxHpSafe * 0.15 ||
      peakDrop >= maxHpSafe * 0.22;
    const holdElapsed = world.tick - modeEnteredTick;
    const holdSatisfied = holdElapsed >= personality.modeSwitchHoldTicks;

    const isStaggeredRecalcTick =
      lastPlanTick < 0 ||
      world.tick < lastPlanTick ||
      world.tick - lastPlanTick >= personality.decisionIntervalTicks ||
      (world.tick + personality.decisionPhaseTicks) % personality.decisionIntervalTicks === 0;

    // --- Easy AI: check flee with anti-oscillation hold & spread-out escape ---
    let stoppedFleeJustNow = false;
    if (difficulty === 'easy') {
      const wasFleeingBefore = behaviorMode === 'flee';
      const flee = evaluateTlcEasyFlee(
        self,
        world.fighters,
        wasFleeingBefore,
        fleeHoldTicks,
        world.config.obstacles,
        continuousFleeTicks,
        fleeCooldownTicks,
        personality,
        world.config.mode === 'tamLo' ? world.config.arenaHalfSize : undefined,
        (f) => isActorVisibleToTeam(world, f, self.teamId)
      );

      let nextShouldFlee = flee.shouldFlee;
      if (!wasFleeingBefore && nextShouldFlee) {
        if (!holdSatisfied && !sharpHpDrop) {
          nextShouldFlee = false;
        } else {
          behaviorMode = 'flee';
          modeEnteredTick = world.tick;
          modePeakHp = self.hp;
          fleeReactionWait = Math.min(8, personality.reactionDelayOffset);
        }
      } else if (wasFleeingBefore) {
        const hitCap = flee.fleeCooldownTicks > 0;
        if (!hitCap && !nextShouldFlee && !holdSatisfied) {
          nextShouldFlee = true;
        }
        if (!nextShouldFlee) {
          behaviorMode = 'fight';
          modeEnteredTick = world.tick;
          modePeakHp = self.hp;
          fleeReactionWait = 0;
        }
      }

      isFleeing = nextShouldFlee;
      fleeHoldTicks = flee.fleeHoldTicks;
      continuousFleeTicks = nextShouldFlee ? flee.continuousFleeTicks : 0;
      fleeCooldownTicks = flee.fleeCooldownTicks;
      stoppedFleeJustNow = wasFleeingBefore && !nextShouldFlee;

      if (nextShouldFlee && flee.fleeDest !== null) {
        const cmds: Command[] = [];
        const pot = evalPotionOnly(toSelfView(self, selfViewScratch), null, world);
        if (pot) cmds.push(pot);

        if (fleeReactionWait > 0) {
          fleeReactionWait -= 1;
          return cmds;
        }

        const wpRaw =
          steerTravelDestForMode(world, self.x, self.z, flee.fleeDest.x, flee.fleeDest.z) ?? flee.fleeDest;
        const wp = applyTlcSepToPoint(self, world, wpRaw, 0.85);
        const needMove =
          self.state !== 'move' ||
          self.moveTarget === null ||
          hypot2(self.moveTarget.x - wp.x, self.moveTarget.z - wp.z) > 1.8 ||
          world.tick - lastFleeMoveTick >= 12;
        if (needMove) {
          lastFleeMoveTick = world.tick;
          cmds.push({ actor: self.id, type: 'move', x: wp.x, z: wp.z });
        }
        return cmds;
      }
    } else {
      // Normal / Hard tactical disengage when pressured at low HP (enforces 30-70 tick mode hold)
      const selfHpFrac = self.hp / maxHpSafe;
      if (behaviorMode === 'flee') {
        const hpRecovered = selfHpFrac >= personality.fightBackSelfHpFraction;
        const timedOut = world.tick >= tacticalFleeUntilTick;
        if (holdSatisfied && (hpRecovered || timedOut)) {
          behaviorMode = 'fight';
          modeEnteredTick = world.tick;
          modePeakHp = self.hp;
          tacticalFleeCooldownUntil = world.tick + personality.reengageCooldownTicks;
          tacticalFleeDest = null;
          stoppedFleeJustNow = true;
        } else {
          const cmds: Command[] = [];
          const pot = evalPotionOnly(toSelfView(self, selfViewScratch), null, world);
          if (pot) cmds.push(pot);
          if (fleeReactionWait > 0) {
            fleeReactionWait -= 1;
            return cmds;
          }
          if (tacticalFleeDest === null || isStaggeredRecalcTick) {
            tacticalFleeDest = computeTacticalRetreatDest(self, world);
          }
          const wp =
            steerTravelDestForMode(world, self.x, self.z, tacticalFleeDest.x, tacticalFleeDest.z) ??
            tacticalFleeDest;
          const needMove =
            self.state !== 'move' ||
            self.moveTarget === null ||
            hypot2(self.moveTarget.x - wp.x, self.moveTarget.z - wp.z) > 1.8 ||
            world.tick - lastFleeMoveTick >= 12;
          if (needMove) {
            lastFleeMoveTick = world.tick;
            cmds.push({ actor: self.id, type: 'move', x: wp.x, z: wp.z });
          }
          return cmds;
        }
      } else if (
        world.tick >= tacticalFleeCooldownUntil &&
        self.cast === null &&
        self.kepBank === null &&
        (holdSatisfied || sharpHpDrop) &&
        (difficulty === 'normal'
          ? selfHpFrac <= personality.tacticalRetreatHpFraction
          : selfHpFrac <= personality.tacticalRetreatHpFraction * 0.72 &&
            (self.hpPotions <= 0 || self.hpPotionCd > 0)) &&
        (isStaggeredRecalcTick || sharpHpDrop)
      ) {
        let nearEnemies = 0;
        let nearAllies = 0;
        let finishingLowEnemy = false;
        const scanRSq = 8.5 * 8.5;
        for (let i = 0; i < world.fighters.length; i += 1) {
          const f = world.fighters[i]!;
          if (f.id === self.id || !isTlcFighterActive(f)) continue;
          const dx = f.x - self.x;
          const dz = f.z - self.z;
          if (dx * dx + dz * dz > scanRSq) continue;
          if (f.teamId === self.teamId) {
            nearAllies += 1;
          } else if (isActorVisibleToTeam(world, f, self.teamId)) {
            nearEnemies += 1;
            if (isFinishingTarget(self, f, personality.fightBackTargetHpRatio)) {
              finishingLowEnemy = true;
            }
          }
        }
        const shouldRetreat =
          nearEnemies >= 1 &&
          !finishingLowEnemy &&
          (difficulty === 'normal'
            ? nearEnemies > nearAllies || selfHpFrac <= 0.24
            : nearEnemies >= nearAllies + 2);
        if (shouldRetreat) {
          behaviorMode = 'flee';
          modeEnteredTick = world.tick;
          modePeakHp = self.hp;
          fleeReactionWait = Math.min(6, Math.floor(personality.reactionDelayOffset * 0.5));
          tacticalFleeUntilTick = world.tick + (difficulty === 'normal' ? 90 : 65);
          tacticalFleeDest = computeTacticalRetreatDest(self, world);
          const cmds: Command[] = [];
          const pot = evalPotionOnly(toSelfView(self, selfViewScratch), null, world);
          if (pot) cmds.push(pot);
          if (fleeReactionWait <= 0 && tacticalFleeDest !== null) {
            lastFleeMoveTick = world.tick;
            cmds.push({ actor: self.id, type: 'move', x: tacticalFleeDest.x, z: tacticalFleeDest.z });
          }
          return cmds;
        }
      }
    }

    // --- 16z: Hard / SuperHard lone raid on the enemy small boss ---
    let splitBossId: number | null = null;
    if (difficulty === 'hard') {
      if (splitActive) {
        const r = evaluateTlcSmallBossSplit(self, world, true, splitStartTick);
        if (r.active) {
          splitBossId = r.bossId;
        } else {
          splitActive = false;
          splitCooldownUntil = world.tick + TLC_SPLIT_COOLDOWN_TICKS;
          if (cachedTargetId !== null && cachedTargetId >= TLC_BOSS_ID_BASE) {
            cachedTargetId = null;
            cachedMode = null;
          }
        }
      } else if (isStaggeredRecalcTick && world.tick >= splitCooldownUntil) {
        const r = evaluateTlcSmallBossSplit(self, world, false);
        if (r.active) {
          splitActive = true;
          splitStartTick = world.tick;
          splitBossId = r.bossId;
        }
      }
    }

    // --- Validate cached target + chase leash against endless conga-line pursuits ---
    let resolvedTarget: CombatTarget | null = null;
    if (cachedTargetId !== null) {
      const cand = findCombatTarget(world, cachedTargetId);
      if (cand && cand.teamId !== self.teamId && isActorActive(cand) && isActorVisibleToTeam(world, cand, self.teamId)) {
        if (isBossActor(cand)) {
          const enemyNear = isStaggeredRecalcTick && !(splitActive && cand.id === splitBossId)
            ? hasEnemyFighterWithin(world, self, TLC_BOSS_NEARBY_ENEMY_RADIUS)
            : false;
          const largeInvalid =
            cand.kind === 'large' &&
            (waitZoneBlocked || easyDanger || !isPointInWaitZone(enemyTeam, self.x, self.z));
          if (!enemyNear && !largeInvalid) {
            resolvedTarget = cand;
          } else {
            cachedTargetId = null;
            if (cachedMode === 'combat') cachedMode = null;
          }
        } else if (
          waitZoneBlocked &&
          (enemyTeam === 1 ? cand.x >= TLC_MAIN_RECT.maxX : cand.x <= TLC_MAIN_RECT.minX) &&
          isPointInWaitZone(enemyTeam, cand.x, cand.z)
        ) {
          cachedTargetId = null;
          if (cachedMode === 'combat') cachedMode = null;
        } else {
          resolvedTarget = cand;
        }
      } else {
        cachedTargetId = null;
        if (cachedMode === 'combat') cachedMode = null;
      }
    }

    if (resolvedTarget !== null && !isBossActor(resolvedTarget) && difficulty !== 'easy') {
      const selfRange = getCharacter(self.characterId).attackRange ?? 2.5;
      const distToTarget = hypot2(resolvedTarget.x - self.x, resolvedTarget.z - self.z);
      if (chaseTargetId !== resolvedTarget.id || self.cast !== null || distToTarget <= selfRange + 0.6) {
        chaseTargetId = resolvedTarget.id;
        chaseStartTick = world.tick;
        chaseAnchorX = self.x;
        chaseAnchorZ = self.z;
      } else {
        const away = radialAwaySpeed(self.x, self.z, resolvedTarget, observedVelMap);
        const chasedTicks = world.tick - chaseStartTick;
        const anchorDist = hypot2(self.x - chaseAnchorX, self.z - chaseAnchorZ);
        let activeEnemyCount = 0;
        let hasOtherCandidate = false;
        let nearestAllyDist = Infinity;
        for (let i = 0; i < world.fighters.length; i += 1) {
          const f = world.fighters[i]!;
          if (!isTlcFighterActive(f)) continue;
          if (f.teamId === self.teamId) {
            if (f.id !== self.id) {
              const ad = hypot2(f.x - self.x, f.z - self.z);
              if (ad < nearestAllyDist) nearestAllyDist = ad;
            }
          } else if (isActorVisibleToTeam(world, f, self.teamId)) {
            activeEnemyCount += 1;
            if (f.id !== resolvedTarget.id && (abandonedUntilMap.get(f.id) ?? -1) <= world.tick) {
              hasOtherCandidate = true;
            }
          }
        }
        const tooLong = away > 1.4 && chasedTicks >= personality.chaseMaxTicks;
        const tooFarFromGroup =
          away > 1.2 &&
          anchorDist > personality.chaseMaxAnchorDist &&
          (!Number.isFinite(nearestAllyDist) || nearestAllyDist > personality.chaseMaxAnchorDist);
        if ((tooLong || tooFarFromGroup) && (hasOtherCandidate || (difficulty === 'hard' && activeEnemyCount > 1))) {
          abandonedUntilMap.set(resolvedTarget.id, world.tick + TLC_ABANDON_COOLDOWN_TICKS);
          cachedTargetId = null;
          cachedMode = null;
          resolvedTarget = null;
          chaseTargetId = null;
        }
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
          velMap: observedVelMap,
          abandonedUntil: abandonedUntilMap,
          personality,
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
        cachedHuntCenter = plan.huntCenter ?? null;
        cachedHuntTargetId = plan.huntCenter ? plan.targetId : null;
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
          targetSwitchedTick,
          {
            velMap: observedVelMap,
            abandonedUntil: abandonedUntilMap,
            personality,
            isVisible: (f) => isActorVisibleToTeam(world, f, self.teamId),
          }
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
        const chosenId = chooseTlcEasyTargetId(
          self,
          world.fighters,
          personality,
          (f) => isActorVisibleToTeam(world, f, self.teamId)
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
      }

      // Secondary Boss Nhỏ / Boss Lớn targeting (skipped immediately when a fighter target is within 12m)
      const nearSq = TLC_BOSS_NEARBY_ENEMY_RADIUS * TLC_BOSS_NEARBY_ENEMY_RADIUS;
      const hasNearFighterTarget =
        splitBossId === null &&
        resolvedTarget !== null &&
        !isBossActor(resolvedTarget) &&
        (resolvedTarget.x - self.x) ** 2 + (resolvedTarget.z - self.z) ** 2 <= nearSq;
      const splitBoss = splitBossId !== null ? (findBoss(world, splitBossId) ?? null) : null;
      const bossCand =
        splitBoss !== null
          ? splitBoss
          : hasNearFighterTarget
            ? null
            : pickSecondaryBossTarget(self, world, difficulty);
      if (bossCand !== null) {
        if (bossCand.id !== cachedTargetId) targetSwitchedTick = world.tick;
        cachedTargetId = bossCand.id;
        resolvedTarget = bossCand;
        cachedMode = 'combat';
        cachedTravelDest = null;
        cachedHuntCenter = null;
        cachedHuntTargetId = null;
      } else if (
        resolvedTarget !== null &&
        !isBossActor(resolvedTarget) &&
        waitZoneBlocked &&
        isPointInWaitZone(enemyTeam, resolvedTarget.x, resolvedTarget.z)
      ) {
        cachedTargetId = null;
        resolvedTarget = null;
        cachedMode = 'travel';
        cachedTravelDest = arenaCenterSpread(self.id);
      }
    }

    // --- Travel / Gate Exit (no local combat target or need to pass through gate) ---
    if (cachedMode === 'travel' || resolvedTarget === null) {
      const cmds: Command[] = [];
      const pot = evalPotionOnly(toSelfView(self, selfViewScratch), null, world);
      if (pot) cmds.push(pot);
      const rawDest = cachedTravelDest ?? arenaCenterSpread(self.id);
      const dest = clampWaitDestIfNeeded(world, self.teamId, rawDest.x, rawDest.z, allowEnemyWaitZone) ?? rawDest;
      issueTravelMove(self, world, dest, cmds);
      return cmds;
    }

    // If path to target is blocked by the waiting-room gate jamb wall or circular Tam Lộ obstacle, steer around it first
    const gateWp = steerTravelDestForMode(world, self.x, self.z, resolvedTarget.x, resolvedTarget.z);
    const tdx = resolvedTarget.x - self.x;
    const tdz = resolvedTarget.z - self.z;
    const distSqToTarget = tdx * tdx + tdz * tdz;
    const farTravelForStandard =
      difficulty !== 'hard' &&
      distSqToTarget > TLC_HARD_LOCAL_ENEMY_RADIUS * TLC_HARD_LOCAL_ENEMY_RADIUS &&
      self.cast === null &&
      self.state !== 'chase' &&
      self.kepBank === null;

    // 16q: backline hunter walks around the rim of the fight instead of through the crowd; sprints (F5) when far.
    let huntWp: { x: number; z: number } | null = null;
    let huntSprint = false;
    if (
      cachedHuntCenter !== null &&
      cachedHuntTargetId === resolvedTarget.id &&
      !isBossActor(resolvedTarget) &&
      gateWp === null &&
      self.cast === null &&
      self.kepBank === null
    ) {
      const tDist = Math.sqrt(distSqToTarget);
      if (tDist > (getCharacter(self.characterId).attackRange ?? 2.5) + 0.5) {
        huntWp = computeTlcHunterDetour(
          self.x,
          self.z,
          resolvedTarget.x,
          resolvedTarget.z,
          cachedHuntCenter.x,
          cachedHuntCenter.z,
          self.id % 2 === 0 ? 1 : -1
        );
      }
      huntSprint =
        tDist > 8 &&
        self.tangHinhTicks <= 0 &&
        self.kinhCongTicks <= 0 &&
        (self.cooldowns.kinhCong ?? 0) <= 0 &&
        (self.state === 'move' || self.state === 'chase') &&
        getCharacter(self.characterId).skills.includes('kinhCong');
    }

    if (gateWp !== null || farTravelForStandard || huntWp !== null) {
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
      const rawPt = gateWp ?? huntWp ?? resolvedTarget;
      const movePt = clampWaitDestIfNeeded(world, self.teamId, rawPt.x, rawPt.z, allowEnemyWaitZone) ?? rawPt;
      issueTravelMove(self, world, movePt, cmds);
      if (huntSprint) cmds.push({ actor: self.id, type: 'skill', skillId: 'kinhCong' });
      return cmds;
    }

    // --- Execute character combat using shared 12c / standard playbooks ---
    const obs = buildCombatObs(self, resolvedTarget, world);
    const cmds = execCombat(obs);
    if (huntSprint && !cmds.some((c) => c.type === 'skill')) {
      cmds.push({ actor: self.id, type: 'skill', skillId: 'kinhCong' });
    }

    // Gentle teammate separation nudge on move/idle when stacked < 1.6m (never interrupts casts or kẹp cancel)
    if (self.cast === null && self.state !== 'chase') {
      const sepLen = computeAllySeparation(self, world.fighters, sepScratch, TLC_ALLY_SEPARATION_RADIUS);
      if (sepLen > 0.05) {
        let hadMove = false;
        let hadSkill = false;
        for (let i = 0; i < cmds.length; i += 1) {
          const c = cmds[i]!;
          if (c.type === 'move') {
            hadMove = true;
            const nudged = clampModeSafePoint(
              world,
              c.x + sepScratch.x * 0.75,
              c.z + sepScratch.z * 0.75
            );
            cmds[i] = { actor: c.actor, type: 'move', x: nudged.x, z: nudged.z };
          } else if (c.type === 'skill') {
            hadSkill = true;
          }
        }
        if (
          !hadMove &&
          !hadSkill &&
          self.state !== 'move' &&
          self.kepBank === null &&
          world.tick - lastSepMoveTick >= 10
        ) {
          lastSepMoveTick = world.tick;
          const sepPt = clampModeSafePoint(
            world,
            self.x + sepScratch.x,
            self.z + sepScratch.z
          );
          cmds.push({ actor: self.id, type: 'move', x: sepPt.x, z: sepPt.z });
        }
      }
    }

      if (
        stoppedFleeJustNow &&
        self.state === 'move' &&
        !cmds.some((c) => c.type === 'move' || c.type === 'skill')
      ) {
        cmds.push({ actor: self.id, type: 'move', x: self.x, z: self.z });
      }
      return cmds;
    };

    return applyEnemyWaitGuard(innerCommands(), world, self.teamId, allowEnemyWaitZone);
  };

  return { nextCommands };
}
