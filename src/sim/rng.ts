/** Normalize a seed into an unsigned 32-bit integer for deterministic PRNG. */
export function initRngState(seed: number): number {
  return seed >>> 0;
}

/** Advance Mulberry32 state by one step and return a uniform float in [0, 1). */
export function nextRandom(state: number): { value: number; nextState: number } {
  const nextState = (state + 0x6d2b79f5) | 0;
  let t = nextState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { value, nextState: nextState >>> 0 };
}
