import { applyDamageAndCheckDeath, cancelRecall } from '../combat';
import { distanceBetween, findFighter, isFighterActive } from '../entity';
import type { FighterState, SimEvent, World } from '../types';
import {
  INV_CALM_CAP,
  ITEM_ACTIVE_CD_TICKS,
  ITEM_AURA_PCT_PER_SEC,
  ITEM_AURA_RADIUS,
  ITEM_INVULN_TICKS,
  ITEM_REGEN_CALM_TICKS,
  ITEM_REGEN_PCT_PER_SEC,
  ITEM_VENOM_TICKS,
  POTION_HEAL_PCT,
  POTION_HEAL_TICKS,
  TAM_LO_ACTIVE_ITEM_ID,
  hasTamLoItem,
  healTamLoFighter,
} from './items';
import { TAM_LO_TICKS_PER_REAL_SEC } from './mapConfig';
import { tickTamLoJungleBuffs } from './jungleStep';

function gridAmount(perSec: number, n: number): number {
  return Math.floor((perSec * (n + 1)) / TAM_LO_TICKS_PER_REAL_SEC) - Math.floor((perSec * n) / TAM_LO_TICKS_PER_REAL_SEC);
}

/** 'useItem' command: Kim Chung Tráo (T) or Bình Kim Sang (H). */
export function handleUseItemCommand(world: World, f: FighterState, kind: 'active' | 'potion', events: SimEvent[]): void {
  if (world.config.mode !== 'tamLo' || world.phase !== 'fighting' || !isFighterActive(f)) return;
  const inv = f.inv;
  if (kind === 'potion') {
    if (inv.potions <= 0 || inv.potionHealTicks > 0 || f.hp >= f.maxHp || f.camDuocTicks > 0) return;
    inv.potions -= 1;
    inv.potionHealTicks = POTION_HEAL_TICKS;
    inv.potionHealTotal = Math.max(1, Math.round(f.maxHp * POTION_HEAL_PCT));
    events.push({ type: 'proc', tick: world.tick, actor: f.id, procId: 'binhKimSang', targetId: f.id });
    return;
  }
  if (!hasTamLoItem(f, TAM_LO_ACTIVE_ITEM_ID) || inv.activeCd > 0 || inv.invulnTicks > 0) return;
  inv.invulnTicks = ITEM_INVULN_TICKS;
  inv.activeCd = ITEM_ACTIVE_CD_TICKS;
  cancelRecall(world, f, events);
  if (f.cast !== null) {
    events.push({ type: 'cancel', tick: world.tick, actor: f.id, skillId: f.cast.skillId });
  }
  f.cast = null;
  f.queuedSkillId = null;
  f.moveTarget = null;
  f.rememberedMove = null;
  f.chaseSkillId = null;
  f.targetId = null;
  f.autoAttack = false;
  f.state = 'idle';
  events.push({ type: 'proc', tick: world.tick, actor: f.id, procId: TAM_LO_ACTIVE_ITEM_ID, targetId: f.id });
}

