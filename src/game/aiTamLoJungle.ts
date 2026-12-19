import { CHARACTERS_V2_TAM_LO } from '../sim/characters';
import { isFighterActive } from '../sim/entity';
import { getSkill, skillBaseTotal, skillTiming } from '../sim/skills';
import {
  JUNGLE_MONSTERS,
  JUNGLE_SLAM_DMG,
  JUNGLE_SLAM_TICKS,
  JUNGLE_SPLIT_COUNT,
  TAM_LO_JUNGLE_CAMPS,
  jungleScaledDmg,
  jungleScaledHp,
  sec,
  type JungleCampDef,
} from '../sim/tamLo/jungle';
import { POTION_HEAL_PCT, POTION_HEAL_TICKS } from '../sim/tamLo/items';
import { TAM_LO_HOMES, TAM_LO_STRUCTURES, type TamLoPoint } from '../sim/tamLo/mapConfig';
import { nearestPointOnLane } from '../sim/tamLo/tamLo';
import { isTamLoNavSegmentClear } from '../sim/tamLo/nav';
import { getTamLoBushIndex } from '../sim/tamLo/vision';
import { isTamLoWardGroundOk, isTamLoWardSpotValid, quantizeWardCoord } from '../sim/tamLo/wards';
import type { FighterState, MonsterState, SkillDef, TamLoLaneId, TamLoWardState, TeamId, World } from '../sim/types';

/**
 * 25 Tam Lộ bot jungling + wards: pure, deterministic helpers (no RNG, no clocks). The brain in aiTamLo.ts calls them on
 * its re-evaluation cadence; every tunable per-difficulty number lives in `TAM_LO_JUNGLE_CONFIG` (aiConfig.ts).
 */

const LANES: readonly TamLoLaneId[] = ['top', 'mid', 'bot'];

// ---------------------------------------------------------------------------------------------------------------------
// Jungler traits (who jungles)
// ---------------------------------------------------------------------------------------------------------------------

export interface TamLoJungleTraits {
  /** Fast clear: AoE / damage-over-time sources (poison, Suy Nhược, Đao Pháp / Ngũ Tinh splash). */
  readonly clear: number;
  /** Sustain: heal-on-hit, life leech, shield, undying, Giải Độc / Hồi Xuân Trận heals. */
  readonly sustain: number;
  /** Crowd control to hold a gank target: root procs (Khóa Chân) and root on dodge (stun / root / knock-up only). */
  readonly cc: number;
  /** Mobility: dash skills (Lướt) and long leap gap closers (Thiên Mã 9m). */
  readonly mobility: number;
  /** Low item dependency: base max HP above 950. */
  readonly durability: number;
  /** Objective secure: biggest single cast (base damage x best proc bonus). */
  readonly burst: number;
  readonly total: number;
}

/** Skills whose hits splash around the target in the sim (combat.ts): Đao Pháp (2m), Phong Lôi Ngũ Tinh (6m). */
const SPLASH_SKILLS: ReadonlySet<string> = new Set(['daoPhap']);
const SPLASH_PROCS: ReadonlySet<string> = new Set(['nguTinh', 'lietPhong']);

/**
 * Scores a hero's fit for the jungle from its real Tam Lộ (v2) data, following the jungler brief in this order:
 * fast clear + sustain (weighted highest: AoE/DoT 25 per source, sustain 15 per source, each capped at 30), CC to
 * hold a gank target (10 per source, cap 20), mobility (dash 15, leap gap closer 10), low item dependency
 * (+1 per 25 max HP over 950, -8..+8) and burst for securing big monsters (biggest cast / 60, cap 8).
 *
 * Current scores (v2 Tam Lộ table; clear + sustain + cc + mobility + HP + burst):
 *   ninja 56       = 25 (Bạo Độc poison DoT) + 15 (Hồi Khí heal) + 0 + 15 (Lướt dash) - 4 + 5
 *   quyenSu 51     = 0 + 0 + 20 (Khóa Chân root, root on dodge) + 15 (Lướt dash) + 8 + 8
 *   daoKhach 51    = 25 (Đao Pháp splash) + 0 + 0 + 10 (Thiên Mã 9m leap) + 8 + 8
 *   daiPhu 48      = 25 (Suy Nhược AoE) + 15 (team heals, once) + 0 + 0 + 2 + 6
 *   kiemKhach 37   = 0 + 30 (leech, Tái Sinh) + 0 + 0 + 0 + 7
 *   thietThuong 33 = 25 (Ngũ Tinh splash) + 0 + 0 + 0 + 0 + 8
 *   cungThu 29     = 0 + 30 (Khiên Khí shield, Hồi Huyết heal) + 0 + 0 - 8 + 7
 *   bachPhong 19   = 0 + 15 (Bất Tử) + 0 + 0 - 4 + 8
 */
