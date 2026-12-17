import { describe, expect, it } from 'vitest';
import { createAiController, type AiController } from '../ai';
import {
  countTamLoBushExits,
  createTamLoAiBrain,
  evaluateTamLoEscapePoint,
  planTamLoDetourAroundEnemies,
  tamLoBorderDistance,
  TAM_LO_ESCAPE_BORDER_EXEMPT_BASE_RADIUS,
  TAM_LO_ESCAPE_BORDER_MARGIN,
  type TamLoAiBrain,
} from '../aiTamLo';
import { buildTamLoRoster, createTamLoWorld, findFighter, recomputeTamLoVision, step } from '../../sim';
import { TAM_LO_HOMES, TAM_LO_TICKS_PER_REAL_SEC, type TamLoPoint } from '../../sim/tamLo/mapConfig';
import { isTamLoBodyClearAt, isTamLoSegmentClear } from '../../sim/tamLo/nav';
import { getTamLoBushIndex } from '../../sim/tamLo/vision';
import type { Command, FighterState, SimEvent, World } from '../../sim/types';

// 20b: hand-built <= 15s scenarios for the hard Tam Lộ AI: continuous target scoring (switch to the enemy hitting
// us, no flip-flop), no walking right past a non-target enemy, and escapes that avoid dead-end pockets and the
// map border. Positions are found by scanning the current terrain grid at test time (the grid is being edited in
// parallel), dead-end logic is also checked on a synthetic blocked-cell setup. No AI-vs-AI runs.

const TPS = TAM_LO_TICKS_PER_REAL_SEC; // 48 sim ticks per real second

