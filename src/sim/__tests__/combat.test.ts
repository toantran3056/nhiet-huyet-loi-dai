import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../config';
import { createWorld, snapshot, step } from '../index';
import type { Command, SimEvent, World } from '../types';

/** First tick inside the kẹp window of Phong Lôi (commit tick 30). */
const KEP_LO = 30 - DEFAULT_CONFIG.kepWindowTicks;

function makeFightWorld(overrides?: {
  seed?: number;
  critChance?: number;
  evadeChance?: number;
  unlimitedMp?: boolean;
  f0?: Partial<{ x: number; z: number; hp: number; mp: number; maxHp: number; maxMp: number }>;
  f1?: Partial<{ x: number; z: number; hp: number; mp: number; maxHp: number; maxMp: number }>;
  extraFighters?: readonly { id: number; x?: number; z?: number; hp?: number; mp?: number; maxHp?: number; maxMp?: number }[];
}): World {
  const extra = overrides?.extraFighters ?? [];
  return createWorld({
    seed: overrides?.seed ?? 1,
    config: {
      countdownTicks: 0,
      critChance: overrides?.critChance ?? 0,
      evadeChance: overrides?.evadeChance ?? 0,
      ...(overrides?.unlimitedMp !== undefined ? { unlimitedMp: overrides.unlimitedMp } : {}),
    },
    fighters: [
      { id: 0, x: 0, z: 0, ...overrides?.f0 },
      { id: 1, x: 2, z: 0, ...overrides?.f1 },
      ...extra,
    ],
  });
}

function stepMany(world: World, ticks: number, cmdsAtTick?: (tick: number) => Command[]): SimEvent[] {
  const all: SimEvent[] = [];
  for (let i = 0; i < ticks; i += 1) {
    const cmds = cmdsAtTick ? cmdsAtTick(world.tick) : [];
    all.push(...step(world, cmds));
  }
  return all;
}

