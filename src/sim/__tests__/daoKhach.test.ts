import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setAutoPotionEnabled } from '../combat';
import {
  assignDistinctCharacters,
  getCharacter,
  listAvailableCharacters,
  pickUnusedCharacter,
} from '../characters';
import { setForcedProcs } from '../procs';
import {
  DAO_PHAP_SKILL,
  NHIET_DAN_MAX,
  THIEN_MA_BASE_DAMAGE,
  THIEN_MA_QUANG_HUYET_SKILL,
  getSkillFor,
} from '../skills';
import { createWorld, hashWorld, restoreWorld, snapshotWorld, step } from '../world';
import { compressSnapshot, decompressSnapshot } from '../../net/protocol';
import type { Command, SimEvent, World } from '../types';

function mk(seed: number, a: string, b = 'thietThuong', dist = 1.2, maxHpOverride?: number): World {
  const w = createWorld({
    seed,
    config: { countdownTicks: 0 },
    fighters: [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: a, ...(maxHpOverride ? { maxHp: maxHpOverride } : {}) },
      { id: 1, teamId: 1, x: dist, z: 0, characterId: b, ...(maxHpOverride ? { maxHp: maxHpOverride } : {}) },
    ],
  });
  return w;
}

function run(w: World, ticks: number, cmdsAt: (t: number) => Command[] = () => []): SimEvent[] {
  const out: SimEvent[] = [];
  for (let t = 0; t < ticks; t += 1) out.push(...step(w, cmdsAt(t)));
  return out;
}

