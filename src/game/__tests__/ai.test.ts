import { describe, expect, it } from 'vitest';
import { createWorld, snapshot, step } from '../../sim';
import type { Command, SimEvent } from '../../sim/types';
import { createAiController, extractAiObservation } from '../ai';
import { runAiPairSimulation } from '../aiSim';
import type { AiDifficulty } from '../flow';

describe('Phase 7 AI Opponent (Visibility, Determinism, Mechanics, and Balance)', () => {
  it('reads ONLY player-visible state and ignores hidden opponent/sim state', () => {
    const wA = createWorld({
      seed: 42,
      config: { countdownTicks: 0 },
      fighters: [{ id: 0, x: -1.5, z: 0 }, { id: 1, x: 1.5, z: 0 }],
    });
    const wB = createWorld({
      seed: 42,
      config: { countdownTicks: 0 },
      fighters: [{ id: 0, x: -1.5, z: 0 }, { id: 1, x: 1.5, z: 0 }],
    });

    // Mutate hidden state on opponent (P0) and hidden sim fields in wB
    wB.rngState = 9999999;
    wB.nextHitId = 777;
    wB.pendingHits.push({
      id: 99,
      attackerId: 0,
      targetId: 1,
      skillId: 'phongLoi',
      hitIndex: 0,
      triggerTick: 9999,
      baseDamage: 40,
      multiplier: 1,
      bonus: 0,
      procs: [],
    });
    wB.fighters[0].kepBank = { targetId: 1, count: 3, lastKepTick: 0 };
    wB.fighters[0].queuedSkillId = 'phongLoi';
    wB.fighters[0].rememberedMove = { x: 10, z: 10 };
    wB.fighters[0].hpPotions = 2;
    wB.fighters[0].hpPotionCd = 45;
    wB.fighters[0].cooldowns.phongLoi = 30;

    expect(extractAiObservation(wA, 1)).toEqual(extractAiObservation(wB, 1));

    for (const diff of ['easy', 'normal', 'hard'] as const) {
      const aiA = createAiController(diff, 77, 1);
      const aiB = createAiController(diff, 77, 1);
      expect(aiA.nextCommands(wA)).toEqual(aiB.nextCommands(wB));
    }
  });

  it('is 100% deterministic for identical AI seed + player command stream across all difficulty levels', () => {
    const runMatch = (diff: AiDifficulty, aiSeed: number) => {
      const world = createWorld({
        seed: 123,
        config: { countdownTicks: 0, roundEndWaitTicks: 5, rounds: 3 },
        fighters: [{ id: 0 }, { id: 1 }],
      });
      const ai = createAiController(diff, aiSeed, 1);
      const events: SimEvent[] = [];
      const aiCmdLog: Command[][] = [];

      for (let t = 0; t < 600 && world.phase !== 'matchEnd'; t += 1) {
        const playerCmds: Command[] = [];
        const p0 = world.fighters[0];
        if (t === 0) playerCmds.push({ actor: 0, type: 'target', targetId: 1 });
        if (p0.cast && p0.cast.skillId === 'phongLoi' && p0.cast.tick === 24 && (p0.kepBank?.count ?? 0) < 2) {
          playerCmds.push({ actor: 0, type: 'move', x: p0.x + 0.5, z: 0.3 });
        } else if (!p0.cast && !p0.queuedSkillId && (p0.cooldowns.phongLoi ?? 0) === 0 && p0.mp >= 20) {
          playerCmds.push({ actor: 0, type: 'skill', skillId: 'phongLoi' });
        }
        const aiCmds = ai.nextCommands(world);
        aiCmdLog.push(aiCmds);
        events.push(...step(world, [...playerCmds, ...aiCmds]));
      }

      return { snap: snapshot(world), events, aiCmdLog };
    };

    for (const diff of ['easy', 'normal', 'hard'] as const) {
      const a = runMatch(diff, 555);
      const b = runMatch(diff, 555);
      const c = runMatch(diff, 888);
      expect(a.aiCmdLog).toEqual(b.aiCmdLog);
      expect(a.events).toEqual(b.events);
      expect(a.snap).toBe(b.snap);
      expect(a.aiCmdLog).not.toEqual(c.aiCmdLog);
    }
  });

  it('Hard AI releases at the lethal single-hit threshold (no heal window between hits), expire, or 1-skill MP, and AI drinks immediately on multiplier >= 3 hits', () => {
    // 1. Release when 280 * (count + 1) >= opp.hp: the one F1 hit leaves no window to heal (opp.hp = 600, count = 4 -> 1400 >= 600)
    const wLethal = createWorld({
      seed: 1,
      config: { countdownTicks: 0, potionCooldownTicks: 10 },
      fighters: [
        { id: 0, x: 0, z: 0, hp: 600 },
        { id: 1, x: 2.5, z: 0, mp: 200 },
      ],
    });
    wLethal.fighters[1].kepBank = { targetId: 0, count: 4, lastKepTick: 0 };
    const aiLethal = createAiController('hard', 10, 1);
    const evLethal: SimEvent[] = [];
    for (let t = 0; t < 80; t += 1) {
      evLethal.push(...step(wLethal, aiLethal.nextCommands(wLethal)));
    }
    expect(evLethal.some((e) => e.type === 'kepRelease' && e.actor === 1)).toBe(true);

    // 1b. Does NOT release early at count=4 when opp is 2000 HP (1400 < 2000); keeps stacking to count=7 (280*8 = 2240 >= 2000)
    const wStack6 = createWorld({
      seed: 1,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, x: 0, z: 0, hp: 2000, maxHp: 2000 },
        { id: 1, x: 2.5, z: 0, mp: 200 },
      ],
    });
    wStack6.fighters[1].kepBank = { targetId: 0, count: 4, lastKepTick: 0 };
    const aiStack6 = createAiController('hard', 10, 1);
    const evStack6: SimEvent[] = [];
    for (let t = 0; t < 300; t += 1) {
      const ev = step(wStack6, aiStack6.nextCommands(wStack6));
      aiStack6.observeEvents?.(ev);
      evStack6.push(...ev);
    }
    const rel6 = evStack6.find((e) => e.type === 'kepRelease' && e.actor === 1);
    expect(rel6).toBeDefined();
    if (rel6?.type === 'kepRelease') {
      expect(rel6.multiplier).toBeGreaterThanOrEqual(8);
    }

    // 2. Release when bank age > 6.5s (390 ticks)
    const wExpire = createWorld({
      seed: 1,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, x: 0, z: 0, hp: 1000 },
        { id: 1, x: 2.6, z: 0, mp: 200 },
      ],
    });
    wExpire.tick = 400;
    wExpire.fighters[1].kepBank = { targetId: 0, count: 1, lastKepTick: 0 };
    const aiExpire = createAiController('hard', 11, 1);
    const evExpire: SimEvent[] = [];
    for (let t = 0; t < 60; t += 1) {
      evExpire.push(...step(wExpire, aiExpire.nextCommands(wExpire)));
    }
    expect(evExpire.some((e) => e.type === 'kepRelease' && e.actor === 1)).toBe(true);

    // 3. Release / stop kẹp when MP only enough for 1 skill (< 40)
    const wLowMp = createWorld({
      seed: 1,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, x: 0, z: 0, hp: 1000 },
        { id: 1, x: 2.6, z: 0, mp: 20 },
      ],
    });
    wLowMp.fighters[1].kepBank = { targetId: 0, count: 1, lastKepTick: 0 };
    const aiLowMp = createAiController('hard', 12, 1);
    const evLowMp: SimEvent[] = [];
    for (let t = 0; t < 60; t += 1) {
      evLowMp.push(...step(wLowMp, aiLowMp.nextCommands(wLowMp)));
    }
    expect(evLowMp.some((e) => e.type === 'kepRelease' && e.actor === 1)).toBe(true);

    // 4. Instant potion on hit with multiplier >= 3 & continues acting after being hit
    for (const diff of ['normal', 'hard'] as const) {
      const wHit = createWorld({
        seed: 1,
        config: { countdownTicks: 0 },
        fighters: [
          { id: 0, x: 0, z: 0 },
          { id: 1, x: 2.5, z: 0, hp: 880 }, // took 120 dmg (3x hit)
        ],
      });
      const aiHit = createAiController(diff, 13, 1);
      aiHit.observeEvents?.([
        {
          type: 'hit',
          tick: 0,
          actor: 0,
          targetId: 1,
          skillId: 'phongLoi',
          dmg: 120,
          
          evaded: false,
          hitIndex: 0,
          multiplier: 3,
        },
      ]);
      const immediateCmds = aiHit.nextCommands(wHit);
      expect(immediateCmds).toContainEqual({ actor: 1, type: 'potion', kind: 'hp' });
      const evAfterHit: SimEvent[] = [];
      for (let t = 0; t < 180; t += 1) {
        evAfterHit.push(...step(wHit, aiHit.nextCommands(wHit)));
      }
      expect(evAfterHit.some((e) => e.type === 'castStart' && e.actor === 1)).toBe(true);
    }
  });

  it('satisfies all Phase 7 Bo3 AI balance requirements (50 fixed-seed matches per pair)', { timeout: 30000 }, () => {
    const MATCHES = 50;
    const BASE = 20261205;
    const MAX_TICKS_PER_ROUND = 60 * 300;

    const hardVsEasy = runAiPairSimulation({
      p1Level: 'hard',
      p2Level: 'easy',
      matchCount: MATCHES,
      baseSeed: BASE,
      maxTicksPerRound: MAX_TICKS_PER_ROUND,
    });
    const hardVsNormal = runAiPairSimulation({
      p1Level: 'hard',
      p2Level: 'normal',
      matchCount: MATCHES,
      baseSeed: BASE + 10000,
      maxTicksPerRound: MAX_TICKS_PER_ROUND,
    });
    const normalVsEasy = runAiPairSimulation({
      p1Level: 'normal',
      p2Level: 'easy',
      matchCount: MATCHES,
      baseSeed: BASE + 20000,
      maxTicksPerRound: MAX_TICKS_PER_ROUND,
    });
    const normalMirror = runAiPairSimulation({
      p1Level: 'normal',
      p2Level: 'normal',
      matchCount: MATCHES,
      baseSeed: BASE + 40000,
      maxTicksPerRound: MAX_TICKS_PER_ROUND,
    });
    const hardMirror = runAiPairSimulation({
      p1Level: 'hard',
      p2Level: 'hard',
      matchCount: MATCHES,
      baseSeed: BASE + 50000,
      maxTicksPerRound: MAX_TICKS_PER_ROUND,
    });
    const hardMirrorSwap = runAiPairSimulation({
      p1Level: 'hard',
      p2Level: 'hard',
      matchCount: MATCHES,
      baseSeed: BASE + 50000,
      swapAiSeeds: true,
      maxTicksPerRound: MAX_TICKS_PER_ROUND,
    });

    const normalVsEasyDecided = normalVsEasy.p1Wins + normalVsEasy.p2Wins;
    const normalVsEasyDecidedRate =
      normalVsEasyDecided > 0 ? normalVsEasy.p1Wins / normalVsEasyDecided : 0;

    expect(hardVsEasy.p1WinRate).toBeGreaterThanOrEqual(0.8);
    expect(hardVsNormal.p1WinRate).toBeGreaterThanOrEqual(0.6);
    expect(normalVsEasyDecided).toBeGreaterThan(0);
    expect(normalVsEasyDecidedRate).toBeGreaterThanOrEqual(0.65);

    // Khó vs * must never hit the 300s round timeout limit; Hard mirror must be balanced both sides
    for (const m of [hardVsEasy, hardVsNormal, hardMirror, hardMirrorSwap]) {
      expect(m.timedOutRounds).toBe(0);
      expect(m.timedOutMatches).toBe(0);
    }
    for (const m of [hardMirror, hardMirrorSwap]) {
      expect(m.p1WinRate).toBeGreaterThanOrEqual(0.35);
      expect(m.p1WinRate).toBeLessThanOrEqual(0.65);
    }

    const normalAttempts =
      hardVsNormal.p2KepAttempts +
      normalVsEasy.p1KepAttempts +
      normalMirror.p1KepAttempts +
      normalMirror.p2KepAttempts;
    const normalKeps =
      hardVsNormal.p2KepTotal +
      normalVsEasy.p1KepTotal +
      normalMirror.p1KepTotal +
      normalMirror.p2KepTotal;
    const normalKepRate = normalKeps / normalAttempts;

    const hardAttempts =
      hardVsEasy.p1KepAttempts +
      hardVsNormal.p1KepAttempts +
      hardMirror.p1KepAttempts +
      hardMirror.p2KepAttempts;
    const hardKeps =
      hardVsEasy.p1KepTotal +
      hardVsNormal.p1KepTotal +
      hardMirror.p1KepTotal +
      hardMirror.p2KepTotal;
    const hardKepRate = hardKeps / hardAttempts;

    expect(normalKepRate).toBeGreaterThanOrEqual(0.45);
    expect(normalKepRate).toBeLessThanOrEqual(0.65);
    expect(hardKepRate).toBeGreaterThanOrEqual(0.85);
  });

  it('chooses near + low-HP targets stably, avoids stacking with allies, and stays deterministic in 5v5', () => {
    // 1. Target preference: near + low HP beats full HP enemy at similar/greater distance
    const world = createWorld({
      seed: 10,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0 },
        { id: 1, teamId: 0, x: 0.2, z: 0.2 }, // stacked teammate
        { id: 2, teamId: 1, x: 3.0, z: 0, hp: 1000, maxHp: 1000 },
        { id: 3, teamId: 1, x: 3.2, z: 0, hp: 200, maxHp: 1000 }, // low HP near
      ],
    });
    const ai0 = createAiController('normal', 101, 0);
    const cmds = ai0.nextCommands(world);
    expect(cmds).toContainEqual({ actor: 0, type: 'target', targetId: 3, autoAttack: false });

    // 2. Stability when holding kepBank: does NOT drop kepBank to switch to a slightly closer enemy
    const wBank = createWorld({
      seed: 10,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0 },
        { id: 2, teamId: 1, x: 4.5, z: 0, hp: 900, maxHp: 1000 },
        { id: 3, teamId: 1, x: 2.0, z: 0, hp: 500, maxHp: 1000 },
      ],
    });
    wBank.fighters[0].targetId = 2;
    wBank.fighters[0].kepBank = { targetId: 2, count: 2, lastKepTick: 0 };
    const aiBank = createAiController('hard', 202, 0);
    const bankCmds = aiBank.nextCommands(wBank);
    expect(bankCmds.some((c) => c.type === 'target' && c.targetId !== 2)).toBe(false);

    // 3. Determinism with 10 fighters
    const runTeam = (seed: number) => {
      const fighters = [
        ...Array.from({ length: 5 }, (_, i) => ({ id: i, teamId: 0 as const })),
        ...Array.from({ length: 5 }, (_, i) => ({ id: i + 5, teamId: 1 as const })),
      ] as [
        { id: number; teamId: 0 },
        { id: number; teamId: 0 },
        ...{ id: number; teamId: 0 | 1 }[],
      ];
      const w = createWorld({ seed: 77, config: { countdownTicks: 0 }, fighters });
      const ctrls = fighters.map((f) => createAiController('normal', seed + f.id * 97, f.id));
      for (let t = 0; t < 240 && w.phase === 'fighting'; t += 1) {
        const tickCmds = ctrls.flatMap((c) => c.nextCommands(w));
        const evs = step(w, tickCmds);
        for (const c of ctrls) c.observeEvents?.(evs);
      }
      return snapshot(w);
    };
    expect(runTeam(500)).toBe(runTeam(500));
  });
});
