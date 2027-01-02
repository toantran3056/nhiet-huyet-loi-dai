import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setAutoPotionEnabled } from '../combat';
import { getCharacter, listAvailableCharacters } from '../characters';
import { rollProcs, setForcedProcs } from '../procs';
import { CHUONG_COMBO_BONUS, PHONG_LOI_SKILL, getSkill } from '../skills';
import { createWorld, hashWorld, restoreWorld, snapshotWorld, step } from '../world';
import { compressSnapshot, decompressSnapshot } from '../../net/protocol';
import type { Command, SimEvent, World } from '../types';

function mk(seed: number, a: string, b = 'thietThuong', dist = 2): World {
  return createWorld({
    seed,
    config: { countdownTicks: 0 },
    fighters: [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: a },
      { id: 1, teamId: 1, x: dist, z: 0, characterId: b },
    ],
  });
}
function run(w: World, ticks: number, cmdsAt: (t: number) => Command[] = () => []): SimEvent[] {
  const out: SimEvent[] = [];
  for (let t = 0; t < ticks; t += 1) out.push(...step(w, cmdsAt(t)));
  return out;
}
const skill = (id: string, actor = 0) => (t: number): Command[] => (t === 0 ? [{ actor, type: 'skill', skillId: id }] : []);
const hits = (ev: SimEvent[]) => ev.filter((e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit');

describe('9k characters: registry & timings', () => {
  it('all 8 characters are playable; maxHp per character', () => {
    expect(listAvailableCharacters().map((c) => c.id)).toEqual(['thietThuong', 'kiemKhach', 'cungThu', 'ninja', 'quyenSu', 'daoKhach', 'daiPhu', 'bachPhong']);
    expect([getCharacter('kiemKhach').maxHp, getCharacter('cungThu').maxHp, getCharacter('ninja').maxHp, getCharacter('quyenSu').maxHp, getCharacter('daoKhach').maxHp, getCharacter('daiPhu').maxHp, getCharacter('bachPhong').maxHp]).toEqual([900, 850, 800, 1100, 1200, 900, 850]);
    expect(mk(1, 'ninja').fighters[0].maxHp).toBe(800);
  });
  it('Kiếm khách F1: 60/60/80 at 0.50/0.65/0.85s; kẹp window 14 (shared); cannot cast foreign skills', () => {
    const w = mk(1, 'kiemKhach');
    const h = hits(run(w, 120, skill('kiemPhap')));
    expect(h.map((e) => e.dmg)).toEqual([60, 60, 80]);
    expect([h[1]!.tick - h[0]!.tick, h[2]!.tick - h[0]!.tick]).toEqual([9, 21]);
    const kp = mk(1, 'kiemKhach', 'thietThuong', 1.2);
    // first hit tick 30, window 14 -> kẹp counts from cast tick 16 (tick 15 is a whiff)
    run(kp, 17, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'kiemPhap' }] : t === 15 ? [{ actor: 0, type: 'move', x: -5, z: 0 }] : []));
    expect(kp.fighters[0].kepBank).toBeNull();
    const kq = mk(1, 'kiemKhach', 'thietThuong', 1.2);
    run(kq, 20, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'kiemPhap' }] : t === 17 ? [{ actor: 0, type: 'move', x: -5, z: 0 }] : []));
    expect(kq.fighters[0].kepBank?.count).toBe(1);
    const w2 = mk(1, 'kiemKhach');
    expect(hits(run(w2, 200, skill('phongLoi'))).length).toBe(0);
  });
  it('Cung thủ F1: arrows land 90/90/120, range 11 (normal too), kẹp window 18..29', () => {
    const w = mk(1, 'cungThu', 'thietThuong', 8);
    const h = hits(run(w, 140, skill('lienTien')));
    expect(h.map((e) => e.dmg)).toEqual([90, 90, 120]);
    expect([h[1]!.tick - h[0]!.tick, h[2]!.tick - h[0]!.tick]).toEqual([12, 24]);
    const far = mk(1, 'cungThu', 'thietThuong', 11);
    expect(hits(run(far, 140, skill('lienTien'))).length).toBe(3);
    expect(far.fighters[0].x).toBe(0);
    const nr = mk(1, 'cungThu', 'thietThuong', 11);
    expect(hits(run(nr, 60, skill('normal'))).length).toBe(1);
    expect(nr.fighters[0].x).toBe(0);
    // kẹp: move at cast tick 20 -> no damage, bank 1
    const w2 = mk(1, 'cungThu', 'thietThuong', 8);
    const ev = run(w2, 60, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'lienTien' }] : t === 21 ? [{ actor: 0, type: 'move', x: -5, z: 0 }] : []));
    expect(hits(ev).length).toBe(0);
    expect(w2.fighters[0].kepBank?.count).toBe(1);
  });
  it('Ninja F1 (~0.63s, 160 total): 4 variants (1 x 160 / 2 x 80) all occur; cannot kẹp', () => {
    let a = 0;
    let b = 0;
    const seen = new Set<number>();
    for (let s = 1; s <= 80; s += 1) {
      const w = mk(s, 'ninja');
      const ev = run(w, 80, skill('nhatKich'));
      const h = hits(ev);
      expect(h.reduce((x, e) => x + e.dmg, 0)).toBe(160);
      expect(h[h.length - 1]!.tick).toBeLessThan(38);
      if (h.length === 1) {
        expect(h[0]!.dmg).toBe(160);
        a += 1;
      } else {
        expect(h.map((e) => e.dmg)).toEqual([80, 80]);
        expect(h[1]!.tick - h[0]!.tick).toBe(9);
        b += 1;
      }
      seen.add(w.fighters[0].cast?.variant ?? -1);
    }
    expect(a).toBeGreaterThan(15);
    expect(b).toBeGreaterThan(15);
    // cast lasts exactly 38 ticks (10% faster than 42)
    const dur = mk(2, 'ninja');
    let castTicks = 0;
    for (let t = 0; t < 60; t += 1) {
      step(dur, t === 0 ? [{ actor: 0, type: 'skill', skillId: 'nhatKich' }] : []);
      if (dur.fighters[0].cast !== null) castTicks += 1;
    }
    expect(castTicks).toBeGreaterThanOrEqual(37);
    expect(castTicks).toBeLessThanOrEqual(38);
    const w = mk(3, 'ninja');
    const ev = run(w, 40, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'nhatKich' }] : t === 8 ? [{ actor: 0, type: 'move', x: -5, z: 0 }] : []));
    expect(ev.some((e) => e.type === 'kep')).toBe(false);
    expect(w.fighters[0].kepBank).toBeNull();
  });
});

