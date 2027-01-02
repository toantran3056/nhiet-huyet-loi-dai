import {
  applyDamageAndCheckDeath,
  applyDamageToBoss,
  applyDamageToMinion,
  breakStealth,
} from '../combat';
import {
  bossExtraRadius,
  distanceBetween,
  findFighter,
  isFighterActive,
} from '../entity';
import {
  COT_TRAN_DRAIN_PER_SEC,
  COT_TRAN_KILL_HEAL_HERO,
  COT_TRAN_KILL_HEAL_MINION,
  COT_TRAN_MIN_HP,
  COT_TRAN_PULSE_INTERVAL_TICKS,
  COT_TRAN_RADIUS,
  COT_TRAN_REMNANT_TICKS,
  CUONG_KHI_TAKEN_MULT,
  cotTranCreepDamageAtLevel,
  cotTranDamageAtLevel,
} from '../skills';
import type {
  BossState,
  CotTranZoneState,
  FighterState,
  MinionState,
  MonsterState,
  SimEvent,
  World,
} from '../types';
import { tamLoHealAmount, tamLoItemDefenseMult } from './items';
import { applyDamageToMonster, isMonsterInvulnerable } from './jungleStep';
import { tamLoLevelDefenseMult } from './levels';
import { TAM_LO_TICKS_PER_REAL_SEC } from './mapConfig';
import { isSubSkillTeleportFlying } from './subSkills';
import { isMinionActive, isMonsterActive, recordTamLoHeroAggro } from './tamLo';
import { getTamLoBushIndex, revealActorToTeam } from './vision';

const RANGE_EPSILON = 1e-9;

function isEnded(world: World): boolean {
  return world.phase === 'matchEnd';
}

export function cloneCotTranZone(z: CotTranZoneState): CotTranZoneState {
  return {
    id: z.id,
    ownerId: z.ownerId,
    teamId: z.teamId,
    x: z.x === 0 ? 0 : z.x,
    z: z.z === 0 ? 0 : z.z,
    level: z.level,
    ticksLeft: z.ticksLeft,
    pulseCd: z.pulseCd,
  };
}

/** Deactivate Bách Phong's active U Minh Cốt Trận immediately (no remnant zone). */
export function deactivateCotTran(
  world: World,
  fighter: FighterState,
  events: SimEvent[],
  reason: 'manual' | 'lowHp' | 'death',
): void {
  if (!fighter.cotTranOn) return;
  fighter.cotTranOn = false;
  fighter.cotTranDrainPhase = 0;
  if (reason !== 'manual') {
    fighter.cotTranPulseCd = 0;
  }
  events.push({
    type: 'cotTranToggle',
    tick: world.tick,
    actor: fighter.id,
    active: false,
    reason,
  });
}

/**
 * 93c Step 1 (start of tick, before trackBachPhongHp): drain exactly COT_TRAN_DRAIN_PER_SEC HP per real second evenly
 * while `cotTranOn` is active. Never kills self, never cancels Recall, never triggers hit/rage/shield/reveal.
 * Immediately deactivates when HP falls below 300 (no remnant zone).
 */
export function tickCotTranDrain(world: World, events: SimEvent[]): void {
  if (world.config.mode !== 'tamLo') return;
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (!f.cotTranOn) continue;
    if (!isFighterActive(f)) {
      f.cotTranOn = false;
      f.cotTranPulseCd = 0;
      f.cotTranDrainPhase = 0;
      continue;
    }
    if (f.hp < COT_TRAN_MIN_HP) {
      deactivateCotTran(world, f, events, 'lowHp');
      continue;
    }
    const p = f.cotTranDrainPhase;
    const drain =
      Math.floor((COT_TRAN_DRAIN_PER_SEC * (p + 1)) / TAM_LO_TICKS_PER_REAL_SEC) -
      Math.floor((COT_TRAN_DRAIN_PER_SEC * p) / TAM_LO_TICKS_PER_REAL_SEC);
    f.cotTranDrainPhase = (p + 1) % TAM_LO_TICKS_PER_REAL_SEC;
    if (drain > 0) {
      f.hp = Math.max(1, f.hp - drain);
    }
    if (f.hp < COT_TRAN_MIN_HP) {
      deactivateCotTran(world, f, events, 'lowHp');
    }
  }
}

