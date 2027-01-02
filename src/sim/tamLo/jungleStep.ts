import { hypot2 } from '../hypot';
import {
  applyDamageAndCheckDeath,
  clearKepBanksOnDeath,
  clearTocKichOnTargetUnavailable,
  dealNonFighterDamageToFighter,
  POISON_CUT,
} from '../combat';
import { distanceBetween, facingToward, findFighter, isFighterActive } from '../entity';
import { nextRandom } from '../rng';
import { CHAY_MAU_INTERVAL } from '../characters';
import { modeTicks } from '../config';
import { SUY_NHUOC_DMG_MULT } from '../skills';
import type { FighterState, MinionState, MonsterState, SimEvent, World } from '../types';
import { awardTamLoGold } from './economy';
import { healTamLoFighter, tamLoHealAmount } from './items';
import {
  BUFF_BLUE_EXTRA_EVERY,
  BUFF_BLUE_TICKS,
  BUFF_EYE_TICKS,
  BUFF_ICE_AURA_RADIUS,
  BUFF_ICE_MINION_STRUCT_DMG,
  BUFF_ICE_MINION_TAKEN,
  BUFF_ICE_RECALL_MULT,
  BUFF_ICE_TICKS,
  BUFF_RED_BURN_ICD_TICKS,
  BUFF_RED_BURN_PCT_PER_SEC,
  BUFF_RED_BURN_TICKS,
  BUFF_RED_REGEN_CALM_TICKS,
  BUFF_RED_REGEN_PCT_PER_SEC,
  BUFF_RED_SLOW_TICKS,
  BUFF_RED_TICKS,
  BUFF_VIKING_HP,
  BUFF_VIKING_TICKS,
  JUNGLE_AGGRO_WINDOW_TICKS,
  JUNGLE_BACHAI_TEAM_GOLD,
  JUNGLE_CAMP_I1,
  JUNGLE_CAT_CALM_TICKS,
  JUNGLE_CAT_HEAL_PCT,
  JUNGLE_CAT_RUN_RADIUS,
  JUNGLE_COC_HEAL_PCT,
  JUNGLE_MONSTERS,
  JUNGLE_RESET_REGEN_PCT_PER_SEC,
  JUNGLE_RESET_TICKS,
  JUNGLE_RETURN_SPEED,
  JUNGLE_SEPARATION,
  JUNGLE_SLAM_DMG,
  JUNGLE_SLAM_RADIUS,
  JUNGLE_SLAM_TICKS,
  JUNGLE_SPLIT_COUNT,
  JUNGLE_TEAM,
  JUNGLE_VIKING_TEAM_GOLD,
  TAM_LO_JUNGLE_CAMPS,
  jungleScaledDmg,
  jungleScaledHp,
  junglePowerAt,
  monsterStaticOf,
  slotHome,
  type JungleCampDef,
} from './jungle';
import { grantTamLoXp } from './levels';
import { TAM_LO_TICKS_PER_REAL_SEC } from './mapConfig';
import { isTamLoBodyClearAt } from './nav';
import { clearTamLoReferencesToTarget, isMonsterActive } from './tamLo';
import { stepMinionToward } from './tamLoStep';
import { computeTamLoMonsterVisibleMask } from './vision';

/**
 * 23b Tam Lộ jungle simulation: camp (re)spawn timers, neutral monster AI (aggro, leash, walk home), Dã miêu running,
 * Bắc hải cung chủ slam, kill rewards and the jungle buffs. All numbers live in `jungle.ts`.
 */

const EPS = 1e-9;
const ARRIVE_DIST = 0.1;
/** A camp still walking home this long after its last hit snaps home (pathing safety net). */
const RETURN_SNAP_TICKS = JUNGLE_RESET_TICKS + 10 * TAM_LO_TICKS_PER_REAL_SEC;

function gridAmount(perSec: number, n: number): number {
  return Math.floor((perSec * (n + 1)) / TAM_LO_TICKS_PER_REAL_SEC) - Math.floor((perSec * n) / TAM_LO_TICKS_PER_REAL_SEC);
}


