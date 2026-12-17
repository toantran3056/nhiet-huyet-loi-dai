import { describe, expect, it } from 'vitest';
import {
  createTamLoAiBrain,
  evaluateTamLoChase,
  findVanishBush,
  pickTamLoDamageSkill,
  tamLoIntelFromFighter,
  towerDangerRadius,
  type TamLoAiBrain,
} from '../aiTamLo';
import { TAM_LO_DIFFICULTY_CONFIG } from '../aiConfig';
import {
  createTamLoWorld,
  findFighter,
  recomputeTamLoVision,
  step,
  TAM_LO_BUSHES,
  TAM_LO_FOUNTAINS,
} from '../../sim';
import { createTamLoMinion } from '../../sim/tamLo/tamLo';
import type { AiDifficulty } from '../flow';
import type { Command, FighterState, SimEvent, TamLoLaneId, TeamId, World } from '../../sim/types';

// 16aq: hand-built scenarios only (no AI-vs-AI matches). Positions / HP are set directly, the brain runs a few ticks.

function makeWorld(): World {
  const world = createTamLoWorld({ seed: 11 });
  world.phase = 'fighting';
  world.phaseTicksLeft = 0;
  world.tick = 4000;
  if (world.tamLo) world.tamLo.elapsedTicks = 4000;
  world.minions.length = 0;
  for (const f of world.fighters) {
    f.cooldowns = {};
    f.tier = 'normal';
    f.inv.gold = 0; // no shop recalls unless a test wants one
    const fnt = TAM_LO_FOUNTAINS[f.teamId];
    f.x = fnt.x + (f.id % 5) * 0.5;
    f.z = fnt.z;
  }
  return world;
}

function place(f: FighterState, x: number, z: number, hpFrac = 1): void {
  f.x = x;
  f.z = z;
  f.hp = Math.round(f.maxHp * hpFrac);
}

function addMinion(world: World, teamId: TeamId, lane: TamLoLaneId, x: number, z: number, hp?: number) {
  const m = createTamLoMinion(5000 + world.minions.length, 'melee', lane, teamId, x, z, 0, 0);
  if (hp !== undefined) m.hp = hp;
  world.minions.push(m);
  return m;
}

interface Bot {
  readonly brain: TamLoAiBrain;
  /** target ids execCombat was asked to fight */
  readonly fought: number[];
}

function makeBot(diff: AiDifficulty, id: number): Bot {
  const fought: number[] = [];
  const brain = createTamLoAiBrain({
    difficulty: diff,
    actorId: id,
    seed: 99 + id * 977,
    execCombat: (obs) => {
      fought.push(obs.opponent.id);
      return [{ actor: id, type: 'target', targetId: obs.opponent.id }];
    },
    resetCombatState: () => {},
  });
  return { brain, fought };
}

function run(world: World, bot: Bot, ticks: number, events: readonly SimEvent[] = []): Command[] {
  const out: Command[] = [];
  recomputeTamLoVision(world);
  bot.brain.observeEvents(events);
  for (let i = 0; i < ticks; i += 1) {
    world.tick += 1;
    if (world.tamLo) world.tamLo.elapsedTicks += 1;
    if (world.tick % 15 === 0) recomputeTamLoVision(world);
    out.push(...bot.brain.nextCommands(world));
  }
  return out;
}

const moves = (c: Command[]) => c.filter((x): x is Extract<Command, { type: 'move' }> => x.type === 'move');
const forActor = (c: Command[], id: number) => c.filter((x) => x.actor === id);

/** Team 0 fighter `id` becomes a kiemKhach mid laner; everybody else a lane-neutral archer / healer. */
function makeMid(world: World, id: number): FighterState {
  const bot = findFighter(world, id)!;
  for (const f of world.fighters) {
    if (f.teamId === bot.teamId) f.characterId = f.id === id ? 'kiemKhach' : f.id % 2 ? 'cungThu' : 'daiPhu';
  }
  return bot;
}

