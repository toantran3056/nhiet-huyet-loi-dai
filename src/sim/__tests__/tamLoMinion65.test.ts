import { describe, expect, it } from 'vitest';
import { buildTamLoRoster, createTamLoWorld, recomputeTamLoVision, step } from '../index';
import { TAM_LO_LANE_ROUTES } from '../tamLo/mapConfig';
import { createTamLoMinion } from '../tamLo/tamLo';

describe('65: Tam Lo minions advance smoothly forward after combat and anchored attackers are not shoved by crowds', () => {
  it('minion past an earlier waypoint after combat keeps advancing forward instead of walking backward', () => {
    const roster = buildTamLoRoster([], 6501);
    const w = createTamLoWorld({ seed: 6501, roster });
    w.phase = 'fighting';
    w.phaseTicksLeft = 0;
    w.tick = 2000;
    w.tamLo!.elapsedTicks = 2000;
    w.minions.length = 0;
    for (const f of w.fighters) {
      f.hp = 0;
      f.state = 'dead';
      f.respawnTicks = 1e9;
    }

    // Team 0 top route has multiple waypoints (base -> corner -> enemy base).
    // Place a minion ahead of waypoint 1 (slightly off-center from a fight) while waypointIndex is still 1.
    const route = TAM_LO_LANE_ROUTES[0].top;
    const wp1 = route.waypoints[1]!;
    const wp2 = route.waypoints[2]!;
    const midX = (wp1.x + wp2.x) * 0.5;
    const midZ = (wp1.z + wp2.z) * 0.5;
    const m = createTamLoMinion(7001, 'melee', 'top', 0, midX, midZ - 3, 0, 0);
    m.waypointIndex = 1;
    w.minions.push(m);
    recomputeTamLoVision(w);

    const startDistToNext = Math.hypot(m.x - wp2.x, m.z - wp2.z);
    for (let t = 0; t < 48; t += 1) {
      step(w, []);
    }
    const endDistToNext = Math.hypot(m.x - wp2.x, m.z - wp2.z);
    expect(m.waypointIndex).toBeGreaterThanOrEqual(2);
    expect(endDistToNext).toBeLessThan(startDistToNext - 2);
  });

  it('anchored frontline minion attacking an enemy is not shoved out of position by a crowd of allied minions behind it', () => {
    const roster = buildTamLoRoster([], 6502);
    const w = createTamLoWorld({ seed: 6502, roster });
    w.phase = 'fighting';
    w.phaseTicksLeft = 0;
    w.tick = 2000;
    w.tamLo!.elapsedTicks = 2000;
    w.minions.length = 0;
    for (const f of w.fighters) {
      f.hp = 0;
      f.state = 'dead';
      f.respawnTicks = 1e9;
    }

    // One frontline team 0 melee minion right in attack range of a tanky enemy minion
    const front = createTamLoMinion(7100, 'melee', 'mid', 0, 0, 0, 0, 0);
    front.maxHp = front.hp = 50000;
    const enemy = createTamLoMinion(7200, 'melee', 'mid', 1, 1.0, 0, Math.PI, 0);
    enemy.maxHp = enemy.hp = 50000;
    front.targetId = enemy.id;
    enemy.targetId = front.id;
    w.minions.push(front, enemy);

    // Pack 6 allied melee minions right behind `front` trying to reach `enemy`
    for (let i = 0; i < 6; i += 1) {
      const m = createTamLoMinion(7101 + i, 'melee', 'mid', 0, -0.5 - (i % 3) * 0.35, (Math.floor(i / 3) - 0.5) * 0.4, 0, 0);
      m.maxHp = m.hp = 50000;
      m.targetId = enemy.id;
      w.minions.push(m);
    }
    recomputeTamLoVision(w);

    const startX = front.x;
    const startZ = front.z;
    for (let t = 0; t < 60; t += 1) {
      step(w, []);
    }
    // Frontline anchored attacker stayed rock-solid at its attack spot (displacement < 0.15m)
    expect(Math.hypot(front.x - startX, front.z - startZ)).toBeLessThan(0.15);
  });
});
