import { setGameSpeed, resolveConfig } from '../sim/config';
import {
  createWorld,
  hashWorld,
  restoreWorld,
  snapshotWorld,
  step,
  type WorldSnapshot,
} from '../sim/world';
import type { Command, FighterInit, SimConfig, SimEvent, World } from '../sim/types';
import { createClockSync, createTickPacer } from './clockSync';
import {
  HISTORY_BUFFER_TICKS,
  MAX_ROLLBACK_TICKS,
  MSG_C_CMD,
  MSG_C_LOADED,
  MSG_C_DESYNC,
  MSG_C_JOIN,
  MSG_C_PING,
  MSG_C_RESEND,
  MSG_C_START_BOTS,
  MSG_S_AMEND,
  MSG_S_CMDS,
  MSG_S_ERROR,
  MSG_S_HASH,
  MSG_S_GO,
  MSG_S_MATCH_START,
  MSG_S_PONG,
  MSG_S_ROOM_INFO,
  MSG_S_SNAP,
  MSG_S_WELCOME,
  compressConfigOverrides,
  decodeCommand,
  decompressConfigOverrides,
  decompressSnapshot,
  encodeCommand,
  normalizeCommand,
  sortCommandsCanonical,
  type CompactWorldSnapshot,
  type MatchStartPayload,
  type RoomInfoPayload,
  type WireCmd,
  type WireFighterInit,
} from './protocol';
import { SYSTEM_CLOCK, type NetClock, type NetConnection } from './transport';

export type NetClientStage = 'connecting' | 'waiting' | 'playing' | 'ended' | 'error';

export interface NetClientJoinOptions {
  readonly roomId: string;
  readonly team: 0 | 1;
  readonly size: number;
  readonly name: string;
  readonly noCountdown?: boolean;
  readonly rounds?: number;
  readonly configOverrides?: Partial<SimConfig>;
}

export interface NetStartInfo {
  readonly seed: number;
  readonly localFighterId: number;
  readonly config: SimConfig;
  readonly fighters: readonly WireFighterInit[];
  readonly initialWorld: World;
}

export interface NetDebugStats {
  readonly stage: NetClientStage;
  readonly rttMs: number;
  readonly tickOffset: number;
  readonly rollbacksPerSec: number;
  readonly maxResimTicks: number;
  readonly desyncCount: number;
  readonly unrecoveredDesyncs: number;
  readonly kbps: number;
  readonly totalKbps: number;
  readonly rollbackTotal: number;
  readonly bytesInNormal: number;
  readonly bytesOutTotal: number;
  readonly confirmedTick: number;
  readonly predictedTick: number;
  readonly serverTickEst: number;
}

export interface NetStepCallbacks {
  readonly produceLocalCommands?: (predictedWorld: World) => Command[];
  readonly onBeforePredictedStep?: (predictedWorld: World) => void;
  readonly onPredictedEvents?: (events: readonly SimEvent[], world: World, isReplay: boolean) => void;
  readonly onConfirmedStep?: (tick: number, events: readonly SimEvent[], world: World, isReplay: boolean) => void;
  readonly onConfirmedRollbackStart?: (toTick: number) => void;
  readonly onSnapshotApplied?: (world: World) => void;
  readonly onReconcilePositions?: (
    before: ReadonlyArray<{ readonly id: number; readonly x: number; readonly z: number }>,
    afterWorld: World
  ) => void;
}

export interface NetMatchClient {
  readonly stage: NetClientStage;
  readonly isHost: boolean;
  readonly localFighterId: number;
  readonly roomInfo: RoomInfoPayload | null;
  readonly startInfo: NetStartInfo | null;
  readonly errorMessage: string | null;
  readonly confirmedWorld: World | null;
  readonly predictedWorld: World | null;
  onWelcome(fn: (info: { playerId: number; teamId: 0 | 1; isHost: boolean }) => void): void;
  onRoomInfo(fn: (info: RoomInfoPayload) => void): void;
  onMatchStart(fn: (info: NetStartInfo) => void): void;
  onError(fn: (message: string) => void): void;
  requestStartBots(): void;
  /** Load handshake: tell the server models + shaders are warmed (the countdown starts once everybody did). */
  markLoaded(): void;
  isWaitingForPeers(): boolean;
  onGo(fn: () => void): void;
  setCallbacks(callbacks: NetStepCallbacks): void;
  tickSync(nowMs?: number): void;
  stepPrediction(
    nowMs: number,
    callbacks?: NetStepCallbacks,
    maxSteps?: number
  ): { stepsRun: number; reconciled: boolean };
  queueLocalCommands(cmds: readonly Command[], targetTick?: number): void;
  getDebugStats(nowMs?: number): NetDebugStats;
  getConfirmedHash(tick: number): number | undefined;
  dispose(): void;
}

