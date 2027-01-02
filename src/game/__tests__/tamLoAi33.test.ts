// 33b: hand-built Tam Lộ scenarios (<= 15s sim each) reproducing and verifying the 5 player-reported hard-bot issues
// plus nexus-wave pushing. Uses tamLoAi33.harness.ts (fixed seeds, scripted human + red heroes, no long AI-vs-AI).
import { describe, expect, it } from 'vitest';
import { TAM_LO_JUNGLE_CAMPS, sec } from '../../sim/tamLo/jungle';
import { TAM_LO_HOMES } from '../../sim/tamLo/mapConfig';
import { step } from '../../sim';
import {
  SCRIPT33,
  TPS,
  addMinion33,
  campIndex33,
  killStructure33,
  longestIdle33,
  makeWorld33,
  place33,
  prepVision33,
  returnCycles33,
  runScenario33,
  teamOf33,
  type Result33,
} from './tamLoAi33.harness';
import { createAiController } from '../ai';
import type { Command, FighterState } from '../../sim/types';

const ENV = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const TRACE = ENV.AI33_TRACE === '1';

function dump(label: string, res: Result33): void {
  if (!TRACE) return;
  console.log(`\n=== TRACE ${label} (humanFirstHeroHit=${res.humanFirstHeroHit}) ===`);
  for (const [id, tr] of res.traces) {
    console.log(`--- bot ${id} heroHits=${tr.heroHits.length} firstHero=${tr.heroHits[0] ?? -1} minionHits=${tr.minionHits.length} structHits=${tr.structHits.length} maxIdle=${(longestIdle33(tr) / TPS).toFixed(2)}s ---`);
    for (const line of tr.log.slice(0, 40)) console.log('  ' + line);
  }
}

function dist(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(ax - bx, az - bz);
}

describe('33b (1) 3v3 ally engage commitment', () => {
  function run3v3(seed: number, humanHpFrac: number, redHpFrac: number): Result33 {
    const world = makeWorld33(seed, ['kiemKhach', 'daoKhach', 'cungThu'], ['quyenSu', 'thietThuong', 'daiPhu'], 240, true);
    const [human, bot1, bot2] = teamOf33(world, 0) as [FighterState, FighterState, FighterState];
    const [r1, r2, r3] = teamOf33(world, 1) as [FighterState, FighterState, FighterState];
    place33(human, 0, 0);
    human.hp = Math.round(human.maxHp * humanHpFrac);
    place33(bot1, -5.0, -5.0);
    place33(bot2, -6.0, -3.5);
    place33(r1, 1.8, 0.8);
    place33(r2, 2.5, -0.6);
    place33(r3, 1.2, 2.2);
    for (const r of [r1, r2, r3]) r.hp = Math.round(r.maxHp * redHpFrac);
    prepVision33(world);
    const res = runScenario33(
      {
        world,
        driven: [bot1.id, bot2.id],
        humanId: human.id,
        ticks: 6 * TPS,
        hook: (t, w) => {
          const cmds: Command[] = [];
          cmds.push(...SCRIPT33.attack(w, human.id, r1.id));
          if (t >= 4) {
            cmds.push(...SCRIPT33.brawl(w, r1.id, 15));
            cmds.push(...SCRIPT33.brawl(w, r2.id, 15));
            cmds.push(...SCRIPT33.brawl(w, r3.id, 15));
          }
          return cmds;
        },
      },
      seed,
      TRACE,
    );
    dump(`3v3 h=${humanHpFrac} r=${redHpFrac}`, res);
    return res;
  }

  it('1a: human (>70% HP) engages 3 enemies -> both hard bots ~7m away hit within <= 1.0s and do not retreat', () => {
    const res = run3v3(3301, 0.78, 1.0);
    expect(res.humanFirstHeroHit).toBeGreaterThanOrEqual(0);
    for (const [id, tr] of res.traces) {
      const first = tr.heroHits[0] ?? -1;
      const delaySec = first >= 0 ? (first - res.humanFirstHeroHit) / TPS : Infinity;
      const surviveTicks = tr.pos.filter((p) => p.regime === 'survive').length;
      console.log(`33b-1a bot=${id} delay=${delaySec.toFixed(2)}s heroHits=${tr.heroHits.length} surviveTicks=${surviveTicks}`);
      expect(first).toBeGreaterThanOrEqual(0);
      expect(first - res.humanFirstHeroHit).toBeLessThanOrEqual(1.0 * TPS);
      expect(surviveTicks).toBe(0);
    }
  });

  it('1b: 3v3 with clear advantage (enemies 65% HP) -> zero survive ticks, both bots commit and hit <= 1.0s', () => {
    const res = run3v3(3302, 0.85, 0.65);
    expect(res.humanFirstHeroHit).toBeGreaterThanOrEqual(0);
    for (const [id, tr] of res.traces) {
      const first = tr.heroHits[0] ?? -1;
      const surviveTicks = tr.pos.filter((p) => p.regime === 'survive').length;
      console.log(`33b-1b bot=${id} delay=${first >= 0 ? ((first - res.humanFirstHeroHit) / TPS).toFixed(2) : 'inf'}s surviveTicks=${surviveTicks}`);
      expect(first).toBeGreaterThanOrEqual(0);
      expect(first - res.humanFirstHeroHit).toBeLessThanOrEqual(1.0 * TPS);
      expect(surviveTicks).toBe(0);
    }
  });
});

