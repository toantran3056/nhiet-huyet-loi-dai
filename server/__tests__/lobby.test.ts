import { describe, expect, it, vi } from 'vitest';
import {
  MSG_C_ADD_BOT,
  MSG_C_CHAR,
  MSG_C_CREATE,
  MSG_C_HELLO,
  MSG_C_KICK,
  MSG_C_LOADED,
  MSG_C_LEAVE,
  MSG_C_LIST,
  MSG_C_READY,
  MSG_C_REMOVE_BOT,
  MSG_C_ROOM_JOIN,
  MSG_C_SLOT,
  MSG_C_BACK,
  MSG_C_START,
  MSG_C_TEAM,
  MSG_S_HELLO,
  MSG_S_LEFT,
  MSG_S_LOBBY_ERR,
  MSG_S_MATCH_START,
  MSG_S_ROOM,
  MSG_S_ROOMS,
  MSG_S_SNAP,
  type LobbyRoomSummary,
  type LobbyRoomView,
} from '../../src/net/protocol';
import type { NetClock, NetConnection } from '../../src/net/transport';
import { createLobbyManager } from '../lobby';

class Client {
  readonly inbox: unknown[][] = [];
  private mh: ((d: string) => void) | null = null;
  private ch: (() => void) | null = null;
  readonly conn: NetConnection = {
    send: (d) => {
      this.inbox.push(JSON.parse(d) as unknown[]);
    },
    onMessage: (h) => {
      this.mh = h;
    },
    onClose: (h) => {
      this.ch = h;
    },
    close: () => {},
  };
  token = '';
  send(...msg: unknown[]): void {
    this.mh!(JSON.stringify(msg));
  }
  drop(): void {
    this.ch!();
  }
  last(type: number): unknown[] | undefined {
    for (let i = this.inbox.length - 1; i >= 0; i -= 1) {
      if (this.inbox[i]![0] === type) return this.inbox[i];
    }
    return undefined;
  }
  count(type: number): number {
    return this.inbox.filter((m) => m[0] === type).length;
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
  const hello = (nick: string, token?: string): Client => {
    const c = new Client();
    lobby.connect(c.conn);
    c.send(MSG_C_HELLO, nick, token);
    c.token = String((c.last(MSG_S_HELLO) ?? [])[1] ?? '');
    return c;
  };
  return { lobby, advance, hello, tick: () => now };
}

/** Pass time slowly so the per-connection lobby rate limiter never interferes. */
function create(c: Client, name: string, pw: string, size: number, rounds = 3): string {
  c.send(MSG_C_CREATE, name, pw, size, rounds);
  return c.room!.id;
}

describe('lobby characters', () => {
  it('accepts the 5 playable characters, rejects unknown ones server-side', () => {
    const { hello, advance } = setup();
    const a = hello('An');
    create(a, 'Phòng', '', 2);
    advance(600);
    a.send(MSG_C_CHAR, 0, 'futureChar');
    expect(a.lastErr).toBe('CHAR_LOCKED');
    expect(a.room!.slots[0]!.char).toBe('thietThuong');
    advance(600);
    a.send(MSG_C_CHAR, 0, 'ninja');
    expect(a.room!.slots[0]!.char).toBe('ninja');
    advance(600);
    a.send(MSG_C_CHAR, 0, 'daiPhu');
    expect(a.room!.slots[0]!.char).toBe('daiPhu');
    advance(600);
    a.send(MSG_C_CHAR, 0, 'bachPhong');
    expect(a.room!.slots[0]!.char).toBe('bachPhong');
    advance(600);
    a.send(MSG_C_CHAR, 0, 'thietThuong');
    expect(a.room!.slots[0]!.char).toBe('thietThuong');
  });
});

describe('free-form online rooms', () => {
  it('switches teams (max 5 per team), host-only bots, and builds an uneven 3v1 roster', () => {
    const { hello, advance, lobby } = setup();
    const a = hello('An');
    const b = hello('Binh');
    const id = create(a, 'R', '', 5);
    b.send(MSG_C_ROOM_JOIN, id, '');
    advance(300);
    expect(b.room!.slots[b.room!.mySlot]!.team).toBe(1); // balance puts the 2nd human on Red
    b.send(MSG_C_TEAM, 1); // already there: no-op
    expect(b.room!.slots[b.room!.mySlot]!.team).toBe(1);
    b.send(MSG_C_TEAM, 7); // invalid
    expect(b.room!.slots[b.room!.mySlot]!.team).toBe(1);
    b.send(MSG_C_TEAM, 0);
    expect(b.room!.slots[b.room!.mySlot]!.team).toBe(0);
    advance(300);
    b.send(MSG_C_TEAM, 1);
    expect(b.room!.slots[b.room!.mySlot]!.team).toBe(1);
    // Blue fills to 5 with bots; a 6th is impossible and a human cannot join a full team.
    advance(300);
    for (let i = 1; i < 5; i += 1) a.send(MSG_C_ADD_BOT, i, 'normal');
    advance(300);
    expect(a.room!.slots.filter((s) => s.team === 0 && s.kind !== 'empty')).toHaveLength(5);
    b.send(MSG_C_TEAM, 0);
    expect(b.lastErr).toBe('TEAM_FULL');
    expect(b.room!.slots[b.room!.mySlot]!.team).toBe(1);
    advance(300);
    a.send(MSG_C_ADD_BOT, 5, 'normal'); // red slot occupied by Binh
    expect(a.lastErr).toBe('SLOT_TAKEN');
    expect(lobby.getRoomList()[0]!.fighters).toEqual([5, 1]);
    // Remove two bots -> 3v1.
    a.send(MSG_C_REMOVE_BOT, 3);
    a.send(MSG_C_REMOVE_BOT, 4);
    advance(300);
    expect(lobby.getRoomList()[0]!.fighters).toEqual([3, 1]);
    a.send(MSG_C_READY, 1);
    b.send(MSG_C_READY, 1);
    a.send(MSG_C_START);
    expect(a.room!.stage).toBe('playing');
    const start = a.last(MSG_S_MATCH_START)![1] as {
      fighters: Array<{ id: number; teamId: number; name: string; isBot: boolean }>;
    };
    expect(start.fighters.map((f) => f.teamId)).toEqual([0, 0, 0, 1]);
    expect(start.fighters.map((f) => f.name)).toEqual(['An', 'Máy Xanh 1 (Thường)', 'Máy Xanh 2 (Thường)', 'Binh']);
    const world = lobby.getGame(id)!.world;
    expect(world!.fighters.map((f) => f.teamId)).toEqual([0, 0, 0, 1]);
    // Warm-up spawns: each team lines up inside its own zone, even when uneven (z centred per team).
    const red = world!.fighters.filter((f) => f.teamId === 1);
    expect(red).toHaveLength(1);
    expect(red[0]!.z).toBeCloseTo(0, 5);
    const blueZ = world!.fighters.filter((f) => f.teamId === 0).map((f) => f.z);
    expect(blueZ[0]! + blueZ[2]!).toBeCloseTo(0, 5);
  });

  it('refuses to start without a fighter on each team and ignores team switches mid-match', () => {
    const { hello, advance } = setup();
    const a = hello('An');
    create(a, 'R', '', 5);
    a.send(MSG_C_READY, 1);
    a.send(MSG_C_START);
    expect(a.lastErr).toBe('CANT_START');
    advance(300);
    a.send(MSG_C_ADD_BOT, 5, 'easy');
    a.send(MSG_C_START);
    expect(a.room!.stage).toBe('playing');
    advance(300);
    a.send(MSG_C_TEAM, 1);
    expect(a.room!.slots[0]!.kind).toBe('human');
  });
});

describe('lobby rooms', () => {
  it('creates and lists rooms (name, size, humans/slots, lock, status), never leaking the password', () => {
    const { lobby, hello, advance } = setup();
    const a = hello('An');
    const b = hello('Binh');
    const id = create(a, 'Phòng thử', 'bi-mat', 2);
    expect(lobby.getRoomCount()).toBe(1);
    advance(600);
    b.send(MSG_C_LIST);
    expect(b.rooms).toEqual([
      { id, name: 'Phòng thử', balance: 'v2', size: 5, humans: 1, slots: 10, fighters: [1, 0], locked: true, stage: 'waiting' },
    ]);
    expect(JSON.stringify(b.inbox)).not.toContain('bi-mat');
    expect(a.room!.isHost).toBe(true);
    expect(a.room!.mySlot).toBe(0);
    expect(a.room!.slots).toHaveLength(10);
  });

  it('enforces size/round/name limits and a 50 room cap', () => {
    const { lobby, hello, advance } = setup();
    for (let i = 0; i < 50; i += 1) {
      const c = hello(`p${i}`);
      c.send(MSG_C_CREATE, `r${i}`, '', 1, 3);
      advance(1);
    }
    expect(lobby.getRoomCount()).toBe(50);
    const extra = hello('extra');
    extra.send(MSG_C_CREATE, 'x', '', 1, 3);
    expect(extra.lastErr).toBe('TOO_MANY_ROOMS');
    expect(lobby.getRoomCount()).toBe(50);
  });

  it('joins with the right password and rejects a wrong one with a clear error', () => {
    const { hello } = setup();
    const a = hello('An');
    const b = hello('Binh');
    const c = hello('Chi');
    const id = create(a, 'Khoá', 'mk123', 2);
    c.send(MSG_C_ROOM_JOIN, id, 'sai');
    expect(c.lastErr).toBe('BAD_PASSWORD');
    expect(c.room).toBeUndefined();
    b.send(MSG_C_ROOM_JOIN, id, 'mk123');
    expect(b.room?.id).toBe(id);
    c.send(MSG_C_ROOM_JOIN, id, 'mk123');
    expect(c.room?.id).toBe(id);
    expect(a.room!.slots.filter((s) => s.kind === 'human')).toHaveLength(3);
  });

  it('lets a human switch to an empty slot and refuses taken slots', () => {
    const { hello, advance } = setup();
    const a = hello('An');
    const b = hello('Binh');
    const id = create(a, 'R', '', 2);
    b.send(MSG_C_ROOM_JOIN, id, '');
    const bSlot = b.room!.mySlot;
    expect(bSlot).toBeGreaterThanOrEqual(0);
    advance(300);
    b.send(MSG_C_SLOT, 8);
    expect(b.room!.mySlot).toBe(8);
    expect(b.room!.slots[8]!.team).toBe(1);
    advance(300);
    b.send(MSG_C_SLOT, 0);
    expect(b.lastErr).toBe('SLOT_TAKEN');
    expect(b.room!.mySlot).toBe(8);
  });

  it('host adds, changes and removes AI with the formatted names; non-hosts cannot', () => {
    const { hello, advance } = setup();
    const a = hello('An');
    const b = hello('Binh');
    const id = create(a, 'R', '', 3);
    b.send(MSG_C_ROOM_JOIN, id, '');
    advance(300);
    b.send(MSG_C_ADD_BOT, 6, 'hard');
    expect(b.lastErr).toBe('NOT_HOST');
    a.send(MSG_C_ADD_BOT, 6, 'hard');
    expect(a.room!.slots[6]).toMatchObject({ kind: 'bot', name: 'Máy Đỏ 1 (Khó)', diff: 'hard' });
    a.send(MSG_C_CHAR, 6, 'ninja');
    a.send(MSG_C_ADD_BOT, 6, 'easy'); // changing difficulty keeps the chosen character
    expect(a.room!.slots[6]).toMatchObject({ kind: 'bot', name: 'Máy Đỏ 1 (Dễ)', char: 'ninja' });
    a.send(MSG_C_REMOVE_BOT, 6);
    expect(a.room!.slots[6]!.kind).toBe('empty');
    a.send(MSG_C_ADD_BOT, 1, 'normal');
    expect(a.room!.slots[1]).toMatchObject({ kind: 'bot', name: 'Máy Xanh 1 (Thường)' });
  });

  it('gates Start on: every human ready and >=1 fighter per team; only the host starts', () => {
    const { hello, advance, lobby } = setup();
    const a = hello('An');
    const b = hello('Binh');
    const id = create(a, 'R', '', 2);
    b.send(MSG_C_ROOM_JOIN, id, '');
    advance(300);
    b.send(MSG_C_SLOT, 1); // balance puts Binh on red; move him next to An on blue
    expect(b.room!.mySlot).toBe(1);
    advance(300);
    // Both humans on the blue team, red empty, nobody ready.
    expect(a.room!.canStart).toBe(false);
    a.send(MSG_C_READY, 1);
    b.send(MSG_C_READY, 1);
    expect(a.room!.canStart).toBe(false); // red team empty
    a.send(MSG_C_ADD_BOT, 5, 'normal');
    expect(a.room!.canStart).toBe(true);
    expect(b.room!.canStart).toBe(false); // not host
    advance(300);
    b.send(MSG_C_START);
    expect(b.lastErr).toBe('NOT_HOST');
    b.send(MSG_C_READY, 0);
    expect(a.room!.canStart).toBe(false);
    a.send(MSG_C_START);
    expect(a.lastErr).toBe('CANT_START');
    expect(a.room!.stage).toBe('waiting');
    advance(300);
    b.send(MSG_C_READY, 1);
    a.send(MSG_C_START);
    expect(a.room!.stage).toBe('playing');
    expect(a.count(MSG_S_MATCH_START)).toBe(1);
    expect(b.count(MSG_S_MATCH_START)).toBe(1);
    const start = a.last(MSG_S_MATCH_START)![1] as { fighters: Array<{ name: string; isBot: boolean }> };
    expect(start.fighters.map((f) => f.name)).toEqual(['An', 'Binh', 'Máy Đỏ 1 (Thường)']);
    expect(start.fighters.map((f) => f.isBot)).toEqual([false, false, true]);
    expect(lobby.getRoomList()[0]!.stage).toBe('playing');
    // joining a running room is refused
    const c = hello('Chi');
    c.send(MSG_C_ROOM_JOIN, id, '');
    expect(c.lastErr).toBe('MATCH_STARTED');
  });

  it('returns the same room (players kept, ready reset) after the match ends', () => {
    const { hello, advance, lobby } = setup();
    const a = hello('An');
    const id = create(a, 'R', '', 1, 1);
    a.send(MSG_C_ADD_BOT, 5, 'easy');
    a.send(MSG_C_READY, 1);
    a.send(MSG_C_START);
    expect(a.room!.stage).toBe('playing');
    const game = lobby.getGame(id)!;
    // Run the server loop until the match ends (the AI may take a while; cap generously).
    let guard = 0;
    while (game.stage !== 'ended' && guard < 200000) {
      advance(17);
      guard += 1;
    }
    expect(game.stage).toBe('ended');
    advance(600);
    advance(10);
    expect(a.room!.stage).toBe('waiting');
    expect(a.room!.slots[0]).toMatchObject({ kind: 'human', name: 'An', ready: false });
    expect(a.room!.slots[5]!.kind).toBe('bot');
    expect(lobby.getGame(id)).toBeNull();
  }, 120_000);

  it('migrates the host when the host leaves, and deletes the room when no humans remain', () => {
    const { hello, advance, lobby } = setup();
    const a = hello('An');
    const b = hello('Binh');
    const id = create(a, 'R', '', 2);
    b.send(MSG_C_ROOM_JOIN, id, '');
    advance(300);
    a.send(MSG_C_LEAVE);
    expect(a.last(MSG_S_LEFT)?.[1]).toBe('left');
    expect(b.room!.isHost).toBe(true);
    expect(b.room!.slots.filter((s) => s.kind === 'human')).toHaveLength(1);
    expect(lobby.getRoomCount()).toBe(1);
    // the former host can create / join again
    advance(600);
    a.send(MSG_C_LIST);
    expect(a.rooms.map((r) => r.id)).toEqual([id]);
    advance(300);
    b.send(MSG_C_LEAVE);
    expect(lobby.getRoomCount()).toBe(0);
  });

  it('passes the host to the earliest-joined remaining human, not the lowest slot', () => {
    const { hello, advance } = setup();
    const a = hello('An');
    const b = hello('Binh');
    const c = hello('Chi');
    const id = create(a, 'R', '', 2);
    b.send(MSG_C_ROOM_JOIN, id, '');
    c.send(MSG_C_ROOM_JOIN, id, '');
    expect(b.room!.mySlot).toBeGreaterThan(c.room!.mySlot); // Chi sits in a lower slot than Binh
    advance(300);
    a.drop();
    expect(b.room!.isHost).toBe(true);
    expect(c.room!.isHost).toBe(false);
  });

  it('kicks a player (host only) and the kicked player is told', () => {
    const { hello, advance } = setup();
    const a = hello('An');
    const b = hello('Binh');
    const id = create(a, 'R', '', 2);
    b.send(MSG_C_ROOM_JOIN, id, '');
    const slot = b.room!.mySlot;
    advance(300);
    b.send(MSG_C_KICK, 0);
    expect(b.lastErr).toBe('NOT_HOST');
    a.send(MSG_C_KICK, slot);
    expect(b.last(MSG_S_LEFT)?.[1]).toBe('kicked');
    expect(a.room!.slots.filter((s) => s.kind === 'human')).toHaveLength(1);
  });

  it('keeps a dropped player slot for 90 s (reconnect by token) and frees it afterwards', () => {
    const { hello, advance, lobby } = setup();
    const a = hello('An');
    const b = hello('Binh');
    const id = create(a, 'R', '', 2);
    b.send(MSG_C_ROOM_JOIN, id, '');
    const bSlot = b.room!.mySlot;
    b.send(MSG_C_READY, 1);
    b.drop();
    expect(a.room!.slots[bSlot]).toMatchObject({ kind: 'human', connected: false, ready: false });

    advance(89_000);
    const b2 = hello('whatever', b.token);
    expect(b2.room!.id).toBe(id);
    expect(b2.room!.mySlot).toBe(bSlot);
    expect(b2.token).toBe(b.token);
    expect(a.room!.slots[bSlot]).toMatchObject({ kind: 'human', name: 'Binh', connected: true });

    // second drop; this time the grace period runs out
    b2.drop();
    advance(89_000);
    expect(a.room!.slots[bSlot]!.kind).toBe('human');
    advance(1_500);
    expect(a.room!.slots[bSlot]!.kind).toBe('empty');
    const late = hello('Binh', b.token);
    expect(late.room).toBeUndefined();
    expect(late.token).not.toBe(b.token);
    expect(lobby.getRoomCount()).toBe(1);
  });

  it('a new hello takes over a half-dead session, and a same-name hello re-adopts a parked slot', () => {
    const { hello, advance } = setup();
    const a = hello('An');
    const b = hello('Binh');
    const id = create(a, 'R', '', 2);
    b.send(MSG_C_ROOM_JOIN, id, '');
    advance(300);
    const slot = b.room!.mySlot;
    // old socket never reported closed: newest hello with the token wins
    const b2 = hello('Binh', b.token);
    expect(b2.token).toBe(b.token);
    expect(b2.room!.id).toBe(id);
    expect(b2.room!.mySlot).toBe(slot);
    // session token lost (cleared storage): same name gets the parked seat back
    b2.drop();
    const b3 = hello('Binh');
    expect(b3.token).toBe(b.token);
    expect(b3.room!.id).toBe(id);
    expect(b3.room!.mySlot).toBe(slot);
  });

  it('deletes the room when its last (dropped) human exceeds the grace period', () => {
    const { hello, advance, lobby } = setup();
    const a = hello('An');
    create(a, 'R', '', 1);
    a.drop();
    expect(lobby.getRoomCount()).toBe(1);
    advance(91_000);
    expect(lobby.getRoomCount()).toBe(0);
  });

  it('closes a mid-match room 15 s after every human has disconnected (bots alone do not keep it alive)', () => {
    const { hello, advance, lobby } = setup();
    const a = hello('An');
    const b = hello('Binh');
    const id = create(a, 'R', '', 1);
    b.send(MSG_C_ROOM_JOIN, id, '');
    advance(300);
    b.send(MSG_C_SLOT, 5);
    a.send(MSG_C_READY, 1);
    b.send(MSG_C_READY, 1);
    a.send(MSG_C_START);
    a.send(MSG_C_LOADED);
    b.send(MSG_C_LOADED);
    for (let i = 0; i < 60; i += 1) advance(17);
    const wait = (ms: number): void => {
      for (let t = 0; t < ms; t += 500) advance(500);
    };
    a.drop();
    wait(20_000);
    expect(lobby.getRoomCount()).toBe(1); // Binh still connected: room keeps running
    b.drop();
    wait(10_000);
    expect(lobby.getRoomCount()).toBe(1); // brief blip: still reconnectable
    wait(6_000);
    expect(lobby.getRoomCount()).toBe(0);
    expect(lobby.getGame(id)).toBeNull();
  });

  it('hands over the host when the host connection drops', () => {
    const { hello, advance } = setup();
    const a = hello('An');
    const b = hello('Binh');
    const id = create(a, 'R', '', 2);
    b.send(MSG_C_ROOM_JOIN, id, '');
    advance(300);
    a.drop();
    expect(b.room!.isHost).toBe(true);
  });

  it('reconnecting mid-match re-seats the human and sends MATCH_START plus a snapshot; slot freed after 90 s', () => {
    const { hello, advance, lobby } = setup();
    const a = hello('An');
    const b = hello('Binh');
    const id = create(a, 'R', '', 1);
    b.send(MSG_C_ROOM_JOIN, id, '');
    advance(300);
    b.send(MSG_C_SLOT, 5);
    a.send(MSG_C_READY, 1);
    b.send(MSG_C_READY, 1);
    a.send(MSG_C_START);
    expect(a.room!.stage).toBe('playing');
    a.send(MSG_C_LOADED);
    b.send(MSG_C_LOADED);
    for (let i = 0; i < 60; i += 1) advance(17);
    b.drop();
    for (let i = 0; i < 60; i += 1) advance(17);
    const b2 = hello('x', b.token);
    expect(b2.count(MSG_S_MATCH_START)).toBe(1);
    expect(b2.count(MSG_S_SNAP)).toBe(1);
    const payload = b2.last(MSG_S_MATCH_START)![1] as { localFighterId: number; currentTick: number };
    expect(payload.localFighterId).toBe(1);
    expect(payload.currentTick).toBeGreaterThan(0);
    expect(lobby.getGame(id)).not.toBeNull();

    b2.drop();
    advance(91_000);
    expect(a.room!.slots[5]!.kind).toBe('empty');
  });

  it('returns each player to the room only when they click Trở lại (no auto-return before the safety net)', () => {
    const { hello, advance } = setup();
    const a = hello('An');
    const b = hello('Binh');
    const id = create(a, 'R', '', 1, 1);
    b.send(MSG_C_ROOM_JOIN, id, '');
    advance(300);
    b.send(MSG_C_SLOT, 5);
    a.send(MSG_C_READY, 1);
    b.send(MSG_C_READY, 1);
    a.send(MSG_C_START);
    a.send(MSG_C_LOADED);
    b.send(MSG_C_LOADED);
    expect(a.room!.stage).toBe('playing');
    advance(300);
    a.send(MSG_C_BACK);
    expect(a.room!.stage).toBe('waiting'); // only A sees the room
    advance(300);
    expect(b.room!.stage).toBe('playing'); // B stays on the summary
    b.send(MSG_C_BACK);
    expect(b.room!.stage).toBe('waiting');
    expect(a.room!.stage).toBe('waiting');
  });

  it('45: leaving after Trở lại does not carry over: the next match keeps the player inside', () => {
    const { hello, advance } = setup();
    const a = hello('An');
    const b = hello('Binh');
    const id = create(a, 'R', '', 1, 1);
    b.send(MSG_C_ROOM_JOIN, id, '');
    advance(300);
    b.send(MSG_C_SLOT, 5);
    a.send(MSG_C_READY, 1);
    b.send(MSG_C_READY, 1);
    a.send(MSG_C_START);
    a.send(MSG_C_LOADED);
    b.send(MSG_C_LOADED);
    advance(300);
    a.send(MSG_C_BACK);
    expect(a.room!.stage).toBe('waiting');
    // Reconnecting now resumes the room, not the finished match.
    a.drop();
    const a2 = hello('An', a.token);
    expect((a2.last(MSG_S_HELLO) ?? [])[3]).toBe('room');
    expect(a2.count(MSG_S_MATCH_START)).toBe(0);
    a2.send(MSG_C_LEAVE);
    advance(300);
    create(a2, 'R2', '', 1, 1);
    a2.send(MSG_C_ADD_BOT, 5, 'easy');
    a2.send(MSG_C_READY, 1);
    a2.send(MSG_C_START);
    expect(a2.room!.stage).toBe('playing');
  });

  it('45: a broken match only sends its own players back to their room', () => {
    const { hello, advance, lobby } = setup();
    const a = hello('An');
    const b = hello('Binh');
    const rooms = [a, b].map((p, i) => {
      const id = create(p, `R${i}`, '', 1, 1);
      p.send(MSG_C_ADD_BOT, 5, 'easy');
      p.send(MSG_C_READY, 1);
      p.send(MSG_C_START);
      p.send(MSG_C_LOADED);
      return id;
    });
    const game = lobby.getGame(rooms[0]!)!;
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    (game as { update: () => void }).update = () => {
      throw new Error('boom');
    };
    advance(300);
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
    expect(a.room!.stage).toBe('waiting');
    expect(b.room!.stage).toBe('playing');
  });

  it('shows truthful room state after a match: summary status, not-ready on return, Start gated', () => {
    const { hello, advance } = setup();
    const a = hello('An');
    const b = hello('Binh');
    const id = create(a, 'R', '', 1, 1);
    b.send(MSG_C_ROOM_JOIN, id, '');
    advance(300);
    b.send(MSG_C_SLOT, 5);
    a.send(MSG_C_READY, 1);
    b.send(MSG_C_READY, 1);
    a.send(MSG_C_START);
    a.send(MSG_C_LOADED);
    b.send(MSG_C_LOADED);
    advance(300);
    a.send(MSG_C_BACK);
    // A is back: not ready, sees B still on the scoreboard, Start disabled with a count (bots excluded).
    expect(a.room!.slots[0]).toMatchObject({ ready: false, onSummary: false });
    expect(a.room!.slots[5]).toMatchObject({ kind: 'human', ready: false, onSummary: true });
    expect(a.room!.waitingBack).toBe(1);
    expect(a.room!.canStart).toBe(false);
    // A can ready up now; this survives B returning (returning never resets others' flag).
    a.send(MSG_C_READY, 1);
    expect(a.room!.slots[0]!.ready).toBe(true);
    a.send(MSG_C_START);
    expect(a.room!.stage).toBe('waiting');
    b.send(MSG_C_BACK);
    expect(a.room!.waitingBack).toBe(0);
    expect(a.room!.slots[0]).toMatchObject({ ready: true, onSummary: false });
    expect(b.room!.slots[5]).toMatchObject({ ready: false, onSummary: false });
    expect(a.room!.canStart).toBe(false);
    b.send(MSG_C_READY, 1);
    expect(a.room!.canStart).toBe(true);
  });

  it('rate limits lobby messages and ignores oversized ones', () => {
    const { hello } = setup();
    const a = hello('An');
    for (let i = 0; i < 60; i += 1) a.send(MSG_C_LIST);
    expect(a.inbox.some((m) => m[0] === MSG_S_LOBBY_ERR && m[1] === 'RATE_LIMIT')).toBe(true);
    const b = hello('Binh');
    b.send(MSG_C_CREATE, 'x'.repeat(5000), '', 1, 3);
    expect(b.room).toBeUndefined();
  });

  it('sanitizes nicknames and rejects empty ones', () => {
    const { hello } = setup();
    const a = hello('  <b>An</b>\n  Nguyen  ');
    expect((a.last(MSG_S_HELLO) ?? [])[2]).toBe('b An /b Nguyen');
    const bad = hello('   ');
    expect(bad.last(MSG_S_HELLO)).toBeUndefined();
  });
});