interface UnackedLocalCmd {
  readonly tick: number;
  readonly seq: number;
  readonly cmd: Command;
  lastSentMs: number;
  retries: number;
  acked: boolean;
}

interface FutureBatch {
  readonly fromTick: number;
  readonly uptoTick: number;
  readonly cmdsByTick: Map<number, Command[]>;
}

function sameCommand(a: Command, b: Command): boolean {
  if (a.actor !== b.actor || a.type !== b.type) return false;
  if (a.type === 'move' && b.type === 'move') {
    return a.x === b.x && a.z === b.z;
  }
  if (a.type === 'target' && b.type === 'target') {
    return a.targetId === b.targetId && (a.autoAttack ?? true) === (b.autoAttack ?? true);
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
  return false;
}

function addUniqueCmd(list: Command[], cmd: Command): void {
  for (const existing of list) {
    if (sameCommand(existing, cmd)) return;
  }
  list.push(cmd);
}

/**
 * Authoritative rollback/prediction client managing:
 * - Ping/pong clock sync (median of 5 RTT & server tick origin samples)
 * - Dual worlds (`confirmedWorld` at server-confirmed ticks; `predictedWorld` ahead by RTT/2 + buffer)
 * - Late command rollback & resimulation, packet-loss gap resend, and 30/120-tick hash/snapshot self-healing
 * - Bandwidth and rollback telemetry
 */
export function createNetMatchClient(
  conn: NetConnection,
  join: NetClientJoinOptions | null,
  clock: NetClock = SYSTEM_CLOCK
): NetMatchClient {
  let stage: NetClientStage = 'connecting';
  let isHost = false;
  let localFighterId = 0;
  let roomInfo: RoomInfoPayload | null = null;
  let startInfo: NetStartInfo | null = null;
  let errorMessage: string | null = null;

  let confirmedWorld: World | null = null;
  let predictedWorld: World | null = null;
  let matchConfig: SimConfig | null = null;
  let roster: readonly WireFighterInit[] = [];

  let expectedNextConfirmedTick = 0;
  let highestPredictedTick = 0;
  let nextCmdSeq = 1;
  let disposed = false;

  const confirmedSnapshots = new Map<number, WorldSnapshot>();
  const confirmedCmdsByTick = new Map<number, Command[]>();
  const confirmedHashes = new Map<number, number>();
  const pendingServerHashes = new Map<number, number>();
  const futureBatches = new Map<number, FutureBatch>();
  const unackedLocalCmds: UnackedLocalCmd[] = [];

  // Clock sync state
  const clockSync = createClockSync();
  const pacer = createTickPacer();
  let filteredRttMs = 0;
  let lastPingSentMs = -10_000;
  let initialPingsSent = 0;
  let lastResendReqMs = -10_000;
  let lastDesyncReqTick = -1;

  // Telemetry state
  const rollbackTimestamps: number[] = [];
  let maxResimTicks = 0;
  let desyncCount = 0;
  let unrecoveredDesyncs = 0;
  let rollbackTotal = 0;
  let bytesInNormal = 0;
  let bytesOutTotal = 0;
  const normalByteEvents: Array<{ t: number; bytes: number }> = [];
  const totalByteEvents: Array<{ t: number; bytes: number }> = [];

  let activeCallbacks: NetStepCallbacks | undefined;

  let welcomeCb: ((info: { playerId: number; teamId: 0 | 1; isHost: boolean }) => void) | null = null;
  let roomInfoCb: ((info: RoomInfoPayload) => void) | null = null;
  let matchStartCb: ((info: NetStartInfo) => void) | null = null;
  let goCb: (() => void) | null = null;
  /** Load handshake: the server clock is held until it sends GO, so the local prediction must not run ahead. */
  let gateWaiting = false;
  let errorCb: ((message: string) => void) | null = null;

  const recordBytes = (bytes: number, isSnapshot: boolean, nowMs: number): void => {
    totalByteEvents.push({ t: nowMs, bytes });
    if (!isSnapshot) {
      normalByteEvents.push({ t: nowMs, bytes });
    }
    const cutoff = nowMs - 2000;
    while (totalByteEvents.length > 0 && totalByteEvents[0]!.t < cutoff) {
      totalByteEvents.shift();
    }
    while (normalByteEvents.length > 0 && normalByteEvents[0]!.t < cutoff) {
      normalByteEvents.shift();
    }
  };

  const sendJson = (payload: unknown, nowMs: number = clock.now()): void => {
    if (disposed) return;
    const raw = JSON.stringify(payload);
    recordBytes(raw.length, false, nowMs);
    bytesOutTotal += raw.length;
    conn.send(raw);
  };

  const computeServerTickEstimate = (nowMs: number): number => {
    if (!clockSync.hasSync) {
      return expectedNextConfirmedTick;
    }
    return clockSync.serverTickEstimate(nowMs);
  };

  const pruneHistory = (currentTick: number): void => {
    const minKeep = currentTick - HISTORY_BUFFER_TICKS;
    if (minKeep <= 0) return;
    for (const k of confirmedSnapshots.keys()) {
      if (k < minKeep) confirmedSnapshots.delete(k);
    }
    for (const k of confirmedCmdsByTick.keys()) {
      if (k < minKeep) confirmedCmdsByTick.delete(k);
    }
    for (const k of confirmedHashes.keys()) {
      if (k < minKeep) confirmedHashes.delete(k);
    }
    for (const k of pendingServerHashes.keys()) {
      if (k < minKeep) pendingServerHashes.delete(k);
    }
  };

  const verifyServerHashesUpTo = (tickLimit: number): void => {
    for (const [hTick, srvHash] of pendingServerHashes.entries()) {
      if (hTick > tickLimit) continue;
      pendingServerHashes.delete(hTick);
      const localHash = confirmedHashes.get(hTick);
      if (localHash === undefined) continue;
      if (localHash !== srvHash) {
        desyncCount += 1;
        unrecoveredDesyncs += 1;
        if (lastDesyncReqTick !== hTick) {
          lastDesyncReqTick = hTick;
          sendJson([MSG_C_DESYNC, hTick]);
        }
      } else {
        unrecoveredDesyncs = 0;
      }
    }
  };

  const snapshotPositions = (w: World): Array<{ id: number; x: number; z: number }> =>
    w.fighters.map((f) => ({ id: f.id, x: f.x, z: f.z }));

  const rebuildPredictedWorld = (callbacks?: NetStepCallbacks): void => {
    if (!confirmedWorld || !predictedWorld) return;
    const beforePos = callbacks?.onReconcilePositions ? snapshotPositions(predictedWorld) : null;

    let startTick = confirmedWorld.tick;
    for (const u of unackedLocalCmds) {
      if (u.tick < startTick && confirmedSnapshots.has(u.tick)) {
        startTick = u.tick;
      }
    }

    const baseSnap = confirmedSnapshots.get(startTick);
    predictedWorld = baseSnap ? restoreWorld(baseSnap) : restoreWorld(snapshotWorld(confirmedWorld));
    const targetEndTick = Math.max(confirmedWorld.tick, highestPredictedTick);

    for (let t = startTick; t < targetEndTick; t += 1) {
      const cmds: Command[] = [...(confirmedCmdsByTick.get(t) ?? [])];
      for (const u of unackedLocalCmds) {
        if (u.tick === t) {
          addUniqueCmd(cmds, u.cmd);
        }
      }
      const sorted = sortCommandsCanonical(cmds);
      const evs = step(predictedWorld, sorted);
      callbacks?.onPredictedEvents?.(evs, predictedWorld, true);
    }

    if (beforePos && callbacks?.onReconcilePositions) {
      callbacks.onReconcilePositions(beforePos, predictedWorld);
    }
  };

  const advanceConfirmedTick = (tick: number, callbacks?: NetStepCallbacks, isReplay = false): void => {
    if (!confirmedWorld) return;
    const cmds = sortCommandsCanonical(confirmedCmdsByTick.get(tick) ?? []);
    const events = step(confirmedWorld, cmds);
    const nextTick = tick + 1;
    confirmedSnapshots.set(nextTick, snapshotWorld(confirmedWorld));
    confirmedHashes.set(nextTick, hashWorld(confirmedWorld));
    callbacks?.onConfirmedStep?.(tick, events, confirmedWorld, isReplay);
  };

  const pruneExpiredUnacked = (): void => {
    if (!confirmedWorld) return;
    const minValidTick = confirmedWorld.tick;
    for (let i = unackedLocalCmds.length - 1; i >= 0; i -= 1) {
      if (unackedLocalCmds[i]!.tick < minValidTick) {
        unackedLocalCmds.splice(i, 1);
      }
    }
  };

  const drainContiguousBatches = (callbacks?: NetStepCallbacks): boolean => {
    if (!confirmedWorld) return false;
    let changed = false;
    while (true) {
      let matchingStart: number | null = null;
      for (const startTick of futureBatches.keys()) {
        if (startTick <= expectedNextConfirmedTick) {
          if (matchingStart === null || startTick < matchingStart) {
            matchingStart = startTick;
          }
        }
      }
      if (matchingStart === null) break;
      const batch = futureBatches.get(matchingStart)!;
      futureBatches.delete(matchingStart);

      if (batch.uptoTick < expectedNextConfirmedTick) {
        continue;
      }

      for (const [t, list] of batch.cmdsByTick.entries()) {
        const dst = confirmedCmdsByTick.get(t) ?? [];
        for (const cmd of list) {
          addUniqueCmd(dst, cmd);
        }
        confirmedCmdsByTick.set(t, sortCommandsCanonical(dst));
      }

      for (let t = expectedNextConfirmedTick; t <= batch.uptoTick; t += 1) {
        advanceConfirmedTick(t, callbacks, false);
      }
      expectedNextConfirmedTick = batch.uptoTick + 1;
      changed = true;
    }

    if (changed) {
      pruneExpiredUnacked();
      verifyServerHashesUpTo(expectedNextConfirmedTick);
      pruneHistory(expectedNextConfirmedTick);
      if (confirmedWorld.phase === 'matchEnd') {
        stage = 'ended';
      }
    }
    return changed;
  };

  const handleServerMessage = (raw: string): void => {
    if (disposed) return;
    const nowMs = clock.now();
    let msg: unknown;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!Array.isArray(msg) || msg.length === 0) return;
    const msgType = msg[0];
    recordBytes(raw.length, msgType === MSG_S_SNAP, nowMs);
    if (msgType !== MSG_S_SNAP) bytesInNormal += raw.length;

    if (msgType === MSG_S_WELCOME) {
      const playerId = Number(msg[1]);
      const teamId = (Number(msg[2]) === 1 ? 1 : 0) as 0 | 1;
      isHost = Boolean(msg[4]);
      localFighterId = playerId;
      if (stage === 'connecting') {
        stage = 'waiting';
      }
      welcomeCb?.({ playerId, teamId, isHost });
      return;
    }

    if (msgType === MSG_S_ROOM_INFO) {
      const info = msg[1] as RoomInfoPayload;
      roomInfo = info;
      isHost = info.isHost;
      roomInfoCb?.(info);
      return;
    }

    if (msgType === MSG_S_ERROR) {
      stage = 'error';
      errorMessage = String(msg[2] ?? msg[1] ?? 'Network error');
      errorCb?.(errorMessage);
      return;
    }

    if (msgType === MSG_S_MATCH_START) {
      const payload = msg[1] as MatchStartPayload;
      // Server owns the game speed: set before anchoring the clock so tick length matches the server's.
      setGameSpeed(payload.gameSpeed ?? 1);
      const cfg = decompressConfigOverrides(payload.config);
      matchConfig = cfg;
      roster = payload.fighters;
      localFighterId = payload.localFighterId;

      const world = createWorld({
        seed: payload.seed,
        config: cfg,
        fighters: payload.fighters.map((f) => ({
          id: f.id,
          teamId: f.teamId,
          name: f.name,
          characterId: f.characterId,
          ...(f.tier !== undefined ? { tier: f.tier } : {}),
          ...(f.x !== undefined ? { x: f.x } : {}),
          ...(f.z !== undefined ? { z: f.z } : {}),
          ...(f.facing !== undefined ? { facing: f.facing } : {}),
        })) as [FighterInit, FighterInit, ...FighterInit[]],
      });

      confirmedWorld = world;
      predictedWorld = restoreWorld(snapshotWorld(world));
      expectedNextConfirmedTick = 0;
      highestPredictedTick = payload.currentTick;
      confirmedSnapshots.clear();
      confirmedCmdsByTick.clear();
      confirmedHashes.clear();
      pendingServerHashes.clear();
      futureBatches.clear();
      unackedLocalCmds.length = 0;

      confirmedSnapshots.set(0, snapshotWorld(world));
      confirmedHashes.set(0, hashWorld(world));

      clockSync.anchorAt(payload.currentTick, nowMs);
      gateWaiting = payload.gate === 1;
      stage = 'playing';

      startInfo = {
        seed: payload.seed,
        localFighterId,
        config: cfg,
        fighters: payload.fighters,
        initialWorld: restoreWorld(snapshotWorld(world)),
      };
      matchStartCb?.(startInfo);
      return;
    }

    if (msgType === MSG_S_GO) {
      if (gateWaiting) {
        gateWaiting = false;
        // The server clock starts at tick 0 right now: re-anchor the clock estimate on the one-way latency.
        clockSync.anchorStart(nowMs);
        goCb?.();
      }
      return;
    }

    if (msgType === MSG_S_PONG) {
      const sentMs = Number(msg[1]);
      const srvTick = Number(msg[2]);
      const srvSubTickMs = Number(msg[3] ?? 0);
      // While the server clock is held (load gate) only the RTT is meaningful.
      clockSync.addPong(nowMs, sentMs, srvTick, srvSubTickMs, !gateWaiting);
      filteredRttMs = clockSync.rttMs;
      return;
    }

    if (!confirmedWorld || !predictedWorld || !matchConfig) {
      return;
    }

    if (msgType === MSG_S_CMDS) {
      const fromTick = Number(msg[1]);
      const uptoTick = Number(msg[2]);
      const rawEntries = Array.isArray(msg[3]) ? msg[3] : [];
      const ackSeq = Number(msg[4] ?? 0);

      if (ackSeq > 0) {
        for (const u of unackedLocalCmds) {
          if (u.seq <= ackSeq) u.acked = true;
        }
      }

      const cmdsByTick = new Map<number, Command[]>();
      for (const entry of rawEntries) {
        if (!Array.isArray(entry) || entry.length < 2) continue;
        const cmdTick = Number(entry[0]);
        const decoded = decodeCommand(entry.slice(1));
        if (!decoded) continue;
        const arr = cmdsByTick.get(cmdTick) ?? [];
        addUniqueCmd(arr, decoded);
        cmdsByTick.set(cmdTick, arr);
      }

      if (uptoTick < expectedNextConfirmedTick) {
        return;
      }

      if (fromTick > expectedNextConfirmedTick) {
        futureBatches.set(fromTick, { fromTick, uptoTick, cmdsByTick });
        const gap = fromTick - expectedNextConfirmedTick;
        if (gap > HISTORY_BUFFER_TICKS - 30) {
          if (lastDesyncReqTick !== expectedNextConfirmedTick) {
            lastDesyncReqTick = expectedNextConfirmedTick;
            sendJson([MSG_C_DESYNC, expectedNextConfirmedTick], nowMs);
          }
        } else if (nowMs - lastResendReqMs >= Math.max(45, filteredRttMs * 0.75)) {
          lastResendReqMs = nowMs;
          sendJson([MSG_C_RESEND, expectedNextConfirmedTick, fromTick - 1], nowMs);
        }
        return;
      }

      futureBatches.set(fromTick, { fromTick, uptoTick, cmdsByTick });
      if (drainContiguousBatches(activeCallbacks)) {
        rebuildPredictedWorld(activeCallbacks);
      }
      return;
    }

    if (msgType === MSG_S_AMEND) {
      const amendTick = Number(msg[1]);
      const wireCmd = msg[2] as WireCmd;
      const ackActor = msg[3] !== undefined ? Number(msg[3]) : undefined;
      const ackSeq = msg[4] !== undefined ? Number(msg[4]) : undefined;

      if (ackActor === localFighterId && ackSeq !== undefined) {
        for (const u of unackedLocalCmds) {
          if (u.seq <= ackSeq) u.acked = true;
        }
      }

      const decoded = decodeCommand(wireCmd);
      if (!decoded) return;

      const curConfirmedTick = confirmedWorld.tick;
      const existing = confirmedCmdsByTick.get(amendTick) ?? [];
      const hadAlready = existing.some((c) => sameCommand(c, decoded));
      if (!hadAlready) {
        existing.push(decoded);
        confirmedCmdsByTick.set(amendTick, sortCommandsCanonical(existing));
      }

      if (amendTick < curConfirmedTick) {
        const snap = confirmedSnapshots.get(amendTick);
        if (!snap) {
          if (lastDesyncReqTick !== amendTick) {
            lastDesyncReqTick = amendTick;
            sendJson([MSG_C_DESYNC, amendTick], nowMs);
          }
          return;
        }
        if (!hadAlready) {
          confirmedWorld = restoreWorld(snap);
          activeCallbacks?.onConfirmedRollbackStart?.(amendTick);
          for (let t = amendTick; t < curConfirmedTick; t += 1) {
            advanceConfirmedTick(t, activeCallbacks, true);
          }
          rollbackTimestamps.push(nowMs);
          rollbackTotal += 1;
          const resimSpan = Math.max(1, Math.max(curConfirmedTick, predictedWorld.tick) - amendTick);
          if (resimSpan > maxResimTicks) {
            maxResimTicks = resimSpan;
          }
          verifyServerHashesUpTo(curConfirmedTick);
          rebuildPredictedWorld(activeCallbacks);
        }
      } else {
        if (amendTick < predictedWorld.tick) {
          rollbackTimestamps.push(nowMs);
          rollbackTotal += 1;
          const resimSpan = Math.max(1, predictedWorld.tick - amendTick);
          if (resimSpan > maxResimTicks) {
            maxResimTicks = resimSpan;
          }
          rebuildPredictedWorld(activeCallbacks);
        }
      }
      return;
    }

    if (msgType === MSG_S_HASH) {
      const hTick = Number(msg[1]);
      const srvHash = Number(msg[2]) >>> 0;
      pendingServerHashes.set(hTick, srvHash);
      verifyServerHashesUpTo(confirmedWorld.tick);
      return;
    }

    if (msgType === MSG_S_SNAP) {
      const compactSnap = msg[1] as CompactWorldSnapshot;
      const snap = decompressSnapshot(compactSnap, matchConfig, roster);
      const snapWorld = restoreWorld(snap);
      const snapHash = hashWorld(snapWorld);

      const localHashAtSnap = confirmedHashes.get(snap.tick);
      if (localHashAtSnap === snapHash && confirmedWorld.tick >= snap.tick) {
        unrecoveredDesyncs = 0;
        return;
      }

      confirmedWorld = snapWorld;
      expectedNextConfirmedTick = snap.tick;

      for (const k of confirmedSnapshots.keys()) {
        if (k < snap.tick) confirmedSnapshots.delete(k);
      }
      for (const k of confirmedHashes.keys()) {
        if (k < snap.tick) confirmedHashes.delete(k);
      }
      for (const k of confirmedCmdsByTick.keys()) {
        if (k < snap.tick) confirmedCmdsByTick.delete(k);
      }
      for (const k of futureBatches.keys()) {
        if (futureBatches.get(k)!.uptoTick < snap.tick) {
          futureBatches.delete(k);
        }
      }

      confirmedSnapshots.set(snap.tick, snapshotWorld(confirmedWorld));
      confirmedHashes.set(snap.tick, snapHash);
      unrecoveredDesyncs = 0;
      activeCallbacks?.onSnapshotApplied?.(confirmedWorld);
      drainContiguousBatches(activeCallbacks);

      if (highestPredictedTick < confirmedWorld.tick) {
        highestPredictedTick = confirmedWorld.tick;
      }
      rebuildPredictedWorld(activeCallbacks);
      if (confirmedWorld.phase === 'matchEnd') {
        stage = 'ended';
      }
    }
  };

  conn.onMessage(handleServerMessage);
  conn.onClose(() => {
    if (!disposed && stage !== 'ended' && stage !== 'error') {
      stage = 'error';
      errorMessage = 'Connection closed';
      errorCb?.(errorMessage);
    }
  });

  // Immediately send JOIN (legacy direct join). `join === null`: the lobby layer owns the seat.
  if (join) sendJson([
    MSG_C_JOIN,
    join.roomId,
    join.team,
    join.size,
    join.name,
    join.noCountdown ? 1 : 0,
    join.rounds ?? 3,
    join.configOverrides ? compressConfigOverrides(resolveConfig(join.configOverrides)) : undefined,
  ]);

  const sendPing = (nowMs: number): void => {
    lastPingSentMs = nowMs;
    initialPingsSent += 1;
    sendJson([MSG_C_PING, nowMs], nowMs);
  };

  const maybeResendUnacked = (nowMs: number): void => {
    if (!confirmedWorld) return;
    const retryWaitMs = Math.max(85, filteredRttMs * 0.85 + 25);
    for (const u of unackedLocalCmds) {
      if (
        !u.acked &&
        u.retries < 2 &&
        nowMs - u.lastSentMs >= retryWaitMs &&
        confirmedWorld.tick <= u.tick + MAX_ROLLBACK_TICKS
      ) {
        u.retries += 1;
        u.lastSentMs = nowMs;
        sendJson([MSG_C_CMD, u.tick, u.seq, encodeCommand(u.cmd)], nowMs);
      }
    }
  };

  const tickSync = (nowMs: number = clock.now()): void => {
    if (disposed) return;
    const pingInterval = initialPingsSent < 3 ? 80 : 500;
    if (nowMs - lastPingSentMs >= pingInterval) {
      sendPing(nowMs);
    }
    maybeResendUnacked(nowMs);
  };

  const queueLocalCommands = (cmds: readonly Command[], targetTick?: number): void => {
    if (!predictedWorld || cmds.length === 0) return;
    const nowMs = clock.now();
    const tick = targetTick ?? predictedWorld.tick;
    for (const rawCmd of cmds) {
      const cmd = normalizeCommand(rawCmd);
      const seq = nextCmdSeq;
      nextCmdSeq += 1;
      unackedLocalCmds.push({ tick, seq, cmd, lastSentMs: nowMs, retries: 0, acked: false });
      sendJson([MSG_C_CMD, tick, seq, encodeCommand(cmd)], nowMs);
    }
  };

  return {
    get stage(): NetClientStage {
      return stage;
    },
    get isHost(): boolean {
      return isHost;
    },
    get localFighterId(): number {
      return localFighterId;
    },
    get roomInfo(): RoomInfoPayload | null {
      return roomInfo;
    },
    get startInfo(): NetStartInfo | null {
      return startInfo;
    },
    get errorMessage(): string | null {
      return errorMessage;
    },
    get confirmedWorld(): World | null {
      return confirmedWorld;
    },
    get predictedWorld(): World | null {
      return predictedWorld;
    },
    onWelcome(fn): void {
      welcomeCb = fn;
    },
    onRoomInfo(fn): void {
      roomInfoCb = fn;
    },
    onMatchStart(fn): void {
      matchStartCb = fn;
      if (startInfo) fn(startInfo);
    },
    onError(fn): void {
      errorCb = fn;
      if (errorMessage) fn(errorMessage);
    },
    requestStartBots(): void {
      sendJson([MSG_C_START_BOTS]);
    },
    markLoaded(): void {
      sendJson([MSG_C_LOADED]);
    },
    isWaitingForPeers(): boolean {
      return gateWaiting;
    },
    onGo(fn): void {
      goCb = fn;
    },
    setCallbacks(callbacks: NetStepCallbacks): void {
      activeCallbacks = callbacks;
    },
    tickSync,
    stepPrediction(
      nowMs: number,
      callbacks?: NetStepCallbacks,
      maxSteps: number = 3
    ): { stepsRun: number; reconciled: boolean } {
      activeCallbacks = callbacks;
      tickSync(nowMs);
      if (!confirmedWorld || !predictedWorld || stage === 'error' || gateWaiting) {
        return { stepsRun: 0, reconciled: false };
      }
      if (confirmedWorld.phase === 'matchEnd' && predictedWorld.phase === 'matchEnd') {
        return { stepsRun: 0, reconciled: false };
      }

      const desiredTick = Math.min(
        confirmedWorld.tick + 32,
        Math.max(confirmedWorld.tick, Math.round(clockSync.targetTick(nowMs)))
      );

      if (predictedWorld.tick < confirmedWorld.tick) {
        highestPredictedTick = confirmedWorld.tick;
        rebuildPredictedWorld(callbacks);
      }

      const budget = clockSync.hasSync
        ? pacer.plan(nowMs, predictedWorld.tick, desiredTick, maxSteps)
        : 0;
      let stepsRun = 0;
      while (stepsRun < budget) {
        callbacks?.onBeforePredictedStep?.(predictedWorld);
        const curTick = predictedWorld.tick;
        const produced = callbacks?.produceLocalCommands?.(predictedWorld) ?? [];
        if (produced.length > 0) {
          queueLocalCommands(produced, curTick);
        }

        const cmds: Command[] = [...(confirmedCmdsByTick.get(curTick) ?? [])];
        for (const u of unackedLocalCmds) {
          if (u.tick === curTick) {
            addUniqueCmd(cmds, u.cmd);
          }
        }
        const sorted = sortCommandsCanonical(cmds);
        const events = step(predictedWorld, sorted);
        highestPredictedTick = Math.max(highestPredictedTick, predictedWorld.tick);
        callbacks?.onPredictedEvents?.(events, predictedWorld, false);
        stepsRun += 1;
      }

      return { stepsRun, reconciled: false };
    },
    queueLocalCommands,
    getDebugStats(nowMs: number = clock.now()): NetDebugStats {
      const rbCutoff = nowMs - 1000;
      while (rollbackTimestamps.length > 0 && rollbackTimestamps[0]! < rbCutoff) {
        rollbackTimestamps.shift();
      }
      while (normalByteEvents.length > 0 && normalByteEvents[0]!.t < rbCutoff) {
        normalByteEvents.shift();
      }
      while (totalByteEvents.length > 0 && totalByteEvents[0]!.t < rbCutoff) {
        totalByteEvents.shift();
      }

      let normalBytes = 0;
      for (const b of normalByteEvents) normalBytes += b.bytes;
      let totalBytes = 0;
      for (const b of totalByteEvents) totalBytes += b.bytes;

      const serverEst = computeServerTickEstimate(nowMs);
      const predictedTick = predictedWorld?.tick ?? 0;

      return {
        stage,
        rttMs: Math.round(filteredRttMs),
        tickOffset: Math.round((predictedTick - serverEst) * 10) / 10,
        rollbacksPerSec: rollbackTimestamps.length,
        maxResimTicks,
        desyncCount,
        unrecoveredDesyncs,
        kbps: Math.round((normalBytes / 1024) * 100) / 100,
        totalKbps: Math.round((totalBytes / 1024) * 100) / 100,
        rollbackTotal,
        bytesInNormal,
        bytesOutTotal,
        confirmedTick: confirmedWorld?.tick ?? 0,
        predictedTick,
        serverTickEst: Math.round(serverEst * 10) / 10,
      };
    },
    getConfirmedHash(tick: number): number | undefined {
      return confirmedHashes.get(tick);
    },
    dispose(): void {
      disposed = true;
      conn.close();
    },
  };
}
