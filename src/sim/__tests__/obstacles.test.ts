import { describe, expect, it } from 'vitest';
import {
  ARENA_OBSTACLES,
  ARENA_PROP_POSITIONS,
  createWorld,
  snapshot,
  step,
} from '../index';
import type { ArenaObstacle, Command } from '../types';

describe('Static Arena Obstacles', () => {
  it('exports shared arena obstacle coordinates matching pine planter, braziers, inner flagpoles, and lions', () => {
    expect(ARENA_OBSTACLES).toContainEqual({
      x: ARENA_PROP_POSITIONS.pine.x,
      z: ARENA_PROP_POSITIONS.pine.z,
      r: ARENA_PROP_POSITIONS.pine.r,
    });
    for (const brazier of ARENA_PROP_POSITIONS.braziers) {
      expect(ARENA_OBSTACLES).toContainEqual({ x: brazier.x, z: brazier.z, r: brazier.r });
    }
    for (const pole of ARENA_PROP_POSITIONS.flagpoles) {
      if (pole.insideArena) {
        expect(ARENA_OBSTACLES).toContainEqual({ x: pole.x, z: pole.z, r: pole.r });
      }
    }
    for (const lion of ARENA_PROP_POSITIONS.lions) {
      expect(ARENA_OBSTACLES).toContainEqual({ x: lion.x, z: lion.z, r: lion.r });
    }
  });

  it('stops cleanly at the edge when running head-on straight into an obstacle', () => {
    const obstacles: ArenaObstacle[] = [{ x: 0, z: -5, r: 2.0 }];
    const world = createWorld({
      seed: 7,
      config: { countdownTicks: 0, obstacles },
      fighters: [
        { id: 0, x: 0, z: 0 },
        { id: 1, x: 10, z: 10 },
      ],
    });

    step(world, [{ actor: 0, type: 'move', x: 0, z: -12 }]);
    for (let t = 0; t < 180; t += 1) {
      step(world, []);
    }

    const f0 = world.fighters[0];
    const distFromObs = Math.hypot(f0.x - 0, f0.z - -5);
    expect(distFromObs).toBeCloseTo(2.0, 4);
    expect(f0.z).toBeCloseTo(-3.0, 4);
    expect(f0.state).toBe('idle');
  });

  it('slides smoothly around an obstacle when running off-center and never enters its radius', () => {
    const obs: ArenaObstacle = { x: 0, z: -17.2, r: 2.2 };
    const world = createWorld({
      seed: 11,
      config: { countdownTicks: 0, obstacles: [obs] },
      fighters: [
        { id: 0, x: -0.7, z: -12.0 },
        { id: 1, x: 10, z: 10 },
      ],
    });

    step(world, [{ actor: 0, type: 'move', x: 0, z: -19.5 }]);
    let minDist = Infinity;
    for (let t = 0; t < 150; t += 1) {
      step(world, []);
      const d = Math.hypot(world.fighters[0].x - obs.x, world.fighters[0].z - obs.z);
      minDist = Math.min(minDist, d);
    }

    expect(minDist).toBeGreaterThanOrEqual(obs.r - 1e-6);
    expect(world.fighters[0].z).toBeLessThan(-18.5);
  });

  it('remains 100% deterministic with obstacles enabled', () => {
    const makeStream = (t: number): Command[] => {
      if (t === 0) return [{ actor: 0, type: 'move', x: 0.4, z: -19 }];
      if (t === 40) return [{ actor: 0, type: 'move', x: -5.3, z: -18 }];
      if (t === 90) return [{ actor: 1, type: 'move', x: 3.25, z: 19 }];
      return [];
    };

    const wA = createWorld({ seed: 99, config: { countdownTicks: 0 }, fighters: [{}, {}] });
    const wB = createWorld({ seed: 99, config: { countdownTicks: 0 }, fighters: [{}, {}] });

    for (let t = 0; t < 240; t += 1) {
      const cmds = makeStream(t);
      expect(step(wA, cmds)).toEqual(step(wB, cmds));
    }
    expect(snapshot(wA)).toBe(snapshot(wB));
  });
});