function createMonster(world: World, campIdx: number, slot: number, x: number, z: number, power?: number): MonsterState {
  const tl = world.tamLo!;
  // 28: strength fixed at spawn from the match time (split Dị nhân inherit the large one's).
  const k = power ?? junglePowerAt(tl.elapsedTicks);
  const camp = TAM_LO_JUNGLE_CAMPS[campIdx]!;
  const def = JUNGLE_MONSTERS[camp.slots[slot]!.kind];
  const st = monsterStaticOf(def.kind);
  // Face the camp mouth: toward the map centre.
  const facing = facingToward(x, z, 0, 0, 0);
  const m: MonsterState = {
    id: tl.nextMonsterId++,
    monsterKind: def.kind,
    camp: campIdx,
    slot,
    teamId: JUNGLE_TEAM,
    characterId: 'monster',
    x,
    z,
    facing,
    hp: jungleScaledHp(def.kind, k),
    maxHp: jungleScaledHp(def.kind, k),
    power: k,
    radius: st.radius,
    attackRange: st.attackRange,
    moveSpeed: st.moveSpeed,
    state: 'idle',
    targetId: null,
    attackCooldown: 0,
    attackTick: -1,
    slamCooldown: 0,
    slamTick: -1,
    fleeX: x,
    fleeZ: z,
    damagers: [],
    hitReactTicks: 0,
    rootTicks: 0,
    poisonTicks: 0,
    suyNhuocTicks: 0,
    suyNhuocHpCut: 0,
    visibleMask: 0,
  };
  // 27: fogged from the first tick (no full-vision flash until the next vision pass).
  m.visibleMask = computeTamLoMonsterVisibleMask(world, m);
  return m;
}


function spawnCamp(world: World, campIdx: number): void {
  const tl = world.tamLo!;
  const camp = TAM_LO_JUNGLE_CAMPS[campIdx]!;
  const c = tl.camps[campIdx]!;
  c.mode = 0;
  c.lastHitTick = world.tick;
  for (let slot = 0; slot < camp.slots.length; slot += 1) {
    if (camp.slots[slot]!.spawnedBySplit) continue;
    const h = slotHome(camp, slot);
    tl.monsters.push(createMonster(world, campIdx, slot, h.x, h.z));
  }
}

function campMonsters(world: World, campIdx: number): MonsterState[] {
  const out: MonsterState[] = [];
  for (const m of world.tamLo!.monsters) if (m.camp === campIdx && isMonsterActive(m)) out.push(m);
  return out;
}

/** Edge reach: a monster hits a hero whose centre is within 2m of the monster's body. */
function inReach(m: MonsterState, f: { readonly x: number; readonly z: number }): boolean {
  return distanceBetween(m, f) <= m.attackRange + m.radius + EPS;
}

function isValidCampTarget(camp: JungleCampDef, f: FighterState | undefined): f is FighterState {
  return (
    f !== undefined &&
    isFighterActive(f) &&
    f.tangHinhTicks <= 0 &&
    hypot2(f.x - camp.x, f.z - camp.z) <= camp.leash + EPS
  );
}

function recordDamager(m: MonsterState, id: number, tick: number): void {
  for (const d of m.damagers) {
    if (d.id === id) {
      d.tick = tick;
      return;
    }
  }
  m.damagers.push({ id, tick });
  m.damagers.sort((a, b) => a.id - b.id);
}

function activateCamp(world: World, campIdx: number, attackerId: number): void {
  const tl = world.tamLo!;
  const c = tl.camps[campIdx]!;
  c.lastHitTick = world.tick;
  if (c.mode === 1) return;
  c.mode = 1;
  const attacker = findFighter(world, attackerId);
  for (const m of campMonsters(world, campIdx)) {
    if (m.monsterKind === 'daMieu') {
      m.state = 'flee';
      m.fleeX = m.x;
      m.fleeZ = m.z;
      continue;
    }
    m.state = 'fight';
    if (attacker) m.targetId = attacker.id;
    m.attackCooldown = Math.max(m.attackCooldown, Math.round(JUNGLE_MONSTERS[m.monsterKind].intervalTicks / 2));
    if (m.monsterKind === 'bacHai') m.slamCooldown = JUNGLE_SLAM_TICKS;
  }
}

