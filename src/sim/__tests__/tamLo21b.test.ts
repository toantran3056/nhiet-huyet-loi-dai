import { describe, expect, it } from 'vitest';
import {
  createTamLoWorld,
  findFighter,
  getTamLoBushIndex,
  isActorVisibleToTeam,
  recomputeTamLoVision,
  step,
  TAM_LO_BUSHES,
  TAM_LO_REVEAL_TICKS,
} from '../index';
import { isTamLoBodyClearAt } from '../tamLo/nav';
import type { FighterState, World } from '../types';

// 21b: any skill cast from a bush (self buff included) reveals the caster for 72 ticks to an enemy team with a unit
// within 12m (always to the team of an enemy target); while revealed it is a normal target; afterwards it hides again.

function makeWorld(seed: number): World {
  const world = createTamLoWorld({ seed });
  world.phase = 'fighting';
  world.phaseTicksLeft = 0;
  world.minions.length = 0;
  for (const f of world.fighters) {
    f.cooldowns = {};
    f.x = f.teamId === 0 ? -74 : 74;
    f.z = f.teamId === 0 ? -74 : 74;
  }
  return world;
}

/** A bush circle centre plus an open (non-bush, walkable) spot `dist` m away, both >= 16m from every structure. */
function findBushAndOpenSpot(world: World, dist: number): { bx: number; bz: number; ox: number; oz: number } {
  for (const bush of TAM_LO_BUSHES) {
    for (const c of bush.circles) {
      if (c.r < 1.2 || !isTamLoBodyClearAt(c.x, c.z)) continue;
      if (world.structures.some((s) => Math.hypot(s.x - c.x, s.z - c.z) < 16)) continue;
      for (let k = 0; k < 16; k += 1) {
        const a = (k / 16) * Math.PI * 2;
        const ox = c.x + Math.cos(a) * dist;
        const oz = c.z + Math.sin(a) * dist;
        if (!isTamLoBodyClearAt(ox, oz) || getTamLoBushIndex(ox, oz) >= 0) continue;
        if (world.structures.some((s) => Math.hypot(s.x - ox, s.z - oz) < 16)) continue;
        return { bx: c.x, bz: c.z, ox, oz };
      }
    }
  }
  throw new Error('no bush with open ground nearby');
}

function put(f: FighterState, x: number, z: number): void {
  f.x = x;
  f.z = z;
  f.state = 'idle';
  f.moveTarget = null;
  f.targetId = null;
  f.mp = f.maxMp;
}

describe('21b Tam Lộ bush action reveal', () => {
  it('(a) self buff in a bush reveals to an enemy within 12m for 72 ticks, the enemy can target it, then loses it', () => {
    const world = makeWorld(2101);
    const spot = findBushAndOpenSpot(world, 8);
    const hider = findFighter(world, 7)!; // team 1
    const seeker = findFighter(world, 2)!; // team 0
    put(hider, spot.bx, spot.bz);
    put(seeker, spot.ox, spot.oz);
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, hider, 0)).toBe(false);

    // Hidden: target command is refused.
    step(world, [{ actor: seeker.id, type: 'target', targetId: hider.id }]);
    expect(seeker.targetId).not.toBe(hider.id);

    // Kinh Công (instant self buff) from inside the bush -> revealed to team 0 right away.
    step(world, [{ actor: hider.id, type: 'skill', skillId: 'kinhCong' }]);
    expect(hider.kinhCongTicks).toBeGreaterThan(0);
    expect(hider.revealTicks[0]).toBeGreaterThan(TAM_LO_REVEAL_TICKS - 3);
    expect(isActorVisibleToTeam(world, hider, 0)).toBe(true);

    // Revealed = selectable: click/Q target lands and the lock holds while revealed.
    step(world, [{ actor: seeker.id, type: 'target', targetId: hider.id, autoAttack: false }]);
    expect(seeker.targetId).toBe(hider.id);
    let ticks = 2;
    while (hider.revealTicks[0] > 1) {
      step(world, []);
      ticks += 1;
      expect(isActorVisibleToTeam(world, hider, 0)).toBe(true);
      expect(seeker.targetId).toBe(hider.id);
    }
    step(world, []);
    ticks += 1;
    expect(ticks).toBeGreaterThanOrEqual(TAM_LO_REVEAL_TICKS);
    expect(ticks).toBeLessThanOrEqual(TAM_LO_REVEAL_TICKS + 2);
    expect(isActorVisibleToTeam(world, hider, 0)).toBe(false);
    step(world, []);
    expect(seeker.targetId).toBeNull();
  });

  it('(a2) a buff with no enemy unit within 12m stays hidden', () => {
    const world = makeWorld(2102);
    const spot = findBushAndOpenSpot(world, 8);
    const hider = findFighter(world, 7)!;
    put(hider, spot.bx, spot.bz);
    recomputeTamLoVision(world);
    step(world, [{ actor: hider.id, type: 'skill', skillId: 'kinhCong' }]);
    expect(hider.kinhCongTicks).toBeGreaterThan(0);
    expect(hider.revealTicks[0]).toBe(0);
    expect(isActorVisibleToTeam(world, hider, 0)).toBe(false);
  });

  it('(b) a normal attack from a bush still reveals the attacker to the target team (19a)', () => {
    const world = makeWorld(2103);
    const spot = findBushAndOpenSpot(world, 7);
    const shooter = findFighter(world, 7)!;
    shooter.characterId = 'cungThu';
    const victim = findFighter(world, 2)!;
    put(shooter, spot.bx, spot.bz);
    put(victim, spot.ox, spot.oz);
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, shooter, 0)).toBe(false);
    let revealedAt = -1;
    for (let t = 0; t < 60 && revealedAt < 0; t += 1) {
      step(world, t === 0 ? [{ actor: shooter.id, type: 'target', targetId: victim.id }] : []);
      if (isActorVisibleToTeam(world, shooter, 0)) revealedAt = t;
    }
    expect(revealedAt).toBeGreaterThanOrEqual(0);
    expect(shooter.revealTicks[0]).toBeGreaterThan(0);
    // Victim can now lock the shooter back.
    step(world, [{ actor: victim.id, type: 'target', targetId: shooter.id, autoAttack: false }]);
    expect(victim.targetId).toBe(shooter.id);
  });
});
