// 30: hand-built Tam Lộ scenarios (<= 15s sim each) that measure how often a hard bot basic-attacks while one of its
// skills is ready, affordable and has a worthwhile target in range ("wasted skill ticks"). Shared by the fixed test
// (tamLoAi30.test.ts) and the full per-character audit table (tamLoAi30.audit.test.ts, AI30_AUDIT=1).
import { createAiController, type AiController } from '../ai';
import { estimateNormalDamageV2 } from '../aiTamLo';
import { buildTamLoRoster, createTamLoWorld, effectiveRange, getCharacter, recomputeTamLoVision, step } from '../../sim';
import { isInRange } from '../../sim/combat';
import { findAnyCombatTarget } from '../../sim/entity';
import { getSkillFor } from '../../sim/skills';
import { TAM_LO_JUNGLE_CAMPS, sec } from '../../sim/tamLo/jungle';
import { TAM_LO_MINION_ID_BASE, TAM_LO_TICKS_PER_REAL_SEC } from '../../sim/tamLo/mapConfig';
import { isTamLoBodyClearAt } from '../../sim/tamLo/nav';
import { createTamLoMinion } from '../../sim/tamLo/tamLo';
import { isActorVisibleToTeam } from '../../sim/tamLo/vision';
import type { Command, FighterState, MinionKind, TeamId, World } from '../../sim/types';

export const TPS = TAM_LO_TICKS_PER_REAL_SEC;
export const ALL_CHARS = ['ninja', 'quyenSu', 'daoKhach', 'daiPhu', 'kiemKhach', 'thietThuong', 'cungThu', 'bachPhong'] as const;
export type ScenarioId = 'a' | 'a2' | 'b' | 'c' | 'c2' | 'd' | 'e' | 'f';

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

/** Roster of `teamSize` per team; `blue[i]` / `red[i]` pick the characters of the first fighters, the rest die for good. */
function makeWorld(seed: number, teamSize: number, blue: readonly string[], red: readonly string[], elapsed: number): World {
  const per: [number, number] = [0, 0];
  const roster = buildTamLoRoster([], seed, teamSize).map((slot) => {
    const i = per[slot.teamId]++;
    const ch = (slot.teamId === 0 ? blue : red)[i];
    return ch ? { ...slot, characterId: ch } : slot;
  });
  const world = createTamLoWorld({ seed, roster });
  world.phase = 'fighting';
  world.phaseTicksLeft = 0;
  world.tick = elapsed;
  world.tamLo!.elapsedTicks = elapsed;
  world.minions.length = 0;
  for (const c of world.tamLo!.camps) c.respawnTicks = 1e9;
  world.tamLo!.monsters.length = 0;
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
    const keep = i < (f.teamId === 0 ? blue.length : red.length);
    if (!keep) {
      f.hp = 0;
      f.state = 'dead';
      f.respawnTicks = 1e9;
    }
  }
  return world;
}

function place(f: FighterState, x: number, z: number): void {
  const p = clear(x, z);
  f.x = p.x;
  f.z = p.z;
}

function team(world: World, t: TeamId): FighterState[] {
  return world.fighters.filter((f) => f.teamId === t && f.hp > 0);
}

let minionSeq = 0;
function addMinion(world: World, kind: MinionKind, lane: 'top' | 'mid' | 'bot', t: TeamId, x: number, z: number): void {
  const p = clear(x, z);
  const m = createTamLoMinion(TAM_LO_MINION_ID_BASE + 500 + minionSeq++, kind, lane, t, p.x, p.z, 0, world.tamLo!.elapsedTicks);
  m.waypointIndex = 0;
  world.minions.push(m);
}

function spawnCamp(world: World, name: string): void {
  const idx = TAM_LO_JUNGLE_CAMPS.findIndex((c) => c.name === name);
  world.tamLo!.camps[idx]!.respawnTicks = 1;
  step(world);
}

export interface ScenarioWorld {
  readonly world: World;
  /** Fighter ids whose skill usage is measured (blue). */
  readonly measured: readonly number[];
  /** Fighter ids driven by the hard AI (measured + helpers + enemies). */
  readonly driven: readonly number[];
  readonly ticks: number;
  /** Enemy heroes that simply lock and basic-attack a blue hero (sim auto-attack, no AI): a stand-up fight. */
  readonly brawlers?: readonly (readonly [number, number])[];
}

/** Opponent used in hero fights: never the same hero as the measured one. */
function foeOf(ch: string): string {
  return ch === 'daoKhach' ? 'kiemKhach' : 'daoKhach';
}