describe('16aq difficulty remap', () => {
  it("'normal' equals the old 'hard' numbers with every new smart flag off", () => {
    const n = TAM_LO_DIFFICULTY_CONFIG.normal;
    expect(n).toMatchObject({
      recalcIntervalTicks: 11,
      reactionDelayTicks: [1, 3],
      retreatHpFrac: 0.3,
      engageAdvantageThreshold: -0.05,
      lastHitMinions: true,
      standDepthOffsetM: -3.0,
      pushWithoutWaveMarginM: 0,
      bushRetreatEscape: true,
      groupPushAt8Min: true,
      lanerBushAmbush: false,
      focusFinishLowHp: true,
      purposefulPlan: false,
      allyAssist: false,
      chaseEval: false,
      skillOnAll: false,
      safeRecall: false,
      brushMemory: false,
    });
    expect(TAM_LO_DIFFICULTY_CONFIG.easy.purposefulPlan).toBe(false);
    expect(TAM_LO_DIFFICULTY_CONFIG.easy.retreatHpFrac).toBe(0.2);
  });

  it('hard / superHard turn the new logic on, superHard with sharper numbers', () => {
    const h = TAM_LO_DIFFICULTY_CONFIG.hard;
    const sh = TAM_LO_DIFFICULTY_CONFIG.superHard;
    for (const c of [h, sh]) {
      expect(c).toMatchObject({
        purposefulPlan: true,
        allyAssist: true,
        chaseEval: true,
        skillOnAll: true,
        safeRecall: true,
        brushMemory: true,
      });
    }
    expect(sh.planCommitTicks).toBeLessThan(h.planCommitTicks);
    expect(sh.idleReplanTicks).toBeLessThan(h.idleReplanTicks);
    expect(sh.reactionDelayTicks[1]).toBeLessThan(h.reactionDelayTicks[1]);
  });
});

describe('16aq Tổng đàn no longer shoots', () => {
  it('a hero beside the enemy Tổng đàn is never shot by it, while a tower still shoots', () => {
    const world = createTamLoWorld({ seed: 5 });
    for (let i = 0; i < 400 && world.phase !== 'fighting'; i += 1) step(world);
    expect(world.phase).toBe('fighting');
    world.minions.length = 0;
    const nexus = world.structures.find((s) => s.structureKind === 'nexus' && s.teamId === 1)!;
    const tower = world.structures.find((s) => s.structureKind === 'tower' && s.teamId === 1 && s.lane === 'mid' && s.tier === 'outer')!;
    const heroes = world.fighters.filter((f) => f.teamId === 0);
    for (const f of world.fighters) {
      const fnt = TAM_LO_FOUNTAINS[f.teamId];
      f.x = fnt.x;
      f.z = fnt.z;
    }
    place(heroes[0]!, nexus.x - 3, nexus.z - 3);
    place(heroes[1]!, tower.x - 3, tower.z - 3);
    const shooters = new Set<number>();
    for (let i = 0; i < 160; i += 1) {
      for (const ev of step(world)) {
        if (ev.type === 'hit' && ev.actor >= 200 && ev.actor < 300) shooters.add(ev.actor);
      }
      for (const h of heroes) h.hp = h.maxHp;
    }
    expect(shooters.has(nexus.id)).toBe(false);
    expect(nexus.targetId).toBeNull();
    expect(shooters.has(tower.id)).toBe(true);
  });
});