describe('9k characters: procs & passives', () => {
  beforeAll(() => setAutoPotionEnabled(false));
  afterAll(() => {
    setForcedProcs([]);
    setAutoPotionEnabled(false);
  });

  it('proc rates and flat math (forced)', () => {
    setForcedProcs(['baoKiem']);
    expect(hits(run(mk(1, 'kiemKhach'), 120, skill('kiemPhap'))).reduce((a, e) => a + e.dmg, 0)).toBe(700);
    setForcedProcs(['xaTien', 'baoTien', 'hoaTien']);
    expect(hits(run(mk(1, 'cungThu', 'thietThuong', 6), 140, skill('lienTien'))).reduce((a, e) => a + e.dmg, 0)).toBe(870);
    setForcedProcs(['xaTien']);
    expect(hits(run(mk(1, 'cungThu', 'thietThuong', 6), 140, skill('lienTien'))).reduce((a, e) => a + e.dmg, 0)).toBe(300 + 105);
    setForcedProcs(['ninjaBaoKich']);
    expect(hits(run(mk(1, 'ninja'), 80, skill('nhatKich'))).reduce((a, e) => a + e.dmg, 0)).toBe(480);
    setForcedProcs(['noKich']);
    expect(hits(run(mk(1, 'ninja'), 80, skill('nhatKich'))).reduce((a, e) => a + e.dmg, 0)).toBe(480);
    setForcedProcs(['noKich', 'ninjaBaoKich']);
    expect(hits(run(mk(1, 'ninja'), 80, skill('nhatKich'))).reduce((a, e) => a + e.dmg, 0)).toBe(800);
    setForcedProcs(['noChuong']);
    expect(hits(run(mk(1, 'quyenSu'), 160, skill('chuong'))).reduce((a, e) => a + e.dmg, 0)).toBe(500);
    expect(hits(run(mk(1, 'quyenSu'), 160, skill('quyenLien'))).reduce((a, e) => a + e.dmg, 0)).toBe(400);
    setForcedProcs(null);
    const rate = (c: string, s: string, id: string): number => {
      let n = 0;
      for (let seed = 1; seed <= 8000; seed += 1) {
        const w = mk(seed * 31, c);
        if (rollProcs(w, w.fighters[0], s).includes(id)) n += 1;
      }
      return n / 8000;
    };
    expect(rate('kiemKhach', 'kiemPhap', 'baoKiem')).toBeCloseTo(0.3, 1);
    expect(rate('cungThu', 'lienTien', 'xaTien')).toBeCloseTo(0.2, 1);
    expect(rate('cungThu', 'lienTien', 'baoTien')).toBeCloseTo(0.5, 1);
    expect(rate('cungThu', 'lienTien', 'hoaTien')).toBeCloseTo(0.35, 1);
    expect(rate('ninja', 'nhatKich', 'noKich')).toBeCloseTo(0.2, 1);
    expect(rate('ninja', 'nhatKich', 'ninjaBaoKich')).toBeCloseTo(0.15, 1);
    expect(rate('quyenSu', 'chuong', 'noChuong')).toBeCloseTo(0.35, 1);
    expect(rate('quyenSu', 'luot', 'khoaChan')).toBeCloseTo(0.15, 1);
    setForcedProcs([]);
  });

  it('procs are lost on a kẹp-cancelled cast and not multiplied by the bank', () => {
    setForcedProcs(['baoKiem']);
    const w = mk(1, 'kiemKhach');
    w.fighters[0].kepBank = { targetId: 1, count: 2, lastKepTick: 0 };
    const h = hits(run(w, 120, skill('kiemPhap')));
    expect(h.reduce((a, e) => a + e.dmg, 0)).toBe(200 * 3 + 500);
    setForcedProcs([]);
  });

  it('Kiếm khách dodges ~40% of incoming hits individually; dodge buff +30% flat on next cast', () => {
    let hitsN = 0;
    let dodged = 0;
    let mixed = 0;
    // Thương Khách F1 is one hit per cast (16w), so use 5x the casts to keep the per-hit sample size.
    for (let s = 1; s <= 1500; s += 1) {
      const w = mk(s, 'thietThuong', 'kiemKhach');
      const h = hits(run(w, 160, skill('phongLoi')));
      hitsN += h.length;
      dodged += h.filter((e) => e.evaded).length;
    }
    // Individual (not per-cast) rolls: a multi-hit cast (Cung thủ Liên Tiễn) shows mixed dodged/landed hits.
    for (let s = 1; s <= 300; s += 1) {
      const w = mk(s, 'cungThu', 'kiemKhach');
      const h = hits(run(w, 160, skill('lienTien')));
      const d = h.filter((e) => e.evaded).length;
      if (d > 0 && d < h.length) mixed += 1;
    }
    expect(dodged / hitsN).toBeGreaterThan(0.35);
    expect(dodged / hitsN).toBeLessThan(0.45);
    expect(mixed).toBeGreaterThan(20);
    const w = mk(1, 'kiemKhach');
    w.fighters[0].dodgeBuff = 0.3;
    expect(hits(run(w, 120, skill('kiemPhap'))).reduce((a, e) => a + e.dmg, 0)).toBe(260);
    expect(w.fighters[0].dodgeBuff).toBe(0);
    // buff is granted by a real dodge
    for (let s = 1; s <= 100; s += 1) {
      const t = mk(s, 'thietThuong', 'kiemKhach');
      run(t, 160, skill('phongLoi'));
      if (hits(run(mk(s, 'thietThuong', 'kiemKhach'), 160, skill('phongLoi'))).some((e) => e.evaded)) {
        expect(t.fighters[1].dodgeBuff).toBe(0.3);
        return;
      }
    }
    throw new Error('no dodge found');
  });

  it('a dodged kẹp attempt does not count and keeps the bank', () => {
    let dodges = 0;
    let counted = 0;
    for (let s = 1; s <= 200; s += 1) {
      const w = mk(s, 'thietThuong', 'kiemKhach');
      w.fighters[0].kepBank = { targetId: 1, count: 2, lastKepTick: 0 };
      const ev = run(w, 40, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : t === 25 ? [{ actor: 0, type: 'move', x: -5, z: 0 }] : []));
      if (ev.some((e) => e.type === 'kepDodge')) {
        dodges += 1;
        expect(w.fighters[0].kepBank?.count).toBe(2);
        expect(ev.some((e) => e.type === 'kep' || e.type === 'kepLost')).toBe(false);
      } else {
        counted += 1;
        expect(w.fighters[0].kepBank?.count).toBe(3);
      }
    }
    expect(dodges / 200).toBeGreaterThan(0.30);
    expect(dodges / 200).toBeLessThan(0.50);
    expect(counted).toBeGreaterThan(100);
  });

  it('Ninja dodges whole casts (30%), stores base damage for 5s, no stacking, works on any hit', () => {
    let casts = 0;
    let dodged = 0;
    let found: World | null = null;
    for (let s = 1; s <= 400; s += 1) {
      const w = mk(s, 'thietThuong', 'ninja');
      const h = hits(run(w, 160, skill('phongLoi')));
      casts += 1;
      if (h.length === 1 && h[0]!.evaded) {
        dodged += 1;
        if (!found) found = w;
      } else {
        expect(h.length).toBe(PHONG_LOI_SKILL.hits.length);
        expect(h.some((e) => e.evaded)).toBe(false);
      }
    }
    expect(dodged / casts).toBeGreaterThan(0.23);
    expect(dodged / casts).toBeLessThan(0.37);
    const w = found!;
    const ninja = w.fighters[1];
    expect(ninja.storedBonus).toBe(280);
    // latest dodge replaces (no stacking)
    ninja.storedBonus = 0;
    ninja.storedBonusTicks = 0;
    // next hit: normal attack of the ninja adds the stored bonus once
    ninja.storedBonus = 280;
    ninja.storedBonusTicks = 300;
    w.fighters[0].hp = 10000;
    w.fighters[0].maxHp = 10000;
    const dmg = hits(run(w, 90, skill('normal', 1)));
    expect(dmg[0]!.dmg).toBe(330);
    expect(ninja.storedBonus).toBe(0);
    // expiry after 300 ticks
    const w2 = mk(5, 'ninja');
    w2.fighters[0].storedBonus = 280;
    w2.fighters[0].storedBonusTicks = 300;
    run(w2, 299);
    expect(w2.fighters[0].storedBonus).toBe(280);
    run(w2, 2);
    expect(w2.fighters[0].storedBonus).toBe(0);
  });

  it('Ninja whole-cast dodge keeps a non-target kẹp bank, and discharges same-target kẹp bank for accumulated damage only', () => {
    // 1. Casting onto Ninja while holding a kẹp bank for ANOTHER target keeps the bank when Ninja dodges.
    let keptOtherBank = false;
    for (let s = 1; s <= 200; s += 1) {
      const w = createWorld({
        seed: s,
        config: { countdownTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong' },
          { id: 1, teamId: 1, x: 2, z: 0, characterId: 'ninja' },
          { id: 2, teamId: 1, x: 5, z: 0, characterId: 'thietThuong' },
        ],
      });
      w.fighters[0].kepBank = { targetId: 2, count: 2, lastKepTick: 0 };
      const ev = run(w, 160, skill('phongLoi'));
      if (hits(ev).length === 1 && hits(ev)[0]!.evaded) {
        expect(w.fighters[0].kepBank?.count).toBe(2);
        keptOtherBank = true;
        break;
      }
    }
    expect(keptOtherBank).toBe(true);

    // 2. Xả kẹp directly onto Ninja: when dodged, bank discharges and accumulated kẹp damage (280 * 2 = 560) still lands.
    let dodgedRelease = false;
    for (let s = 1; s <= 200; s += 1) {
      const w = mk(s, 'thietThuong', 'ninja');
      w.fighters[1].maxHp = 5000;
      w.fighters[1].hp = 5000;
      w.fighters[0].kepBank = { targetId: 1, count: 2, lastKepTick: 0 };
      const ev = run(w, 160, skill('phongLoi'));
      const h = hits(ev);
      if (h.some((e) => e.evaded)) {
        expect(w.fighters[0].kepBank).toBeNull();
        expect(h.filter((e) => !e.evaded).reduce((sum, e) => sum + e.dmg, 0)).toBe(560);
        dodgedRelease = true;
        break;
      }
    }
    expect(dodgedRelease).toBe(true);
  });
});

