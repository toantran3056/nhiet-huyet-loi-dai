import { TAM_LO_ARENA_HALF_SIZE, TAM_LO_OBSTACLES } from './tamLo/mapConfig';
import type { ArenaObstacle, ArenaRect, ArenaWall, FighterTier, SimConfig, SimMatchMode } from './types';

/** Fixed simulation tick rate (Hz) defined by PLAN. */
export const SIM_TICK_RATE = 60;
/** Nominal (speed 1.0) tick length. Use getTickMs() for wall-clock pacing. */
export const SIM_TICK_MS = 1000 / SIM_TICK_RATE;

/**
 * Global game speed = time dilation. The sim keeps identical tick logic/numbers; only the
 * wall-clock time per tick changes: (1000/60)/speed ms. 1.0 = normal. Server is the source of
 * truth online (sent in MATCH_START); offline reads `?speed=`.
 */
/** Chosen pace for real play (offline default + server default unless GAME_SPEED env overrides). */
export const DEFAULT_GAME_SPEED = 0.8;
export const GAME_SPEED_MIN = 0.5;
export const GAME_SPEED_MAX = 1.0;
let gameSpeed = 1;
export function clampGameSpeed(v: number): number {
  if (!Number.isFinite(v)) return 1;
  return Math.min(GAME_SPEED_MAX, Math.max(GAME_SPEED_MIN, v));
}
export function getGameSpeed(): number {
  return gameSpeed;
}
export function setGameSpeed(v: number): void {
  gameSpeed = clampGameSpeed(v);
}
/** Wall-clock ms per sim tick at the current game speed. */
export function getTickMs(): number {
  return SIM_TICK_MS / gameSpeed;
}
/**
 * 108: in Tam Lộ every stated time (cooldowns, effect durations) is real seconds. Constants written at 60 ticks per second go
 * through this; constants already built on TAM_LO_TICKS_PER_REAL_SEC must not. Other modes keep the constant as it is.
 */
export function modeTicks(mode: SimMatchMode | undefined, ticks: number): number {
  return mode === 'tamLo' ? Math.round(ticks * DEFAULT_GAME_SPEED) : ticks;
}
/** 108: ticks per displayed second of a mode (Tam Lộ shows real seconds). */
export function ticksPerShownSecond(mode: SimMatchMode | undefined): number {
  return modeTicks(mode, SIM_TICK_RATE);
}
export const MAX_FIGHTERS = 10;
export const TLC_MAX_FIGHTERS = 36;
export const TLC_TEAM_SIZE = 18;
export const TLC_WAIT_TICKS = 600;
/** 16c: exactly 9 real minutes at the default 0.8 game speed (540 s × 60 ticks × 0.8 = 25920 base ticks). */
export const TLC_MATCH_REAL_SECONDS = 9 * 60;
export const TLC_MATCH_TICKS = Math.round(TLC_MATCH_REAL_SECONDS * SIM_TICK_RATE * DEFAULT_GAME_SPEED);
export const TLC_RESPAWN_DEAD_TICKS = 240;
export const TLC_RESPAWN_HIDDEN_TICKS = 240;
export const TLC_BOT_RESPAWN_HIDDEN_TICKS = 480;

export const TLC_EASY_HP_MULT = 0.3;
export const TLC_EASY_DMG_MULT = 0.3;
export const TLC_NORMAL_HP_MULT = 0.5;
export const TLC_NORMAL_DMG_MULT = 0.5;
export const TLC_SUPER_HARD_HP_MULT = 1.2;
export const TLC_SUPER_HARD_DMG_MULT = 1.15;
export const TLC_SUPER_HARD_CHANCE_BONUS = 0.05;

export const TLC_TIER_HP_MULT: Readonly<Record<FighterTier, number>> = {
  human: 1,
  superHard: TLC_SUPER_HARD_HP_MULT,
  hard: 1,
  normal: TLC_NORMAL_HP_MULT,
  easy: TLC_EASY_HP_MULT,
};

export const TLC_TIER_DMG_MULT: Readonly<Record<FighterTier, number>> = {
  human: 1,
  superHard: TLC_SUPER_HARD_DMG_MULT,
  hard: 1,
  normal: TLC_NORMAL_DMG_MULT,
  easy: TLC_EASY_DMG_MULT,
};

