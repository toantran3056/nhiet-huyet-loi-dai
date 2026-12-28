import { describe, expect, it } from 'vitest';
import {
  buildTamLoRoster,
  createTamLoWorld,
  recomputeTamLoVision,
  step,
  type Command,
  type World,
} from '../../sim';
import { createTamLoMinion } from '../../sim/tamLo/tamLo';
import { TAM_LO_FOUNTAINS, TAM_LO_FOUNTAIN_RADIUS } from '../../sim/tamLo/mapConfig';
import { createAiController } from '../ai';
import {
  analyzeEnemyBarracksState,
  detectLocalCombatStandoff,
  evaluateBaseFinishOpportunity,
  evaluateTamLoTeamPlan,
  pickTamLoWeakestEnemyLane,
} from '../aiTamLo';
import { shouldSwitchTamLoTask } from '../aiTamLoPriority';

function makeHardWorld(seed: number): World {
  const roster = buildTamLoRoster([], seed).map((s) => ({
    ...s,
    tier: 'hard' as const,
  }));
  const w = createTamLoWorld({ seed, roster });
  w.phase = 'fighting';
  w.phaseTicksLeft = 0;
  w.tick = 15000;
  w.tamLo!.elapsedTicks = 15000;
  w.minions.length = 0;
  return w;
}

function killEnemyLaneStructures(w: World, enemyTeam: 0 | 1, lanes: readonly ('top' | 'mid' | 'bot')[]): void {
  const set = new Set(lanes);
  for (const s of w.structures) {
    if (s.teamId === enemyTeam && s.lane !== 'base' && set.has(s.lane)) {
      s.hp = 0;
      if (s.structureKind === 'barracks') s.respawnTicks = 9000;
    }
  }
}

