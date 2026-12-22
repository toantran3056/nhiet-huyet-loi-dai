import type { JungleMonsterKind, MonsterState } from '../types';
import { TAM_LO_FIRST_WAVE_REAL_SEC, TAM_LO_TICKS_PER_REAL_MIN, TAM_LO_TICKS_PER_REAL_SEC } from './mapConfig';

/**
 * 23b Tam Lộ jungle ("quái rừng") - EVERY tunable number lives in this file (pure data, no logic).
 * Times are REAL seconds; `sec()` turns them into sim ticks (48 ticks = 1s real). Positions are world metres
 * (x, z); the Red camps are the 180° mirror of the Blue ones: (x, z) -> (-x, -z), like the rest of the map.
 *
 * Camp letters (see .agbridge/shots/23-jungle-camps.webp): A Cóc, B Sơn tặc (Buff Xanh), C Huyết lang,
 * D Xích tinh ưng, E Thực nhân hoa (Buff Đỏ), F Dị nhân, G Bắc hải cung chủ, H Viking, I Dã miêu.
 */
const T = TAM_LO_TICKS_PER_REAL_SEC;
export const sec = (s: number): number => Math.round(s * T);

/** Neutral team id carried by every monster (an enemy of both teams). */
export const JUNGLE_TEAM = 2 as const;
/** Monster ids start here (fighters < 200, structures 200..219, minions count up from 1000). */
export const JUNGLE_MONSTER_ID_BASE = 900000;

// --- Behaviour ---------------------------------------------------------------------------------------------------------
/** Melee reach of a monster swing, measured from the monster's body edge (like bosses/towers). */
export const JUNGLE_MELEE_RANGE = 2;
/** Normal camp leash radius (from the camp centre) / boss camps G and H. */
export const JUNGLE_LEASH = 9;
export const JUNGLE_BOSS_LEASH = 12;
/** The camp walks home when no monster of it took hero damage for this long. */
export const JUNGLE_RESET_TICKS = sec(6);
/** Health regenerated per real second (48 ticks) while resetting home or idle below full HP. */
export const JUNGLE_RESET_REGEN_PCT_PER_SEC = 0.1;
/** A monster prefers heroes that damaged its camp within this time span (and only re-targets when its target is out of reach). */
export const JUNGLE_AGGRO_WINDOW_TICKS = sec(2);
/** Chase speed (sim units like minions 4.5 / heroes 7) and the faster walk home after a reset. */
export const JUNGLE_CHASE_SPEED = 4.5;
export const JUNGLE_RETURN_SPEED = 7;
/** Soft separation distance between monsters of one camp. */
export const JUNGLE_SEPARATION = 1.0;
/** Bắc hải cung chủ slam: every 8s while fighting, 260 to every hero within 4m. */
export const JUNGLE_SLAM_TICKS = sec(8);
export const JUNGLE_SLAM_RADIUS = 4;
export const JUNGLE_SLAM_DMG = 260;
/** Dã miêu: runs around inside 6m of its camp at 5 m/s while hit; stops after 4s without being hit. Never fights back. */
export const JUNGLE_CAT_RUN_RADIUS = 6;
export const JUNGLE_CAT_SPEED = 5;
export const JUNGLE_CAT_CALM_TICKS = sec(4);
/** Dị nhân: every large one that dies splits into this many small ones. */
export const JUNGLE_SPLIT_COUNT = 5;

// --- 28: power over time ----------------------------------------------------------------------------------------------
/**
 * Strength factor `k` of a monster at the moment it SPAWNS (first spawn and every respawn), from the real match minute
 * `t` (fighting time, 48 ticks = 1s real): k = min(1.35, 0.70 + 0.035 * t) -> 0:20 ~0.71, 5:00 ~0.88, 10:00 ~1.05,
 * from ~18:30 on 1.35. Max HP and damage (swing + Bắc hải slam) are multiplied by k; gold / XP / buffs are not.
 * A living monster keeps its numbers until it dies and respawns (Dị nhân small ones inherit the large one's k).
 */
export const JUNGLE_POWER_BASE = 0.7;
export const JUNGLE_POWER_PER_MIN = 0.035;
export const JUNGLE_POWER_MAX = 1.35;
export function junglePowerAt(elapsedTicks: number): number {
  return Math.min(JUNGLE_POWER_MAX, JUNGLE_POWER_BASE + (JUNGLE_POWER_PER_MIN * Math.max(0, elapsedTicks)) / TAM_LO_TICKS_PER_REAL_MIN);
}
/** Max HP / per-swing damage of a `kind` monster spawned with strength `power`. */
export function jungleScaledHp(kind: JungleMonsterKind, power: number): number {
  return Math.max(1, Math.round(JUNGLE_MONSTERS[kind].hp * power));
}
export function jungleScaledDmg(kind: JungleMonsterKind, power: number): number {
  return Math.round(JUNGLE_MONSTERS[kind].dmg * power);
}

