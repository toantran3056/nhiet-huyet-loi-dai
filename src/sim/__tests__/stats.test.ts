import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../config';
import { createWorld, hashWorld, restoreWorld, snapshotWorld, step } from '../index';
import type { Command } from '../types';

const mk = (hp1 = 1000) =>
  createWorld({
    seed: 5,
    config: { countdownTicks: 0, critChance: 0 },
    fighters: [
      { id: 0, teamId: 0, x: -1, z: 0 },
      { id: 1, teamId: 1, x: 1, z: 0, hp: hp1 },
    ],
  });

function run(w: ReturnType<typeof mk>, n: number, f: (t: number) => Command[]): void {
  for (let i = 0; i < n; i += 1) step(w, f(w.tick));
}

describe('per-fighter match stats (kills / deaths / damage / bestKep)', () => {
  it('counts damage, kill and death deterministically', () => {
    const w = mk(60);
    run(w, 120, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : []));
    expect(w.fighters[1].state).toBe('dead');
    expect(w.fighters[0].stats.kills).toBe(1);
    expect(w.fighters[0].stats.deaths).toBe(0);
    expect(w.fighters[1].stats.deaths).toBe(1);
    expect(w.fighters[1].stats.kills).toBe(0);
    expect(w.fighters[0].stats.damage).toBeGreaterThanOrEqual(60);
    expect(w.fighters[1].stats.damage).toBe(0);
  });

  it('records the longest kẹp chain', () => {
    const w = mk();
    const lo = 30 - DEFAULT_CONFIG.kepWindowTicks;
    run(w, 40, (t) =>
      t === 0
        ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }]
        : t === lo
          ? [{ actor: 0, type: 'move', x: -5, z: 0 }]
          : [],
    );
    expect(w.fighters[0].stats.bestKep).toBe(1);
  });

  it('survives snapshot/restore and is part of the state hash', () => {
    const w = mk(60);
    run(w, 120, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : []));
    const r = restoreWorld(snapshotWorld(w));
    expect(r.fighters[0].stats).toEqual(w.fighters[0].stats);
    expect(hashWorld(r)).toBe(hashWorld(w));
    r.fighters[0].stats.kills += 1;
    expect(hashWorld(r)).not.toBe(hashWorld(w));
  });
});
