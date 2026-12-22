import { TAM_LO_MINION_ID_BASE } from '../sim/tamLo/mapConfig';
import { minionPortraitKey, monsterPortraitKey, structurePortraitKey } from '../render/portraits/objectPortraitKeys';
import { JUNGLE_MONSTER_ID_BASE } from '../sim/tamLo/jungle';
import type { JungleMonsterKind, SimEvent, TamLoLaneId, TamLoStructureTier, TeamId, World } from '../sim/types';

/** Consecutive hero kills by the same hero within this many ticks (10s real at 48 ticks/s) chain into Song/Tam/Tứ/Ngũ Sát. */
export const TAM_LO_MULTIKILL_WINDOW_TICKS = 10 * 48;

export type TamLoFeedKillerIcon = 'hero' | 'tower' | 'minion' | 'monster';

export type TamLoFeedRow =
  | {
      readonly kind: 'kill';
      readonly killerId: number;
      readonly killerIcon: TamLoFeedKillerIcon;
      readonly killerName: string;
      /** 18c: object-portrait key of a minion / tower killer (null when unknown); heroes use `killerId`. */
      readonly killerObjectKey?: string | null;
      readonly killerTeam: TeamId;
      readonly victimId: number;
      readonly victimName: string;
      readonly victimTeam: TeamId;
      readonly assists: number;
    }
  | {
      readonly kind: 'structure';
      /** Team that destroyed the structure. */
      readonly teamId: TeamId;
      readonly structureTier: TamLoStructureTier;
      readonly lane: TamLoLaneId | 'base';
      /** 18c: object-portrait key of the destroyed structure (it belongs to the other team). */
      readonly structureKey?: string;
    }
  | {
      /** 23d: a jungle boss (G Bắc hải cung chủ / H Viking) was slain. */
      readonly kind: 'monster';
      readonly teamId: TeamId;
      readonly killerId: number;
      readonly killerName: string;
      readonly monsterKind: JungleMonsterKind;
    };

/** An i18n key (+ optional params) for the big centre-screen announcement. */
export interface TamLoAnnouncement {
  readonly key: string;
}

export interface TamLoFeedUpdate {
  readonly rows: TamLoFeedRow[];
  readonly announcements: TamLoAnnouncement[];
}

export interface TamLoFeedTracker {
  /** Feed Tam Lộ sim events (in order). `localTeamId` decides the tower announcements (ours / theirs). */
  process(events: readonly SimEvent[], world: World, localTeamId: TeamId): TamLoFeedUpdate;
}

/**
 * Pure (DOM free) kill feed + announcement logic for Tam Lộ:
 * - Khai Huyết on the first hero kill of the match;
 * - Song/Tam/Tứ/Ngũ Sát when one hero chains kills with <= 10s between them;
 * - Đang Hăng Máu / Không Ai Cản Nổi / Huyền Thoại Giang Hồ at 3 / 5 / 8 kills without dying;
 * - Chặn Đứng Chuỗi Hạ when a hero with a streak >= 3 is killed by an enemy hero;
 * - tower lost / taken.
 */
