import { describe, expect, it } from 'vitest';
import {
  compressSnapshot,
  compressConfigOverrides,
  decodeCommand,
  decompressConfigOverrides,
  decompressSnapshot,
  encodeCommand,
  type WireFighterInit,
} from '../../net/protocol';
import { applyDamageToMinion, dealHitOutcome, finalizeFighterDeath } from '../combat';
import { getCharacter, tamLoStartHpBonusOf } from '../characters';
import {
  TAM_LO_GOLD_FIRST_BLOOD,
  TAM_LO_GOLD_HERO,
  TAM_LO_ITEMS,
  TAM_LO_START_GOLD,
  awardTamLoStructureGold,
  canTamLoShop,
  createTamLoWorld,
  findFighter,
  hashWorld,
  quoteTamLoBuy,
  recomputeTamLoItemHp,
  restoreWorld,
  snapshotWorld,
  step,
  tamLoCcTicks,
  tamLoGoldIncomeEstimate,
  tamLoItemAgg,
  tamLoItemCooldown,
  tamLoItemSpeedMult,
  tamLoSellValue,
  tamLoStreakBonus,
  tickTamLoItems,
} from '../index';
import { createTamLoMinion } from '../tamLo/tamLo';
import type { Command, SimEvent, World } from '../types';

function makeWorld(seed = 1700): World {
  // v1 balance: characters carry no random defence passives, so item numbers are exact.
  const world = createTamLoWorld({
    seed,
    config: { balance: 'v1' },
    players: [
      { name: 'A0', characterId: 'cungThu', teamId: 0 },
      { name: 'A1', characterId: 'ninja', teamId: 0 },
      { name: 'A2', characterId: 'thietThuong', teamId: 0 },
      { name: 'B0', characterId: 'cungThu', teamId: 1 },
      { name: 'B1', characterId: 'ninja', teamId: 1 },
    ],
  });
  for (let i = 0; i < 400 && world.phase !== 'fighting'; i += 1) step(world);
  expect(world.phase).toBe('fighting');
  return world;
}

function place(world: World, id: number, x: number, z: number): void {
  const f = findFighter(world, id)!;
  f.x = x;
  f.z = z;
}

function give(world: World, id: number, items: string[]): void {
  const f = findFighter(world, id)!;
  f.inv.slots = items.slice();
  recomputeTamLoItemHp(world, f);
  f.hp = f.maxHp;
}

function mk(world: World, skillId: string, attackerId: number, targetId: number, baseDamage: number, extra: Partial<{ multiplier: number; noDodge: boolean }> = {}) {
  return {
    id: world.nextHitId++,
    attackerId,
    targetId,
    skillId,
    hitIndex: 0,
    triggerTick: world.tick,
    baseDamage,
    multiplier: extra.multiplier ?? 1,
    bonus: 0,
    procs: [] as string[],
    noDodge: extra.noDodge ?? true,
  };
}

function dmgOf(events: SimEvent[]): number {
  const h = events.find((e) => e.type === 'hit');
  return h && h.type === 'hit' ? h.dmg : -1;
}

/** Deal one hit and return the damage dealt (-1 = no hit event). */
function deal(world: World, skillId: string, attackerId: number, targetId: number, base: number, extra: Partial<{ multiplier: number; noDodge: boolean }> = {}): { dmg: number; events: SimEvent[] } {
  const ev: SimEvent[] = [];
  dealHitOutcome(world, mk(world, skillId, attackerId, targetId, base, extra), ev);
  return { dmg: dmgOf(ev), events: ev };
}

function bigVictim(world: World, id: number): void {
  const v = findFighter(world, id)!;
  v.maxHp = 1e6;
  v.hp = 1e6;
  v.shield = 0;
}

function addMinion(world: World, kind: 'melee' | 'ranged' | 'siege', team: 0 | 1, x: number, z: number, hp = 1e6) {
  const m = createTamLoMinion(world.tamLo!.nextMinionId++, kind, 'mid', team, x, z, 0, 0);
  m.hp = m.maxHp = hp;
  world.minions.push(m);
  return m;
}

const A0 = 0;
const A1 = 1;
const A2 = 2;
const B0 = 5;
const B1 = 6;

