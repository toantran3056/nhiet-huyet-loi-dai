import { describe, expect, it } from 'vitest';
import {
  compressConfigOverrides,
  compressSnapshot,
  decompressConfigOverrides,
  decompressSnapshot,
  type WireFighterInit,
} from '../../net/protocol';
import {
  clearInvisibleTamLoTargets,
  createTamLoWorld,
  findFighter,
  getTamLoBushIndex,
  hashWorld,
  isActorVisibleToTeam,
  recomputeTamLoVision,
  restoreWorld,
  revealActorToTeam,
  snapshotWorld,
  step,
  TAM_LO_ARENA_HALF_SIZE,
  TAM_LO_BUSHES,
  TAM_LO_FOUNTAIN_VISION_RADIUS,
  TAM_LO_FOUNTAINS,
  TAM_LO_HERO_VISION_RADIUS,
  TAM_LO_MINION_ID_BASE,
  TAM_LO_MINION_VISION_RADIUS,
  TAM_LO_NEXUS_VISION_RADIUS,
  TAM_LO_OBSTACLES,
  TAM_LO_REVEAL_TICKS,
  TAM_LO_STRUCTURES,
  TAM_LO_TOWER_VISION_RADIUS,
  TAM_LO_VISION_INTERVAL_TICKS,
} from '../index';
import { TAM_LO_MELEE_DMG, TAM_LO_MELEE_HP } from '../tamLo/balance';
import { isTamLoWalkableAt, TAM_LO_ART_BUSHES } from '../tamLo/mapGrid';
import { createTamLoMinion } from '../tamLo/tamLo';
import type { Command } from '../types';

function advanceToFighting(world: ReturnType<typeof createTamLoWorld>): void {
  world.phase = 'fighting';
  world.phaseTicksLeft = 0;
  for (const f of world.fighters) {
    f.cooldowns = {};
  }
}

