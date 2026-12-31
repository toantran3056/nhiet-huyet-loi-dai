import { hypot2 } from '../hypot';
import { DEFAULT_GAME_SPEED, SIM_TICK_RATE } from '../config';
import type {
  AnyCombatTarget,
  FighterState,
  JungleCampState,
  MinionKind,
  MinionState,
  MonsterState,
  SimEvent,
  StructureState,
  TamLoLaneId,
  TamLoWorldState,
  TeamId,
  World,
} from '../types';
import {
  TAM_LO_INNER_TOWER_HP,
  TAM_LO_MELEE_DMG,
  TAM_LO_MELEE_HP,
  TAM_LO_MINION_STRUCT_DMG_MULT,
  TAM_LO_NEXUS_HP,
  TAM_LO_OUTER_TOWER_HP,
  TAM_LO_RANGED_DMG,
  TAM_LO_RANGED_HP,
  TAM_LO_SIEGE_DMG,
  TAM_LO_SIEGE_HP,
  TAM_LO_SIEGE_STRUCT_DMG_MULT,
} from './balance';
import { awardTamLoStructureGold } from './economy';
import { JUNGLE_MONSTER_ID_BASE, TAM_LO_JUNGLE_CAMPS } from './jungle';
import { cloneTamLoWard } from './wards';
import { awardTamLoStructureXp, recordTamLoAssist } from './levels';
import {
  TAM_LO_FOUNTAINS,
  TAM_LO_LANE_POLYLINES,
  TAM_LO_MELEE_RANGE,
  TAM_LO_MINION_ID_BASE,
  TAM_LO_MINION_RADIUS,
  TAM_LO_MINION_SPEED,
  TAM_LO_PRESSURE_MINION_PCT_PER_MIN,
  TAM_LO_PRESSURE_START_TICKS,
  TAM_LO_PRESSURE_STRUCT_PCT_PER_MIN,
  TAM_LO_RANGED_RANGE,
  TAM_LO_BARRACKS_HP,
  TAM_LO_BARRACKS_RESPAWN_TICKS,
  TAM_LO_BRUTE_DMG_MULT,
  TAM_LO_BRUTE_HP_MULT,
  TAM_LO_BRUTE_SCALE,
  TAM_LO_RESPAWN_BASE_SEC,
  TAM_LO_RESPAWN_PER_LEVEL_SEC,
  TAM_LO_SIEGE_RANGE,
  TAM_LO_SPAWN_OFFSETS,
  TAM_LO_STRUCTURES,
  TAM_LO_TICKS_PER_REAL_MIN,
  TAM_LO_TOWER_RANGE,
  type TamLoFountainDef,
  type TamLoPoint,
} from './mapConfig';

function normZero(v: number): number {
  return v === 0 ? 0 : v;
}

export function isStructureActor(actor: AnyCombatTarget): actor is StructureState {
  return 'structureKind' in actor;
}

export function isMinionActor(actor: AnyCombatTarget): actor is MinionState {
  return 'minionKind' in actor;
}

/** 23b: a neutral jungle monster. */
export function isMonsterActor(actor: AnyCombatTarget): actor is MonsterState {
  return 'monsterKind' in actor;
}

export function isFighterActor(actor: AnyCombatTarget): actor is FighterState {
  return !('kind' in actor) && !('structureKind' in actor) && !('minionKind' in actor) && !('monsterKind' in actor);
}

export function isMonsterActive(m: Pick<MonsterState, 'hp'>): boolean {
  return m.hp > 0;
}

/** 23b: jungle monster by id (Tam Lộ only; null-safe for other modes). */
export function findMonster(world: World, id: number): MonsterState | undefined {
  const list = world.tamLo?.monsters;
  if (!list) return undefined;
  for (let i = 0; i < list.length; i += 1) {
    const m = list[i]!;
    if (m.id === id) return m;
  }
  return undefined;
}

export function isStructureActive(s: Pick<StructureState, 'hp'>): boolean {
  return s.hp > 0;
}

export function isMinionActive(m: Pick<MinionState, 'hp'>): boolean {
  return m.hp > 0;
}

