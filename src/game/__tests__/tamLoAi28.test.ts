import { describe, expect, it } from 'vitest';
import { createAiController } from '../ai';
import { createTamLoAiBrain, type TamLoAiBrain } from '../aiTamLo';
import {
  estimateTamLoCampFight,
  shouldHoldTamLoCamp,
  shouldStartTamLoCamp,
  TAM_LO_CAMP_HOLD_CAMP_HP_FRAC,
} from '../aiTamLoJungle';
import type { AiDifficulty } from '../flow';
import { buildTamLoRoster, createTamLoWorld, findFighter, recomputeTamLoVision, step } from '../../sim';
import { BUFF_EYE_RADIUS, BUFF_EYE_TICKS, JUNGLE_CAMP_I1, JUNGLE_MONSTERS, TAM_LO_JUNGLE_CAMPS, jungleScaledHp, sec } from '../../sim/tamLo/jungle';
import { applyDamageToMonster } from '../../sim/tamLo/jungleStep';
import { TAM_LO_TICKS_PER_REAL_SEC } from '../../sim/tamLo/mapConfig';
import { isTamLoBodyClearAt } from '../../sim/tamLo/nav';
import { getTamLoBushIndex, isTamLoPointVisibleToTeam } from '../../sim/tamLo/vision';
import { TAM_LO_FOG_GRID_SIZE, fillTamLoFogField } from '../../render/arena/tamLoFog';
import type { FighterState, MonsterState, World } from '../../sim/types';

// 28: hand-built <= 15s scenarios (fixed seeds) for the camp start / hold rules. No AI-vs-AI.

const TPS = TAM_LO_TICKS_PER_REAL_SEC;
const CAMP = (name: string): number => TAM_LO_JUNGLE_CAMPS.findIndex((c) => c.name === name);

function makeWorld(seed: number, chars: Readonly<Record<number, string>>, elapsed = sec(60)): World {
  const roster = buildTamLoRoster([], seed).map((slot) => (chars[slot.id] ? { ...slot, characterId: chars[slot.id]! } : slot));
  const world = createTamLoWorld({ seed, roster });
  world.phase = 'fighting';
  world.phaseTicksLeft = 0;
  world.tick = elapsed;
  world.tamLo!.elapsedTicks = elapsed;
  world.minions.length = 0;
  for (const f of world.fighters) {
    f.cooldowns = {};
    f.inv.gold = 0;
  }
  const keep = new Set(Object.keys(chars).map(Number));
  for (const f of world.fighters) {
    if (!keep.has(f.id)) {
      f.hp = 0;
      f.state = 'dead';
      f.respawnTicks = 1e9;
    }
  }
  // only camps we spawn by hand
  for (const c of world.tamLo!.camps) c.respawnTicks = 1e9;
  return world;
}

function spawnNow(world: World, idx: number): MonsterState[] {
  world.tamLo!.camps[idx]!.respawnTicks = 1;
  step(world);
  return world.tamLo!.monsters.filter((m) => m.camp === idx);
}

function placeNear(f: FighterState, m: MonsterState, hpFrac: number, dist = 1.8): void {
  const camp = TAM_LO_JUNGLE_CAMPS[m.camp]!;
  for (let a = 0; a < 16; a += 1) {
    const ang = (a * Math.PI) / 8;
    const x = m.x + Math.cos(ang) * dist;
    const z = m.z + Math.sin(ang) * dist;
    if (isTamLoBodyClearAt(x, z) && Math.hypot(x - camp.x, z - camp.z) <= camp.leash - 1) {
      f.x = x;
      f.z = z;
      f.hp = Math.round(f.maxHp * hpFrac);
      f.mp = f.maxMp;
      f.state = 'idle';
      f.moveTarget = null;
      f.targetId = null;
      return;
    }
  }
  throw new Error('no free spot');
}

function brainFor(diff: AiDifficulty, seed: number, actorId: number): TamLoAiBrain {
  const base = createAiController(diff, seed, actorId);
  return createTamLoAiBrain({ difficulty: diff, actorId, seed, execCombat: (obs) => base.nextCommandsFromObs(obs), resetCombatState: () => {} });
}

