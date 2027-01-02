import { describe, expect, it } from 'vitest';
import { t, tMode } from '../../i18n';
import { formatStatusSeconds } from '../../ui/tamLoStatusEffects';
import { modeTicks, ticksPerShownSecond } from '../config';
import { SKILLS, SKILLS_TAM_LO, getSkill, getSkillFor } from '../skills';
import { TAM_LO_TICKS_PER_REAL_SEC } from '../tamLo/mapConfig';

/** Last "Hồi (chiêu) N giây" of a description. */
const statedCooldown = (text: string): number | null => {
  const m = [...text.matchAll(/[Hh]ồi (?:chiêu )?(\d+) giây/g)].at(-1);
  return m ? Number(m[1]) : null;
};

describe('108: Tam Lộ times are real seconds', () => {
  it('one displayed second is one real second in Tam Lộ, other modes are unchanged', () => {
    expect(ticksPerShownSecond('tamLo')).toBe(TAM_LO_TICKS_PER_REAL_SEC);
    expect(ticksPerShownSecond('loiDai')).toBe(60);
    expect(modeTicks('theLucChien', 900)).toBe(900);
  });

  it('every cooldown written in a Tam Lộ description is the real cooldown', () => {
    let checked = 0;
    for (const [id, sk] of Object.entries(SKILLS_TAM_LO)) {
      const stated = statedCooldown(tMode(`skilldesc.${id}`, 'v2', 'tamLo'));
      if (stated === null) continue;
      expect(sk.cooldown / TAM_LO_TICKS_PER_REAL_SEC, id).toBe(stated);
      checked += 1;
    }
    expect(checked).toBeGreaterThanOrEqual(12);
  });

  it('cast times keep their pace', () => {
    for (const [id, sk] of Object.entries(SKILLS)) {
      if (id === 'thanChuong') continue;
      expect(SKILLS_TAM_LO[id]!.duration, id).toBe(sk.duration);
    }
  });

  it('effects last the stated real seconds; Đao Khách keeps his longer Khinh Công', () => {
    const secs = (id: string): number => {
      const e = getSkill(id, 'tamLo')!.effect!;
      return 'durationTicks' in e ? e.durationTicks / TAM_LO_TICKS_PER_REAL_SEC : 0;
    };
    expect([secs('baoDoc'), secs('tangHinh'), secs('cuongKhi'), secs('longQuyen'), secs('kinhCong')]).toEqual([10, 15, 20, 20, 8]);
    const dk = getSkillFor({ characterId: 'daoKhach' }, 'kinhCong', null, undefined, 'tamLo')!;
    expect(dk.effect && 'durationTicks' in dk.effect && dk.effect.durationTicks).toBe(12 * 48);
    expect(dk.cooldown).toBe(60 * 48);
  });

  it('Suy Nhược: 15s, 22s cooldown, 15% on all three', () => {
    const sk = getSkill('suyNhuoc', 'tamLo')!;
    expect(sk.cooldown).toBe(22 * 48);
    expect(sk.effect).toMatchObject({ durationTicks: 15 * 48, dmgMult: 0.85, vulnMult: 1.15, maxHpRatio: 0.15 });
    expect(formatStatusSeconds(15 * 48)).toBe('15');
    for (const key of ['skilldesc.suyNhuoc', 'charinfo.daiPhu.f2']) {
      for (const text of [t(key), tMode(key, 'v2', 'tamLo')]) {
        expect(text).toContain('15%');
        expect(text).toContain('15 giây');
        expect(text).toContain('22 giây');
      }
    }
  });
});
