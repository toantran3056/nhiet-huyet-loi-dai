import { findBoss, isBossActive, isBossActor } from './boss';
import { defaultMaxHpOf, getCharacter, hoiXuanBonusOf, maxShieldOf } from './characters';
import {
  TLC_CLOSED_RECTS,
  TLC_FIGHTER_RADIUS,
  TLC_OPEN_RECTS,
  TLC_RALLY_X,
  TLC_WALLS,
  WARMUP_ZONES,
} from './config';
import { createFighterItems } from './tamLo/items';
import { createInitialSubSkillState, normalizeTamLoSubSkills } from './tamLo/subSkills';
import { TAM_LO_AUTO_TARGET_RANGE, TAM_LO_STRUCTURES } from './tamLo/mapConfig';
import {
  computeTamLoSpawn,
  findMinion,
  findMonster,
  isMonsterActive,
  isMonsterActor,
  findStructure,
  isMinionActive,
  isMinionActor,
  isStructureActive,
  isStructureActor,
  isStructureInvulnerable,
} from './tamLo/tamLo';
import {
  isTamLoBodyClearAt,
  nearestTamLoWalkablePoint,
  stepTamLoWalk,
  tamLoStructureBlockRadius,
  traceTamLoSegment,
} from './tamLo/nav';
import { isActorVisibleToTeam } from './tamLo/vision';
import { DOC_TAN_START } from './skills';
import type {
  AnyCombatTarget,
  ArenaBounds,
  ArenaObstacle,
  ArenaRect,
  ArenaWall,
  BossState,
  FighterInit,
  FighterState,
  FighterTier,
  SimConfig,
  StructureState,
  TeamId,
  World,
} from './types';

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

const WALL_CLEARANCE = 1e-4;

/** True when a fighter is active in combat (alive and not in invisible respawn state). */
export function isFighterActive(
  f: Pick<FighterState, 'state' | 'hp'>,
): boolean {
  return f.state !== 'dead' && f.state !== 'respawnHidden' && f.hp > 0;
}

/** Resolve arena bounds for a SimConfig and gate state. */
export function getArenaBounds(config: SimConfig, gateOpen: boolean): ArenaBounds {
  if (config.arenaBounds) {
    return {
      rects: config.arenaBounds.rects,
      walls: config.arenaBounds.walls,
      gateOpen,
    };
  }
  if (config.mode === 'theLucChien') {
    return {
      rects: gateOpen ? TLC_OPEN_RECTS : TLC_CLOSED_RECTS,
      walls: TLC_WALLS,
      gateOpen,
    };
  }
  const h = config.arenaHalfSize;
  return {
    rects: [{ minX: -h, maxX: h, minZ: -h, maxZ: h }],
    walls: [],
    gateOpen: true,
  };
}

function isPointInRect(x: number, z: number, r: ArenaRect): boolean {
  return x >= r.minX - 1e-12 && x <= r.maxX + 1e-12 && z >= r.minZ - 1e-12 && z <= r.maxZ + 1e-12;
}

function isPointInBounds(x: number, z: number, bounds: ArenaBounds): boolean {
  for (let i = 0; i < bounds.rects.length; i += 1) {
    if (isPointInRect(x, z, bounds.rects[i]!)) return true;
  }
  return false;
}

function isWallBlockingAt(wall: ArenaWall, coord: number, gateOpen: boolean): boolean {
  if (coord < wall.min - 1e-12 || coord > wall.max + 1e-12) return false;
  if (!gateOpen || wall.gateMin === undefined || wall.gateMax === undefined) {
    return true;
  }
  return coord < wall.gateMin - 1e-12 || coord > wall.gateMax + 1e-12;
}

/** Clamp a world-space coordinate pair to the union of walkable arena rectangles. */
export function clampToArenaBounds(
  x: number,
  z: number,
  bounds: ArenaBounds,
): { x: number; z: number } {
  if (bounds.rects.length === 0) {
    return { x: normalizeZero(x), z: normalizeZero(z) };
  }
  if (isPointInBounds(x, z, bounds)) {
    return { x: normalizeZero(x), z: normalizeZero(z) };
  }
  let bestX = x;
  let bestZ = z;
  let bestDistSq = Infinity;
  for (let i = 0; i < bounds.rects.length; i += 1) {
    const r = bounds.rects[i]!;
    const cx = Math.max(r.minX, Math.min(r.maxX, x));
    const cz = Math.max(r.minZ, Math.min(r.maxZ, z));
    const dx = x - cx;
    const dz = z - cz;
    const dSq = dx * dx + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestX = cx;
      bestZ = cz;
    }
  }
  return { x: normalizeZero(bestX), z: normalizeZero(bestZ) };
}

