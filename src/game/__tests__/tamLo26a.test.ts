import { describe, expect, it } from 'vitest';
import { createAiController, type AiController } from '../ai';
import { createTamLoAiBrain, type TamLoAiBrain } from '../aiTamLo';
import type { AiDifficulty, MatchResultSummary } from '../flow';
import { compressSnapshot, decompressSnapshot } from '../../net/protocol';
import { buildTamLoRoster, createTamLoWorld, findFighter, hashWorld, recomputeTamLoVision, restoreWorld, snapshot, snapshotWorld, step } from '../../sim';
import { finalizeFighterDeath } from '../../sim/combat';
import { getSkill, TAM_LO_SUY_NHUOC_EFFECT_TICK, TAM_LO_SUY_NHUOC_RADIUS, suyNhuocRadiusOf } from '../../sim/skills';
import { TAM_LO_GOLD_HERO } from '../../sim/tamLo/economy';
import { BUFF_VIKING_TICKS, TAM_LO_JUNGLE_CAMPS, sec } from '../../sim/tamLo/jungle';
import { TAM_LO_XP_KILL_BASE, TAM_LO_XP_KILL_PER_LEVEL, recordTamLoAssist, recordTamLoAssistEvents } from '../../sim/tamLo/levels';
import {
  TAM_LO_FIRST_WAVE_TICKS,
  TAM_LO_STRUCTURES,
  TAM_LO_TICKS_PER_REAL_SEC,
  TAM_LO_TOWER_RANGE,
  type TamLoPoint,
} from '../../sim/tamLo/mapConfig';
import { isTamLoBodyClearAt, tamLoWallClearanceAt } from '../../sim/tamLo/nav';
import { getTamLoBushIndex } from '../../sim/tamLo/vision';
import { TAM_LO_WARD_HP, TAM_LO_WARD_KILL_GOLD, isTamLoWardGroundOk, tamLoWardTargetId } from '../../sim/tamLo/wards';
import type { Command, FighterState, SimEvent, World } from '../../sim/types';
import { buildScoreboardTable } from '../../ui/ScoreboardScreen';

// 26a: hand-built (<= 15s sim) checks for assists, Suy Nhược, Viking, jungle first spawn, camp A, ward HP. No AI-vs-AI.

const TPS = TAM_LO_TICKS_PER_REAL_SEC; // 48

/** Fighting world; only the fighters in `chars` stay alive (ids 0-4 Blue, 5-9 Red). */
function makeWorld(seed: number, chars: Readonly<Record<number, string>>, elapsed = 4000): World {
  const roster = buildTamLoRoster([], seed).map((slot) => (chars[slot.id] ? { ...slot, characterId: chars[slot.id]! } : slot));
  const world = createTamLoWorld({ seed, roster });
  world.phase = 'fighting';
  world.phaseTicksLeft = 0;
  world.tick = elapsed;
  world.tamLo!.elapsedTicks = elapsed;
  world.minions.length = 0;
  for (const c of world.tamLo!.camps) c.respawnTicks = 1e9;
  const keep = new Set(Object.keys(chars).map(Number));
  for (const f of world.fighters) {
    f.cooldowns = {};
    if (!keep.has(f.id)) {
      f.hp = 0;
      f.state = 'dead';
      f.respawnTicks = 1e9;
    }
  }
  return world;
}

function place(f: FighterState, x: number, z: number): void {
  f.x = x;
  f.z = z;
  f.hp = f.maxHp;
  f.mp = f.maxMp;
  f.state = 'idle';
  f.moveTarget = null;
  f.targetId = null;
  f.autoAttack = false;
}

/** Nearest body-clear, ward-ok point to (x, z) outside bushes. */
function clearNear(x: number, z: number): TamLoPoint {
  for (let r = 0; r <= 8; r += 0.5) {
    for (let k = 0; k < 16; k += 1) {
      const a = (k * Math.PI) / 8;
      const px = Math.round((x + Math.cos(a) * r) * 10) / 10;
      const pz = Math.round((z + Math.sin(a) * r) * 10) / 10;
      if (isTamLoBodyClearAt(px, pz) && getTamLoBushIndex(px, pz) < 0 && isTamLoWardGroundOk(px, pz)) return { x: px, z: pz };
    }
  }
  throw new Error(`no clear point near ${x},${z}`);
}

