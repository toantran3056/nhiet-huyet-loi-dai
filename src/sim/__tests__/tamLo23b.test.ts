import { describe, expect, it } from 'vitest';
import { compressSnapshot, decompressSnapshot } from '../../net/protocol';
import { applyDamageAndCheckDeath } from '../combat';
import {
  createTamLoWorld,
  createTheLucChienWorld,
  createWorld,
  hashWorld,
  restoreWorld,
  snapshot,
  snapshotWorld,
  step,
} from '../index';
import {
  BUFF_BLUE_TICKS,
  BUFF_EYE_TICKS,
  BUFF_ICE_TICKS,
  BUFF_RED_TICKS,
  BUFF_VIKING_TICKS,
  JUNGLE_CAMP_I1,
  TAM_LO_JUNGLE_CAMPS,
  sec,
  slotHome,
} from '../tamLo/jungle';
import { applyDamageToMonster, applyTamLoRedBuffOnHit, pruneDeadTamLoMonsters } from '../tamLo/jungleStep';
import { tamLoItemDamageMult, tamLoItemSpeedMult } from '../tamLo/items';
import { TAM_LO_RECALL_TICKS } from '../tamLo/mapConfig';
import { isTamLoBodyClearAt, tamLoWallClearanceAt } from '../tamLo/nav';
import { createTamLoMinion } from '../tamLo/tamLo';
import { getTamLoBushIndex, isActorVisibleToTeam, recomputeTamLoVision } from '../tamLo/vision';
import type { FighterState, MonsterState, SimEvent, World } from '../types';

const CAMP = (name: string): number => TAM_LO_JUNGLE_CAMPS.findIndex((c) => c.name === name);

function mkWorld(seed = 2301): World {
  const world = createTamLoWorld({
    seed,
    players: [
      { name: 'B1', characterId: 'thietThuong', teamId: 0 },
      { name: 'B2', characterId: 'cungThu', teamId: 0 },
      { name: 'R1', characterId: 'thietThuong', teamId: 1 },
      { name: 'R2', characterId: 'cungThu', teamId: 1 },
    ],
  });
  while (world.phase !== 'fighting') step(world);
  for (const f of world.fighters) {
    f.x = f.teamId === 0 ? -74 : 74;
    f.z = f.teamId === 0 ? -74 : 74;
    f.moveTarget = null;
    f.targetId = null;
  }
  return world;
}

/** Spawn camp `idx` on the next tick (instead of waiting its first-spawn time). */
function spawnNow(world: World, idx: number): MonsterState[] {
  world.tamLo!.camps[idx]!.respawnTicks = 1;
  step(world);
  return world.tamLo!.monsters.filter((m) => m.camp === idx);
}

function blue(world: World, k = 0): FighterState {
  return world.fighters.filter((f) => f.teamId === 0)[k]!;
}
function red(world: World, k = 0): FighterState {
  return world.fighters.filter((f) => f.teamId === 1)[k]!;
}

function placeNear(f: FighterState, m: MonsterState, dist = 1.8): void {
  const camp = TAM_LO_JUNGLE_CAMPS[m.camp]!;
  // Stand between the monster and the map centre side of the camp, on walkable ground.
  for (let a = 0; a < 16; a += 1) {
    const ang = (a * Math.PI) / 8;
    const x = m.x + Math.cos(ang) * dist;
    const z = m.z + Math.sin(ang) * dist;
    if (isTamLoBodyClearAt(x, z) && Math.hypot(x - camp.x, z - camp.z) <= camp.leash - 1) {
      f.x = x;
      f.z = z;
      return;
    }
  }
  throw new Error('no free spot near monster');
}

function kill(world: World, m: MonsterState, killer: FighterState, events: SimEvent[] = []): SimEvent[] {
  applyDamageToMonster(world, m, killer.id, m.hp, events);
  return events;
}

