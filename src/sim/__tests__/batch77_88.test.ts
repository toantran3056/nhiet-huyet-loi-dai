import { describe, expect, it } from 'vitest';
import { buildTamLoRoster, createTamLoWorld, step } from '../world';
import { findTamLoSkillAutoTarget, setAutoPotionEnabled } from '../combat';
import {
  SKILLS,
  SKILLS_TAM_LO,
  TAM_LO_NHIET_DAN_DECAY_TICKS,
  THIEN_MA_QUANG_HUYET_SKILL,
} from '../skills';
import { getTamLoItem } from '../tamLo/items';
import { createTamLoMinion } from '../tamLo/tamLo';
import { SUB_TP_CHANNEL_TICKS, SUB_TP_LAND_SPEED_TICKS, SUB_TP_UPGRADE_ELAPSED_TICKS } from '../tamLo/subSkills';
import {
  isActorVisibleToTeam,
  isTamLoFighterBodyVisibleToTeam,
  isTamLoPointVisibleToTeam,
} from '../tamLo/vision';
import { fillTamLoFogField } from '../../render/arena/tamLoFog';
import { computeHeroHpBarWidthPx, NAMETAG_HP_REF_PX } from '../../render/vfx/combatOverlay';
import { shouldTightenNonHeroPick } from '../../game/input';
import { syncMatchCamera } from '../../game/match';
import type { OrbitCameraHandle } from '../../game/camera';
import type { SimEvent, TamLoSubSkillId, World } from '../types';

function makeTamLoWorld(
  p0Char = 'daoKhach',
  p1Char = 'kiemKhach',
  p0SubSkills?: readonly [TamLoSubSkillId, TamLoSubSkillId],
  p1SubSkills?: readonly [TamLoSubSkillId, TamLoSubSkillId],
): World {
  const roster = buildTamLoRoster(
    [
      { id: 0, teamId: 0, characterId: p0Char, name: 'P0', ...(p0SubSkills ? { subSkills: p0SubSkills } : {}) },
      { id: 5, teamId: 1, characterId: p1Char, name: 'P5', ...(p1SubSkills ? { subSkills: p1SubSkills } : {}) },
    ],
    7788,
  );
  const w = createTamLoWorld({ seed: 7788, roster });
  w.phase = 'fighting';
  w.phaseTicksLeft = 999999;
  w.minions.length = 0;
  for (const f of w.fighters) {
    if (f.id !== 0 && f.id !== 5) {
      f.state = 'dead';
      f.hp = 0;
      f.respawnTicks = 99999;
    } else {
      f.visibleMask = 3;
    }
  }
  return w;
}

