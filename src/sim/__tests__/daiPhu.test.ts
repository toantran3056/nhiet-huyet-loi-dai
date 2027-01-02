import { afterAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createAiController } from '../../game/ai';
import { setVfxIntensity } from '../../game/fxSettings';
import { t } from '../../i18n';
import { compressSnapshot, decompressSnapshot } from '../../net/protocol';
import { ANIM_TICK_LENGTHS } from '../../render/character/anims';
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
  HOI_XUAN_CHARGE_TICKS,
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
  snapshot,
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

describe('15b / 16b Đại Phu (daiPhu)', () => {
  afterAll(() => {
    setForcedProcs([]);
    setAutoPotionEnabled(false);
    setVfxIntensity(1);
  });

  it('registers Đại Phu with HP 900, F1 175 dmg, 5m ranged chưởng & kẹp window, F2/F3 90t uninterruptible selfAoE, and i18n copy', () => {
    setForcedProcs([]);
    const c = getCharacter('daiPhu');
    expect(c.id).toBe('daiPhu');
    expect(c.maxHp).toBe(900);
    expect(c.attackRange).toBe(7);
    expect(c.skills).toEqual(['thanChuong', 'suyNhuoc', 'giaiDoc', null, 'kinhCong']);
    expect(c.passives).toEqual(['hoiXuanTran']);
    expect(c.available).toBe(true);
    expect(listAvailableCharacters().some((x) => x.id === 'daiPhu')).toBe(true);
    expect(t('char.daiPhu')).toBe('Đại Phu');
    expect(t('skill.thanChuong')).toBe('Thần Chưởng');
    expect(t('combat.giaiDoc')).toBe('Giải Độc');
    expect(t('skilldesc.thanChuong')).toContain('175');
    expect(t('skilldesc.suyNhuoc')).toContain('10%');
    expect(t('skilldesc.giaiDoc')).toContain('Suy Nhược');
    expect(t('charinfo.daiPhu.f1')).toContain('175');
    expect(t('charinfo.daiPhu.f2')).toContain('10%');
    expect(t('charinfo.daiPhu.f3')).toContain('1,5 giây');
    expect(t('charinfo.daiPhu.pass')).toContain('1 giây');

    expect(THAN_CHUONG_BASE_DAMAGE).toBe(175);
    expect(THAN_CHUONG_SKILL.duration).toBe(180);
    expect(THAN_CHUONG_SKILL.canKep).toBe(true);
    expect(THAN_CHUONG_SKILL.hits[0]!.tick).toBeGreaterThanOrEqual(24);
    expect(THAN_CHUONG_SKILL.hits[0]!.damage).toBe(175);
    expect(THAN_CHUONG_SKILL.range).toBe(7);

    expect(SUY_NHUOC_SKILL.duration).toBe(90);
    expect(SUY_NHUOC_SKILL.commitTick).toBe(66);
    expect(SUY_NHUOC_SKILL.selfAoE).toBe(true);
    expect(SUY_NHUOC_SKILL.uninterruptible).toBe(true);
    expect(SUY_NHUOC_SKILL.cooldown).toBe(900);

    expect(GIAI_DOC_SKILL.duration).toBe(90);
    expect(GIAI_DOC_SKILL.commitTick).toBe(18);
    expect(GIAI_DOC_SKILL.selfAoE).toBe(true);
    expect(GIAI_DOC_SKILL.uninterruptible).toBe(true);
    expect(GIAI_DOC_SKILL.cooldown).toBe(1200);
    expect(ANIM_TICK_LENGTHS.suyNhuoc).toBe(90);
    expect(ANIM_TICK_LENGTHS.giaiDoc).toBe(90);
    expect(HOI_XUAN_CHARGE_TICKS).toBe(60);
  });

  it('F1 Thần Chưởng deals 175 base at 5m range (no self Hồi Xuân) and supports kẹp stacking', () => {
    setForcedProcs([]);
    // Put enemy at 4.5m -> inside 5m chưởng range, outside 1.3m melee.
    const w = mkDuel(1, 'daiPhu', 'thietThuong', 4.5);
    w.fighters[1]!.hp = 5000;
    w.fighters[1]!.maxHp = 5000;

    // Đại Phu never buffs itself with Hồi Xuân Trận: plain 175.
    const ev = run(w, 60, (tick) => (tick === 0 ? [{ actor: 0, type: 'skill', skillId: 'thanChuong' }] : []));
    const h = hits(ev);
    expect(h).toHaveLength(1);
    expect(h[0]!.dmg).toBe(175);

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
    // 175 ×2 kẹp = 350 (no self Hồi Xuân)
    expect(relHit[0]!.dmg).toBe(175 * 2);
  });

  it('Procs Chân Vũ (20%, ×4 = +300%), Bạo Kích (35%, +30%), together ×4.3 (+330%), plus Nộ +5pp on 175 base', () => {
    const castAndMeasure = (procs: string[]) => {
      setForcedProcs(procs);
      const w = mkDuel(3, 'daiPhu', 'thietThuong', 4.0);
      w.fighters[1]!.hp = 5000;
      w.fighters[1]!.maxHp = 5000;
      const ev = run(w, 60, (tick) => (tick === 0 ? [{ actor: 0, type: 'skill', skillId: 'thanChuong' }] : []));
      return hits(ev)[0]!.dmg;
    };
    const baseSelf = castAndMeasure([]); // 175
    const chanVuDmg = castAndMeasure(['daiChanVu']); // 175 + round(175 * 3.0) = 700
    const baoKichDmg = castAndMeasure(['daiBaoKich']); // 175 + round(175 * 0.3) = 175 + 53 = 228
    const bothDmg = castAndMeasure(['daiChanVu', 'daiBaoKich']); // 175 + round(175 * 3.3) = 175 + 578 = 753
    expect(baseSelf).toBe(175);
    expect(chanVuDmg).toBe(700);
    expect(baoKichDmg).toBe(228);
    expect(bothDmg).toBe(753);

    // Verify rates & Nộ (+5pp) & independent co-occurrence over 4000 seeds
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

  it('F2 Suy Nhược: applies at tick 90 (1.5s), -10% dmg/def/maxHp in 7m, expires at 480 keeping hp, refresh does not stack, cd 900', () => {
    setForcedProcs([]);
    const w = mkCustom(5, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      { id: 1, teamId: 0, x: 1.5, z: 0, characterId: 'thietThuong' }, // ally inside 4m -> NOT debuffed
      { id: 2, teamId: 1, x: 2.5, z: 0, characterId: 'thietThuong' }, // enemy inside 4m -> debuffed!
      { id: 3, teamId: 1, x: 7.4, z: 0, characterId: 'cungThu' }, // enemy outside 7m -> NOT debuffed
    ]);
    // Run first 66 ticks (ticks 0..65 -> cast.tick reaches 65): NOT committed yet!
    const preEv = run(w, 66, (tick) =>
      tick === 0 ? [{ actor: 0, type: 'skill', skillId: 'suyNhuoc' }] : []
    );
    expect(preEv.some((e) => e.type === 'commit' && e.skillId === 'suyNhuoc')).toBe(false);
    expect(w.fighters[2]!.suyNhuocTicks).toBe(0);
    expect(w.fighters[2]!.maxHp).toBe(1000);
    expect(w.fighters[0]!.cast?.skillId).toBe('suyNhuoc');
    expect(w.fighters[0]!.cast?.tick).toBe(65);

    // Tick 66: exact commit and Suy Nhược application (0.5s real earlier than before)!
    const commitEv = step(w, []);
    expect(commitEv.some((e) => e.type === 'commit' && e.skillId === 'suyNhuoc' && e.tick === 66)).toBe(true);
    expect(commitEv.some((e) => e.type === 'status' && e.status === 'suyNhuoc' && e.targetId === 2 && e.tick === 66)).toBe(true);
    expect(w.fighters[0]!.cooldowns.suyNhuoc).toBe(SUY_NHUOC_COOLDOWN - 66);
    expect(w.fighters[1]!.suyNhuocTicks).toBe(0);
    expect(w.fighters[3]!.suyNhuocTicks).toBe(0);

    const f2Target = w.fighters[2]!;
    // Thương Khách maxHp = 1000 -> -10% = 900; hp clamped to 900!
    expect(f2Target.maxHp).toBe(900);
    expect(f2Target.hp).toBe(900);
    expect(f2Target.suyNhuocHpCut).toBe(100);
    expect(f2Target.suyNhuocTicks).toBe(SUY_NHUOC_DURATION);

    // Check -10% defense (+10% incoming dmg) & -10% outgoing damage individually:
    const vulnWorld = mkCustom(7, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'cungThu' },
      { id: 1, teamId: 1, x: 3.0, z: 0, characterId: 'thietThuong' },
    ]);
    vulnWorld.fighters[1]!.suyNhuocTicks = 200;
    const hVuln = hits(
      run(vulnWorld, 50, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'normal' }] : []))
    );
    expect(hVuln[0]!.dmg).toBe(Math.round(50 * 1.1)); // 55

    const weakWorld = mkCustom(8, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'cungThu' },
      { id: 1, teamId: 1, x: 3.0, z: 0, characterId: 'thietThuong' },
    ]);
    weakWorld.fighters[0]!.suyNhuocTicks = 200;
    const hWeak = hits(
      run(weakWorld, 50, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'normal' }] : []))
    );
    expect(hWeak[0]!.dmg).toBe(Math.round(50 * 0.9)); // 45

    // Combined -10% outgoing & +10% incoming -> 100 * 0.9 * 1.1 = 99
    const bothWorld = mkCustom(18, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'cungThu' },
      { id: 1, teamId: 1, x: 3.0, z: 0, characterId: 'thietThuong' },
    ]);
    bothWorld.fighters[0]!.suyNhuocTicks = 200;
    bothWorld.fighters[1]!.suyNhuocTicks = 200;
    const hBoth = hits(
      run(bothWorld, 50, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'normal' }] : []))
    );
    expect(hBoth[0]!.dmg).toBe(Math.round(50 * 0.9 * 1.1)); // 50

    // Recast refresh: reset cd on daiPhu, reduce enemy hp to 700, run 200 ticks, recast F2 -> refreshes timer without stacking cut!
    f2Target.hp = 700;
    w.fighters[0]!.cooldowns = {};
    run(w, 200);
    expect(f2Target.suyNhuocTicks).toBe(SUY_NHUOC_DURATION - 200);
    run(w, 95, (tick) => (tick === 0 ? [{ actor: 0, type: 'skill', skillId: 'suyNhuoc' }] : []));
    expect(f2Target.maxHp).toBe(900);
    expect(f2Target.hp).toBe(700);
    expect(f2Target.suyNhuocTicks).toBeGreaterThan(445);

    // Run until expiry (480 ticks): maxHp returns to 1000, current hp stays at 700!
    run(w, SUY_NHUOC_DURATION + 5);
    expect(f2Target.suyNhuocTicks).toBe(0);
    expect(f2Target.maxHp).toBe(1000);
    expect(f2Target.hp).toBe(700);
  });

  it('F2 & F3 cast immediately in place (no target or distant target), cannot be cancelled by commands, only death stops cast', () => {
    setForcedProcs([]);

    // 1. Cast F2 & F3 without target OR with distant target at 20m -> zero chasing / zero movement!
    for (const skillId of ['suyNhuoc', 'giaiDoc'] as const) {
      // Case A: no target selected, enemy 20m away
      const wNoTgt = mkCustom(201, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
        { id: 1, teamId: 1, x: 20, z: 0, characterId: 'thietThuong' },
      ]);
      const evNoTgt = run(wNoTgt, 95, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId }] : []));
      expect(evNoTgt.some((e) => e.type === 'castStart' && e.skillId === skillId && e.tick === 0)).toBe(true);
      const expectedCommit = skillId === 'giaiDoc' ? 18 : 66;
      expect(evNoTgt.some((e) => e.type === 'commit' && e.skillId === skillId && e.tick === expectedCommit)).toBe(true);
      expect(wNoTgt.fighters[0]!.x).toBe(0);
      expect(wNoTgt.fighters[0]!.z).toBe(0);
      expect(wNoTgt.fighters[0]!.targetId).toBeNull();

      // Case B: distant target selected (autoAttack: false and autoAttack: true) -> casts in place, does not chase!
      const wFarTgt = mkCustom(202, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
        { id: 1, teamId: 1, x: 20, z: 0, characterId: 'thietThuong' },
      ]);
      const evFarTgt = run(wFarTgt, 90, (t) =>
        t === 0
          ? [
              { actor: 0, type: 'target', targetId: 1, autoAttack: false },
              { actor: 0, type: 'skill', skillId },
            ]
          : []
      );
      expect(evFarTgt.some((e) => e.type === 'castStart' && e.skillId === skillId && e.tick === 0)).toBe(true);
      expect(wFarTgt.fighters[0]!.x).toBe(0);
      expect(wFarTgt.fighters[0]!.z).toBe(0);

      // Even if already chasing a distant target with autoAttack=true, pressing F2/F3 halts chase and casts in place!
      const wChasing = mkCustom(203, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
        { id: 1, teamId: 1, x: 20, z: 0, characterId: 'thietThuong' },
      ]);
      run(wChasing, 10, (t) => (t === 0 ? [{ actor: 0, type: 'target', targetId: 1, autoAttack: true }] : []));
      const xBeforeCast = wChasing.fighters[0]!.x;
      expect(xBeforeCast).toBeGreaterThan(0);
      const evStopChase = run(wChasing, 85, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId }] : []));
      expect(evStopChase.some((e) => e.type === 'castStart' && e.skillId === skillId && e.tick === 10)).toBe(true);
      expect(wChasing.fighters[0]!.x).toBe(xBeforeCast);
      expect(wChasing.fighters[0]!.state).toBe('recovery');
    }

    // 2. Uninterruptible by move, target, duplicate skill, other skill, and potion; effect still fires at exact tick 90!
    for (const skillId of ['suyNhuoc', 'giaiDoc'] as const) {
      const wSpam = createWorld({
        seed: 204,
        config: { countdownTicks: 0, warmupTicks: 0, hpPotionsPerRound: 5, mpPotionsPerRound: 0, evadeChance: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu', hp: 500, maxHp: 900 },
          { id: 1, teamId: 0, x: 2.0, z: 0, characterId: 'thietThuong' },
          { id: 2, teamId: 1, x: 2.0, z: 0, characterId: 'ninja' },
        ],
      });
      wSpam.fighters[1]!.poisonTicks = 400;
      wSpam.fighters[1]!.maxHp -= 250;

      const evSpam = run(wSpam, 91, (t) => {
        if (t === 0) return [{ actor: 0, type: 'skill', skillId }];
        if (t === 10) return [{ actor: 0, type: 'move', x: 10, z: 5 }];
        if (t === 20) return [{ actor: 0, type: 'target', targetId: 2, autoAttack: false }];
        if (t === 30) return [{ actor: 0, type: 'skill', skillId }]; // duplicate press
        if (t === 40) return [{ actor: 0, type: 'potion', kind: 'hp' }];
        if (t === 50) return [{ actor: 0, type: 'skill', skillId: 'thanChuong' }]; // other skill queued
        return [];
      });

      expect(evSpam.some((e) => e.type === 'cancel')).toBe(false);
      expect(evSpam.some((e) => e.type === 'whiff')).toBe(false);
      expect(evSpam.some((e) => e.type === 'potion' && e.actor === 0 && e.tick === 40)).toBe(true);
      const commit = evSpam.find((e) => e.type === 'commit' && e.skillId === skillId);
      expect(commit?.tick).toBe(skillId === 'giaiDoc' ? 18 : 66);
      // Stayed at origin until tick 90, then queued thanChuong started at tick 90!
      expect(wSpam.fighters[0]!.x).toBe(0);
      expect(wSpam.fighters[0]!.hp).toBe(700);
      expect(evSpam.some((e) => e.type === 'castStart' && e.skillId === 'thanChuong' && e.tick === 90)).toBe(true);
      if (skillId === 'suyNhuoc') {
        expect(wSpam.fighters[2]!.suyNhuocTicks).toBeGreaterThan(450);
      } else {
        expect(wSpam.fighters[1]!.poisonTicks).toBe(0);
      }

      // If only move was issued during cast (no queued skill afterward), moves after tick 90!
      const wMoveAfter = mkCustom(205, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
        { id: 1, teamId: 1, x: 2.0, z: 0, characterId: 'ninja' },
      ]);
      run(wMoveAfter, 95, (t) => {
        if (t === 0) return [{ actor: 0, type: 'skill', skillId }];
        if (t === 25) return [{ actor: 0, type: 'move', x: 5, z: 0 }];
        return [];
      });
      expect(wMoveAfter.fighters[0]!.x).toBeGreaterThan(0);
    }

    // 3. Death DOES interrupt F2/F3 cast and prevents tick-90 effect!
    const wDead = mkCustom(206, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu', hp: 10 },
      { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'quyenSu' },
    ]);
    const evDead = run(wDead, 100, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'suyNhuoc' }];
      if (t === 10) return [{ actor: 1, type: 'skill', skillId: 'quyenLien' }];
      return [];
    });
    expect(evDead.some((e) => e.type === 'death' && e.actor === 0)).toBe(true);
    expect(evDead.some((e) => e.type === 'commit' && e.skillId === 'suyNhuoc')).toBe(false);
    expect(wDead.fighters[1]!.suyNhuocTicks).toBe(0);
  });

  it('F3 Giải Độc: cleanses poison, Suy Nhược, and root individually/together in 7m at tick 90, never removes buffs, cd 1200 survives death', () => {
    // 1. Cleanse all debuff types on self + ally within 4m; leave >7m ally & enemy untouched; preserve all buffs
    const w = mkCustom(9, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      { id: 1, teamId: 0, x: 3.5, z: 0, characterId: 'thietThuong' }, // in 4m -> cleansed
      { id: 2, teamId: 0, x: 7.5, z: 0, characterId: 'kiemKhach' }, // > 7m -> untouched
      { id: 3, teamId: 1, x: 2.0, z: 0, characterId: 'ninja' }, // enemy in 4m -> untouched
    ]);

    // Apply all 3 debuffs: poison (-250 maxHp), suyNhuoc (-10% maxHp), root (60 ticks)
    for (const f of w.fighters) {
      f.poisonTicks = 500;
      f.maxHp -= 250;
      const suyCut = Math.round(f.maxHp * 0.1);
      f.suyNhuocHpCut = suyCut;
      f.suyNhuocTicks = 400;
      f.maxHp -= suyCut;
      f.hp = Math.min(f.hp, f.maxHp);
      f.rootTicks = 200;
    }

    // Also set ALL beneficial buffs on ally 1 (and Tốc Kích on ninja ally 2 inside 4m) to prove F3 never removes buffs!
    const ally1 = w.fighters[1]!;
    ally1.hoiXuanTicks = 200;
    ally1.maxHp += HOI_XUAN_MAX_HP_BONUS;
    ally1.bossBuffTicks = 500;
    ally1.maxHp += 100;
    ally1.rageTicks = 600;
    ally1.storedBonus = 280;
    ally1.storedBonusTicks = 250;
    ally1.dodgeBuff = 0.3;
    ally1.combo = 4;
    ally1.comboTicks = 200;
    ally1.nhietDan = 5;

    // Verify NOT cleansed before tick 18 (73: F3 effect moved to 0.3s):
    const preEv = run(w, 18, (tick) => (tick === 0 ? [{ actor: 0, type: 'skill', skillId: 'giaiDoc' }] : []));
    expect(preEv.some((e) => e.type === 'cleanse')).toBe(false);
    expect(w.fighters[0]!.poisonTicks).toBeGreaterThan(400);
    expect(ally1.suyNhuocTicks).toBeGreaterThan(300);
    expect(ally1.rootTicks).toBeGreaterThan(100);

    // At tick 18: cleansed (0.3s)!
    const commitEv = step(w, []);
    expect(commitEv.some((e) => e.type === 'commit' && e.skillId === 'giaiDoc' && e.tick === 18)).toBe(true);
    const cleanseEvs = commitEv.filter((e): e is Extract<SimEvent, { type: 'cleanse' }> => e.type === 'cleanse');
    expect(cleanseEvs.filter((e) => e.targetId === 0).map((e) => e.status)).toEqual(['poison', 'suyNhuoc', 'root']);
    expect(cleanseEvs.filter((e) => e.targetId === 1).map((e) => e.status)).toEqual(['poison', 'suyNhuoc', 'root']);
    expect(cleanseEvs.some((e) => e.targetId === 2 || e.targetId === 3)).toBe(false);

    // Self 0 restored cleanly
    expect(w.fighters[0]!.poisonTicks).toBe(0);
    expect(w.fighters[0]!.suyNhuocTicks).toBe(0);
    expect(w.fighters[0]!.suyNhuocHpCut).toBe(0);
    expect(w.fighters[0]!.rootTicks).toBe(0);
    expect(w.fighters[0]!.maxHp).toBe(900);

    // Ally 1 debuffs gone, maxHp restored (1000 base + 50 hoiXuan + 100 bossBuff), ALL buffs preserved!
    expect(ally1.poisonTicks).toBe(0);
    expect(ally1.suyNhuocTicks).toBe(0);
    expect(ally1.suyNhuocHpCut).toBe(0);
    expect(ally1.rootTicks).toBe(0);
    expect(ally1.maxHp).toBe(1000 + HOI_XUAN_MAX_HP_BONUS + 100);
    expect(ally1.hoiXuanTicks).toBeGreaterThan(100);
    expect(ally1.bossBuffTicks).toBeGreaterThan(400);
    expect(ally1.rageTicks).toBeGreaterThan(500);
    expect(ally1.storedBonus).toBe(280);
    expect(ally1.dodgeBuff).toBe(0.3);
    expect(ally1.combo).toBe(4);
    expect(ally1.nhietDan).toBe(5);

    // Also verify Ninja Tốc Kích buff is preserved when Giải Độc cleanses Ninja's debuff:
    const wTk = mkCustom(95, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      { id: 1, teamId: 0, x: 1.5, z: 0, characterId: 'ninja' },
      { id: 2, teamId: 1, x: 2.5, z: 0, characterId: 'thietThuong', hp: 5000, maxHp: 5000 },
    ]);
    wTk.fighters[1]!.suyNhuocTicks = 400;
    wTk.fighters[1]!.suyNhuocHpCut = 80;
    wTk.fighters[1]!.maxHp -= 80;
    wTk.fighters[1]!.tocKichActive = true;
    wTk.fighters[1]!.tocKichTargetId = 2;
    wTk.fighters[1]!.tocKichElapsedTicks = 400;
    wTk.fighters[1]!.tocKichGapTicks = 0;
    run(wTk, 95, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'giaiDoc' }];
      if (t === 50) return [{ actor: 1, type: 'target', targetId: 2, autoAttack: false }, { actor: 1, type: 'skill', skillId: 'normal' }];
      return [];
    });
    expect(wTk.fighters[1]!.suyNhuocTicks).toBe(0);
    expect(wTk.fighters[1]!.tocKichActive).toBe(true);

    // Cleansed ally can immediately move again (root removed)!
    const allyXBefore = ally1.x;
    run(w, 5, (t) => (t === 0 ? [{ actor: 1, type: 'move', x: 8, z: 0 }] : []));
    expect(ally1.x).toBeGreaterThan(allyXBefore);

    // >7m ally & enemy still have their debuffs
    expect(w.fighters[2]!.poisonTicks).toBeGreaterThan(300);
    expect(w.fighters[2]!.suyNhuocTicks).toBeGreaterThan(200);
    expect(w.fighters[2]!.rootTicks).toBeGreaterThan(50);
    expect(w.fighters[3]!.poisonTicks).toBeGreaterThan(300);
    expect(w.fighters[3]!.suyNhuocTicks).toBeGreaterThan(200);
    expect(w.fighters[3]!.rootTicks).toBeGreaterThan(50);

    // Cooldown 1200 ticks
    const cdAfterCast = w.fighters[0]!.cooldowns.giaiDoc ?? 0;
    expect(cdAfterCast).toBeGreaterThan(600);
    expect(cdAfterCast).toBeLessThanOrEqual(GIAI_DOC_COOLDOWN);

    // Verify F3 cleanses each debuff individually as well:
    for (const kind of ['poison', 'suyNhuoc', 'root'] as const) {
      const wi = mkCustom(99, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
        { id: 1, teamId: 0, x: 2.0, z: 0, characterId: 'thietThuong' },
        { id: 2, teamId: 1, x: 25, z: 0, characterId: 'cungThu' },
      ]);
      if (kind === 'poison') {
        wi.fighters[1]!.poisonTicks = 300;
        wi.fighters[1]!.maxHp -= 250;
      } else if (kind === 'suyNhuoc') {
        wi.fighters[1]!.suyNhuocTicks = 300;
        wi.fighters[1]!.suyNhuocHpCut = 100;
        wi.fighters[1]!.maxHp -= 100;
      } else {
        wi.fighters[1]!.rootTicks = 200;
      }
      const evi = run(wi, 95, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'giaiDoc' }] : []));
      expect(evi.filter((e) => e.type === 'cleanse').map((e) => (e as Extract<SimEvent, { type: 'cleanse' }>).status)).toEqual([kind]);
      expect(wi.fighters[1]!.poisonTicks).toBe(0);
      expect(wi.fighters[1]!.suyNhuocTicks).toBe(0);
      expect(wi.fighters[1]!.rootTicks).toBe(0);
      expect(wi.fighters[1]!.maxHp).toBe(1000 + HOI_XUAN_MAX_HP_BONUS);
    }

    // Verify F3 cooldown persists across death & respawn in TLC:
    const tlc = mkCustom(
      10,
      [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu', tier: 'human' },
        { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'quyenSu', tier: 'superHard' },
      ],
      'theLucChien'
    );
    // Cast F3 (cd = 1200), reach tick 90 commit, then get killed!
    run(tlc, 91, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'giaiDoc' }] : []));
    const cdBeforeDeath = tlc.fighters[0]!.cooldowns.giaiDoc ?? 0;
    expect(cdBeforeDeath).toBe(1200 - 90);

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
    expect(tlc.fighters[0]!.cooldowns.giaiDoc).toBeGreaterThan(50);
    expect(tlc.fighters[0]!.cooldowns.giaiDoc).toBeLessThan(1200 - 570);
  });

  it('Passive Hồi Xuân Trận: requires 60 continuous ticks in 4m (exit resets counter), 240t linger, +8%/+8%/+50, non-stacking, turns off on death', () => {
    setForcedProcs([]);
    // 1. In 4m vs out of 4m + 60-tick charge + non-stacking across 2 Đại Phu:
    const w = mkCustom(11, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      { id: 1, teamId: 0, x: -1.0, z: 0, characterId: 'daiPhu' }, // second Đại Phu on team 0 -> MUST NOT stack!
      { id: 2, teamId: 0, x: 2.5, z: 0, characterId: 'kiemKhach' }, // ally inside 4m of BOTH (2.5m and 3.5m)
      { id: 3, teamId: 0, x: 6.5, z: 0, characterId: 'cungThu' }, // ally outside 4m of BOTH
      { id: 4, teamId: 1, x: 20, z: 0, characterId: 'thietThuong' }, // far enemy
    ]);
    w.fighters[2]!.hp = 700; // below 900 max

    // First 59 ticks in zone -> counter builds 1..59, NO buff yet!
    run(w, 59);
    expect(w.fighters[0]!.hoiXuanZoneTicks).toBe(59);
    expect(w.fighters[2]!.hoiXuanZoneTicks).toBe(59);
    expect(w.fighters[0]!.hoiXuanTicks).toBe(0);
    expect(w.fighters[2]!.hoiXuanTicks).toBe(0);
    expect(w.fighters[2]!.maxHp).toBe(900);
    expect(w.fighters[2]!.hp).toBe(700);
    expect(w.fighters[3]!.hoiXuanZoneTicks).toBe(0);

    // Tick 60 -> reaches 60 continuous ticks: buffs activate (+50 maxHp/+50 hp once, NOT +100)!
    step(w, []);
    expect(w.fighters[0]!.hoiXuanZoneTicks).toBe(60);
    expect(w.fighters[2]!.hoiXuanZoneTicks).toBe(60);
    expect(w.fighters[0]!.maxHp).toBe(950);
    expect(w.fighters[0]!.hp).toBe(950);
    expect(w.fighters[2]!.maxHp).toBe(950);
    expect(w.fighters[2]!.hp).toBe(750);
    expect(w.fighters[2]!.hoiXuanTicks).toBe(HOI_XUAN_LINGER_TICKS);
    expect(w.fighters[3]!.maxHp).toBe(850);
    expect(w.fighters[3]!.hoiXuanTicks).toBe(0);

    // Next tick still inside: zone counter stays capped at 60, refreshes timer without adding +50 again!
    step(w, []);
    expect(w.fighters[2]!.hoiXuanZoneTicks).toBe(60);
    expect(w.fighters[2]!.maxHp).toBe(950);
    expect(w.fighters[2]!.hp).toBe(750);

    // Leave BEFORE 60 ticks on a fresh test -> resets counter to 0, needs full 60 continuous ticks again!
    const wReset = mkCustom(111, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      { id: 1, teamId: 0, x: 3.5, z: 0, characterId: 'kiemKhach' },
      { id: 2, teamId: 1, x: 25, z: 0, characterId: 'ninja' },
    ]);
    run(wReset, 40);
    expect(wReset.fighters[1]!.hoiXuanZoneTicks).toBe(40);
    expect(wReset.fighters[1]!.hoiXuanTicks).toBe(0);
    // Step out past 4m for 1 tick -> counter drops to 0!
    wReset.fighters[1]!.x = 4.5;
    step(wReset, []);
    expect(wReset.fighters[1]!.hoiXuanZoneTicks).toBe(0);
    expect(wReset.fighters[1]!.hoiXuanTicks).toBe(0);
    // Move back inside and run 59 ticks -> still 59 (not 40+59), no buff yet; 60th tick buffs!
    wReset.fighters[1]!.x = 2.0;
    run(wReset, 59);
    expect(wReset.fighters[1]!.hoiXuanZoneTicks).toBe(59);
    expect(wReset.fighters[1]!.hoiXuanTicks).toBe(0);
    step(wReset, []);
    expect(wReset.fighters[1]!.hoiXuanZoneTicks).toBe(60);
    expect(wReset.fighters[1]!.hoiXuanTicks).toBe(HOI_XUAN_LINGER_TICKS);

    // Move ally 2 far outside (> 4m from both Dai Phu) AFTER buffed -> zone counter resets to 0, buff lingers 240 ticks!
    // Use x=8.5 so fighter reaches destination and returns to idle well within 100 ticks.
    run(w, 100, (t) => (t === 0 ? [{ actor: 2, type: 'move', x: 8.5, z: 0 }] : []));
    expect(w.fighters[2]!.state).toBe('idle');
    expect(w.fighters[2]!.x).toBeGreaterThan(6.5);
    expect(w.fighters[2]!.hoiXuanZoneTicks).toBe(0);
    const ticksLeftAfterLeave = w.fighters[2]!.hoiXuanTicks;
    expect(ticksLeftAfterLeave).toBeGreaterThan(100);
    expect(ticksLeftAfterLeave).toBeLessThan(240);
    // Re-enter for 20 ticks while still lingering: zone counter is 20 (<60), so linger keeps counting down without refreshing!
    w.fighters[2]!.x = 2.0;
    run(w, 20);
    expect(w.fighters[2]!.hoiXuanZoneTicks).toBe(20);
    expect(w.fighters[2]!.hoiXuanTicks).toBe(ticksLeftAfterLeave - 20);
    // Leave again -> zone counter back to 0 and expire remaining linger:
    w.fighters[2]!.x = 15;
    w.fighters[2]!.hp = 930;
    const remBeforeExit = w.fighters[2]!.hoiXuanTicks;
    run(w, remBeforeExit - 1);
    expect(w.fighters[2]!.hoiXuanTicks).toBe(1);
    expect(w.fighters[2]!.maxHp).toBe(950);
    step(w, []);
    expect(w.fighters[2]!.hoiXuanTicks).toBe(0);
    expect(w.fighters[2]!.maxHp).toBe(900);
    expect(w.fighters[2]!.hp).toBe(900); // clamped back to 900!

    // 2. Đại Phu dies -> zone counters reset, remaining buff on ally lasts exact 240 ticks (4s):
    const wDeath = mkCustom(12, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      { id: 1, teamId: 0, x: 2.0, z: 0, characterId: 'kiemKhach' },
      { id: 2, teamId: 1, x: 1.0, z: 0, characterId: 'quyenSu' },
    ]);
    run(wDeath, 60);
    expect(wDeath.fighters[1]!.hoiXuanTicks).toBe(240);
    wDeath.fighters[0]!.hp = 1;
    const deathEv = run(wDeath, 25, (t) => (t === 0 ? [{ actor: 2, type: 'skill', skillId: 'quyenLien' }] : []));
    expect(deathEv.some((e) => e.type === 'death' && e.actor === 0)).toBe(true);
    expect(wDeath.fighters[1]!.hoiXuanZoneTicks).toBe(0);
    const rem = wDeath.fighters[1]!.hoiXuanTicks;
    expect(rem).toBeGreaterThan(215);
    expect(rem).toBeLessThanOrEqual(240);
    run(wDeath, rem - 1);
    expect(wDeath.fighters[1]!.maxHp).toBe(950);
    step(wDeath, []);
    expect(wDeath.fighters[1]!.hoiXuanTicks).toBe(0);
    expect(wDeath.fighters[1]!.maxHp).toBe(900);

    // 3. Verify exact +8% base damage and +8% defense (0.92x taken) after 60-tick charge:
    const dmgWorld = mkCustom(13, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      { id: 1, teamId: 0, x: 3.5, z: 0, characterId: 'cungThu' }, // attacker gets +8% dmg after 60 ticks
      { id: 2, teamId: 1, x: 10.0, z: 0, characterId: 'thietThuong' }, // outside range of Dai Phu
    ]);
    run(dmgWorld, 60);
    expect(dmgWorld.fighters[1]!.hoiXuanTicks).toBe(240);
    const hBuffedAtk = hits(
      run(dmgWorld, 50, (t) => (t === 0 ? [{ actor: 1, type: 'target', targetId: 2 }, { actor: 1, type: 'skill', skillId: 'normal' }] : []))
    );
    expect(hBuffedAtk[0]!.dmg).toBe(Math.round(50 * 1.08)); // 54

    const defWorld = mkCustom(14, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      { id: 1, teamId: 1, x: 6.0, z: 0, characterId: 'cungThu' }, // enemy attacker NOT buffed
      { id: 2, teamId: 0, x: 2.0, z: 0, characterId: 'thietThuong' }, // buffed ally target (+8% def)
    ]);
    run(defWorld, 60);
    expect(defWorld.fighters[2]!.hoiXuanTicks).toBe(240);
    const hBuffedDef = hits(
      run(defWorld, 50, (t) =>
        t === 0 ? [{ actor: 1, type: 'target', targetId: 2 }, { actor: 1, type: 'skill', skillId: 'normal' }] : []
      )
    );
    expect(hBuffedDef[0]!.dmg).toBe(Math.round(50 * 0.92)); // 46
  });

  it('Hồi Xuân Trận (16b): >6 allies in 4m prioritizes human -> superHard -> hard -> normal -> easy, then distance, then id; never itself', () => {
    // Place lower-tier allies CLOSER and higher-tier allies FARTHER (all within 4m):
    // Tier priority MUST override closer distance!
    const w = mkCustom(
      77,
      [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
        { id: 1, teamId: 0, x: 0.4, z: 0, characterId: 'kiemKhach', tier: 'easy' }, // closest, but easy -> excluded!
        { id: 2, teamId: 0, x: 0.8, z: 0, characterId: 'kiemKhach', tier: 'easy' }, // 2nd closest, easy -> excluded!
        { id: 3, teamId: 0, x: 1.5, z: 0, characterId: 'kiemKhach', tier: 'normal' }, // normal closer (1.5m) -> included (#5)
        { id: 4, teamId: 0, x: 3.6, z: 0, characterId: 'kiemKhach', tier: 'normal' }, // normal farther (3.6m) -> excluded!
        { id: 5, teamId: 0, x: 2.2, z: 0, characterId: 'kiemKhach', tier: 'normal' }, // normal mid (2.2m) -> included (#6)
        { id: 6, teamId: 0, x: 2.9, z: 0, characterId: 'kiemKhach', tier: 'hard' }, // hard (2.9m) -> included (#3/#4, tie broken by id)
        { id: 7, teamId: 0, x: 2.9, z: 0, characterId: 'kiemKhach', tier: 'hard' }, // hard (2.9m) -> included (#3/#4)
        { id: 8, teamId: 0, x: 3.3, z: 0, characterId: 'kiemKhach', tier: 'superHard' }, // superHard (3.3m) -> included (#2)
        { id: 9, teamId: 0, x: 3.9, z: 0, characterId: 'kiemKhach', tier: 'human' }, // human (3.9m, farthest!) -> included (#1)
        { id: 10, teamId: 1, x: 30, z: 0, characterId: 'ninja' },
      ],
      'theLucChien'
    );

    run(w, 59);
    expect(w.fighters.filter((f) => f.hoiXuanTicks > 0)).toHaveLength(0);
    step(w, []);
    expect(w.fighters[0]!.hoiXuanTicks).toBe(0); // never buffs itself
    const buffedIds = w.fighters.filter((f) => f.hoiXuanTicks > 0).map((f) => f.id);
    // Selected 6: human(9), superHard(8), hard(6,7), nearest two normals(3,5)
    expect(buffedIds).toEqual([3, 5, 6, 7, 8, 9]);

    // Also verify tier priority in Lôi đài mode (up to 10 fighters = 1 Đại Phu + 8 allies + 1 enemy):
    const wLd = mkCustom(771, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      { id: 1, teamId: 0, x: 0.4, z: 0, characterId: 'kiemKhach', tier: 'easy' },
      { id: 2, teamId: 0, x: 0.8, z: 0, characterId: 'kiemKhach', tier: 'easy' },
      { id: 3, teamId: 0, x: 1.5, z: 0, characterId: 'kiemKhach', tier: 'normal' },
      { id: 4, teamId: 0, x: 2.0, z: 0, characterId: 'kiemKhach', tier: 'hard' },
      { id: 5, teamId: 0, x: 2.4, z: 0, characterId: 'kiemKhach', tier: 'hard' },
      { id: 6, teamId: 0, x: 3.0, z: 0, characterId: 'kiemKhach', tier: 'superHard' },
      { id: 7, teamId: 0, x: 3.5, z: 0, characterId: 'kiemKhach', tier: 'superHard' },
      { id: 8, teamId: 0, x: 3.9, z: 0, characterId: 'kiemKhach', tier: 'human' },
      { id: 9, teamId: 1, x: 30, z: 0, characterId: 'ninja' },
    ]);
    run(wLd, 60);
    expect(wLd.fighters.filter((f) => f.hoiXuanTicks > 0).map((f) => f.id)).toEqual([3, 4, 5, 6, 7, 8]);

    // Same-tier distance & id tie-break when all 8 are 'normal':
    const allies: FighterInit[] = [];
    for (let k = 1; k <= 8; k += 1) {
      allies.push({ id: k, teamId: 0, x: k <= 2 ? 2.0 : 0.4 * k, z: 0, characterId: 'kiemKhach', tier: 'normal' });
    }
    const wTie = mkCustom(78, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      allies[0]!,
      ...allies.slice(1),
      { id: 9, teamId: 1, x: 30, z: 0, characterId: 'ninja' },
    ]);
    run(wTie, 60);
    expect(wTie.fighters.filter((f) => f.hoiXuanTicks > 0).map((f) => f.id)).toEqual([1, 2, 3, 4, 5, 6]);

    // Ally just outside 4m is never charged or buffed
    const wOut = mkCustom(79, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      { id: 1, teamId: 0, x: 4.2, z: 0, characterId: 'kiemKhach' },
      { id: 2, teamId: 1, x: 25, z: 0, characterId: 'ninja' },
    ]);
    run(wOut, 80);
    expect(wOut.fighters[1]!.hoiXuanZoneTicks).toBe(0);
    expect(wOut.fighters[1]!.hoiXuanTicks).toBe(0);
  });

  it('determinism + snapshot/restore + wire round-trip preserve hoiXuanZoneTicks and active uninterruptible casts bit-exactly', () => {
    setForcedProcs([]);
    const runMatch = (seed: number) => {
      const w = mkCustom(seed, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
        { id: 1, teamId: 0, x: 3.0, z: 0, characterId: 'kiemKhach' },
        { id: 2, teamId: 1, x: 2.0, z: 0, characterId: 'ninja' },
      ]);
      w.fighters[1]!.poisonTicks = 300;
      w.fighters[1]!.maxHp -= 250;
      run(w, 95, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'suyNhuoc' }] : []));
      run(w, 95, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'giaiDoc' }] : []));
      return w;
    };

    const wA = runMatch(42);
    const wB = runMatch(42);
    expect(hashWorld(wA)).toBe(hashWorld(wB));
    expect(wA.fighters[2]!.suyNhuocTicks).toBeGreaterThan(0);
    expect(wA.fighters[2]!.suyNhuocHpCut).toBe(80); // Ninja 800 * 0.10 = 80
    expect(wA.fighters[1]!.hoiXuanTicks).toBe(240);
    expect(wA.fighters[1]!.hoiXuanZoneTicks).toBe(60);
    expect(wA.fighters[0]!.cooldowns.giaiDoc).toBeGreaterThan(600);

    // Mid-charge hoiXuanZoneTicks (< 60) + mid-cast F2 must survive snapshot + wire round-trip!
    const wMid = mkCustom(43, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      { id: 1, teamId: 0, x: 3.0, z: 0, characterId: 'kiemKhach' },
      { id: 2, teamId: 1, x: 2.0, z: 0, characterId: 'ninja' },
    ]);
    run(wMid, 35, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'suyNhuoc' }] : []));
    expect(wMid.fighters[1]!.hoiXuanZoneTicks).toBe(35);
    expect(wMid.fighters[1]!.hoiXuanTicks).toBe(0);
    expect(wMid.fighters[0]!.cast?.skillId).toBe('suyNhuoc');

    const snap = snapshotWorld(wMid);
    const restoredDirect = restoreWorld(snap);
    expect(hashWorld(restoredDirect)).toBe(hashWorld(wMid));
    // Verify hashWorld is sensitive to hoiXuanZoneTicks:
    restoredDirect.fighters[1]!.hoiXuanZoneTicks = 36;
    expect(hashWorld(restoredDirect)).not.toBe(hashWorld(wMid));

    const roster = wMid.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, isBot: false, characterId: f.characterId }));
    const wire = JSON.parse(JSON.stringify(compressSnapshot(snap, roster)));
    const back = restoreWorld(decompressSnapshot(wire, wMid.config, roster));
    expect(hashWorld(back)).toBe(hashWorld(wMid));
    expect(snapshot(back)).toBe(snapshot(wMid));

    // Continue both original & wire-restored for 65 more ticks (completes 60-tick aura & 90-tick F2):
    run(wMid, 65);
    run(back, 65);
    expect(hashWorld(back)).toBe(hashWorld(wMid));
    expect(back.fighters[1]!.hoiXuanTicks).toBe(240);
    expect(back.fighters[2]!.suyNhuocTicks).toBeGreaterThan(400);
  });

  it('AI bot plays Đại Phu: kẹp F1, F2 when enemies in 4m, F3 when ally/self has ANY debuff in 4m (poison/suyNhuoc/root), hugs allies in TLC', () => {
    setForcedProcs([]);
    // 1. Hard AI casts F3 Giải Độc for EACH debuff type on ally (poison, suyNhuoc, root) AND on self:
    for (const debuff of ['poison', 'suyNhuoc', 'root', 'selfSuyNhuoc'] as const) {
      const wCleanse = mkCustom(101, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
        { id: 1, teamId: 0, x: 2.0, z: 0, characterId: 'thietThuong' },
        { id: 2, teamId: 1, x: 8.0, z: 0, characterId: 'cungThu' },
      ]);
      if (debuff === 'poison') {
        wCleanse.fighters[1]!.poisonTicks = 400;
        wCleanse.fighters[1]!.maxHp -= 250;
      } else if (debuff === 'suyNhuoc') {
        wCleanse.fighters[1]!.suyNhuocTicks = 400;
        wCleanse.fighters[1]!.suyNhuocHpCut = 100;
        wCleanse.fighters[1]!.maxHp -= 100;
      } else if (debuff === 'root') {
        wCleanse.fighters[1]!.rootTicks = 200;
      } else {
        wCleanse.fighters[0]!.suyNhuocTicks = 400;
        wCleanse.fighters[0]!.suyNhuocHpCut = 90;
        wCleanse.fighters[0]!.maxHp -= 90;
      }
      const aiCleanse = createAiController('hard', 101, 0);
      const evCleanse = run(wCleanse, 105, () => aiCleanse.nextCommands(wCleanse));
      expect(evCleanse.some((e) => e.type === 'castStart' && e.actor === 0 && e.skillId === 'giaiDoc')).toBe(true);
      expect(wCleanse.fighters[0]!.suyNhuocTicks).toBe(0);
      expect(wCleanse.fighters[1]!.poisonTicks).toBe(0);
      expect(wCleanse.fighters[1]!.suyNhuocTicks).toBe(0);
      expect(wCleanse.fighters[1]!.rootTicks).toBe(0);
    }

    // 1b. Normal/Easy AI also casts F3 Giải Độc when ally in 4m has Suy Nhược or Root (not just poison):
    for (const debuff of ['suyNhuoc', 'root'] as const) {
      const wNorm = mkCustom(104, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
        { id: 1, teamId: 0, x: 2.0, z: 0, characterId: 'thietThuong' },
        { id: 2, teamId: 1, x: 8.0, z: 0, characterId: 'cungThu' },
      ]);
      if (debuff === 'suyNhuoc') {
        wNorm.fighters[1]!.suyNhuocTicks = 400;
        wNorm.fighters[1]!.suyNhuocHpCut = 100;
      } else {
        wNorm.fighters[1]!.rootTicks = 200;
      }
      const aiNorm = createAiController('normal', 104, 0);
      const evNorm = run(wNorm, 110, () => aiNorm.nextCommands(wNorm));
      expect(evNorm.some((e) => e.type === 'castStart' && e.actor === 0 && e.skillId === 'giaiDoc')).toBe(true);
      expect(wNorm.fighters[1]!.suyNhuocTicks).toBe(0);
      expect(wNorm.fighters[1]!.rootTicks).toBe(0);
    }

    // 2. Hard AI prioritizes F2 Suy Nhược when >= 1 / >= 2 enemies within 4m (even if current target > 4m):
    const wDebuff = mkCustom(102, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
      { id: 1, teamId: 1, x: 2.0, z: 0, characterId: 'kiemKhach' },
      { id: 2, teamId: 1, x: 2.2, z: 1.0, characterId: 'ninja' },
      { id: 3, teamId: 1, x: 4.5, z: 0, characterId: 'cungThu' },
    ]);
    const aiDebuff = createAiController('hard', 102, 0);
    const evDebuff = run(wDebuff, 105, () => aiDebuff.nextCommands(wDebuff));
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

    // 4. TLC bot roster balances Dai Phu inside 18 slots across all seeds & TLC AI cleanses Suy Nhược/Root:
    const roster = buildTheLucChienRoster([{ teamId: 0, characterId: 'thietThuong' }], 999);
    const t0 = roster.filter((s) => s.teamId === 0);
    expect(t0.filter((s) => s.characterId === 'daiPhu').length).toBeGreaterThanOrEqual(2);
    const wTlc = createTheLucChienWorld({ seed: 999, roster, config: { tlcWaitTicks: 0 } });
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

    // TLC AI cleanses ally with suyNhuoc in 4m:
    dp.x = 0;
    dp.z = 0;
    dp.cast = null;
    dp.state = 'idle';
    dp.cooldowns = {};
    ally0.suyNhuocTicks = 400;
    const evTlcCleanse = run(wTlc, 110, () => aiTlc.nextCommands(wTlc));
    expect(evTlcCleanse.some((e) => e.type === 'castStart' && e.actor === dp.id && e.skillId === 'giaiDoc')).toBe(true);
    expect(ally0.suyNhuocTicks).toBe(0);
  });

  it('VFX & CombatOverlay: 4m translucent passive aura, AoE rings, Suy Nhược/Giải Độc/Proc popups (deduplicated per target per tick)', () => {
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
        { type: 'cleanse', tick: 10, actor: 0, targetId: 1, status: 'suyNhuoc' },
        { type: 'cleanse', tick: 10, actor: 0, targetId: 1, status: 'root' },
        { type: 'status', tick: 10, actor: 0, targetId: 2, status: 'suyNhuoc' },
      ],
      w,
      (id) => {
        const f = w.fighters[id]!;
        return { x: f.x, z: f.z, topY: 1.8 };
      }
    );
    const activeTexts = state.slots.filter((s) => s.active).map((s) => s.text);
    expect(activeTexts.filter((x) => x === 'Giải Độc')).toHaveLength(1);
    expect(activeTexts).toContain('Suy Nhược');
    expect(HOI_XUAN_RADIUS).toBe(4);
    expect(SUY_NHUOC_RADIUS).toBe(7);
    expect(GIAI_DOC_RADIUS).toBe(7);
  });
});