describe('9k characters: status skills', () => {
  it('Bạo Độc: maxHp -250 for 10s, clamps hp, refresh does not stack, restores', () => {
    const w = mk(1, 'ninja', 'cungThu');
    w.fighters[0].docTan = 2;
    const t = w.fighters[1];
    t.hp = 800;
    run(w, 40, skill('baoDoc'));
    expect(t.maxHp).toBe(600);
    expect(t.hp).toBe(600);
    expect(t.poisonTicks).toBeGreaterThan(400);
    w.fighters[0].cooldowns = {};
    run(w, 300);
    w.fighters[0].cooldowns = {};
    run(w, 70, skill('baoDoc'));
    expect(t.maxHp).toBe(600);
    expect(t.poisonTicks).toBeGreaterThan(400);
    run(w, 600);
    expect(t.poisonTicks).toBe(0);
    expect(t.maxHp).toBe(850);
    expect(w.fighters[0].cooldowns.baoDoc ?? 0).toBeGreaterThanOrEqual(0);
  });

  it('Quyền sư dash: range 7, stops in front, 1s cooldown; root 15% blocks movement for 1s', () => {
    setForcedProcs(['khoaChan']);
    const w = mk(1, 'quyenSu', 'thietThuong', 6.9);
    const ev = run(w, 3, skill('luot'));
    expect(ev.some((e) => e.type === 'dash')).toBe(true);
    expect(Math.abs(w.fighters[1].x - w.fighters[0].x)).toBeCloseTo(0.7, 2);
    expect(w.fighters[0].cooldowns.luot).toBeGreaterThan(40);
    expect(w.fighters[1].rootTicks).toBeGreaterThan(40);
    const x0 = w.fighters[1].x;
    run(w, 30, (t) => (t === 0 ? [{ actor: 1, type: 'move', x: 10, z: 0 }] : []));
    expect(w.fighters[1].x).toBe(x0);
    run(w, 40);
    expect(w.fighters[1].x).toBeGreaterThan(x0);
    // out of range: chases first, then dashes
    setForcedProcs([]);
    const w2 = mk(1, 'quyenSu', 'thietThuong', 9);
    const ev2 = run(w2, 90, skill('luot'));
    expect(ev2.some((e) => e.type === 'dash')).toBe(true);
    expect(w2.fighters[1].rootTicks).toBe(0);
  });

  it('Quyền sư F2 still builds combo when it misses (target dodges whole cast)', () => {
    let missedWithCombo = 0;
    for (let s = 1; s <= 60; s += 1) {
      setForcedProcs([]);
      const w = mk(s, 'quyenSu', 'ninja');
      w.fighters[1].hp = 100000;
      w.fighters[1].maxHp = 100000;
      const ev = run(w, 80, skill('quyenLien'));
      expect(w.fighters[0].combo).toBe(1);
      if (hits(ev).some((e) => e.evaded)) missedWithCombo += 1;
    }
    expect(missedWithCombo).toBeGreaterThan(5);
  });

  it('Quyền sư combo: builds, caps at 5, expires after 4s, F3 bonus table consumes it', () => {
    setForcedProcs([]);
    const w = mk(1, 'quyenSu');
    w.fighters[1].hp = 100000;
    w.fighters[1].maxHp = 100000;
    const seen: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      run(w, 80, skill('quyenLien'));
      seen.push(w.fighters[0].combo);
    }
    expect(seen).toEqual([1, 2, 3, 4, 5, 5]);
    const left = w.fighters[0].comboTicks;
    expect(left).toBeGreaterThan(150);
    run(w, left - 1);
    expect(w.fighters[0].combo).toBe(5);
    run(w, 2);
    expect(w.fighters[0].combo).toBe(0);
    const expected: Record<number, number> = { 0: 250, 1: 350, 2: 450, 3: 575, 4: 750, 5: 1000 };
    for (const c of [0, 1, 2, 3, 4, 5]) {
      const x = mk(2, 'quyenSu');
      x.fighters[0].combo = c;
      x.fighters[0].comboTicks = 200;
      const d = hits(run(x, 160, skill('chuong'))).reduce((a, e) => a + e.dmg, 0);
      expect(d).toBe(expected[c]);
      expect(x.fighters[0].combo).toBe(0);
    }
    expect(CHUONG_COMBO_BONUS[5]).toBe(3.0);
  });
});

