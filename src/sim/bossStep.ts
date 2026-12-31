import { hypot2 } from './hypot';
import {
  getBossWalkBounds,
  isBossActive,
  isPointInBossZone,
  isPointInWaitZone,
  resetSmallBossForRespawn,
} from './boss';
import { dealHitOutcome, POISON_CUT } from './combat';
import {
  BOSS_AOE_DURATION,
  BOSS_AOE_MAX_GAP_TICKS,
  BOSS_BUFF_DAMAGE_WINDOW,
  BOSS_CRIT_CHANCE,
  BOSS_LARGE_AOE_HIT_TICK,
  BOSS_LARGE_AOE_TOTAL,
  BOSS_LARGE_CRIT,
  BOSS_LARGE_DMG,
  BOSS_LARGE_NORMAL_HIT_TICK,
  BOSS_NORMAL_DURATION,
  BOSS_SMALL_AOE_HIT_TICK,
  BOSS_SMALL_AOE_RADIUS,
  BOSS_SMALL_AOE_TOTAL,
  BOSS_SMALL_CRIT,
  BOSS_SMALL_DMG,
  BOSS_SMALL_NORMAL_HIT_TICK,
} from './config';
import {
  distanceBetween,
  facingToward,
  findFighter,
  isFighterActive,
  stepTowardsInBounds,
} from './entity';
import { nextRandom } from './rng';
import { isActorVisibleToTeam } from './tamLo/vision';
import type { BossState, FighterState, SimEvent, World } from './types';

function defaultBossFacing(boss: Pick<BossState, 'teamId'>): number {
  return boss.teamId === 0 ? Math.PI / 2 : -Math.PI / 2;
}

function tickBossTimers(world: World, boss: BossState): void {
  if (boss.hitReactTicks > 0) boss.hitReactTicks -= 1;
  if (boss.rootTicks > 0) boss.rootTicks -= 1;
  if (boss.poisonTicks > 0) {
    boss.poisonTicks -= 1;
    if (boss.poisonTicks === 0) boss.maxHp += POISON_CUT;
  }
  if (boss.suyNhuocTicks > 0) {
    boss.suyNhuocTicks -= 1;
    if (boss.suyNhuocTicks === 0 && boss.suyNhuocHpCut > 0) {
      boss.maxHp += boss.suyNhuocHpCut;
      boss.suyNhuocHpCut = 0;
    }
  }

  if (boss.attackers.length > 0) {
    if (boss.kind === 'large') {
      for (let i = boss.attackers.length - 1; i >= 0; i -= 1) {
        const f = findFighter(world, boss.attackers[i]!.id);
        if (f === undefined || !isFighterActive(f)) {
          boss.attackers.splice(i, 1);
        }
      }
    } else {
      for (let i = boss.attackers.length - 1; i >= 0; i -= 1) {
        if (world.tick - boss.attackers[i]!.lastHitTick > BOSS_BUFF_DAMAGE_WINDOW) {
          boss.attackers.splice(i, 1);
        }
      }
    }
  }

  if (boss.streakActive && boss.state !== 'skill') {
    boss.streakElapsed += 1;
    boss.streakGap += 1;
    if (boss.streakGap > BOSS_AOE_MAX_GAP_TICKS) {
      boss.streakActive = false;
      boss.streakElapsed = 0;
      boss.streakGap = 0;
    }
  }
}

