import { describe, expect, it } from 'vitest';
import {
  clearTamLoNavCache,
  createTamLoWorld,
  findFighter,
  hashWorld,
  isTamLoBodyClearAt,
  isTamLoSegmentClear,
  nearestTamLoWalkablePoint,
  resolveSegmentInArena,
  setTamLoNavStructures,
  step,
  stepTamLoWalk,
  TAM_LO_BUSHES,
  TAM_LO_FIRST_WAVE_TICKS,
  TAM_LO_STRUCTURES,
  tamLoNextWaypoint,
} from '../index';
import {
  TAM_LO_BOSS_PITS,
  TAM_LO_CAMPS,
  TAM_LO_GRID,
  TAM_LO_GRID_SIZE,
  isTamLoWalkableAt,
  isTamLoWallClass,
  tamLoCellCenter,
} from '../tamLo/mapGrid';
import type { World } from '../types';

function advanceCountdown(world: World): void {
  let guard = 0;
  while (world.phase === 'countdown' && guard < 400) {
    step(world, []);
    guard += 1;
  }
}

/** Find an interior wall cell `(wr, wc)` with body-clear ground on both opposite sides along Z or X. */
function findWalkablePairAcrossWallCell(): {
  wallX: number;
  wallZ: number;
  startX: number;
  startZ: number;
  destX: number;
  destZ: number;
} {
  for (let r = 80; r < 240; r += 2) {
    for (let c = 80; c < 240; c += 2) {
      if (!isTamLoWallClass(TAM_LO_GRID[r * TAM_LO_GRID_SIZE + c]!)) continue;
      const w = tamLoCellCenter(r, c);
      // Skip outer lanes or tiny pits; pick a moderate interior wall separating two open spaces ~12m apart
      for (const [dx, dz] of [
        [0, 1],
        [1, 0],
      ] as const) {
        let nearOk: { x: number; z: number } | null = null;
        for (let d = 1.0; d <= 3.0; d += 0.5) {
          const px = w.x - dx * d;
          const pz = w.z - dz * d;
          if (isTamLoBodyClearAt(px, pz)) {
            nearOk = { x: px, z: pz };
            break;
          }
        }
        if (!nearOk) continue;
        for (let d = 4.0; d <= 12.0; d += 0.5) {
          const qx = w.x + dx * d;
          const qz = w.z + dz * d;
          if (
            isTamLoBodyClearAt(qx, qz) &&
            !isTamLoSegmentClear(nearOk.x, nearOk.z, qx, qz) &&
            TAM_LO_STRUCTURES.every(
              (s) =>
                Math.hypot(nearOk!.x - s.x, nearOk!.z - s.z) > s.radius + 3 &&
                Math.hypot(qx - s.x, qz - s.z) > s.radius + 3,
            )
          ) {
            return {
              wallX: w.x,
              wallZ: w.z,
              startX: nearOk.x,
              startZ: nearOk.z,
              destX: qx,
              destZ: qz,
            };
          }
        }
      }
    }
  }
  throw new Error('Could not find suitable interior wall cell pair');
}