describe('16am economy', () => {
  it('starts with 500 gold, passive 3/s from 0:20 (not before)', () => {
    const world = makeWorld();
    expect(findFighter(world, A0)!.inv.gold).toBe(TAM_LO_START_GOLD);
    while (world.tamLo!.elapsedTicks < 960) step(world);
    expect(findFighter(world, A0)!.inv.gold).toBe(500);
    for (let i = 0; i < 480; i += 1) step(world);
    expect(findFighter(world, A0)!.inv.gold).toBe(530); // 10s real x 3
    expect(findFighter(world, B1)!.inv.gold).toBe(530);
    expect(findFighter(world, A0)!.inv.goldEarned).toBe(530); // start + 30
  });

  it('last-hit rule: only a hero killing blow pays (20 / 15 / 45), minion or tower kills pay nobody', () => {
    const world = makeWorld();
    const f0 = findFighter(world, A0)!;
    const ev: SimEvent[] = [];
    const m1 = addMinion(world, 'melee', 1, 0, 0, 10);
    applyDamageToMinion(world, m1, A0, 10, ev);
    expect(f0.inv.gold).toBe(520);
    const m2 = addMinion(world, 'ranged', 1, 0, 0, 10);
    applyDamageToMinion(world, m2, A0, 10, ev);
    expect(f0.inv.gold).toBe(535);
    const m3 = addMinion(world, 'siege', 1, 0, 0, 10);
    applyDamageToMinion(world, m3, A0, 10, ev);
    expect(f0.inv.gold).toBe(580);
    const goldEvents = ev.filter((e) => e.type === 'gold');
    expect(goldEvents.map((e) => (e.type === 'gold' ? e.amount : 0))).toEqual([20, 15, 45]);
    // Killed by an allied minion / a tower: nobody is paid, assisters neither.
    const before = world.fighters.map((f) => f.inv.gold);
    const m4 = addMinion(world, 'melee', 1, 0, 0, 10);
    applyDamageToMinion(world, m4, 1001, 10, ev);
    const tower = world.structures.find((s) => s.structureKind === 'tower' && s.teamId === 0)!;
    const m5 = addMinion(world, 'melee', 1, 0, 0, 10);
    applyDamageToMinion(world, m5, tower.id, 10, ev);
    expect(world.fighters.map((f) => f.inv.gold)).toEqual(before);
    // A hero cannot be paid for killing its own side's minion.
    const own = addMinion(world, 'melee', 0, 0, 0, 10);
    applyDamageToMinion(world, own, A0, 10, ev);
    expect(f0.inv.gold).toBe(580);
  });

  it('hero kill 300, streak bonus above 2 (cap +300), Khai Huyết +100 once, victim streak resets', () => {
    expect(tamLoStreakBonus(2)).toBe(0);
    expect(tamLoStreakBonus(3)).toBe(50);
    expect(tamLoStreakBonus(5)).toBe(150);
    expect(tamLoStreakBonus(8)).toBe(300);
    expect(tamLoStreakBonus(30)).toBe(300);
    const world = makeWorld();
    const killer = findFighter(world, A0)!;
    const ev: SimEvent[] = [];
    const v = findFighter(world, B0)!;
    finalizeFighterDeath(world, v, A0, ev);
    expect(killer.inv.gold).toBe(500 + TAM_LO_GOLD_HERO + TAM_LO_GOLD_FIRST_BLOOD);
    expect(world.tamLo!.firstBlood).toBe(1);
    expect(killer.inv.streak).toBe(1);
    // Second kill: victim on a 5-kill streak.
    const v2 = findFighter(world, B1)!;
    v2.inv.streak = 5;
    const g = killer.inv.gold;
    finalizeFighterDeath(world, v2, A0, ev);
    expect(killer.inv.gold - g).toBe(300 + 150);
    expect(v2.inv.streak).toBe(0);
    // A tower / minion kill of a hero pays nobody but still resets its streak.
    const v3 = findFighter(world, A1)!;
    v3.inv.streak = 4;
    const before = world.fighters.map((f) => f.inv.gold);
    finalizeFighterDeath(world, v3, 1001, ev);
    expect(world.fighters.map((f) => f.inv.gold)).toEqual(before);
    expect(v3.inv.streak).toBe(0);
    const goldEv = ev.filter((e) => e.type === 'gold');
    expect(goldEv).toHaveLength(2);
  });

  it('tower 300 for the killer, Tổng đàn nothing', () => {
    const world = makeWorld();
    const f0 = findFighter(world, A0)!;
    const tower = world.structures.find((s) => s.structureKind === 'tower' && s.teamId === 1)!;
    const ev: SimEvent[] = [];
    awardTamLoStructureGold(world, tower, A0, ev);
    expect(f0.inv.gold).toBe(800);
    awardTamLoStructureGold(world, tower, 1002, ev);
    expect(f0.inv.gold).toBe(800);
    const nexus = world.structures.find((s) => s.structureKind === 'nexus' && s.teamId === 1)!;
    awardTamLoStructureGold(world, nexus, A0, ev);
    expect(f0.inv.gold).toBe(800);
  });

  it('10:00 estimate: ~60% of one lane + passive + start is 3.6k farm-only, 4-5k with a few kills', () => {
    const est = tamLoGoldIncomeEstimate(600, 0.6);
    expect(est.laneMinionGold).toBe(2340);
    expect(est.share).toBe(1404);
    expect(est.passive).toBe(1740);
    expect(est.farmOnlyTotal).toBe(3644);
    const withFights = est.farmOnlyTotal + 2 * (TAM_LO_GOLD_HERO + 30) + 300;
    expect(withFights).toBeGreaterThanOrEqual(4000);
    expect(withFights).toBeLessThanOrEqual(5000);
    // Two finished items + boots is the target spend.
    expect(2 * 2300 + 1100).toBeLessThanOrEqual(withFights + 1100);
  });
});

