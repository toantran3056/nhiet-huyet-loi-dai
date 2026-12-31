import { describe, expect, it } from 'vitest';
import { buildTamLoRoster, createTamLoWorld, findFighter, hashWorld, recomputeTamLoVision, step } from '../../sim';
import { setForcedProcs } from '../../sim/procs';
import { LIEN_TIEN_SKILL, SUY_NHUOC_SKILL } from '../../sim/skills';
import { JUNGLE_KIND_ORDER } from '../../sim/tamLo/jungle';
import { TAM_LO_NEXUS_RADIUS, TAM_LO_TICKS_PER_REAL_SEC, TAM_LO_TOWER_RANGE } from '../../sim/tamLo/mapConfig';
import { isTamLoBodyClearAt } from '../../sim/tamLo/nav';
import { createTamLoMinion } from '../../sim/tamLo/tamLo';
import { getTamLoBushIndex } from '../../sim/tamLo/vision';
import { TAM_LO_WARD_HP, TAM_LO_WARD_KILL_GOLD, isTamLoWardGroundOk, tamLoWardTargetId } from '../../sim/tamLo/wards';
import type { Command, SimEvent, World } from '../../sim/types';
import {
  MONSTER_PORTRAIT_PATHS,
  monsterPortraitKey,
  resolveTargetPortraitUrl,
} from '../../render/portraits/objectPortraitKeys';

function makeWorld(seed: number, chars: Readonly<Record<number, string>>): World {
  const roster = buildTamLoRoster([], seed).map((slot) => (chars[slot.id] ? { ...slot, characterId: chars[slot.id]! } : slot));
  const world = createTamLoWorld({ seed, roster });
  world.phase = 'fighting';
  world.phaseTicksLeft = 0;
  world.tick = 4000;
  world.tamLo!.elapsedTicks = 4000;
  world.minions.length = 0;
  for (const c of world.tamLo!.camps) c.respawnTicks = 1e9;
  const keep = new Set(Object.keys(chars).map(Number));
  for (const f of world.fighters) {
    f.cooldowns = {};
    if (!keep.has(f.id)) {
      f.hp = 0;
      f.state = 'dead';
      f.respawnTicks = 1e9;
    }
  }
  return world;
}

function clearNear(x0: number, z0: number): { x: number; z: number } {
  for (let r = 0; r <= 20; r += 0.5) {
    for (let dx = -r; dx <= r; dx += 0.5) {
      for (let dz = -r; dz <= r; dz += 0.5) {
        const x = Math.round((x0 + dx) * 10) / 10;
        const z = Math.round((z0 + dz) * 10) / 10;
        if (getTamLoBushIndex(x, z) < 0 && isTamLoWardGroundOk(x, z) && isTamLoBodyClearAt(x, z)) {
          return { x, z };
        }
      }
    }
  }
  return { x: x0, z: z0 };
}

function place(f: { x: number; z: number }, x: number, z: number): void {
  f.x = x;
  f.z = z;
}

function plantEnemyWard(world: World, redId: number, x: number, z: number): number {
  const red = findFighter(world, redId)!;
  const rx = red.x;
  const rz = red.z;
  place(red, x + 0.6, z);
  red.inv.wards = 1;
  step(world, [{ actor: red.id, type: 'placeWard', x, z }]);
  place(red, rx, rz);
  recomputeTamLoVision(world);
  const w = world.tamLo!.wards[world.tamLo!.wards.length - 1]!;
  return tamLoWardTargetId(w);
}

describe('Task 33a: Cung thủ Liên Tiễn timing', () => {
  it('ends at tick 94 (~0.21s real after tick 84 return-to-origin at 0.8 speed), keeping hits unchanged', () => {
    expect(LIEN_TIEN_SKILL.duration).toBe(94);
    expect(LIEN_TIEN_SKILL.commitTick).toBe(30);
    expect(LIEN_TIEN_SKILL.hits.map((h) => h.tick)).toEqual([36, 48, 60]);
    expect(LIEN_TIEN_SKILL.hits.map((h) => h.damage)).toEqual([90, 90, 120]);
    const extraTicksAfterReturn = LIEN_TIEN_SKILL.duration - 84;
    expect(extraTicksAfterReturn / TAM_LO_TICKS_PER_REAL_SEC).toBeCloseTo(0.208, 2);
  });
});