export function buildScenario(id: ScenarioId, ch: string, seed: number): ScenarioWorld {
  minionSeq = 0;
  if (id === 'a' || id === 'a2') {
    // (a) own mid outer tower (-30.54, -23.46), 7 red minions (1 siege) hitting it, the bot 3m behind the tower.
    // a: full-HP tower (the lane-farm branch defends it); a2: tower at 35% HP (the 29 defense state takes over).
    const world = makeWorld(seed, 1, [ch], [], sec(300));
    if (id === 'a2') {
      const tw = world.structures.find((s) => s.id === 202)!;
      tw.hp = Math.round(tw.maxHp * 0.35);
    }
    const b = team(world, 0)[0]!;
    place(b, -33.5, -26.5);
    const kinds: MinionKind[] = ['melee', 'melee', 'melee', 'ranged', 'ranged', 'ranged', 'siege'];
    kinds.forEach((k, i) => addMinion(world, k, 'mid', 1, -26.5 + (i % 4) * 1.4 - (k === 'ranged' ? -2 : 0), -19.5 + Math.floor(i / 4) * 1.5 + (k === 'ranged' ? 2 : 0)));
    recomputeTamLoVision(world);
    return { world, measured: [b.id], driven: [b.id], ticks: 10 * TPS };
  }
  if (id === 'b') {
    // (b) mid lane at the river: own wave of 4 vs an enemy wave of 6, the bot behind its wave
    const world = makeWorld(seed, 1, [ch], [], sec(120));
    const b = team(world, 0)[0]!;
    place(b, -9, -9);
    (['melee', 'melee', 'ranged', 'ranged'] as MinionKind[]).forEach((k, i) => addMinion(world, k, 'mid', 0, -3 - (k === 'ranged' ? 2 : 0) + i * 0.4, -3 - (k === 'ranged' ? 2 : 0) - i * 0.4));
    (['melee', 'melee', 'melee', 'ranged', 'ranged', 'ranged'] as MinionKind[]).forEach((k, i) =>
      addMinion(world, k, 'mid', 1, 1.5 + (k === 'ranged' ? 2 : 0) + (i % 3) * 0.8, 1.5 + (k === 'ranged' ? 2 : 0) - (i % 3) * 0.8),
    );
    recomputeTamLoVision(world);
    return { world, measured: [b.id], driven: [b.id], ticks: 10 * TPS };
  }
  if (id === 'c' || id === 'c2') {
    // (c) 1v1 in the open mid river, 6m apart, both full HP. c: the enemy hero just locks on and basic-attacks (a
    // stand-up fight); c2: the enemy is a hard bot too (it may retreat: the chase must still shoot)
    const world = makeWorld(seed, 1, [ch], [foeOf(ch)], sec(180));
    const b = team(world, 0)[0]!;
    const r = team(world, 1)[0]!;
    place(b, -2.5, -2.5);
    place(r, 1.8, 1.8);
    recomputeTamLoVision(world);
    if (id === 'c2') return { world, measured: [b.id], driven: [b.id, r.id], ticks: 10 * TPS };
    return { world, measured: [b.id], driven: [b.id], ticks: 10 * TPS, brawlers: [[r.id, b.id]] };
  }
  if (id === 'd') {
    // (d) 2v2 in the mid river
    const world = makeWorld(seed, 2, [ch, ch === 'kiemKhach' ? 'thietThuong' : 'kiemKhach'], [foeOf(ch), 'cungThu'], sec(180));
    const [b, b2] = team(world, 0) as [FighterState, FighterState];
    const [r, r2] = team(world, 1) as [FighterState, FighterState];
    place(b, -2.5, -2.5);
    place(b2, -4, -1.5);
    place(r, 1.8, 1.8);
    place(r2, 3.5, 1.0);
    recomputeTamLoVision(world);
    return { world, measured: [b.id], driven: [b.id, b2.id], ticks: 10 * TPS, brawlers: [[r.id, b.id], [r2.id, b2.id]] };
  }
  if (id === 'e') {
    // (e) blue camp C1 (3 wolves), the bot is the only living bot of a 4-slot team (= the jungler)
    const world = makeWorld(seed, 4, [ch], [], sec(120));
    const b = team(world, 0)[0]!;
    spawnCamp(world, 'C1');
    const camp = TAM_LO_JUNGLE_CAMPS.find((c) => c.name === 'C1')!;
    place(b, camp.x - 2.2, camp.z - 2.2);
    recomputeTamLoVision(world);
    return { world, measured: [b.id], driven: [b.id], ticks: 12 * TPS };
  }
  // (f) Viking (H) with an ally next to it
  const world = makeWorld(seed, 4, [ch, ch === 'kiemKhach' ? 'thietThuong' : 'kiemKhach'], [], sec(400));
  const [b, b2] = team(world, 0) as [FighterState, FighterState];
  spawnCamp(world, 'H');
  const camp = TAM_LO_JUNGLE_CAMPS.find((c) => c.name === 'H')!;
  place(b, camp.x - 2.5, camp.z + 1.5);
  place(b2, camp.x - 1.5, camp.z - 2.5);
  recomputeTamLoVision(world);
  return { world, measured: [b.id], driven: [b.id, b2.id], ticks: 12 * TPS };
}

