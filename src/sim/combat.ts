import { hypot2 } from './hypot';
import {
  findBoss,
  handleBossDeath,
  isBossActive,
  isBossActor,
  recordBossDamaged,
} from './boss';
import {
  applyDamageToStructure,
  clearTamLoReferencesToTarget,
  findMinion,
  findMonster,
  findStructure,
  isMinionActive,
  isMinionActor,
  isMonsterActive,
  isMonsterActor,
  isStructureActive,
  isStructureActor,
  isStructureInvulnerable,
  recordTamLoHeroAggro,
  tamLoRespawnTicks,
  tamLoStructureDmgMult,
} from './tamLo/tamLo';
import {
  isTamLoBodyClearAt,
  isTamLoSightClear,
  nearestTamLoWalkablePoint,
  tamLoNextWaypoint,
  traceTamLoProjectile,
} from './tamLo/nav';
import {
  awardTamLoKillXp,
  awardTamLoMinionXp,
  collectTamLoAssists,
  recordTamLoAssistEvents,
  recordTamLoSupport,
  tamLoLevelDamageMult,
  tamLoLevelDefenseMult,
  tamLoUltDamage,
} from './tamLo/levels';
import { awardTamLoKillGold, awardTamLoMinionGold } from './tamLo/economy';
import {
  ITEM_AURA_SKILL_HEAL,
  ITEM_CRIT_CHANCE,
  ITEM_CRIT_MULT,
  ITEM_HEAL_CUT_TICKS,
  ITEM_KEP_BONUS,
  ITEM_LEECH_HERO,
  ITEM_LEECH_MINION,
  ITEM_MELEE_RANGE,
  ITEM_ARMOR_BREAK_MAX,
  ITEM_ARMOR_BREAK_TICKS,
  ITEM_ARMOR_BREAK_PCT,
  ITEM_PHU_CD_TICKS,
  ITEM_PHU_HP_FRAC,
  ITEM_PHU_SHIELD_PCT,
  ITEM_PHU_SHIELD_TICKS,
  ITEM_SIEGE_BONUS,
  ITEM_THORNS_PCT,
  ITEM_VENOM_ICD_TICKS,
  ITEM_VENOM_PCT,
  ITEM_VENOM_TICKS,
  clearTamLoItemTimers,
  hasTamLoItem,
  tamLoCcTicks,
  tamLoHealAmount,
  tamLoItemCooldown,
  tamLoItemDamageMult,
  tamLoItemDefenseMult,
  tamLoItemEvade,
  tamLoItemSpeedMult,
} from './tamLo/items';
import {
  clearTamLoSubSkillTimersOnDeath,
  isSubSkillTeleportBusy,
  isSubSkillTeleportFlying,
  tamLoSubSkillDamageMult,
} from './tamLo/subSkills';
import {
  getTamLoBushIndex,
  isActorVisibleToTeam,
  isActorVisibleWithoutStealth,
  isStealthedFrom,
  isTargetVisibleToFighter,
  refreshTamLoActorVisibilityForTeam,
  revealActorToTeam,
} from './tamLo/vision';
import {
  TAM_LO_WARD_RADIUS,
  canTamLoHeroTargetWard,
  findTamLoWardByTargetId,
  hitTamLoWard,
  isTamLoWardTargetId,
  isTamLoWardVisibleToTeam,
  tamLoWardTargetId,
} from './tamLo/wards';
import { applyDamageToMonster, applyTamLoRedBuffOnHit, isMonsterInvulnerable, tamLoMinionTakenDamage } from './tamLo/jungleStep';
import {
  AN_SAT_BURST_PER_MARK,
  AN_SAT_MAX,
  AN_SAT_TICKS,
  BAO_DOC_V2_VULN_MULT,
  CAM_DUOC_TICKS,
  TAM_LO_CAM_DUOC_TICKS,
  TAM_LO_PHA_KHI_TICKS,
  CHAY_MAU_BASE,
  CHAY_MAU_INTERVAL,
  CHAY_MAU_PER_LV,
  CHAY_MAU_PER_MARK,
  CHAY_MAU_TICKS,
  CHIEN_HON_DEALT_MULT,
  CHIEN_HON_RADIUS,
  CHIEN_HON_TAKEN_MULT,
  CHIEN_HON_TICKS,
  GIAI_DOC_HEAL_PER_LV,
  GIAI_DOC_HEAL_V2,
  HOI_XUAN_REGEN_PER_SEC_V2,
  NO_TAM_DEALT_MULT,
  NO_TAM_MAX_ALLIES,
  NO_TAM_RADIUS,
  NO_TAM_TAKEN_MULT,
  NO_TAM_TICKS,
  PHA_KHI_TICKS,
  PHA_THE_TICKS,
  PHA_THE_VULN_MULT,
  SKILL_BASE_DAMAGE_V2,
  TU_KIEM_CAP,
  TU_KIEM_MAX,
  TU_KIEM_STORE_RATIO,
  TU_KIEM_TICKS,
  TU_LUC_DMG_MULT,
  effectiveRange,
  getCharacter,
  hoiXuanBonusOf,
  maxShieldOf,
  rageShieldBurstOf,
} from './characters';
import {
  BOSS_BUFF_DEF_MULT,
  BOSS_BUFF_DMG_MULT,
  BOSS_BUFF_MAX_HP,
  RAGE_DAMAGE_DEALT_MULT,
  RAGE_DAMAGE_TAKEN_MULT,
  RAGE_DURATION_TICKS,
  modeTicks,
  ticksPerShownSecond,
  rageHitThresholdOf,
  TLC_FIGHTER_RADIUS,
  TLC_RESPAWN_DEAD_TICKS,
  TLC_TIER_DMG_MULT,
  TLC_TIER_HP_MULT,
  TLC_TIER_POINTS,
  TOC_KICH_MAX_GAP_TICKS,
  TOC_KICH_MIN_DURATION_TICKS,
  tlcRespawnHiddenTicks,
} from './config';
import {
  bossExtraRadius,
  clampToArena,
  clearV2Effects,
  clampToArenaBounds,
  distanceBetween,
  facingToward,
  findAnyCombatTarget,
  findFighter,
  findNearestEnemy,
  getArenaBounds,
  getTlcRespawnPoint,
  isActorActive,
  isFighterActive,
  resolveSegmentInArena,
  stepTowards,
  stepTowardsInBounds,
} from './entity';
import {
  BAO_KICH_BONUS,
  NGU_TINH_MAX_TARGETS,
  NGU_TINH_RADIUS,
  NHAT_DIEM_BONUS,
  SPEAR_FLIGHT_TICKS,
  getForcedProcs,
  scaledProcChance,
  rollProcs,
} from './procs';
import { nextRandom } from './rng';
import {
  ARROW_SPREAD_CHANCE,
  ARROW_SPREAD_DMG_MULT,
  ARROW_SPREAD_MAX_TARGETS,
  ARROW_SPREAD_MIN_LEVEL,
  BACH_PHONG_F1_BASE_DAMAGE,
  BACH_PHONG_F2_BASE_DAMAGE,
  BACH_PHONG_F2_SELF_COST,
  BACH_PHONG_F2_SELF_THRESHOLD,
  COT_TRAN_MIN_HP,
  COT_TRAN_PULSE_INTERVAL_TICKS,
  COT_TRAN_REMNANT_TICKS,
  COT_TRAN_TOGGLE_CD_TICKS,
  BIG_ARROW_LENGTH_M,
  BIG_ARROW_PROFILE,
  BIG_ARROW_TIP_OFFSET_X,
  CUONG_KHI_SPEED_MULT,
  CUONG_KHI_TAKEN_MULT,
  LONG_QUYEN_DMG_MULT,
  TAM_LO_BACH_PHONG_LOST_HP_HERO,
  TAM_LO_BACH_PHONG_LOST_HP_MINION,
  THIEN_MA_PER_LEVEL_BONUS,
  bigArrowScaleAtAge,
  hoiXuanLingerTicksOf,
  hoiXuanRadiusOf,
  kinhCongSpeedMultOf,
  rootTicksOf,
  thienMaDamageOf,
  BACH_PHONG_SELF_CUT_PROC,
  BACH_PHONG_UNDYING_PROC,
  BAO_DOC_MAX_TARGETS,
  BAO_DOC_SKILL,
  CHUONG_COMBO_BONUS,
  CHUONG_DODGE_REDUCE_COMBO,
  CHUONG_DODGE_MULT_BY_COMBO,
  COMBO_EXPIRE_TICKS,
  COMBO_MAX,
  DAO_PHAP_SPLASH_KEP_MAX_TARGETS,
  DAO_PHAP_SPLASH_MULT,
  DAO_PHAP_SPLASH_PROC,
  DAO_PHAP_SPLASH_RADIUS,
  DOC_TAN_CHARGE_TICKS,
  DOC_TAN_MAX,
  DOC_TAN_MAX_GAP_TICKS,
  DOC_TAN_PER_KILL,
  HOI_XUAN_CHARGE_TICKS,
  HOI_XUAN_DEF_MULT,
  HOI_XUAN_DMG_MULT,
  HOI_XUAN_MAX_TARGETS,
  LIEN_TIEN_SKILL,
  NHIET_DAN_MAX,
  TAM_LO_NHIET_DAN_DECAY_TICKS,
  TAM_LO_NHIET_DAN_MAIN_CHANCE,
  TAM_LO_NHIET_DAN_SPLASH_CHANCE,
  QUYEN_LIEN_BONUS,
  QUYEN_LIEN_BONUS_VS_WEAK_BOT,
  QUYEN_LIEN_DAMAGE,
  NINJA_STORED_TICKS,
  SUY_NHUOC_DMG_MULT,
  SUY_NHUOC_VULN_MULT,
  TANG_HINH_SPEED_MULT,
  NHAT_KICH_SKILL,
  NHAT_KICH_TOC_KICH_SKILL,
  THIEN_KIEM_DMG_MAX,
  THIEN_KIEM_DMG_MIN,
  THIEN_KIEM_DROP_TICKS,
  THIEN_KIEM_DURATION,
  THIEN_KIEM_RANGE,
  THIEN_KIEM_SKILL,
  THIEN_LOI_CHARGE_TICKS,
  THIEN_LOI_MAX_PER_HERO,
  THIEN_LOI_SKILL,
  THIEN_LOI_SLOW_TICKS,
  THIEN_LOI_TOTAL_MAX,
  THIEN_LOI_TOTAL_MIN,
  XUYEN_VAN_TIEN_DMG_MAX,
  XUYEN_VAN_TIEN_DMG_MIN,
  XUYEN_VAN_TIEN_MIN_AIM_DIST,
  XUYEN_VAN_TIEN_SPEED_MULT,
  getSkillFor,
  isTocKichBoosted,
  kepWindowOf,
  skillBaseTotal,
  skillTiming,
} from './skills';
import { quantizeWardCoord } from './tamLo/wards';
import type {
  ActiveCast,
  AnyCombatTarget,
  BalanceId,
  BigArrowState,
  BossState,
  FighterState,
  FighterTier,
  MinionState,
  PendingHit,
  SimEvent,
  SkillDef,
  SkillEffect,
  TamLoWardState,
  TeamId,
  World,
} from './types';

const RANGE_EPSILON = 1e-9;

/** True when arena gates are open (always true in loiDai; false during tlcWait). */
export function isGateOpen(world: World): boolean {
  if (world.phase === 'tlcWait') return false;
  if (world.config.arenaBounds) return world.config.arenaBounds.gateOpen;
  return true;
}

function stepFighterToward(
  world: World,
  fighter: FighterState,
  targetX: number,
  targetZ: number,
  stepDist: number,
): boolean {
  const extraStructures = world.structures.length > 0 ? world.structures : undefined;
  if (world.config.mode === 'loiDai' && !world.config.arenaBounds) {
    return stepTowards(
      fighter,
      targetX,
      targetZ,
      stepDist,
      world.config.arenaHalfSize,
      world.config.obstacles,
      extraStructures,
    );
  }
  const bounds = getArenaBounds(world.config, isGateOpen(world));
  if (world.config.mode === 'tamLo') {
    const goal = isTamLoBodyClearAt(targetX, targetZ)
      ? { x: targetX, z: targetZ }
      : nearestTamLoWalkablePoint(targetX, targetZ);
    const wp = tamLoNextWaypoint(fighter.x, fighter.z, goal.x, goal.z);
    const reachedWp = stepTowardsInBounds(
      fighter,
      wp.x,
      wp.z,
      stepDist,
      bounds,
      world.config.obstacles,
      extraStructures,
      true,
    );
    // Only report arrival when stepping directly toward the snapped final goal (not an intermediate waypoint).
    const onFinalLeg = hypot2(wp.x - goal.x, wp.z - goal.z) <= 1e-4;
    return onFinalLeg && reachedWp;
  }
  return stepTowardsInBounds(
    fighter,
    targetX,
    targetZ,
    stepDist,
    bounds,
    world.config.obstacles,
    extraStructures,
  );
}

/** Cancel active Tam Lộ Recall channel if running. */
export function cancelRecall(world: World, fighter: FighterState, events: SimEvent[]): void {
  if (fighter.recallTicks > 0) {
    fighter.recallTicks = 0;
    events.push({ type: 'cancel', tick: world.tick, actor: fighter.id, skillId: 'recall' });
  }
}

/** 16am Bất Động Ngoa: crowd-control duration of a fighter victim -30% (bosses/minions/others unchanged). */
function ccTicksFor(victim: AnyCombatTarget, ticks: number): number {
  return 'inv' in victim ? tamLoCcTicks(victim, ticks) : ticks;
}

/** 13h: auto-drink is limited only by the shared potion cooldown (8 per second). Kept for compatibility. */
export const AUTO_POTION_MIN_TICKS = 0;

/**
 * Potion cooldown alternates base and base+1 ticks by tick parity, so the default base of 7 gives
 * exactly 8 drinks per 60 ticks when drinking continuously.
 */
function potionCooldown(world: World): number {
  return world.config.potionCooldownTicks + (world.tick & 1);
}

/** Auto-drink HP potions per second: easy bots 2, normal bots 4, everyone else 7 (manual stays 8/s). */
const AUTO_POTION_PER_SEC: Readonly<Record<FighterTier, number>> = { human: 7, superHard: 7, hard: 7, normal: 4, easy: 2 };

/** Ticks until the next slot of an `perSec` grid aligned to world ticks (exactly perSec drinks per 60 ticks). */
function gridPotionCooldown(tick: number, perSec: number): number {
  // Next grid point (ceil(k*60/perSec)) at least the floor gap away (8 ticks at 7/s): exact rate on-grid,
  // and an off-grid (manual) drink can't let the next auto-drink come too soon.
  const earliest = tick + Math.floor(60 / perSec);
  const k = Math.floor(((earliest - 1) * perSec) / 60) + 1; // smallest k with ceil(k*60/perSec) >= earliest
  return Math.ceil((k * 60) / perSec) - tick;
}

/** HP potion cooldown after a drink: easy/normal bots are capped at their rate for manual drinks too. */
function hpPotionCooldown(world: World, fighter: FighterState, auto: boolean): number {
  const perSec = AUTO_POTION_PER_SEC[fighter.tier] ?? 7;
  if (auto || fighter.tier === 'easy' || fighter.tier === 'normal') return gridPotionCooldown(world.tick, perSec);
  return potionCooldown(world);
}

/** Advance Thế Lực Chiến death -> 240 dead -> 240 (human) / 480 (bot) hidden at rally X -> full respawn cycle. */
export function tickTlcRespawn(world: World, fighter: FighterState, events: SimEvent[]): void {
  if (world.config.mode !== 'theLucChien' || fighter.respawnTicks <= 0) {
    return;
  }
  fighter.respawnTicks -= 1;
  const hiddenTicks = tlcRespawnHiddenTicks(fighter.tier);
  if (fighter.respawnTicks <= hiddenTicks && fighter.respawnTicks > 0 && fighter.state === 'dead') {
    fighter.state = 'respawnHidden';
    clearTocKich(fighter, world.tick, events);
    clearTocKichOnTargetUnavailable(world, fighter.id, events);
    const pt = getTlcRespawnPoint(fighter.teamId);
    fighter.x = pt.x;
    fighter.z = pt.z;
    fighter.facing = pt.facing;
    events.push({ type: 'respawnHidden', tick: world.tick, actor: fighter.id });
  } else if (fighter.respawnTicks === 0 && fighter.state === 'respawnHidden') {
    if (fighter.poisonTicks > 0) {
      fighter.maxHp += POISON_CUT;
      fighter.poisonTicks = 0;
    }
    if (fighter.suyNhuocTicks > 0) {
      fighter.maxHp += fighter.suyNhuocHpCut;
      fighter.suyNhuocTicks = 0;
      fighter.suyNhuocHpCut = 0;
    }
    if (fighter.hoiXuanTicks > 0) {
      fighter.maxHp = Math.max(1, fighter.maxHp - hoiXuanBonusOf(world.config.balance));
      fighter.hoiXuanTicks = 0;
    }
    fighter.hoiXuanZoneTicks = 0;
    fighter.kinhCongTicks = 0;
    delete fighter.cooldowns.kinhCong; // 16f: TLC respawn makes Kinh Công ready again
    // 90a: docTan / docTanTicks persist across TLC death/respawn.
    fighter.docTanGapTicks = 0;
    fighter.docTanLastTargetId = null;
    fighter.tangHinhTicks = 0;
    fighter.clickLockId = null;
    fighter.cuongKhiAmount = 0;
    fighter.cuongKhiTicks = 0;
    if (fighter.longQuyenHpBonus > 0) {
      fighter.maxHp = Math.max(1, fighter.maxHp - fighter.longQuyenHpBonus);
    }
    fighter.longQuyenTicks = 0;
    fighter.longQuyenHpBonus = 0;
    fighter.queuedAim = null;
    if (fighter.bossBuffTicks > 0) {
      fighter.maxHp = Math.max(1, fighter.maxHp - BOSS_BUFF_MAX_HP);
      fighter.bossBuffTicks = 0;
    }
    fighter.rootTicks = 0;
    fighter.storedBonus = 0;
    fighter.storedBonusTicks = 0;
    fighter.dodgeBuff = 0;
    fighter.combo = 0;
    fighter.comboTicks = 0;
    fighter.hitReactTicks = 0;
    clearTocKich(fighter);
    // TLC 14e: Nộ count & timer persist across death/respawn (ticked down cleanly by tickFighterTimers)
    fighter.hp = fighter.maxHp;
    fighter.mp = fighter.maxMp;
    fighter.shield = maxShieldOf(world.config, fighter.characterId, fighter.tier); // 16r: respawn = full shield
    fighter.uatKhi = 0;
    clearV2Effects(fighter);
    fighter.hpPotions = world.config.hpPotionsPerRound;
    fighter.mpPotions = world.config.mpPotionsPerRound;
    fighter.hpPotionCd = 0;
    fighter.mpPotionCd = 0;
    fighter.autoPotionCd = 0;
    fighter.state = 'idle';
    const pt = getTlcRespawnPoint(fighter.teamId);
    fighter.x = pt.x;
    fighter.z = pt.z;
    fighter.facing = pt.facing;
    events.push({ type: 'respawn', tick: world.tick, actor: fighter.id });
  }
}

/** Clear Ninja Tốc Kích state and emit `tocKichEnd` when active. */
export function clearTocKich(fighter: FighterState, tick = 0, events?: SimEvent[]): void {
  if (fighter.tocKichActive && events) {
    events.push({ type: 'tocKichEnd', tick, actor: fighter.id });
  }
  fighter.tocKichTargetId = null;
  fighter.tocKichElapsedTicks = 0;
  fighter.tocKichGapTicks = 0;
  fighter.tocKichActive = false;
}

/** Clear Tốc Kích for any Ninja tracking `targetId` (e.g. when target dies or goes respawnHidden). */
export function clearTocKichOnTargetUnavailable(world: World, targetId: number, events: SimEvent[]): void {
  for (const fighter of world.fighters) {
    if (fighter.tocKichTargetId === targetId) {
      clearTocKich(fighter, world.tick, events);
    }
  }
}

/** Sync Tốc Kích target validity before timer ticks (handles external/hidden transitions). */
export function syncTocKichTargets(world: World, events: SimEvent[]): void {
  for (const fighter of world.fighters) {
    if (fighter.tocKichTargetId === null) continue;
    if (!isFighterActive(fighter)) {
      clearTocKich(fighter, world.tick, events);
      continue;
    }
    const target = findAnyCombatTarget(world, fighter.tocKichTargetId);
    if (!target || !isActorActive(target)) {
      clearTocKich(fighter, world.tick, events);
    }
  }
}

/**
 * Record a Ninja strike (including evaded strikes so dodge RNG doesn't punish continuous target pressure).
 * Starts a fresh streak on a new opponent, refreshes the <=90-tick gap on the same opponent,
 * and activates Tốc Kích once continuous streak ticks strictly exceed 360 (>6s).
 */
function recordNinjaTocKichStrike(
  world: World,
  attacker: FighterState | undefined,
  target: AnyCombatTarget,
  events: SimEvent[],
): void {
  if (
    !attacker ||
    !isFighterActive(attacker) ||
    !isActorActive(target) ||
    attacker.id === target.id ||
    attacker.teamId === target.teamId ||
    getCharacter(attacker.characterId).id !== 'ninja'
  ) {
    return;
  }
  if (attacker.tocKichTargetId !== target.id) {
    clearTocKich(attacker, world.tick, events);
    attacker.tocKichTargetId = target.id;
    attacker.tocKichElapsedTicks = 0;
    attacker.tocKichGapTicks = 0;
    attacker.tocKichActive = false;
    return;
  }
  attacker.tocKichGapTicks = 0;
  if (!attacker.tocKichActive && attacker.tocKichElapsedTicks > modeTicks(world.config.mode, TOC_KICH_MIN_DURATION_TICKS)) {
    attacker.tocKichActive = true;
    events.push({ type: 'tocKichStart', tick: world.tick, actor: attacker.id, targetId: target.id });
  }
}

/** 16p Bách Phong: HP is looked at over 0.5s before the F1/F2 cast starts and 0.5s after it starts. */
export const BACH_PHONG_LOW_HP_TICKS = 30;

/** 16p: keep the last 30 ticks of Bách Phong HP as a rising min-queue (front = lowest). */
export function trackBachPhongHp(world: World, fighter: FighterState): void {
  if (fighter.characterId !== 'bachPhong') return;
  const q = fighter.bpHpHist;
  if (fighter.hp <= 0) {
    if (q.length > 0) fighter.bpHpHist = [];
    return;
  }
  while (q.length > 0 && q[q.length - 1]! >= fighter.hp) q.length -= 2;
  q.push(world.tick, fighter.hp);
  const oldest = world.tick - BACH_PHONG_LOW_HP_TICKS + 1;
  let drop = 0;
  while (drop < q.length && q[drop]! < oldest) drop += 2;
  if (drop > 0) q.splice(0, drop);
}

/**
 * 16s v2 per-tick effects that need the world: Chảy Máu (damage every 60 ticks, credited to its source, through the normal death
 * check but without being-hit reactions) and the Hồi Xuân Trận buff regeneration (25 HP per second, not blocked by Cấm Dược).
 */
export function tickV2Effects(world: World, events: SimEvent[]): void {
  if (world.config.balance !== 'v2') return;
  for (const f of world.fighters) {
    if (!isFighterActive(f)) continue;
    if (f.hoiXuanTicks > 0 && f.hp < f.maxHp) {
      const n = world.tick;
      const perSec = ticksPerShownSecond(world.config.mode);
      const heal = Math.floor((HOI_XUAN_REGEN_PER_SEC_V2 * (n + 1)) / perSec) - Math.floor((HOI_XUAN_REGEN_PER_SEC_V2 * n) / perSec);
      if (heal > 0) f.hp = Math.min(f.maxHp, f.hp + tamLoHealAmount(f, heal));
    }
    if (f.bleedTicks > 0) {
      f.bleedTicks -= 1;
      const dps = f.bleedDps;
      const src = f.bleedSrc;
      if (f.bleedTicks === 0) {
        f.bleedDps = 0;
        f.bleedSrc = 0;
      }
      if (f.bleedTicks % modeTicks(world.config.mode, CHAY_MAU_INTERVAL) === 0 && dps > 0) {
        applyDamageAndCheckDeath(world, f, src, dps, events, true);
        events.push({
          type: 'hit',
          tick: world.tick,
          actor: src,
          targetId: f.id,
          skillId: 'chayMau',
          dmg: dps,
          evaded: false,
          hitIndex: 0,
          multiplier: 1,
          proc: 'chayMau',
        });
      }
    }
  }
}

/** Decrement active cooldowns and visual hit-reaction timers by 1 tick. */
export function tickFighterTimers(
  fighter: FighterState,
  tick = 0,
  events?: SimEvent[],
  cfg?: { readonly balance?: BalanceId; readonly mode?: World['config']['mode'] },
): void {
  for (const key of Object.keys(fighter.cooldowns)) {
    const val = fighter.cooldowns[key];
    if (val === undefined || val <= 1) {
      delete fighter.cooldowns[key];
    } else {
      fighter.cooldowns[key] = val - 1;
    }
  }
  if (fighter.hpPotionCd > 0) {
    fighter.hpPotionCd -= 1;
  }
  if (fighter.mpPotionCd > 0) {
    fighter.mpPotionCd -= 1;
  }
  if (fighter.autoPotionCd > 0) {
    fighter.autoPotionCd -= 1;
  }
  if (fighter.hitReactTicks > 0) {
    fighter.hitReactTicks -= 1;
  }
  if (fighter.rootTicks > 0) fighter.rootTicks -= 1;
  if (fighter.kinhCongTicks > 0) fighter.kinhCongTicks -= 1;
  if (fighter.cuongKhiTicks > 0) {
    fighter.cuongKhiTicks -= 1;
    if (fighter.cuongKhiTicks === 0) {
      fighter.cuongKhiAmount = 0;
      events?.push({ type: 'cuongKhiEnd', tick, actor: fighter.id, reason: 'expire' });
    }
  }
  if (fighter.longQuyenTicks > 0) {
    fighter.longQuyenTicks -= 1;
    if (fighter.longQuyenTicks === 0) {
      if (fighter.longQuyenHpBonus > 0) {
        fighter.maxHp = Math.max(1, fighter.maxHp - fighter.longQuyenHpBonus);
        fighter.longQuyenHpBonus = 0;
        fighter.hp = Math.min(fighter.hp, fighter.maxHp);
      }
      events?.push({ type: 'longQuyenEnd', tick, actor: fighter.id, reason: 'expire' });
    }
  }
  // 16s v2 timed effects (always 0 in v1).
  if (fighter.camDuocTicks > 0) fighter.camDuocTicks -= 1;
  if (fighter.phaKhiTicks > 0) fighter.phaKhiTicks -= 1;
  if (fighter.phaTheTicks > 0) fighter.phaTheTicks -= 1;
  if (fighter.chienHonTicks > 0) fighter.chienHonTicks -= 1;
  if (fighter.noTamTicks > 0) fighter.noTamTicks -= 1;
  if (fighter.tuLucTicks > 0) fighter.tuLucTicks -= 1;
  if (fighter.tuKiemTicks > 0) {
    fighter.tuKiemTicks -= 1;
    if (fighter.tuKiemTicks === 0) {
      fighter.tuKiem = 0;
      fighter.tuKiemAmt = 0;
    }
  }
  if (fighter.anSatTicks > 0) {
    fighter.anSatTicks -= 1;
    if (fighter.anSatTicks === 0) fighter.anSat = 0;
  }
  if (fighter.poisonTicks > 0) {
    fighter.poisonTicks -= 1;
    if (fighter.poisonTicks === 0) fighter.maxHp += POISON_CUT;
  }
  if (fighter.suyNhuocTicks > 0) {
    fighter.suyNhuocTicks -= 1;
    if (fighter.suyNhuocTicks === 0 && fighter.suyNhuocHpCut > 0) {
      fighter.maxHp += fighter.suyNhuocHpCut;
      fighter.suyNhuocHpCut = 0;
    }
  }
  if (fighter.hoiXuanTicks > 0) {
    fighter.hoiXuanTicks -= 1;
    if (fighter.hoiXuanTicks === 0) {
      fighter.maxHp = Math.max(1, fighter.maxHp - hoiXuanBonusOf(cfg?.balance));
      fighter.hp = Math.min(fighter.hp, fighter.maxHp);
    }
  }
  if (fighter.bossBuffTicks > 0) {
    fighter.bossBuffTicks -= 1;
    if (fighter.bossBuffTicks === 0) {
      fighter.maxHp = Math.max(1, fighter.maxHp - BOSS_BUFF_MAX_HP);
      fighter.hp = Math.min(fighter.hp, fighter.maxHp);
    }
  }
  if (fighter.storedBonusTicks > 0) {
    fighter.storedBonusTicks -= 1;
    if (fighter.storedBonusTicks === 0) fighter.storedBonus = 0;
  }
  if (fighter.comboTicks > 0) {
    fighter.comboTicks -= 1;
    if (fighter.comboTicks === 0) fighter.combo = 0;
  }
  if (cfg?.mode === 'tamLo') {
    if (fighter.nhietDan <= 0) {
      fighter.nhietDanDecayTicks = 0;
    } else if (fighter.nhietDanDecayTicks > 0) {
      fighter.nhietDanDecayTicks -= 1;
      if (fighter.nhietDanDecayTicks === 0) {
        fighter.nhietDan = Math.max(0, fighter.nhietDan - 1);
        events?.push({ type: 'nhietDan', tick, actor: fighter.id, count: fighter.nhietDan });
        if (fighter.nhietDan > 0) fighter.nhietDanDecayTicks = TAM_LO_NHIET_DAN_DECAY_TICKS;
      }
    } else {
      // Handle direct state setup where nhietDan > 0 without an active countdown.
      fighter.nhietDanDecayTicks = TAM_LO_NHIET_DAN_DECAY_TICKS - 1;
    }
  }
  // 16r v2 Khiên Khí: the shield refills 25/s of base time (x1.2 in Nộ) while the fighter is alive.
  if (cfg?.balance === 'v2' && fighter.hp > 0 && fighter.state !== 'dead' && fighter.state !== 'respawnHidden') {
    const sh = getCharacter(fighter.characterId, cfg.balance).shield;
    if (sh) {
      const max = maxShieldOf(cfg, fighter.characterId, fighter.tier, fighter.rageTicks > 0);
      if (fighter.shield < max) {
        const perTick = (sh.regenPerSec * (fighter.rageTicks > 0 ? sh.rageRegenMult : 1)) / ticksPerShownSecond(cfg.mode);
        fighter.shield = Math.min(max, fighter.shield + perTick);
      }
    }
  }
  if (fighter.rageTicks > 0) {
    fighter.rageTicks -= 1;
    if (fighter.rageTicks === 0 && events) {
      events.push({ type: 'rageEnd', tick, actor: fighter.id });
    }
    // 16s: the raised Nộ shield cap falls back to the normal cap (current shield is clamped) when Nộ ends.
    if (fighter.rageTicks === 0 && cfg?.balance === 'v2' && fighter.shield > 0) {
      const base = maxShieldOf(cfg, fighter.characterId, fighter.tier);
      if (fighter.shield > base) fighter.shield = base;
    }
  }
  if (fighter.tocKichTargetId !== null) {
    if (!isFighterActive(fighter)) {
      clearTocKich(fighter, tick, events);
    } else {
      fighter.tocKichElapsedTicks += 1;
      fighter.tocKichGapTicks += 1;
      if (fighter.tocKichGapTicks > TOC_KICH_MAX_GAP_TICKS) {
        clearTocKich(fighter, tick, events);
      }
    }
  }
}

