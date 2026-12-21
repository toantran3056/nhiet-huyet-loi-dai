import { describe, expect, it } from 'vitest';
import { createAiController, type AiController } from '../ai';
import { assignTamLoTeamRoles, createTamLoAiBrain, createTamLoShopper, type TamLoAiBrain } from '../aiTamLo';
import {
  TAM_LO_JUNGLE_TRAIT_SCORES,
  campNearEnemyTower,
  decideTamLoInvade,
  enemyCampIndices,
  hasAlliedWardNear,
  laneDistOf,
  objectiveStagePoint,
  ownCampIndices,
  pickTamLoWardPoint,
  planTamLoJungleRoute,
  TAM_LO_CAMP_H,
} from '../aiTamLoJungle';
import { TAM_LO_DIFFICULTY_CONFIG } from '../aiConfig';
import type { AiDifficulty } from '../flow';
import { buildTamLoRoster, createTamLoWorld, findFighter, recomputeTamLoVision, step } from '../../sim';
import { TAM_LO_JUNGLE_CAMPS, sec } from '../../sim/tamLo/jungle';
import { TAM_LO_BUSHES, TAM_LO_FOUNTAINS, TAM_LO_TICKS_PER_REAL_SEC, type TamLoPoint } from '../../sim/tamLo/mapConfig';
import { isTamLoBodyClearAt } from '../../sim/tamLo/nav';
import { getTamLoBushIndex } from '../../sim/tamLo/vision';
import { isTamLoWardSpotValid } from '../../sim/tamLo/wards';
import type { Command, FighterState, SimEvent, World } from '../../sim/types';

// 25: hand-built <= 15s scenarios (fixed seeds) for the bot jungler (role 'roam') and Mắt canh wards. No AI-vs-AI.

const TPS = TAM_LO_TICKS_PER_REAL_SEC; // 48

/** Fighting world; only the fighters in `chars` stay alive (ids 0-4 Blue, 5-9 Red). Camps keep their 1:00 first spawn. */
function makeWorld(seed: number, chars: Readonly<Record<number, string>>, elapsed = 4000): World {
  const roster = buildTamLoRoster([], seed).map((slot) => (chars[slot.id] ? { ...slot, characterId: chars[slot.id]! } : slot));
  const world = createTamLoWorld({ seed, roster });
  world.phase = 'fighting';
  world.phaseTicksLeft = 0;
  world.tick = elapsed;
  world.tamLo!.elapsedTicks = elapsed;
  world.minions.length = 0;
  for (const f of world.fighters) {
    f.cooldowns = {};
    f.inv.gold = 0;
  }
  const keep = new Set(Object.keys(chars).map(Number));
  for (const f of world.fighters) {
    if (!keep.has(f.id)) {
      f.hp = 0;
      f.state = 'dead';
      f.respawnTicks = 1e9;
    }
  }
  return world;
}

function place(f: FighterState, x: number, z: number, hpFrac = 1): void {
  f.x = x;
  f.z = z;
  f.hp = Math.round(f.maxHp * hpFrac);
  f.mp = f.maxMp;
  f.state = 'idle';
  f.moveTarget = null;
  f.targetId = null;
}

/** Nearest body-clear point to (x, z) outside bushes. */
function clearNear(x: number, z: number): TamLoPoint {
  for (let r = 0; r <= 8; r += 0.5) {
    for (let k = 0; k < 16; k += 1) {
      const a = (k * Math.PI) / 8;
      const px = x + Math.cos(a) * r;
      const pz = z + Math.sin(a) * r;
      if (isTamLoBodyClearAt(px, pz) && getTamLoBushIndex(px, pz) < 0) return { x: px, z: pz };
    }
  }
  throw new Error(`no clear point near ${x},${z}`);
}

/** The jungler's brain with the real combat executor of a controller of the same difficulty. */
function brainFor(diff: AiDifficulty, seed: number, actorId: number): TamLoAiBrain {
  const base: AiController = createAiController(diff, seed, actorId);
  return createTamLoAiBrain({ difficulty: diff, actorId, seed, execCombat: (obs) => base.nextCommandsFromObs(obs), resetCombatState: () => {} });
}

