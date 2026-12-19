// 31: hand-built Tam Lộ boss scenarios (<= 15s sim each). Hard bots + one scripted "human" ally (tier 'human', walks to
// the boss and locks it with auto-attack), per-tick trace of intent / regime / jungle mode / reason of every blue bot.
// Shared by the fixed test (tamLoAi31.test.ts) and ad-hoc diagnosis (AI31_TRACE=1).
import { createAiController, type AiController } from '../ai';
import { buildTamLoRoster, createTamLoWorld, recomputeTamLoVision, step } from '../../sim';
import { TAM_LO_JUNGLE_CAMPS, sec } from '../../sim/tamLo/jungle';
import { TAM_LO_LANE_ROUTES, TAM_LO_MINION_ID_BASE, TAM_LO_TICKS_PER_REAL_SEC } from '../../sim/tamLo/mapConfig';
import { isTamLoBodyClearAt } from '../../sim/tamLo/nav';
import { createTamLoMinion } from '../../sim/tamLo/tamLo';
import { TAM_LO_XP_THRESHOLDS, grantTamLoXp } from '../../sim/tamLo/levels';
import type { Command, FighterState, MinionKind, MonsterState, World } from '../../sim/types';

export const TPS = TAM_LO_TICKS_PER_REAL_SEC;
export type Boss31 = 'G' | 'H';
export type Scenario31 = 'a' | 'b' | 'c' | 'd' | 'e';

function clear(x: number, z: number): { x: number; z: number } {
  for (let r = 0; r < 8; r += 0.4) {
    for (let a = 0; a < 16; a += 1) {
      const px = x + Math.cos((a / 16) * Math.PI * 2) * r;
      const pz = z + Math.sin((a / 16) * Math.PI * 2) * r;
      if (isTamLoBodyClearAt(px, pz)) return { x: px, z: pz };
    }
  }
  throw new Error('no clear point near ' + x + ',' + z);
}

function place(f: FighterState, x: number, z: number): void {
  const p = clear(x, z);
  f.x = p.x;
  f.z = p.z;
}

/** Blue: 0 human kiemKhach, 1 ninja (jungler), 2 daoKhach, 3 cungThu, 4 thietThuong. Red: 5 heroes parked at their base. */
const BLUE = ['kiemKhach', 'ninja', 'daoKhach', 'cungThu', 'thietThuong'];
const RED = ['quyenSu', 'daiPhu', 'bachPhong', 'kiemKhach', 'daoKhach'];

function makeWorld(seed: number, elapsed: number): World {
  const per: [number, number] = [0, 0];
  const roster = buildTamLoRoster([], seed, 5).map((slot) => {
    const i = per[slot.teamId]++;
    const ch = (slot.teamId === 0 ? BLUE : RED)[i]!;
    return { ...slot, characterId: ch, tier: slot.teamId === 0 && i === 0 ? ('human' as const) : slot.tier };
  });
  const world = createTamLoWorld({ seed, roster });
  world.phase = 'fighting';
  world.phaseTicksLeft = 0;
  world.tick = elapsed;
  world.tamLo!.elapsedTicks = elapsed;
  world.minions.length = 0;
  // every other camp (the other boss included) respawns in 2 minutes: down for the whole scenario, not 'late game'
  for (const c of world.tamLo!.camps) c.respawnTicks = sec(120);
  world.tamLo!.monsters.length = 0;
  // mid-game heroes (level 8, like ~7-8 min in a real match) so the time-scaled bosses are a fair fight
  for (const f of world.fighters) grantTamLoXp(world, f, TAM_LO_XP_THRESHOLDS[8]!, []);
  for (const f of world.fighters) {
    f.cooldowns = {};
    f.inv.gold = 0;
    f.moveTarget = null;
    f.targetId = null;
    f.state = 'idle';
    f.hp = f.maxHp;
    f.mp = f.maxMp;
  }
  // red heroes idle deep in their base (alive, unseen)
  const redSpots: [number, number][] = [
    [52, 60],
    [56, 56],
    [60, 52],
    [48, 62],
    [62, 48],
  ];
  world.fighters.filter((f) => f.teamId === 1).forEach((f, i) => place(f, ...redSpots[i]!));
  return world;
}

function spawnCamp(world: World, name: string): void {
  const idx = TAM_LO_JUNGLE_CAMPS.findIndex((c) => c.name === name);
  world.tamLo!.camps[idx]!.respawnTicks = 1;
  step(world);
}

