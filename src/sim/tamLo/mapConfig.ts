import type { ArenaObstacle, TamLoLaneId, TamLoStructureTier, TeamId } from '../types';

export interface TamLoPoint {
  readonly x: number;
  readonly z: number;
}

export interface TamLoFountainDef {
  readonly x: number;
  readonly z: number;
  readonly r: number;
}

export interface TamLoStructureDef {
  readonly id: number;
  readonly teamId: TeamId;
  readonly lane: TamLoLaneId | 'base';
  readonly structureKind: 'tower' | 'nexus' | 'barracks';
  readonly tier: TamLoStructureTier;
  readonly name: string;
  readonly x: number;
  readonly z: number;
  readonly facing: number;
  readonly radius: number;
}

export interface TamLoBushCircle {
  readonly x: number;
  readonly z: number;
  readonly r: number;
}

export interface TamLoBushDef {
  readonly id: number;
  readonly circles: readonly TamLoBushCircle[];
}

export const TAM_LO_ARENA_HALF_SIZE = 80;
export const TAM_LO_TEAM_SIZE = 5;
export const TAM_LO_MAX_FIGHTERS = 10;

/** 16af: real-second conversion using SIM_TICK_RATE (60) * DEFAULT_GAME_SPEED (0.8) -> 48 base ticks per real second. */
export const TAM_LO_TICKS_PER_REAL_SEC = 48;
export const TAM_LO_TICKS_PER_REAL_MIN = 60 * TAM_LO_TICKS_PER_REAL_SEC; // 2880 ticks

/** Minion wave cadence (first wave at 0:20 real, then every 25s real; siege from wave 7 every 3 waves). */
export const TAM_LO_FIRST_WAVE_REAL_SEC = 20;
export const TAM_LO_WAVE_INTERVAL_REAL_SEC = 25;
export const TAM_LO_FIRST_WAVE_TICKS = TAM_LO_FIRST_WAVE_REAL_SEC * TAM_LO_TICKS_PER_REAL_SEC; // 960
export const TAM_LO_WAVE_INTERVAL_TICKS = TAM_LO_WAVE_INTERVAL_REAL_SEC * TAM_LO_TICKS_PER_REAL_SEC; // 1200
export const TAM_LO_MELEE_PER_WAVE = 3;
export const TAM_LO_RANGED_PER_WAVE = 2;
export const TAM_LO_SIEGE_START_WAVE = 7;
export const TAM_LO_SIEGE_EVERY_WAVES = 3;

/** Minion movement & AI parameters. */
export const TAM_LO_MINION_SPEED = 4.5; // sim units per 60 base ticks (heroes = 7)
export const TAM_LO_MINION_RADIUS = 0.38;
export const TAM_LO_MINION_SEPARATION_DIST = 0.85;
export const TAM_LO_MINION_RETARGET_TICKS = Math.round(0.25 * TAM_LO_TICKS_PER_REAL_SEC); // 12 ticks (0.25s real)
export const TAM_LO_MINION_AGGRO_MEMORY_TICKS = TAM_LO_TICKS_PER_REAL_SEC; // 48 ticks (1.0s real)
export const TAM_LO_MINION_CALL_FOR_HELP_RADIUS = 6.0;
export const TAM_LO_MINION_AGGRO_RADIUS = 7.0;
export const TAM_LO_MINION_LEASH_DIST = 8.0;
export const TAM_LO_MINION_RETURN_DIST = 2.0;
export const TAM_LO_MELEE_RANGE = 1.5;
export const TAM_LO_RANGED_RANGE = 6.0;
export const TAM_LO_SIEGE_RANGE = 7.0;