export function tamLoJungleTraitsOf(characterId: string): TamLoJungleTraits {
  const def = CHARACTERS_V2_TAM_LO[characterId];
  if (!def) return { clear: 0, sustain: 0, cc: 0, mobility: 0, durability: 0, burst: 0, total: 0 };
  let clearN = 0;
  let sustainN = 0;
  let ccN = 0;
  let dash = false;
  let leap = false;
  let bestCast = 0;
  let teamHeal = false;
  for (const sid of def.skills) {
    if (!sid || sid === 'kinhCong') continue;
    const sk = getSkill(sid, 'tamLo');
    if (!sk) continue;
    const eff = sk.effect;
    if (eff?.type === 'dash') dash = true;
    else if (sk.fixedRange && sk.range >= 6 && sk.hits.length > 0) leap = true;
    if (eff?.type === 'poison' || eff?.type === 'suyNhuoc') clearN += 1;
    if (eff?.type === 'giaiDoc') teamHeal = true;
    if (SPLASH_SKILLS.has(sid)) clearN += 1;
    let bonus = 0;
    for (const p of def.procs) if (p.skillId === sid && (p.bonusPct ?? 0) > bonus) bonus = p.bonusPct ?? 0;
    const cast = skillBaseTotal(sk, 0) * (1 + Math.min(1, bonus));
    if (cast > bestCast) bestCast = cast;
  }
  for (const p of def.procs) {
    if (SPLASH_PROCS.has(p.id)) {
      clearN += 1;
      break;
    }
  }
  for (const p of def.procs) {
    if (p.status === 'root') {
      ccN += 1;
      break;
    }
  }
  if (def.dodgePunish) ccN += 1;
  if (def.healOnHit && def.healOnHit.length > 0) sustainN += 1;
  if (def.leech || def.lifesteal) sustainN += 1;
  if ((def.maxShield ?? 0) > 0) sustainN += 1;
  if (def.undying) sustainN += 1;
  if (def.passives.includes('hoiXuanTran')) teamHeal = true;
  // Team heals (Giải Độc, Hồi Xuân Trận) are support tools that also heal the caster: they count once.
  if (teamHeal) sustainN += 1;
  const clear = Math.min(30, clearN * 25);
  const sustain = Math.min(30, sustainN * 15);
  const cc = Math.min(20, ccN * 10);
  const mobility = dash ? 15 : leap ? 10 : 0;
  const durability = Math.max(-8, Math.min(8, Math.round((def.maxHp - 950) / 25)));
  const burst = Math.min(8, Math.round(bestCast / 60));
  return { clear, sustain, cc, mobility, durability, burst, total: clear + sustain + cc + mobility + durability + burst };
}

/** Jungle fit of every hero (see `tamLoJungleTraitsOf`). */
export const TAM_LO_JUNGLE_TRAIT_SCORES: Readonly<Record<string, number>> = (() => {
  const out: Record<string, number> = {};
  for (const id of Object.keys(CHARACTERS_V2_TAM_LO)) out[id] = tamLoJungleTraitsOf(id).total;
  return out;
})();

export function tamLoJungleScoreOf(characterId: string): number {
  return TAM_LO_JUNGLE_TRAIT_SCORES[characterId] ?? 0;
}