export function bossCamp(b: Boss31): { idx: number; x: number; z: number } {
  const idx = TAM_LO_JUNGLE_CAMPS.findIndex((c) => c.name === b);
  const c = TAM_LO_JUNGLE_CAMPS[idx]!;
  return { idx, x: c.x, z: c.z };
}

export function bossOf(world: World, b: Boss31): MonsterState | undefined {
  const { idx } = bossCamp(b);
  return world.tamLo!.monsters.find((m) => m.camp === idx && m.hp > 0);
}

export interface World31 {
  readonly world: World;
  readonly boss: Boss31;
  /** Bots (blue) that should be at / fighting the boss. */
  readonly bossBots: readonly number[];
  /** All AI-driven fighters (blue bots). */
  readonly driven: readonly number[];
  readonly humanId: number;
  /** Tick (relative) when the human starts walking to the boss (scenario a), 0 = at once. */
  readonly humanGoTick: number;
  readonly ticks: number;
  /** Scenario hook run before each tick (scripted enemies). */
  readonly hook?: (t: number, world: World) => Command[];
}

let minionSeq = 0;
function addMinion(world: World, kind: MinionKind, t: 0 | 1, x: number, z: number): void {
  const p = clear(x, z);
  const route = TAM_LO_LANE_ROUTES[t].mid.waypoints;
  const m = createTamLoMinion(TAM_LO_MINION_ID_BASE + 700 + minionSeq++, kind, 'mid', t, p.x, p.z, 0, world.tick);
  m.waypointIndex = route.length - 1;
  world.minions.push(m);
}

export interface Opts31 {
  /** Gold of every blue bot (a full purse makes the shop-recall branch want to leave). */
  readonly gold?: number;
  /** HP fraction of the blue bots at the start. */
  readonly botHp?: number;
  /** Scenario a: the human stays where it is (nobody comes to the pit). */
  readonly humanStays?: boolean;
  /** This many red heroes are dead (respawn in 25s): the team planner sees a push window. */
  readonly redDead?: number;
  /** Two red heroes hit our far bot outer tower (204) from 2s: a non-urgent defense call. */
  readonly outerTowerPoke?: boolean;
}

