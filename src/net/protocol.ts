import { createInitialBoss } from '../sim/boss';
import { DEFAULT_CHARACTER_ID, defaultMaxHpOf, getCharacter, maxShieldOf } from '../sim/characters';
import { DEFAULT_CONFIG, TLC_BOSS_IDS, TLC_TEAM_SIZE, resolveConfig } from '../sim/config';
import { getSkill } from '../sim/skills';
import {
  TAM_LO_ITEM_SLOTS,
  decodeFighterItems,
  encodeFighterItems,
  getTamLoItem,
  type TamLoInvWire,
} from '../sim/tamLo/items';
import { TAM_LO_ARENA_HALF_SIZE, TAM_LO_BRUTE_SCALE, TAM_LO_OBSTACLES } from '../sim/tamLo/mapConfig';
import { createInitialTamLoState, createTamLoStructures, minionStatsForKind } from '../sim/tamLo/tamLo';
import { quantizeWardCoord } from '../sim/tamLo/wards';
import {
  decodeSubSkillState,
  encodeSubSkillState,
  normalizeTamLoSubSkills,
  type TamLoSubSkillWire,
} from '../sim/tamLo/subSkills';
import {
  JUNGLE_KIND_ORDER,
  JUNGLE_MONSTERS,
  JUNGLE_TEAM,
  TAM_LO_JUNGLE_CAMPS,
  monsterStaticOf,
  slotHome,
} from '../sim/tamLo/jungle';
import type {
  ActiveCast,
  ArenaBounds,
  BalanceId,
  BigArrowState,
  BossKind,
  BossPhaseState,
  BossState,
  Command,
  CotTranZoneState,
  FighterInit,
  FighterPhaseState,
  FighterState,
  FighterTier,
  JungleMonsterKind,
  JungleMonsterPhase,
  KepBank,
  MatchPhase,
  MinionKind,
  MinionState,
  MonsterState,
  PendingHit,
  SimConfig,
  SimMatchMode,
  StructureState,
  TamLoLaneId,
  TamLoSubSkillId,
  TamLoWorldState,
  TeamId,
  TlcWinReason,
} from '../sim/types';
import type { WorldSnapshot } from '../sim/world';

export const PROTOCOL_VERSION = 1;
export const DEFAULT_SERVER_PORT = 8787;
export const MAX_ROLLBACK_TICKS = 12;
export const HASH_INTERVAL_TICKS = 30;
export const SNAPSHOT_INTERVAL_TICKS = 120;
export const BATCH_INTERVAL_TICKS = 3;
export const MAX_COMMANDS_PER_SECOND = 30;
export const LEAD_BUFFER_TICKS = 2;
export const RTT_FILTER_SAMPLES = 5;
export const HISTORY_BUFFER_TICKS = 360;
export const BOT_FILL_WAIT_MS = 10_000;
/** Max wait before opening the load gate (Lôi đài waits for every human; TLC waits for the first human). */
export const LOAD_GATE_WAIT_MS = 8_000;
/** Tam Lộ loads far more models: wait longer so a slow machine does not miss the opening. */
export const LOAD_GATE_WAIT_TAM_LO_MS = 40_000;
export const ROLLBACK_SMOOTH_THRESHOLD_M = 0.05;
export const ROLLBACK_SMOOTH_DURATION_SEC = 0.1;

export const MSG_C_JOIN = 0;
export const MSG_C_PING = 1;
export const MSG_C_CMD = 2;
export const MSG_C_START_BOTS = 3;
export const MSG_C_RESEND = 4;
export const MSG_C_DESYNC = 5;
export const MSG_C_LOADED = 6; // [6] models + shaders warmed, ready for the countdown

export const MSG_S_WELCOME = 10;
export const MSG_S_ROOM_INFO = 11;
export const MSG_S_MATCH_START = 12;
export const MSG_S_PONG = 13;
export const MSG_S_CMDS = 14;
export const MSG_S_AMEND = 15;
export const MSG_S_HASH = 16;
export const MSG_S_SNAP = 17;
export const MSG_S_ERROR = 18;
export const MSG_S_GO = 19; // [19] load gate opened: the server clock starts now

// Lobby / room layer (9c). 20..39 client -> server, 40..59 server -> client.
export const MSG_C_HELLO = 20; // [20, nickname, token?]
export const MSG_C_LIST = 21; // [21]
export const MSG_C_CREATE = 22; // [22, roomName, password, (ignored legacy size), rounds, mode?]
export const MSG_C_ROOM_JOIN = 23; // [23, roomId, password]
export const MSG_C_LEAVE = 24; // [24]
export const MSG_C_SLOT = 25; // [25, slot]
export const MSG_C_READY = 26; // [26, 0|1]
export const MSG_C_ADD_BOT = 27; // [27, slot, 'easy'|'normal'|'hard']
export const MSG_C_REMOVE_BOT = 28; // [28, slot]
export const MSG_C_KICK = 29; // [29, slot]
export const MSG_C_START = 30; // [30]
export const MSG_C_CHAR = 32; // [32, slot, characterId] pick a character (own slot, or host for a bot slot)
export const MSG_C_TEAM = 33; // [33, 0|1] switch to Blue/Red (first free slot of that team, max 5 each)
export const MSG_C_MODE = 34; // [34, mode, tlcTeamSize?, botDiff?] host switches room mode, TLC size (1..18) and/or Tam Lộ bot difficulty
export const MSG_C_BALANCE = 35; // [35, 'v1'|'v2'] host picks the room's balance set (16r)
export const MSG_C_BACK = 31; // [31] summary screen closed: return THIS player to the room
export const MSG_S_HELLO = 40; // [40, token, nickname, 'none'|'room'|'match']
export const MSG_S_ROOMS = 41; // [41, LobbyRoomSummary[]]
export const MSG_S_ROOM = 42; // [42, LobbyRoomView]
export const MSG_S_LEFT = 43; // [43, 'left'|'kicked'|'closed']
export const MSG_S_LOBBY_ERR = 44; // [44, code, message]

export const LOBBY_MAX_ROOMS = 50;
/** Free-form online Lôi đài rooms: each team holds 0..5 fighters; teams may be uneven. */
export const LOBBY_TEAM_MAX = 5;
/** Online Thế Lực Chiến rooms: each team holds up to 18 humans (bots auto-fill to 18v18 on start). */
export const LOBBY_TLC_TEAM_MAX = TLC_TEAM_SIZE;
/** Online Tam Lộ rooms: 5v5, bots auto-fill the empty places on start. */
export const LOBBY_TAM_LO_TEAM_MAX = 5;
export const LOBBY_RECONNECT_GRACE_MS = 90_000;
export const LOBBY_NICK_MAX = 16;
export const LOBBY_ROOM_NAME_MAX = 24;
export const LOBBY_PASSWORD_MAX = 32;

export function isLobbyMessageType(t: unknown): boolean {
  return typeof t === 'number' && ((t >= 20 && t <= 39) || (t >= 40 && t <= 59));
}

export type LobbyBotDifficulty = 'easy' | 'normal' | 'hard';
export type LobbyStage = 'waiting' | 'playing';
export type LobbyGameMode = 'loiDai' | 'theLucChien' | 'tamLo';

/** Modes whose empty places are filled with bots by the server at match start (no per-slot bots in the room). */
export function isAutoFillMode(mode: LobbyGameMode | undefined): boolean {
  return mode === 'theLucChien' || mode === 'tamLo';
}

export interface LobbyRoomSummary {
  readonly id: string;
  readonly name: string;
  /** 16r: 'v2' = "Mới" balance set; omitted (older servers) = v1. */
  readonly balance?: BalanceId;
  /** Room mode ('loiDai' when omitted by older servers). */
  readonly mode?: LobbyGameMode;
  readonly size: number;
  readonly humans: number;
  readonly slots: number;
  /** Fighters (humans + bots in Lôi đài, humans per team in TLC) [blue, red]. */
  readonly fighters: readonly [number, number];
  readonly locked: boolean;
  readonly stage: LobbyStage;
}

export interface LobbySlotView {
  readonly slot: number;
  readonly team: 0 | 1;
  readonly kind: 'empty' | 'human' | 'bot';
  readonly name: string;
  readonly ready: boolean;
  readonly connected: boolean;
  /** Still on the end-of-match scoreboard (has not returned to the room yet). */
  readonly onSummary?: boolean;
  readonly isHost: boolean;
  readonly diff: LobbyBotDifficulty | null;
  /** Selected character id. */
  readonly char?: string;
  /** 70 Tam Lộ: 2 chosen sub-skills. */
  readonly subSkills?: readonly [TamLoSubSkillId, TamLoSubSkillId];
}

export interface LobbyRoomView {
  readonly id: string;
  readonly name: string;
  /** 16r: 'v2' = "Mới" balance set; omitted (older servers) = v1. */
  readonly balance?: BalanceId;
  /** Room mode ('loiDai' when omitted by older servers). */
  readonly mode?: LobbyGameMode;
  readonly size: number;
  readonly rounds: number;
  readonly locked: boolean;
  readonly stage: LobbyStage;
  readonly mySlot: number;
  readonly isHost: boolean;
  readonly canStart: boolean;
  readonly slots: readonly LobbySlotView[];
  /** Tam Lộ rooms: difficulty of the auto-filled bots. */
  readonly botDiff?: LobbyBotDifficulty;
  /** Connected humans still on the scoreboard (bots excluded). */
  readonly waitingBack?: number;
}

/** Strip control chars / angle brackets, collapse whitespace, trim, cap length. */
export function sanitizeNickname(raw: unknown, max: number = LOBBY_NICK_MAX): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}

export type WireCmd =
  | readonly [0, number, number, number]
  | readonly [1, number, number, 0 | 1]
  | readonly [1, number, number, 0 | 1, 1]
  | readonly [2, number, number | string]
  | readonly [3, number, 0 | 1]
  | readonly [4, number]
  | readonly [5, number, string]
  | readonly [6, number, number]
  | readonly [7, number, 0 | 1]
  /** 24a placeWard: [8, actor, x, z] on the 0.1m grid. */
  | readonly [8, number, number, number]
  /** 70 subSkill: [9, actor, slot, x|null, z|null, targetId|null]. */
  | readonly [9, number, 0 | 1, number | null, number | null, number | null]
  /** 91a aimSkill: [10, actor, skillId, x, z] on the 0.1m grid. */
  | readonly [10, number, string, number, number];

