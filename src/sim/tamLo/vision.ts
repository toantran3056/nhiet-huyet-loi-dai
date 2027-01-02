import type { FighterState, MinionState, MonsterState, TeamId, World } from '../types';
import {
  TAM_LO_BUSHES,
  TAM_LO_FOUNTAIN_VISION_RADIUS,
  TAM_LO_FOUNTAINS,
  TAM_LO_HERO_VISION_RADIUS,
  TAM_LO_MINION_VISION_RADIUS,
  TAM_LO_NEXUS_VISION_RADIUS,
  TAM_LO_REVEAL_TICKS,
  TAM_LO_TOWER_VISION_RADIUS,
} from './mapConfig';
import { BUFF_EYE_RADIUS, JUNGLE_CAMP_I1, JUNGLE_CAMP_I2, TAM_LO_JUNGLE_CAMPS } from './jungle';
import { findMinion } from './tamLo';
import { TAM_LO_WARD_TARGET_BASE, TAM_LO_WARD_VISION_RADIUS } from './items';

export type TamLoVisionUnit = FighterState | MinionState;

/** Radius-squared tolerance for deterministic center-to-center distance checks. */
const VISION_EPS = 1e-9;

function isUnitActive(u: TamLoVisionUnit): boolean {
  if ('minionKind' in u) {
    return u.hp > 0;
  }
  return u.hp > 0 && u.state !== 'dead' && u.state !== 'respawnHidden';
}

function isStructureAlive(s: World['structures'][number]): boolean {
  return s.hp > 0;
}

/** 1 m cells a bush may reach into (with a margin): everywhere else is open ground without testing any circle. */
const BUSH_NEAR_HALF = 80;
const BUSH_NEAR_SIZE = BUSH_NEAR_HALF * 2;
const BUSH_NEAR = new Uint8Array(BUSH_NEAR_SIZE * BUSH_NEAR_SIZE);
for (const bush of TAM_LO_BUSHES) {
  for (const c of bush.circles) {
    const reach = c.r + 1.5;
    for (let iz = 0; iz < BUSH_NEAR_SIZE; iz += 1) {
      const cz = iz - BUSH_NEAR_HALF + 0.5;
      if (Math.abs(cz - c.z) > reach) continue;
      for (let ix = 0; ix < BUSH_NEAR_SIZE; ix += 1) {
        if (Math.abs(ix - BUSH_NEAR_HALF + 0.5 - c.x) <= reach) BUSH_NEAR[iz * BUSH_NEAR_SIZE + ix] = 1;
      }
    }
  }
}

/**
 * Return the stealth bush index (0..TAM_LO_BUSHES.length-1) containing `(x, z)`, or `-1` if open ground.
 * Multi-circle bushes treat the union of their circles as one bush.
 */
export function getTamLoBushIndex(x: number, z: number): number {
  if (x >= -BUSH_NEAR_HALF && x < BUSH_NEAR_HALF && z >= -BUSH_NEAR_HALF && z < BUSH_NEAR_HALF) {
    if (BUSH_NEAR[((z + BUSH_NEAR_HALF) | 0) * BUSH_NEAR_SIZE + ((x + BUSH_NEAR_HALF) | 0)] === 0) return -1;
  }
  for (let bi = 0; bi < TAM_LO_BUSHES.length; bi += 1) {
    const circles = TAM_LO_BUSHES[bi]!.circles;
    for (let ci = 0; ci < circles.length; ci += 1) {
      const c = circles[ci]!;
      const dx = x - c.x;
      const dz = z - c.z;
      if (dx * dx + dz * dz <= c.r * c.r + VISION_EPS) {
        return bi;
      }
    }
  }
  return -1;
}

/**
 * 99: a spectator's view of the world (see `createFullSightView`): fog, bushes and stealth hide nothing. Only rendering code holds
 * such a view; the sim always works on the real world, where this is false.
 */
export function isFullSightView(world: object): boolean {
  return (world as { readonly fullSight?: boolean }).fullSight === true;
}

/**
 * 90a: True when `actor` is an active fighter currently in F4 Tàng Hình stealth hidden from `viewerTeam`.
 * Works in all 3 modes (loiDai, theLucChien, tamLo). Allies and `phase === 'matchEnd'` always see the fighter.
 */