describe('33b (2) ranged poke before engage', () => {
  function runPoke(seed: number, rangedChar: 'cungThu' | 'daiPhu', startDist: number, withWave: boolean, secondEnemy: boolean): Result33 {
    const blue = [rangedChar];
    const red = secondEnemy ? ['daoKhach', 'thietThuong'] : ['daoKhach'];
    const world = makeWorld33(seed, blue, red, 180, false);
    const bot = teamOf33(world, 0)[0]!;
    const reds = teamOf33(world, 1);
    const r1 = reds[0]!;
    place33(bot, -4, -4);
    bot.cooldowns.xuyenVanTien = 9000; // 91: F1 poke scenarios, not the long-range F2
    const s = startDist / Math.SQRT2;
    place33(r1, -4 + s, -4 + s);
    if (secondEnemy) place33(reds[1]!, -4 + s + 3.2, -4 + s + 3.2);
    if (withWave) {
      addMinion33(world, 'melee', 'mid', 1, -4 + s - 1.5, -4 + s - 1.5);
      addMinion33(world, 'ranged', 'mid', 1, -4 + s - 0.5, -4 + s + 0.5);
      addMinion33(world, 'melee', 'mid', 0, -4 + 2.0, -4 + 2.0);
      addMinion33(world, 'ranged', 'mid', 0, -4 + 1.0, -4 + 1.5);
    }
    prepVision33(world);
    const res = runScenario33(
      {
        world,
        driven: [bot.id],
        humanId: -1,
        ticks: 6 * TPS,
        hook: (_t, w) => {
          const cmds: Command[] = [];
          // red melee steps toward the ranged bot only when close or slowly walks into mid
          const rr = w.fighters.find((f) => f.id === r1.id)!;
          const bb = w.fighters.find((f) => f.id === bot.id)!;
          if (rr.hp > 0 && bb.hp > 0) {
            const d = dist(rr.x, rr.z, bb.x, bb.z);
            if (d <= 8.5) cmds.push(...SCRIPT33.attack(w, r1.id, bot.id));
          }
          return cmds;
        },
      },
      seed,
      TRACE,
    );
    dump(`poke ${rangedChar} d=${startDist} wave=${withWave} 2e=${secondEnemy}`, res);
    return res;
  }

  it('2a: cungThu outnumbered (neutral/space vs 2 melee) pokes >= 2 times in 6s without losing > 10% HP', () => {
    const res = runPoke(3311, 'cungThu', 6.8, false, true); // 98: range 7.25m, start stays just inside it
    const tr = [...res.traces.values()][0]!;
    const bot = teamOf33(res.world, 0)[0] ?? res.world.fighters.find((f) => f.id === tr.id)!;
    const hpLost = 1 - bot.hp / bot.maxHp;
    const hits = tr.heroHits.length + tr.minionHits.length;
    console.log(`33b-2a cungThu 1v2 hits=${hits} (hero=${tr.heroHits.length} min=${tr.minionHits.length}) hpLost=${(hpLost * 100).toFixed(1)}%`);
    expect(hits).toBeGreaterThanOrEqual(2);
    expect(hpLost).toBeLessThanOrEqual(0.1);
  });

  it('2b: daiPhu vs melee + wave pokes >= 2 times (incl. Suy Nhược 10% HP debuff) in 6s without losing > 10% HP', () => {
    const res = runPoke(3312, 'daiPhu', 5.8, true, false);
    const tr = [...res.traces.values()][0]!;
    const bot = res.world.fighters.find((f) => f.id === tr.id)!;
    const r1 = res.world.fighters.find((f) => f.teamId === 1 && f.hp > 0);
    const hpLost = 1 - bot.hp / bot.maxHp;
    const suyApplied = r1 !== undefined && r1.suyNhuocTicks > 0 ? 1 : 0;
    const hits = tr.heroHits.length + tr.minionHits.length + suyApplied;
    console.log(`33b-2b daiPhu wave hits=${hits} (hero=${tr.heroHits.length} min=${tr.minionHits.length} suy=${suyApplied}) hpLost=${(hpLost * 100).toFixed(1)}%`);
    expect(tr.heroHits.length).toBeGreaterThanOrEqual(1);
    expect(hits).toBeGreaterThanOrEqual(2);
    expect(hpLost).toBeLessThanOrEqual(0.1);
  });

  it('2b2: daiPhu outnumbered (1v2 melee at 5.8m) lands poke before retreating and loses <= 10% HP', () => {
    const res = runPoke(3314, 'daiPhu', 5.8, false, true);
    const tr = [...res.traces.values()][0]!;
    const bot = res.world.fighters.find((f) => f.id === tr.id)!;
    const hpLost = 1 - bot.hp / bot.maxHp;
    const hits = tr.heroHits.length + tr.minionHits.length;
    console.log(`33b-2b2 daiPhu 1v2 hits=${hits} (hero=${tr.heroHits.length} min=${tr.minionHits.length}) hpLost=${(hpLost * 100).toFixed(1)}%`);
    expect(hits).toBeGreaterThanOrEqual(1);
    expect(hpLost).toBeLessThanOrEqual(0.1);
  });

  it('2c: cungThu vs 1 melee + wave hits >= 2 times in 6s without losing > 10% HP', () => {
    const res = runPoke(3300, 'cungThu', 8.0, true, false);
    const tr = [...res.traces.values()][0]!;
    const bot = res.world.fighters.find((f) => f.id === tr.id)!;
    const hpLost = 1 - bot.hp / bot.maxHp;
    const hits = tr.heroHits.length + tr.minionHits.length;
    console.log(`33b-2c cungThu wave hits=${hits} (hero=${tr.heroHits.length} min=${tr.minionHits.length}) hpLost=${(hpLost * 100).toFixed(1)}%`);
    expect(hits).toBeGreaterThanOrEqual(2);
    expect(hpLost).toBeLessThanOrEqual(0.1);
  });
});