/**
 * Trace straight segment (sx, sz) -> (tx, tz) inside `bounds` (composite rects + gated walls),
 * stopping at the earliest blocking wall or boundary exit. Zero heap allocations.
 */
export function traceSegmentInBounds(
  sx: number,
  sz: number,
  tx: number,
  tz: number,
  bounds: ArenaBounds,
): { x: number; z: number; t: number } {
  let startX = sx;
  let startZ = sz;
  if (!isPointInBounds(startX, startZ, bounds)) {
    const c = clampToArenaBounds(startX, startZ, bounds);
    startX = c.x;
    startZ = c.z;
  }
  const dx = tx - startX;
  const dz = tz - startZ;
  if (Math.abs(dx) <= 1e-12 && Math.abs(dz) <= 1e-12) {
    return { x: normalizeZero(startX), z: normalizeZero(startZ), t: 1 };
  }

  let reach = 0;
  const rects = bounds.rects;
  for (let iter = 0; iter < rects.length; iter += 1) {
    let expanded = false;
    for (let i = 0; i < rects.length; i += 1) {
      const r = rects[i]!;
      let tMin = 0;
      let tMax = 1;
      if (Math.abs(dx) <= 1e-12) {
        if (startX < r.minX - 1e-12 || startX > r.maxX + 1e-12) continue;
      } else {
        const invDx = 1 / dx;
        let tx1 = (r.minX - startX) * invDx;
        let tx2 = (r.maxX - startX) * invDx;
        if (tx1 > tx2) {
          const tmp = tx1;
          tx1 = tx2;
          tx2 = tmp;
        }
        if (tx1 > tMin) tMin = tx1;
        if (tx2 < tMax) tMax = tx2;
        if (tMin > tMax + 1e-12) continue;
      }
      if (Math.abs(dz) <= 1e-12) {
        if (startZ < r.minZ - 1e-12 || startZ > r.maxZ + 1e-12) continue;
      } else {
        const invDz = 1 / dz;
        let tz1 = (r.minZ - startZ) * invDz;
        let tz2 = (r.maxZ - startZ) * invDz;
        if (tz1 > tz2) {
          const tmp = tz1;
          tz1 = tz2;
          tz2 = tmp;
        }
        if (tz1 > tMin) tMin = tz1;
        if (tz2 < tMax) tMax = tz2;
        if (tMin > tMax + 1e-12) continue;
      }
      if (tMin <= reach + 1e-9 && tMax > reach) {
        reach = Math.min(1, tMax);
        expanded = true;
      }
    }
    if (!expanded || reach >= 1) break;
  }

  let tHit = reach;
  const walls = bounds.walls;
  for (let i = 0; i < walls.length; i += 1) {
    const w = walls[i]!;
    if (w.axis === 'x') {
      if (startX < w.pos - 1e-12 && startX + dx * tHit > w.pos - WALL_CLEARANCE) {
        if (dx > 1e-12) {
          const tCross = Math.max(0, Math.min(1, (w.pos - startX) / dx));
          const zCross = startZ + tCross * dz;
          if (isWallBlockingAt(w, zCross, bounds.gateOpen)) {
            const tStop = Math.max(0, (w.pos - WALL_CLEARANCE - startX) / dx);
            if (tStop < tHit) tHit = tStop;
          }
        }
      } else if (startX > w.pos + 1e-12 && startX + dx * tHit < w.pos + WALL_CLEARANCE) {
        if (dx < -1e-12) {
          const tCross = Math.max(0, Math.min(1, (w.pos - startX) / dx));
          const zCross = startZ + tCross * dz;
          if (isWallBlockingAt(w, zCross, bounds.gateOpen)) {
            const tStop = Math.max(0, (w.pos + WALL_CLEARANCE - startX) / dx);
            if (tStop < tHit) tHit = tStop;
          }
        }
      } else if (Math.abs(startX - w.pos) <= 1e-9) {
        const endZ = startZ + dz * tHit;
        if (isWallBlockingAt(w, endZ, bounds.gateOpen)) {
          if (!isWallBlockingAt(w, startZ, bounds.gateOpen) && bounds.gateOpen && w.gateMin !== undefined && w.gateMax !== undefined && Math.abs(dz) > 1e-12) {
            const edge = dz > 0 ? w.gateMax : w.gateMin;
            const tStop = Math.max(0, (edge - startZ) / dz);
            if (tStop < tHit) tHit = tStop;
          } else {
            tHit = 0;
          }
        }
      }
    } else {
      if (startZ < w.pos - 1e-12 && startZ + dz * tHit > w.pos - WALL_CLEARANCE) {
        if (dz > 1e-12) {
          const tCross = Math.max(0, Math.min(1, (w.pos - startZ) / dz));
          const xCross = startX + tCross * dx;
          if (isWallBlockingAt(w, xCross, bounds.gateOpen)) {
            const tStop = Math.max(0, (w.pos - WALL_CLEARANCE - startZ) / dz);
            if (tStop < tHit) tHit = tStop;
          }
        }
      } else if (startZ > w.pos + 1e-12 && startZ + dz * tHit < w.pos + WALL_CLEARANCE) {
        if (dz < -1e-12) {
          const tCross = Math.max(0, Math.min(1, (w.pos - startZ) / dz));
          const xCross = startX + tCross * dx;
          if (isWallBlockingAt(w, xCross, bounds.gateOpen)) {
            const tStop = Math.max(0, (w.pos + WALL_CLEARANCE - startZ) / dz);
            if (tStop < tHit) tHit = tStop;
          }
        }
      } else if (Math.abs(startZ - w.pos) <= 1e-9) {
        const endX = startX + dx * tHit;
        if (isWallBlockingAt(w, endX, bounds.gateOpen)) {
          if (!isWallBlockingAt(w, startX, bounds.gateOpen) && bounds.gateOpen && w.gateMin !== undefined && w.gateMax !== undefined && Math.abs(dx) > 1e-12) {
            const edge = dx > 0 ? w.gateMax : w.gateMin;
            const tStop = Math.max(0, (edge - startX) / dx);
            if (tStop < tHit) tHit = tStop;
          } else {
            tHit = 0;
          }
        }
      }
    }
  }

  let hx = startX + dx * tHit;
  let hz = startZ + dz * tHit;
  if (!isPointInBounds(hx, hz, bounds)) {
    const c = clampToArenaBounds(hx, hz, bounds);
    hx = c.x;
    hz = c.z;
  }
  return { x: normalizeZero(hx), z: normalizeZero(hz), t: tHit };
}

