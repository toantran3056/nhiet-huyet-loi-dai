import { tamLoRecallTicksFor } from '../sim/tamLo/jungleStep';
import { TAM_LO_RECALL_TICKS } from '../sim/tamLo/mapConfig';
import type { FighterState } from '../sim/types';

/**
 * 23d: full length (ticks) of the recall channel a fighter is running, for progress bars / the recall VFX.
 * Hàn Băng halves the channel in the sim (`tamLoRecallTicksFor`), so the total is fixed when the channel is first seen
 * (losing the buff mid-channel does not change a running channel). Render-only bookkeeping, never read by the sim.
 */
const totals = new Map<number, number>();

export function tamLoRecallChannelTotal(f: Pick<FighterState, 'id' | 'recallTicks' | 'inv'>): number {
  const fresh = tamLoRecallTicksFor(f as FighterState, TAM_LO_RECALL_TICKS);
  if (f.recallTicks <= 0) {
    totals.delete(f.id);
    return fresh;
  }
  let total = totals.get(f.id);
  if (total === undefined || f.recallTicks > total) {
    total = Math.max(f.recallTicks, fresh);
    totals.set(f.id, total);
  }
  return total;
}

/** 0..1 progress of a running recall channel. */
export function tamLoRecallProgress(f: Pick<FighterState, 'id' | 'recallTicks' | 'inv'>): number {
  const total = tamLoRecallChannelTotal(f);
  return Math.min(1, Math.max(0, 1 - f.recallTicks / Math.max(1, total)));
}