export interface WireFighterInit {
  readonly id: number;
  readonly teamId: TeamId;
  readonly name: string;
  readonly isBot: boolean;
  /** Omitted = default character (Thương Khách). */
  readonly characterId?: string;
  /** 70 Tam Lộ: 2 chosen sub-skills. */
  readonly subSkills?: readonly [TamLoSubSkillId, TamLoSubSkillId];
  /** Omitted = 'human'. */
  readonly tier?: FighterTier;
  /** Optional explicit spawn pose (used by TLC shuffled spawns). */
  readonly x?: number;
  readonly z?: number;
  readonly facing?: number;
}

export type WirePendingHit = readonly [
  id: number,
  attackerId: number,
  targetId: number,
  skillCode: number | string,
  hitIndex: number,
  triggerTick: number,
  baseDamage: number,
  multiplier?: number,
  bonus?: number,
  procs?: readonly string[],
  grantGroupId?: number | null,
  dodgeMult?: number | null,
  hutMauGroupId?: number | null,
  hutMauSideExcluded?: readonly number[] | null,
  noDodge?: 0 | 1 | null,
  nguTinhDodgedIds?: readonly number[] | null,
  nguTinhPassedIds?: readonly number[] | null,
  proc?: string | null,
  nguTinhOnly?: 0 | 1 | null,
  /** 16s v2: once-per-cast on-hit ability group id. */
  fxGroupId?: number | null,
  /** 19a (Tam Lộ ranged projectiles): tracked projectile world coords. */
  projX?: number | null,
  projZ?: number | null,
  /** 92: true when baseDamage already includes release/commit-time attacker multipliers (e.g. Thiên Kiếm Giáng). */
  preScaledAttacker?: 0 | 1 | null,
];

export interface WireFighterSparse {
  readonly hp?: number;
  readonly mp?: number;
  readonly maxHp?: number;
  readonly maxMp?: number;
  readonly ms?: number;
  readonly ch?: string;
  readonly tr?: FighterTier;
  readonly ev?: number | null;
  readonly st?: FighterPhaseState;
  readonly rt?: number;
  readonly tid?: number | null;
  readonly aa?: 1;
  readonly mt?: readonly [number, number];
  readonly rm?: readonly [number, number];
  readonly cs?: number | string;
  readonly ca?: readonly [
    number | string,
    number,
    number,
    0 | 1,
    (readonly string[])?,
    number?,
    (0 | 1)?,
    (0 | 1)?,
    (number | null)?,
    (number | null)?,
  ];
  /** status effects [root, poison, stored, storedTicks, dodgeBuff, combo, comboTicks] */
  readonly fx?: readonly [number, number, number, number, number, number, number];
  /** Đao khách Nhiệt đan stacks (omitted when 0). */
  readonly nd?: number;
  /** Tam Lộ Đao khách Nhiệt đan decay countdown ticks (omitted when 0). */
  readonly ndd?: number;
  /** Rage state [rageHits, rageTicks] (omitted when both 0). */
  readonly rg?: readonly [number, number];
  /** Ninja Tốc Kích state [targetId (-1=null), elapsedTicks, gapTicks, active 0|1] (omitted when clear). */
  readonly tk?: readonly [number, number, number, 0 | 1];
  /** Đại phu effects + Boss Nhỏ buff [suyNhuocTicks, suyNhuocHpCut, hoiXuanTicks, bossBuffTicks?, hoiXuanZoneTicks?] (omitted when all 0). */
  readonly df?:
    | readonly [number, number, number]
    | readonly [number, number, number, number]
    | readonly [number, number, number, number, number];
  /** 16f Kinh Công remaining ticks (omitted when 0). */
  readonly kc?: number;
  /** 90a Ninja Độc tán [docTan, docTanTicks, docTanGapTicks?, docTanLastTargetId?] (omitted when all default). */
  readonly dt?:
    | readonly [number, number]
    | readonly [number, number, number, number | null];
  /** 90a Ninja F4 Tàng Hình remaining ticks (omitted when 0). */
  readonly th?: number;
  /** 90a Per-fighter click-lock on a stealthed enemy ninja (omitted when null). */
  readonly cl?: number;
  /** 91a Quyền Sư F4 Cuồng Khí [amount, ticks] (omitted when both 0). */
  readonly ck?: readonly [number, number];
  /** 93a Thương Khách F2 Kim Long Quyển [ticks, hpBonus] (omitted when both 0). */
  readonly lq?: readonly [number, number];
  /** 93c Bách Phong F3 U Minh Cốt Trận [on (0|1), pulseCd, drainPhase] (omitted when all 0). */
  readonly ct?: readonly [0 | 1, number, number];
  /** 91a Queued directional aim unit vector [dx, dz] (omitted when null). */
  readonly qa?: readonly [number, number];
  /** 16o Bách Phong lowest HP in the open F1/F2 window. */
  readonly bl?: number;
  /** 16p Bách Phong HP history min-queue [tick, hp, ...]. */
  readonly bh?: readonly number[];
  /** 16r v2 Cung thủ shield (omitted when full). */
  readonly sh?: number;
  /** 16r v2 Uất Khí points (omitted when 0). */
  readonly uk?: number;
  /** 16r v2 Tụ Kiếm [dodges stored, damage stored, ticks left] (omitted when 0; a bare number = dodges only, old format). */
  readonly tq?: number | readonly [number, number, number];
  /** 16s v2 timed effects [camDuoc, phaKhi, phaThe, chienHon, noTam, tuLuc] ticks (omitted when all 0). */
  readonly v2?: readonly [number, number, number, number, number, number];
  /** 16s v2 Chảy Máu [ticks left, HP per second, source fighter id] (omitted when not bleeding). */
  readonly bd?: readonly [number, number, number];
  /** 16s v2 Ấn Sát [marks, ticks left] (omitted when 0). */
  readonly an?: readonly [number, number];
  readonly kb?: readonly [number, number, number];
  readonly qs?: number | string;
  readonly cd?: Readonly<Record<string, number>>;
  readonly hpp?: number;
  readonly mpp?: number;
  readonly hpc?: number;
  readonly apc?: number;
  readonly mpc?: number;
  readonly hr?: number;
  /** stats [kills, deaths, damage, bestKep, contribution?, assists? (26a)] */
  readonly sk?:
    | readonly [number, number, number, number]
    | readonly [number, number, number, number, number]
    | readonly [number, number, number, number, number, number];
  /** 16af Tam Lộ recall channel ticks (omitted when 0). */
  readonly rc?: number;
  /** 16ah Tam Lộ vision bitmask (omitted when 3). */
  readonly vm?: number;
  /** 16ah Tam Lộ reveal ticks [team0, team1] (omitted when [0, 0]). */
  readonly rv?: readonly [number, number];
  /** 16ak Tam Lộ level (omitted = 1) and cumulative XP (omitted = 0). */
  readonly lv?: number;
  readonly xp?: number;
  /** 16am Tam Lộ gold / inventory / item timers (always present in tamLo snapshots). */
  readonly it?: TamLoInvWire;
  /** 70 Tam Lộ 2-slot sub-skills state (present in tamLo snapshots). */
  readonly ss?: TamLoSubSkillWire;
}

export type WireFighterEntry =
  | readonly [id: number, x: number, z: number, facing: number]
  | readonly [id: number, x: number, z: number, facing: number, sparse: WireFighterSparse];

export interface WireBossSparse {
  readonly k?: BossKind;
  readonly tm?: TeamId;
  readonly hp?: number;
  readonly maxHp?: number;
  readonly st?: BossPhaseState;
  readonly tid?: number | null;
  readonly at?: number;
  readonly ad?: 1;
  readonly rt?: number;
  readonly hr?: number;
  readonly sk?: readonly [0 | 1, number, number];
  readonly ak?: readonly (readonly [number, number])[];
  readonly df?: readonly [number, number, number, number];
}

export type WireBossEntry =
  | readonly [id: number]
  | readonly [id: number, x: number, z: number, facing: number]
  | readonly [id: number, x: number, z: number, facing: number, sparse: WireBossSparse];

export interface WireStructureSparse {
  readonly hp?: number;
  readonly cd?: number;
  readonly tid?: number | null;
  readonly hs?: number;
  readonly hr?: number;
  readonly f?: number;
  /** 16ao barracks respawn ticks left. */
  readonly rt?: number;
}

export type WireStructureEntry =
  | readonly [id: number]
  | readonly [id: number, sparse: WireStructureSparse];

export type WireMinionEntry = readonly [
  id: number,
  kind: 0 | 1 | 2 | 3,
  lane: 0 | 1 | 2,
  teamId: TeamId,
  x: number,
  z: number,
  facing: number,
  hp: number,
  maxHp: number,
  dmg: number,
  structureDmgMult: number,
  waypointIndex: number,
  targetId: number | null,
  attackCooldown: number,
  retargetCooldown: number,
  returning: 0 | 1,
  hitReactTicks: number,
  rootTicks: number,
  poisonTicks: number,
  suyNhuocTicks: number,
  suyNhuocHpCut: number,
  visibleMask?: number,
  reveal0?: number,
  reveal1?: number,
  bleedTicks?: number,
  bleedDps?: number,
  bleedSrc?: number,
];

export type WireTamLoState = readonly [
  elapsedTicks: number,
  waveCount: number,
  nextMinionId: number,
  heroAggro: readonly (readonly [number, number, TeamId, number])[],
  assistLog?: readonly (readonly [number, number, TeamId, number])[],
  firstBlood?: number,
  /** 23b jungle (omitted = initial jungle state). */
  jungle?: WireJungleState,
  /** 24a Mắt canh wards (omitted = none). */
  wards?: WireWardState,
];

/** 24a: [nextWardId, flat [id, teamId, ownerId, x, z, expireTick, hp (26a)] x ward count]. */
export type WireWardState = readonly [nextWardId: number, wards: readonly number[]];

function encodeWards(tl: TamLoWorldState): WireWardState {
  const flat: number[] = [];
  for (const w of tl.wards) flat.push(w.id, w.teamId, w.ownerId, normNum(w.x), normNum(w.z), w.expireTick, w.hp);
  return [tl.nextWardId, flat];
}

function decodeWards(w: WireWardState | undefined, into: TamLoWorldState): void {
  if (!w) return;
  into.nextWardId = w[0];
  into.wards = [];
  const flat = w[1];
  for (let i = 0; i + 6 < flat.length; i += 7) {
    into.wards.push({
      id: flat[i]!,
      teamId: flat[i + 1] === 1 ? 1 : 0,
      ownerId: flat[i + 2]!,
      x: normNum(flat[i + 3]!),
      z: normNum(flat[i + 4]!),
      expireTick: flat[i + 5]!,
      hp: flat[i + 6]!,
    });
  }
}

