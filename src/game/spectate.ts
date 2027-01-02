import type { World } from '../sim/types';

/** Viewer id of a spectator: no fighter has it, so nothing on screen is "mine". */
export const SPECTATOR_VIEWER_ID = -1;

/**
 * 99: what a spectator sees: a live view over `world` (reads go through to it) that lifts fog, bushes and stealth.
 * Only rendering and HUD get this view. The sim and the bots keep the real world, so the match itself is unchanged.
 */
export function createFullSightView(world: World): World {
  return Object.create(world, { fullSight: { value: true } }) as World;
}

/** Next / previous hero in watch order (Blue team first, then Red); from no hero it starts at the first / last one. */
export function cycleWatchedFighter(
  fighters: readonly { readonly id: number; readonly teamId: number }[],
  currentId: number | null,
  dir: 1 | -1
): number | null {
  if (fighters.length === 0) return null;
  const order = [...fighters].sort((a, b) => a.teamId - b.teamId || a.id - b.id);
  const at = order.findIndex((f) => f.id === currentId);
  if (at < 0) return order[dir === 1 ? 0 : order.length - 1]!.id;
  return order[(at + dir + order.length) % order.length]!.id;
}
