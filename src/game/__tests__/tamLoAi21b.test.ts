import { describe, expect, it } from 'vitest';
import { createAiController } from '../ai';
import { buildTamLoRoster, createTamLoWorld, findFighter, recomputeTamLoVision, step } from '../../sim';
import { TAM_LO_BUSHES, TAM_LO_TICKS_PER_REAL_SEC } from '../../sim/tamLo/mapConfig';
import { isTamLoBodyClearAt, isTamLoSegmentClear } from '../../sim/tamLo/nav';
import { getTamLoBushIndex, isActorVisibleToTeam } from '../../sim/tamLo/vision';
import type { Command, FighterState, SimEvent, World } from '../../sim/types';

// 21b: hand-built <= 15s scenarios. A hard bot with the edge steps INTO the bush an enemy just vanished into (<= 1.5s)
// and attacks again; it never idles on the rim > 0.5s while it remembers an enemy in the bush; behind, it stays out.
// Bush spots are searched on the CURRENT bush data at test time (the map art may change).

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
  return world;
}

function keepOnly(world: World, ids: ReadonlySet<number>): void {
  for (const f of world.fighters) {
    if (!ids.has(f.id)) {
      f.hp = 0;
      f.state = 'dead';
      f.respawnTicks = 1e9;
    }
  }
}

function place(f: FighterState, x: number, z: number, hpFrac: number): void {
  f.x = x;
  f.z = z;
  f.hp = Math.round(f.maxHp * hpFrac);
  f.mp = f.maxMp;
  f.state = 'idle';
  f.moveTarget = null;
  f.targetId = null;
}

interface BushLane {
  readonly bi: number;
  readonly cx: number;
  readonly cz: number;
  /** enemy start: on open ground just outside the rim */
  readonly ex: number;
  readonly ez: number;
  /** bot start: 3m behind the enemy, away from the bush */
  readonly bx: number;
  readonly bz: number;
}

/** Bush lobes with open, walkable ground outward of the rim and no structure within 22m. */
function findBushLanes(world: World): BushLane[] {
  const out: BushLane[] = [];
  for (const bush of TAM_LO_BUSHES) {
    let found = false;
    for (const c of bush.circles) {
      if (found) break;
      if (c.r < 1.5 || !isTamLoBodyClearAt(c.x, c.z)) continue;
      if (world.structures.some((s) => Math.hypot(s.x - c.x, s.z - c.z) < 22)) continue;
      for (let k = 0; k < 16; k += 1) {
        const a = (k / 16) * Math.PI * 2;
        const ux = Math.cos(a);
        const uz = Math.sin(a);
        const ex = c.x + ux * (c.r + 0.9);
        const ez = c.z + uz * (c.r + 0.9);
        const bx = ex + ux * 3;
        const bz = ez + uz * 3;
        let ok = true;
        for (let t = 0; t <= 8 && ok; t += 1) {
          const px = ex + ux * t * 0.5;
          const pz = ez + uz * t * 0.5;
          if (!isTamLoBodyClearAt(px, pz) || getTamLoBushIndex(px, pz) >= 0) ok = false;
        }
        if (!ok || !isTamLoSegmentClear(bx, bz, c.x, c.z)) continue;
        if (world.structures.some((s) => Math.hypot(s.x - bx, s.z - bz) < 22)) continue;
        out.push({ bi: bush.id, cx: c.x, cz: c.z, ex, ez, bx, bz });
        found = true;
        break;
      }
    }
  }
  return out;
}

interface ChaseResult {
  readonly vanishTick: number;
  readonly enterTick: number;
  readonly attackTick: number;
  readonly maxRimIdle: number;
  readonly everInBush: boolean;
}

/**
 * Enemy walks into the bush and stands at the lobe centre. With `teleportAway` it slips out unseen right after
 * vanishing (so the bot finds nothing and must guard / leave). Runs `seconds` of sim.
 */