/** Structure geometry & combat parameters. */
export const TAM_LO_STRUCTURE_ID_BASE = 200;
export const TAM_LO_MINION_ID_BASE = 1000;
export const TAM_LO_TOWER_ATTACK_INTERVAL_TICKS = TAM_LO_TICKS_PER_REAL_SEC; // 48 ticks (1.0s real)
export const TAM_LO_TOWER_RANGE = 11.5; // > Cung Thủ 11m
/** 16ao: all structure bodies are 25% smaller (towers 1.5 -> 1.125, Tổng đàn 3.0 -> 2.25, barracks follow Tổng đàn at 50%). */
/** Tam Lộ: automatic target acquisition (auto-attack, Tab cycle) only considers enemies within this many metres. */
export const TAM_LO_AUTO_TARGET_RANGE = 15;

export const TAM_LO_TOWER_RADIUS = 1.125;
export const TAM_LO_NEXUS_RADIUS = 2.25;
/** 16an barracks ("nhà lính"): 15000 HP, never shoots, Tổng đàn model at 50% scale, only attackable once the same lane's inner tower has fallen. */
export const TAM_LO_BARRACKS_RADIUS = TAM_LO_NEXUS_RADIUS * 0.5; // Tổng đàn model at 50%
export const TAM_LO_BARRACKS_HP = 15000;
/** 16ao: a destroyed barracks is rebuilt (full HP) 180 real seconds after it fell. */
export const TAM_LO_BARRACKS_RESPAWN_TICKS = 180 * TAM_LO_TICKS_PER_REAL_SEC; // 8640
export const TAM_LO_BARRACKS_GOLD = 250;
export const TAM_LO_BARRACKS_XP = 150;
/** Brute minions: extra per wave for the enemy of a team whose barracks on that lane is destroyed. */
export const TAM_LO_BRUTES_PER_WAVE = 2;
export const TAM_LO_BRUTE_HP_MULT = 4;
export const TAM_LO_BRUTE_DMG_MULT = 2.2;
export const TAM_LO_BRUTE_SCALE = 1.3;
export const TAM_LO_TOWER_HEAT_STEP = 0.25; // +25% consecutive shot vs same hero
export const TAM_LO_TOWER_HEAT_MAX_STACKS = 4; // max +100%

/** Late-game pressure starting at 8:00 real: +12% minion HP/dmg & +15% structure damage taken per minute. */
export const TAM_LO_PRESSURE_START_MIN = 8;
export const TAM_LO_PRESSURE_START_TICKS = TAM_LO_PRESSURE_START_MIN * TAM_LO_TICKS_PER_REAL_MIN; // 23040
export const TAM_LO_PRESSURE_MINION_PCT_PER_MIN = 0.12;
export const TAM_LO_PRESSURE_STRUCT_PCT_PER_MIN = 0.15;

/** Fountain, respawn & recall parameters. */
export const TAM_LO_FOUNTAIN_RADIUS = 8;
export const TAM_LO_FOUNTAIN_HEAL_PCT_PER_SEC = 0.1;
export const TAM_LO_FOUNTAIN_DMG_PCT_PER_SEC = 0.25;
/** 16an: respawn wait (real seconds) = 5 + 1.4 * (level - 1) (level 18 = 28.8s); no match-time term and no late-game pressure term. */
export const TAM_LO_RESPAWN_BASE_SEC = 5;
export const TAM_LO_RESPAWN_PER_LEVEL_SEC = 1.4;
export const TAM_LO_RECALL_REAL_SEC = 6;
export const TAM_LO_RECALL_TICKS = TAM_LO_RECALL_REAL_SEC * TAM_LO_TICKS_PER_REAL_SEC; // 288

/** 16ah Deterministic Tam Lộ vision & stealth constants. */
export const TAM_LO_HERO_VISION_RADIUS = 16;
export const TAM_LO_MINION_VISION_RADIUS = 10;
export const TAM_LO_TOWER_VISION_RADIUS = 14;
export const TAM_LO_NEXUS_VISION_RADIUS = 20;
export const TAM_LO_FOUNTAIN_VISION_RADIUS = 20;
/** Recompute vision every 15 sim ticks (0.25s at 60Hz nominal). */
export const TAM_LO_VISION_INTERVAL_TICKS = 15;
/** Damage onto enemy hero/structure reveals attacker for 1.5s real (72 base ticks at 48 ticks/real sec). */
export const TAM_LO_REVEAL_TICKS = Math.round(1.5 * TAM_LO_TICKS_PER_REAL_SEC); // 72

