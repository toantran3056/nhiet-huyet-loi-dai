import { describe, expect, it } from 'vitest';
import { pickTamLoNonHeroAttackSkill } from '../aiTamLo';
import { ALL_CHARS, TPS, buildScenario, runScenario, wastedFrac } from './tamLoAi30.harness';

// 30: hard bots use their skills instead of basic attacks (hand-built <= 12s scenarios, fixed seed, no AI-vs-AI).
// "Wasted" = a basic-attack tick while a skill was ready, affordable and had a worthwhile target in range
// (a basic attack that last-hits a minion / monster does not count).

const SEED = 3001;

describe('30 hard AI: skills over basic attacks', () => {
  for (const ch of ALL_CHARS) {
    it(`(a) tower defense vs a 7-minion wave, ${ch}: <= 15% wasted ticks, a skill within 3s (full-HP and 35% tower)`, () => {
      for (const sc of ['a', 'a2'] as const) {
        const { usage } = runScenario(sc, ch, SEED);
        const msg = `${ch}/${sc} wasted=${usage.wastedTicks}/${usage.attackTicks} first=${usage.firstSkillTick} casts=${JSON.stringify(usage.skillCasts)}`;
        expect(wastedFrac(usage), msg).toBeLessThanOrEqual(0.15);
        expect(usage.firstSkillTick, msg).toBeGreaterThanOrEqual(0);
        expect(usage.firstSkillTick, msg).toBeLessThanOrEqual(3 * TPS);
        // the reported case: Cung thủ defending a tower shot basic arrows at the wave (14% of its attack ticks at HEAD)
        if (ch === 'cungThu') expect(usage.wastedTicks, msg).toBe(0);
      }
    }, 60000);

    it(`(c)/(d) hero fights, ${ch}: <= 15% wasted ticks and skills are cast`, () => {
      for (const sc of ['c', 'c2', 'd'] as const) {
        const { usage } = runScenario(sc, ch, SEED);
        const msg = `${ch}/${sc} wasted=${usage.wastedTicks}/${usage.attackTicks} casts=${JSON.stringify(usage.skillCasts)}`;
        expect(wastedFrac(usage), msg).toBeLessThanOrEqual(0.15);
        expect(Object.keys(usage.skillCasts).length, msg).toBeGreaterThan(0);
      }
    }, 60000);
  }

  it('jungle camp / boss with an ally: the auto-attack chain no longer eats the skills (<= 15% wasted)', () => {
    for (const ch of ['ninja', 'kiemKhach', 'cungThu', 'quyenSu'] as const) {
      for (const sc of ['e', 'f'] as const) {
        const { usage } = runScenario(sc, ch, SEED);
        expect(wastedFrac(usage), `${ch}/${sc} ${usage.wastedTicks}/${usage.attackTicks}`).toBeLessThanOrEqual(0.15);
      }
    }
  }, 60000);

  it('pickTamLoNonHeroAttackSkill: last hit stays a basic attack (not for a free F1), MP floor, area debuffs kept for a nearby hero', () => {
    // wave at the tower (scenario a): 7 red minions around (-26, -19)
    const tt = buildScenario('a', 'thietThuong', SEED).world;
    const t = tt.fighters.find((f) => f.teamId === 0 && f.hp > 0)!;
    const m = tt.minions[0]!;
    t.x = m.x - 1.5;
    t.z = m.z;
    const opts = { lastStand: false, heroNear: false, aoeMin: 2 };
    expect(pickTamLoNonHeroAttackSkill(t, tt, m, opts)).toBe('phongLoi');
    // 100: F1 costs 20 MP: kept in use down to two casts
    t.mp = 39;
    expect(pickTamLoNonHeroAttackSkill(t, tt, m, opts)).toBeNull();
    expect(pickTamLoNonHeroAttackSkill(t, tt, m, { ...opts, lastStand: true })).toBe('phongLoi');
    t.mp = t.maxMp;
    m.hp = 30;
    expect(pickTamLoNonHeroAttackSkill(t, tt, m, opts)).toBe('phongLoi');
    t.cooldowns = { phongLoi: 40 };
    expect(pickTamLoNonHeroAttackSkill(t, tt, m, opts)).toBeNull();

    const dw = buildScenario('a', 'daiPhu', SEED).world;
    const d = dw.fighters.find((f) => f.teamId === 0 && f.hp > 0)!;
    const dm = dw.minions[0]!;
    d.x = dm.x - 2;
    d.z = dm.z;
    expect(pickTamLoNonHeroAttackSkill(d, dw, dm, opts)).toBe('suyNhuoc');
    expect(pickTamLoNonHeroAttackSkill(d, dw, dm, { ...opts, heroNear: true })).toBe('thanChuong');

    const bw = buildScenario('a', 'bachPhong', SEED).world;
    const b = bw.fighters.find((f) => f.teamId === 0 && f.hp > 0)!;
    expect(pickTamLoNonHeroAttackSkill(b, bw, bw.minions[0]!, opts)).toBeNull();
  });
});
