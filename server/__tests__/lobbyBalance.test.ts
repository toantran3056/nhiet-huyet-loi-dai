import { describe, expect, it } from 'vitest';
import {
  MSG_C_BALANCE,
  MSG_C_CREATE,
  MSG_C_HELLO,
  MSG_C_LIST,
  MSG_C_READY,
  MSG_C_ROOM_JOIN,
  MSG_C_START,
  MSG_S_HELLO,
  MSG_S_LOBBY_ERR,
  MSG_S_MATCH_START,
  MSG_S_ROOM,
  MSG_S_ROOMS,
  decompressConfigOverrides,
  type LobbyRoomSummary,
  type LobbyRoomView,
} from '../../src/net/protocol';
import type { NetClock, NetConnection } from '../../src/net/transport';
import { createLobbyManager } from '../lobby';

class Client {
  readonly inbox: unknown[][] = [];
  private mh: ((d: string) => void) | null = null;
  readonly conn: NetConnection = {
    send: (d) => {
      this.inbox.push(JSON.parse(d) as unknown[]);
    },
    onMessage: (h) => {
      this.mh = h;
    },
    onClose: () => {},
    close: () => {},
  };
  send(...msg: unknown[]): void {
    this.mh!(JSON.stringify(msg));
  }
  last(type: number): unknown[] | undefined {
    for (let i = this.inbox.length - 1; i >= 0; i -= 1) {
      if (this.inbox[i]![0] === type) return this.inbox[i];
    }
    return undefined;
  }
  get room(): LobbyRoomView | undefined {
    return this.last(MSG_S_ROOM)?.[1] as LobbyRoomView | undefined;
  }
  get rooms(): LobbyRoomSummary[] {
    return (this.last(MSG_S_ROOMS)?.[1] as LobbyRoomSummary[] | undefined) ?? [];
  }
  get lastErr(): string | undefined {
    return this.last(MSG_S_LOBBY_ERR)?.[1] as string | undefined;
  }
}

function setup() {
  let now = 1000;
  const clock: NetClock = { now: () => now };
  const lobby = createLobbyManager({ clock, endReturnDelayMs: 500 });
  const advance = (ms: number): void => {
    now += ms;
    lobby.update(now);
  };
  const hello = (nick: string): Client => {
    const c = new Client();
    lobby.connect(c.conn);
    c.send(MSG_C_HELLO, nick);
    expect(c.last(MSG_S_HELLO)).toBeDefined();
    return c;
  };
  return { lobby, advance, hello };
}

describe('16r lobby balance set', () => {
  it('rooms default to v1 (no balance field on the wire, old clients see nothing new)', () => {
    const { hello, advance } = setup();
    const a = hello('An');
    a.send(MSG_C_CREATE, 'Phòng', '', 2, 3);
    expect(a.room!.balance).toBeUndefined();
    advance(600);
    a.send(MSG_C_LIST);
    expect(a.rooms[0]!.balance).toBeUndefined();
  });

  it('host changes the balance, guest receives it, room list shows it; non-host is refused', () => {
    const { hello, advance } = setup();
    const a = hello('An');
    const b = hello('Binh');
    a.send(MSG_C_CREATE, 'Phòng', '', 2, 3);
    const id = a.room!.id;
    b.send(MSG_C_ROOM_JOIN, id, '');
    advance(600);
    b.send(MSG_C_BALANCE, 'v2');
    expect(b.lastErr).toBe('NOT_HOST');
    expect(a.room!.balance).toBeUndefined();
    a.send(MSG_C_BALANCE, 'v2');
    expect(a.room!.balance).toBe('v2');
    expect(b.room!.balance).toBe('v2');
    advance(600);
    b.send(MSG_C_LIST);
    expect(b.rooms[0]!.balance).toBe('v2');
    // junk values fall back to v1
    advance(600);
    a.send(MSG_C_BALANCE, 'weird');
    expect(a.room!.balance).toBeUndefined();
    expect(b.room!.balance).toBeUndefined();
  });

  it('changing the balance un-readies everyone', () => {
    const { hello, advance } = setup();
    const a = hello('An');
    const b = hello('Binh');
    a.send(MSG_C_CREATE, 'Phòng', '', 2, 3);
    b.send(MSG_C_ROOM_JOIN, a.room!.id, '');
    advance(300);
    b.send(MSG_C_READY, 1);
    expect(b.room!.slots.some((s) => s.ready)).toBe(true);
    advance(300);
    a.send(MSG_C_BALANCE, 'v2');
    expect(a.room!.slots.some((s) => s.ready)).toBe(false);
  });

  for (const mode of ['loiDai', 'theLucChien'] as const) {
    it(`the ${mode} match world and the match-start config use the chosen balance`, () => {
      const { hello, advance, lobby } = setup();
      const a = hello('An');
      const b = hello('Binh');
      a.send(MSG_C_CREATE, 'Phòng', '', 2, 3, mode);
      const id = a.room!.id;
      b.send(MSG_C_ROOM_JOIN, id, '');
      advance(600);
      a.send(MSG_C_BALANCE, 'v2');
      advance(600);
      a.send(MSG_C_READY, 1);
      b.send(MSG_C_READY, 1);
      a.send(MSG_C_START);
      expect(a.room!.stage).toBe('playing');
      expect(a.room!.balance).toBe('v2');
      const world = lobby.getGame(id)!.world!;
      expect(world.config.balance).toBe('v2');
      const start = a.last(MSG_S_MATCH_START)![1] as { config?: Record<string, unknown> };
      const cfg = decompressConfigOverrides((start.config ?? {}) as never);
      expect(cfg.balance).toBe('v2');
      // a balance change is refused once the match is running
      advance(600);
      a.send(MSG_C_BALANCE, 'v1');
      expect(lobby.getGame(id)!.world!.config.balance).toBe('v2');
    });
  }

  it('a v1 room starts a v1 world', () => {
    const { hello, advance, lobby } = setup();
    const a = hello('An');
    const b = hello('Binh');
    a.send(MSG_C_CREATE, 'Phòng', '', 2, 3);
    const id = a.room!.id;
    b.send(MSG_C_ROOM_JOIN, id, '');
    advance(600);
    a.send(MSG_C_READY, 1);
    b.send(MSG_C_READY, 1);
    a.send(MSG_C_START);
    expect(lobby.getGame(id)!.world!.config.balance).toBe('v1');
  });
});