export function buildScenario31(id: Scenario31, seed: number, boss: Boss31 = 'H', opts: Opts31 = {}): World31 {
  minionSeq = 0;
  const world = makeWorld(seed, sec(boss === 'G' ? 500 : 400));
  for (const f of world.fighters) {
    if (f.teamId !== 0 || f.tier === 'human') continue;
    f.inv.gold = opts.gold ?? 0;
    if (opts.botHp !== undefined) f.hp = Math.round(f.maxHp * opts.botHp);
  }
  spawnCamp(world, boss);
  const c = bossCamp(boss);
  const blue = world.fighters.filter((f) => f.teamId === 0);
  const [human, jg, l2, l3, l4] = blue as [FighterState, FighterState, FighterState, FighterState, FighterState];
  // laners far from the pit (> 45m: not objective helpers) unless a scenario puts them at the boss
  place(l2, 5, -58);
  place(l3, -20, -20);
  place(l4, -71, -20);
  if (boss === 'G') {
    place(l3, -58, 5);
  }
  const toward = (f: FighterState, dx: number, dz: number): void => place(f, c.x + dx, c.z + dz);
  const reds = world.fighters.filter((f) => f.teamId === 1);
  for (let i = 0; i < (opts.redDead ?? 0); i += 1) {
    const r = reds[i]!;
    r.hp = 0;
    r.state = 'dead';
    r.respawnTicks = 25 * TPS;
  }
  let pokeHook: World31['hook'];
  if (opts.outerTowerPoke) {
    const tw = world.structures.find((x) => x.id === 204)!;
    const pokers = reds.slice(3, 5);
    pokers.forEach((r, i) => place(r, tw.x + 4 + i, tw.z + 3));
    pokeHook = (t, w) => {
      const out: Command[] = [];
      if (t < 2 * TPS) return out;
      for (const r of pokers) {
        const rr = w.fighters.find((f) => f.id === r.id)!;
        if (rr.hp > 0 && (rr.targetId !== tw.id || !rr.autoAttack)) out.push({ actor: rr.id, type: 'target', targetId: tw.id, autoAttack: true });
      }
      return out;
    };
  }
  if (id === 'a' && opts.humanStays) {
    // nobody comes: the other bots are down for good
    for (const f of [l2, l3, l4]) {
      f.hp = 0;
      f.state = 'dead';
      f.respawnTicks = 1e9;
    }
  }
  if (id === 'a') {
    // the jungler waits at the pit alone; the human walks in from ~16m after 2s
    const h = TAM_LO_JUNGLE_CAMPS[c.idx]!;
    const dir = boss === 'H' ? { x: 0, z: -1 } : { x: -1, z: 0 };
    toward(jg, dir.x * 8, dir.z * 8);
    place(human, h.x + dir.x * 22, h.z + dir.z * 22);
    recomputeTamLoVision(world);
    return { world, boss, bossBots: [jg.id], driven: blue.slice(1).map((f) => f.id), humanId: human.id, humanGoTick: opts.humanStays ? Infinity : 2 * TPS, ticks: 12 * TPS };
  }
  // b / c / d / e: human + jungler + one laner start the boss together at full HP
  toward(human, -2.5, 1.5);
  toward(jg, -1.5, -2.5);
  toward(l2, 2.0, -2.0);
  const bossBots = [jg.id, l2.id];
  let hook: World31['hook'];
  if (id === 'd') {
    // a far ally (laner on the bot lane, 60m+) gets poked by one enemy hero (not urgent)
    const r = world.fighters.find((f) => f.teamId === 1)!;
    const far = l4;
    place(far, 20, -62);
    place(r, 24, -60);
    far.hp = Math.round(far.maxHp * 0.85);
    hook = (t, w) => {
      const rr = w.fighters.find((f) => f.id === r.id)!;
      if (t > 2 * TPS && rr.hp > 0 && (rr.targetId !== far.id || !rr.autoAttack)) return [{ actor: rr.id, type: 'target', targetId: far.id, autoAttack: true }];
      return [];
    };
  }
  if (id === 'e') {
    // the mid inner tower + barracks are down and a big wave (8 minions, 2 sieges) hits the nexus area after 3s
    for (const sid of [202, 203, 215]) {
      const s = world.structures.find((x) => x.id === sid)!;
      s.hp = 0;
      s.respawnTicks = 1e9;
    }
    hook = (t, w) => {
      if (t === 3 * TPS) {
        const kinds: MinionKind[] = ['melee', 'melee', 'melee', 'ranged', 'ranged', 'ranged', 'siege', 'siege'];
        kinds.forEach((k, i) => addMinion(w, k, 1, -52 - (i % 4) * 1.6, -52 - Math.floor(i / 4) * 1.8 + (i % 2) * 0.8));
      }
      return [];
    };
  }
  recomputeTamLoVision(world);
  const h1 = hook;
  const both: World31['hook'] = h1 || pokeHook ? (t, w) => [...(h1 ? h1(t, w) : []), ...(pokeHook ? pokeHook(t, w) : [])] : undefined;
  return { world, boss, bossBots, driven: blue.slice(1).map((f) => f.id), humanId: human.id, humanGoTick: 0, ticks: (id === 'e' ? 9 : 14) * TPS, hook: both };
}

export interface BotTrace31 {
  readonly id: number;
  /** Per-tick compact record: "intent|regime|jMode:reason|steal|plan" (only changes are logged in `log`). */
  log: string[];
  /** Ticks with a hit on the boss (event-based) by this bot. */
  bossHitTicks: number[];
  /** First tick the bot hit the boss. */
  firstBossHit: number;
  /** Ticks the bot stood > 14m from the boss after its first hit (left the boss). */
  awayAfterHit: number;
  /** First tick (after the first hit) the bot was > 14m from the pit. */
  leftTick: number;
  /** First tick the bot's intent became DEFEND / its defense state was set. */
  defendTick: number;
  /** First tick the team plan assigned this bot to DEFEND_LANE. */
  defendAssignedTick: number;
  /** First tick the jungler / helper gave the pit up (no ally due). */
  gaveUpTick: number;
}

export interface Result31 {
  readonly world: World;
  readonly traces: Map<number, BotTrace31>;
  readonly bossDeadTick: number;
  readonly humanArriveTick: number;
  readonly humanFirstHit: number;
}

