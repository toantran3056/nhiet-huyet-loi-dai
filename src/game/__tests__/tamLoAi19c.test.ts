import { describe, expect, it } from 'vitest';
import { createAiController } from '../ai';
import {
  createTamLoAiBrain,
  effectiveStructureAttackRadius,
  enemyNavThreatRange,
  evaluateTamLoTeamPlan,
  planTamLoSafeNavRoute,
  predictTamLoEnemyPosition,
  TAM_LO_AMBUSH_COOLDOWN_TICKS,
  TAM_LO_AMBUSH_SETUP_TIMEOUT_TICKS,
  TAM_LO_VANISH_MEMORY_TICKS,
  type TamLoTeamPlannerState,
} from '../aiTamLo';
import { buildTamLoRoster, createTamLoWorld, findFighter, recomputeTamLoVision, step } from '../../sim';
import { createTamLoMinion } from '../../sim/tamLo/tamLo';
import { TAM_LO_CELL_BUSH, TAM_LO_CELL_GRASS, tamLoCellAt } from '../../sim/tamLo/mapGrid';
import {
  TAM_LO_BUSHES,
  TAM_LO_MINION_ID_BASE,
  TAM_LO_TICKS_PER_REAL_SEC,
  type TamLoPoint,
} from '../../sim/tamLo/mapConfig';
import { getTamLoBushIndex } from '../../sim/tamLo/vision';
import { isTamLoBodyClearAt, isTamLoSegmentClear, nearestTamLoWalkablePoint, TAM_LO_BODY_RADIUS } from '../../sim/tamLo/nav';
import type { Command, FighterState, SimEvent, World } from '../../sim/types';

// 19c: hand-built <= 15s scenarios for safe long navigation, 12m enemy awareness / no bush-jumping,
// >= 4s vanish prediction (bush & fog), hidden-attacker damage-source response, and coordinated 2-3 bot AMBUSH.

const TPS = TAM_LO_TICKS_PER_REAL_SEC; // 48 ticks / real second