function resolveBossAoE(world: World, boss: BossState, events: SimEvent[]): void {
  const skillId = boss.kind === 'large' ? 'longNham' : 'bangPhien';
  events.push({
    type: 'bossSkill',
    tick: world.tick,
    bossId: boss.id,
    bossKind: boss.kind,
    skillId,
    x: boss.x,
    z: boss.z,
  });

  const targets: FighterState[] = [];
  for (const f of world.fighters) {
    if (f.teamId === boss.teamId || !isFighterActive(f)) continue;
    const hit =
      boss.kind === 'large'
        ? isPointInWaitZone(boss.teamId, f.x, f.z)
        : distanceBetween(boss, f) <= BOSS_SMALL_AOE_RADIUS + 1e-9;
    if (hit) targets.push(f);
  }
  if (targets.length === 0) return;

  targets.sort((a, b) => a.id - b.id);
  const totalDmg = boss.kind === 'large' ? BOSS_LARGE_AOE_TOTAL : BOSS_SMALL_AOE_TOTAL;
  const baseEach = Math.round(totalDmg / targets.length);
  for (const f of targets) {
    dealHitOutcome(
      world,
      {
        id: world.nextHitId++,
        attackerId: boss.id,
        targetId: f.id,
        skillId,
        hitIndex: 0,
        triggerTick: world.tick,
        baseDamage: baseEach,
        multiplier: 1,
        bonus: 0,
        procs: [],
        noDodge: true,
      },
      events,
    );
  }
}

function resolveBossNormalHit(world: World, boss: BossState, events: SimEvent[]): void {
  if (boss.targetId === null) return;
  const target = findFighter(world, boss.targetId);
  if (
    !target ||
    !isFighterActive(target) ||
    target.teamId === boss.teamId ||
    !isPointInBossZone(boss, target.x, target.z) ||
    distanceBetween(boss, target) > boss.attackRange + 1.0 + 1e-9
  ) {
    return;
  }

  boss.facing = facingToward(boss.x, boss.z, target.x, target.z, boss.facing);
  const roll = nextRandom(world.rngState);
  world.rngState = roll.nextState;
  const isCrit = roll.value < BOSS_CRIT_CHANCE;
  const baseDamage =
    boss.kind === 'large'
      ? isCrit
        ? BOSS_LARGE_CRIT
        : BOSS_LARGE_DMG
      : isCrit
        ? BOSS_SMALL_CRIT
        : BOSS_SMALL_DMG;

  dealHitOutcome(
    world,
    {
      id: world.nextHitId++,
      attackerId: boss.id,
      targetId: target.id,
      skillId: 'normal',
      hitIndex: 0,
      triggerTick: world.tick,
      baseDamage,
      multiplier: 1,
      bonus: 0,
      procs: [],
      ...(isCrit ? { proc: 'crit' } : {}),
    },
    events,
    isCrit ? 'crit' : undefined,
  );
}

function hasBossAttacker(attackers: readonly BossState['attackers'][number][], fighterId: number): boolean {
  for (let i = 0; i < attackers.length; i += 1) {
    if (attackers[i]!.id === fighterId) return true;
  }
  return false;
}

function isEligibleTargetForBoss(world: World, boss: BossState, f: FighterState): boolean {
  if (f.teamId === boss.teamId || !isFighterActive(f) || !isActorVisibleToTeam(world, f, boss.teamId) || !isPointInBossZone(boss, f.x, f.z)) {
    return false;
  }
  if (boss.kind === 'large') {
    return hasBossAttacker(boss.attackers, f.id);
  }
  return true;
}

function acquireBossTarget(world: World, boss: BossState): FighterState | null {
  if (boss.kind === 'large' && boss.attackers.length === 0) {
    boss.targetId = null;
    return null;
  }
  if (boss.targetId !== null) {
    const cur = findFighter(world, boss.targetId);
    if (cur && isEligibleTargetForBoss(world, boss, cur)) {
      return cur;
    }
    boss.targetId = null;
  }

  let best: FighterState | null = null;
  let bestScore = Infinity;
  for (const f of world.fighters) {
    if (!isEligibleTargetForBoss(world, boss, f)) continue;
    const d = distanceBetween(boss, f);
    // Boss Nhỏ prioritizes enemies hitting it (-2.5m bonus) while otherwise targeting nearest in zone.
    const attackerBonus = boss.kind === 'small' && hasBossAttacker(boss.attackers, f.id) ? 2.5 : 0;
    const score = d - attackerBonus;
    if (score < bestScore - 1e-9 || (Math.abs(score - bestScore) <= 1e-9 && (!best || f.id < best.id))) {
      best = f;
      bestScore = score;
    }
  }
  return best;
}

