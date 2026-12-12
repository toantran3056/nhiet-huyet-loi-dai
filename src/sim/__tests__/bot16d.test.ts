import { afterEach, describe, expect, it } from 'vitest';
import { PHONG_LOI_SKILL } from '../skills';
import { procChancePenalty, rollProcs, scaledProcChance, setForcedProcs } from '../procs';
import { createWorld, step } from '../world';
import type { Command, FighterTier, SimEvent, World } from '../types';

function mk(seed: number, aChar: string, bChar: string, aTier?: FighterTier, bTier?: FighterTier): World {
  return createWorld({
    seed,
    config: { countdownTicks: 0 },
    fighters: [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: aChar, ...(aTier ? { tier: aTier } : {}) },
      { id: 1, teamId: 1, x: 2, z: 0, characterId: bChar, ...(bTier ? { tier: bTier } : {}) },
    ],
  });
}
function run(w: World, ticks: number, cmdsAt: (t: number) => Command[]): SimEvent[] {
  const out: SimEvent[] = [];
  for (let t = 0; t < ticks; t += 1) out.push(...step(w, cmdsAt(t)));
  return out;
}
const hits = (ev: SimEvent[]) => ev.filter((e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit');

afterEach(() => setForcedProcs(null));

describe('16d/16w: Thiết Thương F1 is ONE 280 hit at tick 66, commit stays 30', () => {
  it('hit table and in-sim damage', () => {
    expect(PHONG_LOI_SKILL.duration).toBe(72); // 16x: 1.5s real (16v 96, was 150)
    expect(PHONG_LOI_SKILL.commitTick).toBe(30);
    expect(PHONG_LOI_SKILL.hits).toEqual([{ tick: 66, damage: 280 }]);
    expect(PHONG_LOI_SKILL.hits.reduce((s, h) => s + h.damage, 0)).toBe(280);

    setForcedProcs([]);
    const w = mk(1, 'thietThuong', 'thietThuong');
    const h = hits(run(w, 100, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : [])));
    expect(h.map((e) => e.dmg)).toEqual(PHONG_LOI_SKILL.hits.map((x) => x.damage));
    expect(h.map((e) => e.tick)).toEqual(PHONG_LOI_SKILL.hits.map((x) => x.tick));
  });
});

describe('16d: bot proc scale by tier', () => {
  it('procChancePenalty values (absolute points)', () => {
    for (const t of [undefined, 'human', 'superHard', 'hard'] as const) {
      expect(procChancePenalty({ tier: t }, 'damage')).toBe(0);
      expect(procChancePenalty({ tier: t }, 'avoid')).toBe(0);
    }
    expect(procChancePenalty({ tier: 'normal' }, 'damage')).toBe(0.15);
    expect(procChancePenalty({ tier: 'normal' }, 'avoid')).toBe(0.15);
    expect(procChancePenalty({ tier: 'easy' }, 'damage')).toBe(0.25);
    expect(procChancePenalty({ tier: 'easy' }, 'avoid')).toBe(0.3);
  });

  it('scaledProcChance subtracts points after rage/superHard bonus, clamped at 0', () => {
    expect(scaledProcChance(0.2, { rageTicks: 0, tier: 'normal' }, 'damage')).toBeCloseTo(0.05, 9);
    expect(scaledProcChance(0.2, { rageTicks: 0, tier: 'easy' }, 'damage')).toBe(0);
    expect(scaledProcChance(0.35, { rageTicks: 0, tier: 'easy' }, 'damage')).toBeCloseTo(0.1, 9);
    expect(scaledProcChance(0.3, { rageTicks: 0, tier: 'easy' }, 'avoid')).toBeCloseTo(0, 9);
    expect(scaledProcChance(0.2, { rageTicks: 100, tier: 'normal' }, 'damage')).toBeCloseTo(0.1, 9);
    expect(scaledProcChance(0.2, { rageTicks: 0, tier: 'hard' }, 'damage')).toBeCloseTo(0.2, 9);
    expect(scaledProcChance(0.2, { rageTicks: 0, tier: 'superHard' }, 'damage')).toBeCloseTo(0.25, 9);
  });

  it('damage proc roll (Bạo Kích 25%) uses the reduced chance for normal / easy bots', () => {
    setForcedProcs(null);
    const rate = (tier: FighterTier | undefined): number => {
      const N = 4000;
      let n = 0;
      for (let s = 1; s <= N; s += 1) {
        const w = mk(s * 7919, 'thietThuong', 'thietThuong', tier);
        if (rollProcs(w, w.fighters[0]!, 'phongLoi').includes('baoKich')) n += 1;
      }
      return n / N;
    };
    expect(Math.abs(rate('human') - 0.25)).toBeLessThan(0.03);
    expect(Math.abs(rate('normal') - 0.1)).toBeLessThan(0.03);
    expect(rate('easy')).toBeLessThan(0.01);
  });

  it('status-only proc (Khóa Chân root 15%) is NOT scaled', () => {
    setForcedProcs(null);
    const N = 4000;
    let n = 0;
    for (let s = 1; s <= N; s += 1) {
      const w = mk(s * 104729, 'quyenSu', 'thietThuong', 'easy');
      if (rollProcs(w, w.fighters[0]!, 'luot').includes('khoaChan')) n += 1;
    }
    expect(Math.abs(n / N - 0.15)).toBeLessThan(0.03);
  });

  it('avoid roll (Ninja cast dodge 30%) uses the reduced chance on easy / normal bots', () => {
    setForcedProcs([]);
    const dodgeRate = (tier: FighterTier | undefined): number => {
      const N = 700;
      let d = 0;
      for (let s = 1; s <= N; s += 1) {
        const w = mk(s, 'thietThuong', 'ninja', undefined, tier);
        const h = hits(run(w, 100, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : [])));
        if (h.length === 1 && h[0]!.evaded) d += 1;
      }
      return d / N;
    };
    expect(Math.abs(dodgeRate('human') - 0.3)).toBeLessThan(0.055);
    expect(Math.abs(dodgeRate('normal') - 0.15)).toBeLessThan(0.055);
    expect(dodgeRate('easy')).toBeLessThan(0.01);
  });
});
