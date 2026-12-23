import { describe, expect, it } from 'vitest';
import { createGameRoom } from '../../../server/room';
import { createNetMatchClient } from '../client';
import {
  MSG_C_CMD,
  MSG_C_JOIN,
  MSG_S_AMEND,
  encodeCommand,
  normalizeCommand,
} from '../protocol';
import type { NetConnection } from '../transport';
import { createWorld, hashWorld, step } from '../../sim/world';
import type { Command } from '../../sim/types';

/** Zero-latency in-memory pair; messages are queued so tests control delivery. */
function pair() {
  let sH: ((d: string) => void) | null = null;
  let cH: ((d: string) => void) | null = null;
  const toServer: string[] = [];
  const toClient: string[] = [];
  const sent: string[] = [];
  const client: NetConnection = {
    send: (d) => {
      sent.push(d);
      toServer.push(d);
    },
    onMessage: (h) => {
      cH = h;
    },
    onClose: () => {},
    close: () => {},
  };
  const server: NetConnection = {
    send: (d) => {
      toClient.push(d);
    },
    onMessage: (h) => {
      sH = h;
    },
    onClose: () => {},
    close: () => {},
  };
  return {
    client,
    server,
    sent,
    flushToServer(filter?: (d: string) => boolean) {
      while (toServer.length) {
        const d = toServer.shift()!;
        if (!filter || filter(d)) sH?.(d);
      }
    },
    flushToClient() {
      while (toClient.length) cH?.(toClient.shift()!);
    },
    deliverToServer(d: string) {
      sH?.(d);
    },
    toClientQueue: toClient,
  };
}

function setup() {
  const clock = { t: 0 };
  const room = createGameRoom({
    roomId: 't',
    size: 1,
    seed: 3,
    countdownTicks: 0,
    fillWaitMs: 0,
    clock: { now: () => clock.t },
    keepCommandLog: true,
  });
  const p = pair();
  p.server.onMessage((raw) => {
    const m = JSON.parse(raw);
    if (m[0] === MSG_C_JOIN) room.addClient(p.server, { team: 0, name: 'A', noCountdown: true });
  });
  const client = createNetMatchClient(
    p.client,
    { roomId: 't', team: 0, size: 1, name: 'A', noCountdown: true },
    { now: () => clock.t }
  );
  p.flushToServer();
  clock.t += 20;
  room.update(clock.t);
  p.flushToClient();
  return { clock, room, p, client };
}

function runTicks(s: ReturnType<typeof setup>, n: number) {
  for (let i = 0; i < n; i += 1) {
    s.clock.t += 1000 / 60;
    s.room.update(s.clock.t);
  }
}