function startBossNormalAttack(world: World, boss: BossState, target: FighterState, events: SimEvent[]): void {
  boss.state = 'attack';
  boss.actionTick = 0;
  boss.actionDealt = false;
  boss.facing = facingToward(boss.x, boss.z, target.x, target.z, boss.facing);
  events.push({
    type: 'castStart',
    tick: world.tick,
    actor: boss.id,
    targetId: target.id,
    skillId: 'normal',
  });
}

/** Advance all TLC bosses deterministically by 1 simulation tick. */
export function stepBosses(world: World, events: SimEvent[]): void {
  if (world.bosses.length === 0) return;

  for (const boss of world.bosses) {
    if (boss.state === 'dead' || !isBossActive(boss)) {
      if (boss.kind === 'small' && boss.respawnTicks > 0) {
        boss.respawnTicks -= 1;
        if (boss.respawnTicks === 0) {
          resetSmallBossForRespawn(boss);
          events.push({
            type: 'bossRespawn',
            tick: world.tick,
            bossId: boss.id,
            bossKind: 'small',
            teamId: boss.teamId,
          });
        }
      }
      continue;
    }

    tickBossTimers(world, boss);

    if (boss.state === 'skill') {
      boss.actionTick += 1;
      const hitTick = boss.kind === 'large' ? BOSS_LARGE_AOE_HIT_TICK : BOSS_SMALL_AOE_HIT_TICK;
      if (!boss.actionDealt && boss.actionTick >= hitTick) {
        boss.actionDealt = true;
        resolveBossAoE(world, boss, events);
      }
      if (boss.actionTick >= BOSS_AOE_DURATION) {
        boss.state = 'idle';
        boss.actionTick = 0;
        boss.actionDealt = false;
      }
      continue;
    }

    if (boss.state === 'attack') {
      boss.actionTick += 1;
      const hitTick = boss.kind === 'large' ? BOSS_LARGE_NORMAL_HIT_TICK : BOSS_SMALL_NORMAL_HIT_TICK;
      if (!boss.actionDealt && boss.actionTick >= hitTick) {
        boss.actionDealt = true;
        resolveBossNormalHit(world, boss, events);
      }
      if (boss.actionTick >= BOSS_NORMAL_DURATION) {
        boss.state = 'idle';
        boss.actionTick = 0;
        boss.actionDealt = false;
      }
      continue;
    }

    const bounds = getBossWalkBounds(boss);
    const stepDist = boss.rootTicks > 0 ? 0 : boss.moveSpeed / world.config.tickRate;
    const target = acquireBossTarget(world, boss);

    if (target) {
      boss.targetId = target.id;
      if (distanceBetween(boss, target) <= boss.attackRange + 1e-9) {
        startBossNormalAttack(world, boss, target, events);
      } else {
        stepTowardsInBounds(boss, target.x, target.z, stepDist, bounds);
        boss.state = stepDist > 0 ? 'move' : 'idle';
        if (distanceBetween(boss, target) <= boss.attackRange + 1e-9) {
          startBossNormalAttack(world, boss, target, events);
        }
      }
      continue;
    }

    boss.targetId = null;
    const homeDist = hypot2(boss.homeX - boss.x, boss.homeZ - boss.z);
    if (homeDist > 0.05) {
      const arrived = stepTowardsInBounds(boss, boss.homeX, boss.homeZ, stepDist, bounds);
      if (arrived) {
        boss.x = boss.homeX;
        boss.z = boss.homeZ;
        boss.facing = defaultBossFacing(boss);
        boss.state = 'idle';
      } else {
        boss.state = stepDist > 0 ? 'move' : 'idle';
      }
    } else {
      boss.x = boss.homeX;
      boss.z = boss.homeZ;
      boss.facing = defaultBossFacing(boss);
      boss.state = 'idle';
    }
  }
}