interface Driver {
  readonly brain: TamLoAiBrain;
  readonly others: AiController[];
}

function tick(world: World, d: Driver, extra: Command[] = []): { cmds: Command[]; ev: SimEvent[] } {
  const mine = d.brain.nextCommands(world);
  const cmds = [...extra, ...mine, ...d.others.flatMap((c) => c.nextCommands(world))];
  const ev = step(world, cmds);
  d.brain.observeEvents(ev);
  for (const c of d.others) c.observeEvents?.(ev);
  return { cmds: mine, ev };
}

const CAMP = (name: string): number => TAM_LO_JUNGLE_CAMPS.findIndex((c) => c.name === name);

describe('25 jungler role (traits)', () => {
  it('scores heroes from their skill data and gives the jungle to the best-fitting bot (never a human)', () => {
    expect(TAM_LO_JUNGLE_TRAIT_SCORES).toMatchObject({ ninja: 56, quyenSu: 51, daoKhach: 51, daiPhu: 48, kiemKhach: 37, thietThuong: 33, cungThu: 29, bachPhong: 19 });
    const world = makeWorld(2501, {});
    const team = world.fighters.filter((f) => f.teamId === 0);
    for (const f of team) {
      f.hp = f.maxHp;
      f.state = 'idle';
      f.respawnTicks = 0;
    }
    const setChars = (chars: string[]): void => team.forEach((f, i) => (f.characterId = chars[i]!));
    // Đao khách has top-lane affinity 100, yet it is the best jungler of this five
    setChars(['thietThuong', 'kiemKhach', 'daoKhach', 'cungThu', 'bachPhong']);
    let roles = assignTamLoTeamRoles(world, 0).roles;
    expect(roles.get(team[2]!.id)).toBe('roam');
    expect([...roles.values()].filter((r) => r === 'roam').length).toBe(1);
    setChars(['cungThu', 'daiPhu', 'quyenSu', 'ninja', 'daoKhach']);
    roles = assignTamLoTeamRoles(world, 0).roles;
    expect(roles.get(team[3]!.id)).toBe('roam');
    // a human ninja is never the jungler: the next best bot (Quyền sư / Đao khách tie -> lower id) is
    team[3]!.tier = 'human';
    team[3]!.x = -66;
    team[3]!.z = -20; // walking top
    roles = assignTamLoTeamRoles(world, 0).roles;
    expect(roles.get(team[3]!.id)).not.toBe('roam');
    expect(roles.get(team[2]!.id)).toBe('roam');
  });
});

describe('25 jungle route (pure)', () => {
  it('starts with a buff camp and ends next to the gank lane, for both teams', () => {
    for (const teamId of [0, 1] as const) {
      const own = ownCampIndices(teamId);
      for (const lane of ['top', 'mid', 'bot'] as const) {
        const route = planTamLoJungleRoute({
          teamId,
          gankLane: lane,
          fromX: TAM_LO_FOUNTAINS[teamId].x,
          fromZ: TAM_LO_FOUNTAINS[teamId].z,
          readyIn: () => 0,
          maxCamps: 4,
          waitSlackTicks: 0,
          speedPerTick: 0.1,
        });
        expect(route.length).toBe(4);
        expect(['B', 'E']).toContain(TAM_LO_JUNGLE_CAMPS[route[0]!]!.letter);
        for (const idx of route) expect(own).toContain(idx);
        const last = TAM_LO_JUNGLE_CAMPS[route[route.length - 1]!]!;
        const bestOwn = Math.min(...own.map((i) => laneDistOf(TAM_LO_JUNGLE_CAMPS[i]!.x, TAM_LO_JUNGLE_CAMPS[i]!.z, lane)));
        // the last camp is (one of) the closest own camps to that lane
        expect(laneDistOf(last.x, last.z, lane)).toBeLessThanOrEqual(bestOwn + 0.5);
        expect(route).toEqual(
          planTamLoJungleRoute({
            teamId,
            gankLane: lane,
            fromX: TAM_LO_FOUNTAINS[teamId].x,
            fromZ: TAM_LO_FOUNTAINS[teamId].z,
            readyIn: () => 0,
            maxCamps: 4,
            waitSlackTicks: 0,
            speedPerTick: 0.1,
          }),
        );
      }
    }
    // a dead camp (respawn far away) is skipped; easy (no gank lane) walks the fixed chain
    const noB = planTamLoJungleRoute({ teamId: 0, gankLane: 'top', fromX: 0, fromZ: -30, readyIn: (i) => (i === CAMP('B1') ? sec(100) : 0), maxCamps: 4, waitSlackTicks: 0, speedPerTick: 0.1 });
    expect(noB).not.toContain(CAMP('B1'));
    expect(TAM_LO_JUNGLE_CAMPS[noB[0]!]!.letter).toBe('E');
    const easy = planTamLoJungleRoute({ teamId: 0, gankLane: null, fromX: 0, fromZ: -30, readyIn: () => 0, maxCamps: 6, waitSlackTicks: 0, speedPerTick: 0.1 });
    expect(easy.map((i) => TAM_LO_JUNGLE_CAMPS[i]!.letter)).toEqual(['B', 'A', 'C', 'D', 'E', 'F']);
  });
});