describe('17a Tam Lộ terrain collision, A* nav & pathing performance', () => {
  it('hero near a grid wall ordered across never steps on a wall over 120 ticks and arrives via detour within 600 ticks', () => {
    const pair = findWalkablePairAcrossWallCell();
    const world = createTamLoWorld({ seed: 17 });
    advanceCountdown(world);
    // Move other heroes cleanly aside so combat doesn't interfere
    for (const f of world.fighters) {
      if (f.id !== 0) {
        f.x = f.teamId === 0 ? -75 : 75;
        f.z = f.teamId === 0 ? -75 : 75;
      }
    }

    const f0 = findFighter(world, 0)!;
    f0.x = pair.startX;
    f0.z = pair.startZ;
    expect(isTamLoSegmentClear(f0.x, f0.z, pair.destX, pair.destZ)).toBe(false);

    step(world, [{ actor: 0, type: 'move', x: pair.destX, z: pair.destZ }]);

    let arrivedTick = -1;
    for (let t = 1; t <= 600; t += 1) {
      step(world, []);
      expect(isTamLoWalkableAt(f0.x, f0.z)).toBe(true);
      expect(isTamLoBodyClearAt(f0.x, f0.z)).toBe(true);
      if (t <= 120) {
        expect(isTamLoWalkableAt(f0.x, f0.z)).toBe(true);
      }
      if (arrivedTick < 0 && Math.hypot(f0.x - pair.destX, f0.z - pair.destZ) <= 0.5) {
        arrivedTick = t;
      }
    }

    expect(arrivedTick).toBeGreaterThan(0);
    expect(arrivedTick).toBeLessThanOrEqual(600);
  });

  // 21c: a blocked diagonal step now slides along the wall tangent (rotated step, full length up to 45° off)
  // instead of the bare X/Z component, so it keeps >= 85% of the step; still stops when nothing is free.
  it('walking slides along valid X or Z axis when blocked orthogonally, and stops when both axes are blocked', () => {
    // Scan 0.25m points to exercise real grid wall slide cases cleanly
    let testedXSlide = false;
    let testedZSlide = false;
    let testedFullStop = false;

    for (let x = -60; x <= 60 && !(testedXSlide && testedZSlide && testedFullStop); x += 0.5) {
      for (let z = -60; z <= 60 && !(testedXSlide && testedZSlide && testedFullStop); z += 0.5) {
        if (!isTamLoBodyClearAt(x, z)) continue;
        const stepSize = 0.12;
        if (!testedXSlide) {
          for (const sz of [stepSize, -stepSize]) {
            if (
              !isTamLoSegmentClear(x, z, x + stepSize, z + sz) &&
              isTamLoSegmentClear(x, z, x + stepSize, z)
            ) {
              const res = stepTamLoWalk(x, z, x + stepSize, z + sz);
              const moved = Math.hypot(res.x - x, res.z - z);
              expect(moved).toBeGreaterThanOrEqual(0.85 * Math.hypot(stepSize, sz));
              expect(res.x - x).toBeGreaterThan(0);
              expect(isTamLoSegmentClear(x, z, res.x, res.z)).toBe(true);
              testedXSlide = true;
              break;
            }
          }
        }
        if (!testedZSlide) {
          for (const sx of [stepSize, -stepSize]) {
            if (
              !isTamLoSegmentClear(x, z, x + sx, z + stepSize) &&
              !isTamLoSegmentClear(x, z, x + sx, z) &&
              isTamLoSegmentClear(x, z, x, z + stepSize)
            ) {
              const res = stepTamLoWalk(x, z, x + sx, z + stepSize);
              expect(res.z - z).toBeGreaterThan(0);
              expect(isTamLoSegmentClear(x, z, res.x, res.z)).toBe(true);
              testedZSlide = true;
              break;
            }
          }
        }
        if (!testedFullStop) {
          for (const sx of [stepSize, -stepSize]) {
            for (const sz of [stepSize, -stepSize]) {
              if (
                !isTamLoSegmentClear(x, z, x + sx, z + sz) &&
                !isTamLoSegmentClear(x, z, x + sx, z) &&
                !isTamLoSegmentClear(x, z, x, z + sz)
              ) {
                const res = stepTamLoWalk(x, z, x + sx, z + sz);
                expect(res.x).toBe(x);
                expect(res.z).toBe(z);
                testedFullStop = true;
                break;
              }
            }
            if (testedFullStop) break;
          }
        }
      }
    }

    expect(testedXSlide).toBe(true);
    expect(testedZSlide).toBe(true);
    expect(testedFullStop).toBe(true);
  });

  it('dashes into a wall stop strictly in front of the wall without crossing it', () => {
    const pair = findWalkablePairAcrossWallCell();
    const world = createTamLoWorld({
      seed: 19,
      players: [{ name: 'DashHero', teamId: 0, characterId: 'thietThuong' }],
    });
    advanceCountdown(world);
    for (const f of world.fighters) {
      if (f.id !== 0 && f.id !== 5) {
        f.x = f.teamId === 0 ? -75 : 75;
        f.z = f.teamId === 0 ? -75 : 75;
      }
    }
    const f0 = findFighter(world, 0)!;
    const f5 = findFighter(world, 5)!;
    f0.x = pair.startX;
    f0.z = pair.startZ;
    // Place target within 9m across the wall so luot (range 10m) tries to dash straight through the wall
    const ddx = pair.destX - pair.startX;
    const ddz = pair.destZ - pair.startZ;
    const dLen = Math.hypot(ddx, ddz);
    const dashTargetX = dLen <= 8 ? pair.destX : pair.startX + (ddx / dLen) * 8;
    const dashTargetZ = dLen <= 8 ? pair.destZ : pair.startZ + (ddz / dLen) * 8;
    const clearDest = isTamLoBodyClearAt(dashTargetX, dashTargetZ)
      ? { x: dashTargetX, z: dashTargetZ }
      : { x: pair.destX, z: pair.destZ };
    f5.x = clearDest.x;
    f5.z = clearDest.z;

    // 1. Direct segment trace stops before wall
    const traced = resolveSegmentInArena(
      f0.x,
      f0.z,
      f5.x,
      f5.z,
      world.config,
      true,
      world.structures,
    );
    expect(isTamLoBodyClearAt(traced.x, traced.z)).toBe(true);
    expect(isTamLoSegmentClear(f0.x, f0.z, traced.x, traced.z)).toBe(true);
    expect(Math.hypot(traced.x - f5.x, traced.z - f5.z)).toBeGreaterThan(1.0);

    // 2. Real in-world dash skill ('luot') stops before wall and stays clear
    if (Math.hypot(f5.x - f0.x, f5.z - f0.z) <= 10) {
      step(world, [
        { actor: 0, type: 'target', targetId: 5, autoAttack: false },
        { actor: 0, type: 'skill', skillId: 'luot' },
      ]);
      for (let t = 0; t < 25; t += 1) {
        step(world, []);
        expect(isTamLoWalkableAt(f0.x, f0.z)).toBe(true);
        expect(isTamLoBodyClearAt(f0.x, f0.z)).toBe(true);
      }
      expect(isTamLoSegmentClear(pair.startX, pair.startZ, f0.x, f0.z)).toBe(true);
      expect(Math.hypot(f0.x - f5.x, f0.z - f5.z)).toBeGreaterThan(1.0);
    }
  });

  it('tamLoNextWaypoint returns clear target directly, detours around walls cleanly, snaps wall goals, and is deterministic across cache clears', () => {
    // Terrain-only checks: no structure circles registered (21c adds them per world step).
    setTamLoNavStructures([]);
    // Line-of-sight clear returns exact destination
    const clearWp = tamLoNextWaypoint(-60, -60, -52, -52);
    expect(clearWp).toEqual({ x: -52, z: -52 });

    // Behind a wall returns intermediate waypoint with clear straight segment to waypoint
    const pair = findWalkablePairAcrossWallCell();
    const first = tamLoNextWaypoint(pair.startX, pair.startZ, pair.destX, pair.destZ);
    expect(first).not.toEqual({ x: pair.destX, z: pair.destZ });
    expect(isTamLoBodyClearAt(first.x, first.z)).toBe(true);
    expect(isTamLoSegmentClear(pair.startX, pair.startZ, first.x, first.z)).toBe(true);

    // Determinism across cache clear + multiple goals (camps, boss pits, bushes)
    const queries: readonly [number, number, number, number][] = [
      [pair.startX, pair.startZ, pair.destX, pair.destZ],
      [-70, -70, TAM_LO_CAMPS[0]!.x, TAM_LO_CAMPS[0]!.z],
      [-70, -70, TAM_LO_BOSS_PITS[0]!.x, TAM_LO_BOSS_PITS[0]!.z],
      [-60, 0, TAM_LO_BUSHES[0]!.circles[0]!.x, TAM_LO_BUSHES[0]!.circles[0]!.z],
    ];
    clearTamLoNavCache();
    const pass1 = queries.map(([ax, az, bx, bz]) => tamLoNextWaypoint(ax, az, bx, bz));
    clearTamLoNavCache();
    const pass2 = queries.map(([ax, az, bx, bz]) => tamLoNextWaypoint(ax, az, bx, bz));
    expect(pass2).toEqual(pass1);

    // Target inside a wall snaps to nearest walkable point
    const snapped = nearestTamLoWalkablePoint(pair.wallX, pair.wallZ);
    expect(isTamLoBodyClearAt(snapped.x, snapped.z)).toBe(true);
    const wpToWall = tamLoNextWaypoint(pair.startX, pair.startZ, pair.wallX, pair.wallZ);
    expect(isTamLoBodyClearAt(wpToWall.x, wpToWall.z)).toBe(true);

    // Full sim world hash matches with mid-run cache clear
    const wA = createTamLoWorld({ seed: 303 });
    const wB = createTamLoWorld({ seed: 303 });
    advanceCountdown(wA);
    advanceCountdown(wB);
    findFighter(wA, 0)!.x = pair.startX;
    findFighter(wA, 0)!.z = pair.startZ;
    findFighter(wB, 0)!.x = pair.startX;
    findFighter(wB, 0)!.z = pair.startZ;
    step(wA, [{ actor: 0, type: 'move', x: pair.destX, z: pair.destZ }]);
    step(wB, [{ actor: 0, type: 'move', x: pair.destX, z: pair.destZ }]);
    for (let t = 0; t < 180; t += 1) {
      step(wA, []);
      if (t % 25 === 0) clearTamLoNavCache();
      step(wB, []);
    }
    expect(hashWorld(wA)).toBe(hashWorld(wB));
  });

  it('minions spawned from Nexus march down all 3 lanes cleanly without entering terrain walls', () => {
    const world = createTamLoWorld({ seed: 88 });
    advanceCountdown(world);
    // Destroy red minions/give red structures high HP? Even simpler: kill enemy minions each tick
    // so Team 0 minions march unobstructed along top, mid, and bot right up to enemy outer towers.
    const seenLaneReach = new Set<string>();
    for (let t = 0; t < TAM_LO_FIRST_WAVE_TICKS + 3200; t += 1) {
      for (const m of world.minions) {
        if (m.teamId === 1) m.hp = 0;
        if (m.teamId === 0 && m.hp > 0) {
          expect(isTamLoBodyClearAt(m.x, m.z)).toBe(true);
          const redOuter = world.structures.find(
            (s) => s.teamId === 1 && s.lane === m.lane && s.tier === 'outer',
          )!;
          if (Math.hypot(m.x - redOuter.x, m.z - redOuter.z) <= 8.5) {
            seenLaneReach.add(m.lane);
          }
        }
      }
      step(world, []);
      if (seenLaneReach.size === 3) break;
    }
    expect(seenLaneReach.has('top')).toBe(true);
    expect(seenLaneReach.has('mid')).toBe(true);
    expect(seenLaneReach.has('bot')).toBe(true);
  });

  it('performance: 10 heroes moving cross-jungle + full 3-lane minion wave runs 600 ticks under CI 6ms/step threshold', () => {
    const world = createTamLoWorld({ seed: 5150 });
    advanceCountdown(world);
    while (world.minions.length < 30) {
      step(world, []);
    }

    const targets = [
      ...TAM_LO_CAMPS,
      ...TAM_LO_BOSS_PITS,
      { x: -35, z: 35 },
      { x: 35, z: -35 },
      { x: -45, z: 12 },
      { x: 45, z: -12 },
    ];

    let peakMinions = 0;
    const t0 = performance.now();
    for (let t = 0; t < 600; t += 1) {
      const cmds =
        t % 150 === 0
          ? world.fighters.map((f, idx) => {
              const dst = targets[(idx + Math.floor(t / 150) * 3) % targets.length]!;
              return { actor: f.id, type: 'move' as const, x: dst.x, z: dst.z };
            })
          : [];
      step(world, cmds);
      if (world.minions.length > peakMinions) peakMinions = world.minions.length;
    }
    const elapsedMs = performance.now() - t0;
    const avgMsPerStep = elapsedMs / 600;
    console.log(
      `[tamLo nav perf] steps=600 totalMs=${elapsedMs.toFixed(1)} avgMsPerStep=${avgMsPerStep.toFixed(4)} peakMinions=${peakMinions}`,
    );

    expect(peakMinions).toBeGreaterThanOrEqual(30);
    expect(avgMsPerStep).toBeLessThanOrEqual(6);
  });
});
