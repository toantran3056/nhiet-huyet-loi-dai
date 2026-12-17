import { describe, expect, it } from 'vitest';
import { createAiController, type AiController } from '../ai';
import { createTamLoAiBrain, effectiveStructureAttackRadius, towerDangerRadius, type TamLoAiBrain } from '../aiTamLo';
import { buildTamLoRoster, createTamLoWorld, findFighter, recomputeTamLoVision, step } from '../../sim';
import { createTamLoMinion } from '../../sim/tamLo/tamLo';
import { TAM_LO_MINION_ID_BASE, TAM_LO_TICKS_PER_REAL_SEC, type TamLoPoint } from '../../sim/tamLo/mapConfig';
import { isTamLoBodyClearAt } from '../../sim/tamLo/nav';
import { getTamLoBushIndex } from '../../sim/tamLo/vision';
import type { Command, FighterState, SimEvent, StructureState, World } from '../../sim/types';

// 21d: hand-built <= 15s scenarios for a decisive hard AI: a group never runs from one chaser, short tower dives
// to finish a kill (and leave right after), holding the own tower against a wave + hero, pushing a structure after
// winning a fight, and the low-HP survival rule still holds. Positions are scanned on the current grid. No AI-vs-AI.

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

function tickSquad(sq: Squad, extra: Command[]): SimEvent[] {
  const cmds: Command[] = [...extra];
  for (let i = 0; i < sq.bots.length; i += 1) {
    const shadow = sq.brains[i]!.nextCommands(sq.world);
    cmds.push(...(sq.ctrls ? sq.ctrls[i]!.nextCommands(sq.world) : shadow));
  }
  const ev = step(sq.world, cmds);
  for (const b of sq.brains) b.observeEvents(ev);
  if (sq.ctrls) for (const c of sq.ctrls) c.observeEvents?.(ev);
  return ev;
}

