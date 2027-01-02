// 96: hard bots keep their 110-150s skills for team fights (3v3 and up); alone only for a life saver or a real kill.
import { describe, expect, it } from 'vitest';
import { createAiController } from '../ai';
import { TAM_LO_ULT_HOLD_MAX_TICKS, countTamLoFightHeroes } from '../aiTamLo';
import { recomputeTamLoVision } from '../../sim';
import type { World } from '../../sim/types';
import { makeWorld33, place33 } from './tamLoAi33.harness';

const ULT: Readonly<Record<string, string>> = {
  cungThu: 'xuyenVanTien',
  kiemKhach: 'thienKiem',
  thietThuong: 'longQuyen',
  quyenSu: 'cuongKhi',
};
const MATES = ['daiPhu', 'ninja', 'daoKhach'];
const FOES = ['daoKhach', 'ninja', 'daiPhu', 'bachPhong'];

function scene(hero: string, size: number, foeHp = 1): { w: World; id: number } {
  const w = makeWorld33(960, FOES.slice(0, size), [hero, ...MATES.slice(0, size - 1)], 500);
  let b = 0;
  let r = 0;
  for (const f of w.fighters) {
    if (f.hp <= 0) continue;
    const half = hero === 'cungThu' ? 4.5 : 2.5;
    if (f.teamId === 1) place33(f, half + (r % 2), (r++ - size / 2) * 2);
    else {
      place33(f, -half - (b % 2), (b++ - size / 2) * 2);
      f.hp = Math.round(f.maxHp * foeHp);
    }
  }
  recomputeTamLoVision(w);
  const id = w.fighters.find((f) => f.teamId === 1 && f.characterId === hero && f.hp > 0)!.id;
  for (const f of w.fighters) if (f.teamId === 0 && f.hp > 0) f.targetId = id; // everyone focuses the bot
  return { w, id };
}

function usesUlt(w: World, id: number, hero: string): boolean {
  const ai = createAiController('hard', 96, id);
  const start = w.tick;
  let used = false;
  for (let i = 0; i < 40 && !used; i += 1) {
    w.tick = start + i;
    used = ai.nextCommands(w).some((c) => (c.type === 'skill' || c.type === 'aimSkill') && c.skillId === ULT[hero]);
  }
  return used;
}

describe('96 hard bots save long-cooldown skills', () => {
  for (const hero of Object.keys(ULT)) {
    it(`${hero}: used in 3v3, held in 1v1 and 2v2 at full HP`, () => {
      const big = scene(hero, 3, 0.8);
      expect(countTamLoFightHeroes(big.w, big.w.fighters.find((f) => f.id === big.id)!, 0, 0)).toEqual({ allies: 3, enemies: 3 });
      expect(usesUlt(big.w, big.id, hero)).toBe(true);
      for (const n of [1, 2]) {
        const small = scene(hero, n);
        expect(usesUlt(small.w, small.id, hero), `${n}v${n}`).toBe(false);
      }
    });
  }

  it('quyenSu: pops F4 alone only as a life saver (hit, focused, HP <= 50%)', () => {
    for (const [hp, want] of [[0.9, false], [0.45, true]] as const) {
      const s = scene('quyenSu', 1);
      const me = s.w.fighters.find((f) => f.id === s.id)!;
      me.hp = Math.round(me.maxHp * hp) + 20;
      const ai = createAiController('hard', 96, s.id);
      let used = false;
      for (let i = 0; i < 20 && !used; i += 1) {
        s.w.tick += 1;
        if (i === 3) me.hp -= 20; // takes a hit
        used = ai.nextCommands(s.w).some((c) => c.type === 'skill' && c.skillId === 'cuongKhi');
      }
      expect(used, `hp ${hp}`).toBe(want);
    }
  });

  it('never spends the sword on a nearly dead hero standing next to a healthy bot', () => {
    const s = scene('kiemKhach', 1, 0.1);
    expect(usesUlt(s.w, s.id, 'kiemKhach')).toBe(false);
  });

  it('a skill held for 90s is allowed in a 2v2', () => {
    const s = scene('thietThuong', 2);
    const ai = createAiController('hard', 96, s.id);
    ai.nextCommands(s.w); // starts the hold timer
    s.w.tick += TAM_LO_ULT_HOLD_MAX_TICKS + 1;
    let used = false;
    for (let i = 0; i < 40 && !used; i += 1) {
      s.w.tick += 1;
      used = ai.nextCommands(s.w).some((c) => c.type === 'skill' && c.skillId === 'longQuyen');
    }
    expect(used).toBe(true);
  });
});
