import { describe, expect, it } from 'vitest';
import {
  MINION_PORTRAIT_KINDS,
  STRUCTURE_PORTRAIT_TIERS,
  minionPortraitKey,
  resolveTargetPortraitUrl,
  structurePortraitKey,
  targetPortraitKey,
  type TargetPortraitRef,
} from '../portraits/objectPortraitKeys';
import { createTamLoWorld } from '../../sim';
import { createTamLoMinion } from '../../sim/tamLo/tamLo';
import { createTamLoFeedTracker } from '../../ui/tamLoKillFeed';
import type { SimEvent } from '../../sim/types';

describe('18c object portrait keys', () => {
  it('keys encode type + team and are all distinct', () => {
    const keys = new Set<string>();
    for (const team of [0, 1] as const) {
      for (const k of MINION_PORTRAIT_KINDS) keys.add(minionPortraitKey(k, team));
      for (const tier of STRUCTURE_PORTRAIT_TIERS) keys.add(structurePortraitKey(tier, team));
    }
    expect(keys.size).toBe(2 * (MINION_PORTRAIT_KINDS.length + STRUCTURE_PORTRAIT_TIERS.length));
    expect(minionPortraitKey('melee', 1)).toBe('minion:melee:1');
    expect(structurePortraitKey('inner', 0)).toBe('structure:inner:0');
  });

  it('target card picks the right key for minions / structures / bosses and never a hero image for a non-hero', () => {
    const heroes = new Map<number, string | null>([[1, 'HERO1'], [2, 'HERO2'], [900, 'BOSS']]);
    const objects = new Map<string, string>([
      [minionPortraitKey('melee', 1), 'RED_MELEE'],
      [structurePortraitKey('outer', 1), 'RED_OUTER'],
    ]);
    const red: TargetPortraitRef = { kind: 'minion', minionKind: 'melee', teamId: 1 };
    expect(targetPortraitKey(red)).toBe('minion:melee:1');
    expect(resolveTargetPortraitUrl(red, heroes, objects)).toBe('RED_MELEE');
    expect(resolveTargetPortraitUrl({ kind: 'structure', tier: 'outer', teamId: 1 }, heroes, objects)).toBe('RED_OUTER');
    // not ready -> null (empty frame), never a hero / other-team / other-type image
    expect(resolveTargetPortraitUrl({ kind: 'minion', minionKind: 'ranged', teamId: 1 }, heroes, objects)).toBeNull();
    expect(resolveTargetPortraitUrl({ kind: 'minion', minionKind: 'melee', teamId: 0 }, heroes, objects)).toBeNull();
    expect(resolveTargetPortraitUrl({ kind: 'structure', tier: 'nexus', teamId: 1 }, heroes, objects)).toBeNull();
    expect(resolveTargetPortraitUrl({ kind: 'structure', tier: 'outer', teamId: 1 }, heroes, new Map())).toBeNull();
    // heroes / bosses use their own fighter id only
    expect(resolveTargetPortraitUrl({ kind: 'hero', id: 2 }, heroes, objects)).toBe('HERO2');
    expect(resolveTargetPortraitUrl({ kind: 'boss', id: 900 }, heroes, objects)).toBe('BOSS');
    expect(resolveTargetPortraitUrl({ kind: 'boss', id: 901 }, heroes, objects)).toBeNull();
    expect(resolveTargetPortraitUrl({ kind: 'hero', id: 77 }, heroes, objects)).toBeNull();
  });

  it('kill feed rows carry the killer tower / minion portrait key and the destroyed structure key', () => {
    const world = createTamLoWorld({ seed: 44 });
    world.phase = 'fighting';
    const death = (tick: number, actor: number, killerId: number | null): SimEvent => ({ type: 'death', tick, actor, killerId });
    const tr = createTamLoFeedTracker();
    const tower = world.structures.find((s) => s.teamId === 1 && s.tier === 'inner')!;
    const m = createTamLoMinion(world.tamLo!.nextMinionId++, 'ranged', 'mid', 1, 0, 0, 0, 0);
    world.minions.push(m);
    const u = tr.process([death(10, 0, tower.id), death(11, 1, m.id)], world, 0);
    expect(u.rows[0]).toMatchObject({ killerIcon: 'tower', killerObjectKey: 'structure:inner:1' });
    expect(u.rows[1]).toMatchObject({ killerIcon: 'minion', killerObjectKey: 'minion:ranged:1' });
    const blueOuter = world.structures.find((s) => s.teamId === 0 && s.tier === 'outer')!;
    const u2 = tr.process([death(20, blueOuter.id, null)], world, 0);
    expect(u2.rows[0]).toMatchObject({ kind: 'structure', teamId: 1, structureKey: 'structure:outer:0' });
  });
});
