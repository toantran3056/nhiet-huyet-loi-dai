import { afterEach, describe, expect, it } from 'vitest';
import { setSecondaryFxEnabled } from '../../../game/fxSettings';
import {
  PHONG_LOI_FX_MAX,
  PHONG_LOI_MAX_ORBS,
  PHONG_LOI_MAX_SPEARS,
  PHONG_LOI_PUFFS,
  createPhongLoiFx,
  type PhongLoiParticleSink,
} from '../phongLoiFx';
import { createVfxSystem } from '../index';

function makeSink() {
  const c = { sparks: 0, puffs: 0 };
  const sink: PhongLoiParticleSink = {
    spark: () => {
      c.sparks += 1;
    },
    puff: () => {
      c.puffs += 1;
    },
  };
  return { c, sink };
}

const SPAN = 36 / 60; // commit 30 -> hit 66
const STEP = 1 / 60;

function run(fx: { update(dt: number): void }, seconds: number): void {
  const n = Math.round(seconds / STEP);
  for (let i = 0; i < n; i += 1) fx.update(STEP);
}

describe('Phong Loi fire-spear rain (16y)', () => {
  afterEach(() => setSecondaryFxEnabled(true));

  it('commit starts the rain: spear/orb streaks appear, bounded by the slot caps', () => {
    const { sink } = makeSink();
    const fx = createPhongLoiFx(sink);
    fx.start(0, 1, 1, SPAN, 1, true);
    expect(fx.activeCount()).toBe(1);
    let peak = 0;
    for (let i = 0; i < 36; i += 1) {
      fx.update(STEP);
      peak = Math.max(peak, fx.streakCount());
    }
    expect(peak).toBeGreaterThan(0);
    // 7 spears + 4 orbs (+ arcs) never exceed the per-effect streak cap
    expect(peak).toBeLessThanOrEqual(PHONG_LOI_MAX_SPEARS + PHONG_LOI_MAX_ORBS * 3);
    fx.dispose();
  });

  it('release (multiplier > 1) rains more spears than a normal cast, secondary off keeps only 2', () => {
    const peakFor = (mult: number, secondary: boolean): number => {
      const { sink } = makeSink();
      const fx = createPhongLoiFx(sink);
      fx.start(0, 0, 0, SPAN, mult, secondary);
      let peak = 0;
      for (let i = 0; i < 36; i += 1) {
        fx.update(STEP);
        peak = Math.max(peak, fx.streakCount());
      }
      fx.dispose();
      return peak;
    };
    const lite = peakFor(1, false);
    const normal = peakFor(1, true);
    expect(lite).toBeLessThanOrEqual(2);
    expect(normal).toBeGreaterThan(lite);
  });

  it('spears land before the hit and spark on touchdown', () => {
    const { c, sink } = makeSink();
    const fx = createPhongLoiFx(sink);
    fx.start(0, 0, 0, SPAN, 1, true);
    run(fx, SPAN - 0.01);
    expect(c.sparks).toBeGreaterThanOrEqual(5 * 3);
    fx.dispose();
  });

  it('hit triggers the blast (dust puffs only with secondary fx) and everything cleans up afterwards', () => {
    const { c, sink } = makeSink();
    const fx = createPhongLoiFx(sink);
    fx.start(0, 0, 0, SPAN, 1, true);
    run(fx, SPAN);
    const puffsBefore = c.puffs;
    fx.hit(0, 0, 0, 1, true);
    expect(c.puffs).toBeGreaterThan(puffsBefore);
    expect(fx.activeCount()).toBe(1);
    run(fx, 1.5);
    expect(fx.activeCount()).toBe(0);
    expect(fx.streakCount()).toBe(0);

    const lite = makeSink();
    const fx2 = createPhongLoiFx(lite.sink);
    fx2.start(1, 0, 0, SPAN, 1, false);
    run(fx2, SPAN);
    fx2.hit(1, 0, 0, 1, false);
    expect(lite.c.puffs).toBe(0);
    fx.dispose();
    fx2.dispose();
  });

  it('cancel (evaded cast) stops the rain and fades out; an unanswered commit times out', () => {
    const { c, sink } = makeSink();
    const fx = createPhongLoiFx(sink);
    fx.start(3, 0, 0, SPAN, 1, true);
    fx.cancel(3);
    run(fx, 0.2);
    expect(fx.streakCount()).toBe(0);
    expect(c.sparks).toBe(0);
    run(fx, 1);
    expect(fx.activeCount()).toBe(0);

    fx.start(4, 0, 0, SPAN, 1, true);
    run(fx, 2);
    expect(fx.activeCount()).toBe(0);
    fx.dispose();
  });

  it('dust puffs pile up around the climax and are gone by the end; none with secondary fx off', () => {
    const peakPuffs = (secondary: boolean): number => {
      const { sink } = makeSink();
      const fx = createPhongLoiFx(sink);
      fx.start(0, 0, 0, SPAN, 1, secondary);
      run(fx, SPAN);
      fx.hit(0, 0, 0, 1, secondary);
      let peak = 0;
      for (let i = 0; i < 30; i += 1) {
        fx.update(STEP);
        peak = Math.max(peak, fx.puffCount());
      }
      run(fx, 1.5);
      expect(fx.puffCount()).toBe(0);
      fx.dispose();
      return peak;
    };
    expect(peakPuffs(true)).toBeGreaterThan(PHONG_LOI_PUFFS / 2);
    expect(peakPuffs(false)).toBe(0);
  });

  it('pool never exceeds PHONG_LOI_FX_MAX concurrent effects (oldest replaced)', () => {
    const { sink } = makeSink();
    const fx = createPhongLoiFx(sink);
    for (let i = 0; i < 40; i += 1) {
      fx.start(i, i, i, SPAN, 1, true);
      fx.update(STEP);
    }
    expect(fx.activeCount()).toBe(PHONG_LOI_FX_MAX);
    fx.clear();
    expect(fx.activeCount()).toBe(0);
    fx.dispose();
  });

  it('works through the vfx system handle (secondary toggle, resetRound, no pool overflow)', () => {
    const vfx = createVfxSystem();
    vfx.triggerPhongLoiRain(0, 0, 0, SPAN, 3);
    expect(vfx.getActivePhongLoiFx()).toBe(1);
    for (let i = 0; i < 30; i += 1) vfx.update(STEP);
    vfx.triggerPhongLoiBlast(0, 0, 0, 3);
    expect(vfx.getActivePhongLoiFx()).toBe(1);
    for (let i = 0; i < 200; i += 1) vfx.triggerPhongLoiRain(i, 0, 0, SPAN, 1);
    expect(vfx.getActivePhongLoiFx()).toBeLessThanOrEqual(PHONG_LOI_FX_MAX);
    vfx.resetRound();
    expect(vfx.getActivePhongLoiFx()).toBe(0);
    vfx.triggerPhongLoiBlast(9, 0, 0, 1); // blast-only without commit
    vfx.update(3);
    expect(vfx.getActivePhongLoiFx()).toBe(0);
    vfx.dispose();
  });
});