function startReturn(world: World, campIdx: number): void {
  const c = world.tamLo!.camps[campIdx]!;
  c.mode = 2;
  for (const m of campMonsters(world, campIdx)) {
    m.state = 'return';
    m.targetId = null;
    m.damagers = [];
    m.slamCooldown = 0;
  }
}

function restoreAtHome(m: MonsterState, home: { x: number; z: number }): void {
  m.x = home.x;
  m.z = home.z;
  if (m.poisonTicks > 0) {
    m.poisonTicks = 0;
    m.maxHp += POISON_CUT;
  }
  if (m.suyNhuocTicks > 0) {
    m.suyNhuocTicks = 0;
    m.maxHp += m.suyNhuocHpCut;
    m.suyNhuocHpCut = 0;
  }
  m.rootTicks = 0;
  m.hp = Math.min(m.hp, m.maxHp);
  m.state = 'idle';
  m.attackCooldown = 0;
}

/** Pick (or keep) the hero this monster fights. */
function selectTarget(world: World, camp: JungleCampDef, m: MonsterState, pool: readonly { id: number; tick: number }[]): void {
  const cur = m.targetId !== null ? findFighter(world, m.targetId) : undefined;
  const curValid = isValidCampTarget(camp, cur);
  if (curValid && inReach(m, cur)) return;
  // Current target out of reach (or gone): switch to the nearest hero that hit the camp in the last 2s and is in reach.
  let best: FighterState | undefined;
  let bestD = Infinity;
  for (const rec of pool) {
    if (world.tick - rec.tick > JUNGLE_AGGRO_WINDOW_TICKS) continue;
    const f = findFighter(world, rec.id);
    if (!isValidCampTarget(camp, f) || !inReach(m, f)) continue;
    const d = distanceBetween(m, f);
    if (d < bestD - EPS) {
      best = f;
      bestD = d;
    }
  }
  if (best) {
    m.targetId = best.id;
    return;
  }
  if (curValid) return; // keep chasing
  // Fallback: the nearest hero that hit the camp (recent first, then any remembered one).
  for (const span of [JUNGLE_AGGRO_WINDOW_TICKS, JUNGLE_RESET_TICKS]) {
    for (const rec of pool) {
      if (world.tick - rec.tick > span) continue;
      const f = findFighter(world, rec.id);
      if (!isValidCampTarget(camp, f)) continue;
      const d = distanceBetween(m, f);
      if (d < bestD - EPS) {
        best = f;
        bestD = d;
      }
    }
    if (best) break;
  }
  m.targetId = best ? best.id : null;
}

function pickFleePoint(world: World, camp: JungleCampDef, m: MonsterState): void {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const r1 = nextRandom(world.rngState);
    world.rngState = r1.nextState;
    const r2 = nextRandom(world.rngState);
    world.rngState = r2.nextState;
    const a = r1.value * Math.PI * 2;
    const r = Math.sqrt(r2.value) * JUNGLE_CAT_RUN_RADIUS;
    const px = camp.x + Math.cos(a) * r;
    const pz = camp.z + Math.sin(a) * r;
    if (isTamLoBodyClearAt(px, pz) && hypot2(px - m.x, pz - m.z) > 1.5) {
      m.fleeX = px;
      m.fleeZ = pz;
      return;
    }
  }
  m.fleeX = camp.x;
  m.fleeZ = camp.z;
}

interface QueuedMonsterAttack {
  readonly monster: MonsterState;
  readonly targetId: number;
  readonly dmg: number;
}

