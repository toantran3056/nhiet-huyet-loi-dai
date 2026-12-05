import type { CharacterVariant } from '../render/character';
import type { SimEvent, TeamId, World } from '../sim/types';
import type {
  AiDifficulty,
  FighterMatchStats,
  MatchMode,
  MatchResultSummary,
  OpponentKind,
  TeamSizeOption,
} from './flow';

interface MutableFighterStats {
  totalDamage: number;
  kepCount: number;
  maxRelease: number;
  activeReleaseDmg: number;
  inReleaseCast: boolean;
  whiffCount: number;
  hpPotionsUsed: number;
  critCount: number;
}

function createEmptyFighterStats(): MutableFighterStats {
  return {
    totalDamage: 0,
    kepCount: 0,
    maxRelease: 0,
    activeReleaseDmg: 0,
    inReleaseCast: false,
    whiffCount: 0,
    hpPotionsUsed: 0,
    critCount: 0,
  };
}

function toPublicFighterStats(s: MutableFighterStats): FighterMatchStats {
  return {
    totalDamage: s.totalDamage,
    kepCount: s.kepCount,
    maxRelease: s.maxRelease,
    whiffCount: s.whiffCount,
    hpPotionsUsed: s.hpPotionsUsed,
    critCount: s.critCount,
  };
}

export interface MatchStatsTracker {
  record(events: readonly SimEvent[]): void;
  getFighterStats(): readonly [FighterMatchStats, FighterMatchStats];
  buildSummary(
    world: World,
    playerVariant: CharacterVariant,
    opponentVariant: CharacterVariant,
    opponentKind?: OpponentKind,
    aiDifficulty?: AiDifficulty,
    opponentPotions?: boolean,
    mode?: MatchMode,
    teamSize?: TeamSizeOption
  ): MatchResultSummary;
  reset(): void;
}

/**
 * Accumulates match statistics per side (team 0 vs team 1, or player 0 vs opponent 1 in solo)
 * across all rounds from deterministic `SimEvent`s.
 */
export function createMatchStatsTracker(
  fighterTeams?: ReadonlyMap<number, TeamId>
): MatchStatsTracker {
  let fighters: [MutableFighterStats, MutableFighterStats] = [
    createEmptyFighterStats(),
    createEmptyFighterStats(),
  ];

  const perActorRelease = new Map<number, { activeDmg: number; inRelease: boolean }>();

  const getSlot = (actor: number): MutableFighterStats | null => {
    const team = fighterTeams?.get(actor);
    if (team === 0 || team === 1) {
      return fighters[team];
    }
    return actor === 0 || actor === 1 ? fighters[actor] : null;
  };

  return {
    record(events: readonly SimEvent[]): void {
      for (const ev of events) {
        switch (ev.type) {
          case 'castStart': {
            perActorRelease.set(ev.actor, { activeDmg: 0, inRelease: false });
            const slot = getSlot(ev.actor);
            if (slot) {
              slot.activeReleaseDmg = 0;
              slot.inReleaseCast = false;
            }
            break;
          }
          case 'hit': {
            if (!ev.evaded) {
              const slot = getSlot(ev.actor);
              const actorRel = perActorRelease.get(ev.actor);
              if (slot) {
                slot.totalDamage += ev.dmg;
                if (ev.crit) {
                  slot.critCount += 1;
                }
                if (ev.multiplier > 1 || actorRel?.inRelease) {
                  const nextRel = (actorRel?.activeDmg ?? 0) + ev.dmg;
                  if (actorRel) {
                    actorRel.activeDmg = nextRel;
                  } else {
                    perActorRelease.set(ev.actor, { activeDmg: nextRel, inRelease: true });
                  }
                  slot.activeReleaseDmg = nextRel;
                  if (nextRel > slot.maxRelease) {
                    slot.maxRelease = nextRel;
                  }
                }
              }
            }
            break;
          }
          case 'kep': {
            const slot = getSlot(ev.actor);
            if (slot) {
              slot.kepCount += 1;
            }
            break;
          }
          case 'kepRelease': {
            perActorRelease.set(ev.actor, { activeDmg: 0, inRelease: true });
            const slot = getSlot(ev.actor);
            if (slot) {
              slot.activeReleaseDmg = 0;
              slot.inReleaseCast = true;
            }
            break;
          }
          case 'whiff': {
            const slot = getSlot(ev.actor);
            if (slot) {
              slot.whiffCount += 1;
            }
            break;
          }
          case 'potion': {
            if (ev.kind === 'hp') {
              const slot = getSlot(ev.actor);
              if (slot) {
                slot.hpPotionsUsed += 1;
              }
            }
            break;
          }
        }
      }
    },
    getFighterStats(): readonly [FighterMatchStats, FighterMatchStats] {
      return [toPublicFighterStats(fighters[0]), toPublicFighterStats(fighters[1])];
    },
    buildSummary(
      world: World,
      playerVariant: CharacterVariant,
      opponentVariant: CharacterVariant,
      opponentKind: OpponentKind = 'ai',
      aiDifficulty: AiDifficulty = 'normal',
      opponentPotions = false,
      mode: MatchMode = 'solo',
      teamSize: TeamSizeOption = 1
    ): MatchResultSummary {
      return {
        winner: world.winner,
        scores: [world.scores[0], world.scores[1]],
        roundsPlayed: world.round,
        playerVariant,
        opponentVariant,
        opponentKind,
        aiDifficulty,
        opponentPotions,
        mode,
        teamSize,
        stats: [toPublicFighterStats(fighters[0]), toPublicFighterStats(fighters[1])],
      };
    },
    reset(): void {
      fighters = [createEmptyFighterStats(), createEmptyFighterStats()];
      perActorRelease.clear();
    },
  };
}
