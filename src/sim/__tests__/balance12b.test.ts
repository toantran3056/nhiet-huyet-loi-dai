import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { t } from '../../i18n';
import { compressSnapshot, decompressSnapshot } from '../../net/protocol';
import { createCombatOverlayState, feedCombatOverlayEvents } from '../../render/vfx/combatOverlay';
import { setAutoPotionEnabled } from '../combat';
import { setForcedProcs } from '../procs';
import { PHONG_LOI_SKILL } from '../skills';
import { createWorld, hashWorld, restoreWorld, snapshotWorld, step } from '../world';
import type { Command, FighterInit, SimEvent, World } from '../types';

function mk(seed: number, fighters: readonly [FighterInit, FighterInit, ...FighterInit[]]): World {
  return createWorld({
    seed,
    config: { countdownTicks: 0 },
    fighters,
  });
}

function run(w: World, ticks: number, cmdsAt: (t: number) => Command[] = () => []): SimEvent[] {
  const out: SimEvent[] = [];
  for (let t = 0; t < ticks; t += 1) out.push(...step(w, cmdsAt(t)));
  return out;
}

const castSkill = (skillId: string, actor = 0) => (t: number): Command[] =>
  t === 0 ? [{ actor, type: 'skill', skillId }] : [];

const PL_HITS = PHONG_LOI_SKILL.hits.map((h) => h.damage);
const PL_TOTAL = PL_HITS.reduce((s, d) => s + d, 0);

