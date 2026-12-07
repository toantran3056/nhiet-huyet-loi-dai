import { DEFAULT_CHARACTER_ID, effectiveRange, getCharacter } from '../sim/characters';
import { getSkill, getSkillFor } from '../sim/skills';
import type {
  ArenaObstacle,
  Command,
  FighterPhaseState,
  FighterState,
  MatchPhase,
  SimEvent,
  TeamId,
  World,
} from '../sim/types';
import { AI_DIFFICULTY_CONFIG, type AiLevelConfig } from './aiConfig';
import { createAiRng, type AiRng } from './aiRng';
import type { AiDifficulty } from './flow';

export type OpponentPolicyMode = 'dummy' | 'dummy-pot';

export interface AiSelfView {
  readonly id: number;
  readonly teamId: TeamId;
  readonly x: number;
  readonly z: number;
  readonly facing: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly mp: number;
  readonly maxMp: number;
  readonly state: FighterPhaseState;
  readonly targetId: number | null;
  readonly cast: {
    readonly skillId: string;
    readonly targetId: number;
    readonly tick: number;
    readonly committed: boolean;
  } | null;
  readonly kepBank: {
    readonly targetId: number;
    readonly count: number;
    readonly lastKepTick: number;
  } | null;
  readonly phongLoiCd: number;
  readonly hpPotions: number;
  readonly mpPotions: number;
  readonly hpPotionCd: number;
  readonly mpPotionCd: number;
}

export interface AiAllyView {
  readonly id: number;
  readonly teamId: TeamId;
  readonly x: number;
  readonly z: number;
  readonly facing: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly state: FighterPhaseState;
}

export interface AiOpponentView {
  readonly id: number;
  readonly teamId: TeamId;
  readonly x: number;
  readonly z: number;
  readonly facing: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly mp: number;
  readonly maxMp: number;
  readonly state: FighterPhaseState;
  readonly cast: {
    readonly skillId: string;
    readonly tick: number;
    readonly committed: boolean;
  } | null;
}

export interface AiObservation {
  readonly tick: number;
  readonly round: number;
  readonly phase: MatchPhase;
  readonly arenaHalfSize: number;
  readonly obstacles: readonly ArenaObstacle[];
  readonly tickRate: number;
  readonly hpPotionHeal: number;
  readonly potionCooldownTicks: number;
  readonly kepWindowTicks: number;
  readonly kepBankExpireTicks: number;
  readonly self: AiSelfView;
  readonly opponent: AiOpponentView;
  readonly allies: readonly AiAllyView[];
  readonly enemies: readonly AiOpponentView[];
}

export interface AiDecisionMetrics {
  readonly kepAttempts: number;
  readonly releaseCasts: number;
  readonly normalBaitCasts: number;
  readonly sidesteps: number;
}

export interface AiController {
  readonly difficulty: AiDifficulty;
  readonly actorId: number;
  observeEvents?(events: readonly SimEvent[]): void;
  nextCommands(world: World): Command[];
  nextCommandsFromObs(obs: AiObservation): Command[];
  getMetrics(): AiDecisionMetrics;
}

/**
 * Extracts strictly player-visible state for the AI actor:
 * - positions of both fighters
 * - HP/MP of both fighters
 * - opponent phase state & visible cast/anim tick
 * - own potion counts/CD, skill CD, and own kẹp bank
 * Never reads opponent kepBank, sim rngState, pendingHits, or future commands.
 */
export function extractAiObservation(world: World, actorId: number): AiObservation | null {
  const self = world.fighters.find((f) => f.id === actorId);
  if (!self) {
    return null;
  }

  const allies: AiAllyView[] = [];
  const enemies: AiOpponentView[] = [];

  for (const f of world.fighters) {
    if (f.id === self.id) continue;
    if (f.teamId === self.teamId) {
      allies.push({
        id: f.id,
        teamId: f.teamId,
        x: f.x,
        z: f.z,
        facing: f.facing,
        hp: f.hp,
        maxHp: f.maxHp,
        state: f.state,
      });
    } else {
      enemies.push({
        id: f.id,
        teamId: f.teamId,
        x: f.x,
        z: f.z,
        facing: f.facing,
        hp: f.hp,
        maxHp: f.maxHp,
        mp: f.mp,
        maxMp: f.maxMp,
        state: f.state,
        cast: f.cast
          ? {
              skillId: f.cast.skillId,
              tick: f.cast.tick,
              committed: f.cast.committed,
            }
          : null,
      });
    }
  }

  if (enemies.length === 0) {
    return null;
  }

  let opponent =
    self.targetId !== null
      ? enemies.find((e) => e.id === self.targetId && e.state !== 'dead' && e.hp > 0)
      : undefined;
  if (!opponent) {
    let bestDist = Infinity;
    for (const e of enemies) {
      if (e.state === 'dead' || e.hp <= 0) continue;
      const d = Math.hypot(e.x - self.x, e.z - self.z);
      if (d < bestDist) {
        bestDist = d;
        opponent = e;
      }
    }
  }
  if (!opponent) {
    opponent = enemies[0]!;
  }

  return {
    tick: world.tick,
    round: world.round,
    phase: world.phase,
    arenaHalfSize: world.config.arenaHalfSize,
    obstacles: world.config.obstacles,
    tickRate: world.config.tickRate,
    hpPotionHeal: world.config.hpPotionHeal,
    potionCooldownTicks: world.config.potionCooldownTicks,
    kepWindowTicks: world.config.kepWindowTicks,
    kepBankExpireTicks: world.config.kepBankExpireTicks,
    self: {
      id: self.id,
      teamId: self.teamId,
      x: self.x,
      z: self.z,
      facing: self.facing,
      hp: self.hp,
      maxHp: self.maxHp,
      mp: self.mp,
      maxMp: self.maxMp,
      state: self.state,
      targetId: self.targetId,
      cast: self.cast
        ? {
            skillId: self.cast.skillId,
            targetId: self.cast.targetId,
            tick: self.cast.tick,
            committed: self.cast.committed,
          }
        : null,
      kepBank: self.kepBank
        ? {
            targetId: self.kepBank.targetId,
            count: self.kepBank.count,
            lastKepTick: self.kepBank.lastKepTick,
          }
        : null,
      phongLoiCd: self.cooldowns.phongLoi ?? 0,
      hpPotions: self.hpPotions,
      mpPotions: self.mpPotions,
      hpPotionCd: self.hpPotionCd,
      mpPotionCd: self.mpPotionCd,
    },
    opponent,
    allies,
    enemies,
  };
}