describe('16aq skills on everything (hard)', () => {
  it('hard casts a ready damage skill on a minion where normal uses the plain attack', () => {
    const run1 = (diff: AiDifficulty): Command[] => {
      const world = makeWorld();
      const bot = makeMid(world, 1); // kiemKhach, F1 kiemPhap has no cooldown
      place(bot, -21, -21);
      addMinion(world, 0, 'mid', -18, -18);
      addMinion(world, 0, 'mid', -19, -19);
      addMinion(world, 1, 'mid', -21.6, -21.6, 400);
      const cmds = run(world, makeBot(diff, 1), 40);
      return forActor(cmds, 1);
    };
    const hard = run1('hard').filter((c) => c.type === 'skill');
    const normal = run1('normal').filter((c) => c.type === 'skill');
    expect(hard.length).toBeGreaterThan(0);
    expect(hard.every((c) => c.type === 'skill' && c.skillId === 'kiemPhap')).toBe(true);
    expect(normal.length).toBeGreaterThan(0);
    expect(normal.every((c) => c.type === 'skill' && c.skillId === 'normal')).toBe(true);
  });

  it('hard skills an enemy tower it pushes; gap closers and cooldown skills are never picked', () => {
    const world = makeWorld();
    const bot = findFighter(world, 3)!;
    bot.characterId = 'quyenSu';
    for (const f of world.fighters) if (f.teamId === 0 && f.id !== 3) f.characterId = 'cungThu';
    const tower = world.structures.find((s) => s.id === 209)!;
    const m1 = addMinion(world, 0, 'mid', 25, 25);
    addMinion(world, 0, 'mid', 26, 26);
    addMinion(world, 0, 'mid', 24, 24);
    tower.targetId = m1.id;
    // standing in melee reach of the tower body, on the minion side (22b: the old spot 4.5 m off the centre is out of
    // reach, the bot only passed by sprinting away from the tower)
    const tl = Math.hypot(25 - tower.x, 25 - tower.z);
    place(bot, tower.x + ((25 - tower.x) / tl) * 1.8, tower.z + ((25 - tower.z) / tl) * 1.8);
    const cmds = forActor(run(world, makeBot('hard', 3), 30), 3).filter((c) => c.type === 'skill');
    expect(cmds.length).toBeGreaterThan(0);
    expect(cmds.some((c) => c.type === 'skill' && c.skillId === 'luot')).toBe(false);

    // pure picker: a ready AoE (daoPhap) beats nothing, dash skills are never chosen, cooldown skills are skipped
    const dao = findFighter(world, 4)!;
    dao.characterId = 'daoKhach';
    dao.cooldowns = {};
    expect(pickTamLoDamageSkill(dao, world, 1.2, { clusterExtra: 2 }).skillId).toBe('daoPhap');
    dao.cooldowns = { daoPhap: 30 };
    expect(pickTamLoDamageSkill(dao, world, 1.2, {}).skillId).toBe('normal');
    const ninja = findFighter(world, 2)!;
    ninja.characterId = 'ninja';
    ninja.cooldowns = {};
    const pick = pickTamLoDamageSkill(ninja, world, 1.2, {});
    expect(['luotNinja', 'baoDoc', 'kinhCong']).not.toContain(pick.skillId);
  });
});

describe('16aq chase evaluation', () => {
  it('commits to a low-HP enemy outside any tower, retreats from one under an enemy tower when low', () => {
    const world = makeWorld();
    const me = makeMid(world, 1);
    const enemy = findFighter(world, 6)!;
    enemy.characterId = 'cungThu';

    // open ground, enemy at 30% HP, ~4 m away
    place(me, -10, -10);
    place(enemy, -7, -7, 0.3);
    const free = evaluateTamLoChase({
      world,
      self: me,
      target: tamLoIntelFromFighter(enemy),
      others: [],
      windowTicks: TAM_LO_DIFFICULTY_CONFIG.hard.chaseWindowTicks,
    });
    expect(free.underTower).toBe(false);
    expect(free.kill).toBe(true);
    expect(free.feasible).toBe(true);

    // same enemy standing under an alive enemy tower, bot low on HP
    const tower = world.structures.find((s) => s.id === 209)!;
    place(enemy, tower.x - 5, tower.z - 5, 0.3);
    place(me, tower.x - 13, tower.z - 13, 0.3);
    const covered = evaluateTamLoChase({
      world,
      self: me,
      target: tamLoIntelFromFighter(enemy),
      others: [],
      windowTicks: TAM_LO_DIFFICULTY_CONFIG.hard.chaseWindowTicks,
    });
    expect(covered.underTower).toBe(true);
    expect(covered.feasible).toBe(false);
  });

  it('the hard bot chases the weak enemy in the open but backs off from the same enemy under a tower', () => {
    const open = makeWorld();
    const meO = makeMid(open, 1);
    const enO = findFighter(open, 6)!;
    enO.characterId = 'cungThu';
    place(meO, -10, -10);
    place(enO, -7, -7, 0.3);
    const botO = makeBot('hard', 1);
    run(open, botO, 30);
    expect(botO.brain.getIntent()).toBe('CHASE');
    expect(botO.fought).toContain(enO.id);

    const covered = makeWorld();
    const meC = makeMid(covered, 1);
    const enC = findFighter(covered, 6)!;
    enC.characterId = 'cungThu';
    const tower = covered.structures.find((s) => s.id === 209)!;
    place(enC, tower.x - 5, tower.z - 5, 0.3);
    place(meC, tower.x - 14.5, tower.z - 14.5, 0.4);
    const botC = makeBot('hard', 1);
    const cmds = forActor(run(covered, botC, 40), 1);
    expect(botC.fought).not.toContain(enC.id);
    for (const c of moves(cmds)) {
      // never walks into the tower's range
      expect(Math.hypot(c.x - tower.x, c.z - tower.z)).toBeGreaterThanOrEqual(towerDangerRadius(tower) - 0.7);
    }
  });
});

