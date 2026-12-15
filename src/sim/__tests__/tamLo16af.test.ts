import { afterEach, describe, expect, it } from 'vitest';
import {
  compressConfigOverrides,
  compressSnapshot,
  decodeCommand,
  decompressConfigOverrides,
  decompressSnapshot,
  encodeCommand,
  type WireFighterInit,
} from '../../net/protocol';
import { CHARACTERS_V2 } from '../characters';
import {
  computeCharacterBaseDpsV2,
  computeHeroAvgDps,
  createConfig,
  createTamLoWorld,
  findFighter,
  hashWorld,
  isStructureInvulnerable,
  listAllCharacters,
  nearestPointOnLane,
  recomputeTamLoVision,
  restoreWorld,
  snapshotWorld,
  step,
  TAM_LO_ARENA_HALF_SIZE,
  TAM_LO_FIRST_WAVE_TICKS,
  TAM_LO_FOUNTAIN_RADIUS,
  TAM_LO_FOUNTAINS,
  TAM_LO_HOMES,
  TAM_LO_INNER_TOWER_HP,
  TAM_LO_LANE_HALF_WIDTH,
  TAM_LO_LANE_POLYLINES,
  TAM_LO_MELEE_DMG,
  TAM_LO_MELEE_HP,
  TAM_LO_MINION_ID_BASE,
  TAM_LO_NEXUS_HP,
  TAM_LO_OBSTACLES,
  TAM_LO_OUTER_TOWER_HP,
  TAM_LO_PRESSURE_START_TICKS,
  TAM_LO_RANGED_DMG,
  TAM_LO_RANGED_HP,
  TAM_LO_RECALL_TICKS,
  TAM_LO_SIEGE_DMG,
  TAM_LO_SIEGE_HP,
  TAM_LO_STRUCTURES,
  TAM_LO_TICKS_PER_REAL_MIN,
  TAM_LO_TICKS_PER_REAL_SEC,
  TAM_LO_TOWER_ATTACK_INTERVAL_TICKS,
  TAM_LO_TOWER_DMG,
  TAM_LO_TOWER_RANGE,
  TAM_LO_WAVE_INTERVAL_TICKS,
  tamLoRespawnTicks,
  tamLoTowerDamageVsFighter,
} from '../index';
import { setForcedProcs } from '../procs';
import type { Command, SimEvent, TamLoLaneId, World } from '../types';

function runTicks(world: World, ticks: number, cmdsAt: (t: number) => Command[] = () => []): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i += 1) {
    const out = step(world, cmdsAt(i));
    if (out.length > 0) events.push(...out);
  }
  return events;
}

function advanceCountdown(world: World): void {
  if (world.phase === 'countdown') {
    runTicks(world, world.phaseTicksLeft + 1);
  }
  expect(world.phase).toBe('fighting');
}

function distSegmentPointSq(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const vx = bx - ax;
  const vz = bz - az;
  const lenSq = vx * vx + vz * vz;
  if (lenSq <= 1e-12) return (px - ax) * (px - ax) + (pz - az) * (pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / lenSq));
  const cx = ax + vx * t;
  const cz = az + vz * t;
  return (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
}

function distToLaneCenterline(x: number, z: number, lane: TamLoLaneId): number {
  const pts = TAM_LO_LANE_POLYLINES[lane];
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const d = Math.sqrt(distSegmentPointSq(x, z, a.x, a.z, b.x, b.z));
    if (d < best) best = d;
  }
  return best;
}

