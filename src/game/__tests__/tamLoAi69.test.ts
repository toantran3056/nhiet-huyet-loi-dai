import { describe, expect, it } from 'vitest';
import {
  buildTamLoRoster,
  createTamLoWorld,
  isTamLoNavSegmentClear,
  recomputeTamLoVision,
  step,
} from '../../sim';
import { createAiController } from '../ai';

function setupCleanTamLo(seed: number) {
  const roster = buildTamLoRoster([], seed).map((s) => ({ ...s, tier: 'hard' as const }));
  const w = createTamLoWorld({ seed, roster });
  w.phase = 'fighting';
  w.phaseTicksLeft = 0;
  w.tick = 4800;
  w.tamLo!.elapsedTicks = 4800;
  w.minions.length = 0;
  return w;
}

describe('69: Hard AI Tam Lo navigation, wall-bypass, cross-river help, and cast protection', () => {
  it('1. fleeing hard bot avoids U-pocket detours and increases separation from chaser cleanly', () => {
    const w = setupCleanTamLo(6901);
    const bot = w.fighters[0]!;
    const chaser = w.fighters[5]!;
    for (const f of w.fighters) {
      if (f.id !== bot.id && f.id !== chaser.id) {
        f.hp = 0;
        f.state = 'dead';
        f.respawnTicks = 1e9;
      }
    }
    // Near the river/jungle wall outside a jungle alcove; chaser approaches from the northeast.
    bot.x = -24;
    bot.z = 22;
    bot.hp = Math.round(bot.maxHp * 0.24);
    chaser.x = -16;
    chaser.z = 26;
    chaser.hp = chaser.maxHp;
    recomputeTamLoVision(w);

    const ai = createAiController('hard', 6901, bot.id);
    let totalPath = 0;
    let prevX = bot.x;
    let prevZ = bot.z;
    const startX = bot.x;
    const startZ = bot.z;
    for (let t = 0; t < 72; t += 1) {
      const cmds = ai.nextCommands(w);
      step(w, cmds);
      totalPath += Math.hypot(bot.x - prevX, bot.z - prevZ);
      prevX = bot.x;
      prevZ = bot.z;
    }
    const netDisp = Math.hypot(bot.x - startX, bot.z - startZ);
    // Clean escape: moved substantially without looping back on itself (totalPath / netDisp stays low).
    expect(netDisp).toBeGreaterThan(6.0);
    expect(totalPath / Math.max(0.1, netDisp)).toBeLessThan(1.45);
  });

  it('2. two hard melee bots spotting each other across a wall path around the wall instead of jittering in place', () => {
    const w = setupCleanTamLo(6902);
    const a = w.fighters[0]!;
    const b = w.fighters[5]!;
    a.characterId = 'kiemKhach';
    b.characterId = 'kiemKhach';
    for (const f of w.fighters) {
      if (f.id !== a.id && f.id !== b.id) {
        f.hp = 0;
        f.state = 'dead';
        f.respawnTicks = 1e9;
      }
    }
    // Find two walkable spots separated by a real Tam Lo wall within 10m of each other.
    let ax = -16;
    let az = 28;
    let bx = -16;
    let bz = 36;
    outer: for (let x = -40; x <= 40; x += 2) {
      for (let z = -40; z <= 40; z += 2) {
        if (!isTamLoNavSegmentClear(x, z, x, z)) continue;
        for (const [dx, dz] of [[8, 0], [0, 8], [6, 6], [-6, 6]] as const) {
          const tx = x + dx;
          const tz = z + dz;
          if (!isTamLoNavSegmentClear(tx, tz, tx, tz)) continue;
          if (!isTamLoNavSegmentClear(x, z, tx, tz)) {
            ax = x;
            az = z;
            bx = tx;
            bz = tz;
            break outer;
          }
        }
      }
    }
    expect(isTamLoNavSegmentClear(ax, az, bx, bz)).toBe(false);
    a.x = ax;
    a.z = az;
    b.x = bx;
    b.z = bz;
    // Give both teams vision of each other across the wall.
    a.revealTicks = [600, 600];
    b.revealTicks = [600, 600];
    recomputeTamLoVision(w);

    const aiA = createAiController('hard', 6902, a.id);
    const aiB = createAiController('hard', 6903, b.id);
    let maxMoveA = 0;
    let maxMoveB = 0;
    for (let t = 0; t < 180; t += 1) {
      a.revealTicks = [600, 600];
      b.revealTicks = [600, 600];
      const cmds = [...aiA.nextCommands(w), ...aiB.nextCommands(w)];
      step(w, cmds);
      maxMoveA = Math.max(maxMoveA, Math.hypot(a.x - ax, a.z - az));
      maxMoveB = Math.max(maxMoveB, Math.hypot(b.x - bx, b.z - bz));
    }
    // At least one (and typically both) walked significantly around the wall rather than jittering in place (< 2m).
    expect(Math.max(maxMoveA, maxMoveB)).toBeGreaterThan(4.5);
  });

  it('3. two hard allies across the river (~20m away) leave minions to assist an ally in a 1v1', () => {
    const w = setupCleanTamLo(6904);
    const allyFight = w.fighters[0]!;
    const helper1 = w.fighters[1]!;
    const helper2 = w.fighters[2]!;
    const enemy = w.fighters[5]!;
    for (const f of w.fighters) {
      if (![allyFight.id, helper1.id, helper2.id, enemy.id].includes(f.id)) {
        f.hp = 0;
        f.state = 'dead';
        f.respawnTicks = 1e9;
      }
    }
    // Ally is fighting 1v1 across the river at (14, -14); 2 allies are across the river at (-2, 2) (~22.6m away).
    allyFight.x = 14;
    allyFight.z = -14;
    enemy.x = 16;
    enemy.z = -15;
    allyFight.targetId = enemy.id;
    enemy.targetId = allyFight.id;
    helper1.x = -2;
    helper1.z = 2;
    helper2.x = -4;
    helper2.z = 0;
    recomputeTamLoVision(w);

    const ai1 = createAiController('hard', 6904, helper1.id);
    const ai2 = createAiController('hard', 6905, helper2.id);
    const startD1 = Math.hypot(helper1.x - enemy.x, helper1.z - enemy.z);
    const startD2 = Math.hypot(helper2.x - enemy.x, helper2.z - enemy.z);
    let helper1Engaged = false;
    let helper2Engaged = false;
    for (let t = 0; t < 72; t += 1) {
      allyFight.targetId = enemy.id;
      enemy.targetId = allyFight.id;
      const cmds = [...ai1.nextCommands(w), ...ai2.nextCommands(w)];
      if (ai1.getTamLoBrain?.().getHardDebug?.().regime === 'engage') helper1Engaged = true;
      if (ai2.getTamLoBrain?.().getHardDebug?.().regime === 'engage') helper2Engaged = true;
      step(w, cmds);
    }
    const endD1 = Math.hypot(helper1.x - enemy.x, helper1.z - enemy.z);
    const endD2 = Math.hypot(helper2.x - enemy.x, helper2.z - enemy.z);
    expect(helper1Engaged).toBe(true);
    expect(helper2Engaged).toBe(true);
    expect(endD1).toBeLessThan(startD1 - 4);
    expect(endD2).toBeLessThan(startD2 - 4);
  });

  it('4. hard ranged bot does not cancel a non-kep skill past 50% windup just for normal kiting', () => {
    const w = setupCleanTamLo(6906);
    const bot = w.fighters[0]!;
    const enemy = w.fighters[5]!;
    bot.characterId = 'daiPhu';
    enemy.characterId = 'kiemKhach';
    for (const f of w.fighters) {
      if (f.id !== bot.id && f.id !== enemy.id) {
        f.hp = 0;
        f.state = 'dead';
        f.respawnTicks = 1e9;
      }
    }
    // Mid-lane open fight; Dai Phu casts suyNhuoc (non-kep, long CD) and advances past 50% of commitTick.
    bot.x = 0;
    bot.z = 0;
    enemy.x = 5.5;
    enemy.z = 0;
    bot.targetId = enemy.id;
    recomputeTamLoVision(w);
    step(w, [{ actor: bot.id, type: 'skill', skillId: 'suyNhuoc' }]);
    for (let t = 0; t < 10; t += 1) {
      step(w, []);
    }
    expect(bot.cast?.skillId).toBe('suyNhuoc');
    expect(bot.cast?.committed).toBe(false);

    const ai = createAiController('hard', 6906, bot.id);
    const cmds = ai.nextCommands(w);
    // Must not emit a move command that cancels the non-kep skill mid-windup when there is no tower/lethal emergency.
    expect(cmds.some((c) => c.type === 'move')).toBe(false);
  });
});
