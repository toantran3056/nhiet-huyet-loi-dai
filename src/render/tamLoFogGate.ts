import type { TeamId, World } from '../sim/types';
import {
  isActorVisibleToTeam,
  isStealthedFrom,
  isTamLoFighterBodyVisibleToTeam,
  isTamLoPointVisibleToTeam,
} from '../sim/tamLo/vision';
import { findTamLoWardByTargetId, isTamLoWardVisibleToTeam } from '../sim/tamLo/wards';

/**
 * 16ap Tam Lộ fog gate for every render-only cue (VFX, floating text, SFX). Pure + render-only: never mutates the sim.
 * Rule of thumb: an effect belonging to ONE enemy actor is shown only while that actor is visible to the local team; an effect
 * between two actors shows its impact when the target is shown, and its travelling part only while its position is visible.
 */

type GateWorld = Pick<World, 'fighters'> & {
  readonly config?: Pick<World['config'], 'mode'>;
  readonly phase?: World['phase'];
} & Partial<Pick<World, 'minions' | 'structures' | 'bosses'>>;

export interface FogActorRef {
  readonly teamId: TeamId;
}

/** Look up any combat actor (fighter, minion, boss, structure) by id without importing the presenter. */
export function lookupFogActor(world: GateWorld, id: number): (FogActorRef & object) | undefined {
  for (let i = 0; i < world.fighters.length; i += 1) if (world.fighters[i]!.id === id) return world.fighters[i]!;
  const minions = world.minions ?? [];
  for (let i = 0; i < minions.length; i += 1) if (minions[i]!.id === id) return minions[i]!;
  const bosses = world.bosses ?? [];
  for (let i = 0; i < bosses.length; i += 1) if (bosses[i]!.id === id) return bosses[i]!;
  const structures = world.structures ?? [];
  for (let i = 0; i < structures.length; i += 1) if (structures[i]!.id === id) return structures[i]!;
  return undefined;
}

/**
 * Is `actor` shown to `viewerTeam`? Non-tamLo modes and own-team actors: always. Structures: always (static map objects).
 * Fighters use the body rule (corpses are positional), minions and bosses use the sim visibility mask.
 */
export function isTamLoActorShownToTeam(world: GateWorld, actor: FogActorRef & object, viewerTeam: TeamId): boolean {
  if (actor.teamId === viewerTeam) return true;
  if (isStealthedFrom(world, actor, viewerTeam)) return false;
  if (world.config?.mode !== 'tamLo') return true;
  if ('structureKind' in actor) return true;
  if ('characterId' in actor && 'state' in actor && 'cast' in actor && world.minions && world.structures) {
    return isTamLoFighterBodyVisibleToTeam(world as World, actor as World['fighters'][number], viewerTeam);
  }
  return isActorVisibleToTeam(world, actor, viewerTeam);
}

/** Same as {@link isTamLoActorShownToTeam} by id. An unknown id (already removed) counts as shown so legacy cues are unchanged. */
export function isTamLoActorIdShownToTeam(world: GateWorld, id: number, viewerTeam: TeamId): boolean {
  const a = lookupFogActor(world, id);
  if (!a) return true;
  if (world.config?.mode !== 'tamLo') return !isStealthedFrom(world, a, viewerTeam);
  return isTamLoActorShownToTeam(world, a, viewerTeam);
}

/** Travelling projectile / beam point / ground-effect centre: shown while its position is visible to the viewer team. */
export function isTamLoPointShownToTeam(world: GateWorld, x: number, z: number, viewerTeam: TeamId): boolean {
  if (world.config?.mode !== 'tamLo' || !world.minions || !world.structures) return true;
  return isTamLoPointVisibleToTeam(world as World, x, z, viewerTeam);
}

/**
 * Effect between two actors (hit spark, damage number, hit sound): show the impact when the TARGET is shown (visible enemy
 * or any ally, even when the attacker hides in the fog). If the target is hidden nothing is shown, whoever the attacker is.
 */
export function shouldShowTamLoImpact(world: GateWorld, targetId: number, viewerTeam: TeamId): boolean {
  return isTamLoActorIdShownToTeam(world, targetId, viewerTeam);
}

/**
 * 16as: Impact gate when the target actor may already be removed from `world` (e.g. a killed minion).
 * Uses {@link isTamLoActorShownToTeam} while the actor exists, otherwise gates by its resolved world point.
 */
export function shouldShowTamLoTargetAtPoint(
  world: GateWorld,
  targetId: number,
  x: number,
  z: number,
  viewerTeam: TeamId,
): boolean {
  if (world.config?.mode !== 'tamLo') return isTamLoActorIdShownToTeam(world, targetId, viewerTeam);
  const ward = findTamLoWardByTargetId(world as World, targetId);
  if (ward) return isTamLoWardVisibleToTeam(world as World, ward, viewerTeam);
  const a = lookupFogActor(world, targetId);
  if (a) return isTamLoActorShownToTeam(world, a, viewerTeam);
  return isTamLoPointShownToTeam(world, x, z, viewerTeam);
}

/** Effect that belongs to its caster only (cast flash, dash trail, spear launch, aura): shown only while the caster is shown. */
export function shouldShowTamLoCasterFx(world: GateWorld, actorId: number, viewerTeam: TeamId): boolean {
  return isTamLoActorIdShownToTeam(world, actorId, viewerTeam);
}

/**
 * 16as: Caster-bound gate when the caster actor may have been removed; falls back to point visibility when missing.
 */
export function shouldShowTamLoCasterAtPoint(
  world: GateWorld,
  actorId: number,
  x: number,
  z: number,
  viewerTeam: TeamId,
): boolean {
  if (world.config?.mode !== 'tamLo') return isTamLoActorIdShownToTeam(world, actorId, viewerTeam);
  const a = lookupFogActor(world, actorId);
  if (a) return isTamLoActorShownToTeam(world, a, viewerTeam);
  return isTamLoPointShownToTeam(world, x, z, viewerTeam);
}

/** Ground-target effect (AOE zone / circle): show when the caster is shown or its centre lies in a visible point. */
export function shouldShowTamLoGroundFx(
  world: GateWorld,
  casterId: number | null,
  x: number,
  z: number,
  viewerTeam: TeamId,
): boolean {
  if (world.config?.mode !== 'tamLo') {
    return casterId === null || isTamLoActorIdShownToTeam(world, casterId, viewerTeam);
  }
  if (casterId !== null && isTamLoActorIdShownToTeam(world, casterId, viewerTeam) && lookupFogActor(world, casterId)) {
    return true;
  }
  return isTamLoPointShownToTeam(world, x, z, viewerTeam);
}