/** maxHp removed by Bạo Độc while `poisonTicks > 0`. */
/** Extra base damage per damaging cast against a poisoned (Bạo Độc) target. */
export const POISON_BASE_BONUS = 100;

export const POISON_CUT = (BAO_DOC_SKILL.effect as { maxHpCut: number }).maxHpCut;

/** Roll the target's dodge passive once (any mode), with optional chance override. Returns false when it has none. */
function rollDodge(world: World, target: FighterState, chanceMult?: number): boolean {
  const d = getCharacter(target.characterId, world.config.balance, world.config.mode).dodge;
  if (!d || target.phaKhiTicks > 0) return false; // 16s Phá Khí: no dodge of any kind
  // 16k: chanceMult scales the target's usual (rage/tier-adjusted) dodge chance, e.g. Quyền sư F3 at combo 3..5.
  // 16am: Bùa Hộ Thân / Hộ Mệnh Phù evade is added to a character's own dodge chance.
  const chance = scaledProcChance(d.chance, target, 'avoid') * (chanceMult ?? 1) + tamLoItemEvade(world, target);
  const roll = nextRandom(world.rngState);
  world.rngState = roll.nextState;
  return roll.value < chance;
}

/** Roll the target's Phản đòn passive once. Returns false when target has no reflect passive. */
function rollReflect(world: World, target: FighterState): boolean {
  const r = getCharacter(target.characterId, world.config.balance, world.config.mode).reflect;
  if (!r || target.phaKhiTicks > 0) return false; // 16s Phá Khí: no Phản đòn
  const chance = scaledProcChance(r.chance, target, 'avoid');
  const roll = nextRandom(world.rngState);
  world.rngState = roll.nextState;
  return roll.value < chance;
}

function applyPoisonEffect(
  victim: AnyCombatTarget,
  effect: { readonly maxHpCut: number; readonly durationTicks: number },
): void {
  if (victim.poisonTicks === 0) {
    victim.maxHp = Math.max(1, victim.maxHp - effect.maxHpCut);
    victim.hp = Math.min(victim.hp, victim.maxHp);
  }
  victim.poisonTicks = ccTicksFor(victim, effect.durationTicks);
  if ('cotTranOn' in victim && victim.cotTranOn && victim.hp > 0 && victim.hp < COT_TRAN_MIN_HP) {
    victim.cotTranOn = false;
    victim.cotTranPulseCd = 0;
    victim.cotTranDrainPhase = 0;
  }
}

/** Task 33a: AoE / splash hit on visible enemy wards within `radius` (each hit removes 1 ward HP and emits a `hit` event). */
function hitVisibleEnemyWardsInRadius(
  world: World,
  attacker: FighterState,
  radius: number,
  skillId: string,
  events: SimEvent[],
  hitIndex = 0,
  proc?: string,
): void {
  const wards = world.tamLo?.wards;
  if (!wards || wards.length === 0) return;
  const targets = wards
    .filter(
      (w) =>
        w.hp > 0 &&
        w.teamId !== attacker.teamId &&
        isTamLoWardVisibleToTeam(world, w, attacker.teamId) &&
        distanceBetween(attacker, w) <= radius + TAM_LO_WARD_RADIUS + RANGE_EPSILON,
    )
    .sort((a, b) => a.id - b.id);
  for (const w of targets) {
    events.push({
      type: 'hit',
      tick: world.tick,
      actor: attacker.id,
      targetId: tamLoWardTargetId(w),
      skillId,
      dmg: 1,
      evaded: false,
      hitIndex,
      multiplier: 1,
      ...(proc ? { proc } : {}),
    });
    hitTamLoWard(world, attacker, w, events);
  }
}

/**
 * 90a: End F4 Tàng Hình stealth immediately (no cooldown refund), clear any click-locks onto this fighter,
 * refresh Tam Lộ visibility immediately, and emit `tangHinhEnd`.
 */
export function breakStealth(
  world: World,
  fighter: FighterState,
  reason: 'expire' | 'damage' | 'action' | 'death',
  events: SimEvent[],
): void {
  if (fighter.tangHinhTicks <= 0) return;
  fighter.tangHinhTicks = 0;
  for (const other of world.fighters) {
    if (other.clickLockId === fighter.id) other.clickLockId = null;
  }
  if (world.config.mode === 'tamLo') {
    refreshTamLoActorVisibilityForTeam(world, fighter, fighter.teamId === 0 ? 1 : 0);
  }
  events.push({ type: 'tangHinhEnd', tick: world.tick, actor: fighter.id, reason });
}

/**
 * 90a: Drop ninja's own target/auto-attack (keeping movement running), drop every enemy unit's lock onto ninja
 * (cancelling pre-commit targeted windups while leaving committed hits / flying projectiles untouched),
 * and immediately hide ninja in `visibleMask`.
 */
function onEnterStealth(world: World, fighter: FighterState, events: SimEvent[]): void {
  fighter.targetId = null;
  fighter.autoAttack = false;
  fighter.queuedSkillId = null;
  if (fighter.state === 'chase') {
    fighter.chaseSkillId = null;
    fighter.state = 'idle';
  }
  if (fighter.cast !== null) {
    fighter.cast = null;
    if (fighter.state === 'startup' || fighter.state === 'recovery') {
      fighter.state = fighter.moveTarget ? 'move' : 'idle';
    }
  }
  for (const other of world.fighters) {
    if (other.teamId === fighter.teamId) continue;
    if (other.clickLockId === fighter.id) other.clickLockId = null;
    if (other.targetId === fighter.id) {
      other.targetId = null;
      other.autoAttack = false;
      other.queuedSkillId = null;
      if (other.state === 'chase') {
        other.chaseSkillId = null;
        other.state = 'idle';
      }
    }
    if (other.cast !== null && other.cast.targetId === fighter.id && !other.cast.committed) {
      const otherSk = getSkillFor(other, other.cast.skillId, other.cast.targetId, Boolean(other.cast.tocKich), world.config.mode);
      if (!otherSk?.selfAoE && otherSk?.effect?.type !== 'poison') {
        events.push({ type: 'cancel', tick: world.tick, actor: other.id, skillId: other.cast.skillId });
        other.cast = null;
        if (other.state === 'startup' || other.state === 'recovery') {
          other.state = other.moveTarget ? 'move' : 'idle';
        }
      }
    }
  }
  for (const m of world.minions) {
    if (m.teamId !== fighter.teamId && m.targetId === fighter.id) m.targetId = null;
  }
  for (const s of world.structures) {
    if (s.teamId !== fighter.teamId && s.targetId === fighter.id) {
      s.targetId = null;
      s.heatStacks = 0;
    }
  }
  for (const b of world.bosses) {
    if (b.teamId !== fighter.teamId && b.targetId === fighter.id) b.targetId = null;
  }
  const monsters = world.tamLo?.monsters;
  if (monsters) {
    for (const mon of monsters) {
      if (mon.targetId === fighter.id) mon.targetId = null;
    }
  }
  if (world.config.mode === 'tamLo') {
    fighter.visibleMask = 1 << fighter.teamId;
  }
}

function startStealth(world: World, fighter: FighterState, skill: SkillDef, durationTicks: number, events: SimEvent[]): void {
  fighter.tangHinhTicks = durationTicks;
  fighter.mp -= skill.mpCost;
  fighter.cooldowns[skill.id] = tamLoItemCooldown(world, fighter, skill.cooldown);
  events.push({ type: 'tangHinhStart', tick: world.tick, actor: fighter.id, durationTicks });
  onEnterStealth(world, fighter, events);
}

/** 90a: Advance F4 Tàng Hình remaining ticks and emit `tangHinhEnd{reason:'expire'}` on exact expiry. */
export function tickStealthTimer(world: World, fighter: FighterState, events: SimEvent[]): void {
  if (fighter.tangHinhTicks <= 0) return;
  if (fighter.tangHinhTicks === 1) {
    breakStealth(world, fighter, 'expire', events);
  } else {
    fighter.tangHinhTicks -= 1;
  }
}

function grantDocTan(
  world: World,
  fighter: FighterState,
  amount: number,
  reason: 'attack' | 'kill',
  events: SimEvent[],
): void {
  if (fighter.characterId !== 'ninja' || fighter.docTan >= DOC_TAN_MAX || amount <= 0) return;
  const next = Math.min(DOC_TAN_MAX, fighter.docTan + amount);
  if (next === fighter.docTan) return;
  fighter.docTan = next;
  if (fighter.docTan >= DOC_TAN_MAX) {
    fighter.docTanTicks = 0;
    fighter.docTanGapTicks = 0;
    fighter.docTanLastTargetId = null;
  }
  events.push({ type: 'docTan', tick: world.tick, actor: fighter.id, count: fighter.docTan, reason });
}

function creditDocTanTicks(world: World, fighter: FighterState, delta: number, events: SimEvent[]): void {
  if (fighter.characterId !== 'ninja' || fighter.docTan >= DOC_TAN_MAX || delta <= 0) return;
  fighter.docTanTicks += delta;
  const charge = modeTicks(world.config.mode, DOC_TAN_CHARGE_TICKS);
  while (fighter.docTanTicks >= charge && fighter.docTan < DOC_TAN_MAX) {
    fighter.docTanTicks -= charge;
    fighter.docTan += 1;
    events.push({ type: 'docTan', tick: world.tick, actor: fighter.id, count: fighter.docTan, reason: 'attack' });
  }
  if (fighter.docTan >= DOC_TAN_MAX) {
    fighter.docTanTicks = 0;
    fighter.docTanGapTicks = 0;
    fighter.docTanLastTargetId = null;
  }
}

/**
 * 90a: Charge Ninja's Độc tán pellets while casting F1 `nhatKich` or `normal`. Short gaps (<=30 ticks) between
 * consecutive basic attacks on the same target are held in `docTanGapTicks` and credited when the next basic attack starts.
 * Stopping leaves `docTanTicks` unchanged (no decay and no free ticks).
 */
export function tickDocTan(world: World, fighter: FighterState, events: SimEvent[]): void {
  if (fighter.characterId !== 'ninja' || !isFighterActive(fighter)) return;
  if (fighter.docTan >= DOC_TAN_MAX) {
    fighter.docTanTicks = 0;
    fighter.docTanGapTicks = 0;
    fighter.docTanLastTargetId = null;
    return;
  }
  if (fighter.cast !== null && (fighter.cast.skillId === 'nhatKich' || fighter.cast.skillId === 'normal')) {
    fighter.docTanGapTicks = 0;
    fighter.docTanLastTargetId = fighter.cast.targetId;
    creditDocTanTicks(world, fighter, 1, events);
    return;
  }
  if (
    fighter.cast === null &&
    fighter.state !== 'move' &&
    fighter.docTanLastTargetId !== null &&
    fighter.targetId === fighter.docTanLastTargetId
  ) {
    if (fighter.docTanGapTicks < DOC_TAN_MAX_GAP_TICKS) {
      fighter.docTanGapTicks += 1;
    } else {
      fighter.docTanGapTicks = 0;
      fighter.docTanLastTargetId = null;
    }
    return;
  }
  fighter.docTanGapTicks = 0;
  fighter.docTanLastTargetId = null;
}

/** Bạo Độc AoE: poisons up to 6 alive enemies (heroes -> boss -> minions/monsters, nearest then id) within `effect.radius` at cast start, rolling Phản đòn per victim. Wards do not count toward the 6. */
function resolveBaoDoc(
  world: World,
  caster: FighterState,
  effect: { readonly maxHpCut: number; readonly durationTicks: number; readonly radius: number },
  events: SimEvent[],
): void {
  if (world.phase === 'tlcWait') return;
  const byDistThenId = (a: AnyCombatTarget, b: AnyCombatTarget): number => {
    const da = distanceBetween(caster, a);
    const db = distanceBetween(caster, b);
    return Math.abs(da - db) > RANGE_EPSILON ? da - db : a.id - b.id;
  };
  const heroVictims: AnyCombatTarget[] = world.fighters
    .filter(
      (f) =>
        f.id !== caster.id &&
        f.teamId !== caster.teamId &&
        isFighterActive(f) &&
        f.inv.invulnTicks === 0 &&
        distanceBetween(caster, f) <= effect.radius + RANGE_EPSILON,
    )
    .sort(byDistThenId);
  const bossVictims: AnyCombatTarget[] = [];
  for (const b of world.bosses) {
    if (
      b.teamId !== caster.teamId &&
      isBossActive(b) &&
      distanceBetween(caster, b) <= effect.radius + bossExtraRadius(b) + RANGE_EPSILON
    ) {
      bossVictims.push(b);
    }
  }
  bossVictims.sort(byDistThenId);
  const otherVictims: AnyCombatTarget[] = [];
  for (const m of world.minions) {
    if (
      m.teamId !== caster.teamId &&
      isMinionActive(m) &&
      distanceBetween(caster, m) <= effect.radius + RANGE_EPSILON
    ) {
      otherVictims.push(m);
    }
  }
  // 74: Bạo Độc also affects Tam Lộ jungle monsters in range.
  if (world.tamLo) {
    for (const mon of world.tamLo.monsters) {
      if (
        isMonsterActive(mon) &&
        !isMonsterInvulnerable(mon) &&
        distanceBetween(caster, mon) <= effect.radius + mon.radius + RANGE_EPSILON
      ) {
        otherVictims.push(mon);
      }
    }
  }
  otherVictims.sort(byDistThenId);
  const victims: AnyCombatTarget[] = [...heroVictims, ...bossVictims, ...otherVictims]
    .slice(0, BAO_DOC_MAX_TARGETS)
    .sort((a, b) => a.id - b.id);

  // 16s v2 Ấn Sát: casting Bạo Độc spends every mark (not while Phá Khí switched the passive off).
  const marks = world.config.balance === 'v2' && caster.phaKhiTicks === 0 ? caster.anSat : 0;
  if (marks > 0) {
    caster.anSat = 0;
    caster.anSatTicks = 0;
    events.push({ type: 'proc', tick: world.tick, actor: caster.id, procId: 'anSat', targetId: caster.id });
  }

  for (const victim of victims) {
    const victimIsFighter = !isBossActor(victim) && !isMinionActor(victim) && !isMonsterActor(victim) && !isStructureActor(victim);
    // 82: Applying a hostile debuff (Bạo Độc) to an enemy hero immediately triggers tower aggro.
    if (victimIsFighter) recordTamLoHeroAggro(world, caster, victim);
    if (victimIsFighter && rollReflect(world, victim)) {
      applyPoisonEffect(caster, effect);
      events.push({ type: 'status', tick: world.tick, actor: victim.id, targetId: caster.id, status: 'poison' });
      events.push({
        type: 'reflect',
        tick: world.tick,
        actor: victim.id,
        attackerId: caster.id,
        dmg: 0,
        reflectedStatus: 'poison',
      });
    } else {
      const preHp = victim.hp;
      applyPoisonEffect(victim, effect);
      events.push({ type: 'status', tick: world.tick, actor: caster.id, targetId: victim.id, status: 'poison' });
      if (victimIsFighter && victim.hp < preHp) {
        breakStealth(world, victim, 'damage', events);
      }
      if (marks > 0 || world.config.mode === 'tamLo') {
        const effMarks = Math.max(1, marks);
        const bleedDps = CHAY_MAU_BASE + CHAY_MAU_PER_MARK * effMarks + CHAY_MAU_PER_LV * Math.max(0, caster.level - 1);
        const burst = marks > 0 ? AN_SAT_BURST_PER_MARK * marks : 0;
        if (isBossActor(victim)) {
          if (burst > 0) applyDamageToBoss(world, victim, caster.id, burst, events);
        } else if (isMinionActor(victim)) {
          if (burst > 0) applyDamageToMinion(world, victim, caster.id, burst, events);
          if (isMinionActive(victim)) {
            victim.bleedTicks = modeTicks(world.config.mode, CHAY_MAU_TICKS);
            victim.bleedDps = bleedDps;
            victim.bleedSrc = caster.id;
          }
        } else if (isMonsterActor(victim)) {
          if (burst > 0) applyDamageToMonster(world, victim, caster.id, burst, events);
          if (isMonsterActive(victim)) {
            victim.bleedTicks = modeTicks(world.config.mode, CHAY_MAU_TICKS);
            victim.bleedDps = bleedDps;
            victim.bleedSrc = caster.id;
          }
        } else if (victimIsFighter && isFighterActive(victim)) {
          if (burst > 0) applyDamageAndCheckDeath(world, victim, caster.id, burst, events, true, false, true);
          if (isFighterActive(victim)) {
            victim.bleedTicks = modeTicks(world.config.mode, CHAY_MAU_TICKS);
            victim.bleedDps = bleedDps;
            victim.bleedSrc = caster.id;
            events.push({ type: 'proc', tick: world.tick, actor: caster.id, procId: 'chayMau', targetId: victim.id, dmg: burst });
            events.push({ type: 'status', tick: world.tick, actor: caster.id, targetId: victim.id, status: 'chayMau' });
          }
        }
      }
    }
  }
  hitVisibleEnemyWardsInRadius(world, caster, effect.radius, 'baoDoc', events);
}
function applyDodgeReward(
  world: World,
  target: FighterState,
  skillBaseDamage: number,
  events?: SimEvent[],
  /** 16s: incoming damage of the dodged hit (Tụ Kiếm stores 35% of it); defaults to the base damage. */
  incomingDamage?: number,
): void {
  const d = getCharacter(target.characterId, world.config.balance, world.config.mode).dodge;
  if (!d) return;
  if (d.procId !== undefined && events) {
    events.push({ type: 'proc', tick: world.tick, actor: target.id, procId: d.procId, targetId: target.id });
  }
  if (d.mode === 'hit') {
    const reward = d.reward ?? 'dodgeBuff';
    if (reward === 'dodgeBuff') {
      target.dodgeBuff = 0.3;
    } else if (reward === 'tuKiem') {
      // 16s Tụ Kiếm: each dodge (max 3) stores 35% of the dodged hit's incoming damage (cap 600) for 480 ticks.
      // Past 3 stored dodges nothing more is added, but the 480-tick timer is still refreshed.
      if (target.tuKiem < TU_KIEM_MAX) {
        target.tuKiem += 1;
        target.tuKiemAmt = Math.min(TU_KIEM_CAP, target.tuKiemAmt + Math.round((incomingDamage ?? skillBaseDamage) * TU_KIEM_STORE_RATIO));
      }
      target.tuKiemTicks = TU_KIEM_TICKS;
      if (events) {
        events.push({ type: 'proc', tick: world.tick, actor: target.id, procId: 'tuKiem', targetId: target.id });
      }
    }
  } else if (skillBaseDamage > 0) {
    target.storedBonus = d.storeMult === undefined ? skillBaseDamage : Math.round(skillBaseDamage * d.storeMult);
    target.storedBonusTicks = modeTicks(world.config.mode, NINJA_STORED_TICKS);
  }
}

/** Expire any fighter's kẹp bank when elapsed ticks since last kẹp exceed kepBankExpireTicks. */
export function tickKepBanks(world: World, events: SimEvent[]): void {
  for (const fighter of world.fighters) {
    if (
      fighter.kepBank !== null &&
      world.tick - fighter.kepBank.lastKepTick > world.config.kepBankExpireTicks
    ) {
      const oldTargetId = fighter.kepBank.targetId;
      fighter.kepBank = null;
      events.push({
        type: 'kepLost',
        tick: world.tick,
        actor: fighter.id,
        targetId: oldTargetId,
        reason: 'expire',
      });
    }
  }
}

export function clearKepBanksOnDeath(world: World, deadFighterId: number, events: SimEvent[]): void {
  for (const fighter of world.fighters) {
    if (fighter.kepBank === null) continue;
    if (fighter.id === deadFighterId || fighter.kepBank.targetId === deadFighterId) {
      const bankTargetId = fighter.kepBank.targetId;
      fighter.kepBank = null;
      events.push({
        type: 'kepLost',
        tick: world.tick,
        actor: fighter.id,
        targetId: bankTargetId,
        reason: 'death',
      });
    }
  }
}

/** Return remaining cooldown ticks for a skill. */
export function getSkillCooldown(fighter: FighterState, skillId: string): number {
  return fighter.cooldowns[skillId] ?? 0;
}

/**
 * 28 Tam Lộ skill press without a valid target: pick only an enemy INSIDE the pressed skill's range (body radius
 * included, like `isInRange`): the nearest visible enemy hero first, else the nearest visible minion / jungle monster /
 * vulnerable structure. Nobody in range -> null (no auto-target, no chase toward a far enemy).
 */
export function findTamLoSkillAutoTarget(world: World, fighter: FighterState, skill: SkillDef): AnyCombatTarget | null {
  const range = effectiveRange(fighter, skill, world.config.balance, world.config.mode);
  let hero: AnyCombatTarget | null = null;
  let heroD = Infinity;
  for (const f of world.fighters) {
    if (f.id === fighter.id || f.teamId === fighter.teamId || !isFighterActive(f) || !isActorVisibleToTeam(world, f, fighter.teamId)) continue;
    if (!isInRange(fighter, f, range)) continue;
    const d = distanceBetween(fighter, f);
    if (d < heroD - 1e-9 || (Math.abs(d - heroD) <= 1e-9 && hero !== null && f.id < hero.id)) {
      hero = f;
      heroD = d;
    }
  }
  if (hero) return hero;
  let best: AnyCombatTarget | null = null;
  let bestD = Infinity;
  const consider = (t: AnyCombatTarget): void => {
    if (!isInRange(fighter, t, range)) return;
    const d = distanceBetween(fighter, t) - bossExtraRadius(t);
    if (d < bestD - 1e-9 || (Math.abs(d - bestD) <= 1e-9 && best !== null && t.id < best.id)) {
      best = t;
      bestD = d;
    }
  };
  // 87: Đao khách F2 Thiên Mã Quang Huyết never auto-targets minions in its range.
  if (skill.id !== 'thienMaQuangHuyet') {
    for (const m of world.minions) {
      if (m.teamId === fighter.teamId || !isMinionActive(m) || !isActorVisibleToTeam(world, m, fighter.teamId)) continue;
      consider(m);
    }
  }
  for (const m of world.tamLo?.monsters ?? []) {
    if (!isMonsterActive(m) || isMonsterInvulnerable(m) || !isActorVisibleToTeam(world, m, fighter.teamId)) continue;
    consider(m);
  }
  for (const st of world.structures) {
    if (st.teamId === fighter.teamId || !isStructureActive(st) || isStructureInvulnerable(world, st)) continue;
    consider(st);
  }
  return best;
}

/**
 * Resolve current alive enemy target, auto-acquiring nearest alive enemy when unset.
 * 28: `autoPickSkill` (Tam Lộ skill press) limits the auto-acquire to enemies inside that skill's range.
 */
export function resolveTarget(world: World, fighter: FighterState, autoPickSkill?: SkillDef): AnyCombatTarget | null {
  if (isTamLoWardTargetId(fighter.targetId)) {
    // 26a: a ward lock is handled by the ward branch of updateFighterAction; it is never a combat actor.
    if (canTamLoHeroTargetWard(world, fighter, findTamLoWardByTargetId(world, fighter.targetId))) return null;
    fighter.targetId = null;
  }
  if (fighter.targetId !== null) {
    const target = findAnyCombatTarget(world, fighter.targetId);
    if (
      target &&
      target.id !== fighter.id &&
      target.teamId !== fighter.teamId &&
      isActorActive(target) &&
      !(isStructureActor(target) && isStructureInvulnerable(world, target)) &&
      isTargetVisibleToFighter(world, fighter, target)
    ) {
      if (fighter.clickLockId !== null && (fighter.targetId !== fighter.clickLockId || isActorVisibleToTeam(world, target, fighter.teamId))) {
        fighter.clickLockId = null;
      }
      return target;
    }
    const lostDueToVision =
      target !== undefined &&
      target.id !== fighter.id &&
      target.teamId !== fighter.teamId &&
      isActorActive(target) &&
      !isTargetVisibleToFighter(world, fighter, target);
    fighter.targetId = null;
    fighter.clickLockId = null;
    if (lostDueToVision) {
      fighter.autoAttack = false;
      fighter.queuedSkillId = null;
      if (fighter.state === 'chase') {
        fighter.chaseSkillId = null;
        fighter.state = 'idle';
      }
      return null;
    }
  }
  const opponent =
    autoPickSkill !== undefined && world.config.mode === 'tamLo'
      ? findTamLoSkillAutoTarget(world, fighter, autoPickSkill)
      : findNearestEnemy(world, fighter);
  if (opponent) {
    fighter.targetId = opponent.id;
    return opponent;
  }
  return null;
}

/** 92: strict visible enemy hero lookup (no auto-target, no minions/monsters/structures/wards, no stealthed enemies). */
function isValidEnemyHeroTarget(world: World, fighter: FighterState, targetId: number | null): FighterState | null {
  if (targetId === null || targetId === fighter.id || isTamLoWardTargetId(targetId)) return null;
  const target = findFighter(world, targetId);
  if (!target || target.id === fighter.id || target.teamId === fighter.teamId || !isFighterActive(target)) return null;
  if (!isActorVisibleToTeam(world, target, fighter.teamId)) return null;
  return target;
}

/** 92: shared level-gate check for skills with `minLevel`. */
function isSkillLockedByLevel(fighter: Pick<FighterState, 'level'>, skill: SkillDef): boolean {
  return skill.minLevel !== undefined && fighter.level < skill.minLevel;
}