const hits = (ev: SimEvent[]) =>
  ev.filter((e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit');

const hitsOn = (ev: SimEvent[], targetId: number) =>
  hits(ev).filter((e) => e.targetId === targetId);

const reflects = (ev: SimEvent[]) =>
  ev.filter((e): e is Extract<SimEvent, { type: 'reflect' }> => e.type === 'reflect');

describe('12b: Ngũ Tinh dodge, xả kẹp dodge carry, Bạo Độc 2m AoE', () => {
  beforeAll(() => {
    setAutoPotionEnabled(false);
    setForcedProcs([]);
  });
  afterAll(() => {
    setAutoPotionEnabled(true);
    setForcedProcs([]);
  });

  describe('1. Ngũ Tinh Thương splash dodge on Ninja & Kiếm khách', () => {
    it('Ninja side target rolls 30% ONCE per Ngũ Tinh cast (all-or-nothing splash, +280 storedBonus, 1 Né)', () => {
      setForcedProcs(['nguTinh']);
      const N = 600;
      let dodgedCasts = 0;
      let hitCasts = 0;

      for (let seed = 1; seed <= N; seed += 1) {
        const w = mk(seed * 17, [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
          { id: 1, teamId: 1, x: 2, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
          { id: 2, teamId: 1, x: 2, z: 1.5, characterId: 'ninja', maxHp: 5000, hp: 5000 },
        ]);
        const ev = run(w, 90, castSkill('phongLoi'));
        const h2 = hitsOn(ev, 2);
        const evaded = h2.filter((e) => e.evaded);
        const landed = h2.filter((e) => !e.evaded);
        expect(h2.every((e) => e.proc === 'nguTinh')).toBe(true);

        if (evaded.length > 0) {
          dodgedCasts += 1;
          // Ninja rolls once per cast: 1 "Né" event, 0 splash damage across every hit, storedBonus = 280.
          expect(evaded).toHaveLength(1);
          expect(landed).toHaveLength(0);
          expect(w.fighters[2]!.hp).toBe(5000);
          expect(w.fighters[2]!.storedBonus).toBe(280);
        } else {
          hitCasts += 1;
          expect(landed).toHaveLength(PL_HITS.length);
          expect(landed.reduce((s, e) => s + e.dmg, 0)).toBe(PL_TOTAL);
          expect(w.fighters[2]!.hp).toBe(5000 - PL_TOTAL);
          expect(w.fighters[2]!.storedBonus).toBe(0);
        }
      }

      expect(dodgedCasts + hitCasts).toBe(N);
      const rate = dodgedCasts / N;
      expect(rate).toBeGreaterThan(0.23);
      expect(rate).toBeLessThan(0.37);
      setForcedProcs([]);
    });

    it('multiple side Ninjas roll independently per cast; late-arriving Ninja still rolls once', () => {
      setForcedProcs(['nguTinh']);
      let sawSplitOutcome = false;
      for (let seed = 1; seed <= 80; seed += 1) {
        const w = mk(seed * 13, [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
          { id: 1, teamId: 1, x: 2, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
          { id: 2, teamId: 1, x: 2, z: 1.5, characterId: 'ninja', maxHp: 5000, hp: 5000 },
          { id: 3, teamId: 1, x: 2, z: -1.5, characterId: 'ninja', maxHp: 5000, hp: 5000 },
        ]);
        const ev = run(w, 90, castSkill('phongLoi'));
        const d2 = hitsOn(ev, 2).reduce((s, e) => s + e.dmg, 0);
        const d3 = hitsOn(ev, 3).reduce((s, e) => s + e.dmg, 0);
        expect([0, 280]).toContain(d2);
        expect([0, 280]).toContain(d3);
        if (d2 !== d3) sawSplitOutcome = true;
      }
      expect(sawSplitOutcome).toBe(true);

      // Ninja outside 6m on hit 0..1 walks inside 6m at tick 40 -> hit 2..5: rolls once on hit 2
      let lateDodged = 0;
      let lateHit = 0;
      for (let seed = 1; seed <= 120; seed += 1) {
        const w = mk(seed * 23, [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
          { id: 1, teamId: 1, x: 2, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
          { id: 2, teamId: 1, x: 6.5, z: 0, characterId: 'ninja', maxHp: 5000, hp: 5000 },
        ]);
        const ev = run(w, 90, (t) => {
          if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'phongLoi' }];
          if (t === 37) return [{ actor: 2, type: 'move', x: 5.0, z: 0 }];
          return [];
        });
        const h2 = hitsOn(ev, 2);
        expect(h2.length).toBeGreaterThan(0);
        if (h2.some((e) => e.evaded)) {
          lateDodged += 1;
          expect(h2).toHaveLength(1);
          expect(w.fighters[2]!.hp).toBe(5000);
        } else {
          lateHit += 1;
          expect(h2.every((e) => !e.evaded)).toBe(true);
          expect(w.fighters[2]!.hp).toBeLessThan(5000);
        }
      }
      expect(lateDodged).toBeGreaterThan(20);
      expect(lateHit).toBeGreaterThan(40);
      setForcedProcs([]);
    });

    it('Kiếm khách side target rolls 40% PER splash hit, sets dodgeBuff, and shows Né popup', () => {
      setForcedProcs(['nguTinh']);
      // One splash hit per cast now (16w), so use more casts to keep the per-hit rate estimate tight.
      const N = 1200;
      let totalSplashHits = 0;
      let dodgedSplashHits = 0;

      for (let seed = 1; seed <= N; seed += 1) {
        const w = mk(seed * 31, [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
          { id: 1, teamId: 1, x: 2, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
          { id: 2, teamId: 1, x: 2, z: 1.5, characterId: 'kiemKhach', maxHp: 5000, hp: 5000 },
        ]);
        const ev = run(w, 90, castSkill('phongLoi'));
        const h2 = hitsOn(ev, 2);
        expect(h2).toHaveLength(PL_HITS.length);
        expect(h2.every((e) => e.proc === 'nguTinh')).toBe(true);
        const dodged = h2.filter((e) => e.evaded).length;
        totalSplashHits += h2.length;
        dodgedSplashHits += dodged;
        if (dodged > 0) expect(w.fighters[2]!.dodgeBuff).toBe(0.3);
      }

      const rate = dodgedSplashHits / totalSplashHits;
      expect(rate).toBeGreaterThan(0.34);
      expect(rate).toBeLessThan(0.46);

      // CombatOverlay renders "Né" on dodged Ngũ Tinh splash hit
      const wOverlay = mk(1, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong' },
        { id: 1, teamId: 1, x: 2, z: 0, characterId: 'thietThuong' },
        { id: 2, teamId: 1, x: 2, z: 1.5, characterId: 'ninja' },
      ]);
      const overlay = createCombatOverlayState(40, 10, 0);
      feedCombatOverlayEvents(
        overlay,
        [{ type: 'hit', tick: 30, actor: 0, targetId: 2, skillId: 'phongLoi', dmg: 0, evaded: true, hitIndex: 0, multiplier: 1, proc: 'nguTinh' }],
        wOverlay,
        (id) => ({ x: id, z: 0 }),
      );
      expect(overlay.slots.some((s) => s.active && s.kind === 'evade' && s.text === 'Né' && s.targetId === 2)).toBe(true);
      setForcedProcs([]);
    });
  });

  describe('2. Xả kẹp bị né vẫn gây sát thương kẹp đã tích trước đó', () => {
    it('against Kiếm khách: dodged release hits still deal accumulated kẹp damage without second dodge roll (all 4 kẹp characters)', () => {
      setForcedProcs([]);
      const cases = [
        { char: 'thietThuong', skillId: 'phongLoi', hits: PL_HITS, baseTotal: PL_TOTAL },
        { char: 'kiemKhach', skillId: 'kiemPhap', hits: [60, 60, 80], baseTotal: 200 },
        { char: 'cungThu', skillId: 'lienTien', hits: [90, 90, 120], baseTotal: 300 },
        { char: 'daoKhach', skillId: 'daoPhap', hits: [70, 80, 100], baseTotal: 250 },
      ] as const;

      for (const tc of cases) {
        const count = 2; // multiplier = 3
        let sawDodgedHit = false;
        let sawUnDodgedHit = false;

        for (let seed = 1; seed <= 40; seed += 1) {
          const w = mk(seed * 19, [
            { id: 0, teamId: 0, x: 0, z: 0, characterId: tc.char, maxHp: 5000, hp: 5000 },
            { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'kiemKhach', maxHp: 10000, hp: 10000 },
          ]);
          w.fighters[0].kepBank = { targetId: 1, count, lastKepTick: 0 };
          const ev = run(w, 120, castSkill(tc.skillId));
          expect(w.fighters[0].kepBank).toBeNull();
          expect(ev.some((e) => e.type === 'kepRelease' && e.multiplier === count + 1)).toBe(true);

          const h1 = hitsOn(ev, 1);
          const evadedByIdx = new Set(h1.filter((e) => e.evaded).map((e) => e.hitIndex));
          const landedHits = h1.filter((e) => !e.evaded);
          expect(landedHits).toHaveLength(tc.hits.length);

          let expectedTotal = 0;
          for (let i = 0; i < tc.hits.length; i += 1) {
            const hLanded = landedHits.find((e) => e.hitIndex === i)!;
            expect(hLanded).toBeDefined();
            if (evadedByIdx.has(i)) {
              sawDodgedHit = true;
              expect(hLanded.dmg).toBe(tc.hits[i]! * count);
              expect(hLanded.multiplier).toBe(count);
              expectedTotal += tc.hits[i]! * count;
            } else {
              sawUnDodgedHit = true;
              expect(hLanded.dmg).toBe(tc.hits[i]! * (count + 1));
              expect(hLanded.multiplier).toBe(count + 1);
              expectedTotal += tc.hits[i]! * (count + 1);
            }
          }
          const hutMauHeal = ev
            .filter((e): e is Extract<SimEvent, { type: 'proc' }> => e.type === 'proc' && e.procId === 'hutMau' && e.actor === 1)
            .reduce((s, e) => s + (e.heal ?? 0), 0);
          expect(10000 - w.fighters[1]!.hp + hutMauHeal).toBe(expectedTotal);
          expect(w.fighters[0]!.stats.damage).toBe(expectedTotal);
        }

        expect(sawDodgedHit).toBe(true);
        expect(sawUnDodgedHit).toBe(true);
      }

      // Bonus procs (baoKich +224) are part of the releasing cast and lost on dodged hits
      setForcedProcs(['baoKich']);
      let checkedDodgedWithProc = false;
      let checkedHitWithProc = false;
      for (let seed = 1; seed <= 40; seed += 1) {
        const w = mk(seed * 7, [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
          { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'kiemKhach', maxHp: 10000, hp: 10000 },
        ]);
        w.fighters[0].kepBank = { targetId: 1, count: 3, lastKepTick: 0 };
        const ev = run(w, 120, castSkill('phongLoi'));
        const h1 = hitsOn(ev, 1);
        const evadedIdx = new Set(h1.filter((e) => e.evaded).map((e) => e.hitIndex));
        const baseHits = PL_HITS;
        for (const h of h1.filter((e) => !e.evaded)) {
          if (evadedIdx.has(h.hitIndex)) {
            checkedDodgedWithProc = true;
            expect(h.dmg).toBe(baseHits[h.hitIndex]! * 3); // baoKich bonus lost
          } else {
            checkedHitWithProc = true;
            expect(h.dmg).toBeGreaterThan(baseHits[h.hitIndex]! * 4); // includes baoKich bonus
          }
        }
      }
      expect(checkedDodgedWithProc).toBe(true);
      expect(checkedHitWithProc).toBe(true);
      setForcedProcs([]);
    });

    it('against Ninja: dodged xả kẹp still deals accumulated kẹp damage (all 4 kẹp characters); non-dodged stays normal', () => {
      setForcedProcs([]);
      const cases = [
        { char: 'thietThuong', skillId: 'phongLoi', baseTotal: 280, count: 3 },
        { char: 'kiemKhach', skillId: 'kiemPhap', baseTotal: 200, count: 2 },
        { char: 'cungThu', skillId: 'lienTien', baseTotal: 300, count: 2 },
        { char: 'daoKhach', skillId: 'daoPhap', baseTotal: 250, count: 2 },
      ] as const;

      for (const tc of cases) {
        let sawDodged = false;
        let sawHit = false;
        for (let seed = 1; seed <= 60; seed += 1) {
          const w = mk(seed * 11, [
            { id: 0, teamId: 0, x: 0, z: 0, characterId: tc.char, maxHp: 5000, hp: 5000 },
            { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'ninja', maxHp: 10000, hp: 10000 },
          ]);
          w.fighters[0].kepBank = { targetId: 1, count: tc.count, lastKepTick: 0 };
          const ev = run(w, 120, castSkill(tc.skillId));
          expect(w.fighters[0].kepBank).toBeNull();
          expect(ev.some((e) => e.type === 'kepRelease' && e.multiplier === tc.count + 1)).toBe(true);

          const h1 = hitsOn(ev, 1);
          const evaded = h1.filter((e) => e.evaded);
          const landed = h1.filter((e) => !e.evaded);
          const dmgSum = landed.reduce((s, e) => s + e.dmg, 0);

          if (evaded.length > 0) {
            sawDodged = true;
            expect(evaded).toHaveLength(1);
            expect(w.fighters[1]!.storedBonus).toBe(tc.baseTotal);
            expect(dmgSum).toBe(tc.baseTotal * tc.count);
            expect(10000 - w.fighters[1]!.hp).toBe(tc.baseTotal * tc.count);
          } else {
            sawHit = true;
            expect(dmgSum).toBe(tc.baseTotal * (tc.count + 1));
            expect(10000 - w.fighters[1]!.hp).toBe(tc.baseTotal * (tc.count + 1));
          }
        }
        expect(sawDodged).toBe(true);
        expect(sawHit).toBe(true);
      }

      // Releasing cast procs (baoKich/nhatDiem) are lost when Ninja dodges the release
      setForcedProcs(['nhatDiem', 'baoKich']);
      let dodgedWithProcs = false;
      for (let seed = 1; seed <= 40; seed += 1) {
        const w = mk(seed * 5, [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
          { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'ninja', maxHp: 10000, hp: 10000 },
        ]);
        w.fighters[0].kepBank = { targetId: 1, count: 2, lastKepTick: 0 };
        const ev = run(w, 120, castSkill('phongLoi'));
        if (hitsOn(ev, 1).some((e) => e.evaded)) {
          dodgedWithProcs = true;
          expect(10000 - w.fighters[1]!.hp).toBe(280 * 2); // 560, not 280*3 + 560 + 224
          break;
        }
      }
      expect(dodgedWithProcs).toBe(true);
      setForcedProcs([]);
    });

    it('Ngũ Tinh kẹp release: side Ninja / Kiếm khách only receive a single hit (no kẹp multiplier), so dodging avoids all splash damage', () => {
      setForcedProcs(['nguTinh']);
      let ninjaDodgedSide = false;
      let ninjaHitSide = false;
      let kiemDodgedSide = false;

      for (let seed = 1; seed <= 60; seed += 1) {
        const w = mk(seed * 13, [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 10000, hp: 10000 },
          { id: 1, teamId: 1, x: 2, z: 0, characterId: 'thietThuong', maxHp: 10000, hp: 10000 },
          { id: 2, teamId: 1, x: 2, z: 1.5, characterId: 'ninja', maxHp: 10000, hp: 10000 },
          { id: 3, teamId: 1, x: 2, z: -1.5, characterId: 'kiemKhach', maxHp: 10000, hp: 10000 },
        ]);
        w.fighters[0].kepBank = { targetId: 1, count: 2, lastKepTick: 0 };
        const ev = run(w, 100, castSkill('phongLoi'));
        expect(10000 - w.fighters[1]!.hp).toBe(280 * 3);

        const h2 = hitsOn(ev, 2);
        if (h2.some((e) => e.evaded)) {
          ninjaDodgedSide = true;
          expect(h2.filter((e) => e.evaded)).toHaveLength(1);
          expect(h2.filter((e) => !e.evaded)).toHaveLength(0);
          expect(w.fighters[2]!.hp).toBe(10000);
        } else {
          ninjaHitSide = true;
          expect(10000 - w.fighters[2]!.hp).toBe(280);
        }

        const h3 = hitsOn(ev, 3);
        const evaded3 = h3.filter((e) => e.evaded).length;
        if (evaded3 > 0) {
          kiemDodgedSide = true;
          expect(h3.filter((e) => !e.evaded)).toHaveLength(0);
          expect(w.fighters[3]!.hp).toBe(10000);
        } else {
          const hutMauHeal3 = ev
            .filter((e): e is Extract<SimEvent, { type: 'proc' }> => e.type === 'proc' && e.procId === 'hutMau' && e.actor === 3)
            .reduce((s, e) => s + (e.heal ?? 0), 0);
          expect(10000 - w.fighters[3]!.hp + hutMauHeal3).toBe(280);
        }
      }

      expect(ninjaDodgedSide).toBe(true);
      expect(ninjaHitSide).toBe(true);
      expect(kiemDodgedSide).toBe(true);
      setForcedProcs([]);
    });

    it('accumulated kẹp damage after dodge is never dodged again and triggers Đao khách Phản đòn normally + shows floating popup', () => {
      setForcedProcs([]);
      let reflectedHits = 0;
      let directHits = 0;
      const N = 400; // one hit per cast now (was 3), so ~5x casts keeps the reflect-rate sample size

      for (let seed = 1; seed <= N; seed += 1) {
        const w = mk(seed * 17, [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 10000, hp: 10000 },
          { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'daoKhach', maxHp: 10000, hp: 10000, evadeChance: 1 },
        ]);
        w.fighters[0].kepBank = { targetId: 1, count: 2, lastKepTick: 0 };
        const ev = run(w, 100, castSkill('phongLoi'));
        const h1 = hitsOn(ev, 1);
        const evaded1 = h1.filter((e) => e.evaded);
        const landed1 = h1.filter((e) => !e.evaded);
        const rf = reflects(ev);

        // Original hit(s) evaded via evadeChance=1, kẹp carry (2x) NEVER dodged again and subject to 30% reflect per hit
        expect(evaded1).toHaveLength(PL_HITS.length);
        expect(landed1.length + rf.length).toBe(PL_HITS.length);
        reflectedHits += rf.length;
        directHits += landed1.length;

        const expectedReflectedDmg = rf.reduce((s, e) => s + e.dmg, 0);
        const expectedTargetDmg = landed1.reduce((s, e) => s + e.dmg, 0);
        expect(10000 - w.fighters[0]!.hp).toBe(expectedReflectedDmg);
        expect(10000 - w.fighters[1]!.hp).toBe(expectedTargetDmg);
      }

      const reflectRate = reflectedHits / (reflectedHits + directHits);
      expect(reflectRate).toBeGreaterThan(0.22);
      expect(reflectRate).toBeLessThan(0.38);

      // CombatOverlay shows BOTH "Né" and the accumulated kẹp damage number on the same tick
      const wO = mk(1, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong' },
        { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'kiemKhach' },
      ]);
      const overlay = createCombatOverlayState(40, 10, 0);
      feedCombatOverlayEvents(
        overlay,
        [
          { type: 'hit', tick: 30, actor: 0, targetId: 1, skillId: 'phongLoi', dmg: 0, evaded: true, hitIndex: 0, multiplier: 4 },
          { type: 'hit', tick: 30, actor: 0, targetId: 1, skillId: 'phongLoi', dmg: 120, evaded: false, hitIndex: 0, multiplier: 3 },
        ],
        wO,
        (id) => ({ x: id, z: 0 }),
      );
      const evadeSlot = overlay.slots.find((s) => s.active && s.kind === 'evade' && s.text === 'Né');
      const dmgSlot = overlay.slots.find((s) => s.active && s.text === '120');
      expect(evadeSlot).toBeDefined();
      expect(dmgSlot).toBeDefined();
      expect(evadeSlot!.offsetPxX !== dmgSlot!.offsetPxX || evadeSlot!.stackPushPxY !== dmgSlot!.stackPushPxY).toBe(true);
    });
  });

  describe('3. Bạo Độc (Ninja) thành vùng 3.5m tại đầu chiêu', () => {
    it('poisons enemies within 3.5m (including 2.5m), skips 3.6m enemy, skips allies and dead enemies', () => {
      const w = mk(1, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
        { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'thietThuong' }, // selected target (1.2m)
        { id: 2, teamId: 1, x: 0, z: 2.5, characterId: 'cungThu' }, // non-selected enemy at 2.5m (inside 3.5m)
        { id: 3, teamId: 1, x: 3.6, z: 0, characterId: 'thietThuong' }, // enemy at 3.6m (outside 3.5m)
        { id: 4, teamId: 0, x: -1.0, z: 0, characterId: 'kiemKhach' }, // ally inside 1.0m
        { id: 5, teamId: 1, x: 0, z: -0.8, characterId: 'cungThu', hp: 0 }, // dead enemy inside 0.8m
      ]);
      w.fighters[0]!.docTan = 1;

      const ev = run(w, 40, castSkill('baoDoc'));
      const statuses = ev.filter((e): e is Extract<SimEvent, { type: 'status' }> => e.type === 'status' && e.status === 'poison');
      expect(statuses.map((s) => s.targetId)).toEqual([1, 2]);

      expect(w.fighters[1]!.poisonTicks).toBeGreaterThan(400);
      expect(w.fighters[1]!.maxHp).toBe(750);
      expect(w.fighters[2]!.poisonTicks).toBeGreaterThan(400);
      expect(w.fighters[2]!.maxHp).toBe(600);

      expect(w.fighters[3]!.poisonTicks).toBe(0);
      expect(w.fighters[3]!.maxHp).toBe(1000);
      expect(w.fighters[4]!.poisonTicks).toBe(0);
      expect(w.fighters[4]!.maxHp).toBe(900);
      expect(w.fighters[5]!.poisonTicks).toBe(0);

      // Poison +100 base bonus works on both poisoned enemies and restores cleanly after 10s
      const hitEnemy2 = run(w, 60, (t) =>
        t === 0 ? [{ actor: 0, type: 'target', targetId: 2, autoAttack: false }, { actor: 0, type: 'skill', skillId: 'normal' }] : [],
      );
      expect(hits(hitEnemy2)[0]!.dmg).toBe(150); // 50 normal + 100 Bạo Độc bonus

      run(w, 600);
      expect(w.fighters[1]!.poisonTicks).toBe(0);
      expect(w.fighters[1]!.maxHp).toBe(1000);
      expect(w.fighters[2]!.poisonTicks).toBe(0);
      expect(w.fighters[2]!.maxHp).toBe(850);
    });

    it('evaluates 3.5m radius at cast start (not commit time)', () => {
      const w = mk(2, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
        { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'thietThuong' },
        { id: 2, teamId: 1, x: 0, z: 3.8, characterId: 'cungThu' },
      ]);
      w.fighters[0]!.docTan = 1;
      const ev = run(w, 40, (t) => {
        if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'baoDoc' }];
        // Target 1 moves out past 3.5m, enemy 2 moves inside 2.0m after cast start
        if (t === 1) return [{ actor: 1, type: 'move', x: 5.0, z: 0 }, { actor: 2, type: 'move', x: 0, z: 1.0 }];
        return [];
      });
      expect(w.fighters[1]!.x).toBeGreaterThan(3.5);
      expect(w.fighters[1]!.poisonTicks).toBeGreaterThan(400);
      expect(w.fighters[2]!.poisonTicks).toBe(0);
      expect(ev.some((e) => e.type === 'status' && e.targetId === 1 && e.status === 'poison')).toBe(true);
      expect(ev.some((e) => e.type === 'status' && e.targetId === 2 && e.status === 'poison')).toBe(false);
    });

    it('Phản đòn on AoE Bạo Độc is rolled independently per Đao khách in 2m', () => {
      let sawMixed = false;
      let daoReflected = 0;
      let daoPoisoned = 0;

      for (let seed = 1; seed <= 80; seed += 1) {
        const w = mk(seed * 29, [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
          { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'thietThuong' },
          { id: 2, teamId: 1, x: 0, z: 1.5, characterId: 'daoKhach' },
          { id: 3, teamId: 1, x: 0, z: -1.5, characterId: 'daoKhach' },
        ]);
        w.fighters[0]!.docTan = 1;
        const ev = run(w, 40, castSkill('baoDoc'));
        // Non-reflect enemy in 2m always poisoned
        expect(w.fighters[1]!.poisonTicks).toBeGreaterThan(400);

        const rf = reflects(ev);
        for (const id of [2, 3]) {
          if (rf.some((r) => r.actor === id && r.reflectedStatus === 'poison')) {
            daoReflected += 1;
            expect(w.fighters[id]!.poisonTicks).toBe(0);
            expect(w.fighters[0]!.poisonTicks).toBeGreaterThan(400);
          } else {
            daoPoisoned += 1;
            expect(w.fighters[id]!.poisonTicks).toBeGreaterThan(400);
          }
        }
        if ((w.fighters[2]!.poisonTicks > 0) !== (w.fighters[3]!.poisonTicks > 0)) {
          sawMixed = true;
        }
      }

      expect(sawMixed).toBe(true);
      expect(daoReflected / (daoReflected + daoPoisoned)).toBeGreaterThan(0.2);
      expect(daoReflected / (daoReflected + daoPoisoned)).toBeLessThan(0.4);
    });

    it('CombatOverlay displays Trúng Độc and SkillFx activates poison status rings on each poisoned target', async () => {
      const w = mk(1, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
        { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'thietThuong' },
        { id: 2, teamId: 1, x: 0, z: 1.5, characterId: 'cungThu' },
      ]);
      const overlay = createCombatOverlayState(40, 10, 0);
      feedCombatOverlayEvents(
        overlay,
        [
          { type: 'status', tick: 30, actor: 0, targetId: 1, status: 'poison' },
          { type: 'status', tick: 30, actor: 0, targetId: 2, status: 'poison' },
        ],
        w,
        (id) => ({ x: id, z: 0 }),
      );
      const popups = overlay.slots.filter((s) => s.active && s.text === 'Trúng Độc');
      expect(popups.map((p) => p.targetId)).toEqual([1, 2]);

      const { createSkillFx } = await import('../../render/vfx/skillFx');
      const { createVfxSystem } = await import('../../render/vfx/vfxSystem');
      const sfx = createSkillFx();
      const vfx = createVfxSystem();
      vfx.triggerBaoDocMist(0, 0, 3.5, 1.0);
      vfx.update(0.1);
      expect(vfx.getStats().poisonMists).toBeGreaterThanOrEqual(1);
      sfx.setStatus(1, 1.2, 0, false, true);
      sfx.setStatus(2, 0, 1.5, false, true);
      sfx.update(0.1, () => null);
      // Poison status rings exist for both targets (plus fireballs group)
      expect(sfx.group.children.length).toBeGreaterThanOrEqual(3);
      vfx.dispose();
      sfx.clearFx();
      sfx.dispose();
    });
  });

  describe('4 & 5. Vietnamese descriptions & PendingHit snapshot/hash/wire', () => {
    it('updates skilldesc/charinfo for Ngũ Tinh and Bạo Độc', () => {
      expect(t('skilldesc.baoDoc')).toContain('2,8m');
      expect(t('charinfo.ninja.f2')).toContain('2,8m');
      expect(t('skilldesc.phongLoi')).toContain('Ngũ Tinh');
      expect(t('select.procGuideBody')).toContain('né');
    });

    it('noDodge, nguTinhDodgedIds, and nguTinhPassedIds stay bit-exact across snapshot/hash/wire', () => {
      setForcedProcs(['nguTinh']);
      const w = mk(11, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
        { id: 1, teamId: 1, x: 2, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
        { id: 2, teamId: 1, x: 2, z: 1.5, characterId: 'ninja', maxHp: 5000, hp: 5000 },
      ]);
      // Run past commit (tick 30): the main hit(s) + equally many nguTinhOnly hits scheduled at spear touch (tick 66)
      run(w, 32, castSkill('phongLoi'));
      expect(w.pendingHits.length).toBe(PL_HITS.length * 2);
      w.pendingHits[0]!.noDodge = true;
      const ngHit = w.pendingHits.find((h) => h.nguTinhOnly)!;
      ngHit.nguTinhDodgedIds = [2, 3];
      ngHit.nguTinhPassedIds = [4];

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

      run(w, 50);
      run(restored, 50);
      expect(hashWorld(restored)).toBe(hashWorld(w));
      setForcedProcs([]);
    });
  });
});
