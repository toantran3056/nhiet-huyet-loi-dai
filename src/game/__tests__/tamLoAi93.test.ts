import { describe, expect, it } from 'vitest';
import { createAiController } from '../ai';
import {
  TAM_LO_THIEN_KIEM_AVOID_HP,
  computeTamLoHardAdvantage,
  enemyNavThreatRange,
  evaluateTamLoChase,
  evaluateTamLoTowerGroupDecision,
  fighterRawEffHp,
  planBigArrowDodge,
  tamLoIntelFromFighter,
  towerDangerRadius,
} from '../aiTamLo';
import { addMinion33, makeWorld33, place33 } from './tamLoAi33.harness';
import {
  CUONG_KHI_SKILL,
  CUONG_KHI_SPEED_MULT,
  LONG_QUYEN_RANGE_BONUS,
  LONG_QUYEN_SKILL,
  THIEN_KIEM_DMG_MAX,
  THIEN_KIEM_SKILL,
  XUYEN_VAN_TIEN_DMG_MAX,
  XUYEN_VAN_TIEN_SKILL,
  createTamLoWorld,
  recomputeTamLoVision,
  step,
} from '../../sim';
import { THIEN_MA_QUANG_HUYET_SKILL } from '../../sim/skills';
import { TAM_LO_TICKS_PER_REAL_SEC } from '../../sim/tamLo/mapConfig';
import { TAM_LO_JUNGLE_CAMPS } from '../../sim/tamLo/jungle';
import { TAM_LO_XP_THRESHOLDS, grantTamLoXp } from '../../sim/tamLo/levels';
import type { BigArrowState, Command, World } from '../../sim/types';

function mkOpenWorld(blue: readonly string[], red: readonly string[], seed = 93, level = 8): World {
  const w = makeWorld33(seed, blue, red, 400);
  w.structures = [];
  w.minions = [];
  if (w.tamLo) w.tamLo.monsters = [];
  if (level !== 8) {
    for (const f of w.fighters) {
      f.level = level;
      f.xp = TAM_LO_XP_THRESHOLDS[level] ?? 0;
    }
  }
  return w;
}

function mkArrow(overrides: Partial<BigArrowState> = {}): BigArrowState {
  return {
    id: 1,
    ownerId: 9,
    teamId: 1,
    x: -10,
    z: 0,
    dx: 1,
    dz: 0,
    speed: 14,
    baseDamage: 1200,
    bonus: 0,
    atkMult: 1,
    spawnX: -20,
    spawnZ: 0,
    ageTicks: 30,
    ...overrides,
  };
}

