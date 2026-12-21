import { CHARACTERS_V2, SKILL_BASE_DAMAGE_V2 } from '../characters';
import { NORMAL_SKILL, getSkillFor, skillBaseTotal } from '../skills';
import { TAM_LO_TICKS_PER_REAL_SEC } from './mapConfig';

export interface HeroAvgDpsReport {
  readonly perHero: Readonly<Record<string, number>>;
  readonly perHeroMaxHp: Readonly<Record<string, number>>;
  readonly avgDps: number;
  readonly avgMaxHp: number;
}

/**
 * Simulate pure base rotation DPS (damage per real second at DEFAULT_GAME_SPEED = 0.8 -> 48 ticks/real sec)
 * for one v2 character attacking continuously without kẹp, procs, or stacking buffs:
 * whenever idle, casts the highest base-DPS off-cooldown damaging skill, else normal attack.
 */
export function computeCharacterBaseDpsV2(characterId: string, durationRealSec = 60): number {
  const def = CHARACTERS_V2[characterId];
  if (!def) return 0;

  const normalSkill = getSkillFor({ characterId }, def.normalIsF1 ? (def.skills[0] ?? 'normal') : 'normal');
  const normalDmg =
    normalSkill && normalSkill.id in SKILL_BASE_DAMAGE_V2
      ? SKILL_BASE_DAMAGE_V2[normalSkill.id]!
      : normalSkill
        ? skillBaseTotal(normalSkill, 0)
        : NORMAL_SKILL.hits[0]!.damage;
  const normalDur = normalSkill ? normalSkill.duration : NORMAL_SKILL.duration;

  interface CandidateSkill {
    readonly id: string;
    readonly duration: number;
    readonly cooldown: number;
    readonly damage: number;
    readonly dps: number;
  }

  const skills: CandidateSkill[] = [];
  for (const sid of def.skills) {
    if (!sid) continue;
    const sk = getSkillFor({ characterId }, sid);
    if (!sk || sk.instantBuff) continue;
    const dmg = sid in SKILL_BASE_DAMAGE_V2 ? SKILL_BASE_DAMAGE_V2[sid]! : skillBaseTotal(sk, 0);
    if (dmg <= 0 || sk.duration <= 0) continue;
    skills.push({
      id: sid,
      duration: sk.duration,
      cooldown: sk.cooldown,
      damage: dmg,
      dps: dmg / (sk.duration / TAM_LO_TICKS_PER_REAL_SEC),
    });
  }
  skills.sort((a, b) => b.dps - a.dps);

  const totalTicks = Math.round(durationRealSec * TAM_LO_TICKS_PER_REAL_SEC);
  const cdLeft: Record<string, number> = {};
  let busyTicks = 0;
  let totalDamage = 0;
  let lastCastDamage = 0;
  let lastCastTicks = 0;

  for (let t = 0; t < totalTicks; t += 1) {
    for (const k of Object.keys(cdLeft)) {
      if ((cdLeft[k] ?? 0) > 1) cdLeft[k] = cdLeft[k]! - 1;
      else delete cdLeft[k];
    }
    if (busyTicks > 0) {
      busyTicks -= 1;
      continue;
    }

    let chosen: CandidateSkill | undefined;
    for (const sk of skills) {
      if ((cdLeft[sk.id] ?? 0) === 0) {
        chosen = sk;
        break;
      }
    }

    const dur = chosen ? chosen.duration : normalDur;
    const dmg = chosen ? chosen.damage : normalDmg;
    if (chosen && chosen.cooldown > 0) {
      cdLeft[chosen.id] = chosen.cooldown;
    }

    // Only count casts that finish within the measurement span (or prorate final partial cycle cleanly)
    if (t + dur <= totalTicks) {
      totalDamage += dmg;
      lastCastTicks = t + dur;
    } else {
      lastCastDamage = dmg;
      void lastCastDamage;
      break;
    }
    busyTicks = dur - 1;
  }

  const effectiveSec = (lastCastTicks > 0 ? lastCastTicks : totalTicks) / TAM_LO_TICKS_PER_REAL_SEC;
  return totalDamage / effectiveSec;
}

