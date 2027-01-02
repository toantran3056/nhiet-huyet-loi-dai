// 110: a reported match: the team plan said "group mid", and the four bots stood on the top lane stepping 1.8m to and fro
// ("already waiting outside the enemy tower" from 90m away), one of them turning round between its group and a far camp.
import { describe, expect, it } from 'vitest';
import { recomputeTamLoVision, step } from '../../sim';
import { createAiController } from '../ai';
import { addMinion33, makeWorld33, place33, TPS } from './tamLoAi33.harness';

describe('110: bots called to another lane', () => {
  it('leave at once instead of waiting 90m away from the tower', () => {
    const w = makeWorld33(7, ['daiPhu', 'daoKhach', 'quyenSu', 'bachPhong', 'ninja'], ['thietThuong', 'daiPhu', 'kiemKhach', 'quyenSu', 'bachPhong'], 612);
    const spots = [[-65.2, 45.2], [-62.6, 24.5], [-64.6, 30.1], [-66.2, 28.1], [-54.7, 23.3], [60, 70], [70, 60], [70, 68], [66, 70], [72, 72]] as const;
    w.fighters.forEach((f, i) => place33(f, spots[i]![0], spots[i]![1]));
    const tower = w.structures.find((s) => s.id === 209)!;
    tower.hp = tower.maxHp * 0.37;
    for (let i = 0; i < 4; i += 1) addMinion33(w, 'melee', 'mid', 0, 17 + i * 0.6, 18 - i * 0.6);
    for (let i = 0; i < 5; i += 1) addMinion33(w, 'melee', 'mid', 1, 20 + i * 0.6, 21 - i * 0.6);
    // an own camp on the far side of the map is up
    w.tamLo!.camps[1]!.respawnTicks = 1;
    recomputeTamLoVision(w);
    const bots = w.fighters.filter((f) => f.teamId === 0 && f.tier !== 'human');
    const ctl = bots.map((f) => createAiController('hard', 40 + f.id, f.id));
    const start = bots.map((f) => Math.hypot(f.x - tower.x, f.z - tower.z));
    for (let t = 0; t < 6 * TPS; t += 1) step(w, ctl.flatMap((c) => c.nextCommands(w)));
    bots.forEach((f, i) => {
      expect(start[i]! - Math.hypot(f.x - tower.x, f.z - tower.z), `${f.characterId} at ${f.x.toFixed(0)},${f.z.toFixed(0)}`).toBeGreaterThan(15);
    });
  });
});
