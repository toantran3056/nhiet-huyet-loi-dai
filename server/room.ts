import { createAiController, type AiController } from '../src/game/ai';
import { runAiBatch } from '../src/game/aiBatch';
import { DEFAULT_CHARACTER_ID } from '../src/sim/characters';
import { NET_PERF, perfNow, perfStats } from './perf';
import type { AiDifficulty } from '../src/game/flow';
import type { TamLoSubSkillId } from '../src/sim/types';
import { formatTeamBotDisplayName } from '../src/i18n';
import {
  BATCH_INTERVAL_TICKS,
  BOT_FILL_WAIT_MS,
  HASH_INTERVAL_TICKS,
  HISTORY_BUFFER_TICKS,
  LOAD_GATE_WAIT_MS,
  MAX_COMMANDS_PER_SECOND,
  MAX_ROLLBACK_TICKS,
  MSG_C_CMD,
  MSG_C_DESYNC,
  MSG_C_LOADED,
  MSG_C_PING,
  MSG_C_RESEND,
  MSG_C_START_BOTS,
  MSG_S_AMEND,
  MSG_S_CMDS,
  MSG_S_ERROR,
  MSG_S_GO,
  MSG_S_HASH,
  MSG_S_MATCH_START,
  MSG_S_PONG,
  MSG_S_ROOM_INFO,
  MSG_S_SNAP,
  MSG_S_WELCOME,
  SNAPSHOT_INTERVAL_TICKS,
  compressConfigOverrides,
  compressSnapshot,
  decodeCommand,
  encodeCommand,
  normalizeCommand,
  sameCommand,
  sortCommandsCanonical,
  uniqueCommands,
  type MatchStartPayload,
  type RoomInfoPayload,
  type WireFighterInit,
} from '../src/net/protocol';
import { SYSTEM_CLOCK, type NetClock, type NetConnection } from '../src/net/transport';
import { getGameSpeed, getTickMs, TLC_TEAM_SIZE, WARMUP_TICKS, resolveConfig } from '../src/sim/config';
import type { Command, FighterInit, FighterTier, MatchPhase, SimConfig, TeamId, World } from '../src/sim/types';
import {
  createWorld,
  hashWorld,
  restoreWorld,
  snapshotWorld,
  step,
  type WorldSnapshot,
} from '../src/sim/world';

export type RoomStage = 'waiting' | 'playing' | 'ended';

export interface RoomClientJoinRequest {
  readonly team: 0 | 1;
  readonly name: string;
  readonly noCountdown?: boolean;
  readonly rounds?: number;
  readonly configOverrides?: Partial<SimConfig>;
}

export interface GameRosterEntry {
  readonly id?: number;
  readonly teamId: TeamId;
  readonly name: string;
  /** null = human (seated later via `seatClient`). */
  readonly bot: AiDifficulty | null;
  /** Character id (defaults to Thương Khách). */
  readonly characterId?: string;
  /** 70 Tam Lộ: 2 chosen sub-skills. */
  readonly subSkills?: readonly [TamLoSubSkillId, TamLoSubSkillId];
  /** Fighter tier for Thế Lực Chiến scoring & buffs (defaults to 'human'). */
  readonly tier?: FighterTier;
  readonly x?: number;
  readonly z?: number;
  readonly facing?: number;
}

export interface CreateGameRoomOptions {
  readonly roomId: string;
  /**
   * Lobby mode (9c): fixed compact roster (fighter id = index). No auto slot assignment,
   * no bot-fill timer; the lobby seats humans and calls `startNow`.
   */
  readonly roster?: readonly GameRosterEntry[];
  readonly size: number;
  readonly seed?: number;
  readonly rounds?: number;
  readonly countdownTicks?: number;
  /**
   * Load handshake (9d): after `startNow` the server clock (and therefore the countdown) is held until every
   * connected human sent MSG_C_LOADED, or `loadWaitMs` passed. Off by default (headless sims / tests).
   */
  readonly loadGate?: boolean;
  readonly loadWaitMs?: number;
  readonly fillWaitMs?: number;
  readonly defaultBotDifficulty?: AiDifficulty;
  readonly configOverrides?: Partial<SimConfig>;
  readonly clock?: NetClock;
  /** Keep every authoritative tick command list (tests / net-sim replay verification). */
  readonly keepCommandLog?: boolean;
}

export interface RoomStats {
  readonly stage: RoomStage;
  readonly tick: number;
  readonly rollbackCount: number;
  readonly maxResimTicks: number;
  readonly lateOverWindowCount: number;
  readonly rejectedActorCount: number;
  readonly rateLimitedCount: number;
  readonly resendCount: number;
  readonly desyncHealCount: number;
  readonly humanCount: number;
  readonly connectedCount: number;
}