/** Resolve single circular obstacle push-out; returns adjusted candidate or null if already clear. */
function pushOutOfCircle(
  posX: number,
  posZ: number,
  cx: number,
  cz: number,
  r: number,
  fallbackFromX: number,
  fallbackFromZ: number,
): { x: number; z: number } | null {
  if (r <= 0) return null;
  const dx = posX - cx;
  const dz = posZ - cz;
  if (dx >= r || dx <= -r || dz >= r || dz <= -r) return null;
  const dist = dist2d(dx, dz);
  if (dist >= r) return null;
  if (dist > 1e-9) {
    const scale = r / dist;
    return { x: cx + dx * scale, z: cz + dz * scale };
  }
  const fdx = fallbackFromX - cx;
  const fdz = fallbackFromZ - cz;
  const fdist = dist2d(fdx, fdz);
  if (fdist > 1e-9) {
    const scale = r / fdist;
    return { x: cx + fdx * scale, z: cz + fdz * scale };
  }
  return { x: cx, z: cz + r };
}

/** Resolve target/dash movement in bounds + circular obstacles without crossing walls. */
export function resolvePositionInBounds(
  x: number,
  z: number,
  bounds: ArenaBounds,
  obstacles: readonly ArenaObstacle[],
  fallbackFromX = x,
  fallbackFromZ = z,
  extraStructures?: readonly Pick<StructureState, 'x' | 'z' | 'radius' | 'hp'>[],
  tamLoTerrain = false,
): { x: number; z: number } {
  let pos = clampToArenaBounds(x, z, bounds);
  if ((bounds.walls.length > 0 || bounds.rects.length > 1) && isPointInBounds(fallbackFromX, fallbackFromZ, bounds)) {
    const traced = traceSegmentInBounds(fallbackFromX, fallbackFromZ, pos.x, pos.z, bounds);
    pos = { x: traced.x, z: traced.z };
  } else {
    // Ensure spawn/direct placement doesn't land directly on a blocking wall seam.
    for (let i = 0; i < bounds.walls.length; i += 1) {
      const w = bounds.walls[i]!;
      if (w.axis === 'x' && Math.abs(pos.x - w.pos) < WALL_CLEARANCE && isWallBlockingAt(w, pos.z, bounds.gateOpen)) {
        const dir = fallbackFromX < w.pos ? -1 : 1;
        pos = clampToArenaBounds(w.pos + dir * WALL_CLEARANCE, pos.z, bounds);
      } else if (w.axis === 'z' && Math.abs(pos.z - w.pos) < WALL_CLEARANCE && isWallBlockingAt(w, pos.x, bounds.gateOpen)) {
        const dir = fallbackFromZ < w.pos ? -1 : 1;
        pos = clampToArenaBounds(pos.x, w.pos + dir * WALL_CLEARANCE, bounds);
      }
    }
  }
  if (tamLoTerrain) {
    const sameOrigin = Math.abs(fallbackFromX - pos.x) <= 1e-9 && Math.abs(fallbackFromZ - pos.z) <= 1e-9;
    if (!sameOrigin && isTamLoBodyClearAt(fallbackFromX, fallbackFromZ)) {
      pos = traceTamLoSegment(fallbackFromX, fallbackFromZ, pos.x, pos.z);
    } else if (!isTamLoBodyClearAt(pos.x, pos.z)) {
      pos = isTamLoBodyClearAt(fallbackFromX, fallbackFromZ)
        ? { x: normalizeZero(fallbackFromX), z: normalizeZero(fallbackFromZ) }
        : nearestTamLoWalkablePoint(pos.x, pos.z);
    }
  }
  const hasExtra = extraStructures !== undefined && extraStructures.length > 0;
  if (obstacles.length === 0 && !hasExtra) {
    return pos;
  }

  const applyPush = (cand: { x: number; z: number }): void => {
    const clamped = clampToArenaBounds(cand.x, cand.z, bounds);
    if ((bounds.walls.length > 0 || bounds.rects.length > 1) && isPointInBounds(fallbackFromX, fallbackFromZ, bounds)) {
      const traced = traceSegmentInBounds(fallbackFromX, fallbackFromZ, clamped.x, clamped.z, bounds);
      pos = { x: traced.x, z: traced.z };
    } else {
      pos = clamped;
    }
    if (tamLoTerrain && !isTamLoBodyClearAt(pos.x, pos.z)) {
      pos = isTamLoBodyClearAt(fallbackFromX, fallbackFromZ)
        ? traceTamLoSegment(fallbackFromX, fallbackFromZ, pos.x, pos.z)
        : nearestTamLoWalkablePoint(pos.x, pos.z);
    }
  };

  for (let pass = 0; pass < 3; pass += 1) {
    let adjusted = false;
    for (const obs of obstacles) {
      const cand = pushOutOfCircle(pos.x, pos.z, obs.x, obs.z, obs.r, fallbackFromX, fallbackFromZ);
      if (cand) {
        adjusted = true;
        applyPush(cand);
      }
    }
    if (hasExtra) {
      for (const st of extraStructures!) {
        // 21c: destroyed structures keep blocking with their rubble footprint (see tamLoStructureBlockRadius).
        const cand = pushOutOfCircle(pos.x, pos.z, st.x, st.z, tamLoStructureBlockRadius(st), fallbackFromX, fallbackFromZ);
        if (cand) {
          adjusted = true;
          applyPush(cand);
        }
      }
    }
    if (!adjusted) {
      break;
    }
  }
  return pos;
}

