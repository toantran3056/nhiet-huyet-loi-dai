import { describe, expect, it } from 'vitest';
import {
  compressSnapshot,
  decompressConfigOverrides,
  decompressSnapshot,
  compressConfigOverrides,
  type WireFighterInit,
} from '../../net/protocol';
import { applyDamageToMinion, dealHitOutcome, finalizeFighterDeath } from '../combat';
import { getCharacter } from '../characters';
import {
  awardTamLoStructureXp,
  createTamLoWorld,
  findFighter,
  grantTamLoXp,
  hashWorld,
  recordTamLoAssist,
  restoreWorld,
  snapshotWorld,
  step,
  TAM_LO_MAX_LEVEL,
  TAM_LO_XP_THRESHOLDS,
  tamLoLevelDamageMult,
  tamLoLevelDefenseMult,
  tamLoLevelForXp,
  tamLoLevelHpBonus,
  tamLoMinionXp,
  tamLoTowerDamageVsFighter,
} from '../index';
import { createTamLoMinion } from '../tamLo/tamLo';
import type { Command, SimEvent, World } from '../types';

function makeWorld(seed = 1600): World {
  const world = createTamLoWorld({
    seed,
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

function ids(world: World, team: 0 | 1): number[] {
  return world.fighters.filter((f) => f.teamId === team).map((f) => f.id);
}

/** Theoretical solo-lane XP at `sec` real seconds: wave k spawns at 20+25(k-1)s and reaches the contact point ~25s later. */
function laneIncomeAt(sec: number, share: number): number {
  const contactDelay = 25;
  let xp = 0;
  for (let k = 1; ; k += 1) {
    const spawn = 20 + 25 * (k - 1);
    if (spawn + contactDelay > sec) break;
    let wave = 3 * tamLoMinionXp('melee') + 2 * tamLoMinionXp('ranged');
    if (k >= 7 && (k - 7) % 3 === 0) wave += tamLoMinionXp('siege');
    xp += wave;
  }
  return xp * share;
}

describe('16ak Tam Lộ levels', () => {
  it('XP curve table and theoretical level milestones', () => {
    expect(TAM_LO_XP_THRESHOLDS).toHaveLength(TAM_LO_MAX_LEVEL + 1);
    expect(TAM_LO_XP_THRESHOLDS.slice(2)).toEqual([
      125, 354, 650, 1000, 1398, 1837, 2315, 2828, 3375, 3953, 4560, 5196, 5859, 6548, 7262, 8000, 8762,
    ]);
    expect(tamLoLevelForXp(0)).toBe(1);
    expect(tamLoLevelForXp(124)).toBe(1);
    expect(tamLoLevelForXp(125)).toBe(2);
    expect(tamLoLevelForXp(1e9)).toBe(18);

    // Solo laner eats the full lane every wave.
    expect(tamLoLevelForXp(laneIncomeAt(180, 1))).toBe(6); // ~3:00
    expect(tamLoLevelForXp(laneIncomeAt(420, 1))).toBe(11); // ~7:00
    expect(tamLoLevelForXp(laneIncomeAt(600, 1))).toBe(14); // ~10:00
    // Sharing the lane (each last-hits about half the wave): slower.
    const pair3 = tamLoLevelForXp(laneIncomeAt(180, 0.5));
    const pair7 = tamLoLevelForXp(laneIncomeAt(420, 0.5));
    const pair10 = tamLoLevelForXp(laneIncomeAt(600, 0.5));
    expect(6 - pair3).toBeGreaterThanOrEqual(1);
    expect(11 - pair7).toBeGreaterThanOrEqual(2);
    expect(11 - pair7).toBeLessThanOrEqual(4);
    // The convex curve (needed so the solo milestones hold) widens the gap late: 4 levels at 7:00, 5 at 10:00.
    expect(14 - pair10).toBeGreaterThanOrEqual(2);
    expect(14 - pair10).toBeLessThanOrEqual(5);
    // Level 18 is out of reach from minions alone at 10:00 and needs extra kills.
    expect(laneIncomeAt(600, 1)).toBeLessThan(TAM_LO_XP_THRESHOLDS[18]!);
    const killXpAtLevel12 = 120 + 25 * 12;
    expect(laneIncomeAt(600, 1) + 6 * killXpAtLevel12).toBeGreaterThanOrEqual(TAM_LO_XP_THRESHOLDS[18]!);
  });

  it('stat formulas', () => {
    expect(tamLoLevelHpBonus(1000, 1)).toBe(0);
    expect(tamLoLevelHpBonus(1000, 18)).toBe(1275); // 17 * (60 + 15)
    expect(tamLoLevelHpBonus(900, 18)).toBe(1173); // 17 * (54 + 15), so 900+500+1173 = 2573
    expect(tamLoLevelDamageMult(1)).toBe(1);
    expect(tamLoLevelDamageMult(18)).toBeCloseTo(1.85, 10);
    expect(tamLoLevelDefenseMult(18)).toBeCloseTo(0.745, 10);
    expect(tamLoTowerDamageVsFighter(950, 1)).toBe(114);
    expect(tamLoTowerDamageVsFighter(1000, 18)).toBe(102);
  });

  it('level up raises maxHp and heals exactly the gain, emits levelUp, caps at 18', () => {
    const world = makeWorld();
    const f = findFighter(world, ids(world, 0)[0]!)!;
    const base = getCharacter(f.characterId, world.config.balance).maxHp;
    f.hp = Math.floor(f.maxHp / 2);
    const hpBefore = f.hp;
    const maxBefore = f.maxHp;
    const events: SimEvent[] = [];
    grantTamLoXp(world, f, 125, events);
    expect(f.level).toBe(2);
    const gain = tamLoLevelHpBonus(base, 2);
    expect(f.maxHp).toBe(maxBefore + gain);
    expect(f.hp).toBe(hpBefore + gain);
    expect(events.filter((e) => e.type === 'levelUp')).toEqual([{ type: 'levelUp', tick: world.tick, actor: f.id, level: 2 }]);

    const ev2: SimEvent[] = [];
    grantTamLoXp(world, f, 1_000_000, ev2);
    expect(f.level).toBe(18);
    expect(ev2.filter((e) => e.type === 'levelUp')).toHaveLength(16);
    expect(f.maxHp).toBe(maxBefore + tamLoLevelHpBonus(base, 18));
    const ev3: SimEvent[] = [];
    grantTamLoXp(world, f, 500, ev3);
    expect(ev3).toHaveLength(0);
    expect(f.level).toBe(18);
  });

  it('minion XP: last hitter 80%, 20% split among his team heroes within 10m (killer included)', () => {
    const world = makeWorld();
    const [a0, a1, a2] = ids(world, 0) as [number, number, number];
    const [b0] = ids(world, 1) as [number];
    const m = createTamLoMinion(9100, 'melee', 'mid', 1, 0, 0, 0, 0);
    world.minions.push(m);
    place(world, a0, 5, 0);
    place(world, a1, 0, 8);
    place(world, a2, 20, 0); // out of the 10m share radius
    place(world, b0, 1, 1); // same team as the minion: no XP
    const events: SimEvent[] = [];
    applyDamageToMinion(world, m, a0, m.hp, events);
    expect(findFighter(world, a0)!.xp).toBe(48 + 6); // 80% + half of 20%
    expect(findFighter(world, a1)!.xp).toBe(6);
    expect(findFighter(world, a2)!.xp).toBe(0);
    expect(findFighter(world, b0)!.xp).toBe(0);

    const ranged = createTamLoMinion(9101, 'ranged', 'mid', 1, 0, 0, 0, 0);
    world.minions.push(ranged);
    place(world, a1, 40, 40);
    applyDamageToMinion(world, ranged, a0, ranged.hp, events); // alone: 100%
    expect(findFighter(world, a0)!.xp).toBe(54 + 35);
    const siege = createTamLoMinion(9102, 'siege', 'mid', 1, 0, 0, 0, 0);
    world.minions.push(siege);
    applyDamageToMinion(world, siege, a0, siege.hp, events);
    expect(findFighter(world, a0)!.xp).toBe(54 + 35 + 100);
  });

  it('a minion killed by a minion pays nobody', () => {
    const world = makeWorld();
    const [a0] = ids(world, 0) as [number];
    const m = createTamLoMinion(9200, 'melee', 'mid', 1, 0, 0, 0, 0);
    const killer = createTamLoMinion(9201, 'melee', 'mid', 0, 0, 1, 0, 0);
    world.minions.push(m, killer);
    place(world, a0, 2, 0);
    applyDamageToMinion(world, m, killer.id, m.hp, []);
    expect(findFighter(world, a0)!.xp).toBe(0);
  });

  it('hero kill XP: 120 + 25*victim level, killer 80% + share of 20% within 10m; 26a: assisters (any distance) split 50% on top', () => {
    const world = makeWorld();
    const [a0, a1, a2] = ids(world, 0) as [number, number, number];
    const [b0] = ids(world, 1) as [number];
    const victim = findFighter(world, b0)!;
    victim.level = 3;
    place(world, b0, 0, 0);
    place(world, a0, 4, 0);
    place(world, a1, 9, 0);
    place(world, a2, 30, 0); // damaged from 30m: still an assist (26a: no distance limit)
    for (const id of [a0, a1, a2]) recordTamLoAssist(world, findFighter(world, id)!, victim);
    victim.hp = 0;
    const events: SimEvent[] = [];
    finalizeFighterDeath(world, victim, a0, events);
    const death = events.find((e) => e.type === 'death' && e.actor === b0);
    expect(death && death.type === 'death' ? death.assists : null).toEqual([a1, a2]);
    const total = 120 + 25 * 3; // 195
    const assistXp = Math.floor((total * 0.5) / 2);
    expect(findFighter(world, a0)!.xp).toBe(Math.round(total * 0.8 + (total * 0.2) / 2));
    expect(findFighter(world, a1)!.xp).toBe(Math.round((total * 0.2) / 2) + assistXp);
    expect(findFighter(world, a2)!.xp).toBe(assistXp);
    expect(world.tamLo!.assistLog.filter((r) => r.victimId === b0)).toHaveLength(0);
  });

  it('a hero killed by a tower pays nobody', () => {
    const world = makeWorld();
    const [a0] = ids(world, 0) as [number];
    const [b0] = ids(world, 1) as [number];
    const victim = findFighter(world, b0)!;
    place(world, b0, 0, 0);
    place(world, a0, 3, 0);
    recordTamLoAssist(world, findFighter(world, a0)!, victim);
    const tower = world.structures.find((s) => s.structureKind === 'tower' && s.teamId === 0)!;
    victim.hp = 0;
    finalizeFighterDeath(world, victim, tower.id, []);
    expect(findFighter(world, a0)!.xp).toBe(0);
  });

  it('assist window is 10s', () => {
    const world = makeWorld();
    const [a0, a1] = ids(world, 0) as [number, number];
    const [b0] = ids(world, 1) as [number];
    const victim = findFighter(world, b0)!;
    place(world, b0, 0, 0);
    place(world, a0, 3, 0);
    place(world, a1, 3, 3);
    recordTamLoAssist(world, findFighter(world, a1)!, victim);
    for (let i = 0; i < 481; i += 1) step(world);
    place(world, b0, 0, 0);
    place(world, a0, 3, 0);
    place(world, a1, 3, 3);
    victim.hp = 0;
    const events: SimEvent[] = [];
    finalizeFighterDeath(world, victim, a0, events);
    const death = events.find((e) => e.type === 'death' && e.actor === b0);
    expect(death && death.type === 'death' ? death.assists : 'x').toBeUndefined();
    // a1 is within 10m, so it still shares the 20% even without an assist.
    expect(findFighter(world, a0)!.xp).toBe(Math.round(145 * 0.8 + 14.5));
    expect(findFighter(world, a1)!.xp).toBe(Math.round(14.5));
  });

  it('tower XP: 200 pool by the last-hit rule, nothing for a minion last hit or the Nexus', () => {
    const world = makeWorld();
    const [a0, a1, a2] = ids(world, 0) as [number, number, number];
    const tower = world.structures.find((s) => s.structureKind === 'tower' && s.teamId === 1)!;
    place(world, a0, tower.x - 5, tower.z);
    place(world, a1, tower.x - 8, tower.z);
    place(world, a2, tower.x - 40, tower.z);
    const events: SimEvent[] = [];
    awardTamLoStructureXp(world, tower, a0, events);
    expect(findFighter(world, a0)!.xp).toBe(160 + 20);
    expect(findFighter(world, a1)!.xp).toBe(20);
    expect(findFighter(world, a2)!.xp).toBe(0);
    const other = world.structures.find((s) => s.structureKind === 'tower' && s.teamId === 1 && s.id !== tower.id)!;
    awardTamLoStructureXp(world, other, 9999, events);
    expect(findFighter(world, a0)!.xp).toBe(180);
    const nexus = world.structures.find((s) => s.structureKind === 'nexus' && s.teamId === 1)!;
    awardTamLoStructureXp(world, nexus, a0, events);
    expect(findFighter(world, a0)!.xp).toBe(180);
  });

  it('damage +5%/level on the attacker and -1.5%/level armour on the victim (not vs tower shots)', () => {
    const world = makeWorld();
    const [a0] = ids(world, 0) as [number];
    const [b0] = ids(world, 1) as [number];
    const attacker = findFighter(world, a0)!;
    const victim = findFighter(world, b0)!;
    place(world, a0, 0, 0);
    place(world, b0, 1, 0);
    const mk = (skillId: string, attackerId: number, targetId: number, baseDamage: number) => ({
      id: world.nextHitId++,
      attackerId,
      targetId,
      skillId,
      hitIndex: 0,
      triggerTick: world.tick,
      baseDamage,
      multiplier: 1,
      bonus: 0,
      procs: [] as string[],
      noDodge: true,
    });
    const dmgOf = (events: SimEvent[]): number => {
      const h = events.find((e) => e.type === 'hit');
      return h && h.type === 'hit' ? h.dmg : -1;
    };

    // Attacker bonus vs a minion (no armour, no passives).
    const hitMinion = (lvl: number): number => {
      attacker.level = lvl;
      const m = createTamLoMinion(9200 + lvl, 'melee', 'mid', 1, 1, 0, 0, 0);
      m.hp = m.maxHp = 100000;
      world.minions.push(m);
      const ev: SimEvent[] = [];
      dealHitOutcome(world, mk('normal', a0, m.id, 100), ev);
      return dmgOf(ev);
    };
    expect(hitMinion(1)).toBe(100);
    expect(hitMinion(11)).toBe(150);
    expect(hitMinion(18)).toBe(185);
    attacker.level = 1;

    // Victim armour vs a minion attack (no tower-shot skill), cungThu has no defence passive.
    const hitVictim = (lvl: number, skill: string): number => {
      victim.level = lvl;
      victim.hp = victim.maxHp = 100000;
      victim.shield = 0;
      const ev: SimEvent[] = [];
      dealHitOutcome(world, mk(skill, 9999, b0, 100), ev);
      return dmgOf(ev);
    };
    expect(hitVictim(1, 'minionMelee')).toBe(100);
    expect(hitVictim(11, 'minionMelee')).toBe(85);
    expect(hitVictim(18, 'minionMelee')).toBe(75); // round(74.5)
    expect(hitVictim(18, 'towerShot')).toBe(100);
  });

  it('deterministic: clone mid-run, wire roundtrip and hash include level / xp / assist log', () => {
    const cmds = (t: number): Command[] => {
      if (t === 5) return [{ actor: 0, type: 'move', x: -20, z: -20 }];
      return [];
    };
    const w1 = makeWorld(77);
    const w2 = makeWorld(77);
    const h0 = hashWorld(w1);
    expect(hashWorld(w2)).toBe(h0);
    let restored: World | null = null;
    for (let t = 0; t < 240; t += 1) {
      if (t === 20) {
        for (const w of [w1, w2]) {
          grantTamLoXp(w, findFighter(w, 0)!, 700, []);
          recordTamLoAssist(w, findFighter(w, 0)!, findFighter(w, 3)!);
        }
        expect(hashWorld(w1)).not.toBe(h0);
      }
      step(w1, cmds(t));
      step(w2, cmds(t));
      if (restored) step(restored, cmds(t));
      if (t === 120) restored = restoreWorld(snapshotWorld(w1));
      if (t % 30 === 0) {
        expect(hashWorld(w1)).toBe(hashWorld(w2));
        if (restored) expect(hashWorld(restored)).toBe(hashWorld(w1));
      }
    }
    expect(findFighter(w1, 0)!.level).toBe(4);
    const roster: WireFighterInit[] = w1.fighters.map((f) => ({
      id: f.id,
      teamId: f.teamId,
      name: f.name,
      characterId: f.characterId,
      tier: f.tier,
      isBot: f.tier !== 'human',
    }));
    const wire = decompressSnapshot(
      compressSnapshot(snapshotWorld(w1), roster),
      decompressConfigOverrides(compressConfigOverrides(w1.config)),
      roster,
    );
    const w3 = restoreWorld(wire);
    expect(findFighter(w3, 0)!.level).toBe(4);
    expect(findFighter(w3, 0)!.xp).toBe(findFighter(w1, 0)!.xp);
    expect(hashWorld(w3)).toBe(hashWorld(w1));
  });
});