/** First jungle phase: a ninja jungler in the own jungle, camps open in 6s. Returns the jungler's command stream. */
function firstCampScenario(seed: number): { cmds: string; firstCamp: number; damaged: boolean; minDist: number; startDist: number } {
  const world = makeWorld(seed, { 1: 'ninja', 2: 'cungThu' }, sec(54));
  const jungler = findFighter(world, 1)!;
  const laner = findFighter(world, 2)!;
  const s = clearNear(-26, -24);
  place(jungler, s.x, s.z);
  const l = clearNear(-50, -60);
  place(laner, l.x, l.z);
  for (const idx of ownCampIndices(0)) world.tamLo!.camps[idx]!.respawnTicks = sec(6);
  recomputeTamLoVision(world);
  const d: Driver = { brain: brainFor('hard', seed, 1), others: [createAiController('hard', seed + 2, 2)] };
  let out = '';
  let firstCamp = -1;
  let damaged = false;
  let startDist = -1;
  let minDist = Infinity;
  for (let t = 0; t < 15 * TPS; t += 1) {
    const { cmds, ev } = tick(world, d);
    out += JSON.stringify(cmds);
    const dbg = d.brain.getJungleDebug!();
    if (firstCamp < 0 && dbg.mode === 'clear' && dbg.camp >= 0) {
      firstCamp = dbg.camp;
      const c = TAM_LO_JUNGLE_CAMPS[firstCamp]!;
      startDist = Math.hypot(c.x - jungler.x, c.z - jungler.z);
    }
    if (firstCamp >= 0) {
      const c = TAM_LO_JUNGLE_CAMPS[firstCamp]!;
      minDist = Math.min(minDist, Math.hypot(c.x - jungler.x, c.z - jungler.z));
      for (const e of ev) {
        if (e.type === 'hit' && e.actor === 1 && world.tamLo!.monsters.some((m) => m.id === e.targetId && m.camp === firstCamp)) damaged = true;
      }
    }
    if (damaged) break;
  }
  return { cmds: out, firstCamp, damaged, minDist, startDist };
}

describe('25 jungle clear', () => {
  it('at the first jungle phase the jungler walks to the chosen buff camp and damages it', () => {
    const r = firstCampScenario(2511);
    console.log(`25-first camp=${r.firstCamp >= 0 ? TAM_LO_JUNGLE_CAMPS[r.firstCamp]!.name : '-'} start=${r.startDist.toFixed(1)} min=${r.minDist.toFixed(1)} damaged=${r.damaged}`);
    expect(r.firstCamp).toBeGreaterThanOrEqual(0);
    expect(['B', 'E']).toContain(TAM_LO_JUNGLE_CAMPS[r.firstCamp]!.letter);
    expect(r.minDist).toBeLessThan(r.startDist);
    expect(r.damaged).toBe(true);
  });

  it('determinism: same seed -> same commands', () => {
    const a = firstCampScenario(2512);
    const b = firstCampScenario(2512);
    expect(a.cmds.length).toBeGreaterThan(100);
    expect(a.cmds).toBe(b.cmds);
  });
});