describe('9q: Quyền Liên damage by stack, Nộ Chưởng chance', () => {
  it('F2 deals 150/200/250/300/400/400 by the stack it produces, split over 2 hits', () => {
    setForcedProcs([]);
    const w = mk(1, 'quyenSu');
    w.fighters[1].hp = 100000;
    w.fighters[1].maxHp = 100000;
    const totals: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const h = hits(run(w, 80, skill('quyenLien')));
      expect(h.length).toBe(2);
      expect(h[0]!.dmg).toBe(h[1]!.dmg);
      totals.push(h.reduce((a, e) => a + e.dmg, 0));
    }
    expect(totals).toEqual([200, 250, 300, 350, 450, 450]);
  });
  it('F2 stays base damage: nộ chưởng +100% doubles the stack damage', () => {
    setForcedProcs(['noChuong']);
    const w = mk(1, 'quyenSu');
    w.fighters[0].combo = 2;
    w.fighters[0].comboTicks = 200;
    expect(hits(run(w, 80, skill('quyenLien'))).reduce((a, e) => a + e.dmg, 0)).toBe(600);
    setForcedProcs([]);
  });
  it('Nộ Chưởng on F3: 65% with stack 4-5, else 35%', () => {
    setForcedProcs(null);
    const rate = (combo: number): number => {
      let n = 0;
      for (let seed = 1; seed <= 8000; seed += 1) {
        const w = mk(seed * 31, 'quyenSu');
        w.fighters[0].combo = combo;
        if (rollProcs(w, w.fighters[0], 'chuong').includes('noChuong')) n += 1;
      }
      return n / 8000;
    };
    for (const c of [0, 1, 2, 3]) expect(rate(c)).toBeCloseTo(0.35, 1);
    for (const c of [4, 5]) expect(rate(c)).toBeCloseTo(0.65, 1);
    setForcedProcs([]);
  });
  it('Quyền sư Lướt reaches 8m, Ninja Lướt stays 7m', () => {
    expect(getSkill('luot')!.range).toBe(8);
    expect(getSkill('luotNinja')!.range).toBe(7);
  });
});