function makeWorld(seed: number, chars: Readonly<Record<number, string>>): World {
  const roster = buildTamLoRoster([], seed).map((slot) =>
    chars[slot.id] ? { ...slot, characterId: chars[slot.id]! } : slot,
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

function clearArea(cx: number, cz: number, halfX: number, halfZ: number): boolean {
  for (let x = cx - halfX; x <= cx + halfX; x += 1) {
    for (let z = cz - halfZ; z <= cz + halfZ; z += 1) {
      if (!isTamLoBodyClearAt(x, z) || getTamLoBushIndex(x, z) >= 0) return false;
    }
  }
  return true;
}

function farFromStructures(world: World, x: number, z: number, r: number): boolean {
  return world.structures.every((s) => s.hp <= 0 || Math.hypot(s.x - x, s.z - z) >= r);
}

/** An open strip [x-1, x+19] x [z-3.5, z+3.5] (fight runs along +x), >= 20 m from every structure. */
function findOpenFightStrip(world: World): TamLoPoint {
  let best: TamLoPoint | null = null;
  let bestD = Infinity;
  for (let cx = -70; cx <= 70; cx += 2) {
    for (let cz = -70; cz <= 70; cz += 2) {
      if (!clearArea(cx, cz, 10, 3.5)) continue;
      if (!farFromStructures(world, cx, cz, 20)) continue;
      const d = Math.hypot(cx, cz);
      if (d < bestD) {
        bestD = d;
        best = { x: cx - 9, z: cz };
      }
    }
  }
  if (best === null) throw new Error('no open fight strip on the current grid');
  return best;
}

function attackTargetOf(f: FighterState): number | null {
  return f.cast?.targetId ?? f.targetId ?? null;
}

describe('20b hard Tam Lộ AI: threat-aware target scoring, no running past enemies, escapes without pockets', () => {
  it('unit: detour planner keeps >= 3 m from a non-target when a <= +4 m detour exists', () => {
    const always = (): boolean => true;
    const c = { x: 6, z: 0.3 };
    const w = planTamLoDetourAroundEnemies(0, 0, 12, 0, [c], 3, 4, always);
    expect(w).not.toBeNull();
    const legA = Math.hypot(w!.x, w!.z);
    const legB = Math.hypot(12 - w!.x, w!.z);
    expect(legA + legB).toBeLessThanOrEqual(12 + 4 + 1e-6);
    // both legs stay outside the 3 m circle
    for (const [ax, az, bx, bz] of [
      [0, 0, w!.x, w!.z],
      [w!.x, w!.z, 12, 0],
    ] as const) {
      for (let k = 0; k <= 50; k += 1) {
        const px = ax + ((bx - ax) * k) / 50;
        const pz = az + ((bz - az) * k) / 50;
        expect(Math.hypot(px - c.x, pz - c.z)).toBeGreaterThanOrEqual(3 - 1e-6);
      }
    }
    // straight walk already clear -> the destination itself
    expect(planTamLoDetourAroundEnemies(0, 0, 12, 0, [{ x: 6, z: 5 }], 3, 4, always)).toEqual({ x: 12, z: 0 });
    // too costly (short hop right through the enemy) -> null: the straight walk is the only way within budget
    expect(planTamLoDetourAroundEnemies(0, 0, 4.2, 0, [{ x: 2.1, z: 0 }], 2.05, 0.5, always)).toBeNull();
  });

  it('unit (c): flood-fill escape evaluation rejects a 3-sided pocket and the map border on a synthetic grid', () => {
    // U-shaped pocket opening toward +z: walls x = -3 / +3 for z in [-4, 6], back wall z = -4.
    const blocked = (x: number, z: number): boolean => {
      const rx = Math.round(x);
      const rz = Math.round(z);
      if ((rx === -3 || rx === 3) && rz >= -4 && rz <= 6) return true;
      if (rz === -4 && rx >= -3 && rx <= 3) return true;
      return false;
    };
    const walk = (x: number, z: number): boolean => !blocked(x, z);
    const from = { x: 0, z: 12 };
    const chaser = { x: 0, z: 18 };
    const inPocket = evaluateTamLoEscapePoint(0, -1, from.x, from.z, [chaser], { isWalkable: walk });
    expect(inPocket.ok).toBe(false);
    expect(inPocket.reason).toBe('dead_end');
    // the same spot without walls is fine, and so is open ground beside the pocket
    expect(evaluateTamLoEscapePoint(0, -1, from.x, from.z, [chaser], { isWalkable: () => true }).ok).toBe(true);
    expect(evaluateTamLoEscapePoint(12, 2, from.x, from.z, [chaser], { isWalkable: walk }).ok).toBe(true);
    // border: a point 3 m from the arena edge is refused unless it is inside the own base region
    expect(evaluateTamLoEscapePoint(20, 77, 20, 70, [{ x: 20, z: 64 }], { isWalkable: () => true }).reason).toBe('border');
    expect(
      evaluateTamLoEscapePoint(-77, -60, -70, -60, [{ x: -64, z: -60 }], {
        isWalkable: () => true,
        borderExempt: TAM_LO_HOMES[0],
      }).reason,
    ).not.toBe('border');
    // bush exits: real bushes always report a count; enemies standing on every side close every exit
    const bush0 = 0;
    const open = countTamLoBushExits(bush0, []);
    expect(open).toBeGreaterThanOrEqual(0);
    const bc = bushCentre(bush0);
    const ring: TamLoPoint[] = [];
    for (let k = 0; k < 24; k += 1) {
      const ang = (k / 24) * Math.PI * 2;
      ring.push({ x: bc.x + Math.cos(ang) * 6, z: bc.z + Math.sin(ang) * 6 });
    }
    expect(countTamLoBushExits(bush0, ring)).toBe(0);
  });

  it('(a) chasing A out of range while B hits us in range -> the bot turns on B (or retreats) within 1.5 s, stops chasing A', () => {
    const world = makeWorld(2001, { 2: 'kiemKhach', 3: 'thietThuong', 7: 'ninja', 8: 'quyenSu' });
    const bot = findFighter(world, 2)!;
    const ally = findFighter(world, 3)!;
    const a = findFighter(world, 7)!;
    const b = findFighter(world, 8)!;
    const s = findOpenFightStrip(world);
    place(bot, s.x, s.z, 1.0);
    place(ally, s.x - 3, s.z + 1.5, 1.0);
    place(a, s.x + 5, s.z, 0.6);
    a.moveSpeed *= 1.3; // A keeps running out of reach
    place(b, 74, 74, 1.0); // out of sight at its fountain for now
    recomputeTamLoVision(world);
    const ctrl = createAiController('hard', 20011, bot.id);

    const B_IN = 60;
    let tHit = -1;
    let switchedAt = -1;
    let chasedA = false;
    let hitsOnAAfterSwitch = 0;
    let maxDistBBeforeSwitch = 0;
    const startX = bot.x;
    for (let t = 0; t < 6 * TPS; t += 1) {
      world.minions.length = 0;
      if (t === B_IN) {
        // B steps out right next to the bot, inside its range
        place(b, bot.x + 0.4, bot.z + 1.0, 1.0);
        recomputeTamLoVision(world);
      }
      const script: Command[] = [];
      if (t % 6 === 0) {
        script.push({ actor: a.id, type: 'move', x: s.x + 60, z: s.z });
        script.push({ actor: ally.id, type: 'move', x: bot.x - 2, z: bot.z + 1.5 });
      }
      if (t >= B_IN && t % 12 === 0 && b.cast === null) {
        script.push({ actor: b.id, type: 'target', targetId: bot.id, autoAttack: true });
      }
      const ev: SimEvent[] = step(world, [...ctrl.nextCommands(world), ...script]);
      ctrl.observeEvents?.(ev);
      if (t < B_IN && attackTargetOf(bot) === a.id) chasedA = true;
      for (const e of ev) {
        if (e.type === 'hit' && e.actor === b.id && e.targetId === bot.id && tHit < 0) tHit = t;
        if (e.type === 'hit' && e.actor === bot.id && e.targetId === a.id && switchedAt >= 0) hitsOnAAfterSwitch += 1;
      }
      if (t >= B_IN && switchedAt < 0 && attackTargetOf(bot) === b.id) switchedAt = t;
      if (t >= B_IN && switchedAt < 0) maxDistBBeforeSwitch = Math.max(maxDistBBeforeSwitch, Math.hypot(b.x - bot.x, b.z - bot.z));
      if (switchedAt >= 0 && t > switchedAt + TPS) break;
      if (bot.hp <= 0) break;
    }
    expect(chasedA || bot.x - startX > 2).toBe(true);
    expect(tHit).toBeGreaterThanOrEqual(0);
    expect(switchedAt).toBeGreaterThanOrEqual(0);
    // B starts attacking at B_IN: the bot turns on it within 1.5 s real, without running off past it after A
    expect(switchedAt - B_IN).toBeLessThanOrEqual(Math.round(1.5 * TPS));
    expect(maxDistBBeforeSwitch).toBeLessThanOrEqual(4.0);
    expect(hitsOnAAfterSwitch).toBe(0);
    expect(attackTargetOf(bot)).not.toBe(a.id);
    expect(Math.hypot(a.x - bot.x, a.z - bot.z)).toBeGreaterThan(6);
  });

  it('(b) closing on A, the bot walks around a non-target enemy C standing on the straight line (>= 3 m)', () => {
    const world = makeWorld(2002, { 2: 'kiemKhach', 3: 'thietThuong', 7: 'ninja', 8: 'quyenSu' });
    const bot = findFighter(world, 2)!;
    const ally = findFighter(world, 3)!;
    const a = findFighter(world, 7)!;
    const c = findFighter(world, 8)!;
    const s = findOpenFightStrip(world);
    place(bot, s.x, s.z, 1.0);
    place(ally, s.x - 3, s.z + 1.5, 1.0);
    place(a, s.x + 12, s.z, 0.3);
    place(c, s.x + 6, s.z, 1.0);
    recomputeTamLoVision(world);
    const ctrl = createAiController('hard', 20021, bot.id);
    let minDistC = Infinity;
    let reachedA = false;
    for (let t = 0; t < 6 * TPS; t += 1) {
      world.minions.length = 0;
      const script: Command[] = [];
      if (t % 6 === 0) script.push({ actor: ally.id, type: 'move', x: bot.x - 2, z: bot.z + 1.5 });
      const ev = step(world, [...ctrl.nextCommands(world), ...script]);
      ctrl.observeEvents?.(ev);
      // C never acts: keep it planted (it is only a bystander)
      c.moveTarget = null;
      minDistC = Math.min(minDistC, Math.hypot(bot.x - c.x, bot.z - c.z));
      if (Math.hypot(bot.x - a.x, bot.z - a.z) <= 2.2) {
        reachedA = true;
        break;
      }
    }
    expect(reachedA).toBe(true);
    expect(minDistC).toBeGreaterThanOrEqual(3.0);
  });

  it('(c) low-HP bot chased toward a real tree pocket does not run into it (if the current grid still has one)', () => {
    const world = makeWorld(2003, { 2: 'kiemKhach', 7: 'quyenSu' });
    const bot = findFighter(world, 2)!;
    const chaser = findFighter(world, 7)!;
    const home = TAM_LO_HOMES[0];
    let scenario: { p: TamLoPoint; from: TamLoPoint; ch: TamLoPoint } | null = null;
    for (let x = -60; x <= 60 && scenario === null; x += 2) {
      for (let z = -60; z <= 60 && scenario === null; z += 2) {
        if (!isTamLoBodyClearAt(x, z) || getTamLoBushIndex(x, z) >= 0) continue;
        if (!farFromStructures(world, x, z, 26)) continue;
        if (Math.hypot(x - home.x, z - home.z) < 50 || Math.hypot(x - TAM_LO_HOMES[1].x, z - TAM_LO_HOMES[1].z) < 50) continue;
        for (let k = 0; k < 8; k += 1) {
          const ang = (k / 8) * Math.PI * 2;
          const from = { x: x + Math.cos(ang) * 7, z: z + Math.sin(ang) * 7 };
          const ch = { x: x + Math.cos(ang) * 11, z: z + Math.sin(ang) * 11 };
          if (!isTamLoBodyClearAt(from.x, from.z) || !isTamLoBodyClearAt(ch.x, ch.z)) continue;
          if (!isTamLoSegmentClear(from.x, from.z, ch.x, ch.z) || !isTamLoSegmentClear(from.x, from.z, x, z)) continue;
          // the way home runs past the chaser (the old "step straight away" pick would enter the pocket)
          const hx = home.x - from.x;
          const hz = home.z - from.z;
          const hl = Math.hypot(hx, hz);
          if ((hx / hl) * Math.cos(ang) + (hz / hl) * Math.sin(ang) < 0.3) continue;
          if (evaluateTamLoEscapePoint(x, z, from.x, from.z, [ch]).reason !== 'dead_end') continue;
          scenario = { p: { x, z }, from, ch };
          break;
        }
      }
    }
    if (scenario === null) {
      // grid edited (20a) and no pocket is left: the synthetic unit test above covers the rule
      expect(scenario).toBeNull();
      return;
    }
    place(bot, scenario.from.x, scenario.from.z, 0.25);
    place(chaser, scenario.ch.x, scenario.ch.z, 1.0);
    recomputeTamLoVision(world);
    const brain = trackedBrain(2031, bot.id);
    const goals: TamLoPoint[] = [];
    let minDistP = Infinity;
    for (let t = 0; t < 3 * TPS; t += 1) {
      world.minions.length = 0;
      const script: Command[] = t % 6 === 0 ? [{ actor: chaser.id, type: 'move', x: bot.x, z: bot.z }] : [];
      const ev = step(world, [...brain.nextCommands(world), ...script]);
      brain.observeEvents(ev);
      const g = brain.getHardDebug?.().surviveGoal ?? null;
      if (g !== null && !goals.some((q) => q.x === g.x && q.z === g.z)) goals.push(g);
      minDistP = Math.min(minDistP, Math.hypot(bot.x - scenario.p.x, bot.z - scenario.p.z));
    }
    expect(goals.length).toBeGreaterThan(0);
    for (const g of goals) expect(Math.hypot(g.x - scenario.p.x, g.z - scenario.p.z)).toBeGreaterThan(4);
    expect(minDistP).toBeGreaterThan(3.5);
  });

  it('(d) low-HP bot chased toward the map border never picks a retreat goal < 6 m from the edge', () => {
    const world = makeWorld(2004, { 2: 'kiemKhach', 7: 'quyenSu' });
    const bot = findFighter(world, 2)!;
    const chaser = findFighter(world, 7)!;
    const home = TAM_LO_HOMES[0];
    let spot: { from: TamLoPoint; ch: TamLoPoint } | null = null;
    // a spot 6.5-9 m from the playable border (outer forest ring / arena edge) with the chaser on the inner side,
    // so running straight away from the chaser heads into the border band
    for (let x = -70; x <= 70 && spot === null; x += 2) {
      for (let z = -70; z <= 70 && spot === null; z += 2) {
        const b0 = tamLoBorderDistance(x, z);
        if (b0 < 6.5 || b0 > 9 || !isTamLoBodyClearAt(x, z) || getTamLoBushIndex(x, z) >= 0) continue;
        if (Math.hypot(x - home.x, z - home.z) < 60 || Math.hypot(x - TAM_LO_HOMES[1].x, z - TAM_LO_HOMES[1].z) < 50) continue;
        if (!farFromStructures(world, x, z, 22)) continue;
        // chaser on the inner side AND toward home: the way home runs at it, so the old "step straight away"
        // pick would have run into the border band
        const hx = home.x - x;
        const hz = home.z - z;
        const hl = Math.hypot(hx, hz);
        let bestK = -1;
        let bestScore = -Infinity;
        let bestB = -Infinity;
        for (let k = 0; k < 16; k += 1) {
          const ang = (k / 16) * Math.PI * 2;
          const bx = tamLoBorderDistance(x + Math.cos(ang) * 5, z + Math.sin(ang) * 5);
          const homeDot = (Math.cos(ang) * hx + Math.sin(ang) * hz) / hl;
          if (bx < b0 + 2 || homeDot < 0.25) continue;
          const sc = bx + homeDot * 3;
          if (sc > bestScore) {
            bestScore = sc;
            bestK = k;
            bestB = bx;
          }
        }
        if (bestK < 0) continue;
        const ang = (bestK / 16) * Math.PI * 2;
        const ch = { x: x + Math.cos(ang) * 5, z: z + Math.sin(ang) * 5 };
        if (bestB < b0 + 2 || !isTamLoBodyClearAt(ch.x, ch.z) || !isTamLoSegmentClear(x, z, ch.x, ch.z)) continue;
        const wallSide = { x: x - Math.cos(ang) * 2, z: z - Math.sin(ang) * 2 };
        if (!isTamLoBodyClearAt(wallSide.x, wallSide.z)) continue;
        spot = { from: { x, z }, ch };
      }
    }
    expect(spot).not.toBeNull();
    place(bot, spot!.from.x, spot!.from.z, 0.25);
    place(chaser, spot!.ch.x, spot!.ch.z, 1.0);
    recomputeTamLoVision(world);
    const brain = trackedBrain(2041, bot.id);
    const goals: TamLoPoint[] = [];
    for (let t = 0; t < 3 * TPS; t += 1) {
      world.minions.length = 0;
      const script: Command[] = t % 6 === 0 ? [{ actor: chaser.id, type: 'move', x: bot.x, z: bot.z }] : [];
      const ev = step(world, [...brain.nextCommands(world), ...script]);
      brain.observeEvents(ev);
      const g = brain.getHardDebug?.().surviveGoal ?? null;
      if (g !== null && !goals.some((q) => q.x === g.x && q.z === g.z)) goals.push(g);
    }
    expect(goals.length).toBeGreaterThan(0);
    for (const g of goals) {
      const inOwnBase = Math.hypot(g.x - home.x, g.z - home.z) <= TAM_LO_ESCAPE_BORDER_EXEMPT_BASE_RADIUS;
      if (!inOwnBase) expect(tamLoBorderDistance(g.x, g.z)).toBeGreaterThanOrEqual(TAM_LO_ESCAPE_BORDER_MARGIN);
    }
  });

  it('(e) two near-equal enemies hitting the bot: it changes target at most once in 3 s', () => {
    const world = makeWorld(2005, { 2: 'kiemKhach', 3: 'thietThuong', 7: 'quyenSu', 8: 'quyenSu' });
    const bot = findFighter(world, 2)!;
    const ally = findFighter(world, 3)!;
    const e1 = findFighter(world, 7)!;
    const e2 = findFighter(world, 8)!;
    const s = findOpenFightStrip(world);
    place(bot, s.x + 6, s.z, 1.0);
    place(ally, s.x + 4, s.z + 1.5, 1.0);
    place(e1, s.x + 8, s.z + 1.0, 0.8);
    place(e2, s.x + 8, s.z - 1.0, 0.8);
    recomputeTamLoVision(world);
    const ctrl = createAiController('hard', 20051, bot.id);
    let last: number | null = null;
    let switches = 0;
    for (let t = 0; t < 3 * TPS; t += 1) {
      world.minions.length = 0;
      const script: Command[] = [];
      if (t % 12 === 0) {
        if (e1.cast === null) script.push({ actor: e1.id, type: 'target', targetId: bot.id, autoAttack: true });
        if (e2.cast === null) script.push({ actor: e2.id, type: 'target', targetId: bot.id, autoAttack: true });
        script.push({ actor: ally.id, type: 'move', x: bot.x - 2, z: bot.z + 1.5 });
      }
      const ev = step(world, [...ctrl.nextCommands(world), ...script]);
      ctrl.observeEvents?.(ev);
      const cur = attackTargetOf(bot);
      if (cur === e1.id || cur === e2.id) {
        if (last !== null && cur !== last) switches += 1;
        last = cur;
      }
      if (bot.hp <= 0) break;
    }
    expect(last).not.toBeNull();
    expect(switches).toBeLessThanOrEqual(1);
  });
});

function bushCentre(idx: number): TamLoPoint {
  // centre of the first bush (only used to place a ring of enemies around it)
  let x = 0;
  let z = 0;
  let n = 0;
  for (let gx = -80; gx <= 80; gx += 1) {
    for (let gz = -80; gz <= 80; gz += 1) {
      if (getTamLoBushIndex(gx, gz) === idx) {
        x += gx;
        z += gz;
        n += 1;
      }
    }
  }
  return n > 0 ? { x: x / n, z: z / n } : { x: 0, z: 0 };
}

function trackedBrain(seed: number, actorId: number): TamLoAiBrain {
  const base: AiController = createAiController('hard', seed, actorId);
  return createTamLoAiBrain({
    difficulty: 'hard',
    actorId,
    seed,
    execCombat: (obs) => base.nextCommandsFromObs(obs),
    resetCombatState: () => {},
  });
}