describe('28 camp estimate (pure)', () => {
  it('a 0:20 Sơn tặc is a safe solo start at full HP, not at 20% HP', () => {
    const k = 0.7116;
    const st = { monsterKind: 'sonTac' as const, hp: jungleScaledHp('sonTac', k), maxHp: jungleScaledHp('sonTac', k), power: k };
    const est = estimateTamLoCampFight([st], 186 / TPS * 0.8, 1);
    expect(est.campHpFrac).toBe(1);
    expect(shouldStartTamLoCamp(est, 1450, 0)).toBe(true);
    expect(shouldStartTamLoCamp(est, 290, 0)).toBe(false);
    // potions count
    expect(shouldStartTamLoCamp(est, 400, 0)).toBe(false);
    expect(shouldStartTamLoCamp(est, 400, 2 * 0.3 * 1450)).toBe(true);
  });

  it('Dị nhân counts its 5 small ones; damage-free Dã miêu costs nothing', () => {
    const k = 1;
    const one = estimateTamLoCampFight([{ monsterKind: 'diNhan', hp: 1200, maxHp: 1200, power: k }], 3, 1);
    const plain = estimateTamLoCampFight([{ monsterKind: 'coc', hp: 1200, maxHp: 1200, power: k }], 3, 1);
    expect(one.killTicks).toBeCloseTo((1200 + 5 * JUNGLE_MONSTERS.diNhanNho.hp) / 3, 6);
    expect(plain.killTicks).toBeCloseTo(400, 6);
    expect(estimateTamLoCampFight([{ monsterKind: 'daMieu', hp: 350, maxHp: 350, power: 0.7 }], 2, 1).dmgTaken).toBe(0);
  });

  it('hold: <= 35% camp HP is finished unless HP < 20% or an enemy hero closes in', () => {
    const est = { killTicks: 500, dmgTaken: 5000, campHpFrac: TAM_LO_CAMP_HOLD_CAMP_HP_FRAC };
    expect(shouldHoldTamLoCamp({ est, selfHp: 300, selfHpFrac: 0.25, potionHeal: 0, enemyClose: false })).toBe(true);
    expect(shouldHoldTamLoCamp({ est, selfHp: 200, selfHpFrac: 0.19, potionHeal: 0, enemyClose: false })).toBe(false);
    expect(shouldHoldTamLoCamp({ est, selfHp: 900, selfHpFrac: 0.9, potionHeal: 0, enemyClose: true })).toBe(false);
    // above 35%: only while the rest is still finishable
    const big = { killTicks: 500, dmgTaken: 600, campHpFrac: 0.6 };
    expect(shouldHoldTamLoCamp({ est: big, selfHp: 1000, selfHpFrac: 0.7, potionHeal: 0, enemyClose: false })).toBe(true);
    expect(shouldHoldTamLoCamp({ est: big, selfHp: 500, selfHpFrac: 0.35, potionHeal: 0, enemyClose: false })).toBe(false);
  });
});

