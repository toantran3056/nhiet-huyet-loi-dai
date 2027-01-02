// 111: a reported match: a spear hero rooted at 79% HP with three enemies on him kept ordering "run", so he stood there
// and was beaten without a single hit back; at 23% he still ran although nobody and no tower was in reach.
import { describe, expect, it } from 'vitest';
import { recomputeTamLoVision, step, type World } from '../../sim';
import { createAiController } from '../ai';
import { createCorneredFight } from '../aiTamLo';
import { killStructure33, makeWorld33, place33, TPS } from './tamLoAi33.harness';

function scene(hpShare: number): { w: World; id: number } {
  const w = makeWorld33(5, ['daoKhach', 'quyenSu', 'bachPhong'], ['thietThuong'], 1180, false);
  const spear = w.fighters.find((f) => f.teamId === 1 && f.hp > 0)!;
  const foes = w.fighters.filter((f) => f.teamId === 0 && f.hp > 0);
  place33(spear, 16.9, 28.4);
  foes.forEach((f, i) => place33(f, 16 - i * 0.6, 31.2 + i * 0.5));
  spear.hp = spear.maxHp * hpShare;
  spear.subSkills!.slots = ['heal', 'ghost'];
  spear.subSkills!.cooldowns = [9999, 9999];
  killStructure33(w, 209); // the outer mid tower next to them had fallen
  recomputeTamLoVision(w);
  return { w, id: spear.id };
}

describe('111: a hero that cannot get away hits back', () => {
  for (const seed of [33, 50, 71]) {
    it(`rooted among three enemies: attacks within half a second (seed ${seed})`, () => {
      const { w, id } = scene(0.79);
      w.fighters[id]!.rootTicks = 66;
      const c = createAiController('hard', seed, id);
      let hit = false;
      for (let t = 0; t < 1.6 * TPS && !hit; t += 1) {
        const ev = step(w, c.nextCommands(w));
        if (t === 24) expect(w.fighters[id]!.cast).not.toBeNull();
        hit = ev.some((e) => e.type === 'hit' && e.actor === id);
      }
      expect(hit).toBe(true);
    });
  }

  it('weak, three chasers, no shelter in time: fights; an ally or a ready Tốc Biến lets it run', () => {
    const { w, id } = scene(0.25);
    const me = w.fighters[id]!;
    const skill = (): boolean => createCorneredFight().plan(w, me, [{ actor: id, type: 'move', x: 30, z: 30 }], true)?.some((c) => c.type === 'skill') ?? false;
    expect(skill()).toBe(true);
    me.subSkills!.slots = ['flash', 'ghost'];
    me.subSkills!.cooldowns = [0, 9999];
    expect(skill()).toBe(false);
    me.subSkills!.cooldowns = [9999, 9999];
    const ally = w.fighters.find((f) => f.teamId === 1 && f.id !== id)!;
    Object.assign(ally, { hp: ally.maxHp, state: 'idle', x: me.x + 5, z: me.z - 5 });
    expect(skill()).toBe(false);
  });
});
