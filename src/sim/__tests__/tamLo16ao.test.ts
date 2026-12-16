import { describe, expect, it } from 'vitest';
import {
  compressConfigOverrides,
  compressSnapshot,
  decompressConfigOverrides,
  decompressSnapshot,
  type WireFighterInit,
} from '../../net/protocol';
import { pickPriorityClass, selectBestPickCandidate, selectNextEnemyTarget } from '../../game/input';
import { handleTargetCommand, resolveTarget } from '../combat';
import { findNearestEnemy } from '../entity';
import { isActorVisibleToTeam, recomputeTamLoVision, revealActorToTeam } from '../tamLo/vision';
import { minimapPxToWorld, worldToMinimapPx, TAM_LO_MINIMAP_SIZE_PX } from '../../ui/TamLoMinimap';
import {
  TAM_LO_FIRST_WAVE_TICKS,
  TAM_LO_STRUCTURES,
  createTamLoWorld,
  hashWorld,
  restoreWorld,
  snapshotWorld,
  step,
} from '../index';
import {
  TAM_LO_BARRACKS_HP,
  TAM_LO_BARRACKS_RESPAWN_TICKS,
  TAM_LO_BUSHES,
  TAM_LO_NEXUS_RADIUS,
  TAM_LO_OBSTACLES,
  TAM_LO_TOWER_RADIUS,
  TAM_LO_TOWER_RANGE,
} from '../tamLo/mapConfig';
import { applyDamageToStructure, createTamLoMinion, nearestPointOnLane } from '../tamLo/tamLo';
import type { SimEvent, TamLoLaneId, TeamId, World } from '../types';

function makeWorld(seed = 1818): World {
  const world = createTamLoWorld({
    seed,
    config: { balance: 'v1' },
    players: [
      { name: 'A0', characterId: 'cungThu', teamId: 0 },
      { name: 'A1', characterId: 'ninja', teamId: 0 },
      { name: 'B0', characterId: 'cungThu', teamId: 1 },
      { name: 'B1', characterId: 'ninja', teamId: 1 },
    ],
  });
  for (let i = 0; i < 400 && world.phase !== 'fighting'; i += 1) step(world);
  expect(world.phase).toBe('fighting');
  return world;
}

const barracksOf = (w: Pick<World, 'structures'>, team: TeamId, lane: TamLoLaneId) =>
  w.structures.find((s) => s.structureKind === 'barracks' && s.teamId === team && s.lane === lane)!;

function runTicks(world: World, n: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < n; i += 1) out.push(...step(world));
  return out;
}

const OUTER: Record<number, readonly [number, number]> = {
  200: [-71, 9],
  202: [-30.54, -23.46],
  204: [9, -61],
  207: [-9, 61],
  209: [30.54, 23.46],
  211: [71, -9],
};

describe('16ao outer towers on the right edge of the lane', () => {
  it('uses the new coordinates and stays point-symmetric', () => {
    for (const [id, [x, z]] of Object.entries(OUTER)) {
      const s = TAM_LO_STRUCTURES.find((d) => d.id === Number(id))!;
      expect(s.x).toBeCloseTo(x, 9);
      expect(s.z).toBeCloseTo(z, 9);
    }
    for (const [a, b] of [[200, 211], [202, 209], [204, 207]] as const) {
      const sa = TAM_LO_STRUCTURES.find((d) => d.id === a)!;
      const sb = TAM_LO_STRUCTURES.find((d) => d.id === b)!;
      expect(sb.x).toBeCloseTo(-sa.x, 9);
      expect(sb.z).toBeCloseTo(-sa.z, 9);
    }
  });

  it('towers sit 5m off the lane centreline, leave the lane centre free, still cover the lane, and overlap no obstacle or bush', () => {
    for (const id of Object.keys(OUTER).map(Number)) {
      const s = TAM_LO_STRUCTURES.find((d) => d.id === id)!;
      const lane = s.lane as TamLoLaneId;
      const near = nearestPointOnLane(s.x, s.z, lane);
      expect(near.dist).toBeCloseTo(5, 1);
      // lane centreline passes clear of the tower body (minion radius 0.38)
      expect(near.dist).toBeGreaterThan(s.radius + 0.38 + 1);
      // the tower's range reaches the centreline of the lane
      expect(near.dist).toBeLessThan(TAM_LO_TOWER_RANGE);
      for (const o of TAM_LO_OBSTACLES) expect(Math.hypot(o.x - s.x, o.z - s.z)).toBeGreaterThan(o.r + s.radius);
      for (const b of TAM_LO_BUSHES) for (const c of b.circles) expect(Math.hypot(c.x - s.x, c.z - s.z)).toBeGreaterThan(c.r + s.radius);
    }
  });
});

