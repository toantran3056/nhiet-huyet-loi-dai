import { applyDamageAndCheckDeath, breakStealth, cancelRecall } from '../combat';
import { clampToArena, distanceBetween, findFighter, isFighterActive } from '../entity';
import { getSkillFor } from '../skills';
import type { FighterState, SimEvent, TamLoSubSkillId, TamLoSubSkillState, World } from '../types';
import { healTamLoFighter, tamLoCcTicks } from './items';
import { isTamLoBodyClearAt, nearestTamLoWalkablePoint } from './nav';
import { TAM_LO_ARENA_HALF_SIZE, TAM_LO_TICKS_PER_REAL_SEC } from './mapConfig';
import { isActorVisibleToTeam, isTargetVisibleToFighter } from './vision';
import { recordTamLoHeroAggro } from './tamLo';
import { isTamLoWardTargetId, tamLoWardTargetId } from './wards';

const T = TAM_LO_TICKS_PER_REAL_SEC; // 48 ticks per real second
const SUB_BODY_RADIUS = 0.5;

export const TAM_LO_SUB_SKILL_IDS: readonly TamLoSubSkillId[] = [
  'flash',
  'ghost',
  'heal',
  'barrier',
  'ignite',
  'exhaust',
  'cleanse',
  'teleport',
];

export interface TamLoSubSkillDef {
  readonly id: TamLoSubSkillId;
  readonly cooldownSec: number;
  readonly cooldownTicks: number;
  readonly targetKind: 'direction' | 'self' | 'enemyHero' | 'allyMap';
  readonly range: number;
}

export const TAM_LO_SUB_SKILLS: Readonly<Record<TamLoSubSkillId, TamLoSubSkillDef>> = {
  flash: { id: 'flash', cooldownSec: 180, cooldownTicks: 180 * T, targetKind: 'direction', range: 7.0 },
  ghost: { id: 'ghost', cooldownSec: 150, cooldownTicks: 150 * T, targetKind: 'self', range: 0 },
  heal: { id: 'heal', cooldownSec: 240, cooldownTicks: 240 * T, targetKind: 'self', range: 12.0 },
  barrier: { id: 'barrier', cooldownSec: 180, cooldownTicks: 180 * T, targetKind: 'self', range: 0 },
  ignite: { id: 'ignite', cooldownSec: 180, cooldownTicks: 180 * T, targetKind: 'enemyHero', range: 10.0 },
  exhaust: { id: 'exhaust', cooldownSec: 240, cooldownTicks: 240 * T, targetKind: 'enemyHero', range: 10.0 },
  cleanse: { id: 'cleanse', cooldownSec: 240, cooldownTicks: 240 * T, targetKind: 'self', range: 0 },
  teleport: { id: 'teleport', cooldownSec: 240, cooldownTicks: 240 * T, targetKind: 'allyMap', range: 999 },
};

export const SUB_FLASH_RANGE = 7.0;
export const SUB_GHOST_TICKS = 10 * T;
export const SUB_HEAL_BASE = 600;
export const SUB_HEAL_PER_LV = 50;
export const SUB_HEAL_SPEED_MULT = 1.3;
export const SUB_HEAL_SPEED_TICKS = Math.round(1.5 * T);
export const SUB_HEAL_DEBUFF_TICKS = 35 * T;
export const SUB_HEAL_RADIUS = 12.0;
export const SUB_BARRIER_BASE = 350;
export const SUB_BARRIER_PER_LV = 40;
export const SUB_BARRIER_TICKS = Math.round(2.5 * T);
export const SUB_IGNITE_BASE = 200;
export const SUB_IGNITE_PER_LV = 35;
export const SUB_IGNITE_TICKS = 5 * T;
export const SUB_IGNITE_RANGE = 10.0;
export const SUB_EXHAUST_TICKS = 5 * T;
export const SUB_EXHAUST_SLOW_MULT = 0.6;
export const SUB_EXHAUST_DMG_MULT = 0.7;
export const SUB_EXHAUST_RANGE = 10.0;
export const SUB_CLEANSE_TENACITY_TICKS = 4 * T;
export const SUB_CLEANSE_TENACITY_MULT = 0.25; // 75% CC duration reduction
export const SUB_TP_CHANNEL_TICKS = 3 * T;
export const SUB_TP_UPGRADE_ELAPSED_TICKS = 10 * 60 * T; // 10:00 real
export const SUB_TP_SPEED_BASE = 45; // m/s before 10m
export const SUB_TP_SPEED_UPGRADED = 120; // m/s after 10m
export const SUB_TP_LAND_SPEED_MULT = 1.5;
export const SUB_TP_LAND_SPEED_TICKS = 4 * T;

