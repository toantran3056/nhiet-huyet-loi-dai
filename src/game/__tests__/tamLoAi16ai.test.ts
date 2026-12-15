import { describe, expect, it } from 'vitest';
import { createAiController, type AiController } from '../ai';
import {
  assignTamLoTeamRoles,
  isEnemyTowerSafeToEnter,
  towerDangerRadius,
} from '../aiTamLo';
import { createTamLoMinion } from '../../sim/tamLo/tamLo';
import { createTamLoWorld, findFighter, recomputeTamLoVision, TAM_LO_BUSHES, TAM_LO_FOUNTAINS } from '../../sim';
import type { AiDifficulty } from '../flow';
import type { Command, FighterState, SimEvent, TamLoLaneId, TeamId, World } from '../../sim/types';

// 16ai: hand-built scenarios (no AI-vs-AI matches): positions / HP are set directly, the brain is run a few times.

function makeWorld(): World {
  const world = createTamLoWorld({ seed: 11 });
  world.phase = 'fighting';
  world.phaseTicksLeft = 0;
  world.tick = 4000;
  if (world.tamLo) world.tamLo.elapsedTicks = 4000;
  world.minions.length = 0;
  for (const f of world.fighters) {
    f.cooldowns = {};
    f.tier = 'normal';
    const fnt = TAM_LO_FOUNTAINS[f.teamId];
    f.x = fnt.x + (f.id % 5) * 0.5;
    f.z = fnt.z;
  }
  return world;
}

function place(f: FighterState, x: number, z: number, hpFrac = 1): void {
  f.x = x;
  f.z = z;
  f.hp = Math.round(f.maxHp * hpFrac);
}

function addMinion(world: World, teamId: TeamId, lane: TamLoLaneId, x: number, z: number, hp?: number) {
  const m = createTamLoMinion(5000 + world.minions.length, 'melee', lane, teamId, x, z, 0, 0);
  if (hp !== undefined) m.hp = hp;
  world.minions.push(m);
  return m;
}

function run(world: World, ctrl: AiController, ticks = 60, events: readonly SimEvent[] = []): Command[] {
  const out: Command[] = [];
  recomputeTamLoVision(world);
  ctrl.observeEvents?.(events);
  for (let i = 0; i < ticks; i += 1) {
    world.tick += 1;
    if (world.tamLo) world.tamLo.elapsedTicks += 1;
    if (world.tick % 15 === 0) recomputeTamLoVision(world);
    out.push(...ctrl.nextCommands(world));
  }
  return out;
}

/** Make fighter `id` of team 0 the mid laner (kiemKhach) and everybody else a lane-neutral archer/healer. */
function makeMid(world: World, id: number): FighterState {
  const bot = findFighter(world, id)!;
  for (const f of world.fighters) if (f.teamId === bot.teamId) f.characterId = f.id === id ? 'kiemKhach' : f.id % 2 ? 'cungThu' : 'daiPhu';
  return bot;
}

const mk = (diff: AiDifficulty, id: number) => createAiController(diff, 99 + id * 977, id);
const moves = (c: Command[]) => c.filter((x): x is Extract<Command, { type: 'move' }> => x.type === 'move');

describe('16ai Tam Lộ AI role assignment', () => {
  it('assigns 1 top, 1 mid, 2 bot, 1 roam by character, deterministically', () => {
    const world = makeWorld();
    const chars = ['cungThu', 'daiPhu', 'quyenSu', 'ninja', 'daoKhach'];
    world.fighters.filter((f) => f.teamId === 0).forEach((f, i) => {
      f.characterId = chars[i]!;
    });
    const a = assignTamLoTeamRoles(world, 0).roles;
    const b = assignTamLoTeamRoles(world, 0).roles;
    expect([...a.entries()]).toEqual([...b.entries()]);
    const counts: Record<string, number> = {};
    for (const r of a.values()) counts[r] = (counts[r] ?? 0) + 1;
    expect(counts).toEqual({ top: 1, mid: 1, bot: 2, roam: 1 });
    expect(a.get(0)).toBe('bot'); // cung thu
    expect(a.get(1)).toBe('bot'); // dai phu
    expect(a.get(2)).toBe('top'); // quyen su / dao khach go top
    expect(a.get(3)).toBe('roam'); // ninja roams
  });

  it('a human occupies the slot of the lane they walk to', () => {
    const world = makeWorld();
    const human = findFighter(world, 2)!;
    human.tier = 'human';
    human.x = -66;
    human.z = -20; // top lane
    const roles = assignTamLoTeamRoles(world, 0).roles;
    expect(roles.get(2)).toBe('top');
    const others = [...roles.entries()].filter(([id]) => id !== 2).map(([, r]) => r);
    expect(others).not.toContain('top');
  });
});