/** Advance every jungle camp and monster by one tick (Tam Lộ only; call after the lane minions). */
export function stepTamLoJungle(world: World, events: SimEvent[]): void {
  const tl = world.tamLo;
  if (world.config.mode !== 'tamLo' || !tl) return;

  if (world.phase === 'fighting') {
    for (let i = 0; i < tl.camps.length; i += 1) {
      const c = tl.camps[i]!;
      if (c.respawnTicks > 0) {
        c.respawnTicks -= 1;
        if (c.respawnTicks === 0) spawnCamp(world, i);
      }
    }
  }
  if (tl.monsters.length === 0) return;

  for (const m of tl.monsters) {
    if (!isMonsterActive(m)) continue;
    if (m.hitReactTicks > 0) m.hitReactTicks -= 1;
    if (m.rootTicks > 0) m.rootTicks -= 1;
    if (m.poisonTicks > 0) {
      m.poisonTicks -= 1;
      if (m.poisonTicks === 0) m.maxHp += POISON_CUT;
    }
    if (m.suyNhuocTicks > 0) {
      m.suyNhuocTicks -= 1;
      if (m.suyNhuocTicks === 0 && m.suyNhuocHpCut > 0) {
        m.maxHp += m.suyNhuocHpCut;
        m.suyNhuocHpCut = 0;
      }
    }
    if ((m.bleedTicks ?? 0) > 0) {
      m.bleedTicks = (m.bleedTicks ?? 1) - 1;
      const dps = m.bleedDps ?? 0;
      const src = m.bleedSrc ?? 0;
      if (m.bleedTicks === 0) {
        m.bleedDps = 0;
        m.bleedSrc = 0;
      }
      if (m.bleedTicks % modeTicks('tamLo', CHAY_MAU_INTERVAL) === 0 && dps > 0) {
        applyDamageToMonster(world, m, src, dps, events);
        events.push({
          type: 'hit',
          tick: world.tick,
          actor: src,
          targetId: m.id,
          skillId: 'baoDoc',
          dmg: dps,
          evaded: false,
          hitIndex: 0,
          multiplier: 1,
          proc: 'chayMau',
        });
        if (!isMonsterActive(m)) continue;
      }
    }
    if (m.attackCooldown > 0) m.attackCooldown -= 1;
    if (m.hp < m.maxHp && (m.state === 'return' || m.state === 'idle')) {
      const regenDenom = Math.round(TAM_LO_TICKS_PER_REAL_SEC / JUNGLE_RESET_REGEN_PCT_PER_SEC);
      const heal =
        Math.floor((m.maxHp * (world.tick + 1)) / regenDenom) - Math.floor((m.maxHp * world.tick) / regenDenom);
      if (heal > 0) m.hp = Math.min(m.maxHp, m.hp + heal);
    }
    if (m.damagers.length > 0) {
      for (let i = m.damagers.length - 1; i >= 0; i -= 1) {
        if (world.tick - m.damagers[i]!.tick > JUNGLE_RESET_TICKS) m.damagers.splice(i, 1);
      }
    }
  }

  const queued: QueuedMonsterAttack[] = [];
  for (let ci = 0; ci < tl.camps.length; ci += 1) {
    const c = tl.camps[ci]!;
    if (c.mode === 0) continue;
    const camp = TAM_LO_JUNGLE_CAMPS[ci]!;
    const list = campMonsters(world, ci);
    if (list.length === 0) {
      c.mode = 0;
      continue;
    }

    if (camp.letter === 'I') {
      // Dã miêu: never fights back; runs inside 6m while being hit, stands still after 4s of peace.
      for (const m of list) {
        if (world.tick - c.lastHitTick > JUNGLE_CAT_CALM_TICKS) {
          m.state = 'idle';
          continue;
        }
        m.state = 'flee';
        if (m.rootTicks > 0) continue;
        if (hypot2(m.fleeX - m.x, m.fleeZ - m.z) <= 0.3) pickFleePoint(world, camp, m);
        const bx = m.x;
        const bz = m.z;
        stepMinionToward(world, m, m.fleeX, m.fleeZ, m.moveSpeed / world.config.tickRate, true);
        if (hypot2(m.x - bx, m.z - bz) < 1e-3) pickFleePoint(world, camp, m);
      }
      if (world.tick - c.lastHitTick > JUNGLE_CAT_CALM_TICKS) c.mode = 0;
      continue;
    }

    if (c.mode === 1) {
      if (world.tick - c.lastHitTick > JUNGLE_RESET_TICKS) {
        startReturn(world, ci);
      } else {
        const pool: { id: number; tick: number }[] = [];
        for (const m of list) {
          for (const d of m.damagers) {
            const e = pool.find((p) => p.id === d.id);
            if (!e) pool.push({ id: d.id, tick: d.tick });
            else if (d.tick > e.tick) e.tick = d.tick;
          }
        }
        pool.sort((a, b) => a.id - b.id);
        let anyTarget = false;
        for (const m of list) {
          selectTarget(world, camp, m, pool);
          if (m.targetId !== null) anyTarget = true;
        }
        if (!anyTarget) startReturn(world, ci);
      }
    }

    if (c.mode === 2) {
      let allHome = true;
      for (const m of list) {
        if (m.state !== 'return') continue;
        const home = slotHome(camp, m.slot);
        if (world.tick - c.lastHitTick > RETURN_SNAP_TICKS) {
          restoreAtHome(m, home);
          continue;
        }
        stepMinionToward(world, m, home.x, home.z, JUNGLE_RETURN_SPEED / world.config.tickRate, true);
        if (hypot2(m.x - home.x, m.z - home.z) <= ARRIVE_DIST) restoreAtHome(m, home);
        else allHome = false;
      }
      if (allHome) c.mode = 0;
      continue;
    }

    // Fighting: chase / swing / slam.
    for (const m of list) {
      m.state = 'fight';
      const def = JUNGLE_MONSTERS[m.monsterKind];
      const target = m.targetId !== null ? findFighter(world, m.targetId) : undefined;
      if (!target || !isFighterActive(target)) continue;
      if (m.monsterKind === 'bacHai' && m.slamCooldown > 0) m.slamCooldown -= 1;
      if (inReach(m, target)) {
        m.facing = facingToward(m.x, m.z, target.x, target.z, m.facing);
        if (m.attackCooldown === 0 && def.dmg > 0) {
          const dmg = Math.round(jungleScaledDmg(m.monsterKind, m.power) * (m.suyNhuocTicks > 0 ? SUY_NHUOC_DMG_MULT : 1));
          queued.push({ monster: m, targetId: target.id, dmg });
          m.attackCooldown = def.intervalTicks;
          m.attackTick = world.tick;
        }
      } else if (m.rootTicks === 0) {
        stepMinionToward(world, m, target.x, target.z, m.moveSpeed / world.config.tickRate, true);
      }
      if (m.monsterKind === 'bacHai' && m.slamCooldown === 0) {
        m.slamCooldown = JUNGLE_SLAM_TICKS;
        m.slamTick = world.tick;
        events.push({ type: 'proc', tick: world.tick, actor: m.id, procId: 'jungleSlam', targetId: m.id });
        for (const f of world.fighters) {
          if (!isFighterActive(f) || distanceBetween(m, f) > JUNGLE_SLAM_RADIUS + EPS) continue;
          queued.push({ monster: m, targetId: f.id, dmg: -Math.max(1, Math.round(JUNGLE_SLAM_DMG * m.power)) });
        }
      }
    }
    separateCamp(world, list);
  }

  for (const qa of queued) {
    if (world.phase === 'matchEnd') break;
    if (!isMonsterActive(qa.monster)) continue;
    const target = findFighter(world, qa.targetId);
    if (!target || !isFighterActive(target)) continue;
    const slam = qa.dmg < 0;
    dealNonFighterDamageToFighter(world, qa.monster.id, target, Math.abs(qa.dmg), slam ? 'monsterSlam' : 'monsterHit', events);
  }
}

