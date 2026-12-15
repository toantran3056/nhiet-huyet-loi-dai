import { describe, expect, it } from 'vitest';
import { createAiController } from '../ai';
import { createTamLoWorld, step } from '../../sim';
import { tamLoBuildFor } from '../../sim/tamLo/itemBuilds';
import { TAM_LO_ITEMS } from '../../sim/tamLo/items';
import type { AiDifficulty } from '../flow';

// 16am smoke only: bots shop. Never asserts who wins or how long a match lasts.
describe('16am Tam Lộ AI shopping smoke (3 sim minutes)', () => {
  it('every build list references real items', () => {
    const ids = new Set(TAM_LO_ITEMS.map((d) => d.id));
    for (const c of ['thietThuong', 'kiemKhach', 'cungThu', 'ninja', 'quyenSu', 'daoKhach', 'daiPhu', 'bachPhong', 'unknown']) {
      for (const id of tamLoBuildFor(c)) expect(ids.has(id), `${c}:${id}`).toBe(true);
    }
  });

  it('bots own items after about 3 minutes and keep a valid inventory', () => {
    const world = createTamLoWorld({ seed: 11 });
    const diffs: AiDifficulty[] = ['easy', 'normal', 'hard', 'hard', 'normal'];
    const ctrls = world.fighters.map((f, i) => createAiController(diffs[i % 5]!, 11 + f.id * 977, f.id));
    const total = 3 * 60 * world.config.tickRate;
    for (let t = 0; t < total; t += 1) {
      const cmds = ctrls.flatMap((c) => c.nextCommands(world));
      const events = step(world, cmds);
      for (const c of ctrls) c.observeEvents?.(events);
    }
    let withItems = 0;
    for (const f of world.fighters) {
      expect(f.inv.slots.length).toBeLessThanOrEqual(6);
      expect(f.inv.gold).toBeGreaterThanOrEqual(0);
      if (f.inv.slots.length > 0) withItems += 1;
    }
    expect(withItems).toBeGreaterThanOrEqual(world.fighters.length - 1);
  }, 120000);
});