describe('25 gank', () => {
  /** Blue bot lane: an overextended enemy laner at 50% HP on Blue's half, our laner 8m behind, the jungler in the jungle. */
  function gankScenario(diff: AiDifficulty): { ganked: boolean; viaTeamAmbush: boolean; d0: number; minD: number } {
    const world = makeWorld(2521, { 1: 'ninja', 3: 'cungThu', 6: 'kiemKhach' });
    const jungler = findFighter(world, 1)!;
    const ally = findFighter(world, 3)!;
    const foe = findFighter(world, 6)!;
    const fp = clearNear(-20, -63);
    place(foe, fp.x, fp.z, 0.5);
    const ap = clearNear(-28, -64);
    place(ally, ap.x, ap.z, 0.9);
    const jp = clearNear(-14, -36);
    place(jungler, jp.x, jp.z);
    recomputeTamLoVision(world);
    const d: Driver = { brain: brainFor(diff, 2521, 1), others: [] };
    const d0 = Math.hypot(foe.x - jungler.x, foe.z - jungler.z);
    let ganked = false;
    let viaTeamAmbush = false;
    let minD = d0;
    for (let t = 0; t < 4 * TPS; t += 1) {
      tick(world, d, t % 12 === 0 ? [{ actor: foe.id, type: 'move', x: fp.x, z: fp.z }] : []);
      const dbg = d.brain.getJungleDebug!();
      if (dbg.mode === 'gank' && dbg.gankTargetId === foe.id) ganked = true;
      // hard / superHard: the existing coordinated team ambush (jungler = ambusher, the laner = bait) is the same gank
      const plan = d.brain.getTeamPlan();
      if (plan?.mode === 'AMBUSH' && plan.ambush?.targetId === foe.id && plan.ambush.ambusherIds.includes(1)) viaTeamAmbush = true;
      minD = Math.min(minD, Math.hypot(foe.x - jungler.x, foe.z - jungler.z));
    }
    return { ganked, viaTeamAmbush, d0, minD };
  }

  it('an overextended low-HP enemy laner triggers a gank from the jungle', () => {
    const normal = gankScenario('normal');
    const hard = gankScenario('hard');
    console.log(`25-gank normal=${JSON.stringify(normal)} hard=${JSON.stringify(hard)}`);
    expect(normal.ganked).toBe(true);
    expect(normal.minD).toBeLessThan(normal.d0 - 8);
    expect(hard.ganked || hard.viaTeamAmbush).toBe(true);
    expect(hard.minD).toBeLessThan(hard.d0 - 8);
  });
});

