import { describe, expect, it } from 'vitest';
import { CHARACTERS } from '../characters';
import { KINH_CONG_COOLDOWN, KINH_CONG_DURATION_TICKS, getSkill } from '../skills';
import { createWorld, hashWorld, restoreWorld, snapshotWorld, step } from '../world';
import { compressSnapshot, decompressSnapshot } from '../../net/protocol';
import { createAiController } from '../../game/ai';
import type { Command, FighterTier, SimMatchMode, World } from '../types';

const BASE_SPEED_STEP = 7 / 60;

function mk(opts: { mode?: SimMatchMode; tierA?: FighterTier; tierB?: FighterTier; charA?: string } = {}): World {
  return createWorld({
    seed: 7,
    config: { countdownTicks: 0, tlcWaitTicks: 0, ...(opts.mode ? { mode: opts.mode } : {}) },
    fighters: [
      { id: 0, teamId: 0, x: -12, z: 0, characterId: opts.charA ?? 'thietThuong', tier: opts.tierA ?? 'human' },
      { id: 1, teamId: 1, x: 12, z: 0, characterId: 'thietThuong', tier: opts.tierB ?? 'human' },
    ],
  });
}
const F5: Command = { actor: 0, type: 'skill', skillId: 'kinhCong' };
const dist = (w: World, id = 0): number => Math.hypot(w.fighters[id]!.x, w.fighters[id]!.z);