export interface SkillUsage {
  /** Ticks spent casting a basic attack on an enemy. */
  normalTicks: number;
  /** Basic-attack ticks while a skill was ready, affordable and had a worthwhile target in range. */
  wastedTicks: number;
  /** Ticks spent casting any skill (incl. basic attack) at an enemy. */
  attackTicks: number;
  normalCasts: number;
  skillCasts: Record<string, number>;
  /** First tick a (non-basic, non-Kinh Công) skill cast started, or -1. */
  firstSkillTick: number;
  /** Ticks a skill was ready with a valid target in range (counted on every attack tick). */
  readyTicks: number;
  /** Hero scenarios: alive ticks with no cast while a skill was ready and an enemy hero was inside its range. */
  idleReadyTicks: number;
  aliveTicks: number;
  /** Where wasted basic attacks came from (intent / regime / who issued it) -> ticks. */
  reasons: Record<string, number>;
}

function emptyUsage(): SkillUsage {
  return { normalTicks: 0, wastedTicks: 0, attackTicks: 0, normalCasts: 0, skillCasts: {}, firstSkillTick: -1, readyTicks: 0, idleReadyTicks: 0, aliveTicks: 0, reasons: {} };
}

/**
 * A skill other than the basic attack that the bot could have used on `targetId` right now: off cooldown, affordable,
 * target in its range (area skills: >= 3 enemy units or 1 enemy hero inside). Basic attacks that last-hit a
 * minion / monster, and minion casts under 25% MP for MP-costing skills, are not counted.
 */
export function readySkillFor(world: World, b: FighterState, targetId: number): string | null {
  const t = findAnyCombatTarget(world, targetId);
  if (!t || t.hp <= 0) return null;
  const isHero = world.fighters.some((f) => f.id === targetId);
  if (!isHero && t.hp <= estimateNormalDamageV2(b, { suyNhuocTicks: 0, poisonTicks: 0 }, world)) return null;
  const def = getCharacter(b.characterId, world.config.balance, 'tamLo');
  if (def.normalIsF1) return null;
  for (const sid of def.skills) {
    if (!sid || sid === 'kinhCong' || sid === 'bachPhongF2') continue;
    const sk = getSkillFor(b, sid, targetId, false, 'tamLo');
    if (!sk || sk.instantBuff || sk.effect?.type === 'dash') continue;
    if ((b.cooldowns[sid] ?? 0) > 0 || b.mp < sk.mpCost) continue;
    if (!isHero && sk.mpCost > 0 && b.mp < b.maxMp * 0.25) continue;
    if (!isHero && sid === 'thienMaQuangHuyet') continue;
    const eff = sk.effect;
    if (sk.hits.length === 0) {
      if (eff?.type !== 'poison' && eff?.type !== 'suyNhuoc') continue;
      const cx = sk.selfAoE ? b.x : t.x;
      const cz = sk.selfAoE ? b.z : t.z;
      if (!sk.selfAoE && !isInRange(b, t, effectiveRange(b, sk, world.config.balance, 'tamLo'))) continue;
      let units = 0;
      let heroes = 0;
      for (const f of world.fighters) if (f.teamId !== b.teamId && f.hp > 0 && Math.hypot(f.x - cx, f.z - cz) <= eff.radius) heroes += 1;
      for (const m of world.minions) if (m.teamId !== b.teamId && m.hp > 0 && Math.hypot(m.x - cx, m.z - cz) <= eff.radius) units += 1;
      for (const m of world.tamLo?.monsters ?? []) if (m.hp > 0 && Math.hypot(m.x - cx, m.z - cz) <= eff.radius) units += 1;
      if (heroes >= 1 || units >= 3) return sid;
      continue;
    }
    if (isInRange(b, t, effectiveRange(b, sk, world.config.balance, 'tamLo'))) return sid;
  }
  return null;
}

export interface ScenarioResult {
  readonly usage: SkillUsage;
  readonly world: World;
}

