import { hypot2 } from '../hypot';
import { hoiXuanBonusOf, maxShieldOf } from '../characters';
import {
  cancelRecall,
  clearTocKich,
  clearTocKichOnTargetUnavailable,
  dealNonFighterDamageToFighter,
  applyDamageToMinion,
  POISON_CUT,
} from '../combat';
import { BAO_DOC_V2_VULN_MULT, CHAY_MAU_INTERVAL } from '../characters';
import { BOSS_BUFF_MAX_HP, modeTicks } from '../config';
import {
  bossExtraRadius,
  clampToArena,
  clearV2Effects,
  deterministicAtan2,
  distanceBetween,
  facingToward,
  findAnyCombatTarget,
  findFighter,
  isActorActive,
  isFighterActive,
  resolvePositionWithObstacles,
} from '../entity';
import {
  isTamLoNavSegmentClear,
  isTamLoSightClear,
  stepTamLoWalk,
  tamLoNextWaypoint,
  tamLoStructureBlockRadius,
} from './nav';
import { getSkillFor, SUY_NHUOC_DMG_MULT, SUY_NHUOC_VULN_MULT } from '../skills';
import type { FighterState, MinionState, SimEvent, StructureState, TamLoLaneId, TeamId, World } from '../types';
import { TAM_LO_MINION_ATTACK_INTERVAL_TICKS, TAM_LO_TOWER_DMG } from './balance';
import {
  TAM_LO_BRUTES_PER_WAVE,
  TAM_LO_FIRST_WAVE_TICKS,
  TAM_LO_FOUNTAIN_DMG_PCT_PER_SEC,
  TAM_LO_FOUNTAIN_HEAL_PCT_PER_SEC,
  TAM_LO_FOUNTAINS,
  TAM_LO_LANE_ROUTES,
  TAM_LO_MELEE_PER_WAVE,
  TAM_LO_MINION_AGGRO_MEMORY_TICKS,
  TAM_LO_MINION_AGGRO_RADIUS,
  TAM_LO_MINION_LEASH_DIST,
  TAM_LO_MINION_RETURN_DIST,
  TAM_LO_MINION_RETARGET_TICKS,
  TAM_LO_MINION_SEPARATION_DIST,
  TAM_LO_RANGED_PER_WAVE,
  TAM_LO_RECALL_TICKS,
  TAM_LO_SIEGE_EVERY_WAVES,
  TAM_LO_SIEGE_START_WAVE,
  TAM_LO_TICKS_PER_REAL_SEC,
  TAM_LO_TOWER_ATTACK_INTERVAL_TICKS,
  TAM_LO_TOWER_HEAT_MAX_STACKS,
  TAM_LO_TOWER_HEAT_STEP,
  TAM_LO_TOWER_PROTECT_RADIUS,
  TAM_LO_WAVE_INTERVAL_TICKS,
} from './mapConfig';
import { healTamLoFighter } from './items';
import { tamLoMinionStructDmgMult, tamLoMinionTakenDamage, tamLoRecallTicksFor } from './jungleStep';
import { pruneTamLoAssistLog, tamLoTowerDamageVsFighter } from './levels';
import {
  applyDamageToStructure,
  clearTamLoReferencesToTarget,
  computeTamLoSpawn,
  createTamLoMinion,
  isMinionActive,
  isMinionActor,
  isStructureActive,
  isStructureActor,
  isStructureInvulnerable,
  nearestPointOnLane,
  tamLoStructureDmgMult,
} from './tamLo';
import {
  clearInvisibleTamLoTargets,
  isActorVisibleToTeam,
  isStealthedFrom,
  refreshTamLoActorVisibilityForTeam,
  revealActorToTeam,
} from './vision';

const LANES: readonly TamLoLaneId[] = ['top', 'mid', 'bot'];
const RANGE_EPSILON = 1e-9;

function slotInTeamOf(world: World, fighter: FighterState): number {
  let slot = 0;
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (f.id === fighter.id) return slot;
    if (f.teamId === fighter.teamId) slot += 1;
  }
  return slot;
}

function isFighterActor(actor: { id: number } & object): actor is FighterState {
  return !('kind' in actor) && !('structureKind' in actor) && !('minionKind' in actor) && !('monsterKind' in actor);
}

/** Advance Tam Lộ death -> respawn at team fountain after (5 + fullMinutesPlayed)s real (max 15s). */
export function tickTamLoRespawn(world: World, fighter: FighterState, events: SimEvent[]): void {
  if (world.config.mode !== 'tamLo' || fighter.state !== 'dead' || fighter.respawnTicks <= 0) {
    return;
  }
  fighter.respawnTicks -= 1;
  if (fighter.respawnTicks > 0) return;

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
  // 90a: docTan / docTanTicks persist across respawn.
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
  fighter.recallTicks = 0;
  clearTocKich(fighter);
  clearV2Effects(fighter);
  fighter.hp = fighter.maxHp;
  fighter.mp = fighter.maxMp;
  fighter.shield = maxShieldOf(world.config, fighter.characterId, fighter.tier);
  fighter.uatKhi = 0;
  fighter.hpPotions = world.config.hpPotionsPerRound;
  fighter.mpPotions = world.config.mpPotionsPerRound;
  fighter.hpPotionCd = 0;
  fighter.mpPotionCd = 0;
  fighter.autoPotionCd = 0;
  fighter.targetId = null;
  fighter.autoAttack = false;
  fighter.moveTarget = null;
  fighter.rememberedMove = null;
  fighter.chaseSkillId = null;
  fighter.cast = null;
  fighter.queuedSkillId = null;
  fighter.queuedAim = null;
  fighter.state = 'idle';
  const pt = computeTamLoSpawn(slotInTeamOf(world, fighter), fighter.teamId);
  fighter.x = pt.x;
  fighter.z = pt.z;
  fighter.facing = pt.facing;
  fighter.revealTicks = [0, 0];
  fighter.visibleMask = 1 << fighter.teamId;
  refreshTamLoActorVisibilityForTeam(world, fighter, fighter.teamId === 0 ? 1 : 0);
  events.push({ type: 'respawn', tick: world.tick, actor: fighter.id });
}