describe('16am shop', () => {
  it('buy/sell only at the home fountain or while dead', () => {
    const world = makeWorld();
    const f = findFighter(world, A0)!;
    expect(canTamLoShop(world, f)).toBe(true);
    step(world, [{ actor: A0, type: 'buy', itemId: 'doanDaoSat' }]);
    expect(f.inv.slots).toEqual(['doanDaoSat']);
    expect(f.inv.gold).toBe(100);
    place(world, A0, 0, 0);
    expect(canTamLoShop(world, f)).toBe(false);
    f.inv.gold = 5000;
    step(world, [{ actor: A0, type: 'buy', itemId: 'daiDaTrau' }]);
    expect(f.inv.slots).toEqual(['doanDaoSat']);
    step(world, [{ actor: A0, type: 'sell', slot: 0 }]);
    expect(f.inv.slots).toEqual(['doanDaoSat']);
    // Enemy fountain does not count either.
    place(world, A0, 66, 66);
    expect(canTamLoShop(world, f)).toBe(false);
    // Dead heroes can shop anywhere.
    place(world, A0, 0, 0);
    f.state = 'dead';
    f.hp = 0;
    expect(canTamLoShop(world, f)).toBe(true);
    step(world, [{ actor: A0, type: 'buy', itemId: 'daiDaTrau' }]);
    expect(f.inv.slots).toEqual(['doanDaoSat', 'daiDaTrau']);
  });

  it('recipes consume owned components and charge only the rest; a full bag can still combine', () => {
    const world = makeWorld();
    const f = findFighter(world, A0)!;
    f.inv.gold = 10000;
    f.inv.slots = ['doanDaoSat', 'doanDaoSat'];
    expect(quoteTamLoBuy(f, 'doatMenhDao')).toMatchObject({ ok: true, cost: 1500 });
    f.inv.slots = ['doanDaoSat'];
    expect(quoteTamLoBuy(f, 'doatMenhDao').cost).toBe(1900);
    f.inv.slots = [];
    expect(quoteTamLoBuy(f, 'doatMenhDao').cost).toBe(2300);
    f.inv.slots = ['doanDaoSat', 'daiDaTrau'];
    expect(quoteTamLoBuy(f, 'huyetAmKiem').cost).toBe(2200 - 800);
    // Full bag of basics: combining still works, an unrelated item does not.
    f.inv.slots = ['doanDaoSat', 'doanDaoSat', 'aoBongDay', 'aoBongDay', 'ngocTinhTam', 'buaHoThan'];
    expect(quoteTamLoBuy(f, 'daiDaTrau')).toMatchObject({ ok: false, reason: 'full' });
    expect(quoteTamLoBuy(f, 'doatMenhDao').ok).toBe(true);
    step(world, [{ actor: A0, type: 'buy', itemId: 'doatMenhDao' }]);
    expect(f.inv.slots).toEqual(['aoBongDay', 'aoBongDay', 'ngocTinhTam', 'buaHoThan', 'doatMenhDao']);
    expect(f.inv.gold).toBe(10000 - 1500);
    // The bag never holds more than 6.
    f.inv.slots = ['doanDaoSat', 'doanDaoSat', 'doanDaoSat', 'doanDaoSat', 'doanDaoSat', 'doanDaoSat'];
    step(world, [{ actor: A0, type: 'buy', itemId: 'doanDaoSat' }]);
    expect(f.inv.slots).toHaveLength(6);
  });

  it('sell returns 60% of the full price', () => {
    expect(tamLoSellValue('doatMenhDao')).toBe(1380);
    expect(tamLoSellValue('doanDaoSat')).toBe(240);
    const world = makeWorld();
    const f = findFighter(world, A0)!;
    give(world, A0, ['doanDaoSat', 'huyetAmKiem']);
    const g = f.inv.gold;
    step(world, [{ actor: A0, type: 'sell', slot: 1 }]);
    expect(f.inv.slots).toEqual(['doanDaoSat']);
    expect(f.inv.gold).toBe(g + 1320);
    // Maximum HP bonus follows the bag (+500 Tam Lộ base HP preserved).
    expect(f.maxHp).toBe(getCharacter(f.characterId, world.config.balance, world.config.mode).maxHp + tamLoStartHpBonusOf(f.characterId));
  });

  it('one pair of boots, no duplicate finished items, boots upgrade from Giày Cỏ', () => {
    const world = makeWorld();
    const f = findFighter(world, A0)!;
    f.inv.gold = 10000;
    f.inv.slots = ['giayCo'];
    expect(quoteTamLoBuy(f, 'giayCo')).toMatchObject({ ok: false, reason: 'boots' });
    expect(quoteTamLoBuy(f, 'phongHanhHai')).toMatchObject({ ok: true, cost: 750 });
    f.inv.slots = ['phongHanhHai'];
    expect(quoteTamLoBuy(f, 'batDongNgoa')).toMatchObject({ ok: false, reason: 'boots' });
    expect(quoteTamLoBuy(f, 'giayCo')).toMatchObject({ ok: false, reason: 'boots' });
    expect(quoteTamLoBuy(f, 'phongHanhHai')).toMatchObject({ ok: false, reason: 'owned' });
    f.inv.slots = ['thietBoSam'];
    expect(quoteTamLoBuy(f, 'thietBoSam')).toMatchObject({ ok: false, reason: 'owned' });
    f.inv.slots = [];
    expect(quoteTamLoBuy(f, 'batDongNgoa').cost).toBe(1100);
    f.inv.gold = 1099;
    expect(quoteTamLoBuy(f, 'batDongNgoa')).toMatchObject({ ok: false, reason: 'gold' });
  });

  it('price table: every finished item is dearer than its parts and boots chain exists', () => {
    for (const it of TAM_LO_ITEMS) {
      if (it.tier !== 'complete') continue;
      const parts = it.components.reduce((s, c) => s + TAM_LO_ITEMS.find((x) => x.id === c)!.price, 0);
      expect(it.price).toBeGreaterThan(parts);
    }
    expect(TAM_LO_ITEMS.filter((i) => i.tier === 'basic')).toHaveLength(6);
    expect(TAM_LO_ITEMS.filter((i) => i.tier === 'complete')).toHaveLength(14);
  });

  it('Bình Kim Sang: stack of 3, 30% max HP over 10s, not at full HP, not while one is running', () => {
    const world = makeWorld();
    const f = findFighter(world, A0)!;
    f.inv.gold = 1000;
    for (let i = 0; i < 4; i += 1) step(world, [{ actor: A0, type: 'buy', itemId: 'binhKimSang' }]);
    expect(f.inv.potions).toBe(3);
    expect(f.inv.gold).toBe(1000 - 180);
    step(world, [{ actor: A0, type: 'useItem', kind: 'potion' }]);
    expect(f.inv.potions).toBe(3); // full HP: not wasted
    f.hp = 100;
    place(world, A0, 0, 0); // away from the fountain heal
    step(world, [{ actor: A0, type: 'useItem', kind: 'potion' }]);
    expect(f.inv.potions).toBe(2);
    step(world, [{ actor: A0, type: 'useItem', kind: 'potion' }]);
    expect(f.inv.potions).toBe(2);
    const total = Math.round(f.maxHp * 0.3);
    const hp0 = f.hp;
    for (let i = 0; i < 480; i += 1) step(world);
    expect(f.inv.potionHealTicks).toBe(0);
    expect(f.hp - hp0).toBeGreaterThanOrEqual(total - 2);
    expect(f.hp - hp0).toBeLessThanOrEqual(total + 2);
  });
});

