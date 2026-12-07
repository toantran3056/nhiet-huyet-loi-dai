import type { MatchResultSummary, ParticipantStat } from '../game/flow';
import { t } from '../i18n';
import { DEFAULT_CHARACTER_ID, getCharacter } from '../sim/characters';
import styles from './styles/ui.module.css';
import { attachCloudCorners } from './svgIcons';
import { bindUiHoverAudio, type UiAudioController } from './uiAudio';

/** Order rows: my team first, then by damage descending (stable by id). */
export function sortParticipants(
  list: readonly ParticipantStat[],
  localTeam: 0 | 1
): { mine: ParticipantStat[]; enemy: ParticipantStat[] } {
  const cmp = (a: ParticipantStat, b: ParticipantStat): number => b.damage - a.damage || a.id - b.id;
  return {
    mine: list.filter((p) => p.teamId === localTeam).sort(cmp),
    enemy: list.filter((p) => p.teamId !== localTeam).sort(cmp),
  };
}

/** Order Thế Lực Chiến participants globally by contribution descending (tie-break: kills, damage, id). */
export function sortTlcParticipants(list: readonly ParticipantStat[]): ParticipantStat[] {
  return [...list].sort(
    (a, b) =>
      (b.contribution ?? 0) - (a.contribution ?? 0) ||
      b.kills - a.kills ||
      b.damage - a.damage ||
      a.id - b.id
  );
}

/**
 * Full Thế Lực Chiến leaderboard (7 columns: Tên, Nhân vật, Độ khó/Người, Hạ, Bị hạ, Sát thương, Cống hiến),
 * sorted globally by contribution descending and highlighting the local player's row.
 */
