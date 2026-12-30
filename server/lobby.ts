import { CHARACTERS, DEFAULT_CHARACTER_ID, pickUnusedCharacter } from '../src/sim/characters';
import { buildTheLucChienRoster } from '../src/sim/world';
import { buildTamLoMatchRoster } from '../src/game/tamLoRoster';
import { randomBytes } from 'node:crypto';
import type { AiDifficulty } from '../src/game/flow';
import { formatTeamBotDisplayName } from '../src/i18n';
import {
  LOBBY_MAX_ROOMS,
  LOBBY_PASSWORD_MAX,
  LOBBY_TEAM_MAX,
  LOAD_GATE_WAIT_TAM_LO_MS,
  LOBBY_TAM_LO_TEAM_MAX,
  LOBBY_TLC_TEAM_MAX,
  LOBBY_RECONNECT_GRACE_MS,
  LOBBY_ROOM_NAME_MAX,
  MSG_C_ADD_BOT,
  MSG_C_CHAR,
  MSG_C_CREATE,
  MSG_C_HELLO,
  MSG_C_KICK,
  MSG_C_BACK,
  MSG_C_LEAVE,
  MSG_C_LIST,
  MSG_C_BALANCE,
  MSG_C_MODE,
  MSG_C_READY,
  MSG_C_REMOVE_BOT,
  MSG_C_ROOM_JOIN,
  MSG_C_SLOT,
  MSG_C_START,
  MSG_C_TEAM,
  MSG_S_HELLO,
  MSG_S_LEFT,
  MSG_S_LOBBY_ERR,
  MSG_S_ROOM,
  MSG_S_ROOMS,
  isAutoFillMode,
  isLobbyMessageType,
  sanitizeNickname,
  type LobbyGameMode,
  type LobbyRoomSummary,
  type LobbyRoomView,
  type LobbySlotView,
} from '../src/net/protocol';
import { SYSTEM_CLOCK, type NetClock, type NetConnection } from '../src/net/transport';
import type { BalanceId, FighterTier, TamLoSubSkillId, TeamId, TlcRosterPlayerInput } from '../src/sim/types';
import { normalizeTamLoSubSkills } from '../src/sim/tamLo/subSkills';
import { createGameRoom, type GameRoom, type GameRosterEntry } from './room';

const DIFFS: readonly AiDifficulty[] = ['easy', 'normal', 'hard'];
/** Safety net only: players normally return to the room by clicking Trở lại on the summary. */
const END_RETURN_DELAY_MS = 600_000;
/** Tam Lộ rooms start with Khó bots (the host can change it in the room). */
const DEFAULT_TAM_LO_BOT_DIFF: AiDifficulty = 'hard';
const LIST_PUSH_INTERVAL_MS = 500;
const LOBBY_MSG_MAX_CHARS = 2048;
const LOBBY_RATE_BURST = 20;
const LOBBY_RATE_PER_SEC = 10;

export interface LobbyOptions {
  readonly clock?: NetClock;
  readonly maxRooms?: number;
  readonly reconnectGraceMs?: number;
  readonly endReturnDelayMs?: number;
  /** A room whose humans are ALL disconnected is closed after this long (default 15 s), match or not. */
  readonly emptyRoomCloseMs?: number;
  /** Max wait for every human to report "loaded" before the countdown starts (default 20 s). */
  readonly loadWaitMs?: number;
  /** Optional deterministic seed source for TLC matches (defaults to crypto random). */
  readonly nextMatchSeed?: () => number;
  /** Called after any message / state change so the host loop can wake up. */
  readonly onActivity?: () => void;
}

export interface LobbyManager {
  /** Attach a freshly accepted connection. `firstRaw` is an already-received first message. */
  connect(conn: NetConnection, firstRaw?: string): void;
  update(nowMs?: number): void;
  getNextWakeDelayMs(nowMs?: number): number;
  getRoomCount(): number;
  getRoomList(): LobbyRoomSummary[];
  getGame(roomId: string): GameRoom | null;
  dispose(): void;
}

interface Player {
  readonly pid: number;
  readonly token: string;
  nick: string;
  conn: NetConnection | null;
  roomId: string | null;
  disconnectedAtMs: number | null;
  rateTokens: number;
  rateStampMs: number;
  gameHandler: ((raw: string) => void) | null;
  /** Clicked Trở lại on the end-of-match summary (sees the room while others still view it). */
  backFromSummary: boolean;
}

interface LobbySlot {
  kind: 'empty' | 'human' | 'bot';
  player: Player | null;
  diff: AiDifficulty | null;
  ready: boolean;
  char: string;
  subSkills?: [TamLoSubSkillId, TamLoSubSkillId];
}

interface LobbyRoom {
  readonly id: string;
  readonly name: string;
  readonly password: string | null;
  mode: LobbyGameMode;
  /** 16r: balance set the room's match runs with ('v1' = Hiện tại, 'v2' = Mới); chosen by the host while waiting. */
  balance: BalanceId;
  teamMax: number;
  loiDaiRounds: 1 | 3 | 5;
  tlcTeamSize: number;
  /** Tam Lộ: difficulty of the bots that fill the empty places. */
  botDiff: AiDifficulty;
  rounds: 1 | 3 | 5;
  slots: LobbySlot[];
  /** Humans in the order they entered the room: the next host is the earliest connected one. */
  readonly joinOrder: Player[];
  hostPid: number | null;
  stage: 'waiting' | 'playing';
  game: GameRoom | null;
  fighterOfSlot: Map<number, number>;
  endedAtMs: number | null;
  /** When every human in the room lost their connection (null while anyone is connected). */
  allGoneAtMs: number | null;
}

