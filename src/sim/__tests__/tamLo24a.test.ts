import { describe, expect, it } from 'vitest';
import { compressSnapshot, decodeCommand, decompressSnapshot, encodeCommand, normalizeCommand } from '../../net/protocol';
import { createTamLoWorld, hashWorld, restoreWorld, snapshot, snapshotWorld, step } from '../index';
import { TAM_LO_JUNGLE_CAMPS } from '../tamLo/jungle';
import {
  TAM_LO_POTION_ID,
  TAM_LO_WARD_ID,
  TAM_LO_WARD_MAX_HELD,
  TAM_LO_WARD_TICKS,
  getTamLoItem,
  quoteTamLoBuy,
} from '../tamLo/items';
import { TAM_LO_FOUNTAINS, TAM_LO_STRUCTURES, TAM_LO_TICKS_PER_REAL_SEC, TAM_LO_TOWER_RANGE } from '../tamLo/mapConfig';
import { TAM_LO_CELL_ROCK, TAM_LO_CELL_TREE, tamLoCellAt } from '../tamLo/mapGrid';
import { isTamLoBodyClearAt, tamLoWallClearanceAt } from '../tamLo/nav';
import { getTamLoBushIndex, isActorVisibleToTeam, recomputeTamLoVision } from '../tamLo/vision';
import { isTamLoWardGroundOk } from '../tamLo/wards';
import type { FighterState, World } from '../types';

function mkWorld(seed = 2401): World {
  const world = createTamLoWorld({
    seed,
    players: [
      { name: 'B1', characterId: 'thietThuong', teamId: 0 },
      { name: 'B2', characterId: 'cungThu', teamId: 0 },
      { name: 'R1', characterId: 'thietThuong', teamId: 1 },
      { name: 'R2', characterId: 'cungThu', teamId: 1 },
    ],
  });
  while (world.phase !== 'fighting') step(world);
  for (const f of world.fighters) {
    f.x = f.teamId === 0 ? -74 : 74;
    f.z = f.teamId === 0 ? -74 : 74;
    f.moveTarget = null;
    f.targetId = null;
  }
  // No lane minions wandering into the test areas.
  world.minions.length = 0;
  return world;
}

const blue = (w: World, k = 0): FighterState => w.fighters.filter((f) => f.teamId === 0)[k]!;
const red = (w: World, k = 0): FighterState => w.fighters.filter((f) => f.teamId === 1)[k]!;

function place(f: FighterState, x: number, z: number): void {
  f.x = x;
  f.z = z;
  f.moveTarget = null;
  f.targetId = null;
}

function giveWards(f: FighterState, n: number): void {
  f.inv.wards = n;
}

describe('24a Tam Lộ: camp A (Cóc) moved out of tower range', () => {
  it('A1 / A2 sit >= tower range + 3m from every tower, mirrored, on clear ground', () => {
    const a1 = TAM_LO_JUNGLE_CAMPS.find((c) => c.name === 'A1')!;
    const a2 = TAM_LO_JUNGLE_CAMPS.find((c) => c.name === 'A2')!;
    expect(a2.x).toBeCloseTo(-a1.x, 9);
    expect(a2.z).toBeCloseTo(-a1.z, 9);
    for (const c of [a1, a2]) {
      for (const s of TAM_LO_STRUCTURES) {
        if (s.structureKind !== 'tower') continue;
        expect(Math.hypot(c.x - s.x, c.z - s.z), `${c.name} vs ${s.name}`).toBeGreaterThanOrEqual(TAM_LO_TOWER_RANGE + 3);
      }
      expect(tamLoWallClearanceAt(c.x, c.z)).toBeGreaterThanOrEqual(1.5);
      expect(isTamLoBodyClearAt(c.x, c.z)).toBe(true);
    }
  });

  it('a spawned Cóc is never shot by a tower', () => {
    const world = mkWorld();
    const idx = TAM_LO_JUNGLE_CAMPS.findIndex((c) => c.name === 'A1');
    world.tamLo!.camps[idx]!.respawnTicks = 1;
    step(world);
    const coc = world.tamLo!.monsters.find((m) => m.camp === idx)!;
    for (const s of world.structures) {
      if (s.structureKind !== 'tower') continue;
      expect(Math.hypot(coc.x - s.x, coc.z - s.z)).toBeGreaterThan(s.attackRange + 3);
    }
  });
});