/** The bot (never a human) that jungles: best trait score, ties to the lower id. Null when there is no bot. */
export function pickTamLoJunglerId(bots: readonly Pick<FighterState, 'id' | 'characterId' | 'tier'>[]): number | null {
  let best: number | null = null;
  let bestScore = -Infinity;
  for (const b of bots) {
    if (b.tier === 'human') continue;
    const s = tamLoJungleScoreOf(b.characterId);
    if (s > bestScore || (s === bestScore && best !== null && b.id < best)) {
      bestScore = s;
      best = b.id;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------------------------------------------------
// Camps & route
// ---------------------------------------------------------------------------------------------------------------------

export const TAM_LO_CAMP_G = 12;
export const TAM_LO_CAMP_H = 13;

/** Indices of `teamId`'s own camps A..F. */
export function ownCampIndices(teamId: TeamId): readonly number[] {
  return teamId === 0 ? [0, 1, 2, 3, 4, 5] : [6, 7, 8, 9, 10, 11];
}

export function enemyCampIndices(teamId: TeamId): readonly number[] {
  return ownCampIndices(teamId === 0 ? 1 : 0);
}

export function isBuffCamp(c: JungleCampDef): boolean {
  return c.letter === 'B' || c.letter === 'E';
}

export function laneDistOf(x: number, z: number, lane: TamLoLaneId): number {
  return nearestPointOnLane(x, z, lane).dist;
}

export function nearestLaneOf(x: number, z: number): { lane: TamLoLaneId; dist: number } {
  let lane: TamLoLaneId = 'mid';
  let dist = Infinity;
  for (const l of LANES) {
    const d = laneDistOf(x, z, l);
    if (d < dist) {
      dist = d;
      lane = l;
    }
  }
  return { lane, dist };
}

/** Living monsters of camp `idx`. */
export function campMonstersOf(world: Pick<World, 'tamLo'>, idx: number): MonsterState[] {
  const out: MonsterState[] = [];
  const ms = world.tamLo?.monsters;
  if (!ms) return out;
  for (const m of ms) if (m.camp === idx && m.hp > 0) out.push(m);
  return out;
}

/** True when camp `idx` has a living monster. */
export function isCampUp(world: Pick<World, 'tamLo'>, idx: number): boolean {
  const ms = world.tamLo?.monsters;
  if (!ms) return false;
  for (const m of ms) if (m.camp === idx && m.hp > 0) return true;
  return false;
}

/** Ticks until camp `idx` is up: 0 when up now, else its respawn timer (Infinity without jungle state). */
export function campReadyInTicks(world: Pick<World, 'tamLo'>, idx: number): number {
  const st = world.tamLo?.camps[idx];
  if (!st) return Infinity;
  if (isCampUp(world, idx)) return 0;
  return st.respawnTicks > 0 ? st.respawnTicks : Infinity;
}

export interface TamLoJungleRouteParams {
  readonly teamId: TeamId;
  /** Lane the route should end next to (null = simple chain from Buff Xanh). */
  readonly gankLane: TamLoLaneId | null;
  readonly fromX: number;
  readonly fromZ: number;
  /** Ticks until each camp index is up (0 = up now). */
  readonly readyIn: (campIdx: number) => number;
  /** Max camps in one route. */
  readonly maxCamps: number;
  /** A camp counts when it is up by the time we could get there (+ this slack). */
  readonly waitSlackTicks: number;
  /** Walk speed (m per tick) to estimate arrival. */
  readonly speedPerTick: number;
}

/**
 * Pathing: the camp order to clear, starting with a buff camp (B Xanh or E Đỏ) and ending next to `gankLane`.
 * Exhaustive over the (<= 6) own camps: cost = walk length + 3 x lane distance of the last camp (a route never
 * starts on a non-buff camp while a buff camp is available). Without a gank lane (easy): the fixed chain
 * B, A, C, D, E, F filtered by availability. Pure and deterministic (ties keep the lower camp index order).
 */
export function planTamLoJungleRoute(p: TamLoJungleRouteParams): number[] {
  const own = ownCampIndices(p.teamId);
  const avail: number[] = [];
  for (const idx of own) {
    const c = TAM_LO_JUNGLE_CAMPS[idx]!;
    const eta = Math.hypot(c.x - p.fromX, c.z - p.fromZ) / Math.max(1e-3, p.speedPerTick);
    if (p.readyIn(idx) <= eta + p.waitSlackTicks) avail.push(idx);
  }
  if (avail.length === 0) return [];
  if (p.gankLane === null) {
    const chain = ['B', 'A', 'C', 'D', 'E', 'F'];
    const out = chain
      .map((l) => own.find((i) => TAM_LO_JUNGLE_CAMPS[i]!.letter === l)!)
      .filter((i) => avail.includes(i));
    return out.slice(0, p.maxCamps);
  }
  const lane = p.gankLane;
  const n = Math.min(p.maxCamps, avail.length);
  const hasBuff = avail.some((i) => isBuffCamp(TAM_LO_JUNGLE_CAMPS[i]!));
  let best: number[] = [];
  let bestCost = Infinity;
  const cur: number[] = [];
  const used = new Uint8Array(avail.length);
  const search = (len: number): void => {
    if (cur.length === n) {
      let cost = 0;
      let px = p.fromX;
      let pz = p.fromZ;
      for (let i = 0; i < cur.length; i += 1) {
        const c = TAM_LO_JUNGLE_CAMPS[cur[i]!]!;
        // the first leg counts half: where we stand now matters less than the clear path itself
        cost += Math.hypot(c.x - px, c.z - pz) * (i === 0 ? 0.5 : 1);
        px = c.x;
        pz = c.z;
      }
      const last = TAM_LO_JUNGLE_CAMPS[cur[cur.length - 1]!]!;
      cost += 3 * laneDistOf(last.x, last.z, lane);
      if (hasBuff && !isBuffCamp(TAM_LO_JUNGLE_CAMPS[cur[0]!]!)) cost += 1000;
      if (cost < bestCost - 1e-9) {
        bestCost = cost;
        best = cur.slice();
      }
      return;
    }
    for (let i = 0; i < avail.length; i += 1) {
      if (used[i]) continue;
      used[i] = 1;
      cur.push(avail[i]!);
      search(len + 1);
      cur.pop();
      used[i] = 0;
    }
  };
  search(0);
  return best;
}

// ---------------------------------------------------------------------------------------------------------------------
// Gank lane & gank target
// ---------------------------------------------------------------------------------------------------------------------

/** True when (x, z) is past the map's middle toward `teamId`'s side (an enemy here is overextended). */
export function isOnTeamHalf(teamId: TeamId, x: number, z: number): boolean {
  return teamId === 0 ? x + z < -2 : x + z > 2;
}

/**
 * The lane the jungler wants to gank first: weakest / most overextended visible enemy laner, or the lane whose ally
 * laner is losing; default bot (two allies there). Scores: enemy (1 - HP) x 50, overextended +30, ally losing +20.
 */
export function pickTamLoGankLane(world: Pick<World, 'fighters'>, self: Pick<FighterState, 'id' | 'teamId'>, visibleEnemies: readonly FighterState[]): TamLoLaneId {
  const score: Record<TamLoLaneId, number> = { top: 0, mid: 0, bot: 1 };
  for (const e of visibleEnemies) {
    const nl = nearestLaneOf(e.x, e.z);
    if (nl.dist > 10) continue;
    score[nl.lane] += (1 - e.hp / Math.max(1, e.maxHp)) * 50;
    if (isOnTeamHalf(self.teamId, e.x, e.z)) score[nl.lane] += 30;
  }
  for (const a of world.fighters) {
    if (a.teamId !== self.teamId || a.id === self.id || !isFighterActive(a)) continue;
    const nl = nearestLaneOf(a.x, a.z);
    if (nl.dist > 10) continue;
    if (a.hp / Math.max(1, a.maxHp) < 0.5) score[nl.lane] += 20;
  }
  let best: TamLoLaneId = 'bot';
  for (const l of LANES) if (score[l] > score[best] + 1e-9) best = l;
  return best;
}

export interface TamLoGankTarget {
  readonly target: FighterState;
  readonly lane: TamLoLaneId;
  readonly reason: 'overextended' | 'lowHp' | 'allyLosing';
  readonly score: number;
}

/**
 * Gank trigger: a visible enemy on a lane (<= 10m) that is overextended (past the middle toward us), at <= 60% HP,
 * or beating an ally laner (ally HP frac 15% lower, ally within 12m). Within `maxDist` of the jungler. `blocked(e)`
 * rejects targets under their own tower without a dive kill (the brain passes its dive rules).
 */
export function findTamLoGankTarget(params: {
  readonly world: Pick<World, 'fighters'>;
  readonly self: FighterState;
  readonly visibleEnemies: readonly FighterState[];
  readonly maxDist: number;
  readonly lowHpFrac: number;
  readonly blocked: (e: FighterState) => boolean;
}): TamLoGankTarget | null {
  const { self, maxDist } = params;
  let best: TamLoGankTarget | null = null;
  for (const e of params.visibleEnemies) {
    if (!isFighterActive(e)) continue;
    const d = Math.hypot(e.x - self.x, e.z - self.z);
    if (d > maxDist) continue;
    const nl = nearestLaneOf(e.x, e.z);
    if (nl.dist > 10) continue;
    const eHp = e.hp / Math.max(1, e.maxHp);
    let reason: TamLoGankTarget['reason'] | null = null;
    if (eHp <= params.lowHpFrac) reason = 'lowHp';
    else if (isOnTeamHalf(self.teamId, e.x, e.z)) reason = 'overextended';
    else {
      for (const a of params.world.fighters) {
        if (a.teamId !== self.teamId || a.id === self.id || !isFighterActive(a)) continue;
        if (Math.hypot(a.x - e.x, a.z - e.z) > 12) continue;
        if (a.hp / Math.max(1, a.maxHp) + 0.15 < eHp) {
          reason = 'allyLosing';
          break;
        }
      }
    }
    if (reason === null || params.blocked(e)) continue;
    const score = (1 - eHp) * 60 + (reason === 'overextended' ? 20 : 0) - d * 0.8;
    if (best === null || score > best.score + 1e-9 || (Math.abs(score - best.score) <= 1e-9 && e.id < best.target.id)) {
      best = { target: e, lane: nl.lane, reason, score };
    }
  }
  return best;
}

// ---------------------------------------------------------------------------------------------------------------------
// Tracking & invade
// ---------------------------------------------------------------------------------------------------------------------

export interface TamLoJunglerSighting {
  readonly id: number;
  readonly x: number;
  readonly z: number;
  readonly tick: number;
}

/**
 * Invade decision (hard / superHard): the enemy jungler was seen recently (<= `memoryTicks`) far from the camp we want
 * (>= `seenFarM`), we are at least even 1v1 (`selfPower >= enemyPower`), HP >= `minHpFrac`, and no enemy laner is
 * within `lanerClearM` of the camp.
 */
export function decideTamLoInvade(p: {
  readonly enabled: boolean;
  readonly now: number;
  readonly camp: TamLoPoint;
  readonly sighting: TamLoJunglerSighting | null;
  readonly memoryTicks: number;
  readonly seenFarM: number;
  readonly selfHpFrac: number;
  readonly minHpFrac: number;
  readonly selfPower: number;
  readonly enemyPower: number;
  readonly nearestEnemyLanerDist: number;
  readonly lanerClearM: number;
}): boolean {
  if (!p.enabled || p.sighting === null) return false;
  if (p.now - p.sighting.tick > p.memoryTicks) return false;
  if (Math.hypot(p.sighting.x - p.camp.x, p.sighting.z - p.camp.z) < p.seenFarM) return false;
  if (p.selfHpFrac < p.minHpFrac) return false;
  if (p.selfPower < p.enemyPower) return false;
  return p.nearestEnemyLanerDist >= p.lanerClearM;
}

/** Rough 1v1 power: effective HP x level factor (same scale for both sides). */
export function tamLoDuelPower(f: Pick<FighterState, 'hp' | 'shield' | 'level' | 'maxHp'>): number {
  return (f.hp + f.shield) * (1 + 0.1 * Math.max(0, f.level - 1));
}

/** True when a camp's leash circle touches the danger ring of an active enemy tower (never pull it there). */
export function campNearEnemyTower(world: Pick<World, 'structures'>, teamId: TeamId, camp: JungleCampDef): boolean {
  for (const s of world.structures) {
    if (s.teamId === teamId || s.hp <= 0 || s.structureKind !== 'tower') continue;
    if (Math.hypot(s.x - camp.x, s.z - camp.z) <= s.attackRange + s.radius + 1.5 + camp.leash) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------------------------------
// Objectives (G Bắc Hải, H Viking)
// ---------------------------------------------------------------------------------------------------------------------

export type TamLoObjectiveState = 'none' | 'soon' | 'up';

export function tamLoObjectiveState(world: Pick<World, 'tamLo'>, campIdx: number, leadTicks: number): TamLoObjectiveState {
  const st = world.tamLo?.camps[campIdx];
  if (!st) return 'none';
  if (isCampUp(world, campIdx)) return 'up';
  if (st.respawnTicks > 0 && st.respawnTicks <= leadTicks) return 'soon';
  return 'none';
}

/**
 * Staging point next to a pit: 7-10m from its centre with a straight, walkable line into the pit (pits are walled on
 * some sides), the one closest to `teamId`'s home. Cached per (camp, team).
 */
export function objectiveStagePoint(campIdx: number, teamId: TeamId): TamLoPoint {
  const key = campIdx * 2 + teamId;
  const cached = STAGE_CACHE.get(key);
  if (cached) return cached;
  const c = TAM_LO_JUNGLE_CAMPS[campIdx]!;
  const h = TAM_LO_HOMES[teamId];
  let best: TamLoPoint | null = null;
  let bestD = Infinity;
  for (const r of [8, 9, 7, 10]) {
    for (let k = 0; k < 16; k += 1) {
      const a = (k * Math.PI) / 8;
      const x = c.x + Math.cos(a) * r;
      const z = c.z + Math.sin(a) * r;
      if (!isTamLoWardGroundOk(x, z) || !isTamLoNavSegmentClear(c.x, c.z, x, z)) continue;
      const d = Math.hypot(h.x - x, h.z - z);
      if (d < bestD - 1e-9) {
        bestD = d;
        best = { x, z };
      }
    }
    if (best) break;
  }
  const d = Math.hypot(h.x - c.x, h.z - c.z) || 1;
  const out = best ?? { x: c.x + ((h.x - c.x) / d) * 9, z: c.z + ((h.z - c.z) / d) * 9 };
  STAGE_CACHE.set(key, out);
  return out;
}
const STAGE_CACHE = new Map<number, TamLoPoint>();

/**
 * Allies (bots, not the jungler) that group for an objective: alive, HP >= 50%, no visible enemy hero within 12m,
 * within `maxDistM` of the pit; the nearest `count` of them (ties by id). Every bot computes the same list.
 */
export function pickTamLoObjectiveHelpers(
  world: Pick<World, 'fighters' | 'config'>,
  teamId: TeamId,
  junglerId: number | null,
  pit: TamLoPoint,
  count: number,
  maxDistM: number,
  isVisible: (f: FighterState) => boolean,
): number[] {
  if (count <= 0) return [];
  const cands: { id: number; d: number }[] = [];
  for (const f of world.fighters) {
    if (f.teamId !== teamId || f.id === junglerId || f.tier === 'human' || !isFighterActive(f)) continue;
    if (f.hp / Math.max(1, f.maxHp) < 0.5) continue;
    let pressured = false;
    for (const e of world.fighters) {
      if (e.teamId === teamId || !isFighterActive(e) || !isVisible(e)) continue;
      if (Math.hypot(e.x - f.x, e.z - f.z) <= 12) {
        pressured = true;
        break;
      }
    }
    if (pressured) continue;
    const d = Math.hypot(f.x - pit.x, f.z - pit.z);
    if (d <= maxDistM) cands.push({ id: f.id, d });
  }
  cands.sort((a, b) => (Math.abs(a.d - b.d) > 1e-9 ? a.d - b.d : a.id - b.id));
  return cands.slice(0, count).map((c) => c.id);
}

// ---------------------------------------------------------------------------------------------------------------------
// Wards
// ---------------------------------------------------------------------------------------------------------------------

/** True when an allied ward (team `teamId`) stands within `spacingM` of (x, z). */
export function hasAlliedWardNear(wards: readonly TamLoWardState[] | undefined, teamId: TeamId, x: number, z: number, spacingM: number): boolean {
  if (!wards) return false;
  for (const w of wards) if (w.teamId === teamId && Math.hypot(w.x - x, w.z - z) < spacingM) return true;
  return false;
}

/**
 * The ward point the bot would plant aiming at (tx, tz): the target itself when the sim accepts it, else the nearest
 * accepted point on the way (7m range, valid ground: the same validator as the sim). Null when none passes or an allied
 * ward is within `spacingM`. Coordinates are on the sim's 0.1m grid.
 */
export function pickTamLoWardPoint(
  self: Pick<FighterState, 'x' | 'z' | 'teamId'>,
  tx: number,
  tz: number,
  wards: readonly TamLoWardState[] | undefined,
  spacingM: number,
): TamLoPoint | null {
  const dx = tx - self.x;
  const dz = tz - self.z;
  const d = Math.hypot(dx, dz);
  const steps = [1, 0.9, 0.8, 0.7, 0.6, 0.5];
  const maxR = 6.9;
  for (const k of steps) {
    const r = Math.min(d * k, maxR * k);
    const x = quantizeWardCoord(d > 1e-6 ? self.x + (dx / d) * r : self.x);
    const z = quantizeWardCoord(d > 1e-6 ? self.z + (dz / d) * r : self.z);
    if (!isTamLoWardSpotValid(self, x, z)) continue;
    if (hasAlliedWardNear(wards, self.teamId, x, z, spacingM)) return null;
    return { x, z };
  }
  return null;
}

/** Ward points around a pit: 6m rings toward both homes and across, valid ground only (bush points first). */
export function objectiveWardTargets(campIdx: number): readonly TamLoPoint[] {
  const cached = OBJ_WARD_CACHE.get(campIdx);
  if (cached) return cached;
  const c = TAM_LO_JUNGLE_CAMPS[campIdx]!;
  const pts: { p: TamLoPoint; bush: boolean; a: number }[] = [];
  for (let k = 0; k < 8; k += 1) {
    const a = (k * Math.PI) / 4;
    for (const r of [6, 7.5, 5]) {
      const x = quantizeWardCoord(c.x + Math.cos(a) * r);
      const z = quantizeWardCoord(c.z + Math.sin(a) * r);
      if (!isTamLoWardGroundOk(x, z)) continue;
      pts.push({ p: { x, z }, bush: getTamLoBushIndex(x, z) >= 0, a: k });
      break;
    }
  }
  pts.sort((a, b) => (a.bush !== b.bush ? (a.bush ? -1 : 1) : a.a - b.a));
  const out = pts.map((q) => q.p);
  OBJ_WARD_CACHE.set(campIdx, out);
  return out;
}
const OBJ_WARD_CACHE = new Map<number, readonly TamLoPoint[]>();

// ---------------------------------------------------------------------------------------------------------------------
// Shared team intel (written by the jungler, read by its lane bots; keyed by the world's Tam Lộ state object)
// ---------------------------------------------------------------------------------------------------------------------

export interface TamLoTeamJungleIntel {
  junglerId: number | null;
  /** Camp the jungler is heading to / clearing (-1 none). */
  junglerCamp: number;
  /** Lane whose bots play safer until `warnUntil` (enemy jungler likely near). */
  warnLane: TamLoLaneId | null;
  warnUntil: number;
  /** Last enemy-jungler sighting outside its base. */
  sighting: TamLoJunglerSighting | null;
  /** 31: the jungler gave up waiting at this objective pit (-1 none) until `objGiveUpUntil`: helpers leave too. */
  objGiveUpCamp: number;
  objGiveUpUntil: number;
}

const TEAM_INTEL = new WeakMap<object, [TamLoTeamJungleIntel, TamLoTeamJungleIntel]>();

export function tamLoTeamJungleIntel(world: Pick<World, 'tamLo'>, teamId: TeamId): TamLoTeamJungleIntel | null {
  const key = world.tamLo;
  if (!key) return null;
  let pair = TEAM_INTEL.get(key);
  if (!pair) {
    const mk = (): TamLoTeamJungleIntel => ({
      junglerId: null,
      junglerCamp: -1,
      warnLane: null,
      warnUntil: -1,
      sighting: null,
      objGiveUpCamp: -1,
      objGiveUpUntil: -1,
    });
    pair = [mk(), mk()];
    TEAM_INTEL.set(key, pair);
  }
  return pair[teamId];
}

/** Ticks of 12:00 real game time (late phase for the jungler). */
export const TAM_LO_JUNGLE_LATE_TICKS_DEFAULT = sec(720);

/** Own structures of `teamId` (static map data) - used to keep lane fallback points behind the middle. */
export function ownTowerPoints(teamId: TeamId): readonly TamLoPoint[] {
  return TAM_LO_STRUCTURES.filter((s) => s.teamId === teamId && s.structureKind === 'tower').map((s) => ({ x: s.x, z: s.z }));
}

// ---------------------------------------------------------------------------------------------------------------------
// 27: "rình cướp" — last-hit steal of an enemy-contested buff / boss monster. Pure helpers (state lives in the brain).
// ---------------------------------------------------------------------------------------------------------------------

/** Monster kinds worth stealing: the two buffs (Sơn tặc / Thực nhân hoa) and the bosses (Bắc hải G / Viking H). */
export function isTamLoStealKind(kind: MonsterState['monsterKind']): boolean {
  return kind === 'sonTac' || kind === 'thucNhanHoa' || kind === 'bacHai' || kind === 'viking';
}

export function isTamLoBossKind(kind: MonsterState['monsterKind']): boolean {
  return kind === 'bacHai' || kind === 'viking';
}

/** Start a steal only within this distance of the monster (m). */
export const TAM_LO_STEAL_START_M = 14;
/** Enemies within this distance of the monster count as the team taking it (m). */
export const TAM_LO_STEAL_ENEMY_NEAR_M = 12;
/** Allies (self included) that can reach the monster within this time count as defenders (real seconds). */
export const TAM_LO_STEAL_ALLY_REACH_SEC = 3;
/** Lurk ring around the monster (m). */
export const TAM_LO_STEAL_LURK_MIN_M = 8;
export const TAM_LO_STEAL_LURK_MAX_M = 11;
/** No steal below this HP fraction (and the strike is aborted). */
export const TAM_LO_STEAL_MIN_HP_FRAC = 0.35;
/** Burst window: damage the bot can land within ~1.0s real. */
export const TAM_LO_STEAL_BURST_SEC = 1.0;
/** "Recently seen losing HP" window (real seconds) for an unseen monster. */
export const TAM_LO_STEAL_HP_MEMORY_SEC = 5;

/** Nearest own living tower, else the fountain: where a stealer runs after the last hit. */
export function tamLoStealRetreatPoint(world: Pick<World, 'structures'>, self: Pick<FighterState, 'teamId' | 'x' | 'z'>): TamLoPoint {
  let best: TamLoPoint = TAM_LO_HOMES[self.teamId];
  let bestD = Math.hypot(best.x - self.x, best.z - self.z);
  for (const s of world.structures) {
    if (s.teamId !== self.teamId || s.hp <= 0 || s.structureKind !== 'tower') continue;
    const d = Math.hypot(s.x - self.x, s.z - self.z);
    if (d < bestD) {
      bestD = d;
      best = { x: s.x, z: s.z };
    }
  }
  return best;
}

/**
 * True when no visible enemy hero stands on the way from (fromX, fromZ) toward `retreat`: an enemy ahead along the
 * first `lookM` metres of the straight path within `lateralM` of it blocks the way home.
 */
export function isTamLoRetreatClear(
  fromX: number,
  fromZ: number,
  retreat: TamLoPoint,
  visibleEnemies: readonly Pick<FighterState, 'x' | 'z'>[],
  lookM = 25,
  lateralM = 6,
): boolean {
  const dx = retreat.x - fromX;
  const dz = retreat.z - fromZ;
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) return true;
  const ux = dx / len;
  const uz = dz / len;
  const look = Math.min(lookM, len + 4);
  for (const e of visibleEnemies) {
    const ex = e.x - fromX;
    const ez = e.z - fromZ;
    const t = ex * ux + ez * uz;
    if (t < 1.5 || t > look) continue;
    const lat = Math.abs(ex * uz - ez * ux);
    if (lat <= lateralM) return false;
  }
  return true;
}

export interface TamLoStealCheck {
  /** Enemy heroes taking the monster (seen within 12m, or guessed). */
  readonly enemiesNear: number;
  /** Allies (self included) able to reach the monster within 3s. */
  readonly alliesReach: number;
  readonly selfHpFrac: number;
  readonly distToMonster: number;
  readonly retreatClear: boolean;
}

/** Steal start rule: outnumbered at the pit (no fair fight), in range, healthy enough and a clear way home. */
export function shouldStartTamLoSteal(c: TamLoStealCheck): boolean {
  return (
    c.enemiesNear >= 1 &&
    c.enemiesNear > c.alliesReach &&
    c.distToMonster <= TAM_LO_STEAL_START_M &&
    c.selfHpFrac >= TAM_LO_STEAL_MIN_HP_FRAC &&
    c.retreatClear
  );
}

/**
 * Strike when the monster's HP at our arrival (HP now minus the observed damage rate over the travel time) fits in our
 * ~1s burst. `travelTicks` = time to get into reach; `dpsPerTick` = observed HP loss per tick (>= 0).
 */
export function shouldStrikeTamLoSteal(hp: number, dpsPerTick: number, travelTicks: number, burst: number): boolean {
  if (hp <= 0 || burst <= 0) return false;
  const atArrival = hp - Math.max(0, dpsPerTick) * Math.max(0, travelTicks);
  return atArrival <= burst;
}

/**
 * Lurk spot on the 8–11m ring around the monster: body-clear ground, preferring (1) a bush, (2) out of sight of the
 * seen enemies (> `enemyVisionM`), (3) the side facing `retreat`, (4) close to the bot. Deterministic scan.
 */
export function pickTamLoStealLurkSpot(
  mx: number,
  mz: number,
  self: Pick<FighterState, 'x' | 'z'>,
  retreat: TamLoPoint,
  visibleEnemies: readonly Pick<FighterState, 'x' | 'z'>[],
  enemyVisionM: number,
  isClear: (x: number, z: number) => boolean,
): TamLoPoint | null {
  const rdx = retreat.x - mx;
  const rdz = retreat.z - mz;
  const rl = Math.hypot(rdx, rdz) || 1;
  let best: TamLoPoint | null = null;
  let bestScore = -Infinity;
  for (const r of [TAM_LO_STEAL_LURK_MIN_M, (TAM_LO_STEAL_LURK_MIN_M + TAM_LO_STEAL_LURK_MAX_M) / 2, TAM_LO_STEAL_LURK_MAX_M]) {
    for (let k = 0; k < 16; k += 1) {
      const a = (k * Math.PI) / 8;
      const ux = Math.cos(a);
      const uz = Math.sin(a);
      const x = mx + ux * r;
      const z = mz + uz * r;
      if (!isClear(x, z)) continue;
      let score = ((ux * rdx + uz * rdz) / rl) * 3;
      if (getTamLoBushIndex(x, z) >= 0) score += 4;
      let nearE = Infinity;
      for (const e of visibleEnemies) nearE = Math.min(nearE, Math.hypot(e.x - x, e.z - z));
      if (nearE > enemyVisionM) score += 2;
      else score -= (enemyVisionM - nearE) * 0.15;
      score -= Math.hypot(x - self.x, z - self.z) * 0.08;
      if (score > bestScore + 1e-9) {
        bestScore = score;
        best = { x, z };
      }
    }
  }
  return best;
}

/**
 * Damage a skill lands within `windowTicks` of its start, for the worst of its animation variants (the sim picks the
 * variant): the part of a cast that can still beat the enemy team's next hit to the last HP.
 */
export function tamLoEarlyBurst(sk: SkillDef, windowTicks: number): number {
  const n = Math.max(1, sk.variants?.length ?? 0);
  let worst = Infinity;
  for (let v = 0; v < n; v += 1) {
    let sum = 0;
    for (const h of skillTiming(sk, v).hits) if (h.tick <= windowTicks) sum += h.damage;
    worst = Math.min(worst, sum);
  }
  return Number.isFinite(worst) ? worst : 0;
}

// ---------------------------------------------------------------------------------------------------------------------
// 28: camp fight estimate — start a camp only when it can be finished, never walk away from an almost-dead one.
// ---------------------------------------------------------------------------------------------------------------------

/** Start rule: expected damage taken over the whole clear must stay below this share of HP (+ potion heals). */
export const TAM_LO_CAMP_START_MAX_TAKEN = 0.7;
/** Hold rule: a camp at or below this share of its HP is finished unless HP < 20% or an enemy hero closes in. */
export const TAM_LO_CAMP_HOLD_CAMP_HP_FRAC = 0.35;
export const TAM_LO_CAMP_HOLD_MIN_SELF_HP_FRAC = 0.2;
/** An enemy hero this close (m) to the bot, or closing in within 16m, breaks the hold. */
export const TAM_LO_CAMP_HOLD_ENEMY_M = 10;
/** A camp the start rule refused is left out of the jungle route for this long. */
export const TAM_LO_CAMP_SKIP_TICKS = sec(20);
/** Share of the paper DPS a bot really lands on a camp (walk-ins, animation gaps). */
export const TAM_LO_CAMP_DPS_EFFICIENCY = 0.8;

export interface TamLoCampFightEstimate {
  /** Ticks to clear what is left of the camp. */
  readonly killTicks: number;
  /** Damage the bot is expected to take meanwhile (after its defence). */
  readonly dmgTaken: number;
  /** Sum of HP left / sum of max HP of the living monsters (split Dị nhân small ones included). */
  readonly campHpFrac: number;
}

/**
 * Clear estimate: monsters die lowest HP first at `dpsPerTick`; every living monster swings at the bot until it dies
 * (its scaled damage / swing interval, Bắc hải slam included). A large Dị nhân adds its 5 small ones (same k).
 */
export function estimateTamLoCampFight(
  monsters: readonly Pick<MonsterState, 'monsterKind' | 'hp' | 'maxHp' | 'power'>[],
  dpsPerTick: number,
  defMult: number,
): TamLoCampFightEstimate {
  const units: { hp: number; dmgPerTick: number }[] = [];
  let hpSum = 0;
  let maxSum = 0;
  const add = (kind: MonsterState['monsterKind'], hp: number, maxHp: number, power: number): void => {
    const def = JUNGLE_MONSTERS[kind];
    let dmgPerTick = def.dmg > 0 ? jungleScaledDmg(kind, power) / Math.max(1, def.intervalTicks) : 0;
    if (kind === 'bacHai') dmgPerTick += (JUNGLE_SLAM_DMG * power) / JUNGLE_SLAM_TICKS;
    units.push({ hp: Math.max(0, hp), dmgPerTick });
    hpSum += Math.max(0, hp);
    maxSum += Math.max(1, maxHp);
  };
  for (const m of monsters) {
    add(m.monsterKind, m.hp, m.maxHp, m.power);
    if (m.monsterKind === 'diNhan') {
      const small = jungleScaledHp('diNhanNho', m.power);
      for (let i = 0; i < JUNGLE_SPLIT_COUNT; i += 1) add('diNhanNho', small, small, m.power);
    }
  }
  units.sort((a, b) => a.hp - b.hp);
  const dps = Math.max(1e-6, dpsPerTick);
  let t = 0;
  let taken = 0;
  for (const u of units) {
    t += u.hp / dps;
    taken += u.dmgPerTick * t;
  }
  return { killTicks: t, dmgTaken: taken * Math.max(0, defMult), campHpFrac: maxSum > 0 ? hpSum / maxSum : 0 };
}

/** HP the bot's potions add over `ticks` (one Bình Kim Sang heals 30% max HP over 10s). */
export function tamLoPotionHealOver(f: Pick<FighterState, 'maxHp'> & { readonly inv: Pick<FighterState['inv'], 'potions'> }, ticks: number): number {
  const usable = Math.min(f.inv.potions, Math.max(1, Math.ceil(ticks / POTION_HEAL_TICKS)));
  return usable * POTION_HEAL_PCT * f.maxHp;
}

/** Start a camp only when the expected damage taken stays below 70% of HP now (+ potion heals during the clear). */
export function shouldStartTamLoCamp(est: TamLoCampFightEstimate, hp: number, potionHeal: number): boolean {
  return est.dmgTaken < TAM_LO_CAMP_START_MAX_TAKEN * (Math.max(0, hp) + Math.max(0, potionHeal));
}

/**
 * Keep fighting a camp already engaged: never below 20% HP or with an enemy hero closing in; otherwise hold when the
 * camp is at <= 35% HP, or when what is left still passes the start rule (the clear stays finishable).
 */
export function shouldHoldTamLoCamp(p: {
  readonly est: TamLoCampFightEstimate;
  readonly selfHp: number;
  readonly selfHpFrac: number;
  readonly potionHeal: number;
  readonly enemyClose: boolean;
}): boolean {
  if (p.enemyClose || p.selfHpFrac < TAM_LO_CAMP_HOLD_MIN_SELF_HP_FRAC) return false;
  if (p.est.campHpFrac <= TAM_LO_CAMP_HOLD_CAMP_HP_FRAC) return true;
  return shouldStartTamLoCamp(p.est, p.selfHp, p.potionHeal);
}

// ---------------------------------------------------------------------------------------------------------------------
// 31: boss fights are group fights (the whole side at the pit, human players included) + no idle waiting at a pit
// ---------------------------------------------------------------------------------------------------------------------

/** Allies (any tier, self included) within this distance of the boss, or hitting / tanking it, take part (m). */
export const TAM_LO_BOSS_PARTICIPANT_M = 10;
/** Recent damage on the boss (real s) still counts a fighter as a participant. */
export const TAM_LO_BOSS_DAMAGER_RECENT_SEC = 3;
/** The commitment breaks below this HP fraction. */
export const TAM_LO_BOSS_COMMIT_MIN_HP_FRAC = 0.2;
/** Enemy heroes outnumbering our side within this distance of the bot break the commitment (m). */
export const TAM_LO_BOSS_COMMIT_ENEMY_M = 15;
/** Participants (self included) that make a boss fight a group fight the bot commits to. */
export const TAM_LO_BOSS_COMMIT_MIN_GROUP = 2;
/** Waiting at a pit for allies: give up after this long when nobody arrives within the horizon (real s). */
export const TAM_LO_OBJ_WAIT_MAX_SEC = 4;
export const TAM_LO_OBJ_ARRIVE_HORIZON_SEC = 10;
/** A given-up objective stays off the plan this long (real s). */
export const TAM_LO_OBJ_GIVE_UP_SEC = 20;

export interface TamLoBossGroupEstimate {
  /** Ticks until the group kills the boss. */
  readonly killTicks: number;
  /** Damage this bot is expected to take meanwhile (after its defence). */
  readonly selfDmgTaken: number;
}

/**
 * Boss fight estimate for the whole group: the boss dies at the summed DPS of every participant; this bot takes the
 * boss's swings only while it is the boss's target (the boss keeps its target), plus Bắc Hải's slam (area) when in it.
 */
export function estimateTamLoBossGroupFight(
  m: Pick<MonsterState, 'monsterKind' | 'hp' | 'power'>,
  groupDpsPerTick: number,
  selfIsTarget: boolean,
  selfInSlam: boolean,
  defMult: number,
): TamLoBossGroupEstimate {
  const def = JUNGLE_MONSTERS[m.monsterKind];
  const killTicks = Math.max(0, m.hp) / Math.max(1e-6, groupDpsPerTick);
  let dmgPerTick = selfIsTarget && def.dmg > 0 ? jungleScaledDmg(m.monsterKind, m.power) / Math.max(1, def.intervalTicks) : 0;
  if (m.monsterKind === 'bacHai' && selfInSlam) dmgPerTick += (JUNGLE_SLAM_DMG * m.power) / JUNGLE_SLAM_TICKS;
  return { killTicks, selfDmgTaken: dmgPerTick * killTicks * Math.max(0, defMult) };
}

/**
 * Commit to a boss fight already engaged: a group of >= 2 of our side (human players count), or a fight the group
 * estimate says this bot survives (expected damage < 70% of HP + potion heals). Never below 20% HP.
 */
export function shouldCommitTamLoBoss(p: {
  readonly participants: number;
  readonly est: TamLoBossGroupEstimate;
  readonly selfHp: number;
  readonly selfHpFrac: number;
  readonly potionHeal: number;
}): boolean {
  if (p.selfHpFrac < TAM_LO_BOSS_COMMIT_MIN_HP_FRAC) return false;
  if (p.participants >= TAM_LO_BOSS_COMMIT_MIN_GROUP) return true;
  return p.est.selfDmgTaken < TAM_LO_CAMP_START_MAX_TAKEN * (Math.max(0, p.selfHp) + Math.max(0, p.potionHeal));
}

/**
 * Waiting at a pit: give up when the bot has waited longer than TAM_LO_OBJ_WAIT_MAX_SEC and no ally is expected
 * within TAM_LO_OBJ_ARRIVE_HORIZON_SEC (`soonestArrivalSec` = Infinity when nobody is on the way).
 */
export function shouldGiveUpTamLoObjectiveWait(waitedSec: number, soonestArrivalSec: number): boolean {
  return waitedSec > TAM_LO_OBJ_WAIT_MAX_SEC && !(soonestArrivalSec <= TAM_LO_OBJ_ARRIVE_HORIZON_SEC);
}
