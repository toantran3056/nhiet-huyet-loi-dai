import { describe, expect, it } from 'vitest';
import { compressSnapshot, decompressSnapshot } from '../../net/protocol';
import {
  CHARACTERS,
  CHARACTERS_V2,
  CHARACTERS_V2_TAM_LO,
  RAGE_HIT_THRESHOLD,
  TAM_LO_RAGE_HIT_THRESHOLD,
  createTamLoWorld,
  createTheLucChienWorld,
  getCharacter,
  hashWorld,
  isTamLoSightClear,
  rageHitThresholdOf,
  restoreWorld,
  snapshotWorld,
  step,
} from '../index';
import { finalizeFighterDeath } from '../combat';
import { TAM_LO_NHIET_DAN_DECAY_TICKS } from '../skills';
import { JUNGLE_RESET_REGEN_PCT_PER_SEC, TAM_LO_JUNGLE_CAMPS, slotHome } from '../tamLo/jungle';
import { applyDamageToMonster, stepTamLoJungle } from '../tamLo/jungleStep';
import { TAM_LO_GRID, TAM_LO_GRID_SIZE, isTamLoWalkableAt, isTamLoWallClass, tamLoCellAt } from '../tamLo/mapGrid';
import { TAM_LO_TICKS_PER_REAL_SEC } from '../tamLo/mapConfig';
import { isTamLoBodyClearAt } from '../tamLo/nav';
import { recomputeTamLoVision } from '../tamLo/vision';
import { createCombatOverlayState, syncNametagPoolState } from '../../render/vfx/combatOverlay';
import type { World } from '../types';

const CAMP = (name: string): number => TAM_LO_JUNGLE_CAMPS.findIndex((c) => c.name === name);