function clamp(val: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, val));
}

function clampSafeArenaPoint(
  x: number,
  z: number,
  arenaHalfSize: number,
  obstacles: readonly ArenaObstacle[]
): { x: number; z: number } {
  const limit = Math.max(2, arenaHalfSize - 1.1);
  let px = clamp(x, -limit, limit);
  let pz = clamp(z, -limit, limit);

  for (let pass = 0; pass < 2; pass += 1) {
    for (const obs of obstacles) {
      const safeR = obs.r + 0.65;
      const dx = px - obs.x;
      const dz = pz - obs.z;
      const d = Math.hypot(dx, dz);
      if (d < safeR) {
        if (d > 1e-4) {
          px = clamp(obs.x + (dx / d) * safeR, -limit, limit);
          pz = clamp(obs.z + (dz / d) * safeR, -limit, limit);
        } else {
          pz = clamp(obs.z - safeR, -limit, limit);
        }
      }
    }
  }

  return { x: px, z: pz };
}

const ALLY_SPREAD_OFFSETS: readonly number[] = [0, 0.55, -0.55, 1.1, -1.1, 1.65, -1.65, 2.25, -2.25];

function minDistanceToAliveAllies(
  px: number,
  pz: number,
  allies: readonly AiAllyView[]
): number {
  let minD = Infinity;
  for (const ally of allies) {
    if (ally.state === 'dead' || ally.hp <= 0) continue;
    const d = Math.hypot(px - ally.x, pz - ally.z);
    if (d < minD) minD = d;
  }
  return minD;
}

function pickDirectionalPoint(
  obs: AiObservation,
  desiredRadius: number,
  angleOffsetRad: number
): { x: number; z: number } {
  const { self, opponent, allies } = obs;
  const dx = self.x - opponent.x;
  const dz = self.z - opponent.z;
  const d = Math.hypot(dx, dz);
  const baseAngle = d > 1e-4 ? Math.atan2(dz, dx) : self.facing + Math.PI;
  const ang = baseAngle + angleOffsetRad;

  if (allies.length === 0) {
    return clampSafeArenaPoint(
      opponent.x + Math.cos(ang) * desiredRadius,
      opponent.z + Math.sin(ang) * desiredRadius,
      obs.arenaHalfSize,
      obs.obstacles
    );
  }

  let bestPoint = clampSafeArenaPoint(
    opponent.x + Math.cos(ang) * desiredRadius,
    opponent.z + Math.sin(ang) * desiredRadius,
    obs.arenaHalfSize,
    obs.obstacles
  );
  let bestScore = -Infinity;
  const biasSign = self.id % 2 === 0 ? 1 : -1;

  for (const rawOff of ALLY_SPREAD_OFFSETS) {
    const off = rawOff * biasSign;
    const candAng = ang + off;
    const pt = clampSafeArenaPoint(
      opponent.x + Math.cos(candAng) * desiredRadius,
      opponent.z + Math.sin(candAng) * desiredRadius,
      obs.arenaHalfSize,
      obs.obstacles
    );
    const minAllyD = minDistanceToAliveAllies(pt.x, pt.z, allies);
    const score = Math.min(minAllyD, 2.25) * 3.0 - Math.abs(rawOff) * 0.45;
    if (score > bestScore) {
      bestScore = score;
      bestPoint = pt;
    }
  }
  return bestPoint;
}

