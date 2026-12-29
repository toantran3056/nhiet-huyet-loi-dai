import { describe, expect, it } from 'vitest';
import { buildTamLoRoster, createTamLoWorld, recomputeTamLoVision, step } from '../../sim';
import { createAiController } from '../ai';

describe('60: Tam Lo AI retreats directly toward safety / away from chaser without tracing 90-degree minion corners', () => {
  it('hard bot fleeing near top corner moves away from chaser along shortest path instead of detouring into (-68, 68) corner', () => {
    const roster = buildTamLoRoster([], 6001).map((s) => ({ ...s, tier: 'hard' as const }));
    const w = createTamLoWorld({ seed: 6001, roster });
    w.phase = 'fighting';
    w.phaseTicksLeft = 0;
    w.tick = 4000;
    w.tamLo!.elapsedTicks = 4000;
    w.minions.length = 0;

    const bot = w.fighters[0]!;
    const chaser = w.fighters[5]!;
    for (const f of w.fighters) {
      if (f.id !== bot.id && f.id !== chaser.id) {
        f.hp = 0;
        f.state = 'dead';
        f.respawnTicks = 1e9;
      }
    }
    // Place bot near the top-left side of the top corner, chased from the top-right; low HP forces survive retreat.
    bot.x = -50;
    bot.z = 56;
    bot.hp = Math.round(bot.maxHp * 0.22);
    chaser.x = -42;
    chaser.z = 60;
    chaser.hp = chaser.maxHp;
    recomputeTamLoVision(w);

    const ai = createAiController('hard', 6001, bot.id);
    const startGap = Math.hypot(bot.x - chaser.x, bot.z - chaser.z);
    let minCornerDist = Infinity;
    for (let t = 0; t < 72; t += 1) {
      const cmds = ai.nextCommands(w);
      step(w, cmds);
      const dCorner = Math.hypot(bot.x - -68, bot.z - 68);
      if (dCorner < minCornerDist) minCornerDist = dCorner;
    }
    const endGap = Math.hypot(bot.x - chaser.x, bot.z - chaser.z);
    // Bot increased separation from the chaser and headed home-ward rather than walking into the top-left minion corner.
    expect(endGap).toBeGreaterThan(startGap + 4);
    expect(minCornerDist).toBeGreaterThan(12);
    expect(bot.z).toBeLessThan(54);
  });
});
