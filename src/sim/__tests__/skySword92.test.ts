import { modeTicks } from '../config';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  THIEN_KIEM_CHARGE_TICKS,
  THIEN_KIEM_COOLDOWN,
  THIEN_KIEM_DMG_MAX,
  THIEN_KIEM_DMG_MIN,
  THIEN_KIEM_DROP_TICKS,
  THIEN_KIEM_DURATION,
  THIEN_KIEM_MIN_LEVEL,
  THIEN_KIEM_RANGE,
  THIEN_KIEM_SKILL,
  XUYEN_VAN_TIEN_CHARGE_TICKS,
  XUYEN_VAN_TIEN_COOLDOWN,
  XUYEN_VAN_TIEN_DMG_MAX,
  XUYEN_VAN_TIEN_DMG_MIN,
  XUYEN_VAN_TIEN_MIN_LEVEL,
  XUYEN_VAN_TIEN_SKILL,
  createTamLoWorld,
  createWorld,
  findFighter,
  getCharacter,
  getSkill,
  hashWorld,
  recomputeTamLoVision,
  restoreWorld,
  snapshot,
  snapshotWorld,
  step,
  tamLoUltDamage,
} from '../index';
import { TAM_LO_MAX_LEVEL, tamLoLevelDamageMult } from '../tamLo/levels';
import { RAGE_DURATION_TICKS } from '../config';
import { setAutoPotionEnabled } from '../combat';
import { setForcedProcs } from '../procs';
import { createInitialBoss } from '../boss';
import { createTamLoMinion } from '../tamLo/tamLo';
import { tamLoWardTargetId } from '../tamLo/wards';
import { compressSnapshot, decodeCommand, decompressSnapshot, encodeCommand } from '../../net/protocol';
import { createAiController } from '../../game/ai';
import { ALL_SLOTS, createHotbarStore, defaultLayout } from '../../game/hotbar';
import type { BalanceId, Command, FighterInit, FighterState, SimEvent, World } from '../types';

function runTicks(w: World, ticks: number, fn?: (t: number) => Command[]): SimEvent[] {
  const out: SimEvent[] = [];
  for (let t = 0; t < ticks; t += 1) {
    out.push(...step(w, fn ? fn(t) : []));
  }
  return out;
}

function mkTamLo(
  blueChars: readonly string[],
  redChars: readonly string[],
  balance: BalanceId = 'v1',
  seed = 9201,
): World {
  const inits: FighterInit[] = [];
  let id = 0;
  for (const ch of blueChars) {
    inits.push({ id: id++, teamId: 0, characterId: ch, x: 0, z: 0, hp: 6000, maxHp: 6000 });
  }
  for (const ch of redChars) {
    inits.push({ id: id++, teamId: 1, characterId: ch, x: 10, z: 0, hp: 6000, maxHp: 6000 });
  }
  const w = createWorld({
    seed,
    config: { countdownTicks: 0, mode: 'tamLo', balance },
    fighters: inits as [FighterInit, FighterInit, ...FighterInit[]],
  });
  w.minions.length = 0;
  recomputeTamLoVision(w);
  return w;
}

function place(f: FighterState, x: number, z: number): void {
  f.x = x;
  f.z = z;
  f.moveTarget = null;
  f.targetId = null;
}