export const TAM_LO_LANE_WIDTH = 12;
export const TAM_LO_LANE_HALF_WIDTH = TAM_LO_LANE_WIDTH / 2;

export const TAM_LO_HOMES: readonly [TamLoPoint, TamLoPoint] = [
  { x: -66, z: -66 },
  { x: 66, z: 66 },
];

export const TAM_LO_FOUNTAINS: readonly [TamLoFountainDef, TamLoFountainDef] = [
  { x: -74, z: -74, r: TAM_LO_FOUNTAIN_RADIUS },
  { x: 74, z: 74, r: TAM_LO_FOUNTAIN_RADIUS },
];

/** 5 origin-symmetric offsets around each team's fountain center (all <= 3m from center, >= 3m apart). */
export const TAM_LO_SPAWN_OFFSETS: readonly TamLoPoint[] = [
  { x: 0, z: 0 },
  { x: 3, z: 0 },
  { x: 0, z: 3 },
  { x: -3, z: 0 },
  { x: 0, z: -3 },
];

/** Canonical lane centerlines from Team 0 home (-66,-66) to Team 1 home (66,66). */
export const TAM_LO_LANE_POLYLINES: Readonly<Record<TamLoLaneId, readonly TamLoPoint[]>> = {
  top: [
    { x: -66, z: -66 },
    { x: -66, z: 66 },
    { x: 66, z: 66 },
  ],
  mid: [
    { x: -66, z: -66 },
    { x: 66, z: 66 },
  ],
  bot: [
    { x: -66, z: -66 },
    { x: 66, z: -66 },
    { x: 66, z: 66 },
  ],
};

/** Minion spawn anchor & ordered waypoints per team and lane (origin-symmetric across teams). */
export const TAM_LO_LANE_ROUTES: Readonly<
  Record<TeamId, Readonly<Record<TamLoLaneId, { readonly spawn: TamLoPoint; readonly forward: TamLoPoint; readonly lateral: TamLoPoint; readonly waypoints: readonly TamLoPoint[] }>>>
> = {
  0: {
    top: {
      spawn: { x: -66, z: -60.5 },
      forward: { x: 0, z: 1 },
      lateral: { x: 1, z: 0 },
      waypoints: [
        { x: -66, z: 66 },
        { x: 66, z: 66 },
      ],
    },
    mid: {
      spawn: { x: -62, z: -62 },
      forward: { x: Math.SQRT1_2, z: Math.SQRT1_2 },
      lateral: { x: Math.SQRT1_2, z: -Math.SQRT1_2 },
      waypoints: [{ x: 66, z: 66 }],
    },
    bot: {
      spawn: { x: -60.5, z: -66 },
      forward: { x: 1, z: 0 },
      lateral: { x: 0, z: -1 },
      waypoints: [
        { x: 66, z: -66 },
        { x: 66, z: 66 },
      ],
    },
  },
  1: {
    top: {
      spawn: { x: 60.5, z: 66 },
      forward: { x: -1, z: 0 },
      lateral: { x: 0, z: 1 },
      waypoints: [
        { x: -66, z: 66 },
        { x: -66, z: -66 },
      ],
    },
    mid: {
      spawn: { x: 62, z: 62 },
      forward: { x: -Math.SQRT1_2, z: -Math.SQRT1_2 },
      lateral: { x: -Math.SQRT1_2, z: Math.SQRT1_2 },
      waypoints: [{ x: -66, z: -66 }],
    },
    bot: {
      spawn: { x: 66, z: 60.5 },
      forward: { x: 0, z: -1 },
      lateral: { x: -1, z: 0 },
      waypoints: [
        { x: 66, z: -66 },
        { x: -66, z: -66 },
      ],
    },
  },
};

