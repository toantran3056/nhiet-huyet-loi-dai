export type SimMatchMode = 'loiDai' | 'theLucChien' | 'tamLo';

export type FighterTier = 'human' | 'superHard' | 'hard' | 'normal' | 'easy';

/** 16r: which character/skill number set a match uses ('v1' = "Hiện tại", 'v2' = "Mới (thử nghiệm)"). Lives in the world config. */
export type BalanceId = 'v1' | 'v2';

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
  /** 16r: character/skill number set ('v1' default). Part of the world config: snapshot, hashWorld (when 'v2') and wire. */
  readonly balance: BalanceId;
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
  /** Character id (defaults to Thương Khách). */
  readonly characterId?: string;
  /** 70 Tam Lộ: 2 chosen sub-skills (optional; defaults per hero in Tam Lộ). */
  readonly subSkills?: readonly [TamLoSubSkillId, TamLoSubSkillId];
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
  /** 107 Đại Phu F4: lightning on every living enemy hero. */
  | { readonly type: 'thienLoi' }
  | { readonly type: 'kinhCong'; readonly durationTicks: number; readonly speedMult: number }
  | { readonly type: 'tangHinh'; readonly durationTicks: number; readonly speedMult: number }
  | { readonly type: 'cuongKhi'; readonly durationTicks: number; readonly hpRatio: number; readonly speedMult?: number }
  | {
      readonly type: 'longQuyen';
      readonly durationTicks: number;
      readonly rangeBonus: number;
      readonly dmgMult: number;
      readonly hpRatio: number;
      readonly chanceBonus: number;
    };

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
  /** 91a: ground-aimed directional skill fired via the `aimSkill` command (e.g. Cung Thủ F2 Xuyên Vân Tiễn). */
  readonly aimSkill?: boolean;
  /** 92: minimum fighter level required to cast this skill (rejected cleanly below level). */
  readonly minLevel?: number;
  /** 92: true when the skill can only target a visible enemy hero (no auto-target, no minions/monsters/structures/wards). */
  readonly heroOnly?: boolean;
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
      /** 90a: true only when the player manually clicked/tapped the unit (allows locking a stealthed ninja in vision). */
      readonly clicked?: boolean;
    }
  | { readonly actor: number; readonly type: 'skill'; readonly skillId: string }
  /** 91a Tam Lộ: fire a ground-aimed directional skill (e.g. Cung Thủ F2 Xuyên Vân Tiễn) toward (x, z) on the 0.1m grid. */
  | { readonly actor: number; readonly type: 'aimSkill'; readonly skillId: string; readonly x: number; readonly z: number }
  | { readonly actor: number; readonly type: 'potion'; readonly kind: 'hp' | 'mp' }
  | { readonly actor: number; readonly type: 'recall' }
  /** 16am Tam Lộ shop: buy an item (or the potion) while at the home fountain / dead. */
  | { readonly actor: number; readonly type: 'buy'; readonly itemId: string }
  /** 16am Tam Lộ shop: sell the item in inventory slot `slot` (0..5) for 60%. */
  | { readonly actor: number; readonly type: 'sell'; readonly slot: number }
  /** 16am Tam Lộ: use the active item (T) or the Bình Kim Sang potion (H). */
  | { readonly actor: number; readonly type: 'useItem'; readonly kind: 'active' | 'potion' }
  /** 24a Tam Lộ: plant a Mắt canh (vision ward) at ground point (x, z) (0.1m grid). */
  | { readonly actor: number; readonly type: 'placeWard'; readonly x: number; readonly z: number }
  /** 70 Tam Lộ: activate sub-skill in slot 0 or 1 (optional ground point x/z or targetId). */
  | {
      readonly actor: number;
      readonly type: 'subSkill';
      readonly slot: 0 | 1;
      readonly x?: number;
      readonly z?: number;
      readonly targetId?: number;
    };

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
      /** 90a Ninja Độc tán pellet count changed (0..5). */
      readonly type: 'docTan';
      readonly tick: number;
      readonly actor: number;
      readonly count: number;
      readonly reason: 'attack' | 'kill' | 'spend';
    }
  | {
      /** 90a Ninja entered F4 Tàng Hình stealth. */
      readonly type: 'tangHinhStart';
      readonly tick: number;
      readonly actor: number;
      readonly durationTicks: number;
    }
  | {
      /** 90a Ninja left F4 Tàng Hình stealth. */
      readonly type: 'tangHinhEnd';
      readonly tick: number;
      readonly actor: number;
      readonly reason: 'expire' | 'damage' | 'action' | 'death';
    }
  | {
      /** 91a Cung Thủ F2 Xuyên Vân Tiễn launched a piercing arrow entity. */
      readonly type: 'bigArrowFire';
      readonly tick: number;
      readonly actor: number;
      readonly arrowId: number;
      readonly x: number;
      readonly z: number;
      readonly dx: number;
      readonly dz: number;
    }
  | {
      /** 91a Cung Thủ F2 Xuyên Vân Tiễn struck an enemy hero. */
      readonly type: 'bigArrowHit';
      readonly tick: number;
      readonly actor: number;
      readonly arrowId: number;
      readonly targetId: number;
      readonly x: number;
      readonly z: number;
    }
  | {
      /** 91a Cung Thủ F2 Xuyên Vân Tiễn arrow expired (hit or left arena bounds). */
      readonly type: 'bigArrowEnd';
      readonly tick: number;
      readonly arrowId: number;
    }
  | {
      /** 91a Cung Thủ level >= 8 Tam Lộ F1 Liên Tiễn spread arrows to secondary targets. */
      readonly type: 'arrowSpread';
      readonly tick: number;
      readonly actor: number;
      readonly targetIds: readonly number[];
    }
  | {
      /** 91a Quyền Sư F4 Cuồng Khí virtual HP buff started. */
      readonly type: 'cuongKhiStart';
      readonly tick: number;
      readonly actor: number;
      readonly amount: number;
    }
  | {
      /** 91a Quyền Sư F4 Cuồng Khí virtual HP buff ended. */
      readonly type: 'cuongKhiEnd';
      readonly tick: number;
      readonly actor: number;
      readonly reason: 'expire' | 'broken' | 'death';
    }
  | {
      /** 93a Thương Khách F2 Kim Long Quyển buff started. */
      readonly type: 'longQuyenStart';
      readonly tick: number;
      readonly actor: number;
      readonly hpBonus: number;
    }
  | {
      /** 93a Thương Khách F2 Kim Long Quyển buff ended. */
      readonly type: 'longQuyenEnd';
      readonly tick: number;
      readonly actor: number;
      readonly reason: 'expire' | 'death';
    }
  | {
      /** 93c Bách Phong F3 U Minh Cốt Trận toggled on or off. */
      readonly type: 'cotTranToggle';
      readonly tick: number;
      readonly actor: number;
      readonly active: boolean;
      readonly reason: 'manual' | 'lowHp' | 'death';
    }
  | {
      /** 107 Đại Phu F4 Thiên Lôi Chưởng started charging (strikes at `strikeTick` unless the caster dies). */
      readonly type: 'thienLoiStart';
      readonly tick: number;
      readonly actor: number;
      readonly strikeTick: number;
    }
  | {
      /** 107 Đại Phu F4 lightning bolt on one enemy hero. */
      readonly type: 'thienLoiStrike';
      readonly tick: number;
      readonly actor: number;
      readonly targetId: number;
      readonly x: number;
      readonly z: number;
    }
  | {
      /** 92 Kiếm Khách F2 Thiên Kiếm Giáng cast started (sword appears above target). */
      readonly type: 'skySwordStart';
      readonly tick: number;
      readonly actor: number;
      readonly targetId: number;
      readonly landTick: number;
    }
  | {
      /** 92 Kiếm Khách F2 Thiên Kiếm Giáng sword landed on the target. */
      readonly type: 'skySwordLand';
      readonly tick: number;
      readonly actor: number;
      readonly targetId: number;
      readonly x: number;
      readonly z: number;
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
      readonly status: 'root' | 'poison' | 'suyNhuoc' | 'stagger' | V2Debuff;
    }
  | {
      /** A debuff status was cleansed from `targetId` (e.g. F3 Giải Độc removing poison/suyNhuoc/root). */
      readonly type: 'cleanse';
      readonly tick: number;
      readonly actor: number;
      readonly targetId: number;
      readonly status: 'poison' | 'suyNhuoc' | 'root' | V2Debuff;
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
  | { readonly type: 'death'; readonly tick: number; readonly actor: number; readonly killerId: number | null; /** 16ak Tam Lộ: fighter assists on a fighter kill. */ readonly assists?: readonly number[] }
  | { readonly type: 'levelUp'; readonly tick: number; readonly actor: number; readonly level: number }
  /** 16am Tam Lộ gold from a last hit: floats "+N" above (x, z). reason: melee/ranged/siege/hero/tower. */
  | {
      readonly type: 'gold';
      readonly tick: number;
      readonly actor: number;
      readonly amount: number;
      readonly reason: string;
      readonly x: number;
      readonly z: number;
    }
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

/** 16s v2 debuffs (status / cleanse events). */
export type V2Debuff = 'camDuoc' | 'phaKhi' | 'phaThe' | 'chayMau';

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

export type TamLoLaneId = 'top' | 'mid' | 'bot';
export type TamLoStructureTier = 'outer' | 'inner' | 'nexus' | 'barracks';

export interface StructureState {
  id: number;
  structureKind: 'tower' | 'nexus' | 'barracks';
  tier: TamLoStructureTier;
  lane: TamLoLaneId | 'base';
  teamId: TeamId;
  characterId: 'tower' | 'nexus' | 'barracks';
  name: string;
  x: number;
  z: number;
  facing: number;
  hp: number;
  maxHp: number;
  radius: number;
  attackRange: number;
  attackCooldown: number;
  targetId: number | null;
  heatStacks: number;
  /** 16ao: barracks only - ticks left until a destroyed barracks is rebuilt (0 = none pending). */
  respawnTicks: number;
  hitReactTicks: number;
  poisonTicks: number;
  suyNhuocTicks: number;
  suyNhuocHpCut: number;
}

/** 'brute' (16an) = enlarged melee minion (x1.3 body, x4 HP, x2.2 dmg) spawned for the enemy of a team that lost a barracks. */
export type MinionKind = 'melee' | 'ranged' | 'siege' | 'brute';

export interface MinionState {
  id: number;
  minionKind: MinionKind;
  lane: TamLoLaneId;
  teamId: TeamId;
  characterId: 'minionMelee' | 'minionRanged' | 'minionSiege';
  x: number;
  z: number;
  facing: number;
  hp: number;
  maxHp: number;
  dmg: number;
  structureDmgMult: number;
  radius: number;
  moveSpeed: number;
  attackRange: number;
  waypointIndex: number;
  targetId: number | null;
  attackCooldown: number;
  retargetCooldown: number;
  returning: boolean;
  hitReactTicks: number;
  rootTicks: number;
  poisonTicks: number;
  suyNhuocTicks: number;
  suyNhuocHpCut: number;
  /** 74 Ninja Chảy Máu DoT on minions (0/omitted when inactive). */
  bleedTicks?: number;
  bleedDps?: number;
  bleedSrc?: number;
  /** 16ah Tam Lộ deterministic vision bitmask: bit 0 = Team 0, bit 1 = Team 1. Default 3. */
  visibleMask?: number;
  /** 16ah Tam Lộ remaining reveal ticks to [team 0, team 1]. */
  revealTicks?: [number, number];
}

export interface TamLoHeroAggroRecord {
  attackerId: number;
  victimId: number;
  attackerTeam: TeamId;
  tick: number;
}

export interface TamLoWorldState {
  elapsedTicks: number;
  waveCount: number;
  nextMinionId: number;
  heroAggro: TamLoHeroAggroRecord[];
  /** 16ak: fighter -> fighter damage log (10s) for assists. */
  assistLog: TamLoHeroAggroRecord[];
  /** 16am: 1 once the first hero kill ("Khai Huyết", +100 gold) has been paid. */
  firstBlood: number;
  /** 23b jungle: camp timers/modes and the living monsters. */
  camps: JungleCampState[];
  monsters: MonsterState[];
  nextMonsterId: number;
  /** 24a Mắt canh vision wards on the ground (oldest first) and the next ward id. */
  wards: TamLoWardState[];
  nextWardId: number;
}

/** 24a Mắt canh: a planted vision ward. `expireTick` is a `world.tick` value. 26a: `hp` = hits left (3; any enemy hero hit = 1). */
export interface TamLoWardState {
  id: number;
  teamId: TeamId;
  ownerId: number;
  x: number;
  z: number;
  expireTick: number;
  hp: number;
}

/** 23b Tam Lộ jungle: team id of neutral monsters (enemy of both teams, never an index into per-team arrays). */
export type JungleTeamId = 2;

/** 23b jungle monster kinds (camp letters: A coc, B sonTac, C huyetLang(+Nho), D ung(+Nho), E thucNhanHoa, F diNhan(+Nho), G bacHai, H viking, I daMieu). */
export type JungleMonsterKind =
  | 'coc'
  | 'sonTac'
  | 'huyetLang'
  | 'huyetLangNho'
  | 'ung'
  | 'ungNho'
  | 'thucNhanHoa'
  | 'diNhan'
  | 'diNhanNho'
  | 'bacHai'
  | 'viking'
  | 'daMieu';

/** 23b monster behaviour: idle at its slot, fighting, walking home after a leash reset (invulnerable), Dã miêu running. */
export type JungleMonsterPhase = 'idle' | 'fight' | 'return' | 'flee';

export interface MonsterDamagerRecord {
  id: number;
  tick: number;
}

/** 23b Tam Lộ neutral jungle monster (lives in `world.tamLo.monsters`). Static numbers come from `tamLo/jungle.ts`. */
export interface MonsterState {
  id: number;
  monsterKind: JungleMonsterKind;
  /** Index into TAM_LO_JUNGLE_CAMPS. */
  camp: number;
  /** Slot index inside the camp (home = camp centre + slot offset). */
  slot: number;
  teamId: JungleTeamId;
  characterId: 'monster';
  x: number;
  z: number;
  facing: number;
  hp: number;
  maxHp: number;
  /** 28: strength factor k fixed at spawn (junglePowerAt); max HP / damage = base x k. */
  power: number;
  radius: number;
  attackRange: number;
  moveSpeed: number;
  state: JungleMonsterPhase;
  targetId: number | null;
  /** Ticks until the next swing may start. */
  attackCooldown: number;
  /** world.tick of the last swing (-1 = never): renderer attack-anim trigger. */
  attackTick: number;
  /** Bắc hải cung chủ: ticks until the next 4m slam; world.tick of the last slam (-1 = never). */
  slamCooldown: number;
  slamTick: number;
  /** Dã miêu: current run-to point while fleeing. */
  fleeX: number;
  fleeZ: number;
  /** Heroes that damaged it, with the tick of their last damage (sorted by id). */
  damagers: MonsterDamagerRecord[];
  hitReactTicks: number;
  rootTicks: number;
  poisonTicks: number;
  suyNhuocTicks: number;
  suyNhuocHpCut: number;
  /** 74 Ninja Chảy Máu DoT on jungle monsters (0/omitted when inactive). */
  bleedTicks?: number;
  bleedDps?: number;
  bleedSrc?: number;
  /**
   * 27 fog: bit t set = team t sees this monster (bit 0 Blue, bit 1 Red). Recomputed with hero/minion vision every
   * TAM_LO_VISION_INTERVAL_TICKS (and on spawn); a monster swinging at a team's hero is always seen by that team.
   */
  visibleMask: number;
}

/** 23b per-camp state (index = TAM_LO_JUNGLE_CAMPS index). */
export interface JungleCampState {
  /** Ticks (fighting time) until the camp (re)spawns; 0 while its monsters are up. */
  respawnTicks: number;
  /** 0 = idle, 1 = fighting, 2 = walking home. */
  mode: 0 | 1 | 2;
  /** world.tick when a monster of the camp last took hero damage. */
  lastHitTick: number;
}

export type CombatTarget = FighterState | BossState;
export type AnyCombatTarget = CombatTarget | StructureState | MinionState | MonsterState;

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
  /** 91a: true when Cung Thủ level >= 8 Tam Lộ F1 Liên Tiễn rolled arrow spread at cast start. */
  spread?: boolean;
  /** 91a: unit aim direction locked when starting an `aimSkill` cast (e.g. Xuyên Vân Tiễn). */
  aimDx?: number;
  aimDz?: number;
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
  /** 91a: saved unit direction for a queued `aimSkill` (cleared on move / death / reset / dequeue). */
  queuedAim: { dx: number; dz: number } | null;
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
  /** Đao khách Nhiệt đan stacks (0..6); persists across rounds/death/target switch, spent only on F2 commit. */
  nhietDan: number;
  /** Tam Lộ Đao khách: ticks left before losing 1 Nhiệt đan (0 = inactive; reset on F1 cast). */
  nhietDanDecayTicks: number;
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
  /** 90a Ninja Độc tán pellets (0..5; persisted across death/respawn/rounds, reset on new match). */
  docTan: number;
  /** 90a Ninja Độc tán charge progress toward the next pellet (0..DOC_TAN_CHARGE_TICKS-1). */
  docTanTicks: number;
  /** 90a Ninja Độc tán pending gap ticks between consecutive basic attacks on `docTanLastTargetId` (0..30). */
  docTanGapTicks: number;
  /** 90a Ninja Độc tán target id tracked across short gaps between consecutive basic attacks. */
  docTanLastTargetId: number | null;
  /** 90a Ninja F4 Tàng Hình remaining stealth ticks (0 = visible). */
  tangHinhTicks: number;
  /** 90a Per-fighter click-lock on a stealthed enemy ninja (null = none; never shared with teammates). */
  clickLockId: number | null;
  /** 91a Quyền Sư F4 Cuồng Khí remaining virtual HP (absorbed before every other shield/HP). */
  cuongKhiAmount: number;
  /** 91a Quyền Sư F4 Cuồng Khí remaining duration ticks. */
  cuongKhiTicks: number;
  /** 93a Thương Khách F2 Kim Long Quyển remaining duration ticks (Tam Lộ only). */
  longQuyenTicks: number;
  /** 93a Exact maxHp / hp bonus currently added by Kim Long Quyển. */
  longQuyenHpBonus: number;
  /** 93c Bách Phong F3 U Minh Cốt Trận (Tam Lộ only) toggle active flag, pulse countdown, and drain phase. */
  cotTranOn: boolean;
  cotTranPulseCd: number;
  cotTranDrainPhase: number;
  /** 16o Bách Phong: lowest HP seen since the current F1/F2 cast began (0 = not tracking): the lowest HP from 30 ticks (0.5s) before the cast start to cast tick 30; HP lost is read from it at commit. */
  bpLowHp: number;
  /** 16p Bách Phong: HP over the last 30 ticks as a rising min-queue, flat [tick, hp, tick, hp, ...]; front hp = lowest. */
  bpHpHist: number[];
  /** 16r v2 Cung thủ Khiên Khí: current shield (max = CharacterDef.maxShield x TLC tier HP mult; 0 for everyone else). */
  shield: number;
  /** 16r v2 Cung thủ Uất Khí points (0..3). */
  uatKhi: number;
  /** 16r v2 Kiếm khách Tụ Kiếm dodges stored (0..3). 16s: with `tuKiemAmt` / `tuKiemTicks`. */
  tuKiem: number;
  /** 16s v2 Tụ Kiếm: flat damage stored from dodged hits (cap 600), spent by the first hit of the next cast. */
  tuKiemAmt: number;
  /** 16s v2 Tụ Kiếm: ticks until the stored amount expires (480, refreshed by each dodge). */
  tuKiemTicks: number;
  /** 16s v2 Cấm Dược: ticks left during which HP potions cannot be drunk (manual or automatic). */
  camDuocTicks: number;
  /** 16s v2 Phá Khí: ticks left with every passive / proc ability switched off. */
  phaKhiTicks: number;
  /** 16s v2 Phá Thể: ticks left with +15% damage taken. */
  phaTheTicks: number;
  /** 16s v2 Chiến Hồn: ticks left with +10% damage dealt and -10% damage taken. */
  chienHonTicks: number;
  /** 16s v2 Nộ tạm (from Khích Nộ): ticks left with +25% damage dealt and -25% damage taken. */
  noTamTicks: number;
  /** 16s v2 Thương Khách Tụ Lực: ticks left with +15% base damage dealt. */
  tuLucTicks: number;
  /** 16s v2 Chảy Máu: ticks left, HP lost every 60 ticks, and the fighter id credited with it. */
  bleedTicks: number;
  bleedDps: number;
  bleedSrc: number;
  /** 16s v2 Ninja Ấn Sát marks (0..5) and ticks until they expire (360). */
  anSat: number;
  anSatTicks: number;
  /** 16af Tam Lộ Recall channel remaining ticks (0 = inactive; counts down from 288 = 6s real). */
  recallTicks: number;
  /** 16ah Tam Lộ deterministic vision bitmask: bit 0 = Team 0, bit 1 = Team 1. Default 3. */
  visibleMask: number;
  /** 16ah Tam Lộ remaining reveal ticks to [team 0, team 1] (damaged enemy hero/structure -> 1.5s real). */
  revealTicks: [number, number];
  /** 16ak Tam Lộ level 1..18 (1 in every other mode). */
  level: number;
  /** 16ak Tam Lộ cumulative experience points. */
  xp: number;
  /** 16am Tam Lộ gold / inventory / item timers (inert outside tamLo). */
  inv: FighterItemState;
  /** 70 Tam Lộ 2-slot sub-skills state (present only in tamLo). */
  subSkills?: TamLoSubSkillState;
}