describe('23b Tam Lộ jungle: camps', () => {
  it('16 camps: Blue A-F, Red mirror (x,z)->(-x,-z), G/H and I1/I2 mirrored; every monster slot is walkable', () => {
    expect(TAM_LO_JUNGLE_CAMPS.length).toBe(16);
    for (let i = 0; i < 6; i += 1) {
      const b = TAM_LO_JUNGLE_CAMPS[i]!;
      const r = TAM_LO_JUNGLE_CAMPS[i + 6]!;
      expect(b.side).toBe(0);
      expect(r.side).toBe(1);
      expect(r.letter).toBe(b.letter);
      expect(r.x).toBeCloseTo(-b.x, 9);
      expect(r.z).toBeCloseTo(-b.z, 9);
      expect(r.slots.length).toBe(b.slots.length);
      b.slots.forEach((s, k) => {
        expect(r.slots[k]!.dx).toBeCloseTo(-s.dx, 9);
        expect(r.slots[k]!.dz).toBeCloseTo(-s.dz, 9);
      });
    }
    const g = TAM_LO_JUNGLE_CAMPS[CAMP('G')]!;
    const h = TAM_LO_JUNGLE_CAMPS[CAMP('H')]!;
    expect(h.x).toBeCloseTo(-g.x, 9);
    expect(h.z).toBeCloseTo(-g.z, 9);
    // G is the upper-left pit of the picture (image up = +x, right = +z).
    expect(g.x).toBeGreaterThan(0);
    expect(g.z).toBeLessThan(0);
    const i1 = TAM_LO_JUNGLE_CAMPS[CAMP('I1')]!;
    const i2 = TAM_LO_JUNGLE_CAMPS[CAMP('I2')]!;
    expect(i2.x).toBeCloseTo(-i1.x, 9);
    expect(i2.z).toBeCloseTo(-i1.z, 9);
    for (const c of TAM_LO_JUNGLE_CAMPS) {
      expect(tamLoWallClearanceAt(c.x, c.z), c.name).toBeGreaterThanOrEqual(1.5);
      c.slots.forEach((_, k) => {
        const p = slotHome(c, k);
        expect(isTamLoBodyClearAt(p.x, p.z), `${c.name} slot ${k}`).toBe(true);
      });
    }
  });

  it('camps appear on time (26a: A-F and I with the first wave 0:20, H 3:00, G 5:00) and not before', () => {
    const world = mkWorld();
    const tl = world.tamLo!;
    expect(tl.camps.map((c) => c.respawnTicks)).toEqual(TAM_LO_JUNGLE_CAMPS.map((c) => c.spawnTicks));
    expect(tl.camps[CAMP('I1')]!.respawnTicks).toBe(sec(20));
    expect(tl.camps[CAMP('A1')]!.respawnTicks).toBe(sec(20));
    expect(tl.camps[CAMP('H')]!.respawnTicks).toBe(sec(180));
    expect(tl.camps[CAMP('G')]!.respawnTicks).toBe(sec(300));
    // Fast-forward every timer to 3 ticks before its spawn (same as playing that long).
    for (const c of tl.camps) c.respawnTicks = 3;
    step(world);
    step(world);
    expect(tl.monsters.length).toBe(0);
    step(world);
    // 12 regular camps: 1+1+3+6+1+2 per side, G, H, I1, I2.
    expect(tl.monsters.length).toBe(2 * (1 + 1 + 3 + 6 + 1 + 2) + 4);
    for (const m of tl.monsters) {
      const home = slotHome(TAM_LO_JUNGLE_CAMPS[m.camp]!, m.slot);
      expect(m.x).toBeCloseTo(home.x, 9);
      expect(m.z).toBeCloseTo(home.z, 9);
      expect(m.state).toBe('idle');
      expect(m.teamId).toBe(2);
    }
  });
});