function mkTamLo(chars?: readonly string[], seed = 3401): World {
  const world = createTamLoWorld({
    seed,
    players: [
      { name: 'B1', characterId: chars?.[0] ?? 'daoKhach', teamId: 0 },
      { name: 'B2', characterId: chars?.[1] ?? 'thietThuong', teamId: 0 },
      { name: 'R1', characterId: chars?.[2] ?? 'daoKhach', teamId: 1 },
      { name: 'R2', characterId: chars?.[3] ?? 'thietThuong', teamId: 1 },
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

function spawnCamp(world: World, campIdx: number) {
  const c = world.tamLo!.camps[campIdx]!;
  c.respawnTicks = 1;
  stepTamLoJungle(world, []);
  return world.tamLo!.monsters.filter((m) => m.camp === campIdx);
}

describe('Task 34 — Tam Lộ updates', () => {
  describe('1. Symmetric hard tree wall', () => {
    it('blocks movement and sight on both Blue and Red sides with exact 180-degree symmetry', () => {
      // Blue wall spine: (-11.7, -23.1) -> (-16.0, -25.6), hw=0.9m (outer length ~6.8m)
      expect(isTamLoWallClass(tamLoCellAt(-13.8, -24.3))).toBe(true);
      expect(isTamLoWalkableAt(-13.8, -24.3)).toBe(false);
      expect(isTamLoBodyClearAt(-13.8, -24.3)).toBe(false);
      expect(isTamLoSightClear(-12.5, -27.0, -15.0, -21.5)).toBe(false);

      // Red exact origin-mirror: (11.7, 23.1) -> (16.0, 25.6), hw=0.9m
      expect(isTamLoWallClass(tamLoCellAt(13.8, 24.3))).toBe(true);
      expect(isTamLoWalkableAt(13.8, 24.3)).toBe(false);
      expect(isTamLoBodyClearAt(13.8, 24.3)).toBe(false);
      expect(isTamLoSightClear(12.5, 27.0, 15.0, 21.5)).toBe(false);

      // Both Blue & Red bush[1][2] centers stay walkable (tamLo16ah.test.ts)
      expect(isTamLoWalkableAt(-10.5, -22.5)).toBe(true);
      expect(isTamLoWalkableAt(10.5, 22.5)).toBe(true);

      // Gap between wall tip (-16.0, -25.6, hw=0.9) and existing tree cluster (-19, -28) stays >= 2.5m walkable
      expect(isTamLoBodyClearAt(-17.8, -26.8)).toBe(true);
      expect(isTamLoBodyClearAt(17.8, 26.8)).toBe(true);

      // Full grid symmetry check
      const G = TAM_LO_GRID_SIZE;
      for (let r = 0; r < G; r += 1) {
        for (let c = 0; c < G; c += 1) {
          expect(TAM_LO_GRID[r * G + c]).toBe(TAM_LO_GRID[(G - 1 - r) * G + (G - 1 - c)]);
        }
      }
    });
  });

  describe('2. Slow jungle monster / boss reset regen (10% maxHp/s real = 48 ticks)', () => {
    it('regular camp regenerates 10% maxHp per 48 ticks after reset and stops on re-hit keeping current HP', () => {
      expect(JUNGLE_RESET_REGEN_PCT_PER_SEC).toBe(0.1);
      const world = mkTamLo();
      const [coc] = spawnCamp(world, CAMP('A1'));
      const m = coc!;
      const startHp = Math.floor(m.maxHp * 0.3);
      m.hp = startHp;
      m.state = 'idle';

      for (let t = 0; t < TAM_LO_TICKS_PER_REAL_SEC; t += 1) {
        world.tick += 1;
        stepTamLoJungle(world, []);
      }
      const expected1s = Math.min(m.maxHp, startHp + Math.round(m.maxHp * 0.1));
      expect(Math.abs(m.hp - expected1s)).toBeLessThanOrEqual(1);
      expect(m.hp).toBeLessThan(m.maxHp);

      // Re-hitting stops regen and preserves current HP
      const hero = world.fighters.find((f) => f.teamId === 0)!;
      const home = slotHome(TAM_LO_JUNGLE_CAMPS[m.camp]!, m.slot);
      hero.x = home.x + 1.5;
      hero.z = home.z;
      hero.hp = 1e6;
      hero.maxHp = 1e6;
      const hpBeforeHit = m.hp;
      applyDamageToMonster(world, m, hero.id, 10, []);
      expect(m.state).toBe('fight');
      expect(m.hp).toBe(hpBeforeHit - 10);
      const hpAfterHit = m.hp;
      for (let t = 0; t < TAM_LO_TICKS_PER_REAL_SEC; t += 1) {
        world.tick += 1;
        stepTamLoJungle(world, []);
      }
      expect(m.hp).toBe(hpAfterHit);
    });

    it('bosses G (Bắc Hải) and H (Viking) regenerate gradually on return/idle instead of instant full heal', () => {
      for (const letter of ['G', 'H']) {
        const world = mkTamLo();
        const [boss] = spawnCamp(world, CAMP(letter));
        const b = boss!;
        const home = slotHome(TAM_LO_JUNGLE_CAMPS[b.camp]!, b.slot);
        const startHp = Math.floor(b.maxHp * 0.4);
        b.hp = startHp;
        b.x = home.x + 2;
        b.z = home.z;
        b.state = 'return';
        world.tamLo!.camps[b.camp]!.mode = 2;
        world.tamLo!.camps[b.camp]!.lastHitTick = world.tick;

        for (let t = 0; t < TAM_LO_TICKS_PER_REAL_SEC * 2; t += 1) {
          world.tick += 1;
          stepTamLoJungle(world, []);
        }
        expect(b.hp).toBeGreaterThan(startHp);
        expect(b.hp).toBeLessThan(b.maxHp);
        const expected2s = startHp + Math.round(b.maxHp * 0.2);
        expect(Math.abs(b.hp - expected2s)).toBeLessThanOrEqual(2);
      }
    });
  });

  describe('3. Đao khách Nhiệt đan decay (Tam Lộ only) + 6 overhead dots', () => {
    it('loses 1 Nhiệt đan every 288 ticks (6s real, +1s in 85) without F1, resets timer on F1 cast, and survives clone/hash/wire', () => {
      expect(TAM_LO_NHIET_DAN_DECAY_TICKS).toBe(288);
      const world = mkTamLo(['daoKhach', 'thietThuong', 'daoKhach', 'thietThuong']);
      const blueDao = world.fighters.find((f) => f.name === 'B1')!;
      const redDao = world.fighters.find((f) => f.name === 'R1')!;
      blueDao.x = 0;
      blueDao.z = 0;
      redDao.x = 1.1;
      redDao.z = 0;
      blueDao.nhietDan = 3;
      blueDao.nhietDanDecayTicks = TAM_LO_NHIET_DAN_DECAY_TICKS;
      redDao.nhietDan = 2;
      redDao.nhietDanDecayTicks = 200;
      recomputeTamLoVision(world);

      // Roundtrip through snapshot/restore and wire compress/decompress keeps exact state and hash
      const h0 = hashWorld(world);
      const restored = restoreWorld(snapshotWorld(world));
      const rBlue = restored.fighters.find((f) => f.id === blueDao.id)!;
      expect(rBlue.nhietDanDecayTicks).toBe(288);
      expect(hashWorld(restored)).toBe(h0);
      const wire = compressSnapshot(snapshotWorld(world));
      const roster = world.fighters.map((f) => ({
        id: f.id,
        teamId: f.teamId,
        name: f.name,
        isBot: f.tier !== 'human',
        characterId: f.characterId,
        tier: f.tier,
      }));
      const decomp = decompressSnapshot(wire, world.config, roster);
      expect(decomp.fighters.find((f) => f.id === blueDao.id)!.nhietDanDecayTicks).toBe(288);
      expect(decomp.fighters.find((f) => f.id === redDao.id)!.nhietDanDecayTicks).toBe(200);

      // Step 287 ticks: still 3 orbs, timer = 1
      for (let t = 0; t < 287; t += 1) step(world);
      expect(blueDao.nhietDan).toBe(3);
      expect(blueDao.nhietDanDecayTicks).toBe(1);

      // Step 1 tick: loses 1 orb (down to 2), reloads timer to 288
      step(world);
      expect(blueDao.nhietDan).toBe(2);
      expect(blueDao.nhietDanDecayTicks).toBe(288);

      // Step 200 ticks then cast F1 (daoPhap) -> timer resets to 288
      for (let t = 0; t < 200; t += 1) step(world);
      expect(blueDao.nhietDanDecayTicks).toBe(88);
      blueDao.targetId = redDao.id;
      step(world, [{ actor: blueDao.id, type: 'skill', skillId: 'daoPhap' }]);
      expect(blueDao.nhietDanDecayTicks).toBe(TAM_LO_NHIET_DAN_DECAY_TICKS);

      // Wait another 288 ticks without F1 -> loses 1 orb
      for (let t = 0; t < 288; t += 1) step(world);
      expect(blueDao.nhietDan).toBeLessThanOrEqual(2);
    });

    it('F1 grants Nhiệt đan at 70% on the main target and 15% per splash target, one roll per target per cast', () => {
      const casts = 400;
      let main = 0;
      let splash = 0;
      for (let i = 0; i < casts; i += 1) {
        for (const withSplash of [false, true]) {
          const world = mkTamLo(['daoKhach', 'thietThuong', 'thietThuong', 'thietThuong']);
          world.rngState = (i * 7919 + 13) >>> 0;
          const dao = world.fighters.find((f) => f.name === 'B1')!;
          const [r1, r2] = world.fighters.filter((f) => f.teamId !== dao.teamId);
          const ally = world.fighters.find((f) => f.teamId === dao.teamId && f !== dao)!;
          ally.x = -30;
          dao.x = 0;
          dao.z = 0;
          r1!.x = 1.1;
          r1!.z = 0;
          r2!.x = withSplash ? -1.1 : 30;
          r2!.z = 0;
          for (const r of [r1!, r2!]) {
            r.maxHp = 50000;
            r.hp = 50000;
          }
          recomputeTamLoVision(world);
          dao.targetId = r1!.id;
          let gained = 0;
          for (let t = 0; t < 110; t += 1) {
            const evs = step(world, t === 0 ? [{ actor: dao.id, type: 'skill', skillId: 'daoPhap' }] : []);
            gained += evs.filter((e) => e.type === 'nhietDan' && e.actor === dao.id && e.count > 0).length;
          }
          expect(gained).toBeLessThanOrEqual(withSplash ? 2 : 1);
          if (withSplash) splash += gained;
          else main += gained;
        }
      }
      const mainRate = main / casts;
      const splashRate = splash / casts - mainRate;
      expect(mainRate).toBeGreaterThan(0.6);
      expect(mainRate).toBeLessThan(0.78);
      expect(splashRate).toBeGreaterThan(0.05);
      expect(splashRate).toBeLessThan(0.25);
    });

    it('populates 6 Nhiệt đan dots for ally and visible enemy Đao khách in Tam Lộ, hidden when in fog/bush', () => {
      const world = mkTamLo(['daoKhach', 'thietThuong', 'daoKhach', 'thietThuong']);
      const blueDao = world.fighters.find((f) => f.name === 'B1')!;
      const redDao = world.fighters.find((f) => f.name === 'R1')!;
      blueDao.nhietDan = 4;
      redDao.nhietDan = 2;
      blueDao.x = 0;
      blueDao.z = 0;
      redDao.x = 2;
      redDao.z = 0;
      recomputeTamLoVision(world);

      const state = createCombatOverlayState(16, world.fighters.length, blueDao.id);
      const pos = (id: number) => {
        const f = world.fighters.find((x) => x.id === id)!;
        return { x: f.x, z: f.z, topY: 2 };
      };
      syncNametagPoolState(state, world, pos, blueDao.id);
      const blueSlot = state.nametags.find((s) => s.active && s.fighterId === blueDao.id)!;
      const redSlot = state.nametags.find((s) => s.active && s.fighterId === redDao.id)!;
      expect(blueSlot.nhietDan).toBe(4);
      expect(redSlot.nhietDan).toBe(2);

      // Move enemy Đao khách far away into fog -> hidden completely
      redDao.x = 60;
      redDao.z = 60;
      recomputeTamLoVision(world);
      syncNametagPoolState(state, world, pos, blueDao.id);
      const redHidden = state.nametags.find((s) => s.fighterId === redDao.id);
      expect(redHidden?.active).toBe(false);
      expect(redHidden?.nhietDan).toBeUndefined();
    });
  });

  describe('4. Đao khách Phản Đòn reduced by 4 percentage points (Tam Lộ only)', () => {
    it('sets Tam Lộ v2 reflect chance to 0.24 while keeping TLC/Lôi đài at 0.28 (v1: 0.26 vs 0.30)', () => {
      expect(CHARACTERS_V2_TAM_LO.daoKhach!.reflect!.chance).toBe(0.24);
      expect(getCharacter('daoKhach', 'v2', 'tamLo').reflect!.chance).toBe(0.24);
      expect(getCharacter('daoKhach', 'v1', 'tamLo').reflect!.chance).toBe(0.26);
      expect(CHARACTERS_V2.daoKhach!.reflect!.chance).toBe(0.28);
      expect(CHARACTERS.daoKhach!.reflect!.chance).toBe(0.3);
    });
  });

  describe('5. Rage (Nộ) enabled in Tam Lộ (threshold = 50, TLC = 40)', () => {
    it('exports threshold 50 for Tam Lộ and 40 for TLC/Lôi đài', () => {
      expect(RAGE_HIT_THRESHOLD).toBe(40);
      expect(TAM_LO_RAGE_HIT_THRESHOLD).toBe(50);
      expect(rageHitThresholdOf('tamLo')).toBe(50);
      expect(rageHitThresholdOf('theLucChien')).toBe(40);
      expect(rageHitThresholdOf('loiDai')).toBe(40);
    });

    it('Tam Lộ hero does not enter Nộ at 49 hero hits, enters Nộ at 50th, and keeps progress across death', () => {
      const world = mkTamLo(['thietThuong', 'cungThu', 'thietThuong', 'cungThu']);
      const victim = world.fighters.find((f) => f.name === 'B1')!;
      const attacker = world.fighters.find((f) => f.name === 'R1')!;
      victim.x = 0;
      victim.z = 0;
      attacker.x = 1.8;
      attacker.z = 0;
      victim.maxHp = 50000;
      victim.hp = 50000;
      victim.rageHits = 48;
      attacker.targetId = victim.id;
      recomputeTamLoVision(world);

      // Hit 49: still not raging
      step(world, [{ actor: attacker.id, type: 'skill', skillId: 'normal' }]);
      for (let t = 0; t < 40; t += 1) step(world);
      expect(victim.rageHits).toBe(49);
      expect(victim.rageTicks).toBe(0);

      // Death & respawn preserves rageHits = 49 in Tam Lộ (like TLC)
      finalizeFighterDeath(world, victim, attacker.id, []);
      expect(victim.state).toBe('dead');
      expect(victim.rageHits).toBe(49);
      expect(victim.rageTicks).toBe(0);

      // Respawn and take 50th hero hit -> enters Nộ!
      victim.respawnTicks = 1;
      step(world);
      victim.x = 0;
      victim.z = 0;
      victim.maxHp = 50000;
      victim.hp = 50000;
      attacker.x = 1.8;
      attacker.z = 0;
      attacker.targetId = victim.id;
      recomputeTamLoVision(world);
      for (let t = 0; t < 60; t += 1) step(world);
      const evs: string[] = [];
      for (let t = 0; t < 60; t += 1) {
        const events = step(world, t === 0 ? [{ actor: attacker.id, type: 'skill', skillId: 'normal' }] : []);
        for (const e of events) if (e.type === 'rageStart' && e.actor === victim.id) evs.push(e.type);
      }
      expect(evs).toContain('rageStart');
      expect(victim.rageTicks).toBeGreaterThan(0);
      expect(victim.rageHits).toBe(0);
    });

    it('TLC still enters Nộ at 40 hits', () => {
      const world = createTheLucChienWorld({
        seed: 3409,
        players: [
          { name: 'B1', characterId: 'thietThuong', teamId: 0 },
          { name: 'R1', characterId: 'thietThuong', teamId: 1 },
        ],
      });
      while (world.phase !== 'fighting') step(world);
      const victim = world.fighters.find((f) => f.name === 'B1')!;
      const attacker = world.fighters.find((f) => f.name === 'R1')!;
      victim.x = 0;
      victim.z = 0;
      attacker.x = 1.8;
      attacker.z = 0;
      victim.maxHp = 50000;
      victim.hp = 50000;
      victim.rageHits = 39;
      attacker.targetId = victim.id;

      let started = false;
      for (let t = 0; t < 60; t += 1) {
        const events = step(world, t === 0 ? [{ actor: attacker.id, type: 'skill', skillId: 'normal' }] : []);
        if (events.some((e) => e.type === 'rageStart' && e.actor === victim.id)) started = true;
      }
      expect(started).toBe(true);
      expect(victim.rageTicks).toBeGreaterThan(0);
    });
  });
});
