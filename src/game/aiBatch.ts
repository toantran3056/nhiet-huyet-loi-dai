import type { World } from '../sim/types';

/**
 * All bots of one tick decide from the same, unchanged world, so work that depends only on (world, team) can be done
 * once and shared. Sharing is on only inside `runAiBatch`: the caller promises that nothing changes the world until it
 * returns. Outside of it (tests, single calls) `aiBatchId` is 0 and every bot computes for itself.
 */
let nextId = 0;
let currentId = 0;
let currentWorld: World | null = null;

export function runAiBatch<T>(world: World, fn: () => T): T {
  const prevId = currentId;
  const prevWorld = currentWorld;
  nextId += 1;
  currentId = nextId;
  currentWorld = world;
  try {
    return fn();
  } finally {
    currentId = prevId;
    currentWorld = prevWorld;
  }
}

/** Id of the running batch when it is for `world`, else 0 (no sharing). */
export function aiBatchId(world: unknown): number {
  return currentWorld === world ? currentId : 0;
}
