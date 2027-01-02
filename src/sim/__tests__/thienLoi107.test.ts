import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createWorld, getCharacter, getSkill, hashWorld, recomputeTamLoVision, restoreWorld, snapshotWorld, step, tamLoUltDamage } from '../index';
import { setAutoPotionEnabled } from '../combat';
import { setForcedProcs } from '../procs';
import { THIEN_LOI_CHARGE_TICKS, THIEN_LOI_COOLDOWN, THIEN_LOI_SLOW_TICKS, giaiDocRadiusOf, suyNhuocRadiusOf } from '../skills';
import { decodeFighterItems, encodeFighterItems, tamLoJungleSpeedMult } from '../tamLo/items';
import { tamLoLevelDefenseMult } from '../tamLo/levels';
import { compressSnapshot, decompressSnapshot } from '../../net/protocol';
import type { Command, FighterInit, SimEvent, World } from '../types';

const CAST: Command = { actor: 0, type: 'skill', skillId: 'thienLoi' };

/** Đại Phu (id 0) against `reds` Cung Thủ standing far apart on the other side of the map, all out of sight. */
function mk(reds: number, level: number): World {
  const inits: FighterInit[] = [{ id: 0, teamId: 0, characterId: 'daiPhu', x: -60, z: 60, hp: 6000, maxHp: 6000 }];
  for (let i = 1; i <= reds; i += 1) inits.push({ id: i, teamId: 1, characterId: 'cungThu', x: 60, z: -60 + i * 3, hp: 6000, maxHp: 6000 });
  const w = createWorld({
    seed: 107,
    config: { countdownTicks: 0, mode: 'tamLo', balance: 'v2' },
    fighters: inits as [FighterInit, FighterInit, ...FighterInit[]],
  });
  w.minions.length = 0;
  w.fighters[0]!.level = level;
  recomputeTamLoVision(w);
  return w;
}

function run(w: World, ticks: number, first: Command[] = []): SimEvent[] {
  const out: SimEvent[] = [];
  for (let t = 0; t < ticks; t += 1) out.push(...step(w, t === 0 ? first : []));
  return out;
}
const bolts = (evs: SimEvent[]) => evs.filter((e) => e.type === 'hit' && e.skillId === 'thienLoi') as Extract<SimEvent, { type: 'hit' }>[];

