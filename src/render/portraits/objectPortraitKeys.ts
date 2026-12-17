/**
 * 18c: portrait keys for non-hero objects (minions, structures, bosses). Pure data - no three.js - so the HUD, the kill feed
 * and the tests can share them. Every key maps to an image rendered from that object's OWN in-game model; a missing image is
 * never replaced by another object's (e.g. a hero's) portrait.
 */
import type { JungleMonsterKind, MinionKind, TamLoStructureTier, TeamId } from '../../sim/types';

export type ObjectPortraitMap = ReadonlyMap<string, string>;

export const MINION_PORTRAIT_KINDS: readonly MinionKind[] = ['melee', 'ranged', 'siege', 'brute'];
export const STRUCTURE_PORTRAIT_TIERS: readonly TamLoStructureTier[] = ['outer', 'inner', 'barracks', 'nexus'];

export function minionPortraitKey(kind: MinionKind, team: TeamId): string {
  return `minion:${kind}:${team}`;
}

export function structurePortraitKey(tier: TamLoStructureTier, team: TeamId): string {
  return `structure:${tier}:${team}`;
}

export type TargetPortraitRef =
  | { readonly kind: 'hero'; readonly id: number }
  | { readonly kind: 'boss'; readonly id: number }
  | { readonly kind: 'minion'; readonly minionKind: MinionKind; readonly teamId: TeamId }
  | { readonly kind: 'structure'; readonly tier: TamLoStructureTier; readonly teamId: TeamId }
  /** 23d jungle monster (no portrait images yet: the card stays an empty frame). */
  | { readonly kind: 'monster'; readonly monsterKind: JungleMonsterKind };

/** Key of the portrait a target card must show: fighter id (heroes + bosses) or an object key. */
export function targetPortraitKey(ref: TargetPortraitRef): string {
  switch (ref.kind) {
    case 'hero':
    case 'boss':
      return `fighter:${ref.id}`;
    case 'minion':
      return minionPortraitKey(ref.minionKind, ref.teamId);
    case 'structure':
      return structurePortraitKey(ref.tier, ref.teamId);
    case 'monster':
      return `monster:${ref.monsterKind}`;
  }
}

/**
 * Image URL for a target card, or null while it is not ready (the card then stays an empty team-coloured frame).
 * Heroes and bosses look up their own fighter id only; minions / structures look up only their own type + team key.
 */
export function resolveTargetPortraitUrl(
  ref: TargetPortraitRef,
  fighterPortraits: ReadonlyMap<number, string | null>,
  objectPortraits: ObjectPortraitMap
): string | null {
  if (ref.kind === 'hero' || ref.kind === 'boss') return fighterPortraits.get(ref.id) ?? null;
  return objectPortraits.get(targetPortraitKey(ref)) ?? null;
}
