import { describe, expect, it } from 'vitest';
import {
  createTamLoWorld,
  findFighter,
  isStructureInvulnerable,
  recomputeTamLoVision,
  step,
  TAM_LO_FIRST_WAVE_TICKS,
  TAM_LO_MINION_AGGRO_RADIUS,
  TAM_LO_TOWER_PROTECT_RADIUS,
  TAM_LO_TOWER_RANGE,
} from '../index';
import { bossExtraRadius } from '../entity';
import { createTamLoMinion } from '../tamLo/tamLo';
import type { SimEvent, TamLoLaneId, World } from '../types';

function makeFightingWorld(seed = 1801): World {
  const world = createTamLoWorld({
    seed,
    players: [
      { name: 'BlueCung', characterId: 'cungThu', teamId: 0 },
      { name: 'BlueThiet', characterId: 'thietThuong', teamId: 0 },
      { name: 'RedCung', characterId: 'cungThu', teamId: 1 },
      { name: 'RedThiet', characterId: 'thietThuong', teamId: 1 },
    ],
  });
  while (world.phase === 'countdown') {
    step(world);
  }
  expect(world.phase).toBe('fighting');
  // Park all fighters in their home fountains unless a test moves them explicitly.
  for (const f of world.fighters) {
    f.x = f.teamId === 0 ? -74 : 74;
    f.z = f.teamId === 0 ? -74 : 74;
    f.moveTarget = null;
    f.targetId = null;
  }
  return world;
}