/** Handle 'recall' command (6s real channel -> teleport to team fountain). */
export function handleRecallCommand(world: World, fighter: FighterState, events: SimEvent[]): void {
  if (world.config.mode !== 'tamLo' || world.phase !== 'fighting' || !isFighterActive(fighter)) {
    return;
  }
  if (fighter.recallTicks > 0) return;

  if (fighter.cast !== null) {
    const activeSkill = getSkillFor(fighter, fighter.cast.skillId, fighter.cast.targetId, Boolean(fighter.cast.tocKich), world.config.mode);
    if (activeSkill?.uninterruptible) {
      return;
    }
    events.push({ type: 'cancel', tick: world.tick, actor: fighter.id, skillId: fighter.cast.skillId });
    fighter.cast = null;
  }

  fighter.moveTarget = null;
  fighter.rememberedMove = null;
  fighter.chaseSkillId = null;
  fighter.queuedSkillId = null;
  fighter.autoAttack = false;
  fighter.state = 'idle';
  fighter.recallTicks = tamLoRecallTicksFor(fighter, TAM_LO_RECALL_TICKS);
}

/** Advance Recall channel and teleport to team fountain on completion. */
export function tickTamLoRecall(world: World, fighter: FighterState, events: SimEvent[]): void {
  if (world.config.mode !== 'tamLo' || fighter.recallTicks <= 0) return;
  if (!isFighterActive(fighter)) {
    fighter.recallTicks = 0;
    return;
  }
  fighter.recallTicks -= 1;
  if (fighter.recallTicks === 0) {
    const pt = computeTamLoSpawn(slotInTeamOf(world, fighter), fighter.teamId);
    fighter.x = pt.x;
    fighter.z = pt.z;
    fighter.facing = pt.facing;
    fighter.moveTarget = null;
    fighter.rememberedMove = null;
    fighter.chaseSkillId = null;
    fighter.autoAttack = false;
    fighter.state = 'idle';
    refreshTamLoActorVisibilityForTeam(world, fighter, fighter.teamId === 0 ? 1 : 0);
    clearInvisibleTamLoTargets(world);
    events.push({
      type: 'proc',
      tick: world.tick,
      actor: fighter.id,
      procId: 'recall',
      targetId: fighter.id,
    });
  }
}

/** Fountain healing (10% maxHp/s for allies) & laser damage (25% maxHp/s for enemies). */
export function stepTamLoFountains(world: World, events: SimEvent[]): void {
  if (world.config.mode !== 'tamLo' || !world.tamLo) return;
  const n = world.tamLo.elapsedTicks;
  for (const f of world.fighters) {
    if (!isFighterActive(f)) continue;
    const own = TAM_LO_FOUNTAINS[f.teamId];
    if (distanceBetween(f, own) <= own.r + RANGE_EPSILON) {
      if (f.hp < f.maxHp) {
        const perSec = f.maxHp * TAM_LO_FOUNTAIN_HEAL_PCT_PER_SEC;
        const heal =
          Math.floor((perSec * (n + 1)) / TAM_LO_TICKS_PER_REAL_SEC) -
          Math.floor((perSec * n) / TAM_LO_TICKS_PER_REAL_SEC);
        if (heal > 0) {
          healTamLoFighter(f, heal);
        }
      }
      continue;
    }
    const enemyTeam: TeamId = f.teamId === 0 ? 1 : 0;
    const enemy = TAM_LO_FOUNTAINS[enemyTeam];
    if (distanceBetween(f, enemy) <= enemy.r + RANGE_EPSILON) {
      const perSec = f.maxHp * TAM_LO_FOUNTAIN_DMG_PCT_PER_SEC;
      const dmg =
        Math.floor((perSec * (n + 1)) / TAM_LO_TICKS_PER_REAL_SEC) -
        Math.floor((perSec * n) / TAM_LO_TICKS_PER_REAL_SEC);
      if (dmg > 0) {
        const enemyNexusId = enemyTeam === 0 ? 206 : 213;
        dealNonFighterDamageToFighter(world, enemyNexusId, f, dmg, 'fountain', events);
      }
    }
  }
}

const MELEE_LATERAL_OFFSETS = [-1.2, 0, 1.2] as const;
const RANGED_LATERAL_OFFSETS = [-0.8, 0.8] as const;
const BRUTE_LATERAL_OFFSETS = [-0.7, 0.7] as const;

/** 16an: true once `teamId`'s barracks on `lane` has been destroyed (its enemy then gets brute minions on that lane). */
export function isTamLoBarracksDown(world: Pick<World, 'structures'>, teamId: TeamId, lane: TamLoLaneId): boolean {
  for (let i = 0; i < world.structures.length; i += 1) {
    const s = world.structures[i]!;
    if (s.structureKind === 'barracks' && s.teamId === teamId && s.lane === lane) return s.hp <= 0;
  }
  return false;
}

