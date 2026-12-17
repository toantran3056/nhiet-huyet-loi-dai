import { DEFAULT_CHARACTER_ID, effectiveRange, getCharacter } from '../sim/characters';
import type { BalanceId, SimMatchMode } from '../sim/types';
import {
  BAO_DOC_SKILL,
  CHUONG_COMBO_BONUS,
  CHUONG_DODGE_REDUCE_COMBO,
  CHUONG_SKILL,
  DAO_PHAP_SKILL,
  GIAI_DOC_SKILL,
  KIEM_PHAP_SKILL,
  LIEN_TIEN_SKILL,
  LUOT_NINJA_SKILL,
  LUOT_SKILL,
  NHAT_KICH_SKILL,
  PHONG_LOI_SKILL,
  QUYEN_LIEN_SKILL,
  SUY_NHUOC_SKILL,
  THAN_CHUONG_SKILL,
  thienMaDamageOf,
  THIEN_MA_QUANG_HUYET_SKILL,
  getSkill,
} from '../sim/skills';

export type CharacterArchetype =
  | 'kep_spear'
  | 'kiting_ranged'
  | 'lifesteal_duelist'
  | 'assassin_poison'
  | 'combo_brawler'
  | 'counter_bruiser'
  | 'support_mage'
  | 'hp_gambler';

export type PositioningBias =
  | 'edge'
  | 'kite'
  | 'flank_behind'
  | 'hit_and_run'
  | 'close_pressure'
  | 'cluster_center';

export interface CharacterPlaybook {
  readonly characterId: string;
  readonly archetype: CharacterArchetype;
  /** Preferred combat distance band [min, max] in meters for primary engagement. */
  readonly preferredRange: readonly [number, number];
  /** Minimum comfortable distance before ranged/skirmisher AI retreats (0 = never kites). */
  readonly kiteTriggerRange: number;
  /** Primary kẹp-able skill id, or null if character has no kẹp skill. */
  readonly kepSkillId: string | null;
  /** Target post-step cast tick inside kẹp cancel window. */
  readonly kepTargetTick: number;
  /** Default desired kẹp stack range [min, max] when not releasing early on lethal/expire. */
  readonly defaultKepStacks: readonly [number, number];
  /** HP fraction at or below which lifesteal duelist plays aggressively to trigger Hút Máu. */
  readonly lowHpAggroFraction: number;
  /** HP fraction below which AI avoids dumping big bursts into Đao khách Phản đòn. */
  readonly cautiousVsReflectHpFraction: number;
  /** Positional preference around the target. */
  readonly positioningBias: PositioningBias;
  /** Minimum combo stack before Quyền sư casts F3 Chưởng against dodgers (Ninja / Kiếm). */
  readonly minComboToSpendVsDodge: number;
  /** Minimum combo stack before Quyền sư casts F3 Chưởng against non-dodgers (non-lethal). */
  readonly minComboToSpendNormal: number;
  /** Combo stack where Quyền sư reaches high Nộ Chưởng odds (4..5 -> 65%). */
  readonly idealComboToSpend: number;
  /** Đao khách Nhiệt đan count considered high for unloading F2 Thiên Mã Quang Huyết. */
  readonly highNhietDanThreshold: number;
  /** Đao khách minimum Nhiệt đan count when sniping/finishing from mid-to-long range. */
  readonly snipeNhietDanThreshold: number;
  /** Ninja preferred minimum enemies in 2m radius for Bạo Độc in team fights. */
  readonly baoDocMinClusterInTeam: number;
}

/**
 * Per-character tactical playbook table for Hard AI, grounded in real `src/sim/` frame data and passives.
 */
