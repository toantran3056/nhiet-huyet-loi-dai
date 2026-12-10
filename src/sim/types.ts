export type SimMatchMode = 'loiDai' | 'theLucChien';

export type FighterTier = 'human' | 'superHard' | 'hard' | 'normal' | 'easy';

export interface ArenaObstacle {
  readonly x: number;
  readonly z: number;
  readonly r: number;
}

export interface ArenaRect {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface ArenaWall {
  readonly axis: 'x' | 'z';
  readonly pos: number;
  readonly min: number;
  readonly max: number;
  readonly gateMin?: number;
  readonly gateMax?: number;
}

export interface ArenaBounds {
  readonly rects: readonly ArenaRect[];
  readonly walls: readonly ArenaWall[];
  readonly gateOpen: boolean;
}

export interface SimConfig {
  readonly mode: SimMatchMode;
  readonly tickRate: number;
  readonly maxMp: number;
  readonly moveSpeed: number;
  readonly arenaHalfSize: number;
  readonly arenaBounds?: ArenaBounds;
  readonly obstacles: readonly ArenaObstacle[];
  readonly spawnDistance: number;
  readonly hpPotionHeal: number;
  readonly mpPotionRestore: number;
  readonly potionCooldownTicks: number;
  readonly hpPotionsPerRound: number;
  readonly mpPotionsPerRound: number;
  readonly evadeChance: number;
  readonly hitReactTicks: number;
  readonly kepWindowTicks: number;
  readonly kepBankExpireTicks: number;
  readonly countdownTicks: number;
  /** Online pre-round warm-up (movement only, clamped to team zone). 0 = disabled. */
  readonly warmupTicks: number;
  readonly tlcWaitTicks: number;
  readonly tlcMatchTicks: number;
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
  readonly facing?: number;
  readonly maxHp?: number;
  readonly maxMp?: number;
  readonly hp?: number;
  readonly mp?: number;
  readonly moveSpeed?: number;
  readonly evadeChance?: number;
  /** Character id (defaults to Thiết Thương). */
  readonly characterId?: string;
  /** Fighter tier for Thế Lực Chiến scoring & superHard buffs (defaults to 'human'). */
  readonly tier?: FighterTier;
}

export interface SkillHitDef {
  readonly tick: number;
  readonly damage: number;
}

/** Alternative timing for a skill; one variant is picked per cast with the sim RNG (e.g. Ninja F1). */
export interface SkillVariantDef {
  /** Animation / VFX id of this variant. */
  readonly animId: string;
  readonly commitTick: number;
  readonly hits: readonly SkillHitDef[];
}

/** Non-damage effect resolved at commit. */
export type SkillEffect =
  | { readonly type: 'dash'; readonly stopDistance: number }
  | { readonly type: 'poison'; readonly maxHpCut: number; readonly durationTicks: number; readonly radius: number }
  | {
      readonly type: 'suyNhuoc';
      readonly radius: number;
      readonly durationTicks: number;
      readonly dmgMult: number;
      readonly vulnMult: number;
      readonly maxHpRatio: number;
    }
  | { readonly type: 'giaiDoc'; readonly radius: number }
  | { readonly type: 'kinhCong'; readonly durationTicks: number; readonly speedMult: number };

export interface SkillDef {
  readonly id: string;
  readonly duration: number;
  readonly commitTick: number;
  readonly range: number;
  /** Movement skills (e.g. dash) keep their own range even when the character has an attackRange override. */
  readonly fixedRange?: boolean;
  /** True when the skill radiates around the caster without requiring an enemy within skill range (e.g. F2 Suy Nhược, F3 Giải Độc). */
  readonly selfAoE?: boolean;
  /** True when the cast cannot be cancelled by player commands (move/target/skill/potion); only death stops it. */
  readonly uninterruptible?: boolean;
  /** 16f: instant self-buff applied on the command (no cast, no movement interruption; e.g. F5 Kinh Công). */
  readonly instantBuff?: boolean;
  readonly mpCost: number;
  readonly cooldown: number;
  readonly canKep: boolean;
  readonly hits: readonly SkillHitDef[];
  /** Per-cast random timing variants (replace commitTick/hits). */
  readonly variants?: readonly SkillVariantDef[];
  readonly effect?: SkillEffect;
  /** Visual hint for the presenter: 'arrow' = homing projectiles, 'beam' = ranged beam. */
  readonly visual?: 'arrow' | 'beam';
  /** Per-skill kẹp period length in ticks before the first hit (default: SimConfig.kepWindowTicks). */
  readonly kepWindowTicks?: number;
  /** Quyền sư: combo handling. 'build' = +1 combo at commit; 'spend' = beam bonus by combo, then reset. */
  readonly combo?: 'build' | 'spend';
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
      readonly evaded: boolean;
      readonly hitIndex: number;
      readonly multiplier: number;
      /** Set for proc-generated extra hits (e.g. 'nguTinh' side targets, 'crit' on boss normal). */
      readonly proc?: string;
      readonly crit?: boolean;
    }
  | {
      readonly type: 'proc';
      readonly tick: number;
      /** Caster (or passive owner); floating proc text is shown above this fighter. */
      readonly actor: number;
      readonly procId: string;
      readonly targetId: number;
      /** Optional heal / direct damage carried by special procs (e.g. Kiếm khách Hút Máu). */
      readonly heal?: number;
      readonly dmg?: number;
    }
  | {
      /** Quyền sư combo stack gained (count = new stack, 1..5). */
      readonly type: 'combo';
      readonly tick: number;
      readonly actor: number;
      readonly count: number;
    }
  | {
      /** Đao khách Nhiệt đan stack gained (+1 on landed non-kẹp F1 cast, max 10). */
      readonly type: 'nhietDan';
      readonly tick: number;
      readonly actor: number;
      readonly count: number;
    }
  | {
      /** Đao khách passive Phản đòn: reflects damage or debuff onto attacker without harming Đao khách. */
      readonly type: 'reflect';
      readonly tick: number;
      readonly actor: number;
      readonly attackerId: number;
      readonly dmg: number;
      readonly reflectedStatus?: 'root' | 'poison';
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
  | {
      /** A kẹp attempt on `actor` (the dodger) was dodged: the attempt does not count. */
      readonly type: 'kepDodge';
      readonly tick: number;
      readonly actor: number;
      readonly attackerId: number;
      readonly skillId: string;
    }
  | {
      /** A status was applied to `targetId` ('root' | 'poison' | 'suyNhuoc'). */
      readonly type: 'status';
      readonly tick: number;
      readonly actor: number;
      readonly targetId: number;
      readonly status: 'root' | 'poison' | 'suyNhuoc' | 'stagger';
    }
  | {
      /** A debuff status was cleansed from `targetId` (e.g. F3 Giải Độc removing poison/suyNhuoc/root). */
      readonly type: 'cleanse';
      readonly tick: number;
      readonly actor: number;
      readonly targetId: number;
      readonly status: 'poison' | 'suyNhuoc' | 'root';
    }
  | {
      readonly type: 'dash';
      readonly tick: number;
      readonly actor: number;
      readonly targetId: number;
      readonly fromX: number;
      readonly fromZ: number;
    }
  | { readonly type: 'whiff'; readonly tick: number; readonly actor: number; readonly skillId: string }
  | { readonly type: 'cancel'; readonly tick: number; readonly actor: number; readonly skillId: string }
  | { readonly type: 'queued'; readonly tick: number; readonly actor: number; readonly skillId: string }
  | { readonly type: 'noMp'; readonly tick: number; readonly actor: number; readonly skillId: string }
  | { readonly type: 'potion'; readonly tick: number; readonly actor: number; readonly kind: 'hp' | 'mp'; readonly amount: number; readonly auto?: boolean }
  | { readonly type: 'rageStart'; readonly tick: number; readonly actor: number }
  | { readonly type: 'rageEnd'; readonly tick: number; readonly actor: number }
  | { readonly type: 'tocKichStart'; readonly tick: number; readonly actor: number; readonly targetId: number }
  | { readonly type: 'tocKichEnd'; readonly tick: number; readonly actor: number }
  | { readonly type: 'death'; readonly tick: number; readonly actor: number; readonly killerId: number | null }
  | { readonly type: 'gateOpen'; readonly tick: number }
  | {
      readonly type: 'tlcEnd';
      readonly tick: number;
      readonly winnerTeam: TeamId | null;
      readonly scores: readonly [number, number];
      readonly reason?: TlcWinReason;
      readonly killerId?: number | null;
    }
  | { readonly type: 'respawnHidden'; readonly tick: number; readonly actor: number }
  | { readonly type: 'respawn'; readonly tick: number; readonly actor: number }
  | {
      readonly type: 'bossKill';
      readonly tick: number;
      readonly bossId: number;
      readonly bossKind: BossKind;
      readonly teamId: TeamId;
      readonly killerId: number | null;
      readonly killerTeam: TeamId;
      readonly points: number;
    }
  | {
      readonly type: 'bossRespawn';
      readonly tick: number;
      readonly bossId: number;
      readonly bossKind: BossKind;
      readonly teamId: TeamId;
    }
  | {
      readonly type: 'bossSkill';
      readonly tick: number;
      readonly bossId: number;
      readonly bossKind: BossKind;
      readonly skillId: 'longNham' | 'bangPhien';
      readonly x: number;
      readonly z: number;
    };

export type BossKind = 'large' | 'small';
export type BossPhaseState = 'idle' | 'move' | 'attack' | 'skill' | 'dead';
export type TlcWinReason = 'bossLarge' | 'points';

export interface BossAttackerRecord {
  id: number;
  lastHitTick: number;
}

export interface BossState {
  id: number;
  kind: BossKind;
  teamId: TeamId;
  characterId: 'bossTo' | 'bossNho';
  name: string;
  x: number;
  z: number;
  facing: number;
  homeX: number;
  homeZ: number;
  hp: number;
  maxHp: number;
  radius: number;
  moveSpeed: number;
  attackRange: number;
  state: BossPhaseState;
  targetId: number | null;
  actionTick: number;
  actionDealt: boolean;
  respawnTicks: number;
  hitReactTicks: number;
  streakActive: boolean;
  streakElapsed: number;
  streakGap: number;
  attackers: BossAttackerRecord[];
  rootTicks: number;
  poisonTicks: number;
  suyNhuocTicks: number;
  suyNhuocHpCut: number;
}

export type CombatTarget = FighterState | BossState;

export type FighterPhaseState = 'idle' | 'move' | 'chase' | 'startup' | 'recovery' | 'dead' | 'respawnHidden';

export interface ActiveCast {
  skillId: string;
  targetId: number;
  tick: number;
  committed: boolean;
  /** Proc ids rolled once at cast start; only take effect if the cast commits. */
  procs: string[];
  /** Random timing variant index (skills with `variants`), else 0. */
  variant: number;
  /** True when cast started under Ninja Tốc Kích (÷1.4 faster timing). */
  tocKich?: boolean;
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
  characterId: string;
  tier: FighterTier;
  evadeChance: number | null;
  state: FighterPhaseState;
  respawnTicks: number;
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
  /** Ticks until the sim may auto-drink an HP potion again (rate limit). */
  autoPotionCd: number;
  hitReactTicks: number;
  /** Whole-match counters (kept across rounds; part of snapshot/hash). */
  stats: FighterStats;
  /** Ticks left of root (cannot move). */
  rootTicks: number;
  /** Ticks left of the Bạo Độc maxHp cut (maxHp is reduced while > 0). */
  poisonTicks: number;
  /** Ninja: flat damage stored from a dodged skill, added to the next hit. */
  storedBonus: number;
  storedBonusTicks: number;
  /** Kiếm khách: pending flat bonus fraction for the next hit (after a dodge). */
  dodgeBuff: number;
  /** Quyền sư combo (0..5) and ticks until it expires. */
  combo: number;
  comboTicks: number;
  /** Đao khách Nhiệt đan stacks (0..10); persists across rounds/death/target switch, spent only on F2 commit. */
  nhietDan: number;
  /** Rage hit counter (0..39; hitting 40 triggers Nộ for 1800 ticks and resets to 0). */
  rageHits: number;
  /** Remaining ticks in Nộ state (0 = not raging; max 1800). */
  rageTicks: number;
  /** Ninja Tốc Kích: opponent id currently tracked for continuous hit streak (null if none). */
  tocKichTargetId: number | null;
  /** Ninja Tốc Kích: continuous elapsed ticks attacking `tocKichTargetId`. */
  tocKichElapsedTicks: number;
  /** Ninja Tốc Kích: ticks elapsed since the last hit on `tocKichTargetId`. */
  tocKichGapTicks: number;
  /** Ninja Tốc Kích: true while active against `tocKichTargetId`. */
  tocKichActive: boolean;
  /** Đại phu F2 Suy Nhược remaining ticks (>0 => -10% dmg dealt, -10% def, maxHp reduced by suyNhuocHpCut). */
  suyNhuocTicks: number;
  /** Exact maxHp cut currently applied by Suy Nhược while suyNhuocTicks > 0. */
  suyNhuocHpCut: number;
  /** Đại phu passive Hồi Xuân Trận remaining ticks (>0 => +8% base dmg, +8% def, +50 maxHp). */
  hoiXuanTicks: number;
  /** Consecutive ticks spent continuously inside an active ally Đại phu's 4m Hồi Xuân Trận zone (0..60). */
  hoiXuanZoneTicks: number;
  /** Boss Nhỏ defeat buff remaining ticks (>0 => +100 maxHp, +5% dmg, +5% def; 900 ticks). */
  bossBuffTicks: number;
  /** 16f F5 Kinh Công: remaining ticks of the x1.4 move-speed buff (0 = inactive). */
  kinhCongTicks: number;
  /** 16o Bách Phong: lowest HP seen since the current F1/F2 cast began (0 = not tracking): the lowest HP from 30 ticks (0.5s) before the cast start to cast tick 30; HP lost is read from it at commit. */
  bpLowHp: number;
  /** 16p Bách Phong: HP over the last 30 ticks as a rising min-queue, flat [tick, hp, tick, hp, ...]; front hp = lowest. */
  bpHpHist: number[];
}

export interface FighterStats {
  kills: number;
  deaths: number;
  /** Total damage dealt (non-evaded) over the whole match. */
  damage: number;
  /** Largest kẹp bank count reached (longest successful kẹp chain). */
  bestKep: number;
  /** Contribution points earned from kills in Thế Lực Chiến. */
  contribution: number;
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
  /** Flat damage added after the kẹp multiplier (proc bonuses). */
  bonus: number;
  /** Procs resolved when this hit lands (only set on the final hit of a cast). */
  procs: string[];
  /** Non-release daoPhap cast id: awards +1 Nhiệt đan once when any hit lands non-evaded. */
  grantGroupId?: number;
  /** Optional per-hit character dodge chance override (e.g. Quyền sư F3 combo >= 3 reduces dodge to 15%). */
  dodgeMult?: number;
  /** Shared cast group id for Kiếm khách Hút Máu (rolled once on the first landed hit of a cast). */
  hutMauGroupId?: number;
  /** Side-target ids that already rolled Hút Máu for this Ngũ Tinh cast. */
  hutMauSideExcluded?: number[];
  /** True when this hit bypasses dodge/evade rolls (e.g. post-dodge accumulated kẹp carry). */
  noDodge?: boolean;
  /** Side Ninja ids that already rolled and dodged this Ngũ Tinh cast. */
  nguTinhDodgedIds?: number[];
  /** Side Ninja ids that already rolled and failed to dodge this Ngũ Tinh cast. */
  nguTinhPassedIds?: number[];
  /** Optional proc label emitted on the resulting 'hit' SimEvent (e.g. 'nhatDiem'). */
  proc?: string;
  /** True when this pending hit only triggers resolveNguTinh at spear touch (never damages hit.targetId). */
  nguTinhOnly?: boolean;
}

export type MatchPhase = 'countdown' | 'warmup' | 'tlcWait' | 'fighting' | 'roundEnd' | 'matchEnd';

export interface TlcRosterPlayerInput {
  readonly id?: number;
  readonly teamId: TeamId;
  readonly characterId?: string;
  readonly name?: string;
}

export interface TlcRosterSlot {
  readonly id: number;
  readonly teamId: TeamId;
  readonly name: string;
  readonly characterId: string;
  readonly tier: FighterTier;
  readonly isHuman: boolean;
  readonly spawn: { readonly x: number; readonly z: number; readonly facing: number };
}

export interface World {
  tick: number;
  round: number;
  phase: MatchPhase;
  phaseTicksLeft: number;
  roundStartEmitted: boolean;
  lastRoundDraw: boolean;
  scores: [number, number];
  winner: number | null;
  winReason: TlcWinReason | null;
  rngState: number;
  nextHitId: number;
  config: SimConfig;
  fighters: [FighterState, FighterState, ...FighterState[]];
  bosses: BossState[];
  pendingHits: PendingHit[];
}

export interface ProcDef {
  readonly id: string;
  readonly skillId: string;
  readonly chance: number;
  /** Flat bonus as a fraction of the skill's BASE total damage (added together, not kẹp-multiplied). */
  readonly bonusPct?: number;
  /** Status applied to the target instead of damage ('root'). */
  readonly status?: 'root';
  /** 'exclusive' procs share one roll (at most one fires); 'independent' procs roll separately. */
  readonly group: 'exclusive' | 'independent';
}

export interface CharacterDef {
  readonly id: string;
  /** i18n key for the display name. */
  readonly nameKey: string;
  readonly maxHp: number;
  /** If set, overrides the range (m) of ALL this character's attacks (normal + skills). */
  readonly attackRange?: number;
  /** Replaces the shared normal attack (duration / commit / hits) for this character only. */
  readonly normal?: {
    readonly duration: number;
    readonly commitTick: number;
    readonly hits: readonly SkillHitDef[];
    readonly variants?: readonly SkillVariantDef[];
  };
  /** Client input hint: after an F1 cast ends the local player re-casts it until any other input (Ninja). */
  readonly autoRepeatF1?: boolean;
  /** 16l: the character has no normal attack of its own — auto attack / right-click / 'normal' commands cast F1 (Bách Phong). */
  readonly normalIsF1?: boolean;
  /** 16l: Bất tử passive — a lethal hit is survived with `hp` (scaled by the tier HP multiplier) at `chance` (Nộ/tier adjusted). */
  readonly undying?: { readonly chance: number; readonly hp: number };
  /** Skill ids for slots F1..F5 (null = empty). */
  readonly skills: readonly (string | null)[];
  readonly passives: readonly string[];
  readonly procs: readonly ProcDef[];
  /** Incoming-damage dodge passive: 'hit' rolls per hit, 'cast' once per incoming cast. */
  readonly dodge?: { readonly mode: 'hit' | 'cast'; readonly chance: number };
  /** Incoming-hit/status reflect passive chance (Đao khách Phản đòn). */
  readonly reflect?: { readonly chance: number };
  /** Passive lifesteal/counter-heal on first landed hit of a cast (Kiếm khách Hút Máu). */
  readonly lifesteal?: { readonly chance: number; readonly damageMult: number };
  /** False = listed but not selectable yet. */
  readonly available: boolean;
}
