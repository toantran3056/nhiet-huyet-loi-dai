import type { MatchResultSummary, ParticipantStat } from '../game/flow';
import { t } from '../i18n';
import { DEFAULT_CHARACTER_ID, getCharacter } from '../sim/characters';
import type { FighterTier } from '../sim/types';
import styles from './styles/ui.module.css';
import { attachCloudCorners } from './svgIcons';
import { bindUiHoverAudio, type UiAudioController } from './uiAudio';

export const TLC_LEADERBOARD_COL_KEYS = [
  'tlc.colName',
  'tlc.colChar',
  'tlc.colTier',
  'tlc.colKills',
  'tlc.colDeaths',
  'tlc.colDamage',
  'tlc.colContribution',
] as const;

export interface TlcLeaderboardRowData {
  readonly id: number;
  readonly name: string;
  readonly teamId: 0 | 1;
  readonly characterId?: string;
  readonly tier?: FighterTier;
  readonly kills: number;
  readonly deaths: number;
  readonly damage: number;
  readonly contribution: number;
}

export interface TlcLeaderboardRowDom {
  readonly tr: HTMLTableRowElement;
  readonly nameTd: HTMLTableCellElement;
  readonly charTd: HTMLTableCellElement;
  readonly tierTd: HTMLTableCellElement;
  readonly killsTd: HTMLTableCellElement;
  readonly deathsTd: HTMLTableCellElement;
  readonly damageTd: HTMLTableCellElement;
  readonly contribTd: HTMLTableCellElement;
  lastKey: string;
}

export function compareTlcLeaderboardStats(a: TlcLeaderboardRowData, b: TlcLeaderboardRowData): number {
  return (
    b.contribution - a.contribution ||
    b.kills - a.kills ||
    b.damage - a.damage ||
    a.id - b.id
  );
}

export function createTlcLeaderboardHead(): HTMLTableSectionElement {
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const key of TLC_LEADERBOARD_COL_KEYS) {
    const th = document.createElement('th');
    th.textContent = t(key);
    if (key === 'tlc.colName' || key === 'tlc.colChar' || key === 'tlc.colTier') {
      th.style.textAlign = 'left';
    }
    hr.appendChild(th);
  }
  thead.appendChild(hr);
  return thead;
}

export function createTlcLeaderboardRowDom(
  fighterId: number,
  rowTestIdPrefix: string = 'score-row-'
): TlcLeaderboardRowDom {
  const tr = document.createElement('tr');
  tr.dataset.testid = `${rowTestIdPrefix}${fighterId}`;

  const nameTd = document.createElement('td');
  nameTd.className = styles.scoreName ?? '';
  nameTd.style.fontWeight = '700';
  const charTd = document.createElement('td');
  charTd.className = styles.scoreName ?? '';
  const tierTd = document.createElement('td');
  tierTd.className = styles.scoreName ?? '';
  const killsTd = document.createElement('td');
  const deathsTd = document.createElement('td');
  const damageTd = document.createElement('td');
  const contribTd = document.createElement('td');

  tr.append(nameTd, charTd, tierTd, killsTd, deathsTd, damageTd, contribTd);
  return {
    tr,
    nameTd,
    charTd,
    tierTd,
    killsTd,
    deathsTd,
    damageTd,
    contribTd,
    lastKey: '',
  };
}

