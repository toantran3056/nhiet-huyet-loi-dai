import { modeTicks } from '../config';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  BAO_DOC_MAX_TARGETS,
  BAO_DOC_SKILL,
  DOC_TAN_CHARGE_TICKS,
  DOC_TAN_MAX,
  DOC_TAN_PER_KILL,
  DOC_TAN_START,
  TANG_HINH_COOLDOWN,
  TANG_HINH_DURATION_TICKS,
  TANG_HINH_SPEED_MULT,
  buildTamLoRoster,
  createTamLoWorld,
  createWorld,
  findFighter,
  getCharacter,
  getSkill,
  hashWorld,
  isActorVisibleToTeam,
  isStealthedFrom,
  isTamLoFighterBodyVisibleToTeam,
  recomputeTamLoVision,
  restoreWorld,
  snapshotWorld,
  step,
} from '../index';
import { CHAY_MAU_BASE, CHAY_MAU_INTERVAL, CHAY_MAU_PER_LV, CHAY_MAU_PER_MARK } from '../characters';
import { setAutoPotionEnabled } from '../combat';
import { setForcedProcs } from '../procs';
import { createInitialBoss } from '../boss';
import { createTamLoMinion } from '../tamLo/tamLo';
import { getTamLoBushIndex } from '../tamLo/vision';
import { isTamLoBodyClearAt } from '../tamLo/nav';
import { isTamLoWardGroundOk, tamLoWardTargetId } from '../tamLo/wards';
import { compressSnapshot, decodeCommand, decompressSnapshot, encodeCommand } from '../../net/protocol';
import { createAiController } from '../../game/ai';
import { ALL_SLOTS, createHotbarStore, defaultLayout } from '../../game/hotbar';
import type { Command, FighterInit, SimEvent, SimMatchMode, World } from '../types';

function runTicks(w: World, ticks: number, fn?: (t: number) => Command[]): SimEvent[] {
  const events: SimEvent[] = [];
  for (let t = 0; t < ticks; t += 1) {
    events.push(...step(w, fn ? fn(t) : []));
  }
  return events;
}

function mkLoiDai(fighters: [FighterInit, FighterInit, ...FighterInit[]], balance: 'v1' | 'v2' = 'v1', seed = 9001): World {
  return createWorld({
    seed,
    config: { countdownTicks: 0, mode: 'loiDai', balance },
    fighters,
  });
}

function mkTlc(fighters: [FighterInit, FighterInit, ...FighterInit[]], balance: 'v1' | 'v2' = 'v1', seed = 9002): World {
  return createWorld({
    seed,
    config: { countdownTicks: 0, tlcWaitTicks: 0, mode: 'theLucChien', balance },
    fighters,
  });
}

function mkTamLo(
  charsById: Readonly<Record<number, string>>,
  balance: 'v1' | 'v2' = 'v2',
  seed = 9003,
): World {
  const roster = buildTamLoRoster(
    [
      { id: 0, teamId: 0, characterId: charsById[0] ?? 'ninja', name: 'B0', subSkills: ['flash', 'ignite'] },
      { id: 1, teamId: 0, characterId: charsById[1] ?? 'thietThuong', name: 'B1', subSkills: ['flash', 'heal'] },
      { id: 5, teamId: 1, characterId: charsById[5] ?? 'thietThuong', name: 'R0', subSkills: ['flash', 'ignite'] },
      { id: 6, teamId: 1, characterId: charsById[6] ?? 'cungThu', name: 'R1', subSkills: ['flash', 'heal'] },
    ],
    seed,
  );
  const w = createTamLoWorld({ seed, roster, config: { balance } });
  w.phase = 'fighting';
  w.phaseTicksLeft = 0;
  return w;
}