export function createTamLoFeedTracker(): TamLoFeedTracker {
  let firstBloodDone = false;
  const streak = new Map<number, number>();
  const lastKillTick = new Map<number, number>();
  const multiCount = new Map<number, number>();
  /** 23d: kinds of the jungle bosses seen alive (a slain monster may already be pruned from the world). */
  const bossKinds = new Map<number, JungleMonsterKind>();
  const refreshBossKinds = (world: World): void => {
    for (const m of world.tamLo?.monsters ?? []) {
      if (m.monsterKind === 'bacHai' || m.monsterKind === 'viking') bossKinds.set(m.id, m.monsterKind);
    }
  };

  return {
    process(events, world, localTeamId): TamLoFeedUpdate {
      const rows: TamLoFeedRow[] = [];
      const announcements: TamLoAnnouncement[] = [];
      refreshBossKinds(world);
      // Joined / reconnected mid-match: kills made before this tracker existed already used up Khai Huyết.
      if (!firstBloodDone) {
        const total = world.fighters.reduce((n, f) => n + (f.stats?.kills ?? 0), 0);
        const now = events.filter((ev) => ev.type === 'death' && world.fighters.some((f) => f.id === ev.actor)).length;
        if (total > now) firstBloodDone = true;
      }
      for (const ev of events) {
        if (ev.type !== 'death') continue;

        if (ev.actor >= JUNGLE_MONSTER_ID_BASE) {
          const kind = bossKinds.get(ev.actor);
          bossKinds.delete(ev.actor);
          const killer = ev.killerId !== null ? world.fighters.find((f) => f.id === ev.killerId) : undefined;
          if (kind && killer) {
            rows.push({ kind: 'monster', teamId: killer.teamId, killerId: killer.id, killerName: killer.name, monsterKind: kind });
          }
          continue;
        }

        const st = world.structures.find((s) => s.id === ev.actor);
        if (st) {
          if (st.structureKind === 'nexus') continue;
          const destroyer: TeamId = st.teamId === 0 ? 1 : 0;
          rows.push({
            kind: 'structure',
            teamId: destroyer,
            structureTier: st.tier,
            lane: st.lane,
            structureKey: structurePortraitKey(st.tier, st.teamId),
          });
          const own = st.teamId === localTeamId;
          announcements.push({
            key:
              st.structureKind === 'barracks'
                ? own
                  ? 'tamLo.announce.barracksLost'
                  : 'tamLo.announce.barracksTaken'
                : own
                  ? 'tamLo.announce.towerLost'
                  : 'tamLo.announce.towerTaken',
          });
          continue;
        }

        const victim = world.fighters.find((f) => f.id === ev.actor);
        if (!victim) continue; // minion / boss death: no feed line

        const killerHero = ev.killerId !== null ? world.fighters.find((f) => f.id === ev.killerId) : undefined;
        const victimStreak = streak.get(victim.id) ?? 0;
        streak.set(victim.id, 0);
        multiCount.set(victim.id, 0);

        if (killerHero && killerHero.teamId !== victim.teamId) {
          rows.push({
            kind: 'kill',
            killerId: killerHero.id,
            killerIcon: 'hero',
            killerName: killerHero.name,
            killerTeam: killerHero.teamId,
            victimId: victim.id,
            victimName: victim.name,
            victimTeam: victim.teamId,
            assists: ev.assists?.length ?? 0,
          });

          if (!firstBloodDone) {
            firstBloodDone = true;
            announcements.push({ key: 'tamLo.announce.firstBlood' });
          }

          const last = lastKillTick.get(killerHero.id);
          const chained = last !== undefined && ev.tick - last <= TAM_LO_MULTIKILL_WINDOW_TICKS;
          const count = chained ? (multiCount.get(killerHero.id) ?? 0) + 1 : 1;
          multiCount.set(killerHero.id, count);
          lastKillTick.set(killerHero.id, ev.tick);
          if (count >= 2) announcements.push({ key: `tamLo.announce.multi${Math.min(5, count)}` });

          const ks = (streak.get(killerHero.id) ?? 0) + 1;
          streak.set(killerHero.id, ks);
          if (ks === 3 || ks === 5 || ks === 8) announcements.push({ key: `tamLo.announce.streak${ks}` });

          if (victimStreak >= 3) announcements.push({ key: 'tamLo.announce.shutdown' });
        } else {
          // Killed by a tower / the fountain laser / a minion: the dead hero loses their streak, no hero gets credit.
          const byMonster = ev.killerId !== null && ev.killerId >= JUNGLE_MONSTER_ID_BASE;
          const byMinion = !byMonster && ev.killerId !== null && ev.killerId >= TAM_LO_MINION_ID_BASE;
          const killerStruct = ev.killerId !== null ? world.structures.find((s) => s.id === ev.killerId) : undefined;
          const killerTeam: TeamId = killerStruct ? killerStruct.teamId : victim.teamId === 0 ? 1 : 0;
          const killerMinion = byMinion ? world.minions.find((m) => m.id === ev.killerId) : undefined;
          const killerMonster = byMonster ? world.tamLo?.monsters.find((m) => m.id === ev.killerId) : undefined;
          const killerObjectKey = killerMonster
            ? monsterPortraitKey(killerMonster.monsterKind)
            : killerMinion
              ? minionPortraitKey(killerMinion.minionKind, killerMinion.teamId)
              : killerStruct
                ? structurePortraitKey(killerStruct.tier, killerStruct.teamId)
                : null;
          rows.push({
            kind: 'kill',
            killerId: ev.killerId ?? -1,
            killerIcon: byMonster ? 'monster' : byMinion ? 'minion' : 'tower',
            killerObjectKey,
            killerName: '',
            killerTeam,
            victimId: victim.id,
            victimName: victim.name,
            victimTeam: victim.teamId,
            assists: 0,
          });
        }
      }
      return { rows, announcements };
    },
  };
}
