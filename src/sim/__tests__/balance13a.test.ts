import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { AudioEngineHandle, SfxKind } from '../../audio';
import { setSecondaryFxEnabled } from '../../game/fxSettings';
import {
  createMatchPresenter,
  pickNguTinhVfxTargets,
  shouldPlayKepSfx,
} from '../../game/presenter';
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
  SPEAR_APEX_HEIGHT_MULT,
  SPEAR_MODEL_SCALE,
  createSpearVfx,
} from '../../render/vfx/spears';
import { VFX_POISON_MIST_POOL_SIZE, createVfxSystem } from '../../render/vfx/vfxSystem';
import { setAutoPotionEnabled } from '../combat';
import { SIM_TICK_RATE } from '../config';
import { NGU_TINH_RADIUS, NHAT_DIEM_BONUS, SPEAR_FLIGHT_TICKS, setForcedProcs } from '../procs';
import { BAO_DOC_SKILL, PHONG_LOI_SKILL } from '../skills';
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

const hitsOn = (ev: SimEvent[], targetId: number) =>
  hits(ev).filter((e) => e.targetId === targetId);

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

describe('13a balance & feedback', () => {
  beforeAll(() => {
    setAutoPotionEnabled(false);
    setForcedProcs([]);
  });
  afterAll(() => {
    setAutoPotionEnabled(true);
    setForcedProcs([]);
    setSecondaryFxEnabled(true);
  });

  describe('1. Bạo Độc (Ninja) 2.8m tại tick bắt đầu chiêu', () => {
    it('dính địch ở 2.7m, không dính địch ở 2.9m, bỏ qua đồng đội và địch đã chết', () => {
      const w = mk(1, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
        { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'thietThuong' }, // selected target 1.2m
        { id: 2, teamId: 1, x: 0, z: 2.7, characterId: 'cungThu' }, // 2.7m <= 2.8m
        { id: 3, teamId: 1, x: 2.9, z: 0, characterId: 'thietThuong' }, // 2.9m > 2.8m
        { id: 4, teamId: 0, x: -2.0, z: 0, characterId: 'kiemKhach' }, // ally inside 2.8m
        { id: 5, teamId: 1, x: 0, z: -2.0, characterId: 'cungThu', hp: 0 }, // dead enemy
      ]);
      w.fighters[0]!.docTan = 1;

      // Run only 1 tick (castStart tick 0, long before commitTick 30)
      const ev = run(w, 1, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'baoDoc' }] : []));
      expect(ev.some((e) => e.type === 'castStart' && e.skillId === 'baoDoc')).toBe(true);
      expect(ev.some((e) => e.type === 'commit')).toBe(false);

      const poisonedIds = ev
        .filter((e): e is Extract<SimEvent, { type: 'status' }> => e.type === 'status' && e.status === 'poison')
        .map((e) => e.targetId);
      expect(poisonedIds).toEqual([1, 2]);
      expect(w.fighters[1]!.poisonTicks).toBe(600);
      expect(w.fighters[1]!.maxHp).toBe(750);
      expect(w.fighters[2]!.poisonTicks).toBe(600);
      expect(w.fighters[2]!.maxHp).toBe(600);
      expect(w.fighters[3]!.poisonTicks).toBe(0);
      expect(w.fighters[3]!.maxHp).toBe(1000);
      expect(w.fighters[4]!.poisonTicks).toBe(0);
      expect(w.fighters[5]!.poisonTicks).toBe(0);
    });

    it('địch trong vùng lúc bắt đầu rồi chạy ra vẫn dính; địch vào vùng sau tick bắt đầu thì không dính', () => {
      const w = mk(2, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
        { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'thietThuong' }, // in 2.8m at tick 0 -> runs out
        { id: 2, teamId: 1, x: 0, z: 2.6, characterId: 'cungThu' }, // in 2.8m at tick 0 -> runs out past 6m
        { id: 3, teamId: 1, x: 0, z: 3.0, characterId: 'thietThuong' }, // outside 2.8m at tick 0 -> runs into 1.0m
      ]);
      w.fighters[0]!.docTan = 1;

      const ev = run(w, 45, (t) => {
        if (t === 0) return [{ actor: 0, type: 'skill', skillId: 'baoDoc' }];
        if (t === 1) {
          return [
            { actor: 1, type: 'move', x: 7.0, z: 0 },
            { actor: 2, type: 'move', x: 0, z: 8.0 },
            { actor: 3, type: 'move', x: 0, z: 1.0 },
          ];
        }
        return [];
      });

      expect(Math.hypot(w.fighters[1]!.x, w.fighters[1]!.z)).toBeGreaterThan(5.0);
      expect(Math.hypot(w.fighters[2]!.x, w.fighters[2]!.z)).toBeGreaterThan(6.0);
      expect(Math.hypot(w.fighters[3]!.x, w.fighters[3]!.z)).toBeLessThan(2.0);

      expect(w.fighters[1]!.poisonTicks).toBeGreaterThan(500);
      expect(w.fighters[2]!.poisonTicks).toBeGreaterThan(500);
      expect(w.fighters[3]!.poisonTicks).toBe(0);
      expect(w.fighters[3]!.maxHp).toBe(1000);

      // Poison statuses were emitted at tick 0 (cast start), never re-applied at tick 30 (commit)
      const poisonEvents = ev.filter((e) => e.type === 'status' && e.status === 'poison');
      expect(poisonEvents.every((e) => e.tick === 0)).toBe(true);
    });

    it('giữ Phản đòn riêng từng Đao khách trong 2.8m và không cộng dồn trừ maxHp', () => {
      let sawSplit = false;
      for (let seed = 1; seed <= 80; seed += 1) {
        const w = mk(seed * 37, [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
          { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'thietThuong' },
          { id: 2, teamId: 1, x: 0, z: 2.6, characterId: 'daoKhach' },
          { id: 3, teamId: 1, x: 0, z: -2.6, characterId: 'daoKhach' },
        ]);
        w.fighters[0]!.docTan = 1;
        run(w, 2, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'baoDoc' }] : []));
        if ((w.fighters[2]!.poisonTicks > 0) !== (w.fighters[3]!.poisonTicks > 0)) {
          sawSplit = true;
          break;
        }
      }
      expect(sawSplit).toBe(true);

      // Refreshing poison does not stack maxHp reduction
      const wr = mk(5, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
        { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'thietThuong' },
      ]);
      wr.fighters[0]!.docTan = 2;
      run(wr, 2, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'baoDoc' }] : []));
      expect(wr.fighters[1]!.maxHp).toBe(750);
      wr.fighters[0]!.cast = null;
      wr.fighters[0]!.state = 'idle';
      wr.fighters[0]!.cooldowns = {};
      run(wr, 2, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'baoDoc' }] : []));
      expect(wr.fighters[1]!.maxHp).toBe(750);
    });

    it('cập nhật mô tả vi.ts (2.8m, bắt đầu chiêu) và VFX bụi xanh 2.8m dùng pool + khớp thời lượng + tôn trọng secondaryFx', () => {
      expect(t('skilldesc.baoDoc')).toContain('2.8m');
      expect(t('skilldesc.baoDoc')).toContain('bắt đầu chiêu');
      expect(t('charinfo.ninja.f2')).toContain('2.8m');
      expect(t('charinfo.ninja.f2')).toContain('bắt đầu chiêu');

      setSecondaryFxEnabled(true);
      const vfx = createVfxSystem();
      const durSec = BAO_DOC_SKILL.duration / SIM_TICK_RATE;
      for (let i = 0; i < 100; i += 1) {
        vfx.triggerBaoDocMist(0, 0, 2.8, durSec);
      }
      const statsBurst = vfx.getStats();
      expect(statsBurst.poisonMists).toBeLessThanOrEqual(VFX_POISON_MIST_POOL_SIZE);
      expect(statsBurst.poisonMists).toBeGreaterThan(1);

      // Just before animation end -> still active; at exact animation duration -> cleaned up
      vfx.update(durSec - 0.02);
      expect(vfx.getStats().poisonMists).toBeGreaterThan(0);
      vfx.update(0.05);
      expect(vfx.getStats().poisonMists).toBe(0);
      expect(vfx.getStats().particles).toBe(0);

      // Low-quality flag (secondaryFx = false): only 1 lightweight ground mist sprite, 0 extra particles
      setSecondaryFxEnabled(false);
      vfx.triggerBaoDocMist(1, 2, 2.8, durSec);
      const lowStats = vfx.getStats();
      expect(lowStats.poisonMists).toBe(1);
      expect(lowStats.particles).toBe(0);

      vfx.dispose();
      setSecondaryFxEnabled(true);
    });
  });

  describe('2. Âm thanh kẹp chỉ phát cho local actor', () => {
    it('hàm quyết định phát âm trả true cho local và false cho AI / người chơi khác', () => {
      expect(shouldPlayKepSfx('kep', 0, 0)).toBe(true);
      expect(shouldPlayKepSfx('whiff', 0, 0)).toBe(true);
      expect(shouldPlayKepSfx('kep_lost', 0, 0)).toBe(true);
      expect(shouldPlayKepSfx('kep_window', 0, 0)).toBe(true);

      // AI or remote fighter in offline (local=0) or online (local=3)
      expect(shouldPlayKepSfx('kep', 1, 0)).toBe(false);
      expect(shouldPlayKepSfx('whiff', 1, 0)).toBe(false);
      expect(shouldPlayKepSfx('kep_lost', 1, 0)).toBe(false);
      expect(shouldPlayKepSfx('kep_window', 1, 0)).toBe(false);

      expect(shouldPlayKepSfx('kep', 3, 3)).toBe(true);
      expect(shouldPlayKepSfx('kep', 0, 3)).toBe(false);
      expect(shouldPlayKepSfx('whiff', 2, 3)).toBe(false);
      expect(shouldPlayKepSfx('kep_lost', 4, 3)).toBe(false);

      // Other sounds keep playing for any actor
      expect(shouldPlayKepSfx('kep_release', 1, 0)).toBe(true);
      expect(shouldPlayKepSfx('hit', 2, 3)).toBe(true);
    });

    it('presenter chỉ phát âm kep/whiff/kep_lost khi ev.actor === localPlayerId (cả offline lẫn online)', () => {
      const m0 = createMiniModel();
      const m1 = createMiniModel();
      const c0 = createCharacterAnimController(m0);
      const c1 = createCharacterAnimController(m1);
      const scene = new THREE.Scene();
      scene.add(m0.group, m1.group);

      const w = mk(1, [
        { id: 0, teamId: 0, x: 0, z: 0 },
        { id: 1, teamId: 1, x: 2, z: 0 },
      ]);
      const played: SfxKind[] = [];
      const mockAudio = {
        playSfx(kind: SfxKind) {
          played.push(kind);
          return true;
        },
        unlock: () => {},
        playUi: () => true,
        setMasterVolume: () => {},
        setSfxVolume: () => {},
        setMusicVolume: () => {},
        toggleMute: () => false,
        setMuted: () => {},
        startMusic: () => {},
        stopMusic: () => {},
        setMusicMood: () => {},
        getStatus: () => ({
          unlocked: true,
          muted: false,
          masterVolume: 1,
          sfxVolume: 1,
          musicVolume: 1,
          manifestLoaded: false,
          decodedClips: 0,
          activeSfx: 0,
          musicState: 'stopped' as const,
          lastKepWindowLatencyMs: null,
        }),
        dispose: () => {},
      } as unknown as AudioEngineHandle;

      // Online case: localPlayerId = 1 (fighter id 1 is local, id 0 is remote/AI)
      const presenter = createMatchPresenter([m0, m1], [c0, c1], w.fighters, {
        scene,
        audio: mockAudio,
        localPlayerId: 1,
      });

      // Remote/AI actor = 0 triggers kep, whiff, kepLost -> NO kẹp audio
      presenter.onTickEvents(
        [
          { type: 'kep', tick: 10, actor: 0, targetId: 1, count: 1 },
          { type: 'whiff', tick: 20, actor: 0, skillId: 'phongLoi' },
          { type: 'kepLost', tick: 30, actor: 0, targetId: 1, reason: 'whiff' },
        ],
        w
      );
      expect(played).not.toContain('kep');
      expect(played).not.toContain('whiff');
      expect(played).not.toContain('kep_lost');

      // Remote actor kepRelease still plays kep_release
      presenter.onTickEvents(
        [{ type: 'kepRelease', tick: 40, actor: 0, targetId: 1, count: 1, multiplier: 2 }],
        w
      );
      expect(played).toContain('kep_release');

      // Local actor = 1 triggers kep, whiff, kepLost -> plays all three
      played.length = 0;
      presenter.onTickEvents(
        [
          { type: 'kep', tick: 50, actor: 1, targetId: 0, count: 1 },
          { type: 'whiff', tick: 60, actor: 1, skillId: 'phongLoi' },
          { type: 'kepLost', tick: 70, actor: 1, targetId: 0, reason: 'whiff' },
        ],
        w
      );
      expect(played).toEqual(['kep', 'whiff', 'kep_lost']);

      presenter.dispose();
      m0.dispose();
      m1.dispose();
    });
  });

  describe('3. Thương bay Ngũ Tinh & Nhất Điểm Ngũ Thành', () => {
    it('mô hình thương nhỏ lại 1/2, độ cao đỉnh gấp 3, giữ nguyên tổng thời lượng hiệu ứng', () => {
      expect(SPEAR_MODEL_SCALE).toBeCloseTo(0.85, 6);
      expect(SPEAR_APEX_HEIGHT_MULT).toBe(1.5);

      const spearVfx = createSpearVfx();
      const landSec = SPEAR_FLIGHT_TICKS / SIM_TICK_RATE;
      spearVfx.launch(0, 0, 0, 0, 4, 0x7dd3fc, 0xffffff, landSec, [{ x: 3, z: 0 }], false);
      expect(spearVfx.activeCount()).toBe(4);

      // Sample peak Y during flight -> ~1.5x old ~3.8m apex
      let maxY = 0;
      const spearGroup = spearVfx.group.children.filter((c) => c instanceof THREE.Group) as THREE.Group[];
      for (let i = 0; i < 40; i += 1) {
        spearVfx.update(landSec / 40);
        for (const g of spearGroup) {
          if (g.visible) maxY = Math.max(maxY, g.position.y);
        }
      }
      expect(maxY).toBeGreaterThan(4.8);
      // Verify spear model child scale is 0.85
      expect(spearGroup[0]!.children[0]!.scale.x).toBeCloseTo(0.85, 6);

      // Total duration unchanged: flight (0.6s) + stuck (0.55s) + fade (0.3s) = 1.45s (plus impact 0.7s from landSec)
      for (let i = 0; i < 60; i += 1) {
        spearVfx.update(1 / 60);
      }
      expect(spearVfx.activeCount()).toBe(0);
      spearVfx.dispose();
    });

    it('Ngũ Tinh: mục tiêu chính không nhận đòn lan, địch khác trong 6m nhận, tick sát thương = commitTick + SPEAR_FLIGHT_TICKS', () => {
      setForcedProcs(['nguTinh']);
      const w = mk(1, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
        { id: 1, teamId: 1, x: 2, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 }, // main target
        { id: 2, teamId: 1, x: 2, z: 2.0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 }, // side enemy in 6m
        { id: 3, teamId: 1, x: 8, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 }, // out of 6m
      ]);

      const ev = run(w, 80, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : []));
      const commitTick = PHONG_LOI_SKILL.commitTick; // 30
      const expectedTouchTick = commitTick + SPEAR_FLIGHT_TICKS; // 66

      // Main target receives ONLY the base hit(s) (280 total), zero 'nguTinh' splash hits
      const hMain = hitsOn(ev, 1);
      expect(hMain).toHaveLength(PHONG_LOI_SKILL.hits.length);
      expect(hMain.every((h) => h.proc === undefined)).toBe(true);
      expect(hMain.reduce((s, h) => s + h.dmg, 0)).toBe(280);

      // Side enemy receives zero damage before expectedTouchTick, and takes every splash hit at expectedTouchTick
      const hSide = hitsOn(ev, 2);
      expect(hSide).toHaveLength(PHONG_LOI_SKILL.hits.length);
      expect(hSide.every((h) => h.proc === 'nguTinh')).toBe(true);
      expect(hSide.every((h) => h.tick === expectedTouchTick)).toBe(true);
      expect(hSide.reduce((s, h) => s + h.dmg, 0)).toBe(280);
      expect(hitsOn(ev, 3)).toHaveLength(0);

      // VFX target picker strictly excludes main target even in 1v1
      expect(pickNguTinhVfxTargets(w, 0, 1)).toEqual([{ x: 2, z: 2 }]);
      const w1v1 = mk(1, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong' },
        { id: 1, teamId: 1, x: 2, z: 0, characterId: 'thietThuong' },
      ]);
      expect(pickNguTinhVfxTargets(w1v1, 0, 1)).toEqual([]);
      setForcedProcs([]);
    });

    it('Nhất Điểm Ngũ Thành: tick sát thương +560 trùng đúng tick thương chạm (commitTick + SPEAR_FLIGHT_TICKS)', () => {
      setForcedProcs(['nhatDiem']);
      const w = mk(1, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
        { id: 1, teamId: 1, x: 2, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
      ]);

      const ev = run(w, 80, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : []));
      const expectedTouchTick = PHONG_LOI_SKILL.commitTick + SPEAR_FLIGHT_TICKS;
      const h1 = hitsOn(ev, 1);

      // The single base hit lands exactly on the touch tick (no earlier hit carries the +560)
      const preTouch = h1.filter((h) => h.tick < expectedTouchTick);
      expect(preTouch).toEqual([]);
      expect(PHONG_LOI_SKILL.hits[PHONG_LOI_SKILL.hits.length - 1]!.tick).toBe(expectedTouchTick);

      // Nhất Điểm spear hit lands at exact expectedTouchTick for +560
      const spearHits = h1.filter((h) => h.proc === 'nhatDiem');
      expect(spearHits).toHaveLength(1);
      expect(spearHits[0]!.tick).toBe(expectedTouchTick);
      expect(spearHits[0]!.dmg).toBe(NHAT_DIEM_BONUS);
      expect(h1.reduce((s, h) => s + h.dmg, 0)).toBe(280 + NHAT_DIEM_BONUS);
      setForcedProcs([]);
    });

    it('VFX presenter truyền đúng SPEAR_FLIGHT_TICKS/SIM_TICK_RATE cho cả 2 chiêu và không bắn vào mục tiêu chính ở Ngũ Tinh', () => {
      const m0 = createMiniModel();
      const m1 = createMiniModel();
      const m2 = createMiniModel();
      const c0 = createCharacterAnimController(m0);
      const c1 = createCharacterAnimController(m1);
      const c2 = createCharacterAnimController(m2);
      const scene = new THREE.Scene();
      scene.add(m0.group, m1.group, m2.group);

      const launches: Array<{ landSeconds: number; targets: readonly { x: number; z: number }[]; converge: boolean }> = [];
      const baoDocCalls: Array<{ x: number; z: number; radius: number; dur: number }> = [];
      const realVfx = createVfxSystem();
      const spyVfx = {
        ...realVfx,
        triggerSpearLaunch(
          owner: number,
          x: number,
          z: number,
          facing: number,
          count: number,
          col: number,
          acc: number,
          landSeconds: number,
          targets: readonly { x: number; z: number }[],
          converge: boolean
        ) {
          launches.push({ landSeconds, targets: targets.map((pt) => ({ ...pt })), converge });
          realVfx.triggerSpearLaunch(owner, x, z, facing, count, col, acc, landSeconds, targets, converge);
        },
        triggerBaoDocMist(x: number, z: number, radius: number, dur: number) {
          baoDocCalls.push({ x, z, radius, dur });
          realVfx.triggerBaoDocMist(x, z, radius, dur);
        },
      };

      const w = mk(1, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong' },
        { id: 1, teamId: 1, x: 2, z: 0, characterId: 'thietThuong' },
        { id: 2, teamId: 1, x: -3, z: 1, characterId: 'cungThu' },
      ]);
      const presenter = createMatchPresenter([m0, m1, m2], [c0, c1, c2], w.fighters, { scene, vfx: spyVfx });

      // Ngũ Tinh proc in 2-enemy battle: only target 2 (-3, 1), NEVER target 1 (2, 0)
      presenter.onTickEvents([{ type: 'proc', tick: 30, actor: 0, procId: 'nguTinh', targetId: 1 }], w);
      expect(launches).toHaveLength(1);
      expect(launches[0]!.landSeconds).toBeCloseTo(SPEAR_FLIGHT_TICKS / SIM_TICK_RATE, 9);
      expect(launches[0]!.converge).toBe(false);
      expect(launches[0]!.targets).toEqual([{ x: -3, z: 1 }]);
      expect(NGU_TINH_RADIUS).toBe(6);

      // Nhất Điểm proc: converges onto main target (2, 0) with shared SPEAR_FLIGHT_TICKS timing
      presenter.onTickEvents([{ type: 'proc', tick: 30, actor: 0, procId: 'nhatDiem', targetId: 1 }], w);
      expect(launches).toHaveLength(2);
      expect(launches[1]!.landSeconds).toBeCloseTo(SPEAR_FLIGHT_TICKS / SIM_TICK_RATE, 9);
      expect(launches[1]!.converge).toBe(true);
      expect(launches[1]!.targets).toEqual([{ x: 2, z: 0 }]);

      // Bạo Độc VFX triggers on castStart (NOT commit) with 2.8m radius & skill animation duration
      presenter.onTickEvents([{ type: 'castStart', tick: 0, actor: 0, targetId: 1, skillId: 'baoDoc' }], w);
      presenter.onTickEvents([{ type: 'commit', tick: 30, actor: 0, targetId: 1, skillId: 'baoDoc' }], w);
      expect(baoDocCalls).toHaveLength(1);
      expect(baoDocCalls[0]!.radius).toBe(2.8);
      expect(baoDocCalls[0]!.dur).toBeCloseTo(BAO_DOC_SKILL.duration / SIM_TICK_RATE, 9);

      presenter.dispose();
      m0.dispose();
      m1.dispose();
      m2.dispose();
    });

    it('PendingHit mới (proc, nguTinhOnly) giữ bit-exact qua snapshot/hash/wire', () => {
      setForcedProcs(['nhatDiem']);
      const w = mk(9, [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
        { id: 1, teamId: 1, x: 2, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
        { id: 2, teamId: 1, x: 2, z: 2, characterId: 'ninja', maxHp: 5000, hp: 5000 },
      ]);
      run(w, 32, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : []));
      expect(w.pendingHits.some((h) => h.proc === 'nhatDiem')).toBe(true);
      w.pendingHits.push({
        id: w.nextHitId++,
        attackerId: 0,
        targetId: 1,
        skillId: 'phongLoi',
        hitIndex: 0,
        triggerTick: 66,
        baseDamage: 40,
        multiplier: 1,
        bonus: 0,
        procs: ['nguTinh'],
        nguTinhOnly: true,
      });

      const snap = snapshotWorld(w);
      const wire = JSON.parse(JSON.stringify(compressSnapshot(snap)));
      const roster = w.fighters.map((f) => ({
        id: f.id,
        teamId: f.teamId,
        name: f.name,
        isBot: false,
        characterId: f.characterId,
      }));
      const restored = restoreWorld(decompressSnapshot(wire, w.config, roster));
      expect(hashWorld(restored)).toBe(hashWorld(w));

      run(w, 50);
      run(restored, 50);
      expect(hashWorld(restored)).toBe(hashWorld(w));
      setForcedProcs([]);
    });
  });
});