export function isStealthedFrom(
  world: { readonly phase?: World['phase'] },
  actor: object,
  viewerTeam: TeamId,
): boolean {
  if (world.phase === 'matchEnd' || isFullSightView(world)) return false;
  if (!('tangHinhTicks' in actor)) return false;
  const f = actor as Pick<FighterState, 'teamId' | 'tangHinhTicks' | 'hp' | 'state'>;
  if (f.teamId === viewerTeam) return false;
  return f.tangHinhTicks > 0 && f.hp > 0 && f.state !== 'dead' && f.state !== 'respawnHidden';
}

/** Returns true if `actor` is visible to `teamId` under current sim state (structures / matchEnd always visible; stealth works in all modes). */
export function isActorVisibleToTeam(
  world: { readonly config?: { readonly mode?: World['config']['mode'] }; readonly phase?: World['phase'] },
  actor: { readonly visibleMask?: number } & object,
  teamId: TeamId,
): boolean {
  if (world.phase === 'matchEnd' || isFullSightView(world)) return true; // 81: full-map vision when match ends
  if (isStealthedFrom(world, actor, teamId)) return false;
  if (world.config?.mode !== 'tamLo') return true;
  if ('structureKind' in actor) return true;
  // 27: jungle monsters follow the fog through their own `visibleMask` (see computeTamLoMonsterVisibleMask).
  const mask = (actor as { readonly visibleMask?: number }).visibleMask ?? 3;
  return (mask & (1 << teamId)) !== 0;
}

/** Reveal `actor` to `viewerTeam` for `ticks` (default 1.5s real = 72 ticks) and immediately update its visibility bit unless stealthed. */
export function revealActorToTeam(
  world: Pick<World, 'config' | 'phase'>,
  actor: TamLoVisionUnit,
  viewerTeam: TeamId,
  ticks: number = TAM_LO_REVEAL_TICKS,
): void {
  if (world.config.mode !== 'tamLo') return;
  const rt = (actor.revealTicks ??= [0, 0]);
  if (ticks > rt[viewerTeam]) {
    rt[viewerTeam] = ticks;
  }
  if (isUnitActive(actor) && !isStealthedFrom(world, actor, viewerTeam)) {
    actor.visibleMask = (actor.visibleMask ?? (1 << actor.teamId)) | (1 << viewerTeam);
  }
}

function hasTeamTowerTargetingActor(world: Pick<World, 'structures'>, viewerTeam: TeamId, actorId: number): boolean {
  for (let i = 0; i < world.structures.length; i += 1) {
    const s = world.structures[i]!;
    if (s.teamId === viewerTeam && s.hp > 0 && s.targetId === actorId) {
      return true;
    }
  }
  return false;
}

function teamHasUnitInBush(
  world: Pick<World, 'fighters' | 'minions' | 'tamLo' | 'bigArrows'>,
  viewerTeam: TeamId,
  bushIndex: number,
): boolean {
  // 24a: a Mắt canh planted inside the bush counts as a unit of its team standing there.
  const wards = world.tamLo?.wards;
  if (wards) {
    for (let i = 0; i < wards.length; i += 1) {
      const w = wards[i]!;
      if (w.teamId === viewerTeam && getTamLoBushIndex(w.x, w.z) === bushIndex) return true;
    }
  }
  // 93a: a flying giant arrow grants bush vision like a hero standing at its coordinates.
  for (let i = 0; i < world.bigArrows.length; i += 1) {
    const a = world.bigArrows[i]!;
    if (a.teamId === viewerTeam && getTamLoBushIndex(a.x, a.z) === bushIndex) return true;
  }
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (f.teamId === viewerTeam && isUnitActive(f) && getTamLoBushIndex(f.x, f.z) === bushIndex) {
      return true;
    }
  }
  for (let i = 0; i < world.minions.length; i += 1) {
    const m = world.minions[i]!;
    if (m.teamId === viewerTeam && m.hp > 0 && getTamLoBushIndex(m.x, m.z) === bushIndex) {
      return true;
    }
  }
  return false;
}

