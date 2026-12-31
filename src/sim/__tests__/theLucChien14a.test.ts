import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compressConfigOverrides, compressSnapshot, decompressConfigOverrides, decompressSnapshot, type WireFighterInit } from '../../net/protocol';
import { setAutoPotionEnabled } from '../combat';
import {
  DEFAULT_CONFIG,
  MAX_FIGHTERS,
  RAGE_CHANCE_BONUS,
  TLC_CLOSED_RECTS,
  TLC_FIGHTER_RADIUS,
  TLC_GATE_HALF_WIDTH,
  TLC_GATE_PASS_HALF_Z,
  TLC_LEFT_WAIT_RECT,
  TLC_LEFT_WAIT_WALK_RECT,
  TLC_MAIN_RECT,
  TLC_MAIN_WALK_RECT,
  TLC_MATCH_TICKS,
  TLC_MAX_FIGHTERS,
  TLC_OPEN_RECTS,
  TLC_RALLY_X,
  TLC_RESPAWN_DEAD_TICKS,
  TLC_RESPAWN_HIDDEN_TICKS,
  TLC_BOT_RESPAWN_HIDDEN_TICKS,
  TLC_RIGHT_WAIT_RECT,
  TLC_RIGHT_WAIT_WALK_RECT,
  TLC_SUPER_HARD_CHANCE_BONUS,
  TLC_TIER_POINTS,
  TLC_WAIT_TICKS,
  TLC_WALL_CLEARANCE,
  TLC_WALL_HALF_THICKNESS,
} from '../config';
import {
  buildTheLucChienRoster,
  createTheLucChienWorld,
  createWorld,
  getCharacter,
  hashWorld,
  listAllCharacters,
  restoreWorld,
  snapshot,
  snapshotWorld,
  step,
} from '../index';
import { rageAdjustedChance, rollProcs, setForcedProcs } from '../procs';
import type { Command, FighterInit, FighterTier, SimEvent, TlcRosterPlayerInput, World } from '../types';

function run(w: World, ticks: number, cmdsAt: (t: number) => Command[] = () => []): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < ticks; i += 1) {
    out.push(...step(w, cmdsAt(i)));
  }
  return out;
}

function countBy<T extends string>(items: readonly T[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) {
    counts[item] = (counts[item] ?? 0) + 1;
  }
  return counts;
}