function chooseTeamTargetId(obs: AiObservation, currentTargetId: number | null): number | null {
  const aliveEnemies = obs.enemies.filter((e) => e.state !== 'dead' && e.hp > 0);
  if (aliveEnemies.length === 0) return null;
  if (aliveEnemies.length === 1) return aliveEnemies[0]!.id;

  const self = obs.self;
  // Preserve kẹp bank target unless it is dead or extremely far away
  if (self.kepBank !== null) {
    const bankTarget = aliveEnemies.find((e) => e.id === self.kepBank!.targetId);
    if (bankTarget) {
      const bankDist = Math.hypot(bankTarget.x - self.x, bankTarget.z - self.z);
      if (bankDist <= 11.5) {
        return bankTarget.id;
      }
    }
  }

  const scoreEnemy = (e: AiOpponentView): number => {
    const dist = Math.hypot(e.x - self.x, e.z - self.z);
    const hpRatio = e.hp / Math.max(1, e.maxHp);
    return dist + hpRatio * 4.5;
  };

  let best = aliveEnemies[0]!;
  let bestScore = scoreEnemy(best);
  for (let i = 1; i < aliveEnemies.length; i += 1) {
    const cand = aliveEnemies[i]!;
    const sc = scoreEnemy(cand);
    if (sc < bestScore - 1e-6 || (Math.abs(sc - bestScore) <= 1e-6 && cand.id < best.id)) {
      best = cand;
      bestScore = sc;
    }
  }

  if (currentTargetId !== null) {
    const cur = aliveEnemies.find((e) => e.id === currentTargetId);
    if (cur) {
      if (cur.id === best.id) return cur.id;
      const curDist = Math.hypot(cur.x - self.x, cur.z - self.z);
      const bestDist = Math.hypot(best.x - self.x, best.z - self.z);
      const curScore = scoreEnemy(cur);
      const tooFarToChase = curDist > 9.0 && bestDist < curDist - 3.5;
      const muchBetterNoBank =
        self.kepBank === null && curDist > 5.5 && bestScore < curScore * 0.65;
      if (!tooFarToChase && !muchBetterNoBank) {
        return cur.id;
      }
    }
  }

  return best.id;
}

/**
 * Computes training dummy commands (`dummy` or `dummy-pot`).
 * Preserved for `?dummy=pot` and headless tests.
 */
export function computeOpponentCommands(
  world: World,
  actorId: number,
  mode: OpponentPolicyMode = 'dummy'
): Command[] {
  if (world.phase !== 'fighting') {
    return [];
  }
  const fighter = world.fighters.find((f) => f.id === actorId);
  if (!fighter || fighter.state === 'dead' || fighter.hp <= 0) {
    return [];
  }

  if (mode === 'dummy-pot') {
    if (
      fighter.hp <= fighter.maxHp - world.config.hpPotionHeal &&
      fighter.hpPotionCd === 0 &&
      fighter.hpPotions > 0
    ) {
      return [{ actor: actorId, type: 'potion', kind: 'hp' }];
    }
  }

  return [];
}

/**
 * Creates a stateful, seeded deterministic AI opponent controller for `easy` | `normal` | `hard`.
 */
