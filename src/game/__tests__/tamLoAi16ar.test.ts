import { describe, expect, it } from 'vitest';
import {
  createTamLoAiBrain,
  estimateWalkHomeSeconds,
  evaluateTamLoTeamPlan,
  shouldWalkHomeInsteadOfRecall,
  type TamLoAiBrain,
  type TamLoTeamPlannerState,
} from '../aiTamLo';
import { TAM_LO_DIFFICULTY_CONFIG } from '../aiConfig';
import {
  createTamLoWorld,
  findFighter,
  recomputeTamLoVision,
  TAM_LO_BUSHES,
  TAM_LO_FOUNTAIN_RADIUS,
  TAM_LO_FOUNTAINS,
  TAM_LO_PRESSURE_START_TICKS,
  TAM_LO_TICKS_PER_REAL_SEC,
} from '../../sim';
import { createTamLoMinion } from '../../sim/tamLo/tamLo';
import type { AiDifficulty } from '../flow';
import type { Command, FighterState, TamLoLaneId, TeamId, World } from '../../sim/types';

// 16ar: hand-built scenarios only (no AI-vs-AI duration or win-rate tests).

function makeWorld(): World {
  const world = createTamLoWorld({ seed: 16 });
  world.phase = 'fighting';
  world.phaseTicksLeft = 0;
  world.tick = 4000;
  if (world.tamLo) world.tamLo.elapsedTicks = 4000;
  world.minions.length = 0;
  for (const f of world.fighters) {
    f.cooldowns = {};
    f.tier = 'normal';
    f.inv.gold = 0;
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
  f.state = 'idle';
  f.respawnTicks = 0;
}

function killEnemy(f: FighterState, respawnSec: number): void {
  f.hp = 0;
  f.state = 'dead';
  f.respawnTicks = Math.round(respawnSec * TAM_LO_TICKS_PER_REAL_SEC);
  f.visibleMask = 1 << f.teamId;
}

function addMinion(world: World, teamId: TeamId, lane: TamLoLaneId, x: number, z: number, hp?: number) {
  const m = createTamLoMinion(6000 + world.minions.length, 'melee', lane, teamId, x, z, 0, 0);
  if (hp !== undefined) m.hp = hp;
  world.minions.push(m);
  return m;
}

interface Bot {
  readonly id: number;
  readonly brain: TamLoAiBrain;
  readonly fought: number[];
}

function makeBot(diff: AiDifficulty, id: number): Bot {
  const fought: number[] = [];
  const brain = createTamLoAiBrain({
    difficulty: diff,
    actorId: id,
    seed: 1600 + id * 977,
    execCombat: (obs) => {
      fought.push(obs.opponent.id);
      return [{ actor: id, type: 'target', targetId: obs.opponent.id }];
    },
    resetCombatState: () => {},
  });
  return { id, brain, fought };
}

function runBots(world: World, bots: readonly Bot[], ticks: number): Map<number, Command[]> {
  const byActor = new Map<number, Command[]>();
  for (const b of bots) byActor.set(b.id, []);
  recomputeTamLoVision(world);
  for (let i = 0; i < ticks; i += 1) {
    world.tick += 1;
    if (world.tamLo) world.tamLo.elapsedTicks += 1;
    if (world.tick % 15 === 0) recomputeTamLoVision(world);
    for (const b of bots) {
      byActor.get(b.id)!.push(...b.brain.nextCommands(world));
    }
  }
  return byActor;
}

const moves = (c: readonly Command[]) =>
  c.filter((x): x is Extract<Command, { type: 'move' }> => x.type === 'move');

describe('16ar config flags', () => {
  it('enables teamMacroPlan and walkHomeWhenClose only on hard / superHard', () => {
    expect(TAM_LO_DIFFICULTY_CONFIG.easy.teamMacroPlan).toBe(false);
    expect(TAM_LO_DIFFICULTY_CONFIG.easy.walkHomeWhenClose).toBe(false);
    expect(TAM_LO_DIFFICULTY_CONFIG.normal.teamMacroPlan).toBe(false);
    expect(TAM_LO_DIFFICULTY_CONFIG.normal.walkHomeWhenClose).toBe(false);

    for (const tier of ['hard', 'superHard'] as const) {
      const cfg = TAM_LO_DIFFICULTY_CONFIG[tier];
      expect(cfg.teamMacroPlan).toBe(true);
      expect(cfg.teamPlanUpdateTicks).toBe(48);
      expect(cfg.teamPlanMinHoldTicks).toBe(8 * TAM_LO_TICKS_PER_REAL_SEC);
      expect(cfg.walkHomeWhenClose).toBe(true);
      expect(cfg.walkHomeMarginSec).toBe(1.0);
    }
  });
});

describe('16ar Scenario 1: DEFEND_LANE', () => {
  it('two visible enemies near Team 0 mid outer tower (45% HP) trigger DEFEND_LANE(mid) with 3 closest >=40% HP bots; others hold lane', () => {
    const world = makeWorld();
    const team0 = world.fighters.filter((f) => f.teamId === 0).sort((a, b) => a.id - b.id);
    const chars = ['cungThu', 'daiPhu', 'kiemKhach', 'quyenSu', 'ninja'];
    team0.forEach((f, idx) => {
      f.characterId = chars[idx]!;
    });

    const midOuter = world.structures.find((s) => s.id === 202)!; // Team 0 mid outer (-30.54, -23.46)
    midOuter.hp = Math.round(midOuter.maxHp * 0.45);

    // Distances to midOuter:
    // bot 2 (kiemKhach, mid): 4 m, HP 100% -> picked (#1)
    // bot 4 (ninja, roam): 10 m, HP 35% -> skipped (< 40% HP!)
    // bot 3 (quyenSu, top): 22 m, HP 100% -> picked (#2)
    // bot 0 (cungThu, bot): 30 m, HP 100% -> picked (#3)
    // bot 1 (daiPhu, bot): 60 m, HP 100% -> holds bot lane (4th)
    place(team0[2]!, midOuter.x - 4, midOuter.z - 4, 1.0);
    place(team0[4]!, midOuter.x - 10, midOuter.z, 0.35);
    place(team0[3]!, midOuter.x - 22, midOuter.z + 2, 1.0);
    place(team0[0]!, midOuter.x + 25, midOuter.z - 16, 1.0);
    place(team0[1]!, 10, -65, 1.0);

    const enemies = world.fighters.filter((f) => f.teamId === 1);
    place(enemies[0]!, midOuter.x + 5, midOuter.z + 5);
    place(enemies[1]!, midOuter.x + 7, midOuter.z + 4);
    recomputeTamLoVision(world);

    const state = evaluateTamLoTeamPlan({ world, selfOrTeam: 0 });
    expect(state.plan.mode).toBe('DEFEND_LANE');
    expect(state.plan.lane).toBe('mid');
    expect(state.plan.targetStructureId).toBe(midOuter.id);
    expect(state.plan.assignedIds).toHaveLength(3);
    expect(state.plan.assignedIds).toEqual([team0[2]!.id, team0[3]!.id, team0[0]!.id]);
    expect(state.plan.assignedIds).not.toContain(team0[4]!.id);
    expect(state.plan.assignedIds).not.toContain(team0[1]!.id);

    // Run full hard bots: assigned bots move/fight toward midOuter; unassigned bot 1 holds bot lane.
    const bots = team0.map((f) => makeBot('hard', f.id));
    const cmds = runBots(world, bots, 25);
    const mv3 = moves(cmds.get(team0[3]!.id)!);
    expect(mv3.length).toBeGreaterThan(0);
    const last3 = mv3[mv3.length - 1]!;
    expect(Math.hypot(last3.x - midOuter.x, last3.z - midOuter.z)).toBeLessThan(
      Math.hypot(-52.54 - midOuter.x, -21.46 - midOuter.z),
    );
    // Unassigned bot 1 holds bot lane (stays near z ~ -65, does not rotate to mid)
    for (const m of moves(cmds.get(team0[1]!.id)!)) {
      expect(m.z).toBeLessThan(-45);
    }
  });
});

describe('16ar Scenario 2: PUSH_TOWER and window cancellation', () => {
  it('3 enemies dead (>= 15s) + allied minions on top -> PUSH_TOWER(top) with 3-4 bots; cancels to SPLIT when respawn < 3s or defenders appear', () => {
    const world = makeWorld();
    const team0 = world.fighters.filter((f) => f.teamId === 0).sort((a, b) => a.id - b.id);
    // Spread team 0 around mid/top
    place(team0[0]!, -66, 20);
    place(team0[1]!, -40, 40);
    place(team0[2]!, -20, 20);
    place(team0[3]!, -30, -25);
    place(team0[4]!, 5, -60);

    // Allied wave pushing Team 1 outer top tower 207 (-9, 61)
    addMinion(world, 0, 'top', -16, 61);
    addMinion(world, 0, 'top', -18, 61);
    addMinion(world, 0, 'top', -20, 61);

    const enemies = world.fighters.filter((f) => f.teamId === 1);
    killEnemy(enemies[0]!, 16);
    killEnemy(enemies[1]!, 17);
    killEnemy(enemies[2]!, 18);
    // Other 2 enemies at their fountain (not on top)
    recomputeTamLoVision(world);

    const bots = team0.map((f) => makeBot('hard', f.id));
    runBots(world, bots, 15);
    const plan = bots[0]!.brain.getTeamPlan()!;
    expect(plan.mode).toBe('PUSH_TOWER');
    expect(plan.lane).toBe('top');
    expect(plan.targetStructureId).toBe(207);
    expect(plan.assignedIds.length).toBeGreaterThanOrEqual(3);
    expect(plan.assignedIds.length).toBeLessThanOrEqual(4);
    expect(plan.rallyPoint).not.toBeNull();

    // Case A: respawn timers drop below 3s -> window closes -> SPLIT
    enemies[0]!.respawnTicks = 2 * TAM_LO_TICKS_PER_REAL_SEC;
    enemies[1]!.respawnTicks = 2 * TAM_LO_TICKS_PER_REAL_SEC;
    enemies[2]!.respawnTicks = 2 * TAM_LO_TICKS_PER_REAL_SEC;
    runBots(world, bots, 2);
    expect(bots[0]!.brain.getTeamPlan()!.mode).toBe('SPLIT');

    // Re-open window (respawn >= 15s again), wait 1s update -> back to PUSH_TOWER(top)
    killEnemy(enemies[0]!, 16);
    killEnemy(enemies[1]!, 16);
    killEnemy(enemies[2]!, 16);
    runBots(world, bots, 49);
    expect(bots[0]!.brain.getTeamPlan()!.mode).toBe('PUSH_TOWER');
    expect(bots[0]!.brain.getTeamPlan()!.lane).toBe('top');

    // Case B: enough enemy defenders appear near top tower -> closes to SPLIT
    place(enemies[3]!, -12, 61);
    place(enemies[4]!, -10, 58);
    recomputeTamLoVision(world);
    runBots(world, bots, 2);
    expect(bots[0]!.brain.getTeamPlan()!.mode).toBe('SPLIT');
  });

  it('triggers PUSH_TOWER when >= 3 enemies show far away (>= 40m) and top has minions & low-HP tower', () => {
    const world = makeWorld();
    const topOuter = world.structures.find((s) => s.id === 207)!;
    topOuter.hp = 4500;
    addMinion(world, 0, 'top', -15, 61);
    const enemies = world.fighters.filter((f) => f.teamId === 1);
    // 4 enemies visible at bot lane (> 100 m away from top outer (-9, 61)), 1 enemy at mid (> 45 m away)
    place(enemies[0]!, 66, -20);
    place(enemies[1]!, 64, -22);
    place(enemies[2]!, 68, -18);
    place(enemies[3]!, 60, -25);
    place(enemies[4]!, 30, 20);
    // Place an allied minion near bot so those 4 enemies are visible to Team 0
    addMinion(world, 0, 'bot', 60, -20);
    addMinion(world, 0, 'mid', 26, 20);
    recomputeTamLoVision(world);

    const st = evaluateTamLoTeamPlan({ world, selfOrTeam: 0 });
    expect(st.plan.mode).toBe('PUSH_TOWER');
    expect(st.plan.lane).toBe('top');
    expect(st.plan.reason).toBe('split_enemies');
  });
});

describe('16ar Scenario 3: Shared deterministic team plan parity', () => {
  it('calling evaluateTamLoTeamPlan from the perspective of two different bots on the same team returns identical plans', () => {
    const world = makeWorld();
    const team0 = world.fighters.filter((f) => f.teamId === 0).sort((a, b) => a.id - b.id);
    const midOuter = world.structures.find((s) => s.id === 202)!;
    midOuter.hp = Math.round(midOuter.maxHp * 0.35);
    place(team0[0]!, -66, 0);
    place(team0[1]!, -32, -25);
    place(team0[2]!, 0, 0);
    place(team0[3]!, 20, -60);
    place(team0[4]!, -50, -50);
    const enemies = world.fighters.filter((f) => f.teamId === 1);
    place(enemies[0]!, midOuter.x + 5, midOuter.z + 5);
    place(enemies[1]!, midOuter.x + 6, midOuter.z + 6);
    recomputeTamLoVision(world);

    const fromBotA = evaluateTamLoTeamPlan({ world, selfOrTeam: team0[0]! });
    const fromBotB = evaluateTamLoTeamPlan({ world, selfOrTeam: team0[3]! });
    expect(fromBotA.plan).toEqual(fromBotB.plan);

    // Also across multiple ticks with independent brain instances (even if one bot dies!)
    const bots = team0.map((f) => makeBot('hard', f.id));
    runBots(world, bots, 10);
    killEnemy(team0[2]!, 10);
    runBots(world, bots, 55);
    const p0 = bots[0]!.brain.getTeamPlan();
    for (let i = 1; i < bots.length; i += 1) {
      expect(bots[i]!.brain.getTeamPlan()).toEqual(p0);
    }
  });
});

describe('16ar Scenario 4: Walk home when close instead of Recall', () => {
  it('low-HP hard bot <= 15m from fountain rim (near barracks) moves toward fountain and does not recall; mid-map recalls', () => {
    const worldClose = makeWorld();
    const meClose = findFighter(worldClose, 1)!;
    const fnt = TAM_LO_FOUNTAINS[0];
    // (-60, -60) is 19.8m from (-74, -74) -> 11.8m from rim (<= 15m, ~2.1s walk <= 7s)
    place(meClose, -60, -60, 0.2);
    expect(estimateWalkHomeSeconds(worldClose, meClose)).toBeLessThanOrEqual(7);
    expect(shouldWalkHomeInsteadOfRecall(worldClose, meClose, TAM_LO_DIFFICULTY_CONFIG.hard)).toBe(true);

    const botClose = makeBot('hard', 1);
    const cmdsClose = runBots(worldClose, [botClose], 25).get(1)!;
    expect(cmdsClose.some((c) => c.type === 'recall')).toBe(false);
    const mvClose = moves(cmdsClose);
    expect(mvClose.length).toBeGreaterThan(0);
    const lastClose = mvClose[mvClose.length - 1]!;
    expect(Math.hypot(lastClose.x - fnt.x, lastClose.z - fnt.z)).toBeLessThan(
      Math.hypot(-60 - fnt.x, -60 - fnt.z),
    );

    // Normal tier at the exact same close spot still recalls (unchanged behavior)
    const worldNormal = makeWorld();
    const meNorm = findFighter(worldNormal, 1)!;
    place(meNorm, -60, -60, 0.2);
    const botNorm = makeBot('normal', 1);
    const cmdsNorm = runBots(worldNormal, [botNorm], 20).get(1)!;
    expect(cmdsNorm.some((c) => c.type === 'recall')).toBe(true);

    // Hard bot far from home but inside its own outer mid tower ring, safe, low HP -> recalls (22b: the open map
    // centre is no longer a safe recall spot, see tamLoAi22b (d))
    const worldMid = makeWorld();
    const meMid = findFighter(worldMid, 1)!;
    const midTower = worldMid.structures.find((s) => s.id === 202)!;
    place(meMid, midTower.x + 2.5, midTower.z + 2.5, 0.2);
    expect(estimateWalkHomeSeconds(worldMid, meMid)).toBeGreaterThan(7);
    const botMid = makeBot('hard', 1);
    const cmdsMid = runBots(worldMid, [botMid], 20).get(1)!;
    expect(cmdsMid.some((c) => c.type === 'recall')).toBe(true);
  });

  it('applies walk-home rule to shop trips and re-decides after an interrupted recall channel', () => {
    const worldShop = makeWorld();
    const meShop = findFighter(worldShop, 1)!;
    meShop.inv.gold = 1200; // enough to buy an item
    // Near mid barracks (-51.3, -51.3): 24.1m to rim -> ~4.3s walk <= 7s
    place(meShop, -52, -52, 1.0);
    const botShop = makeBot('hard', 1);
    const cmdsShop = runBots(worldShop, [botShop], 20).get(1)!;
    expect(cmdsShop.some((c) => c.type === 'recall')).toBe(false);
    const mvShop = moves(cmdsShop);
    expect(mvShop.length).toBeGreaterThan(0);
    const lastShop = mvShop[mvShop.length - 1]!;
    const fnt = TAM_LO_FOUNTAINS[0];
    expect(Math.hypot(lastShop.x - fnt.x, lastShop.z - fnt.z)).toBeLessThan(
      Math.hypot(-52 - fnt.x, -52 - fnt.z),
    );

    // Interrupted recall channel: bot starts recall far away (own outer mid tower), gets interrupted while now near fountain -> walks home
    const worldInt = makeWorld();
    const meInt = findFighter(worldInt, 1)!;
    meInt.inv.gold = 1200;
    const intTower = worldInt.structures.find((s) => s.id === 202)!; // own outer mid tower: far from home, safe (22b)
    place(meInt, intTower.x + 2.5, intTower.z + 2.5, 1.0);
    const botInt = makeBot('hard', 1);
    const startCmds = runBots(worldInt, [botInt], 5).get(1)!;
    expect(startCmds.some((c) => c.type === 'recall')).toBe(true);
    // Simulate active recall channel that gets interrupted near base
    meInt.recallTicks = 120;
    runBots(worldInt, [botInt], 1);
    meInt.recallTicks = 0;
    place(meInt, -60, -60, 1.0);
    const afterCmds = runBots(worldInt, [botInt], 10).get(1)!;
    expect(afterCmds.some((c) => c.type === 'recall')).toBe(false);
    expect(moves(afterCmds).length).toBeGreaterThan(0);
  });

  it('personal safety (<30% HP) still retreats/recalls even when assigned to a team DEFEND_LANE', () => {
    const world = makeWorld();
    const team0 = world.fighters.filter((f) => f.teamId === 0).sort((a, b) => a.id - b.id);
    const midOuter = world.structures.find((s) => s.id === 202)!;
    midOuter.hp = Math.round(midOuter.maxHp * 0.45);
    place(team0[0]!, -15, -15, 0.2); // < 30% HP at mid
    place(team0[1]!, -25, -20, 1.0);
    place(team0[2]!, -35, -25, 1.0);
    place(team0[3]!, -66, -10, 1.0);
    place(team0[4]!, 0, -66, 1.0);
    const enemies = world.fighters.filter((f) => f.teamId === 1);
    place(enemies[0]!, midOuter.x + 5, midOuter.z + 5);
    place(enemies[1]!, midOuter.x + 6, midOuter.z + 4);
    recomputeTamLoVision(world);

    const bot0 = makeBot('hard', team0[0]!.id);
    const cmds0 = runBots(world, [bot0], 20).get(team0[0]!.id)!;
    // Bot 0 is < 30% HP so it must not dive mid; it walks back to safety / recalls
    expect(bot0.brain.getIntent()).toBe('RECALL');
    expect(cmds0.some((c) => c.type === 'recall' || c.type === 'move')).toBe(true);
    expect(bot0.fought).toHaveLength(0);
  });
});

describe('16ar Scenario 5: Fog of war (no hidden enemies in plan)', () => {
  it('hidden enemy in a bush <= 15m from allied tower is NOT counted toward DEFEND_LANE', () => {
    const world = makeWorld();
    // Bush 3 (-36, -9.5, r=2.6) is within 15m of Team 0 mid outer tower 202 (-30.54, -23.46) after 19a map update.
    const bush3 = TAM_LO_BUSHES[3]!;
    const c = bush3.circles[0]!;
    const p1 = { x: c.x + 0.3, z: c.z - 0.4 };
    const p2 = { x: c.x - 0.3, z: c.z - 0.4 };
    const midOuter = world.structures.find((s) => s.id === 202)!;
    midOuter.hp = Math.round(midOuter.maxHp * 0.45);
    expect(Math.hypot(p1.x - midOuter.x, p1.z - midOuter.z)).toBeLessThanOrEqual(15);
    expect(Math.hypot(p2.x - midOuter.x, p2.z - midOuter.z)).toBeLessThanOrEqual(15);

    const enemies = world.fighters.filter((f) => f.teamId === 1);
    place(enemies[0]!, p1.x, p1.z);
    place(enemies[1]!, p2.x, p2.z);
    recomputeTamLoVision(world);

    expect((enemies[0]!.visibleMask! & 1)).toBe(0);
    expect((enemies[1]!.visibleMask! & 1)).toBe(0);

    const st = evaluateTamLoTeamPlan({ world, selfOrTeam: 0 });
    expect(st.plan.mode).toBe('SPLIT');
  });
});

describe('16ar extra planner rules: COUNTER_ENGAGE, GROUP_8MIN, 20s wave cover', () => {
  it('COUNTER_ENGAGE transitions DEFEND_LANE immediately to PUSH_TOWER on the same lane when defense wins with >= 60% team HP', () => {
    const world = makeWorld();
    const team0 = world.fighters.filter((f) => f.teamId === 0).sort((a, b) => a.id - b.id);
    const midOuter = world.structures.find((s) => s.id === 202)!;
    midOuter.hp = Math.round(midOuter.maxHp * 0.45);
    place(team0[0]!, midOuter.x - 4, midOuter.z - 4, 0.8);
    place(team0[1]!, midOuter.x - 6, midOuter.z - 6, 0.85);
    place(team0[2]!, midOuter.x - 8, midOuter.z - 4, 0.9);
    place(team0[3]!, -66, 0, 1.0);
    place(team0[4]!, 0, -66, 1.0);

    const enemies = world.fighters.filter((f) => f.teamId === 1);
    place(enemies[0]!, midOuter.x + 5, midOuter.z + 5);
    place(enemies[1]!, midOuter.x + 6, midOuter.z + 4);
    recomputeTamLoVision(world);

    let st: TamLoTeamPlannerState = evaluateTamLoTeamPlan({ world, selfOrTeam: 0 });
    expect(st.plan.mode).toBe('DEFEND_LANE');
    expect(st.plan.lane).toBe('mid');

    // Both attackers die during the defense while defenders keep >= 60% HP
    world.tick += 5;
    killEnemy(enemies[0]!, 8);
    killEnemy(enemies[1]!, 8);
    recomputeTamLoVision(world);

    st = evaluateTamLoTeamPlan({ world, selfOrTeam: 0, prevState: st });
    expect(st.plan.mode).toBe('PUSH_TOWER');
    expect(st.plan.lane).toBe('mid');
    expect(st.plan.reason).toBe('counter_engage');
  });

  it('GROUP_8MIN activates at >= 8:00 real onto weakest enemy lane', () => {
    const world = makeWorld();
    world.tick = TAM_LO_PRESSURE_START_TICKS + 100;
    if (world.tamLo) world.tamLo.elapsedTicks = TAM_LO_PRESSURE_START_TICKS + 100;
    const botOuter = world.structures.find((s) => s.id === 211)!; // Team 1 bot outer
    botOuter.hp = 2000;
    recomputeTamLoVision(world);

    const st = evaluateTamLoTeamPlan({ world, selfOrTeam: 0 });
    expect(st.plan.mode).toBe('GROUP_8MIN');
    expect(st.plan.lane).toBe('bot');
  });

  it('assigns lowest-value bot as laneCover when an empty lane has an enemy minion wave at outer tower > 20s (when not PUSH)', () => {
    const world = makeWorld();
    const team0 = world.fighters.filter((f) => f.teamId === 0).sort((a, b) => a.id - b.id);
    // Keep everyone away from top outer tower (-71, 9), e.g. grouped/at mid & bot
    team0.forEach((f, idx) => {
      f.level = idx + 2; // fighter 0 has lowest level (level 2)
      place(f, -20 + idx, -20 - idx, 1.0);
    });
    const topOuter = world.structures.find((s) => s.id === 200)!;
    addMinion(world, 1, 'top', topOuter.x + 1, topOuter.z + 5);
    recomputeTamLoVision(world);

    let st: TamLoTeamPlannerState = evaluateTamLoTeamPlan({ world, selfOrTeam: 0 });
    expect(st.plan.laneCover).toBeNull();

    // Advance >= 20s continuous
    world.tick += 20 * TAM_LO_TICKS_PER_REAL_SEC;
    st = evaluateTamLoTeamPlan({ world, selfOrTeam: 0, prevState: st });
    expect(st.plan.laneCover).not.toBeNull();
    expect(st.plan.laneCover!.lane).toBe('top');
    expect(st.plan.laneCover!.fighterId).toBe(team0[0]!.id);
  });

  it('defends <40% HP tower with 1 attacker and barracks/Nexus under attack; holds non-SPLIT >= 8s unless interrupted', () => {
    const world = makeWorld();
    const midOuter = world.structures.find((s) => s.id === 202)!;
    midOuter.hp = Math.round(midOuter.maxHp * 0.35);
    const enemy = world.fighters.find((f) => f.teamId === 1)!;
    place(enemy, midOuter.x + 6, midOuter.z + 6);
    enemy.targetId = midOuter.id;
    recomputeTamLoVision(world);

    let st = evaluateTamLoTeamPlan({ world, selfOrTeam: 0 });
    expect(st.plan.mode).toBe('DEFEND_LANE');
    expect(st.plan.lane).toBe('mid');
    expect(st.plan.assignedIds).toHaveLength(2); // 1 visible enemy + 1 = 2 bots

    // Enemy backs slightly out of vision without dying/retreating low HP -> 8s hold keeps DEFEND_LANE until >= 384 ticks
    place(enemy, 70, 70);
    recomputeTamLoVision(world);
    world.tick += 48;
    st = evaluateTamLoTeamPlan({ world, selfOrTeam: 0, prevState: st });
    expect(st.plan.mode).toBe('DEFEND_LANE');

    world.tick += 8 * TAM_LO_TICKS_PER_REAL_SEC;
    st = evaluateTamLoTeamPlan({ world, selfOrTeam: 0, prevState: st });
    expect(st.plan.mode).toBe('SPLIT');

    // Barracks under attack triggers DEFEND_LANE immediately even between 48-tick updates
    const botBarracks = world.structures.find((s) => s.id === 216)!;
    place(enemy, botBarracks.x + 4, botBarracks.z + 4);
    enemy.targetId = botBarracks.id;
    recomputeTamLoVision(world);
    world.tick += 5;
    st = evaluateTamLoTeamPlan({ world, selfOrTeam: 0, prevState: st });
    expect(st.plan.mode).toBe('DEFEND_LANE');
    expect(st.plan.lane).toBe('bot');
    expect(st.plan.targetStructureId).toBe(216);
  });

  it('PUSH_TOWER waits at rallyPoint behind minions until teammates gather, then hits tower; re-evaluates when tower falls', () => {
    const world = makeWorld();
    const team0 = world.fighters.filter((f) => f.teamId === 0).sort((a, b) => a.id - b.id);
    const topOuter = world.structures.find((s) => s.id === 207)!; // (-9, 61)
    topOuter.hp = 3500;
    // Bot 0 is near rallyPoint (-25, 61); bots 1, 2, 3 are far away (> 40m)
    place(team0[0]!, -25, 61);
    place(team0[1]!, -66, 0);
    place(team0[2]!, -66, -15);
    place(team0[3]!, -40, -40);
    place(team0[4]!, 20, -65);

    const m1 = addMinion(world, 0, 'top', -13, 61);
    addMinion(world, 0, 'top', -14, 61);
    topOuter.targetId = m1.id;

    const enemies = world.fighters.filter((f) => f.teamId === 1);
    killEnemy(enemies[0]!, 18);
    killEnemy(enemies[1]!, 18);
    killEnemy(enemies[2]!, 18);
    recomputeTamLoVision(world);

    const bots = team0.map((f) => makeBot('hard', f.id));
    const earlyCmds = runBots(world, bots, 10);
    // While teammates are far away, bot 0 must wait at rallyPoint instead of hitting tower alone
    expect(earlyCmds.get(team0[0]!.id)!.some((c) => c.type === 'target' && c.targetId === topOuter.id)).toBe(false);

    // Move teammates to rallyPoint -> group enters and hits the tower
    place(team0[1]!, -24, 61);
    place(team0[2]!, -23, 61);
    const gatherCmds = runBots(world, bots, 20);
    expect(gatherCmds.get(team0[0]!.id)!.some((c) => c.type === 'target' && c.targetId === topOuter.id)).toBe(true);

    // When topOuter falls with no wave at inner tower -> immediately cancels PUSH_TOWER back to SPLIT
    topOuter.hp = 0;
    runBots(world, bots, 2);
    expect(bots[0]!.brain.getTeamPlan()!.mode).toBe('SPLIT');
  });
});