/** Check whether target is within skill range (accounting for boss body radius + floating-point tolerance). */
export function isInRange(
  attacker: AnyCombatTarget,
  target: AnyCombatTarget,
  range: number,
): boolean {
  return distanceBetween(attacker, target) <= range + bossExtraRadius(target) + RANGE_EPSILON;
}

const TAM_LO_MELEE_MAX_RANGE = 2.5;
const TAM_LO_RANGED_NORMAL_MIN_RANGE = 4;

/** True in Tam Lộ for targeted ranged line shots/beams (bows/darts/palms; excludes melee, self-AoE, dashes, leaps). */
function isTamLoRangedLineSkill(world: World, fighter: FighterState, skill: SkillDef): boolean {
  if (world.config.mode !== 'tamLo') return false;
  if (skill.selfAoE || skill.instantBuff || skill.effect?.type === 'dash' || skill.id === 'thienMaQuangHuyet') {
    return false;
  }
  const range = effectiveRange(fighter, skill, world.config.balance, world.config.mode);
  if (skill.visual === 'arrow') return true;
  if (skill.visual === 'beam') return range > TAM_LO_MELEE_MAX_RANGE;
  return !skill.fixedRange && range > TAM_LO_RANGED_NORMAL_MIN_RANGE;
}

/** True when `fighter` can cast `skill` on `target` from its current position (in range + clear Tam Lộ LOS for ranged shots). */
function canCastAtTarget(
  world: World,
  fighter: FighterState,
  target: AnyCombatTarget,
  skill: SkillDef,
): boolean {
  const range = effectiveRange(fighter, skill, world.config.balance, world.config.mode);
  if (!isInRange(fighter, target, range)) return false;
  if (isTamLoRangedLineSkill(world, fighter, skill) && !isTamLoSightClear(fighter.x, fighter.z, target.x, target.z)) {
    return false;
  }
  return true;
}

/** 21b: an action from a bush reveals the caster to an enemy team that has a hero / minion / structure within this range. */
export const TAM_LO_BUSH_ACTION_REVEAL_RADIUS = 12;

/** True when `team` has an active hero, minion or structure within `TAM_LO_BUSH_ACTION_REVEAL_RADIUS` of (x, z). */
function teamHasUnitNear(world: World, team: TeamId, x: number, z: number): boolean {
  const r2 = TAM_LO_BUSH_ACTION_REVEAL_RADIUS * TAM_LO_BUSH_ACTION_REVEAL_RADIUS + 1e-9;
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (f.teamId !== team || !isFighterActive(f)) continue;
    if ((f.x - x) * (f.x - x) + (f.z - z) * (f.z - z) <= r2) return true;
  }
  for (let i = 0; i < world.minions.length; i += 1) {
    const m = world.minions[i]!;
    if (m.teamId !== team || !isMinionActive(m)) continue;
    if ((m.x - x) * (m.x - x) + (m.z - z) * (m.z - z) <= r2) return true;
  }
  for (let i = 0; i < world.structures.length; i += 1) {
    const s = world.structures[i]!;
    if (s.teamId !== team || !isStructureActive(s)) continue;
    if ((s.x - x) * (s.x - x) + (s.z - z) * (s.z - z) <= r2) return true;
  }
  return false;
}

/**
 * 21b (extends 19a): ANY skill used from inside a Tam Lộ bush (normal attack, damaging skill, self AoE, self buff) reveals
 * the caster for 1.5s real (72 ticks) to every enemy team that has a hero / minion / structure within 12m, and always to
 * the team of an enemy target. While revealed the caster is a normal visible unit: it can be clicked / Q-targeted and
 * locked by attacks and AI (`isActorVisibleToTeam`); when the reveal runs out inside the bush, locks drop as before.
 */
export function revealBushAttackerOnAction(
  world: World,
  attacker: FighterState,
  target: AnyCombatTarget | null,
): void {
  if (world.config.mode !== 'tamLo') return;
  if (getTamLoBushIndex(attacker.x, attacker.z) < 0) return;
  const enemyTeam: TeamId = attacker.teamId === 0 ? 1 : 0;
  if (target !== null && target.id !== attacker.id && target.teamId !== attacker.teamId && !isMonsterActor(target)) {
    revealActorToTeam(world, attacker, target.teamId);
    return;
  }
  if (teamHasUnitNear(world, enemyTeam, attacker.x, attacker.z)) {
    revealActorToTeam(world, attacker, enemyTeam);
  }
}

function resolveSuyNhuoc(
  world: World,
  caster: FighterState,
  effect: Extract<SkillEffect, { type: 'suyNhuoc' }>,
  events: SimEvent[],
): void {
  const applyVictim = (victim: AnyCombatTarget): void => {
    if (victim.suyNhuocTicks === 0) {
      const cut = Math.max(1, Math.round(victim.maxHp * effect.maxHpRatio));
      victim.suyNhuocHpCut = cut;
      victim.maxHp = Math.max(1, victim.maxHp - cut);
      victim.hp = Math.min(victim.hp, victim.maxHp);
    }
    victim.suyNhuocTicks = ccTicksFor(victim, effect.durationTicks);
    if ('cotTranOn' in victim && victim.cotTranOn && victim.hp > 0 && victim.hp < COT_TRAN_MIN_HP) {
      victim.cotTranOn = false;
      victim.cotTranPulseCd = 0;
      victim.cotTranDrainPhase = 0;
    }
    events.push({
      type: 'status',
      tick: world.tick,
      actor: caster.id,
      targetId: victim.id,
      status: 'suyNhuoc',
    });
  };
  for (const victim of world.fighters) {
    if (victim.teamId === caster.teamId || !isFighterActive(victim) || victim.inv.invulnTicks > 0) continue;
    if (distanceBetween(caster, victim) > effect.radius + RANGE_EPSILON) continue;
    // 82: Applying Suy Nhược debuff to an enemy hero immediately triggers tower aggro.
    recordTamLoHeroAggro(world, caster, victim);
    const preHp = victim.hp;
    applyVictim(victim);
    if (victim.hp < preHp) breakStealth(world, victim, 'damage', events);
  }
  for (const boss of world.bosses) {
    if (boss.teamId === caster.teamId || !isBossActive(boss)) continue;
    if (distanceBetween(caster, boss) > effect.radius + bossExtraRadius(boss) + RANGE_EPSILON) continue;
    applyVictim(boss);
  }
  for (const minion of world.minions) {
    if (minion.teamId === caster.teamId || !isMinionActive(minion)) continue;
    if (distanceBetween(caster, minion) > effect.radius + RANGE_EPSILON) continue;
    applyVictim(minion);
  }
  // 73: Suy Nhược also debuffs Tam Lộ jungle monsters in range.
  if (world.tamLo) {
    for (const mon of world.tamLo.monsters) {
      if (!isMonsterActive(mon) || isMonsterInvulnerable(mon)) continue;
      if (distanceBetween(caster, mon) > effect.radius + mon.radius + RANGE_EPSILON) continue;
      applyVictim(mon);
    }
  }
  hitVisibleEnemyWardsInRadius(world, caster, effect.radius, 'suyNhuoc', events);
}

function resolveGiaiDoc(
  world: World,
  caster: FighterState,
  effect: Extract<SkillEffect, { type: 'giaiDoc' }>,
  events: SimEvent[],
): void {
  for (const ally of world.fighters) {
    if (ally.teamId !== caster.teamId || !isFighterActive(ally)) continue;
    if (ally.id !== caster.id && distanceBetween(caster, ally) > effect.radius + RANGE_EPSILON) continue;
    if (ally.poisonTicks > 0) {
      ally.poisonTicks = 0;
      ally.maxHp += POISON_CUT;
      events.push({
        type: 'cleanse',
        tick: world.tick,
        actor: caster.id,
        targetId: ally.id,
        status: 'poison',
      });
    }
    if (ally.suyNhuocTicks > 0) {
      ally.suyNhuocTicks = 0;
      if (ally.suyNhuocHpCut > 0) {
        ally.maxHp += ally.suyNhuocHpCut;
        ally.suyNhuocHpCut = 0;
      }
      events.push({
        type: 'cleanse',
        tick: world.tick,
        actor: caster.id,
        targetId: ally.id,
        status: 'suyNhuoc',
      });
    }
    if (ally.rootTicks > 0) {
      ally.rootTicks = 0;
      events.push({
        type: 'cleanse',
        tick: world.tick,
        actor: caster.id,
        targetId: ally.id,
        status: 'root',
      });
    }
    if (world.config.balance === 'v2') {
      // 16s v2: also removes Cấm Dược, Phá Khí, Phá Thể and Chảy Máu, then heals 150 HP (never above max).
      if (ally.camDuocTicks > 0) {
        ally.camDuocTicks = 0;
        events.push({ type: 'cleanse', tick: world.tick, actor: caster.id, targetId: ally.id, status: 'camDuoc' });
      }
      if (ally.phaKhiTicks > 0) {
        ally.phaKhiTicks = 0;
        events.push({ type: 'cleanse', tick: world.tick, actor: caster.id, targetId: ally.id, status: 'phaKhi' });
      }
      if (ally.phaTheTicks > 0) {
        ally.phaTheTicks = 0;
        events.push({ type: 'cleanse', tick: world.tick, actor: caster.id, targetId: ally.id, status: 'phaThe' });
      }
      if (ally.bleedTicks > 0) {
        ally.bleedTicks = 0;
        ally.bleedDps = 0;
        ally.bleedSrc = 0;
        events.push({ type: 'cleanse', tick: world.tick, actor: caster.id, targetId: ally.id, status: 'chayMau' });
      }
      // 16am Hồi Xuân Ngọc: +15% for heals cast by the item's owner; Tán Huyết Phấn cuts what the ally receives.
      // 73: Giải Độc heals 500 + 30 per level of Đại Phu.
      const baseHeal = GIAI_DOC_HEAL_V2 + GIAI_DOC_HEAL_PER_LV * Math.max(0, caster.level - 1);
      const skillHeal = hasTamLoItem(caster, 'hoiXuanNgoc') ? Math.round(baseHeal * (1 + ITEM_AURA_SKILL_HEAL)) : baseHeal;
      const healed = Math.max(0, Math.min(ally.maxHp - ally.hp, tamLoHealAmount(ally, skillHeal)));
      if (healed > 0) {
        ally.hp += healed;
        events.push({ type: 'proc', tick: world.tick, actor: caster.id, procId: 'giaiDoc', targetId: ally.id, heal: healed });
      }
    }
  }
  // 73 Tam Lộ: Giải Độc also cleanses & heals allied minions in range.
  if (world.config.mode === 'tamLo') {
    const baseHeal = GIAI_DOC_HEAL_V2 + GIAI_DOC_HEAL_PER_LV * Math.max(0, caster.level - 1);
    const skillHeal = hasTamLoItem(caster, 'hoiXuanNgoc') ? Math.round(baseHeal * (1 + ITEM_AURA_SKILL_HEAL)) : baseHeal;
    for (const minion of world.minions) {
      if (minion.teamId !== caster.teamId || !isMinionActive(minion)) continue;
      if (distanceBetween(caster, minion) > effect.radius + RANGE_EPSILON) continue;
      if (minion.poisonTicks > 0) {
        minion.poisonTicks = 0;
        minion.maxHp += POISON_CUT;
      }
      if (minion.suyNhuocTicks > 0) {
        minion.suyNhuocTicks = 0;
        if (minion.suyNhuocHpCut > 0) {
          minion.maxHp += minion.suyNhuocHpCut;
          minion.suyNhuocHpCut = 0;
        }
      }
      if (minion.rootTicks > 0) minion.rootTicks = 0;
      if ((minion.bleedTicks ?? 0) > 0) {
        minion.bleedTicks = 0;
        minion.bleedDps = 0;
        minion.bleedSrc = 0;
      }
      const healed = Math.max(0, Math.min(minion.maxHp - minion.hp, skillHeal));
      if (healed > 0) {
        minion.hp += healed;
      }
    }
  }
}

const HOI_XUAN_TIER_PRIORITY: Readonly<Record<FighterTier, number>> = {
  human: 0,
  superHard: 1,
  hard: 2,
  normal: 3,
  easy: 4,
};

/**
 * Đại phu passive Hồi Xuân Trận: allies (never itself) must remain continuously inside an active
 * ally Đại phu's HOI_XUAN_RADIUS (4m) zone for HOI_XUAN_CHARGE_TICKS (60) ticks before receiving
 * the 240-tick buff (+8% dmg, +8% def, +50 maxHp/+50 hp on first entry). When > HOI_XUAN_MAX_TARGETS (6)
 * allies qualify, priority is human -> superHard -> hard -> normal -> easy, then nearest, then lowest id.
 */
export function updateHoiXuanAura(world: World): void {
  const emitters: FighterState[] = [];
  for (const f of world.fighters) {
    if (f.characterId === 'daiPhu' && isFighterActive(f)) {
      emitters.push(f);
    }
  }
  const radius = hoiXuanRadiusOf(world.config.mode) + RANGE_EPSILON;
  if (emitters.length === 0) {
    for (const f of world.fighters) {
      if (f.hoiXuanZoneTicks !== 0) f.hoiXuanZoneTicks = 0;
    }
    return;
  }

  for (const f of world.fighters) {
    if (!isFighterActive(f)) {
      f.hoiXuanZoneTicks = 0;
      continue;
    }
    let inAnyZone = false;
    for (const em of emitters) {
      if (em.id !== f.id && em.teamId === f.teamId && distanceBetween(em, f) <= radius) {
        inAnyZone = true;
        break;
      }
    }
    f.hoiXuanZoneTicks = inAnyZone
      ? Math.min(modeTicks(world.config.mode, HOI_XUAN_CHARGE_TICKS), f.hoiXuanZoneTicks + 1)
      : 0;
  }

  const covered = new Set<number>();
  for (const em of emitters) {
    const inRange: { f: FighterState; d: number }[] = [];
    for (const ally of world.fighters) {
      if (
        ally.id === em.id ||
        ally.teamId !== em.teamId ||
        covered.has(ally.id) ||
        !isFighterActive(ally) ||
        ally.hoiXuanZoneTicks < modeTicks(world.config.mode, HOI_XUAN_CHARGE_TICKS)
      ) {
        continue;
      }
      const d = distanceBetween(em, ally);
      if (d <= radius) inRange.push({ f: ally, d });
    }
    inRange.sort((x, y) => {
      const tierDiff = HOI_XUAN_TIER_PRIORITY[x.f.tier] - HOI_XUAN_TIER_PRIORITY[y.f.tier];
      if (tierDiff !== 0) return tierDiff;
      const distDiff = x.d - y.d;
      if (Math.abs(distDiff) > RANGE_EPSILON) return distDiff;
      return x.f.id - y.f.id;
    });
    for (let i = 0; i < inRange.length && i < HOI_XUAN_MAX_TARGETS; i += 1) {
      const ally = inRange[i]!.f;
      covered.add(ally.id);
      if (ally.hoiXuanTicks === 0) {
        const bonus = hoiXuanBonusOf(world.config.balance);
        ally.maxHp += bonus;
        ally.hp = Math.min(ally.maxHp, ally.hp + bonus);
      }
      ally.hoiXuanTicks = hoiXuanLingerTicksOf(world.config.mode);
      if (world.config.mode === 'tamLo') recordTamLoSupport(world, em, ally); // 26a: buff = assist support
    }
  }
}

/** Schedule all hits of a committed cast onto world.pendingHits; release multiplies each hit by (count + 1). */
export function triggerCommit(
  world: World,
  fighter: FighterState,
  skill: SkillDef,
  events: SimEvent[],
): void {
  if (!fighter.cast) return;
  fighter.cast.committed = true;
  fighter.state = 'recovery';

  const targetId = fighter.cast.targetId;
  events.push({
    type: 'commit',
    tick: world.tick,
    actor: fighter.id,
    targetId,
    skillId: skill.id,
  });

  if (isTamLoWardTargetId(targetId)) {
    // 26a/33a: a cast aimed at a visible enemy ward lands as one ward hit and emits a `hit` event for skill VFX/SFX.
    const ward = findTamLoWardByTargetId(world, targetId);
    if (
      ward &&
      ward.teamId !== fighter.teamId &&
      isTamLoWardVisibleToTeam(world, ward, fighter.teamId) &&
      skill.hits.length > 0 &&
      distanceBetween(fighter, ward) <= effectiveRange(fighter, skill, world.config.balance, world.config.mode) + TAM_LO_WARD_RADIUS + 1
    ) {
      events.push({
        type: 'hit',
        tick: world.tick,
        actor: fighter.id,
        targetId,
        skillId: skill.id,
        dmg: 1,
        evaded: false,
        hitIndex: Math.max(0, skill.hits.length - 1),
        multiplier: 1,
      });
      if (skill.combo === 'build') {
        fighter.combo = Math.min(COMBO_MAX, fighter.combo + 1);
        fighter.comboTicks = COMBO_EXPIRE_TICKS;
        events.push({ type: 'combo', tick: world.tick, actor: fighter.id, count: fighter.combo });
      } else if (skill.combo === 'spend') {
        fighter.combo = 0;
        fighter.comboTicks = 0;
      }
      hitTamLoWard(world, fighter, ward, events);
    }
    return;
  }

  const earlyTarget = findAnyCombatTarget(world, targetId);
  const earlyIsStructure = earlyTarget !== undefined && isStructureActor(earlyTarget);

  // 54: Quyền Liên builds its combo stack on commit on any targetable object (including structures).
  if (skill.combo === 'build') {
    fighter.combo = Math.min(COMBO_MAX, fighter.combo + 1);
    fighter.comboTicks = COMBO_EXPIRE_TICKS;
    events.push({ type: 'combo', tick: world.tick, actor: fighter.id, count: fighter.combo });
  }

  // Đao khách F2 spends all Nhiệt đan at commit, scaling base damage by +17.5% per stack (never on structures).
  let thienMaBase: number | undefined;
  let thienMaLevelFlat = 0;
  if (skill.id === 'thienMaQuangHuyet' && !earlyIsStructure) {
    const spent = fighter.nhietDan;
    fighter.nhietDan = 0;
    fighter.nhietDanDecayTicks = 0;
    thienMaBase = thienMaDamageOf(world.config.mode, spent);
    if (world.config.mode === 'tamLo') {
      thienMaLevelFlat = THIEN_MA_PER_LEVEL_BONUS * fighter.level;
    }
  }

  // Bạo Độc AoE is evaluated and applied at cast start (startCast), not at commit.
  if (skill.effect?.type === 'poison') {
    return;
  }
  if (skill.aimSkill) {
    fireBigArrow(world, fighter, events);
    return;
  }
  if (skill.heroOnly) {
    scheduleSkySword(world, fighter, events);
    return;
  }
  if (skill.effect?.type === 'suyNhuoc') {
    resolveSuyNhuoc(world, fighter, skill.effect, events);
    return;
  }
  if (skill.effect?.type === 'giaiDoc') {
    resolveGiaiDoc(world, fighter, skill.effect, events);
    return;
  }

  if (skill.effect?.type === 'thienLoi') {
    resolveThienLoi(world, fighter, events);
    return;
  }

  const target = earlyTarget;
  if (!target || !isActorActive(target)) {
    return;
  }
  revealBushAttackerOnAction(world, fighter, target);
  const trackTamLoProjectile = isTamLoRangedLineSkill(world, fighter, skill);
  if (trackTamLoProjectile && !isTamLoSightClear(fighter.x, fighter.z, target.x, target.z)) {
    return;
  }
  const targetIsStructure = isStructureActor(target);
  const targetFighter: FighterState | null =
    !isBossActor(target) && !targetIsStructure && !isMinionActor(target) && !isMonsterActor(target) ? target : null;

  // 16l Bách Phong: base damage depends on the HP lost at commit (never on structures).
  // 58 Tam Lộ: lost-HP bonus is 50% vs enemy heroes and 30% vs minions/monsters (100% in Lôi Đài / TLC).
  let bachBase: number | undefined;
  if (!targetIsStructure) {
    const lowSeen = fighter.bpLowHp > 0 ? fighter.bpLowHp : fighter.hp;
    const lostHpMult =
      world.config.mode === 'tamLo'
        ? targetFighter !== null
          ? TAM_LO_BACH_PHONG_LOST_HP_HERO
          : TAM_LO_BACH_PHONG_LOST_HP_MINION
        : 1;
    if (skill.id === 'bachPhongF1') {
      const lostHp = Math.max(0, fighter.maxHp - lowSeen);
      bachBase = BACH_PHONG_F1_BASE_DAMAGE + Math.round(lostHp * lostHpMult);
      fighter.bpLowHp = 0;
    } else if (skill.id === 'bachPhongF2') {
      if (fighter.hp > BACH_PHONG_F2_SELF_THRESHOLD) {
        fighter.hp -= BACH_PHONG_F2_SELF_COST;
        events.push({
          type: 'proc',
          tick: world.tick,
          actor: fighter.id,
          procId: BACH_PHONG_SELF_CUT_PROC,
          targetId: fighter.id,
          dmg: BACH_PHONG_F2_SELF_COST,
        });
        if (fighter.cotTranOn && fighter.hp < COT_TRAN_MIN_HP) {
          fighter.cotTranOn = false;
          fighter.cotTranPulseCd = 0;
          fighter.cotTranDrainPhase = 0;
          events.push({ type: 'cotTranToggle', tick: world.tick, actor: fighter.id, active: false, reason: 'lowHp' });
        }
      }
      const lostHp = Math.max(0, fighter.maxHp - Math.min(lowSeen, fighter.hp));
      bachBase = BACH_PHONG_F2_BASE_DAMAGE + Math.round(lostHp * lostHpMult);
      fighter.bpLowHp = 0;
    }
  } else {
    fighter.bpLowHp = 0;
  }

  const timing = skillTiming(skill, fighter.cast.variant);
  const dmgSkill =
    fighter.cast.tocKich && !isTocKichBoosted(fighter, skill.id, targetId)
      ? NHAT_KICH_SKILL
      : skill;
  const dmgTiming = dmgSkill === skill ? timing : skillTiming(dmgSkill, fighter.cast.variant);
  // Quyền Liên: base damage depends on the combo stack this cast produces (capped at COMBO_MAX), split evenly over its hits.
  // 16e: +50 per combo level, or +120 against normal/easy bots. 54: applies on structures too.
  const comboBase =
    dmgSkill.combo === 'build'
      ? QUYEN_LIEN_DAMAGE[fighter.combo]! +
        (targetFighter !== null && (targetFighter.tier === 'normal' || targetFighter.tier === 'easy')
          ? QUYEN_LIEN_BONUS_VS_WEAK_BOT
          : QUYEN_LIEN_BONUS)
      : undefined;
  // 16r v2: per-skill base damage override (Thần Chưởng 175 -> 200).
  const v2Base = world.config.balance === 'v2' ? SKILL_BASE_DAMAGE_V2[skill.id] : undefined;
  const baseTotal = thienMaBase ?? comboBase ?? bachBase ?? v2Base ?? skillBaseTotal(dmgSkill, fighter.cast.variant);
  const procs = targetIsStructure ? [] : fighter.cast.procs;
  const fighterDef = getCharacter(fighter.characterId, world.config.balance, world.config.mode);
  const procDefs = targetIsStructure ? [] : fighterDef.procs.filter((p) => p.skillId === skill.id);

  if (skill.effect?.type === 'dash') {
    const dx = target.x - fighter.x;
    const dz = target.z - fighter.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    const stopDist = skill.effect.stopDistance + bossExtraRadius(target);
    events.push({
      type: 'dash',
      tick: world.tick,
      actor: fighter.id,
      targetId,
      fromX: fighter.x,
      fromZ: fighter.z,
    });
    if (d > stopDist) {
      const k = (d - stopDist) / d;
      const pos = resolveSegmentInArena(
        fighter.x,
        fighter.z,
        fighter.x + dx * k,
        fighter.z + dz * k,
        world.config,
        isGateOpen(world),
        world.structures.length > 0 ? world.structures : undefined,
      );
      fighter.x = pos.x;
      fighter.z = pos.z;
    }
    if (skill.id === 'luot') {
      // 16e: Lướt only dashes — no auto normal attack after arriving (F2/F3 must be pressed).
      fighter.autoAttack = false;
      // 16i: Lướt refreshes an existing combo's expiry timer (does not add a stack). 54: works on structures too.
      if (fighter.combo > 0) fighter.comboTicks = COMBO_EXPIRE_TICKS;
      // 16e: a moving enemy fighter (not bosses/minions/structures) loses its current move click and stops where it is.
      if (targetFighter !== null && targetFighter.teamId !== fighter.teamId && (targetFighter.moveTarget !== null || targetFighter.rememberedMove !== null)) {
        targetFighter.moveTarget = null;
        targetFighter.rememberedMove = null;
        if (targetFighter.state === 'move') targetFighter.state = 'idle';
        events.push({ type: 'status', tick: world.tick, actor: fighter.id, targetId, status: 'stagger' });
      }
    }
    if (!skill.selfAoE) {
      fighter.facing = facingToward(fighter.x, fighter.z, target.x, target.z, fighter.facing);
    }
  }

  // 16k: Quyền sư F3 (chuong) at combo 3/4/5 cuts every dodger's usual chance to 1/2, 1/3, 1/10 for that cast.
  const chuongDodgeChance =
    targetFighter !== null && skill.id === 'chuong' && fighter.combo >= CHUONG_DODGE_REDUCE_COMBO
      ? CHUONG_DODGE_MULT_BY_COMBO[Math.min(fighter.combo, 5)]
      : undefined;

  // Ninja-style passive: one dodge roll per incoming cast (fighters only).
  const castDodge = targetFighter !== null ? getCharacter(targetFighter.characterId, world.config.balance, world.config.mode).dodge : undefined;
  const castDodged =
    targetFighter !== null && castDodge?.mode === 'cast' && rollDodge(world, targetFighter, chuongDodgeChance);
  if (castDodged && targetFighter !== null) {
    applyDodgeReward(world, targetFighter, baseTotal, events);
    events.push({
      type: 'hit',
      tick: world.tick,
      actor: fighter.id,
      targetId,
      skillId: skill.id,
      dmg: 0,
      evaded: true,
      hitIndex: 0,
      multiplier: 1,
    });
    onAttackDodged(world, fighter, targetFighter, events);
  }

  let multiplier = 1;
  const canConsumeKepBank =
    !targetIsStructure &&
    skill.canKep &&
    timing.hits.length > 0 &&
    fighter.kepBank !== null &&
    (!castDodged || fighter.kepBank.targetId === targetId);
  if (canConsumeKepBank && fighter.kepBank !== null) {
    const bank = fighter.kepBank;
    fighter.kepBank = null;
    if (bank.targetId === targetId) {
      multiplier = bank.count + 1;
      events.push({
        type: 'kepRelease',
        tick: world.tick,
        actor: fighter.id,
        targetId,
        count: bank.count,
        multiplier,
      });
    } else {
      events.push({
        type: 'kepLost',
        tick: world.tick,
        actor: fighter.id,
        targetId: bank.targetId,
        reason: 'wrongTarget',
      });
    }
  }

  if (castDodged && multiplier <= 1) {
    if (timing.hits.length > 0 && (skill.id === 'normal' || skill.id === 'nhatKich')) {
      recordNinjaTocKichStrike(world, fighter, target, events);
    }
    return;
  }

  if (!castDodged && !isStructureActor(target)) {
    for (const procId of procs) {
      events.push({ type: 'proc', tick: world.tick, actor: fighter.id, procId, targetId });
    }
    for (const p of procDefs) {
      // 16s Tụ Lực: the proc itself only starts / refreshes a 300-tick damage buff on the caster.
      if (p.selfBuff && procs.includes(p.id)) fighter.tuLucTicks = modeTicks(world.config.mode, p.selfBuff.ticks);
    }
    if (procDefs.some((p) => p.status === 'root' && procs.includes(p.id))) {
      if (targetFighter !== null && rollReflect(world, targetFighter)) {
        fighter.rootTicks = ccTicksFor(fighter, rootTicksOf(world.config.mode));
        events.push({ type: 'status', tick: world.tick, actor: targetFighter.id, targetId: fighter.id, status: 'root' });
        events.push({
          type: 'reflect',
          tick: world.tick,
          actor: targetFighter.id,
          attackerId: fighter.id,
          dmg: 0,
          reflectedStatus: 'root',
        });
      } else {
        target.rootTicks = ccTicksFor(target, rootTicksOf(world.config.mode));
        events.push({ type: 'status', tick: world.tick, actor: fighter.id, targetId, status: 'root' });
      }
    }
  }

  const hasHits = timing.hits.length > 0;
  // Flat bonuses on the cast's BASE total (never multiplied by kẹp), split evenly over the hits.
  let pct = 0;
  let flatExtra = 0;
  let flatTotal = 0;
  let stored = 0;
  let tuKiemFlat = 0;
  let chuongStructureBase: number | undefined;
  if (!castDodged && targetIsStructure && skill.combo === 'spend') {
    // 54: Quyền sư F3 Chưởng can spend its combo on structures too (folded into base damage since structures ignore hit.bonus).
    chuongStructureBase = Math.round(baseTotal * (1 + (CHUONG_COMBO_BONUS[fighter.combo] ?? 0)) + 1e-9);
    fighter.combo = 0;
    fighter.comboTicks = 0;
  }
  if (!castDodged && !targetIsStructure) {
    for (const p of procDefs) {
      if (!procs.includes(p.id)) continue;
      // 16r: an upgrade proc (Liệt Phong, Song Diệu, Liên Sát) replaces its parent's bonus instead of adding to it.
      if (procDefs.some((u) => u.upgradeOf === p.id && procs.includes(u.id))) continue;
      if (p.vsChar !== undefined && target.characterId !== p.vsChar) continue;
      if (p.bonusPct !== undefined) {
        pct += fighter.rageTicks > 0 && p.rageBonusPct !== undefined ? p.rageBonusPct : p.bonusPct;
      }
      if (p.maxHpPct !== undefined) flatExtra += Math.round(fighter.maxHp * p.maxHpPct);
    }
    if (hasHits && fighter.dodgeBuff > 0) {
      pct += fighter.dodgeBuff;
      fighter.dodgeBuff = 0;
    }
    if (hasHits && fighter.tuKiem > 0 && fighter.phaKhiTicks === 0) {
      // 16s Tụ Kiếm: the stored damage is added flat (after the % procs) to the first hit of this cast, then cleared.
      tuKiemFlat = fighter.tuKiemAmt;
      fighter.tuKiem = 0;
      fighter.tuKiemAmt = 0;
      fighter.tuKiemTicks = 0;
    }
    if (hasHits && fighterDef.uatKhi && fighter.phaKhiTicks === 0 && fighter.uatKhi >= fighterDef.uatKhi.max) {
      // 16r Uất Khí: full points are spent by the next damaging cast for +40% base damage.
      pct += fighterDef.uatKhi.bonusPct;
      fighter.uatKhi = 0;
      events.push({ type: 'proc', tick: world.tick, actor: fighter.id, procId: fighterDef.uatKhi.id, targetId });
    }
    if (hasHits && fighterDef.quanChien && fighter.phaKhiTicks === 0) {
      // 16r Quần Chiến: +6% base damage per living enemy within 7m (max 5 enemies = +30%).
      const qc = fighterDef.quanChien;
      let n = 0;
      for (const f of world.fighters) {
        if (f.teamId !== fighter.teamId && isFighterActive(f) && isActorVisibleToTeam(world, f, fighter.teamId) && distanceBetween(fighter, f) <= qc.radius + RANGE_EPSILON) n += 1;
      }
      for (const b of world.bosses) {
        if (b.teamId !== fighter.teamId && isBossActive(b) && distanceBetween(fighter, b) <= qc.radius + RANGE_EPSILON) n += 1;
      }
      n = Math.min(qc.maxEnemies, n);
      if (n > 0) {
        pct += qc.perEnemy * n;
        events.push({ type: 'proc', tick: world.tick, actor: fighter.id, procId: qc.id, targetId });
      }
    }
    if (skill.combo === 'spend') {
      pct += CHUONG_COMBO_BONUS[fighter.combo] ?? 0;
      fighter.combo = 0;
      fighter.comboTicks = 0;
    }
    // v1 Bạo Kích is the fixed 224; the v2 def carries its own bonusPct (summed into pct above).
    const baoKichFixed =
      procs.includes('baoKich') && !procDefs.some((p) => p.id === 'baoKich' && p.bonusPct !== undefined) ? BAO_KICH_BONUS : 0;
    flatTotal = baoKichFixed + flatExtra + Math.round(baseTotal * pct + 1e-9);
    if (hasHits && fighter.storedBonus > 0) {
      stored = fighter.storedBonus;
      fighter.storedBonus = 0;
      fighter.storedBonusTicks = 0;
    }
    stored += tuKiemFlat;
  }
  const hitCount = timing.hits.length;
  // Bạo Độc: a poisoned target takes +100 base per damaging cast (any attacker), split evenly and counted as base (kẹp-multiplied).
  const poisonBase = !isStructureActor(target) && hasHits && target.poisonTicks > 0 ? POISON_BASE_BONUS : 0;

  const grantGroupId = !targetIsStructure && !castDodged && skill.id === 'daoPhap' && multiplier === 1 && hitCount > 0 ? world.nextHitId : undefined;
  const castDamageScale = !targetIsStructure && !castDodged && procs.includes('amAnhSatKich') ? 2 : 1;
  const hasLifestealInMatch =
    !targetIsStructure && hitCount > 0 && world.fighters.some((f) => getCharacter(f.characterId, world.config.balance, world.config.mode).lifesteal !== undefined);
  const hutMauGroupId = hasLifestealInMatch ? world.nextHitId : undefined;
  const effectiveMultiplier = castDodged ? multiplier - 1 : multiplier;
  // 16s v2: one shared id per cast for the once-per-cast on-hit abilities (rolled on the first landed hit).
  const fxGroupId =
    !targetIsStructure && !castDodged && hitCount > 0 && world.config.balance === 'v2' && fighterDef.onHit !== undefined ? world.nextHitId : undefined;

  for (let hitIndex = 0; hitIndex < hitCount; hitIndex += 1) {
    const hitDef = timing.hits[hitIndex];
    if (!hitDef) continue;
    const dmgHitDef = dmgTiming.hits[hitIndex] ?? hitDef;

    const hitBase =
      (chuongStructureBase !== undefined
        ? Math.floor((chuongStructureBase * (hitIndex + 1)) / hitCount) - Math.floor((chuongStructureBase * hitIndex) / hitCount)
        : thienMaBase !== undefined
        ? thienMaBase
        : bachBase !== undefined
          ? bachBase
          : v2Base !== undefined
            ? v2Base
            : comboBase !== undefined
            ? Math.floor((comboBase * (hitIndex + 1)) / hitCount) - Math.floor((comboBase * hitIndex) / hitCount)
            : dmgHitDef.damage) +
      Math.floor((poisonBase * (hitIndex + 1)) / hitCount) -
      Math.floor((poisonBase * hitIndex) / hitCount);
    const hitBonus = castDodged
      ? 0
      : Math.floor((flatTotal * (hitIndex + 1)) / hitCount) -
        Math.floor((flatTotal * hitIndex) / hitCount) +
        (hitIndex === 0 ? stored : 0) +
        thienMaLevelFlat;

    world.pendingHits.push({
      id: world.nextHitId,
      attackerId: fighter.id,
      targetId,
      skillId: skill.id,
      hitIndex,
      triggerTick: world.tick + (hitDef.tick - timing.commitTick),
      baseDamage: hitBase * castDamageScale,
      multiplier: effectiveMultiplier,
      bonus: hitBonus * castDamageScale,
      // Ngũ Tinh splash hits are scheduled separately at spear touch tick (SPEAR_FLIGHT_TICKS).
      procs: castDodged
        ? []
        : hitIndex === hitCount - 1
          ? procs.filter((p) => p !== 'nguTinh')
          : [],
      ...(castDodged ? { noDodge: true } : {}),
      ...(grantGroupId !== undefined ? { grantGroupId } : {}),
      ...(chuongDodgeChance !== undefined ? { dodgeMult: chuongDodgeChance } : {}),
      ...(hutMauGroupId !== undefined ? { hutMauGroupId } : {}),
      ...(fxGroupId !== undefined ? { fxGroupId } : {}),
      ...(trackTamLoProjectile ? { projX: fighter.x, projZ: fighter.z } : {}),
    });
    world.nextHitId += 1;

    if (!castDodged && procs.includes('nguTinh')) {
      world.pendingHits.push({
        id: world.nextHitId,
        attackerId: fighter.id,
        targetId,
        skillId: skill.id,
        hitIndex,
        triggerTick: world.tick + SPEAR_FLIGHT_TICKS,
        baseDamage: hitBase * castDamageScale,
        // 53: Ngũ Tinh splash always hits as a single attack (never multiplied by kẹp stacks).
        multiplier: 1,
        bonus: hitBonus * castDamageScale,
        procs: ['nguTinh'],
        nguTinhOnly: true,
        ...(chuongDodgeChance !== undefined ? { dodgeMult: chuongDodgeChance } : {}),
      });
      world.nextHitId += 1;
    }
  }

  // Nhất Điểm Ngũ Thành spears launch at commit and deal +560 (v2: +100% of the cast base) at the exact spear touch tick (SPEAR_FLIGHT_TICKS).
  // 16w v2: a Nhất Điểm def with bonusPct is merged into the cast hit (summed into pct above), so no separate spear hit.
  const nhatDiemInline = procDefs.some((p) => p.id === 'nhatDiem' && p.bonusPct !== undefined);
  if (!castDodged && procs.includes('nhatDiem') && hitCount > 0 && !nhatDiemInline) {
    const spearPct = procDefs.find((p) => p.id === 'nhatDiem')?.spearBonusPct;
    const nhatDiemBonus = spearPct !== undefined ? Math.round(baseTotal * spearPct) : NHAT_DIEM_BONUS;
    world.pendingHits.push({
      id: world.nextHitId,
      attackerId: fighter.id,
      targetId,
      skillId: skill.id,
      hitIndex: hitCount,
      triggerTick: world.tick + SPEAR_FLIGHT_TICKS,
      baseDamage: 0,
      multiplier: 1,
      bonus: nhatDiemBonus * castDamageScale,
      procs: [],
      proc: 'nhatDiem',
      ...(chuongDodgeChance !== undefined ? { dodgeMult: chuongDodgeChance } : {}),
      ...(hutMauGroupId !== undefined ? { hutMauGroupId } : {}),
      ...(fxGroupId !== undefined ? { fxGroupId } : {}),
    });
    world.nextHitId += 1;
  }

  // 91a Cung Thủ level >= 8 Tam Lộ F1 Liên Tiễn spread: up to 2 extra visible targets (heroes first, nearest, smallest id).
  if (
    !castDodged &&
    !targetIsStructure &&
    world.config.mode === 'tamLo' &&
    skill.id === LIEN_TIEN_SKILL.id &&
    fighter.cast.spread === true &&
    hitCount > 0
  ) {
    const spreadRange = effectiveRange(fighter, skill, world.config.balance, world.config.mode);
    const spreadTargets = collectSplashCandidates(world, fighter, targetId, spreadRange)
      .filter((c) => isActorVisibleToTeam(world, c, fighter.teamId))
      .sort((a, b) => {
        const aIsHero = !isBossActor(a) && !isStructureActor(a) && !isMinionActor(a) && !isMonsterActor(a) ? 0 : 1;
        const bIsHero = !isBossActor(b) && !isStructureActor(b) && !isMinionActor(b) && !isMonsterActor(b) ? 0 : 1;
        if (aIsHero !== bIsHero) return aIsHero - bIsHero;
        const da = Math.max(0, distanceBetween(fighter, a) - bossExtraRadius(a));
        const db = Math.max(0, distanceBetween(fighter, b) - bossExtraRadius(b));
        if (Math.abs(da - db) > RANGE_EPSILON) return da - db;
        return a.id - b.id;
      })
      .slice(0, ARROW_SPREAD_MAX_TARGETS);
    if (spreadTargets.length > 0) {
      events.push({
        type: 'arrowSpread',
        tick: world.tick,
        actor: fighter.id,
        targetIds: spreadTargets.map((t) => t.id),
      });
      const spreadBase = Math.round(baseTotal * ARROW_SPREAD_DMG_MULT);
      const spreadBonus = Math.round(flatTotal * ARROW_SPREAD_DMG_MULT);
      const firstHitTick = world.tick + (timing.hits[0]!.tick - timing.commitTick);
      for (const st of spreadTargets) {
        world.pendingHits.push({
          id: world.nextHitId++,
          attackerId: fighter.id,
          targetId: st.id,
          skillId: skill.id,
          hitIndex: 0,
          triggerTick: firstHitTick,
          baseDamage: spreadBase,
          multiplier: 1,
          bonus: spreadBonus,
          procs: [],
          proc: 'arrowSpread',
        });
      }
    }
  }
}