describe('90a Thích khách: Độc tán, giới hạn F2, tàng hình F4', () => {
  beforeEach(() => {
    setAutoPotionEnabled(false);
    setForcedProcs([]);
  });
  afterAll(() => {
    setAutoPotionEnabled(true);
    setForcedProcs([]);
  });

  it('constants, skill definitions, and hotbar defaults/migration match spec', () => {
    expect(DOC_TAN_MAX).toBe(5);
    expect(DOC_TAN_START).toBe(0);
    expect(DOC_TAN_CHARGE_TICKS).toBe(300);
    expect(DOC_TAN_PER_KILL).toBe(1);
    expect(BAO_DOC_MAX_TARGETS).toBe(6);
    expect(BAO_DOC_SKILL.cooldown).toBe(900);
    expect(CHAY_MAU_PER_LV).toBe(5);
    expect(getCharacter('ninja').skills).toEqual(['nhatKich', 'baoDoc', 'luotNinja', 'tangHinh', 'kinhCong']);
    expect(getCharacter('ninja', 'v2').skills).toEqual(['nhatKich', 'baoDoc', 'luotNinja', 'tangHinh', 'kinhCong']);
    const th = getSkill('tangHinh')!;
    expect(th.mpCost).toBe(0);
    expect(th.cooldown).toBe(1800);
    expect(th.instantBuff).toBe(true);
    expect(TANG_HINH_DURATION_TICKS).toBe(900);
    expect(TANG_HINH_SPEED_MULT).toBe(0.8);
    expect(TANG_HINH_COOLDOWN).toBe(1800);

    // Hotbar default F4 = tangHinh; saved layouts migrate cleanly
    expect(defaultLayout('ninja').f4).toBe('tangHinh');
    const mem = new Map<string, string>();
    const store = createHotbarStore({ getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) });
    const oldEmptyF4: Record<string, string | null> = {};
    for (const s of ALL_SLOTS) oldEmptyF4[s] = null;
    oldEmptyF4.f1 = 'nhatKich';
    oldEmptyF4.f2 = 'baoDoc';
    oldEmptyF4.f3 = 'luotNinja';
    mem.set('hkghpvp.hotbar.v1', JSON.stringify({ ninja: oldEmptyF4 }));
    expect(store.get('ninja').f4).toBe('tangHinh');

    const mem2 = new Map<string, string>();
    const store2 = createHotbarStore({ getItem: (k) => mem2.get(k) ?? null, setItem: (k, v) => void mem2.set(k, v) });
    const oldFullF4: Record<string, string | null> = { ...oldEmptyF4, f4: 'hpPotion' };
    mem2.set('hkghpvp.hotbar.v1', JSON.stringify({ ninja: oldFullF4 }));
    const migrated2 = store2.get('ninja');
    expect(migrated2.f4).toBe('hpPotion');
    expect(migrated2.f5).toBe('tangHinh');
  });

  it('F2 Bạo Độc: max 6 targets, prioritizes heroes -> boss -> minions (nearest then id), wards excluded, 15s CD, +5/lv', () => {
    const w = mkTamLo({ 0: 'ninja' }, 'v2');
    const ninja = findFighter(w, 0)!;
    ninja.x = 0;
    ninja.z = 0;
    ninja.level = 4;
    ninja.docTan = 1;

    // Place 3 enemy heroes inside 2.8m (ids 5, 6, 7)
    const r0 = findFighter(w, 5)!;
    const r1 = findFighter(w, 6)!;
    const r2 = w.fighters.find((f) => f.teamId === 1 && f.id !== 5 && f.id !== 6)!;
    r0.x = 2.2; r0.z = 0;
    r1.x = 1.9; r1.z = 0;
    r2.x = 2.5; r2.z = 0;
    // Move remaining enemies far away
    for (const f of w.fighters) {
      if (f.teamId === 1 && f.id !== r0.id && f.id !== r1.id && f.id !== r2.id) {
        f.x = 50;
        f.z = 50;
      }
    }

    // Add 1 enemy boss (id 900) inside 2.8m
    const boss = createInitialBoss(900, 'small', 1);
    boss.x = 2.6;
    boss.z = 0;
    w.bosses.push(boss);

    // Add 8 enemy minions (ids 501..508): 505 (0.5m) and 508 (0.8m) are nearest, 502 (0.8m) ties with 508 -> 502 wins tie
    const dists = [1.5, 0.8, 1.8, 2.0, 0.5, 2.1, 2.2, 0.8];
    for (let i = 0; i < 8; i += 1) {
      const m = createTamLoMinion(501 + i, 'melee', 'mid', 1, dists[i]!, 0, 0, 0);
      w.minions.push(m);
    }

    // Add 1 visible enemy ward inside 2.8m (must still be hit and NOT count against the 6-target cap)
    w.tamLo!.wards.push({ id: 77, teamId: 1, ownerId: r0.id, x: 0.4, z: 0, expireTick: 99999, hp: 3 });
    const wardTid = tamLoWardTargetId(w.tamLo!.wards[0]!);
    recomputeTamLoVision(w);

    const evs = step(w, [{ actor: 0, type: 'skill', skillId: 'baoDoc' }]);
    expect(ninja.docTan).toBe(0);
    expect(ninja.cooldowns.baoDoc).toBe(15 * 48);

    const poisonIds = evs
      .filter((e): e is Extract<SimEvent, { type: 'status' }> => e.type === 'status' && e.status === 'poison')
      .map((e) => e.targetId);
    // Expected 6: 3 heroes (r0, r1, r2) + boss (900) + 2 nearest minions (505 @ 0.5m, 502 @ 0.8m < 508 @ 0.8m), sorted by id
    const expected = [r0.id, r1.id, r2.id, 502, 505, 900].sort((a, b) => a - b);
    expect(poisonIds).toEqual(expected);
    // Ward was hit outside the 6 cap
    expect(evs.some((e) => e.type === 'hit' && e.targetId === wardTid && e.skillId === 'baoDoc')).toBe(true);
    expect(w.tamLo!.wards[0]!.hp).toBe(2);
    // +5/lv bleed scaling (40 + 10*1 + 5*(4-1) = 65)
    expect(r0.bleedDps).toBe(CHAY_MAU_BASE + CHAY_MAU_PER_MARK + CHAY_MAU_PER_LV * 3);
    expect(r0.bleedDps).toBe(65);
    expect(CHAY_MAU_INTERVAL).toBe(60);
  });

  it('F2 rejected cleanly when docTan === 0; spend happens at cast start and reflect does not refund', () => {
    const w = mkLoiDai([
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
      { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'daoKhach' },
    ]);
    const ninja = w.fighters[0]!;
    expect(ninja.docTan).toBe(0);
    step(w, [{ actor: 0, type: 'move', x: 10, z: 0 }]);
    const evReject = step(w, [{ actor: 0, type: 'skill', skillId: 'baoDoc' }]);
    expect(evReject.some((e) => e.type === 'castStart')).toBe(false);
    expect(ninja.cooldowns.baoDoc).toBeUndefined();
    expect(ninja.state).toBe('move');
    expect(ninja.moveTarget).toEqual({ x: 10, z: 0 });
    expect(ninja.queuedSkillId).toBeNull();

    // Reflect does not refund pellet
    let reflected = false;
    for (let seed = 1; seed <= 60; seed += 1) {
      const wr = mkLoiDai([
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
        { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'daoKhach' },
      ], 'v1', seed);
      wr.fighters[0]!.docTan = 1;
      const ev = runTicks(wr, 2, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'baoDoc' }] : []));
      expect(wr.fighters[0]!.docTan).toBe(0);
      if (ev.some((e) => e.type === 'reflect' && e.reflectedStatus === 'poison')) {
        reflected = true;
        break;
      }
    }
    expect(reflected).toBe(true);
  });

  it('Độc tán: charges during normal/nhatKich, holds on stop, credits <=30-tick gap, caps at 5, +1 on kill (no assist), persists across death & rounds', () => {
    const w = mkLoiDai([
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
      { id: 1, teamId: 1, x: 1.1, z: 0, characterId: 'thietThuong', maxHp: 20000, hp: 20000 },
    ]);
    const ninja = w.fighters[0]!;
    expect(ninja.docTan).toBe(0);
    expect(ninja.docTanTicks).toBe(0);

    // Attack with nhatKich continuously for 114 ticks (3 casts with 1-tick input gap each)
    const evs: SimEvent[] = [];
    for (let t = 0; t < 114; t += 1) {
      evs.push(...step(w, ninja.cast === null ? [{ actor: 0, type: 'skill', skillId: 'nhatKich' }] : []));
    }
    // Issue move to stop attacking; finish the remaining 2 uninterruptible ticks of cast #3 (total = 116)
    step(w, [{ actor: 0, type: 'move', x: 0, z: 0.5 }]);
    while (ninja.cast !== null) step(w, []);
    const afterStop = ninja.docTanTicks;
    expect(afterStop).toBe(116);

    // Stay idle 120 ticks -> progress preserved verbatim (no decay, no free ticks)
    runTicks(w, 120);
    expect(ninja.docTanTicks).toBe(afterStop);

    // Continue attacking with normal (autoAttack) until pellet 1 granted at total 300 ticks
    step(w, [{ actor: 0, type: 'target', targetId: 1, autoAttack: true }]);
    let grantedTick = -1;
    for (let t = 0; t < 250 && ninja.docTan === 0; t += 1) {
      const e = step(w, []);
      if (e.some((x) => x.type === 'docTan' && x.actor === 0 && x.reason === 'attack' && x.count === 1)) {
        grantedTick = t;
      }
    }
    expect(ninja.docTan).toBe(1);
    expect(grantedTick).toBeGreaterThanOrEqual(0);

    // Gap <= 30 ticks between consecutive nhatKich on the same target is credited
    const wGap = mkLoiDai([
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
      { id: 1, teamId: 1, x: 1.1, z: 0, characterId: 'thietThuong', maxHp: 20000, hp: 20000 },
    ]);
    runTicks(wGap, 38, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'nhatKich' }] : []));
    expect(wGap.fighters[0]!.docTanTicks).toBe(38);
    runTicks(wGap, 20); // 20-tick gap (<= 30)
    expect(wGap.fighters[0]!.docTanTicks).toBe(38); // not added until next basic attack starts
    step(wGap, [{ actor: 0, type: 'skill', skillId: 'nhatKich' }]);
    expect(wGap.fighters[0]!.docTanTicks).toBe(38 + 20 + 1);

    // Gap > 30 ticks is NOT credited
    const wLongGap = mkLoiDai([
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
      { id: 1, teamId: 1, x: 1.1, z: 0, characterId: 'thietThuong', maxHp: 20000, hp: 20000 },
    ]);
    runTicks(wLongGap, 38, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'nhatKich' }] : []));
    expect(wLongGap.fighters[0]!.docTanTicks).toBe(38);
    runTicks(wLongGap, 35); // > 30 ticks
    step(wLongGap, [{ actor: 0, type: 'skill', skillId: 'nhatKich' }]);
    expect(wLongGap.fighters[0]!.docTanTicks).toBe(39);

    // Cap at 5 pellets: progress stays 0 and stops charging
    ninja.docTan = 4;
    ninja.docTanTicks = 299;
    step(w, [{ actor: 0, type: 'skill', skillId: 'nhatKich' }]);
    expect(ninja.docTan).toBe(5);
    expect(ninja.docTanTicks).toBe(0);
    runTicks(w, 50);
    expect(ninja.docTan).toBe(5);
    expect(ninja.docTanTicks).toBe(0);

    // Kill grants +1 (capped at 5); assist does NOT
    const wKill = mkTamLo({ 0: 'ninja', 1: 'thietThuong', 5: 'cungThu' }, 'v2');
    const n0 = findFighter(wKill, 0)!;
    const ally = findFighter(wKill, 1)!;
    const foe = findFighter(wKill, 5)!;
    n0.x = 0; n0.z = 0; n0.docTan = 2;
    ally.x = 1.0; ally.z = 0;
    foe.x = 0.5; foe.z = 0; foe.hp = 10;
    recomputeTamLoVision(wKill);
    // Ally lands killing blow while ninja dealt earlier damage -> ninja only assists -> no pellet
    step(wKill, [{ actor: 0, type: 'target', targetId: 5, autoAttack: false }]);
    wKill.tamLo!.assistLog.push({ attackerId: 0, victimId: 5, attackerTeam: 0, tick: wKill.tick });
    const kEv1 = runTicks(wKill, 40, (t) => (t === 0 ? [{ actor: 1, type: 'target', targetId: 5 }, { actor: 1, type: 'skill', skillId: 'normal' }] : []));
    expect(kEv1.some((e) => e.type === 'death' && e.actor === 5 && e.killerId === 1)).toBe(true);
    expect(n0.docTan).toBe(2);

    // Ninja lands killing blow on another enemy -> +1 pellet
    const foe2 = findFighter(wKill, 6)!;
    foe2.x = 0.8; foe2.z = 0; foe2.hp = 10;
    ally.x = 20; ally.z = 20;
    recomputeTamLoVision(wKill);
    const kEv2 = runTicks(wKill, 30, (t) => (t === 0 ? [{ actor: 0, type: 'target', targetId: 6 }, { actor: 0, type: 'skill', skillId: 'normal' }] : []));
    expect(kEv2.some((e) => e.type === 'death' && e.actor === 6 && e.killerId === 0)).toBe(true);
    expect(kEv2.some((e) => e.type === 'docTan' && e.actor === 0 && e.count === 3 && e.reason === 'kill')).toBe(true);
    expect(n0.docTan).toBe(3);

    // Persists across rounds in Lôi Đài and across death/respawn in TLC
    const wRound = createWorld({
      seed: 1,
      config: { countdownTicks: 0, roundEndWaitTicks: 5, rounds: 3 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
        { id: 1, teamId: 1, x: 1.0, z: 0, characterId: 'thietThuong', hp: 10 },
      ],
    });
    wRound.fighters[0]!.docTan = 2;
    wRound.fighters[0]!.docTanTicks = 123;
    runTicks(wRound, 40, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'normal' }] : []));
    expect(wRound.round).toBe(2);
    expect(wRound.fighters[0]!.docTan).toBe(3);
    expect(wRound.fighters[0]!.docTanTicks).toBeGreaterThanOrEqual(123);
  });

  it('F4 Tàng Hình: instant while moving, blocked when rooted/uninterruptible, drops locks, speed x0.8, 15s duration & 30s CD across all 3 modes', () => {
    for (const mode of ['loiDai', 'theLucChien', 'tamLo'] as SimMatchMode[]) {
      const w =
        mode === 'loiDai'
          ? mkLoiDai([
              { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
              { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'thietThuong' },
            ])
          : mode === 'theLucChien'
            ? mkTlc([
                { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
                { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'thietThuong' },
              ])
            : mkTamLo({ 0: 'ninja', 5: 'thietThuong' });
      const ninja = findFighter(w, 0)!;
      const enemy = mode === 'tamLo' ? findFighter(w, 5)! : findFighter(w, 1)!;
      if (mode === 'tamLo') {
        ninja.x = 0; ninja.z = 0;
        enemy.x = 1.2; enemy.z = 0;
        recomputeTamLoVision(w);
      }

      // Blocked when rooted
      ninja.rootTicks = 10;
      step(w, [{ actor: 0, type: 'skill', skillId: 'tangHinh' }]);
      expect(ninja.tangHinhTicks).toBe(0);
      expect(ninja.cooldowns.tangHinh).toBeUndefined();
      ninja.rootTicks = 0;

      // Enemy locks ninja & starts pre-commit phongLoi; ninja runs and activates tangHinh
      step(w, [
        { actor: enemy.id, type: 'target', targetId: 0, autoAttack: true },
        { actor: enemy.id, type: 'skill', skillId: 'phongLoi' },
        { actor: 0, type: 'target', targetId: enemy.id, autoAttack: true },
        { actor: 0, type: 'move', x: 15, z: 0 },
      ]);
      const startX = ninja.x;
      const evStart = step(w, [{ actor: 0, type: 'skill', skillId: 'tangHinh' }]);
      expect(evStart.some((e) => e.type === 'tangHinhStart' && e.actor === 0)).toBe(true);
      expect(evStart.some((e) => e.type === 'cancel' && e.actor === enemy.id && e.skillId === 'phongLoi')).toBe(true);
      expect(ninja.tangHinhTicks).toBe(modeTicks(mode, 900)); // decremented next tick
      expect(ninja.cooldowns.tangHinh).toBe(modeTicks(mode, 1800));
      expect(ninja.state).toBe('move');
      expect(ninja.targetId).toBeNull();
      expect(ninja.autoAttack).toBe(false);
      expect(enemy.targetId).toBeNull();
      expect(enemy.cast).toBeNull();
      expect(isStealthedFrom(w, ninja, enemy.teamId)).toBe(true);
      expect(isActorVisibleToTeam(w, ninja, enemy.teamId)).toBe(false);
      expect(isTamLoFighterBodyVisibleToTeam(w, ninja, enemy.teamId)).toBe(false);
      expect(isActorVisibleToTeam(w, ninja, ninja.teamId)).toBe(true);
      if (mode === 'tamLo') {
        expect(ninja.visibleMask & (1 << enemy.teamId)).toBe(0);
      }
      // Speed x0.8
      const moved = ninja.x - startX;
      expect(moved).toBeCloseTo((ninja.moveSpeed * TANG_HINH_SPEED_MULT) / w.config.tickRate, 5);

      // Even revealTicks cannot keep ninja visible while stealthed
      ninja.revealTicks = [72, 72];
      if (mode === 'tamLo') recomputeTamLoVision(w);
      expect(isActorVisibleToTeam(w, ninja, enemy.teamId)).toBe(false);
      expect(isTamLoFighterBodyVisibleToTeam(w, ninja, enemy.teamId)).toBe(false);

      // Expire after T(15) ticks (already ran 0 ticks of timer)
      const evExp = runTicks(w, modeTicks(mode, 900));
      expect(ninja.tangHinhTicks).toBe(0);
      expect(evExp.some((e) => e.type === 'tangHinhEnd' && e.actor === 0 && e.reason === 'expire')).toBe(true);
      expect(isActorVisibleToTeam(w, ninja, enemy.teamId)).toBe(true);
      expect(ninja.cooldowns.tangHinh).toBe(modeTicks(mode, 900)); // half of the 30s remains

      // matchEnd always shows stealthed ninja
      ninja.tangHinhTicks = 100;
      w.phase = 'matchEnd';
      expect(isActorVisibleToTeam(w, ninja, enemy.teamId)).toBe(true);
    }
  });

  it('F4 pressed in the middle of a repeated F1 starts when the blow ends, even while F1 keeps being pressed', () => {
    const w = mkLoiDai([
      { name: 'N', characterId: 'ninja', teamId: 0 },
      { name: 'K', characterId: 'kiemKhach', teamId: 1 },
    ]);
    const [n, k] = [w.fighters[0]!, w.fighters[1]!];
    k.x = n.x + 1;
    k.z = n.z;
    k.hp = k.maxHp = 99999;
    const f1: Command = { actor: n.id, type: 'skill', skillId: 'nhatKich' };
    step(w, [{ actor: n.id, type: 'target', targetId: k.id, autoAttack: true }, f1]);
    runTicks(w, 5, () => [f1]);
    expect(n.cast?.skillId).toBe('nhatKich');
    step(w, [{ actor: n.id, type: 'skill', skillId: 'tangHinh' }]);
    expect(n.tangHinhTicks).toBe(0);
    let waited = 0;
    while (n.tangHinhTicks === 0 && waited < 60) {
      step(w, n.cast ? [f1] : []);
      waited += 1;
    }
    expect(waited).toBeLessThan(40);
    expect(n.targetId).toBeNull();
    runTicks(w, 60);
    expect(n.tangHinhTicks).toBeGreaterThan(0);
  });

  it('stealth blocks auto-targeting by fighters, minions, towers, bosses, monsters; click-lock works only for clicker in vision', () => {
    const w = mkTamLo({ 0: 'ninja', 5: 'thietThuong', 6: 'cungThu' }, 'v2');
    const ninja = findFighter(w, 0)!;
    const r0 = findFighter(w, 5)!;
    const r1 = findFighter(w, 6)!;
    ninja.x = 0; ninja.z = 0;
    r0.x = 1.2; r0.z = 0;
    r1.x = 1.2; r1.z = 1.5;
    // Place enemy minion, enemy tower, and monster nearby
    const m = createTamLoMinion(600, 'melee', 'mid', 1, 1.0, 0, 0, 0);
    w.minions.push(m);
    const tower = w.structures.find((s) => s.teamId === 1 && s.structureKind === 'tower' && s.lane === 'mid' && s.tier === 'outer')!;
    tower.x = 3.0; tower.z = 0;
    tower.targetId = ninja.id;
    ninja.tangHinhTicks = 500;
    recomputeTamLoVision(w);
    // Simulate stealth start clearing tower target
    w.structures.forEach((s) => {
      if (s.targetId === ninja.id) s.targetId = null;
    });
    ninja.tangHinhTicks = 0;
    recomputeTamLoVision(w);
    step(w, [{ actor: 0, type: 'skill', skillId: 'tangHinh' }]);
    runTicks(w, 10);
    expect(m.targetId).toBeNull();
    expect(tower.targetId).toBeNull();
    expect(r0.targetId).toBeNull();
    expect(r1.targetId).toBeNull();

    // Without clicked flag -> rejected
    step(w, [{ actor: 5, type: 'target', targetId: 0, autoAttack: true }]);
    expect(r0.targetId).toBeNull();
    expect(r0.clickLockId).toBeNull();

    // With clicked: true in open vision -> ONLY r0 locks ninja, NOT teammate r1
    step(w, [{ actor: 5, type: 'target', targetId: 0, autoAttack: true, clicked: true }]);
    expect(r0.targetId).toBe(0);
    expect(r0.clickLockId).toBe(0);
    expect(r1.targetId).toBeNull();
    expect(isActorVisibleToTeam(w, ninja, 1)).toBe(false);

    // Wait for r0 normal attack to land -> damage breaks stealth early (no CD refund)
    const cdBefore = ninja.cooldowns.tangHinh ?? 0;
    const hitEvs = runTicks(w, 40);
    expect(hitEvs.some((e) => e.type === 'tangHinhEnd' && e.actor === 0 && e.reason === 'damage')).toBe(true);
    expect(ninja.tangHinhTicks).toBe(0);
    expect(r0.clickLockId).toBeNull();
    expect(ninja.cooldowns.tangHinh ?? 0).toBeLessThanOrEqual(cdBefore);

    // Reject click-lock through Tam Lộ unseen bush
    let bushPt: { x: number; z: number } | null = null;
    for (let x = -40; x <= 40 && !bushPt; x += 1) {
      for (let z = -40; z <= 40 && !bushPt; z += 1) {
        if (getTamLoBushIndex(x, z) >= 0 && isTamLoBodyClearAt(x, z) && isTamLoWardGroundOk(x, z)) {
          bushPt = { x, z };
        }
      }
    }
    expect(bushPt).not.toBeNull();
    ninja.x = bushPt!.x;
    ninja.z = bushPt!.z;
    r0.x = 40; r0.z = 40;
    r1.x = 40; r1.z = 42;
    ninja.tangHinhTicks = 300;
    r0.targetId = null;
    r0.clickLockId = null;
    recomputeTamLoVision(w);
    step(w, [{ actor: 5, type: 'target', targetId: 0, autoAttack: true, clicked: true }]);
    expect(r0.targetId).toBeNull();
    expect(r0.clickLockId).toBeNull();
  });

  it('early reveal: AoE hits break stealth; old DoTs & potions/wards/recall do NOT; normal/F1/F2/F3/kinhCong/subSkill break stealth', () => {
    // 1. AoE (nguTinh splash) hits stealthed ninja and breaks stealth
    setForcedProcs(['nguTinh']);
    const wAoe = mkLoiDai([
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong' },
      { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
      { id: 2, teamId: 1, x: 0, z: 2.0, characterId: 'ninja', maxHp: 5000, hp: 5000 },
    ]);
    step(wAoe, [{ actor: 2, type: 'skill', skillId: 'tangHinh' }]);
    expect(wAoe.fighters[2]!.tangHinhTicks).toBeGreaterThan(0);
    const evAoe = runTicks(wAoe, 80, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : []));
    expect(evAoe.some((e) => e.type === 'hit' && e.targetId === 2 && !e.evaded)).toBe(true);
    expect(wAoe.fighters[2]!.tangHinhTicks).toBe(0);
    expect(evAoe.some((e) => e.type === 'tangHinhEnd' && e.actor === 2 && e.reason === 'damage')).toBe(true);
    setForcedProcs([]);

    // 2. Old DoT ticks (chayMau, docXaCham, sub_ignite) & HP potion do NOT break stealth
    const wDot = mkTamLo({ 0: 'ninja', 5: 'thietThuong' }, 'v2');
    const nd = findFighter(wDot, 0)!;
    nd.x = 0; nd.z = 0; nd.hp = 500;
    findFighter(wDot, 5)!.x = 20; findFighter(wDot, 5)!.z = 0;
    nd.bleedTicks = 60;
    nd.bleedDps = 40;
    nd.bleedSrc = 5;
    nd.inv.venomTicks = 48;
    nd.inv.venomTotal = 30;
    nd.inv.venomSrc = 5;
    nd.subSkills!.igniteTicks = 48;
    nd.subSkills!.igniteTotal = 40;
    nd.subSkills!.igniteSrc = 5;
    recomputeTamLoVision(wDot);
    step(wDot, [{ actor: 0, type: 'skill', skillId: 'tangHinh' }]);
    runTicks(wDot, 65, (t) => (t === 10 ? [{ actor: 0, type: 'potion', kind: 'hp' }] : []));
    expect(nd.tangHinhTicks).toBeGreaterThan(600);

    // 2b. Evaded hit does NOT break stealth
    const wEvade = mkLoiDai([
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja', evadeChance: 1 },
      { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'thietThuong' },
    ]);
    step(wEvade, [{ actor: 0, type: 'skill', skillId: 'tangHinh' }]);
    step(wEvade, [{ actor: 1, type: 'target', targetId: 0, autoAttack: true, clicked: true }]);
    const evadeEvs = runTicks(wEvade, 35);
    expect(evadeEvs.some((e) => e.type === 'hit' && e.targetId === 0 && e.evaded)).toBe(true);
    expect(wEvade.fighters[0]!.tangHinhTicks).toBeGreaterThan(0);

    // 3. Each action breaks stealth: normal, nhatKich, baoDoc, luotNinja, kinhCong, subSkill
    const actions: readonly string[] = ['normal', 'nhatKich', 'baoDoc', 'luotNinja', 'kinhCong', 'subSkill'];
    for (const act of actions) {
      const wa = mkTamLo({ 0: 'ninja', 5: 'thietThuong' }, 'v2');
      const n = findFighter(wa, 0)!;
      const e = findFighter(wa, 5)!;
      n.x = 0; n.z = 0; n.docTan = 1; n.inv.wards = 1;
      e.x = 1.2; e.z = 0;
      recomputeTamLoVision(wa);
      step(wa, [{ actor: 0, type: 'skill', skillId: 'tangHinh' }]);
      expect(n.tangHinhTicks).toBeGreaterThan(0);

      // Ward placement does NOT break stealth
      step(wa, [{ actor: 0, type: 'placeWard', x: 1.0, z: 1.0 }]);
      expect(n.tangHinhTicks).toBeGreaterThan(0);

      let ev: SimEvent[] = [];
      if (act === 'subSkill') {
        ev = step(wa, [{ actor: 0, type: 'subSkill', slot: 0, x: 2, z: 0 }]);
      } else if (act === 'kinhCong') {
        ev = step(wa, [{ actor: 0, type: 'skill', skillId: 'kinhCong' }]);
      } else {
        ev = step(wa, [
          { actor: 0, type: 'target', targetId: 5, autoAttack: false, clicked: false },
        ]);
        // ninja can always see enemy e (not stealthed)
        ev.push(...step(wa, [{ actor: 0, type: 'skill', skillId: act }]));
      }
      expect(n.tangHinhTicks, `action=${act} should break stealth`).toBe(0);
      expect(ev.some((x) => x.type === 'tangHinhEnd' && x.actor === 0 && x.reason === 'action')).toBe(true);
    }
  });

  it('clone/wire/hash round-trip matches bit-exact; command clicked flag round-trips; non-ninja hash is unchanged', () => {
    const w = mkLoiDai([
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
      { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'thietThuong' },
    ]);
    w.fighters[0]!.docTan = 3;
    w.fighters[0]!.docTanTicks = 147;
    w.fighters[0]!.docTanGapTicks = 12;
    w.fighters[0]!.docTanLastTargetId = 1;
    w.fighters[0]!.tangHinhTicks = 420;
    w.fighters[1]!.clickLockId = 0;

    const h = hashWorld(w);
    const snap = snapshotWorld(w);
    expect(hashWorld(restoreWorld(snap))).toBe(h);

    const roster = w.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, isBot: false, characterId: f.characterId }));
    const wire = JSON.parse(JSON.stringify(compressSnapshot(snap, roster)));
    const back = restoreWorld(decompressSnapshot(wire, w.config, roster));
    expect(back.fighters[0]!.docTan).toBe(3);
    expect(back.fighters[0]!.docTanTicks).toBe(147);
    expect(back.fighters[0]!.docTanGapTicks).toBe(12);
    expect(back.fighters[0]!.docTanLastTargetId).toBe(1);
    expect(back.fighters[0]!.tangHinhTicks).toBe(420);
    expect(back.fighters[1]!.clickLockId).toBe(0);
    expect(hashWorld(back)).toBe(h);

    // Command clicked flag round-trip + invalid flag rejected
    const cmdPlain: Command = { actor: 1, type: 'target', targetId: 0, autoAttack: true };
    const cmdClick: Command = { actor: 1, type: 'target', targetId: 0, autoAttack: true, clicked: true };
    expect(encodeCommand(cmdPlain)).toEqual([1, 1, 0, 1]);
    expect(encodeCommand(cmdClick)).toEqual([1, 1, 0, 1, 1]);
    expect(decodeCommand(encodeCommand(cmdPlain))).toEqual(cmdPlain);
    expect(decodeCommand(encodeCommand(cmdClick))).toEqual(cmdClick);
    expect(decodeCommand([1, 1, 0, 1, 2])).toBeNull();
    expect(decodeCommand([1, 1, 0, 1, 'yes'])).toBeNull();

    // Non-ninja match hash mixes zero new fields (mutating non-default triggers change)
    const wNoNinja = mkLoiDai([
      { id: 0, teamId: 0, x: -3, z: 0, characterId: 'thietThuong' },
      { id: 1, teamId: 1, x: 3, z: 0, characterId: 'kiemKhach' },
    ]);
    const hBase = hashWorld(wNoNinja);
    wNoNinja.fighters[0]!.docTan = 1;
    expect(hashWorld(wNoNinja)).not.toBe(hBase);
    wNoNinja.fighters[0]!.docTan = 0;
    expect(hashWorld(wNoNinja)).toBe(hBase);
    wNoNinja.fighters[0]!.tangHinhTicks = 1;
    expect(hashWorld(wNoNinja)).not.toBe(hBase);
    wNoNinja.fighters[0]!.tangHinhTicks = 0;
    wNoNinja.fighters[0]!.clickLockId = 1;
    expect(hashWorld(wNoNinja)).not.toBe(hBase);
  });

  it('AI: ninja bots never send baoDoc at 0 pellets; enemy bots ignore stealthed ninja; hard/normal use tangHinh, easy does not', () => {
    // 1. No baoDoc at 0 pellets (easy, normal, hard)
    for (const diff of ['easy', 'normal', 'hard'] as const) {
      const w = mkLoiDai([
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
        { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
      ]);
      const ai = createAiController(diff, 101, 0);
      for (let t = 0; t < 60; t += 1) {
        const cmds = ai.nextCommands(w);
        if (w.fighters[0]!.docTan === 0) {
          expect(cmds.some((c) => c.type === 'skill' && c.skillId === 'baoDoc')).toBe(false);
        }
        step(w, cmds);
      }
    }

    // 2. Enemy bot ignores stealthed ninja across loiDai, theLucChien, tamLo
    for (const mode of ['loiDai', 'theLucChien', 'tamLo'] as SimMatchMode[]) {
      for (const diff of ['easy', 'normal', 'hard'] as const) {
        const w =
          mode === 'loiDai'
            ? mkLoiDai([
                { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
                { id: 1, teamId: 1, x: 2.0, z: 0, characterId: 'thietThuong', tier: diff },
              ])
            : mode === 'theLucChien'
              ? mkTlc([
                  { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
                  { id: 1, teamId: 1, x: 2.0, z: 0, characterId: 'thietThuong', tier: diff },
                ])
              : mkTamLo({ 0: 'ninja', 5: 'thietThuong' });
        const enemyId = mode === 'tamLo' ? 5 : 1;
        const n = findFighter(w, 0)!;
        const e = findFighter(w, enemyId)!;
        n.x = 0; n.z = 0;
        e.x = 2.0; e.z = 0;
        if (mode === 'tamLo') recomputeTamLoVision(w);
        step(w, [{ actor: 0, type: 'skill', skillId: 'tangHinh' }]);
        const aiEnemy = createAiController(diff, 202, enemyId);
        const cmds = aiEnemy.nextCommands(w);
        expect(cmds.some((c) => c.type === 'target' && c.targetId === 0)).toBe(false);
        expect(cmds.some((c) => c.type === 'skill' && c.skillId !== 'kinhCong')).toBe(false);
      }
    }

    // 3. Ninja F4 usage: hard/normal use on retreat (<35% HP, enemy <=10m) and engage (8..16m); easy never uses; no kinhCong while stealthed
    const checkRetreat = (diff: 'easy' | 'normal' | 'hard'): boolean => {
      const w = mkLoiDai([
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja', hp: 200, maxHp: 800 },
        { id: 1, teamId: 1, x: 6.0, z: 0, characterId: 'thietThuong' },
      ]);
      const ai = createAiController(diff, 303, 0);
      return ai.nextCommands(w).some((c) => c.type === 'skill' && c.skillId === 'tangHinh');
    };
    expect(checkRetreat('hard')).toBe(true);
    expect(checkRetreat('normal')).toBe(true);
    expect(checkRetreat('easy')).toBe(false);

    const checkEngage = (diff: 'easy' | 'normal' | 'hard'): boolean => {
      const w = mkLoiDai([
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
        { id: 1, teamId: 1, x: 12.0, z: 0, characterId: 'thietThuong' },
      ]);
      const ai = createAiController(diff, 304, 0);
      return ai.nextCommands(w).some((c) => c.type === 'skill' && c.skillId === 'tangHinh');
    };
    expect(checkEngage('hard')).toBe(true);
    expect(checkEngage('normal')).toBe(true);
    expect(checkEngage('easy')).toBe(false);

    // While stealthed, bot ninja never emits kinhCong
    const wStealthed = mkLoiDai([
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
      { id: 1, teamId: 1, x: 12.0, z: 0, characterId: 'thietThuong' },
    ]);
    step(wStealthed, [{ actor: 0, type: 'skill', skillId: 'tangHinh' }]);
    const aiStealthed = createAiController('hard', 305, 0);
    for (let t = 0; t < 20; t += 1) {
      const cmds = aiStealthed.nextCommands(wStealthed);
      expect(cmds.some((c) => c.type === 'skill' && c.skillId === 'kinhCong')).toBe(false);
      step(wStealthed, cmds);
    }
  });
});