export function isValidTamLoSubSkillId(id: unknown): id is TamLoSubSkillId {
  return typeof id === 'string' && id in TAM_LO_SUB_SKILLS;
}

/** Normalize any 2-element choice into 2 distinct valid Tam Lộ sub-skill IDs. */
export function normalizeTamLoSubSkills(
  raw: readonly [string, string] | readonly string[] | undefined,
  characterId?: string,
): [TamLoSubSkillId, TamLoSubSkillId] {
  const def = defaultTamLoSubSkills(characterId);
  if (!raw || raw.length < 2) return def;
  const a = isValidTamLoSubSkillId(raw[0]) ? raw[0] : def[0];
  let b = isValidTamLoSubSkillId(raw[1]) ? raw[1] : def[1];
  if (b === a) {
    b = TAM_LO_SUB_SKILL_IDS.find((id) => id !== a) ?? 'heal';
  }
  return [a, b];
}

/** Role-appropriate default 2 sub-skills for each hero (used by AI bots & as player default). */
export function defaultTamLoSubSkills(characterId?: string): [TamLoSubSkillId, TamLoSubSkillId] {
  switch (characterId) {
    case 'cungThu':
      return ['flash', 'heal'];
    case 'daiPhu':
      return ['flash', 'exhaust'];
    case 'ninja':
    case 'bachPhong':
      return ['flash', 'ignite'];
    case 'daoKhach':
      return ['ghost', 'teleport'];
    case 'quyenSu':
      return ['flash', 'barrier'];
    case 'thietThuong':
      return ['flash', 'ghost'];
    case 'kiemKhach':
    default:
      return ['flash', 'ignite'];
  }
}

export function createInitialSubSkillState(
  slots: readonly [TamLoSubSkillId, TamLoSubSkillId],
): TamLoSubSkillState {
  return {
    slots: [slots[0], slots[1]],
    cooldowns: [0, 0],
    ghostTicks: 0,
    healSpeedTicks: 0,
    healDebuffTicks: 0,
    barrierTicks: 0,
    barrierAmount: 0,
    igniteTicks: 0,
    igniteTotal: 0,
    igniteSrc: 0,
    exhaustTicks: 0,
    cleanseTenacityTicks: 0,
    tpChannelTicks: 0,
    tpFlying: false,
    tpUpgraded: false,
    tpTargetX: 0,
    tpTargetZ: 0,
    tpLandSpeedTicks: 0,
  };
}

export function cloneSubSkillState(s: TamLoSubSkillState | undefined): TamLoSubSkillState | undefined {
  if (!s) return undefined;
  return {
    slots: [s.slots[0], s.slots[1]],
    cooldowns: [s.cooldowns[0], s.cooldowns[1]],
    ghostTicks: s.ghostTicks,
    healSpeedTicks: s.healSpeedTicks,
    healDebuffTicks: s.healDebuffTicks,
    barrierTicks: s.barrierTicks,
    barrierAmount: s.barrierAmount,
    igniteTicks: s.igniteTicks,
    igniteTotal: s.igniteTotal,
    igniteSrc: s.igniteSrc,
    exhaustTicks: s.exhaustTicks,
    cleanseTenacityTicks: s.cleanseTenacityTicks,
    tpChannelTicks: s.tpChannelTicks,
    tpFlying: s.tpFlying,
    tpUpgraded: s.tpUpgraded,
    tpTargetX: s.tpTargetX,
    tpTargetZ: s.tpTargetZ,
    tpLandSpeedTicks: s.tpLandSpeedTicks,
  };
}

