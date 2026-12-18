import { isFighterActive } from '../entity';
import type { FighterState, SimEvent, TamLoWardState, TeamId, World } from '../types';
import { TAM_LO_WARD_MAX_ACTIVE, TAM_LO_WARD_PLACE_RANGE, TAM_LO_WARD_TARGET_BASE, TAM_LO_WARD_TICKS } from './items';

export { TAM_LO_WARD_TARGET_BASE };
import { TAM_LO_STRUCTURES } from './mapConfig';
import { isTamLoWalkableAt } from './mapGrid';
import { isTamLoPointVisibleToTeam } from './vision';

/**
 * 24a Mắt canh (vision ward). Pure + deterministic.
 * - Planted with the 'placeWard' command at a 0.1m-grid point within 7m of the hero on walkable ground (dirt / grass /
 *   bush / river / plaza; never rock, tree, base wall or a structure body).
 * - Lives 45s real (`expireTick` = plant tick + 45 * 48); at most 2 per player on the ground (a 3rd removes the oldest).
 * - Gives its team 8m of open vision; inside a bush it also reveals enemies in that same bush (see vision.ts).
 * - 26a: 3 HP. Each enemy HERO basic attack / damaging skill aimed at it = 1 hit (damage ignored). Minions, towers and
 *   monsters never target wards. An enemy can only target a ward it can see (the ward's point is in its team's vision).
 *   Heroes target a ward through the normal 'target' command with `tamLoWardTargetId(ward)`. Killing it pays 15 gold.
 */

/** 26a: hits a ward takes before breaking. */
export const TAM_LO_WARD_HP = 3;
/** 26a: gold for the hero that lands the breaking hit. */
export const TAM_LO_WARD_KILL_GOLD = 15;
const TAM_LO_WARD_TARGET_END = 900000;
/** 26a: ward body radius (added to the attack range like a body edge). */
export const TAM_LO_WARD_RADIUS = 0.3;

export function tamLoWardTargetId(w: Pick<TamLoWardState, 'id'>): number {
  return TAM_LO_WARD_TARGET_BASE + w.id;
}

export function isTamLoWardTargetId(id: number | null | undefined): boolean {
  return typeof id === 'number' && id >= TAM_LO_WARD_TARGET_BASE && id < TAM_LO_WARD_TARGET_END;
}

/** Living ward with that target id (null when gone or not a ward id). */
export function findTamLoWardByTargetId(world: Pick<World, 'tamLo'>, targetId: number | null | undefined): TamLoWardState | null {
  if (!isTamLoWardTargetId(targetId) || !world.tamLo) return null;
  const id = (targetId as number) - TAM_LO_WARD_TARGET_BASE;
  for (const w of world.tamLo.wards) if (w.id === id && w.hp > 0) return w;
  return null;
}

/** True when `team` sees the ward: its own ward, or the ward's point is in the team's vision (bush rule included). */
export function isTamLoWardVisibleToTeam(world: World, w: TamLoWardState, team: TeamId): boolean {
  if (w.teamId === team) return true;
  return isTamLoPointVisibleToTeam(world, w.x, w.z, team);
}

/** A ward `attacker` (hero) may attack right now: enemy, alive, seen by the attacker's team. */
export function canTamLoHeroTargetWard(world: World, attacker: FighterState, w: TamLoWardState | null): w is TamLoWardState {
  return w !== null && w.hp > 0 && w.teamId !== attacker.teamId && isTamLoWardVisibleToTeam(world, w, attacker.teamId);
}

/**
 * One hit on a ward by an enemy hero (any damage = 1). On 0 HP the ward is removed, the hero gets 15 gold ('ward' gold
 * event) and a 'wardKill' proc event is emitted (kill-feed / break effect).
 */