function killWith(world: World, victim: FighterState, killer: FighterState): SimEvent[] {
  victim.hp = 0;
  const ev: SimEvent[] = [];
  finalizeFighterDeath(world, victim, killer.id, ev);
  return ev;
}

function assistsOf(ev: readonly SimEvent[]): readonly number[] {
  const d = ev.find((e) => e.type === 'death');
  return d && d.type === 'death' ? (d.assists ?? []) : [];
}

describe('26a assists', () => {
  const chars = { 0: 'thietThuong', 1: 'cungThu', 2: 'daiPhu', 5: 'kiemKhach' };

  function setup(): { world: World; k: FighterState; a: FighterState; h: FighterState; v: FighterState } {
    const world = makeWorld(2601, chars);
    const p = clearNear(0, 0);
    const k = findFighter(world, 0)!;
    const a = findFighter(world, 1)!;
    const h = findFighter(world, 2)!;
    const v = findFighter(world, 5)!;
    place(v, p.x, p.z);
    place(k, p.x + 1, p.z);
    place(a, p.x + 30, p.z); // far away: distance does not matter any more
    place(h, p.x - 30, p.z);
    return { world, k, a, h, v };
  }

  it('damage within 10s = assist (any distance); the killer never assists itself', () => {
    const { world, k, a, v } = setup();
    recordTamLoAssist(world, a, v);
    recordTamLoAssist(world, k, v);
    const ev = killWith(world, v, k);
    expect(assistsOf(ev)).toEqual([a.id]);
    expect(a.stats.assists).toBe(1);
    expect(k.stats.assists).toBe(0);
    expect(k.stats.kills).toBe(1);
  });

  it('a debuff / CC (status event) within 10s = assist', () => {
    const { world, k, a, v } = setup();
    recordTamLoAssistEvents(world, [{ type: 'status', tick: world.tick, actor: a.id, targetId: v.id, status: 'root' }]);
    expect(assistsOf(killWith(world, v, k))).toEqual([a.id]);
  });

  it('a real Suy Nhược cast records the debuff for assists', () => {
    const world = makeWorld(2602, { 2: 'daiPhu', 5: 'kiemKhach' });
    const d = findFighter(world, 2)!;
    const v = findFighter(world, 5)!;
    const p = clearNear(0, 0);
    place(d, p.x, p.z);
    place(v, p.x + 3, p.z);
    step(world, [{ actor: d.id, type: 'skill', skillId: 'suyNhuoc' }]);
    for (let i = 0; i < 60; i += 1) step(world);
    expect(v.suyNhuocTicks).toBeGreaterThan(0);
    expect(world.tamLo!.assistLog.some((r) => r.attackerId === d.id && r.victimId === v.id)).toBe(true);
  });

  it('healing / buffing the killer within 10s = assist; heal of a non-participant does not count', () => {
    const { world, k, a, h, v } = setup();
    recordTamLoAssistEvents(world, [{ type: 'proc', tick: world.tick, actor: h.id, procId: 'giaiDoc', targetId: k.id, heal: 150 }]);
    expect(assistsOf(killWith(world, v, k))).toEqual([h.id]);
    expect(h.stats.assists).toBe(1);
    expect(a.stats.assists).toBe(0);

    const s2 = setup();
    recordTamLoAssistEvents(s2.world, [{ type: 'proc', tick: s2.world.tick, actor: s2.h.id, procId: 'giaiDoc', targetId: s2.a.id, heal: 150 }]);
    expect(assistsOf(killWith(s2.world, s2.v, s2.k))).toEqual([]);
    // ... but healing an assister counts
    const s3 = setup();
    recordTamLoAssist(s3.world, s3.a, s3.v);
    recordTamLoAssistEvents(s3.world, [{ type: 'cleanse', tick: s3.world.tick, actor: s3.h.id, targetId: s3.a.id, status: 'root' }]);
    expect(assistsOf(killWith(s3.world, s3.v, s3.k))).toEqual([s3.a.id, s3.h.id]);
  });

  it('nothing after 10s (480 ticks)', () => {
    const { world, k, a, h, v } = setup();
    recordTamLoAssist(world, a, v);
    recordTamLoAssistEvents(world, [{ type: 'proc', tick: world.tick, actor: h.id, procId: 'giaiDoc', targetId: k.id, heal: 150 }]);
    world.tick += 481;
    expect(assistsOf(killWith(world, v, k))).toEqual([]);
    expect(a.stats.assists + h.stats.assists).toBe(0);
  });

  it('gold: assisters split 50% of the kill gold (floor) on top; XP share 50% too', () => {
    const { world, k, a, h, v } = setup();
    world.tamLo!.firstBlood = 1; // no Khai Huyết bonus
    v.level = 3;
    recordTamLoAssist(world, a, v);
    recordTamLoAssistEvents(world, [{ type: 'proc', tick: world.tick, actor: h.id, procId: 'giaiDoc', targetId: k.id, heal: 150 }]);
    const g0 = [k.inv.gold, a.inv.gold, h.inv.gold];
    const e0 = [k.inv.goldEarned, a.inv.goldEarned];
    const x0 = [a.xp, h.xp];
    const ev = killWith(world, v, k);
    expect(k.inv.gold - g0[0]!).toBe(TAM_LO_GOLD_HERO);
    const share = Math.floor((TAM_LO_GOLD_HERO * 0.5) / 2); // 75
    expect(a.inv.gold - g0[1]!).toBe(share);
    expect(h.inv.gold - g0[2]!).toBe(share);
    expect(a.inv.goldEarned - e0[1]!).toBe(share);
    expect(k.inv.goldEarned - e0[0]!).toBe(TAM_LO_GOLD_HERO);
    expect(ev.filter((e) => e.type === 'gold' && e.reason === 'assist').length).toBe(2);
    const xpTotal = TAM_LO_XP_KILL_BASE + TAM_LO_XP_KILL_PER_LEVEL * 3;
    expect(a.xp - x0[0]!).toBe(Math.floor((xpTotal * 0.5) / 2));
    expect(h.xp - x0[1]!).toBe(Math.floor((xpTotal * 0.5) / 2));
  });

  it('scoreboard (Tam Lộ): Hỗ trợ + Vàng columns, no kẹp column; other modes keep kẹp', () => {
    const restore = installDom();
    try {
      const summary = {
        winner: 0,
        scores: [1, 0],
        roundsPlayed: 1,
        playerVariant: 'azure',
        opponentVariant: 'crimson',
        mode: 'tamLo',
        localFighterId: 0,
        winnerTeam: 0,
        participants: [
          { id: 0, name: 'A', teamId: 0, kills: 2, deaths: 1, damage: 900, bestKep: 7, assists: 4, goldEarned: 3210 },
          { id: 5, name: 'B', teamId: 1, kills: 1, deaths: 2, damage: 500, bestKep: 3, assists: 0, goldEarned: 1500 },
        ],
      } as unknown as MatchResultSummary;
      const table = buildScoreboardTable(summary) as unknown as StubEl;
      const heads = table.find('TH').map((x) => x.textContent);
      expect(heads.slice(0, 6)).toEqual(['Tên', 'Hạ gục', 'Bại', 'Hỗ trợ', 'Vàng', 'Sát thương']);
      const row0 = table.find('TR').find((r) => r.dataset.testid === 'score-row-0')!;
      expect(row0.find('TD').map((c) => c.textContent)).toEqual(['A (Thương Khách)', '2', '1', '4', '3210', '900']);
      const other = buildScoreboardTable({ ...summary, mode: undefined } as MatchResultSummary) as unknown as StubEl;
      expect(other.find('TH').slice(0, 5).map((x) => x.textContent)).toEqual(['Tên', 'Hạ gục', 'Bại', 'Kẹp liên tiếp', 'Sát thương']);
    } finally {
      restore();
    }
  });
});

