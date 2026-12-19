import { describe, expect, it } from 'vitest';
import {
  TAM_LO_OBJ_ARRIVE_HORIZON_SEC,
  TAM_LO_OBJ_WAIT_MAX_SEC,
  estimateTamLoBossGroupFight,
  shouldCommitTamLoBoss,
  shouldGiveUpTamLoObjectiveWait,
} from '../aiTamLoJungle';
import {
  TAM_LO_TASK_FAR_FACTOR,
  TAM_LO_TASK_VALUE,
  pickTamLoTask,
  shouldSwitchTamLoTask,
  tamLoTaskDistanceFactor,
  tamLoTaskScore,
} from '../aiTamLoPriority';
import { buildScenario31, longestHitRun, runScenario31, TPS, type Boss31, type Opts31, type Result31 } from './tamLoAi31.harness';

// 31: hard bots finish boss fights they are in (group fights count human players), do not idle at a pit, and weigh
// jobs by distance (near first) unless the far job is urgent. Hand-built scenarios, <= 14s sim each.

const SEEDS = [3101, 3117] as const;

function summary(r: Result31): string {
  const parts = [`bossDead=${(r.bossDeadTick / TPS).toFixed(2)} humanArrive=${(r.humanArriveTick / TPS).toFixed(2)} humanHit=${(r.humanFirstHit / TPS).toFixed(2)}`];
  for (const tr of r.traces.values()) {
    parts.push(
      `bot${tr.id}: hit=${(tr.firstBossHit / TPS).toFixed(2)} n=${tr.bossHitTicks.length} run=${(longestHitRun(tr.bossHitTicks, 2 * TPS) / TPS).toFixed(1)} left=${(tr.leftTick / TPS).toFixed(2)} assigned=${(tr.defendAssignedTick / TPS).toFixed(2)} defend=${(tr.defendTick / TPS).toFixed(2)} gaveUp=${(tr.gaveUpTick / TPS).toFixed(2)}`,
    );
  }
  return parts.join(' | ');
}

function run(id: 'a' | 'b' | 'c' | 'd' | 'e', seed: number, boss: Boss31, opts: Opts31 = {}): { r: Result31; bossBots: readonly number[] } {
  const sw = buildScenario31(id, seed, boss, opts);
  const r = runScenario31(sw, seed);
  console.log(`31-${id}-${boss}-${seed}${JSON.stringify(opts) === '{}' ? '' : JSON.stringify(opts)} ${summary(r)}`);
  return { r, bossBots: sw.bossBots };
}

/** The bot stayed at the boss: never > 14m from the pit after its first hit before the boss died. */
function stayed(r: Result31, id: number): boolean {
  const tr = r.traces.get(id)!;
  if (tr.firstBossHit < 0) return false;
  return tr.leftTick < 0 || (r.bossDeadTick >= 0 && tr.leftTick >= r.bossDeadTick);
}

/** (b)(c) rule: stays until the boss dies, or keeps dealing damage >= 12s in a row (gaps <= 2s). */
function finishedOrLongRun(r: Result31, id: number): boolean {
  const tr = r.traces.get(id)!;
  return stayed(r, id) && (r.bossDeadTick >= 0 || longestHitRun(tr.bossHitTicks, 2 * TPS) >= 12 * TPS - 24);
}