/** Per-tick item upkeep for one hero (timers, poison, potion over time, Long Tâm regen, Hồi Xuân Ngọc aura). */
export function tickTamLoItems(world: World, f: FighterState, events: SimEvent[]): void {
  if (world.config.mode !== 'tamLo' || !world.tamLo) return;
  const inv = f.inv;
  if (inv.activeCd > 0) inv.activeCd -= 1;
  if (inv.invulnTicks > 0) inv.invulnTicks -= 1;
  if (inv.phuCd > 0) inv.phuCd -= 1;
  if (inv.phuShieldTicks > 0) {
    inv.phuShieldTicks -= 1;
    if (inv.phuShieldTicks === 0) inv.phuShield = 0;
  }
  if (inv.venomIcd > 0) inv.venomIcd -= 1;
  if (inv.healCutTicks > 0) inv.healCutTicks -= 1;
  if (inv.abTicks > 0) {
    inv.abTicks -= 1;
    if (inv.abTicks === 0) inv.abStacks = 0;
  }
  if (inv.calmTicks < INV_CALM_CAP) inv.calmTicks += 1;
  if (inv.idleTicks < INV_CALM_CAP) inv.idleTicks += 1;
  // 23b jungle buffs (timers run while dead; burn / regen only while alive).
  tickTamLoJungleBuffs(world, f, events);
  if (!isFighterActive(f)) return;
  const n = world.tamLo.elapsedTicks;

  if (inv.venomTicks > 0) {
    // 59: Độc Xà Châm deals its total damage in 1-real-second pulses (3 ticks over 3s) and emits a floating damage hit each pulse.
    inv.venomTicks -= 1;
    const total = inv.venomTotal;
    if (inv.venomTicks === 0) inv.venomTotal = 0;
    if (inv.venomTicks % TAM_LO_TICKS_PER_REAL_SEC === 0 && total > 0) {
      const pulses = Math.max(1, Math.round(ITEM_VENOM_TICKS / TAM_LO_TICKS_PER_REAL_SEC));
      const pulseIdx = Math.max(0, Math.min(pulses - 1, pulses - 1 - Math.floor(inv.venomTicks / TAM_LO_TICKS_PER_REAL_SEC)));
      const dmg = Math.floor((total * (pulseIdx + 1)) / pulses) - Math.floor((total * pulseIdx) / pulses);
      if (dmg > 0) {
        // Credited to the poisoner: the last-hit rule (gold/XP) applies to a lethal tick, like any hero damage.
        const src = findFighter(world, inv.venomSrc);
        const srcId = src ? src.id : inv.venomSrc;
        applyDamageAndCheckDeath(world, f, srcId, dmg, events, true);
        events.push({
          type: 'hit',
          tick: world.tick,
          actor: srcId,
          targetId: f.id,
          skillId: 'docXaCham',
          dmg,
          evaded: false,
          hitIndex: pulseIdx,
          multiplier: 1,
          proc: 'docXaCham',
        });
        if (!isFighterActive(f)) return;
      }
    }
  }

  // 23a: Cấm Dược pauses a running Bình Kim Sang (no tick, no heal); the rest resumes when it ends.
  if (inv.potionHealTicks > 0 && f.camDuocTicks === 0) {
    const elapsed = POTION_HEAL_TICKS - inv.potionHealTicks;
    const heal =
      Math.floor((inv.potionHealTotal * (elapsed + 1)) / POTION_HEAL_TICKS) -
      Math.floor((inv.potionHealTotal * elapsed) / POTION_HEAL_TICKS);
    inv.potionHealTicks -= 1;
    if (inv.potionHealTicks === 0) inv.potionHealTotal = 0;
    if (heal > 0) healTamLoFighter(f, heal);
  }

  if (f.hp < f.maxHp && inv.calmTicks >= ITEM_REGEN_CALM_TICKS && hasTamLoItem(f, 'longTamGiap')) {
    const heal = gridAmount(f.maxHp * ITEM_REGEN_PCT_PER_SEC, n);
    if (heal > 0) healTamLoFighter(f, heal);
  }

  // Hồi Xuân Ngọc aura (8m): any ally holder in range heals you once (holders do not stack).
  if (f.hp < f.maxHp) {
    let covered = false;
    for (const o of world.fighters) {
      if (o.teamId !== f.teamId || !isFighterActive(o) || !hasTamLoItem(o, 'hoiXuanNgoc')) continue;
      if (o.id === f.id || distanceBetween(o, f) <= ITEM_AURA_RADIUS + 1e-9) {
        covered = true;
        break;
      }
    }
    if (covered) {
      const heal = gridAmount(f.maxHp * ITEM_AURA_PCT_PER_SEC, n);
      if (heal > 0) healTamLoFighter(f, heal);
    }
  }
}