/** Order-independent soft separation inside one camp (monsters do not block heroes, like lane minions). */
function separateCamp(world: World, list: readonly MonsterState[]): void {
  const n = list.length;
  if (n < 2) return;
  const sx = new Float64Array(n);
  const sz = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const a = list[i]!;
    for (let j = i + 1; j < n; j += 1) {
      const b = list[j]!;
      const want = Math.max(JUNGLE_SEPARATION, (a.radius + b.radius) * 0.9);
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const d = hypot2(dx, dz);
      if (d >= want) continue;
      const nx = d > 1e-6 ? dx / d : 1;
      const nz = d > 1e-6 ? dz / d : 0;
      const push = Math.min(0.05, (want - d) * 0.25);
      sx[i] = sx[i]! - nx * push;
      sz[i] = sz[i]! - nz * push;
      sx[j] = sx[j]! + nx * push;
      sz[j] = sz[j]! + nz * push;
    }
  }
  for (let i = 0; i < n; i += 1) {
    const m = list[i]!;
    if (sx[i] === 0 && sz[i] === 0) continue;
    const nx = m.x + sx[i]!;
    const nz = m.z + sz[i]!;
    if (isTamLoBodyClearAt(nx, nz)) {
      m.x = nx;
      m.z = nz;
    }
  }
  void world;
}

