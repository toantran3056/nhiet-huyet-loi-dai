import { hypot2 } from '../sim/hypot';
import { DEFAULT_CHARACTER_ID, effectiveRange, getCharacter } from '../sim/characters';
import { NGU_TINH_RADIUS } from '../sim/procs';
import {
  BACH_PHONG_F1_BASE_DAMAGE,
  BACH_PHONG_F1_SKILL,
  BACH_PHONG_F2_SELF_THRESHOLD,
  BACH_PHONG_F2_SKILL,
  BAO_DOC_SKILL,
  CHUONG_SKILL,
  CUONG_KHI_SKILL,
  DAO_PHAP_SKILL,
  GIAI_DOC_RADIUS,
  giaiDocRadiusOf,
  GIAI_DOC_SKILL,
  KIEM_PHAP_SKILL,
  LIEN_TIEN_SKILL,
  LUOT_NINJA_SKILL,
  LUOT_SKILL,
  NHAT_KICH_SKILL,
  QUYEN_LIEN_SKILL,
  SUY_NHUOC_RADIUS,
  suyNhuocRadiusOf,
  SUY_NHUOC_SKILL,
  TANG_HINH_SKILL,
  THAN_CHUONG_BASE_DAMAGE,
  THAN_CHUONG_SKILL,
  THIEN_MA_QUANG_HUYET_SKILL,
  getSkill,
  getSkillFor,
  kepWindowOf,
  skillBaseTotal,
} from '../sim/skills';
const BAO_DOC_AI_RADIUS = (BAO_DOC_SKILL.effect as { readonly radius: number }).radius;
import { isActorVisibleToTeam } from '../sim/tamLo/vision';
import type {
  ArenaObstacle,
  BalanceId,
  Command,
  FighterPhaseState,
  FighterState,
  MatchPhase,
  SimEvent,
  SimMatchMode,
  TeamId,
  World,
} from '../sim/types';
import { AI_DIFFICULTY_CONFIG, type AiLevelConfig } from './aiConfig';
import {
  CHARACTER_PLAYBOOKS,
  estimateChuongDamage,
  estimateThienMaDamage,
  getCharacterPlaybook,
  getOpponentProfile,
  isHeavyWindupSkill,
} from './aiKnowledge';
import { createAiRng, type AiRng } from './aiRng';
import {
  TEAM_RECALC_TICKS,
  TEAM_TOO_FAR_DIST,
  clampSafeArenaPoint,
  clampSafeTlcPoint,
  findBestBaoDocSpot,
  findBestClusterEngagementPoint,
  planTeamTargets,
  scoreTeamEnemy,
  type TeamTargetPlan,
} from './aiTeam';
import {
  TLC_ALLY_SEPARATION_RADIUS,
  createTlcAiBrain,
  createTlcBotPersonality,
  type TlcBotPersonality,
} from './aiTlc';
import { createTamLoAiBrain, type ManagedCombatPolicy, type TamLoAiBrain } from './aiTamLo';
import type { AiDifficulty } from './flow';

export {
  CHARACTER_PLAYBOOKS,
  getCharacterPlaybook,
  getOpponentProfile,
  type CharacterPlaybook,
  type OpponentProfile,
} from './aiKnowledge';
export {
  findBestBaoDocSpot,
  planTeamTargets,
  scoreTeamEnemy,
  type BaoDocSpot,
  type EnemyPriorityEval,
  type TeamTargetPlan,
} from './aiTeam';

export type OpponentPolicyMode = 'dummy' | 'dummy-pot';

export interface AiSelfView {
  readonly id: number;
  readonly teamId: TeamId;
  readonly characterId?: string;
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
  readonly cooldowns?: Readonly<Record<string, number>>;
  readonly hpPotions: number;
  readonly mpPotions: number;
  readonly hpPotionCd: number;
  readonly mpPotionCd: number;
  readonly combo?: number;
  readonly comboTicks?: number;
  readonly nhietDan?: number;
  readonly poisonTicks?: number;
  readonly rootTicks?: number;
  readonly suyNhuocTicks?: number;
  readonly storedBonus?: number;
  readonly storedBonusTicks?: number;
  readonly dodgeBuff?: number;
  readonly tocKichTargetId?: number | null;
  readonly tocKichElapsedTicks?: number;
  readonly tocKichGapTicks?: number;
  readonly tocKichActive?: boolean;
  /** 90a Ninja Độc tán pellet count (0..5). */
  readonly docTan?: number;
  /** 90a Ninja F4 Tàng Hình remaining ticks. */
  readonly tangHinhTicks?: number;
  /** 93b Visible own level (used for minLevel gates like Tam Lộ Đao Khách F2 / Thương Khách F2). */
  readonly level?: number;
  /** 93b Visible own Nộ remaining ticks (Ninja gains Tốc Kích vs all targets during Nộ). */
  readonly rageTicks?: number;
  /** 93b Visible own Cuồng Khí state. */
  readonly cuongKhiTicks?: number;
  readonly cuongKhiAmount?: number;
  /** 93b Visible own Kim Long Quyển state. */
  readonly longQuyenTicks?: number;
}

export interface AiAllyView {
  readonly id: number;
  readonly teamId: TeamId;
  readonly characterId?: string;
  readonly x: number;
  readonly z: number;
  readonly facing: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly state: FighterPhaseState;
  readonly combo?: number;
  readonly isPoisoned?: boolean;
  readonly isRooted?: boolean;
  readonly isSuyNhuoc?: boolean;
}

export interface AiOpponentView {
  readonly id: number;
  readonly teamId: TeamId;
  /** 16r: set to 'v2' in a "Mới" match so the AI reads the matching passive profile (absent = v1). */
  readonly balance?: BalanceId;
  /** 16r v2: visible Khiên Khí of the opponent. */
  readonly shield?: number;
  readonly characterId?: string;
  readonly x: number;
  readonly z: number;
  readonly facing: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly mp: number;
  readonly maxMp: number;
  readonly state: FighterPhaseState;
  readonly combo?: number;
  readonly isPoisoned?: boolean;
  readonly isRooted?: boolean;
  /** 93b Visible enemy level and active buff/shield states. */
  readonly level?: number;
  readonly rageTicks?: number;
  readonly cuongKhiTicks?: number;
  readonly cuongKhiAmount?: number;
  readonly longQuyenTicks?: number;
  readonly barrierAmount?: number;
  readonly phuShield?: number;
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
  readonly mode?: SimMatchMode;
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
  /** 29: the Tam Lộ brain driving this controller (tests / debug read its decision layer). */
  getTamLoBrain?(): TamLoAiBrain;
}

/**
 * Extracts strictly player-visible state for the AI actor:
 * - positions, character types, HP/MP, visible buffs/statuses (combo, poison, root)
 * - opponent phase state & visible cast/anim tick (never cast.procs or cast.variant)
 * - own potion counts/CD, own skill CDs, own kẹp bank, own combo/Nhiệt đan/storedBonus
 * Never reads opponent kepBank, sim rngState, pendingHits, or future commands.
 */