const hits = (ev: SimEvent[]) => ev.filter((e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit');
const reflects = (ev: SimEvent[]) => ev.filter((e): e is Extract<SimEvent, { type: 'reflect' }> => e.type === 'reflect');

describe('11a Đao khách: registry, F1 Đao Pháp, Nhiệt đan, F2 Thiên Mã Quang Huyết & Phản đòn', () => {
  beforeAll(() => {
    setAutoPotionEnabled(false);
    setForcedProcs([]);
  });
  afterAll(() => {
    setAutoPotionEnabled(true);
    setForcedProcs(null);
  });

  it('registers Đao khách with HP 1200, attackRange 1.3, 2 RNG normal attack variants, and bot pick support', () => {
    const def = getCharacter('daoKhach');
    expect(def.maxHp).toBe(1200);
    expect(def.attackRange).toBe(1.3);
    expect(def.skills).toEqual(['daoPhap', 'thienMaQuangHuyet', null, null, null]);
    expect(listAvailableCharacters().some((c) => c.id === 'daoKhach')).toBe(true);
    expect(pickUnusedCharacter(['thietThuong', 'kiemKhach', 'cungThu', 'ninja', 'quyenSu'])).toBe('daoKhach');
    expect(assignDistinctCharacters(['daoKhach'], [], 5)).toEqual([
      'thietThuong',
      'kiemKhach',
      'cungThu',
      'ninja',
      'quyenSu',
    ]);

    const seenVariants = new Set<number>();
    for (let s = 1; s <= 30; s += 1) {
      const w = mk(s, 'daoKhach');
      step(w, [{ actor: 0, type: 'skill', skillId: 'normal' }]);
      if (w.fighters[0].cast) seenVariants.add(w.fighters[0].cast.variant);
    }
    expect(seenVariants).toEqual(new Set([0, 1]));
    const daoNormal = getSkillFor(mk(1, 'daoKhach').fighters[0], 'normal')!;
    expect(daoNormal.variants?.map((v) => v.animId)).toEqual(['daoNormalA', 'daoNormalB']);
  });

  it('F1 daoPhap deals 70/80/100 (total 250) in 97 ticks (0.9x), hit 1 at tick 23, and supports 13-tick kẹp window [10..22]', () => {
    expect(DAO_PHAP_SKILL.duration).toBe(97);
    expect(DAO_PHAP_SKILL.commitTick).toBe(23);
    expect(DAO_PHAP_SKILL.kepWindowTicks).toBe(13);
    expect(DAO_PHAP_SKILL.hits.map((x) => x.tick)).toEqual([23, 40, 72]);
    expect(DAO_PHAP_SKILL.canKep).toBe(true);

    const w = mk(1, 'daoKhach', 'thietThuong', 1.2, 5000);
    const ev = run(w, 120, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []));
    const h = hits(ev);
    expect(h.map((e) => e.dmg)).toEqual([70, 80, 100]);
    expect(h[0]!.tick).toBe(DAO_PHAP_SKILL.commitTick);
    expect(h[1]!.tick - h[0]!.tick).toBe(17);
    expect(h[2]!.tick - h[0]!.tick).toBe(49);
    expect(ev.some((e) => e.type === 'nhietDan' && e.count === 1)).toBe(true);
    expect(w.fighters[0].nhietDan).toBe(1);

    // Cancel during scaled kẹp window [commitTick - kepWindowTicks .. commitTick) = [10..23): tick 9 whiffs, tick 12 builds kẹp without Nhiệt đan
    const whiffW = mk(1, 'daoKhach', 'thietThuong', 1.2);
    run(whiffW, 14, (t) =>
      t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : t === 9 ? [{ actor: 0, type: 'move', x: -2, z: 0 }] : []
    );
    expect(whiffW.fighters[0].kepBank).toBeNull();
    expect(whiffW.fighters[0].nhietDan).toBe(0);

    const kepW = mk(1, 'daoKhach', 'thietThuong', 1.2);
    run(kepW, 18, (t) =>
      t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : t === 12 ? [{ actor: 0, type: 'move', x: -2, z: 0 }] : []
    );
    expect(kepW.fighters[0].kepBank?.count).toBe(1);
    expect(kepW.fighters[0].nhietDan).toBe(0);
  });

  it('Nhiệt đan: no gain on kẹp release, no gain if all hits evaded, caps at 10, persists across round/death/switch, resets only on F2', () => {
    const w = mk(1, 'daoKhach', 'thietThuong', 1.2, 20000);
    // 1. Kẹp once at tick 14, then release F1 at tick 15 -> 2x damages [140, 160, 200], Nhiệt đan stays 0
    const relEv = run(w, 250, (t) => {
      if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'daoPhap' }];
      if (t === 14) return [{ actor: 0, type: 'move', x: 0, z: 0 }];
      if (t === 15) return [{ actor: 0, type: 'skill', skillId: 'daoPhap' }];
      return [];
    });
    expect(relEv.some((e) => e.type === 'kepRelease' && e.multiplier === 2)).toBe(true);
    expect(w.fighters[0].nhietDan).toBe(0);

    // 2. Evaded hits give 0 Nhiệt đan
    const evW = mk(1, 'daoKhach', 'thietThuong', 1.2, 5000);
    evW.fighters[1].evadeChance = 1;
    run(evW, 120, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []));
    expect(evW.fighters[0].nhietDan).toBe(0);

    // 3. Cast 12 non-kẹp F1 casts -> caps strictly at 10
    for (let c = 0; c < 12; c += 1) {
      run(w, 120, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []));
    }
    expect(w.fighters[0].nhietDan).toBe(NHIET_DAN_MAX);

    // 4. Target switch keeps Nhiệt đan
    step(w, [{ actor: 0, type: 'target', targetId: 1, autoAttack: false }]);
    expect(w.fighters[0].nhietDan).toBe(NHIET_DAN_MAX);

    // 5. Death + Round transition keep Nhiệt đan
    run(w, 1000, (t) => (t % 30 === 0 ? [{ actor: 1, type: 'skill', skillId: 'phongLoi' }] : []));
    w.fighters[1].hp = 20000;
    const wRound = createWorld({
      seed: 9,
      config: { countdownTicks: 0, rounds: 3, roundEndWaitTicks: 2 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach', maxHp: 5000 },
        { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'thietThuong', maxHp: 500 },
      ],
    });
    run(wRound, 120, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []));
    expect(wRound.fighters[0].nhietDan).toBe(1);
    // Kill defender in round 1 and step into round 2
    run(wRound, 400, (t) => (t % 110 === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []));
    expect(wRound.round).toBeGreaterThanOrEqual(2);
    expect(wRound.fighters[0].nhietDan).toBeGreaterThanOrEqual(2);

    // 6. Death of Đao khách itself keeps Nhiệt đan across round
    const deathW = createWorld({
      seed: 12,
      config: { countdownTicks: 0, rounds: 3, roundEndWaitTicks: 2 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach', maxHp: 200 },
        { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'thietThuong', maxHp: 5000 },
      ],
    });
    deathW.fighters[0].nhietDan = 4;
    run(deathW, 200, (t) => (t === 0 ? [{ actor: 1, type: 'skill', skillId: 'phongLoi' }] : []));
    expect(deathW.round).toBeGreaterThanOrEqual(2);
    expect(deathW.fighters[0].nhietDan).toBe(4);
  });

  it('F2 thienMaQuangHuyet: range 9, duration 96, commit 36, hit 58, cooldown 360, consumes Nhiệt đan for 550*(1+0.175*N) + additive procs', () => {
    expect(THIEN_MA_QUANG_HUYET_SKILL.duration).toBe(96);
    expect(THIEN_MA_QUANG_HUYET_SKILL.commitTick).toBe(36);
    expect(THIEN_MA_QUANG_HUYET_SKILL.hits[0]!.tick).toBe(58);
    expect(THIEN_MA_QUANG_HUYET_SKILL.range).toBe(9);
    expect(THIEN_MA_QUANG_HUYET_SKILL.fixedRange).toBe(true);
    expect(THIEN_MA_QUANG_HUYET_SKILL.cooldown).toBe(360);
    expect(THIEN_MA_QUANG_HUYET_SKILL.canKep).toBe(false);

    // N = 4 at range 6.8m: new base = 550 * (1 + 0.10 * 4) = 770, spent to 0 at commit (tick 36)
    const w = mk(1, 'daoKhach', 'thietThuong', 6.8, 10000);
    w.fighters[0].nhietDan = 4;
    const ev = run(w, 100, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'thienMaQuangHuyet' }] : []));
    expect(w.fighters[0].nhietDan).toBe(0);
    expect(w.fighters[0].cooldowns.thienMaQuangHuyet).toBe(360 - 99);
    const h = hits(ev);
    expect(h).toHaveLength(1);
    expect(h[0]!.tick).toBe(58);
    expect(h[0]!.dmg).toBe(Math.round(THIEN_MA_BASE_DAMAGE * (1 + 0.175 * 4))); // 935

    // All 3 procs stack additively (+45% + 30% + 125% = +200% -> 3x new base at N=6)
    setForcedProcs(['daoBaoKich', 'daoPhaGiap', 'daoChanVu']);
    const wMax = mk(2, 'daoKhach', 'thietThuong', 7.0, 10000);
    wMax.fighters[0].nhietDan = 6;
    const evMax = run(wMax, 80, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'thienMaQuangHuyet' }] : []));
    expect(hits(evMax)[0]!.dmg).toBe(3384); // round(550*2.05)=1128 ×3

    // Procs also apply to F1 (250 base * (1 + 0.45 + 0.30 + 1.25) = 750 total across 3 hits)
    const wF1 = mk(3, 'daoKhach', 'thietThuong', 1.2, 10000);
    const evF1 = run(wF1, 100, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []));
    const f1Total = hits(evF1).reduce((s, e) => s + e.dmg, 0);
    expect(f1Total).toBe(750);
    setForcedProcs([]);

    // Statistical independence & proc rates (15% / 30% / 5%) across 400 casts
    setForcedProcs(null);
    let cBao = 0;
    let cPha = 0;
    let cChan = 0;
    let multiCooccur = 0;
    for (let seed = 1; seed <= 400; seed += 1) {
      const ws = mk(seed, 'daoKhach', 'thietThuong', 1.2, 5000);
      step(ws, [{ actor: 0, type: 'skill', skillId: 'thienMaQuangHuyet' }]);
      const procs = ws.fighters[0].cast?.procs ?? [];
      if (procs.includes('daoBaoKich')) cBao += 1;
      if (procs.includes('daoPhaGiap')) cPha += 1;
      if (procs.includes('daoChanVu')) cChan += 1;
      if (procs.length >= 2) multiCooccur += 1;
    }
    expect(cBao / 400).toBeGreaterThan(0.08);
    expect(cBao / 400).toBeLessThan(0.22);
    expect(cPha / 400).toBeGreaterThan(0.23);
    expect(cPha / 400).toBeLessThan(0.37);
    expect(cChan / 400).toBeGreaterThan(0);
    expect(cChan / 400).toBeLessThan(0.12);
    expect(multiCooccur).toBeGreaterThan(10);
    setForcedProcs([]);
  });

  it('Phản đòn: 30% reflect rate, reflects kẹp-multiplied hits cleanly, dodge precedes reflect, and 2 Đao khách mirror has zero recursion', () => {
    setForcedProcs([]);
    let reflected = 0;
    let normalLanded = 0;
    // Direct hit rate check (~30%)
    for (let seed = 1; seed <= 300; seed += 1) {
      const w = mk(seed, 'thietThuong', 'daoKhach', 1.2, 5000);
      const ev = run(w, 30, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'normal' }] : []));
      if (reflects(ev).length === 1) {
        reflected += 1;
        expect(w.fighters[1].hp).toBe(5000); // Đao khách took 0 HP loss
        expect(w.fighters[0].hp).toBe(5000 - 50); // Attacker took reflected 50 dmg
      } else {
        normalLanded += 1;
        expect(w.fighters[1].hp).toBe(5000 - 50);
      }
    }
    expect(reflected + normalLanded).toBe(300);
    expect(reflected / 300).toBeGreaterThan(0.23);
    expect(reflected / 300).toBeLessThan(0.37);

    // Kẹp-multiplied release hit reflection: find a seed that reflects kẹp release
    let testedKepReflect = false;
    for (let seed = 1; seed <= 40; seed += 1) {
      const w = mk(seed, 'kiemKhach', 'daoKhach', 1.2, 5000);
      const ev = run(w, 120, (t) => {
        if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'kiemPhap' }];
        if (t === 20) return [{ actor: 0, type: 'move', x: 0, z: 0 }];
        if (t === 21) return [{ actor: 0, type: 'skill', skillId: 'kiemPhap' }];
        return [];
      });
      const rf = reflects(ev);
      if (rf.length > 0) {
        expect(rf[0]!.dmg).toBeGreaterThanOrEqual(120); // 2x multiplied hit (60*2=120 or 80*2=160)
        expect(w.fighters[0].hp).toBeLessThan(5000);
        testedKepReflect = true;
        break;
      }
    }
    expect(testedKepReflect).toBe(true);

    // Evade precedes reflect: evadeChance = 1 -> zero reflect events even across 30 hits
    for (let seed = 1; seed <= 30; seed += 1) {
      const w = mk(seed, 'thietThuong', 'daoKhach', 1.2, 5000);
      w.fighters[1].evadeChance = 1;
      const ev = run(w, 30, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'normal' }] : []));
      expect(reflects(ev)).toHaveLength(0);
      expect(hits(ev)[0]!.evaded).toBe(true);
    }

    // 2 Đao khách mirror match: P0 attacks P1 — P1 reflects NEVER trigger counter-reflect from P0 (zero recursion)
    let mirrorReflectSeen = false;
    for (let seed = 1; seed <= 50; seed += 1) {
      const wm = mk(seed, 'daoKhach', 'daoKhach', 1.2, 2000);
      const ev = run(wm, 120, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []));
      const rf = reflects(ev);
      if (rf.length > 0) mirrorReflectSeen = true;
      expect(rf.every((e) => e.actor === 1 && e.attackerId === 0)).toBe(true);
    }
    expect(mirrorReflectSeen).toBe(true);

    // 2 Đao khách fighting each other staggered: no infinite recursion, finite match completes cleanly
    const duel = mk(99, 'daoKhach', 'daoKhach', 1.2, 1200);
    const duelEv = run(duel, 400, (t) => {
      const cmds: Command[] = [];
      if (t % 115 === 0) cmds.push({ actor: 0, type: 'skill', skillId: 'daoPhap' });
      if (t % 115 === 10) cmds.push({ actor: 1, type: 'skill', skillId: 'daoPhap' });
      return cmds;
    });
    expect(reflects(duelEv).length).toBeGreaterThan(0);
    expect(reflects(duelEv).every((r) => !duelEv.some((o) => o !== r && o.type === 'reflect' && o.tick === r.tick))).toBe(true);
  });

  it('Phản đòn reflects Ninja Bạo Độc poison and Quyền sư Khóa Chân root back onto the caster', () => {
    setForcedProcs([]);
    let poisonReflected = false;
    for (let seed = 1; seed <= 60; seed += 1) {
      const w = mk(seed, 'ninja', 'daoKhach', 1.5);
      const ninjaMaxBefore = w.fighters[0].maxHp;
      const daoMaxBefore = w.fighters[1].maxHp;
      const ev = run(w, 40, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'baoDoc' }] : []));
      if (reflects(ev).some((e) => e.reflectedStatus === 'poison')) {
        poisonReflected = true;
        expect(w.fighters[0].poisonTicks).toBeGreaterThan(0);
        expect(w.fighters[0].maxHp).toBe(ninjaMaxBefore - 250);
        expect(w.fighters[1].poisonTicks).toBe(0);
        expect(w.fighters[1].maxHp).toBe(daoMaxBefore);
        break;
      }
    }
    expect(poisonReflected).toBe(true);

    setForcedProcs(['khoaChan']);
    let rootReflected = false;
    for (let seed = 1; seed <= 60; seed += 1) {
      const w = mk(seed, 'quyenSu', 'daoKhach', 4.0);
      const ev = run(w, 20, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'luot' }] : []));
      if (reflects(ev).some((e) => e.reflectedStatus === 'root')) {
        rootReflected = true;
        expect(w.fighters[0].rootTicks).toBeGreaterThan(0);
        expect(w.fighters[1].rootTicks).toBe(0);
        break;
      }
    }
    expect(rootReflected).toBe(true);
    setForcedProcs([]);
  });

  it('nhietDan and mid-cast grantGroupId stay bit-exact across snapshot/restore, hashWorld, and wire protocol', () => {
    const w = mk(7, 'daoKhach', 'thietThuong', 1.2, 5000);
    w.fighters[0].nhietDan = 4;
    // Step into middle of F1 (tick 24: hit 0 at 23 granted -> nhietDan=5, hits 1 & 2 at 40 & 72 pending)
    run(w, 24, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []));
    expect(w.fighters[0].nhietDan).toBe(5);

    // Build another mid-F1 world where hit 0 was evaded so hits 1 & 2 still retain grantGroupId
    const wPending = mk(8, 'daoKhach', 'thietThuong', 1.2, 5000);
    wPending.fighters[1].evadeChance = 1;
    run(wPending, 25, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []));
    expect(wPending.pendingHits.some((h) => h.grantGroupId !== undefined)).toBe(true);
    wPending.fighters[1].evadeChance = 0;

    const snap = snapshotWorld(wPending);
    const wire = compressSnapshot(snap);
    const restoredSnap = decompressSnapshot(
      wire,
      wPending.config,
      wPending.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, isBot: false, characterId: f.characterId }))
    );
    const wCopy = restoreWorld(restoredSnap);
    expect(hashWorld(wCopy)).toBe(hashWorld(wPending));

    // Stepping both branches lands hit 1 and grants +1 Nhiệt đan identically
    run(wPending, 30);
    run(wCopy, 30);
    expect(wPending.fighters[0].nhietDan).toBe(1);
    expect(wCopy.fighters[0].nhietDan).toBe(1);
    expect(hashWorld(wCopy)).toBe(hashWorld(wPending));
  });
});
