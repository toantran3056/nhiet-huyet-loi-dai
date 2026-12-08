import { afterAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createAiController } from '../../game/ai';
import { setVfxIntensity } from '../../game/fxSettings';
import { t } from '../../i18n';
import { compressSnapshot, decompressSnapshot } from '../../net/protocol';
import {
  PROC_COLORS,
  createCombatOverlayState,
  feedCombatOverlayEvents,
  syncNametagPoolState,
} from '../../render/vfx/combatOverlay';
import { createSkillFx } from '../../render/vfx/skillFx';
import { setAutoPotionEnabled } from '../combat';
import { getCharacter, listAvailableCharacters } from '../characters';
import { rageAdjustedChance, rollProcs, setForcedProcs } from '../procs';
import {
  GIAI_DOC_COOLDOWN,
  GIAI_DOC_RADIUS,
  GIAI_DOC_SKILL,
  HOI_XUAN_LINGER_TICKS,
  HOI_XUAN_MAX_HP_BONUS,
  HOI_XUAN_RADIUS,
  SUY_NHUOC_COOLDOWN,
  SUY_NHUOC_DURATION,
  SUY_NHUOC_RADIUS,
  SUY_NHUOC_SKILL,
  THAN_CHUONG_BASE_DAMAGE,
  THAN_CHUONG_SKILL,
} from '../skills';
import type { Command, FighterInit, SimEvent, World } from '../types';
import {
  buildTheLucChienRoster,
  createTheLucChienWorld,
  createWorld,
  hashWorld,
  restoreWorld,
  snapshotWorld,
  step,
} from '../world';

function mkDuel(seed: number, a: string, b = 'thietThuong', dist = 4.0): World {
  return createWorld({
    seed,
    config: { countdownTicks: 0, warmupTicks: 0, hpPotionsPerRound: 0, mpPotionsPerRound: 0, evadeChance: 0 },
    fighters: [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: a },
      { id: 1, teamId: 1, x: dist, z: 0, characterId: b },
    ],
  });
}

function mkCustom(seed: number, fighters: readonly [FighterInit, FighterInit, ...FighterInit[]], mode: 'loiDai' | 'theLucChien' = 'loiDai'): World {
  return createWorld({
    seed,
    config: {
      mode,
      countdownTicks: 0,
      warmupTicks: 0,
      tlcWaitTicks: 0,
      hpPotionsPerRound: 0,
      mpPotionsPerRound: 0,
      evadeChance: 0,
      arenaHalfSize: 40,
    },
    fighters,
  });
}

function run(w: World, ticks: number, cmdsAt: (t: number) => Command[] = () => []): SimEvent[] {
  const out: SimEvent[] = [];
  for (let t = 0; t < ticks; t += 1) {
    out.push(...step(w, cmdsAt(t)));
  }
  return out;
}

