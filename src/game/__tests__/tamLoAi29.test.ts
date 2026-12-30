import { describe, expect, it } from 'vitest';
import { createAiController, type AiController } from '../ai';
import {
  TAM_LO_DECISION_COMMIT_TICKS,
  createTamLoDecisionLatch,
  tamLoDefenseLeash,
  updateTamLoDecisionLatch,
} from '../aiTamLo';
import { buildTamLoRoster, createTamLoWorld, findFighter, recomputeTamLoVision, step } from '../../sim';
import { getSkillFor } from '../../sim/skills';
import { createTamLoMinion } from '../../sim/tamLo/tamLo';
import { TAM_LO_LANE_ROUTES, TAM_LO_MINION_ID_BASE, TAM_LO_TICKS_PER_REAL_SEC } from '../../sim/tamLo/mapConfig';
import { isTamLoBodyClearAt } from '../../sim/tamLo/nav';
import type { Command, FighterState, MinionKind, World } from '../../sim/types';

// 29: hand-built <= 12s scenarios. A big enemy wave (8 minions incl. 2 sieges, optionally a hero) is inside 20m of
// the own nexus (mid inner tower + mid barracks already down); the 5 hard bots start spread over the base / lanes.
// No AI-vs-AI runs: the red hero is driven by the hard AI only to add pressure for a few seconds.

const TPS = TAM_LO_TICKS_PER_REAL_SEC; // 48
const NEXUS_ID = 206;

function clear(x: number, z: number): { x: number; z: number } {
  for (let r = 0; r < 8; r += 0.5) {
    for (let a = 0; a < 16; a += 1) {
      const px = x + Math.cos((a / 16) * Math.PI * 2) * r;
      const pz = z + Math.sin((a / 16) * Math.PI * 2) * r;
      if (isTamLoBodyClearAt(px, pz)) return { x: px, z: pz };
    }
  }
  throw new Error('no clear point near ' + x + ',' + z);
}

function baseSiegeWorld(seed: number, redHeroes: number): World {
  const world = createTamLoWorld({ seed, roster: buildTamLoRoster([], seed) });
  world.phase = 'fighting';
  world.phaseTicksLeft = 0;
  world.tick = 20000;
  if (world.tamLo) world.tamLo.elapsedTicks = 20000;
  world.minions.length = 0;
  for (const id of [202, 203, 215]) {
    const s = world.structures.find((x) => x.id === id)!;
    s.hp = 0;
    s.respawnTicks = 1e9;
  }
  const pos: Record<number, [number, number]> = { 0: [-74, -74], 1: [-58, -64], 2: [-66, -36], 3: [-36, -66], 4: [-22, -22] };
  for (const f of world.fighters) {
    f.cooldowns = {};
    f.inv.gold = 0;
    f.moveTarget = null;
    f.targetId = null;
    if (f.teamId === 0) {
      const p = clear(...pos[f.id]!);
      f.x = p.x;
      f.z = p.z;
      f.hp = f.maxHp;
      f.state = 'idle';
    } else if (f.id - 5 < redHeroes) {
      const p = clear(-48 - (f.id - 5) * 2, -46);
      f.x = p.x;
      f.z = p.z;
      f.hp = Math.round(f.maxHp * 0.8);
      f.state = 'idle';
    } else {
      f.hp = 0;
      f.state = 'dead';
      f.respawnTicks = 1e9;
    }
  }
  const route = TAM_LO_LANE_ROUTES[1].mid.waypoints;
  const kinds: MinionKind[] = ['melee', 'melee', 'melee', 'ranged', 'ranged', 'ranged', 'siege', 'siege'];
  kinds.forEach((k, i) => {
    const p = clear(-50 - (i % 4) * 1.6, -50 - Math.floor(i / 4) * 1.8 + (i % 2) * 0.8);
    const m = createTamLoMinion(TAM_LO_MINION_ID_BASE + 100 + i, k, 'mid', 1, p.x, p.z, 0, world.tick);
    m.waypointIndex = route.length - 1;
    world.minions.push(m);
  });
  recomputeTamLoVision(world);
  return world;
}

interface BotTrace {
  flips: number;
  lastHeading: number | null;
  prevX: number;
  prevZ: number;
  lastHitTick: number;
  onSiteTicks: number;
  dealingTicks: number;
  arrivedTick: number;
  defenseChanges: number;
  lastDefense: string;
  intentChanges: number;
  lastIntent: string;
}

