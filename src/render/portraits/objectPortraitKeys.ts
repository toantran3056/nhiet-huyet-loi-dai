/**
 * 18c: portrait keys for non-hero objects (minions, structures, bosses). Pure data - no three.js - so the HUD, the kill feed
 * and the tests can share them. Every key maps to an image rendered from that object's OWN in-game model; a missing image is
 * never replaced by another object's (e.g. a hero's) portrait.
 */
import { assetUrl } from '../../assetUrl';
import type { JungleMonsterKind, MinionKind, TamLoStructureTier, TeamId } from '../../sim/types';

export type ObjectPortraitMap = ReadonlyMap<string, string>;

export const MINION_PORTRAIT_KINDS: readonly MinionKind[] = ['melee', 'ranged', 'siege', 'brute'];
export const STRUCTURE_PORTRAIT_TIERS: readonly TamLoStructureTier[] = ['outer', 'inner', 'barracks', 'nexus'];

/** Task 33a: static WebP portrait icons for all 12 Tam Lộ jungle monster kinds (<= 20 KB each). */
export const MONSTER_PORTRAIT_PATHS: Readonly<Record<JungleMonsterKind, string>> = {
  coc: '/tamlo/portraits/quai-coc.webp',
  sonTac: '/tamlo/portraits/quai-son-tac.webp',
  huyetLang: '/tamlo/portraits/quai-huyet-lang.webp',
  huyetLangNho: '/tamlo/portraits/quai-huyet-lang.webp',
  ung: '/tamlo/portraits/quai-xich-ung.webp',
  ungNho: '/tamlo/portraits/quai-xich-ung.webp',
  thucNhanHoa: '/tamlo/portraits/quai-thuc-nhan-hoa.webp',
  diNhan: '/tamlo/portraits/quai-di-nhan.webp',
  diNhanNho: '/tamlo/portraits/quai-di-nhan-nho.webp',
  bacHai: '/tamlo/portraits/quai-bac-hai.webp',
  viking: '/tamlo/portraits/quai-viking.webp',
  daMieu: '/tamlo/portraits/quai-da-mieu.webp',
};

export function monsterPortraitKey(kind: JungleMonsterKind): string {
  return `monster:${kind}`;
}

export function monsterPortraitUrl(kind: JungleMonsterKind): string {
  return assetUrl(MONSTER_PORTRAIT_PATHS[kind]);
}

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
  /** 23d/33a jungle monster portrait key. */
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
      return monsterPortraitKey(ref.monsterKind);
  }
}

/**
 * Image URL for a target card, or null while it is not ready (the card then stays an empty team-coloured frame).
 * Heroes and bosses look up their own fighter id only; minions / structures look up only their own type + team key;
 * jungle monsters fall back to their pre-rendered WebP icon URL.
 */
export function resolveTargetPortraitUrl(
  ref: TargetPortraitRef,
  fighterPortraits: ReadonlyMap<number, string | null>,
  objectPortraits: ObjectPortraitMap
): string | null {
  if (ref.kind === 'hero' || ref.kind === 'boss') return fighterPortraits.get(ref.id) ?? null;
  const fromMap = objectPortraits.get(targetPortraitKey(ref));
  if (fromMap) return fromMap;
  if (ref.kind === 'monster') return monsterPortraitUrl(ref.monsterKind);
  return null;
}