describe('31 priority by distance (pure)', () => {
  it('distance factor: 1.0 within 12m, 0.5 from 60m, linear between', () => {
    expect(tamLoTaskDistanceFactor(0)).toBe(1);
    expect(tamLoTaskDistanceFactor(12)).toBe(1);
    expect(tamLoTaskDistanceFactor(36)).toBeCloseTo(0.75, 6);
    expect(tamLoTaskDistanceFactor(60)).toBe(TAM_LO_TASK_FAR_FACTOR);
    expect(tamLoTaskDistanceFactor(150)).toBe(TAM_LO_TASK_FAR_FACTOR);
  });
  it('the job in progress keeps +40%; a far non-urgent call never beats a boss fight at hand', () => {
    expect(tamLoTaskScore({ kind: 'camp', distM: 3, current: true })).toBeCloseTo(TAM_LO_TASK_VALUE.camp * 1.4, 6);
    expect(shouldSwitchTamLoTask({ kind: 'bossViking', distM: 3 }, { kind: 'defendTower', distM: 5 })).toBe(false);
    expect(shouldSwitchTamLoTask({ kind: 'bossViking', distM: 3 }, { kind: 'pushTower', distM: 0 })).toBe(false);
    expect(shouldSwitchTamLoTask({ kind: 'camp', distM: 3 }, { kind: 'defendTower', distM: 5 })).toBe(true);
    expect(shouldSwitchTamLoTask({ kind: 'camp', distM: 3 }, { kind: 'defendTower', distM: 40 })).toBe(false);
  });
  it('urgent jobs ignore distance and outrank any local job', () => {
    for (const local of ['bossBacHai', 'bossViking', 'buffCamp', 'camp'] as const) {
      expect(shouldSwitchTamLoTask({ kind: local, distM: 0 }, { kind: 'defendBase', distM: 120, urgent: true })).toBe(true);
      expect(shouldSwitchTamLoTask({ kind: local, distM: 0 }, { kind: 'rescueAlly', distM: 25, urgent: true })).toBe(true);
    }
    // the same base call without a real threat is just distance-weighted
    expect(shouldSwitchTamLoTask({ kind: 'bossViking', distM: 0 }, { kind: 'defendBase', distM: 120 })).toBe(false);
    // urgency is only honoured for urgent kinds
    expect(tamLoTaskScore({ kind: 'laneFarm', distM: 0, urgent: true })).toBe(TAM_LO_TASK_VALUE.laneFarm);
  });
  it('pickTamLoTask: near before far, ties keep the current job', () => {
    expect(pickTamLoTask([{ kind: 'camp', distM: 60 }, { kind: 'camp', distM: 5 }])).toBe(1);
    expect(pickTamLoTask([{ kind: 'camp', distM: 5 }, { kind: 'camp', distM: 5, current: true }])).toBe(1);
    expect(pickTamLoTask([])).toBe(-1);
  });
  it('boss commit: a group of 2 (human players count) commits; alone only when the group estimate survives; never < 20% HP', () => {
    const boss = { monsterKind: 'viking' as const, hp: 7000, power: 1 };
    const est = estimateTamLoBossGroupFight(boss, 1, true, false, 1);
    expect(shouldCommitTamLoBoss({ participants: 2, est, selfHp: 100, selfHpFrac: 0.5, potionHeal: 0 })).toBe(true);
    expect(shouldCommitTamLoBoss({ participants: 2, est, selfHp: 100, selfHpFrac: 0.19, potionHeal: 0 })).toBe(false);
    expect(shouldCommitTamLoBoss({ participants: 1, est, selfHp: 100, selfHpFrac: 0.9, potionHeal: 0 })).toBe(false);
    const notTank = estimateTamLoBossGroupFight(boss, 1, false, false, 1);
    expect(notTank.selfDmgTaken).toBe(0);
    expect(shouldCommitTamLoBoss({ participants: 1, est: notTank, selfHp: 100, selfHpFrac: 0.9, potionHeal: 0 })).toBe(true);
    // more of the group's DPS: the boss dies sooner, the tank takes less
    expect(estimateTamLoBossGroupFight(boss, 3, true, false, 1).selfDmgTaken).toBeLessThan(est.selfDmgTaken / 2.9);
  });
  it('waiting at a pit: give up after 4s unless someone is due within 10s', () => {
    expect(shouldGiveUpTamLoObjectiveWait(TAM_LO_OBJ_WAIT_MAX_SEC - 0.1, Infinity)).toBe(false);
    expect(shouldGiveUpTamLoObjectiveWait(TAM_LO_OBJ_WAIT_MAX_SEC + 0.1, Infinity)).toBe(true);
    expect(shouldGiveUpTamLoObjectiveWait(TAM_LO_OBJ_WAIT_MAX_SEC + 5, TAM_LO_OBJ_ARRIVE_HORIZON_SEC - 1)).toBe(false);
    expect(shouldGiveUpTamLoObjectiveWait(TAM_LO_OBJ_WAIT_MAX_SEC + 5, TAM_LO_OBJ_ARRIVE_HORIZON_SEC + 1)).toBe(true);
  });
});