/** Hero damage onto a monster (after the minion damage formula). Monsters walking home take nothing. */
export function applyDamageToMonster(world: World, m: MonsterState, attackerId: number, dmg: number, events: SimEvent[]): void {
  if (!isMonsterActive(m) || m.state === 'return' || dmg <= 0) return;
  const attacker = findFighter(world, attackerId);
  m.hp = Math.max(0, m.hp - dmg);
  if (world.config.hitReactTicks > 0) m.hitReactTicks = world.config.hitReactTicks;
  if (attacker) {
    attacker.stats.damage += dmg;
    recordDamager(m, attacker.id, world.tick);
  }
  activateCamp(world, m.camp, attackerId);
  if (m.hp <= 0) handleMonsterDeath(world, m, attackerId, events);
}

/** True while a monster takes no damage (walking home after a leash reset). */
export function isMonsterInvulnerable(m: MonsterState): boolean {
  return m.state === 'return';
}

function healPct(f: FighterState, pct: number): void {
  if (!isFighterActive(f)) return;
  const gained = Math.max(0, Math.min(f.maxHp - f.hp, tamLoHealAmount(f, Math.round(f.maxHp * pct))));
  f.hp += gained;
}

function applyViking(f: FighterState): void {
  if (f.inv.buffViking === 0) {
    const bonus = Math.round(f.maxHp * BUFF_VIKING_HP);
    f.inv.vikingHp = bonus;
    f.maxHp += bonus;
    if (isFighterActive(f)) f.hp = Math.min(f.maxHp, f.hp + bonus);
  }
  f.inv.buffViking = BUFF_VIKING_TICKS;
}

function handleMonsterDeath(world: World, m: MonsterState, killerId: number, events: SimEvent[]): void {
  m.targetId = null;
  clearKepBanksOnDeath(world, m.id, events);
  clearTocKichOnTargetUnavailable(world, m.id, events);
  clearTamLoReferencesToTarget(world, m.id);
  events.push({ type: 'death', tick: world.tick, actor: m.id, killerId });

  const def = JUNGLE_MONSTERS[m.monsterKind];
  const killer = findFighter(world, killerId);
  if (killer) {
    if (def.gold > 0) awardTamLoGold(world, killer.id, m, def.gold, 'jungle', events);
    if (def.xp > 0) grantTamLoXp(world, killer, def.xp, events);
    const team = world.fighters.filter((f) => f.teamId === killer.teamId);
    switch (m.monsterKind) {
      case 'coc':
        healPct(killer, JUNGLE_COC_HEAL_PCT);
        break;
      case 'sonTac':
        if (isFighterActive(killer)) killer.inv.buffBlue = BUFF_BLUE_TICKS;
        events.push({ type: 'proc', tick: world.tick, actor: killer.id, procId: 'buffBlue', targetId: killer.id });
        break;
      case 'thucNhanHoa':
        if (isFighterActive(killer)) killer.inv.buffRed = BUFF_RED_TICKS;
        events.push({ type: 'proc', tick: world.tick, actor: killer.id, procId: 'buffRed', targetId: killer.id });
        break;
      case 'bacHai':
        for (const f of team) {
          awardTamLoGold(world, f.id, m, JUNGLE_BACHAI_TEAM_GOLD, 'jungleBoss', events);
          if (isFighterActive(f)) {
            f.inv.buffIce = BUFF_ICE_TICKS;
            events.push({ type: 'proc', tick: world.tick, actor: f.id, procId: 'buffIce', targetId: f.id });
          }
        }
        break;
      case 'viking':
        for (const f of team) {
          awardTamLoGold(world, f.id, m, JUNGLE_VIKING_TEAM_GOLD, 'jungleBoss', events);
          applyViking(f);
          events.push({ type: 'proc', tick: world.tick, actor: f.id, procId: 'buffViking', targetId: f.id });
        }
        break;
      case 'daMieu':
        healPct(killer, JUNGLE_CAT_HEAL_PCT);
        for (const f of team) {
          if (m.camp === JUNGLE_CAMP_I1) f.inv.eye1 = BUFF_EYE_TICKS;
          else f.inv.eye2 = BUFF_EYE_TICKS;
        }
        events.push({ type: 'proc', tick: world.tick, actor: killer.id, procId: 'buffEye', targetId: killer.id });
        break;
      default:
        break;
    }
  }

  if (m.monsterKind === 'diNhan') {
    // Dị nhân: a large one splits into 5 small ones where it fell (they fight the same heroes).
    const camp = TAM_LO_JUNGLE_CAMPS[m.camp]!;
    const first = m.slot === 0 ? 2 : 2 + JUNGLE_SPLIT_COUNT;
    const tl = world.tamLo!;
    for (let k = 0; k < JUNGLE_SPLIT_COUNT; k += 1) {
      const slot = first + k;
      if (!camp.slots[slot]) continue;
      const a = (Math.PI * 2 * k) / JUNGLE_SPLIT_COUNT;
      let x = m.x + Math.cos(a) * 0.8;
      let z = m.z + Math.sin(a) * 0.8;
      if (!isTamLoBodyClearAt(x, z)) {
        x = m.x;
        z = m.z;
      }
      const small = createMonster(world, m.camp, slot, x, z, m.power);
      small.state = 'fight';
      small.damagers = m.damagers.map((d) => ({ id: d.id, tick: d.tick }));
      small.targetId = killer && isFighterActive(killer) ? killer.id : null;
      small.attackCooldown = Math.round(JUNGLE_MONSTERS.diNhanNho.intervalTicks / 2);
      small.facing = m.facing;
      tl.monsters.push(small);
    }
  }
}

