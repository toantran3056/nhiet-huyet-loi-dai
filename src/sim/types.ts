export interface ArenaObstacle {
  readonly x: number;
  readonly z: number;
  readonly r: number;
}

export interface SimConfig {
  readonly tickRate: number;
  readonly maxHp: number;
  readonly maxMp: number;
  readonly moveSpeed: number;
  readonly arenaHalfSize: number;
  readonly obstacles: readonly ArenaObstacle[];
  readonly spawnDistance: number;
  readonly hpPotionHeal: number;
  readonly mpPotionRestore: number;
  readonly potionCooldownTicks: number;
  readonly hpPotionsPerRound: number;
  readonly mpPotionsPerRound: number;
  readonly critChance: number;
  readonly critMultiplier: number;
  readonly evadeChance: number;
  readonly hitReactTicks: number;
  readonly kepWindowTicks: number;
  readonly kepBankExpireTicks: number;
  readonly countdownTicks: number;
  /** Online pre-round warm-up (movement only, clamped to team zone). 0 = disabled. */
  readonly warmupTicks: number;
  readonly roundEndWaitTicks: number;
  readonly rounds: number;
  readonly unlimitedMp: boolean;
}

export type TeamId = 0 | 1;

export interface FighterInit {
  readonly id?: number;
  readonly teamId?: TeamId;
  readonly name?: string;
  readonly x?: number;
  readonly z?: number;
  readonly maxHp?: number;
  readonly maxMp?: number;
  readonly hp?: number;
  readonly mp?: number;
  readonly moveSpeed?: number;
  readonly critChance?: number;
  readonly evadeChance?: number;
}

export interface SkillHitDef {
  readonly tick: number;
  readonly damage: number;
}

export interface SkillDef {
  readonly id: string;
  readonly duration: number;
  readonly commitTick: number;
  readonly range: number;
  readonly mpCost: number;
  readonly cooldown: number;
  readonly canKep: boolean;
  readonly hits: readonly SkillHitDef[];
}

export type Command =
  | { readonly actor: number; readonly type: 'move'; readonly x: number; readonly z: number }
  | {
      readonly actor: number;
      readonly type: 'target';
      readonly targetId: number;
      readonly autoAttack?: boolean;
    }
  | { readonly actor: number; readonly type: 'skill'; readonly skillId: string }
  | { readonly actor: number; readonly type: 'potion'; readonly kind: 'hp' | 'mp' };

export type KepLostReason = 'switch' | 'wrongTarget' | 'expire' | 'death' | 'whiff';

export interface KepBank {
  targetId: number;
  count: number;
  lastKepTick: number;
}

export type SimEvent =
  | { readonly type: 'roundStart'; readonly tick: number; readonly round: number }
  | {
      readonly type: 'roundEnd';
      readonly tick: number;
      readonly round: number;
      readonly winner: number | null;
      readonly winnerTeam?: TeamId | null;
    }
  | {
      readonly type: 'matchEnd';
      readonly tick: number;
      readonly winner: number | null;
      readonly winnerTeam?: TeamId | null;
      readonly scores: readonly [number, number];
    }
  | {
      readonly type: 'castStart';
      readonly tick: number;
      readonly actor: number;
      readonly targetId: number;
      readonly skillId: string;
    }
  | {
      readonly type: 'commit';
      readonly tick: number;
      readonly actor: number;
      readonly targetId: number;
      readonly skillId: string;
    }
  | {
      readonly type: 'hit';
      readonly tick: number;
      readonly actor: number;
      readonly targetId: number;
      readonly skillId: string;
      readonly dmg: number;
      readonly crit: boolean;
      readonly evaded: boolean;
      readonly hitIndex: number;
      readonly multiplier: number;
    }
  | {
      readonly type: 'kep';
      readonly tick: number;
      readonly actor: number;
      readonly targetId: number;
      readonly count: number;
    }
  | {
      readonly type: 'kepRelease';
      readonly tick: number;
      readonly actor: number;
      readonly targetId: number;
      readonly count: number;
      readonly multiplier: number;
    }
  | {
      readonly type: 'kepLost';
      readonly tick: number;
      readonly actor: number;
      readonly targetId: number;
      readonly reason: KepLostReason;
    }
  | { readonly type: 'whiff'; readonly tick: number; readonly actor: number; readonly skillId: string }
  | { readonly type: 'cancel'; readonly tick: number; readonly actor: number; readonly skillId: string }
  | { readonly type: 'queued'; readonly tick: number; readonly actor: number; readonly skillId: string }
  | { readonly type: 'noMp'; readonly tick: number; readonly actor: number; readonly skillId: string }
  | {
      readonly type: 'potion';
      readonly tick: number;
      readonly actor: number;
      readonly kind: 'hp' | 'mp';
      readonly amount: number;
    }
  | { readonly type: 'death'; readonly tick: number; readonly actor: number; readonly killerId: number | null };

export type FighterPhaseState = 'idle' | 'move' | 'chase' | 'startup' | 'recovery' | 'dead';

export interface ActiveCast {
  skillId: string;
  targetId: number;
  tick: number;
  committed: boolean;
}

export interface FighterState {
  id: number;
  teamId: TeamId;
  name: string;
  x: number;
  z: number;
  facing: number;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  moveSpeed: number;
  critChance: number | null;
  evadeChance: number | null;
  state: FighterPhaseState;
  targetId: number | null;
  autoAttack: boolean;
  moveTarget: { x: number; z: number } | null;
  rememberedMove: { x: number; z: number } | null;
  chaseSkillId: string | null;
  cast: ActiveCast | null;
  kepBank: KepBank | null;
  queuedSkillId: string | null;
  cooldowns: Record<string, number>;
  hpPotions: number;
  mpPotions: number;
  hpPotionCd: number;
  mpPotionCd: number;
  hitReactTicks: number;
  /** Whole-match counters (kept across rounds; part of snapshot/hash). */
  stats: FighterStats;
}

export interface FighterStats {
  kills: number;
  deaths: number;
  /** Total damage dealt (non-evaded) over the whole match. */
  damage: number;
  /** Largest kẹp bank count reached (longest successful kẹp chain). */
  bestKep: number;
}

export interface PendingHit {
  id: number;
  attackerId: number;
  targetId: number;
  skillId: string;
  hitIndex: number;
  triggerTick: number;
  baseDamage: number;
  multiplier: number;
  critChance: number;
}

export type MatchPhase = 'countdown' | 'warmup' | 'fighting' | 'roundEnd' | 'matchEnd';

export interface World {
  tick: number;
  round: number;
  phase: MatchPhase;
  phaseTicksLeft: number;
  roundStartEmitted: boolean;
  lastRoundDraw: boolean;
  scores: [number, number];
  winner: number | null;
  rngState: number;
  nextHitId: number;
  config: SimConfig;
  fighters: [FighterState, FighterState, ...FighterState[]];
  pendingHits: PendingHit[];
}