export const CHARACTER_PLAYBOOKS: Readonly<Record<string, CharacterPlaybook>> = {
  thietThuong: {
    characterId: 'thietThuong',
    archetype: 'kep_spear',
    preferredRange: [1.85, 2.15],
    kiteTriggerRange: 0,
    kepSkillId: PHONG_LOI_SKILL.id,
    kepTargetTick: 25.5,
    defaultKepStacks: [4, 6],
    lowHpAggroFraction: 0,
    cautiousVsReflectHpFraction: 0.4,
    positioningBias: 'cluster_center',
    minComboToSpendVsDodge: 0,
    minComboToSpendNormal: 0,
    idealComboToSpend: 0,
    highNhietDanThreshold: 0,
    snipeNhietDanThreshold: 0,
    baoDocMinClusterInTeam: 0,
  },
  cungThu: {
    characterId: 'cungThu',
    archetype: 'kiting_ranged',
    preferredRange: [8.0, 10.3],
    kiteTriggerRange: 5.2,
    kepSkillId: LIEN_TIEN_SKILL.id,
    kepTargetTick: 24.5,
    defaultKepStacks: [2, 3],
    lowHpAggroFraction: 0,
    cautiousVsReflectHpFraction: 0.45,
    positioningBias: 'kite',
    minComboToSpendVsDodge: 0,
    minComboToSpendNormal: 0,
    idealComboToSpend: 0,
    highNhietDanThreshold: 0,
    snipeNhietDanThreshold: 0,
    baoDocMinClusterInTeam: 0,
  },
  kiemKhach: {
    characterId: 'kiemKhach',
    archetype: 'lifesteal_duelist',
    preferredRange: [0.95, 1.25],
    kiteTriggerRange: 0,
    kepSkillId: KIEM_PHAP_SKILL.id,
    kepTargetTick: 24.5,
    defaultKepStacks: [2, 4],
    lowHpAggroFraction: 0.65,
    cautiousVsReflectHpFraction: 0.3,
    positioningBias: 'flank_behind',
    minComboToSpendVsDodge: 0,
    minComboToSpendNormal: 0,
    idealComboToSpend: 0,
    highNhietDanThreshold: 0,
    snipeNhietDanThreshold: 0,
    baoDocMinClusterInTeam: 0,
  },
  ninja: {
    characterId: 'ninja',
    archetype: 'assassin_poison',
    preferredRange: [1.0, 1.25],
    kiteTriggerRange: 2.3,
    kepSkillId: null,
    kepTargetTick: 0,
    defaultKepStacks: [0, 0],
    lowHpAggroFraction: 0,
    cautiousVsReflectHpFraction: 0.36,
    positioningBias: 'hit_and_run',
    minComboToSpendVsDodge: 0,
    minComboToSpendNormal: 0,
    idealComboToSpend: 0,
    highNhietDanThreshold: 0,
    snipeNhietDanThreshold: 0,
    baoDocMinClusterInTeam: 2,
  },
  quyenSu: {
    characterId: 'quyenSu',
    archetype: 'combo_brawler',
    preferredRange: [0.95, 1.25],
    kiteTriggerRange: 0,
    kepSkillId: null,
    kepTargetTick: 0,
    defaultKepStacks: [0, 0],
    lowHpAggroFraction: 0,
    cautiousVsReflectHpFraction: 0.4,
    positioningBias: 'close_pressure',
    minComboToSpendVsDodge: CHUONG_DODGE_REDUCE_COMBO,
    minComboToSpendNormal: 3,
    idealComboToSpend: 4,
    highNhietDanThreshold: 0,
    snipeNhietDanThreshold: 0,
    baoDocMinClusterInTeam: 0,
  },
  daoKhach: {
    characterId: 'daoKhach',
    archetype: 'counter_bruiser',
    preferredRange: [0.95, 1.25],
    kiteTriggerRange: 0,
    kepSkillId: DAO_PHAP_SKILL.id,
    kepTargetTick: 20.0,
    defaultKepStacks: [1, 3],
    lowHpAggroFraction: 0,
    cautiousVsReflectHpFraction: 0.38,
    positioningBias: 'close_pressure',
    minComboToSpendVsDodge: 0,
    minComboToSpendNormal: 0,
    idealComboToSpend: 0,
    highNhietDanThreshold: 5,
    snipeNhietDanThreshold: 3,
    baoDocMinClusterInTeam: 0,
  },
  bachPhong: {
    characterId: 'bachPhong',
    archetype: 'hp_gambler',
    preferredRange: [3.2, 4.4],
    kiteTriggerRange: 0,
    kepSkillId: null,
    kepTargetTick: 0,
    defaultKepStacks: [0, 0],
    lowHpAggroFraction: 0,
    cautiousVsReflectHpFraction: 0.4,
    positioningBias: 'close_pressure',
    minComboToSpendVsDodge: 0,
    minComboToSpendNormal: 0,
    idealComboToSpend: 0,
    highNhietDanThreshold: 0,
    snipeNhietDanThreshold: 0,
    baoDocMinClusterInTeam: 0,
  },
  daiPhu: {
    characterId: 'daiPhu',
    archetype: 'support_mage',
    preferredRange: [3.2, 4.7],
    kiteTriggerRange: 0,
    kepSkillId: THAN_CHUONG_SKILL.id,
    kepTargetTick: 29.0,
    defaultKepStacks: [1, 2],
    lowHpAggroFraction: 0,
    cautiousVsReflectHpFraction: 0.4,
    positioningBias: 'cluster_center',
    minComboToSpendVsDodge: 0,
    minComboToSpendNormal: 0,
    idealComboToSpend: 0,
    highNhietDanThreshold: 0,
    snipeNhietDanThreshold: 0,
    baoDocMinClusterInTeam: 0,
  },
};