/** Drop dead monsters; a camp with none left starts its respawn timer. Call after hits resolve (fighting only). */
export function pruneDeadTamLoMonsters(world: World): void {
  const tl = world.tamLo;
  if (!tl || tl.monsters.length === 0) return;
  let dead = false;
  for (const m of tl.monsters) {
    if (m.hp <= 0) {
      dead = true;
      break;
    }
  }
  if (!dead) return;
  const deadCamps: number[] = [];
  for (const m of tl.monsters) if (m.hp <= 0 && deadCamps.indexOf(m.camp) < 0) deadCamps.push(m.camp);
  tl.monsters = tl.monsters.filter((m) => m.hp > 0);
  for (const ci of deadCamps) {
    if (tl.monsters.some((m) => m.camp === ci)) continue;
    const c = tl.camps[ci]!;
    c.mode = 0;
    c.respawnTicks = TAM_LO_JUNGLE_CAMPS[ci]!.respawnTicks;
  }
}

// --- Buffs on heroes ---------------------------------------------------------------------------------------------------

/** Per-tick jungle buff upkeep for one hero (fighting phase, before the item upkeep's alive check). */
export function tickTamLoJungleBuffs(world: World, f: FighterState, events: SimEvent[]): void {
  const inv = f.inv;
  if (inv.buffBlue > 0) {
    inv.buffBlue -= 1;
    if (world.tick % BUFF_BLUE_EXTRA_EVERY === 0) {
      for (const key of Object.keys(f.cooldowns)) {
        const v = f.cooldowns[key];
        if (v === undefined || v <= 1) delete f.cooldowns[key];
        else f.cooldowns[key] = v - 1;
      }
    }
  }
  if (inv.buffRed > 0) inv.buffRed -= 1;
  if (inv.buffIce > 0) inv.buffIce -= 1;
  if (inv.buffViking > 0) {
    inv.buffViking -= 1;
    if (inv.buffViking === 0 && inv.vikingHp > 0) {
      f.maxHp = Math.max(1, f.maxHp - inv.vikingHp);
      f.hp = Math.min(f.hp, f.maxHp);
      inv.vikingHp = 0;
    }
  }
  if (inv.eye1 > 0) inv.eye1 -= 1;
  if (inv.eye2 > 0) inv.eye2 -= 1;
  if (inv.burnIcd > 0) inv.burnIcd -= 1;
  if (inv.slowTicks > 0) inv.slowTicks -= 1;
  if (inv.shockTicks > 0) inv.shockTicks -= 1;
  if (!isFighterActive(f) || !world.tamLo) return;

  if (inv.burnTicks > 0) {
    // 59: Buff Đỏ burn ticks once per real second (3 pulses over 3s) and emits a damage hit event so floating numbers show each tick.
    inv.burnTicks -= 1;
    const total = inv.burnTotal;
    if (inv.burnTicks === 0) inv.burnTotal = 0;
    if (inv.burnTicks % TAM_LO_TICKS_PER_REAL_SEC === 0 && total > 0) {
      const pulses = Math.max(1, Math.round(BUFF_RED_BURN_TICKS / TAM_LO_TICKS_PER_REAL_SEC));
      const pulseIdx = Math.max(0, Math.min(pulses - 1, pulses - 1 - Math.floor(inv.burnTicks / TAM_LO_TICKS_PER_REAL_SEC)));
      const dmg = Math.floor((total * (pulseIdx + 1)) / pulses) - Math.floor((total * pulseIdx) / pulses);
      if (dmg > 0) {
        applyDamageAndCheckDeath(world, f, inv.burnSrc, dmg, events, true);
        events.push({
          type: 'hit',
          tick: world.tick,
          actor: inv.burnSrc,
          targetId: f.id,
          skillId: 'buffRed',
          dmg,
          evaded: false,
          hitIndex: pulseIdx,
          multiplier: 1,
          proc: 'buffRed',
        });
        if (!isFighterActive(f)) return;
      }
    }
  }
  if (inv.buffRed > 0 && inv.idleTicks >= BUFF_RED_REGEN_CALM_TICKS && f.hp < f.maxHp) {
    const heal = gridAmount(f.maxHp * BUFF_RED_REGEN_PCT_PER_SEC, world.tamLo.elapsedTicks);
    if (heal > 0) healTamLoFighter(f, heal);
  }
}

