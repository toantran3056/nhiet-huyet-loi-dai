import { describe, expect, it } from 'vitest';
import { createVisualActionClock, MAX_PRESERVE_TICKS } from '../visualActionClock';

const DT = 1; // one tick per frame step in these tests (real time == sim time)

describe('visual action clock', () => {
  it('starts remote actions revealed late from frame 0 and catches up', () => {
    const starts: number[] = [];
    const c = createVisualActionClock((_i, _s, v) => starts.push(v));
    let sim = 14; // action revealed 14 ticks in
    const first = c.update(1, 'phongLoi', sim, DT, true);
    expect(first).toBe(0);
    let v = first;
    let frames = 0;
    while (v < sim - 0.01 && frames < 30) {
      sim += DT;
      v = c.update(1, 'phongLoi', sim, DT, true);
      frames += 1;
    }
    expect(frames).toBeLessThanOrEqual(9); // ~130-150 ms at 60 fps with 1 tick/frame
    expect(v).toBeCloseTo(sim, 0);
    expect(starts).toEqual([0]);
  });

  it('never moves backwards or pops while catching up', () => {
    const c = createVisualActionClock();
    let sim = 18;
    let prev = c.update(2, 'a', sim, DT, true);
    for (let i = 0; i < 20; i += 1) {
      sim += DT;
      const v = c.update(2, 'a', sim, DT, true);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });

  it('local fighters and fresh starts are instant', () => {
    const c = createVisualActionClock();
    expect(c.update(0, 'a', 12, DT, false)).toBe(12);
    expect(c.update(5, 'a', 0.5, DT, true)).toBe(0.5);
  });

  it('shows very late reveals where they are', () => {
    const c = createVisualActionClock();
    expect(c.update(3, 'a', MAX_PRESERVE_TICKS + 8, DT, true)).toBe(MAX_PRESERVE_TICKS + 8);
  });

  it('restarts when the cast ends and a new one begins', () => {
    const c = createVisualActionClock();
    c.update(4, 'a', 10, DT, true);
    c.update(4, null, 0, 0, true);
    expect(c.update(4, 'a', 9, DT, true)).toBe(0);
  });
});

import { deadFadeAlpha } from '../presenter';
describe('dead fighter fade', () => {
  it('visible until 3s, fades over 0.4s, hidden after', () => {
    expect(deadFadeAlpha(0)).toBe(1);
    expect(deadFadeAlpha(3)).toBe(1);
    expect(deadFadeAlpha(3.2)).toBeCloseTo(0.5, 5);
    expect(deadFadeAlpha(3.4)).toBe(0);
    expect(deadFadeAlpha(10)).toBe(0);
  });
});
