import { describe, expect, it } from 'vitest';
import { compressSnapshot, decompressSnapshot, type WireFighterInit } from '../../net/protocol';
import {
  CHARACTERS,
  CHARACTERS_V2,
  TAM_LO_CUNG_THU_ATTACK_RANGE,
  TAM_LO_START_HP_BONUS,
  createConfig,
  createTamLoWorld,
  createTheLucChienWorld,
  createWorld,
  defaultMaxHpOf,
  effectiveRange,
  findFighter,
  getCharacter,
  getTamLoBushIndex,
  grantTamLoXp,
  hashWorld,
  isActorVisibleToTeam,
  isTamLoBodyClearAt,
  isTamLoSightClear,
  recomputeTamLoVision,
  restoreWorld,
  snapshotWorld,
  step,
  TAM_LO_BUSHES,
  TAM_LO_LEVEL_HP_FLAT,
  TAM_LO_REVEAL_TICKS,
  TAM_LO_STRUCTURES,
  tamLoLevelHpBonus,
  traceTamLoProjectile,
} from '../index';
import { LIEN_TIEN_SKILL, NORMAL_SKILL, THAN_CHUONG_SKILL, BACH_PHONG_F1_SKILL } from '../skills';
import { TAM_LO_ART_BUSHES, TAM_LO_CELL_TREE, TAM_LO_CELL_WATER, tamLoCellAt } from '../tamLo/mapGrid';
import { createTamLoMinion } from '../tamLo/tamLo';
import type { Command, SimEvent, World } from '../types';

function makeTamLoFightingWorld(seed = 1901, players?: { name: string; characterId: string; teamId: 0 | 1 }[]): World {
  const world = createTamLoWorld({
    seed,
    ...(players ? { players } : {}),
  });
  for (let i = 0; i < 400 && world.phase !== 'fighting'; i += 1) step(world);
  expect(world.phase).toBe('fighting');
  // Clear towers' interference unless specifically tested, move unused bots to own fountains.
  for (const f of world.fighters) {
    f.cooldowns = {};
    f.x = f.teamId === 0 ? -74 : 74;
    f.z = f.teamId === 0 ? -74 : 74;
  }
  return world;
}