describe('16am item stats', () => {
  it('+% damage multiplies the level multiplier; structures keep base damage', () => {
    const world = makeWorld();
    place(world, A0, 0, 0);
    place(world, B0, 1, 0);
    const m = addMinion(world, 'melee', 1, 1, 0);
    expect(deal(world, 'normal', A0, m.id, 100).dmg).toBe(100);
    give(world, A0, ['doanDaoSat']);
    expect(deal(world, 'normal', A0, m.id, 100).dmg).toBe(108);
    findFighter(world, A0)!.level = 11;
    expect(deal(world, 'normal', A0, m.id, 100).dmg).toBe(162); // 100 x 1.5 x 1.08
    findFighter(world, A0)!.level = 1;
    const tower = world.structures.find((s) => s.structureKind === 'tower' && s.teamId === 1 && s.tier === 'outer')!;
    place(world, A0, tower.x - 2, tower.z);
    expect(deal(world, 'normal', A0, tower.id, 100).dmg).toBe(100);
  });

  it('+max HP is a % of BASE max HP (excl. +500), heals the gain, and sells back', () => {
    const world = makeWorld();
    const f = findFighter(world, A0)!;
    const base = getCharacter(f.characterId, world.config.balance, world.config.mode).maxHp;
    const startMax = base + tamLoStartHpBonusOf(f.characterId); // 23a: Cung thủ +400
    f.hp = 50;
    f.inv.slots = ['daiDaTrau'];
    recomputeTamLoItemHp(world, f);
    expect(f.maxHp).toBe(startMax + Math.round(base * 0.12));
    expect(f.hp).toBe(50 + Math.round(base * 0.12));
    f.inv.slots = [];
    recomputeTamLoItemHp(world, f);
    expect(f.maxHp).toBe(startMax);
    expect(f.hp).toBeLessThanOrEqual(startMax);
  });

  it('-% damage taken applies to every source incl. minions and towers; level armour first', () => {
    const world = makeWorld();
    place(world, A0, 0, 0);
    bigVictim(world, A0);
    give(world, A0, ['aoBongDay']);
    findFighter(world, A0)!.hp = findFighter(world, A0)!.maxHp = 1e6;
    expect(deal(world, 'minionMelee', 1001, A0, 100).dmg).toBe(94);
    expect(deal(world, 'towerShot', 200, A0, 100).dmg).toBe(94);
    findFighter(world, A0)!.level = 11; // -15%
    expect(deal(world, 'minionMelee', 1001, A0, 100).dmg).toBe(80); // round(round(100 x .85) x .94)
  });

  it('+% move speed (Giày Cỏ, Bất Động Ngoa, Phong Hành Hài out of combat) and the cap', () => {
    const world = makeWorld();
    const f = findFighter(world, A0)!;
    expect(tamLoItemSpeedMult(world, f)).toBe(1);
    give(world, A0, ['giayCo']);
    expect(tamLoItemSpeedMult(world, f)).toBeCloseTo(1.08, 10);
    give(world, A0, ['batDongNgoa']);
    expect(tamLoItemSpeedMult(world, f)).toBeCloseTo(1.12, 10);
    give(world, A0, ['phongHanhHai']);
    f.inv.idleTicks = 0;
    expect(tamLoItemSpeedMult(world, f)).toBeCloseTo(1.16, 10);
    f.inv.idleTicks = 5 * 48;
    expect(tamLoItemSpeedMult(world, f)).toBeCloseTo(1.31, 10);
    // Real movement: 10 ticks of walking is 12% further with Bất Động Ngoa.
    const world2 = makeWorld(1701);
    for (const w of [world, world2]) {
      for (const id of [A0, A1]) place(w, id, id === A0 ? -30 : -28, -66);
    }
    give(world, A0, ['batDongNgoa']);
    give(world2, A0, []);
    for (const w of [world, world2]) {
      w.fighters.forEach((x) => (x.inv.idleTicks = 0));
      step(w, [{ actor: A0, type: 'move', x: 10, z: -66 }]);
      for (let i = 0; i < 20; i += 1) step(w);
    }
    const d1 = findFighter(world, A0)!.x + 30;
    const d2 = findFighter(world2, A0)!.x + 30;
    expect(d1 / d2).toBeGreaterThan(1.1);
    expect(d1 / d2).toBeLessThan(1.14);
    // Cap: six speed items never exceed +40%.
    f.inv.slots = ['giayCo', 'giayCo', 'giayCo', 'giayCo', 'giayCo', 'giayCo'];
    expect(tamLoItemAgg(f).speed).toBeCloseTo(0.4, 10);
  });

  it('-% cooldown on skills (Ngọc Tĩnh Tâm), normal attacks keep no cooldown', () => {
    const world = makeWorld();
    const f = findFighter(world, A0)!;
    give(world, A0, ['ngocTinhTam']);
    expect(tamLoItemCooldown(world, f, 1000)).toBe(920);
    expect(tamLoItemCooldown(world, f, 0)).toBe(0);
    give(world, A0, ['ngocTinhTam', 'ngocTinhTam', 'ngocTinhTam', 'ngocTinhTam', 'ngocTinhTam', 'ngocTinhTam']);
    expect(tamLoItemCooldown(world, f, 1000)).toBe(600); // capped at -40%
    step(world, [{ actor: A0, type: 'skill', skillId: 'kinhCong' }]);
    expect(f.cooldowns['kinhCong']).toBeGreaterThan(0);
    expect(f.cooldowns['kinhCong']).toBeLessThanOrEqual(Math.round(3600 * 0.6));
  });

  it('Bùa Hộ Thân: +4% evade per hit for a hero without a dodge passive', () => {
    const world = makeWorld();
    place(world, B0, 0, 0);
    place(world, A0, 1, 0);
    give(world, A0, ['buaHoThan']);
    const v = findFighter(world, A0)!;
    v.hp = v.maxHp = 1e9;
    let evaded = 0;
    const n = 4000;
    for (let i = 0; i < n; i += 1) {
      const ev: SimEvent[] = [];
      dealHitOutcome(world, mk(world, 'normal', B0, A0, 1, { noDodge: false }), ev);
      if (ev.some((e) => e.type === 'hit' && e.evaded)) evaded += 1;
    }
    expect(evaded / n).toBeGreaterThan(0.025);
    expect(evaded / n).toBeLessThan(0.06);
  });
});

