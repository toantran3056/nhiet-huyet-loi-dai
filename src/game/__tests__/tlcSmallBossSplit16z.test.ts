import { describe, expect, it } from 'vitest';
import { createWorld } from '../../sim';
import { TLC_BOSS_IDS } from '../../sim/config';
import type { BossState, FighterState, World } from '../../sim/types';
import {
  TLC_SPLIT_COOLDOWN_TICKS,
  TLC_SPLIT_MAX_TICKS,
  createTlcAiBrain,
  evaluateTlcSmallBossSplit,
} from '../aiTlc';

type Spec = { id: number; teamId: 0 | 1; tier: 'easy' | 'normal' | 'hard' | 'superHard'; x: number; z: number };

function build(specs: Spec[]): { world: World; boss: BossState } {
  const world = createWorld({
    seed: 1616,
    config: { mode: 'theLucChien', tlcWaitTicks: 0 },
    fighters: specs.map((s) => ({
      id: s.id,
      teamId: s.teamId,
      characterId: 'thietThuong',
      tier: s.tier,
      x: s.x,
      z: s.z,
    })) as never,
  });
  world.phase = 'fighting';
  world.tick = 2000;
  const boss = world.bosses.find((b) => b.id === TLC_BOSS_IDS.rightSmall)!;
  return { world, boss };
}

const f = (w: World, id: number): FighterState => w.fighters.find((x) => x.id === id)!;

// Team 0 raids the right small boss; team 1 is parked far away on the opposite side.
const base = (bx: number): Spec[] => [
  { id: 0, teamId: 0, tier: 'hard', x: bx - 20, z: 0 },
  { id: 1, teamId: 0, tier: 'hard', x: bx - 22, z: 3 },
  { id: 2, teamId: 1, tier: 'hard', x: -45, z: 0 },
  { id: 3, teamId: 1, tier: 'hard', x: -45, z: 3 },
];