interface RoomClient {
  conn: NetConnection;
  readonly fighterId: number;
  readonly teamId: TeamId;
  readonly name: string;
  isHost: boolean;
  connected: boolean;
  highestSeenSeq: number;
  lastAckedSeq: number;
  lastAppliedTick: number;
  tokens: number;
  lastTokenUpdateMs: number;
}

interface SlotMeta {
  readonly id: number;
  readonly teamId: TeamId;
  readonly slotInTeam: number;
  client: RoomClient | null;
  botDifficulty: AiDifficulty | null;
  name: string;
  characterId: string;
  subSkills?: readonly [TamLoSubSkillId, TamLoSubSkillId];
  tier: FighterTier;
  x?: number;
  z?: number;
  facing?: number;
}

export interface GameRoom {
  readonly roomId: string;
  readonly size: number;
  readonly stage: RoomStage;
  readonly world: World | null;
  addClient(conn: NetConnection, req: RoomClientJoinRequest): boolean;
  /** Lobby mode: seat a human on a roster slot (fighter id). */
  seatClient(conn: NetConnection, fighterId: number, name: string): boolean;
  /** Lobby mode: start the match immediately. */
  startNow(nowMs?: number): void;
  /** The human's connection dropped: the fighter keeps standing but receives no commands. */
  detachClient(fighterId: number): void;
  /** A returning human gets MATCH_START + a fresh snapshot and continues. */
  rejoinClient(fighterId: number, conn: NetConnection): boolean;
  update(nowMs?: number): void;
  getNextWakeDelayMs(nowMs?: number): number;
  getClientCount(): number;
  getStats(): RoomStats;
  getWorldHash(): number | null;
  getHashAt(tick: number): number | undefined;
  getCommandLog(): ReadonlyMap<number, readonly Command[]>;
  getMatchConfig(): SimConfig | null;
  dispose(): void;
}

function sanitizePlayerName(raw: string, fallback: string): string {
  const cleaned = raw.replace(/[\r\n\t<>]/g, '').trim().slice(0, 24);
  return cleaned.length > 0 ? cleaned : fallback;
}

/**
 * Authoritative room state machine + 60Hz drift-compensating simulation loop.
 * Decoupled from `ws` via `NetConnection` and `NetClock` so real WebSocket servers,
 * unit tests, and `tools/net-sim.mjs` execute identical server logic.
 */
/** Ticks cost ~0.25ms, so a stalled host catches up fully; only a much longer stall slips the clock. */
const MAX_CATCHUP_TICKS = 90;
/** Snapshots are only read inside the rollback window (and at its end): keep a few more, not the whole history. */
const SNAPSHOT_KEEP_TICKS = MAX_ROLLBACK_TICKS * 2;
/** Empty command batches are skipped; one light batch per interval keeps clients' clocks/acks alive. */
const HEARTBEAT_MS = 250;

