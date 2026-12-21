// 33: hand-built Tam Lộ scenarios (<= 15s sim each) for the hard bots' fight commitment, ranged poke, enemy-base
// pressure, idling next to the player and boss timing. One "human" ally (tier 'human', scripted) + hard blue bots;
// red heroes are scripted (stand / fight back / walk in) so each case is deterministic and short.
// Shared by tamLoAi33.test.ts and ad-hoc diagnosis (AI33_TRACE=1).
import { createAiController, type AiController } from '../ai';
import { buildTamLoRoster, createTamLoWorld, recomputeTamLoVision, step } from '../../sim';
import { TAM_LO_JUNGLE_CAMPS, sec } from '../../sim/tamLo/jungle';
import { TAM_LO_MINION_ID_BASE, TAM_LO_TICKS_PER_REAL_SEC } from '../../sim/tamLo/mapConfig';
import { isTamLoBodyClearAt } from '../../sim/tamLo/nav';
import { createTamLoMinion } from '../../sim/tamLo/tamLo';
import { TAM_LO_XP_THRESHOLDS, grantTamLoXp } from '../../sim/tamLo/levels';
import type { Command, FighterState, MinionKind, TeamId, World } from '../../sim/types';

export const TPS = TAM_LO_TICKS_PER_REAL_SEC;

export function clear33(x: number, z: number): { x: number; z: number } {
  for (let r = 0; r < 8; r += 0.4) {
    for (let a = 0; a < 16; a += 1) {
      const px = x + Math.cos((a / 16) * Math.PI * 2) * r;
      const pz = z + Math.sin((a / 16) * Math.PI * 2) * r;
      if (isTamLoBodyClearAt(px, pz)) return { x: px, z: pz };
    }
  }
  throw new Error('no clear point near ' + x + ',' + z);
}

export function place33(f: FighterState, x: number, z: number): void {
  const p = clear33(x, z);
  f.x = p.x;
  f.z = p.z;
}

/**
 * 5v5 roster: blue[0] is the human when `human` is set; fighters past `blue.length` / `red.length` are dead for good.
 * Level 8 heroes (mid game), no minions / monsters, every camp down for 2 minutes.
 */
export function makeWorld33(seed: number, blue: readonly string[], red: readonly string[], elapsedSec: number, human = true): World {
  const per: [number, number] = [0, 0];
  const pad = ['kiemKhach', 'ninja', 'daoKhach', 'cungThu', 'thietThuong'];
  const roster = buildTamLoRoster([], seed, 5).map((slot) => {
    const i = per[slot.teamId]++;
    const list = slot.teamId === 0 ? blue : red;
    const ch = list[i] ?? pad[i]!;
    return { ...slot, characterId: ch, tier: human && slot.teamId === 0 && i === 0 ? ('human' as const) : slot.tier };
  });
  const world = createTamLoWorld({ seed, roster });
  world.phase = 'fighting';
  world.phaseTicksLeft = 0;
  world.tick = sec(elapsedSec);
  world.tamLo!.elapsedTicks = sec(elapsedSec);
  world.minions.length = 0;
  for (const c of world.tamLo!.camps) c.respawnTicks = sec(120);
  world.tamLo!.monsters.length = 0;
  for (const f of world.fighters) grantTamLoXp(world, f, TAM_LO_XP_THRESHOLDS[8]!, []);
  const seen: [number, number] = [0, 0];
  for (const f of world.fighters) {
    const i = seen[f.teamId]++;
    f.cooldowns = {};
    f.inv.gold = 0;
    f.moveTarget = null;
    f.targetId = null;
    f.state = 'idle';
    f.hp = f.maxHp;
    f.mp = f.maxMp;
    if (i >= (f.teamId === 0 ? blue.length : red.length)) {
      f.hp = 0;
      f.state = 'dead';
      f.respawnTicks = 1e9;
    }
  }
  return world;
}

export function teamOf33(world: World, t: TeamId): FighterState[] {
  return world.fighters.filter((f) => f.teamId === t && f.hp > 0);
}

let minionSeq = 0;
export function addMinion33(world: World, kind: MinionKind, lane: 'top' | 'mid' | 'bot', t: TeamId, x: number, z: number): void {
  const p = clear33(x, z);
  const m = createTamLoMinion(TAM_LO_MINION_ID_BASE + 800 + minionSeq++, kind, lane, t, p.x, p.z, 0, world.tamLo!.elapsedTicks);
  m.waypointIndex = 0;
  world.minions.push(m);
}