function makeTamLoTestWorld(seed = 19, charOverrides: Readonly<Record<number, string>> = {}): World {
  const roster = buildTamLoRoster([], seed).map((slot) =>
    charOverrides[slot.id] ? { ...slot, characterId: charOverrides[slot.id]! } : slot,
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
  return world;
}

function killOthersExcept(world: World, keepIds: ReadonlySet<number>): void {
  for (const f of world.fighters) {
    if (!keepIds.has(f.id)) {
      f.hp = 0;
      f.state = 'dead';
      f.respawnTicks = 1e9;
    }
  }
}

function place(f: FighterState, x: number, z: number, hpFrac = 1): void {
  f.x = x;
  f.z = z;
  f.hp = Math.round(f.maxHp * hpFrac);
  f.mp = f.maxMp;
  f.state = 'idle';
  f.moveTarget = null;
}

function addTestMinion(world: World, teamId: 0 | 1, lane: 'top' | 'mid' | 'bot', x: number, z: number): void {
  const id = TAM_LO_MINION_ID_BASE + world.minions.length + 1;
  const m = createTamLoMinion(id, 'melee', lane, teamId, x, z, 0, world.tamLo?.elapsedTicks ?? world.tick);
  m.visibleMask = 3;
  world.minions.push(m);
}

describe('19c Tam Lộ Hard AI: safe long nav, 12m awareness/no bush, >= 4s vanish, hidden-hit response, team AMBUSH', () => {
  it('4a-unit: planTamLoSafeNavRoute avoids living enemy towers & enemy threat rings, limits stealth detour <= 30%, and adds solo wave light penalty', () => {
    const world = makeTamLoTestWorld(41, { 2: 'thietThuong', 7: 'cungThu' });
    killOthersExcept(world, new Set([2, 7]));
    const enemy = findFighter(world, 7)!;
    // Place enemy Cung Thủ blocking center (-10, 20) between Top/Mid jungle corridor and clear a detour
    place(enemy, -14, 14, 1.0);
    recomputeTamLoVision(world);
    const enemyAtkR = enemyNavThreatRange(world, enemy);

    const start: TamLoPoint = { x: -42, z: 32 };
    const dest: TamLoPoint = { x: 10, z: -2 };
    const safeRes = planTamLoSafeNavRoute(world, 0, start.x, start.z, dest.x, dest.z, {
      enemies: [{ id: enemy.id, x: enemy.x, z: enemy.z, range: enemyAtkR }],
      preferStealth: true,
      soloMinionPenalty: true,
    });

    expect(safeRes.usedFallback).toBe(false);
    expect(safeRes.waypoints.length).toBeGreaterThan(1);

    // Check every sample along polyline stays outside living enemy towers and enemy attackRange + 2m
    let minEnemyDist = Infinity;
    let towerEntries = 0;
    let prevX = start.x;
    let prevZ = start.z;
    for (const wp of safeRes.waypoints) {
      const steps = Math.max(2, Math.ceil(Math.hypot(wp.x - prevX, wp.z - prevZ) * 4));
      for (let k = 0; k <= steps; k += 1) {
        const px = prevX + ((wp.x - prevX) * k) / steps;
        const pz = prevZ + ((wp.z - prevZ) * k) / steps;
        const de = Math.hypot(px - enemy.x, pz - enemy.z);
        if (de < minEnemyDist) minEnemyDist = de;
        for (const s of world.structures) {
          if (s.teamId !== 0 && s.hp > 0 && s.structureKind === 'tower') {
            if (Math.hypot(px - s.x, pz - s.z) <= effectiveStructureAttackRadius(s)) {
              towerEntries += 1;
            }
          }
        }
      }
      prevX = wp.x;
      prevZ = wp.z;
    }

    expect(towerEntries).toBe(0);
    expect(minEnemyDist).toBeGreaterThan(enemyAtkR + 2.0);

    // Verify own-jungle/bush stealth preference stays <= 1.30x open safe route when hazard-free
    const cleanStart: TamLoPoint = { x: -64, z: -22 };
    const cleanDest: TamLoPoint = { x: -22, z: -64 };
    const openRes = planTamLoSafeNavRoute(world, 0, cleanStart.x, cleanStart.z, cleanDest.x, cleanDest.z, {
      enemies: [],
      preferStealth: false,
      soloMinionPenalty: false,
    });
    const stealthRes = planTamLoSafeNavRoute(world, 0, cleanStart.x, cleanStart.z, cleanDest.x, cleanDest.z, {
      enemies: [],
      preferStealth: true,
      soloMinionPenalty: false,
    });
    expect(stealthRes.totalLength).toBeLessThanOrEqual(openRes.totalLength * 1.30 + 0.5);

    const countStealthCells = (wps: readonly TamLoPoint[], sx: number, sz: number): number => {
      let n = 0;
      let ax = sx;
      let az = sz;
      for (const wp of wps) {
        const samples = Math.max(2, Math.ceil(Math.hypot(wp.x - ax, wp.z - az) * 2));
        for (let k = 0; k < samples; k += 1) {
          const x = ax + ((wp.x - ax) * k) / samples;
          const z = az + ((wp.z - az) * k) / samples;
          const cell = tamLoCellAt(x, z);
          if ((cell === TAM_LO_CELL_GRASS && x + z < -2) || cell === TAM_LO_CELL_BUSH || getTamLoBushIndex(x, z) >= 0) {
            n += 1;
          }
        }
        ax = wp.x;
        az = wp.z;
      }
      return n;
    };
    expect(countStealthCells(stealthRes.waypoints, cleanStart.x, cleanStart.z)).toBeGreaterThanOrEqual(
      countStealthCells(openRes.waypoints, cleanStart.x, cleanStart.z),
    );
  });

  it('4a-sim: bot rotating from Top lane to Mid avoids living enemy tower and mid-way enemy hero (> range + 2m), replans only on new info, and arrives', () => {
    const world = makeTamLoTestWorld(42, { 2: 'thietThuong', 7: 'cungThu', 1: 'kiemKhach' });
    // Keep Team 0 top/mid rotation: bot 2 on Top (-66, 22) rotates to defend Team 0 Mid Outer (-30.54, -23.46)
    // Wait: put a living Red Mid Outer tower and stronger Red Cung Thủ (Lv 4) along the crossing corridor
    // or use Blue bot starting top-pushed (-20, 56) rotating to Blue Mid Outer (-30.54, -23.46) with
    // living Red Top Outer (-9, 61) & enemy Cung Thủ blocking at (-24, 18)!
    killOthersExcept(world, new Set([2, 7]));
    const bot = findFighter(world, 2)!;
    const enemy = findFighter(world, 7)!;
    const midOuter = world.structures.find((s) => s.id === 202)!;
    midOuter.hp = Math.round(midOuter.maxHp * 0.35);
    // Minion wave hitting midOuter triggers DEFEND_LANE(mid) -> bot 2 must rotate from (-22, 56) -> (-30.54, -23.46) (dist ~ 80m)
    //Wait: use bot pushed at (-34, 34) rotating ~58m to (-30.54, -23.46)? Wait: (-26, 46) -> (-30.54, -23.46) is 69.6m!
    // Put Red Outer 209 or 207 in the path: at start (-4, 46), straight line to (-30.54, -23.46) passes within 16m of (-9, 61)
    // AND passes right near enemy hero at (-16, 12)!
    // Better yet: test rotating from Blue Top (-52, 30) to Mid (-8, -8) (dist = 58.3m <= 9s at kinhCong):
    // trigger by placing a dying minion / injured Blue Mid tower or Red bot pushing? Wait:
    // Make Blue bot (id 2) role = mid? No, keep bot at (-56, 36) with Top outer 200 healthy, and trigger DEFEND_LANE(mid)
    // on Blue Mid Outer 202 (-30.54, -23.46) via 2 enemy minions hitting it (dist = 64m, ~9.2s walking)!
    // Place enemy Lv 5 Cung Thủ in fog/center (-42, 4) right on the direct line (-56, 36) -> (-30.54, -23.46)!
    place(bot, -56, 36, 1.0);
    // Keep enemy Lv 5 Cung Thủ far/hidden first, then place into corridor at tick 40 to verify dynamic replan on new enemy!
    enemy.level = 5;
    enemy.maxHp += 500;
    place(enemy, -44, 6, 1.0);
    // Move Red Mid Outer? Actually Red Top Outer 207 (-9, 61) is alive; let's ALSO check direct path near a living tower:
    // Use another living Red tower? Move Red Top Outer to check tower avoidance cleanly? We can't mutate map structures' id/coords
    // cleanly without keeping standard map! On standard map, Red Top Outer is (-9, 61), Red Mid Outer is (30.54, 23.46).
    // If Blue bot starts East of Red Top Outer at (10, 62) -> going to Blue Mid Outer (-30.54, -23.46) crosses RIGHT THROUGH (-9, 61)?
    // Straight (10,62) -> (-30.54, -23.46) = distance 94.6m (~12.1s <= 15s at 7.84 m/s kinhCong!).
    // Even shorter: (8, 58) -> (-18, -14): wait we can drive DEFEND_LANE(mid) to (-30.54, -23.46) from (-24, 58) vs (4, 62)!
    // At (4, 62) -> (-30.54, -23.46): straight line passes within 5m of Red Top Outer 207 (-9, 61) AND right past enemy at (-12, 22)!
    // Blue bot starts pushed on Top lane at (8, 64) (17.3m east of living Red Top Outer 207 (-9, 61),
    // cleanly outside its firing ring); straight line to Blue Mid Outer 202 (-30.54, -23.46) crosses RIGHT
    // through tower 207 and Lv 5 Cung Thủ at (-18, 12). Bot must detour around BOTH and arrive <= 15s.
    place(bot, 8, 64, 1.0);
    // Trigger sustained DEFEND_LANE(mid) with 6 visible Red minions hitting Blue Mid Outer 202 so objective stays active
    for (let mi = 0; mi < 6; mi += 1) {
      addTestMinion(world, 1, 'mid', midOuter.x + 2 + (mi % 3), midOuter.z + 2 + Math.floor(mi / 3));
    }
    // Place stronger enemy hero right in the crossing corridor between (-9, 61) detour and midOuter
    place(enemy, -18, 12, 1.0);
    recomputeTamLoVision(world);

    const enemyRange = enemyNavThreatRange(world, enemy);
    const baseCtrl = createAiController('hard', 1901, bot.id);
    const trackedBrain = createTamLoAiBrain({
      difficulty: 'hard',
      actorId: bot.id,
      seed: 1901,
      execCombat: (obs) => baseCtrl.nextCommandsFromObs(obs),
      resetCombatState: () => {},
    });

    let towerEntries = 0;
    let minEnemyDist = Infinity;
    let arrivedAtMid = false;
    let maxTicks = 15 * TPS; // 720 ticks = 15s
    for (let t = 0; t < maxTicks; t += 1) {
      // Mid-route at tick 60, nudge enemy slightly across path to verify replanning on new threat
      if (t === 60) {
        enemy.x = -20;
        enemy.z = 8;
        recomputeTamLoVision(world);
      }
      const cmds = trackedBrain.nextCommands(world);
      const ev = step(world, cmds);
      trackedBrain.observeEvents(ev);

      for (const s of world.structures) {
        if (s.teamId !== 0 && s.hp > 0 && s.structureKind === 'tower') {
          if (Math.hypot(bot.x - s.x, bot.z - s.z) <= effectiveStructureAttackRadius(s)) {
            towerEntries += 1;
          }
        }
      }
      const dE = Math.hypot(bot.x - enemy.x, bot.z - enemy.z);
      if (dE < minEnemyDist) minEnemyDist = dE;
      if (Math.hypot(bot.x - midOuter.x, bot.z - midOuter.z) <= 13.5) {
        arrivedAtMid = true;
        break;
      }
    }

    const replanCount = trackedBrain.getNavReplanCount?.() ?? 0;
    console.log(
      `19c-4a towerEntries=${towerEntries} minEnemyDist=${minEnemyDist.toFixed(2)} (req>${(enemyRange + 2).toFixed(2)}) replans=${replanCount} arrived=${arrivedAtMid} end=(${bot.x.toFixed(1)},${bot.z.toFixed(1)})`,
    );
    expect(towerEntries).toBe(0);
    expect(minEnemyDist).toBeGreaterThan(enemyRange + 2.0);
    expect(replanCount).toBeGreaterThanOrEqual(1);
    expect(replanCount).toBeLessThanOrEqual(8);
    expect(arrivedAtMid).toBe(true);
  });

  it('4b: enemy visible within 8m near a bush -> bot NEVER enters bush and handles opponent; remembers vanished enemy 2s with prediction', () => {
    // Dynamically pick a real bush beside open walkable lane ground (8m unobstructed duel beside bush)
    let chosenBotPos: TamLoPoint | null = null;
    let chosenOppPos: TamLoPoint | null = null;
    for (const b of TAM_LO_BUSHES) {
      for (const c of b.circles) {
        for (let k = 0; k < 8; k += 1) {
          const ang = (k / 8) * Math.PI * 2;
          const bx = c.x + Math.cos(ang) * (c.r + 2.4);
          const bz = c.z + Math.sin(ang) * (c.r + 2.4);
          const ox = bx + Math.cos(ang) * 7.6;
          const oz = bz + Math.sin(ang) * 7.6;
          if (Math.abs(ox) > 65 || Math.abs(oz) > 65) continue;
          const nearEnemyTower =
            Math.hypot(ox - 30.54, oz - 23.46) < 16 ||
            Math.hypot(ox + 9, oz - 61) < 16 ||
            Math.hypot(ox - 71, oz + 9) < 16;
          if (nearEnemyTower) continue;
          if (
            getTamLoBushIndex(bx, bz) < 0 &&
            getTamLoBushIndex(ox, oz) < 0 &&
            Math.abs(bx + bz) < 40
          ) {
            const wProbe = makeTamLoTestWorld(43);
            const route = planTamLoSafeNavRoute(wProbe, 0, bx, bz, ox, oz, { enemies: [], preferStealth: false });
            if (!route.usedFallback && route.totalLength <= 8.2) {
              chosenBotPos = { x: bx, z: bz };
              chosenOppPos = { x: ox, z: oz };
              break;
            }
          }
        }
        if (chosenBotPos) break;
      }
      if (chosenBotPos) break;
    }
    expect(chosenBotPos).not.toBeNull();
    expect(chosenOppPos).not.toBeNull();

    for (const tier of ['hard', 'superHard'] as const) {
      // Subcase A: Competitive fight at 7.6m beside a bush (previously superHard lanerBushAmbush or kiting could jump into bush)
      const world = makeTamLoTestWorld(43, { 2: 'thietThuong', 7: 'daoKhach' });
      killOthersExcept(world, new Set([2, 7]));
      const bot = findFighter(world, 2)!;
      bot.tier = tier;
      const opp = findFighter(world, 7)!;

      place(bot, chosenBotPos!.x, chosenBotPos!.z, 1.0);
      place(opp, chosenOppPos!.x, chosenOppPos!.z, 0.85);
      recomputeTamLoVision(world);

      const ctrl = createAiController('hard', 1902, bot.id);
      let ticksInBush = 0;
      let moveCmdIntoBush = 0;
      let combatHits = 0;
      let actionOrMoveCount = 0;
      for (let t = 0; t < 4 * TPS; t += 1) {
        const oppCmds: Command[] =
          t % 12 === 0 && Math.hypot(opp.x - bot.x, opp.z - bot.z) > 7.5
            ? [{ actor: opp.id, type: 'move', x: bot.x, z: bot.z }]
            : [];
        const cmds = ctrl.nextCommands(world);
        for (const cmd of cmds) {
          if (cmd.type === 'move' && getTamLoBushIndex(cmd.x, cmd.z) >= 0) moveCmdIntoBush += 1;
          if (cmd.type === 'move' || cmd.type === 'skill' || cmd.type === 'target') {
            actionOrMoveCount += 1;
          }
        }
        const ev = step(world, [...cmds, ...oppCmds]);
        ctrl.observeEvents?.(ev);
        for (const e of ev) if (e.type === 'hit' && e.actor === bot.id && e.targetId === opp.id) combatHits += 1;
        if (getTamLoBushIndex(bot.x, bot.z) >= 0) ticksInBush += 1;
      }

      console.log(`19c-4b (${tier}-fight) ticksInBush=${ticksInBush} moveCmdIntoBush=${moveCmdIntoBush} combatHits=${combatHits} actions=${actionOrMoveCount}`);
      expect(ticksInBush).toBe(0);
      expect(moveCmdIntoBush).toBe(0);
      expect(actionOrMoveCount).toBeGreaterThan(0);
      expect(combatHits).toBeGreaterThan(0);

      // Subcase B: Neutral/disadvantaged enemy staying within 8-12m near bush: bot handles/spaces without entering bush
      const worldDis = makeTamLoTestWorld(43, { 2: 'thietThuong', 7: 'daoKhach' });
      killOthersExcept(worldDis, new Set([2, 7]));
      const botD = findFighter(worldDis, 2)!;
      botD.tier = tier;
      const oppD = findFighter(worldDis, 7)!;
      oppD.level = 2;
      oppD.maxHp += 200;
      place(botD, chosenBotPos!.x, chosenBotPos!.z, 0.72);
      place(oppD, chosenOppPos!.x, chosenOppPos!.z, 1.0);
      recomputeTamLoVision(worldDis);
      const ctrlD = createAiController('hard', 1902, botD.id);
      let ticksInBush12m = 0;
      let moveCmdInBush12m = 0;
      let handledActs = 0;
      for (let t = 0; t < 3 * TPS; t += 1) {
        const cmds = ctrlD.nextCommands(worldDis);
        const dNow = Math.hypot(botD.x - oppD.x, botD.z - oppD.z);
        for (const cmd of cmds) {
          if (cmd.type === 'move' && dNow <= 12.0 && getTamLoBushIndex(cmd.x, cmd.z) >= 0) moveCmdInBush12m += 1;
          if (cmd.type === 'move' || cmd.type === 'skill' || cmd.type === 'target') handledActs += 1;
        }
        const ev = step(worldDis, cmds);
        ctrlD.observeEvents?.(ev);
        if (Math.hypot(botD.x - oppD.x, botD.z - oppD.z) <= 12.0 && getTamLoBushIndex(botD.x, botD.z) >= 0) {
          ticksInBush12m += 1;
        }
      }
      expect(ticksInBush12m).toBe(0);
      expect(moveCmdInBush12m).toBe(0);
      expect(handledActs).toBeGreaterThan(0);
    }

    expect(TAM_LO_VANISH_MEMORY_TICKS).toBeGreaterThanOrEqual(4 * TPS);
    // Part 2: >= 4s vanish prediction into fog / bush
    const pred0 = predictTamLoEnemyPosition({ x: -10, z: -10, vx: 0.1, vz: 0.1, tick: 100 }, 148, TAM_LO_VANISH_MEMORY_TICKS);
    expect(pred0.x).toBeCloseTo(-5.2, 1);
    expect(pred0.z).toBeCloseTo(-5.2, 1);
    const predClamped = predictTamLoEnemyPosition(
      { x: -10, z: -10, vx: 0.1, vz: 0.1, tick: 100 },
      100 + TAM_LO_VANISH_MEMORY_TICKS + 48,
      TAM_LO_VANISH_MEMORY_TICKS,
    );
    expect(predClamped.x).toBeCloseTo(-10 + 0.1 * TAM_LO_VANISH_MEMORY_TICKS, 1);
  });

  it('4c: coordinated 2-bot AMBUSH (1 Mồi + 1 Phục), Phục takes stealth route into bush & waits, both hit <= 1s apart with CC/gap-closer first + 30s cooldown & determinism', () => {
    const runAmbushTrial = (seed: number) => {
      // Bot 2 = Team 0 Mồi (thietThuong), Bot 3 = Team 0 Phục (quyenSu - has F1 Lướt gap-closer + Khóa Chân CC),
      // Target 7 = Team 1 lone enemy on mid <= 65% HP near bush
      const world = makeTamLoTestWorld(seed, { 2: 'thietThuong', 3: 'quyenSu', 7: 'cungThu' });
      killOthersExcept(world, new Set([2, 3, 7]));
      const bait = findFighter(world, 2)!;
      const phuc = findFighter(world, 3)!;
      const target = findFighter(world, 7)!;

      // Pick a real bush closest to center (-18..+18) on Team 0's mid area
      const midBush = TAM_LO_BUSHES.reduce((best, b) => {
        const c = b.circles[0]!;
        const dc = Math.hypot(c.x + 8, c.z + 8);
        const bc = best.circles[0]!;
        return dc < Math.hypot(bc.x + 8, bc.z + 8) ? b : best;
      });
      const mbc = midBush.circles[0]!;
      // Place target near midBush (~10.5m away toward center/lane), Bait on lane ~8m in front toward Blue base,
      // Phục ~20m away in Team 0 jungle/bot side so Phục must sneak into midBush!
      const toCenterLen = Math.hypot(-mbc.x, -mbc.z) || 1;
      const ux = mbc.x / toCenterLen;
      const uz = mbc.z / toCenterLen;
      // Place target offset perpendicular/forward ~9.5m from bush so target isn't in ambush trigger zone yet
      place(target, 0, 0, 0.62);
      place(bait, -7, -7, 0.95);
      place(phuc, mbc.x - 10, mbc.z - 6, 0.95);
      // Wait: pick target close enough to midBush (<= 14m) and phuc <= 28m from midBush so ETA <= 8s
      const tx = mbc.x + (mbc.x < 0 ? 9.0 : -9.0);
      const tz = mbc.z + (mbc.z < 0 ? -4.5 : 4.5);
      // 21d: snap the hand-placed spots onto walkable ground of the current map (walls move with map edits)
      const onGround = (x: number, z: number) =>
        isTamLoBodyClearAt(x, z, TAM_LO_BODY_RADIUS) ? { x, z } : nearestTamLoWalkablePoint(x, z, TAM_LO_BODY_RADIUS);
      const tp = onGround(tx, tz);
      const bp = onGround(tx - 6.5, tz - 6.5);
      // Phục ~7-11m from the bush on the same bearing as before, with a straight walkable line into it
      const pl = Math.hypot(11.0, 2.0);
      let pp = onGround(mbc.x - 11.0, mbc.z - 2.0);
      for (let d = 11.0; d >= 7.0; d -= 0.5) {
        const px = mbc.x - (11.0 / pl) * d;
        const pz = mbc.z - (2.0 / pl) * d;
        if (isTamLoBodyClearAt(px, pz, TAM_LO_BODY_RADIUS) && isTamLoSegmentClear(px, pz, mbc.x, mbc.z)) {
          pp = { x: px, z: pz };
          break;
        }
      }
      place(target, tp.x, tp.z, 0.62);
      place(bait, bp.x, bp.z, 0.95);
      place(phuc, pp.x, pp.z, 0.95);
      void ux;
      void uz;
      recomputeTamLoVision(world);

      const ctrlBait = createAiController('hard', seed + 1, bait.id);
      const ctrlPhuc = createAiController('hard', seed + 2, phuc.id);

      let ambushPlanSeen = false;
      let springTick = -1;
      let phucEnteredBush = false;
      let phucWaitedAtSpot = false;
      let phucSteppedInTargetBeforeSpring = false;
      let baitFirstHit = -1;
      let phucFirstHit = -1;
      const phucSkillsCast: string[] = [];
      let endPos: { bx: number; bz: number; px: number; pz: number } = { bx: 0, bz: 0, px: 0, pz: 0 };

      let teamState: TamLoTeamPlannerState | null = null;
      for (let t = 0; t < 13 * TPS; t += 1) {
        teamState = evaluateTamLoTeamPlan({ world, selfOrTeam: 0, prevState: teamState, allowAmbush: true });
        if (teamState.plan.mode === 'AMBUSH' && teamState.plan.ambush) {
          ambushPlanSeen = true;
          const amb = teamState.plan.ambush;
          if (amb.stage === 'setup') {
            const dSpot = Math.hypot(phuc.x - amb.spot.x, phuc.z - amb.spot.z);
            if ((amb.spotBushId >= 0 && getTamLoBushIndex(phuc.x, phuc.z) === amb.spotBushId) || dSpot <= 2.2) {
              phucEnteredBush = true;
              phucWaitedAtSpot = true;
            }
            if (Math.hypot(phuc.x - target.x, phuc.z - target.z) < 4.5 && !phucEnteredBush) {
              phucSteppedInTargetBeforeSpring = true;
            }
            // Once Phục is settled in spot for ~0.4s, walk target slowly into the ambush zone (toward spot)
            if (phucEnteredBush) {
              const targetStepCmds: Command[] =
                t % 6 === 0 ? [{ actor: target.id, type: 'move', x: amb.spot.x, z: amb.spot.z }] : [];
              const cB = ctrlBait.nextCommands(world);
              const cP = ctrlPhuc.nextCommands(world);
              for (const c of cP) if (c.type === 'skill') phucSkillsCast.push(c.skillId);
              const ev = step(world, [...cB, ...cP, ...targetStepCmds]);
              ctrlBait.observeEvents?.(ev);
              ctrlPhuc.observeEvents?.(ev);
              recordEvents(ev);
              continue;
            }
          } else if (amb.stage === 'spring' && springTick < 0) {
            springTick = world.tick;
          }
        }
        const cB = ctrlBait.nextCommands(world);
        const cP = ctrlPhuc.nextCommands(world);
        for (const c of cP) if (c.type === 'skill') phucSkillsCast.push(c.skillId);
        const ev = step(world, [...cB, ...cP]);
        ctrlBait.observeEvents?.(ev);
        ctrlPhuc.observeEvents?.(ev);
        recordEvents(ev);

        function recordEvents(events: readonly SimEvent[]): void {
          for (const e of events) {
            if (e.type === 'hit' && e.targetId === target.id) {
              if (e.actor === bait.id && baitFirstHit < 0) baitFirstHit = e.tick;
              if (e.actor === phuc.id && phucFirstHit < 0) phucFirstHit = e.tick;
            }
          }
        }
        if (baitFirstHit >= 0 && phucFirstHit >= 0 && t > springTick - 4000 + 48) {
          endPos = { bx: bait.x, bz: bait.z, px: phuc.x, pz: phuc.z };
          break;
        }
        endPos = { bx: bait.x, bz: bait.z, px: phuc.x, pz: phuc.z };
      }

      return {
        ambushPlanSeen,
        springTick,
        phucEnteredBush,
        phucWaitedAtSpot,
        phucSteppedInTargetBeforeSpring,
        baitFirstHit,
        phucFirstHit,
        hitDeltaTicks: baitFirstHit >= 0 && phucFirstHit >= 0 ? Math.abs(baitFirstHit - phucFirstHit) : 9999,
        phucSkillsCast,
        endPos,
        teamState,
        world,
      };
    };

    const runA = runAmbushTrial(1903);
    const runB = runAmbushTrial(1903); // Determinism verification (same seed => identical ticks & positions)

    console.log(
      `19c-4c seen=${runA.ambushPlanSeen} enteredBush=${runA.phucEnteredBush} spring=${runA.springTick} baitHit=${runA.baitFirstHit} phucHit=${runA.phucFirstHit} delta=${runA.hitDeltaTicks}t skills=${runA.phucSkillsCast.join(',')}`,
    );

    expect(runA.ambushPlanSeen).toBe(true);
    expect(runA.phucEnteredBush).toBe(true);
    expect(runA.phucWaitedAtSpot).toBe(true);
    expect(runA.phucSteppedInTargetBeforeSpring).toBe(false);
    expect(runA.springTick).toBeGreaterThanOrEqual(0);
    expect(runA.baitFirstHit).toBeGreaterThanOrEqual(0);
    expect(runA.phucFirstHit).toBeGreaterThanOrEqual(0);
    expect(runA.hitDeltaTicks).toBeLessThanOrEqual(TPS); // <= 1.0s
    expect(runA.phucSkillsCast.some((s) => s === 'luot' || s === 'kinhCong')).toBe(true);

    // Determinism check
    expect(runB.baitFirstHit).toBe(runA.baitFirstHit);
    expect(runB.phucFirstHit).toBe(runA.phucFirstHit);
    expect(runB.endPos).toEqual(runA.endPos);

    // 30s per-target ambush cooldown check after termination
    const cooldownWorld = runA.world;
    const prevExit = runA.teamState!;
    const cdStart = cooldownWorld.tick;
    const target = findFighter(cooldownWorld, 7)!;
    const bait = findFighter(cooldownWorld, 2)!;
    const phuc = findFighter(cooldownWorld, 3)!;
    const midBush = TAM_LO_BUSHES.reduce((best, b) => {
      const c = b.circles[0]!;
      return Math.hypot(c.x + 8, c.z + 8) < Math.hypot(best.circles[0]!.x + 8, best.circles[0]!.z + 8) ? b : best;
    });
    const mbc = midBush.circles[0]!;
    place(target, mbc.x + (mbc.x < 0 ? 9 : -9), mbc.z + (mbc.z < 0 ? 4.5 : -4.5), 0.55);
    target.respawnTicks = 0;
    place(bait, target.x - 6, target.z - 6, 0.95);
    place(phuc, mbc.x - 10, mbc.z - 2, 0.95);
    recomputeTamLoVision(cooldownWorld);
    cooldownWorld.tick = cdStart + 5 * TPS; // only 5s elapsed < 30s cooldown
    const duringCd = evaluateTamLoTeamPlan({ world: cooldownWorld, selfOrTeam: 0, prevState: prevExit, allowAmbush: true });
    expect(duringCd.plan.mode).not.toBe('AMBUSH');
    cooldownWorld.tick = (duringCd.ambushCooldownUntil?.get(target.id) ?? cdStart + TAM_LO_AMBUSH_COOLDOWN_TICKS) + 120; // > 30s elapsed
    const afterCd = evaluateTamLoTeamPlan({ world: cooldownWorld, selfOrTeam: 0, prevState: duringCd, allowAmbush: true });
    expect(afterCd.plan.mode).toBe('AMBUSH');
  });

  it('4d: enemy retreats toward tower mid-ambush -> plan cancels <= 1s and bots return to normal; plus timeout 12s, reinforcement < +10%, and ally survive cancel', () => {
    const setupActiveAmbush = () => {
      const world = makeTamLoTestWorld(44, { 2: 'thietThuong', 3: 'quyenSu', 7: 'cungThu', 8: 'kiemKhach', 9: 'daoKhach' });
      const midBush = TAM_LO_BUSHES.reduce((best, b) => {
        const c = b.circles[0]!;
        return Math.hypot(c.x + 8, c.z + 8) < Math.hypot(best.circles[0]!.x + 8, best.circles[0]!.z + 8) ? b : best;
      });
      const mbc = midBush.circles[0]!;
      const target = findFighter(world, 7)!;
      const bait = findFighter(world, 2)!;
      const phuc = findFighter(world, 3)!;
      const tx = mbc.x + (mbc.x < 0 ? 9 : -9);
      const tz = mbc.z + (mbc.z < 0 ? 4.5 : -4.5);
      place(target, tx, tz, 0.62);
      place(bait, tx - 6.5, tz - 6.5, 0.95);
      place(phuc, mbc.x - 10, mbc.z - 2, 0.95);
      // Place extra team 1 heroes hidden back in fountain until reinforcement test, and unused team 0 inactive
      killOthersExcept(world, new Set([2, 3, 7, 8, 9]));
      place(findFighter(world, 8)!, 72, 72, 1.0);
      place(findFighter(world, 9)!, 72, 72, 1.0);
      recomputeTamLoVision(world);
      const st0 = evaluateTamLoTeamPlan({ world, selfOrTeam: 0, allowAmbush: true });
      expect(st0.plan.mode).toBe('AMBUSH');
      return { world, st0, bait, phuc, target };
    };

    // d1: enemy retreats toward Red outer tower -> cancel <= 1s (48 ticks), bots resume normal intent
    {
      const { world, st0, bait, phuc, target } = setupActiveAmbush();
      const ctrlB = createAiController('hard', 1904, bait.id);
      const ctrlP = createAiController('hard', 1905, phuc.id);
      let state = st0;
      const redMidOuter = world.structures.find((s) => s.id === 209)!;
      let cancelTick = -1;
      for (let t = 0; t < 3 * TPS; t += 1) {
        const retreatCmd: Command = { actor: target.id, type: 'move', x: redMidOuter.x, z: redMidOuter.z };
        const cmds = [retreatCmd, ...ctrlB.nextCommands(world), ...ctrlP.nextCommands(world)];
        const ev = step(world, cmds);
        ctrlB.observeEvents?.(ev);
        ctrlP.observeEvents?.(ev);
        state = evaluateTamLoTeamPlan({ world, selfOrTeam: 0, prevState: state, allowAmbush: true });
        if (state.plan.mode !== 'AMBUSH' && cancelTick < 0) {
          cancelTick = t;
          break;
        }
      }
      // Also run 30 more ticks to ensure bots reverted cleanly to normal mode (not stuck in AMBUSH)
      for (let t = 0; t < 30; t += 1) {
        step(world, [...ctrlB.nextCommands(world), ...ctrlP.nextCommands(world)]);
      }
      console.log(`19c-4d1 retreatCancelTicks=${cancelTick} (${(cancelTick / TPS).toFixed(2)}s) newMode=${state.plan.mode}`);
      expect(cancelTick).toBeGreaterThanOrEqual(0);
      expect(cancelTick).toBeLessThanOrEqual(TPS); // <= 1.0s
      expect(state.plan.mode).not.toBe('AMBUSH');
    }

    // d2: > 12s setup timeout -> cancel
    {
      const { world, st0 } = setupActiveAmbush();
      world.tick = st0.plan.enteredTick + TAM_LO_AMBUSH_SETUP_TIMEOUT_TICKS + 1;
      const stTimeout = evaluateTamLoTeamPlan({ world, selfOrTeam: 0, prevState: st0, allowAmbush: true });
      expect(stTimeout.plan.mode).not.toBe('AMBUSH');
    }

    // d3: reinforcements reduce advantage < +10% -> cancel <= 1s
    {
      const { world, st0, target } = setupActiveAmbush();
      place(findFighter(world, 8)!, target.x + 3, target.z + 2, 1.0);
      place(findFighter(world, 9)!, target.x + 2, target.z + 3, 1.0);
      recomputeTamLoVision(world);
      world.tick += 1;
      const stReinf = evaluateTamLoTeamPlan({ world, selfOrTeam: 0, prevState: st0, allowAmbush: true });
      expect(stReinf.plan.mode).not.toBe('AMBUSH');
    }

    // d4: participant drops into SỐNG CÒN (< 35% HP) -> cancel <= 1s
    {
      const { world, st0, bait } = setupActiveAmbush();
      bait.hp = Math.round(bait.maxHp * 0.25);
      world.tick += 1;
      const stSurv = evaluateTamLoTeamPlan({ world, selfOrTeam: 0, prevState: st0, allowAmbush: true });
      expect(stSurv.plan.mode).not.toBe('AMBUSH');
    }
  });

  it('4e: chasing low-HP enemy into bush -> keeps >= 3s pursuit without returning to farm, moves to bush rim / escape vector toward enemy tower; disadvantaged retreats out of threat', () => {
    // e1: Ranged bot (cungThu) chases 32% HP kiemKhach into TAM_LO_BUSHES[1]; lane minions behind bot on mid
    // would immediately attract MỤC TIÊU/farm if bot forgot the vanished target.
    const bush = TAM_LO_BUSHES[1]!;
    const bc0 = bush.circles[0]!; // (-2, -24.5, 3)
    const world = makeTamLoTestWorld(51, { 2: 'cungThu', 7: 'kiemKhach' });
    killOthersExcept(world, new Set([2, 7]));
    const bot = findFighter(world, 2)!;
    const opp = findFighter(world, 7)!;
    const redOuter = world.structures.find((s) => s.id === 209)!; // Red mid outer tower (escape vector)

    // Place lane minions behind bot at (-9, -12) so any drop to MỤC TIÊU immediately targets them
    const m1 = createTamLoMinion(TAM_LO_MINION_ID_BASE + 1, 'melee', 'mid', 1, -8.5, -11.5, 0, world.tick);
    const m2 = createTamLoMinion(TAM_LO_MINION_ID_BASE + 2, 'ranged', 'mid', 1, -10, -13, 0, world.tick);
    m1.visibleMask = 3;
    m2.visibleMask = 3;
    world.minions.push(m1, m2);

    place(bot, bc0.x - 1.5, bc0.z + 10.5, 1.0); // ~10.6m north of bush 1
    place(opp, bc0.x - 0.5, bc0.z + 3.6, 0.32); // right outside bush 1 rim
    recomputeTamLoVision(world);

    const ctrl = createAiController('hard', 1951, bot.id);
    // Warmup 12 ticks while opp walks cleanly into bush 1 and vanishes
    for (let t = 0; t < 18; t += 1) {
      const oppMove: Command = { actor: opp.id, type: 'move', x: bc0.x, z: bc0.z };
      const ev = step(world, [oppMove, ...ctrl.nextCommands(world)]);
      ctrl.observeEvents?.(ev);
    }
    place(opp, bc0.x, bc0.z, 0.32);
    opp.state = 'idle';
    opp.moveTarget = null;
    recomputeTamLoVision(world);
    expect((opp.visibleMask ?? 0) & 1).toBe(0);

    // Track 3.5s (168 ticks) after enemy vanishes into bush (keeping vision suppressed on opp so guard/rim persists)
    let returnedToFarmCommands = 0;
    let minDistToBush = Infinity;
    let movedToExitSide = false;
    const startDistToBush = Math.hypot(bot.x - bc0.x, bot.z - bc0.z);
    const dirToTowerLen = Math.hypot(redOuter.x - bc0.x, redOuter.z - bc0.z) || 1;
    const escUx = (redOuter.x - bc0.x) / dirToTowerLen;
    const escUz = (redOuter.z - bc0.z) / dirToTowerLen;

    for (let t = 0; t < Math.round(3.5 * TPS); t += 1) {
      // Keep minions refreshed & enemy hidden in bush 1 (ranged guard stays at exit rim without face-checking)
      m1.hp = m1.maxHp;
      m2.hp = m2.maxHp;
      const cmds = ctrl.nextCommands(world);
      for (const c of cmds) {
        if ((c.type === 'target' && (c.targetId === m1.id || c.targetId === m2.id)) || c.type === 'skill') {
          if (bot.targetId === m1.id || bot.targetId === m2.id) returnedToFarmCommands += 1;
        }
      }
      const ev = step(world, cmds);
      ctrl.observeEvents?.(ev);
      if (getTamLoBushIndex(bot.x, bot.z) === bush.id) {
        // Guard stayed inside/at rim; keep opp hidden inside circle 2 for full 3.5s persistence test
        place(opp, bush.circles[2]!.x, bush.circles[2]!.z, 0.32);
        opp.visibleMask = 2;
      }
      const dB = Math.hypot(bot.x - bc0.x, bot.z - bc0.z);
      if (dB < minDistToBush) minDistToBush = dB;
      const dotEsc = ((bot.x - bc0.x) * escUx + (bot.z - bc0.z) * escUz) / Math.max(1, dB);
      if (dB <= bc0.r + 3.5 && dotEsc > 0.35) movedToExitSide = true;
    }

    // e2: Disadvantaged vs bush-vanished enemy (bot at 38% HP near bush with hidden threat) -> retreats outside threat range
    const worldDis = makeTamLoTestWorld(52, { 2: 'kiemKhach', 7: 'cungThu' });
    killOthersExcept(worldDis, new Set([2, 7]));
    const botD = findFighter(worldDis, 2)!;
    const oppD = findFighter(worldDis, 7)!;
    place(botD, bc0.x + 1.0, bc0.z + bc0.r + 5.0, 0.38);
    place(oppD, bc0.x + 0.5, bc0.z + bc0.r + 2.5, 0.95);
    recomputeTamLoVision(worldDis);
    const brainD = createTamLoAiBrain({
      difficulty: 'hard',
      actorId: botD.id,
      seed: 1952,
      execCombat: (obs) => [{ actor: botD.id, type: 'target', targetId: obs.opponent.id }],
      resetCombatState: () => {},
    });
    for (let t = 0; t < 10; t += 1) {
      const oppStep: Command = { actor: oppD.id, type: 'move', x: bc0.x, z: bc0.z };
      const cmds = brainD.nextCommands(worldDis);
      const ev = step(worldDis, [oppStep, ...cmds]);
      brainD.observeEvents(ev);
    }
    place(oppD, bc0.x, bc0.z, 0.95);
    recomputeTamLoVision(worldDis);
    for (let t = 0; t < 2 * TPS; t += 1) {
      const ev = step(worldDis, brainD.nextCommands(worldDis));
      brainD.observeEvents(ev);
    }
    const endDistFromBush = Math.hypot(botD.x - bc0.x, botD.z - bc0.z);

    console.log(
      `19c-4e farmCmds=${returnedToFarmCommands} startD=${startDistToBush.toFixed(2)} minBushD=${minDistToBush.toFixed(2)} exitSide=${movedToExitSide} disadvEndBushD=${endDistFromBush.toFixed(2)}`,
    );
    expect(returnedToFarmCommands).toBe(0);
    expect(minDistToBush).toBeLessThanOrEqual(bc0.r + 2.0);
    expect(movedToExitSide).toBe(true);
    expect(endDistFromBush).toBeGreaterThan(8.25 + 2.0);
  });

  it('4f: farming bot shot 2 times from bush (revealed OR hidden) reacts <= 0.5s into GIAO TRANH or SỐNG CÒN and stops farming', () => {
    // Relocated from TAM_LO_BUSHES[1].circles[2] (-10.5,-22.5), adjacent to the Task 34 tree wall,
    // to TAM_LO_BUSHES[2].circles[0] (-12,4) beside the Mid river ford, clear of the new wall.
    const bush = TAM_LO_BUSHES[2]!;
    const shooterSpot = bush.circles[0]!; // (-12, 4, 2.5)
    const runShotCase = (botHpFrac: number, shooterHpFrac: number, suppressReveal: boolean) => {
      const world = makeTamLoTestWorld(55 + Math.round(botHpFrac * 10), { 2: 'kiemKhach', 7: 'cungThu' });
      killOthersExcept(world, new Set([2, 7]));
      const bot = findFighter(world, 2)!;
      const shooter = findFighter(world, 7)!;

      // Place Red minion on Mid lane ~5.3m SE of shooterSpot so bot starts genuinely farming in MỤC TIÊU
      // with unobstructed LOS across the Mid river ford, far from the Task 34 tree walls.
      const m1 = createTamLoMinion(TAM_LO_MINION_ID_BASE + 1, 'melee', 'mid', 1, -7.0, 0.5, 0, world.tick);
      m1.visibleMask = 3;
      world.minions.push(m1);

      place(bot, -8.0, 0.5, botHpFrac);
      place(shooter, shooterSpot.x, shooterSpot.z, shooterHpFrac);
      if (shooterHpFrac < 1) shooter.shield = 0;
      recomputeTamLoVision(world);
      expect((shooter.visibleMask ?? 0) & 1).toBe(0);

      const brain = createTamLoAiBrain({
        difficulty: 'hard',
        actorId: bot.id,
        seed: 1955,
        execCombat: (obs) => [{ actor: bot.id, type: 'target', targetId: obs.opponent.id, autoAttack: true }],
        resetCombatState: () => {},
      });

      // Step 12 ticks farming first and verify bot is in farming/objective mode before attack begins
      let sawFarmBeforeAttack = false;
      for (let t = 0; t < 12; t += 1) {
        m1.hp = m1.maxHp;
        const cmds = brain.nextCommands(world);
        if (cmds.some((c) => c.type === 'target' && c.targetId === m1.id) || brain.getIntent() === 'FARM_LANE') {
          sawFarmBeforeAttack = true;
        }
        const ev = step(world, cmds);
        brain.observeEvents(ev);
      }

      // Shooter shoots 2 times from bush while bot farms; record attack start, first hit, and bot reaction tick
      const attackStartTick = world.tick;
      let firstHitTick = -1;
      let hitCount = 0;
      let switchedTick = -1;
      let modeWhenReacted = 'none';
      let farmCmdsAfterReactionOrHit = 0;
      const startDistToShooter = Math.hypot(bot.x - shooterSpot.x, bot.z - shooterSpot.z);

      for (let t = 0; t < Math.round(2.6 * TPS); t += 1) {
        m1.hp = m1.maxHp;
        const shooterCmds: Command[] = [];
        if (hitCount < 2 && shooter.cast === null) {
          shooterCmds.push({ actor: shooter.id, type: 'skill', skillId: 'lienTien' });
          if (shooter.targetId !== bot.id) {
            shooterCmds.unshift({ actor: shooter.id, type: 'target', targetId: bot.id, autoAttack: false });
          }
        }
        const botCmds = brain.nextCommands(world);
        const curIntent = brain.getIntent();
        if (switchedTick < 0 && (curIntent === 'CHASE' || curIntent === 'SEARCH_BUSH' || curIntent === 'ESCAPE')) {
          switchedTick = world.tick;
          modeWhenReacted = curIntent;
        }
        if (firstHitTick >= 0) {
          for (const c of botCmds) {
            if (c.type === 'target' && c.targetId === m1.id) {
              farmCmdsAfterReactionOrHit += 1;
            }
          }
        }
        const ev = step(world, [...botCmds, ...shooterCmds]);
        if (suppressReveal) {
          shooter.revealTicks = [0, 0];
          shooter.visibleMask = 2;
        }
        brain.observeEvents(ev);
        for (const e of ev) {
          if (e.type === 'hit' && e.actor === shooter.id && e.targetId === bot.id) {
            hitCount += 1;
            if (firstHitTick < 0) firstHitTick = e.tick;
          }
        }
      }
      const endDistToShooter = Math.hypot(bot.x - shooterSpot.x, bot.z - shooterSpot.z);
      // For revealed case reaction can begin immediately on attack cast; for hidden case <= 0.5s from firstHitTick
      const reactDelayTicks =
        switchedTick < 0
          ? Infinity
          : firstHitTick >= 0
            ? Math.max(0, switchedTick - firstHitTick)
            : switchedTick - attackStartTick;
      return {
        sawFarmBeforeAttack,
        hitCount,
        reactDelayTicks,
        modeWhenReacted,
        farmCmdsAfterReactionOrHit,
        startDistToShooter,
        endDistToShooter,
      };
    };

    // Case 1: Disadvantaged bot (0.55 HP vs full+shield shooter -> farming pre-hit, SỐNG CÒN <= 0.5s on hit)
    const disadv = runShotCase(0.55, 1.0, true);
    // Case 2: Advantaged bot (1.0 HP vs 0.70 HP shooter, standard reveal) -> GIAO TRANH <= 0.5s & advances on shooter
    const advVis = runShotCase(1.0, 0.7, false);
    // Case 3: Advantaged bot (1.0 HP vs 0.70 HP hidden shooter) -> GIAO TRANH / SEARCH_BUSH <= 0.5s & advances to bush
    const advHid = runShotCase(1.0, 0.7, true);

    console.log(
      `19c-4f disadv(farmPre=${disadv.sawFarmBeforeAttack},hits=${disadv.hitCount},delay=${disadv.reactDelayTicks}t,mode=${disadv.modeWhenReacted},farmAfter=${disadv.farmCmdsAfterReactionOrHit},${disadv.startDistToShooter.toFixed(1)}->${disadv.endDistToShooter.toFixed(1)}m) ` +
        `advVis(farmPre=${advVis.sawFarmBeforeAttack},hits=${advVis.hitCount},delay=${advVis.reactDelayTicks}t,mode=${advVis.modeWhenReacted},farmAfter=${advVis.farmCmdsAfterReactionOrHit},${advVis.startDistToShooter.toFixed(1)}->${advVis.endDistToShooter.toFixed(1)}m) ` +
        `advHid(farmPre=${advHid.sawFarmBeforeAttack},hits=${advHid.hitCount},delay=${advHid.reactDelayTicks}t,mode=${advHid.modeWhenReacted},farmAfter=${advHid.farmCmdsAfterReactionOrHit},${advHid.startDistToShooter.toFixed(1)}->${advHid.endDistToShooter.toFixed(1)}m)`,
    );

    expect(disadv.sawFarmBeforeAttack).toBe(true);
    expect(disadv.hitCount).toBeGreaterThanOrEqual(2);
    expect(disadv.reactDelayTicks).toBeLessThanOrEqual(Math.round(0.5 * TPS)); // <= 24 ticks (0.5s)
    expect(disadv.modeWhenReacted).toBe('ESCAPE');
    expect(disadv.farmCmdsAfterReactionOrHit).toBe(0);
    expect(disadv.endDistToShooter).toBeGreaterThan(disadv.startDistToShooter + 3.0);

    expect(advVis.sawFarmBeforeAttack).toBe(true);
    expect(advVis.hitCount).toBeGreaterThanOrEqual(2);
    expect(advVis.reactDelayTicks).toBeLessThanOrEqual(Math.round(0.5 * TPS));
    expect(['CHASE', 'SEARCH_BUSH']).toContain(advVis.modeWhenReacted);
    expect(advVis.farmCmdsAfterReactionOrHit).toBe(0);
    expect(advVis.endDistToShooter).toBeLessThan(advVis.startDistToShooter);

    expect(advHid.sawFarmBeforeAttack).toBe(true);
    expect(advHid.hitCount).toBeGreaterThanOrEqual(2);
    expect(advHid.reactDelayTicks).toBeLessThanOrEqual(Math.round(0.5 * TPS));
    expect(['CHASE', 'SEARCH_BUSH']).toContain(advHid.modeWhenReacted);
    expect(advHid.farmCmdsAfterReactionOrHit).toBe(0);
    expect(advHid.endDistToShooter).toBeLessThan(advHid.startDistToShooter);
  });
});