describe('21d hard AI: decisive group fights, finishing dives, tower holding, pushing the advantage', () => {
  it('(a) 3 healthy bots chased by 1 full-HP enemy outside tower range: nobody retreats, all 3 hit back <= 1s', () => {
    const world = makeWorld(2141, { 1: 'kiemKhach', 2: 'thietThuong', 3: 'cungThu', 7: 'daoKhach' });
    const c = findOpenSpot(world);
    const bots = [1, 2, 3].map((id) => findFighter(world, id)!);
    const foe = findFighter(world, 7)!;
    place(bots[0]!, c.x, c.z, 0.65);
    place(bots[1]!, c.x - 1.5, c.z + 1.5, 0.7);
    place(bots[2]!, c.x - 2.5, c.z - 1.5, 0.62);
    place(foe, c.x + 4, c.z, 1.0);
    foe.level = Math.max(foe.level, 3);
    recomputeTamLoVision(world);
    const sq = squad(world, bots, 2141);
    const firstHit = new Map<number, number>();
    let survive = 0;
    for (let t = 0; t < 2 * TPS; t += 1) {
      const ev = tickSquad(sq, t === 0 ? [{ actor: foe.id, type: 'target', targetId: bots[0]!.id, autoAttack: true }] : []);
      for (let i = 0; i < 3; i += 1) {
        if (sq.brains[i]!.getHardDebug?.().regime === 'survive') survive += 1;
        if (!firstHit.has(bots[i]!.id) && attackedBy(ev, bots[i]!.id, foe.id)) firstHit.set(bots[i]!.id, t);
      }
      if (foe.hp <= 0) break;
    }
    console.log(`21d-a survive=${survive} firstHit=${JSON.stringify([...firstHit])}`);
    expect(survive).toBe(0);
    for (const b of bots) {
      expect(firstHit.has(b.id)).toBe(true);
      expect(firstHit.get(b.id)!).toBeLessThanOrEqual(TPS);
    }
  });

  it('(b) 3 bots vs a 40% enemy inside its tower ring (kill < 2s): dive, kill, leave the ring <= 2s after', () => {
    const world = makeWorld(2142, { 1: 'kiemKhach', 2: 'thietThuong', 3: 'quyenSu', 7: 'cungThu' });
    const tower = world.structures.find((s) => s.id === 209)!; // red mid outer
    const R = effectiveStructureAttackRadius(tower);
    const bots = [1, 2, 3].map((id) => findFighter(world, id)!);
    const foe = findFighter(world, 7)!;
    const e = towerSide(tower, R - 2.5);
    place(foe, e.x, e.z, 0.4);
    foe.shield = 0;
    for (let i = 0; i < 3; i += 1) {
      const p = towerSide(tower, Math.max(R, towerDangerRadius(tower)) + 1.5, (i - 1) * 1.6);
      place(bots[i]!, p.x, p.z, 0.9);
    }
    recomputeTamLoVision(world);
    const sq = squad(world, bots, 2142);
    let killTick = -1;
    let outTick = -1;
    for (let t = 0; t < 10 * TPS; t += 1) {
      tickSquad(sq, t === 0 ? [{ actor: foe.id, type: 'target', targetId: bots[1]!.id, autoAttack: true }] : []);
      if (killTick < 0 && foe.hp <= 0) {
        killTick = t;
        foe.respawnTicks = 1e9;
      }
      if (killTick >= 0 && outTick < 0) {
        const allOut = bots.every((b) => b.hp <= 0 || Math.hypot(b.x - tower.x, b.z - tower.z) > R + 0.3);
        if (allOut) outTick = t;
      }
      if (outTick >= 0) break;
    }
    console.log(`21d-b kill=${killTick} out=${outTick} hp=${bots.map((b) => b.hp).join('/')}`);
    expect(killTick).toBeGreaterThanOrEqual(0);
    expect(killTick).toBeLessThanOrEqual(6 * TPS);
    expect(outTick).toBeGreaterThanOrEqual(0);
    expect(outTick - killTick).toBeLessThanOrEqual(2 * TPS);
  });

  it('(c) 70% bot in its own tower ring vs 6 minions + 1 hero: holds, hits the hero once it is under the tower', () => {
    const world = makeWorld(2143, { 2: 'kiemKhach', 7: 'thietThuong' });
    const tower = world.structures.find((s) => s.id === 202)!; // blue mid outer
    const R = effectiveStructureAttackRadius(tower);
    const bot = findFighter(world, 2)!;
    const foe = findFighter(world, 7)!;
    const bp = towerSide(tower, R - 4);
    place(bot, bp.x, bp.z, 0.7);
    for (let i = 0; i < 6; i += 1) {
      const p = towerSide(tower, R + 3 + (i % 3) * 1.4, (i < 3 ? -1 : 1) * 1.2);
      const m = createTamLoMinion(TAM_LO_MINION_ID_BASE + i + 1, i % 3 === 2 ? 'ranged' : 'melee', 'mid', 1, p.x, p.z, 0, world.tick);
      m.visibleMask = 3;
      world.minions.push(m);
    }
    const hp = towerSide(tower, R + 8);
    const dive = towerSide(tower, R - 5);
    place(foe, hp.x, hp.z, 1.0);
    recomputeTamLoVision(world);
    const sq = squad(world, [bot], 2143 - bot.id);
    let survive = 0;
    let heroInRingTick = -1;
    let hitHeroTick = -1;
    let maxBotTowerD = 0;
    for (let t = 0; t < 9 * TPS; t += 1) {
      // scripted hero: waits 2s, walks into the tower ring toward the bot, then attacks it
      const extra: Command[] = [];
      if (t >= 2 * TPS && t % 6 === 0) {
        const inRing = Math.hypot(foe.x - tower.x, foe.z - tower.z) <= R - 3;
        extra.push(
          inRing || Math.hypot(foe.x - bot.x, foe.z - bot.z) <= 2.5
            ? { actor: foe.id, type: 'target', targetId: bot.id, autoAttack: true }
            : { actor: foe.id, type: 'move', x: dive.x, z: dive.z },
        );
      }
      const ev = tickSquad(sq, extra);
      if (sq.brains[0]!.getHardDebug?.().regime === 'survive' && bot.hp > bot.maxHp * 0.25) survive += 1;
      maxBotTowerD = Math.max(maxBotTowerD, Math.hypot(bot.x - tower.x, bot.z - tower.z));
      const heroCommits =
        Math.hypot(foe.x - tower.x, foe.z - tower.z) <= R ||
        (foe.targetId === bot.id && Math.hypot(foe.x - bot.x, foe.z - bot.z) <= 3.5);
      if (heroInRingTick < 0 && foe.hp > 0 && heroCommits) heroInRingTick = t;
      if (heroInRingTick >= 0 && hitHeroTick < 0 && attackedBy(ev, bot.id, foe.id)) hitHeroTick = t;
      if (foe.hp <= 0 || bot.hp <= 0) break;
    }
    console.log(
      `21d-c survive=${survive} heroIn=${heroInRingTick} hitHero=${hitHeroTick} botHp=${bot.hp}/${bot.maxHp} foeHp=${foe.hp} maxTowerD=${maxBotTowerD.toFixed(1)} R=${R.toFixed(1)}`,
    );
    expect(survive).toBe(0);
    expect(maxBotTowerD).toBeLessThanOrEqual(R + 4);
    expect(heroInRingTick).toBeGreaterThanOrEqual(0);
    expect(hitHeroTick).toBeGreaterThanOrEqual(0);
    expect(hitHeroTick - heroInRingTick).toBeLessThanOrEqual(TPS);
  });

  it('(d) after killing 2 heroes with 3 bots alive -> the group goes to push the nearest tower with own minions', () => {
    const world = makeWorld(2144, { 1: 'kiemKhach', 2: 'thietThuong', 3: 'quyenSu', 6: 'cungThu', 7: 'daiPhu' });
    const tower = world.structures.find((s) => s.id === 209)!; // red mid outer
    const R = effectiveStructureAttackRadius(tower);
    const bots = [1, 2, 3].map((id) => findFighter(world, id)!);
    const foes = [6, 7].map((id) => findFighter(world, id)!);
    // fight ~ 14m outside the red tower ring, toward the centre
    const f0 = towerSide(tower, R + 14);
    place(foes[0]!, f0.x, f0.z, 0.04);
    place(foes[1]!, f0.x + 0.8, f0.z - 0.8, 0.04);
    for (let i = 0; i < 3; i += 1) {
      const p = towerSide(tower, R + 16, (i - 1) * 1.6);
      place(bots[i]!, p.x, p.z, 0.85);
    }
    // own (blue) minions already hitting the red tower
    for (let i = 0; i < 3; i += 1) {
      const p = towerSide(tower, R - 1.5, (i - 1) * 1.4);
      const m = createTamLoMinion(TAM_LO_MINION_ID_BASE + i + 1, 'melee', 'mid', 0, p.x, p.z, 0, world.tick);
      m.visibleMask = 3;
      world.minions.push(m);
    }
    recomputeTamLoVision(world);
    const sq = squad(world, bots, 2144);
    let killsTick = -1;
    let towerHitTick = -1;
    const startD = bots.reduce((a, b) => a + Math.hypot(b.x - tower.x, b.z - tower.z), 0) / 3;
    let minMeanD = startD;
    let pushSeen = 0;
    for (let t = 0; t < 14 * TPS; t += 1) {
      for (const m of world.minions) if (m.teamId === 0) m.hp = m.maxHp; // keep the wave alive at the tower
      const ev = tickSquad(sq, []);
      for (const f of foes) if (f.hp <= 0 && f.respawnTicks < 20 * TPS) f.respawnTicks = 20 * TPS;
      if (killsTick < 0 && foes.every((f) => f.hp <= 0)) killsTick = t;
      if (killsTick >= 0) {
        const meanD = bots.reduce((a, b) => a + Math.hypot(b.x - tower.x, b.z - tower.z), 0) / 3;
        minMeanD = Math.min(minMeanD, meanD);
        if (towerHitTick < 0 && bots.some((b) => attackedBy(ev, b.id, tower.id))) towerHitTick = t;
        for (const br of sq.brains) if (br.getHardDebug?.().pushMode) pushSeen += 1;
      }
      if (towerHitTick >= 0) break;
    }
    console.log(
      `21d-d kills=${killsTick} towerHit=${towerHitTick} push=${pushSeen} startD=${startD.toFixed(1)} minMeanD=${minMeanD.toFixed(1)} R=${R.toFixed(1)} hp=${bots.map((b) => b.hp).join('/')}`,
    );
    expect(killsTick).toBeGreaterThanOrEqual(0);
    expect(pushSeen).toBeGreaterThan(0);
    expect(towerHitTick).toBeGreaterThanOrEqual(0);
  });

  it('(e) 15% bot alone chased by a full-HP enemy still retreats', () => {
    const world = makeWorld(2145, { 2: 'kiemKhach', 7: 'daoKhach' });
    const c = findOpenSpot(world);
    const bot = findFighter(world, 2)!;
    const foe = findFighter(world, 7)!;
    place(bot, c.x, c.z, 0.15);
    place(foe, c.x + 3.5, c.z, 1.0);
    recomputeTamLoVision(world);
    const sq = squad(world, [bot], 2145 - bot.id);
    let surviveAt = -1;
    for (let t = 0; t < TPS; t += 1) {
      tickSquad(sq, t === 0 ? [{ actor: foe.id, type: 'target', targetId: bot.id, autoAttack: true }] : []);
      if (surviveAt < 0 && sq.brains[0]!.getHardDebug?.().regime === 'survive') surviveAt = t;
    }
    console.log(`21d-e surviveAt=${surviveAt}`);
    expect(surviveAt).toBeGreaterThanOrEqual(0);
    expect(surviveAt).toBeLessThanOrEqual(Math.round(0.5 * TPS));
  });
});
