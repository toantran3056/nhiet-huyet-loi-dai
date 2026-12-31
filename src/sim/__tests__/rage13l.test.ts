import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createAudioEngine, type SfxKind } from '../../audio';
import { setSecondaryFxEnabled, setVfxIntensity } from '../../game/fxSettings';
import { createMatchPresenter, type FighterPoseSample } from '../../game/presenter';
import { t } from '../../i18n';
import { compressSnapshot, decompressSnapshot } from '../../net/protocol';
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
  VFX_RAGE_AURA_POOL_SIZE,
  VFX_RAGE_SPRITES_PER_ACTOR,
  createCombatOverlayState,
  createVfxSystem,
  feedCombatOverlayEvents,
} from '../../render/vfx';
import { createMatchHud } from '../../ui';
import { PHONG_LOI_SKILL } from '../skills';
import { setAutoPotionEnabled } from '../combat';
import {
  RAGE_CHANCE_BONUS,
  RAGE_DAMAGE_DEALT_MULT,
  RAGE_DAMAGE_TAKEN_MULT,
  RAGE_DURATION_TICKS,
  RAGE_HIT_THRESHOLD,
} from '../config';
import { rageAdjustedChance, rollProcs, setForcedProcs } from '../procs';
import type { Command, FighterInit, SimEvent, World } from '../types';
import { createWorld, hashWorld, restoreWorld, snapshotWorld, step } from '../world';

function mk(seed: number, fighters: readonly [FighterInit, FighterInit, ...FighterInit[]]): World {
  return createWorld({
    seed,
    config: { countdownTicks: 0 },
    fighters,
  });
}

function run(w: World, ticks: number, cmdsAt: (t: number) => Command[] = () => []): SimEvent[] {
  const out: SimEvent[] = [];
  for (let t = 0; t < ticks; t += 1) out.push(...step(w, cmdsAt(t)));
  return out;
}

