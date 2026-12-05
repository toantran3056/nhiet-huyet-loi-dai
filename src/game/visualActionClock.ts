/**
 * Render-only: keeps the START of a remote fighter's skill animation visible. When a snapshot/rollback
 * reveals that an action began N ticks ago, the visual clock starts at 0 and runs faster than the sim
 * until it catches up (about 130 ms), instead of popping into the middle of the animation.
 */

/** Actions revealed later than this many ticks are not worth replaying: show them where they are. */
export const MAX_PRESERVE_TICKS = 20;
/** Time constant (ticks) of the catch-up: ~95% of the lag is gone after 3x this (~130 ms). */
const CATCHUP_TAU_TICKS = 2.6;
const SNAP_EPS_TICKS = 0.35;

export interface VisualActionClock {
  /**
   * @param id fighter id
   * @param skillId active cast skill id, or null when not casting
   * @param simTick sim cast tick (+ render alpha)
   * @param dtTicks real time since the previous call, in ticks
   * @param remote true for fighters this client does not control
   * @returns the animation tick to display
   */
  update(id: number, skillId: string | null, simTick: number, dtTicks: number, remote: boolean): number;
  reset(): void;
}

export function createVisualActionClock(
  onStart?: (id: number, simTick: number, visualTick: number) => void
): VisualActionClock {
  const state = new Map<number, { skillId: string; visual: number }>();
  return {
    update(id, skillId, simTick, dtTicks, remote): number {
      if (skillId === null) {
        state.delete(id);
        return simTick;
      }
      let s = state.get(id);
      if (!s || s.skillId !== skillId || simTick + 3 < s.visual) {
        const preserve = remote && simTick > 1 && simTick <= MAX_PRESERVE_TICKS;
        s = { skillId, visual: preserve ? 0 : simTick };
        state.set(id, s);
        onStart?.(id, simTick, s.visual);
        return s.visual;
      }
      if (!remote) {
        s.visual = simTick;
        return simTick;
      }
      if (simTick < s.visual) s.visual = simTick;
      const lag = simTick - s.visual;
      if (lag > MAX_PRESERVE_TICKS + 5) {
        s.visual = simTick;
      } else if (lag > SNAP_EPS_TICKS) {
        const rate = 1 + lag / CATCHUP_TAU_TICKS;
        s.visual = Math.min(simTick, s.visual + Math.max(0, dtTicks) * rate);
      } else {
        s.visual = simTick;
      }
      return s.visual;
    },
    reset(): void {
      state.clear();
    },
  };
}
