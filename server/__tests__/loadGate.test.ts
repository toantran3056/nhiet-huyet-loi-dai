import { describe, expect, it } from 'vitest';
import {
  LOAD_GATE_WAIT_MS,
  MSG_C_LOADED,
  MSG_C_PING,
  MSG_S_GO,
  MSG_S_MATCH_START,
  MSG_S_PONG,
  type MatchStartPayload,
} from '../../src/net/protocol';
import type { NetConnection } from '../../src/net/transport';
import { createGameRoom } from '../room';

class Human {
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
  count(type: number): number {
    return this.inbox.filter((m) => m[0] === type).length;
  }
  last(type: number): unknown[] | undefined {
    return [...this.inbox].reverse().find((m) => m[0] === type);
  }
}

function setup(opts: { loadGate?: boolean; bots?: boolean } = {}) {
  let now = 1000;
  const clock = { now: () => now };
  const room = createGameRoom({
    roomId: 'T',
    size: 2,
    roster: [
      { teamId: 0, name: 'A', bot: null },
      { teamId: 1, name: 'B', bot: opts.bots ? 'normal' : null },
    ],
    countdownTicks: 180,
    loadGate: opts.loadGate ?? true,
    clock,
  });
  const a = new Human();
  const b = new Human();
  room.seatClient(a.conn, 0, 'A');
  if (!opts.bots) room.seatClient(b.conn, 1, 'B');
  room.startNow(now);
  const advance = (ms: number): void => {
    // 17 ms steps like the real host loop
    for (let t = 0; t < ms; t += 17) {
      now += Math.min(17, ms - t);
      room.update(now);
    }
  };
  return { room, a, b, advance, now: () => now };
}

describe('load handshake before the countdown', () => {
  it('holds the server clock until every human reported loaded, then sends GO and runs the 180-tick countdown', () => {
    const { room, a, b, advance } = setup();
    const start = a.last(MSG_S_MATCH_START)![1] as MatchStartPayload;
    expect(start.gate).toBe(1);
    expect(start.currentTick).toBe(0);
    expect(room.getMatchConfig()!.countdownTicks).toBe(180);

    advance(10_000);
    expect(room.world!.tick).toBe(0);
    expect(room.world!.phase).toBe('countdown');

    a.send(MSG_C_LOADED);
    advance(2_000);
    expect(room.world!.tick).toBe(0);
    expect(a.count(MSG_S_GO)).toBe(0);

    b.send(MSG_C_LOADED);
    expect(a.count(MSG_S_GO)).toBe(1);
    expect(b.count(MSG_S_GO)).toBe(1);
    advance(1_000);
    expect(room.world!.tick).toBeGreaterThan(40);
    expect(room.world!.tick).toBeLessThan(70);
    expect(room.world!.phase).toBe('countdown');

    advance(2_300); // 3 s countdown + a little
    expect(room.world!.phase).toBe('fighting');
  });

  it('answers pings with tick 0 / sub-tick 0 while gated', () => {
    const { a, advance } = setup();
    advance(500);
    a.send(MSG_C_PING, 123);
    const pong = a.last(MSG_S_PONG)!;
    expect(pong[1]).toBe(123);
    expect(pong[2]).toBe(0);
    expect(pong[3]).toBe(0);
  });

  it('starts the countdown after 20 s even if a human never reports loaded; a late LOADED changes nothing', () => {
    const { room, a, b, advance } = setup();
    a.send(MSG_C_LOADED);
    advance(LOAD_GATE_WAIT_MS - 1_000);
    expect(room.world!.tick).toBe(0);
    expect(b.count(MSG_S_GO)).toBe(0);

    advance(1_500);
    expect(b.count(MSG_S_GO)).toBe(1);
    expect(room.world!.tick).toBeGreaterThan(0);

    const tickBefore = room.world!.tick;
    b.send(MSG_C_LOADED);
    expect(b.count(MSG_S_GO)).toBe(1);
    expect(room.world!.tick).toBe(tickBefore);
  });

  it('does not wait for a human who dropped', () => {
    const { room, a, advance } = setup();
    a.send(MSG_C_LOADED);
    advance(1_000);
    expect(room.world!.tick).toBe(0);
    room.detachClient(1);
    expect(a.count(MSG_S_GO)).toBe(1);
    advance(500);
    expect(room.world!.tick).toBeGreaterThan(0);
  });

  it('runs immediately without the gate (headless sims)', () => {
    const plain = setup({ loadGate: false });
    plain.advance(500);
    expect(plain.room.world!.tick).toBeGreaterThan(20);
    expect((plain.a.last(MSG_S_MATCH_START)![1] as MatchStartPayload).gate).toBeUndefined();
  });
});