function isPointInTeamOpenVision(world: World, x: number, z: number, viewerTeam: TeamId): boolean {
  // 23b Mắt soi sáng: the team sees the river within 18m of a Dã miêu camp it lit (any team hero holds the timer).
  let eye1 = false;
  let eye2 = false;
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (f.teamId !== viewerTeam) continue;
    if (f.inv.eye1 > 0) eye1 = true;
    if (f.inv.eye2 > 0) eye2 = true;
  }
  if (eye1 || eye2) {
    const r2 = BUFF_EYE_RADIUS * BUFF_EYE_RADIUS + VISION_EPS;
    for (const [lit, idx] of [
      [eye1, JUNGLE_CAMP_I1],
      [eye2, JUNGLE_CAMP_I2],
    ] as const) {
      if (!lit) continue;
      const c = TAM_LO_JUNGLE_CAMPS[idx]!;
      if ((x - c.x) * (x - c.x) + (z - c.z) * (z - c.z) <= r2) return true;
    }
  }
  const fnt = TAM_LO_FOUNTAINS[viewerTeam];
  {
    const dx = x - fnt.x;
    const dz = z - fnt.z;
    const r = TAM_LO_FOUNTAIN_VISION_RADIUS;
    if (dx * dx + dz * dz <= r * r + VISION_EPS) return true;
  }
  // 93a: flying giant arrows grant hero vision radius around their coordinates.
  for (let i = 0; i < world.bigArrows.length; i += 1) {
    const a = world.bigArrows[i]!;
    if (a.teamId !== viewerTeam) continue;
    const dx = x - a.x;
    const dz = z - a.z;
    const r = TAM_LO_HERO_VISION_RADIUS;
    if (dx * dx + dz * dz <= r * r + VISION_EPS) return true;
  }
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (f.teamId !== viewerTeam || !isUnitActive(f)) continue;
    const dx = x - f.x;
    const dz = z - f.z;
    const r = TAM_LO_HERO_VISION_RADIUS;
    if (dx * dx + dz * dz <= r * r + VISION_EPS) return true;
  }
  for (let i = 0; i < world.minions.length; i += 1) {
    const m = world.minions[i]!;
    if (m.teamId !== viewerTeam || m.hp <= 0) continue;
    const dx = x - m.x;
    const dz = z - m.z;
    const r = TAM_LO_MINION_VISION_RADIUS;
    if (dx * dx + dz * dz <= r * r + VISION_EPS) return true;
  }
  // 24a Mắt canh: 8m of open vision around each of the team's wards (no line-of-sight check, like heroes).
  const wards = world.tamLo?.wards;
  if (wards) {
    const r2 = TAM_LO_WARD_VISION_RADIUS * TAM_LO_WARD_VISION_RADIUS + VISION_EPS;
    for (let i = 0; i < wards.length; i += 1) {
      const w = wards[i]!;
      if (w.teamId !== viewerTeam) continue;
      if ((x - w.x) * (x - w.x) + (z - w.z) * (z - w.z) <= r2) return true;
    }
  }
  for (let i = 0; i < world.structures.length; i += 1) {
    const s = world.structures[i]!;
    if (s.teamId !== viewerTeam || !isStructureAlive(s)) continue;
    const dx = x - s.x;
    const dz = z - s.z;
    const r = s.structureKind === 'nexus' ? TAM_LO_NEXUS_VISION_RADIUS : TAM_LO_TOWER_VISION_RADIUS;
    if (dx * dx + dz * dz <= r * r + VISION_EPS) return true;
  }
  return false;
}

/**
 * 16ap display visibility of a bare world POINT for `viewerTeam` (render-only, never feeds the sim): used to gate travelling
 * projectiles and ground-target effects. Same rules as units: a point in a bush is visible only if the team has a unit in that
 * same bush, otherwise it must lie inside the team's open vision (fountain / hero / minion / structure radii). Non-tamLo: always true.
 */
export function isTamLoPointVisibleToTeam(world: World, x: number, z: number, viewerTeam: TeamId): boolean {
  if (world.config.mode !== 'tamLo' || world.phase === 'matchEnd' || isFullSightView(world)) return true;
  const bushIdx = getTamLoBushIndex(x, z);
  return bushIdx >= 0 ? teamHasUnitInBush(world, viewerTeam, bushIdx) : isPointInTeamOpenVision(world, x, z, viewerTeam);
}

/**
 * 90a: True when fighter `f` would be visible to `viewerTeam` ignoring stealth (used to ensure click-locking a
 * stealthed ninja cannot pierce Tam Lộ fog-of-war or bushes).
 */