export type TamLoSubSkillId =
  | 'flash'
  | 'ghost'
  | 'heal'
  | 'barrier'
  | 'ignite'
  | 'exhaust'
  | 'cleanse'
  | 'teleport';

export interface TamLoSubSkillState {
  slots: [TamLoSubSkillId, TamLoSubSkillId];
  cooldowns: [number, number];
  ghostTicks: number;
  healSpeedTicks: number;
  healDebuffTicks: number;
  barrierTicks: number;
  barrierAmount: number;
  igniteTicks: number;
  igniteTotal: number;
  igniteSrc: number;
  exhaustTicks: number;
  cleanseTenacityTicks: number;
  tpChannelTicks: number;
  tpFlying: boolean;
  tpUpgraded: boolean;
  tpTargetX: number;
  tpTargetZ: number;
  tpLandSpeedTicks: number;
}

/** 16am per-fighter economy + item state (see src/sim/tamLo/items.ts). Timers are sim ticks. */
export interface FighterItemState {
  gold: number;
  /** Total gold earned (kills + passive + start), for the scoreboard. */
  goldEarned: number;
  /** Up to 6 item ids, in buy order. */
  slots: string[];
  /** Bình Kim Sang count (0..3). */
  potions: number;
  potionHealTicks: number;
  potionHealTotal: number;
  /** Kim Chung Tráo cooldown. */
  activeCd: number;
  /** Kim Chung Tráo invulnerability left. */
  invulnTicks: number;
  /** Hộ Mệnh Phù cooldown / shield / shield time. */
  phuCd: number;
  phuShield: number;
  phuShieldTicks: number;
  /** Ticks since last damaged by a hero or tower (Long Tâm Giáp). Capped. */
  calmTicks: number;
  /** Ticks since last combat (Phong Hành Hài). Capped. */
  idleTicks: number;
  /** Item max-HP bonus currently applied to maxHp. */
  hpBonus: number;
  /** Phá Giáp Chùy debuff on this fighter. */
  abStacks: number;
  abTicks: number;
  /** Độc Xà Châm poison on this fighter: ticks left, total damage, source id, re-apply cooldown. */
  venomTicks: number;
  venomTotal: number;
  venomSrc: number;
  venomIcd: number;
  /** Tán Huyết Phấn debuff (-40% healing) ticks left. */
  healCutTicks: number;
  /** Fractional HP carried by cut over-time heals (deterministic rounding). */
  healCarry: number;
  /** Consecutive hero kills since the last death. */
  streak: number;
  /** 23b jungle buffs (ticks left): Xanh (cooldowns +25% speed), Đỏ (burn/slow/regen), Hàn Băng, Viking, Mắt soi sáng (I1 / I2 camp). */
  buffBlue: number;
  buffRed: number;
  buffIce: number;
  buffViking: number;
  /** Max-HP bonus currently applied by Buff Viking. */
  vikingHp: number;
  eye1: number;
  eye2: number;
  /** Buff Đỏ effects ON this hero: burn ticks left / total / source hero, per-target re-apply cooldown, slow ticks. */
  burnTicks: number;
  burnTotal: number;
  burnSrc: number;
  burnIcd: number;
  slowTicks: number;
  /** 107: Đại Phu F4 lightning slow (-15% move speed) remaining ticks. */
  shockTicks: number;
  /** 24a Mắt canh wards carried (0..2), separate from the potions. */
  wards: number;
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
  /** 26a Tam Lộ hero-kill assists. */
  assists: number;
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
  /** 16s v2: shared id of the cast whose once-per-cast on-hit abilities (Cấm Dược, Phá Khí, ...) are still unrolled. */
  fxGroupId?: number;
  /** 19a (Tam Lộ ranged projectiles): tracked projectile world coords for in-flight wall collision. */
  projX?: number;
  projZ?: number;
  /** 91a: transient flag when `baseDamage` already includes the shooter's release-time multipliers. */
  preScaledAttacker?: boolean;
}