/** Clear active buffs/debuffs/channels on death while preserving chosen slots and cooldowns. */
export function clearTamLoSubSkillTimersOnDeath(f: FighterState): void {
  const s = f.subSkills;
  if (!s) return;
  s.ghostTicks = 0;
  s.healSpeedTicks = 0;
  s.barrierTicks = 0;
  s.barrierAmount = 0;
  s.igniteTicks = 0;
  s.igniteTotal = 0;
  s.igniteSrc = 0;
  s.exhaustTicks = 0;
  s.cleanseTenacityTicks = 0;
  s.tpChannelTicks = 0;
  s.tpFlying = false;
  s.tpUpgraded = false;
  s.tpLandSpeedTicks = 0;
}

/** Wire compact tuple for TamLoSubSkillState. */
export type TamLoSubSkillWire = readonly [
  TamLoSubSkillId,
  TamLoSubSkillId,
  number, // cd0
  number, // cd1
  number, // ghostTicks
  number, // healSpeedTicks
  number, // healDebuffTicks
  number, // barrierTicks
  number, // barrierAmount
  number, // igniteTicks
  number, // igniteTotal
  number, // igniteSrc
  number, // exhaustTicks
  number, // cleanseTenacityTicks
  number, // tpChannelTicks
  number, // flags (bit0=tpFlying, bit1=tpUpgraded)
  number, // tpTargetX (0.1m quantized)
  number, // tpTargetZ (0.1m quantized)
  number, // tpLandSpeedTicks
];

export function encodeSubSkillState(s: TamLoSubSkillState): TamLoSubSkillWire {
  const flags = (s.tpFlying ? 1 : 0) | (s.tpUpgraded ? 2 : 0);
  return [
    s.slots[0],
    s.slots[1],
    s.cooldowns[0],
    s.cooldowns[1],
    s.ghostTicks,
    s.healSpeedTicks,
    s.healDebuffTicks,
    s.barrierTicks,
    s.barrierAmount,
    s.igniteTicks,
    s.igniteTotal,
    s.igniteSrc,
    s.exhaustTicks,
    s.cleanseTenacityTicks,
    s.tpChannelTicks,
    flags,
    Math.round(s.tpTargetX * 10),
    Math.round(s.tpTargetZ * 10),
    s.tpLandSpeedTicks,
  ];
}

export function decodeSubSkillState(w: TamLoSubSkillWire): TamLoSubSkillState {
  const slots = normalizeTamLoSubSkills([w[0], w[1]]);
  const flags = w[15] | 0;
  return {
    slots,
    cooldowns: [w[2] | 0, w[3] | 0],
    ghostTicks: w[4] | 0,
    healSpeedTicks: w[5] | 0,
    healDebuffTicks: w[6] | 0,
    barrierTicks: w[7] | 0,
    barrierAmount: w[8] | 0,
    igniteTicks: w[9] | 0,
    igniteTotal: w[10] | 0,
    igniteSrc: w[11] | 0,
    exhaustTicks: w[12] | 0,
    cleanseTenacityTicks: w[13] | 0,
    tpChannelTicks: w[14] | 0,
    tpFlying: (flags & 1) !== 0,
    tpUpgraded: (flags & 2) !== 0,
    tpTargetX: (w[16] | 0) / 10,
    tpTargetZ: (w[17] | 0) / 10,
    tpLandSpeedTicks: w[18] | 0,
  };
}

/** Movement speed multiplier from active Tam Lộ sub-skills (Ghost, Heal speed, TP land speed, Exhaust slow). */
export function tamLoSubSkillSpeedMult(world: World, f: FighterState): number {
  if (world.config.mode !== 'tamLo' || !f.subSkills) return 1;
  const s = f.subSkills;
  let mult = 1;
  if (s.ghostTicks > 0) {
    const lv = Math.max(1, Math.min(18, f.level));
    const bonus = 0.24 + (0.24 * (lv - 1)) / 17; // 24% -> 48%
    mult *= 1 + bonus;
  }
  if (s.healSpeedTicks > 0) mult *= SUB_HEAL_SPEED_MULT;
  if (s.tpLandSpeedTicks > 0) mult *= SUB_TP_LAND_SPEED_MULT;
  if (s.exhaustTicks > 0) mult *= SUB_EXHAUST_SLOW_MULT;
  return mult;
}

