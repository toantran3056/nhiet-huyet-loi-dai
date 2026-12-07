import { describe, expect, it } from 'vitest';
import { getCharacter, listAvailableCharacters } from '../../sim/characters';
import { createWorld, snapshot, step } from '../../sim';
import type { Command, FighterInit, SimEvent } from '../../sim/types';
import {
  CHARACTER_PLAYBOOKS,
  createAiController,
  extractAiObservation,
  findBestBaoDocSpot,
  getCharacterPlaybook,
  getOpponentProfile,
  planTeamTargets,
  scoreTeamEnemy,
  type TeamTargetPlan,
} from '../ai';
import { AI_DIFFICULTY_CONFIG } from '../aiConfig';
import { findBestClusterEngagementPoint } from '../aiTeam';

describe('12c Hard AI: Character Playbooks, Opponent Reading, Team Coordination, and Determinism', () => {
  it('defines a complete playbook for every playable character aligned with real sim mechanics', () => {
    for (const ch of listAvailableCharacters()) {
      const pb = getCharacterPlaybook(ch.id);
      expect(pb.characterId).toBe(ch.id);
      expect(CHARACTER_PLAYBOOKS[ch.id]).toBe(pb);
      if (pb.kepSkillId !== null) {
        expect(ch.skills).toContain(pb.kepSkillId);
      }
      const range = ch.attackRange ?? 2.5;
      expect(pb.preferredRange[0]).toBeLessThanOrEqual(pb.preferredRange[1]);
      expect(pb.preferredRange[1]).toBeLessThanOrEqual(range + 0.1);
    }

    expect(getCharacterPlaybook('quyenSu').minComboToSpendVsDodge).toBe(3);
    expect(getCharacterPlaybook('daoKhach').highNhietDanThreshold).toBeGreaterThanOrEqual(4);
    expect(getCharacterPlaybook('ninja').baoDocMinClusterInTeam).toBe(2);
    expect(getOpponentProfile('ninja').hasDodge).toBe(true);
    expect(getOpponentProfile('kiemKhach').hasDodge).toBe(true);
    expect(getOpponentProfile('kiemKhach').hasLifesteal).toBe(true);
    expect(getOpponentProfile('daoKhach').hasReflect).toBe(true);
    expect(getOpponentProfile('quyenSu').hasDodge).toBe(false);
    expect(getOpponentProfile('thietThuong').hasDodge).toBe(false);
    expect(getOpponentProfile('cungThu').hasDodge).toBe(false);
  });

  describe('Team Target Selection (a -> b -> c priority, max-3 cap, stability)', () => {
    it('ranks enemies strictly in priority order a (weak & reachable) -> b (no dodge) -> c (has dodge)', () => {
      const world = createWorld({
        seed: 101,
        config: { countdownTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: -2, z: 0, characterId: 'thietThuong' },
          { id: 1, teamId: 0, x: -2, z: 2, characterId: 'quyenSu' },
          { id: 2, teamId: 0, x: -2, z: -2, characterId: 'cungThu' },
          // Enemy team:
          // id 3: Kiếm khách full HP (c - dodge) right at x=0 (closest!)
          { id: 3, teamId: 1, x: 0, z: 0, characterId: 'kiemKhach', hp: 900, maxHp: 900 },
          // id 4: Ninja full HP (c - dodge) at x=1
          { id: 4, teamId: 1, x: 1, z: 0, characterId: 'ninja', hp: 800, maxHp: 800 },
          // id 5: Quyền sư full HP (b - no dodge) at x=3
          { id: 5, teamId: 1, x: 3, z: 0, characterId: 'quyenSu', hp: 1100, maxHp: 1100 },
          // id 6: Thiết Thương low HP (a - weak & reachable) at x=4
          { id: 6, teamId: 1, x: 4, z: 0, characterId: 'thietThuong', hp: 320, maxHp: 1000 },
        ],
      });

      const obs = extractAiObservation(world, 0)!;
      const teamMembers = [obs.self, ...obs.allies];
      const plan = planTeamTargets(teamMembers, obs.enemies, null, world.tick, world.round);

      // Focus order must be: a (id 6 weak Thiết Thương) -> b (id 5 Quyền sư) -> c (id 4 Ninja / id 3 Kiếm khách)
      expect(plan.primaryTargetId).toBe(6);
      expect(plan.focusOrder[0]).toBe(6);
      expect(plan.focusOrder[1]).toBe(5);
      expect(new Set(plan.focusOrder.slice(2))).toEqual(new Set([3, 4]));

      // Verify weak Ninja (Tier a) beats full-HP Quyền sư (Tier b), while full-HP Quyền sư beats full-HP Ninja (Tier c)
      const weakNinjaEval = scoreTeamEnemy(
        { id: 10, teamId: 1, x: 3, z: 0, hp: 250, maxHp: 800, state: 'idle', characterId: 'ninja' },
        teamMembers,
        true
      );
      const healthyQuyenEval = scoreTeamEnemy(
        { id: 11, teamId: 1, x: 1, z: 0, hp: 1100, maxHp: 1100, state: 'idle', characterId: 'quyenSu' },
        teamMembers,
        true
      );
      const healthyKiemEval = scoreTeamEnemy(
        { id: 12, teamId: 1, x: 0, z: 0, hp: 900, maxHp: 900, state: 'idle', characterId: 'kiemKhach' },
        teamMembers,
        true
      );
      expect(weakNinjaEval.tier).toBe('a');
      expect(healthyQuyenEval.tier).toBe('b');
      expect(healthyKiemEval.tier).toBe('c');
      expect(weakNinjaEval.score).toBeGreaterThan(healthyQuyenEval.score);
      expect(healthyQuyenEval.score).toBeGreaterThan(healthyKiemEval.score);
    });

    it('caps focus fire to at most 3 AIs per target (2 when finishing <=220 HP) and assigns remaining AIs to next targets', () => {
      // 5 Hard AIs vs 3 healthy enemies -> max 3 on primary target, 2 on secondary
      const world = createWorld({
        seed: 202,
        config: { countdownTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: -2, z: -2, characterId: 'thietThuong' },
          { id: 1, teamId: 0, x: -2, z: -1, characterId: 'quyenSu' },
          { id: 2, teamId: 0, x: -2, z: 0, characterId: 'daoKhach' },
          { id: 3, teamId: 0, x: -2, z: 1, characterId: 'kiemKhach' },
          { id: 4, teamId: 0, x: -2, z: 2, characterId: 'cungThu' },
          { id: 5, teamId: 1, x: 3, z: 0, characterId: 'quyenSu', hp: 380, maxHp: 1100 }, // Tier (a) -> cap 3
          { id: 6, teamId: 1, x: 4, z: 1, characterId: 'thietThuong', hp: 1000, maxHp: 1000 }, // Tier (b)
          { id: 7, teamId: 1, x: 5, z: -1, characterId: 'ninja', hp: 800, maxHp: 800 }, // Tier (c)
        ],
      });

      const ctrls = [0, 1, 2, 3, 4].map((id) => createAiController('hard', 900 + id, id));
      const cmds = ctrls.flatMap((c) => c.nextCommands(world));
      const targetsByEnemy = new Map<number, number[]>();
      for (const c of cmds) {
        if (c.type === 'target') {
          const arr = targetsByEnemy.get(c.targetId) ?? [];
          arr.push(c.actor);
          targetsByEnemy.set(c.targetId, arr);
        }
      }

      expect((targetsByEnemy.get(5) ?? []).length).toBe(3);
      expect((targetsByEnemy.get(6) ?? []).length).toBe(2);
      expect((targetsByEnemy.get(7) ?? []).length).toBe(0);

      // Overkill avoidance: when primary enemy is critically low (<= 220 HP) and other enemies exist, cap drops to 2
      world.fighters[5]!.hp = 150;
      const obs = extractAiObservation(world, 0)!;
      const planLow = planTeamTargets([obs.self, ...obs.allies], obs.enemies, null, 20, 1);
      const countOn5 = Object.values(planLow.assignments).filter((tid) => tid === 5).length;
      const countOn6 = Object.values(planLow.assignments).filter((tid) => tid === 6).length;
      expect(countOn5).toBe(2);
      expect(countOn6).toBe(3);
    });

    it('keeps target assignment stable across minor tick/HP/distance jitter, and switches on death or far escape', () => {
      const makeFighters = (hp5: number, hp6: number, x5 = 3, x6 = 3.2): [FighterInit, FighterInit, ...FighterInit[]] => [
        { id: 0, teamId: 0, x: -1, z: 0, characterId: 'thietThuong' },
        { id: 1, teamId: 0, x: -1, z: 1, characterId: 'quyenSu' },
        { id: 2, teamId: 0, x: -1, z: -1, characterId: 'daoKhach' },
        { id: 5, teamId: 1, x: x5, z: 0, characterId: 'thietThuong', hp: hp5, maxHp: 1000 },
        { id: 6, teamId: 1, x: x6, z: 0.5, characterId: 'quyenSu', hp: hp6, maxHp: 1100 },
      ];

      // At tick 0: id 5 (900/1000) beats id 6 (1100/1100)
      const w0 = createWorld({ seed: 1, config: { countdownTicks: 0 }, fighters: makeFighters(900, 1100) });
      const obs0 = extractAiObservation(w0, 0)!;
      let plan: TeamTargetPlan = planTeamTargets([obs0.self, ...obs0.allies], obs0.enemies, null, 0, 1);
      expect(plan.primaryTargetId).toBe(5);

      // Minor jitter at tick 5 (within 10-tick window) and tick 10 (id 6 takes 140 dmg -> 960/1100, slightly closer): stays on id 5!
      const w10 = createWorld({ seed: 1, config: { countdownTicks: 0 }, fighters: makeFighters(900, 960, 3.3, 2.8) });
      const obs10 = extractAiObservation(w10, 0)!;
      plan = planTeamTargets([obs10.self, ...obs10.allies], obs10.enemies, plan, 5, 1);
      expect(plan.primaryTargetId).toBe(5);
      plan = planTeamTargets([obs10.self, ...obs10.allies], obs10.enemies, plan, 10, 1);
      expect(plan.primaryTargetId).toBe(5);

      // Primary runs very far away (> 16.5m) -> switches immediately to reachable id 6!
      const wFar = createWorld({ seed: 1, config: { countdownTicks: 0 }, fighters: makeFighters(900, 960, 18.5, 2.8) });
      const obsFar = extractAiObservation(wFar, 0)!;
      const planFar = planTeamTargets([obsFar.self, ...obsFar.allies], obsFar.enemies, plan, 12, 1);
      expect(planFar.primaryTargetId).toBe(6);

      // Primary dies -> switches immediately even within 10-tick cooldown!
      const wDead = createWorld({ seed: 1, config: { countdownTicks: 0 }, fighters: makeFighters(0, 960) });
      const obsDead = extractAiObservation(wDead, 0)!;
      const planDead = planTeamTargets([obsDead.self, ...obsDead.allies], obsDead.enemies, plan, 3, 1);
      expect(planDead.primaryTargetId).toBe(6);
    });
  });

  it('Hard Quyền sư NEVER casts F3 Chưởng into Ninja or Kiếm khách while combo < 3, then casts Chưởng at combo >= 3', () => {
    for (const dodger of ['ninja', 'kiemKhach'] as const) {
      for (const combo of [0, 1, 2]) {
        const w = createWorld({
          seed: 33,
          config: { countdownTicks: 0 },
          fighters: [
            { id: 0, teamId: 0, x: 0, z: 0, characterId: 'quyenSu', maxHp: 5000, hp: 5000 },
            { id: 1, teamId: 1, x: 1.1, z: 0, characterId: dodger, maxHp: 5000, hp: 5000 },
          ],
        });
        w.fighters[0].combo = combo;
        w.fighters[0].comboTicks = combo > 0 ? 220 : 0;

        const ai = createAiController('hard', 777 + combo, 0);
        const ev: SimEvent[] = [];
        for (let t = 0; t < 40; t += 1) {
          const cmds = ai.nextCommands(w);
          // Must never cast 'chuong' while combo < 3
          if (w.fighters[0].combo < 3) {
            expect(cmds.some((c) => c.type === 'skill' && c.skillId === 'chuong')).toBe(false);
          }
          ev.push(...step(w, cmds));
          ai.observeEvents?.(ev);
        }
        // Should build combo via quyenLien
        expect(ev.some((e) => e.type === 'castStart' && e.actor === 0 && e.skillId === 'quyenLien')).toBe(true);
      }

      // Now run from combo 0 for 300 ticks against a stationary dodger: reaches combo >= 3 via F2 and casts F3 Chưởng!
      const wFull = createWorld({
        seed: 44,
        config: { countdownTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'quyenSu', maxHp: 5000, hp: 5000 },
          { id: 1, teamId: 1, x: 1.1, z: 0, characterId: dodger, maxHp: 5000, hp: 5000 },
        ],
      });
      const aiFull = createAiController('hard', 888, 0);
      const castHistory: { skillId: string; comboBefore: number }[] = [];
      for (let t = 0; t < 320; t += 1) {
        const comboSnap = wFull.fighters[0].combo;
        const cmds = aiFull.nextCommands(wFull);
        for (const c of cmds) {
          if (c.type === 'skill' && c.skillId === 'chuong') {
            castHistory.push({ skillId: c.skillId, comboBefore: comboSnap });
          }
        }
        const ev = step(wFull, cmds);
        aiFull.observeEvents?.(ev);
      }
      expect(castHistory.length).toBeGreaterThanOrEqual(1);
      expect(castHistory.every((c) => c.comboBefore >= 3)).toBe(true);
    }
  });

  it('Hard Ninja chooses the Bạo Độc spot covering the maximum number of enemies in 2m (>= 2) and poisons them', () => {
    const world = createWorld({
      seed: 55,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
        // Lone enemy close by at (-1.1, 0)
        { id: 1, teamId: 1, x: -1.1, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
        // Cluster of 3 enemies to the right around (3.2, 0)
        { id: 2, teamId: 1, x: 2.6, z: 0.4, characterId: 'quyenSu', maxHp: 5000, hp: 5000 },
        { id: 3, teamId: 1, x: 3.6, z: -0.4, characterId: 'cungThu', maxHp: 5000, hp: 5000 },
        { id: 4, teamId: 1, x: 3.1, z: -0.8, characterId: 'daoKhach', maxHp: 5000, hp: 5000 },
      ],
    });

    const obs = extractAiObservation(world, 0)!;
    const spot = findBestBaoDocSpot({
      self: obs.self,
      enemies: obs.enemies,
      arenaHalfSize: obs.arenaHalfSize,
      obstacles: obs.obstacles,
    });
    expect(spot).not.toBeNull();
    expect(spot!.coveredCount).toBe(3);
    expect([...spot!.coveredIds].sort()).toEqual([2, 3, 4]);

    // Step Ninja Hard AI (with luotNinja on cooldown so it walks cleanly to the cluster center)
    world.fighters[0].cooldowns.luotNinja = 400;
    const ai = createAiController('hard', 123, 0);
    const events: SimEvent[] = [];
    for (let t = 0; t < 120; t += 1) {
      const ev = step(world, ai.nextCommands(world));
      ai.observeEvents?.(ev);
      events.push(...ev);
      if (events.some((e) => e.type === 'commit' && e.actor === 0 && e.skillId === 'baoDoc')) {
        break;
      }
    }

    const poisonedEnemyCount = [2, 3, 4].filter((id) => world.fighters[id]!.poisonTicks > 0).length;
    expect(poisonedEnemyCount).toBeGreaterThanOrEqual(2);
    // Did NOT waste Bạo Độc on the single lone enemy at (-1.1, 0)
    expect(world.fighters[1]!.poisonTicks).toBe(0);
  });

  it('Hard Đao khách stacks Nhiệt đan via F1, kẹp-cancels for safety, and unleashes F2 at high Nhiệt đan / low HP within 9m', () => {
    // 1. Mid-range finisher: enemy at 6.5m with low HP -> Đao khách immediately casts F2 (9m range)
    const wSnipe = createWorld({
      seed: 10,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach' },
        { id: 1, teamId: 1, x: 6.5, z: 0, characterId: 'cungThu', hp: 420, maxHp: 850 },
      ],
    });
    const aiSnipe = createAiController('hard', 45, 0);
    const evSnipe: SimEvent[] = [];
    for (let t = 0; t < 80; t += 1) {
      evSnipe.push(...step(wSnipe, aiSnipe.nextCommands(wSnipe)));
    }
    expect(evSnipe.some((e) => e.type === 'castStart' && e.skillId === 'thienMaQuangHuyet')).toBe(true);

    // 2. High Nhiệt đan (6) in melee -> casts F2 Thiên Mã Quang Huyết
    const wHighNd = createWorld({
      seed: 11,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach' },
        { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'thietThuong', hp: 1000, maxHp: 1000 },
      ],
    });
    wHighNd.fighters[0].nhietDan = 6;
    const aiHighNd = createAiController('hard', 46, 0);
    const evHighNd: SimEvent[] = [];
    for (let t = 0; t < 80; t += 1) {
      evHighNd.push(...step(wHighNd, aiHighNd.nextCommands(wHighNd)));
    }
    expect(evHighNd.some((e) => e.type === 'castStart' && e.skillId === 'thienMaQuangHuyet')).toBe(true);

    // 3. Starting from 0 Nhiệt đan with F2 on cooldown -> uses F1 Đao Pháp (both kẹp & building Nhiệt đan)
    const wBuild = createWorld({
      seed: 12,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'daoKhach', maxHp: 5000, hp: 5000 },
        { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
      ],
    });
    wBuild.fighters[0].cooldowns.thienMaQuangHuyet = 300;
    const aiBuild = createAiController('hard', 47, 0);
    const evBuild: SimEvent[] = [];
    for (let t = 0; t < 260; t += 1) {
      evBuild.push(...step(wBuild, aiBuild.nextCommands(wBuild)));
    }
    expect(evBuild.some((e) => e.type === 'nhietDan')).toBe(true);
    expect(evBuild.some((e) => e.type === 'kep' && e.actor === 0)).toBe(true);
  });

  it('Hard Kiếm khách flanks behind, engages aggressively at low HP for Hút Máu; Hard Cung thủ kites melee under 5.2m', () => {
    // Kiếm khách low HP (350/900) immediately attacks directly with Kiếm Pháp (not kiting away or stalling in long kẹp chains)
    const wKiem = createWorld({
      seed: 15,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'kiemKhach', hp: 350, maxHp: 900 },
        { id: 1, teamId: 1, x: 1.1, z: 0, characterId: 'thietThuong', hp: 2000, maxHp: 2000 },
      ],
    });
    const aiKiem = createAiController('hard', 71, 0);
    const evKiem: SimEvent[] = [];
    for (let t = 0; t < 120; t += 1) {
      evKiem.push(...step(wKiem, aiKiem.nextCommands(wKiem)));
    }
    expect(evKiem.some((e) => e.type === 'commit' && e.actor === 0 && e.skillId === 'kiemPhap')).toBe(true);

    // Cung thủ facing close melee enemy at 2.5m kites outward while keeping <= 11m
    const wCung = createWorld({
      seed: 16,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'cungThu', hp: 850, maxHp: 850 },
        { id: 1, teamId: 1, x: 2.5, z: 0, characterId: 'quyenSu', hp: 1100, maxHp: 1100 },
      ],
    });
    const aiCung = createAiController('hard', 72, 0);
    for (let t = 0; t < 60; t += 1) {
      step(wCung, aiCung.nextCommands(wCung));
    }
    const finalDist = Math.hypot(wCung.fighters[1].x - wCung.fighters[0].x, wCung.fighters[1].z - wCung.fighters[0].z);
    expect(finalDist).toBeGreaterThan(4.0);
    expect(finalDist).toBeLessThanOrEqual(11.0);
  });

  it('respects Đao khách Phản đòn at low HP and dodges enemy Bạo Độc AoE before commit', () => {
    // Low HP Quyền sư vs Đao khách holds back F3 Chưởng burst when HP is critically low
    const wReflect = createWorld({
      seed: 21,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'quyenSu', hp: 300, maxHp: 1100 },
        { id: 1, teamId: 1, x: 1.1, z: 0, characterId: 'daoKhach', hp: 1000, maxHp: 1200 },
      ],
    });
    wReflect.fighters[0].combo = 4;
    wReflect.fighters[0].comboTicks = 200;
    const aiReflect = createAiController('hard', 99, 0);
    const cmdsReflect = aiReflect.nextCommands(wReflect);
    // Reaction delay runs first, step until first decision
    let firstSkill: string | null = null;
    for (let t = 0; t < 20; t += 1) {
      const c = t === 0 ? cmdsReflect : aiReflect.nextCommands(wReflect);
      const sk = c.find((x) => x.type === 'skill');
      if (sk && sk.type === 'skill') {
        firstSkill = sk.skillId;
        break;
      }
      step(wReflect, c);
    }
    expect(firstSkill).toBe('quyenLien');

    // Hard AI nearby an enemy Ninja winding up Bạo Độc moves out past 2.0m before tick 30 commit
    const wBaoDoc = createWorld({
      seed: 22,
      config: { countdownTicks: 0 },
      fighters: [
        { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
        { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'thietThuong' },
      ],
    });
    const aiHard = createAiController('hard', 100, 1);
    for (let t = 0; t < 40; t += 1) {
      const cmds: Command[] = [
        ...(t === 0 ? [{ actor: 0, type: 'skill', skillId: 'baoDoc' } as Command] : []),
        ...aiHard.nextCommands(wBaoDoc),
      ];
      step(wBaoDoc, cmds);
    }
    expect(wBaoDoc.fighters[1].poisonTicks).toBe(0);
  });

  it('is 100% deterministic across all characters in 5v5 teams and ignores hidden state; preserves easy/normal behavior', () => {
    const runTeam5v5 = (seed: number) => {
      const chars0 = ['thietThuong', 'quyenSu', 'daoKhach', 'kiemKhach', 'ninja'];
      const chars1 = ['cungThu', 'daoKhach', 'thietThuong', 'ninja', 'kiemKhach'];
      const fighters: FighterInit[] = [
        ...chars0.map((c, i) => ({ id: i, teamId: 0 as const, characterId: c })),
        ...chars1.map((c, i) => ({ id: i + 5, teamId: 1 as const, characterId: c })),
      ];
      const w = createWorld({
        seed: 4242,
        config: { countdownTicks: 0, roundEndWaitTicks: 5, rounds: 3 },
        fighters: fighters as [FighterInit, FighterInit, ...FighterInit[]],
      });
      const ctrls = fighters.map((f) => createAiController('hard', seed + f.id! * 97, f.id!));
      const cmdLog: Command[][] = [];
      for (let t = 0; t < 300 && w.phase !== 'matchEnd'; t += 1) {
        const tickCmds = ctrls.flatMap((c) => c.nextCommands(w));
        cmdLog.push(tickCmds);
        const ev = step(w, tickCmds);
        for (const c of ctrls) c.observeEvents?.(ev);
      }
      return { snap: snapshot(w), cmdLog };
    };

    const runA = runTeam5v5(700);
    const runB = runTeam5v5(700);
    const runC = runTeam5v5(701);
    expect(runA.cmdLog).toEqual(runB.cmdLog);
    expect(runA.snap).toBe(runB.snap);
    expect(runA.cmdLog).not.toEqual(runC.cmdLog);

    // Easy & Normal config values untouched
    expect(AI_DIFFICULTY_CONFIG.easy.canKep).toBe(false);
    expect(AI_DIFFICULTY_CONFIG.normal.targetKepCountRange).toEqual([2, 3]);
    expect(getCharacter('quyenSu').attackRange).toBe(1.3);
  });

  it('never leaks hidden proc rolls, cast variants, kepBank, or sim RNG state to Hard AI observation', () => {
    const fighters: [FighterInit, FighterInit] = [
      { id: 0, teamId: 0, x: -0.5, z: 0, characterId: 'quyenSu' },
      { id: 1, teamId: 1, x: 0.5, z: 0, characterId: 'ninja' },
    ];
    const wA = createWorld({ seed: 7, config: { countdownTicks: 0 }, fighters });
    const wB = createWorld({ seed: 7, config: { countdownTicks: 0 }, fighters });

    // Start an opponent cast in both worlds, then mutate hidden procs/variants/rng/cooldowns only in wB
    step(wA, [{ actor: 1, type: 'skill', skillId: 'nhatKich' }]);
    step(wB, [{ actor: 1, type: 'skill', skillId: 'nhatKich' }]);
    expect(wA.fighters[1].cast).not.toBeNull();
    wB.rngState = 123456789;
    wB.nextHitId = 888;
    wB.fighters[1].cast!.procs = ['amAnhSatKich', 'noKich', 'ninjaBaoKich'];
    wB.fighters[1].cast!.variant = 3;
    wB.fighters[1].kepBank = { targetId: 0, count: 4, lastKepTick: 0 };
    wB.fighters[1].queuedSkillId = 'baoDoc';
    wB.fighters[1].cooldowns.baoDoc = 500;
    wB.fighters[1].hpPotionCd = 9;

    expect(extractAiObservation(wA, 0)).toEqual(extractAiObservation(wB, 0));

    const aiA = createAiController('hard', 51, 0);
    const aiB = createAiController('hard', 51, 0);
    // Compare ticks 0..7 (during opponent cast startup, before commit tick where procs take effect on self.hp)
    for (let t = 0; t < 8; t += 1) {
      expect(aiA.nextCommands(wA)).toEqual(aiB.nextCommands(wB));
      step(wA, []);
      step(wB, []);
    }
  });

  it('Thiết Thương team engagement favors positions clustering enemies inside 6m Ngũ Tinh splash and 5v5 Hard AI runs fast', () => {
    // Cluster of 2 extra enemies on +X side (x=5.0..5.2) of target (0,0), self initially on -X side (-2.0, 0)
    const pt = findBestClusterEngagementPoint({
      self: { id: 0, x: -2.0, z: 0 },
      target: { id: 1, x: 0, z: 0, facing: 0 },
      enemies: [
        { id: 1, teamId: 1, x: 0, z: 0, hp: 1000, maxHp: 1000, state: 'idle', characterId: 'thietThuong' },
        { id: 2, teamId: 1, x: 5.0, z: 0.5, hp: 1000, maxHp: 1000, state: 'idle', characterId: 'quyenSu' },
        { id: 3, teamId: 1, x: 5.2, z: -0.6, hp: 1000, maxHp: 1000, state: 'idle', characterId: 'daoKhach' },
      ],
      allies: [],
      desiredRadius: 2.0,
      splashRadius: 6.0,
      arenaHalfSize: 19.5,
      obstacles: [],
    });
    // Should wrap toward +X side (pt.x > 0) so both (5.0, 0.5) and (5.2, -0.6) fall inside 6m splash
    expect(pt.x).toBeGreaterThan(0);
    expect(Math.hypot(5.0 - pt.x, 0.5 - pt.z)).toBeLessThanOrEqual(6.0);
    expect(Math.hypot(5.2 - pt.x, -0.6 - pt.z)).toBeLessThanOrEqual(6.0);

    // 5v5 600-tick performance sanity check (10 Hard AIs)
    const chars = ['thietThuong', 'quyenSu', 'daoKhach', 'kiemKhach', 'cungThu'];
    const fighters: FighterInit[] = [
      ...chars.map((c, i) => ({ id: i, teamId: 0 as const, characterId: c })),
      ...chars.map((c, i) => ({ id: i + 5, teamId: 1 as const, characterId: c })),
    ];
    const w = createWorld({
      seed: 99,
      config: { countdownTicks: 0 },
      fighters: fighters as [FighterInit, FighterInit, ...FighterInit[]],
    });
    const ctrls = fighters.map((f) => createAiController('hard', 1000 + f.id! * 17, f.id!));
    const startMs = performance.now();
    for (let t = 0; t < 600 && w.phase === 'fighting'; t += 1) {
      const cmds = ctrls.flatMap((c) => c.nextCommands(w));
      const ev = step(w, cmds);
      for (const c of ctrls) c.observeEvents?.(ev);
    }
    const elapsedMs = performance.now() - startMs;
    expect(elapsedMs).toBeLessThan(1500);
  });
});
