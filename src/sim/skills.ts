import { getCharacter } from './characters';
import {
  LONG_QUYEN_CHANCE_BONUS,
  LONG_QUYEN_RANGE_BONUS,
  TOC_KICH_BASE_DMG_MULT,
  TOC_KICH_SPEED_MULT,
  realTicks,
} from './config';
import { TAM_LO_TICKS_PER_REAL_SEC } from './tamLo/mapConfig';
import type { FighterState, SimConfig, SimMatchMode, SkillDef, SkillHitDef } from './types';

export { LONG_QUYEN_CHANCE_BONUS, LONG_QUYEN_RANGE_BONUS };

export const NORMAL_SKILL: SkillDef = {
  id: 'normal',
  duration: 60,
  commitTick: 24,
  range: 2.5,
  mpCost: 0,
  cooldown: 0,
  canKep: false,
  hits: [{ tick: 24, damage: 50 }],
};

export const PHONG_LOI_SKILL: SkillDef = {
  id: 'phongLoi',
  // 16x: 72 base ticks = 1.2s base = 1.5s real at game speed 0.8 (16v 96, was 150). Hit at 66 unchanged.
  duration: 72,
  commitTick: 30,
  // 16w: F1 reaches 4m (normal attack keeps the 2.2m attackRange).
  range: 4,
  fixedRange: true,
  mpCost: 20,
  cooldown: 48,
  canKep: true,
  hits: [
    // 16w: 1 hit of 280 at the old finisher tick 66 (16d had 80/80/120 @ 30/48/66). Commit (kẹp cut-off) stays at 30.
    { tick: 66, damage: 280 },
  ],
};

const T = (sec: number): number => Math.round(sec * 60);

/** Kiếm khách F1. */
export const KIEM_PHAP_SKILL: SkillDef = {
  id: 'kiemPhap', duration: T(1.8), commitTick: T(0.5), range: 2.5, mpCost: 0, cooldown: 0, canKep: true,
  hits: [{ tick: T(0.5), damage: 60 }, { tick: T(0.65), damage: 60 }, { tick: T(0.85), damage: 80 }],
};

/**
 * Cung thủ F1: backflip-and-glide homing arrows released at 0.50/0.70/0.90s, landing 0.1s later.
 * Clip `cungThu-lienTien.json` returns to origin at tick 84; cast ends at tick 94 (+10t ≈ 0.21s real at 0.8 speed).
 */
export const LIEN_TIEN_SKILL: SkillDef = {
  id: 'lienTien', duration: 94, commitTick: T(0.5), range: 11, mpCost: 0, cooldown: 0, canKep: true,
  visual: 'arrow',
  hits: [{ tick: T(0.6), damage: 90 }, { tick: T(0.8), damage: 90 }, { tick: T(1.0), damage: 120 }],
};

/** 91a Cung Thủ level >= 8 Tam Lộ F1 Liên Tiễn spread constants. */
export const ARROW_SPREAD_MIN_LEVEL = 8;
export const ARROW_SPREAD_CHANCE = 0.4;
export const ARROW_SPREAD_MAX_TARGETS = 2;
export const ARROW_SPREAD_DMG_MULT = 0.6;

/** 93a Shared geometry/timing constants for Cung Thủ F2 Xuyên Vân Tiễn (used by both sim hitbox & bigArrowFx). */
/** 97: one size factor for picture, hitbox and bot dodging alike (+20%). */
export const BIG_ARROW_SIZE = 1.2;
export const BIG_ARROW_LENGTH_M = 9.0 * BIG_ARROW_SIZE;
export const BIG_ARROW_HEIGHT_M = (BIG_ARROW_LENGTH_M * 328) / 1024;
/** Shift texture plane so the arrowhead tip sits near +1.35m and the tail sits at -7.65m (x size) relative to sim (x, z). */
export const BIG_ARROW_TIP_OFFSET_X = -3.15 * BIG_ARROW_SIZE;
export const BIG_ARROW_GROW_SEC = 0.28;
export const BIG_ARROW_GROW_BASE_SCALE = 0.25;
export const BIG_ARROW_GROW_TICKS = BIG_ARROW_GROW_SEC * TAM_LO_TICKS_PER_REAL_SEC;
/** Distance (m) from the plane's tail edge to max visible half-width (m), sampled from `bang-tien.webp` alpha (0..1.0m transparent). */
export const BIG_ARROW_PROFILE: readonly (readonly [number, number])[] = (
  [
  [1.0, 0.9],
  [1.5, 0.8],
  [2.2, 0.6],
  [2.9, 0.3],
  [3.7, 0.55],
  [4.4, 0.2],
  [5.2, 0.4],
  [5.9, 0.65],
  [6.3, 0.9],
  [6.7, 0.9],
  [7.0, 0.65],
  [7.4, 0.7],
  [8.1, 0.4],
  [8.5, 0.2],
  [8.9, 0.0],
  ] as const
).map(([along, half]) => [along * BIG_ARROW_SIZE, half * BIG_ARROW_SIZE] as const);

/** Scale factor of a flying giant arrow at age `ageTicks` (0.25 -> 1.0 over 0.28s real). */
export function bigArrowScaleAtAge(ageTicks: number): number {
  const frac = Math.max(0, Math.min(1, ageTicks / Math.max(1e-6, BIG_ARROW_GROW_TICKS)));
  return BIG_ARROW_GROW_BASE_SCALE + (1 - BIG_ARROW_GROW_BASE_SCALE) * frac;
}