describe('26a balance + jungle timing', () => {
  it('Suy Nhược (Tam Lộ): 7m radius, nothing at cast tick 13, applied at 14 (64: 0.5s earlier)', () => {
    expect(TAM_LO_SUY_NHUOC_RADIUS).toBe(7);
    expect(suyNhuocRadiusOf('tamLo')).toBe(7);
    expect(suyNhuocRadiusOf(undefined)).toBe(4);
    const sk = getSkill('suyNhuoc', 'tamLo')!;
    expect(sk.effect?.type === 'suyNhuoc' ? sk.effect.radius : 0).toBe(7);
    expect(TAM_LO_SUY_NHUOC_EFFECT_TICK).toBe(14);
    expect(sk.commitTick).toBe(14);
    expect(getSkill('suyNhuoc')!.commitTick).toBe(66); // 64: 0.5s earlier (90 -> 66)

    const world = makeWorld(2611, { 2: 'daiPhu', 5: 'kiemKhach', 6: 'thietThuong' });
    const d = findFighter(world, 2)!;
    const near = findFighter(world, 5)!;
    const far = findFighter(world, 6)!;
    const p = clearNear(0, 0);
    place(d, p.x, p.z);
    place(near, p.x + 6.9, p.z);
    place(far, p.x - 7.3, p.z);
    for (const f of [near, far]) f.inv.invulnTicks = 0;
    step(world, [{ actor: d.id, type: 'skill', skillId: 'suyNhuoc' }]);
    expect(d.cast?.skillId).toBe('suyNhuoc');
    for (let i = 0; i < 13; i += 1) step(world);
    expect(d.cast?.tick).toBe(13);
    expect(near.suyNhuocTicks).toBe(0);
    step(world);
    expect(near.suyNhuocTicks).toBeGreaterThan(0);
    expect(far.suyNhuocTicks).toBe(0);
  });

  it('Buff Viking lasts 180s', () => {
    expect(BUFF_VIKING_TICKS).toBe(180 * TPS);
  });

  it('camps A-F and Dã miêu first spawn with the first wave (0:20); bosses G 5:00 / H 3:00 unchanged', () => {
    for (const c of TAM_LO_JUNGLE_CAMPS) {
      if (c.letter === 'G') expect(c.spawnTicks).toBe(sec(300));
      else if (c.letter === 'H') expect(c.spawnTicks).toBe(sec(180));
      else expect(c.spawnTicks, c.name).toBe(TAM_LO_FIRST_WAVE_TICKS);
    }
    const world = createTamLoWorld({ seed: 2612, roster: buildTamLoRoster([], 2612) });
    while (world.phase !== 'fighting') step(world);
    while (world.tamLo!.elapsedTicks < TAM_LO_FIRST_WAVE_TICKS - 1) step(world);
    expect(world.tamLo!.monsters.length).toBe(0);
    step(world);
    step(world);
    const camps = new Set(world.tamLo!.monsters.map((m) => TAM_LO_JUNGLE_CAMPS[m.camp]!.letter));
    expect([...camps].sort()).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'I']);
    expect(world.minions.length).toBeGreaterThan(0);
  });

  it('camp A moved: Red (-20.4, 45.8) / Blue mirror, >= tower range + 3m from every tower, >= 10m from B, open ground', () => {
    const a1 = TAM_LO_JUNGLE_CAMPS.find((c) => c.name === 'A1')!;
    const a2 = TAM_LO_JUNGLE_CAMPS.find((c) => c.name === 'A2')!;
    const b1 = TAM_LO_JUNGLE_CAMPS.find((c) => c.name === 'B1')!;
    const b2 = TAM_LO_JUNGLE_CAMPS.find((c) => c.name === 'B2')!;
    expect([a1.x, a1.z]).toEqual([20.4, -45.8]);
    expect([a2.x, a2.z]).toEqual([-20.4, 45.8]);
    for (const [a, b] of [
      [a1, b1],
      [a2, b2],
    ] as const) {
      expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(10);
      for (const s of TAM_LO_STRUCTURES) {
        if (s.structureKind !== 'tower') continue;
        expect(Math.hypot(a.x - s.x, a.z - s.z), `${a.name} vs ${s.name}`).toBeGreaterThanOrEqual(TAM_LO_TOWER_RANGE + 3);
      }
      expect(tamLoWallClearanceAt(a.x, a.z)).toBeGreaterThanOrEqual(2);
      expect(isTamLoBodyClearAt(a.x, a.z)).toBe(true);
      // leash room: most of the 9m leash circle is walkable
      let ok = 0;
      for (let k = 0; k < 16; k += 1) {
        const ang = (k * Math.PI) / 8;
        if (isTamLoBodyClearAt(a.x + Math.cos(ang) * 4, a.z + Math.sin(ang) * 4)) ok += 1;
      }
      expect(ok).toBeGreaterThanOrEqual(10);
    }
  });
});