describe('16ai Tam Lộ AI laning', () => {
  it('stands behind the lead allied minion (toward home) and does not pass the outer tower without a wave', () => {
    const world = makeWorld();
    const bot = findFighter(world, 1)!; // team 0
    bot.characterId = 'kiemKhach';
    for (const f of world.fighters) if (f.teamId === 0 && f.id !== 1) f.characterId = 'cungThu';
    // lane in front of the outer mid tower (-27,-27): minions ahead at (-15,-15)
    addMinion(world, 0, 'mid', -15, -15);
    addMinion(world, 0, 'mid', -17, -17);
    place(bot, -21, -21);
    const ctrl = mk('hard', 1);
    const cmds = run(world, ctrl, 90);
    const m = moves(cmds).filter((c) => c.actor === 1);
    expect(m.length).toBeGreaterThan(0);
    const last = m[m.length - 1]!;
    // mid lane progress ~ x+z; lead minion at -30; stand behind it (home side) i.e. x+z <= -30
    expect(last.x + last.z).toBeLessThanOrEqual(-29);
    const distToLead = Math.hypot(last.x + 15, last.z + 15);
    expect(distToLead).toBeGreaterThan(1.5);
    expect(distToLead).toBeLessThan(8);

    // no wave at all: never walks beyond the outer tower
    world.minions.length = 0;
    place(bot, -35, -35);
    const ctrl2 = mk('hard', 1);
    const m2 = moves(run(world, ctrl2, 90)).filter((c) => c.actor === 1);
    for (const c of m2) expect(c.x + c.z).toBeLessThanOrEqual(-54 + 6);
  });

  it('last-hits a dying enemy minion in range (normal+ difficulty)', () => {
    const world = makeWorld();
    const bot = makeMid(world, 1);
    place(bot, -21, -21);
    addMinion(world, 0, 'mid', -18, -18);
    addMinion(world, 0, 'mid', -19, -19);
    const full = addMinion(world, 1, 'mid', -16, -16);
    const dying = addMinion(world, 1, 'mid', -17, -14, 3);
    void full;
    const cmds = run(world, mk('hard', 1), 120).filter((c) => c.actor === 1);
    const t = cmds.filter((c) => c.type === 'target');
    expect(t.some((c) => c.type === 'target' && c.targetId === dying.id)).toBe(true);
  });

  it('does not enter an enemy tower range without covering minions and backs off when targeted', () => {
    const world = makeWorld();
    const bot = makeMid(world, 1);
    // enemy outer mid tower id 209 at (27,27)
    const tower = world.structures.find((s) => s.id === 209)!;
    place(bot, 20, 20);
    const cmds = moves(run(world, mk('normal', 1), 60)).filter((c) => c.actor === 1);
    expect(cmds.length).toBeGreaterThan(0);
    const danger = towerDangerRadius(tower);
    const last = cmds[cmds.length - 1]!;
    expect(Math.hypot(last.x - tower.x, last.z - tower.z)).toBeGreaterThanOrEqual(danger - 0.6);
    expect(last.x + last.z).toBeLessThan(54); // moves back toward its own side
  });

  it('isEnemyTowerSafeToEnter needs the tower aimed at an ally minion and >= 2 ally minions inside', () => {
    const world = makeWorld();
    const tower = world.structures.find((s) => s.id === 209)!;
    const m1 = addMinion(world, 0, 'mid', 22, 22);
    addMinion(world, 0, 'mid', 21, 21);
    tower.targetId = null;
    expect(isEnemyTowerSafeToEnter(world, tower, 0)).toBe(false);
    tower.targetId = m1.id;
    expect(isEnemyTowerSafeToEnter(world, tower, 0)).toBe(true);
    world.minions.pop();
    expect(isEnemyTowerSafeToEnter(world, tower, 0)).toBe(false);
  });

  it('pushes an enemy tower when allied minions tank it and no enemy hero is near', () => {
    const world = makeWorld();
    const bot = makeMid(world, 1);
    const tower = world.structures.find((s) => s.id === 209)!;
    const m1 = addMinion(world, 0, 'mid', 20, 20);
    addMinion(world, 0, 'mid', 21, 21);
    addMinion(world, 0, 'mid', 19, 19);
    tower.targetId = m1.id;
    place(bot, 15, 15);
    const cmds = run(world, mk('hard', 1), 150).filter((c) => c.actor === 1);
    expect(cmds.some((c) => c.type === 'target' && c.targetId === tower.id)).toBe(true);
  });
});