export function createGameRoom(opts: CreateGameRoomOptions): GameRoom {
  const isTlcRoom = opts.configOverrides?.mode === 'theLucChien';
  const maxTeamSize = isTlcRoom ? TLC_TEAM_SIZE : 5;
  const size = Math.max(1, Math.min(maxTeamSize, Math.floor(opts.size)));
  const clock = opts.clock ?? SYSTEM_CLOCK;
  const fillWaitMs = opts.fillWaitMs ?? BOT_FILL_WAIT_MS;
  const defaultBotDiff: AiDifficulty = opts.defaultBotDifficulty ?? 'normal';
  const seed = opts.seed ?? 7;

  let stage: RoomStage = 'waiting';
  let countdownTicks = opts.countdownTicks ?? 180;
  let rounds = opts.rounds ?? 3;
  let extraOverrides: Partial<SimConfig> | undefined = opts.configOverrides;

  const rosterMode = opts.roster !== undefined;
  const slots: SlotMeta[] = [];
  if (opts.roster) {
    const rank = [0, 0];
    opts.roster.forEach((entry, i) => {
      rank[entry.teamId] = (rank[entry.teamId] ?? 0) + 1;
      const tier: FighterTier = entry.tier ?? 'human';
      slots.push({
        id: entry.id ?? i,
        teamId: entry.teamId,
        slotInTeam: rank[entry.teamId] ?? 1,
        client: null,
        botDifficulty: entry.bot,
        name: entry.name,
        characterId: entry.characterId ?? DEFAULT_CHARACTER_ID,
        ...(entry.subSkills ? { subSkills: entry.subSkills } : {}),
        tier,
        x: entry.x,
        z: entry.z,
        facing: entry.facing,
      });
    });
  }
  for (let i = 0; i < (rosterMode ? 0 : size); i += 1) {
    slots.push({
      id: i,
      teamId: 0,
      slotInTeam: i + 1,
      client: null,
      botDifficulty: null,
      name: formatTeamBotDisplayName(defaultBotDiff, i + 1, 0),
      characterId: DEFAULT_CHARACTER_ID,
      tier: 'human',
    });
  }
  for (let j = 0; j < (rosterMode ? 0 : size); j += 1) {
    slots.push({
      id: size + j,
      teamId: 1,
      slotInTeam: j + 1,
      client: null,
      botDifficulty: null,
      name: formatTeamBotDisplayName(defaultBotDiff, j + 1, 1),
      characterId: DEFAULT_CHARACTER_ID,
      tier: 'human',
    });
  }

  const findSlot = (fighterId: number): SlotMeta | undefined => {
    const direct = slots[fighterId];
    if (direct !== undefined && direct.id === fighterId) return direct;
    return slots.find((s) => s.id === fighterId);
  };

  const clients: RoomClient[] = [];
  let fillDeadlineMs: number | null = null;
  const loadWaitMs = opts.loadWaitMs ?? LOAD_GATE_WAIT_MS;
  let gateDeadlineMs: number | null = null;
  let hadLoadGate = false;
  const loadedFighters = new Set<number>();
  let lastRoomBroadcastSec = -1;

  // Match simulation state
  let world: World | null = null;
  let matchConfig: SimConfig | null = null;
  let aiControllers: AiController[] = [];
  const replacementAis = new Map<number, AiController>();
  let matchStartMs = 0;
  let nextTickMs = 0;
  let ticksRun = 0;
  let lastBatchSentTick = -1;
  let postMatchWallTicks = 0;
  let matchEndFlushed = false;
  let finalReportSent = false;
  let matchRoster: WireFighterInit[] = [];

  const snapshots = new Map<number, WorldSnapshot>();
  const tickCmds = new Map<number, Command[]>();
  /** Oldest tick with a late command that the world does not contain yet (see settleRollback). */
  let rollbackFromTick: number | null = null;
  const queuedFutureCmds = new Map<number, Command[]>();
  const commandLog = new Map<number, Command[]>();

  // Telemetry stats
  let rollbackCount = 0;
  let maxResimTicks = 0;
  let lateOverWindowCount = 0;
  let rejectedActorCount = 0;
  let rateLimitedCount = 0;
  let resendCount = 0;
  let desyncHealCount = 0;

  const sendToClient = (c: RoomClient, payload: unknown): void => {
    if (!c.connected) return;
    c.conn.send(JSON.stringify(payload));
  };

  const broadcast = (payload: unknown): void => {
    const raw = JSON.stringify(payload);
    for (const c of clients) {
      if (c.connected) {
        c.conn.send(raw);
      }
    }
  };

  const buildRosterInit = (): WireFighterInit[] =>
    slots.map((s) => ({
      id: s.id,
      teamId: s.teamId,
      name: s.client ? s.client.name : formatTeamBotDisplayName(s.botDifficulty ?? defaultBotDiff, s.slotInTeam, s.teamId),
      isBot: s.client === null,
      characterId: s.characterId,
    }));

  const broadcastRoomInfo = (nowMs: number): void => {
    if (stage !== 'waiting') return;
    const secondsLeft =
      fillDeadlineMs !== null ? Math.max(0, Math.ceil((fillDeadlineMs - nowMs) / 1000)) : 0;
    const roster = buildRosterInit();
    const humanCount = slots.filter((s) => s.client !== null).length;
    for (const c of clients) {
      if (!c.connected) continue;
      const info: RoomInfoPayload = {
        roomId: opts.roomId,
        size,
        humanCount,
        totalSlots: slots.length,
        secondsLeft,
        isHost: c.isHost,
        fighters: roster,
      };
      sendToClient(c, [MSG_S_ROOM_INFO, info]);
    }
  };

  const buildCmdEntries = (fromTick: number, uptoTick: number): Array<[number, ...ReturnType<typeof encodeCommand>]> => {
    const entries: Array<[number, ...ReturnType<typeof encodeCommand>]> = [];
    for (let t = fromTick; t <= uptoTick; t += 1) {
      const list = tickCmds.get(t);
      if (!list || list.length === 0) continue;
      for (const cmd of list) {
        entries.push([t, ...encodeCommand(cmd)]);
      }
    }
    return entries;
  };

  const sentAckKey = new WeakMap<RoomClient, string>();
  let lastBatchSentMs = -1e9;
  const flushBatchUpTo = (uptoTick: number, force = true): void => {
    if (uptoTick <= lastBatchSentTick) return;
    const fromTick = lastBatchSentTick + 1;
    const entries = buildCmdEntries(fromTick, uptoTick);
    const nowMs = clock.now();
    if (!force && entries.length === 0 && nowMs - lastBatchSentMs < HEARTBEAT_MS) {
      let ackChanged = false;
      for (const c of clients) {
        if (c.connected && sentAckKey.get(c) !== c.lastAckedSeq + ':' + c.lastAppliedTick) ackChanged = true;
      }
      if (!ackChanged) return;
    }
    const head = '[' + MSG_S_CMDS + ',' + fromTick + ',' + uptoTick + ',' + JSON.stringify(entries) + ',';
    for (const c of clients) {
      if (!c.connected) continue;
      sentAckKey.set(c, c.lastAckedSeq + ':' + c.lastAppliedTick);
      c.conn.send(head + c.lastAckedSeq + ',' + c.lastAppliedTick + ']');
    }
    lastBatchSentMs = nowMs;
    lastBatchSentTick = uptoTick;
  };

  const isTlcMatch = (): boolean => matchConfig?.mode === 'theLucChien';

  const gateIsComplete = (): boolean => {
    const connected = clients.filter((c) => c.connected);
    if (connected.length === 0) return true;
    if (isTlcMatch()) {
      return connected.some((c) => loadedFighters.has(c.fighterId));
    }
    return connected.every((c) => loadedFighters.has(c.fighterId));
  };

  /** Starts the server clock: the countdown begins now for everyone (late loaders catch up via the snapshot path). */
  const openLoadGate = (nowMs: number): void => {
    if (gateDeadlineMs === null) return;
    gateDeadlineMs = null;
    matchStartMs = nowMs;
    ticksRun = 0;
    nextTickMs = nowMs + getTickMs();
    for (const c of clients) sendToClient(c, [MSG_S_GO]);
  };

  const checkLoadGate = (nowMs: number): void => {
    if (gateDeadlineMs !== null && stage === 'playing' && gateIsComplete()) openLoadGate(nowMs);
  };

  const startMatch = (nowMs: number): void => {
    if (stage !== 'waiting') return;
    fillDeadlineMs = null;

    const roster: WireFighterInit[] = [];
    const fighterInits: FighterInit[] = [];
    aiControllers = [];
    replacementAis.clear();

    for (const s of slots) {
      if (s.client === null) {
        const diff = s.botDifficulty ?? defaultBotDiff;
        s.botDifficulty = diff;
        if (!rosterMode) {
          s.name = formatTeamBotDisplayName(diff, s.slotInTeam, s.teamId);
          s.tier = diff;
        }
        aiControllers.push(createAiController(diff, seed + s.id * 977, s.id));
      } else {
        s.botDifficulty = null;
        s.name = s.client.name;
        s.tier = 'human';
      }
      roster.push({
        id: s.id,
        teamId: s.teamId,
        name: s.name,
        isBot: s.client === null,
        characterId: s.characterId,
        ...(s.subSkills ? { subSkills: s.subSkills } : {}),
        ...(s.tier !== 'human' ? { tier: s.tier } : {}),
        ...(s.x !== undefined ? { x: s.x } : {}),
        ...(s.z !== undefined ? { z: s.z } : {}),
        ...(s.facing !== undefined ? { facing: s.facing } : {}),
      });
      fighterInits.push({
        id: s.id,
        teamId: s.teamId,
        name: s.name,
        characterId: s.characterId,
        ...(s.subSkills ? { subSkills: s.subSkills } : {}),
        tier: s.tier,
        ...(s.x !== undefined ? { x: s.x } : {}),
        ...(s.z !== undefined ? { z: s.z } : {}),
        ...(s.facing !== undefined ? { facing: s.facing } : {}),
      });
    }

    matchRoster = roster;
    const isTlc = extraOverrides?.mode === 'theLucChien';
    const isTamLo = extraOverrides?.mode === 'tamLo';
    matchConfig = resolveConfig({
      ...extraOverrides,
      rounds: (isTlc || isTamLo ? 1 : rounds) as 1 | 3 | 5,
      // Pre-round phase is the 5s warm-up (replaces the old countdown) in Lôi đài; TLC uses tlcWaitTicks.
      countdownTicks: 0,
      warmupTicks: isTlc || isTamLo ? 0 : countdownTicks > 0 ? WARMUP_TICKS : 0,
    });

    world = createWorld({
      seed,
      config: matchConfig,
      fighters: fighterInits as [FighterInit, FighterInit, ...FighterInit[]],
    });

    snapshots.clear();
    rollbackFromTick = null;
    tickCmds.clear();
    queuedFutureCmds.clear();

    snapshots.set(0, snapshotWorld(world));

    matchStartMs = nowMs;
    ticksRun = 0;
    nextTickMs = matchStartMs + getTickMs();
    lastBatchSentTick = -1;
    postMatchWallTicks = 0;
    matchEndFlushed = false;
    finalReportSent = false;
    stage = 'playing';

    loadedFighters.clear();
    gateDeadlineMs = opts.loadGate && clients.some((c) => c.connected) ? nowMs + loadWaitMs : null;
    hadLoadGate = gateDeadlineMs !== null;

    const compactCfg = compressConfigOverrides(matchConfig);
    for (const c of clients) {
      if (!c.connected) continue;
      const payload: MatchStartPayload = {
        seed,
        localFighterId: c.fighterId,
        config: compactCfg,
        fighters: roster,
        currentTick: 0,
        ...(gateDeadlineMs !== null ? { gate: 1 as const } : {}),
        ...(getGameSpeed() !== 1 ? { gameSpeed: getGameSpeed() } : {}),
      };
      sendToClient(c, [MSG_S_MATCH_START, payload]);
    }
  };

  const pruneHistory = (curTick: number): void => {
    // One tick at a time, so one old entry leaves each time.
    snapshots.delete(curTick - SNAPSHOT_KEEP_TICKS);
    tickCmds.delete(curTick - HISTORY_BUFFER_TICKS - 1);
  };

  /** Re-runs the ticks after late commands, once for all commands that arrived since the last tick. */
  const settleRollback = (): void => {
    if (rollbackFromTick === null || !world) return;
    const fromTick = rollbackFromTick;
    rollbackFromTick = null;
    const snap = snapshots.get(fromTick);
    if (!snap) return;
    const curTick = world.tick;
    world = restoreWorld(snap);
    for (let t = fromTick; t < curTick; t += 1) {
      if (world.phase === 'matchEnd') break;
      step(world, tickCmds.get(t) ?? []);
      snapshots.set(t + 1, snapshotWorld(world));
    }
    if ((world.phase as string) !== 'matchEnd') {
      postMatchWallTicks = 0;
      matchEndFlushed = false;
      finalReportSent = false;
      stage = 'playing';
    }
  };

  const stepServerTick = (): void => {
    settleRollback();
    if (!world || !matchConfig) return;

    if (world.phase === 'matchEnd') {
      if (!matchEndFlushed) {
        matchEndFlushed = true;
        flushBatchUpTo(world.tick - 1);
      }
      postMatchWallTicks += 1;
      if (!finalReportSent && postMatchWallTicks > MAX_ROLLBACK_TICKS) {
        finalReportSent = true;
        broadcast([MSG_S_HASH, world.tick, hashWorld(world)]);
        broadcast([MSG_S_SNAP, compressSnapshot(snapshotWorld(world), matchRoster)]);
        stage = 'ended';
      }
      return;
    }

    const curTick = world.tick;
    const cmds: Command[] = queuedFutureCmds.get(curTick) ?? [];
    queuedFutureCmds.delete(curTick);

    const tickWorld = world;
    runAiBatch(tickWorld, () => {
      for (const ai of aiControllers) {
        for (const aiCmd of ai.nextCommands(tickWorld)) {
          cmds.push(normalizeCommand(aiCmd));
        }
      }
      for (const ai of replacementAis.values()) {
        for (const aiCmd of ai.nextCommands(tickWorld)) {
          cmds.push(normalizeCommand(aiCmd));
        }
      }
    });

    // Clients keep one copy of identical same-tick commands, so the server must step the same list.
    const sortedCmds = uniqueCommands(sortCommandsCanonical(cmds));
    if (sortedCmds.length > 0) {
      tickCmds.set(curTick, sortedCmds);
    } else {
      tickCmds.delete(curTick);
    }
    if (opts.keepCommandLog) commandLog.set(curTick, sortedCmds);

    const events = step(world, sortedCmds);
    for (const ai of aiControllers) {
      ai.observeEvents?.(events);
    }
    for (const ai of replacementAis.values()) {
      ai.observeEvents?.(events);
    }

    snapshots.set(world.tick, snapshotWorld(world));
    pruneHistory(world.tick);

    const phaseAfter = world.phase as MatchPhase;
    if (phaseAfter === 'matchEnd' || world.tick - 1 - lastBatchSentTick >= BATCH_INTERVAL_TICKS) {
      flushBatchUpTo(world.tick - 1, phaseAfter === 'matchEnd');
    }

    if (phaseAfter === 'matchEnd') {
      matchEndFlushed = true;
    }

    const finalizedTick = world.tick - MAX_ROLLBACK_TICKS;
    if (finalizedTick > 0 && finalizedTick % HASH_INTERVAL_TICKS === 0) {
      const snap = snapshots.get(finalizedTick);
      if (snap) {
        broadcast([MSG_S_HASH, finalizedTick, hashWorld(snap as World)]);
      }
    }
    if (finalizedTick > 0 && finalizedTick % SNAPSHOT_INTERVAL_TICKS === 0) {
      const snap = snapshots.get(finalizedTick);
      if (snap) {
        broadcast([MSG_S_SNAP, compressSnapshot(snap, matchRoster)]);
      }
    }
  };

  const handleClientCmd = (
    c: RoomClient,
    cmdTick: number,
    seq: number,
    rawCmd: unknown,
    nowMs: number
  ): void => {
    if (!world || (stage !== 'playing' && stage !== 'ended')) return;

    // Rate limit (token bucket <= 30 cmd/s)
    const elapsedSec = Math.max(0, (nowMs - c.lastTokenUpdateMs) / 1000);
    c.lastTokenUpdateMs = nowMs;
    c.tokens = Math.min(MAX_COMMANDS_PER_SECOND, c.tokens + elapsedSec * MAX_COMMANDS_PER_SECOND);
    if (c.tokens < 1) {
      rateLimitedCount += 1;
      return;
    }
    c.tokens -= 1;

    const decoded = decodeCommand(rawCmd);
    if (!decoded) {
      return;
    }

    if (decoded.actor !== c.fighterId) {
      rejectedActorCount += 1;
      return;
    }

    if (
      decoded.type === 'aimSkill' &&
      (!Number.isFinite(decoded.x) ||
        !Number.isFinite(decoded.z) ||
        Math.abs(decoded.x) > world.config.arenaHalfSize ||
        Math.abs(decoded.z) > world.config.arenaHalfSize)
    ) {
      return;
    }

    if (seq <= c.highestSeenSeq) {
      return;
    }
    c.highestSeenSeq = seq;
    const cmd = normalizeCommand(decoded);

    const curTick = world.tick;
    if (cmdTick >= curTick && world.phase !== 'matchEnd') {
      const targetTick = Math.min(cmdTick, curTick + 60);
      const q = queuedFutureCmds.get(targetTick) ?? [];
      q.push(cmd);
      queuedFutureCmds.set(targetTick, q);
      c.lastAckedSeq = seq;
      c.lastAppliedTick = targetTick;
      return;
    }

    const ticksLate = curTick - cmdTick;
    if (ticksLate >= 1 && ticksLate <= MAX_ROLLBACK_TICKS) {
      const snap = snapshots.get(cmdTick);
      if (snap) {
        const list = tickCmds.get(cmdTick) ?? [];
        if (list.some((other) => sameCommand(other, cmd))) {
          c.lastAckedSeq = seq;
          c.lastAppliedTick = cmdTick;
          return;
        }
        list.push(cmd);
        tickCmds.set(cmdTick, sortCommandsCanonical(list));
        if (opts.keepCommandLog) commandLog.set(cmdTick, sortCommandsCanonical(list));

        rollbackFromTick = rollbackFromTick === null ? cmdTick : Math.min(rollbackFromTick, cmdTick);
        // Around the end of the match the outcome decides what happens to the next command: do not wait.
        if (stage !== 'playing' || world.phase === 'matchEnd') settleRollback();

        rollbackCount += 1;
        if (ticksLate > maxResimTicks) {
          maxResimTicks = ticksLate;
        }
        c.lastAckedSeq = seq;
        c.lastAppliedTick = cmdTick;

        broadcast([MSG_S_AMEND, cmdTick, encodeCommand(cmd), c.fighterId, seq]);
        return;
      }
    }

    // Late > 12 ticks: apply at current tick & count into stats
    lateOverWindowCount += 1;
    if (world.phase !== 'matchEnd') {
      const q = queuedFutureCmds.get(curTick) ?? [];
      q.push(cmd);
      queuedFutureCmds.set(curTick, q);
    }
    c.lastAckedSeq = seq;
    c.lastAppliedTick = curTick;
  };

  const attachHandlers = (c: RoomClient): void => {
    c.conn.onMessage((raw) => {
      const nowMs = clock.now();
      let msg: unknown;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (!Array.isArray(msg) || msg.length === 0) return;
      const msgType = msg[0];
      if (msgType !== MSG_C_CMD && msgType !== MSG_C_PING) settleRollback();

      if (msgType === MSG_C_PING) {
        const clientSendMs = Number(msg[1] ?? 0);
        const srvTick = world ? world.tick : 0;
        const subTickMs =
          world && stage === 'playing' && gateDeadlineMs === null
            ? Math.max(0, Math.min(getTickMs(), nowMs - (matchStartMs + ticksRun * getTickMs())))
            : 0;
        sendToClient(c, [MSG_S_PONG, clientSendMs, srvTick, subTickMs]);
        return;
      }

      if (msgType === MSG_C_LOADED) {
        const wasLoaded = loadedFighters.has(c.fighterId);
        loadedFighters.add(c.fighterId);
        if (gateDeadlineMs !== null) {
          checkLoadGate(nowMs);
        } else if (!wasLoaded && hadLoadGate && (stage === 'playing' || stage === 'ended') && world) {
          sendToClient(c, [MSG_S_SNAP, compressSnapshot(snapshotWorld(world), matchRoster)]);
        }
        return;
      }

      if (msgType === MSG_C_START_BOTS) {
        if (!rosterMode && c.isHost && stage === 'waiting') {
          startMatch(nowMs);
        }
        return;
      }

      if (msgType === MSG_C_CMD) {
        const cmdTick = Number(msg[1]);
        const seq = Number(msg[2]);
        if (!Number.isInteger(cmdTick) || !Number.isInteger(seq)) return;
        handleClientCmd(c, cmdTick, seq, msg[3], nowMs);
        return;
      }

      if (msgType === MSG_C_RESEND) {
        if (!world) return;
        const fromTick = Math.max(0, Number(msg[1]));
        const uptoTick = Math.min(world.tick - 1, Number(msg[2]));
        if (uptoTick < fromTick) return;
        const oldestAvailable = Math.max(0, world.tick - HISTORY_BUFFER_TICKS);
        if (fromTick < oldestAvailable) {
          desyncHealCount += 1;
          sendToClient(c, [MSG_S_SNAP, compressSnapshot(snapshotWorld(world), matchRoster)]);
        } else {
          resendCount += 1;
          const entries = buildCmdEntries(fromTick, uptoTick);
          sendToClient(c, [MSG_S_CMDS, fromTick, uptoTick, entries, c.lastAckedSeq, c.lastAppliedTick]);
        }
        return;
      }

      if (msgType === MSG_C_DESYNC) {
        if (!world) return;
        desyncHealCount += 1;
        sendToClient(c, [MSG_S_SNAP, compressSnapshot(snapshotWorld(world), matchRoster)]);
      }
    });

    c.conn.onClose(() => {
      c.connected = false;
      if (stage === 'waiting' && !rosterMode) {
        const slot = slots.find((s) => s.client === c);
        if (slot) slot.client = null;
        if (c.isHost) {
          c.isHost = false;
          const nextHost = clients.find((other) => other.connected);
          if (nextHost) {
            nextHost.isHost = true;
          }
        }
        broadcastRoomInfo(clock.now());
      }
    });
  };

  return {
    get roomId(): string {
      return opts.roomId;
    },
    get size(): number {
      return size;
    },
    get stage(): RoomStage {
      return stage;
    },
    get world(): World | null {
      settleRollback();
      return world;
    },
    seatClient(conn: NetConnection, fighterId: number, name: string): boolean {
      const slot = findSlot(fighterId);
      if (!rosterMode || !slot || slot.client !== null || stage !== 'waiting') return false;
      const nm = sanitizePlayerName(name, `Người chơi ${fighterId + 1}`);
      const client: RoomClient = {
        conn,
        fighterId: slot.id,
        teamId: slot.teamId,
        name: nm,
        isHost: false,
        connected: true,
        highestSeenSeq: 0,
        lastAckedSeq: 0,
        lastAppliedTick: 0,
        tokens: MAX_COMMANDS_PER_SECOND,
        lastTokenUpdateMs: clock.now(),
      };
      slot.client = client;
      slot.botDifficulty = null;
      slot.tier = 'human';
      slot.name = nm;
      clients.push(client);
      attachHandlers(client);
      return true;
    },
    startNow(nowMs: number = clock.now()): void {
      startMatch(nowMs);
    },
    detachClient(fighterId: number): void {
      const c = findSlot(fighterId)?.client;
      if (c) {
        c.connected = false;
        loadedFighters.delete(fighterId);
        checkLoadGate(clock.now());
        if ((matchConfig?.mode === 'theLucChien' || matchConfig?.mode === 'tamLo') && stage === 'playing' && !replacementAis.has(fighterId)) {
          // Keep fighter tier='human' (25 pts on kill) while Hard AI pilots until reconnect.
          replacementAis.set(fighterId, createAiController('hard', seed + fighterId * 977, fighterId));
        }
      }
    },
    rejoinClient(fighterId: number, conn: NetConnection): boolean {
      settleRollback();
      const c = findSlot(fighterId)?.client;
      if (!c || !world || !matchConfig || stage === 'waiting') return false;
      replacementAis.delete(fighterId);
      c.conn = conn;
      c.connected = true;
      c.highestSeenSeq = 0;
      c.lastAckedSeq = 0;
      c.lastAppliedTick = 0;
      c.tokens = MAX_COMMANDS_PER_SECOND;
      c.lastTokenUpdateMs = clock.now();
      attachHandlers(c);
      const payload: MatchStartPayload = {
        seed,
        localFighterId: c.fighterId,
        config: compressConfigOverrides(matchConfig),
        fighters: matchRoster,
        currentTick: world.tick,
        ...(gateDeadlineMs !== null ? { gate: 1 as const } : {}),
        ...(getGameSpeed() !== 1 ? { gameSpeed: getGameSpeed() } : {}),
      };
      sendToClient(c, [MSG_S_MATCH_START, payload]);
      sendToClient(c, [MSG_S_SNAP, compressSnapshot(snapshotWorld(world), matchRoster)]);
      return true;
    },
    addClient(conn: NetConnection, req: RoomClientJoinRequest): boolean {
      if (rosterMode) return false;
      const nowMs = clock.now();
      if (stage !== 'waiting') {
        conn.send(JSON.stringify([MSG_S_ERROR, 'MATCH_STARTED', 'Trận đấu đã bắt đầu']));
        conn.close();
        return false;
      }

      let freeSlot = slots.find((s) => s.teamId === req.team && s.client === null);
      if (!freeSlot) {
        freeSlot = slots.find((s) => s.client === null);
      }
      if (!freeSlot) {
        conn.send(JSON.stringify([MSG_S_ERROR, 'ROOM_FULL', 'Phòng đã đầy']));
        conn.close();
        return false;
      }

      const isHost = !clients.some((c) => c.connected && c.isHost);
      if (isHost) {
        if (req.noCountdown) countdownTicks = 0;
        if (req.rounds === 1 || req.rounds === 3 || req.rounds === 5 || (req.rounds && req.rounds > 5)) {
          rounds = req.rounds;
        }
        if (req.configOverrides) {
          extraOverrides = { ...extraOverrides, ...req.configOverrides };
        }
      }

      const fallbackName = `Người chơi ${freeSlot.id + 1}`;
      const name = sanitizePlayerName(req.name, fallbackName);
      const client: RoomClient = {
        conn,
        fighterId: freeSlot.id,
        teamId: freeSlot.teamId,
        name,
        isHost,
        connected: true,
        highestSeenSeq: 0,
        lastAckedSeq: 0,
        lastAppliedTick: 0,
        tokens: MAX_COMMANDS_PER_SECOND,
        lastTokenUpdateMs: nowMs,
      };
      freeSlot.client = client;
      freeSlot.name = name;
      clients.push(client);
      attachHandlers(client);

      sendToClient(client, [MSG_S_WELCOME, client.fighterId, client.teamId, size, isHost ? 1 : 0, stage]);

      if (fillDeadlineMs === null) {
        fillDeadlineMs = nowMs + fillWaitMs;
      }

      const allHumansReady = slots.every((s) => s.client !== null);
      if (allHumansReady) {
        startMatch(nowMs);
      } else {
        broadcastRoomInfo(nowMs);
      }
      return true;
    },
    update(nowMs: number = clock.now()): void {
      if (stage === 'waiting') {
        if (fillDeadlineMs !== null && clients.some((c) => c.connected)) {
          if (nowMs >= fillDeadlineMs) {
            startMatch(nowMs);
          } else {
            const sec = Math.max(0, Math.ceil((fillDeadlineMs - nowMs) / 1000));
            if (sec !== lastRoomBroadcastSec) {
              lastRoomBroadcastSec = sec;
              broadcastRoomInfo(nowMs);
            }
          }
        }
        return;
      }

      if (stage === 'playing' && world) {
        if (gateDeadlineMs !== null) {
          if (nowMs < gateDeadlineMs) return;
          openLoadGate(nowMs);
        }
        let catchup = 0;
        if (NET_PERF && nowMs - nextTickMs > getTickMs()) perfStats.behind += 1;
        while (nowMs >= nextTickMs && catchup < MAX_CATCHUP_TICKS && stage === 'playing') {
          const pt0 = NET_PERF ? perfNow() : 0;
          stepServerTick();
          if (NET_PERF) {
            const d = perfNow() - pt0;
            perfStats.tickCount += 1;
            perfStats.tickSumMs += d;
            if (d > perfStats.tickMaxMs) perfStats.tickMaxMs = d;
          }
          ticksRun += 1;
          nextTickMs = matchStartMs + (ticksRun + 1) * getTickMs();
          catchup += 1;
        }
        if (catchup >= MAX_CATCHUP_TICKS && nowMs >= nextTickMs) {
          matchStartMs = nowMs - ticksRun * getTickMs();
          nextTickMs = nowMs + getTickMs();
        }
      }
    },
    getNextWakeDelayMs(nowMs: number = clock.now()): number {
      if (stage === 'waiting') {
        if (fillDeadlineMs === null) return 250;
        return Math.max(0, Math.min(250, fillDeadlineMs - nowMs));
      }
      if (stage === 'playing') {
        if (gateDeadlineMs !== null) return Math.max(0, Math.min(250, gateDeadlineMs - nowMs));
        return Math.max(0, nextTickMs - nowMs);
      }
      return 250;
    },
    getClientCount(): number {
      return clients.filter((c) => c.connected).length;
    },
    getStats(): RoomStats {
      return {
        stage,
        tick: world ? world.tick : 0,
        rollbackCount,
        maxResimTicks,
        lateOverWindowCount,
        rejectedActorCount,
        rateLimitedCount,
        resendCount,
        desyncHealCount,
        humanCount: slots.filter((s) => s.client !== null).length,
        connectedCount: clients.filter((c) => c.connected).length,
      };
    },
    getWorldHash(): number | null {
      settleRollback();
      return world ? hashWorld(world) : null;
    },
    getHashAt(tick: number): number | undefined {
      settleRollback();
      if (world && tick === world.tick) return hashWorld(world);
      const snap = snapshots.get(tick);
      return snap ? hashWorld(snap as World) : undefined;
    },
    getCommandLog(): ReadonlyMap<number, readonly Command[]> {
      return commandLog;
    },
    getMatchConfig(): SimConfig | null {
      return matchConfig;
    },
    dispose(): void {
      for (const c of clients) {
        if (c.connected) {
          c.connected = false;
          c.conn.close();
        }
      }
    },
  };
}