/** Outgoing damage multiplier from Làm Suy Yếu (-30% damage dealt). */
export function tamLoSubSkillDamageMult(f: FighterState | null | undefined): number {
  if (!f?.subSkills) return 1;
  return f.subSkills.exhaustTicks > 0 ? SUB_EXHAUST_DMG_MULT : 1;
}

/** True while channeling or flying Bay Xuyên Bản Đồ (locks movement & casts). */
export function isSubSkillTeleportBusy(f: FighterState): boolean {
  const s = f.subSkills;
  return Boolean(s && (s.tpChannelTicks > 0 || s.tpFlying));
}

/** True while flying with Bay Xuyên Bản Đồ (unstoppable & untargetable/immune to damage). */
export function isSubSkillTeleportFlying(f: FighterState): boolean {
  return Boolean(f.subSkills?.tpFlying);
}

/** Resolve Flash landing point up to SUB_FLASH_RANGE m along (dirX, dirZ), allowing wall jumps. */
function resolveFlashDestination(
  world: World,
  f: FighterState,
  targetX: number,
  targetZ: number,
): { x: number; z: number; facing: number } {
  let dx = targetX - f.x;
  let dz = targetZ - f.z;
  let dist = Math.hypot(dx, dz);
  if (dist < 0.05) {
    dx = Math.sin(f.facing);
    dz = Math.cos(f.facing);
    dist = SUB_FLASH_RANGE;
  } else {
    dx /= dist;
    dz /= dist;
    dist = Math.min(SUB_FLASH_RANGE, dist);
  }
  const facing = Math.atan2(dx, dz);
  const limit = TAM_LO_ARENA_HALF_SIZE - 1.0;
  const clampB = (v: number) => Math.max(-limit, Math.min(limit, v));

  // 1. Try exact desired point, then pop slightly forward (up to +1.8m) to clear a thin wall if cursor landed inside it.
  for (let extra = 0; extra <= 1.8; extra += 0.3) {
    const px = clampB(f.x + dx * (dist + extra));
    const pz = clampB(f.z + dz * (dist + extra));
    if (isTamLoBodyClearAt(px, pz)) {
      return { x: px, z: pz, facing };
    }
  }
  // 2. Step backward toward caster until walkable.
  for (let d = dist - 0.3; d >= 0.3; d -= 0.3) {
    const px = clampB(f.x + dx * d);
    const pz = clampB(f.z + dz * d);
    if (isTamLoBodyClearAt(px, pz)) {
      return { x: px, z: pz, facing };
    }
  }
  const fallback = nearestTamLoWalkablePoint(clampB(f.x + dx * dist), clampB(f.z + dz * dist), SUB_BODY_RADIUS);
  const clamped = clampToArena(fallback.x, fallback.z, world.config.arenaHalfSize);
  return { x: clamped.x, z: clamped.z, facing };
}

/** Pick a valid enemy hero target for Ignite / Exhaust within `maxRange`. */
function pickEnemyHeroTarget(
  world: World,
  caster: FighterState,
  maxRange: number,
  explicitTargetId?: number,
): FighterState | null {
  const check = (id: number | null | undefined): FighterState | null => {
    if (id === null || id === undefined) return null;
    const f = findFighter(world, id);
    if (!f || f.teamId === caster.teamId || !isFighterActive(f)) return null;
    if (!isTargetVisibleToFighter(world, caster, f)) return null;
    if (isSubSkillTeleportFlying(f)) return null;
    if (distanceBetween(caster, f) > maxRange + 0.15) return null;
    return f;
  };
  const direct = check(explicitTargetId) ?? check(caster.targetId);
  if (direct) return direct;
  let best: FighterState | null = null;
  let bestDist = Infinity;
  for (const f of world.fighters) {
    if (f.teamId === caster.teamId || !isFighterActive(f)) continue;
    if (!isActorVisibleToTeam(world, f, caster.teamId) || isSubSkillTeleportFlying(f)) continue;
    const d = distanceBetween(caster, f);
    if (d <= maxRange + 0.15 && (d < bestDist || (d === bestDist && best !== null && f.id < best.id))) {
      best = f;
      bestDist = d;
    }
  }
  return best;
}