export type MatchPhase = 'countdown' | 'warmup' | 'tlcWait' | 'fighting' | 'roundEnd' | 'matchEnd';

export interface TlcRosterPlayerInput {
  readonly id?: number;
  readonly teamId: TeamId;
  readonly characterId?: string;
  readonly name?: string;
  readonly subSkills?: readonly [TamLoSubSkillId, TamLoSubSkillId];
}

export interface TlcRosterSlot {
  readonly id: number;
  readonly teamId: TeamId;
  readonly name: string;
  readonly characterId: string;
  readonly tier: FighterTier;
  readonly isHuman: boolean;
  readonly spawn: { readonly x: number; readonly z: number; readonly facing: number };
  readonly subSkills?: readonly [TamLoSubSkillId, TamLoSubSkillId];
}

/** 91a: piercing skillshot arrow launched by Cung Thủ F2 Xuyên Vân Tiễn (Tam Lộ only). */
export interface BigArrowState {
  id: number;
  ownerId: number;
  teamId: TeamId;
  x: number;
  z: number;
  dx: number;
  dz: number;
  speed: number;
  baseDamage: number;
  bonus: number;
  atkMult: number;
  /** 93a Origin point where the arrow was fired (portion behind spawn never hits). */
  spawnX: number;
  spawnZ: number;
  /** 93a Sim ticks elapsed since fire (controls visual & hitbox growth over 0.28s real). */
  ageTicks: number;
}