/** Spawn minion waves at 0:20 real and every 25s real thereafter. */
export function stepTamLoWaveSpawn(world: World): void {
  if (world.config.mode !== 'tamLo' || !world.tamLo) return;
  const elapsed = world.tamLo.elapsedTicks;
  if (
    elapsed < TAM_LO_FIRST_WAVE_TICKS ||
    (elapsed - TAM_LO_FIRST_WAVE_TICKS) % TAM_LO_WAVE_INTERVAL_TICKS !== 0
  ) {
    return;
  }

  world.tamLo.waveCount += 1;
  const waveNum = world.tamLo.waveCount;
  const hasSiege =
    waveNum >= TAM_LO_SIEGE_START_WAVE &&
    (waveNum - TAM_LO_SIEGE_START_WAVE) % TAM_LO_SIEGE_EVERY_WAVES === 0;

  for (const teamId of [0, 1] as const) {
    for (const lane of LANES) {
      const route = TAM_LO_LANE_ROUTES[teamId][lane];
      const facing = deterministicAtan2(route.forward.x, route.forward.z);
      const enemyTeam: TeamId = teamId === 0 ? 1 : 0;
      for (let i = 0; i < TAM_LO_MELEE_PER_WAVE; i += 1) {
        const lat = MELEE_LATERAL_OFFSETS[i] ?? 0;
        const x = route.spawn.x + route.lateral.x * lat;
        const z = route.spawn.z + route.lateral.z * lat;
        const minion = createTamLoMinion(world.tamLo.nextMinionId++, 'melee', lane, teamId, x, z, facing, elapsed);
        world.minions.push(minion);
        refreshTamLoActorVisibilityForTeam(world, minion, enemyTeam);
      }
      for (let i = 0; i < TAM_LO_RANGED_PER_WAVE; i += 1) {
        const lat = RANGED_LATERAL_OFFSETS[i] ?? 0;
        const x = route.spawn.x - route.forward.x * 2.2 + route.lateral.x * lat;
        const z = route.spawn.z - route.forward.z * 2.2 + route.lateral.z * lat;
        const minion = createTamLoMinion(world.tamLo.nextMinionId++, 'ranged', lane, teamId, x, z, facing, elapsed);
        world.minions.push(minion);
        refreshTamLoActorVisibilityForTeam(world, minion, enemyTeam);
      }
      if (isTamLoBarracksDown(world, enemyTeam, lane)) {
        // 16an: the enemy lost its barracks on this lane -> 2 extra brutes lead this wave.
        for (let i = 0; i < TAM_LO_BRUTES_PER_WAVE; i += 1) {
          const lat = BRUTE_LATERAL_OFFSETS[i] ?? 0;
          const x = route.spawn.x + route.forward.x * 1.6 + route.lateral.x * lat;
          const z = route.spawn.z + route.forward.z * 1.6 + route.lateral.z * lat;
          const minion = createTamLoMinion(world.tamLo.nextMinionId++, 'brute', lane, teamId, x, z, facing, elapsed);
          world.minions.push(minion);
          refreshTamLoActorVisibilityForTeam(world, minion, enemyTeam);
        }
      }
      if (hasSiege) {
        const x = route.spawn.x - route.forward.x * 4.0;
        const z = route.spawn.z - route.forward.z * 4.0;
        const minion = createTamLoMinion(world.tamLo.nextMinionId++, 'siege', lane, teamId, x, z, facing, elapsed);
        world.minions.push(minion);
        refreshTamLoActorVisibilityForTeam(world, minion, enemyTeam);
      }
    }
  }
}

/** Walk a lane minion (or, 23b, a jungle monster) one step toward a point (optional A* waypoint), sliding around obstacles. */
export function stepMinionToward(
  world: World,
  m: Pick<MinionState, 'x' | 'z' | 'facing'>,
  targetX: number,
  targetZ: number,
  maxStep: number,
  usePathfinding = false,
): void {
  if (maxStep <= 0) return;
  const startX = m.x;
  const startZ = m.z;
  const halfSize = world.config.arenaHalfSize;
  const clamped = clampToArena(targetX, targetZ, halfSize);
  const tamLo = world.config.mode === 'tamLo';
  const navGoal =
    usePathfinding && tamLo && !isTamLoNavSegmentClear(startX, startZ, clamped.x, clamped.z)
      ? tamLoNextWaypoint(startX, startZ, clamped.x, clamped.z)
      : clamped;
  const dx = navGoal.x - startX;
  const dz = navGoal.z - startZ;
  const dist = hypot2(dx, dz);
  if (dist <= 1e-9) return;

  const stepLen = Math.min(dist, maxStep);
  const ratio = stepLen / dist;
  const rawX = startX + dx * ratio;
  const rawZ = startZ + dz * ratio;
  const walked = tamLo ? stepTamLoWalk(startX, startZ, rawX, rawZ) : { x: rawX, z: rawZ };
  const candX = walked.x;
  const candZ = walked.z;

  let next = resolvePositionWithObstacles(
    candX,
    candZ,
    halfSize,
    world.config.obstacles,
    startX,
    startZ,
    world.structures,
    tamLo,
  );
  let moved = hypot2(next.x - startX, next.z - startZ);

  // Deterministic tangential slide around circular jungle obstacles / towers if straight step stalls.
  if (moved < stepLen * 0.55) {
    let blockerX = 0;
    let blockerZ = 0;
    let blockerDist = Infinity;
    for (const obs of world.config.obstacles) {
      if (obs.r <= 0) continue;
      const d = hypot2(candX - obs.x, candZ - obs.z);
      if (d < obs.r + 0.05 && d < blockerDist) {
        blockerDist = d;
        blockerX = obs.x;
        blockerZ = obs.z;
      }
    }
    for (const st of world.structures) {
      const d = hypot2(candX - st.x, candZ - st.z);
      if (d < tamLoStructureBlockRadius(st) + 0.05 && d < blockerDist) {
        blockerDist = d;
        blockerX = st.x;
        blockerZ = st.z;
      }
    }
    if (blockerDist < Infinity) {
      const rx = startX - blockerX;
      const rz = startZ - blockerZ;
      const rLen = hypot2(rx, rz);
      if (rLen > 1e-9) {
        const t1x = -rz / rLen;
        const t1z = rx / rLen;
        const t2x = -t1x;
        const t2z = -t1z;
        const dot1 = t1x * dx + t1z * dz;
        const dot2 = t2x * dx + t2z * dz;
        const tx = dot1 >= dot2 ? t1x : t2x;
        const tz = dot1 >= dot2 ? t1z : t2z;
        const tangRawX = startX + tx * stepLen;
        const tangRawZ = startZ + tz * stepLen;
        const tangStepped = tamLo
          ? stepTamLoWalk(startX, startZ, tangRawX, tangRawZ)
          : { x: tangRawX, z: tangRawZ };
        next = resolvePositionWithObstacles(
          tangStepped.x,
          tangStepped.z,
          halfSize,
          world.config.obstacles,
          startX,
          startZ,
          world.structures,
          tamLo,
        );
        moved = hypot2(next.x - startX, next.z - startZ);
      }
    }
  }

  if (moved > 1e-5) {
    m.facing = facingToward(startX, startZ, next.x, next.z, m.facing);
  } else {
    m.facing = facingToward(startX, startZ, clamped.x, clamped.z, m.facing);
  }
  m.x = next.x;
  m.z = next.z;
}

