import { describe, expect, it } from 'vitest';
import { createWorld, step } from '../../sim';
import type { FighterTier } from '../../sim/types';
import { createAiController } from '../ai';
import {
  TLC_HUNTER_MIN_HOLD_TICKS,
  computeTlcBacklineHunt,
  computeTlcHunterDetour,
  planTlcHardLocalDecision,
} from '../aiTlc';

type Spec = {
  id: number;
  teamId: 0 | 1;
  x: number;
  z: number;
  characterId: string;
  tier: FighterTier;
  hp?: number;
  maxHp?: number;
};

const MOBILE = new Set(['ninja', 'kiemKhach', 'quyenSu', 'thietThuong', 'daoKhach']);

function makeWorld(seed: number, specs: Spec[]) {
  return createWorld({
    seed,
    config: { mode: 'theLucChien', tlcWaitTicks: 0 },
    fighters: specs as never,
  });
}

/** Group A: `n` hard bots (ids 0..n-1) around x=-2; 4 melee B foes around x=+2; B archer at (9, 0). */
function scenario(n: number, archerX = 9, archerTier: FighterTier = 'hard', archerDx = 0): Spec[] {
  const chars = ['thietThuong', 'quyenSu', 'cungThu', 'ninja', 'daoKhach'];
  const specs: Spec[] = [];
  for (let i = 0; i < n; i += 1) {
    specs.push({
      id: i,
      teamId: 0,
      x: -2 - (i % 2) * 0.8,
      z: -2 + i * 1.0,
      characterId: chars[i % chars.length]!,
      tier: i % 2 === 0 ? 'hard' : 'superHard',
    });
  }
  for (let k = 0; k < 4; k += 1) {
    specs.push({
      id: n + k,
      teamId: 1,
      x: 1.5 + (k % 2) * 0.8 + archerDx,
      z: -1.5 + k * 1.2,
      characterId: k % 2 === 0 ? 'quyenSu' : 'kiemKhach',
      tier: 'normal',
    });
  }
  specs.push({ id: n + 4, teamId: 1, x: archerX, z: 0, characterId: 'cungThu', tier: archerTier });
  return specs;
}

function targetsOf(world: ReturnType<typeof makeWorld>, ids: number[]): Array<number | null> {
  return ids.map((id) => world.fighters[id]!.targetId);
}

function runControllers(world: ReturnType<typeof makeWorld>, ids: number[], ticks: number, seed = 900) {
  const ctrls = ids.map((id) => createAiController('hard', seed + id, id));
  for (let t = 0; t < ticks; t += 1) {
    const cmds = ctrls.flatMap((c) => c.nextCommands(world));
    step(world, cmds);
  }
}