function healOwnerOnKill(
  world: World,
  owner: FighterState | undefined,
  baseAmount: number,
  events: SimEvent[],
): void {
  if (!owner || !isFighterActive(owner) || baseAmount <= 0) return;
  const eff = tamLoHealAmount(owner, baseAmount);
  const gained = Math.max(0, Math.min(owner.maxHp - owner.hp, eff));
  if (gained <= 0) return;
  owner.hp += gained;
  events.push({
    type: 'proc',
    tick: world.tick,
    actor: owner.id,
    procId: 'cotTranHeal',
    targetId: owner.id,
    heal: gained,
  });
}

function applyPulseFromZone(
  world: World,
  ownerId: number,
  teamId: 0 | 1,
  cx: number,
  cz: number,
  level: number,
  isRemnant: boolean,
  events: SimEvent[],
): void {
  if (world.phase !== 'fighting') return;
  const owner = findFighter(world, ownerId);
  const rawBase = cotTranDamageAtLevel(level);
  const creepBase = cotTranCreepDamageAtLevel(level);
  const center = { x: cx, z: cz };
  const ownerActive = owner !== undefined && isFighterActive(owner);
  let hitAnyHero = false;
  let hitAnyMinion = false;

  // 1) Enemy heroes (center-to-center <= 5m; ignores stealth/fog; skips invulnerable & TP flight)
  for (let i = 0; i < world.fighters.length; i += 1) {
    const victim = world.fighters[i]!;
    if (victim.teamId === teamId || !isFighterActive(victim)) continue;
    if (distanceBetween(center, victim) > COT_TRAN_RADIUS + RANGE_EPSILON) continue;
    if (victim.inv.invulnTicks > 0 || isSubSkillTeleportFlying(victim)) continue;

    let dmg = rawBase;
    if (dmg > 0 && victim.level > 1) {
      dmg = Math.max(1, Math.round(dmg * tamLoLevelDefenseMult(victim.level)));
    }
    if (dmg > 0 && victim.inv.slots.length > 0) {
      dmg = Math.max(1, Math.round(dmg * tamLoItemDefenseMult(victim)));
    }
    if (dmg > 0 && victim.cuongKhiTicks > 0) dmg = Math.max(1, Math.round(dmg * CUONG_KHI_TAKEN_MULT));
    hitAnyHero = true;
    if (owner) {
      recordTamLoHeroAggro(world, owner, victim, dmg > 0);
      if (!isRemnant && ownerActive && dmg > 0) {
        revealActorToTeam(world, owner, victim.teamId);
      }
    }
    const prevHitReact = victim.hitReactTicks;
    const preHp = victim.hp;
    applyDamageAndCheckDeath(world, victim, ownerId, dmg, events, true, true, true);
    victim.hitReactTicks = prevHitReact;
    events.push({
      type: 'hit',
      tick: world.tick,
      actor: ownerId,
      targetId: victim.id,
      skillId: 'cotTran',
      dmg,
      evaded: false,
      hitIndex: 0,
      multiplier: 1,
      proc: 'cotTran',
    });
    if (preHp > 0 && victim.hp <= 0) {
      healOwnerOnKill(world, owner, COT_TRAN_KILL_HEAL_HERO, events);
    }
    if (isEnded(world)) return;
  }

  // 2) Enemy minions (center-to-center <= 5m)
  for (let i = 0; i < world.minions.length; i += 1) {
    const m: MinionState = world.minions[i]!;
    if (m.teamId === teamId || !isMinionActive(m)) continue;
    if (distanceBetween(center, m) > COT_TRAN_RADIUS + RANGE_EPSILON) continue;
    hitAnyMinion = true;
    if (!isRemnant && owner && ownerActive && getTamLoBushIndex(owner.x, owner.z) >= 0) {
      revealActorToTeam(world, owner, m.teamId);
    }
    const prevHitReact = m.hitReactTicks;
    const preHp = m.hp;
    applyDamageToMinion(world, m, ownerId, creepBase, events);
    m.hitReactTicks = prevHitReact;
    events.push({
      type: 'hit',
      tick: world.tick,
      actor: ownerId,
      targetId: m.id,
      skillId: 'cotTran',
      dmg: creepBase,
      evaded: false,
      hitIndex: 0,
      multiplier: 1,
      proc: 'cotTran',
    });
    if (preHp > 0 && m.hp <= 0) {
      healOwnerOnKill(world, owner, COT_TRAN_KILL_HEAL_MINION, events);
    }
  }

  // 3) Neutral jungle monsters (center-to-center <= 5m; reacts to Bách Phong; no heal on kill)
  const monsters = world.tamLo?.monsters;
  if (monsters) {
    for (let i = 0; i < monsters.length; i += 1) {
      const mon: MonsterState = monsters[i]!;
      if (!isMonsterActive(mon) || isMonsterInvulnerable(mon)) continue;
      if (distanceBetween(center, mon) > COT_TRAN_RADIUS + RANGE_EPSILON) continue;
      const prevHitReact = mon.hitReactTicks;
      applyDamageToMonster(world, mon, ownerId, creepBase, events);
      mon.hitReactTicks = prevHitReact;
      events.push({
        type: 'hit',
        tick: world.tick,
        actor: ownerId,
        targetId: mon.id,
        skillId: 'cotTran',
        dmg: creepBase,
        evaded: false,
        hitIndex: 0,
        multiplier: 1,
        proc: 'cotTran',
      });
    }
  }

  // 4) Enemy bosses if any (center-to-center <= 5m; no heal on kill)
  for (let i = 0; i < world.bosses.length; i += 1) {
    const b: BossState = world.bosses[i]!;
    if (b.teamId === teamId || b.state === 'dead' || b.hp <= 0) continue;
    // Center-to-center strictly (no body radius bonus).
    void bossExtraRadius;
    if (distanceBetween(center, b) > COT_TRAN_RADIUS + RANGE_EPSILON) continue;
    const prevHitReact = b.hitReactTicks;
    applyDamageToBoss(world, b, ownerId, rawBase, events);
    b.hitReactTicks = prevHitReact;
    events.push({
      type: 'hit',
      tick: world.tick,
      actor: ownerId,
      targetId: b.id,
      skillId: 'cotTran',
      dmg: rawBase,
      evaded: false,
      hitIndex: 0,
      multiplier: 1,
      proc: 'cotTran',
    });
  }

  if (!isRemnant && owner && ownerActive && (hitAnyHero || hitAnyMinion)) {
    if (hitAnyHero) {
      breakStealth(world, owner, 'action', events);
    }
  }
}