describe('23b Tam Lộ jungle: monster behaviour', () => {
  it('a hit monster fights back; the whole camp wakes up', () => {
    const world = mkWorld();
    const ms = spawnNow(world, CAMP('C1'));
    expect(ms.length).toBe(3);
    const big = ms.find((m) => m.monsterKind === 'huyetLang')!;
    const hero = blue(world);
    placeNear(hero, big);
    recomputeTamLoVision(world); // 27: monsters follow the fog (the teleport needs a vision pass)
    let hitByMonster = false;
    for (let t = 0; t < 240 && !hitByMonster; t += 1) {
      const evs = step(world, t === 0 ? [{ actor: hero.id, type: 'target', targetId: big.id }] : []);
      hitByMonster = evs.some((e) => e.type === 'hit' && ms.some((m) => m.id === e.actor) && e.targetId === hero.id && e.dmg > 0);
    }
    expect(hitByMonster).toBe(true);
    expect(big.hp).toBeLessThan(big.maxHp);
    for (const m of ms) {
      expect(m.state).toBe('fight');
      expect(m.targetId).toBe(hero.id);
    }
  });

  it('leash: a target beyond 9m sends the camp home, invulnerable, regenerating slowly (10% maxHp/s)', () => {
    const world = mkWorld();
    const [coc] = spawnNow(world, CAMP('A1'));
    const hero = blue(world);
    placeNear(hero, coc!);
    recomputeTamLoVision(world); // 27: monsters follow the fog (the teleport needs a vision pass)
    for (let t = 0; t < 120; t += 1) step(world, t === 0 ? [{ actor: hero.id, type: 'target', targetId: coc!.id }] : []);
    expect(coc!.hp).toBeLessThan(coc!.maxHp);
    // The cóc chased a little way off its spot; now pull the hero out of the leash.
    const camp = TAM_LO_JUNGLE_CAMPS[coc!.camp]!;
    const home = slotHome(camp, coc!.slot);
    // 26a: A moved again; take the first open spot 3m off home.
    const off = [[camp.x > 0 ? -3 : 3, 0], [0, 3], [0, -3], [camp.x > 0 ? 3 : -3, 0]].find(([dx, dz]) => isTamLoBodyClearAt(home.x + dx!, home.z + dz!))!;
    coc!.x = home.x + off[0]!;
    coc!.z = home.z + off[1]!;
    expect(isTamLoBodyClearAt(coc!.x, coc!.z)).toBe(true);
    hero.targetId = null;
    hero.autoAttack = false;
    hero.cast = null;
    hero.state = 'idle';
    hero.x = camp.x + 12;
    hero.z = camp.z + 4;
    step(world);
    expect(coc!.state).toBe('return');
    const hpBefore = coc!.hp;
    applyDamageToMonster(world, coc!, hero.id, 500, []);
    expect(coc!.hp).toBe(hpBefore);
    for (let t = 0; t < sec(4) && coc!.state === 'return'; t += 1) step(world);
    expect(coc!.state).toBe('idle');
    // Task 34: no instant full heal on arrival; regenerates gradually from hpBefore.
    expect(coc!.hp).toBeGreaterThan(hpBefore);
    expect(coc!.hp).toBeLessThan(coc!.maxHp);
    expect(coc!.x).toBeCloseTo(home.x, 6);
    expect(coc!.z).toBeCloseTo(home.z, 6);
    for (let t = 0; t < sec(10); t += 1) step(world);
    expect(coc!.hp).toBe(coc!.maxHp);
  });

  it('leash: 6s without being hit sends the camp home', () => {
    const world = mkWorld();
    const [st] = spawnNow(world, CAMP('B1'));
    const hero = blue(world);
    placeNear(hero, st!);
    recomputeTamLoVision(world); // 27: monsters follow the fog (the teleport needs a vision pass)
    applyDamageToMonster(world, st!, hero.id, 600, []);
    hero.hp = 1e6;
    hero.maxHp = 1e6;
    // The hero never hits back (it stands right next to the camp, inside the leash).
    let returnedAt = -1;
    for (let t = 0; t < sec(8); t += 1) {
      step(world);
      if (st!.state !== 'fight' && returnedAt < 0) returnedAt = t;
      if (returnedAt < 0) expect(st!.hp).toBe(st!.maxHp - 600);
    }
    expect(returnedAt).toBeGreaterThanOrEqual(sec(6) - 2);
    expect(returnedAt).toBeLessThanOrEqual(sec(6) + 2);
    // Task 34: ~2s of reset regen after 6s timeout => ~20% maxHp restored (< 600 dmg taken).
    expect(st!.hp).toBeGreaterThan(st!.maxHp - 600);
    expect(st!.hp).toBeLessThan(st!.maxHp);
    for (let t = 0; t < sec(10); t += 1) step(world);
    expect(st!.hp).toBe(st!.maxHp);
  });
});

