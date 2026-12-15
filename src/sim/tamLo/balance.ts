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
 * - cungThu     (750 HP): lienTien 300 / 120t = 120.00 dps
 * - ninja       (850 HP): nhatKich 160 / 38t = 202.11 dps
 * - quyenSu    (1150 HP): chuong 250 / 76t = 157.89 dps
 * - daoKhach   (1200 HP): 3*daoPhap + thienMa rotation (60s real sim) = 165.13 dps
 * - daiPhu      (900 HP): thanChuong 200 / 180t = 53.33 dps
 * - bachPhong   (850 HP): bachPhongF1 300 / 114t = 126.32 dps
 * Average maxHp = 7600 / 8 = 950; Average base DPS ≈ 137.54 dmg/real s.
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
 * Minion HP:
 * - Melee = 150: 3 hero normal hits (3 * 50 = 150); 2 tower shots (114 < 150 <= 228).
 * - Ranged = 100: 2 hero normal hits (2 * 50 = 100); 1 tower shot (114 >= 100).
 * - Siege = 480: ~10 hero normal hits; 5 tower shots (456 < 480 <= 570).
 */
export const TAM_LO_MELEE_HP = 150;
export const TAM_LO_RANGED_HP = 100;
export const TAM_LO_SIEGE_HP = 480;

/**
 * Minion attack cadence & damage vs heroes/minions:
 * - Interval = 48 ticks (1.0s real at 0.8 game speed).
 * - Melee dmg = 24 -> 24 / 950 = 2.53% (~2.5%) avg hero maxHp per hit.
 * - Ranged dmg = 19 -> 19 / 950 = 2.00% (~2.0%) avg hero maxHp per hit.
 * - Siege dmg = 36 -> 36 / 950 = 3.79% avg hero maxHp per hit.
 */
export const TAM_LO_MINION_ATTACK_INTERVAL_TICKS = TAM_LO_TICKS_PER_REAL_SEC; // 48 ticks (1.0s real)
export const TAM_LO_MELEE_DMG = 24;
export const TAM_LO_RANGED_DMG = 19;
export const TAM_LO_SIEGE_DMG = 36;

/**
 * Structure HP:
 * - Outer tower HP = 6200 -> solo avg hero kill time = 6200 / 137.54 = 45.08s real (~45s real).
 * - Inner tower HP = round(6200 * 1.3) = 8060 (x1.3 outer).
 * - Nexus (Tổng đàn) HP = 6200 * 2 = 12400 (x2 outer).
 */
export const TAM_LO_OUTER_TOWER_HP = 6200;
export const TAM_LO_INNER_TOWER_HP = Math.round(TAM_LO_OUTER_TOWER_HP * 1.3); // 8060
export const TAM_LO_NEXUS_HP = TAM_LO_OUTER_TOWER_HP * 2; // 12400

/**
 * Minion damage multipliers vs structures:
 * - Regular (melee/ranged) x1.85 -> melee = 44, ranged = 35 vs structures:
 *   An undefended wave (3 melee + 2 ranged) deals 14.85% (~15%) of 6200 outer tower HP (921 dmg) before wiping.
 * - Siege x4.0 -> siege = 144 vs structures (strong siege push from wave 7 onward).
 */
export const TAM_LO_MINION_STRUCT_DMG_MULT = 1.85;
export const TAM_LO_SIEGE_STRUCT_DMG_MULT = 4.0;