export function findStructure(world: World, id: number): StructureState | undefined {
  for (let i = 0; i < world.structures.length; i += 1) {
    const s = world.structures[i]!;
    if (s.id === id) return s;
  }
  return undefined;
}

export function findMinion(world: World, id: number): MinionState | undefined {
  // Minions are appended with growing ids: halve the range first, scan only when that misses.
  const list = world.minions;
  let lo = 0;
  let hi = list.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const m = list[mid]!;
    if (m.id === id) return m;
    if (m.id < id) lo = mid + 1;
    else hi = mid - 1;
  }
  for (let i = 0; i < world.minions.length; i += 1) {
    const m = world.minions[i]!;
    if (m.id === id) return m;
  }
  return undefined;
}

export function createTamLoStructures(): StructureState[] {
  return TAM_LO_STRUCTURES.map((def) => {
    const maxHp =
      def.tier === 'outer'
        ? TAM_LO_OUTER_TOWER_HP
        : def.tier === 'inner'
          ? TAM_LO_INNER_TOWER_HP
          : def.tier === 'barracks'
            ? TAM_LO_BARRACKS_HP
            : TAM_LO_NEXUS_HP;
    return {
      id: def.id,
      structureKind: def.structureKind,
      tier: def.tier,
      lane: def.lane,
      teamId: def.teamId,
      characterId: def.structureKind,
      name: def.name,
      x: def.x,
      z: def.z,
      facing: normZero(def.facing),
      hp: maxHp,
      maxHp,
      radius: def.radius,
      attackRange: def.structureKind === 'barracks' ? 0 : TAM_LO_TOWER_RANGE,
      attackCooldown: 0,
      targetId: null,
      heatStacks: 0,
      respawnTicks: 0,
      hitReactTicks: 0,
      poisonTicks: 0,
      suyNhuocTicks: 0,
      suyNhuocHpCut: 0,
    };
  });
}

export function createInitialTamLoState(): TamLoWorldState {
  return {
    elapsedTicks: 0,
    waveCount: 0,
    nextMinionId: TAM_LO_MINION_ID_BASE,
    heroAggro: [],
    assistLog: [],
    firstBlood: 0,
    camps: TAM_LO_JUNGLE_CAMPS.map((c): JungleCampState => ({ respawnTicks: c.spawnTicks, mode: 0, lastHitTick: 0 })),
    monsters: [],
    nextMonsterId: JUNGLE_MONSTER_ID_BASE,
    wards: [],
    nextWardId: 1,
  };
}

export function cloneStructure(s: StructureState): StructureState {
  return {
    ...s,
    x: normZero(s.x),
    z: normZero(s.z),
    facing: normZero(s.facing),
  };
}

export function cloneMinion(m: MinionState): MinionState {
  const rt = m.revealTicks;
  return {
    ...m,
    x: normZero(m.x),
    z: normZero(m.z),
    facing: normZero(m.facing),
    visibleMask: m.visibleMask ?? 1 << m.teamId,
    revealTicks: rt ? [rt[0], rt[1]] : [0, 0],
  };
}

export function cloneTamLoState(tl: TamLoWorldState | null): TamLoWorldState | null {
  if (!tl) return null;
  return {
    elapsedTicks: tl.elapsedTicks,
    waveCount: tl.waveCount,
    nextMinionId: tl.nextMinionId,
    heroAggro: tl.heroAggro.map((r) => ({ ...r })),
    assistLog: tl.assistLog.map((r) => ({ ...r })),
    firstBlood: tl.firstBlood,
    camps: tl.camps.map((c) => ({ ...c })),
    monsters: tl.monsters.map(cloneMonster),
    nextMonsterId: tl.nextMonsterId,
    wards: tl.wards.map(cloneTamLoWard),
    nextWardId: tl.nextWardId,
  };
}

export function cloneMonster(m: MonsterState): MonsterState {
  return {
    ...m,
    x: normZero(m.x),
    z: normZero(m.z),
    facing: normZero(m.facing),
    fleeX: normZero(m.fleeX),
    fleeZ: normZero(m.fleeZ),
    damagers: m.damagers.map((d) => ({ id: d.id, tick: d.tick })),
  };
}

