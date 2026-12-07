import { getCharacter } from './characters';
import { WARMUP_ZONES } from './config';
import type { ArenaObstacle, FighterInit, FighterState, SimConfig, TeamId, World } from './types';

/** Normalize -0 to 0 so numeric snapshots remain canonical. */
export function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

const HALF_PI = Math.PI / 2;
const PI_6 = Math.PI / 6;
const TAN_PI_12 = 0.2679491924311227;
const TAN_PI_6 = 0.5773502691896257;

function detAtanUnit(t: number): number {
  let offset = 0;
  let u = t;
  if (t > TAN_PI_12) {
    u = (t - TAN_PI_6) / (1 + t * TAN_PI_6);
    offset = PI_6;
  }
  const u2 = u * u;
  const poly =
    u *
    (1 -
      u2 *
        (1 / 3 -
          u2 *
            (1 / 5 -
              u2 * (1 / 7 - u2 * (1 / 9 - u2 * (1 / 11 - u2 / 13))))));
  return offset + poly;
}

/**
 * Deterministic atan2(y, x) using only IEEE-754 + - * / arithmetic (error < 1e-9 rad),
 * avoiding engine-dependent libm differences across browsers and Node.
 */
export function deterministicAtan2(y: number, x: number): number {
  if (x === 0 && y === 0) return 0;
  const ax = x < 0 ? -x : x;
  const ay = y < 0 ? -y : y;
  let angle: number;
  if (ax >= ay) {
    angle = detAtanUnit(ay / ax);
  } else {
    angle = HALF_PI - detAtanUnit(ax / ay);
  }
  if (x < 0) {
    angle = Math.PI - angle;
  }
  return normalizeZero(y < 0 ? -angle : angle);
}

function dist2d(dx: number, dz: number): number {
  return Math.sqrt(dx * dx + dz * dz);
}

/** Clamp a world-space coordinate pair to the playable square arena. */
export function clampToArena(
  x: number,
  z: number,
  arenaHalfSize: number,
): { x: number; z: number } {
  const cx = Math.max(-arenaHalfSize, Math.min(arenaHalfSize, x));
  const cz = Math.max(-arenaHalfSize, Math.min(arenaHalfSize, z));
  return { x: normalizeZero(cx), z: normalizeZero(cz) };
}

/** Clamp a coordinate pair to the given team's warm-up rectangle. */
export function clampToWarmupZone(
  teamId: TeamId,
  x: number,
  z: number,
): { x: number; z: number } {
  const zone = WARMUP_ZONES[teamId];
  return {
    x: normalizeZero(Math.max(zone.minX, Math.min(zone.maxX, x))),
    z: normalizeZero(Math.max(zone.minZ, Math.min(zone.maxZ, z))),
  };
}

/** Clamp coordinate to arena bounds and push outside any static circular obstacles. */
export function resolvePositionWithObstacles(
  x: number,
  z: number,
  arenaHalfSize: number,
  obstacles: readonly ArenaObstacle[],
  fallbackFromX = 0,
  fallbackFromZ = 1,
): { x: number; z: number } {
  let pos = clampToArena(x, z, arenaHalfSize);
  if (obstacles.length === 0) {
    return pos;
  }

  for (let pass = 0; pass < 3; pass += 1) {
    let adjusted = false;
    for (const obs of obstacles) {
      if (obs.r <= 0) continue;
      const dx = pos.x - obs.x;
      const dz = pos.z - obs.z;
      const dist = dist2d(dx, dz);
      if (dist < obs.r) {
        adjusted = true;
        if (dist > 1e-9) {
          const scale = obs.r / dist;
          pos = clampToArena(obs.x + dx * scale, obs.z + dz * scale, arenaHalfSize);
        } else {
          const fdx = fallbackFromX - obs.x;
          const fdz = fallbackFromZ - obs.z;
          const fdist = dist2d(fdx, fdz);
          if (fdist > 1e-9) {
            const scale = obs.r / fdist;
            pos = clampToArena(obs.x + fdx * scale, obs.z + fdz * scale, arenaHalfSize);
          } else {
            pos = clampToArena(obs.x, obs.z + obs.r, arenaHalfSize);
          }
        }
      }
    }
    if (!adjusted) {
      break;
    }
  }

  return pos;
}

/** Euclidean XZ distance between two points. */
export function distanceBetween(
  a: { readonly x: number; readonly z: number },
  b: { readonly x: number; readonly z: number },
): number {
  return dist2d(b.x - a.x, b.z - a.z);
}