/** Begin casting a skill, deducting MP and starting cooldown immediately. */
export function startCast(
  world: World,
  fighter: FighterState,
  target: AnyCombatTarget,
  baseSkill: SkillDef,
  events: SimEvent[],
): void {
  const skill = getSkillFor(fighter, baseSkill.id, target.id, undefined, world.config.mode) ?? baseSkill;
  // 90a: starting any basic attack or skill breaks stealth immediately.
  breakStealth(world, fighter, 'action', events);
  // 90a: Độc tán gap credit on consecutive basic attacks / reset on non-basic skill.
  if (skill.id === 'normal' || skill.id === 'nhatKich') {
    if (
      fighter.characterId === 'ninja' &&
      fighter.docTanGapTicks > 0 &&
      fighter.docTanGapTicks <= DOC_TAN_MAX_GAP_TICKS &&
      target.id === fighter.docTanLastTargetId
    ) {
      creditDocTanTicks(world, fighter, fighter.docTanGapTicks, events);
    }
    fighter.docTanGapTicks = 0;
    fighter.docTanLastTargetId = target.id;
  } else {
    fighter.docTanGapTicks = 0;
    fighter.docTanLastTargetId = null;
  }
  const castTocKich = skill === NHAT_KICH_TOC_KICH_SKILL && isTocKichBoosted(fighter, skill.id, target.id);
  if (!world.config.unlimitedMp) {
    fighter.mp -= skill.mpCost;
  }
  if (skill.cooldown > 0) {
    fighter.cooldowns[skill.id] = tamLoItemCooldown(world, fighter, skill.cooldown);
  }
  if (skill.id === 'baoDoc') {
    fighter.docTan = Math.max(0, fighter.docTan - 1);
    events.push({ type: 'docTan', tick: world.tick, actor: fighter.id, count: fighter.docTan, reason: 'spend' });
  }
  if (!skill.selfAoE) {
    fighter.facing = facingToward(fighter.x, fighter.z, target.x, target.z, fighter.facing);
  }
  fighter.moveTarget = null;
  fighter.rememberedMove = null;
  fighter.chaseSkillId = null;
  let variant = 0;
  if (skill.variants && skill.variants.length > 0) {
    const roll = nextRandom(world.rngState);
    world.rngState = roll.nextState;
    variant = Math.min(skill.variants.length - 1, Math.floor(roll.value * skill.variants.length));
  }
  const commitTick = skillTiming(skill, variant).commitTick;
  const procs = isStructureActor(target) ? [] : rollProcs(world, fighter, skill.id, target.id);
  let spread = false;
  if (
    world.config.mode === 'tamLo' &&
    skill.id === LIEN_TIEN_SKILL.id &&
    fighter.level >= ARROW_SPREAD_MIN_LEVEL &&
    !isStructureActor(target)
  ) {
    const spreadRoll = nextRandom(world.rngState);
    world.rngState = spreadRoll.nextState;
    spread = spreadRoll.value < ARROW_SPREAD_CHANCE;
  }
  fighter.state = commitTick === 0 ? 'recovery' : 'startup';
  fighter.cast = {
    skillId: skill.id,
    targetId: target.id,
    tick: 0,
    committed: false,
    procs,
    variant,
    ...(castTocKich ? { tocKich: true } : {}),
    ...(spread ? { spread: true } : {}),
  };
  // 16p Bách Phong: lowest HP starts from the last 0.5s before this cast (then cast ticks 1..30 are added in advanceCast).
  fighter.bpLowHp =
    !isStructureActor(target) && (skill.id === 'bachPhongF1' || skill.id === 'bachPhongF2')
      ? Math.max(1, Math.min(fighter.hp, fighter.bpHpHist.length > 1 ? fighter.bpHpHist[1]! : fighter.hp))
      : 0;

  // Task 34: Tam Lộ Đao khách F1 cast resets the 5s Nhiệt đan decay countdown.
  if (world.config.mode === 'tamLo' && skill.id === 'daoPhap' && fighter.nhietDan > 0) {
    fighter.nhietDanDecayTicks = TAM_LO_NHIET_DAN_DECAY_TICKS;
  }

  events.push({
    type: 'castStart',
    tick: world.tick,
    actor: fighter.id,
    targetId: target.id,
    skillId: skill.id,
  });

  if (skill.id === THIEN_KIEM_SKILL.id) {
    fighter.autoAttack = false;
    events.push({
      type: 'skySwordStart',
      tick: world.tick,
      actor: fighter.id,
      targetId: target.id,
      landTick: world.tick + THIEN_KIEM_DURATION,
    });
  }

  if (skill.id === THIEN_LOI_SKILL.id) {
    events.push({ type: 'thienLoiStart', tick: world.tick, actor: fighter.id, strikeTick: world.tick + THIEN_LOI_CHARGE_TICKS });
  }

  // 82: Starting any targeted skill/attack against an enemy hero immediately counts as hostile for tower aggro
  // (covers cancelled casts, kẹp skills, dashes, and skills that later miss/evade).
  if (
    !skill.selfAoE &&
    target.id !== fighter.id &&
    target.teamId !== fighter.teamId &&
    !isBossActor(target) &&
    !isStructureActor(target) &&
    !isMinionActor(target) &&
    !isMonsterActor(target)
  ) {
    recordTamLoHeroAggro(world, fighter, target, false);
  }

  revealBushAttackerOnAction(world, fighter, target);

  if (skill.effect?.type === 'poison') {
    resolveBaoDoc(world, fighter, skill.effect, events);
  }

  if (commitTick === 0) {
    triggerCommit(world, fighter, skill, events);
  }
}

/** Advance an active cast by 1 tick, committing at commitTick and ending at duration. */
export function advanceCast(
  world: World,
  fighter: FighterState,
  events: SimEvent[],
): void {
  if (!fighter.cast || !isFighterActive(fighter)) {
    return;
  }
  const skill = getSkillFor(fighter, fighter.cast.skillId, fighter.cast.targetId, Boolean(fighter.cast.tocKich), world.config.mode);
  if (!skill) {
    fighter.cast = null;
    fighter.state = 'idle';
    return;
  }

  fighter.cast.tick += 1;
  if (
    fighter.bpLowHp > 0 &&
    fighter.cast.tick <= BACH_PHONG_LOW_HP_TICKS &&
    fighter.hp > 0 &&
    fighter.hp < fighter.bpLowHp
  ) {
    fighter.bpLowHp = fighter.hp;
  }
  if (!fighter.cast.committed && fighter.cast.tick === skillTiming(skill, fighter.cast.variant).commitTick) {
    triggerCommit(world, fighter, skill, events);
  }
  if (fighter.cast.tick >= skill.duration) {
    fighter.cast = null;
    fighter.state = 'idle';
  }
}

function drinkHpPotion(world: World, fighter: FighterState, events: SimEvent[], auto: boolean): void {
  const before = fighter.hp;
  fighter.hp = Math.min(fighter.maxHp, fighter.hp + world.config.hpPotionHeal);
  if (Number.isFinite(fighter.hpPotions)) {
    fighter.hpPotions -= 1;
  }
  fighter.hpPotionCd = hpPotionCooldown(world, fighter, auto);
  events.push({
    type: 'potion',
    tick: world.tick,
    actor: fighter.id,
    kind: 'hp',
    amount: fighter.hp - before,
    ...(auto ? { auto: true } : {}),
  });
}

/**
 * Every alive fighter drinks an HP potion automatically whenever hurt, subject to the shared potion
 * cooldown and a stricter auto rate limit (AUTO_POTION_MIN_TICKS). Manual drinks are not rate-limited by it.
 */
/** Test hook: legacy tests disable auto-potion; production always leaves it on. */
let autoPotionEnabled = true;
export function setAutoPotionEnabled(on: boolean): void {
  autoPotionEnabled = on;
}

export function autoDrinkPotion(world: World, fighter: FighterState, events: SimEvent[]): void {
  if (!autoPotionEnabled) return;
  if (!isFighterActive(fighter) || fighter.hp >= fighter.maxHp) return;
  if (fighter.camDuocTicks > 0) return; // 16s Cấm Dược
  if (fighter.hpPotions <= 0 || fighter.hpPotionCd > 0 || fighter.autoPotionCd > 0) return;
  drinkHpPotion(world, fighter, events, true);
  fighter.autoPotionCd = AUTO_POTION_MIN_TICKS; // 0: only the shared cooldown gates auto-drink
}

/** Apply potion command in any alive state without interrupting active casts. */
export function handlePotionCommand(
  world: World,
  fighter: FighterState,
  kind: 'hp' | 'mp',
  events: SimEvent[],
): void {
  if (!isFighterActive(fighter) || world.phase === 'tlcWait') {
    return;
  }

  if (kind === 'hp') {
    if (fighter.hpPotions <= 0 || fighter.hpPotionCd > 0 || fighter.camDuocTicks > 0) {
      return;
    }
    drinkHpPotion(world, fighter, events, false);
    return;
  }

  if (fighter.mpPotions <= 0 || fighter.mpPotionCd > 0) {
    return;
  }
  const before = fighter.mp;
  fighter.mp = Math.min(fighter.maxMp, fighter.mp + world.config.mpPotionRestore);
  if (Number.isFinite(fighter.mpPotions)) {
    fighter.mpPotions -= 1;
  }
  fighter.mpPotionCd = potionCooldown(world);
  events.push({
    type: 'potion',
    tick: world.tick,
    actor: fighter.id,
    kind: 'mp',
    amount: fighter.mp - before,
  });
}

/**
 * Apply move command: clears queue/auto-attack; for normal attacks cancels anytime without whiff;
 * for skills whiffs before kẹp interval, stores kẹp damage inside interval, or defers move from commit onward.
 */
export function handleMoveCommand(
  world: World,
  fighter: FighterState,
  x: number,
  z: number,
  events: SimEvent[],
): void {
  if (!isFighterActive(fighter)) {
    return;
  }

  cancelRecall(world, fighter, events);
  fighter.queuedSkillId = null;
  fighter.queuedAim = null;
  fighter.autoAttack = false;
  fighter.chaseSkillId = null;
  fighter.docTanGapTicks = 0;
  fighter.docTanLastTargetId = null;

  const dest =
    world.config.mode === 'loiDai' && !world.config.arenaBounds
      ? clampToArena(x, z, world.config.arenaHalfSize)
      : clampToArenaBounds(x, z, getArenaBounds(world.config, isGateOpen(world)));

  if (fighter.cast !== null) {
    const skill = getSkillFor(fighter, fighter.cast.skillId, fighter.cast.targetId, Boolean(fighter.cast.tocKich), world.config.mode);
    if (skill?.uninterruptible) {
      fighter.rememberedMove = dest;
      return;
    }
    if (!skill || !skill.canKep) {
      const cancelTarget = findAnyCombatTarget(world, fighter.cast.targetId);
      if (
        cancelTarget &&
        cancelTarget.id !== fighter.id &&
        cancelTarget.teamId !== fighter.teamId &&
        !isBossActor(cancelTarget) &&
        !isStructureActor(cancelTarget) &&
        !isMinionActor(cancelTarget) &&
        !isMonsterActor(cancelTarget)
      ) {
        recordTamLoHeroAggro(world, fighter, cancelTarget, false);
      }
      events.push({
        type: 'cancel',
        tick: world.tick,
        actor: fighter.id,
        skillId: fighter.cast.skillId,
      });
      fighter.cast = null;
      fighter.rememberedMove = null;
      fighter.moveTarget = dest;
      fighter.state = 'move';
      return;
    }

    if (fighter.cast.committed) {
      fighter.rememberedMove = dest;
      return;
    }

    const windowStart = Math.max(0, skill.commitTick - kepWindowOf(skill, world.config));
    const kepCastTarget = findAnyCombatTarget(world, fighter.cast.targetId);
    if (
      kepCastTarget &&
      kepCastTarget.id !== fighter.id &&
      kepCastTarget.teamId !== fighter.teamId &&
      !isBossActor(kepCastTarget) &&
      !isStructureActor(kepCastTarget) &&
      !isMinionActor(kepCastTarget) &&
      !isMonsterActor(kepCastTarget)
    ) {
      // 82: Cancelling, whiffing, or kẹp-ing a skill aimed at an enemy hero triggers tower aggro immediately.
      recordTamLoHeroAggro(world, fighter, kepCastTarget, false);
    }
    if (fighter.cast.tick < windowStart) {
      events.push({
        type: 'whiff',
        tick: world.tick,
        actor: fighter.id,
        skillId: skill.id,
      });
      if (fighter.kepBank !== null) {
        const lostTargetId = fighter.kepBank.targetId;
        fighter.kepBank = null;
        events.push({
          type: 'kepLost',
          tick: world.tick,
          actor: fighter.id,
          targetId: lostTargetId,
          reason: 'whiff',
        });
      }
    } else {
      const castTargetId = fighter.cast.targetId;
      const target = findAnyCombatTarget(world, castTargetId);
      const targetFighter =
        target && !isBossActor(target) && !isStructureActor(target) && !isMinionActor(target) && !isMonsterActor(target) ? target : null;
      if (target && isStructureActor(target)) {
        events.push({
          type: 'cancel',
          tick: world.tick,
          actor: fighter.id,
          skillId: skill.id,
        });
      } else if (targetFighter && isFighterActive(targetFighter) && rollDodge(world, targetFighter)) {
        // Dodged kẹp attempt: does not count, bank neither grows nor is lost.
        applyDodgeReward(world, targetFighter, skillBaseTotal(skill, 0), events);
        events.push({
          type: 'kepDodge',
          tick: world.tick,
          actor: targetFighter.id,
          attackerId: fighter.id,
          skillId: skill.id,
        });
      } else if (target && isActorActive(target)) {
        if (fighter.kepBank !== null && fighter.kepBank.targetId !== castTargetId) {
          const prevTargetId = fighter.kepBank.targetId;
          fighter.kepBank = null;
          events.push({
            type: 'kepLost',
            tick: world.tick,
            actor: fighter.id,
            targetId: prevTargetId,
            reason: 'switch',
          });
        }
        if (fighter.kepBank === null) {
          fighter.kepBank = {
            targetId: castTargetId,
            count: 1,
            lastKepTick: world.tick,
          };
        } else {
          fighter.kepBank.count += 1;
          fighter.kepBank.lastKepTick = world.tick;
        }
        events.push({
          type: 'kep',
          tick: world.tick,
          actor: fighter.id,
          targetId: castTargetId,
          count: fighter.kepBank.count,
        });
        if (fighter.kepBank.count > fighter.stats.bestKep) {
          fighter.stats.bestKep = fighter.kepBank.count;
        }
      }
    }

    fighter.cast = null;
    fighter.rememberedMove = null;
    fighter.moveTarget = dest;
    fighter.state = 'move';
    return;
  }

  fighter.rememberedMove = null;
  fighter.moveTarget = dest;
  fighter.state = 'move';
}