/** 91a/92 Cung Thủ F2 Xuyên Vân Tiễn (Tam Lộ only, level 5+): directional piercing arrow shot. */
export const XUYEN_VAN_TIEN_MIN_LEVEL = 5;
export const XUYEN_VAN_TIEN_CHARGE_TICKS = T(0.35);
export const XUYEN_VAN_TIEN_RECOVERY_TICKS = T(0.2);
export const XUYEN_VAN_TIEN_DURATION = XUYEN_VAN_TIEN_CHARGE_TICKS + XUYEN_VAN_TIEN_RECOVERY_TICKS;
export const XUYEN_VAN_TIEN_COOLDOWN = T(150);
export const XUYEN_VAN_TIEN_MIN_AIM_DIST = 0.3;
export const XUYEN_VAN_TIEN_DMG_MIN = 1000;
export const XUYEN_VAN_TIEN_DMG_MAX = 2000;
/** 100: +40% (was 2): 19.6 m/s at the base run speed of 7 m/s. */
export const XUYEN_VAN_TIEN_SPEED_MULT = 2.8;
export const XUYEN_VAN_TIEN_HIT_RADIUS = 1.4;
export const XUYEN_VAN_TIEN_SKILL: SkillDef = {
  id: 'xuyenVanTien',
  duration: XUYEN_VAN_TIEN_DURATION,
  commitTick: XUYEN_VAN_TIEN_CHARGE_TICKS,
  range: 200,
  fixedRange: true,
  uninterruptible: true,
  aimSkill: true,
  minLevel: XUYEN_VAN_TIEN_MIN_LEVEL,
  mpCost: 0,
  cooldown: XUYEN_VAN_TIEN_COOLDOWN,
  canKep: false,
  hits: [],
};

/** 92 Kiếm Khách F2 Thiên Kiếm Giáng (Tam Lộ only, level 5+): hero-only sky sword drop. */
export const THIEN_KIEM_MIN_LEVEL = 5;
export const THIEN_KIEM_RANGE = 5;
export const THIEN_KIEM_CHARGE_TICKS = T(0.35);
export const THIEN_KIEM_DROP_TICKS = T(0.35);
export const THIEN_KIEM_DURATION = THIEN_KIEM_CHARGE_TICKS + THIEN_KIEM_DROP_TICKS;
export const THIEN_KIEM_COOLDOWN = T(120);
export const THIEN_KIEM_DMG_MIN = 800;
export const THIEN_KIEM_DMG_MAX = 1300;
export const THIEN_KIEM_SKILL: SkillDef = {
  id: 'thienKiem',
  duration: THIEN_KIEM_DURATION,
  commitTick: THIEN_KIEM_CHARGE_TICKS,
  range: THIEN_KIEM_RANGE,
  fixedRange: true,
  uninterruptible: true,
  heroOnly: true,
  minLevel: THIEN_KIEM_MIN_LEVEL,
  mpCost: 0,
  cooldown: THIEN_KIEM_COOLDOWN,
  canKep: false,
  hits: [],
};

/**
 * Ninja F1 (~0.633s = 38 ticks, 10% faster than 42 ticks, 160 base): four random variants, one per clip skill-1..4.
 * Odd clips (skill-1, skill-3) are a single 160 hit, skill-2 and skill-4 are two 80 hits.
 * Chosen with the sim RNG at cast start so every client shows the same clip.
 */
export const NHAT_KICH_SKILL: SkillDef = {
  id: 'nhatKich', duration: 38, commitTick: 12, range: 2.5, mpCost: 0, cooldown: 0, canKep: false,
  uninterruptible: true, // 77: non-kẹp skill cannot be cancelled once started
  hits: [{ tick: 12, damage: 160 }],
  variants: [
    { animId: 'nhatKichA', commitTick: 12, hits: [{ tick: 12, damage: 160 }] },
    { animId: 'nhatKichB', commitTick: 9, hits: [{ tick: 9, damage: 80 }, { tick: 18, damage: 80 }] },
    { animId: 'nhatKichC', commitTick: 12, hits: [{ tick: 12, damage: 160 }] },
    { animId: 'nhatKichD', commitTick: 10, hits: [{ tick: 10, damage: 80 }, { tick: 19, damage: 80 }] },
  ],
};

/** 14h Ninja Tốc Kích F1 Nhất Kích: every timing ÷1.4 (deterministic round) and +10% base damage. */
export const NHAT_KICH_TOC_KICH_SKILL: SkillDef = {
  ...NHAT_KICH_SKILL,
  duration: Math.round(NHAT_KICH_SKILL.duration / TOC_KICH_SPEED_MULT),
  commitTick: Math.round(NHAT_KICH_SKILL.commitTick / TOC_KICH_SPEED_MULT),
  hits: NHAT_KICH_SKILL.hits.map((h) => ({
    tick: Math.round(h.tick / TOC_KICH_SPEED_MULT),
    damage: Math.round(h.damage * TOC_KICH_BASE_DMG_MULT),
  })),
  variants: NHAT_KICH_SKILL.variants?.map((v) => ({
    animId: v.animId,
    commitTick: Math.round(v.commitTick / TOC_KICH_SPEED_MULT),
    hits: v.hits.map((h) => ({
      tick: Math.round(h.tick / TOC_KICH_SPEED_MULT),
      damage: Math.round(h.damage * TOC_KICH_BASE_DMG_MULT),
    })),
  })),
};

/** 90a Ninja Độc tán (poison pellets gating F2 Bạo Độc). */
export const DOC_TAN_MAX = 5;
export const DOC_TAN_START = 0;
export const DOC_TAN_CHARGE_TICKS = T(5);
export const DOC_TAN_PER_KILL = 1;
/** 90a Max short pause (ticks) between consecutive basic attacks still credited to Độc tán charge. */
export const DOC_TAN_MAX_GAP_TICKS = 30;
/** 90a Max targets hit by one Bạo Độc cast (heroes first, then boss, then minions & monsters; wards excluded). */
export const BAO_DOC_MAX_TARGETS = 6;