function runBaseSiege(
  world: World,
  seed: number,
  ticks: number,
  hook?: (t: number, world: World) => void,
): { bots: FighterState[]; ctrls: AiController[]; traces: BotTrace[]; nexusZoneHadMinions: number } {
  const bots = [0, 1, 2, 3, 4].map((id) => findFighter(world, id)!);
  const red = [5, 6].map((id) => findFighter(world, id)!).filter((f) => f.hp > 0);
  const ctrls = bots.map((b) => createAiController('hard', seed + b.id, b.id));
  const redCtrls = red.map((b) => createAiController('hard', seed + b.id, b.id));
  const nexus = world.structures.find((s) => s.id === NEXUS_ID)!;
  const leash = tamLoDefenseLeash(nexus);
  const traces: BotTrace[] = bots.map((b) => ({
    flips: 0,
    lastHeading: null,
    prevX: b.x,
    prevZ: b.z,
    lastHitTick: -1e9,
    onSiteTicks: 0,
    dealingTicks: 0,
    arrivedTick: -1,
    defenseChanges: 0,
    lastDefense: '',
    intentChanges: 0,
    lastIntent: '',
  }));
  let nexusZoneHadMinions = 0;
  for (let t = 0; t < ticks; t += 1) {
    hook?.(t, world);
    const cmds: Command[] = [];
    for (const c of ctrls) cmds.push(...c.nextCommands(world));
    for (const c of redCtrls) cmds.push(...c.nextCommands(world));
    const ev = step(world, cmds);
    for (const c of [...ctrls, ...redCtrls]) c.observeEvents?.(ev);
    const zoneMinions = world.minions.some(
      (m) => m.teamId === 1 && m.hp > 0 && Math.hypot(m.x - nexus.x, m.z - nexus.z) <= leash + 4,
    );
    if (zoneMinions) nexusZoneHadMinions += 1;
    bots.forEach((b, i) => {
      const tr = traces[i]!;
      for (const e of ev) if (e.type === 'hit' && e.actor === b.id && e.targetId >= TAM_LO_MINION_ID_BASE) tr.lastHitTick = t;
      const dx = b.x - tr.prevX;
      const dz = b.z - tr.prevZ;
      if (Math.hypot(dx, dz) > 0.03) {
        const h = Math.atan2(dz, dx);
        if (tr.lastHeading !== null) {
          let d = Math.abs(h - tr.lastHeading);
          if (d > Math.PI) d = Math.PI * 2 - d;
          if (d > Math.PI / 2) tr.flips += 1;
        }
        tr.lastHeading = h;
      }
      tr.prevX = b.x;
      tr.prevZ = b.z;
      const brain = ctrls[i]!.getTamLoBrain!();
      const def = brain.getHardDebug?.().defense ?? 'none';
      if (def !== tr.lastDefense) {
        if (tr.lastDefense !== '') tr.defenseChanges += 1;
        tr.lastDefense = def;
      }
      const intent = brain.getIntent();
      if (intent !== tr.lastIntent) {
        if (tr.lastIntent !== '') tr.intentChanges += 1;
        tr.lastIntent = intent;
      }
      // "dealing damage": casting on a wave minion (or a self-AoE), or one normal-attack cycle (+0.5s) since the last hit
      // on an enemy minion; counted while the bot
      // holds its defended structure on site with enemy minions in that zone, from one cycle after it got there
      const normal = getSkillFor(b, 'normal', undefined, undefined, 'tamLo');
      const cycle = (normal?.duration ?? 60) + 24;
      const parts = def.split(':');
      const site = b.hp > 0 && parts[2] === 'site' ? world.structures.find((s) => s.id === Number(parts[1])) : undefined;
      if (!site) {
        tr.arrivedTick = -1;
      } else {
        if (tr.arrivedTick < 0) tr.arrivedTick = t;
        const sl = tamLoDefenseLeash(site);
        const zone = world.minions.some(
          (m) => m.teamId === 1 && m.hp > 0 && Math.hypot(m.x - site.x, m.z - site.z) <= sl + 4,
        );
        if (zone && t - tr.arrivedTick >= cycle) {
          tr.onSiteTicks += 1;
          const castingOnWave =
            b.cast !== null && (b.cast.targetId >= TAM_LO_MINION_ID_BASE || getSkillFor(b, b.cast.skillId, undefined, undefined, 'tamLo')?.selfAoE === true);
          if (castingOnWave || t - tr.lastHitTick <= cycle) tr.dealingTicks += 1;
        }
      }
    });
  }
  return { bots, ctrls, traces, nexusZoneHadMinions };
}