describe('19a Tam Lộ hero HP, Cung thủ 8.25m range, wall LOS/projectile blocking, and near-tower bush removal', () => {
  it('1. adds +500 base HP and +15/level (on top of 6% initial base) only in Tam Lộ; keeps Lôi Đài and TLC unchanged', () => {
    // Example from spec: character baseMaxHp = 900 -> Lv1 = 1400, Lv18 = 1400 + 17*(54+15) = 2573.
    expect(TAM_LO_START_HP_BONUS).toBe(500);
    expect(TAM_LO_LEVEL_HP_FLAT).toBe(15);
    expect(tamLoLevelHpBonus(900, 1)).toBe(0);
    expect(tamLoLevelHpBonus(900, 18)).toBe(17 * (54 + 15));

    const tamLoWorld = createTamLoWorld({
      seed: 1902,
      players: [
        { name: 'DaiPhu', characterId: 'daiPhu', teamId: 0 }, // 23a: Tam Lộ base 1000 -> 1500
        { name: 'CungThu', characterId: 'cungThu', teamId: 1 }, // 23a: base 750 + 400 -> 1150
      ],
    });
    const daiPhu = findFighter(tamLoWorld, 0)!;
    expect(daiPhu.maxHp).toBe(1000 + 500);
    expect(daiPhu.hp).toBe(1500);
    expect(defaultMaxHpOf(tamLoWorld.config, 'daiPhu', daiPhu.tier)).toBe(1500);

    for (let i = 0; i < 400 && tamLoWorld.phase !== 'fighting'; i += 1) step(tamLoWorld);
    daiPhu.hp = 600;
    const events: SimEvent[] = [];
    grantTamLoXp(tamLoWorld, daiPhu, 1_000_000, events);
    expect(daiPhu.level).toBe(18);
    // 23a: level HP uses the Tam Lộ base 1000: 1500 + 17 * (60 + 15) = 2775.
    expect(daiPhu.maxHp).toBe(2775);
    expect(daiPhu.hp).toBe(600 + (2775 - 1500));

    // Snapshot / wire compression preserves +500 Tam Lộ default maxHp cleanly.
    const roster: WireFighterInit[] = tamLoWorld.fighters.map((f) => ({
      id: f.id,
      teamId: f.teamId,
      name: f.name,
      isBot: f.tier !== 'human',
      characterId: f.characterId,
      tier: f.tier,
    }));
    const cung = findFighter(tamLoWorld, 5)!;
    expect(cung.maxHp).toBe(CHARACTERS_V2.cungThu!.maxHp + 400);
    const wire = compressSnapshot(snapshotWorld(tamLoWorld), roster);
    const roundtrip = restoreWorld(decompressSnapshot(wire, tamLoWorld.config, roster));
    expect(hashWorld(roundtrip)).toBe(hashWorld(tamLoWorld));
    expect(findFighter(roundtrip, 0)!.maxHp).toBe(2775);
    expect(findFighter(roundtrip, 5)!.maxHp).toBe(1150);

    // Lôi Đài and Thế Lực Chiến remain unchanged.
    const loiDai = createWorld({ seed: 19030, fighters: [{ characterId: 'daiPhu' }, { characterId: 'cungThu' }] });
    expect(loiDai.fighters[0].maxHp).toBe(CHARACTERS.daiPhu!.maxHp);
    expect(loiDai.fighters[1].maxHp).toBe(CHARACTERS.cungThu!.maxHp);

    const tlc = createTheLucChienWorld({
      seed: 1903,
      players: [{ name: 'P0', characterId: 'daiPhu', teamId: 0 }],
    });
    const tlcP0 = tlc.fighters.find((f) => f.id === 0)!;
    expect(tlcP0.maxHp).toBe(CHARACTERS_V2.daiPhu!.maxHp);
  });

  it('2. overrides Cung thủ attackRange to 8.25m in Tam Lộ while preserving 11m in Lôi Đài and TLC', () => {
    expect(TAM_LO_CUNG_THU_ATTACK_RANGE).toBe(8.25);
    expect(getCharacter('cungThu', 'v1').attackRange).toBe(11);
    expect(getCharacter('cungThu', 'v2').attackRange).toBe(11);
    expect(getCharacter('cungThu', 'v1', 'loiDai').attackRange).toBe(11);
    expect(getCharacter('cungThu', 'v2', 'theLucChien').attackRange).toBe(11);
    expect(getCharacter('cungThu', 'v1', 'tamLo').attackRange).toBe(8.25);
    expect(getCharacter('cungThu', 'v2', 'tamLo').attackRange).toBe(8.25);

    expect(effectiveRange({ characterId: 'cungThu' }, NORMAL_SKILL, 'v2', 'tamLo')).toBe(8.25);
    expect(effectiveRange({ characterId: 'cungThu' }, LIEN_TIEN_SKILL, 'v2', 'tamLo')).toBe(8.25);
    expect(effectiveRange({ characterId: 'cungThu' }, NORMAL_SKILL, 'v2', 'loiDai')).toBe(11);

    // At 9.5m distance in Tam Lộ, Cung thủ must walk into 8.25m before firing; in Lôi Đài shoots immediately.
    const tamLo = makeTamLoFightingWorld(1904, [
      { name: 'Cung0', characterId: 'cungThu', teamId: 0 },
      { name: 'Dummy', characterId: 'thietThuong', teamId: 1 },
    ]);
    const cungT = findFighter(tamLo, 0)!;
    const dummyT = findFighter(tamLo, 5)!;
    // Open river/mid lane spot along mid: (0,0) -> (6.71, 6.71) is 9.49m clear.
    cungT.x = -2;
    cungT.z = -2;
    dummyT.x = 4.7;
    dummyT.z = 4.7;
    expect(Math.hypot(dummyT.x - cungT.x, dummyT.z - cungT.z)).toBeGreaterThan(8.25);
    expect(Math.hypot(dummyT.x - cungT.x, dummyT.z - cungT.z)).toBeLessThan(11);
    expect(isTamLoSightClear(cungT.x, cungT.z, dummyT.x, dummyT.z)).toBe(true);
    recomputeTamLoVision(tamLo);
    step(tamLo, [{ actor: cungT.id, type: 'target', targetId: dummyT.id }]);
    expect(cungT.state).toBe('chase');
    expect(cungT.cast).toBeNull();

    // Step until cast starts and check distance shrunk into 8.25m.
    for (let t = 0; t < 60 && cungT.cast === null; t += 1) step(tamLo);
    expect(cungT.cast).not.toBeNull();
    expect(Math.hypot(dummyT.x - cungT.x, dummyT.z - cungT.z)).toBeLessThanOrEqual(8.25 + 1e-6);

    const loiDai = createWorld({
      seed: 19040,
      config: createConfig({ mode: 'loiDai', balance: 'v2' }),
      fighters: [
        { characterId: 'cungThu', x: -4.75, z: 0 },
        { characterId: 'thietThuong', x: 4.75, z: 0 },
      ],
    });
    for (let i = 0; i < 200 && loiDai.phase !== 'fighting'; i += 1) step(loiDai);
    step(loiDai, [{ actor: 0, type: 'target', targetId: 1 }]);
    expect(loiDai.fighters[0].cast).not.toBeNull();
  });

  it('3a. prevents Cung thủ / Đại phu / Bách Phong from shooting across forest strip even within 8.25m, forcing detour walk until LOS clears', () => {
    const world = makeTamLoFightingWorld(1905, [
      { name: 'Cung0', characterId: 'cungThu', teamId: 0 },
      { name: 'Dai1', characterId: 'daiPhu', teamId: 0 },
      { name: 'Target', characterId: 'thietThuong', teamId: 1 },
    ]);
    const cung = findFighter(world, 0)!;
    const target = findFighter(world, 5)!;
    // (-33, -22) and (-33, -15) are 7.0m apart across the forest at z = -18.5.
    cung.x = -33;
    cung.z = -22;
    target.x = -33;
    target.z = -15;
    target.hp = 5000;
    target.maxHp = 5000;
    expect(tamLoCellAt(-33, -18.5)).toBe(TAM_LO_CELL_TREE);
    expect(isTamLoBodyClearAt(cung.x, cung.z)).toBe(true);
    expect(isTamLoBodyClearAt(target.x, target.z)).toBe(true);
    expect(isTamLoSightClear(cung.x, cung.z, target.x, target.z)).toBe(false);
    expect(Math.hypot(target.x - cung.x, target.z - cung.z)).toBeLessThan(8.25);

    recomputeTamLoVision(world);
    const evs: SimEvent[] = [];
    evs.push(...step(world, [
      { actor: cung.id, type: 'target', targetId: target.id },
      { actor: cung.id, type: 'skill', skillId: 'lienTien' },
    ]));
    expect(cung.cast).toBeNull();
    expect(cung.state).toBe('chase');
    expect(evs.some((e) => e.type === 'castStart' && e.actor === cung.id)).toBe(false);

    // Cung thủ walks around the forest until LOS clears, then fires and damages target.
    let castStartedTick = -1;
    let landedHit = false;
    for (let t = 0; t < 240; t += 1) {
      const tickEv = step(world);
      if (castStartedTick < 0 && tickEv.some((e) => e.type === 'castStart' && e.actor === cung.id)) {
        castStartedTick = world.tick;
        expect(isTamLoSightClear(cung.x, cung.z, target.x, target.z)).toBe(true);
      }
      if (tickEv.some((e) => e.type === 'hit' && e.actor === cung.id && e.targetId === target.id && !e.evaded)) {
        landedHit = true;
        break;
      }
    }
    expect(castStartedTick).toBeGreaterThan(0);
    expect(landedHit).toBe(true);
    expect(target.hp).toBeLessThan(5000);

    // Beam heroes (Đại phu Thần Chưởng, Bách Phong F1) also do not cast across walls at <= 6m.
    for (const [charId, skillId] of [['daiPhu', THAN_CHUONG_SKILL.id], ['bachPhong', BACH_PHONG_F1_SKILL.id]] as const) {
      const w2 = makeTamLoFightingWorld(1906, [
        { name: 'Caster', characterId: charId, teamId: 0 },
        { name: 'Target', characterId: 'thietThuong', teamId: 1 },
      ]);
      const caster = findFighter(w2, 0)!;
      const foe = findFighter(w2, 5)!;
      // 4.5m across wall at z = -18.5
      caster.x = -33;
      caster.z = -21;
      foe.x = -33;
      foe.z = -16.5;
      expect(isTamLoSightClear(caster.x, caster.z, foe.x, foe.z)).toBe(false);
      recomputeTamLoVision(w2);
      step(w2, [
        { actor: caster.id, type: 'target', targetId: foe.id },
        { actor: caster.id, type: 'skill', skillId },
      ]);
      expect(caster.cast).toBeNull();
      expect(caster.state).toBe('chase');
    }
  });

  it('3b. destroys in-flight arrows/projectiles when target steps behind a wall (0 damage) & stops traceTamLoProjectile at wall', () => {
    const ray = traceTamLoProjectile(-33, -22, -33, -15);
    expect(ray.hitWall).toBe(true);
    expect(ray.z).toBeLessThan(-18.5);
    expect(tamLoCellAt(ray.x, ray.z)).not.toBe(TAM_LO_CELL_TREE);

    // Setup clear LOS at cast & commit, then step target behind forest wall while arrows are in world.pendingHits.
    const runArrowBehindWall = (cloneMidFlight: boolean): { hpAfter: number; hitsRemaining: number; hashAfterClone?: number } => {
      const world = makeTamLoFightingWorld(1907, [
        { name: 'Cung0', characterId: 'cungThu', teamId: 0 },
        { name: 'Runner', characterId: 'thietThuong', teamId: 1 },
      ]);
      world.structures.find((s) => s.id === 202)!.attackCooldown = 9999; // isolate from Team 0 mid outer tower
      const cung = findFighter(world, 0)!;
      const runner = findFighter(world, 5)!;
      cung.x = -33;
      cung.z = -22;
      runner.x = -29; // east along open corridor z = -22 (4m away, clear LOS)
      runner.z = -22;
      runner.hp = 3000;
      runner.maxHp = 3000;
      expect(isTamLoBodyClearAt(runner.x, runner.z)).toBe(true);
      expect(isTamLoSightClear(cung.x, cung.z, runner.x, runner.z)).toBe(true);
      recomputeTamLoVision(world);

      step(world, [
        { actor: cung.id, type: 'target', targetId: runner.id, autoAttack: false },
        { actor: cung.id, type: 'skill', skillId: 'lienTien' },
      ]);
      for (let t = 0; t < 45 && world.pendingHits.length === 0; t += 1) step(world);
      expect(world.pendingHits.length).toBeGreaterThan(0);
      expect(world.pendingHits.every((h) => h.projX !== undefined && h.projZ !== undefined)).toBe(true);

      // Step runner behind the z = -18.5 forest strip while arrows are in flight!
      runner.x = -33;
      runner.z = -15;
      expect(isTamLoSightClear(cung.x, cung.z, runner.x, runner.z)).toBe(false);

      // Verify wire + snapshot + hash work cleanly with in-flight projectile coords.
      const roster: WireFighterInit[] = world.fighters.map((f) => ({
        id: f.id, teamId: f.teamId, name: f.name, isBot: f.tier !== 'human', characterId: f.characterId, tier: f.tier,
      }));
      let sim = world;
      if (cloneMidFlight) {
        const snap = snapshotWorld(sim);
        const wire = compressSnapshot(snap, roster);
        sim = restoreWorld(decompressSnapshot(wire, sim.config, roster));
        expect(hashWorld(sim)).toBe(hashWorld(world));
      }

      const lateEvents: SimEvent[] = [];
      for (let t = 0; t < 60; t += 1) {
        lateEvents.push(...step(sim));
      }
      expect(lateEvents.some((e) => e.type === 'hit' && e.actor === cung.id)).toBe(false);
      return {
        hpAfter: findFighter(sim, 5)!.hp,
        hitsRemaining: sim.pendingHits.length,
        ...(cloneMidFlight ? { hashAfterClone: hashWorld(sim) } : {}),
      };
    };

    const direct = runArrowBehindWall(false);
    const viaWire = runArrowBehindWall(true);
    expect(direct.hpAfter).toBe(3000);
    expect(direct.hitsRemaining).toBe(0);
    expect(viaWire.hpAfter).toBe(3000);
    expect(viaWire.hitsRemaining).toBe(0);

    // Normal attack windup: stepping behind the wall before commitTick (24) also deals 0 damage.
    const wNorm = makeTamLoFightingWorld(1911, [
      { name: 'Cung0', characterId: 'cungThu', teamId: 0 },
      { name: 'Runner', characterId: 'thietThuong', teamId: 1 },
    ]);
    wNorm.structures.find((s) => s.id === 202)!.attackCooldown = 9999;
    const cungN = findFighter(wNorm, 0)!;
    const runnerN = findFighter(wNorm, 5)!;
    cungN.x = -33;
    cungN.z = -22;
    runnerN.x = -29;
    runnerN.z = -22;
    runnerN.hp = 3000;
    runnerN.maxHp = 3000;
    recomputeTamLoVision(wNorm);
    step(wNorm, [{ actor: cungN.id, type: 'target', targetId: runnerN.id }]);
    for (let t = 0; t < 10; t += 1) step(wNorm);
    expect(cungN.cast?.skillId).toBe('normal');
    runnerN.x = -33;
    runnerN.z = -15;
    for (let t = 0; t < 30; t += 1) step(wNorm);
    expect(runnerN.hp).toBe(3000);

    // Beam skill (Đại phu Thần Chưởng) stops at wall with 0 damage if target steps behind wall before commitTick (36).
    const wBeam = makeTamLoFightingWorld(1912, [
      { name: 'Dai0', characterId: 'daiPhu', teamId: 0 },
      { name: 'Runner', characterId: 'thietThuong', teamId: 1 },
    ]);
    wBeam.structures.find((s) => s.id === 202)!.attackCooldown = 9999;
    const daiB = findFighter(wBeam, 0)!;
    const runnerB = findFighter(wBeam, 5)!;
    daiB.x = -33;
    daiB.z = -22;
    runnerB.x = -29;
    runnerB.z = -22;
    runnerB.hp = 3000;
    runnerB.maxHp = 3000;
    recomputeTamLoVision(wBeam);
    step(wBeam, [{ actor: daiB.id, type: 'target', targetId: runnerB.id, autoAttack: false }, { actor: daiB.id, type: 'skill', skillId: THAN_CHUONG_SKILL.id }]);
    for (let t = 0; t < 15; t += 1) step(wBeam);
    expect(daiB.cast?.skillId).toBe(THAN_CHUONG_SKILL.id);
    runnerB.x = -33;
    runnerB.z = -15;
    for (let t = 0; t < 30; t += 1) step(wBeam);
    expect(runnerB.hp).toBe(3000);

    // Also test Determinism across two fresh worlds executing the exact same inputs.
    const wA = makeTamLoFightingWorld(1908, [
      { name: 'Cung0', characterId: 'cungThu', teamId: 0 },
      { name: 'Runner', characterId: 'thietThuong', teamId: 1 },
    ]);
    const wB = restoreWorld(snapshotWorld(wA));
    for (const w of [wA, wB]) {
      findFighter(w, 0)!.x = -33;
      findFighter(w, 0)!.z = -22;
      findFighter(w, 5)!.x = -29;
      findFighter(w, 5)!.z = -22;
      recomputeTamLoVision(w);
    }
    const cmds: Command[] = [
      { actor: 0, type: 'target', targetId: 5, autoAttack: false },
      { actor: 0, type: 'skill', skillId: 'lienTien' },
    ];
    step(wA, cmds);
    step(wB, cmds);
    for (let t = 0; t < 50; t += 1) {
      step(wA);
      step(wB);
    }
    expect(hashWorld(wA)).toBe(hashWorld(wB));
  });

  it('3c. allows ranged shots on same side of a bush, inside the same bush, across shallow water, and leaves melee + towers unchanged', () => {
    const world = makeTamLoFightingWorld(1909, [
      { name: 'Cung0', characterId: 'cungThu', teamId: 0 },
      { name: 'Target', characterId: 'thietThuong', teamId: 1 },
    ]);
    const cung = findFighter(world, 0)!;
    const foe = findFighter(world, 5)!;
    foe.hp = 5000;
    foe.maxHp = 5000;

    // Both on same open side of bush 0 (48.5, -56.6) & (48.5, -59.5)
    cung.x = 48.5;
    cung.z = -56.6;
    foe.x = 48.5;
    foe.z = -59.5;
    recomputeTamLoVision(world);
    step(world, [{ actor: cung.id, type: 'target', targetId: foe.id }]);
    for (let t = 0; t < 40; t += 1) step(world);
    expect(foe.hp).toBeLessThan(5000);

    // Reset and put both inside bush 0 (cell class 4 = BUSH does NOT block)
    const hpAfterSide = foe.hp;
    cung.cast = null;
    cung.state = 'idle';
    cung.cooldowns = {};
    cung.x = 43;
    cung.z = -56.6;
    foe.x = 45.5;
    foe.z = -56.6;
    recomputeTamLoVision(world);
    step(world, [{ actor: cung.id, type: 'skill', skillId: 'lienTien' }]);
    for (let t = 0; t < 70; t += 1) step(world);
    expect(foe.hp).toBeLessThan(hpAfterSide);

    // Across shallow water (cell 5) also shoots normally
    expect(tamLoCellAt(-18, 18)).toBe(TAM_LO_CELL_WATER);
    expect(isTamLoSightClear(-20.5, 15.5, -15.5, 20.5)).toBe(true);
    const hpAfterBush = foe.hp;
    cung.cast = null;
    cung.state = 'idle';
    cung.cooldowns = {};
    cung.x = -20.5;
    cung.z = 15.5;
    foe.x = -15.5;
    foe.z = 20.5;
    recomputeTamLoVision(world);
    step(world, [{ actor: cung.id, type: 'target', targetId: foe.id }]);
    for (let t = 0; t < 45; t += 1) step(world);
    expect(foe.hp).toBeLessThan(hpAfterBush);

    // Ranged minion in Tam Lộ also respects wall LOS (does not shoot across z = -18.5 forest)
    const mWorld = makeTamLoFightingWorld(1910);
    const rm = createTamLoMinion(9800, 'ranged', 'mid', 0, -33, -21, 0, 0);
    const heroB = findFighter(mWorld, 5)!;
    const tower202 = mWorld.structures.find((s) => s.id === 202)!;
    tower202.attackCooldown = 999; // isolate minion check from tower 202
    heroB.x = -33;
    heroB.z = -17;
    heroB.hp = 5000;
    heroB.maxHp = 5000;
    mWorld.minions.push(rm);
    rm.targetId = heroB.id;
    recomputeTamLoVision(mWorld);
    const minionEvents = step(mWorld);
    expect(minionEvents.some((e) => e.type === 'hit' && e.actor === rm.id)).toBe(false);
    expect(heroB.hp).toBe(5000);

    // Towers are unchanged (tower 202 still shoots within range regardless of jungle tree line)
    tower202.attackCooldown = 0;
    const towerEvents = step(mWorld);
    expect(towerEvents.some((e) => e.type === 'hit' && e.actor === tower202.id && e.targetId === heroB.id)).toBe(true);
    expect(heroB.hp).toBeLessThan(5000);
  });

  it('4. removes <12m tower-adjacent bushes into TREE walls and keeps symmetric non-tower bushes', () => {
    expect(TAM_LO_BUSHES).toHaveLength(12);
    expect(TAM_LO_ART_BUSHES).toHaveLength(12);

    // Former near-tower bush centers (group 2: [-31,-18.5], [-35.5,-18.5] & mirrors) are now TREE walls (class 3).
    for (const [x, z] of [[-31, -18.5], [-35.5, -18.5], [31, 18.5], [35.5, 18.5]] as const) {
      expect(tamLoCellAt(x, z)).toBe(TAM_LO_CELL_TREE);
    }

    // Every remaining bush circle has distance >= 12m from every tower of either team (unless blocked by >= 1.5m wall).
    const towers = TAM_LO_STRUCTURES.filter((s) => s.structureKind === 'tower');
    for (const b of TAM_LO_BUSHES) {
      for (const c of b.circles) {
        for (const tw of towers) {
          const dist = Math.hypot(c.x - tw.x, c.z - tw.z);
          if (dist < 12) {
            expect(isTamLoSightClear(tw.x, tw.z, c.x, c.z)).toBe(false);
          } else {
            expect(dist).toBeGreaterThanOrEqual(12);
          }
        }
      }
    }
  });

  it('5. reveals bush attacker to victim team immediately on attack start and for 1.5s real, preserves reveal timer in clone/hash/wire, and re-stealths on expiry', () => {
    const world = makeTamLoFightingWorld(1915, [
      { name: 'Cung0', characterId: 'cungThu', teamId: 0 },
      { name: 'Victim1', characterId: 'thietThuong', teamId: 1 },
    ]);
    const bushCenter = TAM_LO_BUSHES[0]!.circles[0]!; // (44, -56.6)
    const heroA = findFighter(world, 0)!;
    const heroB = findFighter(world, 5)!;
    heroA.x = bushCenter.x;
    heroA.z = bushCenter.z;
    heroB.x = bushCenter.x + 6.0; // outside bush, within 8.25m & clear LOS
    heroB.z = bushCenter.z;
    heroB.hp = 5000;
    heroB.maxHp = 5000;
    expect(getTamLoBushIndex(heroA.x, heroA.z)).toBe(0);
    expect(getTamLoBushIndex(heroB.x, heroB.z)).toBe(-1);
    expect(isTamLoSightClear(heroA.x, heroA.z, heroB.x, heroB.z)).toBe(true);
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, heroA, 1)).toBe(false);
    expect(isActorVisibleToTeam(world, heroB, 0)).toBe(true);

    // 21b: ANY skill from a bush (F5 Kinh Công self buff included) reveals heroA to a team with a unit within 12m.
    step(world, [{ actor: heroA.id, type: 'skill', skillId: 'kinhCong' }]);
    expect(isActorVisibleToTeam(world, heroA, 1)).toBe(true);
    expect(heroA.revealTicks[1]).toBe(TAM_LO_REVEAL_TICKS - 1);

    // Single normal attack from bush reveals heroA to Team 1 IMMEDIATELY on that tick.
    const castEv = step(world, [
      { actor: heroA.id, type: 'target', targetId: heroB.id, autoAttack: false },
      { actor: heroA.id, type: 'skill', skillId: 'normal' },
    ]);
    expect(castEv.some((e) => e.type === 'castStart' && e.actor === heroA.id && e.skillId === 'normal')).toBe(true);
    expect(isActorVisibleToTeam(world, heroA, 1)).toBe(true);
    expect(heroA.revealTicks[1]).toBe(TAM_LO_REVEAL_TICKS - 1);

    // Verify clone, hashWorld, and wire codec roundtrip revealTicks while revealed.
    const roster: WireFighterInit[] = world.fighters.map((f) => ({
      id: f.id,
      teamId: f.teamId,
      name: f.name,
      isBot: f.tier !== 'human',
      characterId: f.characterId,
      tier: f.tier,
    }));
    const cloned = restoreWorld(snapshotWorld(world));
    const wire = compressSnapshot(snapshotWorld(world), roster);
    const wireRestored = restoreWorld(decompressSnapshot(wire, world.config, roster));
    expect(hashWorld(cloned)).toBe(hashWorld(world));
    expect(hashWorld(wireRestored)).toBe(hashWorld(world));
    expect(findFighter(wireRestored, 0)!.revealTicks[1]).toBe(TAM_LO_REVEAL_TICKS - 1);

    // Step until the normal hit lands (tick 24), and keep stepping cloned/wire in lockstep.
    let sawHit = false;
    for (let t = 0; t < 30 && !sawHit; t += 1) {
      const evs = step(world);
      step(wireRestored);
      if (evs.some((e) => e.type === 'hit' && e.actor === heroA.id && e.targetId === heroB.id)) {
        sawHit = true;
      }
    }
    expect(sawHit).toBe(true);
    expect(isActorVisibleToTeam(world, heroA, 1)).toBe(true);
    expect(hashWorld(wireRestored)).toBe(hashWorld(world));

    // Remains visible for the remaining 1.5s reveal duration, then immediately hides on expiry while still in bush.
    const rem = heroA.revealTicks[1];
    expect(rem).toBe(TAM_LO_REVEAL_TICKS - 1);
    for (let t = 0; t < rem - 1; t += 1) {
      step(world);
      step(wireRestored);
      expect(isActorVisibleToTeam(world, heroA, 1)).toBe(true);
    }
    expect(heroA.revealTicks[1]).toBe(1);
    step(world);
    step(wireRestored);
    expect(heroA.revealTicks[1]).toBe(0);
    expect(isActorVisibleToTeam(world, heroA, 1)).toBe(false);
    expect(isActorVisibleToTeam(wireRestored, findFighter(wireRestored, 0)!, 1)).toBe(false);
    expect(hashWorld(wireRestored)).toBe(hashWorld(world));

    // Damaging skill (lienTien) that gets canceled/wall-blocked before hitting STILL reveals from cast tick for 1.5s!
    heroA.cooldowns = {};
    heroA.state = 'idle';
    heroA.cast = null;
    heroA.targetId = null;
    step(world, [
      { actor: heroA.id, type: 'target', targetId: heroB.id, autoAttack: false },
      { actor: heroA.id, type: 'skill', skillId: 'lienTien' },
    ]);
    expect(isActorVisibleToTeam(world, heroA, 1)).toBe(true);
    // Cancel cast immediately by ordering move in-place so no commit/hit ever happens.
    step(world, [{ actor: heroA.id, type: 'move', x: heroA.x, z: heroA.z }]);
    expect(heroA.cast).toBeNull();
    const remSkill = heroA.revealTicks[1];
    expect(remSkill).toBeGreaterThan(0);
    for (let t = 0; t < remSkill - 1; t += 1) {
      step(world);
      expect(isActorVisibleToTeam(world, heroA, 1)).toBe(true);
    }
    step(world);
    expect(isActorVisibleToTeam(world, heroA, 1)).toBe(false);

    // Attacking an enemy minion outside bush from inside bush also reveals heroA to minion's team.
    heroB.x = 74;
    heroB.z = 74;
    const foeMinion = createTamLoMinion(9850, 'melee', 'bot', 1, bushCenter.x + 6.0, bushCenter.z, 0, 0);
    world.minions.push(foeMinion);
    heroA.cooldowns = {};
    recomputeTamLoVision(world);
    expect(isActorVisibleToTeam(world, heroA, 1)).toBe(false);
    step(world, [{ actor: heroA.id, type: 'target', targetId: foeMinion.id, autoAttack: false }, { actor: heroA.id, type: 'skill', skillId: 'normal' }]);
    expect(isActorVisibleToTeam(world, heroA, 1)).toBe(true);
  });
});
