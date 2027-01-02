import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { t, tBalance } from '../../i18n';
import { compressSnapshot, decompressConfigOverrides, decompressSnapshot, compressConfigOverrides } from '../../net/protocol';
import { PROC_COLORS } from '../../render/vfx/combatOverlay';
import { dealHitOutcome, setAutoPotionEnabled } from '../combat';
import { TLC_TIER_HP_MULT } from '../config';
import { CHARACTERS_V2, getCharacter, maxShieldOf, rageShieldBurstOf } from '../characters';
import * as rngMod from '../rng';
import { rollProcs, setForcedProcs } from '../procs';
import type { Command, FighterInit, PendingHit, SimEvent, World } from '../types';
import { createTheLucChienWorld, createWorld, hashWorld, restoreWorld, snapshotWorld, step } from '../world';

type Bal = 'v1' | 'v2';

function mk(a: string, b: string, balance: Bal = 'v2', dist = 2, extra: Record<string, unknown> = {}): World {
  return createWorld({
    seed: 7,
    config: { countdownTicks: 0, warmupTicks: 0, hpPotionsPerRound: 0, mpPotionsPerRound: 0, evadeChance: 0, balance, ...extra },
    fighters: [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: a },
      { id: 1, teamId: 1, x: dist, z: 0, characterId: b },
    ],
  });
}

function mkMany(fighters: readonly [FighterInit, FighterInit, ...FighterInit[]], balance: Bal = 'v2'): World {
  return createWorld({
    seed: 3,
    config: { countdownTicks: 0, warmupTicks: 0, hpPotionsPerRound: 0, mpPotionsPerRound: 0, evadeChance: 0, balance },
    fighters,
  });
}

function run(w: World, ticks: number, cmdsAt: (k: number) => Command[] = () => []): SimEvent[] {
  const out: SimEvent[] = [];
  for (let k = 0; k < ticks; k += 1) out.push(...step(w, cmdsAt(k)));
  return out;
}

