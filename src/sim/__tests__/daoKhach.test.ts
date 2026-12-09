import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createAudioEngine } from '../../audio';
import { setVfxIntensity } from '../../game/fxSettings';
import { createMatchPresenter } from '../../game/presenter';
import { t } from '../../i18n';
import {
  createBackWeaponArray,
  createCharacterAnimController,
  createCharacterRig,
  createLongNguyetKich,
  type CharacterModelHandle,
  type CharacterTextureBundle,
  type WeaponMeshAssets,
} from '../../render/character';
import {
  COMBAT_POPUP_POOL_SIZE,
  NAMETAG_POOL_SIZE,
  SHARED_VFX_INTENSITY_UNIFORM,
  createCombatOverlayState,
  createVfxSystem,
  feedCombatOverlayEvents,
} from '../../render/vfx';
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
  DAO_PHAP_SPLASH_PROC,
  NHIET_DAN_MAX,
  THIEN_MA_BASE_DAMAGE,
  THIEN_MA_QUANG_HUYET_SKILL,
  getSkillFor,
} from '../skills';
import { createWorld, hashWorld, restoreWorld, snapshotWorld, step } from '../world';
import { compressSnapshot, decompressSnapshot } from '../../net/protocol';
import type { Command, FighterInit, SimEvent, World } from '../types';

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
        // 16c: the 60-tick root is reflected; only Lướt's short stagger (42 ticks, not reflectable) stays on the target.
        expect(w.fighters[1].rootTicks).toBeLessThanOrEqual(42 - 19);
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

function mkMulti(
  seed: number,
  fighters: readonly [FighterInit, FighterInit, ...FighterInit[]],
  mode: 'loiDai' | 'theLucChien' = 'loiDai',
): World {
  return createWorld({
    seed,
    config: mode === 'theLucChien' ? { mode: 'theLucChien', tlcWaitTicks: 0 } : { countdownTicks: 0 },
    fighters,
  });
}

function makeMiniModelForDao(): CharacterModelHandle {
  const rig = createCharacterRig();
  const texData = new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1);
  texData.needsUpdate = true;
  const textures: CharacterTextureBundle = { envMap: texData, dispose: () => texData.dispose() };
  const headGeo = new THREE.ConeGeometry(0.03, 1.0, 4);
  const pomGeo = new THREE.ConeGeometry(0.03, 0.2, 4);
  const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff });
  const pomMat = new THREE.MeshStandardMaterial({ color: 0xffffff });
  const assets: WeaponMeshAssets = {
    headGeometry: headGeo,
    headMaterial: headMat,
    pommelGeometry: pomGeo,
    pommelMaterial: pomMat,
  };
  const weapon = createLongNguyetKich(rig, textures, assets);
  const backWeapons = createBackWeaponArray(rig, textures, assets, 'azure');
  const group = new THREE.Group();
  group.add(rig.rootBone);
  return {
    group,
    variant: 'azure',
    rig,
    weapon,
    backWeapons,
    weaponTip: weapon.weaponTip,
    stats: {
      drawCalls: 9,
      solidDrawCalls: 9,
      outlineDrawCalls: 0,
      triangles: 100,
      solidTriangles: 100,
      outlineTriangles: 0,
      boneCount: rig.bones.length,
      generationMs: 0,
    },
    dispose: () => {
      weapon.dispose();
      backWeapons.dispose();
      headGeo.dispose();
      pomGeo.dispose();
      headMat.dispose();
      pomMat.dispose();
      textures.dispose();
    },
  };
}

