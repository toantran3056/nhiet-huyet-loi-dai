import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { t } from '../../i18n';
import { compressSnapshot, decompressSnapshot } from '../../net/protocol';
import { createCombatOverlayState, feedCombatOverlayEvents } from '../../render/vfx/combatOverlay';
import { setAutoPotionEnabled } from '../combat';
import { getCharacter } from '../characters';
import { rollProcs, setForcedProcs } from '../procs';
import { NHAT_KICH_SKILL } from '../skills';
import { createWorld, hashWorld, restoreWorld, snapshotWorld, step } from '../world';
import type { Command, SimEvent, World } from '../types';

function mk(
  seed: number,
  a: string,
  b = 'thietThuong',
  dist = 1.2,
  hpA?: number,
  maxHpA?: number,
  hpB?: number,
  maxHpB?: number,
): World {
  return createWorld({
    seed,
    config: { countdownTicks: 0 },
    fighters: [
      {
        id: 0,
        teamId: 0,
        x: 0,
        z: 0,
        characterId: a,
        ...(maxHpA !== undefined ? { maxHp: maxHpA } : {}),
        ...(hpA !== undefined ? { hp: hpA } : {}),
      },
      {
        id: 1,
        teamId: 1,
        x: dist,
        z: 0,
        characterId: b,
        ...(maxHpB !== undefined ? { maxHp: maxHpB } : {}),
        ...(hpB !== undefined ? { hp: hpB } : {}),
      },
    ],
  });
}

function run(w: World, ticks: number, cmdsAt: (t: number) => Command[] = () => []): SimEvent[] {
  const out: SimEvent[] = [];
  for (let t = 0; t < ticks; t += 1) out.push(...step(w, cmdsAt(t)));
  return out;
}

const skill = (id: string, actor = 0) => (t: number): Command[] =>
  t === 0 ? [{ actor, type: 'skill', skillId: id }] : [];