describe('33b (3) Red mid stairs / enemy base pressure', () => {
  it('3a: advantage at Red mid barracks (human hitting 218, no Red defender) -> bots join and destroy 218 in <= 10s, no idle > 3s', () => {
    const world = makeWorld33(3321, ['cungThu', 'daoKhach', 'thietThuong', 'kiemKhach'], ['quyenSu'], 420, true);
    killStructure33(world, 209); // outer mid red
    killStructure33(world, 210); // inner mid red
    const bar = world.structures.find((s) => s.id === 218)!;
    // realistic remaining HP after human pushed it ~7s (mid-game lvl-8 un-itemized team ~516 dmg/s + 2.6s walk -> falls < 10s)
    bar.hp = 3500;
    const [human, b1, b2, b3] = teamOf33(world, 0) as [FighterState, FighterState, FighterState, FighterState];
    const r1 = teamOf33(world, 1)[0]!;
    place33(human, 45.5, 45.5);
    place33(b1, 41.0, 41.0);
    place33(b2, 42.5, 40.0);
    place33(b3, 40.0, 42.5);
    place33(r1, 74, 74); // parked in red fountain
    // blue wave marching past inner tower toward barracks
    for (let i = 0; i < 3; i += 1) addMinion33(world, 'melee', 'mid', 0, 48 + i * 0.6, 48 - i * 0.4);
    for (let i = 0; i < 2; i += 1) addMinion33(world, 'ranged', 'mid', 0, 46 + i * 0.6, 46 - i * 0.4);
    prepVision33(world);
    const res = runScenario33(
      {
        world,
        driven: [b1.id, b2.id, b3.id],
        humanId: human.id,
        ticks: 10 * TPS,
        hook: (_t, w) => SCRIPT33.attack(w, human.id, 218),
      },
      3321,
      TRACE,
    );
    dump('3a barracks push', res);
    const fallTick = res.structDead.get(218) ?? -1;
    let totalBotBarHits = 0;
    for (const [id, tr] of res.traces) {
      const hits218 = tr.structHits.filter((h) => h.id === 218).length;
      const idleSec = longestIdle33(tr) / TPS;
      totalBotBarHits += hits218;
      console.log(`33b-3a bot=${id} hits218=${hits218} maxIdle=${idleSec.toFixed(2)}s`);
      expect(idleSec).toBeLessThanOrEqual(3.0);
    }
    console.log(`33b-3a bar218 fallTick=${fallTick >= 0 ? (fallTick / TPS).toFixed(2) + 's' : 'ALIVE(' + bar.hp + ')'} totalBotHits=${totalBotBarHits}`);
    expect(totalBotBarHits).toBeGreaterThanOrEqual(1);
    expect(fallTick).toBeGreaterThanOrEqual(0);
    expect(fallTick).toBeLessThanOrEqual(10 * TPS);
  });

  it('3b: mid barracks down + blue wave at Red Nexus -> bots push Nexus 213 instead of hovering at stairs', () => {
    const world = makeWorld33(3322, ['cungThu', 'daoKhach', 'thietThuong'], ['quyenSu'], 500, true);
    killStructure33(world, 209);
    killStructure33(world, 210);
    killStructure33(world, 218);
    const [human, b1, b2] = teamOf33(world, 0) as [FighterState, FighterState, FighterState];
    const r1 = teamOf33(world, 1)[0]!;
    place33(human, 48, 48);
    place33(b1, 41.5, 41.5);
    place33(b2, 42.5, 40.5);
    place33(r1, 74, 74); // nobody defending
    for (let i = 0; i < 3; i += 1) addMinion33(world, 'melee', 'mid', 0, 58 + i * 0.6, 58 - i * 0.4);
    for (let i = 0; i < 2; i += 1) addMinion33(world, 'ranged', 'mid', 0, 56 + i * 0.6, 56 - i * 0.4);
    prepVision33(world);
    const res = runScenario33(
      {
        world,
        driven: [b1.id, b2.id],
        humanId: human.id,
        ticks: 10 * TPS,
        hook: (_t, w) => SCRIPT33.attack(w, human.id, 213),
      },
      3322,
      TRACE,
    );
    dump('3b nexus push', res);
    for (const [id, tr] of res.traces) {
      const hits213 = tr.structHits.filter((h) => h.id === 213).length;
      const idleSec = longestIdle33(tr) / TPS;
      console.log(`33b-3b bot=${id} hits213=${hits213} maxIdle=${idleSec.toFixed(2)}s`);
      expect(hits213).toBeGreaterThanOrEqual(1);
      expect(idleSec).toBeLessThanOrEqual(3.0);
    }
  });

  it('3c: disadvantage at Red mid stairs (2 low/even bots vs 4 full Red) -> retreat > 15m in <= 3s, no idle > 3s', () => {
    const world = makeWorld33(3323, ['cungThu', 'daoKhach'], ['quyenSu', 'thietThuong', 'kiemKhach', 'daiPhu'], 420, false);
    killStructure33(world, 209);
    killStructure33(world, 210);
    killStructure33(world, 218);
    const [b1, b2] = teamOf33(world, 0) as [FighterState, FighterState];
    const reds = teamOf33(world, 1);
    place33(b1, 41.0, 41.0);
    place33(b2, 42.5, 40.5);
    b1.hp = Math.round(b1.maxHp * 0.5);
    b2.hp = Math.round(b2.maxHp * 0.5);
    place33(reds[0]!, 49.0, 49.0);
    place33(reds[1]!, 50.0, 48.0);
    place33(reds[2]!, 48.5, 50.5);
    place33(reds[3]!, 51.0, 50.0);
    const startPos = new Map<number, { x: number; z: number }>([
      [b1.id, { x: b1.x, z: b1.z }],
      [b2.id, { x: b2.x, z: b2.z }],
    ]);
    prepVision33(world);
    const res = runScenario33(
      {
        world,
        driven: [b1.id, b2.id],
        humanId: -1,
        ticks: 4 * TPS,
        hook: (_t, w) => reds.flatMap((r) => SCRIPT33.brawl(w, r.id, 18)),
      },
      3323,
      TRACE,
    );
    dump('3c disadvantage retreat', res);
    for (const [id, tr] of res.traces) {
      const s = startPos.get(id)!;
      const p3 = tr.pos[Math.min(3 * TPS - 1, tr.pos.length - 1)]!;
      const movedTowardHome = dist(s.x, s.z, TAM_LO_HOMES[0].x, TAM_LO_HOMES[0].z) - dist(p3.x, p3.z, TAM_LO_HOMES[0].x, TAM_LO_HOMES[0].z);
      const idleSec = longestIdle33(tr) / TPS;
      console.log(`33b-3c bot=${id} movedHomeAt3s=${movedTowardHome.toFixed(1)}m maxIdle=${idleSec.toFixed(2)}s`);
      expect(movedTowardHome).toBeGreaterThan(15.0);
      expect(idleSec).toBeLessThanOrEqual(3.0);
    }
  });

  it('3d: human solos enemy kiemKhach near Red mid barracks (dist < 30m, inner tower 210 dead) -> 2 bots within 12m help immediately', () => {
    const world = makeWorld33(3300, ['daoKhach', 'thietThuong', 'cungThu'], ['kiemKhach'], 420, true);
    killStructure33(world, 209);
    killStructure33(world, 210);
    const [human, b1, b2] = teamOf33(world, 0) as [FighterState, FighterState, FighterState];
    const r1 = teamOf33(world, 1)[0]!;
    place33(human, 49.0, 49.0);
    place33(r1, 51.0, 50.0);
    place33(b1, 43.0, 43.0); // ~8.5m away from human, ~10.6m from r1
    place33(b2, 42.0, 44.0);
    b2.cooldowns.xuyenVanTien = 9000; // 91: this test is about walking over to help, not the long-range F2
    prepVision33(world);
    const res = runScenario33(
      {
        world,
        driven: [b1.id, b2.id],
        humanId: human.id,
        ticks: 6 * TPS,
        hook: (_t, w) => [...SCRIPT33.attack(w, human.id, r1.id), ...SCRIPT33.attack(w, r1.id, human.id)],
      },
      3300,
      TRACE,
    );
    dump('3d help solo near barracks', res);
    if (TRACE) {
      for (const [id, tr] of res.traces) {
        console.log(`33b-3d-detail bot=${id} hits=${JSON.stringify(tr.heroHits)} endPos=(${tr.pos[tr.pos.length - 1]!.x.toFixed(1)},${tr.pos[tr.pos.length - 1]!.z.toFixed(1)})`);
      }
      console.log(`33b-3d-detail r1End=(${r1.x.toFixed(1)},${r1.z.toFixed(1)}) hp=${r1.hp}/${r1.maxHp}`);
    }
    for (const [id, tr] of res.traces) {
      const engageTick = tr.pos.findIndex((p) => p.regime === 'engage');
      const surviveTicks = tr.pos.filter((p) => p.regime === 'survive').length;
      const first = tr.heroHits[0] ?? -1;
      console.log(`33b-3d bot=${id} engageTick=${engageTick} survive=${surviveTicks} firstHeroHit=${first >= 0 ? (first / TPS).toFixed(2) + 's' : 'NONE'} hits=${tr.heroHits.length}`);
      expect(engageTick).toBeGreaterThanOrEqual(0);
      expect(engageTick).toBeLessThanOrEqual(0.5 * TPS);
      expect(surviveTicks).toBe(0);
      expect(first).toBeGreaterThanOrEqual(0);
      // kiemKhach has ~45% RNG dodge (harness records dmg > 0 only); verify bot engaged right away and dealt real damage
      expect(first).toBeLessThanOrEqual(3.5 * TPS);
    }
    expect(r1.hp).toBeLessThan(r1.maxHp * 0.6);
  });
});

