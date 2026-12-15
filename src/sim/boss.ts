import {
  BOSS_AOE_STREAK_TICKS,
  BOSS_BUFF_DAMAGE_WINDOW,
  BOSS_BUFF_DURATION_TICKS,
  BOSS_BUFF_MAX_HP,
  BOSS_LARGE_HOME_X,
  BOSS_LARGE_MAX_HP,
  BOSS_LARGE_RADIUS,
  BOSS_LARGE_RANGE,
  BOSS_LEFT_LARGE_WALK_RECT,
  BOSS_LEFT_SMALL_WALK_RECT,
  BOSS_LEFT_SMALL_ZONE,
  BOSS_MOVE_SPEED,
  BOSS_RIGHT_LARGE_WALK_RECT,
  BOSS_RIGHT_SMALL_WALK_RECT,
  BOSS_RIGHT_SMALL_ZONE,
  BOSS_SMALL_KILL_POINTS,
  BOSS_SMALL_MAX_HP,
  BOSS_SMALL_RADIUS,
  BOSS_SMALL_RANGE,
  BOSS_SMALL_RESPAWN_TICKS,
  TLC_BOSS_IDS,
  TLC_LEFT_WAIT_RECT,
  TLC_RIGHT_WAIT_RECT,
} from './config';
import type {
  AnyCombatTarget,
  ArenaBounds,
  ArenaRect,
  BossState,
  FighterState,
  SimEvent,
  TeamId,
  World,
} from './types';

export function isBossActor(actor: AnyCombatTarget): actor is BossState {
  return 'kind' in actor;
}

export function isBossActive(b: Pick<BossState, 'state' | 'hp'>): boolean {
  return b.state !== 'dead' && b.hp > 0;
}

export function findBoss(world: World, id: number): BossState | undefined {
  for (let i = 0; i < world.bosses.length; i += 1) {
    const b = world.bosses[i]!;
    if (b.id === id) return b;
  }
  return undefined;
}

function isInRect(rect: ArenaRect, x: number, z: number): boolean {
  return x >= rect.minX - 1e-9 && x <= rect.maxX + 1e-9 && z >= rect.minZ - 1e-9 && z <= rect.maxZ + 1e-9;
}

/** True when (x, z) is inside teamId's wait/respawn rectangle. */
export function isPointInWaitZone(teamId: TeamId, x: number, z: number): boolean {
  return isInRect(teamId === 0 ? TLC_LEFT_WAIT_RECT : TLC_RIGHT_WAIT_RECT, x, z);
}

/** True when (x, z) is inside teamId's Boss Nhỏ rectangle in front of gate. */
export function isPointInSmallBossZone(teamId: TeamId, x: number, z: number): boolean {
  return isInRect(teamId === 0 ? BOSS_LEFT_SMALL_ZONE : BOSS_RIGHT_SMALL_ZONE, x, z);
}

/** Strict combat zone for a boss (wait zone for Boss Lớn, gate-front zone for Boss Nhỏ). */
export function isPointInBossZone(boss: Pick<BossState, 'kind' | 'teamId'>, x: number, z: number): boolean {
  return boss.kind === 'large'
    ? isPointInWaitZone(boss.teamId, x, z)
    : isPointInSmallBossZone(boss.teamId, x, z);
}

const BOSS_WALK_BOUNDS_BY_KEY: Record<'0:large' | '0:small' | '1:large' | '1:small', ArenaBounds> = {
  '0:large': { rects: [BOSS_LEFT_LARGE_WALK_RECT], walls: [], gateOpen: true },
  '0:small': { rects: [BOSS_LEFT_SMALL_WALK_RECT], walls: [], gateOpen: true },
  '1:large': { rects: [BOSS_RIGHT_LARGE_WALK_RECT], walls: [], gateOpen: true },
  '1:small': { rects: [BOSS_RIGHT_SMALL_WALK_RECT], walls: [], gateOpen: true },
};

export function getBossWalkBounds(boss: Pick<BossState, 'kind' | 'teamId'>): ArenaBounds {
  const key = `${boss.teamId}:${boss.kind}` as '0:large' | '0:small' | '1:large' | '1:small';
  return BOSS_WALK_BOUNDS_BY_KEY[key];
}