/** Hidden respawn duration at rally point X in Thế Lực Chiến: 4s (240) for humans, 8s (480) for bots. */
export function tlcRespawnHiddenTicks(tier: FighterTier): number {
  return tier === 'human' ? TLC_RESPAWN_HIDDEN_TICKS : TLC_BOT_RESPAWN_HIDDEN_TICKS;
}

export const TLC_TIER_POINTS: Readonly<Record<FighterTier, number>> = {
  human: 25,
  superHard: 25,
  hard: 15,
  normal: 5,
  easy: 3,
};

export const TLC_FIGHTER_RADIUS = 0.45;
/** Half-thickness (m) of fortress stone wall plinth base (1.32m wall plinth width / 2). */
export const TLC_WALL_HALF_THICKNESS = 0.66;
/** Required center clearance (m) from any wall centerline to fighter center: half wall thickness + fighter radius. */
export const TLC_WALL_CLEARANCE = TLC_WALL_HALF_THICKNESS + TLC_FIGHTER_RADIUS;

export const TLC_MAIN_RECT: ArenaRect = { minX: -37.5, maxX: 37.5, minZ: -22.5, maxZ: 22.5 };
export const TLC_LEFT_WAIT_RECT: ArenaRect = { minX: -57.5, maxX: -37.5, minZ: -12.5, maxZ: 12.5 };
export const TLC_RIGHT_WAIT_RECT: ArenaRect = { minX: 37.5, maxX: 57.5, minZ: -12.5, maxZ: 12.5 };
export const TLC_GATE_HALF_WIDTH = 3.5;
/** Passable Z half-width through open gate piers (3.5m pier inner face - fighter radius). */
export const TLC_GATE_PASS_HALF_Z = TLC_GATE_HALF_WIDTH - TLC_FIGHTER_RADIUS;
export const TLC_RALLY_X = 47.5;

/**
 * Walkable rectangles accounting for wall inner face thickness and fighter body radius:
 * - Outer perimeter walls sit immediately outside the spec boundary (center at edge + 0.66m),
 *   putting their inner faces on the spec edge and walkable margin at edge - 0.45m.
 * - Divider walls & gate piers sit on x = +-37.5 with half-thickness 0.66m, keeping fighters
 *   >= 0.66m + 0.45m = 1.11m away from +-37.5 except through the open gate corridor.
 */
export const TLC_LEFT_WAIT_WALK_RECT: ArenaRect = {
  minX: TLC_LEFT_WAIT_RECT.minX + TLC_FIGHTER_RADIUS,
  maxX: TLC_LEFT_WAIT_RECT.maxX - TLC_WALL_CLEARANCE,
  minZ: TLC_LEFT_WAIT_RECT.minZ + TLC_FIGHTER_RADIUS,
  maxZ: TLC_LEFT_WAIT_RECT.maxZ - TLC_FIGHTER_RADIUS,
};
export const TLC_MAIN_WALK_RECT: ArenaRect = {
  minX: TLC_MAIN_RECT.minX + TLC_WALL_CLEARANCE,
  maxX: TLC_MAIN_RECT.maxX - TLC_WALL_CLEARANCE,
  minZ: TLC_MAIN_RECT.minZ + TLC_FIGHTER_RADIUS,
  maxZ: TLC_MAIN_RECT.maxZ - TLC_FIGHTER_RADIUS,
};
export const TLC_RIGHT_WAIT_WALK_RECT: ArenaRect = {
  minX: TLC_RIGHT_WAIT_RECT.minX + TLC_WALL_CLEARANCE,
  maxX: TLC_RIGHT_WAIT_RECT.maxX - TLC_FIGHTER_RADIUS,
  minZ: TLC_RIGHT_WAIT_RECT.minZ + TLC_FIGHTER_RADIUS,
  maxZ: TLC_RIGHT_WAIT_RECT.maxZ - TLC_FIGHTER_RADIUS,
};
export const TLC_LEFT_GATE_CORRIDOR_RECT: ArenaRect = {
  minX: TLC_LEFT_WAIT_WALK_RECT.maxX,
  maxX: TLC_MAIN_WALK_RECT.minX,
  minZ: -TLC_GATE_PASS_HALF_Z,
  maxZ: TLC_GATE_PASS_HALF_Z,
};
export const TLC_RIGHT_GATE_CORRIDOR_RECT: ArenaRect = {
  minX: TLC_MAIN_WALK_RECT.maxX,
  maxX: TLC_RIGHT_WAIT_WALK_RECT.minX,
  minZ: -TLC_GATE_PASS_HALF_Z,
  maxZ: TLC_GATE_PASS_HALF_Z,
};