/** Ninja F2 Bạo Độc: no damage, up to 6 alive enemies within 2.8m at cast start take maxHp -250 for 10s (15s cooldown, costs 1 Độc tán). */
export const BAO_DOC_SKILL: SkillDef = {
  id: 'baoDoc', duration: T(1.0), commitTick: T(0.5), range: 3, mpCost: 0, cooldown: T(15), canKep: false,
  uninterruptible: true, // 77: non-kẹp skill cannot be cancelled once started
  hits: [], effect: { type: 'poison', maxHpCut: 250, durationTicks: T(10), radius: 2.8 },
};

/** 90a Ninja F4 Tàng Hình: instant self-stealth for 15s, move speed x0.8, 30s cooldown, no MP. */
export const TANG_HINH_DURATION_TICKS = T(15);
export const TANG_HINH_SPEED_MULT = 0.8;
export const TANG_HINH_COOLDOWN = T(30);
export const TANG_HINH_SKILL: SkillDef = {
  id: 'tangHinh',
  duration: 0,
  commitTick: 0,
  range: 0,
  instantBuff: true,
  mpCost: 0,
  cooldown: TANG_HINH_COOLDOWN,
  canKep: false,
  hits: [],
  effect: { type: 'tangHinh', durationTicks: TANG_HINH_DURATION_TICKS, speedMult: TANG_HINH_SPEED_MULT },
};

/** Quyền sư F1 Lướt: instant dash to a target within 8m. */
export const LUOT_SKILL: SkillDef = {
  id: 'luot', duration: 6, commitTick: 0, range: 8, fixedRange: true, mpCost: 0, cooldown: T(2), canKep: false,
  uninterruptible: true, // 77: non-kẹp skill cannot be cancelled once started
  hits: [], effect: { type: 'dash', stopDistance: 0.7 }, // 16g: 0.5m closer (was 1.2)
};

/** Ninja F3 Lướt: same dash as Quyền sư, up to 7m, 8s cooldown, no damage (no root proc for the ninja). */
export const LUOT_NINJA_SKILL: SkillDef = {
  ...LUOT_SKILL, id: 'luotNinja', range: 7, cooldown: T(8), effect: { type: 'dash', stopDistance: 1.2 },
};

/** Quyền sư F2: two hits, +1 combo. */
export const QUYEN_LIEN_SKILL: SkillDef = {
  id: 'quyenLien', duration: 55, commitTick: 17, range: 2.5, mpCost: 0, cooldown: 0, canKep: false,
  uninterruptible: true, // 16c: not a kẹp skill — own move/skill inputs can't cancel it once started
  combo: 'build', hits: [{ tick: 17, damage: 75 }, { tick: 25, damage: 75 }],
  // Two random punch clips (punch.fbx / punch2.fbx), same timing and damage; picked with the sim RNG.
  variants: [
    { animId: 'quyenLienA', commitTick: 17, hits: [{ tick: 17, damage: 75 }, { tick: 25, damage: 75 }] },
    { animId: 'quyenLienB', commitTick: 17, hits: [{ tick: 17, damage: 75 }, { tick: 25, damage: 75 }] },
  ],
};

/** Quyền sư F3 Chưởng: ranged beam, bonus by combo, consumes combo. 16c: 100 → 76 ticks (−0.5s real at 0.8), timings ×0.76. */
export const CHUONG_SKILL: SkillDef = {
  id: 'chuong', duration: 76, commitTick: 25, range: 5, mpCost: 0, cooldown: 0, canKep: false,
  uninterruptible: true,
  visual: 'beam', combo: 'spend', hits: [{ tick: 25, damage: 250 }],
};

/** Combo -> F3 bonus fraction of the 250 base. */
export const CHUONG_COMBO_BONUS: Readonly<Record<number, number>> = { 0: 0, 1: 0.4, 2: 0.8, 3: 1.3, 4: 2.0, 5: 3.0 };
/** Quyền Liên base total by the combo stack the cast produces (1..5); split evenly over its 2 hits. */
export const QUYEN_LIEN_DAMAGE: Readonly<Record<number, number>> = { 1: 150, 2: 200, 3: 250, 4: 300, 5: 400 };
/** 16e: flat bonus added to every combo level's Quyền Liên total (+120 instead when the target is a normal/easy bot). */
export const QUYEN_LIEN_BONUS = 50;
export const QUYEN_LIEN_BONUS_VS_WEAK_BOT = 120;
export const NO_CHUONG_CHANCE_HIGH = 0.65;
export const NO_CHUONG_HIGH_COMBO = 4;
export const CHUONG_DODGE_REDUCE_COMBO = 3;
/** 16k: F3 Chưởng multiplier on the target's usual dodge chance by spent combo (3 → ½, 4 → ⅓, 5 → 1/10). */
export const CHUONG_DODGE_MULT_BY_COMBO: Readonly<Record<number, number>> = { 3: 1 / 2, 4: 1 / 3, 5: 1 / 10 };
export const COMBO_MAX = 5;
export const COMBO_EXPIRE_TICKS = 240;
export const ROOT_TICKS = 60;
/** 23a Tam Lộ: Quyền sư Khóa Chân (F1 Lướt) roots for 2s real (96 ticks). */
export const TAM_LO_ROOT_TICKS = 96;
/** Root ticks of the Lướt Khóa Chân proc in a mode. */
export function rootTicksOf(mode: SimMatchMode | undefined): number {
  return mode === 'tamLo' ? TAM_LO_ROOT_TICKS : realTicks(ROOT_TICKS);
}
export const NINJA_STORED_TICKS = 300;

