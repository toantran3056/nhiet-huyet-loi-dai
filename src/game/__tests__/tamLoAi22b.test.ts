import { describe, expect, it } from 'vitest';
import { createAiController, type AiController } from '../ai';
import { createTamLoAiBrain, effectiveStructureAttackRadius, towerDangerRadius, type TamLoAiBrain } from '../aiTamLo';
import { buildTamLoRoster, createTamLoWorld, findFighter, recomputeTamLoVision, step } from '../../sim';
import { createTamLoMinion } from '../../sim/tamLo/tamLo';
import { TAM_LO_FOUNTAINS, TAM_LO_MINION_ID_BASE, TAM_LO_TICKS_PER_REAL_SEC, type TamLoPoint } from '../../sim/tamLo/mapConfig';
import { isTamLoBodyClearAt } from '../../sim/tamLo/nav';
import { getTamLoBushIndex } from '../../sim/tamLo/vision';
import type { Command, FighterState, SimEvent, StructureState, World } from '../../sim/types';

// 22b: hand-built <= 15s scenarios: a hard bot hits an enemy tower while our minions tank it (and not with an enemy
// hero by the tower), leaves before the tower turns on it, and only recalls (B) on a safe spot. Positions come from
// the current map data. No AI-vs-AI.

const TPS = TAM_LO_TICKS_PER_REAL_SEC; // 48