export const TLC_CLOSED_RECTS: readonly ArenaRect[] = [
  TLC_LEFT_WAIT_WALK_RECT,
  TLC_MAIN_WALK_RECT,
  TLC_RIGHT_WAIT_WALK_RECT,
];

export const TLC_OPEN_RECTS: readonly ArenaRect[] = [
  TLC_LEFT_WAIT_WALK_RECT,
  TLC_LEFT_GATE_CORRIDOR_RECT,
  TLC_MAIN_WALK_RECT,
  TLC_RIGHT_GATE_CORRIDOR_RECT,
  TLC_RIGHT_WAIT_WALK_RECT,
];

export const TLC_RECTS: readonly ArenaRect[] = TLC_OPEN_RECTS;

export const TLC_WALLS: readonly ArenaWall[] = [
  {
    axis: 'x',
    pos: -37.5,
    min: -22.5,
    max: 22.5,
    gateMin: -TLC_GATE_PASS_HALF_Z,
    gateMax: TLC_GATE_PASS_HALF_Z,
  },
  {
    axis: 'x',
    pos: 37.5,
    min: -22.5,
    max: 22.5,
    gateMin: -TLC_GATE_PASS_HALF_Z,
    gateMax: TLC_GATE_PASS_HALF_Z,
  },
];

/** 15c: Thế Lực Chiến Boss constants (timings in 60Hz base ticks). */
export const TLC_BOSS_ID_BASE = 100;
export const TLC_BOSS_IDS = {
  leftLarge: 100,
  leftSmall: 101,
  rightLarge: 102,
  rightSmall: 103,
} as const;

export const BOSS_LARGE_MAX_HP = 120000;
export const BOSS_LARGE_DMG = 600;
export const BOSS_LARGE_CRIT = 1000;
export const BOSS_LARGE_AOE_TOTAL = 3500;
export const BOSS_LARGE_SCALE = 2.0;
export const BOSS_LARGE_RADIUS = TLC_FIGHTER_RADIUS * BOSS_LARGE_SCALE; // 0.90m
export const BOSS_LARGE_RANGE = 3.6;
export const BOSS_LARGE_HOME_X = 54.0;

export const BOSS_SMALL_MAX_HP = 18000;
export const BOSS_SMALL_DMG = 400;
export const BOSS_SMALL_CRIT = 750;
export const BOSS_SMALL_AOE_TOTAL = 1500;
export const BOSS_SMALL_AOE_RADIUS = 10;
export const BOSS_SMALL_SCALE = 1.5;
export const BOSS_SMALL_RADIUS = TLC_FIGHTER_RADIUS * BOSS_SMALL_SCALE; // 0.675m
export const BOSS_SMALL_RANGE = 2.25;
export const BOSS_SMALL_RESPAWN_TICKS = 2100; // 35s
export const BOSS_SMALL_KILL_POINTS = 150;

export const BOSS_MOVE_SPEED = 7.0;
export const BOSS_NORMAL_DURATION = 180; // 3s
export const BOSS_LARGE_NORMAL_HIT_TICK = 92;
export const BOSS_SMALL_NORMAL_HIT_TICK = 74;
export const BOSS_AOE_DURATION = 180; // 3s
export const BOSS_LARGE_AOE_HIT_TICK = 106;
export const BOSS_SMALL_AOE_HIT_TICK = 78;
export const BOSS_CRIT_CHANCE = 0.25;
export const BOSS_AOE_STREAK_TICKS = 480; // 8s continuous hits
export const BOSS_AOE_MAX_GAP_TICKS = 120; // <= 2s max gap

export const BOSS_BUFF_DAMAGE_WINDOW = 360; // 6s prior to Boss Nhỏ death
export const BOSS_BUFF_DURATION_TICKS = 900; // 15s buff
export const BOSS_BUFF_MAX_HP = 100;
export const BOSS_BUFF_DMG_MULT = 1.05;
export const BOSS_BUFF_DEF_MULT = 0.95;

