/**
 * Deterministic seeded PRNG for AI opponents, completely isolated from `src/sim/rng.ts`.
 * Uses Mulberry32 + Box-Muller transform for normal-distributed timing noise.
 */

export interface AiRng {
  nextFloat(): number;
  nextRange(min: number, max: number): number;
  nextInt(min: number, max: number): number;
  nextNormal(mean: number, stdDev: number): number;
  chance(probability: number): boolean;
}

function mixSeed(seed: number, salt: number): number {
  let h = (seed >>> 0) ^ Math.imul((salt + 1) >>> 0, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Creates an isolated deterministic RNG stream for one AI actor. */
export function createAiRng(seed: number, salt = 0): AiRng {
  let state = mixSeed(seed, salt);

  const nextFloat = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const val = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    state = state >>> 0;
    return val;
  };

  return {
    nextFloat,
    nextRange(min: number, max: number): number {
      return min + (max - min) * nextFloat();
    },
    nextInt(min: number, max: number): number {
      if (max <= min) return min;
      return min + Math.floor(nextFloat() * (max - min + 1));
    },
    nextNormal(mean: number, stdDev: number): number {
      if (stdDev <= 0) return mean;
      const u1 = Math.max(1e-12, nextFloat());
      const u2 = nextFloat();
      const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      return mean + stdDev * z;
    },
    chance(probability: number): boolean {
      if (probability <= 0) return false;
      if (probability >= 1) return true;
      return nextFloat() < probability;
    },
  };
}