/** Task 33a: extra radius outside enemy nexus attackRange where minions prioritize enemy heroes over structures. */
const TAM_LO_MINION_NEXUS_PRIO_EXTRA = 4.0;

function selectMinionTarget(world: World, m: MinionState): number | null {
  // Priority: enemy minion in acquisition range > (near enemy nexus: enemy hero > structure) > vulnerable structure > nearest visible enemy hero.
  // Minions never switch to a hero while any visible enemy minion is in range (no call-for-help rule since 16aj).
  // (1) Nearest enemy minion within 7m
  let bestMinionId: number | null = null;
  let bestMinionDist = Infinity;
  const reach = TAM_LO_MINION_AGGRO_RADIUS + RANGE_EPSILON;
  for (const em of world.minions) {
    if (em.teamId === m.teamId || !isMinionActive(em)) continue;
    const dx = em.x - m.x;
    const dz = em.z - m.z;
    if (dx > reach || dx < -reach || dz > reach || dz < -reach || !isActorVisibleToTeam(world, em, m.teamId)) continue;
    const d = distanceBetween(m, em);
    if (d <= TAM_LO_MINION_AGGRO_RADIUS + RANGE_EPSILON) {
      if (d < bestMinionDist - RANGE_EPSILON || (Math.abs(d - bestMinionDist) <= RANGE_EPSILON && (bestMinionId === null || em.id < bestMinionId))) {
        bestMinionId = em.id;
        bestMinionDist = d;
      }
    }
  }
  if (bestMinionId !== null) return bestMinionId;

  const findNearestHero = (): number | null => {
    let bestHeroId: number | null = null;
    let bestHeroDist = Infinity;
    for (const f of world.fighters) {
      if (f.teamId === m.teamId || !isFighterActive(f) || !isActorVisibleToTeam(world, f, m.teamId)) continue;
      const d = distanceBetween(m, f);
      if (d <= TAM_LO_MINION_AGGRO_RADIUS + RANGE_EPSILON) {
        if (d < bestHeroDist - RANGE_EPSILON || (Math.abs(d - bestHeroDist) <= RANGE_EPSILON && (bestHeroId === null || f.id < bestHeroId))) {
          bestHeroId = f.id;
          bestHeroDist = d;
        }
      }
    }
    return bestHeroId;
  };

  const findNearestStructure = (): number | null => {
    let bestStructId: number | null = null;
    let bestStructDist = Infinity;
    const structAcquireRange = Math.max(m.attackRange, TAM_LO_MINION_AGGRO_RADIUS);
    for (const s of world.structures) {
      if (s.teamId === m.teamId || !isStructureActive(s)) continue;
      const effDist = Math.max(0, distanceBetween(m, s) - bossExtraRadius(s));
      if (effDist <= structAcquireRange + RANGE_EPSILON && !isStructureInvulnerable(world, s)) {
        if (effDist < bestStructDist - RANGE_EPSILON || (Math.abs(effDist - bestStructDist) <= RANGE_EPSILON && (bestStructId === null || s.id < bestStructId))) {
          bestStructId = s.id;
          bestStructDist = effDist;
        }
      }
    }
    return bestStructId;
  };

  const enemyNexus = world.structures.find((s) => s.teamId !== m.teamId && s.structureKind === 'nexus' && isStructureActive(s));
  const nearEnemyNexus =
    enemyNexus !== undefined &&
    distanceBetween(m, enemyNexus) <= enemyNexus.attackRange + bossExtraRadius(enemyNexus) + TAM_LO_MINION_NEXUS_PRIO_EXTRA + RANGE_EPSILON;

  if (nearEnemyNexus) {
    // Near enemy nexus (within nexus attackRange + 4m): enemy minion -> enemy hero -> nexus / structure.
    const heroId = findNearestHero();
    if (heroId !== null) return heroId;
    return findNearestStructure();
  }

  // (2) Vulnerable enemy structure within aggro radius (7m from structure edge)
  const structId = findNearestStructure();
  if (structId !== null) return structId;

  // (3) Nearest enemy fighter within 7m
  return findNearestHero();
}

interface QueuedMinionAttack {
  readonly attacker: MinionState;
  readonly targetId: number;
  readonly dmg: number;
  readonly skillId: 'minionMelee' | 'minionRanged' | 'minionSiege';
}