/** Apply target command: selects an alive attackable enemy (rejects invulnerable structures and unseen targets unless click-locked). */
export function handleTargetCommand(
  world: World,
  fighter: FighterState,
  targetId: number,
  autoAttack: boolean = true,
  events?: SimEvent[],
  clicked: boolean = false,
): void {
  if (!isFighterActive(fighter) || world.phase === 'tlcWait' || targetId === fighter.id) {
    return;
  }
  if (isTamLoWardTargetId(targetId)) {
    // 26a: right-click an enemy Mắt canh the team sees -> basic-attack it.
    if (world.config.mode !== 'tamLo' || !canTamLoHeroTargetWard(world, fighter, findTamLoWardByTargetId(world, targetId))) return;
    fighter.targetId = targetId;
    fighter.clickLockId = null;
    fighter.autoAttack = autoAttack;
    if (autoAttack) {
      if (events) cancelRecall(world, fighter, events);
      else fighter.recallTicks = 0;
      fighter.rememberedMove = null;
      if (fighter.cast === null && fighter.state === 'move') {
        fighter.moveTarget = null;
        fighter.state = 'idle';
      }
    }
    return;
  }
  const target = findAnyCombatTarget(world, targetId);
  if (
    !target ||
    !isActorActive(target) ||
    target.teamId === fighter.teamId ||
    (isStructureActor(target) && isStructureInvulnerable(world, target))
  ) {
    return;
  }
  const visibleNormally = isActorVisibleToTeam(world, target, fighter.teamId);
  const isEnemyFighter =
    !isBossActor(target) && !isStructureActor(target) && !isMinionActor(target) && !isMonsterActor(target);
  const allowedByClick =
    !visibleNormally &&
    clicked &&
    isEnemyFighter &&
    isStealthedFrom(world, target, fighter.teamId) &&
    isActorVisibleWithoutStealth(world, target, fighter.teamId);
  if (!visibleNormally && !allowedByClick) {
    return;
  }

  fighter.targetId = targetId;
  fighter.clickLockId = allowedByClick ? targetId : null;
  fighter.autoAttack = autoAttack;
  if (autoAttack) {
    if (events) cancelRecall(world, fighter, events);
    else fighter.recallTicks = 0;
    fighter.rememberedMove = null;
    if (fighter.cast === null && fighter.state === 'move') {
      fighter.moveTarget = null;
      fighter.state = 'idle';
    }
  }
}

/** Apply skill command: queue during cast/cooldown, chase if out of range, or cast immediately. */
/** Skill id cast by auto attack / the 'normal' command: F1 for `normalIsF1` characters (Bách Phong), else 'normal'. */
export function normalSkillIdOf(fighter: { readonly characterId?: string | null }, balance?: BalanceId): string {
  const ch = getCharacter(fighter.characterId, balance);
  return ch.normalIsF1 ? (ch.skills[0] ?? 'normal') : 'normal';
}

export function handleSkillCommand(
  world: World,
  fighter: FighterState,
  skillIdIn: string,
  events: SimEvent[],
): void {
  if (!isFighterActive(fighter) || world.phase === 'tlcWait') {
    return;
  }
  const skillId = skillIdIn === 'normal' ? normalSkillIdOf(fighter, world.config.balance) : skillIdIn;
  const skill = getSkillFor(fighter, skillId, undefined, undefined, world.config.mode);
  if (!skill || skill.aimSkill) {
    return;
  }
  if (skillId !== 'normal' && !getCharacter(fighter.characterId, world.config.balance, world.config.mode).skills.includes(skillId)) {
    return;
  }
  // 92: reject cleanly below required level (no cancel, no queue, no cooldown, no MP spent).
  if (isSkillLockedByLevel(fighter, skill)) {
    return;
  }

  // 90a: F2 Bạo Độc requires at least 1 Độc tán pellet; reject cleanly without cancelling action or spending cooldown.
  if (skillId === 'baoDoc' && fighter.docTan < 1) {
    return;
  }

  // 93c: Bách Phong F3 U Minh Cốt Trận (Tam Lộ only, instant toggle, 0.5s anti-flicker debounce).
  // Turning OFF works even while rooted / casting / recalling / invulnerable; never cancels current actions.
  if (skillId === 'cotTran') {
    if (world.config.mode !== 'tamLo') return;
    if (getSkillCooldown(fighter, skillId) > 0) return;
    if (fighter.cotTranOn) {
      fighter.cotTranOn = false;
      fighter.cotTranDrainPhase = 0;
      fighter.cooldowns[skillId] = COT_TRAN_TOGGLE_CD_TICKS;
      events.push({ type: 'cotTranToggle', tick: world.tick, actor: fighter.id, active: false, reason: 'manual' });
      return;
    }
    if (fighter.hp < COT_TRAN_MIN_HP || fighter.rootTicks > 0 || isSubSkillTeleportBusy(fighter) || fighter.inv.invulnTicks > 0) {
      return;
    }
    fighter.cotTranOn = true;
    if (fighter.cotTranPulseCd <= 0) {
      // +1 so end-of-tick decrement leaves exactly COT_TRAN_PULSE_INTERVAL_TICKS (12) ticks until first pulse.
      fighter.cotTranPulseCd = COT_TRAN_PULSE_INTERVAL_TICKS + 1;
    }
    fighter.cooldowns[skillId] = COT_TRAN_TOGGLE_CD_TICKS;
    events.push({ type: 'cotTranToggle', tick: world.tick, actor: fighter.id, active: true, reason: 'manual' });
    return;
  }

  // 107: Đại Phu F4 is never queued on its long cooldown, nor wasted while no enemy hero is alive.
  if (
    skill.effect?.type === 'thienLoi' &&
    (getSkillCooldown(fighter, skillId) > 0 || !world.fighters.some((f) => f.teamId !== fighter.teamId && isFighterActive(f)))
  ) {
    return;
  }

  if (!skill.heroOnly) {
    cancelRecall(world, fighter, events);
  }

  if (skill.instantBuff) {
    if (skill.effect?.type === 'tangHinh') {
      // 90a F4 Tàng Hình: instant stealth, keeps movement running; blocked while rooted, teleporting, or in uninterruptible cast.
      if (
        getSkillCooldown(fighter, skillId) > 0 ||
        fighter.mp < skill.mpCost ||
        fighter.rootTicks > 0 ||
        isSubSkillTeleportBusy(fighter)
      ) {
        return;
      }
      if (fighter.cast !== null) {
        const activeSkill = getSkillFor(fighter, fighter.cast.skillId, fighter.cast.targetId, Boolean(fighter.cast.tocKich), world.config.mode);
        if (activeSkill?.uninterruptible) {
          // Pressed in the middle of a blow (F1 repeats without a pause): starts as soon as that blow ends.
          fighter.queuedSkillId = skillId;
          events.push({ type: 'queued', tick: world.tick, actor: fighter.id, skillId });
          return;
        }
      }
      startStealth(world, fighter, skill, skill.effect.durationTicks, events);
      return;
    }
    // 16f F5 Kinh Công: instant self-buff. Never touches cast/move/target/chase state, never queued.
    if (
      getSkillCooldown(fighter, skillId) > 0 ||
      fighter.mp < skill.mpCost ||
      (world.config.mode === 'theLucChien' && (fighter.tier === 'normal' || fighter.tier === 'easy'))
    ) {
      return;
    }
    if (skill.effect?.type === 'kinhCong') {
      breakStealth(world, fighter, 'action', events);
      fighter.kinhCongTicks = skill.effect.durationTicks;
    } else if (skill.effect?.type === 'cuongKhi') {
      breakStealth(world, fighter, 'action', events);
      const amount = Math.round(fighter.hp * skill.effect.hpRatio);
      fighter.cuongKhiAmount = amount;
      fighter.cuongKhiTicks = amount > 0 ? skill.effect.durationTicks : 0;
      events.push({ type: 'cuongKhiStart', tick: world.tick, actor: fighter.id, amount });
    } else if (skill.effect?.type === 'longQuyen') {
      if (world.config.mode !== 'tamLo') return;
      breakStealth(world, fighter, 'action', events);
      if (fighter.longQuyenHpBonus > 0) {
        fighter.maxHp = Math.max(1, fighter.maxHp - fighter.longQuyenHpBonus);
        fighter.hp = Math.min(fighter.hp, fighter.maxHp);
      }
      const hpBonus = Math.round(fighter.maxHp * skill.effect.hpRatio);
      fighter.longQuyenHpBonus = hpBonus;
      fighter.maxHp += hpBonus;
      fighter.hp = Math.min(fighter.maxHp, fighter.hp + hpBonus);
      fighter.longQuyenTicks = skill.effect.durationTicks;
      events.push({ type: 'longQuyenStart', tick: world.tick, actor: fighter.id, hpBonus });
    }
    fighter.mp -= skill.mpCost;
    fighter.cooldowns[skillId] = tamLoItemCooldown(world, fighter, skill.cooldown);
    revealBushAttackerOnAction(world, fighter, null);
    return;
  }

  // A waiting F4 Tàng Hình, F2 Xuyên Vân Tiễn, or F2 Thiên Kiếm Giáng is not pushed out by the repeated basic attack.
  if (fighter.queuedSkillId === 'tangHinh' && (skillId === 'nhatKich' || skillId === 'normal')) return;
  if (fighter.queuedSkillId === 'xuyenVanTien' && (skillId === 'lienTien' || skillId === 'normal')) return;
  if (fighter.queuedSkillId === 'thienKiem' && (skillId === 'kiemPhap' || skillId === 'normal')) return;
  if (fighter.queuedSkillId === THIEN_LOI_SKILL.id && (skillId === 'thanChuong' || skillId === 'normal')) return;
  if (skill.heroOnly) {
    const heroTarget = isValidEnemyHeroTarget(world, fighter, fighter.targetId);
    if (!heroTarget) return;
    if (getSkillCooldown(fighter, skillId) > 0) return;
    if (fighter.cast !== null) {
      const activeSkill = getSkillFor(fighter, fighter.cast.skillId, fighter.cast.targetId, Boolean(fighter.cast.tocKich), world.config.mode);
      if (activeSkill?.heroOnly) return;
      fighter.queuedSkillId = skillId;
      fighter.rememberedMove = null;
      events.push({ type: 'queued', tick: world.tick, actor: fighter.id, skillId });
      return;
    }
    if (fighter.mp < skill.mpCost) {
      events.push({ type: 'noMp', tick: world.tick, actor: fighter.id, skillId });
      return;
    }
    cancelRecall(world, fighter, events);
    fighter.queuedSkillId = null;
    fighter.moveTarget = null;
    fighter.rememberedMove = null;
    fighter.autoAttack = false;
    if (distanceBetween(fighter, heroTarget) <= THIEN_KIEM_RANGE + RANGE_EPSILON) {
      startCast(world, fighter, heroTarget, skill, events);
    } else {
      fighter.chaseSkillId = skillId;
      fighter.state = 'chase';
    }
    return;
  }
  if (fighter.cast !== null) {
    const activeSkill = getSkillFor(fighter, fighter.cast.skillId, fighter.cast.targetId, Boolean(fighter.cast.tocKich), world.config.mode);
    if (activeSkill?.uninterruptible && skillId === fighter.cast.skillId) {
      return;
    }
    fighter.queuedSkillId = skillId;
    fighter.rememberedMove = null;
    events.push({
      type: 'queued',
      tick: world.tick,
      actor: fighter.id,
      skillId,
    });
    return;
  }

  if (fighter.mp < skill.mpCost) {
    events.push({
      type: 'noMp',
      tick: world.tick,
      actor: fighter.id,
      skillId,
    });
    return;
  }

  if (!skill.selfAoE && isTamLoWardTargetId(fighter.targetId)) {
    // 26a/33a: a damaging targeted skill on a locked enemy ward = one ward hit (queues on cooldown like normal targets).
    const ward = findTamLoWardByTargetId(world, fighter.targetId);
    if (!canTamLoHeroTargetWard(world, fighter, ward) || skill.hits.length === 0) return;
    if (getSkillCooldown(fighter, skillId) > 0) {
      fighter.queuedSkillId = skillId;
      fighter.moveTarget = null;
      fighter.rememberedMove = null;
      fighter.chaseSkillId = null;
      fighter.state = 'idle';
      events.push({ type: 'queued', tick: world.tick, actor: fighter.id, skillId });
      return;
    }
    fighter.queuedSkillId = null;
    fighter.moveTarget = null;
    fighter.rememberedMove = null;
    if (isWardInCastRange(world, fighter, ward, skill)) startWardCast(world, fighter, ward, skill, events);
    else {
      fighter.chaseSkillId = skillId;
      fighter.state = 'chase';
    }
    return;
  }

  // 28 Tam Lộ: with no valid target, only an enemy inside this skill's range is auto-picked (else nothing happens).
  const target = skill.selfAoE ? null : resolveTarget(world, fighter, skill);
  if (!target && !skill.selfAoE) {
    return;
  }

  if (getSkillCooldown(fighter, skillId) > 0) {
    fighter.queuedSkillId = skillId;
    fighter.moveTarget = null;
    fighter.rememberedMove = null;
    fighter.chaseSkillId = null;
    fighter.state = 'idle';
    events.push({
      type: 'queued',
      tick: world.tick,
      actor: fighter.id,
      skillId,
    });
    return;
  }

  fighter.queuedSkillId = null;
  fighter.moveTarget = null;
  fighter.rememberedMove = null;

  if (skill.selfAoE || (target && canCastAtTarget(world, fighter, target, skill))) {
    startCast(world, fighter, target ?? fighter, skill, events);
  } else {
    fighter.chaseSkillId = skillId;
    fighter.state = 'chase';
  }
}

/** 26a: `skill` reaches the ward from the fighter's position (range + ward body). */
function isWardInCastRange(world: World, fighter: FighterState, ward: TamLoWardState, skill: SkillDef): boolean {
  return distanceBetween(fighter, ward) <= effectiveRange(fighter, skill, world.config.balance, world.config.mode) + TAM_LO_WARD_RADIUS + RANGE_EPSILON;
}

/** 26a: start a cast aimed at an enemy ward (no procs; the commit lands one ward hit). */
function startWardCast(world: World, fighter: FighterState, ward: TamLoWardState, skill: SkillDef, events: SimEvent[]): void {
  if (fighter.mp < skill.mpCost) return;
  breakStealth(world, fighter, 'action', events);
  if (skill.id === 'normal' || skill.id === 'nhatKich') {
    fighter.docTanGapTicks = 0;
    fighter.docTanLastTargetId = fighter.targetId;
  } else {
    fighter.docTanGapTicks = 0;
    fighter.docTanLastTargetId = null;
  }
  if (!world.config.unlimitedMp) fighter.mp -= skill.mpCost;
  if (skill.cooldown > 0) fighter.cooldowns[skill.id] = tamLoItemCooldown(world, fighter, skill.cooldown);
  fighter.facing = facingToward(fighter.x, fighter.z, ward.x, ward.z, fighter.facing);
  fighter.moveTarget = null;
  fighter.rememberedMove = null;
  fighter.chaseSkillId = null;
  const targetId = fighter.targetId!;
  const commitTick = skillTiming(skill, 0).commitTick;
  fighter.state = commitTick === 0 ? 'recovery' : 'startup';
  fighter.cast = { skillId: skill.id, targetId, tick: 0, committed: false, procs: [], variant: 0 };
  fighter.bpLowHp = 0;
  if (world.config.mode === 'tamLo' && skill.id === 'daoPhap' && fighter.nhietDan > 0) {
    fighter.nhietDanDecayTicks = TAM_LO_NHIET_DAN_DECAY_TICKS;
  }
  events.push({ type: 'castStart', tick: world.tick, actor: fighter.id, targetId, skillId: skill.id });
  if (getTamLoBushIndex(fighter.x, fighter.z) >= 0) revealActorToTeam(world, fighter, ward.teamId);
  if (commitTick === 0) triggerCommit(world, fighter, skill, events);
}

/** 26a: chase / basic-attack (or finish a chased skill on) the locked enemy ward. */
function updateWardAttack(world: World, fighter: FighterState, stepDist: number, events: SimEvent[]): void {
  const ward = findTamLoWardByTargetId(world, fighter.targetId);
  if (!canTamLoHeroTargetWard(world, fighter, ward)) {
    fighter.targetId = null;
    fighter.autoAttack = false;
    fighter.chaseSkillId = null;
    fighter.state = 'idle';
    return;
  }
  const skillId = fighter.state === 'chase' && fighter.chaseSkillId !== null ? fighter.chaseSkillId : normalSkillIdOf(fighter, world.config.balance);
  const skill = getSkillFor(fighter, skillId, undefined, undefined, world.config.mode);
  if (!skill || skill.hits.length === 0) {
    fighter.chaseSkillId = null;
    fighter.state = 'idle';
    return;
  }
  if (!isWardInCastRange(world, fighter, ward, skill)) {
    fighter.state = 'chase';
    fighter.chaseSkillId = skill.id;
    stepFighterToward(world, fighter, ward.x, ward.z, stepDist);
    if (!isWardInCastRange(world, fighter, ward, skill)) return;
  }
  if (skill.id === 'baoDoc' && fighter.docTan < 1) {
    fighter.chaseSkillId = null;
    fighter.state = 'idle';
    return;
  }
  if (getSkillCooldown(fighter, skill.id) > 0) {
    fighter.chaseSkillId = null;
    fighter.state = 'idle';
    return;
  }
  if (fighter.mp < skill.mpCost) {
    fighter.chaseSkillId = null;
    fighter.state = 'idle';
    events.push({ type: 'noMp', tick: world.tick, actor: fighter.id, skillId: skill.id });
    return;
  }
  startWardCast(world, fighter, ward, skill, events);
}

function attemptCastOrStop(
  world: World,
  fighter: FighterState,
  target: AnyCombatTarget,
  skill: SkillDef,
  events: SimEvent[],
): void {
  if (fighter.mp < skill.mpCost) {
    fighter.chaseSkillId = null;
    fighter.state = 'idle';
    events.push({
      type: 'noMp',
      tick: world.tick,
      actor: fighter.id,
      skillId: skill.id,
    });
    return;
  }
  if (skill.id === 'baoDoc' && fighter.docTan < 1) {
    fighter.chaseSkillId = null;
    fighter.state = 'idle';
    return;
  }
  if (getSkillCooldown(fighter, skill.id) > 0) {
    fighter.queuedSkillId = skill.id;
    fighter.chaseSkillId = null;
    fighter.state = 'idle';
    events.push({
      type: 'queued',
      tick: world.tick,
      actor: fighter.id,
      skillId: skill.id,
    });
    return;
  }
  startCast(world, fighter, target, skill, events);
}

/** Execute post-command movement, queued skills, chasing, and repeating auto-attacks. */
export function updateFighterAction(
  world: World,
  fighter: FighterState,
  events: SimEvent[],
): void {
  if (!isFighterActive(fighter) || fighter.cast !== null || fighter.recallTicks > 0 || fighter.inv.invulnTicks > 0 || isSubSkillTeleportBusy(fighter)) {
    return;
  }

  const stepDist =
    fighter.rootTicks > 0
      ? 0
      : ((fighter.kinhCongTicks > 0 ? fighter.moveSpeed * kinhCongSpeedMultOf(fighter) : fighter.moveSpeed) *
          (fighter.cuongKhiTicks > 0 ? CUONG_KHI_SPEED_MULT : 1) *
          (fighter.tangHinhTicks > 0 ? TANG_HINH_SPEED_MULT : 1) *
          tamLoItemSpeedMult(world, fighter)) /
        world.config.tickRate;

  if (fighter.queuedSkillId !== null) {
    const qSkill = getSkillFor(fighter, fighter.queuedSkillId, undefined, undefined, world.config.mode);
    if (!qSkill || isSkillLockedByLevel(fighter, qSkill) || (qSkill.id === 'baoDoc' && fighter.docTan < 1)) {
      fighter.queuedSkillId = null;
      fighter.queuedAim = null;
    } else if (qSkill.heroOnly) {
      fighter.queuedSkillId = null;
      if (getSkillCooldown(fighter, qSkill.id) === 0 && fighter.mp >= qSkill.mpCost) {
        const heroTarget = isValidEnemyHeroTarget(world, fighter, fighter.targetId);
        if (heroTarget) {
          fighter.autoAttack = false;
          if (distanceBetween(fighter, heroTarget) <= THIEN_KIEM_RANGE + RANGE_EPSILON) {
            startCast(world, fighter, heroTarget, qSkill, events);
            return;
          }
          fighter.state = 'chase';
          fighter.chaseSkillId = qSkill.id;
          fighter.moveTarget = null;
        }
      }
    } else if (qSkill.aimSkill) {
      const aim = fighter.queuedAim;
      fighter.queuedSkillId = null;
      fighter.queuedAim = null;
      if (
        aim !== null &&
        world.config.mode === 'tamLo' &&
        getCharacter(fighter.characterId, world.config.balance, world.config.mode).skills.includes(qSkill.id) &&
        getSkillCooldown(fighter, qSkill.id) === 0 &&
        fighter.mp >= qSkill.mpCost &&
        fighter.rootTicks === 0 &&
        !isSubSkillTeleportBusy(fighter)
      ) {
        startAimCast(world, fighter, qSkill, aim.dx, aim.dz, events);
        return;
      }
    } else if (qSkill.effect?.type === 'tangHinh') {
      fighter.queuedSkillId = null;
      if (getSkillCooldown(fighter, qSkill.id) === 0 && fighter.mp >= qSkill.mpCost && fighter.rootTicks === 0 && !isSubSkillTeleportBusy(fighter)) {
        startStealth(world, fighter, qSkill, qSkill.effect.durationTicks, events);
        return;
      }
    } else {
      const cd = getSkillCooldown(fighter, qSkill.id);
      if (cd === 0) {
        fighter.queuedSkillId = null;
        if (fighter.mp < qSkill.mpCost) {
          events.push({
            type: 'noMp',
            tick: world.tick,
            actor: fighter.id,
            skillId: qSkill.id,
          });
          if (fighter.state === 'chase') {
            fighter.state = 'idle';
            fighter.chaseSkillId = null;
          }
        } else {
          if (qSkill.selfAoE) {
            startCast(world, fighter, fighter, qSkill, events);
            return;
          }
          if (isTamLoWardTargetId(fighter.targetId)) {
            const ward = findTamLoWardByTargetId(world, fighter.targetId);
            if (canTamLoHeroTargetWard(world, fighter, ward) && qSkill.hits.length > 0) {
              if (isWardInCastRange(world, fighter, ward, qSkill)) {
                startWardCast(world, fighter, ward, qSkill, events);
                return;
              }
              fighter.state = 'chase';
              fighter.chaseSkillId = qSkill.id;
              fighter.moveTarget = null;
              return;
            }
          }
          const target = resolveTarget(world, fighter, qSkill);
          if (target) {
            if (canCastAtTarget(world, fighter, target, qSkill)) {
              startCast(world, fighter, target, qSkill, events);
              return;
            }
            fighter.state = 'chase';
            fighter.chaseSkillId = qSkill.id;
            fighter.moveTarget = null;
          }
        }
      } else if (fighter.state !== 'move') {
        if (!qSkill.selfAoE) {
          const target = resolveTarget(world, fighter, qSkill);
          if (target && !canCastAtTarget(world, fighter, target, qSkill)) {
            fighter.state = 'chase';
            stepFighterToward(world, fighter, target.x, target.z, stepDist);
            return;
          }
        }
        fighter.state = 'idle';
        return;
      }
    }
  }

  if (fighter.rememberedMove !== null) {
    fighter.moveTarget = fighter.rememberedMove;
    fighter.rememberedMove = null;
    fighter.state = 'move';
  }

  if (fighter.state === 'move' && fighter.moveTarget !== null) {
    const arrived = stepFighterToward(
      world,
      fighter,
      fighter.moveTarget.x,
      fighter.moveTarget.z,
      stepDist,
    );
    if (arrived) {
      fighter.moveTarget = null;
      fighter.state = 'idle';
    }
    return;
  }

  if (isTamLoWardTargetId(fighter.targetId) && (fighter.state === 'chase' || (fighter.state === 'idle' && fighter.autoAttack))) {
    updateWardAttack(world, fighter, stepDist, events);
    return;
  }

  if (fighter.state === 'chase' && fighter.chaseSkillId !== null) {
    const skill = getSkillFor(fighter, fighter.chaseSkillId, undefined, undefined, world.config.mode);
    if (skill?.heroOnly) {
      if (isSkillLockedByLevel(fighter, skill) || getSkillCooldown(fighter, skill.id) > 0) {
        fighter.chaseSkillId = null;
        fighter.state = 'idle';
        return;
      }
      const heroTarget = isValidEnemyHeroTarget(world, fighter, fighter.targetId);
      if (!heroTarget) {
        fighter.chaseSkillId = null;
        fighter.state = 'idle';
        return;
      }
      fighter.autoAttack = false;
      if (distanceBetween(fighter, heroTarget) <= THIEN_KIEM_RANGE + RANGE_EPSILON) {
        attemptCastOrStop(world, fighter, heroTarget, skill, events);
        return;
      }
      stepFighterToward(world, fighter, heroTarget.x, heroTarget.z, stepDist);
      if (distanceBetween(fighter, heroTarget) <= THIEN_KIEM_RANGE + RANGE_EPSILON) {
        attemptCastOrStop(world, fighter, heroTarget, skill, events);
      }
      return;
    }
    const target = resolveTarget(world, fighter, skill);
    if (!skill || !target) {
      fighter.chaseSkillId = null;
      fighter.state = 'idle';
      return;
    }
    if (canCastAtTarget(world, fighter, target, skill)) {
      attemptCastOrStop(world, fighter, target, skill, events);
      return;
    }
    stepFighterToward(world, fighter, target.x, target.z, stepDist);
    if (canCastAtTarget(world, fighter, target, skill)) {
      attemptCastOrStop(world, fighter, target, skill, events);
    }
    return;
  }

  if (fighter.state === 'idle' && fighter.autoAttack && fighter.targetId !== null) {
    const normalSkill = getSkillFor(fighter, normalSkillIdOf(fighter, world.config.balance), undefined, undefined, world.config.mode);
    const target = resolveTarget(world, fighter);
    if (!normalSkill || !target) {
      return;
    }
    if (canCastAtTarget(world, fighter, target, normalSkill)) {
      attemptCastOrStop(world, fighter, target, normalSkill, events);
      return;
    }
    fighter.state = 'chase';
    fighter.chaseSkillId = normalSkill.id;
    stepFighterToward(world, fighter, target.x, target.z, stepDist);
    if (canCastAtTarget(world, fighter, target, normalSkill)) {
      attemptCastOrStop(world, fighter, target, normalSkill, events);
    }
  }
}

/** Enter Nộ right away (hit counter reset, 30s timer). */
function startRage(world: World, f: FighterState, events: SimEvent[]): void {
  f.rageHits = 0;
  f.rageTicks = modeTicks(world.config.mode, RAGE_DURATION_TICKS);
  f.noTamTicks = 0; // 16s: real Nộ replaces the temporary one
  if (world.config.balance === 'v2') {
    // 16s Cung thủ: the shield cap rises x1.2 and +70 (x tier) is added right away.
    const burst = rageShieldBurstOf(world.config, f.characterId, f.tier);
    if (burst > 0) f.shield = Math.min(maxShieldOf(world.config, f.characterId, f.tier, true), f.shield + burst);
  }
  events.push({ type: 'rageStart', tick: world.tick, actor: f.id });
}

/** Add `amount` hits to the Nộ counter (only while not raging); reaching the threshold starts Nộ. */
function addRageHits(world: World, f: FighterState, amount: number, events: SimEvent[]): void {
  if (f.rageTicks > 0) return;
  f.rageHits += amount;
  if (f.rageHits >= rageHitThresholdOf(world.config.mode)) startRage(world, f, events);
}

/** One RNG draw against `chance` (already rage/tier adjusted by the caller). */
function rollChance(world: World, chance: number): boolean {
  const roll = nextRandom(world.rngState);
  world.rngState = roll.nextState;
  return roll.value < chance;
}