/** Đao khách constants (F1 Đao Pháp + F2 Thiên Mã Quang Huyết + Nhiệt đan + Phản đòn). */
export const NHIET_DAN_MAX = 6;
/** Tam Lộ Đao khách: lose 1 Nhiệt đan every 6s real (288 base ticks at 48 ticks/s; +1s in 85) without casting F1. */
export const TAM_LO_NHIET_DAN_DECAY_TICKS = 6 * 48;
/** Tam Lộ: chance that a landed non-kẹp F1 grants a Nhiệt đan, rolled once per target per cast (other modes always grant). */
export const TAM_LO_NHIET_DAN_MAIN_CHANCE = 0.7;
export const TAM_LO_NHIET_DAN_SPLASH_CHANCE = 0.15;
export const THIEN_MA_BASE_DAMAGE = 550;
export const THIEN_MA_NHIET_DAN_BONUS_PCT = 0.175;
/** 23a Tam Lộ: Thiên Mã Quang Huyết 500 base, +15% per Nhiệt đan. */
export const TAM_LO_THIEN_MA_BASE_DAMAGE = 500;
export const TAM_LO_THIEN_MA_NHIET_DAN_BONUS_PCT = 0.15;
/** 93a Tam Lộ: Thiên Mã Quang Huyết level gate & flat per-level bonus (+30/level, never scaled). */
export const THIEN_MA_MIN_LEVEL = 5;
export const THIEN_MA_PER_LEVEL_BONUS = 30;
/** Thiên Mã Quang Huyết base damage for `nhietDan` spent stacks in a mode. */
export function thienMaDamageOf(mode: SimMatchMode | undefined, nhietDan: number): number {
  const base = mode === 'tamLo' ? TAM_LO_THIEN_MA_BASE_DAMAGE : THIEN_MA_BASE_DAMAGE;
  const pct = mode === 'tamLo' ? TAM_LO_THIEN_MA_NHIET_DAN_BONUS_PCT : THIEN_MA_NHIET_DAN_BONUS_PCT;
  return Math.round(base * (1 + pct * nhietDan));
}
export const PHAN_DON_CHANCE = 0.3;
export const DAO_PHAP_SPLASH_RADIUS = 2;
export const DAO_PHAP_SPLASH_MULT = 0.6;
export const DAO_PHAP_SPLASH_KEP_MAX_TARGETS = 2;
export const DAO_PHAP_SPLASH_PROC = 'daoLan';

/** Đao khách F1 Đao Pháp: 250 base total over 3 hits scaled ×0.9 (14h: 97 ticks ≈ 1.62s, commit 23, kẹp 13), kẹp-able. */
export const DAO_PHAP_SKILL: SkillDef = {
  id: 'daoPhap',
  duration: Math.round(108 * 0.9),
  commitTick: Math.round(26 * 0.9),
  kepWindowTicks: Math.round(14 * 0.9),
  range: 2.5,
  mpCost: 0,
  cooldown: 0,
  canKep: true,
  hits: [
    { tick: Math.round(26 * 0.9), damage: 70 },
    { tick: Math.round(44 * 0.9), damage: 80 },
    { tick: Math.round(80 * 0.9), damage: 100 },
  ],
};

/** Đao khách F2 Thiên Mã Quang Huyết: single leap slam up to 9m, 96 ticks (1.6s), cooldown 600 (10s), uninterruptible, consumes all Nhiệt đan. */
export const THIEN_MA_QUANG_HUYET_SKILL: SkillDef = {
  id: 'thienMaQuangHuyet',
  duration: 96,
  commitTick: 36,
  range: 9,
  fixedRange: true,
  uninterruptible: true, // 77: non-kẹp skill cannot be cancelled once started
  mpCost: 0,
  cooldown: T(10), // 78: 6s -> 10s
  canKep: false,
  hits: [{ tick: 58, damage: THIEN_MA_BASE_DAMAGE }],
};

export const THAN_CHUONG_BASE_DAMAGE = 175;
/** 107: Đại Phu F1 / F2 / F3 all reach 7m in every mode. */
export const SUY_NHUOC_RADIUS = 7;
export const SUY_NHUOC_DMG_MULT = 0.85;
export const SUY_NHUOC_VULN_MULT = 1.15;
export const SUY_NHUOC_MAX_HP_RATIO = 0.15;
// 108: duration 10s -> 15s, cooldown 15s -> 22s, every 10% -> 15%.
export const SUY_NHUOC_DURATION = T(15);
export const SUY_NHUOC_COOLDOWN = T(22);
export const GIAI_DOC_RADIUS = 7;
export const GIAI_DOC_COOLDOWN = T(20); // 107: 12s -> 20s
export const HOI_XUAN_RADIUS = 4;
/** Consecutive ticks an ally must stay inside the 4m zone before receiving Hồi Xuân Trận. */
export const HOI_XUAN_CHARGE_TICKS = T(1);
/** Max allies one Đại phu buffs at a time (tier priority, nearest first; never itself). */
export const HOI_XUAN_MAX_TARGETS = 6;
export const HOI_XUAN_DMG_MULT = 1.08;
export const HOI_XUAN_DEF_MULT = 0.92;
export const HOI_XUAN_MAX_HP_BONUS = 50;
export const HOI_XUAN_LINGER_TICKS = T(4);
/** 23a Tam Lộ: Hồi Xuân Trận radius 6m (107: Suy Nhược / Giải Độc 7m); Hồi Xuân lingers 8s real (384 ticks) after leaving. */
export const TAM_LO_DAI_PHU_RADIUS = 6;
export const TAM_LO_HOI_XUAN_LINGER_TICKS = 384;
/** 23a/73 Tam Lộ: Thần Chưởng total cast reduced from 2.2s to 1.9s real (91 ticks); hit stays at tick 36. */
export const TAM_LO_THAN_CHUONG_DURATION = Math.round(1.9 * TAM_LO_TICKS_PER_REAL_SEC);
/** 26a/107 Tam Lộ: Suy Nhược and Giải Độc radius 7m (Hồi Xuân stays 6m). */
export const TAM_LO_SUY_NHUOC_RADIUS = TAM_LO_DAI_PHU_RADIUS + 1;
export const TAM_LO_GIAI_DOC_RADIUS = TAM_LO_DAI_PHU_RADIUS + 1;
/** 26a/64 Tam Lộ: Suy Nhược debuff lands 0.5s real earlier (0.8s -> 0.3s real = 14 ticks). */
export const TAM_LO_SUY_NHUOC_EFFECT_TICK = Math.floor(0.3 * TAM_LO_TICKS_PER_REAL_SEC);
/** 73 Tam Lộ: Giải Độc lands at 0.3s real (14 ticks). */
export const TAM_LO_GIAI_DOC_EFFECT_TICK = Math.floor(0.3 * TAM_LO_TICKS_PER_REAL_SEC);
export function suyNhuocRadiusOf(mode: SimMatchMode | undefined): number {
  return mode === 'tamLo' ? TAM_LO_SUY_NHUOC_RADIUS : SUY_NHUOC_RADIUS;
}
export function giaiDocRadiusOf(mode: SimMatchMode | undefined): number {
  return mode === 'tamLo' ? TAM_LO_GIAI_DOC_RADIUS : GIAI_DOC_RADIUS;
}
export function hoiXuanRadiusOf(mode: SimMatchMode | undefined): number {
  return mode === 'tamLo' ? TAM_LO_DAI_PHU_RADIUS : HOI_XUAN_RADIUS;
}
export function hoiXuanLingerTicksOf(mode: SimMatchMode | undefined): number {
  return mode === 'tamLo' ? TAM_LO_HOI_XUAN_LINGER_TICKS : realTicks(HOI_XUAN_LINGER_TICKS);
}