/** 23b jungle monster: dynamic fields only (radius / reach / speed / home come from the kind + camp slot). */
export interface WireMonsterSparse {
  /** 28: spawn strength factor k when not 1. */
  readonly pw?: number;
  /** maxHp when not round(kind default x k). */
  readonly mh?: number;
  readonly cd?: number;
  /** attackTick / slamTick when not -1. */
  readonly at?: number;
  readonly sc?: number;
  readonly sl?: number;
  /** Dã miêu run point when not the slot home. */
  readonly fx?: number;
  readonly fz?: number;
  /** damagers flat [id, tick, id, tick, ...]. */
  readonly dm?: readonly number[];
  readonly hr?: number;
  readonly rt?: number;
  readonly pt?: number;
  readonly sn?: number;
  readonly sh?: number;
  readonly bl?: readonly [number, number, number];
  /** 27: fog visibility mask (omitted when 0). */
  readonly vm?: number;
}

export type WireMonsterEntry =
  | readonly [id: number, kind: number, camp: number, slot: number, x: number, z: number, facing: number, hp: number, state: number, targetId: number | null]
  | readonly [
      id: number,
      kind: number,
      camp: number,
      slot: number,
      x: number,
      z: number,
      facing: number,
      hp: number,
      state: number,
      targetId: number | null,
      sparse: WireMonsterSparse,
    ];

/** [nextMonsterId, camps flat [respawnTicks, mode, lastHitTick] x camp count, monsters]. */
export type WireJungleState = readonly [nextMonsterId: number, camps: readonly number[], monsters: readonly WireMonsterEntry[]];

const MONSTER_STATES: readonly JungleMonsterPhase[] = ['idle', 'fight', 'return', 'flee'];

function encodeJungle(tl: TamLoWorldState): WireJungleState {
  const camps: number[] = [];
  for (const c of tl.camps) camps.push(c.respawnTicks, c.mode, c.lastHitTick);
  const monsters = tl.monsters.map((m): WireMonsterEntry => {
    const sp: { -readonly [K in keyof WireMonsterSparse]: WireMonsterSparse[K] } = {};
    const def = JUNGLE_MONSTERS[m.monsterKind];
    const home = slotHome(TAM_LO_JUNGLE_CAMPS[m.camp]!, m.slot);
    if (m.power !== 1) sp.pw = m.power;
    if (m.maxHp !== Math.max(1, Math.round(def.hp * m.power))) sp.mh = m.maxHp;
    if (m.attackCooldown !== 0) sp.cd = m.attackCooldown;
    if (m.attackTick !== -1) sp.at = m.attackTick;
    if (m.slamCooldown !== 0) sp.sc = m.slamCooldown;
    if (m.slamTick !== -1) sp.sl = m.slamTick;
    if (m.fleeX !== home.x || m.fleeZ !== home.z) {
      sp.fx = normNum(m.fleeX);
      sp.fz = normNum(m.fleeZ);
    }
    if (m.damagers.length > 0) sp.dm = m.damagers.flatMap((d) => [d.id, d.tick]);
    if (m.hitReactTicks !== 0) sp.hr = m.hitReactTicks;
    if (m.rootTicks !== 0) sp.rt = m.rootTicks;
    if (m.poisonTicks !== 0) sp.pt = m.poisonTicks;
    if (m.suyNhuocTicks !== 0) sp.sn = m.suyNhuocTicks;
    if (m.suyNhuocHpCut !== 0) sp.sh = m.suyNhuocHpCut;
    if (m.visibleMask !== 0) sp.vm = m.visibleMask;
    if ((m.bleedTicks ?? 0) > 0) sp.bl = [m.bleedTicks!, m.bleedDps ?? 0, m.bleedSrc ?? 0];
    const base = [
      m.id,
      JUNGLE_KIND_ORDER.indexOf(m.monsterKind),
      m.camp,
      m.slot,
      normNum(m.x),
      normNum(m.z),
      normNum(m.facing),
      m.hp,
      MONSTER_STATES.indexOf(m.state),
      m.targetId,
    ] as const;
    return Object.keys(sp).length > 0 ? [...base, sp] : base;
  });
  return [tl.nextMonsterId, camps, monsters];
}

function decodeJungle(w: WireJungleState | undefined, into: TamLoWorldState): void {
  if (!w) return;
  into.nextMonsterId = w[0];
  const flat = w[1];
  for (let i = 0; i < into.camps.length; i += 1) {
    const c = into.camps[i]!;
    if (3 * i + 2 >= flat.length) break;
    c.respawnTicks = flat[3 * i]!;
    c.mode = (flat[3 * i + 1]! === 1 ? 1 : flat[3 * i + 1]! === 2 ? 2 : 0);
    c.lastHitTick = flat[3 * i + 2]!;
  }
  into.monsters = [];
  for (const e of w[2]) {
    const kind: JungleMonsterKind = JUNGLE_KIND_ORDER[e[1]] ?? 'coc';
    const camp = TAM_LO_JUNGLE_CAMPS[e[2]];
    if (!camp || !camp.slots[e[3]]) continue;
    const sp: WireMonsterSparse = e.length > 10 ? (e[10] as WireMonsterSparse) : {};
    const home = slotHome(camp, e[3]);
    const st = monsterStaticOf(kind);
    const dm = sp.dm ?? [];
    const damagers: { id: number; tick: number }[] = [];
    for (let i = 0; i + 1 < dm.length; i += 2) damagers.push({ id: dm[i]!, tick: dm[i + 1]! });
    const monster: MonsterState = {
      id: e[0],
      monsterKind: kind,
      camp: e[2],
      slot: e[3],
      teamId: JUNGLE_TEAM,
      characterId: 'monster',
      x: normNum(e[4]),
      z: normNum(e[5]),
      facing: normNum(e[6]),
      hp: e[7],
      maxHp: sp.mh ?? Math.max(1, Math.round(JUNGLE_MONSTERS[kind].hp * (sp.pw ?? 1))),
      power: sp.pw ?? 1,
      radius: st.radius,
      attackRange: st.attackRange,
      moveSpeed: st.moveSpeed,
      state: MONSTER_STATES[e[8]] ?? 'idle',
      targetId: e[9],
      attackCooldown: sp.cd ?? 0,
      attackTick: sp.at ?? -1,
      slamCooldown: sp.sc ?? 0,
      slamTick: sp.sl ?? -1,
      fleeX: sp.fx ?? home.x,
      fleeZ: sp.fz ?? home.z,
      damagers,
      hitReactTicks: sp.hr ?? 0,
      rootTicks: sp.rt ?? 0,
      poisonTicks: sp.pt ?? 0,
      suyNhuocTicks: sp.sn ?? 0,
      suyNhuocHpCut: sp.sh ?? 0,
      ...(sp.bl ? { bleedTicks: sp.bl[0], bleedDps: sp.bl[1], bleedSrc: sp.bl[2] } : {}),
      visibleMask: sp.vm ?? 0,
    };
    into.monsters.push(monster);
  }
}

export type WireBigArrowEntry = readonly [
  id: number,
  ownerId: number,
  teamId: TeamId,
  x: number,
  z: number,
  dx: number,
  dz: number,
  speed: number,
  baseDamage: number,
  bonus: number,
  atkMult: number,
  spawnX: number,
  spawnZ: number,
  ageTicks: number,
];

export interface CompactWorldSnapshot {
  readonly t: number;
  readonly r?: number;
  readonly p?: MatchPhase;
  readonly ptl?: number;
  readonly rse?: 0;
  readonly lrd?: 1;
  readonly sc?: readonly [number, number];
  readonly w?: number | null;
  readonly wr?: TlcWinReason;
  readonly rng: number;
  readonly nhi?: number;
  readonly f: readonly WireFighterEntry[];
  readonly b?: readonly WireBossEntry[];
  readonly st?: readonly WireStructureEntry[];
  readonly mn?: readonly WireMinionEntry[];
  readonly tl?: WireTamLoState;
  readonly ph?: readonly WirePendingHit[];
  readonly ba?: readonly WireBigArrowEntry[];
  readonly nba?: number;
  readonly cz?: readonly (readonly [number, number, 0 | 1, number, number, number, number, number])[];
  readonly ncz?: number;
}

export interface CompactConfigOverrides {
  readonly mode?: SimMatchMode;
  readonly rounds?: number;
  readonly countdownTicks?: number;
  readonly warmupTicks?: number;
  readonly tlcWaitTicks?: number;
  readonly tlcMatchTicks?: number;
  readonly arenaHalfSize?: number;
  readonly arenaBounds?: ArenaBounds;
  readonly obstacles?: readonly { readonly x: number; readonly z: number; readonly r: number }[];
  readonly roundEndWaitTicks?: number;
  readonly evadeChance?: number;
  readonly maxMp?: number;
  readonly unlimitedMp?: boolean;
  readonly hpPotionsPerRound?: number;
  readonly mpPotionsPerRound?: number;
  /** 16r/16af: 'v2' or 'v1' (omitted = default for mode). */
  readonly balance?: BalanceId;
}

export interface MatchStartPayload {
  readonly seed: number;
  readonly localFighterId: number;
  readonly config: CompactConfigOverrides;
  readonly fighters: readonly WireFighterInit[];
  readonly currentTick: number;
  /** 1 = the server clock is held until every human sent MSG_C_LOADED (or the gate times out). */
  readonly gate?: 1;
  /** Time dilation (0.5..1). Absent = 1. Server-owned so client and server tick lengths always agree. */
  readonly gameSpeed?: number;
}

export interface RoomInfoPayload {
  readonly roomId: string;
  readonly size: number;
  readonly humanCount: number;
  readonly totalSlots: number;
  readonly secondsLeft: number;
  readonly isHost: boolean;
  readonly fighters: readonly WireFighterInit[];
}

export interface NetFaultConfig {
  readonly lagMs: number;
  readonly jitterMs: number;
  readonly lossRate: number;
}

export const ZERO_FAULT_CONFIG: NetFaultConfig = {
  lagMs: 0,
  jitterMs: 0,
  lossRate: 0,
};

/** Round coordinates to 1mm (1e-3) before prediction & wire send so client/server share identical numbers. */
export function quantizeCoord(v: number): number {
  const r = Math.round(v * 1000) / 1000;
  return r === 0 ? 0 : r;
}