/**
 * 93c Step 2 (after resolvePendingHits): advance active `cotTran` pulse timers, off-state cooldown decay
 * (prevents toggle-reset cheating), and stationary 5s remnant zones left behind after death.
 */
export function stepCotTranPulses(world: World, events: SimEvent[]): void {
  if (world.config.mode !== 'tamLo') return;
  if (world.phase === 'matchEnd') {
    world.cotTranZones = [];
    for (let i = 0; i < world.fighters.length; i += 1) {
      const f = world.fighters[i]!;
      f.cotTranOn = false;
      f.cotTranPulseCd = 0;
      f.cotTranDrainPhase = 0;
    }
    return;
  }

  // Active hero zones (and off-state pulseCd decay).
  for (let i = 0; i < world.fighters.length; i += 1) {
    const f = world.fighters[i]!;
    if (!f.cotTranOn) {
      if (f.cotTranPulseCd > 0) f.cotTranPulseCd -= 1;
      continue;
    }
    if (!isFighterActive(f)) {
      f.cotTranOn = false;
      f.cotTranPulseCd = 0;
      f.cotTranDrainPhase = 0;
      continue;
    }
    if (f.hp < COT_TRAN_MIN_HP) {
      deactivateCotTran(world, f, events, 'lowHp');
      continue;
    }
    if (f.cotTranPulseCd > 0) {
      f.cotTranPulseCd -= 1;
    }
    if (f.cotTranPulseCd <= 0) {
      f.cotTranPulseCd = COT_TRAN_PULSE_INTERVAL_TICKS;
      applyPulseFromZone(world, f.id, f.teamId, f.x, f.z, f.level, false, events);
      if (isEnded(world)) return;
    }
  }

  // Remnant zones left on death (independent of owner's respawn or new active zone).
  if (world.cotTranZones.length > 0) {
    const kept: CotTranZoneState[] = [];
    for (let i = 0; i < world.cotTranZones.length; i += 1) {
      const z = world.cotTranZones[i]!;
      if (z.ticksLeft <= 0) continue;
      if (z.pulseCd > 0) z.pulseCd -= 1;
      if (z.pulseCd <= 0) {
        z.pulseCd = COT_TRAN_PULSE_INTERVAL_TICKS;
        applyPulseFromZone(world, z.ownerId, z.teamId, z.x, z.z, z.level, true, events);
        if (isEnded(world)) return;
      }
      z.ticksLeft -= 1;
      if (z.ticksLeft > 0) {
        kept.push(z);
      }
    }
    world.cotTranZones = kept;
  }
}

export { COT_TRAN_REMNANT_TICKS };