/** Resolve an allied structure, minion, or vision ward destination for Dịch Chuyển. */
export function pickTeleportDestination(
  world: World,
  caster: FighterState,
  cmdX?: number,
  cmdZ?: number,
  targetId?: number,
): { x: number; z: number } | null {
  const minSelfDist = 4.0;
  // 1. Explicit targetId (structure / minion / ward)
  if (targetId !== undefined) {
    const st = world.structures.find((s) => s.id === targetId && s.teamId === caster.teamId && s.hp > 0);
    if (st && Math.hypot(st.x - caster.x, st.z - caster.z) >= minSelfDist) return { x: st.x, z: st.z };
    const mn = world.minions.find((m) => m.id === targetId && m.teamId === caster.teamId && m.hp > 0);
    if (mn && Math.hypot(mn.x - caster.x, mn.z - caster.z) >= minSelfDist) return { x: mn.x, z: mn.z };
    if (isTamLoWardTargetId(targetId) && world.tamLo) {
      for (const w of world.tamLo.wards) {
        if (w.teamId === caster.teamId && w.hp > 0 && tamLoWardTargetId(w) === targetId) {
          if (Math.hypot(w.x - caster.x, w.z - caster.z) >= minSelfDist) return { x: w.x, z: w.z };
        }
      }
    }
  }

  // 2. Nearest allied structure / minion / ward to (cmdX, cmdZ) within 8m on the 3D map
  const refX = cmdX ?? caster.x;
  const refZ = cmdZ ?? caster.z;
  let best: { x: number; z: number } | null = null;
  let bestD = cmdX !== undefined && cmdZ !== undefined ? 8.0 : Infinity;

  const consider = (x: number, z: number): void => {
    if (Math.hypot(x - caster.x, z - caster.z) < minSelfDist) return;
    const d = Math.hypot(x - refX, z - refZ);
    if (d < bestD) {
      bestD = d;
      best = { x, z };
    }
  };
  for (const s of world.structures) {
    if (s.teamId === caster.teamId && s.hp > 0) consider(s.x, s.z);
  }
  for (const m of world.minions) {
    if (m.teamId === caster.teamId && m.hp > 0) consider(m.x, m.z);
  }
  if (world.tamLo) {
    for (const w of world.tamLo.wards) {
      if (w.teamId === caster.teamId && w.hp > 0) consider(w.x, w.z);
    }
  }
  return best;
}