describe('23b Tam Lộ jungle: rewards and buffs', () => {
  it('Cóc pays the killing blow 80 gold, 140 XP and heals 8% max HP', () => {
    const world = mkWorld();
    const [coc] = spawnNow(world, CAMP('A1'));
    const hero = blue(world);
    placeNear(hero, coc!);
    recomputeTamLoVision(world); // 27: monsters follow the fog (the teleport needs a vision pass)
    hero.hp = Math.round(hero.maxHp * 0.5);
    const xp0 = hero.xp;
    const hp0 = hero.hp;
    const maxHp0 = hero.maxHp;
    const evs = kill(world, coc!, hero);
    expect(evs.some((e) => e.type === 'death' && e.actor === coc!.id && e.killerId === hero.id)).toBe(true);
    expect(evs.filter((e) => e.type === 'gold' && e.actor === hero.id).map((e) => (e as { amount: number }).amount)).toEqual([80]);
    expect(hero.xp - xp0).toBe(140);
    // XP first (a level-up raises max and current HP alike), then the 8% heal.
    expect(hero.hp - hp0 - (hero.maxHp - maxHp0)).toBe(Math.round(hero.maxHp * 0.08));
  });

  it('Cóc killed through the normal attack path (right-click target) pays out', () => {
    const world = mkWorld();
    const [coc] = spawnNow(world, CAMP('A1'));
    const hero = blue(world);
    placeNear(hero, coc!);
    recomputeTamLoVision(world); // 27: monsters follow the fog (the teleport needs a vision pass)
    coc!.hp = 40;
    const gold0 = hero.inv.gold;
    let died = false;
    for (let t = 0; t < 240 && !died; t += 1) {
      const evs = step(world, t === 0 ? [{ actor: hero.id, type: 'target', targetId: coc!.id }] : []);
      died = evs.some((e) => e.type === 'death' && e.actor === coc!.id && e.killerId === hero.id);
    }
    expect(died).toBe(true);
    expect(hero.inv.gold - gold0).toBe(80);
    expect(world.tamLo!.monsters.some((m) => m.id === coc!.id)).toBe(false);
    expect(hero.targetId).toBeNull();
  });

  it('Sơn tặc gives Buff Xanh (90s, cooldowns +25%), Thực nhân hoa Buff Đỏ (90s); both end on death', () => {
    const world = mkWorld();
    const [st] = spawnNow(world, CAMP('B1'));
    const [tnh] = spawnNow(world, CAMP('E1'));
    const hero = blue(world);
    kill(world, st!, hero);
    kill(world, tnh!, hero);
    expect(hero.inv.buffBlue).toBe(BUFF_BLUE_TICKS);
    expect(hero.inv.buffRed).toBe(BUFF_RED_TICKS);
    expect(BUFF_BLUE_TICKS).toBe(90 * 48);
    hero.cooldowns = { testSkill: 100 };
    for (let t = 0; t < 8; t += 1) step(world);
    expect(hero.cooldowns['testSkill']).toBe(100 - 8 - 2);
    expect(hero.inv.buffBlue).toBe(BUFF_BLUE_TICKS - 8);
    applyDamageAndCheckDeath(world, hero, red(world).id, hero.hp + 10000, []);
    expect(hero.state).toBe('dead');
    expect(hero.inv.buffBlue).toBe(0);
    expect(hero.inv.buffRed).toBe(0);
  });

  it('Buff Đỏ: burn 2% max HP/s for 3s and a 20% slow on a hero hit; out-of-combat regen', () => {
    const world = mkWorld();
    const a = blue(world);
    const v = red(world);
    a.inv.buffRed = BUFF_RED_TICKS;
    v.x = 0;
    v.z = 30;
    a.x = 0;
    a.z = 40;
    const hp0 = v.hp;
    applyTamLoRedBuffOnHit(world, a, v);
    expect(v.inv.slowTicks).toBeGreaterThan(0);
    expect(tamLoItemSpeedMult(world, v)).toBeCloseTo(0.8, 9);
    // Re-hit inside 1s does not restart the burn.
    const total = v.inv.burnTotal;
    expect(total).toBe(Math.round(v.maxHp * 0.06));
    for (let t = 0; t < sec(3) + 2; t += 1) step(world);
    expect(hp0 - v.hp).toBe(total);
    expect(v.inv.slowTicks).toBe(0);
    // Regen after 5s without combat.
    a.hp = a.maxHp - 500;
    a.inv.idleTicks = sec(5);
    const ah = a.hp;
    for (let t = 0; t < sec(1); t += 1) step(world);
    expect(a.hp - ah).toBeGreaterThanOrEqual(Math.floor(a.maxHp * 0.015) - 1);
    expect(a.hp - ah).toBeLessThanOrEqual(Math.ceil(a.maxHp * 0.015) + 1);
  });

  it('Dị nhân: each large one splits into 5 small ones; the camp respawns 110s after the last dies', () => {
    const world = mkWorld();
    const idx = CAMP('F1');
    const ms = spawnNow(world, idx);
    expect(ms.map((m) => m.monsterKind)).toEqual(['diNhan', 'diNhan']);
    const hero = blue(world);
    kill(world, ms[0]!, hero);
    pruneDeadTamLoMonsters(world);
    let camp = world.tamLo!.monsters.filter((m) => m.camp === idx);
    expect(camp.filter((m) => m.monsterKind === 'diNhanNho').length).toBe(5);
    expect(camp.filter((m) => m.monsterKind === 'diNhan').length).toBe(1);
    kill(world, ms[1]!, hero);
    pruneDeadTamLoMonsters(world);
    camp = world.tamLo!.monsters.filter((m) => m.camp === idx);
    expect(camp.length).toBe(10);
    // 28: the small ones inherit the large one's spawn strength k (HP = round(250 x k))
    expect(camp.every((m) => m.monsterKind === 'diNhanNho' && m.power === ms[0]!.power && m.hp === Math.round(250 * m.power))).toBe(true);
    for (const m of camp) kill(world, m, hero);
    pruneDeadTamLoMonsters(world);
    expect(world.tamLo!.monsters.some((m) => m.camp === idx)).toBe(false);
    expect(world.tamLo!.camps[idx]!.respawnTicks).toBe(sec(110));
    world.tamLo!.camps[idx]!.respawnTicks = 2;
    step(world);
    step(world);
    expect(world.tamLo!.monsters.filter((m) => m.camp === idx).length).toBe(2);
  });

  it('Cóc respawns 100s after its death', () => {
    const world = mkWorld();
    const idx = CAMP('A2');
    const [coc] = spawnNow(world, idx);
    kill(world, coc!, red(world));
    step(world);
    const c = world.tamLo!.camps[idx]!;
    expect(c.respawnTicks).toBe(sec(100) - 0);
    step(world);
    expect(c.respawnTicks).toBe(sec(100) - 1);
  });

  it('Bắc hải cung chủ: 250 gold to every team hero, Hàn Băng to the living ones (+10% dmg, half recall, minion aura)', () => {
    const world = mkWorld();
    const [g] = spawnNow(world, CAMP('G'));
    const hero = blue(world, 0);
    const dead = blue(world, 1);
    applyDamageAndCheckDeath(world, dead, red(world).id, dead.hp + 10000, []);
    expect(dead.state).toBe('dead');
    const gold0 = world.fighters.filter((f) => f.teamId === 0).map((f) => f.inv.gold);
    kill(world, g!, hero);
    world.fighters
      .filter((f) => f.teamId === 0)
      .forEach((f, k) => expect(f.inv.gold - gold0[k]!).toBe(250));
    expect(hero.inv.buffIce).toBe(BUFF_ICE_TICKS);
    expect(dead.inv.buffIce).toBe(0);
    expect(red(world).inv.buffIce).toBe(0);
    expect(tamLoItemDamageMult(hero)).toBeCloseTo(1.1, 9);
    step(world, [{ actor: hero.id, type: 'recall' }]);
    expect(hero.recallTicks).toBe(TAM_LO_RECALL_TICKS / 2);
  });

  it('Hàn Băng aura: allied minions within 10m hit structures +50% and take -30%', () => {
    const run = (withIce: boolean): { toTower: number; fromTower: number } => {
      const world = mkWorld();
      const tower = world.structures.find((s) => s.id === 209)!; // Red mid outer
      const minion = createTamLoMinion(77001, 'melee', 'mid', 0, tower.x - 1.2 - tower.radius, tower.z - 1.2, 0, world.tamLo!.elapsedTicks);
      minion.hp = 100000;
      minion.maxHp = 100000;
      world.minions.push(minion);
      const hero = blue(world);
      hero.x = minion.x - 6;
      hero.z = minion.z - 3;
      if (withIce) hero.inv.buffIce = BUFF_ICE_TICKS;
      recomputeTamLoVision(world);
      let toTower = 0;
      let fromTower = 0;
      for (let t = 0; t < 150 && (toTower === 0 || fromTower === 0); t += 1) {
        for (const e of step(world)) {
          if (e.type !== 'hit') continue;
          if (e.actor === minion.id && e.targetId === tower.id && toTower === 0) toTower = e.dmg;
          if (e.actor === tower.id && e.targetId === minion.id && fromTower === 0) fromTower = e.dmg;
        }
      }
      return { toTower, fromTower };
    };
    const plain = run(false);
    const ice = run(true);
    expect(plain.toTower).toBeGreaterThan(0);
    expect(plain.fromTower).toBeGreaterThan(0);
    expect(Math.abs(ice.toTower - plain.toTower * 1.5)).toBeLessThanOrEqual(1);
    expect(Math.abs(ice.fromTower - plain.fromTower * 0.7)).toBeLessThanOrEqual(1);
  });

  it('Viking: 150 gold each, +15% max HP (current HP raised too) for 5:00 to the whole team', () => {
    const world = mkWorld();
    const [v] = spawnNow(world, CAMP('H'));
    const team = world.fighters.filter((f) => f.teamId === 1);
    const before = team.map((f) => ({ maxHp: f.maxHp, hp: f.hp, gold: f.inv.gold }));
    kill(world, v!, team[0]!);
    team.forEach((f, k) => {
      const bonus = Math.round(before[k]!.maxHp * 0.15);
      expect(f.maxHp).toBe(before[k]!.maxHp + bonus);
      expect(f.hp).toBe(before[k]!.hp + bonus);
      expect(f.inv.gold - before[k]!.gold).toBe(150);
      expect(f.inv.buffViking).toBe(BUFF_VIKING_TICKS);
    });
    const f0 = team[0]!;
    expect(tamLoItemDamageMult(f0)).toBeCloseTo(1.05, 9);
    f0.inv.buffViking = 1;
    step(world);
    expect(f0.maxHp).toBe(before[0]!.maxHp);
  });

  it('Dã miêu runs without fighting back; its killer heals 15% and the team gets Mắt soi sáng (vision + speed)', () => {
    const world = mkWorld();
    const [cat] = spawnNow(world, CAMP('I1'));
    const camp = TAM_LO_JUNGLE_CAMPS[JUNGLE_CAMP_I1]!;
    const hero = blue(world);
    placeNear(hero, cat!, 2.5);
    recomputeTamLoVision(world); // 27: monsters follow the fog (the teleport needs a vision pass)
    const heroHp = hero.hp;
    applyDamageToMonster(world, cat!, hero.id, 50, []);
    expect(cat!.state).toBe('flee');
    let monsterHits = 0;
    for (let t = 0; t < sec(2); t += 1) {
      for (const e of step(world)) if (e.type === 'hit' && e.actor === cat!.id) monsterHits += 1;
    }
    expect(monsterHits).toBe(0);
    expect(hero.hp).toBe(heroHp);
    expect(Math.hypot(cat!.x - camp.x, cat!.z - camp.z)).toBeLessThanOrEqual(6 + 0.5);
    expect(Math.hypot(cat!.x - camp.x, cat!.z - camp.z)).toBeGreaterThan(0.2);
    for (let t = 0; t < sec(4) + 2; t += 1) step(world);
    expect(cat!.state).toBe('idle');

    // A Red hero on the river next to I1 is unseen by Blue until Blue kills the cat.
    const spy = red(world);
    hero.x = -74;
    hero.z = -74;
    spy.x = camp.x + 3;
    spy.z = camp.z + 3;
    expect(getTamLoBushIndex(spy.x, spy.z)).toBe(-1);
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, spy, 0)).toBe(false);
    hero.x = camp.x - 2;
    hero.z = camp.z - 2;
    hero.hp = Math.round(hero.maxHp * 0.5);
    const hp0 = hero.hp;
    kill(world, cat!, hero);
    expect(hero.hp - hp0).toBe(Math.round(hero.maxHp * 0.15));
    for (const f of world.fighters.filter((x) => x.teamId === 0)) expect(f.inv.eye1).toBe(BUFF_EYE_TICKS);
    expect(spy.inv.eye1).toBe(0);
    hero.x = -74;
    hero.z = -74;
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, spy, 0)).toBe(true);
    const runner = blue(world, 1);
    runner.x = camp.x + 1;
    runner.z = camp.z;
    expect(tamLoItemSpeedMult(world, runner)).toBeCloseTo(1.15, 9);
    runner.x = camp.x + 30;
    expect(tamLoItemSpeedMult(world, runner)).toBeCloseTo(1, 9);
  });
});