export function getCharacterPlaybook(characterId: string | undefined | null): CharacterPlaybook {
  if (characterId && Object.prototype.hasOwnProperty.call(CHARACTER_PLAYBOOKS, characterId)) {
    return CHARACTER_PLAYBOOKS[characterId]!;
  }
  return CHARACTER_PLAYBOOKS[DEFAULT_CHARACTER_ID]!;
}

export interface OpponentProfile {
  readonly characterId: string;
  readonly hasDodge: boolean;
  readonly dodgeMode: 'hit' | 'cast' | null;
  readonly dodgeChance: number;
  readonly hasReflect: boolean;
  readonly reflectChance: number;
  readonly hasLifesteal: boolean;
  readonly lifestealChance: number;
  /** 16r v2: Cung thủ Khiên Khí pool (0 = none). */
  readonly maxShield: number;
  /** 16r v2: has incoming-damage passives (immunity / % reductions) or heals on being hit. */
  readonly hasDefensePassives: boolean;
  readonly attackRange: number;
  readonly maxThreatRange: number;
  readonly teamThreatWeight: number;
}

const TEAM_THREAT_WEIGHTS: Readonly<Record<string, number>> = {
  cungThu: 160,
  quyenSu: 150,
  thietThuong: 145,
  daoKhach: 115,
  daiPhu: 140,
  bachPhong: 135,
  ninja: 120,
  kiemKhach: 80,
};

const OPPONENT_PROFILE_CACHE = new Map<string, OpponentProfile>();

/**
 * Derives opponent passive/range/threat profile strictly from static `characters.ts` & `skills.ts` data.
 * 16r: `balance` selects the character table the match runs on ('v1' when omitted).
 */