/** Normalize incoming command coordinates & fields before applying/sending. */
export function normalizeCommand(cmd: Command): Command {
  if (cmd.type === 'move') {
    return {
      actor: cmd.actor,
      type: 'move',
      x: quantizeCoord(cmd.x),
      z: quantizeCoord(cmd.z),
    };
  }
  if (cmd.type === 'placeWard') {
    return { actor: cmd.actor, type: 'placeWard', x: quantizeWardCoord(cmd.x), z: quantizeWardCoord(cmd.z) };
  }
  if (cmd.type === 'aimSkill') {
    return {
      actor: cmd.actor,
      type: 'aimSkill',
      skillId: cmd.skillId,
      x: quantizeWardCoord(cmd.x),
      z: quantizeWardCoord(cmd.z),
    };
  }
  return cmd;
}

function encodeSkillRef(skillId: string): number | string {
  if (skillId === 'normal') return 0;
  if (skillId === 'phongLoi') return 1;
  return skillId;
}

function decodeSkillRef(ref: number | string): string {
  if (ref === 0) return 'normal';
  if (ref === 1) return 'phongLoi';
  return String(ref);
}

/** Encode a sim Command into a compact wire array. */
export function encodeCommand(cmd: Command): WireCmd {
  switch (cmd.type) {
    case 'move':
      return [0, cmd.actor, quantizeCoord(cmd.x), quantizeCoord(cmd.z)];
    case 'target':
      return cmd.clicked === true
        ? [1, cmd.actor, cmd.targetId, cmd.autoAttack === false ? 0 : 1, 1]
        : [1, cmd.actor, cmd.targetId, cmd.autoAttack === false ? 0 : 1];
    case 'skill':
      return [2, cmd.actor, encodeSkillRef(cmd.skillId)];
    case 'potion':
      return [3, cmd.actor, cmd.kind === 'hp' ? 0 : 1];
    case 'recall':
      return [4, cmd.actor];
    case 'buy':
      return [5, cmd.actor, cmd.itemId];
    case 'sell':
      return [6, cmd.actor, cmd.slot];
    case 'useItem':
      return [7, cmd.actor, cmd.kind === 'active' ? 0 : 1];
    case 'placeWard':
      return [8, cmd.actor, quantizeWardCoord(cmd.x), quantizeWardCoord(cmd.z)];
    case 'aimSkill':
      return [10, cmd.actor, cmd.skillId, quantizeWardCoord(cmd.x), quantizeWardCoord(cmd.z)];
    case 'subSkill':
      return [
        9,
        cmd.actor,
        cmd.slot,
        cmd.x !== undefined ? quantizeWardCoord(cmd.x) : null,
        cmd.z !== undefined ? quantizeWardCoord(cmd.z) : null,
        cmd.targetId !== undefined ? cmd.targetId : null,
      ];
  }
}

/** Validate and decode a compact wire array into a sim Command (returns null if invalid). */
export function decodeCommand(raw: unknown): Command | null {
  if (!Array.isArray(raw) || raw.length < 2) return null;
  const kind = raw[0];
  const actor = raw[1];
  if (typeof actor !== 'number' || !Number.isInteger(actor) || actor < 0) return null;

  if (kind === 4) {
    return { actor, type: 'recall' };
  }
  if (raw.length < 3) return null;

  if (kind === 5) {
    const itemId = raw[2];
    if (typeof itemId !== 'string' || !getTamLoItem(itemId)) return null;
    return { actor, type: 'buy', itemId };
  }
  if (kind === 6) {
    const slot = raw[2];
    if (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot >= TAM_LO_ITEM_SLOTS) return null;
    return { actor, type: 'sell', slot };
  }
  if (kind === 7) {
    const k = raw[2] === 0 ? 'active' : raw[2] === 1 ? 'potion' : null;
    if (!k) return null;
    return { actor, type: 'useItem', kind: k };
  }
  if (kind === 8) {
    const x = raw[2];
    const z = raw[3];
    if (typeof x !== 'number' || typeof z !== 'number' || !Number.isFinite(x) || !Number.isFinite(z)) return null;
    return { actor, type: 'placeWard', x: quantizeWardCoord(x), z: quantizeWardCoord(z) };
  }
  if (kind === 10) {
    if (raw.length !== 5) return null;
    const skillId = raw[2];
    const x = raw[3];
    const z = raw[4];
    if (typeof skillId !== 'string' || !getSkill(skillId, 'tamLo')?.aimSkill) return null;
    if (typeof x !== 'number' || typeof z !== 'number' || !Number.isFinite(x) || !Number.isFinite(z)) return null;
    const qx = quantizeWardCoord(x);
    const qz = quantizeWardCoord(z);
    if (Math.abs(qx) > TAM_LO_ARENA_HALF_SIZE || Math.abs(qz) > TAM_LO_ARENA_HALF_SIZE) return null;
    return { actor, type: 'aimSkill', skillId, x: qx, z: qz };
  }
  if (kind === 9) {
    const slot = raw[2];
    if (slot !== 0 && slot !== 1) return null;
    const xRaw = raw[3];
    const zRaw = raw[4];
    const tRaw = raw[5];
    const x = typeof xRaw === 'number' && Number.isFinite(xRaw) ? quantizeWardCoord(xRaw) : undefined;
    const z = typeof zRaw === 'number' && Number.isFinite(zRaw) ? quantizeWardCoord(zRaw) : undefined;
    const targetId = typeof tRaw === 'number' && Number.isInteger(tRaw) && tRaw >= 0 ? tRaw : undefined;
    return {
      actor,
      type: 'subSkill',
      slot,
      ...(x !== undefined && z !== undefined ? { x, z } : {}),
      ...(targetId !== undefined ? { targetId } : {}),
    };
  }

  if (kind === 0 && raw.length >= 4) {
    const x = raw[2];
    const z = raw[3];
    if (typeof x !== 'number' || typeof z !== 'number' || !Number.isFinite(x) || !Number.isFinite(z)) {
      return null;
    }
    return { actor, type: 'move', x, z };
  }
  if (kind === 1 && raw.length >= 4) {
    const targetId = raw[2];
    const aa = raw[3];
    if (typeof targetId !== 'number' || !Number.isInteger(targetId) || targetId < 0) {
      return null;
    }
    let clicked = false;
    if (raw.length >= 5) {
      if (raw[4] !== 0 && raw[4] !== 1) return null;
      clicked = raw[4] === 1;
    }
    return clicked
      ? { actor, type: 'target', targetId, autoAttack: aa !== 0, clicked: true }
      : { actor, type: 'target', targetId, autoAttack: aa !== 0 };
  }
  if (kind === 2) {
    const skillId = decodeSkillRef(raw[2] as number | string);
    if (!getSkill(skillId) && !getSkill(skillId, 'tamLo')) return null;
    return { actor, type: 'skill', skillId };
  }
  if (kind === 3) {
    const potKind = raw[2] === 1 ? 'mp' : raw[2] === 0 ? 'hp' : null;
    if (!potKind) return null;
    return { actor, type: 'potion', kind: potKind };
  }
  return null;
}

/** Stable canonical sort of commands by `actor` ascending so replay order never depends on arrival order. */
export function sortCommandsCanonical(cmds: readonly Command[]): Command[] {
  if (cmds.length <= 1) return cmds.slice();
  return cmds.slice().sort((a, b) => a.actor - b.actor);
}

/** Same actor, type and arguments (used to keep one copy of a repeated same-tick command). */
export function sameCommand(a: Command, b: Command): boolean {
  if (a.actor !== b.actor || a.type !== b.type) return false;
  if (a.type === 'move' && b.type === 'move') {
    return a.x === b.x && a.z === b.z;
  }
  if (a.type === 'target' && b.type === 'target') {
    return (
      a.targetId === b.targetId &&
      (a.autoAttack ?? true) === (b.autoAttack ?? true) &&
      (a.clicked === true) === (b.clicked === true)
    );
  }
  if (a.type === 'skill' && b.type === 'skill') {
    return a.skillId === b.skillId;
  }
  if (a.type === 'potion' && b.type === 'potion') {
    return a.kind === b.kind;
  }
  if (a.type === 'buy' && b.type === 'buy') {
    return a.itemId === b.itemId;
  }
  if (a.type === 'sell' && b.type === 'sell') {
    return a.slot === b.slot;
  }
  if (a.type === 'useItem' && b.type === 'useItem') {
    return a.kind === b.kind;
  }
  if (a.type === 'placeWard' && b.type === 'placeWard') {
    return a.x === b.x && a.z === b.z;
  }
  if (a.type === 'aimSkill' && b.type === 'aimSkill') {
    return a.skillId === b.skillId && a.x === b.x && a.z === b.z;
  }
  if (a.type === 'subSkill' && b.type === 'subSkill') {
    return a.slot === b.slot && a.x === b.x && a.z === b.z && a.targetId === b.targetId;
  }
  return false;
}

/** Drops repeats of identical commands within one tick, keeping order. */
export function uniqueCommands(cmds: readonly Command[]): Command[] {
  const out: Command[] = [];
  for (const cmd of cmds) if (!out.some((other) => sameCommand(other, cmd))) out.push(cmd);
  return out;
}

function encodeInfinity(n: number): number {
  return n === Infinity ? -1 : n;
}

function decodeInfinity(n: number): number {
  return n === -1 ? Infinity : n;
}