describe('16aq brush memory', () => {
  const bush = TAM_LO_BUSHES[0]!;
  const c0 = bush.circles[0]!;
  // approach direction: from the bush towards the origin of the map (stays inside the arena)
  const dirLen = Math.hypot(c0.x, c0.z) || 1;
  const ux = -c0.x / dirLen;
  const uz = -c0.z / dirLen;

  /** enemy walks towards the bush in 1 m steps (visible), then enters it (hidden). */
  function vanish(world: World, bot: Bot, enemy: FighterState): void {
    const startDist = c0.r + 4;
    for (let k = 0; k <= 4; k += 1) {
      const d = startDist - k; // 4 m ... 0 m outside the rim
      place(enemy, c0.x + ux * (c0.r + d), c0.z + uz * (c0.r + d), 0.3);
      run(world, bot, 2);
    }
    place(enemy, c0.x, c0.z, 0.3); // inside the bush: hidden from the bot's team
    recomputeTamLoVision(world);
  }

  it('findVanishBush picks the bush an enemy was heading into', () => {
    const rec = { x: c0.x + ux * (c0.r + 2.5), z: c0.z + uz * (c0.r + 2.5), vx: -ux * 0.1, vz: -uz * 0.1, bushIdx: -1 };
    expect(findVanishBush(rec)).toBe(0);
    expect(findVanishBush({ ...rec, vx: ux * 0.1, vz: uz * 0.1 })).toBe(-1); // walking away
  });

  it('keeps chasing a 30% HP enemy into the brush, then re-acquires it', () => {
    const world = makeWorld();
    const me = makeMid(world, 1);
    const enemy = findFighter(world, 6)!;
    enemy.characterId = 'cungThu';
    const bot = makeBot('hard', 1);
    place(me, c0.x + ux * (c0.r + 6), c0.z + uz * (c0.r + 6));
    vanish(world, bot, enemy);
    expect(world.fighters.find((f) => f.id === enemy.id)!.visibleMask! & 1).toBe(0);
    const cmds = forActor(run(world, bot, 20), 1);
    expect(bot.brain.getIntent()).toBe('SEARCH_BUSH');
    const mv = moves(cmds);
    expect(mv.length).toBeGreaterThan(0);
    const last = mv[mv.length - 1]!;
    expect(Math.hypot(last.x - c0.x, last.z - c0.z)).toBeLessThan(Math.hypot(me.x - c0.x, me.z - c0.z));

    // the bot walks into the brush: the enemy there is revealed and fought
    place(me, c0.x + ux * 0.5, c0.z + uz * 0.5);
    recomputeTamLoVision(world);
    expect(world.fighters.find((f) => f.id === enemy.id)!.visibleMask! & 1).toBe(1);
    run(world, bot, 30);
    expect(bot.fought).toContain(enemy.id);
  });

  it('does not walk into the brush when the chase is not feasible (bot hurt, enemy cover)', () => {
    const world = makeWorld();
    const me = makeMid(world, 1);
    const enemy = findFighter(world, 6)!;
    enemy.characterId = 'cungThu';
    const bot = makeBot('hard', 1);
    const start = { x: c0.x + ux * (c0.r + 6), z: c0.z + uz * (c0.r + 6) };
    place(me, start.x, start.z, 0.4); // hurt: no face-checking the brush
    vanish(world, bot, enemy);
    place(me, start.x, start.z, 0.4);
    const cmds = forActor(run(world, bot, 20), 1);
    expect(bot.brain.getIntent()).not.toBe('SEARCH_BUSH');
    for (const c of moves(cmds)) {
      expect(Math.hypot(c.x - c0.x, c.z - c0.z)).toBeGreaterThan(c0.r);
    }
  });
});