describe('18a Tam Lộ: minions aggro offset outer towers & tower protects ally within 15m', () => {
  it('melee minions in a lane wave aggro the 5m-offset outer tower, walk to it, and deal melee damage before passing it', () => {
    for (const [lane, towerId] of [
      ['top', 207],
      ['mid', 209],
      ['bot', 211],
    ] as ReadonlyArray<readonly [TamLoLaneId, number]>) {
      const world = makeFightingWorld(1802);
      const outerTower = world.structures.find((s) => s.id === towerId)!;
      expect(outerTower).toBeDefined();
      expect(isStructureInvulnerable(world, outerTower)).toBe(false);

      // Step to first wave spawn and keep only Team 0 minions on this lane (no enemy minions).
      while (world.tamLo!.waveCount === 0) {
        step(world);
      }
      expect(world.tamLo!.elapsedTicks).toBeGreaterThanOrEqual(TAM_LO_FIRST_WAVE_TICKS);
      world.minions = world.minions.filter((m) => m.teamId === 0 && m.lane === lane);
      const meleeIds = new Set(world.minions.filter((m) => m.minionKind === 'melee').map((m) => m.id));
      expect(meleeIds.size).toBe(3);

      // Disable tower shots so all 3 melee minions stay alive cleanly while marching and hitting it.
      outerTower.attackCooldown = 99999;
      const startHp = outerTower.hp;
      const meleeHits: Extract<SimEvent, { type: 'hit' }>[] = [];
      let pickedTower = false;

      // Advance up to 3200 ticks: wave-1 minions march from spawn to the enemy outer tower (top/bot ~183m = ~2450 ticks).
      for (let t = 0; t < 3200; t += 1) {
        const evs = step(world);
        // Prevent subsequent enemy waves from intercepting the test wave before it reaches the outer tower.
        if (world.minions.some((m) => m.teamId === 1 || m.lane !== lane)) {
          world.minions = world.minions.filter((m) => m.teamId === 0 && m.lane === lane);
        }
        for (const m of world.minions) {
          if (meleeIds.has(m.id) && m.targetId === outerTower.id) pickedTower = true;
        }
        for (const ev of evs) {
          if (ev.type === 'hit' && ev.targetId === outerTower.id && meleeIds.has(ev.actor)) {
            meleeHits.push(ev);
          }
        }
        if (meleeHits.length >= 3) break;
      }

      expect(pickedTower).toBe(true);
      expect(meleeHits.length).toBeGreaterThanOrEqual(3);
      expect(outerTower.hp).toBeLessThan(startHp);
      // Verify melee minions stopped within melee range of the tower rather than marching past it toward the inner tower.
      const livingMelee = world.minions.filter((m) => meleeIds.has(m.id));
      expect(livingMelee.some((m) => Math.hypot(m.x - outerTower.x, m.z - outerTower.z) - bossExtraRadius(outerTower) <= m.attackRange + 0.25)).toBe(true);
    }
  });

  it('keeps minion target priority (enemy minion > structure > enemy hero) and does not abandon tower for an enemy hero', () => {
    const world = makeFightingWorld(1803);
    const tower = world.structures.find((s) => s.id === 207)!; // (-9, 61)
    tower.attackCooldown = 99999;

    const melee = createTamLoMinion(5001, 'melee', 'top', 0, tower.x - 1.8, tower.z, 0, 0);
    world.minions.push(melee);
    const enemyHero = findFighter(world, 5)!; // team 1
    enemyHero.x = tower.x - 3.5;
    enemyHero.z = tower.z + 1.0;
    recomputeTamLoVision(world);

    // Step past retarget intervals with an enemy hero within 7m -> melee stays locked onto tower.
    for (let t = 0; t < 30; t += 1) {
      step(world);
      expect(melee.targetId).toBe(tower.id);
    }

    // Now an enemy minion enters within 7m -> melee switches to the enemy minion.
    const enemyMinion = createTamLoMinion(5002, 'melee', 'top', 1, tower.x - 4.0, tower.z, 0, 0);
    world.minions.push(enemyMinion);
    recomputeTamLoVision(world);
    for (let t = 0; t < 15; t += 1) {
      step(world);
    }
    expect(melee.targetId).toBe(enemyMinion.id);

    // Invulnerable inner tower within 7m is ignored by melee minions (falls back to visible enemy hero in 7m).
    const innerTower = world.structures.find((s) => s.id === 208)!; // (36, 66)
    expect(isStructureInvulnerable(world, innerTower)).toBe(true);
    world.minions = [];
    const innerMelee = createTamLoMinion(5003, 'melee', 'top', 0, innerTower.x - 2.0, innerTower.z, 0, 0);
    world.minions.push(innerMelee);
    enemyHero.x = innerTower.x - 5.0;
    enemyHero.z = innerTower.z;
    recomputeTamLoVision(world);
    step(world);
    expect(innerMelee.targetId).toBe(enemyHero.id);
    expect(TAM_LO_MINION_AGGRO_RADIUS).toBe(7.0);
  });

  it('tower switches immediately on hit to an enemy hero inside tower range attacking an ally 2m outside range (<= 15m)', () => {
    expect(TAM_LO_TOWER_PROTECT_RADIUS).toBe(15);
    const world = makeFightingWorld(1804);
    const tower = world.structures.find((s) => s.id === 209)!; // Team 1 mid outer at (30.54, 23.46)
    const rangeCenterDist = TAM_LO_TOWER_RANGE + bossExtraRadius(tower); // 11.5 + 0.675 = 12.175m

    // Give Team 1 tower an enemy minion to target first so we test switching off a minion.
    const minion = createTamLoMinion(6001, 'melee', 'mid', 0, tower.x - 3.0, tower.z, 0, 0);
    minion.hp = 50000;
    minion.maxHp = 50000;
    world.minions.push(minion);

    // Attacker (Team 0 Cung Thủ, 8.25m in Tam Lộ) chases to 8.925m (inside tower range 12.175m) -> victim at 14.175m.
    // Ally victim (Team 1) stands 2m OUTSIDE tower firing range (at tower.x - (rangeCenterDist + 2.0) = 14.175m from tower).
    // Distance attacker -> victim = 8.175m <= 11m Cung Thủ range, and victim distance from tower = 14.175m <= 15m.
    const attacker = findFighter(world, 0)!;
    const victim = findFighter(world, 5)!;
    attacker.x = tower.x - 6.0;
    attacker.z = tower.z;
    victim.x = tower.x - (rangeCenterDist + 2.0);
    victim.z = tower.z;
    victim.hp = 5000;
    victim.maxHp = 5000;
    recomputeTamLoVision(world);

    step(world);
    expect(tower.targetId).toBe(minion.id);

    // Attacker fires normal attack at victim; wait for hit tick and verify tower switches ON THAT EXACT TICK.
    let switchedOnHitTick = false;
    let towerShotAttacker = false;
    for (let t = 0; t < 60; t += 1) {
      const evs = step(world, t === 0 ? [{ actor: attacker.id, type: 'target', targetId: victim.id }] : []);
      if (evs.some((e) => e.type === 'hit' && e.actor === attacker.id && e.targetId === victim.id)) {
        expect(tower.targetId).toBe(attacker.id);
        switchedOnHitTick = true;
      }
      if (evs.some((e) => e.type === 'hit' && e.actor === tower.id && e.targetId === attacker.id)) {
        towerShotAttacker = true;
      }
      if (switchedOnHitTick && towerShotAttacker) break;
    }
    expect(switchedOnHitTick).toBe(true);
    expect(towerShotAttacker).toBe(true);
  });

  it('tower does NOT switch when the attacking enemy hero is outside tower range or victim is > 15m from tower', () => {
    // Case A: Attacker outside tower range (14.5m > 12.175m), victim inside tower range (8m).
    const worldA = makeFightingWorld(1805);
    const towerA = worldA.structures.find((s) => s.id === 209)!;
    const rangeCenterDist = TAM_LO_TOWER_RANGE + bossExtraRadius(towerA);
    const minionA = createTamLoMinion(6101, 'melee', 'mid', 0, towerA.x - 3.0, towerA.z, 0, 0);
    minionA.hp = 50000;
    minionA.maxHp = 50000;
    worldA.minions.push(minionA);

    const attackerA = findFighter(worldA, 0)!; // Cung Thủ 8.25m range in Tam Lộ
    const victimA = findFighter(worldA, 5)!;
    attackerA.x = towerA.x - (rangeCenterDist + 2.3); // ~14.475m -> outside tower range
    attackerA.z = towerA.z;
    victimA.x = towerA.x - 8.0; // inside tower range, 6.475m from attacker
    victimA.z = towerA.z;
    victimA.hp = 5000;
    victimA.maxHp = 5000;
    recomputeTamLoVision(worldA);

    step(worldA);
    expect(towerA.targetId).toBe(minionA.id);
    let sawHitA = false;
    for (let t = 0; t < 60; t += 1) {
      const evs = step(worldA, t === 0 ? [{ actor: attackerA.id, type: 'target', targetId: victimA.id }] : []);
      if (evs.some((e) => e.type === 'hit' && e.actor === attackerA.id && e.targetId === victimA.id)) {
        sawHitA = true;
        expect(towerA.targetId).toBe(minionA.id);
      }
      expect(towerA.targetId).not.toBe(attackerA.id);
    }
    expect(sawHitA).toBe(true);

    // Case B: Attacker inside tower range (7m), victim > 15m from tower (16m -> chases to ~8.25m, still inside tower range).
    const worldB = makeFightingWorld(1806);
    const towerB = worldB.structures.find((s) => s.id === 209)!;
    const minionB = createTamLoMinion(6201, 'melee', 'mid', 0, towerB.x - 3.0, towerB.z, 0, 0);
    minionB.hp = 50000;
    minionB.maxHp = 50000;
    worldB.minions.push(minionB);

    const attackerB = findFighter(worldB, 0)!;
    const victimB = findFighter(worldB, 5)!;
    attackerB.x = towerB.x - 7.0;
    attackerB.z = towerB.z;
    victimB.x = towerB.x - 16.0;
    victimB.z = towerB.z;
    victimB.hp = 5000;
    victimB.maxHp = 5000;
    recomputeTamLoVision(worldB);

    step(worldB);
    expect(towerB.targetId).toBe(minionB.id);
    let sawHitB = false;
    for (let t = 0; t < 60; t += 1) {
      const evs = step(worldB, t === 0 ? [{ actor: attackerB.id, type: 'target', targetId: victimB.id }] : []);
      if (evs.some((e) => e.type === 'hit' && e.actor === attackerB.id && e.targetId === victimB.id)) {
        sawHitB = true;
        expect(towerB.targetId).toBe(minionB.id);
      }
      expect(towerB.targetId).not.toBe(attackerB.id);
    }
    expect(sawHitB).toBe(true);
  });
});