describe('16am item effects', () => {
  it('Đoạt Mệnh Đao: ~12% of hits on heroes crit for x1.6 (flagged crit)', () => {
    const world = makeWorld();
    place(world, A0, 0, 0);
    place(world, B1, 1, 0);
    give(world, A0, ['doatMenhDao']);
    bigVictim(world, B1);
    let crits = 0;
    const n = 1500;
    for (let i = 0; i < n; i += 1) {
      findFighter(world, B1)!.rageHits = 0;
      const r = deal(world, 'normal', A0, B1, 100);
      const h = r.events.find((e) => e.type === 'hit');
      if (h && h.type === 'hit' && h.crit) {
        crits += 1;
        expect(h.dmg).toBe(Math.round(115 * 1.6));
      } else {
        expect(r.dmg).toBe(115);
      }
    }
    expect(crits / n).toBeGreaterThan(0.09);
    expect(crits / n).toBeLessThan(0.15);
    // Never against minions.
    const m = addMinion(world, 'melee', 1, 1, 0);
    for (let i = 0; i < 200; i += 1) {
      expect(deal(world, 'normal', A0, m.id, 100).dmg).toBe(115);
    }
  });

  it('Huyết Ẩm Kiếm: leech 10% of damage on heroes, 5% on minions', () => {
    const world = makeWorld();
    place(world, A0, 0, 0);
    place(world, B1, 1, 0);
    give(world, A0, ['huyetAmKiem']);
    bigVictim(world, B1);
    const f = findFighter(world, A0)!;
    f.hp = 100;
    const r = deal(world, 'normal', A0, B1, 1000);
    expect(r.dmg).toBe(1100);
    expect(f.hp).toBe(210);
    const m = addMinion(world, 'melee', 1, 1, 0);
    f.hp = 100;
    const r2 = deal(world, 'normal', A0, m.id, 1000);
    expect(r2.dmg).toBe(1100);
    expect(f.hp).toBe(155);
  });

  it('55: no lifesteal (Huyết Ẩm Kiếm, Kiếm khách v2 leech, Kiếm khách v1 lifesteal) heals when hitting structures', () => {
    // 1. Huyết Ẩm Kiếm + Kiếm khách v2 leech on a Tam Lộ outer tower
    for (const balance of ['v2', 'v1'] as const) {
      const world = makeWorld();
      world.config = { ...world.config, balance };
      const kiem = findFighter(world, A0)!;
      kiem.characterId = 'kiemKhach';
      give(world, A0, ['huyetAmKiem']);
      const enemyOuter = world.structures.find((s) => s.teamId === 1 && s.tier === 'outer')!;
      place(world, A0, enemyOuter.x - enemyOuter.radius - 0.8, enemyOuter.z);
      kiem.maxHp = 5000;
      kiem.hp = 1000;
      const towerHpBefore = enemyOuter.hp;
      for (let i = 0; i < 40; i += 1) {
        deal(world, 'kiemPhap', A0, enemyOuter.id, 200);
      }
      expect(enemyOuter.hp).toBeLessThan(towerHpBefore);
      expect(kiem.hp).toBe(1000);
    }
  });

  it('Liên Hoàn Đai: a kẹp release hits +20% harder, a plain hit does not', () => {
    const world = makeWorld();
    place(world, A0, 0, 0);
    place(world, B1, 1, 0);
    give(world, A0, ['lienHoanDai']);
    bigVictim(world, B1);
    expect(deal(world, 'normal', A0, B1, 100).dmg).toBe(108);
    expect(deal(world, 'normal', A0, B1, 100, { multiplier: 3 }).dmg).toBe(Math.round(100 * 1.08 * 1.2 * 3));
  });

  it('Phá Giáp Chùy: +3% damage taken per stack, up to 4 stacks, gone after 4s', () => {
    const world = makeWorld();
    place(world, A0, 0, 0);
    place(world, B1, 1, 0);
    give(world, A0, ['phaGiapChuy']);
    bigVictim(world, B1);
    const v = findFighter(world, B1)!;
    const d: number[] = [];
    for (let i = 0; i < 6; i += 1) d.push(deal(world, 'normal', A0, B1, 1000).dmg);
    expect(d[0]).toBe(1100);
    expect(d[1]).toBeCloseTo(1100 * 1.03, 0);
    expect(d[2]).toBeCloseTo(1100 * 1.06, 0);
    expect(d[4]).toBeCloseTo(1100 * 1.12, 0);
    expect(d[5]).toBeCloseTo(1100 * 1.12, 0); // capped at 4 stacks
    expect(v.inv.abStacks).toBe(4);
    for (let i = 0; i < 4 * 48; i += 1) tickTamLoItems(world, v, []);
    expect(v.inv.abStacks).toBe(0);
    expect(deal(world, 'normal', A0, B1, 1000).dmg).toBe(1100);
  });

  it('Độc Xà Châm: 3% max HP over 3s, 2s re-apply cooldown per target', () => {
    const world = makeWorld();
    place(world, A0, 0, 0);
    place(world, B1, 1, 0);
    give(world, A0, ['docXaCham']);
    const v = findFighter(world, B1)!;
    v.maxHp = v.hp = 100000;
    v.shield = 0;
    deal(world, 'normal', A0, B1, 100);
    expect(v.inv.venomTicks).toBe(144);
    expect(v.inv.venomTotal).toBe(3000);
    const hp0 = v.hp;
    // 1s later a new hit does not refresh it (cooldown 2s).
    for (let i = 0; i < 48; i += 1) tickTamLoItems(world, v, []);
    deal(world, 'normal', A0, B1, 100);
    expect(v.inv.venomTicks).toBe(96);
    for (let i = 0; i < 96; i += 1) tickTamLoItems(world, v, []);
    expect(v.inv.venomTicks).toBe(0);
    expect(hp0 - v.hp - 108).toBeGreaterThanOrEqual(2998); // the 2nd hit (108) plus the full 3000 poison
    expect(hp0 - v.hp - 108).toBeLessThanOrEqual(3002);
    // Poison kill credits the poisoner (last hit by a hero pays gold).
    const w2 = makeWorld(1702);
    give(w2, A0, ['docXaCham']);
    const v2 = findFighter(w2, B1)!;
    v2.hp = 3;
    v2.inv.venomTicks = 144;
    v2.inv.venomTotal = 3000;
    v2.inv.venomSrc = A0;
    const g = findFighter(w2, A0)!.inv.gold;
    for (let i = 0; i < 144 && v2.state !== 'dead'; i += 1) tickTamLoItems(w2, v2, []);
    expect(v2.state).toBe('dead');
    expect(findFighter(w2, A0)!.inv.gold).toBe(g + 400);
  });

  it('59: poison / bleed / burn DoT ticks emit damage hit events on every HP loss', () => {
    // 1. Độc Xà Châm (3 pulses over 3s)
    const world = makeWorld(5901);
    place(world, A0, 0, 0);
    place(world, B1, 1, 0);
    give(world, A0, ['docXaCham']);
    const v = findFighter(world, B1)!;
    v.maxHp = v.hp = 10000;
    v.shield = 0;
    deal(world, 'normal', A0, B1, 100);
    const evVenom: SimEvent[] = [];
    for (let i = 0; i < 144; i += 1) tickTamLoItems(world, v, evVenom);
    const venomHits = evVenom.filter((e) => e.type === 'hit' && e.proc === 'docXaCham');
    expect(venomHits).toHaveLength(3);
    expect(venomHits.reduce((s, e) => s + (e.type === 'hit' ? e.dmg : 0), 0)).toBe(300);

    // 2. Buff Đỏ burn (3 pulses over 3s)
    v.hp = 10000;
    v.inv.burnTicks = 144;
    v.inv.burnTotal = 600;
    v.inv.burnSrc = A0;
    const evBurn: SimEvent[] = [];
    for (let i = 0; i < 144; i += 1) tickTamLoItems(world, v, evBurn);
    const burnHits = evBurn.filter((e) => e.type === 'hit' && e.proc === 'buffRed');
    expect(burnHits).toHaveLength(3);
    expect(burnHits.reduce((s, e) => s + (e.type === 'hit' ? e.dmg : 0), 0)).toBe(600);

    // 3. Chảy Máu (Ninja v2 bleed, one pulse per real second = 48 ticks)
    world.config = { ...world.config, balance: 'v2' };
    v.hp = 10000;
    v.bleedTicks = 144;
    v.bleedDps = 45;
    v.bleedSrc = A0;
    const evBleed: SimEvent[] = [];
    for (let i = 0; i < 144; i += 1) evBleed.push(...step(world, []));
    const bleedHits = evBleed.filter((e) => e.type === 'hit' && e.proc === 'chayMau');
    expect(bleedHits).toHaveLength(3);
    expect(bleedHits.every((e) => e.type === 'hit' && e.dmg === 45)).toBe(true);
  });

  it('Tán Huyết Phấn: -40% healing for 3s', () => {
    const world = makeWorld();
    place(world, A0, 0, 0);
    place(world, B1, 1, 0);
    give(world, A0, ['tanHuyetPhan']);
    bigVictim(world, B1);
    const v = findFighter(world, B1)!;
    deal(world, 'normal', A0, B1, 100);
    expect(v.inv.healCutTicks).toBe(144);
    // Potion heal over time gets cut.
    v.maxHp = 1000;
    v.hp = 100;
    v.inv.potionHealTicks = 480;
    v.inv.potionHealTotal = 300;
    for (let i = 0; i < 100; i += 1) tickTamLoItems(world, v, []);
    // 3s (144 ticks) is longer than 100 ticks: all of it is reduced by 40%.
    expect(v.hp - 100).toBeLessThanOrEqual(Math.round(300 * (100 / 480) * 0.6) + 2);
    expect(v.hp - 100).toBeGreaterThanOrEqual(Math.round(300 * (100 / 480) * 0.6) - 2);
  });

  it('Thiết Bố Sam: reflects 20% of MELEE hero damage only', () => {
    const world = makeWorld();
    place(world, A2, 0, 0); // thietThuong (melee)
    place(world, B0, 1, 0); // cungThu (ranged)
    place(world, B1, 0, 1); // ninja (melee)
    give(world, A2, ['thietBoSam']);
    const holder = findFighter(world, A2)!;
    holder.hp = holder.maxHp = 1e6;
    // Melee ninja hits the holder.
    const ninja = findFighter(world, B1)!;
    const n0 = ninja.hp;
    const r = deal(world, 'normal', B1, A2, 1000);
    expect(r.dmg).toBe(880); // -12%
    expect(n0 - ninja.hp).toBe(Math.round(880 * 0.2));
    // Ranged archer: no reflection.
    const archer = findFighter(world, B0)!;
    const a0 = archer.hp;
    deal(world, 'normal', B0, A2, 1000);
    expect(archer.hp).toBe(a0);
    // Minion melee: no reflection (heroes only).
    deal(world, 'minionMelee', 1001, A2, 1000);
  });

  it('Kim Chung Tráo: T = 2s invulnerable and frozen, 90s cooldown', () => {
    const world = makeWorld();
    place(world, A0, 0, 0);
    give(world, A0, ['kimChungTrao']);
    const f = findFighter(world, A0)!;
    step(world, [{ actor: A0, type: 'useItem', kind: 'active' }]);
    expect(f.inv.invulnTicks).toBeGreaterThan(90);
    expect(f.inv.activeCd).toBeGreaterThan(4300);
    const hp = f.hp;
    expect(deal(world, 'minionMelee', 1001, A0, 500).dmg).toBe(-1);
    expect(deal(world, 'normal', B0, A0, 500).dmg).toBe(-1);
    expect(f.hp).toBe(hp);
    step(world, [{ actor: A0, type: 'move', x: 20, z: 0 }]);
    expect(f.moveTarget).toBeNull();
    step(world, [{ actor: A0, type: 'target', targetId: B0 }]);
    expect(f.targetId).toBeNull();
    // Cannot re-use while on cooldown; ends after 2s.
    for (let i = 0; i < 100; i += 1) step(world);
    expect(f.inv.invulnTicks).toBe(0);
    expect(deal(world, 'minionMelee', 1001, A0, 50).dmg).toBeGreaterThan(0);
    step(world, [{ actor: A0, type: 'useItem', kind: 'active' }]);
    expect(f.inv.invulnTicks).toBe(0);
    // Passive stats: -8% damage taken.
    f.hp = f.maxHp = 1e6;
    expect(deal(world, 'minionMelee', 1001, A0, 100).dmg).toBe(92);
  });

  it('Long Tâm Giáp: after 5s without hero/tower damage regen 2% max HP/s', () => {
    const world = makeWorld();
    place(world, A0, 0, 0);
    give(world, A0, ['longTamGiap']);
    const f = findFighter(world, A0)!;
    f.hp = Math.floor(f.maxHp / 2);
    f.inv.calmTicks = 0;
    world.tamLo!.elapsedTicks = 0;
    const h0 = f.hp;
    for (let i = 0; i < 5 * 48 - 1; i += 1) {
      tickTamLoItems(world, f, []);
      world.tamLo!.elapsedTicks += 1;
    }
    expect(f.hp).toBe(h0); // still calming down
    const h1 = f.hp;
    for (let i = 0; i < 48; i += 1) {
      tickTamLoItems(world, f, []);
      world.tamLo!.elapsedTicks += 1;
    }
    expect(f.hp - h1).toBeGreaterThanOrEqual(Math.floor(f.maxHp * 0.02) - 2);
    expect(f.hp - h1).toBeLessThanOrEqual(Math.floor(f.maxHp * 0.02) + 2);
    // Damage from a tower resets the calm counter, minion damage does not.
    deal(world, 'minionMelee', 1001, A0, 10);
    expect(f.inv.calmTicks).toBeGreaterThan(200);
    deal(world, 'towerShot', 200, A0, 10);
    expect(f.inv.calmTicks).toBe(0);
  });

  it('Hộ Mệnh Phù: below 30% HP a 25% max HP shield for 4s, 60s cooldown', () => {
    const world = makeWorld();
    place(world, A0, 0, 0);
    give(world, A0, ['hoMenhPhu']);
    const f = findFighter(world, A0)!;
    f.shield = 0;
    f.hp = Math.round(f.maxHp * 0.5);
    const evs: SimEvent[] = [];
    // Hit that drops it to ~25%.
    dealHitOutcome(world, mk(world, 'minionMelee', 1001, A0, f.hp - Math.round(f.maxHp * 0.25)), evs);
    expect(f.hp).toBeLessThan(f.maxHp * 0.3);
    expect(f.inv.phuShield).toBe(Math.round(f.maxHp * 0.25));
    expect(f.inv.phuCd).toBeGreaterThan(2800);
    const hp = f.hp;
    expect(deal(world, 'minionMelee', 1001, A0, 100).dmg).toBeGreaterThan(0);
    expect(f.hp).toBe(hp); // absorbed by the shield
    expect(f.inv.phuShield).toBeLessThan(Math.round(f.maxHp * 0.25));
    for (let i = 0; i < 4 * 48; i += 1) tickTamLoItems(world, f, []);
    expect(f.inv.phuShield).toBe(0);
    // Cooldown: low HP again does not re-trigger.
    deal(world, 'minionMelee', 1001, A0, 10);
    expect(f.inv.phuShield).toBe(0);
  });

  it('Bất Động Ngoa: crowd control durations -30% (Bạo Độc, Suy Nhược, root)', () => {
    expect(tamLoCcTicks({ inv: { ...makeWorld().fighters[0]!.inv, slots: ['batDongNgoa'] } }, 100)).toBe(70);
    expect(tamLoCcTicks({ inv: { ...makeWorld().fighters[0]!.inv, slots: ['phongHanhHai'] } }, 100)).toBe(100);
    const world = makeWorld();
    place(world, A1, 0, 0); // ninja with Bạo Độc
    place(world, B0, 1, 0);
    give(world, B0, ['batDongNgoa']);
    const plain = makeWorld();
    place(plain, A1, 0, 0);
    place(plain, B0, 1, 0);
    for (const w of [world, plain]) {
      for (let i = 0; i < 20; i += 1) step(w); // let the vision pass see the teleported heroes
      findFighter(w, A1)!.targetId = B0;
      findFighter(w, A1)!.docTan = 1;
      step(w, [{ actor: A1, type: 'skill', skillId: 'baoDoc' }]);
      for (let i = 0; i < 10; i += 1) step(w);
    }
    const slow = findFighter(world, B0)!.poisonTicks;
    const normal = findFighter(plain, B0)!.poisonTicks;
    expect(normal).toBeGreaterThan(0);
    expect(slow).toBeLessThan(normal);
    expect(slow / normal).toBeGreaterThan(0.65);
    expect(slow / normal).toBeLessThan(0.78);
  });

  it('Hồi Xuân Ngọc: allies within 8m heal 0.5% max HP/s, holders do not stack, far allies do not', () => {
    const world = makeWorld();
    place(world, A0, 0, 0);
    place(world, A1, 5, 0);
    place(world, A2, 30, 0);
    give(world, A0, ['hoiXuanNgoc']);
    give(world, A1, ['hoiXuanNgoc']);
    const near = findFighter(world, A1)!;
    const far = findFighter(world, A2)!;
    near.hp = far.hp = 1;
    // A0 and A1 both hold it: A1 heals once (not twice).
    world.tamLo!.elapsedTicks = 0;
    const base = near.hp;
    for (let i = 0; i < 48; i += 1) {
      tickTamLoItems(world, near, []);
      tickTamLoItems(world, far, []);
      world.tamLo!.elapsedTicks += 1;
    }
    const gain = near.hp - base;
    expect(gain).toBeGreaterThanOrEqual(Math.floor(near.maxHp * 0.005) - 1);
    expect(gain).toBeLessThanOrEqual(Math.floor(near.maxHp * 0.005) + 1);
    expect(far.hp).toBe(1);
  });

  it('Công Thành Chùy: +40% damage on minions and structures', () => {
    const world = makeWorld();
    place(world, A0, 0, 0);
    give(world, A0, ['congThanhChuy']);
    const m = addMinion(world, 'melee', 1, 1, 0);
    expect(deal(world, 'normal', A0, m.id, 100).dmg).toBe(Math.round(100 * 1.1 * 1.4));
    const tower = world.structures.find((s) => s.structureKind === 'tower' && s.teamId === 1 && s.tier === 'outer')!;
    expect(deal(world, 'normal', A0, tower.id, 100).dmg).toBe(140);
    bigVictim(world, B1);
    place(world, B1, 1, 0);
    expect(deal(world, 'normal', A0, B1, 100).dmg).toBe(110); // heroes: only the +10%
  });
});