export function syncTlcLeaderboardRowDom(
  dom: TlcLeaderboardRowDom,
  row: TlcLeaderboardRowData,
  localId: number
): void {
  const me = row.id === localId;
  const charId = row.characterId ?? DEFAULT_CHARACTER_ID;
  const tier = row.tier ?? 'human';
  const key = `${row.teamId}|${row.name}|${charId}|${tier}|${row.kills}|${row.deaths}|${row.damage}|${row.contribution}|${me ? 1 : 0}`;
  if (dom.lastKey === key) return;
  dom.lastKey = key;

  dom.tr.dataset.team = String(row.teamId);
  dom.tr.dataset.contribution = String(row.contribution);
  if (me) {
    dom.tr.className = styles.scoreMe ?? '';
    dom.tr.dataset.me = '1';
  } else {
    dom.tr.className = '';
    delete dom.tr.dataset.me;
  }

  const ch = getCharacter(charId);
  const tierKey = row.tier ? `tlc.tier.${row.tier}` : 'tlc.tier.human';
  const teamTag = row.teamId === 0 ? t('tlc.teamBlue') : t('tlc.teamRed');
  const displayName = me ? `${row.name} (${t('score.you')})` : row.name;

  dom.nameTd.textContent = `${displayName} · ${teamTag}`;
  dom.nameTd.style.color = row.teamId === 0 ? '#1d4ed8' : '#b91c1c';
  dom.charTd.textContent = t(ch.nameKey);
  dom.tierTd.textContent = t(tierKey);
  dom.killsTd.textContent = String(row.kills);
  dom.deathsTd.textContent = String(row.deaths);
  dom.damageTd.textContent = String(row.damage);
  dom.contribTd.textContent = String(row.contribution);
}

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
  return [...list].sort((a, b) =>
    compareTlcLeaderboardStats(
      { ...a, contribution: a.contribution ?? 0 },
      { ...b, contribution: b.contribution ?? 0 }
    )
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
  table.className = `${styles.statsTable ?? ''} ${styles.scoreTable ?? ''} ${styles.tlcLeaderboardTable ?? ''}`;
  table.dataset.testid = 'tlc-leaderboard-table';

  table.appendChild(createTlcLeaderboardHead());

  const tbody = document.createElement('tbody');
  for (const p of list) {
    const rowDom = createTlcLeaderboardRowDom(p.id, 'score-row-');
    syncTlcLeaderboardRowDom(
      rowDom,
      {
        id: p.id,
        name: p.name,
        teamId: p.teamId,
        characterId: p.characterId,
        tier: p.tier,
        kills: p.kills,
        deaths: p.deaths,
        damage: p.damage,
        contribution: p.contribution ?? 0,
      },
      localId
    );
    tbody.appendChild(rowDom.tr);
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
      const isTlc = summary.mode === 'theLucChien';
      root = document.createElement('div');
      root.className = `${styles.modalBackdrop ?? ''} ${styles.overlayInteractive ?? ''}`;
      root.dataset.testid = 'scoreboard-screen';

      const card = document.createElement('div');
      card.className = `${styles.scrollCard ?? ''} ${styles.resultCard ?? ''} ${isTlc ? (styles.tlcSummaryCard ?? '') : (styles.scoreCard ?? '')}`;
      attachCloudCorners(card);

      const wt = summary.winnerTeam ?? null;
      const banner = document.createElement('h1');
      banner.className = `${styles.scoreBanner ?? ''} ${wt === 0 ? (styles.scoreBannerBlue ?? '') : wt === 1 ? (styles.scoreBannerRed ?? '') : (styles.roundSummaryDraw ?? '')}`;
      banner.dataset.testid = 'score-banner';
      banner.dataset.winnerTeam = wt === null ? '' : String(wt);
      if (isTlc) {
        banner.textContent = wt === null ? t('tlc.draw') : t(wt === 0 ? 'tlc.winBlue' : 'tlc.winRed');
      } else {
        banner.textContent = wt === null ? t('score.tie') : t(wt === 0 ? 'score.winBlue' : 'score.winRed');
      }

      const scoreEl = document.createElement('div');
      scoreEl.className = styles.resultScore ?? '';
      scoreEl.textContent = isTlc
        ? `${t('tlc.teamBlue')} ${summary.scores[0]} – ${summary.scores[1]} ${t('tlc.teamRed')}`
        : t('result.score', { p1: summary.scores[0], p2: summary.scores[1] });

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

      if (isTlc) {
        const modeEl = document.createElement('div');
        modeEl.className = styles.resultDifficulty ?? '';
        modeEl.textContent = `${t('select.modeTheLucChien')} · 18v18`;
        card.append(banner, scoreEl, modeEl, buildTheLucChienLeaderboard(summary), actions);
      } else {
        card.append(banner, scoreEl, buildScoreboardTable(summary), actions);
      }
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