/** 93c: Remnant U Minh Cốt Trận zone left behind when Bách Phong dies while active (Tam Lộ only, max 1 per ownerId). */
export interface CotTranZoneState {
  id: number;
  ownerId: number;
  teamId: TeamId;
  x: number;
  z: number;
  level: number;
  ticksLeft: number;
  pulseCd: number;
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
  structures: StructureState[];
  minions: MinionState[];
  tamLo: TamLoWorldState | null;
  pendingHits: PendingHit[];
  /** 91a: active piercing Xuyên Vân Tiễn arrows (empty outside Tam Lộ or when none are flying). */
  bigArrows: BigArrowState[];
  /** 91a: monotonically increasing id for `bigArrows`. */
  nextBigArrowId: number;
  /** 93c: active remnant U Minh Cốt Trận zones (empty outside Tam Lộ or when none remain). */
  cotTranZones: CotTranZoneState[];
  /** 93c: monotonically increasing id for `cotTranZones`. */
  nextCotTranZoneId: number;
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
  /** 16r: bonus fraction used instead of `bonusPct` while the caster is in Nộ (Quyền sư Nộ Chưởng). */
  readonly rageBonusPct?: number;
  /** 16r: chance used instead of `chance` for Chưởng at combo >= 4 (Nộ Chưởng). */
  readonly highChance?: number;
  /** 16r: only counts when the caster already holds at least this many combo stacks at cast start (Quyền sư Chân Vũ on F2). */
  readonly needCombo?: number;
  /** 16r: upgrade of proc `upgradeOf`: rolled only after that proc fired; its `bonusPct` then replaces the parent's. */
  readonly upgradeOf?: string;
  /** 16r: flat bonus = this fraction of the caster's own max HP (Huyết Tiễn). */
  readonly maxHpPct?: number;
  /** 16r: only counts when the target is this character id (Khắc Chế). */
  readonly vsChar?: string;
  /** 16r: Nhất Điểm spear bonus as a fraction of the cast's base total (replaces the fixed v1 constant). */
  readonly spearBonusPct?: number;
  /** 16s: committing the cast with this proc gives the caster a damage buff (Thương Khách Tụ Lực). */
  readonly selfBuff?: { readonly ticks: number; readonly dmgPct: number };
}