describe('16q Thế Lực Chiến: thợ săn pháo vòng ngoài', () => {
  it('nhóm 5 khó: đúng 1-2 bot cơ động nhắm Cung thủ ngoài rìa, phần còn lại vẫn đánh cụm', () => {
    const world = makeWorld(1601, scenario(5));
    const archerId = 9;
    world.fighters[archerId]!.targetId = 0; // archer is shooting an ally
    const hunt = computeTlcBacklineHunt(world.fighters[0]!, world);
    expect(hunt).not.toBeNull();
    expect(hunt!.shooterId).toBe(archerId);
    expect(hunt!.hunterIds.length).toBeGreaterThanOrEqual(1);
    expect(hunt!.hunterIds.length).toBeLessThanOrEqual(2);
    for (const id of hunt!.hunterIds) expect(MOBILE.has(world.fighters[id]!.characterId)).toBe(true);

    runControllers(world, [0, 1, 2, 3, 4], 40);
    const onArcher = [0, 1, 2, 3, 4].filter((id) => world.fighters[id]!.targetId === archerId);
    expect(onArcher.length).toBeGreaterThanOrEqual(1);
    expect(onArcher.length).toBeLessThanOrEqual(2);
    for (const id of onArcher) expect(MOBILE.has(world.fighters[id]!.characterId)).toBe(true);
    for (const id of [0, 1, 2, 3, 4]) {
      if (onArcher.includes(id)) continue;
      const tid = world.fighters[id]!.targetId;
      expect(tid).not.toBeNull();
      expect(tid).not.toBe(archerId);
      expect(tid! >= 5 && tid! <= 8).toBe(true);
    }
  });

  it('nhóm 3 khó: đúng 1 thợ săn', () => {
    const world = makeWorld(1602, scenario(3));
    world.fighters[7]!.targetId = 0;
    const hunt = computeTlcBacklineHunt(world.fighters[0]!, world);
    expect(hunt).not.toBeNull();
    expect(hunt!.hunterIds.length).toBe(1);
    runControllers(world, [0, 1, 2], 40);
    expect([0, 1, 2].filter((id) => world.fighters[id]!.targetId === 7).length).toBe(1);
  });

  it('nhóm 5: mọi thành viên cùng ra một kết quả phân công', () => {
    const world = makeWorld(1603, scenario(5));
    world.fighters[9]!.targetId = 1;
    const res = [0, 1, 2, 3, 4].map((id) => computeTlcBacklineHunt(world.fighters[id]!, world));
    for (const r of res) {
      expect(r).not.toBeNull();
      expect(r!.shooterId).toBe(res[0]!.shooterId);
      expect(r!.hunterIds).toEqual(res[0]!.hunterIds);
    }
    for (const id of [0, 1, 2, 3, 4]) {
      const plan = planTlcHardLocalDecision({ self: world.fighters[id]!, world, prevTargetId: null, targetSwitchedTick: -100 });
      expect(plan.targetId === 9).toBe(res[0]!.hunterIds.includes(id));
    }
  });

  it('Cung thủ đứng trong cụm (<= 5m) thì không tách', () => {
    const world = makeWorld(1604, scenario(5, 3.5));
    world.fighters[9]!.targetId = 0;
    expect(computeTlcBacklineHunt(world.fighters[0]!, world)).toBeNull();
    runControllers(world, [0, 1, 2, 3, 4], 20);
    // nobody was detached: at most the ordinary scoring picks it, but never via hunt
    expect(computeTlcBacklineHunt(world.fighters[0]!, world)).toBeNull();
  });

  it('không có địch tầm xa thì không tách', () => {
    const specs = scenario(5);
    specs[9] = { ...specs[9]!, characterId: 'quyenSu' };
    const world = makeWorld(1605, specs);
    world.fighters[9]!.targetId = 0;
    expect(computeTlcBacklineHunt(world.fighters[0]!, world)).toBeNull();
    runControllers(world, [0, 1, 2, 3, 4], 30);
    for (const id of [0, 1, 2, 3, 4]) expect(world.fighters[id]!.targetId).not.toBe(9);
  });

  it('nhóm 2 người: không tách', () => {
    const world = makeWorld(1606, scenario(2));
    world.fighters[6]!.targetId = 0;
    expect(computeTlcBacklineHunt(world.fighters[0]!, world)).toBeNull();
  });

  it('bot normal/easy không đổi hành vi (không phân công thợ săn)', () => {
    const specs = scenario(5).map((s) => (s.teamId === 0 ? { ...s, tier: 'normal' as FighterTier } : s));
    const world = makeWorld(1607, specs);
    world.fighters[9]!.targetId = 0;
    expect(computeTlcBacklineHunt(world.fighters[0]!, world)).toBeNull();
    const ctrls = [0, 1, 2, 3, 4].map((id) => createAiController('normal', 50 + id, id));
    const ref = makeWorld(1607, specs);
    ref.fighters[9]!.targetId = 0;
    // Same behaviour as a world without any archer-awareness: simply deterministic & unchanged by hunting code.
    const a = ctrls.map((c) => c.nextCommands(world));
    const ctrls2 = [0, 1, 2, 3, 4].map((id) => createAiController('normal', 50 + id, id));
    const b = ctrls2.map((c) => c.nextCommands(ref));
    expect(a).toEqual(b);
  });

  it('phân công ổn định trong 3s và bỏ khi thợ săn HP < 35%', () => {
    const world = makeWorld(1608, scenario(5));
    const ids = [0, 1, 2, 3, 4];
    world.fighters[9]!.targetId = 0;
    // freeze combat damage: huge HP so nobody dies; just watch the hunter set over 3s
    for (const f of world.fighters) {
      f.hp = 100000;
      f.maxHp = 100000;
    }
    const ctrls = ids.map((id) => createAiController('hard', 800 + id, id));
    const hunterSets: string[] = [];
    for (let t = 0; t < TLC_HUNTER_MIN_HOLD_TICKS + 30; t += 1) {
      step(world, ctrls.flatMap((c) => c.nextCommands(world)));
      world.fighters[9]!.targetId = 0;
      if (t >= 20) {
        hunterSets.push(ids.filter((id) => world.fighters[id]!.targetId === 9).join(','));
      }
    }
    expect(hunterSets.length).toBeGreaterThan(0);
    const first = hunterSets[0]!;
    expect(first.length).toBeGreaterThan(0);
    for (const s of hunterSets) expect(s).toBe(first);

    // hunter drops below 35% HP -> replaced / dropped
    const hunterId = Number(first.split(',')[0]);
    world.fighters[hunterId]!.hp = Math.floor(world.fighters[hunterId]!.maxHp * 0.3);
    const hunt = computeTlcBacklineHunt(world.fighters[0]!, world);
    if (hunt) expect(hunt.hunterIds).not.toContain(hunterId);
  });

  it('bỏ phân công khi pháo chết, vào cụm, hoặc chạy xa quá 18m', () => {
    const world = makeWorld(1609, scenario(5));
    world.fighters[9]!.targetId = 0;
    const hunt = computeTlcBacklineHunt(world.fighters[0]!, world)!;
    const h = world.fighters[hunt.hunterIds[0]!]!;
    h.targetId = 9;
    expect(computeTlcBacklineHunt(world.fighters[0]!, world)).not.toBeNull();
    // archer walks into the crowd
    world.fighters[9]!.x = 0.5;
    expect(computeTlcBacklineHunt(world.fighters[0]!, world)).toBeNull();
    world.fighters[9]!.x = 9;
    // archer runs > 18m from every hunter candidate
    world.fighters[9]!.x = 30;
    const far = computeTlcBacklineHunt(world.fighters[0]!, world);
    expect(far === null || far.hunterIds.length === 0).toBe(true);
    // archer dead
    world.fighters[9]!.x = 9;
    world.fighters[9]!.hp = 0;
    world.fighters[9]!.state = 'dead';
    expect(computeTlcBacklineHunt(world.fighters[0]!, world)).toBeNull();
  });

  it('tất định: cùng state, cùng phân công', () => {
    const w1 = makeWorld(1610, scenario(6));
    const w2 = makeWorld(1610, scenario(6));
    w1.fighters[10]!.targetId = 2;
    w2.fighters[10]!.targetId = 2;
    const a = computeTlcBacklineHunt(w1.fighters[3]!, w1);
    const b = computeTlcBacklineHunt(w2.fighters[3]!, w2);
    expect(a).toEqual(b);
    expect(a).not.toBeNull();
  });

  it('thợ săn đi vòng rìa cụm, không xuyên giữa đám đông', () => {
    // cluster centre at origin, shooter on the far side
    const wp = computeTlcHunterDetour(-2, 0, 9, 0, 0, 0, 1);
    expect(wp).not.toBeNull();
    expect(Math.hypot(wp!.x, wp!.z)).toBeGreaterThanOrEqual(7);
    // clear line: no detour
    expect(computeTlcHunterDetour(-2, 9, 9, 9, 0, 0, 1)).toBeNull();
    // iterate the walk: the path never enters 5m of the centre once outside the crowd
    let x = -2;
    let z = 0;
    let minR = Infinity;
    let leftCrowd = false;
    for (let i = 0; i < 60; i += 1) {
      const d = computeTlcHunterDetour(x, z, 9, 0, 0, 0, 1);
      const nx = d ? d.x : 9;
      const nz = d ? d.z : 0;
      const sx = nx - x;
      const sz = nz - z;
      const L = Math.hypot(sx, sz);
      const stepLen = Math.min(L, 2);
      if (Math.hypot(x, z) >= 6.5) leftCrowd = true;
      if (leftCrowd) minR = Math.min(minR, Math.hypot(x, z));
      if (L < 1e-6) break;
      x += (sx / L) * stepLen;
      z += (sz / L) * stepLen;
      if (Math.hypot(x - 9, z) < 0.5) break;
    }
    expect(minR).toBeGreaterThan(5);
  });
});