/** Places per team for a room mode. */
function teamMaxOf(mode: LobbyGameMode, tlcTeamSize: number): number {
  if (mode === 'theLucChien') return tlcTeamSize;
  return mode === 'tamLo' ? LOBBY_TAM_LO_TEAM_MAX : LOBBY_TEAM_MAX;
}

function tierToAiDiff(tier: FighterTier): AiDifficulty | null {
  if (tier === 'human') return null;
  if (tier === 'superHard' || tier === 'hard') return 'hard';
  if (tier === 'easy') return 'easy';
  return 'normal';
}

function randomPositiveSeed(): number {
  const s = randomBytes(4).readUInt32BE(0) & 0x7fffffff;
  return s === 0 ? 1 : s;
}

function sanitizeText(raw: unknown, max: number): string {
  return sanitizeNickname(raw, max);
}

function isDiff(v: unknown): v is AiDifficulty {
  return typeof v === 'string' && (DIFFS as readonly string[]).includes(v);
}

/**
 * Lobby + room layer above `GameRoom`. Pure logic over `NetConnection`s, so tests and the real
 * WebSocket server share the same code. Passwords live only in memory and are never logged or sent.
 */
export function createLobbyManager(opts: LobbyOptions = {}): LobbyManager {
  const clock = opts.clock ?? SYSTEM_CLOCK;
  const maxRooms = opts.maxRooms ?? LOBBY_MAX_ROOMS;
  const graceMs = opts.reconnectGraceMs ?? LOBBY_RECONNECT_GRACE_MS;
  const emptyCloseMs = opts.emptyRoomCloseMs ?? 15_000;
  const endDelayMs = opts.endReturnDelayMs ?? END_RETURN_DELAY_MS;

  const rooms = new Map<string, LobbyRoom>();
  const playersByToken = new Map<string, Player>();
  /** Changes on every server start so clients can tell "server restarted" from "session expired". */
  const bootId = randomBytes(4).toString('hex');
  let pidCounter = 0;
  let matchCounter = 0;
  let listDirty = false;
  let lastListPushMs = -1e9;

  const activity = (): void => opts.onActivity?.();

  const rawSend = (p: Player, payload: unknown): void => {
    p.conn?.send(JSON.stringify(payload));
  };

  const sendErr = (p: Player, code: string, message: string): void => {
    rawSend(p, [MSG_S_LOBBY_ERR, code, message]);
  };

  /** Team index of slot: 0..teamMax-1 are Blue, teamMax..2*teamMax-1 are Red. */
  const teamOfSlot = (room: LobbyRoom, idx: number): TeamId => (idx < room.teamMax ? 0 : 1);

  /** Bots are numbered per team in slot order (1-based), so names stay unique and stable. */
  const botName = (room: LobbyRoom, idx: number, diff: AiDifficulty): string => {
    const team = teamOfSlot(room, idx);
    const from = team === 0 ? 0 : room.teamMax;
    let rank = 0;
    for (let i = from; i <= idx; i += 1) if (room.slots[i]!.kind === 'bot') rank += 1;
    return formatTeamBotDisplayName(diff, Math.max(1, rank), team);
  };

  const fighterCounts = (room: LobbyRoom): [number, number] => {
    let a = 0;
    let b = 0;
    room.slots.forEach((s, i) => {
      if (s.kind === 'empty') return;
      if (i < room.teamMax) a += 1;
      else b += 1;
    });
    return [a, b];
  };

  const humansOf = (room: LobbyRoom): Player[] =>
    room.slots.flatMap((s) => (s.kind === 'human' && s.player ? [s.player] : []));

  const canStart = (room: LobbyRoom): boolean => {
    if (room.stage !== 'waiting') return false;
    if (isAutoFillMode(room.mode)) {
      if (humansOf(room).length < 1) return false;
    } else {
      const [a, b] = fighterCounts(room);
      if (a < 1 || b < 1) return false;
    }
    return room.slots.every(
      (s) => s.kind !== 'human' || (s.player !== null && s.player.conn !== null && s.ready)
    );
  };

  const summaryOf = (room: LobbyRoom): LobbyRoomSummary => ({
    id: room.id,
    name: room.name,
    ...(room.mode !== 'loiDai' ? { mode: room.mode } : {}),
    ...(room.balance === 'v2' ? { balance: 'v2' as const } : {}),
    size: room.teamMax,
    humans: humansOf(room).length,
    slots: room.teamMax * 2,
    fighters: fighterCounts(room),
    locked: room.password !== null,
    stage: room.stage,
  });

  /** A connected human who has not yet clicked Trở lại on the end-of-match scoreboard. */
  const onSummary = (room: LobbyRoom, s: LobbySlot): boolean =>
    room.stage === 'playing' &&
    s.kind === 'human' &&
    s.player !== null &&
    s.player.conn !== null &&
    !s.player.backFromSummary;

  const viewFor = (room: LobbyRoom, p: Player): LobbyRoomView => {
    const slots: LobbySlotView[] = room.slots.map((s, i) => ({
      slot: i,
      team: teamOfSlot(room, i),
      kind: s.kind,
      name:
        s.kind === 'human' && s.player
          ? s.player.nick
          : s.kind === 'bot' && s.diff
            ? botName(room, i, s.diff)
            : '',
      ready: s.kind === 'human' && s.ready,
      connected: s.kind !== 'human' || (s.player?.conn ?? null) !== null,
      onSummary: onSummary(room, s),
      isHost: s.kind === 'human' && s.player !== null && s.player.pid === room.hostPid,
      diff: s.kind === 'bot' ? s.diff : null,
      char: s.char,
      ...(room.mode === 'tamLo' ? { subSkills: normalizeTamLoSubSkills(s.subSkills, s.char) } : {}),
    }));
    return {
      id: room.id,
      name: room.name,
      mode: room.mode,
      ...(room.balance === 'v2' ? { balance: 'v2' as const } : {}),
      size: room.teamMax,
      rounds: room.rounds,
      locked: room.password !== null,
      stage: room.stage === 'playing' && p.backFromSummary ? 'waiting' : room.stage,
      mySlot: room.slots.findIndex((s) => s.player === p),
      isHost: room.hostPid === p.pid,
      canStart: room.hostPid === p.pid && canStart(room),
      ...(room.mode === 'tamLo' ? { botDiff: room.botDiff } : {}),
      waitingBack: room.slots.filter((s) => onSummary(room, s)).length,
      slots,
    };
  };

  const broadcastRoom = (room: LobbyRoom): void => {
    for (const p of humansOf(room)) {
      if (p.conn) rawSend(p, [MSG_S_ROOM, viewFor(room, p)]);
    }
    listDirty = true;
  };

  const getRoomList = (): LobbyRoomSummary[] => [...rooms.values()].map(summaryOf);

  const pushRoomList = (nowMs: number): void => {
    lastListPushMs = nowMs;
    listDirty = false;
    const payload = JSON.stringify([MSG_S_ROOMS, getRoomList()]);
    for (const p of playersByToken.values()) {
      if (p.conn && p.roomId === null) p.conn.send(payload);
    }
  };

  const disposeGame = (room: LobbyRoom): void => {
    for (const p of humansOf(room)) p.gameHandler = null;
    room.game?.dispose();
    room.game = null;
  };

  const deleteRoom = (room: LobbyRoom): void => {
    disposeGame(room);
    for (const p of humansOf(room)) p.roomId = null;
    rooms.delete(room.id);
    listDirty = true;
  };

  const pickNewHost = (room: LobbyRoom): void => {
    const hs = room.joinOrder.filter((h) => room.slots.some((s) => s.player === h));
    const next = hs.find((h) => h.conn !== null) ?? hs[0] ?? null;
    room.hostPid = next ? next.pid : null;
  };

  /** Remove a human from their room (leave / kick / grace expiry). Handles host migration + deletion. */
  const removeFromRoom = (p: Player): void => {
    const room = p.roomId ? rooms.get(p.roomId) : undefined;
    p.roomId = null;
    p.gameHandler = null;
    // Leaving with the summary already closed must not carry over: the next match would throw this player out.
    p.backFromSummary = false;
    if (!room) return;
    const idx = room.slots.findIndex((s) => s.player === p);
    if (idx >= 0) {
      if (room.stage === 'playing') {
        const fid = room.fighterOfSlot.get(idx);
        if (fid !== undefined) room.game?.detachClient(fid);
      }
      room.slots[idx] = { kind: 'empty', player: null, diff: null, ready: false, char: DEFAULT_CHARACTER_ID };
    }
    const oi = room.joinOrder.indexOf(p);
    if (oi >= 0) room.joinOrder.splice(oi, 1);
    if (humansOf(room).length === 0) {
      deleteRoom(room);
      return;
    }
    if (room.hostPid === p.pid) pickNewHost(room);
    broadcastRoom(room);
  };

  const dropSession = (p: Player): void => {
    playersByToken.delete(p.token);
  };

  const makeProxy = (p: Player): NetConnection => ({
    send: (d) => p.conn?.send(d),
    onMessage: (h) => {
      p.gameHandler = h;
    },
    onClose: () => {},
    close: () => {},
  });

  const startRoom = (room: LobbyRoom): void => {
    const roster: GameRosterEntry[] = [];
    const humanSlots: Array<{ player: Player; fighterId: number }> = [];
    room.fighterOfSlot.clear();
    matchCounter += 1;

    let seed: number;
    let game: GameRoom;

    if (isAutoFillMode(room.mode)) {
      const isTamLo = room.mode === 'tamLo';
      seed = opts.nextMatchSeed ? opts.nextMatchSeed() : randomPositiveSeed();
      const team0Humans: Array<{ slotIdx: number; player: Player; char: string }> = [];
      const team1Humans: Array<{ slotIdx: number; player: Player; char: string }> = [];
      room.slots.forEach((s, i) => {
        if (s.kind !== 'human' || !s.player) return;
        const entry = { slotIdx: i, player: s.player, char: s.char };
        if (teamOfSlot(room, i) === 0) team0Humans.push(entry);
        else team1Humans.push(entry);
      });
      const orderedHumans = [...team0Humans, ...team1Humans];
      const tlcInputs: TlcRosterPlayerInput[] = orderedHumans.map((h, idx) => ({
        teamId: idx < team0Humans.length ? 0 : 1,
        characterId: h.char,
        name: h.player.nick,
        ...(isTamLo ? { subSkills: normalizeTamLoSubSkills(h.subSkills, h.char) } : {}),
      }));
      const tlcRoster = isTamLo
        ? buildTamLoMatchRoster(tlcInputs, seed, room.botDiff)
        : buildTheLucChienRoster(tlcInputs, seed, room.teamMax);
      const t0Assigned = tlcRoster.filter((s) => s.teamId === 0 && s.isHuman);
      const t1Assigned = tlcRoster.filter((s) => s.teamId === 1 && s.isHuman);
      team0Humans.forEach((h, k) => {
        const fid = t0Assigned[k]!.id;
        room.fighterOfSlot.set(h.slotIdx, fid);
        humanSlots.push({ player: h.player, fighterId: fid });
      });
      team1Humans.forEach((h, k) => {
        const fid = t1Assigned[k]!.id;
        room.fighterOfSlot.set(h.slotIdx, fid);
        humanSlots.push({ player: h.player, fighterId: fid });
      });
      for (const slot of tlcRoster) {
        roster.push({
          id: slot.id,
          teamId: slot.teamId,
          name: slot.name,
          bot: slot.isHuman ? null : tierToAiDiff(slot.tier),
          characterId: slot.characterId,
          ...(slot.subSkills ? { subSkills: slot.subSkills } : {}),
          tier: slot.tier,
          x: slot.spawn.x,
          z: slot.spawn.z,
          facing: slot.spawn.facing,
        });
      }
      game = createGameRoom({
        roomId: room.id,
        size: room.teamMax,
        seed,
        rounds: 1,
        roster,
        countdownTicks: 0,
        configOverrides: { mode: isTamLo ? 'tamLo' : 'theLucChien', ...(room.balance === 'v2' ? { balance: 'v2' as const } : {}) },
        loadGate: true,
        loadWaitMs: opts.loadWaitMs ?? (isTamLo ? LOAD_GATE_WAIT_TAM_LO_MS : undefined),
        clock,
      });
    } else {
      seed = 1000 + matchCounter;
      room.slots.forEach((s, i) => {
        if (s.kind === 'empty') return;
        const fid = roster.length;
        room.fighterOfSlot.set(i, fid);
        const team = teamOfSlot(room, i);
        if (s.kind === 'bot' && s.diff) {
          roster.push({ teamId: team, name: botName(room, i, s.diff), bot: s.diff, characterId: s.char });
        } else if (s.player) {
          roster.push({ teamId: team, name: s.player.nick, bot: null, characterId: s.char });
          humanSlots.push({ player: s.player, fighterId: fid });
        }
      });
      game = createGameRoom({
        roomId: room.id,
        size: room.teamMax,
        seed,
        rounds: room.rounds,
        roster,
        countdownTicks: 180,
        ...(room.balance === 'v2' ? { configOverrides: { balance: 'v2' as const } } : {}),
        loadGate: true,
        loadWaitMs: opts.loadWaitMs,
        clock,
      });
    }

    for (const h of humanSlots) {
      game.seatClient(makeProxy(h.player), h.fighterId, h.player.nick);
    }
    room.game = game;
    room.stage = 'playing';
    room.endedAtMs = null;
    // Everyone must press Sẵn sàng again after the match, as before a first match.
    for (const s of room.slots) s.ready = false;
    for (const h of humansOf(room)) h.backFromSummary = false;
    game.startNow(clock.now());
    broadcastRoom(room);
  };

  const returnToWaiting = (room: LobbyRoom): void => {
    disposeGame(room);
    room.stage = 'waiting';
    room.endedAtMs = null;
    for (const h of humansOf(room)) h.backFromSummary = false;
    broadcastRoom(room);
  };

  const firstEmptyOfTeam = (room: LobbyRoom, team: 0 | 1): number => {
    const from = team === 0 ? 0 : room.teamMax;
    for (let i = from; i < from + room.teamMax; i += 1) if (room.slots[i]!.kind === 'empty') return i;
    return -1;
  };

  const placeInRoom = (room: LobbyRoom, p: Player): boolean => {
    const [a, b] = fighterCounts(room);
    const prefer: Array<0 | 1> = a <= b ? [0, 1] : [1, 0];
    for (const team of prefer) {
      const i = firstEmptyOfTeam(room, team);
      if (i >= 0) {
        room.slots[i] = { kind: 'human', player: p, diff: null, ready: false, char: DEFAULT_CHARACTER_ID };
        return true;
      }
    }
    return false;
  };

  // ---------------------------------------------------------------- message handlers

  const sendHello = (p: Player): void => {
    const room = p.roomId ? rooms.get(p.roomId) : undefined;
    // Already back from the summary: this player waits in the room while others still read the scoreboard.
    const inMatch = room?.stage === 'playing' && !p.backFromSummary;
    const resume = !room ? 'none' : inMatch ? 'match' : 'room';
    rawSend(p, [MSG_S_HELLO, p.token, p.nick, resume, bootId]);
    if (room) {
      rawSend(p, [MSG_S_ROOM, viewFor(room, p)]);
      if (inMatch) {
        const idx = room.slots.findIndex((s) => s.player === p);
        const fid = room.fighterOfSlot.get(idx);
        if (fid !== undefined && room.game) {
          room.game.rejoinClient(fid, makeProxy(p));
        }
      }
    } else {
      rawSend(p, [MSG_S_ROOMS, getRoomList()]);
    }
  };

  const onHello = (ctx: ConnCtx, msg: unknown[]): void => {
    if (ctx.player) return;
    const nick = sanitizeText(msg[1], 16);
    const tokenIn = typeof msg[2] === 'string' ? msg[2] : '';
    let existing = tokenIn ? playersByToken.get(tokenIn) : undefined;
    if (!existing && nick.length > 0) {
      // Token lost (cleared session): a same-name player still parked in a room within grace is the same person.
      for (const cand of playersByToken.values()) {
        if (cand.conn === null && cand.roomId !== null && cand.nick === nick) {
          existing = cand;
          break;
        }
      }
    }
    if (existing) {
      // A half-dead old socket may still look connected: the newest hello wins.
      const old = existing.conn;
      existing.conn = ctx.conn;
      if (old && old !== ctx.conn) {
        try {
          old.close();
        } catch {
          /* already closed */
        }
      }
      existing.disconnectedAtMs = null;
      existing.rateTokens = LOBBY_RATE_BURST;
      existing.rateStampMs = clock.now();
      ctx.player = existing;
      sendHello(existing);
      const room = existing.roomId ? rooms.get(existing.roomId) : undefined;
      if (room) broadcastRoom(room);
      return;
    }
    if (nick.length === 0) {
      ctx.conn.send(JSON.stringify([MSG_S_LOBBY_ERR, 'BAD_NICK', 'Biệt danh không hợp lệ']));
      return;
    }
    pidCounter += 1;
    const p: Player = {
      pid: pidCounter,
      token: randomBytes(16).toString('hex'),
      nick,
      conn: ctx.conn,
      roomId: null,
      disconnectedAtMs: null,
      rateTokens: LOBBY_RATE_BURST,
      rateStampMs: clock.now(),
      gameHandler: null,
      backFromSummary: false,
    };
    playersByToken.set(p.token, p);
    ctx.player = p;
    sendHello(p);
  };

  const onCreate = (p: Player, msg: unknown[]): void => {
    if (p.roomId) return sendErr(p, 'IN_ROOM', 'Bạn đang ở trong một phòng');
    if (rooms.size >= maxRooms) return sendErr(p, 'TOO_MANY_ROOMS', 'Máy chủ đã đủ số phòng');
    const name = sanitizeText(msg[1], LOBBY_ROOM_NAME_MAX) || `Phòng của ${p.nick}`;
    const pwRaw = typeof msg[2] === 'string' ? msg[2].slice(0, LOBBY_PASSWORD_MAX) : '';
    const mode: LobbyGameMode = msg[5] === 'theLucChien' || msg[5] === 'tamLo' ? msg[5] : 'loiDai';
    const reqSize = Number(msg[3]);
    const tlcTeamSize =
      mode === 'theLucChien' && Number.isInteger(reqSize) && reqSize >= 1 && reqSize <= LOBBY_TLC_TEAM_MAX
        ? reqSize
        : LOBBY_TLC_TEAM_MAX;
    const teamMax = teamMaxOf(mode, tlcTeamSize);
    const roundsRaw = Number(msg[4]);
    const loiDaiRounds = (roundsRaw === 1 || roundsRaw === 5 ? roundsRaw : 3) as 1 | 3 | 5;
    const rounds = (isAutoFillMode(mode) ? 1 : loiDaiRounds) as 1 | 3 | 5;
    let id = '';
    do {
      id = randomBytes(3).toString('hex');
    } while (rooms.has(id));
    const slots: LobbySlot[] = [];
    for (let i = 0; i < teamMax * 2; i += 1) {
      slots.push({ kind: 'empty', player: null, diff: null, ready: false, char: DEFAULT_CHARACTER_ID });
    }
    slots[0] = { kind: 'human', player: p, diff: null, ready: false, char: DEFAULT_CHARACTER_ID };
    const room: LobbyRoom = {
      id,
      name,
      password: pwRaw.length > 0 ? pwRaw : null,
      mode,
      balance: 'v2',
      teamMax,
      loiDaiRounds,
      tlcTeamSize,
      botDiff: DEFAULT_TAM_LO_BOT_DIFF,
      rounds,
      slots,
      joinOrder: [p],
      hostPid: p.pid,
      stage: 'waiting',
      game: null,
      fighterOfSlot: new Map(),
      endedAtMs: null,
      allGoneAtMs: null,
    };
    rooms.set(id, room);
    p.roomId = id;
    broadcastRoom(room);
  };

  const onRoomJoin = (p: Player, msg: unknown[]): void => {
    if (p.roomId) return sendErr(p, 'IN_ROOM', 'Bạn đang ở trong một phòng');
    const room = rooms.get(String(msg[1] ?? ''));
    if (!room) return sendErr(p, 'NO_ROOM', 'Phòng không còn tồn tại');
    const pw = typeof msg[2] === 'string' ? msg[2] : '';
    if (room.password !== null && pw !== room.password) {
      return sendErr(p, 'BAD_PASSWORD', 'Sai mật khẩu');
    }
    if (room.stage !== 'waiting') return sendErr(p, 'MATCH_STARTED', 'Phòng đang trong trận');
    if (!placeInRoom(room, p)) return sendErr(p, 'ROOM_FULL', 'Phòng đã đầy');
    room.joinOrder.push(p);
    p.roomId = room.id;
    broadcastRoom(room);
  };

  const mustRoom = (p: Player): LobbyRoom | null => {
    const room = p.roomId ? rooms.get(p.roomId) : undefined;
    return room ?? null;
  };

  const onSlot = (p: Player, msg: unknown[]): void => {
    const room = mustRoom(p);
    if (!room || room.stage !== 'waiting') return;
    const to = Number(msg[1]);
    if (!Number.isInteger(to) || to < 0 || to >= room.slots.length) return;
    if (room.slots[to]!.kind !== 'empty') return sendErr(p, 'SLOT_TAKEN', 'Ô này đã có người');
    const from = room.slots.findIndex((s) => s.player === p);
    if (from < 0) return;
    room.slots[to] = { kind: 'human', player: p, diff: null, ready: false, char: room.slots[from]!.char };
    room.slots[from] = { kind: 'empty', player: null, diff: null, ready: false, char: DEFAULT_CHARACTER_ID };
    broadcastRoom(room);
  };

  const onTeam = (p: Player, msg: unknown[]): void => {
    const room = mustRoom(p);
    if (!room || room.stage !== 'waiting') return;
    const team = Number(msg[1]);
    if (team !== 0 && team !== 1) return;
    const from = room.slots.findIndex((s) => s.player === p);
    if (from < 0 || teamOfSlot(room, from) === team) return;
    const to = firstEmptyOfTeam(room, team);
    if (to < 0) return sendErr(p, 'TEAM_FULL', `Đội đã đủ ${room.teamMax} người`);
    room.slots[to] = { kind: 'human', player: p, diff: null, ready: false, char: room.slots[from]!.char };
    room.slots[from] = { kind: 'empty', player: null, diff: null, ready: false, char: DEFAULT_CHARACTER_ID };
    broadcastRoom(room);
  };

  const onReady = (p: Player, msg: unknown[]): void => {
    const room = mustRoom(p);
    if (!room) return;
    // Players already back from the scoreboard may ready up while others still view it.
    const inRoomView = room.stage === 'waiting' || (room.stage === 'playing' && p.backFromSummary);
    if (!inRoomView) return;
    const slot = room.slots.find((s) => s.player === p);
    if (!slot) return;
    slot.ready = Boolean(Number(msg[1]));
    broadcastRoom(room);
  };

  const onChar = (p: Player, msg: unknown[]): void => {
    const room = mustRoom(p);
    if (!room) return;
    const inRoomView = room.stage === 'waiting' || (room.stage === 'playing' && p.backFromSummary);
    if (!inRoomView) return;
    const idx = Number(msg[1]);
    const id = msg[2];
    if (!Number.isInteger(idx) || idx < 0 || idx >= room.slots.length || typeof id !== 'string') return;
    // The server never honours the dev-only unlock: only `available` characters can be picked.
    const def = Object.prototype.hasOwnProperty.call(CHARACTERS, id) ? CHARACTERS[id] : undefined;
    if (!def || !def.available) return sendErr(p, 'CHAR_LOCKED', 'Nhân vật chưa mở');
    const slot = room.slots[idx]!;
    if (slot.kind === 'human') {
      if (slot.player !== p) return;
    } else if (slot.kind === 'bot') {
      if (room.hostPid !== p.pid || room.stage !== 'waiting') return;
    } else return;
    slot.char = id;
    if (Array.isArray(msg[3]) && msg[3].length >= 2) {
      slot.subSkills = normalizeTamLoSubSkills(msg[3] as string[], id);
    } else if (!slot.subSkills) {
      slot.subSkills = normalizeTamLoSubSkills(undefined, id);
    }
    broadcastRoom(room);
  };

  const hostRoom = (p: Player): LobbyRoom | null => {
    const room = mustRoom(p);
    if (!room || room.stage !== 'waiting') return null;
    if (room.hostPid !== p.pid) {
      sendErr(p, 'NOT_HOST', 'Chỉ chủ phòng mới làm được');
      return null;
    }
    return room;
  };

  const onAddBot = (p: Player, msg: unknown[]): void => {
    const room = hostRoom(p);
    if (!room) return;
    if (isAutoFillMode(room.mode)) return sendErr(p, 'NO_BOT_SLOTS', 'Phòng này tự động thêm máy khi bắt đầu');
    const idx = Number(msg[1]);
    if (!Number.isInteger(idx) || idx < 0 || idx >= room.slots.length) return;
    const diff = msg[2];
    if (!isDiff(diff)) return;
    const slot = room.slots[idx]!;
    if (slot.kind === 'human') return sendErr(p, 'SLOT_TAKEN', 'Ô này đã có người');
    let keepChar = slot.char;
    if (slot.kind !== 'bot') {
      const team = teamOfSlot(room, idx);
      const used: string[] = [];
      room.slots.forEach((o, i) => {
        if (i !== idx && o.kind !== 'empty' && teamOfSlot(room, i) === team) used.push(o.char);
      });
      keepChar = pickUnusedCharacter(used);
    }
    room.slots[idx] = { kind: 'bot', player: null, diff, ready: false, char: keepChar };
    broadcastRoom(room);
  };

  const onRemoveBot = (p: Player, msg: unknown[]): void => {
    const room = hostRoom(p);
    if (!room) return;
    if (isAutoFillMode(room.mode)) return sendErr(p, 'NO_BOT_SLOTS', 'Phòng này tự động thêm máy khi bắt đầu');
    const idx = Number(msg[1]);
    if (!Number.isInteger(idx) || idx < 0 || idx >= room.slots.length) return;
    if (room.slots[idx]!.kind !== 'bot') return;
    room.slots[idx] = { kind: 'empty', player: null, diff: null, ready: false, char: DEFAULT_CHARACTER_ID };
    broadcastRoom(room);
  };

  const onKick = (p: Player, msg: unknown[]): void => {
    const room = hostRoom(p);
    if (!room) return;
    const idx = Number(msg[1]);
    if (!Number.isInteger(idx) || idx < 0 || idx >= room.slots.length) return;
    const target = room.slots[idx]!.player;
    if (!target || target === p) return;
    rawSend(target, [MSG_S_LEFT, 'kicked']);
    removeFromRoom(target);
    // A kicked player whose socket is already gone should not linger.
    if (target.conn === null) dropSession(target);
  };

  const onSetBalance = (_p: Player, _msg: unknown[]): void => {
    // 16ad: old v1 balance set is retired; client balance switch commands are ignored and rooms always stay on 'v2'.
  };

  const onSetMode = (p: Player, msg: unknown[]): void => {
    const room = hostRoom(p);
    if (!room) return;
    const nextModeRaw = msg[1];
    if (nextModeRaw !== 'loiDai' && nextModeRaw !== 'theLucChien' && nextModeRaw !== 'tamLo') return;
    const nextMode: LobbyGameMode = nextModeRaw;
    const hasExplicitSize = msg[2] !== undefined && msg[2] !== null;

    let nextTlcSize = room.tlcTeamSize;
    if (nextMode === 'theLucChien' && hasExplicitSize) {
      const n = Number(msg[2]);
      if (!Number.isInteger(n) || n < 1 || n > LOBBY_TLC_TEAM_MAX) {
        return sendErr(p, 'INVALID_TEAM_SIZE', `Quân số Thế Lực Chiến phải từ 1 đến ${LOBBY_TLC_TEAM_MAX}`);
      }
      nextTlcSize = n;
    }

    const teamHumans: [Array<{ player: Player; char: string }>, Array<{ player: Player; char: string }>] = [[], []];
    room.slots.forEach((s, i) => {
      if (s.kind === 'human' && s.player) {
        teamHumans[teamOfSlot(room, i)].push({ player: s.player, char: s.char });
      }
    });

    if (nextMode === 'theLucChien' && !hasExplicitSize && nextMode !== room.mode) {
      nextTlcSize = Math.max(room.tlcTeamSize, teamHumans[0].length, teamHumans[1].length);
    }

    const botDiffRaw = msg[3];
    const botDiffChanged = nextMode === 'tamLo' && isDiff(botDiffRaw) && botDiffRaw !== room.botDiff;
    if (nextMode === 'tamLo' && isDiff(botDiffRaw)) room.botDiff = botDiffRaw;

    const nextTeamMax = teamMaxOf(nextMode, nextTlcSize);
    if (nextMode === room.mode && nextTeamMax === room.teamMax) {
      if (botDiffChanged) broadcastRoom(room);
      return;
    }

    if (nextMode === room.mode) {
      if (teamHumans[0].length > nextTeamMax || teamHumans[1].length > nextTeamMax) {
        const maxOccupied = Math.max(teamHumans[0].length, teamHumans[1].length);
        return sendErr(
          p,
          'SIZE_TOO_SMALL',
          `Không thể giảm quân số xuống ${nextTeamMax} (phe đang có ${maxOccupied} người)`
        );
      }
    } else {
      const totalHumans = teamHumans[0].length + teamHumans[1].length;
      if (totalHumans > nextTeamMax * 2) {
        return sendErr(
          p,
          'TOO_MANY_PLAYERS',
          `Không đủ chỗ cho ${totalHumans} người (tối đa ${nextTeamMax} mỗi phe)`
        );
      }
      const rebalanceExcess = (
        src: Array<{ player: Player; char: string }>,
        dst: Array<{ player: Player; char: string }>,
        cap: number
      ): void => {
        if (src.length <= cap) return;
        const kept: Array<{ player: Player; char: string }> = [];
        const overflow: Array<{ player: Player; char: string }> = [];
        for (let i = src.length - 1; i >= 0; i -= 1) {
          const entry = src[i]!;
          const remainingToMove = src.length - cap - overflow.length;
          if (remainingToMove > 0 && entry.player.pid !== room.hostPid) {
            overflow.unshift(entry);
          } else {
            kept.unshift(entry);
          }
        }
        while (kept.length > cap) {
          overflow.unshift(kept.pop()!);
        }
        src.length = 0;
        src.push(...kept);
        dst.push(...overflow);
      };
      rebalanceExcess(teamHumans[0], teamHumans[1], nextTeamMax);
      rebalanceExcess(teamHumans[1], teamHumans[0], nextTeamMax);
    }

    const nextSlots: LobbySlot[] = Array.from({ length: nextTeamMax * 2 }, () => ({
      kind: 'empty',
      player: null,
      diff: null,
      ready: false,
      char: DEFAULT_CHARACTER_ID,
    }));
    for (let i = 0; i < teamHumans[0].length; i += 1) {
      const h = teamHumans[0][i]!;
      nextSlots[i] = { kind: 'human', player: h.player, diff: null, ready: false, char: h.char };
    }
    for (let j = 0; j < teamHumans[1].length; j += 1) {
      const h = teamHumans[1][j]!;
      nextSlots[nextTeamMax + j] = { kind: 'human', player: h.player, diff: null, ready: false, char: h.char };
    }

    room.mode = nextMode;
    room.teamMax = nextTeamMax;
    if (nextMode === 'theLucChien') {
      room.tlcTeamSize = nextTeamMax;
    }
    room.rounds = isAutoFillMode(nextMode) ? 1 : room.loiDaiRounds;
    room.slots = nextSlots;
    broadcastRoom(room);
  };

  const onStart = (p: Player): void => {
    const room = hostRoom(p);
    if (!room) return;
    if (!canStart(room)) return sendErr(p, 'CANT_START', 'Chưa đủ điều kiện bắt đầu');
    startRoom(room);
  };

  const onBack = (p: Player): void => {
    const room = p.roomId ? rooms.get(p.roomId) : undefined;
    if (!room || room.stage !== 'playing') return;
    p.backFromSummary = true;
    const everyone = humansOf(room).every((h) => h.backFromSummary || h.conn === null);
    if (everyone) returnToWaiting(room);
    else broadcastRoom(room);
  };

  const onLeave = (p: Player): void => {
    if (!p.roomId) return;
    removeFromRoom(p);
    rawSend(p, [MSG_S_LEFT, 'left']);
    rawSend(p, [MSG_S_ROOMS, getRoomList()]);
  };

  const handlePlayerMessage = (p: Player, type: number, msg: unknown[]): void => {
    switch (type) {
      case MSG_C_LIST:
        rawSend(p, [MSG_S_ROOMS, getRoomList()]);
        return;
      case MSG_C_CREATE:
        return onCreate(p, msg);
      case MSG_C_ROOM_JOIN:
        return onRoomJoin(p, msg);
      case MSG_C_LEAVE:
        return onLeave(p);
      case MSG_C_BACK:
        return onBack(p);
      case MSG_C_SLOT:
        return onSlot(p, msg);
      case MSG_C_TEAM:
        return onTeam(p, msg);
      case MSG_C_READY:
        return onReady(p, msg);
      case MSG_C_CHAR:
        return onChar(p, msg);
      case MSG_C_ADD_BOT:
        return onAddBot(p, msg);
      case MSG_C_REMOVE_BOT:
        return onRemoveBot(p, msg);
      case MSG_C_KICK:
        return onKick(p, msg);
      case MSG_C_MODE:
        return onSetMode(p, msg);
      case MSG_C_BALANCE:
        return onSetBalance(p, msg);
      case MSG_C_START:
        return onStart(p);
      default:
        return;
    }
  };

  interface ConnCtx {
    readonly conn: NetConnection;
    player: Player | null;
  }

  const handleRaw = (ctx: ConnCtx, raw: string): void => {
    let msg: unknown;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!Array.isArray(msg) || msg.length === 0) return;
    const type = msg[0];
    if (typeof type !== 'number') return;
    const p = ctx.player;

    // Game traffic (PING/CMD/RESEND/DESYNC) goes straight to the in-match room handler.
    if (!isLobbyMessageType(type)) {
      if (p && p.conn === ctx.conn) p.gameHandler?.(raw);
      return;
    }

    if (raw.length > LOBBY_MSG_MAX_CHARS) return;
    const now = clock.now();
    if (type === MSG_C_HELLO) {
      onHello(ctx, msg);
      activity();
      return;
    }
    if (!p || p.conn !== ctx.conn) return;

    p.rateTokens = Math.min(
      LOBBY_RATE_BURST,
      p.rateTokens + ((now - p.rateStampMs) / 1000) * LOBBY_RATE_PER_SEC
    );
    p.rateStampMs = now;
    if (p.rateTokens < 1) {
      sendErr(p, 'RATE_LIMIT', 'Thao tác quá nhanh');
      return;
    }
    p.rateTokens -= 1;

    handlePlayerMessage(p, type, msg);
    activity();
  };

  const onConnClose = (ctx: ConnCtx): void => {
    const p = ctx.player;
    if (!p || p.conn !== ctx.conn) return;
    p.conn = null;
    p.gameHandler = null;
    const room = mustRoom(p);
    if (!room) {
      dropSession(p);
      return;
    }
    p.disconnectedAtMs = clock.now();
    const slot = room.slots.find((s) => s.player === p);
    if (slot) slot.ready = false;
    if (room.stage === 'playing') {
      const idx = room.slots.findIndex((s) => s.player === p);
      const fid = room.fighterOfSlot.get(idx);
      if (fid !== undefined) room.game?.detachClient(fid);
    }
    if (room.hostPid === p.pid) pickNewHost(room);
    broadcastRoom(room);
    activity();
  };

  return {
    connect(conn: NetConnection, firstRaw?: string): void {
      const ctx: ConnCtx = { conn, player: null };
      conn.onMessage((raw) => handleRaw(ctx, raw));
      conn.onClose(() => onConnClose(ctx));
      if (firstRaw !== undefined) handleRaw(ctx, firstRaw);
    },
    update(nowMs: number = clock.now()): void {
      for (const room of [...rooms.values()]) {
        // Everyone gone (tabs closed / network lost): don't keep simulating for the full 90 s grace.
        const present = humansOf(room);
        if (present.length > 0 && present.every((h) => h.conn === null)) {
          if (room.allGoneAtMs === null) room.allGoneAtMs = nowMs;
          else if (nowMs - room.allGoneAtMs >= emptyCloseMs) {
            for (const h of present) dropSession(h);
            deleteRoom(room);
            continue;
          }
        } else {
          room.allGoneAtMs = null;
        }
        if (room.stage === 'playing' && room.game) {
          try {
            room.game.update(nowMs);
          } catch (err) {
            // One broken match must not stop the server: its players go back to their room, the other rooms go on.
            console.error('[HKGH-Server] match closed after an error:', err);
            returnToWaiting(room);
            continue;
          }
          if (room.game.stage === 'ended') {
            const hs = humansOf(room);
            if (hs.length > 0 && hs.every((h) => h.backFromSummary || h.conn === null)) {
              returnToWaiting(room);
              continue;
            }
            if (room.endedAtMs === null) room.endedAtMs = nowMs;
            else if (nowMs - room.endedAtMs >= endDelayMs) returnToWaiting(room);
          }
        }
      }
      for (const p of [...playersByToken.values()]) {
        if (p.conn === null && p.disconnectedAtMs !== null && nowMs - p.disconnectedAtMs >= graceMs) {
          removeFromRoom(p);
          dropSession(p);
        }
      }
      if (listDirty && nowMs - lastListPushMs >= LIST_PUSH_INTERVAL_MS) pushRoomList(nowMs);
    },
    getNextWakeDelayMs(nowMs: number = clock.now()): number {
      let d = 250;
      for (const room of rooms.values()) {
        if (room.stage === 'playing' && room.game) d = Math.min(d, room.game.getNextWakeDelayMs(nowMs));
      }
      return d;
    },
    getRoomCount(): number {
      return rooms.size;
    },
    getRoomList,
    getGame(roomId: string): GameRoom | null {
      return rooms.get(roomId)?.game ?? null;
    },
    dispose(): void {
      for (const room of [...rooms.values()]) deleteRoom(room);
      playersByToken.clear();
    },
  };
}
