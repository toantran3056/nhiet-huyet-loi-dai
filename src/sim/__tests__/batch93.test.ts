import { realTicks } from '../config';
import { describe, expect, it } from 'vitest';
import {
  BIG_ARROW_GROW_BASE_SCALE,
  BIG_ARROW_GROW_SEC,
  BIG_ARROW_HEIGHT_M,
  BIG_ARROW_LENGTH_M,
  BIG_ARROW_PROFILE,
  BIG_ARROW_SIZE,
  BIG_ARROW_TIP_OFFSET_X,
  CUONG_KHI_DURATION_TICKS,
  CUONG_KHI_SPEED_MULT,
  DAO_KHACH_KINH_CONG_DURATION_TICKS,
  DAO_KHACH_KINH_CONG_SPEED_MULT,
  KINH_CONG_DURATION_TICKS,
  KINH_CONG_SPEED_MULT,
  LONG_QUYEN_CHANCE_BONUS,
  LONG_QUYEN_COOLDOWN,
  LONG_QUYEN_DMG_MULT,
  LONG_QUYEN_DURATION_TICKS,
  LONG_QUYEN_HP_RATIO,
  LONG_QUYEN_MIN_LEVEL,
  NHAT_KICH_SKILL,
  NHAT_KICH_TOC_KICH_SKILL,
  TAM_LO_HERO_VISION_RADIUS,
  THIEN_KIEM_DMG_MAX,
  THIEN_KIEM_DMG_MIN,
  THIEN_MA_MIN_LEVEL,
  THIEN_MA_PER_LEVEL_BONUS,
  TLC_FIGHTER_RADIUS,
  bigArrowScaleAtAge,
  createTamLoWorld,
  createWorld,
  getSkill,
  hashWorld,
  isTocKichBoosted,
  kinhCongDurationOf,
  kinhCongSpeedMultOf,
  restoreWorld,
  snapshotWorld,
  step,
  tamLoUltDamage,
} from '../index';
import {
  CHARACTERS,
  CHARACTERS_TAM_LO,
  CHARACTERS_V2,
  CHARACTERS_V2_TAM_LO,
  effectiveRange,
  getCharacter,
} from '../characters';
import { TAM_LO_BUSHES } from '../tamLo/mapConfig';
import { isActorVisibleToTeam, isTamLoPointVisibleToTeam, recomputeTamLoVision } from '../tamLo/vision';
import { bigArrowHitFraction } from '../combat';
import { rollProcs, scaledProcChance, setForcedProcs } from '../procs';
import { getSkillFor } from '../skills';
import { compressSnapshot, decompressSnapshot } from '../../net/protocol';
import type { BigArrowState, SimEvent, World } from '../types';

function mkTamLo(
  blueChars: readonly string[],
  redChars: readonly string[],
  seed = 93,
  balance: 'v1' | 'v2' = 'v2',
): World {
  const players = [
    ...blueChars.map((ch, i) => ({ id: i, name: `B${i}`, teamId: 0 as const, characterId: ch, isHuman: true })),
    ...redChars.map((ch, i) => ({ id: blueChars.length + i, name: `R${i}`, teamId: 1 as const, characterId: ch, isHuman: true })),
  ];
  const w = createTamLoWorld({
    seed,
    teamSize: Math.max(blueChars.length, redChars.length),
    players,
    config: { countdownTicks: 0, warmupTicks: 0, balance },
  });
  w.minions = [];
  if (w.tamLo) {
    w.tamLo.monsters = [];
  }
  return w;
}

function runTicks(w: World, n: number, cmds: Parameters<typeof step>[1] = []): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < n; i += 1) {
    out.push(...step(w, i === 0 ? cmds : []));
  }
  return out;
}

function mkArrow(overrides: Partial<BigArrowState> = {}): BigArrowState {
  return {
    id: 1,
    ownerId: 0,
    teamId: 0,
    x: 20,
    z: 0,
    dx: 1,
    dz: 0,
    speed: 14,
    baseDamage: 1000,
    bonus: 0,
    atkMult: 1,
    spawnX: 0,
    spawnZ: 0,
    ageTicks: 30, // fully grown (scale = 1)
    ...overrides,
  };
}

