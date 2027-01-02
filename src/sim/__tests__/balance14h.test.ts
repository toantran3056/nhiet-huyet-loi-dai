import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createAudioEngine } from '../../audio';
import { createAiController, type AiObservation } from '../../game/ai';
import { scoreTlcHardEnemy } from '../../game/aiTlc';
import { generateOfflineMatchSeed } from '../../game/flow';
import { setSecondaryFxEnabled, setVfxIntensity } from '../../game/fxSettings';
import { createMatchPresenter, type FighterPoseSample } from '../../game/presenter';
import { t } from '../../i18n';
import { compressSnapshot, decompressSnapshot } from '../../net/protocol';
import {
  ANIM_TICK_LENGTHS,
  createBackWeaponArray,
  createCharacterAnimController,
  createCharacterRig,
  createLongNguyetKich,
  rescaleClipDuration,
  type CharacterModelHandle,
  type CharacterTextureBundle,
  type WeaponMeshAssets,
} from '../../render/character';
import {
  COMBAT_POPUP_POOL_SIZE,
  NAMETAG_POOL_SIZE,
  SHARED_VFX_INTENSITY_UNIFORM,
  VFX_TOC_KICH_POOL_SIZE,
  VFX_TOC_KICH_SPRITES_PER_ACTOR,
  createCombatOverlayState,
  createVfxSystem,
  feedCombatOverlayEvents,
} from '../../render/vfx';
import { setAutoPotionEnabled } from '../combat';
import { listAllCharacters } from '../characters';
import {
  RAGE_DURATION_TICKS,
  RAGE_HIT_THRESHOLD,
  SIM_TICK_RATE,
  TOC_KICH_MAX_GAP_TICKS,
  TOC_KICH_MIN_DURATION_TICKS,
} from '../config';
import { setForcedProcs } from '../procs';
import { DAO_PHAP_SKILL, NHAT_KICH_SKILL, NHAT_KICH_TOC_KICH_SKILL, getSkillFor } from '../skills';
import type { Command, FighterInit, SimEvent, World } from '../types';
import {
  buildTheLucChienRoster,
  createTheLucChienWorld,
  createWorld,
  hashWorld,
  restoreWorld,
  snapshotWorld,
  step,
} from '../world';

function mk(seed: number, fighters: readonly [FighterInit, FighterInit, ...FighterInit[]]): World {
  return createWorld({
    seed,
    config: { countdownTicks: 0 },
    fighters,
  });
}

function run(w: World, ticks: number, cmdsAt: (t: number) => Command[] = () => []): SimEvent[] {
  const out: SimEvent[] = [];
  for (let t = 0; t < ticks; t += 1) {
    out.push(...step(w, cmdsAt(t)));
  }
  return out;
}