export function buildTheLucChienLeaderboard(summary: MatchResultSummary): HTMLDivElement {
  const wrap = document.createElement('div');
  wrap.className = styles.tlcLeaderboardWrap ?? '';

  const list = sortTlcParticipants(summary.participants ?? []);
  const localId = summary.localFighterId ?? 0;

  const table = document.createElement('table');
  table.className = `${styles.statsTable ?? ''} ${styles.scoreTable ?? ''}`;
  table.dataset.testid = 'tlc-leaderboard-table';

  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  const colKeys = [
    'tlc.colName',
    'tlc.colChar',
    'tlc.colTier',
    'tlc.colKills',
    'tlc.colDeaths',
    'tlc.colDamage',
    'tlc.colContribution',
  ] as const;
  for (const key of colKeys) {
    const th = document.createElement('th');
    th.textContent = t(key);
    if (key === 'tlc.colName' || key === 'tlc.colChar' || key === 'tlc.colTier') {
      th.style.textAlign = 'left';
    }
    hr.appendChild(th);
  }
  thead.appendChild(hr);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  for (const p of list) {
    const tr = document.createElement('tr');
    tr.dataset.testid = `score-row-${p.id}`;
    tr.dataset.team = String(p.teamId);
    tr.dataset.contribution = String(p.contribution ?? 0);
    const me = p.id === localId;
    if (me) {
      tr.className = styles.scoreMe ?? '';
      tr.dataset.me = '1';
    }

    const ch = getCharacter(p.characterId ?? DEFAULT_CHARACTER_ID);
    const tierKey = p.tier ? `tlc.tier.${p.tier}` : 'tlc.tier.human';
    const teamTag = p.teamId === 0 ? t('tlc.teamBlue') : t('tlc.teamRed');
    const displayName = me ? `${p.name} (${t('score.you')})` : p.name;

    const cells: Array<{ text: string; left?: boolean; teamDot?: 0 | 1 }> = [
      { text: `${displayName} · ${teamTag}`, left: true, teamDot: p.teamId },
      { text: t(ch.nameKey), left: true },
      { text: t(tierKey), left: true },
      { text: String(p.kills) },
      { text: String(p.deaths) },
      { text: String(p.damage) },
      { text: String(p.contribution ?? 0) },
    ];
    for (const c of cells) {
      const td = document.createElement('td');
      td.textContent = c.text;
      if (c.left) {
        td.className = styles.scoreName ?? '';
      }
      if (c.teamDot !== undefined) {
        td.style.color = c.teamDot === 0 ? '#1d4ed8' : '#b91c1c';
        td.style.fontWeight = '700';
      }
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  wrap.appendChild(table);
  return wrap;
}

/** Scoreboard table of ALL participants (bots included), grouped by team, my team first. */
export function buildScoreboardTable(summary: MatchResultSummary): HTMLTableElement {
  const list = summary.participants ?? [];
  const localId = summary.localFighterId ?? 0;
  const localTeam = list.find((p) => p.id === localId)?.teamId ?? 0;
  const { mine, enemy } = sortParticipants(list, localTeam);

  const table = document.createElement('table');
  table.className = `${styles.statsTable ?? ''} ${styles.scoreTable ?? ''}`;
  table.dataset.testid = 'score-table';

  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const key of ['score.colName', 'score.colKills', 'score.colDeaths', 'score.colKep', 'score.colDamage']) {
    const th = document.createElement('th');
    th.textContent = t(key);
    if (key === 'score.colName') th.style.textAlign = 'left';
    hr.appendChild(th);
  }
  thead.appendChild(hr);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  const addGroup = (rows: ParticipantStat[], team: 0 | 1, labelKey: string): void => {
    if (rows.length === 0) return;
    const head = document.createElement('tr');
    head.className = `${styles.scoreTeamHead ?? ''} ${team === 0 ? (styles.scoreTeamHeadBlue ?? '') : (styles.scoreTeamHeadRed ?? '')}`;
    head.dataset.testid = `score-team-${team}`;
    const th = document.createElement('th');
    th.colSpan = 5;
    th.textContent = `${t(labelKey)} · ${t(team === 0 ? 'lobby.teamBlue' : 'lobby.teamRed')}`;
    head.appendChild(th);
    tbody.appendChild(head);
    for (const p of rows) {
      const tr = document.createElement('tr');
      tr.dataset.testid = `score-row-${p.id}`;
      tr.dataset.team = String(p.teamId);
      const me = p.id === localId;
      if (me) {
        tr.className = styles.scoreMe ?? '';
        tr.dataset.me = '1';
      }
      const cells: Array<[string, boolean]> = [
        [me ? `${p.name} (${t('score.you')})` : p.name, true],
        [String(p.kills), false],
        [String(p.deaths), false],
        [String(p.bestKep), false],
        [String(p.damage), false],
      ];
      for (const [text, isName] of cells) {
        const td = document.createElement('td');
        td.textContent = text;
        if (isName) td.className = styles.scoreName ?? '';
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
  };
  addGroup(mine, localTeam, 'score.myTeam');
  addGroup(enemy, localTeam === 0 ? 1 : 0, 'score.enemyTeam');
  table.appendChild(tbody);
  return table;
}

export interface ScoreboardScreenOptions {
  readonly summary: MatchResultSummary;
  readonly uiAudio: UiAudioController;
  readonly onBack: () => void;
}

export interface ScoreboardScreenHandle {
  mount(container: HTMLElement): void;
  unmount(): void;
}

/** End-of-match scoreboard modal: winning team banner, all participants, "Trở lại" button. */
export function createScoreboardScreen(opts: ScoreboardScreenOptions): ScoreboardScreenHandle {
  let root: HTMLDivElement | null = null;
  const cleanups: Array<() => void> = [];
  return {
    mount(container: HTMLElement): void {
      if (root) return;
      const { summary } = opts;
      root = document.createElement('div');
      root.className = `${styles.modalBackdrop ?? ''} ${styles.overlayInteractive ?? ''}`;
      root.dataset.testid = 'scoreboard-screen';

      const card = document.createElement('div');
      card.className = `${styles.scrollCard ?? ''} ${styles.resultCard ?? ''} ${styles.scoreCard ?? ''}`;
      attachCloudCorners(card);

      const wt = summary.winnerTeam ?? null;
      const banner = document.createElement('h1');
      banner.className = `${styles.scoreBanner ?? ''} ${wt === 0 ? (styles.scoreBannerBlue ?? '') : (styles.scoreBannerRed ?? '')}`;
      banner.dataset.testid = 'score-banner';
      banner.dataset.winnerTeam = wt === null ? '' : String(wt);
      banner.textContent = wt === null ? t('score.tie') : t(wt === 0 ? 'score.winBlue' : 'score.winRed');

      const scoreEl = document.createElement('div');
      scoreEl.className = styles.resultScore ?? '';
      scoreEl.textContent = t('result.score', { p1: summary.scores[0], p2: summary.scores[1] });

      const actions = document.createElement('div');
      actions.className = styles.resultActions ?? '';
      const back = document.createElement('button');
      back.type = 'button';
      back.className = styles.btnPrimary ?? '';
      back.dataset.testid = 'btn-score-back';
      back.textContent = t('score.back');
      const onClick = (): void => {
        opts.uiAudio.playClick();
        opts.onBack();
      };
      back.addEventListener('click', onClick);
      cleanups.push(bindUiHoverAudio(back, opts.uiAudio), () => back.removeEventListener('click', onClick));
      actions.appendChild(back);

      card.append(banner, scoreEl, buildScoreboardTable(summary), actions);
      root.appendChild(card);
      container.appendChild(root);
    },
    unmount(): void {
      for (const fn of cleanups) fn();
      cleanups.length = 0;
      root?.remove();
      root = null;
    },
  };
}