describe('26a ward HP', () => {
  function wardWorld(): { world: World; blue: FighterState; red: FighterState; wardPt: TamLoPoint } {
    const world = makeWorld(2621, { 0: 'thietThuong', 5: 'kiemKhach' });
    const blue = findFighter(world, 0)!;
    const red = findFighter(world, 5)!;
    const wp = clearNear(0, 0);
    place(red, wp.x + 1, wp.z);
    red.inv.wards = 1;
    step(world, [{ actor: red.id, type: 'placeWard', x: wp.x, z: wp.z }]);
    place(red, 74, 74); // red goes home
    const bp = clearNear(wp.x - 1.5, wp.z);
    place(blue, bp.x, bp.z);
    recomputeTamLoVision(world);
    return { world, blue, red, wardPt: wp };
  }

  it('a planted ward has 3 HP and dies to 3 enemy hero hits (15 gold)', () => {
    const { world, blue } = wardWorld();
    const ward = world.tamLo!.wards[0]!;
    expect(ward.hp).toBe(TAM_LO_WARD_HP);
    const gold0 = blue.inv.gold;
    const hits: SimEvent[] = [];
    let kill: SimEvent | null = null;
    step(world, [{ actor: blue.id, type: 'target', targetId: tamLoWardTargetId(ward), autoAttack: true }]);
    expect(blue.targetId).toBe(tamLoWardTargetId(ward));
    for (let i = 0; i < 12 * TPS && world.tamLo!.wards.length > 0; i += 1) {
      for (const e of step(world)) {
        if (e.type === 'proc' && e.procId === 'wardHit') hits.push(e);
        if (e.type === 'proc' && e.procId === 'wardKill') kill = e;
      }
    }
    expect(hits.length).toBe(3);
    expect(world.tamLo!.wards.length).toBe(0);
    expect(kill).not.toBeNull();
    expect(blue.inv.gold - gold0).toBeGreaterThanOrEqual(TAM_LO_WARD_KILL_GOLD);
    expect(blue.targetId).toBeNull();
  });

  it('an enemy ward the team cannot see cannot be targeted', () => {
    const world = makeWorld(2622, { 0: 'thietThuong', 5: 'kiemKhach' });
    const blue = findFighter(world, 0)!;
    const red = findFighter(world, 5)!;
    // a bush point that accepts a ward, and a clear point 3m outside that bush
    let bushPt: TamLoPoint | null = null;
    for (let x = -60; x <= 60 && !bushPt; x += 1) {
      for (let z = -60; z <= 60 && !bushPt; z += 1) {
        if (getTamLoBushIndex(x, z) >= 0 && isTamLoWardGroundOk(x, z) && isTamLoBodyClearAt(x, z)) bushPt = { x, z };
      }
    }
    expect(bushPt).not.toBeNull();
    place(red, bushPt!.x, bushPt!.z);
    red.inv.wards = 1;
    step(world, [{ actor: red.id, type: 'placeWard', x: bushPt!.x, z: bushPt!.z }]);
    expect(world.tamLo!.wards.length).toBe(1);
    place(red, 74, 74);
    const bp = clearNear(bushPt!.x + 3, bushPt!.z);
    place(blue, bp.x, bp.z);
    recomputeTamLoVision(world);
    const tid = tamLoWardTargetId(world.tamLo!.wards[0]!);
    step(world, [{ actor: blue.id, type: 'target', targetId: tid, autoAttack: true }]);
    expect(blue.targetId).not.toBe(tid);
    for (let i = 0; i < 3 * TPS; i += 1) step(world);
    expect(world.tamLo!.wards[0]!.hp).toBe(TAM_LO_WARD_HP);
  });

  it('protocol / clone / hash round-trip keep ward HP and assists', () => {
    const { world, blue } = wardWorld();
    world.tamLo!.wards[0]!.hp = 2;
    blue.stats.assists = 3;
    const snap = snapshotWorld(world);
    const roster = world.fighters.map((f) => ({ id: f.id, teamId: f.teamId, name: f.name, isBot: false, characterId: f.characterId }));
    const wire = JSON.parse(JSON.stringify(compressSnapshot(snap, roster)));
    const restored = restoreWorld(decompressSnapshot(wire, world.config, roster));
    expect(restored.tamLo!.wards[0]!.hp).toBe(2);
    expect(findFighter(restored, blue.id)!.stats.assists).toBe(3);
    expect(hashWorld(restored)).toBe(hashWorld(world));
    const clone = restoreWorld(snap);
    expect(clone.tamLo!.wards[0]!.hp).toBe(2);
    expect(snapshot(clone)).toBe(snapshot(world));
    expect(hashWorld(clone)).toBe(hashWorld(world));
    const h0 = hashWorld(world);
    world.tamLo!.wards[0]!.hp = 1;
    expect(hashWorld(world)).not.toBe(h0);
    world.tamLo!.wards[0]!.hp = 2;
    blue.stats.assists = 4;
    expect(hashWorld(world)).not.toBe(h0);
  });
});