describe('Batch 77-88 rules & fixes', () => {
  it('77: every non-kep skill across all characters is uninterruptible once started (normal attack remains cancellable)', () => {
    for (const [id, skill] of Object.entries(SKILLS)) {
      if (id === 'normal' || skill.canKep || skill.instantBuff) continue;
      expect(skill.uninterruptible, `skill ${id} must be uninterruptible`).toBe(true);
    }
    expect(SKILLS.normal!.uninterruptible).toBeUndefined();

    // Runtime check: Đao khách F2 cannot be cancelled by a move command mid-cast.
    const w = makeTamLoWorld('daoKhach', 'kiemKhach');
    const dao = w.fighters.find((f) => f.id === 0)!;
    const enemy = w.fighters.find((f) => f.id === 5)!;
    dao.level = 5; // 93a: Tam Lộ Đao Khách F2 unlocks at level 5
    dao.x = 0; dao.z = 0;
    enemy.x = 4; enemy.z = 0;
    dao.targetId = enemy.id;
    step(w, [{ actor: dao.id, type: 'skill', skillId: 'thienMaQuangHuyet' }]);
    expect(dao.cast?.skillId).toBe('thienMaQuangHuyet');
    step(w, [{ actor: dao.id, type: 'move', x: -5, z: 0 }]);
    expect(dao.cast?.skillId).toBe('thienMaQuangHuyet');
    expect(dao.rememberedMove).not.toBeNull();
  });

  it('78: Dao Khach F2 cooldown is 10s: 600 base ticks, 480 (real seconds, 108) in Tam Lo', () => {
    expect(THIEN_MA_QUANG_HUYET_SKILL.cooldown).toBe(600);
    expect(SKILLS_TAM_LO.thienMaQuangHuyet!.cooldown).toBe(480);
  });

  it('79: Dich Chuyen channels 3s then teleports instantly (no flight glide) and grants speed if upgraded', () => {
    const w = makeTamLoWorld('daoKhach', 'kiemKhach', ['teleport', 'flash']);
    const hero = w.fighters[0]!;
    const allyTower = w.structures.find((s) => s.teamId === 0 && s.structureKind === 'tower' && s.hp > 0)!;
    hero.x = allyTower.x - 15;
    hero.z = allyTower.z - 15;
    w.tamLo!.elapsedTicks = SUB_TP_UPGRADE_ELAPSED_TICKS + 10;

    step(w, [{ actor: hero.id, type: 'subSkill', slot: 0, x: allyTower.x, z: allyTower.z }]);
    expect(hero.subSkills!.tpChannelTicks).toBe(SUB_TP_CHANNEL_TICKS);
    expect(hero.subSkills!.tpFlying).toBe(false);

    const events: SimEvent[] = [];
    for (let i = 0; i < SUB_TP_CHANNEL_TICKS; i += 1) {
      events.push(...step(w, []));
    }
    expect(hero.subSkills!.tpChannelTicks).toBe(0);
    expect(hero.subSkills!.tpFlying).toBe(false);
    expect(Math.hypot(hero.x - hero.subSkills!.tpTargetX, hero.z - hero.subSkills!.tpTargetZ)).toBeLessThan(0.05);
    expect(hero.subSkills!.tpLandSpeedTicks).toBe(SUB_TP_LAND_SPEED_TICKS);
    expect(events.some((e) => e.type === 'proc' && e.procId === 'sub_teleport_land')).toBe(true);
  });

  it('79b: syncMatchCamera enters free mode while teleport-aiming and snaps back on cancel', () => {
    const w = makeTamLoWorld('daoKhach', 'kiemKhach');
    let free = false;
    let lastTarget = { x: 0, z: 0 };
    const cam: OrbitCameraHandle = {
      isFreeMode: () => free,
      setFreeMode: (v: boolean) => { free = v; },
      setTarget: (x: number, _y: number, z: number) => { lastTarget = { x, z }; },
      setPose: () => {},
      setDesiredPose: () => {},
      getTarget: () => ({ x: lastTarget.x, y: 0, z: lastTarget.z }) as never,
      getYaw: () => 0,
      update: () => {},
      clearFreeKeys: () => {},
      dispose: () => {},
    } as unknown as OrbitCameraHandle;

    const inAim = syncMatchCamera(cam, w, 0, () => ({ x: 5, z: 6 }), undefined, null, true);
    expect(inAim).toBe(true);
    expect(free).toBe(true);

    const afterCancel = syncMatchCamera(cam, w, 0, () => ({ x: 5, z: 6 }), undefined, null, false);
    expect(afterCancel).toBe(false);
    expect(free).toBe(false);
    expect(lastTarget).toEqual({ x: 5, z: 6 });
  });

  it('80: Tam Lo CDR items buffed (lienHoanDai & kimChungTrao 15%, hoiXuanNgoc 20%)', () => {
    expect(getTamLoItem('lienHoanDai')!.cdr).toBeCloseTo(0.15, 5);
    expect(getTamLoItem('kimChungTrao')!.cdr).toBeCloseTo(0.15, 5);
    expect(getTamLoItem('hoiXuanNgoc')!.cdr).toBeCloseTo(0.2, 5);
    expect(getTamLoItem('ngocTinhTam')!.cdr).toBeCloseTo(0.08, 5);
  });

  it('81: Tam Lo matchEnd reveals the entire map and lifts all fog of war', () => {
    const w = makeTamLoWorld('daoKhach', 'kiemKhach');
    const enemy = w.fighters.find((f) => f.id === 5)!;
    enemy.x = 60;
    enemy.z = 60;
    enemy.visibleMask = 2; // only visible to team 1 during fight
    expect(isActorVisibleToTeam(w, enemy, 0)).toBe(false);
    expect(isTamLoPointVisibleToTeam(w, 60, 60, 0)).toBe(false);

    w.phase = 'matchEnd';
    expect(isActorVisibleToTeam(w, enemy, 0)).toBe(true);
    expect(isTamLoPointVisibleToTeam(w, 60, 60, 0)).toBe(true);
    expect(isTamLoFighterBodyVisibleToTeam(w, enemy, 0)).toBe(true);

    const mask = new Uint8Array(16 * 16);
    fillTamLoFogField(w, 0, mask, 16);
    expect(mask.every((v) => v === 255)).toBe(true);
  });

  it('82: allied tower switches aggro immediately on cancelled skill, kep, debuff, or evaded hit vs ally hero', () => {
    // Case A: cancelled skill (castStart triggers aggro immediately)
    {
      const w = makeTamLoWorld('kiemKhach', 'kiemKhach');
      const tower = w.structures.find((s) => s.teamId === 0 && s.structureKind === 'tower' && s.hp > 0)!;
      const ally = w.fighters.find((f) => f.id === 0)!;
      const enemy = w.fighters.find((f) => f.id === 5)!;
      ally.x = tower.x + 2; ally.z = tower.z;
      enemy.x = tower.x + 3.2; enemy.z = tower.z;
      enemy.targetId = ally.id;
      enemy.visibleMask = 3;
      step(w, [{ actor: enemy.id, type: 'skill', skillId: 'kiemPhap' }]);
      expect(tower.targetId).toBe(enemy.id);
    }

    // Case B: debuff (Dai Phu Suy Nhuoc)
    {
      const w = makeTamLoWorld('kiemKhach', 'daiPhu');
      const tower = w.structures.find((s) => s.teamId === 0 && s.structureKind === 'tower' && s.hp > 0)!;
      const ally = w.fighters.find((f) => f.id === 0)!;
      const enemy = w.fighters.find((f) => f.id === 5)!;
      ally.x = tower.x + 2; ally.z = tower.z;
      enemy.x = tower.x + 4; enemy.z = tower.z;
      enemy.visibleMask = 3;
      step(w, [{ actor: enemy.id, type: 'skill', skillId: 'suyNhuoc' }]);
      for (let i = 0; i < 20; i += 1) step(w, []);
      expect(tower.targetId).toBe(enemy.id);
    }

    // Case C: sub-skill debuff (Exhaust)
    {
      const w = makeTamLoWorld('kiemKhach', 'kiemKhach', undefined, ['exhaust', 'flash']);
      const tower = w.structures.find((s) => s.teamId === 0 && s.structureKind === 'tower' && s.hp > 0)!;
      const ally = w.fighters.find((f) => f.id === 0)!;
      const enemy = w.fighters.find((f) => f.id === 5)!;
      ally.x = tower.x + 2; ally.z = tower.z;
      enemy.x = tower.x + 4; enemy.z = tower.z;
      enemy.visibleMask = 3;
      ally.visibleMask = 3;
      step(w, [{ actor: enemy.id, type: 'subSkill', slot: 0, targetId: ally.id }]);
      expect(tower.targetId).toBe(enemy.id);
    }
  });

  it('83/89: overhead hero HP bar width is 1:1 up to 1800 HP, 0.5x above 1800 HP, and 108px at 4000 HP', () => {
    expect(computeHeroHpBarWidthPx(4000)).toBe(NAMETAG_HP_REF_PX);
    // 1:1 below 1800
    const w900 = computeHeroHpBarWidthPx(900);
    const w1800 = computeHeroHpBarWidthPx(1800);
    expect(Math.abs(w1800 / w900 - 2)).toBeLessThan(0.06);
    // 0.5x slope above 1800: +1800 HP above 1800 (1800 -> 3600) adds half the width of 0 -> 1800
    const w3600 = computeHeroHpBarWidthPx(3600);
    expect(Math.abs((w3600 - w1800) / w1800 - 0.5)).toBeLessThan(0.06);
    // Level 1 Tam Lo heroes are compact and readable
    expect(computeHeroHpBarWidthPx(1150)).toBe(43);
    expect(computeHeroHpBarWidthPx(1700)).toBe(63);
  });

  it('85: Tam Lo Nhiet Dan decay countdown increased by +1s (6s = 288 ticks)', () => {
    expect(TAM_LO_NHIET_DAN_DECAY_TICKS).toBe(6 * 48);
  });

  it('86: Dao Khach F1 hit 3 still deals splash damage to nearby enemies if hit 1 killed the primary target', () => {
    setAutoPotionEnabled(false);
    try {
      const roster = buildTamLoRoster(
        [
          { id: 0, teamId: 0, characterId: 'daoKhach', name: 'Dao' },
          { id: 5, teamId: 1, characterId: 'cungThu', name: 'Primary' },
          { id: 6, teamId: 1, characterId: 'daoKhach', name: 'Side' },
        ],
        8601,
      );
      const w = createTamLoWorld({ seed: 8601, roster });
      w.phase = 'fighting';
      w.minions.length = 0;
      for (const f of w.fighters) {
        if (f.id !== 0 && f.id !== 5 && f.id !== 6) {
          f.state = 'dead';
          f.hp = 0;
          f.respawnTicks = 99999;
        }
      }
      const dao = w.fighters.find((f) => f.id === 0)!;
      const primary = w.fighters.find((f) => f.id === 5)!;
      const side = w.fighters.find((f) => f.id === 6)!;
      dao.x = 0; dao.z = 0;
      primary.x = 1.2; primary.z = 0;
      primary.hp = 10; // dies on hit 1
      primary.shield = 0;
      side.x = 0; side.z = 1.5; // within 2m splash radius
      side.hp = 1200;
      dao.visibleMask = 3;
      primary.visibleMask = 3;
      side.visibleMask = 3;
      dao.targetId = primary.id;

      const events: SimEvent[] = [];
      events.push(...step(w, [{ actor: dao.id, type: 'skill', skillId: 'daoPhap' }]));
      for (let i = 0; i < 110; i += 1) {
        events.push(...step(w, []));
      }

      expect(primary.hp).toBe(0);
      const sideSplashHits = events.filter(
        (e) => e.type === 'hit' && e.actor === dao.id && e.targetId === side.id && e.skillId === 'daoPhap' && e.proc === 'daoLan',
      );
      expect(sideSplashHits.some((e) => e.type === 'hit' && e.hitIndex === 2)).toBe(true);
    } finally {
      setAutoPotionEnabled(true);
    }
  });

  it('87: Dao Khach F2 does not auto-target minions in range', () => {
    const w = makeTamLoWorld('daoKhach', 'kiemKhach');
    const dao = w.fighters.find((f) => f.id === 0)!;
    const enemy = w.fighters.find((f) => f.id === 5)!;
    dao.level = 5; // 93a: Tam Lộ Đao Khách F2 unlocks at level 5
    dao.x = 0; dao.z = 0;
    enemy.x = 40; enemy.z = 40; // out of F2 9m range
    const mn = createTamLoMinion(1001, 'melee', 'mid', 1, 3, 0, 0, 0);
    mn.visibleMask = 3;
    w.minions.push(mn);
    expect(findTamLoSkillAutoTarget(w, dao, SKILLS_TAM_LO.thienMaQuangHuyet!)).toBeNull();
    // Enemy hero inside 9m is still auto-targeted.
    enemy.x = 5; enemy.z = 0;
    expect(findTamLoSkillAutoTarget(w, dao, SKILLS_TAM_LO.thienMaQuangHuyet!)?.id).toBe(enemy.id);
  });

  it('88: shouldTightenNonHeroPick activates when moving with an enemy hero targeted', () => {
    const w = makeTamLoWorld('daoKhach', 'kiemKhach');
    const me = w.fighters.find((f) => f.id === 0)!;
    const enemy = w.fighters.find((f) => f.id === 5)!;
    me.targetId = null;
    me.state = 'move';
    expect(shouldTightenNonHeroPick(w, me)).toBe(false);

    me.targetId = enemy.id;
    me.state = 'idle';
    me.autoAttack = false;
    me.moveTarget = null;
    expect(shouldTightenNonHeroPick(w, me)).toBe(false);

    me.state = 'move';
    expect(shouldTightenNonHeroPick(w, me)).toBe(true);
  });
});