export function finalizeFighterDeath(
  world: World,
  victim: FighterState,
  attackerId: number,
  events: SimEvent[],
): void {
  const attacker = findFighter(world, attackerId);
  victim.stats.deaths += 1;
  if (attacker) attacker.stats.kills += 1;
  if (world.config.mode === 'theLucChien') {
    const pts = TLC_TIER_POINTS[victim.tier];
    if (attacker && attacker.teamId !== victim.teamId) {
      world.scores[attacker.teamId] += pts;
      attacker.stats.contribution += pts;
    }
    victim.respawnTicks = TLC_RESPAWN_DEAD_TICKS + tlcRespawnHiddenTicks(victim.tier);
  } else if (world.config.mode === 'tamLo') {
    victim.respawnTicks = tamLoRespawnTicks(victim.level);
  }
  victim.state = 'dead';
  victim.cast = null;
  victim.queuedSkillId = null;
  victim.queuedAim = null;
  victim.moveTarget = null;
  victim.rememberedMove = null;
  victim.chaseSkillId = null;
  victim.autoAttack = false;
  victim.hoiXuanZoneTicks = 0;
  victim.kinhCongTicks = 0;
  // 90a: docTan / docTanTicks persist across death; kill grants +1 pellet (capped at 5) to the killer only.
  victim.docTanGapTicks = 0;
  victim.docTanLastTargetId = null;
  breakStealth(world, victim, 'death', events);
  for (const other of world.fighters) {
    if (other.clickLockId === victim.id) other.clickLockId = null;
  }
  if (attacker && attacker.id !== victim.id && attacker.teamId !== victim.teamId) {
    grantDocTan(world, attacker, DOC_TAN_PER_KILL, 'kill', events);
  }
  victim.recallTicks = 0;
  if (victim.cuongKhiAmount > 0 || victim.cuongKhiTicks > 0) {
    victim.cuongKhiAmount = 0;
    victim.cuongKhiTicks = 0;
    events.push({ type: 'cuongKhiEnd', tick: world.tick, actor: victim.id, reason: 'death' });
  }
  if (victim.longQuyenTicks > 0 || victim.longQuyenHpBonus > 0) {
    if (victim.longQuyenHpBonus > 0) {
      victim.maxHp = Math.max(1, victim.maxHp - victim.longQuyenHpBonus);
    }
    victim.longQuyenHpBonus = 0;
    victim.longQuyenTicks = 0;
    events.push({ type: 'longQuyenEnd', tick: world.tick, actor: victim.id, reason: 'death' });
  }
  if (victim.cotTranOn) {
    if (world.config.mode === 'tamLo' && world.phase === 'fighting') {
      // Max 1 remnant zone per fighter; replace any previous remnant owned by this fighter.
      world.cotTranZones = world.cotTranZones.filter((z) => z.ownerId !== victim.id);
      world.cotTranZones.push({
        id: world.nextCotTranZoneId++,
        ownerId: victim.id,
        teamId: victim.teamId,
        x: victim.x,
        z: victim.z,
        level: victim.level,
        ticksLeft: COT_TRAN_REMNANT_TICKS,
        pulseCd: victim.cotTranPulseCd > 0 ? victim.cotTranPulseCd : COT_TRAN_PULSE_INTERVAL_TICKS,
      });
    }
    victim.cotTranOn = false;
    victim.cotTranPulseCd = 0;
    victim.cotTranDrainPhase = 0;
    events.push({ type: 'cotTranToggle', tick: world.tick, actor: victim.id, active: false, reason: 'death' });
  }
  clearV2Effects(victim);
  if (world.config.mode === 'tamLo') {
    clearTamLoItemTimers(victim);
    clearTamLoSubSkillTimersOnDeath(victim);
  }
  if (world.config.mode === 'tamLo') recordTamLoAssistEvents(world, events);
  const assists = world.config.mode === 'tamLo' ? collectTamLoAssists(world, victim, attackerId) : [];
  for (const id of assists) {
    const a = findFighter(world, id);
    if (a) a.stats.assists += 1;
  }
  events.push({
    type: 'death',
    tick: world.tick,
    actor: victim.id,
    killerId: attackerId,
    ...(assists.length > 0 ? { assists } : {}),
  });
  if (world.config.mode === 'tamLo') {
    awardTamLoKillXp(world, victim, attackerId, assists, events);
    awardTamLoKillGold(world, victim, attackerId, events, assists);
  }
  if (world.config.mode !== 'theLucChien' && world.config.mode !== 'tamLo') {
    if (victim.rageTicks > 0) {
      victim.rageTicks = 0;
      events.push({ type: 'rageEnd', tick: world.tick, actor: victim.id });
    }
    victim.rageHits = 0;
  }
  clearKepBanksOnDeath(world, victim.id, events);
  clearTocKich(victim, world.tick, events);
  clearTocKichOnTargetUnavailable(world, victim.id, events);
  clearTamLoReferencesToTarget(world, victim.id);
}

/** Apply damage to a Tam Lộ minion and emit death (never awards kills or scores). */
export function applyDamageToMinion(
  world: World,
  minion: MinionState,
  attackerId: number,
  dmg: number,
  events: SimEvent[],
): void {
  if (!isMinionActive(minion)) return;
  minion.hp = Math.max(0, minion.hp - dmg);
  if (world.config.hitReactTicks > 0) {
    minion.hitReactTicks = world.config.hitReactTicks;
  }
  const attacker = findFighter(world, attackerId);
  if (attacker) {
    attacker.stats.damage += dmg;
  }
  if (minion.hp <= 0) {
    clearKepBanksOnDeath(world, minion.id, events);
    clearTocKichOnTargetUnavailable(world, minion.id, events);
    clearTamLoReferencesToTarget(world, minion.id);
    events.push({
      type: 'death',
      tick: world.tick,
      actor: minion.id,
      killerId: attackerId,
    });
    awardTamLoMinionXp(world, minion, attackerId, events);
    awardTamLoMinionGold(world, minion, attackerId, events);
  }
}

/** Direct non-fighter damage onto a fighter (tower shot, minion attack, or enemy fountain laser). */
export function dealNonFighterDamageToFighter(
  world: World,
  attackerId: number,
  victim: FighterState,
  dmg: number,
  skillId: 'towerShot' | 'minionMelee' | 'minionRanged' | 'minionSiege' | 'fountain' | 'monsterHit' | 'monsterSlam',
  events: SimEvent[],
): void {
  if (!isFighterActive(victim) || dmg <= 0) return;
  if (victim.inv.invulnTicks > 0 || isSubSkillTeleportFlying(victim)) return; // 16am Kim Chung Tráo / 70 TP flight
  if (skillId === 'fountain') {
    cancelRecall(world, victim, events);
    const preHp = victim.hp;
    victim.hp = Math.max(0, victim.hp - dmg);
    if (victim.hp <= 0) {
      finalizeFighterDeath(world, victim, attackerId, events);
    } else if (victim.hp < preHp) {
      breakStealth(world, victim, 'damage', events);
    }
    return;
  }
  dealHitOutcome(
    world,
    {
      id: world.nextHitId++,
      attackerId,
      targetId: victim.id,
      skillId,
      hitIndex: 0,
      triggerTick: world.tick,
      baseDamage: dmg,
      multiplier: 1,
      bonus: 0,
      procs: [],
      noDodge: true,
    },
    events,
  );
}

/**
 * Damage taken by a fighter. 16r order inside this function (v2 passives; v1 characters have none of them):
 * 1. shield absorbs `absorb` (35%/40%) of the damage, the rest (and any overflow) goes to HP;
 * 2. lethal -> Bất Tử / Tái Sinh roll;
 * 3. survivors: Hồi Khiên, Hồi Huyết / Hồi Khí heals, Uất Khí points, then the Nộ counter (hit weight) and Tỉnh Nộ.
 */
export function applyDamageAndCheckDeath(
  world: World,
  victim: FighterState,
  attackerId: number,
  dmg: number,
  events: SimEvent[],
  /** 16s: damage over time / direct add-ons (Chảy Máu, Ấn Sát burst): shield, Bất Tử and death apply, but no being-hit reactions. */
  dot = false,
  /** 16af: non-fighter sources (minions/towers) skip hit-triggered hero passives (shield refill/healOnHit/uatKhi/rage). */
  fromNonFighter = false,
  /** 90a: whether this damage breaks Ninja's F4 Tàng Hình stealth (defaults to `!dot`, so old DoT ticks keep stealth). */
  breakStealthOnHit = !dot,
): void {
  const preHpAll = victim.hp;
  const preShieldAll = victim.shield;
  const preBarrierAll = victim.subSkills?.barrierAmount ?? 0;
  const prePhuAll = victim.inv.phuShield;
  const attackerRef = findFighter(world, attackerId);
  const isEnemyDamage = attackerRef ? attackerRef.teamId !== victim.teamId : attackerId !== victim.id;
  if (dmg > 0) {
    if (victim.inv.invulnTicks > 0 || isSubSkillTeleportFlying(victim)) return; // 16am Kim Chung Tráo / 70 TP flight
    cancelRecall(world, victim, events);
    // 91a Quyền Sư F4 Cuồng Khí virtual HP absorbs 100% BEFORE every other shield/HP (including DoTs).
    if (victim.cuongKhiAmount > 0) {
      const ckAbsorb = Math.min(victim.cuongKhiAmount, dmg);
      victim.cuongKhiAmount -= ckAbsorb;
      dmg -= ckAbsorb;
      if (victim.cuongKhiAmount === 0) {
        // 95: only the virtual HP is gone; size, reach and the other F4 effects run until the timer ends.
        events.push({ type: 'cuongKhiEnd', tick: world.tick, actor: victim.id, reason: 'broken' });
      }
      if (dmg <= 0) {
        if (breakStealthOnHit && isEnemyDamage) {
          breakStealth(world, victim, 'damage', events);
        }
        return;
      }
    }
    if (world.config.mode === 'tamLo') {
      victim.inv.idleTicks = 0;
      if (attackerRef !== undefined || findStructure(world, attackerId) !== undefined) victim.inv.calmTicks = 0;
      // 70 Giáp Ảo Cá Nhân temporary shield soaks first.
      if (victim.subSkills && victim.subSkills.barrierAmount > 0) {
        const bSoak = Math.min(victim.subSkills.barrierAmount, dmg);
        victim.subSkills.barrierAmount -= bSoak;
        dmg -= bSoak;
        if (dmg <= 0) {
          if (breakStealthOnHit && isEnemyDamage && victim.subSkills.barrierAmount < preBarrierAll) {
            breakStealth(world, victim, 'damage', events);
          }
          return;
        }
      }
      // 16am Hộ Mệnh Phù temporary shield soaks next.
      if (victim.inv.phuShield > 0) {
        const soak = Math.min(victim.inv.phuShield, dmg);
        victim.inv.phuShield -= soak;
        dmg -= soak;
        if (dmg <= 0) {
          if (breakStealthOnHit && isEnemyDamage && victim.inv.phuShield < prePhuAll) {
            breakStealth(world, victim, 'damage', events);
          }
          return;
        }
      }
    }
  }
  const victimDef = getCharacter(victim.characterId, world.config.balance, world.config.mode);
  const preHp = victim.hp;
  const preShield = victim.shield;
  let hpDmg = dmg;
  if (victimDef.shield && dmg > 0 && victim.shield >= 1) {
    const absorbed = Math.min(Math.floor(victim.shield), Math.round(dmg * victimDef.shield.absorb));
    if (absorbed > 0) {
      victim.shield = Math.max(0, victim.shield - absorbed);
      hpDmg = dmg - absorbed;
      events.push({
        type: 'proc',
        tick: world.tick,
        actor: victim.id,
        procId: victimDef.shield.id,
        targetId: victim.id,
        dmg: absorbed,
      });
    }
  }
  victim.hp = Math.max(0, victim.hp - hpDmg);
  if (world.config.hitReactTicks > 0) {
    victim.hitReactTicks = world.config.hitReactTicks;
  }

  const attacker = findFighter(world, attackerId);
  if (attacker) {
    attacker.stats.damage += dmg;
  }

  // 16l Bách Phong passive Bất tử (16r: Kiếm khách v2 Tái Sinh): a lethal hit is survived at `undying.hp`
  // (tier-scaled) with a Nộ/tier-adjusted roll.
  const undying = victim.hp <= 0 && victim.phaKhiTicks === 0 ? victimDef.undying : undefined; // 16s Phá Khí: no Bất Tử / Tái Sinh
  if (undying && victim.hp <= 0) {
    const roll = nextRandom(world.rngState);
    world.rngState = roll.nextState;
    if (roll.value < scaledProcChance(undying.chance, victim, 'avoid')) {
      const hpMult = world.config.mode === 'theLucChien' ? TLC_TIER_HP_MULT[victim.tier] : 1;
      victim.hp = Math.max(1, Math.min(victim.maxHp, Math.round(undying.hp * hpMult)));
      events.push({
        type: 'proc',
        tick: world.tick,
        actor: victim.id,
        procId: undying.procId ?? BACH_PHONG_UNDYING_PROC,
        targetId: victim.id,
      });
    }
  }

  if (victim.hp <= 0) {
    finalizeFighterDeath(world, victim, attackerId, events);
    return;
  }
  if (victim.cotTranOn && victim.hp < COT_TRAN_MIN_HP) {
    victim.cotTranOn = false;
    victim.cotTranPulseCd = 0;
    victim.cotTranDrainPhase = 0;
    events.push({ type: 'cotTranToggle', tick: world.tick, actor: victim.id, active: false, reason: 'lowHp' });
  }
  if (
    breakStealthOnHit &&
    victim.tangHinhTicks > 0 &&
    isEnemyDamage &&
    (victim.hp < preHpAll ||
      victim.shield < preShieldAll ||
      (victim.subSkills?.barrierAmount ?? 0) < preBarrierAll ||
      victim.inv.phuShield < prePhuAll)
  ) {
    breakStealth(world, victim, 'damage', events);
  }
  // 16am Hộ Mệnh Phù: below 30% max HP -> 25% max HP shield for 4s (60s cooldown).
  if (
    world.config.mode === 'tamLo' &&
    victim.inv.phuCd === 0 &&
    victim.hp < victim.maxHp * ITEM_PHU_HP_FRAC &&
    hasTamLoItem(victim, 'hoMenhPhu')
  ) {
    victim.inv.phuCd = ITEM_PHU_CD_TICKS;
    victim.inv.phuShield = Math.round(victim.maxHp * ITEM_PHU_SHIELD_PCT);
    victim.inv.phuShieldTicks = ITEM_PHU_SHIELD_TICKS;
    events.push({ type: 'proc', tick: world.tick, actor: victim.id, procId: 'hoMenhPhu', targetId: victim.id, dmg: victim.inv.phuShield });
  }
  if (dmg > 0 && !dot && !fromNonFighter) {
    // 16r: v2 reactions to being hit (all no-ops for v1 characters, which define none of them).
    // 16s Phá Khí: Hồi Khiên, hồi máu khi bị đánh, Uất Khí and Tỉnh Nộ are off (the Nộ counter still counts).
    const noPassives = victim.phaKhiTicks > 0;
    if (victimDef.shield && !noPassives) {
      const max = maxShieldOf(world.config, victim.characterId, victim.tier, victim.rageTicks > 0);
      const rf = victimDef.shield.refill;
      if (max > 0 && preShield < max * rf.belowFrac && rollChance(world, scaledProcChance(rf.chance, victim, 'avoid'))) {
        victim.shield = max;
        events.push({ type: 'proc', tick: world.tick, actor: victim.id, procId: rf.id, targetId: victim.id });
      }
    }
    if (victimDef.healOnHit && !noPassives) {
      for (const h of victimDef.healOnHit) {
        if (h.belowHpFrac !== undefined && !(preHp < victim.maxHp * h.belowHpFrac)) continue;
        if (!rollChance(world, scaledProcChance(h.chance, victim, 'avoid'))) continue;
        const heal = Math.min(h.maxHeal ?? Infinity, Math.round(dmg * h.ratio));
        const healed = Math.max(0, Math.min(victim.maxHp - victim.hp, tamLoHealAmount(victim, heal)));
        victim.hp += healed;
        events.push({ type: 'proc', tick: world.tick, actor: victim.id, procId: h.id, targetId: victim.id, heal: healed });
      }
    }
    if (victimDef.uatKhi && !noPassives && victim.uatKhi < victimDef.uatKhi.max && rollChance(world, scaledProcChance(victimDef.uatKhi.chance, victim, 'avoid'))) {
      victim.uatKhi += 1;
      events.push({ type: 'proc', tick: world.tick, actor: victim.id, procId: victimDef.uatKhi.id, targetId: victim.id });
    }
    if (victim.rageTicks === 0) {
      addRageHits(world, victim, victimDef.rage?.hitWeight ?? 1, events);
      if (victim.rageTicks === 0 && victimDef.rageOnHit && !noPassives && rollChance(world, scaledProcChance(victimDef.rageOnHit.chance, victim, 'avoid'))) {
        events.push({ type: 'proc', tick: world.tick, actor: victim.id, procId: victimDef.rageOnHit.id, targetId: victim.id });
        startRage(world, victim, events);
      }
    }
  }
}

/** 16r: when an attack of `attacker` is dodged, Quyền sư Khóa Chân may root the dodger. */
function onAttackDodged(world: World, attacker: FighterState, target: FighterState, events: SimEvent[]): void {
  const punish = getCharacter(attacker.characterId, world.config.balance, world.config.mode).dodgePunish;
  if (!punish || !isFighterActive(attacker) || !isFighterActive(target) || attacker.phaKhiTicks > 0) return;
  if (!rollChance(world, scaledProcChance(punish.chance, attacker, 'damage'))) return;
  target.rootTicks = Math.max(target.rootTicks, ccTicksFor(target, punish.rootTicks));
  events.push({ type: 'proc', tick: world.tick, actor: attacker.id, procId: punish.id, targetId: target.id });
  events.push({ type: 'status', tick: world.tick, actor: attacker.id, targetId: target.id, status: 'root' });
}

/**
 * 16r damage-reduction order for one landed hit (dodge/evade already failed):
 * 1. reflect (Phản đòn) is decided first on the full damage (done by the caller);
 * 2. immunity (Thiết Cốt, mult 0) ends the hit;
 * 3. every other percent reduction (Kim Thân, Hộ Thể, Thiết Bích, Nhu Thân, Khắc Chế) rolls in the character's list order
 *    and multiplies together (thresholds like Kim Thân use the unreduced incoming damage);
 * 4. then, in applyDamageAndCheckDeath: shield (35%) -> HP.
 */
function applyDefensePassives(
  world: World,
  target: FighterState,
  attacker: FighterState | undefined,
  dmg: number,
  events: SimEvent[],
): number {
  const defs = getCharacter(target.characterId, world.config.balance, world.config.mode).defenses;
  if (!defs || dmg <= 0 || target.phaKhiTicks > 0) return dmg; // 16s Phá Khí: no defensive passives
  let mult = 1;
  for (const d of defs) {
    if (d.vsChar !== undefined && attacker?.characterId !== d.vsChar) continue;
    if (d.minDmgHpFrac !== undefined && !(dmg > target.hp * d.minDmgHpFrac)) continue;
    if (!rollChance(world, scaledProcChance(d.chance, target, 'avoid'))) continue;
    events.push({ type: 'proc', tick: world.tick, actor: target.id, procId: d.id, targetId: attacker ? attacker.id : target.id });
    if (d.mult <= 0) return 0;
    mult *= d.mult;
  }
  return mult === 1 ? dmg : Math.round(dmg * mult);
}

/** Allies of `caster` (never itself) that are alive within `radius`, nearest first (ties by id). */
function alliesWithin(world: World, caster: FighterState, radius: number): FighterState[] {
  const out: { f: FighterState; d: number }[] = [];
  for (const f of world.fighters) {
    if (f.id === caster.id || f.teamId !== caster.teamId || !isFighterActive(f)) continue;
    const d = distanceBetween(caster, f);
    if (d <= radius + RANGE_EPSILON) out.push({ f, d });
  }
  out.sort((a, b) => (Math.abs(a.d - b.d) > 1e-9 ? a.d - b.d : a.f.id - b.f.id));
  return out.map((o) => o.f);
}

/**
 * 16s v2: once-per-cast abilities (Cấm Dược, Phá Khí, Phá Thể, Chiến Hồn, Khích Nộ, Ấn Sát) are rolled on the first landed hit of
 * a cast (the shared `fxGroupId` is then cleared from every pending hit of that cast, so later hits and splash never re-roll).
 * Phá Khí on the attacker switches all of them off. Debuffs only affect fighters (not bosses).
 */
export function canUseCamDuoc(f: Pick<FighterState, 'tier'>): boolean {
  return f.tier === 'human' || f.tier === 'hard' || f.tier === 'superHard';
}

function onCastLanded(
  world: World,
  hit: PendingHit,
  attacker: FighterState | undefined,
  target: AnyCombatTarget,
  events: SimEvent[],
): void {
  const gid = hit.fxGroupId;
  if (gid === undefined) return;
  hit.fxGroupId = undefined;
  for (const pending of world.pendingHits) {
    if (pending.fxGroupId === gid) pending.fxGroupId = undefined;
  }
  if (!attacker || !isFighterActive(attacker) || attacker.phaKhiTicks > 0) return;
  const defs = getCharacter(attacker.characterId, world.config.balance, world.config.mode).onHit;
  if (!defs) return;
  const forced = getForcedProcs();
  const victim =
    !isBossActor(target) && !isStructureActor(target) && !isMinionActor(target) && !isMonsterActor(target) && isFighterActive(target)
      ? target
      : null;
  for (const d of defs) {
    if (d.skillId !== undefined && d.skillId !== hit.skillId) continue;
    // 16aa: Cấm Dược only for human players and Hard / Super Hard bots (Easy / Normal bots never roll it).
    if (d.id === 'camDuoc' && !canUseCamDuoc(attacker)) continue;
    let fire: boolean;
    if (d.id === 'anSat') fire = true;
    else if (forced !== null) fire = forced.includes(d.id);
    else fire = rollChance(world, scaledProcChance(d.chance, attacker, 'damage'));
    if (!fire) continue;
    const tid = target.id;
    switch (d.id) {
      case 'camDuoc':
        if (victim && victim.camDuocTicks === 0) {
          victim.camDuocTicks = ccTicksFor(victim, world.config.mode === 'tamLo' ? TAM_LO_CAM_DUOC_TICKS : CAM_DUOC_TICKS);
          events.push({ type: 'proc', tick: world.tick, actor: attacker.id, procId: 'camDuoc', targetId: tid });
          events.push({ type: 'status', tick: world.tick, actor: attacker.id, targetId: tid, status: 'camDuoc' });
        }
        break;
      case 'phaKhi':
        if (victim && victim.phaKhiTicks === 0) {
          victim.phaKhiTicks = ccTicksFor(victim, world.config.mode === 'tamLo' ? TAM_LO_PHA_KHI_TICKS : PHA_KHI_TICKS);
          events.push({ type: 'proc', tick: world.tick, actor: attacker.id, procId: 'phaKhi', targetId: tid });
          events.push({ type: 'status', tick: world.tick, actor: attacker.id, targetId: tid, status: 'phaKhi' });
        }
        break;
      case 'phaThe':
        if (victim) {
          victim.phaTheTicks = modeTicks(world.config.mode, PHA_THE_TICKS);
          events.push({ type: 'proc', tick: world.tick, actor: attacker.id, procId: 'phaThe', targetId: tid });
          events.push({ type: 'status', tick: world.tick, actor: attacker.id, targetId: tid, status: 'phaThe' });
        }
        break;
      case 'chienHon': {
        let n = 0;
        for (const ally of alliesWithin(world, attacker, CHIEN_HON_RADIUS)) {
          if (ally.rageTicks <= 0) continue;
          ally.chienHonTicks = modeTicks(world.config.mode, CHIEN_HON_TICKS);
          recordTamLoSupport(world, attacker, ally);
          n += 1;
        }
        if (n > 0) events.push({ type: 'proc', tick: world.tick, actor: attacker.id, procId: 'chienHon', targetId: attacker.id });
        break;
      }
      case 'khichNo': {
        let n = 0;
        for (const ally of alliesWithin(world, attacker, NO_TAM_RADIUS)) {
          if (ally.rageTicks > 0) continue;
          if (n >= NO_TAM_MAX_ALLIES) break;
          ally.noTamTicks = modeTicks(world.config.mode, NO_TAM_TICKS);
          recordTamLoSupport(world, attacker, ally);
          n += 1;
        }
        if (n > 0) events.push({ type: 'proc', tick: world.tick, actor: attacker.id, procId: 'khichNo', targetId: attacker.id });
        break;
      }
      case 'anSat':
        attacker.anSat = Math.min(AN_SAT_MAX, attacker.anSat + 1);
        attacker.anSatTicks = AN_SAT_TICKS;
        events.push({ type: 'proc', tick: world.tick, actor: attacker.id, procId: 'anSat', targetId: tid });
        break;
    }
  }
}

/** 16r: effects on the attacker of a landed damaging hit (v2 Kiếm khách Hút Máu and Khí Nộ). */
function onHitLanded(world: World, attacker: FighterState, targetId: number, dmg: number, events: SimEvent[]): void {
  if (!isFighterActive(attacker) || attacker.phaKhiTicks > 0) return;
  const def = getCharacter(attacker.characterId, world.config.balance, world.config.mode);
  if (def.leech && rollChance(world, scaledProcChance(def.leech.chance, attacker, 'damage'))) {
    const healed = Math.max(0, Math.min(attacker.maxHp - attacker.hp, tamLoHealAmount(attacker, Math.round(dmg * def.leech.ratio))));
    attacker.hp += healed;
    events.push({ type: 'proc', tick: world.tick, actor: attacker.id, procId: 'hutMau', targetId, heal: healed });
  }
  if (def.rageGain && attacker.rageTicks === 0 && rollChance(world, scaledProcChance(def.rageGain.chance, attacker, 'damage'))) {
    events.push({ type: 'proc', tick: world.tick, actor: attacker.id, procId: def.rageGain.id, targetId });
    addRageHits(world, attacker, def.rageGain.hits, events);
  }
}

/**
 * 16am on-hit item effects of the ATTACKER (after the damage landed) and of the target (Thiết Bố Sam thorns).
 * Heroes only: lifesteal, Phá Giáp stacks, Độc Xà, Tán Huyết, thorns; marks both sides as "in combat" for Phong Hành Hài.
 */
function applyTamLoItemHitEffects(
  world: World,
  attacker: FighterState,
  target: AnyCombatTarget,
  hit: PendingHit,
  dmg: number,
  events: SimEvent[],
): void {
  attacker.inv.idleTicks = 0;
  const isHeroTarget = !isBossActor(target) && !isStructureActor(target) && !isMinionActor(target) && !isMonsterActor(target);
  const isMinionTarget = isMinionActor(target) || isMonsterActor(target);
  // 23b Buff Đỏ: burn + slow on heroes hit.
  if (isHeroTarget && attacker.inv.buffRed > 0 && isFighterActive(attacker)) applyTamLoRedBuffOnHit(world, attacker, target);
  if (attacker.inv.slots.length === 0 && !(isHeroTarget && target.inv.slots.length > 0)) return;
  if (isFighterActive(attacker)) {
    // 55: No lifesteal of any kind heals when hitting structures.
    if (!isStructureActor(target) && hasTamLoItem(attacker, 'huyetAmKiem') && (isHeroTarget || isMinionTarget)) {
      healTamLoFighterBy(attacker, Math.round(dmg * (isHeroTarget ? ITEM_LEECH_HERO : ITEM_LEECH_MINION)));
    }
    if (isHeroTarget && isFighterActive(target)) {
      if (hasTamLoItem(attacker, 'phaGiapChuy')) {
        target.inv.abStacks = Math.min(ITEM_ARMOR_BREAK_MAX, target.inv.abStacks + 1);
        target.inv.abTicks = ITEM_ARMOR_BREAK_TICKS;
      }
      if (hasTamLoItem(attacker, 'docXaCham') && target.inv.venomIcd === 0) {
        target.inv.venomTicks = ITEM_VENOM_TICKS;
        target.inv.venomTotal = Math.max(1, Math.round(target.maxHp * ITEM_VENOM_PCT));
        target.inv.venomSrc = attacker.id;
        target.inv.venomIcd = ITEM_VENOM_ICD_TICKS;
      }
      if (hasTamLoItem(attacker, 'tanHuyetPhan')) target.inv.healCutTicks = ITEM_HEAL_CUT_TICKS;
    }
  }
  // Thiết Bố Sam: 20% of the melee damage received from a hero is reflected, never lethal-chaining via passives.
  if (isHeroTarget && isFighterActive(target) && isFighterActive(attacker) && hasTamLoItem(target, 'thietBoSam')) {
    const sk = getSkillFor(attacker, hit.skillId, undefined, undefined, world.config.mode);
    const range = sk ? effectiveRange(attacker, sk, world.config.balance, world.config.mode) : Infinity;
    if (range <= ITEM_MELEE_RANGE) {
      const thorn = Math.max(1, Math.round(dmg * ITEM_THORNS_PCT));
      events.push({ type: 'proc', tick: world.tick, actor: target.id, procId: 'thietBoSam', targetId: attacker.id, dmg: thorn });
      applyDamageAndCheckDeath(world, attacker, target.id, thorn, events, true);
    }
  }
}

function healTamLoFighterBy(f: FighterState, amount: number): void {
  const gained = Math.max(0, Math.min(f.maxHp - f.hp, tamLoHealAmount(f, amount)));
  f.hp += gained;
}

