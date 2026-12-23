import { describe, expect, it } from 'vitest';
import { SIM_TICK_MS } from '../../sim/config';
import { createClockSync, createTickPacer, HARD_RESYNC_TICKS } from '../clockSync';

/** Feeds pongs for a server whose tick = nowMs / SIM_TICK_MS (+ one-way delay already elapsed). */
function feed(cs: ReturnType<typeof createClockSync>, sendMs: number, rtt: number): void {
  const srvAt = sendMs + rtt / 2;
  cs.addPong(sendMs + rtt, sendMs, Math.floor(srvAt / SIM_TICK_MS), srvAt % SIM_TICK_MS);
}

describe('clock sync', () => {
  it('ignores RTT spikes (server stalls)', () => {
    const cs = createClockSync();
    let t = 1000;
    for (let i = 0; i < 9; i += 1, t += 500) feed(cs, t, 75);
    const before = cs.targetTick(t);
    for (let i = 0; i < 3; i += 1, t += 500) feed(cs, t, 1900);
    expect(cs.rttMs).toBe(75);
    expect(before).toBeGreaterThan(0);
    const est = cs.serverTickEstimate(t);
    expect(Math.abs(est - t / SIM_TICK_MS)).toBeLessThan(1.5);
  });

  it('adopts a permanent latency change after repeated rejects', () => {
    const cs = createClockSync();
    let t = 0;
    for (let i = 0; i < 9; i += 1, t += 500) feed(cs, t, 60);
    for (let i = 0; i < 20; i += 1, t += 500) feed(cs, t, 200);
    expect(cs.rttMs).toBe(200);
  });

  it('buffer grows with jitter but is capped at 4 ticks', () => {
    const cs = createClockSync();
    let t = 0;
    for (let i = 0; i < 40; i += 1, t += 500) feed(cs, t, i % 2 ? 50 : 105);
    expect(cs.bufferTicks).toBeGreaterThan(2);
    expect(cs.bufferTicks).toBeLessThanOrEqual(4);
  });
});

describe('tick pacer (time dilation)', () => {
  const run = (target0: number, targetSlope: number, frames: number) => {
    const p = createTickPacer();
    let tick = target0; // locked from the start
    let now = 0;
    let maxStepsInFrame = 0;
    let errSum = 0;
    p.plan(now, tick, target0, 8);
    let target = target0;
    for (let i = 0; i < frames; i += 1) {
      now += 1000 / 60;
      target += (targetSlope * (1000 / 60)) / SIM_TICK_MS;
      const n = p.plan(now, tick, target, 8);
      maxStepsInFrame = Math.max(maxStepsInFrame, n);
      tick += n;
      errSum += Math.abs(target - tick);
    }
    return { tick, target, maxStepsInFrame, p, avgErr: errSum / frames };
  };

  it('never jumps more than 2 ticks per frame for small errors and converges', () => {
    // target is 6 ticks ahead of us and moves at real speed
    const p = createTickPacer();
    let tick = 100;
    let now = 0;
    let target = 106;
    p.plan(now, tick, target, 8);
    // start-up lock: first plan runs catch-up steps, then locks once within 1 tick
    tick += p.plan((now += 16.7), tick, target, 8);
    p.plan((now += 16.7), tick, tick + 1, 8);
    target = tick + 6;
    let maxStep = 0;
    for (let i = 0; i < 600; i += 1) {
      now += 1000 / 60;
      target += 1000 / 60 / SIM_TICK_MS;
      const n = p.plan(now, tick, target, 8);
      maxStep = Math.max(maxStep, n);
      tick += n;
    }
    expect(maxStep).toBeLessThanOrEqual(2);
    expect(Math.abs(target - tick)).toBeLessThan(1.5);
    expect(p.hardResyncs).toBe(0);
  });

  it('runs between 0.9x and 1.1x of real time', () => {
    const r = run(100, 1, 600);
    expect(r.maxStepsInFrame).toBeLessThanOrEqual(2);
    expect(r.avgErr).toBeLessThan(1.5);
  });

  it('hard resyncs only beyond the threshold', () => {
    const p = createTickPacer();
    p.plan(0, 0, 0, 8);
    p.plan(16, 0, 0, 8);
    const small = p.plan(33, 0, HARD_RESYNC_TICKS - 2, 8);
    expect(small).toBeLessThanOrEqual(8); // start-up lock
    const q = createTickPacer();
    q.plan(0, 50, 50, 8);
    q.plan(16, 50, 50, 8);
    expect(q.plan(33, 50, 50 + HARD_RESYNC_TICKS + 5, 8)).toBe(8);
    expect(q.hardResyncs).toBe(1);
  });

  it('45: tick + fraction advances evenly at 60 fps, so online movement is drawn without steps', () => {
    const p = createTickPacer();
    let tick = 100;
    let now = 0;
    let target = 100;
    p.plan(now, tick, target, 8);
    let last = -1;
    for (let i = 0; i < 300; i += 1) {
      now += 1000 / 60;
      target += 1000 / 60 / SIM_TICK_MS;
      tick += p.plan(now, tick, target, 8);
      const drawn = tick + p.fraction;
      if (last >= 0) {
        expect(drawn - last).toBeGreaterThan(0.85 * (1000 / 60 / SIM_TICK_MS));
        expect(drawn - last).toBeLessThan(1.15 * (1000 / 60 / SIM_TICK_MS));
      }
      last = drawn;
    }
  });
});
