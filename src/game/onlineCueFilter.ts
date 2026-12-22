import { JUNGLE_MONSTER_ID_BASE } from '../sim/tamLo/jungle';
import { TAM_LO_MINION_ID_BASE } from '../sim/tamLo/mapConfig';
import type { SimEvent } from '../sim/types';

/** A hero / tower / monster cannot really die twice this fast: a second death is the same one at a corrected tick. */
export const DEATH_REPEAT_TICKS = 100;
const MAX_KEYS = 6000;
const KEEP_KEYS = 4000;

export interface OnlineCueFilter {
  /** True when the event should be shown / heard now. */
  accept(ev: SimEvent, source: 'predicted' | 'confirmed'): boolean;
}

function eventKey(ev: SimEvent): string {
  const actor = 'actor' in ev ? ev.actor : 'bossId' in ev ? ev.bossId : -1;
  const hitIdx = 'hitIndex' in ev ? ev.hitIndex : 0;
  const target = 'targetId' in ev ? ev.targetId : -1;
  const kind =
    'procId' in ev
      ? ev.procId
      : 'proc' in ev && ev.proc !== undefined
        ? ev.proc
        : 'status' in ev
          ? ev.status
          : ev.type === 'gold'
            ? `${ev.reason}@${ev.x},${ev.z}`
            : '';
  return `${ev.type}:${ev.tick}:${actor}:${hitIdx}:${target}:${kind}`;
}

function isMinionId(id: number): boolean {
  return id >= TAM_LO_MINION_ID_BASE && id < JUNGLE_MONSTER_ID_BASE;
}

/**
 * Online, each tick is simulated several times (prediction, rollback, confirmation), so every visual / audio cue passes here
 * exactly once. In Tam Lộ, news that cannot be taken back (a hero, tower or monster died, gold, level up) waits for the
 * server-confirmed tick: a wrong guess would announce a kill that never happened.
 */
export function createOnlineCueFilter(isTamLo: boolean): OnlineCueFilter {
  const seen = new Set<string>();
  const lastDeath = new Map<number, number>();
  return {
    accept(ev, source): boolean {
      const majorDeath = ev.type === 'death' && !isMinionId(ev.actor);
      if (isTamLo && source === 'predicted' && (majorDeath || ev.type === 'gold' || ev.type === 'levelUp')) return false;
      const key = eventKey(ev);
      if (seen.has(key)) return false;
      seen.add(key);
      if (seen.size > MAX_KEYS) {
        let toDrop = seen.size - KEEP_KEYS;
        for (const k of seen) {
          seen.delete(k);
          toDrop -= 1;
          if (toDrop <= 0) break;
        }
      }
      if (isTamLo && majorDeath) {
        const last = lastDeath.get(ev.actor);
        if (last !== undefined && Math.abs(ev.tick - last) < DEATH_REPEAT_TICKS) return false;
        lastDeath.set(ev.actor, ev.tick);
      }
      return true;
    },
  };
}
