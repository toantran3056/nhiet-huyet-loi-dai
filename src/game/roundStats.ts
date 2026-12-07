import type { SimEvent, TeamId, World } from '../sim/types';

export interface RoundFighterSummaryRow {
  readonly id: number;
  readonly name: string;
  readonly characterId: string;
  readonly teamId: TeamId;
  readonly damage: number;
  readonly kills: number;
  readonly hpPotionsUsed: number;
}

export interface RoundSummaryData {
  readonly round: number;
  readonly winnerTeam: TeamId | null;
  readonly scores: readonly [number, number];
  readonly participants: readonly RoundFighterSummaryRow[];
}

export interface RoundStatsSnapshot {
  readonly trackedRound: number;
  readonly prevEndDamage: ReadonlyMap<number, number>;
  readonly prevEndKills: ReadonlyMap<number, number>;
  readonly potions: ReadonlyMap<number, number>;
  readonly lastSummary: RoundSummaryData | null;
}

export interface RoundStatsTracker {
  initFromWorld(world: World): void;
  record(events: readonly SimEvent[], world: World): void;
  buildProvisionalSummary(world: World): RoundSummaryData;
  getLastRoundSummary(): RoundSummaryData | null;
  cloneState(): RoundStatsSnapshot;
  restoreState(snap: RoundStatsSnapshot): void;
  syncAfterSnapshot(world: World): void;
}

function resolveEventWinnerTeam(
  ev: Extract<SimEvent, { type: 'roundEnd' }>,
  world: Pick<World, 'fighters'>
): TeamId | null {
  if (ev.winnerTeam !== undefined) {
    return ev.winnerTeam;
  }
  if (ev.winner === null) {
    return null;
  }
  const f = world.fighters.find((item) => item.id === ev.winner);
  if (f) return f.teamId;
  return ev.winner === 0 || ev.winner === 1 ? ev.winner : null;
}

function resolveAliveWinnerTeam(world: Pick<World, 'fighters'>): TeamId | null {
  const alive0 = world.fighters.some((f) => f.teamId === 0 && f.state !== 'dead' && f.hp > 0);
  const alive1 = world.fighters.some((f) => f.teamId === 1 && f.state !== 'dead' && f.hp > 0);
  if (alive0 && !alive1) return 0;
  if (alive1 && !alive0) return 1;
  return null;
}

/**
 * Tracks per-round combat statistics (damage dealt, kills, HP potions drunk) from deterministic
 * `World` stats + `SimEvent`s with snapshot/restore support for online rollback safety.
 */
export function createRoundStatsTracker(): RoundStatsTracker {
  let trackedRound = 1;
  let prevEndDamage = new Map<number, number>();
  let prevEndKills = new Map<number, number>();
  let potions = new Map<number, number>();
  let lastSummary: RoundSummaryData | null = null;

  const buildRows = (world: World): RoundFighterSummaryRow[] =>
    world.fighters.map((f) => ({
      id: f.id,
      name: f.name,
      characterId: f.characterId,
      teamId: f.teamId,
      damage: Math.max(0, f.stats.damage - (prevEndDamage.get(f.id) ?? 0)),
      kills: Math.max(0, f.stats.kills - (prevEndKills.get(f.id) ?? 0)),
      hpPotionsUsed: potions.get(f.id) ?? 0,
    }));

  return {
    initFromWorld(world: World): void {
      trackedRound = world.round;
      prevEndDamage = new Map();
      prevEndKills = new Map();
      potions = new Map();
      for (const f of world.fighters) {
        prevEndDamage.set(f.id, f.stats.damage);
        prevEndKills.set(f.id, f.stats.kills);
        potions.set(f.id, 0);
      }
      lastSummary = null;
    },
    record(events: readonly SimEvent[], world: World): void {
      for (const ev of events) {
        switch (ev.type) {
          case 'roundStart': {
            trackedRound = ev.round;
            potions.clear();
            for (const f of world.fighters) {
              potions.set(f.id, 0);
            }
            lastSummary = null;
            break;
          }
          case 'potion': {
            if (ev.kind === 'hp') {
              potions.set(ev.actor, (potions.get(ev.actor) ?? 0) + 1);
            }
            break;
          }
          case 'roundEnd': {
            const participants = buildRows(world);
            for (const f of world.fighters) {
              prevEndDamage.set(f.id, f.stats.damage);
              prevEndKills.set(f.id, f.stats.kills);
            }
            lastSummary = {
              round: ev.round,
              winnerTeam: resolveEventWinnerTeam(ev, world),
              scores: [world.scores[0], world.scores[1]],
              participants,
            };
            break;
          }
        }
      }
    },
    buildProvisionalSummary(world: World): RoundSummaryData {
      return {
        round: world.round,
        winnerTeam: resolveAliveWinnerTeam(world),
        scores: [world.scores[0], world.scores[1]],
        participants: buildRows(world),
      };
    },
    getLastRoundSummary(): RoundSummaryData | null {
      return lastSummary;
    },
    cloneState(): RoundStatsSnapshot {
      return {
        trackedRound,
        prevEndDamage: new Map(prevEndDamage),
        prevEndKills: new Map(prevEndKills),
        potions: new Map(potions),
        lastSummary,
      };
    },
    restoreState(snap: RoundStatsSnapshot): void {
      trackedRound = snap.trackedRound;
      prevEndDamage = new Map(snap.prevEndDamage);
      prevEndKills = new Map(snap.prevEndKills);
      potions = new Map(snap.potions);
      lastSummary = snap.lastSummary;
    },
    syncAfterSnapshot(world: World): void {
      if (world.round !== trackedRound) {
        trackedRound = world.round;
        potions.clear();
        for (const f of world.fighters) {
          prevEndDamage.set(f.id, f.stats.damage);
          prevEndKills.set(f.id, f.stats.kills);
          potions.set(f.id, 0);
        }
        lastSummary = world.phase === 'roundEnd' ? this.buildProvisionalSummary(world) : null;
      } else if (world.phase === 'roundEnd' && lastSummary === null) {
        lastSummary = this.buildProvisionalSummary(world);
      } else if (world.phase !== 'roundEnd') {
        lastSummary = null;
      }
    },
  };
}
