import { createNetMatchClient, type NetMatchClient } from './client';
import {
  MSG_C_ADD_BOT,
  MSG_C_CREATE,
  MSG_C_HELLO,
  MSG_C_KICK,
  MSG_C_LEAVE,
  MSG_C_LIST,
  MSG_C_READY,
  MSG_C_REMOVE_BOT,
  MSG_C_ROOM_JOIN,
  MSG_C_SLOT,
  MSG_C_START,
  MSG_S_HELLO,
  MSG_S_LEFT,
  MSG_S_LOBBY_ERR,
  MSG_S_MATCH_START,
  MSG_S_ROOM,
  MSG_S_ROOMS,
  type LobbyBotDifficulty,
  type LobbyRoomSummary,
  type LobbyRoomView,
  type NetFaultConfig,
} from './protocol';
import { createBrowserWsConnection, type NetConnection } from './transport';

export type LobbyResume = 'none' | 'room' | 'match';

export interface LobbyClientHandlers {
  onHello?: (info: { token: string; nick: string; resume: LobbyResume }) => void;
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
}

export interface LobbyClient {
  readonly token: string;
  readonly nick: string;
  readonly room: LobbyRoomView | null;
  readonly rooms: readonly LobbyRoomSummary[];
  readonly match: NetMatchClient | null;
  setHandlers(h: LobbyClientHandlers): void;
  list(): void;
  createRoom(name: string, password: string, size: number, rounds: number): void;
  joinRoom(id: string, password: string): void;
  leaveRoom(): void;
  moveToSlot(slot: number): void;
  setReady(ready: boolean): void;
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
    const type = peekType(raw);
    if (type === MSG_S_MATCH_START) {
      dropMatch();
      match = createNetMatchClient(makeVirtualConn(), null);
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
        handlers.onHello?.({ token, nick, resume });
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
    setHandlers(h): void {
      handlers = h;
    },
    list: () => send([MSG_C_LIST]),
    createRoom: (name, password, size, rounds) => send([MSG_C_CREATE, name, password, size, rounds]),
    joinRoom: (id, password) => send([MSG_C_ROOM_JOIN, id, password]),
    leaveRoom: () => {
      dropMatch();
      send([MSG_C_LEAVE]);
    },
    moveToSlot: (slot) => send([MSG_C_SLOT, slot]),
    setReady: (ready) => send([MSG_C_READY, ready ? 1 : 0]),
    addBot: (slot, diff) => send([MSG_C_ADD_BOT, slot, diff]),
    removeBot: (slot) => send([MSG_C_REMOVE_BOT, slot]),
    kick: (slot) => send([MSG_C_KICK, slot]),
    start: () => send([MSG_C_START]),
    dropMatch,
    dispose(): void {
      if (disposed) return;
      dropMatch();
      disposed = true;
      conn.close();
    },
  };
}
