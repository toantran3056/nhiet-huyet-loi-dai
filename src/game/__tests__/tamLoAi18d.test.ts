import { describe, expect, it } from 'vitest';
import { createAiController, type AiController } from '../ai';
import {
  distToEnemyHome,
  effectiveStructureAttackRadius,
  evaluateTamLoTeamPlan,
  measureTamLoWaveThreat,
  TAM_LO_ENEMY_BASE_RADIUS,
} from '../aiTamLo';
import { createTamLoMinion } from '../../sim/tamLo/tamLo';
import { buildTamLoRoster, createTamLoWorld, findFighter, recomputeTamLoVision, step } from '../../sim';
import {
  TAM_LO_FOUNTAIN_RADIUS,
  TAM_LO_FOUNTAINS,
  TAM_LO_MINION_ID_BASE,
  TAM_LO_TICKS_PER_REAL_SEC,
} from '../../sim/tamLo/mapConfig';
import type { Command, FighterState, MinionKind, SimEvent, World } from '../../sim/types';

// 18d: hand-built scenarios for leaving the enemy base (route choice, tower rings, chase bounds) and the
// barracks-before-nexus rule. One bot (id 2, team 0) vs one scripted opponent (id 7, team 1), every other hero
// out of the game, no minions. Each run <= 10 real seconds. Never asserts match length or who wins.

const TPS = TAM_LO_TICKS_PER_REAL_SEC;
const WINDOW = Math.round(TPS / 2);
const NEXUS_1 = 213;

interface Scene {
  readonly world: World;
  readonly bot: FighterState;
  readonly opp: FighterState;
  readonly ctrl: AiController;
}

function makeScene(destroyed: readonly number[], seed = 31): Scene {
  const roster = buildTamLoRoster([], seed).map((slot) =>
    slot.id === 2 ? { ...slot, characterId: 'kiemKhach' } : slot.id === 7 ? { ...slot, characterId: 'kiemKhach' } : slot,
  );
  const world = createTamLoWorld({ seed, roster });
  world.phase = 'fighting';
  world.phaseTicksLeft = 0;
  world.tick = 4000;
  if (world.tamLo) world.tamLo.elapsedTicks = 4000;
  world.minions.length = 0;
  for (const f of world.fighters) {
    f.cooldowns = {};
    f.inv.gold = 0;
    if (f.id !== 2 && f.id !== 7) {
      f.hp = 0;
      f.state = 'dead';
      f.respawnTicks = 1e9;
    }
  }
  for (const s of world.structures) {
    if (destroyed.includes(s.id)) {
      s.hp = 0;
      s.respawnTicks = 1e9;
    }
  }
  const bot = findFighter(world, 2)!;
  const opp = findFighter(world, 7)!;
  return { world, bot, opp, ctrl: createAiController('hard', 4321 + seed, bot.id) };
}

function place(f: FighterState, x: number, z: number, hpFrac = 1): void {
  f.x = x;
  f.z = z;
  f.hp = Math.round(f.maxHp * hpFrac);
  f.state = 'idle';
  f.moveTarget = null;
}

interface Trace {
  readonly pos: { x: number; z: number }[];
  readonly events: SimEvent[];
  readonly botCmds: Command[];
}

function run(sc: Scene, ticks: number, oppScript: (w: World, opp: FighterState, t: number) => Command[]): Trace {
  const { world, bot, opp, ctrl } = sc;
  const pos: { x: number; z: number }[] = [];
  const events: SimEvent[] = [];
  const botCmds: Command[] = [];
  recomputeTamLoVision(world);
  for (let t = 0; t < ticks; t += 1) {
    world.minions.length = 0;
    const mine = ctrl.nextCommands(world);
    botCmds.push(...mine);
    const ev = step(world, [...mine, ...oppScript(world, opp, t)]);
    ctrl.observeEvents?.(ev);
    events.push(...ev);
    pos.push({ x: bot.x, z: bot.z });
  }
  return { pos, events, botCmds };
}

function countReversals(pos: readonly { x: number; z: number }[]): number {
  let prev: { x: number; z: number } | null = null;
  let n = 0;
  for (let i = WINDOW; i < pos.length; i += WINDOW) {
    const a = pos[i - WINDOW]!;
    const b = pos[i]!;
    const v = { x: b.x - a.x, z: b.z - a.z };
    const len = Math.hypot(v.x, v.z);
    if (len < 0.3) continue;
    if (prev) {
      const cos = (prev.x * v.x + prev.z * v.z) / (Math.hypot(prev.x, prev.z) * len);
      if (cos < Math.cos((120 * Math.PI) / 180)) n += 1;
    }
    prev = v;
  }
  return n;
}

/** Ticks on which the bot stands inside a living enemy tower's attack radius (counted as separate entries). */
function towerRingEntries(world: World, pos: readonly { x: number; z: number }[]): number {
  let entries = 0;
  for (const s of world.structures) {
    if (s.teamId !== 1 || s.structureKind !== 'tower' || s.hp <= 0) continue;
    const r = effectiveStructureAttackRadius(s);
    let inside = false;
    for (const p of pos) {
      const now = Math.hypot(p.x - s.x, p.z - s.z) <= r;
      if (now && !inside) entries += 1;
      inside = now;
    }
  }
  return entries;
}