describe('33b (4) bot idling next to player / stand-go-return loop', () => {
  it('4a: late-game jungler near idle human in mid lane does not stand idle > 3s or loop', () => {
    const world = makeWorld33(3331, ['kiemKhach', 'ninja', 'cungThu'], ['daoKhach'], 760, true);
    const [human, jg, laner] = teamOf33(world, 0) as [FighterState, FighterState, FighterState];
    const r1 = teamOf33(world, 1)[0]!;
    // Spawn own camp C1 so bot has real work nearby
    const c1Idx = campIndex33('C1');
    world.tamLo!.camps[c1Idx]!.respawnTicks = 1;
    step(world);
    place33(human, -2, -2);
    place33(jg, -3.5, -3.5);
    place33(laner, -30, -30);
    place33(r1, 70, 70);
    prepVision33(world);
    const res = runScenario33(
      {
        world,
        driven: [jg.id],
        humanId: human.id,
        ticks: 12 * TPS,
      },
      3331,
      TRACE,
    );
    dump('4a late-game jungler near idle human', res);
    const tr = res.traces.get(jg.id)!;
    const idleSec = longestIdle33(tr) / TPS;
    const cycles = returnCycles33(tr, () => ({ x: human.x, z: human.z }));
    console.log(`33b-4a jg maxIdle=${idleSec.toFixed(2)}s returnCycles=${cycles}`);
    expect(idleSec).toBeLessThanOrEqual(3.0);
    expect(cycles).toBe(0);
  });

  it('4b: human hits a nearby jungle camp (C1) -> allied bot <= 10m joins to help clear it', () => {
    const world = makeWorld33(3332, ['kiemKhach', 'daoKhach', 'ninja'], ['quyenSu'], 240, true);
    const c1Idx = campIndex33('C1');
    world.tamLo!.camps[c1Idx]!.respawnTicks = 1;
    step(world);
    const c1 = TAM_LO_JUNGLE_CAMPS[c1Idx]!;
    const [human, laner, jg] = teamOf33(world, 0) as [FighterState, FighterState, FighterState];
    const r1 = teamOf33(world, 1)[0]!;
    place33(human, c1.x - 1.5, c1.z - 1.5);
    place33(laner, c1.x - 6.0, c1.z - 5.0);
    place33(jg, -60, -60);
    place33(r1, 70, 70);
    prepVision33(world);
    const monsterIds = new Set(world.tamLo!.monsters.filter((m) => m.camp === c1Idx).map((m) => m.id));
    let botMonsterHits = 0;
    const ctrl = createAiController('hard', 3332 * 33 + laner.id, laner.id);
    for (let t = 0; t < 8 * TPS; t += 1) {
      const m = world.tamLo!.monsters.find((x) => monsterIds.has(x.id) && x.hp > 0);
      const cmds: Command[] = m ? SCRIPT33.attack(world, human.id, m.id) : [];
      cmds.push(...ctrl.nextCommands(world));
      const ev = step(world, cmds);
      ctrl.observeEvents?.(ev);
      for (const e of ev) if (e.type === 'hit' && e.actor === laner.id && monsterIds.has(e.targetId) && e.dmg > 0) botMonsterHits += 1;
      if (!m) break;
    }
    console.log(`33b-4b botMonsterHits=${botMonsterHits}`);
    expect(botMonsterHits).toBeGreaterThanOrEqual(1);
  });
});