describe('26a bot breaks enemy wards', () => {
  function brainFor(diff: AiDifficulty, seed: number, actorId: number): TamLoAiBrain {
    const base: AiController = createAiController(diff, seed, actorId);
    return createTamLoAiBrain({ difficulty: diff, actorId, seed, execCombat: (obs) => base.nextCommandsFromObs(obs), resetCombatState: () => {} });
  }

  it('a hard bot with an enemy ward 5m away (no enemy hero near) attacks and breaks it', () => {
    const world = makeWorld(2631, { 1: 'thietThuong', 5: 'kiemKhach' });
    const bot = findFighter(world, 1)!;
    const red = findFighter(world, 5)!;
    const wp = clearNear(-20, -20);
    place(red, wp.x + 1, wp.z);
    red.inv.wards = 1;
    step(world, [{ actor: red.id, type: 'placeWard', x: wp.x, z: wp.z }]);
    place(red, 74, 74);
    const bp = clearNear(wp.x - 5, wp.z);
    place(bot, bp.x, bp.z);
    recomputeTamLoVision(world);
    const brain = brainFor('hard', 2631, bot.id);
    const ward = world.tamLo!.wards[0]!;
    let targeted = false;
    for (let t = 0; t < 10 * TPS && world.tamLo!.wards.length > 0; t += 1) {
      const cmds: Command[] = brain.nextCommands(world);
      if (cmds.some((c) => c.type === 'target' && c.targetId === tamLoWardTargetId(ward))) targeted = true;
      brain.observeEvents(step(world, cmds));
    }
    expect(targeted).toBe(true);
    expect(world.tamLo!.wards.length).toBe(0);
  });
});

// --- minimal DOM stub for the scoreboard table ------------------------------------------------------------------------
class StubEl {
  readonly tagName: string;
  readonly children: StubEl[] = [];
  readonly dataset: Record<string, string> = {};
  readonly style: Record<string, string> = {};
  className = '';
  colSpan = 1;
  title = '';
  private text = '';
  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }
  get textContent(): string {
    return this.text + this.children.map((c) => c.textContent).join('');
  }
  set textContent(v: string) {
    this.text = String(v);
    this.children.length = 0;
  }
  appendChild(c: StubEl): StubEl {
    this.children.push(c);
    return c;
  }
  append(...nodes: StubEl[]): void {
    for (const n of nodes) this.children.push(n);
  }
  find(tag: string): StubEl[] {
    const out: StubEl[] = [];
    const visit = (n: StubEl): void => {
      if (n.tagName === tag) out.push(n);
      for (const c of n.children) visit(c);
    };
    visit(this);
    return out;
  }
}

function installDom(): () => void {
  const g = globalThis as { document?: unknown };
  const prev = g.document;
  g.document = { createElement: (tag: string) => new StubEl(tag) };
  return () => {
    if (prev === undefined) delete g.document;
    else g.document = prev;
  };
}