function minionSkillIdOf(m: Pick<MinionState, 'minionKind'>): 'minionMelee' | 'minionRanged' | 'minionSiege' {
  if (m.minionKind === 'ranged') return 'minionRanged';
  if (m.minionKind === 'siege') return 'minionSiege';
  return 'minionMelee';
}

/** Scratch buffers for the separation pushes (cleared on every use). */
let sepX = new Float64Array(256);
let sepZ = new Float64Array(256);

/** Advance all Tam Lộ minions: timers, deterministic soft separation, AI target eval (0.25s), leash (8m), move/attack. */
export function stepTamLoMinions(world: World, events: SimEvent[]): void {
  if (world.config.mode !== 'tamLo' || world.minions.length === 0) return;

  const active: MinionState[] = [];
  for (let i = 0; i < world.minions.length; i += 1) {
    const m = world.minions[i]!;
    if (!isMinionActive(m)) continue;
    if (m.hitReactTicks > 0) m.hitReactTicks -= 1;
    if (m.rootTicks > 0) m.rootTicks -= 1;
    if (m.poisonTicks > 0) {
      m.poisonTicks -= 1;
      if (m.poisonTicks === 0) m.maxHp += POISON_CUT;
    }
    if (m.suyNhuocTicks > 0) {
      m.suyNhuocTicks -= 1;
      if (m.suyNhuocTicks === 0 && m.suyNhuocHpCut > 0) {
        m.maxHp += m.suyNhuocHpCut;
        m.suyNhuocHpCut = 0;
      }
    }
    if ((m.bleedTicks ?? 0) > 0) {
      m.bleedTicks = (m.bleedTicks ?? 1) - 1;
      const dps = m.bleedDps ?? 0;
      const src = m.bleedSrc ?? 0;
      if (m.bleedTicks === 0) {
        m.bleedDps = 0;
        m.bleedSrc = 0;
      }
      if (m.bleedTicks % modeTicks('tamLo', CHAY_MAU_INTERVAL) === 0 && dps > 0) {
        applyDamageToMinion(world, m, src, dps, events);
        events.push({
          type: 'hit',
          tick: world.tick,
          actor: src,
          targetId: m.id,
          skillId: 'baoDoc',
          dmg: dps,
          evaded: false,
          hitIndex: 0,
          multiplier: 1,
          proc: 'chayMau',
        });
        if (!isMinionActive(m)) continue;
      }
    }
    if (m.attackCooldown > 0) m.attackCooldown -= 1;
    if (m.retargetCooldown > 0) m.retargetCooldown -= 1;
    active.push(m);
  }

  // 65: Pre-check which minions are currently anchored in attack range of a valid target so crowds behind them
  // cannot shove anchored attackers out of position.
  const n = active.length;
  const anchored = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    const m = active[i]!;
    if (m.returning || m.targetId === null) continue;
    const target = findAnyCombatTarget(world, m.targetId);
    if (!target || !isActorActive(target) || target.teamId === m.teamId) continue;
    const effDist = Math.max(0, distanceBetween(m, target) - bossExtraRadius(target));
    if (effDist <= m.attackRange + RANGE_EPSILON) {
      anchored[i] = 1;
    }
  }

  // Symmetric pairwise soft separation (order-independent delta accumulation).
  if (n > 1) {
    if (sepX.length < n) {
      sepX = new Float64Array(n * 2);
      sepZ = new Float64Array(n * 2);
    }
    sepX.fill(0, 0, n);
    sepZ.fill(0, 0, n);
    const sep = TAM_LO_MINION_SEPARATION_DIST;
    for (let i = 0; i < n; i += 1) {
      const a = active[i]!;
      const aAnchored = anchored[i] === 1;
      for (let j = i + 1; j < n; j += 1) {
        const b = active[j]!;
        const dx = b.x - a.x;
        if (dx > sep || dx < -sep) continue;
        const dz = b.z - a.z;
        if (dz > sep || dz < -sep) continue;
        const dist = hypot2(dx, dz);
        if (dist >= sep) continue;
        const bAnchored = anchored[j] === 1;
        // 65: Anchored minions fighting a target are never shoved out of position by approaching crowds.
        // Only if two anchored minions overlap tightly (< 0.45 * sep) apply a tiny gentle nudge.
        let wa = 1;
        let wb = 1;
        if (aAnchored && bAnchored) {
          if (dist >= sep * 0.45) continue;
          wa = 0.25;
          wb = 0.25;
        } else if (aAnchored) {
          wa = 0;
          wb = 1;
        } else if (bAnchored) {
          wa = 1;
          wb = 0;
        }
        let nx: number;
        let nz: number;
        if (dist > 1e-6) {
          nx = dx / dist;
          nz = dz / dist;
        } else {
          // Symmetric tie-break using team/id parity
          nx = a.teamId === 0 ? 1 : -1;
          nz = 0;
        }
        const push = Math.min(0.05, (sep - dist) * 0.22);
        if (wa > 0) {
          sepX[i] = sepX[i]! - nx * push * wa;
          sepZ[i] = sepZ[i]! - nz * push * wa;
        }
        if (wb > 0) {
          sepX[j] = sepX[j]! + nx * push * wb;
          sepZ[j] = sepZ[j]! + nz * push * wb;
        }
      }
    }
    const maxSep = 0.05;
    for (let i = 0; i < n; i += 1) {
      let sx = sepX[i]!;
      let sz = sepZ[i]!;
      if (sx !== 0 || sz !== 0) {
        const mag = hypot2(sx, sz);
        if (mag > maxSep) {
          const s = maxSep / mag;
          sx *= s;
          sz *= s;
        }
        const m = active[i]!;
        const resolved = resolvePositionWithObstacles(
          m.x + sx,
          m.z + sz,
          world.config.arenaHalfSize,
          world.config.obstacles,
          m.x,
          m.z,
          world.structures,
          world.config.mode === 'tamLo',
        );
        m.x = resolved.x;
        m.z = resolved.z;
      }
    }
  }

  const queuedAttacks: QueuedMinionAttack[] = [];
  for (let i = 0; i < n; i += 1) {
    const m = active[i]!;
    const lanePt = nearestPointOnLane(m.x, m.z, m.lane);
    if (!m.returning && lanePt.dist > TAM_LO_MINION_LEASH_DIST) {
      m.returning = true;
      m.targetId = null;
    } else if (m.returning && lanePt.dist <= TAM_LO_MINION_RETURN_DIST) {
      m.returning = false;
    }

    if (!m.returning) {
      if (m.targetId !== null) {
        const cur = findAnyCombatTarget(world, m.targetId);
        const invalid =
          !cur ||
          !isActorActive(cur) ||
          cur.teamId === m.teamId ||
          !isActorVisibleToTeam(world, cur, m.teamId) ||
          (isStructureActor(cur) && isStructureInvulnerable(world, cur)) ||
          Math.max(0, distanceBetween(m, cur) - bossExtraRadius(cur)) > Math.max(m.attackRange, TAM_LO_MINION_AGGRO_RADIUS) + 1.5;
        if (invalid) {
          m.targetId = null;
        }
      }
      if (m.retargetCooldown === 0 || m.targetId === null) {
        m.retargetCooldown = TAM_LO_MINION_RETARGET_TICKS;
        m.targetId = selectMinionTarget(world, m);
      }
    }

    const stepDist = m.rootTicks > 0 ? 0 : m.moveSpeed / world.config.tickRate;

    if (!m.returning && m.targetId !== null) {
      const target = findAnyCombatTarget(world, m.targetId);
      if (target && isActorActive(target)) {
        const effDist = Math.max(0, distanceBetween(m, target) - bossExtraRadius(target));
        const hasLineOfSight =
          m.minionKind === 'melee' || m.minionKind === 'brute' || isTamLoSightClear(m.x, m.z, target.x, target.z);
        if (effDist <= m.attackRange + RANGE_EPSILON && hasLineOfSight) {
          m.facing = facingToward(m.x, m.z, target.x, target.z, m.facing);
          if (m.attackCooldown === 0) {
            let dmg = m.dmg;
            if (m.suyNhuocTicks > 0) dmg *= SUY_NHUOC_DMG_MULT;
            if (isStructureActor(target)) {
              dmg = Math.round(
                dmg * m.structureDmgMult * tamLoStructureDmgMult(world.tamLo?.elapsedTicks ?? 0) * tamLoMinionStructDmgMult(world, m),
              );
            } else {
              if (target.suyNhuocTicks > 0) dmg *= SUY_NHUOC_VULN_MULT;
              if (world.config.balance === 'v2' && target.poisonTicks > 0) dmg *= BAO_DOC_V2_VULN_MULT;
              dmg = Math.round(dmg);
            }
            queuedAttacks.push({
              attacker: m,
              targetId: target.id,
              dmg,
              skillId: minionSkillIdOf(m),
            });
            m.attackCooldown = TAM_LO_MINION_ATTACK_INTERVAL_TICKS;
          }
          continue;
        }
        stepMinionToward(world, m, target.x, target.z, stepDist, true);
        continue;
      }
      m.targetId = null;
    }

    const route = TAM_LO_LANE_ROUTES[m.teamId][m.lane];
    // 65: Never walk backward to an already-passed waypoint after combat. Advance waypointIndex forward only
    // when the minion is within 1.5m of curWp OR is already clearly on the next segment (past curWp along
    // [curWp -> nextWp] and closer to that segment than to the incoming segment).
    while (m.waypointIndex + 1 < route.waypoints.length) {
      const curWp = route.waypoints[m.waypointIndex]!;
      const nextWp = route.waypoints[m.waypointIndex + 1]!;
      if (distanceBetween(m, curWp) <= 1.5) {
        m.waypointIndex += 1;
        continue;
      }
      const segX = nextWp.x - curWp.x;
      const segZ = nextWp.z - curWp.z;
      const segLenSq = segX * segX + segZ * segZ;
      if (segLenSq > 1e-6) {
        const tNext = ((m.x - curWp.x) * segX + (m.z - curWp.z) * segZ) / segLenSq;
        if (tNext > 0.05 && tNext <= 1.05) {
          const projX = curWp.x + segX * tNext;
          const projZ = curWp.z + segZ * tNext;
          const distToNextSeg = hypot2(m.x - projX, m.z - projZ);
          if (distToNextSeg <= 10.0) {
            if (m.waypointIndex === 0) {
              m.waypointIndex += 1;
              continue;
            }
            const prevWp = route.waypoints[m.waypointIndex - 1]!;
            const pSegX = curWp.x - prevWp.x;
            const pSegZ = curWp.z - prevWp.z;
            const pSegLenSq = pSegX * pSegX + pSegZ * pSegZ;
            const tPrev = pSegLenSq > 1e-6 ? Math.max(0, Math.min(1, ((m.x - prevWp.x) * pSegX + (m.z - prevWp.z) * pSegZ) / pSegLenSq)) : 1;
            const distToPrevSeg = hypot2(m.x - (prevWp.x + pSegX * tPrev), m.z - (prevWp.z + pSegZ * tPrev));
            if (distToNextSeg + 1.0 < distToPrevSeg) {
              m.waypointIndex += 1;
              continue;
            }
          }
        }
      }
      break;
    }

    if (m.returning) {
      // 65: Merge back onto the lane while moving forward instead of stepping backward to lanePt.
      const fwdWp = route.waypoints[m.waypointIndex] ?? route.waypoints[route.waypoints.length - 1]!;
      const toFwdX = fwdWp.x - lanePt.x;
      const toFwdZ = fwdWp.z - lanePt.z;
      const toFwdLen = hypot2(toFwdX, toFwdZ);
      const mergeDist = Math.min(8.0, toFwdLen);
      const mergeX = toFwdLen > 1e-4 ? lanePt.x + (toFwdX / toFwdLen) * mergeDist : lanePt.x;
      const mergeZ = toFwdLen > 1e-4 ? lanePt.z + (toFwdZ / toFwdLen) * mergeDist : lanePt.z;
      stepMinionToward(world, m, mergeX, mergeZ, stepDist, true);
      continue;
    }

    const wp = route.waypoints[m.waypointIndex] ?? route.waypoints[route.waypoints.length - 1]!;
    stepMinionToward(world, m, wp.x, wp.z, stepDist);
  }

  // Resolve all same-tick minion attacks after every minion has acted so wave-vs-wave symmetry holds.
  for (let i = 0; i < queuedAttacks.length; i += 1) {
    if (world.phase === 'matchEnd') break;
    const qa = queuedAttacks[i]!;
    const target = findAnyCombatTarget(world, qa.targetId);
    if (!target || !isActorActive(target)) continue;
    if (isStructureActor(target)) {
      events.push({
        type: 'hit',
        tick: world.tick,
        actor: qa.attacker.id,
        targetId: target.id,
        skillId: qa.skillId,
        dmg: qa.dmg,
        evaded: false,
        hitIndex: 0,
        multiplier: 1,
      });
      applyDamageToStructure(world, target, qa.attacker.id, qa.dmg, events);
      if (qa.dmg > 0 && qa.attacker.hp > 0) {
        revealActorToTeam(world, qa.attacker, target.teamId);
      }
    } else if (isMinionActor(target)) {
      const mdmg = tamLoMinionTakenDamage(world, target, qa.dmg); // 23b Hàn Băng aura
      events.push({
        type: 'hit',
        tick: world.tick,
        actor: qa.attacker.id,
        targetId: target.id,
        skillId: qa.skillId,
        dmg: mdmg,
        evaded: false,
        hitIndex: 0,
        multiplier: 1,
      });
      applyDamageToMinion(world, target, qa.attacker.id, mdmg, events);
    } else if (isFighterActor(target)) {
      dealNonFighterDamageToFighter(world, qa.attacker.id, target, qa.dmg, qa.skillId, events);
      if (qa.dmg > 0 && qa.attacker.hp > 0) {
        revealActorToTeam(world, qa.attacker, target.teamId);
      }
    }
  }
}