/** 93a Thương Khách F2 Kim Long Quyển shared modifiers (Tam Lộ only; here to avoid circular imports). */
export const LONG_QUYEN_RANGE_BONUS = 2;
export const LONG_QUYEN_CHANCE_BONUS = 0.2;

export const BOSS_LEFT_SMALL_ZONE: ArenaRect = {
  minX: -37.5,
  maxX: -17.5,
  minZ: -12.5,
  maxZ: 12.5,
};
export const BOSS_RIGHT_SMALL_ZONE: ArenaRect = {
  minX: 17.5,
  maxX: 37.5,
  minZ: -12.5,
  maxZ: 12.5,
};
export const BOSS_LEFT_LARGE_WALK_RECT: ArenaRect = {
  minX: TLC_LEFT_WAIT_RECT.minX + BOSS_LARGE_RADIUS,
  maxX: TLC_LEFT_WAIT_RECT.maxX - TLC_WALL_HALF_THICKNESS - BOSS_LARGE_RADIUS,
  minZ: TLC_LEFT_WAIT_RECT.minZ + BOSS_LARGE_RADIUS,
  maxZ: TLC_LEFT_WAIT_RECT.maxZ - BOSS_LARGE_RADIUS,
};
export const BOSS_RIGHT_LARGE_WALK_RECT: ArenaRect = {
  minX: TLC_RIGHT_WAIT_RECT.minX + TLC_WALL_HALF_THICKNESS + BOSS_LARGE_RADIUS,
  maxX: TLC_RIGHT_WAIT_RECT.maxX - BOSS_LARGE_RADIUS,
  minZ: TLC_RIGHT_WAIT_RECT.minZ + BOSS_LARGE_RADIUS,
  maxZ: TLC_RIGHT_WAIT_RECT.maxZ - BOSS_LARGE_RADIUS,
};
export const BOSS_LEFT_SMALL_WALK_RECT: ArenaRect = {
  minX: BOSS_LEFT_SMALL_ZONE.minX + TLC_WALL_HALF_THICKNESS + BOSS_SMALL_RADIUS,
  maxX: BOSS_LEFT_SMALL_ZONE.maxX - BOSS_SMALL_RADIUS,
  minZ: BOSS_LEFT_SMALL_ZONE.minZ + BOSS_SMALL_RADIUS,
  maxZ: BOSS_LEFT_SMALL_ZONE.maxZ - BOSS_SMALL_RADIUS,
};
export const BOSS_RIGHT_SMALL_WALK_RECT: ArenaRect = {
  minX: BOSS_RIGHT_SMALL_ZONE.minX + BOSS_SMALL_RADIUS,
  maxX: BOSS_RIGHT_SMALL_ZONE.maxX - TLC_WALL_HALF_THICKNESS - BOSS_SMALL_RADIUS,
  minZ: BOSS_RIGHT_SMALL_ZONE.minZ + BOSS_SMALL_RADIUS,
  maxZ: BOSS_RIGHT_SMALL_ZONE.maxZ - BOSS_SMALL_RADIUS,
};

/** Radius (m) of the medallion circle painted on the courtyard floor (see render/arena/courtyard). */
export const MEDALLION_RADIUS = 11.8;
/** Online pre-round warm-up length: 5 seconds. */
export const WARMUP_TICKS = 300;