describe('93b — Tam Lộ Hard AI: group tower decision, gap-closer discipline, 93a skill usage & threat avoidance', () => {
  it('1. Tower defense (2 comps x 3 seeds): deterministic shared decision, coordinated group dive (<= 1.5s, tank first) kills archer, low pre-kill reversals', () => {
    const comps = [
      ['quyenSu', 'kiemKhach', 'daoKhach', 'daiPhu'],
      ['quyenSu', 'ninja', 'cungThu', 'thietThuong'],
    ] as const;
    for (const comp of comps) {
      for (let seed = 1; seed <= 3; seed += 1) {
        const w = makeWorld33(seed * 7, ['cungThu'], comp, 400);
        const me = w.fighters.find((f) => f.teamId === 0 && f.hp > 0)!;
        const tw = w.structures
          .filter((s) => s.teamId === 0 && s.structureKind === 'tower' && s.lane === 'mid' && s.hp > 0)
          .sort((a, b) => Math.hypot(b.x, b.z) - Math.hypot(a.x, a.z))
          .reverse()[0]!;
        const L = Math.hypot(tw.x, tw.z);
        const ux = -tw.x / L;
        const uz = -tw.z / L;
        place33(me, tw.x + ux * 5, tw.z + uz * 5);
        me.hp = Math.round(me.maxHp * 0.75);
        const reds = w.fighters.filter((f) => f.teamId === 1 && f.hp > 0);
        reds.forEach((f, i) => place33(f, tw.x + ux * 18 + uz * (i - 1.5) * 2.2, tw.z + uz * 18 - ux * (i - 1.5) * 2.2));
        for (let i = 0; i < 8; i += 1) {
          addMinion33(w, i % 2 ? 'melee' : 'ranged', 'mid', 1, tw.x + ux * (15 + i * 0.8) + uz * ((i % 3) - 1), tw.z + uz * (15 + i * 0.8) - ux * ((i % 3) - 1));
        }
        for (let i = 0; i < 5; i += 1) {
          addMinion33(w, i % 2 ? 'melee' : 'ranged', 'mid', 0, tw.x + ux * (11 + i * 0.5) + uz * ((i % 3) - 1), tw.z + uz * (11 + i * 0.5) - ux * ((i % 3) - 1));
        }
        recomputeTamLoVision(w);

        // Shared pure group decision must be identical for every caller
        const d0 = evaluateTamLoTowerGroupDecision(w, 1, tw, me)!;
        expect(d0).not.toBeNull();
        expect(evaluateTamLoTowerGroupDecision(w, 1, tw, me)).toEqual(d0);
        expect(d0.tankIds[0]).toBe(reds.find((f) => f.characterId === 'quyenSu')!.id);

        const ctrls = new Map(reds.map((f) => [f.id, createAiController('hard', seed * 37 + f.id, f.id)]));
        const entryTick = new Map<number, number>();
        const st = new Map(reds.map((f) => [f.id, { rev: 0, ext: null as number | null, dir: 0 }]));
        let killTick = -1;

        for (let t = 0; t < 15 * TAM_LO_TICKS_PER_REAL_SEC; t += 1) {
          recomputeTamLoVision(w);
          const cmds: Command[] = [];
          for (const [id, ai] of ctrls) {
            const f = w.fighters.find((x) => x.id === id)!;
            if (f.hp > 0) cmds.push(...ai.nextCommands(w));
          }
          if (t % 6 === 0 && me.hp > 0 && !me.cast) {
            let best: (typeof reds)[number] | null = null;
            let bd = 8.2;
            for (const f of reds) {
              if (f.hp <= 0) continue;
              const d = Math.hypot(f.x - me.x, f.z - me.z);
              if (d < bd) {
                bd = d;
                best = f;
              }
            }
            if (best) cmds.push({ actor: me.id, type: 'target', targetId: best.id, autoAttack: false }, { actor: me.id, type: 'skill', skillId: 'lienTien' });
          }
          const ev = step(w, cmds);
          for (const ai of ctrls.values()) ai.observeEvents?.(ev);
          if (killTick < 0 && me.hp <= 0) killTick = t;
          for (const f of reds) {
            if (f.hp <= 0) continue;
            const d = Math.hypot(f.x - tw.x, f.z - tw.z);
            if (killTick < 0 && !entryTick.has(f.id) && d <= tw.attackRange) {
              entryTick.set(f.id, t);
            }
            if (killTick < 0) {
              const s = st.get(f.id)!;
              if (s.ext === null) s.ext = d;
              if ((s.dir === 1 && d > s.ext) || (s.dir === -1 && d < s.ext)) s.ext = d;
              else if (Math.abs(d - s.ext) >= 1.5) {
                const nd = d > s.ext ? 1 : -1;
                if (s.dir !== 0) s.rev += 1;
                s.dir = nd;
                s.ext = d;
              }
            }
          }
          if (killTick >= 0) break;
        }

        expect(me.hp).toBe(0);
        const times = [...entryTick.values()].sort((a, b) => a - b);
        expect(times.length).toBeGreaterThanOrEqual(2); // 98: the archer may fall before the third one has to step in
        expect(times[Math.min(2, times.length - 1)]! - times[0]!).toBeLessThanOrEqual(Math.round(1.5 * TAM_LO_TICKS_PER_REAL_SEC));
        // Tank (quyenSu) enters first
        const qsId = reds.find((f) => f.characterId === 'quyenSu')!.id;
        expect(entryTick.get(qsId)).toBe(times[0]);
        for (const f of reds) {
          expect(st.get(f.id)!.rev).toBeLessThanOrEqual(2);
        }
      }
    }
  });

  it('2. Solo Quyền Sư does NOT dash (luot) into a >50% HP archer guarding an enemy tower', () => {
    const w = makeWorld33(9302, ['cungThu'], ['quyenSu'], 400);
    const me = w.fighters.find((f) => f.teamId === 0 && f.hp > 0)!;
    const qs = w.fighters.find((f) => f.teamId === 1 && f.hp > 0)!;
    const tw = w.structures
      .filter((s) => s.teamId === 0 && s.structureKind === 'tower' && s.lane === 'mid' && s.hp > 0)
      .sort((a, b) => Math.hypot(b.x, b.z) - Math.hypot(a.x, a.z))
      .reverse()[0]!;
    const L = Math.hypot(tw.x, tw.z);
    const ux = -tw.x / L;
    const uz = -tw.z / L;
    place33(me, tw.x + ux * 6.5, tw.z + uz * 6.5);
    me.hp = Math.round(me.maxHp * 0.75);
    // Start right inside luot 8m range of the archer, just outside towerDangerRadius
    place33(qs, tw.x + ux * 14.2, tw.z + uz * 14.2);
    recomputeTamLoVision(w);

    expect(evaluateTamLoTowerGroupDecision(w, 1, tw, me)?.decision).toBe('hold');
    const ai = createAiController('hard', 9302, qs.id);
    let dashCmds = 0;
    let minD = Infinity;
    for (let t = 0; t < 4 * TAM_LO_TICKS_PER_REAL_SEC; t += 1) {
      recomputeTamLoVision(w);
      const cmds = ai.nextCommands(w);
      for (const c of cmds) {
        if (c.type === 'skill' && c.skillId === 'luot') dashCmds += 1;
      }
      const ev = step(w, cmds);
      ai.observeEvents?.(ev);
      minD = Math.min(minD, Math.hypot(qs.x - tw.x, qs.z - tw.z));
    }
    expect(dashCmds).toBe(0);
    expect(minD).toBeGreaterThan(towerDangerRadius(tw) - 0.5);
  });

  it('3. Big arrow dodging: perpendicular sidestep when dodgeable, ignore fog/passed/impossible non-lethal, Flash when lethal & cannot walk out', () => {
    const w = mkOpenWorld(['thietThuong'], ['cungThu'], 9303, 8);
    const me = w.fighters.find((f) => f.teamId === 0 && f.hp > 0)!;
    const foe = w.fighters.find((f) => f.teamId === 1 && f.hp > 0)!;
    place33(me, 0, 0);
    place33(foe, -22, 0);
    me.subSkills = {
      slots: ['flash', 'heal'],
      cooldowns: [0, 0],
      igniteTicks: 0,
      igniteTotal: 0,
      igniteSrc: -1,
      exhaustTicks: 0,
      cleanseTenacityTicks: 0,
      barrierTicks: 0,
      barrierAmount: 0,
      ghostTicks: 0,
      healSpeedTicks: 0,
      healDebuffTicks: 0,
      tpChannelTicks: 0,
      tpTargetX: 0,
      tpTargetZ: 0,
      tpFlying: false,
      tpUpgraded: false,
      tpLandSpeedTicks: 0,
    };

    // Visible arrow sweeping in ~0.65s -> perpendicular sidestep (move in +/-z)
    w.bigArrows = [mkArrow({ x: -10, z: 0, dx: 1, dz: 0, speed: 14, baseDamage: 900 })];
    recomputeTamLoVision(w);
    const dodgeWalk = planBigArrowDodge(w, me);
    expect(dodgeWalk).not.toBeNull();
    expect(dodgeWalk![0]!.type).toBe('move');
    if (dodgeWalk![0]!.type === 'move') {
      expect(Math.abs(dodgeWalk![0]!.z - me.z)).toBeGreaterThan(1.5);
      expect(Math.abs(dodgeWalk![0]!.x - me.x)).toBeLessThan(0.2);
    }

    // Arrow already passed behind me -> no dodge
    w.bigArrows = [mkArrow({ x: 10, z: 0, dx: 1, dz: 0, speed: 14 })];
    expect(planBigArrowDodge(w, me)).toBeNull();

    // Non-lethal arrow right in my face (cannot walk out in time) -> do NOT jitter or burn Flash
    me.hp = me.maxHp;
    w.bigArrows = [mkArrow({ x: -1.0, z: 0, dx: 1, dz: 0, speed: 14, baseDamage: 300 })];
    expect(planBigArrowDodge(w, me)).toBeNull();

    // Lethal arrow right in my face (cannot walk out in time) -> spend Flash perpendicularly!
    me.hp = 500;
    w.bigArrows = [mkArrow({ x: -1.0, z: 0, dx: 1, dz: 0, speed: 14, baseDamage: 2000 })];
    const flashCmds = planBigArrowDodge(w, me);
    expect(flashCmds).not.toBeNull();
    expect(flashCmds![0]!.type).toBe('subSkill');
    if (flashCmds![0]!.type === 'subSkill') {
      expect(flashCmds![0]!.slot).toBe(0);
      expect(Math.abs((flashCmds![0]!.z ?? 0) - me.z)).toBeGreaterThan(5);
    }

    // Hidden arrow outside team vision (move shooter & me apart, place arrow far? Put arrow at 25m out of sight) -> never cheat
    place33(me, 0, 0);
    place33(foe, -50, 0);
    w.bigArrows = [mkArrow({ x: -20, z: 0, dx: 1, dz: 0, speed: 20, spawnX: -50, spawnZ: 0 })];
    recomputeTamLoVision(w);
    expect(planBigArrowDodge(w, me)).toBeNull();
  });

  it('4. New 93a skill usage timing: longQuyen, cuongKhi, Ninja rage free target switching, and level-4 locks', () => {
    // (a) Thương Khách longQuyen: hard activates in hero fight & contested boss, NOT while farming alone or low HP; easy never; normal simple
    const wLqFight = mkOpenWorld(['thietThuong'], ['daiPhu'], 9304, 8);
    const spear = wLqFight.fighters.find((f) => f.teamId === 0 && f.hp > 0)!;
    const foe = wLqFight.fighters.find((f) => f.teamId === 1 && f.hp > 0)!;
    place33(spear, 0, 0);
    place33(foe, 5.5, 0);
    recomputeTamLoVision(wLqFight);
    // 96: hard keeps it for team fights (3v3 covered in tamLoAi96), so a fresh 1v1 is not enough
    expect(createAiController('hard', 1, spear.id).nextCommands(wLqFight).some((c) => c.type === 'skill' && c.skillId === LONG_QUYEN_SKILL.id)).toBe(false);
    expect(createAiController('normal', 1, spear.id).nextCommands(wLqFight).some((c) => c.type === 'skill' && c.skillId === LONG_QUYEN_SKILL.id)).toBe(true);
    expect(createAiController('easy', 1, spear.id).nextCommands(wLqFight).some((c) => c.type === 'skill' && c.skillId === LONG_QUYEN_SKILL.id)).toBe(false);

    // Low HP fleeing (< 35%) -> do NOT waste longQuyen
    spear.hp = Math.round(spear.maxHp * 0.25);
    expect(createAiController('hard', 1, spear.id).nextCommands(wLqFight).some((c) => c.type === 'skill' && c.skillId === LONG_QUYEN_SKILL.id)).toBe(false);

    // Farming minions alone (no visible enemy hero) -> do NOT activate longQuyen
    spear.hp = spear.maxHp;
    place33(foe, 60, 60);
    addMinion33(wLqFight, 'melee', 'mid', 1, 2, 0);
    recomputeTamLoVision(wLqFight);
    expect(createAiController('hard', 1, spear.id).nextCommands(wLqFight).some((c) => c.type === 'skill' && c.skillId === LONG_QUYEN_SKILL.id)).toBe(false);

    // Contested big boss -> activate longQuyen!
    const wBoss = mkOpenWorld(['thietThuong', 'quyenSu', 'daoKhach'], ['daiPhu', 'ninja'], 9305, 8);
    const spBoss = wBoss.fighters.find((f) => f.teamId === 0 && f.characterId === 'thietThuong')!;
    const ally1 = wBoss.fighters.find((f) => f.teamId === 0 && f.characterId === 'quyenSu')!;
    const ally2 = wBoss.fighters.find((f) => f.teamId === 0 && f.characterId === 'daoKhach')!;
    const foeBoss = wBoss.fighters.find((f) => f.teamId === 1 && f.hp > 0)!;
    const gIdx = TAM_LO_JUNGLE_CAMPS.findIndex((c) => c.name === 'G');
    const gCamp = TAM_LO_JUNGLE_CAMPS[gIdx]!;
    wBoss.tamLo!.camps[gIdx]!.respawnTicks = 1;
    step(wBoss);
    const bossMon = wBoss.tamLo!.monsters.find((m) => m.camp === gIdx && m.hp > 0)!;
    expect(bossMon).toBeDefined();
    place33(spBoss, gCamp.x - 2, gCamp.z);
    place33(ally1, gCamp.x - 2, gCamp.z + 1.5);
    place33(ally2, gCamp.x - 2, gCamp.z - 1.5);
    place33(foeBoss, gCamp.x + 11, gCamp.z); // contesting boss at 11m (> 7m F1+3m hero range so only boss-contest rule triggers!)
    const foeBoss2 = wBoss.fighters.filter((f) => f.teamId === 1 && f.hp > 0)[1]!;
    place33(foeBoss2, gCamp.x + 11, gCamp.z + 1.5); // 96: a contest needs 2+ heroes on both sides
    bossMon.targetId = spBoss.id;
    bossMon.hp = Math.round(bossMon.maxHp * 0.6);
    wBoss.tamLo!.camps[gIdx]!.mode = 1;
    recomputeTamLoVision(wBoss);
    const spAi = createAiController('hard', 2, spBoss.id);
    const bossCmds = spAi.nextCommands(wBoss);
    expect(bossCmds.some((c) => c.type === 'skill' && c.skillId === LONG_QUYEN_SKILL.id)).toBe(true);

    // (b) Quyền Sư cuongKhi: NOT while farming alone or < 35% HP; easy never; hard triggers immediately in real fight >= 35%
    const wCk = mkOpenWorld(['quyenSu'], ['thietThuong'], 9306, 8);
    const qs = wCk.fighters.find((f) => f.teamId === 0 && f.hp > 0)!;
    const qsFoe = wCk.fighters.find((f) => f.teamId === 1 && f.hp > 0)!;
    place33(qs, 0, 0);
    place33(qsFoe, 3, 0);
    qs.hp = Math.round(qs.maxHp * 0.6);
    recomputeTamLoVision(wCk);
    // 96: 1v1 at 60% HP -> kept for a team fight (3v3 and the life saver are covered in tamLoAi96)
    expect(createAiController('hard', 3, qs.id).nextCommands(wCk).some((c) => c.type === 'skill' && c.skillId === CUONG_KHI_SKILL.id)).toBe(false);
    expect(createAiController('easy', 3, qs.id).nextCommands(wCk).some((c) => c.type === 'skill' && c.skillId === CUONG_KHI_SKILL.id)).toBe(false);
    qs.hp = Math.round(qs.maxHp * 0.25);
    expect(createAiController('hard', 3, qs.id).nextCommands(wCk).some((c) => c.type === 'skill' && c.skillId === CUONG_KHI_SKILL.id)).toBe(false);

    // (c) Level 4 bots NEVER emit locked level-5 skills in Tam Lộ
    for (const [cid, lockedId] of [
      ['thietThuong', LONG_QUYEN_SKILL.id],
      ['daoKhach', THIEN_MA_QUANG_HUYET_SKILL.id],
      ['cungThu', XUYEN_VAN_TIEN_SKILL.id],
      ['kiemKhach', THIEN_KIEM_SKILL.id],
    ] as const) {
      const wLv4 = mkOpenWorld([cid], ['daiPhu'], 9307, 4);
      const hero = wLv4.fighters.find((f) => f.teamId === 0 && f.hp > 0)!;
      const target = wLv4.fighters.find((f) => f.teamId === 1 && f.hp > 0)!;
      place33(hero, 0, 0);
      place33(target, cid === 'cungThu' ? 10 : 4, 0);
      target.hp = 150;
      grantTamLoXp(wLv4, hero, 0, []);
      hero.level = 4;
      recomputeTamLoVision(wLv4);
      for (const diff of ['easy', 'normal', 'hard'] as const) {
        const ai = createAiController(diff, 9307, hero.id);
        const cmds = ai.nextCommands(wLv4);
        expect(cmds.some((c) => (c.type === 'skill' || c.type === 'aimSkill') && c.skillId === lockedId)).toBe(false);
      }
    }

    // (d) Thích Khách in Nộ switches freely off tocKichTargetId to weakest enemy in reach (give Ninja an ally so it fights 2v2 instead of retreating)
    const wNj = mkOpenWorld(['ninja', 'daoKhach'], ['daiPhu', 'cungThu'], 9308, 8);
    const nj = wNj.fighters.find((f) => f.teamId === 0 && f.characterId === 'ninja')!;
    const njAlly = wNj.fighters.find((f) => f.teamId === 0 && f.characterId === 'daoKhach')!;
    const foes = wNj.fighters.filter((f) => f.teamId === 1 && f.hp > 0);
    const healthyFoe = foes[0]!;
    const weakFoe = foes[1]!;
    place33(nj, 0, 0);
    place33(njAlly, 0, 1.8);
    place33(healthyFoe, 1.0, 0);
    place33(weakFoe, -1.0, 0);
    healthyFoe.hp = healthyFoe.maxHp;
    weakFoe.hp = 150;
    nj.rageTicks = 400;
    nj.tocKichActive = true;
    nj.tocKichTargetId = healthyFoe.id;
    nj.tocKichElapsedTicks = 400;
    recomputeTamLoVision(wNj);
    const njCmds = createAiController('hard', 9308, nj.id).nextCommands(wNj);
    const tgtCmd = njCmds.find((c) => c.type === 'target');
    expect(tgtCmd && tgtCmd.type === 'target' ? tgtCmd.targetId : nj.targetId).toBe(weakFoe.id);
  });

  it('5. Enemy 93a threat awareness: cuongKhi target preference, longQuyen range/duel stall, Ninja Nộ 1.54x DPS, Kiếm Khách F2 >5m spacing, effHp & caps', () => {
    expect(XUYEN_VAN_TIEN_DMG_MAX).toBe(2000);
    expect(THIEN_KIEM_DMG_MAX).toBe(1300);
    expect(CUONG_KHI_SPEED_MULT).toBe(0.9);

    // (a) Avoid enemy Quyền Sư with cuongKhi when another non-cuongKhi target is in range (2v2 so bot fights instead of retreating)
    const wCk = mkOpenWorld(['kiemKhach', 'daoKhach'], ['quyenSu', 'daiPhu'], 9309, 8);
    const kk = wCk.fighters.find((f) => f.teamId === 0 && f.characterId === 'kiemKhach')!;
    const kkAlly = wCk.fighters.find((f) => f.teamId === 0 && f.characterId === 'daoKhach')!;
    const foes = wCk.fighters.filter((f) => f.teamId === 1 && f.hp > 0);
    const qsFoe = foes.find((f) => f.characterId === 'quyenSu')!;
    const dpFoe = foes.find((f) => f.characterId === 'daiPhu')!;
    place33(kk, 0, 0);
    place33(kkAlly, 0, 1.8);
    place33(qsFoe, 1.5, 0);
    place33(dpFoe, -2.0, 0);
    qsFoe.hp = Math.round(qsFoe.maxHp * 0.45);
    qsFoe.cuongKhiTicks = 900;
    qsFoe.cuongKhiAmount = 900;
    dpFoe.hp = Math.round(dpFoe.maxHp * 0.75);
    recomputeTamLoVision(wCk);
    expect(fighterRawEffHp(qsFoe)).toBe(qsFoe.hp + qsFoe.shield + 900);
    const kkCmds = createAiController('hard', 9309, kk.id).nextCommands(wCk);
    const kkTgt = kkCmds.find((c) => c.type === 'target');
    expect(kkTgt && kkTgt.type === 'target' ? kkTgt.targetId : kk.targetId).toBe(dpFoe.id);

    // (b) Enemy Thương Khách longQuyen: +2m range, stronger advantage, and weaker 1v1 bot stalls instead of dueling
    const wLq = mkOpenWorld(['kiemKhach'], ['thietThuong'], 9310, 8);
    const k2 = wLq.fighters.find((f) => f.teamId === 0 && f.hp > 0)!;
    const sp = wLq.fighters.find((f) => f.teamId === 1 && f.hp > 0)!;
    place33(k2, 0, 0);
    place33(sp, 4.5, 0);
    expect(enemyNavThreatRange(wLq, sp)).toBeCloseTo(2.2, 5);
    sp.longQuyenTicks = 800;
    expect(enemyNavThreatRange(wLq, sp)).toBeCloseTo(2.2 + LONG_QUYEN_RANGE_BONUS, 5);
    recomputeTamLoVision(wLq);
    const advWithLq = computeTamLoHardAdvantage({ self: k2, world: wLq, visibleEnemies: [sp], target: sp });
    sp.longQuyenTicks = 0;
    const advNoLq = computeTamLoHardAdvantage({ self: k2, world: wLq, visibleEnemies: [sp], target: sp });
    expect(advWithLq.advantage).toBeLessThan(advNoLq.advantage);

    sp.longQuyenTicks = 800;
    const lqAi = createAiController('hard', 9310, k2.id);
    lqAi.nextCommands(wLq);
    expect(lqAi.getTamLoBrain?.().getHardDebug?.().awarenessReason).toBe('enemy_long_quyen_stall');

    // (c) Enemy Thích Khách in Nộ estimates ~1.54x DPS in chase/advantage
    const wNj = mkOpenWorld(['daoKhach'], ['ninja'], 9311, 8);
    const dk = wNj.fighters.find((f) => f.teamId === 0 && f.hp > 0)!;
    const nj = wNj.fighters.find((f) => f.teamId === 1 && f.hp > 0)!;
    place33(dk, 0, 0);
    place33(nj, 2, 0);
    const intelNormal = tamLoIntelFromFighter(nj);
    nj.rageTicks = 500;
    const intelRage = tamLoIntelFromFighter(nj);
    expect(intelRage.dmgMult / intelNormal.dmgMult).toBeCloseTo(1.54, 2);
    const chaseRage = evaluateTamLoChase({ world: wNj, self: dk, target: intelRage, others: [], windowTicks: 144 });
    const chaseNorm = evaluateTamLoChase({ world: wNj, self: dk, target: intelNormal, others: [], windowTicks: 144 });
    expect(chaseRage.enemyDamage).toBeGreaterThan(chaseNorm.enemyDamage * 1.4);

    // (d) Bot below ~1350 eff HP keeps >5m distance from Kiếm Khách threatening F2 Thiên Kiếm Giáng
    const wTk = mkOpenWorld(['daoKhach'], ['kiemKhach'], 9312, 8);
    const lowDk = wTk.fighters.find((f) => f.teamId === 0 && f.hp > 0)!;
    const kkThreat = wTk.fighters.find((f) => f.teamId === 1 && f.hp > 0)!;
    place33(lowDk, 0, 0);
    place33(kkThreat, 4.5, 0);
    lowDk.hp = TAM_LO_THIEN_KIEM_AVOID_HP - 200; // below ~1350 eff HP
    lowDk.maxHp = 1300;
    lowDk.shield = 0;
    kkThreat.hp = 1000; // not one-shot focus-kill, yet not overwhelming disadvantage so avoid_kiem_f2 triggers
    kkThreat.maxHp = 1800;
    recomputeTamLoVision(wTk);
    const tkAi = createAiController('hard', 9312, lowDk.id);
    const tkCmds = tkAi.nextCommands(wTk);
    expect(tkAi.getTamLoBrain?.().getHardDebug?.().awarenessReason).toBe('avoid_kiem_f2');
    expect(tkCmds.some((c) => c.type === 'move')).toBe(true);

    // Sanity check createTamLoWorld unused-import clean check
    expect(createTamLoWorld({ seed: 1 }).fighters.length).toBeGreaterThan(0);
  });
});
