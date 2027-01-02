import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { t, tMode } from '../../i18n';
import { dealHitOutcome } from '../combat';
import { getCharacter, maxShieldOf } from '../characters';
import { rollProcs, setForcedProcs } from '../procs';
import * as rngMod from '../rng';
import { getSkill, getSkillFor, thienMaDamageOf } from '../skills';
import { handleUseItemCommand } from '../tamLo/itemsStep';
import { isTamLoBodyClearAt, isTamLoSightClear } from '../tamLo/nav';
import { TAM_LO_FOUNTAINS } from '../tamLo/mapConfig';
import { createTamLoMinion } from '../tamLo/tamLo';
import { recomputeTamLoVision } from '../tamLo/vision';
import type { Command, FighterState, PendingHit, SimEvent, World } from '../types';
import { createTamLoWorld, createTheLucChienWorld, createWorld, step } from '../world';

type Player = { name: string; characterId: string; teamId: 0 | 1 };

/** Open Tam Lộ ground far from towers / fountains, with an 8m clear line along +x. */
function openSpot(world: World): { x: number; z: number } {
  for (let z = -40; z <= 40; z += 2) {
    for (let x = -40; x <= 40; x += 2) {
      let ok = true;
      for (let d = 0; d <= 10 && ok; d += 0.5) ok = isTamLoBodyClearAt(x + d, z) && isTamLoBodyClearAt(x + d, z + 6);
      if (!ok || !isTamLoSightClear(x, z, x + 10, z) || !isTamLoSightClear(x, z, x + 5, z + 6)) continue;
      if (world.structures.some((s) => Math.hypot(s.x - x, s.z - z) < 25)) continue;
      if (TAM_LO_FOUNTAINS.some((f) => Math.hypot(f.x - x, f.z - z) < 25)) continue;
      return { x, z };
    }
  }
  throw new Error('no open spot');
}

/** Tam Lộ world in the fighting phase: listed players at an open spot (team 0 at x, others +dx), bots parked at home. */
function mkTamLo(players: Player[], seed = 2301): { w: World; by: (name: string) => FighterState; at: { x: number; z: number } } {
  const w = createTamLoWorld({ seed, config: { evadeChance: 0 }, players });
  for (let i = 0; i < 400 && w.phase !== 'fighting'; i += 1) step(w);
  expect(w.phase).toBe('fighting');
  const at = openSpot(w);
  for (const f of w.fighters) {
    f.cooldowns = {};
    f.x = f.teamId === 0 ? -74 : 74;
    f.z = f.teamId === 0 ? -74 : 74;
  }
  w.minions.length = 0;
  const by = (name: string): FighterState => w.fighters.find((f) => f.name === name)!;
  return { w, by, at };
}

function mkLoiDai(a: string, b: string, dist: number): World {
  return createWorld({
    seed: 23,
    config: { countdownTicks: 0, warmupTicks: 0, hpPotionsPerRound: 0, mpPotionsPerRound: 0, evadeChance: 0, balance: 'v2' },
    fighters: [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: a },
      { id: 1, teamId: 1, x: dist, z: 0, characterId: b },
    ],
  });
}

function run(w: World, ticks: number, cmdsAt: (k: number) => Command[] = () => []): SimEvent[] {
  const out: SimEvent[] = [];
  if (w.config.mode === 'tamLo') recomputeTamLoVision(w);
  for (let k = 0; k < ticks; k += 1) {
    out.push(...step(w, cmdsAt(k)));
    if (w.config.mode === 'tamLo') w.minions.length = 0;
  }
  return out;
}

const castOn = (actor: number, target: number, skillId: string) => (k: number): Command[] =>
  k === 0
    ? [
        { actor, type: 'target', targetId: target, autoAttack: false },
        { actor, type: 'skill', skillId },
      ]
    : [];
