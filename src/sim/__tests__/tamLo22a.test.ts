import { describe, expect, it } from 'vitest';
import { createTamLoWorld, findFighter, recomputeTamLoVision, step } from '../index';
import { createTamLoMinion } from '../tamLo/tamLo';

describe('22a Tam Lộ: a killing blow on an ally hero still pulls tower aggro', () => {
  it('tower switches from a minion to the enemy hero whose hit kills an ally inside tower range', () => {
    const world = createTamLoWorld({
      seed: 2201,
      players: [
        { name: 'BlueCung', characterId: 'cungThu', teamId: 0 },
        { name: 'BlueThiet', characterId: 'thietThuong', teamId: 0 },
        { name: 'RedCung', characterId: 'cungThu', teamId: 1 },
        { name: 'RedThiet', characterId: 'thietThuong', teamId: 1 },
      ],
    });
    while (world.phase === 'countdown') step(world);
    for (const f of world.fighters) {
      f.x = f.teamId === 0 ? -74 : 74;
      f.z = f.teamId === 0 ? -74 : 74;
      f.moveTarget = null;
      f.targetId = null;
    }
    const tower = world.structures.find((s) => s.id === 209)!; // Team 1 mid outer
    const minion = createTamLoMinion(6101, 'melee', 'mid', 0, tower.x - 3.0, tower.z, 0, 0);
    minion.hp = 50000;
    minion.maxHp = 50000;
    world.minions.push(minion);

    const attacker = findFighter(world, 0)!;
    const victim = findFighter(world, 5)!;
    attacker.x = tower.x - 6.0;
    attacker.z = tower.z;
    victim.x = tower.x - 6.0;
    victim.z = tower.z + 6.0;
    victim.hp = 1; // the first hit kills
    recomputeTamLoVision(world);
    step(world);
    expect(tower.targetId).toBe(minion.id);

    let killTickSwitched = false;
    for (let t = 0; t < 90; t += 1) {
      const evs = step(world, t === 0 ? [{ actor: attacker.id, type: 'target', targetId: victim.id }] : []);
      if (evs.some((e) => e.type === 'hit' && e.actor === attacker.id && e.targetId === victim.id)) {
        expect(victim.hp).toBeLessThanOrEqual(0);
        expect(tower.targetId).toBe(attacker.id);
        killTickSwitched = true;
        break;
      }
    }
    expect(killTickSwitched).toBe(true);
  });
});