/** Đại phu F1: Thần Chưởng (ranged 7m double-palm energy blast, kẹp-capable). */
export const THAN_CHUONG_SKILL: SkillDef = {
  id: 'thanChuong',
  duration: T(3),
  commitTick: 36,
  range: 7,
  mpCost: 0,
  cooldown: 0,
  canKep: true,
  visual: 'beam',
  hits: [{ tick: 36, damage: THAN_CHUONG_BASE_DAMAGE }],
};

/** Đại phu F2: Suy Nhược (in-place uninterruptible AoE; debuffs all enemies within 7m for 15s; 22s cooldown). */
export const SUY_NHUOC_SKILL: SkillDef = {
  id: 'suyNhuoc',
  duration: 90,
  // 64: effect lands 0.5s real (24 ticks) earlier: 90 -> 66.
  commitTick: 66,
  range: SUY_NHUOC_RADIUS,
  fixedRange: true,
  selfAoE: true,
  uninterruptible: true,
  mpCost: 0,
  cooldown: SUY_NHUOC_COOLDOWN,
  canKep: false,
  hits: [],
  effect: {
    type: 'suyNhuoc',
    radius: SUY_NHUOC_RADIUS,
    durationTicks: SUY_NHUOC_DURATION,
    dmgMult: SUY_NHUOC_DMG_MULT,
    vulnMult: SUY_NHUOC_VULN_MULT,
    maxHpRatio: SUY_NHUOC_MAX_HP_RATIO,
  },
};

/** Đại phu F3: Giải Độc (in-place uninterruptible AoE; cleanses all debuffs from allies incl. self within 7m; 20s cd). */
export const GIAI_DOC_SKILL: SkillDef = {
  id: 'giaiDoc',
  duration: 90,
  // 73: effect lands at 0.3s (18 ticks at 60Hz; 14 ticks in Tam Lộ).
  commitTick: 18,
  range: GIAI_DOC_RADIUS,
  fixedRange: true,
  selfAoE: true,
  uninterruptible: true,
  mpCost: 0,
  cooldown: GIAI_DOC_COOLDOWN,
  canKep: false,
  hits: [],
  effect: { type: 'giaiDoc', radius: GIAI_DOC_RADIUS },
};

/**
 * 107 Đại Phu F4 Thiên Lôi Chưởng (Tam Lộ only, level 5+): stands charging for 3s real, then lightning strikes every living
 * enemy hero anywhere on the map. The total is split evenly between them, one hero never takes more than the cap.
 */
export const THIEN_LOI_MIN_LEVEL = 5;
export const THIEN_LOI_CHARGE_TICKS = 3 * TAM_LO_TICKS_PER_REAL_SEC;
export const THIEN_LOI_RECOVERY_TICKS = Math.round(0.35 * TAM_LO_TICKS_PER_REAL_SEC);
export const THIEN_LOI_COOLDOWN = T(150);
export const THIEN_LOI_TOTAL_MIN = 2100;
export const THIEN_LOI_TOTAL_MAX = 4000;
export const THIEN_LOI_MAX_PER_HERO = 1000;
export const THIEN_LOI_SLOW = 0.15;
export const THIEN_LOI_SLOW_TICKS = 3 * TAM_LO_TICKS_PER_REAL_SEC;
export const THIEN_LOI_SKILL: SkillDef = {
  id: 'thienLoi',
  duration: THIEN_LOI_CHARGE_TICKS + THIEN_LOI_RECOVERY_TICKS,
  commitTick: THIEN_LOI_CHARGE_TICKS,
  range: 200,
  fixedRange: true,
  selfAoE: true,
  uninterruptible: true,
  minLevel: THIEN_LOI_MIN_LEVEL,
  mpCost: 0,
  cooldown: THIEN_LOI_COOLDOWN,
  canKep: false,
  hits: [],
  effect: { type: 'thienLoi' },
};