describe('Task 33a: Skills hitting visible enemy wards', () => {
  it('lock-on damaging skills hit a ward for 1 HP each, emit hit + wardHit events, and kill at 3 hits', () => {
    const world = makeWorld(3301, { 0: 'thietThuong', 5: 'kiemKhach' });
    const blue = findFighter(world, 0)!;
    const red = findFighter(world, 5)!;
    place(red, 74, 74);
    const wp = clearNear(0, 0);
    const wardTid = plantEnemyWard(world, red.id, wp.x, wp.z);
    place(blue, wp.x - 2.0, wp.z);
    recomputeTamLoVision(world);

    const gold0 = blue.inv.gold;
    const hitEvents: SimEvent[] = [];
    const wardHits: SimEvent[] = [];
    let wardKill = false;

    for (let cast = 0; cast < TAM_LO_WARD_HP; cast += 1) {
      step(world, [
        { actor: blue.id, type: 'target', targetId: wardTid, autoAttack: false },
        { actor: blue.id, type: 'skill', skillId: 'phongLoi' },
      ]);
      for (let i = 0; i < 90; i += 1) {
        for (const e of step(world)) {
          if (e.type === 'hit' && e.targetId === wardTid && e.skillId === 'phongLoi') hitEvents.push(e);
          if (e.type === 'proc' && e.procId === 'wardHit') wardHits.push(e);
          if (e.type === 'proc' && e.procId === 'wardKill') wardKill = true;
        }
      }
    }

    expect(hitEvents.length).toBe(3);
    expect(wardHits.length).toBe(3);
    expect(wardKill).toBe(true);
    expect(world.tamLo!.wards.length).toBe(0);
    expect(blue.inv.gold - gold0).toBeGreaterThanOrEqual(TAM_LO_WARD_KILL_GOLD);
  });

  it('queued skill targeting a locked ward executes once cooldown finishes', () => {
    const world = makeWorld(3302, { 0: 'thietThuong', 5: 'kiemKhach' });
    const blue = findFighter(world, 0)!;
    const red = findFighter(world, 5)!;
    place(red, 74, 74);
    const wp = clearNear(0, 0);
    const wardTid = plantEnemyWard(world, red.id, wp.x, wp.z);
    place(blue, wp.x - 2.0, wp.z);
    recomputeTamLoVision(world);
    blue.cooldowns.phongLoi = 5;

    const cmds: Command[] = [
      { actor: blue.id, type: 'target', targetId: wardTid, autoAttack: false },
      { actor: blue.id, type: 'skill', skillId: 'phongLoi' },
    ];
    step(world, cmds);
    let wardHitCount = 0;
    for (let i = 0; i < 60; i += 1) {
      for (const e of step(world)) {
        if (e.type === 'proc' && e.procId === 'wardHit') wardHitCount += 1;
      }
    }
    expect(wardHitCount).toBe(1);
    expect(world.tamLo!.wards[0]!.hp).toBe(TAM_LO_WARD_HP - 1);
  });

  it('self-AoE skills (baoDoc, suyNhuoc) hit visible enemy wards and ignore unseen or allied wards', () => {
    const world = makeWorld(3303, { 0: 'ninja', 1: 'daiPhu', 5: 'kiemKhach' });
    const ninja = findFighter(world, 0)!;
    const daiPhu = findFighter(world, 1)!;
    const red = findFighter(world, 5)!;
    place(red, 74, 74);

    // Find a clear spot for visible enemy ward and a bush spot far enough from vision for unseen ward.
    const wp = clearNear(0, 0);
    const visibleWardTid = plantEnemyWard(world, red.id, wp.x, wp.z);

    let bushPt: { x: number; z: number } | null = null;
    for (let x = -50; x <= 50 && !bushPt; x += 1) {
      for (let z = -50; z <= 50 && !bushPt; z += 1) {
        if (getTamLoBushIndex(x, z) >= 0 && isTamLoWardGroundOk(x, z) && Math.hypot(x - wp.x, z - wp.z) > 12) {
          bushPt = { x, z };
        }
      }
    }
    expect(bushPt).not.toBeNull();
    const hiddenWardTid = plantEnemyWard(world, red.id, bushPt!.x, bushPt!.z);

    // Place an allied ward beside the visible enemy ward (must NOT be hit by own team's AoE).
    place(ninja, wp.x + 1.0, wp.z);
    ninja.inv.wards = 1;
    step(world, [{ actor: ninja.id, type: 'placeWard', x: wp.x + 1.0, z: wp.z }]);
    const allyWardTid = tamLoWardTargetId(world.tamLo!.wards[world.tamLo!.wards.length - 1]!);

    // Bạo Độc requires an enemy target in melee range (not marked selfAoE); place red beside ninja to cast.
    place(red, wp.x + 1.0, wp.z - 0.5);
    place(ninja, wp.x + 0.8, wp.z + 0.2);
    place(daiPhu, wp.x - 3.0, wp.z);
    recomputeTamLoVision(world);

    // Cast baoDoc -> hits visible enemy ward (1 HP), NOT ally ward.
    ninja.docTan = 2;
    let evs = step(world, [{ actor: ninja.id, type: 'skill', skillId: 'baoDoc' }]);
    expect(evs.some((e) => e.type === 'hit' && e.targetId === visibleWardTid && e.skillId === 'baoDoc')).toBe(true);
    expect(evs.some((e) => e.type === 'hit' && e.targetId === allyWardTid)).toBe(false);
    expect(world.tamLo!.wards.find((w) => tamLoWardTargetId(w) === visibleWardTid)!.hp).toBe(2);
    expect(world.tamLo!.wards.find((w) => tamLoWardTargetId(w) === allyWardTid)!.hp).toBe(3);

    // Reset baoDoc cooldown; place ninja + red outside the hidden bush ward (ward within 2.8m AoE radius but unseen!).
    ninja.cooldowns = {};
    ninja.cast = null;
    ninja.state = 'idle';
    let outsidePt: { x: number; z: number } | null = null;
    for (let dx = -2.6; dx <= 2.6 && !outsidePt; dx += 0.2) {
      for (let dz = -2.6; dz <= 2.6 && !outsidePt; dz += 0.2) {
        const x = Math.round((bushPt!.x + dx) * 10) / 10;
        const z = Math.round((bushPt!.z + dz) * 10) / 10;
        if (Math.hypot(x - bushPt!.x, z - bushPt!.z) <= 2.6 && getTamLoBushIndex(x, z) < 0 && isTamLoBodyClearAt(x, z)) {
          outsidePt = { x, z };
        }
      }
    }
    expect(outsidePt).not.toBeNull();
    place(ninja, outsidePt!.x, outsidePt!.z);
    place(red, outsidePt!.x + 0.5, outsidePt!.z);
    recomputeTamLoVision(world);
    expect(getTamLoBushIndex(ninja.x, ninja.z)).toBe(-1);
    evs = step(world, [{ actor: ninja.id, type: 'skill', skillId: 'baoDoc' }]);
    expect(evs.some((e) => e.type === 'hit' && e.targetId === hiddenWardTid)).toBe(false);
    expect(world.tamLo!.wards.find((w) => tamLoWardTargetId(w) === hiddenWardTid)!.hp).toBe(3);

    // Cast suyNhuoc from 4m away (within Tam Lộ 7m suyNhuoc radius) -> hits visible enemy ward for 1 HP.
    const allEvs: SimEvent[] = [];
    step(world, [{ actor: daiPhu.id, type: 'skill', skillId: 'suyNhuoc' }]);
    for (let i = 0; i < SUY_NHUOC_SKILL.duration; i += 1) {
      allEvs.push(...step(world));
    }
    expect(allEvs.some((e) => e.type === 'hit' && e.targetId === visibleWardTid && e.skillId === 'suyNhuoc')).toBe(true);
    expect(world.tamLo!.wards.find((w) => tamLoWardTargetId(w) === visibleWardTid)!.hp).toBe(1);
    expect(world.tamLo!.wards.find((w) => tamLoWardTargetId(w) === allyWardTid)!.hp).toBe(3);
  });

  it('splash skills (daoPhap, nguTinh) hit visible enemy wards once per cast and remain deterministic', () => {
    const runScenario = (): { hash: number; hpAfterDao: number; hpAfterNgu: number } => {
      const world = makeWorld(3304, { 0: 'daoKhach', 1: 'thietThuong', 5: 'kiemKhach' });
      const dao = findFighter(world, 0)!;
      const thuong = findFighter(world, 1)!;
      const red = findFighter(world, 5)!;
      const wp = clearNear(0, 0);
      const wardTid = plantEnemyWard(world, red.id, wp.x, wp.z);
      place(dao, wp.x - 1.0, wp.z);
      place(thuong, wp.x - 2.0, wp.z + 1.0);
      place(red, wp.x - 1.5, wp.z - 0.8);
      recomputeTamLoVision(world);

      // daoPhap 3-hit cast splashing onto ward removes only 1 HP (not 3).
      setForcedProcs([]);
      step(world, [
        { actor: dao.id, type: 'target', targetId: red.id, autoAttack: false },
        { actor: dao.id, type: 'skill', skillId: 'daoPhap' },
      ]);
      for (let i = 0; i < 100; i += 1) step(world);
      const hpAfterDao = world.tamLo!.wards.find((w) => tamLoWardTargetId(w) === wardTid)!.hp;

      // nguTinh spear splash hits visible enemy ward once.
      setForcedProcs(['nguTinh']);
      try {
        step(world, [
          { actor: thuong.id, type: 'target', targetId: red.id, autoAttack: false },
          { actor: thuong.id, type: 'skill', skillId: 'phongLoi' },
        ]);
        for (let i = 0; i < 90; i += 1) step(world);
      } finally {
        setForcedProcs([]);
      }
      const hpAfterNgu = world.tamLo!.wards.find((w) => tamLoWardTargetId(w) === wardTid)!.hp;
      return { hash: hashWorld(world), hpAfterDao, hpAfterNgu };
    };

    const a = runScenario();
    const b = runScenario();
    expect(a.hpAfterDao).toBe(2);
    expect(a.hpAfterNgu).toBe(1);
    expect(a.hash).toBe(b.hash);
  });
});