/** 16s v2: ability rolled once per cast on its first landed hit (see onCastLanded in combat.ts). */
export interface OnHitFxDef {
  readonly id: 'camDuoc' | 'phaKhi' | 'phaThe' | 'chienHon' | 'khichNo' | 'anSat';
  /** Base chance (0..1); `anSat` ignores it (a guaranteed mark). */
  readonly chance: number;
  /** Only casts of this skill roll it (Ấn Sát: 'nhatKich'). */
  readonly skillId?: string;
}

/** 16r: incoming-damage passive. `mult` multiplies the hit (0 = immune). Rolled after evasion, in list order. */
export interface DefenseDef {
  readonly id: string;
  readonly chance: number;
  readonly mult: number;
  /** Only against attackers of this character id (Cung thủ vs Đao khách). */
  readonly vsChar?: string;
  /** Only when the hit's damage is above this fraction of the victim's current HP (Kim Thân). */
  readonly minDmgHpFrac?: number;
}

/** 16r: heal after taking a hit (Hồi Huyết / Hồi Khí). */
export interface HealOnHitDef {
  readonly id: string;
  readonly chance: number;
  /** Heal = ratio x damage received (after reductions, before the shield split). */
  readonly ratio: number;
  readonly maxHeal?: number;
  /** Only while HP (before the hit) is below this fraction of max HP. */
  readonly belowHpFrac?: number;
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
  readonly undying?: { readonly chance: number; readonly hp: number; /** 16r: popup/proc id (default 'batTu'). */ readonly procId?: string };
  /** Skill ids for slots F1..F5 (null = empty). */
  readonly skills: readonly (string | null)[];
  readonly passives: readonly string[];
  readonly procs: readonly ProcDef[];
  /** Incoming-damage dodge passive: 'hit' rolls per hit, 'cast' once per incoming cast. */
  readonly dodge?: {
    readonly mode: 'hit' | 'cast';
    readonly chance: number;
    /** 16r: what a dodge gives. 'dodgeBuff' (default) = v1 +30% next hit; 'tuKiem' = Tụ Kiếm stack; 'none'. */
    readonly reward?: 'dodgeBuff' | 'tuKiem' | 'none';
    /** 16s: fraction of the dodged cast's damage stored for the next hit (cast-mode dodges; default 1). */
    readonly storeMult?: number;
    /** 16r: also pop this proc text on a dodge (Ảo Ảnh). */
    readonly procId?: string;
  };
  /** Incoming-hit/status reflect passive chance (Đao khách Phản đòn). */
  readonly reflect?: {
    readonly chance: number;
    /** 16r Phản Chấn: when a reflect fires, `chance` to multiply the reflected damage by `mult`. */
    readonly boost?: { readonly id: string; readonly chance: number; readonly mult: number };
    /** 16s: when a hit is reflected the reflector still takes this fraction of it (Đao khách v2: 0.5). */
    readonly selfTakeMult?: number;
  };
  /** 16r: shield pool (Cung thủ). `maxShield` is scaled by the TLC tier HP multiplier. */
  readonly maxShield?: number;
  readonly shield?: {
    readonly id: string;
    /** Fraction of every incoming damage taken by the shield first. */
    readonly absorb: number;
    readonly regenPerSec: number;
    readonly rageRegenMult: number;
    readonly refill: { readonly id: string; readonly chance: number; readonly belowFrac: number };
    /** 16s: while in Nộ the shield cap is multiplied by `rageMaxMult`; `rageBurst` (x tier HP mult) is added on entering Nộ. */
    readonly rageMaxMult?: number;
    readonly rageBurst?: number;
  };
  /** 16s v2: once-per-cast abilities rolled on the first landed hit of every cast. */
  readonly onHit?: readonly OnHitFxDef[];
  /** 16r: incoming-damage passives (immune / % reductions). */
  readonly defenses?: readonly DefenseDef[];
  /** 16r: heal after being hit. */
  readonly healOnHit?: readonly HealOnHitDef[];
  /** 16r Uất Khí (Cung thủ): points gained when hit; at `max` the next cast is spent for +bonusPct damage. */
  readonly uatKhi?: { readonly id: string; readonly chance: number; readonly max: number; readonly bonusPct: number };
  /** 16r Quần Chiến (Cung thủ): +perEnemy of base damage per living enemy within radius, capped at maxEnemies. */
  readonly quanChien?: { readonly id: string; readonly radius: number; readonly perEnemy: number; readonly maxEnemies: number };
  /** 16r Hút Máu v2: on every landed hit, `chance` to heal ratio x the damage just dealt. */
  readonly leech?: { readonly chance: number; readonly ratio: number };
  /** 16r Khí Nộ: on a landed hit while not in Nộ, `chance` to add `hits` to the own Nộ counter. */
  readonly rageGain?: { readonly id: string; readonly chance: number; readonly hits: number };
  /** 16r Tỉnh Nộ: when hit while not in Nộ, `chance` to enter Nộ immediately. */
  readonly rageOnHit?: { readonly id: string; readonly chance: number };
  /** 16r Quyền sư Nộ: hits taken count `hitWeight` toward Nộ; while in Nộ damage dealt x dealtMult and taken x takenMult. */
  readonly rage?: { readonly hitWeight: number; readonly dealtMult: number; readonly takenMult: number };
  /** 16r Khóa Chân: when an attack of this character is dodged, `chance` to root the target for `rootTicks`. */
  readonly dodgePunish?: { readonly id: string; readonly chance: number; readonly rootTicks: number };
  /** Passive lifesteal/counter-heal on first landed hit of a cast (Kiếm khách Hút Máu). */
  readonly lifesteal?: { readonly chance: number; readonly damageMult: number };
  /** False = listed but not selectable yet. */
  readonly available: boolean;
}
