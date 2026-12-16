import { describe, expect, it } from 'vitest';
import { createAiController, type AiController } from '../ai';
import { effectiveStructureAttackRadius } from '../aiTamLo';
import { buildTamLoRoster, createTamLoWorld, findFighter, recomputeTamLoVision, step } from '../../sim';
import { effectiveRange } from '../../sim/characters';
import { getSkillFor, NORMAL_SKILL } from '../../sim/skills';
import { TAM_LO_TICKS_PER_REAL_SEC } from '../../sim/tamLo/mapConfig';
import type { Command, FighterState, SimEvent, StructureState, World } from '../../sim/types';

// 18b: hand-built 1v1 scenarios for the unified hard Tam Lộ combat layer (SỐNG CÒN / GIAO TRANH / MỤC TIÊU).
// Each scenario is short (<= 20 real seconds), one bot vs one scripted opponent, no minions. Never asserts who
// wins a match or how long a match lasts.

const TPS = TAM_LO_TICKS_PER_REAL_SEC; // 48 sim ticks per real second
const WINDOW = Math.round(TPS / 2); // 0.5 s

interface Duel {
  readonly world: World;
  readonly bot: FighterState;
  readonly opp: FighterState;
  readonly ctrl: AiController;
}

function makeDuel(botChar: string, oppChar: string, seed = 21): Duel {
  // bot = id 2 (team 0), opponent = id 7 (team 1); real HP/shield for the chosen characters via the roster
  const roster = buildTamLoRoster([], seed).map((slot) =>
    slot.id === 2 ? { ...slot, characterId: botChar } : slot.id === 7 ? { ...slot, characterId: oppChar } : slot,
  );
  const world = createTamLoWorld({ seed, roster });
  world.phase = 'fighting';
  world.phaseTicksLeft = 0;
  world.tick = 4000;
  if (world.tamLo) world.tamLo.elapsedTicks = 4000;
  world.minions.length = 0;
  for (const f of world.fighters) {
    f.cooldowns = {};
    f.inv.gold = 0; // no shopping trips
  }
  const bot = findFighter(world, 2)!;
  const opp = findFighter(world, 7)!;
  const ctrl = createAiController('hard', 1234 + seed, bot.id);
  return { world, bot, opp, ctrl };
}

function place(f: FighterState, x: number, z: number, hpFrac = 1): void {
  f.x = x;
  f.z = z;
  f.hp = Math.round(f.maxHp * hpFrac);
  f.state = 'idle';
  f.moveTarget = null;
}

interface Trace {
  readonly pos: { x: number; z: number }[];
  readonly oppPos: { x: number; z: number }[];
  readonly events: SimEvent[];
}

function runDuel(
  d: Duel,
  ticks: number,
  oppScript: (world: World, opp: FighterState, bot: FighterState, t: number) => Command[],
  onTick?: (t: number) => boolean | void,
): Trace {
  const { world, bot, opp, ctrl } = d;
  const pos: { x: number; z: number }[] = [];
  const oppPos: { x: number; z: number }[] = [];
  const events: SimEvent[] = [];
  recomputeTamLoVision(world);
  for (let t = 0; t < ticks; t += 1) {
    world.minions.length = 0;
    const cmds = [...ctrl.nextCommands(world), ...oppScript(world, opp, bot, t)];
    const ev = step(world, cmds);
    ctrl.observeEvents?.(ev);
    events.push(...ev);
    pos.push({ x: bot.x, z: bot.z });
    oppPos.push({ x: opp.x, z: opp.z });
    if (onTick?.(t) === true) break;
  }
  return { pos, oppPos, events };
}

/** Number of direction reversals: angle > 120 deg between consecutive 0.5 s displacement windows. */
function countReversals(pos: readonly { x: number; z: number }[], from = 0, to = pos.length): number {
  let prev: { x: number; z: number } | null = null;
  let n = 0;
  for (let i = from + WINDOW; i < to; i += WINDOW) {
    const a = pos[i - WINDOW]!;
    const b = pos[i]!;
    const v = { x: b.x - a.x, z: b.z - a.z };
    const len = Math.hypot(v.x, v.z);
    if (len < 0.3) continue; // standing / casting in place is not a direction
    if (prev) {
      const cos = (prev.x * v.x + prev.z * v.z) / (Math.hypot(prev.x, prev.z) * len);
      if (cos < Math.cos((120 * Math.PI) / 180)) n += 1;
    }
    prev = v;
  }
  return n;
}

const chaseAndAttack = (_w: World, opp: FighterState, bot: FighterState, t: number): Command[] =>
  t % 12 === 0 && opp.cast === null ? [{ actor: opp.id, type: 'target', targetId: bot.id, autoAttack: true }] : [];

function tower(world: World, id: number): StructureState {
  return world.structures.find((s) => s.id === id)!;
}