const hitsBy = (ev: readonly SimEvent[], actor: number) =>
  ev.filter((e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit' && e.actor === actor && !e.evaded);

function hitNow(w: World, attackerId: number, targetId: number, fx: readonly string[]): void {
  const hit: PendingHit = {
    id: w.nextHitId++,
    attackerId,
    targetId,
    skillId: 'normal',
    hitIndex: 0,
    triggerTick: w.tick,
    baseDamage: 1,
    multiplier: 1,
    bonus: 0,
    procs: [],
    fxGroupId: w.nextHitId++,
  };
  setForcedProcs(fx);
  dealHitOutcome(w, hit, []);
  setForcedProcs([]);
}

/** No passives on the target (Phá Khí: no dodge / defence / reflect), so damage numbers are exact. */
function noPassives(f: FighterState): void {
  f.phaKhiTicks = 100000;
}

let spy: MockInstance | null = null;

describe('23a Tam Lộ character stats', () => {
  afterEach(() => {
    spy?.mockRestore();
    spy = null;
    setForcedProcs(null);
  });

  it('1. Cấm Dược 144 / Phá Khí 240 ticks in Tam Lộ (90 / 180 in Lôi đài)', () => {
    const { w, by } = mkTamLo([
      { name: 'A', characterId: 'thietThuong', teamId: 0 },
      { name: 'B', characterId: 'kiemKhach', teamId: 1 },
    ]);
    const a = by('A');
    const b = by('B');
    hitNow(w, a.id, b.id, ['camDuoc', 'phaKhi']);
    expect(b.camDuocTicks).toBe(144);
    expect(b.phaKhiTicks).toBe(240);

    const ld = mkLoiDai('thietThuong', 'thietThuong', 2);
    hitNow(ld, 0, 1, ['camDuoc', 'phaKhi']);
    expect(ld.fighters[1]!.camDuocTicks).toBe(90);
    expect(ld.fighters[1]!.phaKhiTicks).toBe(180);
  });

  it('1. Cấm Dược pauses a running Bình Kim Sang, which resumes afterwards', () => {
    const { w, by, at } = mkTamLo([
      { name: 'A', characterId: 'thietThuong', teamId: 0 },
      { name: 'B', characterId: 'kiemKhach', teamId: 1 },
    ]);
    const a = by('A');
    const b = by('B');
    b.x = at.x;
    b.z = at.z;
    a.x = at.x + 30;
    a.z = at.z;
    b.hp = 300;
    b.inv.potions = 2;
    handleUseItemCommand(w, b, 'potion', []);
    const total = b.inv.potionHealTotal;
    const totalTicks = b.inv.potionHealTicks;
    expect(total).toBeGreaterThan(0);
    run(w, 48);
    const healedBefore = b.hp - 300;
    expect(healedBefore).toBeGreaterThan(0);
    const hpBeforeHit = b.hp;
    hitNow(w, a.id, b.id, ['camDuoc']);
    expect(b.camDuocTicks).toBe(144);
    const hitDmg = hpBeforeHit - b.hp;
    const hpAt = b.hp;
    const left = b.inv.potionHealTicks;
    run(w, 143);
    expect(b.hp).toBe(hpAt);
    expect(b.inv.potionHealTicks).toBe(left);
    const potionsLeft = b.inv.potions;
    run(w, 2);
    expect(b.camDuocTicks).toBe(0);
    run(w, totalTicks);
    expect(b.inv.potionHealTicks).toBe(0);
    expect(b.hp).toBe(300 + total - hitDmg); // the rest of the potion resumed and finished
    expect(b.inv.potions).toBe(potionsLeft);
  });

  it('2. HP: Cung 1150 (+400, shield 300/360), Quyền 1800, Đại phu 1500; Lôi đài unchanged', () => {
    const { by } = mkTamLo([
      { name: 'C', characterId: 'cungThu', teamId: 0 },
      { name: 'Q', characterId: 'quyenSu', teamId: 0 },
      { name: 'D', characterId: 'daiPhu', teamId: 1 },
    ]);
    expect(by('C').maxHp).toBe(1150);
    expect(by('C').shield).toBe(300);
    expect(by('Q').maxHp).toBe(1800);
    expect(by('D').maxHp).toBe(1500);
    const tamLoCfg = { balance: 'v2' as const, mode: 'tamLo' };
    expect(maxShieldOf(tamLoCfg, 'cungThu', 'human')).toBe(300);
    expect(maxShieldOf(tamLoCfg, 'cungThu', 'human', true)).toBe(360);
    expect(getCharacter('cungThu', 'v2', 'tamLo').maxHp).toBe(750);

    const ld = createWorld({
      seed: 1,
      config: { balance: 'v2' },
      fighters: [
        { id: 0, teamId: 0, characterId: 'cungThu' },
        { id: 1, teamId: 1, characterId: 'quyenSu' },
        { id: 2, teamId: 1, characterId: 'daiPhu' },
      ],
    });
    expect(ld.fighters.map((f) => f.maxHp)).toEqual([750, 1150, 900]);
    expect(ld.fighters[0]!.shield).toBe(350);
    const tlc = createTheLucChienWorld({ seed: 2, config: { balance: 'v2' }, players: [{ name: 'P', characterId: 'cungThu', teamId: 0 }] });
    expect(maxShieldOf(tlc.config, 'cungThu', 'human')).toBe(350);
  });

  it('3. Thương Khách procs come from the Tam Lộ table (33/22/38)', () => {
    const chance = (mode?: 'tamLo') =>
      Object.fromEntries(getCharacter('thietThuong', 'v2', mode).procs.map((p) => [p.id, p.chance]));
    expect(chance('tamLo')).toMatchObject({ nguTinh: 0.33, nhatDiem: 0.22, baoKich: 0.38, tuLuc: 0.2, lietPhong: 0.25 });
    expect(chance()).toMatchObject({ nguTinh: 0.38, nhatDiem: 0.27, baoKich: 0.33 });

    // Same roll 0.34 for every draw: Tam Lộ -> Nhất Điểm (0.33 <= 0.34 < 0.55) and Bạo Kích (0.34 < 0.38);
    // Lôi đài -> Ngũ Tinh (0.34 < 0.38) and no Bạo Kích (0.34 >= 0.33).
    const { w, by } = mkTamLo([{ name: 'A', characterId: 'thietThuong', teamId: 0 }]);
    const ld = mkLoiDai('thietThuong', 'kiemKhach', 2);
    spy = vi.spyOn(rngMod, 'nextRandom').mockImplementation((s: number) => ({ value: 0.34, nextState: (s + 1) >>> 0 }));
    setForcedProcs(null);
    const tl = rollProcs(w, by('A'), 'phongLoi');
    const lo = rollProcs(ld, ld.fighters[0]!, 'phongLoi');
    expect(tl).toContain('nhatDiem');
    expect(tl).toContain('baoKich');
    expect(lo).toContain('nguTinh');
    expect(lo).not.toContain('baoKich');
  });

  it('4. Quyền sư Lướt Khóa Chân: 20% and 96 ticks in Tam Lộ (15% / 60 in Lôi đài); dodge punish unchanged', () => {
    const luotChance = (mode?: 'tamLo') => getCharacter('quyenSu', 'v2', mode).procs.find((p) => p.id === 'khoaChan')!.chance;
    expect(luotChance('tamLo')).toBe(0.2);
    expect(luotChance()).toBe(0.15);
    expect(getCharacter('quyenSu', 'v2', 'tamLo').dodgePunish).toEqual({ id: 'khoaChan', chance: 0.35, rootTicks: 120 });

    const maxRoot = (w: World, caster: number, target: FighterState): number => {
      let m = 0;
      setForcedProcs(['khoaChan']);
      run(w, 12, (k) => {
        m = Math.max(m, target.rootTicks);
        return castOn(caster, target.id, 'luot')(k);
      });
      return Math.max(m, target.rootTicks);
    };
    const { w, by, at } = mkTamLo([
      { name: 'Q', characterId: 'quyenSu', teamId: 0 },
      { name: 'T', characterId: 'thietThuong', teamId: 1 },
    ]);
    const q = by('Q');
    const tgt = by('T');
    q.x = at.x;
    q.z = at.z;
    tgt.x = at.x + 6;
    tgt.z = at.z;
    noPassives(tgt);
    expect(maxRoot(w, q.id, tgt)).toBe(96);

    const ld = mkLoiDai('quyenSu', 'thietThuong', 6);
    noPassives(ld.fighters[1]!);
    expect(maxRoot(ld, 0, ld.fighters[1]!)).toBe(60);
  });

  it('5. Thiên Mã Quang Huyết with 2 Nhiệt đan: 650 in Tam Lộ, 743 in Lôi đài', () => {
    expect(thienMaDamageOf('tamLo', 2)).toBe(650);
    expect(thienMaDamageOf('theLucChien', 2)).toBe(743);
    const thienMa = (w: World, caster: FighterState, target: FighterState): number => {
      caster.nhietDan = 2;
      noPassives(target);
      target.maxHp = target.hp = 5000;
      setForcedProcs([]);
      const ev = run(w, 120, castOn(caster.id, target.id, 'thienMaQuangHuyet'));
      return hitsBy(ev, caster.id).filter((h) => h.skillId === 'thienMaQuangHuyet').reduce((s, h) => s + h.dmg, 0);
    };
    const { w, by, at } = mkTamLo([
      { name: 'D', characterId: 'daoKhach', teamId: 0 },
      { name: 'T', characterId: 'thietThuong', teamId: 1 },
    ]);
    const d = by('D');
    const tgt = by('T');
    d.level = 5; // 93a: Tam Lộ Đao Khách F2 unlocks at level 5 and adds flat +30*level
    d.x = at.x;
    d.z = at.z;
    tgt.x = at.x + 5;
    tgt.z = at.z;
    expect(thienMa(w, d, tgt)).toBe(Math.round(650 * 1.2 + 30 * 5));
    const ld = mkLoiDai('daoKhach', 'thietThuong', 5);
    expect(thienMa(ld, ld.fighters[0]!, ld.fighters[1]!)).toBe(743);
  });

  it('6. Đại phu: Hồi Xuân 6m + 384-tick linger in Tam Lộ (not at 5m in Lôi đài)', () => {
    const { w, by, at } = mkTamLo([
      { name: 'D', characterId: 'daiPhu', teamId: 0 },
      { name: 'K', characterId: 'kiemKhach', teamId: 0 },
    ]);
    const d = by('D');
    const k = by('K');
    d.x = at.x;
    d.z = at.z;
    k.x = at.x + 5;
    k.z = at.z;
    run(w, 70);
    expect(k.hoiXuanTicks).toBeGreaterThanOrEqual(383);
    k.x = at.x + 10;
    run(w, 1);
    const afterLeave = k.hoiXuanTicks;
    expect(afterLeave).toBeGreaterThanOrEqual(382);
    run(w, 300);
    expect(k.hoiXuanTicks).toBe(afterLeave - 300);

    const ld = createWorld({
      seed: 5,
      config: { countdownTicks: 0, warmupTicks: 0, hpPotionsPerRound: 0, mpPotionsPerRound: 0, balance: 'v2' },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
        { id: 1, teamId: 0, x: 5, z: 0, characterId: 'kiemKhach' },
        { id: 2, teamId: 1, x: 0, z: 9, characterId: 'thietThuong' },
      ],
    });
    run(ld, 70);
    expect(ld.fighters[1]!.hoiXuanTicks).toBe(0);
  });

  it('6. Đại phu: Suy Nhược / Giải Độc 6m (enemy / ally at 5m) in Tam Lộ, not in Lôi đài', () => {
    expect(getSkill('suyNhuoc', 'tamLo')!.range).toBe(7); // 26a: +1m
    expect(getSkill('giaiDoc', 'tamLo')!.range).toBe(6);
    expect(getSkill('suyNhuoc')!.range).toBe(4);

    const { w, by, at } = mkTamLo([
      { name: 'D', characterId: 'daiPhu', teamId: 0 },
      { name: 'K', characterId: 'kiemKhach', teamId: 0 },
      { name: 'E', characterId: 'thietThuong', teamId: 1 },
    ]);
    const d = by('D');
    const k = by('K');
    const e = by('E');
    d.x = at.x;
    d.z = at.z;
    k.x = at.x + 5;
    k.z = at.z;
    e.x = at.x;
    e.z = at.z + 5;
    noPassives(e);
    setForcedProcs([]);
    run(w, 100, (n) => (n === 0 ? [{ actor: d.id, type: 'skill', skillId: 'suyNhuoc' }] : []));
    expect(e.suyNhuocTicks).toBeGreaterThan(0);
    k.poisonTicks = 300;
    run(w, 100, (n) => (n === 0 ? [{ actor: d.id, type: 'skill', skillId: 'giaiDoc' }] : []));
    expect(k.poisonTicks).toBe(0);

    const ld = createWorld({
      seed: 6,
      config: { countdownTicks: 0, warmupTicks: 0, hpPotionsPerRound: 0, mpPotionsPerRound: 0, evadeChance: 0, balance: 'v2' },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daiPhu' },
        { id: 1, teamId: 0, x: 5, z: 0, characterId: 'kiemKhach' },
        { id: 2, teamId: 1, x: 0, z: 5, characterId: 'thietThuong' },
      ],
    });
    run(ld, 100, (n) => (n === 0 ? [{ actor: 0, type: 'skill', skillId: 'suyNhuoc' }] : []));
    expect(ld.fighters[2]!.suyNhuocTicks).toBe(0);
    ld.fighters[1]!.poisonTicks = 300;
    run(ld, 100, (n) => (n === 0 ? [{ actor: 0, type: 'skill', skillId: 'giaiDoc' }] : []));
    expect(ld.fighters[1]!.poisonTicks).toBeGreaterThan(0);
  });

  it('6. Thần Chưởng lasts 91 ticks in Tam Lộ (180 in Lôi đài), hit still at tick 36', () => {
    expect(getSkillFor({ characterId: 'daiPhu' }, 'thanChuong', undefined, undefined, 'tamLo')!.duration).toBe(91);
    expect(getSkillFor({ characterId: 'daiPhu' }, 'thanChuong')!.duration).toBe(180);
    const timing = (w: World, caster: FighterState, target: FighterState): { commit: number; castTicks: number } => {
      noPassives(target);
      setForcedProcs([]);
      let start = -1;
      let commit = -1;
      let castTicks = 0;
      if (w.config.mode === 'tamLo') recomputeTamLoVision(w);
      for (let n = 0; n < 220; n += 1) {
        const ev = step(w, castOn(caster.id, target.id, 'thanChuong')(n));
        if (w.config.mode === 'tamLo') w.minions.length = 0;
        if (start < 0 && ev.some((x) => x.type === 'castStart' && x.actor === caster.id)) start = w.tick;
        if (commit < 0 && ev.some((x) => x.type === 'commit' && x.actor === caster.id)) commit = w.tick - start;
        if (caster.cast?.skillId === 'thanChuong') castTicks += 1;
      }
      return { commit, castTicks };
    };
    const { w, by, at } = mkTamLo([
      { name: 'D', characterId: 'daiPhu', teamId: 0 },
      { name: 'T', characterId: 'thietThuong', teamId: 1 },
    ]);
    const d = by('D');
    const tgt = by('T');
    d.x = at.x;
    d.z = at.z;
    tgt.x = at.x + 5;
    tgt.z = at.z;
    const tl = timing(w, d, tgt);
    const ld = mkLoiDai('daiPhu', 'thietThuong', 5);
    const lo = timing(ld, ld.fighters[0]!, ld.fighters[1]!);
    expect(tl.commit).toBe(lo.commit);
    expect(lo.castTicks - tl.castTicks).toBe(180 - 91);
    expect(tl.castTicks).toBeLessThanOrEqual(91);
    expect(tl.castTicks).toBeGreaterThanOrEqual(90);
  });

  it('7. Bách Phong F1/F2 in Tam Lộ: +50% lost HP vs heroes, +30% vs minions (Lôi đài stays 100%)', () => {
    const castDamage = (w: World, caster: FighterState, targetId: number, skillId: 'bachPhongF1' | 'bachPhongF2', keepMinions = false): number => {
      caster.cast = null;
      caster.state = 'idle';
      caster.cooldowns = {};
      caster.autoAttack = false;
      caster.queuedSkillId = null;
      setForcedProcs([]);
      if (w.config.mode === 'tamLo') recomputeTamLoVision(w);
      const ev: SimEvent[] = [];
      for (let k = 0; k < 120; k += 1) {
        ev.push(...step(w, castOn(caster.id, targetId, skillId)(k)));
        if (w.config.mode === 'tamLo' && !keepMinions) w.minions.length = 0;
      }
      return hitsBy(ev, caster.id).filter((h) => h.skillId === skillId).reduce((s, h) => s + h.dmg, 0);
    };
    // Tam Lộ F2 from full HP vs hero: pays 400 HP -> 250 + 50% * 400 = 450
    const { w, by, at } = mkTamLo([
      { name: 'B', characterId: 'bachPhong', teamId: 0 },
      { name: 'T', characterId: 'thietThuong', teamId: 1 },
    ]);
    const b = by('B');
    const tgt = by('T');
    noPassives(tgt);
    tgt.maxHp = tgt.hp = 5000;
    b.x = at.x;
    b.z = at.z;
    tgt.x = at.x + 5;
    tgt.z = at.z;
    expect(castDamage(w, b, tgt.id, 'bachPhongF2')).toBe(250 + 200);
    expect(b.hp).toBe(b.maxHp - 400);

    // Tam Lộ F1 with 600 lost HP vs hero -> 300 + 50% * 600 = 600
    b.hp = b.maxHp - 600;
    b.bpHpHist = [];
    expect(castDamage(w, b, tgt.id, 'bachPhongF1')).toBe(300 + 300);

    // Tam Lộ F1 with 600 lost HP vs minion -> 300 + 30% * 600 = 480
    const minion = createTamLoMinion(9001, 'melee', 'mid', 1, at.x + 2, at.z, 0, 0);
    minion.maxHp = minion.hp = 5000;
    minion.moveSpeed = 0;
    w.minions.push(minion);
    recomputeTamLoVision(w);
    b.hp = b.maxHp - 600;
    b.bpHpHist = [];
    expect(castDamage(w, b, minion.id, 'bachPhongF1', true)).toBe(300 + 180);

    // Tam Lộ F2 from full HP vs minion: pays 400 HP -> 250 + 30% * 400 = 370
    b.hp = b.maxHp;
    b.bpHpHist = [];
    expect(castDamage(w, b, minion.id, 'bachPhongF2', true)).toBe(250 + 120);

    // Lôi Đài unchanged: F2 from full HP -> 250 + 100% * 400 = 650
    const ld = mkLoiDai('bachPhong', 'thietThuong', 5);
    noPassives(ld.fighters[1]!);
    ld.fighters[1]!.maxHp = ld.fighters[1]!.hp = 5000;
    expect(castDamage(ld, ld.fighters[0]!, ld.fighters[1]!.id, 'bachPhongF2')).toBe(650);
  });

  it('8. Chưởng tooltip says 1,3m melee; Tam Lộ tooltips carry the Tam Lộ numbers', () => {
    expect(t('skilldesc.chuong')).toContain('1,3m');
    expect(t('skilldesc.v2.chuong')).toContain('1,3m');
    expect(t('skilldesc.chuong')).not.toContain('5m');
    expect(tMode('skilldesc.thanChuong', 'v2', 'tamLo')).toContain('1,9 giây');
    expect(tMode('skilldesc.thanChuong', 'v2', 'theLucChien')).toBe(t('skilldesc.v2.thanChuong'));
    expect(tMode('skilldesc.thienMaQuangHuyet', 'v2', 'tamLo')).toContain('500');
    expect(tMode('skilldesc.chuong', 'v2', 'tamLo')).toBe(t('skilldesc.v2.chuong'));
  });
});