export function getOpponentProfile(characterId: string | undefined | null, balance?: BalanceId): OpponentProfile {
  const resolvedId = getCharacter(characterId, balance).id;
  const cacheKey = balance === 'v2' ? `v2:${resolvedId}` : resolvedId;
  const cached = OPPONENT_PROFILE_CACHE.get(cacheKey);
  if (cached) return cached;

  const def = getCharacter(resolvedId, balance);
  let maxThreatRange = def.attackRange ?? 2.5;
  for (const sid of def.skills) {
    if (!sid) continue;
    const sk = getSkill(sid);
    if (!sk) continue;
    maxThreatRange = Math.max(maxThreatRange, effectiveRange({ characterId: resolvedId }, sk, balance));
  }

  const profile: OpponentProfile = {
    characterId: resolvedId,
    // 16r: a weak dodge (v2 Dai Phu Ao Anh 15%) does not make the AI treat the target as a dodger (v1 dodges are all >= 25%).
    hasDodge: def.dodge !== undefined && def.dodge.chance >= 0.2,
    dodgeMode: def.dodge?.mode ?? null,
    dodgeChance: def.dodge?.chance ?? 0,
    hasReflect: def.reflect !== undefined,
    reflectChance: def.reflect?.chance ?? 0,
    hasLifesteal: def.lifesteal !== undefined || def.leech !== undefined,
    lifestealChance: def.lifesteal?.chance ?? def.leech?.chance ?? 0,
    maxShield: def.maxShield ?? 0,
    hasDefensePassives: (def.defenses?.length ?? 0) > 0 || (def.healOnHit?.length ?? 0) > 0,
    attackRange: def.attackRange ?? 2.5,
    maxThreatRange,
    teamThreatWeight: TEAM_THREAT_WEIGHTS[resolvedId] ?? 110,
  };
  OPPONENT_PROFILE_CACHE.set(cacheKey, profile);
  return profile;
}

/** Heavy wind-up or high-impact skill casts that warrant sidestep/kẹp counterplay. */
export const HEAVY_SKILL_IDS: ReadonlySet<string> = new Set([
  PHONG_LOI_SKILL.id,
  KIEM_PHAP_SKILL.id,
  LIEN_TIEN_SKILL.id,
  BAO_DOC_SKILL.id,
  CHUONG_SKILL.id,
  DAO_PHAP_SKILL.id,
  THIEN_MA_QUANG_HUYET_SKILL.id,
  THAN_CHUONG_SKILL.id,
  SUY_NHUOC_SKILL.id,
  GIAI_DOC_SKILL.id,
  QUYEN_LIEN_SKILL.id,
  NHAT_KICH_SKILL.id,
  LUOT_SKILL.id,
  LUOT_NINJA_SKILL.id,
]);

export function isHeavyWindupSkill(skillId: string): boolean {
  return (
    skillId === PHONG_LOI_SKILL.id ||
    skillId === KIEM_PHAP_SKILL.id ||
    skillId === LIEN_TIEN_SKILL.id ||
    skillId === BAO_DOC_SKILL.id ||
    skillId === CHUONG_SKILL.id ||
    skillId === DAO_PHAP_SKILL.id ||
    skillId === THIEN_MA_QUANG_HUYET_SKILL.id ||
    skillId === THAN_CHUONG_SKILL.id ||
    skillId === SUY_NHUOC_SKILL.id
  );
}

/** Estimate Quyền sư F3 Chưởng base + combo damage (without random procs). */
export function estimateChuongDamage(combo: number, targetPoisoned: boolean): number {
  const base = CHUONG_SKILL.hits[0]?.damage ?? 250;
  const bonusPct = CHUONG_COMBO_BONUS[combo] ?? 0;
  const poisonBonus = targetPoisoned ? 100 : 0;
  return base + Math.round(base * bonusPct + 1e-9) + poisonBonus;
}

/** Estimate Đao khách F2 Thiên Mã Quang Huyết base damage given Nhiệt đan stacks. */
export function estimateThienMaDamage(nhietDan: number, targetPoisoned: boolean, mode?: SimMatchMode): number {
  // 23a: Tam Lộ uses its own Thiên Mã numbers (500, +15% per Nhiệt đan).
  const base = thienMaDamageOf(mode, nhietDan);
  return base + (targetPoisoned ? 100 : 0);
}
