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
export const MAX_FIGHTERS = 10;
export const TLC_MAX_FIGHTERS = 36;
export const TLC_TEAM_SIZE = 18;
export const TLC_WAIT_TICKS = 600;
export const TLC_MATCH_TICKS = 32400;
export const TLC_RESPAWN_DEAD_TICKS = 240;
export const TLC_RESPAWN_HIDDEN_TICKS = 240;

export const TLC_SUPER_HARD_HP_MULT = 1.2;
export const TLC_SUPER_HARD_DMG_MULT = 1.15;
export const TLC_SUPER_HARD_CHANCE_BONUS = 0.05;

export const TLC_TIER_POINTS: Readonly<Record<FighterTier, number>> = {
  human: 25,
  superHard: 25,
  hard: 15,
  normal: 5,
  easy: 3,
};

export const TLC_MAIN_RECT: ArenaRect = { minX: -37.5, maxX: 37.5, minZ: -22.5, maxZ: 22.5 };
export const TLC_LEFT_WAIT_RECT: ArenaRect = { minX: -47.5, maxX: -37.5, minZ: -7.5, maxZ: 7.5 };
export const TLC_RIGHT_WAIT_RECT: ArenaRect = { minX: 37.5, maxX: 47.5, minZ: -7.5, maxZ: 7.5 };
export const TLC_GATE_HALF_WIDTH = 3.5;
export const TLC_RALLY_X = 42.5;

export const TLC_RECTS: readonly ArenaRect[] = [
  TLC_LEFT_WAIT_RECT,
  TLC_MAIN_RECT,
  TLC_RIGHT_WAIT_RECT,
];

export const TLC_WALLS: readonly ArenaWall[] = [
  {
    axis: 'x',
    pos: -37.5,
    min: -22.5,
    max: 22.5,
    gateMin: -TLC_GATE_HALF_WIDTH,
    gateMax: TLC_GATE_HALF_WIDTH,
  },
  {
    axis: 'x',
    pos: 37.5,
    min: -22.5,
    max: 22.5,
    gateMin: -TLC_GATE_HALF_WIDTH,
    gateMax: TLC_GATE_HALF_WIDTH,
  },
];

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

/** 13l: Rage (Nộ) constants in 60Hz base ticks. */
export const RAGE_HIT_THRESHOLD = 40;
export const RAGE_DURATION_TICKS = 15 * SIM_TICK_RATE; // 900 ticks (15s)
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
  return {
    mode,
    tickRate: partial.tickRate ?? DEFAULT_CONFIG.tickRate,
    maxMp: partial.maxMp ?? DEFAULT_CONFIG.maxMp,
    moveSpeed: partial.moveSpeed ?? DEFAULT_CONFIG.moveSpeed,
    arenaHalfSize: partial.arenaHalfSize ?? (isTlc ? 47.5 : DEFAULT_CONFIG.arenaHalfSize),
    ...(partial.arenaBounds !== undefined
      ? {
          arenaBounds: {
            rects: partial.arenaBounds.rects.map((r) => ({ ...r })),
            walls: partial.arenaBounds.walls.map((w) => ({ ...w })),
            gateOpen: partial.arenaBounds.gateOpen,
          },
        }
      : {}),
    obstacles: (partial.obstacles ?? (isTlc ? [] : DEFAULT_CONFIG.obstacles)).map((o) => ({ ...o })),
    spawnDistance: partial.spawnDistance ?? DEFAULT_CONFIG.spawnDistance,
    hpPotionHeal: partial.hpPotionHeal ?? DEFAULT_CONFIG.hpPotionHeal,
    mpPotionRestore: partial.mpPotionRestore ?? DEFAULT_CONFIG.mpPotionRestore,
    potionCooldownTicks: partial.potionCooldownTicks ?? DEFAULT_CONFIG.potionCooldownTicks,
    hpPotionsPerRound: partial.hpPotionsPerRound ?? DEFAULT_CONFIG.hpPotionsPerRound,
    mpPotionsPerRound: partial.mpPotionsPerRound ?? DEFAULT_CONFIG.mpPotionsPerRound,
    evadeChance: partial.evadeChance ?? DEFAULT_CONFIG.evadeChance,
    hitReactTicks: partial.hitReactTicks ?? DEFAULT_CONFIG.hitReactTicks,
    kepWindowTicks: partial.kepWindowTicks ?? DEFAULT_CONFIG.kepWindowTicks,
    kepBankExpireTicks: partial.kepBankExpireTicks ?? DEFAULT_CONFIG.kepBankExpireTicks,
    countdownTicks: partial.countdownTicks ?? (isTlc ? 0 : DEFAULT_CONFIG.countdownTicks),
    warmupTicks: partial.warmupTicks ?? DEFAULT_CONFIG.warmupTicks,
    tlcWaitTicks: partial.tlcWaitTicks ?? DEFAULT_CONFIG.tlcWaitTicks,
    tlcMatchTicks: partial.tlcMatchTicks ?? DEFAULT_CONFIG.tlcMatchTicks,
    roundEndWaitTicks: partial.roundEndWaitTicks ?? DEFAULT_CONFIG.roundEndWaitTicks,
    rounds: partial.rounds ?? (isTlc ? 1 : DEFAULT_CONFIG.rounds),
    unlimitedMp: partial.unlimitedMp ?? DEFAULT_CONFIG.unlimitedMp,
  };
}