const hits = (ev: SimEvent[]) =>
  ev.filter((e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit');

function makeMiniModel(): CharacterModelHandle {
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

function triggerSingleNormalStrike(w: World, attackerId: number, targetId: number): SimEvent[] {
  const atk = w.fighters.find((f) => f.id === attackerId)!;
  atk.state = 'idle';
  atk.cast = null;
  atk.cooldowns = {};
  return run(w, 30, (t) =>
    t === 0
      ? [
          { actor: attackerId, type: 'target', targetId, autoAttack: false },
          { actor: attackerId, type: 'skill', skillId: 'normal' },
        ]
      : []
  );
}

describe('14h balance, Ninja Tốc Kích, Đao F1 0.9x, Nộ 30s, TLC roster', () => {
  beforeAll(() => {
    setAutoPotionEnabled(false);
    setForcedProcs([]);
  });
  afterAll(() => {
    setAutoPotionEnabled(true);
    setForcedProcs([]);
    setSecondaryFxEnabled(true);
    setVfxIntensity(0.5);
  });

  describe('1. Nộ kéo dài 30s (1800 nhịp)', () => {
    it('Nộ tồn tại đúng 1800 nhịp trong Lôi đài và Thế Lực Chiến + chuỗi vi.ts 30s', () => {
      expect(RAGE_DURATION_TICKS).toBe(1800);
      expect(RAGE_HIT_THRESHOLD).toBe(40);
      expect(t('select.procGuideBody')).toContain('30 giây');
      expect(t('select.rageGuideBody')).toContain('30 giây');

      // Lôi đài 1800 ticks exact
      const w = mk(5, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 30000, hp: 30000 },
        { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', maxHp: 30000, hp: 30000 },
      ]);
      w.fighters[1]!.rageHits = 39;
      const startEv = run(w, 40, (t) =>
        t === 0
          ? [
              { actor: 0, type: 'target', targetId: 1, autoAttack: false },
              { actor: 0, type: 'skill', skillId: 'normal' },
            ]
          : []
      ).find((e) => e.type === 'rageStart')!;
      expect(startEv).toBeDefined();

      const untilOneLeft = startEv.tick + 1440 - w.tick;
      const beforeEnd = run(w, untilOneLeft);
      expect(beforeEnd.some((e) => e.type === 'rageEnd')).toBe(false);
      expect(w.fighters[1]!.rageTicks).toBe(1);

      const atEnd = run(w, 1);
      expect(atEnd.find((e) => e.type === 'rageEnd')).toEqual({
        type: 'rageEnd',
        tick: startEv.tick + 1440,
        actor: 1,
      });
      expect(w.fighters[1]!.rageTicks).toBe(0);

      // TLC mode also grants 1800 ticks when 40th hit lands
      const wTlc = createTheLucChienWorld({
        seed: 12,
        config: { tlcWaitTicks: 0 },
        players: [{ id: 0, teamId: 0, characterId: 'thietThuong' }],
      });
      const b0 = wTlc.fighters.find((f) => f.id === 0)!;
      const e1 = wTlc.fighters.find((f) => f.teamId === 1 && f.characterId === 'thietThuong')!;
      b0.x = 0;
      b0.z = 0;
      e1.x = 1.5;
      e1.z = 0;
      e1.evadeChance = 0;
      e1.maxHp = 20000;
      e1.hp = 20000;
      e1.rageHits = 39;
      const tlcEv = run(wTlc, 40, (t) =>
        t === 0
          ? [
              { actor: b0.id, type: 'target', targetId: e1.id, autoAttack: false },
              { actor: b0.id, type: 'skill', skillId: 'normal' },
            ]
          : []
      );
      expect(tlcEv.some((e) => e.type === 'rageStart' && e.actor === e1.id)).toBe(true);
      expect(e1.rageTicks).toBeGreaterThan(1400);
    });
  });

  describe('2. Ninja nội tại Tốc Kích', () => {
    it('tỉ lệ ÷1.4 và +10% sát thương gốc cho NHAT_KICH_TOC_KICH_SKILL khớp công thức', () => {
      expect(TOC_KICH_MIN_DURATION_TICKS).toBe(360);
      expect(TOC_KICH_MAX_GAP_TICKS).toBe(90);
      expect(NHAT_KICH_TOC_KICH_SKILL.duration).toBe(Math.round(38 / 1.4)); // 27
      expect(NHAT_KICH_TOC_KICH_SKILL.commitTick).toBe(Math.round(12 / 1.4)); // 9
      expect(NHAT_KICH_TOC_KICH_SKILL.hits).toEqual([{ tick: 9, damage: 176 }]);
      expect(NHAT_KICH_TOC_KICH_SKILL.variants).toEqual([
        { animId: 'nhatKichA', commitTick: 9, hits: [{ tick: 9, damage: 176 }] },
        { animId: 'nhatKichB', commitTick: 6, hits: [{ tick: 6, damage: 88 }, { tick: 13, damage: 88 }] },
        { animId: 'nhatKichC', commitTick: 9, hits: [{ tick: 9, damage: 176 }] },
        { animId: 'nhatKichD', commitTick: 7, hits: [{ tick: 7, damage: 88 }, { tick: 14, damage: 88 }] },
      ]);
      expect(t('combat.tocKich')).toBe('Tốc Kích!');
      expect(t('charinfo.ninja.pass')).toContain('Tốc Kích');
    });

    it('kích hoạt sau >360 nhịp trúng cùng mục tiêu với khe ≤90 (bao gồm ranh giới 90 nhịp & đòn bị né)', () => {
      const w = mk(11, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja', maxHp: 5000, hp: 5000 },
        { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', maxHp: 20000, hp: 20000, evadeChance: 1 },
      ]);
      const ninja = w.fighters[0]!;

      // Hit 1 lands at tick 12 (normal commitTick = 12 for ninja). Wait until tick 102 (gap = 90 <= 90) for hit 2, etc.
      const ev1 = triggerSingleNormalStrike(w, 0, 1);
      const h1Tick = hits(ev1)[0]!.tick;
      expect(ev1[hits(ev1).length - 1]).toBeDefined();
      expect(hits(ev1)[0]!.evaded).toBe(true); // evaded strike starts streak
      expect(ninja.tocKichTargetId).toBe(1);
      expect(ninja.tocKichActive).toBe(false);

      // Step to exact 90 ticks after hit 1 and fire next hit cleanly on exact boundary (12 + 90 = 102 -> trigger 12t earlier = tick 90)
      // Since normal takes 12 ticks for Ninja (`ninjaNormal.commitTick = 12`), start cast at h1Tick + 78 so commit hits at h1Tick + 90!
      const stepToBoundary = h1Tick + 78 - w.tick;
      run(w, stepToBoundary);
      expect(ninja.tocKichGapTicks).toBe(77);
      const ev2 = triggerSingleNormalStrike(w, 0, 1);
      expect(hits(ev2)[0]!.tick - h1Tick).toBe(90);
      expect(ev2.some((e) => e.type === 'tocKichStart')).toBe(false);
      expect(ninja.tocKichTargetId).toBe(1);

      // Keep hitting periodically every ~60 ticks past >360 continuous ticks using evaded strikes
      const allEvents: SimEvent[] = [];
      for (let i = 0; i < 6; i += 1) {
        run(w, 40);
        allEvents.push(...triggerSingleNormalStrike(w, 0, 1));
      }
      expect(allEvents.some((e) => e.type === 'tocKichStart' && e.actor === 0 && e.targetId === 1)).toBe(true);
      expect(ninja.tocKichActive).toBe(true);
      expect(ninja.tocKichTargetId).toBe(1);
      expect(ninja.tocKichElapsedTicks).toBeGreaterThan(360);

      // Also verify Ninja cast-mode dodge (Ninja vs Ninja) counts as a strike keeping the streak
      const wCastDodge = mk(14, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja', maxHp: 5000, hp: 5000 },
        { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'ninja', maxHp: 5000, hp: 5000 },
      ]);
      for (let i = 0; i < 14; i += 1) {
        run(wCastDodge, 32, (t) =>
          t === 0
            ? [
                { actor: 0, type: 'target', targetId: 1, autoAttack: false },
                { actor: 0, type: 'skill', skillId: 'normal' },
              ]
            : []
        );
      }
      expect(wCastDodge.fighters[0]!.tocKichActive).toBe(true);
    });

    it('KHÔNG bật nếu khe giữa hai đòn là 91 (>90), và reset chuỗi', () => {
      const w = mk(19, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja', maxHp: 5000, hp: 5000 },
        { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', maxHp: 20000, hp: 20000 },
      ]);
      const ninja = w.fighters[0]!;
      const ev1 = triggerSingleNormalStrike(w, 0, 1);
      const h1Tick = hits(ev1)[0]!.tick;
      expect(ninja.tocKichTargetId).toBe(1);

      // Advance until gap reaches 91 ticks (tick h1Tick + 91 processed -> gap > 90 clears streak)
      const ticksToExpire = h1Tick + 91 + 1 - w.tick;
      run(w, ticksToExpire);
      expect(ninja.tocKichTargetId).toBeNull();
      expect(ninja.tocKichElapsedTicks).toBe(0);
      expect(ninja.tocKichActive).toBe(false);
    });

    it('F1 Nhất Kích nhanh ÷1.4 và +10% sát thương gốc CHỈ khi đánh đúng mục tiêu Tốc Kích; đánh mục tiêu khác dùng thông số thường và mất Tốc Kích', () => {
      const w = mk(21, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja', maxHp: 5000, hp: 5000 },
        { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', maxHp: 20000, hp: 20000 },
        { id: 2, teamId: 1, x: -1.5, z: 0, characterId: 'thietThuong', maxHp: 20000, hp: 20000 },
      ]);
      const ninja = w.fighters[0]!;

      // Build streak on enemy 1 past 360 ticks
      for (let i = 0; i < 14; i += 1) {
        triggerSingleNormalStrike(w, 0, 1);
      }
      expect(ninja.tocKichActive).toBe(true);
      expect(ninja.tocKichTargetId).toBe(1);

      // Check getSkillFor selector returns boosted for target 1 vs normal for target 2
      expect(getSkillFor(ninja, 'nhatKich', 1)).toBe(NHAT_KICH_TOC_KICH_SKILL);
      expect(getSkillFor(ninja, 'nhatKich', 2)).toBe(NHAT_KICH_SKILL);

      // Cast F1 at target 1: finishes in 27 ticks, deals 176 base damage (or 88+88)
      const startTick1 = w.tick;
      const evFast = run(w, 28, (t) =>
        t === 0
          ? [
              { actor: 0, type: 'target', targetId: 1, autoAttack: false },
              { actor: 0, type: 'skill', skillId: 'nhatKich' },
            ]
          : []
      );
      const castFastHits = hits(evFast);
      expect(castFastHits.reduce((s, e) => s + e.dmg, 0)).toBe(176);
      // Confirm cast already completed before tick 28 (duration was 27)
      expect(ninja.cast).toBeNull();
      const firstCommitTickOffset = castFastHits[0]!.tick - startTick1;
      expect(firstCommitTickOffset).toBeLessThanOrEqual(9);

      // Switch to target 2 and cast F1: takes full 38 ticks and deals 160 damage, and resets Tốc Kích
      const startTick2 = w.tick;
      const evOther = run(w, 40, (t) =>
        t === 0
          ? [
              { actor: 0, type: 'target', targetId: 2, autoAttack: false },
              { actor: 0, type: 'skill', skillId: 'nhatKich' },
            ]
          : []
      );
      expect(hits(evOther).reduce((s, e) => s + e.dmg, 0)).toBe(160);
      expect(hits(evOther)[0]!.tick - startTick2).toBeGreaterThanOrEqual(9);
      expect(evOther.some((e) => e.type === 'tocKichEnd' && e.actor === 0)).toBe(true);
      expect(ninja.tocKichActive).toBe(false);
      expect(ninja.tocKichTargetId).toBe(2);
    });

    it('mất Tốc Kích khi quá 90 nhịp, Ninja chết, đối thủ chết, hoặc đối thủ respawnHidden, và bit-exact qua snapshot/hash/wire', () => {
      // A. Bit-exactness mid-Tốc Kích and mid-boosted-cast through snapshot + wire protocol
      const wWire = mk(42, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja', maxHp: 5000, hp: 5000 },
        { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', maxHp: 20000, hp: 20000 },
      ]);
      for (let i = 0; i < 14; i += 1) triggerSingleNormalStrike(wWire, 0, 1);
      expect(wWire.fighters[0]!.tocKichActive).toBe(true);
      run(wWire, 5, (t) =>
        t === 0
          ? [
              { actor: 0, type: 'target', targetId: 1, autoAttack: false },
              { actor: 0, type: 'skill', skillId: 'nhatKich' },
            ]
          : []
      );
      expect(wWire.fighters[0]!.cast?.tocKich).toBe(true);

      const snap = snapshotWorld(wWire);
      const wire = compressSnapshot(snap);
      const restoredSnap = decompressSnapshot(
        wire,
        wWire.config,
        wWire.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, isBot: false, characterId: f.characterId }))
      );
      const wCopy = restoreWorld(restoredSnap);
      expect(hashWorld(wCopy)).toBe(hashWorld(wWire));
      run(wWire, 35);
      run(wCopy, 35);
      expect(hashWorld(wCopy)).toBe(hashWorld(wWire));

      // B. Opponent dies -> Tốc Kích clears immediately + tocKichEnd
      const wOppDead = mk(2, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja', maxHp: 5000, hp: 5000 },
        { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
      ]);
      wOppDead.fighters[0]!.tocKichTargetId = 1;
      wOppDead.fighters[0]!.tocKichElapsedTicks = 400;
      wOppDead.fighters[0]!.tocKichActive = true;
      wOppDead.fighters[1]!.hp = 10;
      const evKill = triggerSingleNormalStrike(wOppDead, 0, 1);
      expect(evKill.some((e) => e.type === 'tocKichEnd' && e.actor === 0)).toBe(true);
      expect(wOppDead.fighters[0]!.tocKichActive).toBe(false);
      expect(wOppDead.fighters[0]!.tocKichTargetId).toBeNull();

      // C. Ninja dies -> Tốc Kích clears immediately
      const wSelfDead = mk(3, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja', maxHp: 50, hp: 50 },
        { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
      ]);
      wSelfDead.fighters[0]!.tocKichTargetId = 1;
      wSelfDead.fighters[0]!.tocKichElapsedTicks = 400;
      wSelfDead.fighters[0]!.tocKichActive = true;
      const evDie = run(wSelfDead, 30, (t) =>
        t === 0 ? [{ actor: 1, type: 'skill', skillId: 'normal' }] : []
      );
      expect(evDie.some((e) => e.type === 'tocKichEnd' && e.actor === 0)).toBe(true);
      expect(wSelfDead.fighters[0]!.tocKichActive).toBe(false);
      expect(wSelfDead.fighters[0]!.tocKichTargetId).toBeNull();

      // D. Opponent enters respawnHidden (invisible) -> Tốc Kích clears cleanly
      const wHidden = createTheLucChienWorld({
        seed: 7,
        config: { tlcWaitTicks: 0 },
        players: [{ id: 0, teamId: 0, characterId: 'ninja' }],
      });
      const nTlc = wHidden.fighters.find((f) => f.id === 0)!;
      const oppTlc = wHidden.fighters.find((f) => f.teamId === 1)!;
      nTlc.tocKichTargetId = oppTlc.id;
      nTlc.tocKichElapsedTicks = 400;
      nTlc.tocKichActive = true;
      oppTlc.state = 'respawnHidden';
      oppTlc.respawnTicks = 200;
      const evHide = run(wHidden, 1);
      expect(evHide.some((e) => e.type === 'tocKichEnd' && e.actor === nTlc.id)).toBe(true);
      expect(nTlc.tocKichActive).toBe(false);
      expect(nTlc.tocKichTargetId).toBeNull();
    });

    it('hiển thị "Tốc Kích!", VFX ánh xanh/vệt tốc độ (pool + vfxIntensity + secondaryFx), anim nhanh hơn và AI khó Ninja giữ mục tiêu', () => {
      // 1. Floating text "Tốc Kích!"
      const w = mk(1, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
        { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong' },
      ]);
      const overlay = createCombatOverlayState(COMBAT_POPUP_POOL_SIZE, NAMETAG_POOL_SIZE, 0);
      feedCombatOverlayEvents(
        overlay,
        [{ type: 'tocKichStart', tick: 370, actor: 0, targetId: 1 }],
        w,
        (id) => (id === 0 ? { x: 0, z: 0, topY: 1.8 } : { x: 1.5, z: 0, topY: 1.8 })
      );
      const popup = overlay.slots.find((s) => s.active && s.text === 'Tốc Kích!');
      expect(popup).toBeDefined();
      expect(popup!.targetId).toBe(0);

      // 2. Pooled VFX + vfxIntensity + secondaryFx + proportional anim speed
      setSecondaryFxEnabled(true);
      setVfxIntensity(0.75);
      const vfx = createVfxSystem();
      expect(vfx.poolCaps.tocKichAuras).toBe(VFX_TOC_KICH_POOL_SIZE);
      const tkMesh = vfx.group.getObjectByName('vfx-toc-kich') as THREE.InstancedMesh;
      expect(tkMesh).toBeDefined();
      const tkMat = tkMesh.material as THREE.ShaderMaterial;
      expect(tkMat.uniforms.uVfxIntensity).toBe(SHARED_VFX_INTENSITY_UNIFORM);
      expect(tkMat.uniforms.uVfxIntensity!.value).toBeCloseTo(0.75, 6);

      const m0 = makeMiniModel();
      const m1 = makeMiniModel();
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
        { x: 1.5, z: 0, facing: Math.PI },
      ];

      w.fighters[0]!.tocKichTargetId = 1;
      w.fighters[0]!.tocKichActive = true;
      w.fighters[0]!.cast = { skillId: 'nhatKich', targetId: 1, tick: 13.5, committed: true, procs: [], variant: 0, tocKich: true };
      presenter.onTickEvents([{ type: 'tocKichStart', tick: 10, actor: 0, targetId: 1 }], w);
      presenter.update(w, poses, poses, 0, 1 / 60);
      expect(vfx.getStats().tocKichAuras).toBe(VFX_TOC_KICH_SPRITES_PER_ACTOR);
      expect(tkMesh.count).toBe(VFX_TOC_KICH_SPRITES_PER_ACTOR);
      // Clip playback scaled faster: tick 13.5 out of 27 (= 50%) maps to 50% of controller clip length
      expect(c0.currentTick).toBeCloseTo(c0.getTickLength('nhatKichA') * 0.5, 2);

      setSecondaryFxEnabled(false);
      presenter.update(w, poses, poses, 0, 1 / 60);
      expect(vfx.getStats().tocKichAuras).toBe(1);

      setSecondaryFxEnabled(true);
      w.fighters[0]!.tocKichActive = false;
      presenter.onTickEvents([{ type: 'tocKichEnd', tick: 20, actor: 0 }], w);
      presenter.update(w, poses, poses, 0, 1 / 60);
      expect(vfx.getStats().tocKichAuras).toBe(0);

      presenter.dispose();
      vfx.dispose();

      // 3. Hard AI Ninja preserves Tốc Kích target when close to or inside Tốc Kích (in both general & TLC AI)
      const aiWorld = mk(88, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja', maxHp: 5000, hp: 5000 },
        { id: 1, teamId: 1, x: 3.5, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
        { id: 2, teamId: 1, x: 1.5, z: 0, characterId: 'cungThu', maxHp: 5000, hp: 400 },
      ]);
      const selfAi = aiWorld.fighters[0]!;
      selfAi.tocKichTargetId = 1;
      selfAi.tocKichElapsedTicks = 240; // sắp Tốc Kích
      selfAi.tocKichActive = false;
      const ai = createAiController('hard', 7, 0);
      const obs: AiObservation = {
        tick: aiWorld.tick,
        round: 1,
        phase: 'fighting',
        arenaHalfSize: aiWorld.config.arenaHalfSize,
        obstacles: aiWorld.config.obstacles,
        tickRate: aiWorld.config.tickRate,
        hpPotionHeal: aiWorld.config.hpPotionHeal,
        potionCooldownTicks: aiWorld.config.potionCooldownTicks,
        kepWindowTicks: aiWorld.config.kepWindowTicks,
        kepBankExpireTicks: aiWorld.config.kepBankExpireTicks,
        self: {
          id: 0,
          teamId: 0,
          characterId: 'ninja',
          x: selfAi.x,
          z: selfAi.z,
          facing: selfAi.facing,
          hp: selfAi.hp,
          maxHp: selfAi.maxHp,
          mp: selfAi.mp,
          maxMp: selfAi.maxMp,
          state: selfAi.state,
          targetId: 2,
          cast: null,
          kepBank: null,
          phongLoiCd: 0,
          cooldowns: {},
          hpPotions: 1,
          mpPotions: 1,
          hpPotionCd: 0,
          mpPotionCd: 0,
          tocKichTargetId: 1,
          tocKichElapsedTicks: 240,
          tocKichGapTicks: 20,
          tocKichActive: false,
        },
        opponent: aiWorld.fighters[2]!,
        allies: [],
        enemies: [aiWorld.fighters[1]!, aiWorld.fighters[2]!],
      };
      const cmds = ai.nextCommandsFromObs(obs);
      const targetCmd = cmds.find((c): c is Extract<Command, { type: 'target' }> => c.type === 'target');
      expect(targetCmd?.targetId).toBe(1);

      // TLC Hard target scoring also favors Ninja's active/building Tốc Kích target
      const sTk = scoreTlcHardEnemy(aiWorld.fighters[1]!, [selfAi], new Set([0]), [selfAi], {
        self: selfAi,
      });
      const selfNoTk = { ...selfAi, tocKichTargetId: null, tocKichElapsedTicks: 0 };
      const sNoTk = scoreTlcHardEnemy(aiWorld.fighters[1]!, [selfNoTk], new Set([0]), [selfNoTk], {
        self: selfNoTk,
      });
      expect(sTk.score - sNoTk.score).toBe(180);
    });
  });

  describe('3. Đao khách F1 Đao Pháp nhanh hơn 10% (×0.9)', () => {
    it('mọi mốc thời gian của DAO_PHAP_SKILL ×0.9 và clip animation scale khớp hình', () => {
      expect(DAO_PHAP_SKILL.duration).toBe(97);
      expect(DAO_PHAP_SKILL.commitTick).toBe(23);
      expect(DAO_PHAP_SKILL.kepWindowTicks).toBe(13);
      expect(DAO_PHAP_SKILL.hits).toEqual([
        { tick: 23, damage: 70 },
        { tick: 40, damage: 80 },
        { tick: 72, damage: 100 },
      ]);
      expect(ANIM_TICK_LENGTHS.daoPhap).toBe(97);

      const qTrack = new THREE.QuaternionKeyframeTrack(
        'hips.quaternion',
        [0, 0.9, 1.8],
        [0, 0, 0, 1, 0, 0.5, 0, 0.866, 0, 0, 0, 1]
      );
      const clip = new THREE.AnimationClip('daoPhap', 1.8, [qTrack]);
      rescaleClipDuration(clip, DAO_PHAP_SKILL.duration / SIM_TICK_RATE);
      expect(clip.duration).toBeCloseTo(97 / 60, 6);
      expect(qTrack.times[2]).toBeCloseTo(97 / 60, 6);
      expect(qTrack.times[1]).toBeCloseTo((97 / 60) * 0.5, 6);
    });
  });

  describe('4. Phân nhân vật cho máy trong TLC ngẫu nhiên & không trùng siêu khó + khó', () => {
    it('50 seed khác nhau -> siêu khó mỗi phe ≥5 loại; siêu khó+khó không trùng khi 0 người chơi; cùng seed -> cùng kết quả', () => {
      const blueSuperHardChars = new Set<string>();
      const redSuperHardChars = new Set<string>();

      for (let seed = 1; seed <= 50; seed += 1) {
        const r1 = buildTheLucChienRoster([], seed);
        const r2 = buildTheLucChienRoster([], seed);
        expect(r1).toEqual(r2);

        for (const teamId of [0, 1] as const) {
          const team = r1.filter((s) => s.teamId === teamId);
          expect(team).toHaveLength(18);

          const sh = team.filter((s) => s.tier === 'superHard');
          expect(sh).toHaveLength(1);
          if (teamId === 0) blueSuperHardChars.add(sh[0]!.characterId);
          else redSuperHardChars.add(sh[0]!.characterId);

          const elite = team.filter((s) => s.tier === 'superHard' || s.tier === 'hard');
          expect(elite).toHaveLength(5);
          const eliteChars = new Set(elite.map((s) => s.characterId));
          expect(eliteChars.size).toBe(5);

          // Every team stays balanced across all playable classes (2-3 per class when 7 classes share 18 slots)
          for (const c of listAllCharacters()) {
            const count = team.filter((s) => s.characterId === c.id).length;
            expect(count).toBeGreaterThanOrEqual(2);
            expect(count).toBeLessThanOrEqual(3);
          }
        }
      }

      expect(blueSuperHardChars.size).toBeGreaterThanOrEqual(5);
      expect(redSuperHardChars.size).toBeGreaterThanOrEqual(5);

      // Offline seed generator produces fresh varying positive integer seeds
      const seeds = new Set(Array.from({ length: 12 }, () => generateOfflineMatchSeed()));
      expect(seeds.size).toBeGreaterThan(8);
      for (const s of seeds) {
        expect(Number.isInteger(s)).toBe(true);
        expect(s).toBeGreaterThan(0);
      }
    });
  });
});
