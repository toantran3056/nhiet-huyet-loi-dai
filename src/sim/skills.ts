import type { SkillDef } from './types';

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

export const SKILLS: Readonly<Record<string, SkillDef>> = {
  normal: NORMAL_SKILL,
  phongLoi: PHONG_LOI_SKILL,
};

/** Look up a skill definition by id. */
export function getSkill(skillId: string): SkillDef | undefined {
  return Object.prototype.hasOwnProperty.call(SKILLS, skillId) ? SKILLS[skillId] : undefined;
}