describe('25 objectives', () => {
  function vikingScenario(diff: AiDifficulty, preWard: boolean): { placed: Command[]; world: World; minStage: number; pre: TamLoPoint | null } {
    const world = makeWorld(2531, { 1: 'ninja', 3: 'cungThu' });
    const jungler = findFighter(world, 1)!;
    const laner = findFighter(world, 3)!;
    const stage = objectiveStagePoint(TAM_LO_CAMP_H, 0);
    const jp = clearNear(stage.x - 8, stage.z - 12);
    place(jungler, jp.x, jp.z);
    jungler.inv.wards = 2;
    const lp = clearNear(-50, -60);
    place(laner, lp.x, lp.z);
    world.tamLo!.camps[TAM_LO_CAMP_H]!.respawnTicks = sec(14); // 33b: Viking in 14s (< 15s jungler lead)
    let pre: TamLoPoint | null = null;
    if (preWard) {
      const h = TAM_LO_JUNGLE_CAMPS[TAM_LO_CAMP_H]!;
      pre = clearNear(h.x + 3, h.z - 3);
      world.tamLo!.wards.push({ id: 900, teamId: 0, ownerId: 3, x: pre.x, z: pre.z, expireTick: world.tick + 45 * TPS, hp: 3 });
    }
    recomputeTamLoVision(world);
    const d: Driver = { brain: brainFor(diff, 2531, 1), others: [] };
    const placed: Command[] = [];
    let minStage = Infinity;
    for (let t = 0; t < 12 * TPS; t += 1) {
      const wardsBefore = world.tamLo!.wards.filter((w) => w.teamId === 0).map((w) => ({ x: w.x, z: w.z }));
      const { cmds } = tick(world, d);
      for (const c of cmds) {
        if (c.type !== 'placeWard') continue;
        placed.push(c);
        for (const w of wardsBefore) expect(Math.hypot(w.x - c.x, w.z - c.z)).toBeGreaterThanOrEqual(10);
      }
      minStage = Math.min(minStage, Math.hypot(stage.x - jungler.x, stage.z - jungler.z));
    }
    return { placed, world, minStage, pre };
  }

  it('15s before Viking spawns the jungler walks to H and wards the pit', () => {
    const r = vikingScenario('hard', false);
    const h = TAM_LO_JUNGLE_CAMPS[TAM_LO_CAMP_H]!;
    console.log(`25-viking minStage=${r.minStage.toFixed(1)} wards=${JSON.stringify(r.placed.map((c) => (c.type === 'placeWard' ? [c.x, c.z] : 0)))}`);
    expect(r.minStage).toBeLessThan(3);
    expect(r.placed.length).toBeGreaterThanOrEqual(1);
    const w = r.placed[0]!;
    if (w.type !== 'placeWard') throw new Error('not a ward');
    expect(Math.hypot(w.x - h.x, w.z - h.z)).toBeLessThanOrEqual(9);
    expect(r.world.tamLo!.wards.some((x) => x.teamId === 0 && x.ownerId === 1)).toBe(true);
  });

  it('never plants within 10m of another allied ward', () => {
    const r = vikingScenario('hard', true);
    for (const c of r.placed) {
      if (c.type !== 'placeWard') continue;
      expect(Math.hypot(c.x - r.pre!.x, c.z - r.pre!.z)).toBeGreaterThanOrEqual(10);
    }
    const team = r.world.tamLo!.wards.filter((w) => w.teamId === 0);
    for (let i = 0; i < team.length; i += 1) {
      for (let j = i + 1; j < team.length; j += 1) {
        expect(Math.hypot(team[i]!.x - team[j]!.x, team[i]!.z - team[j]!.z)).toBeGreaterThanOrEqual(10);
      }
    }
    // pure helper: a point next to an allied ward is refused, a far one passes the sim validator
    const wards = [{ id: 1, teamId: 0 as const, ownerId: 3, x: 0, z: -30, expireTick: 1e9, hp: 3 }];
    const self = { x: 0, z: -34, teamId: 0 as const };
    expect(hasAlliedWardNear(wards, 0, 0, -32, 10)).toBe(true);
    expect(pickTamLoWardPoint(self, 0, -31, wards, 10)).toBeNull();
  });

  it('easy places no wards (even with wards in the bag)', () => {
    const r = vikingScenario('easy', false);
    expect(r.placed.length).toBe(0);
  });
});

