import { afterEach, describe, expect, it } from 'vitest';
import { SIM_TICK_MS, clampGameSpeed, getGameSpeed, getTickMs, setGameSpeed } from '../../sim/config';
import { FIXED_DT, MAX_STEPS_PER_FRAME, createFixedStepAccumulator } from '../match';

describe('game speed (time dilation)', () => {
  afterEach(() => setGameSpeed(1));

  it('defaults to 1.0 with the nominal tick length', () => {
    expect(getGameSpeed()).toBe(1);
    expect(getTickMs()).toBeCloseTo(SIM_TICK_MS, 9);
  });

  it('clamps to 0.5..1.0 and rejects NaN', () => {
    expect(clampGameSpeed(0.1)).toBe(0.5);
    expect(clampGameSpeed(2)).toBe(1);
    expect(clampGameSpeed(Number.NaN)).toBe(1);
    setGameSpeed(0.8);
    expect(getGameSpeed()).toBe(0.8);
    expect(getTickMs()).toBeCloseTo(SIM_TICK_MS / 0.8, 9);
  });

  it('at speed 0.8, N real seconds advance 0.8*60*N ticks (fed rawDt * speed like the match loop)', () => {
    setGameSpeed(0.8);
    const acc = createFixedStepAccumulator(FIXED_DT, MAX_STEPS_PER_FRAME);
    let ticks = 0;
    const frameDt = 1 / 144;
    const seconds = 10;
    for (let i = 0; i < Math.round(seconds * 144); i += 1) {
      acc.advance(frameDt * getGameSpeed(), () => {
        ticks += 1;
      });
    }
    expect(Math.abs(ticks - 0.8 * 60 * seconds)).toBeLessThanOrEqual(1);
  });
});