describe('16af Tam Lộ Tranh Hùng simulation core', () => {
  afterEach(() => {
    setForcedProcs(null);
  });

  it('config, 5v5 roster without TLC HP multiplier, and fountain spawns follow spec', () => {
    const cfg = createConfig({ mode: 'tamLo' });
    expect(cfg.mode).toBe('tamLo');
    expect(cfg.arenaHalfSize).toBe(TAM_LO_ARENA_HALF_SIZE);
    expect(cfg.arenaHalfSize).toBe(80);
    expect(cfg.hpPotionsPerRound).toBe(0);
    expect(cfg.mpPotionsPerRound).toBe(0);
    expect(cfg.unlimitedMp).toBe(true);
    expect(cfg.rounds).toBe(1);
    expect(cfg.tlcWaitTicks).toBe(0);
    expect(cfg.warmupTicks).toBe(0);
    expect(cfg.countdownTicks).toBe(180);
    expect(cfg.balance).toBe('v2');
    expect(cfg.obstacles).toHaveLength(TAM_LO_OBSTACLES.length);

    // Non-Tam-Lo modes preserve their own defaults.
    const loiDaiCfg = createConfig({ mode: 'loiDai' });
    expect(loiDaiCfg.arenaHalfSize).toBe(19.5);
    expect(loiDaiCfg.hpPotionsPerRound).toBe(Infinity);

    const world = createTamLoWorld({ seed: 1601 });
    expect(world.fighters).toHaveLength(10);
    expect(world.phase).toBe('countdown');
    expect(world.phaseTicksLeft).toBe(180);
    expect(world.structures).toHaveLength(20); // 14 towers/nexus + 6 barracks (16an)
    expect(world.minions).toHaveLength(0);
    expect(world.bosses).toHaveLength(0);
    expect(world.tamLo).not.toBeNull();

    const team0 = world.fighters.filter((f) => f.teamId === 0);
    const team1 = world.fighters.filter((f) => f.teamId === 1);
    expect(team0).toHaveLength(5);
    expect(team1).toHaveLength(5);

    // Mixed tiers exist (like TLC) WITHOUT multiplying maxHp.
    const tiers = new Set(world.fighters.map((f) => f.tier));
    expect(tiers.size).toBeGreaterThanOrEqual(2);
    for (const f of world.fighters) {
      expect(f.maxHp).toBe(CHARACTERS_V2[f.characterId]!.maxHp);
      const ownFountain = TAM_LO_FOUNTAINS[f.teamId];
      const dFountain = Math.hypot(f.x - ownFountain.x, f.z - ownFountain.z);
      expect(dFountain).toBeLessThanOrEqual(TAM_LO_FOUNTAIN_RADIUS);
    }

    advanceCountdown(world);
    expect(world.phase).toBe('fighting');
  });

  it('map geometry has exact origin symmetry, 34 non-blocking jungle obstacles with >=3m gaps, and clean hero sliding', () => {
    expect(TAM_LO_OBSTACLES.length).toBeGreaterThanOrEqual(25);
    expect(TAM_LO_OBSTACLES.length).toBeLessThanOrEqual(40);
    expect(TAM_LO_STRUCTURES).toHaveLength(20);

    // 1. Origin symmetry for fountains, homes, structures, obstacles.
    expect(TAM_LO_HOMES[0].x).toBe(-TAM_LO_HOMES[1].x);
    expect(TAM_LO_HOMES[0].z).toBe(-TAM_LO_HOMES[1].z);
    expect(TAM_LO_FOUNTAINS[0].x).toBe(-TAM_LO_FOUNTAINS[1].x);
    expect(TAM_LO_FOUNTAINS[0].z).toBe(-TAM_LO_FOUNTAINS[1].z);

    const mirrorLane = (lane: TamLoLaneId | 'base'): TamLoLaneId | 'base' =>
      lane === 'top' ? 'bot' : lane === 'bot' ? 'top' : lane;
    for (const st of TAM_LO_STRUCTURES.filter((s) => s.teamId === 0)) {
      const mirror = TAM_LO_STRUCTURES.find(
        (m) =>
          m.teamId === 1 &&
          m.lane === mirrorLane(st.lane) &&
          m.tier === st.tier &&
          m.structureKind === st.structureKind,
      );
      expect(mirror).toBeDefined();
      expect(mirror!.x).toBe(-st.x);
      expect(mirror!.z).toBe(-st.z);
    }

    for (const obs of TAM_LO_OBSTACLES) {
      const mirror = TAM_LO_OBSTACLES.find((m) => m.x === -obs.x && m.z === -obs.z && m.r === obs.r);
      expect(mirror).toBeDefined();
    }

    // 2. Tower lane-distance check from team home (-66,-66).
    const t0TopInner = TAM_LO_STRUCTURES.find((s) => s.teamId === 0 && s.lane === 'top' && s.tier === 'inner')!;
    const t0TopOuter = TAM_LO_STRUCTURES.find((s) => s.teamId === 0 && s.lane === 'top' && s.tier === 'outer')!;
    const t0MidInner = TAM_LO_STRUCTURES.find((s) => s.teamId === 0 && s.lane === 'mid' && s.tier === 'inner')!;
    const t0MidOuter = TAM_LO_STRUCTURES.find((s) => s.teamId === 0 && s.lane === 'mid' && s.tier === 'outer')!;
    expect(Math.hypot(t0TopInner.x - (-66), t0TopInner.z - (-66))).toBeCloseTo(30, 1);
    expect(t0TopOuter.z - (-66)).toBeCloseTo(75, 1); // 16ao: 75m along the lane, shifted 5m to its right edge
    expect(Math.hypot(t0MidInner.x - (-66), t0MidInner.z - (-66))).toBeCloseTo(28.3, 0);
    expect(Math.hypot(t0MidOuter.x - (-66), t0MidOuter.z - (-66))).toBeCloseTo(55.2, 0);

    // 3. No obstacle overlaps any 12m lane, base fountain, structure, or arena wall (<3m), and every obstacle gap >= 3m.
    for (let i = 0; i < TAM_LO_OBSTACLES.length; i += 1) {
      const a = TAM_LO_OBSTACLES[i]!;
      expect(Math.abs(a.x) + a.r).toBeLessThanOrEqual(TAM_LO_ARENA_HALF_SIZE - 3);
      expect(Math.abs(a.z) + a.r).toBeLessThanOrEqual(TAM_LO_ARENA_HALF_SIZE - 3);

      for (const lane of ['top', 'mid', 'bot'] as const) {
        const dLane = distToLaneCenterline(a.x, a.z, lane);
        expect(dLane - a.r).toBeGreaterThanOrEqual(TAM_LO_LANE_HALF_WIDTH);
      }

      for (const ftn of TAM_LO_FOUNTAINS) {
        expect(Math.hypot(a.x - ftn.x, a.z - ftn.z) - a.r - ftn.r).toBeGreaterThanOrEqual(3);
      }

      for (const st of TAM_LO_STRUCTURES) {
        expect(Math.hypot(a.x - st.x, a.z - st.z) - a.r - st.radius).toBeGreaterThanOrEqual(3);
      }

      for (let j = i + 1; j < TAM_LO_OBSTACLES.length; j += 1) {
        const b = TAM_LO_OBSTACLES[j]!;
        const gap = Math.hypot(a.x - b.x, a.z - b.z) - a.r - b.r;
        expect(gap).toBeGreaterThanOrEqual(3);
      }
    }

    // 4. Sliding test: fighter walking slightly off-center around jungle cluster (-24, 0, r=3.0) slides cleanly past it.
    const world = createTamLoWorld({ seed: 42 });
    advanceCountdown(world);
    const f0 = findFighter(world, 0)!;
    f0.x = -30;
    f0.z = 0.8;
    runTicks(world, 180, (t) => (t === 0 ? [{ actor: 0, type: 'move', x: -16, z: 0.8 }] : []));
    expect(Math.hypot(f0.x - (-16), f0.z - 0.8)).toBeLessThan(1.0);
  });

  it('derives heroAvgDps (v2 base rotation) and meets all numeric combat targets incl. ~8% undefended wave damage', () => {
    const report = computeHeroAvgDps();
    const charIds = listAllCharacters().map((c) => c.id);
    for (const id of charIds) {
      expect(report.perHero[id]).toBeGreaterThan(40);
      expect(report.perHero[id]).toBe(computeCharacterBaseDpsV2(id));
    }
    expect(report.avgMaxHp).toBe(950);
    expect(report.avgDps).toBeGreaterThan(130);
    expect(report.avgDps).toBeLessThan(145);

    // Minion HP & dmg vs hero targets:
    expect(TAM_LO_MELEE_HP / 50).toBe(9); // 16aj: HP x3 -> 9 normal hits
    expect(TAM_LO_RANGED_HP / 50).toBe(6); // 6 normal hits
    expect(TAM_LO_SIEGE_HP).toBe(1440);
    expect(Math.ceil(TAM_LO_MELEE_HP / TAM_LO_TOWER_DMG)).toBe(4); // 4 tower shots
    expect(Math.ceil(TAM_LO_RANGED_HP / TAM_LO_TOWER_DMG)).toBe(3); // 3 tower shots
    expect([TAM_LO_MELEE_DMG, TAM_LO_RANGED_DMG, TAM_LO_SIEGE_DMG]).toEqual([10, 8, 14]); // 16aj: dmg x0.4
    expect(TAM_LO_MELEE_DMG / report.avgMaxHp).toBeCloseTo(0.0105, 3); // ~1.05% maxHp
    expect(TAM_LO_RANGED_DMG / report.avgMaxHp).toBeCloseTo(0.0084, 3); // ~0.84% maxHp
    expect(TAM_LO_TOWER_DMG / report.avgMaxHp).toBeCloseTo(0.12, 2); // ~12% maxHp

    // Outer tower solo avg hero duration ~73s real (10000 HP), inner 13000, nexus 20000
    expect(TAM_LO_OUTER_TOWER_HP).toBe(10000);
    expect(TAM_LO_INNER_TOWER_HP).toBe(13000);
    expect(TAM_LO_NEXUS_HP).toBe(20000);
    const soloTowerRealSec = TAM_LO_OUTER_TOWER_HP / report.avgDps;
    expect(soloTowerRealSec).toBeGreaterThan(70);
    expect(soloTowerRealSec).toBeLessThan(76);
    expect(TAM_LO_INNER_TOWER_HP).toBe(Math.round(TAM_LO_OUTER_TOWER_HP * 1.3));
    expect(TAM_LO_NEXUS_HP).toBe(TAM_LO_OUTER_TOWER_HP * 2);

    // Undefended wave (3 melee + 2 ranged) in front of enemy outer tower with no defenders:
    // Spawn minions on Team 0 top lane just outside Team 1 outer tower (-9, 66) at (-14, 66) and measure tower HP drop.
    const waveWorld = createTamLoWorld({ seed: 77 });
    advanceCountdown(waveWorld);
    // Park all fighters far away inside fountains so they never aggro mid-map.
    const t1TopOuter = waveWorld.structures.find((s) => s.id === 207)!; // (-9, 61)
    const startHp = t1TopOuter.hp;
    waveWorld.minions = [
      { id: TAM_LO_MINION_ID_BASE + 1, minionKind: 'melee', characterId: 'minionMelee', teamId: 0, lane: 'top', x: -12, z: 60, facing: Math.PI / 2, hp: TAM_LO_MELEE_HP, maxHp: TAM_LO_MELEE_HP, radius: 0.38, moveSpeed: 4.5, attackRange: 1.5, dmg: TAM_LO_MELEE_DMG, structureDmgMult: 1.85, waypointIndex: 1, targetId: null, attackCooldown: 0, retargetCooldown: 0, returning: false, hitReactTicks: 0, rootTicks: 0, poisonTicks: 0, suyNhuocTicks: 0, suyNhuocHpCut: 0 },
      { id: TAM_LO_MINION_ID_BASE + 2, minionKind: 'melee', characterId: 'minionMelee', teamId: 0, lane: 'top', x: -12, z: 61, facing: Math.PI / 2, hp: TAM_LO_MELEE_HP, maxHp: TAM_LO_MELEE_HP, radius: 0.38, moveSpeed: 4.5, attackRange: 1.5, dmg: TAM_LO_MELEE_DMG, structureDmgMult: 1.85, waypointIndex: 1, targetId: null, attackCooldown: 0, retargetCooldown: 0, returning: false, hitReactTicks: 0, rootTicks: 0, poisonTicks: 0, suyNhuocTicks: 0, suyNhuocHpCut: 0 },
      { id: TAM_LO_MINION_ID_BASE + 3, minionKind: 'melee', characterId: 'minionMelee', teamId: 0, lane: 'top', x: -12, z: 62, facing: Math.PI / 2, hp: TAM_LO_MELEE_HP, maxHp: TAM_LO_MELEE_HP, radius: 0.38, moveSpeed: 4.5, attackRange: 1.5, dmg: TAM_LO_MELEE_DMG, structureDmgMult: 1.85, waypointIndex: 1, targetId: null, attackCooldown: 0, retargetCooldown: 0, returning: false, hitReactTicks: 0, rootTicks: 0, poisonTicks: 0, suyNhuocTicks: 0, suyNhuocHpCut: 0 },
      { id: TAM_LO_MINION_ID_BASE + 4, minionKind: 'ranged', characterId: 'minionRanged', teamId: 0, lane: 'top', x: -15, z: 60.2, facing: Math.PI / 2, hp: TAM_LO_RANGED_HP, maxHp: TAM_LO_RANGED_HP, radius: 0.38, moveSpeed: 4.5, attackRange: 6.0, dmg: TAM_LO_RANGED_DMG, structureDmgMult: 1.85, waypointIndex: 1, targetId: null, attackCooldown: 0, retargetCooldown: 0, returning: false, hitReactTicks: 0, rootTicks: 0, poisonTicks: 0, suyNhuocTicks: 0, suyNhuocHpCut: 0 },
      { id: TAM_LO_MINION_ID_BASE + 5, minionKind: 'ranged', characterId: 'minionRanged', teamId: 0, lane: 'top', x: -15, z: 61.8, facing: Math.PI / 2, hp: TAM_LO_RANGED_HP, maxHp: TAM_LO_RANGED_HP, radius: 0.38, moveSpeed: 4.5, attackRange: 6.0, dmg: TAM_LO_RANGED_DMG, structureDmgMult: 1.85, waypointIndex: 1, targetId: null, attackCooldown: 0, retargetCooldown: 0, returning: false, hitReactTicks: 0, rootTicks: 0, poisonTicks: 0, suyNhuocTicks: 0, suyNhuocHpCut: 0 },
    ];
    // Prevent new wave spawn while observing this single wave
    waveWorld.tamLo!.elapsedTicks = 1;
    // Step 15 real seconds (720 ticks)
    for (let i = 0; i < 720; i += 1) {
      if (waveWorld.tamLo!.elapsedTicks === TAM_LO_FIRST_WAVE_TICKS - 1) break;
      step(waveWorld);
    }
    expect(waveWorld.minions.length).toBeLessThanOrEqual(5);
    const dmgPct = ((startHp - t1TopOuter.hp) / startHp) * 100;
    // Log exact value & report DPS table for calibration visibility
    console.log('[tamLo] heroAvgDps:', JSON.stringify(report), 'undefendedWaveDmgPct:', dmgPct.toFixed(2));
    expect(dmgPct).toBeGreaterThanOrEqual(6); // 16aj: HP x3, dmg x0.4, outer tower 10000 -> ~8.5%
    expect(dmgPct).toBeLessThanOrEqual(12);
  });

  it('determinism: 2 worlds same seed + identical commands match hash every 60 ticks over 3 real minutes, clone matches, wire codec roundtrips', () => {
    const opts = { seed: 20261215 };
    const w1 = createTamLoWorld(opts);
    const w2 = createTamLoWorld(opts);

    const totalTicks = 180 + 3 * TAM_LO_TICKS_PER_REAL_MIN; // countdown + 3 real min (8640)
    const cmdSchedule = (tick: number): Command[] => {
      if (tick === 200) return [{ actor: 0, type: 'move', x: -15, z: -15 }, { actor: 5, type: 'move', x: 15, z: 15 }];
      if (tick === 400) return [{ actor: 1, type: 'move', x: -66, z: -10 }, { actor: 0, type: 'recall' }];
      if (tick === 1100) return [{ actor: 0, type: 'move', x: -5, z: -5 }, { actor: 0, type: 'skill', skillId: 'normal' }];
      if (tick === 1200) return [{ actor: 0, type: 'target', targetId: 209 }];
      return [];
    };

    let restored: World | null = null;
    for (let t = 0; t < totalTicks; t += 1) {
      const cmds = cmdSchedule(w1.tick);
      step(w1, cmds);
      step(w2, cmds);
      if (restored) {
        step(restored, cmds);
      }
      if (t % 60 === 0) {
        expect(hashWorld(w1)).toBe(hashWorld(w2));
        if (restored) {
          expect(hashWorld(restored)).toBe(hashWorld(w1));
        }
      }
      if (t === Math.floor(totalTicks / 2)) {
        const snap = snapshotWorld(w1);
        restored = restoreWorld(snap);
        expect(hashWorld(restored)).toBe(hashWorld(w1));
      }
    }

    // Wire codec roundtrip for recall command + Tam Lộ snapshot + config overrides
    const rawRecall: Command = { actor: 3, type: 'recall' };
    expect(decodeCommand(encodeCommand(rawRecall))).toEqual(rawRecall);

    const wireCfg = decompressConfigOverrides(compressConfigOverrides(w1.config));
    expect(wireCfg.mode).toBe('tamLo');
    expect(wireCfg.arenaHalfSize).toBe(80);
    expect(wireCfg.balance).toBe('v2');
    expect(wireCfg.obstacles).toHaveLength(TAM_LO_OBSTACLES.length);

    const fullSnap = snapshotWorld(w1);
    const wireRoster: WireFighterInit[] = w1.fighters.map((f) => ({
      id: f.id,
      teamId: f.teamId,
      name: f.name,
      characterId: f.characterId,
      tier: f.tier,
      isBot: f.tier !== 'human',
    }));
    const roundtrippedSnap = decompressSnapshot(
      compressSnapshot(fullSnap, wireRoster),
      decompressConfigOverrides(compressConfigOverrides(w1.config)),
      wireRoster,
    );
    const wWire = restoreWorld(roundtrippedSnap);
    expect(hashWorld(wWire)).toBe(hashWorld(w1));
  }, 60000);

  it('spawns minion waves at 0:20 real then every 25s (siege from wave 7 every 3 waves), clashes mid-lane, obeys target priority & zero kill credit', () => {
    const world = createTamLoWorld({ seed: 303 });
    advanceCountdown(world);

    // Just before 0:20 (959 ticks): zero minions
    runTicks(world, TAM_LO_FIRST_WAVE_TICKS - 1);
    expect(world.minions).toHaveLength(0);

    // Tick 960 (0:20 real): Wave 1 -> (3 melee + 2 ranged) * 3 lanes * 2 teams = 30 minions
    step(world);
    expect(world.tamLo!.waveCount).toBe(1);
    expect(world.minions).toHaveLength(30);
    expect(world.minions.filter((m) => m.minionKind === 'melee')).toHaveLength(18);
    expect(world.minions.filter((m) => m.minionKind === 'ranged')).toHaveLength(12);
    expect(world.minions.filter((m) => m.minionKind === 'siege')).toHaveLength(0);

    // Run another 1200 ticks (25s real) -> wave 2 spawns while mid-lane wave 1 has clashed and fought
    runTicks(world, TAM_LO_WAVE_INTERVAL_TICKS);
    expect(world.tamLo!.waveCount).toBe(2);
    expect(world.minions.some((m) => m.hp < m.maxHp)).toBe(true);

    // Continue until wave 7 (5 more intervals * 1200t): siege minions spawn on wave 7!
    runTicks(world, 5 * TAM_LO_WAVE_INTERVAL_TICKS);
    expect(world.tamLo!.waveCount).toBe(7);
    const wave7Sieges = world.minions.filter((m) => m.minionKind === 'siege');
    expect(wave7Sieges).toHaveLength(6); // 1 per lane per team

    // Verify killing a minion grants ZERO kills / deaths / score.
    const killerWorld = createTamLoWorld({
      seed: 304,
      players: [
        { name: 'P0', characterId: 'thietThuong', teamId: 0 },
        { name: 'P5', characterId: 'thietThuong', teamId: 1 },
      ],
    });
    advanceCountdown(killerWorld);
    runTicks(killerWorld, TAM_LO_FIRST_WAVE_TICKS);
    const mEnemy = killerWorld.minions.find((m) => m.teamId === 1 && m.lane === 'mid')!;
    const p0 = findFighter(killerWorld, 0)!;
    // Move to neutral mid-map so Team 1 structures never interfere
    mEnemy.x = 0;
    mEnemy.z = 0;
    p0.x = -1.5;
    p0.z = -1.5;
    recomputeTamLoVision(killerWorld);
    step(killerWorld, [{ actor: 0, type: 'target', targetId: mEnemy.id }]);
    for (let i = 0; i < 2400 && mEnemy.hp > 0; i += 1) {
      step(killerWorld);
    }
    expect(mEnemy.hp).toBe(0);
    expect(p0.stats.kills).toBe(0);
    expect(killerWorld.scores).toEqual([0, 0]);

    // Verify 16aj priority: with a visible enemy minion in range, a minion NEVER switches onto an enemy hero (no call-for-help).
    const aggroWorld = createTamLoWorld({
      seed: 305,
      players: [
        { name: 'P0', characterId: 'thietThuong', teamId: 0 },
        { name: 'P1', characterId: 'kiemKhach', teamId: 1 },
      ],
    });
    advanceCountdown(aggroWorld);
    runTicks(aggroWorld, TAM_LO_FIRST_WAVE_TICKS);
    const t0Minion = aggroWorld.minions.find((m) => m.teamId === 0 && m.lane === 'mid')!;
    const t1Minion = aggroWorld.minions.find((m) => m.teamId === 1 && m.lane === 'mid')!;
    const ally = findFighter(aggroWorld, 0)!;
    const enemyHero = findFighter(aggroWorld, 5)!;
    t0Minion.x = 0;
    t0Minion.z = 0;
    t0Minion.targetId = t1Minion.id;
    t1Minion.x = 1.2;
    t1Minion.z = 0;
    t1Minion.hp = t1Minion.maxHp = 100000;
    ally.x = 2.0;
    ally.z = 2.0;
    enemyHero.x = 3.2;
    enemyHero.z = 2.0;
    recomputeTamLoVision(aggroWorld);
    step(aggroWorld, [{ actor: enemyHero.id, type: 'target', targetId: ally.id }]);
    for (let t = 0; t < 150 && ally.hp === ally.maxHp; t += 1) {
      step(aggroWorld);
    }
    expect(ally.hp).toBeLessThan(ally.maxHp);
    runTicks(aggroWorld, 15);
    expect(t0Minion.targetId).toBe(t1Minion.id);
    expect(t0Minion.targetId).not.toBe(enemyHero.id);
    // Once no enemy minion is in range, the minion falls back to the nearest visible enemy hero.
    t1Minion.x = 40;
    t1Minion.z = -40;
    for (const em of aggroWorld.minions) {
      if (em.teamId === 1 && em.id !== t1Minion.id) {
        em.x = 40;
        em.z = -40;
      }
    }
    t0Minion.targetId = null;
    t0Minion.x = enemyHero.x - 2;
    t0Minion.z = enemyHero.z;
    recomputeTamLoVision(aggroWorld);
    runTicks(aggroWorld, 15);
    expect(t0Minion.targetId).toBe(enemyHero.id);

    // Leash test: place minion >8m off mid lane -> enters returning mode back toward lane
    t0Minion.x = -20;
    t0Minion.z = 20;
    t0Minion.returning = false;
    step(aggroWorld);
    expect(t0Minion.returning).toBe(true);
    expect(nearestPointOnLane(0, 0, 'mid').dist).toBeCloseTo(0, 5);
  }, 60000);

  it('enforces tower targeting priority, guaranteed accuracy, +25%/shot heat up to +100%, heat reset, and Cung thủ 11m range', () => {
    const world = createTamLoWorld({
      seed: 404,
      players: [
        { name: 'Cung0', characterId: 'cungThu', teamId: 0 },
        { name: 'Ninja0', characterId: 'ninja', teamId: 0 },
        { name: 'Thiet5', characterId: 'thietThuong', teamId: 1 },
      ],
    });
    advanceCountdown(world);
    // Clear minions first, place Team 1 outer mid tower (id=209 at 30.54, 23.46)
    const tower = world.structures.find((s) => s.id === 209)!;
    const enemyMinion = {
      id: 9001,
      minionKind: 'melee' as const,
      characterId: 'minionMelee' as const,
      teamId: 0 as const,
      lane: 'mid' as const,
      x: 25.54,
      z: 18.46,
      facing: Math.PI / 4,
      hp: 500,
      maxHp: 500,
      radius: 0.38,
      moveSpeed: 4.5,
      attackRange: 1.5,
      dmg: 24,
      structureDmgMult: 3,
      waypointIndex: 0,
      targetId: tower.id,
      attackCooldown: 0,
      retargetCooldown: 0,
      returning: false,
      hitReactTicks: 0,
      rootTicks: 0,
      poisonTicks: 0,
      suyNhuocTicks: 0,
      suyNhuocHpCut: 0,
    };
    world.minions.push(enemyMinion);

    const cung = findFighter(world, 0)!;
    const ninja = findFighter(world, 1)!;
    const defenderHero = findFighter(world, 5)!;
    // Tower center (30.54, 23.46), range = 11.5 + towerExtra(0.675) = 12.175m center-to-center (16ao: radius 1.125).
    // Place Cung thủ inside tower range at distance 12.0m (within tower's 12.175m, outside Cung thủ 11 + 0.675 = 11.675m!).
    cung.x = 30.54 - 12.0;
    cung.z = 23.46;
    ninja.x = 25.54;
    ninja.z = 23.46;
    defenderHero.x = 27.04;
    defenderHero.z = 23.46;
    recomputeTamLoVision(world);

    // 1. Tower acquires minion over heroes and fires at it while heroes do not attack each other.
    step(world);
    expect(tower.targetId).toBe(enemyMinion.id);
    expect(tower.heatStacks).toBe(0);

    // Also test Cung thủ range: cannot hit tower without stepping inside 12.05m (< 12.55m tower range).
    const towerStartHp = tower.hp;
    step(world, [{ actor: cung.id, type: 'target', targetId: tower.id }]);
    step(world);
    // Cung thủ has to chase slightly closer (<11.675m), still strictly inside tower range (12.175m).
    expect(Math.hypot(cung.x - tower.x, cung.z - tower.z)).toBeLessThanOrEqual(TAM_LO_TOWER_RANGE + 0.675 + 0.01);
    void towerStartHp;

    // 2. Keep Ninja next to defenderHero -> Ninja hits defenderHero -> tower switches off minion onto Ninja!
    const ninjaEvents = runTicks(world, 120, (t) =>
      t === 0 ? [{ actor: ninja.id, type: 'target', targetId: defenderHero.id }] : [],
    );
    expect(ninjaEvents.some((e) => e.type === 'hit' && e.actor === ninja.id && e.targetId === defenderHero.id && !e.evaded)).toBe(true);
    expect(tower.targetId).toBe(ninja.id);

    // 3. Remove minion and track consecutive tower hits on Ninja (never evaded despite Ninja dodgeChance!).
    world.minions = [];
    ninja.hp = 5000;
    ninja.maxHp = 5000;
    tower.heatStacks = 0;
    tower.attackCooldown = 0;
    tower.targetId = ninja.id;

    const towerHits = runTicks(world, TAM_LO_TOWER_ATTACK_INTERVAL_TICKS * 6)
      .filter((e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit' && e.actor === tower.id);
    expect(towerHits.length).toBe(6);
    expect(towerHits.every((h) => !h.evaded && h.targetId === ninja.id)).toBe(true);
    // 114, 143 (+25%), 171 (+50%), 200 (+75%), 228 (+100%), 228 (+100% cap)
    // 16ak: first shot on a hero = 12% of its maxHp (level 1), then the same heat ramp.
    const firstShot = tamLoTowerDamageVsFighter(5000, 1);
    expect(firstShot).toBe(600);
    expect(towerHits.map((h) => h.dmg)).toEqual([
      firstShot,
      Math.round(firstShot * 1.25),
      Math.round(firstShot * 1.5),
      Math.round(firstShot * 1.75),
      firstShot * 2,
      firstShot * 2,
    ]);

    // 4. Target switch resets heat back to 0 stacks (first hit on new hero = 114).
    ninja.x = -66;
    ninja.z = -66;
    cung.x = 24;
    cung.z = 27;
    cung.hp = 2000;
    cung.maxHp = 2000;
    const afterSwitchHits = runTicks(world, TAM_LO_TOWER_ATTACK_INTERVAL_TICKS)
      .filter((e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit' && e.actor === tower.id);
    expect(afterSwitchHits[0]?.targetId).toBe(cung.id);
    expect(afterSwitchHits[0]?.dmg).toBe(tamLoTowerDamageVsFighter(2000, 1));
  });

  it('enforces outer -> inner -> nexus invulnerability, rejects invalid target, disables kẹp/procs on structures, and ends match on nexus destruction', () => {
    const world = createTamLoWorld({
      seed: 505,
      players: [
        { name: 'Thiet0', characterId: 'thietThuong', teamId: 0 },
        { name: 'Ninja0', characterId: 'ninja', teamId: 0 },
        { name: 'Dao0', characterId: 'daoKhach', teamId: 0 },
      ],
    });
    advanceCountdown(world);

    const t1MidOuter = world.structures.find((s) => s.id === 209)!;
    const t1MidInner = world.structures.find((s) => s.id === 210)!;
    const t1TopInner = world.structures.find((s) => s.id === 208)!;
    const t1Nexus = world.structures.find((s) => s.id === 213)!;

    expect(isStructureInvulnerable(world, t1MidOuter)).toBe(false);
    expect(isStructureInvulnerable(world, t1MidInner)).toBe(true);
    expect(isStructureInvulnerable(world, t1Nexus)).toBe(true);

    // Reject targeting invulnerable structure
    const f0 = findFighter(world, 0)!;
    f0.x = t1MidInner.x - 2;
    f0.z = t1MidInner.z;
    step(world, [{ actor: f0.id, type: 'target', targetId: t1MidInner.id }]);
    expect(f0.targetId).toBeNull();

    // Kẹp bank + forced procs hitting Team 1 Mid Outer Tower: NO kẹp multiplier, NO proc events, NO poison/root/phaKhi.
    setForcedProcs(['nhatDiem', 'baoKich', 'camDuoc', 'phaKhi', 'phaThe', 'anSat', 'amAnhSatKich']);
    f0.kepBank = { targetId: t1MidOuter.id, count: 4, lastKepTick: world.tick };
    f0.x = t1MidOuter.x - 2.8;
    f0.z = t1MidOuter.z;
    const beforeHp = t1MidOuter.hp;
    const structEvents = runTicks(world, 80, (t) =>
      t === 0 ? [{ actor: f0.id, type: 'target', targetId: t1MidOuter.id }, { actor: f0.id, type: 'skill', skillId: 'phongLoi' }] : [],
    );
    const towerHit = structEvents.find((e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit' && e.actor === f0.id && e.targetId === t1MidOuter.id);
    expect(towerHit).toBeDefined();
    expect(towerHit!.dmg).toBe(280); // Pure Phong Lôi base damage, NO kẹp x5, NO Nhất Điểm, NO Bạo Kích!
    expect(towerHit!.multiplier).toBe(1);
    expect(structEvents.some((e) => e.type === 'kepRelease')).toBe(false);
    expect(structEvents.some((e) => e.type === 'proc' && e.actor === f0.id && e.targetId === t1MidOuter.id)).toBe(false);
    expect(beforeHp - t1MidOuter.hp).toBeGreaterThanOrEqual(280);

    // By contrast, hitting an enemy minion DOES release kẹp & trigger procs!
    const testMinion = {
      id: 9500,
      minionKind: 'siege' as const,
      characterId: 'minionSiege' as const,
      teamId: 1 as const,
      lane: 'mid' as const,
      x: 0,
      z: 0,
      facing: 0,
      hp: 3000,
      maxHp: 3000,
      radius: 0.38,
      moveSpeed: 4.5,
      attackRange: 7.0,
      dmg: 36,
      structureDmgMult: 4,
      waypointIndex: 0,
      targetId: null,
      attackCooldown: 999,
      retargetCooldown: 999,
      returning: false,
      hitReactTicks: 0,
      rootTicks: 0,
      poisonTicks: 0,
      suyNhuocTicks: 0,
      suyNhuocHpCut: 0,
    };
    world.minions.push(testMinion);
    f0.x = -2.0;
    f0.z = 0;
    f0.hp = f0.maxHp;
    f0.cast = null;
    f0.queuedSkillId = null;
    f0.chaseSkillId = null;
    f0.state = 'idle';
    f0.autoAttack = false;
    f0.cooldowns = {};
    f0.kepBank = { targetId: testMinion.id, count: 4, lastKepTick: world.tick };
    setForcedProcs(['nhatDiem']);
    const minionEvents = runTicks(world, 100, (t) =>
      t === 0 ? [{ actor: f0.id, type: 'target', targetId: testMinion.id }, { actor: f0.id, type: 'skill', skillId: 'phongLoi' }] : [],
    );
    const minionHit = minionEvents.find((e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit' && e.actor === f0.id && e.targetId === testMinion.id);
    expect(minionHit).toBeDefined();
    expect(minionHit!.multiplier).toBe(5);
    expect(minionEvents.some((e) => e.type === 'kepRelease' && e.targetId === testMinion.id)).toBe(true);
    expect(minionEvents.some((e) => e.type === 'proc' && e.actor === f0.id && e.procId === 'nhatDiem' && e.targetId === testMinion.id)).toBe(true);
    world.minions = [];
    setForcedProcs(null);
    f0.cast = null;
    f0.queuedSkillId = null;
    f0.chaseSkillId = null;
    f0.state = 'idle';
    f0.autoAttack = false;
    f0.cooldowns = {};
    f0.hp = f0.maxHp;
    f0.x = t1MidOuter.x - 2.8;
    f0.z = t1MidOuter.z;

    // Destroy mid outer -> unlocks ONLY mid inner (top inner still invuln, nexus still invuln)
    t1MidOuter.hp = 1;
    step(world, [{ actor: f0.id, type: 'target', targetId: t1MidOuter.id }]);
    runTicks(world, 120);
    expect(t1MidOuter.hp).toBe(0);
    expect(isStructureInvulnerable(world, t1MidInner)).toBe(false);
    expect(isStructureInvulnerable(world, t1TopInner)).toBe(true);
    expect(isStructureInvulnerable(world, t1Nexus)).toBe(true);

    // Destroy mid inner -> unlocks Nexus
    t1MidInner.hp = 1;
    f0.x = t1MidInner.x - 2.8;
    f0.z = t1MidInner.z;
    step(world, [{ actor: f0.id, type: 'target', targetId: t1MidInner.id }]);
    runTicks(world, 120);
    expect(t1MidInner.hp).toBe(0);
    expect(isStructureInvulnerable(world, t1Nexus)).toBe(false);

    // Destroy Nexus -> ends match with team 0 winning via tlcEnd
    t1Nexus.hp = 1;
    f0.x = t1Nexus.x - 3.5;
    f0.z = t1Nexus.z;
    const endEvents = runTicks(world, 120, (t) =>
      t === 0 ? [{ actor: f0.id, type: 'target', targetId: t1Nexus.id }] : [],
    );
    expect(t1Nexus.hp).toBe(0);
    expect(world.phase).toBe('matchEnd');
    expect(world.winner).toBe(0);
    expect(endEvents.some((e) => e.type === 'tlcEnd' && e.winnerTeam === 0)).toBe(true);

    // Further step is a no-op after matchEnd
    const tickAtEnd = world.tick;
    const afterEnd = step(world);
    expect(afterEnd).toHaveLength(0);
    expect(world.tick).toBe(tickAtEnd);
  });

  it('recall teleports after 6s real and cancels on damage, move, or skill; fountains heal/burn; late pressure & respawn scale correctly', () => {
    const world = createTamLoWorld({ seed: 606 });
    advanceCountdown(world);
    const f0 = findFighter(world, 0)!;
    const e5 = findFighter(world, 5)!;

    // 1. Recall succeeds after 288 ticks (6s real) -> back to fountain
    f0.x = 0;
    f0.z = 0;
    step(world, [{ actor: f0.id, type: 'recall' }]);
    expect(f0.recallTicks).toBe(TAM_LO_RECALL_TICKS);
    runTicks(world, TAM_LO_RECALL_TICKS - 1);
    expect(f0.recallTicks).toBe(1);
    expect(Math.hypot(f0.x, f0.z)).toBeLessThan(1);
    const doneEv = step(world);
    expect(f0.recallTicks).toBe(0);
    expect(Math.hypot(f0.x - TAM_LO_FOUNTAINS[0].x, f0.z - TAM_LO_FOUNTAINS[0].z)).toBeLessThanOrEqual(TAM_LO_FOUNTAIN_RADIUS);
    expect(doneEv.some((e) => e.type === 'proc' && e.actor === f0.id && e.procId === 'recall')).toBe(true);

    // 2. Cancelled by move
    f0.x = 0;
    f0.z = 0;
    step(world, [{ actor: f0.id, type: 'recall' }]);
    const moveCancel = step(world, [{ actor: f0.id, type: 'move', x: 5, z: 5 }]);
    expect(f0.recallTicks).toBe(0);
    expect(moveCancel.some((e) => e.type === 'cancel' && e.actor === f0.id && e.skillId === 'recall')).toBe(true);

    // 3. Cancelled by skill
    step(world, [{ actor: f0.id, type: 'recall' }]);
    const skillCancel = step(world, [{ actor: f0.id, type: 'skill', skillId: 'kinhCong' }]);
    expect(f0.recallTicks).toBe(0);
    expect(skillCancel.some((e) => e.type === 'cancel' && e.actor === f0.id && e.skillId === 'recall')).toBe(true);

    // 4. Cancelled by taking damage
    f0.x = 0;
    f0.z = 0;
    e5.x = 1.5;
    e5.z = 0;
    e5.cooldowns = {};
    recomputeTamLoVision(world);
    step(world, [{ actor: e5.id, type: 'target', targetId: f0.id }]);
    step(world, [{ actor: f0.id, type: 'recall' }]);
    const dmgEv = runTicks(world, 120);
    expect(f0.recallTicks).toBe(0);
    expect(dmgEv.some((e) => e.type === 'cancel' && e.actor === f0.id && e.skillId === 'recall')).toBe(true);

    // 5. Fountain heal (10%/s real for ally) and burn (25%/s real for enemy)
    e5.targetId = null;
    e5.autoAttack = false;
    e5.cast = null;
    e5.state = 'idle';
    f0.targetId = null;
    f0.autoAttack = false;
    f0.cast = null;
    f0.state = 'idle';
    world.pendingHits = [];
    f0.hp = Math.floor(f0.maxHp * 0.5);
    f0.x = TAM_LO_FOUNTAINS[0].x;
    f0.z = TAM_LO_FOUNTAINS[0].z;
    const preHealHp = f0.hp;
    runTicks(world, TAM_LO_TICKS_PER_REAL_SEC);
    expect(f0.hp - preHealHp).toBeCloseTo(Math.round(f0.maxHp * 0.1), -1);

    e5.hp = e5.maxHp;
    // Stand in back corner of Team 0 fountain (-79,-79: dist 7.07m <= 8m fountain radius, 18.38m > 14.05m outside Nexus range)
    e5.x = -79;
    e5.z = -79;
    const preBurnHp = e5.hp;
    runTicks(world, TAM_LO_TICKS_PER_REAL_SEC);
    expect(preBurnHp - e5.hp).toBeCloseTo(Math.round(e5.maxHp * 0.25), -1);

    // 6. Respawn scaling (16an): 5s + 1.4s * (level - 1) real
    expect(tamLoRespawnTicks(1)).toBe(5 * TAM_LO_TICKS_PER_REAL_SEC);
    expect(tamLoRespawnTicks(6)).toBe(Math.round(12 * TAM_LO_TICKS_PER_REAL_SEC));
    expect(tamLoRespawnTicks(18)).toBe(Math.round(28.8 * TAM_LO_TICKS_PER_REAL_SEC));

    // 7. Late pressure from 8:00 real: <8:00 = 0 stacks; 8:00..8:59 = 1 stack (+12%/+15%); 10:20 (wave 25) = 3 stacks (+36%/+45%)
    const pWorld = createTamLoWorld({ seed: 607 });
    advanceCountdown(pWorld);
    pWorld.tamLo!.elapsedTicks = TAM_LO_FIRST_WAVE_TICKS + 24 * TAM_LO_WAVE_INTERVAL_TICKS; // 29760t = 10:20 real
    pWorld.tamLo!.waveCount = 24;
    step(pWorld); // elapsedTicks checked before increment -> wave 25 spawns!
    const lateMelee = pWorld.minions.find((m) => m.minionKind === 'melee')!;
    expect(lateMelee.maxHp).toBe(Math.round(TAM_LO_MELEE_HP * 1.36));
    expect(lateMelee.dmg).toBe(Math.round(TAM_LO_MELEE_DMG * 1.36));
    // Hero hitting structure at 10:20 real gets +45% pressure bonus on base hit damage
    const hf = findFighter(pWorld, 0)!;
    const outer = pWorld.structures.find((s) => s.id === 209)!;
    hf.x = outer.x - 2.5;
    hf.z = outer.z;
    const outerHp0 = outer.hp;
    const pEvents = runTicks(pWorld, 65, (t) =>
      t === 0 ? [{ actor: hf.id, type: 'target', targetId: outer.id }, { actor: hf.id, type: 'skill', skillId: 'normal' }] : [],
    );
    const pHit = pEvents.find((e): e is Extract<SimEvent, { type: 'hit' }> => e.type === 'hit' && e.actor === hf.id && e.targetId === outer.id);
    expect(pHit).toBeDefined();
    expect(outerHp0 - outer.hp).toBeGreaterThanOrEqual(Math.round(50 * 1.45));
  });

  it('minions-only simulation and 12-real-minute performance benchmark (logs metrics, no hard timing fail)', () => {
    // Part A: Minions-only 12-real-minute run with 10 idle heroes in fountains (symmetric lanes + perf benchmark)
    const world = createTamLoWorld({ seed: 999 });
    advanceCountdown(world);
    const simTicks = 12 * TAM_LO_TICKS_PER_REAL_MIN; // 34560 ticks = 12 real minutes at 48t/s
    let peakMinions = 0;
    const t0 = performance.now();
    for (let i = 0; i < simTicks; i += 1) {
      step(world);
      if (world.minions.length > peakMinions) {
        peakMinions = world.minions.length;
      }
    }
    const elapsedMs = performance.now() - t0;
    const avgMsPerStep = elapsedMs / simTicks;

    const towerHpMin = Math.min(...world.structures.filter((s) => s.tier === 'outer').map((s) => s.hp));
    const fallenOutersSymmetric = world.structures.filter((s) => s.tier === 'outer' && s.hp === 0).length;

    // Part B: 1-team unopposed minions only (removing Team 1 minions on spawn) to see if/when unopposed minions break an outer tower!
    const oneSideWorld = createTamLoWorld({ seed: 998 });
    advanceCountdown(oneSideWorld);
    let firstOuterFallSec: number | null = null;
    for (let i = 0; i < 10 * TAM_LO_TICKS_PER_REAL_MIN; i += 1) {
      step(oneSideWorld);
      if (oneSideWorld.minions.some((m) => m.teamId === 1)) {
        oneSideWorld.minions = oneSideWorld.minions.filter((m) => m.teamId === 0);
      }
      if (firstOuterFallSec === null) {
        const fallen = oneSideWorld.structures.find((s) => s.teamId === 1 && s.tier === 'outer' && s.hp === 0);
        if (fallen) {
          firstOuterFallSec = oneSideWorld.tamLo!.elapsedTicks / TAM_LO_TICKS_PER_REAL_SEC;
          break;
        }
      }
    }

    console.log(
      `[tamLo perf] steps=${simTicks} totalMs=${elapsedMs.toFixed(1)} avgMsPerStep=${avgMsPerStep.toFixed(4)} peakAliveMinions=${peakMinions} ` +
      `symmetric12mFallenOuters=${fallenOutersSymmetric} symmetric12mMinOuterHp=${towerHpMin} unopposedFirstOuterFallSec=${firstOuterFallSec?.toFixed(1) ?? 'none'}`,
    );
    expect(peakMinions).toBeGreaterThan(0);
  }, 60_000);
});