// --- Monster stats -----------------------------------------------------------------------------------------------------
export interface JungleMonsterDef {
  readonly kind: JungleMonsterKind;
  readonly hp: number;
  /** Damage per swing (0 = never attacks). */
  readonly dmg: number;
  readonly intervalTicks: number;
  /** Body radius (big 0.8-1.2m, small 0.4-0.6m); the renderer scales models from it. */
  readonly radius: number;
  readonly gold: number;
  readonly xp: number;
}

function m(kind: JungleMonsterKind, hp: number, dmg: number, intervalSec: number, radius: number, gold: number, xp: number): JungleMonsterDef {
  return { kind, hp, dmg, intervalTicks: sec(intervalSec), radius, gold, xp };
}

export const JUNGLE_MONSTERS: Readonly<Record<JungleMonsterKind, JungleMonsterDef>> = {
  coc: m('coc', 2200, 60, 1.5, 1.0, 80, 140),
  sonTac: m('sonTac', 2600, 75, 1.5, 1.0, 60, 100),
  huyetLang: m('huyetLang', 900, 45, 1.2, 0.8, 30, 45),
  huyetLangNho: m('huyetLangNho', 400, 20, 1.2, 0.5, 20, 25),
  ung: m('ung', 700, 35, 1.2, 0.8, 30, 40),
  ungNho: m('ungNho', 220, 15, 1.2, 0.4, 15, 15),
  thucNhanHoa: m('thucNhanHoa', 2600, 75, 1.5, 1.0, 60, 100),
  diNhan: m('diNhan', 1200, 80, 1.5, 0.9, 30, 50),
  diNhanNho: m('diNhanNho', 250, 30, 1.5, 0.5, 15, 20),
  bacHai: m('bacHai', 12000, 160, 2.0, 1.2, 0, 0),
  viking: m('viking', 7000, 120, 1.8, 1.2, 0, 0),
  daMieu: m('daMieu', 500, 0, 1, 0.6, 0, 0),
};

/** Wire order of the kinds (index = wire code). */
export const JUNGLE_KIND_ORDER: readonly JungleMonsterKind[] = [
  'coc',
  'sonTac',
  'huyetLang',
  'huyetLangNho',
  'ung',
  'ungNho',
  'thucNhanHoa',
  'diNhan',
  'diNhanNho',
  'bacHai',
  'viking',
  'daMieu',
];

// --- Rewards (killing blow) --------------------------------------------------------------------------------------------
/** A Cóc: killer heals 8% max HP. I Dã miêu: killer heals 15% max HP. */
export const JUNGLE_COC_HEAL_PCT = 0.08;
export const JUNGLE_CAT_HEAL_PCT = 0.15;
/** G / H: gold to EVERY hero of the killer's team (dead ones included). */
export const JUNGLE_BACHAI_TEAM_GOLD = 250;
export const JUNGLE_VIKING_TEAM_GOLD = 150;

// --- Buffs -------------------------------------------------------------------------------------------------------------
/** Buff Xanh (Sơn tặc, 90s, lost on death): skill cooldowns run 25% faster (one extra tick every 4th tick). */
export const BUFF_BLUE_TICKS = sec(90);
export const BUFF_BLUE_EXTRA_EVERY = 4;
/** Buff Đỏ (Thực nhân hoa, 90s, lost on death). */
export const BUFF_RED_TICKS = sec(90);
/** Hits on heroes burn 2% of the victim's max HP per second for 3s; one burn per victim per 1s. */
export const BUFF_RED_BURN_PCT_PER_SEC = 0.02;
export const BUFF_RED_BURN_TICKS = sec(3);
export const BUFF_RED_BURN_ICD_TICKS = sec(1);
/** ... and slow the victim by 20% for 1.5s. */
export const BUFF_RED_SLOW = 0.2;
export const BUFF_RED_SLOW_TICKS = sec(1.5);
/** Out of combat for 5s -> regenerate 1.5% max HP per second. */
export const BUFF_RED_REGEN_CALM_TICKS = sec(5);
export const BUFF_RED_REGEN_PCT_PER_SEC = 0.015;
/** Buff Hàn Băng (Bắc hải cung chủ, 150s, team heroes alive at the kill). */
export const BUFF_ICE_TICKS = sec(150);
export const BUFF_ICE_DMG = 0.1;
/** Allied minions within 10m of a Hàn Băng holder: +50% damage to structures, -30% damage taken. */
export const BUFF_ICE_AURA_RADIUS = 10;
export const BUFF_ICE_MINION_STRUCT_DMG = 0.5;
export const BUFF_ICE_MINION_TAKEN = 0.3;
/** Recall channel x0.5 while holding Hàn Băng. */
export const BUFF_ICE_RECALL_MULT = 0.5;
/** Buff Viking (Viking, 180s (26a, was 300s), whole team): +15% max HP (current HP raised by the same amount), +5% damage. */
export const BUFF_VIKING_TICKS = sec(180);
export const BUFF_VIKING_HP = 0.15;
export const BUFF_VIKING_DMG = 0.05;
/** Mắt soi sáng (Dã miêu, 60s (28, was 90s), killer's team): vision of the river within 14.4m (28, was 18m) of that camp; allies inside run +15%. */
export const BUFF_EYE_TICKS = sec(60);
export const BUFF_EYE_RADIUS = 14.4;
export const BUFF_EYE_SPEED = 0.15;