/**
 * 14 structures (7 per team), origin-symmetric around (0, 0).
 * Distances along lane from team home (-66,-66) / (66,66):
 * - Side inner towers: 30m -> (-66,-36), (-36,-66) | (36,66), (66,36)
 * - Side outer towers: 75m along lane, 5m to the RIGHT of the lane centre (16ao) -> (-71, 9), (9,-61) | (-9,61), (71,-9)
 * - Mid inner towers: 28.28m (~28m) -> (-46,-46)   | (46,46)
 * - Mid outer towers: 55.15m (~55m) along lane, 5m right of centre (16ao) -> (-30.54,-23.46) | (30.54,23.46)
 * - Nexus (Tổng đàn): 0m -> (-66,-66)             | (66,66)
 */
const FACING_NORTH = 0;
const FACING_EAST = Math.PI / 2;
const FACING_SOUTH = Math.PI;
const FACING_WEST = -Math.PI / 2;
const FACING_NE = Math.PI / 4;
const FACING_SW = -(3 * Math.PI) / 4;

export const TAM_LO_STRUCTURES: readonly TamLoStructureDef[] = [
  // Team 0 (200..206)
  { id: 200, teamId: 0, lane: 'top', structureKind: 'tower', tier: 'outer', name: 'Tháp ngoài Trên (Xanh)', x: -71, z: 9, facing: FACING_NORTH, radius: TAM_LO_TOWER_RADIUS },
  { id: 201, teamId: 0, lane: 'top', structureKind: 'tower', tier: 'inner', name: 'Tháp trong Trên (Xanh)', x: -66, z: -36, facing: FACING_NORTH, radius: TAM_LO_TOWER_RADIUS },
  { id: 202, teamId: 0, lane: 'mid', structureKind: 'tower', tier: 'outer', name: 'Tháp ngoài Giữa (Xanh)', x: -30.54, z: -23.46, facing: FACING_NE, radius: TAM_LO_TOWER_RADIUS },
  { id: 203, teamId: 0, lane: 'mid', structureKind: 'tower', tier: 'inner', name: 'Tháp trong Giữa (Xanh)', x: -46, z: -46, facing: FACING_NE, radius: TAM_LO_TOWER_RADIUS },
  { id: 204, teamId: 0, lane: 'bot', structureKind: 'tower', tier: 'outer', name: 'Tháp ngoài Dưới (Xanh)', x: 9, z: -61, facing: FACING_EAST, radius: TAM_LO_TOWER_RADIUS },
  { id: 205, teamId: 0, lane: 'bot', structureKind: 'tower', tier: 'inner', name: 'Tháp trong Dưới (Xanh)', x: -36, z: -66, facing: FACING_EAST, radius: TAM_LO_TOWER_RADIUS },
  { id: 206, teamId: 0, lane: 'base', structureKind: 'nexus', tier: 'nexus', name: 'Tổng đàn (Xanh)', x: -66, z: -66, facing: FACING_NE, radius: TAM_LO_NEXUS_RADIUS },
  // Team 1 (207..213): exact 180-degree origin symmetry (x, z) -> (-x, -z)
  { id: 207, teamId: 1, lane: 'top', structureKind: 'tower', tier: 'outer', name: 'Tháp ngoài Trên (Đỏ)', x: -9, z: 61, facing: FACING_WEST, radius: TAM_LO_TOWER_RADIUS },
  { id: 208, teamId: 1, lane: 'top', structureKind: 'tower', tier: 'inner', name: 'Tháp trong Trên (Đỏ)', x: 36, z: 66, facing: FACING_WEST, radius: TAM_LO_TOWER_RADIUS },
  { id: 209, teamId: 1, lane: 'mid', structureKind: 'tower', tier: 'outer', name: 'Tháp ngoài Giữa (Đỏ)', x: 30.54, z: 23.46, facing: FACING_SW, radius: TAM_LO_TOWER_RADIUS },
  { id: 210, teamId: 1, lane: 'mid', structureKind: 'tower', tier: 'inner', name: 'Tháp trong Giữa (Đỏ)', x: 46, z: 46, facing: FACING_SW, radius: TAM_LO_TOWER_RADIUS },
  { id: 211, teamId: 1, lane: 'bot', structureKind: 'tower', tier: 'outer', name: 'Tháp ngoài Dưới (Đỏ)', x: 71, z: -9, facing: FACING_SOUTH, radius: TAM_LO_TOWER_RADIUS },
  { id: 212, teamId: 1, lane: 'bot', structureKind: 'tower', tier: 'inner', name: 'Tháp trong Dưới (Đỏ)', x: 66, z: 36, facing: FACING_SOUTH, radius: TAM_LO_TOWER_RADIUS },
  { id: 213, teamId: 1, lane: 'base', structureKind: 'nexus', tier: 'nexus', name: 'Tổng đàn (Đỏ)', x: 66, z: 66, facing: FACING_SW, radius: TAM_LO_NEXUS_RADIUS },
  // 16an barracks (ids 214..219): one per lane per team, centred ON the lane path 7.5m behind the inner tower toward the Nexus (whole footprint inside the tower's 11.5m range ring). Team 1 = exact 180-degree origin mirror of team 0.
  { id: 214, teamId: 0, lane: 'top', structureKind: 'barracks', tier: 'barracks', name: 'Nhà lính Trên (Xanh)', x: -66, z: -43.5, facing: FACING_NORTH, radius: TAM_LO_BARRACKS_RADIUS },
  { id: 215, teamId: 0, lane: 'mid', structureKind: 'barracks', tier: 'barracks', name: 'Nhà lính Giữa (Xanh)', x: -51.3, z: -51.3, facing: FACING_NE, radius: TAM_LO_BARRACKS_RADIUS },
  { id: 216, teamId: 0, lane: 'bot', structureKind: 'barracks', tier: 'barracks', name: 'Nhà lính Dưới (Xanh)', x: -43.5, z: -66, facing: FACING_EAST, radius: TAM_LO_BARRACKS_RADIUS },
  { id: 217, teamId: 1, lane: 'top', structureKind: 'barracks', tier: 'barracks', name: 'Nhà lính Trên (Đỏ)', x: 43.5, z: 66, facing: FACING_WEST, radius: TAM_LO_BARRACKS_RADIUS },
  { id: 218, teamId: 1, lane: 'mid', structureKind: 'barracks', tier: 'barracks', name: 'Nhà lính Giữa (Đỏ)', x: 51.3, z: 51.3, facing: FACING_SW, radius: TAM_LO_BARRACKS_RADIUS },
  { id: 219, teamId: 1, lane: 'bot', structureKind: 'barracks', tier: 'barracks', name: 'Nhà lính Dưới (Đỏ)', x: 66, z: 43.5, facing: FACING_SOUTH, radius: TAM_LO_BARRACKS_RADIUS },
];