/** 16l Bách Phong: F1 = 300 + HP lost at commit; F2 pays 400 HP at commit (only when HP > 450) and deals 250 + HP lost afterwards. */
export const BACH_PHONG_BASE_MAX_HP = 850;
export const BACH_PHONG_F1_BASE_DAMAGE = 300;
export const BACH_PHONG_F2_BASE_DAMAGE = 250;
export const BACH_PHONG_F2_SELF_COST = 400;
export const BACH_PHONG_F2_SELF_THRESHOLD = 450;
/** 58 Tam Lộ: Bách Phong F1/F2 bonus damage from lost HP is 50% vs heroes and 30% vs minions/monsters (100% elsewhere). */
export const TAM_LO_BACH_PHONG_LOST_HP_HERO = 0.5;
export const TAM_LO_BACH_PHONG_LOST_HP_MINION = 0.3;
export const BACH_PHONG_UNDYING_HP = 450;
export const BACH_PHONG_SELF_CUT_PROC = 'bachPhongSelfCut';
export const BACH_PHONG_UNDYING_PROC = 'batTu';

/** Bách Phong F1 (114 ticks = 1.9s, double-palm push hit/commit at tick 36). `hits[0].damage` is the flat part only. */
export const BACH_PHONG_F1_SKILL: SkillDef = {
  id: 'bachPhongF1',
  duration: 114,
  commitTick: 36,
  range: 6,
  mpCost: 0,
  cooldown: 0,
  uninterruptible: true, // 103: no kẹp, cannot be cancelled once started
  canKep: false,
  visual: 'beam',
  hits: [{ tick: 36, damage: BACH_PHONG_F1_BASE_DAMAGE }],
};

/** Bách Phong F2 (same clip/timing as F1; single cast, no auto repeat). */
export const BACH_PHONG_F2_SKILL: SkillDef = {
  id: 'bachPhongF2',
  duration: 114,
  commitTick: 36,
  range: 6,
  mpCost: 0,
  cooldown: 0,
  uninterruptible: true, // 103: no kẹp, cannot be cancelled once started
  canKep: false,
  visual: 'beam',
  hits: [{ tick: 36, damage: BACH_PHONG_F2_BASE_DAMAGE }],
};

/** 93c Bách Phong F3 U Minh Cốt Trận (Tam Lộ only, level 5+): instant toggle aura draining 90 HP/s real (94: +10 HP per 0.25s beat). */
export const COT_TRAN_MIN_LEVEL = 5;
export const COT_TRAN_MIN_HP = 300;
export const COT_TRAN_RADIUS = 5;
export const COT_TRAN_DRAIN_PER_SEC = 90;
export const COT_TRAN_PULSE_INTERVAL_TICKS = Math.round(0.25 * TAM_LO_TICKS_PER_REAL_SEC); // 12 ticks (0.25s real)
export const COT_TRAN_TOGGLE_CD_TICKS = Math.round(0.5 * TAM_LO_TICKS_PER_REAL_SEC); // 24 ticks (0.5s real anti-flicker)
export const COT_TRAN_REMNANT_TICKS = 5 * TAM_LO_TICKS_PER_REAL_SEC; // 240 ticks (5s real)
export const COT_TRAN_DMG_BASE = 15;
export const COT_TRAN_DMG_PER_LEVEL = 3;
/** 94: overall damage cut of the zone (-25%). */
export const COT_TRAN_DMG_MULT = 0.75;
/** 94: minions and jungle monsters take half of the hero damage. */
export const COT_TRAN_CREEP_MULT = 0.5;
export const COT_TRAN_KILL_HEAL_MINION = 60;
export const COT_TRAN_KILL_HEAL_HERO = 500;

/** 93c Fixed pulse damage of U Minh Cốt Trận at `level` against heroes (level 5 = 23, level 18 = 52). */
export function cotTranDamageAtLevel(level: number): number {
  const lv = Math.max(1, Math.min(18, Math.floor(level)));
  return Math.round((COT_TRAN_DMG_BASE + COT_TRAN_DMG_PER_LEVEL * lv) * COT_TRAN_DMG_MULT);
}

/** 94: pulse damage against minions and jungle monsters (level 5 = 11, level 18 = 26). */
export function cotTranCreepDamageAtLevel(level: number): number {
  const lv = Math.max(1, Math.min(18, Math.floor(level)));
  return Math.round((COT_TRAN_DMG_BASE + COT_TRAN_DMG_PER_LEVEL * lv) * COT_TRAN_DMG_MULT * COT_TRAN_CREEP_MULT);
}

export const COT_TRAN_SKILL: SkillDef = {
  id: 'cotTran',
  duration: 0,
  commitTick: 0,
  range: COT_TRAN_RADIUS,
  fixedRange: true,
  selfAoE: true,
  instantBuff: true,
  minLevel: COT_TRAN_MIN_LEVEL,
  mpCost: 0,
  cooldown: COT_TRAN_TOGGLE_CD_TICKS,
  canKep: false,
  hits: [],
};

/** 91a/93a Quyền Sư F4 Cuồng Khí (all 3 modes): virtual HP = 40% current HP for 20s, speed ×0.9, 150s cd, 0 MP.
 * 95: F1/F2/F3 reach +1m and -5% damage taken; body size, speed and both bonuses last the full 20s even after the virtual HP is gone. */
export const CUONG_KHI_HP_RATIO = 0.4;
export const CUONG_KHI_DURATION_TICKS = T(20);
export const CUONG_KHI_SPEED_MULT = 0.9;
export const CUONG_KHI_COOLDOWN = T(150);
/** 95: Tam Lộ level gate (the other modes have no levels). */
export const CUONG_KHI_MIN_LEVEL = 5;
/** 95: damage of incoming attacks while F4 lasts (-5%). */
export const CUONG_KHI_TAKEN_MULT = 0.95;
export const CUONG_KHI_SKILL: SkillDef = {
  id: 'cuongKhi',
  duration: 0,
  commitTick: 0,
  range: 0,
  instantBuff: true,
  mpCost: 0,
  cooldown: CUONG_KHI_COOLDOWN,
  canKep: false,
  hits: [],
  effect: {
    type: 'cuongKhi',
    durationTicks: CUONG_KHI_DURATION_TICKS,
    hpRatio: CUONG_KHI_HP_RATIO,
    speedMult: CUONG_KHI_SPEED_MULT,
  },
};