/** Extract only non-default SimConfig overrides for compact MATCH_START payload. */
export function compressConfigOverrides(cfg: SimConfig): CompactConfigOverrides {
  const out: Record<string, unknown> = {};
  if (cfg.mode !== DEFAULT_CONFIG.mode) out.mode = cfg.mode;
  if (cfg.rounds !== DEFAULT_CONFIG.rounds) out.rounds = cfg.rounds;
  if (cfg.countdownTicks !== DEFAULT_CONFIG.countdownTicks) out.countdownTicks = cfg.countdownTicks;
  if (cfg.warmupTicks !== DEFAULT_CONFIG.warmupTicks) out.warmupTicks = cfg.warmupTicks;
  if (cfg.tlcWaitTicks !== DEFAULT_CONFIG.tlcWaitTicks) out.tlcWaitTicks = cfg.tlcWaitTicks;
  if (cfg.tlcMatchTicks !== DEFAULT_CONFIG.tlcMatchTicks) out.tlcMatchTicks = cfg.tlcMatchTicks;
  if (cfg.arenaBounds !== undefined) out.arenaBounds = cfg.arenaBounds;
  if (cfg.mode === 'theLucChien' && cfg.obstacles.length > 0) {
    out.obstacles = cfg.obstacles;
  } else if (cfg.mode === 'tamLo') {
    const sameObstacles =
      cfg.obstacles.length === TAM_LO_OBSTACLES.length &&
      cfg.obstacles.every((o, i) => {
        const d = TAM_LO_OBSTACLES[i]!;
        return o.x === d.x && o.z === d.z && o.r === d.r;
      });
    if (!sameObstacles) out.obstacles = cfg.obstacles;
  }
  if (cfg.mode === 'theLucChien' && cfg.arenaHalfSize !== 57.5) {
    out.arenaHalfSize = cfg.arenaHalfSize;
  } else if (cfg.mode === 'tamLo' && cfg.arenaHalfSize !== TAM_LO_ARENA_HALF_SIZE) {
    out.arenaHalfSize = cfg.arenaHalfSize;
  } else if (cfg.mode === 'loiDai' && cfg.arenaHalfSize !== DEFAULT_CONFIG.arenaHalfSize) {
    out.arenaHalfSize = cfg.arenaHalfSize;
  }
  if (cfg.roundEndWaitTicks !== DEFAULT_CONFIG.roundEndWaitTicks) {
    out.roundEndWaitTicks = cfg.roundEndWaitTicks;
  }
  if (cfg.evadeChance !== DEFAULT_CONFIG.evadeChance) out.evadeChance = cfg.evadeChance;
  if (cfg.maxMp !== DEFAULT_CONFIG.maxMp) out.maxMp = cfg.maxMp;
  if (cfg.unlimitedMp !== DEFAULT_CONFIG.unlimitedMp) out.unlimitedMp = cfg.unlimitedMp;
  if (cfg.hpPotionsPerRound !== DEFAULT_CONFIG.hpPotionsPerRound) {
    out.hpPotionsPerRound = encodeInfinity(cfg.hpPotionsPerRound);
  }
  if (cfg.mpPotionsPerRound !== DEFAULT_CONFIG.mpPotionsPerRound) {
    out.mpPotionsPerRound = encodeInfinity(cfg.mpPotionsPerRound);
  }
  if (cfg.balance === 'v2' || (cfg.mode === 'tamLo' && cfg.balance === 'v1')) {
    out.balance = cfg.balance;
  }
  return out as CompactConfigOverrides;
}

/** Reconstruct full SimConfig from compact overrides. */
export function decompressConfigOverrides(overrides?: CompactConfigOverrides): SimConfig {
  if (!overrides) return resolveConfig();
  return resolveConfig({
    mode: overrides.mode,
    rounds: overrides.rounds,
    countdownTicks: overrides.countdownTicks,
    warmupTicks: overrides.warmupTicks,
    tlcWaitTicks: overrides.tlcWaitTicks,
    tlcMatchTicks: overrides.tlcMatchTicks,
    arenaHalfSize: overrides.arenaHalfSize,
    arenaBounds: overrides.arenaBounds,
    obstacles: overrides.obstacles,
    roundEndWaitTicks: overrides.roundEndWaitTicks,
    evadeChance: overrides.evadeChance,
    maxMp: overrides.maxMp,
    unlimitedMp: overrides.unlimitedMp,
    hpPotionsPerRound:
      overrides.hpPotionsPerRound !== undefined
        ? decodeInfinity(overrides.hpPotionsPerRound)
        : undefined,
    mpPotionsPerRound:
      overrides.mpPotionsPerRound !== undefined
        ? decodeInfinity(overrides.mpPotionsPerRound)
        : undefined,
    ...(overrides.balance !== undefined ? { balance: overrides.balance } : {}),
  });
}

function normNum(v: number): number {
  return v === 0 ? 0 : v;
}

/**
 * Compress a WorldSnapshot for wire transmission, omitting fields equal to defaults
 * (and, when `roster` is given, omitting `characterId`/`tier` matching the match roster).
 */