/** Compute XZ yaw angle from origin toward target, or fallback when identical. */
export function facingToward(
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  fallback: number,
): number {
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  if (dx === 0 && dz === 0) {
    return fallback;
  }
  return normalizeZero(deterministicAtan2(dx, dz));
}

/** Compute deterministic opposing-rank spawn pose for a fighter within its team. */
export function computeTeamSpawn(
  index: number,
  teamId: TeamId,
  teamIds: readonly TeamId[],
  config: SimConfig,
): { x: number; z: number; facing: number } {
  let slotInTeam = 0;
  let teamSize = 0;
  for (let i = 0; i < teamIds.length; i += 1) {
    if (teamIds[i] === teamId) {
      if (i === index) {
        slotInTeam = teamSize;
      }
      teamSize += 1;
    }
  }
  if (teamSize <= 0) {
    teamSize = 1;
    slotInTeam = 0;
  }

  if (config.warmupTicks > 0) {
    const zone = WARMUP_ZONES[teamId];
    // Spawn 2m inward from the zone centre (toward the arena middle) so the warm-up camera clears the wall.
    const wx = (zone.minX + zone.maxX) / 2 + (teamId === 0 ? 2 : -2);
    const wgap = teamSize > 1 ? Math.min(3.0, (zone.maxZ - zone.minZ - 2) / (teamSize - 1)) : 0;
    return {
      x: wx,
      z: (slotInTeam - (teamSize - 1) / 2) * wgap,
      facing: teamId === 0 ? Math.PI / 2 : -Math.PI / 2,
    };
  }

  const x = teamId === 0 ? -config.spawnDistance / 2 : config.spawnDistance / 2;
  const facing = teamId === 0 ? Math.PI / 2 : -Math.PI / 2;
  const maxSpan = Math.max(0, (config.arenaHalfSize - 1) * 2);
  const gap = teamSize > 1 ? Math.min(3.0, Math.max(2.0, maxSpan / (teamSize - 1))) : 0;
  const z = (slotInTeam - (teamSize - 1) / 2) * gap;

  const pos = resolvePositionWithObstacles(x, z, config.arenaHalfSize, config.obstacles);
  return { x: pos.x, z: pos.z, facing };
}

/** Create initial fighter state from init overrides and simulation config. */
export function createFighter(
  init: FighterInit,
  index: number,
  config: SimConfig,
  teamIds?: readonly TeamId[],
): FighterState {
  const id = init.id ?? index;
  const teamId: TeamId = init.teamId ?? (index === 0 ? 0 : 1);
  const resolvedTeamIds = teamIds ?? [0, 1];
  const spawn = computeTeamSpawn(index, teamId, resolvedTeamIds, config);
  const pos = resolvePositionWithObstacles(
    init.x ?? spawn.x,
    init.z ?? spawn.z,
    config.arenaHalfSize,
    config.obstacles,
  );
  const character = getCharacter(init.characterId);
  const maxHp = init.maxHp ?? character.maxHp;
  const maxMp = init.maxMp ?? config.maxMp;
  const hp = Math.max(0, Math.min(maxHp, init.hp ?? maxHp));
  const mp = Math.max(0, Math.min(maxMp, init.mp ?? maxMp));

  return {
    id,
    teamId,
    name: init.name ?? `Fighter ${index + 1}`,
    x: pos.x,
    z: pos.z,
    facing: spawn.facing,
    hp,
    maxHp,
    mp,
    maxMp,
    moveSpeed: init.moveSpeed ?? config.moveSpeed,
    characterId: character.id,
    evadeChance: init.evadeChance ?? null,
    state: hp <= 0 ? 'dead' : 'idle',
    targetId: null,
    autoAttack: false,
    moveTarget: null,
    rememberedMove: null,
    chaseSkillId: null,
    cast: null,
    kepBank: null,
    queuedSkillId: null,
    cooldowns: {},
    hpPotions: config.hpPotionsPerRound,
    mpPotions: config.mpPotionsPerRound,
    hpPotionCd: 0,
    mpPotionCd: 0,
    autoPotionCd: 0,
    hitReactTicks: 0,
    stats: { kills: 0, deaths: 0, damage: 0, bestKep: 0 },
    rootTicks: 0,
    poisonTicks: 0,
    storedBonus: 0,
    storedBonusTicks: 0,
    dodgeBuff: 0,
    combo: 0,
    comboTicks: 0,
    nhietDan: 0,
    rageHits: 0,
    rageTicks: 0,
  };
}