const hits = (ev: SimEvent[]) =>
  ev.filter((e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit');

const procs = (ev: SimEvent[], id?: string) =>
  ev.filter(
    (e): e is Extract<SimEvent, { type: 'proc' }> =>
      e.type === 'proc' && (id === undefined || e.procId === id),
  );

describe('12a balance: Quyền sư F3, Ninja F1, Kiếm khách Hút máu', () => {
  beforeAll(() => {
    setAutoPotionEnabled(false);
    setForcedProcs([]);
  });
  afterAll(() => {
    setAutoPotionEnabled(true);
    setForcedProcs([]);
  });

  describe('1. Quyền sư F3 (chuong) — dodge reduction at combo 3..5', () => {
    it('reduces Ninja cast-dodge from 30% (combo 0-2) to ½ / ⅓ / 1/10 (combo 3/4/5)', () => {
      setForcedProcs([]);
      const N = 800;
      const measureNinjaDodge = (combo: number): number => {
        let evaded = 0;
        for (let seed = 1; seed <= N; seed += 1) {
          const w = mk(seed * 17, 'quyenSu', 'ninja', 2);
          w.fighters[0].combo = combo;
          w.fighters[0].comboTicks = 240;
          const ev = run(w, 60, skill('chuong'));
          const h = hits(ev);
          expect(h).toHaveLength(1);
          if (h[0]!.evaded) evaded += 1;
        }
        return evaded / N;
      };

      for (const c of [0, 1, 2]) {
        const r = measureNinjaDodge(c);
        expect(r).toBeGreaterThan(0.23);
        expect(r).toBeLessThan(0.37);
      }
      // 16k: combo 3/4/5 -> ½, ⅓, 1/10 of the usual 30%.
      for (const [c, m] of [[3, 1 / 2], [4, 1 / 3], [5, 1 / 10]] as const) {
        const r = measureNinjaDodge(c);
        expect(Math.abs(r - 0.3 * m)).toBeLessThan(0.06);
      }
    });

    it('reduces Kiếm khách hit-dodge from 40% (combo 0-2) to ½ / ⅓ / 1/10 (combo 3/4/5)', () => {
      setForcedProcs([]);
      const N = 800;
      const measureKiemDodge = (combo: number): number => {
        let evaded = 0;
        for (let seed = 1; seed <= N; seed += 1) {
          const w = mk(seed * 29, 'quyenSu', 'kiemKhach', 2);
          w.fighters[0].combo = combo;
          w.fighters[0].comboTicks = 240;
          w.fighters[1].hp = 900;
          const ev = run(w, 60, skill('chuong'));
          const h = hits(ev);
          expect(h).toHaveLength(1);
          if (h[0]!.evaded) evaded += 1;
        }
        return evaded / N;
      };

      for (const c of [0, 1, 2]) {
        const r = measureKiemDodge(c);
        expect(r).toBeGreaterThan(0.33);
        expect(r).toBeLessThan(0.47);
      }
      // 16k: combo 3/4/5 -> ½, ⅓, 1/10 of the usual 40%.
      for (const [c, m] of [[3, 1 / 2], [4, 1 / 3], [5, 1 / 10]] as const) {
        const r = measureKiemDodge(c);
        expect(Math.abs(r - 0.4 * m)).toBeLessThan(0.06);
      }
    });

    it('does not reduce dodge on Quyền Liên (F2) even when combo is high', () => {
      setForcedProcs([]);
      let dodged = 0;
      const N = 400;
      for (let seed = 1; seed <= N; seed += 1) {
        const w = mk(seed * 13, 'quyenSu', 'ninja', 1.2);
        w.fighters[0].combo = 4;
        w.fighters[0].comboTicks = 240;
        const h = hits(run(w, 40, skill('quyenLien')));
        if (h[0]!.evaded) dodged += 1;
      }
      expect(dodged / N).toBeGreaterThan(0.23);
      expect(dodged / N).toBeLessThan(0.37);
    });
  });

  describe('2. Quyền sư F3 — Chân Vũ Tuyệt Kích', () => {
    it('rolls at ~35% independent chance and stacks additively (+200% base) with combo & Nộ Chưởng', () => {
      setForcedProcs(null);
      let count = 0;
      const N = 2000;
      for (let seed = 1; seed <= N; seed += 1) {
        const w = mk(seed * 31, 'quyenSu');
        if (rollProcs(w, w.fighters[0], 'chuong').includes('quyenChanVu')) count += 1;
      }
      expect(count / N).toBeGreaterThan(0.30);
      expect(count / N).toBeLessThan(0.40);

      // Additive math (base 250)
      setForcedProcs(['quyenChanVu']);
      const w0 = mk(1, 'quyenSu', 'thietThuong', 2, 1100, 1100, 5000, 5000);
      const ev0 = run(w0, 80, skill('chuong'));
      expect(hits(ev0)[0]!.dmg).toBe(750); // 250 * (1 + 2.0)
      expect(procs(ev0, 'quyenChanVu')).toHaveLength(1);
      expect(t('proc.quyenChanVu')).toBe('Chân Vũ Tuyệt Kích');

      setForcedProcs(['quyenChanVu', 'noChuong']);
      const wBoth0 = mk(1, 'quyenSu', 'thietThuong', 2, 1100, 1100, 5000, 5000);
      expect(hits(run(wBoth0, 80, skill('chuong')))[0]!.dmg).toBe(1000); // 250 * (1 + 2.0 + 1.0)

      setForcedProcs(['quyenChanVu']);
      const wCombo3 = mk(1, 'quyenSu', 'thietThuong', 2, 1100, 1100, 5000, 5000);
      wCombo3.fighters[0].combo = 3;
      wCombo3.fighters[0].comboTicks = 240;
      expect(hits(run(wCombo3, 80, skill('chuong')))[0]!.dmg).toBe(1075); // 250 * (1 + 1.3 + 2.0)

      setForcedProcs(['quyenChanVu', 'noChuong']);
      const wMax = mk(1, 'quyenSu', 'thietThuong', 2, 1100, 1100, 5000, 5000);
      wMax.fighters[0].combo = 5;
      wMax.fighters[0].comboTicks = 240;
      expect(hits(run(wMax, 80, skill('chuong')))[0]!.dmg).toBe(1750); // 250 * (1 + 3.0 + 1.0 + 2.0)
      setForcedProcs([]);
    });

    it('is deterministic and (16c) F3 cannot be cancelled by a move order before commit', () => {
      setForcedProcs(null);
      const a = run(mk(42, 'quyenSu', 'thietThuong', 2, 1100, 1100, 5000, 5000), 80, skill('chuong'));
      const b = run(mk(42, 'quyenSu', 'thietThuong', 2, 1100, 1100, 5000, 5000), 80, skill('chuong'));
      expect(a).toEqual(b);

      setForcedProcs(['quyenChanVu']);
      const wc = mk(1, 'quyenSu');
      const evc = run(wc, 60, (tick) =>
        tick === 0 ? [{ actor: 0, type: 'skill', skillId: 'chuong' }] : tick === 10 ? [{ actor: 0, type: 'move', x: -3, z: 0 }] : [],
      );
      // 16c: Chưởng is uninterruptible — the move is remembered and the cast still lands with its proc.
      expect(procs(evc)).toHaveLength(1);
      expect(hits(evc)).toHaveLength(1);
      setForcedProcs([]);
    });
  });

  describe('3. Ninja F1 (nhatKich A/B/C/D) — 10% faster timing & matching animation clips', () => {
    it('updates sim duration, commitTick, and hit ticks to round(old / 1.1)', () => {
      expect(NHAT_KICH_SKILL.duration).toBe(38);
      expect(NHAT_KICH_SKILL.commitTick).toBe(12);
      expect(NHAT_KICH_SKILL.hits).toEqual([{ tick: 12, damage: 160 }]);
      expect(NHAT_KICH_SKILL.variants).toEqual([
        { animId: 'nhatKichA', commitTick: 12, hits: [{ tick: 12, damage: 160 }] },
        { animId: 'nhatKichB', commitTick: 9, hits: [{ tick: 9, damage: 80 }, { tick: 18, damage: 80 }] },
        { animId: 'nhatKichC', commitTick: 12, hits: [{ tick: 12, damage: 160 }] },
        { animId: 'nhatKichD', commitTick: 10, hits: [{ tick: 10, damage: 80 }, { tick: 19, damage: 80 }] },
      ]);
    });

    it('matches public/anims/ninja-nhatKich*.json clip durations and warp knots', async () => {
      const nodeFsId = 'node:fs';
      const fs = (await import(/* @vite-ignore */ nodeFsId)) as {
        readFileSync(p: string, enc: string): string;
      };
      const expected: Record<string, number[]> = {
        A: [12],
        B: [9, 18],
        C: [12],
        D: [10, 19],
      };
      for (const [letter, hitTicks] of Object.entries(expected)) {
        const raw = JSON.parse(fs.readFileSync(`public/anims/ninja-nhatKich${letter}.json`, 'utf8')) as {
          clip: { duration: number };
          meta: { tickCount: number; duration: number; warpKnots: number[][] };
        };
        expect(raw.meta.tickCount).toBe(38);
        expect(raw.clip.duration).toBeCloseTo(38 / 60, 4);
        const knotTicks = raw.meta.warpKnots.map((k) => k[0]);
        expect(knotTicks).toEqual([0, ...hitTicks, 38]);
      }
    });
  });

  describe('4. Ninja F1 — Ám Ảnh Sát Kích', () => {
    it('procs at ~20% once per cast and doubles ENTIRE F1 damage without triggering kẹp multiplier', () => {
      setForcedProcs(null);
      let procCount = 0;
      let multiHitDoubleSeen = false;
      const N = 1500;
      for (let seed = 1; seed <= N; seed += 1) {
        const w = mk(seed * 7, 'ninja', 'thietThuong', 1.2, 800, 800, 5000, 5000);
        const ev = run(w, 50, skill('nhatKich'));
        const ap = procs(ev, 'amAnhSatKich');
        expect(ap.length).toBeLessThanOrEqual(1);
        if (ap.length === 1) {
          procCount += 1;
          const h = hits(ev);
          expect(h.every((e) => e.multiplier === 1)).toBe(true);
          if (h.length === 2) multiHitDoubleSeen = true;
        }
      }
      expect(procCount / N).toBeGreaterThan(0.15);
      expect(procCount / N).toBeLessThan(0.25);
      expect(multiHitDoubleSeen).toBe(true);
      expect(t('proc.amAnhSatKich')).toBe('Ám Ảnh Sát Kích');

      // Forced exact math across 1-hit (variant A/C) and 2-hit (variant B/D), plus Bạo Kích, Nộ Kích, Bạo Độc, storedBonus
      setForcedProcs(['amAnhSatKich']);
      // Find seeds for 1-hit and 2-hit variants
      let seed1Hit = 0;
      let seed2Hit = 0;
      for (let s = 1; s <= 40; s += 1) {
        const w = mk(s, 'ninja', 'thietThuong', 1.2, 800, 800, 5000, 5000);
        const h = hits(run(w, 50, skill('nhatKich')));
        if (h.length === 1 && !seed1Hit) seed1Hit = s;
        if (h.length === 2 && !seed2Hit) seed2Hit = s;
        if (seed1Hit && seed2Hit) break;
      }
      expect(seed1Hit).toBeGreaterThan(0);
      expect(seed2Hit).toBeGreaterThan(0);

      expect(hits(run(mk(seed1Hit, 'ninja', 'thietThuong', 1.2, 800, 800, 5000, 5000), 50, skill('nhatKich'))).map((e) => e.dmg)).toEqual([320]);
      expect(hits(run(mk(seed2Hit, 'ninja', 'thietThuong', 1.2, 800, 800, 5000, 5000), 50, skill('nhatKich'))).map((e) => e.dmg)).toEqual([160, 160]);

      // Stacking with ninjaBaoKich (+200% base = +320) -> (160 + 320) * 2 = 960
      setForcedProcs(['amAnhSatKich', 'ninjaBaoKich']);
      expect(
        hits(run(mk(seed2Hit, 'ninja', 'thietThuong', 1.2, 800, 800, 5000, 5000), 50, skill('nhatKich'))).reduce(
          (a, e) => a + e.dmg,
          0,
        ),
      ).toBe(960);

      // Stacking with ninjaBaoKich + noKich -> (160 + 320 + 320) * 2 = 1600
      setForcedProcs(['amAnhSatKich', 'ninjaBaoKich', 'noKich']);
      expect(
        hits(run(mk(seed1Hit, 'ninja', 'thietThuong', 1.2, 800, 800, 5000, 5000), 50, skill('nhatKich'))).reduce(
          (a, e) => a + e.dmg,
          0,
        ),
      ).toBe(1600);

      // Stacking with Bạo Độc (+100 base) and storedBonus (280) -> (160 + 100 + 280) * 2 = 1080
      setForcedProcs(['amAnhSatKich']);
      const wBonus = mk(seed2Hit, 'ninja', 'thietThuong', 1.2, 800, 800, 5000, 5000);
      wBonus.fighters[0].storedBonus = 280;
      wBonus.fighters[0].storedBonusTicks = 300;
      wBonus.fighters[1].poisonTicks = 300;
      expect(hits(run(wBonus, 50, skill('nhatKich'))).reduce((a, e) => a + e.dmg, 0)).toBe(1080);

      // 77: nhatKich is a non-kẹp skill -> uninterruptible once started, so a move command cannot cancel it.
      const wCancel = mk(seed1Hit, 'ninja');
      const evCancel = run(wCancel, 30, (tick) =>
        tick === 0 ? [{ actor: 0, type: 'skill', skillId: 'nhatKich' }] : tick === 4 ? [{ actor: 0, type: 'move', x: -2, z: 0 }] : [],
      );
      expect(procs(evCancel)).toHaveLength(1);
      setForcedProcs([]);
    });
  });

  describe('5. Kiếm khách — Hút Máu (nội tại)', () => {
    it('case (a): 20% once per cast when Kiếm khách hits opponent; 600/900 -> heals 300 -> deals 600; works on kẹp release', () => {
      setForcedProcs([]);
      let triggered = 0;
      let checkedFormula = false;
      const N = 800;
      for (let seed = 1; seed <= N; seed += 1) {
        const w = mk(seed * 19, 'kiemKhach', 'thietThuong', 1.2, 600, 900, 5000, 5000);
        const ev = run(w, 80, skill('kiemPhap'));
        const hm = procs(ev, 'hutMau');
        // Never more than once per 3-hit kiemPhap cast
        expect(hm.length).toBeLessThanOrEqual(1);
        if (hm.length === 1) {
          triggered += 1;
          expect(hm[0]!.actor).toBe(0);
          expect(hm[0]!.targetId).toBe(1);
          expect(hm[0]!.heal).toBe(300);
          expect(hm[0]!.dmg).toBe(600);
          expect(w.fighters[0].hp).toBe(900);
          // Total damage on thietThuong = 200 (kiemPhap 60+60+80) + 600 (hutMau) = 800
          expect(w.fighters[1].hp).toBe(5000 - 800);
          checkedFormula = true;
        }
      }
      expect(checkedFormula).toBe(true);
      expect(triggered / N).toBeGreaterThan(0.14);
      expect(triggered / N).toBeLessThan(0.26);

      // Kẹp release cast (x2) also triggers Hút Máu at most once per cast
      let kepTriggered = false;
      for (let seed = 1; seed <= 40; seed += 1) {
        const w = mk(seed, 'kiemKhach', 'thietThuong', 1.2, 600, 900, 5000, 5000);
        const ev = run(w, 120, (tick) => {
          if (tick === 0) return [{ actor: 0, type: 'skill', skillId: 'kiemPhap' }];
          if (tick === 20) return [{ actor: 0, type: 'move', x: 0, z: 0 }];
          if (tick === 21) return [{ actor: 0, type: 'skill', skillId: 'kiemPhap' }];
          return [];
        });
        const hm = procs(ev, 'hutMau');
        expect(hm.length).toBeLessThanOrEqual(1);
        if (hm.length === 1) {
          kepTriggered = true;
          expect(hm[0]!.heal).toBe(300);
          expect(hm[0]!.dmg).toBe(600);
          expect(w.fighters[1].hp).toBe(5000 - (400 + 600));
          break;
        }
      }
      expect(kepTriggered).toBe(true);
    });

    it('case (b): 20% once per cast at first landed hit when enemy hits Kiếm khách; damage applies first and death prevents Hút Máu', () => {
      setForcedProcs([]);
      let castsLanded = 0;
      let triggered = 0;
      let rolledAfterHit0Dodge = false;
      const N = 800;

      // Multi-hit attacker (Cung thủ Liên Tiễn, 3 hits) so "first landed hit" can come after a dodged hit 0
      // (Thương Khách F1 is a single hit since 16w).
      for (let seed = 1; seed <= N; seed += 1) {
        const w = mk(seed * 23, 'cungThu', 'kiemKhach', 1.2, 5000, 5000, 600, 900);
        const ev = run(w, 90, skill('lienTien'));
        const landedHits = hits(ev).filter((e) => !e.evaded);
        if (landedHits.length > 0) castsLanded += 1;
        const hm = procs(ev, 'hutMau');
        expect(hm.length).toBeLessThanOrEqual(1);
        if (landedHits.length === 0) {
          expect(hm).toHaveLength(0);
        } else if (hm.length === 1) {
          triggered += 1;
          const firstLanded = landedHits[0]!;
          expect(hm[0]!.tick).toBe(firstLanded.tick);
          if (firstLanded.hitIndex > 0) rolledAfterHit0Dodge = true;
          const laterDmg = landedHits
            .filter((e) => e.tick > hm[0]!.tick)
            .reduce((sum, e) => sum + e.dmg, 0);
          expect(w.fighters[1].hp).toBe(900 - laterDmg);
        }
      }
      expect(triggered / castsLanded).toBeGreaterThan(0.14);
      expect(triggered / castsLanded).toBeLessThan(0.26);
      expect(rolledAfterHit0Dodge).toBe(true);

      // Verify hit damage applies BEFORE Hút Máu heal: 600/900 hit by 250 chuong -> hp 350 -> heals 550 -> deals 1100!
      let verifiedOrder = false;
      for (let seed = 1; seed <= 80; seed += 1) {
        const w = mk(seed, 'quyenSu', 'kiemKhach', 2, 5000, 5000, 600, 900);
        const ev = run(w, 60, skill('chuong'));
        const hm = procs(ev, 'hutMau');
        if (hm.length === 1) {
          expect(hm[0]!.heal).toBe(550);
          expect(hm[0]!.dmg).toBe(1100);
          expect(w.fighters[1].hp).toBe(900);
          expect(w.fighters[0].hp).toBe(5000 - 1100);
          verifiedOrder = true;
          break;
        }
      }
      expect(verifiedOrder).toBe(true);

      // Lethal hit kills Kiếm khách -> Hút Máu NEVER triggers
      for (let seed = 1; seed <= 200; seed += 1) {
        const w = mk(seed, 'quyenSu', 'kiemKhach', 2, 5000, 5000, 200, 900);
        const ev = run(w, 60, skill('chuong'));
        if (w.fighters[1].state === 'dead') {
          expect(procs(ev, 'hutMau')).toHaveLength(0);
          expect(w.fighters[1].hp).toBe(0);
        }
      }

      // Case (b) on kẹp release (x2)
      let kepBTriggered = false;
      for (let seed = 1; seed <= 60; seed += 1) {
        const w = mk(seed, 'thietThuong', 'kiemKhach', 1.2, 5000, 5000, 700, 900);
        const ev = run(w, 130, (tick) => {
          if (tick === 0) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
          if (tick === 24) return [{ actor: 0, type: 'move', x: 0, z: 0 }];
          if (tick === 25) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
          return [];
        });
        const hm = procs(ev, 'hutMau');
        if (hm.length === 1) {
          kepBTriggered = true;
          const laterDmg = hits(ev)
            .filter((e) => !e.evaded && e.tick > hm[0]!.tick)
            .reduce((sum, e) => sum + e.dmg, 0);
          expect(w.fighters[1].hp).toBe(900 - laterDmg);
          expect(hm[0]!.dmg).toBe((hm[0]!.heal ?? 0) * 2);
          break;
        }
      }
      expect(kepBTriggered).toBe(true);
    });

    it('cannot be dodged by Ninja, cannot be reflected by Đao khách, never triggers extra procs/Hút Máu, and deals 0 when full HP', () => {
      setForcedProcs([]);

      // 1. vs Ninja: Hút Máu damage is never dodged
      let ninjaHitByHutMau = 0;
      for (let seed = 1; seed <= 120; seed += 1) {
        const w = mk(seed, 'kiemKhach', 'ninja', 1.2, 600, 900, 5000, 5000);
        const ev = run(w, 80, skill('kiemPhap'));
        const hm = procs(ev, 'hutMau');
        if (hm.length === 1) {
          ninjaHitByHutMau += 1;
          expect(hm[0]!.dmg).toBe(600);
          expect(w.fighters[1].hp).toBe(5000 - 200 - 600);
        }
      }
      expect(ninjaHitByHutMau).toBeGreaterThan(5);

      // 2. vs Đao khách: Hút Máu damage is NEVER reflected by Phản đòn
      let daoHitByHutMau = 0;
      for (let seed = 1; seed <= 200; seed += 1) {
        const w = mk(seed, 'daoKhach', 'kiemKhach', 1.2, 5000, 5000, 600, 900);
        const ev = run(w, 100, skill('daoPhap'));
        const hm = procs(ev, 'hutMau');
        if (hm.length === 1) {
          daoHitByHutMau += 1;
          expect(ev.some((e) => e.type === 'reflect')).toBe(false);
          expect(w.fighters[0].hp).toBe(5000 - (hm[0]!.dmg ?? 0));
        }
      }
      expect(daoHitByHutMau).toBeGreaterThan(20);

      // 3. Mirror (Kiếm khách vs Kiếm khách): Hút Máu damage does not recursively trigger Hút Máu
      for (let seed = 1; seed <= 80; seed += 1) {
        const w = mk(seed, 'kiemKhach', 'kiemKhach', 1.2, 600, 900, 600, 900);
        const ev = run(w, 80, skill('kiemPhap'));
        const hm = procs(ev, 'hutMau');
        // At most 1 for attacker (a) + 1 for defender (b) = 2
        expect(hm.length).toBeLessThanOrEqual(2);
        expect(hm.filter((e) => e.actor === 0).length).toBeLessThanOrEqual(1);
        expect(hm.filter((e) => e.actor === 1).length).toBeLessThanOrEqual(1);
      }

      // 4. Full HP: still triggers ~20% with heal=0 and dmg=0
      let fullTriggers = 0;
      const M = 400;
      for (let seed = 1; seed <= M; seed += 1) {
        const w = mk(seed * 11, 'kiemKhach', 'thietThuong', 1.2, 900, 900, 5000, 5000);
        const ev = run(w, 80, skill('kiemPhap'));
        const hm = procs(ev, 'hutMau');
        if (hm.length === 1) {
          fullTriggers += 1;
          expect(hm[0]!.heal).toBe(0);
          expect(hm[0]!.dmg).toBe(0);
          expect(w.fighters[1].hp).toBe(5000 - 200);
        }
      }
      expect(fullTriggers / M).toBeGreaterThan(0.12);
      expect(fullTriggers / M).toBeLessThan(0.28);

      // 5. Ngũ Tinh Thương splash hitting side-target Kiếm khách rolls Hút Máu at most once per cast
      setForcedProcs(['nguTinh']);
      let sideTriggers = 0;
      for (let seed = 1; seed <= 60; seed += 1) {
        const wm = createWorld({
          seed,
          config: { countdownTicks: 0 },
          fighters: [
            { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
            { id: 1, teamId: 1, x: 2, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
            { id: 2, teamId: 1, x: 2, z: 1.5, characterId: 'kiemKhach', maxHp: 900, hp: 600 },
          ],
        });
        const ev = run(wm, 90, skill('phongLoi'));
        const hm = procs(ev, 'hutMau');
        expect(hm.length).toBeLessThanOrEqual(1);
        if (hm.length === 1) {
          sideTriggers += 1;
          expect(hm[0]!.actor).toBe(2);
          expect(hm[0]!.targetId).toBe(0);
        }
      }
      expect(sideTriggers).toBeGreaterThan(5);
      setForcedProcs([]);
    });

    it('combatOverlay displays "Hút Máu" + green heal amount, "Chân Vũ Tuyệt Kích", and "Ám Ảnh Sát Kích"', () => {
      const w = mk(1, 'kiemKhach', 'thietThuong', 1.2, 600, 900, 5000, 5000);
      const state = createCombatOverlayState(40, 10, 0);
      const pos = (id: number) => ({ x: id, z: 0 });
      feedCombatOverlayEvents(
        state,
        [
          { type: 'proc', tick: 10, actor: 0, procId: 'hutMau', targetId: 1, heal: 300, dmg: 600 },
          { type: 'proc', tick: 11, actor: 0, procId: 'quyenChanVu', targetId: 1 },
          { type: 'proc', tick: 12, actor: 0, procId: 'amAnhSatKich', targetId: 1 },
        ],
        w,
        pos,
      );
      const active = state.slots.filter((s) => s.active);
      expect(active.some((s) => s.kind === 'proc' && s.text === 'Hút Máu' && s.color === '#4ade80')).toBe(true);
      expect(active.some((s) => s.kind === 'heal' && s.text === '+300' && s.color === '#4ade80')).toBe(true);
      expect(active.some((s) => s.kind === 'damage' && s.text === '600' && s.targetId === 1)).toBe(true);
      expect(active.some((s) => s.kind === 'proc' && s.text === 'Chân Vũ Tuyệt Kích')).toBe(true);
      expect(active.some((s) => s.kind === 'proc' && s.text === 'Ám Ảnh Sát Kích')).toBe(true);
    });

    it('mid-cast PendingHit (hutMauGroupId, dodgeMult, hutMauSideExcluded) stays bit-exact across snapshot/hash/wire', () => {
      const w = mk(7, 'kiemKhach', 'thietThuong', 1.2, 600, 900, 5000, 5000);
      w.fighters[1].evadeChance = 1;
      // Run past commit (tick 30) so hit 0 is evaded and hits 1..2 retain hutMauGroupId
      run(w, 32, skill('kiemPhap'));
      w.fighters[1].evadeChance = 0;
      expect(w.pendingHits.some((h) => h.hutMauGroupId !== undefined)).toBe(true);
      w.pendingHits[0]!.dodgeMult = 0.15;
      w.pendingHits[0]!.hutMauSideExcluded = [2, 3];

      const snap = snapshotWorld(w);
      const wire = JSON.parse(JSON.stringify(compressSnapshot(snap)));
      const roster = w.fighters.map((f) => ({
        id: f.id,
        teamId: f.teamId,
        name: f.name,
        isBot: false,
        characterId: f.characterId,
      }));
      const restored = restoreWorld(decompressSnapshot(wire, w.config, roster));
      expect(hashWorld(restored)).toBe(hashWorld(w));

      run(w, 40);
      run(restored, 40);
      expect(hashWorld(restored)).toBe(hashWorld(w));
      expect(getCharacter('kiemKhach').lifesteal).toEqual({ chance: 0.2, damageMult: 2 });
    });
  });
});
