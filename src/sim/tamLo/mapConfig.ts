import type { ArenaObstacle, TamLoLaneId, TamLoStructureTier, TeamId } from '../types';
import { TAM_LO_ART_BUSHES } from './mapGrid';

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
/** Task 34: added symmetric hard tree walls (Blue + 180° Red mirror); matches tools/tamlo-map-extract.mjs. */
export const TAM_LO_EXTRA_TREE_WALLS: readonly {
  readonly x1: number;
  readonly z1: number;
  readonly x2: number;
  readonly z2: number;
  readonly halfWidth: number;
}[] = [
  { x1: -11.7, z1: -23.1, x2: -16.0, z2: -25.6, halfWidth: 0.9 },
  { x1: 11.7, z1: 23.1, x2: 16.0, z2: 25.6, halfWidth: 0.9 },
];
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
/** 18a: tower switches to protect an ally hero within this distance (15m from tower) when the attacker is inside tower range. */
export const TAM_LO_TOWER_PROTECT_RADIUS = 15.0;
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

/**
 * 21a: side-lane minions round the 90° map corner on a circular arc instead of walking out to the corner point.
 * Arc radius 14m, tangent to both lane legs; deepest point is R(1 - 1/sqrt2) = 4.1m inside the corner, well
 * within the 6m lane half width. Points every ~2.4m (sim waypoints are switched at 1.5m).
 */
export const TAM_LO_CORNER_ARC_RADIUS = 14;

/**
 * Arc around the top-left corner (-66, 66) for a Blue top-lane minion: tangent point (-66, 52) on the x = -66 leg,
 * 9 steps of 10° on the circle centred (-52, 52), to the tangent point (-52, 66) on the z = 66 leg. Literal
 * values (= centre + 14 * (-cos t, sin t), rounded to 1mm) so every JS engine gets bit-identical waypoints.
 */
const TOP_CORNER_ARC: readonly (readonly [number, number])[] = [
  [-66, 52], [-65.787, 54.431], [-65.156, 56.788], [-64.124, 59], [-62.725, 60.999],
  [-60.999, 62.725], [-59, 64.124], [-56.788, 65.156], [-54.431, 65.787], [-52, 66],
];
/** Arc points in walking order for each side lane / team (Red = 180° mirror, bot = top mirrored through x = z). */
function cornerArc(team: TeamId, lane: 'top' | 'bot'): TamLoPoint[] {
  const blueTop = TOP_CORNER_ARC.map(([x, z]) => ({ x, z }));
  const pts = team === 0 && lane === 'top'
    ? blueTop
    : team === 1 && lane === 'bot'
      ? blueTop.map((p) => ({ x: -p.x, z: -p.z }))
      : team === 0 // Blue bot: reflect Blue top through the mid diagonal x = z: (x, z) -> (z, x)
        ? blueTop.map((p) => ({ x: p.z, z: p.x }))
        : blueTop.map((p) => ({ x: -p.z, z: -p.x })); // Red top: 180° mirror of Blue bot
  return pts.map((p) => ({ x: p.x + 0, z: p.z + 0 }));
}
const P = (x: number, z: number): TamLoPoint => ({ x, z });

/** Minion spawn anchor & ordered waypoints per team and lane (origin-symmetric across teams). */
export const TAM_LO_LANE_ROUTES: Readonly<
  Record<TeamId, Readonly<Record<TamLoLaneId, { readonly spawn: TamLoPoint; readonly forward: TamLoPoint; readonly lateral: TamLoPoint; readonly waypoints: readonly TamLoPoint[] }>>>
> = {
  0: {
    top: {
      spawn: { x: -66, z: -60.5 },
      forward: { x: 0, z: 1 },
      lateral: { x: 1, z: 0 },
      waypoints: [...cornerArc(0, 'top'), P(66, 66)],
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
      waypoints: [...cornerArc(0, 'bot'), P(66, 66)],
    },
  },
  1: {
    top: {
      spawn: { x: 60.5, z: 66 },
      forward: { x: -1, z: 0 },
      lateral: { x: 0, z: 1 },
      waypoints: [...cornerArc(1, 'top'), P(-66, -66)],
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
      waypoints: [...cornerArc(1, 'bot'), P(-66, -66)],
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

/** Terrain walls in Tam Lộ are driven by `TAM_LO_GRID` (`src/sim/tamLo/mapGrid.ts`), not circular obstacles. */
export const TAM_LO_OBSTACLES: readonly ArenaObstacle[] = [];

/** Stealth bushes built directly from `TAM_LO_ART_BUSHES` (group index = id, `[x, z, r]` circles). */
export const TAM_LO_BUSHES: readonly TamLoBushDef[] = TAM_LO_ART_BUSHES.map((circles, id) => ({
  id,
  circles: circles.map(([x, z, r]) => ({ x, z, r })),
}));
