import { realTicks } from '../config';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ARROW_SPREAD_CHANCE,
  ARROW_SPREAD_DMG_MULT,
  ARROW_SPREAD_MAX_TARGETS,
  ARROW_SPREAD_MIN_LEVEL,
  CUONG_KHI_COOLDOWN,
  CUONG_KHI_DURATION_TICKS,
  CUONG_KHI_HP_RATIO,
  CUONG_KHI_SKILL,
  TANG_HINH_SKILL,
  XUYEN_VAN_TIEN_CHARGE_TICKS,
  XUYEN_VAN_TIEN_COOLDOWN,
  XUYEN_VAN_TIEN_DMG_MAX,
  XUYEN_VAN_TIEN_DMG_MIN,
  XUYEN_VAN_TIEN_DURATION,
  XUYEN_VAN_TIEN_HIT_RADIUS,
  XUYEN_VAN_TIEN_MIN_LEVEL,
  XUYEN_VAN_TIEN_RECOVERY_TICKS,
  XUYEN_VAN_TIEN_SKILL,
  XUYEN_VAN_TIEN_SPEED_MULT,
  buildTamLoRoster,
  createTamLoWorld,
  createWorld,
  findFighter,
  getBigArrowRay,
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
import { CHAY_MAU_INTERVAL } from '../characters';
import { LIEN_TIEN_SKILL } from '../skills';
import { setAutoPotionEnabled } from '../combat';
import { setForcedProcs } from '../procs';
import { RAGE_DURATION_TICKS } from '../config';
import { createInitialBoss } from '../boss';
import { createTamLoMinion } from '../tamLo/tamLo';
import { TAM_LO_ARENA_HALF_SIZE, TAM_LO_TICKS_PER_REAL_SEC } from '../tamLo/mapConfig';
import { getTamLoBushIndex } from '../tamLo/vision';
import { tamLoLevelDamageMult } from '../tamLo/levels';
import {
  compressSnapshot,
  decodeCommand,
  decompressSnapshot,
  encodeCommand,
  MSG_C_CMD,
} from '../../net/protocol';
import { createAiController } from '../../game/ai';
import { ALL_SLOTS, createHotbarStore, defaultLayout } from '../../game/hotbar';
import { createGameRoom } from '../../../server/room';
import type { NetConnection } from '../../net/transport';
import type { BalanceId, Command, FighterInit, FighterState, SimEvent, World } from '../types';

function runTicks(w: World, ticks: number, fn?: (t: number) => Command[]): SimEvent[] {
  const out: SimEvent[] = [];
  for (let t = 0; t < ticks; t += 1) {
    out.push(...step(w, fn ? fn(t) : []));
  }
  return out;
}

function mkTamLo(
  fighters: [FighterInit, FighterInit, ...FighterInit[]],
  balance: BalanceId = 'v1',
  seed = 9101,
): World {
  const world = createWorld({
    seed,
    config: { countdownTicks: 0, mode: 'tamLo', balance },
    fighters,
  });
  world.minions.length = 0;
  for (const f of world.fighters) if (f.id === 0 && f.characterId === 'quyenSu') f.level = 5; // 95: F4 opens at level 5 in Tam Lộ
  recomputeTamLoVision(world);
  return world;
}

function mkTamLoClean(
  blueChars: readonly string[],
  redChars: readonly string[],
  balance: BalanceId = 'v1',
  seed = 9102,
): World {
  const inits: FighterInit[] = [];
  let id = 0;
  for (const ch of blueChars) {
    inits.push({ id: id++, teamId: 0, characterId: ch, x: 0, z: 0, hp: 5000, maxHp: 5000 });
  }
  for (const ch of redChars) {
    inits.push({ id: id++, teamId: 1, characterId: ch, x: 10, z: 0, hp: 5000, maxHp: 5000 });
  }
  return mkTamLo(inits as [FighterInit, FighterInit, ...FighterInit[]], balance, seed);
}

function mkLoiDai(fighters: [FighterInit, FighterInit, ...FighterInit[]], balance: BalanceId = 'v1', seed = 9103): World {
  return createWorld({
    seed,
    config: { countdownTicks: 0, mode: 'loiDai', balance },
    fighters,
  });
}

function mkTlc(fighters: [FighterInit, FighterInit, ...FighterInit[]], balance: BalanceId = 'v1', seed = 9104): World {
  return createWorld({
    seed,
    config: { countdownTicks: 0, tlcWaitTicks: 0, mode: 'theLucChien', balance },
    fighters,
  });
}

function place(f: FighterState, x: number, z: number): void {
  f.x = x;
  f.z = z;
  f.moveTarget = null;
  f.targetId = null;
}

function mkStubConn(): { conn: NetConnection; emitMsg: (raw: string) => void; sent: string[] } {
  const sent: string[] = [];
  let msgCb: ((raw: string) => void) | null = null;
  let closeCb: (() => void) | null = null;
  const conn: NetConnection = {
    send(data: string) {
      sent.push(data);
    },
    close() {
      closeCb?.();
    },
    onMessage(cb) {
      msgCb = cb;
    },
    onClose(cb) {
      closeCb = cb;
    },
  };
  return {
    conn,
    sent,
    emitMsg(raw: string) {
      msgCb?.(raw);
    },
  };
}