describe('107 Đại Phu', () => {
  beforeEach(() => {
    setForcedProcs([]);
    setAutoPotionEnabled(false);
  });
  afterAll(() => {
    setForcedProcs(null);
    setAutoPotionEnabled(true);
  });

  it('F1 / F2 / F3 reach 7m in every mode, F3 waits 20s; F4 exists only in Tam Lộ', () => {
    for (const mode of ['tamLo', 'theLucChien', 'loiDai'] as const) {
      expect(getCharacter('daiPhu', 'v2', mode).attackRange).toBe(7);
      expect(getSkill('thanChuong', mode)!.range).toBe(7);
      expect(suyNhuocRadiusOf(mode)).toBe(7);
      expect(giaiDocRadiusOf(mode)).toBe(7);
      expect(getSkill('giaiDoc', mode)!.range).toBe(7);
      expect(getSkill('giaiDoc', mode)!.cooldown).toBe(mode === 'tamLo' ? 20 * 48 : 20 * 60);
      expect(getCharacter('daiPhu', 'v2', mode).skills.includes('thienLoi')).toBe(mode === 'tamLo');
    }
  });

  it('is locked below level 5', () => {
    const w = mk(3, 4);
    expect(run(w, 400, [CAST]).some((e) => e.type === 'thienLoiStart')).toBe(false);
    expect(w.fighters[0]!.cooldowns.thienLoi ?? 0).toBe(0);
  });

  it.each([
    [5, 5, 420],
    [3, 5, 700],
    [1, 5, 1000],
    [5, 18, 800],
    [4, 18, 1000],
    [2, 18, 1000],
  ])('%i living enemies at level %i take %i each, wherever they are', (reds, level, each) => {
    const w = mk(reds, level);
    const evs = run(w, THIEN_LOI_CHARGE_TICKS + 4, [CAST]);
    const hits = bolts(evs);
    expect(hits.map((h) => h.targetId)).toEqual(Array.from({ length: reds }, (_, i) => i + 1));
    for (const h of hits) expect(h.dmg).toBe(Math.round(each * tamLoLevelDefenseMult(1)));
    expect(evs.filter((e) => e.type === 'thienLoiStrike')).toHaveLength(reds);
  });

  it('the total climbs evenly from 2100 at level 5 to 4000 at level 18', () => {
    expect(tamLoUltDamage(2100, 4000, 5)).toBe(2100);
    expect(tamLoUltDamage(2100, 4000, 18)).toBe(4000);
    expect(tamLoUltDamage(2100, 4000, 12)).toBe(Math.round(2100 + (1900 * 7) / 13));
  });

  it('dead enemies take no share; the hit lands only after 3s of charging', () => {
    const w = mk(3, 5);
    w.fighters[3]!.hp = 0;
    w.fighters[3]!.state = 'dead';
    w.fighters[3]!.respawnTicks = 9999;
    expect(bolts(run(w, THIEN_LOI_CHARGE_TICKS - 2, [CAST]))).toHaveLength(0);
    const hits = bolts(run(w, 8));
    expect(hits.map((h) => h.targetId)).toEqual([1, 2]);
    expect(hits[0]!.dmg).toBe(1000); // 2100 / 2 = 1050, capped
  });

  it('moving does not stop the charge, dying does', () => {
    const a = mk(2, 5);
    run(a, 10, [CAST]);
    const evs = run(a, THIEN_LOI_CHARGE_TICKS, [{ actor: 0, type: 'move', x: -50, z: 50 }]);
    expect(bolts(evs)).toHaveLength(2);
    const b = mk(2, 5);
    run(b, 20, [CAST]);
    b.fighters[0]!.hp = 0;
    b.fighters[0]!.state = 'dead';
    b.fighters[0]!.cast = null;
    b.fighters[0]!.respawnTicks = 9999;
    expect(bolts(run(b, THIEN_LOI_CHARGE_TICKS + 10))).toHaveLength(0);
  });

  it('slows the struck heroes by 15% for 3s', () => {
    const w = mk(2, 5);
    const v = w.fighters[1]!;
    expect(tamLoJungleSpeedMult(v)).toBe(1);
    run(w, THIEN_LOI_CHARGE_TICKS + 4, [CAST]);
    expect(v.inv.shockTicks).toBeGreaterThan(THIEN_LOI_SLOW_TICKS - 6);
    expect(tamLoJungleSpeedMult(v)).toBeCloseTo(0.85, 6);
    run(w, THIEN_LOI_SLOW_TICKS);
    expect(v.inv.shockTicks).toBe(0);
    expect(tamLoJungleSpeedMult(v)).toBe(1);
  });

  it('pressing it on cooldown does nothing (never waits minutes in the queue)', () => {
    const w = mk(2, 5);
    run(w, THIEN_LOI_CHARGE_TICKS + 40, [CAST]);
    expect(w.fighters[0]!.cooldowns.thienLoi).toBeGreaterThan(150 * 48 - 400);
    run(w, 3, [CAST]);
    expect(w.fighters[0]!.queuedSkillId).toBeNull();
    expect(w.fighters[0]!.cast).toBeNull();
  });

  it('survives snapshot, network snapshot and item encoding; nothing is added while no one is slowed', () => {
    const w = mk(3, 9);
    const plain = encodeFighterItems(w.fighters[1]!.inv).length;
    run(w, THIEN_LOI_CHARGE_TICKS + 10, [CAST]);
    const inv = w.fighters[1]!.inv;
    expect(inv.shockTicks).toBeGreaterThan(0);
    expect(encodeFighterItems(inv)).toHaveLength(plain + 1);
    expect(decodeFighterItems(encodeFighterItems(inv), true).shockTicks).toBe(inv.shockTicks);
    const local = restoreWorld(snapshotWorld(w));
    const roster = w.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, isBot: false, characterId: f.characterId }));
    const wire = JSON.parse(JSON.stringify(compressSnapshot(snapshotWorld(w), roster)));
    const net = restoreWorld(decompressSnapshot(wire, w.config, roster));
    expect(hashWorld(local)).toBe(hashWorld(w));
    expect(hashWorld(net)).toBe(hashWorld(w));
    for (const x of [w, local, net]) run(x, 120);
    expect(hashWorld(local)).toBe(hashWorld(w));
    expect(hashWorld(net)).toBe(hashWorld(w));
  });
});
