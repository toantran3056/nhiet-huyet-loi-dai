import { getTickMs } from '../sim/config';
import { LEAD_BUFFER_TICKS, computeMedian } from './protocol';

/** Spike-robust server clock estimate (RTT median + outlier-gated origin) and the tick pacer that follows it. */

const WINDOW = 9;
/** Samples this far above the median RTT are server/link stalls, not latency: they never move the clock. */
const OUTLIER_ABS_MS = 40;
const OUTLIER_REL = 0.5;
/** After this many rejections in a row the latency really changed: accept again. */
const MAX_CONSECUTIVE_REJECTS = 4;
/** Max extra lead (ticks) added on a jittery link. */
export const MAX_ADAPTIVE_BUFFER_TICKS = 4;

export const HARD_RESYNC_TICKS = 30;
export const DILATION_MAX = 0.1;

export interface ClockSync {
  /** Median RTT of recent samples (ms). */
  readonly rttMs: number;
  /** Smoothed mean absolute RTT deviation (ms). */
  readonly jitterMs: number;
  readonly hasSync: boolean;
  /** Lead buffer in ticks: LEAD_BUFFER_TICKS, growing slightly with jitter (<= MAX_ADAPTIVE_BUFFER_TICKS). */
  readonly bufferTicks: number;
  addPong(nowMs: number, sentMs: number, srvTick: number, srvSubTickMs: number, withOrigin?: boolean): void;
  /** Re-anchor when the server clock is known to start now (GO). */
  anchorStart(nowMs: number): void;
  /** Seed the origin from a tick known at `nowMs` (match start / rejoin payload). */
  anchorAt(tick: number, nowMs: number): void;
  serverTickEstimate(nowMs: number): number;
  /** Where the predicted tick should be: server tick + RTT/2 + buffer. */
  targetTick(nowMs: number): number;
}

export function createClockSync(): ClockSync {
  const rtts: number[] = [];
  const origins: number[] = [];
  let rttMs = 0;
  let jitterMs = 0;
  let origin = 0;
  let hasSync = false;
  let rejects = 0;

  const push = (arr: number[], v: number): void => {
    arr.push(v);
    if (arr.length > WINDOW) arr.shift();
  };

  return {
    get rttMs() {
      return rttMs;
    },
    get jitterMs() {
      return jitterMs;
    },
    get hasSync() {
      return hasSync;
    },
    get bufferTicks() {
      const extra = Math.floor(jitterMs / 22);
      return Math.min(MAX_ADAPTIVE_BUFFER_TICKS, LEAD_BUFFER_TICKS + Math.max(0, extra));
    },
    addPong(nowMs, sentMs, srvTick, srvSubTickMs, withOrigin = true): void {
      const rtt = Math.max(0, nowMs - sentMs);
      const prevMedian = rtts.length >= 3 ? computeMedian(rtts) : Infinity;
      const outlier = rtt > prevMedian + Math.max(OUTLIER_ABS_MS, prevMedian * OUTLIER_REL);
      if (rtts.length >= 3) {
        // jitter sees every sample (clipped), so a link that keeps spiking earns a bigger lead buffer
        const dev = Math.min(150, Math.abs(rtt - prevMedian));
        jitterMs = jitterMs * 0.9 + dev * 0.1;
      }
      if (outlier) {
        if (rejects < MAX_CONSECUTIVE_REJECTS) {
          rejects += 1;
          return;
        }
        // Latency really moved: restart the windows on the new level.
        rtts.length = 0;
        origins.length = 0;
      }
      rejects = 0;
      push(rtts, rtt);
      rttMs = computeMedian(rtts);

      if (!withOrigin) return;
      const est = srvTick + (srvSubTickMs + rtt * 0.5) / getTickMs();
      push(origins, est - nowMs / getTickMs());
      origin = computeMedian(origins);
      hasSync = true;
    },
    anchorStart(nowMs: number): void {
      origins.length = 0;
      origin = (rttMs * 0.5) / getTickMs() - nowMs / getTickMs();
      hasSync = true;
    },
    anchorAt(tick: number, nowMs: number): void {
      origins.length = 0;
      origin = tick - nowMs / getTickMs();
      hasSync = true;
    },
    serverTickEstimate(nowMs: number): number {
      return Math.max(0, origin + nowMs / getTickMs());
    },
    targetTick(nowMs: number): number {
      return this.serverTickEstimate(nowMs) + (rttMs * 0.5) / getTickMs() + this.bufferTicks;
    },
  };
}

export interface TickPacer {
  /** Ticks to run this frame (0..maxSteps) so the predicted tick converges on `target` without jumps. */
  plan(nowMs: number, currentTick: number, target: number, maxSteps: number): number;
  readonly hardResyncs: number;
  /** Part of the next tick that has already elapsed (0..1), for drawing between two ticks. */
  readonly fraction: number;
}

/**
 * Time dilation: the local sim runs at 0.9x..1.1x real time proportional to the error. Only a start-up lock
 * and errors beyond HARD_RESYNC_TICKS run extra ticks (bounded by maxSteps per frame).
 */
export function createTickPacer(): TickPacer {
  let lastMs = -1;
  let accum = 0;
  let locked = false;
  let hardResyncs = 0;
  return {
    get hardResyncs() {
      return hardResyncs;
    },
    get fraction() {
      return Math.max(0, Math.min(1, accum));
    },
    plan(nowMs, currentTick, target, maxSteps): number {
      const dtTicks = lastMs < 0 ? 0 : Math.min(12, Math.max(0, (nowMs - lastMs) / getTickMs()));
      lastMs = nowMs;
      const err = target - currentTick;
      if (!locked) {
        if (err <= 1) {
          locked = true;
          accum = 0;
        } else {
          return Math.min(maxSteps, Math.floor(err));
        }
      }
      if (err > HARD_RESYNC_TICKS) {
        hardResyncs += 1;
        accum = 0;
        return Math.min(maxSteps, Math.floor(err));
      }
      if (err < -HARD_RESYNC_TICKS) {
        hardResyncs += 1;
        accum = 0;
        return 0;
      }
      const rate = 1 + Math.max(-DILATION_MAX, Math.min(DILATION_MAX, err * 0.05));
      accum += dtTicks * rate;
      let steps = Math.floor(accum);
      accum -= steps;
      if (steps > maxSteps) {
        accum = Math.min(accum + (steps - maxSteps), 12);
        steps = maxSteps;
      }
      return steps;
    },
  };
}