describe('server rollback / validation', () => {
  it('rolls back for a late command (<=12 ticks) and matches a from-scratch replay', () => {
    const s = setup();
    expect(s.room.stage).toBe('playing');
    runTicks(s, 40);
    const cur = s.room.world!.tick;
    const cmd: Command = { actor: 0, type: 'target', targetId: 1 };
    const late = cur - 8;
    s.p.deliverToServer(JSON.stringify([MSG_C_CMD, late, 1, encodeCommand(normalizeCommand(cmd))]));
    const st = s.room.getStats();
    expect(st.rollbackCount).toBe(1);
    expect(st.maxResimTicks).toBe(8);
    expect(s.room.getCommandLog().get(late)?.length).toBe(1);

    // replay authoritative log from scratch -> identical hash
    const w = createWorld({
      seed: 3,
      config: s.room.getMatchConfig()!,
      fighters: s.room.world!.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, tier: f.tier })) as never,
    });
    const log = s.room.getCommandLog();
    for (let t = 0; t < s.room.world!.tick; t += 1) step(w, [...(log.get(t) ?? [])]);
    expect(hashWorld(w)).toBe(s.room.getWorldHash());
    // clients are told with an AMEND
    expect(s.p.toClientQueue.some((m) => JSON.parse(m)[0] === MSG_S_AMEND)).toBe(true);
  });

  it('several late commands between two ticks (newest tick first) are re-run together and match a replay', () => {
    const s = setup();
    runTicks(s, 40);
    const cur = s.room.world!.tick;
    const lates: [number, Command][] = [
      [cur - 3, { actor: 0, type: 'move', x: 1, z: 2 }],
      [cur - 9, { actor: 0, type: 'target', targetId: 1 }],
      [cur - 6, { actor: 0, type: 'move', x: -2, z: 1 }],
    ];
    const before = s.room.getWorldHash();
    lates.forEach(([t, c], i) =>
      s.p.deliverToServer(JSON.stringify([MSG_C_CMD, t, i + 1, encodeCommand(normalizeCommand(c))]))
    );
    expect(s.room.getStats().rollbackCount).toBe(3);
    // stepping on without anyone looking at the world in between must settle them too
    runTicks(s, 5);
    const end = s.room.world!.tick;
    expect(end).toBeGreaterThan(cur);
    const w = createWorld({
      seed: 3,
      config: s.room.getMatchConfig()!,
      fighters: s.room.world!.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, tier: f.tier })) as never,
    });
    const log = s.room.getCommandLog();
    for (const [t, c] of lates) expect(log.get(t)).toContainEqual(expect.objectContaining(c)); // the bot may have acted too
    for (let t = 0; t < end; t += 1) {
      if (t === cur) expect(hashWorld(w)).not.toBe(before);
      step(w, [...(log.get(t) ?? [])]);
    }
    expect(hashWorld(w)).toBe(s.room.getWorldHash());
  });

  it('applies commands later than 12 ticks at the current tick and counts them', () => {
    const s = setup();
    runTicks(s, 60);
    const cmd = normalizeCommand({ actor: 0, type: 'target', targetId: 1 });
    s.p.deliverToServer(JSON.stringify([MSG_C_CMD, s.room.world!.tick - 30, 1, encodeCommand(cmd)]));
    const st = s.room.getStats();
    expect(st.lateOverWindowCount).toBe(1);
    expect(st.rollbackCount).toBe(0);
  });

  it('rejects a command whose actor is not the connection fighter', () => {
    const s = setup();
    runTicks(s, 10);
    const bad = normalizeCommand({ actor: 1, type: 'target', targetId: 0 });
    s.p.deliverToServer(JSON.stringify([MSG_C_CMD, s.room.world!.tick + 1, 1, encodeCommand(bad)]));
    expect(s.room.getStats().rejectedActorCount).toBe(1);
    runTicks(s, 5);
    expect(s.room.getCommandLog().get(s.room.world!.tick - 2)?.length ?? 0).toBe(0);
  });

  it('rate limits above 30 commands per second', () => {
    const s = setup();
    runTicks(s, 5);
    for (let i = 1; i <= 80; i += 1) {
      const c = normalizeCommand({ actor: 0, type: 'move', x: i * 0.01, z: 0 });
      s.p.deliverToServer(JSON.stringify([MSG_C_CMD, s.room.world!.tick + 2, i, encodeCommand(c)]));
    }
    expect(s.room.getStats().rateLimitedCount).toBeGreaterThan(30);
  });
});

describe('client rollback', () => {
  it('rebuilds the confirmed world when a late command arrives for an old tick', () => {
    const s = setup();
    const frame = (): void => {
      s.clock.t += 1000 / 60;
      s.room.update(s.clock.t);
      s.p.flushToClient();
      s.client.stepPrediction(s.clock.t, undefined, 3);
      s.p.flushToServer();
    };
    for (let i = 0; i < 180; i += 1) frame();
    const before = s.client.getDebugStats(s.clock.t);
    expect(before.confirmedTick).toBeGreaterThan(100);

    // another "player" command is injected on the server for an old tick (<=12 late)
    const cur = s.room.world!.tick;
    const extra = normalizeCommand({ actor: 0, type: 'move', x: 2, z: 1 });
    s.p.deliverToServer(JSON.stringify([MSG_C_CMD, cur - 6, 99, encodeCommand(extra)]));
    for (let i = 0; i < 20; i += 1) frame();
    const after = s.client.getDebugStats(s.clock.t);
    expect(after.rollbackTotal).toBeGreaterThanOrEqual(1);
    expect(after.unrecoveredDesyncs).toBe(0);
    const T = s.client.confirmedWorld!.tick;
    expect(s.client.getConfirmedHash(T)).toBe(s.room.getHashAt(T));
  });
});