export function compressSnapshot(
  snap: WorldSnapshot,
  roster?: readonly WireFighterInit[]
): CompactWorldSnapshot {
  const cfg = snap.config;
  let rosterById: Map<number, WireFighterInit> | null = null;
  if (roster && roster.length > 0) {
    rosterById = new Map<number, WireFighterInit>();
    for (const r of roster) rosterById.set(r.id, r);
  }
  const fighters: WireFighterEntry[] = snap.fighters.map((f) => {
    const meta = rosterById?.get(f.id);
    const defaultChar = meta?.characterId ?? DEFAULT_CHARACTER_ID;
    const defaultTier: FighterTier = meta?.tier ?? 'human';
    const defaultMaxHp = defaultMaxHpOf(cfg, f.characterId, f.tier);
    const sp: Record<string, unknown> = {};
    if (f.hp !== f.maxHp) sp.hp = f.hp;
    if (f.mp !== f.maxMp) sp.mp = f.mp;
    if (f.maxHp !== defaultMaxHp) sp.maxHp = f.maxHp;
    if (f.maxMp !== cfg.maxMp) sp.maxMp = f.maxMp;
    if (f.moveSpeed !== cfg.moveSpeed) sp.ms = f.moveSpeed;
    if (f.characterId !== defaultChar) sp.ch = f.characterId;
    if (f.tier !== defaultTier) sp.tr = f.tier;
    if (f.evadeChance !== null) sp.ev = f.evadeChance;
    if (f.state !== 'idle') sp.st = f.state;
    if (f.respawnTicks !== 0) sp.rt = f.respawnTicks;
    if (f.targetId !== null) sp.tid = f.targetId;
    if (f.autoAttack) sp.aa = 1;
    if (f.moveTarget !== null) sp.mt = [normNum(f.moveTarget.x), normNum(f.moveTarget.z)];
    if (f.rememberedMove !== null) sp.rm = [normNum(f.rememberedMove.x), normNum(f.rememberedMove.z)];
    if (f.chaseSkillId !== null) sp.cs = encodeSkillRef(f.chaseSkillId);
    if (f.cast !== null) {
      const base = [encodeSkillRef(f.cast.skillId), f.cast.targetId, f.cast.tick, f.cast.committed ? 1 : 0] as const;
      if (f.cast.aimDx !== undefined && f.cast.aimDz !== undefined) {
        sp.ca = [
          ...base,
          f.cast.procs,
          f.cast.variant,
          f.cast.tocKich ? 1 : 0,
          f.cast.spread ? 1 : 0,
          normNum(f.cast.aimDx),
          normNum(f.cast.aimDz),
        ];
      } else if (f.cast.spread) {
        sp.ca = [...base, f.cast.procs, f.cast.variant, f.cast.tocKich ? 1 : 0, 1];
      } else if (f.cast.tocKich) {
        sp.ca = [...base, f.cast.procs, f.cast.variant, 1];
      } else {
        sp.ca = f.cast.variant > 0 ? [...base, f.cast.procs, f.cast.variant] : f.cast.procs.length > 0 ? [...base, f.cast.procs] : base;
      }
    }
    if (f.kepBank !== null) {
      sp.kb = [f.kepBank.targetId, f.kepBank.count, f.kepBank.lastKepTick];
    }
    if (f.queuedSkillId !== null) sp.qs = encodeSkillRef(f.queuedSkillId);
    if (f.queuedAim !== null) sp.qa = [normNum(f.queuedAim.dx), normNum(f.queuedAim.dz)];
    if (Object.keys(f.cooldowns).length > 0) sp.cd = f.cooldowns;
    if (f.hpPotions !== cfg.hpPotionsPerRound) sp.hpp = encodeInfinity(f.hpPotions);
    if (f.mpPotions !== cfg.mpPotionsPerRound) sp.mpp = encodeInfinity(f.mpPotions);
    if (f.hpPotionCd !== 0) sp.hpc = f.hpPotionCd;
    if (f.mpPotionCd !== 0) sp.mpc = f.mpPotionCd;
    if (f.autoPotionCd !== 0) sp.apc = f.autoPotionCd;
    if (f.hitReactTicks !== 0) sp.hr = f.hitReactTicks;
    if (f.rootTicks || f.poisonTicks || f.storedBonus || f.storedBonusTicks || f.dodgeBuff || f.combo || f.comboTicks) {
      sp.fx = [f.rootTicks, f.poisonTicks, f.storedBonus, f.storedBonusTicks, f.dodgeBuff, f.combo, f.comboTicks];
    }
    if (f.nhietDan !== 0) sp.nd = f.nhietDan;
    if (f.nhietDanDecayTicks !== 0) sp.ndd = f.nhietDanDecayTicks;
    if (f.rageHits !== 0 || f.rageTicks !== 0) sp.rg = [f.rageHits, f.rageTicks];
    if (f.tocKichTargetId !== null || f.tocKichElapsedTicks !== 0 || f.tocKichGapTicks !== 0 || f.tocKichActive) {
      sp.tk = [f.tocKichTargetId ?? -1, f.tocKichElapsedTicks, f.tocKichGapTicks, f.tocKichActive ? 1 : 0];
    }
    if (
      f.suyNhuocTicks !== 0 ||
      f.suyNhuocHpCut !== 0 ||
      f.hoiXuanTicks !== 0 ||
      f.bossBuffTicks !== 0 ||
      f.hoiXuanZoneTicks !== 0
    ) {
      sp.df = f.hoiXuanZoneTicks !== 0
        ? [f.suyNhuocTicks, f.suyNhuocHpCut, f.hoiXuanTicks, f.bossBuffTicks, f.hoiXuanZoneTicks]
        : f.bossBuffTicks !== 0
          ? [f.suyNhuocTicks, f.suyNhuocHpCut, f.hoiXuanTicks, f.bossBuffTicks]
          : [f.suyNhuocTicks, f.suyNhuocHpCut, f.hoiXuanTicks];
    }
    if (f.kinhCongTicks !== 0) sp.kc = f.kinhCongTicks;
    if (f.docTan !== 0 || f.docTanTicks !== 0 || f.docTanGapTicks !== 0 || f.docTanLastTargetId !== null) {
      sp.dt =
        f.docTanGapTicks !== 0 || f.docTanLastTargetId !== null
          ? [f.docTan, f.docTanTicks, f.docTanGapTicks, f.docTanLastTargetId]
          : [f.docTan, f.docTanTicks];
    }
    if (f.tangHinhTicks !== 0) sp.th = f.tangHinhTicks;
    if (f.clickLockId !== null) sp.cl = f.clickLockId;
    if (f.cuongKhiAmount !== 0 || f.cuongKhiTicks !== 0) sp.ck = [f.cuongKhiAmount, f.cuongKhiTicks];
    if (f.longQuyenTicks !== 0 || f.longQuyenHpBonus !== 0) sp.lq = [f.longQuyenTicks, f.longQuyenHpBonus];
    if (f.cotTranOn || f.cotTranPulseCd !== 0 || f.cotTranDrainPhase !== 0) {
      sp.ct = [f.cotTranOn ? 1 : 0, f.cotTranPulseCd, f.cotTranDrainPhase];
    }
    if (f.shield !== maxShieldOf(cfg, f.characterId, f.tier)) sp.sh = f.shield;
    if (f.uatKhi !== 0) sp.uk = f.uatKhi;
    if (f.tuKiem !== 0 || f.tuKiemAmt !== 0 || f.tuKiemTicks !== 0) sp.tq = [f.tuKiem, f.tuKiemAmt, f.tuKiemTicks];
    if (f.camDuocTicks || f.phaKhiTicks || f.phaTheTicks || f.chienHonTicks || f.noTamTicks || f.tuLucTicks) {
      sp.v2 = [f.camDuocTicks, f.phaKhiTicks, f.phaTheTicks, f.chienHonTicks, f.noTamTicks, f.tuLucTicks];
    }
    if (f.bleedTicks !== 0) sp.bd = [f.bleedTicks, f.bleedDps, f.bleedSrc];
    if (f.anSat !== 0 || f.anSatTicks !== 0) sp.an = [f.anSat, f.anSatTicks];
    if (f.bpLowHp !== 0) sp.bl = f.bpLowHp;
    if (f.bpHpHist.length > 0) sp.bh = f.bpHpHist.slice();
    if (f.stats.kills || f.stats.deaths || f.stats.damage || f.stats.bestKep || f.stats.contribution || f.stats.assists) {
      sp.sk = f.stats.assists
        ? [f.stats.kills, f.stats.deaths, f.stats.damage, f.stats.bestKep, f.stats.contribution, f.stats.assists]
        : f.stats.contribution
          ? [f.stats.kills, f.stats.deaths, f.stats.damage, f.stats.bestKep, f.stats.contribution]
          : [f.stats.kills, f.stats.deaths, f.stats.damage, f.stats.bestKep];
    }
    if (f.recallTicks !== 0) sp.rc = f.recallTicks;
    if (f.visibleMask !== 3) sp.vm = f.visibleMask;
    if (f.revealTicks[0] !== 0 || f.revealTicks[1] !== 0) sp.rv = [f.revealTicks[0], f.revealTicks[1]];
    if (f.level !== 1) sp.lv = f.level;
    if (f.xp !== 0) sp.xp = f.xp;
    if (cfg.mode === 'tamLo') sp.it = encodeFighterItems(f.inv);
    if (cfg.mode === 'tamLo' && f.subSkills) sp.ss = encodeSubSkillState(f.subSkills);

    const hasSparse = Object.keys(sp).length > 0;
    return hasSparse
      ? ([f.id, normNum(f.x), normNum(f.z), normNum(f.facing), sp as WireFighterSparse] as const)
      : ([f.id, normNum(f.x), normNum(f.z), normNum(f.facing)] as const);
  });

  const out: Record<string, unknown> = {
    t: snap.tick,
    rng: snap.rngState >>> 0,
    f: fighters,
  };
  if (snap.round !== 1) out.r = snap.round;
  if (snap.phase !== 'fighting') out.p = snap.phase;
  if (snap.phaseTicksLeft !== 0) out.ptl = snap.phaseTicksLeft;
  if (!snap.roundStartEmitted) out.rse = 0;
  if (snap.lastRoundDraw) out.lrd = 1;
  if (snap.scores[0] !== 0 || snap.scores[1] !== 0) out.sc = [snap.scores[0], snap.scores[1]];
  if (snap.winner !== null) out.w = snap.winner;
  if (snap.winReason !== null) out.wr = snap.winReason;
  if (snap.nextHitId !== 1) out.nhi = snap.nextHitId;
  if (snap.nextBigArrowId !== 1) out.nba = snap.nextBigArrowId;
  if (snap.bigArrows.length > 0) {
    out.ba = snap.bigArrows.map((a): WireBigArrowEntry => [
      a.id,
      a.ownerId,
      a.teamId,
      normNum(a.x),
      normNum(a.z),
      normNum(a.dx),
      normNum(a.dz),
      a.speed,
      a.baseDamage,
      a.bonus,
      a.atkMult,
      normNum(a.spawnX),
      normNum(a.spawnZ),
      a.ageTicks,
    ]);
  }
  if (snap.nextCotTranZoneId !== 1) out.ncz = snap.nextCotTranZoneId;
  if (snap.cotTranZones.length > 0) {
    out.cz = snap.cotTranZones.map((z) => [
      z.id,
      z.ownerId,
      z.teamId,
      normNum(z.x),
      normNum(z.z),
      z.level,
      z.ticksLeft,
      z.pulseCd,
    ] as const);
  }
  if (snap.bosses.length > 0) {
    out.b = snap.bosses.map((b): WireBossEntry => {
      const def = createInitialBoss(b.id, b.kind, b.teamId);
      const sp: Record<string, unknown> = {};
      if (b.id !== (b.kind === 'large' ? (b.teamId === 0 ? TLC_BOSS_IDS.leftLarge : TLC_BOSS_IDS.rightLarge) : (b.teamId === 0 ? TLC_BOSS_IDS.leftSmall : TLC_BOSS_IDS.rightSmall))) {
        sp.k = b.kind;
        sp.tm = b.teamId;
      }
      if (b.hp !== b.maxHp) sp.hp = b.hp;
      if (b.maxHp !== def.maxHp) sp.maxHp = b.maxHp;
      if (b.state !== 'idle') sp.st = b.state;
      if (b.targetId !== null) sp.tid = b.targetId;
      if (b.actionTick !== 0) sp.at = b.actionTick;
      if (b.actionDealt) sp.ad = 1;
      if (b.respawnTicks !== 0) sp.rt = b.respawnTicks;
      if (b.hitReactTicks !== 0) sp.hr = b.hitReactTicks;
      if (b.streakActive || b.streakElapsed !== 0 || b.streakGap !== 0) {
        sp.sk = [b.streakActive ? 1 : 0, b.streakElapsed, b.streakGap];
      }
      if (b.attackers.length > 0) {
        sp.ak = b.attackers.map((a) => [a.id, a.lastHitTick] as const);
      }
      if (b.rootTicks !== 0 || b.poisonTicks !== 0 || b.suyNhuocTicks !== 0 || b.suyNhuocHpCut !== 0) {
        sp.df = [b.rootTicks, b.poisonTicks, b.suyNhuocTicks, b.suyNhuocHpCut];
      }
      const hasSp = Object.keys(sp).length > 0;
      const nx = normNum(b.x);
      const nz = normNum(b.z);
      const nf = normNum(b.facing);
      if (!hasSp && nx === def.x && nz === def.z && nf === def.facing) {
        return [b.id] as const;
      }
      return hasSp
        ? ([b.id, nx, nz, nf, sp as WireBossSparse] as const)
        : ([b.id, nx, nz, nf] as const);
    });
  }
  if (snap.structures.length > 0) {
    const baseStructs = createTamLoStructures();
    const byId = new Map<number, StructureState>();
    for (const bs of baseStructs) byId.set(bs.id, bs);
    out.st = snap.structures.map((s): WireStructureEntry => {
      const def = byId.get(s.id);
      const sp: Record<string, unknown> = {};
      if (!def || s.hp !== def.hp) sp.hp = s.hp;
      if (s.attackCooldown !== 0) sp.cd = s.attackCooldown;
      if (s.targetId !== null) sp.tid = s.targetId;
      if (s.heatStacks !== 0) sp.hs = s.heatStacks;
      if (s.respawnTicks !== 0) sp.rt = s.respawnTicks;
      if (s.hitReactTicks !== 0) sp.hr = s.hitReactTicks;
      if (def && normNum(s.facing) !== normNum(def.facing)) sp.f = normNum(s.facing);
      return Object.keys(sp).length > 0 ? ([s.id, sp as WireStructureSparse] as const) : ([s.id] as const);
    });
  }
  if (snap.minions.length > 0) {
    out.mn = snap.minions.map((m): WireMinionEntry => [
      m.id,
      m.minionKind === 'melee' ? 0 : m.minionKind === 'ranged' ? 1 : m.minionKind === 'siege' ? 2 : 3,
      m.lane === 'top' ? 0 : m.lane === 'mid' ? 1 : 2,
      m.teamId,
      normNum(m.x),
      normNum(m.z),
      normNum(m.facing),
      m.hp,
      m.maxHp,
      m.dmg,
      m.structureDmgMult,
      m.waypointIndex,
      m.targetId,
      m.attackCooldown,
      m.retargetCooldown,
      m.returning ? 1 : 0,
      m.hitReactTicks,
      m.rootTicks,
      m.poisonTicks,
      m.suyNhuocTicks,
      m.suyNhuocHpCut,
      m.visibleMask ?? 3,
      m.revealTicks?.[0] ?? 0,
      m.revealTicks?.[1] ?? 0,
      m.bleedTicks ?? 0,
      m.bleedDps ?? 0,
      m.bleedSrc ?? 0,
    ]);
  }
  if (snap.tamLo !== null) {
    out.tl = [
      snap.tamLo.elapsedTicks,
      snap.tamLo.waveCount,
      snap.tamLo.nextMinionId,
      snap.tamLo.heroAggro.map((a) => [a.attackerId, a.victimId, a.attackerTeam, a.tick] as const),
      snap.tamLo.assistLog.map((a) => [a.attackerId, a.victimId, a.attackerTeam, a.tick] as const),
      snap.tamLo.firstBlood,
      encodeJungle(snap.tamLo),
      encodeWards(snap.tamLo),
    ];
  }
  if (snap.pendingHits.length > 0) {
    out.ph = snap.pendingHits.map((h) => {
      const base = [
        h.id,
        h.attackerId,
        h.targetId,
        encodeSkillRef(h.skillId),
        h.hitIndex,
        h.triggerTick,
        h.baseDamage,
      ] as const;
      const hasSideEx = h.hutMauSideExcluded !== undefined && h.hutMauSideExcluded.length > 0;
      const hasNoDodge = h.noDodge === true;
      const hasNgDodged = h.nguTinhDodgedIds !== undefined && h.nguTinhDodgedIds.length > 0;
      const hasNgPassed = h.nguTinhPassedIds !== undefined && h.nguTinhPassedIds.length > 0;
      const hasProc = h.proc !== undefined;
      const hasNguTinhOnly = h.nguTinhOnly === true;
      // Optional tail (indices 10..19), written up to the last index that is not at its default (same layout as before 16s).
      const extra: unknown[] = [
        h.grantGroupId ?? null,
        h.dodgeMult ?? null,
        h.hutMauGroupId ?? null,
        hasSideEx ? [...h.hutMauSideExcluded!] : null,
        hasNoDodge ? 1 : 0,
        hasNgDodged ? [...h.nguTinhDodgedIds!] : null,
        hasNgPassed ? [...h.nguTinhPassedIds!] : null,
        h.proc ?? null,
        hasNguTinhOnly ? 1 : null,
        h.fxGroupId ?? null, // 16s v2
        h.projX !== undefined ? normNum(h.projX) : null,
        h.projZ !== undefined ? normNum(h.projZ) : null,
        h.preScaledAttacker ? 1 : null,
      ];
      const used = [
        h.grantGroupId !== undefined,
        h.dodgeMult !== undefined,
        h.hutMauGroupId !== undefined,
        hasSideEx,
        hasNoDodge,
        hasNgDodged,
        hasNgPassed,
        hasProc,
        hasNguTinhOnly,
        h.fxGroupId !== undefined,
        h.projX !== undefined,
        h.projZ !== undefined,
        h.preScaledAttacker === true,
      ];
      let last = -1;
      for (let i = 0; i < used.length; i += 1) if (used[i]) last = i;
      if (last >= 0) {
        return [...base, h.multiplier, h.bonus, h.procs, ...extra.slice(0, last + 1)] as unknown as WirePendingHit;
      }
      if (h.procs.length > 0) return [...base, h.multiplier, h.bonus, h.procs] as const;
      if (h.bonus !== 0) return [...base, h.multiplier, h.bonus] as const;
      if (h.multiplier !== 1) return [...base, h.multiplier] as const;
      return base;
    });
  }
  return out as unknown as CompactWorldSnapshot;
}