/** 93a Thương Khách F2 Kim Long Quyển (Tam Lộ only, level 5+): instant self-buff for 20s, 110s cd, 0 MP. */
export const LONG_QUYEN_MIN_LEVEL = 5;
export const LONG_QUYEN_DURATION_TICKS = T(20);
export const LONG_QUYEN_COOLDOWN = T(110);
export const LONG_QUYEN_DMG_MULT = 1.15;
export const LONG_QUYEN_HP_RATIO = 0.2;
export const LONG_QUYEN_SKILL: SkillDef = {
  id: 'longQuyen',
  duration: 0,
  commitTick: 0,
  range: 0,
  instantBuff: true,
  minLevel: LONG_QUYEN_MIN_LEVEL,
  mpCost: 0,
  cooldown: LONG_QUYEN_COOLDOWN,
  canKep: false,
  hits: [],
  effect: {
    type: 'longQuyen',
    durationTicks: LONG_QUYEN_DURATION_TICKS,
    rangeBonus: LONG_QUYEN_RANGE_BONUS,
    dmgMult: LONG_QUYEN_DMG_MULT,
    hpRatio: LONG_QUYEN_HP_RATIO,
    chanceBonus: LONG_QUYEN_CHANCE_BONUS,
  },
};

/** 16f/93a F5 Kinh Công: instant self-buff, 60s cd, 0 MP. Đao Khách: 12s & ×1.65; others: 8s & ×1.6. */
export const KINH_CONG_DURATION_TICKS = T(8);
export const KINH_CONG_SPEED_MULT = 1.6;
export const DAO_KHACH_KINH_CONG_DURATION_TICKS = T(12);
export const DAO_KHACH_KINH_CONG_SPEED_MULT = 1.65;
export const KINH_CONG_COOLDOWN = T(60);
export const KINH_CONG_SKILL: SkillDef = {
  id: 'kinhCong',
  duration: 0,
  commitTick: 0,
  range: 0,
  instantBuff: true,
  mpCost: 0,
  cooldown: KINH_CONG_COOLDOWN,
  canKep: false,
  hits: [],
  effect: { type: 'kinhCong', durationTicks: KINH_CONG_DURATION_TICKS, speedMult: KINH_CONG_SPEED_MULT },
};
export const DAO_KHACH_KINH_CONG_SKILL: SkillDef = {
  ...KINH_CONG_SKILL,
  effect: {
    type: 'kinhCong',
    durationTicks: DAO_KHACH_KINH_CONG_DURATION_TICKS,
    speedMult: DAO_KHACH_KINH_CONG_SPEED_MULT,
  },
};

/** Shared Khinh Công duration (ticks) for a fighter or characterId. */
export function kinhCongDurationOf(
  who: string | { readonly characterId?: string | null } | null | undefined,
): number {
  const cid = typeof who === 'string' ? who : who?.characterId;
  return realTicks(cid === 'daoKhach' ? DAO_KHACH_KINH_CONG_DURATION_TICKS : KINH_CONG_DURATION_TICKS);
}

/** Shared Khinh Công move-speed multiplier for a fighter or characterId. */
export function kinhCongSpeedMultOf(
  who: string | { readonly characterId?: string | null } | null | undefined,
): number {
  const cid = typeof who === 'string' ? who : who?.characterId;
  return cid === 'daoKhach' ? DAO_KHACH_KINH_CONG_SPEED_MULT : KINH_CONG_SPEED_MULT;
}

const BASE_SKILL_DEFS: Readonly<Record<string, SkillDef>> = {
  normal: NORMAL_SKILL,
  phongLoi: PHONG_LOI_SKILL,
  kiemPhap: KIEM_PHAP_SKILL,
  lienTien: LIEN_TIEN_SKILL,
  nhatKich: NHAT_KICH_SKILL,
  baoDoc: BAO_DOC_SKILL,
  luot: LUOT_SKILL,
  luotNinja: LUOT_NINJA_SKILL,
  quyenLien: QUYEN_LIEN_SKILL,
  chuong: CHUONG_SKILL,
  daoPhap: DAO_PHAP_SKILL,
  thienMaQuangHuyet: THIEN_MA_QUANG_HUYET_SKILL,
  thanChuong: THAN_CHUONG_SKILL,
  suyNhuoc: SUY_NHUOC_SKILL,
  giaiDoc: GIAI_DOC_SKILL,
  tangHinh: TANG_HINH_SKILL,
  cuongKhi: CUONG_KHI_SKILL,
  kinhCong: KINH_CONG_SKILL,
  bachPhongF1: BACH_PHONG_F1_SKILL,
  bachPhongF2: BACH_PHONG_F2_SKILL,
};

/**
 * 108/109: cooldown and effect duration of a skill in real seconds. Cast times keep their pace, and so do the short
 * cooldowns under 2s (attack rhythm, Cốt Trận toggle guard).
 */
function inRealTime(sk: SkillDef): SkillDef {
  const cooldown = sk.cooldown >= T(2) ? realTicks(sk.cooldown) : sk.cooldown;
  const effect =
    sk.effect && 'durationTicks' in sk.effect
      ? { ...sk.effect, durationTicks: realTicks(sk.effect.durationTicks) }
      : sk.effect;
  if (cooldown === sk.cooldown && effect === sk.effect) return sk;
  return { ...sk, cooldown, ...(effect ? { effect } : {}) };
}

