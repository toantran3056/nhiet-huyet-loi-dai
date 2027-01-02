// 107: hard Đại Phu keeps F4 (lightning on every enemy) for fights of 3v3 and up or for two kills, and never charges it in a foe's face.
import { describe, expect, it } from 'vitest';
import { createAiController } from '../ai';
import { recomputeTamLoVision } from '../../sim';
import type { World } from '../../sim/types';
import { makeWorld33, place33 } from './tamLoAi33.harness';

function scene(size: number, foeHp: number, gap = 6): { w: World; id: number } {
  const w = makeWorld33(1070, ['daoKhach', 'ninja', 'cungThu'].slice(0, size), ['daiPhu', 'kiemKhach', 'quyenSu'].slice(0, size), 500);
  let r = 0;
  for (const f of w.fighters) {
    if (f.hp <= 0) continue;
    const z = (r++ % size) * 2 - size;
    if (f.teamId === 1) place33(f, f.characterId === 'daiPhu' ? gap : 2.5, z);
    else {
      place33(f, -0.5, z);
      f.hp = Math.round(f.maxHp * foeHp);
    }
  }
  recomputeTamLoVision(w);
  return { w, id: w.fighters.find((f) => f.teamId === 1 && f.characterId === 'daiPhu' && f.hp > 0)!.id };
}

function uses(s: { w: World; id: number }, tier: 'easy' | 'hard' = 'hard'): boolean {
  const ai = createAiController(tier, 96, s.id);
  const start = s.w.tick;
  for (let i = 0; i < 40; i += 1) {
    s.w.tick = start + i;
    if (ai.nextCommands(s.w).some((c) => c.type === 'skill' && c.skillId === 'thienLoi')) return true;
  }
  return false;
}

describe('107 hard Đại Phu F4', () => {
  it('used in a 3v3, held in 1v1 and 2v2', () => {
    expect(uses(scene(3, 0.75))).toBe(true);
    expect(uses(scene(1, 0.9))).toBe(false);
    expect(uses(scene(2, 0.75))).toBe(false);
  });
  it('not started with a foe at arm length, nor by easy bots, nor below level 5', () => {
    expect(uses(scene(3, 0.75, 1))).toBe(false);
    expect(uses(scene(3, 0.75), 'easy')).toBe(false);
    const low = scene(3, 0.75);
    for (const f of low.w.fighters) f.level = 4;
    expect(uses(low)).toBe(false);
  });
});