export function extractAiObservation(world: World, actorId: number): AiObservation | null {
  const self = world.fighters.find((f) => f.id === actorId);
  if (!self) {
    return null;
  }

  const allies: AiAllyView[] = [];
  const enemies: AiOpponentView[] = [];

  const isTlc = world.config.mode === 'theLucChien' || world.config.mode === 'tamLo';
  for (const f of world.fighters) {
    if (f.id === self.id) continue;
    if (f.teamId === self.teamId) {
      allies.push({
        id: f.id,
        teamId: f.teamId,
        characterId: f.characterId,
        x: f.x,
        z: f.z,
        facing: f.facing,
        hp: f.hp,
        maxHp: f.maxHp,
        state: f.state,
        combo: f.combo,
        isPoisoned: f.poisonTicks > 0,
        isRooted: f.rootTicks > 0,
        isSuyNhuoc: f.suyNhuocTicks > 0,
      });
    } else {
      if (isTlc && f.state === 'respawnHidden') continue;
      if (!isActorVisibleToTeam(world, f, self.teamId)) continue;
      enemies.push({
        id: f.id,
        teamId: f.teamId,
        ...(world.config.balance === 'v2' ? { balance: 'v2' as const, shield: f.shield } : {}),
        characterId: f.characterId,
        x: f.x,
        z: f.z,
        facing: f.facing,
        hp: f.hp,
        maxHp: f.maxHp,
        mp: f.mp,
        maxMp: f.maxMp,
        state: f.state,
        combo: f.combo,
        isPoisoned: f.poisonTicks > 0,
        isRooted: f.rootTicks > 0,
        level: f.level,
        rageTicks: f.rageTicks,
        cuongKhiTicks: f.cuongKhiTicks,
        cuongKhiAmount: f.cuongKhiAmount,
        longQuyenTicks: f.longQuyenTicks,
        barrierAmount: f.subSkills?.barrierAmount ?? 0,
        phuShield: f.inv.phuShield,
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
      ? enemies.find((e) => e.id === self.targetId && e.state !== 'dead' && e.state !== 'respawnHidden' && e.hp > 0)
      : undefined;
  if (!opponent) {
    let bestDist = Infinity;
    for (const e of enemies) {
      if (e.state === 'dead' || e.state === 'respawnHidden' || e.hp <= 0) continue;
      const d = hypot2(e.x - self.x, e.z - self.z);
      if (d < bestDist) {
        bestDist = d;
        opponent = e;
      }
    }
  }
  if (!opponent) {
    opponent = enemies[0]!;
  }

  const ownCooldowns: Record<string, number> = {};
  for (const key of Object.keys(self.cooldowns)) {
    const val = self.cooldowns[key];
    if (val !== undefined) ownCooldowns[key] = val;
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
    mode: world.config.mode,
    self: {
      id: self.id,
      teamId: self.teamId,
      characterId: self.characterId,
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
      cooldowns: ownCooldowns,
      hpPotions: self.hpPotions,
      mpPotions: self.mpPotions,
      hpPotionCd: self.hpPotionCd,
      mpPotionCd: self.mpPotionCd,
      combo: self.combo,
      comboTicks: self.comboTicks,
      nhietDan: self.nhietDan,
      poisonTicks: self.poisonTicks,
      rootTicks: self.rootTicks,
      suyNhuocTicks: self.suyNhuocTicks,
      storedBonus: self.storedBonus,
      storedBonusTicks: self.storedBonusTicks,
      dodgeBuff: self.dodgeBuff,
      tocKichTargetId: self.tocKichTargetId,
      tocKichElapsedTicks: self.tocKichElapsedTicks,
      tocKichGapTicks: self.tocKichGapTicks,
      tocKichActive: self.tocKichActive,
      docTan: self.docTan,
      tangHinhTicks: self.tangHinhTicks,
      level: self.level,
      rageTicks: self.rageTicks,
      cuongKhiTicks: self.cuongKhiTicks,
      cuongKhiAmount: self.cuongKhiAmount,
      longQuyenTicks: self.longQuyenTicks,
    },
    opponent,
    allies,
    enemies,
  };
}

function clamp(val: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, val));
}

const ALLY_SPREAD_OFFSETS: readonly number[] = [0, 0.55, -0.55, 1.1, -1.1, 1.65, -1.65, 2.25, -2.25];

type PointClampFn = (x: number, z: number) => { x: number; z: number };

interface CombatExecOpts {
  readonly skipTargetSelection?: boolean;
  readonly clampPoint?: PointClampFn;
  readonly maxBaoDocNeighbors?: number;
  readonly tlcPersonality?: TlcBotPersonality;
  readonly managedCombat?: ManagedCombatPolicy;
}

const MANAGED_GAP_CLOSER_SET: ReadonlySet<string> = new Set([
  LUOT_SKILL.id,
  LUOT_NINJA_SKILL.id,
  THIEN_MA_QUANG_HUYET_SKILL.id,
]);

function hasAnyAliveEnemy(enemies: readonly AiOpponentView[]): boolean {
  for (let i = 0; i < enemies.length; i += 1) {
    const e = enemies[i]!;
    if (e.state !== 'dead' && e.state !== 'respawnHidden' && e.hp > 0) return true;
  }
  return false;
}

function countAliveEnemies(enemies: readonly AiOpponentView[]): number {
  let count = 0;
  for (let i = 0; i < enemies.length; i += 1) {
    const e = enemies[i]!;
    if (e.state !== 'dead' && e.state !== 'respawnHidden' && e.hp > 0) count += 1;
  }
  return count;
}

function minDistanceToAliveAllies(
  px: number,
  pz: number,
  allies: readonly AiAllyView[]
): number {
  let minD = Infinity;
  for (const ally of allies) {
    if (ally.state === 'dead' || ally.state === 'respawnHidden' || ally.hp <= 0) continue;
    const d = hypot2(px - ally.x, pz - ally.z);
    if (d < minD) minD = d;
  }
  return minD;
}

function pickDirectionalPoint(
  obs: AiObservation,
  desiredRadius: number,
  angleOffsetRad: number,
  clampPoint?: PointClampFn
): { x: number; z: number } {
  const { self, opponent, allies } = obs;
  const clampFn =
    clampPoint ?? ((x: number, z: number) => clampSafeArenaPoint(x, z, obs.arenaHalfSize, obs.obstacles));
  const dx = self.x - opponent.x;
  const dz = self.z - opponent.z;
  const d = hypot2(dx, dz);
  const baseAngle = d > 1e-4 ? Math.atan2(dz, dx) : self.facing + Math.PI;
  const ang = baseAngle + angleOffsetRad;

  if (allies.length === 0) {
    return clampFn(
      opponent.x + Math.cos(ang) * desiredRadius,
      opponent.z + Math.sin(ang) * desiredRadius
    );
  }

  let bestPoint = clampFn(
    opponent.x + Math.cos(ang) * desiredRadius,
    opponent.z + Math.sin(ang) * desiredRadius
  );
  let bestScore = -Infinity;
  const biasSign = self.id % 2 === 0 ? 1 : -1;

  for (const rawOff of ALLY_SPREAD_OFFSETS) {
    const off = rawOff * biasSign;
    const candAng = ang + off;
    const pt = clampFn(
      opponent.x + Math.cos(candAng) * desiredRadius,
      opponent.z + Math.sin(candAng) * desiredRadius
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

function pickFlankBehindPoint(
  obs: AiObservation,
  desiredRadius: number,
  angleJitterRad: number,
  clampPoint?: PointClampFn
): { x: number; z: number } {
  const { opponent, allies, self } = obs;
  const clampFn =
    clampPoint ?? ((x: number, z: number) => clampSafeArenaPoint(x, z, obs.arenaHalfSize, obs.obstacles));
  // In `sim/entity.ts` facingToward uses atan2(dx, dz), so forward is (sin(facing), cos(facing)).
  // Behind opponent is (-sin(facing), -cos(facing)).
  const behindX = -Math.sin(opponent.facing);
  const behindZ = -Math.cos(opponent.facing);
  const behindAng = Math.atan2(behindZ, behindX);
  const candAngs = [0, 0.45, -0.45, 0.9, -0.9, 1.4, -1.4];
  const bias = self.id % 2 === 0 ? 1 : -1;

  let bestPt = clampFn(
    opponent.x + Math.cos(behindAng + angleJitterRad) * desiredRadius,
    opponent.z + Math.sin(behindAng + angleJitterRad) * desiredRadius
  );
  let bestScore = -Infinity;

  for (const off of candAngs) {
    const a = behindAng + angleJitterRad * 0.35 + off * bias;
    const pt = clampFn(
      opponent.x + Math.cos(a) * desiredRadius,
      opponent.z + Math.sin(a) * desiredRadius
    );
    const minAllyD = allies.length > 0 ? Math.min(minDistanceToAliveAllies(pt.x, pt.z, allies), 2.2) : 2.2;
    const score = minAllyD * 2.5 - Math.abs(off) * 0.6;
    if (score > bestScore) {
      bestScore = score;
      bestPt = pt;
    }
  }
  return bestPt;
}

function pickKiteDestination(
  obs: AiObservation,
  target: AiOpponentView,
  desiredRange: number,
  maxAllowedTargetDist: number,
  clampPoint?: PointClampFn
): { x: number; z: number } {
  const { self, enemies, allies } = obs;
  const clampFn =
    clampPoint ?? ((x: number, z: number) => clampSafeArenaPoint(x, z, obs.arenaHalfSize, obs.obstacles));
  let repulseX = 0;
  let repulseZ = 0;
  for (const e of enemies) {
    if (e.state === 'dead' || e.state === 'respawnHidden' || e.hp <= 0) continue;
    const dx = self.x - e.x;
    const dz = self.z - e.z;
    const d = hypot2(dx, dz);
    if (d < 8.5) {
      const w = 1 / Math.max(0.5, d * d);
      if (d > 1e-4) {
        repulseX += (dx / d) * w;
        repulseZ += (dz / d) * w;
      }
    }
  }

  const baseAng =
    hypot2(repulseX, repulseZ) > 1e-4
      ? Math.atan2(repulseZ, repulseX)
      : Math.atan2(self.z - target.z, self.x - target.x);

  const offsets = [0, 0.45, -0.45, 0.9, -0.9, 1.35, -1.35, 1.85, -1.85];
  let bestPt = clampFn(
    target.x + Math.cos(baseAng) * desiredRange,
    target.z + Math.sin(baseAng) * desiredRange
  );
  let bestScore = -Infinity;

  for (const off of offsets) {
    const a = baseAng + off;
    const pt = clampFn(
      target.x + Math.cos(a) * desiredRange,
      target.z + Math.sin(a) * desiredRange
    );
    const dToTarget = hypot2(pt.x - target.x, pt.z - target.z);
    if (dToTarget > maxAllowedTargetDist) continue;

    let minEnemyD = Infinity;
    for (const e of enemies) {
      if (e.state === 'dead' || e.state === 'respawnHidden' || e.hp <= 0) continue;
      const d = hypot2(pt.x - e.x, pt.z - e.z);
      if (d < minEnemyD) minEnemyD = d;
    }
    const minAllyD = allies.length > 0 ? Math.min(minDistanceToAliveAllies(pt.x, pt.z, allies), 2.0) : 2.0;
    const score = minEnemyD * 3.0 + minAllyD * 0.9 - Math.abs(off) * 0.4;
    if (score > bestScore) {
      bestScore = score;
      bestPt = pt;
    }
  }

  return bestPt;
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
      const bankDist = hypot2(bankTarget.x - self.x, bankTarget.z - self.z);
      if (bankDist <= 11.5) {
        return bankTarget.id;
      }
    }
  }

  const scoreEnemy = (e: AiOpponentView): number => {
    const dist = hypot2(e.x - self.x, e.z - self.z);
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
      const curDist = hypot2(cur.x - self.x, cur.z - self.z);
      const bestDist = hypot2(best.x - self.x, best.z - self.z);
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
  if (!fighter || fighter.state === 'dead' || fighter.state === 'respawnHidden' || fighter.hp <= 0) {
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

  // Hard AI team-coordination & single-target stability state
  let cachedTeamPlan: TeamTargetPlan | null = null;
  let duoFocusTargetId: number | null = null;
  let duoFocusTick = -TEAM_RECALC_TICKS;
  let lastTlcCombatSepTick = -100;
  let tlcRepositionedSinceAttack = false;
  let ninjaStealthPurpose: 'retreat' | 'engage' | null = null;

  let kepAttempts = 0;
  let releaseCasts = 0;
  let normalBaitCasts = 0;
  let sidesteps = 0;

  // --- Simple generic bot used ONLY for easy/normal non-Thiết-Thương characters ---
  let simpleWait = 0;
  let simplePlannedKep = false;
  const chooseSimpleSkillForCharacter = (
    me: {
      readonly characterId?: string;
      readonly cooldowns?: Readonly<Record<string, number>>;
      readonly combo?: number;
      readonly nhietDan?: number;
      readonly docTan?: number;
      readonly hp: number;
      readonly level?: number;
    },
    dist: number,
    targetPoisoned: boolean,
    daiPhuCtx?: { readonly enemiesIn4m: number; readonly allyDebuffedIn4m: boolean }
  ): { pick: string | null; ready: (id: string | null | undefined) => id is string } => {
    const charId = me.characterId ?? DEFAULT_CHARACTER_ID;
    const ready = (id: string | null | undefined): id is string => {
      if (!id || ((me.cooldowns && me.cooldowns[id]) ?? 0) !== 0 || !getCharacter(charId).skills.includes(id)) return false;
      const minLv = getSkill(id, 'tamLo')?.minLevel;
      return minLv === undefined || (me.level ?? 1) >= minLv;
    };
    let pick: string | null = null;
    switch (charId) {
      case 'quyenSu':
        if ((me.combo ?? 0) >= 3 && dist <= 5) pick = 'chuong';
        else if (dist > 3.2 && ready('luot')) pick = 'luot';
        else pick = 'quyenLien';
        break;
      case 'ninja':
        pick = ready('baoDoc') && (me.docTan ?? 0) >= 1 && !targetPoisoned && dist <= 3 ? 'baoDoc' : 'nhatKich';
        break;
      case 'kiemKhach':
        pick = 'kiemPhap';
        break;
      case 'cungThu':
        pick = 'lienTien';
        break;
      case 'daoKhach':
        if (ready('thienMaQuangHuyet') && dist <= 7 && ((me.nhietDan ?? 0) >= 2 || dist > 2.2 || me.hp <= 600)) {
          pick = 'thienMaQuangHuyet';
        } else {
          pick = 'daoPhap';
        }
        break;
      case 'bachPhong':
        // F2 pays 400 HP (only above 450) for +350 net damage; keep F1 (free) once HP is low.
        pick = me.hp >= 600 && ready('bachPhongF2') ? 'bachPhongF2' : 'bachPhongF1';
        break;
      case 'daiPhu':
        if (ready('giaiDoc') && (daiPhuCtx?.allyDebuffedIn4m ?? false)) {
          pick = 'giaiDoc';
        } else if (
          ready('suyNhuoc') &&
          (daiPhuCtx?.enemiesIn4m ?? (dist <= SUY_NHUOC_RADIUS ? 1 : 0)) >= 1
        ) {
          pick = 'suyNhuoc';
        } else {
          pick = 'thanChuong';
        }
        break;
      default:
        pick = getCharacter(charId).skills.find((id) => ready(id)) ?? null;
    }
    return { pick, ready };
  };

  const simpleCharacterCommands = (world: World, me: FighterState): Command[] => {
    if (world.phase !== 'fighting' || me.state === 'dead' || me.state === 'respawnHidden' || me.hp <= 0) return [];
    const enemies = world.fighters.filter(
      (f) =>
        f.teamId !== me.teamId &&
        f.state !== 'dead' &&
        f.state !== 'respawnHidden' &&
        f.hp > 0 &&
        isActorVisibleToTeam(world, f, me.teamId)
    );
    if (enemies.length === 0) return [];
    if (difficulty === 'normal' && me.characterId === 'ninja') {
      const stealthAct = evalNinjaStealthCommands(
        {
          id: me.id,
          teamId: me.teamId,
          characterId: me.characterId,
          x: me.x,
          z: me.z,
          facing: me.facing,
          hp: me.hp,
          maxHp: me.maxHp,
          mp: me.mp,
          maxMp: me.maxMp,
          state: me.state,
          targetId: me.targetId,
          cast: me.cast ? { skillId: me.cast.skillId, targetId: me.cast.targetId, tick: me.cast.tick, committed: me.cast.committed } : null,
          kepBank: me.kepBank,
          phongLoiCd: 0,
          cooldowns: me.cooldowns,
          hpPotions: me.hpPotions,
          mpPotions: me.mpPotions,
          hpPotionCd: me.hpPotionCd,
          mpPotionCd: me.mpPotionCd,
          rootTicks: me.rootTicks,
          docTan: me.docTan,
          tangHinhTicks: me.tangHinhTicks,
        },
        enemies.map((e) => ({ id: e.id, x: e.x, z: e.z, hp: e.hp, state: e.state })),
        enemies.reduce((a, b) => (hypot2(b.x - me.x, b.z - me.z) < hypot2(a.x - me.x, a.z - me.z) ? b : a)),
        world.config.arenaHalfSize,
        world.config.obstacles,
        undefined
      );
      if (stealthAct !== null) return stealthAct;
    }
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
        hypot2(b.x - me.x, b.z - me.z) < hypot2(a.x - me.x, a.z - me.z) ? b : a
      );
    }
    const dist = hypot2(target.x - me.x, target.z - me.z);
    const cmds: Command[] = [];
    const daiPhuCtx =
      me.characterId === 'daiPhu'
        ? {
            enemiesIn4m: enemies.filter((e) => hypot2(e.x - me.x, e.z - me.z) <= suyNhuocRadiusOf(world.config.mode)).length,
            allyDebuffedIn4m: world.fighters.some(
              (f) =>
                f.teamId === me.teamId &&
                f.state !== 'dead' &&
                f.state !== 'respawnHidden' &&
                f.hp > 0 &&
                (f.poisonTicks > 0 || f.rootTicks > 0 || f.suyNhuocTicks > 0) &&
                (f.id === me.id || hypot2(f.x - me.x, f.z - me.z) <= giaiDocRadiusOf(world.config.mode))
            ),
          }
        : undefined;
    if (me.targetId !== target.id) cmds.push({ actor: me.id, type: 'target', targetId: target.id, autoAttack: false });
    if (me.state === 'chase' && me.chaseSkillId !== null) return cmds;
    const { pick, ready } = chooseSimpleSkillForCharacter(me, dist, target.poisonTicks > 0, daiPhuCtx);
    if (pick && ready(pick)) {
      cmds.push({ actor: me.id, type: 'skill', skillId: pick });
    } else if (!me.autoAttack || me.state === 'idle') {
      cmds.push({ actor: me.id, type: 'target', targetId: target.id, autoAttack: true });
    }
    return cmds;
  };

  const sampleReaction = (): number =>
    rng.nextInt(cfg.reactionDelayTicks[0], cfg.reactionDelayTicks[1]);

  const resetRoundState = (obs: AiObservation, tlcPersonality?: TlcBotPersonality): void => {
    if (lastRound !== -1 && obs.round !== lastRound) {
      releaseDefenseTicksLeft = 0;
    }
    lastRound = obs.round;
    const baseWait = sampleReaction();
    actionWaitTicks = tlcPersonality
      ? Math.min(20, baseWait + tlcPersonality.reactionDelayOffset)
      : baseWait;
    lastTlcCombatSepTick = -100;
    tlcRepositionedSinceAttack = false;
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
    cachedTeamPlan = null;
    duoFocusTargetId = null;
    duoFocusTick = -TEAM_RECALC_TICKS;
    ninjaStealthPurpose = null;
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
      opponent.cast !== null &&
      (opponent.cast.skillId === phongLoiSkill.id ||
        (difficulty === 'hard' && opponent.cast.skillId !== normalSkill.id))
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

  const pickKepMoveDest = (
    obs: AiObservation,
    clampPoint?: PointClampFn,
    tlcPersonality?: TlcBotPersonality
  ): { x: number; z: number } => {
    const scale = tlcPersonality ? tlcPersonality.preferredRangeScale : 1;
    if (cfg.movementStyle === 'edge_sidestep') {
      const radius = clamp(rng.nextRange(cfg.preferredRange[0], cfg.preferredRange[1]) * scale, 1.35, 3.2);
      const sign = tlcPersonality ? tlcPersonality.flankSign : (rng.chance(0.5) ? 1 : -1);
      const mag = tlcPersonality
        ? clamp(tlcPersonality.flankAngleRad + rng.nextRange(0.1, 0.35), 0.35, 1.05)
        : rng.nextRange(0.45, 0.95);
      return pickDirectionalPoint(obs, radius, sign * mag, clampPoint);
    }
    const radius = clamp(rng.nextRange(1.4, 2.55) * scale, 1.25, 2.8);
    const angleOff = tlcPersonality
      ? tlcPersonality.flankSign * tlcPersonality.flankAngleRad + rng.nextRange(-0.3, 0.3)
      : rng.nextRange(-0.9, 0.9);
    return pickDirectionalPoint(obs, radius, angleOff, clampPoint);
  };

  const pickRepositionDest = (
    obs: AiObservation,
    dist: number,
    clampPoint?: PointClampFn,
    tlcPersonality?: TlcBotPersonality
  ): { x: number; z: number } => {
    const scale = tlcPersonality ? tlcPersonality.preferredRangeScale : 1;
    const flankBias = tlcPersonality ? tlcPersonality.flankSign * tlcPersonality.flankAngleRad : 0;
    if (cfg.movementStyle === 'close_stroll') {
      const r = clamp(rng.nextRange(1.6, 3.2) * scale, 1.3, 3.5);
      const a = tlcPersonality ? flankBias + rng.nextRange(-0.55, 0.55) : rng.nextRange(-1.4, 1.4);
      return pickDirectionalPoint(obs, r, a, clampPoint);
    }
    if (cfg.movementStyle === 'approach_retreat') {
      const retreat = dist < 2.5 && rng.chance(tlcPersonality ? 0.65 - tlcPersonality.boldness * 0.25 : 0.6);
      const r = clamp((retreat ? rng.nextRange(2.8, 3.8) : rng.nextRange(1.6, 2.5)) * scale, 1.3, 4.0);
      const a = tlcPersonality ? flankBias + rng.nextRange(-0.45, 0.45) : rng.nextRange(-1.1, 1.1);
      return pickDirectionalPoint(obs, r, a, clampPoint);
    }
    const r = clamp(rng.nextRange(cfg.preferredRange[0], cfg.preferredRange[1]) * scale, 1.35, 3.4);
    const sign = tlcPersonality ? tlcPersonality.flankSign : (rng.chance(0.5) ? 1 : -1);
    const mag = tlcPersonality
      ? clamp(tlcPersonality.flankAngleRad + rng.nextRange(-0.1, 0.25), 0.22, 0.85)
      : rng.nextRange(0.28, 0.72);
    return pickDirectionalPoint(obs, r, sign * mag, clampPoint);
  };

  // ============================================================================
  // Hard AI Helpers (Character Playbook, Opponent Reading, Team Coordination)
  // ============================================================================

  const getSelfCooldown = (obs: AiObservation, skillId: string): number => {
    if (obs.self.cooldowns) {
      return obs.self.cooldowns[skillId] ?? 0;
    }
    if (skillId === phongLoiSkill.id) return obs.self.phongLoiCd;
    return 0;
  };

  const chooseHardTargetId = (obs: AiObservation): number | null => {
    const aliveEnemies = obs.enemies.filter((e) => e.state !== 'dead' && e.hp > 0);
    if (aliveEnemies.length === 0) return null;
    if (aliveEnemies.length === 1) return aliveEnemies[0]!.id;

    const self = obs.self;
    // Preserve active kẹp bank target unless dead or excessively far
    if (self.kepBank !== null) {
      const bankTarget = aliveEnemies.find((e) => e.id === self.kepBank!.targetId);
      if (bankTarget) {
        const bankDist = hypot2(bankTarget.x - self.x, bankTarget.z - self.z);
        if (bankDist <= 11.5) {
          return bankTarget.id;
        }
      }
    }

    // 14h/93b: Hard AI Ninja preserves its Tốc Kích target unless in Nộ (Nộ enables Tốc Kích on every target freely).
    if (
      (self.characterId ?? DEFAULT_CHARACTER_ID) === 'ninja' &&
      (self.rageTicks ?? 0) <= 0 &&
      self.tocKichTargetId != null &&
      (self.tocKichActive || (self.tocKichElapsedTicks ?? 0) >= 180)
    ) {
      const tkTarget = aliveEnemies.find((e) => e.id === self.tocKichTargetId);
      if (tkTarget) {
        const tkDist = hypot2(tkTarget.x - self.x, tkTarget.z - self.z);
        const luotReady = getSelfCooldown(obs, LUOT_NINJA_SKILL.id) === 0;
        if (tkDist <= (luotReady ? 9.5 : 6.5)) {
          return tkTarget.id;
        }
      }
    }

    // 93b: Ninja in Nộ switches freely to the weakest enemy within reach to maximize continuous F1 hits.
    if ((self.characterId ?? DEFAULT_CHARACTER_ID) === 'ninja' && (self.rageTicks ?? 0) > 0) {
      let bestWeak: AiOpponentView | null = null;
      let bestEffHp = Infinity;
      let bestDist = Infinity;
      for (const e of aliveEnemies) {
        const d = hypot2(e.x - self.x, e.z - self.z);
        const effHp = e.hp + (e.shield ?? 0) + (e.cuongKhiAmount ?? 0) + (e.barrierAmount ?? 0) + (e.phuShield ?? 0);
        const inReach = d <= 3.5;
        const bestInReach = bestWeak !== null && bestDist <= 3.5;
        if (
          bestWeak === null ||
          (inReach && !bestInReach) ||
          (inReach === bestInReach &&
            (effHp < bestEffHp - 1e-6 || (Math.abs(effHp - bestEffHp) <= 1e-6 && d < bestDist)))
        ) {
          bestWeak = e;
          bestEffHp = effHp;
          bestDist = d;
        }
      }
      if (bestWeak !== null) return bestWeak.id;
    }

    // 93b: Prefer targets without active Cuồng Khí virtual HP when another enemy is available.
    const hasNonCuongKhiEnemy = aliveEnemies.some(
      (e) => !((e.cuongKhiTicks ?? 0) > 0 && (e.cuongKhiAmount ?? 0) > 0),
    );
    const targetCandidates = hasNonCuongKhiEnemy
      ? aliveEnemies.filter((e) => !((e.cuongKhiTicks ?? 0) > 0 && (e.cuongKhiAmount ?? 0) > 0))
      : aliveEnemies;

    const aliveAllies = obs.allies.filter((a) => a.state !== 'dead' && a.hp > 0);
    const aliveTeam = [
      {
        id: self.id,
        teamId: self.teamId,
        x: self.x,
        z: self.z,
        hp: self.hp,
        maxHp: self.maxHp,
        state: self.state,
        characterId: self.characterId,
      },
      ...aliveAllies,
    ];

    // Team of >= 3: full coordinated team target assignment with priority a -> b -> c & max 3 per target
    if (aliveTeam.length >= 3) {
      cachedTeamPlan = planTeamTargets(aliveTeam, targetCandidates, cachedTeamPlan, obs.tick, obs.round);
      return cachedTeamPlan.assignments[self.id] ?? cachedTeamPlan.primaryTargetId ?? targetCandidates[0]!.id;
    }

    // 2vN (e.g., 2v2): still follow priority a -> b -> c with 10-tick recalc & hysteresis
    const anyClose = targetCandidates.some(
      (e) => hypot2(e.x - self.x, e.z - self.z) <= TEAM_TOO_FAR_DIST
    );
    if (duoFocusTargetId !== null) {
      const cur = targetCandidates.find((e) => e.id === duoFocusTargetId);
      if (cur && obs.tick - duoFocusTick < TEAM_RECALC_TICKS) {
        const dCur = hypot2(cur.x - self.x, cur.z - self.z);
        if (!anyClose || dCur <= TEAM_TOO_FAR_DIST) {
          return cur.id;
        }
      }
    }

    let bestEnemy = targetCandidates[0]!;
    let bestScore = -Infinity;
    for (const e of targetCandidates) {
      const ev = scoreTeamEnemy(e, aliveTeam, anyClose);
      const sticky = e.id === duoFocusTargetId && (!anyClose || ev.minTeamDist <= TEAM_TOO_FAR_DIST) ? 180 : 0;
      const sc = ev.score + sticky;
      if (sc > bestScore + 1e-6 || (Math.abs(sc - bestScore) <= 1e-6 && e.id < bestEnemy.id)) {
        bestScore = sc;
        bestEnemy = e;
      }
    }
    duoFocusTargetId = bestEnemy.id;
    duoFocusTick = obs.tick;
    return bestEnemy.id;
  };

  const shouldHardReleaseKepBank = (
    obs: AiObservation,
    skillId: string,
    target: AiOpponentView
  ): boolean => {
    const bank = obs.self.kepBank;
    if (!bank) return false;
    const sk = getSkill(skillId);
    if (!sk) return true;
    if (obs.self.mp < sk.mpCost * 2 && sk.mpCost > 0) return true;

    const bankAge = obs.tick - bank.lastKepTick;
    if (bankAge > cfg.releaseExpireGuardSec * obs.tickRate) return true;

    const selfCharId = obs.self.characterId ?? DEFAULT_CHARACTER_ID;
    const oppProfile = getOpponentProfile(target.characterId, target.balance);
    const selfHpFrac = obs.self.hp / Math.max(1, obs.self.maxHp);
    const playbook = getCharacterPlaybook(selfCharId);

    // Avoid dumping a massive kẹp release into Đao khách Phản đòn at low HP unless bank is about to expire
    if (
      oppProfile.hasReflect &&
      selfCharId !== 'kiemKhach' &&
      selfHpFrac < playbook.cautiousVsReflectHpFraction &&
      bank.count >= 2 &&
      bankAge < 5.8 * obs.tickRate
    ) {
      return false;
    }

    const baseTotal = skillBaseTotal(sk, 0) + (target.isPoisoned ? 100 : 0);
    const firstHitDmg = sk.hits[0]?.damage ?? 40;
    const lastHitTick = sk.hits[sk.hits.length - 1]?.tick ?? sk.commitTick;
    const releaseSpanTicks = Math.max(0, lastHitTick - sk.commitTick);

    const nextMultiplier = bank.count + 1;
    // Against dodgers, only count guaranteed carried stacks (`bank.count`) for lethal estimation when bank >= 1
    const reliableMult =
      oppProfile.hasDodge && selfCharId !== 'thietThuong' && bank.count >= 1
        ? bank.count
        : nextMultiplier;

    const estimatedFirstHitDmg = firstHitDmg * reliableMult;
    if (estimatedFirstHitDmg >= target.hp) {
      return true;
    }

    const cd = Math.max(1, obs.potionCooldownTicks);
    const maxHealsInSpan = Math.floor(releaseSpanTicks / cd) + 1;
    const oppHealBuffer = maxHealsInSpan * obs.hpPotionHeal;
    const estimatedTotalDmg = baseTotal * reliableMult;
    if (estimatedTotalDmg >= target.hp + oppHealBuffer) {
      return true;
    }

    // Kiếm khách low HP Hút Máu mode: release rapidly to trigger Hút Máu & keep pressure
    if (selfCharId === 'kiemKhach' && selfHpFrac <= playbook.lowHpAggroFraction) {
      return selfHpFrac <= 0.45 ? bank.count >= 1 : bank.count >= 2;
    }

    // For Thương Khách: keeps default lethal + healBuffer behavior (stacks to >=6 vs 1000 HP)
    if (selfCharId === 'thietThuong') {
      // In team fight, unload >=3 stacks when >=2 additional enemies stand inside 6m Ngũ Tinh splash
      if (obs.enemies.length >= 2 && bank.count >= 3) {
        let clusterCount = 0;
        for (const e of obs.enemies) {
          if (e.id === target.id || e.state === 'dead' || e.hp <= 0) continue;
          if (hypot2(e.x - obs.self.x, e.z - obs.self.z) <= NGU_TINH_RADIUS) {
            clusterCount += 1;
          }
        }
        if (clusterCount >= 2 && target.hp <= 1200) return true;
      }
      return false;
    }

    // Other kẹp characters (Kiếm, Cung, Đao) use character-specific stack caps
    if (targetKepCount === null) {
      targetKepCount = rng.nextInt(playbook.defaultKepStacks[0], playbook.defaultKepStacks[1]);
    }
    const maxStackCap = oppProfile.hasReflect && selfHpFrac < 0.55 ? Math.min(2, targetKepCount) : targetKepCount;
    return bank.count >= maxStackCap;
  };

  const pickHardKepMoveDest = (
    obs: AiObservation,
    clampPoint?: PointClampFn,
    tlcPersonality?: TlcBotPersonality
  ): { x: number; z: number } => {
    const selfCharId = obs.self.characterId ?? DEFAULT_CHARACTER_ID;
    const playbook = getCharacterPlaybook(selfCharId);
    const scale = tlcPersonality ? tlcPersonality.preferredRangeScale : 1;
    const baseRadius = rng.nextRange(playbook.preferredRange[0], playbook.preferredRange[1]);
    const radius =
      playbook.positioningBias === 'kite'
        ? clamp(baseRadius * scale, 7.6, 10.5)
        : clamp(baseRadius * scale, 1.0, playbook.preferredRange[1] + 0.35);

    if (playbook.positioningBias === 'flank_behind') {
      const off = tlcPersonality
        ? tlcPersonality.flankSign * tlcPersonality.flankAngleRad + rng.nextRange(-0.2, 0.2)
        : rng.nextRange(-0.55, 0.55);
      return pickFlankBehindPoint(obs, radius, off, clampPoint);
    }
    if (playbook.positioningBias === 'kite') {
      return pickKiteDestination(obs, obs.opponent, radius, 10.6, clampPoint);
    }
    if (playbook.positioningBias === 'cluster_center' && obs.enemies.length >= 2) {
      return findBestClusterEngagementPoint({
        self: obs.self,
        target: obs.opponent,
        enemies: obs.enemies,
        allies: obs.allies,
        desiredRadius: radius,
        splashRadius: NGU_TINH_RADIUS,
        arenaHalfSize: obs.arenaHalfSize,
        obstacles: obs.obstacles,
        clampPoint,
      });
    }

    const sign = tlcPersonality ? tlcPersonality.flankSign : (rng.chance(0.5) ? 1 : -1);
    const lateral = tlcPersonality
      ? sign * clamp(tlcPersonality.flankAngleRad + rng.nextRange(0.1, 0.35), 0.35, 1.05)
      : sign * rng.nextRange(0.45, 0.95);
    return pickDirectionalPoint(obs, radius, lateral, clampPoint);
  };

  const pickHardRepositionDest = (
    obs: AiObservation,
    dist: number,
    clampPoint?: PointClampFn,
    tlcPersonality?: TlcBotPersonality
  ): { x: number; z: number } => {
    const selfCharId = obs.self.characterId ?? DEFAULT_CHARACTER_ID;
    const playbook = getCharacterPlaybook(selfCharId);
    const scale = tlcPersonality ? tlcPersonality.preferredRangeScale : 1;
    const baseR = rng.nextRange(playbook.preferredRange[0], playbook.preferredRange[1]);
    const r =
      playbook.positioningBias === 'kite'
        ? clamp(baseR * scale, 7.6, 10.5)
        : clamp(baseR * scale, 1.0, playbook.preferredRange[1] + 0.35);

    if (playbook.positioningBias === 'flank_behind') {
      const off = tlcPersonality
        ? tlcPersonality.flankSign * tlcPersonality.flankAngleRad + rng.nextRange(-0.2, 0.2)
        : rng.nextRange(-0.6, 0.6);
      return pickFlankBehindPoint(obs, r, off, clampPoint);
    }
    if (playbook.positioningBias === 'kite') {
      return pickKiteDestination(obs, obs.opponent, r, 10.6, clampPoint);
    }
    if (playbook.positioningBias === 'cluster_center' && obs.enemies.length >= 2) {
      return findBestClusterEngagementPoint({
        self: obs.self,
        target: obs.opponent,
        enemies: obs.enemies,
        allies: obs.allies,
        desiredRadius: r,
        splashRadius: NGU_TINH_RADIUS,
        arenaHalfSize: obs.arenaHalfSize,
        obstacles: obs.obstacles,
        clampPoint,
      });
    }
    if (playbook.positioningBias === 'hit_and_run' && dist < 2.2) {
      const sign = tlcPersonality ? tlcPersonality.flankSign : (rng.chance(0.5) ? 1 : -1);
      const a = tlcPersonality ? sign * clamp(tlcPersonality.flankAngleRad + 0.2, 0.4, 0.9) : sign * 0.65;
      return pickDirectionalPoint(obs, clamp(rng.nextRange(2.3, 3.1) * scale, 2.0, 3.4), a, clampPoint);
    }
    const sign = tlcPersonality ? tlcPersonality.flankSign : (rng.chance(0.5) ? 1 : -1);
    const a = tlcPersonality
      ? sign * clamp(tlcPersonality.flankAngleRad + rng.nextRange(-0.1, 0.25), 0.22, 0.85)
      : sign * rng.nextRange(0.28, 0.72);
    return pickDirectionalPoint(obs, r, a, clampPoint);
  };

  // 90a: Simple deterministic Ninja F4 Tàng Hình policy (hard/normal only; easy never uses it).
  // (a) Retreat when HP < 35% and a visible enemy is within 10m (stay stealthed & don't attack until > 14m or stealth ends).
  // (b) Engage when nearest visible enemy hero is 8..16m away (walk up without revealing skills; attack once in range).
  const evalNinjaStealthCommands = (
    self: AiSelfView,
    enemies: readonly { readonly id: number; readonly x: number; readonly z: number; readonly hp: number; readonly state: FighterPhaseState }[],
    target: { readonly id: number; readonly x: number; readonly z: number },
    arenaHalfSize: number,
    obstacles: readonly ArenaObstacle[],
    clampPoint?: PointClampFn
  ): Command[] | null => {
    if (difficulty === 'easy' || (self.characterId ?? DEFAULT_CHARACTER_ID) !== 'ninja') return null;
    const clampFn = clampPoint ?? ((x: number, z: number) => clampSafeArenaPoint(x, z, arenaHalfSize, obstacles));
    let nearestEnemy: { readonly x: number; readonly z: number } | null = null;
    let nearestDist = Infinity;
    for (let i = 0; i < enemies.length; i += 1) {
      const e = enemies[i]!;
      if (e.state === 'dead' || e.state === 'respawnHidden' || e.hp <= 0) continue;
      const d = hypot2(e.x - self.x, e.z - self.z);
      if (d < nearestDist) {
        nearestDist = d;
        nearestEnemy = e;
      }
    }
    const hpFrac = self.hp / Math.max(1, self.maxHp);
    const thTicks = self.tangHinhTicks ?? 0;

    if (thTicks <= 0) {
      ninjaStealthPurpose = null;
      const thCd = self.cooldowns?.tangHinh ?? 0;
      if (thCd > 0 || (self.rootTicks ?? 0) > 0 || !Number.isFinite(nearestDist)) return null;
      if (self.cast !== null) {
        const activeSk = getSkillFor({ characterId: 'ninja' }, self.cast.skillId);
        if (activeSk?.uninterruptible) return null;
      }
      if (hpFrac < 0.35 && nearestDist <= 10) {
        ninjaStealthPurpose = 'retreat';
        return [{ actor: self.id, type: 'skill', skillId: TANG_HINH_SKILL.id }];
      }
      if (nearestDist >= 8 && nearestDist <= 16) {
        ninjaStealthPurpose = 'engage';
        return [{ actor: self.id, type: 'skill', skillId: TANG_HINH_SKILL.id }];
      }
      return null;
    }

    const retreating =
      ninjaStealthPurpose === 'retreat' ||
      (ninjaStealthPurpose === null && hpFrac < 0.35 && nearestDist <= 14);
    if (retreating && nearestEnemy !== null && nearestDist <= 14) {
      const dx = self.x - nearestEnemy.x;
      const dz = self.z - nearestEnemy.z;
      const d = hypot2(dx, dz) || 1;
      const dest = clampFn(self.x + (dx / d) * 8, self.z + (dz / d) * 8);
      return [{ actor: self.id, type: 'move', x: dest.x, z: dest.z }];
    }
    if (!retreating) {
      const distToTarget = hypot2(target.x - self.x, target.z - self.z);
      if (distToTarget > 1.3) {
        const dest = clampFn(target.x, target.z);
        return [{ actor: self.id, type: 'move', x: dest.x, z: dest.z }];
      }
    }
    return null;
  };

  // 13a: Bạo Độc picks its victims at cast start, so fleeing/holding before commit is pointless.
  const findNearbyBaoDocThreat = (_obs: AiObservation, _radius = 0): AiOpponentView | null => null;

  const hardNextCommandsFromObs = (rawObs: AiObservation, execOpts?: CombatExecOpts): Command[] => {
    const clampPoint = execOpts?.clampPoint;
    const tlcPers = execOpts?.tlcPersonality;
    const managed = execOpts?.managedCombat;
    const anyEnemyAlive = hasAnyAliveEnemy(rawObs.enemies);
    if (
      rawObs.phase !== 'fighting' ||
      rawObs.self.state === 'dead' ||
      rawObs.self.state === 'respawnHidden' ||
      rawObs.self.hp <= 0 ||
      !anyEnemyAlive
    ) {
      wasFighting = false;
      cachedTeamPlan = null;
      return [];
    }

    if (!wasFighting || rawObs.round !== lastRound) {
      wasFighting = true;
      resetRoundState(rawObs, tlcPers);
    }

    let obs = rawObs;
    const cmds: Command[] = [];

    const selfCharId = rawObs.self.characterId ?? DEFAULT_CHARACTER_ID;
    const playbook = getCharacterPlaybook(selfCharId);

    // Check if Ninja wants to align target to an optimal >=2 enemy Bạo Độc cluster spot
    const baoDocReady =
      !managed &&
      selfCharId === 'ninja' &&
      (rawObs.self.docTan ?? 0) >= 1 &&
      rawObs.self.cast === null &&
      getSelfCooldown(rawObs, BAO_DOC_SKILL.id) === 0 &&
      countAliveEnemies(rawObs.enemies) >= 2;
    const baoDocSpot = baoDocReady
      ? findBestBaoDocSpot({
          self: rawObs.self,
          enemies: rawObs.enemies,
          arenaHalfSize: rawObs.arenaHalfSize,
          obstacles: rawObs.obstacles,
          clampPoint,
          maxNearbyNeighbors: execOpts?.maxBaoDocNeighbors,
        })
      : null;
    const useBaoDocClusterTarget =
      baoDocSpot !== null &&
      baoDocSpot.coveredCount >= playbook.baoDocMinClusterInTeam &&
      baoDocSpot.unpoisonedCount >= 1 &&
      baoDocSpot.distFromSelf <= 10.5;

    const preserveTocKich =
      selfCharId === 'ninja' &&
      (rawObs.self.rageTicks ?? 0) <= 0 &&
      rawObs.self.tocKichTargetId != null &&
      (rawObs.self.tocKichActive || (rawObs.self.tocKichElapsedTicks ?? 0) >= 180) &&
      rawObs.enemies.some(
        (e) =>
          e.id === rawObs.self.tocKichTargetId &&
          e.state !== 'dead' &&
          e.hp > 0 &&
          hypot2(e.x - rawObs.self.x, e.z - rawObs.self.z) <= 8.5
      );

    let desiredTargetId: number | null = null;
    if (preserveTocKich && !execOpts?.skipTargetSelection) {
      desiredTargetId = rawObs.self.tocKichTargetId!;
    } else if (useBaoDocClusterTarget && baoDocSpot && !preserveTocKich) {
      desiredTargetId = baoDocSpot.anchorId;
    } else if (execOpts?.skipTargetSelection) {
      desiredTargetId = rawObs.opponent.id;
    } else if (rawObs.enemies.length > 1) {
      desiredTargetId = chooseHardTargetId(rawObs);
    }

    if (desiredTargetId !== null) {
      const resolvedOpp = rawObs.enemies.find((e) => e.id === desiredTargetId) ?? rawObs.opponent;
      if (resolvedOpp.id !== rawObs.opponent.id) {
        obs = { ...rawObs, opponent: resolvedOpp };
      }
      if (rawObs.self.targetId !== desiredTargetId) {
        cmds.push({ actor: rawObs.self.id, type: 'target', targetId: desiredTargetId, autoAttack: false });
      }
    }

    const { self, opponent } = obs;

    // 1. Potion decision (never interrupts cast)
    const potCmd = evaluatePotion(obs);
    if (potCmd) {
      cmds.push(potCmd);
    }
    prevSelfHp = self.hp;
    prevHpPotionCd = self.hpPotionCd;

    // 90a: Ninja F4 Tàng Hình retreat / engage logic (never runs for easy difficulty).
    if (selfCharId === 'ninja') {
      const stealthCmds = evalNinjaStealthCommands(
        self,
        obs.enemies,
        opponent,
        obs.arenaHalfSize,
        obs.obstacles,
        clampPoint
      );
      if (stealthCmds !== null) {
        cmds.push(...stealthCmds);
        return cmds;
      }
    }

    if (targetKepCount === null && playbook.kepSkillId !== null) {
      targetKepCount = rng.nextInt(playbook.defaultKepStacks[0], playbook.defaultKepStacks[1]);
    }

    // Track opponent cast state for sidestep / counterplay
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

    const baoDocThreat = findNearbyBaoDocThreat(obs);

    // 2. Active own cast handling
    if (self.cast !== null) {
      const castSkill = getSkillFor({ characterId: selfCharId }, self.cast.skillId, undefined, undefined, obs.mode);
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

        if (castSkill && castSkill.canKep) {
          const forceImmediate = managed?.preferImmediateRelease?.(obs) === true;
          const canExecuteKep =
            intendedKepNextCast &&
            !forceImmediate &&
            !(managed?.ambushBurstActive && self.kepBank === null) &&
            self.mp >= castSkill.mpCost;
          if (canExecuteKep && cfg.canKep) {
            const winStart = Math.max(0, castSkill.commitTick - kepWindowOf(castSkill, { kepWindowTicks: obs.kepWindowTicks }));
            const winEnd = Math.max(winStart, castSkill.commitTick - 1);
            const rawTick = Math.round(playbook.kepTargetTick + rng.nextNormal(0, cfg.kepTimingStdDev));
            // Keep strictly inside [winStart + 1, winEnd] to avoid accidental whiffs on fast skills like Đao Pháp (commit 26)
            plannedKepMoveTick = clamp(rawTick, Math.min(winEnd, winStart + 1), winEnd);
          } else if (self.kepBank !== null) {
            releaseCasts += 1;
          }
          intendedKepNextCast = false;
        } else if (!managed && self.cast.skillId === normalSkill.id && cfg.cancelNormalBait) {
          normalBaitCasts += 1;
          const commit = castSkill?.commitTick ?? 24;
          const feint = rng.chance(0.38);
          plannedNormalCancelTick =
            commit < 20
              ? (feint ? rng.nextInt(5, 8) : rng.nextInt(commit + 1, commit + 5))
              : (feint ? rng.nextInt(10, 19) : rng.nextInt(25, 29));
        }
      }
      trackedCastPrevTick = self.cast.tick;

      if (managed && !self.cast.committed && castSkill && !castSkill.uninterruptible) {
        let abortMode = managed.shouldAbortCastForSafety(obs);
        // A cast started on purpose as the kẹp release is carried through unless the abort is urgent.
        if (abortMode === 'kite' && !intendedKepNextCast && self.kepBank !== null) abortMode = 'none';
        // 69: Never cancel a non-kẹp skill or a long-cooldown skill (>3s) just to kite/reposition;
        // once a non-kẹp / long-CD skill is past 50% of its wind-up, only let genuine urgent safety abort it.
        const isLongCdSkill = castSkill.cooldown >= 180;
        if (abortMode === 'kite' && (!castSkill.canKep || isLongCdSkill)) {
          abortMode = 'none';
        }
        if (abortMode !== 'none') {
          const winStart = castSkill.canKep
            ? Math.max(0, castSkill.commitTick - kepWindowOf(castSkill, { kepWindowTicks: obs.kepWindowTicks }))
            : 0;
          // 'kite' leaves a kẹp-able cast only inside the kẹp window (banks a stack instead of a whiff);
          // 'urgent' (tower aggro / heavy wind-up about to land) leaves at once.
          const canAbortNow = abortMode === 'urgent' || (castSkill.canKep && self.cast.tick >= winStart);
          if (canAbortNow) {
            if (castSkill.canKep && self.cast.tick >= winStart && !castKepAttemptRecorded) {
              kepAttempts += 1;
              castKepAttemptRecorded = true;
            }
            const safeDest = managed.pickKepMoveDest(obs);
            cmds.push({ actor: self.id, type: 'move', x: safeDest.x, z: safeDest.z });
            plannedKepMoveTick = null;
            actionWaitTicks = 0;
            return cmds;
          }
        }
      }

      if (castSkill && castSkill.canKep && !self.cast.committed) {
        const winStart = Math.max(
          0,
          castSkill.commitTick - kepWindowOf(castSkill, { kepWindowTicks: obs.kepWindowTicks })
        );
        const oppThreatWhileInWindow =
          !managed &&
          plannedKepMoveTick !== null &&
          self.cast.tick >= winStart &&
          (baoDocThreat !== null ||
            (opponent.cast !== null &&
              !opponent.cast.committed &&
              isHeavyWindupSkill(opponent.cast.skillId) &&
              self.cast.tick >= winStart + 2));

        if (
          (plannedKepMoveTick !== null && self.cast.tick === plannedKepMoveTick - 1) ||
          oppThreatWhileInWindow
        ) {
          if (!castKepAttemptRecorded) {
            kepAttempts += 1;
            castKepAttemptRecorded = true;
          }
          let dest: { x: number; z: number };
          if (managed) {
            dest = managed.pickKepMoveDest(obs);
          } else if (baoDocThreat) {
            const dx = self.x - baoDocThreat.x;
            const dz = self.z - baoDocThreat.z;
            const d = hypot2(dx, dz) || 1;
            const bx = baoDocThreat.x + (dx / d) * 2.7;
            const bz = baoDocThreat.z + (dz / d) * 2.7;
            dest = clampPoint
              ? clampPoint(bx, bz)
              : clampSafeArenaPoint(bx, bz, obs.arenaHalfSize, obs.obstacles);
          } else {
            dest = pickHardKepMoveDest(obs, clampPoint, tlcPers);
          }
          cmds.push({ actor: self.id, type: 'move', x: dest.x, z: dest.z });
          plannedKepMoveTick = null;
          actionWaitTicks = managed ? 0 : sampleReaction();
          if (self.kepBank === null && playbook.kepSkillId !== null) {
            targetKepCount = rng.nextInt(playbook.defaultKepStacks[0], playbook.defaultKepStacks[1]);
          }
          return cmds;
        }
        return cmds;
      }

      if (!managed && self.cast.skillId === normalSkill.id && cfg.cancelNormalBait) {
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

        const primarySkillReady =
          playbook.kepSkillId !== null
            ? getSelfCooldown(obs, playbook.kepSkillId) === 0
            : false;
        if (!shouldCancelBait && primarySkillReady && self.cast.tick >= 12) {
          shouldCancelBait = true;
        }

        if (shouldCancelBait) {
          const dest = pickHardRepositionDest(obs, hypot2(opponent.x - self.x, opponent.z - self.z), clampPoint);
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
        actionWaitTicks = managed ? 0 : sampleReaction();
      }
    }

    const dist = hypot2(opponent.x - self.x, opponent.z - self.z);
    const oppProfile = getOpponentProfile(opponent.characterId, opponent.balance);
    const selfHpFrac = self.hp / Math.max(1, self.maxHp);
    const balance = opponent.balance;
    const emitManagedSkill = (skillId: string): Command[] => {
      if (!managed) {
        cmds.push({ actor: self.id, type: 'skill', skillId });
        return cmds;
      }
      const sk = getSkillFor(self, skillId, undefined, undefined, obs.mode);
      if (!sk) return cmds;
      if (sk.selfAoE) {
        cmds.push({ actor: self.id, type: 'skill', skillId });
        return cmds;
      }
      if (MANAGED_GAP_CLOSER_SET.has(skillId) && !managed.canCastGapCloser(skillId, obs)) {
        const mv = managed.pickSpacingMoveDest(obs);
        if (mv) cmds.push({ actor: self.id, type: 'move', x: mv.x, z: mv.z });
        return cmds;
      }
      const effR = effectiveRange(self, sk, balance, obs.mode);
      // 30: a ranged skill (lock-on) within 0.6m of its reach is cast: the sim's chase closes the rest. Re-planning a
      // spacing step instead kept a ranged bot trailing a retreating hero at its range edge without ever shooting.
      if (dist <= effR - 0.05 || (obs.mode === 'tamLo' && effR >= 5 && dist <= effR + 0.6)) {
        cmds.push({ actor: self.id, type: 'skill', skillId });
      } else {
        const mv = managed.pickSpacingMoveDest(obs);
        if (mv) cmds.push({ actor: self.id, type: 'move', x: mv.x, z: mv.z });
      }
      return cmds;
    };

    if (managed) {
      if (managed.shouldHoldCastForSpacing(obs)) {
        const mv = managed.pickSpacingMoveDest(obs);
        if (mv) cmds.push({ actor: self.id, type: 'move', x: mv.x, z: mv.z });
        return cmds;
      }
    }

    // Dodge enemy Bạo Độc 2m AoE before commit, and hold outside 2.4m until it commits
    const baoDocHold = findNearbyBaoDocThreat(obs, 3.4);
    if (!managed && baoDocThreat !== null && self.state !== 'move') {
      const dx = self.x - baoDocThreat.x;
      const dz = self.z - baoDocThreat.z;
      const d = hypot2(dx, dz) || 1;
      const ax = baoDocThreat.x + (dx / d) * 2.75;
      const az = baoDocThreat.z + (dz / d) * 2.75;
      const away = clampPoint
        ? clampPoint(ax, az)
        : clampSafeArenaPoint(ax, az, obs.arenaHalfSize, obs.obstacles);
      cmds.push({ actor: self.id, type: 'move', x: away.x, z: away.z });
      sidesteps += 1;
      actionWaitTicks = 6;
      return cmds;
    }
    if (!managed && baoDocHold !== null && selfCharId !== 'cungThu' && (self.state === 'move' || (baoDocHold.id === opponent.id && dist > 2.35))) {
      // Wait / continue moving outside 2m poison radius until Ninja's Bạo Độc finishes committing
      actionWaitTicks = Math.max(2, Math.min(8, 31 - (baoDocHold.cast?.tick ?? 0)));
      return cmds;
    }

    // Handle chase state: wait, unless a dash gap-closer or long-range finisher is immediately better
    if (self.state === 'chase') {
      if (managed) {
        // 101: a shot just ordered at the edge of its reach: let the lock-on close the last steps instead of cancelling it
        // with a spacing step every other tick
        if (obs.mode === 'tamLo' && !managed.shouldHoldCastForSpacing(obs)) {
          const normal = getSkillFor(self, 'normal', undefined, undefined, obs.mode);
          const reach = normal ? effectiveRange(self, normal, balance, obs.mode) : 0;
          if (reach >= 5 && dist <= reach + 0.8) return cmds;
        }
        const mv = managed.pickSpacingMoveDest(obs);
        if (mv) cmds.push({ actor: self.id, type: 'move', x: mv.x, z: mv.z });
        return cmds;
      }
      if (selfCharId === 'quyenSu' && dist > 1.5 && dist <= LUOT_SKILL.range && getSelfCooldown(obs, LUOT_SKILL.id) === 0) {
        cmds.push({ actor: self.id, type: 'skill', skillId: LUOT_SKILL.id });
        return cmds;
      }
      if (
        selfCharId === 'ninja' &&
        (self.tangHinhTicks ?? 0) <= 0 &&
        dist > 2.5 &&
        dist <= LUOT_NINJA_SKILL.range &&
        getSelfCooldown(obs, LUOT_NINJA_SKILL.id) === 0
      ) {
        cmds.push({ actor: self.id, type: 'skill', skillId: LUOT_NINJA_SKILL.id });
        return cmds;
      }
      return cmds;
    }

    // 3. Hard sidestep while neutral & opponent is winding up a heavy cast
    const skipDefensiveSidestep =
      Boolean(managed) ||
      useBaoDocClusterTarget ||
      baoDocThreat !== null ||
      baoDocHold !== null ||
      (selfCharId === 'kiemKhach' && selfHpFrac <= playbook.lowHpAggroFraction) ||
      (selfCharId === 'quyenSu' && dist <= 1.35) ||
      (opponent.cast !== null && opponent.cast.committed);

    if (
      !skipDefensiveSidestep &&
      cfg.sidestepOnOpponentCast &&
      oppCastActive &&
      opponent.cast !== null &&
      !opponent.cast.committed &&
      isHeavyWindupSkill(opponent.cast.skillId) &&
      !sidestepDoneForOppCast
    ) {
      if (sidestepWaitTicks !== null && sidestepWaitTicks > 0) {
        sidestepWaitTicks -= 1;
      } else {
        sidestepDoneForOppCast = true;
        sidesteps += 1;
        const dest = pickHardRepositionDest(obs, dist, clampPoint);
        cmds.push({ actor: self.id, type: 'move', x: dest.x, z: dest.z });
        actionWaitTicks = Math.max(4, Math.floor(sampleReaction() * 0.6));
        return cmds;
      }
    }

    // Wait out reaction timer before initiating a new neutral decision
    if (!managed && actionWaitTicks > 0) {
      actionWaitTicks -= 1;
      return cmds;
    }

    const ambushBurst = managed?.ambushBurstActive === true;
    if (managed?.shouldHoldOpeningHit?.(obs)) {
      const mv = managed.pickSpacingMoveDest(obs);
      if (mv) cmds.push({ actor: self.id, type: 'move', x: mv.x, z: mv.z });
      return cmds;
    }

    // ========================================================================
    // 4. Character-Specific Playbook Decision Logic (Hard AI)
    // ========================================================================

    // --- A. Quyền Sư: F1 Lướt (8m) + F2 Quyền Liên (build combo 3..5) -> F3 Chưởng ---
    if (selfCharId === 'quyenSu') {
      const combo = self.combo ?? 0;
      const comboTicks = self.comboTicks ?? 0;
      const luotCd = getSelfCooldown(obs, LUOT_SKILL.id);

      // Gap close with F1 Lướt (8m)
      if (
        dist > 1.4 &&
        dist <= LUOT_SKILL.range &&
        luotCd === 0 &&
        (!managed || managed.canCastGapCloser(LUOT_SKILL.id, obs))
      ) {
        return emitManagedSkill(LUOT_SKILL.id);
      }

      if (!managed && dist > 2.2) {
        const approachAngle = tlcPers
          ? tlcPers.flankSign * tlcPers.flankAngleRad * 0.6 + rng.nextRange(-0.15, 0.15)
          : rng.nextRange(-0.25, 0.25);
        const approach = pickDirectionalPoint(obs, 1.05, approachAngle, clampPoint);
        cmds.push({ actor: self.id, type: 'move', x: approach.x, z: approach.z });
        actionWaitTicks = Math.min(4, sampleReaction());
        return cmds;
      }

      if (
        !managed &&
        tlcPers &&
        obs.allies.length > 0 &&
        self.state !== 'move' &&
        obs.tick - lastTlcCombatSepTick >= 20 &&
        minDistanceToAliveAllies(self.x, self.z, obs.allies) < TLC_ALLY_SEPARATION_RADIUS
      ) {
        lastTlcCombatSepTick = obs.tick;
        const spreadPt = pickHardRepositionDest(obs, dist, clampPoint, tlcPers);
        cmds.push({ actor: self.id, type: 'move', x: spreadPt.x, z: spreadPt.z });
        actionWaitTicks = Math.max(4, Math.floor(sampleReaction() * 0.6));
        return cmds;
      }

      const estChuong = estimateChuongDamage(combo, opponent.isPoisoned ?? false);
      const oppEffHp =
        opponent.hp + (opponent.shield ?? 0) + (opponent.cuongKhiAmount ?? 0) + (opponent.barrierAmount ?? 0) + (opponent.phuShield ?? 0);
      const oppHasCuongKhi = (opponent.cuongKhiTicks ?? 0) > 0 && (opponent.cuongKhiAmount ?? 0) > 0;
      const hasAltTargetNoCuongKhi = obs.enemies.some(
        (e) => e.id !== opponent.id && e.state !== 'dead' && e.hp > 0 && !((e.cuongKhiTicks ?? 0) > 0 && (e.cuongKhiAmount ?? 0) > 0),
      );
      const avoidChuongIntoCuongKhi = oppHasCuongKhi && oppEffHp > estChuong && hasAltTargetNoCuongKhi;
      const isLethalNoCombo = !oppProfile.hasDodge && oppEffHp <= 230;
      const reflectDangerForBigChuong =
        oppProfile.hasReflect && selfHpFrac < playbook.cautiousVsReflectHpFraction && combo >= 3;

      let shouldCastChuong = false;
      if (avoidChuongIntoCuongKhi) {
        shouldCastChuong = false;
      } else if (oppProfile.hasDodge) {
        // STRICT RULE: against Ninja/Kiếm khách, NEVER spend F3 Chưởng while combo < 3
        if (combo >= playbook.minComboToSpendVsDodge && !reflectDangerForBigChuong) {
          shouldCastChuong =
            combo >= 4 ||
            oppEffHp <= estChuong * 1.1 ||
            comboTicks <= 100 ||
            selfHpFrac <= 0.55 ||
            rng.chance(0.75);
        }
      } else {
        if (reflectDangerForBigChuong) {
          shouldCastChuong = false;
        } else if (isLethalNoCombo) {
          shouldCastChuong = true;
        } else if (combo >= playbook.minComboToSpendNormal) {
          shouldCastChuong =
            combo >= 5 ||
            (combo >= playbook.idealComboToSpend && (oppEffHp <= estChuong * 1.2 || comboTicks <= 110 || rng.chance(0.7))) ||
            oppEffHp <= estChuong ||
            comboTicks <= 85 ||
            selfHpFrac <= 0.45;
        } else if (combo >= 2 && comboTicks <= 48 && comboTicks > 33) {
          shouldCastChuong = true;
        }
      }

      return emitManagedSkill(shouldCastChuong ? CHUONG_SKILL.id : QUYEN_LIEN_SKILL.id);
    }

    // --- B. Đao Khách: F1 Đao Pháp (kẹp safety + Nhiệt đan stack) & F2 Thiên Mã Quang Huyết (9m, level >= 5 in Tam Lộ) ---
    if (selfCharId === 'daoKhach') {
      const nhietDan = self.nhietDan ?? 0;
      const f2MinLv = getSkill(THIEN_MA_QUANG_HUYET_SKILL.id, obs.mode)?.minLevel;
      const f2Unlocked = f2MinLv === undefined || (self.level ?? 1) >= f2MinLv;
      const f2Cd = f2Unlocked ? getSelfCooldown(obs, THIEN_MA_QUANG_HUYET_SKILL.id) : 1;
      const estF2 = estimateThienMaDamage(nhietDan, opponent.isPoisoned ?? false, obs.mode);
      const oppEffHp =
        opponent.hp + (opponent.shield ?? 0) + (opponent.cuongKhiAmount ?? 0) + (opponent.barrierAmount ?? 0) + (opponent.phuShield ?? 0);
      const oppHasCuongKhi = (opponent.cuongKhiTicks ?? 0) > 0 && (opponent.cuongKhiAmount ?? 0) > 0;
      const hasAltTargetNoCuongKhi = obs.enemies.some(
        (e) => e.id !== opponent.id && e.state !== 'dead' && e.hp > 0 && !((e.cuongKhiTicks ?? 0) > 0 && (e.cuongKhiAmount ?? 0) > 0),
      );
      const avoidF2IntoCuongKhi = oppHasCuongKhi && oppEffHp > estF2 && hasAltTargetNoCuongKhi;
      const reflectDanger =
        oppProfile.hasReflect && selfHpFrac < playbook.cautiousVsReflectHpFraction;
      const wantRelease = shouldHardReleaseKepBank(obs, DAO_PHAP_SKILL.id, opponent);

      if (wantRelease && dist <= 1.8) {
        intendedKepNextCast = false;
        return emitManagedSkill(DAO_PHAP_SKILL.id);
      }

      const forceImmediate = managed?.preferImmediateRelease?.(obs) === true;
      // Check F2 Thiên Mã Quang Huyết (range 9m, consumes Nhiệt đan; strictly gated by minLevel)
      if (
        f2Unlocked &&
        f2Cd === 0 &&
        dist <= THIEN_MA_QUANG_HUYET_SKILL.range &&
        !reflectDanger &&
        !avoidF2IntoCuongKhi &&
        (!managed || managed.canCastGapCloser(THIEN_MA_QUANG_HUYET_SKILL.id, obs))
      ) {
        const oppLowHp =
          oppEffHp <= estF2 * (oppProfile.hasDodge ? 0.85 : 1.15) ||
          oppEffHp / Math.max(1, opponent.maxHp) <= 0.4;
        const highNhietDan =
          nhietDan >= (oppProfile.hasDodge ? playbook.highNhietDanThreshold + 1 : playbook.highNhietDanThreshold);
        const midRangeSnipe = dist > 2.3 && nhietDan >= playbook.snipeNhietDanThreshold;
        const lowSelfDump = selfHpFrac <= 0.45 && nhietDan >= 2;
        const teamJoinLeap = forceImmediate && dist > 3.0;

        if (oppLowHp || highNhietDan || midRangeSnipe || lowSelfDump || teamJoinLeap) {
          return emitManagedSkill(THIEN_MA_QUANG_HUYET_SKILL.id);
        }
      }

      if (wantRelease || forceImmediate) {
        intendedKepNextCast = false;
        return emitManagedSkill(DAO_PHAP_SKILL.id);
      }

      if (!managed && dist > 2.0) {
        const approachAngle = tlcPers
          ? tlcPers.flankSign * tlcPers.flankAngleRad * 0.6 + rng.nextRange(-0.15, 0.15)
          : rng.nextRange(-0.25, 0.25);
        const approach = pickDirectionalPoint(obs, 1.05, approachAngle, clampPoint);
        cmds.push({ actor: self.id, type: 'move', x: approach.x, z: approach.z });
        actionWaitTicks = Math.min(4, sampleReaction());
        return cmds;
      }

      if (
        !managed &&
        tlcPers &&
        obs.allies.length > 0 &&
        !wantRelease &&
        self.state !== 'move' &&
        obs.tick - lastTlcCombatSepTick >= 20 &&
        minDistanceToAliveAllies(self.x, self.z, obs.allies) < TLC_ALLY_SEPARATION_RADIUS
      ) {
        lastTlcCombatSepTick = obs.tick;
        const spreadPt = pickHardRepositionDest(obs, dist, clampPoint, tlcPers);
        cmds.push({ actor: self.id, type: 'move', x: spreadPt.x, z: spreadPt.z });
        actionWaitTicks = Math.max(4, Math.floor(sampleReaction() * 0.6));
        return cmds;
      }

      if (self.kepBank !== null) {
        intendedKepNextCast = true;
        return emitManagedSkill(DAO_PHAP_SKILL.id);
      }

      // From neutral (kepBank === null): kẹp F1 when enemy is threatening/winding up or low HP or Nhiệt đan already high;
      // otherwise let F1 commit to stack Nhiệt đan cleanly.
      const enemyWindup = opponent.cast !== null && !opponent.cast.committed;
      const shouldKepForSafety =
        enemyWindup ||
        selfHpFrac < 0.45 ||
        (nhietDan >= playbook.highNhietDanThreshold && rng.chance(0.75)) ||
        rng.chance(0.35);

      intendedKepNextCast = shouldKepForSafety;
      return emitManagedSkill(DAO_PHAP_SKILL.id);
    }

    // --- C. Ninja: Bạo Độc 2m cluster positioning, giữ khoảng cách, Lướt 7m, Nhất Kích burst ---
    if (selfCharId === 'ninja') {
      const baoDocCd = getSelfCooldown(obs, BAO_DOC_SKILL.id);
      const luotCd = getSelfCooldown(obs, LUOT_NINJA_SKILL.id);
      const storedBonus = self.storedBonus ?? 0;
      const inRage = (self.rageTicks ?? 0) > 0;
      const keepingTocKichTarget =
        !inRage &&
        self.tocKichTargetId != null &&
        opponent.id === self.tocKichTargetId &&
        (self.tocKichActive || (self.tocKichElapsedTicks ?? 0) >= 180);
      const urgentTocKichRefresh = keepingTocKichTarget && (self.tocKichGapTicks ?? 0) >= 52;

      // 1) Team/cluster Bạo Độc priority (>=2 enemies in Bạo Độc radius), unless preserving an active Tốc Kích chain
      if (!managed && useBaoDocClusterTarget && baoDocSpot && !keepingTocKichTarget) {
        let coveredAtSelf = 0;
        for (const e of obs.enemies) {
          if (e.state === 'dead' || e.hp <= 0) continue;
          if (hypot2(e.x - self.x, e.z - self.z) <= BAO_DOC_AI_RADIUS - 0.01) {
            coveredAtSelf += 1;
          }
        }
        const atClusterSpot =
          coveredAtSelf >= baoDocSpot.coveredCount &&
          baoDocSpot.distFromSelf <= 0.25 &&
          dist <= 1.29;
        if (atClusterSpot) {
          cmds.push({ actor: self.id, type: 'skill', skillId: BAO_DOC_SKILL.id });
          return cmds;
        }
        if (luotCd === 0 && baoDocSpot.distFromSelf >= 3.2 && baoDocSpot.distFromSelf <= LUOT_NINJA_SKILL.range) {
          cmds.push({ actor: self.id, type: 'skill', skillId: LUOT_NINJA_SKILL.id });
          return cmds;
        }
        const spot = clampPoint ? clampPoint(baoDocSpot.x, baoDocSpot.z) : baoDocSpot;
        cmds.push({ actor: self.id, type: 'move', x: spot.x, z: spot.z });
        actionWaitTicks = 2;
        return cmds;
      }

      // 2) Single-target Bạo Độc if off CD, has >= 1 Độc tán, target unpoisoned, in range, and safe vs Đao reflect
      // 93b: while in Nộ, spam continuous F1 Tốc Kích on weak targets instead of pausing for Bạo Độc unless target is still healthy
      if (
        (!inRage || opponent.hp > opponent.maxHp * 0.45) &&
        baoDocCd === 0 &&
        (self.docTan ?? 0) >= 1 &&
        !opponent.isPoisoned &&
        dist <= (ambushBurst ? 2.4 : 1.3) &&
        !(oppProfile.hasReflect && selfHpFrac < playbook.cautiousVsReflectHpFraction)
      ) {
        return emitManagedSkill(BAO_DOC_SKILL.id);
      }

      // 3) Stored-bonus punish or chase with F3 Lướt (7m) (never reveal stealth early)
      if (
        (self.tangHinhTicks ?? 0) <= 0 &&
        luotCd === 0 &&
        dist > (ambushBurst ? 1.8 : 2.6) &&
        dist <= LUOT_NINJA_SKILL.range &&
        (ambushBurst || urgentTocKichRefresh || storedBonus > 0 || oppProfile.attackRange > 5 || opponent.hp <= 550 || selfHpFrac >= 0.45) &&
        (!managed || managed.canCastGapCloser(LUOT_NINJA_SKILL.id, obs))
      ) {
        return emitManagedSkill(LUOT_NINJA_SKILL.id);
      }

      // 4) Hit-and-run spacing ("giữ khoảng cách") against dangerous melee windups or reflect low HP (skip if gap about to expire)
      const meleeWindupThreat =
        opponent.cast !== null &&
        !opponent.cast.committed &&
        oppProfile.attackRange <= 2.5 &&
        isHeavyWindupSkill(opponent.cast.skillId) &&
        storedBonus === 0 &&
        opponent.hp > 260;

      if (
        !managed &&
        !urgentTocKichRefresh &&
        ((meleeWindupThreat && dist <= 2.2) ||
          (oppProfile.hasReflect && selfHpFrac < playbook.cautiousVsReflectHpFraction && dist <= 2.4 && opponent.hp > 320))
      ) {
        const spacePt = pickDirectionalPoint(obs, rng.nextRange(2.45, 3.2), sidestepSign * 0.6, clampPoint);
        cmds.push({ actor: self.id, type: 'move', x: spacePt.x, z: spacePt.z });
        actionWaitTicks = Math.min(8, sampleReaction());
        return cmds;
      }

      if (!managed && dist > 1.75) {
        const approachAngle = tlcPers
          ? tlcPers.flankSign * tlcPers.flankAngleRad * 0.7 + rng.nextRange(-0.2, 0.2)
          : rng.nextRange(-0.35, 0.35);
        const approach = pickDirectionalPoint(obs, 1.05, approachAngle, clampPoint);
        cmds.push({ actor: self.id, type: 'move', x: approach.x, z: approach.z });
        actionWaitTicks = Math.min(4, sampleReaction());
        return cmds;
      }

      if (
        !managed &&
        tlcPers &&
        obs.allies.length > 0 &&
        self.state !== 'move' &&
        obs.tick - lastTlcCombatSepTick >= 20 &&
        minDistanceToAliveAllies(self.x, self.z, obs.allies) < TLC_ALLY_SEPARATION_RADIUS
      ) {
        lastTlcCombatSepTick = obs.tick;
        const spreadPt = pickHardRepositionDest(obs, dist, clampPoint, tlcPers);
        cmds.push({ actor: self.id, type: 'move', x: spreadPt.x, z: spreadPt.z });
        actionWaitTicks = Math.max(4, Math.floor(sampleReaction() * 0.6));
        return cmds;
      }

      return emitManagedSkill(NHAT_KICH_SKILL.id);
    }

    // --- D. Kiếm Khách: Hút Máu low-HP aggression, F1 Kiếm Pháp kẹp, flank behind opponent ---
    if (selfCharId === 'kiemKhach') {
      const inHutMauAggro = selfHpFrac <= playbook.lowHpAggroFraction;
      const wantRelease = shouldHardReleaseKepBank(obs, KIEM_PHAP_SKILL.id, opponent);

      if (wantRelease) {
        intendedKepNextCast = false;
        return emitManagedSkill(KIEM_PHAP_SKILL.id);
      }

      if (!managed && dist > 1.85) {
        const flankOff = tlcPers ? tlcPers.flankSign * tlcPers.flankAngleRad * 0.8 : 0;
        const flank = pickFlankBehindPoint(obs, 1.0, flankOff, clampPoint);
        cmds.push({ actor: self.id, type: 'move', x: flank.x, z: flank.z });
        actionWaitTicks = Math.min(4, sampleReaction());
        return cmds;
      }

      if (self.kepBank !== null) {
        intendedKepNextCast = true;
        return emitManagedSkill(KIEM_PHAP_SKILL.id);
      }

      // Low HP Hút Máu all-in: cast direct Kiếm Pháp (3 hits -> 30% chance to full heal + 2x dmg!)
      if (inHutMauAggro && selfHpFrac <= 0.45) {
        intendedKepNextCast = false;
        return emitManagedSkill(KIEM_PHAP_SKILL.id);
      }

      // Otherwise flank behind slightly between cycles or weave kẹp Kiếm Pháp
      if (
        !managed &&
        obs.allies.length > 0 &&
        (!tlcPers || obs.tick - lastTlcCombatSepTick >= 20) &&
        minDistanceToAliveAllies(self.x, self.z, obs.allies) < (tlcPers ? TLC_ALLY_SEPARATION_RADIUS : 1.25) &&
        self.state !== 'move'
      ) {
        if (tlcPers) lastTlcCombatSepTick = obs.tick;
        const sign = tlcPers ? tlcPers.flankSign : sidestepSign;
        const mag = tlcPers ? tlcPers.flankAngleRad + 0.25 : 0.65;
        const spreadPt = pickFlankBehindPoint(obs, 1.15, sign * mag, clampPoint);
        cmds.push({ actor: self.id, type: 'move', x: spreadPt.x, z: spreadPt.z });
        actionWaitTicks = 4;
        return cmds;
      }

      intendedKepNextCast = !inHutMauAggro || rng.chance(0.5);
      return emitManagedSkill(KIEM_PHAP_SKILL.id);
    }

    // --- E. Cung Thủ: 11m range kiting + Liên Tiễn kẹp/proc burst ---
    if (selfCharId === 'cungThu') {
      let nearestEnemyDist = dist;
      for (const e of obs.enemies) {
        if (e.state === 'dead' || e.hp <= 0) continue;
        const d = hypot2(e.x - self.x, e.z - self.z);
        if (d < nearestEnemyDist) nearestEnemyDist = d;
      }

      const forceImmediate = managed?.preferImmediateRelease?.(obs) === true;
      const wantRelease = shouldHardReleaseKepBank(obs, LIEN_TIEN_SKILL.id, opponent);
      const avoidLongCommit = managed?.shouldAvoidLongCommit?.(obs) ?? false;
      const lienTienRange = effectiveRange(self, LIEN_TIEN_SKILL, balance, obs.mode);
      if ((wantRelease || forceImmediate) && dist <= lienTienRange && (!avoidLongCommit || forceImmediate)) {
        intendedKepNextCast = false;
        return emitManagedSkill(LIEN_TIEN_SKILL.id);
      }

      // Kite away when threats get inside kiteTriggerRange (keep target within 11m attack range)
      const safeToKite =
        !managed &&
        nearestEnemyDist < playbook.kiteTriggerRange &&
        (self.kepBank === null || obs.tick - self.kepBank.lastKepTick < 5.0 * obs.tickRate) &&
        opponent.hp > 350 &&
        self.state !== 'move';

      if (safeToKite) {
        const kitePt = pickKiteDestination(obs, opponent, rng.nextRange(8.3, 10.2), 10.6, clampPoint);
        cmds.push({ actor: self.id, type: 'move', x: kitePt.x, z: kitePt.z });
        actionWaitTicks = Math.min(8, sampleReaction());
        return cmds;
      }

      if (!managed && dist > 10.75) {
        const moveIn = pickKiteDestination(obs, opponent, 9.2, 10.5, clampPoint);
        cmds.push({ actor: self.id, type: 'move', x: moveIn.x, z: moveIn.z });
        actionWaitTicks = Math.min(6, sampleReaction());
        return cmds;
      }

      if (self.kepBank !== null) {
        intendedKepNextCast = managed ? !forceImmediate && self.kepBank.count < 2 : true;
        return emitManagedSkill(LIEN_TIEN_SKILL.id);
      }

      // Against Đao khách Phản đòn at low HP, prefer small direct/1-stack shots rather than huge burst
      if (oppProfile.hasReflect && selfHpFrac < playbook.cautiousVsReflectHpFraction) {
        intendedKepNextCast = avoidLongCommit;
        return emitManagedSkill(LIEN_TIEN_SKILL.id);
      }

      // Direct cast finishes <= 480 HP targets quickly using Liên Tiễn's strong proc bonuses
      intendedKepNextCast = !forceImmediate && (avoidLongCommit || opponent.hp > 480);
      return emitManagedSkill(LIEN_TIEN_SKILL.id);
    }

    // --- E3. Bách Phong: 6m palm pushes; F1 (free, 300 + HP lost) as the main attack, F2 only when HP allows paying 400 ---
    if (selfCharId === 'bachPhong') {
      if (!managed && dist > 5.6) {
        const approach = pickDirectionalPoint(obs, 4.8, tlcPers ? tlcPers.flankSign * 0.3 : 0, clampPoint);
        cmds.push({ actor: self.id, type: 'move', x: approach.x, z: approach.z });
        actionWaitTicks = Math.min(5, sampleReaction());
        return cmds;
      }
      const lostNow = Math.max(0, self.maxHp - self.hp);
      const f1Dmg = BACH_PHONG_F1_BASE_DAMAGE + lostNow;
      const canPay = self.hp > BACH_PHONG_F2_SELF_THRESHOLD + 150;
      const f1Kills = opponent.hp <= f1Dmg * (oppProfile.hasDodge ? 0.75 : 1);
      const reflectDanger = oppProfile.hasReflect && selfHpFrac < playbook.cautiousVsReflectHpFraction;
      const useF2 = canPay && !f1Kills && !reflectDanger && (selfHpFrac >= 0.7 || opponent.hp >= 500);
      intendedKepNextCast = managed?.shouldAvoidLongCommit?.(obs) ?? false;
      return emitManagedSkill(useF2 ? BACH_PHONG_F2_SKILL.id : BACH_PHONG_F1_SKILL.id);
    }

    // --- E2. Đại Phu: F1 Thần Chưởng (6m, kẹp), F2 Suy Nhược (4m, tại chỗ), F3 Giải Độc (4m đồng đội bất kỳ debuff), đứng gần đồng đội ---
    if (selfCharId === 'daiPhu') {
      const aliveAllies = obs.allies.filter((a) => a.state !== 'dead' && a.state !== 'respawnHidden' && a.hp > 0);
      const selfDebuffed =
        (self.poisonTicks ?? 0) > 0 ||
        (self.rootTicks ?? 0) > 0 ||
        (self.suyNhuocTicks ?? 0) > 0;
      const anyDebuffedAllyIn4m =
        selfDebuffed ||
        aliveAllies.some(
          (a) =>
            (a.isPoisoned || a.isRooted || a.isSuyNhuoc) &&
            hypot2(a.x - self.x, a.z - self.z) <= giaiDocRadiusOf(obs.mode)
        );

      if (anyDebuffedAllyIn4m && getSelfCooldown(obs, GIAI_DOC_SKILL.id) === 0) {
        return emitManagedSkill(GIAI_DOC_SKILL.id);
      }

      const enemiesIn4m = obs.enemies.filter(
        (e) => e.state !== 'dead' && e.state !== 'respawnHidden' && e.hp > 0 && hypot2(e.x - self.x, e.z - self.z) <= suyNhuocRadiusOf(obs.mode)
      );
      if (
        enemiesIn4m.length >= 1 &&
        getSelfCooldown(obs, SUY_NHUOC_SKILL.id) === 0 &&
        (enemiesIn4m.length >= 2 || (self.kepBank === null && dist <= suyNhuocRadiusOf(obs.mode)))
      ) {
        return emitManagedSkill(SUY_NHUOC_SKILL.id);
      }

      const forceImmediate = managed?.preferImmediateRelease?.(obs) === true;
      const wantRelease = shouldHardReleaseKepBank(obs, THAN_CHUONG_SKILL.id, opponent);
      const avoidLongCommit = managed?.shouldAvoidLongCommit?.(obs) ?? false;
      if ((wantRelease || forceImmediate) && dist <= 6.0 && (!avoidLongCommit || forceImmediate)) {
        intendedKepNextCast = false;
        return emitManagedSkill(THAN_CHUONG_SKILL.id);
      }

      // Keep inside 4m Hồi Xuân Trận radius of alive allies in team / TLC fights when not releasing kẹp.
      if (!managed && aliveAllies.length > 0 && !wantRelease && self.state !== 'move') {
        const minAllyD = minDistanceToAliveAllies(self.x, self.z, aliveAllies);
        if (minAllyD > 3.6) {
          let sumX = 0;
          let sumZ = 0;
          for (const a of aliveAllies) {
            sumX += a.x;
            sumZ += a.z;
          }
          const cx = sumX / aliveAllies.length;
          const cz = sumZ / aliveAllies.length;
          const pt = clampPoint ? clampPoint(cx, cz) : clampSafeArenaPoint(cx, cz, obs.arenaHalfSize, obs.obstacles);
          cmds.push({ actor: self.id, type: 'move', x: pt.x, z: pt.z });
          actionWaitTicks = Math.min(6, sampleReaction());
          return cmds;
        }
      }

      if (!managed && dist > 5.85) {
        const approach = pickDirectionalPoint(obs, 4.8, tlcPers ? tlcPers.flankSign * 0.3 : 0, clampPoint);
        cmds.push({ actor: self.id, type: 'move', x: approach.x, z: approach.z });
        actionWaitTicks = Math.min(5, sampleReaction());
        return cmds;
      }

      if (self.kepBank !== null) {
        intendedKepNextCast = managed ? !forceImmediate && self.kepBank.count < 2 : true;
        return emitManagedSkill(THAN_CHUONG_SKILL.id);
      }

      intendedKepNextCast =
        !forceImmediate &&
        (avoidLongCommit ||
          (opponent.hp > THAN_CHUONG_BASE_DAMAGE + 20 &&
            (!oppProfile.hasReflect || selfHpFrac >= playbook.cautiousVsReflectHpFraction)));
      return emitManagedSkill(THAN_CHUONG_SKILL.id);
    }

    // --- F. Thương Khách (Hard): Phong Lôi kẹp/xả + Ngũ Tinh 6m cluster positioning + Đao/Dodge adaptation ---
    const hasMpForSkill = self.mp >= phongLoiSkill.mpCost;
    const phongLoiReady = self.phongLoiCd === 0 && hasMpForSkill;
    // Managed (Tam Lộ hard): once a stack is banked and the opponent is already inside its own reach, banking more
    // only trades hits for nothing; release instead.
    const managedTradeRelease =
      managed !== undefined && self.kepBank !== null && oppProfile.attackRange <= 2.6 && dist <= 4.2;
    const wantReleaseNow = managedTradeRelease || shouldHardReleaseKepBank(obs, phongLoiSkill.id, opponent);
    const thietRange = effectiveRange({ characterId: DEFAULT_CHARACTER_ID }, phongLoiSkill);
    const canKepMore = !wantReleaseNow && self.mp >= cfg.minMpForKep;

    if (wantReleaseNow && hasMpForSkill) {
      if (self.phongLoiCd === 0) {
        intendedKepNextCast = false;
        return emitManagedSkill(phongLoiSkill.id);
      }
      if (managed) {
        const mv = managed.pickSpacingMoveDest(obs);
        if (mv) cmds.push({ actor: self.id, type: 'move', x: mv.x, z: mv.z });
        return cmds;
      }
      if (dist > thietRange - 0.1) {
        const approach = pickHardRepositionDest(obs, dist, clampPoint, tlcPers);
        cmds.push({ actor: self.id, type: 'move', x: approach.x, z: approach.z });
        actionWaitTicks = Math.min(self.phongLoiCd, sampleReaction());
        return cmds;
      }
      actionWaitTicks = Math.min(self.phongLoiCd, 3);
      return cmds;
    }

    if (self.kepBank !== null && phongLoiReady && canKepMore) {
      intendedKepNextCast = true;
      return emitManagedSkill(phongLoiSkill.id);
    }

    if (!managed && dist > playbook.preferredRange[1] + 0.4) {
      if (phongLoiReady && self.kepBank !== null) {
        intendedKepNextCast = canKepMore;
        cmds.push({ actor: self.id, type: 'skill', skillId: phongLoiSkill.id });
        return cmds;
      }
      const dest = pickHardRepositionDest(obs, dist, clampPoint, tlcPers);
      cmds.push({ actor: self.id, type: 'move', x: dest.x, z: dest.z });
      actionWaitTicks = sampleReaction();
      return cmds;
    }

    if (
      !managed &&
      obs.allies.length > 0 &&
      !wantReleaseNow &&
      (!tlcPers || obs.tick - lastTlcCombatSepTick >= 20) &&
      minDistanceToAliveAllies(self.x, self.z, obs.allies) < (tlcPers ? TLC_ALLY_SEPARATION_RADIUS : 1.35) &&
      self.state !== 'move'
    ) {
      if (tlcPers) lastTlcCombatSepTick = obs.tick;
      const dest = pickHardRepositionDest(obs, dist, clampPoint, tlcPers);
      cmds.push({ actor: self.id, type: 'move', x: dest.x, z: dest.z });
      actionWaitTicks = Math.max(4, Math.floor(sampleReaction() * 0.6));
      return cmds;
    }

    if (phongLoiReady) {
      if (managed) {
        if (dist <= thietRange - 0.05) {
          intendedKepNextCast = canKepMore;
          return emitManagedSkill(phongLoiSkill.id);
        }
        const mv = managed.pickSpacingMoveDest(obs);
        if (mv) cmds.push({ actor: self.id, type: 'move', x: mv.x, z: mv.z });
        return cmds;
      }
      const repoChance = tlcPers
        ? clamp(cfg.repositionChance + (0.5 - tlcPers.boldness) * 0.14, 0.04, 0.35)
        : cfg.repositionChance;
      if (rng.chance(repoChance)) {
        const dest = pickHardRepositionDest(obs, dist, clampPoint, tlcPers);
        cmds.push({ actor: self.id, type: 'move', x: dest.x, z: dest.z });
        actionWaitTicks = sampleReaction();
        return cmds;
      }
      const weaveNormal = self.kepBank === null && rng.chance(0.28);
      if (weaveNormal) {
        cmds.push({ actor: self.id, type: 'skill', skillId: normalSkill.id });
        actionWaitTicks = sampleReaction();
        return cmds;
      }
      intendedKepNextCast = canKepMore;
      cmds.push({ actor: self.id, type: 'skill', skillId: phongLoiSkill.id });
      return cmds;
    }

    if (managed) {
      const normalRange = effectiveRange(self, normalSkill, balance, obs.mode);
      // vs 1.3m melee, hold spear poke distance briefly while Phong Lôi finishes short cooldown instead of diving into 1.3m
      const holdSpearPoke = oppProfile.attackRange <= 1.6 && (self.phongLoiCd <= 20 || self.kepBank !== null);
      if (!holdSpearPoke && dist <= normalRange - 0.05) {
        return emitManagedSkill(normalSkill.id);
      }
      const mv = managed.pickSpacingMoveDest(obs);
      if (mv) cmds.push({ actor: self.id, type: 'move', x: mv.x, z: mv.z });
      return cmds;
    }

    if (!hasMpForSkill || self.phongLoiCd > 10) {
      if (rng.chance(cfg.normalAttackRatio)) {
        cmds.push({ actor: self.id, type: 'skill', skillId: normalSkill.id });
        actionWaitTicks = sampleReaction();
        return cmds;
      }
      if (rng.chance(cfg.repositionChance)) {
        const dest = pickHardRepositionDest(obs, dist, clampPoint, tlcPers);
        cmds.push({ actor: self.id, type: 'move', x: dest.x, z: dest.z });
        actionWaitTicks = sampleReaction();
        return cmds;
      }
    }

    actionWaitTicks = Math.max(2, Math.min(sampleReaction(), self.phongLoiCd || sampleReaction()));
    return cmds;
  };

  // ============================================================================
  // Main Entry (preserves Easy/Normal 100% untouched; routes Hard to new engine)
  // ============================================================================

  const standardNextCommandsFromObs = (rawObs: AiObservation, execOpts?: CombatExecOpts): Command[] => {
    const clampPoint = execOpts?.clampPoint;
    const tlcPers = execOpts?.tlcPersonality;
    const anyEnemyAlive = hasAnyAliveEnemy(rawObs.enemies);
    if (
      rawObs.phase !== 'fighting' ||
      rawObs.self.state === 'dead' ||
      rawObs.self.state === 'respawnHidden' ||
      rawObs.self.hp <= 0 ||
      !anyEnemyAlive
    ) {
      wasFighting = false;
      return [];
    }

    let obs = rawObs;
    const cmds: Command[] = [];
    if (execOpts?.skipTargetSelection) {
      if (rawObs.self.targetId !== rawObs.opponent.id) {
        cmds.push({ actor: rawObs.self.id, type: 'target', targetId: rawObs.opponent.id, autoAttack: false });
      }
    } else if (rawObs.enemies.length > 1) {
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
      resetRoundState(obs, tlcPers);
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

    // Track opponent cast state for sidestep reaction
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
          const dest = pickKepMoveDest(obs, clampPoint, tlcPers);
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
            sidestepSign * rng.nextRange(0.55, 0.9),
            clampPoint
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

    const dist = hypot2(opponent.x - self.x, opponent.z - self.z);

    // Wait while chasing into range for a pending skill command
    if (self.state === 'chase') {
      return cmds;
    }

    // 3. Sidestep while neutral & opponent is casting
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
        const dest = pickDirectionalPoint(obs, radius, sidestepSign * rng.nextRange(0.55, 0.95), clampPoint);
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

    if (wantReleaseNow && hasMpForSkill) {
      if (self.phongLoiCd === 0) {
        intendedKepNextCast = false;
        cmds.push({ actor: self.id, type: 'skill', skillId: phongLoiSkill.id });
        return cmds;
      }
      if (dist > effectiveRange({ characterId: DEFAULT_CHARACTER_ID }, phongLoiSkill) - 0.15) {
        const approach = pickDirectionalPoint(
          obs,
          effectiveRange({ characterId: DEFAULT_CHARACTER_ID }, phongLoiSkill) - 0.35,
          0,
          clampPoint
        );
        cmds.push({ actor: self.id, type: 'move', x: approach.x, z: approach.z });
        actionWaitTicks = Math.min(self.phongLoiCd, sampleReaction());
        return cmds;
      }
      actionWaitTicks = Math.min(self.phongLoiCd, 3);
      return cmds;
    }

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
      const targetDist = clamp(rng.nextRange(cfg.preferredRange[0], cfg.preferredRange[1]) * (tlcPers ? tlcPers.preferredRangeScale : 1), 1.35, 2.5);
      const approachOff = tlcPers ? tlcPers.flankSign * tlcPers.flankAngleRad * 0.4 + rng.nextRange(-0.15, 0.15) : rng.nextRange(-0.35, 0.35);
      const dest = pickDirectionalPoint(obs, targetDist, approachOff, clampPoint);
      cmds.push({ actor: self.id, type: 'move', x: dest.x, z: dest.z });
      actionWaitTicks = tlcPers ? Math.min(20, sampleReaction()) : sampleReaction();
      return cmds;
    }

    if (
      cfg.movementStyle === 'edge_sidestep' &&
      dist < cfg.preferredRange[0] - 0.55 &&
      self.phongLoiCd > 8 &&
      rng.chance(0.45)
    ) {
      const dest = pickRepositionDest(obs, dist, clampPoint, tlcPers);
      cmds.push({ actor: self.id, type: 'move', x: dest.x, z: dest.z });
      actionWaitTicks = sampleReaction();
      return cmds;
    }

    if (
      obs.allies.length > 0 &&
      !wantReleaseNow &&
      (!tlcPers || obs.tick - lastTlcCombatSepTick >= 20) &&
      minDistanceToAliveAllies(self.x, self.z, obs.allies) < (tlcPers ? TLC_ALLY_SEPARATION_RADIUS : 1.35) &&
      self.state !== 'move'
    ) {
      if (tlcPers) lastTlcCombatSepTick = obs.tick;
      const scale = tlcPers ? tlcPers.preferredRangeScale : 1;
      const spreadRadius = clamp(rng.nextRange(cfg.preferredRange[0], cfg.preferredRange[1]) * scale, 1.35, 3.4);
      const spreadAngle = tlcPers
        ? tlcPers.flankSign * (tlcPers.flankAngleRad + 0.55)
        : (self.id % 2 === 0 ? 1 : -1) * rng.nextRange(0.75, 1.35);
      const dest = pickDirectionalPoint(obs, spreadRadius, spreadAngle, clampPoint);
      cmds.push({ actor: self.id, type: 'move', x: dest.x, z: dest.z });
      actionWaitTicks = Math.max(4, Math.floor(sampleReaction() * 0.6));
      return cmds;
    }

    if (difficulty === 'easy' && self.mp < phongLoiSkill.mpCost && self.phongLoiCd === 0 && rng.chance(0.2)) {
      intendedKepNextCast = false;
      cmds.push({ actor: self.id, type: 'skill', skillId: phongLoiSkill.id });
      actionWaitTicks = sampleReaction();
      return cmds;
    }

    if (phongLoiReady) {
      if ((!tlcPers || !tlcRepositionedSinceAttack) && rng.chance(cfg.repositionChance)) {
        if (tlcPers) tlcRepositionedSinceAttack = true;
        const dest = pickRepositionDest(obs, dist, clampPoint, tlcPers);
        cmds.push({ actor: self.id, type: 'move', x: dest.x, z: dest.z });
        actionWaitTicks = tlcPers ? Math.floor(sampleReaction() * 0.7) : sampleReaction();
        return cmds;
      }
      const weaveNormal =
        cfg.normalAttackStyle === 'frequent'
          ? rng.chance(cfg.normalAttackRatio)
          : cfg.normalAttackStyle === 'mixed'
            ? rng.chance(cfg.normalAttackRatio)
            : self.kepBank === null && rng.chance(0.28);

      if (weaveNormal) {
        tlcRepositionedSinceAttack = false;
        cmds.push({ actor: self.id, type: 'skill', skillId: normalSkill.id });
        actionWaitTicks = sampleReaction();
        return cmds;
      }

      tlcRepositionedSinceAttack = false;
      intendedKepNextCast = canStartKepCast(obs);
      cmds.push({ actor: self.id, type: 'skill', skillId: phongLoiSkill.id });
      return cmds;
    }

    if (hasMpForSkill === false || self.phongLoiCd > 10) {
      if (rng.chance(cfg.normalAttackRatio)) {
        tlcRepositionedSinceAttack = false;
        cmds.push({ actor: self.id, type: 'skill', skillId: normalSkill.id });
        actionWaitTicks = sampleReaction();
        return cmds;
      }
      if ((!tlcPers || !tlcRepositionedSinceAttack) && rng.chance(cfg.repositionChance)) {
        if (tlcPers) tlcRepositionedSinceAttack = true;
        const dest = pickRepositionDest(obs, dist, clampPoint, tlcPers);
        cmds.push({ actor: self.id, type: 'move', x: dest.x, z: dest.z });
        actionWaitTicks = tlcPers ? Math.floor(sampleReaction() * 0.7) : sampleReaction();
        return cmds;
      }
    }

    actionWaitTicks = Math.max(2, Math.min(sampleReaction(), self.phongLoiCd || sampleReaction()));
    return cmds;
  };

  const nextCommandsFromObs = (rawObs: AiObservation): Command[] => {
    if (difficulty === 'hard') {
      return hardNextCommandsFromObs(rawObs);
    }
    return standardNextCommandsFromObs(rawObs);
  };

  const tlcSimpleCharacterCommands = (
    obs: AiObservation,
    allowKep: boolean,
    tlcPersonality?: TlcBotPersonality,
    clampFn: PointClampFn = tlcClampFn
  ): Command[] => {
    const { self, opponent } = obs;
    const cmds: Command[] = [];
    const potCmd = evaluatePotion(obs);
    if (potCmd) cmds.push(potCmd);
    prevSelfHp = self.hp;
    prevHpPotionCd = self.hpPotionCd;

    if (difficulty === 'normal' && self.characterId === 'ninja') {
      const stealthCmds = evalNinjaStealthCommands(
        self,
        obs.enemies,
        opponent,
        obs.arenaHalfSize,
        obs.obstacles,
        clampFn
      );
      if (stealthCmds !== null) {
        cmds.push(...stealthCmds);
        return cmds;
      }
    }

    if (self.targetId !== opponent.id) {
      cmds.push({ actor: self.id, type: 'target', targetId: opponent.id, autoAttack: false });
    }

    if (self.cast !== null) {
      if (allowKep) {
        const sk = getSkillFor({ characterId: self.characterId ?? DEFAULT_CHARACTER_ID }, self.cast.skillId);
        if (sk && sk.canKep && !self.cast.committed) {
          if (self.cast.tick === 0) {
            const kepProb = tlcPersonality ? clamp(0.35 + (tlcPersonality.boldness - 0.5) * 0.25, 0.15, 0.55) : 0.35;
            simplePlannedKep = rng.chance(kepProb);
          }
          if (simplePlannedKep && self.cast.tick === Math.max(0, sk.commitTick - 6)) {
            simplePlannedKep = false;
            const flankZ = tlcPersonality ? tlcPersonality.flankSign * 0.6 : 0;
            const safePt = clampFn(self.x + 0.05, self.z + flankZ);
            cmds.push({ actor: self.id, type: 'move', x: safePt.x, z: safePt.z });
          }
        }
      }
      return cmds;
    }

    if (simpleWait > 0) {
      simpleWait -= 1;
      return cmds;
    }
    const baseDelay = rng.nextInt(cfg.reactionDelayTicks[0], cfg.reactionDelayTicks[1]);
    simpleWait = tlcPersonality
      ? Math.max(1, baseDelay + Math.round((1 - tlcPersonality.boldness) * 4) - 2)
      : baseDelay;

    if (self.state === 'chase') {
      return cmds;
    }

    const dist = hypot2(opponent.x - self.x, opponent.z - self.z);
    if (self.characterId === 'daiPhu' && obs.allies.length > 0 && self.state !== 'move') {
      const minAllyD = minDistanceToAliveAllies(self.x, self.z, obs.allies);
      if (minAllyD > 3.6) {
        const nearestAlly = obs.allies.reduce((best, cur) =>
          hypot2(cur.x - self.x, cur.z - self.z) < hypot2(best.x - self.x, best.z - self.z) ? cur : best
        );
        const pt = clampFn(nearestAlly.x, nearestAlly.z);
        cmds.push({ actor: self.id, type: 'move', x: pt.x, z: pt.z });
        return cmds;
      }
    }
    if (
      tlcPersonality &&
      obs.allies.length > 0 &&
      self.state !== 'move' &&
      obs.tick - lastTlcCombatSepTick >= 20 &&
      minDistanceToAliveAllies(self.x, self.z, obs.allies) < TLC_ALLY_SEPARATION_RADIUS
    ) {
      lastTlcCombatSepTick = obs.tick;
      const charRange = getCharacter(self.characterId ?? DEFAULT_CHARACTER_ID).attackRange ?? 2.2;
      const desDist =
        charRange >= 8
          ? clamp(8.5 * tlcPersonality.preferredRangeScale, 7.2, 10.2)
          : charRange >= 4.5
            ? clamp(4.0 * tlcPersonality.preferredRangeScale, 3.2, charRange - 0.1)
            : clamp(1.35 * tlcPersonality.preferredRangeScale, 1.15, charRange - 0.05);
      const sepPt = pickDirectionalPoint(
        obs,
        desDist,
        tlcPersonality.flankSign * (tlcPersonality.flankAngleRad + 0.35),
        clampFn
      );
      cmds.push({ actor: self.id, type: 'move', x: sepPt.x, z: sepPt.z });
      return cmds;
    }

    const daiPhuCtx =
      self.characterId === 'daiPhu'
        ? {
            enemiesIn4m: obs.enemies.filter(
              (e) => e.state !== 'dead' && e.state !== 'respawnHidden' && e.hp > 0 && hypot2(e.x - self.x, e.z - self.z) <= suyNhuocRadiusOf(obs.mode)
            ).length,
            allyDebuffedIn4m:
              (self.poisonTicks ?? 0) > 0 ||
              (self.rootTicks ?? 0) > 0 ||
              (self.suyNhuocTicks ?? 0) > 0 ||
              obs.allies.some(
                (a) =>
                  a.state !== 'dead' &&
                  a.state !== 'respawnHidden' &&
                  a.hp > 0 &&
                  (a.isPoisoned || a.isRooted || a.isSuyNhuoc) &&
                  hypot2(a.x - self.x, a.z - self.z) <= giaiDocRadiusOf(obs.mode)
              ),
          }
        : undefined;
    const { pick, ready } = chooseSimpleSkillForCharacter(self, dist, opponent.isPoisoned ?? false, daiPhuCtx);
    if (pick && ready(pick)) {
      cmds.push({ actor: self.id, type: 'skill', skillId: pick });
    } else if (self.state === 'idle') {
      cmds.push({ actor: self.id, type: 'target', targetId: opponent.id, autoAttack: true });
    }
    return cmds;
  };

  const tlcPersonality = createTlcBotPersonality(seed, actorId);
  // Stagger first action slightly per bot while staying <= 12 ticks (preserves 25-tick Cung Thủ test)
  simpleWait = Math.min(12, tlcPersonality.reactionDelayOffset);
  const tlcClampFn: PointClampFn = (x, z) => clampSafeTlcPoint(x, z);
  const tlcHardOpts: CombatExecOpts = {
    skipTargetSelection: true,
    clampPoint: tlcClampFn,
    maxBaoDocNeighbors: 5,
    tlcPersonality,
  };
  const tlcStandardOpts: CombatExecOpts = {
    skipTargetSelection: true,
    clampPoint: tlcClampFn,
    tlcPersonality,
  };
  const dummyOppForPotion: AiOpponentView = {
    id: -1,
    teamId: 1,
    characterId: DEFAULT_CHARACTER_ID,
    x: 0,
    z: 0,
    facing: 0,
    hp: 1000,
    maxHp: 1000,
    mp: 300,
    maxMp: 300,
    state: 'idle',
    cast: null,
  };
  const tlcBrain = createTlcAiBrain({
    difficulty,
    actorId,
    seed,
    personality: tlcPersonality,
    execCombat(obs) {
      if (difficulty === 'hard') {
        return hardNextCommandsFromObs(obs, tlcHardOpts);
      }
      if ((obs.self.characterId ?? DEFAULT_CHARACTER_ID) !== DEFAULT_CHARACTER_ID) {
        return tlcSimpleCharacterCommands(obs, difficulty === 'normal', tlcPersonality);
      }
      return standardNextCommandsFromObs(obs, tlcStandardOpts);
    },
    evalPotionOnly(selfView, oppView, world) {
      const opp = oppView ?? dummyOppForPotion;
      const stubObs: AiObservation = {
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
        self: selfView,
        opponent: opp,
        allies: [],
        enemies: oppView ? [oppView] : [],
      };
      const cmd = evaluatePotion(stubObs);
      prevSelfHp = selfView.hp;
      prevHpPotionCd = selfView.hpPotionCd;
      return cmd;
    },
    resetCombatState: resetCombatShared,
  });

  function resetCombatShared(): void {
      wasFighting = false;
      releaseDefenseTicksLeft = 0;
      potionWaitTicks = null;
      trackedCastActive = false;
      trackedCastSkillId = null;
      trackedCastPrevTick = -1;
      plannedKepMoveTick = null;
      plannedNormalCancelTick = null;
      simpleWait = Math.min(12, tlcPersonality.reactionDelayOffset);
      simplePlannedKep = false;
      lastTlcCombatSepTick = -100;
      tlcRepositionedSinceAttack = false;
      cachedTeamPlan = null;
      duoFocusTargetId = null;
      ninjaStealthPurpose = null;
  }

  const tamLoBrain = createTamLoAiBrain({
    difficulty,
    actorId,
    seed,
    personality: tlcPersonality,
    execCombat(obs, clampPoint, managedCombat) {
      const hardOpts: CombatExecOpts = { ...tlcHardOpts, clampPoint, managedCombat };
      const stdOpts: CombatExecOpts = { ...tlcStandardOpts, clampPoint };
      // 16aq: Tam Lộ 'normal' = the old 'hard' bot, including the hard combat executor
      if (difficulty === 'hard' || difficulty === 'normal') {
        return hardNextCommandsFromObs(obs, hardOpts);
      }
      if ((obs.self.characterId ?? DEFAULT_CHARACTER_ID) !== DEFAULT_CHARACTER_ID) {
        return tlcSimpleCharacterCommands(obs, false, tlcPersonality, clampPoint);
      }
      return standardNextCommandsFromObs(obs, stdOpts);
    },
    resetCombatState: resetCombatShared,
  });

  const baseNextCommands = (world: World): Command[] => {
    if (world.config.mode === 'tamLo') {
      return tamLoBrain.nextCommands(world);
    }
    if (world.config.mode === 'theLucChien') {
      return tlcBrain.nextCommands(world);
    }
    if (difficulty !== 'hard') {
      const me = world.fighters.find((f) => f.id === actorId);
      if (me && me.characterId !== DEFAULT_CHARACTER_ID) return simpleCharacterCommands(world, me);
    }
    const obs = extractAiObservation(world, actorId);
    if (!obs) return [];
    return nextCommandsFromObs(obs);
  };

  /**
   * 16f F5 Kinh Công: sprint when travelling/chasing a far enemy (> 8m) or running away at low HP (< 30%) with an
   * enemy close. Deterministic (no RNG); instant buff so it never disturbs the bot's other commands. TLC normal/easy
   * bots are not allowed (the sim ignores the command too).
   */
  const kinhCongCommand = (world: World): Command | null => {
    if (world.phase !== 'fighting') return null;
    const me = world.fighters[actorId]?.id === actorId ? world.fighters[actorId] : world.fighters.find((f) => f.id === actorId);
    if (!me || me.state === 'dead' || me.state === 'respawnHidden' || me.hp <= 0) return null;
    if (me.tangHinhTicks > 0 || me.kinhCongTicks > 0 || (me.cooldowns.kinhCong ?? 0) > 0) return null;
    if (!getCharacter(me.characterId).skills.includes('kinhCong')) return null;
    if (world.config.mode === 'theLucChien' && (me.tier === 'normal' || me.tier === 'easy')) return null;
    if (me.state !== 'move' && me.state !== 'chase') return null;
    let nearest = Infinity;
    for (const f of world.fighters) {
      if (f.teamId === me.teamId || f.state === 'dead' || f.state === 'respawnHidden' || f.hp <= 0) continue;
      if (!isActorVisibleToTeam(world, f, me.teamId)) continue;
      const d = hypot2(f.x - me.x, f.z - me.z);
      if (d < nearest) nearest = d;
    }
    if (nearest === Infinity) return null;
    const fleeing = me.hp < me.maxHp * 0.3 && nearest < 8;
    if (nearest > 8 || fleeing) return { actor: me.id, type: 'skill', skillId: 'kinhCong' };
    return null;
  };

  /**
   * 91a/93b Quyền Sư F4 Cuồng Khí (hard/normal in Lôi Đài/TLC, normal in Tam Lộ; easy never uses it):
   * activate while HP >= 35% when starting combat (don't wait until near death since virtual HP = 40% current HP).
   * In Tam Lộ hard/superHard, `aiTamLo.ts` handles dive/focus-aware timing directly.
   */
  const cuongKhiCommand = (world: World): Command | null => {
    if (difficulty === 'easy' || world.phase !== 'fighting') return null;
    if (world.config.mode === 'tamLo' && difficulty === 'hard') return null;
    const me = world.fighters[actorId]?.id === actorId ? world.fighters[actorId] : world.fighters.find((f) => f.id === actorId);
    if (!me || me.state === 'dead' || me.state === 'respawnHidden' || me.hp <= 0) return null;
    if (me.level < (getSkill(CUONG_KHI_SKILL.id, world.config.mode)?.minLevel ?? 1)) return null;
    if (me.characterId !== 'quyenSu' || me.cuongKhiTicks > 0 || (me.cooldowns.cuongKhi ?? 0) > 0) return null;
    if (me.recallTicks > 0 || me.inv.invulnTicks > 0) return null;
    if (!getCharacter(me.characterId, world.config.balance, world.config.mode).skills.includes(CUONG_KHI_SKILL.id)) return null;
    const hpFrac = me.hp / Math.max(1, me.maxHp);
    if (hpFrac < 0.35 || hpFrac > 0.85) return null;
    let inHeroCombat = false;
    for (const f of world.fighters) {
      if (f.teamId === me.teamId || f.state === 'dead' || f.state === 'respawnHidden' || f.hp <= 0) continue;
      if (!isActorVisibleToTeam(world, f, me.teamId)) continue;
      if (hypot2(f.x - me.x, f.z - me.z) <= 10) {
        inHeroCombat = true;
        break;
      }
    }
    return inHeroCombat ? { actor: me.id, type: 'skill', skillId: CUONG_KHI_SKILL.id } : null;
  };

  return {
    difficulty,
    actorId,
    observeEvents(events: readonly SimEvent[]): void {
      tamLoBrain.observeEvents(events);
      for (const ev of events) {
        if (ev.type === 'roundStart' || (ev.type === 'death' && ev.actor === actorId)) {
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
      const cmds = baseNextCommands(world);
      const me = world.fighters[actorId]?.id === actorId ? world.fighters[actorId] : world.fighters.find((f) => f.id === actorId);
      if (me && me.characterId === 'ninja' && me.state !== 'dead' && me.state !== 'respawnHidden' && me.hp > 0) {
        if (me.tangHinhTicks > 0) {
          for (let i = cmds.length - 1; i >= 0; i -= 1) {
            const c = cmds[i]!;
            if (c.type === 'skill' && c.skillId === 'kinhCong') cmds.splice(i, 1);
          }
          return cmds;
        }
        if (
          difficulty !== 'easy' &&
          world.phase === 'fighting' &&
          (me.cooldowns.tangHinh ?? 0) === 0 &&
          me.rootTicks === 0 &&
          me.hp < me.maxHp * 0.35 &&
          (me.cast === null || !getSkillFor(me, me.cast.skillId, me.cast.targetId, me.cast.tocKich, world.config.mode)?.uninterruptible)
        ) {
          let nearVis = Infinity;
          for (const f of world.fighters) {
            if (f.teamId === me.teamId || f.state === 'dead' || f.state === 'respawnHidden' || f.hp <= 0) continue;
            if (!isActorVisibleToTeam(world, f, me.teamId)) continue;
            const d = hypot2(f.x - me.x, f.z - me.z);
            if (d < nearVis) nearVis = d;
          }
          if (nearVis <= 10) {
            ninjaStealthPurpose = 'retreat';
            const out: Command[] = cmds.filter((c) => c.type !== 'skill');
            out.push({ actor: me.id, type: 'skill', skillId: TANG_HINH_SKILL.id });
            return out;
          }
        }
      }
      const kc = kinhCongCommand(world);
      if (kc && !cmds.some((c) => c.type === 'skill' && c.skillId === 'kinhCong')) cmds.push(kc);
      const ck = cuongKhiCommand(world);
      if (ck && !cmds.some((c) => c.type === 'skill' && c.skillId === CUONG_KHI_SKILL.id)) cmds.push(ck);
      return cmds;
    },
    nextCommandsFromObs,
    getTamLoBrain: () => tamLoBrain,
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
