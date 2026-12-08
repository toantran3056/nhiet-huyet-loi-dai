import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setAutoPotionEnabled } from '../combat';
import { createWorld, step } from '../world';
import type { FighterTier } from '../types';

/** 15d: auto-drink 7/s (players & hard bots), normal bots 4/s, easy bots 2/s; manual stays 8/s. */
describe('15d potion rate by tier', () => {
  beforeAll(() => setAutoPotionEnabled(true));
  afterAll(() => setAutoPotionEnabled(false));

  const countAutoDrinks = (tier: FighterTier, ticks: number): number => {
    const w = createWorld({
      seed: 5,
      config: { warmupTicks: 0 },
      fighters: [
        { teamId: 0, characterId: 'thietThuong', tier },
        { teamId: 1, characterId: 'thietThuong', x: 30 },
      ],
    });
    // Skip the pre-round countdown: start counting at the first drink.
    let drinks = 0;
    let counted = -1;
    for (let guard = 0; guard < ticks + 1200 && counted < ticks; guard += 1) {
      w.fighters[0].hp = 1; // always wants to drink
      const n = step(w, []).filter((e) => e.type === 'potion' && e.actor === 0).length;
      if (counted < 0 && n > 0) counted = 0;
      if (counted >= 0) {
        drinks += n;
        counted += 1;
      }
    }
    return drinks;
  };

  it('players and hard bots auto-drink exactly 7 per second', () => {
    expect(countAutoDrinks('human', 600)).toBe(70);
    expect(countAutoDrinks('hard', 600)).toBe(70);
    expect(countAutoDrinks('superHard', 600)).toBe(70);
  });

  it('normal bots drink 4 per second, easy bots 2 per second', () => {
    expect(countAutoDrinks('normal', 600)).toBe(40);
    expect(countAutoDrinks('easy', 600)).toBe(20);
  });

  it('manual drinking keeps its old pace for players', () => {
    setAutoPotionEnabled(false);
    try {
      const w = createWorld({
        seed: 5,
        config: { warmupTicks: 0 },
        fighters: [
          { teamId: 0, characterId: 'thietThuong' },
          { teamId: 1, characterId: 'thietThuong', x: 30 },
        ],
      });
      let drinks = 0;
      let counted = -1;
      for (let guard = 0; guard < 1800 && counted < 600; guard += 1) {
        w.fighters[0].hp = 1;
        const n = step(w, [{ actor: 0, type: 'potion', kind: 'hp' }]).filter((e) => e.type === 'potion' && e.actor === 0).length;
        if (counted < 0 && n > 0) counted = 0;
        if (counted >= 0) {
          drinks += n;
          counted += 1;
        }
      }
      // Unchanged pre-15d manual pacing (7/8-tick alternation, ~7.5–8 per second).
      expect(drinks).toBeGreaterThanOrEqual(75);
    } finally {
      setAutoPotionEnabled(true);
    }
  });
});
