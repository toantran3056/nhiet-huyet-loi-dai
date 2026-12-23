import './tuning';
import { createServer, type Server as HttpServer } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  DEFAULT_SERVER_PORT,
  MSG_C_JOIN,
  MSG_S_ERROR,
  decompressConfigOverrides,
  isLobbyMessageType,
  type CompactConfigOverrides,
  type NetFaultConfig,
} from '../src/net/protocol';
import { SYSTEM_CLOCK, wrapFaultyConnection, type NetConnection } from '../src/net/transport';
import { DEFAULT_GAME_SPEED, TLC_TEAM_SIZE, setGameSpeed } from '../src/sim/config';
import { createLobbyManager } from './lobby';
import { NET_PERF, perfStats, startPerfLog } from './perf';
import { createGameRoom, type GameRoom } from './room';

function parseEnvNumber(key: string, fallback: number): number {
  const raw = process.env[key];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

const MAX_CONNECTIONS = 200;
const MAX_ROOMS = 50;
const MAX_MESSAGE_BYTES = 16 * 1024;
const PING_INTERVAL_MS = 25_000;

function parseAllowedOrigins(): ReadonlySet<string> {
  const raw = process.env.ALLOWED_ORIGINS ?? '';
  return new Set(
    raw
      .split(',')
      .map((o) => o.trim().replace(/\/+$/, ''))
      .filter((o) => o.length > 0)
  );
}

/** A bad message or a broken room is logged and dropped; it never takes the other rooms down with it. */
function guarded(what: string, fn: () => void): boolean {
  try {
    fn();
    return true;
  } catch (err) {
    console.error(`[HKGH-Server] ${what} failed:`, err);
    return false;
  }
}

function adaptWsConnection(ws: WebSocket): NetConnection {
  let msgHandler: ((data: string) => void) | null = null;
  let closeHandler: (() => void) | null = null;

  ws.on('message', (buf) => {
    if (NET_PERF) perfStats.msgsIn += 1;
    guarded('message', () => msgHandler?.(typeof buf === 'string' ? buf : buf.toString('utf8')));
  });
  ws.on('close', () => {
    guarded('close', () => closeHandler?.());
  });
  ws.on('error', () => {
    guarded('close', () => closeHandler?.());
  });

  return {
    send(data: string): void {
      if (ws.readyState === ws.OPEN) {
        if (NET_PERF) {
          perfStats.msgsOut += 1;
          perfStats.bytesOut += data.length;
        }
        ws.send(data);
      }
    },
    onMessage(handler: (data: string) => void): void {
      msgHandler = handler;
    },
    onClose(handler: () => void): void {
      closeHandler = handler;
    },
    close(): void {
      if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) {
        ws.close();
      }
    },
  };
}

export interface NetServerHandle {
  readonly port: number;
  close(): Promise<void>;
}

/**
 * Start the standalone WebSocket authoritative game server.
 * Logs strictly one startup line with zero IP or personal metadata.
 */