/** Resolve dash/segment endpoint respecting mode, walls, gate state, and circular obstacles. */
export function resolveSegmentInArena(
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  config: SimConfig,
  gateOpen: boolean,
  extraStructures?: readonly Pick<StructureState, 'x' | 'z' | 'radius' | 'hp'>[],
): { x: number; z: number } {
  if (config.mode === 'loiDai' && !config.arenaBounds) {
    return resolvePositionWithObstacles(
      toX,
      toZ,
      config.arenaHalfSize,
      config.obstacles,
      fromX,
      fromZ,
      extraStructures,
    );
  }
  const bounds = getArenaBounds(config, gateOpen);
  return resolvePositionInBounds(
    toX,
    toZ,
    bounds,
    config.obstacles,
    fromX,
    fromZ,
    extraStructures,
    config.mode === 'tamLo',
  );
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
  extraStructures?: readonly Pick<StructureState, 'x' | 'z' | 'radius' | 'hp'>[],
  tamLoTerrain = false,
): { x: number; z: number } {
  let pos = clampToArena(x, z, arenaHalfSize);
  if (tamLoTerrain) {
    const sameOrigin = Math.abs(fallbackFromX - pos.x) <= 1e-9 && Math.abs(fallbackFromZ - pos.z) <= 1e-9;
    if (!sameOrigin && isTamLoBodyClearAt(fallbackFromX, fallbackFromZ)) {
      pos = traceTamLoSegment(fallbackFromX, fallbackFromZ, pos.x, pos.z);
    } else if (!isTamLoBodyClearAt(pos.x, pos.z)) {
      pos = isTamLoBodyClearAt(fallbackFromX, fallbackFromZ)
        ? { x: normalizeZero(fallbackFromX), z: normalizeZero(fallbackFromZ) }
        : nearestTamLoWalkablePoint(pos.x, pos.z);
    }
  }
  const hasExtra = extraStructures !== undefined && extraStructures.length > 0;
  if (obstacles.length === 0 && !hasExtra) {
    return pos;
  }

  const applyCirclePos = (candX: number, candZ: number): void => {
    pos = clampToArena(candX, candZ, arenaHalfSize);
    if (tamLoTerrain && !isTamLoBodyClearAt(pos.x, pos.z)) {
      pos = isTamLoBodyClearAt(fallbackFromX, fallbackFromZ)
        ? traceTamLoSegment(fallbackFromX, fallbackFromZ, pos.x, pos.z)
        : nearestTamLoWalkablePoint(pos.x, pos.z);
    }
  };

  for (let pass = 0; pass < 3; pass += 1) {
    let adjusted = false;
    for (const obs of obstacles) {
      const cand = pushOutOfCircle(pos.x, pos.z, obs.x, obs.z, obs.r, fallbackFromX, fallbackFromZ);
      if (cand) {
        adjusted = true;
        applyCirclePos(cand.x, cand.z);
      }
    }
    if (hasExtra) {
      for (const st of extraStructures!) {
        // 21c: destroyed structures keep blocking with their rubble footprint (see tamLoStructureBlockRadius).
        const cand = pushOutOfCircle(pos.x, pos.z, st.x, st.z, tamLoStructureBlockRadius(st), fallbackFromX, fallbackFromZ);
        if (cand) {
          adjusted = true;
          applyCirclePos(cand.x, cand.z);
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

const TLC_COL_OFFSETS = [-3.2, 0, 3.2] as const;
const TLC_ROW_OFFSETS = [-7.5, -4.5, -1.5, 1.5, 4.5, 7.5] as const;

/** Deterministic spawn position around team rally point X in Thế Lực Chiến (3x6 grid, >= 2m apart). */
export function computeTlcSpawn(
  slotInTeam: number,
  teamId: TeamId,
): { x: number; z: number; facing: number } {
  const idx = ((slotInTeam % 18) + 18) % 18;
  const col = Math.floor(idx / 6);
  const row = idx % 6;
  const baseX = teamId === 0 ? -TLC_RALLY_X : TLC_RALLY_X;
  const xOff = teamId === 0 ? TLC_COL_OFFSETS[2 - col]! : TLC_COL_OFFSETS[col]!;
  return {
    x: normalizeZero(baseX + xOff),
    z: normalizeZero(TLC_ROW_OFFSETS[row]!),
    facing: teamId === 0 ? Math.PI / 2 : -Math.PI / 2,
  };
}

/** Exact rally point X for Thế Lực Chiến respawn. */
export function getTlcRespawnPoint(teamId: TeamId): { x: number; z: number; facing: number } {
  return {
    x: teamId === 0 ? -TLC_RALLY_X : TLC_RALLY_X,
    z: 0,
    facing: teamId === 0 ? Math.PI / 2 : -Math.PI / 2,
  };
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

  if (config.mode === 'theLucChien') {
    return computeTlcSpawn(slotInTeam, teamId);
  }
  if (config.mode === 'tamLo') {
    return computeTamLoSpawn(slotInTeam, teamId);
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
  const rawX = init.x ?? spawn.x;
  const rawZ = init.z ?? spawn.z;
  const pos =
    config.mode === 'loiDai' && !config.arenaBounds
      ? resolvePositionWithObstacles(rawX, rawZ, config.arenaHalfSize, config.obstacles)
      : resolvePositionInBounds(
          rawX,
          rawZ,
          getArenaBounds(config, config.mode !== 'theLucChien' || config.tlcWaitTicks <= 0),
          config.obstacles,
          teamId === 0 ? rawX - 0.1 : rawX + 0.1,
          rawZ,
          config.mode === 'tamLo'
            ? TAM_LO_STRUCTURES.map((s) => ({ x: s.x, z: s.z, radius: s.radius, hp: 1 }))
            : undefined,
          config.mode === 'tamLo',
        );
  const character = getCharacter(init.characterId, config.balance, config.mode);
  const tier: FighterTier = init.tier ?? 'human';
  const defaultMaxHp = defaultMaxHpOf(config, init.characterId, tier);
  const maxHp = init.maxHp ?? defaultMaxHp;
  const maxMp = init.maxMp ?? config.maxMp;
  const hp = Math.max(0, Math.min(maxHp, init.hp ?? maxHp));
  const mp = Math.max(0, Math.min(maxMp, init.mp ?? maxMp));

  return {
    id,
    teamId,
    name: init.name ?? `Fighter ${index + 1}`,
    x: pos.x,
    z: pos.z,
    facing: init.facing ?? spawn.facing,
    hp,
    maxHp,
    mp,
    maxMp,
    moveSpeed: init.moveSpeed ?? config.moveSpeed,
    characterId: character.id,
    tier,
    evadeChance: init.evadeChance ?? null,
    state: hp <= 0 ? 'dead' : 'idle',
    respawnTicks: 0,
    targetId: null,
    autoAttack: false,
    moveTarget: null,
    rememberedMove: null,
    chaseSkillId: null,
    cast: null,
    kepBank: null,
    queuedSkillId: null,
    queuedAim: null,
    cooldowns: {},
    hpPotions: config.hpPotionsPerRound,
    mpPotions: config.mpPotionsPerRound,
    hpPotionCd: 0,
    mpPotionCd: 0,
    autoPotionCd: 0,
    hitReactTicks: 0,
    stats: { kills: 0, deaths: 0, damage: 0, bestKep: 0, contribution: 0, assists: 0 },
    rootTicks: 0,
    poisonTicks: 0,
    storedBonus: 0,
    storedBonusTicks: 0,
    dodgeBuff: 0,
    combo: 0,
    comboTicks: 0,
    nhietDan: 0,
    nhietDanDecayTicks: 0,
    rageHits: 0,
    rageTicks: 0,
    tocKichTargetId: null,
    tocKichElapsedTicks: 0,
    tocKichGapTicks: 0,
    tocKichActive: false,
    suyNhuocTicks: 0,
    suyNhuocHpCut: 0,
    hoiXuanTicks: 0,
    hoiXuanZoneTicks: 0,
    bossBuffTicks: 0,
    kinhCongTicks: 0,
    docTan: DOC_TAN_START,
    docTanTicks: 0,
    docTanGapTicks: 0,
    docTanLastTargetId: null,
    tangHinhTicks: 0,
    clickLockId: null,
    cuongKhiAmount: 0,
    cuongKhiTicks: 0,
    longQuyenTicks: 0,
    longQuyenHpBonus: 0,
    cotTranOn: false,
    cotTranPulseCd: 0,
    cotTranDrainPhase: 0,
    bpLowHp: 0,
    bpHpHist: [],
    shield: maxShieldOf(config, character.id, tier),
    uatKhi: 0,
    tuKiem: 0,
    tuKiemAmt: 0,
    tuKiemTicks: 0,
    camDuocTicks: 0,
    phaKhiTicks: 0,
    phaTheTicks: 0,
    chienHonTicks: 0,
    noTamTicks: 0,
    tuLucTicks: 0,
    bleedTicks: 0,
    bleedDps: 0,
    bleedSrc: 0,
    anSat: 0,
    anSatTicks: 0,
    recallTicks: 0,
    visibleMask: config.mode === 'tamLo' ? 1 << teamId : 3,
    revealTicks: [0, 0],
    level: 1,
    xp: 0,
    inv: createFighterItems(config.mode === 'tamLo'),
    ...(config.mode === 'tamLo'
      ? { subSkills: createInitialSubSkillState(normalizeTamLoSubSkills(init.subSkills, character.id)) }
      : {}),
  };
}

/** 16s: clear every v2 timed effect (round reset / TLC respawn). Does not touch shield or Uất Khí. */
export function clearV2Effects(f: FighterState): void {
  f.tuKiem = 0;
  f.tuKiemAmt = 0;
  f.tuKiemTicks = 0;
  f.camDuocTicks = 0;
  f.phaKhiTicks = 0;
  f.phaTheTicks = 0;
  f.chienHonTicks = 0;
  f.noTamTicks = 0;
  f.tuLucTicks = 0;
  f.bleedTicks = 0;
  f.bleedDps = 0;
  f.bleedSrc = 0;
  f.anSat = 0;
  f.anSatTicks = 0;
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
  fighter.tocKichTargetId = null;
  fighter.tocKichElapsedTicks = 0;
  fighter.tocKichGapTicks = 0;
  fighter.tocKichActive = false;
  if (fighter.suyNhuocTicks > 0) {
    fighter.maxHp += fighter.suyNhuocHpCut;
  }
  fighter.suyNhuocTicks = 0;
  fighter.suyNhuocHpCut = 0;
  if (fighter.hoiXuanTicks > 0) {
    fighter.maxHp = Math.max(1, fighter.maxHp - hoiXuanBonusOf(config.balance));
  }
  fighter.hoiXuanTicks = 0;
  fighter.hoiXuanZoneTicks = 0;
  if (fighter.bossBuffTicks > 0) {
    fighter.maxHp = Math.max(1, fighter.maxHp - 100);
  }
  fighter.bossBuffTicks = 0;
  fighter.kinhCongTicks = 0;
  // 90a: docTan / docTanTicks persist across rounds and death/respawn (reset only on new match).
  fighter.docTanGapTicks = 0;
  fighter.docTanLastTargetId = null;
  fighter.tangHinhTicks = 0;
  fighter.clickLockId = null;
  fighter.cuongKhiAmount = 0;
  fighter.cuongKhiTicks = 0;
  if (fighter.longQuyenHpBonus > 0) {
    fighter.maxHp = Math.max(1, fighter.maxHp - fighter.longQuyenHpBonus);
  }
  fighter.longQuyenTicks = 0;
  fighter.longQuyenHpBonus = 0;
  fighter.cotTranOn = false;
  fighter.cotTranPulseCd = 0;
  fighter.cotTranDrainPhase = 0;
  fighter.bpLowHp = 0;
  fighter.bpHpHist = [];
  fighter.shield = maxShieldOf(config, fighter.characterId, fighter.tier);
  fighter.uatKhi = 0;
  clearV2Effects(fighter);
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
  fighter.queuedAim = null;
  fighter.cooldowns = {};
  fighter.hpPotions = config.hpPotionsPerRound;
  fighter.mpPotions = config.mpPotionsPerRound;
  fighter.hpPotionCd = 0;
  fighter.mpPotionCd = 0;
  fighter.autoPotionCd = 0;
  fighter.hitReactTicks = 0;
  fighter.recallTicks = 0;
  fighter.visibleMask = config.mode === 'tamLo' ? 1 << fighter.teamId : 3;
  fighter.revealTicks = [0, 0];
}

/** Find a fighter by numeric id (O(1) fast path when indexed sequentially). */
export function findFighter(world: World, id: number): FighterState | undefined {
  const direct = world.fighters[id];
  if (direct !== undefined && direct.id === id) {
    return direct;
  }
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (f.id === id) return f;
  }
  return undefined;
}

/** Find a fighter or TLC boss combat target by numeric id (legacy signature for game/AI callers). */
export function findCombatTarget(world: World, id: number): FighterState | BossState | undefined {
  return findFighter(world, id) ?? findBoss(world, id);
}

/** Find any combat target (fighter, boss, structure, or minion) by numeric id. */
export function findAnyCombatTarget(world: World, id: number): AnyCombatTarget | undefined {
  return (
    findFighter(world, id) ?? findBoss(world, id) ?? findStructure(world, id) ?? findMinion(world, id) ?? findMonster(world, id)
  );
}

/** True when a combat actor is alive and active in combat. */
export function isActorActive(actor: AnyCombatTarget): boolean {
  if (isBossActor(actor)) return isBossActive(actor);
  if (isStructureActor(actor)) return isStructureActive(actor);
  if (isMinionActor(actor)) return isMinionActive(actor);
  if (isMonsterActor(actor)) return isMonsterActive(actor);
  return isFighterActive(actor);
}

/** Extra body radius above standard TLC fighter radius for bosses and structures. */
export function bossExtraRadius(target: AnyCombatTarget): number {
  if (isBossActor(target) || isStructureActor(target) || isMonsterActor(target)) {
    return Math.max(0, target.radius - TLC_FIGHTER_RADIUS);
  }
  return 0;
}

/** Find nearest alive active attackable enemy (deterministic distance + id tie-break; skips invulnerable structures). */
export function findNearestEnemy(world: World, actor: FighterState): AnyCombatTarget | null {
  let best: AnyCombatTarget | null = null;
  let bestDist = Infinity;
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (f.id === actor.id || f.teamId === actor.teamId || !isFighterActive(f)) {
      continue;
    }
    if (!isActorVisibleToTeam(world, f, actor.teamId)) {
      continue;
    }
    const d = dist2d(f.x - actor.x, f.z - actor.z);
    if (d < bestDist - 1e-9 || (Math.abs(d - bestDist) <= 1e-9 && (!best || f.id < best.id))) {
      best = f;
      bestDist = d;
    }
  }
  for (let i = 0; i < world.bosses.length; i += 1) {
    const b = world.bosses[i]!;
    if (b.teamId === actor.teamId || !isBossActive(b)) {
      continue;
    }
    const d = Math.max(0, dist2d(b.x - actor.x, b.z - actor.z) - Math.max(0, b.radius - TLC_FIGHTER_RADIUS));
    if (d < bestDist - 1e-9 || (Math.abs(d - bestDist) <= 1e-9 && (!best || b.id < best.id))) {
      best = b;
      bestDist = d;
    }
  }
  for (let i = 0; i < world.minions.length; i += 1) {
    const m = world.minions[i]!;
    if (m.teamId === actor.teamId || !isMinionActive(m)) {
      continue;
    }
    if (!isActorVisibleToTeam(world, m, actor.teamId)) {
      continue;
    }
    const d = dist2d(m.x - actor.x, m.z - actor.z);
    if (d < bestDist - 1e-9 || (Math.abs(d - bestDist) <= 1e-9 && (!best || m.id < best.id))) {
      best = m;
      bestDist = d;
    }
  }
  for (let i = 0; i < world.structures.length; i += 1) {
    const s = world.structures[i]!;
    if (s.teamId === actor.teamId || !isStructureActive(s) || isStructureInvulnerable(world, s)) {
      continue;
    }
    const d = Math.max(0, dist2d(s.x - actor.x, s.z - actor.z) - Math.max(0, s.radius - TLC_FIGHTER_RADIUS));
    if (d < bestDist - 1e-9 || (Math.abs(d - bestDist) <= 1e-9 && (!best || s.id < best.id))) {
      best = s;
      bestDist = d;
    }
  }
  if (world.config.mode === 'tamLo' && bestDist > TAM_LO_AUTO_TARGET_RANGE) {
    return null;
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
  extraStructures?: readonly Pick<StructureState, 'x' | 'z' | 'radius' | 'hp'>[],
  tamLoTerrain = false,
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

  const rawX = dist <= maxStep ? clamped.x : startX + dx * (maxStep / dist);
  const rawZ = dist <= maxStep ? clamped.z : startZ + dz * (maxStep / dist);
  const walked = tamLoTerrain ? stepTamLoWalk(startX, startZ, rawX, rawZ) : { x: rawX, z: rawZ };
  const next = resolvePositionWithObstacles(
    walked.x,
    walked.z,
    arenaHalfSize,
    obstacles,
    startX,
    startZ,
    extraStructures,
    tamLoTerrain,
  );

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

/** Advance a fighter or boss toward a target coordinate inside generalized ArenaBounds with wall sliding. */
export function stepTowardsInBounds(
  fighter: { x: number; z: number; facing: number },
  targetX: number,
  targetZ: number,
  maxStep: number,
  bounds: ArenaBounds,
  obstacles: readonly ArenaObstacle[] = [],
  extraStructures?: readonly Pick<StructureState, 'x' | 'z' | 'radius' | 'hp'>[],
  tamLoTerrain = false,
): boolean {
  const startX = fighter.x;
  const startZ = fighter.z;
  const clamped = clampToArenaBounds(targetX, targetZ, bounds);
  const dx = clamped.x - startX;
  const dz = clamped.z - startZ;
  const dist = dist2d(dx, dz);

  if (dist <= 1e-9) {
    return true;
  }

  const stepBudget = Math.min(dist, maxStep);
  const desiredX = dist <= maxStep ? clamped.x : startX + dx * (maxStep / dist);
  const desiredZ = dist <= maxStep ? clamped.z : startZ + dz * (maxStep / dist);

  const hit = traceSegmentInBounds(startX, startZ, desiredX, desiredZ, bounds);
  let curX = hit.x;
  let curZ = hit.z;

  // Slide along walls/boundaries using any remaining step budget.
  if (hit.t < 1 - 1e-9) {
    const used = dist2d(curX - startX, curZ - startZ);
    const remBudget = Math.max(0, stepBudget - used);
    if (remBudget > 1e-7) {
      const remDx = clamped.x - curX;
      if (Math.abs(remDx) > 1e-7) {
        const sx = Math.sign(remDx) * Math.min(remBudget, Math.abs(remDx));
        const slideX = traceSegmentInBounds(curX, curZ, curX + sx, curZ, bounds);
        curX = slideX.x;
        curZ = slideX.z;
      }
      const used2 = dist2d(curX - startX, curZ - startZ);
      const remBudget2 = Math.max(0, stepBudget - used2);
      const remDz = clamped.z - curZ;
      if (remBudget2 > 1e-7 && Math.abs(remDz) > 1e-7) {
        const sz = Math.sign(remDz) * Math.min(remBudget2, Math.abs(remDz));
        const slideZ = traceSegmentInBounds(curX, curZ, curX, curZ + sz, bounds);
        curX = slideZ.x;
        curZ = slideZ.z;
      }
    }
  }

  if (tamLoTerrain) {
    const walked = stepTamLoWalk(startX, startZ, curX, curZ);
    curX = walked.x;
    curZ = walked.z;
  }

  const hasExtra = extraStructures !== undefined && extraStructures.length > 0;
  const next =
    obstacles.length > 0 || hasExtra
      ? resolvePositionInBounds(curX, curZ, bounds, obstacles, startX, startZ, extraStructures, tamLoTerrain)
      : { x: curX, z: curZ };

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
