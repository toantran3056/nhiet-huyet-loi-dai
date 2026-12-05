/** Opt-in server perf counters (env NET_PERF=1). No personal data; off by default. */
declare const process: { env: Record<string, string | undefined> } | undefined;
export const NET_PERF = typeof process !== 'undefined' && process.env.NET_PERF === '1';

export const perfStats = { tickCount: 0, tickSumMs: 0, tickMaxMs: 0, behind: 0, bytesOut: 0, msgsOut: 0, msgsIn: 0 };

export function perfNow(): number {
  return performance.now();
}

export function startPerfLog(getSockets: () => number): void {
  if (!NET_PERF) return;
  const t = setInterval(() => {
    const s = perfStats;
    const avg = s.tickCount > 0 ? s.tickSumMs / s.tickCount : 0;
    console.log(
      `[perf] ticks=${s.tickCount} avgMs=${avg.toFixed(3)} maxMs=${s.tickMaxMs.toFixed(2)} behind=${s.behind} ` +
        `outKBs=${(s.bytesOut / 5 / 1024).toFixed(1)} outMsg/s=${(s.msgsOut / 5).toFixed(0)} inMsg/s=${(s.msgsIn / 5).toFixed(0)} sockets=${getSockets()}`
    );
    s.tickCount = 0; s.tickSumMs = 0; s.tickMaxMs = 0; s.behind = 0; s.bytesOut = 0; s.msgsOut = 0; s.msgsIn = 0;
  }, 5000);
  (t as unknown as { unref?: () => void }).unref?.();
}
