/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import { createWorld, snapshot, step } from '../index';
import type { Command, SimEvent } from '../types';

describe('Match Lifecycle, Determinism, and Sim Isolation', () => {
  it('ignores commands for 180 countdown ticks and starts fighting at tick 180', () => {
    const world = createWorld({
      seed: 1,
      fighters: [{ id: 0, x: 0, z: 0 }, { id: 1, x: 2, z: 0 }],
    });

    const eventsDuringCountdown: SimEvent[] = [];
    for (let t = 0; t < 180; t += 1) {
      eventsDuringCountdown.push(
        ...step(world, [
          { actor: 0, type: 'skill', skillId: 'phongLoi' },
          { actor: 1, type: 'move', x: 10, z: 10 },
        ]),
      );
    }

    expect(eventsDuringCountdown.filter((e) => e.type === 'roundStart')).toHaveLength(1);
    expect(eventsDuringCountdown.some((e) => e.type === 'castStart')).toBe(false);
    expect(world.fighters[1].x).toBe(2);
    expect(world.phase).toBe('fighting');

    const fightTickEvents = step(world, [{ actor: 0, type: 'skill', skillId: 'phongLoi' }]);
    expect(fightTickEvents.some((e) => e.type === 'castStart' && e.tick === 180)).toBe(true);
  });

  it('waits 120 ticks after roundEnd then resets HP, MP, potions, and 10m spawn positions', () => {
    const world = createWorld({
      seed: 1,
      config: { countdownTicks: 0, critChance: 0, rounds: 3 },
      fighters: [
        { id: 0, x: 0, z: 0, hp: 500, mp: 100 },
        { id: 1, x: 2, z: 0, hp: 40 },
      ],
    });

    // Drink a potion and move before killing opponent
    step(world, [{ actor: 0, type: 'potion', kind: 'hp' }]);
    expect(world.fighters[0].hpPotions).toBe(Infinity);

    step(world, [{ actor: 0, type: 'skill', skillId: 'normal' }]);
    let roundEndEvent: SimEvent | undefined;
    for (let i = 0; i < 30; i += 1) {
      const evs = step(world, []);
      roundEndEvent = evs.find((e) => e.type === 'roundEnd') ?? roundEndEvent;
      if (roundEndEvent) break;
    }

    expect(roundEndEvent).toMatchObject({ type: 'roundEnd', round: 1, winner: 0 });
    expect(world.phase).toBe('roundEnd');

    // Step 119 ticks: still waiting in roundEnd
    for (let i = 0; i < 119; i += 1) {
      step(world, [{ actor: 0, type: 'move', x: 15, z: 15 }]);
    }
    expect(world.phase).toBe('roundEnd');
    expect(world.fighters[1].hp).toBe(0);

    // 120th tick triggers reset & roundStart for round 2
    const resetEvents = step(world, []);
    expect(resetEvents.some((e) => e.type === 'roundStart' && e.round === 2)).toBe(true);
    expect(world.phase).toBe('fighting');
    expect(world.round).toBe(2);

    const [f0, f1] = world.fighters;
    expect(f0.hp).toBe(1000);
    expect(f0.mp).toBe(300);
    expect(f0.hpPotions).toBe(Infinity);
    expect(f0.mpPotions).toBe(30);
    expect(f1.hp).toBe(1000);
    expect(f1.mp).toBe(300);
    expect(f1.hpPotions).toBe(Infinity);
    expect(f1.mpPotions).toBe(30);
    expect(Math.hypot(f1.x - f0.x, f1.z - f0.z)).toBe(10);
  });

  it('runs Bo3 match to matchEnd when one fighter wins 2 rounds and ignores further steps', () => {
    const world = createWorld({
      seed: 7,
      config: { countdownTicks: 0, roundEndWaitTicks: 10, rounds: 3, critChance: 0 },
      fighters: [{ id: 0 }, { id: 1 }],
    });

    const events: SimEvent[] = [];
    let guard = 0;
    while (world.phase !== 'matchEnd' && guard < 5000) {
      guard += 1;
      const cmds: Command[] = [];
      if (world.phase === 'fighting') {
        const f0 = world.fighters[0];
        if (f0.mp < 20 && f0.mpPotionCd === 0 && f0.mpPotions > 0) {
          cmds.push({ actor: 0, type: 'potion', kind: 'mp' });
        }
        if ((f0.kepBank?.count ?? 0) < 4 && f0.cast !== null && f0.cast.tick === 24) {
          cmds.push({ actor: 0, type: 'move', x: world.fighters[1].x - 1, z: 0 });
        } else if (f0.cast === null && f0.queuedSkillId === null && (f0.cooldowns.phongLoi ?? 0) === 0) {
          cmds.push({ actor: 0, type: 'skill', skillId: 'phongLoi' });
        }
      }
      events.push(...step(world, cmds));
    }

    expect(world.phase).toBe('matchEnd');
    expect(world.winner).toBe(0);
    expect(world.scores).toEqual([2, 0]);
    expect(events.filter((e) => e.type === 'roundEnd')).toHaveLength(2);
    expect(events.filter((e) => e.type === 'matchEnd')).toHaveLength(1);

    const snapAtEnd = snapshot(world);
    const postEndEvents = step(world, [{ actor: 0, type: 'skill', skillId: 'normal' }]);
    expect(postEndEvents).toEqual([]);
    expect(snapshot(world)).toBe(snapAtEnd);
  });

  it('replays the same round on simultaneous death (draw)', () => {
    const world = createWorld({
      seed: 1,
      config: { countdownTicks: 0, roundEndWaitTicks: 5, rounds: 3, critChance: 0 },
      fighters: [
        { id: 0, x: 0, z: 0, hp: 50 },
        { id: 1, x: 2, z: 0, hp: 50 },
      ],
    });

    const events: SimEvent[] = [];
    events.push(
      ...step(world, [
        { actor: 0, type: 'skill', skillId: 'normal' },
        { actor: 1, type: 'skill', skillId: 'normal' },
      ]),
    );
    for (let i = 0; i < 35; i += 1) {
      events.push(...step(world, []));
    }

    const roundEnd = events.find((e) => e.type === 'roundEnd');
    expect(roundEnd).toMatchObject({ type: 'roundEnd', round: 1, winner: null });
    expect(world.scores).toEqual([0, 0]);
    expect(world.round).toBe(1);
    expect(world.phase).toBe('fighting');
    expect(world.fighters[0].hp).toBe(1000);
    expect(world.fighters[1].hp).toBe(1000);
  });

  it('supports Bo5 majority (3 wins required)', () => {
    const world = createWorld({
      seed: 1,
      config: { countdownTicks: 0, roundEndWaitTicks: 1, rounds: 5, critChance: 0 },
      fighters: [{ id: 0 }, { id: 1 }],
    });

    const events: SimEvent[] = [];
    for (let i = 0; i < 4000 && world.phase !== 'matchEnd'; i += 1) {
      const cmds: Command[] = [];
      if (world.phase === 'fighting') {
        const f0 = world.fighters[0];
        if (f0.mp < 20 && f0.mpPotionCd === 0 && f0.mpPotions > 0) {
          cmds.push({ actor: 0, type: 'potion', kind: 'mp' });
        }
        if ((f0.kepBank?.count ?? 0) < 4 && f0.cast !== null && f0.cast.tick === 24) {
          cmds.push({ actor: 0, type: 'move', x: world.fighters[1].x - 1, z: 0 });
        } else if (f0.cast === null && f0.queuedSkillId === null && (f0.cooldowns.phongLoi ?? 0) === 0) {
          cmds.push({ actor: 0, type: 'skill', skillId: 'phongLoi' });
        }
      }
      events.push(...step(world, cmds));
    }

    expect(world.phase).toBe('matchEnd');
    expect(world.scores).toEqual([3, 0]);
  });

  it('is 100% deterministic: identical seed + command stream over 3000 ticks produces identical snapshot', () => {
    const buildCmds = (t: number): Command[] => {
      const cmds: Command[] = [];
      if (t % 97 === 0) cmds.push({ actor: 0, type: 'target', targetId: 1 });
      if (t % 53 === 0) cmds.push({ actor: 0, type: 'skill', skillId: 'phongLoi' });
      if (t % 53 === 31) cmds.push({ actor: 0, type: 'move', x: ((t % 11) - 5) * 1.5, z: (t % 7) - 3 });
      if (t % 61 === 0) cmds.push({ actor: 1, type: 'skill', skillId: 'phongLoi' });
      if (t % 49 === 0) cmds.push({ actor: 1, type: 'potion', kind: 'hp' });
      if (t % 71 === 0) cmds.push({ actor: 0, type: 'potion', kind: 'mp' });
      return cmds;
    };

    const wA = createWorld({ seed: 123456, fighters: [{ id: 0 }, { id: 1 }] });
    const wB = createWorld({ seed: 123456, fighters: [{ id: 0 }, { id: 1 }] });

    for (let t = 0; t < 3000; t += 1) {
      const cmds = buildCmds(t);
      const evA = step(wA, cmds);
      const evB = step(wB, cmds);
      expect(evA).toEqual(evB);
    }

    expect(snapshot(wA)).toBe(snapshot(wB));
  });

  it('produces different crit outcomes for different RNG seeds', () => {
    const runWithSeed = (seed: number): boolean[] => {
      const world = createWorld({
        seed,
        config: { countdownTicks: 0, critChance: 0.5, roundEndWaitTicks: 1, rounds: 5 },
        fighters: [
          { id: 0, x: 0, z: 0 },
          { id: 1, x: 2, z: 0, hp: 5000, maxHp: 5000 },
        ],
      });
      const crits: boolean[] = [];
      for (let t = 0; t < 700; t += 1) {
        const cmds: Command[] = [];
        const f0 = world.fighters[0];
        if ((f0.kepBank?.count ?? 0) < 1 && f0.cast !== null && f0.cast.tick === 24) {
          cmds.push({ actor: 0, type: 'move', x: 0, z: 0 });
        } else if (f0.cast === null && f0.queuedSkillId === null) {
          cmds.push({ actor: 0, type: 'skill', skillId: 'phongLoi' });
        }
        if (world.fighters[1].hp <= 4800 && world.fighters[1].hpPotionCd === 0) {
          cmds.push({ actor: 1, type: 'potion', kind: 'hp' });
        }
        const evs = step(world, cmds);
        for (const e of evs) {
          if (e.type === 'hit') crits.push(e.crit);
        }
      }
      return crits;
    };

    const c1 = runWithSeed(101);
    const c2 = runWithSeed(909);
    expect(c1.length).toBeGreaterThan(20);
    expect(c1).not.toEqual(c2);
  });

  it('supports crit multiplier (x1.75) and configurable evadeChance', () => {
    const wCrit = createWorld({
      seed: 1,
      config: { countdownTicks: 0, critChance: 1, critMultiplier: 1.75 },
      fighters: [
        { id: 0, x: 0, z: 0 },
        { id: 1, x: 2, z: 0 },
      ],
    });
    const evCrit: SimEvent[] = [];
    for (let t = 0; t < 70; t += 1) {
      evCrit.push(...step(wCrit, t === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : []));
    }
    const critHits = evCrit.filter((e) => e.type === 'hit');
    expect(critHits).toHaveLength(6);
    expect(critHits.every((e) => e.type === 'hit' && e.crit)).toBe(true);
    // 5 * (40 * 1.75 = 70) + (80 * 1.75 = 140) = 490
    expect(wCrit.fighters[1].hp).toBe(1000 - 490);

    const wEvade = createWorld({
      seed: 1,
      config: { countdownTicks: 0, critChance: 0, evadeChance: 1 },
      fighters: [
        { id: 0, x: 0, z: 0 },
        { id: 1, x: 2, z: 0 },
      ],
    });
    for (let t = 0; t < 30; t += 1) {
      step(wEvade, t === 0 ? [{ actor: 0, type: 'skill', skillId: 'normal' }] : []);
    }
    expect(wEvade.fighters[1].hp).toBe(1000);
  });

  it('forbidden imports check: src/sim/**/*.ts (except __tests__) has no three/DOM/Math.random/Date/performance', () => {
    const rawModules = import.meta.glob(['../**/*.ts', '!../__tests__/**'], {
      query: '?raw',
      eager: true,
      import: 'default',
    }) as Record<string, string>;

    const entries = Object.entries(rawModules);
    expect(entries.length).toBe(8);
    expect(entries.map(([k]) => k).sort()).toEqual([
      '../combat.ts',
      '../config.ts',
      '../entity.ts',
      '../index.ts',
      '../rng.ts',
      '../skills.ts',
      '../types.ts',
      '../world.ts',
    ]);

    const forbiddenPatterns = [
      /from\s+['"]three['"]/,
      /['"]three['"]/,
      /Math\.random/,
      /\bdocument\b/,
      /\bwindow\b/,
      /\bDate\b/,
      /Date\.now/,
      /\bperformance\b/,
    ];

    for (const [filePath, content] of entries) {
      for (const pattern of forbiddenPatterns) {
        expect(content, `${filePath} matched forbidden pattern ${pattern}`).not.toMatch(pattern);
      }
    }
  });
});