describe('23b Tam Lộ jungle: neutrality, state, other modes', () => {
  it('towers and lane minions ignore monsters (a Cóc dragged into the Blue bot outer tower ring)', () => {
    const world = mkWorld();
    const [coc] = spawnNow(world, CAMP('A1'));
    const tower = world.structures.find((s) => s.id === 204)!;
    // 24a: camp A no longer sits in the ring; put the monster there by hand (as if it chased a hero in).
    coc!.x = 11.0;
    coc!.z = -55.3;
    expect(Math.hypot(coc!.x - tower.x, coc!.z - tower.z)).toBeLessThan(tower.attackRange);
    const redMinion = createTamLoMinion(77002, 'melee', 'bot', 1, coc!.x + 1.5, coc!.z, 0, 0);
    redMinion.hp = 100000;
    redMinion.maxHp = 100000;
    world.minions.push(redMinion);
    for (let t = 0; t < 180; t += 1) {
      step(world);
      expect(tower.targetId).not.toBe(coc!.id);
      expect(redMinion.targetId).not.toBe(coc!.id);
    }
    expect(coc!.hp).toBe(coc!.maxHp);
    expect(coc!.state).toBe('idle');
  });

  it('clone / hash / wire round-trips keep monsters, camps and buffs', () => {
    const world = mkWorld(2399);
    const ms = spawnNow(world, CAMP('D1'));
    spawnNow(world, CAMP('I2'));
    spawnNow(world, CAMP('G'));
    const hero = blue(world);
    placeNear(hero, ms[0]!);
    recomputeTamLoVision(world); // 27: monsters follow the fog (the teleport needs a vision pass)
    for (let t = 0; t < 60; t += 1) step(world, t === 0 ? [{ actor: hero.id, type: 'target', targetId: ms[0]!.id }] : []);
    const cat = world.tamLo!.monsters.find((m) => m.monsterKind === 'daMieu')!;
    applyDamageToMonster(world, cat, red(world).id, 10, []);
    for (let t = 0; t < 20; t += 1) step(world);
    hero.inv.buffBlue = 1234;
    hero.inv.buffRed = 999;
    hero.inv.buffIce = 77;
    hero.inv.buffViking = 55;
    hero.inv.vikingHp = 120;
    hero.inv.eye2 = 33;
    red(world).inv.burnTicks = 40;
    red(world).inv.burnTotal = 90;
    red(world).inv.burnSrc = hero.id;
    red(world).inv.burnIcd = 12;
    red(world).inv.slowTicks = 30;
    expect(world.tamLo!.monsters.some((m) => m.state === 'fight')).toBe(true);
    expect(world.tamLo!.monsters.some((m) => m.damagers.length > 0)).toBe(true);

    const snap = snapshotWorld(world);
    const cloned = restoreWorld(snap);
    expect(hashWorld(cloned)).toBe(hashWorld(world));
    expect(snapshot(cloned)).toBe(snapshot(world));

    const roster = world.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, isBot: false, characterId: f.characterId }));
    const wire = JSON.parse(JSON.stringify(compressSnapshot(snap, roster)));
    const back = restoreWorld(decompressSnapshot(wire, world.config, roster));
    expect(hashWorld(back)).toBe(hashWorld(world));
    expect(snapshot(back)).toBe(snapshot(world));

    // The hash really covers the jungle.
    const tweaked = restoreWorld(snap);
    tweaked.tamLo!.monsters[0]!.hp -= 1;
    expect(hashWorld(tweaked)).not.toBe(hashWorld(world));
    const tweaked2 = restoreWorld(snap);
    tweaked2.fighters.find((f) => f.id === hero.id)!.inv.buffIce += 1;
    expect(hashWorld(tweaked2)).not.toBe(hashWorld(world));

    for (let t = 0; t < 90; t += 1) {
      step(world);
      step(back);
    }
    expect(hashWorld(back)).toBe(hashWorld(world));
  });

  it('Lôi đài and Thế Lực Chiến have no jungle', () => {
    const duel = createWorld({ seed: 1, fighters: [{}, {}] });
    for (let t = 0; t < 30; t += 1) step(duel);
    expect(duel.tamLo).toBeNull();
    const tlc = createTheLucChienWorld({ seed: 2, players: [{ teamId: 0 }, { teamId: 1 }], teamSize: 2 });
    for (let t = 0; t < 30; t += 1) step(tlc);
    expect(tlc.tamLo).toBeNull();
  });
});
