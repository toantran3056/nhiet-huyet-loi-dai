import { describe, expect, it } from 'vitest';
import {
  buildTamLoRoster,
  createTamLoWorld,
  getSkill,
  recomputeTamLoVision,
  step,
  TAM_LO_SUB_SKILL_IDS,
} from '..';
import { CHAY_MAU_BASE, CHAY_MAU_INTERVAL, CHAY_MAU_PER_LV, CHAY_MAU_PER_MARK, GIAI_DOC_HEAL_PER_LV, GIAI_DOC_HEAL_V2 } from '../characters';
import { SUY_NHUOC_DURATION, TAM_LO_GIAI_DOC_EFFECT_TICK, TAM_LO_THAN_CHUONG_DURATION } from '../skills';
import { t } from '../../i18n';
import { tamLoWardTargetId } from '../tamLo/wards';

describe('71-75: sub-skill names, Dai Phu F1/F2/F3, Ninja poison on minions/monsters, ward hit', () => {
  it('72: sub-skill names have no abbreviations and use Toc Bien / Dich Chuyen / Giai Doc', () => {
    expect(t('subSkill.flash')).toBe('Tốc Biến');
    expect(t('subSkill.flash.short')).toBe('Tốc Biến');
    expect(t('subSkill.teleport')).toBe('Dịch Chuyển');
    expect(t('subSkill.teleport.short')).toBe('Dịch Chuyển');
    expect(t('subSkill.cleanse')).toBe('Giải Độc');
    expect(t('subSkill.cleanse.short')).toBe('Giải Độc');
    for (const id of TAM_LO_SUB_SKILL_IDS) {
      expect(t(`subSkill.${id}.short`)).toBe(t(`subSkill.${id}`));
    }
  });

  it('73: Dai Phu F1 is 1.9s, F2 lasts 15s (real, 108) and hits monsters, F3 lands at 0.3s, heals 500+30/lv and heals allied minions', () => {
    const f1 = getSkill('thanChuong', 'tamLo')!;
    const f2 = getSkill('suyNhuoc', 'tamLo')!;
    const f3 = getSkill('giaiDoc', 'tamLo')!;
    expect(f1.duration).toBe(TAM_LO_THAN_CHUONG_DURATION);
    expect(f1.duration).toBe(91);
    expect(f2.effect?.type === 'suyNhuoc' ? f2.effect.durationTicks : 0).toBe(15 * 48);
    expect(f2.cooldown).toBe(22 * 48);
    expect(SUY_NHUOC_DURATION).toBe(900);
    expect(f3.commitTick).toBe(TAM_LO_GIAI_DOC_EFFECT_TICK);
    expect(f3.commitTick).toBe(14);

    const roster = buildTamLoRoster([{ id: 0, teamId: 0, characterId: 'daiPhu', name: 'DP', subSkills: ['flash', 'teleport'] }], 7301);
    const w = createTamLoWorld({ seed: 7301, roster, config: { balance: 'v2' } });
    w.phase = 'fighting';
    w.phaseTicksLeft = 0;
    w.tick = 2000;
    w.tamLo!.elapsedTicks = 2000;
    w.tamLo!.camps[0]!.respawnTicks = 1;
    step(w, []); // let camp 0 spawn
    const dp = w.fighters.find((f) => f.id === 0)!;
    dp.level = 5;
    dp.maxHp = 2500;
    dp.hp = 1000;
    // Place Dai Phu next to an alive jungle monster
    const mon = w.tamLo!.monsters.find((m) => m.hp > 0)!;
    dp.x = mon.x + 2;
    dp.z = mon.z;
    // Place an injured allied minion next to Dai Phu
    const allyMinion = {
      id: 90001,
      minionKind: 'melee' as const,
      lane: 'mid' as const,
      teamId: 0 as const,
      characterId: 'minionMelee' as const,
      x: dp.x + 1,
      z: dp.z,
      facing: 0,
      hp: 100,
      maxHp: 1200,
      dmg: 20,
      structureDmgMult: 1,
      radius: 0.45,
      moveSpeed: 3,
      attackRange: 1.4,
      waypointIndex: 0,
      targetId: null,
      attackCooldown: 0,
      retargetCooldown: 0,
      returning: false,
      hitReactTicks: 0,
      rootTicks: 0,
      poisonTicks: 0,
      suyNhuocTicks: 60,
      suyNhuocHpCut: 50,
    };
    w.minions.push(allyMinion);
    recomputeTamLoVision(w);

    // Cast F2 Suy Nhuoc -> monster gets 10s (600 ticks) debuff
    step(w, [{ actor: 0, type: 'skill', skillId: 'suyNhuoc' }]);
    for (let i = 0; i < 16; i += 1) step(w, []);
    expect(mon.suyNhuocTicks).toBeGreaterThan(580);

    // Wait for F2 to finish, then cast F3 Giai Doc -> lands at 0.3s (14 ticks), heals 500 + 30*(5-1) = 620 HP on DP & ally minion
    for (let i = 0; i < 80; i += 1) step(w, []);
    const hpBefore = dp.hp;
    const expectedHeal = GIAI_DOC_HEAL_V2 + GIAI_DOC_HEAL_PER_LV * (dp.level - 1);
    expect(expectedHeal).toBe(620);
    step(w, [{ actor: 0, type: 'skill', skillId: 'giaiDoc' }]);
    for (let i = 0; i < 15; i += 1) step(w, []);
    expect(dp.hp).toBeGreaterThanOrEqual(hpBefore + expectedHeal - 1);
    expect(allyMinion.suyNhuocTicks).toBe(0);
    expect(allyMinion.hp).toBeGreaterThanOrEqual(100 + expectedHeal);
  });

  it('74/90a: Ninja baoDoc poisons & bleeds minions and jungle monsters for 50 + 5/lv per tick', () => {
    const roster = buildTamLoRoster([{ id: 0, teamId: 0, characterId: 'ninja', name: 'N', subSkills: ['flash', 'ignite'] }], 7401);
    const w = createTamLoWorld({ seed: 7401, roster, config: { balance: 'v2' } });
    w.phase = 'fighting';
    w.phaseTicksLeft = 0;
    w.tick = 2000;
    w.tamLo!.elapsedTicks = 2000;
    w.tamLo!.camps[0]!.respawnTicks = 1;
    step(w, []); // let camp 0 spawn
    const ninja = w.fighters.find((f) => f.id === 0)!;
    ninja.level = 4;
    ninja.docTan = 1;
    const mon = w.tamLo!.monsters.find((m) => m.hp > 0)!;
    ninja.x = mon.x + 1.2;
    ninja.z = mon.z;
    recomputeTamLoVision(w);

    const expectedBleed = CHAY_MAU_BASE + CHAY_MAU_PER_MARK * 1 + CHAY_MAU_PER_LV * (ninja.level - 1);
    expect(expectedBleed).toBe(65); // 50 + 5*(4-1)
    step(w, [{ actor: 0, type: 'skill', skillId: 'baoDoc' }]);
    expect(mon.poisonTicks).toBeGreaterThan(0);
    expect(mon.bleedDps).toBe(expectedBleed);

    let sawBleedHit = false;
    for (let i = 0; i < CHAY_MAU_INTERVAL + 2; i += 1) {
      const evs = step(w, []);
      if (evs.some((e) => e.type === 'hit' && e.proc === 'chayMau' && e.targetId === mon.id && e.dmg === expectedBleed)) {
        sawBleedHit = true;
      }
    }
    expect(sawBleedHit).toBe(true);
  });

  it('75: hitting a 1-HP enemy ward with a skill emits a hit event and removes the ward cleanly', () => {
    const roster = buildTamLoRoster([{ id: 0, teamId: 0, characterId: 'daiPhu', name: 'DP' }], 7501);
    const w = createTamLoWorld({ seed: 7501, roster, config: { balance: 'v2' } });
    w.phase = 'fighting';
    w.phaseTicksLeft = 0;
    const dp = w.fighters.find((f) => f.id === 0)!;
    dp.x = 0;
    dp.z = 0;
    const ward = { id: 1, teamId: 1 as const, ownerId: 5, x: 3, z: 0, hp: 1, maxHp: 3, expireTick: 3000, bushIdx: -1 };
    w.tamLo!.wards.push(ward);
    const wid = tamLoWardTargetId(ward);
    recomputeTamLoVision(w);
    step(w, [
      { actor: 0, type: 'target', targetId: wid, autoAttack: false },
      { actor: 0, type: 'skill', skillId: 'thanChuong' },
    ]);
    let sawHit = false;
    for (let i = 0; i < 40; i += 1) {
      const evs = step(w, []);
      if (evs.some((e) => e.type === 'hit' && e.targetId === wid && e.skillId === 'thanChuong')) sawHit = true;
    }
    expect(sawHit).toBe(true);
    expect(w.tamLo!.wards.length).toBe(0);
  });
});