export function killStructure33(world: World, id: number): void {
  const s = world.structures.find((x) => x.id === id)!;
  s.hp = 0;
  s.respawnTicks = 1e9;
}

export function campIndex33(name: string): number {
  return TAM_LO_JUNGLE_CAMPS.findIndex((c) => c.name === name);
}

export interface World33 {
  readonly world: World;
  /** Blue hard bots driven by the AI. */
  readonly driven: readonly number[];
  readonly humanId: number;
  readonly ticks: number;
  /** Scripted human + red heroes, run before each tick. */
  readonly hook?: (t: number, world: World) => Command[];
  /** Extra AI-driven fighters (e.g. red hard bots), not traced. */
  readonly drivenRed?: readonly number[];
}

export interface Trace33 {
  readonly id: number;
  log: string[];
  /** Per tick: x, z, hp, regime, awareness reason. */
  readonly pos: { x: number; z: number; hp: number; regime: string; reason: string }[];
  /** Ticks of hits this bot landed on an enemy hero / minion / structure. */
  readonly heroHits: number[];
  readonly minionHits: number[];
  readonly structHits: { tick: number; id: number }[];
}

export interface Result33 {
  readonly world: World;
  readonly traces: Map<number, Trace33>;
  /** First tick the human hit an enemy hero. */
  readonly humanFirstHeroHit: number;
  /** Tick each structure fell (by id). */
  readonly structDead: Map<number, number>;
}

export function runScenario33(sw: World33, seed: number, trace = false): Result33 {
  minionSeq = 0;
  const { world } = sw;
  const ctrls = new Map<number, AiController>();
  for (const fid of sw.driven) ctrls.set(fid, createAiController('hard', seed * 33 + fid, fid));
  const redCtrls = new Map<number, AiController>();
  for (const fid of sw.drivenRed ?? []) redCtrls.set(fid, createAiController('hard', seed * 37 + fid, fid));
  const traces = new Map<number, Trace33>();
  for (const fid of sw.driven) traces.set(fid, { id: fid, log: [], pos: [], heroHits: [], minionHits: [], structHits: [] });
  const heroIds = new Set(world.fighters.map((f) => f.id));
  const structIds = new Set(world.structures.map((s) => s.id));
  let humanFirstHeroHit = -1;
  const structDead = new Map<number, number>();
  const last = new Map<number, string>();
  for (let t = 0; t < sw.ticks; t += 1) {
    const cmds: Command[] = sw.hook ? sw.hook(t, world) : [];
    for (const [fid, ctl] of redCtrls) {
      const f = world.fighters.find((x) => x.id === fid)!;
      if (f.hp > 0) cmds.push(...ctl.nextCommands(world));
    }
    for (const [fid, ctl] of ctrls) {
      const out = ctl.nextCommands(world);
      cmds.push(...out);
      const brain = ctl.getTamLoBrain?.();
      const tr = traces.get(fid)!;
      const self = world.fighters.find((f) => f.id === fid)!;
      const hd = brain?.getHardDebug?.();
      const jd = brain?.getJungleDebug?.();
      const plan = brain?.getTeamPlan?.();
      tr.pos.push({ x: self.x, z: self.z, hp: self.hp / Math.max(1, self.maxHp), regime: hd?.regime ?? '?', reason: hd?.awarenessReason ?? '?' });
      if (trace) {
        const rec = `${brain?.getIntent() ?? '?'}|${hd?.regime}|${hd?.awarenessReason}|lock=${hd?.lockedTargetId}|${jd?.mode}:${jd?.reason}|${plan ? plan.mode + (plan.assignedIds.includes(fid) ? '*' : '') : '-'}|def=${hd?.defense ?? '-'}|siege=${hd?.siege ?? '-'}|push=${hd?.pushMode ?? '-'}`;
        if (rec !== last.get(fid)) {
          last.set(fid, rec);
          tr.log.push(
            `t=${(t / TPS).toFixed(2)} p=(${self.x.toFixed(1)},${self.z.toFixed(1)}) hp=${Math.round((100 * self.hp) / self.maxHp)} ${rec} cmds=${out
              .map((o) => o.type + (o.type === 'skill' ? ':' + o.skillId : o.type === 'target' ? ':' + o.targetId : o.type === 'move' ? `(${o.x.toFixed(0)},${o.z.toFixed(0)})` : ''))
              .join(',')}`,
          );
        }
      }
    }
    const ev = step(world, cmds);
    for (const ctl of ctrls.values()) ctl.observeEvents?.(ev);
    for (const ctl of redCtrls.values()) ctl.observeEvents?.(ev);
    for (const e of ev) {
      if (e.type !== 'hit' || e.dmg <= 0) continue;
      const target = world.fighters.find((f) => f.id === e.targetId);
      const actor = world.fighters.find((f) => f.id === e.actor);
      if (e.actor === sw.humanId && target && target.teamId !== actor?.teamId && humanFirstHeroHit < 0) humanFirstHeroHit = t;
      const tr = traces.get(e.actor);
      if (!tr) continue;
      if (heroIds.has(e.targetId)) {
        if (target && target.teamId !== actor?.teamId && tr.heroHits[tr.heroHits.length - 1] !== t) tr.heroHits.push(t);
      } else if (structIds.has(e.targetId)) {
        tr.structHits.push({ tick: t, id: e.targetId });
      } else if (e.targetId >= TAM_LO_MINION_ID_BASE) {
        if (tr.minionHits[tr.minionHits.length - 1] !== t) tr.minionHits.push(t);
      }
    }
    for (const s of world.structures) if (s.hp <= 0 && !structDead.has(s.id)) structDead.set(s.id, t);
  }
  return { world, traces, humanFirstHeroHit, structDead };
}