/** Reset a fighter to round-start defaults (full HP/MP/potions, opposing-rank spawn positions). */
export function resetFighterForRound(
  fighter: FighterState,
  index: number,
  config: SimConfig,
  teamIds?: readonly TeamId[],
): void {
  const spawn = computeTeamSpawn(index, fighter.teamId, teamIds ?? [0, 1], config);
  fighter.x = spawn.x;
  fighter.z = spawn.z;
  fighter.facing = spawn.facing;
  if (fighter.poisonTicks > 0) fighter.maxHp += 250; // undo Bạo Độc cut (POISON_CUT)
  fighter.rootTicks = 0;
  fighter.poisonTicks = 0;
  fighter.storedBonus = 0;
  fighter.storedBonusTicks = 0;
  fighter.dodgeBuff = 0;
  fighter.combo = 0;
  fighter.comboTicks = 0;
  fighter.rageHits = 0;
  fighter.rageTicks = 0;
  fighter.hp = fighter.maxHp;
  fighter.mp = fighter.maxMp;
  fighter.state = 'idle';
  fighter.targetId = null;
  fighter.autoAttack = false;
  fighter.moveTarget = null;
  fighter.rememberedMove = null;
  fighter.chaseSkillId = null;
  fighter.cast = null;
  fighter.kepBank = null;
  fighter.queuedSkillId = null;
  fighter.cooldowns = {};
  fighter.hpPotions = config.hpPotionsPerRound;
  fighter.mpPotions = config.mpPotionsPerRound;
  fighter.hpPotionCd = 0;
  fighter.mpPotionCd = 0;
  fighter.autoPotionCd = 0;
  fighter.hitReactTicks = 0;
}

/** Find a fighter by numeric id. */
export function findFighter(world: World, id: number): FighterState | undefined {
  return world.fighters.find((f) => f.id === id);
}

/** Find nearest alive enemy fighter (deterministic distance + id tie-break). */
export function findNearestEnemy(world: World, actor: FighterState): FighterState | null {
  let best: FighterState | null = null;
  let bestDist = Infinity;
  for (const f of world.fighters) {
    if (f.id === actor.id || f.teamId === actor.teamId || f.state === 'dead' || f.hp <= 0) {
      continue;
    }
    const d = dist2d(f.x - actor.x, f.z - actor.z);
    if (d < bestDist - 1e-9 || (Math.abs(d - bestDist) <= 1e-9 && (!best || f.id < best.id))) {
      best = f;
      bestDist = d;
    }
  }
  return best;
}

/** Find the first opponent of a given fighter. */
export function findOpponent(world: World, actorId: number): FighterState {
  const self = findFighter(world, actorId);
  if (self) {
    return (
      world.fighters.find((f) => f.id !== actorId && f.teamId !== self.teamId) ??
      world.fighters.find((f) => f.id !== actorId) ??
      world.fighters[0]
    );
  }
  return world.fighters.find((f) => f.id !== actorId) ?? world.fighters[0];
}

/** Advance a fighter toward a target coordinate by at most maxStep meters; returns true on arrival or stall. */
export function stepTowards(
  fighter: FighterState,
  targetX: number,
  targetZ: number,
  maxStep: number,
  arenaHalfSize: number,
  obstacles: readonly ArenaObstacle[] = [],
): boolean {
  const startX = fighter.x;
  const startZ = fighter.z;
  const clamped = clampToArena(targetX, targetZ, arenaHalfSize);
  const dx = clamped.x - startX;
  const dz = clamped.z - startZ;
  const dist = dist2d(dx, dz);

  if (dist <= 1e-9) {
    return true;
  }

  let next: { x: number; z: number };
  if (dist <= maxStep) {
    next = resolvePositionWithObstacles(
      clamped.x,
      clamped.z,
      arenaHalfSize,
      obstacles,
      startX,
      startZ,
    );
  } else {
    const ratio = maxStep / dist;
    next = resolvePositionWithObstacles(
      startX + dx * ratio,
      startZ + dz * ratio,
      arenaHalfSize,
      obstacles,
      startX,
      startZ,
    );
  }

  const moved = dist2d(next.x - startX, next.z - startZ);
  if (moved > 1e-5) {
    fighter.facing = facingToward(startX, startZ, next.x, next.z, fighter.facing);
  } else {
    fighter.facing = facingToward(startX, startZ, clamped.x, clamped.z, fighter.facing);
  }

  fighter.x = next.x;
  fighter.z = next.z;

  if (dist <= maxStep && dist2d(next.x - clamped.x, next.z - clamped.z) <= 1e-5) {
    return true;
  }
  return moved < maxStep * 0.01;
}