describe('Combat Rules 1-9 and Kẹp Mechanics', () => {
  it('Rule 1: chases into range before castStart when skill issued out of range', () => {
    const world = makeFightWorld({
      f0: { x: -5, z: 0 },
      f1: { x: 5, z: 0 },
    });

    const events = stepMany(world, 70, (t) =>
      t === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : [],
    );

    const castStarts = events.filter((e) => e.type === 'castStart');
    expect(castStarts).toHaveLength(1);
    const castTick = castStarts[0]!.tick;
    // 10m apart, phongLoi range 3m => need to close 7m at 7m/s => 60 ticks (index 59).
    expect(castTick).toBe(59);
    expect(Math.hypot(world.fighters[1].x - world.fighters[0].x, world.fighters[1].z - world.fighters[0].z)).toBeLessThanOrEqual(3.0001);
  });

  it('Rule 1: target command out of range chases into normal range (2.5m) then attacks', () => {
    const world = makeFightWorld({
      f0: { x: -5, z: 0 },
      f1: { x: 5, z: 0 },
    });

    const events = stepMany(world, 80, (t) =>
      t === 0 ? [{ actor: 0, type: 'target', targetId: 1 }] : [],
    );

    const castStarts = events.filter((e) => e.type === 'castStart');
    expect(castStarts).toHaveLength(1);
    expect(castStarts[0]).toMatchObject({ actor: 0, skillId: 'normal' });
    // 10m -> 2.5m requires closing 7.5m at 7m/s (~64.28 ticks => tick index 64).
    expect(castStarts[0]!.tick).toBe(64);
  });

  it('Rule 1: lock-on guarantees hits land even if target runs far away after castStart', () => {
    const world = makeFightWorld({ f0: { x: 0, z: 0 }, f1: { x: 2, z: 0 } });

    const events = stepMany(world, 80, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === 1) return [{ actor: 1, type: 'move', x: 19, z: 0 }];
      return [];
    });

    const hits = events.filter((e) => e.type === 'hit');
    expect(hits).toHaveLength(6);
    const totalDmg = hits.reduce((sum, e) => sum + (e.type === 'hit' ? e.dmg : 0), 0);
    expect(totalDmg).toBe(280);
    expect(world.fighters[1].x).toBeGreaterThan(10);
  });

  it('Rule 2: pending hits still land even if caster moves after commit or dies on commit/hit tick', () => {
    // Subcase A: move issued at tick 31 does NOT cancel recovery; all 6 hits land and remembered move runs at tick 150.
    const wDeferred = makeFightWorld();
    const evDeferred = stepMany(wDeferred, 155, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === 31) return [{ actor: 0, type: 'move', x: -5, z: 0 }];
      return [];
    });
    expect(evDeferred.filter((e) => e.type === 'hit')).toHaveLength(6);
    expect(wDeferred.fighters[0].x).toBeLessThan(0);

    // Subcase B: actor 0 commits normal on tick 24 (50 dmg) AND actor 1 kills actor 0 earlier in tick 24.
    // Actor 0's pending hit at tick 24 must still explode despite actor 0 being dead.
    const wDeadCaster = makeFightWorld({
      f0: { hp: 50 },
      f1: { hp: 50 },
    });
    const evMutual = stepMany(wDeadCaster, 30, (t) => {
      if (t === 0) {
        return [
          { actor: 1, type: 'skill', skillId: 'normal' },
          { actor: 0, type: 'skill', skillId: 'normal' },
        ];
      }
      return [];
    });
    const hits = evMutual.filter((e) => e.type === 'hit');
    expect(hits).toHaveLength(2);
    expect(evMutual.filter((e) => e.type === 'death')).toHaveLength(2);
    expect(evMutual.find((e) => e.type === 'roundEnd')).toMatchObject({ winner: null });
  });

  it('Rule 2: target dies mid-combo -> remaining pending hits are discarded', () => {
    const world = makeFightWorld({ f1: { hp: 100 } });

    const events = stepMany(world, 80, (t) =>
      t === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : [],
    );

    const hits = events.filter((e) => e.type === 'hit');
    // 40 (tick 30 -> 60 HP), 40 (tick 36 -> 20 HP), 40 (tick 42 -> 0 HP, death).
    // Remaining 3 hits at ticks 48, 54, 66 must be dropped.
    expect(hits).toHaveLength(3);
    expect(events.filter((e) => e.type === 'death')).toHaveLength(1);
    expect(world.pendingHits).toHaveLength(0);
  });

  it('Required Boundary: tick KEP_LO-1 -> whiff, tick KEP_LO -> kẹp, tick 29 -> kẹp, tick 30 -> non-cancellable + deferred move at tick 150', () => {
    // Tick 21 -> whiff
    const w21 = makeFightWorld({ critChance: 0, unlimitedMp: false });
    const ev21 = stepMany(w21, 50, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === KEP_LO - 1) return [{ actor: 0, type: 'move', x: -5, z: 0 }];
      return [];
    });
    expect(ev21.some((e) => e.type === 'whiff' && e.tick === KEP_LO - 1 && e.skillId === 'phongLoi')).toBe(true);
    expect(ev21.some((e) => e.type === 'kep' || e.type === 'kepLost')).toBe(false);
    expect(w21.fighters[0].kepBank).toBeNull();
    expect(w21.fighters[1].hp).toBe(1000);
    expect(w21.fighters[0].mp).toBe(280);

    // Tick 22 -> kẹp (window lower bound: commit 30 - kepWindowTicks)
    const w22 = makeFightWorld({ critChance: 0 });
    const ev22 = stepMany(w22, 35, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === KEP_LO) return [{ actor: 0, type: 'move', x: -5, z: 0 }];
      return [];
    });
    expect(ev22).toContainEqual({
      type: 'kep',
      tick: KEP_LO,
      actor: 0,
      targetId: 1,
      count: 1,
    });
    expect(w22.fighters[0].kepBank).toEqual({ targetId: 1, count: 1, lastKepTick: KEP_LO });
    expect(w22.fighters[0].x).toBeLessThan(0);
    expect(w22.fighters[1].hp).toBe(1000);

    // Tick 29 -> kẹp (window upper bound: commit - 1 = 29)
    const w29 = makeFightWorld({ critChance: 0 });
    const ev29 = stepMany(w29, 35, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === 29) return [{ actor: 0, type: 'move', x: -5, z: 0 }];
      return [];
    });
    expect(ev29.some((e) => e.type === 'kep' && e.tick === 29 && e.count === 1)).toBe(true);
    expect(w29.fighters[1].hp).toBe(1000);

    // Tick 30 -> NOT cancelled, runs full 150 ticks, keeps only LAST remembered move, starts moving at tick 150
    const w30 = makeFightWorld({ critChance: 0 });
    const ev30 = stepMany(w30, 150, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === 30) return [{ actor: 0, type: 'move', x: 5, z: 0 }]; // overwritten later
      if (t === 80) return [{ actor: 0, type: 'move', x: -5, z: 0 }]; // last remembered move
      return [];
    });
    expect(ev30.some((e) => e.type === 'commit' && e.tick === 30)).toBe(true);
    expect(ev30.some((e) => e.type === 'kep' || e.type === 'whiff' || e.type === 'cancel')).toBe(false);
    expect(ev30.filter((e) => e.type === 'hit')).toHaveLength(6);
    expect(w30.fighters[1].hp).toBe(720);
    // At end of tick 149 (150 ticks [0..149]), actor 0 has NOT moved yet and is still in recovery
    expect(w30.fighters[0].x).toBe(0);
    expect(w30.fighters[0].cast).not.toBeNull();

    // At tick 150, cast finishes and remembered move (-5, 0) executes immediately
    step(w30, []);
    expect(w30.fighters[0].cast).toBeNull();
    expect(w30.fighters[0].state).toBe('move');
    expect(w30.fighters[0].x).toBeLessThan(0);
  });

  it('Rule 4: whiff at tick 21 clears existing kepBank, emits kepLost(whiff), deducts 20 MP, and runs 48t cooldown', () => {
    const world = makeFightWorld({ critChance: 0, unlimitedMp: false });
    // Kẹp #1 at tick 25
    stepMany(world, 30, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === 25) return [{ actor: 0, type: 'move', x: -0.5, z: 0 }];
      return [];
    });
    expect(world.fighters[0].kepBank).toEqual({ targetId: 1, count: 1, lastKepTick: 25 });

    // Wait for cooldown (48 - 30 = 18 ticks remaining), then cast #2 and whiff at tick 21
    stepMany(world, 18);
    const whiffCastStart = world.tick;
    const ev = stepMany(world, 30, (t) => {
      if (t === whiffCastStart) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === whiffCastStart + KEP_LO - 1) return [{ actor: 0, type: 'move', x: 0, z: 0 }];
      return [];
    });

    expect(ev.some((e) => e.type === 'whiff' && e.tick === whiffCastStart + KEP_LO - 1)).toBe(true);
    expect(ev).toContainEqual({
      type: 'kepLost',
      tick: whiffCastStart + KEP_LO - 1,
      actor: 0,
      targetId: 1,
      reason: 'whiff',
    });
    expect(ev.filter((e) => e.type === 'hit')).toHaveLength(0);
    expect(world.fighters[0].mp).toBe(260);
    expect(world.fighters[0].cooldowns.phongLoi).toBe(48 - 29); // 19 left at +30 ticks
    expect(world.fighters[0].kepBank).toBeNull();
  });

  it('Rule 4: kẹp x3, whiff, then kẹp x1 and release only releases 1 kẹp bank', () => {
    const world = makeFightWorld({ critChance: 0, f1: { hp: 2000, maxHp: 2000 } });
    const events: SimEvent[] = [];

    // Kẹp x3
    for (let k = 0; k < 3; k += 1) {
      const start = world.tick;
      events.push(
        ...stepMany(world, 48, (t) => {
          if (t === start) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
          if (t === start + 25) return [{ actor: 0, type: 'move', x: -0.2, z: 0 }];
          return [];
        }),
      );
    }
    expect(world.fighters[0].kepBank).toMatchObject({ targetId: 1, count: 3 });

    // Whiff on 4th cast -> clears kepBank and emits kepLost(whiff)
    const whiffStart = world.tick;
    const evWhiff = stepMany(world, 48, (t) => {
      if (t === whiffStart) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === whiffStart + 15) return [{ actor: 0, type: 'move', x: 0.2, z: 0 }];
      return [];
    });
    expect(evWhiff).toContainEqual({
      type: 'whiff',
      tick: whiffStart + 15,
      actor: 0,
      skillId: 'phongLoi',
    });
    expect(evWhiff).toContainEqual({
      type: 'kepLost',
      tick: whiffStart + 15,
      actor: 0,
      targetId: 1,
      reason: 'whiff',
    });
    expect(world.fighters[0].kepBank).toBeNull();

    // Kẹp x1
    const kep1Start = world.tick;
    events.push(
      ...stepMany(world, 48, (t) => {
        if (t === kep1Start) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
        if (t === kep1Start + 25) return [{ actor: 0, type: 'move', x: -0.1, z: 0 }];
        return [];
      }),
    );
    expect(world.fighters[0].kepBank).toMatchObject({ targetId: 1, count: 1 });

    // Release on next cast -> only releases multiplier=2 (1 kẹp) across 6 hits = 560 total
    const relStart = world.tick;
    const evRel = stepMany(world, 75, (t) => {
      if (t === relStart) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      return [];
    });
    const rels = evRel.filter((e) => e.type === 'kepRelease');
    expect(rels).toHaveLength(1);
    expect(rels[0]).toMatchObject({
      type: 'kepRelease',
      actor: 0,
      targetId: 1,
      count: 1,
      multiplier: 2,
    });
    expect(world.fighters[0].kepBank).toBeNull();
    expect(world.fighters[1].hp).toBe(2000 - 560);
  });

  it('Rule 6: normal attack has no kẹp bank, never emits whiff, cancels anytime, and does not release bank', () => {
    const world = makeFightWorld({ critChance: 0 });
    // Pre-commit move on normal at tick 23 -> 0 dmg, NO whiff
    const evPre = stepMany(world, 30, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'normal' }];
      if (t === 23) return [{ actor: 0, type: 'move', x: -1, z: 0 }];
      return [];
    });
    expect(evPre.some((e) => e.type === 'whiff')).toBe(false);
    expect(evPre.filter((e) => e.type === 'hit')).toHaveLength(0);
    expect(world.fighters[0].kepBank).toBeNull();

    // Bank 1 kẹp on target 1, then cast normal attack to commit (tick 24) and cancel at tick 25
    const wBank = makeFightWorld({ critChance: 0 });
    stepMany(wBank, 50, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === 25) return [{ actor: 0, type: 'move', x: 0.5, z: 0 }];
      return [];
    });
    expect(wBank.fighters[0].kepBank?.count).toBe(1);

    const tNormStart = wBank.tick;
    const evNorm = stepMany(wBank, 30, (t) => {
      if (t === tNormStart) return [{ actor: 0, type: 'skill', skillId: 'normal' }];
      if (t === tNormStart + 25) return [{ actor: 0, type: 'move', x: 0, z: 0 }];
      return [];
    });
    expect(evNorm.some((e) => e.type === 'cancel' && e.skillId === 'normal')).toBe(true);
    expect(evNorm.some((e) => e.type === 'kepRelease' || e.type === 'kepLost')).toBe(false);
    expect(wBank.fighters[1].hp).toBe(950);
    expect(wBank.fighters[0].kepBank?.count).toBe(1);
  });

  it('Rule 5: skill during cast queues 1 slot (overwrite) and fires on natural finish; move clears queue', () => {
    const world = makeFightWorld();
    const events = stepMany(world, 160, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === 10) return [{ actor: 0, type: 'skill', skillId: 'normal' }];
      if (t === 40) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }]; // overwrites normal
      return [];
    });

    const queued = events.filter((e) => e.type === 'queued');
    expect(queued).toHaveLength(2);

    const castStarts = events.filter((e) => e.type === 'castStart');
    expect(castStarts).toHaveLength(2);
    expect(castStarts[1]).toMatchObject({ tick: 150, skillId: 'phongLoi' });

    // Move at tick 31 (post-commit) clears queued skill and defers move until cast ends at tick 150:
    const wCleared = makeFightWorld();
    const evCleared = stepMany(wCleared, 160, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === 10) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === 31) return [{ actor: 0, type: 'move', x: -3, z: 0 }];
      return [];
    });
    expect(evCleared.filter((e) => e.type === 'castStart')).toHaveLength(1);
    expect(wCleared.fighters[0].x).toBeLessThan(0);

    // Move at tick 25 (kẹp window) clears queued skill immediately:
    const wKepClear = makeFightWorld();
    const evKepClear = stepMany(wKepClear, 60, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === 10) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === 25) return [{ actor: 0, type: 'move', x: -3, z: 0 }];
      return [];
    });
    expect(evKepClear.filter((e) => e.type === 'castStart')).toHaveLength(1);
    expect(evKepClear.some((e) => e.type === 'kep')).toBe(true);
  });

  it('Rule 6: move disables auto-attack, target re-enables, natural skill finish resumes auto-attack', () => {
    const world = makeFightWorld();
    const events = stepMany(world, 450, (t) => {
      if (t === 0) return [{ actor: 0, type: 'target', targetId: 1 }];
      if (t === 70) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }]; // queued during 2nd normal
      if (t === 280) return [{ actor: 0, type: 'move', x: 0, z: 1 }]; // cancels after phongLoi resumed normal
      if (t === 350) return [{ actor: 0, type: 'target', targetId: 1 }]; // re-enables auto-attack
      return [];
    });

    const castStarts = events.filter((e) => e.type === 'castStart');
    // tick 0: normal, tick 60: normal, tick 120: phongLoi (queued at 70), tick 270: normal (resumed after phongLoi!),
    // tick 280: move cancels normal and disables autoAttack (nothing during 280..349),
    // tick 350: target re-enables normal, tick 410: normal repeats!
    expect(castStarts.map((e) => [e.tick, e.type === 'castStart' ? e.skillId : ''])).toEqual([
      [0, 'normal'],
      [60, 'normal'],
      [120, 'phongLoi'],
      [270, 'normal'],
      [350, 'normal'],
      [410, 'normal'],
    ]);
  });

  it('Rule 7: insufficient MP emits noMp; cooldown queues skill and executes when cd=0 unless cleared by move', () => {
    // Insufficient MP
    const wNoMp = makeFightWorld({ f0: { mp: 10 } });
    const evNoMp = step(wNoMp, [{ actor: 0, type: 'skill', skillId: 'phongLoi' }]);
    expect(evNoMp).toContainEqual({ type: 'noMp', tick: 0, actor: 0, skillId: 'phongLoi' });
    expect(evNoMp.some((e) => e.type === 'castStart')).toBe(false);

    // Cooldown queue executes when cd hits 0 (kẹp at tick 25, queue at tick 26 -> fires at tick 48)
    const wCdQueue = makeFightWorld();
    const evCdQueue = stepMany(wCdQueue, 60, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === 25) return [{ actor: 0, type: 'move', x: 0.5, z: 0 }];
      if (t === 26) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }]; // on cooldown (23 left)
      return [];
    });
    expect(evCdQueue.some((e) => e.type === 'queued' && e.tick === 26)).toBe(true);
    const starts = evCdQueue.filter((e) => e.type === 'castStart');
    expect(starts).toHaveLength(2);
    expect(starts[1]!.tick).toBe(48);

    // Cooldown queue cleared by subsequent move
    const wCdCancel = makeFightWorld();
    const evCdCancel = stepMany(wCdCancel, 60, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === 25) return [{ actor: 0, type: 'move', x: 0.5, z: 0 }];
      if (t === 26) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === 40) return [{ actor: 0, type: 'move', x: 1, z: 0 }];
      return [];
    });
    expect(evCdCancel.filter((e) => e.type === 'castStart')).toHaveLength(1);
  });

  it('Required: F1->F1 without move starts 2nd cast at exact +150 ticks; with kẹp starts <= tick 60', () => {
    // Without move
    const wNoMove = makeFightWorld();
    const evNoMove = stepMany(wNoMove, 160, (t) => {
      if (t === 0 || t === 10) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      return [];
    });
    const noMoveStarts = evNoMove.filter((e) => e.type === 'castStart');
    expect(noMoveStarts).toHaveLength(2);
    expect(noMoveStarts[1]!.tick - noMoveStarts[0]!.tick).toBe(150);

    // With kẹp at tick 25
    const wKep = makeFightWorld();
    const evKep = stepMany(wKep, 61, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === 25) return [{ actor: 0, type: 'move', x: 0.5, z: 0 }];
      if (t === 26) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      return [];
    });
    const kepStarts = evKep.filter((e) => e.type === 'castStart');
    expect(kepStarts).toHaveLength(2);
    expect(kepStarts[1]!.tick - kepStarts[0]!.tick).toBeLessThanOrEqual(60);
    expect(kepStarts[1]!.tick).toBe(48);
  });

  it('Rule 8: potions heal immediately, clamp to max, do not cancel cast, have 10t cd, unlimited HP potions, blocked when dead', () => {
    const world = makeFightWorld({ f0: { hp: 850, mp: 220 }, unlimitedMp: false });

    // Start cast at tick 0, drink both HP and MP potions during startup (tick 10) without cancelling
    const ev = stepMany(world, 30, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === 10) {
        return [
          { actor: 0, type: 'potion', kind: 'hp' },
          { actor: 0, type: 'potion', kind: 'mp' },
        ];
      }
      if (t === 15) return [{ actor: 0, type: 'potion', kind: 'hp' }]; // on 10t cd -> ignored
      if (t === 20) return [{ actor: 0, type: 'potion', kind: 'hp' }]; // 10 + 10 = 20 -> ready
      return [];
    });

    expect(ev.some((e) => e.type === 'cancel' || e.type === 'whiff')).toBe(false);
    const potions = ev.filter((e) => e.type === 'potion');
    expect(potions).toHaveLength(3);
    expect(potions[0]).toMatchObject({ kind: 'hp', amount: 150, tick: 10 }); // 850 + 200 clamped to 1000
    expect(potions[1]).toMatchObject({ kind: 'mp', amount: 100, tick: 10 }); // 220 - 20 (skill) = 200, +100 = 300
    expect(world.fighters[0].hp).toBe(1000);
    expect(world.fighters[0].mp).toBe(300);
    expect(world.fighters[0].hpPotions).toBe(Infinity);
    expect(world.fighters[0].mpPotions).toBe(29);

    // Drink 100 HP potions consecutively (10-tick spacing) without ever running out
    const wUnlim = makeFightWorld({ f0: { hp: 500 } });
    let count100 = 0;
    for (let i = 0; i < 100; i += 1) {
      wUnlim.fighters[0].hp = 500;
      const e = step(wUnlim, [{ actor: 0, type: 'potion', kind: 'hp' }]);
      if (e.some((evItem) => evItem.type === 'potion' && evItem.kind === 'hp')) count100 += 1;
      stepMany(wUnlim, 9);
    }
    expect(count100).toBe(100);
    expect(wUnlim.fighters[0].hpPotions).toBe(Infinity);

    // Optional finite override still respects limit when configured
    const wFinite = createWorld({
      seed: 1,
      config: { countdownTicks: 0, critChance: 0, hpPotionsPerRound: 5 },
      fighters: [{ id: 0, x: 0, z: 0, hp: 500 }, { id: 1, x: 2, z: 0 }],
    });
    let finiteCount = 0;
    for (let i = 0; i < 8; i += 1) {
      wFinite.fighters[0].hp = 500;
      const e = step(wFinite, [{ actor: 0, type: 'potion', kind: 'hp' }]);
      if (e.some((evItem) => evItem.type === 'potion')) finiteCount += 1;
      stepMany(wFinite, 9);
    }
    expect(finiteCount).toBe(5);
    expect(wFinite.fighters[0].hpPotions).toBe(0);

    // Verify dead fighter cannot drink potion
    const wDead = makeFightWorld({ f1: { hp: 10 } });
    const evDead = stepMany(wDead, 35, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'normal' }];
      if (t === 25) return [{ actor: 1, type: 'potion', kind: 'hp' }];
      return [];
    });
    expect(evDead.some((e) => e.type === 'death' && e.actor === 1 && e.tick === 24)).toBe(true);
    expect(evDead.some((e) => e.type === 'potion' && e.actor === 1)).toBe(false);
  });

  it('Rule 9 & Arena: clamps movement to |x|,|z| <= 19.5 and fighters pass through each other', () => {
    const world = makeFightWorld({
      f0: { x: 18, z: 18 },
      f1: { x: 18, z: 18 },
    });

    stepMany(world, 60, (t) =>
      t === 0 ? [{ actor: 0, type: 'move', x: 50, z: 50 }] : [],
    );

    expect(world.fighters[0].x).toBe(19.5);
    expect(world.fighters[0].z).toBe(19.5);

    // Pass through opponent without collision
    const wPass = makeFightWorld({ f0: { x: -2, z: 0 }, f1: { x: 0, z: 0 } });
    stepMany(wPass, 40, (t) => (t === 0 ? [{ actor: 0, type: 'move', x: 2, z: 0 }] : []));
    expect(wPass.fighters[0].x).toBeCloseTo(2, 4);
  });

  it('Defaults & Edge Cases: default spawn distance 10m, normal cancel at tick 25, move cancels chase without whiff/cancel', () => {
    const wDefault = createWorld({ seed: 1, fighters: [{}, {}] });
    expect(wDefault.fighters[0].id).toBe(0);
    expect(wDefault.fighters[1].id).toBe(1);
    expect(wDefault.fighters[0].x).toBe(-5);
    expect(wDefault.fighters[1].x).toBe(5);
    expect(wDefault.fighters[0].hp).toBe(1000);
    expect(wDefault.fighters[0].mp).toBe(300);
    expect(wDefault.fighters[0].hpPotions).toBe(Infinity);
    expect(wDefault.fighters[0].mpPotions).toBe(30);

    // Normal attack cancel at tick 25 still hits for 50 dmg
    const wNormalCancel = makeFightWorld();
    const evNormalCancel = stepMany(wNormalCancel, 30, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'normal' }];
      if (t === 25) return [{ actor: 0, type: 'move', x: -3, z: 0 }];
      return [];
    });
    expect(evNormalCancel.some((e) => e.type === 'cancel' && e.skillId === 'normal')).toBe(true);
    expect(wNormalCancel.fighters[1].hp).toBe(950);

    // Move during chase stops chase without emitting cancel or whiff
    const wChaseCancel = makeFightWorld({ f0: { x: -10, z: 0 }, f1: { x: 10, z: 0 } });
    const evChase = stepMany(wChaseCancel, 20, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === 5) return [{ actor: 0, type: 'move', x: -15, z: 0 }];
      return [];
    });
    expect(evChase.some((e) => e.type === 'cancel' || e.type === 'whiff' || e.type === 'castStart')).toBe(false);
    expect(wChaseCancel.fighters[0].x).toBeLessThan(-10);

    // Chase dynamically tracks moving target
    const wChaseMoving = makeFightWorld({ f0: { x: 0, z: 0 }, f1: { x: 5, z: 0 } });
    const evChaseMoving = stepMany(wChaseMoving, 100, (t) => {
      if (t === 0) {
        return [
          { actor: 0, type: 'skill', skillId: 'phongLoi' },
          { actor: 1, type: 'move', x: 7, z: 0 },
        ];
      }
      return [];
    });
    expect(evChaseMoving.some((e) => e.type === 'castStart')).toBe(true);
  });

  it('Required: kẹp x4 + 5th cast release (crit=0) deals 200,200,200,200,200,400 at cast ticks 30/36/42/48/54/66, resets bank, next cast is x1', () => {
    const world = makeFightWorld({ critChance: 0, f1: { hp: 2500, maxHp: 2500 } });
    const events: SimEvent[] = [];

    // Kẹp x4 at cast tick 25 (cast starts at 0, 48, 96, 144; release cast starts at 192 -> commits at 222)
    let releaseStarted = false;
    for (let t = 0; t < 350; t += 1) {
      const cmds: Command[] = [];
      const f0 = world.fighters[0];
      const bankCount = f0.kepBank?.count ?? 0;
      if (bankCount < 4 && f0.cast !== null && f0.cast.tick === 24) {
        cmds.push({ actor: 0, type: 'move', x: 0.2, z: 0 });
      } else if (!releaseStarted && f0.cast === null && f0.queuedSkillId === null) {
        cmds.push({ actor: 0, type: 'skill', skillId: 'phongLoi' });
        if (bankCount >= 4 && (f0.cooldowns.phongLoi ?? 0) <= 1) {
          releaseStarted = true;
        }
      }
      const ev = step(world, cmds);
      if (bankCount >= 4 && ev.some((e) => e.type === 'castStart')) {
        releaseStarted = true;
      }
      events.push(...ev);
    }

    const keps = events.filter((e) => e.type === 'kep');
    expect(keps).toHaveLength(4);
    expect(keps[3]).toEqual({ type: 'kep', tick: 169, actor: 0, targetId: 1, count: 4 });

    const releases = events.filter((e) => e.type === 'kepRelease');
    expect(releases).toHaveLength(1);
    const releaseTick = releases[0]!.tick;
    expect(releaseTick).toBe(192 + 30); // 222
    expect(releases[0]).toEqual({
      type: 'kepRelease',
      tick: 222,
      actor: 0,
      targetId: 1,
      count: 4,
      multiplier: 5,
    });

    // Release hits from the 5th cast explode at cast ticks 30, 36, 42, 48, 54, 66 (world ticks 222..258)
    const releaseCastStart = 192;
    const hits = events.filter((e) => e.type === 'hit');
    expect(
      hits.map((h) => [
        h.tick - releaseCastStart,
        h.type === 'hit' ? h.dmg : 0,
        h.type === 'hit' ? h.multiplier : 0,
      ]),
    ).toEqual([
      [30, 200, 5],
      [36, 200, 5],
      [42, 200, 5],
      [48, 200, 5],
      [54, 200, 5],
      [66, 400, 5],
    ]);
    // Event order at commit tick 222: commit -> kepRelease -> hit #0
    const tick222Types = events.filter((e) => e.tick === 222).map((e) => e.type);
    expect(tick222Types).toEqual(['commit', 'kepRelease', 'hit']);
    expect(world.fighters[0].kepBank).toBeNull();
    expect(world.fighters[1].hp).toBe(2500 - 1400);

    // Next skill cast after release finishes uses x1 multiplier (40x5 + 80 = 280) and emits no kepRelease
    const nextStart = world.tick;
    const evNext = stepMany(world, 80, (t) =>
      t === nextStart ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : [],
    );
    expect(evNext.some((e) => e.type === 'kepRelease')).toBe(false);
    const nextHits = evNext.filter((e) => e.type === 'hit');
    expect(
      nextHits.map((h) => [
        h.tick - nextStart,
        h.type === 'hit' ? h.dmg : 0,
        h.type === 'hit' ? h.multiplier : 0,
      ]),
    ).toEqual([
      [30, 40, 1],
      [36, 40, 1],
      [42, 40, 1],
      [48, 40, 1],
      [54, 40, 1],
      [66, 80, 1],
    ]);
  });

  it('Required: kẹp does NOT advance RNG for crit; crit rolls per hit at explosion (x1.75 on top of multiplier)', () => {
    // 1. Kẹp never rolls crit (rngState unchanged during kẹp)
    const wNoRng = makeFightWorld({ seed: 123, critChance: 0.5 });
    const initialRng = wNoRng.rngState;
    stepMany(wNoRng, 30, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === 25) return [{ actor: 0, type: 'move', x: 0.1, z: 0 }];
      return [];
    });
    expect(wNoRng.fighters[0].kepBank?.count).toBe(1);
    expect(wNoRng.rngState).toBe(initialRng);

    // 2. critChance=1 on kẹp x4 release -> each hit x5 x1.75 (350, 350, 350, 350, 350, 700)
    const wCrit = makeFightWorld({ seed: 1, critChance: 1, f1: { hp: 3000, maxHp: 3000 } });
    const evCrit: SimEvent[] = [];
    let critReleaseStarted = false;
    for (let t = 0; t < 270; t += 1) {
      const cmds: Command[] = [];
      const f0 = wCrit.fighters[0];
      const bankCount = f0.kepBank?.count ?? 0;
      if (bankCount < 4 && f0.cast !== null && f0.cast.tick === 24) {
        cmds.push({ actor: 0, type: 'move', x: 0.2, z: 0 });
      } else if (!critReleaseStarted && f0.cast === null && f0.queuedSkillId === null) {
        cmds.push({ actor: 0, type: 'skill', skillId: 'phongLoi' });
      }
      const ev = step(wCrit, cmds);
      if (bankCount >= 4 && ev.some((e) => e.type === 'castStart')) {
        critReleaseStarted = true;
      }
      evCrit.push(...ev);
    }
    const hits = evCrit.filter((e) => e.type === 'hit');
    expect(hits).toHaveLength(6);
    expect(hits.every((h) => h.type === 'hit' && h.crit && h.multiplier === 5)).toBe(true);
    expect(hits.map((h) => (h.type === 'hit' ? h.dmg : 0))).toEqual([350, 350, 350, 350, 350, 700]);
  });

  it('Required: kẹp target A x2 then kẹp target B emits kepLost(switch) and resets B bank count=1', () => {
    const world = makeFightWorld({
      critChance: 0,
      f0: { x: 0, z: 0 },
      f1: { x: 2, z: 0 },
      extraFighters: [{ id: 2, x: -2, z: 0 }],
    });

    const events: SimEvent[] = [];
    // Kẹp A (id 1) x2
    for (let k = 0; k < 2; k += 1) {
      const start = world.tick;
      events.push(
        ...stepMany(world, 48, (t) => {
          if (t === start) {
            return [
              { actor: 0, type: 'target', targetId: 1 },
              { actor: 0, type: 'skill', skillId: 'phongLoi' },
            ];
          }
          if (t === start + 25) return [{ actor: 0, type: 'move', x: 0, z: 0 }];
          return [];
        }),
      );
    }
    expect(world.fighters[0].kepBank).toMatchObject({ targetId: 1, count: 2 });

    // Switch target to B (id 2) and kẹp B once
    const bStart = world.tick;
    events.push(
      ...stepMany(world, 30, (t) => {
        if (t === bStart) {
          return [
            { actor: 0, type: 'target', targetId: 2 },
            { actor: 0, type: 'skill', skillId: 'phongLoi' },
          ];
        }
        if (t === bStart + 25) return [{ actor: 0, type: 'move', x: 0, z: 0 }];
        return [];
      }),
    );

    const switchLost = events.find((e) => e.type === 'kepLost');
    expect(switchLost).toEqual({
      type: 'kepLost',
      tick: bStart + 25,
      actor: 0,
      targetId: 1,
      reason: 'switch',
    });
    expect(world.fighters[0].kepBank).toMatchObject({ targetId: 2, count: 1 });
  });

  it('Required: kẹp A then commit onto B emits kepLost(wrongTarget) and B takes only normal hits', () => {
    const world = makeFightWorld({
      critChance: 0,
      f0: { x: 0, z: 0 },
      f1: { x: 2, z: 0 },
      extraFighters: [{ id: 2, x: -2, z: 0 }],
    });

    const events: SimEvent[] = [];
    events.push(
      ...stepMany(world, 48, (t) => {
        if (t === 0) {
          return [
            { actor: 0, type: 'target', targetId: 1 },
            { actor: 0, type: 'skill', skillId: 'phongLoi' },
          ];
        }
        if (t === 25) return [{ actor: 0, type: 'move', x: 0, z: 0 }];
        return [];
      }),
    );
    expect(world.fighters[0].kepBank).toMatchObject({ targetId: 1, count: 1 });

    // Commit onto B (id 2)
    const evCommitB = stepMany(world, 75, (t) => {
      if (t === 48) {
        return [
          { actor: 0, type: 'target', targetId: 2 },
          { actor: 0, type: 'skill', skillId: 'phongLoi' },
        ];
      }
      return [];
    });

    expect(evCommitB).toContainEqual({
      type: 'kepLost',
      tick: 78,
      actor: 0,
      targetId: 1,
      reason: 'wrongTarget',
    });
    expect(evCommitB.some((e) => e.type === 'kepRelease')).toBe(false);
    expect(world.fighters[0].kepBank).toBeNull();
    expect(world.fighters[2]!.hp).toBe(1000 - 280);
  });

  it('Required: kẹp bank expires after 481 ticks (expire), still releases after 479 ticks', () => {
    // Subcase A: wait 481 ticks after kẹp -> kepLost(expire)
    const wExp = makeFightWorld({ critChance: 0 });
    stepMany(wExp, 26, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === 25) return [{ actor: 0, type: 'move', x: 0, z: 0 }];
      return [];
    });
    expect(wExp.fighters[0].kepBank?.lastKepTick).toBe(25);
    expect(wExp.tick).toBe(26);

    // Wait 480 ticks (up through world.tick = 505): 505 - 25 = 480 <= 480 -> still active
    const ev480 = stepMany(wExp, 480);
    expect(ev480.some((e) => e.type === 'kepLost')).toBe(false);
    expect(wExp.fighters[0].kepBank).not.toBeNull();

    // 481st tick after kẹp (world.tick = 506): 506 - 25 = 481 > 480 -> expire!
    const ev481 = step(wExp, []);
    expect(ev481).toContainEqual({
      type: 'kepLost',
      tick: 506,
      actor: 0,
      targetId: 1,
      reason: 'expire',
    });
    expect(wExp.fighters[0].kepBank).toBeNull();

    // Subcase B: commit release at exact 479 ticks after kẹp (kẹp at 25 -> cast at 474 -> commit at 504)
    const wRel = makeFightWorld({ critChance: 0, f1: { hp: 2000, maxHp: 2000 } });
    stepMany(wRel, 26, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === 25) return [{ actor: 0, type: 'move', x: 0, z: 0 }];
      return [];
    });
    const evRel = stepMany(wRel, 520, (t) => {
      if (t === 474) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      return [];
    });
    expect(evRel.some((e) => e.type === 'kepLost')).toBe(false);
    expect(evRel).toContainEqual({
      type: 'kepRelease',
      tick: 504,
      actor: 0,
      targetId: 1,
      count: 1,
      multiplier: 2,
    });
    expect(wRel.fighters[1].hp).toBe(2000 - 560);
  });

  it('Required: death of holder or target emits kepLost(death) and clears bank', () => {
    // Subcase A: target dies from normal attack while attacker holds kepBank -> kepLost(death)
    const wTargetDies = makeFightWorld({ critChance: 0, f1: { hp: 50 } });
    const evT = stepMany(wTargetDies, 90, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === 25) return [{ actor: 0, type: 'move', x: 0, z: 0 }];
      if (t === 26) return [{ actor: 0, type: 'skill', skillId: 'normal' }];
      return [];
    });
    expect(evT.some((e) => e.type === 'death' && e.actor === 1)).toBe(true);
    expect(evT).toContainEqual({
      type: 'kepLost',
      tick: 50,
      actor: 0,
      targetId: 1,
      reason: 'death',
    });
    expect(wTargetDies.fighters[0].kepBank).toBeNull();

    // Subcase B: holder dies while holding kepBank -> kepLost(death)
    const wHolderDies = makeFightWorld({ critChance: 0, f0: { hp: 50 } });
    const evH = stepMany(wHolderDies, 60, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      if (t === 25) return [{ actor: 0, type: 'move', x: 0, z: 0 }];
      if (t === 26) return [{ actor: 1, type: 'skill', skillId: 'normal' }];
      return [];
    });
    expect(evH.some((e) => e.type === 'death' && e.actor === 0)).toBe(true);
    expect(evH).toContainEqual({
      type: 'kepLost',
      tick: 50,
      actor: 0,
      targetId: 1,
      reason: 'death',
    });
    expect(wHolderDies.fighters[0].kepBank).toBeNull();
  });

  it('Required: MP limit allows at most 15 kẹps with 300 MP (20 MP each) when unlimitedMp=false', () => {
    const world = makeFightWorld({ critChance: 0, unlimitedMp: false, f0: { mp: 300, maxMp: 300 } });
    const events: SimEvent[] = [];

    for (let i = 0; i < 16; i += 1) {
      const start = world.tick;
      events.push(
        ...stepMany(world, 48, (t) => {
          if (t === start) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
          if (t === start + 25) return [{ actor: 0, type: 'move', x: 0, z: 0 }];
          return [];
        }),
      );
    }

    expect(events.filter((e) => e.type === 'kep')).toHaveLength(15);
    expect(events.filter((e) => e.type === 'noMp')).toHaveLength(1);
    expect(world.fighters[0].mp).toBe(0);
    expect(world.fighters[0].kepBank?.count).toBe(15);
  });

  it('Required (08d): unlimitedMp defaults to true, keeps MP at 300 across 100 casts/kẹps/whiffs while still checking < mpCost', () => {
    const world = makeFightWorld({
      critChance: 0,
      f0: { mp: 300, maxMp: 300 },
      f1: { hp: 50000, maxHp: 50000 },
    });
    expect(world.config.unlimitedMp).toBe(true);

    let castCount = 0;
    for (let i = 0; i < 100; i += 1) {
      const start = world.tick;
      const evs = stepMany(world, 48, (t) => {
        if (t === start) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
        if (i % 3 === 0 && t === start + 25) return [{ actor: 0, type: 'move', x: 0, z: 0 }]; // kẹp
        if (i % 3 === 1 && t === start + 15) return [{ actor: 0, type: 'move', x: 0, z: 0 }]; // whiff
        return [];
      });
      // For full cast (i % 3 === 2), wait until duration=150 finishes before next cast
      if (i % 3 === 2) {
        stepMany(world, 102);
      }
      castCount += evs.filter((e) => e.type === 'castStart').length;
      expect(world.fighters[0].mp).toBe(300);
    }
    expect(castCount).toBe(100);
    expect(world.fighters[0].mp).toBe(300);

    // Still checks mp < mpCost even when unlimitedMp is true
    const wInsufficient = makeFightWorld({ f0: { mp: 10, maxMp: 300 } });
    expect(wInsufficient.config.unlimitedMp).toBe(true);
    const evNoMp = step(wInsufficient, [{ actor: 0, type: 'skill', skillId: 'phongLoi' }]);
    expect(evNoMp).toContainEqual({ type: 'noMp', tick: 0, actor: 0, skillId: 'phongLoi' });
    expect(evNoMp.some((e) => e.type === 'castStart')).toBe(false);
  });

  it('Required Scenario: kẹp x4 + xả kills non-healing 1000 HP, defender can drink potions between hits (cd=10t), and kẹp x6 shocks through 10t healing', () => {
    // 1. 2 raw F1 casts (đánh chay) cannot kill 1000 HP defender
    const wChay2 = makeFightWorld({ critChance: 0 });
    stepMany(wChay2, 310, (t) => {
      if (t === 0 || t === 150) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
      return [];
    });
    expect(wChay2.fighters[1].hp).toBe(1000 - 560);
    expect(wChay2.fighters[1].state).not.toBe('dead');

    // 2. Kẹp x4 + xả kills 1000 HP non-healing opponent across hits #0..#4 (5*200 = 1000, hit #5 discarded)
    const wKepNoHeal = makeFightWorld({ critChance: 0 });
    const evNoHeal: SimEvent[] = [];
    for (let t = 0; t < 300 && wKepNoHeal.phase === 'fighting'; t += 1) {
      const cmds: Command[] = [];
      const f0 = wKepNoHeal.fighters[0];
      if ((f0.kepBank?.count ?? 0) < 4 && f0.cast !== null && f0.cast.tick === 24) {
        cmds.push({ actor: 0, type: 'move', x: 0.2, z: 0 });
      } else if (f0.cast === null && f0.queuedSkillId === null) {
        cmds.push({ actor: 0, type: 'skill', skillId: 'phongLoi' });
      }
      evNoHeal.push(...step(wKepNoHeal, cmds));
    }
    const rel = evNoHeal.find((e) => e.type === 'kepRelease');
    const death = evNoHeal.find((e) => e.type === 'death' && e.actor === 1);
    expect(rel).toMatchObject({ type: 'kepRelease', count: 4, multiplier: 5 });
    expect(death).toBeDefined();
    expect(death!.tick).toBe(192 + 54); // 246 (5th hit: 200*5 = 1000)
    expect(evNoHeal.filter((e) => e.type === 'hit')).toHaveLength(5);

    // 3. Defender being released on (kẹp x4 -> x5, 200x5+400=1400) CAN drink HP potions between hits (cd=10t -> heals 4x200=800) and survive with 400 HP
    const wHealBetween = makeFightWorld({ critChance: 0 });
    const evHeal: SimEvent[] = [];
    let healReleaseStarted = false;
    for (let t = 0; t <= 260 && wHealBetween.phase === 'fighting'; t += 1) {
      const cmds: Command[] = [];
      const atk = wHealBetween.fighters[0];
      const def = wHealBetween.fighters[1];
      const bankCount = atk.kepBank?.count ?? 0;
      if (bankCount < 4 && atk.cast !== null && atk.cast.tick === 24) {
        cmds.push({ actor: 0, type: 'move', x: 0.2, z: 0 });
      } else if (!healReleaseStarted && atk.cast === null && atk.queuedSkillId === null) {
        cmds.push({ actor: 0, type: 'skill', skillId: 'phongLoi' });
      }
      if (def.hp > 0 && def.hp <= def.maxHp - wHealBetween.config.hpPotionHeal && def.hpPotionCd <= 1 && def.hpPotions > 0) {
        cmds.push({ actor: 1, type: 'potion', kind: 'hp' });
      }
      const ev = step(wHealBetween, cmds);
      if (bankCount >= 4 && ev.some((e) => e.type === 'castStart')) {
        healReleaseStarted = true;
      }
      evHeal.push(...ev);
    }
    expect(wHealBetween.fighters[1].state).not.toBe('dead');
    expect(wHealBetween.fighters[1].hp).toBe(400);
    expect(evHeal.filter((e) => e.type === 'potion' && e.actor === 1 && e.kind === 'hp')).toHaveLength(4);

    // 4. Kẹp x6 (multiplier x7 -> 280x5 + 560 = 1960) kills optimal 10t-healing defender while raw F1 spam cannot in 30s
    const maxTicks30s = 30 * 60;
    const wChayPot = makeFightWorld({ seed: 42, critChance: 0.1 });
    for (let t = 0; t < maxTicks30s && wChayPot.phase === 'fighting'; t += 1) {
      const cmds: Command[] = [];
      const atk = wChayPot.fighters[0];
      const def = wChayPot.fighters[1];
      if (atk.mp <= 100 && atk.mpPotionCd === 0 && atk.mpPotions > 0) {
        cmds.push({ actor: 0, type: 'potion', kind: 'mp' });
      }
      if (atk.cast === null && (atk.cooldowns.phongLoi ?? 0) === 0) {
        cmds.push({ actor: 0, type: 'skill', skillId: 'phongLoi' });
      }
      if (def.hp > 0 && def.hp <= def.maxHp - wChayPot.config.hpPotionHeal && def.hpPotionCd === 0 && def.hpPotions > 0) {
        cmds.push({ actor: 1, type: 'potion', kind: 'hp' });
      }
      step(wChayPot, cmds);
    }
    expect(wChayPot.phase).toBe('fighting');
    expect(wChayPot.fighters[1].hp).toBeGreaterThan(0);

    const wKep6Pot = makeFightWorld({ seed: 42, critChance: 0 });
    let killTick = -1;
    for (let t = 0; t < maxTicks30s && wKep6Pot.phase === 'fighting'; t += 1) {
      const cmds: Command[] = [];
      const atk = wKep6Pot.fighters[0];
      const def = wKep6Pot.fighters[1];
      if ((atk.kepBank?.count ?? 0) < 6 && atk.cast !== null && atk.cast.tick === 24) {
        cmds.push({ actor: 0, type: 'move', x: 0.2, z: 0 });
      } else if (atk.cast === null && atk.queuedSkillId === null && (atk.cooldowns.phongLoi ?? 0) === 0) {
        cmds.push({ actor: 0, type: 'skill', skillId: 'phongLoi' });
      }
      if (def.hp > 0 && def.hp <= def.maxHp - wKep6Pot.config.hpPotionHeal && def.hpPotionCd === 0 && def.hpPotions > 0) {
        cmds.push({ actor: 1, type: 'potion', kind: 'hp' });
      }
      const ev = step(wKep6Pot, cmds);
      const d = ev.find((e) => e.type === 'death' && e.actor === 1);
      if (d) {
        killTick = d.tick;
        break;
      }
    }
    expect(killTick).toBeGreaterThan(0);
    expect(wKep6Pot.fighters[1].state).toBe('dead');
  });

  it('Right-click target command (autoAttack=false) selects target without starting normal auto-attack or interrupting movement', () => {
    const world = makeFightWorld({ f0: { x: 0, z: 0 }, f1: { x: 2, z: 0 } });
    const ev = stepMany(world, 40, (t) => {
      if (t === 0) return [{ actor: 0, type: 'move', x: -5, z: 0 }];
      if (t === 5) return [{ actor: 0, type: 'target', targetId: 1, autoAttack: false }];
      return [];
    });
    expect(world.fighters[0].targetId).toBe(1);
    expect(world.fighters[0].autoAttack).toBe(false);
    expect(ev.some((e) => e.type === 'castStart')).toBe(false);
    expect(world.fighters[0].x).toBeLessThan(0);

    // Next F1 skill uses the selected target
    step(world, [{ actor: 0, type: 'skill', skillId: 'phongLoi' }]);
    expect(world.fighters[0].state === 'chase' || world.fighters[0].state === 'startup').toBe(true);
    expect(world.fighters[0].targetId).toBe(1);
  });

  it('Required Determinism: identical seed + kẹp/release/switch commands produce identical state & snapshot', () => {
    const run = (seed: number) => {
      const world = makeFightWorld({
        seed,
        critChance: 0.25,
        f1: { hp: 3000, maxHp: 3000 },
      });
      const events: SimEvent[] = [];
      for (let t = 0; t < 300; t += 1) {
        const cmds: Command[] = [];
        const f0 = world.fighters[0];
        if ((f0.kepBank?.count ?? 0) < 3 && f0.cast !== null && f0.cast.tick === 24) {
          cmds.push({ actor: 0, type: 'move', x: 0.3, z: 0 });
        } else if (f0.cast === null && f0.queuedSkillId === null && (f0.cooldowns.phongLoi ?? 0) === 0) {
          cmds.push({ actor: 0, type: 'skill', skillId: 'phongLoi' });
        }
        events.push(...step(world, cmds));
      }
      return { events, snap: snapshot(world), bank: world.fighters[0].kepBank };
    };

    const rA = run(77);
    const rB = run(77);
    const rDiff = run(999);
    expect(rA.events).toEqual(rB.events);
    expect(rA.snap).toBe(rB.snap);
    expect(rA.events).not.toEqual(rDiff.events);
  });
});