export function isActorVisibleWithoutStealth(world: World, f: FighterState, viewerTeam: TeamId): boolean {
  if (world.phase === 'matchEnd' || f.teamId === viewerTeam || isFullSightView(world)) return true;
  if (!isUnitActive(f)) return false;
  if (world.config.mode !== 'tamLo') return true;
  if ((f.revealTicks?.[viewerTeam] ?? 0) > 0 || hasTeamTowerTargetingActor(world, viewerTeam, f.id)) return true;
  const bushIdx = getTamLoBushIndex(f.x, f.z);
  return bushIdx >= 0
    ? teamHasUnitInBush(world, viewerTeam, bushIdx)
    : isPointInTeamOpenVision(world, f.x, f.z, viewerTeam);
}

/**
 * 90a: True when `fighter` can currently see/keep-locked `target` (team vision OR this fighter's own click-lock on a
 * stealthed ninja that is still inside normal vision).
 */
export function isTargetVisibleToFighter(
  world: World,
  fighter: Pick<FighterState, 'teamId' | 'clickLockId'>,
  target: { readonly id: number; readonly teamId: number; readonly visibleMask?: number } & object,
): boolean {
  if (isActorVisibleToTeam(world, target, fighter.teamId)) return true;
  if (
    fighter.clickLockId !== null &&
    target.id === fighter.clickLockId &&
    'tangHinhTicks' in target &&
    isStealthedFrom(world, target, fighter.teamId) &&
    isActorVisibleWithoutStealth(world, target as FighterState, fighter.teamId)
  ) {
    return true;
  }
  return false;
}

/**
 * 16ak display visibility of a FIGHTER body for `viewerTeam` (render-only, never feeds the sim).
 * Alive fighters use the deterministic `visibleMask` (90a: stealth overrides in all modes). A dead (lying) enemy keeps no mask
 * (the sim clears it), so its corpse is shown while its position is inside the viewer team's vision.
 */
export function isTamLoFighterBodyVisibleToTeam(world: World, f: FighterState, viewerTeam: TeamId): boolean {
  if (world.phase === 'matchEnd' || f.teamId === viewerTeam || isFullSightView(world)) return true;
  if (isStealthedFrom(world, f, viewerTeam)) return false;
  if (world.config.mode !== 'tamLo') return true;
  if (isUnitActive(f)) return ((f.visibleMask ?? 3) & (1 << viewerTeam)) !== 0;
  const bushIdx = getTamLoBushIndex(f.x, f.z);
  return bushIdx >= 0 ? teamHasUnitInBush(world, viewerTeam, bushIdx) : isPointInTeamOpenVision(world, f.x, f.z, viewerTeam);
}

/**
 * Refresh visibility of a single unit (`fighter` or `minion`) to `viewerTeam` immediately
 * (used on spawn/respawn, reveal expiry, stealth change, or tower target release without waiting up to 14 ticks).
 */
export function refreshTamLoActorVisibilityForTeam(
  world: World,
  actor: TamLoVisionUnit,
  viewerTeam: TeamId,
): void {
  if (world.config.mode !== 'tamLo') return;
  const bit = 1 << viewerTeam;
  const curMask = actor.visibleMask ?? (1 << actor.teamId);
  if (actor.teamId === viewerTeam) {
    actor.visibleMask = curMask | bit;
    return;
  }
  if (!isUnitActive(actor) || isStealthedFrom(world, actor, viewerTeam)) {
    actor.visibleMask = curMask & ~bit;
    return;
  }
  const revTicks = actor.revealTicks?.[viewerTeam] ?? 0;
  if (revTicks > 0 || hasTeamTowerTargetingActor(world, viewerTeam, actor.id)) {
    actor.visibleMask = curMask | bit;
    return;
  }
  const bushIdx = getTamLoBushIndex(actor.x, actor.z);
  const seen =
    bushIdx >= 0
      ? teamHasUnitInBush(world, viewerTeam, bushIdx)
      : isPointInTeamOpenVision(world, actor.x, actor.z, viewerTeam);
  actor.visibleMask = seen ? (curMask | bit) : (curMask & ~bit);
}

