import { getCharacter } from './characters';
import type { SimConfig, SkillDef, SkillHitDef } from './types';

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
  id: 'kiemPhap', duration: T(1.8), commitTick: T(0.5), range: 2.5, mpCost: 0, cooldown: 0, canKep: true,
  kepWindowTicks: 15,
  hits: [{ tick: T(0.5), damage: 60 }, { tick: T(0.65), damage: 60 }, { tick: T(0.85), damage: 80 }],
};

/** Cung thủ F1: homing arrows released at 0.50/0.70/0.90s, landing 0.1s later. Commit = first release. */
export const LIEN_TIEN_SKILL: SkillDef = {
  id: 'lienTien', duration: T(2.0), commitTick: T(0.5), range: 11, mpCost: 0, cooldown: 0, canKep: true,
  visual: 'arrow',
  hits: [{ tick: T(0.6), damage: 100 }, { tick: T(0.8), damage: 100 }, { tick: T(1.0), damage: 150 }],
};

/**
 * Ninja F1 (0.7s, 160 base): four random variants, one per clip skill-1..4. Odd clips (skill-1, skill-3) are a single 160 hit,
 * skill-2 and skill-4 are two 80 hits. Chosen with the sim RNG at cast start so every client shows the same clip.
 */
export const NHAT_KICH_SKILL: SkillDef = {
  id: 'nhatKich', duration: T(0.7), commitTick: 13, range: 2.5, mpCost: 0, cooldown: 0, canKep: false,
  hits: [{ tick: 13, damage: 160 }],
  variants: [
    { animId: 'nhatKichA', commitTick: 13, hits: [{ tick: 13, damage: 160 }] },
    { animId: 'nhatKichB', commitTick: 10, hits: [{ tick: 10, damage: 80 }, { tick: 20, damage: 80 }] },
    { animId: 'nhatKichC', commitTick: 13, hits: [{ tick: 13, damage: 160 }] },
    { animId: 'nhatKichD', commitTick: 11, hits: [{ tick: 11, damage: 80 }, { tick: 21, damage: 80 }] },
  ],
};

/** Ninja F2 Bạo Độc: no damage, target maxHp -250 for 10s. */
export const BAO_DOC_SKILL: SkillDef = {
  id: 'baoDoc', duration: T(1.0), commitTick: T(0.5), range: 3, mpCost: 0, cooldown: T(10), canKep: false,
  hits: [], effect: { type: 'poison', maxHpCut: 250, durationTicks: T(10) },
};

/** Quyền sư F1 Lướt: instant dash to a target within 8m. */
export const LUOT_SKILL: SkillDef = {
  id: 'luot', duration: 6, commitTick: 0, range: 8, fixedRange: true, mpCost: 0, cooldown: T(1), canKep: false,
  hits: [], effect: { type: 'dash', stopDistance: 1.2 },
};

/** Ninja F3 Lướt: same dash as Quyền sư, up to 7m, 8s cooldown, no damage (no root proc for the ninja). */
export const LUOT_NINJA_SKILL: SkillDef = { ...LUOT_SKILL, id: 'luotNinja', range: 7, cooldown: T(8) };

/** Quyền sư F2: two hits, +1 combo. */
export const QUYEN_LIEN_SKILL: SkillDef = {
  id: 'quyenLien', duration: T(1.3), commitTick: T(0.4), range: 2.5, mpCost: 0, cooldown: 0, canKep: false,
  combo: 'build', hits: [{ tick: T(0.4), damage: 75 }, { tick: T(0.6), damage: 75 }],
  // Two random punch clips (punch.fbx / punch2.fbx), same timing and damage; picked with the sim RNG.
  variants: [
    { animId: 'quyenLienA', commitTick: T(0.4), hits: [{ tick: T(0.4), damage: 75 }, { tick: T(0.6), damage: 75 }] },
    { animId: 'quyenLienB', commitTick: T(0.4), hits: [{ tick: T(0.4), damage: 75 }, { tick: T(0.6), damage: 75 }] },
  ],
};

/** Quyền sư F3 Chưởng: ranged beam, bonus by combo, consumes combo. */
export const CHUONG_SKILL: SkillDef = {
  id: 'chuong', duration: T(2.0), commitTick: T(0.67), range: 5, mpCost: 0, cooldown: 0, canKep: false,
  visual: 'beam', combo: 'spend', hits: [{ tick: T(0.67), damage: 250 }],
};

/** Combo -> F3 bonus fraction of the 250 base. */
export const CHUONG_COMBO_BONUS: Readonly<Record<number, number>> = { 2: 0.5, 3: 1.2, 4: 1.6, 5: 2.4 };
/** Quyền Liên base total by the combo stack the cast produces (1..5); split evenly over its 2 hits. */
export const QUYEN_LIEN_DAMAGE: Readonly<Record<number, number>> = { 1: 150, 2: 200, 3: 250, 4: 300, 5: 400 };
export const NO_CHUONG_CHANCE_HIGH = 0.65;
export const NO_CHUONG_HIGH_COMBO = 4;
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
  luotNinja: LUOT_NINJA_SKILL,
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

/** Skill definition as seen by `fighter`: the shared normal attack is replaced by the character's own (Ninja 0.5s). */
const normalCache = new Map<string, SkillDef>();
export function getSkillFor(fighter: { readonly characterId?: string | null }, skillId: string): SkillDef | undefined {
  const base = getSkill(skillId);
  if (skillId !== 'normal' || !base) return base;
  const ch = getCharacter(fighter.characterId);
  if (!ch.normal) return base;
  let sk = normalCache.get(ch.id);
  if (!sk) {
    sk = { ...base, duration: ch.normal.duration, commitTick: ch.normal.commitTick, hits: ch.normal.hits };
    normalCache.set(ch.id, sk);
  }
  return sk;
}

/** Kẹp period (ticks before the first hit) of a skill. */
export function kepWindowOf(skill: SkillDef, config: Pick<SimConfig, 'kepWindowTicks'>): number {
  return skill.kepWindowTicks ?? config.kepWindowTicks;
}
