import { createNetMatchClient, type NetMatchClient } from './client';
import {
  MSG_C_ADD_BOT,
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
  MSG_S_MATCH_START,
  MSG_S_ROOM,
  MSG_S_ROOMS,
  MSG_C_CHAR,
  type LobbyBotDifficulty,
  type LobbyGameMode,
  type LobbyRoomSummary,
  type LobbyRoomView,
  type NetFaultConfig,
} from './protocol';
import { createBrowserWsConnection, type NetConnection } from './transport';
import type { TamLoSubSkillId } from '../sim/types';

/** Silence thresholds while in a match (server heartbeats/pongs arrive at least every ~250ms). */
const WATCHDOG_STALL_MS = 2000;
const WATCHDOG_DEAD_MS = 6000;

export type LobbyResume = 'none' | 'room' | 'match';

export interface LobbyClientHandlers {
  onHello?: (info: { token: string; nick: string; resume: LobbyResume; bootId: string }) => void;
  /** In a match: true after >2s without any server message, false when traffic resumes. */
  onStall?: (stalled: boolean) => void;
  onRooms?: (rooms: readonly LobbyRoomSummary[]) => void;
  onRoom?: (room: LobbyRoomView) => void;
  onLeft?: (reason: string) => void;
  onError?: (code: string, message: string) => void;
  /** A match (re)started for this player: a fresh `NetMatchClient` bound to this socket. */
  onMatch?: (client: NetMatchClient) => void;
  onClose?: () => void;
}

export interface LobbyClientOptions {
  readonly url: string;
  readonly nickname: string;
  readonly token?: string;
  readonly fault?: NetFaultConfig;
  /** Test hook: supply a connection instead of opening a browser WebSocket. */
  readonly connection?: NetConnection;
  /** Test hook: virtual clock for the silence watchdog. */
  readonly now?: () => number;
}

export interface LobbyClient {
  readonly token: string;
  readonly nick: string;
  readonly room: LobbyRoomView | null;
  readonly rooms: readonly LobbyRoomSummary[];
  readonly match: NetMatchClient | null;
  setHandlers(h: LobbyClientHandlers): void;
  /** Runs the silence watchdog now (it also runs on its own timer). */
  watchdogTick(): void;
  list(): void;
  /** Create a room (`size` sets initial TLC team size 1..18 when `mode === 'theLucChien'`, default 18; ignored for Lôi đài 5v5). */
  createRoom(name: string, password: string, size: number, rounds: number, mode?: LobbyGameMode): void;
  /** Host: change room mode (`loiDai` | `theLucChien` | `tamLo`), Thế Lực Chiến team size (1..18) and/or Tam Lộ bot difficulty. */
  setRoomMode(mode: LobbyGameMode, teamSize?: number, botDiff?: LobbyBotDifficulty): void;
  /** 16r: host picks the room's balance set ('v1' Hiện tại / 'v2' Mới). */
  setRoomBalance(balance: 'v1' | 'v2'): void;
  joinRoom(id: string, password: string): void;
  leaveRoom(): void;
  /** Summary screen closed: ask the server to show THIS player the room again. */
  backToRoom(): void;
  moveToSlot(slot: number): void;
  /** Switch to the Blue (0) or Red (1) team (server picks the first free slot; rejects if full). */
  switchTeam(team: 0 | 1): void;
  setReady(ready: boolean): void;
  /** Pick a character for a slot (own slot, or a bot slot as host). Locked characters are rejected by the server. */
  setCharacter(slot: number, characterId: string, subSkills?: readonly [TamLoSubSkillId, TamLoSubSkillId]): void;
  addBot(slot: number, diff: LobbyBotDifficulty): void;
  removeBot(slot: number): void;
  kick(slot: number): void;
  start(): void;
  dropMatch(): void;
  dispose(): void;
}