describe('57: Hard AI Tam Lo — local combat standoff priority & pro 1-3 barracks closing logic', () => {
  it('priority: local imminentCombat outranks distant non-urgent jobs and yields only to urgent calls', () => {
    const local = { kind: 'imminentCombat' as const, distM: 0 };
    expect(shouldSwitchTamLoTask(local, { kind: 'pushTower', distM: 35 })).toBe(false);
    expect(shouldSwitchTamLoTask(local, { kind: 'defendTower', distM: 30 })).toBe(false);
    expect(shouldSwitchTamLoTask(local, { kind: 'buffCamp', distM: 20 })).toBe(false);
    expect(shouldSwitchTamLoTask(local, { kind: 'camp', distM: 12 })).toBe(false);
    expect(shouldSwitchTamLoTask(local, { kind: 'shopRecall', distM: 0 })).toBe(false);
    // Urgent calls still override
    expect(shouldSwitchTamLoTask(local, { kind: 'defendBase', distM: 50, urgent: true })).toBe(true);
    expect(shouldSwitchTamLoTask(local, { kind: 'rescueAlly', distM: 20, urgent: true })).toBe(true);
    expect(shouldSwitchTamLoTask(local, { kind: 'bossContested', distM: 40, urgent: true })).toBe(true);
  });

  it('standoff: hard bot grouped with an ally near visible enemies does not recall or wander off to jungle', () => {
    const w = makeHardWorld(5701);
    const b0 = w.fighters[0]!;
    const b1 = w.fighters[1]!;
    const e0 = w.fighters[5]!;
    const e1 = w.fighters[6]!;
    // Kill other fighters so only this 2v2 standoff is active
    for (const f of w.fighters) {
      if (![b0.id, b1.id, e0.id, e1.id].includes(f.id)) {
        f.hp = 0;
        f.state = 'dead';
        f.respawnTicks = 1e9;
      }
    }
    b0.x = -2;
    b0.z = -2;
    b0.hp = Math.round(b0.maxHp * 0.55); // below softRecallHpFrac if alone, but >= 0.40 in standoff
    b1.x = 1;
    b1.z = -1;
    e0.x = 8;
    e0.z = 5;
    e1.x = 10;
    e1.z = 7;
    recomputeTamLoVision(w);

    const standoff = detectLocalCombatStandoff(w, b0, [e0, e1]);
    expect(standoff.active).toBe(true);
    expect(standoff.allyCount).toBe(2);
    expect(standoff.enemyCount).toBe(2);

    const ai0 = createAiController('hard', 5701, b0.id);
    let recalled = false;
    for (let t = 0; t < 48; t += 1) {
      const cmds = ai0.nextCommands(w);
      if (cmds.some((c: Command) => c.type === 'recall')) recalled = true;
      step(w, cmds);
    }
    expect(recalled).toBe(false);
    // Bot stayed close to the combat area around (0, 0), did not walk far away to jungle/base
    expect(Math.hypot(b0.x - b1.x, b0.z - b1.z)).toBeLessThan(20);
  });

  it('1 barracks down: picks a lane with living enemy barracks/towers instead of crowding the super-minion lane', () => {
    const w = makeHardWorld(5702);
    // Destroy mid outer + inner + barracks on enemy team (team 1); top & bot still alive
    killEnemyLaneStructures(w, 1, ['mid']);
    // Make top inner tower weaker than bot
    const topOuter = w.structures.find((s) => s.teamId === 1 && s.lane === 'top' && s.tier === 'outer')!;
    topOuter.hp = 2000;
    const picked = pickTamLoWeakestEnemyLane(w, 1);
    expect(picked).toBe('top');
    expect(picked).not.toBe('mid');

    // Even if all outer/inner towers are gone and only top/bot barracks remain alive, avoid mid
    for (const s of w.structures) {
      if (s.teamId === 1 && s.structureKind === 'tower') s.hp = 0;
    }
    const botBarracks = w.structures.find((s) => s.teamId === 1 && s.lane === 'bot' && s.structureKind === 'barracks')!;
    botBarracks.hp = 3000;
    expect(pickTamLoWeakestEnemyLane(w, 1)).toBe('bot');
  });

  it('2-3 barracks down with super-minion wave: commits base_finish assault into enemy base and damages Nexus without entering enemy fountain', () => {
    const w = makeHardWorld(5703);
    // Destroy 2 enemy lanes completely (mid + top -> 2 barracks down, Nexus vulnerable)
    killEnemyLaneStructures(w, 1, ['mid', 'top']);
    // Also destroy bot outer+inner so only bot barracks & Nexus remain, clear stairs
    for (const s of w.structures) {
      if (s.teamId === 1 && s.lane === 'bot' && s.structureKind === 'tower') s.hp = 0;
    }
    const enemyNexus = w.structures.find((s) => s.teamId === 1 && s.structureKind === 'nexus')!;
    const enemyFnt = TAM_LO_FOUNTAINS[1];

    // Place 4 healthy blue hard bots right at the enemy base stairs (~24-28m from Nexus)
    const blueBots = w.fighters.filter((f) => f.teamId === 0);
    blueBots[0]!.x = enemyNexus.x - 18;
    blueBots[0]!.z = enemyNexus.z - 16;
    blueBots[1]!.x = enemyNexus.x - 16;
    blueBots[1]!.z = enemyNexus.z - 18;
    blueBots[2]!.x = enemyNexus.x - 20;
    blueBots[2]!.z = enemyNexus.z - 15;
    blueBots[3]!.x = enemyNexus.x - 17;
    blueBots[3]!.z = enemyNexus.z - 20;
    blueBots[4]!.hp = 0;
    blueBots[4]!.state = 'dead';
    blueBots[4]!.respawnTicks = 1e9;

    // Place 2 enemy defenders inside the base near the Nexus (outside fountain) and 2 dead
    const redBots = w.fighters.filter((f) => f.teamId === 1);
    redBots[0]!.x = enemyNexus.x - 6;
    redBots[0]!.z = enemyNexus.z - 5;
    redBots[1]!.x = enemyNexus.x - 5;
    redBots[1]!.z = enemyNexus.z - 7;
    for (let i = 2; i < redBots.length; i += 1) {
      redBots[i]!.hp = 0;
      redBots[i]!.state = 'dead';
      redBots[i]!.respawnTicks = 1500;
    }

    // Spawn a super-minion wave (2 brutes + 3 melee) of team 0 right beside the enemy Nexus
    let nextId = 5000;
    for (let i = 0; i < 2; i += 1) {
      w.minions.push(createTamLoMinion(nextId++, 'brute', 'mid', 0, enemyNexus.x - 6 - i, enemyNexus.z - 4, 0, w.tamLo!.elapsedTicks));
    }
    for (let i = 0; i < 3; i += 1) {
      w.minions.push(createTamLoMinion(nextId++, 'melee', 'mid', 0, enemyNexus.x - 7, enemyNexus.z - 5 - i, 0, w.tamLo!.elapsedTicks));
    }
    recomputeTamLoVision(w);

    const bInfo = analyzeEnemyBarracksState(w, 0);
    expect(bInfo.downCount).toBe(2);
    expect(bInfo.superMinionsAtBase).toBe(2);

    const finish = evaluateBaseFinishOpportunity(w, blueBots[0]!, [redBots[0]!, redBots[1]!], bInfo);
    expect(finish.commitAssault).toBe(true);
    expect(finish.needMacroChokeOrReset).toBe(false);

    const planState = evaluateTamLoTeamPlan({ world: w, selfOrTeam: 0 });
    expect(planState.plan.mode).toBe('PUSH_TOWER');
    expect(planState.plan.reason).toBe('base_finish');

    // Step 240 ticks (~5 real seconds) with all 4 blue hard bots running
    const ais = blueBots.slice(0, 4).map((b) => createAiController('hard', 5703 + b.id, b.id));
    const startAvgDist =
      blueBots.slice(0, 4).reduce((s, b) => s + Math.hypot(b.x - enemyNexus.x, b.z - enemyNexus.z), 0) / 4;
    let enteredEnemyFountain = false;
    let minBotDistToNexus = Infinity;

    for (let t = 0; t < 240; t += 1) {
      const cmds: Command[] = [];
      for (const ai of ais) cmds.push(...ai.nextCommands(w));
      step(w, cmds);
      for (const b of blueBots.slice(0, 4)) {
        if (b.hp <= 0) continue;
        const dN = Math.hypot(b.x - enemyNexus.x, b.z - enemyNexus.z);
        if (dN < minBotDistToNexus) minBotDistToNexus = dN;
        if (Math.hypot(b.x - enemyFnt.x, b.z - enemyFnt.z) < TAM_LO_FOUNTAIN_RADIUS - 0.5) {
          enteredEnemyFountain = true;
        }
      }
    }

    // Bots actually pushed in past the stairs toward the defenders / Nexus, and never walked into the fountain laser
    expect(minBotDistToNexus).toBeLessThan(startAvgDist - 8);
    expect(enteredEnemyFountain).toBe(false);
  });

  it('2 barracks down with NO wave at base and full-strength 5 enemies defending: flags needMacroChokeOrReset instead of reckless dive', () => {
    const w = makeHardWorld(5704);
    killEnemyLaneStructures(w, 1, ['mid', 'top']);
    const enemyNexus = w.structures.find((s) => s.teamId === 1 && s.structureKind === 'nexus')!;
    const blueBots = w.fighters.filter((f) => f.teamId === 0);
    const redBots = w.fighters.filter((f) => f.teamId === 1);
    for (let i = 0; i < 3; i += 1) {
      blueBots[i]!.x = enemyNexus.x - 22 - i;
      blueBots[i]!.z = enemyNexus.z - 22;
    }
    for (let i = 0; i < 5; i += 1) {
      redBots[i]!.x = enemyNexus.x - 6 - i;
      redBots[i]!.z = enemyNexus.z - 6;
    }
    recomputeTamLoVision(w);

    const bInfo = analyzeEnemyBarracksState(w, 0);
    const finish = evaluateBaseFinishOpportunity(w, blueBots[0]!, redBots, bInfo);
    expect(finish.commitAssault).toBe(false);
    expect(finish.needMacroChokeOrReset).toBe(true);
  });
});