describe('24a Tam Lộ: Mắt canh (vision ward)', () => {
  it('shop: consumable, 75 gold, own counter, max 2 carried (wardMax), potions untouched', () => {
    const def = getTamLoItem(TAM_LO_WARD_ID)!;
    expect(def.tier).toBe('consumable');
    expect(def.category).toBe('consumable');
    expect(def.price).toBe(75);
    const world = mkWorld();
    const me = blue(world);
    const fo = TAM_LO_FOUNTAINS[0];
    place(me, fo.x, fo.z);
    me.inv.gold = 1000;
    const earned0 = me.inv.goldEarned;
    for (let i = 0; i < 3; i += 1) step(world, [{ actor: me.id, type: 'buy', itemId: TAM_LO_WARD_ID }]);
    expect(me.inv.wards).toBe(TAM_LO_WARD_MAX_HELD);
    expect(me.inv.potions).toBe(0);
    expect(me.inv.gold).toBe(1000 - 2 * 75 + (me.inv.goldEarned - earned0));
    const q = quoteTamLoBuy(me, TAM_LO_WARD_ID);
    expect(q.ok).toBe(false);
    expect(q.reason).toBe('wardMax');
    // Potions still buyable (separate counter).
    expect(quoteTamLoBuy(me, TAM_LO_POTION_ID).ok).toBe(true);
  });

  it('place: valid within 7m on ground; rejected beyond 7m, on trees / rocks, without wards or when dead', () => {
    const world = mkWorld();
    const me = blue(world);
    place(me, 12, -42);
    // Rejections.
    giveWards(me, 2);
    step(world, [{ actor: me.id, type: 'placeWard', x: 12, z: -49.5 }]); // 7.5m away
    expect(world.tamLo!.wards.length).toBe(0);
    expect(tamLoCellAt(12, -44.5)).toBe(TAM_LO_CELL_TREE);
    step(world, [{ actor: me.id, type: 'placeWard', x: 12, z: -44.5 }]); // forest
    expect(world.tamLo!.wards.length).toBe(0);
    expect(tamLoCellAt(11, -45)).toBe(TAM_LO_CELL_ROCK);
    step(world, [{ actor: me.id, type: 'placeWard', x: 11, z: -45 }]); // mountain / rock
    expect(world.tamLo!.wards.length).toBe(0);
    expect(me.inv.wards).toBe(2);
    // Valid: exactly 7m away on grass (quantized to 0.1m).
    expect(isTamLoWardGroundOk(19, -42)).toBe(true);
    step(world, [{ actor: me.id, type: 'placeWard', x: 19.04, z: -42.03 }]);
    expect(world.tamLo!.wards.length).toBe(1);
    const w = world.tamLo!.wards[0]!;
    expect(w).toMatchObject({ teamId: 0, ownerId: me.id, x: 19, z: -42 });
    expect(me.inv.wards).toBe(1);
    // No wards left -> nothing.
    giveWards(me, 0);
    step(world, [{ actor: me.id, type: 'placeWard', x: 13, z: -40 }]);
    expect(world.tamLo!.wards.length).toBe(1);
    // Dead hero -> nothing.
    giveWards(me, 1);
    me.state = 'dead';
    me.hp = 0;
    step(world, [{ actor: me.id, type: 'placeWard', x: 13, z: -40 }]);
    expect(world.tamLo!.wards.length).toBe(1);
  });

  it('expires after 45s real (45 * 48 ticks)', () => {
    const world = mkWorld();
    const me = blue(world);
    place(me, 12, -42);
    giveWards(me, 1);
    step(world, [{ actor: me.id, type: 'placeWard', x: 13, z: -40 }]);
    const w = world.tamLo!.wards[0]!;
    expect(TAM_LO_WARD_TICKS).toBe(45 * TAM_LO_TICKS_PER_REAL_SEC);
    expect(w.expireTick - (world.tick - 1)).toBe(TAM_LO_WARD_TICKS);
    // Fast-forward the clock close to the end instead of simulating 45s.
    w.expireTick = world.tick + 3;
    step(world);
    step(world);
    expect(world.tamLo!.wards.length).toBe(1);
    step(world);
    step(world);
    expect(world.tamLo!.wards.length).toBe(0);
  });

  it('a 3rd ward of the same player replaces that player’s oldest (other players keep theirs)', () => {
    const world = mkWorld();
    const me = blue(world);
    const mate = blue(world, 1);
    place(me, 12, -42);
    place(mate, 12, -40);
    giveWards(mate, 1);
    step(world, [{ actor: mate.id, type: 'placeWard', x: 10, z: -40 }]);
    const pts: [number, number][] = [
      [13, -41],
      [14, -41],
      [15, -41],
    ];
    for (const [x, z] of pts) {
      giveWards(me, 1);
      step(world, [{ actor: me.id, type: 'placeWard', x, z }]);
    }
    const mine = world.tamLo!.wards.filter((w) => w.ownerId === me.id);
    expect(mine.map((w) => w.x)).toEqual([14, 15]);
    expect(world.tamLo!.wards.filter((w) => w.ownerId === mate.id).length).toBe(1);
  });

  it('ward vision reveals an enemy within 8m (open ground), not beyond', () => {
    const world = mkWorld();
    const me = blue(world);
    const foe = red(world);
    place(me, -2, -33);
    giveWards(me, 1);
    step(world, [{ actor: me.id, type: 'placeWard', x: -2, z: -29 }]);
    expect(world.tamLo!.wards.length).toBe(1);
    // Hero walks away; only the ward watches.
    place(me, -74, -74);
    place(foe, 2, -31); // 4.5m from the ward, open grass
    expect(getTamLoBushIndex(foe.x, foe.z)).toBe(-1);
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, foe, 0)).toBe(true);
    place(foe, 3, -20); // ~10.3m away
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, foe, 0)).toBe(false);
  });

  it('ward inside a bush reveals enemies in that bush; a ward outside the bush does not', () => {
    const world = mkWorld();
    const me = blue(world);
    const foe = red(world);
    place(foe, -1, -24);
    expect(getTamLoBushIndex(foe.x, foe.z)).toBe(1);

    // Ward outside the bush (4.6m away): the enemy in the bush stays hidden.
    place(me, -2, -33);
    giveWards(me, 2);
    step(world, [{ actor: me.id, type: 'placeWard', x: -2, z: -28.5 }]);
    place(me, -74, -74);
    place(foe, -1, -24);
    expect(getTamLoBushIndex(-2, -28.5)).toBe(-1);
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, foe, 0)).toBe(false);

    // Ward in the same bush: revealed.
    place(me, -2, -30);
    step(world, [{ actor: me.id, type: 'placeWard', x: -2, z: -24.5 }]);
    place(me, -74, -74);
    place(foe, -1, -24);
    expect(world.tamLo!.wards.length).toBe(2);
    expect(getTamLoBushIndex(-2, -24.5)).toBe(1);
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, foe, 0)).toBe(true);
    // ... but not by the red team's own view of a blue hero elsewhere (sanity: bit is per team).
    expect(isActorVisibleToTeam(world, me, 1)).toBe(false);
  });

  it('protocol: placeWard command round-trips on the 0.1m grid; snapshot wire / clone / hash keep the wards', () => {
    const cmd = { actor: 3, type: 'placeWard' as const, x: 12.345, z: -40.06 };
    const wire = encodeCommand(cmd);
    expect(wire).toEqual([8, 3, 12.3, -40.1]);
    expect(decodeCommand(JSON.parse(JSON.stringify(wire)))).toEqual({ actor: 3, type: 'placeWard', x: 12.3, z: -40.1 });
    expect(normalizeCommand(cmd)).toEqual({ actor: 3, type: 'placeWard', x: 12.3, z: -40.1 });
    expect(decodeCommand([8, 3, 'x', 1])).toBeNull();

    const world = mkWorld(2402);
    const me = blue(world);
    const foe = red(world);
    place(me, 12, -42);
    place(foe, -12, 42);
    giveWards(me, 2);
    giveWards(foe, 1);
    step(world, [
      { actor: me.id, type: 'placeWard', x: 13, z: -40 },
      { actor: foe.id, type: 'placeWard', x: -13, z: 40 },
    ]);
    expect(world.tamLo!.wards.length).toBe(2);
    expect(me.inv.wards).toBe(1);

    const snap = snapshotWorld(world);
    const cloned = restoreWorld(snap);
    expect(cloned.tamLo!.wards).toEqual(world.tamLo!.wards);
    expect(hashWorld(cloned)).toBe(hashWorld(world));
    expect(snapshot(cloned)).toBe(snapshot(world));

    const roster = world.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, isBot: false, characterId: f.characterId }));
    const wireSnap = JSON.parse(JSON.stringify(compressSnapshot(snap, roster)));
    const back = restoreWorld(decompressSnapshot(wireSnap, world.config, roster));
    expect(back.tamLo!.wards).toEqual(world.tamLo!.wards);
    expect(back.tamLo!.nextWardId).toBe(world.tamLo!.nextWardId);
    expect(back.fighters.find((f) => f.id === me.id)!.inv.wards).toBe(1);
    expect(hashWorld(back)).toBe(hashWorld(world));

    // The hash really covers the wards and the carried count.
    const t1 = restoreWorld(snap);
    t1.tamLo!.wards[0]!.expireTick += 1;
    expect(hashWorld(t1)).not.toBe(hashWorld(world));
    const t2 = restoreWorld(snap);
    t2.fighters.find((f) => f.id === me.id)!.inv.wards += 1;
    expect(hashWorld(t2)).not.toBe(hashWorld(world));

    for (let t = 0; t < 60; t += 1) {
      step(world);
      step(back);
    }
    expect(hashWorld(back)).toBe(hashWorld(world));
  });
});
