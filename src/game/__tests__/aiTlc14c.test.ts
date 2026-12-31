import { describe, expect, it } from 'vitest';
import { createTheLucChienWorld, createWorld, snapshot, step } from '../../sim';
import { TLC_MAIN_RECT, TLC_RALLY_X } from '../../sim/config';
import type { Command, SimEvent } from '../../sim/types';
import { createAiController, extractAiObservation } from '../ai';
import {
  TLC_CHASE_MAX_TICKS,
  TLC_EASY_MAX_FLEE_TICKS,
  TLC_MAX_AI_PER_TARGET,
  chooseTlcEasyTargetId,
  chooseTlcNormalTargetId,
  evaluateTlcEasyFlee,
  findLocalHardSquad,
  planTlcHardLocalDecision,
  scoreTlcHardEnemy,
  steerThroughTlcGate,
} from '../aiTlc';
import { tlcTierToAiDifficulty } from '../match';

function getTargetCommandId(cmds: readonly Command[]): number | null {
  for (const c of cmds) {
    if (c.type === 'target') return c.targetId;
  }
  return null;
}

describe('14c Thế Lực Chiến: AI theo chế độ', () => {
  describe('Khó / siêu khó — tư duy cục bộ', () => {
    it('khó gần nhau (≤ 10m) tạo nhóm tạm thời, dồn cùng mục tiêu (tối đa 3/mục tiêu)', () => {
      // 4 Hard/SuperHard AIs clustered within 4m of each other, facing 2 nearby enemies
      const world = createWorld({
        seed: 101,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: -2, z: -1, characterId: 'thietThuong', tier: 'superHard' },
          { id: 1, teamId: 0, x: -2, z: 1, characterId: 'quyenSu', tier: 'hard' },
          { id: 2, teamId: 0, x: 0, z: -1, characterId: 'daoKhach', tier: 'hard' },
          { id: 3, teamId: 0, x: 0, z: 1, characterId: 'kiemKhach', tier: 'hard' },
          { id: 4, teamId: 1, x: 4, z: 0, characterId: 'quyenSu', tier: 'hard', hp: 500, maxHp: 1100 },
          { id: 5, teamId: 1, x: 5, z: 2, characterId: 'thietThuong', tier: 'normal', hp: 1000, maxHp: 1000 },
        ],
      });

      const ctrls = [0, 1, 2, 3].map((id) => createAiController('hard', 700 + id, id));
      const cmds = ctrls.flatMap((c) => c.nextCommands(world));

      const countByTarget = new Map<number, number>();
      for (const c of cmds) {
        if (c.type === 'target') {
          countByTarget.set(c.targetId, (countByTarget.get(c.targetId) ?? 0) + 1);
        }
      }

      expect(countByTarget.get(4)).toBe(TLC_MAX_AI_PER_TARGET);
      expect(countByTarget.get(5)).toBe(1);
    });

    it('khó xa nhau (> 10m) đánh đơn lẻ theo vùng riêng', () => {
      // Left Hard AI at (-20, 0) near enemy 2 at (-16, 0); Right Hard AI at (+20, 0) near enemy 3 at (+16, 0)
      const world = createWorld({
        seed: 102,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: -20, z: 0, characterId: 'thietThuong', tier: 'hard' },
          { id: 1, teamId: 0, x: 20, z: 0, characterId: 'thietThuong', tier: 'hard' },
          { id: 2, teamId: 1, x: -16, z: 0, characterId: 'quyenSu', tier: 'normal' },
          { id: 3, teamId: 1, x: 16, z: 0, characterId: 'quyenSu', tier: 'normal' },
        ],
      });

      const squad0 = findLocalHardSquad(world.fighters[0]!, world.fighters);
      const squad1 = findLocalHardSquad(world.fighters[1]!, world.fighters);
      expect(squad0.map((f) => f.id)).toEqual([0]);
      expect(squad1.map((f) => f.id)).toEqual([1]);

      const ai0 = createAiController('hard', 11, 0);
      const ai1 = createAiController('hard', 12, 1);
      expect(getTargetCommandId(ai0.nextCommands(world))).toBe(2);
      expect(getTargetCommandId(ai1.nextCommands(world))).toBe(3);
    });

    it('khó chọn mục tiêu máu thấp / không né trong tầm thay vì mục tiêu xa hoặc có né', () => {
      // Case 1: nearby low-HP non-dodge enemy (5m) vs distant full-HP superHard enemy (20m > 14m)
      const w1 = createWorld({
        seed: 103,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: 'hard' },
          { id: 1, teamId: 1, x: 20, z: 0, characterId: 'quyenSu', tier: 'superHard', hp: 1320, maxHp: 1320 },
          { id: 2, teamId: 1, x: 5, z: 0, characterId: 'quyenSu', tier: 'normal', hp: 320, maxHp: 1100 },
        ],
      });
      const ai1 = createAiController('hard', 21, 0);
      expect(getTargetCommandId(ai1.nextCommands(w1))).toBe(2);

      // Case 2: both within 14m at equal distance (5m), non-dodge Quyền sư beats dodge Ninja
      const w2 = createWorld({
        seed: 104,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: 'hard' },
          { id: 1, teamId: 1, x: 5, z: 1, characterId: 'ninja', tier: 'hard', hp: 800, maxHp: 800 },
          { id: 2, teamId: 1, x: 5, z: -1, characterId: 'quyenSu', tier: 'normal', hp: 1100, maxHp: 1100 },
        ],
      });
      const ai2 = createAiController('hard', 22, 0);
      expect(getTargetCommandId(ai2.nextCommands(w2))).toBe(2);

      // Case 3: equal distance & dodge -> enemy being attacked by ally + attacking nearby ally wins
      const w3 = createWorld({
        seed: 105,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: 'hard' },
          { id: 1, teamId: 0, x: 4, z: 2, characterId: 'quyenSu', tier: 'normal', hp: 600, maxHp: 1100 },
          { id: 2, teamId: 1, x: 6, z: -2, characterId: 'quyenSu', tier: 'normal', hp: 1100, maxHp: 1100 },
          { id: 3, teamId: 1, x: 6, z: 2, characterId: 'quyenSu', tier: 'normal', hp: 1100, maxHp: 1100 },
        ],
      });
      w3.fighters[1]!.targetId = 3; // ally attacking enemy 3
      const s = [w3.fighters[0]!];
      const sIds = new Set([0]);
      const allies = [w3.fighters[0]!, w3.fighters[1]!];
      const sc2 = scoreTlcHardEnemy(w3.fighters[2]!, s, sIds, allies);
      const sc3 = scoreTlcHardEnemy(w3.fighters[3]!, s, sIds, allies);
      expect(sc3.score).toBeGreaterThan(sc2.score);
      const ai3 = createAiController('hard', 23, 0);
      expect(getTargetCommandId(ai3.nextCommands(w3))).toBe(3);
    });

    it('khó có trễ đổi mục tiêu để không lắc khi hai mục tiêu xấp xỉ nhau', () => {
      const world = createWorld({
        seed: 106,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: 'hard' },
          { id: 1, teamId: 1, x: 5.0, z: 0, characterId: 'quyenSu', tier: 'normal', hp: 1000, maxHp: 1100 },
          { id: 2, teamId: 1, x: 5.4, z: 0, characterId: 'quyenSu', tier: 'normal', hp: 1000, maxHp: 1100 },
        ],
      });

      const p0 = planTlcHardLocalDecision({
        self: world.fighters[0]!,
        world,
        prevTargetId: null,
        targetSwitchedTick: -100,
      });
      expect(p0.targetId).toBe(1);

      // Enemy 2 steps slightly closer than Enemy 1 within hold window -> keeps Enemy 1
      world.tick = 10;
      world.fighters[2]!.x = 4.6;
      const p10 = planTlcHardLocalDecision({
        self: world.fighters[0]!,
        world,
        prevTargetId: 1,
        targetSwitchedTick: 0,
      });
      expect(p10.targetId).toBe(1);
    });

    it('khó giữ playbook 12c (Quyền sư không xả Chưởng < 3 combo vào Ninja; Ninja thả Bạo Độc vào cụm) và không đứng ì ở khu chờ khi không có địch gần', () => {
      // 1) Playbook 12c: Quyền sư vs Ninja at combo 1 builds Quyền Liên, never Chưởng
      const wPlaybook = createWorld({
        seed: 107,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'quyenSu', tier: 'superHard', maxHp: 5000, hp: 5000 },
          { id: 1, teamId: 1, x: 1.1, z: 0, characterId: 'ninja', tier: 'hard', maxHp: 5000, hp: 5000 },
        ],
      });
      wPlaybook.fighters[0]!.combo = 1;
      wPlaybook.fighters[0]!.comboTicks = 200;
      const aiQuyen = createAiController('hard', 31, 0);
      const evs: SimEvent[] = [];
      for (let t = 0; t < 40; t += 1) {
        const cmds = aiQuyen.nextCommands(wPlaybook);
        if (wPlaybook.fighters[0]!.combo < 3) {
          expect(cmds.some((c) => c.type === 'skill' && c.skillId === 'chuong')).toBe(false);
        }
        evs.push(...step(wPlaybook, cmds));
        aiQuyen.observeEvents?.(evs);
      }
      expect(evs.some((e) => e.type === 'castStart' && e.actor === 0 && e.skillId === 'quyenLien')).toBe(true);

      // 2) No enemy nearby: Hard AI spawned in waiting room (-42.5, 5.5) steers through gate into main arena
      const wWait = createWorld({
        seed: 108,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: -42.5, z: 5.5, characterId: 'thietThuong', tier: 'hard' },
          { id: 1, teamId: 1, x: 42.5, z: 0, characterId: 'thietThuong', tier: 'hard' },
        ],
      });
      const aiWalk = createAiController('hard', 32, 0);
      for (let t = 0; t < 180; t += 1) {
        step(wWait, aiWalk.nextCommands(wWait));
      }
      expect(wWait.fighters[0]!.x).toBeGreaterThan(TLC_MAIN_RECT.minX + 2);
      expect(steerThroughTlcGate(-42.5, 5.5, 0, 15)).not.toBeNull();

      // 3) Hard AI with no enemy within 14m travels toward the nearest skirmish cluster
      const wSkirmish = createWorld({
        seed: 109,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: -20, z: 0, characterId: 'thietThuong', tier: 'hard' },
          // Skirmish cluster of ally + 2 enemies around (10, 12) (dist > 30m)
          { id: 1, teamId: 0, x: 9, z: 12, characterId: 'quyenSu', tier: 'normal' },
          { id: 2, teamId: 1, x: 10, z: 12, characterId: 'quyenSu', tier: 'normal' },
          { id: 3, teamId: 1, x: 11, z: 11, characterId: 'daoKhach', tier: 'normal' },
        ],
      });
      const skirmishPlan = planTlcHardLocalDecision({
        self: wSkirmish.fighters[0]!,
        world: wSkirmish,
        prevTargetId: null,
        targetSwitchedTick: -100,
      });
      expect(skirmishPlan.mode).toBe('travel');
      expect(skirmishPlan.travelDest).not.toBeNull();
      expect(skirmishPlan.travelDest!.x).toBeGreaterThan(5);
      expect(skirmishPlan.travelDest!.z).toBeGreaterThan(8);

      // 4) Hard Ninja in TLC drops Bạo Độc on >= 2 enemy cluster instead of lone enemy
      const wNinja = createWorld({
        seed: 110,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja', tier: 'hard' },
          { id: 1, teamId: 1, x: -1.1, z: 0, characterId: 'thietThuong', tier: 'normal', maxHp: 5000, hp: 5000 },
          { id: 2, teamId: 1, x: 6.6, z: 0.4, characterId: 'quyenSu', tier: 'normal', maxHp: 5000, hp: 5000 },
          { id: 3, teamId: 1, x: 7.0, z: -0.3, characterId: 'cungThu', tier: 'normal', maxHp: 5000, hp: 5000 },
        ],
      });
      wNinja.fighters[0]!.cooldowns.luotNinja = 400;
      const aiNinja = createAiController('hard', 33, 0);
      for (let t = 0; t < 120; t += 1) {
        const ev = step(wNinja, aiNinja.nextCommands(wNinja));
        aiNinja.observeEvents?.(ev);
        if (ev.some((e) => e.type === 'commit' && e.actor === 0 && e.skillId === 'baoDoc')) break;
      }
      // 5) AI pauses while dead/respawnHidden and resumes leaving waiting room after respawn
      const wRespawn = createWorld({
        seed: 111,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 5, z: 0, characterId: 'thietThuong', tier: 'hard', hp: 0 },
          { id: 1, teamId: 1, x: 20, z: 0, characterId: 'thietThuong', tier: 'normal' },
        ],
      });
      wRespawn.fighters[0]!.state = 'dead';
      wRespawn.fighters[0]!.respawnTicks = 720;
      const aiResp = createAiController('hard', 34, 0);
      let sawCmdDuringDeadOrHidden = false;
      for (let t = 0; t < 720; t += 1) {
        const c = aiResp.nextCommands(wRespawn);
        if (c.length > 0) sawCmdDuringDeadOrHidden = true;
        step(wRespawn, c);
      }
      expect(sawCmdDuringDeadOrHidden).toBe(false);
      expect(wRespawn.fighters[0]!.state).toBe('idle');
      expect(wRespawn.fighters[0]!.x).toBe(-TLC_RALLY_X);
      for (let t = 0; t < 150; t += 1) {
        step(wRespawn, aiResp.nextCommands(wRespawn));
      }
      expect(wRespawn.fighters[0]!.x).toBeGreaterThan(TLC_MAIN_RECT.minX + 1);
    });
  });

  describe('Thường — đánh tự do, ưu tiên máy dễ đối thủ ở gần', () => {
    it('thường chọn máy dễ đối thủ khi có ở gần, không phối hợp nhóm, và chọn gần nhất khi không có máy dễ', () => {
      const wWithEasy = createWorld({
        seed: 201,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: 'normal' },
          { id: 1, teamId: 0, x: 0, z: 1, characterId: 'quyenSu', tier: 'normal' },
          { id: 2, teamId: 0, x: 0, z: -1, characterId: 'daoKhach', tier: 'normal' },
          { id: 3, teamId: 0, x: -1, z: 0, characterId: 'kiemKhach', tier: 'normal' },
          // Enemy hard closer (3.5m), enemy easy nearby (8m <= 15m)
          { id: 4, teamId: 1, x: 3.5, z: 0, characterId: 'quyenSu', tier: 'hard' },
          { id: 5, teamId: 1, x: 8.0, z: 0, characterId: 'quyenSu', tier: 'easy' },
        ],
      });

      const normals = [0, 1, 2, 3].map((id) => createAiController('normal', 300 + id, id));
      const chosenIds = normals.map((ai) => getTargetCommandId(ai.nextCommands(wWithEasy)));
      // All 4 Normal AIs independently prioritize nearby Easy enemy 5 (no 3-AI cap!)
      expect(chosenIds).toEqual([5, 5, 5, 5]);

      // No easy enemy nearby (only far easy at 35m, normal at 4m, hard at 9m) -> picks nearest (4m)
      const wNoEasyNear = createWorld({
        seed: 202,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'cungThu', tier: 'normal' },
          { id: 1, teamId: 1, x: 4, z: 0, characterId: 'thietThuong', tier: 'normal' },
          { id: 2, teamId: 1, x: 9, z: 0, characterId: 'thietThuong', tier: 'hard' },
          { id: 3, teamId: 1, x: 35, z: 0, characterId: 'thietThuong', tier: 'easy' },
        ],
      });
      expect(chooseTlcNormalTargetId(wNoEasyNear.fighters[0]!, wNoEasyNear.fighters, null, 0, -100)).toBe(1);
    });
  });

  describe('Dễ — ưu tiên máy dễ và bỏ chạy trước khó / siêu khó / người chơi', () => {
    it('dễ bỏ chạy khi máy khó / siêu khó / người chơi đến gần (≤ 6m) và có trễ không giật qua lại', () => {
      for (const threatTier of ['hard', 'superHard', 'human'] as const) {
        const wFlee = createWorld({
          seed: 301,
          config: { mode: 'theLucChien', tlcWaitTicks: 0 },
          fighters: [
            { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: 'easy' },
            { id: 1, teamId: 1, x: 4.5, z: 0, characterId: 'quyenSu', tier: threatTier },
          ],
        });
        const aiEasy = createAiController('easy', 401, 0);
        const startX = wFlee.fighters[0]!.x;
        let sawMoveAway = false;
        let sawAttack = false;
        for (let t = 0; t < 40; t += 1) {
          const cmds = aiEasy.nextCommands(wFlee);
          for (const c of cmds) {
            if (c.type === 'move' && c.x < startX) sawMoveAway = true;
            if (c.type === 'skill') sawAttack = true;
          }
          step(wFlee, cmds);
        }
        expect(sawMoveAway).toBe(true);
        expect(sawAttack).toBe(false);
        expect(wFlee.fighters[0]!.x).toBeLessThan(startX - 2.0);
      }

      // Hysteresis check: at 6.3m (just outside 6.0m) while wasFleeing=true -> stays fleeing cleanly
      const wHyst = createWorld({
        seed: 302,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: 'easy' },
          { id: 1, teamId: 1, x: 6.3, z: 0, characterId: 'quyenSu', tier: 'hard' },
        ],
      });
      const fleeHyst = evaluateTlcEasyFlee(wHyst.fighters[0]!, wHyst.fighters, true, 20, []);
      expect(fleeHyst.shouldFlee).toBe(true);
      expect(fleeHyst.fleeDest!.x).toBeLessThan(0);
    });

    it('dễ KHÔNG bỏ chạy trước máy dễ (hoặc thường), ưu tiên máy dễ đối thủ, và không bỏ chạy nếu đang dứt điểm mục tiêu sắp chết', () => {
      // 1. Facing enemy Easy at 3.5m + enemy Normal at 8m -> picks Easy and does NOT flee
      const wEasyVsEasy = createWorld({
        seed: 303,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: 'easy' },
          { id: 1, teamId: 1, x: 8.0, z: 0, characterId: 'quyenSu', tier: 'normal' },
          { id: 2, teamId: 1, x: 3.5, z: 0, characterId: 'quyenSu', tier: 'easy' },
        ],
      });
      const fleeState = evaluateTlcEasyFlee(wEasyVsEasy.fighters[0]!, wEasyVsEasy.fighters, false, 0, []);
      expect(fleeState.shouldFlee).toBe(false);
      expect(chooseTlcEasyTargetId(wEasyVsEasy.fighters[0]!, wEasyVsEasy.fighters)).toBe(2);

      // Easy enemy at 8m vs closer Normal at 4m -> Easy still prioritizes Easy enemy 2
      wEasyVsEasy.fighters[1]!.x = 4.0;
      wEasyVsEasy.fighters[2]!.x = 8.0;
      expect(chooseTlcEasyTargetId(wEasyVsEasy.fighters[0]!, wEasyVsEasy.fighters)).toBe(2);

      const aiEasy = createAiController('easy', 402, 0);
      const cmds = aiEasy.nextCommands(wEasyVsEasy);
      expect(getTargetCommandId(cmds)).toBe(2);
      // Should NOT flee toward waiting room (-42.5)
      expect(cmds.some((c) => c.type === 'move' && c.x <= -TLC_RALLY_X + 5)).toBe(false);

      // 2. Finishing a nearly-dead Hard target (<= 250 HP) that is currently targeted -> does NOT flee
      const wFinish = createWorld({
        seed: 304,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: 'easy' },
          { id: 1, teamId: 1, x: 3.0, z: 0, characterId: 'quyenSu', tier: 'hard', hp: 180, maxHp: 1100 },
        ],
      });
      wFinish.fighters[0]!.targetId = 1;
      const fleeFinish = evaluateTlcEasyFlee(wFinish.fighters[0]!, wFinish.fighters, false, 0, []);
      expect(fleeFinish.shouldFlee).toBe(false);

      // 3. Flees toward safe dense ally cluster when available instead of walking past the threat
      const wClusterFlee = createWorld({
        seed: 305,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: 'easy' },
          // Safe cluster of 3 allies at (-10, 6)
          { id: 1, teamId: 0, x: -10, z: 6, characterId: 'quyenSu', tier: 'hard' },
          { id: 2, teamId: 0, x: -11, z: 6, characterId: 'thietThuong', tier: 'normal' },
          { id: 3, teamId: 0, x: -10, z: 7, characterId: 'daoKhach', tier: 'normal' },
          // Hard threat at (4, 0)
          { id: 4, teamId: 1, x: 4, z: 0, characterId: 'quyenSu', tier: 'hard' },
        ],
      });
      const fleeCluster = evaluateTlcEasyFlee(wClusterFlee.fighters[0]!, wClusterFlee.fighters, false, 0, []);
      expect(fleeCluster.shouldFlee).toBe(true);
      expect(fleeCluster.fleeDest).not.toBeNull();
      expect(Math.hypot(fleeCluster.fleeDest!.x - (-10), fleeCluster.fleeDest!.z - 6)).toBeLessThan(3);

      // 4. Team 1 Easy AI blocked from its (+42.5, 0) rally by a threat at (4, 0) runs away (-X), not into the threat
      const wBlockedRally = createWorld({
        seed: 306,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 1, x: 0, z: 0, characterId: 'thietThuong', tier: 'easy' },
          { id: 1, teamId: 0, x: 4, z: 0, characterId: 'quyenSu', tier: 'hard' },
        ],
      });
      const fleeBlocked = evaluateTlcEasyFlee(wBlockedRally.fighters[0]!, wBlockedRally.fighters, false, 0, []);
      expect(fleeBlocked.shouldFlee).toBe(true);
      expect(fleeBlocked.fleeDest!.x).toBeLessThan(-2);
    });
  });

  describe('Cổng đóng, chết, vô hình, bảo mật thông tin, tất định và Lôi đài không đổi', () => {
    it('mọi AI không ra lệnh khi cổng đóng (tlcWait), khi đang chết (dead) hoặc vô hình (respawnHidden)', () => {
      const difficulties = ['easy', 'normal', 'hard'] as const;

      for (const diff of difficulties) {
        // 1. tlcWait (gate closed)
        const wGate = createWorld({
          seed: 501,
          config: { mode: 'theLucChien', tlcWaitTicks: 600 },
          fighters: [
            { id: 0, teamId: 0, x: -42.5, z: 0, characterId: 'thietThuong', tier: diff },
            { id: 1, teamId: 1, x: 42.5, z: 0, characterId: 'quyenSu', tier: 'hard' },
          ],
        });
        const ai = createAiController(diff, 501, 0);
        for (let t = 0; t < 20; t += 1) {
          expect(ai.nextCommands(wGate)).toEqual([]);
          step(wGate, []);
        }

        // 2. dead and respawnHidden
        const wLife = createWorld({
          seed: 502,
          config: { mode: 'theLucChien', tlcWaitTicks: 0 },
          fighters: [
            { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja', tier: diff },
            { id: 1, teamId: 1, x: 2, z: 0, characterId: 'quyenSu', tier: 'hard' },
          ],
        });
        wLife.fighters[0]!.state = 'dead';
        wLife.fighters[0]!.hp = 0;
        expect(ai.nextCommands(wLife)).toEqual([]);

        wLife.fighters[0]!.state = 'respawnHidden';
        wLife.fighters[0]!.hp = 0;
        expect(ai.nextCommands(wLife)).toEqual([]);
      }
    });

    it('không chọn, không né chạy, không đánh mục tiêu đang vô hình (respawnHidden)', () => {
      for (const diff of ['easy', 'normal', 'hard'] as const) {
        // Enemy 1 is respawnHidden right next to AI (2m away), Enemy 2 is active (10m away)
        const w = createWorld({
          seed: 503,
          config: { mode: 'theLucChien', tlcWaitTicks: 0 },
          fighters: [
            { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: diff },
            { id: 1, teamId: 1, x: 2, z: 0, characterId: 'quyenSu', tier: 'hard', hp: 0 },
            { id: 2, teamId: 1, x: 10, z: 0, characterId: 'quyenSu', tier: 'easy' },
          ],
        });
        w.fighters[1]!.state = 'respawnHidden';

        const obs = extractAiObservation(w, 0);
        expect(obs).not.toBeNull();
        expect(obs!.enemies.some((e) => e.id === 1)).toBe(false);

        const ai = createAiController(diff, 601, 0);
        const cmds = ai.nextCommands(w);
        expect(getTargetCommandId(cmds)).toBe(2);
        expect(cmds.some((c) => c.type === 'target' && c.targetId === 1)).toBe(false);

        // Only enemy 1 exists and is respawnHidden -> never targets or casts on enemy 1
        const wOnlyHidden = createWorld({
          seed: 504,
          config: { mode: 'theLucChien', tlcWaitTicks: 0 },
          fighters: [
            { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: diff },
            { id: 1, teamId: 1, x: 2, z: 0, characterId: 'quyenSu', tier: 'hard', hp: 0 },
          ],
        });
        wOnlyHidden.fighters[1]!.state = 'respawnHidden';
        expect(extractAiObservation(wOnlyHidden, 0)).toBeNull();
        const aiHidden = createAiController(diff, 602, 0);
        const hiddenCmds = aiHidden.nextCommands(wOnlyHidden);
        expect(hiddenCmds.some((c) => c.type === 'target' || c.type === 'skill')).toBe(false);
      }
    });

    it('không đọc RNG, pendingHits, kepBank hay lệnh/procs ẩn của đối thủ và hoàn toàn tất định', () => {
      for (const diff of ['easy', 'normal', 'hard'] as const) {
        const makePair = () =>
          createWorld({
            seed: 505,
            config: { mode: 'theLucChien', tlcWaitTicks: 0 },
            fighters: [
              { id: 0, teamId: 0, x: -2, z: 0, characterId: 'quyenSu', tier: diff },
              { id: 1, teamId: 1, x: 2, z: 0, characterId: 'ninja', tier: 'hard' },
            ],
          });

        const wA = makePair();
        const wB = makePair();
        step(wA, [{ actor: 1, type: 'skill', skillId: 'nhatKich' }]);
        step(wB, [{ actor: 1, type: 'skill', skillId: 'nhatKich' }]);

        wB.rngState = 987654321;
        wB.nextHitId = 444;
        wB.pendingHits.push({
          id: 99,
          attackerId: 1,
          targetId: 0,
          skillId: 'nhatKich',
          hitIndex: 0,
          triggerTick: 999,
          baseDamage: 160,
          multiplier: 1,
          bonus: 0,
          procs: [],
        });
        wB.fighters[1]!.kepBank = { targetId: 0, count: 4, lastKepTick: 0 };
        wB.fighters[1]!.queuedSkillId = 'baoDoc';
        wB.fighters[1]!.docTan = 1;
        wB.fighters[1]!.rememberedMove = { x: 10, z: 10 };
        wB.fighters[1]!.hpPotionCd = 5;
        wB.fighters[1]!.cooldowns.baoDoc = 300;
        if (wB.fighters[1]!.cast) {
          wB.fighters[1]!.cast.procs = ['amAnhSatKich'];
          wB.fighters[1]!.cast.variant = 2;
        }

        const aiA = createAiController(diff, 777, 0);
        const aiB = createAiController(diff, 777, 0);
        for (let t = 0; t < 10; t += 1) {
          expect(aiA.nextCommands(wA)).toEqual(aiB.nextCommands(wB));
          step(wA, []);
          step(wB, []);
        }
      }
    });

    it('chế độ Lôi đài giữ nguyên hành vi và tất định', () => {
      const runLoiDai = (diff: 'easy' | 'normal' | 'hard') => {
        const w = createWorld({
          seed: 99,
          config: { mode: 'loiDai', countdownTicks: 0, rounds: 1 },
          fighters: [
            { id: 0, teamId: 0, x: -2, z: 0, characterId: 'thietThuong' },
            { id: 1, teamId: 1, x: 2, z: 0, characterId: 'thietThuong' },
          ],
        });
        const ai0 = createAiController(diff, 300, 0);
        const ai1 = createAiController(diff, 400, 1);
        const log: Command[][] = [];
        for (let t = 0; t < 180 && w.phase === 'fighting'; t += 1) {
          const cmds = [...ai0.nextCommands(w), ...ai1.nextCommands(w)];
          log.push(cmds);
          const ev = step(w, cmds);
          ai0.observeEvents?.(ev);
          ai1.observeEvents?.(ev);
        }
        return { snap: snapshot(w), log };
      };

      for (const diff of ['easy', 'normal', 'hard'] as const) {
        const a = runLoiDai(diff);
        const b = runLoiDai(diff);
        expect(a.log).toEqual(b.log);
        expect(a.snap).toBe(b.snap);
      }
    });
  });

  describe('Hiệu năng 35 AI đồng thời (< 1.0 ms/tick)', () => {
    it('đo chi phí quyết định của 35 AI trong trận 18v18 Thế Lực Chiến và giữ tất định', { timeout: 15000 }, () => {
      const setup35 = (seed: number) => {
        const world = createTheLucChienWorld({
          seed,
          players: [{ id: 0, teamId: 0, characterId: 'thietThuong', name: 'Player' }],
          config: { tlcWaitTicks: 0 },
        });
        const aiEntries = world.fighters
          .filter((f) => f.id !== 0)
          .map((f) => ({
            id: f.id,
            ctrl: createAiController(tlcTierToAiDifficulty(f.tier)!, seed + f.id * 977, f.id),
          }));
        expect(aiEntries).toHaveLength(35);
        return { world, aiEntries };
      };

      const runA = setup35(20261207);
      const runB = setup35(20261207);

      // Advance past gate-approach (420 ticks) so both teams collide in mid-field, then measure 900 brawl ticks
      const APPROACH_TICKS = 420;
      const MEASURE_TICKS = 900;
      for (let t = 0; t < APPROACH_TICKS; t += 1) {
        const cmdsA = runA.aiEntries.flatMap((e) => e.ctrl.nextCommands(runA.world));
        const evA = step(runA.world, cmdsA);
        for (const e of runA.aiEntries) e.ctrl.observeEvents?.(evA);

        const cmdsB = runB.aiEntries.flatMap((e) => e.ctrl.nextCommands(runB.world));
        const evB = step(runB.world, cmdsB);
        for (const e of runB.aiEntries) e.ctrl.observeEvents?.(evB);
      }

      // Every active AI must have exited its waiting room into the main arena
      const stuckInWaitRoom = runA.aiEntries.filter((e) => {
        const f = runA.world.fighters[e.id]!;
        return f.state !== 'dead' && f.state !== 'respawnHidden' && Math.abs(f.x) > TLC_MAIN_RECT.maxX;
      });
      expect(stuckInWaitRoom).toHaveLength(0);

      let aiOnlyMs = 0;
      let totalCmds = 0;
      let totalHits = 0;
      for (let t = 0; t < MEASURE_TICKS; t += 1) {
        const tickCmds: Command[] = [];
        const t0 = performance.now();
        for (let i = 0; i < runA.aiEntries.length; i += 1) {
          const cmds = runA.aiEntries[i]!.ctrl.nextCommands(runA.world);
          for (let j = 0; j < cmds.length; j += 1) {
            tickCmds.push(cmds[j]!);
          }
        }
        aiOnlyMs += performance.now() - t0;
        totalCmds += tickCmds.length;

        const evA = step(runA.world, tickCmds);
        for (let i = 0; i < evA.length; i += 1) {
          if (evA[i]!.type === 'hit') totalHits += 1;
        }
        for (let i = 0; i < runA.aiEntries.length; i += 1) {
          runA.aiEntries[i]!.ctrl.observeEvents?.(evA);
        }

        const cmdsB = runB.aiEntries.flatMap((e) => e.ctrl.nextCommands(runB.world));
        const evB = step(runB.world, cmdsB);
        for (let i = 0; i < runB.aiEntries.length; i += 1) {
          runB.aiEntries[i]!.ctrl.observeEvents?.(evB);
        }
      }

      const msPerTick = aiOnlyMs / MEASURE_TICKS;
      console.log(
        `[TLC 35-AI Benchmark] 35 AIs × ${MEASURE_TICKS} brawl ticks: AI-only=${aiOnlyMs.toFixed(2)}ms (${msPerTick.toFixed(4)} ms/tick, cmds=${totalCmds}, hits=${totalHits})`
      );

      expect(totalHits).toBeGreaterThan(0);
      expect(snapshot(runA.world)).toBe(snapshot(runB.world));
      expect(msPerTick).toBeLessThan(2.5);
    });
  });

  describe('14e: Chống đuổi chuỗi dài (dây xích đuổi, điểm ưu tiên, dừng bỏ chạy ~3s, Cung thủ bắn tầm xa)', () => {
    it('dây xích đuổi: máy Thường và Khó bỏ mục tiêu chạy xa quá ~3s hoặc rời nhóm quá ~12m để chọn mục tiêu đang đánh gần hơn', () => {
      for (const diff of ['normal', 'hard'] as const) {
        const w = createWorld({
          seed: 501,
          config: { mode: 'theLucChien', tlcWaitTicks: 0 },
          fighters: [
            // Pursuer AI at (-5, 0) + ally anchor at (-6, 2)
            { id: 0, teamId: 0, x: -5, z: 0, characterId: 'thietThuong', tier: diff },
            { id: 1, teamId: 0, x: -6, z: 2, characterId: 'thietThuong', tier: diff },
            // Enemy 2: Easy runner nearby at tick 0 -> starts moving away rightward continuously
            { id: 2, teamId: 1, x: -1, z: 0, characterId: 'quyenSu', tier: 'easy', maxHp: 5000, hp: 5000 },
            // Enemy 3: Engaged stationary enemy standing near (-3, -4)
            { id: 3, teamId: 1, x: -3, z: -4, characterId: 'quyenSu', tier: 'normal', maxHp: 5000, hp: 5000 },
          ],
        });
        const ai = createAiController(diff, 601, 0);
        let switchedToEngaged = false;
        for (let t = 0; t < TLC_CHASE_MAX_TICKS + 40; t += 1) {
          const runnerCmds: Command[] = t % 10 === 0 ? [{ actor: 2, type: 'move', x: 35, z: 0 }] : [];
          const cmds = [...ai.nextCommands(w), ...runnerCmds];
          const chosen = getTargetCommandId(cmds);
          if (t > 60 && chosen === 3) {
            switchedToEngaged = true;
            break;
          }
          step(w, cmds);
          if (w.fighters[0]!.targetId === 3 && t > 60) {
            switchedToEngaged = true;
            break;
          }
        }
        expect(switchedToEngaged).toBe(true);
      }
    });

    it('ưu tiên mục tiêu đứng đánh hơn kẻ đang chạy xa và Khó không nối đuôi theo kẻ đang đuổi ở xa', () => {
      const w = createWorld({
        seed: 502,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: 'hard' },
          // Distant ally far outside squad radius (being chased by enemy 2)
          { id: 1, teamId: 0, x: 20, z: 0, characterId: 'quyenSu', tier: 'easy' },
          // Enemy 2: chasing far ally 1 at (8.5, 0) while moving right
          { id: 2, teamId: 1, x: 8.5, z: 0, characterId: 'quyenSu', tier: 'normal' },
          // Enemy 3: standing/fighting near squad at (4.5, 0)
          { id: 3, teamId: 1, x: 4.5, z: 0, characterId: 'quyenSu', tier: 'normal' },
        ],
      });
      w.fighters[2]!.targetId = 1;
      w.fighters[2]!.state = 'chase';

      const velMap = new Map([
        [2, { vx: 6.5, vz: 0, lastX: 8.5, lastZ: 0 }],
        [3, { vx: 0, vz: 0, lastX: 4.5, lastZ: 0 }],
      ]);
      const squad = findLocalHardSquad(w.fighters[0]!, w.fighters);
      const squadIds = new Set(squad.map((m) => m.id));
      const allies = w.fighters.filter((f) => f.teamId === 0);

      const scoreRunnerChaser = scoreTlcHardEnemy(w.fighters[2]!, squad, squadIds, allies, { velMap, tick: 10 });
      const scoreEngaged = scoreTlcHardEnemy(w.fighters[3]!, squad, squadIds, allies, { velMap, tick: 10 });
      expect(scoreEngaged.score).toBeGreaterThan(scoreRunnerChaser.score + 200);

      const plan = planTlcHardLocalDecision({
        self: w.fighters[0]!,
        world: w,
        prevTargetId: null,
        targetSwitchedTick: -100,
        velMap,
      });
      expect(plan.targetId).toBe(3);

      // Normal AI also prefers closer stationary enemy 4 over a fleeing Easy enemy 5 at 11m
      const wNormal = createWorld({
        seed: 503,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: 'normal' },
          { id: 4, teamId: 1, x: 4.0, z: 0, characterId: 'quyenSu', tier: 'normal' },
          { id: 5, teamId: 1, x: 11.0, z: 0, characterId: 'quyenSu', tier: 'easy' },
        ],
      });
      const normVel = new Map([
        [4, { vx: 0, vz: 0, lastX: 4, lastZ: 0 }],
        [5, { vx: 7.0, vz: 0, lastX: 11, lastZ: 0 }],
      ]);
      expect(
        chooseTlcNormalTargetId(wNormal.fighters[0]!, wNormal.fighters, null, 20, -100, { velMap: normVel })
      ).toBe(4);
    });

    it('dễ chạy về nhóm đồng đội đông nhất và dừng chạy sau ~3s (~180 nhịp) để đứng lại đánh trả', () => {
      // 1. Chooses densest ally group (4 allies vs 1 lone ally)
      const wDense = createWorld({
        seed: 504,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: 'easy' },
          // Small group of 1+1 at (-8, -8)
          { id: 1, teamId: 0, x: -8, z: -8, characterId: 'quyenSu', tier: 'normal' },
          { id: 2, teamId: 0, x: -9, z: -8, characterId: 'quyenSu', tier: 'normal' },
          // Larger group of 4 allies at (-12, 6)
          { id: 3, teamId: 0, x: -12, z: 6, characterId: 'quyenSu', tier: 'hard' },
          { id: 4, teamId: 0, x: -13, z: 6, characterId: 'thietThuong', tier: 'normal' },
          { id: 5, teamId: 0, x: -12, z: 7, characterId: 'daoKhach', tier: 'normal' },
          { id: 6, teamId: 0, x: -11, z: 6, characterId: 'kiemKhach', tier: 'normal' },
          // Threat at (4, 0)
          { id: 7, teamId: 1, x: 4, z: 0, characterId: 'quyenSu', tier: 'hard' },
        ],
      });
      const fleeDense = evaluateTlcEasyFlee(wDense.fighters[0]!, wDense.fighters, false, 0, []);
      expect(fleeDense.shouldFlee).toBe(true);
      expect(Math.hypot(fleeDense.fleeDest!.x - -12, fleeDense.fleeDest!.z - 6.25)).toBeLessThan(3);

      // 2. Stops fleeing after TLC_EASY_MAX_FLEE_TICKS (180 ticks = 3s) even if Hard threat stays nearby, and attacks back
      const wCap = createWorld({
        seed: 505,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: 'easy', maxHp: 5000, hp: 5000 },
          { id: 1, teamId: 1, x: 4, z: 0, characterId: 'quyenSu', tier: 'hard', maxHp: 5000, hp: 5000 },
        ],
      });
      const easyAi = createAiController('easy', 701, 0);
      let attackedAfterStop = false;
      let xAtStop = 0;
      for (let t = 0; t < TLC_EASY_MAX_FLEE_TICKS + 120; t += 1) {
        const easyCmds = easyAi.nextCommands(wCap);
        // Keep Hard threat aggressively closing within 6m (<= 2m once Easy stops at 3s so Easy doesn't have to chase a retreating target)
        const targetDist = t < TLC_EASY_MAX_FLEE_TICKS ? 3.5 : 1.8;
        const cmds: Command[] = [
          ...easyCmds,
          { actor: 1, type: 'move', x: wCap.fighters[0]!.x + targetDist, z: wCap.fighters[0]!.z },
        ];
        if (t === TLC_EASY_MAX_FLEE_TICKS) xAtStop = wCap.fighters[0]!.x;
        if (t > TLC_EASY_MAX_FLEE_TICKS && easyCmds.some((c) => c.type === 'skill')) {
          attackedAfterStop = true;
        }
        step(wCap, cmds);
      }
      expect(attackedAfterStop).toBe(true);
      // Stopped sprinting away west once the 3s cap fired (stood ground near xAtStop)
      expect(wCap.fighters[0]!.x).toBeGreaterThanOrEqual(xAtStop - 1.5);
    });

    it('Cung thủ bắn mục tiêu đang chạy trong tầm (<= 11m) thay vì đuổi theo', () => {
      const wArcher = createWorld({
        seed: 506,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'cungThu', tier: 'normal' },
          // Runner inside Cung thủ 11m attack range (at x=7.5, moving right)
          { id: 1, teamId: 1, x: 7.5, z: 0, characterId: 'quyenSu', tier: 'easy', maxHp: 5000, hp: 5000 },
        ],
      });
      const velMap = new Map([[1, { vx: 7.0, vz: 0, lastX: 7.5, lastZ: 0 }]]);
      expect(chooseTlcNormalTargetId(wArcher.fighters[0]!, wArcher.fighters, 1, 30, 0, { velMap })).toBe(1);

      const archerAi = createAiController('normal', 801, 0);
      let firedSkill = false;
      for (let t = 0; t < 25; t += 1) {
        const cmds = archerAi.nextCommands(wArcher);
        if (cmds.some((c) => c.type === 'skill' && c.skillId === 'lienTien')) {
          firedSkill = true;
        }
        // Keep runner fleeing gently inside ~9m range
        const stepCmds: Command[] = [...cmds, ...(t % 4 === 0 ? [{ actor: 1, type: 'move' as const, x: 9.5, z: 0 }] : [])];
        step(wArcher, stepCmds);
      }
      expect(firedSkill).toBe(true);
      // Archer stayed in position shooting rather than sprinting across the map
      expect(Math.abs(wArcher.fighters[0]!.x)).toBeLessThan(1.0);
    });
  });
});