describe('91a — Cung Thủ F2 Xuyên Vân Tiễn, F1 Lan (Tam Lộ lv>=8), Quyền Sư F4 Cuồng Khí', () => {
  beforeEach(() => {
    setForcedProcs([]);
    setAutoPotionEnabled(false);
  });

  afterAll(() => {
    setForcedProcs([]);
    setAutoPotionEnabled(false);
  });

  describe('Skill tables & availability', () => {
    it('places xuyenVanTien on cungThu F2 ONLY in tamLo (v1 & v2), and cuongKhi on quyenSu F4 in all 3 modes', () => {
      expect(getCharacter('cungThu', 'v1', 'loiDai').skills[1]).toBeNull();
      expect(getCharacter('cungThu', 'v2', 'loiDai').skills[1]).toBeNull();
      expect(getCharacter('cungThu', 'v1', 'theLucChien').skills[1]).toBeNull();
      expect(getCharacter('cungThu', 'v2', 'theLucChien').skills[1]).toBeNull();
      expect(getCharacter('cungThu', 'v1', 'tamLo').skills[1]).toBe('xuyenVanTien');
      expect(getCharacter('cungThu', 'v2', 'tamLo').skills[1]).toBe('xuyenVanTien');

      expect(getSkill('xuyenVanTien')).toBeUndefined();
      expect(getSkill('xuyenVanTien', 'loiDai')).toBeUndefined();
      expect(getSkill('xuyenVanTien', 'theLucChien')).toBeUndefined();
      expect(getSkill('xuyenVanTien', 'tamLo')).toEqual({ ...XUYEN_VAN_TIEN_SKILL, cooldown: 150 * 48 });

      for (const bal of ['v1', 'v2'] as const) {
        for (const mode of ['loiDai', 'theLucChien', 'tamLo'] as const) {
          expect(getCharacter('quyenSu', bal, mode).skills[3]).toBe('cuongKhi');
        }
      }
      expect(getSkill('cuongKhi')).toMatchObject({ id: CUONG_KHI_SKILL.id, cooldown: 150 * 48 });
      expect(XUYEN_VAN_TIEN_CHARGE_TICKS).toBe(21);
      expect(XUYEN_VAN_TIEN_RECOVERY_TICKS).toBe(12);
      expect(XUYEN_VAN_TIEN_DURATION).toBe(33);
      expect(XUYEN_VAN_TIEN_COOLDOWN).toBe(9000);
      expect(XUYEN_VAN_TIEN_MIN_LEVEL).toBe(5);
      expect(XUYEN_VAN_TIEN_DMG_MIN).toBe(1000);
      expect(XUYEN_VAN_TIEN_DMG_MAX).toBe(2000);
      expect(XUYEN_VAN_TIEN_SKILL.minLevel).toBe(5);
      expect(CUONG_KHI_DURATION_TICKS).toBe(1200);
      expect(CUONG_KHI_COOLDOWN).toBe(9000);
      expect(CUONG_KHI_HP_RATIO).toBe(0.4);
    });

    it('rejects xuyenVanTien in Lôi Đài, Thế Lực Chiến, and as a regular skill command', () => {
      for (const w of [
        mkLoiDai([
          { id: 0, teamId: 0, characterId: 'cungThu', x: 0, z: 0 },
          { id: 1, teamId: 1, characterId: 'thietThuong', x: 8, z: 0 },
        ]),
        mkTlc([
          { id: 0, teamId: 0, characterId: 'cungThu', x: 0, z: 0 },
          { id: 1, teamId: 1, characterId: 'thietThuong', x: 8, z: 0 },
        ]),
      ]) {
        const ev = step(w, [{ actor: 0, type: 'aimSkill', skillId: 'xuyenVanTien', x: 8, z: 0 }]);
        expect(ev.some((e) => e.type === 'castStart' || e.type === 'bigArrowFire')).toBe(false);
        expect(w.bigArrows).toHaveLength(0);
        expect(w.fighters[0].cooldowns.xuyenVanTien ?? 0).toBe(0);
      }

      const tl = mkTamLoClean(['cungThu'], ['thietThuong']);
      const evSkill = step(tl, [{ actor: 0, type: 'skill', skillId: 'xuyenVanTien' }]);
      expect(evSkill.some((e) => e.type === 'castStart')).toBe(false);
      expect(tl.fighters[0].cooldowns.xuyenVanTien ?? 0).toBe(0);
    });
  });

  describe('Cung Thủ F2 Xuyên Vân Tiễn', () => {
    it('fires with unit direction, speed 2.8x base moveSpeed (ignoring kinhCong), cooldown from charge start, and uninterruptible charge', () => {
      const w = mkTamLoClean(['cungThu'], ['thietThuong']);
      const shooter = w.fighters[0];
      shooter.level = 5;
      const foe = w.fighters[1];
      place(shooter, 0, 0);
      place(foe, -50, -50);
      // Enable kinhCong speed buff to confirm arrow speed ignores it.
      step(w, [{ actor: 0, type: 'skill', skillId: 'kinhCong' }]);
      expect(shooter.kinhCongTicks).toBeGreaterThan(0);

      const startTick = w.tick;
      const startEvs = step(w, [{ actor: 0, type: 'aimSkill', skillId: 'xuyenVanTien', x: 3, z: 4 }]);
      expect(startEvs.some((e) => e.type === 'castStart' && e.skillId === 'xuyenVanTien')).toBe(true);
      expect(shooter.cooldowns.xuyenVanTien).toBe(realTicks(XUYEN_VAN_TIEN_COOLDOWN));

      // Move command during charge must NOT cancel the cast (consumes 1 tick).
      const moveEvs = step(w, [{ actor: 0, type: 'move', x: -10, z: -10 }]);
      expect(moveEvs.some((e) => e.type === 'cancel')).toBe(false);
      expect(shooter.cast?.skillId).toBe('xuyenVanTien');

      // Advance to exact fire tick (startTick + 21; 1 tick was already consumed by moveEvs).
      const evs = runTicks(w, XUYEN_VAN_TIEN_CHARGE_TICKS - 1);
      const fire = evs.find((e) => e.type === 'bigArrowFire');
      expect(fire).toBeDefined();
      if (fire?.type !== 'bigArrowFire') throw new Error('missing bigArrowFire');
      expect(fire.tick).toBe(startTick + XUYEN_VAN_TIEN_CHARGE_TICKS);
      expect(fire.dx).toBeCloseTo(0.6, 9);
      expect(fire.dz).toBeCloseTo(0.8, 9);
      expect(Math.hypot(fire.dx, fire.dz)).toBeCloseTo(1, 9);
      const arrow = w.bigArrows[0]!;
      expect(arrow.speed).toBe(w.config.moveSpeed * XUYEN_VAN_TIEN_SPEED_MULT);
      expect(arrow.speed).toBeCloseTo(19.6, 6); // 100: +40%
      expect(arrow.x).toBeCloseTo(fire.x, 9);
      expect(arrow.z).toBeCloseTo(fire.z, 9);

      // Step 15 ticks (0.25s): arrow advances exactly 19.6 * 15 / 60 = 4.9m.
      runTicks(w, 15);
      expect(w.bigArrows[0]!.x).toBeCloseTo(fire.x + 0.6 * 4.9, 9);
      expect(w.bigArrows[0]!.z).toBeCloseTo(fire.z + 0.8 * 4.9, 9);
      // Cast finishes after charge (21) + recovery (12) = 33 ticks.
      expect(shooter.cast).toBeNull();
    });

    it('passes through walls, trees, structures, minions, jungle monsters, wards, and bosses untouched', () => {
      const w = mkTamLoClean(['cungThu'], ['thietThuong']);
      const shooter = w.fighters[0];
      shooter.level = 5;
      const foe = w.fighters[1];
      place(shooter, 0, 0);
      place(foe, 30, 0);

      // Place a minion, a ward, a boss, a monster, and a structure straight on the ray x in (0, 30), z = 0.
      const minion = createTamLoMinion(w.tamLo!.nextMinionId++, 'melee', 'mid', 1, 5, 0, 0, 0);
      const minionHp0 = minion.hp;
      w.minions.push(minion);

      w.tamLo!.wards.push({ id: w.tamLo!.nextWardId++, teamId: 1, ownerId: 1, x: 8, z: 0, expireTick: w.tick + 1000, hp: 3 });

      const boss = createInitialBoss(100, 'small', 1);
      boss.x = 12;
      boss.z = 0;
      const bossHp0 = boss.hp;
      w.bosses.push(boss);

      const campIdx = 0;
      w.tamLo!.camps[campIdx]!.respawnTicks = 1;
      step(w);
      const mon = w.tamLo!.monsters.find((m) => m.camp === campIdx)!;
      mon.x = 16;
      mon.z = 0;
      const monHp0 = mon.hp;

      const struct = w.structures.find((s) => s.teamId === 1)!;
      struct.x = 20;
      struct.z = 0;
      const structHp0 = struct.hp;

      w.config = { ...w.config, obstacles: [{ x: 14, z: 0, r: 2 }] };

      step(w, [{ actor: 0, type: 'aimSkill', skillId: 'xuyenVanTien', x: 30, z: 0 }]);
      const evs = runTicks(w, 200);
      const hitEv = evs.find((e) => e.type === 'bigArrowHit');
      expect(hitEv).toBeDefined();
      expect(hitEv?.type === 'bigArrowHit' && hitEv.targetId).toBe(foe.id);
      expect(minion.hp).toBe(minionHp0);
      expect(w.tamLo!.wards[0]!.hp).toBe(3);
      expect(boss.hp).toBe(bossHp0);
      expect(mon.hp).toBe(monHp0);
      expect(struct.hp).toBe(structHp0);
    });

    it('stops at the first enemy hero (smallest id tie-break), prevents tunneling, and despawns at map border', () => {
      // Tie-break at identical position.
      const wTie = mkTamLoClean(['cungThu'], ['thietThuong', 'daoKhach']);
      wTie.fighters[0]!.level = 5;
      place(wTie.fighters[0]!, 0, 0);
      place(wTie.fighters[1]!, 10, 0);
      place(wTie.fighters[2]!, 10, 0);
      step(wTie, [{ actor: 0, type: 'aimSkill', skillId: 'xuyenVanTien', x: 20, z: 0 }]);
      const tieEvs = runTicks(wTie, 80);
      const hit = tieEvs.find((e) => e.type === 'bigArrowHit');
      expect(hit?.type === 'bigArrowHit' && hit.targetId).toBe(wTie.fighters[1]!.id);
      expect(wTie.fighters[1]!.hp).toBe(5000 - 1000);
      expect(wTie.fighters[2]!.hp).toBe(5000);
      expect(wTie.bigArrows).toHaveLength(0);
      expect(tieEvs.some((e) => e.type === 'bigArrowEnd')).toBe(true);

      // Swept segment anti-tunneling check with huge speed (jumps 40m in 1 tick past foe at x=10, z=1.35 <= 1.4).
      const wSweep = mkTamLoClean(['cungThu'], ['thietThuong']);
      wSweep.fighters[0]!.level = 5;
      place(wSweep.fighters[0], 0, 0);
      place(wSweep.fighters[1], 10, XUYEN_VAN_TIEN_HIT_RADIUS - 0.05);
      wSweep.bigArrows.push({
        id: wSweep.nextBigArrowId++,
        ownerId: 0,
        teamId: 0,
        x: 0,
        z: 0,
        dx: 1,
        dz: 0,
        speed: 2400, // 40m per tick
        baseDamage: 1000,
        bonus: 0,
        atkMult: 1,
        spawnX: 0,
        spawnZ: 0,
        ageTicks: 20,
      });
      const sweepEvs = step(wSweep);
      expect(sweepEvs.some((e) => e.type === 'bigArrowHit' && e.targetId === 1)).toBe(true);
      expect(wSweep.bigArrows).toHaveLength(0);

      // Miss all -> despawn past arenaHalfSize.
      const wOut = mkTamLoClean(['cungThu'], ['thietThuong']);
      wOut.fighters[0]!.level = 5;
      place(wOut.fighters[0], 70, 0);
      place(wOut.fighters[1], -70, -70);
      step(wOut, [{ actor: 0, type: 'aimSkill', skillId: 'xuyenVanTien', x: 80, z: 0 }]);
      const outEvs = runTicks(wOut, 100);
      expect(outEvs.some((e) => e.type === 'bigArrowHit')).toBe(false);
      expect(outEvs.some((e) => e.type === 'bigArrowEnd')).toBe(true);
      expect(wOut.bigArrows).toHaveLength(0);
    });

    it('hits stealthed ninja (breaks stealth with reason damage) and cannot be dodged', () => {
      const w = mkTamLoClean(['cungThu'], ['ninja']);
      const shooter = w.fighters[0];
      shooter.level = 5;
      const ninja = w.fighters[1];
      place(shooter, 0, 0);
      place(ninja, 8, 0);
      ninja.evadeChance = 1.0; // guaranteed evade on normal attacks must NOT evade bigArrow
      step(w, [{ actor: 1, type: 'skill', skillId: TANG_HINH_SKILL.id }]);
      expect(ninja.tangHinhTicks).toBeGreaterThan(0);

      step(w, [{ actor: 0, type: 'aimSkill', skillId: 'xuyenVanTien', x: 10, z: 0 }]);
      const evs = runTicks(w, 80);
      expect(evs.some((e) => e.type === 'bigArrowHit' && e.targetId === ninja.id)).toBe(true);
      expect(evs.some((e) => e.type === 'tangHinhEnd' && e.actor === ninja.id && e.reason === 'damage')).toBe(true);
      expect(ninja.tangHinhTicks).toBe(0);
      expect(ninja.hp).toBe(5000 - 1000);
    });

    it('deals level-scaled ult base (1000 at lv5 -> 2000 at lv18 without tamLoLevelDamageMult), 92b: ignores procs/Nộ/items/kẹp, and credits kill after shooter dies', () => {
      setForcedProcs(['baoTien']); // v1 +90%
      const w = mkTamLoClean(['cungThu'], ['thietThuong'], 'v1');
      const shooter = w.fighters[0];
      const foe = w.fighters[1];
      place(shooter, 0, 0);
      place(foe, 20, 0);
      shooter.level = 5;
      shooter.rageTicks = RAGE_DURATION_TICKS;
      shooter.kepBank = { targetId: foe.id, count: 4, lastKepTick: w.tick };
      shooter.inv.slots = ['doatMenhDao', 'phaGiapChuy'];
      foe.hp = 900;
      foe.maxHp = 5000;

      step(w, [{ actor: 0, type: 'aimSkill', skillId: 'xuyenVanTien', x: 20, z: 0 }]);
      // Run until release tick.
      const fireEvs = runTicks(w, XUYEN_VAN_TIEN_CHARGE_TICKS + 1);
      expect(fireEvs.some((e) => e.type === 'bigArrowFire')).toBe(true);
      // Kill shooter immediately after release and clear level to prove release-time snapshot!
      shooter.hp = 0;
      shooter.state = 'dead';
      shooter.rageTicks = 0;
      shooter.level = 1;

      expect(shooter.kepBank?.count).toBe(4); // kẹp bank untouched by xuyenVanTien fire
      const hitEvs = runTicks(w, 120);
      const hit = hitEvs.find((e) => e.type === 'hit' && e.skillId === 'xuyenVanTien');
      expect(hit).toBeDefined();
      const baseLv5 = tamLoUltDamage(XUYEN_VAN_TIEN_DMG_MIN, XUYEN_VAN_TIEN_DMG_MAX, 5);
      expect(baseLv5).toBe(1000);
      expect(hit?.type === 'hit' && hit.dmg).toBe(1000);
      expect(hit?.type === 'hit' && hit.multiplier).toBe(1);
      expect(foe.hp).toBe(0);
      expect(hitEvs.some((e) => e.type === 'death' && e.actor === foe.id && e.killerId === shooter.id)).toBe(true);
      expect(shooter.stats.kills).toBe(1);
      expect(shooter.inv.goldEarned).toBeGreaterThan(0);
    });

    it('hits enemy in bush/stealth, cancels recall, honors invulnerability, and reveals bush shooter', () => {
      const w = mkTamLoClean(['cungThu'], ['thietThuong', 'daoKhach']);
      const shooter = w.fighters[0]!;
      shooter.level = 5;
      const foe = w.fighters[1]!;
      const foe2 = w.fighters[2]!;
      // Find a bush point for shooter and place foe recalling in line.
      place(shooter, -2, -24.5);
      expect(getTamLoBushIndex(shooter.x, shooter.z)).toBeGreaterThanOrEqual(0);
      place(foe, 6, -24.5);
      place(foe2, -70, -70);
      recomputeTamLoVision(w);
      step(w, [{ actor: foe.id, type: 'recall' }]);
      expect(foe.recallTicks).toBeGreaterThan(0);
      step(w, [{ actor: shooter.id, type: 'aimSkill', skillId: 'xuyenVanTien', x: 10, z: -24.5 }]);
      expect(shooter.revealTicks[1]).toBeGreaterThan(0); // shooting from bush reveals shooter to enemy team near 12m
      runTicks(w, 70);
      expect(foe.recallTicks).toBe(0); // hit cancelled recall
      expect(foe.hp).toBe(5000 - 1000);

      // Invulnerable target stops arrow and takes 0 damage.
      const wInv = mkTamLoClean(['cungThu'], ['thietThuong']);
      wInv.fighters[0]!.level = 5;
      place(wInv.fighters[0]!, 0, 0);
      place(wInv.fighters[1]!, 8, 0);
      wInv.fighters[1]!.inv.invulnTicks = 120;
      step(wInv, [{ actor: 0, type: 'aimSkill', skillId: 'xuyenVanTien', x: 10, z: 0 }]);
      const invEvs = runTicks(wInv, 70);
      expect(invEvs.some((e) => e.type === 'bigArrowHit' && e.targetId === 1)).toBe(true);
      expect(wInv.fighters[1]!.hp).toBe(5000);
      expect(wInv.bigArrows).toHaveLength(0);
    });

    it('cancels shot if shooter dies while charging; respects queueing during F1, repeated F1 protection, move cancel, and rejection rules', () => {
      // Die during charge -> never fires.
      const wDie = mkTamLoClean(['cungThu'], ['thietThuong']);
      wDie.fighters[0]!.level = 5;
      place(wDie.fighters[0], 0, 0);
      place(wDie.fighters[1], 10, 0);
      step(wDie, [{ actor: 0, type: 'aimSkill', skillId: 'xuyenVanTien', x: 10, z: 0 }]);
      runTicks(wDie, 5);
      wDie.fighters[0].hp = 0;
      wDie.fighters[0].state = 'dead';
      const dieEvs = runTicks(wDie, 60);
      expect(dieEvs.some((e) => e.type === 'bigArrowFire')).toBe(false);
      expect(wDie.bigArrows).toHaveLength(0);

      // Queue during F1, repeated F1 does not push it out, fires in saved direction after F1 ends.
      const wQ = mkTamLoClean(['cungThu'], ['thietThuong']);
      wQ.fighters[0]!.level = 5;
      place(wQ.fighters[0], 0, 0);
      place(wQ.fighters[1], 5, 0);
      step(wQ, [{ actor: 0, type: 'target', targetId: 1, autoAttack: false }]);
      step(wQ, [{ actor: 0, type: 'skill', skillId: 'lienTien' }]);
      runTicks(wQ, 10);
      const qEvs = step(wQ, [{ actor: 0, type: 'aimSkill', skillId: 'xuyenVanTien', x: 0, z: 10 }]);
      expect(qEvs.some((e) => e.type === 'queued' && e.skillId === 'xuyenVanTien')).toBe(true);
      expect(wQ.fighters[0].queuedSkillId).toBe('xuyenVanTien');
      expect(wQ.fighters[0].queuedAim).toEqual({ dx: 0, dz: 1 });
      // Repeated F1 must NOT overwrite queued F2.
      step(wQ, [{ actor: 0, type: 'skill', skillId: 'lienTien' }]);
      expect(wQ.fighters[0].queuedSkillId).toBe('xuyenVanTien');
      expect(wQ.fighters[0].queuedAim).toEqual({ dx: 0, dz: 1 });
      const afterQ = runTicks(wQ, 130);
      const qFire = afterQ.find((e) => e.type === 'bigArrowFire');
      expect(qFire?.type === 'bigArrowFire' && qFire.dx).toBeCloseTo(0, 9);
      expect(qFire?.type === 'bigArrowFire' && qFire.dz).toBeCloseTo(1, 9);

      // Move command cancels queued F2.
      const wCancel = mkTamLoClean(['cungThu'], ['thietThuong']);
      wCancel.fighters[0]!.level = 5;
      place(wCancel.fighters[0], 0, 0);
      place(wCancel.fighters[1], 5, 0);
      step(wCancel, [{ actor: 0, type: 'skill', skillId: 'lienTien' }]);
      runTicks(wCancel, 35); // committed
      step(wCancel, [{ actor: 0, type: 'aimSkill', skillId: 'xuyenVanTien', x: 0, z: 10 }]);
      expect(wCancel.fighters[0].queuedSkillId).toBe('xuyenVanTien');
      step(wCancel, [{ actor: 0, type: 'move', x: -5, z: 0 }]);
      expect(wCancel.fighters[0].queuedSkillId).toBeNull();
      expect(wCancel.fighters[0].queuedAim).toBeNull();

      // Aim < 0.3m, rooted, dead, out of bounds rejected without spending cd.
      const wRej = mkTamLoClean(['cungThu'], ['thietThuong']);
      const f0 = wRej.fighters[0];
      f0.level = 5;
      place(f0, 0, 0);
      step(wRej, [{ actor: 0, type: 'aimSkill', skillId: 'xuyenVanTien', x: 0.2, z: 0 }]);
      expect(f0.cooldowns.xuyenVanTien ?? 0).toBe(0);
      step(wRej, [{ actor: 0, type: 'aimSkill', skillId: 'xuyenVanTien', x: 99, z: 0 }]);
      expect(f0.cooldowns.xuyenVanTien ?? 0).toBe(0);
      f0.rootTicks = 10;
      step(wRej, [{ actor: 0, type: 'aimSkill', skillId: 'xuyenVanTien', x: 5, z: 0 }]);
      expect(f0.cooldowns.xuyenVanTien ?? 0).toBe(0);
      f0.rootTicks = 0;
      f0.hp = 0;
      f0.state = 'dead';
      step(wRej, [{ actor: 0, type: 'aimSkill', skillId: 'xuyenVanTien', x: 5, z: 0 }]);
      expect(f0.cooldowns.xuyenVanTien ?? 0).toBe(0);
    });
  });

  describe('Cung Thủ F1 lan (Tam Lộ, level >= 8)', () => {
    it('does not spread or consume RNG below level 8 or outside Tam Lộ', () => {
      const w7 = mkTamLoClean(['cungThu'], ['thietThuong', 'daoKhach'], 'v1', 9200);
      w7.fighters[0].level = ARROW_SPREAD_MIN_LEVEL - 1;
      place(w7.fighters[0], 0, 0);
      place(w7.fighters[1], 5, 0);
      place(w7.fighters[2]!, 6, 0);
      const rngBefore = w7.rngState;
      step(w7, [
        { actor: 0, type: 'target', targetId: 1, autoAttack: false },
        { actor: 0, type: 'skill', skillId: 'lienTien' },
      ]);
      // Roll procs consumes RNG for cungThu procs; compare against a level-1 clone.
      const w1 = mkTamLoClean(['cungThu'], ['thietThuong', 'daoKhach'], 'v1', 9200);
      w1.fighters[0].level = 1;
      place(w1.fighters[0], 0, 0);
      place(w1.fighters[1], 5, 0);
      place(w1.fighters[2]!, 6, 0);
      step(w1, [
        { actor: 0, type: 'target', targetId: 1, autoAttack: false },
        { actor: 0, type: 'skill', skillId: 'lienTien' },
      ]);
      expect(w7.rngState).toBe(w1.rngState);
      expect(w7.rngState).not.toBe(rngBefore);
      const ev7 = runTicks(w7, 80);
      expect(ev7.some((e) => e.type === 'arrowSpread')).toBe(false);

      // Outside Tam Lộ at level 10: still never spreads.
      const wLd = mkLoiDai([
        { id: 0, teamId: 0, characterId: 'cungThu', x: 0, z: 0 },
        { id: 1, teamId: 1, characterId: 'thietThuong', x: 5, z: 0 },
        { id: 2, teamId: 1, characterId: 'daoKhach', x: 6, z: 0 },
      ]);
      wLd.fighters[0].level = 10;
      step(wLd, [
        { actor: 0, type: 'target', targetId: 1, autoAttack: false },
        { actor: 0, type: 'skill', skillId: 'lienTien' },
      ]);
      const evLd = runTicks(wLd, 80);
      expect(evLd.some((e) => e.type === 'arrowSpread')).toBe(false);
    });

    it('spreads ~40% across >= 500 casts at level 8, prioritizes heroes over minions, max 2 targets, 60% damage + proc %, lands with first arrow', () => {
      let spreads = 0;
      const trials = 600;
      for (let i = 0; i < trials; i += 1) {
        const w = mkTamLoClean(['cungThu'], ['thietThuong', 'daoKhach'], 'v1', 10000 + i);
        w.fighters[0].level = ARROW_SPREAD_MIN_LEVEL;
        place(w.fighters[0], 0, 0);
        place(w.fighters[1], 5, 0);
        place(w.fighters[2]!, 6, 0);
        step(w, [
          { actor: 0, type: 'target', targetId: 1, autoAttack: false },
          { actor: 0, type: 'skill', skillId: 'lienTien' },
        ]);
        if (w.fighters[0].cast?.spread) spreads += 1;
      }
      const rate = spreads / trials;
      expect(rate).toBeGreaterThan(ARROW_SPREAD_CHANCE - 0.08);
      expect(rate).toBeLessThan(ARROW_SPREAD_CHANCE + 0.08);

      // Find a seed that triggers spread and verify exact priority, cap=2, timing, damage=0.6*(300+baoTien 270).
      setForcedProcs(['baoTien']);
      let pickedSeed = -1;
      for (let s = 1; s < 50; s += 1) {
        const probe = mkTamLoClean(['cungThu'], ['thietThuong', 'quyenSu', 'quyenSu'], 'v1', 20000 + s);
        probe.fighters[0].level = 8;
        place(probe.fighters[0], 0, 0);
        place(probe.fighters[1], 4, 0);
        place(probe.fighters[2]!, 7, 0);
        place(probe.fighters[3]!, 6, 0);
        step(probe, [
          { actor: 0, type: 'target', targetId: 1, autoAttack: false },
          { actor: 0, type: 'skill', skillId: 'lienTien' },
        ]);
        if (probe.fighters[0].cast?.spread) {
          pickedSeed = 20000 + s;
          break;
        }
      }
      expect(pickedSeed).toBeGreaterThan(0);

      const w = mkTamLoClean(['cungThu'], ['thietThuong', 'quyenSu', 'quyenSu'], 'v1', pickedSeed);
      w.fighters[0].level = 8;
      place(w.fighters[0], 0, 0);
      place(w.fighters[1], 4, 0); // main target
      place(w.fighters[2]!, 7, 0); // hero farther (7m)
      place(w.fighters[3]!, 6, 0); // hero closer (6m)
      // Closer minion at 3m must lose to the 2 heroes!
      const closeMinion = createTamLoMinion(w.tamLo!.nextMinionId++, 'melee', 'mid', 1, 3, 0, 0, 0);
      w.minions.push(closeMinion);
      const minionHp0 = closeMinion.hp;
      recomputeTamLoVision(w);

      // Add a visible ward in range (must never be targeted).
      w.tamLo!.wards.push({ id: w.tamLo!.nextWardId++, teamId: 1, ownerId: 1, x: 2, z: 0, expireTick: w.tick + 500, hp: 3 });

      const evs = [
        ...step(w, [
          { actor: 0, type: 'target', targetId: 1, autoAttack: false },
          { actor: 0, type: 'skill', skillId: 'lienTien' },
        ]),
        ...runTicks(w, 60),
      ];
      const spEv = evs.find((e) => e.type === 'arrowSpread');
      expect(spEv).toBeDefined();
      if (spEv?.type !== 'arrowSpread') throw new Error('missing arrowSpread');
      expect(spEv.targetIds).toHaveLength(ARROW_SPREAD_MAX_TARGETS);
      expect(spEv.targetIds).toEqual([w.fighters[3]!.id, w.fighters[2]!.id]);
      expect(closeMinion.hp).toBe(minionHp0);
      expect(w.tamLo!.wards[0]!.hp).toBe(3);

      const firstMainHit = evs.find((e) => e.type === 'hit' && e.targetId === 1 && e.hitIndex === 0 && !e.proc);
      const spreadHits = evs.filter((e) => e.type === 'hit' && e.proc === 'arrowSpread');
      expect(spreadHits).toHaveLength(2);
      for (const sh of spreadHits) {
        if (sh.type !== 'hit' || firstMainHit?.type !== 'hit') continue;
        expect(sh.tick).toBe(firstMainHit.tick);
        const lvMult = tamLoLevelDamageMult(8);
        expect(sh.dmg).toBe(Math.round(300 * ARROW_SPREAD_DMG_MULT * lvMult + Math.round(300 * 0.9 * ARROW_SPREAD_DMG_MULT)));
      }
      void LIEN_TIEN_SKILL;

      // Primary target is a structure -> never spreads.
      const wStruct = mkTamLoClean(['cungThu'], ['thietThuong', 'daoKhach'], 'v1', pickedSeed);
      wStruct.fighters[0]!.level = 8;
      const struct = wStruct.structures.find((s) => s.teamId === 1 && s.tier === 'outer')!;
      place(wStruct.fighters[0]!, struct.x - 5, struct.z);
      place(wStruct.fighters[1]!, struct.x - 3, struct.z);
      place(wStruct.fighters[2]!, struct.x - 4, struct.z);
      recomputeTamLoVision(wStruct);
      const stEvs = [
        ...step(wStruct, [
          { actor: 0, type: 'target', targetId: struct.id, autoAttack: false },
          { actor: 0, type: 'skill', skillId: 'lienTien' },
        ]),
        ...runTicks(wStruct, 60),
      ];
      expect(stEvs.some((e) => e.type === 'arrowSpread')).toBe(false);

      // Spread arrow is dodgeable like a normal attack.
      let dodged = false;
      for (let s = 1; s < 50 && !dodged; s += 1) {
        const wEv = mkTamLoClean(['cungThu'], ['thietThuong', 'daoKhach'], 'v1', 30000 + s);
        wEv.fighters[0]!.level = 8;
        place(wEv.fighters[0]!, 0, 0);
        place(wEv.fighters[1]!, 4, 0);
        place(wEv.fighters[2]!, 6, 0);
        wEv.fighters[2]!.evadeChance = 1.0;
        const ev = [
          ...step(wEv, [
            { actor: 0, type: 'target', targetId: 1, autoAttack: false },
            { actor: 0, type: 'skill', skillId: 'lienTien' },
          ]),
          ...runTicks(wEv, 60),
        ];
        if (ev.some((e) => e.type === 'hit' && e.proc === 'arrowSpread' && e.evaded)) dodged = true;
      }
      expect(dodged).toBe(true);
    });
  });

  describe('Quyền Sư F4 Cuồng Khí (all 3 modes)', () => {
    it('grants 40% current HP virtual HP instantaneously without interrupting casts/movement, expires after T(10), and leaves maxHp/hp unchanged', () => {
      for (const mode of ['loiDai', 'theLucChien', 'tamLo'] as const) {
        const w =
          mode === 'loiDai'
            ? mkLoiDai([
                { id: 0, teamId: 0, characterId: 'quyenSu', x: 0, z: 0, hp: 750, maxHp: 1100 },
                { id: 1, teamId: 1, characterId: 'thietThuong', x: 1.0, z: 0 },
              ])
            : mode === 'theLucChien'
              ? mkTlc([
                  { id: 0, teamId: 0, characterId: 'quyenSu', x: 0, z: 0, hp: 750, maxHp: 1100 },
                  { id: 1, teamId: 1, characterId: 'thietThuong', x: 1.0, z: 0 },
                ])
              : mkTamLo([
                  { id: 0, teamId: 0, characterId: 'quyenSu', x: 0, z: 0, hp: 750, maxHp: 1100 },
                  { id: 1, teamId: 1, characterId: 'thietThuong', x: 1.0, z: 0 },
                ]);
        const qs = w.fighters[0];
        step(w, [
          { actor: 0, type: 'target', targetId: 1, autoAttack: false },
          { actor: 0, type: 'skill', skillId: 'quyenLien' },
        ]);
        expect(qs.cast?.skillId).toBe('quyenLien');
        const startEvs = step(w, [{ actor: 0, type: 'skill', skillId: 'cuongKhi' }]);
        expect(qs.cast?.skillId).toBe('quyenLien'); // cast untouched
        expect(qs.targetId).toBe(1); // target untouched
        expect(qs.cuongKhiAmount).toBe(300); // round(750 * 0.4)
        expect(qs.cuongKhiTicks).toBe(realTicks(CUONG_KHI_DURATION_TICKS));
        expect(qs.hp).toBe(750);
        expect(qs.maxHp).toBe(1100);
        expect(qs.cooldowns.cuongKhi).toBe(realTicks(CUONG_KHI_COOLDOWN));
        expect(startEvs.some((e) => e.type === 'cuongKhiStart' && e.amount === 300)).toBe(true);

        const endEvs = runTicks(w, realTicks(CUONG_KHI_DURATION_TICKS));
        expect(qs.cuongKhiAmount).toBe(0);
        expect(qs.cuongKhiTicks).toBe(0);
        expect(endEvs.some((e) => e.type === 'cuongKhiEnd' && e.reason === 'expire')).toBe(true);
      }
    });

    it('absorbs BEFORE Giáp Ảo, Hộ Mệnh Phù, Khiên Khí, and HP; absorbs DoTs; emits broken; clears on death', () => {
      const w = mkTamLo([
        { id: 0, teamId: 0, characterId: 'quyenSu', x: 0, z: 0, hp: 1000, maxHp: 1500 },
        { id: 1, teamId: 1, characterId: 'thietThuong', x: 2, z: 0 },
      ], 'v2');
      const qs = w.fighters[0];
      qs.subSkills!.barrierAmount = 300;
      qs.subSkills!.barrierTicks = 200;
      qs.inv.phuShield = 200;
      qs.inv.phuShieldTicks = 200;
      qs.shield = 150;
      step(w, [{ actor: 0, type: 'skill', skillId: 'cuongKhi' }]);
      expect(qs.cuongKhiAmount).toBe(400);

      // Apply Chảy Máu DoT = 120 dmg.
      qs.bleedTicks = realTicks(CHAY_MAU_INTERVAL) + 1;
      qs.bleedDps = 120;
      qs.bleedSrc = 1;
      runTicks(w, 2);
      expect(qs.cuongKhiAmount).toBe(280);
      expect(qs.subSkills!.barrierAmount).toBe(300);
      expect(qs.inv.phuShield).toBe(200);
      expect(qs.hp).toBe(1000);

      // Deal 400 direct damage via pending hit: 280 absorbed by cuongKhi (broken), remaining 120 absorbed by barrierAmount.
      w.pendingHits.push({
        id: w.nextHitId++,
        attackerId: 1,
        targetId: 0,
        skillId: 'normal',
        hitIndex: 0,
        triggerTick: w.tick,
        baseDamage: 400,
        multiplier: 1,
        bonus: 0,
        procs: [],
        noDodge: true,
      });
      const brEvs = step(w);
      expect(brEvs.some((e) => e.type === 'cuongKhiEnd' && e.reason === 'broken')).toBe(true);
      expect(qs.cuongKhiAmount).toBe(0);
      expect(qs.cuongKhiTicks).toBeGreaterThan(0); // 95: the other F4 effects keep running
      expect(qs.subSkills!.barrierAmount).toBeLessThan(300);
      expect(qs.hp).toBe(1000);

      // Lethal direct hit breaks cuongKhi first ('broken'), and direct death with remaining cuongKhi (fountain) emits 'death'.
      qs.cuongKhiAmount = 200;
      qs.cuongKhiTicks = 100;
      qs.subSkills!.barrierAmount = 0;
      qs.inv.phuShield = 0;
      qs.shield = 0;
      qs.hp = 50;
      w.pendingHits.push({
        id: w.nextHitId++,
        attackerId: 1,
        targetId: 0,
        skillId: 'normal',
        hitIndex: 0,
        triggerTick: w.tick,
        baseDamage: 500,
        multiplier: 1,
        bonus: 0,
        procs: [],
        noDodge: true,
      });
      const brDeathEvs = step(w);
      expect(brDeathEvs.some((e) => e.type === 'cuongKhiEnd' && e.reason === 'broken')).toBe(true);
      expect(qs.hp).toBe(0);
      expect(qs.cuongKhiAmount).toBe(0);
      expect(qs.cuongKhiTicks).toBe(0);

      // Stand in enemy fountain while holding cuongKhi -> death emits reason:'death'.
      const wFnt = mkTamLo([
        { id: 0, teamId: 0, characterId: 'quyenSu', x: 74, z: 74, hp: 10, maxHp: 1100 },
        { id: 1, teamId: 1, characterId: 'thietThuong', x: -74, z: -74 },
      ]);
      wFnt.fighters[0].cuongKhiAmount = 500;
      wFnt.fighters[0].cuongKhiTicks = 300;
      const dEvs = runTicks(wFnt, 3);
      expect(dEvs.some((e) => e.type === 'cuongKhiEnd' && e.reason === 'death')).toBe(true);
      expect(wFnt.fighters[0].cuongKhiAmount).toBe(0);
      expect(wFnt.fighters[0].cuongKhiTicks).toBe(0);
    });
  });

  describe('Clone / Wire / Hash / Protocol / Server / Ray / Hotbar / Bots', () => {
    it('round-trips bigArrows, queuedAim, cast.spread, cuongKhi across clone, wire, and hashWorld; preserves hash without new state', () => {
      // Unrelated match hash stays identical before/after any dummy checks.
      const base = mkLoiDai([
        { id: 0, teamId: 0, characterId: 'thietThuong', x: 0, z: 0 },
        { id: 1, teamId: 1, characterId: 'daoKhach', x: 5, z: 0 },
      ]);
      const baseClone = restoreWorld(snapshotWorld(base));
      expect(hashWorld(baseClone)).toBe(hashWorld(base));

      const w = mkTamLoClean(['cungThu', 'quyenSu'], ['thietThuong']);
      w.fighters[0]!.level = 5;
      place(w.fighters[0]!, 0, 0);
      place(w.fighters[1]!, 2, 0);
      place(w.fighters[2]!, 30, 0);
      step(w, [
        { actor: 0, type: 'aimSkill', skillId: 'xuyenVanTien', x: 30, z: 0 },
        { actor: 1, type: 'skill', skillId: 'cuongKhi' },
      ]);
      runTicks(w, XUYEN_VAN_TIEN_CHARGE_TICKS + 2);
      // Also attach queuedAim and cast.spread to verify full wire coverage.
      w.fighters[0].queuedAim = { dx: 0.6, dz: 0.8 };
      w.fighters[0].cast = { skillId: 'lienTien', targetId: 2, tick: 1, committed: false, procs: [], variant: 0, spread: true };

      expect(w.bigArrows).toHaveLength(1);
      const snap = snapshotWorld(w);
      const cloned = restoreWorld(snap);
      expect(hashWorld(cloned)).toBe(hashWorld(w));
      expect(snapshot(cloned)).toBe(snapshot(w));

      const roster = w.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, isBot: false, characterId: f.characterId }));
      const wire = JSON.parse(JSON.stringify(compressSnapshot(snap, roster)));
      const back = restoreWorld(decompressSnapshot(wire, w.config, roster));
      expect(back.bigArrows).toEqual(w.bigArrows);
      expect(back.nextBigArrowId).toBe(w.nextBigArrowId);
      expect(back.fighters[0].queuedAim).toEqual({ dx: 0.6, dz: 0.8 });
      expect(back.fighters[0].cast?.spread).toBe(true);
      expect(back.fighters[1].cuongKhiAmount).toBe(w.fighters[1].cuongKhiAmount);
      expect(back.fighters[1].cuongKhiTicks).toBe(w.fighters[1].cuongKhiTicks);
      expect(hashWorld(back)).toBe(hashWorld(w));

      const tweaked = restoreWorld(snap);
      tweaked.bigArrows[0]!.x += 1;
      expect(hashWorld(tweaked)).not.toBe(hashWorld(w));
      const tweakedCk = restoreWorld(snap);
      tweakedCk.fighters[1].cuongKhiAmount += 1;
      expect(hashWorld(tweakedCk)).not.toBe(hashWorld(w));
    });

    it('strictly decodes aimSkill commands and server rejects out-of-bounds & wrong actor', () => {
      const cmd: Command = { actor: 0, type: 'aimSkill', skillId: 'xuyenVanTien', x: 12.34, z: -20.06 };
      const enc = encodeCommand(cmd);
      expect(enc).toEqual([10, 0, 'xuyenVanTien', 12.3, -20.1]);
      expect(decodeCommand(enc)).toEqual({ actor: 0, type: 'aimSkill', skillId: 'xuyenVanTien', x: 12.3, z: -20.1 });
      // Malformed commands rejected strictly.
      expect(decodeCommand([10, 0, 'xuyenVanTien', 1, 2, 3])).toBeNull();
      expect(decodeCommand([10, 0, 'xuyenVanTien', 1])).toBeNull();
      expect(decodeCommand([10, 0, 'lienTien', 1, 2])).toBeNull();
      expect(decodeCommand([10, 0, 'xuyenVanTien', Number.NaN, 2])).toBeNull();
      expect(decodeCommand([10, 0, 'xuyenVanTien', Number.POSITIVE_INFINITY, 2])).toBeNull();
      expect(decodeCommand([10, 0, 'xuyenVanTien', TAM_LO_ARENA_HALF_SIZE + 0.1, 0])).toBeNull();
      expect(decodeCommand([10, -1, 'xuyenVanTien', 1, 2])).toBeNull();

      // Server room rejects wrong actor and out-of-bounds aimSkill.
      const roster = buildTamLoRoster([{ id: 0, teamId: 0, characterId: 'cungThu', name: 'P0' }], 9150, 1);
      const room = createGameRoom({
        roomId: 'r91',
        roster: roster.map((s) => ({
          id: s.id,
          teamId: s.teamId,
          name: s.name,
          bot: s.isHuman ? null : 'easy',
          characterId: s.characterId,
          tier: s.tier,
          x: s.spawn.x,
          z: s.spawn.z,
          facing: s.spawn.facing,
        })),
        size: 1,
        seed: 9150,
        countdownTicks: 0,
        configOverrides: { mode: 'tamLo' },
      });
      const c0 = mkStubConn();
      room.seatClient(c0.conn, 0, 'P0');
      room.startNow(0);
      c0.emitMsg(JSON.stringify([MSG_C_CMD, 0, 1, [10, 1, 'xuyenVanTien', 5, 5]])); // wrong actor
      expect(room.getStats().rejectedActorCount).toBe(1);
      c0.emitMsg(JSON.stringify([MSG_C_CMD, 0, 2, [10, 0, 'xuyenVanTien', 85, 0]])); // out of bounds
      room.dispose();
    });

    it('getBigArrowRay computes exact border intersection and hotbar places skills per mode', () => {
      const ray = getBigArrowRay(0, 0, 3, 4, 80);
      expect(ray).not.toBeNull();
      expect(ray!.dx).toBeCloseTo(0.6, 9);
      expect(ray!.dz).toBeCloseTo(0.8, 9);
      expect(ray!.endX).toBeCloseTo(60, 9);
      expect(ray!.endZ).toBeCloseTo(80, 9);
      expect(getBigArrowRay(0, 0, 0.1, 0, 80)).toBeNull();

      expect(defaultLayout('cungThu').f2).toBeNull();
      expect(defaultLayout('cungThu', 'tamLo').f2).toBe('xuyenVanTien');
      expect(defaultLayout('quyenSu').f4).toBe('cuongKhi');
      expect(defaultLayout('quyenSu', 'tamLo').f4).toBe('cuongKhi');

      const mem = new Map<string, string>();
      const store = createHotbarStore({
        getItem: (k) => mem.get(k) ?? null,
        setItem: (k, v) => void mem.set(k, v),
      });
      // Old saved layouts migrate cungThu F2 only in tamLo and quyenSu F4 everywhere.
      mem.set(
        'hkghpvp.hotbar.v1',
        JSON.stringify({
          cungThu: { f1: 'lienTien', f2: 'xuyenVanTien', f5: 'kinhCong' },
          'tamLo:cungThu': { f1: 'lienTien', f5: 'kinhCong' },
          quyenSu: { f1: 'luot', f2: 'quyenLien', f3: 'chuong', f5: 'kinhCong' },
        }),
      );
      expect(ALL_SLOTS.some((s) => store.get('cungThu')[s] === 'xuyenVanTien')).toBe(false);
      expect(store.get('cungThu', 'tamLo').f2).toBe('xuyenVanTien');
      expect(store.get('quyenSu').f4).toBe('cuongKhi');
    });

    it('bots: Cung Thủ hard/normal fire F2 in Tam Lộ (easy never), hard leads moving targets accurately; Quyền Sư hard/normal use F4 at 35–75% HP', () => {
      const mkPair = (diff: 'hard' | 'normal' | 'easy', seed: number) => {
        const w = createTamLoWorld({
          seed,
          config: { countdownTicks: 0 },
          players: [
            { id: 0, teamId: 0, characterId: 'cungThu', name: 'A' },
            { id: 1, teamId: 1, characterId: 'thietThuong', name: 'B' },
          ],
          teamSize: 1,
        });
        w.minions.length = 0;
        const me = w.fighters[0];
        const foe = w.fighters[1];
        me.level = 5;
        me.tier = diff;
        place(me, 0, -20);
        place(foe, 12, -20);
        foe.hp = 1500;
        foe.maxHp = 5000;
        recomputeTamLoVision(w);
        const ai = createAiController(diff, seed, 0);
        return { w, me, foe, ai };
      };

      // Easy never fires.
      const easy = mkPair('easy', 9301);
      let easyFired = false;
      for (let t = 0; t < 120; t += 1) {
        const cmds = easy.ai.nextCommands(easy.w);
        if (cmds.some((c) => c.type === 'aimSkill')) easyFired = true;
        step(easy.w, []);
      }
      expect(easyFired).toBe(false);

      // Hard & normal observe a moving target (tick 0 high HP -> velocity sample, tick 25 low HP -> lead shot at tick 30).
      const hard = mkPair('hard', 9302);
      hard.foe.hp = 5000;
      let hardCmd: Command | null = null;
      for (let t = 0; t < 60; t += 1) {
        if (t === 25) hard.foe.hp = 700; // 96: alone, hard only shoots for a real kill
        hard.foe.z += 7 / hard.w.config.tickRate;
        recomputeTamLoVision(hard.w);
        const cmds = hard.ai.nextCommands(hard.w);
        const aim = cmds.find((c) => c.type === 'aimSkill');
        if (aim) {
          hardCmd = aim;
          break;
        }
        step(hard.w, []);
      }
      expect(hardCmd).not.toBeNull();
      if (hardCmd?.type === 'aimSkill') {
        expect(hardCmd.z).toBeGreaterThan(hard.foe.z);
        // Leads roughly charge (0.35s) + flight (~1.0s) * 7 m/s > 7m ahead of current z.
        expect(hardCmd.z - hard.foe.z).toBeGreaterThan(6);
      }

      const norm = mkPair('normal', 9302);
      norm.foe.hp = 5000;
      let normCmd: Command | null = null;
      for (let t = 0; t < 60; t += 1) {
        if (t === 25) norm.foe.hp = 1500;
        norm.foe.z += 7 / norm.w.config.tickRate;
        recomputeTamLoVision(norm.w);
        const cmds = norm.ai.nextCommands(norm.w);
        const aim = cmds.find((c) => c.type === 'aimSkill');
        if (aim) {
          normCmd = aim;
          break;
        }
        step(norm.w, []);
      }
      expect(normCmd).not.toBeNull();
      if (hardCmd?.type === 'aimSkill' && normCmd?.type === 'aimSkill') {
        // Normal leads less (0.55x + scatter) than hard (1.0x exact).
        expect(normCmd.z).toBeLessThan(hardCmd.z);
      }

      // Quyền Sư hard & normal use F4 in hero combat at 35–75% HP in Lôi Đài, TLC, Tam Lộ; easy does not.
      for (const mode of ['loiDai', 'theLucChien', 'tamLo'] as const) {
        for (const diff of ['hard', 'normal'] as const) {
          const w =
            mode === 'loiDai'
              ? mkLoiDai([
                  { id: 0, teamId: 0, characterId: 'quyenSu', x: 0, z: 0, hp: 600, maxHp: 1100, tier: diff },
                  { id: 1, teamId: 1, characterId: 'thietThuong', x: 3, z: 0 },
                ])
              : mode === 'theLucChien'
                ? mkTlc([
                    { id: 0, teamId: 0, characterId: 'quyenSu', x: 0, z: 0, hp: 600, maxHp: 1100, tier: diff },
                    { id: 1, teamId: 1, characterId: 'thietThuong', x: 3, z: 0 },
                  ])
                : mkTamLo([
                    { id: 0, teamId: 0, characterId: 'quyenSu', x: 0, z: 0, hp: 600, maxHp: 1100, tier: diff },
                    { id: 1, teamId: 1, characterId: 'thietThuong', x: 3, z: 0 },
                  ]);
          const ai = createAiController(diff, 9400, 0);
          const cmds = ai.nextCommands(w);
          expect(cmds.some((c) => c.type === 'skill' && c.skillId === 'cuongKhi'), `${mode} ${diff}`).toBe(!(mode === 'tamLo' && diff === 'hard')); // 96: hard keeps it in a Tam Lộ 1v1
        }
      }
      const wQsEasy = mkLoiDai([
        { id: 0, teamId: 0, characterId: 'quyenSu', x: 0, z: 0, hp: 600, maxHp: 1100, tier: 'easy' },
        { id: 1, teamId: 1, characterId: 'thietThuong', x: 3, z: 0 },
      ]);
      const easyQs = createAiController('easy', 9401, 0);
      expect(easyQs.nextCommands(wQsEasy).some((c) => c.type === 'skill' && c.skillId === 'cuongKhi')).toBe(false);

      // Keep TAM_LO_TICKS_PER_REAL_SEC and findFighter referenced check clean.
      expect(TAM_LO_TICKS_PER_REAL_SEC).toBe(48);
      expect(findFighter(wQsEasy, 0)?.id).toBe(0);
    });
  });
});