describe('16ah Tam Lộ deterministic vision, stealth bushes & targeting rules', () => {
  it('places 12–18 origin-symmetric multi-circle bushes clear of obstacles, towers and fountains', () => {
    expect(TAM_LO_BUSHES.length).toBeGreaterThanOrEqual(12);
    expect(TAM_LO_BUSHES.length).toBeLessThanOrEqual(18);
    expect(TAM_LO_BUSHES.length).toBe(TAM_LO_ART_BUSHES.length);

    const n = TAM_LO_BUSHES.length;
    const half = n / 2;
    expect(Number.isInteger(half)).toBe(true);

    for (let i = 0; i < half; i += 1) {
      const a = TAM_LO_BUSHES[i]!;
      const b = TAM_LO_BUSHES[i + half]!;
      expect(a.circles.length).toBeGreaterThanOrEqual(1);
      expect(a.circles.length).toBeLessThanOrEqual(4);
      expect(b.circles.length).toBe(a.circles.length);
      for (let k = 0; k < a.circles.length; k += 1) {
        expect(a.circles[k]!.x).toBeCloseTo(-b.circles[k]!.x, 6);
        expect(a.circles[k]!.z).toBeCloseTo(-b.circles[k]!.z, 6);
        expect(a.circles[k]!.r).toBe(b.circles[k]!.r);
      }
    }

    for (let i = 0; i < n; i += 1) {
      for (const c of TAM_LO_BUSHES[i]!.circles) {
        expect(c.r).toBeGreaterThanOrEqual(2.3);
        expect(c.r).toBeLessThanOrEqual(4.0);
        expect(isTamLoWalkableAt(c.x, c.z)).toBe(true);
        expect(Math.abs(c.x) + c.r).toBeLessThanOrEqual(TAM_LO_ARENA_HALF_SIZE);
        expect(Math.abs(c.z) + c.r).toBeLessThanOrEqual(TAM_LO_ARENA_HALF_SIZE);

        for (const obs of TAM_LO_OBSTACLES) {
          const gap = Math.hypot(c.x - obs.x, c.z - obs.z) - c.r - obs.r;
          expect(gap).toBeGreaterThanOrEqual(1.0);
        }
        for (const st of TAM_LO_STRUCTURES) {
          const gap = Math.hypot(c.x - st.x, c.z - st.z) - c.r - st.radius;
          expect(gap).toBeGreaterThan(0);
        }
        for (const fnt of TAM_LO_FOUNTAINS) {
          const gap = Math.hypot(c.x - fnt.x, c.z - fnt.z) - c.r - fnt.r;
          expect(gap).toBeGreaterThan(0);
        }
        for (let j = i + 1; j < n; j += 1) {
          for (const c2 of TAM_LO_BUSHES[j]!.circles) {
            expect(Math.hypot(c.x - c2.x, c.z - c2.z) - c.r - c2.r).toBeGreaterThan(0);
          }
        }
      }
    }
  });

  it('enforces hero (16m), minion (10m), tower (14m), nexus (20m) & fountain (20m) vision radii and always shows structures/own team', () => {
    expect(TAM_LO_HERO_VISION_RADIUS).toBe(16);
    expect(TAM_LO_MINION_VISION_RADIUS).toBe(10);
    expect(TAM_LO_TOWER_VISION_RADIUS).toBe(14);
    expect(TAM_LO_NEXUS_VISION_RADIUS).toBe(20);
    expect(TAM_LO_FOUNTAIN_VISION_RADIUS).toBe(20);
    expect(TAM_LO_VISION_INTERVAL_TICKS).toBe(15);

    const world = createTamLoWorld({ seed: 101 });
    advanceToFighting(world);

    // Move most fighters far away in fountain; isolate hero0 (team 0) and hero5 (team 1) in open mid-top space
    for (const f of world.fighters) {
      f.x = f.teamId === 0 ? -74 : 74;
      f.z = f.teamId === 0 ? -74 : 74;
    }
    const hero0 = findFighter(world, 0)!;
    const hero5 = findFighter(world, 5)!;
    hero0.x = 0;
    hero0.z = -30;
    hero5.x = 15.8;
    hero5.z = -30;
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, hero5, 0)).toBe(true);
    expect(isActorVisibleToTeam(world, hero0, 0)).toBe(true);
    expect(isActorVisibleToTeam(world, hero0, 1)).toBe(true);

    // Move hero5 to 16.3m -> out of hero0's 16m vision on next 15-tick sweep
    hero5.x = 16.3;
    for (let i = 0; i < TAM_LO_VISION_INTERVAL_TICKS; i += 1) step(world);
    expect(isActorVisibleToTeam(world, hero5, 0)).toBe(false);

    // Spawn allied minion 9.8m away from hero5 -> revealed by minion's 10m vision; 10.4m -> hidden
    const m0 = createTamLoMinion(TAM_LO_MINION_ID_BASE + 1, 'melee', 'mid', 0, hero5.x - 9.8, hero5.z, 0, 0);
    world.minions.push(m0);
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, hero5, 0)).toBe(true);
    m0.x = hero5.x - 10.4;
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, hero5, 0)).toBe(false);

    // Blue outer mid tower (-30.54, -23.46) sees 14m; inner mid tower & nexus visible everywhere to both teams
    hero0.x = -74;
    hero0.z = -74;
    world.minions = [];
    hero5.x = -30.54 + 13.7;
    hero5.z = -23.46;
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, hero5, 0)).toBe(true);
    hero5.x = -30.54 + 14.3;
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, hero5, 0)).toBe(false);

    // Enemy hero entering within 20m of Team 0 fountain (-74, -74) -> spotted by fountain 20m even if nexus dead
    const blueNexus = world.structures.find((s) => s.id === 206)!;
    blueNexus.hp = 0;
    hero5.x = TAM_LO_FOUNTAINS[0].x + 19.2;
    hero5.z = TAM_LO_FOUNTAINS[0].z;
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, hero5, 0)).toBe(true);

    // Structures always visible to both teams
    const redNexus = world.structures.find((s) => s.id === 213)!;
    expect(isActorVisibleToTeam(world, redNexus, 0)).toBe(true);
    expect(isActorVisibleToTeam(world, blueNexus, 1)).toBe(true);
  });

  it('hides units in multi-circle bushes until an enemy unit enters the SAME bush, with zero movement slow', () => {
    const world = createTamLoWorld({ seed: 202 });
    advanceToFighting(world);
    const bush = TAM_LO_BUSHES[0]!; // Multi-circle bush (3 circles at (-8.5,4.5)..(-3.5,9.5))
    const cStart = bush.circles[0]!;
    const cEnd = bush.circles[bush.circles.length - 1]!;

    const hero0 = findFighter(world, 0)!;
    const hero5 = findFighter(world, 5)!;
    for (const f of world.fighters) {
      f.x = f.teamId === 0 ? -74 : 74;
      f.z = f.teamId === 0 ? -74 : 74;
    }

    // Place hero5 inside first circle, hero0 3m away OUTSIDE the bush -> hero0 cannot see hero5!
    hero5.x = cStart.x;
    hero5.z = cStart.z;
    hero0.x = cStart.x - cStart.r - 1.5;
    hero0.z = cStart.z - cStart.r - 1.5;
    expect(getTamLoBushIndex(hero5.x, hero5.z)).toBe(0);
    expect(getTamLoBushIndex(hero0.x, hero0.z)).toBe(-1);
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, hero5, 0)).toBe(false);

    // Place hero0 at the OPPOSITE circle of the SAME bush (union treated as one bush!) -> sees hero5!
    hero0.x = cEnd.x;
    hero0.z = cEnd.z;
    expect(getTamLoBushIndex(hero0.x, hero0.z)).toBe(0);
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, hero5, 0)).toBe(true);

    // Move hero0 back outside, move allied minion into same bush -> minion reveals hero5!
    hero0.x = -74;
    hero0.z = -74;
    const m0 = createTamLoMinion(TAM_LO_MINION_ID_BASE + 5, 'melee', 'mid', 0, cEnd.x, cEnd.z, 0, 0);
    world.minions.push(m0);
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, hero5, 0)).toBe(true);

    // Zero movement slow in bush: move speed inside bush equals open ground
    const openWorld = createTamLoWorld({ seed: 202 });
    advanceToFighting(openWorld);
    const oh = findFighter(openWorld, 0)!;
    oh.x = -20;
    oh.z = -20;
    const bh = findFighter(world, 0)!;
    bh.x = cStart.x - 1.0;
    bh.z = cStart.z;
    const stepX0 = bh.x;
    const stepOx0 = oh.x;
    step(world, [{ actor: bh.id, type: 'move', x: bh.x + 2, z: bh.z }]);
    step(openWorld, [{ actor: oh.id, type: 'move', x: oh.x + 2, z: oh.z }]);
    expect(bh.x - stepX0).toBeCloseTo(oh.x - stepOx0, 9);
  });

  it('reveals unit for 1.5s real (72 ticks) when damaging enemy hero or structure, then hides again', () => {
    expect(TAM_LO_REVEAL_TICKS).toBe(72);

    const world = createTamLoWorld({ seed: 303 });
    advanceToFighting(world);
    const bush = TAM_LO_BUSHES[0]!; // (-8.5, 4.5)..(-3.5, 9.5) — well outside every tower's range
    for (const f of world.fighters) {
      f.x = f.teamId === 0 ? -74 : 74;
      f.z = f.teamId === 0 ? -74 : 74;
    }

    // Use Cung thủ from Team 1 hiding in bush 0, attacking Team 0 hero 9m away outside bush
    const shooter = world.fighters.find((f) => f.teamId === 1)!;
    shooter.characterId = 'cungThu';
    shooter.x = bush.circles[0]!.x;
    shooter.z = bush.circles[0]!.z;
    const victim = findFighter(world, 0)!;
    victim.x = shooter.x + 9.0; // 20a: the old -9m spot is now behind the drawn tree row
    victim.z = shooter.z;
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, shooter, 0)).toBe(false);

    // Note victim is visible to shooter (in open ground inside shooter's 16m vision!). Shooter attacks victim!
    expect(isActorVisibleToTeam(world, victim, 1)).toBe(true);
    let landed = false;
    for (let t = 0; t < 60 && !landed; t += 1) {
      const evs = step(world, t === 0 ? [{ actor: shooter.id, type: 'target', targetId: victim.id }] : []);
      if (evs.some((e) => e.type === 'hit' && e.actor === shooter.id && e.targetId === victim.id && !e.evaded)) {
        landed = true;
      }
    }
    expect(landed).toBe(true);
    // Shooter stops attacking so timer isn't refreshed continuously
    step(world, [{ actor: shooter.id, type: 'move', x: shooter.x, z: shooter.z }]);
    expect(shooter.revealTicks[0]).toBeGreaterThan(0);
    expect(isActorVisibleToTeam(world, shooter, 0)).toBe(true);

    // Step remaining revealTicks - 1 -> STILL revealed before 1.5s expires
    const rem = shooter.revealTicks[0];
    for (let i = 0; i < rem - 1; i += 1) step(world);
    expect(shooter.revealTicks[0]).toBe(1);
    expect(isActorVisibleToTeam(world, shooter, 0)).toBe(true);

    // Step final tick -> 1.5s elapsed -> immediately hides again inside bush!
    step(world);
    expect(shooter.revealTicks[0]).toBe(0);
    expect(isActorVisibleToTeam(world, shooter, 0)).toBe(false);
  });

  it('rejects target commands on hidden enemies, cancels chase/autoAttack when vision is lost, keeps in-flight hits, and blocks tower shots vs unseen targets', () => {
    const world = createTamLoWorld({ seed: 404 });
    advanceToFighting(world);
    const bush = TAM_LO_BUSHES[0]!;
    for (const f of world.fighters) {
      f.x = f.teamId === 0 ? -74 : 74;
      f.z = f.teamId === 0 ? -74 : 74;
    }

    const chaser = findFighter(world, 0)!;
    const runner = findFighter(world, 5)!;
    chaser.x = bush.circles[0]!.x - 10;
    chaser.z = bush.circles[0]!.z;
    runner.x = bush.circles[0]!.x - 5.0; // outside bush initially
    runner.z = bush.circles[0]!.z;
    recomputeTamLoVision(world);

    // While hidden inside bush -> target command is rejected
    runner.x = bush.circles[0]!.x;
    runner.z = bush.circles[0]!.z;
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, runner, 0)).toBe(false);
    step(world, [{ actor: chaser.id, type: 'target', targetId: runner.id }]);
    expect(chaser.targetId).toBeNull();
    expect(chaser.autoAttack).toBe(false);

    // Put runner outside bush -> chaser acquires target & enters chase state
    runner.x = bush.circles[0]!.x - 5.0;
    recomputeTamLoVision(world);
    step(world, [{ actor: chaser.id, type: 'target', targetId: runner.id, autoAttack: true }]);
    expect(chaser.targetId).toBe(runner.id);
    expect(chaser.state).toBe('chase');
    // 21c: the first chase tick routes around the rock between them and can graze bush 0's far edge; keep the
    // chaser outside the bush for the vision check below.
    chaser.x = bush.circles[0]!.x - 10;
    chaser.z = bush.circles[0]!.z;

    // Runner steps into bush -> after vision interval, chaser stops chasing & clears target!
    runner.x = bush.circles[0]!.x;
    runner.z = bush.circles[0]!.z;
    clearInvisibleTamLoTargets(world);
    recomputeTamLoVision(world);
    clearInvisibleTamLoTargets(world);
    expect(chaser.targetId).toBeNull();
    expect(chaser.autoAttack).toBe(false);
    expect(chaser.state).toBe('idle');

    // Committed/in-flight projectile hits STILL land after target loses vision in a bush
    const ranged = findFighter(world, 1)!;
    ranged.characterId = 'cungThu';
    ranged.x = bush.circles[0]!.x + 6.0;
    ranged.z = bush.circles[0]!.z;
    runner.x = bush.circles[0]!.x + 3.5;
    runner.z = bush.circles[0]!.z;
    recomputeTamLoVision(world);
    const hpBefore = runner.hp;
    step(world, [{ actor: ranged.id, type: 'skill', skillId: 'lienTien' }]);
    // Wait until pendingHit is scheduled (lienTien commitTick ~30), then hide runner inside bush
    for (let t = 0; t < 45 && world.pendingHits.length === 0; t += 1) step(world);
    expect(world.pendingHits.length).toBeGreaterThan(0);
    runner.x = bush.circles[0]!.x;
    recomputeTamLoVision(world);
    for (let t = 0; t < 80; t += 1) step(world);
    expect(runner.hp).toBeLessThan(hpBefore);

    // Tower does NOT shoot an unseen hero inside a nearby bush, until revealed!
    const blueOuterMid = world.structures.find((s) => s.id === 202)!; // (-27, -27), range 11.5m
    const spyHero = findFighter(world, 6)!;
    // Place spyHero at (-20, -27) (7m from tower) and pretend it's hidden inside a bush/mask=2 (team 1 only)
    spyHero.x = blueOuterMid.x + 6;
    spyHero.z = blueOuterMid.z;
    spyHero.visibleMask = 1 << 1; // hidden from team 0
    spyHero.revealTicks = [0, 0];
    blueOuterMid.attackCooldown = 0;
    const towerShotBefore = step(world);
    expect(towerShotBefore.some((e) => e.type === 'hit' && e.actor === blueOuterMid.id)).toBe(false);
    expect(blueOuterMid.targetId).toBeNull();

    // Reveal spyHero to team 0 -> tower immediately locks & fires, and keeps spyHero visible while targeted!
    revealActorToTeam(world, spyHero, 0);
    blueOuterMid.attackCooldown = 0;
    const towerShotAfter = step(world);
    expect(towerShotAfter.some((e) => e.type === 'hit' && e.actor === blueOuterMid.id && e.targetId === spyHero.id)).toBe(true);
    expect(blueOuterMid.targetId).toBe(spyHero.id);
    // Expire manual revealTicks while tower still targets spyHero -> remains visible ("bị tháp nhắm thì luôn lộ")!
    spyHero.revealTicks = [0, 0];
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, spyHero, 0)).toBe(true);
  });

  it('determinism: 2 worlds identical 3 real min match hashWorld, mid-run clone matches, and wire codec roundtrips vision/reveal', () => {
    const wA = createTamLoWorld({ seed: 777 });
    const wB = createTamLoWorld({ seed: 777 });
    advanceToFighting(wA);
    advanceToFighting(wB);

    const bMid = TAM_LO_BUSHES[0]!.circles[0]!;
    const threeMinTicks = 3 * 60 * 48; // 8640 ticks
    let cloneSnap: ReturnType<typeof snapshotWorld> | null = null;
    let cloneHashAtSave = 0;

    const wireRoster: WireFighterInit[] = wA.fighters.map((f) => ({
      id: f.id,
      teamId: f.teamId,
      name: f.name,
      characterId: f.characterId,
      tier: f.tier,
      isBot: f.tier !== 'human',
    }));
    const wireCfg = decompressConfigOverrides(compressConfigOverrides(wA.config));

    for (let t = 0; t < threeMinTicks; t += 1) {
      const cmds: Command[] = [];
      if (t === 10) {
        cmds.push({ actor: 0, type: 'move', x: bMid.x, z: bMid.z });
        cmds.push({ actor: 5, type: 'move', x: -bMid.x, z: -bMid.z });
      }
      if (t === 600) {
        cmds.push({ actor: 0, type: 'move', x: 0, z: 0 });
        cmds.push({ actor: 5, type: 'move', x: 2, z: 2 });
      }
      step(wA, cmds);
      step(wB, cmds);

      if (t === 4320) {
        cloneSnap = snapshotWorld(wA);
        cloneHashAtSave = hashWorld(wA);
        const wire = compressSnapshot(cloneSnap, wireRoster);
        const restoredWire = restoreWorld(decompressSnapshot(wire, wireCfg, wireRoster));
        expect(hashWorld(restoredWire)).toBe(cloneHashAtSave);
      }
      if (t % 240 === 0) {
        expect(hashWorld(wA)).toBe(hashWorld(wB));
      }
    }
    expect(hashWorld(wA)).toBe(hashWorld(wB));

    // Verify mid-run restore + stepping remaining half matches final hash!
    const wRestored = restoreWorld(cloneSnap!);
    expect(hashWorld(wRestored)).toBe(cloneHashAtSave);
    for (let t = 4321; t < threeMinTicks; t += 1) {
      step(wRestored);
    }
    expect(hashWorld(wRestored)).toBe(hashWorld(wA));

    // Explicit wire roundtrip check on non-default visibleMask & revealTicks for minion & fighter
    wA.fighters[0]!.visibleMask = 1;
    wA.fighters[0]!.revealTicks = [0, 37];
    const mTest = createTamLoMinion(TAM_LO_MINION_ID_BASE + 99999, 'melee', 'mid', 1, 0, 0, 0, 0);
    mTest.visibleMask = 2;
    mTest.revealTicks = [19, 0];
    mTest.hp = TAM_LO_MELEE_HP;
    mTest.dmg = TAM_LO_MELEE_DMG;
    wA.minions.push(mTest);
    const wireBack = decompressSnapshot(compressSnapshot(snapshotWorld(wA), wireRoster), wireCfg, wireRoster);
    expect(wireBack.fighters[0]!.visibleMask).toBe(1);
    expect(wireBack.fighters[0]!.revealTicks).toEqual([0, 37]);
    const backMinion = wireBack.minions.find((m) => m.id === mTest.id)!;
    expect(backMinion.visibleMask).toBe(2);
    expect(backMinion.revealTicks).toEqual([19, 0]);
  }, 60000);
});