describe('14a: Thế Lực Chiến sim & roster', () => {
  beforeAll(() => {
    setAutoPotionEnabled(false);
    setForcedProcs([]);
  });
  afterAll(() => {
    setAutoPotionEnabled(true);
    setForcedProcs(null);
  });

  describe('Đội hình (buildTheLucChienRoster & createTheLucChienWorld)', () => {
    it('0 người chơi → 18 mỗi phe (1 siêu khó, 4 khó, 8 thường, 5 dễ) và đúng 3 mỗi loại nhân vật', () => {
      const roster = buildTheLucChienRoster([], 42);
      expect(roster).toHaveLength(36);

      for (const teamId of [0, 1] as const) {
        const team = roster.filter((s) => s.teamId === teamId);
        expect(team).toHaveLength(18);
        expect(team.every((s) => !s.isHuman)).toBe(true);
        expect(countBy(team.map((s) => s.tier))).toEqual({
          superHard: 1,
          hard: 4,
          normal: 8,
          easy: 5,
        });
        const charCounts = countBy(team.map((s) => s.characterId));
        for (const c of listAllCharacters()) {
          expect(charCounts[c.id]).toBeGreaterThanOrEqual(2);
          expect(charCounts[c.id]).toBeLessThanOrEqual(3);
        }
      }
    });

    it('2 người 1 phe → 2 máy khó ít đi (còn 2 khó)', () => {
      const players: TlcRosterPlayerInput[] = [
        { teamId: 0, characterId: 'thietThuong' },
        { teamId: 0, characterId: 'kiemKhach' },
      ];
      const roster = buildTheLucChienRoster(players, 7);
      const t0 = roster.filter((s) => s.teamId === 0);
      const t1 = roster.filter((s) => s.teamId === 1);

      expect(countBy(t0.map((s) => s.tier))).toEqual({
        human: 2,
        superHard: 1,
        hard: 2,
        normal: 8,
        easy: 5,
      });
      expect(t0.filter((s) => s.isHuman)).toHaveLength(2);
      expect(countBy(t1.map((s) => s.tier))).toEqual({
        superHard: 1,
        hard: 4,
        normal: 8,
        easy: 5,
      });
    });

    it('6 người 1 phe vs 0 → phe đông mất siêu khó thay bằng khó; phe ít vẫn giữ siêu khó', () => {
      const players: TlcRosterPlayerInput[] = Array.from({ length: 6 }, () => ({
        teamId: 0 as const,
        characterId: 'thietThuong',
      }));
      const roster = buildTheLucChienRoster(players, 11);
      const t0 = roster.filter((s) => s.teamId === 0);
      const t1 = roster.filter((s) => s.teamId === 1);

      expect(countBy(t0.map((s) => s.tier))).toEqual({
        human: 6,
        hard: 1,
        normal: 6,
        easy: 5,
      });
      expect(t0.some((s) => s.tier === 'superHard')).toBe(false);
      expect(countBy(t1.map((s) => s.tier))).toEqual({
        superHard: 1,
        hard: 4,
        normal: 8,
        easy: 5,
      });
    });

    it('8 người vs 0 → mất siêu khó thay bằng thường; 12 người vs 0 (hết thường) → thay bằng dễ; 18 vs 0 → toàn người', () => {
      const p8: TlcRosterPlayerInput[] = Array.from({ length: 8 }, () => ({
        teamId: 0 as const,
        characterId: 'cungThu',
      }));
      const r8 = buildTheLucChienRoster(p8, 19);
      expect(countBy(r8.filter((s) => s.teamId === 0).map((s) => s.tier))).toEqual({
        human: 8,
        normal: 5,
        easy: 5,
      });

      const p12: TlcRosterPlayerInput[] = Array.from({ length: 12 }, () => ({
        teamId: 1 as const,
        characterId: 'daoKhach',
      }));
      const r12 = buildTheLucChienRoster(p12, 23);
      expect(countBy(r12.filter((s) => s.teamId === 1).map((s) => s.tier))).toEqual({
        human: 12,
        easy: 6,
      });

      const p18: TlcRosterPlayerInput[] = Array.from({ length: 18 }, () => ({
        teamId: 0 as const,
        characterId: 'ninja',
      }));
      const r18 = buildTheLucChienRoster(p18, 29);
      expect(countBy(r18.filter((s) => s.teamId === 0).map((s) => s.tier))).toEqual({
        human: 18,
      });
    });

    it('5 người cùng chọn Ninja → máy lấp loại ít nhất (tie-break ngẫu nhiên theo seed), tổng 18 và deterministic theo seed', () => {
      const players: TlcRosterPlayerInput[] = Array.from({ length: 5 }, (_, i) => ({
        teamId: 0 as const,
        characterId: 'ninja',
        name: `NinjaPlayer${i}`,
      }));
      const snapInput = JSON.stringify(players);
      const rA = buildTheLucChienRoster(players, 999);
      const rB = buildTheLucChienRoster(players, 999);
      const rOther = buildTheLucChienRoster(players, 1000);

      expect(JSON.stringify(players)).toBe(snapInput);
      expect(rA).toEqual(rB);
      expect(rA).not.toEqual(rOther);

      const t0 = rA.filter((s) => s.teamId === 0);
      expect(t0).toHaveLength(18);
      // 5 Ninja humans + 13 bots filling the 7 non-ninja classes (incl. daiPhu, bachPhong):
      // 1 random non-ninja class gets 1, 6 random non-ninja classes get 2 each.
      const counts = countBy(t0.map((s) => s.characterId));
      expect(counts.ninja).toBe(5);
      expect(counts.daiPhu).toBeGreaterThanOrEqual(2);
      expect(Object.values(counts).sort((a, b) => a - b)).toEqual([1, 2, 2, 2, 2, 2, 2, 5]);
    });

    it('16a: quân số N = 1, 5, 13, 18 bỏ máy đúng thứ tự dễ → thường → khó → siêu khó', () => {
      const r1 = buildTheLucChienRoster([], 42, 1);
      expect(r1).toHaveLength(2);
      expect(countBy(r1.filter((s) => s.teamId === 0).map((s) => s.tier))).toEqual({ superHard: 1 });
      expect(countBy(r1.filter((s) => s.teamId === 1).map((s) => s.tier))).toEqual({ superHard: 1 });

      const r5 = buildTheLucChienRoster([], 42, 5);
      expect(r5).toHaveLength(10);
      expect(countBy(r5.filter((s) => s.teamId === 0).map((s) => s.tier))).toEqual({ superHard: 1, hard: 4 });
      expect(countBy(r5.filter((s) => s.teamId === 1).map((s) => s.tier))).toEqual({ superHard: 1, hard: 4 });

      const r13 = buildTheLucChienRoster([], 42, 13);
      expect(r13).toHaveLength(26);
      expect(countBy(r13.filter((s) => s.teamId === 0).map((s) => s.tier))).toEqual({
        superHard: 1,
        hard: 4,
        normal: 8,
      });

      const r18 = buildTheLucChienRoster([], 42, 18);
      expect(r18).toHaveLength(36);
      expect(countBy(r18.filter((s) => s.teamId === 0).map((s) => s.tier))).toEqual({
        superHard: 1,
        hard: 4,
        normal: 8,
        easy: 5,
      });

      const r3 = buildTheLucChienRoster([], 42, 3);
      expect(countBy(r3.filter((s) => s.teamId === 0).map((s) => s.tier))).toEqual({ superHard: 1, hard: 2 });
    });

    it('16a: người chơi thay máy trên đội hình thu nhỏ (N=1, N=5, N=8, N=13) và chặn vượt N', () => {
      // N=5: 2 người Xanh -> mất 2 khó, còn 1 siêu khó + 2 khó
      const r5_2 = buildTheLucChienRoster(
        [
          { teamId: 0, characterId: 'thietThuong' },
          { teamId: 0, characterId: 'kiemKhach' },
        ],
        7,
        5
      );
      expect(countBy(r5_2.filter((s) => s.teamId === 0).map((s) => s.tier))).toEqual({
        human: 2,
        superHard: 1,
        hard: 2,
      });

      // N=5: 3 người Xanh vs 0 Đỏ -> hơn >= 3 người nên Xanh mất siêu khó, thay bằng khó (<= 6 người)
      const r5_3 = buildTheLucChienRoster(
        Array.from({ length: 3 }, () => ({ teamId: 0 as const, characterId: 'ninja' })),
        9,
        5
      );
      expect(countBy(r5_3.filter((s) => s.teamId === 0).map((s) => s.tier))).toEqual({
        human: 3,
        hard: 2,
      });
      expect(countBy(r5_3.filter((s) => s.teamId === 1).map((s) => s.tier))).toEqual({
        superHard: 1,
        hard: 4,
      });

      // N=5: 5 người Xanh -> toàn người
      const r5_5 = buildTheLucChienRoster(
        Array.from({ length: 5 }, () => ({ teamId: 0 as const, characterId: 'daoKhach' })),
        11,
        5
      );
      expect(countBy(r5_5.filter((s) => s.teamId === 0).map((s) => s.tier))).toEqual({ human: 5 });

      // N=8: 7 người Xanh vs 0 -> >6 người, hết thường -> thay bằng dễ, tổng vẫn 8
      const r8_7 = buildTheLucChienRoster(
        Array.from({ length: 7 }, () => ({ teamId: 0 as const, characterId: 'cungThu' })),
        13,
        8
      );
      expect(r8_7.filter((s) => s.teamId === 0)).toHaveLength(8);
      expect(countBy(r8_7.filter((s) => s.teamId === 0).map((s) => s.tier))).toEqual({ human: 7, easy: 1 });

      // N=13: 4 người Xanh vs 1 Đỏ -> Xanh hơn 3 người -> mất siêu khó thành khó (4H+1H+8N)
      const r13_4v1 = buildTheLucChienRoster(
        [
          ...Array.from({ length: 4 }, () => ({ teamId: 0 as const, characterId: 'quyenSu' })),
          { teamId: 1 as const, characterId: 'daiPhu' },
        ],
        15,
        13
      );
      expect(countBy(r13_4v1.filter((s) => s.teamId === 0).map((s) => s.tier))).toEqual({
        human: 4,
        hard: 1,
        normal: 8,
      });

      // N=1: 1 người Xanh -> 1 human vs 1 superHard
      const r1_1 = buildTheLucChienRoster([{ teamId: 0, characterId: 'daiPhu' }], 21, 1);
      expect(countBy(r1_1.filter((s) => s.teamId === 0).map((s) => s.tier))).toEqual({ human: 1 });
      expect(countBy(r1_1.filter((s) => s.teamId === 1).map((s) => s.tier))).toEqual({ superHard: 1 });

      // N=3 tạo world có 6 đấu sĩ + 4 boss quanh X
      const w3 = createTheLucChienWorld({
        seed: 33,
        teamSize: 3,
        players: [{ teamId: 0, characterId: 'thietThuong' }],
      });
      expect(w3.fighters).toHaveLength(6);
      expect(w3.bosses).toHaveLength(4);

      // Vượt quá N hoặc N ngoài 1..18 phải báo lỗi
      expect(() =>
        buildTheLucChienRoster(
          [
            { teamId: 0, characterId: 'thietThuong' },
            { teamId: 0, characterId: 'ninja' },
          ],
          1,
          1
        )
      ).toThrow();
      expect(() => buildTheLucChienRoster([], 1, 0)).toThrow();
      expect(() => buildTheLucChienRoster([], 1, 19)).toThrow();
    });

    it('tạo world Thế Lực Chiến từ roster: 36 fighter quanh điểm X trong khu chờ, không chồng nhau', () => {
      const players: TlcRosterPlayerInput[] = [
        { teamId: 0, characterId: 'thietThuong' },
        { teamId: 1, characterId: 'daoKhach' },
      ];
      const world = createTheLucChienWorld({ seed: 2026, players });
      expect(world.config.mode).toBe('theLucChien');
      expect(world.phase).toBe('tlcWait');
      expect(world.phaseTicksLeft).toBe(TLC_WAIT_TICKS);
      expect(world.fighters).toHaveLength(TLC_MAX_FIGHTERS);

      for (const f of world.fighters) {
        const rect = f.teamId === 0 ? TLC_LEFT_WAIT_RECT : TLC_RIGHT_WAIT_RECT;
        expect(f.x).toBeGreaterThanOrEqual(rect.minX);
        expect(f.x).toBeLessThanOrEqual(rect.maxX);
        expect(f.z).toBeGreaterThanOrEqual(rect.minZ);
        expect(f.z).toBeLessThanOrEqual(rect.maxZ);
      }

      for (let i = 0; i < world.fighters.length; i += 1) {
        for (let j = i + 1; j < world.fighters.length; j += 1) {
          const a = world.fighters[i]!;
          const b = world.fighters[j]!;
          expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(2);
        }
      }

      // Check average positions sit right at rally points (-42.5, 0) and (+42.5, 0)
      const t0 = world.fighters.filter((f) => f.teamId === 0);
      const t1 = world.fighters.filter((f) => f.teamId === 1);
      expect(t0.reduce((s, f) => s + f.x, 0) / 18).toBeCloseTo(-TLC_RALLY_X, 6);
      expect(t0.reduce((s, f) => s + f.z, 0) / 18).toBeCloseTo(0, 6);
      expect(t1.reduce((s, f) => s + f.x, 0) / 18).toBeCloseTo(TLC_RALLY_X, 6);
      expect(t1.reduce((s, f) => s + f.z, 0) / 18).toBeCloseTo(0, 6);

      // Direct createWorld with 36 fighters (no explicit x/z) also spawns cleanly around X; loiDai still caps at 10
      const raw36 = createWorld({
        seed: 9,
        config: { mode: 'theLucChien' },
        fighters: Array.from({ length: 36 }, (_, idx) => ({
          id: idx,
          teamId: idx < 18 ? (0 as const) : (1 as const),
        })) as never,
      });
      expect(raw36.fighters).toHaveLength(36);
      for (let i = 0; i < raw36.fighters.length; i += 1) {
        for (let j = i + 1; j < raw36.fighters.length; j += 1) {
          expect(
            Math.hypot(
              raw36.fighters[i]!.x - raw36.fighters[j]!.x,
              raw36.fighters[i]!.z - raw36.fighters[j]!.z,
            ),
          ).toBeGreaterThanOrEqual(2);
        }
      }
      expect(() =>
        createWorld({
          seed: 9,
          config: { mode: 'loiDai' },
          fighters: Array.from({ length: MAX_FIGHTERS + 1 }, (_, i) => ({
            id: i,
            teamId: i < 6 ? (0 as const) : (1 as const),
          })) as never,
        }),
      ).toThrow();
    });
  });

  describe('Hình học bản đồ, cổng đóng/mở và va chạm tường', () => {
    it('cổng chặn trước 600 nhịp (và không gây sát thương giữa hai phe), mở cổng ở nhịp 600 và đi qua được', () => {
      const w = createWorld({
        seed: 1,
        config: { mode: 'theLucChien' },
        fighters: [
          { id: 0, teamId: 0, x: -39, z: 0, characterId: 'thietThuong' },
          { id: 1, teamId: 1, x: 39, z: 0, characterId: 'thietThuong' },
        ],
      });
      expect(w.phase).toBe('tlcWait');
      expect(w.phaseTicksLeft).toBe(600);

      // Try to walk straight through the closed gates at z=0 during first 599 ticks
      const waitEvents: SimEvent[] = [];
      for (let t = 0; t < 599; t += 1) {
        waitEvents.push(
          ...step(w, t === 0 ? [
            { actor: 0, type: 'move', x: 0, z: 0 },
            { actor: 1, type: 'move', x: 0, z: 0 },
          ] : []),
        );
        expect(w.fighters[0]!.x).toBeLessThanOrEqual(-37.5);
        expect(w.fighters[1]!.x).toBeGreaterThanOrEqual(37.5);
      }
      expect(w.phase).toBe('tlcWait');
      expect(waitEvents.some((e) => e.type === 'gateOpen')).toBe(false);

      // 600th tick opens the gate
      const openEv = step(w, []);
      expect(openEv.some((e) => e.type === 'gateOpen')).toBe(true);
      expect(w.phase).toBe('fighting');
      expect(w.phaseTicksLeft).toBe(TLC_MATCH_TICKS);
      expect(w.tick).toBe(600);

      // Now command both to cross their open gates into main area
      step(w, [
        { actor: 0, type: 'move', x: 0, z: 0 },
        { actor: 1, type: 'move', x: 0, z: 0 },
      ]);
      run(w, 120);
      expect(w.fighters[0]!.x).toBeGreaterThan(-35);
      expect(w.fighters[1]!.x).toBeLessThan(35);

      // Also verify zero inter-team damage is dealt during tlcWait even if fighters start adjacent
      const wClose = createWorld({
        seed: 2,
        config: { mode: 'theLucChien' },
        fighters: [
          { id: 0, teamId: 0, x: -40, z: 0, characterId: 'thietThuong' },
          { id: 1, teamId: 1, x: -39, z: 0, characterId: 'ninja' },
        ],
      });
      const closeEv = run(wClose, 200, (t) =>
        t === 0
          ? [
              { actor: 0, type: 'target', targetId: 1, autoAttack: true },
              { actor: 0, type: 'skill', skillId: 'phongLoi' },
              { actor: 1, type: 'skill', skillId: 'baoDoc' },
            ]
          : [],
      );
      expect(closeEv.some((e) => e.type === 'hit' || e.type === 'status' || e.type === 'castStart')).toBe(false);
      expect(wClose.fighters[0]!.hp).toBe(1000);
      expect(wClose.fighters[1]!.hp).toBe(800);
    });

    it('tường hai bên cổng, viền khu chờ, khu chính và chiêu lướt (luot/luotNinja) không xuyên tường hay ra ngoài', () => {
      const w = createWorld({
        seed: 3,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          // f0 in left wait zone behind the jamb wall (z = 5.5 > 3.5)
          { id: 0, teamId: 0, x: -39, z: 5.5, characterId: 'quyenSu' },
          // f1 across the solid jamb wall inside main arena (z = 5.5)
          { id: 1, teamId: 1, x: -35, z: 5.5, characterId: 'ninja' },
          // f2 inside open gate line (z = 1.0)
          { id: 2, teamId: 0, x: -39, z: 1.0, characterId: 'quyenSu' },
          // f3 across open gate inside main arena (z = 1.0)
          { id: 3, teamId: 1, x: -35, z: 1.0, characterId: 'thietThuong' },
        ],
      });
      expect(w.phase).toBe('fighting');

      // 1. Walking directly horizontally through the jamb wall (z=5.5) is blocked at x <= -37.5
      run(w, 60, (t) => (t === 0 ? [{ actor: 0, type: 'move', x: -30, z: 5.5 }] : []));
      expect(w.fighters[0]!.x).toBeLessThanOrEqual(-37.5);
      expect(w.fighters[0]!.z).toBeCloseTo(5.5, 3);

      // 2. Quyền sư casting 'luot' (dash) at enemy across the solid jamb wall (dist 4m <= 8m) MUST NOT cross wall
      const dashWallEv = run(w, 10, (t) =>
        t === 0
          ? [
              { actor: 0, type: 'target', targetId: 1, autoAttack: false },
              { actor: 0, type: 'skill', skillId: 'luot' },
            ]
          : [],
      );
      expect(dashWallEv.some((e) => e.type === 'dash')).toBe(true);
      expect(w.fighters[0]!.x).toBeLessThanOrEqual(-37.5);

      // 3. Ninja casting 'luotNinja' (dash) from main back across jamb wall MUST NOT cross wall
      const ninjaWallEv = run(w, 10, (t) =>
        t === 0
          ? [
              { actor: 1, type: 'target', targetId: 0, autoAttack: false },
              { actor: 1, type: 'skill', skillId: 'luotNinja' },
            ]
          : [],
      );
      expect(ninjaWallEv.some((e) => e.type === 'dash')).toBe(true);
      expect(w.fighters[1]!.x).toBeGreaterThanOrEqual(-37.5);

      // 4. Quyền sư dashing through the OPEN gate (z=1.0 in [-3.5, 3.5]) cleanly passes x = -37.5!
      run(w, 10, (t) =>
        t === 0
          ? [
              { actor: 2, type: 'target', targetId: 3, autoAttack: false },
              { actor: 2, type: 'skill', skillId: 'luot' },
            ]
          : [],
      );
      expect(w.fighters[2]!.x).toBeGreaterThan(-37.5);

      // 5. Moving toward exterior void corner (-45, 20) stays inside waiting room / arena bounds
      const wBounds = createWorld({
        seed: 4,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: -42.5, z: 4 },
          { id: 1, teamId: 1, x: 42.5, z: 0 },
        ],
      });
      for (let t = 0; t < 300; t += 1) {
        step(wBounds, t === 0 ? [{ actor: 0, type: 'move', x: -45, z: 20 }] : []);
        const fx = wBounds.fighters[0]!.x;
        const fz = wBounds.fighters[0]!.z;
        const inLeft =
          fx >= TLC_LEFT_WAIT_RECT.minX - 1e-6 &&
          fx <= TLC_LEFT_WAIT_RECT.maxX + 1e-6 &&
          fz >= TLC_LEFT_WAIT_RECT.minZ - 1e-6 &&
          fz <= TLC_LEFT_WAIT_RECT.maxZ + 1e-6;
        const inMain =
          fx >= TLC_MAIN_RECT.minX - 1e-6 &&
          fx <= TLC_MAIN_RECT.maxX + 1e-6 &&
          fz >= TLC_MAIN_RECT.minZ - 1e-6 &&
          fz <= TLC_MAIN_RECT.maxZ + 1e-6;
        expect(inLeft || inMain).toBe(true);
      }
    });

    it('cổng đóng mặc định vẫn chặn khi đi chéo, và sau khi mở đi chéo qua tường vẫn trượt qua khe cổng 7m', () => {
      const w = createWorld({
        seed: 5,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: -42.5, z: 5.5 },
          { id: 1, teamId: 1, x: 0, z: 0 },
        ],
      });
      // Walk diagonally from (-42.5, 5.5) toward (0, 0): hits jamb wall, slides down to <= 3.5, enters main hall
      run(w, 200, (t) => (t === 0 ? [{ actor: 0, type: 'move', x: 0, z: 0 }] : []));
      expect(w.fighters[0]!.x).toBeGreaterThan(-37.5);
      expect(Math.abs(w.fighters[0]!.z)).toBeLessThanOrEqual(TLC_GATE_HALF_WIDTH + 0.5);
    });
  });

  describe('Vòng chết -> 240 nằm -> 240 vô hình bất khả xâm phạm -> hồi sinh đầy máu tại X', () => {
    it('chết tại chỗ 240 nhịp, vô hình tại X 240 nhịp, giữ nguyên & đếm lùi Nộ khi chết/vô hình, giữ Nhiệt đan', () => {
      setForcedProcs(['nguTinh']);
      const w = createWorld({
        seed: 11,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 5, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
          // Victim: Đao khách at (6.5, 0) with 25 HP, Nhiệt đan=4, Rage active (50*0.7=35 > 25)
          { id: 1, teamId: 1, x: 6.5, z: 0, characterId: 'daoKhach', hp: 25 },
          // Extra team-1 target next to rally point (+47.5, 0) to test Ngũ Tinh & Bạo Độc AoE while fighter 1 is respawnHidden
          { id: 2, teamId: 1, x: 47.5, z: 1.0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
          // Team-0 attackers standing right next to team 1 rally point (+47.5, 0)
          { id: 3, teamId: 0, x: 46.5, z: 0, characterId: 'thietThuong' },
          { id: 4, teamId: 0, x: 47.5, z: -1.0, characterId: 'ninja' },
        ],
      });
      w.fighters[1]!.nhietDan = 4;
      w.fighters[1]!.rageHits = 25;
      w.fighters[1]!.rageTicks = 600;

      // Kill fighter 1 at (6.5, 0)
      const killEv = run(w, 30, (t) =>
        t === 0
          ? [
              { actor: 0, type: 'target', targetId: 1, autoAttack: false },
              { actor: 0, type: 'skill', skillId: 'normal' },
            ]
          : [],
      );
      const deathEv = killEv.find((e) => e.type === 'death' && e.actor === 1);
      expect(deathEv).toBeDefined();
      const tDeath = deathEv!.tick;
      const rageAfterKillLoop = w.fighters[1]!.rageTicks;
      const ticksRemainingToRespawn =
        tDeath + TLC_RESPAWN_DEAD_TICKS + TLC_RESPAWN_HIDDEN_TICKS - w.tick;
      expect(w.fighters[1]!.state).toBe('dead');
      expect(w.fighters[1]!.hp).toBe(0);
      // 14e: Nộ in TLC does NOT reset on death and does not emit premature rageEnd
      expect(rageAfterKillLoop).toBeGreaterThan(550);
      expect(w.fighters[1]!.rageHits).toBe(25);
      expect(killEv.some((e) => e.type === 'rageEnd' && e.actor === 1)).toBe(false);
      expect(w.fighters[1]!.x).toBe(6.5);

      // Advance to T_death + 239 (1 tick before respawnHidden)
      const untilJustBeforeHidden = tDeath + TLC_RESPAWN_DEAD_TICKS - w.tick;
      const preHiddenEv = run(w, untilJustBeforeHidden, (t) =>
        t === 0 ? [{ actor: 1, type: 'move', x: 0, z: 0 }] : [],
      );
      expect(preHiddenEv.some((e) => e.type === 'respawnHidden')).toBe(false);
      expect(w.fighters[1]!.state).toBe('dead');
      expect(w.fighters[1]!.x).toBe(6.5); // Still lying at death position
      // Rage kept counting down every tick while lying dead
      expect(w.fighters[1]!.rageTicks).toBe(rageAfterKillLoop - untilJustBeforeHidden);

      // Tick T_death + 240: enters respawnHidden at team 1 rally point (+47.5, 0)
      const hiddenStartEv = step(w, []);
      expect(hiddenStartEv).toContainEqual({
        type: 'respawnHidden',
        tick: tDeath + TLC_RESPAWN_DEAD_TICKS,
        actor: 1,
      });
      expect(w.fighters[1]!.state).toBe('respawnHidden');
      expect(w.fighters[1]!.x).toBe(TLC_RALLY_X);
      expect(w.fighters[1]!.z).toBe(0);
      expect(w.fighters[1]!.hp).toBe(0);

      // During all remaining 239 ticks of respawnHidden:
      // - Commands from fighter 1 (move/skill/potion) are ignored
      // - Targeting fighter 1 fails
      // - Direct attacks on nearby ally (id=2) with Ngũ Tinh splash + Ninja Bạo Độc AoE do NOT hit or poison fighter 1!
      const hiddenTicksLeft = tDeath + TLC_RESPAWN_DEAD_TICKS + TLC_RESPAWN_HIDDEN_TICKS - w.tick;
      expect(hiddenTicksLeft).toBe(239);
      const hiddenEv = run(w, hiddenTicksLeft, (t) => {
        if (t === 0) {
          return [
            { actor: 1, type: 'move', x: 10, z: 0 },
            { actor: 1, type: 'potion', kind: 'hp' },
            { actor: 3, type: 'target', targetId: 1, autoAttack: true },
            { actor: 4, type: 'skill', skillId: 'baoDoc' },
          ];
        }
        if (t === 10) {
          return [
            { actor: 3, type: 'target', targetId: 2, autoAttack: false },
            { actor: 3, type: 'skill', skillId: 'phongLoi' },
          ];
        }
        return [];
      });
      expect(hiddenEv.some((e) => e.type === 'respawn')).toBe(false);
      expect(hiddenEv.some((e) => e.type === 'hit' && e.targetId === 1)).toBe(false);
      expect(hiddenEv.some((e) => e.type === 'status' && e.targetId === 1)).toBe(false);
      expect(w.fighters[3]!.targetId).toBe(2); // Could not target hidden fighter 1
      expect(w.fighters[1]!.state).toBe('respawnHidden');
      expect(w.fighters[1]!.x).toBe(TLC_RALLY_X);
      expect(w.fighters[1]!.z).toBe(0);
      expect(w.fighters[1]!.poisonTicks).toBe(0);

      // Tick T_death + 480: respawns with full HP/MP, RageHits & remaining RageTicks preserved, Nhiệt đan preserved, at X
      const respawnEv = step(w, []);
      expect(respawnEv).toContainEqual({
        type: 'respawn',
        tick: tDeath + TLC_RESPAWN_DEAD_TICKS + TLC_RESPAWN_HIDDEN_TICKS,
        actor: 1,
      });
      expect(w.fighters[1]!.state).toBe('idle');
      expect(w.fighters[1]!.hp).toBe(w.fighters[1]!.maxHp);
      expect(w.fighters[1]!.mp).toBe(w.fighters[1]!.maxMp);
      // Wait: tickTlcRespawn & tickFighterTimers both run every tick (continuous 1-per-tick countdown across dead + hidden + respawn)
      expect(w.fighters[1]!.rageHits).toBe(25);
      expect(w.fighters[1]!.rageTicks).toBe(600 - w.tick);
      void ticksRemainingToRespawn;
      expect(w.fighters[1]!.nhietDan).toBe(4);
      expect(w.fighters[1]!.x).toBe(TLC_RALLY_X);
      expect(w.fighters[1]!.z).toBe(0);

      // Verify Rage also finishes cleanly while dead if short remaining duration expires before respawn
      const wShortRage = createWorld({
        seed: 12,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 5, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
          { id: 1, teamId: 1, x: 6.5, z: 0, characterId: 'thietThuong', hp: 25 },
        ],
      });
      wShortRage.fighters[1]!.rageHits = 12;
      wShortRage.fighters[1]!.rageTicks = 100;
      const shortEv = run(wShortRage, 150, (t) =>
        t === 0
          ? [
              { actor: 0, type: 'target', targetId: 1, autoAttack: false },
              { actor: 0, type: 'skill', skillId: 'normal' },
            ]
          : [],
      );
      expect(wShortRage.fighters[1]!.state).toBe('dead');
      expect(wShortRage.fighters[1]!.rageTicks).toBe(0);
      expect(wShortRage.fighters[1]!.rageHits).toBe(12);
      expect(shortEv.some((e) => e.type === 'rageEnd' && e.actor === 1)).toBe(true);
      run(wShortRage, 400);
      expect(wShortRage.fighters[1]!.state).toBe('idle');
      expect(wShortRage.fighters[1]!.rageHits).toBe(12);
      expect(wShortRage.fighters[1]!.rageTicks).toBe(0);

      // Can now be targeted and move normally on w
      step(w, [
        { actor: 3, type: 'target', targetId: 1, autoAttack: false },
        { actor: 1, type: 'move', x: 40, z: 0 },
      ]);
      expect(w.fighters[3]!.targetId).toBe(1);
      expect(w.fighters[1]!.state).toBe('move');

      // Poison cut active across death is cleanly restored on respawn (full base maxHp)
      const wPoison = createWorld({
        seed: 12,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'ninja' },
          { id: 1, teamId: 1, x: 1.2, z: 0, characterId: 'thietThuong', tier: 'superHard' },
        ],
      });
      wPoison.fighters[0]!.docTan = 1;
      step(wPoison, [{ actor: 0, type: 'skill', skillId: 'baoDoc' }]);
      expect(wPoison.fighters[1]!.poisonTicks).toBeGreaterThan(0);
      expect(wPoison.fighters[1]!.maxHp).toBe(1200 - 250);
      run(wPoison, 60); // wait for baoDoc recovery to finish
      wPoison.fighters[1]!.hp = 20;
      const poisonDeathEvs = run(wPoison, 30, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'normal' }] : []));
      const tPoisonDeath = poisonDeathEvs.find((e) => e.type === 'death' && e.actor === 1)!.tick;
      expect(wPoison.fighters[1]!.state).toBe('dead');
      run(wPoison, tPoisonDeath + TLC_RESPAWN_DEAD_TICKS + TLC_BOT_RESPAWN_HIDDEN_TICKS + 1 - wPoison.tick);
      expect(wPoison.fighters[1]!.state).toBe('idle');
      expect(wPoison.fighters[1]!.maxHp).toBe(1200);
      expect(wPoison.fighters[1]!.hp).toBe(1200);
      setForcedProcs([]);
    });
  });

  describe('Tính điểm theo tier & Buff máy siêu khó', () => {
    it('cộng điểm phe và điểm cống hiến cá nhân đúng theo tier (25/25/15/5/3)', () => {
      const tiers: readonly FighterTier[] = ['human', 'superHard', 'hard', 'normal', 'easy'];
      expect(TLC_TIER_POINTS).toEqual({
        human: 25,
        superHard: 25,
        hard: 15,
        normal: 5,
        easy: 3,
      });

      const w = createWorld({
        seed: 7,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, tier: 'human' },
          ...tiers.map((tier, idx) => ({
            id: idx + 1,
            teamId: 1 as const,
            x: 1.5,
            z: 0,
            tier,
            hp: 40,
          })),
        ] as [FighterInit, FighterInit, ...FighterInit[]],
      });

      let expectedScore = 0;
      for (let i = 0; i < tiers.length; i += 1) {
        const targetId = i + 1;
        run(w, 60, (t) =>
          t === 0
            ? [
                { actor: 0, type: 'target', targetId, autoAttack: false },
                { actor: 0, type: 'skill', skillId: 'normal' },
              ]
            : [],
        );
        expectedScore += TLC_TIER_POINTS[tiers[i]!];
        expect(w.scores[0]).toBe(expectedScore);
        expect(w.fighters[0]!.stats.contribution).toBe(expectedScore);
        expect(w.fighters[0]!.stats.kills).toBe(i + 1);
        expect(w.fighters[targetId]!.stats.deaths).toBe(1);
      }
      expect(expectedScore).toBe(25 + 25 + 15 + 5 + 3);
      expect(w.fighters[0]!.stats.damage).toBe(5 * 50);
    });

    it('máy siêu khó: +20% maxHp, +15% sát thương gốc, +5 điểm mọi tỉ lệ khả năng (cộng dồn với Nộ)', () => {
      const wHp = createWorld({
        seed: 1,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, characterId: 'thietThuong', tier: 'superHard' },
          { id: 1, teamId: 1, characterId: 'kiemKhach', tier: 'superHard' },
          { id: 2, teamId: 1, characterId: 'cungThu', tier: 'superHard' },
          { id: 3, teamId: 1, characterId: 'ninja', tier: 'superHard' },
          { id: 4, teamId: 1, characterId: 'quyenSu', tier: 'superHard' },
          { id: 5, teamId: 1, characterId: 'daoKhach', tier: 'superHard' },
        ],
      });
      expect(wHp.fighters.map((f) => f.maxHp)).toEqual([1200, 1080, 1020, 960, 1320, 1440]);

      // +15% outgoing base damage: Phong Lôi (single 280 hit) -> 322
      const wDmg = createWorld({
        seed: 2,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', tier: 'superHard' },
          { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
        ],
      });
      const evDmg = run(wDmg, 80, (t) =>
        t === 0 ? [{ actor: 0, type: 'skill', skillId: 'phongLoi' }] : [],
      );
      const hitDmgs = evDmg
        .filter((e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit')
        .map((e) => e.dmg);
      expect(hitDmgs).toEqual([322]);

      // +5 percentage points stacking additively with Nộ (+5 more = +10 total)
      expect(RAGE_CHANCE_BONUS).toBe(0.05);
      expect(TLC_SUPER_HARD_CHANCE_BONUS).toBe(0.05);
      expect(rageAdjustedChance(0.25, { rageTicks: 0, tier: 'superHard' })).toBeCloseTo(0.3, 9);
      expect(rageAdjustedChance(0.25, { rageTicks: 100, tier: 'superHard' })).toBeCloseTo(0.35, 9);
      expect(rageAdjustedChance(0.96, { rageTicks: 100, tier: 'superHard' })).toBe(1);

      // Verify proc / dodge / reflect rates empirically on superHard (+ Nộ)
      setForcedProcs(null);
      const N = 3000;
      let baoKichSh = 0;
      let baoKichShRage = 0;
      for (let s = 1; s <= N; s += 1) {
        const wa = createWorld({
          seed: s * 31,
          config: { mode: 'theLucChien', tlcWaitTicks: 0 },
          fighters: [
            { id: 0, teamId: 0, characterId: 'thietThuong', tier: 'superHard' },
            { id: 1, teamId: 1, characterId: 'thietThuong' },
          ],
        });
        if (rollProcs(wa, wa.fighters[0]!, 'phongLoi').includes('baoKich')) baoKichSh += 1;

        const wb = createWorld({
          seed: s * 37,
          config: { mode: 'theLucChien', tlcWaitTicks: 0 },
          fighters: [
            { id: 0, teamId: 0, characterId: 'thietThuong', tier: 'superHard' },
            { id: 1, teamId: 1, characterId: 'thietThuong' },
          ],
        });
        wb.fighters[0]!.rageTicks = 500;
        if (rollProcs(wb, wb.fighters[0]!, 'phongLoi').includes('baoKich')) baoKichShRage += 1;
      }
      // 25% -> 30% (superHard), -> 35% (superHard + Nộ)
      expect(baoKichSh / N).toBeGreaterThan(0.28);
      expect(baoKichSh / N).toBeLessThan(0.32);
      expect(baoKichShRage / N).toBeGreaterThan(0.33);
      expect(baoKichShRage / N).toBeLessThan(0.37);

      let ninjaDodgeSh = 0;
      let daoReflectSh = 0;
      const M = 1000;
      for (let s = 1; s <= M; s += 1) {
        const wn = createWorld({
          seed: s * 13,
          config: { mode: 'theLucChien', tlcWaitTicks: 0 },
          fighters: [
            { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong' },
            { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'ninja', tier: 'superHard' },
          ],
        });
        wn.fighters[1]!.rageTicks = 500;
        const evn = run(wn, 30, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'normal' }] : []));
        if (evn.some((e) => e.type === 'hit' && e.evaded)) ninjaDodgeSh += 1;

        const wd = createWorld({
          seed: s * 17,
          config: { mode: 'theLucChien', tlcWaitTicks: 0 },
          fighters: [
            { id: 0, teamId: 0, x: 0, z: 0, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
            { id: 1, teamId: 1, x: 1.5, z: 0, characterId: 'daoKhach', tier: 'superHard' },
          ],
        });
        wd.fighters[1]!.rageTicks = 500;
        const evd = run(wd, 30, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'normal' }] : []));
        if (evd.some((e) => e.type === 'reflect')) daoReflectSh += 1;
      }
      // Ninja dodge 30% + 5% + 5% = 40%; Đao Phản đòn 30% + 5% + 5% = 40%
      expect(ninjaDodgeSh / M).toBeGreaterThan(0.36);
      expect(ninjaDodgeSh / M).toBeLessThan(0.44);
      expect(daoReflectSh / M).toBeGreaterThan(0.36);
      expect(daoReflectSh / M).toBeLessThan(0.44);
      setForcedProcs([]);
    });
  });

  describe('Thời lượng 600 + 25920 nhịp, thắng thua/hoà & snapshot/hash/wire & Lôi đài không đổi', () => {
    it('kết thúc đúng 600 + 25920 nhịp (tick 26520, 16c: 9 phút thật ở 0.8) và xác định phe thắng / hoà theo điểm', () => {
      const wWin = createWorld({
        seed: 1,
        config: { mode: 'theLucChien' },
        fighters: [
          { id: 0, teamId: 0, x: 0, z: 0, tier: 'human' },
          { id: 1, teamId: 1, x: 1.5, z: 0, tier: 'hard', hp: 40 },
        ],
      });

      const gateEvs = run(wWin, TLC_WAIT_TICKS);
      expect(gateEvs.some((e) => e.type === 'gateOpen')).toBe(true);
      expect(wWin.tick).toBe(600);
      expect(wWin.phase).toBe('fighting');

      // Kill team 1 fighter -> team 0 scores 15, match MUST NOT end early even though team 1 has 0 alive
      run(wWin, 30, (t) => (t === 0 ? [{ actor: 0, type: 'skill', skillId: 'normal' }] : []));
      expect(wWin.scores).toEqual([15, 0]);
      expect(wWin.phase).toBe('fighting');

      // Step up to 600 + 25920 - 1
      const almostEnd = TLC_WAIT_TICKS + TLC_MATCH_TICKS - 1 - wWin.tick;
      const beforeEndEvs = run(wWin, almostEnd);
      expect(beforeEndEvs.some((e) => e.type === 'tlcEnd')).toBe(false);
      expect(wWin.phase).toBe('fighting');
      expect(wWin.tick).toBe(26519);

      // Exact 600 + 25920th step emits tlcEnd
      const endEvs = step(wWin, []);
      expect(wWin.tick).toBe(26520);
      expect(wWin.phase).toBe('matchEnd');
      expect(wWin.winner).toBe(0);
      expect(endEvs).toContainEqual({
        type: 'tlcEnd',
        tick: 26519,
        winnerTeam: 0,
        scores: [15, 0],
      });
      // Subsequent steps do nothing
      expect(step(wWin, [{ actor: 0, type: 'move', x: 5, z: 5 }])).toEqual([]);

      // Team 1 wins when scores[1] > scores[0]
      const wTeam1Win = createWorld({
        seed: 3,
        config: { mode: 'theLucChien', tlcWaitTicks: 0, tlcMatchTicks: 10 },
        fighters: [
          { id: 0, teamId: 0, tier: 'human' },
          { id: 1, teamId: 1, tier: 'human' },
        ],
      });
      wTeam1Win.scores = [10, 40];
      const t1WinEvs = run(wTeam1Win, 10);
      expect(wTeam1Win.phase).toBe('matchEnd');
      expect(wTeam1Win.winner).toBe(1);
      expect(t1WinEvs).toContainEqual({
        type: 'tlcEnd',
        tick: 9,
        winnerTeam: 1,
        scores: [10, 40],
      });

      // Tie -> winnerTeam === null
      const wTie = createWorld({
        seed: 2,
        config: { mode: 'theLucChien', tlcWaitTicks: 0, tlcMatchTicks: 10 },
        fighters: [
          { id: 0, teamId: 0, tier: 'human' },
          { id: 1, teamId: 1, tier: 'human' },
        ],
      });
      wTie.scores = [25, 25];
      const tieEvs = run(wTie, 10);
      expect(wTie.phase).toBe('matchEnd');
      expect(wTie.winner).toBeNull();
      expect(tieEvs).toContainEqual({
        type: 'tlcEnd',
        tick: 9,
        winnerTeam: null,
        scores: [25, 25],
      });
    });

    it('state mới giữ bit-exact qua snapshotWorld / restoreWorld / hashWorld / wire protocol', () => {
      const roster = buildTheLucChienRoster(
        [
          { teamId: 0, characterId: 'daoKhach', name: 'HeroA' },
          { teamId: 1, characterId: 'ninja', name: 'HeroB' },
        ],
        55,
      );
      const w = createTheLucChienWorld({ seed: 55, roster });
      const hInit = hashWorld(w);

      // Mutate tier, respawnTicks, contribution, scores -> hash changes
      const wTier = restoreWorld(snapshotWorld(w));
      wTier.fighters[0]!.tier = 'easy';
      expect(hashWorld(wTier)).not.toBe(hInit);

      const wRespawn = restoreWorld(snapshotWorld(w));
      wRespawn.fighters[0]!.respawnTicks = 300;
      expect(hashWorld(wRespawn)).not.toBe(hInit);

      const wContrib = restoreWorld(snapshotWorld(w));
      wContrib.fighters[0]!.stats.contribution = 25;
      expect(hashWorld(wContrib)).not.toBe(hInit);

      const wScores = restoreWorld(snapshotWorld(w));
      wScores.scores[1] = 15;
      expect(hashWorld(wScores)).not.toBe(hInit);

      // Step into fighting, kill one fighter into respawnHidden, add scores & contribution, roundtrip through wire
      run(w, TLC_WAIT_TICKS);
      w.fighters[0]!.x = 0;
      w.fighters[0]!.z = 0;
      w.fighters[18]!.x = 1.2;
      w.fighters[18]!.z = 0;
      w.fighters[18]!.hp = 30;
      run(w, 270, (t) => (t === 0 ? [{ actor: 0, type: 'target', targetId: 18, autoAttack: false }, { actor: 0, type: 'skill', skillId: 'normal' }] : []));
      expect(w.fighters[18]!.state).toBe('respawnHidden');
      expect(w.scores[0]).toBeGreaterThan(0);
      expect(w.fighters[0]!.stats.contribution).toBe(w.scores[0]);

      const snap = snapshotWorld(w);
      const cfgWire = decompressConfigOverrides(JSON.parse(JSON.stringify(compressConfigOverrides(w.config))));
      const wireSnap = JSON.parse(JSON.stringify(compressSnapshot(snap)));
      const wireRoster: WireFighterInit[] = roster.map((s) => ({
        id: s.id,
        teamId: s.teamId,
        name: s.name,
        isBot: !s.isHuman,
        characterId: s.characterId,
        tier: s.tier,
      }));
      const restoredSnap = decompressSnapshot(wireSnap, cfgWire, wireRoster);
      const restoredWorld = restoreWorld(restoredSnap);
      expect(hashWorld(restoredWorld)).toBe(hashWorld(w));
      expect(snapshot(restoredWorld)).toBe(snapshot(w));

      // Replay remaining respawn ticks in both -> bit-exact match
      for (let i = 0; i < 300; i += 1) {
        step(w, []);
        step(restoredWorld, []);
      }
      expect(hashWorld(restoredWorld)).toBe(hashWorld(w));
    });

    it('chế độ loiDai mặc định giữ nguyên hoàn toàn (MAX_FIGHTERS=10, mode=loiDai, hành vi cũ)', () => {
      expect(DEFAULT_CONFIG.mode).toBe('loiDai');
      expect(MAX_FIGHTERS).toBe(10);
      const w = createWorld({ seed: 1, fighters: [{ id: 0 }, { id: 1 }] });
      expect(w.config.mode).toBe('loiDai');
      expect(w.phase).toBe('countdown');
      expect(w.config.obstacles.length).toBeGreaterThan(0);
    });
  });

  describe('Hiệu năng 36 fighter (18 vs 18)', () => {
    it('đo thời gian step trung bình với 36 fighter đang đánh nhau (< 1.0 ms/step)', () => {
      setAutoPotionEnabled(true);
      const roster = buildTheLucChienRoster(
        [
          { teamId: 0, characterId: 'thietThuong' },
          { teamId: 1, characterId: 'daoKhach' },
        ],
        777,
      );
      const w = createTheLucChienWorld({
        seed: 777,
        roster,
        config: { tlcWaitTicks: 0 },
      });
      // Place all 36 fighters in tight melee range in main hall so all skills & AoE splash engage immediately
      for (let i = 0; i < w.fighters.length; i += 1) {
        const f = w.fighters[i]!;
        f.x = f.teamId === 0 ? -0.3 : 0.3;
        f.z = ((i % 6) - 2.5) * 0.25;
      }

      const TICKS = 1500;
      const fighterSkill = w.fighters.map((f) => {
        const skills = getCharacter(f.characterId).skills;
        return f.characterId === 'quyenSu' ? (skills[1] ?? 'normal') : (skills[0] ?? 'normal');
      });

      // Warm-up JIT
      for (let t = 0; t < 120; t += 1) {
        const cmds: Command[] = [];
        if (t === 0) {
          for (let i = 0; i < w.fighters.length; i += 1) {
            const f = w.fighters[i]!;
            cmds.push({ actor: f.id, type: 'target', targetId: f.teamId === 0 ? 23 + (i % 2) : 5 + (i % 2), autoAttack: true });
          }
        }
        step(w, cmds);
      }

      let totalHits = 0;
      let totalDeaths = 0;
      let totalRespawns = 0;
      let totalStepMs = 0;
      for (let t = 0; t < TICKS; t += 1) {
        const cmds: Command[] = [];
        const cyc = t % 240;
        for (let i = 0; i < w.fighters.length; i += 1) {
          const f = w.fighters[i]!;
          if (f.state === 'dead' || f.state === 'respawnHidden') continue;
          if (f.x < -30 || f.x > 30) {
            // Respawned fighters walk back through the gate toward center battle
            cmds.push({ actor: f.id, type: 'move', x: 0, z: 0 });
          } else if (cyc === 0) {
            cmds.push({ actor: f.id, type: 'target', targetId: f.teamId === 0 ? 23 + (i % 2) : 5 + (i % 2), autoAttack: true });
          } else if (cyc === 2 || cyc === 55 || cyc === 108 || cyc === 161) {
            cmds.push({ actor: f.id, type: 'skill', skillId: fighterSkill[i]! });
          } else if (
            (cyc === 25 || cyc === 78 || cyc === 131) &&
            f.characterId !== 'ninja' &&
            f.characterId !== 'quyenSu'
          ) {
            cmds.push({ actor: f.id, type: 'move', x: f.teamId === 0 ? -0.3 : 0.3, z: ((i % 6) - 2.5) * 0.25 });
          } else if (f.cast === null && f.queuedSkillId === null && f.state === 'idle') {
            cmds.push({ actor: f.id, type: 'skill', skillId: fighterSkill[i]! });
          }
        }
        const s0 = performance.now();
        const evs = step(w, cmds);
        totalStepMs += performance.now() - s0;
        for (let k = 0; k < evs.length; k += 1) {
          const et = evs[k]!.type;
          if (et === 'hit') totalHits += 1;
          else if (et === 'death') totalDeaths += 1;
          else if (et === 'respawn') totalRespawns += 1;
        }
      }
      const msPerStep = totalStepMs / TICKS;
      console.log(
        `[Sim TLC 18v18 Benchmark] 36 fighters × ${TICKS} ticks = ${totalStepMs.toFixed(2)}ms (${msPerStep.toFixed(4)} ms/step; hits=${totalHits}, deaths=${totalDeaths}, respawns=${totalRespawns})`,
      );
      setAutoPotionEnabled(false);
      expect(totalHits).toBeGreaterThan(1000);
      expect(totalDeaths).toBeGreaterThan(0);
      expect(totalRespawns).toBeGreaterThan(0);
      expect(msPerStep).toBeLessThan(1.0);
    });
  });

  describe('14e: Khu chờ 20x25, đồng hồ không cộng dồn countdown/warmup, tường dày mặt trong', () => {
    it('khu chờ đúng 20x25, điểm X ở (±47.5, 0), countdownTicks/warmupTicks không cộng dồn vào 600+25920', () => {
      expect(TLC_LEFT_WAIT_RECT).toEqual({ minX: -57.5, maxX: -37.5, minZ: -12.5, maxZ: 12.5 });
      expect(TLC_RIGHT_WAIT_RECT).toEqual({ minX: 37.5, maxX: 57.5, minZ: -12.5, maxZ: 12.5 });
      expect(TLC_RALLY_X).toBe(47.5);
      expect(TLC_WALL_HALF_THICKNESS).toBe(0.66);
      expect(TLC_FIGHTER_RADIUS).toBe(0.45);
      expect(TLC_WALL_CLEARANCE).toBeCloseTo(TLC_WALL_HALF_THICKNESS + TLC_FIGHTER_RADIUS, 9);

      const w = createWorld({
        seed: 77,
        config: { mode: 'theLucChien', countdownTicks: 180, warmupTicks: 900 },
        fighters: [
          { id: 0, teamId: 0, x: -TLC_RALLY_X, z: 0 },
          { id: 1, teamId: 1, x: TLC_RALLY_X, z: 0 },
        ],
      });
      expect(w.config.countdownTicks).toBe(0);
      expect(w.config.warmupTicks).toBe(0);
      expect(w.config.tlcWaitTicks).toBe(TLC_WAIT_TICKS);
      expect(w.config.tlcMatchTicks).toBe(TLC_MATCH_TICKS);
      expect(w.phase).toBe('tlcWait');
      expect(w.phaseTicksLeft).toBe(600);
      expect(TLC_WAIT_TICKS + TLC_MATCH_TICKS).toBe(26520);
    });

    it('mọi kiểu di chuyển/lướt giữ khoảng cách >= nửa độ dày tường + bán kính nhân vật từ tâm tường', () => {
      const w = createWorld({
        seed: 88,
        config: { mode: 'theLucChien', tlcWaitTicks: 0 },
        fighters: [
          // 0: main court near North wall & divider wall
          { id: 0, teamId: 0, x: -34, z: -18, characterId: 'thietThuong' },
          // 1: left wait zone near South & West outer walls
          { id: 1, teamId: 0, x: -53, z: -8, characterId: 'thietThuong' },
          // 2: right wait zone Quyền sư testing dashes straight against divider wall
          { id: 2, teamId: 1, x: 40, z: 8, characterId: 'quyenSu' },
          // 3: enemy target across East divider wall
          { id: 3, teamId: 0, x: 34, z: 8, characterId: 'thietThuong', maxHp: 5000, hp: 5000 },
          // 4: standing at South wall to test walking & sliding along gate pier
          { id: 4, teamId: 0, x: -37.5, z: 0, characterId: 'ninja' },
        ],
      });

      const minCenterWallClear = TLC_WALL_HALF_THICKNESS + TLC_FIGHTER_RADIUS; // 1.11m
      const mainWallCenterZ = TLC_MAIN_RECT.maxZ + TLC_WALL_HALF_THICKNESS; // 23.16
      const waitWallCenterX = TLC_RIGHT_WAIT_RECT.maxX + TLC_WALL_HALF_THICKNESS; // 58.16
      const waitWallCenterZ = TLC_RIGHT_WAIT_RECT.maxZ + TLC_WALL_HALF_THICKNESS; // 13.16

      // 1. Walk straight into Main North wall (-34, -30) and Wait West/North outer corner (-65, -20)
      run(w, 120, (t) =>
        t === 0
          ? [
              { actor: 0, type: 'move', x: -39, z: -30 },
              { actor: 1, type: 'move', x: -65, z: -20 },
              { actor: 2, type: 'target', targetId: 3, autoAttack: false },
              { actor: 2, type: 'skill', skillId: 'luot' },
              { actor: 4, type: 'move', x: -37.5, z: 10 },
            ]
          : [],
      );

      // Fighter 0 stops >= 1.11m from both Main North wall center (-23.16) and Divider center (-37.5)
      expect(mainWallCenterZ - Math.abs(w.fighters[0]!.z)).toBeGreaterThanOrEqual(minCenterWallClear - 1e-6);
      expect(Math.abs(w.fighters[0]!.x - -37.5)).toBeGreaterThanOrEqual(minCenterWallClear - 1e-6);
      expect(w.fighters[0]!.x).toBeGreaterThanOrEqual(TLC_MAIN_WALK_RECT.minX - 1e-6);

      // Fighter 1 in Wait Zone stays >= 1.11m from outer Wait wall centers (-58.16 and -13.16)
      expect(waitWallCenterX - Math.abs(w.fighters[1]!.x)).toBeGreaterThanOrEqual(minCenterWallClear - 1e-6);
      expect(waitWallCenterZ - Math.abs(w.fighters[1]!.z)).toBeGreaterThanOrEqual(minCenterWallClear - 1e-6);
      expect(w.fighters[1]!.x).toBeGreaterThanOrEqual(TLC_LEFT_WAIT_WALK_RECT.minX - 1e-6);

      // Fighter 2 dashing across East divider jamb never enters wall body (x >= 37.5 + 1.11 = 38.61)
      expect(w.fighters[2]!.x - 37.5).toBeGreaterThanOrEqual(minCenterWallClear - 1e-6);
      expect(w.fighters[2]!.x).toBeGreaterThanOrEqual(TLC_RIGHT_WAIT_WALK_RECT.minX - 1e-6);

      // Fighter 4 inside open gate corridor (-37.5, 0) commanded toward (-37.5, 10) slides out around jamb
      // and NEVER stands inside the gate pier stone body (|x + 37.5| >= 1.11 whenever |z| > 3.05)
      const f4 = w.fighters[4]!;
      const f4DividerDist = Math.abs(f4.x - -37.5);
      expect(
        f4DividerDist >= minCenterWallClear - 1e-6 || Math.abs(f4.z) <= TLC_GATE_PASS_HALF_Z + 1e-6,
      ).toBe(true);
      expect(TLC_OPEN_RECTS.length).toBe(5);
      expect(TLC_CLOSED_RECTS.length).toBe(3);
    });
  });
});

describe('16c: TLC = 9 phút thật ở tốc độ 0.8', () => {
  it('TLC_MATCH_TICKS = 540 s × 60 × 0.8', () => {
    expect(TLC_MATCH_TICKS).toBe(25920);
  });
});
