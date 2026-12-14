import { describe, expect, it } from 'vitest';
import { createNetMatchClient } from '../../src/net/client';
import {
  LOAD_GATE_WAIT_MS,
  MSG_C_LOADED,
  MSG_C_PING,
  MSG_S_CMDS,
  MSG_S_GO,
  MSG_S_MATCH_START,
  MSG_S_PONG,
  MSG_S_SNAP,
  type MatchStartPayload,
} from '../../src/net/protocol';
import type { NetConnection } from '../../src/net/transport';
import { TLC_RIGHT_WAIT_RECT } from '../../src/sim/config';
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

function setup(opts: { loadGate?: boolean; bots?: boolean; mode?: 'loiDai' | 'theLucChien' } = {}) {
  let now = 1000;
  const clock = { now: () => now };
  const isTlc = opts.mode === 'theLucChien';
  const room = createGameRoom({
    roomId: 'T',
    size: 2,
    roster: [
      { teamId: 0, name: 'A', bot: null, ...(isTlc ? { x: -47.5, z: 0, facing: 0 } : {}) },
      { teamId: 1, name: 'B', bot: opts.bots ? 'normal' : null, ...(isTlc ? { x: 47.5, z: 0, facing: Math.PI } : {}) },
    ],
    countdownTicks: isTlc ? 0 : 180,
    configOverrides: isTlc ? { mode: 'theLucChien' } : undefined,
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
  it('holds the server clock until every human reported loaded, then sends GO and runs the 300-tick warm-up', () => {
    const { room, a, b, advance } = setup();
    const start = a.last(MSG_S_MATCH_START)![1] as MatchStartPayload;
    expect(start.gate).toBe(1);
    expect(start.currentTick).toBe(0);
    expect(room.getMatchConfig()!.warmupTicks).toBe(300);

    advance(4_000);
    expect(room.world!.tick).toBe(0);
    expect(room.world!.phase).toBe('warmup');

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
    expect(room.world!.phase).toBe('warmup');

    advance(4_500); // 5 s warm-up total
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

  it('holds Lôi đài until every human is loaded or 8 s elapses; a late LOADED does not re-send GO', () => {
    expect(LOAD_GATE_WAIT_MS).toBe(8_000);
    const { room, a, b, advance } = setup();
    a.send(MSG_C_LOADED);
    advance(LOAD_GATE_WAIT_MS - 500);
    expect(room.world!.tick).toBe(0);
    expect(a.count(MSG_S_GO)).toBe(0);
    expect(b.count(MSG_S_GO)).toBe(0);

    advance(600);
    expect(a.count(MSG_S_GO)).toBe(1);
    expect(b.count(MSG_S_GO)).toBe(1);
    expect(room.world!.tick).toBeGreaterThan(0);

    const tickBefore = room.world!.tick;
    b.send(MSG_C_LOADED);
    expect(b.count(MSG_S_GO)).toBe(1);
    expect(b.count(MSG_S_SNAP)).toBe(1);
    expect(room.world!.tick).toBe(tickBefore);
  });

  it('TLC: 2 humans, 1 LOADED -> GO sent to both immediately without waiting for the slow human; 0 LOADED stays gated past 3s until max wait', () => {
    const tlc1 = setup({ mode: 'theLucChien' });
    expect(tlc1.room.world!.tick).toBe(0);

    tlc1.a.send(MSG_C_LOADED);
    expect(tlc1.a.count(MSG_S_GO)).toBe(1);
    expect(tlc1.b.count(MSG_S_GO)).toBe(1);
    tlc1.advance(500);
    expect(tlc1.room.world!.tick).toBeGreaterThan(0);

    // 0 loaded: must NOT open at 3s, only opens once >=1 loads or 8s max deadline expires
    const tlc2 = setup({ mode: 'theLucChien' });
    tlc2.advance(3_500);
    expect(tlc2.room.world!.tick).toBe(0);
    expect(tlc2.a.count(MSG_S_GO)).toBe(0);
    tlc2.advance(LOAD_GATE_WAIT_MS - 3_500 + 50);
    expect(tlc2.a.count(MSG_S_GO)).toBe(1);
    expect(tlc2.b.count(MSG_S_GO)).toBe(1);
    expect(tlc2.room.world!.tick).toBeGreaterThan(0);
  });

  it('TLC: late-loaded client receives snapshot, catches up cleanly to live tick, and stays synced', () => {
    let now = 1000;
    const clock = { now: () => now };
    const queueA: Array<() => void> = [];
    const queueB: Array<() => void> = [];
    let holdClientBIncoming = false;
    const heldForB: string[] = [];

    const makePair = (q: Array<() => void>, isB: boolean) => {
      let cMsg: ((raw: string) => void) | null = null;
      let sMsg: ((raw: string) => void) | null = null;
      const client: NetConnection = {
        send: (raw) => q.push(() => sMsg?.(raw)),
        onMessage: (h) => {
          cMsg = h;
        },
        onClose: () => {},
        close: () => {},
      };
      const server: NetConnection = {
        send: (raw) =>
          q.push(() => {
            if (isB && holdClientBIncoming) {
              const parsed = JSON.parse(raw) as unknown[];
              if (parsed[0] === MSG_S_CMDS) {
                // Simulate client B missing/skipping tick batches while still loading
                return;
              }
              heldForB.push(raw);
              return;
            }
            cMsg?.(raw);
          }),
        onMessage: (h) => {
          sMsg = h;
        },
        onClose: () => {},
        close: () => {},
      };
      return {
        client,
        server,
        flushToBHeld: () => {
          holdClientBIncoming = false;
          while (heldForB.length > 0) cMsg?.(heldForB.shift()!);
        },
      };
    };

    const linkA = makePair(queueA, false);
    const linkB = makePair(queueB, true);
    const flushAll = () => {
      while (queueA.length > 0 || queueB.length > 0) {
        while (queueA.length > 0) queueA.shift()!();
        while (queueB.length > 0) queueB.shift()!();
      }
    };

    const room = createGameRoom({
      roomId: 'TLC-LATE',
      size: 2,
      roster: [
        { teamId: 0, name: 'Fast', bot: null, x: -47.5, z: 0, facing: 0 },
        { teamId: 1, name: 'Slow', bot: null, x: 47.5, z: 0, facing: Math.PI },
      ],
      countdownTicks: 0,
      configOverrides: { mode: 'theLucChien' },
      loadGate: true,
      clock,
    });

    const clientA = createNetMatchClient(linkA.client, null, clock);
    const clientB = createNetMatchClient(linkB.client, null, clock);
    room.seatClient(linkA.server, 0, 'Fast');
    room.seatClient(linkB.server, 1, 'Slow');
    room.startNow(now);
    flushAll();

    expect(clientA.isWaitingForPeers()).toBe(true);
    expect(clientB.isWaitingForPeers()).toBe(true);

    // Client A finishes loading first -> gate opens; Client B stays loading and misses batches
    holdClientBIncoming = true;
    clientA.markLoaded();
    flushAll();
    expect(clientA.isWaitingForPeers()).toBe(false);

    // Advance match 2.5 seconds (~120 ticks) while Client B is still on loading screen
    for (let t = 0; t < 2500; t += 17) {
      now += 17;
      room.update(now);
      flushAll();
      clientA.stepPrediction(now, undefined, 8);
      flushAll();
    }
    const serverTickWhenBLoads = room.world!.tick;
    expect(serverTickWhenBLoads).toBeGreaterThan(90);

    // Late fighter B stays safely in their wait zone until they finish loading
    const slowFighter = room.world!.fighters.find((f) => f.id === 1)!;
    expect(slowFighter.x).toBeGreaterThanOrEqual(TLC_RIGHT_WAIT_RECT.minX);
    expect(slowFighter.x).toBeLessThanOrEqual(TLC_RIGHT_WAIT_RECT.maxX);

    // Client B finishes loading: receives held MSG_S_GO + sends MSG_C_LOADED -> server sends MSG_S_SNAP
    linkB.flushToBHeld();
    expect(clientB.isWaitingForPeers()).toBe(false);
    clientB.markLoaded();
    flushAll();

    expect(clientB.confirmedWorld!.tick).toBe(serverTickWhenBLoads);
    expect(clientB.getConfirmedHash(serverTickWhenBLoads)).toBe(room.getHashAt(serverTickWhenBLoads));

    // Continue running both clients; Client B issues a move command and stays synced with server
    let sentMove = false;
    for (let t = 0; t < 1000; t += 17) {
      now += 17;
      room.update(now);
      flushAll();
      clientA.stepPrediction(now, undefined, 8);
      clientB.stepPrediction(
        now,
        {
          produceLocalCommands: (w) => {
            if (!sentMove && w.tick >= serverTickWhenBLoads + 2) {
              sentMove = true;
              return [{ actor: 1, type: 'move', x: 44, z: 2 }];
            }
            return [];
          },
        },
        8
      );
      flushAll();
    }

    const bConfTick = clientB.confirmedWorld!.tick;
    expect(bConfTick).toBeGreaterThan(serverTickWhenBLoads + 30);
    expect(clientB.getConfirmedHash(bConfTick)).toBe(room.getHashAt(bConfTick));
    expect(clientB.getDebugStats(now).unrecoveredDesyncs).toBe(0);
    expect(room.world!.fighters.find((f) => f.id === 1)!.x).not.toBe(47.5);
    room.dispose();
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