/**
 * Invulnerability chain (per team):
 * - Outer towers are always vulnerable.
 * - An inner tower on lane L is invulnerable while that team's outer tower on lane L is alive.
 * - The Nexus (Tổng đàn) is invulnerable until at least one inner tower of that team is destroyed.
 */
export function isStructureInvulnerable(world: Pick<World, 'structures'>, s: Pick<StructureState, 'teamId' | 'lane' | 'structureKind' | 'tier'>): boolean {
  if (s.structureKind === 'barracks') {
    // 16an: a barracks is untouchable until the same team's inner tower on that lane has fallen.
    for (let i = 0; i < world.structures.length; i += 1) {
      const other = world.structures[i]!;
      if (other.teamId === s.teamId && other.tier === 'inner' && other.lane === s.lane) return other.hp > 0;
    }
    return false;
  }
  if (s.structureKind === 'tower') {
    if (s.tier === 'outer') return false;
    for (let i = 0; i < world.structures.length; i += 1) {
      const other = world.structures[i]!;
      if (other.teamId === s.teamId && other.tier === 'outer' && other.lane === s.lane) {
        return other.hp > 0;
      }
    }
    return false;
  }
  // Nexus (18d): vulnerable only while at least one barracks of the same team is down (hp <= 0).
  // A barracks itself needs its lane's inner tower down first, so this also implies a broken inner tower.
  let hasBarracks = false;
  for (let i = 0; i < world.structures.length; i += 1) {
    const other = world.structures[i]!;
    if (other.teamId === s.teamId && other.structureKind === 'barracks') {
      hasBarracks = true;
      if (other.hp <= 0) return false;
    }
  }
  return hasBarracks;
}

/**
 * Late-game pressure stacks starting at 8:00 real (23040 ticks):
 * - < 8:00 real: 0 stacks
 * - >= 8:00 real: 1 + floor((elapsed - 23040) / 2880) -> +12% minion HP/dmg & +15% structure dmg taken per stack.
 */
export function tamLoPressureStacks(elapsedTicks: number): number {
  if (elapsedTicks < TAM_LO_PRESSURE_START_TICKS) return 0;
  return 1 + Math.floor((elapsedTicks - TAM_LO_PRESSURE_START_TICKS) / TAM_LO_TICKS_PER_REAL_MIN);
}

export function tamLoMinionPressureMult(elapsedTicks: number): number {
  return 1 + TAM_LO_PRESSURE_MINION_PCT_PER_MIN * tamLoPressureStacks(elapsedTicks);
}

export function tamLoStructureDmgMult(elapsedTicks: number): number {
  return 1 + TAM_LO_PRESSURE_STRUCT_PCT_PER_MIN * tamLoPressureStacks(elapsedTicks);
}

/**
 * Respawn duration in base ticks (16an): 5s + 1.4s * (level - 1) real (level 1 = 5s, level 18 = 28.8s).
 * Match time and the 8:00 pressure no longer change it.
 */
export function tamLoRespawnTicks(level: number): number {
  const lv = Math.max(1, Math.floor(level));
  const realSec = TAM_LO_RESPAWN_BASE_SEC + TAM_LO_RESPAWN_PER_LEVEL_SEC * (lv - 1);
  return Math.round(realSec * SIM_TICK_RATE * DEFAULT_GAME_SPEED);
}

export function getTamLoFountain(teamId: TeamId): TamLoFountainDef {
  return TAM_LO_FOUNTAINS[teamId];
}

export function computeTamLoSpawn(slotInTeam: number, teamId: TeamId): { x: number; z: number; facing: number } {
  const idx = ((slotInTeam % TAM_LO_SPAWN_OFFSETS.length) + TAM_LO_SPAWN_OFFSETS.length) % TAM_LO_SPAWN_OFFSETS.length;
  const off = TAM_LO_SPAWN_OFFSETS[idx]!;
  const fountain = TAM_LO_FOUNTAINS[teamId];
  const sign = teamId === 0 ? 1 : -1;
  return {
    x: normZero(fountain.x + off.x * sign),
    z: normZero(fountain.z + off.z * sign),
    facing: normZero(teamId === 0 ? Math.PI / 4 : -(3 * Math.PI) / 4),
  };
}