export function hitTamLoWard(world: World, attacker: FighterState, w: TamLoWardState, events: SimEvent[]): void {
  const tl = world.tamLo;
  if (!tl || w.hp <= 0 || w.teamId === attacker.teamId) return;
  w.hp -= 1;
  events.push({ type: 'proc', tick: world.tick, actor: attacker.id, procId: 'wardHit', targetId: tamLoWardTargetId(w), dmg: 1 });
  if (w.hp > 0) return;
  tl.wards = tl.wards.filter((o) => o !== w);
  attacker.inv.gold += TAM_LO_WARD_KILL_GOLD;
  attacker.inv.goldEarned += TAM_LO_WARD_KILL_GOLD;
  events.push({ type: 'gold', tick: world.tick, actor: attacker.id, amount: TAM_LO_WARD_KILL_GOLD, reason: 'ward', x: w.x, z: w.z });
  events.push({ type: 'proc', tick: world.tick, actor: attacker.id, procId: 'wardKill', targetId: w.ownerId });
}

/** Extra clearance around a structure body (tower / Tổng đàn / nhà lính) where a ward may not stand. */
const WARD_STRUCTURE_PAD = 0.3;
const EPS = 1e-9;

/** Commands carry ward points on a 0.1m grid. */
export function quantizeWardCoord(v: number): number {
  const r = Math.round(v * 10) / 10;
  return r === 0 ? 0 : r;
}

/** Ground at (x, z) accepts a ward: walkable cell class and not inside any structure footprint (alive or rubble). */
export function isTamLoWardGroundOk(x: number, z: number): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  if (!isTamLoWalkableAt(x, z)) return false;
  for (const s of TAM_LO_STRUCTURES) {
    const r = s.radius + WARD_STRUCTURE_PAD;
    if ((x - s.x) * (x - s.x) + (z - s.z) * (z - s.z) <= r * r) return false;
  }
  return true;
}

/** True when `f` (at its current position) may plant a ward at (x, z): range + ground only (not the carried count). */
export function isTamLoWardSpotValid(f: Pick<FighterState, 'x' | 'z'>, x: number, z: number): boolean {
  const dx = x - f.x;
  const dz = z - f.z;
  if (dx * dx + dz * dz > TAM_LO_WARD_PLACE_RANGE * TAM_LO_WARD_PLACE_RANGE + EPS) return false;
  return isTamLoWardGroundOk(x, z);
}

/** 'placeWard' command: re-validates everything, spends one carried ward and plants it. */
export function handlePlaceWardCommand(world: World, f: FighterState, x: number, z: number): void {
  const tl = world.tamLo;
  if (world.config.mode !== 'tamLo' || !tl || world.phase !== 'fighting' || !isFighterActive(f)) return;
  if (f.inv.wards <= 0) return;
  const qx = quantizeWardCoord(x);
  const qz = quantizeWardCoord(z);
  if (!isTamLoWardSpotValid(f, qx, qz)) return;
  f.inv.wards -= 1;
  let mine = 0;
  for (const w of tl.wards) if (w.ownerId === f.id) mine += 1;
  if (mine >= TAM_LO_WARD_MAX_ACTIVE) {
    // Wards are kept in plant order, so the first one of this owner is the oldest.
    const oldest = tl.wards.findIndex((w) => w.ownerId === f.id);
    if (oldest >= 0) tl.wards.splice(oldest, 1);
  }
  const ward: TamLoWardState = {
    id: tl.nextWardId,
    teamId: f.teamId,
    ownerId: f.id,
    x: qx,
    z: qz,
    expireTick: world.tick + TAM_LO_WARD_TICKS,
    hp: TAM_LO_WARD_HP,
  };
  tl.nextWardId += 1;
  tl.wards.push(ward);
}

/** Remove expired wards (runs once per fighting tick). */
export function stepTamLoWards(world: World): void {
  const tl = world.tamLo;
  if (!tl || tl.wards.length === 0) return;
  if (tl.wards.some((w) => w.expireTick <= world.tick)) {
    tl.wards = tl.wards.filter((w) => w.expireTick > world.tick);
  }
}

export function cloneTamLoWard(w: TamLoWardState): TamLoWardState {
  return { id: w.id, teamId: w.teamId, ownerId: w.ownerId, x: w.x, z: w.z, expireTick: w.expireTick, hp: w.hp };
}