/** Handle `{ type: 'subSkill', slot, x?, z?, targetId? }` command in Tam Lộ. */
export function handleSubSkillCommand(
  world: World,
  f: FighterState,
  slot: 0 | 1,
  events: SimEvent[],
  x?: number,
  z?: number,
  targetId?: number,
): void {
  if (world.config.mode !== 'tamLo' || world.phase !== 'fighting' || !isFighterActive(f)) return;
  const s = f.subSkills;
  if (!s) return;
  if (slot !== 0 && slot !== 1) return;
  if (s.cooldowns[slot] > 0) return;
  if (f.inv.invulnTicks > 0 || isSubSkillTeleportBusy(f)) return;

  const id = s.slots[slot];
  const def = TAM_LO_SUB_SKILLS[id];
  const lv = Math.max(1, Math.min(18, f.level));

  switch (id) {
    case 'flash': {
      // Cannot flash while rooted or during an uninterruptible cast.
      if (f.rootTicks > 0) return;
      if (f.cast !== null) {
        const activeSkill = getSkillFor(f, f.cast.skillId, f.cast.targetId, Boolean(f.cast.tocKich), world.config.mode);
        if (activeSkill?.uninterruptible) return;
      }
      const dest = resolveFlashDestination(world, f, x ?? f.x + Math.sin(f.facing) * SUB_FLASH_RANGE, z ?? f.z + Math.cos(f.facing) * SUB_FLASH_RANGE);
      cancelRecall(world, f, events);
      if (f.cast !== null && !f.cast.committed) {
        events.push({ type: 'cancel', tick: world.tick, actor: f.id, skillId: f.cast.skillId });
        f.cast = null;
        f.state = 'idle';
      }
      f.x = dest.x;
      f.z = dest.z;
      f.facing = dest.facing;
      f.moveTarget = null;
      f.rememberedMove = null;
      f.chaseSkillId = null;
      if (f.state === 'move' || f.state === 'chase') f.state = 'idle';
      s.cooldowns[slot] = def.cooldownTicks;
      breakStealth(world, f, 'action', events);
      events.push({ type: 'proc', tick: world.tick, actor: f.id, procId: 'sub_flash', targetId: f.id });
      return;
    }

    case 'ghost': {
      s.ghostTicks = SUB_GHOST_TICKS;
      s.cooldowns[slot] = def.cooldownTicks;
      breakStealth(world, f, 'action', events);
      events.push({ type: 'proc', tick: world.tick, actor: f.id, procId: 'sub_ghost', targetId: f.id });
      return;
    }

    case 'heal': {
      breakStealth(world, f, 'action', events);
      const baseHeal = SUB_HEAL_BASE + SUB_HEAL_PER_LV * (lv - 1);
      const applyTo = (recipient: FighterState): void => {
        const rs = recipient.subSkills;
        const mult = rs && rs.healDebuffTicks > 0 ? 0.5 : 1.0;
        const amt = Math.max(1, Math.round(baseHeal * mult));
        const gained = healTamLoFighter(recipient, amt);
        if (rs) {
          rs.healSpeedTicks = Math.max(rs.healSpeedTicks, SUB_HEAL_SPEED_TICKS);
          rs.healDebuffTicks = SUB_HEAL_DEBUFF_TICKS;
        }
        if (gained > 0) {
          events.push({ type: 'proc', tick: world.tick, actor: f.id, procId: 'sub_heal', targetId: recipient.id, dmg: gained });
        }
      };
      applyTo(f);
      // Find 1 nearest ally hero within 12m (prefer lowest HP% if tied/close, deterministic tie-break by distance then id).
      let allyBest: FighterState | null = null;
      let allyBestD = Infinity;
      for (const a of world.fighters) {
        if (a.id === f.id || a.teamId !== f.teamId || !isFighterActive(a) || isSubSkillTeleportFlying(a)) continue;
        const d = distanceBetween(f, a);
        if (d <= SUB_HEAL_RADIUS && (d < allyBestD || (d === allyBestD && allyBest !== null && a.id < allyBest.id))) {
          allyBest = a;
          allyBestD = d;
        }
      }
      if (allyBest) {
        applyTo(allyBest);
      }
      s.cooldowns[slot] = def.cooldownTicks;
      events.push({ type: 'proc', tick: world.tick, actor: f.id, procId: 'sub_heal', targetId: allyBest ? allyBest.id : f.id });
      return;
    }

    case 'barrier': {
      const amt = SUB_BARRIER_BASE + SUB_BARRIER_PER_LV * (lv - 1);
      s.barrierAmount = amt;
      s.barrierTicks = SUB_BARRIER_TICKS;
      s.cooldowns[slot] = def.cooldownTicks;
      breakStealth(world, f, 'action', events);
      events.push({ type: 'proc', tick: world.tick, actor: f.id, procId: 'sub_barrier', targetId: f.id, dmg: amt });
      return;
    }

    case 'ignite': {
      const target = pickEnemyHeroTarget(world, f, SUB_IGNITE_RANGE, targetId);
      if (!target || !target.subSkills) return;
      breakStealth(world, f, 'action', events);
      const total = SUB_IGNITE_BASE + SUB_IGNITE_PER_LV * (lv - 1);
      target.subSkills.igniteTicks = SUB_IGNITE_TICKS;
      target.subSkills.igniteTotal = total;
      target.subSkills.igniteSrc = f.id;
      target.inv.healCutTicks = Math.max(target.inv.healCutTicks, SUB_IGNITE_TICKS);
      target.revealTicks[f.teamId] = Math.max(target.revealTicks[f.teamId], SUB_IGNITE_TICKS);
      recordTamLoHeroAggro(world, f, target);
      s.cooldowns[slot] = def.cooldownTicks;
      events.push({ type: 'proc', tick: world.tick, actor: f.id, procId: 'sub_ignite', targetId: target.id });
      return;
    }

    case 'exhaust': {
      const target = pickEnemyHeroTarget(world, f, SUB_EXHAUST_RANGE, targetId);
      if (!target || !target.subSkills) return;
      breakStealth(world, f, 'action', events);
      const dur = tamLoCcTicks(target, SUB_EXHAUST_TICKS);
      target.subSkills.exhaustTicks = Math.max(target.subSkills.exhaustTicks, dur);
      recordTamLoHeroAggro(world, f, target);
      s.cooldowns[slot] = def.cooldownTicks;
      events.push({ type: 'proc', tick: world.tick, actor: f.id, procId: 'sub_exhaust', targetId: target.id });
      return;
    }

    case 'cleanse': {
      // Remove all CC & negative effects including debuffs from other sub-skills (Ignite, Exhaust).
      f.rootTicks = 0;
      if (f.poisonTicks > 0) {
        f.maxHp += 250;
        f.poisonTicks = 0;
      }
      if (f.suyNhuocTicks > 0) {
        f.maxHp += f.suyNhuocHpCut;
        f.suyNhuocTicks = 0;
        f.suyNhuocHpCut = 0;
      }
      f.camDuocTicks = 0;
      f.phaKhiTicks = 0;
      f.phaTheTicks = 0;
      f.bleedTicks = 0;
      f.bleedDps = 0;
      f.bleedSrc = 0;
      f.anSat = 0;
      f.anSatTicks = 0;
      f.inv.venomTicks = 0;
      f.inv.venomTotal = 0;
      f.inv.burnTicks = 0;
      f.inv.burnTotal = 0;
      f.inv.slowTicks = 0;
      f.inv.shockTicks = 0;
      f.inv.healCutTicks = 0;
      s.igniteTicks = 0;
      s.igniteTotal = 0;
      s.igniteSrc = 0;
      s.exhaustTicks = 0;
      s.cleanseTenacityTicks = SUB_CLEANSE_TENACITY_TICKS;
      s.cooldowns[slot] = def.cooldownTicks;
      breakStealth(world, f, 'action', events);
      events.push({ type: 'proc', tick: world.tick, actor: f.id, procId: 'sub_cleanse', targetId: f.id });
      return;
    }

    case 'teleport': {
      if (f.cast !== null) {
        const activeSkill = getSkillFor(f, f.cast.skillId, f.cast.targetId, Boolean(f.cast.tocKich), world.config.mode);
        if (activeSkill?.uninterruptible) return;
      }
      const dest = pickTeleportDestination(world, f, x, z, targetId);
      if (!dest) return;
      breakStealth(world, f, 'action', events);
      cancelRecall(world, f, events);
      if (f.cast !== null) {
        events.push({ type: 'cancel', tick: world.tick, actor: f.id, skillId: f.cast.skillId });
        f.cast = null;
      }
      f.queuedSkillId = null;
      f.moveTarget = null;
      f.rememberedMove = null;
      f.chaseSkillId = null;
      f.autoAttack = false;
      f.state = 'idle';
      const landed = nearestTamLoWalkablePoint(dest.x, dest.z, SUB_BODY_RADIUS);
      s.tpChannelTicks = SUB_TP_CHANNEL_TICKS;
      s.tpFlying = false;
      s.tpUpgraded = (world.tamLo?.elapsedTicks ?? 0) >= SUB_TP_UPGRADE_ELAPSED_TICKS;
      s.tpTargetX = Math.round(landed.x * 10) / 10;
      s.tpTargetZ = Math.round(landed.z * 10) / 10;
      s.cooldowns[slot] = def.cooldownTicks;
      events.push({ type: 'proc', tick: world.tick, actor: f.id, procId: 'sub_teleport', targetId: f.id });
      return;
    }
  }
}