describe('25 tracking & invade', () => {
  /** Our jungler next to an up enemy camp; the enemy jungler seen (through our ward) >= 45m away in its jungle. */
  function invadeScenario(diff: AiDifficulty): { invaded: boolean; camp: number } {
    const world = makeWorld(2541, { 1: 'ninja', 3: 'cungThu', 8: 'kiemKhach' });
    const jungler = findFighter(world, 1)!;
    const laner = findFighter(world, 3)!;
    const ej = findFighter(world, 8)!;
    // enemy camp away from enemy towers, closest to the map centre
    const cands = enemyCampIndices(0).filter((i) => !campNearEnemyTower(world, 0, TAM_LO_JUNGLE_CAMPS[i]!));
    cands.sort((a, b) => Math.hypot(TAM_LO_JUNGLE_CAMPS[a]!.x, TAM_LO_JUNGLE_CAMPS[a]!.z) - Math.hypot(TAM_LO_JUNGLE_CAMPS[b]!.x, TAM_LO_JUNGLE_CAMPS[b]!.z));
    const camp = cands[0]!;
    const c = TAM_LO_JUNGLE_CAMPS[camp]!;
    world.tamLo!.camps[camp]!.respawnTicks = 1;
    step(world);
    const jp = clearNear(c.x + (0 - c.x) * 0.35, c.z + (0 - c.z) * 0.35);
    place(jungler, jp.x, jp.z);
    const lp = clearNear(-50, -60);
    place(laner, lp.x, lp.z);
    // enemy jungler: in its jungle, the enemy camp farthest from `camp`
    let far = enemyCampIndices(0)[0]!;
    for (const i of enemyCampIndices(0)) {
      const a = TAM_LO_JUNGLE_CAMPS[i]!;
      const b = TAM_LO_JUNGLE_CAMPS[far]!;
      if (Math.hypot(a.x - c.x, a.z - c.z) > Math.hypot(b.x - c.x, b.z - c.z)) far = i;
    }
    const fc = TAM_LO_JUNGLE_CAMPS[far]!;
    const ep = clearNear(fc.x * 0.92, fc.z * 0.92);
    place(ej, ep.x, ep.z, 0.6);
    world.tamLo!.wards.push({ id: 901, teamId: 0, ownerId: 3, x: Math.round(ep.x * 10) / 10, z: Math.round(ep.z * 10) / 10, expireTick: world.tick + 45 * TPS, hp: 3 });
    recomputeTamLoVision(world);
    expect(Math.hypot(ep.x - c.x, ep.z - c.z)).toBeGreaterThanOrEqual(45);
    const d: Driver = { brain: brainFor(diff, 2541, 1), others: [] };
    let invaded = false;
    for (let t = 0; t < 3 * TPS; t += 1) {
      tick(world, d);
      const dbg = d.brain.getJungleDebug!();
      if (dbg.mode === 'invade' && dbg.invadeCamp === camp) invaded = true;
    }
    return { invaded, camp };
  }

  it('enemy jungler seen on the far side -> invade (hard), never on easy', () => {
    const hard = invadeScenario('hard');
    console.log(`25-invade camp=${TAM_LO_JUNGLE_CAMPS[hard.camp]!.name} hard=${hard.invaded}`);
    expect(hard.invaded).toBe(true);
    expect(invadeScenario('easy').invaded).toBe(false);
    // pure rule numbers
    const base = {
      enabled: true,
      now: 1000,
      camp: { x: 0, z: 0 },
      sighting: { id: 8, x: 50, z: 0, tick: 900 },
      memoryTicks: 30 * TPS,
      seenFarM: 45,
      selfHpFrac: 0.8,
      minHpFrac: 0.6,
      selfPower: 1000,
      enemyPower: 900,
      nearestEnemyLanerDist: 40,
      lanerClearM: 25,
    };
    expect(decideTamLoInvade(base)).toBe(true);
    expect(decideTamLoInvade({ ...base, enabled: false })).toBe(false);
    expect(decideTamLoInvade({ ...base, sighting: { id: 8, x: 30, z: 0, tick: 900 } })).toBe(false);
    expect(decideTamLoInvade({ ...base, selfHpFrac: 0.55 })).toBe(false);
    expect(decideTamLoInvade({ ...base, enemyPower: 1100 })).toBe(false);
    expect(decideTamLoInvade({ ...base, nearestEnemyLanerDist: 20 })).toBe(false);
  });
});