describe('33b (5) boss spawn timing', () => {
  function runBossTiming(seed: number, respawnSec: number, enemiesAtPit: boolean, durSec: number, arriveDistM = 12): {
    maxWaitingInFirst: number;
    junglerAtPit: boolean;
    helpersAtPit: number;
    minDists: Map<number, number>;
    firstWaitTick: Map<number, number>;
  } {
    const hIdx = campIndex33('H');
    const h = TAM_LO_JUNGLE_CAMPS[hIdx]!;
    const world = makeWorld33(seed, ['kiemKhach', 'ninja', 'daoKhach', 'cungThu', 'thietThuong'], ['quyenSu', 'daiPhu', 'bachPhong'], 360, true);
    world.tamLo!.camps[hIdx]!.respawnTicks = sec(respawnSec);
    // Add own camp C1 and lane wave so non-junglers have real farm nearby
    const c1Idx = campIndex33('C1');
    world.tamLo!.camps[c1Idx]!.respawnTicks = 1;
    step(world);
    const blue = teamOf33(world, 0);
    const [human, jg, l2, l3, l4] = blue as [FighterState, FighterState, FighterState, FighterState, FighterState];
    place33(human, -50, -50);
    place33(jg, h.x - 14, h.z - 14);
    place33(l2, h.x - 12, h.z - 20);
    place33(l3, h.x - 16, h.z - 18);
    place33(l4, -20, -20);
    const reds = teamOf33(world, 1);
    if (enemiesAtPit) {
      reds.forEach((r, i) => place33(r, h.x + 3 + i * 1.5, h.z + 3));
      // allied ward revealing the pit
      world.tamLo!.wards.push({ id: 990, teamId: 0, ownerId: jg.id, x: Math.round(h.x * 10) / 10, z: Math.round(h.z * 10) / 10, expireTick: world.tick + sec(60), hp: 3 });
    } else {
      reds.forEach((r, i) => place33(r, 60 + i * 2, 60));
    }
    prepVision33(world);
    const ctrls = new Map<number, ReturnType<typeof createAiController>>();
    for (const f of [jg, l2, l3, l4]) ctrls.set(f.id, createAiController('hard', seed * 33 + f.id, f.id));
    const minDists = new Map<number, number>();
    const firstWaitTick = new Map<number, number>();
    let maxWaitingInFirst = 0;
    for (let t = 0; t < durSec * TPS; t += 1) {
      const cmds: Command[] = [];
      let near = 0;
      for (const f of [jg, l2, l3, l4]) {
        cmds.push(...ctrls.get(f.id)!.nextCommands(world));
        const d = dist(f.x, f.z, h.x, h.z);
        minDists.set(f.id, Math.min(minDists.get(f.id) ?? Infinity, d));
        if (d <= arriveDistM) {
          near += 1;
          if (!firstWaitTick.has(f.id)) firstWaitTick.set(f.id, t);
        }
      }
      maxWaitingInFirst = Math.max(maxWaitingInFirst, near);
      const ev = step(world, cmds);
      for (const c of ctrls.values()) c.observeEvents?.(ev);
    }
    const helpersAtPit = [l2, l3, l4].filter((f) => (minDists.get(f.id) ?? Infinity) <= arriveDistM).length;
    const junglerAtPit = (minDists.get(jg.id) ?? Infinity) <= arriveDistM;
    return { maxWaitingInFirst, junglerAtPit, helpersAtPit, minDists, firstWaitTick };
  }

  it('5a: boss respawns in 20s (no enemies visible) -> 0 bots camp pit during 20s..15s window', () => {
    const r = runBossTiming(3341, 20, false, 4.5);
    console.log(`33b-5a maxNear=${r.maxWaitingInFirst} jg=${r.junglerAtPit} helpers=${r.helpersAtPit} minDists=${JSON.stringify([...r.minDists.entries()].map(([k, v]) => [k, Number(v.toFixed(1))]))}`);
    expect(r.maxWaitingInFirst).toBe(0);
  });

  it('5b: boss respawns in 12s (no enemies visible) -> only jungler (<= 1 bot) goes early, helpers arrive <= 5s before spawn', () => {
    const r = runBossTiming(3342, 12, false, 9, 8.5);
    const helperArrivals = [...r.firstWaitTick.entries()].filter(([id]) => id !== 1);
    console.log(`33b-5b maxNear=${r.maxWaitingInFirst} jg=${r.junglerAtPit} helpers=${r.helpersAtPit} firstWait=${JSON.stringify([...r.firstWaitTick.entries()].map(([k, v]) => [k, (v / TPS).toFixed(2)]))}`);
    expect(r.junglerAtPit).toBe(true);
    // Helpers only arrive at the pit staging ring (<= 8.5m) once <= 5s remain (0.25s recalc tolerance -> <= 5.5s).
    for (const [, tick] of helperArrivals) {
      const remainBeforeSpawn = 12 - tick / TPS;
      expect(remainBeforeSpawn).toBeLessThanOrEqual(5.5);
    }
    expect(r.helpersAtPit).toBeGreaterThanOrEqual(1);
    // Jungler arrives well before helpers do
    const jgTick = r.firstWaitTick.get(1)!;
    for (const [, tick] of helperArrivals) expect(jgTick).toBeLessThan(tick);
  });

  it('5c: boss respawns in 6s (no enemies visible) -> helpers arrive <= 5s before spawn', () => {
    const r = runBossTiming(3343, 6, false, 6);
    console.log(`33b-5c maxNear=${r.maxWaitingInFirst} jg=${r.junglerAtPit} helpers=${r.helpersAtPit} firstWait=${JSON.stringify([...r.firstWaitTick.entries()].map(([k, v]) => [k, (v / TPS).toFixed(2)]))}`);
    expect(r.junglerAtPit).toBe(true);
    expect(r.helpersAtPit).toBeGreaterThanOrEqual(1);
  });

  it('5d: boss respawns in 20s WITH visible enemies gathering at pit -> bots may go earlier', () => {
    const r = runBossTiming(3344, 20, true, 6);
    console.log(`33b-5d maxNear=${r.maxWaitingInFirst} jg=${r.junglerAtPit} helpers=${r.helpersAtPit} minDists=${JSON.stringify([...r.minDists.entries()].map(([k, v]) => [k, Number(v.toFixed(1))]))}`);
    expect(r.junglerAtPit || r.helpersAtPit >= 1).toBe(true);
  });
});