// --- Camps -------------------------------------------------------------------------------------------------------------
/** 26a: normal camps A-F and Dã miêu (I) first spawn together with the first minion wave (0:20); bosses G / H keep 5:00 / 3:00. */
export const JUNGLE_FIRST_SPAWN_SEC = TAM_LO_FIRST_WAVE_REAL_SEC;
export type JungleCampLetter = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I';

export interface JungleSlotDef {
  readonly kind: JungleMonsterKind;
  /** Offset from the camp centre (Blue orientation; mirrored for Red camps). */
  readonly dx: number;
  readonly dz: number;
  /** True for slots that only exist after a split (Dị nhân small ones). */
  readonly spawnedBySplit?: boolean;
}

export interface JungleCampDef {
  readonly letter: JungleCampLetter;
  /** Display name, e.g. 'A1', 'B2', 'G', 'I1'. */
  readonly name: string;
  /** 0 = Blue side, 1 = Red side, -1 = neutral (G, H, I). */
  readonly side: 0 | 1 | -1;
  readonly x: number;
  readonly z: number;
  readonly leash: number;
  readonly spawnTicks: number;
  readonly respawnTicks: number;
  readonly slots: readonly JungleSlotDef[];
}

/** Ring of `n` offsets of radius `r` starting at angle `a0` (degrees). */
function ring(kind: JungleMonsterKind, n: number, r: number, a0: number, spawnedBySplit = false): JungleSlotDef[] {
  const out: JungleSlotDef[] = [];
  for (let i = 0; i < n; i += 1) {
    const a = ((a0 + (360 * i) / n) * Math.PI) / 180;
    out.push({
      kind,
      dx: Math.round(Math.cos(a) * r * 100) / 100,
      dz: Math.round(Math.sin(a) * r * 100) / 100,
      ...(spawnedBySplit ? { spawnedBySplit: true } : {}),
    });
  }
  return out;
}

interface BlueCampSpec {
  readonly letter: JungleCampLetter;
  readonly x: number;
  readonly z: number;
  readonly spawnSec: number;
  readonly respawnSec: number;
  readonly slots: readonly JungleSlotDef[];
}

/**
 * Blue-side camp centres (world x, z). Read from the camp picture (2000px, 12.5 px/m, image right = +z, image up = +x;
 * checked against the towers / Tổng đàn and the stone rings of tools/tamlo-map-extract.mjs). B..F sit at the centre of an
 * existing stone ring (CAMPS_BLUE); A has no ring (open ground). Every centre is >= 1.5m from walls.
 * 24a: A moved out of the Blue bot outer tower ring to the grass gap between the two tree clusters east of it
 * (19.2m from tower (9, -61) > range 11.5 + 3m; 2.0m wall clearance; 6.4m from B).
 * 26a: A moved again (6.4m from B was too close) to the open grass south-west of that tree clump, where the user's
 * Thương Khách stood in .agbridge/shots/26-coc-move.webp (matched with a same-camera render: Red (-20.2, 47.4)), nudged
 * 1.6m into the open for >= 2m wall clearance: Blue (20.4, -45.8) / Red (-20.4, 45.8), 19.0m from the nearest tower
 * (> 11.5 + 3m) and 15.2m from B.
 */