function runChase(
  lane: BushLane,
  botChar: string,
  botHp: number,
  oppHp: number,
  seconds: number,
  teleportAway: boolean,
  seed: number,
): ChaseResult {
  const world = makeWorld(seed, { 2: botChar, 7: 'kiemKhach' });
  keepOnly(world, new Set([2, 7]));
  const bot = findFighter(world, 2)!;
  const opp = findFighter(world, 7)!;
  place(bot, lane.bx, lane.bz, botHp);
  place(opp, lane.ex, lane.ez, oppHp);
  recomputeTamLoVision(world);
  const ctrl = createAiController('hard', seed, bot.id);
  let vanishTick = -1;
  let enterTick = -1;
  let attackTick = -1;
  let everInBush = false;
  let idleRun = 0;
  let maxRimIdle = 0;
  let lastX = bot.x;
  let lastZ = bot.z;
  let parked = false;
  const total = Math.round(seconds * TPS);
  for (let t = 0; t < total; t += 1) {
    const oppCmds: Command[] = [];
    if (!parked) {
      if (getTamLoBushIndex(opp.x, opp.z) === lane.bi && Math.hypot(opp.x - lane.cx, opp.z - lane.cz) < 0.6) {
        parked = true;
      } else {
        oppCmds.push({ actor: opp.id, type: 'move', x: lane.cx, z: lane.cz });
      }
    }
    if (parked && opp.state === 'chase') oppCmds.push({ actor: opp.id, type: 'move', x: opp.x, z: opp.z });
    const ev: SimEvent[] = step(world, [...oppCmds, ...ctrl.nextCommands(world)]);
    ctrl.observeEvents?.(ev);
    opp.hp = Math.max(opp.hp, 50); // keep the target alive for the measurement
    const vis = isActorVisibleToTeam(world, opp, 0);
    if (vanishTick < 0 && !vis && getTamLoBushIndex(opp.x, opp.z) === lane.bi) {
      vanishTick = t;
      if (teleportAway) {
        // slips away unseen: into another bush >= 20m away (hidden from team 0 unless it has a unit there)
        let far = TAM_LO_BUSHES[0]!.circles[0]!;
        let farD = -1;
        for (const b of TAM_LO_BUSHES) {
          if (b.id === lane.bi) continue;
          for (const c of b.circles) {
            const d = Math.hypot(c.x - lane.cx, c.z - lane.cz);
            if (d >= 20 && (farD < 0 || d < farD) && isTamLoBodyClearAt(c.x, c.z)) {
              far = c;
              farD = d;
            }
          }
        }
        opp.x = far.x;
        opp.z = far.z;
        opp.state = 'idle';
        opp.moveTarget = null;
        parked = true;
        recomputeTamLoVision(world);
      }
    }
    if (vanishTick >= 0) {
      const inBush = getTamLoBushIndex(bot.x, bot.z) === lane.bi;
      if (inBush) {
        everInBush = true;
        if (enterTick < 0) enterTick = t;
      }
      if (
        attackTick < 0 &&
        ev.some((e) => (e.type === 'castStart' || e.type === 'hit') && e.actor === bot.id && 'targetId' in e && e.targetId === opp.id)
      ) {
        attackTick = t;
      }
      const moved = Math.hypot(bot.x - lastX, bot.z - lastZ);
      const nearRim = Math.hypot(bot.x - lane.cx, bot.z - lane.cz) <= 9;
      if (moved < 0.005 && bot.cast === null && nearRim && !vis) {
        idleRun += 1;
        if (idleRun > maxRimIdle) maxRimIdle = idleRun;
      } else {
        idleRun = 0;
      }
    }
    if ((globalThis as { DBG21?: boolean }).DBG21 && vanishTick >= 0 && t % 3 === 0) {
      console.log(`t=${t} bot=(${bot.x.toFixed(1)},${bot.z.toFixed(1)}) st=${bot.state} cast=${bot.cast?.skillId ?? '-'} tgt=${bot.targetId} dOpp=${Math.hypot(bot.x - opp.x, bot.z - opp.z).toFixed(1)} vis=${isActorVisibleToTeam(world, opp, 0)} inB=${getTamLoBushIndex(bot.x, bot.z)} oppB=${getTamLoBushIndex(opp.x, opp.z)}`);
    }
    lastX = bot.x;
    lastZ = bot.z;
  }
  return { vanishTick, enterTick, attackTick, maxRimIdle, everInBush };
}

describe('21b hard AI: bush chase / no rim idling / disadvantaged stays out', () => {
  const world0 = makeWorld(2100, {});
  const lanes = findBushLanes(world0);

  it('finds bush spots on the current map', () => {
    expect(lanes.length).toBeGreaterThan(0);
  });

  it('(c) advantaged hard bot follows an enemy into a bush 3m away within 1.5s real and attacks again', () => {
    const picks = lanes.slice(0, 3);
    for (const botChar of ['kiemKhach', 'cungThu']) {
      for (let i = 0; i < picks.length; i += 1) {
        const r = runChase(picks[i]!, botChar, 1.0, 0.55, 5, false, 2110 + i);
        console.log(`21b-c ${botChar} bush=${picks[i]!.bi} vanish=${r.vanishTick} enter=${r.enterTick} attack=${r.attackTick} idle=${r.maxRimIdle}`);
        expect(r.vanishTick).toBeGreaterThanOrEqual(0);
        if (botChar === 'kiemKhach') {
          expect(r.enterTick).toBeGreaterThanOrEqual(0);
          expect(r.enterTick - r.vanishTick).toBeLessThanOrEqual(72);
        }
        // attacks again (castStart / hit on the hidden enemy) within 1.5s real of the vanish
        expect(r.attackTick).toBeGreaterThanOrEqual(0);
        expect(r.attackTick - r.vanishTick).toBeLessThanOrEqual(72);
        expect(r.maxRimIdle).toBeLessThanOrEqual(24);
      }
    }
  });

  it('(d) bot that finds nothing in the bush never stands still at the rim > 0.5s real (4.5s memory)', () => {
    const picks = lanes.slice(0, 3);
    for (let i = 0; i < picks.length; i += 1) {
      for (const botChar of ['kiemKhach', 'cungThu']) {
        const r = runChase(picks[i]!, botChar, 1.0, 0.55, 6, true, 2120 + i);
        console.log(`21b-d ${botChar} bush=${picks[i]!.bi} vanish=${r.vanishTick} enter=${r.enterTick} idle=${r.maxRimIdle}`);
        expect(r.vanishTick).toBeGreaterThanOrEqual(0);
        expect(r.everInBush).toBe(true);
        expect(r.maxRimIdle).toBeLessThanOrEqual(24);
      }
    }
  });

  it('(e) disadvantaged bot does not step into the bush', () => {
    const picks = lanes.slice(0, 3);
    for (let i = 0; i < picks.length; i += 1) {
      const r = runChase(picks[i]!, 'kiemKhach', 0.3, 1.0, 4, false, 2130 + i);
      console.log(`21b-e bush=${picks[i]!.bi} vanish=${r.vanishTick} enter=${r.enterTick} idle=${r.maxRimIdle}`);
      expect(r.vanishTick).toBeGreaterThanOrEqual(0);
      expect(r.everInBush).toBe(false);
      expect(r.maxRimIdle).toBeLessThanOrEqual(24);
    }
  });
});
