import { describe, expect, it } from 'vitest';
import type { FighterInit } from '../../sim/types';
import { createWorld } from '../../sim/world';
import { stickVector, touchButtonSlot } from '../../ui/TouchControls';
import { pickTouchAttackTarget, pickTouchSwitchTarget } from '../input';
import { createTouchStick, STICK_INTERVAL_TICKS, STICK_LOOKAHEAD_M, STICK_YIELD_TICKS, stickMovePoint } from '../touchStick';

function duel(enemies: Array<{ x: number; z: number }>) {
  return createWorld({
    seed: 38,
    config: { mode: 'theLucChien', tlcWaitTicks: 0 },
    fighters: [{ id: 0, teamId: 0, x: 0, z: 0 }, ...enemies.map((e, i) => ({ id: i + 1, teamId: 1 as const, ...e }))] as unknown as [FighterInit, FighterInit],
  });
}

describe('38 touch controls', () => {
  it('stick vector: dead zone, linear, capped at 1', () => {
    expect(stickVector(5, 0, 60)).toBeNull();
    expect(stickVector(30, 0, 60)).toEqual({ x: 0.5, y: 0 });
    const far = stickVector(300, 400, 60)!;
    expect(Math.hypot(far.x, far.y)).toBeCloseTo(1);
  });

  it('button slots: no two buttons overlap, none leaves the screen', () => {
    const d = [20, 16, 16, 16, 12.5, 12.5, 12.5, 12.5, 12.5];
    const at = d.map((_, i) => touchButtonSlot(i));
    at.forEach(([x, y], i) => {
      expect(Math.min(x, y) - d[i]! / 2).toBeGreaterThan(1);
      for (let j = 0; j < i; j += 1) expect(Math.hypot(x - at[j]![0], y - at[j]![1])).toBeGreaterThan((d[i]! + d[j]!) / 2 + 1);
    });
  });

  it('held stick re-sends every interval and stops the hero on release', () => {
    const w = duel([{ x: 20, z: 0 }]);
    const me = w.fighters[0]!;
    const s = createTouchStick();
    s.set({ x: 1, z: 0 });
    expect(s.step(w, me, 100)).toEqual({ x: STICK_LOOKAHEAD_M, z: 0 });
    expect(s.step(w, me, 101)).toBeNull();
    expect(s.step(w, me, 100 + STICK_INTERVAL_TICKS)).not.toBeNull();
    s.set(null);
    expect(s.step(w, me, 110)).toEqual({ x: me.x, z: me.z });
    expect(s.step(w, me, 111)).toBeNull();
  });

  it('a stick that stays held never breaks an attack; a flick or a new push moves at once', () => {
    const w = duel([{ x: 20, z: 0 }]);
    const me = w.fighters[0]!;
    const s = createTouchStick();
    s.set({ x: 1, z: 0 });
    s.step(w, me, 100);
    s.onAction();
    for (let t = 101; t < 100 + STICK_YIELD_TICKS; t += 1) expect(s.step(w, me, t)).toBeNull();
    me.cast = { skillId: 'daoPhap' } as unknown as typeof me.cast;
    for (let t = 125; t < 200; t += 1) {
      s.set({ x: 1, z: 0.3 });
      expect(s.step(w, me, t)).toBeNull();
    }
    s.set({ x: -1, z: 0 });
    expect(s.step(w, me, 200)).toEqual({ x: -STICK_LOOKAHEAD_M, z: 0 });
    expect(s.step(w, me, 210)).toBeNull();
    // Releasing during a cast must not send the stop order (it would cancel the cast).
    s.set(null);
    expect(s.step(w, me, 211)).toBeNull();
    s.set({ x: 0, z: 1 });
    expect(s.step(w, me, 212)).not.toBeNull();
    me.cast = null;
    expect(s.step(w, me, 230)).not.toBeNull();
  });

  it('Tam Lộ: the move point never crosses a wall (edge of the map)', () => {
    const p = stickMovePoint(true, { x: -74, z: -74 }, { x: -1, z: 0 });
    expect(Math.hypot(p.x + 74, p.z + 74)).toBeLessThanOrEqual(STICK_LOOKAHEAD_M + 1e-6);
    expect(stickMovePoint(false, { x: 0, z: 0 }, { x: 0, z: 1 })).toEqual({ x: 0, z: STICK_LOOKAHEAD_M });
  });

  it('target button: the nearest hero in reach always wins and stays picked; out of reach it steps through', () => {
    const w = duel([{ x: 6, z: 0 }, { x: 3, z: 0 }]);
    expect(pickTouchSwitchTarget(w, 0)?.id).toBe(2);
    w.fighters[0]!.targetId = 2;
    expect(pickTouchSwitchTarget(w, 0)?.id).toBe(2);
    w.fighters[1]!.x = 2;
    expect(pickTouchSwitchTarget(w, 0)?.id).toBe(1);
    w.fighters[1]!.x = 20;
    w.fighters[2]!.x = 18;
    expect(pickTouchSwitchTarget(w, 0)?.id).toBe(1);
  });

  it('attack button keeps the current target, else takes the nearest enemy', () => {
    const w = duel([{ x: 6, z: 0 }, { x: 3, z: 0 }]);
    expect(pickTouchAttackTarget(w, 0)?.id).toBe(2);
    w.fighters[0]!.targetId = 1;
    expect(pickTouchAttackTarget(w, 0)?.id).toBe(1);
    w.fighters[1]!.state = 'dead';
    w.fighters[1]!.hp = 0;
    expect(pickTouchAttackTarget(w, 0)?.id).toBe(2);
  });
});