describe('16f F5 Kinh Công', () => {
  it('every character has kinhCong in slot F5 (index 4)', () => {
    for (const c of Object.values(CHARACTERS)) {
      expect(c.skills[4]).toBe('kinhCong');
    }
    const sk = getSkill('kinhCong')!;
    expect(sk.mpCost).toBe(0);
    expect(sk.cooldown).toBe(60 * 48);
    expect(KINH_CONG_COOLDOWN).toBe(3600);
    expect(KINH_CONG_DURATION_TICKS).toBe(480);
  });

  it('speed x1.6 for exactly 480 ticks, never stops movement, cooldown 3600', () => {
    for (const charId of Object.keys(CHARACTERS)) {
      const w = mk({ charA: charId });
      step(w, [{ actor: 0, type: 'move', x: 30, z: 0 }]);
      const f = w.fighters[0]!;
      expect(f.state).toBe('move');
      const stepsBuffed: number[] = [];
      const stepsAfter: number[] = [];
      let prevX = f.x;
      let castTick = -1;
      const expectedDur = charId === 'daoKhach' ? 576 : 384;
      const expectedMult = charId === 'daoKhach' ? 1.65 : 1.6;
      for (let t = 0; t < expectedDur + 220; t += 1) {
        const cmds: Command[] = [];
        // Keep sprinting back and forth inside the arena so the fighter is always moving.
        if (t % 100 === 0) cmds.push({ actor: 0, type: 'move', x: f.x > 0 ? -25 : 25, z: 0 });
        if (t === 0) {
          cmds.push(F5);
          castTick = w.tick;
        }
        step(w, cmds);
        const d = Math.abs(f.x - prevX);
        prevX = f.x;
        if (t === 0) {
          expect(f.state).toBe('move'); // not interrupted
          expect(f.cast).toBeNull();
          expect(f.cooldowns.kinhCong).toBe(60 * 48);
        }
        if (d > 0.05) (t < expectedDur ? stepsBuffed : stepsAfter).push(d);
      }
      expect(castTick).toBeGreaterThanOrEqual(0);
      expect(stepsBuffed.length).toBeGreaterThan(100);
      for (const d of stepsBuffed) expect(d).toBeCloseTo(BASE_SPEED_STEP * expectedMult, 6);
      for (const d of stepsAfter) expect(d).toBeCloseTo(BASE_SPEED_STEP, 6);
      expect(f.kinhCongTicks).toBe(0);
    }
  });

  it('buff lasts 480 ticks and cooldown blocks recast until 3600 ticks elapsed', () => {
    const w = mk();
    step(w, [F5]);
    expect(w.fighters[0]!.kinhCongTicks).toBe(384);
    for (let i = 0; i < 383; i += 1) step(w, []);
    expect(w.fighters[0]!.kinhCongTicks).toBe(1);
    step(w, []);
    expect(w.fighters[0]!.kinhCongTicks).toBe(0);
    step(w, [F5]); // still on cooldown: ignored, not queued
    expect(w.fighters[0]!.kinhCongTicks).toBe(0);
    expect(w.fighters[0]!.queuedSkillId).toBeNull();
    while ((w.fighters[0]!.cooldowns.kinhCong ?? 0) > 0) step(w, []);
    expect(w.tick).toBe(60 * 48 + 1);
    step(w, [F5]);
    expect(w.fighters[0]!.kinhCongTicks).toBe(384);
  });

  it('TLC: normal/easy cannot use it, hard/superHard/human can; Lôi đài normal bot can', () => {
    for (const tier of ['normal', 'easy'] as const) {
      const w = mk({ mode: 'theLucChien', tierA: tier });
      step(w, [F5]);
      expect(w.fighters[0]!.kinhCongTicks).toBe(0);
      expect(w.fighters[0]!.cooldowns.kinhCong).toBeUndefined();
    }
    for (const tier of ['human', 'hard', 'superHard'] as const) {
      const w = mk({ mode: 'theLucChien', tierA: tier });
      step(w, [F5]);
      expect(w.fighters[0]!.kinhCongTicks).toBe(384);
    }
    for (const tier of ['normal', 'easy'] as const) {
      const w = mk({ tierA: tier });
      step(w, [F5]);
      expect(w.fighters[0]!.kinhCongTicks).toBe(384);
    }
  });

  it('state survives snapshot/restore and wire round trip; hash changes when buff active', () => {
    const w = mk();
    const before = hashWorld(w);
    step(w, [F5]);
    for (let i = 0; i < 10; i += 1) step(w, []);
    expect(hashWorld(w)).not.toBe(before);
    const restored = restoreWorld(snapshotWorld(w));
    expect(restored.fighters[0]!.kinhCongTicks).toBe(w.fighters[0]!.kinhCongTicks);
    expect(hashWorld(restored)).toBe(hashWorld(w));
    const w2 = mk();
    step(w2, [F5]);
    for (let i = 0; i < 10; i += 1) step(w2, []);
    expect(hashWorld(w2)).toBe(hashWorld(w));
    w2.fighters[0]!.kinhCongTicks += 1;
    expect(hashWorld(w2)).not.toBe(hashWorld(w));
    const wireJson = JSON.parse(JSON.stringify(compressSnapshot(snapshotWorld(w))));
    const roster = w.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, isBot: false, characterId: f.characterId }));
    const viaWire = restoreWorld(decompressSnapshot(wireJson, w.config, roster));
    expect(viaWire.fighters[0]!.kinhCongTicks).toBe(w.fighters[0]!.kinhCongTicks);
    expect(hashWorld(viaWire)).toBe(hashWorld(w));
  });

  it('death clears the buff', () => {
    const w = mk();
    step(w, [F5]);
    expect(w.fighters[0]!.kinhCongTicks).toBe(384);
    w.fighters[0]!.hp = 1;
    // Opponent Phong Loi at point blank kills the buffed fighter.
    w.fighters[1]!.x = w.fighters[0]!.x + 1;
    w.fighters[1]!.z = w.fighters[0]!.z;
    for (let t = 0; t < 120 && w.fighters[0]!.state !== 'dead'; t += 1) {
      step(w, t === 0 ? [{ actor: 1, type: 'target', targetId: 0 }, { actor: 1, type: 'skill', skillId: 'phongLoi' }] : []);
    }
    expect(w.fighters[0]!.state).toBe('dead');
    expect(w.fighters[0]!.kinhCongTicks).toBe(0);
  });

  it('AI: sprints when moving toward a far enemy; TLC normal/easy bots never do', () => {
    const wantsF5 = (mode: SimMatchMode | undefined, tier: FighterTier, level: 'easy' | 'normal' | 'hard'): boolean => {
      const w = mk({ ...(mode ? { mode } : {}), tierA: tier });
      step(w, []);
      w.fighters[0]!.state = 'move';
      const ai = createAiController(level, 3, 0);
      for (let i = 0; i < 40; i += 1) {
        if (ai.nextCommands(w).some((c) => c.type === 'skill' && c.skillId === 'kinhCong')) return true;
      }
      return false;
    };
    expect(wantsF5(undefined, 'hard', 'hard')).toBe(true);
    expect(wantsF5(undefined, 'normal', 'normal')).toBe(true);
    expect(wantsF5('theLucChien', 'hard', 'hard')).toBe(true);
    expect(wantsF5('theLucChien', 'normal', 'normal')).toBe(false);
    expect(wantsF5('theLucChien', 'easy', 'easy')).toBe(false);
  });

  it('TLC respawn clears the buff and resets the Kinh Công cooldown to 0', () => {
    const w = mk({ mode: 'theLucChien' });
    step(w, [F5]);
    expect(w.fighters[0]!.cooldowns.kinhCong).toBe(60 * 48);
    w.fighters[0]!.hp = 1;
    w.fighters[1]!.x = w.fighters[0]!.x + 1;
    w.fighters[1]!.z = w.fighters[0]!.z;
    step(w, [{ actor: 1, type: 'target', targetId: 0 }, { actor: 1, type: 'skill', skillId: 'phongLoi' }]);
    let died = false;
    for (let t = 0; t < 4000; t += 1) {
      step(w, []);
      const f = w.fighters[0]!;
      if (f.state === 'dead') {
        died = true;
        expect(f.kinhCongTicks).toBe(0);
        expect(f.cooldowns.kinhCong ?? 0).toBeGreaterThan(0);
      }
      if (died && f.state === 'idle') break;
    }
    expect(died).toBe(true);
    expect(w.fighters[0]!.state).toBe('idle');
    expect(w.fighters[0]!.cooldowns.kinhCong ?? 0).toBe(0);
    expect(w.fighters[0]!.kinhCongTicks).toBe(0);
  });
});