const hits = (ev: readonly SimEvent[]) =>
  ev.filter((e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit');

describe('15b Đại Phu (daiPhu)', () => {
  afterAll(() => {
    setForcedProcs([]);
    setAutoPotionEnabled(false);
    setVfxIntensity(1);
  });

  it('registers Đại Phu with HP 900, 5m ranged chưởng & kẹp window, and Korean/Vietnamese i18n copy', () => {
    setForcedProcs([]);
    const c = getCharacter('daiPhu');
    expect(c.id).toBe('daiPhu');
    expect(c.maxHp).toBe(900);
    expect(c.attackRange).toBe(5);
    expect(c.skills).toEqual(['thanChuong', 'suyNhuoc', 'giaiDoc', null, null]);
    expect(c.passives).toEqual(['hoiXuanTran']);
    expect(c.available).toBe(true);
    expect(listAvailableCharacters().some((x) => x.id === 'daiPhu')).toBe(true);
    expect(t('char.daiPhu')).toBe('Đại Phu');
    expect(t('skill.thanChuong')).toBe('Thần Chưởng');
    expect(t('combat.giaiDoc')).toBe('Giải Độc');

    expect(THAN_CHUONG_SKILL.duration).toBe(180);
    expect(THAN_CHUONG_SKILL.canKep).toBe(true);
    expect(THAN_CHUONG_SKILL.hits[0]!.tick).toBeGreaterThanOrEqual(24);
    expect(THAN_CHUONG_SKILL.hits[0]!.damage).toBe(200);
    expect(THAN_CHUONG_SKILL.range).toBe(5);
    expect(SUY_NHUOC_SKILL.cooldown).toBe(900);
    expect(GIAI_DOC_SKILL.cooldown).toBe(720);
  });

  it('F1 Thần Chưởng deals 200 base at 5m range (no self Hồi Xuân) and supports kẹp stacking', () => {
    setForcedProcs([]);
    // Put enemy at 4.5m -> inside 5m chưởng range, outside 1.3m melee.
    const w = mkDuel(1, 'daiPhu', 'thietThuong', 4.5);
    w.fighters[1]!.hp = 5000;
    w.fighters[1]!.maxHp = 5000;

    // Đại Phu never buffs itself with Hồi Xuân Trận: plain 200.
    const ev = run(w, 60, (tick) => (tick === 0 ? [{ actor: 0, type: 'skill', skillId: 'thanChuong' }] : []));
    const h = hits(ev);
    expect(h).toHaveLength(1);
    expect(h[0]!.dmg).toBe(THAN_CHUONG_BASE_DAMAGE);

    // Verify kẹp builds bank and releases ×2 cleanly inside [commitTick-14 .. commitTick-1]
    const wKep = mkDuel(2, 'daiPhu', 'thietThuong', 4.5);
    wKep.fighters[1]!.hp = 5000;
    wKep.fighters[1]!.maxHp = 5000;
    const kepTick = THAN_CHUONG_SKILL.commitTick - 6;
    const evKep = run(wKep, 100, (tick) => {
      if (tick === 0) return [{ actor: 0, type: 'skill', skillId: 'thanChuong' }];
      if (tick === kepTick) return [{ actor: 0, type: 'move', x: 0.1, z: 0 }];
      if (tick === kepTick + 2) return [{ actor: 0, type: 'skill', skillId: 'thanChuong' }];
      return [];
    });
    expect(evKep.some((e) => e.type === 'kep')).toBe(true);
    const relHit = hits(evKep);
    expect(relHit).toHaveLength(1);
    expect(relHit[0]!.multiplier).toBe(2);
    // 200 ×2 kẹp = 400 (no self Hồi Xuân)
    expect(relHit[0]!.dmg).toBe(200 * 2);
  });

  it('Procs Chân Vũ (20%, ×4 = +300%), Bạo Kích (35%, +30%), together ×4.3 (+330%), plus Nộ +5pp', () => {
    // 1. Forced exact multipliers using base dmg = 200 (turn off self passive cleanly during resolution by testing hit math after aura OR subtract +8% expectation):
    // Even cleaner: verify exact formula with forced procs on base cast when self aura has already updated on tick 0 vs exact flat bonuses (+600 / +60 / +660):
    const castAndMeasure = (procs: string[]) => {
      setForcedProcs(procs);
      const w = mkDuel(3, 'daiPhu', 'thietThuong', 4.0);
      w.fighters[1]!.hp = 5000;
      w.fighters[1]!.maxHp = 5000;
      // Wait 1 step so self gets hoiXuan, OR test exact proc bonus delta above non-proc (216):
      const ev = run(w, 60, (tick) => (tick === 0 ? [{ actor: 0, type: 'skill', skillId: 'thanChuong' }] : []));
      return hits(ev)[0]!.dmg;
    };
    const baseSelf = castAndMeasure([]); // 200 * 1.08 = 216 (bonus = 0)
    const chanVuDmg = castAndMeasure(['daiChanVu']); // 216 + 200 * 3.0 = 816 -> delta +600 (×4 base)
    const baoKichDmg = castAndMeasure(['daiBaoKich']); // 216 + 200 * 0.3 = 276 -> delta +60 (+30% base)
    const bothDmg = castAndMeasure(['daiChanVu', 'daiBaoKich']); // 216 + 200 * 3.3 = 876 -> delta +660 (×4.3 base)
    expect(chanVuDmg - baseSelf).toBe(600);
    expect(baoKichDmg - baseSelf).toBe(60);
    expect(bothDmg - baseSelf).toBe(660);

    // 2. Verify rates & Nộ (+5pp) & independent co-occurrence over 4000 seeds
    setForcedProcs(null);
    let cvCount = 0;
    let bkCount = 0;
    let bothCount = 0;
    let rageCvCount = 0;
    let rageBkCount = 0;
    const N = 4000;
    for (let s = 1; s <= N; s += 1) {
      const w = mkDuel(s * 19, 'daiPhu');
      const rolled = rollProcs(w, w.fighters[0]!, 'thanChuong');
      const hasCv = rolled.includes('daiChanVu');
      const hasBk = rolled.includes('daiBaoKich');
      if (hasCv) cvCount += 1;
      if (hasBk) bkCount += 1;
      if (hasCv && hasBk) bothCount += 1;

      const wRage = mkDuel(s * 23, 'daiPhu');
      wRage.fighters[0]!.rageTicks = 600;
      const rolledRage = rollProcs(wRage, wRage.fighters[0]!, 'thanChuong');
      if (rolledRage.includes('daiChanVu')) rageCvCount += 1;
      if (rolledRage.includes('daiBaoKich')) rageBkCount += 1;
    }
    expect(cvCount / N).toBeCloseTo(0.2, 1);
    expect(bkCount / N).toBeCloseTo(0.35, 1);
    expect(bothCount / N).toBeCloseTo(0.07, 1);
    expect(rageAdjustedChance(0.2, { rageTicks: 100 })).toBeCloseTo(0.25, 5);
    expect(rageAdjustedChance(0.35, { rageTicks: 100 })).toBeCloseTo(0.4, 5);
    expect(rageCvCount / N).toBeCloseTo(0.25, 1);
    expect(rageBkCount / N).toBeCloseTo(0.4, 1);
    setForcedProcs([]);
  });

  it('F2 Suy Nhược: hits only enemies in 4m at commit, -5% dmg/def/maxHp, expires at 480 keeping hp, refresh does not stack, cd 900', () => {
    setForcedProcs([]);
    const w = mkCustom(5, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      { id: 1, teamId: 0, x: 1.5, z: 0, characterId: 'thietThuong' }, // ally inside 4m -> NOT debuffed
      { id: 2, teamId: 1, x: 2.5, z: 0, characterId: 'thietThuong' }, // enemy inside 4m -> debuffed!
      { id: 3, teamId: 1, x: 4.4, z: 0, characterId: 'cungThu' }, // enemy outside 4m -> NOT debuffed
    ]);
    const ev = run(w, 60, (tick) =>
      tick === 0
        ? [
            { actor: 0, type: 'target', targetId: 2, autoAttack: false },
            { actor: 0, type: 'skill', skillId: 'suyNhuoc' },
          ]
        : []
    );

    expect(w.fighters[0]!.cooldowns.suyNhuoc).toBeGreaterThan(830);
    expect(w.fighters[0]!.cooldowns.suyNhuoc).toBeLessThanOrEqual(SUY_NHUOC_COOLDOWN);
    expect(w.fighters[1]!.suyNhuocTicks).toBe(0);
    expect(w.fighters[3]!.suyNhuocTicks).toBe(0);

    const f2Target = w.fighters[2]!;
    // Thiết Thương maxHp = 1000 -> -5% = 950; hp clamped to 950!
    expect(f2Target.maxHp).toBe(950);
    expect(f2Target.hp).toBe(950);
    expect(f2Target.suyNhuocHpCut).toBe(50);
    expect(f2Target.suyNhuocTicks).toBeGreaterThan(465);
    expect(ev.some((e) => e.type === 'status' && e.status === 'suyNhuoc' && e.targetId === 2)).toBe(true);

    // Check -5% defense (+5% incoming dmg) & -5% outgoing damage cleanly without Hồi Xuân confounding:
    const combatTest = mkCustom(6, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'kiemKhach' },
      { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'thietThuong' },
    ]);
    combatTest.fighters[0]!.suyNhuocTicks = 200; // attacker -5% dmg dealt
    combatTest.fighters[1]!.suyNhuocTicks = 200; // target -5% def (+5% taken)
    // Test incoming +5% defense penalty individually first:
    const vulnWorld = mkCustom(7, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'cungThu' },
      { id: 1, teamId: 1, x: 3.0, z: 0, characterId: 'thietThuong' },
    ]);
    vulnWorld.fighters[1]!.suyNhuocTicks = 200;
    const hVuln = hits(
      run(vulnWorld, 50, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'normal' }] : []))
    );
    // Normal 50 * 1.05 = 52.5 -> 53
    expect(hVuln[0]!.dmg).toBe(Math.round(50 * 1.05));

    // Test outgoing -5% damage penalty individually:
    const weakWorld = mkCustom(8, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'cungThu' },
      { id: 1, teamId: 1, x: 3.0, z: 0, characterId: 'thietThuong' },
    ]);
    weakWorld.fighters[0]!.suyNhuocTicks = 200;
    const hWeak = hits(
      run(weakWorld, 50, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'normal' }] : []))
    );
    // Normal 50 * 0.95 = 47.5 -> 48
    expect(hWeak[0]!.dmg).toBe(Math.round(50 * 0.95));

    // Recast refresh: reset cd on daiPhu, reduce enemy hp to 700, run 200 ticks, recast F2 -> refreshes timer without stacking cut!
    f2Target.hp = 700;
    w.fighters[0]!.cooldowns = {};
    run(w, 200);
    expect(f2Target.suyNhuocTicks).toBeGreaterThan(250);
    run(w, 60, (tick) => (tick === 0 ? [{ actor: 0, type: 'skill', skillId: 'suyNhuoc' }] : []));
    expect(f2Target.maxHp).toBe(950);
    expect(f2Target.hp).toBe(700);
    expect(f2Target.suyNhuocTicks).toBeGreaterThan(465);

    // Run until expiry (480 ticks): maxHp returns to 1000, current hp stays at 700!
    run(w, SUY_NHUOC_DURATION + 5);
    expect(f2Target.suyNhuocTicks).toBe(0);
    expect(f2Target.maxHp).toBe(1000);
    expect(f2Target.hp).toBe(700);
  });

  it('F3 Giải Độc: cleanses poison from allies + self within 4m (never enemies), cd 720 survives death & TLC respawn', () => {
    const w = mkCustom(9, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      { id: 1, teamId: 0, x: 3.5, z: 0, characterId: 'thietThuong' }, // poisoned ally in 4m -> cleansed
      { id: 2, teamId: 0, x: 4.5, z: 0, characterId: 'kiemKhach' }, // poisoned ally > 4m -> untouched
      { id: 3, teamId: 1, x: 2.0, z: 0, characterId: 'ninja' }, // poisoned enemy in 5m -> untouched
    ]);
    // Apply Bạo Độc manually (like poison active state: -250 maxHp)
    for (const f of w.fighters) {
      f.poisonTicks = 500;
      f.maxHp -= 250;
      f.hp = Math.min(f.hp, f.maxHp);
    }
    // Note enemy ninja is far? Even when enemy is at 12m, selfAoE F3 must cast immediately!
    w.fighters[3]!.x = 2.0; // within 5m enemy still shouldn't be cleansed

    const ev = run(w, 60, (tick) => (tick === 0 ? [{ actor: 0, type: 'skill', skillId: 'giaiDoc' }] : []));
    expect(ev.filter((e) => e.type === 'cleanse').map((e) => (e as Extract<SimEvent, { type: 'cleanse' }>).targetId)).toEqual([0, 1]);
    expect(w.fighters[0]!.poisonTicks).toBe(0);
    expect(w.fighters[0]!.maxHp).toBe(900); // 900 restored, no self passive
    expect(w.fighters[1]!.poisonTicks).toBe(0);
    expect(w.fighters[1]!.maxHp).toBe(1000 + HOI_XUAN_MAX_HP_BONUS); // 1000 restored + aura +50
    expect(w.fighters[2]!.poisonTicks).toBeGreaterThan(400);
    expect(w.fighters[3]!.poisonTicks).toBeGreaterThan(400);

    // Cooldown 720 ticks
    const cdAfterCast = w.fighters[0]!.cooldowns.giaiDoc ?? 0;
    expect(cdAfterCast).toBeGreaterThan(650);
    expect(cdAfterCast).toBeLessThanOrEqual(GIAI_DOC_COOLDOWN);

    // Verify F3 cooldown persists across death & respawn in TLC:
    const tlc = mkCustom(
      10,
      [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu', tier: 'human' },
        { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'quyenSu', tier: 'superHard' },
      ],
      'theLucChien'
    );
    // Step 1: Dai Phu casts F3 (cd = 720), reaches commit, then gets killed!
    run(tlc, 50, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'giaiDoc' }] : []));
    const cdBeforeDeath = tlc.fighters[0]!.cooldowns.giaiDoc ?? 0;
    expect(cdBeforeDeath).toBe(720 - 49);

    // One-shot Đại Phu:
    tlc.fighters[0]!.hp = 10;
    const deathEv = run(tlc, 70, (t) => (t === 0 ? [{ actor: 1, type: 'skill', skillId: 'quyenLien' }] : []));
    expect(deathEv.some((e) => e.type === 'death' && e.actor === 0)).toBe(true);
    expect(tlc.fighters[0]!.state).toBe('dead');
    expect(tlc.fighters[0]!.cooldowns.giaiDoc ?? 0).toBe(cdBeforeDeath - 70);

    // Wait through full human respawn (240 dead + 240 hidden = 480 total): cd continues ticking down & stays > 0!
    run(tlc, 450);
    expect(tlc.fighters[0]!.state).toBe('idle');
    expect(tlc.fighters[0]!.hp).toBeGreaterThan(0);
    expect(tlc.fighters[0]!.cooldowns.giaiDoc).toBeGreaterThan(100);
    expect(tlc.fighters[0]!.cooldowns.giaiDoc).toBeLessThan(200);
  });

  it('Passive Hồi Xuân Trận: +8% base dmg, +8% def, +50 maxHp/+50 hp first entry, 240t linger, non-stacking, turns off on death', () => {
    setForcedProcs([]);
    // 1. In 4m vs out of 4m + non-stacking across 2 Đại Phu (each buffs the other, never itself):
    const w = mkCustom(11, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      { id: 1, teamId: 0, x: -1.0, z: 0, characterId: 'daiPhu' }, // second Đại Phu on team 0 -> MUST NOT stack!
      { id: 2, teamId: 0, x: 2.5, z: 0, characterId: 'kiemKhach' }, // ally inside 4m of BOTH (2.5m and 3.5m)
      { id: 3, teamId: 0, x: 6.5, z: 0, characterId: 'cungThu' }, // ally outside 4m of BOTH (6.5m and 7.5m)
      { id: 4, teamId: 1, x: 20, z: 0, characterId: 'thietThuong' }, // far enemy
    ]);
    w.fighters[2]!.hp = 700; // below 900 max

    step(w, []);
    // First entry adds +50 maxHp AND +50 hp once (NOT +100 with 2 Đại Phu!)
    expect(w.fighters[0]!.maxHp).toBe(950);
    expect(w.fighters[0]!.hp).toBe(950);
    expect(w.fighters[2]!.maxHp).toBe(950);
    expect(w.fighters[2]!.hp).toBe(750);
    expect(w.fighters[2]!.hoiXuanTicks).toBe(HOI_XUAN_LINGER_TICKS);
    expect(w.fighters[3]!.maxHp).toBe(850);
    expect(w.fighters[3]!.hoiXuanTicks).toBe(0);

    // Next tick still inside: refreshes timer without adding +50 again!
    step(w, []);
    expect(w.fighters[2]!.maxHp).toBe(950);
    expect(w.fighters[2]!.hp).toBe(750);

    // Move ally 2 far outside (> 4m from both Dai Phu); also verify re-entering BEFORE 240 expires doesn't double-heal:
    run(w, 100, (t) => (t === 0 ? [{ actor: 2, type: 'move', x: 15, z: 0 }] : []));
    expect(w.fighters[2]!.x).toBeGreaterThan(6.5);
    const ticksLeftAfterLeave = w.fighters[2]!.hoiXuanTicks;
    expect(ticksLeftAfterLeave).toBeGreaterThan(100);
    expect(ticksLeftAfterLeave).toBeLessThan(240);
    // Keep outside past 240 total ticks, restore current hp to 930 first to test clamping:
    w.fighters[2]!.hp = 930;
    run(w, ticksLeftAfterLeave - 1);
    expect(w.fighters[2]!.hoiXuanTicks).toBe(1);
    expect(w.fighters[2]!.maxHp).toBe(950);
    step(w, []);
    expect(w.fighters[2]!.hoiXuanTicks).toBe(0);
    expect(w.fighters[2]!.maxHp).toBe(900);
    expect(w.fighters[2]!.hp).toBe(900); // clamped back to 900!

    // 2. Đại Phu dies -> aura turns off, remaining buff on ally lasts exact 240 ticks (4s):
    const wDeath = mkCustom(12, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      { id: 1, teamId: 0, x: 2.0, z: 0, characterId: 'kiemKhach' },
      { id: 2, teamId: 1, x: 1.0, z: 0, characterId: 'quyenSu' },
    ]);
    step(wDeath, []);
    expect(wDeath.fighters[1]!.hoiXuanTicks).toBe(240);
    // Kill Đại Phu immediately by setting hp = 1 and landing a hit:
    wDeath.fighters[0]!.hp = 1;
    const deathEv = run(wDeath, 25, (t) => (t === 0 ? [{ actor: 2, type: 'skill', skillId: 'quyenLien' }] : []));
    expect(deathEv.some((e) => e.type === 'death' && e.actor === 0)).toBe(true);
    const rem = wDeath.fighters[1]!.hoiXuanTicks;
    expect(rem).toBeGreaterThan(220);
    expect(rem).toBeLessThanOrEqual(240);
    run(wDeath, rem - 1);
    expect(wDeath.fighters[1]!.maxHp).toBe(950);
    step(wDeath, []);
    expect(wDeath.fighters[1]!.hoiXuanTicks).toBe(0);
    expect(wDeath.fighters[1]!.maxHp).toBe(900);

    // 3. Verify exact +8% base damage and +8% defense (0.92x taken):
    const dmgWorld = mkCustom(13, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      { id: 1, teamId: 0, x: 3.5, z: 0, characterId: 'cungThu' }, // attacker gets +8% dmg
      { id: 2, teamId: 1, x: 10.0, z: 0, characterId: 'thietThuong' }, // outside range of Dai Phu
    ]);
    const hBuffedAtk = hits(
      run(dmgWorld, 50, (t) => (t === 0 ? [{ actor: 1, type: 'target', targetId: 2 }, { actor: 1, type: 'skill', skillId: 'normal' }] : []))
    );
    expect(hBuffedAtk[0]!.dmg).toBe(Math.round(50 * 1.08)); // 54

    const defWorld = mkCustom(14, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      { id: 1, teamId: 1, x: 6.0, z: 0, characterId: 'cungThu' }, // enemy attacker NOT buffed
      { id: 2, teamId: 0, x: 2.0, z: 0, characterId: 'thietThuong' }, // buffed ally target (+8% def)
    ]);
    const hBuffedDef = hits(
      run(defWorld, 50, (t) =>
        t === 0 ? [{ actor: 1, type: 'target', targetId: 2 }, { actor: 1, type: 'skill', skillId: 'normal' }] : []
      )
    );
    expect(hBuffedDef[0]!.dmg).toBe(Math.round(50 * 0.92)); // 46
  });

  it('determinism + snapshot/restore + wire round-trip preserve all Đại Phu state and hashWorld bit-exactly', () => {
    setForcedProcs([]);
    const runMatch = (seed: number) => {
      const w = mkCustom(seed, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
        { id: 1, teamId: 0, x: 3.0, z: 0, characterId: 'kiemKhach' },
        { id: 2, teamId: 1, x: 2.0, z: 0, characterId: 'ninja' },
      ]);
      w.fighters[1]!.poisonTicks = 300;
      w.fighters[1]!.maxHp -= 250;
      run(w, 60, (t) => {
        if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'suyNhuoc' }];
        return [];
      });
      run(w, 60, (t) => {
        if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'giaiDoc' }];
        return [];
      });
      return w;
    };

    const wA = runMatch(42);
    const wB = runMatch(42);
    expect(hashWorld(wA)).toBe(hashWorld(wB));
    expect(wA.fighters[2]!.suyNhuocTicks).toBeGreaterThan(0);
    expect(wA.fighters[2]!.suyNhuocHpCut).toBe(40); // Ninja 800 * 0.05 = 40
    expect(wA.fighters[1]!.hoiXuanTicks).toBe(240);
    expect(wA.fighters[0]!.cooldowns.giaiDoc).toBeGreaterThan(600);

    const snap = snapshotWorld(wA);
    expect(hashWorld(restoreWorld(snap))).toBe(hashWorld(wA));
    const roster = wA.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, isBot: false, characterId: f.characterId }));
    const wire = JSON.parse(JSON.stringify(compressSnapshot(snap, roster)));
    const back = restoreWorld(decompressSnapshot(wire, wA.config, roster));
    expect(hashWorld(back)).toBe(hashWorld(wA));
  });

  it('AI bot plays Đại Phu: kẹp F1, F2 when enemies in 3m, F3 when ally/self poisoned in 5m, hugs allies in TLC', () => {
    setForcedProcs([]);
    // 1. Hard AI casts F3 Giải Độc when ally in 5m is poisoned:
    const wCleanse = mkCustom(101, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      { id: 1, teamId: 0, x: 2.0, z: 0, characterId: 'thietThuong' },
      { id: 2, teamId: 1, x: 8.0, z: 0, characterId: 'cungThu' },
    ]);
    wCleanse.fighters[1]!.poisonTicks = 400;
    const aiCleanse = createAiController('hard', 101, 0);
    const evCleanse = run(wCleanse, 65, () => aiCleanse.nextCommands(wCleanse));
    expect(evCleanse.some((e) => e.type === 'castStart' && e.actor === 0 && e.skillId === 'giaiDoc')).toBe(true);
    expect(wCleanse.fighters[1]!.poisonTicks).toBe(0);

    // 2. Hard AI prioritizes F2 Suy Nhược when >= 1 / >= 2 enemies within 3m (even if current target > 3m):
    const wDebuff = mkCustom(102, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      { id: 1, teamId: 1, x: 2.0, z: 0, characterId: 'kiemKhach' },
      { id: 2, teamId: 1, x: 2.2, z: 1.0, characterId: 'ninja' },
      { id: 3, teamId: 1, x: 4.5, z: 0, characterId: 'cungThu' },
    ]);
    const aiDebuff = createAiController('hard', 102, 0);
    const evDebuff = run(wDebuff, 70, () => aiDebuff.nextCommands(wDebuff));
    expect(evDebuff.some((e) => e.type === 'castStart' && e.actor === 0 && e.skillId === 'suyNhuoc')).toBe(true);
    expect(wDebuff.fighters[1]!.suyNhuocTicks).toBeGreaterThan(400);
    expect(wDebuff.fighters[2]!.suyNhuocTicks).toBeGreaterThan(400);

    // 3. Hard AI casts F1 thanChuong & uses kẹp in normal 1v1:
    const wKep = mkDuel(103, 'daiPhu', 'thietThuong', 4.2);
    wKep.fighters[1]!.hp = 4000;
    wKep.fighters[1]!.maxHp = 4000;
    const aiDuel = createAiController('hard', 103, 0);
    const evDuel = run(wKep, 260, () => aiDuel.nextCommands(wKep));
    expect(evDuel.some((e) => e.type === 'castStart' && e.actor === 0 && e.skillId === 'thanChuong')).toBe(true);
    expect(evDuel.some((e) => e.type === 'kep' && e.actor === 0)).toBe(true);

    // 4. TLC bot roster balances Dai Phu inside 18 slots across all seeds:
    const roster = buildTheLucChienRoster([{ teamId: 0, characterId: 'thietThuong' }], 999);
    const t0 = roster.filter((s) => s.teamId === 0);
    expect(t0.filter((s) => s.characterId === 'daiPhu').length).toBeGreaterThanOrEqual(2);
    const wTlc = createTheLucChienWorld({ seed: 999, roster, config: { tlcWaitTicks: 0 } });
    // Put bot daiPhu far from allies (> 6m) and ensure it moves toward ally cluster:
    const dp = wTlc.fighters.find((f) => f.teamId === 0 && f.characterId === 'daiPhu')!;
    const ally0 = wTlc.fighters.find((f) => f.teamId === 0 && f.id !== dp.id)!;
    ally0.x = 0;
    ally0.z = 0;
    for (const f of wTlc.fighters) {
      if (f.teamId === 0 && f.id !== dp.id) {
        f.x = 0.5;
        f.z = 0;
      }
      if (f.teamId === 1) {
        f.x = 3.0;
        f.z = 0;
      }
    }
    dp.x = -8.0;
    dp.z = 0;
    const aiTlc = createAiController('hard', 55, dp.id);
    run(wTlc, 40, () => aiTlc.nextCommands(wTlc));
    expect(dp.x).toBeGreaterThan(-7.5); // moved closer to allies toward Hồi Xuân Trận zone
  });

  it('VFX & CombatOverlay: 4m translucent passive aura (tracks vfxIntensity), 3m/5m AoE rings, Suy Nhược/Giải Độc/Proc popups', () => {
    expect(PROC_COLORS.daiChanVu).toBeTruthy();
    expect(PROC_COLORS.daiBaoKich).toBeTruthy();

    const fx = createSkillFx();
    setVfxIntensity(0.5);
    fx.setStatus(0, 1, 2, false, false, false, true, true);
    fx.setStatus(1, 3, 4, false, false, true, false, false);
    fx.spawnAoERing(1, 2, SUY_NHUOC_RADIUS, 0xa855f7, 0.55);
    fx.spawnAoERing(1, 2, GIAI_DOC_RADIUS, 0x22c55e, 0.6);
    fx.spawnBeam(new THREE.Vector3(0, 1.3, 0), new THREE.Vector3(4, 1.2, 0), 0.35, 0x2dd4bf);
    expect(fx.group.children.length).toBeGreaterThanOrEqual(4);
    fx.dispose();

    const state = createCombatOverlayState(16, 8, 0);
    const w = mkCustom(12, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      { id: 1, teamId: 0, x: 2, z: 0, characterId: 'thietThuong' },
      { id: 2, teamId: 1, x: 2, z: 0, characterId: 'ninja' },
    ]);
    w.fighters[0]!.hoiXuanTicks = 200;
    w.fighters[1]!.hoiXuanTicks = 200;
    w.fighters[2]!.suyNhuocTicks = 400;
    w.fighters[0]!.targetId = 2;
    syncNametagPoolState(state, w, (id) => {
      const f = w.fighters[id]!;
      return { x: f.x, z: f.z, topY: 1.8 };
    }, 0);
    // Status badges only on self and the selected target.
    expect(state.nametags[0]!.hoiXuan).toBe(true);
    expect(state.nametags[1]!.hoiXuan).toBe(false);
    expect(state.nametags[2]!.suyNhuoc).toBe(true);

    feedCombatOverlayEvents(
      state,
      [
        { type: 'cleanse', tick: 10, actor: 0, targetId: 1, status: 'poison' },
        { type: 'status', tick: 10, actor: 0, targetId: 2, status: 'suyNhuoc' },
      ],
      w,
      (id) => {
        const f = w.fighters[id]!;
        return { x: f.x, z: f.z, topY: 1.8 };
      }
    );
    const activeTexts = state.slots.filter((s) => s.active).map((s) => s.text);
    expect(activeTexts).toContain('Giải Độc');
    expect(activeTexts).toContain('Suy Nhược');
    expect(HOI_XUAN_RADIUS).toBe(4);
    expect(SUY_NHUOC_RADIUS).toBe(4);
    expect(GIAI_DOC_RADIUS).toBe(4);
  });

  it('Hồi Xuân Trận (15e): 4m, at most 6 nearest allies per Đại Phu, never itself', () => {
    const allies: FighterInit[] = [];
    // 8 allies inside 4m at increasing distance; ids 1..8
    for (let k = 1; k <= 8; k += 1) allies.push({ id: k, teamId: 0, x: 0.4 * k, z: 0, characterId: 'kiemKhach' });
    const w = mkCustom(77, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      allies[0]!,
      ...allies.slice(1),
      { id: 9, teamId: 1, x: 30, z: 0, characterId: 'ninja' },
    ]);
    step(w, []);
    expect(w.fighters[0]!.hoiXuanTicks).toBe(0); // never buffs itself
    const buffed = w.fighters.filter((f) => f.hoiXuanTicks > 0).map((f) => f.id);
    expect(buffed).toEqual([1, 2, 3, 4, 5, 6]); // 6 nearest
    // Ally just outside 4m is not buffed
    const w2 = mkCustom(78, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      { id: 1, teamId: 0, x: 4.2, z: 0, characterId: 'kiemKhach' },
    ]);
    step(w2, []);
    expect(w2.fighters[1]!.hoiXuanTicks).toBe(0);
  });
});