const towerShotsOn = (tr: Trace, id: number): number =>
  tr.events.filter((e) => e.type === 'hit' && e.skillId === 'towerShot' && e.targetId === id).length;

const runToFountain = (_w: World, opp: FighterState, t: number): Command[] =>
  t % 12 === 0 ? [{ actor: opp.id, type: 'move', x: TAM_LO_FOUNTAINS[1].x, z: TAM_LO_FOUNTAINS[1].z }] : [];

describe('18d hard Tam Lộ: leaving the enemy base, chase bounds, invulnerable nexus', () => {
  // top lane broken (outer 207, inner 208, barracks 217 down); mid inner 210 and bot inner 212 alive
  const BROKEN_TOP = [207, 208, 217];

  // broken bot lane (outer 211, inner 212, barracks 219 down): the target hides under the top inner tower 208
  const BROKEN_BOT = [211, 212, 219];

  it.each([
    ['top', 0.45],
    ['top', 0.9],
    ['bot', 0.45],
  ] as const)(
    'a) after a chase to the enemy nexus (broken %s lane, bot HP %s) the target hides in a living inner tower ring: exits by the broken lane',
    (lane, hp) => {
      const sc = makeScene(lane === 'top' ? BROKEN_TOP : BROKEN_BOT);
      // mirrored across the x = z diagonal for the bot-lane variant
      const xy = (a: number, b: number): [number, number] => (lane === 'top' ? [a, b] : [b, a]);
      place(sc.bot, ...xy(55, 58), hp);
      place(sc.opp, ...xy(59, 51), 0.25); // the chased target, fleeing into the living inner tower's ring
      const hide = xy(64, 40);
      const tr = run(sc, 10 * TPS, (_w, opp, t) => (t % 12 === 0 ? [{ actor: opp.id, type: 'move', x: hide[0], z: hide[1] }] : []));
      const entries = towerRingEntries(sc.world, tr.pos);
      const rev = countReversals(tr.pos);
      const shots = towerShotsOn(tr, sc.bot.id);
      const outTick = tr.pos.findIndex((p) => distToEnemyHome(p.x, p.z, 0) > TAM_LO_ENEMY_BASE_RADIUS);
      const end = tr.pos[tr.pos.length - 1]!;
      const exitAt = tr.pos[Math.max(0, outTick)]!;
      const nexusHits = tr.events.filter((e) => e.type === 'hit' && e.actor === sc.bot.id && e.targetId === NEXUS_1).length;
      console.log(
        `18d-a lane=${lane} hp=${hp} towerEntries=${entries} reversals=${rev} towerShots=${shots} outOfBaseAt=${(outTick / TPS).toFixed(2)}s exitAt=(${exitAt.x.toFixed(1)},${exitAt.z.toFixed(1)}) end=(${end.x.toFixed(1)},${end.z.toFixed(1)}) nexusHits=${nexusHits}`,
      );
      expect(entries).toBe(0);
      expect(rev).toBeLessThanOrEqual(1);
      expect(shots).toBe(0);
      expect(outTick).toBeGreaterThanOrEqual(0);
      expect(outTick).toBeLessThanOrEqual(10 * TPS);
      // left the base by the broken top lane: north edge of the base, west of the (dead) inner top tower
      const [ex, ez] = xy(exitAt.x, exitAt.z);
      expect(ez).toBeGreaterThan(56);
      expect(ex).toBeLessThan(36);
      expect(nexusHits).toBe(0);
    },
  );

  it('b) same base but every barracks alive: the bot never attacks the invulnerable nexus', () => {
    const sc = makeScene([207, 208]);
    place(sc.bot, 55, 58, 0.9);
    place(sc.opp, 59, 51, 0.25);
    const tr = run(sc, 10 * TPS, (_w, opp, t) => (t % 12 === 0 ? [{ actor: opp.id, type: 'move', x: 64, z: 40 }] : []));
    const nexusHits = tr.events.filter((e) => e.type === 'hit' && e.actor === sc.bot.id && e.targetId === NEXUS_1).length;
    const nexusTargets = tr.botCmds.filter((c) => c.type === 'target' && c.targetId === NEXUS_1).length;
    const nexusHp = sc.world.structures.find((s) => s.id === NEXUS_1)!;
    console.log(`18d-b nexusHits=${nexusHits} nexusTargetCmds=${nexusTargets} nexusHp=${nexusHp.hp}/${nexusHp.maxHp}`);
    expect(nexusHits).toBe(0);
    expect(nexusTargets).toBe(0);
    expect(nexusHp.hp).toBe(nexusHp.maxHp);
  });

  it('c) chasing a low-HP target running to its fountain: stops at the inner-tower line and turns away', () => {
    const sc = makeScene([207, 208]);
    place(sc.bot, 4, 65, 1);
    place(sc.opp, 12, 66, 0.45);
    const tr = run(sc, 10 * TPS, runToFountain);
    let minHome = Infinity;
    let minFountain = Infinity;
    for (const p of tr.pos) {
      minHome = Math.min(minHome, distToEnemyHome(p.x, p.z, 0));
      minFountain = Math.min(minFountain, Math.hypot(p.x - TAM_LO_FOUNTAINS[1].x, p.z - TAM_LO_FOUNTAINS[1].z));
    }
    const end = tr.pos[tr.pos.length - 1]!;
    const endHome = distToEnemyHome(end.x, end.z, 0);
    const rev = countReversals(tr.pos);
    const oppAlive = sc.opp.hp > 0;
    console.log(
      `18d-c minDistToEnemyHome=${minHome.toFixed(1)} minDistToEnemyFountain=${minFountain.toFixed(1)} endDistToEnemyHome=${endHome.toFixed(1)} reversals=${rev} oppAlive=${oppAlive} towerShots=${towerShotsOn(tr, sc.bot.id)}`,
    );
    expect(minFountain).toBeGreaterThan(TAM_LO_FOUNTAIN_RADIUS + 4);
    expect(minHome).toBeGreaterThan(24);
    expect(rev).toBeLessThanOrEqual(1);
    expect(endHome).toBeGreaterThan(minHome + 4); // turned away
  });

  it('d) a 20-minion wave with brutes and sieges at the Blue mid barracks: >= 3 Blue bots defend within 3 s', () => {
    const seed = 41;
    const world = createTamLoWorld({ seed, roster: buildTamLoRoster([], seed) });
    world.phase = 'fighting';
    world.phaseTicksLeft = 0;
    world.tick = 4000;
    if (world.tamLo) world.tamLo.elapsedTicks = 30000;
    world.minions.length = 0;
    const team0 = world.fighters.filter((f) => f.teamId === 0).sort((a, b) => a.id - b.id);
    for (const f of world.fighters) {
      f.cooldowns = {};
      f.inv.gold = 0;
      if (f.teamId === 1) {
        f.hp = 0;
        f.state = 'dead';
        f.respawnTicks = 1e9;
      }
    }
    // Blue bots spread across the map: top lane, mid lane, bot lane, two in the jungle
    const spots: [number, number][] = [[-66, 30], [2, 2], [30, -66], [-30, 22], [22, -30]];
    team0.forEach((f, i) => place(f, spots[i]![0], spots[i]![1], 1));
    const barracks = world.structures.find((s) => s.id === 215)!; // Blue mid barracks (-51.3, -51.3)
    const kinds: MinionKind[] = [
      ...Array<MinionKind>(4).fill('brute'),
      ...Array<MinionKind>(3).fill('siege'),
      ...Array<MinionKind>(7).fill('melee'),
      ...Array<MinionKind>(6).fill('ranged'),
    ];
    kinds.forEach((k, i) => {
      const ang = (i / kinds.length) * Math.PI * 0.9 + Math.PI * 0.05; // fanned out on the Red side of the barracks
      const r = 3 + (i % 3) * 2;
      const m = createTamLoMinion(TAM_LO_MINION_ID_BASE + 500 + i, k, 'mid', 1, barracks.x + Math.cos(ang) * r, barracks.z + Math.sin(ang) * r, 0, 30000);
      m.targetId = barracks.id;
      world.minions.push(m);
    });
    recomputeTamLoVision(world);
    const wave = measureTamLoWaveThreat(world, barracks, world.minions);
    const plan0 = evaluateTamLoTeamPlan({ world, selfOrTeam: 0 }).plan;

    const ctrls = team0.map((f) => createAiController('hard', 777 + f.id, f.id));
    const start = new Map(team0.map((f) => [f.id, Math.hypot(f.x - barracks.x, f.z - barracks.z)]));
    const recalled = new Set<number>();
    const simTicks = 3 * world.config.tickRate; // 3 sim seconds
    for (let t = 0; t < simTicks; t += 1) {
      const cmds = ctrls.flatMap((c) => c.nextCommands(world));
      for (const c of cmds) if (c.type === 'recall') recalled.add(c.actor);
      const ev = step(world, cmds);
      for (const c of ctrls) c.observeEvents?.(ev);
    }
    const assigned = plan0.assignedIds;
    const headingHome = assigned.filter((id) => {
      const f = team0.find((x) => x.id === id)!;
      return recalled.has(id) || f.recallTicks > 0 || Math.hypot(f.x - barracks.x, f.z - barracks.z) < start.get(id)! - 3;
    });
    console.log(
      `18d-d waveWeight=${wave.weight} waveCount=${wave.count} ttd=${wave.ttdSec.toFixed(1)}s plan=${plan0.mode}/${plan0.targetStructureId} assigned=${assigned.length} recalled=${[...recalled].join(',')} headingHomeOrRecall=${headingHome.length}`,
    );
    expect(plan0.mode).toBe('DEFEND_LANE');
    expect(plan0.targetStructureId).toBe(barracks.id);
    expect(assigned.length).toBeGreaterThanOrEqual(3);
    expect(headingHome.length).toBeGreaterThanOrEqual(3);
  });
});