function peekType(raw: string): number {
  const m = /^\[(\d+)/.exec(raw);
  return m ? Number(m[1]) : -1;
}

/**
 * One WebSocket for the whole online session: lobby/room messages are handled here, in-match
 * traffic is forwarded to a `NetMatchClient` that runs on a virtual connection.
 */
export function createLobbyClient(opts: LobbyClientOptions): LobbyClient {
  const conn = opts.connection ?? createBrowserWsConnection(opts.url, opts.fault);
  let handlers: LobbyClientHandlers = {};
  let token = opts.token ?? '';
  let nick = opts.nickname;
  let room: LobbyRoomView | null = null;
  let rooms: readonly LobbyRoomSummary[] = [];
  let match: NetMatchClient | null = null;
  let gameHandler: ((raw: string) => void) | null = null;
  let disposed = false;
  const nowMs = (): number => (opts.now ? opts.now() : Date.now());
  let lastRecvMs = nowMs();
  let stalled = false;
  const watchdogTick = (): void => {
    if (disposed || !match || (typeof document !== 'undefined' && document.hidden)) {
      lastRecvMs = nowMs();
      return;
    }
    const quiet = nowMs() - lastRecvMs;
    if (quiet >= WATCHDOG_DEAD_MS) {
      disposed = true;
      clearInterval(watchdog);
      dropMatch();
      conn.close();
      handlers.onStall?.(false);
      handlers.onClose?.();
    } else if (quiet >= WATCHDOG_STALL_MS && !stalled) {
      stalled = true;
      handlers.onStall?.(true);
    }
  };
  const watchdog = setInterval(watchdogTick, 500);
  (watchdog as unknown as { unref?: () => void }).unref?.();

  const send = (payload: unknown[]): void => {
    if (!disposed) conn.send(JSON.stringify(payload));
  };

  const makeVirtualConn = (): NetConnection => ({
    send: (d) => {
      if (!disposed) conn.send(d);
    },
    onMessage: (h) => {
      gameHandler = h;
    },
    onClose: () => {},
    close: () => {},
  });

  const dropMatch = (): void => {
    if (match) {
      match.dispose();
      match = null;
    }
    gameHandler = null;
  };

  conn.onMessage((raw) => {
    if (disposed) return;
    lastRecvMs = nowMs();
    if (stalled) {
      stalled = false;
      handlers.onStall?.(false);
    }
    const type = peekType(raw);
    if (type === MSG_S_MATCH_START) {
      dropMatch();
      match = createNetMatchClient(makeVirtualConn(), null, opts.now ? { now: opts.now } : undefined);
      gameHandler?.(raw);
      handlers.onMatch?.(match);
      return;
    }
    if (type < 40) {
      gameHandler?.(raw);
      return;
    }
    let msg: unknown[];
    try {
      msg = JSON.parse(raw) as unknown[];
    } catch {
      return;
    }
    switch (msg[0]) {
      case MSG_S_HELLO: {
        token = String(msg[1] ?? '');
        nick = String(msg[2] ?? nick);
        const resume = (msg[3] === 'room' || msg[3] === 'match' ? msg[3] : 'none') as LobbyResume;
        handlers.onHello?.({ token, nick, resume, bootId: String(msg[4] ?? '') });
        return;
      }
      case MSG_S_ROOMS:
        rooms = (msg[1] as LobbyRoomSummary[]) ?? [];
        handlers.onRooms?.(rooms);
        return;
      case MSG_S_ROOM:
        room = msg[1] as LobbyRoomView;
        handlers.onRoom?.(room);
        return;
      case MSG_S_LEFT:
        room = null;
        handlers.onLeft?.(String(msg[1] ?? 'left'));
        return;
      case MSG_S_LOBBY_ERR:
        handlers.onError?.(String(msg[1] ?? ''), String(msg[2] ?? ''));
        return;
      default:
        return;
    }
  });
  conn.onClose(() => {
    if (disposed) return;
    handlers.onClose?.();
  });

  send([MSG_C_HELLO, nick, opts.token || undefined]);

  return {
    get token() {
      return token;
    },
    get nick() {
      return nick;
    },
    get room() {
      return room;
    },
    get rooms() {
      return rooms;
    },
    get match() {
      return match;
    },
    watchdogTick,
    setHandlers(h): void {
      handlers = h;
    },
    list: () => send([MSG_C_LIST]),
    createRoom: (name, password, size, rounds, mode) =>
      send(mode ? [MSG_C_CREATE, name, password, size, rounds, mode] : [MSG_C_CREATE, name, password, size, rounds]),
    setRoomMode: (mode, teamSize, botDiff) =>
      send(
        botDiff !== undefined
          ? [MSG_C_MODE, mode, teamSize ?? null, botDiff]
          : teamSize !== undefined
            ? [MSG_C_MODE, mode, teamSize]
            : [MSG_C_MODE, mode]
      ),
    setRoomBalance: (balance) => send([MSG_C_BALANCE, balance]),
    joinRoom: (id, password) => send([MSG_C_ROOM_JOIN, id, password]),
    leaveRoom: () => {
      dropMatch();
      send([MSG_C_LEAVE]);
    },
    backToRoom: () => send([MSG_C_BACK]),
    moveToSlot: (slot) => send([MSG_C_SLOT, slot]),
    switchTeam: (team) => send([MSG_C_TEAM, team]),
    setReady: (ready) => send([MSG_C_READY, ready ? 1 : 0]),
    setCharacter: (slot, characterId, subSkills) =>
      send(subSkills ? [MSG_C_CHAR, slot, characterId, [subSkills[0], subSkills[1]]] : [MSG_C_CHAR, slot, characterId]),
    addBot: (slot, diff) => send([MSG_C_ADD_BOT, slot, diff]),
    removeBot: (slot) => send([MSG_C_REMOVE_BOT, slot]),
    kick: (slot) => send([MSG_C_KICK, slot]),
    start: () => send([MSG_C_START]),
    dropMatch,
    dispose(): void {
      if (disposed) return;
      dropMatch();
      disposed = true;
      clearInterval(watchdog);
      conn.close();
    },
  };
}