/** Per-tick upkeep for Tam Lộ sub-skills (cooldowns, buffs, Ignite DoT ticks, Teleport channel & flight). */
export function tickTamLoSubSkills(world: World, f: FighterState, events: SimEvent[]): void {
  if (world.config.mode !== 'tamLo' || !f.subSkills) return;
  const s = f.subSkills;
  if (s.cooldowns[0] > 0) s.cooldowns[0] -= 1;
  if (s.cooldowns[1] > 0) s.cooldowns[1] -= 1;
  if (s.healDebuffTicks > 0) s.healDebuffTicks -= 1;
  if (!isFighterActive(f)) return;

  if (s.ghostTicks > 0) s.ghostTicks -= 1;
  if (s.healSpeedTicks > 0) s.healSpeedTicks -= 1;
  if (s.exhaustTicks > 0) s.exhaustTicks -= 1;
  if (s.cleanseTenacityTicks > 0) s.cleanseTenacityTicks -= 1;
  if (s.tpLandSpeedTicks > 0) s.tpLandSpeedTicks -= 1;
  if (s.barrierTicks > 0) {
    s.barrierTicks -= 1;
    if (s.barrierTicks === 0) s.barrierAmount = 0;
  }

  // Ignite: 5 pulses (1 per real second = 48 ticks), true damage with floating damage number each pulse.
  if (s.igniteTicks > 0) {
    s.igniteTicks -= 1;
    const total = s.igniteTotal;
    const srcId = s.igniteSrc;
    if (s.igniteTicks === 0) {
      s.igniteTotal = 0;
      s.igniteSrc = 0;
    }
    if (s.igniteTicks % T === 0 && total > 0 && !s.tpFlying) {
      const pulses = Math.max(1, Math.round(SUB_IGNITE_TICKS / T));
      const pulseIdx = Math.max(0, Math.min(pulses - 1, pulses - 1 - Math.floor(s.igniteTicks / T)));
      const dmg = Math.floor((total * (pulseIdx + 1)) / pulses) - Math.floor((total * pulseIdx) / pulses);
      if (dmg > 0) {
        applyDamageAndCheckDeath(world, f, srcId, dmg, events, true);
        events.push({
          type: 'hit',
          tick: world.tick,
          actor: srcId,
          targetId: f.id,
          skillId: 'sub_ignite',
          dmg,
          evaded: false,
          hitIndex: pulseIdx,
          multiplier: 1,
          proc: 'sub_ignite',
        });
        if (!isFighterActive(f)) return;
      }
    }
  }

  // 79: Teleport channel (3s) -> instant blink to destination (+50% speed for 4s if upgraded after 10:00).
  if (s.tpChannelTicks > 0) {
    s.tpChannelTicks -= 1;
    f.moveTarget = null;
    f.rememberedMove = null;
    f.chaseSkillId = null;
    if (s.tpChannelTicks === 0) {
      f.x = s.tpTargetX;
      f.z = s.tpTargetZ;
      s.tpFlying = false;
      if (s.tpUpgraded) {
        s.tpLandSpeedTicks = SUB_TP_LAND_SPEED_TICKS;
      }
      events.push({ type: 'proc', tick: world.tick, actor: f.id, procId: 'sub_teleport_land', targetId: f.id });
    }
  } else if (s.tpFlying) {
    f.x = s.tpTargetX;
    f.z = s.tpTargetZ;
    s.tpFlying = false;
    if (s.tpUpgraded) {
      s.tpLandSpeedTicks = SUB_TP_LAND_SPEED_TICKS;
    }
    events.push({ type: 'proc', tick: world.tick, actor: f.id, procId: 'sub_teleport_land', targetId: f.id });
  }
}