describe('14i Đao khách F1 (daoPhap) đánh lan 2m', () => {
  beforeAll(() => {
    setAutoPotionEnabled(false);
    setForcedProcs([]);
  });
  afterAll(() => {
    setAutoPotionEnabled(true);
    setForcedProcs(null);
    setVfxIntensity(0.5);
  });

  it('3 đối thủ trong 2m + 1 ngoài 2m: đúng 3 đối thủ trong vòng (trừ chính) nhận 60%, người ngoài 0; không giới hạn số lượng và chiêu khác không lan', () => {
    const w = mkMulti(1, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach', maxHp: 5000 },
      { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'thietThuong', maxHp: 5000 },
      { id: 2, teamId: 1, x: 0, z: 1.0, characterId: 'thietThuong', maxHp: 5000 },
      { id: 3, teamId: 1, x: -1.5, z: 0, characterId: 'cungThu', maxHp: 5000 },
      { id: 4, teamId: 1, x: 0, z: -2.0, characterId: 'quyenSu', maxHp: 5000 }, // boundary 2.0m -> hit
      { id: 5, teamId: 1, x: 2.01, z: 0, characterId: 'thietThuong', maxHp: 5000 }, // outside 2m -> 0
    ]);

    const ev = run(w, 120, (t) =>
      t === 0
        ? [
            { actor: 0, type: 'target', targetId: 1, autoAttack: false },
            { actor: 0, type: 'skill', skillId: 'daoPhap' },
          ]
        : []
    );
    expect(5000 - w.fighters[1]!.hp).toBe(250);
    for (const id of [2, 3, 4]) {
      const h = hits(ev).filter((e) => e.targetId === id);
      expect(h.map((e) => e.dmg)).toEqual([42, 48, 60]);
      expect(h.every((e) => e.proc === DAO_PHAP_SPLASH_PROC)).toBe(true);
      expect(5000 - w.fighters[id]!.hp).toBe(150);
    }
    expect(5000 - w.fighters[5]!.hp).toBe(0);
    expect(hits(ev).some((e) => e.targetId === 5)).toBe(false);

    // No target cap when > 3 enemies are within 2m (all 5 extra enemies get 60%)
    const wMany = mkMulti(2, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach', maxHp: 5000 },
      { id: 1, teamId: 1, x: 1.0, z: 0, characterId: 'thietThuong', maxHp: 5000 },
      { id: 2, teamId: 1, x: -1.0, z: 0, characterId: 'thietThuong', maxHp: 5000 },
      { id: 3, teamId: 1, x: 0, z: 1.0, characterId: 'thietThuong', maxHp: 5000 },
      { id: 4, teamId: 1, x: 0, z: -1.0, characterId: 'thietThuong', maxHp: 5000 },
      { id: 5, teamId: 1, x: 1.4, z: 1.4, characterId: 'thietThuong', maxHp: 5000 }, // ~1.98m
      { id: 6, teamId: 1, x: -1.4, z: -1.4, characterId: 'thietThuong', maxHp: 5000 }, // ~1.98m
    ]);
    run(wMany, 120, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []));
    expect(5000 - wMany.fighters[1]!.hp).toBe(250);
    for (const id of [2, 3, 4, 5, 6]) {
      expect(5000 - wMany.fighters[id]!.hp).toBe(150);
    }

    // Normal attack & F2 do NOT splash
    const wOther = mkMulti(3, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach', maxHp: 5000 },
      { id: 1, teamId: 1, x: 1.1, z: 0, characterId: 'thietThuong', maxHp: 5000 },
      { id: 2, teamId: 1, x: 0, z: 1.0, characterId: 'thietThuong', maxHp: 5000 },
    ]);
    run(wOther, 140, (t) =>
      t === 0
        ? [
            { actor: 0, type: 'target', targetId: 1, autoAttack: false },
            { actor: 0, type: 'skill', skillId: 'normal' },
          ]
        : t === 65
          ? [{ actor: 0, type: 'skill', skillId: 'thienMaQuangHuyet' }]
          : []
    );
    expect(5000 - wOther.fighters[1]!.hp).toBe(50 + THIEN_MA_BASE_DAMAGE);
    expect(5000 - wOther.fighters[2]!.hp).toBe(0);
  });

  it('đồng đội, bản thân, địch đã chết hoặc respawnHidden trong 2m không mất máu', () => {
    const w = mkMulti(5, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach', maxHp: 5000 },
      { id: 1, teamId: 1, x: 1.1, z: 0, characterId: 'thietThuong', maxHp: 5000 },
      { id: 2, teamId: 0, x: 0, z: 0.8, characterId: 'kiemKhach', maxHp: 5000 }, // ally in 2m
      { id: 3, teamId: 0, x: -0.9, z: 0, characterId: 'quyenSu', maxHp: 5000 }, // ally in 2m
      { id: 4, teamId: 1, x: 0, z: -0.8, characterId: 'cungThu', maxHp: 5000, hp: 0 }, // dead enemy
      { id: 5, teamId: 1, x: 0.8, z: 0.8, characterId: 'thietThuong', maxHp: 5000 },
    ]);
    w.fighters[4]!.state = 'dead';
    w.fighters[5]!.state = 'respawnHidden';

    const ev = run(w, 120, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []));
    expect(w.fighters[0]!.hp).toBe(5000);
    expect(w.fighters[2]!.hp).toBe(5000);
    expect(w.fighters[3]!.hp).toBe(5000);
    expect(w.fighters[4]!.hp).toBe(0);
    expect(w.fighters[5]!.hp).toBe(5000);
    expect(hits(ev).every((e) => e.targetId === 1)).toBe(true);
  });

  it('xả ×N với 4 đối thủ lan: đúng 2 người gần nhất (hoà distance ưu tiên id nhỏ hơn) nhận 0.6 × hệ số xả, 2 người còn lại 0.6 × cơ bản', () => {
    const w = mkMulti(7, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach', maxHp: 5000 },
      { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'thietThuong', maxHp: 5000 },
      { id: 2, teamId: 1, x: 0, z: 1.8, characterId: 'thietThuong', maxHp: 5000 }, // dist 1.8 (4th)
      { id: 3, teamId: 1, x: -1.4, z: 0, characterId: 'thietThuong', maxHp: 5000 }, // dist 1.4 (tied 2nd, smaller id=3 -> gets kẹp!)
      { id: 4, teamId: 1, x: 0, z: -1.0, characterId: 'thietThuong', maxHp: 5000 }, // dist 1.0 (1st nearest -> gets kẹp!)
      { id: 5, teamId: 1, x: 0, z: 1.4, characterId: 'thietThuong', maxHp: 5000 }, // dist 1.4 (tied 2nd, larger id=5 -> NO kẹp!)
    ]);
    // Bank kẹp ×3 (multiplier = 4) onto main target 1
    w.fighters[0]!.kepBank = { targetId: 1, count: 3, lastKepTick: 0 };

    const ev = run(w, 120, (t) =>
      t === 0
        ? [
            { actor: 0, type: 'target', targetId: 1, autoAttack: false },
            { actor: 0, type: 'skill', skillId: 'daoPhap' },
          ]
        : []
    );
    expect(ev.some((e) => e.type === 'kepRelease' && e.multiplier === 4)).toBe(true);
    // Main target: 250 * 4 = 1000
    expect(5000 - w.fighters[1]!.hp).toBe(1000);
    // 2 nearest splash targets (id 4 at 1.0m, id 3 at 1.4m < id 5): 0.6 * 250 * 4 = 600
    expect(5000 - w.fighters[4]!.hp).toBe(600);
    expect(5000 - w.fighters[3]!.hp).toBe(600);
    expect(hits(ev).filter((e) => e.targetId === 4).every((e) => e.multiplier === 4)).toBe(true);
    expect(hits(ev).filter((e) => e.targetId === 3).every((e) => e.multiplier === 4)).toBe(true);
    // Remaining 2 splash targets (id 5 at 1.4m, id 2 at 1.8m): 0.6 * 250 = 150 (multiplier 1)
    expect(5000 - w.fighters[5]!.hp).toBe(150);
    expect(5000 - w.fighters[2]!.hp).toBe(150);
    expect(hits(ev).filter((e) => e.targetId === 5).every((e) => e.multiplier === 1)).toBe(true);
    expect(hits(ev).filter((e) => e.targetId === 2).every((e) => e.multiplier === 1)).toBe(true);
    // Kẹp release NEVER grants Nhiệt đan
    expect(w.fighters[0]!.nhietDan).toBe(0);
    expect(ev.some((e) => e.type === 'nhietDan')).toBe(false);

    // Kẹp release carry on evade: top-2 nearest splash evader takes 0.6 * (multiplier - 1), 3rd evader takes 0
    const wKepEv = mkMulti(8, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach', maxHp: 5000 },
      { id: 1, teamId: 1, x: 1.0, z: 0, characterId: 'thietThuong', maxHp: 5000 },
      { id: 2, teamId: 1, x: 0, z: 1.1, characterId: 'thietThuong', maxHp: 5000, evadeChance: 1 }, // 1st splash -> carry (4-1)=3 -> 0.6*250*3 = 450
      { id: 3, teamId: 1, x: -1.3, z: 0, characterId: 'thietThuong', maxHp: 5000 }, // 2nd splash -> 0.6*250*4 = 600
      { id: 4, teamId: 1, x: 0, z: -1.6, characterId: 'thietThuong', maxHp: 5000, evadeChance: 1 }, // 3rd splash (mult=1) -> evades -> 0
    ]);
    wKepEv.fighters[0]!.kepBank = { targetId: 1, count: 3, lastKepTick: 0 };
    run(wKepEv, 120, (t) =>
      t === 0
        ? [
            { actor: 0, type: 'target', targetId: 1, autoAttack: false },
            { actor: 0, type: 'skill', skillId: 'daoPhap' },
          ]
        : []
    );
    expect(5000 - wKepEv.fighters[2]!.hp).toBe(450);
    expect(5000 - wKepEv.fighters[3]!.hp).toBe(600);
    expect(5000 - wKepEv.fighters[4]!.hp).toBe(0);
  });

  it('Nhiệt đan: trúng chính + 3 lan -> +4 (cap 6), nhiều hit/1 cast vẫn tính 1 lần mỗi người, né không cộng, cast xả không cộng', () => {
    // 1. Main + 3 splash = +4 across 3-hit cast
    const w = mkMulti(11, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach', maxHp: 5000 },
      { id: 1, teamId: 1, x: 1.1, z: 0, characterId: 'thietThuong', maxHp: 5000 },
      { id: 2, teamId: 1, x: 0, z: 1.1, characterId: 'thietThuong', maxHp: 5000 },
      { id: 3, teamId: 1, x: -1.1, z: 0, characterId: 'thietThuong', maxHp: 5000 },
      { id: 4, teamId: 1, x: 0, z: -1.1, characterId: 'thietThuong', maxHp: 5000 },
    ]);
    const ev = run(w, 120, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []));
    const ndEvs = ev.filter((e): e is Extract<SimEvent, { type: 'nhietDan' }> => e.type === 'nhietDan');
    expect(ndEvs.map((e) => e.count)).toEqual([1, 2, 3, 4]);
    expect(w.fighters[0]!.nhietDan).toBe(4);

    // 2. Cap strictly at NHIET_DAN_MAX (6) when starting at 4 with main + 3 splash
    const wCap = mkMulti(12, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach', maxHp: 5000 },
      { id: 1, teamId: 1, x: 1.1, z: 0, characterId: 'thietThuong', maxHp: 5000 },
      { id: 2, teamId: 1, x: 0, z: 1.1, characterId: 'thietThuong', maxHp: 5000 },
      { id: 3, teamId: 1, x: -1.1, z: 0, characterId: 'thietThuong', maxHp: 5000 },
      { id: 4, teamId: 1, x: 0, z: -1.1, characterId: 'thietThuong', maxHp: 5000 },
    ]);
    wCap.fighters[0]!.nhietDan = 4;
    const evCap = run(wCap, 120, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []));
    const ndCap = evCap.filter((e): e is Extract<SimEvent, { type: 'nhietDan' }> => e.type === 'nhietDan');
    expect(ndCap.map((e) => e.count)).toEqual([5, 6]);
    expect(wCap.fighters[0]!.nhietDan).toBe(NHIET_DAN_MAX);

    // 3. Evaded splash target does NOT grant Nhiệt đan while evading, then grants ONCE when later hit lands
    const wEv = mkMulti(13, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach', maxHp: 5000 },
      { id: 1, teamId: 1, x: 1.1, z: 0, characterId: 'thietThuong', maxHp: 5000 },
      { id: 2, teamId: 1, x: 0, z: 1.1, characterId: 'thietThuong', maxHp: 5000, evadeChance: 1 },
    ]);
    run(wEv, 30, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []));
    // Hit 0 at tick 23: main landed (+1), splash 2 evaded (+0)
    expect(wEv.fighters[0]!.nhietDan).toBe(1);
    wEv.fighters[2]!.evadeChance = 0;
    run(wEv, 90);
    // Hit 1 at tick 40: splash 2 landed (+1), hit 2 at tick 72: already counted for 2 (+0) -> total 2
    expect(wEv.fighters[0]!.nhietDan).toBe(2);
  });

  it('Nộ, TLC tier, và proc tăng dame của Đao làm dame lan tăng tỉ lệ như hit chính (và Nhiệt đan tác dụng giống hit chính)', () => {
    // 1. Nộ (+40% outgoing, -30% incoming) & Đao procs (45% + 30% + 125% = +200%)
    setForcedProcs(['daoBaoKich', 'daoPhaGiap', 'daoChanVu']);
    const w = mkMulti(21, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach', maxHp: 10000 },
      { id: 1, teamId: 1, x: 1.1, z: 0, characterId: 'thietThuong', maxHp: 10000 },
      { id: 2, teamId: 1, x: 0, z: 1.1, characterId: 'thietThuong', maxHp: 10000 },
      { id: 3, teamId: 1, x: -1.1, z: 0, characterId: 'thietThuong', maxHp: 10000 },
    ]);
    w.fighters[0]!.rageTicks = 500; // +40% base damage
    w.fighters[3]!.rageTicks = 500; // -30% incoming base damage
    run(w, 120, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []));
    // Base per hit: [70, 80, 100]; proc bonus per hit: [166, 167, 167] (sum 500)
    // Main (no enemy rage): round(70*1.4)+166=264, round(80*1.4)+167=279, round(100*1.4)+167=307 -> total 850
    expect(10000 - w.fighters[1]!.hp).toBe(850);
    // Splash 2 (no enemy rage): round(42*1.4 + 166*0.6)=round(158.4)=158, round(48*1.4 + 167*0.6)=round(167.4)=167, round(60*1.4 + 167*0.6)=round(184.2)=184 -> 509
    expect(10000 - w.fighters[2]!.hp).toBe(509);
    // Splash 3 (with enemy rage -30%): round(42*1.4*0.7 + 99.6)=141, round(48*1.4*0.7 + 100.2)=147, round(60*1.4*0.7 + 100.2)=159 -> 447
    expect(10000 - w.fighters[3]!.hp).toBe(447);
    setForcedProcs([]);

    // 2. TLC tier multiplier (superHard = 1.15x) scales splash damage like main hit
    const wTlc = mkMulti(
      22,
      [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach', tier: 'superHard', maxHp: 5000 },
        { id: 1, teamId: 1, x: 1.1, z: 0, characterId: 'thietThuong', tier: 'hard', maxHp: 5000 },
        { id: 2, teamId: 1, x: 0, z: 1.1, characterId: 'thietThuong', tier: 'hard', maxHp: 5000 },
      ],
      'theLucChien',
    );
    run(wTlc, 120, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []));
    // Main: round(70*1.15)=81, round(80*1.15)=92, round(100*1.15)=115 -> 288
    expect(5000 - wTlc.fighters[1]!.hp).toBe(288);
    // Splash: round(42*1.15)=48, round(48*1.15)=55, round(60*1.15)=69 -> 172
    expect(5000 - wTlc.fighters[2]!.hp).toBe(172);

    // 3. Nhiệt đan stacks affect daoPhap splash identically to main hit, and F1 splash charges F2 faster
    const wNd0 = mkMulti(23, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach', maxHp: 5000 },
      { id: 1, teamId: 1, x: 1.1, z: 0, characterId: 'thietThuong', maxHp: 5000 },
      { id: 2, teamId: 1, x: 0, z: 1.1, characterId: 'thietThuong', maxHp: 5000 },
    ]);
    const wNd6 = mkMulti(23, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach', maxHp: 5000 },
      { id: 1, teamId: 1, x: 1.1, z: 0, characterId: 'thietThuong', maxHp: 5000 },
      { id: 2, teamId: 1, x: 0, z: 1.1, characterId: 'thietThuong', maxHp: 5000 },
    ]);
    wNd6.fighters[0]!.nhietDan = 6;
    run(wNd0, 120, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []));
    run(wNd6, 120, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []));
    expect(5000 - wNd6.fighters[1]!.hp).toBe(5000 - wNd0.fighters[1]!.hp);
    expect(5000 - wNd6.fighters[2]!.hp).toBe(5000 - wNd0.fighters[2]!.hp);
  });

  it('né/phản đòn xét riêng từng đối thủ lan; splash không gây lan đệ quy; không lan khi chính né cả chiêu hoặc chết trước hit nổ', () => {
    setForcedProcs([]);

    // 1. Splash targets include Đao khách (Phản đòn) & Kiếm khách (hit dodge) & Ninja (cast dodge) — no recursion
    let sawSplashReflect = false;
    let sawSplashKiemDodge = false;
    let sawSplashNinjaDodge = false;
    for (let seed = 1; seed <= 80; seed += 1) {
      const w = mkMulti(seed * 13, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach', maxHp: 5000 },
        { id: 1, teamId: 1, x: 1.1, z: 0, characterId: 'thietThuong', maxHp: 5000 },
        { id: 2, teamId: 1, x: 0, z: 1.1, characterId: 'daoKhach', maxHp: 5000 }, // Phản đòn on splash
        { id: 3, teamId: 1, x: -1.1, z: 0, characterId: 'kiemKhach', maxHp: 5000 }, // 40% hit dodge
        { id: 4, teamId: 1, x: 0, z: -1.1, characterId: 'ninja', maxHp: 5000 }, // 30% cast dodge
      ]);
      const ev = run(w, 120, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []));
      if (reflects(ev).some((r) => r.actor === 2)) {
        sawSplashReflect = true;
        // Reflected hit only hits attacker 0, never splashes back onto team 0 allies/self or team 1
        expect(reflects(ev).every((r) => r.attackerId === 0)).toBe(true);
      }
      if (hits(ev).some((e) => e.targetId === 3 && e.evaded)) sawSplashKiemDodge = true;
      const h4 = hits(ev).filter((e) => e.targetId === 4);
      if (h4.some((e) => e.evaded)) {
        sawSplashNinjaDodge = true;
        expect(h4).toHaveLength(1);
        expect(w.fighters[4]!.hp).toBe(5000);
      }
      if (sawSplashReflect && sawSplashKiemDodge && sawSplashNinjaDodge) break;
    }
    expect(sawSplashReflect).toBe(true);
    expect(sawSplashKiemDodge).toBe(true);
    expect(sawSplashNinjaDodge).toBe(true);

    // 2. Main target is Ninja and dodges whole cast (both normal & kẹp release) -> ZERO splash on bystanders
    let verifiedNormalCastDodge = false;
    let verifiedReleaseCastDodge = false;
    for (let seed = 1; seed <= 80; seed += 1) {
      const wn = mkMulti(seed * 7, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach', maxHp: 5000 },
        { id: 1, teamId: 1, x: 1.1, z: 0, characterId: 'ninja', maxHp: 5000 },
        { id: 2, teamId: 1, x: 0, z: 1.1, characterId: 'thietThuong', maxHp: 5000 },
      ]);
      const evN = run(wn, 120, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []));
      if (hits(evN).some((e) => e.targetId === 1 && e.evaded)) {
        verifiedNormalCastDodge = true;
        expect(wn.fighters[2]!.hp).toBe(5000);
        expect(hits(evN).some((e) => e.targetId === 2)).toBe(false);
        expect(wn.fighters[0]!.nhietDan).toBe(0);
      }

      const wr = mkMulti(seed * 7, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach', maxHp: 5000 },
        { id: 1, teamId: 1, x: 1.1, z: 0, characterId: 'ninja', maxHp: 5000 },
        { id: 2, teamId: 1, x: 0, z: 1.1, characterId: 'thietThuong', maxHp: 5000 },
      ]);
      wr.fighters[0]!.kepBank = { targetId: 1, count: 2, lastKepTick: 0 };
      const evR = run(wr, 120, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []));
      if (hits(evR).some((e) => e.targetId === 1 && e.evaded)) {
        verifiedReleaseCastDodge = true;
        expect(5000 - wr.fighters[1]!.hp).toBe(500); // Ninja still takes accumulated kẹp carry (250 * 2)
        expect(wr.fighters[2]!.hp).toBe(5000); // Zero splash when main cast was dodged
        expect(hits(evR).some((e) => e.targetId === 2)).toBe(false);
      }
      if (verifiedNormalCastDodge && verifiedReleaseCastDodge) break;
    }
    expect(verifiedNormalCastDodge).toBe(true);
    expect(verifiedReleaseCastDodge).toBe(true);

    // 3. Main target dies on hit 0 -> hit 0 splashes, hits 1 & 2 do NOT happen or splash
    const wMainDie = mkMulti(31, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach', maxHp: 5000 },
      { id: 1, teamId: 1, x: 1.1, z: 0, characterId: 'thietThuong', maxHp: 50 }, // dies on hit 0 (70 dmg)
      { id: 2, teamId: 1, x: 0, z: 1.1, characterId: 'thietThuong', maxHp: 5000 },
    ]);
    const evDie = run(wMainDie, 120, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []));
    expect(wMainDie.fighters[1]!.hp).toBe(0);
    expect(hits(evDie).filter((e) => e.targetId === 2)).toHaveLength(1);
    expect(5000 - wMainDie.fighters[2]!.hp).toBe(42);

    // 4. Main target killed BEFORE hit 0 explodes -> ZERO splash
    const wDeadBefore = mkMulti(32, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach', maxHp: 5000 },
      { id: 1, teamId: 1, x: 1.1, z: 0, characterId: 'thietThuong', maxHp: 40 },
      { id: 2, teamId: 1, x: 0, z: 1.1, characterId: 'thietThuong', maxHp: 5000 },
      { id: 3, teamId: 0, x: 1.2, z: 0.5, characterId: 'ninja', maxHp: 5000 },
    ]);
    const evDeadBefore = run(wDeadBefore, 120, (t) => {
      if (t === 0) {
        return [
          { actor: 0, type: 'target', targetId: 1, autoAttack: false },
          { actor: 0, type: 'skill', skillId: 'daoPhap' },
          { actor: 3, type: 'target', targetId: 1, autoAttack: false },
          { actor: 3, type: 'skill', skillId: 'normal' }, // Ninja normal lands at tick 12 before Đao commit at tick 23
        ];
      }
      return [];
    });
    expect(wDeadBefore.fighters[1]!.hp).toBe(0);
    expect(wDeadBefore.fighters[2]!.hp).toBe(5000);
    expect(hits(evDeadBefore).some((e) => e.targetId === 2)).toBe(false);
  });

  it('tất định, hashWorld và snapshot/wire rollback mid-cast khớp bit-exact', () => {
    const setup = () =>
      mkMulti(42, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach', maxHp: 5000 },
        { id: 1, teamId: 1, x: 1.1, z: 0, characterId: 'thietThuong', maxHp: 5000 },
        { id: 2, teamId: 1, x: 0, z: 1.1, characterId: 'thietThuong', maxHp: 5000 },
        { id: 3, teamId: 1, x: -1.1, z: 0, characterId: 'kiemKhach', maxHp: 5000 },
        { id: 4, teamId: 1, x: 0, z: -1.1, characterId: 'ninja', maxHp: 5000 },
      ]);

    const wA = setup();
    const wB = setup();
    const cmds = (t: number): Command[] => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []);
    const evA = run(wA, 120, cmds);
    const evB = run(wB, 120, cmds);
    expect(hashWorld(wA)).toBe(hashWorld(wB));
    expect(evA).toEqual(evB);

    // Mid-cast snapshot & wire round-trip between hit 0 (tick 23) and hit 1 (tick 40)
    const wMid = setup();
    run(wMid, 25, cmds);
    expect(wMid.fighters[0]!.nhietDan).toBeGreaterThanOrEqual(2);
    const snap = snapshotWorld(wMid);
    const wire = JSON.parse(JSON.stringify(compressSnapshot(snap)));
    const roster = wMid.fighters.map((f) => ({
      id: f.id,
      teamId: f.teamId,
      name: f.name,
      isBot: false,
      characterId: f.characterId,
    }));
    const wRestored = restoreWorld(decompressSnapshot(wire, wMid.config, roster));
    expect(hashWorld(wRestored)).toBe(hashWorld(wMid));

    run(wMid, 95);
    run(wRestored, 95);
    expect(hashWorld(wRestored)).toBe(hashWorld(wMid));
    expect(wRestored.fighters[0]!.nhietDan).toBe(wMid.fighters[0]!.nhietDan);
  });

  it('VFX vòng sóng chém 2m (theo vfxIntensity), popup sát thương lan, i18n mô tả luật lan', () => {
    expect(t('skilldesc.daoPhap')).toContain('2m');
    expect(t('charinfo.daoKhach.f1')).toContain('2m');

    const w = mkMulti(1, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach', maxHp: 5000 },
      { id: 1, teamId: 1, x: 1.1, z: 0, characterId: 'thietThuong', maxHp: 5000 },
      { id: 2, teamId: 1, x: 0, z: 1.1, characterId: 'thietThuong', maxHp: 5000 },
      { id: 3, teamId: 1, x: -1.1, z: 0, characterId: 'thietThuong', maxHp: 5000 },
    ]);

    const vfx = createVfxSystem();
    setVfxIntensity(0.4);
    const ringMat = (vfx.group.getObjectByName('vfx-rings') as THREE.Mesh).material as THREE.ShaderMaterial;
    expect(ringMat.uniforms.uVfxIntensity).toBe(SHARED_VFX_INTENSITY_UNIFORM);
    expect(ringMat.uniforms.uVfxIntensity!.value).toBeCloseTo(0.4, 6);

    const models = w.fighters.map(() => makeMiniModelForDao());
    const ctrls = models.map((m) => createCharacterAnimController(m));
    const scene = new THREE.Scene();
    for (const m of models) scene.add(m.group);
    const audio = createAudioEngine({
      createContext: () => null,
      storage: { getItem: () => null, setItem: () => {} },
    });
    const presenter = createMatchPresenter(models, ctrls, w.fighters, { scene, vfx, audio });
    const overlay = createCombatOverlayState(COMBAT_POPUP_POOL_SIZE, NAMETAG_POOL_SIZE, 0);

    // Run through hit 0 at tick 23
    const ev = run(w, 25, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'daoPhap' }] : []));
    const hit23 = ev.filter((e) => e.tick === 23);
    presenter.onTickEvents(hit23, w);
    // 1 main hit ring + 2 splash hit rings + 1 2m splash wave ring around Đao khách = 4 rings (only 1 2m wave even with 2 splash hits)
    expect(vfx.getStats().rings).toBe(4);
    vfx.update(0.35);
    expect(vfx.getStats().rings).toBe(0);

    feedCombatOverlayEvents(overlay, hit23, w, (id) => {
      const f = w.fighters.find((item) => item.id === id)!;
      return { x: f.x, z: f.z, topY: 1.8 };
    });
    const dmgPopups2 = overlay.slots.filter((s) => s.active && s.targetId === 2 && s.kind === 'damage');
    const dmgPopups3 = overlay.slots.filter((s) => s.active && s.targetId === 3 && s.kind === 'damage');
    expect(dmgPopups2[0]?.text).toBe('42');
    expect(dmgPopups3[0]?.text).toBe('42');

    // No splash -> no 2m wave ring
    vfx.resetRound();
    presenter.onTickEvents(
      [{ type: 'hit', tick: 23, actor: 0, targetId: 1, skillId: 'daoPhap', dmg: 70, evaded: false, hitIndex: 0, multiplier: 1 }],
      w,
    );
    expect(vfx.getStats().rings).toBe(1);

    presenter.dispose();
    vfx.dispose();
    audio.dispose();
  });
});
