import { describe, expect, it } from 'vitest';
import { MEDALLION_RADIUS, WARMUP_TICKS, WARMUP_ZONES } from '../config';
import { createWorld, hashWorld, step } from '../index';
import type { Command, FighterInit } from '../types';

function team(n: number): [FighterInit, FighterInit, ...FighterInit[]] {
  const l: FighterInit[] = [];
  for (let i = 0; i < n; i += 1) l.push({ id: i, teamId: 0 });
  for (let i = 0; i < n; i += 1) l.push({ id: n + i, teamId: 1 });
  return l as [FighterInit, FighterInit, ...FighterInit[]];
}

const mk = (n = 5) =>
  createWorld({ seed: 3, config: { countdownTicks: 0, warmupTicks: WARMUP_TICKS }, fighters: team(n) });

describe('warm-up phase', () => {
  it('zones are outside the medallion and inside the arena', () => {
    for (const z of WARMUP_ZONES) {
      const nx = Math.min(Math.abs(z.minX), Math.abs(z.maxX));
      expect(nx).toBeGreaterThan(MEDALLION_RADIUS);
      expect(Math.max(Math.abs(z.minX), Math.abs(z.maxX))).toBeLessThanOrEqual(19.5);
      expect(Math.max(Math.abs(z.minZ), Math.abs(z.maxZ))).toBeLessThanOrEqual(19.5);
    }
  });

  it('spawns every fighter inside own team zone, outside the circle, on opposite sides', () => {
    const w = mk();
    expect(w.phase).toBe('warmup');
    expect(w.phaseTicksLeft).toBe(300);
    for (const f of w.fighters) {
      const z = WARMUP_ZONES[f.teamId];
      expect(f.x).toBeGreaterThanOrEqual(z.minX);
      expect(f.x).toBeLessThanOrEqual(z.maxX);
      expect(f.z).toBeGreaterThanOrEqual(z.minZ);
      expect(f.z).toBeLessThanOrEqual(z.maxZ);
      expect(Math.hypot(f.x, f.z)).toBeGreaterThan(MEDALLION_RADIUS);
    }
  });

  it('allows movement but clamps to the team rectangle', () => {
    const w = mk(1);
    const cmd: Command = { actor: 0, type: 'move', x: 0, z: 0 };
    step(w, [cmd]);
    for (let i = 0; i < 200; i += 1) step(w, []);
    const f = w.fighters[0];
    expect(f.x).toBeCloseTo(WARMUP_ZONES[0].maxX, 5);
    expect(f.x).toBeLessThanOrEqual(WARMUP_ZONES[0].maxX);
  });

  it('blocks skills, targeting and potions', () => {
    const w = mk(1);
    const before = w.fighters[0].hp;
    step(w, [
      { actor: 0, type: 'target', targetId: 1 },
      { actor: 0, type: 'skill', skillId: 'phongLoi' },
      { actor: 0, type: 'potion', kind: 'hp' },
    ]);
    const f = w.fighters[0];
    expect(f.cast).toBeNull();
    expect(f.targetId).toBeNull();
    expect(f.hp).toBe(before);
    expect(f.cooldowns).toEqual({});
  });

  it('switches to fighting at exactly 300 ticks and is deterministic', () => {
    const a = mk(2);
    const b = mk(2);
    for (let i = 0; i < 299; i += 1) {
      step(a, i === 5 ? [{ actor: 0, type: 'move', x: -15, z: 3 }] : []);
      step(b, i === 5 ? [{ actor: 0, type: 'move', x: -15, z: 3 }] : []);
    }
    expect(a.phase).toBe('warmup');
    step(a, []);
    step(b, []);
    expect(a.phase).toBe('fighting');
    expect(a.tick).toBe(300);
    expect(hashWorld(a)).toBe(hashWorld(b));
    // skills work afterwards
    step(a, [{ actor: 0, type: 'target', targetId: 2 }]);
    expect(a.fighters[0].targetId).toBe(2);
  });

  it('re-enters warm-up at the next round start after 180 roundEnd ticks', () => {
    const w = mk(1);
    for (let i = 0; i < 300; i += 1) step(w, []);
    w.fighters[1].hp = 0;
    w.fighters[1].state = 'dead';
    step(w, []);
    expect(w.phase).toBe('roundEnd');
    expect(w.phaseTicksLeft).toBe(180);
    for (let i = 0; i < 179; i += 1) step(w, []);
    expect(w.phase).toBe('roundEnd');
    step(w, []);
    expect(w.phase).toBe('warmup');
    expect(w.phaseTicksLeft).toBe(300);
    expect(Math.abs(w.fighters[0].x)).toBeGreaterThan(MEDALLION_RADIUS);
  });
});