export function applyDamageToBoss(
  world: World,
  boss: BossState,
  attackerId: number,
  dmg: number,
  events: SimEvent[],
  isReflected = false,
): void {
  if (!isBossActive(boss)) return;
  boss.hp = Math.max(0, boss.hp - dmg);
  if (world.config.hitReactTicks > 0 && boss.state !== 'skill') {
    boss.hitReactTicks = world.config.hitReactTicks;
  }

  const attacker = findFighter(world, attackerId);
  if (attacker) {
    attacker.stats.damage += dmg;
  }

  if (dmg > 0) {
    recordBossDamaged(world, boss, attackerId, isReflected, events);
  }

  if (boss.hp <= 0) {
    clearKepBanksOnDeath(world, boss.id, events);
    clearTocKichOnTargetUnavailable(world, boss.id, events);
    for (const other of world.fighters) {
      if (other.targetId === boss.id) {
        other.targetId = null;
        other.autoAttack = false;
        if (other.state === 'chase') {
          other.chaseSkillId = null;
          other.state = 'idle';
        }
      }
    }
    handleBossDeath(world, boss, attacker, attackerId, events);
  }
}

/** Kiếm khách Hút Máu passive: rolls once, heals to maxHp, and deals 2x healed damage directly without dodge/reflect/procs. */
function tryTriggerHutMau(
  world: World,
  kiem: FighterState | undefined,
  opponent: AnyCombatTarget | undefined,
  opponentFallbackId: number,
  events: SimEvent[],
): void {
  if (world.phase === 'tlcWait' || !kiem || !isFighterActive(kiem)) return;
  // 55: No lifesteal of any kind triggers against structures.
  if (opponent && isStructureActor(opponent)) return;
  const ls = getCharacter(kiem.characterId, world.config.balance, world.config.mode).lifesteal;
  if (!ls) return;
  const chance = scaledProcChance(ls.chance, kiem, 'damage');
  const roll = nextRandom(world.rngState);
  world.rngState = roll.nextState;
  if (roll.value >= chance) return;

  const healed = Math.max(0, kiem.maxHp - kiem.hp);
  kiem.hp = kiem.maxHp;
  const rawDmg = Math.round(healed * ls.damageMult);
  const oppAlive = opponent !== undefined && isActorActive(opponent);
  const dealtDmg = oppAlive ? rawDmg : 0;

  events.push({
    type: 'proc',
    tick: world.tick,
    actor: kiem.id,
    procId: 'hutMau',
    targetId: opponent ? opponent.id : opponentFallbackId,
    heal: healed,
    dmg: dealtDmg,
  });

  if (oppAlive && dealtDmg > 0) {
    if (isBossActor(opponent)) {
      applyDamageToBoss(world, opponent, kiem.id, dealtDmg, events);
    } else if (isMinionActor(opponent)) {
      applyDamageToMinion(world, opponent, kiem.id, dealtDmg, events);
    } else if (isMonsterActor(opponent)) {
      applyDamageToMonster(world, opponent, kiem.id, dealtDmg, events);
    } else if (!isStructureActor(opponent)) {
      applyDamageAndCheckDeath(world, opponent, kiem.id, dealtDmg, events);
    }
  }
}

function resolveHutMauOnHit(
  world: World,
  hit: PendingHit,
  proc: string | undefined,
  events: SimEvent[],
): void {
  const gid = hit.hutMauGroupId;
  if (gid === undefined) return;
  hit.hutMauGroupId = undefined;
  if (proc === undefined) {
    for (const pending of world.pendingHits) {
      if (pending.hutMauGroupId === gid) pending.hutMauGroupId = undefined;
    }
  }
  const attacker = findFighter(world, hit.attackerId);
  const target = findAnyCombatTarget(world, hit.targetId);
  if (proc === undefined) {
    tryTriggerHutMau(world, attacker, target, hit.targetId, events);
  }
  if (target && !isBossActor(target) && !isStructureActor(target) && !isMinionActor(target) && !isMonsterActor(target)) {
    tryTriggerHutMau(world, target, attacker, hit.attackerId, events);
  }
}

/** 92b: F2 ults deal exactly their level table: no damage-increasing effect applies, only the attacker's weakening debuffs. */
function ultAttackerWeakenMult(attacker: FighterState): number {
  return (attacker.suyNhuocTicks > 0 ? SUY_NHUOC_DMG_MULT : 1) * tamLoSubSkillDamageMult(attacker);
}

/** 91a: Ray helper shared by sim/UI: returns unit dir and map-edge intersection from `(fromX, fromZ)` through `(x, z)`. */
export interface BigArrowRay {
  readonly dx: number;
  readonly dz: number;
  readonly endX: number;
  readonly endZ: number;
  readonly length: number;
}

export function getBigArrowRay(
  fromX: number,
  fromZ: number,
  x: number,
  z: number,
  halfSize: number,
): BigArrowRay | null {
  if (!Number.isFinite(fromX) || !Number.isFinite(fromZ) || !Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(halfSize) || halfSize <= 0) {
    return null;
  }
  const rx = x - fromX;
  const rz = z - fromZ;
  const len = Math.sqrt(rx * rx + rz * rz);
  if (!Number.isFinite(len) || len < XUYEN_VAN_TIEN_MIN_AIM_DIST) {
    return null;
  }
  const dx = rx / len;
  const dz = rz / len;
  let tMax = Infinity;
  if (dx > 1e-12) tMax = Math.min(tMax, (halfSize - fromX) / dx);
  else if (dx < -1e-12) tMax = Math.min(tMax, (-halfSize - fromX) / dx);
  if (dz > 1e-12) tMax = Math.min(tMax, (halfSize - fromZ) / dz);
  else if (dz < -1e-12) tMax = Math.min(tMax, (-halfSize - fromZ) / dz);
  if (!Number.isFinite(tMax) || tMax < 0) tMax = 0;
  const endX = Math.max(-halfSize, Math.min(halfSize, fromX + dx * tMax));
  const endZ = Math.max(-halfSize, Math.min(halfSize, fromZ + dz * tMax));
  return {
    dx,
    dz,
    endX: endX === 0 ? 0 : endX,
    endZ: endZ === 0 ? 0 : endZ,
    length: tMax,
  };
}

function startAimCast(
  world: World,
  fighter: FighterState,
  skill: SkillDef,
  dx: number,
  dz: number,
  events: SimEvent[],
): void {
  breakStealth(world, fighter, 'action', events);
  fighter.docTanGapTicks = 0;
  fighter.docTanLastTargetId = null;
  if (!world.config.unlimitedMp) fighter.mp -= skill.mpCost;
  if (skill.cooldown > 0) fighter.cooldowns[skill.id] = tamLoItemCooldown(world, fighter, skill.cooldown);
  fighter.facing = facingToward(0, 0, dx, dz, fighter.facing);
  fighter.moveTarget = null;
  fighter.rememberedMove = null;
  fighter.chaseSkillId = null;
  fighter.autoAttack = false;
  fighter.state = 'startup';
  fighter.cast = {
    skillId: skill.id,
    targetId: fighter.id,
    tick: 0,
    committed: false,
    procs: [],
    variant: 0,
    aimDx: dx,
    aimDz: dz,
  };
  events.push({ type: 'castStart', tick: world.tick, actor: fighter.id, targetId: fighter.id, skillId: skill.id });
  revealBushAttackerOnAction(world, fighter, null);
}

/** 91a: Handle ground-aimed directional skill command (`xuyenVanTien`, Tam Lộ only). */
export function handleAimSkillCommand(
  world: World,
  fighter: FighterState,
  skillId: string,
  x: number,
  z: number,
  events: SimEvent[],
): void {
  if (world.config.mode !== 'tamLo' || world.phase === 'tlcWait' || !isFighterActive(fighter)) return;
  const skill = getSkillFor(fighter, skillId, undefined, undefined, world.config.mode);
  if (!skill || !skill.aimSkill) return;
  if (!getCharacter(fighter.characterId, world.config.balance, world.config.mode).skills.includes(skillId)) return;
  if (isSkillLockedByLevel(fighter, skill)) return;
  if (fighter.rootTicks > 0 || isSubSkillTeleportBusy(fighter) || fighter.inv.invulnTicks > 0) return;
  if (getSkillCooldown(fighter, skillId) > 0 || fighter.mp < skill.mpCost) return;
  if (!Number.isFinite(x) || !Number.isFinite(z)) return;
  const qx = quantizeWardCoord(x);
  const qz = quantizeWardCoord(z);
  const half = world.config.arenaHalfSize;
  if (Math.abs(qx) > half || Math.abs(qz) > half) return;
  const rx = qx - fighter.x;
  const rz = qz - fighter.z;
  const len = Math.sqrt(rx * rx + rz * rz);
  if (!Number.isFinite(len) || len < XUYEN_VAN_TIEN_MIN_AIM_DIST) return;
  const dx = rx / len;
  const dz = rz / len;

  if (fighter.cast !== null) {
    const activeSkill = getSkillFor(fighter, fighter.cast.skillId, fighter.cast.targetId, Boolean(fighter.cast.tocKich), world.config.mode);
    if (activeSkill?.aimSkill) return;
    fighter.queuedSkillId = skillId;
    fighter.queuedAim = { dx, dz };
    fighter.rememberedMove = null;
    events.push({ type: 'queued', tick: world.tick, actor: fighter.id, skillId });
    return;
  }

  cancelRecall(world, fighter, events);
  fighter.queuedSkillId = null;
  fighter.queuedAim = null;
  startAimCast(world, fighter, skill, dx, dz, events);
}

/** 91a/92: Release a piercing Xuyên Vân Tiễn arrow entity at the end of its charge phase (damage table includes level). */
function fireBigArrow(world: World, fighter: FighterState, events: SimEvent[]): void {
  const cast = fighter.cast;
  if (!cast || cast.aimDx === undefined || cast.aimDz === undefined) return;
  const dx = cast.aimDx;
  const dz = cast.aimDz;
  const baseTotal = tamLoUltDamage(XUYEN_VAN_TIEN_DMG_MIN, XUYEN_VAN_TIEN_DMG_MAX, fighter.level);
  const atkMult = ultAttackerWeakenMult(fighter);
  const arrow: BigArrowState = {
    id: world.nextBigArrowId++,
    ownerId: fighter.id,
    teamId: fighter.teamId,
    x: fighter.x,
    z: fighter.z,
    dx,
    dz,
    speed: world.config.moveSpeed * XUYEN_VAN_TIEN_SPEED_MULT,
    baseDamage: baseTotal,
    bonus: 0,
    atkMult,
    spawnX: fighter.x,
    spawnZ: fighter.z,
    ageTicks: 0,
  };
  world.bigArrows.push(arrow);
  events.push({
    type: 'bigArrowFire',
    tick: world.tick,
    actor: fighter.id,
    arrowId: arrow.id,
    x: arrow.x,
    z: arrow.z,
    dx: arrow.dx,
    dz: arrow.dz,
  });
}

/** 92: Schedule Thiên Kiếm Giáng's drop hit at commit (damage table includes level; no damage bonuses; undodgeable; survives caster death). */
function scheduleSkySword(world: World, fighter: FighterState, events: SimEvent[]): void {
  const cast = fighter.cast;
  if (!cast) return;
  const target = findFighter(world, cast.targetId);
  if (!target || !isFighterActive(target)) return;
  const baseTotal = tamLoUltDamage(THIEN_KIEM_DMG_MIN, THIEN_KIEM_DMG_MAX, fighter.level);
  const atkMult = ultAttackerWeakenMult(fighter);
  const fighterDef = getCharacter(fighter.characterId, world.config.balance, world.config.mode);
  const hasLifestealInMatch = world.fighters.some(
    (f) => getCharacter(f.characterId, world.config.balance, world.config.mode).lifesteal !== undefined,
  );
  const hutMauGroupId = hasLifestealInMatch ? world.nextHitId : undefined;
  const fxGroupId = world.config.balance === 'v2' && fighterDef.onHit !== undefined ? world.nextHitId : undefined;
  world.pendingHits.push({
    id: world.nextHitId++,
    attackerId: fighter.id,
    targetId: target.id,
    skillId: THIEN_KIEM_SKILL.id,
    hitIndex: 0,
    triggerTick: world.tick + THIEN_KIEM_DROP_TICKS,
    baseDamage: baseTotal * atkMult,
    multiplier: 1,
    bonus: 0,
    procs: [],
    noDodge: true,
    preScaledAttacker: true,
    ...(hutMauGroupId !== undefined ? { hutMauGroupId } : {}),
    ...(fxGroupId !== undefined ? { fxGroupId } : {}),
  });
}

/** 107 Đại Phu F4: one bolt per living enemy hero, the level total split evenly (capped per hero), undodgeable. */
function resolveThienLoi(world: World, fighter: FighterState, events: SimEvent[]): void {
  const victims = world.fighters.filter((f) => f.teamId !== fighter.teamId && isFighterActive(f));
  if (victims.length === 0) return;
  const total = tamLoUltDamage(THIEN_LOI_TOTAL_MIN, THIEN_LOI_TOTAL_MAX, fighter.level);
  const each = Math.min(THIEN_LOI_MAX_PER_HERO, total / victims.length) * ultAttackerWeakenMult(fighter);
  for (const v of victims) {
    events.push({ type: 'thienLoiStrike', tick: world.tick, actor: fighter.id, targetId: v.id, x: v.x, z: v.z });
    world.pendingHits.push({
      id: world.nextHitId++,
      attackerId: fighter.id,
      targetId: v.id,
      skillId: THIEN_LOI_SKILL.id,
      hitIndex: 0,
      triggerTick: world.tick + 1,
      baseDamage: each,
      multiplier: 1,
      bonus: 0,
      procs: [],
      noDodge: true,
      preScaledAttacker: true,
    });
  }
}

export function cloneBigArrow(a: BigArrowState): BigArrowState {
  return {
    id: a.id,
    ownerId: a.ownerId,
    teamId: a.teamId,
    x: a.x === 0 ? 0 : a.x,
    z: a.z === 0 ? 0 : a.z,
    dx: a.dx === 0 ? 0 : a.dx,
    dz: a.dz === 0 ? 0 : a.dz,
    speed: a.speed,
    baseDamage: a.baseDamage,
    bonus: a.bonus,
    atkMult: a.atkMult,
    spawnX: a.spawnX === 0 ? 0 : a.spawnX,
    spawnZ: a.spawnZ === 0 ? 0 : a.spawnZ,
    ageTicks: a.ageTicks,
  };
}

const BIG_ARROW_TAIL_OFFSET_X = BIG_ARROW_TIP_OFFSET_X - BIG_ARROW_LENGTH_M * 0.5;
const BIG_ARROW_MAX_HALF_WIDTH = BIG_ARROW_PROFILE.reduce((m, p) => (p[1] > m ? p[1] : m), 0);

/** Horizontal span [minA, maxA] where a disk of `radius` at height `perp >= 0` touches trapezoid `(a0,0)-(a0,w0)-(a1,w1)-(a1,0)`. */
function bigArrowTrapezoidSpanX(
  perp: number,
  radius: number,
  a0: number,
  a1: number,
  w0: number,
  w1: number,
): [number, number] | null {
  const maxW = Math.max(w0, w1);
  if (perp > maxW + radius + 1e-9) return null;
  let minA = Infinity;
  let maxA = -Infinity;
  const include = (lo: number, hi: number): void => {
    if (lo < minA) minA = lo;
    if (hi > maxA) maxA = hi;
  };
  if (perp <= radius + 1e-9) include(a0, a1);
  if (perp <= w0 + radius + 1e-9) {
    const dy = Math.max(0, perp - w0);
    const dx = Math.sqrt(Math.max(0, radius * radius - dy * dy));
    include(a0 - dx, a0 + dx);
  }
  if (perp <= w1 + radius + 1e-9) {
    const dy = Math.max(0, perp - w1);
    const dx = Math.sqrt(Math.max(0, radius * radius - dy * dy));
    include(a1 - dx, a1 + dx);
  }
  if (perp <= maxW + 1e-9) {
    if (Math.abs(w1 - w0) <= 1e-12) {
      include(a0, a1);
    } else if (w1 > w0) {
      const aStart = perp <= w0 ? a0 : a0 + ((perp - w0) / (w1 - w0)) * (a1 - a0);
      include(aStart, a1);
    } else {
      const aEnd = perp <= w1 ? a1 : a0 + ((perp - w0) / (w1 - w0)) * (a1 - a0);
      include(a0, aEnd);
    }
  }
  const sdx = a1 - a0;
  const sdy = w1 - w0;
  const sLen = Math.sqrt(sdx * sdx + sdy * sdy);
  if (sLen > 1e-9 && Math.abs(sdy) > 1e-12) {
    const nx = -sdy / sLen;
    const ny = sdx / sLen;
    const q0x = a0 + radius * nx;
    const q0y = w0 + radius * ny;
    const q1x = a1 + radius * nx;
    const q1y = w1 + radius * ny;
    const qMinY = Math.min(q0y, q1y);
    const qMaxY = Math.max(q0y, q1y);
    if (perp >= qMinY - 1e-9 && perp <= qMaxY + 1e-9) {
      const frac = Math.max(0, Math.min(1, (perp - q0y) / (q1y - q0y)));
      const aCross = q0x + frac * (q1x - q0x);
      include(aCross, aCross);
    }
  }
  return minA <= maxA ? [minA, maxA] : null;
}

/** 93a: Earliest fraction u in [0, 1] where a hero disk touches the scaled visible arrow silhouette (excluding behind spawn). */
export function bigArrowHitFraction(
  arrow: Pick<BigArrowState, 'x' | 'z' | 'dx' | 'dz' | 'spawnX' | 'spawnZ' | 'ageTicks'>,
  stepDist: number,
  heroX: number,
  heroZ: number,
  heroRadius: number = TLC_FIGHTER_RADIUS,
): number | null {
  const heroFromSpawn = (heroX - arrow.spawnX) * arrow.dx + (heroZ - arrow.spawnZ) * arrow.dz;
  if (heroFromSpawn < 0) return null;
  const perp = Math.abs((heroX - arrow.x) * -arrow.dz + (heroZ - arrow.z) * arrow.dx);
  const scale = bigArrowScaleAtAge(arrow.ageTicks);
  if (perp > BIG_ARROW_MAX_HALF_WIDTH * scale + heroRadius + 1e-9) return null;

  const along0 = (heroX - arrow.x) * arrow.dx + (heroZ - arrow.z) * arrow.dz;
  const along1 = along0 - stepDist;
  const arrowTravel0 = (arrow.x - arrow.spawnX) * arrow.dx + (arrow.z - arrow.spawnZ) * arrow.dz;
  const arrowTravel1 = arrowTravel0 + stepDist;

  let bestU: number | null = null;
  for (let i = 0; i < BIG_ARROW_PROFILE.length - 1; i += 1) {
    const p0 = BIG_ARROW_PROFILE[i]!;
    const p1 = BIG_ARROW_PROFILE[i + 1]!;
    const a0 = (BIG_ARROW_TAIL_OFFSET_X + p0[0]) * scale;
    const a1 = (BIG_ARROW_TAIL_OFFSET_X + p1[0]) * scale;
    if (a1 < -arrowTravel1 - 1e-9) continue;
    const w0 = p0[1] * scale;
    const w1 = p1[1] * scale;
    const span = bigArrowTrapezoidSpanX(perp, heroRadius, a0, a1, w0, w1);
    if (!span) continue;
    const [aHitMin, aHitMax] = span;
    if (along0 < aHitMin - 1e-9 || along1 > aHitMax + 1e-9) continue;
    const u = along0 <= aHitMax + 1e-9 ? 0 : stepDist > 1e-9 ? (along0 - aHitMax) / stepDist : 0;
    const clampedU = Math.max(0, Math.min(1, u));
    if (bestU === null || clampedU < bestU) {
      bestU = clampedU;
    }
  }
  return bestU;
}

/** 91a/93a: Advance all flying Xuyên Vân Tiễn arrows using swept visible-silhouette collision (ignores terrain, structures, minions, monsters, wards, bosses, fog, stealth). */
export function stepBigArrows(world: World, events: SimEvent[]): void {
  if (world.bigArrows.length === 0) return;
  const half = world.config.arenaHalfSize;
  const remaining: BigArrowState[] = [];

  for (let i = 0; i < world.bigArrows.length; i += 1) {
    const arrow = world.bigArrows[i]!;
    const stepDist = arrow.speed / world.config.tickRate;
    const x0 = arrow.x;
    const z0 = arrow.z;
    const sx = arrow.dx * stepDist;
    const sz = arrow.dz * stepDist;
    const x1 = x0 + sx;
    const z1 = z0 + sz;

    let hitTarget: FighterState | null = null;
    let bestTEnter = Infinity;
    for (let fi = 0; fi < world.fighters.length; fi += 1) {
      const f = world.fighters[fi]!;
      if (f.teamId === arrow.teamId || !isFighterActive(f)) continue;
      const tEnter = bigArrowHitFraction(arrow, stepDist, f.x, f.z, TLC_FIGHTER_RADIUS);
      if (tEnter === null) continue;
      if (
        tEnter < bestTEnter - RANGE_EPSILON ||
        (Math.abs(tEnter - bestTEnter) <= RANGE_EPSILON && (hitTarget === null || f.id < hitTarget.id))
      ) {
        bestTEnter = tEnter;
        hitTarget = f;
      }
    }

    if (hitTarget !== null) {
      const hx = x0 + sx * bestTEnter;
      const hz = z0 + sz * bestTEnter;
      events.push({
        type: 'bigArrowHit',
        tick: world.tick,
        actor: arrow.ownerId,
        arrowId: arrow.id,
        targetId: hitTarget.id,
        x: hx,
        z: hz,
      });
      dealHitOutcome(
        world,
        {
          id: world.nextHitId++,
          attackerId: arrow.ownerId,
          targetId: hitTarget.id,
          skillId: 'xuyenVanTien',
          hitIndex: 0,
          triggerTick: world.tick,
          baseDamage: arrow.baseDamage * arrow.atkMult,
          multiplier: 1,
          bonus: arrow.bonus,
          procs: [],
          noDodge: true,
          preScaledAttacker: true,
        },
        events,
      );
      events.push({ type: 'bigArrowEnd', tick: world.tick, arrowId: arrow.id });
      continue;
    }

    arrow.x = x1;
    arrow.z = z1;
    arrow.ageTicks += 1;
    if (Math.abs(arrow.x) > half || Math.abs(arrow.z) > half) {
      events.push({ type: 'bigArrowEnd', tick: world.tick, arrowId: arrow.id });
      continue;
    }
    remaining.push(arrow);
  }

  world.bigArrows = remaining;
}

/**
 * Damage a hit would deal before reflect / defences / shield: the hit's base damage scaled by tier, Nộ, buffs and debuffs of both
 * sides (pure, no RNG). Also used to size what Tụ Kiếm stores from a dodged hit.
 */
function computeIncomingDamage(
  world: World,
  hit: PendingHit,
  attacker: FighterState | undefined,
  attackerBoss: BossState | undefined,
  target: AnyCombatTarget,
  isReflected: boolean,
): number {
  if (isStructureActor(target)) {
    // 16am Công Thành Chùy: +40% against structures (structures otherwise take base damage only).
    return Math.round(hit.baseDamage * (attacker && hasTamLoItem(attacker, 'congThanhChuy') ? 1 + ITEM_SIEGE_BONUS : 1));
  }
  const targetIsFighter = !isBossActor(target) && !isMinionActor(target) && !isMonsterActor(target);
  let baseDamage = hit.baseDamage;
  if (!isReflected) {
    if (!hit.preScaledAttacker) {
      if (attacker && world.config.mode === 'theLucChien') {
        baseDamage *= TLC_TIER_DMG_MULT[attacker.tier];
      }
      if (attacker && world.config.mode === 'tamLo') {
        baseDamage *= tamLoLevelDamageMult(attacker.level);
        // 16am item % damage stacks multiplicatively with the level multiplier.
        baseDamage *= tamLoItemDamageMult(attacker);
        if (isMinionActor(target) && hasTamLoItem(attacker, 'congThanhChuy')) baseDamage *= 1 + ITEM_SIEGE_BONUS;
        if (hit.multiplier > 1 && hasTamLoItem(attacker, 'lienHoanDai')) baseDamage *= 1 + ITEM_KEP_BONUS;
      }
    }
    if (!hit.preScaledAttacker && world.config.mode === 'tamLo' && targetIsFighter && target.inv.abStacks > 0) {
      baseDamage *= 1 + ITEM_ARMOR_BREAK_PCT * target.inv.abStacks; // 16am Phá Giáp Chùy
    }
    if (!hit.preScaledAttacker) {
      if (attacker && attacker.rageTicks > 0) {
        baseDamage *= RAGE_DAMAGE_DEALT_MULT;
        const atkRage = getCharacter(attacker.characterId, world.config.balance, world.config.mode).rage;
        if (atkRage) baseDamage *= atkRage.dealtMult; // 16r Quyền sư v2: +10% dealt in Nộ
      }
      if (attacker && attacker.hoiXuanTicks > 0) {
        baseDamage *= HOI_XUAN_DMG_MULT;
      }
      if (attacker && attacker.characterId === 'thietThuong' && attacker.longQuyenTicks > 0) {
        baseDamage *= LONG_QUYEN_DMG_MULT;
      }
      if (attacker && attacker.suyNhuocTicks > 0) {
        baseDamage *= SUY_NHUOC_DMG_MULT;
      }
      if (attacker) {
        baseDamage *= tamLoSubSkillDamageMult(attacker);
      }
      if (attacker && attacker.bossBuffTicks > 0) {
        baseDamage *= BOSS_BUFF_DMG_MULT;
      }
      if (attackerBoss && attackerBoss.suyNhuocTicks > 0) {
        baseDamage *= SUY_NHUOC_DMG_MULT;
      }
    }
    if (targetIsFighter) {
      if (target.rageTicks > 0) {
        baseDamage *= RAGE_DAMAGE_TAKEN_MULT;
        const tgtRage = getCharacter(target.characterId, world.config.balance, world.config.mode).rage;
        if (tgtRage) baseDamage *= tgtRage.takenMult; // 16r Quyền sư v2: -10% taken in Nộ
      }
      if (target.hoiXuanTicks > 0) {
        baseDamage *= HOI_XUAN_DEF_MULT;
      }
      if (target.bossBuffTicks > 0) {
        baseDamage *= BOSS_BUFF_DEF_MULT;
      }
    }
    if (!hit.preScaledAttacker && target.suyNhuocTicks > 0) {
      baseDamage *= SUY_NHUOC_VULN_MULT;
    }
    // 16r Ninja Bạo Độc (v2): poisoned targets take +7% damage while poisoned.
    if (!hit.preScaledAttacker && world.config.balance === 'v2' && target.poisonTicks > 0) {
      baseDamage *= BAO_DOC_V2_VULN_MULT;
    }
    // 16s v2 timed effects (all 0 in v1): Tụ Lực / Chiến Hồn / Nộ tạm on the attacker, Chiến Hồn / Nộ tạm / Phá Thể on the target.
    if (!hit.preScaledAttacker && attacker) {
      if (attacker.tuLucTicks > 0 && attacker.phaKhiTicks === 0) baseDamage *= TU_LUC_DMG_MULT;
      if (attacker.chienHonTicks > 0) baseDamage *= CHIEN_HON_DEALT_MULT;
      if (attacker.noTamTicks > 0) baseDamage *= NO_TAM_DEALT_MULT;
    }
    if (targetIsFighter) {
      if (target.chienHonTicks > 0) baseDamage *= CHIEN_HON_TAKEN_MULT;
      if (target.noTamTicks > 0) baseDamage *= NO_TAM_TAKEN_MULT;
      if (!hit.preScaledAttacker && target.phaTheTicks > 0) baseDamage *= PHA_THE_VULN_MULT;
    }
  }
  const out = Math.round(baseDamage * hit.multiplier + hit.bonus);
  return hit.skillId === THIEN_LOI_SKILL.id && !isReflected ? Math.min(THIEN_LOI_MAX_PER_HERO, out) : out;
}

export interface DealHitOutcome {
  readonly landed: boolean;
  readonly evaded: boolean;
  readonly targetActive: boolean;
}

function isNonFighterSkillId(skillId: string): boolean {
  return (
    skillId === 'towerShot' ||
    skillId === 'minionMelee' ||
    skillId === 'minionRanged' ||
    skillId === 'minionSiege' ||
    skillId === 'monsterHit' ||
    skillId === 'monsterSlam'
  );
}

