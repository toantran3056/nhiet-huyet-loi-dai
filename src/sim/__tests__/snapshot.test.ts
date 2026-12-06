import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setAutoPotionEnabled } from '../combat';
import { setForcedProcs } from '../procs';
import {
  createWorld,
  deterministicAtan2,
  hashWorld,
  restoreWorld,
  snapshot,
  snapshotWorld,
  step,
} from '../index';
import type { Command } from '../types';

describe('Sim snapshotWorld / restoreWorld / hashWorld / deterministicAtan2', () => {
  beforeAll(() => {
    setForcedProcs(null);
    setAutoPotionEnabled(true);
  });
  afterAll(() => {
    setForcedProcs([]);
    setAutoPotionEnabled(false);
  });

  it('deterministicAtan2 matches Math.atan2 within 1e-9 rad across all quadrants', () => {
    const samples: Array<[number, number]> = [
      [0, 0],
      [0, 1],
      [1, 0],
      [0, -1],
      [-1, 0],
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ];
    for (let i = 0; i < 360; i += 1) {
      const a = (i * Math.PI) / 180;
      samples.push([Math.sin(a) * 5.2, Math.cos(a) * 5.2]);
    }
    for (const [y, x] of samples) {
      const got = deterministicAtan2(y, x);
      const ref = Math.atan2(y, x);
      const diff = Math.abs(got - ref);
      expect(diff).toBeLessThan(1e-9);
    }
  });

  it('produces bit-identical per-tick hashes over 600 ticks with kep + procs + potions when restored at tick 300', () => {
    const commandScript = (t: number): Command[] => {
      const cmds: Command[] = [];
      if (t === 0) {
        cmds.push({ actor: 0, type: 'target', targetId: 1, autoAttack: false });
        cmds.push({ actor: 1, type: 'target', targetId: 0, autoAttack: false });
      }
      // Fighter 0 performs kẹp cycles + release with procs enabled
      const phase = t % 60;
      if (phase === 1) {
        cmds.push({ actor: 0, type: 'skill', skillId: 'phongLoi' });
      } else if (phase === 26 && Math.floor(t / 60) % 4 !== 3) {
        cmds.push({ actor: 0, type: 'move', x: -1.5, z: (t % 120 === 26 ? 0.6 : -0.6) });
      }
      if (t % 35 === 10) {
        cmds.push({ actor: 1, type: 'potion', kind: 'hp' });
      }
      if (t % 70 === 20) {
        cmds.push({ actor: 1, type: 'skill', skillId: 'phongLoi' });
      }
      if (t === 295) {
        // Queue skill while casting / on CD to exercise queuedSkillId + rememberedMove
        cmds.push({ actor: 0, type: 'skill', skillId: 'phongLoi' });
        cmds.push({ actor: 1, type: 'move', x: 2.5, z: 1.5 });
      }
      return cmds;
    };

    const world = createWorld({
      seed: 20261205,
      config: { countdownTicks: 0, rounds: 3, roundEndWaitTicks: 5 },
      fighters: [
        { id: 0, teamId: 0, x: -1, z: 0 },
        { id: 1, teamId: 1, x: 1, z: 0 },
      ],
    });

    let snap300 = snapshotWorld(world);
    const originalHashes: number[] = [];
    let procSeen = false;
    let kepSeen = false;

    for (let t = 0; t < 600; t += 1) {
      if (t === 300) {
        snap300 = snapshotWorld(world);
      }
      const events = step(world, commandScript(t));
      for (const ev of events) {
        if (ev.type === 'proc') procSeen = true;
        if (ev.type === 'kep') kepSeen = true;
      }
      if (t >= 300) {
        originalHashes.push(hashWorld(world));
      }
    }

    expect(kepSeen).toBe(true);
    expect(procSeen).toBe(true);
    expect(originalHashes).toHaveLength(300);

    // Restore from tick 300 and replay 300..599 with identical commands
    const restored = restoreWorld(snap300);
    expect(restored.tick).toBe(300);
    expect(restored.fighters[0].hpPotions).toBe(Infinity);
    expect(restored.config.hpPotionsPerRound).toBe(Infinity);
    expect(hashWorld(restored)).not.toBe(hashWorld(world));

    const replayedHashes: number[] = [];
    for (let t = 300; t < 600; t += 1) {
      step(restored, commandScript(t));
      replayedHashes.push(hashWorld(restored));
    }

    expect(replayedHashes).toEqual(originalHashes);
    expect(snapshot(restored)).toBe(snapshot(world));

    // Restoring a second time from snap300 confirms snap300 was never mutated
    const restoredAgain = restoreWorld(snap300);
    expect(restoredAgain.tick).toBe(300);
    for (let t = 300; t < 600; t += 1) {
      step(restoredAgain, commandScript(t));
    }
    expect(hashWorld(restoredAgain)).toBe(hashWorld(world));
  });

  it('produces unsigned 32-bit hashes sensitive to RNG, cooldowns, kẹp banks, and queues', () => {
    const w1 = createWorld({
      seed: 7,
      config: { countdownTicks: 0 },
      fighters: [{ id: 0 }, { id: 1 }],
    });
    const w2 = restoreWorld(snapshotWorld(w1));

    const h1 = hashWorld(w1);
    expect(Number.isInteger(h1)).toBe(true);
    expect(h1).toBeGreaterThanOrEqual(0);
    expect(h1).toBeLessThanOrEqual(0xffffffff);
    expect(hashWorld(w2)).toBe(h1);

    w2.rngState = (w2.rngState + 1) >>> 0;
    expect(hashWorld(w2)).not.toBe(h1);

    const w3 = restoreWorld(snapshotWorld(w1));
    w3.fighters[0].queuedSkillId = 'phongLoi';
    expect(hashWorld(w3)).not.toBe(h1);

    const w4 = restoreWorld(snapshotWorld(w1));
    w4.fighters[0].cooldowns.phongLoi = 12;
    expect(hashWorld(w4)).not.toBe(h1);

    const w5 = restoreWorld(snapshotWorld(w1));
    w5.fighters[0].kepBank = { targetId: 1, count: 2, lastKepTick: 42 };
    expect(hashWorld(w5)).not.toBe(h1);
  });
});