describe('31 hard bots at the big bosses (hand-built, <= 14s each)', () => {
  for (const seed of SEEDS) {
    it(`(a) Viking: the waiting jungler joins within 1.5s when the human ally arrives and never leaves (seed ${seed})`, () => {
      const { r, bossBots } = run('a', seed, 'H');
      const jg = r.traces.get(bossBots[0]!)!;
      expect(r.humanArriveTick).toBeGreaterThanOrEqual(0);
      expect(jg.firstBossHit).toBeGreaterThanOrEqual(0);
      expect(jg.firstBossHit - r.humanArriveTick).toBeLessThanOrEqual(1.5 * TPS);
      expect(jg.leftTick).toBe(-1);
    });

    it(`(a) Bắc Hải: the jungler joins within 1.5s of the human's first hit and never leaves (seed ${seed})`, () => {
      const { r, bossBots } = run('a', seed, 'G');
      const jg = r.traces.get(bossBots[0]!)!;
      expect(r.humanFirstHit).toBeGreaterThanOrEqual(0);
      expect(jg.firstBossHit).toBeGreaterThanOrEqual(0);
      expect(jg.firstBossHit - r.humanFirstHit).toBeLessThanOrEqual(1.5 * TPS);
      expect(jg.leftTick).toBe(-1);
    });

    it(`(a) nobody comes: the jungler gives the pit up after ~4s of waiting instead of standing there (seed ${seed})`, () => {
      const { r, bossBots } = run('a', seed, 'H', { humanStays: true });
      const jg = r.traces.get(bossBots[0]!)!;
      expect(jg.gaveUpTick).toBeGreaterThanOrEqual(0);
      expect(jg.gaveUpTick).toBeLessThanOrEqual(8 * TPS);
      expect(jg.firstBossHit).toBe(-1);
    });

    for (const boss of ['H', 'G'] as const) {
      it(`(${boss === 'H' ? 'b' : 'c'}) human + 2 hard bots on a full-HP ${boss === 'H' ? 'Viking' : 'Bắc Hải'}: both bots stay (seed ${seed})`, () => {
        const { r, bossBots } = run(boss === 'H' ? 'b' : 'c', seed, boss);
        for (const id of bossBots) expect(finishedOrLongRun(r, id)).toBe(true);
      });
    }

    it(`(b) a far outer tower poked by 2 enemy heroes: the team's defense call does not pull bots off the Viking (seed ${seed})`, () => {
      const { r, bossBots } = run('b', seed, 'H', { outerTowerPoke: true });
      for (const id of bossBots) expect(finishedOrLongRun(r, id)).toBe(true);
    });

    it(`(b) bots at 60% HP stay on the Viking down to the 20% floor (seed ${seed})`, () => {
      const { r, bossBots } = run('b', seed, 'H', { botHp: 0.6 });
      for (const id of bossBots) {
        const f = r.world.fighters.find((x) => x.id === id)!;
        expect(stayed(r, id) || f.hp < f.maxHp * 0.2).toBe(true);
      }
    });

    it(`(d) a far ally lightly poked (not urgent): the bots stay on the boss (seed ${seed})`, () => {
      const { r, bossBots } = run('d', seed, 'H');
      for (const id of bossBots) expect(finishedOrLongRun(r, id)).toBe(true);
    });

    it(`(e) a big wave on the nexus (urgent): each boss bot leaves within 1.5s of its defense call (seed ${seed})`, () => {
      const { r, bossBots } = run('e', seed, 'H');
      let called = 0;
      for (const id of bossBots) {
        const tr = r.traces.get(id)!;
        if (tr.defendAssignedTick < 0) continue;
        called += 1;
        expect(tr.defendTick).toBeGreaterThanOrEqual(0);
        expect(tr.defendTick - tr.defendAssignedTick).toBeLessThanOrEqual(1.5 * TPS);
        expect(tr.leftTick).toBeGreaterThanOrEqual(0);
      }
      expect(called).toBeGreaterThanOrEqual(1);
    });
  }
});