export interface WarmupZone {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/** Per-team warm-up rectangles: entirely outside the medallion, inside the 19.5m arena bounds. */
export const WARMUP_ZONES: readonly [WarmupZone, WarmupZone] = [
  { minX: -18.8, maxX: -13.2, minZ: -8, maxZ: 8 },
  { minX: 13.2, maxX: 18.8, minZ: -8, maxZ: 8 },
];

/**
 * Shared prop coordinates from "Quảng Trường Tuyết Thành" arena geometry,
 * used by both sim obstacle collision and Three.js prop placement.
 */
export const ARENA_PROP_POSITIONS = {
  pine: { x: 0, z: -17.2, r: 2.2 },
  braziers: [
    { x: -5.3, z: -15.0, r: 1.1 },
    { x: 5.3, z: -15.0, r: 1.1 },
    { x: -5.3, z: 15.4, r: 1.1 },
    { x: 5.3, z: 15.4, r: 1.1 },
  ],
  flagpoles: [
    { x: -9.3, y: 0, z: -17.4, ry: 0.12, r: 0.75, insideArena: true },
    { x: 9.3, y: 0, z: -17.4, ry: -0.12, r: 0.75, insideArena: true },
    { x: -9.3, y: 0, z: 17.5, ry: Math.PI - 0.15, r: 0.75, insideArena: true },
    { x: 9.3, y: 0, z: 17.5, ry: Math.PI + 0.15, r: 0.75, insideArena: true },
    { x: -11.6, y: 0, z: -21.8, ry: 0.08, r: 0.75, insideArena: false },
    { x: 11.6, y: 0, z: -21.8, ry: -0.08, r: 0.75, insideArena: false },
  ],
  lions: [
    { x: -3.25, z: 18.0, ry: Math.PI * 0.85, r: 1.1 },
    { x: 3.25, z: 18.0, ry: -Math.PI * 0.85, r: 1.1 },
  ],
} as const;

/** Static circular collision obstacles inside the playable 40x40m courtyard. */
export const ARENA_OBSTACLES: readonly ArenaObstacle[] = [
  { x: ARENA_PROP_POSITIONS.pine.x, z: ARENA_PROP_POSITIONS.pine.z, r: ARENA_PROP_POSITIONS.pine.r },
  ...ARENA_PROP_POSITIONS.braziers.map((b) => ({ x: b.x, z: b.z, r: b.r })),
  ...ARENA_PROP_POSITIONS.flagpoles
    .filter((f) => f.insideArena)
    .map((f) => ({ x: f.x, z: f.z, r: f.r })),
  ...ARENA_PROP_POSITIONS.lions.map((l) => ({ x: l.x, z: l.z, r: l.r })),
];

/** Inter-round break length at 60Hz base tick rate: 3 seconds. */
export const ROUND_END_WAIT_TICKS = 180;

/** 13l / 14h / 34: Rage (Nộ) constants in 60Hz base ticks. */
export const RAGE_HIT_THRESHOLD = 40;
/** Task 34: Tam Lộ requires 50 hero hits to enter Nộ (TLC/Lôi đài keep 40). */
export const TAM_LO_RAGE_HIT_THRESHOLD = 50;
export function rageHitThresholdOf(mode?: SimMatchMode): number {
  return mode === 'tamLo' ? TAM_LO_RAGE_HIT_THRESHOLD : RAGE_HIT_THRESHOLD;
}
export const RAGE_DURATION_TICKS = 30 * SIM_TICK_RATE; // 1800 ticks (30s)

/** 14h: Ninja Tốc Kích passive constants in 60Hz base ticks. */
export const TOC_KICH_MIN_DURATION_TICKS = 6 * SIM_TICK_RATE; // >360 ticks
export const TOC_KICH_MAX_GAP_TICKS = Math.round(1.5 * SIM_TICK_RATE); // <= 90 ticks
export const TOC_KICH_SPEED_MULT = 1.4;
export const TOC_KICH_BASE_DMG_MULT = 1.1;
export const RAGE_DAMAGE_TAKEN_MULT = 0.7; // -30% incoming base damage
export const RAGE_DAMAGE_DEALT_MULT = 1.4; // +40% outgoing base damage
export const RAGE_CHANCE_BONUS = 0.05; // +5 percentage points to proc & dodge chances

/** Default simulation configuration values. */
export const DEFAULT_CONFIG: SimConfig = {
  mode: 'loiDai',
  tickRate: SIM_TICK_RATE,
  maxMp: 300,
  moveSpeed: 7,
  arenaHalfSize: 19.5,
  obstacles: ARENA_OBSTACLES,
  spawnDistance: 10,
  hpPotionHeal: 200,
  mpPotionRestore: 100,
  potionCooldownTicks: 7, // 13h: alternates 7/8 ticks → 8 potions per second
  hpPotionsPerRound: Infinity,
  mpPotionsPerRound: Infinity,
  evadeChance: 0,
  hitReactTicks: 12,
  kepWindowTicks: 14,
  kepBankExpireTicks: 480,
  countdownTicks: 180,
  warmupTicks: 0,
  tlcWaitTicks: TLC_WAIT_TICKS,
  tlcMatchTicks: TLC_MATCH_TICKS,
  roundEndWaitTicks: ROUND_END_WAIT_TICKS,
  rounds: 3,
  unlimitedMp: true,
  balance: 'v1',
};

/** Merge partial config overrides with defaults. */
export function resolveConfig(partial?: Partial<SimConfig>): SimConfig {
  if (!partial) {
    return {
      ...DEFAULT_CONFIG,
      obstacles: DEFAULT_CONFIG.obstacles.map((o) => ({ ...o })),
    };
  }
  const mode: SimMatchMode = partial.mode ?? DEFAULT_CONFIG.mode;
  const isTlc = mode === 'theLucChien';
  const isTamLo = mode === 'tamLo';
  return {
    mode,
    tickRate: partial.tickRate ?? DEFAULT_CONFIG.tickRate,
    maxMp: partial.maxMp ?? DEFAULT_CONFIG.maxMp,
    moveSpeed: partial.moveSpeed ?? DEFAULT_CONFIG.moveSpeed,
    arenaHalfSize:
      partial.arenaHalfSize ??
      (isTlc ? 57.5 : isTamLo ? TAM_LO_ARENA_HALF_SIZE : DEFAULT_CONFIG.arenaHalfSize),
    ...(partial.arenaBounds !== undefined
      ? {
          arenaBounds: {
            rects: partial.arenaBounds.rects.map((r) => ({ ...r })),
            walls: partial.arenaBounds.walls.map((w) => ({ ...w })),
            gateOpen: partial.arenaBounds.gateOpen,
          },
        }
      : {}),
    obstacles: (
      partial.obstacles ?? (isTlc ? [] : isTamLo ? TAM_LO_OBSTACLES : DEFAULT_CONFIG.obstacles)
    ).map((o) => ({ ...o })),
    spawnDistance: partial.spawnDistance ?? DEFAULT_CONFIG.spawnDistance,
    hpPotionHeal: partial.hpPotionHeal ?? DEFAULT_CONFIG.hpPotionHeal,
    mpPotionRestore: partial.mpPotionRestore ?? DEFAULT_CONFIG.mpPotionRestore,
    potionCooldownTicks: partial.potionCooldownTicks ?? DEFAULT_CONFIG.potionCooldownTicks,
    hpPotionsPerRound: partial.hpPotionsPerRound ?? (isTamLo ? 0 : DEFAULT_CONFIG.hpPotionsPerRound),
    mpPotionsPerRound: partial.mpPotionsPerRound ?? (isTamLo ? 0 : DEFAULT_CONFIG.mpPotionsPerRound),
    evadeChance: partial.evadeChance ?? DEFAULT_CONFIG.evadeChance,
    hitReactTicks: partial.hitReactTicks ?? DEFAULT_CONFIG.hitReactTicks,
    kepWindowTicks: partial.kepWindowTicks ?? DEFAULT_CONFIG.kepWindowTicks,
    kepBankExpireTicks: partial.kepBankExpireTicks ?? DEFAULT_CONFIG.kepBankExpireTicks,
    countdownTicks: isTlc ? 0 : (partial.countdownTicks ?? DEFAULT_CONFIG.countdownTicks),
    warmupTicks: isTlc || isTamLo ? 0 : (partial.warmupTicks ?? DEFAULT_CONFIG.warmupTicks),
    tlcWaitTicks: isTamLo ? 0 : (partial.tlcWaitTicks ?? DEFAULT_CONFIG.tlcWaitTicks),
    tlcMatchTicks: partial.tlcMatchTicks ?? DEFAULT_CONFIG.tlcMatchTicks,
    roundEndWaitTicks: partial.roundEndWaitTicks ?? DEFAULT_CONFIG.roundEndWaitTicks,
    rounds: partial.rounds ?? (isTlc || isTamLo ? 1 : DEFAULT_CONFIG.rounds),
    unlimitedMp: partial.unlimitedMp ?? DEFAULT_CONFIG.unlimitedMp,
    balance: partial.balance === 'v2' ? 'v2' : partial.balance === 'v1' ? 'v1' : isTamLo ? 'v2' : 'v1',
  };
}

/** Alias of resolveConfig for creating a full SimConfig from partial mode/overrides. */
export const createConfig = resolveConfig;