/** 23a: Tam Lộ skill overrides (same ids; looked up through `getSkill` / `getSkillFor` with mode 'tamLo'). */
const TAM_LO_SKILL_DEFS: Readonly<Record<string, SkillDef>> = {
  ...BASE_SKILL_DEFS,
  longQuyen: LONG_QUYEN_SKILL,
  cuongKhi: { ...CUONG_KHI_SKILL, minLevel: CUONG_KHI_MIN_LEVEL },
  cotTran: COT_TRAN_SKILL,
  xuyenVanTien: XUYEN_VAN_TIEN_SKILL,
  thienKiem: THIEN_KIEM_SKILL,
  thienLoi: THIEN_LOI_SKILL,
  thienMaQuangHuyet: {
    ...THIEN_MA_QUANG_HUYET_SKILL,
    minLevel: THIEN_MA_MIN_LEVEL,
    hits: [{ tick: THIEN_MA_QUANG_HUYET_SKILL.hits[0]!.tick, damage: TAM_LO_THIEN_MA_BASE_DAMAGE }],
  },
  thanChuong: { ...THAN_CHUONG_SKILL, duration: TAM_LO_THAN_CHUONG_DURATION },
  suyNhuoc: {
    ...SUY_NHUOC_SKILL,
    commitTick: TAM_LO_SUY_NHUOC_EFFECT_TICK,
    range: TAM_LO_SUY_NHUOC_RADIUS,
    effect: {
      type: 'suyNhuoc',
      radius: TAM_LO_SUY_NHUOC_RADIUS,
      durationTicks: SUY_NHUOC_DURATION,
      dmgMult: SUY_NHUOC_DMG_MULT,
      vulnMult: SUY_NHUOC_VULN_MULT,
      maxHpRatio: SUY_NHUOC_MAX_HP_RATIO,
    },
  },
  giaiDoc: {
    ...GIAI_DOC_SKILL,
    commitTick: TAM_LO_GIAI_DOC_EFFECT_TICK,
    range: TAM_LO_GIAI_DOC_RADIUS,
    effect: { type: 'giaiDoc', radius: TAM_LO_GIAI_DOC_RADIUS },
  },
};
const allInRealTime = (defs: Readonly<Record<string, SkillDef>>): Readonly<Record<string, SkillDef>> =>
  Object.fromEntries(Object.entries(defs).map(([id, sk]) => [id, inRealTime(sk)]));
export const SKILLS = allInRealTime(BASE_SKILL_DEFS);
export const SKILLS_TAM_LO = allInRealTime(TAM_LO_SKILL_DEFS);
const REAL_DAO_KHACH_KINH_CONG_SKILL = inRealTime(DAO_KHACH_KINH_CONG_SKILL);

/** Effective commit tick / hits for a cast (applies the random variant if the skill has any). */
export function skillTiming(skill: SkillDef, variant: number): { commitTick: number; hits: readonly SkillHitDef[] } {
  const v = skill.variants?.[variant];
  return v ? { commitTick: v.commitTick, hits: v.hits } : { commitTick: skill.commitTick, hits: skill.hits };
}

/** Sum of a cast's base damage (no kẹp / procs). */
export function skillBaseTotal(skill: SkillDef, variant: number): number {
  return skillTiming(skill, variant).hits.reduce((a, h) => a + h.damage, 0);
}

/** Look up a skill definition by id. */
export function getSkill(skillId: string, mode?: SimMatchMode): SkillDef | undefined {
  const table = mode === 'tamLo' ? SKILLS_TAM_LO : SKILLS;
  return Object.prototype.hasOwnProperty.call(table, skillId) ? table[skillId] : undefined;
}

/** True when `fighter` casts F1 Nhất Kích under Tốc Kích (or Nộ) against `targetId`. */
export function isTocKichBoosted(
  fighter: { readonly characterId?: string | null } & Partial<Pick<FighterState, 'tocKichActive' | 'tocKichTargetId' | 'rageTicks'>>,
  skillId: string,
  targetId: number | null | undefined,
): boolean {
  if (skillId !== NHAT_KICH_SKILL.id || fighter.characterId !== 'ninja') return false;
  if ((fighter.rageTicks ?? 0) > 0) return true;
  return (
    fighter.tocKichActive === true &&
    fighter.tocKichTargetId !== null &&
    fighter.tocKichTargetId !== undefined &&
    targetId === fighter.tocKichTargetId
  );
}

/** Skill definition as seen by `fighter`: normal attack uses character override, Khinh Công scales for Đao Khách, and Ninja F1 scales under Tốc Kích / Nộ. */
const normalCache = new Map<string, SkillDef>();
export function getSkillFor(
  fighter: { readonly characterId?: string | null } & Partial<Pick<FighterState, 'tocKichActive' | 'tocKichTargetId' | 'rageTicks'>>,
  skillId: string,
  targetId?: number | null,
  forceTocKichTiming?: boolean,
  mode?: SimMatchMode,
): SkillDef | undefined {
  const base = getSkill(skillId, mode);
  if (skillId === 'kinhCong' && fighter.characterId === 'daoKhach') {
    return REAL_DAO_KHACH_KINH_CONG_SKILL;
  }
  if (
    skillId === NHAT_KICH_SKILL.id &&
    (forceTocKichTiming === true || (forceTocKichTiming === undefined && isTocKichBoosted(fighter, skillId, targetId)))
  ) {
    return NHAT_KICH_TOC_KICH_SKILL;
  }
  if (skillId !== 'normal' || !base) return base;
  const ch = getCharacter(fighter.characterId);
  if (!ch.normal) return base;
  let sk = normalCache.get(ch.id);
  if (!sk) {
    sk = {
      ...base,
      duration: ch.normal.duration,
      commitTick: ch.normal.commitTick,
      hits: ch.normal.hits,
      ...(ch.normal.variants ? { variants: ch.normal.variants } : {}),
    };
    normalCache.set(ch.id, sk);
  }
  return sk;
}

/** Kẹp period (ticks before the first hit) of a skill. */
export function kepWindowOf(skill: SkillDef, config: Pick<SimConfig, 'kepWindowTicks'>): number {
  return skill.kepWindowTicks ?? config.kepWindowTicks;
}
