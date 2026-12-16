import { describe, expect, it } from 'vitest';
import {
  compressConfigOverrides,
  compressSnapshot,
  decompressConfigOverrides,
  decompressSnapshot,
  type WireFighterInit,
} from '../../net/protocol';
import { finalizeFighterDeath } from '../combat';
import { bossExtraRadius } from '../entity';
import {
  TAM_LO_FIRST_WAVE_TICKS,
  TAM_LO_LANE_POLYLINES,
  TAM_LO_MELEE_DMG,
  TAM_LO_MELEE_HP,
  TAM_LO_STRUCTURES,
  TAM_LO_TICKS_PER_REAL_SEC,
  createTamLoWorld,
  findFighter,
  hashWorld,
  isStructureInvulnerable,
  restoreWorld,
  snapshotWorld,
  step,
  tamLoRespawnTicks,
} from '../index';
import {
  TAM_LO_BARRACKS_GOLD,
  TAM_LO_BARRACKS_HP,
  TAM_LO_BARRACKS_RADIUS,
  TAM_LO_BRUTE_SCALE,
  TAM_LO_NEXUS_RADIUS,
  TAM_LO_TOWER_RADIUS,
  TAM_LO_TOWER_RANGE,
} from '../tamLo/mapConfig';
import { applyDamageToStructure, nearestPointOnLane } from '../tamLo/tamLo';
import { TAM_LO_XP_BRUTE, tamLoMinionXp } from '../tamLo/levels';
import { tamLoMinionGold } from '../tamLo/economy';
import type { SimEvent, TamLoLaneId, TeamId, World } from '../types';