describe('18b hard Tam Lộ unified combat layer (hand-built 1v1 scenarios)', () => {
  it.each([
    ['kiemKhach', 'quyenSu'],
    ['thietThuong', 'ninja'],
    ['cungThu', 'daoKhach'],
    ['daoKhach', 'kiemKhach'],
    ['ninja', 'thietThuong'],
  ])('1) balanced 1v1 on the lane (%s vs %s): <= 3 direction reversals in 10 s and lands skills', (botChar, oppChar) => {
    const d = makeDuel(botChar, oppChar);
    place(d.bot, -4, -4);
    place(d.opp, 4, 4);
    const tr = runDuel(d, 10 * TPS, chaseAndAttack);
    const rev = countReversals(tr.pos);
    const skillHits = tr.events.filter(
      (e) => e.type === 'hit' && e.actor === d.bot.id && e.targetId === d.opp.id && e.skillId !== NORMAL_SKILL.id,
    ).length;
    console.log(`18b-T1 ${botChar}-vs-${oppChar} reversals=${rev} botSkillHits=${skillHits} botHp=${d.bot.hp}/${d.bot.maxHp} oppHp=${d.opp.hp}/${d.opp.maxHp}`);
    expect(rev).toBeLessThanOrEqual(3);
    expect(skillHits).toBeGreaterThan(0);
  });

  it('2) ranged bot keeps spacing in [70%, 100%] of its range >= 70% of the time vs a closing melee', () => {
    const d = makeDuel('cungThu', 'kiemKhach');
    place(d.bot, -6, -6);
    place(d.opp, 2, 2);
    const range = effectiveRange(d.bot, getSkillFor(d.bot, NORMAL_SKILL.id) ?? NORMAL_SKILL, d.world.config.balance, d.world.config.mode);
    const standStill = 2 * TPS;
    const tr = runDuel(d, 12 * TPS, (w, opp, bot, t) => (t < standStill ? [] : chaseAndAttack(w, opp, bot, t)));
    let inBand = 0;
    let counted = 0;
    const oppDeath = tr.events.find((e) => e.type === 'death' && e.actor === d.opp.id);
    const oppDeadAt = oppDeath ? oppDeath.tick - 4000 - 1 : tr.pos.length;
    for (let i = TPS; i < Math.min(tr.pos.length, oppDeadAt); i += 1) {
      const p = tr.pos[i]!;
      const o = tr.oppPos[i]!;
      const dist = Math.hypot(p.x - o.x, p.z - o.z);
      counted += 1;
      if (dist >= range * 0.7 && dist <= range * 1.0) inBand += 1;
    }
    const frac = inBand / Math.max(1, counted);
    const rev = countReversals(tr.pos);
    console.log(`18b-T2 range=${range.toFixed(2)} countedS=${(counted / TPS).toFixed(1)} inBand=${(frac * 100).toFixed(1)}% reversals=${rev} botHp=${d.bot.hp}/${d.bot.maxHp} oppHp=${d.opp.hp}/${d.opp.maxHp}`);
    expect(frac).toBeGreaterThanOrEqual(0.7);
  });

  it.each([
    ['kiemKhach', 'quyenSu', 4],
    ['cungThu', 'kiemKhach', 4],
    ['thietThuong', 'ninja', 4],
    // the victim stops just inside the ring edge and hits back (the reported "dither at the edge" case)
    ['kiemKhach', 'quyenSu', 11],
    ['ninja', 'daoKhach', 11],
  ])('3) chase (%s after %s, hides %s m from the tower) stops outside an enemy tower: never inside, <= 1 band crossing in 3 s, 0 tower shots', (botChar, oppChar, hideAt) => {
    const d = makeDuel(String(botChar), String(oppChar));
    const tw = tower(d.world, 209); // team 1 outer mid tower (30.5, 23.5)
    const R = effectiveStructureAttackRadius(tw);
    // opponent at 60% HP, 6 m outside the tower ring heading in; bot 4 m behind it
    const dir = { x: -Math.SQRT1_2, z: -Math.SQRT1_2 };
    place(d.opp, tw.x + dir.x * (R + 6), tw.z + dir.z * (R + 6), 0.6);
    place(d.bot, tw.x + dir.x * (R + 8.5), tw.z + dir.z * (R + 8.5));
    let closestToOpp = Infinity;
    const hide = { x: tw.x + dir.x * Number(hideAt), z: tw.z + dir.z * Number(hideAt) };
    let enteredAt = -1;
    let minTowerDist = Infinity;
    const tr = runDuel(
      d,
      9 * TPS,
      (_w, opp, bot, t) => {
        if (t === 0) return [{ actor: opp.id, type: 'move', x: hide.x, z: hide.z }];
        // once inside, hit back whenever the bot comes close (the "victim turns around" case)
        if (Math.hypot(opp.x - tw.x, opp.z - tw.z) <= R && Math.hypot(bot.x - opp.x, bot.z - opp.z) <= 2.5 && opp.cast === null) {
          return [{ actor: opp.id, type: 'target', targetId: bot.id, autoAttack: true }];
        }
        return [];
      },
      (t) => {
        const dT = Math.hypot(d.bot.x - tw.x, d.bot.z - tw.z);
        if (dT < minTowerDist) minTowerDist = dT;
        closestToOpp = Math.min(closestToOpp, Math.hypot(d.bot.x - d.opp.x, d.bot.z - d.opp.z));
        if (enteredAt < 0 && Math.hypot(d.opp.x - tw.x, d.opp.z - tw.z) <= R) enteredAt = t;
      },
    );
    expect(enteredAt).toBeGreaterThanOrEqual(0);
    let crossings = 0;
    let prevIn: boolean | null = null;
    for (let i = enteredAt; i < Math.min(tr.pos.length, enteredAt + 3 * TPS); i += 1) {
      const p = tr.pos[i]!;
      const dT = Math.hypot(p.x - tw.x, p.z - tw.z);
      const inBand = dT >= R && dT <= R + 4;
      if (prevIn !== null && inBand !== prevIn) crossings += 1;
      prevIn = inBand;
    }
    const towerShots = tr.events.filter((e) => e.type === 'hit' && e.skillId === 'towerShot' && e.targetId === d.bot.id).length;
    const rev = countReversals(tr.pos, enteredAt);
    console.log(`18b-T3 ${botChar}-after-${oppChar}@${hideAt} closestToOpp=${closestToOpp.toFixed(2)} R=${R.toFixed(2)} minTowerDist=${minTowerDist.toFixed(2)} bandCrossings3s=${crossings} towerShots=${towerShots} reversalsAfter=${rev}`);
    expect(minTowerDist).toBeGreaterThan(R);
    expect(crossings).toBeLessThanOrEqual(1);
    expect(towerShots).toBe(0);
  });

  it('4) justified dive: 8% HP opponent inside the tower, 90% HP bot goes in and kills it', () => {
    const d = makeDuel('kiemKhach', 'quyenSu');
    const tw = tower(d.world, 209);
    const R = effectiveStructureAttackRadius(tw);
    const dir = { x: -Math.SQRT1_2, z: -Math.SQRT1_2 };
    place(d.opp, tw.x + dir.x * (R - 3), tw.z + dir.z * (R - 3), 0.08);
    place(d.bot, tw.x + dir.x * (R + 2.5), tw.z + dir.z * (R + 2.5), 0.9);
    let killedAt = -1;
    runDuel(d, 6 * TPS, () => [], (t) => {
      if (d.opp.hp <= 0 || d.opp.state === 'dead') {
        killedAt = t;
        return true;
      }
      return false;
    });
    console.log(`18b-T4 killedAt=${(killedAt / TPS).toFixed(2)}s botHp=${d.bot.hp}/${d.bot.maxHp}`);
    expect(killedAt).toBeGreaterThanOrEqual(0);
  });

  it('5) decisive retreat at 25% HP: no turning back in the first 1.5 s and the gap grows', () => {
    const d = makeDuel('kiemKhach', 'quyenSu');
    place(d.bot, -4, -4, 0.25);
    place(d.opp, 0, 0);
    const tr = runDuel(d, 4 * TPS, chaseAndAttack);
    const first = Math.round(1.5 * TPS);
    const rev = countReversals(tr.pos, 0, first + 1);
    // every 0.25 s step in the first 1.5 s heads away from the opponent (no turning back)
    let towardSteps = 0;
    const step4 = Math.round(TPS / 4);
    for (let i = step4; i <= first; i += step4) {
      const a = tr.pos[i - step4]!;
      const b = tr.pos[i]!;
      const o = tr.oppPos[i - step4]!;
      const da = Math.hypot(a.x - o.x, a.z - o.z);
      const db = Math.hypot(b.x - o.x, b.z - o.z);
      if (db < da - 0.15) towardSteps += 1;
    }
    const gaps: number[] = [];
    for (let i = 0; i < tr.pos.length; i += WINDOW) {
      gaps.push(Math.hypot(tr.pos[i]!.x - tr.oppPos[i]!.x, tr.pos[i]!.z - tr.oppPos[i]!.z));
    }
    console.log(`18b-T5 reversals1.5s=${rev} towardSteps=${towardSteps} gaps=${gaps.map((g) => g.toFixed(1)).join(',')}`);
    expect(rev).toBe(0);
    expect(towardSteps).toBe(0);
    expect(gaps[gaps.length - 1]!).toBeGreaterThan(gaps[0]!);
  });
});
