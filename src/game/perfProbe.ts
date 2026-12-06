/** Debug-only per-frame JS time buckets (09t). Off unless `window.__perf.on = true`; cost when off is one boolean read. */
export interface PerfProbe {
  on: boolean;
  frames: number;
  t: Record<string, number>;
}
export const perf: PerfProbe = { on: false, frames: 0, t: {} };
if (typeof window !== 'undefined') (window as unknown as { __perf: PerfProbe }).__perf = perf;
export const pNow = (): number => (perf.on ? performance.now() : 0);
export const pAdd = (name: string, t0: number): void => {
  if (perf.on) perf.t[name] = (perf.t[name] ?? 0) + (performance.now() - t0);
};