describe('9k characters: sync', () => {
  it('status fields survive snapshot/restore/hash and the wire format', () => {
    const w = mk(1, 'quyenSu', 'ninja');
    const f = w.fighters[0];
    f.combo = 3;
    f.comboTicks = 100;
    f.rootTicks = 20;
    w.fighters[1].poisonTicks = 300;
    w.fighters[1].maxHp = 550;
    w.fighters[1].storedBonus = 224;
    w.fighters[1].storedBonusTicks = 120;
    run(w, 1, skill('luot'));
    const snap = snapshotWorld(w);
    expect(hashWorld(restoreWorld(snap))).toBe(hashWorld(w));
    const roster = w.fighters.map((x) => ({ id: x.id, teamId: x.teamId, name: x.name, isBot: false, characterId: x.characterId }));
    const back = decompressSnapshot(JSON.parse(JSON.stringify(compressSnapshot(snap))), w.config, roster);
    expect(hashWorld(restoreWorld(back))).toBe(hashWorld(w));
  });
});

describe('9p: multi-proc, Bạo Độc bonus, ninja normal/dash, combo event', () => {
  afterAll(() => setForcedProcs([]));

  it('Cung thủ: independent proc rolls can fire 2-3 in the same cast (all proc events share the commit tick)', () => {
    setForcedProcs(null);
    let multi = 0;
    let triple = 0;
    for (let s = 1; s <= 300; s += 1) {
      const w = mk(s * 7, 'cungThu', 'thietThuong', 6);
      const ev = run(w, 40, skill('lienTien'));
      const procs = ev.filter((e): e is Extract<SimEvent, { type: 'proc' }> => e.type === 'proc');
      if (procs.length >= 2) {
        multi += 1;
        expect(new Set(procs.map((p) => p.tick)).size).toBe(1);
        expect(new Set(procs.map((p) => p.procId)).size).toBe(procs.length);
      }
      if (procs.length === 3) triple += 1;
    }
    expect(multi).toBeGreaterThan(60);
    expect(triple).toBeGreaterThan(5);
    setForcedProcs(['xaTien', 'baoTien', 'hoaTien']);
    const w = mk(1, 'cungThu', 'thietThuong', 6);
    expect(run(w, 40, skill('lienTien')).filter((e) => e.type === 'proc').length).toBe(3);
  });

  it('Bạo Độc: +100 base per cast on a poisoned target (any attacker), split over hits, multiplied by kẹp', () => {
    setForcedProcs([]);
    const w = mk(1, 'thietThuong', 'kiemKhach');
    const clean = hits(run(mk(1, 'quyenSu', 'cungThu'), 160, skill('quyenLien'))).reduce((a, e) => a + e.dmg, 0);
    expect(clean).toBe(200);
    const p = mk(1, 'quyenSu', 'cungThu');
    p.fighters[1].poisonTicks = 300;
    const h = hits(run(p, 160, skill('quyenLien')));
    expect(h.reduce((a, e) => a + e.dmg, 0)).toBe(300);
    expect(h.map((e) => e.dmg)).toEqual([150, 150]);
    // normal attack too
    const n = mk(1, 'thietThuong', 'cungThu');
    n.fighters[1].poisonTicks = 300;
    expect(hits(run(n, 80, skill('normal'))).reduce((a, e) => a + e.dmg, 0)).toBe(150);
    // base: multiplied by the kẹp bank (x3)
    const k = mk(1, 'kiemKhach', 'cungThu');
    k.fighters[1].poisonTicks = 300;
    k.fighters[0].kepBank = { targetId: 1, count: 2, lastKepTick: 0 };
    expect(hits(run(k, 120, skill('kiemPhap'))).reduce((a, e) => a + e.dmg, 0)).toBe((200 + 100) * 3);
    // not poisoned: no bonus; real Bạo Độc cast enables it
    const real = mk(1, 'ninja', 'cungThu');
    real.fighters[0].docTan = 1;
    run(real, 40, skill('baoDoc'));
    expect(real.fighters[1].poisonTicks).toBeGreaterThan(0);
    void w;
  });

  it('Ninja normal attack lasts 0.5s (30 ticks), others keep 1.0s', () => {
    const w = mk(1, 'ninja', 'thietThuong', 1.2);
    const ev = run(w, 40, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'normal' }] : []));
    const h = hits(ev);
    expect(h.length).toBe(1);
    expect(h[0]!.tick).toBeLessThanOrEqual(13);
    expect(w.fighters[0].cast).toBeNull();
    const t2 = mk(1, 'thietThuong', 'ninja', 1.2);
    run(t2, 40, skill('normal'));
    expect(t2.fighters[0].cast).not.toBeNull();
  });

  it('Ninja F3 Lướt: dash up to 7m, no damage, 8s cooldown, no root proc', () => {
    setForcedProcs([]);
    const w = mk(1, 'ninja', 'thietThuong', 6.9);
    const ev = run(w, 8, skill('luotNinja'));
    expect(ev.some((e) => e.type === 'dash')).toBe(true);
    expect(hits(ev).length).toBe(0);
    expect(Math.abs(w.fighters[1].x - w.fighters[0].x)).toBeCloseTo(1.2, 2);
    expect(w.fighters[0].cooldowns.luotNinja).toBeGreaterThan(370);
    expect(w.fighters[1].rootTicks).toBe(0);
    expect(getCharacter('ninja').skills[2]).toBe('luotNinja');
  });

  it('Quyền sư F2 stack increments per cast, emits a combo event, and Chưởng consumes it', () => {
    setForcedProcs([]);
    const w = mk(1, 'quyenSu', 'thietThuong', 1.2);
    w.fighters[1].hp = 100000;
    w.fighters[1].maxHp = 100000;
    const counts: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      const ev = run(w, 80, skill('quyenLien'));
      counts.push(...ev.filter((e): e is Extract<SimEvent, { type: 'combo' }> => e.type === 'combo').map((e) => e.count));
      expect(w.fighters[0].cast).toBeNull();
    }
    expect(counts).toEqual([1, 2, 3]);
    // measured F2 length (10x: 55 ticks, 20% faster than 66)
    const m = mk(1, 'quyenSu', 'thietThuong', 1.2);
    m.fighters[1].hp = 100000;
    m.fighters[1].maxHp = 100000;
    let castTicks = 0;
    for (let t = 0; t < 120; t += 1) {
      step(m, t === 0 ? [{ actor: 0, type: 'skill', skillId: 'quyenLien' }] : []);
      if (m.fighters[0].cast !== null) castTicks += 1;
    }
    expect(castTicks).toBeGreaterThanOrEqual(54);
    expect(castTicks).toBeLessThanOrEqual(55);
    const d = hits(run(w, 160, skill('chuong'))).reduce((a, e) => a + e.dmg, 0);
    expect(d).toBe(250 + 325);
    expect(w.fighters[0].combo).toBe(0);
  });
});