describe('92a — Level lock (lv5), Cung Thủ F2 curve (1000..2000), Kiếm Khách F2 Thiên Kiếm Giáng', () => {
  beforeEach(() => {
    setForcedProcs([]);
    setAutoPotionEnabled(false);
  });

  afterAll(() => {
    setForcedProcs([]);
    setAutoPotionEnabled(false);
  });

  describe('Skill tables & mode availability', () => {
    it('places thienKiem on kiemKhach F2 ONLY in tamLo (v1 & v2), and locks both F2 ults at minLevel 5', () => {
      expect(getCharacter('kiemKhach', 'v1', 'loiDai').skills[1]).toBeNull();
      expect(getCharacter('kiemKhach', 'v2', 'loiDai').skills[1]).toBeNull();
      expect(getCharacter('kiemKhach', 'v1', 'theLucChien').skills[1]).toBeNull();
      expect(getCharacter('kiemKhach', 'v2', 'theLucChien').skills[1]).toBeNull();
      expect(getCharacter('kiemKhach', 'v1', 'tamLo').skills[1]).toBe('thienKiem');
      expect(getCharacter('kiemKhach', 'v2', 'tamLo').skills[1]).toBe('thienKiem');

      expect(getSkill('thienKiem')).toBeUndefined();
      expect(getSkill('thienKiem', 'loiDai')).toBeUndefined();
      expect(getSkill('thienKiem', 'theLucChien')).toBeUndefined();
      expect(getSkill('thienKiem', 'tamLo')).toEqual({ ...THIEN_KIEM_SKILL, cooldown: 120 * 48 });

      expect(THIEN_KIEM_MIN_LEVEL).toBe(5);
      expect(XUYEN_VAN_TIEN_MIN_LEVEL).toBe(5);
      expect(THIEN_KIEM_SKILL.minLevel).toBe(5);
      expect(XUYEN_VAN_TIEN_SKILL.minLevel).toBe(5);
      expect(THIEN_KIEM_RANGE).toBe(5);
      expect(THIEN_KIEM_CHARGE_TICKS).toBe(21);
      expect(THIEN_KIEM_DROP_TICKS).toBe(21);
      expect(THIEN_KIEM_DURATION).toBe(42);
      expect(THIEN_KIEM_COOLDOWN).toBe(7200);
      expect(THIEN_KIEM_SKILL.mpCost).toBe(0);
      expect(THIEN_KIEM_SKILL.heroOnly).toBe(true);
      expect(THIEN_KIEM_SKILL.uninterruptible).toBe(true);

      // Absent / ignored in Lôi Đài and TLC even at level 18
      for (const mode of ['loiDai', 'theLucChien'] as const) {
        const w = createWorld({
          seed: 9202,
          config: { countdownTicks: 0, tlcWaitTicks: 0, mode },
          fighters: [
            { id: 0, teamId: 0, characterId: 'kiemKhach', x: 0, z: 0 },
            { id: 1, teamId: 1, characterId: 'thietThuong', x: 3, z: 0 },
          ],
        });
        w.fighters[0]!.level = 18;
        const ev = step(w, [
          { actor: 0, type: 'target', targetId: 1, autoAttack: false },
          { actor: 0, type: 'skill', skillId: 'thienKiem' },
        ]);
        expect(ev.some((e) => e.type === 'skySwordStart' || e.type === 'castStart')).toBe(false);
        expect(w.fighters[0]!.cooldowns.thienKiem ?? 0).toBe(0);
      }
    });

    it('rejects both xuyenVanTien and thienKiem cleanly at level 4 (no cost, no queue, no cancel, no recall cancel)', () => {
      // Cung Thủ lv 4
      const wa = mkTamLo(['cungThu'], ['thietThuong']);
      const a0 = wa.fighters[0]!;
      a0.level = 4;
      place(a0, 0, 0);
      place(wa.fighters[1]!, 8, 0);
      step(wa, [{ actor: 0, type: 'recall' }]);
      expect(a0.recallTicks).toBeGreaterThan(0);
      const evA = step(wa, [{ actor: 0, type: 'aimSkill', skillId: 'xuyenVanTien', x: 8, z: 0 }]);
      expect(evA.some((e) => e.type === 'castStart' || e.type === 'queued' || e.type === 'bigArrowFire')).toBe(false);
      expect(a0.recallTicks).toBeGreaterThan(0);
      expect(a0.cooldowns.xuyenVanTien ?? 0).toBe(0);
      expect(a0.queuedSkillId).toBeNull();

      // Kiếm Khách lv 4 (idle, recalling, and mid-F1)
      const wk = mkTamLo(['kiemKhach'], ['thietThuong']);
      const k0 = wk.fighters[0]!;
      k0.level = 4;
      place(k0, 0, 0);
      place(wk.fighters[1]!, 3, 0);
      step(wk, [{ actor: 0, type: 'recall' }]);
      const recBefore = k0.recallTicks;
      const evK = step(wk, [
        { actor: 0, type: 'target', targetId: 1, autoAttack: false },
        { actor: 0, type: 'skill', skillId: 'thienKiem' },
      ]);
      expect(evK.some((e) => e.type === 'skySwordStart' || e.type === 'castStart' || e.type === 'queued')).toBe(false);
      expect(k0.recallTicks).toBe(recBefore - 1);
      expect(k0.cooldowns.thienKiem ?? 0).toBe(0);
      expect(k0.queuedSkillId).toBeNull();

      // Mid-F1 cast must NOT be cancelled or queued at level 4
      place(wk.fighters[1]!, 1.2, 0);
      k0.targetId = 1;
      step(wk, [{ actor: 0, type: 'skill', skillId: 'kiemPhap' }]);
      expect(k0.cast?.skillId).toBe('kiemPhap');
      const evMid = step(wk, [{ actor: 0, type: 'skill', skillId: 'thienKiem' }]);
      expect(evMid.some((e) => e.type === 'cancel' || e.type === 'queued')).toBe(false);
      expect(k0.cast?.skillId).toBe('kiemPhap');
      expect(k0.queuedSkillId).toBeNull();
    });
  });

  describe('Shared level damage curve (lv 5 / 11 / 18) without tamLoLevelDamageMult', () => {
    it('matches exact linear formula for both Xuyên Vân Tiễn (1000..2000) and Thiên Kiếm Giáng (800..1500)', () => {
      expect(tamLoUltDamage(1000, 2000, 5)).toBe(1000);
      expect(tamLoUltDamage(1000, 2000, 11)).toBe(Math.round(1000 + (1000 * 6) / 13)); // 1462
      expect(tamLoUltDamage(1000, 2000, TAM_LO_MAX_LEVEL)).toBe(2000);
      expect(tamLoUltDamage(800, 1500, 5)).toBe(800);
      expect(tamLoUltDamage(800, 1500, 11)).toBe(Math.round(800 + (700 * 6) / 13)); // 1123
      expect(tamLoUltDamage(800, 1500, TAM_LO_MAX_LEVEL)).toBe(1500);

      for (const lv of [5, 11, 18]) {
        // Cung Thủ F2 damage measured at release (bump level mid-charge to confirm release-time level!)
        const wc = mkTamLo(['cungThu'], ['thietThuong'], 'v1', 9210 + lv);
        const shooter = wc.fighters[0]!;
        const foeC = wc.fighters[1]!;
        shooter.level = Math.max(5, lv - 1);
        place(shooter, 0, 0);
        place(foeC, 12, 0);
        step(wc, [{ actor: 0, type: 'aimSkill', skillId: 'xuyenVanTien', x: 12, z: 0 }]);
        runTicks(wc, 5);
        shooter.level = lv; // level up before arrow release
        const evC = runTicks(wc, 100);
        const hitC = evC.find((e) => e.type === 'hit' && e.skillId === 'xuyenVanTien');
        const expectC = Math.round(tamLoUltDamage(XUYEN_VAN_TIEN_DMG_MIN, XUYEN_VAN_TIEN_DMG_MAX, lv));
        expect(hitC?.type === 'hit' && hitC.dmg).toBe(expectC);
        expect(expectC).not.toBe(Math.round(expectC * tamLoLevelDamageMult(lv)));

        // Kiếm Khách F2 damage measured at commit (level-up mid-charge is reflected, not doubled by tamLoLevelDamageMult)
        const wk = mkTamLo(['kiemKhach'], ['thietThuong'], 'v1', 9220 + lv);
        const sword = wk.fighters[0]!;
        const foeK = wk.fighters[1]!;
        sword.level = lv;
        place(sword, 0, 0);
        place(foeK, 4, 0);
        step(wk, [
          { actor: 0, type: 'target', targetId: 1, autoAttack: false },
          { actor: 0, type: 'skill', skillId: 'thienKiem' },
        ]);
        const evK = runTicks(wk, THIEN_KIEM_DURATION + 5);
        const hitK = evK.find((e) => e.type === 'hit' && e.skillId === 'thienKiem');
        const expectK = Math.round(tamLoUltDamage(THIEN_KIEM_DMG_MIN, THIEN_KIEM_DMG_MAX, lv));
        expect(hitK?.type === 'hit' && hitK.dmg).toBe(expectK);
        if (lv > 5) {
          expect(expectK).not.toBe(Math.round(expectK * tamLoLevelDamageMult(lv)));
        }
      }
    });

    it('92b: ignores Nộ, items, crit, procs, Tụ Kiếm, dodgeBuff and target vulnerability, but keeps weakening debuffs and shields', () => {
      // v1: Bạo Kiếm, dodgeBuff, Nộ, damage/crit items and a weakened, armour-broken target add nothing
      setForcedProcs(['baoKiem']);
      const w1 = mkTamLo(['kiemKhach'], ['thietThuong'], 'v1', 9230);
      const kk1 = w1.fighters[0]!;
      const foe1 = w1.fighters[1]!;
      kk1.level = 11;
      kk1.rageTicks = RAGE_DURATION_TICKS;
      kk1.dodgeBuff = 0.3;
      kk1.inv.slots = ['doatMenhDao', 'phaGiapChuy'];
      foe1.inv.abStacks = 3;
      foe1.inv.abTicks = 600;
      foe1.suyNhuocTicks = 600;
      foe1.phaTheTicks = 600;
      kk1.kepBank = { targetId: 1, count: 3, lastKepTick: w1.tick };
      place(kk1, 0, 0);
      place(foe1, 3, 0);
      step(w1, [
        { actor: 0, type: 'target', targetId: 1, autoAttack: false },
        { actor: 0, type: 'skill', skillId: 'thienKiem' },
      ]);
      const ev1 = runTicks(w1, THIEN_KIEM_DURATION + 5);
      const base11 = tamLoUltDamage(THIEN_KIEM_DMG_MIN, THIEN_KIEM_DMG_MAX, 11);
      const hit1 = ev1.find((e) => e.type === 'hit' && e.skillId === 'thienKiem');
      expect(hit1?.type === 'hit' && hit1.dmg).toBe(Math.round(base11));
      expect(ev1.some((e) => e.type === 'proc' && e.procId === 'baoKiem')).toBe(false);
      expect(kk1.dodgeBuff).toBe(0.3); // kept for the next normal hit
      expect(kk1.kepBank?.count).toBe(3); // no kẹp consumed!

      // v2: Kiếm Khí and Tụ Kiếm add nothing and are not spent; poison adds nothing; target shield absorbs part of hit
      setForcedProcs(['kiemKhi']);
      const w2 = mkTamLo(['kiemKhach'], ['cungThu'], 'v2', 9231);
      const kk2 = w2.fighters[0]!;
      const foe2 = w2.fighters[1]!;
      kk2.level = 5;
      kk2.tuKiem = 2;
      kk2.tuKiemAmt = 200;
      kk2.tuKiemTicks = 300;
      foe2.shield = 300;
      foe2.poisonTicks = 600;
      place(kk2, 0, 0);
      place(foe2, 4, 0);
      const hpBefore = foe2.hp;
      step(w2, [
        { actor: 0, type: 'target', targetId: 1, autoAttack: false },
        { actor: 0, type: 'skill', skillId: 'thienKiem' },
      ]);
      const ev2 = runTicks(w2, THIEN_KIEM_DURATION + 5);
      const hit2 = ev2.find((e) => e.type === 'hit' && e.skillId === 'thienKiem');
      const totalRaw = 800;
      expect(hit2?.type === 'hit' && hit2.dmg).toBe(totalRaw);
      expect(foe2.shield).toBeLessThan(300); // shield absorbed part of damage
      expect(hpBefore - foe2.hp).toBeLessThan(totalRaw);
      expect(kk2.tuKiem).toBe(2);
      expect(kk2.tuKiemAmt).toBe(200);

      // Weakened attacker still deals less.
      setForcedProcs(null);
      const w3 = mkTamLo(['kiemKhach'], ['thietThuong'], 'v1', 9232);
      const kk3 = w3.fighters[0]!;
      kk3.level = 5;
      kk3.suyNhuocTicks = 600;
      place(kk3, 0, 0);
      place(w3.fighters[1]!, 4, 0);
      step(w3, [
        { actor: 0, type: 'target', targetId: 1, autoAttack: false },
        { actor: 0, type: 'skill', skillId: 'thienKiem' },
      ]);
      const hit3 = runTicks(w3, THIEN_KIEM_DURATION + 5).find((e) => e.type === 'hit' && e.skillId === 'thienKiem');
      expect(hit3?.type === 'hit' && hit3.dmg).toBe(680);

      // Đoạt Mệnh Đao's 12% critical never applies.
      for (let seed = 0; seed < 40; seed += 1) {
        const w4 = mkTamLo(['kiemKhach'], ['thietThuong'], 'v1', 9300 + seed);
        const kk4 = w4.fighters[0]!;
        kk4.level = 5;
        kk4.inv.slots = ['doatMenhDao'];
        place(kk4, 0, 0);
        place(w4.fighters[1]!, 4, 0);
        step(w4, [
          { actor: 0, type: 'target', targetId: 1, autoAttack: false },
          { actor: 0, type: 'skill', skillId: 'thienKiem' },
        ]);
        const hit4 = runTicks(w4, THIEN_KIEM_DURATION + 5).find((e) => e.type === 'hit' && e.skillId === 'thienKiem');
        expect(hit4?.type === 'hit' && hit4.dmg).toBe(800);
      }
    });
  });

  describe('Thiên Kiếm Giáng range, targeting, chase, timing, events, and queueing', () => {
    it('casts immediately at exactly 5m, chases beyond 5m without F1/normal, and rejects invalid/non-hero/invisible targets without auto-targeting', () => {
      // Exact 5.0m -> immediate cast
      const w5 = mkTamLo(['kiemKhach'], ['thietThuong']);
      w5.fighters[0]!.level = 5;
      place(w5.fighters[0]!, 0, 0);
      place(w5.fighters[1]!, THIEN_KIEM_RANGE, 0);
      const startTick = w5.tick;
      const ev5 = step(w5, [
        { actor: 0, type: 'target', targetId: 1, autoAttack: false },
        { actor: 0, type: 'skill', skillId: 'thienKiem' },
      ]);
      expect(ev5.some((e) => e.type === 'skySwordStart' && e.actor === 0 && e.targetId === 1 && e.landTick === startTick + THIEN_KIEM_DURATION)).toBe(true);
      expect(w5.fighters[0]!.cast?.skillId).toBe('thienKiem');
      expect(w5.fighters[0]!.cooldowns.thienKiem).toBe(modeTicks('tamLo', THIEN_KIEM_COOLDOWN));

      // 8m -> chases without F1/normal, auto-casts once <= 5m
      const wChase = mkTamLo(['kiemKhach'], ['thietThuong']);
      wChase.fighters[0]!.level = 5;
      place(wChase.fighters[0]!, 0, 0);
      place(wChase.fighters[1]!, 8, 0);
      step(wChase, [
        { actor: 0, type: 'target', targetId: 1, autoAttack: true },
        { actor: 0, type: 'skill', skillId: 'thienKiem' },
      ]);
      expect(wChase.fighters[0]!.state).toBe('chase');
      expect(wChase.fighters[0]!.chaseSkillId).toBe('thienKiem');
      expect(wChase.fighters[0]!.autoAttack).toBe(false);
      expect(wChase.fighters[0]!.cooldowns.thienKiem ?? 0).toBe(0);
      const chEvs = runTicks(wChase, 40);
      expect(chEvs.some((e) => e.type === 'castStart' && (e.skillId === 'kiemPhap' || e.skillId === 'normal'))).toBe(false);
      expect(chEvs.some((e) => e.type === 'skySwordStart')).toBe(true);

      // Invalid targets: null, minion, boss, structure, ward, stealthed ninja -> ALL ignored without auto-targeting nearby visible hero
      const wBad = mkTamLo(['kiemKhach'], ['thietThuong', 'ninja']);
      const kk = wBad.fighters[0]!;
      kk.level = 5;
      place(kk, 0, 0);
      place(wBad.fighters[1]!, 2, 0); // close visible hero that MUST NOT be auto-targeted!
      place(wBad.fighters[2]!, 3, 0);
      step(wBad, [{ actor: 2, type: 'skill', skillId: 'tangHinh' }]);
      const minion = createTamLoMinion(wBad.tamLo!.nextMinionId++, 'melee', 'mid', 1, 2, 1, 0, 0);
      wBad.minions.push(minion);
      const boss = createInitialBoss(999, 'small', 1);
      boss.x = 2;
      boss.z = -1;
      wBad.bosses.push(boss);
      const struct = wBad.structures.find((s) => s.teamId === 1)!;
      const wardId = wBad.tamLo!.nextWardId++;
      wBad.tamLo!.wards.push({ id: wardId, teamId: 1, ownerId: 1, x: 1, z: 1, expireTick: wBad.tick + 500, hp: 3 });

      const badTargets: Array<number | null> = [null, minion.id, boss.id, struct.id, tamLoWardTargetId({ id: wardId }), wBad.fighters[2]!.id];
      for (const tid of badTargets) {
        kk.targetId = tid;
        const ev = step(wBad, [{ actor: 0, type: 'skill', skillId: 'thienKiem' }]);
        expect(ev.some((e) => e.type === 'skySwordStart' || e.type === 'castStart')).toBe(false);
        expect(kk.cooldowns.thienKiem ?? 0).toBe(0);
      }
      expect(wBad.fighters[1]!.hp).toBe(6000);
    });

    it('is uninterruptible during charge, follows fleeing target past 5m, cannot be dodged, emits skySwordLand, handles early target death and post-commit caster death', () => {
      // Uninterruptible charge + target runs > 5m + undodgeable (evadeChance=1)
      const w = mkTamLo(['kiemKhach'], ['ninja']);
      const kk = w.fighters[0]!;
      const ninja = w.fighters[1]!;
      kk.level = 5;
      ninja.evadeChance = 1.0;
      place(kk, 0, 0);
      place(ninja, 4, 0);
      const t0 = w.tick;
      const startEvs = step(w, [
        { actor: 0, type: 'target', targetId: 1, autoAttack: false },
        { actor: 0, type: 'skill', skillId: 'thienKiem' },
      ]);
      const startEv = startEvs.find((e) => e.type === 'skySwordStart');
      expect(startEv?.type === 'skySwordStart' && startEv.landTick).toBe(t0 + THIEN_KIEM_DURATION);

      // Try cancelling with move during charge -> must NOT cancel
      const mvEvs = step(w, [{ actor: 0, type: 'move', x: -10, z: -10 }]);
      expect(mvEvs.some((e) => e.type === 'cancel')).toBe(false);
      expect(kk.cast?.skillId).toBe('thienKiem');

      // Move target far outside 5m (to x=18) before land
      ninja.x = 18;
      const evs = runTicks(w, THIEN_KIEM_DURATION + 2);
      const landEv = evs.find((e) => e.type === 'skySwordLand');
      expect(landEv).toBeDefined();
      expect(landEv?.type === 'skySwordLand' && landEv.tick).toBe(t0 + THIEN_KIEM_DURATION);
      expect(landEv?.type === 'skySwordLand' && landEv.x).toBe(18);
      const hitEv = evs.find((e) => e.type === 'hit' && e.skillId === 'thienKiem');
      expect(hitEv?.type === 'hit' && !hitEv.evaded && hitEv.dmg === 800).toBe(true);
      expect(ninja.hp).toBe(5200);

      // Target dies before land -> no damage, no skySwordLand, cooldown kept
      const wTDie = mkTamLo(['kiemKhach'], ['thietThuong']);
      wTDie.fighters[0]!.level = 5;
      place(wTDie.fighters[0]!, 0, 0);
      place(wTDie.fighters[1]!, 3, 0);
      step(wTDie, [
        { actor: 0, type: 'target', targetId: 1, autoAttack: false },
        { actor: 0, type: 'skill', skillId: 'thienKiem' },
      ]);
      runTicks(wTDie, THIEN_KIEM_CHARGE_TICKS + 2);
      wTDie.fighters[1]!.hp = 0;
      wTDie.fighters[1]!.state = 'dead';
      const tdEvs = runTicks(wTDie, THIEN_KIEM_DROP_TICKS + 5);
      expect(tdEvs.some((e) => e.type === 'skySwordLand' || (e.type === 'hit' && e.skillId === 'thienKiem'))).toBe(false);
      expect(wTDie.fighters[0]!.cooldowns.thienKiem).toBeGreaterThan(0);

      // Caster dies DURING charge -> cancelled, no land, no dmg
      const wCDie1 = mkTamLo(['kiemKhach'], ['thietThuong']);
      wCDie1.fighters[0]!.level = 5;
      place(wCDie1.fighters[0]!, 0, 0);
      place(wCDie1.fighters[1]!, 3, 0);
      step(wCDie1, [
        { actor: 0, type: 'target', targetId: 1, autoAttack: false },
        { actor: 0, type: 'skill', skillId: 'thienKiem' },
      ]);
      runTicks(wCDie1, 5);
      wCDie1.fighters[0]!.hp = 0;
      wCDie1.fighters[0]!.state = 'dead';
      const cd1Evs = runTicks(wCDie1, 50);
      expect(cd1Evs.some((e) => e.type === 'skySwordLand' || (e.type === 'hit' && e.skillId === 'thienKiem'))).toBe(false);
      expect(wCDie1.fighters[1]!.hp).toBe(6000);

      // Caster dies AFTER commit -> sword STILL drops, hits, and credits kill
      const wCDie2 = mkTamLo(['kiemKhach'], ['thietThuong']);
      wCDie2.fighters[0]!.level = 5;
      wCDie2.fighters[1]!.hp = 500;
      place(wCDie2.fighters[0]!, 0, 0);
      place(wCDie2.fighters[1]!, 3, 0);
      step(wCDie2, [
        { actor: 0, type: 'target', targetId: 1, autoAttack: false },
        { actor: 0, type: 'skill', skillId: 'thienKiem' },
      ]);
      runTicks(wCDie2, THIEN_KIEM_CHARGE_TICKS + 1);
      wCDie2.fighters[0]!.hp = 0;
      wCDie2.fighters[0]!.state = 'dead';
      const cd2Evs = runTicks(wCDie2, THIEN_KIEM_DROP_TICKS + 5);
      expect(cd2Evs.some((e) => e.type === 'skySwordLand')).toBe(true);
      expect(wCDie2.fighters[1]!.hp).toBe(0);
      expect(wCDie2.fighters[0]!.stats.kills).toBe(1);
    });

    it('queues during F1 kiemPhap and repeated F1/normal does not push it out', () => {
      const w = mkTamLo(['kiemKhach'], ['thietThuong']);
      const kk = w.fighters[0]!;
      kk.level = 5;
      place(kk, 0, 0);
      place(w.fighters[1]!, 2, 0);
      step(w, [
        { actor: 0, type: 'target', targetId: 1, autoAttack: false },
        { actor: 0, type: 'skill', skillId: 'kiemPhap' },
      ]);
      runTicks(w, 8);
      const qEvs = step(w, [{ actor: 0, type: 'skill', skillId: 'thienKiem' }]);
      expect(qEvs.some((e) => e.type === 'queued' && e.skillId === 'thienKiem')).toBe(true);
      expect(kk.queuedSkillId).toBe('thienKiem');
      // Repeated F1 and normal must NOT overwrite queued thienKiem
      step(w, [{ actor: 0, type: 'skill', skillId: 'kiemPhap' }]);
      expect(kk.queuedSkillId).toBe('thienKiem');
      step(w, [{ actor: 0, type: 'skill', skillId: 'normal' }]);
      expect(kk.queuedSkillId).toBe('thienKiem');
      const after = runTicks(w, 160);
      expect(after.some((e) => e.type === 'skySwordStart')).toBe(true);
      expect(after.some((e) => e.type === 'skySwordLand')).toBe(true);
    });
  });

  describe('Clone / wire / hash / protocol / hotbar / bots', () => {
    it('round-trips thienKiem skill command and PendingHit.preScaledAttacker across wire/clone/hash; hash unchanged when absent', () => {
      const cmd: Command = { actor: 0, type: 'skill', skillId: 'thienKiem' };
      const enc = encodeCommand(cmd);
      expect(decodeCommand(enc)).toEqual(cmd);

      const base = mkTamLo(['kiemKhach'], ['thietThuong']);
      const hBase = hashWorld(base);
      expect(hashWorld(restoreWorld(snapshotWorld(base)))).toBe(hBase);

      base.fighters[0]!.level = 5;
      place(base.fighters[0]!, 0, 0);
      place(base.fighters[1]!, 3, 0);
      step(base, [
        { actor: 0, type: 'target', targetId: 1, autoAttack: false },
        { actor: 0, type: 'skill', skillId: 'thienKiem' },
      ]);
      runTicks(base, THIEN_KIEM_CHARGE_TICKS + 2);
      expect(base.pendingHits.some((h) => h.skillId === 'thienKiem' && h.preScaledAttacker === true)).toBe(true);

      const snap = snapshotWorld(base);
      const cloned = restoreWorld(snap);
      expect(hashWorld(cloned)).toBe(hashWorld(base));
      expect(snapshot(cloned)).toBe(snapshot(base));

      const roster = base.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, isBot: false, characterId: f.characterId }));
      const wire = JSON.parse(JSON.stringify(compressSnapshot(snap, roster)));
      const back = restoreWorld(decompressSnapshot(wire, base.config, roster));
      expect(back.pendingHits).toEqual(base.pendingHits);
      expect(hashWorld(back)).toBe(hashWorld(base));

      const tweaked = restoreWorld(snap);
      tweaked.pendingHits[0]!.preScaledAttacker = undefined;
      expect(hashWorld(tweaked)).not.toBe(hashWorld(base));
    });

    it('puts thienKiem on Tam Lộ kiemKhach hotbar only and migrates old saved layouts', () => {
      expect(defaultLayout('kiemKhach').f2).toBeNull();
      expect(defaultLayout('kiemKhach', 'tamLo').f2).toBe('thienKiem');

      const mem = new Map<string, string>();
      const store = createHotbarStore({
        getItem: (k) => mem.get(k) ?? null,
        setItem: (k, v) => void mem.set(k, v),
      });
      mem.set(
        'hkghpvp.hotbar.v1',
        JSON.stringify({
          kiemKhach: { f1: 'kiemPhap', f2: 'thienKiem', f5: 'kinhCong' },
          'tamLo:kiemKhach': { f1: 'kiemPhap', f5: 'kinhCong' },
        }),
      );
      expect(ALL_SLOTS.some((s) => store.get('kiemKhach')[s] === 'thienKiem')).toBe(false);
      expect(store.get('kiemKhach', 'tamLo').f2).toBe('thienKiem');
    });

    it('bots: Kiếm Khách normal/hard cast F2 at <= 7m when lethal or dropping HP <= 35% (and keep chasing); easy & lv4 never', () => {
      const mkPair = (diff: 'easy' | 'normal' | 'hard', level: number, foeHp: number, dist: number) => {
        const w = createTamLoWorld({
          seed: 9240,
          config: { countdownTicks: 0 },
          players: [
            { id: 0, teamId: 0, characterId: 'kiemKhach', name: 'KK' },
            { id: 1, teamId: 1, characterId: 'thietThuong', name: 'TT' },
          ],
          teamSize: 1,
        });
        w.minions.length = 0;
        const me = w.fighters[0]!;
        const foe = w.fighters[1]!;
        me.tier = diff;
        me.level = level;
        foe.level = level;
        foe.maxHp = 2000;
        foe.hp = foeHp;
        place(me, 0, -20);
        place(foe, dist, -20);
        recomputeTamLoVision(w);
        return { w, me, foe, ai: createAiController(diff, 9240, 0) };
      };

      // Easy never uses
      const easy = mkPair('easy', 5, 600, 4);
      let easyUsed = false;
      for (let t = 0; t < 60; t += 1) {
        if (easy.ai.nextCommands(easy.w).some((c) => c.type === 'skill' && c.skillId === 'thienKiem')) easyUsed = true;
        step(easy.w, []);
      }
      expect(easyUsed).toBe(false);

      // Hard at level 4 never uses
      const lv4 = mkPair('hard', 4, 600, 4);
      let lv4Used = false;
      for (let t = 0; t < 60; t += 1) {
        if (lv4.ai.nextCommands(lv4.w).some((c) => c.type === 'skill' && c.skillId === 'thienKiem')) lv4Used = true;
        step(lv4.w, []);
      }
      expect(lv4Used).toBe(false);

      // Hard at > 7m never uses
      const far = mkPair('hard', 5, 600, 8.5);
      expect(far.ai.nextCommands(far.w).some((c) => c.type === 'skill' && c.skillId === 'thienKiem')).toBe(false);

      // Normal & Hard at 6.5m when target HP drops <= 35%: emit target + skill, chase cleanly, and land
      for (const diff of ['normal', 'hard'] as const) {
        const p = mkPair(diff, 5, diff === 'hard' ? 700 : 1300, 6.5) /* 96: alone, hard needs a real kill */;
        let fired = false;
        let landed = false;
        for (let t = 0; t < 120; t += 1) {
          const cmds = p.ai.nextCommands(p.w);
          if (cmds.some((c) => c.type === 'skill' && c.skillId === 'thienKiem')) fired = true;
          const evs = step(p.w, cmds);
          if (evs.some((e) => e.type === 'skySwordLand')) {
            landed = true;
            break;
          }
        }
        expect(fired).toBe(true);
        expect(landed).toBe(true);
      }

      // Full HP target (2000 - 800 = 1200 > 35% of 2000 = 700) -> does NOT waste F2
      const highHp = mkPair('hard', 5, 2000, 4);
      expect(highHp.ai.nextCommands(highHp.w).some((c) => c.type === 'skill' && c.skillId === 'thienKiem')).toBe(false);
      expect(findFighter(highHp.w, 0)?.id).toBe(0);
    });
  });
});