describe('28 bot camp start / hold (scenarios)', () => {
  /** Hard ninja jungler (id 1) on B1; `campHp` share of Sơn tặc HP left, bot at `hpFrac`. */
  function holdScenario(diff: AiDifficulty, hpFrac: number, campHp: number, enemyAt: number | null): { killed: boolean; recalled: boolean; left: boolean; hpEnd: number } {
    const chars: Record<number, string> = { 1: 'ninja' };
    if (enemyAt !== null) chars[6] = 'kiemKhach';
    const world = makeWorld(2801, chars);
    const [st] = spawnNow(world, CAMP('B1'));
    const bot = findFighter(world, 1)!;
    placeNear(bot, st!, hpFrac);
    if (enemyAt !== null) {
      const foe = findFighter(world, 6)!;
      placeNear(foe, st!, 1, enemyAt);
    }
    st!.hp = Math.round(st!.maxHp * campHp);
    applyDamageToMonster(world, st!, bot.id, 1, []); // the fight is on: the camp aggroes the bot
    bot.targetId = st!.id;
    bot.autoAttack = true;
    recomputeTamLoVision(world);
    const brain = brainFor(diff, 2801, 1);
    const camp = TAM_LO_JUNGLE_CAMPS[st!.camp]!;
    let killed = false;
    let recalled = false;
    let left = false;
    for (let t = 0; t < 10 * TPS && !killed; t += 1) {
      const cmds = brain.nextCommands(world);
      if (cmds.some((c) => c.type === 'recall')) recalled = true;
      const ev = step(world, cmds);
      brain.observeEvents(ev);
      if (ev.some((e) => e.type === 'death' && e.actor === st!.id)) killed = true;
      if (Math.hypot(bot.x - camp.x, bot.z - camp.z) > camp.leash + 2) left = true;
    }
    return { killed, recalled, left, hpEnd: bot.hp / bot.maxHp };
  }

  it('hard: at 40% HP (under the soft-recall line) the bot finishes a Sơn tặc at 30% instead of leaving', () => {
    const r = holdScenario('hard', 0.4, 0.3, null);
    console.log(`28-hold hard killed=${r.killed} recalled=${r.recalled} left=${r.left} hp=${r.hpEnd.toFixed(2)}`);
    expect(r.recalled).toBe(false);
    expect(r.left).toBe(false);
    expect(r.killed).toBe(true);
  });

  it('normal: at 34% HP a Sơn tặc at 20% is finished (HP drops under the 30% retreat line meanwhile)', () => {
    const r = holdScenario('normal', 0.34, 0.2, null);
    console.log(`28-hold normal killed=${r.killed} recalled=${r.recalled} left=${r.left} hp=${r.hpEnd.toFixed(2)}`);
    expect(r.recalled).toBe(false);
    expect(r.killed).toBe(true);
  });

  it('hard: an enemy hero next to the camp breaks the hold (no blind finish at 25% HP)', () => {
    const r = holdScenario('hard', 0.25, 0.3, 4);
    console.log(`28-hold enemy killed=${r.killed} recalled=${r.recalled} left=${r.left} hp=${r.hpEnd.toFixed(2)}`);
    expect(r.killed).toBe(false);
  });

  it('hard: a jungler at 25% HP does not start a full Sơn tặc', () => {
    const world = makeWorld(2802, { 1: 'ninja' });
    const [st] = spawnNow(world, CAMP('B1'));
    const bot = findFighter(world, 1)!;
    placeNear(bot, st!, 0.25, 5);
    bot.inv.potions = 0;
    recomputeTamLoVision(world);
    const brain = brainFor('hard', 2802, 1);
    let hit = false;
    for (let t = 0; t < 5 * TPS; t += 1) {
      const cmds = brain.nextCommands(world);
      const ev = step(world, cmds);
      brain.observeEvents(ev);
      if (ev.some((e) => e.type === 'hit' && e.actor === bot.id && e.targetId === st!.id)) hit = true;
    }
    expect(hit).toBe(false);
    expect(st!.hp).toBe(st!.maxHp);
  });
});

describe('28 Mắt soi sáng renders lit (fog field = sim vision)', () => {
  it('the 14.4m circle around the lit den is bright on the ground / minimap fog field, own team only', () => {
    const world = makeWorld(2803, { 0: 'kiemKhach', 5: 'kiemKhach' });
    const blueHero = findFighter(world, 0)!;
    const redHero = findFighter(world, 5)!;
    blueHero.x = -70;
    blueHero.z = -70;
    redHero.x = 70;
    redHero.z = 70;
    const den = TAM_LO_JUNGLE_CAMPS[JUNGLE_CAMP_I1]!;
    const size = TAM_LO_FOG_GRID_SIZE;
    const half = world.config.arenaHalfSize;
    const cell = (field: Uint8Array, x: number, z: number): number =>
      field[Math.floor(((z + half) / (2 * half)) * size) * size + Math.floor(((x + half) / (2 * half)) * size)]!;
    // a few open (non-bush) sample points inside the circle
    const pts: { x: number; z: number }[] = [];
    for (let k = 0; k < 16 && pts.length < 4; k += 1) {
      const a = (k * Math.PI) / 8;
      for (const r of [3, 8, 12]) {
        const x = den.x + Math.cos(a) * r;
        const z = den.z + Math.sin(a) * r;
        if (getTamLoBushIndex(x, z) < 0 && pts.length < 4) pts.push({ x, z });
      }
    }
    expect(pts.length).toBe(4);
    const field = new Uint8Array(size * size);
    fillTamLoFogField(world, 0, field, size);
    for (const p of pts) expect(cell(field, p.x, p.z)).toBe(0);
    blueHero.inv.eye1 = BUFF_EYE_TICKS;
    fillTamLoFogField(world, 0, field, size);
    for (const p of pts) {
      expect(isTamLoPointVisibleToTeam(world, p.x, p.z, 0)).toBe(true);
      expect(cell(field, p.x, p.z)).toBeGreaterThan(200);
    }
    // outside the circle stays dark; the other team sees nothing new
    const out = { x: den.x + (BUFF_EYE_RADIUS + 3), z: den.z };
    expect(cell(field, out.x, out.z)).toBe(0);
    fillTamLoFogField(world, 1, field, size);
    for (const p of pts) expect(cell(field, p.x, p.z)).toBe(0);
  });
});
