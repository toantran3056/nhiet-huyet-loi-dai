import { describe, expect, it } from 'vitest';
import { MAX_FIGHTERS, createWorld, snapshot, step } from '../index';
import type { Command, FighterInit, SimEvent } from '../types';

function makeTeam5v5Fighters(): [FighterInit, FighterInit, ...FighterInit[]] {
  const list: FighterInit[] = [];
  for (let i = 0; i < 5; i += 1) {
    list.push({ id: i, teamId: 0, name: `Blue ${i}` });
  }
  for (let i = 0; i < 5; i += 1) {
    list.push({ id: i + 5, teamId: 1, name: `Red ${i}` });
  }
  return list as [FighterInit, FighterInit, ...FighterInit[]];
}

describe('Team Mode Simulation (up to 5v5)', () => {
  it('enforces MAX_FIGHTERS = 10 and spawns 5v5 in opposing ranks >= 2m apart inside bounds', () => {
    const tooMany: FighterInit[] = Array.from({ length: MAX_FIGHTERS + 1 }, (_, i) => ({
      id: i,
      teamId: i < 6 ? 0 : 1,
    }));
    expect(() =>
      createWorld({
        seed: 1,
        fighters: tooMany as unknown as [FighterInit, FighterInit, ...FighterInit[]],
      })
    ).toThrow();

    const world = createWorld({
      seed: 1,
      config: { countdownTicks: 0 },
      fighters: makeTeam5v5Fighters(),
    });
    expect(world.fighters).toHaveLength(10);

    const blue = world.fighters.filter((f) => f.teamId === 0);
    const red = world.fighters.filter((f) => f.teamId === 1);
    expect(blue).toHaveLength(5);
    expect(red).toHaveLength(5);

    // Team 0 and Team 1 each form an opposing line inside arena walls
    for (const f of blue) {
      expect(f.x).toBe(-5);
      expect(Math.abs(f.z)).toBeLessThanOrEqual(world.config.arenaHalfSize);
      expect(f.facing).toBeCloseTo(Math.PI / 2, 5);
    }
    for (const f of red) {
      expect(f.x).toBe(5);
      expect(Math.abs(f.z)).toBeLessThanOrEqual(world.config.arenaHalfSize);
      expect(f.facing).toBeCloseTo(-Math.PI / 2, 5);
    }

    // All 10 fighters are separated by >= 2m from each other and clear of static obstacles
    for (let i = 0; i < world.fighters.length; i += 1) {
      const a = world.fighters[i]!;
      for (let j = i + 1; j < world.fighters.length; j += 1) {
        const b = world.fighters[j]!;
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(2);
      }
      for (const obs of world.config.obstacles) {
        expect(Math.hypot(a.x - obs.x, a.z - obs.z)).toBeGreaterThanOrEqual(obs.r - 1e-6);
      }
    }
  });

  it('prevents targeting teammates and keeps skills single-target lock-on without AoE', () => {
    const world = createWorld({
      seed: 1,
      config: { countdownTicks: 0, critChance: 0 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0 },
        { id: 1, teamId: 0, x: 1.5, z: 0 },
        { id: 2, teamId: 1, x: 2.0, z: 0 },
        { id: 3, teamId: 1, x: 2.0, z: 0.5 },
      ],
    });

    // Click/target teammate id=1 -> ignored completely
    step(world, [{ actor: 0, type: 'target', targetId: 1 }]);
    expect(world.fighters[0].targetId).toBeNull();

    // Target enemy id=2 and cast Phong Loi -> damages ONLY id=2, never teammate id=1 or other enemy id=3
    step(world, [
      { actor: 0, type: 'target', targetId: 2, autoAttack: false },
      { actor: 0, type: 'skill', skillId: 'phongLoi' },
    ]);
    for (let t = 0; t < 80; t += 1) {
      step(world, []);
    }
    expect(world.fighters[1].hp).toBe(1000);
    expect(world.fighters[2]!.hp).toBe(1000 - 280);
    expect(world.fighters[3]!.hp).toBe(1000);

    // Trying to switch target back to teammate id=1 keeps existing enemy target id=2
    step(world, [{ actor: 0, type: 'target', targetId: 1 }]);
    expect(world.fighters[0].targetId).toBe(2);
  });

  it('wins round only when entire opposing team is eliminated and supports simultaneous draw', () => {
    // 2v2: killing 1 enemy does NOT end round; killing 2nd enemy wins round for Team 0; Bo3 ends at 2-0
    const world = createWorld({
      seed: 2,
      config: { countdownTicks: 0, roundEndWaitTicks: 2, rounds: 3, critChance: 0 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0 },
        { id: 1, teamId: 0, x: 0, z: 3 },
        { id: 2, teamId: 1, x: 1.5, z: 0, hp: 50 },
        { id: 3, teamId: 1, x: 1.5, z: 3, hp: 50 },
      ],
    });

    step(world, [
      { actor: 0, type: 'target', targetId: 2, autoAttack: false },
      { actor: 0, type: 'skill', skillId: 'normal' },
    ]);
    for (let t = 0; t < 30; t += 1) {
      step(world, []);
    }
    expect(world.fighters[2]!.state).toBe('dead');
    expect(world.phase).toBe('fighting'); // enemy id=3 still alive!
    expect(world.scores).toEqual([0, 0]);

    // Kill 2nd enemy -> Team 0 wins round 1
    const round1Events: SimEvent[] = [];
    round1Events.push(
      ...step(world, [
        { actor: 1, type: 'target', targetId: 3, autoAttack: false },
        { actor: 1, type: 'skill', skillId: 'normal' },
      ])
    );
    for (let t = 0; t < 30 && world.phase === 'fighting'; t += 1) {
      round1Events.push(...step(world, []));
    }
    expect(round1Events.find((e) => e.type === 'roundEnd')).toMatchObject({
      round: 1,
      winner: 0,
      winnerTeam: 0,
    });
    expect(world.scores).toEqual([1, 0]);
    expect(world.phase).toBe('roundEnd');

    // Finish roundEnd wait (2 ticks) -> resets to round 2 with full HP & team spawns
    step(world, []);
    step(world, []);
    expect(world.round).toBe(2);
    expect(world.phase).toBe('fighting');
    expect(world.fighters.every((f) => f.state === 'idle' && f.hp === 1000)).toBe(true);

    // Simultaneous last-member death -> draw & replay round
    const wDraw = createWorld({
      seed: 3,
      config: { countdownTicks: 0, roundEndWaitTicks: 2, rounds: 3, critChance: 0 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, hp: 50 },
        { id: 1, teamId: 1, x: 1.5, z: 0, hp: 50 },
        { id: 2, teamId: 0, x: 0, z: 6, hp: 0 },
        { id: 3, teamId: 1, x: 1.5, z: 6, hp: 0 },
      ],
    });
    const evDraw: SimEvent[] = [];
    evDraw.push(
      ...step(wDraw, [
        { actor: 0, type: 'target', targetId: 1, autoAttack: false },
        { actor: 1, type: 'target', targetId: 0, autoAttack: false },
        { actor: 0, type: 'skill', skillId: 'normal' },
        { actor: 1, type: 'skill', skillId: 'normal' },
      ])
    );
    for (let t = 0; t < 35; t += 1) {
      evDraw.push(...step(wDraw, []));
    }
    expect(evDraw.find((e) => e.type === 'roundEnd')).toMatchObject({
      round: 1,
      winner: null,
      winnerTeam: null,
    });
    expect(wDraw.scores).toEqual([0, 0]);
    expect(wDraw.round).toBe(1);
  });

  it('is 100% deterministic with 10 fighters and runs 1 tick in < 0.2ms on Node', () => {
    const buildCmds = (t: number): Command[] => {
      const cmds: Command[] = [];
      for (let id = 0; id < 10; id += 1) {
        const enemyId = id < 5 ? 5 + ((id + Math.floor(t / 120)) % 5) : (id + Math.floor(t / 120)) % 5;
        if (t % 90 === id * 5) {
          cmds.push({ actor: id, type: 'target', targetId: enemyId, autoAttack: false });
        }
        if (t % 50 === id * 3) {
          cmds.push({ actor: id, type: 'skill', skillId: 'phongLoi' });
        }
        if (t % 50 === (id * 3 + 25) % 50) {
          cmds.push({ actor: id, type: 'move', x: id < 5 ? -2 + (id % 3) : 2 - (id % 3), z: (id - 4.5) * 1.8 });
        }
        if (t % 73 === id) {
          cmds.push({ actor: id, type: 'potion', kind: 'hp' });
        }
      }
      return cmds;
    };

    const wA = createWorld({
      seed: 98765,
      config: { countdownTicks: 0 },
      fighters: makeTeam5v5Fighters(),
    });
    const wB = createWorld({
      seed: 98765,
      config: { countdownTicks: 0 },
      fighters: makeTeam5v5Fighters(),
    });

    const TICKS = 2000;
    const t0 = performance.now();
    for (let t = 0; t < TICKS; t += 1) {
      const cmds = buildCmds(t);
      const evA = step(wA, cmds);
      const evB = step(wB, cmds);
      expect(evA).toEqual(evB);
    }
    const elapsedMs = performance.now() - t0;
    // Note: elapsedMs includes running both wA and wB + expect checks; measure single-world tick cleanly below
    expect(snapshot(wA)).toBe(snapshot(wB));

    const wBench = createWorld({
      seed: 4242,
      config: { countdownTicks: 0 },
      fighters: makeTeam5v5Fighters(),
    });
    const prebuilt = Array.from({ length: TICKS }, (_, t) => buildCmds(t));
    const b0 = performance.now();
    for (let t = 0; t < TICKS; t += 1) {
      step(wBench, prebuilt[t]!);
    }
    const benchMs = performance.now() - b0;
    const msPerTick = benchMs / TICKS;
    console.log(
      `[Sim 5v5 Benchmark] 10 fighters × ${TICKS} ticks = ${benchMs.toFixed(2)}ms (${msPerTick.toFixed(4)} ms/tick; compare-pass=${elapsedMs.toFixed(1)}ms)`
    );
    expect(msPerTick).toBeLessThan(0.2);
  });
});