/**
 * 17 circular tree/rock jungle clusters in the Upper-Left jungle (z > x + 20), mirrored 180° across origin
 * into Lower-Right jungle -> 34 total circular obstacles (within 25–40), clear of all 12m lanes, all gaps >= 3m.
 */
const UPPER_LEFT_JUNGLE_CLUSTERS: readonly ArenaObstacle[] = [
  { x: -52, z: -26, r: 3.0 },
  { x: -46, z: -12, r: 3.2 },
  { x: -34, z: -14, r: 2.8 },
  { x: -50, z: 4, r: 3.4 },
  { x: -38, z: 12, r: 3.5 },
  { x: -24, z: 0, r: 3.0 },
  { x: -48, z: 24, r: 3.2 },
  { x: -30, z: 28, r: 3.6 },
  { x: -52, z: 42, r: 3.2 },
  { x: -44, z: 52, r: 3.0 },
  { x: -26, z: 46, r: 3.4 },
  { x: -14, z: 16, r: 2.8 },
  { x: -12, z: 34, r: 3.2 },
  { x: -6, z: 52, r: 3.4 },
  { x: 6, z: 26, r: 2.8 },
  { x: 14, z: 44, r: 3.2 },
  { x: 28, z: 52, r: 2.8 },
];

export const TAM_LO_OBSTACLES: readonly ArenaObstacle[] = [
  ...UPPER_LEFT_JUNGLE_CLUSTERS,
  ...UPPER_LEFT_JUNGLE_CLUSTERS.map((c) => ({ x: -c.x, z: -c.z, r: c.r })),
];