/** Buff Đỏ on a landed hero hit: burn (one per victim per 1s) + 20% slow for 1.5s. */
export function applyTamLoRedBuffOnHit(world: World, attacker: FighterState, victim: FighterState): void {
  if (world.config.mode !== 'tamLo' || attacker.inv.buffRed <= 0 || !isFighterActive(victim) || victim.teamId === attacker.teamId) return;
  const inv = victim.inv;
  if (inv.burnIcd === 0) {
    inv.burnTicks = BUFF_RED_BURN_TICKS;
    inv.burnTotal = Math.max(1, Math.round((victim.maxHp * BUFF_RED_BURN_PCT_PER_SEC * BUFF_RED_BURN_TICKS) / TAM_LO_TICKS_PER_REAL_SEC));
    inv.burnSrc = attacker.id;
    inv.burnIcd = BUFF_RED_BURN_ICD_TICKS;
  }
  inv.slowTicks = BUFF_RED_SLOW_TICKS;
}

/** Recall channel length (Hàn Băng halves it). */
export function tamLoRecallTicksFor(f: FighterState, base: number): number {
  return f.inv.buffIce > 0 ? Math.round(base * BUFF_ICE_RECALL_MULT) : base;
}

/** Hàn Băng aura: an allied hero holding the buff stands within 10m of this lane minion. */
export function isMinionInIceAura(world: World, m: Pick<MinionState, 'x' | 'z' | 'teamId'>): boolean {
  if (world.config.mode !== 'tamLo') return false;
  const r2 = BUFF_ICE_AURA_RADIUS * BUFF_ICE_AURA_RADIUS + EPS;
  for (const f of world.fighters) {
    if (f.teamId !== m.teamId || f.inv.buffIce <= 0 || !isFighterActive(f)) continue;
    if ((f.x - m.x) * (f.x - m.x) + (f.z - m.z) * (f.z - m.z) <= r2) return true;
  }
  return false;
}

/** Damage a lane minion takes (x0.7 inside a Hàn Băng aura). */
export function tamLoMinionTakenDamage(world: World, m: MinionState, dmg: number): number {
  return dmg > 0 && isMinionInIceAura(world, m) ? Math.max(1, Math.round(dmg * (1 - BUFF_ICE_MINION_TAKEN))) : dmg;
}

/** Structure damage multiplier of a lane minion (x1.5 inside a Hàn Băng aura). */
export function tamLoMinionStructDmgMult(world: World, m: MinionState): number {
  return isMinionInIceAura(world, m) ? 1 + BUFF_ICE_MINION_STRUCT_DMG : 1;
}