function makeWorld(seed = 1717): World {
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
const innerOf = (w: Pick<World, 'structures'>, team: TeamId, lane: TamLoLaneId) =>
  w.structures.find((s) => s.tier === 'inner' && s.teamId === team && s.lane === lane)!;

function runUntilTick(world: World, tick: number): SimEvent[] {
  const out: SimEvent[] = [];
  while (world.tick < tick) out.push(...step(world));
  return out;
}

describe('16an barracks (nhà lính)', () => {
  it('6 barracks, 15000 HP, Tổng đàn model at 50% (radius), never shoot', () => {
    const world = makeWorld();
    const all = world.structures.filter((s) => s.structureKind === 'barracks');
    expect(all).toHaveLength(6);
    expect(TAM_LO_BARRACKS_HP).toBe(15000);
    expect(TAM_LO_BARRACKS_RADIUS).toBeCloseTo(TAM_LO_NEXUS_RADIUS * 0.5, 9);
    for (const b of all) {
      expect(b.maxHp).toBe(15000);
      expect(b.radius).toBe(TAM_LO_BARRACKS_RADIUS);
      expect(b.attackRange).toBe(0);
    }
    for (const team of [0, 1] as const) {
      for (const lane of ['top', 'mid', 'bot'] as const) expect(barracksOf(world, team, lane)).toBeDefined();
    }
  });

  it('stands on the lane path, behind the lane inner tower, whole footprint inside the tower range ring, no overlap', () => {
    for (const def of TAM_LO_STRUCTURES.filter((s) => s.structureKind === 'barracks')) {
      const lane = def.lane as TamLoLaneId;
      // On the lane centreline.
      const onLane = nearestPointOnLane(def.x, def.z, lane);
      expect(onLane.dist).toBeLessThan(0.05);
      const inner = TAM_LO_STRUCTURES.find((s) => s.tier === 'inner' && s.teamId === def.teamId && s.lane === lane)!;
      const nexus = TAM_LO_STRUCTURES.find((s) => s.structureKind === 'nexus' && s.teamId === def.teamId)!;
      const d = Math.hypot(def.x - inner.x, def.z - inner.z);
      // Footprint inside the inner tower's attack range + tower body radius.
      expect(d + def.radius).toBeLessThanOrEqual(TAM_LO_TOWER_RANGE + TAM_LO_TOWER_RADIUS);
      // Not overlapping the tower; between the tower and the Tổng đàn (closer to the nexus than the tower is).
      expect(d).toBeGreaterThanOrEqual(inner.radius + def.radius);
      expect(Math.hypot(def.x - nexus.x, def.z - nexus.z)).toBeLessThan(Math.hypot(inner.x - nexus.x, inner.z - nexus.z));
      // 7-8m behind the tower.
      expect(d).toBeGreaterThanOrEqual(7);
      expect(d).toBeLessThanOrEqual(8);
    }
    // Mirror symmetry team 0 <-> team 1 (lane top <-> bot).
    for (const b0 of TAM_LO_STRUCTURES.filter((s) => s.structureKind === 'barracks' && s.teamId === 0)) {
      const lane1: TamLoLaneId = b0.lane === 'top' ? 'bot' : b0.lane === 'bot' ? 'top' : 'mid';
      const b1 = TAM_LO_STRUCTURES.find((s) => s.structureKind === 'barracks' && s.teamId === 1 && s.lane === lane1)!;
      expect(b1.x).toBeCloseTo(-b0.x, 9);
      expect(b1.z).toBeCloseTo(-b0.z, 9);
    }
    void TAM_LO_LANE_POLYLINES;
  });

  it('is invulnerable until the same lane inner tower falls', () => {
    const world = makeWorld();
    const b = barracksOf(world, 1, 'top');
    expect(isStructureInvulnerable(world, b)).toBe(true);
    const ev: SimEvent[] = [];
    applyDamageToStructure(world, b, 0, 5000, ev);
    expect(b.hp).toBe(b.maxHp);
    // Another lane's inner tower is irrelevant.
    innerOf(world, 1, 'mid').hp = 0;
    expect(isStructureInvulnerable(world, b)).toBe(true);
    innerOf(world, 1, 'top').hp = 0;
    expect(isStructureInvulnerable(world, b)).toBe(false);
    applyDamageToStructure(world, b, 0, 5000, ev);
    expect(b.hp).toBe(b.maxHp - 5000);
    // 18d: the Tổng đàn opens only while at least one of its team's barracks is down.
    const nexus = world.structures.find((s) => s.structureKind === 'nexus' && s.teamId === 1)!;
    expect(isStructureInvulnerable(world, nexus)).toBe(true);
    b.hp = 0;
    expect(isStructureInvulnerable(world, nexus)).toBe(false);
  });

  it('last hit pays 250 gold to the killer hero and a 150 XP pool; a minion/tower kill pays nobody', () => {
    const world = makeWorld();
    innerOf(world, 1, 'top').hp = 0;
    const b = barracksOf(world, 1, 'top');
    const killer = findFighter(world, 0)!;
    const mate = findFighter(world, 1)!;
    killer.x = b.x;
    killer.z = b.z - 3;
    mate.x = b.x;
    mate.z = b.z - 4;
    const gold0 = killer.inv.gold;
    const goldMate = mate.inv.gold;
    const xp0 = killer.xp + mate.xp;
    const ev: SimEvent[] = [];
    b.hp = 10;
    applyDamageToStructure(world, b, killer.id, 999, ev);
    expect(b.hp).toBe(0);
    expect(killer.inv.gold - gold0).toBe(TAM_LO_BARRACKS_GOLD);
    expect(mate.inv.gold).toBe(goldMate);
    expect(killer.xp + mate.xp - xp0).toBe(150);
    expect(killer.xp).toBeGreaterThan(mate.xp);

    const world2 = makeWorld();
    innerOf(world2, 1, 'top').hp = 0;
    const b2 = barracksOf(world2, 1, 'top');
    const gold1 = world2.fighters.map((f) => f.inv.gold);
    b2.hp = 10;
    applyDamageToStructure(world2, b2, 1005, 999, []); // minion id
    expect(world2.fighters.map((f) => f.inv.gold)).toEqual(gold1);
  });

  it('destroying team A barracks on lane L gives team B 2 brutes (hp x4, dmg x2.2, body x1.3) on lane L only, from the next wave', () => {
    const world = makeWorld();
    const b = barracksOf(world, 0, 'top');
    // Before the first wave: nothing special. Destroy the blue top barracks.
    b.hp = 0;
    runUntilTick(world, world.tick + 1);
    const w1Tick = TAM_LO_FIRST_WAVE_TICKS;
    runUntilTick(world, w1Tick - world.tamLo!.elapsedTicks + world.tick + 1);
    const brutes = world.minions.filter((m) => m.minionKind === 'brute');
    expect(brutes).toHaveLength(2);
    for (const m of brutes) {
      expect(m.teamId).toBe(1);
      expect(m.lane).toBe('top');
      expect(m.maxHp).toBe(TAM_LO_MELEE_HP * 4);
      expect(m.dmg).toBe(Math.round(TAM_LO_MELEE_DMG * 2.2));
      expect(m.maxHp).toBe(1800);
      expect(m.dmg).toBe(22);
      expect(m.radius).toBeCloseTo(0.38 * TAM_LO_BRUTE_SCALE, 9);
      expect(m.attackRange).toBe(1.5);
      expect(m.characterId).toBe('minionMelee');
    }
    // Normal wave composition is untouched (3 melee + 2 ranged per team per lane).
    expect(world.minions.filter((m) => m.teamId === 1 && m.lane === 'top' && m.minionKind === 'melee')).toHaveLength(3);
    expect(world.minions.filter((m) => m.teamId === 0 && m.minionKind === 'brute')).toHaveLength(0);
    expect(world.minions.filter((m) => m.lane !== 'top' && m.minionKind === 'brute')).toHaveLength(0);
    expect(tamLoMinionGold('brute')).toBe(40);
    expect(tamLoMinionXp('brute')).toBe(TAM_LO_XP_BRUTE);
    expect(TAM_LO_XP_BRUTE).toBe(90);
  });

  it('barracks never attack a hero standing next to them (no tower fire)', () => {
    const world = makeWorld();
    const b = barracksOf(world, 1, 'mid');
    innerOf(world, 1, 'mid').hp = 0;
    const hero = findFighter(world, 0)!;
    hero.x = b.x - 3;
    hero.z = b.z - 3;
    const hp0 = hero.hp;
    for (let i = 0; i < 300; i += 1) step(world);
    expect(b.targetId).toBeNull();
    expect(b.attackCooldown).toBe(0);
    expect(hero.hp).toBe(hp0);
  });

  it('own minions walk past their own barracks without getting stuck', () => {
    const world = makeWorld();
    // Clear the way of enemy interference: no heroes near, no enemy waves yet.
    runUntilTick(world, TAM_LO_FIRST_WAVE_TICKS + 60 * TAM_LO_TICKS_PER_REAL_SEC);
    for (const lane of ['top', 'mid', 'bot'] as const) {
      const b = barracksOf(world, 0, lane);
      const mine = world.minions.filter((m) => m.teamId === 0 && m.lane === lane && m.id < 1000 + 30);
      expect(mine.length).toBeGreaterThan(0);
      for (const m of mine) {
        // Every first-wave minion of that lane has gone past the barracks (progress along the lane > barracks).
        const past = lane === 'top' ? m.z > b.z + 2 : lane === 'bot' ? m.x > b.x + 2 : m.x > b.x + 2;
        expect(past).toBe(true);
      }
    }
  });
});

describe('16an respawn by level', () => {
  it('5s + 1.4s x (level - 1) real: level 1 = 5s, level 6 = 12s, level 18 = 28.8s', () => {
    expect(tamLoRespawnTicks(1)).toBe(5 * TAM_LO_TICKS_PER_REAL_SEC);
    expect(tamLoRespawnTicks(6)).toBe(12 * TAM_LO_TICKS_PER_REAL_SEC);
    expect(tamLoRespawnTicks(18)).toBe(Math.round(28.8 * TAM_LO_TICKS_PER_REAL_SEC));
    const world = makeWorld();
    const v = findFighter(world, 2)!;
    v.level = 9;
    finalizeFighterDeath(world, v, 0, []);
    expect(v.respawnTicks).toBe(tamLoRespawnTicks(9));
    // Match time no longer matters.
    world.tamLo!.elapsedTicks = 20 * 60 * TAM_LO_TICKS_PER_REAL_SEC;
    const v2 = findFighter(world, 3)!;
    v2.level = 1;
    finalizeFighterDeath(world, v2, 0, []);
    expect(v2.respawnTicks).toBe(5 * TAM_LO_TICKS_PER_REAL_SEC);
  });
});

describe('16an determinism + wire', () => {
  it('same seed + destroyed barracks -> same hash; snapshot/wire roundtrip keeps brutes and barracks HP', () => {
    const run = (): World => {
      const w = makeWorld(4242);
      barracksOf(w, 1, 'bot').hp = 0;
      runUntilTick(w, w.tick + TAM_LO_FIRST_WAVE_TICKS + 400);
      return w;
    };
    const a = run();
    const b = run();
    expect(hashWorld(a)).toBe(hashWorld(b));
    expect(a.minions.some((m) => m.minionKind === 'brute')).toBe(true);

    const snap = snapshotWorld(a);
    const roster: WireFighterInit[] = a.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, characterId: f.characterId, tier: f.tier, isBot: f.tier !== 'human' }));
    const wire = decompressSnapshot(
      compressSnapshot(snap, roster),
      decompressConfigOverrides(compressConfigOverrides(a.config)),
      roster,
    );
    const restored = restoreWorld(wire);
    expect(hashWorld(restored)).toBe(hashWorld(a));
    expect(restored.minions.filter((m) => m.minionKind === 'brute').map((m) => m.radius)).toEqual(
      a.minions.filter((m) => m.minionKind === 'brute').map((m) => m.radius),
    );
    expect(barracksOf(restored, 1, 'bot').hp).toBe(0);
    expect(barracksOf(restored, 0, 'top').hp).toBe(TAM_LO_BARRACKS_HP);
    // Continue both: still identical.
    runUntilTick(a, a.tick + 200);
    runUntilTick(restored, restored.tick + 200);
    expect(hashWorld(restored)).toBe(hashWorld(a));
    void bossExtraRadius;
  });
});