function makeWorld(seed: number, chars: Readonly<Record<number, string>>): World {
  const roster = buildTamLoRoster([], seed).map((slot) => (chars[slot.id] ? { ...slot, characterId: chars[slot.id]! } : slot));
  const world = createTamLoWorld({ seed, roster });
  world.phase = 'fighting';
  world.phaseTicksLeft = 0;
  world.tick = 4000;
  if (world.tamLo) world.tamLo.elapsedTicks = 4000;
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

/**
 * The real hard controller drives the bot (its tam-lo brain with the real combat executor); a shadow brain fed the same
 * world / events exposes the decision layer (regime, lock) for the assertions.
 */
function brainFor(seed: number, actorId: number): TamLoAiBrain {
  const base: AiController = createAiController('hard', seed, actorId);
  return createTamLoAiBrain({
    difficulty: 'hard',
    actorId,
    seed,
    execCombat: (obs) => base.nextCommandsFromObs(obs),
    resetCombatState: () => {},
  });
}

function openAround(x: number, z: number, r: number): boolean {
  for (let dx = -r; dx <= r; dx += 1) {
    for (let dz = -r; dz <= r; dz += 1) {
      if (!isTamLoBodyClearAt(x + dx, z + dz) || getTamLoBushIndex(x + dx, z + dz) >= 0) return false;
    }
  }
  return true;
}

/** Open ground >= 22m from every structure, closest to the map centre. */
function findOpenSpot(world: World): TamLoPoint {
  let best: TamLoPoint | null = null;
  let bestD = Infinity;
  for (let cx = -60; cx <= 60; cx += 2) {
    for (let cz = -60; cz <= 60; cz += 2) {
      if (!openAround(cx, cz, 5)) continue;
      if (world.structures.some((s) => s.hp > 0 && Math.hypot(s.x - cx, s.z - cz) < 22)) continue;
      const d = Math.hypot(cx, cz);
      if (d < bestD) {
        bestD = d;
        best = { x: cx, z: cz };
      }
    }
  }
  if (!best) throw new Error('no open spot');
  return best;
}

/** Point at `dist` from tower `s` toward the map centre, nudged sideways until walkable and out of bushes. */
function towerSide(s: StructureState, dist: number, side = 0): TamLoPoint {
  const l = Math.hypot(s.x, s.z) || 1;
  const ux = -s.x / l;
  const uz = -s.z / l;
  for (let k = 0; k < 12; k += 1) {
    const off = side + (k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * 0.6;
    const x = s.x + ux * dist - uz * off;
    const z = s.z + uz * dist + ux * off;
    if (isTamLoBodyClearAt(x, z) && getTamLoBushIndex(x, z) < 0) return { x, z };
  }
  throw new Error('no walkable point beside tower ' + s.id);
}

function attackedBy(ev: readonly SimEvent[], actor: number, target: number): boolean {
  return ev.some((e) => (e.type === 'castStart' || e.type === 'hit') && e.actor === actor && 'targetId' in e && e.targetId === target);
}

interface Squad {
  readonly world: World;
  readonly bots: FighterState[];
  readonly brains: TamLoAiBrain[];
  readonly ctrls?: AiController[];
}

function squad(world: World, bots: FighterState[], seed: number): Squad {
  return {
    world,
    bots,
    brains: bots.map((b) => brainFor(seed + b.id, b.id)),
    ctrls: bots.map((b) => createAiController('hard', seed + b.id, b.id)),
  };
}

let lastCmds: Command[] = [];

function tickSquad(sq: Squad, extra: Command[]): SimEvent[] {
  const cmds: Command[] = [...extra];
  for (let i = 0; i < sq.bots.length; i += 1) {
    const shadow = sq.brains[i]!.nextCommands(sq.world);
    cmds.push(...(sq.ctrls ? sq.ctrls[i]!.nextCommands(sq.world) : shadow));
  }
  lastCmds = cmds;
  const ev = step(sq.world, cmds);
  for (const b of sq.brains) b.observeEvents(ev);
  if (sq.ctrls) for (const c of sq.ctrls) c.observeEvents?.(ev);
  return ev;
}


/** Our (team 0) minions standing in red tower `s`'s ring, toward the map centre. */
function addWave(world: World, s: StructureState, n: number, hpFrac = 1): void {
  const R = effectiveStructureAttackRadius(s);
  for (let i = 0; i < n; i += 1) {
    const p = towerSide(s, R - 2.0 - (i % 2) * 0.8, (i - (n - 1) / 2) * 1.3);
    const m = createTamLoMinion(TAM_LO_MINION_ID_BASE + i + 1, 'melee', 'mid', 0, p.x, p.z, 0, world.tick);
    m.hp = Math.max(1, Math.round(m.maxHp * hpFrac));
    m.visibleMask = 3;
    world.minions.push(m);
  }
}

function towerHits(ev: readonly SimEvent[], towerId: number, target: number): number {
  return ev.filter((e) => e.type === 'hit' && e.actor === towerId && e.targetId === target).length;
}

describe('22b hard AI: hit the tower under minion cover, safe recall', () => {
  it('(a) our minions tank the red tower, no enemy hero -> bot walks in and hits it <= 2s, never targeted', () => {
    const world = makeWorld(2201, { 2: 'kiemKhach' });
    const tower = world.structures.find((s) => s.id === 209)!;
    const R = effectiveStructureAttackRadius(tower);
    const bot = findFighter(world, 2)!;
    const p = towerSide(tower, R + 2);
    place(bot, p.x, p.z, 0.9);
    addWave(world, tower, 3);
    recomputeTamLoVision(world);
    const sq = squad(world, [bot], 2201 - bot.id);
    let firstHit = -1;
    let towerOnBot = 0;
    const towerHp0 = tower.hp;
    for (let t = 0; t < 5 * TPS; t += 1) {
      for (const m of world.minions) m.hp = m.maxHp; // the wave keeps tanking
      const ev = tickSquad(sq, []);
      if (firstHit < 0 && ev.some((e) => e.type === 'hit' && e.actor === bot.id && e.targetId === tower.id)) firstHit = t;
      towerOnBot += towerHits(ev, tower.id, bot.id);
    }
    console.log(`22b-a firstHit=${firstHit} towerOnBot=${towerOnBot} towerDmg=${towerHp0 - tower.hp} siege=${sq.brains[0]!.getHardDebug?.().siege}`);
    expect(firstHit).toBeGreaterThanOrEqual(0);
    expect(firstHit).toBeLessThanOrEqual(2 * TPS);
    expect(tower.hp).toBeLessThan(towerHp0);
    expect(towerOnBot).toBe(0);
  });

  it('(b) same, but an enemy hero stands within 10m of the tower -> bot does not go in', () => {
    const world = makeWorld(2202, { 2: 'kiemKhach', 7: 'daoKhach' });
    const tower = world.structures.find((s) => s.id === 209)!;
    const R = effectiveStructureAttackRadius(tower);
    const bot = findFighter(world, 2)!;
    const foe = findFighter(world, 7)!;
    const p = towerSide(tower, R + 2);
    place(bot, p.x, p.z, 0.9);
    const fp = towerSide(tower, 6, 3);
    place(foe, fp.x, fp.z, 1.0);
    foe.visibleMask = 3;
    addWave(world, tower, 3);
    recomputeTamLoVision(world);
    const sq = squad(world, [bot], 2202 - bot.id);
    let hits = 0;
    let minD = Infinity;
    for (let t = 0; t < 4 * TPS; t += 1) {
      for (const m of world.minions) m.hp = m.maxHp;
      foe.x = fp.x;
      foe.z = fp.z;
      const ev = tickSquad(sq, [{ actor: foe.id, type: 'move', x: fp.x, z: fp.z }]);
      hits += ev.filter((e) => e.type === 'hit' && e.actor === bot.id && e.targetId === tower.id).length;
      minD = Math.min(minD, Math.hypot(bot.x - tower.x, bot.z - tower.z));
    }
    console.log(`22b-b towerHitsByBot=${hits} minTowerD=${minD.toFixed(1)} R=${R.toFixed(1)}`);
    expect(hits).toBe(0);
    expect(minD).toBeGreaterThan(R);
  });

  it('(c) hitting the tower, the wave dies -> bot leaves before the tower lands more than 1 shot', () => {
    const world = makeWorld(2203, { 2: 'kiemKhach' });
    const tower = world.structures.find((s) => s.id === 209)!;
    const bot = findFighter(world, 2)!;
    const R = effectiveStructureAttackRadius(tower);
    const p = towerSide(tower, R + 2);
    place(bot, p.x, p.z, 0.9);
    addWave(world, tower, 3);
    recomputeTamLoVision(world);
    const sq = squad(world, [bot], 2203 - bot.id);
    let firstHit = -1;
    let t = 0;
    for (; t < 5 * TPS && firstHit < 0; t += 1) {
      for (const m of world.minions) m.hp = m.maxHp;
      const ev = tickSquad(sq, []);
      if (ev.some((e) => e.type === 'hit' && e.actor === bot.id && e.targetId === tower.id)) firstHit = t;
    }
    expect(firstHit).toBeGreaterThanOrEqual(0);
    // the wave collapses: two die, the last one is nearly dead (the tower finishes it)
    world.minions[0]!.hp = 0;
    world.minions[1]!.hp = 0;
    world.minions[2]!.hp = Math.round(world.minions[2]!.maxHp * 0.1);
    let shotsOnBot = 0;
    let outTick = -1;
    for (let k = 0; k < 6 * TPS; k += 1) {
      const ev = tickSquad(sq, []);
      shotsOnBot += towerHits(ev, tower.id, bot.id);
      if (outTick < 0 && Math.hypot(bot.x - tower.x, bot.z - tower.z) > R + 0.5) outTick = k;
    }
    console.log(`22b-c firstHit=${firstHit} out=${outTick} shotsOnBot=${shotsOnBot} siege=${sq.brains[0]!.getHardDebug?.().siege}`);
    expect(outTick).toBeGreaterThanOrEqual(0);
    expect(shotsOnBot).toBeLessThanOrEqual(1);
  });

  it('(d) low-HP bot on mid with a visible enemy 15m away: no recall on the spot, walks to the own tower first', () => {
    const world = makeWorld(2204, { 2: 'kiemKhach', 7: 'daoKhach' });
    const own = world.structures.find((s) => s.id === 202)!; // blue mid outer
    const bot = findFighter(world, 2)!;
    const foe = findFighter(world, 7)!;
    const c = findOpenSpot(world);
    place(bot, c.x, c.z, 0.2);
    // the enemy 15m further from our base
    const ux = c.x - own.x;
    const uz = c.z - own.z;
    const ul = Math.hypot(ux, uz) || 1;
    let fp = { x: c.x + (ux / ul) * 15, z: c.z + (uz / ul) * 15 };
    if (!isTamLoBodyClearAt(fp.x, fp.z)) fp = { x: c.x + 15, z: c.z };
    place(foe, fp.x, fp.z, 1.0);
    recomputeTamLoVision(world);
    const sq = squad(world, [bot], 2204 - bot.id);
    const home = TAM_LO_FOUNTAINS[0];
    const ring = effectiveStructureAttackRadius(own);
    const h0 = Math.hypot(bot.x - home.x, bot.z - home.z);
    let unsafeRecalls = 0;
    let recallAt = -1;
    let passedTowerTick = -1;
    for (let t = 0; t < 12 * TPS; t += 1) {
      foe.x = fp.x;
      foe.z = fp.z;
      tickSquad(sq, []);
      if (passedTowerTick < 0 && Math.hypot(bot.x - own.x, bot.z - own.z) <= ring) passedTowerTick = t;
      if (lastCmds.some((cm) => cm.actor === bot.id && cm.type === 'recall')) {
        const dFoe = Math.hypot(foe.x - bot.x, foe.z - bot.z);
        // a recall is only fine with no enemy within 22m, standing in the own tower ring or behind the tower line
        const behind = Math.hypot(bot.x - home.x, bot.z - home.z) <= Math.hypot(own.x - home.x, own.z - home.z);
        if (dFoe <= 22 || !(Math.hypot(bot.x - own.x, bot.z - own.z) <= ring || behind)) unsafeRecalls += 1;
        if (recallAt < 0) recallAt = t;
      }
    }
    const h1 = Math.hypot(bot.x - home.x, bot.z - home.z);
    console.log(`22b-d unsafeRecalls=${unsafeRecalls} recallAt=${recallAt} reachedTowerAt=${passedTowerTick} homeD ${h0.toFixed(1)}->${h1.toFixed(1)}`);
    expect(unsafeRecalls).toBe(0);
    expect(passedTowerTick).toBeGreaterThanOrEqual(0); // it walked back to (through) its own tower
    expect(h1).toBeLessThan(h0 - 20);
  });

  it('(e) low-HP bot inside its own tower ring, no enemy within 22m -> recalls at once', () => {
    const world = makeWorld(2205, { 2: 'kiemKhach' });
    const own = world.structures.find((s) => s.id === 202)!;
    const bot = findFighter(world, 2)!;
    const p = towerSide(own, effectiveStructureAttackRadius(own) - 4);
    place(bot, p.x, p.z, 0.2);
    recomputeTamLoVision(world);
    const sq = squad(world, [bot], 2205 - bot.id);
    let recallAt = -1;
    for (let t = 0; t < 2 * TPS && recallAt < 0; t += 1) {
      tickSquad(sq, []);
      if (lastCmds.some((cm) => cm.actor === bot.id && cm.type === 'recall')) recallAt = t;
    }
    console.log(`22b-e recallAt=${recallAt}`);
    expect(recallAt).toBeGreaterThanOrEqual(0);
    expect(recallAt).toBeLessThanOrEqual(TPS);
  });
});