/** Precomputed per-team bush occupancy flags (bitmask across teams: bit 0 = team 0, bit 1 = team 1). */
function computeBushOccupancy(world: World): Uint8Array {
  const occupied = new Uint8Array(TAM_LO_BUSHES.length);
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (!isUnitActive(f)) continue;
    const bi = getTamLoBushIndex(f.x, f.z);
    if (bi >= 0) occupied[bi] = occupied[bi]! | (1 << f.teamId);
  }
  for (let i = 0; i < world.minions.length; i += 1) {
    const m = world.minions[i]!;
    if (m.hp <= 0) continue;
    const bi = getTamLoBushIndex(m.x, m.z);
    if (bi >= 0) occupied[bi] = occupied[bi]! | (1 << m.teamId);
  }
  const wards = world.tamLo?.wards;
  if (wards) {
    for (let i = 0; i < wards.length; i += 1) {
      const w = wards[i]!;
      const bi = getTamLoBushIndex(w.x, w.z);
      if (bi >= 0) occupied[bi] = occupied[bi]! | (1 << w.teamId);
    }
  }
  for (let i = 0; i < world.bigArrows.length; i += 1) {
    const a = world.bigArrows[i]!;
    const bi = getTamLoBushIndex(a.x, a.z);
    if (bi >= 0) occupied[bi] = occupied[bi]! | (1 << a.teamId);
  }
  return occupied;
}

/** 27: true while monster `m` is swinging at (locked on) an active hero of `team`. */
function isMonsterFightingTeamHero(world: Pick<World, 'fighters'>, m: MonsterState, team: TeamId): boolean {
  if (m.targetId === null) return false;
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (f.id === m.targetId) return f.teamId === team && isUnitActive(f);
  }
  return false;
}

/**
 * 27 fog for a jungle monster, computed from the current state (no cache): `team` sees it when it stands in a bush the
 * team has a unit / ward in, or (outside bushes) inside the team's open vision (wards and the Dã miêu eye included), or
 * while it is attacking one of the team's heroes. Dead monsters are seen by nobody. Non-tamLo: always true.
 */
export function isTamLoMonsterVisibleNow(world: World, m: MonsterState, team: TeamId, bushOccupied?: Uint8Array): boolean {
  if (world.config.mode !== 'tamLo') return true;
  if (m.hp <= 0) return false;
  if (isMonsterFightingTeamHero(world, m, team)) return true;
  const bi = getTamLoBushIndex(m.x, m.z);
  if (bi >= 0) {
    return bushOccupied ? (bushOccupied[bi]! & (1 << team)) !== 0 : teamHasUnitInBush(world, team, bi);
  }
  return isPointInTeamOpenVision(world, m.x, m.z, team);
}

/** 27: the sim visibility mask of monster `m` (bit per team), from {@link isTamLoMonsterVisibleNow}. */
export function computeTamLoMonsterVisibleMask(world: World, m: MonsterState, bushOccupied?: Uint8Array): number {
  if (world.config.mode !== 'tamLo') return 3;
  return (isTamLoMonsterVisibleNow(world, m, 0, bushOccupied) ? 1 : 0) | (isTamLoMonsterVisibleNow(world, m, 1, bushOccupied) ? 2 : 0);
}

/**
 * Deterministically recompute `visibleMask` for all Tam Lộ fighters and minions (27: and jungle monsters).
 * Runs at tick 0 and every `TAM_LO_VISION_INTERVAL_TICKS` (15 ticks = 0.25s).
 */
export function recomputeTamLoVision(world: World): void {
  if (world.config.mode !== 'tamLo') return;

  const bushOccupied = computeBushOccupancy(world);
  const towerTargets0 = new Set<number>();
  const towerTargets1 = new Set<number>();
  for (let i = 0; i < world.structures.length; i += 1) {
    const s = world.structures[i]!;
    if (s.hp > 0 && s.targetId !== null) {
      if (s.teamId === 0) towerTargets0.add(s.targetId);
      else towerTargets1.add(s.targetId);
    }
  }

  const updateUnit = (u: TamLoVisionUnit): void => {
    const ownBit = 1 << u.teamId;
    const enemyTeam: TeamId = u.teamId === 0 ? 1 : 0;
    const enemyBit = 1 << enemyTeam;
    if (!isUnitActive(u) || isStealthedFrom(world, u, enemyTeam)) {
      u.visibleMask = ownBit;
      return;
    }
    const towerTargets = enemyTeam === 0 ? towerTargets0 : towerTargets1;
    let enemySeen = (u.revealTicks?.[enemyTeam] ?? 0) > 0 || towerTargets.has(u.id);
    if (!enemySeen) {
      const bi = getTamLoBushIndex(u.x, u.z);
      if (bi >= 0) {
        enemySeen = (bushOccupied[bi]! & enemyBit) !== 0;
      } else {
        enemySeen = isPointInTeamOpenVision(world, u.x, u.z, enemyTeam);
      }
    }
    u.visibleMask = ownBit | (enemySeen ? enemyBit : 0);
  };

  for (let i = 0; i < world.fighters.length; i += 1) {
    updateUnit(world.fighters[i]!);
  }
  for (let i = 0; i < world.minions.length; i += 1) {
    updateUnit(world.minions[i]!);
  }
  const monsters = world.tamLo?.monsters;
  if (monsters) {
    for (let i = 0; i < monsters.length; i += 1) {
      const m = monsters[i]!;
      m.visibleMask = computeTamLoMonsterVisibleMask(world, m, bushOccupied);
    }
  }
}