const hits = (ev: SimEvent[]) =>
  ev.filter((e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit');

function landSingleNormalHit(w: World, attackerId: number, targetId: number): SimEvent[] {
  const atk = w.fighters.find((f) => f.id === attackerId)!;
  atk.state = 'idle';
  atk.cast = null;
  atk.cooldowns = {};
  return run(w, 60, (t) =>
    t === 0
      ? [
          { actor: attackerId, type: 'target', targetId, autoAttack: false },
          { actor: attackerId, type: 'skill', skillId: 'normal' },
        ]
      : [],
  );
}

class StubEl {
  tagName: string;
  children: StubEl[] = [];
  parentNode: StubEl | null = null;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  className = '';
  textContent = '';
  type = '';
  title = '';
  src = '';
  alt = '';
  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }
  addEventListener(): void {}
  removeEventListener(): void {}
  setAttribute(k: string, v: string): void {
    this.attributes.set(k, v);
  }
  appendChild(c: StubEl): StubEl {
    c.parentNode = this;
    this.children.push(c);
    return c;
  }
  append(...nodes: StubEl[]): void {
    for (const n of nodes) this.appendChild(n);
  }
  replaceChildren(...nodes: StubEl[]): void {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    for (const n of nodes) this.appendChild(n);
  }
  remove(): void {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }
  querySelector(selector: string): StubEl | null {
    const m = selector.match(/^\[data-testid="([^"]+)"\]$/);
    if (!m) return null;
    const targetId = m[1];
    const visit = (node: StubEl): StubEl | null => {
      if (node.dataset.testid === targetId) return node;
      for (const ch of node.children) {
        const hit = visit(ch);
        if (hit) return hit;
      }
      return null;
    };
    return visit(this);
  }
}

function createMiniModel(): CharacterModelHandle {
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

describe('13l: Thanh Nộ và trạng thái Nộ', () => {
  beforeAll(() => {
    setAutoPotionEnabled(false);
    setForcedProcs([]);
  });
  afterAll(() => {
    setAutoPotionEnabled(false);
    setForcedProcs([]);
    setSecondaryFxEnabled(true);
    setVfxIntensity(0.5);
  });

  it('39 đòn trúng chưa Nộ, đòn thứ 40 vào Nộ + bộ đếm về 0 + phát rageStart', () => {
    expect(RAGE_HIT_THRESHOLD).toBe(40);
    expect(RAGE_DURATION_TICKS).toBe(1800);

    const w = mk(1, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 10000, hp: 10000 },
      { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', maxHp: 10000, hp: 10000 },
    ]);

    for (let i = 1; i <= 39; i += 1) {
      const ev = landSingleNormalHit(w, 0, 1);
      expect(ev.some((e) => e.type === 'rageStart')).toBe(false);
      expect(w.fighters[1]!.rageHits).toBe(i);
      expect(w.fighters[1]!.rageTicks).toBe(0);
    }

    // 40th damaging hit triggers Nộ at the exact hit tick and resets rageHits to 0
    const ev40 = landSingleNormalHit(w, 0, 1);
    const hit40 = hits(ev40).find((e) => !e.evaded && e.targetId === 1)!;
    const rageStartEv = ev40.find((e) => e.type === 'rageStart');
    expect(rageStartEv).toEqual({ type: 'rageStart', tick: hit40.tick, actor: 1 });
    expect(w.fighters[1]!.rageHits).toBe(0);
    expect(w.fighters[1]!.rageTicks).toBeGreaterThan(1700);
    expect(w.fighters[1]!.rageTicks).toBeLessThanOrEqual(RAGE_DURATION_TICKS);
  });

  it('đòn bị né, hồi máu, độc trừ maxHp không tích Nộ; đòn lan Ngũ Tinh, Phản đòn, Hút Máu và xả kẹp bị né có tích Nộ', () => {
    // 1. Evaded hits (evadeChance = 1, Kiếm khách dodge, Ninja cast dodge) do NOT increment rageHits
    const wEvade = mk(2, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
      { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000, evadeChance: 1 },
    ]);
    const evMiss = landSingleNormalHit(wEvade, 0, 1);
    expect(hits(evMiss).every((e) => e.evaded)).toBe(true);
    expect(wEvade.fighters[1]!.rageHits).toBe(0);

    // 2. HP potion heal & Bạo Độc maxHp cut do NOT increment rageHits
    const wHealPoison = mk(3, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja', maxHp: 5000, hp: 5000 },
      { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 4000 },
    ]);
    wHealPoison.fighters[0]!.docTan = 1;
    const evPot = run(wHealPoison, 2, (t) =>
      t === 0
        ? [
            { actor: 1, type: 'potion', kind: 'hp' },
            { actor: 0, type: 'skill', skillId: 'baoDoc' },
          ]
        : [],
    );
    expect(evPot.some((e) => e.type === 'potion' && e.actor === 1)).toBe(true);
    expect(wHealPoison.fighters[1]!.poisonTicks).toBeGreaterThan(0);
    expect(wHealPoison.fighters[1]!.rageHits).toBe(0);

    // 3. Ngũ Tinh splash hits increment side target's rageHits (one splash hit per cast = +1)
    setForcedProcs(['nguTinh']);
    const wSplash = mk(4, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
      { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
      { id: 2, teamId: 1, x: 0, z: 2.0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
    ]);
    run(wSplash, 90, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : []));
    expect(wSplash.fighters[1]!.rageHits).toBe(PHONG_LOI_SKILL.hits.length);
    expect(wSplash.fighters[2]!.rageHits).toBe(PHONG_LOI_SKILL.hits.length);
    setForcedProcs([]);

    // 4. Đao khách Phản đòn: Đao khách gets 0 rageHits, attacker takes reflected hit -> +1 rageHits
    let verifiedReflect = false;
    for (let s = 1; s <= 40; s += 1) {
      const wRef = mk(s, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
        { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'daoKhach', maxHp: 5000, hp: 5000 },
      ]);
      const ev = landSingleNormalHit(wRef, 0, 1);
      if (ev.some((e) => e.type === 'reflect')) {
        expect(wRef.fighters[1]!.rageHits).toBe(0);
        expect(wRef.fighters[0]!.rageHits).toBe(1);
        verifiedReflect = true;
        break;
      }
    }
    expect(verifiedReflect).toBe(true);

    // 5. Kiếm khách Hút Máu damage: opponent takes +1 for Hút Máu (in addition to Kiếm khách's F1 hits)
    let verifiedHutMau = false;
    for (let s = 1; s <= 50; s += 1) {
      const wHm = mk(s, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'kiemKhach', maxHp: 900, hp: 500 },
        { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'thietThuong', maxHp: 10000, hp: 10000 },
      ]);
      const ev = run(wHm, 90, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'kiemPhap' }] : []));
      if (ev.some((e) => e.type === 'proc' && e.procId === 'hutMau')) {
        expect(wHm.fighters[1]!.rageHits).toBe(4); // 3 kiemPhap hits + 1 hutMau damage hit
        verifiedHutMau = true;
        break;
      }
    }
    expect(verifiedHutMau).toBe(true);

    // 6. Ninja cast dodge on normal skill = 0 rageHits; dodged kẹp release carry lands accumulated hits -> increments rageHits
    let verifiedNinjaDodge = false;
    let verifiedNinjaKepCarry = false;
    for (let s = 1; s <= 60; s += 1) {
      const wN = mk(s, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
        { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'ninja', maxHp: 5000, hp: 5000 },
      ]);
      const ev = run(wN, 90, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : []));
      if (hits(ev).some((e) => e.evaded)) {
        expect(wN.fighters[1]!.rageHits).toBe(0);
        verifiedNinjaDodge = true;
      }
      const wCarry = mk(s, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
        { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'ninja', maxHp: 5000, hp: 5000 },
      ]);
      wCarry.fighters[0].kepBank = { targetId: 1, count: 2, lastKepTick: 0 };
      const evC = run(wCarry, 90, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : []));
      if (hits(evC).some((e) => e.evaded)) {
        expect(wCarry.fighters[1]!.rageHits).toBe(PHONG_LOI_SKILL.hits.length); // the carried accumulated kẹp hit(s) landed
        verifiedNinjaKepCarry = true;
      }
      if (verifiedNinjaDodge && verifiedNinjaKepCarry) break;
    }
    expect(verifiedNinjaDodge).toBe(true);
    expect(verifiedNinjaKepCarry).toBe(true);
  });

  it('trong Nộ không tích thêm, hết đúng 1800 nhịp (rageEnd tại startTick + 1800), sau khi hết tích lại từ 0', () => {
    const w = mk(7, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 20000, hp: 20000 },
      { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', maxHp: 20000, hp: 20000 },
    ]);
    w.fighters[1]!.rageHits = 39;

    // Trigger 40th hit via instant normal cast at tick 24
    const initEv = landSingleNormalHit(w, 0, 1);
    const startEv = initEv.find((e) => e.type === 'rageStart')!;
    expect(startEv).toBeDefined();
    const startTick = startEv.tick;
    // `landSingleNormalHit` advances to w.tick = 60; tickFighterTimers already ran on `startTick` before rageStart,
    // so (w.tick - startTick - 1) ticks of rageTicks have elapsed so far (e.g. ticks 25..59 = 35 ticks).
    const timerTicksElapsed = w.tick - startTick - 1;
    expect(w.fighters[1]!.rageTicks).toBe(RAGE_DURATION_TICKS - timerTicksElapsed);
    expect(w.fighters[1]!.rageHits).toBe(0);

    // Hit victim while in Rage -> rageHits stays 0, rageTicks unaffected (no re-trigger or extend)
    const beforeHitTicks = w.fighters[1]!.rageTicks;
    const midEv = landSingleNormalHit(w, 0, 1);
    expect(midEv.some((e) => e.type === 'rageStart')).toBe(false);
    expect(w.fighters[1]!.rageHits).toBe(0);
    expect(w.fighters[1]!.rageTicks).toBe(beforeHitTicks - 60);

    // Step until w.tick === startTick + 900 (ticks startTick+1 .. startTick+899 executed -> 1 tick remaining)
    const ticksUntilOneLeft = startTick + RAGE_DURATION_TICKS - w.tick;
    const evBeforeEnd = run(w, ticksUntilOneLeft);
    expect(evBeforeEnd.some((e) => e.type === 'rageEnd')).toBe(false);
    expect(w.fighters[1]!.rageTicks).toBe(1);

    // Next tick (tick = startTick + 900): rageTicks reaches 0 and rageEnd fires at exact tick startTick + 900
    const evAt900 = run(w, 1);
    const endEv = evAt900.find((e) => e.type === 'rageEnd');
    expect(endEv).toEqual({ type: 'rageEnd', tick: startTick + RAGE_DURATION_TICKS, actor: 1 });
    expect(w.fighters[1]!.rageTicks).toBe(0);
    expect(w.fighters[1]!.rageHits).toBe(0);

    // Hits after Rage ends accumulate rageHits from 0 again
    landSingleNormalHit(w, 0, 1);
    expect(w.fighters[1]!.rageHits).toBe(1);
  });

  it('sát thương gây ra +40% gốc, nhận −30% gốc, cả hai bên cùng Nộ ×1.4 rồi ×0.7, kẹp nhân trên gốc đã chỉnh và không nhân bonus proc', () => {
    expect(RAGE_DAMAGE_DEALT_MULT).toBe(1.4);
    expect(RAGE_DAMAGE_TAKEN_MULT).toBe(0.7);

    // 1. Attacker in Rage (+40% base) with Phong Lôi: 280 * 1.4 = 392 (one hit)
    const wAtk = mk(1, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
      { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
    ]);
    wAtk.fighters[0]!.rageTicks = 500;
    const hAtk = hits(run(wAtk, 80, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : [])));
    expect(hAtk.map((e) => e.dmg)).toEqual([392]);
    expect(hAtk.reduce((s, e) => s + e.dmg, 0)).toBe(392);

    // 2. Attacker in Rage with kẹp ×3 + Nhất Điểm (+560 flat) + Bạo Kích (+224 flat):
    //    kẹp multiplies adjusted base (280*1.4*3 = 1176), flat proc bonuses NOT multiplied by +40% or kẹp (+784 = 1960)
    setForcedProcs(['nhatDiem', 'baoKich']);
    const wKepProc = mk(1, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
      { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', maxHp: 10000, hp: 10000 },
    ]);
    wKepProc.fighters[0]!.rageTicks = 500;
    wKepProc.fighters[0]!.kepBank = { targetId: 1, count: 2, lastKepTick: 0 };
    const hKepProc = hits(run(wKepProc, 90, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : [])));
    expect(hKepProc.reduce((s, e) => s + e.dmg, 0)).toBe(1176 + 560 + 224);
    setForcedProcs([]);

    // 3. Defender in Rage (-30% base) with kẹp ×3 + Bạo Kích (+224 flat):
    //    base 280 -> 196; kẹp ×3 = 196*3 = 588; Bạo Kích +224 unchanged -> 812
    setForcedProcs(['baoKich']);
    const wDef = mk(1, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
      { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', maxHp: 10000, hp: 10000 },
    ]);
    wDef.fighters[1]!.rageTicks = 500;
    wDef.fighters[0]!.kepBank = { targetId: 1, count: 2, lastKepTick: 0 };
    const hDef = hits(run(wDef, 90, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : [])));
    expect(hDef.reduce((s, e) => s + e.dmg, 0)).toBe(588 + 224);
    setForcedProcs([]);

    // 4. Both in Rage (×1.4 then ×0.7):
    //    Normal 50 -> 50 * 1.4 * 0.7 = 49
    const wBothNorm = mk(1, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
      { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
    ]);
    wBothNorm.fighters[0]!.rageTicks = 500;
    wBothNorm.fighters[1]!.rageTicks = 500;
    expect(hits(landSingleNormalHit(wBothNorm, 0, 1))[0]!.dmg).toBe(49);

    //    Phong Lôi kẹp ×5 (count=4): 280 * 1.4 * 0.7 * 5 = 1372 (one hit)
    const wBothKep = mk(1, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
      { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', maxHp: 10000, hp: 10000 },
    ]);
    wBothKep.fighters[0]!.rageTicks = 500;
    wBothKep.fighters[1]!.rageTicks = 500;
    wBothKep.fighters[0]!.kepBank = { targetId: 1, count: 4, lastKepTick: 0 };
    const hBothKep = hits(run(wBothKep, 90, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : [])));
    expect(hBothKep.map((e) => e.dmg)).toEqual([1372]);
    expect(hBothKep.reduce((s, e) => s + e.dmg, 0)).toBe(1372);
  });

  it('tỉ lệ mọi khả năng +5 điểm % (procs, Ngũ Tinh/Nhất Điểm, Khóa Chân, Ám Ảnh, Hút Máu, Phản đòn, né & né giảm bởi Chưởng) kẹp 0–1', () => {
    expect(RAGE_CHANCE_BONUS).toBe(0.05);
    expect(rageAdjustedChance(0.98, { rageTicks: 100 })).toBe(1);
    expect(rageAdjustedChance(-0.1, { rageTicks: 0 })).toBe(0);
    expect(rageAdjustedChance(0.2, { rageTicks: 0 })).toBeCloseTo(0.2, 9);
    expect(rageAdjustedChance(0.2, { rageTicks: 10 })).toBeCloseTo(0.25, 9);

    setForcedProcs(null);
    const N = 4000;

    // 1. Thương Khách: nguTinh 35%->40%, nhatDiem 23%->28%, baoKich 25%->30%
    let ngu = 0;
    let nhat = 0;
    let bao = 0;
    for (let s = 1; s <= N; s += 1) {
      const w = mk(s * 7919, [{ id: 0, characterId: 'thietThuong' }, { id: 1, characterId: 'thietThuong' }]);
      w.fighters[0]!.rageTicks = 900;
      const p = rollProcs(w, w.fighters[0]!, 'phongLoi');
      if (p.includes('nguTinh')) ngu += 1;
      if (p.includes('nhatDiem')) nhat += 1;
      if (p.includes('baoKich')) bao += 1;
    }
    expect(ngu / N).toBeGreaterThan(0.38);
    expect(ngu / N).toBeLessThan(0.42);
    expect(nhat / N).toBeGreaterThan(0.26);
    expect(nhat / N).toBeLessThan(0.30);
    expect(bao / N).toBeGreaterThan(0.28);
    expect(bao / N).toBeLessThan(0.32);

    // 2. Quyền sư Khóa Chân 15%->20% & Nộ Chưởng (combo 4) 65%->70% & Ninja Ám Ảnh 20%->25%
    let khoa = 0;
    let noCh = 0;
    let amAnh = 0;
    for (let s = 1; s <= N; s += 1) {
      const w1 = mk(s * 31, [{ id: 0, characterId: 'quyenSu' }, { id: 1, characterId: 'thietThuong' }]);
      w1.fighters[0]!.rageTicks = 900;
      w1.fighters[0]!.combo = 4;
      if (rollProcs(w1, w1.fighters[0]!, 'luot').includes('khoaChan')) khoa += 1;
      if (rollProcs(w1, w1.fighters[0]!, 'chuong').includes('noChuong')) noCh += 1;

      const w2 = mk(s * 37, [{ id: 0, characterId: 'ninja' }, { id: 1, characterId: 'thietThuong' }]);
      w2.fighters[0]!.rageTicks = 900;
      if (rollProcs(w2, w2.fighters[0]!, 'nhatKich').includes('amAnhSatKich')) amAnh += 1;
    }
    expect(khoa / N).toBeGreaterThan(0.18);
    expect(khoa / N).toBeLessThan(0.22);
    expect(noCh / N).toBeGreaterThan(0.68);
    expect(noCh / N).toBeLessThan(0.72);
    expect(amAnh / N).toBeGreaterThan(0.23);
    expect(amAnh / N).toBeLessThan(0.27);

    // 3. Ninja dodge (30%->35%), Ninja dodge vs combo-4 Chưởng ((30%+5)×⅓), Kiếm khách Hút Máu (20%->25%), Đao khách Phản đòn (30%->35%)
    setForcedProcs([]);
    const M = 1000;
    let ninjaDodged = 0;
    let ninjaChuongDodged = 0;
    let kiemDodged = 0;
    let hutMauCount = 0;
    let reflectCount = 0;
    for (let s = 1; s <= M; s += 1) {
      const wn = mk(s * 11, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
        { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'ninja', maxHp: 5000, hp: 5000 },
      ]);
      wn.fighters[1]!.rageTicks = 900;
      if (hits(landSingleNormalHit(wn, 0, 1)).some((e) => e.evaded)) ninjaDodged += 1;

      const wnc = mk(s * 13, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'quyenSu', maxHp: 5000, hp: 5000 },
        { id: 1, teamId: 1, x: 2.0, z: 0, characterId: 'ninja', maxHp: 5000, hp: 5000 },
      ]);
      wnc.fighters[0]!.combo = 4;
      wnc.fighters[0]!.comboTicks = 200;
      wnc.fighters[1]!.rageTicks = 900;
      if (hits(run(wnc, 45, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'chuong' }] : []))).some((e) => e.evaded)) {
        ninjaChuongDodged += 1;
      }

      const wk = mk(s * 17, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
        { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'kiemKhach', maxHp: 900, hp: 500 },
      ]);
      wk.fighters[1]!.rageTicks = 900;
      const evK = landSingleNormalHit(wk, 0, 1);
      if (hits(evK).some((e) => e.evaded)) kiemDodged += 1;
      else if (evK.some((e) => e.type === 'proc' && e.procId === 'hutMau')) hutMauCount += 1;

      const wd = mk(s * 19, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
        { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'daoKhach', maxHp: 5000, hp: 5000 },
      ]);
      wd.fighters[1]!.rageTicks = 900;
      if (landSingleNormalHit(wd, 0, 1).some((e) => e.type === 'reflect')) reflectCount += 1;
    }
    expect(ninjaDodged / M).toBeGreaterThan(0.31);
    expect(ninjaDodged / M).toBeLessThan(0.39);
    expect(ninjaChuongDodged / M).toBeGreaterThan(0.08); // 16k: (30% + 5) × ⅓ ≈ 11.7%;
    expect(ninjaChuongDodged / M).toBeLessThan(0.155);
    expect(kiemDodged / M).toBeGreaterThan(0.41);
    expect(kiemDodged / M).toBeLessThan(0.49);
    const kiemLanded = M - kiemDodged;
    expect(hutMauCount / kiemLanded).toBeGreaterThan(0.20);
    expect(hutMauCount / kiemLanded).toBeLessThan(0.30);
    expect(reflectCount / M).toBeGreaterThan(0.31);
    expect(reflectCount / M).toBeLessThan(0.39);
  });

  it('reset rageHits & rageTicks khi chết (kể cả đòn chí mạng ở hit 39) và khi sang hiệp mới', () => {
    // 1. Lethal 40th hit kills victim -> no rageStart, rageHits=0, rageTicks=0
    const wLethal = mk(1, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
      { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 20 },
    ]);
    wLethal.fighters[1]!.rageHits = 39;
    const evLethal = landSingleNormalHit(wLethal, 0, 1);
    expect(evLethal.some((e) => e.type === 'death' && e.actor === 1)).toBe(true);
    expect(evLethal.some((e) => e.type === 'rageStart')).toBe(false);
    expect(wLethal.fighters[1]!.rageHits).toBe(0);
    expect(wLethal.fighters[1]!.rageTicks).toBe(0);

    // 2. Dying while in Rage emits rageEnd and clears rageTicks/rageHits; round transition clears survivor's rage too
    const wRound = createWorld({
      seed: 1,
      config: { countdownTicks: 0, rounds: 3, roundEndWaitTicks: 2 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
        { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 20 },
      ],
    });
    wRound.fighters[0]!.rageHits = 22;
    wRound.fighters[0]!.rageTicks = 400;
    wRound.fighters[1]!.rageTicks = 600;
    const evKill = landSingleNormalHit(wRound, 0, 1);
    expect(evKill.some((e) => e.type === 'rageEnd' && e.actor === 1)).toBe(true);
    expect(wRound.fighters[1]!.rageTicks).toBe(0);
    expect(wRound.fighters[1]!.rageHits).toBe(0);

    // Step across roundEndWaitTicks=2 to start round 2 -> survivor's rage state resets
    run(wRound, 5);
    expect(wRound.round).toBe(2);
    expect(wRound.fighters[0]!.rageHits).toBe(0);
    expect(wRound.fighters[0]!.rageTicks).toBe(0);
    expect(wRound.fighters[1]!.rageHits).toBe(0);
    expect(wRound.fighters[1]!.rageTicks).toBe(0);
  });

  it('rageHits & rageTicks giữ bit-exact qua snapshotWorld / restoreWorld / hashWorld / wire protocol', () => {
    const w = mk(5, [
      { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong' },
      { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'kiemKhach' },
    ]);
    const h0 = hashWorld(w);

    const wDiffHits = restoreWorld(snapshotWorld(w));
    wDiffHits.fighters[0]!.rageHits = 17;
    expect(hashWorld(wDiffHits)).not.toBe(h0);

    const wDiffTicks = restoreWorld(snapshotWorld(w));
    wDiffTicks.fighters[1]!.rageTicks = 777;
    expect(hashWorld(wDiffTicks)).not.toBe(h0);

    w.fighters[0]!.rageHits = 39;
    w.fighters[1]!.rageTicks = 850;
    const snap = snapshotWorld(w);
    const restored = restoreWorld(snap);
    expect(restored.fighters[0]!.rageHits).toBe(39);
    expect(restored.fighters[1]!.rageTicks).toBe(850);
    expect(hashWorld(restored)).toBe(hashWorld(w));

    const wire = compressSnapshot(snap);
    const roundTripped = decompressSnapshot(
      JSON.parse(JSON.stringify(wire)),
      w.config,
      w.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, isBot: false, characterId: f.characterId })),
    );
    expect(roundTripped.fighters[0]!.rageHits).toBe(39);
    expect(roundTripped.fighters[1]!.rageTicks).toBe(850);
    expect(hashWorld(restoreWorld(roundTripped))).toBe(hashWorld(w));
  });

  it('HUD thanh Nộ hiện đúng %, màu đỏ rực & thanh thời gian rút dần khi Nộ, chuỗi vi.ts đầy đủ', () => {
    expect(t('hud.rage')).toBe('Nộ');
    expect(t('combat.rageStart')).toBe('Nộ!');
    expect(t('select.procGuideBody')).toContain('Nộ');
    expect(t('select.rageGuideBody')).toContain('40');

    const prevWin = (globalThis as { window?: unknown }).window;
    const prevDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { window?: unknown }).window = {
      addEventListener: () => {},
      removeEventListener: () => {},
      innerWidth: 1280,
      innerHeight: 720,
    };
    (globalThis as { document?: unknown }).document = {
      createElement: (tag: string) => new StubEl(tag),
      createElementNS: (_ns: string, tag: string) => new StubEl(tag),
      createTextNode: (text: string) => {
        const el = new StubEl('#text');
        el.textContent = text;
        return el;
      },
    };

    try {
      const host = new StubEl('div');
      const hud = createMatchHud({ playerVariant: 'azure', opponentVariant: 'crimson' });
      hud.mount(host as unknown as HTMLElement);

      const w = mk(1, [{ id: 0 }, { id: 1 }]);
      const rageWrap = host.querySelector('[data-testid="hud-p1-rage-wrap"]')!;
      const rageFill = host.querySelector('[data-testid="hud-p1-rage-fill"]')!;
      const rageText = host.querySelector('[data-testid="hud-p1-rage-text"]')!;
      expect(rageWrap).not.toBeNull();
      // Opponent card must NOT show a rage bar
      expect(host.querySelector('[data-testid="hud-opponent-frame"]')?.querySelector('[data-testid="hud-p1-rage-wrap"]')).toBeNull();

      // Verify rage bar sits directly beneath MP bar in player bars column
      const mpFill = host.querySelector('[data-testid="hud-p1-mp-fill"]')!;
      const barsCol = mpFill.parentNode!.parentNode!;
      const mpIdx = barsCol.children.indexOf(mpFill.parentNode!);
      expect(barsCol.children[mpIdx + 1]).toBe(rageWrap);

      // 0% -> 25% -> 97.5%
      hud.update(w, 0.016, 0);
      expect(rageFill.style.width).toBe('0.0%');
      expect(rageText.textContent).toBe('Nộ: 0%');
      expect(rageWrap.dataset.raging).toBe('false');

      w.fighters[0]!.rageHits = 10;
      hud.update(w, 0.016, 0);
      expect(rageFill.style.width).toBe('25.0%');
      expect(rageText.textContent).toBe('Nộ: 25%');

      w.fighters[0]!.rageHits = 39;
      hud.update(w, 0.016, 0);
      expect(rageFill.style.width).toBe('97.5%');
      expect(rageText.textContent).toBe('Nộ: 97.5%');

      // Active Nộ: 1800 ticks (30.0s) -> 900 ticks (15.0s)
      w.fighters[0]!.rageHits = 0;
      w.fighters[0]!.rageTicks = 1800;
      hud.update(w, 0.016, 0);
      expect(rageWrap.dataset.raging).toBe('true');
      expect(rageFill.style.width).toBe('100.0%');
      expect(rageText.textContent).toBe('Nộ: 30.0s');

      w.fighters[0]!.rageTicks = 900;
      hud.update(w, 0.016, 0);
      expect(rageFill.style.width).toBe('50.0%');
      expect(rageText.textContent).toBe('Nộ: 15.0s');

      hud.unmount();
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
      if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = prevDoc;
    }
  });

  it('VFX viền bụi lửa đỏ dùng pool, bám nhân vật, tắt khi hết/chết, nối vfxIntensity & secondaryFx, và chữ nổi "Nộ!"', () => {
    // 1. Floating "Nộ!" popup in CombatOverlay
    const w = mk(1, [
      { id: 0, teamId: 0, x: 0, z: 0 },
      { id: 1, teamId: 1, x: 2, z: 0 },
    ]);
    const overlay = createCombatOverlayState(COMBAT_POPUP_POOL_SIZE, NAMETAG_POOL_SIZE, 0);
    feedCombatOverlayEvents(
      overlay,
      [{ type: 'rageStart', tick: 50, actor: 1 }],
      w,
      (id) => (id === 0 ? { x: 0, z: 0, topY: 1.8 } : { x: 2, z: 0, topY: 1.8 }),
    );
    const ragePopup = overlay.slots.find((s) => s.active && s.text === 'Nộ!');
    expect(ragePopup).toBeDefined();
    expect(ragePopup!.targetId).toBe(1);

    // 2. VFX pool, shader intensity uniform, secondaryFx gating & presenter lifecycle
    setSecondaryFxEnabled(true);
    setVfxIntensity(1.0);
    const vfx = createVfxSystem();
    expect(vfx.poolCaps.rageAuras).toBe(VFX_RAGE_AURA_POOL_SIZE);

    const rageInst = vfx.group.getObjectByName('vfx-rage-aura') as THREE.InstancedMesh;
    expect(rageInst).toBeDefined();
    const rageMat = rageInst.material as THREE.ShaderMaterial;
    expect(rageMat.uniforms.uVfxIntensity).toBe(SHARED_VFX_INTENSITY_UNIFORM);
    expect(rageMat.fragmentShader).toContain('uVfxIntensity');

    setVfxIntensity(0.4);
    expect(rageMat.uniforms.uVfxIntensity!.value).toBeCloseTo(0.4, 6);

    const m0 = createMiniModel();
    const m1 = createMiniModel();
    const c0 = createCharacterAnimController(m0);
    const c1 = createCharacterAnimController(m1);
    const scene = new THREE.Scene();
    scene.add(m0.group, m1.group);
    const audio = createAudioEngine({
      createContext: () => null,
      storage: { getItem: () => null, setItem: () => {} },
    });
    const presenter = createMatchPresenter([m0, m1], [c0, c1], w.fighters, { scene, vfx, audio });
    const poses: [FighterPoseSample, FighterPoseSample] = [
      { x: 0, z: 0, facing: 0 },
      { x: 2, z: 0, facing: 0 },
    ];

    // Activate Rage on fighter 1 for full 1800 ticks and verify aura count & following position
    w.fighters[1]!.rageTicks = RAGE_DURATION_TICKS;
    presenter.onTickEvents([{ type: 'rageStart', tick: 10, actor: 1 }], w);
    poses[1] = { x: 4.5, z: -2.0, facing: 0 };
    w.fighters[1]!.x = 4.5;
    w.fighters[1]!.z = -2.0;
    presenter.update(w, poses, poses, 0, 1 / 60);
    expect(vfx.getStats().rageAuras).toBe(VFX_RAGE_SPRITES_PER_ACTOR);
    expect(rageInst.count).toBe(VFX_RAGE_SPRITES_PER_ACTOR);

    // Aura remains active past the old 15s mark (e.g. tick 1799 with 1 tick left) until rageTicks === 0
    w.fighters[1]!.rageTicks = 1;
    presenter.update(w, poses, poses, 0, 1 / 60);
    expect(vfx.getStats().rageAuras).toBe(VFX_RAGE_SPRITES_PER_ACTOR);

    const mat4 = new THREE.Matrix4();
    rageInst.getMatrixAt(0, mat4);
    const groundPos = new THREE.Vector3().setFromMatrixPosition(mat4);
    expect(groundPos.x).toBeCloseTo(4.5, 4);
    expect(groundPos.z).toBeCloseTo(-2.0, 4);

    // secondaryFx = false reduces aura to 1 lightweight ground rim (0 extra dust sprites)
    setSecondaryFxEnabled(false);
    presenter.update(w, poses, poses, 0, 1 / 60);
    expect(vfx.getStats().rageAuras).toBe(1);
    expect(rageInst.count).toBe(1);

    setSecondaryFxEnabled(true);
    presenter.update(w, poses, poses, 0, 1 / 60);
    expect(vfx.getStats().rageAuras).toBe(VFX_RAGE_SPRITES_PER_ACTOR);

    // Dying or rageEnd clears the aura immediately
    w.fighters[1]!.rageTicks = 0;
    w.fighters[1]!.state = 'dead';
    w.fighters[1]!.hp = 0;
    presenter.onTickEvents([{ type: 'rageEnd', tick: 20, actor: 1 }], w);
    presenter.update(w, poses, poses, 0, 1 / 60);
    expect(vfx.getStats().rageAuras).toBe(0);
    expect(rageInst.count).toBe(0);

    presenter.dispose();
    vfx.dispose();
  });
});
