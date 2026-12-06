import { getCharacter } from './characters';
import { nextRandom } from './rng';
import type { FighterState, World } from './types';

/** Debug-only: force these proc ids on every roll (offline `?forceProc=`); never set online. */
let forcedProcs: readonly string[] | null = null;
/** `[]` forces no procs; `null` restores normal rolling. */
export function setForcedProcs(ids: readonly string[] | null): void {
  forcedProcs = ids;
}

/**
 * Roll a character's procs for `skillId`. Consumes exactly one RNG draw per exclusive group
 * and one per independent proc, so the RNG stream does not depend on outcomes.
 */
export function rollProcs(world: World, fighter: FighterState, skillId: string): string[] {
  const procs = getCharacter(fighter.characterId).procs.filter((p) => p.skillId === skillId);
  if (procs.length === 0) return [];
  const out: string[] = [];

  const exclusive = procs.filter((p) => p.group === 'exclusive');
  if (exclusive.length > 0) {
    const roll = nextRandom(world.rngState);
    world.rngState = roll.nextState;
    let acc = 0;
    for (const p of exclusive) {
      acc += p.chance;
      if (roll.value < acc) {
        out.push(p.id);
        break;
      }
    }
  }
  for (const p of procs) {
    if (p.group !== 'independent') continue;
    const roll = nextRandom(world.rngState);
    world.rngState = roll.nextState;
    if (roll.value < p.chance) out.push(p.id);
  }

  if (forcedProcs !== null) {
    const forced = forcedProcs.filter((id) => procs.some((p) => p.id === id));
    return forced;
  }
  return out;
}

// Phong Lôi proc numbers (derived from the 280 total damage of a cast).
export const NHAT_DIEM_BONUS = 560; // 200% of 280
export const BAO_KICH_BONUS = 224; // 80% of 280
export const NGU_TINH_RADIUS = 3.5;
export const NGU_TINH_MAX_TARGETS = 4;
export const NGU_TINH_HIT_DAMAGE = 280;
