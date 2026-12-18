import { isFighterActive } from '../entity';
import type { FighterState, TamLoWardState, World } from '../types';
import { TAM_LO_WARD_MAX_ACTIVE, TAM_LO_WARD_PLACE_RANGE, TAM_LO_WARD_TICKS } from './items';
import { TAM_LO_STRUCTURES } from './mapConfig';
import { isTamLoWalkableAt } from './mapGrid';

/**
 * 24a Mắt canh (vision ward). Pure + deterministic.
 * - Planted with the 'placeWard' command at a 0.1m-grid point within 7m of the hero on walkable ground (dirt / grass /
 *   bush / river / plaza; never rock, tree, base wall or a structure body).
 * - Lives 45s real (`expireTick` = plant tick + 45 * 48); at most 2 per player on the ground (a 3rd removes the oldest).
 * - Gives its team 8m of open vision; inside a bush it also reveals enemies in that same bush (see vision.ts).
 */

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
  return { id: w.id, teamId: w.teamId, ownerId: w.ownerId, x: w.x, z: w.z, expireTick: w.expireTick };
}