export function minionStatsForKind(
  kind: MinionKind,
  elapsedTicks: number,
): { hp: number; dmg: number; structureDmgMult: number; attackRange: number; characterId: 'minionMelee' | 'minionRanged' | 'minionSiege' } {
  const mult = tamLoMinionPressureMult(elapsedTicks);
  if (kind === 'melee') {
    return {
      hp: Math.round(TAM_LO_MELEE_HP * mult),
      dmg: Math.round(TAM_LO_MELEE_DMG * mult),
      structureDmgMult: TAM_LO_MINION_STRUCT_DMG_MULT,
      attackRange: TAM_LO_MELEE_RANGE,
      characterId: 'minionMelee',
    };
  }
  if (kind === 'brute') {
    return {
      hp: Math.round(TAM_LO_MELEE_HP * TAM_LO_BRUTE_HP_MULT * mult),
      dmg: Math.round(TAM_LO_MELEE_DMG * TAM_LO_BRUTE_DMG_MULT * mult),
      structureDmgMult: TAM_LO_MINION_STRUCT_DMG_MULT,
      attackRange: TAM_LO_MELEE_RANGE,
      characterId: 'minionMelee',
    };
  }
  if (kind === 'ranged') {
    return {
      hp: Math.round(TAM_LO_RANGED_HP * mult),
      dmg: Math.round(TAM_LO_RANGED_DMG * mult),
      structureDmgMult: TAM_LO_MINION_STRUCT_DMG_MULT,
      attackRange: TAM_LO_RANGED_RANGE,
      characterId: 'minionRanged',
    };
  }
  return {
    hp: Math.round(TAM_LO_SIEGE_HP * mult),
    dmg: Math.round(TAM_LO_SIEGE_DMG * mult),
    structureDmgMult: TAM_LO_SIEGE_STRUCT_DMG_MULT,
    attackRange: TAM_LO_SIEGE_RANGE,
    characterId: 'minionSiege',
  };
}

/** Distance and nearest point on a lane's canonical polyline (used for 8m leash check & return). */
export function nearestPointOnLane(x: number, z: number, lane: TamLoLaneId): { dist: number; x: number; z: number } {
  const pts = TAM_LO_LANE_POLYLINES[lane];
  let bestDist = Infinity;
  let bestX = x;
  let bestZ = z;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const abLenSq = abx * abx + abz * abz;
    let t = abLenSq > 1e-12 ? ((x - a.x) * abx + (z - a.z) * abz) / abLenSq : 0;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const cx = a.x + abx * t;
    const cz = a.z + abz * t;
    const dist = hypot2(x - cx, z - cz);
    if (dist < bestDist) {
      bestDist = dist;
      bestX = cx;
      bestZ = cz;
    }
  }
  return { dist: bestDist, x: bestX, z: bestZ };
}

/** Record hostile hero-vs-hero action (damage, debuff, evaded/0-dmg hit, cast start, kẹp/cancel) for tower & minion aggro rules. */
export function recordTamLoHeroAggro(
  world: World,
  attacker: Pick<FighterState, 'id' | 'teamId'>,
  victim: Pick<FighterState, 'id' | 'teamId'>,
  creditAssist = true,
): void {
  if (world.config.mode !== 'tamLo' || !world.tamLo) return;
  if (attacker.teamId === victim.teamId) return;
  if (creditAssist) recordTamLoAssist(world, attacker, victim);
  const list = world.tamLo.heroAggro;
  for (let i = 0; i < list.length; i += 1) {
    const rec = list[i]!;
    if (rec.attackerId === attacker.id && rec.victimId === victim.id) {
      rec.tick = world.tick;
      return;
    }
  }
  list.push({
    attackerId: attacker.id,
    victimId: victim.id,
    attackerTeam: attacker.teamId,
    tick: world.tick,
  });
  list.sort((a, b) => (a.attackerId !== b.attackerId ? a.attackerId - b.attackerId : a.victimId - b.victimId));
}