export function createInitialBoss(id: number, kind: 'large' | 'small', teamId: TeamId): BossState {
  const isLeft = teamId === 0;
  const homeX = kind === 'large'
    ? (isLeft ? -BOSS_LARGE_HOME_X : BOSS_LARGE_HOME_X)
    : (isLeft ? -27.5 : 27.5);
  const homeZ = 0;
  const facing = isLeft ? Math.PI / 2 : -Math.PI / 2;
  const maxHp = kind === 'large' ? BOSS_LARGE_MAX_HP : BOSS_SMALL_MAX_HP;

  return {
    id,
    kind,
    teamId,
    characterId: kind === 'large' ? 'bossTo' : 'bossNho',
    name: kind === 'large' ? 'Boss Lớn' : 'Boss Nhỏ',
    x: homeX,
    z: homeZ,
    facing,
    homeX,
    homeZ,
    hp: maxHp,
    maxHp,
    radius: kind === 'large' ? BOSS_LARGE_RADIUS : BOSS_SMALL_RADIUS,
    moveSpeed: BOSS_MOVE_SPEED,
    attackRange: kind === 'large' ? BOSS_LARGE_RANGE : BOSS_SMALL_RANGE,
    state: 'idle',
    targetId: null,
    actionTick: 0,
    actionDealt: false,
    respawnTicks: 0,
    hitReactTicks: 0,
    streakActive: false,
    streakElapsed: 0,
    streakGap: 0,
    attackers: [],
    rootTicks: 0,
    poisonTicks: 0,
    suyNhuocTicks: 0,
    suyNhuocHpCut: 0,
  };
}

export function createTlcBosses(): BossState[] {
  return [
    createInitialBoss(TLC_BOSS_IDS.leftLarge, 'large', 0),
    createInitialBoss(TLC_BOSS_IDS.leftSmall, 'small', 0),
    createInitialBoss(TLC_BOSS_IDS.rightLarge, 'large', 1),
    createInitialBoss(TLC_BOSS_IDS.rightSmall, 'small', 1),
  ];
}

export function cloneBoss(b: BossState): BossState {
  const len = b.attackers.length;
  const attackers = len === 0 ? [] : b.attackers.map((a) => ({ id: a.id, lastHitTick: a.lastHitTick }));
  return {
    ...b,
    x: b.x === 0 ? 0 : b.x,
    z: b.z === 0 ? 0 : b.z,
    facing: b.facing === 0 ? 0 : b.facing,
    attackers,
  };
}

/**
 * Reset a Boss Nhỏ back to full HP and clean state at its stand point (on spawn or respawn).
 */
export function resetSmallBossForRespawn(boss: BossState): void {
  boss.x = boss.homeX;
  boss.z = boss.homeZ;
  boss.facing = boss.teamId === 0 ? Math.PI / 2 : -Math.PI / 2;
  boss.maxHp = BOSS_SMALL_MAX_HP;
  boss.hp = BOSS_SMALL_MAX_HP;
  boss.state = 'idle';
  boss.targetId = null;
  boss.actionTick = 0;
  boss.actionDealt = false;
  boss.respawnTicks = 0;
  boss.hitReactTicks = 0;
  boss.streakActive = false;
  boss.streakElapsed = 0;
  boss.streakGap = 0;
  boss.attackers = [];
  boss.rootTicks = 0;
  boss.poisonTicks = 0;
  boss.suyNhuocTicks = 0;
  boss.suyNhuocHpCut = 0;
}

/**
 * Record an eligible (non-evaded, non-reflected) damaging strike on a Boss:
 * tracks attacker for Boss Lớn retaliation / Boss Nhỏ 6s kill buff, and advances the 480t AoE streak.
 */