/** Apply one hit (evade roll, Phản đòn reflect roll, damage, Hút Máu, stats, death handling). */
export function dealHitOutcome(
  world: World,
  hit: PendingHit,
  events: SimEvent[],
  proc?: string,
  isReflected = false,
): DealHitOutcome {
  if (world.phase === 'tlcWait') return { landed: false, evaded: false, targetActive: false };
  const target = findAnyCombatTarget(world, hit.targetId);
  if (!target || !isActorActive(target)) {
    return { landed: false, evaded: false, targetActive: false };
  }

  const targetIsBoss = isBossActor(target);
  const targetIsStructure = isStructureActor(target);
  const targetIsMinion = isMinionActor(target);
  const targetIsMonster = isMonsterActor(target);
  const targetIsFighter = !targetIsBoss && !targetIsStructure && !targetIsMinion && !targetIsMonster;
  const fromNonFighter = isNonFighterSkillId(hit.skillId);
  // 23b: a jungle monster walking home after a leash reset takes nothing.
  if (targetIsMonster && isMonsterInvulnerable(target)) {
    return { landed: false, evaded: false, targetActive: true };
  }

  if (targetIsStructure && isStructureInvulnerable(world, target)) {
    return { landed: false, evaded: false, targetActive: false };
  }
  // 16am Kim Chung Tráo / 70 TP flight: nothing lands on an invulnerable/flying hero.
  if (targetIsFighter && (target.inv.invulnTicks > 0 || isSubSkillTeleportFlying(target))) {
    return { landed: false, evaded: false, targetActive: true };
  }

  let evaded = false;
  if (targetIsFighter && !isReflected && !hit.noDodge) {
    let evadeChance = target.evadeChance ?? world.config.evadeChance;
    // 16am: item evade is its own per-hit roll for heroes without a dodge passive (else it joins rollDodge).
    if (world.config.mode === 'tamLo' && getCharacter(target.characterId, world.config.balance, world.config.mode).dodge === undefined) {
      evadeChance += tamLoItemEvade(world, target);
    }
    if (evadeChance > 0) {
      const roll = nextRandom(world.rngState);
      world.rngState = roll.nextState;
      evaded = roll.value < evadeChance;
    }

    const dodgeDef = getCharacter(target.characterId, world.config.balance, world.config.mode).dodge;
    if (!evaded && dodgeDef && dodgeDef.mode === 'hit') {
      if (rollDodge(world, target, hit.dodgeMult)) {
        evaded = true;
        // 16s Tụ Kiếm stores 35% of the incoming damage (before any reduction) of the dodged hit.
        const incoming =
          dodgeDef.reward === 'tuKiem'
            ? computeIncomingDamage(world, hit, findFighter(world, hit.attackerId), findBoss(world, hit.attackerId), target, isReflected)
            : undefined;
        applyDodgeReward(world, target, hit.baseDamage, events, incoming);
      }
    }
  }

  if (evaded && targetIsFighter) {
    events.push({
      type: 'hit',
      tick: world.tick,
      actor: hit.attackerId,
      targetId: hit.targetId,
      skillId: hit.skillId,
      dmg: 0,
      evaded: true,
      hitIndex: hit.hitIndex,
      multiplier: hit.multiplier,
      ...(proc ? { proc } : {}),
    });
    if (!isReflected) {
      const dodgedAttacker = findFighter(world, hit.attackerId);
      if (dodgedAttacker) {
        // 82: Even an evaded (0-damage) attack against an enemy hero triggers tower aggro immediately.
        recordTamLoHeroAggro(world, dodgedAttacker, target, false);
        onAttackDodged(world, dodgedAttacker, target, events);
      }
    }
    if (!isReflected && !hit.noDodge && (hit.skillId === 'normal' || hit.skillId === 'nhatKich')) {
      recordNinjaTocKichStrike(world, findFighter(world, hit.attackerId), target, events);
    }
    if (!isReflected && hit.multiplier > 1 && hit.baseDamage > 0) {
      const carry = dealHitOutcome(
        world,
        {
          id: hit.id,
          attackerId: hit.attackerId,
          targetId: hit.targetId,
          skillId: hit.skillId,
          hitIndex: hit.hitIndex,
          triggerTick: hit.triggerTick,
          baseDamage: hit.baseDamage,
          multiplier: hit.multiplier - 1,
          bonus: 0,
          procs: [],
          noDodge: true,
          ...(hit.hutMauGroupId !== undefined ? { hutMauGroupId: hit.hutMauGroupId } : {}),
        },
        events,
        proc,
        false,
      );
      return { landed: carry.landed, evaded: true, targetActive: true };
    }
    return { landed: false, evaded: true, targetActive: true };
  }

  const attacker = findFighter(world, hit.attackerId);
  const attackerBoss = attacker ? undefined : findBoss(world, hit.attackerId);
  let incomingDmg = computeIncomingDamage(world, hit, attacker, attackerBoss, target, isReflected);
  // 16am Đoạt Mệnh Đao: 12% per hit on a hero becomes a x1.6 critical hit ("Bạo kích").
  let itemCrit = false;
  if (
    attacker &&
    targetIsFighter &&
    !isReflected &&
    !fromNonFighter &&
    !hit.preScaledAttacker &&
    incomingDmg > 0 &&
    hasTamLoItem(attacker, 'doatMenhDao') &&
    rollChance(world, ITEM_CRIT_CHANCE)
  ) {
    itemCrit = true;
    incomingDmg = Math.round(incomingDmg * ITEM_CRIT_MULT);
  }

  // Grant +1 Nhiệt đan (Tam Lộ: 70% roll) once per landed non-kẹp daoPhap cast before reflect check (never on structures).
  if (!evaded && !isReflected && !targetIsStructure && hit.grantGroupId !== undefined) {
    const gid = hit.grantGroupId;
    for (const pending of world.pendingHits) {
      if (pending.grantGroupId === gid) pending.grantGroupId = undefined;
    }
    const caster = findFighter(world, hit.attackerId);
    if (
      caster &&
      caster.nhietDan < NHIET_DAN_MAX &&
      (world.config.mode !== 'tamLo' || rollChance(world, TAM_LO_NHIET_DAN_MAIN_CHANCE))
    ) {
      caster.nhietDan += 1;
      if (world.config.mode === 'tamLo' && caster.nhietDanDecayTicks === 0) {
        caster.nhietDanDecayTicks = TAM_LO_NHIET_DAN_DECAY_TICKS;
      }
      events.push({ type: 'nhietDan', tick: world.tick, actor: caster.id, count: caster.nhietDan });
    }
  }

  const isBossAoE = hit.skillId === 'longNham' || hit.skillId === 'bangPhien';
  if (targetIsFighter && !isBossAoE && !fromNonFighter && !evaded && !isReflected && rollReflect(world, target)) {
    // 16r Phản Chấn: a fired reflect may double the reflected damage.
    let reflectedDmg = incomingDmg;
    const boost = getCharacter(target.characterId, world.config.balance, world.config.mode).reflect?.boost;
    if (boost && rollChance(world, scaledProcChance(boost.chance, target, 'avoid'))) {
      reflectedDmg = Math.round(incomingDmg * boost.mult);
      events.push({ type: 'proc', tick: world.tick, actor: target.id, procId: boost.id, targetId: hit.attackerId });
    }
    events.push({
      type: 'reflect',
      tick: world.tick,
      actor: target.id,
      attackerId: hit.attackerId,
      dmg: reflectedDmg,
    });
    dealHitOutcome(
      world,
      {
        id: hit.id,
        attackerId: target.id,
        targetId: hit.attackerId,
        skillId: hit.skillId,
        hitIndex: hit.hitIndex,
        triggerTick: hit.triggerTick,
        baseDamage: reflectedDmg,
        multiplier: 1,
        bonus: 0,
        procs: [],
      },
      events,
      proc,
      true,
    );
    const selfTake = getCharacter(target.characterId, world.config.balance, world.config.mode).reflect?.selfTakeMult;
    if (selfTake === undefined) {
      if (!hit.noDodge && (hit.skillId === 'normal' || hit.skillId === 'nhatKich')) {
        recordNinjaTocKichStrike(world, attacker, target, events);
      }
      return { landed: false, evaded: false, targetActive: true };
    }
    // 16s Phản Đòn (v2): the reflector still takes a fraction of the hit, through the normal reductions / shield / HP.
    if (isMatchEnded(world)) return { landed: false, evaded: false, targetActive: true };
    incomingDmg = Math.round(incomingDmg * selfTake);
  }

  // 16r: v2 defensive passives (Thiết Cốt / Kim Thân / Hộ Thể / Thiết Bích / Nhu Thân / Khắc Chế), then shield -> HP below.
  let rawDmg =
    targetIsFighter && !fromNonFighter && !isReflected
      ? applyDefensePassives(world, target, attacker, incomingDmg, events)
      : incomingDmg;
  if (rawDmg === 0 && incomingDmg > 0) {
    // Thiết Cốt: the hit is ignored completely (no hit event, no damage, no reaction), but still counts as hostile for tower aggro.
    if (targetIsFighter && !isReflected && attacker) {
      recordTamLoHeroAggro(world, attacker, target, false);
    }
    return { landed: false, evaded: false, targetActive: true };
  }
  // 16ak Tam Lộ level armour: -1.5% damage taken per level, after every other reduction (never vs tower shots).
  if (targetIsFighter && world.config.mode === 'tamLo' && hit.skillId !== 'towerShot' && rawDmg > 0 && target.level > 1) {
    rawDmg = Math.max(1, Math.round(rawDmg * tamLoLevelDefenseMult(target.level)));
  }

  // 16am item defence (after the level armour; towers and minions included).
  if (targetIsFighter && world.config.mode === 'tamLo' && rawDmg > 0 && target.inv.slots.length > 0) {
    rawDmg = Math.max(1, Math.round(rawDmg * tamLoItemDefenseMult(target)));
  }

  // 95 Quyền Sư F4: attacks hurt 5% less while it lasts.
  if (targetIsFighter && rawDmg > 0 && target.cuongKhiTicks > 0) {
    rawDmg = Math.max(1, Math.round(rawDmg * CUONG_KHI_TAKEN_MULT));
  }

  const dmg = targetIsStructure
    ? Math.round(rawDmg * tamLoStructureDmgMult(world.tamLo?.elapsedTicks ?? 0))
    : targetIsMinion
      ? tamLoMinionTakenDamage(world, target, rawDmg) // 23b Hàn Băng aura: allied minions take -30%
      : rawDmg;

  if (!isReflected) {
    events.push({
      type: 'hit',
      tick: world.tick,
      actor: hit.attackerId,
      targetId: hit.targetId,
      skillId: hit.skillId,
      dmg,
      evaded,
      hitIndex: hit.hitIndex,
      multiplier: hit.multiplier,
      ...(proc && proc !== 'crit' ? { proc } : {}),
      ...(proc === 'crit' || itemCrit ? { crit: true } : {}),
    });
  }

  if (!evaded) {
    if (targetIsBoss) {
      applyDamageToBoss(world, target, hit.attackerId, dmg, events, isReflected);
      if (!isReflected && !hit.noDodge && target.hp > 0 && isBossActive(target) && (hit.skillId === 'normal' || hit.skillId === 'nhatKich')) {
        recordNinjaTocKichStrike(world, attacker, target, events);
      }
    } else if (targetIsStructure) {
      applyDamageToStructure(world, target, hit.attackerId, dmg, events);
      if (!isReflected && attacker && dmg > 0 && isFighterActive(attacker)) {
        revealActorToTeam(world, attacker, target.teamId);
      }
    } else if (targetIsMinion) {
      applyDamageToMinion(world, target, hit.attackerId, dmg, events);
      if (!isReflected && attacker && dmg > 0 && isFighterActive(attacker) && getTamLoBushIndex(attacker.x, attacker.z) >= 0) {
        revealActorToTeam(world, attacker, target.teamId);
      }
      if (!isReflected && !hit.noDodge && target.hp > 0 && isMinionActive(target) && (hit.skillId === 'normal' || hit.skillId === 'nhatKich')) {
        recordNinjaTocKichStrike(world, attacker, target, events);
      }
    } else if (targetIsMonster) {
      // 23b jungle monster: the minion damage formula, no dodge/reflect passives; bush reveal follows the action rule.
      applyDamageToMonster(world, target, hit.attackerId, dmg, events);
      if (!isReflected && !hit.noDodge && target.hp > 0 && isMonsterActive(target) && (hit.skillId === 'normal' || hit.skillId === 'nhatKich')) {
        recordNinjaTocKichStrike(world, attacker, target, events);
      }
    } else {
      applyDamageAndCheckDeath(world, target, hit.attackerId, dmg, events, false, fromNonFighter);
      if (!isReflected && attacker) {
        recordTamLoHeroAggro(world, attacker, target, dmg > 0);
        if (dmg > 0 && isFighterActive(attacker)) {
          revealActorToTeam(world, attacker, target.teamId);
        }
      }
      if (!isReflected && !hit.noDodge && target.hp > 0 && isFighterActive(target) && (hit.skillId === 'normal' || hit.skillId === 'nhatKich')) {
        recordNinjaTocKichStrike(world, attacker, target, events);
      }
    }
  }

  if (!evaded && !isReflected && !targetIsStructure && attacker && dmg > 0) {
    onHitLanded(world, attacker, hit.targetId, dmg, events);
  }

  if (!evaded && !isReflected && attacker && dmg > 0 && world.config.mode === 'tamLo') {
    applyTamLoItemHitEffects(world, attacker, target, hit, dmg, events);
  }

  if (!evaded && !isReflected && !targetIsStructure && hit.fxGroupId !== undefined) {
    onCastLanded(world, hit, attacker, target, events);
  }

  if (!evaded && !isReflected && !targetIsStructure && hit.hutMauGroupId !== undefined) {
    resolveHutMauOnHit(world, hit, proc, events);
  }

  return { landed: !evaded && !isReflected, evaded: false, targetActive: true };
}

const DAO_ND_PREFIX = 'daoNd:';

function forEachRemainingCastHit(
  world: World,
  hit: PendingHit,
  fn: (p: PendingHit) => void,
): void {
  for (const p of world.pendingHits) {
    if (
      p !== hit &&
      p.id > hit.id &&
      p.triggerTick >= world.tick &&
      p.attackerId === hit.attackerId &&
      p.skillId === hit.skillId
    ) {
      fn(p);
    }
  }
}

function markNguTinhCastOutcome(
  world: World,
  hit: PendingHit,
  targetId: number,
  dodged: boolean,
): void {
  forEachRemainingCastHit(world, hit, (p) => {
    if (dodged) {
      p.nguTinhDodgedIds = p.nguTinhDodgedIds ? [...p.nguTinhDodgedIds, targetId] : [targetId];
    } else {
      p.nguTinhPassedIds = p.nguTinhPassedIds ? [...p.nguTinhPassedIds, targetId] : [targetId];
    }
  });
}

function collectSplashCandidates(
  world: World,
  attacker: FighterState,
  excludeTargetId: number,
  radius: number,
): AnyCombatTarget[] {
  const candidates: { f: AnyCombatTarget; d: number }[] = [];
  for (const f of world.fighters) {
    if (f.id === attacker.id || f.id === excludeTargetId) continue;
    if (f.teamId === attacker.teamId || !isFighterActive(f)) continue;
    const d = distanceBetween(attacker, f);
    if (d <= radius + RANGE_EPSILON) candidates.push({ f, d });
  }
  for (const b of world.bosses) {
    if (b.id === excludeTargetId || b.teamId === attacker.teamId || !isBossActive(b)) continue;
    const d = Math.max(0, distanceBetween(attacker, b) - bossExtraRadius(b));
    if (d <= radius + RANGE_EPSILON) candidates.push({ f: b, d });
  }
  for (const m of world.minions) {
    if (m.id === excludeTargetId || m.teamId === attacker.teamId || !isMinionActive(m)) continue;
    const d = distanceBetween(attacker, m);
    if (d <= radius + RANGE_EPSILON) candidates.push({ f: m, d });
  }
  // 23b: splash reaches jungle monsters only when the main target is a monster or the caster is a human player
  // (bots never pull a camp by accident).
  const monsters = world.tamLo?.monsters;
  if (monsters && monsters.length > 0 && (attacker.tier === 'human' || findMonster(world, excludeTargetId) !== undefined)) {
    for (const m of monsters) {
      if (m.id === excludeTargetId || !isMonsterActive(m) || isMonsterInvulnerable(m)) continue;
      const d = Math.max(0, distanceBetween(attacker, m) - bossExtraRadius(m));
      if (d <= radius + RANGE_EPSILON) candidates.push({ f: m, d });
    }
  }
  candidates.sort((a, b) => (Math.abs(a.d - b.d) > 1e-9 ? a.d - b.d : a.f.id - b.f.id));
  return candidates.map((c) => c.f);
}

interface SplashCastDodgeResult {
  readonly skip: boolean;
  readonly multiplier: number;
  readonly bonus: number;
  readonly noDodge: boolean | undefined;
}

function resolveSplashCastDodge(
  world: World,
  hit: PendingHit,
  target: AnyCombatTarget,
  castDodgeRewardDamage: number,
  sideHitMult: number,
  sideHitBonus: number,
  sideBaseDamage: number,
  proc: string,
  events: SimEvent[],
): SplashCastDodgeResult {
  if (isBossActor(target) || isStructureActor(target) || isMinionActor(target) || isMonsterActor(target)) {
    return { skip: false, multiplier: sideHitMult, bonus: sideHitBonus, noDodge: hit.noDodge };
  }
  const sideDodge = getCharacter(target.characterId, world.config.balance, world.config.mode).dodge;
  if (sideDodge?.mode !== 'cast') {
    return { skip: false, multiplier: sideHitMult, bonus: sideHitBonus, noDodge: hit.noDodge };
  }
  const alreadyDodged = hit.nguTinhDodgedIds?.includes(target.id) ?? false;
  const alreadyPassed = hit.nguTinhPassedIds?.includes(target.id) ?? false;
  let dodged = alreadyDodged;
  if (!alreadyDodged && !alreadyPassed) {
    dodged = rollDodge(world, target, hit.dodgeMult);
    markNguTinhCastOutcome(world, hit, target.id, dodged);
    if (dodged) {
      applyDodgeReward(world, target, castDodgeRewardDamage, events);
      events.push({
        type: 'hit',
        tick: world.tick,
        actor: hit.attackerId,
        targetId: target.id,
        skillId: hit.skillId,
        dmg: 0,
        evaded: true,
        hitIndex: hit.hitIndex,
        multiplier: sideHitMult,
        proc,
      });
    }
  }
  if (!dodged) {
    return { skip: false, multiplier: sideHitMult, bonus: sideHitBonus, noDodge: hit.noDodge };
  }
  if (sideHitMult <= 1 || sideBaseDamage <= 0) {
    return { skip: true, multiplier: sideHitMult, bonus: sideHitBonus, noDodge: hit.noDodge };
  }
  return { skip: false, multiplier: sideHitMult - 1, bonus: 0, noDodge: true };
}

function markHutMauSideExcluded(world: World, hit: PendingHit, targetId: number): void {
  forEachRemainingCastHit(world, hit, (p) => {
    p.hutMauSideExcluded = p.hutMauSideExcluded ? [...p.hutMauSideExcluded, targetId] : [targetId];
  });
}

/** Ngũ Tinh Thương: on every hit of the cast, up to 4 other nearby enemies each take a single-hit splash (same base and bonus, never multiplied by kẹp). */
function resolveNguTinh(world: World, hit: PendingHit, events: SimEvent[]): void {
  const attacker = findFighter(world, hit.attackerId);
  if (!attacker || !isFighterActive(attacker)) return;
  const castSkill = getSkillFor(attacker, hit.skillId, undefined, undefined, world.config.mode);
  const castBaseDamage = castSkill ? skillBaseTotal(castSkill, 0) : hit.baseDamage;
  const candidates = collectSplashCandidates(world, attacker, hit.targetId, NGU_TINH_RADIUS);
  candidates.slice(0, NGU_TINH_MAX_TARGETS).forEach((f) => {
    const sideNeedsHutMau =
      !isBossActor(f) &&
      !isStructureActor(f) &&
      !isMinionActor(f) && !isMonsterActor(f) &&
      getCharacter(f.characterId, world.config.balance, world.config.mode).lifesteal !== undefined &&
      !(hit.hutMauSideExcluded?.includes(f.id));
    const dodgeRes = resolveSplashCastDodge(
      world,
      hit,
      f,
      castBaseDamage,
      1,
      hit.bonus,
      hit.baseDamage,
      'nguTinh',
      events,
    );
    if (dodgeRes.skip) return;

    const outcome = dealHitOutcome(
      world,
      {
        id: world.nextHitId++,
        attackerId: hit.attackerId,
        targetId: f.id,
        skillId: hit.skillId,
        hitIndex: hit.hitIndex,
        triggerTick: world.tick,
        baseDamage: hit.baseDamage,
        multiplier: dodgeRes.multiplier,
        bonus: dodgeRes.bonus,
        procs: [],
        ...(dodgeRes.noDodge ? { noDodge: true } : {}),
        ...(sideNeedsHutMau ? { hutMauGroupId: world.nextHitId } : {}),
      },
      events,
      'nguTinh',
    );
    if (outcome.landed && sideNeedsHutMau) {
      markHutMauSideExcluded(world, hit, f.id);
    }
  });
  if (hit.hitIndex === 0) {
    hitVisibleEnemyWardsInRadius(world, attacker, NGU_TINH_RADIUS, hit.skillId, events, 0, 'nguTinh');
  }
}

/** Đao Pháp F1 2m splash: hits all other alive enemies within 2m of Đao khách at 60% base + procs; kẹp release multiplier applies to at most 2 nearest splash targets; non-kẹp grants +1 Nhiệt đan (Tam Lộ: 15% roll) once per landed splash target per cast. */
function resolveDaoPhapSplash(world: World, hit: PendingHit, events: SimEvent[]): void {
  const attacker = findFighter(world, hit.attackerId);
  if (!attacker) return;
  const castSkill = getSkillFor(attacker, hit.skillId, undefined, undefined, world.config.mode);
  const castSplashBase = Math.round(
    (castSkill ? skillBaseTotal(castSkill, 0) : hit.baseDamage) * DAO_PHAP_SPLASH_MULT,
  );
  const candidates = collectSplashCandidates(world, attacker, hit.targetId, DAO_PHAP_SPLASH_RADIUS);
  if (hit.hitIndex === 0) {
    hitVisibleEnemyWardsInRadius(world, attacker, DAO_PHAP_SPLASH_RADIUS, hit.skillId, events, 0, DAO_PHAP_SPLASH_PROC);
  }
  if (candidates.length === 0) return;

  const splashBase = hit.baseDamage * DAO_PHAP_SPLASH_MULT;
  const splashBonus = hit.bonus * DAO_PHAP_SPLASH_MULT;
  const isKepRelease = hit.multiplier > 1;
  const canGrantNdBase = hit.multiplier === 1 && !hit.noDodge;

  for (let idx = 0; idx < candidates.length; idx += 1) {
    const f = candidates[idx]!;
    if (!isActorActive(f)) continue;

    const sideNeedsHutMau =
      !isBossActor(f) &&
      !isStructureActor(f) &&
      !isMinionActor(f) && !isMonsterActor(f) &&
      getCharacter(f.characterId, world.config.balance, world.config.mode).lifesteal !== undefined &&
      !(hit.hutMauSideExcluded?.includes(f.id));
    const rawSideMult = isKepRelease && idx < DAO_PHAP_SPLASH_KEP_MAX_TARGETS ? hit.multiplier : 1;
    const dodgeRes = resolveSplashCastDodge(
      world,
      hit,
      f,
      castSplashBase,
      rawSideMult,
      splashBonus,
      splashBase,
      DAO_PHAP_SPLASH_PROC,
      events,
    );
    if (dodgeRes.skip) continue;

    const ndToken = `${DAO_ND_PREFIX}${f.id}`;
    const grantNdForTarget = canGrantNdBase && !hit.procs.includes(ndToken);

    const outcome = dealHitOutcome(
      world,
      {
        id: world.nextHitId++,
        attackerId: hit.attackerId,
        targetId: f.id,
        skillId: hit.skillId,
        hitIndex: hit.hitIndex,
        triggerTick: world.tick,
        baseDamage: splashBase,
        multiplier: dodgeRes.multiplier,
        bonus: dodgeRes.bonus,
        procs: [],
        ...(dodgeRes.noDodge ? { noDodge: true } : {}),
        ...(sideNeedsHutMau ? { hutMauGroupId: world.nextHitId } : {}),
      },
      events,
      DAO_PHAP_SPLASH_PROC,
    );

    if (grantNdForTarget && !outcome.evaded) {
      forEachRemainingCastHit(world, hit, (p) => {
        if (!p.procs.includes(ndToken)) p.procs.push(ndToken);
      });
      if (
        attacker.nhietDan < NHIET_DAN_MAX &&
        (world.config.mode !== 'tamLo' || rollChance(world, TAM_LO_NHIET_DAN_SPLASH_CHANCE))
      ) {
        attacker.nhietDan += 1;
        if (world.config.mode === 'tamLo' && attacker.nhietDanDecayTicks === 0) {
          attacker.nhietDanDecayTicks = TAM_LO_NHIET_DAN_DECAY_TICKS;
        }
        events.push({ type: 'nhietDan', tick: world.tick, actor: attacker.id, count: attacker.nhietDan });
      }
    }

    if (outcome.landed && sideNeedsHutMau) {
      markHutMauSideExcluded(world, hit, f.id);
    }
  }
}

function isMatchEnded(world: World): boolean {
  return world.phase === 'matchEnd';
}

/** Resolve all pending hits scheduled for the current tick (rolling evade at impact) and drop hits onto dead targets. */
export function resolvePendingHits(world: World, events: SimEvent[]): void {
  const futureHits: PendingHit[] = [];

  for (const hit of world.pendingHits) {
    if (isMatchEnded(world)) break;
    if (hit.projX !== undefined && hit.projZ !== undefined) {
      const projTarget = findAnyCombatTarget(world, hit.targetId);
      if (!projTarget || !isActorActive(projTarget)) continue;
      const denom = Math.max(1, hit.triggerTick - world.tick + 1);
      const nx = denom === 1 ? projTarget.x : hit.projX + (projTarget.x - hit.projX) / denom;
      const nz = denom === 1 ? projTarget.z : hit.projZ + (projTarget.z - hit.projZ) / denom;
      const ray = traceTamLoProjectile(hit.projX, hit.projZ, nx, nz);
      if (ray.hitWall) continue;
      hit.projX = ray.x;
      hit.projZ = ray.z;
    }
    if (hit.triggerTick > world.tick) {
      futureHits.push(hit);
      continue;
    }
    if (!hit.nguTinhOnly) {
      if (hit.skillId === THIEN_KIEM_SKILL.id) {
        const landTarget = findAnyCombatTarget(world, hit.targetId);
        if (landTarget && isActorActive(landTarget)) {
          events.push({
            type: 'skySwordLand',
            tick: world.tick,
            actor: hit.attackerId,
            targetId: hit.targetId,
            x: landTarget.x,
            z: landTarget.z,
          });
        }
      }
      const attacker = findFighter(world, hit.attackerId);
      const attackerWasActive = attacker !== undefined && isFighterActive(attacker);
      const outcome = dealHitOutcome(world, hit, events, hit.proc);
      if (hit.skillId === THIEN_LOI_SKILL.id && outcome.landed) {
        const struck = findFighter(world, hit.targetId);
        if (struck && isFighterActive(struck)) struck.inv.shockTicks = ccTicksFor(struck, THIEN_LOI_SLOW_TICKS);
      }
      // 86: Đao Pháp F1 remaining hits (e.g. hit 3) still deal splash damage to nearby enemies even if hit 1/2 killed the primary target.
      if (
        !isMatchEnded(world) &&
        hit.skillId === 'daoPhap' &&
        attackerWasActive &&
        !hit.noDodge &&
        !outcome.evaded
      ) {
        resolveDaoPhapSplash(world, hit, events);
      }
    }
    if (!isMatchEnded(world) && hit.procs.includes('nguTinh')) {
      resolveNguTinh(world, hit, events);
    }
  }

  if (isMatchEnded(world)) {
    world.pendingHits = [];
    return;
  }

  world.pendingHits = futureHits.filter((hit) => {
    if (hit.nguTinhOnly) return true;
    const target = findAnyCombatTarget(world, hit.targetId);
    if (target !== undefined && isActorActive(target)) return true;
    // 86: Keep remaining Đao Pháp F1 hits alive so hit 2/3 still splash if hit 1/2 killed the primary target.
    if (hit.skillId === 'daoPhap' && !hit.noDodge) {
      const atk = findFighter(world, hit.attackerId);
      return atk !== undefined && isFighterActive(atk);
    }
    return false;
  });
}