describe('93a — Balance, Arrow Silhouette, Vision, Long Quyen, Ninja Rage, Dao Khach', () => {
  it('1. Kiếm Khách F2 THIEN_KIEM_DMG_MAX is 1300 (lv5 = 800, lv18 = 1300)', () => {
    expect(THIEN_KIEM_DMG_MIN).toBe(800);
    expect(THIEN_KIEM_DMG_MAX).toBe(1300);
    expect(tamLoUltDamage(THIEN_KIEM_DMG_MIN, THIEN_KIEM_DMG_MAX, 5)).toBe(800);
    expect(tamLoUltDamage(THIEN_KIEM_DMG_MIN, THIEN_KIEM_DMG_MAX, 11)).toBe(Math.round(800 + (500 * 6) / 13));
    expect(tamLoUltDamage(THIEN_KIEM_DMG_MIN, THIEN_KIEM_DMG_MAX, 18)).toBe(1300);
  });

  it('2a. BigArrow silhouette constants & hitbox: nose, mid-body, tail, edge miss, behind shooter, side walk-in, growth', () => {
    expect(BIG_ARROW_SIZE).toBe(1.2); // 97: +20%
    expect(BIG_ARROW_LENGTH_M).toBeCloseTo(10.8, 6);
    expect(BIG_ARROW_HEIGHT_M).toBeCloseTo((10.8 * 328) / 1024, 6);
    expect(BIG_ARROW_TIP_OFFSET_X).toBeCloseTo(-3.78, 6);
    expect(BIG_ARROW_GROW_SEC).toBe(0.28);
    expect(BIG_ARROW_PROFILE[0]).toEqual([1.0 * BIG_ARROW_SIZE, 0.9 * BIG_ARROW_SIZE]);
    expect(BIG_ARROW_PROFILE.at(-1)).toEqual([8.9 * BIG_ARROW_SIZE, 0.0]);
    expect(bigArrowScaleAtAge(0)).toBeCloseTo(BIG_ARROW_GROW_BASE_SCALE, 6);
    expect(bigArrowScaleAtAge(100)).toBe(1);

    const arrow = mkArrow({ x: 20, z: 0, dx: 1, dz: 0, spawnX: 0, spawnZ: 0, ageTicks: 30 });
    // Nose tip (s=8.9 -> x = 20 - 7.65 + 8.9 = 21.25)
    expect(bigArrowHitFraction(arrow, 0.2, 20 + 1.25 * BIG_ARROW_SIZE + TLC_FIGHTER_RADIUS - 0.05, 0)).toBe(0);
    expect(bigArrowHitFraction(arrow, 0.2, 20 + 1.25 * BIG_ARROW_SIZE + TLC_FIGHTER_RADIUS + 0.5, 0)).toBeNull();

    // Wide mid-body (s=6.5 -> x = 18.85, hw = 0.9)
    expect(bigArrowHitFraction(arrow, 0.2, 20 - 1.15 * BIG_ARROW_SIZE, 0.9 * BIG_ARROW_SIZE + TLC_FIGHTER_RADIUS - 0.04)).toBe(0);
    expect(bigArrowHitFraction(arrow, 0.2, 20 - 1.15 * BIG_ARROW_SIZE, 0.9 * BIG_ARROW_SIZE + TLC_FIGHTER_RADIUS + 0.08)).toBeNull();

    // Narrow waist (s=4.4 -> x = 16.75, hw = 0.2; with stepDist=0 exact rim is 0.65)
    expect(bigArrowHitFraction(arrow, 0, 20 - 3.25 * BIG_ARROW_SIZE, 0.2 * BIG_ARROW_SIZE + TLC_FIGHTER_RADIUS - 0.04)).toBe(0);
    expect(bigArrowHitFraction(arrow, 0, 20 - 3.25 * BIG_ARROW_SIZE, 0.2 * BIG_ARROW_SIZE + TLC_FIGHTER_RADIUS + 0.07)).toBeNull();

    // Tail visible edge (s=1.0 -> x = 13.35, hw = 0.9) vs transparent 0..1.0m
    expect(bigArrowHitFraction(arrow, 0.2, 20 - 6.65 * BIG_ARROW_SIZE - 0.35, 0)).toBe(0);
    expect(bigArrowHitFraction(arrow, 0.2, 20 - 6.65 * BIG_ARROW_SIZE - 0.75, 0)).toBeNull();

    // Walking sideways into tail/body hits immediately (u = 0)
    expect(bigArrowHitFraction(arrow, 0, 20 - 6.0 * BIG_ARROW_SIZE, 0.8 * BIG_ARROW_SIZE + TLC_FIGHTER_RADIUS - 0.05)).toBe(0);

    // Never hits enemy behind shooter origin
    const freshArrow = mkArrow({ x: 0, z: 0, dx: 1, dz: 0, spawnX: 0, spawnZ: 0, ageTicks: 30 });
    expect(bigArrowHitFraction(freshArrow, 0.2, -1.0, 0)).toBeNull();
    expect(bigArrowHitFraction(freshArrow, 0.2, -0.2, 0)).toBeNull();

    // Growth: at ageTicks = 0, scale = 0.25 so nose tip is at 1.25 * 0.25 = 0.3125
    const baby = mkArrow({ x: 0, z: 0, dx: 1, dz: 0, spawnX: 0, spawnZ: 0, ageTicks: 0 });
    expect(bigArrowHitFraction(baby, 0, 0.95, 0)).toBeNull();
    expect(bigArrowHitFraction(baby, 0, 0.6, 0)).toBe(0);

    // Anti-tunneling in stepBigArrows
    const w = mkTamLo(['cungThu'], ['thietThuong']);
    w.fighters[0]!.x = 0;
    w.fighters[0]!.z = 0;
    w.fighters[1]!.x = 20;
    w.fighters[1]!.z = 1.1; // inside wide body 0.9 + 0.45
    w.bigArrows.push(mkArrow({ x: 0, z: 0, speed: 2400, spawnX: 0, spawnZ: 0, ageTicks: 30 }));
    const evs = step(w, []);
    expect(evs.some((e) => e.type === 'bigArrowHit' && e.targetId === 1)).toBe(true);
    expect(w.bigArrows).toHaveLength(0);
  });

  it('2b. BigArrow grants hero vision (16m + bush sight), does NOT expose stealthed Ninja, and loses vision when gone', () => {
    const w = mkTamLo(['cungThu', 'daiPhu'], ['thietThuong', 'ninja']);
    const shooter = w.fighters.find((f) => f.teamId === 0 && f.characterId === 'cungThu')!;
    const ally = w.fighters.find((f) => f.teamId === 0 && f.id !== shooter.id)!;
    const foe = w.fighters.find((f) => f.teamId === 1 && f.characterId === 'thietThuong')!;
    const ninja = w.fighters.find((f) => f.teamId === 1 && f.characterId === 'ninja')!;
    w.structures = [];
    shooter.x = -60;
    shooter.z = -60;
    ally.x = -62;
    ally.z = -62;
    foe.x = 0;
    foe.z = 0;
    ninja.x = 2;
    ninja.z = 0;
    ninja.tangHinhTicks = 300;
    recomputeTamLoVision(w);
    expect(isActorVisibleToTeam(w, foe, 0)).toBe(false);
    expect(isTamLoPointVisibleToTeam(w, 0, 0, 0)).toBe(false);

    // Place arrow 15m from foe (< 16m) -> foe visible, stealthed ninja STILL hidden
    w.bigArrows.push(mkArrow({ ownerId: shooter.id, x: 0, z: 15, dx: 0, dz: 1, spawnX: -60, spawnZ: -60, ageTicks: 30 }));
    recomputeTamLoVision(w);
    expect(isActorVisibleToTeam(w, foe, 0)).toBe(true);
    expect(isTamLoPointVisibleToTeam(w, 0, 0, 0)).toBe(true);
    expect(isActorVisibleToTeam(w, ninja, 0)).toBe(false);

    // Arrow inside a bush reveals the bush
    const bush = TAM_LO_BUSHES[0]!.circles[0]!;
    foe.x = bush.x;
    foe.z = bush.z;
    w.bigArrows[0]!.x = bush.x;
    w.bigArrows[0]!.z = bush.z;
    recomputeTamLoVision(w);
    expect(isActorVisibleToTeam(w, foe, 0)).toBe(true);

    // Arrow leaves map / expires -> vision lost immediately
    w.bigArrows[0]!.x = 79.9;
    w.bigArrows[0]!.z = 0;
    w.bigArrows[0]!.dx = 1;
    w.bigArrows[0]!.dz = 0;
    w.bigArrows[0]!.speed = 60;
    foe.x = 70;
    foe.z = 0;
    step(w, []);
    expect(w.bigArrows).toHaveLength(0);
    expect(isActorVisibleToTeam(w, foe, 0)).toBe(false);
    expect(isTamLoPointVisibleToTeam(w, 70, 0, 0)).toBe(false);
    expect(TAM_LO_HERO_VISION_RADIUS).toBe(16);
  });

  it('4. Quyền Sư F4 cuongKhi lasts 20s and multiplies speed by 0.9 (stacks with Khinh Công)', () => {
    expect(CUONG_KHI_DURATION_TICKS).toBe(1200);
    expect(CUONG_KHI_SPEED_MULT).toBe(0.9);
    const wBase = createWorld({
      seed: 1,
      config: { countdownTicks: 0, warmupTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, characterId: 'quyenSu', x: 0, z: 0 },
        { id: 1, teamId: 1, characterId: 'thietThuong', x: 18, z: 0 },
      ],
    });
    const wCk = restoreWorld(snapshotWorld(wBase));
    step(wBase, [{ actor: 0, type: 'move', x: 15, z: 0 }]);
    const baseDist = wBase.fighters[0]!.x;

    step(wCk, [
      { actor: 0, type: 'skill', skillId: 'cuongKhi' },
      { actor: 0, type: 'move', x: 15, z: 0 },
    ]);
    expect(wCk.fighters[0]!.cuongKhiTicks).toBe(20 * 48);
    expect(wCk.fighters[0]!.x).toBeCloseTo(baseDist * 0.9, 5);

    // Stacks multiplicatively with Khinh Công (1.6 * 0.9 = 1.44)
    const wBoth = createWorld({
      seed: 1,
      config: { countdownTicks: 0, warmupTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, characterId: 'quyenSu', x: 0, z: 0 },
        { id: 1, teamId: 1, characterId: 'thietThuong', x: 18, z: 0 },
      ],
    });
    step(wBoth, [
      { actor: 0, type: 'skill', skillId: 'cuongKhi' },
      { actor: 0, type: 'skill', skillId: 'kinhCong' },
      { actor: 0, type: 'move', x: 15, z: 0 },
    ]);
    expect(wBoth.fighters[0]!.x).toBeCloseTo(baseDist * KINH_CONG_SPEED_MULT * CUONG_KHI_SPEED_MULT, 5);
  });

  it('5. Thương Khách F2 longQuyen: Tam Lộ only, level 4 locked / 5 ok, all buffs, HP safe on expire/levelUp/death, +20pp procs, exclusive <= 1, RNG unchanged', () => {
    // Only in Tam Lộ tables
    expect(CHARACTERS.thietThuong!.skills[1]).toBeNull();
    expect(CHARACTERS_V2.thietThuong!.skills[1]).toBeNull();
    expect(CHARACTERS_TAM_LO.thietThuong!.skills[1]).toBe('longQuyen');
    expect(CHARACTERS_V2_TAM_LO.thietThuong!.skills[1]).toBe('longQuyen');
    expect(getSkill('longQuyen', 'loiDai')).toBeUndefined();
    expect(getSkill('longQuyen', 'theLucChien')).toBeUndefined();
    expect(getSkill('longQuyen', 'tamLo')?.minLevel).toBe(LONG_QUYEN_MIN_LEVEL);

    const w = mkTamLo(['thietThuong'], ['daiPhu'], 93, 'v2');
    const hero = w.fighters[0]!;
    const foe = w.fighters[1]!;
    hero.x = 0;
    hero.z = 0;
    foe.x = 5.5;
    foe.z = 0;

    // Level 4: rejected cleanly
    hero.level = 4;
    step(w, [{ actor: 0, type: 'skill', skillId: 'longQuyen' }]);
    expect(hero.longQuyenTicks).toBe(0);
    expect(hero.cooldowns.longQuyen ?? 0).toBe(0);

    // Level 5: activates instantaneously without interrupting move
    hero.level = 5;
    const preMax = hero.maxHp;
    hero.hp = 800;
    const expectedBonus = Math.round(preMax * LONG_QUYEN_HP_RATIO);
    const evs = step(w, [
      { actor: 0, type: 'move', x: -10, z: 0 },
      { actor: 0, type: 'skill', skillId: 'longQuyen' },
    ]);
    expect(evs.some((e) => e.type === 'longQuyenStart' && e.hpBonus === expectedBonus)).toBe(true);
    expect(hero.longQuyenTicks).toBe(realTicks(LONG_QUYEN_DURATION_TICKS));
    expect(hero.longQuyenHpBonus).toBe(expectedBonus);
    expect(hero.cooldowns.longQuyen).toBe(realTicks(LONG_QUYEN_COOLDOWN));
    expect(hero.maxHp).toBe(preMax + expectedBonus);
    expect(hero.hp).toBe(800 + expectedBonus);
    expect(hero.x).toBeLessThan(0); // movement was not cancelled

    // effectiveRange +2m (normal 2.2 -> 4.2, phongLoi 4 -> 6)
    expect(effectiveRange(hero, getSkill('normal', 'tamLo')!, 'v2', 'tamLo')).toBeCloseTo(4.2, 5);
    expect(effectiveRange(hero, getSkill('phongLoi', 'tamLo')!, 'v2', 'tamLo')).toBeCloseTo(6.0, 5);
    expect(getSkill('longQuyen', 'tamLo')!.range).toBe(0);

    // +20pp chance bonus & exclusive sum <= 1 & RNG draw count unchanged
    expect(scaledProcChance(0.38, hero, 'damage')).toBeCloseTo(0.38 + LONG_QUYEN_CHANCE_BONUS, 6);
    expect(scaledProcChance(0.2, hero, 'avoid')).toBeCloseTo(0.2 + LONG_QUYEN_CHANCE_BONUS, 6);
    expect(scaledProcChance(0.92, hero, 'damage')).toBe(1);
    const wRngA = mkTamLo(['thietThuong'], ['daiPhu'], 77, 'v2');
    const wRngB = restoreWorld(snapshotWorld(wRngA));
    wRngB.fighters[0]!.longQuyenTicks = 600;
    wRngB.fighters[0]!.rageTicks = 600;
    wRngB.fighters[0]!.tier = 'superHard';
    // Even with nguTinh(0.33)+nhatDiem(0.22)+longQuyen(0.30)+rage(0.10)+superHard(0.10) = 1.05 -> normalized, same RNG count!
    setForcedProcs(null);
    rollProcs(wRngA, wRngA.fighters[0]!, 'phongLoi', 1);
    rollProcs(wRngB, wRngB.fighters[0]!, 'phongLoi', 1);
    expect(wRngB.rngState).toBe(wRngA.rngState);

    // Damage x1.15 check (clean deterministic comparison with forcedProcs([]))
    setForcedProcs([]);
    const wDmgA = mkTamLo(['thietThuong'], ['daiPhu'], 11, 'v2');
    const wDmgB = restoreWorld(snapshotWorld(wDmgA));
    wDmgA.fighters[0]!.level = 5;
    wDmgB.fighters[0]!.level = 5;
    wDmgA.fighters[0]!.x = 0; wDmgA.fighters[0]!.z = 0; wDmgA.fighters[1]!.x = 2; wDmgA.fighters[1]!.z = 0;
    wDmgB.fighters[0]!.x = 0; wDmgB.fighters[0]!.z = 0; wDmgB.fighters[1]!.x = 2; wDmgB.fighters[1]!.z = 0;
    wDmgA.fighters[1]!.maxHp = 5000; wDmgA.fighters[1]!.hp = 5000; wDmgA.fighters[1]!.phaKhiTicks = 200;
    wDmgB.fighters[1]!.maxHp = 5000; wDmgB.fighters[1]!.hp = 5000; wDmgB.fighters[1]!.phaKhiTicks = 200;
    wDmgB.fighters[0]!.longQuyenTicks = 600;
    recomputeTamLoVision(wDmgA);
    recomputeTamLoVision(wDmgB);
    runTicks(wDmgA, 80, [{ actor: 0, type: 'skill', skillId: 'phongLoi' }]);
    runTicks(wDmgB, 80, [{ actor: 0, type: 'skill', skillId: 'phongLoi' }]);
    const dmgA = 5000 - wDmgA.fighters[1]!.hp;
    const dmgB = 5000 - wDmgB.fighters[1]!.hp;
    expect(dmgA).toBeGreaterThan(0);
    expect(dmgB / dmgA).toBeCloseTo(LONG_QUYEN_DMG_MULT, 2);
    setForcedProcs(null);

    // Expire at 1 HP never kills; clamps when full HP
    hero.hp = 1;
    hero.longQuyenTicks = 1;
    step(w, []);
    expect(hero.longQuyenTicks).toBe(0);
    expect(hero.longQuyenHpBonus).toBe(0);
    expect(hero.maxHp).toBe(preMax);
    expect(hero.hp).toBe(1);

    // Full HP clamped on expire after level-up + item bonus simulated
    hero.longQuyenTicks = 1;
    hero.longQuyenHpBonus = 300;
    hero.maxHp = preMax + 300 + 200; // +200 from level/item
    hero.hp = hero.maxHp;
    step(w, []);
    expect(hero.maxHp).toBe(preMax + 200);
    expect(hero.hp).toBe(preMax + 200);

    // Death removes bonus cleanly
    hero.longQuyenTicks = 400;
    hero.longQuyenHpBonus = 300;
    hero.maxHp = preMax + 300;
    hero.hp = 10;
    foe.x = hero.x + 1;
    foe.z = hero.z;
    runTicks(w, 120, [{ actor: foe.id, type: 'skill', skillId: 'normal' }]);
    if (hero.state === 'dead') {
      expect(hero.longQuyenTicks).toBe(0);
      expect(hero.longQuyenHpBonus).toBe(0);
      expect(hero.maxHp).toBe(preMax);
    }
  });

  it('6. Thích Khách Nộ activates Tốc Kích vs any target and handles mid-cast start/end safely', () => {
    const w = mkTamLo(['ninja'], ['thietThuong', 'daiPhu'], 93, 'v2');
    const ninja = w.fighters[0]!;
    const foeA = w.fighters[1]!;
    const foeB = w.fighters[2]!;
    ninja.x = 0; ninja.z = 0;
    foeA.x = 1; foeA.z = 0; foeA.hp = 5000; foeA.maxHp = 5000;
    foeB.x = -1; foeB.z = 0; foeB.hp = 5000; foeB.maxHp = 5000;
    recomputeTamLoVision(w);

    expect(isTocKichBoosted(ninja, 'nhatKich', foeB.id)).toBe(false);
    ninja.rageTicks = 600;
    expect(isTocKichBoosted(ninja, 'nhatKich', foeA.id)).toBe(true);
    expect(isTocKichBoosted(ninja, 'nhatKich', foeB.id)).toBe(true);
    expect(getSkillFor(ninja, 'nhatKich', foeB.id)).toBe(NHAT_KICH_TOC_KICH_SKILL);
    expect(getSkillFor(ninja, 'nhatKich', foeB.id, false)).toBe(NHAT_KICH_SKILL);

    // Nộ starts mid-normal-cast -> cast still lands cleanly without losing the hit!
    ninja.rageTicks = 0;
    step(w, [
      { actor: 0, type: 'target', targetId: foeB.id, autoAttack: false },
      { actor: 0, type: 'skill', skillId: 'nhatKich' },
    ]);
    expect(ninja.cast?.tocKich).toBeUndefined();
    runTicks(w, 10);
    ninja.rageTicks = 600; // Nộ starts right around commit window!
    const midStartEvs = runTicks(w, 35);
    expect(midStartEvs.some((e) => e.type === 'hit' && e.actor === 0 && e.skillId === 'nhatKich')).toBe(true);
    expect(ninja.cast).toBeNull();

    // Nộ ends mid-boosted-cast -> cast still lands cleanly!
    ninja.rageTicks = 600;
    step(w, [{ actor: 0, type: 'skill', skillId: 'nhatKich' }]);
    expect(ninja.cast?.tocKich).toBe(true);
    runTicks(w, 5);
    ninja.rageTicks = 0; // Nộ ends mid-swing
    const midEndEvs = runTicks(w, 30);
    expect(midEndEvs.some((e) => e.type === 'hit' && e.actor === 0 && e.skillId === 'nhatKich')).toBe(true);
    expect(ninja.cast).toBeNull();

    // Existing 6s streak stays intact after Nộ ends
    ninja.tocKichActive = true;
    ninja.tocKichTargetId = foeA.id;
    expect(isTocKichBoosted(ninja, 'nhatKich', foeA.id)).toBe(true);
    expect(isTocKichBoosted(ninja, 'nhatKich', foeB.id)).toBe(false);
  });

  it('7. Đao Khách F2 minLevel 5 (Tam Lộ only) + flat 30*level bonus; Khinh Công 12s/65% (others 8s/60%)', () => {
    expect(getSkill('thienMaQuangHuyet', 'loiDai')?.minLevel).toBeUndefined();
    expect(getSkill('thienMaQuangHuyet', 'theLucChien')?.minLevel).toBeUndefined();
    expect(getSkill('thienMaQuangHuyet', 'tamLo')?.minLevel).toBe(THIEN_MA_MIN_LEVEL);

    // Khinh Công per-character helpers
    expect(DAO_KHACH_KINH_CONG_DURATION_TICKS).toBe(720);
    expect(DAO_KHACH_KINH_CONG_SPEED_MULT).toBe(1.65);
    expect(kinhCongDurationOf('daoKhach')).toBe(12 * 48);
    expect(kinhCongSpeedMultOf('daoKhach')).toBe(1.65);
    expect(kinhCongDurationOf('thietThuong')).toBe(realTicks(KINH_CONG_DURATION_TICKS));
    expect(kinhCongSpeedMultOf('thietThuong')).toBe(KINH_CONG_SPEED_MULT);

    setForcedProcs([]);
    const wDao = mkTamLo(['daoKhach'], ['thietThuong'], 5, 'v2');
    const dao = wDao.fighters[0]!;
    const foe = wDao.fighters[1]!;
    dao.x = 0; dao.z = 0;
    foe.x = 2; foe.z = 0; foe.maxHp = 8000; foe.hp = 8000;
    recomputeTamLoVision(wDao);

    // Level 4 blocked in Tam Lộ
    dao.level = 4;
    step(wDao, [{ actor: 0, type: 'skill', skillId: 'thienMaQuangHuyet' }]);
    expect(dao.cast).toBeNull();

    // Level 5 vs 18 exact flat +30*level bonus (no level/item/nhietDan scaling on that flat bonus!)
    const hitAt = (lv: number, nd: number): number => {
      const w = mkTamLo(['daoKhach'], ['thietThuong'], 5, 'v2');
      const d = w.fighters[0]!;
      const t = w.fighters[1]!;
      d.level = lv;
      d.nhietDan = nd;
      d.x = 0; d.z = 0;
      t.x = 2; t.z = 0; t.maxHp = 8000; t.hp = 8000;
      t.tier = 'human';
      t.phaKhiTicks = 200; // disable target defensive passives (Thiết Bích) for exact base check
      recomputeTamLoVision(w);
      const evs = runTicks(w, 100, [{ actor: 0, type: 'skill', skillId: 'thienMaQuangHuyet' }]);
      return evs.filter((e) => e.type === 'hit' && e.skillId === 'thienMaQuangHuyet').reduce((s, e) => s + (e.type === 'hit' ? e.dmg : 0), 0);
    };
    const dmg5_0 = hitAt(5, 0); // round(500 * 1.2 + 30 * 5) = 750
    const dmg5_6 = hitAt(5, 6); // round(500 * 1.9 * 1.2 + 30 * 5) = 1290
    const dmg18_0 = hitAt(18, 0); // round(500 * 1.85 + 30 * 18) = 1465
    expect(dmg5_0).toBe(500 * 1.2 + THIEN_MA_PER_LEVEL_BONUS * 5);
    expect(dmg5_6).toBe(Math.round(500 * 1.9 * 1.2 + THIEN_MA_PER_LEVEL_BONUS * 5));
    expect(dmg18_0).toBe(Math.round(500 * 1.85 + THIEN_MA_PER_LEVEL_BONUS * 18));
    setForcedProcs(null);

    // Đao Khách Khinh Công lasts 12s & moves at 1.65x vs 8s / 1.6x for others
    const wKcDao = createWorld({
      seed: 1,
      config: { countdownTicks: 0, warmupTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, characterId: 'daoKhach', x: 0, z: 0 },
        { id: 1, teamId: 1, characterId: 'thietThuong', x: 18, z: 0 },
      ],
    });
    step(wKcDao, [
      { actor: 0, type: 'skill', skillId: 'kinhCong' },
      { actor: 0, type: 'move', x: 15, z: 0 },
      { actor: 1, type: 'skill', skillId: 'kinhCong' },
      { actor: 1, type: 'move', x: 3, z: 0 },
    ]);
    expect(wKcDao.fighters[0]!.kinhCongTicks).toBe(12 * 48);
    expect(wKcDao.fighters[1]!.kinhCongTicks).toBe(8 * 48);
    expect(wKcDao.fighters[0]!.x).toBeCloseTo((7 * 1.65) / 60, 5);
    expect(18 - wKcDao.fighters[1]!.x).toBeCloseTo((7 * 1.6) / 60, 5);
  });

  it('clone / snapshot / restore / wire / hash preserve new state and keep hash untouched when inactive', () => {
    const w = mkTamLo(['thietThuong', 'cungThu'], ['daiPhu', 'quyenSu'], 93, 'v2');
    const hIdleBefore = hashWorld(w);
    const roster = w.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, isBot: false, characterId: f.characterId, tier: f.tier }));
    const wireIdle = compressSnapshot(snapshotWorld(w), roster);
    expect(hashWorld(restoreWorld(decompressSnapshot(wireIdle, w.config, roster)))).toBe(hIdleBefore);

    w.fighters[0]!.longQuyenTicks = 654;
    w.fighters[0]!.longQuyenHpBonus = 290;
    w.bigArrows.push(mkArrow({ id: 7, x: 12, z: -4, spawnX: 2, spawnZ: -4, ageTicks: 9 }));
    w.nextBigArrowId = 8;

    const hActive = hashWorld(w);
    expect(hActive).not.toBe(hIdleBefore);

    const restored = restoreWorld(snapshotWorld(w));
    expect(hashWorld(restored)).toBe(hActive);
    expect(restored.fighters[0]!.longQuyenTicks).toBe(654);
    expect(restored.fighters[0]!.longQuyenHpBonus).toBe(290);
    expect(restored.bigArrows[0]).toMatchObject({ spawnX: 2, spawnZ: -4, ageTicks: 9 });

    const wire = compressSnapshot(snapshotWorld(w), roster);
    const decoded = restoreWorld(decompressSnapshot(wire, w.config, roster));
    expect(hashWorld(decoded)).toBe(hActive);
    expect(decoded.fighters[0]!.longQuyenTicks).toBe(654);
    expect(decoded.fighters[0]!.longQuyenHpBonus).toBe(290);
    expect(decoded.bigArrows[0]).toMatchObject({ spawnX: 2, spawnZ: -4, ageTicks: 9 });
    expect(getCharacter('thietThuong', 'v2', 'tamLo').skills[1]).toBe('longQuyen');
  });
});
