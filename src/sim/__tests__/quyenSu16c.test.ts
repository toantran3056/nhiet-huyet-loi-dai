import { describe, expect, it } from 'vitest';
import { createWorld, step } from '../world';

import { CHUONG_SKILL, COMBO_EXPIRE_TICKS, QUYEN_LIEN_SKILL } from '../skills';
import { setForcedProcs } from '../procs';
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

  it("16e: F1 Lướt drops a moving target's click (no pin) and the Quyền sư does not auto-attack after", () => {
    const w = mk(6);
    // Quyền sư has an auto-attack target selected beforehand.
    w.fighters[0]!.targetId = 1;
    w.fighters[0]!.autoAttack = true;
    const ev = run(w, 4, (t) => (t === 1 ? [{ actor: 1, type: 'move', x: 20, z: 0 }, { actor: 0, type: 'skill', skillId: 'luot' }] : []));
    expect(ev.some((e) => e.type === 'status' && e.status === 'stagger')).toBe(true);
    const tgt = w.fighters[1]!;
    expect(tgt.moveTarget).toBeNull();
    expect(tgt.rootTicks).toBe(0);
    const x0 = tgt.x;
    // A new click moves again right away.
    run(w, 3, (t) => (t === 0 ? [{ actor: 1, type: 'move', x: 20, z: 0 }] : []));
    expect(w.fighters[1]!.x).toBeGreaterThan(x0);
    // No normal attack from the Quyền sư after the dash.
    const after = run(w, 60);
    expect(after.some((e) => e.type === 'castStart' && e.actor === 0)).toBe(false);
    expect(w.fighters[0]!.cast).toBeNull();
  });

  it('16e: Lướt on an idle target emits no stagger', () => {
    const w = mk(6);
    const ev = run(w, 10, (t) => (t === 1 ? [{ actor: 0, type: 'skill', skillId: 'luot' }] : []));
    expect(ev.some((e) => e.type === 'status' && e.status === 'stagger')).toBe(false);
  });
});

describe('16e Quyền Liên bonus', () => {
  const total = (tier?: 'easy' | 'normal' | 'hard') => {
    const w = createWorld({
      seed: 3,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, characterId: 'quyenSu', x: 0, z: 0 },
        { id: 1, teamId: 1, characterId: 'thietThuong', x: 1.2, z: 0, ...(tier ? { tier } : {}) },
      ],
    } as never);
    setForcedProcs([]);
    const ev = run(w, 60, (t) => (t === 1 ? [{ actor: 0, type: 'skill', skillId: 'quyenLien' }] : []));
    setForcedProcs(null);
    return ev.filter((e) => e.type === 'hit' && e.actor === 0).reduce((a, e) => a + (e as { dmg: number }).dmg, 0);
  };
  it('combo 1: 150 + 50 vs human/hard, 150 + 120 vs normal/easy bots', () => {
    expect(total()).toBe(200);
    expect(total('hard')).toBe(200);
    expect(total('normal')).toBe(270);
    expect(total('easy')).toBe(270);
  });
});

describe('16i Lướt refreshes combo timer', () => {
  it('keeps the stack, resets comboTicks to COMBO_EXPIRE_TICKS; no combo -> stays 0', () => {
    const w = mk(6);
    w.fighters[0]!.combo = 3;
    w.fighters[0]!.comboTicks = 20;
    run(w, 3, (t) => (t === 1 ? [{ actor: 0, type: 'skill', skillId: 'luot' }] : []));
    expect(w.fighters[0]!.combo).toBe(3);
    expect(w.fighters[0]!.comboTicks).toBeGreaterThan(COMBO_EXPIRE_TICKS - 5);
    const w2 = mk(6);
    run(w2, 3, (t) => (t === 1 ? [{ actor: 0, type: 'skill', skillId: 'luot' }] : []));
    expect(w2.fighters[0]!.combo).toBe(0);
  });
});
