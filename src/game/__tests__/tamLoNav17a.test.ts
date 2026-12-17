import { describe, expect, it } from 'vitest';
import {
  createTamLoWorld,
  findFighter,
  isTamLoBodyClearAt,
  step,
  TAM_LO_HOMES,
} from '../../sim/index';
import { isTamLoWalkableAt, TAM_LO_CAMPS, TAM_LO_GRID, TAM_LO_GRID_SIZE, isTamLoWallClass, tamLoCellCenter } from '../../sim/tamLo/mapGrid';
import { createAiController } from '../ai';
import { clampSafeTamLoPoint, steerTamLoDestination } from '../aiTamLo';
import { clampSafeArenaPoint } from '../aiTeam';

describe('17a Tam Lộ AI terrain navigation & wall clamping', () => {
  it('routes a Tam Lộ bot ordered to TAM_LO_CAMPS[0] cleanly around walls within 900 ticks', () => {
    const world = createTamLoWorld({ seed: 1701 });
    while (world.phase === 'countdown') {
      step(world, []);
    }
    // Keep enemy team in base so combat doesn't pull the bot off-route
    for (const f of world.fighters) {
      if (f.teamId === 1) {
        f.x = TAM_LO_HOMES[1].x;
        f.z = TAM_LO_HOMES[1].z;
      }
    }

    const botFighter = findFighter(world, 0)!;
    // Start near Blue home outside fountain
    botFighter.x = -62;
    botFighter.z = -58;

    const goal = TAM_LO_CAMPS[0]!;
    let arrivedTick = -1;
    for (let t = 1; t <= 900; t += 1) {
      const wp = steerTamLoDestination(botFighter, goal.x, goal.z, world);
      expect(isTamLoBodyClearAt(wp.x, wp.z)).toBe(true);
      const needCmd =
        botFighter.state !== 'move' ||
        botFighter.moveTarget === null ||
        Math.hypot(botFighter.moveTarget.x - wp.x, botFighter.moveTarget.z - wp.z) > 0.5;
      step(world, needCmd ? [{ actor: 0, type: 'move', x: wp.x, z: wp.z }] : []);
      expect(isTamLoWalkableAt(botFighter.x, botFighter.z)).toBe(true);
      expect(isTamLoBodyClearAt(botFighter.x, botFighter.z)).toBe(true);
      if (Math.hypot(botFighter.x - goal.x, botFighter.z - goal.z) <= 1.2) {
        arrivedTick = t;
        break;
      }
    }

    expect(arrivedTick).toBeGreaterThan(0);
    expect(arrivedTick).toBeLessThanOrEqual(900);
  });

  it('clampSafeTamLoPoint and clampSafeArenaPoint snap wall coordinates to walkable terrain in tamLo mode', () => {
    const world = createTamLoWorld({ seed: 1702 });
    let checked = 0;
    for (let r = 40; r < 280 && checked < 10; r += 11) {
      for (let c = 40; c < 280 && checked < 10; c += 13) {
        if (!isTamLoWallClass(TAM_LO_GRID[r * TAM_LO_GRID_SIZE + c]!)) continue;
        const w = tamLoCellCenter(r, c);
        const ptA = clampSafeTamLoPoint(w.x, w.z, world, 0);
        const ptB = clampSafeArenaPoint(w.x, w.z, world.config.arenaHalfSize, world.config.obstacles, 'tamLo');
        expect(isTamLoBodyClearAt(ptA.x, ptA.z)).toBe(true);
        expect(isTamLoBodyClearAt(ptB.x, ptB.z)).toBe(true);
        checked += 1;
      }
    }
    expect(checked).toBe(10);
  });

  it('Tam Lộ AI controllers (easy cungThu & hard thietThuong) issue only walkable move commands and stay off walls', () => {
    const world = createTamLoWorld({
      seed: 1703,
      players: [{ name: 'Archer', teamId: 0, characterId: 'cungThu' }],
    });
    while (world.phase === 'countdown') step(world, []);

    const archer = world.fighters.find((f) => f.teamId === 0 && f.characterId === 'cungThu')!;
    const melee = world.fighters.find((f) => f.teamId === 0 && f.id !== archer.id)!;
    const enemy = world.fighters.find((f) => f.teamId === 1)!;
    const ai0 = createAiController('easy', 1703, archer.id);
    const ai1 = createAiController('hard', 1704, melee.id);
    const ai5 = createAiController('normal', 1705, enemy.id);

    for (let t = 0; t < 240; t += 1) {
      const cmds = [...ai0.nextCommands(world), ...ai1.nextCommands(world), ...ai5.nextCommands(world)];
      for (const c of cmds) {
        if (c.type === 'move') {
          expect(isTamLoBodyClearAt(c.x, c.z)).toBe(true);
        }
      }
      const events = step(world, cmds);
      ai0.observeEvents?.(events);
      ai1.observeEvents?.(events);
      ai5.observeEvents?.(events);
      for (const f of world.fighters) {
        expect(isTamLoBodyClearAt(f.x, f.z)).toBe(true);
      }
    }
  });
});