export function recordBossDamaged(
  world: World,
  boss: BossState,
  attackerId: number,
  isReflected: boolean,
  events: SimEvent[],
): void {
  if (isReflected || boss.state === 'dead') return;

  const existing = boss.attackers.find((a) => a.id === attackerId);
  if (existing) {
    existing.lastHitTick = world.tick;
  } else {
    boss.attackers.push({ id: attackerId, lastHitTick: world.tick });
  }

  if (boss.hp <= 0 || boss.state === 'skill') {
    return;
  }

  if (!boss.streakActive) {
    boss.streakActive = true;
    boss.streakElapsed = 0;
    boss.streakGap = 0;
    return;
  }

  boss.streakGap = 0;
  if (boss.streakElapsed >= BOSS_AOE_STREAK_TICKS) {
    boss.streakActive = false;
    boss.streakElapsed = 0;
    boss.streakGap = 0;
    boss.state = 'skill';
    boss.actionTick = 0;
    boss.actionDealt = false;
    events.push({
      type: 'castStart',
      tick: world.tick,
      actor: boss.id,
      targetId: boss.targetId ?? attackerId,
      skillId: boss.kind === 'large' ? 'longNham' : 'bangPhien',
    });
  }
}

/** Apply +100 maxHp (+100 HP on initial apply) and 900t Boss Nhỏ defeat buff (+5% dmg, +5% def), refreshing without stacking. */
export function grantBossBuffToFighter(fighter: FighterState): void {
  if (fighter.bossBuffTicks === 0) {
    fighter.maxHp += BOSS_BUFF_MAX_HP;
    fighter.hp = Math.min(fighter.maxHp, fighter.hp + BOSS_BUFF_MAX_HP);
  }
  fighter.bossBuffTicks = BOSS_BUFF_DURATION_TICKS;
}

/** Handle Boss Lớn match-ending death or Boss Nhỏ respawn + 6s buff span + +150 last-hit points. */
export function handleBossDeath(
  world: World,
  boss: BossState,
  killer: FighterState | undefined,
  killerId: number | null,
  events: SimEvent[],
): void {
  boss.hp = 0;
  boss.state = 'dead';
  boss.targetId = null;
  boss.actionTick = 0;
  boss.actionDealt = false;
  boss.streakActive = false;
  boss.streakElapsed = 0;
  boss.streakGap = 0;

  const killerTeam: TeamId = killer && killer.teamId !== boss.teamId ? killer.teamId : (boss.teamId === 0 ? 1 : 0);

  if (boss.kind === 'small') {
    boss.respawnTicks = BOSS_SMALL_RESPAWN_TICKS;
    world.scores[killerTeam] += BOSS_SMALL_KILL_POINTS;
    if (killer && killer.teamId !== boss.teamId) {
      killer.stats.contribution += BOSS_SMALL_KILL_POINTS;
    }

    for (const rec of boss.attackers) {
      if (world.tick - rec.lastHitTick > BOSS_BUFF_DAMAGE_WINDOW) continue;
      const f = world.fighters.find((x) => x.id === rec.id);
      if (!f || f.teamId === boss.teamId) continue;
      if (f.state === 'dead' || f.state === 'respawnHidden' || f.hp <= 0) continue;
      grantBossBuffToFighter(f);
    }

    events.push({
      type: 'bossKill',
      tick: world.tick,
      bossId: boss.id,
      bossKind: 'small',
      teamId: boss.teamId,
      killerId: killer ? killer.id : killerId,
      killerTeam,
      points: BOSS_SMALL_KILL_POINTS,
    });
    return;
  }

  // Boss Lớn defeated -> opposing team wins immediately!
  boss.respawnTicks = 0;
  world.winner = killerTeam;
  world.winReason = 'bossLarge';
  world.phase = 'matchEnd';
  world.phaseTicksLeft = 0;
  world.pendingHits = [];

  events.push({
    type: 'bossKill',
    tick: world.tick,
    bossId: boss.id,
    bossKind: 'large',
    teamId: boss.teamId,
    killerId: killer ? killer.id : killerId,
    killerTeam,
    points: 0,
  });
  events.push({
    type: 'tlcEnd',
    tick: world.tick,
    winnerTeam: killerTeam,
    scores: [world.scores[0], world.scores[1]],
    reason: 'bossLarge',
    killerId: killer ? killer.id : killerId,
  });
}