export function pruneDeadTamLoMinions(world: World): void {
  if (world.minions.length === 0) return;
  let hasDead = false;
  for (let i = 0; i < world.minions.length; i += 1) {
    if (world.minions[i]!.hp <= 0) {
      hasDead = true;
      break;
    }
  }
  if (!hasDead) return;
  world.minions = world.minions.filter((m) => m.hp > 0);
}

export function pruneTamLoHeroAggro(world: World): void {
  pruneTamLoAssistLog(world);
  const list = world.tamLo?.heroAggro;
  if (!list || list.length === 0) return;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (world.tick - list[i]!.tick > TAM_LO_MINION_AGGRO_MEMORY_TICKS) {
      list.splice(i, 1);
    }
  }
}

function isInStructureRange(s: StructureState, target: { readonly x: number; readonly z: number } & ({ readonly radius: number; readonly structureKind?: string; readonly kind?: string; readonly minionKind?: string } | { readonly id: number })): boolean {
  const targetExtra = 'kind' in target || 'structureKind' in target ? bossExtraRadius(target as never) : 0;
  const reach = s.attackRange + bossExtraRadius(s) + targetExtra + RANGE_EPSILON;
  const dx = target.x - s.x;
  const dz = target.z - s.z;
  if (dx > reach || dx < -reach || dz > reach || dz < -reach) return false;
  return distanceBetween(s, target) <= reach;
}