describe('25 wards', () => {
  function bushChaseScenario(diff: AiDifficulty): { placed: Command[]; bush: number } {
    const world = makeWorld(2551, { 2: 'kiemKhach', 7: 'cungThu' });
    const bot = findFighter(world, 2)!;
    const foe = findFighter(world, 7)!;
    // a bush with open ground beside it, away from structures
    let pick: { bi: number; inside: TamLoPoint; rim: TamLoPoint; out: TamLoPoint } | null = null;
    for (let bi = 0; bi < TAM_LO_BUSHES.length && !pick; bi += 1) {
      for (const c of TAM_LO_BUSHES[bi]!.circles) {
        if (c.r < 2 || !isTamLoBodyClearAt(c.x, c.z) || getTamLoBushIndex(c.x, c.z) !== bi) continue;
        if (world.structures.some((s) => Math.hypot(s.x - c.x, s.z - c.z) < 25)) continue;
        for (let k = 0; k < 8 && !pick; k += 1) {
          const a = (k * Math.PI) / 4;
          const rim = { x: c.x + Math.cos(a) * (c.r + 1.5), z: c.z + Math.sin(a) * (c.r + 1.5) };
          const out = { x: c.x + Math.cos(a) * (c.r + 4.5), z: c.z + Math.sin(a) * (c.r + 4.5) };
          if (!isTamLoBodyClearAt(rim.x, rim.z) || getTamLoBushIndex(rim.x, rim.z) >= 0) continue;
          if (!isTamLoBodyClearAt(out.x, out.z) || getTamLoBushIndex(out.x, out.z) >= 0) continue;
          if (!isTamLoWardSpotValid({ x: out.x, z: out.z }, c.x, c.z)) continue;
          pick = { bi, inside: { x: c.x, z: c.z }, rim, out };
        }
      }
    }
    if (!pick) throw new Error('no bush');
    place(bot, pick.out.x, pick.out.z);
    bot.inv.wards = 1;
    place(foe, pick.rim.x, pick.rim.z, 0.35);
    recomputeTamLoVision(world);
    const d: Driver = { brain: brainFor(diff, 2551, 2), others: [] };
    const placed: Command[] = [];
    for (let t = 0; t < 4 * TPS; t += 1) {
      // scripted foe: stands 0.5s at the rim, then steps into the bush and stays
      const extra: Command[] = t === 24 ? [{ actor: foe.id, type: 'move', x: pick.inside.x, z: pick.inside.z }] : [];
      const { cmds } = tick(world, d, extra);
      for (const c of cmds) if (c.type === 'placeWard') placed.push(c);
      if (placed.length > 0) break;
    }
    return { placed, bush: pick.bi };
  }

  it('a bot chasing an enemy that vanished into a bush within 7m wards that bush', () => {
    const r = bushChaseScenario('hard');
    console.log(`25-bush placed=${JSON.stringify(r.placed)}`);
    expect(r.placed.length).toBe(1);
    const c = r.placed[0]!;
    if (c.type !== 'placeWard') throw new Error('not a ward');
    expect(getTamLoBushIndex(c.x, c.z)).toBe(r.bush);
  });

  it('easy never wards a bush either', () => {
    expect(bushChaseScenario('easy').placed.length).toBe(0);
  });

  it('the shopper buys Mắt canh at the fountain (jungler keeps 2, laners 1; easy none)', () => {
    const world = makeWorld(2561, { 1: 'ninja', 2: 'cungThu' });
    const jungler = findFighter(world, 1)!;
    const laner = findFighter(world, 2)!;
    for (const f of [jungler, laner]) {
      const fnt = TAM_LO_FOUNTAINS[0];
      place(f, fnt.x + 1, fnt.z + 1);
      f.inv.gold = 3000;
    }
    const shop = createTamLoShopper({ wardTarget: () => 2 });
    const buys = shop.commands(world, jungler).filter((c) => c.type === 'buy');
    expect(buys.some((c) => c.type === 'buy' && c.itemId === 'matCanh')).toBe(true);
    // through the brains: hard jungler buys up to 2, hard laner 1, easy none
    const run = (diff: AiDifficulty, id: number, ticks: number): number => {
      const ctrl = createAiController(diff, 2561 + id, id);
      let n = 0;
      for (let t = 0; t < ticks; t += 1) {
        const cmds = ctrl.nextCommands(world);
        n += cmds.filter((c) => c.type === 'buy' && c.itemId === 'matCanh' && c.actor === id).length;
        ctrl.observeEvents?.(step(world, cmds));
      }
      return n;
    };
    jungler.inv.gold = 1000;
    laner.inv.gold = 1000;
    run('hard', 1, 6);
    run('hard', 2, 6);
    expect(jungler.inv.wards).toBe(2);
    expect(laner.inv.wards).toBe(1);
    const w2 = makeWorld(2562, { 1: 'ninja' });
    const j2 = findFighter(w2, 1)!;
    place(j2, TAM_LO_FOUNTAINS[0].x + 1, TAM_LO_FOUNTAINS[0].z + 1);
    j2.inv.gold = 1000;
    const easy = createAiController('easy', 2563, 1);
    for (let t = 0; t < 6; t += 1) easy.observeEvents?.(step(w2, easy.nextCommands(w2)));
    expect(j2.inv.wards).toBe(0);
    expect(TAM_LO_DIFFICULTY_CONFIG.easy).toBeDefined();
  });
});