describe('16ao click priority', () => {
  it('hero > brute > normal minion (siege too) > structure, regardless of depth', () => {
    const world = makeWorld();
    const hero = world.fighters[2]!;
    const brute = createTamLoMinion(5001, 'brute', 'top', 1, 0, 0, 0, 0);
    const melee = createTamLoMinion(5002, 'melee', 'top', 1, 0, 0, 0, 0);
    const siege = createTamLoMinion(5003, 'siege', 'top', 1, 0, 0, 0, 0);
    const tower = world.structures[0]!;
    expect(pickPriorityClass(hero)).toBe(0);
    expect(pickPriorityClass(brute)).toBe(1);
    expect(pickPriorityClass(melee)).toBe(2);
    expect(pickPriorityClass(siege)).toBe(2);
    expect(pickPriorityClass(tower)).toBe(3);
    const c = (fighter: Parameters<typeof pickPriorityClass>[0], depth: number, rayPerpDist = 0.1) => ({ fighter, depth, rayPerpDist });
    // Nearest-to-camera is the structure, yet the hero wins.
    expect(selectBestPickCandidate([c(tower, 5), c(melee, 8), c(brute, 9), c(hero, 20)])).toBe(hero);
    expect(selectBestPickCandidate([c(tower, 5), c(melee, 8), c(brute, 20)])).toBe(brute);
    expect(selectBestPickCandidate([c(tower, 5), c(siege, 20), c(melee, 22)])).toBe(siege);
    expect(selectBestPickCandidate([c(tower, 5), c(melee, 8)])).toBe(melee);
    expect(selectBestPickCandidate([c(tower, 5)])).toBe(tower);
    expect(selectBestPickCandidate([])).toBeNull();
    // Same class keeps the depth rule.
    expect(selectBestPickCandidate([c(melee, 12), c(siege, 8.5)])).toBe(siege);
  });
});

describe('16ao barracks respawn', () => {
  it('respawns at full HP 8640 ticks (180s real) after being destroyed; brutes only while it is down', () => {
    expect(TAM_LO_BARRACKS_RESPAWN_TICKS).toBe(8640);
    const world = makeWorld();
    const b = barracksOf(world, 0, 'top');
    world.structures.find((s) => s.tier === 'inner' && s.teamId === 0 && s.lane === 'top')!.hp = 0;
    b.hp = 10;
    applyDamageToStructure(world, b, 2, 999, []);
    expect(b.hp).toBe(0);
    expect(b.respawnTicks).toBe(8640);

    // Wave 1 (tick ~960): barracks down -> the enemy gets 2 brutes on that lane.
    runTicks(world, TAM_LO_FIRST_WAVE_TICKS + 1 - world.tamLo!.elapsedTicks);
    expect(world.minions.filter((m) => m.minionKind === 'brute' && m.teamId === 1 && m.lane === 'top')).toHaveLength(2);

  });

  it('exact timer, full HP, no brutes on the next wave, snapshot/wire/hash stay in sync', { timeout: 30000 }, () => {
    const world = makeWorld(777);
    const b = barracksOf(world, 1, 'mid');
    const startTick = world.tick;
    world.structures.find((x) => x.tier === 'inner' && x.teamId === 1 && x.lane === 'mid')!.hp = 0;
    b.hp = 1;
    applyDamageToStructure(world, b, 0, 5, []);
    expect(b.hp).toBe(0);
    runTicks(world, 8639);
    expect(b.hp).toBe(0);
    expect(b.respawnTicks).toBe(1);

    // wire roundtrip mid-timer
    const roster: WireFighterInit[] = world.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, characterId: f.characterId, tier: f.tier, isBot: f.tier !== 'human' }));
    const restored = restoreWorld(
      decompressSnapshot(
        compressSnapshot(snapshotWorld(world), roster),
        decompressConfigOverrides(compressConfigOverrides(world.config)),
        roster,
      ),
    );
    expect(barracksOf(restored, 1, 'mid').respawnTicks).toBe(1);
    expect(hashWorld(restored)).toBe(hashWorld(world));

    runTicks(world, 1);
    runTicks(restored, 1);
    expect(world.tick - startTick).toBe(8640);
    expect(b.hp).toBe(TAM_LO_BARRACKS_HP);
    expect(b.respawnTicks).toBe(0);
    expect(barracksOf(restored, 1, 'mid').hp).toBe(TAM_LO_BARRACKS_HP);
    expect(hashWorld(restored)).toBe(hashWorld(world));

    // The next wave after the rebuild spawns no new brutes at all (every barracks is alive again).
    const bruteIds = new Set(world.minions.filter((m) => m.minionKind === 'brute').map((m) => m.id));
    const waveBefore = world.tamLo!.waveCount;
    for (let i = 0; i < 1300 && world.tamLo!.waveCount === waveBefore; i += 1) step(world);
    expect(world.tamLo!.waveCount).toBe(waveBefore + 1);
    expect(world.minions.filter((m) => m.minionKind === 'brute' && !bruteIds.has(m.id))).toHaveLength(0);
  });

  it('a barracks that was never killed never gets a respawn timer', () => {
    const world = makeWorld();
    runTicks(world, 100);
    for (const s of world.structures) expect(s.respawnTicks).toBe(0);
  });
});

