import type { NetFaultConfig } from './protocol';

export interface NetClock {
  now(): number;
}

export interface NetConnection {
  send(data: string): void;
  onMessage(handler: (data: string) => void): void;
  onClose(handler: () => void): void;
  close(): void;
}

export const SYSTEM_CLOCK: NetClock = {
  now: () => performance.now(),
};

function mulberry32(state: number): { value: number; next: number } {
  const next = (state + 0x6d2b79f5) | 0;
  let t = next;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { value, next: next >>> 0 };
}

/**
 * Wrap a `NetConnection` with configurable RTT latency (`lagMs`), jitter (`jitterMs`),
 * and packet loss (`lossRate`). Applied symmetrically half-each-way so configured `netlag=100`
 * produces ~100ms RTT when enabled on one endpoint.
 */
export function wrapFaultyConnection(
  inner: NetConnection,
  fault: NetFaultConfig,
  seed: number = 0x51a7c0de
): NetConnection {
  const hasLag = fault.lagMs > 0 || fault.jitterMs > 0;
  const hasLoss = fault.lossRate > 0;
  if (!hasLag && !hasLoss) {
    return inner;
  }

  let rngState = seed >>> 0;
  const nextRand = (): number => {
    const r = mulberry32(rngState);
    rngState = r.next;
    return r.value;
  };

  let closed = false;
  let msgHandler: ((data: string) => void) | null = null;
  let closeHandler: (() => void) | null = null;
  const timers = new Set<ReturnType<typeof setTimeout>>();

  // Preserve FIFO order per direction like TCP/WebSocket while injecting jittered delay
  let lastSendAtMs = 0;
  let lastRecvAtMs = 0;

  const sampleOneWayDelayMs = (): number => {
    const baseHalf = fault.lagMs * 0.5;
    const jitterHalf = fault.jitterMs * 0.5;
    const delta = jitterHalf > 0 ? (nextRand() * 2 - 1) * jitterHalf : 0;
    return Math.max(0, baseHalf + delta);
  };

  // Approx per-direction drop so round-trip loss approaches fault.lossRate without doubling
  const oneWayLoss = hasLoss ? 1 - Math.sqrt(Math.max(0, 1 - fault.lossRate)) : 0;

  inner.onMessage((data) => {
    if (closed) return;
    if (oneWayLoss > 0 && nextRand() < oneWayLoss) {
      return;
    }
    const now = performance.now();
    const rawTarget = now + sampleOneWayDelayMs();
    const deliverAt = Math.max(lastRecvAtMs, rawTarget);
    lastRecvAtMs = deliverAt;
    const waitMs = Math.max(0, deliverAt - now);

    if (waitMs <= 0.5) {
      msgHandler?.(data);
      return;
    }
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!closed) {
        msgHandler?.(data);
      }
    }, waitMs);
    timers.add(timer);
  });

  inner.onClose(() => {
    closed = true;
    for (const t of timers) {
      clearTimeout(t);
    }
    timers.clear();
    closeHandler?.();
  });

  return {
    send(data: string): void {
      if (closed) return;
      if (oneWayLoss > 0 && nextRand() < oneWayLoss) {
        return;
      }
      const now = performance.now();
      const rawTarget = now + sampleOneWayDelayMs();
      const sendAt = Math.max(lastSendAtMs, rawTarget);
      lastSendAtMs = sendAt;
      const waitMs = Math.max(0, sendAt - now);

      if (waitMs <= 0.5) {
        inner.send(data);
        return;
      }
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (!closed) {
          inner.send(data);
        }
      }, waitMs);
      timers.add(timer);
    },
    onMessage(handler: (data: string) => void): void {
      msgHandler = handler;
    },
    onClose(handler: () => void): void {
      closeHandler = handler;
    },
    close(): void {
      closed = true;
      for (const t of timers) {
        clearTimeout(t);
      }
      timers.clear();
      inner.close();
    },
  };
}

/**
 * Create a browser `WebSocket` adapter implementing `NetConnection`.
 * Buffers outbound messages until `open` completes.
 */
export function createBrowserWsConnection(
  url: string,
  fault?: NetFaultConfig
): NetConnection {
  const ws = new WebSocket(url);
  const pendingOut: string[] = [];
  let isOpen = false;
  let isClosed = false;
  let msgHandler: ((data: string) => void) | null = null;
  let closeHandler: (() => void) | null = null;

  ws.addEventListener('open', () => {
    isOpen = true;
    while (pendingOut.length > 0 && ws.readyState === WebSocket.OPEN) {
      ws.send(pendingOut.shift()!);
    }
  });

  ws.addEventListener('message', (ev) => {
    msgHandler?.(typeof ev.data === 'string' ? ev.data : String(ev.data));
  });

  ws.addEventListener('close', () => {
    isClosed = true;
    pendingOut.length = 0;
    closeHandler?.();
  });

  ws.addEventListener('error', () => {
    if (!isClosed && ws.readyState >= WebSocket.CLOSING) {
      isClosed = true;
      closeHandler?.();
    }
  });

  const base: NetConnection = {
    send(data: string): void {
      if (isClosed) return;
      if (isOpen && ws.readyState === WebSocket.OPEN) {
        ws.send(data);
      } else {
        pendingOut.push(data);
      }
    },
    onMessage(handler: (data: string) => void): void {
      msgHandler = handler;
    },
    onClose(handler: () => void): void {
      closeHandler = handler;
    },
    close(): void {
      isClosed = true;
      pendingOut.length = 0;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    },
  };

  return fault ? wrapFaultyConnection(base, fault) : base;
}