export function startNetServer(portOverride?: number): Promise<NetServerHandle> {
  const port = portOverride ?? Math.round(parseEnvNumber('PORT', DEFAULT_SERVER_PORT));
  const host = process.env.HOST || '0.0.0.0';
  // Server-side game speed (time dilation, 0.5..1). Unset = 1.0. Sent to clients in MATCH_START.
  setGameSpeed(process.env.GAME_SPEED !== undefined ? parseEnvNumber('GAME_SPEED', DEFAULT_GAME_SPEED) : DEFAULT_GAME_SPEED);
  const allowedOrigins = parseAllowedOrigins();
  const fault: NetFaultConfig = {
    lagMs: Math.max(0, parseEnvNumber('NET_LAG_MS', 0)),
    jitterMs: Math.max(0, parseEnvNumber('NET_JITTER_MS', 0)),
    lossRate: Math.max(0, Math.min(1, parseEnvNumber('NET_LOSS', 0))),
  };

  const httpServer: HttpServer = createServer((req, res) => {
    if (req.method === 'GET' && (req.url === '/health' || req.url?.startsWith('/health?'))) {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ok');
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  });
  const wss = new WebSocketServer({
    server: httpServer,
    maxPayload: MAX_MESSAGE_BYTES,
    verifyClient: (info: { origin?: string }) => {
      if (allowedOrigins.size > 0) {
        const origin = (info.origin ?? '').replace(/\/+$/, '');
        if (!allowedOrigins.has(origin)) return false;
      }
      return wss.clients.size <= MAX_CONNECTIONS;
    },
  });
  const alive = new WeakMap<WebSocket, boolean>();
  const pingTimer = setInterval(() => {
    for (const client of wss.clients) {
      if (alive.get(client) === false) {
        client.terminate();
        continue;
      }
      alive.set(client, false);
      try {
        client.ping();
      } catch {
        client.terminate();
      }
    }
  }, PING_INTERVAL_MS);
  pingTimer.unref?.();
  startPerfLog(() => wss.clients.size);
  const rooms = new Map<string, GameRoom>();
  const lobby = createLobbyManager({ onActivity: () => scheduleNextLoop() });
  let loopTimer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;
  let connCounter = 0;

  const scheduleNextLoop = (): void => {
    if (closed) return;
    if (loopTimer !== null) {
      clearTimeout(loopTimer);
      loopTimer = null;
    }

    const nowMs = SYSTEM_CLOCK.now();
    let minDelay = 100;
    guarded('lobby update', () => lobby.update(nowMs));
    minDelay = Math.min(minDelay, lobby.getNextWakeDelayMs(nowMs));
    for (const [id, room] of rooms.entries()) {
      if (!guarded('room update', () => room.update(nowMs))) {
        room.dispose();
        rooms.delete(id);
        continue;
      }
      if (room.getClientCount() === 0 && room.stage !== 'waiting') {
        room.dispose();
        rooms.delete(id);
        continue;
      }
      if (room.getClientCount() === 0 && room.stage === 'waiting') {
        room.dispose();
        rooms.delete(id);
        continue;
      }
      minDelay = Math.min(minDelay, room.getNextWakeDelayMs(nowMs));
    }

    const sleepMs = Math.max(1, Math.floor(minDelay));
    loopTimer = setTimeout(() => {
      loopTimer = null;
      scheduleNextLoop();
    }, sleepMs);
  };

  wss.on('connection', (rawWs) => {
    alive.set(rawWs, true);
    rawWs.on('pong', () => alive.set(rawWs, true));
    connCounter += 1;
    const rawConn = adaptWsConnection(rawWs);
    const conn =
      fault.lagMs > 0 || fault.jitterMs > 0 || fault.lossRate > 0
        ? wrapFaultyConnection(rawConn, fault, 0x91e10da5 + connCounter * 7919)
        : rawConn;

    let joinedRoom: GameRoom | null = null;
    let lobbyAttached = false;

    conn.onMessage((raw) => {
      if (joinedRoom || lobbyAttached) return;
      let msg: unknown;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (!Array.isArray(msg)) return;
      if (msg[0] !== MSG_C_JOIN) {
        // 9c: any lobby message first => this socket belongs to the lobby/room layer.
        if (isLobbyMessageType(msg[0])) {
          lobbyAttached = true;
          lobby.connect(conn, raw);
        }
        return;
      }

      const roomId = String(msg[1] ?? 'test').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'test';
      const team = (Number(msg[2]) === 1 ? 1 : 0) as 0 | 1;
      const compactOverrides = msg[7] as CompactConfigOverrides | undefined;
      const configOverrides = compactOverrides ? decompressConfigOverrides(compactOverrides) : undefined;
      const maxSize = configOverrides?.mode === 'theLucChien' ? TLC_TEAM_SIZE : 5;
      const size = Math.max(1, Math.min(maxSize, Math.floor(Number(msg[3] ?? 1) || 1)));
      const name = String(msg[4] ?? '');
      const noCountdown = Boolean(msg[5]);
      const rounds = Number(msg[6] ?? 3);

      let room = rooms.get(roomId);
      if (!room && rooms.size >= MAX_ROOMS) {
        conn.send(JSON.stringify([MSG_S_ERROR, 'SERVER_FULL', 'Máy chủ đang đầy phòng']));
        conn.close();
        return;
      }
      if (room && room.stage !== 'waiting' && room.getClientCount() === 0) {
        room.dispose();
        rooms.delete(roomId);
        room = undefined;
      }
      if (!room) {
        room = createGameRoom({
          roomId,
          size,
          seed: 7,
          rounds: rounds === 1 || rounds === 5 ? rounds : 3,
          countdownTicks: noCountdown ? 0 : 180,
          configOverrides,
          clock: SYSTEM_CLOCK,
        });
        rooms.set(roomId, room);
      }

      const ok = room.addClient(conn, {
        team,
        name,
        noCountdown,
        rounds,
        configOverrides,
      });
      if (ok) {
        joinedRoom = room;
        scheduleNextLoop();
      } else if (room.getClientCount() === 0) {
        room.dispose();
        rooms.delete(roomId);
      }
    });

    conn.onClose(() => {
      if (joinedRoom && joinedRoom.getClientCount() === 0) {
        joinedRoom.dispose();
        rooms.delete(joinedRoom.roomId);
      }
    });

    // Guard unjoined idle sockets after 15s
    const joinTimeout = setTimeout(() => {
      if (!joinedRoom && !lobbyAttached && !closed) {
        conn.send(JSON.stringify([MSG_S_ERROR, 'JOIN_TIMEOUT', 'Chưa nhận được lệnh vào phòng']));
        conn.close();
      }
    }, 15_000);
    joinTimeout.unref?.();
  });

  return new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, host, () => {
      httpServer.removeListener('error', reject);
      const addr = httpServer.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : port;
      scheduleNextLoop();
      resolve({
        port: actualPort,
        async close(): Promise<void> {
          closed = true;
          if (loopTimer !== null) {
            clearTimeout(loopTimer);
            loopTimer = null;
          }
          for (const room of rooms.values()) {
            room.dispose();
          }
          rooms.clear();
          lobby.dispose();
          clearInterval(pingTimer);
          for (const client of wss.clients) client.terminate();
          await new Promise<void>((res) => wss.close(() => res()));
          await new Promise<void>((res) => httpServer.close(() => res()));
        },
      });
    });
  });
}

// Execute when run as CLI entry point (built via dist-server/index.js)
const isCliEntry =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith('index.js') || process.argv[1].endsWith('main.ts'));

if (isCliEntry) {
  startNetServer()
    .then((srv) => {
      console.log(`[HKGH-Server] Ready on ws://localhost:${srv.port}`);
      const shutdown = (): void => {
        void srv.close().then(() => process.exit(0));
      };
      process.once('SIGINT', shutdown);
      process.once('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('[HKGH-Server] Failed to start:', err);
      process.exit(1);
    });
}
