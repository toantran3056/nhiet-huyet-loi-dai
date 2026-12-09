import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  compressConfigOverrides,
  compressSnapshot,
  decompressConfigOverrides,
  decompressSnapshot,
  type WireFighterInit,
} from '../../net/protocol';
import { setAutoPotionEnabled } from '../combat';
import {
  TLC_BOT_RESPAWN_HIDDEN_TICKS,
  TLC_EASY_DMG_MULT,
  TLC_EASY_HP_MULT,
  TLC_NORMAL_DMG_MULT,
  TLC_NORMAL_HP_MULT,
  TLC_RALLY_X,
  TLC_RESPAWN_DEAD_TICKS,
  TLC_RESPAWN_HIDDEN_TICKS,
  tlcRespawnHiddenTicks,
} from '../config';
import {
  createTheLucChienWorld,
  createWorld,
  getCharacter,
  hashWorld,
  restoreWorld,
  snapshot,
  snapshotWorld,
  step,
} from '../index';
import { setForcedProcs } from '../procs';
import type { Command, FighterTier, SimEvent, World } from '../types';

function run(w: World, ticks: number, cmdsAt: (t: number) => Command[] = () => []): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < ticks; i += 1) {
    out.push(...step(w, cmdsAt(i)));
  }
  return out;
}