describe('29 hard AI: base defense is decisive (no dithering), commitment + hysteresis', () => {
  for (const [seed, heroes] of [
    [2901, 1],
    [2911, 1],
    [2937, 0],
  ] as const) {
    it(`(a) 8-minion wave at the nexus, seed ${seed}, ${heroes} enemy hero: <= 3 turns > 90 deg per bot in 10s, defenders hit minions >= 70% of the time`, () => {
      const world = baseSiegeWorld(seed, heroes);
      const { bots, traces, nexusZoneHadMinions } = runBaseSiege(world, seed, 10 * TPS);
      const lines = bots.map((b, i) => {
        const tr = traces[i]!;
        const frac = tr.onSiteTicks > 0 ? tr.dealingTicks / tr.onSiteTicks : NaN;
        return `b${b.id}:${b.characterId} flips=${tr.flips} intentChg=${tr.intentChanges} defChg=${tr.defenseChanges} onSite=${tr.onSiteTicks} dealing=${frac.toFixed(2)} hp=${Math.round((100 * b.hp) / b.maxHp)}`;
      });
      console.log(`29-a seed=${seed} heroes=${heroes} zoneTicks=${nexusZoneHadMinions}\n  ${lines.join('\n  ')}`);
      expect(nexusZoneHadMinions).toBeGreaterThan(2 * TPS);
      let defenders = 0;
      bots.forEach((b, i) => {
        const tr = traces[i]!;
        // 77: non-kẹp skills (e.g. Ninja nhatKich) are uninterruptible, so an off-site skirmisher chasing a moving hero may take 1 extra turn after a cast finishes; base defenders stay <= 3.
        const maxFlips = tr.onSiteTicks > 0 || tr.defenseChanges > 0 ? 3 : 4;
        expect(tr.flips, `b${b.id} direction flips`).toBeLessThanOrEqual(maxFlips);
        // a defender never toggles its defense more than enter -> (switch structure once) -> done
        expect(tr.defenseChanges, `b${b.id} defense changes`).toBeLessThanOrEqual(4);
        if (tr.onSiteTicks >= TPS && b.hp > 0) {
          defenders += 1;
          expect(tr.dealingTicks / tr.onSiteTicks, `b${b.id} dealing fraction`).toBeGreaterThanOrEqual(0.7);
        }
      });
      expect(defenders).toBeGreaterThanOrEqual(2);
    });
  }

  it('(b1) decision latch: a value oscillating around one threshold never flips it; enter/exit need separate thresholds and the hold', () => {
    const latch = createTamLoDecisionLatch(false);
    let flips = 0;
    // distance oscillating 9.5 .. 10.5 around R = 10: enter at <= 10, exit only at > 15
    for (let t = 0; t < 600; t += 1) {
      const d = 10 + 0.5 * Math.sin(t * 0.7);
      if (updateTamLoDecisionLatch(latch, { enter: d <= 10, exit: d > 15, tick: t, minHoldTicks: TAM_LO_DECISION_COMMIT_TICKS })) flips += 1;
    }
    expect(flips).toBe(1);
    expect(latch.on).toBe(true);
    // an exit right after entering waits for the hold unless urgent
    const l2 = createTamLoDecisionLatch(false);
    updateTamLoDecisionLatch(l2, { enter: true, exit: false, tick: 1000, minHoldTicks: 48 });
    expect(updateTamLoDecisionLatch(l2, { enter: false, exit: true, tick: 1010, minHoldTicks: 48 })).toBe(false);
    expect(l2.on).toBe(true);
    expect(updateTamLoDecisionLatch(l2, { enter: false, exit: true, tick: 1012, minHoldTicks: 48, urgent: true })).toBe(true);
    expect(l2.on).toBe(false);
  });

  it('(b2) defender HP hovering around the 40% join bar (37-43%) stays on the defense: no in/out flipping', () => {
    const seed = 2951;
    const world = baseSiegeWorld(seed, 0);
    const b1 = findFighter(world, 1)!;
    const { traces } = runBaseSiege(world, seed, 8 * TPS, (t) => {
      if (b1.hp <= 0) return;
      // HP pushed around 40%: 43% / 37% alternating every 0.5s real (heal / damage pulses)
      const want = Math.floor(t / (TPS / 2)) % 2 === 0 ? 0.43 : 0.37;
      b1.hp = Math.round(b1.maxHp * want);
    });
    const tr = traces[1]!;
    console.log(`29-b2 b1 flips=${tr.flips} defChg=${tr.defenseChanges} intentChg=${tr.intentChanges} def=${tr.lastDefense}`);
    expect(tr.defenseChanges).toBeLessThanOrEqual(2);
    expect(tr.flips).toBeLessThanOrEqual(3);
    expect(tr.lastDefense).not.toBe('none');
  });
});