describe('16aq safe recall', () => {
  it('low-HP bot with an enemy 8 m away walks off first and only recalls once clear', () => {
    const world = makeWorld();
    const me = findFighter(world, 1)!;
    const enemy = findFighter(world, 6)!;
    place(me, -20, -20, 0.2);
    place(enemy, -14.3, -14.3); // ~8 m away
    const bot = makeBot('hard', 1);
    const near = forActor(run(world, bot, 30), 1);
    expect(near.some((c) => c.type === 'recall')).toBe(false);
    expect(moves(near).length).toBeGreaterThan(0);

    // 13 m: the old 12 m rule would recall, the hard rule (14 m) still walks
    place(enemy, -20 + 13 / Math.SQRT2, -20 + 13 / Math.SQRT2);
    const mid = forActor(run(world, bot, 30), 1);
    expect(mid.some((c) => c.type === 'recall')).toBe(false);

    // 20 m is still inside the 22b safe-recall radius (22 m): no recall yet
    place(enemy, -20 + 20 / Math.SQRT2, -20 + 20 / Math.SQRT2);
    const twenty = forActor(run(world, bot, 30), 1);
    expect(twenty.some((c) => c.type === 'recall')).toBe(false);

    // the enemy leaves for good: once its 4 s memory near us expires, the bot (inside its own tower ring) recalls
    place(enemy, 60, 60);
    const clear = forActor(run(world, bot, 5 * 48), 1);
    expect(clear.some((c) => c.type === 'recall')).toBe(true);
  });

  it('a hurt bot standing at its own tower recalls there instead of idling', () => {
    const world = makeWorld();
    const me = findFighter(world, 1)!;
    const tower = world.structures.find((s) => s.id === 202)!; // own outer mid tower
    place(me, tower.x - 2.5, tower.z - 2.5, 0.22);
    addMinion(world, 1, 'mid', tower.x + 2, tower.z + 2); // an enemy minion near the tower
    const cmds = forActor(run(world, makeBot('hard', 1), 120), 1);
    expect(cmds.some((c) => c.type === 'recall')).toBe(true);
  });
});

describe('16aq roam / help adjacent lane', () => {
  it('mid bot leaves a quiet lane for a low-HP ally fighting on top lane', () => {
    const world = makeWorld();
    const me = makeMid(world, 1);
    const ally = findFighter(world, 0)!;
    const enemy = findFighter(world, 6)!;
    place(me, -40, -40);
    // top lane of team 0 runs along x ~ -66 (see detectHumanLane test): ally and its attacker there
    place(ally, -66, -30, 0.3);
    place(enemy, -62, -28);
    ally.characterId = 'cungThu';
    const bot = makeBot('hard', 1);
    const cmds = forActor(run(world, bot, 40), 1);
    expect(bot.brain.getIntent()).toBe('ROAM_GANK');
    const mv = moves(cmds);
    expect(mv.length).toBeGreaterThan(0);
    const last = mv[mv.length - 1]!;
    expect(Math.hypot(last.x - ally.x, last.z - ally.z)).toBeLessThan(Math.hypot(me.x - ally.x, me.z - ally.z));
  });

  it('does not roam from a hurt or non-quiet position, nor with normal difficulty', () => {
    const base = (): { world: World; me: FighterState } => {
      const world = makeWorld();
      const me = makeMid(world, 1);
      const ally = findFighter(world, 0)!;
      const enemy = findFighter(world, 6)!;
      place(me, -40, -40);
      place(ally, -66, -30, 0.3);
      place(enemy, -62, -28);
      return { world, me };
    };
    const a = base();
    a.me.hp = Math.round(a.me.maxHp * 0.4);
    const botA = makeBot('hard', 1);
    run(a.world, botA, 40);
    expect(botA.brain.getIntent()).not.toBe('ROAM_GANK');

    const b = base();
    const botB = makeBot('normal', 1);
    run(b.world, botB, 40);
    expect(botB.brain.getIntent()).not.toBe('ROAM_GANK');
  });
});

describe('16aq anti-idle', () => {
  it('a hard bot idling at its own tower re-plans within ~4 s and goes forward / recalls', () => {
    const world = makeWorld();
    const me = findFighter(world, 1)!;
    const tower = world.structures.find((s) => s.id === 202)!; // own outer mid tower
    place(me, tower.x - 3, tower.z - 3);
    const bot = makeBot('hard', 1);
    const cfg = TAM_LO_DIFFICULTY_CONFIG.hard;
    const early = forActor(run(world, bot, cfg.idleReplanTicks - 30), 1);
    const later = forActor(run(world, bot, 90), 1);
    // 18b: "goes forward" = leaves the idle spot for a lane point >= 6 m away. The old check (x + z grows) only held
    // because the long move to the bot lane used to detour through the map centre (0, 0); 18b caps such detours.
    const forward = moves(later).some((c) => Math.hypot(c.x - me.x, c.z - me.z) > 6);
    expect(forward || later.some((c) => c.type === 'recall')).toBe(true);
    expect(early.some((c) => c.type === 'recall')).toBe(false);
  });
});