/**
 * 18 origin-symmetric stealth bushes (9 pairs, each a union of 2–3 circles with r in 2.6..2.8m):
 * - Mid lane UL/LR shoulders between outer towers
 * - Top & Bot vertical/horizontal outer-lane gaps (both edges)
 * - Jungle entrances near Top & Mid inner/outer approaches
 * - Deep jungle cross-lane junctions
 * Every circle clears all 34 obstacles by >= 1.5m and overlaps no structures or fountains.
 */
const HALF_SIDE_BUSHES: readonly (readonly TamLoBushCircle[])[] = [
  // 0 / 9: Mid lane UL & LR edges (between mid outer towers)
  [
    { x: -8.5, z: 4.5, r: 2.7 },
    { x: -6.0, z: 7.0, r: 2.8 },
    { x: -3.5, z: 9.5, r: 2.7 },
  ],
  // 1 / 10: Top/Bot vertical outer shoulder
  [
    { x: -74.5, z: 32.5, r: 2.7 },
    { x: -74.5, z: 36.5, r: 2.8 },
    { x: -74.5, z: 40.5, r: 2.7 },
  ],
  // 2 / 11: Top/Bot vertical inner shoulder
  [
    { x: -58.5, z: 29.5, r: 2.6 },
    { x: -58.5, z: 33.0, r: 2.7 },
    { x: -58.5, z: 36.5, r: 2.6 },
  ],
  // 3 / 12: Top/Bot horizontal outer shoulder
  [
    { x: -40.5, z: 74.5, r: 2.7 },
    { x: -36.5, z: 74.5, r: 2.8 },
    { x: -32.5, z: 74.5, r: 2.7 },
  ],
  // 4 / 13: Top/Bot horizontal inner shoulder
  [
    { x: -36.5, z: 58.2, r: 2.6 },
    { x: -33.0, z: 58.2, r: 2.7 },
    { x: -29.5, z: 58.2, r: 2.6 },
  ],
  // 5 / 14: Jungle entrance near Top outer tower (-66, 9) / Bot outer (66, -9)
  [
    { x: -58.5, z: -4.0, r: 2.8 },
    { x: -56.5, z: 0.0, r: 2.7 },
  ],
  // 6 / 15: Inner-base jungle entrance visible near Blue/Red home approach (outside inner tower 11.5m range)
  [
    { x: -51.5, z: -34.5, r: 2.7 },
    { x: -48.5, z: -33.0, r: 2.7 },
  ],
  // 7 / 16: Deep jungle cross-lane junction (inner)
  [
    { x: -22.0, z: 19.5, r: 2.8 },
    { x: -19.5, z: 23.0, r: 2.8 },
  ],
  // 8 / 17: Deep jungle cross-lane junction (upper corner)
  [
    { x: -39.0, z: 42.5, r: 2.8 },
    { x: -35.5, z: 45.5, r: 2.7 },
  ],
];

export const TAM_LO_BUSHES: readonly TamLoBushDef[] = [
  ...HALF_SIDE_BUSHES.map((circles, id) => ({ id, circles })),
  ...HALF_SIDE_BUSHES.map((circles, idx) => ({
    id: idx + HALF_SIDE_BUSHES.length,
    circles: circles.map((c) => ({ x: -c.x, z: -c.z, r: c.r })),
  })),
];