export function createAiController(
  difficulty: AiDifficulty,
  seed: number,
  actorId = 1,
  configOverride?: Partial<AiLevelConfig>
): AiController {
  const baseCfg = AI_DIFFICULTY_CONFIG[difficulty];
  const cfg: AiLevelConfig = configOverride ? { ...baseCfg, ...configOverride } : baseCfg;
  const rng: AiRng = createAiRng(seed, actorId);

  const phongLoiSkill = getSkill('phongLoi')!;
  const normalSkill = getSkill('normal')!;
  const phongLoiTotalBaseDmg = phongLoiSkill.hits.reduce((sum, h) => sum + h.damage, 0);
  const phongLoiFirstHitDmg = phongLoiSkill.hits[0]?.damage ?? 40;
  const phongLoiLastHitTick =
    phongLoiSkill.hits[phongLoiSkill.hits.length - 1]?.tick ?? phongLoiSkill.commitTick;
  const phongLoiReleaseSpanTicks = Math.max(0, phongLoiLastHitTick - phongLoiSkill.commitTick);

  let lastRound = -1;
  let wasFighting = false;
  let actionWaitTicks = 0;

  let prevSelfHp = -1;
  let prevHpPotionCd = 0;
  let potionWaitTicks: number | null = null;
  let releaseDefenseTicksLeft = 0;

  let targetKepCount: number | null = null;
  let intendedKepNextCast = false;

  let trackedCastActive = false;
  let trackedCastSkillId: string | null = null;
  let trackedCastPrevTick = -1;
  let plannedKepMoveTick: number | null = null;
  let plannedNormalCancelTick: number | null = null;
  let castKepAttemptRecorded = false;

  let prevOppCastActive = false;
  let sidestepWaitTicks: number | null = null;
  let sidestepDoneForOppCast = false;
  let sidestepSign = 1;

  let kepAttempts = 0;
  let releaseCasts = 0;
  let normalBaitCasts = 0;
  let sidesteps = 0;

  // --- Simple generic bot used for every character except Thiết Thương (9k) ---
  let simpleWait = 0;
  let simplePlannedKep = false;
  const simpleCharacterCommands = (world: World, me: FighterState): Command[] => {
    if (world.phase !== 'fighting' || me.state === 'dead' || me.hp <= 0) return [];
    const enemies = world.fighters.filter((f) => f.teamId !== me.teamId && f.state !== 'dead' && f.hp > 0);
    if (enemies.length === 0) return [];
    // kẹp: only skills that allow it; try on ~1/3 of casts, 6 ticks before the first hit.
    if (me.cast !== null) {
      const sk = getSkillFor(me, me.cast.skillId);
      if (sk && sk.canKep && !me.cast.committed) {
        if (me.cast.tick === 0) simplePlannedKep = rng.chance(0.35);
        if (simplePlannedKep && me.cast.tick === Math.max(0, sk.commitTick - 6)) {
          simplePlannedKep = false;
          return [{ actor: me.id, type: 'move', x: me.x + 0.05, z: me.z }];
        }
      }
      return [];
    }
    if (simpleWait > 0) {
      simpleWait -= 1;
      return [];
    }
    simpleWait = rng.nextInt(cfg.reactionDelayTicks[0], cfg.reactionDelayTicks[1]);
    let target = enemies.find((e) => e.id === me.targetId) ?? null;
    if (!target) {
      target = enemies.reduce((a, b) =>
        Math.hypot(b.x - me.x, b.z - me.z) < Math.hypot(a.x - me.x, a.z - me.z) ? b : a
      );
    }
    const dist = Math.hypot(target.x - me.x, target.z - me.z);
    const cmds: Command[] = [];
    if (me.targetId !== target.id) cmds.push({ actor: me.id, type: 'target', targetId: target.id, autoAttack: false });
    if (me.state === 'chase' && me.chaseSkillId !== null) return cmds;
    const ready = (id: string | null | undefined): id is string =>
      !!id && (me.cooldowns[id] ?? 0) === 0 && getCharacter(me.characterId).skills.includes(id);
    let pick: string | null = null;
    switch (me.characterId) {
      case 'quyenSu':
        if (me.combo >= 3 && dist <= 5) pick = 'chuong';
        else if (dist > 3.2 && ready('luot')) pick = 'luot';
        else pick = 'quyenLien';
        break;
      case 'ninja':
        pick = ready('baoDoc') && target.poisonTicks === 0 && dist <= 3 ? 'baoDoc' : 'nhatKich';
        break;
      case 'kiemKhach':
        pick = 'kiemPhap';
        break;
      case 'cungThu':
        pick = 'lienTien';
        break;
      case 'daoKhach':
        if (ready('thienMaQuangHuyet') && dist <= 7 && (me.nhietDan >= 2 || dist > 2.2 || me.hp <= 600)) {
          pick = 'thienMaQuangHuyet';
        } else {
          pick = 'daoPhap';
        }
        break;
      default:
        pick = getCharacter(me.characterId).skills.find((id) => ready(id)) ?? null;
    }
    if (pick && ready(pick)) {
      cmds.push({ actor: me.id, type: 'skill', skillId: pick });
    } else if (!me.autoAttack || me.state === 'idle') {
      cmds.push({ actor: me.id, type: 'target', targetId: target.id, autoAttack: true });
    }
    return cmds;
  };

  const sampleReaction = (): number =>
    rng.nextInt(cfg.reactionDelayTicks[0], cfg.reactionDelayTicks[1]);

  const resetRoundState = (obs: AiObservation): void => {
    if (lastRound !== -1 && obs.round !== lastRound) {
      releaseDefenseTicksLeft = 0;
    }
    lastRound = obs.round;
    actionWaitTicks = sampleReaction();
    prevSelfHp = obs.self.hp;
    prevHpPotionCd = obs.self.hpPotionCd;
    potionWaitTicks = null;
    targetKepCount = cfg.targetKepCountRange
      ? rng.nextInt(cfg.targetKepCountRange[0], cfg.targetKepCountRange[1])
      : null;
    intendedKepNextCast = false;
    trackedCastActive = false;
    trackedCastSkillId = null;
    trackedCastPrevTick = -1;
    plannedKepMoveTick = null;
    plannedNormalCancelTick = null;
    castKepAttemptRecorded = false;
    prevOppCastActive = false;
    sidestepWaitTicks = null;
    sidestepDoneForOppCast = false;
    sidestepSign = rng.chance(0.5) ? 1 : -1;
  };

  const shouldReleaseBankNow = (obs: AiObservation): boolean => {
    const bank = obs.self.kepBank;
    if (!bank) return false;
    if (obs.self.mp < cfg.minMpForKep) return true;
    const bankAge = obs.tick - bank.lastKepTick;
    if (bankAge > cfg.releaseExpireGuardSec * obs.tickRate) return true;
    if (cfg.releaseOnLethalWithPotionBuffer) {
      const nextMultiplier = bank.count + 1;
      const estimatedTotalDmg = phongLoiTotalBaseDmg * nextMultiplier;
      const estimatedFirstHitDmg = phongLoiFirstHitDmg * nextMultiplier;
      if (estimatedFirstHitDmg >= obs.opponent.hp) {
        return true;
      }
      const cd = Math.max(1, obs.potionCooldownTicks);
      const maxHealsInSpan = Math.floor(phongLoiReleaseSpanTicks / cd) + 1;
      const oppHealBuffer = maxHealsInSpan * obs.hpPotionHeal;
      if (estimatedTotalDmg >= obs.opponent.hp + oppHealBuffer) {
        return true;
      }
    }
    if (cfg.targetKepCountRange !== null) {
      if (targetKepCount === null) {
        targetKepCount = rng.nextInt(cfg.targetKepCountRange[0], cfg.targetKepCountRange[1]);
      }
      if (bank.count >= targetKepCount) {
        return true;
      }
    }
    return false;
  };

  const canStartKepCast = (obs: AiObservation): boolean => {
    if (!cfg.canKep) return false;
    if (obs.self.mp < cfg.minMpForKep) return false;
    if (shouldReleaseBankNow(obs)) return false;
    return true;
  };

  const evaluatePotion = (obs: AiObservation): Command | null => {
    const { self, opponent } = obs;
    const hpDrop = prevSelfHp >= 0 ? Math.max(0, prevSelfHp - self.hp) : 0;
    const cdJustReady = prevHpPotionCd > 0 && self.hpPotionCd === 0;

    if (
      cfg.instantPotionOnReleaseMult !== null &&
      hpDrop >= phongLoiFirstHitDmg * cfg.instantPotionOnReleaseMult &&
      opponent.cast?.skillId === phongLoiSkill.id &&
      opponent.cast.tick <= phongLoiLastHitTick
    ) {
      releaseDefenseTicksLeft = Math.max(releaseDefenseTicksLeft, 40);
    }

    const inReleaseDefense = releaseDefenseTicksLeft > 0;
    if (releaseDefenseTicksLeft > 0) {
      releaseDefenseTicksLeft -= 1;
    }

    if (self.hpPotions <= 0 || self.hpPotionCd > 0) {
      potionWaitTicks = null;
      return null;
    }

    if (cfg.instantPotionOnReleaseMult !== null && inReleaseDefense && self.hp < self.maxHp) {
      potionWaitTicks = null;
      return { actor: self.id, type: 'potion', kind: 'hp' };
    }

    if (cfg.optimalPotionAtHealDeficit) {
      const needHeal = self.hp <= self.maxHp - obs.hpPotionHeal;
      if (!needHeal) {
        potionWaitTicks = null;
        return null;
      }
      // Instant on big release burst or immediately when potion cooldown expires (dummy-pot optimal)
      if ((cfg.instantPotionOnBigHit && hpDrop >= obs.hpPotionHeal) || cdJustReady) {
        potionWaitTicks = null;
        return { actor: self.id, type: 'potion', kind: 'hp' };
      }
      if (potionWaitTicks === null) {
        potionWaitTicks = sampleReaction();
      } else if (potionWaitTicks > 0) {
        potionWaitTicks -= 1;
      }
      if (potionWaitTicks <= 0) {
        potionWaitTicks = null;
        return { actor: self.id, type: 'potion', kind: 'hp' };
      }
      return null;
    }

    const thresholdFrac = cfg.hpPotionFractionThreshold ?? 0.5;
    if (self.hp >= self.maxHp * thresholdFrac) {
      potionWaitTicks = null;
      return null;
    }

    if (potionWaitTicks === null) {
      const extra = rng.nextInt(cfg.extraPotionDelayTicks[0], cfg.extraPotionDelayTicks[1]);
      potionWaitTicks = sampleReaction() + extra;
    } else if (potionWaitTicks > 0) {
      potionWaitTicks -= 1;
    }
    if (potionWaitTicks <= 0) {
      potionWaitTicks = null;
      return { actor: self.id, type: 'potion', kind: 'hp' };
    }
    return null;
  };

  const pickKepMoveDest = (obs: AiObservation): { x: number; z: number } => {
    if (cfg.movementStyle === 'edge_sidestep') {
      const radius = rng.nextRange(cfg.preferredRange[0], cfg.preferredRange[1]);
      const lateral = (rng.chance(0.5) ? 1 : -1) * rng.nextRange(0.45, 0.95);
      return pickDirectionalPoint(obs, radius, lateral);
    }
    // Normal: close or random step back within skill reach
    const radius = rng.nextRange(1.4, 2.55);
    const angleOff = rng.nextRange(-0.9, 0.9);
    return pickDirectionalPoint(obs, radius, angleOff);
  };

  const pickRepositionDest = (obs: AiObservation, dist: number): { x: number; z: number } => {
    if (cfg.movementStyle === 'close_stroll') {
      const r = rng.nextRange(1.6, 3.2);
      const a = rng.nextRange(-1.4, 1.4);
      return pickDirectionalPoint(obs, r, a);
    }
    if (cfg.movementStyle === 'approach_retreat') {
      const retreat = dist < 2.5 && rng.chance(0.6);
      const r = retreat ? rng.nextRange(2.8, 3.8) : rng.nextRange(1.6, 2.5);
      const a = rng.nextRange(-1.1, 1.1);
      return pickDirectionalPoint(obs, r, a);
    }
    // Hard: maintain edge of phongLoi range [2.55, 2.90]
    const r = rng.nextRange(cfg.preferredRange[0], cfg.preferredRange[1]);
    const a = (rng.chance(0.5) ? 1 : -1) * rng.nextRange(0.28, 0.72);
    return pickDirectionalPoint(obs, r, a);
  };

  const nextCommandsFromObs = (rawObs: AiObservation): Command[] => {
    const anyEnemyAlive = rawObs.enemies.some((e) => e.state !== 'dead' && e.hp > 0);
    if (rawObs.phase !== 'fighting' || rawObs.self.state === 'dead' || !anyEnemyAlive) {
      wasFighting = false;
      return [];
    }

    let obs = rawObs;
    const cmds: Command[] = [];
    if (rawObs.enemies.length > 1) {
      const desiredId = chooseTeamTargetId(rawObs, rawObs.self.targetId);
      if (desiredId !== null) {
        const resolvedOpp = rawObs.enemies.find((e) => e.id === desiredId) ?? rawObs.opponent;
        if (resolvedOpp.id !== rawObs.opponent.id) {
          obs = { ...rawObs, opponent: resolvedOpp };
        }
        if (rawObs.self.targetId !== desiredId) {
          cmds.push({ actor: rawObs.self.id, type: 'target', targetId: desiredId, autoAttack: false });
        }
      }
    }

    if (!wasFighting || obs.round !== lastRound) {
      wasFighting = true;
      resetRoundState(obs);
    }

    const { self, opponent } = obs;

    // 1. Potion decision (never interrupts cast, highest priority after big hits)
    const potCmd = evaluatePotion(obs);
    if (potCmd) {
      cmds.push(potCmd);
    }

    prevSelfHp = self.hp;
    prevHpPotionCd = self.hpPotionCd;

    if (self.kepBank === null && cfg.targetKepCountRange !== null && targetKepCount === null) {
      targetKepCount = rng.nextInt(cfg.targetKepCountRange[0], cfg.targetKepCountRange[1]);
    }
    if (self.kepBank !== null && cfg.targetKepCountRange !== null && targetKepCount === null) {
      targetKepCount = rng.nextInt(cfg.targetKepCountRange[0], cfg.targetKepCountRange[1]);
    }

    // Track opponent cast state for Hard sidestep reaction
    const oppCastActive = opponent.cast !== null;
    if (oppCastActive && !prevOppCastActive) {
      sidestepDoneForOppCast = false;
      sidestepWaitTicks = sampleReaction();
      sidestepSign = rng.chance(0.5) ? 1 : -1;
    } else if (!oppCastActive) {
      sidestepWaitTicks = null;
      sidestepDoneForOppCast = false;
    }
    prevOppCastActive = oppCastActive;

    // 2. Active own cast handling
    if (self.cast !== null) {
      const isNewCast =
        !trackedCastActive ||
        self.cast.skillId !== trackedCastSkillId ||
        self.cast.tick < trackedCastPrevTick;

      if (isNewCast) {
        trackedCastActive = true;
        trackedCastSkillId = self.cast.skillId;
        plannedKepMoveTick = null;
        plannedNormalCancelTick = null;
        castKepAttemptRecorded = false;

        if (self.cast.skillId === phongLoiSkill.id) {
          const canExecuteKep = intendedKepNextCast && self.mp >= phongLoiSkill.mpCost;
          if (canExecuteKep && cfg.canKep) {
            const rawTick = Math.round(
              cfg.kepTargetTick + rng.nextNormal(0, cfg.kepTimingStdDev)
            );
            plannedKepMoveTick = clamp(rawTick, 1, 38);
          } else if (self.kepBank !== null) {
            releaseCasts += 1;
          }
          intendedKepNextCast = false;
        } else if (self.cast.skillId === normalSkill.id && cfg.cancelNormalBait) {
          normalBaitCasts += 1;
          const feint = rng.chance(0.38);
          plannedNormalCancelTick = feint ? rng.nextInt(10, 19) : rng.nextInt(25, 29);
        }
      }
      trackedCastPrevTick = self.cast.tick;

      if (self.cast.skillId === phongLoiSkill.id) {
        if (plannedKepMoveTick !== null && self.cast.tick === plannedKepMoveTick - 1) {
          if (!castKepAttemptRecorded) {
            kepAttempts += 1;
            castKepAttemptRecorded = true;
          }
          const dest = pickKepMoveDest(obs);
          cmds.push({ actor: self.id, type: 'move', x: dest.x, z: dest.z });
          plannedKepMoveTick = null;
          actionWaitTicks = sampleReaction();
          if (cfg.targetKepCountRange !== null && self.kepBank === null) {
            targetKepCount = rng.nextInt(cfg.targetKepCountRange[0], cfg.targetKepCountRange[1]);
          }
          return cmds;
        }
        return cmds;
      }

      if (self.cast.skillId === normalSkill.id && cfg.cancelNormalBait) {
        // React to opponent cast by sidestepping mid-bait, or cancel at planned bait tick / when phongLoi is ready
        let shouldCancelBait =
          plannedNormalCancelTick !== null && self.cast.tick >= plannedNormalCancelTick;

        if (
          !shouldCancelBait &&
          cfg.sidestepOnOpponentCast &&
          oppCastActive &&
          !sidestepDoneForOppCast
        ) {
          if (sidestepWaitTicks !== null && sidestepWaitTicks > 0) {
            sidestepWaitTicks -= 1;
          } else {
            shouldCancelBait = true;
            sidestepDoneForOppCast = true;
            sidesteps += 1;
          }
        }

        if (
          !shouldCancelBait &&
          self.phongLoiCd === 0 &&
          self.mp >= phongLoiSkill.mpCost &&
          self.cast.tick >= 12
        ) {
          shouldCancelBait = true;
        }

        if (shouldCancelBait) {
          const dest = pickDirectionalPoint(
            obs,
            rng.nextRange(cfg.preferredRange[0], cfg.preferredRange[1]),
            sidestepSign * rng.nextRange(0.55, 0.9)
          );
          cmds.push({ actor: self.id, type: 'move', x: dest.x, z: dest.z });
          plannedNormalCancelTick = null;
          actionWaitTicks = Math.max(2, Math.floor(sampleReaction() * 0.5));
          return cmds;
        }
      }

      return cmds;
    }

    // Cast just ended
    if (trackedCastActive) {
      trackedCastActive = false;
      trackedCastSkillId = null;
      trackedCastPrevTick = -1;
      plannedKepMoveTick = null;
      plannedNormalCancelTick = null;
      if (actionWaitTicks <= 0) {
        actionWaitTicks = sampleReaction();
      }
      if (self.kepBank === null && cfg.targetKepCountRange !== null) {
        targetKepCount = rng.nextInt(cfg.targetKepCountRange[0], cfg.targetKepCountRange[1]);
      }
    }

    const dist = Math.hypot(opponent.x - self.x, opponent.z - self.z);

    // Wait while chasing into range for a pending skill command
    if (self.state === 'chase') {
      return cmds;
    }

    // 3. Hard sidestep while neutral & opponent is casting
    if (
      cfg.sidestepOnOpponentCast &&
      oppCastActive &&
      !sidestepDoneForOppCast
    ) {
      if (sidestepWaitTicks !== null && sidestepWaitTicks > 0) {
        sidestepWaitTicks -= 1;
      } else {
        sidestepDoneForOppCast = true;
        sidesteps += 1;
        const radius = rng.nextRange(cfg.preferredRange[0], cfg.preferredRange[1]);
        const dest = pickDirectionalPoint(obs, radius, sidestepSign * rng.nextRange(0.55, 0.95));
        cmds.push({ actor: self.id, type: 'move', x: dest.x, z: dest.z });
        actionWaitTicks = Math.max(4, Math.floor(sampleReaction() * 0.6));
        return cmds;
      }
    }

    // Wait out reaction timer before initiating a new neutral decision
    if (actionWaitTicks > 0) {
      actionWaitTicks -= 1;
      return cmds;
    }

    // 4. Neutral decision making when not locked in a cast
    const hasMpForSkill = self.mp >= phongLoiSkill.mpCost;
    const phongLoiReady = self.phongLoiCd === 0 && hasMpForSkill;
    const wantReleaseNow = shouldReleaseBankNow(obs);

    // Urgent release (lethal, near-expire, or last 1-cast MP): cast phongLoi immediately
    if (wantReleaseNow && hasMpForSkill) {
      if (self.phongLoiCd === 0) {
        intendedKepNextCast = false;
        cmds.push({ actor: self.id, type: 'skill', skillId: phongLoiSkill.id });
        return cmds;
      }
      if (dist > effectiveRange({ characterId: DEFAULT_CHARACTER_ID }, phongLoiSkill) - 0.15) {
        const approach = pickDirectionalPoint(obs, effectiveRange({ characterId: DEFAULT_CHARACTER_ID }, phongLoiSkill) - 0.35, 0);
        cmds.push({ actor: self.id, type: 'move', x: approach.x, z: approach.z });
        actionWaitTicks = Math.min(self.phongLoiCd, sampleReaction());
        return cmds;
      }
      actionWaitTicks = Math.min(self.phongLoiCd, 3);
      return cmds;
    }

    // If holding a kẹp bank and building stacks, prioritize continuing kẹp promptly on Hard
    // (Normal still weaves occasional steps/normals unless bank is nearing expiry).
    const bankUrgent =
      self.kepBank !== null && obs.tick - self.kepBank.lastKepTick >= 5.2 * obs.tickRate;
    if (
      self.kepBank !== null &&
      phongLoiReady &&
      canStartKepCast(obs) &&
      (cfg.normalAttackStyle === 'bait_cancel' || bankUrgent)
    ) {
      intendedKepNextCast = true;
      cmds.push({ actor: self.id, type: 'skill', skillId: phongLoiSkill.id });
      return cmds;
    }

    // If out of range, move toward preferred engagement band
    if (dist > cfg.preferredRange[1] + 0.35) {
      if (
        cfg.normalAttackStyle === 'bait_cancel' &&
        phongLoiReady &&
        self.kepBank !== null
      ) {
        intendedKepNextCast = canStartKepCast(obs);
        cmds.push({ actor: self.id, type: 'skill', skillId: phongLoiSkill.id });
        return cmds;
      }
      const targetDist = rng.nextRange(cfg.preferredRange[0], cfg.preferredRange[1]);
      const dest = pickDirectionalPoint(obs, targetDist, rng.nextRange(-0.35, 0.35));
      cmds.push({ actor: self.id, type: 'move', x: dest.x, z: dest.z });
      actionWaitTicks = sampleReaction();
      return cmds;
    }

    // Hard spacing check: keep near edge of range if too close when skill on CD
    if (
      cfg.movementStyle === 'edge_sidestep' &&
      dist < cfg.preferredRange[0] - 0.55 &&
      self.phongLoiCd > 8 &&
      rng.chance(0.45)
    ) {
      const dest = pickRepositionDest(obs, dist);
      cmds.push({ actor: self.id, type: 'move', x: dest.x, z: dest.z });
      actionWaitTicks = sampleReaction();
      return cmds;
    }

    // Spread away from stacked teammates before initiating a neutral attack when crowded
    if (
      obs.allies.length > 0 &&
      !wantReleaseNow &&
      minDistanceToAliveAllies(self.x, self.z, obs.allies) < 1.35 &&
      self.state !== 'move'
    ) {
      const spreadRadius = rng.nextRange(cfg.preferredRange[0], cfg.preferredRange[1]);
      const spreadAngle = (self.id % 2 === 0 ? 1 : -1) * rng.nextRange(0.75, 1.35);
      const dest = pickDirectionalPoint(obs, spreadRadius, spreadAngle);
      cmds.push({ actor: self.id, type: 'move', x: dest.x, z: dest.z });
      actionWaitTicks = Math.max(4, Math.floor(sampleReaction() * 0.6));
      return cmds;
    }

    // Easy ignores MP calculations ("không tính"): can occasionally press skill even if < 20 MP once in a while
    if (difficulty === 'easy' && self.mp < phongLoiSkill.mpCost && self.phongLoiCd === 0 && rng.chance(0.2)) {
      intendedKepNextCast = false;
      cmds.push({ actor: self.id, type: 'skill', skillId: phongLoiSkill.id });
      actionWaitTicks = sampleReaction();
      return cmds;
    }

    // Ready to cast phongLoi from neutral
    if (phongLoiReady) {
      if (rng.chance(cfg.repositionChance)) {
        const dest = pickRepositionDest(obs, dist);
        cmds.push({ actor: self.id, type: 'move', x: dest.x, z: dest.z });
        actionWaitTicks = sampleReaction();
        return cmds;
      }
      const weaveNormal =
        cfg.normalAttackStyle === 'frequent'
          ? rng.chance(cfg.normalAttackRatio)
          : cfg.normalAttackStyle === 'mixed'
            ? rng.chance(cfg.normalAttackRatio)
            : self.kepBank === null && rng.chance(0.28);

      if (weaveNormal) {
        cmds.push({ actor: self.id, type: 'skill', skillId: normalSkill.id });
        actionWaitTicks = sampleReaction();
        return cmds;
      }

      intendedKepNextCast = canStartKepCast(obs);
      cmds.push({ actor: self.id, type: 'skill', skillId: phongLoiSkill.id });
      return cmds;
    }

    // phongLoi on cooldown or low MP: use normal attacks / bait / spacing
    if (hasMpForSkill === false || self.phongLoiCd > 10) {
      if (rng.chance(cfg.normalAttackRatio)) {
        cmds.push({ actor: self.id, type: 'skill', skillId: normalSkill.id });
        actionWaitTicks = sampleReaction();
        return cmds;
      }
      if (rng.chance(cfg.repositionChance)) {
        const dest = pickRepositionDest(obs, dist);
        cmds.push({ actor: self.id, type: 'move', x: dest.x, z: dest.z });
        actionWaitTicks = sampleReaction();
        return cmds;
      }
    }

    actionWaitTicks = Math.max(2, Math.min(sampleReaction(), self.phongLoiCd || sampleReaction()));
    return cmds;
  };

  return {
    difficulty,
    actorId,
    observeEvents(events: readonly SimEvent[]): void {
      for (const ev of events) {
        if (ev.type === 'roundStart') {
          releaseDefenseTicksLeft = 0;
        } else if (
          ev.type === 'hit' &&
          ev.targetId === actorId &&
          !ev.evaded &&
          cfg.instantPotionOnReleaseMult !== null &&
          ev.multiplier >= cfg.instantPotionOnReleaseMult
        ) {
          releaseDefenseTicksLeft = 40;
        }
      }
    },
    nextCommands(world: World): Command[] {
      const me = world.fighters.find((f) => f.id === actorId);
      if (me && me.characterId !== DEFAULT_CHARACTER_ID) return simpleCharacterCommands(world, me);
      const obs = extractAiObservation(world, actorId);
      if (!obs) return [];
      return nextCommandsFromObs(obs);
    },
    nextCommandsFromObs,
    getMetrics(): AiDecisionMetrics {
      return {
        kepAttempts,
        releaseCasts,
        normalBaitCasts,
        sidesteps,
      };
    },
  };
}