/** Decompress a wire snapshot back into a full WorldSnapshot using the match config and fighter roster. */
export function decompressSnapshot(
  wire: CompactWorldSnapshot,
  config: SimConfig,
  roster: readonly WireFighterInit[]
): WorldSnapshot {
  const rosterById = new Map<number, WireFighterInit>();
  for (const r of roster) {
    rosterById.set(r.id, r);
  }

  const fightersList: FighterState[] = wire.f.map((entry, idx) => {
    const id = entry[0];
    const x = normNum(entry[1]);
    const z = normNum(entry[2]);
    const facing = normNum(entry[3]);
    const sp: WireFighterSparse = entry.length > 4 ? entry[4]! : {};
    const meta = rosterById.get(id);
    const characterId = sp.ch ?? meta?.characterId ?? DEFAULT_CHARACTER_ID;
    const tier: FighterTier = sp.tr ?? meta?.tier ?? 'human';
    const maxHp = sp.maxHp ?? defaultMaxHpOf(config, characterId, tier);
    const maxMp = sp.maxMp ?? config.maxMp;

    const cast: ActiveCast | null = sp.ca
      ? {
          skillId: decodeSkillRef(sp.ca[0]),
          targetId: sp.ca[1],
          tick: sp.ca[2],
          committed: sp.ca[3] === 1,
          procs: sp.ca[4] ? [...sp.ca[4]] : [],
          variant: sp.ca[5] ?? 0,
          ...(sp.ca[6] === 1 ? { tocKich: true } : {}),
          ...(sp.ca[7] === 1 ? { spread: true } : {}),
          ...(sp.ca[8] !== undefined && sp.ca[8] !== null && sp.ca[9] !== undefined && sp.ca[9] !== null
            ? { aimDx: normNum(sp.ca[8]), aimDz: normNum(sp.ca[9]) }
            : {}),
        }
      : null;

    const kepBank: KepBank | null = sp.kb
      ? {
          targetId: sp.kb[0],
          count: sp.kb[1],
          lastKepTick: sp.kb[2],
        }
      : null;

    return {
      id,
      teamId: meta?.teamId ?? (idx === 0 ? 0 : 1),
      name: meta?.name ?? `Fighter ${id + 1}`,
      x,
      z,
      facing,
      hp: sp.hp ?? maxHp,
      maxHp,
      mp: sp.mp ?? maxMp,
      maxMp,
      moveSpeed: sp.ms ?? config.moveSpeed,
      characterId,
      tier,
      evadeChance: sp.ev ?? null,
      state: sp.st ?? 'idle',
      respawnTicks: sp.rt ?? 0,
      targetId: sp.tid ?? null,
      autoAttack: sp.aa === 1,
      moveTarget: sp.mt ? { x: normNum(sp.mt[0]), z: normNum(sp.mt[1]) } : null,
      rememberedMove: sp.rm ? { x: normNum(sp.rm[0]), z: normNum(sp.rm[1]) } : null,
      chaseSkillId: sp.cs !== undefined ? decodeSkillRef(sp.cs) : null,
      cast,
      kepBank,
      queuedSkillId: sp.qs !== undefined ? decodeSkillRef(sp.qs) : null,
      queuedAim: sp.qa ? { dx: normNum(sp.qa[0]), dz: normNum(sp.qa[1]) } : null,
      cooldowns: sp.cd ? { ...sp.cd } : {},
      hpPotions: sp.hpp !== undefined ? decodeInfinity(sp.hpp) : config.hpPotionsPerRound,
      mpPotions: sp.mpp !== undefined ? decodeInfinity(sp.mpp) : config.mpPotionsPerRound,
      hpPotionCd: sp.hpc ?? 0,
      mpPotionCd: sp.mpc ?? 0,
      autoPotionCd: sp.apc ?? 0,
      hitReactTicks: sp.hr ?? 0,
      stats: sp.sk
        ? {
            kills: sp.sk[0],
            deaths: sp.sk[1],
            damage: sp.sk[2],
            bestKep: sp.sk[3],
            contribution: sp.sk[4] ?? 0,
            assists: sp.sk[5] ?? 0,
          }
        : { kills: 0, deaths: 0, damage: 0, bestKep: 0, contribution: 0, assists: 0 },
      rootTicks: sp.fx?.[0] ?? 0,
      poisonTicks: sp.fx?.[1] ?? 0,
      storedBonus: sp.fx?.[2] ?? 0,
      storedBonusTicks: sp.fx?.[3] ?? 0,
      dodgeBuff: sp.fx?.[4] ?? 0,
      combo: sp.fx?.[5] ?? 0,
      comboTicks: sp.fx?.[6] ?? 0,
      nhietDan: sp.nd ?? 0,
      nhietDanDecayTicks: sp.ndd ?? 0,
      rageHits: sp.rg?.[0] ?? 0,
      rageTicks: sp.rg?.[1] ?? 0,
      tocKichTargetId: sp.tk && sp.tk[0] >= 0 ? sp.tk[0] : null,
      tocKichElapsedTicks: sp.tk?.[1] ?? 0,
      tocKichGapTicks: sp.tk?.[2] ?? 0,
      tocKichActive: sp.tk?.[3] === 1,
      suyNhuocTicks: sp.df?.[0] ?? 0,
      suyNhuocHpCut: sp.df?.[1] ?? 0,
      hoiXuanTicks: sp.df?.[2] ?? 0,
      bossBuffTicks: sp.df?.[3] ?? 0,
      hoiXuanZoneTicks: sp.df?.[4] ?? 0,
      kinhCongTicks: sp.kc ?? 0,
      docTan: sp.dt?.[0] ?? 0,
      docTanTicks: sp.dt?.[1] ?? 0,
      docTanGapTicks: sp.dt?.[2] ?? 0,
      docTanLastTargetId: sp.dt?.[3] ?? null,
      tangHinhTicks: sp.th ?? 0,
      clickLockId: sp.cl ?? null,
      cuongKhiAmount: sp.ck?.[0] ?? 0,
      cuongKhiTicks: sp.ck?.[1] ?? 0,
      longQuyenTicks: sp.lq?.[0] ?? 0,
      longQuyenHpBonus: sp.lq?.[1] ?? 0,
      cotTranOn: sp.ct?.[0] === 1,
      cotTranPulseCd: sp.ct?.[1] ?? 0,
      cotTranDrainPhase: sp.ct?.[2] ?? 0,
      bpLowHp: sp.bl ?? 0,
      bpHpHist: sp.bh ? sp.bh.slice() : [],
      shield: sp.sh ?? maxShieldOf(config, characterId, tier),
      uatKhi: sp.uk ?? 0,
      tuKiem: typeof sp.tq === 'number' ? sp.tq : (sp.tq?.[0] ?? 0),
      tuKiemAmt: typeof sp.tq === 'number' ? 0 : (sp.tq?.[1] ?? 0),
      tuKiemTicks: typeof sp.tq === 'number' ? 0 : (sp.tq?.[2] ?? 0),
      camDuocTicks: sp.v2?.[0] ?? 0,
      phaKhiTicks: sp.v2?.[1] ?? 0,
      phaTheTicks: sp.v2?.[2] ?? 0,
      chienHonTicks: sp.v2?.[3] ?? 0,
      noTamTicks: sp.v2?.[4] ?? 0,
      tuLucTicks: sp.v2?.[5] ?? 0,
      bleedTicks: sp.bd?.[0] ?? 0,
      bleedDps: sp.bd?.[1] ?? 0,
      bleedSrc: sp.bd?.[2] ?? 0,
      anSat: sp.an?.[0] ?? 0,
      anSatTicks: sp.an?.[1] ?? 0,
      recallTicks: sp.rc ?? 0,
      visibleMask: sp.vm ?? 3,
      revealTicks: sp.rv ? [sp.rv[0], sp.rv[1]] : [0, 0],
      level: sp.lv ?? 1,
      xp: sp.xp ?? 0,
      inv: decodeFighterItems(sp.it, config.mode === 'tamLo'),
      ...(config.mode === 'tamLo'
        ? {
            subSkills: sp.ss
              ? decodeSubSkillState(sp.ss)
              : decodeSubSkillState(
                  encodeSubSkillState({
                    slots: normalizeTamLoSubSkills(meta?.subSkills, characterId),
                    cooldowns: [0, 0],
                    ghostTicks: 0,
                    healSpeedTicks: 0,
                    healDebuffTicks: 0,
                    barrierTicks: 0,
                    barrierAmount: 0,
                    igniteTicks: 0,
                    igniteTotal: 0,
                    igniteSrc: 0,
                    exhaustTicks: 0,
                    cleanseTenacityTicks: 0,
                    tpChannelTicks: 0,
                    tpFlying: false,
                    tpUpgraded: false,
                    tpTargetX: 0,
                    tpTargetZ: 0,
                    tpLandSpeedTicks: 0,
                  }),
                ),
          }
        : {}),
    };
  });

  const bossesList: BossState[] = (wire.b ?? []).map((entry) => {
    const id = entry[0];
    const sp: WireBossSparse = entry.length > 4 ? entry[4]! : {};
    const inferredKind: BossKind = sp.k ?? (id === TLC_BOSS_IDS.leftLarge || id === TLC_BOSS_IDS.rightLarge ? 'large' : 'small');
    const inferredTeam: TeamId = sp.tm ?? (id === TLC_BOSS_IDS.rightLarge || id === TLC_BOSS_IDS.rightSmall ? 1 : 0);
    const b = createInitialBoss(id, inferredKind, inferredTeam);
    if (entry.length >= 4) {
      b.x = normNum(entry[1]!);
      b.z = normNum(entry[2]!);
      b.facing = normNum(entry[3]!);
    }
    const maxHp = sp.maxHp ?? b.maxHp;
    b.maxHp = maxHp;
    b.hp = sp.hp ?? maxHp;
    b.state = sp.st ?? 'idle';
    b.targetId = sp.tid ?? null;
    b.actionTick = sp.at ?? 0;
    b.actionDealt = sp.ad === 1;
    b.respawnTicks = sp.rt ?? 0;
    b.hitReactTicks = sp.hr ?? 0;
    if (sp.sk) {
      b.streakActive = sp.sk[0] === 1;
      b.streakElapsed = sp.sk[1];
      b.streakGap = sp.sk[2];
    }
    if (sp.ak) {
      b.attackers = sp.ak.map((a) => ({ id: a[0], lastHitTick: a[1] }));
    }
    if (sp.df) {
      b.rootTicks = sp.df[0];
      b.poisonTicks = sp.df[1];
      b.suyNhuocTicks = sp.df[2];
      b.suyNhuocHpCut = sp.df[3];
    }
    return b;
  });

  const pendingHits: PendingHit[] = (wire.ph ?? []).map((arr) => ({
    id: arr[0],
    attackerId: arr[1],
    targetId: arr[2],
    skillId: decodeSkillRef(arr[3]),
    hitIndex: arr[4],
    triggerTick: arr[5],
    baseDamage: arr[6],
    multiplier: arr[7] ?? 1,
    bonus: arr[8] ?? 0,
    procs: arr[9] ? [...arr[9]] : [],
    ...(arr[10] !== undefined && arr[10] !== null ? { grantGroupId: arr[10] } : {}),
    ...(arr[11] !== undefined && arr[11] !== null ? { dodgeMult: arr[11] } : {}),
    ...(arr[12] !== undefined && arr[12] !== null ? { hutMauGroupId: arr[12] } : {}),
    ...(arr[13] !== undefined && arr[13] !== null && arr[13].length > 0
      ? { hutMauSideExcluded: [...arr[13]] }
      : {}),
    ...(arr[14] === 1 ? { noDodge: true } : {}),
    ...(arr[15] !== undefined && arr[15] !== null && arr[15].length > 0
      ? { nguTinhDodgedIds: [...arr[15]] }
      : {}),
    ...(arr[16] !== undefined && arr[16] !== null && arr[16].length > 0
      ? { nguTinhPassedIds: [...arr[16]] }
      : {}),
    ...(arr[17] !== undefined && arr[17] !== null ? { proc: arr[17] } : {}),
    ...(arr[18] === 1 ? { nguTinhOnly: true } : {}),
    ...(arr[19] !== undefined && arr[19] !== null ? { fxGroupId: arr[19] } : {}),
    ...(arr[20] !== undefined && arr[20] !== null ? { projX: normNum(arr[20]) } : {}),
    ...(arr[21] !== undefined && arr[21] !== null ? { projZ: normNum(arr[21]) } : {}),
    ...(arr[22] === 1 ? { preScaledAttacker: true } : {}),
  }));

  const structuresList: StructureState[] = wire.st
    ? (() => {
        const baseStructs = createTamLoStructures();
        const byId = new Map<number, StructureState>();
        for (const bs of baseStructs) byId.set(bs.id, bs);
        return wire.st.map((entry) => {
          const id = entry[0];
          const s = byId.get(id)!;
          const sp: WireStructureSparse = entry.length > 1 ? entry[1]! : {};
          if (sp.hp !== undefined) s.hp = sp.hp;
          if (sp.cd !== undefined) s.attackCooldown = sp.cd;
          if (sp.tid !== undefined) s.targetId = sp.tid;
          if (sp.hs !== undefined) s.heatStacks = sp.hs;
          if (sp.rt !== undefined) s.respawnTicks = sp.rt;
          if (sp.hr !== undefined) s.hitReactTicks = sp.hr;
          if (sp.f !== undefined) s.facing = normNum(sp.f);
          return s;
        });
      })()
    : config.mode === 'tamLo'
      ? createTamLoStructures()
      : [];

  const minionsList: MinionState[] = (wire.mn ?? []).map((arr) => {
    const kind: MinionKind = arr[1] === 0 ? 'melee' : arr[1] === 1 ? 'ranged' : arr[1] === 2 ? 'siege' : 'brute';
    const lane: TamLoLaneId = arr[2] === 0 ? 'top' : arr[2] === 1 ? 'mid' : 'bot';
    const baseStats = minionStatsForKind(kind, 0);
    return {
      id: arr[0],
      minionKind: kind,
      lane,
      teamId: arr[3],
      characterId: baseStats.characterId,
      x: normNum(arr[4]),
      z: normNum(arr[5]),
      facing: normNum(arr[6]),
      hp: arr[7],
      maxHp: arr[8],
      dmg: arr[9],
      structureDmgMult: arr[10],
      radius: kind === 'brute' ? 0.38 * TAM_LO_BRUTE_SCALE : 0.38,
      moveSpeed: 4.5,
      attackRange: baseStats.attackRange,
      waypointIndex: arr[11],
      targetId: arr[12],
      attackCooldown: arr[13],
      retargetCooldown: arr[14],
      returning: arr[15] === 1,
      hitReactTicks: arr[16],
      rootTicks: arr[17],
      poisonTicks: arr[18],
      suyNhuocTicks: arr[19],
      suyNhuocHpCut: arr[20],
      visibleMask: arr[21] ?? 3,
      revealTicks: [arr[22] ?? 0, arr[23] ?? 0],
      ...((arr[24] ?? 0) > 0 ? { bleedTicks: arr[24], bleedDps: arr[25] ?? 0, bleedSrc: arr[26] ?? 0 } : {}),
    };
  });

  const tamLoState: TamLoWorldState | null = wire.tl
    ? {
        ...createInitialTamLoState(),
        elapsedTicks: wire.tl[0],
        waveCount: wire.tl[1],
        nextMinionId: wire.tl[2],
        heroAggro: wire.tl[3].map((a) => ({
          attackerId: a[0],
          victimId: a[1],
          attackerTeam: a[2],
          tick: a[3],
        })),
        assistLog: (wire.tl[4] ?? []).map((a) => ({
          attackerId: a[0],
          victimId: a[1],
          attackerTeam: a[2],
          tick: a[3],
        })),
        firstBlood: wire.tl[5] ?? 0,
      }
    : config.mode === 'tamLo'
      ? createInitialTamLoState()
      : null;
  if (tamLoState && wire.tl) decodeJungle(wire.tl[6], tamLoState);
  if (tamLoState && wire.tl) decodeWards(wire.tl[7], tamLoState);

  return {
    tick: wire.t,
    round: wire.r ?? 1,
    phase: wire.p ?? 'fighting',
    phaseTicksLeft: wire.ptl ?? 0,
    roundStartEmitted: wire.rse !== 0,
    lastRoundDraw: wire.lrd === 1,
    scores: wire.sc ? [wire.sc[0], wire.sc[1]] : [0, 0],
    winner: wire.w ?? null,
    winReason: wire.wr ?? null,
    rngState: wire.rng >>> 0,
    nextHitId: wire.nhi ?? 1,
    config,
    fighters: fightersList as [FighterState, FighterState, ...FighterState[]],
    bosses: bossesList,
    structures: structuresList,
    minions: minionsList,
    tamLo: tamLoState,
    pendingHits,
    bigArrows: (wire.ba ?? []).map((arr): BigArrowState => ({
      id: arr[0],
      ownerId: arr[1],
      teamId: arr[2] === 1 ? 1 : 0,
      x: normNum(arr[3]),
      z: normNum(arr[4]),
      dx: normNum(arr[5]),
      dz: normNum(arr[6]),
      speed: arr[7],
      baseDamage: arr[8],
      bonus: arr[9],
      atkMult: arr[10],
      spawnX: normNum(arr[11] ?? arr[3]),
      spawnZ: normNum(arr[12] ?? arr[4]),
      ageTicks: arr[13] ?? 0,
    })),
    nextBigArrowId: wire.nba ?? 1,
    cotTranZones: (wire.cz ?? []).map((arr): CotTranZoneState => ({
      id: arr[0],
      ownerId: arr[1],
      teamId: arr[2] === 1 ? 1 : 0,
      x: normNum(arr[3]),
      z: normNum(arr[4]),
      level: arr[5],
      ticksLeft: arr[6],
      pulseCd: arr[7],
    })),
    nextCotTranZoneId: wire.ncz ?? 1,
  };
}

/** Parse client `?netlag=...&jitter=...&loss=...` URL query parameters (default disabled). */
export function parseNetFaultParams(params: URLSearchParams): NetFaultConfig {
  const lagRaw = Number(params.get('netlag'));
  const jitterRaw = Number(params.get('jitter'));
  const lossRaw = Number(params.get('loss'));
  return {
    lagMs: Number.isFinite(lagRaw) && lagRaw > 0 ? lagRaw : 0,
    jitterMs: Number.isFinite(jitterRaw) && jitterRaw > 0 ? jitterRaw : 0,
    lossRate: Number.isFinite(lossRaw) && lossRaw > 0 ? Math.min(1, lossRaw) : 0,
  };
}

/** Compute median of a non-empty numeric array. */
export function computeMedian(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid]!;
  }
  return (sorted[mid - 1]! + sorted[mid]!) * 0.5;
}
