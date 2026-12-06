import type { SkillDef, SkillHitDef } from './types';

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
  duration: 150,
  commitTick: 30,
  range: 3,
  mpCost: 20,
  cooldown: 48,
  canKep: true,
  hits: [
    { tick: 30, damage: 40 },
    { tick: 36, damage: 40 },
    { tick: 42, damage: 40 },
    { tick: 48, damage: 40 },
    { tick: 54, damage: 40 },
    { tick: 66, damage: 80 },
  ],
};

const T = (sec: number): number => Math.round(sec * 60);

/** Kiếm khách F1. */
export const KIEM_PHAP_SKILL: SkillDef = {
  id: 'kiemPhap', duration: T(1.8), commitTick: T(0.37), range: 2.5, mpCost: 0, cooldown: 0, canKep: true,
  hits: [{ tick: T(0.37), damage: 60 }, { tick: T(0.53), damage: 60 }, { tick: T(0.73), damage: 80 }],
};

/** Cung thủ F1: homing arrows released at 0.50/0.70/0.90s, landing 0.1s later. Commit = first release. */
export const LIEN_TIEN_SKILL: SkillDef = {
  id: 'lienTien', duration: T(2.0), commitTick: T(0.5), range: 8, mpCost: 0, cooldown: 0, canKep: true,
  visual: 'arrow',
  hits: [{ tick: T(0.6), damage: 100 }, { tick: T(0.8), damage: 100 }, { tick: T(1.0), damage: 150 }],
};

/** Ninja F1: two random variants (A one 150 hit, B two 75 hits). */
export const NHAT_KICH_SKILL: SkillDef = {
  id: 'nhatKich', duration: T(1.0), commitTick: T(0.3), range: 2.5, mpCost: 0, cooldown: 0, canKep: false,
  hits: [{ tick: T(0.3), damage: 150 }],
  variants: [
    { animId: 'nhatKichA', commitTick: T(0.3), hits: [{ tick: T(0.3), damage: 150 }] },
    { animId: 'nhatKichB', commitTick: T(0.23), hits: [{ tick: T(0.23), damage: 75 }, { tick: T(0.4), damage: 75 }] },
  ],
};

/** Ninja F2 Bạo Độc: no damage, target maxHp -250 for 10s. */
export const BAO_DOC_SKILL: SkillDef = {
  id: 'baoDoc', duration: T(1.0), commitTick: T(0.5), range: 3, mpCost: 0, cooldown: T(10), canKep: false,
  hits: [], effect: { type: 'poison', maxHpCut: 250, durationTicks: T(10) },
};

/** Quyền sư F1 Lướt: instant dash to a target within 4m. */
export const LUOT_SKILL: SkillDef = {
  id: 'luot', duration: 6, commitTick: 0, range: 4, fixedRange: true, mpCost: 0, cooldown: T(1), canKep: false,
  hits: [], effect: { type: 'dash', stopDistance: 1.2 },
};

/** Quyền sư F2: two hits, +1 combo. */
export const QUYEN_LIEN_SKILL: SkillDef = {
  id: 'quyenLien', duration: T(1.3), commitTick: T(0.4), range: 2.5, mpCost: 0, cooldown: 0, canKep: false,
  combo: 'build', hits: [{ tick: T(0.4), damage: 75 }, { tick: T(0.6), damage: 75 }],
};

/** Quyền sư F3 Chưởng: ranged beam, bonus by combo, consumes combo. */
export const CHUONG_SKILL: SkillDef = {
  id: 'chuong', duration: T(2.0), commitTick: T(0.67), range: 5, mpCost: 0, cooldown: 0, canKep: false,
  visual: 'beam', combo: 'spend', hits: [{ tick: T(0.67), damage: 250 }],
};

/** Combo -> F3 bonus fraction of the 250 base. */
export const CHUONG_COMBO_BONUS: Readonly<Record<number, number>> = { 2: 0.5, 3: 1.2, 4: 1.6, 5: 2.4 };
export const COMBO_MAX = 5;
export const COMBO_EXPIRE_TICKS = 240;
export const ROOT_TICKS = 60;
export const NINJA_STORED_TICKS = 300;

export const SKILLS: Readonly<Record<string, SkillDef>> = {
  normal: NORMAL_SKILL,
  phongLoi: PHONG_LOI_SKILL,
  kiemPhap: KIEM_PHAP_SKILL,
  lienTien: LIEN_TIEN_SKILL,
  nhatKich: NHAT_KICH_SKILL,
  baoDoc: BAO_DOC_SKILL,
  luot: LUOT_SKILL,
  quyenLien: QUYEN_LIEN_SKILL,
  chuong: CHUONG_SKILL,
};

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
export function getSkill(skillId: string): SkillDef | undefined {
  return Object.prototype.hasOwnProperty.call(SKILLS, skillId) ? SKILLS[skillId] : undefined;
}