export function runScenario(id: ScenarioId, ch: string, seed: number): ScenarioResult {
  const sw = buildScenario(id, ch, seed);
  const { world } = sw;
  const ctrls = new Map<number, AiController>();
  for (const fid of sw.driven) ctrls.set(fid, createAiController('hard', seed * 31 + fid, fid));
  const usage = emptyUsage();
  const mid = sw.measured[0]!;
  const me = world.fighters.find((f) => f.id === mid)!;
  const def = getCharacter(me.characterId, world.config.balance, 'tamLo');
  let prevCastKey = '';
  let prevCastTick = 0;
  let curReason = '';
  let lastSkillCmd: { id: string; tick: number; intent: string } | null = null;
  const t0 = world.tick;
  for (let t = 0; t < sw.ticks; t += 1) {
    const cmds: Command[] = [];
    let mine: Command[] = [];
    for (const [rid, bid] of sw.brawlers ?? []) {
      const r = world.fighters.find((f) => f.id === rid)!;
      const tb = world.fighters.find((f) => f.id === bid)!;
      const tid = tb.hp > 0 ? bid : sw.measured[0]!;
      if (r.hp > 0 && (r.targetId !== tid || !r.autoAttack)) cmds.push({ actor: rid, type: 'target', targetId: tid, autoAttack: true });
    }
    for (const [fid, c] of ctrls) {
      const out = c.nextCommands(world);
      if (fid === mid) {
        mine = out;
        for (const c2 of out) if (c2.type === 'skill' && c2.skillId !== 'kinhCong') lastSkillCmd = { id: c2.skillId, tick: world.tick, intent: c.getTamLoBrain?.()?.getIntent() ?? '?' };
      }
      cmds.push(...out);
    }
    const ev = step(world, cmds);
    for (const c of ctrls.values()) c.observeEvents?.(ev);
    if (me.hp > 0) usage.aliveTicks += 1;
    if (me.hp > 0 && me.cast === null) {
      for (const e of world.fighters) {
        if (e.teamId === me.teamId || e.hp <= 0 || !isActorVisibleToTeam(world, e, me.teamId)) continue;
        if (readySkillFor(world, me, e.id) !== null) {
          usage.idleReadyTicks += 1;
          break;
        }
      }
    }
    if (me.hp <= 0 || me.cast === null) {
      prevCastKey = '';
      continue;
    }
    const tgt = findAnyCombatTarget(world, me.cast.targetId);
    const selfAoE = getSkillFor(me, me.cast.skillId, null, false, 'tamLo')?.selfAoE === true;
    if (!tgt || (tgt.teamId === me.teamId && !selfAoE)) {
      prevCastKey = '';
      continue;
    }
    const castKey = `${me.cast.skillId}:${me.cast.targetId}`;
    const isNew = castKey !== prevCastKey || me.cast.tick < prevCastTick;
    prevCastKey = castKey;
    prevCastTick = me.cast.tick;
    const isNormal = me.cast.skillId === 'normal' && !def.normalIsF1;
    usage.attackTicks += 1;
    const ready = readySkillFor(world, me, me.cast.targetId);
    if (ready) usage.readyTicks += 1;
    if (isNew) {
      if (isNormal) {
        usage.normalCasts += 1;
        const brain = ctrls.get(mid)!.getTamLoBrain?.();
        const dbg = brain?.getHardDebug?.();
        const explicit = mine.some((c) => c.type === 'skill' && c.skillId === 'normal');
        const tcmd = mine.find((c) => c.type === 'target');
        const src = explicit
          ? 'cmd-normal'
          : tcmd && tcmd.type === 'target' && tcmd.autoAttack !== false
            ? 'cmd-target-auto'
            : me.autoAttack
              ? 'sim-auto'
              : lastSkillCmd
                ? `last=${lastSkillCmd.id}@-${world.tick - lastSkillCmd.tick}(${lastSkillCmd.intent})`
                : 'other';
        curReason = `${brain?.getIntent() ?? '?'}|${dbg?.regime ?? '?'}|${src}`;
      } else {
        usage.skillCasts[me.cast.skillId] = (usage.skillCasts[me.cast.skillId] ?? 0) + 1;
        if (usage.firstSkillTick < 0 && me.cast.skillId !== 'kinhCong') usage.firstSkillTick = world.tick - t0;
      }
    }
    if (isNormal) {
      usage.normalTicks += 1;
      if (ready) {
        usage.wastedTicks += 1;
        usage.reasons[curReason] = (usage.reasons[curReason] ?? 0) + 1;
      }
    }
  }
  return { usage, world };
}

export function wastedFrac(u: SkillUsage): number {
  return u.attackTicks > 0 ? u.wastedTicks / u.attackTicks : 0;
}