describe('14f: Thế Lực Chiến — sức mạnh theo cấp máy & hồi sinh 12s máy / 8s người', () => {
  beforeAll(() => {
    setAutoPotionEnabled(false);
    setForcedProcs([]);
  });
  afterAll(() => {
    setAutoPotionEnabled(true);
    setForcedProcs(null);
  });

  it('maxHp của Dễ (×0.4) và Thường (×0.5) đúng hệ số trên tất cả 7 nhân vật, Khó/Người ×1, Siêu khó ×1.2; Lôi đài không áp', () => {
    expect(TLC_EASY_HP_MULT).toBe(0.4);
    expect(TLC_NORMAL_HP_MULT).toBe(0.5);

    const charIds = ['thietThuong', 'kiemKhach', 'cungThu', 'ninja', 'quyenSu', 'daoKhach', 'daiPhu'] as const;
    const baseHps = charIds.map((id) => getCharacter(id).maxHp); // [1000, 900, 850, 800, 1100, 1200, 900]

    for (const [tier, mult] of [
      ['easy', 0.4],
      ['normal', 0.5],
      ['hard', 1],
      ['human', 1],
      ['superHard', 1.2],
    ] as const) {
      const wTlc = createWorld({
        seed: 1,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: charIds.map((characterId, idx) => ({
          id: idx,
          teamId: idx % 2 === 0 ? (0 as const) : (1 as const),
          characterId,
          tier,
        })) as never,
      });
      expect(wTlc.fighters.map((f) => f.maxHp)).toEqual(
        baseHps.map((hp) => Math.round(hp * mult)),
      );
      expect(wTlc.fighters.map((f) => f.hp)).toEqual(wTlc.fighters.map((f) => f.maxHp));

      // Lôi đài MUST NOT apply tier HP multipliers even if tier is explicitly set
      const wLoiDai = createWorld({
        seed: 1,
        config: { mode: 'loiDai', countdownTicks: 0 },
        fighters: charIds.map((characterId, idx) => ({
          id: idx,
          teamId: idx % 2 === 0 ? (0 as const) : (1 as const),
          characterId,
          tier,
        })) as never,
      });
      expect(wLoiDai.fighters.map((f) => f.maxHp)).toEqual(baseHps);
    }

    // Also verify buildTheLucChienRoster + createTheLucChienWorld applies tier maxHp properly
    const fullWorld = createTheLucChienWorld({
      seed: 42,
      players: [{ id: 0, teamId: 0, characterId: 'thietThuong', name: 'Player' }],
    });
    for (const f of fullWorld.fighters) {
      const base = getCharacter(f.characterId).maxHp;
      if (f.tier === 'easy') expect(f.maxHp).toBe(Math.round(base * 0.4));
      else if (f.tier === 'normal') expect(f.maxHp).toBe(Math.round(base * 0.5));
      else if (f.tier === 'hard' || f.tier === 'human') expect(f.maxHp).toBe(base);
      else if (f.tier === 'superHard') expect(f.maxHp).toBe(Math.round(base * 1.2));
    }
  });

  it('sát thương gốc gây ra: Dễ ×0.3, Thường ×0.5, Khó/Người ×1, Siêu khó ×1.15; nhân với kẹp & Nộ; Lôi đài không áp', () => {
    expect(TLC_EASY_DMG_MULT).toBe(0.3);
    expect(TLC_NORMAL_DMG_MULT).toBe(0.5);

    const testCastDamage = (
      mode: 'theLucChien' | 'loiDai',
      tier: FighterTier,
      opts?: { kepCount?: number; atkRage?: boolean; defRage?: boolean },
    ): number[] => {
      const w = createWorld({
        seed: 7,
        config: mode === 'theLucChien' ? { mode: 'theLucChien', tlcWaitTicks: 0 } : { mode: 'loiDai', countdownTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier },
          { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', maxHp: 10000, hp: 10000 },
        ],
      });
      if (opts?.kepCount) {
        w.fighters[0]!.kepBank = { targetId: 1, count: opts.kepCount, lastKepTick: 0 };
      }
      if (opts?.atkRage) w.fighters[0]!.rageTicks = 500;
      if (opts?.defRage) w.fighters[1]!.rageTicks = 500;
      const evs = run(w, 80, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : []));
      return evs
        .filter((e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit')
        .map((e) => e.dmg);
    };

    // Base Phong Lôi = [40, 40, 40, 40, 40, 80] (total 280)
    // Easy ×0.3 -> [12, 12, 12, 12, 12, 24] (total 84, -70%)
    expect(testCastDamage('theLucChien', 'easy')).toEqual([12, 12, 12, 12, 12, 24]);
    // Normal ×0.5 -> [20, 20, 20, 20, 20, 40] (total 140, -50%)
    expect(testCastDamage('theLucChien', 'normal')).toEqual([20, 20, 20, 20, 20, 40]);
    // Hard & Human ×1 -> [40, 40, 40, 40, 40, 80]
    expect(testCastDamage('theLucChien', 'hard')).toEqual([40, 40, 40, 40, 40, 80]);
    expect(testCastDamage('theLucChien', 'human')).toEqual([40, 40, 40, 40, 40, 80]);
    // SuperHard ×1.15 -> [46, 46, 46, 46, 46, 92]
    expect(testCastDamage('theLucChien', 'superHard')).toEqual([46, 46, 46, 46, 46, 92]);

    // Stacks with kẹp (count=2 -> ×3) and Nộ (+40% attacker, -30% defender)
    // Easy ×0.3 × 3 (kẹp) -> [36, 36, 36, 36, 36, 72]
    expect(testCastDamage('theLucChien', 'easy', { kepCount: 2 })).toEqual([36, 36, 36, 36, 36, 72]);
    // Normal ×0.5 × 1.4 (Nộ) × 0.7 (def Nộ) = 0.49 -> 40*0.49 = 19.6 -> 20, 80*0.49 = 39.2 -> 39
    expect(testCastDamage('theLucChien', 'normal', { atkRage: true, defRage: true })).toEqual([
      20, 20, 20, 20, 20, 39,
    ]);

    // Lôi đài NEVER applies tier damage multipliers
    expect(testCastDamage('loiDai', 'easy')).toEqual([40, 40, 40, 40, 40, 80]);
    expect(testCastDamage('loiDai', 'normal')).toEqual([40, 40, 40, 40, 40, 80]);
    expect(testCastDamage('loiDai', 'superHard')).toEqual([40, 40, 40, 40, 40, 80]);
  });

  it('hồi sinh máy (mọi cấp): 240 nằm + 480 vô hình (tổng 12s = 720 nhịp); người chơi giữ 240 + 240 (tổng 8s = 480 nhịp)', () => {
    expect(TLC_RESPAWN_DEAD_TICKS).toBe(240);
    expect(TLC_RESPAWN_HIDDEN_TICKS).toBe(240);
    expect(TLC_BOT_RESPAWN_HIDDEN_TICKS).toBe(480);
    expect(tlcRespawnHiddenTicks('human')).toBe(240);
    for (const botTier of ['easy', 'normal', 'hard', 'superHard'] as const) {
      expect(tlcRespawnHiddenTicks(botTier)).toBe(480);
    }

    const tiers: readonly FighterTier[] = ['human', 'easy', 'normal', 'hard', 'superHard'];
    for (const tier of tiers) {
      const expectedHidden = tier === 'human' ? 240 : 480;
      const expectedTotal = 240 + expectedHidden;

      const w = createWorld({
        seed: 19,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: 'human', maxHp: 5000, hp: 5000 },
          { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', tier, hp: 10 },
        ],
      });

      const killEv = run(w, 30, (t) =>
        t === 0
          ? [
              { actor: 0, type: 'target', targetId: 1, autoAttack: false },
              { actor: 0, type: 'skill', skillId: 'normal' },
            ]
          : [],
      );
      const deathEv = killEv.find((e) => e.type === 'death' && e.actor === 1)!;
      expect(deathEv).toBeDefined();
      const tDeath = deathEv.tick;
      expect(w.fighters[1]!.state).toBe('dead');

      // Advance to tDeath + 239 (still dead at death location)
      run(w, tDeath + 240 - w.tick);
      expect(w.fighters[1]!.state).toBe('dead');
      expect(w.fighters[1]!.x).toBe(1.5);

      // Tick tDeath + 240 -> enters respawnHidden at rally point X
      const hiddenEv = step(w, []);
      expect(hiddenEv).toContainEqual({ type: 'respawnHidden', tick: tDeath + 240, actor: 1 });
      expect(w.fighters[1]!.state).toBe('respawnHidden');
      expect(w.fighters[1]!.x).toBe(TLC_RALLY_X);
      expect(w.fighters[1]!.respawnTicks).toBe(expectedHidden);

      // Advance expectedHidden - 1 ticks: MUST still be respawnHidden (for bots, check past 480 total too!)
      run(w, expectedHidden - 1);
      expect(w.fighters[1]!.state).toBe('respawnHidden');
      expect(w.fighters[1]!.respawnTicks).toBe(1);

      // Exact final tick (tDeath + 240 + expectedHidden): respawns at rally X with full HP/MP
      const respEv = step(w, []);
      expect(respEv).toContainEqual({ type: 'respawn', tick: tDeath + expectedTotal, actor: 1 });
      expect(w.fighters[1]!.state).toBe('idle');
      expect(w.fighters[1]!.hp).toBe(w.fighters[1]!.maxHp);
      expect(w.fighters[1]!.mp).toBe(w.fighters[1]!.maxMp);
      expect(w.fighters[1]!.x).toBe(TLC_RALLY_X);
    }
  });

  it('snapshot / hash / wire protocol giữ bit-exact với maxHp theo cấp máy và respawnTicks 720 của máy', () => {
    const w = createTheLucChienWorld({
      seed: 99,
      players: [{ id: 0, teamId: 0, characterId: 'thietThuong', name: 'LocalHero' }],
      config: { tlcWaitTicks: 0 },
    });
    const easyBot = w.fighters.find((f) => f.teamId === 1 && f.tier === 'easy')!;
    const normalBot = w.fighters.find((f) => f.teamId === 1 && f.tier === 'normal')!;
    expect(easyBot.maxHp).toBe(Math.round(getCharacter(easyBot.characterId).maxHp * 0.4));
    expect(normalBot.maxHp).toBe(Math.round(getCharacter(normalBot.characterId).maxHp * 0.5));

    // Kill easyBot -> 720 respawn ticks, advance 245 ticks into respawnHidden
    w.fighters[0]!.x = 0;
    w.fighters[0]!.z = 0;
    easyBot.x = 1.4;
    easyBot.z = 0;
    easyBot.hp = 10;
    run(w, 270, (t) =>
      t === 0
        ? [
            { actor: 0, type: 'target', targetId: easyBot.id, autoAttack: false },
            { actor: 0, type: 'skill', skillId: 'normal' },
          ]
        : [],
    );
    expect(easyBot.state).toBe('respawnHidden');
    expect(easyBot.respawnTicks).toBeGreaterThan(240);

    const snap = snapshotWorld(w);
    const cfgWire = decompressConfigOverrides(JSON.parse(JSON.stringify(compressConfigOverrides(w.config))));
    const wireSnap = JSON.parse(JSON.stringify(compressSnapshot(snap)));
    const wireRoster: WireFighterInit[] = w.fighters.map((f) => ({
      id: f.id,
      teamId: f.teamId,
      name: f.name,
      isBot: f.tier !== 'human',
      characterId: f.characterId,
      tier: f.tier,
    }));
    const restored = restoreWorld(decompressSnapshot(wireSnap, cfgWire, wireRoster));
    expect(hashWorld(restored)).toBe(hashWorld(w));
    expect(snapshot(restored)).toBe(snapshot(w));
  });
});