describe('16ao structure size', () => {
  it('bodies are 25% smaller', () => {
    expect(TAM_LO_TOWER_RADIUS).toBeCloseTo(1.5 * 0.75, 9);
    expect(TAM_LO_NEXUS_RADIUS).toBeCloseTo(3.0 * 0.75, 9);
  });
});

describe('16ao minimap', () => {
  it('is 270px and click-to-move maps back to the clicked world point for both team orientations', () => {
    expect(TAM_LO_MINIMAP_SIZE_PX).toBe(270);
    for (const team of [0, 1] as const) {
      const p = worldToMinimapPx(31, -22, TAM_LO_MINIMAP_SIZE_PX, 80, team);
      const w = minimapPxToWorld(p.px, p.py, TAM_LO_MINIMAP_SIZE_PX, 80, team);
      expect(w.x).toBeCloseTo(31, 6);
      expect(w.z).toBeCloseTo(-22, 6);
    }
  });
});

describe('16ao auto-target only visible enemies', () => {
  it('an enemy hidden in a brush next to the hero is never auto-targeted; once revealed it is', () => {
    const world = makeWorld(909);
    const bush = TAM_LO_BUSHES[0]!;
    const c0 = bush.circles[0]!;
    const hero = world.fighters.find((f) => f.id === 0)!;
    const hidden = world.fighters.find((f) => f.teamId === 1)!;
    for (const f of world.fighters) {
      f.x = f.teamId === 0 ? -74 : 74;
      f.z = f.teamId === 0 ? -74 : 74;
    }
    hidden.x = c0.x;
    hidden.z = c0.z;
    hero.x = c0.x - c0.r - 1.5;
    hero.z = c0.z - c0.r - 1.5;
    hero.targetId = null;
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, hidden, 0)).toBe(false);

    // sim-side auto-acquisition / nearest-enemy / Tab cycling / explicit command all skip it
    expect(findNearestEnemy(world, hero)?.id).not.toBe(hidden.id);
    expect(resolveTarget(world, hero)?.id).not.toBe(hidden.id);
    hero.targetId = null;
    expect(selectNextEnemyTarget(world, hero.id)?.id).not.toBe(hidden.id);
    handleTargetCommand(world, hero, hidden.id);
    expect(hero.targetId).not.toBe(hidden.id);

    // reveal it (e.g. damage / enemy unit in the same brush) -> it is the nearest enemy again
    revealActorToTeam(world, hidden, 0);
    expect(isActorVisibleToTeam(world, hidden, 0)).toBe(true);
    hero.targetId = null;
    expect(findNearestEnemy(world, hero)?.id).toBe(hidden.id);
    expect(resolveTarget(world, hero)?.id).toBe(hidden.id);
    hero.targetId = null;
    expect(selectNextEnemyTarget(world, hero.id)?.id).toBe(hidden.id);
  });
});

describe('16ao auto-target only within 15m', () => {
  it('a visible enemy 16m away is not auto-targeted; at 14m it is', () => {
    const world = makeWorld(915);
    const hero = world.fighters.find((f) => f.id === 0)!;
    const enemy = world.fighters.find((f) => f.teamId === 1)!;
    for (const f of world.fighters) {
      f.x = f.teamId === 0 ? -74 : 74;
      f.z = f.teamId === 0 ? -74 : 74;
    }
    world.minions.length = 0;
    hero.x = 0;
    hero.z = 0;
    enemy.x = 16;
    enemy.z = 0;
    revealActorToTeam(world, enemy, 0);
    hero.targetId = null;
    expect(isActorVisibleToTeam(world, enemy, 0)).toBe(true);
    expect(findNearestEnemy(world, hero)).toBeNull();
    expect(resolveTarget(world, hero)).toBeNull();
    expect(selectNextEnemyTarget(world, hero.id)).toBeNull();

    enemy.x = 14;
    revealActorToTeam(world, enemy, 0);
    hero.targetId = null;
    expect(findNearestEnemy(world, hero)?.id).toBe(enemy.id);
    hero.targetId = null;
    expect(selectNextEnemyTarget(world, hero.id)?.id).toBe(enemy.id);
  });
});