/** Clear fighter & minion targets that are no longer visible to the attacker's team (stops chasing/auto-attacking). */
export function clearInvisibleTamLoTargets(world: World): void {
  if (world.config.mode !== 'tamLo') return;

  const findUnitOrStruct = (id: number): { readonly id: number; readonly teamId: number; readonly visibleMask?: number } | undefined => {
    for (let i = 0; i < world.fighters.length; i += 1) {
      if (world.fighters[i]!.id === id) return world.fighters[i]!;
    }
    const minion = findMinion(world, id);
    if (minion) return minion;
    for (let i = 0; i < world.structures.length; i += 1) {
      if (world.structures[i]!.id === id) return world.structures[i]!;
    }
    const monsters = world.tamLo?.monsters;
    if (monsters) {
      for (let i = 0; i < monsters.length; i += 1) {
        if (monsters[i]!.id === id) return monsters[i]!;
      }
    }
    return undefined;
  };

  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (f.targetId === null || !isUnitActive(f)) continue;
    if (f.targetId >= TAM_LO_WARD_TARGET_BASE && f.targetId < TAM_LO_WARD_TARGET_BASE + 100000) {
      // 26a: a targeted enemy ward stays locked only while it lives and the hero's team sees it.
      const wid = f.targetId - TAM_LO_WARD_TARGET_BASE;
      const w = world.tamLo?.wards.find((o) => o.id === wid && o.hp > 0);
      if (!w || w.teamId === f.teamId || !isTamLoPointVisibleToTeam(world, w.x, w.z, f.teamId)) {
        f.targetId = null;
        f.autoAttack = false;
        f.queuedSkillId = null;
        if (f.state === 'chase') {
          f.chaseSkillId = null;
          f.state = 'idle';
        }
      }
      continue;
    }
    const t = findUnitOrStruct(f.targetId);
    if (f.clickLockId !== null && (f.targetId !== f.clickLockId || !t || !('tangHinhTicks' in t) || !isStealthedFrom(world, t, f.teamId))) {
      f.clickLockId = null;
    }
    if (!t || (t.teamId !== f.teamId && !isTargetVisibleToFighter(world, f, t))) {
      f.targetId = null;
      f.clickLockId = null;
      f.autoAttack = false;
      f.queuedSkillId = null;
      if (f.state === 'chase') {
        f.chaseSkillId = null;
        f.state = 'idle';
      }
    }
  }

  for (let i = 0; i < world.minions.length; i += 1) {
    const m = world.minions[i]!;
    if (m.targetId === null || m.hp <= 0) continue;
    const t = findUnitOrStruct(m.targetId);
    if (!t || (t.teamId !== m.teamId && !isActorVisibleToTeam(world, t, m.teamId))) {
      m.targetId = null;
    }
  }
}

/** Advance 1.5s damage reveal timers on Tam Lộ fighters and minions, refreshing visibility on exact expiry. */
export function stepTamLoVisionTimers(world: World): void {
  if (world.config.mode !== 'tamLo' || world.phase !== 'fighting') return;

  const tickUnit = (u: TamLoVisionUnit): void => {
    const rt = u.revealTicks;
    if (!rt) return;
    for (const teamId of [0, 1] as const) {
      if (rt[teamId] > 0) {
        rt[teamId] -= 1;
        if (rt[teamId] === 0) {
          refreshTamLoActorVisibilityForTeam(world, u, teamId);
        }
      }
    }
  };

  for (let i = 0; i < world.fighters.length; i += 1) {
    tickUnit(world.fighters[i]!);
  }
  for (let i = 0; i < world.minions.length; i += 1) {
    tickUnit(world.minions[i]!);
  }
}