describe('16am determinism & wire', () => {
  it('item commands encode/decode; bad ids and slots are rejected', () => {
    const cmds: Command[] = [
      { actor: 2, type: 'buy', itemId: 'doatMenhDao' },
      { actor: 2, type: 'sell', slot: 3 },
      { actor: 2, type: 'useItem', kind: 'active' },
      { actor: 2, type: 'useItem', kind: 'potion' },
    ];
    for (const c of cmds) expect(decodeCommand(JSON.parse(JSON.stringify(encodeCommand(c))))).toEqual(c);
    expect(decodeCommand([5, 0, 'nope'])).toBeNull();
    expect(decodeCommand([6, 0, 9])).toBeNull();
    expect(decodeCommand([6, 0, -1])).toBeNull();
    expect(decodeCommand([7, 0, 4])).toBeNull();
  });

  it('clone mid-run, wire roundtrip and hash include gold / bag / item timers', () => {
    const cmds = (t: number): Command[] => {
      if (t === 3) return [{ actor: 0, type: 'buy', itemId: 'doanDaoSat' }, { actor: 1, type: 'buy', itemId: 'binhKimSang' }];
      if (t === 40) return [{ actor: 0, type: 'buy', itemId: 'daiDaTrau' }];
      if (t === 90) return [{ actor: 1, type: 'move', x: -10, z: -10 }];
      return [];
    };
    const w1 = makeWorld(88);
    const w2 = makeWorld(88);
    const h0 = hashWorld(w1);
    expect(hashWorld(w2)).toBe(h0);
    let restored: World | null = null;
    for (let t = 0; t < 300; t += 1) {
      if (t === 20) {
        for (const w of [w1, w2]) {
          const f = findFighter(w, 2)!;
          findFighter(w, 0)!.inv.gold += 2000;
          f.inv.gold = 5000;
          f.inv.slots = ['kimChungTrao', 'doatMenhDao'];
          f.inv.activeCd = 777;
          f.inv.venomTicks = 50;
          f.inv.venomTotal = 90;
          f.inv.venomSrc = 3;
          recomputeTamLoItemHp(w, f);
        }
        expect(hashWorld(w1)).not.toBe(h0);
      }
      step(w1, cmds(t));
      step(w2, cmds(t));
      if (restored) step(restored, cmds(t));
      if (t === 150) restored = restoreWorld(snapshotWorld(w1));
      if (t % 30 === 0) {
        expect(hashWorld(w1)).toBe(hashWorld(w2));
        if (restored) expect(hashWorld(restored)).toBe(hashWorld(w1));
      }
    }
    expect(findFighter(w1, 0)!.inv.slots).toEqual(['doanDaoSat', 'daiDaTrau']);
    const roster: WireFighterInit[] = w1.fighters.map((f) => ({
      id: f.id,
      teamId: f.teamId,
      name: f.name,
      characterId: f.characterId,
      tier: f.tier,
      isBot: f.tier !== 'human',
    }));
    w1.tamLo!.firstBlood = 1;
    const wire = decompressSnapshot(
      compressSnapshot(snapshotWorld(w1), roster),
      decompressConfigOverrides(compressConfigOverrides(w1.config)),
      roster,
    );
    const w3 = restoreWorld(wire);
    expect(findFighter(w3, 2)!.inv.slots).toEqual(['kimChungTrao', 'doatMenhDao']);
    expect(findFighter(w3, 2)!.inv.venomSrc).toBe(3);
    expect(w3.tamLo!.firstBlood).toBe(1);
    expect(hashWorld(w3)).toBe(hashWorld(w1));
    // The JSON wire form (what really travels) keeps it too.
    const json = JSON.parse(JSON.stringify(compressSnapshot(snapshotWorld(w1), roster)));
    const w4 = restoreWorld(
      decompressSnapshot(json, decompressConfigOverrides(compressConfigOverrides(w1.config)), roster),
    );
    expect(hashWorld(w4)).toBe(hashWorld(w1));
  });
});