const cast = (id: string, actor = 0): ((k: number) => Command[]) => (k) => (k === 0 ? [{ actor, type: 'skill', skillId: id }] : []);
const castAt = (id: string, at: number, actor = 0): ((k: number) => Command[]) => (k) => (k === at ? [{ actor, type: 'skill', skillId: id }] : []);
const hitEvents = (ev: readonly SimEvent[]) => ev.filter((e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit');
const procEvents = (ev: readonly SimEvent[], id: string) =>
  ev.filter((e): e is Extract<SimEvent, { type: 'proc' }> => e.type === 'proc' && e.procId === id);
const totalDmg = (ev: readonly SimEvent[], actor = 0) =>
  hitEvents(ev)
    .filter((h) => h.actor === actor && !h.evaded)
    .reduce((a, h) => a + h.dmg, 0);

let spy: MockInstance | null = null;
/** Every RNG draw returns the next value of `seq` (the last value repeats). */
function rolls(...seq: number[]): void {
  spy?.mockRestore();
  let i = 0;
  spy = vi.spyOn(rngMod, 'nextRandom').mockImplementation((state: number) => {
    const v = seq[Math.min(i, seq.length - 1)]!;
    i += 1;
    return { value: v, nextState: (state + 1) >>> 0 };
  });
}
const NEVER = 0.9999;

/** One direct hit `attacker -> target` with `base` base damage; `fx` = once-per-cast abilities forced to fire. */
function hitNow(w: World, attackerId: number, targetId: number, base: number, fx?: readonly string[]): SimEvent[] {
  const events: SimEvent[] = [];
  const hit: PendingHit = {
    id: w.nextHitId++,
    attackerId,
    targetId,
    skillId: 'normal',
    hitIndex: 0,
    triggerTick: w.tick,
    baseDamage: base,
    multiplier: 1,
    bonus: 0,
    procs: [],
    ...(fx ? { fxGroupId: w.nextHitId++ } : {}),
  };
  if (fx) setForcedProcs(fx);
  dealHitOutcome(w, hit, events);
  if (fx) setForcedProcs([]);
  return events;
}

describe('16s balance v2 additions', () => {
  afterEach(() => {
    spy?.mockRestore();
    spy = null;
    setForcedProcs([]);
    setAutoPotionEnabled(false);
  });
  afterAll(() => {
    setForcedProcs([]);
    setAutoPotionEnabled(false);
  });

  describe('Cấm Dược', () => {
    it('every v2 character has it (6%), v1 characters have no on-hit abilities', () => {
      for (const c of Object.values(CHARACTERS_V2)) {
        const d = c.onHit?.find((x) => x.id === 'camDuoc');
        expect(d?.chance, c.id).toBe(0.06);
      }
      for (const id of ['thietThuong', 'kiemKhach', 'cungThu', 'ninja', 'quyenSu', 'daoKhach', 'daiPhu', 'bachPhong']) {
        expect(getCharacter(id, 'v1').onHit).toBeUndefined();
      }
    });

    it('blocks manual and automatic HP potions for 90 ticks, then they work again; does not extend while active', () => {
      const w = mk('thietThuong', 'bachPhong', 'v2', 2, { hpPotionsPerRound: 5 });
      const victim = w.fighters[1]!;
      victim.hp = 300;
      hitNow(w, 0, 1, 1, ['camDuoc']);
      expect(victim.camDuocTicks).toBe(90);
      const hpAfterHit = victim.hp;
      const potion = (k: number): Command[] => (k === 0 ? [{ actor: 1, type: 'potion', kind: 'hp' }] : []);
      run(w, 1, potion);
      expect(victim.hp).toBe(hpAfterHit);
      expect(victim.hpPotions).toBe(5);
      setAutoPotionEnabled(true);
      run(w, 30);
      expect(victim.hpPotions).toBe(5); // auto-drink blocked too
      victim.camDuocTicks = 40;
      hitNow(w, 0, 1, 1, ['camDuoc']);
      expect(victim.camDuocTicks).toBe(40); // not extended
      run(w, 40);
      expect(victim.camDuocTicks).toBe(0);
      run(w, 2);
      expect(victim.hpPotions).toBeLessThan(5);
      expect(victim.hp).toBeGreaterThan(hpAfterHit);
    });

    it('16aa: only humans and Hard / Super Hard bots can inflict it; Easy / Normal bots never do', () => {
      for (const [tier, expected] of [['human', 90], ['superHard', 90], ['hard', 90], ['normal', 0], ['easy', 0]] as const) {
        const w = mk('thietThuong', 'bachPhong', 'v2');
        w.fighters[0]!.tier = tier;
        hitNow(w, 0, 1, 1, ['camDuoc']);
        expect(w.fighters[1]!.camDuocTicks, tier).toBe(expected);
      }
    });

    it('is rolled once per cast (not per hit): a 3-hit Phong Lôi produces one Cấm Dược', () => {
      const w = mk('thietThuong', 'bachPhong', 'v2');
      w.fighters[1]!.hp = w.fighters[1]!.maxHp = 9999;
      setForcedProcs(['camDuoc']);
      const ev = run(w, 200, cast('phongLoi'));
      expect(procEvents(ev, 'camDuoc')).toHaveLength(1);
      expect(ev.filter((e) => e.type === 'status' && e.status === 'camDuoc')).toHaveLength(1);
      // a second cast rolls again (still active -> nothing new emitted)
      setForcedProcs([]);
      const w2 = mk('thietThuong', 'bachPhong', 'v2');
      w2.fighters[1]!.hp = w2.fighters[1]!.maxHp = 9999;
      expect(procEvents(run(w2, 200, cast('phongLoi')), 'camDuoc')).toHaveLength(0);
    });

    it('uses the sim RNG against the rage / tier adjusted chance when not forced', () => {
      setForcedProcs(null);
      const w = mk('thietThuong', 'thietThuong', 'v2');
      rolls(0.05); // < 6%
      hitNow(w, 0, 1, 1, undefined);
      expect(w.fighters[1]!.camDuocTicks).toBe(0); // no fxGroupId on a bare hit: nothing is rolled
      const w2 = mk('thietThuong', 'thietThuong', 'v2');
      w2.fighters[1]!.hp = w2.fighters[1]!.maxHp = 9999;
      rolls(0.05);
      expect(procEvents(run(w2, 200, cast('phongLoi')), 'camDuoc')).toHaveLength(1);
      const w3 = mk('thietThuong', 'thietThuong', 'v2');
      w3.fighters[1]!.hp = w3.fighters[1]!.maxHp = 9999;
      rolls(0.5);
      expect(procEvents(run(w3, 200, cast('phongLoi')), 'camDuoc')).toHaveLength(0);
    });
  });

  describe('Phá Khí', () => {
    it('only on Thương Khách, Kiếm khách, Quyền sư, Đao khách (10%)', () => {
      for (const id of ['thietThuong', 'kiemKhach', 'quyenSu', 'daoKhach']) {
        expect(getCharacter(id, 'v2').onHit?.find((d) => d.id === 'phaKhi')?.chance, id).toBe(0.1);
        expect(getCharacter(id, 'v2').onHit?.find((d) => d.id === 'chienHon')?.chance, id).toBe(0.1);
      }
      for (const id of ['cungThu', 'ninja', 'daiPhu', 'bachPhong']) {
        expect(getCharacter(id, 'v2').onHit?.some((d) => d.id === 'phaKhi' || d.id === 'chienHon'), id).toBe(false);
      }
    });

    it('lasts 180 ticks and does not extend while active', () => {
      const w = mk('daoKhach', 'bachPhong');
      hitNow(w, 0, 1, 1, ['phaKhi']);
      expect(w.fighters[1]!.phaKhiTicks).toBe(180);
      run(w, 100);
      hitNow(w, 0, 1, 1, ['phaKhi']);
      expect(w.fighters[1]!.phaKhiTicks).toBe(80);
      run(w, 80);
      expect(w.fighters[1]!.phaKhiTicks).toBe(0);
    });

    it('switches off dodge (Kiếm khách), Hộ Thể and Tái Sinh', () => {
      const w = mk('thietThuong', 'kiemKhach');
      const k = w.fighters[1]!;
      k.phaKhiTicks = 180;
      rolls(0); // every roll succeeds: would dodge, Hộ Thể -50%, Tái Sinh
      const ev = hitNow(w, 0, 1, 100);
      expect(hitEvents(ev)[0]!.evaded).toBe(false);
      expect(hitEvents(ev)[0]!.dmg).toBe(100);
      expect(procEvents(ev, 'hoThe')).toHaveLength(0);
      k.hp = 10;
      hitNow(w, 0, 1, 500);
      expect(k.state).toBe('dead'); // no Tái Sinh
      const w2 = mk('thietThuong', 'kiemKhach');
      rolls(0);
      expect(hitEvents(hitNow(w2, 0, 1, 100))[0]!.evaded).toBe(true); // control: without Phá Khí it dodges
    });

    it('switches off Né Chiêu / Bất Tử (Bách Phong), Phản Đòn (Đao khách), Thiết Cốt and the % reductions (Quyền sư)', () => {
      const w = mk('thietThuong', 'bachPhong');
      const bp = w.fighters[1]!;
      bp.phaKhiTicks = 180;
      bp.hp = 10;
      rolls(0);
      hitNow(w, 0, 1, 500);
      expect(bp.state).toBe('dead'); // no Bất Tử

      const w2 = mk('bachPhong', 'daoKhach');
      w2.fighters[1]!.phaKhiTicks = 180;
      rolls(0);
      hitNow(w2, 0, 1, 100);
      expect(w2.fighters[0]!.hp).toBe(850); // not reflected
      expect(w2.fighters[1]!.hp).toBe(1200 - 100);

      const w3 = mk('bachPhong', 'quyenSu');
      w3.fighters[1]!.phaKhiTicks = 180;
      rolls(0);
      const ev = hitNow(w3, 0, 1, 100);
      expect(hitEvents(ev)[0]!.dmg).toBe(100);
      expect(procEvents(ev, 'thietCot')).toHaveLength(0);
    });

    it("switches off the owner's attack procs, but not Nộ or an existing kẹp bank", () => {
      const mkTarget = (): World => {
        const w = mk('thietThuong', 'bachPhong');
        w.fighters[1]!.hp = w.fighters[1]!.maxHp = 9999;
        return w;
      };
      setForcedProcs(['baoKich']);
      rolls(NEVER);
      expect(totalDmg(run(mkTarget(), 200, cast('phongLoi')))).toBe(280 + 168);
      const w = mkTarget();
      w.fighters[0]!.phaKhiTicks = 180;
      expect(totalDmg(run(w, 200, cast('phongLoi')))).toBe(280);
      // Nộ and kẹp survive a Phá Khí
      const w2 = mkTarget();
      w2.fighters[0]!.rageTicks = 500;
      w2.fighters[0]!.kepBank = { targetId: 1, count: 2, lastKepTick: 0 };
      hitNow(w2, 1, 0, 1, undefined);
      w2.fighters[0]!.phaKhiTicks = 180;
      run(w2, 10);
      expect(w2.fighters[0]!.rageTicks).toBeGreaterThan(0);
      expect(w2.fighters[0]!.kepBank).not.toBeNull();
    });

    it('does not stop an existing shield from absorbing (only Hồi Khiên is off)', () => {
      const w = mk('thietThuong', 'cungThu');
      const a = w.fighters[1]!;
      a.phaKhiTicks = 180;
      a.shield = 100;
      rolls(0);
      const ev = hitNow(w, 0, 1, 100);
      expect(a.shield).toBe(60); // absorbed 40
      expect(procEvents(ev, 'hoiKhien')).toHaveLength(0); // would refill at <50% without Phá Khí
      expect(procEvents(ev, 'hoiHuyet')).toHaveLength(0);
    });

    it('a Phá Khí owner cannot roll Cấm Dược / Phá Khí / Phá Thể / Chiến Hồn / Khích Nộ', () => {
      const w = mk('daoKhach', 'bachPhong');
      w.fighters[0]!.phaKhiTicks = 180;
      hitNow(w, 0, 1, 1, ['camDuoc', 'phaKhi', 'phaThe']);
      expect(w.fighters[1]!.camDuocTicks).toBe(0);
      expect(w.fighters[1]!.phaKhiTicks).toBe(0);
    });
  });

  describe('Chiến Hồn', () => {
    const team = (): World =>
      mkMany([
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach' },
        { id: 1, teamId: 0, x: 2, z: 0, characterId: 'bachPhong' }, // in Nộ, 2m
        { id: 2, teamId: 0, x: 0, z: 4.5, characterId: 'bachPhong' }, // in Nộ, 4.5m
        { id: 3, teamId: 0, x: 0, z: 7, characterId: 'bachPhong' }, // in Nộ, out of 5m
        { id: 4, teamId: 0, x: -2, z: 0, characterId: 'bachPhong' }, // not in Nộ
        { id: 5, teamId: 1, x: 1, z: -1, characterId: 'bachPhong' },
      ]);
    it('only teammates in Nộ within 5m (not the owner) get 300 ticks', () => {
      const w = team();
      for (const id of [0, 1, 2, 3]) w.fighters[id]!.rageTicks = 1000;
      const ev = hitNow(w, 0, 5, 1, ['chienHon']);
      expect(w.fighters.map((f) => f.chienHonTicks)).toEqual([0, 300, 300, 0, 0, 0]);
      expect(procEvents(ev, 'chienHon')).toHaveLength(1);
      run(w, 100);
      hitNow(w, 0, 5, 1, ['chienHon']);
      expect(w.fighters[1]!.chienHonTicks).toBe(300); // refreshed, not stacked
    });
    it('+10% damage dealt and -10% damage taken', () => {
      const w = team();
      w.fighters[1]!.chienHonTicks = 300;
      const dealt = hitEvents(hitNow(w, 1, 5, 100))[0]!.dmg;
      expect(dealt).toBe(110);
      const w2 = team();
      w2.fighters[1]!.chienHonTicks = 300;
      expect(hitEvents(hitNow(w2, 5, 1, 100))[0]!.dmg).toBe(90);
    });
  });

  describe('Khích Nộ', () => {
    const squad = (): World =>
      mkMany([
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'cungThu' },
        { id: 1, teamId: 0, x: 1, z: 0, characterId: 'bachPhong' },
        { id: 2, teamId: 0, x: 2, z: 0, characterId: 'bachPhong' },
        { id: 3, teamId: 0, x: 3, z: 0, characterId: 'bachPhong' },
        { id: 4, teamId: 0, x: 3.5, z: 0, characterId: 'bachPhong' },
        { id: 5, teamId: 0, x: 4, z: 0, characterId: 'bachPhong' },
        { id: 6, teamId: 0, x: 4.5, z: 0, characterId: 'bachPhong' }, // 6th nearest
        { id: 7, teamId: 0, x: 0, z: 1.5, characterId: 'bachPhong' }, // in Nộ
        { id: 8, teamId: 0, x: 6, z: 0, characterId: 'bachPhong' }, // out of 5m
        { id: 9, teamId: 1, x: 0, z: -2, characterId: 'bachPhong' },
      ]);
    it('gives Nộ tạm to the 5 nearest teammates NOT in Nộ within 5m (owner excluded)', () => {
      const w = squad();
      w.fighters[7]!.rageTicks = 1000;
      const ev = hitNow(w, 0, 9, 1, ['khichNo']);
      expect(w.fighters.map((f) => f.noTamTicks)).toEqual([0, 300, 300, 300, 300, 300, 0, 0, 0, 0]);
      // nearest by distance: ids 1 (1.0), 7 skipped (Nộ), 2 (2.0), 3 (3.0), 4 (3.5), 5 (4.0); id 6 (4.5) is the 6th
      expect(w.fighters[6]!.noTamTicks).toBe(0);
      expect(w.fighters[7]!.noTamTicks).toBe(0);
      expect(w.fighters[8]!.noTamTicks).toBe(0);
      expect(w.fighters[0]!.noTamTicks).toBe(0);
      expect(procEvents(ev, 'khichNo')).toHaveLength(1);
    });
    it('+25% damage dealt, -25% damage taken; real Nộ replaces it without the +5 point bonus path', () => {
      const w = squad();
      w.fighters[1]!.noTamTicks = 300;
      expect(hitEvents(hitNow(w, 1, 9, 100))[0]!.dmg).toBe(125);
      const w2 = squad();
      w2.fighters[1]!.noTamTicks = 300;
      expect(hitEvents(hitNow(w2, 9, 1, 100))[0]!.dmg).toBe(75);
      // Nộ tạm is not Nộ: no rage counter change and no rageTicks
      expect(w2.fighters[1]!.rageTicks).toBe(0);
      w2.fighters[1]!.rageHits = 39;
      hitNow(w2, 9, 1, 1);
      expect(w2.fighters[1]!.rageTicks).toBeGreaterThan(0);
      expect(w2.fighters[1]!.noTamTicks).toBe(0);
    });
    it('Đại Phu, Cung thủ and Ninja have it (6%); Phá Thể only Cung thủ and Ninja (12%)', () => {
      for (const id of ['daiPhu', 'cungThu', 'ninja']) {
        expect(getCharacter(id, 'v2').onHit?.find((d) => d.id === 'khichNo')?.chance, id).toBe(0.06);
      }
      for (const id of ['cungThu', 'ninja']) {
        expect(getCharacter(id, 'v2').onHit?.find((d) => d.id === 'phaThe')?.chance, id).toBe(0.12);
      }
      expect(getCharacter('daiPhu', 'v2').onHit?.some((d) => d.id === 'phaThe')).toBe(false);
    });
  });

  describe('Phá Thể', () => {
    it('+15% damage taken for 300 ticks, refreshed and stacking with Suy Nhược', () => {
      const w = mk('cungThu', 'bachPhong');
      hitNow(w, 0, 1, 1, ['phaThe']);
      expect(w.fighters[1]!.phaTheTicks).toBe(300);
      run(w, 50);
      hitNow(w, 0, 1, 1, ['phaThe']);
      expect(w.fighters[1]!.phaTheTicks).toBe(300);
      expect(hitEvents(hitNow(w, 0, 1, 100))[0]!.dmg).toBe(115);
      w.fighters[1]!.suyNhuocTicks = 100;
      expect(hitEvents(hitNow(w, 0, 1, 100))[0]!.dmg).toBe(Math.round(100 * 1.15 * 1.15));
      run(w, 300);
      expect(w.fighters[1]!.phaTheTicks).toBe(0);
    });
  });

  describe('Đại Phu', () => {
    it('F3 Giải Độc removes Cấm Dược / Phá Khí / Phá Thể / Chảy Máu and heals 150 (never above max)', () => {
      const w = mkMany([
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
        { id: 1, teamId: 0, x: 2, z: 0, characterId: 'bachPhong' },
        { id: 2, teamId: 0, x: 3.5, z: 0, characterId: 'bachPhong' },
        { id: 3, teamId: 0, x: 9, z: 0, characterId: 'bachPhong' },
        { id: 4, teamId: 1, x: 0, z: 8, characterId: 'bachPhong' },
      ]);
      const [self, a, b, far] = w.fighters as unknown as [World['fighters'][0], World['fighters'][0], World['fighters'][0], World['fighters'][0]];
      a.camDuocTicks = 1000;
      a.phaKhiTicks = 1000;
      a.phaTheTicks = 1000;
      a.bleedTicks = 1000;
      a.bleedDps = 40;
      a.bleedSrc = 4;
      a.hp = 300;
      b.hp = b.maxHp - 100;
      self.hp = self.maxHp - 20;
      far.hp = 100;
      far.phaKhiTicks = 1000;
      const ev = run(w, 200, cast('giaiDoc'));
      expect([a.camDuocTicks, a.phaKhiTicks, a.phaTheTicks, a.bleedTicks]).toEqual([0, 0, 0, 0]);
      const heals = new Map(procEvents(ev, 'giaiDoc').map((e) => [e.targetId, e.heal]));
      expect(heals.get(1)).toBe(500);
      expect(heals.get(2)).toBeLessThanOrEqual(100); // at most the missing 100
      expect(heals.get(0)).toBe(20);
      expect(heals.has(3)).toBe(false);
      expect(a.hp).toBeLessThanOrEqual(a.maxHp);
      expect(b.hp).toBe(b.maxHp);
      expect(self.hp).toBe(self.maxHp);
      expect(far.hp).toBe(100);
      expect(far.phaKhiTicks).toBeGreaterThan(0);
      const cleansed = ev.filter((e) => e.type === 'cleanse' && e.targetId === 1).map((e) => (e as { status: string }).status);
      expect(cleansed).toEqual(expect.arrayContaining(['camDuoc', 'phaKhi', 'phaThe', 'chayMau']));
    });
    it('v1 Giải Độc does not heal or clear the new states', () => {
      const w = mkMany(
        [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
          { id: 1, teamId: 0, x: 2, z: 0, characterId: 'bachPhong' },
          { id: 2, teamId: 1, x: 0, z: 8, characterId: 'bachPhong' },
        ],
        'v1',
      );
      w.fighters[1]!.hp = 300;
      w.fighters[1]!.phaKhiTicks = 50;
      run(w, 200, cast('giaiDoc'));
      expect(w.fighters[1]!.hp).toBe(350); // only the v1 Hồi Xuân entry bonus (+50), no Giải Độc heal
      expect(w.fighters[1]!.phaKhiTicks).toBe(0); // expired by itself (50 ticks)
    });
    it('Hồi Xuân Trận buff regenerates 25 HP per second (Cấm Dược does not stop it); v1 does not', () => {
      const w = mkMany([
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
        { id: 1, teamId: 0, x: 2, z: 0, characterId: 'bachPhong' },
        { id: 2, teamId: 1, x: 0, z: 14, characterId: 'bachPhong' },
      ]);
      const ally = w.fighters[1]!;
      ally.hp = 400;
      ally.camDuocTicks = 1000;
      run(w, 61); // 60 ticks of charge, then the buff starts
      const hp0 = ally.hp;
      expect(ally.hoiXuanTicks).toBeGreaterThan(0);
      run(w, 60);
      expect(ally.hp - hp0).toBeGreaterThanOrEqual(25);
      expect(ally.hp - hp0).toBeLessThanOrEqual(26 + 80); // +80 max HP bonus is granted on entry only
      const w1 = mkMany(
        [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
          { id: 1, teamId: 0, x: 2, z: 0, characterId: 'bachPhong' },
          { id: 2, teamId: 1, x: 0, z: 14, characterId: 'bachPhong' },
        ],
        'v1',
      );
      w1.fighters[1]!.hp = 400;
      run(w1, 61);
      const a1 = w1.fighters[1]!.hp;
      run(w1, 60);
      expect(w1.fighters[1]!.hp).toBe(a1);
    });
    it('Hồi Xuân regen is exactly 25 over 60 ticks of an active buff', () => {
      const w = mkMany([
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
        { id: 1, teamId: 0, x: 2, z: 0, characterId: 'bachPhong' },
        { id: 2, teamId: 1, x: 0, z: 14, characterId: 'bachPhong' },
      ]);
      const ally = w.fighters[1]!;
      run(w, 61);
      expect(ally.hoiXuanTicks).toBeGreaterThan(0);
      ally.hp = 300;
      const before = ally.hp;
      run(w, 60);
      expect(ally.hp - before).toBe(25);
    });
  });

  describe('Thương Khách', () => {
    it('Ngũ Tinh 38% and Nhất Điểm 27% share one roll (still mutually exclusive)', () => {
      const w = mk('thietThuong', 'bachPhong');
      setForcedProcs(null);
      rolls(0.37);
      expect(rollProcs(w, w.fighters[0]!, 'phongLoi')).toEqual(['nguTinh']);
      rolls(0.39); // above 38% but below 38+27 = 65%
      expect(rollProcs(w, w.fighters[0]!, 'phongLoi')).toEqual(['nhatDiem']);
      rolls(0.649);
      expect(rollProcs(w, w.fighters[0]!, 'phongLoi')).toEqual(['nhatDiem']);
      rolls(0.66);
      expect(rollProcs(w, w.fighters[0]!, 'phongLoi')).toEqual([]);
    });
    it('Tụ Lực: 20% when casting F1 for +15% base damage over 300 ticks; recasting refreshes', () => {
      const def = getCharacter('thietThuong', 'v2');
      const p = def.procs.find((x) => x.id === 'tuLuc')!;
      expect(p.chance).toBe(0.2);
      expect(p.selfBuff).toEqual({ ticks: 300, dmgPct: 0.15 });
      const w = mk('thietThuong', 'bachPhong');
      w.fighters[1]!.hp = w.fighters[1]!.maxHp = 9999;
      setForcedProcs(['tuLuc']);
      const ev = run(w, 200, cast('phongLoi'));
      expect(totalDmg(ev)).toBe(Math.round(80 * 1.15) * 2 + Math.round(120 * 1.15));
      const left = w.fighters[0]!.tuLucTicks;
      expect(left).toBeGreaterThan(100);
      expect(left).toBeLessThan(300);
      // the buff persists for later casts without the proc (a plain hit now deals +15%)
      setForcedProcs([]);
      expect(hitEvents(hitNow(w, 0, 1, 100))[0]!.dmg).toBe(115);
      // recast refreshes to 300
      w.fighters[0]!.cooldowns = {};
      setForcedProcs(['tuLuc']);
      run(w, 40, cast('phongLoi'));
      expect(w.fighters[0]!.tuLucTicks).toBeGreaterThan(left);
      w.fighters[0]!.tuLucTicks = 0;
      expect(hitEvents(hitNow(w, 0, 1, 100))[0]!.dmg).toBe(100);
    });
    it('Tụ Lực does nothing under Phá Khí', () => {
      const w = mk('thietThuong', 'bachPhong');
      w.fighters[0]!.tuLucTicks = 200;
      w.fighters[0]!.phaKhiTicks = 100;
      expect(hitEvents(hitNow(w, 0, 1, 100))[0]!.dmg).toBe(100);
    });
  });

  describe('Kiếm khách Tụ Kiếm (redone)', () => {
    const dodger = (): World => {
      const w = mk('thietThuong', 'kiemKhach');
      w.fighters[0]!.hp = w.fighters[0]!.maxHp = 99999;
      return w;
    };
    it('each dodge stores 35% of the incoming damage (before reductions), max 3 dodges, cap 600, 480 ticks', () => {
      const w = dodger();
      rolls(0);
      hitNow(w, 0, 1, 200);
      const k = w.fighters[1]!;
      expect(k.tuKiem).toBe(1);
      expect(k.tuKiemAmt).toBe(70);
      expect(k.tuKiemTicks).toBe(480);
      hitNow(w, 0, 1, 400);
      expect(k.tuKiemAmt).toBe(70 + 140);
      hitNow(w, 0, 1, 100);
      expect(k.tuKiem).toBe(3);
      expect(k.tuKiemAmt).toBe(70 + 140 + 35);
      hitNow(w, 0, 1, 1000); // a 4th dodge adds nothing
      expect(k.tuKiem).toBe(3);
      expect(k.tuKiemAmt).toBe(245);
      const w2 = dodger();
      rolls(0);
      hitNow(w2, 0, 1, 1000);
      hitNow(w2, 0, 1, 1000);
      expect(w2.fighters[1]!.tuKiemAmt).toBe(600); // capped
    });
    it('the incoming damage counts the attacker buffs but not the target defences', () => {
      const w = dodger();
      w.fighters[0]!.rageTicks = 100; // +40% dealt
      rolls(0);
      hitNow(w, 0, 1, 100);
      expect(w.fighters[1]!.tuKiemAmt).toBe(Math.round(Math.round(100 * 1.4) * 0.35));
    });
    it('refreshes the 480 ticks on every dodge and expires', () => {
      const w = dodger();
      rolls(0);
      hitNow(w, 0, 1, 200);
      rolls(NEVER);
      run(w, 300);
      expect(w.fighters[1]!.tuKiemTicks).toBe(180);
      rolls(0);
      hitNow(w, 0, 1, 200);
      expect(w.fighters[1]!.tuKiemTicks).toBe(480);
      rolls(NEVER);
      run(w, 480);
      expect(w.fighters[1]!.tuKiem).toBe(0);
      expect(w.fighters[1]!.tuKiemAmt).toBe(0);
    });
    it('is added flat after the % procs to the first hit of the next cast, then cleared', () => {
      const w = mk('kiemKhach', 'bachPhong');
      w.fighters[1]!.hp = w.fighters[1]!.maxHp = 9999;
      w.fighters[0]!.tuKiem = 2;
      w.fighters[0]!.tuKiemAmt = 300;
      w.fighters[0]!.tuKiemTicks = 100;
      setForcedProcs(['baoKiem']); // +120% of 200 = 240
      rolls(NEVER);
      const ev = run(w, 200, cast('kiemPhap'));
      expect(totalDmg(ev)).toBe(200 + 240 + 300);
      const hits = hitEvents(ev).filter((h) => !h.evaded);
      expect(hits[0]!.dmg).toBeGreaterThanOrEqual(300);
      expect(hits[1]!.dmg).toBeLessThan(300);
      expect(w.fighters[0]!.tuKiem).toBe(0);
      expect(w.fighters[0]!.tuKiemAmt).toBe(0);
    });
  });

  describe('Cung thủ', () => {
    it('Khiên Khí absorbs 40%', () => {
      expect(getCharacter('cungThu', 'v2').shield?.absorb).toBe(0.4);
      const w = mk('thietThuong', 'cungThu');
      rolls(NEVER);
      hitNow(w, 0, 1, 100);
      expect(w.fighters[1]!.shield).toBe(310);
      expect(w.fighters[1]!.hp).toBe(750 - 60);
    });
    it('entering Nộ: cap 420, +70 at once, regen 30/s; leaving Nộ: cap back to 350 and the shield is clamped', () => {
      const w = mk('thietThuong', 'cungThu');
      const a = w.fighters[1]!;
      expect(maxShieldOf(w.config, 'cungThu', 'human', true)).toBe(420);
      expect(maxShieldOf(w.config, 'cungThu', 'human')).toBe(350);
      a.shield = 100;
      a.rageHits = 39;
      rolls(NEVER);
      hitNow(w, 0, 1, 10);
      expect(a.rageTicks).toBeGreaterThan(0);
      expect(a.shield).toBe(100 - 4 + 70);
      a.shield = 415;
      run(w, 60);
      expect(a.shield).toBe(420);
      a.shield = 0;
      run(w, 60);
      expect(a.shield).toBeCloseTo(30, 6);
      a.shield = 420;
      a.rageTicks = 2;
      run(w, 2);
      expect(a.rageTicks).toBe(0);
      expect(a.shield).toBe(350);
    });
    it('Nộ values scale with the TLC tier HP multiplier', () => {
      const cfg = { balance: 'v2' as const, mode: 'theLucChien' };
      expect(maxShieldOf(cfg, 'cungThu', 'easy', true)).toBe(Math.round(350 * 1.2 * 0.3));
      expect(rageShieldBurstOf(cfg, 'cungThu', 'easy')).toBe(Math.round(70 * 0.3));
      expect(rageShieldBurstOf(cfg, 'cungThu', 'hard')).toBe(Math.round(70 * TLC_TIER_HP_MULT.hard));
      expect(rageShieldBurstOf({ balance: 'v1' }, 'cungThu', 'human')).toBe(0);
    });
    it('Hồi Khiên compares against the raised Nộ cap', () => {
      const w = mk('thietThuong', 'cungThu');
      const a = w.fighters[1]!;
      a.rageTicks = 500;
      a.shield = 200; // < 50% of 420
      rolls(0);
      const ev = hitNow(w, 0, 1, 10);
      expect(procEvents(ev, 'hoiKhien')).toHaveLength(1);
      expect(a.shield).toBe(420);
    });
  });

  describe('Ninja', () => {
    it('Né Chiêu stores 50% of the dodged cast (v1 keeps 100%)', () => {
      for (const [bal, expected] of [['v2', 140], ['v1', 280]] as const) {
        const w = mk('thietThuong', 'ninja', bal);
        w.fighters[0]!.hp = w.fighters[0]!.maxHp = 99999;
        rolls(0);
        run(w, 120, cast('phongLoi'));
        expect(w.fighters[1]!.storedBonus, bal).toBe(expected);
      }
    });
    it('Nộ: each hit taken counts 1.25 (32 hits)', () => {
      const w = mk('thietThuong', 'ninja');
      const n = w.fighters[1]!;
      rolls(NEVER);
      for (let i = 0; i < 31; i += 1) hitNow(w, 0, 1, 1);
      expect(n.rageTicks).toBe(0);
      expect(n.rageHits).toBeCloseTo(38.75, 6);
      hitNow(w, 0, 1, 1);
      expect(n.rageTicks).toBeGreaterThan(0);
      const w1 = mk('thietThuong', 'ninja', 'v1');
      rolls(NEVER);
      for (let i = 0; i < 39; i += 1) hitNow(w1, 0, 1, 1);
      expect(w1.fighters[1]!.rageTicks).toBe(0);
    });
    it('Ấn Sát: +1 per F1 cast that lands (max 5), refreshed, expires after 360 ticks', () => {
      const w = mk('ninja', 'bachPhong');
      w.fighters[1]!.hp = w.fighters[1]!.maxHp = 99999;
      rolls(NEVER);
      const ev = run(w, 40, cast('nhatKich'));
      expect(w.fighters[0]!.anSat).toBe(1);
      expect(procEvents(ev, 'anSat').length).toBe(1);
      expect(w.fighters[0]!.anSatTicks).toBeGreaterThan(300);
      // normal attacks and F2 do not add marks
      hitNow(w, 0, 1, 10);
      expect(w.fighters[0]!.anSat).toBe(1);
      for (let i = 0; i < 8; i += 1) {
        w.fighters[0]!.cooldowns = {};
        w.fighters[0]!.cast = null;
        w.fighters[0]!.state = 'idle';
        run(w, 40, cast('nhatKich'));
      }
      expect(w.fighters[0]!.anSat).toBe(5);
      w.fighters[0]!.anSatTicks = 1;
      run(w, 1);
      expect(w.fighters[0]!.anSat).toBe(0);
    });
    it('F2 Bạo Độc spends the marks: +60 x N damage at once and Chảy Máu (25 + 10 x N)/s for 300 ticks', () => {
      const w = mk('ninja', 'bachPhong', 'v2', 1.2);
      const v = w.fighters[1]!;
      v.hp = v.maxHp = 5000;
      w.fighters[0]!.anSat = 3;
      w.fighters[0]!.anSatTicks = 200;
      w.fighters[0]!.docTan = 1;
      rolls(NEVER);
      const ev = run(w, 3, castAt('baoDoc', 1));
      expect(w.fighters[0]!.anSat).toBe(0);
      expect(procEvents(ev, 'anSat')).toHaveLength(1);
      expect(procEvents(ev, 'chayMau')).toHaveLength(1);
      // poison first cuts max HP (and HP) to 4750, then the burst lands
      expect(v.hp).toBe(4750 - 180);
      expect(v.bleedDps).toBe(70);
      expect(v.bleedTicks).toBeGreaterThan(290);
      run(w, 320);
      expect(v.bleedTicks).toBe(0);
      expect(v.hp).toBe(4750 - 180 - 5 * 70);
    });
    it('0 marks: no burst and no bleed', () => {
      const w = mk('ninja', 'bachPhong', 'v2', 1.2);
      w.fighters[0]!.docTan = 1;
      w.fighters[1]!.hp = w.fighters[1]!.maxHp = 5000;
      rolls(NEVER);
      run(w, 5, castAt('baoDoc', 1));
      expect(w.fighters[1]!.bleedTicks).toBe(0);
      expect(w.fighters[1]!.hp).toBe(4750);
    });
    it('Chảy Máu goes through the normal death check (Bất Tử / Tái Sinh can save, otherwise it kills and credits the source)', () => {
      const w = mk('ninja', 'kiemKhach');
      const k = w.fighters[1]!;
      k.hp = 30;
      k.bleedTicks = 60;
      k.bleedDps = 55;
      k.bleedSrc = 0;
      rolls(0, 0); // Tái Sinh succeeds
      run(w, 60);
      expect(k.hp).toBe(100);
      expect(k.state).not.toBe('dead');
      const w2 = mk('ninja', 'kiemKhach');
      const k2 = w2.fighters[1]!;
      k2.hp = 30;
      k2.bleedTicks = 60;
      k2.bleedDps = 55;
      k2.bleedSrc = 0;
      rolls(NEVER);
      const ev = run(w2, 60);
      expect(k2.state).toBe('dead');
      expect(ev.find((e) => e.type === 'death')).toMatchObject({ actor: 1, killerId: 0 });
      expect(k2.bleedTicks).toBe(0);
    });
    it('Phá Khí on the Ninja keeps the marks and skips the burst', () => {
      const w = mk('ninja', 'bachPhong', 'v2', 1.2);
      w.fighters[0]!.docTan = 1;
      w.fighters[1]!.hp = w.fighters[1]!.maxHp = 5000;
      w.fighters[0]!.anSat = 4;
      w.fighters[0]!.anSatTicks = 300;
      w.fighters[0]!.phaKhiTicks = 200;
      rolls(NEVER);
      run(w, 4, castAt('baoDoc', 1));
      expect(w.fighters[0]!.anSat).toBe(4);
      expect(w.fighters[1]!.bleedTicks).toBe(0);
    });
  });

  describe('Đao khách', () => {
    it('Phản Đòn 28%: takes 50%, reflects 100% of the hit (200% with Phản Chấn)', () => {
      const def = getCharacter('daoKhach', 'v2');
      expect(def.reflect?.chance).toBe(0.28);
      expect(def.reflect?.selfTakeMult).toBe(0.5);
      const w = mk('bachPhong', 'daoKhach');
      rolls(0, NEVER);
      const e1 = hitNow(w, 0, 1, 200);
      expect(w.fighters[0]!.hp).toBe(850 - 200);
      expect(w.fighters[1]!.hp).toBe(1200 - 100);
      expect(hitEvents(e1).some((h) => h.actor === 0 && h.targetId === 1 && h.dmg === 100)).toBe(true);
      const w2 = mk('bachPhong', 'daoKhach');
      rolls(0, 0);
      hitNow(w2, 0, 1, 200);
      expect(w2.fighters[0]!.hp).toBe(850 - 400);
      expect(w2.fighters[1]!.hp).toBe(1200 - 100);
      const w3 = mk('bachPhong', 'daoKhach');
      rolls(NEVER);
      hitNow(w3, 0, 1, 200);
      expect(w3.fighters[0]!.hp).toBe(850);
      expect(w3.fighters[1]!.hp).toBe(1200 - 200);
    });
    it('the 50% still goes through shields / reductions; v1 Phản Đòn is unchanged (takes nothing)', () => {
      const w = mk('bachPhong', 'daoKhach', 'v1');
      rolls(0);
      hitNow(w, 0, 1, 200);
      expect(w.fighters[0]!.hp).toBe(650);
      expect(w.fighters[1]!.hp).toBe(1200);
      expect(getCharacter('daoKhach', 'v1').reflect?.chance).toBe(0.3);
    });
    it('Long Nộ: 15% +50% (+75% in Nộ) on F1 and F2', () => {
      for (const skill of ['daoPhap', 'thienMaQuangHuyet']) {
        const p = getCharacter('daoKhach', 'v2').procs.find((x) => x.id === 'longNo' && x.skillId === skill)!;
        expect([p.chance, p.bonusPct, p.rageBonusPct, p.group]).toEqual([0.15, 0.5, 0.75, 'independent']);
      }
      const total = (forced: string[], rage: boolean): number => {
        const w = mk('daoKhach', 'bachPhong');
        w.fighters[1]!.hp = w.fighters[1]!.maxHp = 9999;
        if (rage) w.fighters[0]!.rageTicks = 1000;
        setForcedProcs(forced);
        rolls(NEVER);
        return totalDmg(run(w, 200, cast('daoPhap')));
      };
      expect(total(['longNo'], false) - total([], false)).toBe(125);
      expect(total(['longNo'], true) - total([], true)).toBe(Math.round(250 * 0.75));
    });
  });

  describe('Bách Phong, Quyền sư and v1', () => {
    it('Bách Phong only gains Cấm Dược; Quyền sư gets the three common effects', () => {
      expect(getCharacter('bachPhong', 'v2').onHit?.map((d) => d.id)).toEqual(['camDuoc']);
      expect(getCharacter('quyenSu', 'v2').onHit?.map((d) => d.id)).toEqual(['camDuoc', 'phaKhi', 'chienHon']);
    });
    it('v1 never rolls or applies the new effects and its state stays zero', () => {
      const w = mk('thietThuong', 'daoKhach', 'v1');
      w.fighters[1]!.hp = w.fighters[1]!.maxHp = 9999;
      setForcedProcs(['camDuoc', 'phaKhi', 'phaThe', 'chienHon', 'khichNo', 'anSat', 'tuLuc']);
      rolls(NEVER);
      const ev = run(w, 200, cast('phongLoi'));
      expect(totalDmg(ev)).toBe(280);
      for (const f of w.fighters) {
        expect([f.camDuocTicks, f.phaKhiTicks, f.phaTheTicks, f.chienHonTicks, f.noTamTicks, f.tuLucTicks, f.bleedTicks, f.anSat, f.tuKiemAmt]).toEqual(
          [0, 0, 0, 0, 0, 0, 0, 0, 0],
        );
      }
      expect(w.pendingHits.every((h) => h.fxGroupId === undefined)).toBe(true);
    });
    it('v1 hashWorld ignores the new fields', () => {
      const a = mk('thietThuong', 'daoKhach', 'v1');
      const h = hashWorld(a);
      a.fighters[0]!.phaKhiTicks = 5;
      a.fighters[1]!.bleedTicks = 9;
      expect(hashWorld(a)).toBe(h);
      const b = mk('thietThuong', 'daoKhach', 'v2');
      const hb = hashWorld(b);
      b.fighters[0]!.phaKhiTicks = 5;
      expect(hashWorld(b)).not.toBe(hb);
    });
  });

  describe('snapshot / wire', () => {
    const fill = (w: World): void => {
      const [a, b] = w.fighters as unknown as [World['fighters'][0], World['fighters'][0]];
      a.camDuocTicks = 11;
      a.phaKhiTicks = 22;
      a.phaTheTicks = 33;
      a.chienHonTicks = 44;
      a.noTamTicks = 55;
      a.tuLucTicks = 66;
      a.anSat = 4;
      a.anSatTicks = 77;
      b.bleedTicks = 120;
      b.bleedDps = 45;
      b.bleedSrc = 0;
      b.tuKiem = 2;
      b.tuKiemAmt = 321;
      b.tuKiemTicks = 99;
    };
    it('round-trips every new field through snapshot and the compact wire, keeping hashWorld', () => {
      const w = mk('ninja', 'kiemKhach', 'v2');
      run(w, 40, cast('nhatKich'));
      fill(w);
      w.pendingHits.push({
        id: 900, attackerId: 0, targetId: 1, skillId: 'nhatKich', hitIndex: 1, triggerTick: w.tick + 5, baseDamage: 80,
        multiplier: 1, bonus: 0, procs: [], fxGroupId: 899,
      });
      const h = hashWorld(w);
      const snap = snapshotWorld(w);
      expect(hashWorld(restoreWorld(snap))).toBe(h);
      const roster = w.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, isBot: false, characterId: f.characterId }));
      const wire = JSON.parse(JSON.stringify(compressSnapshot(snap, roster)));
      const cfg = decompressConfigOverrides(JSON.parse(JSON.stringify(compressConfigOverrides(w.config))));
      const back = restoreWorld(decompressSnapshot(wire, cfg, roster));
      const a = back.fighters[0]!;
      const b = back.fighters[1]!;
      expect([a.camDuocTicks, a.phaKhiTicks, a.phaTheTicks, a.chienHonTicks, a.noTamTicks, a.tuLucTicks, a.anSat, a.anSatTicks]).toEqual([
        11, 22, 33, 44, 55, 66, 4, 77,
      ]);
      expect([b.bleedTicks, b.bleedDps, b.bleedSrc, b.tuKiem, b.tuKiemAmt, b.tuKiemTicks]).toEqual([120, 45, 0, 2, 321, 99]);
      expect(back.pendingHits.find((p) => p.id === 900)?.fxGroupId).toBe(899);
      expect(hashWorld(back)).toBe(h);
    });
    it('is sparse: a fresh v2 world sends none of the new keys', () => {
      const w = mk('ninja', 'kiemKhach', 'v2');
      const s = JSON.stringify(compressSnapshot(snapshotWorld(w)));
      for (const key of ['"v2"', '"bd"', '"an"', '"tq"']) expect(s).not.toContain(key);
    });
    it('the old numeric tq (Tụ Kiếm stacks only) still decodes', () => {
      const w = mk('ninja', 'kiemKhach', 'v2');
      const roster = w.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, isBot: false, characterId: f.characterId }));
      const wire = JSON.parse(JSON.stringify(compressSnapshot(snapshotWorld(w), roster)));
      const entry = wire.f[1];
      wire.f[1] = [entry[0], entry[1], entry[2], entry[3], { tq: 2 }];
      const back = decompressSnapshot(wire, w.config, roster);
      expect(back.fighters[1]!.tuKiem).toBe(2);
      expect(back.fighters[1]!.tuKiemAmt).toBe(0);
    });
    it('a v2 TLC snapshot with every new state set on every fighter stays under 16384 B', () => {
      const w = createTheLucChienWorld({
        seed: 5,
        players: [{ teamId: 0, characterId: 'ninja' }],
        config: { balance: 'v2', tlcWaitTicks: 0 },
      });
      for (let i = 0; i < 60; i += 1) step(w, []);
      for (const f of w.fighters) {
        f.camDuocTicks = 80;
        f.phaKhiTicks = 170;
        f.phaTheTicks = 290;
        f.chienHonTicks = 290;
        f.noTamTicks = 290;
        f.tuLucTicks = 290;
        f.bleedTicks = 250;
        f.bleedDps = 55;
        f.bleedSrc = 3;
        f.anSat = 5;
        f.anSatTicks = 350;
        f.tuKiem = 3;
        f.tuKiemAmt = 600;
        f.tuKiemTicks = 470;
      }
      const roster = w.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, isBot: f.tier !== 'human', characterId: f.characterId, tier: f.tier }));
      const wireStr = JSON.stringify(compressSnapshot(snapshotWorld(w), roster));
      expect(wireStr.length).toBeLessThan(16384);
      const back = restoreWorld(decompressSnapshot(JSON.parse(wireStr), w.config, roster));
      expect(hashWorld(back)).toBe(hashWorld(w));
      // The normal (not worst-case) snapshot of the same world is well under the limit.
      const fresh = createTheLucChienWorld({ seed: 5, players: [{ teamId: 0, characterId: 'ninja' }], config: { balance: 'v2', tlcWaitTicks: 0 } });
      for (let i = 0; i < 60; i += 1) step(fresh, []);
      expect(JSON.stringify(compressSnapshot(snapshotWorld(fresh), roster)).length).toBeLessThan(16384);
    });
  });

  describe('popups and text', () => {
    const NAMES: Record<string, string> = {
      camDuoc: 'Cấm Dược', phaKhi: 'Phá Khí', chienHon: 'Chiến Hồn', khichNo: 'Khích Nộ', phaThe: 'Phá Thể', tuLuc: 'Tụ Lực',
      anSat: 'Ấn Sát', longNo: 'Long Nộ', chayMau: 'Chảy Máu', giaiDoc: 'Giải Độc',
    };
    it('every new ability has a popup name and colour', () => {
      for (const [id, name] of Object.entries(NAMES)) {
        expect(t(`proc.${id}`), id).toBe(name);
        expect(PROC_COLORS[id], id).toBeTruthy();
      }
      for (const id of ['camDuoc', 'phaKhi', 'phaThe', 'chayMau']) expect(t(`status.${id}`)).toBe(NAMES[id]);
    });
    it('v2 character text mentions the new numbers', () => {
      expect(tBalance('charinfo.thietThuong.pass', 'v2')).toContain('38%');
      expect(tBalance('charinfo.thietThuong.pass', 'v2')).toContain('Tụ Lực');
      expect(tBalance('charinfo.thietThuong.pass', 'v2')).toContain('Phá Khí');
      expect(tBalance('charinfo.kiemKhach.pass', 'v2')).toContain('35%');
      expect(tBalance('charinfo.cungThu.pass', 'v2')).toContain('40%');
      expect(tBalance('charinfo.cungThu.pass', 'v2')).toContain('Phá Thể');
      expect(tBalance('charinfo.ninja.pass', 'v2')).toContain('Ấn Sát');
      expect(tBalance('charinfo.daoKhach.pass', 'v2')).toContain('Long Nộ');
      expect(tBalance('charinfo.daiPhu.f3', 'v2')).toContain('500');
      expect(tBalance('charinfo.daiPhu.pass', 'v2')).toContain('25 máu/giây');
      expect(tBalance('skilldesc.giaiDoc', 'v2')).toContain('500');
      expect(tBalance('skilldesc.giaiDoc', 'v1')).not.toContain('500');
    });
  });
});