export function runScenario31(sw: World31, seed: number, trace = false): Result31 {
  const { world } = sw;
  const ctrls = new Map<number, AiController>();
  for (const fid of sw.driven) ctrls.set(fid, createAiController('hard', seed * 31 + fid, fid));
  const traces = new Map<number, BotTrace31>();
  for (const fid of sw.driven) traces.set(fid, { id: fid, log: [], bossHitTicks: [], firstBossHit: -1, awayAfterHit: 0, leftTick: -1, defendTick: -1, defendAssignedTick: -1, gaveUpTick: -1 });
  const c = bossCamp(sw.boss);
  const human = world.fighters.find((f) => f.id === sw.humanId)!;
  let bossDeadTick = -1;
  let humanArriveTick = -1;
  let humanFirstHit = -1;
  const last = new Map<number, string>();
  for (let t = 0; t < sw.ticks; t += 1) {
    const cmds: Command[] = sw.hook ? sw.hook(t, world) : [];
    const boss = bossOf(world, sw.boss);
    if (boss && t >= sw.humanGoTick && human.hp > 0) {
      const d = Math.hypot(boss.x - human.x, boss.z - human.z);
      if (d <= 9) {
        if (humanArriveTick < 0) humanArriveTick = t;
        if (human.targetId !== boss.id || !human.autoAttack) cmds.push({ actor: human.id, type: 'target', targetId: boss.id, autoAttack: true });
      } else if (human.moveTarget === null || Math.hypot(human.moveTarget.x - boss.x, human.moveTarget.z - boss.z) > 1) {
        cmds.push({ actor: human.id, type: 'move', x: boss.x, z: boss.z });
      }
    }
    for (const [fid, ctl] of ctrls) {
      const out = ctl.nextCommands(world);
      cmds.push(...out);
      const brain = ctl.getTamLoBrain?.();
      const tr = traces.get(fid)!;
      const self = world.fighters.find((f) => f.id === fid)!;
      const jd = brain?.getJungleDebug?.();
      const sd = brain?.getStealDebug?.();
      const hd = brain?.getHardDebug?.();
      const plan = brain?.getTeamPlan?.();
      const intent = brain?.getIntent() ?? '?';
      const rec = `${intent}|${hd?.regime ?? '?'}|${jd?.mode}:${jd?.reason}|${sd?.phase}${sd?.phase !== 'none' ? ':' + sd?.reason : ''}|${plan ? plan.mode + (plan.assignedIds.includes(fid) ? '*' : '') : '-'}|def=${hd?.defense ?? '-'}|bc=${hd?.bossCommit ?? '-'}|pd=${hd?.planDecline ?? '-'}`;
      if (tr.defendTick < 0 && (intent === 'DEFEND' || (hd?.defense ?? null) !== null)) tr.defendTick = t;
      if (tr.defendAssignedTick < 0 && plan?.mode === 'DEFEND_LANE' && plan.assignedIds.includes(fid)) tr.defendAssignedTick = t;
      if (tr.gaveUpTick < 0 && jd?.reason === 'objective_no_allies') tr.gaveUpTick = t;
      if (trace && rec !== last.get(fid)) {
        last.set(fid, rec);
        const d = Math.hypot(self.x - c.x, self.z - c.z);
        tr.log.push(`t=${(t / TPS).toFixed(2)} d=${d.toFixed(1)} hp=${Math.round((100 * self.hp) / self.maxHp)} ${rec} cmds=${out.map((o) => o.type + (o.type === 'skill' ? ':' + o.skillId : o.type === 'target' ? ':' + o.targetId : '')).join(',')}`);
      }
    }
    const ev = step(world, cmds);
    for (const ctl of ctrls.values()) ctl.observeEvents?.(ev);
    const bossNow = bossOf(world, sw.boss);
    if (bossNow === undefined && bossDeadTick < 0) bossDeadTick = t;
    for (const e of ev) {
      if (e.type !== 'hit') continue;
      if (e.actor === sw.humanId && boss && e.targetId === boss.id && humanFirstHit < 0) humanFirstHit = t;
      const tr = traces.get(e.actor);
      if (!tr || !boss || e.targetId !== boss.id) continue;
      if (tr.firstBossHit < 0) tr.firstBossHit = t;
      if (tr.bossHitTicks[tr.bossHitTicks.length - 1] !== t) tr.bossHitTicks.push(t);
    }
    for (const tr of traces.values()) {
      const f = world.fighters.find((x) => x.id === tr.id)!;
      if (tr.firstBossHit >= 0 && Math.hypot(f.x - c.x, f.z - c.z) > 14) {
        tr.awayAfterHit += 1;
        if (tr.leftTick < 0) tr.leftTick = t;
      }
    }
    if (bossDeadTick >= 0 && t > bossDeadTick + TPS) break;
  }
  return { world, traces, bossDeadTick, humanArriveTick, humanFirstHit };
}

/** Longest run (ticks) of boss hits with gaps <= `gap` ticks between them. */
export function longestHitRun(hits: readonly number[], gap: number): number {
  let best = 0;
  let start = -1;
  let prev = -1e9;
  for (const h of hits) {
    if (h - prev > gap) start = h;
    prev = h;
    best = Math.max(best, h - start);
  }
  return best;
}