/** Advance all 14 Tam Lộ structures: only the 12 towers shoot (aggro priority, +25%/shot heat up to +100%, 1 shot/1.0s real); barracks and the Tổng đàn never shoot (16aq). */
export function stepTamLoStructures(world: World, events: SimEvent[]): void {
  if (world.config.mode !== 'tamLo' || world.structures.length === 0) return;

  for (const s of world.structures) {
    if (world.phase === 'matchEnd') break;
    if (!isStructureActive(s)) {
      // 16ao: a fallen barracks is rebuilt at full HP once its respawn timer runs out.
      if (s.structureKind === 'barracks' && s.respawnTicks > 0) {
        s.respawnTicks -= 1;
        if (s.respawnTicks === 0) {
          s.hp = s.maxHp;
          s.hitReactTicks = 0;
        }
      }
      continue;
    }
    if (s.hitReactTicks > 0) s.hitReactTicks -= 1;
    if (s.attackCooldown > 0) s.attackCooldown -= 1;
    if (s.structureKind === 'barracks' || s.structureKind === 'nexus') continue; // 16an/16aq: barracks and Tổng đàn never shoot

    let cur = s.targetId !== null ? findAnyCombatTarget(world, s.targetId) : undefined;
    if (!cur || !isActorActive(cur) || cur.teamId === s.teamId || !isInStructureRange(s, cur)) {
      const prevCur = cur;
      s.targetId = null;
      s.heatStacks = 0;
      cur = undefined;
      if (prevCur && (isFighterActor(prevCur) || isMinionActor(prevCur))) {
        refreshTamLoActorVisibilityForTeam(world, prevCur, s.teamId);
      }
    }

    // Call-for-help: if current target is NOT already a hero, switch to any visible enemy hero in range
    // who damaged an ally hero within 15m of the tower on this tick (keep current hero target if already locked onto a hero).
    if ((cur === undefined || !isFighterActor(cur)) && world.tamLo && world.tamLo.heroAggro.length > 0) {
      let aggroHero: FighterState | undefined;
      let aggroDist = Infinity;
      for (const rec of world.tamLo.heroAggro) {
        if (rec.tick !== world.tick || rec.attackerTeam === s.teamId) continue;
        const attacker = findFighter(world, rec.attackerId);
        const victim = findFighter(world, rec.victimId);
        // 22a: a killing blow still calls for help (the victim may already be dead this tick).
        if (!attacker || !victim || !isFighterActive(attacker)) continue;
        if (victim.teamId !== s.teamId) continue;
        if (!isActorVisibleToTeam(world, attacker, s.teamId)) continue;
        if (!isInStructureRange(s, attacker)) continue;
        if (distanceBetween(s, victim) > TAM_LO_TOWER_PROTECT_RADIUS + RANGE_EPSILON) continue;
        const d = distanceBetween(s, attacker);
        if (d < aggroDist - RANGE_EPSILON || (Math.abs(d - aggroDist) <= RANGE_EPSILON && (!aggroHero || attacker.id < aggroHero.id))) {
          aggroHero = attacker;
          aggroDist = d;
        }
      }
      if (aggroHero) {
        const prevCur = cur;
        s.targetId = aggroHero.id;
        s.heatStacks = 0;
        cur = aggroHero;
        if (prevCur && (isFighterActor(prevCur) || isMinionActor(prevCur))) {
          refreshTamLoActorVisibilityForTeam(world, prevCur, s.teamId);
        }
      }
    }

    // Acquire new target if unset: nearest visible enemy minion in range > nearest visible enemy hero in range.
    if (cur === undefined) {
      let bestMinion: MinionState | undefined;
      let bestMinionDist = Infinity;
      for (const m of world.minions) {
        if (m.teamId === s.teamId || !isMinionActive(m) || !isInStructureRange(s, m) || !isActorVisibleToTeam(world, m, s.teamId)) continue;
        const d = distanceBetween(s, m);
        if (d < bestMinionDist - RANGE_EPSILON || (Math.abs(d - bestMinionDist) <= RANGE_EPSILON && (!bestMinion || m.id < bestMinion.id))) {
          bestMinion = m;
          bestMinionDist = d;
        }
      }
      if (bestMinion) {
        s.targetId = bestMinion.id;
        s.heatStacks = 0;
        cur = bestMinion;
      } else {
        let bestHero: FighterState | undefined;
        let bestHeroDist = Infinity;
        for (const f of world.fighters) {
          if (f.teamId === s.teamId || !isFighterActive(f) || !isActorVisibleToTeam(world, f, s.teamId) || !isInStructureRange(s, f)) continue;
          const d = distanceBetween(s, f);
          if (d < bestHeroDist - RANGE_EPSILON || (Math.abs(d - bestHeroDist) <= RANGE_EPSILON && (!bestHero || f.id < bestHero.id))) {
            bestHero = f;
            bestHeroDist = d;
          }
        }
        if (bestHero) {
          s.targetId = bestHero.id;
          s.heatStacks = 0;
          cur = bestHero;
        }
      }
    }

    if (!cur) continue;
    // Prompt 16ah: any unit targeted by a tower is revealed to that tower's team (90a: never overrides stealth).
    if ((isFighterActor(cur) || isMinionActor(cur)) && !isStealthedFrom(world, cur, s.teamId)) {
      cur.visibleMask = (cur.visibleMask ?? (1 << cur.teamId)) | (1 << s.teamId);
    }
    s.facing = facingToward(s.x, s.z, cur.x, cur.z, s.facing);
    if (s.attackCooldown > 0) continue;

    let dmg = TAM_LO_TOWER_DMG;
    if (isFighterActor(cur)) {
      const heatMult = 1 + Math.min(TAM_LO_TOWER_HEAT_MAX_STACKS, s.heatStacks) * TAM_LO_TOWER_HEAT_STEP;
      // 16ak: first shot on a hero = 12% of its (level-boosted) maxHp, softened up to 15% at level 18; then +25%/shot heat.
      dmg = Math.round(tamLoTowerDamageVsFighter(cur.maxHp, cur.level) * heatMult);
      s.heatStacks = Math.min(TAM_LO_TOWER_HEAT_MAX_STACKS, s.heatStacks + 1);
    } else {
      s.heatStacks = 0;
    }

    s.attackCooldown = TAM_LO_TOWER_ATTACK_INTERVAL_TICKS;

    if (isMinionActor(cur)) {
      dmg = tamLoMinionTakenDamage(world, cur, dmg); // 23b Hàn Băng aura
      events.push({
        type: 'hit',
        tick: world.tick,
        actor: s.id,
        targetId: cur.id,
        skillId: 'towerShot',
        dmg,
        evaded: false,
        hitIndex: 0,
        multiplier: 1,
      });
      applyDamageToMinion(world, cur, s.id, dmg, events);
      if (cur.hp <= 0) {
        s.targetId = null;
        s.heatStacks = 0;
      }
    } else if (isFighterActor(cur)) {
      dealNonFighterDamageToFighter(world, s.id, cur, dmg, 'towerShot', events);
      if (!isFighterActive(cur)) {
        s.targetId = null;
        s.heatStacks = 0;
      }
    }
  }
}