export function createTamLoMinion(
  id: number,
  kind: MinionKind,
  lane: TamLoLaneId,
  teamId: TeamId,
  x: number,
  z: number,
  facing: number,
  elapsedTicks: number,
): MinionState {
  const stats = minionStatsForKind(kind, elapsedTicks);
  return {
    id,
    minionKind: kind,
    lane,
    teamId,
    characterId: stats.characterId,
    x: normZero(x),
    z: normZero(z),
    facing: normZero(facing),
    hp: stats.hp,
    maxHp: stats.hp,
    dmg: stats.dmg,
    structureDmgMult: stats.structureDmgMult,
    radius: kind === 'brute' ? TAM_LO_MINION_RADIUS * TAM_LO_BRUTE_SCALE : TAM_LO_MINION_RADIUS,
    moveSpeed: TAM_LO_MINION_SPEED,
    attackRange: stats.attackRange,
    waypointIndex: 0,
    targetId: null,
    attackCooldown: 0,
    retargetCooldown: 0,
    returning: false,
    hitReactTicks: 0,
    rootTicks: 0,
    poisonTicks: 0,
    suyNhuocTicks: 0,
    suyNhuocHpCut: 0,
    visibleMask: 1 << teamId,
    revealTicks: [0, 0],
  };
}

export function clearTamLoReferencesToTarget(world: World, targetId: number): void {
  for (const f of world.fighters) {
    if (f.clickLockId === targetId) f.clickLockId = null;
    if (f.targetId === targetId) {
      f.targetId = null;
      f.autoAttack = false;
      if (f.state === 'chase') {
        f.chaseSkillId = null;
        f.state = 'idle';
      }
    }
  }
  for (const s of world.structures) {
    if (s.targetId === targetId) {
      s.targetId = null;
      s.heatStacks = 0;
    }
  }
  for (const m of world.minions) {
    if (m.targetId === targetId) {
      m.targetId = null;
    }
  }
  const monsters = world.tamLo?.monsters;
  if (monsters) {
    for (const m of monsters) {
      if (m.targetId === targetId) m.targetId = null;
    }
  }
}

export function applyDamageToStructure(
  world: World,
  structure: StructureState,
  attackerId: number,
  finalDmg: number,
  events: SimEvent[],
): void {
  if (!isStructureActive(structure) || isStructureInvulnerable(world, structure)) return;
  if (finalDmg <= 0) return;

  structure.hp = Math.max(0, structure.hp - finalDmg);
  if (world.config.hitReactTicks > 0) {
    structure.hitReactTicks = world.config.hitReactTicks;
  }

  for (const f of world.fighters) {
    if (f.id === attackerId) {
      f.stats.damage += finalDmg;
      break;
    }
  }

  if (structure.hp <= 0) {
    structure.targetId = null;
    structure.heatStacks = 0;
    if (structure.structureKind === 'barracks') structure.respawnTicks = TAM_LO_BARRACKS_RESPAWN_TICKS; // 16ao
    clearTamLoReferencesToTarget(world, structure.id);
    events.push({
      type: 'death',
      tick: world.tick,
      actor: structure.id,
      killerId: attackerId,
    });
    awardTamLoStructureXp(world, structure, attackerId, events);
    awardTamLoStructureGold(world, structure, attackerId, events);
    if (structure.structureKind === 'nexus') {
      const killerTeam: TeamId = structure.teamId === 0 ? 1 : 0;
      world.winner = killerTeam;
      world.phase = 'matchEnd';
      world.phaseTicksLeft = 0;
      world.pendingHits = [];
      events.push({
        type: 'tlcEnd',
        tick: world.tick,
        winnerTeam: killerTeam,
        scores: [world.scores[0], world.scores[1]],
        killerId: attackerId,
      });
    }
  }
}

export function getTamLoPointDistance(ax: number, az: number, bx: number, bz: number): number {
  return hypot2(bx - ax, bz - az);
}

export function getTamLoCenterPoint(p: TamLoPoint): TamLoPoint {
  return { x: normZero(p.x), z: normZero(p.z) };
}