describe('Task 33a: Minion target priority near enemy nexus', () => {
  function setupNexusWorld(): World {
    const world = makeWorld(3305, { 0: 'thietThuong', 5: 'cungThu' });
    // Knock out Red mid towers & barracks so Red nexus (id 213 at 66, 66) is vulnerable.
    for (const s of world.structures) {
      if (s.teamId === 1 && s.lane === 'mid') s.hp = 0;
    }
    return world;
  }

  it('near enemy nexus (within attackRange + 4m): enemy minion -> enemy hero -> nexus', () => {
    // 1. Enemy minion + enemy hero + vulnerable nexus -> picks minion
    const w1 = setupNexusWorld();
    const redHero1 = findFighter(w1, 5)!;
    const blueM1 = createTamLoMinion(1001, 'melee', 'mid', 0, 58, 58, 0, 0);
    const redM1 = createTamLoMinion(1002, 'melee', 'mid', 1, 61, 61, 0, 0);
    place(redHero1, 62, 62);
    w1.minions.push(blueM1, redM1);
    recomputeTamLoVision(w1);
    step(w1);
    expect(blueM1.targetId).toBe(redM1.id);

    // 2. NO enemy minion, enemy hero + vulnerable nexus -> picks hero
    const w2 = setupNexusWorld();
    const redHero2 = findFighter(w2, 5)!;
    const blueM2 = createTamLoMinion(1001, 'melee', 'mid', 0, 58, 58, 0, 0);
    place(redHero2, 61, 61);
    w2.minions.push(blueM2);
    recomputeTamLoVision(w2);
    step(w2);
    expect(blueM2.targetId).toBe(redHero2.id);

    // 3. NO enemy minion, NO enemy hero, vulnerable nexus -> picks nexus
    const w3 = setupNexusWorld();
    const redHero3 = findFighter(w3, 5)!;
    place(redHero3, 74, 74); // out of 7m minion aggro range
    const blueM3 = createTamLoMinion(1001, 'melee', 'mid', 0, 60, 60, 0, 0);
    w3.minions.push(blueM3);
    recomputeTamLoVision(w3);
    step(w3);
    expect(blueM3.targetId).toBe(213);

    // 4. Already locked on nexus, enemy hero walks within 7m -> switches to hero on retarget tick (12 ticks)
    place(redHero3, 62, 62);
    recomputeTamLoVision(w3);
    for (let i = 0; i < 14; i += 1) step(w3);
    expect(blueM3.targetId).toBe(redHero3.id);
  });

  it('outside enemy nexus zone: keeps old rule (enemy minion -> structure -> enemy hero)', () => {
    const world = makeWorld(3306, { 0: 'thietThuong', 5: 'cungThu' });
    const redOuterMid = world.structures.find((s) => s.id === 209)!; // (30.54, 23.46)
    const blueM = createTamLoMinion(1001, 'melee', 'mid', 0, redOuterMid.x - 4, redOuterMid.z - 4, 0, 0);
    const redHero = findFighter(world, 5)!;
    place(redHero, blueM.x + 2, blueM.z);
    // Double-check distance from Red nexus is strictly greater than attackRange + radius + 4m
    const redNexus = world.structures.find((s) => s.id === 213)!;
    expect(Math.hypot(blueM.x - redNexus.x, blueM.z - redNexus.z)).toBeGreaterThan(
      TAM_LO_TOWER_RANGE + TAM_LO_NEXUS_RADIUS + 4,
    );
    world.minions.push(blueM);
    recomputeTamLoVision(world);
    step(world);
    expect(blueM.targetId).toBe(redOuterMid.id);
  });
});

describe('Task 33a: Jungle monster portrait keys', () => {
  it('resolves every JungleMonsterKind to its WebP portrait URL', () => {
    const heroes = new Map<number, string | null>();
    const objects = new Map<string, string>();
    for (const kind of JUNGLE_KIND_ORDER) {
      expect(monsterPortraitKey(kind)).toBe(`monster:${kind}`);
      const url = resolveTargetPortraitUrl({ kind: 'monster', monsterKind: kind }, heroes, objects);
      expect(url).toBeTruthy();
      expect(url!.endsWith('.webp')).toBe(true);
      expect(MONSTER_PORTRAIT_PATHS[kind]).toMatch(/^\/tamlo\/portraits\/quai-.*\.webp$/);
    }
  });
});