describe('16z: Hard/SuperHard small boss split', () => {
  const bossX = createWorld({
    seed: 1,
    config: { mode: 'theLucChien', tlcWaitTicks: 0 },
    fighters: [
      { id: 0, teamId: 0, characterId: 'thietThuong', tier: 'hard', x: 0, z: 0 },
      { id: 1, teamId: 1, characterId: 'thietThuong', tier: 'hard', x: 5, z: 0 },
    ],
  }).bosses.find((b) => b.id === TLC_BOSS_IDS.rightSmall)!.x;

  it('1) starts when the enemy is far away', () => {
    const { world, boss } = build(base(bossX));
    const r = evaluateTlcSmallBossSplit(f(world, 0), world, false);
    expect(r.active).toBe(true);
    expect(r.bossId).toBe(boss.id);
  });

  it('2) does not start with an enemy within 18m of the boss', () => {
    const specs = base(bossX);
    specs[2] = { id: 2, teamId: 1, tier: 'hard', x: bossX - 15, z: 0 };
    const { world } = build(specs);
    // keep the lone enemy out of the squad radius of the candidate
    f(world, 2).x = bossX + 15;
    expect(evaluateTlcSmallBossSplit(f(world, 0), world, false).active).toBe(false);
  });

  it('3) does not start with low HP (hard < 70%)', () => {
    const { world } = build(base(bossX));
    const me = f(world, 0);
    me.hp = Math.floor(me.maxHp * 0.65);
    expect(evaluateTlcSmallBossSplit(me, world, false).active).toBe(false);
    me.hp = me.maxHp;
    expect(evaluateTlcSmallBossSplit(me, world, false).active).toBe(true);
  });

  it('4) elects 1 bot per team, 2 when the boss is at or below 35%', () => {
    const specs: Spec[] = [
      { id: 0, teamId: 0, tier: 'hard', x: bossX - 20, z: 0 },
      { id: 1, teamId: 0, tier: 'hard', x: bossX - 22, z: 3 },
      { id: 4, teamId: 0, tier: 'hard', x: bossX - 24, z: 6 },
      { id: 2, teamId: 1, tier: 'hard', x: -45, z: 0 },
      { id: 3, teamId: 1, tier: 'hard', x: -45, z: 3 },
      { id: 5, teamId: 1, tier: 'hard', x: -45, z: 6 },
    ];
    const { world, boss } = build(specs);
    const count = (): number =>
      [0, 1, 4].filter((id) => evaluateTlcSmallBossSplit(f(world, id), world, false).active).length;
    expect(count()).toBe(1);
    expect(evaluateTlcSmallBossSplit(f(world, 0), world, false).active).toBe(true); // closest wins
    boss.hp = Math.floor(boss.maxHp * 0.3);
    expect(count()).toBe(2);
  });

  it('5) gives up when an enemy gets within 9m, then respects the 10s cooldown', () => {
    const { world, boss } = build(base(bossX));
    const targets: number[] = [];
    const brain = createTlcAiBrain({
      difficulty: 'hard',
      actorId: 0,
      seed: 5,
      execCombat: (obs) => {
        targets.push(obs.opponent.id);
        return [];
      },
      evalPotionOnly: () => null,
      resetCombatState: () => {},
    });
    const me = f(world, 0);
    const run = (n: number): void => {
      for (let i = 0; i < n; i += 1) {
        const cmds = brain.nextCommands(world);
        for (const c of cmds) if (c.type === 'target') targets.push(c.targetId);
        world.tick += 1;
      }
    };
    run(20);
    expect(targets).toContain(boss.id);
    // enemy appears 8m from the raider -> abandoned
    const enemy = f(world, 2);
    enemy.x = me.x + 8;
    enemy.z = me.z;
    targets.length = 0;
    run(20);
    expect(evaluateTlcSmallBossSplit(me, world, true, 2000).active).toBe(false);
    expect(targets).not.toContain(boss.id);
    // enemy leaves; cooldown keeps the brain from re-splitting for 750 ticks
    enemy.x = -45;
    enemy.z = 0;
    const resumeBase = world.tick;
    targets.length = 0;
    run(300);
    expect(world.tick - resumeBase).toBeLessThan(TLC_SPLIT_COOLDOWN_TICKS);
    expect(targets).not.toContain(boss.id);
    run(TLC_SPLIT_COOLDOWN_TICKS);
    expect(targets).toContain(boss.id);
  });

  it('5b) time-out after 40s only while the boss is above 20%', () => {
    const { world, boss } = build(base(bossX));
    const me = f(world, 0);
    world.tick = 6000;
    expect(evaluateTlcSmallBossSplit(me, world, true, world.tick - TLC_SPLIT_MAX_TICKS - 1).active).toBe(false);
    boss.hp = Math.floor(boss.maxHp * 0.15);
    expect(evaluateTlcSmallBossSplit(me, world, true, world.tick - TLC_SPLIT_MAX_TICKS - 1).active).toBe(true);
  });

  it('6) Normal / Easy bots never split', () => {
    const specs = base(bossX);
    specs[0]!.tier = 'normal';
    specs[1]!.tier = 'easy';
    const { world, boss } = build(specs);
    boss.hp = Math.floor(boss.maxHp * 0.2);
    expect(evaluateTlcSmallBossSplit(f(world, 0), world, false).active).toBe(false);
    expect(evaluateTlcSmallBossSplit(f(world, 1), world, false).active).toBe(false);
    expect(evaluateTlcSmallBossSplit(f(world, 0), world, true).active).toBe(false);
  });

  it('7) real Hard brain targets the enemy small boss id while split is active', () => {
    const { world, boss } = build(base(bossX));
    const seen: number[] = [];
    const brain = createTlcAiBrain({
      difficulty: 'hard',
      actorId: 0,
      seed: 9,
      execCombat: (obs) => {
        seen.push(obs.opponent.id);
        return [];
      },
      evalPotionOnly: () => null,
      resetCombatState: () => {},
    });
    const targets: number[] = [];
    for (let i = 0; i < 30; i += 1) {
      for (const c of brain.nextCommands(world)) if (c.type === 'target') targets.push(c.targetId);
      world.tick += 1;
    }
    expect([...targets, ...seen].every((id) => id === boss.id)).toBe(true);
    expect(targets.length + seen.length).toBeGreaterThan(0);
  });
});