describe('16ai Tam Lộ AI defence, retreat and visibility', () => {
  it('returns to defend an ally tower being hit by a visible enemy hero within 40m', () => {
    const world = makeWorld();
    const bot = findFighter(world, 0)!;
    bot.characterId = 'quyenSu';
    const tower = world.structures.find((s) => s.id === 202)!; // (-27,-27)
    const enemy = findFighter(world, 5)!;
    place(enemy, -22, -22);
    place(bot, -50, -20);
    tower.targetId = null;
    const ev: SimEvent[] = [
      { type: 'hit', tick: world.tick, actor: enemy.id, targetId: tower.id } as unknown as SimEvent,
    ];
    const cmds = run(world, mk('hard', 0), 60, ev).filter((c) => c.actor === 0);
    const mv = moves(cmds);
    const tg = cmds.filter((c) => c.type === 'target');
    const closer = mv.some((c) => Math.hypot(c.x + 27, c.z + 27) < Math.hypot(bot.x + 27, bot.z + 27));
    expect(closer || tg.length > 0).toBe(true);
  });

  it('retreats and recalls at low HP when no enemy is near; stays on lane at high HP', () => {
    const world = makeWorld();
    const bot = findFighter(world, 1)!;
    place(bot, -20, -20, 0.2);
    const cmds = run(world, mk('normal', 1), 120).filter((c) => c.actor === 1);
    expect(cmds.some((c) => c.type === 'recall')).toBe(true);

    const world2 = makeWorld();
    const bot2 = findFighter(world2, 1)!;
    place(bot2, -20, -20, 0.9);
    bot2.inv.gold = 0; // 16am: unspent gold would make the bot recall to shop
    const cmds2 = run(world2, mk('normal', 1), 120).filter((c) => c.actor === 1);
    expect(cmds2.some((c) => c.type === 'recall')).toBe(false);
  });

  it('does not recall with a visible enemy hero close by; it retreats instead', () => {
    const world = makeWorld();
    const bot = findFighter(world, 1)!;
    const enemy = findFighter(world, 6)!;
    place(bot, -20, -20, 0.15);
    place(enemy, -14, -14);
    const cmds = run(world, mk('hard', 1), 60).filter((c) => c.actor === 1);
    expect(cmds.some((c) => c.type === 'recall')).toBe(false);
    expect(moves(cmds).length).toBeGreaterThan(0);
  });

  it('never targets or chases an enemy hidden in a bush; reacts when visibility changes', () => {
    const bush = TAM_LO_BUSHES[0]!;
    const c0 = bush.circles[0]!;
    const world = makeWorld();
    const bot = makeMid(world, 1);
    const enemy = findFighter(world, 7)!;
    place(enemy, c0.x, c0.z);
    place(bot, c0.x - c0.r - 2.5, c0.z - c0.r - 2.5);
    recomputeTamLoVision(world);
    const hidden = run(world, mk('hard', 1), 90).filter((c) => c.actor === 1);
    expect(hidden.some((c) => c.type === 'target' && c.targetId === enemy.id)).toBe(false);

    // same geometry, but the enemy steps out of the bush into plain sight -> now it may be engaged
    const world2 = makeWorld();
    const bot2 = findFighter(world2, 1)!;
    bot2.characterId = 'quyenSu';
    const enemy2 = findFighter(world2, 7)!;
    place(enemy2, c0.x - c0.r - 6, c0.z - c0.r - 6);
    place(bot2, c0.x - c0.r - 8.5, c0.z - c0.r - 8.5);
    const open = run(world2, mk('hard', 1), 120).filter((c) => c.actor === 1);
    expect(open.some((c) => c.type === 'target' || c.type === 'skill')).toBe(true);
  });
});