const BLUE_CAMPS: readonly BlueCampSpec[] = [
  { letter: 'A', x: 20.4, z: -45.8, spawnSec: JUNGLE_FIRST_SPAWN_SEC, respawnSec: 100, slots: [{ kind: 'coc', dx: 0, dz: 0 }] },
  { letter: 'B', x: 5.6, z: -42.3, spawnSec: JUNGLE_FIRST_SPAWN_SEC, respawnSec: 120, slots: [{ kind: 'sonTac', dx: 0, dz: 0 }] },
  {
    letter: 'C',
    x: -9.3,
    z: -39.2,
    spawnSec: JUNGLE_FIRST_SPAWN_SEC,
    respawnSec: 100,
    slots: [{ kind: 'huyetLang', dx: 0, dz: 0 }, ...ring('huyetLangNho', 2, 1.6, 135)],
  },
  {
    letter: 'D',
    x: -23.4,
    z: -5.4,
    spawnSec: JUNGLE_FIRST_SPAWN_SEC,
    respawnSec: 100,
    slots: [{ kind: 'ung', dx: 0, dz: 0 }, ...ring('ungNho', 5, 1.6, 90)],
  },
  { letter: 'E', x: -37.6, z: 6.4, spawnSec: JUNGLE_FIRST_SPAWN_SEC, respawnSec: 120, slots: [{ kind: 'thucNhanHoa', dx: 0, dz: 0 }] },
  {
    letter: 'F',
    x: -52.1,
    z: 11.1,
    spawnSec: JUNGLE_FIRST_SPAWN_SEC,
    respawnSec: 110,
    // Slots 0-1: the two large ones; 2-6 / 7-11: the small ones split from large 0 / large 1.
    slots: [
      { kind: 'diNhan', dx: 0, dz: -1.2 },
      { kind: 'diNhan', dx: 0, dz: 1.2 },
      ...ring('diNhanNho', 5, 1.7, 180, true),
      ...ring('diNhanNho', 5, 1.7, 0, true),
    ],
  },
];

/** G (Bắc hải cung chủ): upper-left river pit; H (Viking) is its mirror. I1 (Dã miêu) on the river; I2 its mirror. */
const G_POS = { x: 33.1, z: -26.9 };
const I1_POS = { x: 13.8, z: -14.6 };

function buildCamps(): JungleCampDef[] {
  const out: JungleCampDef[] = [];
  for (const side of [0, 1] as const) {
    const s = side === 0 ? 1 : -1;
    for (const c of BLUE_CAMPS) {
      out.push({
        letter: c.letter,
        name: `${c.letter}${side + 1}`,
        side,
        x: c.x * s,
        z: c.z * s,
        leash: JUNGLE_LEASH,
        spawnTicks: sec(c.spawnSec),
        respawnTicks: sec(c.respawnSec),
        slots: c.slots.map((sl) => ({ ...sl, dx: sl.dx * s, dz: sl.dz * s })),
      });
    }
  }
  out.push({
    letter: 'G',
    name: 'G',
    side: -1,
    x: G_POS.x,
    z: G_POS.z,
    leash: JUNGLE_BOSS_LEASH,
    spawnTicks: sec(300),
    respawnTicks: sec(300),
    slots: [{ kind: 'bacHai', dx: 0, dz: 0 }],
  });
  out.push({
    letter: 'H',
    name: 'H',
    side: -1,
    x: -G_POS.x,
    z: -G_POS.z,
    leash: JUNGLE_BOSS_LEASH,
    spawnTicks: sec(180),
    respawnTicks: sec(240),
    slots: [{ kind: 'viking', dx: 0, dz: 0 }],
  });
  for (const s of [1, -1] as const) {
    out.push({
      letter: 'I',
      name: s === 1 ? 'I1' : 'I2',
      side: -1,
      x: I1_POS.x * s,
      z: I1_POS.z * s,
      leash: JUNGLE_CAT_RUN_RADIUS,
      spawnTicks: sec(JUNGLE_FIRST_SPAWN_SEC),
      respawnTicks: sec(90),
      slots: [{ kind: 'daMieu', dx: 0, dz: 0 }],
    });
  }
  return out;
}

/** All 16 camps: A1..F1 (0..5), A2..F2 (6..11), G (12), H (13), I1 (14), I2 (15). */
export const TAM_LO_JUNGLE_CAMPS: readonly JungleCampDef[] = buildCamps();
export const JUNGLE_CAMP_I1 = 14;
export const JUNGLE_CAMP_I2 = 15;

export function slotHome(camp: JungleCampDef, slot: number): { x: number; z: number } {
  const s = camp.slots[slot]!;
  return { x: camp.x + s.dx, z: camp.z + s.dz };
}

/** Static per-kind values (not carried on the wire). */
export function monsterStaticOf(kind: JungleMonsterKind): Pick<MonsterState, 'radius' | 'attackRange' | 'moveSpeed'> {
  return {
    radius: JUNGLE_MONSTERS[kind].radius,
    attackRange: JUNGLE_MELEE_RANGE,
    moveSpeed: kind === 'daMieu' ? JUNGLE_CAT_SPEED : JUNGLE_CHASE_SPEED,
  };
}
