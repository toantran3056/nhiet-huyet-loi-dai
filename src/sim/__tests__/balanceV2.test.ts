import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { t, tBalance } from '../../i18n';
import {
  compressConfigOverrides,
  compressSnapshot,
  decompressConfigOverrides,
  decompressSnapshot,
} from '../../net/protocol';
import { PROC_COLORS } from '../../render/vfx/combatOverlay';
import { dealHitOutcome, setAutoPotionEnabled } from '../combat';
import { CHARACTERS_V2, getCharacter, maxShieldOf } from '../characters';
import { resolveConfig } from '../config';
import * as rngMod from '../rng';
import { rollProcs, setForcedProcs } from '../procs';
import { THAN_CHUONG_SKILL } from '../skills';
import type { Command, FighterInit, PendingHit, SimEvent, World } from '../types';
import { createTheLucChienWorld, createWorld, hashWorld, restoreWorld, snapshotWorld, step } from '../world';

type Bal = 'v1' | 'v2';

function mk(a: string, b: string, balance: Bal = 'v2', dist = 4, seed = 7): World {
  return createWorld({
    seed,
    config: { countdownTicks: 0, warmupTicks: 0, hpPotionsPerRound: 0, mpPotionsPerRound: 0, evadeChance: 0, balance },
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

const cast = (id: string): ((k: number) => Command[]) => (k) => (k === 0 ? [{ actor: 0, type: 'skill', skillId: id }] : []);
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

/** Deal one direct hit `attacker -> target` with `base` base damage. */
function hitNow(w: World, attackerId: number, targetId: number, base: number): SimEvent[] {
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
  };
  dealHitOutcome(w, hit, events);
  return events;
}

describe('16r balance v2', () => {
  afterEach(() => {
    spy?.mockRestore();
    spy = null;
    setForcedProcs([]);
  });
  afterAll(() => {
    setForcedProcs([]);
    setAutoPotionEnabled(false);
  });

  describe('infrastructure', () => {
    it('config.balance defaults to v1 and is kept by resolveConfig / snapshot', () => {
      expect(resolveConfig().balance).toBe('v1');
      expect(resolveConfig({ balance: 'v2' }).balance).toBe('v2');
      const w = mk('thietThuong', 'cungThu', 'v2');
      expect(snapshotWorld(w).config.balance).toBe('v2');
      expect(restoreWorld(snapshotWorld(w)).config.balance).toBe('v2');
      expect(mk('thietThuong', 'cungThu', 'v1').config.balance).toBe('v1');
    });

    it('v2 HP per character; v1 is unchanged', () => {
      const v2: Record<string, number> = {
        thietThuong: 950, daoKhach: 1200, kiemKhach: 950, cungThu: 750, daiPhu: 900, ninja: 850, quyenSu: 1150, bachPhong: 850,
      };
      const v1: Record<string, number> = {
        thietThuong: 1000, daoKhach: 1200, kiemKhach: 900, cungThu: 850, daiPhu: 900, ninja: 800, quyenSu: 1100, bachPhong: 850,
      };
      for (const id of Object.keys(v2)) {
        expect(getCharacter(id, 'v2').maxHp).toBe(v2[id]);
        expect(getCharacter(id).maxHp).toBe(v1[id]);
        expect(getCharacter(id, 'v1').maxHp).toBe(v1[id]);
        const w = mk(id, 'bachPhong', 'v2');
        expect(w.fighters[0]!.maxHp).toBe(v2[id]);
        expect(w.fighters[0]!.hp).toBe(v2[id]);
        expect(mk(id, 'bachPhong', 'v1').fighters[0]!.maxHp).toBe(v1[id]);
      }
      expect(Object.keys(CHARACTERS_V2).sort()).toEqual(Object.keys(v2).sort());
      expect(getCharacter('thietThuong', 'v2').attackRange).toBe(2.2);
      expect(getCharacter('cungThu', 'v2').attackRange).toBe(11);
      expect(getCharacter('daiPhu', 'v2').attackRange).toBe(6);
    });

    it('Cung thủ starts with a full 350 shield only in v2', () => {
      expect(getCharacter('cungThu', 'v2').maxShield).toBe(350);
      expect(mk('cungThu', 'ninja', 'v2').fighters[0]!.shield).toBe(350);
      expect(mk('cungThu', 'ninja', 'v1').fighters[0]!.shield).toBe(0);
      expect(mk('ninja', 'cungThu', 'v2').fighters[0]!.shield).toBe(0);
      expect(maxShieldOf({ balance: 'v2', mode: 'theLucChien' }, 'cungThu', 'easy')).toBe(Math.round(350 * 0.3));
    });

    it('hashWorld differs between balance sets, v1 state stays out of the hash', () => {
      const a = mk('cungThu', 'ninja', 'v1');
      const b = mk('cungThu', 'ninja', 'v2');
      expect(hashWorld(a)).not.toBe(hashWorld(b));
      const c = mk('cungThu', 'ninja', 'v2');
      expect(hashWorld(b)).toBe(hashWorld(c));
      c.fighters[0]!.shield = 100;
      expect(hashWorld(b)).not.toBe(hashWorld(c));
      c.fighters[0]!.shield = 350;
      c.fighters[0]!.uatKhi = 2;
      expect(hashWorld(b)).not.toBe(hashWorld(c));
      c.fighters[0]!.uatKhi = 0;
      c.fighters[1]!.tuKiem = 1;
      expect(hashWorld(b)).not.toBe(hashWorld(c));
    });

    it('snapshot / wire round-trip keeps hashWorld with balance v2 (new state included)', () => {
      const w = mk('cungThu', 'kiemKhach', 'v2');
      run(w, 40, cast('lienTien'));
      w.fighters[0]!.shield = 123.5;
      w.fighters[0]!.uatKhi = 2;
      w.fighters[1]!.tuKiem = 3;
      w.fighters[1]!.rageHits = 7.5;
      const h = hashWorld(w);
      const snap = snapshotWorld(w);
      expect(hashWorld(restoreWorld(snap))).toBe(h);
      const roster = w.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, isBot: false, characterId: f.characterId }));
      const wire = JSON.parse(JSON.stringify(compressSnapshot(snap, roster)));
      const cfg = decompressConfigOverrides(JSON.parse(JSON.stringify(compressConfigOverrides(w.config))));
      expect(cfg.balance).toBe('v2');
      const back = restoreWorld(decompressSnapshot(wire, cfg, roster));
      expect(back.fighters[0]!.shield).toBe(123.5);
      expect(back.fighters[0]!.uatKhi).toBe(2);
      expect(back.fighters[1]!.tuKiem).toBe(3);
      expect(back.fighters[1]!.rageHits).toBe(7.5);
      expect(hashWorld(back)).toBe(h);
    });

    it('wire config only carries balance when v2; a full shield is not sent', () => {
      expect('balance' in compressConfigOverrides(resolveConfig())).toBe(false);
      expect(compressConfigOverrides(resolveConfig({ balance: 'v2' })).balance).toBe('v2');
      expect(decompressConfigOverrides({}).balance).toBe('v1');
      const w = mk('cungThu', 'ninja', 'v2');
      const wire = compressSnapshot(snapshotWorld(w)) as { f: ReadonlyArray<readonly unknown[]> };
      expect(JSON.stringify(wire.f[0]!)).not.toContain('"sh"');
    });

    it('v2 TLC world snapshot round-trips with all 8 characters', () => {
      const w = createTheLucChienWorld({
        seed: 5,
        players: [{ teamId: 0, characterId: 'cungThu' }],
        config: { balance: 'v2', tlcWaitTicks: 0 },
      });
      for (let i = 0; i < 90; i += 1) step(w, []);
      const h = hashWorld(w);
      const roster = w.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, isBot: false, characterId: f.characterId, tier: f.tier }));
      const wire = JSON.parse(JSON.stringify(compressSnapshot(snapshotWorld(w), roster)));
      const back = restoreWorld(decompressSnapshot(wire, w.config, roster));
      expect(hashWorld(back)).toBe(h);
    });

    it('default ruleset v1 still gives the old numbers (Thiết Thương Bạo Kích +224, no defenses)', () => {
      const w = mk('thietThuong', 'bachPhong', 'v1');
      w.fighters[1]!.hp = w.fighters[1]!.maxHp = 9999;
      setForcedProcs(['baoKich']);
      rolls(NEVER);
      expect(totalDmg(run(w, 160, cast('phongLoi')))).toBe(280 + 224);
      const w2 = mk('thietThuong', 'bachPhong', 'v2');
      w2.fighters[1]!.hp = w2.fighters[1]!.maxHp = 9999;
      expect(totalDmg(run(w2, 160, cast('phongLoi')))).toBe(280 + 168);
    });
  });

  describe('Thiết Thương', () => {
    const setup = (): World => {
      const w = mk('thietThuong', 'bachPhong');
      w.fighters[1]!.hp = w.fighters[1]!.maxHp = 9999;
      return w;
    };
    it('Ngũ Tinh +20%, Liệt Phong replaces it with +80%, Nhất Điểm +300% of 280 as one 1120 hit (16w), Bạo Kích +60%', () => {
      rolls(NEVER);
      setForcedProcs(['nguTinh']);
      expect(totalDmg(run(setup(), 200, cast('phongLoi')))).toBe(280 + 56);
      setForcedProcs(['nguTinh', 'lietPhong']);
      expect(totalDmg(run(setup(), 200, cast('phongLoi')))).toBe(280 + 224);
      setForcedProcs(['nhatDiem']);
      // v2 Nhất Điểm is a flat +840 (+300%) folded into the single Phong Lôi hit: ONE hit of 1120, no separate spear hit
      const evNhat = run(setup(), 200, cast('phongLoi'));
      expect(totalDmg(evNhat)).toBe(280 + 840);
      expect(hitEvents(evNhat)).toHaveLength(1);
      expect(hitEvents(evNhat)[0]!.dmg).toBe(1120);
      setForcedProcs(['baoKich']);
      expect(totalDmg(run(setup(), 200, cast('phongLoi')))).toBe(280 + 168);
    });
    it('procs: 38% / 27% exclusive (16s), 33% Bạo Kích (16v), Liệt Phong only after Ngũ Tinh', () => {
      const def = getCharacter('thietThuong', 'v2');
      const by = (id: string) => def.procs.find((p) => p.id === id)!;
      expect(by('nguTinh').chance).toBe(0.38);
      expect(by('nhatDiem').chance).toBe(0.27);
      expect(by('nguTinh').group).toBe('exclusive');
      expect(by('nhatDiem').group).toBe('exclusive');
      expect(by('baoKich').chance).toBe(0.33);
      expect(by('lietPhong').upgradeOf).toBe('nguTinh');
      const w = setup();
      setForcedProcs(null);
      rolls(0.1); // exclusive roll 0.1 -> Ngũ Tinh; independent 0.1 -> Bạo Kích + Tụ Lực (16s); upgrade 0.1 -> Liệt Phong
      expect(rollProcs(w, w.fighters[0]!, 'phongLoi')).toEqual(['nguTinh', 'baoKich', 'tuLuc', 'lietPhong']);
      rolls(0.95); // nothing fires; the upgrade draw is still consumed
      const before = w.rngState;
      expect(rollProcs(w, w.fighters[0]!, 'phongLoi')).toEqual([]);
      expect(w.rngState).not.toBe(before);
    });
    it('Thiết Bích: 20% to take 25% less', () => {
      const w = mk('bachPhong', 'thietThuong');
      rolls(0);
      const ev = hitNow(w, 0, 1, 100);
      expect(hitEvents(ev)[0]!.dmg).toBe(75);
      expect(procEvents(ev, 'thietBich')).toHaveLength(1);
      const w2 = mk('bachPhong', 'thietThuong');
      rolls(NEVER);
      expect(hitEvents(hitNow(w2, 0, 1, 100))[0]!.dmg).toBe(100);
    });
  });

  describe('Đao khách', () => {
    const setup = (): World => {
      const w = mk('daoKhach', 'bachPhong');
      w.fighters[1]!.hp = w.fighters[1]!.maxHp = 9999;
      return w;
    };
    it('F1 and F2 procs: Phá Giáp +30%, Bạo Kích +45%, Chân Vũ +60% (independent, 30/20/15%)', () => {
      const def = getCharacter('daoKhach', 'v2');
      for (const skill of ['daoPhap', 'thienMaQuangHuyet']) {
        const ps = def.procs.filter((p) => p.skillId === skill);
        expect(ps.map((p) => [p.id, p.chance, p.bonusPct])).toEqual([
          ['daoPhaGiap', 0.3, 0.3],
          ['daoBaoKich', 0.2, 0.45],
          ['chanVu', 0.15, 0.6],
          ['longNo', 0.15, 0.5], // 16s Long Nộ
        ]);
        expect(ps.every((p) => p.group === 'independent')).toBe(true);
      }
      rolls(NEVER);
      setForcedProcs(['daoPhaGiap']);
      expect(totalDmg(run(setup(), 200, cast('daoPhap')))).toBe(250 + 75);
      setForcedProcs(['daoBaoKich']);
      expect(totalDmg(run(setup(), 200, cast('daoPhap')))).toBe(250 + 113);
      setForcedProcs(['chanVu']);
      expect(totalDmg(run(setup(), 200, cast('daoPhap')))).toBe(250 + 150);
      setForcedProcs(['chanVu']);
      expect(totalDmg(run(setup(), 200, cast('thienMaQuangHuyet')))).toBe(550 + 330);
    });
    it('Phản đòn 28% (16s: Đao khách still takes 50%); Phản Chấn 20% doubles the reflected damage', () => {
      expect(getCharacter('daoKhach', 'v2').reflect?.chance).toBe(0.28);
      const w = mk('bachPhong', 'daoKhach');
      rolls(0, NEVER); // reflect fires, Phản Chấn does not
      const e1 = hitNow(w, 0, 1, 100);
      expect(w.fighters[0]!.hp).toBe(850 - 100);
      expect(w.fighters[1]!.hp).toBe(1200 - 50);
      expect(procEvents(e1, 'phanChan')).toHaveLength(0);
      const w2 = mk('bachPhong', 'daoKhach');
      rolls(0, 0); // both fire
      const e2 = hitNow(w2, 0, 1, 100);
      expect(w2.fighters[0]!.hp).toBe(850 - 200);
      expect(w2.fighters[1]!.hp).toBe(1200 - 50);
      expect(procEvents(e2, 'phanChan')).toHaveLength(1);
    });
  });

  describe('Kiếm khách', () => {
    it('Bạo Kiếm +120% and Kiếm Khí +35% (independent)', () => {
      const def = getCharacter('kiemKhach', 'v2');
      expect(def.procs.map((p) => [p.id, p.chance, p.bonusPct, p.group])).toEqual([
        ['baoKiem', 0.3, 1.2, 'independent'],
        ['kiemKhi', 0.2, 0.35, 'independent'],
      ]);
      const mkTarget = (): World => {
        const w = mk('kiemKhach', 'bachPhong');
        w.fighters[1]!.hp = w.fighters[1]!.maxHp = 9999;
        return w;
      };
      rolls(NEVER);
      setForcedProcs(['baoKiem']);
      expect(totalDmg(run(mkTarget(), 200, cast('kiemPhap')))).toBe(200 + 240);
      setForcedProcs(['kiemKhi']);
      expect(totalDmg(run(mkTarget(), 200, cast('kiemPhap')))).toBe(200 + 70);
      setForcedProcs(['baoKiem', 'kiemKhi']);
      expect(totalDmg(run(mkTarget(), 200, cast('kiemPhap')))).toBe(200 + 310);
    });
    it('Tụ Kiếm (16s): each dodge (max 3) stores 35% of the dodged damage, added flat to the next cast, then cleared', () => {
      const w = mk('thietThuong', 'kiemKhach');
      w.fighters[0]!.hp = w.fighters[0]!.maxHp = 9999;
      rolls(0); // dodge always succeeds
      for (let i = 0; i < 4; i += 1) hitNow(w, 0, 1, 100);
      expect(w.fighters[1]!.tuKiem).toBe(3);
      expect(w.fighters[1]!.dodgeBuff).toBe(0); // v1 +30% buff is not used in v2
      rolls(NEVER);
      // The Kiếm khách now casts F1 at the Thiết Thương (id 0): swap roles by casting from actor 1.
      const out = run(w, 200, (k) => (k === 0 ? [{ actor: 1, type: 'skill', skillId: 'kiemPhap' }] : []));
      expect(totalDmg(out, 1)).toBe(200 + 3 * 35);
      expect(w.fighters[1]!.tuKiem).toBe(0);
    });
    it('Hộ Thể 25% for -50%', () => {
      const w = mk('bachPhong', 'kiemKhach');
      rolls(NEVER, 0); // dodge fails, Hộ Thể fires
      expect(hitEvents(hitNow(w, 0, 1, 100))[0]!.dmg).toBe(50);
    });
    it('Hút Máu v2: 25% to heal 50% of the damage dealt (replaces the v1 mechanic)', () => {
      const def = getCharacter('kiemKhach', 'v2');
      expect(def.lifesteal).toBeUndefined();
      expect(def.leech).toEqual({ chance: 0.25, ratio: 0.5 });
      const w = mk('kiemKhach', 'bachPhong');
      w.fighters[0]!.hp = 500;
      rolls(0);
      const ev = hitNow(w, 0, 1, 100);
      expect(w.fighters[0]!.hp).toBe(550);
      expect(procEvents(ev, 'hutMau')[0]!.heal).toBe(50);
    });
    it('Tái Sinh: 15% to come back with 100 HP when a hit would kill', () => {
      const w = mk('bachPhong', 'kiemKhach');
      w.fighters[1]!.hp = 10;
      rolls(NEVER, NEVER, 0);
      const ev = hitNow(w, 0, 1, 500);
      expect(w.fighters[1]!.hp).toBe(100);
      expect(w.fighters[1]!.state).not.toBe('dead');
      expect(procEvents(ev, 'taiSinh')).toHaveLength(1);
      const w2 = mk('bachPhong', 'kiemKhach');
      w2.fighters[1]!.hp = 10;
      rolls(NEVER);
      hitNow(w2, 0, 1, 500);
      expect(w2.fighters[1]!.state).toBe('dead');
    });
    it('Khí Nộ: 20% on a landed hit while not in Nộ adds 2 to the own Nộ counter', () => {
      const w = mk('kiemKhach', 'bachPhong');
      rolls(0);
      const ev = hitNow(w, 0, 1, 100);
      expect(w.fighters[0]!.rageHits).toBe(2);
      expect(procEvents(ev, 'khiNo')).toHaveLength(1);
      w.fighters[0]!.rageHits = 39;
      hitNow(w, 0, 1, 100);
      expect(w.fighters[0]!.rageTicks).toBeGreaterThan(0);
      expect(w.fighters[0]!.rageHits).toBe(0);
    });
  });

  describe('Cung thủ', () => {
    it('Khiên Khí absorbs 40% of damage (16s), the overflow goes to HP', () => {
      const w = mk('thietThuong', 'cungThu');
      rolls(NEVER);
      const e = hitNow(w, 0, 1, 100);
      const a = w.fighters[1]!;
      expect(a.shield).toBe(350 - 40);
      expect(a.hp).toBe(750 - 60);
      expect(hitEvents(e)[0]!.dmg).toBe(100);
      expect(procEvents(e, 'khienKhi')[0]!.dmg).toBe(40);
      a.shield = 10;
      hitNow(w, 0, 1, 100);
      expect(a.shield).toBe(0);
      expect(a.hp).toBe(750 - 60 - 90);
      const hp = a.hp;
      hitNow(w, 0, 1, 100);
      expect(a.hp).toBe(hp - 100); // no shield: all to HP
    });
    it('shield regenerates 25/s (x1.2 in Nộ) and is full again after a round reset', () => {
      const w = mk('thietThuong', 'cungThu');
      const a = w.fighters[1]!;
      a.shield = 0;
      run(w, 60);
      expect(a.shield).toBeCloseTo(25, 6);
      a.shield = 0;
      a.rageTicks = 600;
      run(w, 60);
      expect(a.shield).toBeCloseTo(30, 6);
      a.rageTicks = 0;
      a.shield = 349.9;
      run(w, 60);
      expect(a.shield).toBe(350);
    });
    it('Hồi Khiên: 20% to refill the shield when hit while it is below 50%', () => {
      const w = mk('thietThuong', 'cungThu');
      const a = w.fighters[1]!;
      a.shield = 100;
      rolls(0);
      const e = hitNow(w, 0, 1, 100);
      expect(a.shield).toBe(350);
      expect(procEvents(e, 'hoiKhien')).toHaveLength(1);
      a.shield = 200; // 57% >= 50%: no roll
      rolls(0);
      const e2 = hitNow(w, 0, 1, 100);
      expect(procEvents(e2, 'hoiKhien')).toHaveLength(0);
      expect(a.shield).toBe(160);
    });
    it('Hồi Huyết: below 50% HP, 20% to heal 50% of the damage taken (max 300)', () => {
      const w = mk('thietThuong', 'cungThu');
      const a = w.fighters[1]!;
      a.hp = 300;
      rolls(0);
      hitNow(w, 0, 1, 100);
      expect(a.hp).toBe(300 - 60 + 50);
      const w2 = mk('thietThuong', 'cungThu');
      const b = w2.fighters[1]!;
      b.maxHp = 5000;
      b.hp = 2000;
      rolls(0);
      hitNow(w2, 0, 1, 1000);
      expect(b.hp).toBe(2000 - 650 + 300);
      const w3 = mk('thietThuong', 'cungThu');
      w3.fighters[1]!.hp = 600; // >= 50%: nothing
      rolls(0);
      hitNow(w3, 0, 1, 100);
      expect(w3.fighters[1]!.hp).toBe(600 - 60);
    });
    it('Uất Khí: +1 point per 40% on being hit (max 3); 3 points are spent by the next cast for +40%', () => {
      const w = mk('thietThuong', 'cungThu');
      rolls(0);
      for (let i = 0; i < 5; i += 1) hitNow(w, 0, 1, 1);
      expect(w.fighters[1]!.uatKhi).toBe(3);
      const base = (): World => {
        const x = mk('cungThu', 'bachPhong');
        x.fighters[1]!.hp = x.fighters[1]!.maxHp = 9999;
        return x;
      };
      rolls(NEVER);
      const without = totalDmg(run(base(), 200, cast('lienTien')));
      const w2 = base();
      w2.fighters[0]!.uatKhi = 3;
      rolls(NEVER);
      const ev = run(w2, 200, cast('lienTien'));
      expect(totalDmg(ev) - without).toBe(120);
      expect(w2.fighters[0]!.uatKhi).toBe(0);
      expect(procEvents(ev, 'uatKhi').length).toBeGreaterThan(0);
      const w3 = base();
      w3.fighters[0]!.uatKhi = 2; // not enough points: nothing is spent
      rolls(NEVER);
      expect(totalDmg(run(w3, 200, cast('lienTien')))).toBe(without);
      expect(w3.fighters[0]!.uatKhi).toBe(2);
    });
    it('Quần Chiến: +6% base per living enemy within 7m, max 5 enemies (+30%)', () => {
      const dmgFor = (enemies: number, far = 0): number => {
        const list: FighterInit[] = [{ id: 0, teamId: 0, x: 0, z: 0, characterId: 'cungThu' }];
        for (let i = 0; i < enemies; i += 1) list.push({ id: 1 + i, teamId: 1, x: 5, z: i * 0.5, characterId: 'bachPhong' });
        for (let i = 0; i < far; i += 1) list.push({ id: 20 + i, teamId: 1, x: 12, z: i, characterId: 'bachPhong' });
        const w = mkMany(list as [FighterInit, FighterInit, ...FighterInit[]]);
        for (const f of w.fighters) {
          f.maxHp = f.hp = 9999;
        }
        w.fighters[0]!.targetId = 1;
        rolls(NEVER);
        const ev = run(w, 200, cast('lienTien'));
        return hitEvents(ev).filter((h) => h.targetId === 1 && !h.evaded).reduce((a, h) => a + h.dmg, 0);
      };
      expect(dmgFor(1)).toBe(300 + 18);
      expect(dmgFor(3)).toBe(300 + 54);
      expect(dmgFor(5)).toBe(300 + 90);
      expect(dmgFor(7)).toBe(300 + 90); // capped at 5 enemies
      expect(dmgFor(1, 3)).toBe(300 + 18); // enemies beyond 7m do not count
    });
    it('F1 procs Cường Tiễn +40%, Lôi Tiễn +40%, Huyết Tiễn +20% max HP (150), Khắc Chế +20% only vs Kiếm khách', () => {
      const base = (target: string): World => {
        const w = mk('cungThu', target);
        w.fighters[1]!.hp = w.fighters[1]!.maxHp = 9999;
        return w;
      };
      const def = getCharacter('cungThu', 'v2');
      expect(def.procs.map((p) => [p.id, p.chance])).toEqual([
        ['cuongTien', 0.35], ['loiTien', 0.25], ['huyetTien', 0.2], ['khacChe', 0.2],
      ]);
      rolls(NEVER);
      setForcedProcs(['cuongTien']);
      // +18: Quần Chiến counts the one enemy within 7m (6% of 300).
      expect(totalDmg(run(base('bachPhong'), 200, cast('lienTien')))).toBe(300 + 18 + 120);
      setForcedProcs(['loiTien']);
      expect(totalDmg(run(base('bachPhong'), 200, cast('lienTien')))).toBe(300 + 18 + 120);
      setForcedProcs(['huyetTien']);
      expect(totalDmg(run(base('bachPhong'), 200, cast('lienTien')))).toBe(300 + 18 + 150);
      setForcedProcs(['khacChe']);
      expect(totalDmg(run(base('kiemKhach'), 200, cast('lienTien')))).toBe(300 + 18 + 60);
      expect(totalDmg(run(base('bachPhong'), 200, cast('lienTien')))).toBe(300 + 18);
    });
    it('Khắc Chế: 20% to take 15% less from Đao khách only', () => {
      const w = mk('daoKhach', 'cungThu');
      const a = w.fighters[1]!;
      a.shield = 0;
      rolls(0);
      const e = hitNow(w, 0, 1, 100);
      expect(hitEvents(e)[0]!.dmg).toBe(85);
      const w2 = mk('thietThuong', 'cungThu');
      w2.fighters[1]!.shield = 0;
      rolls(0);
      expect(hitEvents(hitNow(w2, 0, 1, 100))[0]!.dmg).toBe(100);
    });
  });

  describe('Đại Phu', () => {
    const setup = (): World => {
      const w = mk('daiPhu', 'bachPhong');
      w.fighters[1]!.hp = w.fighters[1]!.maxHp = 9999;
      return w;
    };
    it('Thần Chưởng base 200 with the same 180-tick cast; Chân Vũ +200%; Diệu Thủ +35%, Song Diệu +70% instead', () => {
      expect(THAN_CHUONG_SKILL.duration).toBe(180);
      rolls(NEVER);
      expect(totalDmg(run(setup(), 220, cast('thanChuong')))).toBe(200);
      setForcedProcs(['daiChanVu']);
      expect(totalDmg(run(setup(), 220, cast('thanChuong')))).toBe(200 + 400);
      setForcedProcs(['dieuThu']);
      expect(totalDmg(run(setup(), 220, cast('thanChuong')))).toBe(200 + 70);
      setForcedProcs(['dieuThu', 'songDieu']);
      expect(totalDmg(run(setup(), 220, cast('thanChuong')))).toBe(200 + 140);
      const def = getCharacter('daiPhu', 'v2');
      expect(def.procs.find((p) => p.id === 'daiChanVu')!.chance).toBe(0.2);
      expect(def.procs.find((p) => p.id === 'dieuThu')!.chance).toBe(0.3);
      expect(def.procs.find((p) => p.id === 'songDieu')!.upgradeOf).toBe('dieuThu');
      expect(def.procs.some((p) => p.id === 'daiBaoKich')).toBe(false);
    });
    it('v1 Thần Chưởng stays 175', () => {
      const w = mk('daiPhu', 'bachPhong', 'v1');
      w.fighters[1]!.hp = w.fighters[1]!.maxHp = 9999;
      rolls(NEVER);
      expect(totalDmg(run(w, 220, cast('thanChuong')))).toBe(175);
    });
    it('Hồi Xuân Trận gives +80 max HP (v1 +50)', () => {
      for (const [bal, bonus] of [['v2', 80], ['v1', 50]] as const) {
        const w = mkMany([
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
          { id: 1, teamId: 1, x: 20, z: 0, characterId: 'bachPhong' },
          { id: 2, teamId: 0, x: 1, z: 0, characterId: 'bachPhong' },
        ], bal);
        run(w, 62);
        expect(w.fighters[2]!.hoiXuanTicks).toBeGreaterThan(0);
        expect(w.fighters[2]!.maxHp).toBe(850 + bonus);
        w.fighters[2]!.hoiXuanTicks = 1;
        w.fighters[2]!.x = 18;
        run(w, 2);
        expect(w.fighters[2]!.maxHp).toBe(850);
      }
    });
    it('Ảo Ảnh: 15% to dodge a hit completely, with no Kiếm khách buff', () => {
      const w = mk('thietThuong', 'daiPhu');
      rolls(0);
      const e = hitNow(w, 0, 1, 100);
      expect(hitEvents(e)[0]!.evaded).toBe(true);
      expect(w.fighters[1]!.hp).toBe(900);
      expect(w.fighters[1]!.dodgeBuff).toBe(0);
      expect(w.fighters[1]!.tuKiem).toBe(0);
      expect(procEvents(e, 'aoAnh')).toHaveLength(1);
      expect(getCharacter('daiPhu', 'v2').dodge).toMatchObject({ mode: 'hit', chance: 0.15 });
    });
    it('Tỉnh Nộ: 8% to enter Nộ immediately when hit while not in Nộ', () => {
      const w = mk('bachPhong', 'daiPhu');
      rolls(NEVER, 0);
      const e = hitNow(w, 0, 1, 50);
      expect(w.fighters[1]!.rageTicks).toBeGreaterThan(0);
      expect(w.fighters[1]!.rageHits).toBe(0);
      expect(procEvents(e, 'tinhNo')).toHaveLength(1);
      expect(e.some((x) => x.type === 'rageStart')).toBe(true);
    });
  });

  describe('Ninja', () => {
    const setup = (): World => {
      const w = mk('ninja', 'bachPhong');
      w.fighters[1]!.hp = w.fighters[1]!.maxHp = 9999;
      return w;
    };
    it('F1 procs form one exclusive group: Nộ Kích 18% +200%, Bạo Kích 22% +100% (Liên Sát -> x3), Ám Ảnh 25% x2', () => {
      const def = getCharacter('ninja', 'v2');
      expect(def.procs.filter((p) => p.group === 'exclusive').map((p) => [p.id, p.chance])).toEqual([
        ['noKich', 0.18], ['ninjaBaoKich', 0.22], ['amAnhSatKich', 0.25],
      ]);
      expect(def.procs.find((p) => p.id === 'lienSat')).toMatchObject({ chance: 0.25, upgradeOf: 'ninjaBaoKich' });
      rolls(NEVER);
      setForcedProcs(['noKich']);
      expect(totalDmg(run(setup(), 80, cast('nhatKich')))).toBe(160 + 320);
      setForcedProcs(['ninjaBaoKich']);
      expect(totalDmg(run(setup(), 80, cast('nhatKich')))).toBe(160 + 160);
      setForcedProcs(['ninjaBaoKich', 'lienSat']);
      expect(totalDmg(run(setup(), 80, cast('nhatKich')))).toBe(160 * 3);
      setForcedProcs(['amAnhSatKich']);
      expect(totalDmg(run(setup(), 80, cast('nhatKich')))).toBe(320);
      // Exclusive roll: only one of the three fires.
      const w = setup();
      setForcedProcs(null);
      rolls(0.1);
      const out = rollProcs(w, w.fighters[0]!, 'nhatKich');
      expect(out.filter((id) => id !== 'lienSat')).toEqual(['noKich']);
    });
    it('Bạo Độc: poisoned targets take +7% damage', () => {
      const w = mk('thietThuong', 'bachPhong');
      w.fighters[1]!.poisonTicks = 100;
      rolls(NEVER);
      expect(hitEvents(hitNow(w, 0, 1, 100))[0]!.dmg).toBe(107);
      const w1 = mk('thietThuong', 'bachPhong', 'v1');
      w1.fighters[1]!.poisonTicks = 100;
      expect(hitEvents(hitNow(w1, 0, 1, 100))[0]!.dmg).toBe(100);
    });
    it('Nhu Thân 20% for -30%; Hồi Khí 15% heals 20% of the damage taken', () => {
      const w = mk('bachPhong', 'ninja');
      w.fighters[1]!.hp = 400;
      rolls(0);
      const e = hitNow(w, 0, 1, 100);
      expect(hitEvents(e)[0]!.dmg).toBe(70);
      expect(w.fighters[1]!.hp).toBe(400 - 70 + 14);
      expect(procEvents(e, 'nhuThan')).toHaveLength(1);
      expect(procEvents(e, 'hoiKhi')[0]!.heal).toBe(14);
    });
  });

  describe('Quyền sư', () => {
    const setup = (): World => {
      const w = mk('quyenSu', 'bachPhong');
      w.fighters[1]!.hp = w.fighters[1]!.maxHp = 9999;
      return w;
    };
    it('Nộ Chưởng +30% (+60% in Nộ); Chân Vũ F2 +45% needs combo, F3 +100%', () => {
      rolls(NEVER);
      setForcedProcs(['noChuong']);
      expect(totalDmg(run(setup(), 120, cast('quyenLien')))).toBe(200 + 60);
      const w = setup();
      w.fighters[0]!.rageTicks = 900;
      const raged = totalDmg(run(w, 120, cast('quyenLien')));
      expect(raged).toBe(Math.round(200 * 1.4 * 1.1) + 120);
      setForcedProcs(['chanVu']);
      expect(totalDmg(run(setup(), 120, cast('quyenLien')))).toBe(200 + 90);
      const wc = setup();
      wc.fighters[0]!.combo = 0;
      const procs0 = (() => {
        rolls(0);
        setForcedProcs(null);
        return rollProcs(wc, wc.fighters[0]!, 'quyenLien');
      })();
      expect(procs0).toContain('noChuong');
      expect(procs0).not.toContain('chanVu'); // no combo yet
      wc.fighters[0]!.combo = 1;
      expect(rollProcs(wc, wc.fighters[0]!, 'quyenLien')).toContain('chanVu');
      rolls(NEVER);
      const wd = setup();
      wd.fighters[0]!.combo = 5;
      setForcedProcs(['chanVu']);
      const total = totalDmg(run(wd, 120, cast('chuong')));
      expect(total).toBe(250 + 750 + 250); // 250 base + combo 5 (+300%) + Chân Vũ +100%
    });
    it('Nộ Chưởng on F3 at combo 4-5 is 55% (v1 65%)', () => {
      const w = setup();
      w.fighters[0]!.combo = 4;
      setForcedProcs(null);
      rolls(0.6);
      expect(rollProcs(w, w.fighters[0]!, 'chuong')).not.toContain('noChuong');
      rolls(0.54);
      expect(rollProcs(w, w.fighters[0]!, 'chuong')).toContain('noChuong');
      const w1 = mk('quyenSu', 'bachPhong', 'v1');
      w1.fighters[0]!.combo = 4;
      rolls(0.6);
      expect(rollProcs(w1, w1.fighters[0]!, 'chuong')).toContain('noChuong');
    });
    it('Khóa Chân: 35% to root a target for 120 ticks when the attack is dodged', () => {
      const w = mk('quyenSu', 'kiemKhach');
      rolls(0); // dodge and Khóa Chân both succeed
      const e = hitNow(w, 0, 1, 100);
      expect(hitEvents(e)[0]!.evaded).toBe(true);
      expect(w.fighters[1]!.rootTicks).toBe(120);
      expect(procEvents(e, 'khoaChan')).toHaveLength(1);
      const w2 = mk('quyenSu', 'kiemKhach');
      rolls(0, NEVER);
      hitNow(w2, 0, 1, 100);
      expect(w2.fighters[1]!.rootTicks).toBe(0);
    });
    it('Thiết Cốt 15% ignores a hit; Kim Thân 25% -30% when the hit is above half of current HP; Hộ Thể 15% -20%', () => {
      const w = mk('bachPhong', 'quyenSu');
      rolls(0); // Thiết Cốt
      const e = hitNow(w, 0, 1, 600);
      expect(w.fighters[1]!.hp).toBe(1150);
      expect(hitEvents(e)).toHaveLength(0);
      expect(procEvents(e, 'thietCot')).toHaveLength(1);
      const w2 = mk('bachPhong', 'quyenSu');
      rolls(NEVER, 0, NEVER); // Thiết Cốt fails, Kim Thân fires, Hộ Thể fails
      expect(hitEvents(hitNow(w2, 0, 1, 700))[0]!.dmg).toBe(490);
      const w3 = mk('bachPhong', 'quyenSu');
      rolls(NEVER, 0); // small hit: Kim Thân is not rolled, Hộ Thể gets the second draw
      expect(hitEvents(hitNow(w3, 0, 1, 100))[0]!.dmg).toBe(80);
      const w4 = mk('bachPhong', 'quyenSu');
      rolls(NEVER, 0, 0); // both reductions stack multiplicatively
      expect(hitEvents(hitNow(w4, 0, 1, 700))[0]!.dmg).toBe(Math.round(700 * 0.7 * 0.8));
    });
    it('every hit taken counts 1.5 toward Nộ; in Nộ +10% dealt and -10% taken', () => {
      const w = mk('bachPhong', 'quyenSu');
      rolls(NEVER);
      hitNow(w, 0, 1, 1);
      hitNow(w, 0, 1, 1);
      expect(w.fighters[1]!.rageHits).toBe(3);
      for (let i = 0; i < 25; i += 1) hitNow(w, 0, 1, 1);
      expect(w.fighters[1]!.rageTicks).toBeGreaterThan(0); // 27 x 1.5 = 40.5 >= 40 (26 x 1.5 = 39 is not)
      expect(w.fighters[1]!.rageHits).toBe(0);
      const w2 = mk('bachPhong', 'quyenSu');
      w2.fighters[1]!.rageTicks = 100;
      rolls(NEVER);
      expect(hitEvents(hitNow(w2, 0, 1, 100))[0]!.dmg).toBe(Math.round(100 * 0.7 * 0.9));
      const w3 = mk('quyenSu', 'bachPhong');
      w3.fighters[0]!.rageTicks = 100;
      expect(hitEvents(hitNow(w3, 0, 1, 100))[0]!.dmg).toBe(Math.round(100 * 1.4 * 1.1));
    });
  });

  describe('Bách Phong and v1 stay the same', () => {
    it('Bách Phong is the v1 definition plus Cấm Dược (16s) in v2', () => {
      const { onHit, ...rest } = getCharacter('bachPhong', 'v2');
      expect(onHit?.map((d) => d.id)).toEqual(['camDuoc']);
      expect(rest).toEqual(getCharacter('bachPhong', 'v1'));
    });
    it('v1 characters have none of the v2 fields', () => {
      for (const id of ['thietThuong', 'kiemKhach', 'cungThu', 'ninja', 'quyenSu', 'daoKhach', 'daiPhu', 'bachPhong']) {
        const c = getCharacter(id);
        expect(c.maxShield).toBeUndefined();
        expect(c.defenses).toBeUndefined();
        expect(c.healOnHit).toBeUndefined();
        expect(c.leech).toBeUndefined();
        expect(c.dodgePunish).toBeUndefined();
        expect(c.rage).toBeUndefined();
      }
    });
  });

  describe('popups and text', () => {
    const NEW_PROCS: Record<string, string> = {
      lietPhong: 'Liệt Phong', thietBich: 'Thiết Bích', chanVu: 'Chân Vũ', phanChan: 'Phản Chấn', kiemKhi: 'Kiếm Khí',
      tuKiem: 'Tụ Kiếm', hoThe: 'Hộ Thể', taiSinh: 'Tái Sinh', khiNo: 'Khí Nộ', khienKhi: 'Khiên Khí',
      hoiKhien: 'Hồi Khiên', hoiHuyet: 'Hồi Huyết', uatKhi: 'Uất Khí', quanChien: 'Quần Chiến', cuongTien: 'Cường Tiễn',
      loiTien: 'Lôi Tiễn', huyetTien: 'Huyết Tiễn', khacChe: 'Khắc Chế', dieuThu: 'Diệu Thủ', songDieu: 'Song Diệu',
      aoAnh: 'Ảo Ảnh', tinhNo: 'Tỉnh Nộ', lienSat: 'Liên Sát', nhuThan: 'Nhu Thân', hoiKhi: 'Hồi Khí', kimThan: 'Kim Thân',
      thietCot: 'Thiết Cốt',
    };
    it('every new ability has a popup name and colour', () => {
      for (const [id, name] of Object.entries(NEW_PROCS)) {
        expect(t(`proc.${id}`)).toBe(name);
        expect(PROC_COLORS[id], id).toBeTruthy();
      }
    });
    it('every proc / defense / heal id used by a v2 character has a name', () => {
      const ids = new Set<string>();
      for (const c of Object.values(CHARACTERS_V2)) {
        c.procs.forEach((p) => ids.add(p.id));
        c.defenses?.forEach((d) => ids.add(d.id));
        c.healOnHit?.forEach((d) => ids.add(d.id));
        if (c.shield) {
          ids.add(c.shield.id);
          ids.add(c.shield.refill.id);
        }
        if (c.uatKhi) ids.add(c.uatKhi.id);
        if (c.quanChien) ids.add(c.quanChien.id);
        if (c.rageGain) ids.add(c.rageGain.id);
        if (c.rageOnHit) ids.add(c.rageOnHit.id);
        if (c.dodgePunish) ids.add(c.dodgePunish.id);
        if (c.reflect?.boost) ids.add(c.reflect.boost.id);
        if (c.undying) ids.add(c.undying.procId ?? 'batTu');
        if (c.dodge?.procId) ids.add(c.dodge.procId);
        c.onHit?.forEach((d) => ids.add(d.id)); // 16s
      }
      for (const id of ids) {
        expect(t(`proc.${id}`), id).not.toBe(`proc.${id}`);
        expect(PROC_COLORS[id], id).toBeTruthy();
      }
    });
    it('v2 character info and skill descriptions exist for every character', () => {
      for (const id of ['thietThuong', 'kiemKhach', 'cungThu', 'ninja', 'quyenSu', 'daoKhach', 'daiPhu']) {
        expect(t(`charinfo.v2.${id}.pass`), id).not.toBe(`charinfo.v2.${id}.pass`);
      }
      expect(tBalance('skilldesc.thanChuong', 'v2')).toContain('200');
      expect(tBalance('skilldesc.thanChuong', 'v1')).toContain('175');
      expect(tBalance('skilldesc.thanChuong', undefined)).toContain('175');
      expect(tBalance('charinfo.cungThu.pass', 'v2')).toContain('Khiên Khí');
      expect(tBalance('charinfo.cungThu.pass', 'v1')).not.toContain('Khiên Khí');
      // lines without a v2 entry fall back to the v1 text (16s: Bách Phong's passive line now also mentions Cấm Dược)
      expect(tBalance('charinfo.bachPhong.pass', 'v2')).toContain('Cấm Dược');
      expect(tBalance('charinfo.bachPhong.f1', 'v2')).toBe(t('charinfo.bachPhong.f1'));
    });
  });
});