/** Longest stretch (ticks) the bot stayed within 0.6m of one spot without landing any hit (hero / minion / structure). */
export function longestIdle33(tr: Trace33): number {
  const hitTicks = new Set<number>([...tr.heroHits, ...tr.minionHits, ...tr.structHits.map((h) => h.tick)]);
  let best = 0;
  let start = 0;
  let ax = tr.pos[0]?.x ?? 0;
  let az = tr.pos[0]?.z ?? 0;
  for (let t = 0; t < tr.pos.length; t += 1) {
    const p = tr.pos[t]!;
    if (Math.hypot(p.x - ax, p.z - az) > 0.6 || hitTicks.has(t) || p.hp <= 0) {
      start = t;
      ax = p.x;
      az = p.z;
    }
    best = Math.max(best, t - start);
  }
  return best;
}

/**
 * Stand-go-come-back cycles around a point: the bot leaves a 4m circle around `anchor(t)` (beyond 7m) and comes back
 * inside 4m within 6s, counted per return.
 */
export function returnCycles33(tr: Trace33, anchor: (t: number) => { x: number; z: number }): number {
  let cycles = 0;
  let inside = true;
  let leftAt = -1;
  for (let t = 0; t < tr.pos.length; t += 1) {
    const p = tr.pos[t]!;
    const a = anchor(t);
    const d = Math.hypot(p.x - a.x, p.z - a.z);
    if (inside && d > 7) {
      inside = false;
      leftAt = t;
    } else if (!inside && d < 4) {
      inside = true;
      if (t - leftAt <= 6 * TPS) cycles += 1;
    }
  }
  return cycles;
}

export const SCRIPT33 = {
  /** Lock + basic-attack `targetId` (sim auto-attack chases). */
  attack(world: World, actorId: number, targetId: number): Command[] {
    const a = world.fighters.find((f) => f.id === actorId)!;
    if (a.hp <= 0) return [];
    if (a.targetId === targetId && a.autoAttack) return [];
    return [{ actor: actorId, type: 'target', targetId, autoAttack: true }];
  },
  /** Fight back: lock the nearest living blue hero within `r` m (else stand). */
  brawl(world: World, actorId: number, r: number): Command[] {
    const a = world.fighters.find((f) => f.id === actorId)!;
    if (a.hp <= 0) return [];
    let best: FighterState | null = null;
    let bd = r;
    for (const f of world.fighters) {
      if (f.teamId === a.teamId || f.hp <= 0) continue;
      const d = Math.hypot(f.x - a.x, f.z - a.z);
      if (d <= bd) {
        bd = d;
        best = f;
      }
    }
    if (best === null) return [];
    if (a.targetId === best.id && a.autoAttack) return [];
    return [{ actor: actorId, type: 'target', targetId: best.id, autoAttack: true }];
  },
  move(world: World, actorId: number, x: number, z: number): Command[] {
    const a = world.fighters.find((f) => f.id === actorId)!;
    if (a.hp <= 0) return [];
    if (a.moveTarget && Math.hypot(a.moveTarget.x - x, a.moveTarget.z - z) <= 0.5 && a.state === 'move') return [];
    if (Math.hypot(a.x - x, a.z - z) <= 0.6) return [];
    return [{ actor: actorId, type: 'move', x, z }];
  },
};

export function prepVision33(world: World): void {
  recomputeTamLoVision(world);
  step(world, []);
}
