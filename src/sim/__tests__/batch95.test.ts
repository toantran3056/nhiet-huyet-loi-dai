import { describe, expect, it } from 'vitest';
import { createTamLoWorld, createWorld, getSkill, step } from '../index';
import { effectiveRange } from '../characters';
import { CUONG_KHI_MIN_LEVEL, CUONG_KHI_TAKEN_MULT, LONG_QUYEN_COOLDOWN } from '../skills';

function mk(level: number) {
  const w = createTamLoWorld({
    seed: 9501,
    teamSize: 1,
    players: [
      { id: 0, teamId: 0, characterId: 'quyenSu', name: 'QS' },
      { id: 1, teamId: 1, characterId: 'thietThuong', name: 'TK' },
    ],
    config: { countdownTicks: 0, warmupTicks: 0, balance: 'v2' },
  });
  w.minions = [];
  const qs = w.fighters[0]!;
  qs.level = level;
  qs.x = 0;
  qs.z = 0;
  return { w, qs };
}

describe('95 Quyền Sư F4 / F1 and Thương Khách F2', () => {
  it('F4 is locked below level 5 in Tam Lộ only; F1 cooldown 2s; Thương Khách F2 cooldown 110s', () => {
    const low = mk(CUONG_KHI_MIN_LEVEL - 1);
    step(low.w, [{ actor: 0, type: 'skill', skillId: 'cuongKhi' }]);
    expect(low.qs.cuongKhiTicks).toBe(0);
    const ok = mk(CUONG_KHI_MIN_LEVEL);
    step(ok.w, [{ actor: 0, type: 'skill', skillId: 'cuongKhi' }]);
    expect(ok.qs.cuongKhiTicks).toBeGreaterThan(0);
    const ld = createWorld({
      seed: 1,
      config: { countdownTicks: 0, warmupTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, characterId: 'quyenSu', x: 0, z: 0 },
        { id: 1, teamId: 1, characterId: 'thietThuong', x: 9, z: 0 },
      ],
    });
    step(ld, [{ actor: 0, type: 'skill', skillId: 'cuongKhi' }]);
    expect(ld.fighters[0]!.cuongKhiTicks).toBeGreaterThan(0);
    expect(getSkill('luot')!.cooldown).toBe(2 * 48);
    expect(LONG_QUYEN_COOLDOWN).toBe(6600);
  });

  it('F1, F2, F3 reach +1m while F4 lasts, also after its virtual HP broke', () => {
    const { qs } = mk(8);
    for (const id of ['luot', 'quyenLien', 'chuong']) {
      const sk = getSkill(id, 'tamLo')!;
      qs.cuongKhiTicks = 0;
      const base = effectiveRange(qs, sk, 'v2', 'tamLo');
      qs.cuongKhiTicks = 100;
      qs.cuongKhiAmount = 0;
      expect(effectiveRange(qs, sk, 'v2', 'tamLo')).toBeCloseTo(base + 1, 6);
    }
  });

  it('attacks hurt 5% less while F4 lasts', () => {
    const dealt = (ticks: number): number => {
      const { w, qs } = mk(1);
      qs.maxHp = qs.hp = 5000;
      qs.cuongKhiTicks = ticks;
      w.pendingHits.push({
        id: w.nextHitId++, attackerId: 999, targetId: 0, skillId: 'normal', hitIndex: 0, triggerTick: w.tick,
        baseDamage: 400, multiplier: 1, bonus: 0, procs: [], noDodge: true,
      });
      const hit = step(w, []).find((e) => e.type === 'hit' && e.targetId === 0);
      return hit && hit.type === 'hit' ? hit.dmg : -1;
    };
    const plain = dealt(0);
    expect(plain).toBeGreaterThan(0);
    expect(dealt(100)).toBe(Math.round(plain * CUONG_KHI_TAKEN_MULT));
  });
});
