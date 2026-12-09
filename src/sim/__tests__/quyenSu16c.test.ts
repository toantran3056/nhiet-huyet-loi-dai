import { describe, expect, it } from 'vitest';
import { createWorld, step } from '../world';

import { CHUONG_SKILL, LUOT_STAGGER_TICKS, QUYEN_LIEN_SKILL } from '../skills';
import type { Command, SimEvent, World } from '../types';

function mk(dist: number): World {
  return createWorld({
    seed: 7,
    config: { countdownTicks: 0, warmupTicks: 0 },
    fighters: [
      { id: 0, teamId: 0, characterId: 'quyenSu', x: 0, z: 0 },
      { id: 1, teamId: 1, characterId: 'thietThuong', x: dist, z: 0 },
    ],
  } as never);
}

function run(w: World, n: number, cmds: (t: number) => Command[] = () => []): SimEvent[] {
  const out: SimEvent[] = [];
  for (let t = 0; t < n; t += 1) out.push(...step(w, cmds(t)));
  return out;
}

describe('16c Quyền sư', () => {
  it('F3 Chưởng 76 ticks, F2/F3 uninterruptible', () => {
    expect(CHUONG_SKILL.duration).toBe(76);
    expect(CHUONG_SKILL.commitTick).toBe(25);
    expect(CHUONG_SKILL.uninterruptible).toBe(true);
    expect(QUYEN_LIEN_SKILL.uninterruptible).toBe(true);
    const w = mk(1.2);
    const ev = run(w, 60, (t) =>
      t === 1 ? [{ actor: 0, type: 'skill', skillId: 'quyenLien' }] : t === 6 ? [{ actor: 0, type: 'move', x: -3, z: 0 }] : [],
    );
    expect(ev.filter((e) => e.type === 'cancel')).toHaveLength(0);
    expect(ev.filter((e) => e.type === 'hit' && e.actor === 0).length).toBeGreaterThan(0);
  });

  it('F1 Lướt staggers target: drops move, pins it, F2 commits while pinned', () => {
    const w = mk(6);
    const ev = run(w, 40, (t) => {
      const c: Command[] = [];
      // target keeps clicking to run away
      c.push({ actor: 1, type: 'move', x: 20, z: 0 });
      if (t === 2) c.push({ actor: 0, type: 'skill', skillId: 'luot' });
      if (t === 9) c.push({ actor: 0, type: 'skill', skillId: 'quyenLien' });
      return c;
    });
    const stag = ev.find((e) => e.type === 'status' && e.status === 'stagger');
    expect(stag).toBeDefined();
    const hit = ev.find((e) => e.type === 'hit' && e.actor === 0 && e.skillId === 'quyenLien');
    expect(hit).toBeDefined();
    expect(hit!.tick - stag!.tick).toBeLessThan(LUOT_STAGGER_TICKS);
  });
});
