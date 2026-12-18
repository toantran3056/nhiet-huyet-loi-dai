import { describe, expect, it } from 'vitest';
import { compressSnapshot, decompressSnapshot } from '../../net/protocol';
import { createTamLoWorld, hashWorld, restoreWorld, snapshot, snapshotWorld, step } from '../index';
import {
  BUFF_EYE_RADIUS,
  BUFF_EYE_TICKS,
  JUNGLE_MONSTERS,
  TAM_LO_JUNGLE_CAMPS,
  junglePowerAt,
  sec,
} from '../tamLo/jungle';
import { applyDamageToMonster } from '../tamLo/jungleStep';
import { TAM_LO_TICKS_PER_REAL_MIN, TAM_LO_TICKS_PER_REAL_SEC } from '../tamLo/mapConfig';
import { isTamLoBodyClearAt } from '../tamLo/nav';
import { isActorVisibleToTeam as isActorVisible, recomputeTamLoVision } from '../tamLo/vision';
import { effectiveRange, getCharacter } from '../characters';
import { getSkillFor } from '../skills';
import type { Command, FighterState, MonsterState, World } from '../types';

const CAMP = (name: string): number => TAM_LO_JUNGLE_CAMPS.findIndex((c) => c.name === name);

function mkWorld(seed = 2801): World {
  const world = createTamLoWorld({
    seed,
    players: [
      { name: 'B1', characterId: 'thietThuong', teamId: 0 },
      { name: 'R1', characterId: 'thietThuong', teamId: 1 },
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

function spawnNow(world: World, idx: number): MonsterState[] {
  world.tamLo!.camps[idx]!.respawnTicks = 1;
  step(world);
  return world.tamLo!.monsters.filter((m) => m.camp === idx);
}

function placeNear(f: FighterState, m: MonsterState, dist = 1.8): void {
  const camp = TAM_LO_JUNGLE_CAMPS[m.camp]!;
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

describe('28 Tam Lộ jungle power over time', () => {
  it('k = min(1.35, 0.70 + 0.035 * minutes)', () => {
    const M = TAM_LO_TICKS_PER_REAL_MIN;
    expect(junglePowerAt(sec(20))).toBeCloseTo(0.70 + 0.035 / 3, 9);
    expect(junglePowerAt(5 * M)).toBeCloseTo(0.875, 9);
    expect(junglePowerAt(10 * M)).toBeCloseTo(1.05, 9);
    expect(junglePowerAt(18.6 * M)).toBe(1.35);
    expect(junglePowerAt(40 * M)).toBe(1.35);
  });

  it('a camp spawned at 0:20 has HP = round(base * k); one spawned at 12:00 is stronger; living monsters keep their numbers', () => {
    const world = mkWorld();
    const idx = CAMP('B1');
    while (!world.tamLo!.monsters.some((m) => m.camp === idx)) step(world);
    const early = world.tamLo!.monsters.find((m) => m.camp === idx)!;
    const k0 = early.power;
    expect(k0).toBeCloseTo(0.70 + 0.035 / 3, 3);
    expect(early.maxHp).toBe(Math.round(JUNGLE_MONSTERS.sonTac.hp * k0));
    expect(early.hp).toBe(early.maxHp);
    // time passes: the living one does not grow
    world.tamLo!.elapsedTicks = 12 * TAM_LO_TICKS_PER_REAL_MIN;
    step(world);
    expect(early.maxHp).toBe(Math.round(JUNGLE_MONSTERS.sonTac.hp * k0));
    // a 12:00 spawn (B2 also spawned at 0:20: drop it first)
    world.tamLo!.monsters = world.tamLo!.monsters.filter((m) => m.camp !== CAMP('B2'));
    const late = spawnNow(world, CAMP('B2'))[0]!;
    expect(late.power).toBeCloseTo(0.70 + 0.035 * 12, 2);
    expect(late.maxHp).toBe(Math.round(JUNGLE_MONSTERS.sonTac.hp * late.power));
    expect(late.maxHp).toBeGreaterThan(early.maxHp);
    // bosses scale too
    const g = spawnNow(world, CAMP('G'))[0]!;
    expect(g.maxHp).toBe(Math.round(JUNGLE_MONSTERS.bacHai.hp * g.power));
  });

  it('a level-1 Thương Khách at full HP kills Sơn tặc alone at 0:20 with > 30% HP left (<= 15s)', () => {
    const world = mkWorld();
    const idx = CAMP('B1');
    while (!world.tamLo!.monsters.some((m) => m.camp === idx)) step(world);
    const st = world.tamLo!.monsters.find((m) => m.camp === idx)!;
    const hero = world.fighters.find((f) => f.teamId === 0)!;
    expect(hero.level).toBe(1);
    hero.hp = hero.maxHp;
    placeNear(hero, st);
    recomputeTamLoVision(world);
    let died = false;
    let t = 0;
    const skills = getCharacter(hero.characterId, world.config.balance, world.config.mode).skills.filter((s): s is string => !!s);
    for (; t < 15 * TAM_LO_TICKS_PER_REAL_SEC && !died; t += 1) {
      // by hand: keep the target, press the first ready skill (the player's F-bar)
      const cmds: Command[] = t === 0 ? [{ actor: hero.id, type: 'target', targetId: st.id, autoAttack: true }] : [];
      if (t > 0 && t % 6 === 0) {
        const sid = skills.find((s) => (hero.cooldowns[s] ?? 0) <= 0);
        if (sid) cmds.push({ actor: hero.id, type: 'skill', skillId: sid });
      }
      const evs = step(world, cmds);
      died = evs.some((e) => e.type === 'death' && e.actor === st.id);
    }
    expect(died).toBe(true);
    expect(hero.hp / hero.maxHp).toBeGreaterThan(0.3);
  });

  it('power survives clone / hash / wire; monster damage uses the scaled value', () => {
    const world = mkWorld(2802);
    world.tamLo!.elapsedTicks = 7 * TAM_LO_TICKS_PER_REAL_MIN;
    const [coc] = spawnNow(world, CAMP('A1'));
    const hero = world.fighters.find((f) => f.teamId === 0)!;
    placeNear(hero, coc!);
    recomputeTamLoVision(world);
    applyDamageToMonster(world, coc!, hero.id, 10, []);
    let hit = 0;
    for (let t = 0; t < 120 && hit === 0; t += 1) {
      const hp0 = hero.hp;
      step(world);
      if (hero.hp < hp0) hit = hp0 - hero.hp;
    }
    expect(hit).toBeGreaterThan(0);
    expect(hit).toBeGreaterThan(JUNGLE_MONSTERS.coc.dmg * 0.5);
    const snap = snapshotWorld(world);
    const roster = world.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, isBot: false, characterId: f.characterId }));
    const back = restoreWorld(decompressSnapshot(JSON.parse(JSON.stringify(compressSnapshot(snap, roster))), world.config, roster));
    expect(back.tamLo!.monsters[0]!.power).toBe(coc!.power);
    expect(hashWorld(back)).toBe(hashWorld(world));
    expect(snapshot(back)).toBe(snapshot(world));
    const tweaked = restoreWorld(snap);
    tweaked.tamLo!.monsters[0]!.power += 0.01;
    expect(hashWorld(tweaked)).not.toBe(hashWorld(world));
  });

  it('Mắt soi sáng: 14.4m for 60s', () => {
    expect(BUFF_EYE_RADIUS).toBeCloseTo(14.4, 9);
    expect(BUFF_EYE_TICKS).toBe(sec(60));
  });
});

describe('28 Tam Lộ skill press auto-target only inside the skill range', () => {
  function setup(distExtra: number, skillIdx = 0): { world: World; hero: FighterState; foe: FighterState; skillId: string; range: number } {
    const world = mkWorld(2810);
    const hero = world.fighters.find((f) => f.teamId === 0)!;
    const foe = world.fighters.find((f) => f.teamId === 1)!;
    const ch = getCharacter(hero.characterId, world.config.balance, world.config.mode);
    const skillId = ch.skills.filter((s): s is string => !!s)[skillIdx]!;
    const sk = getSkillFor(hero, skillId, undefined, undefined, world.config.mode)!;
    const range = effectiveRange(hero, sk, world.config.balance, world.config.mode);
    hero.x = 0;
    hero.z = -30;
    foe.x = range + distExtra;
    foe.z = -30;
    for (const f of [hero, foe]) {
      f.targetId = null;
      f.autoAttack = false;
      f.state = 'idle';
      f.moveTarget = null;
      f.mp = f.maxMp;
      f.cooldowns = {};
    }
    // both open-ground spots (no wall / bush in between)
    expect(isTamLoBodyClearAt(hero.x, hero.z)).toBe(true);
    expect(isTamLoBodyClearAt(foe.x, foe.z)).toBe(true);
    world.minions.length = 0;
    recomputeTamLoVision(world);
    return { world, hero, foe, skillId, range };
  }

  it('enemy hero at skill range + 2m: no auto-target, no chase', () => {
    const { world, hero, foe, skillId } = setup(2);
    expect(isActorVisible(world, foe, 0)).toBe(true);
    step(world, [{ actor: hero.id, type: 'skill', skillId }]);
    expect(hero.targetId).toBeNull();
    expect(hero.state).not.toBe('chase');
    expect(hero.cast).toBeNull();
    const x0 = hero.x;
    for (let t = 0; t < 30; t += 1) step(world);
    expect(hero.x).toBe(x0);
  });

  it('enemy hero inside the skill range: auto-targeted and cast', () => {
    const { world, hero, foe, skillId } = setup(-0.3);
    step(world, [{ actor: hero.id, type: 'skill', skillId }]);
    expect(hero.targetId).toBe(foe.id);
    expect(hero.cast?.skillId).toBe(skillId);
  });

  it('a target picked earlier by click keeps the old behaviour (chase into range)', () => {
    const { world, hero, foe, skillId } = setup(2);
    step(world, [{ actor: hero.id, type: 'target', targetId: foe.id, autoAttack: false }]);
    step(world, [{ actor: hero.id, type: 'skill', skillId }]);
    expect(hero.targetId).toBe(foe.id);
    expect(hero.state === 'chase' || hero.cast !== null).toBe(true);
  });
});