/**
 * Compute per-character and average v2 base DPS & maxHp across all 8 playable characters.
 * Results at 48 ticks/real sec (DEFAULT_GAME_SPEED = 0.8), 60s real span:
 * - thietThuong (950 HP): phongLoi 280 / 72t = 186.67 dps
 * - kiemKhach   (950 HP): kiemPhap 200 / 108t = 88.89 dps
 * - cungThu     (750 HP): lienTien 300 / 94t = 153.19 dps (33a: was 120t / 120.00 dps)
 * - ninja       (850 HP): nhatKich 160 / 38t = 202.11 dps
 * - quyenSu    (1150 HP): chuong 250 / 76t = 157.89 dps
 * - daoKhach   (1200 HP): 3*daoPhap + thienMa rotation (60s real sim) = 165.13 dps
 * - daiPhu      (900 HP): thanChuong 200 / 180t = 53.33 dps
 * - bachPhong   (850 HP): bachPhongF1 300 / 114t = 126.32 dps
 * Average maxHp = 7600 / 8 = 950; Average base DPS ≈ 141.69 dmg/real s (was 137.54).
 */
export function computeHeroAvgDps(): HeroAvgDpsReport {
  const perHero: Record<string, number> = {};
  const perHeroMaxHp: Record<string, number> = {};
  const ids = Object.keys(CHARACTERS_V2);
  let dpsSum = 0;
  let hpSum = 0;
  for (const id of ids) {
    const def = CHARACTERS_V2[id]!;
    const dps = computeCharacterBaseDpsV2(id);
    perHero[id] = dps;
    perHeroMaxHp[id] = def.maxHp;
    dpsSum += dps;
    hpSum += def.maxHp;
  }
  return {
    perHero,
    perHeroMaxHp,
    avgDps: dpsSum / ids.length,
    avgMaxHp: hpSum / ids.length,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Derived Tam Lộ Tranh Hùng combat numbers (based on avgMaxHp = 950, normalDmg = 50, heroAvgDps ≈ 137.54/real s):
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Tower damage per first shot = round(0.12 * avgMaxHp) = round(0.12 * 950) = 114 (12.0% of avg hero maxHp).
 * Consecutive hero hits ramp +25%/shot up to +100% (114 -> 143 -> 171 -> 200 -> 228).
 */
export const TAM_LO_TOWER_DMG = 114;

/**
 * Minion HP (16aj: x3 over the original 150/100/480):
 * - Melee = 450: 9 hero normal hits (9 * 50 = 450).
 * - Ranged = 300: 6 hero normal hits (6 * 50 = 300).
 * - Siege = 1440: ~29 hero normal hits.
 */
export const TAM_LO_MELEE_HP = 450;
export const TAM_LO_RANGED_HP = 300;
export const TAM_LO_SIEGE_HP = 1440;

/**
 * Minion attack cadence & damage vs heroes/minions:
 * - Interval = 48 ticks (1.0s real at 0.8 game speed).
 * 16aj: all minion damage x0.4 (original 24/19/36), rounded:
 * - Melee dmg = 10 -> 10 / 950 = 1.05% avg hero maxHp per hit.
 * - Ranged dmg = 8 -> 8 / 950 = 0.84% avg hero maxHp per hit.
 * - Siege dmg = 14 -> 14 / 950 = 1.47% avg hero maxHp per hit.
 */
export const TAM_LO_MINION_ATTACK_INTERVAL_TICKS = TAM_LO_TICKS_PER_REAL_SEC; // 48 ticks (1.0s real)
export const TAM_LO_MELEE_DMG = 10;
export const TAM_LO_RANGED_DMG = 8;
export const TAM_LO_SIEGE_DMG = 14;

/**
 * Structure HP (16aj: outer raised to 10000):
 * - Outer tower HP = 10000 -> solo avg hero kill time = 10000 / 137.54 = 72.7s real.
 * - Inner tower HP = round(10000 * 1.3) = 13000 (x1.3 outer).
 * - Nexus (Tổng đàn) HP = 45000 (raised from 20000 at the user's request).
 */
export const TAM_LO_OUTER_TOWER_HP = 10000;
export const TAM_LO_INNER_TOWER_HP = Math.round(TAM_LO_OUTER_TOWER_HP * 1.3); // 13000
export const TAM_LO_NEXUS_HP = 45000;

/**
 * Minion damage multipliers vs structures:
 * Multipliers are unchanged (relative to the x0.4 base damage, 16aj):
 * - Regular (melee/ranged) x1.85 -> melee = 19, ranged = 15 vs structures.
 * - Siege x4.0 -> siege = 56 vs structures.
 */
export const TAM_LO_MINION_STRUCT_DMG_MULT = 1.85;
export const TAM_LO_SIEGE_STRUCT_DMG_MULT = 4.0;
