import type { MatchResultSummary, ParticipantStat } from '../game/flow';
import { t } from '../i18n';
import { DEFAULT_CHARACTER_ID, getCharacter } from '../sim/characters';
import type { FighterTier } from '../sim/types';
import styles from './styles/ui.module.css';
import { keepCardFitted } from './fitCard';
import { attachCloudCorners } from './svgIcons';
import { createTamLoItemIcon } from './tamLoItemIcons';
import { bindUiHoverAudio, type UiAudioController } from './uiAudio';

export const TLC_LEADERBOARD_COL_KEYS = [
  'tlc.colRank',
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
  /** 16ak Tam Lộ level (when set the tier column shows "Cấp N"). */
  readonly level?: number;
  /** 16am Tam Lộ: item ids (small icons) and total gold earned. */
  readonly items?: readonly string[];
  readonly goldEarned?: number;
  /** 26a Tam Lộ: assists (shown in the last column instead of the TLC contribution). */
  readonly assists?: number;
}

export interface TlcLeaderboardRowDom {
  readonly tr: HTMLTableRowElement;
  readonly rankTd: HTMLTableCellElement;
  readonly nameTd: HTMLTableCellElement;
  readonly charTd: HTMLTableCellElement;
  readonly tierTd: HTMLTableCellElement;
  readonly killsTd: HTMLTableCellElement;
  readonly deathsTd: HTMLTableCellElement;
  readonly damageTd: HTMLTableCellElement;
  readonly contribTd: HTMLTableCellElement;
  lastKey: string;
}

export interface TlcFactionPanelOptions {
  readonly team: 0 | 1;
  readonly panelTestId: string;
  readonly scoreTestId: string;
  readonly tableTestId: string;
  readonly tbodyTestId: string;
  readonly tableClassName?: string;
  readonly wrapClassName?: string;
  /** 16ak: i18n key of the tier column header (Tam Lộ uses the level column). */
  readonly tierColKey?: string;
  /** 26a: i18n key of the last column header (Tam Lộ: assists instead of contribution). */
  readonly contribColKey?: string;
}

export interface TlcFactionPanelDom {
  readonly panel: HTMLDivElement;
  readonly header: HTMLDivElement;
  readonly scoreEl: HTMLSpanElement;
  readonly tableWrap: HTMLDivElement;
  readonly table: HTMLTableElement;
  readonly tbody: HTMLTableSectionElement;
}

export function compareTlcLeaderboardStats(a: TlcLeaderboardRowData, b: TlcLeaderboardRowData): number {
  return (
    b.contribution - a.contribution ||
    b.kills - a.kills ||
    b.damage - a.damage ||
    a.id - b.id
  );
}

export function createTlcLeaderboardHead(tierColKey = 'tlc.colTier', contribColKey = 'tlc.colContribution'): HTMLTableSectionElement {
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const key of TLC_LEADERBOARD_COL_KEYS) {
    const th = document.createElement('th');
    th.textContent = t(key === 'tlc.colTier' ? tierColKey : key === 'tlc.colContribution' ? contribColKey : key);
    if (key === 'tlc.colName' || key === 'tlc.colChar' || key === 'tlc.colTier') {
      th.style.textAlign = 'left';
    }
    hr.appendChild(th);
  }
  thead.appendChild(hr);
  return thead;
}

export function createTlcFactionPanelDom(opts: TlcFactionPanelOptions): TlcFactionPanelDom {
  const panel = document.createElement('div');
  panel.className = styles.tlcFactionPanel ?? '';
  panel.dataset.testid = opts.panelTestId;
  panel.dataset.team = String(opts.team);

  const header = document.createElement('div');
  header.className = `${styles.tlcFactionHeader ?? ''} ${opts.team === 0 ? (styles.tlcFactionHeaderBlue ?? '') : (styles.tlcFactionHeaderRed ?? '')}`;

  const titleEl = document.createElement('span');
  titleEl.className = styles.tlcFactionTitle ?? '';
  titleEl.textContent = t(opts.team === 0 ? 'tlc.teamBlue' : 'tlc.teamRed');

  const scoreEl = document.createElement('span');
  scoreEl.className = styles.tlcFactionScore ?? '';
  scoreEl.dataset.testid = opts.scoreTestId;
  scoreEl.textContent = t('tlc.panelScore', { score: 0 });
  header.append(titleEl, scoreEl);

  const tableWrap = document.createElement('div');
  tableWrap.className = `${styles.tlcLeaderboardWrap ?? ''} ${opts.wrapClassName ?? ''}`.trim();

  const table = document.createElement('table');
  table.className = `${styles.statsTable ?? ''} ${styles.scoreTable ?? ''} ${styles.tlcLeaderboardTable ?? ''} ${opts.tableClassName ?? ''}`.trim();
  table.dataset.testid = opts.tableTestId;

  const tbody = document.createElement('tbody');
  tbody.dataset.testid = opts.tbodyTestId;

  table.append(createTlcLeaderboardHead(opts.tierColKey, opts.contribColKey), tbody);
  tableWrap.appendChild(table);
  panel.append(header, tableWrap);
  return { panel, header, scoreEl, tableWrap, table, tbody };
}

export function createTlcLeaderboardRowDom(
  fighterId: number,
  rowTestIdPrefix: string = 'score-row-'
): TlcLeaderboardRowDom {
  const tr = document.createElement('tr');
  tr.dataset.testid = `${rowTestIdPrefix}${fighterId}`;

  const rankTd = document.createElement('td');
  rankTd.style.fontWeight = '700';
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

  tr.append(rankTd, nameTd, charTd, tierTd, killsTd, deathsTd, damageTd, contribTd);
  return {
    tr,
    rankTd,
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
  localId: number,
  rank: number = 1,
  selectedTargetId: number | null = null
): void {
  const me = row.id === localId;
  const isTarget = !me && selectedTargetId !== null && row.id === selectedTargetId;
  const charId = row.characterId ?? DEFAULT_CHARACTER_ID;
  const tier = row.tier ?? 'human';
  const key = `${rank}|${row.teamId}|${row.name}|${charId}|${tier}|${row.kills}|${row.deaths}|${row.damage}|${row.contribution}|${row.level ?? 0}|${row.goldEarned ?? 0}|${row.items?.join(',') ?? ''}|${row.assists ?? -1}|${me ? 1 : 0}|${isTarget ? 1 : 0}`;
  if (dom.lastKey === key) return;
  dom.lastKey = key;

  dom.tr.dataset.team = String(row.teamId);
  dom.tr.dataset.rank = String(rank);
  dom.tr.dataset.contribution = String(row.contribution);
  if (me) {
    dom.tr.className = styles.scoreMe ?? '';
    dom.tr.dataset.me = '1';
    delete dom.tr.dataset.target;
  } else if (isTarget) {
    dom.tr.className = styles.scoreTarget ?? '';
    dom.tr.dataset.target = '1';
    delete dom.tr.dataset.me;
  } else {
    dom.tr.className = '';
    delete dom.tr.dataset.me;
    delete dom.tr.dataset.target;
  }

  const ch = getCharacter(charId);
  const tierKey = row.tier ? `tlc.tier.${row.tier}` : 'tlc.tier.human';
  const displayName = me ? `${row.name} (${t('score.you')})` : row.name;

  dom.rankTd.textContent = String(rank);
  dom.nameTd.textContent = displayName;
  dom.nameTd.style.color = row.teamId === 0 ? '#1d4ed8' : '#b91c1c';
  dom.charTd.textContent = t(ch.nameKey);
  dom.tierTd.textContent = row.level !== undefined ? t('tamLo.levelShort', { level: row.level }) : t(tierKey);
  if (row.level !== undefined && row.goldEarned !== undefined) {
    // 16am: gold earned + small item icons under the level.
    const info = document.createElement('div');
    info.style.cssText = 'display:flex;align-items:center;gap:2px;flex-wrap:wrap;font-size:11px;margin-top:2px';
    const goldLabel = document.createElement('span');
    goldLabel.textContent = String(row.goldEarned);
    goldLabel.style.cssText = 'color:#a16207;font-weight:800;margin-right:3px';
    goldLabel.title = t('tamLo.gold');
    info.append(createTamLoItemIcon('gold', 14), goldLabel);
    for (const id of row.items ?? []) info.appendChild(createTamLoItemIcon(id, 16));
    dom.tierTd.appendChild(info);
  }
  dom.killsTd.textContent = String(row.kills);
  dom.deathsTd.textContent = String(row.deaths);
  dom.damageTd.textContent = String(row.damage);
  dom.contribTd.textContent = String(row.assists ?? row.contribution);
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

/** Order Thế Lực Chiến participants by contribution descending (tie-break: kills, damage, id). */
export function sortTlcParticipants(list: readonly ParticipantStat[]): ParticipantStat[] {
  return [...list].sort((a, b) =>
    compareTlcLeaderboardStats(
      { ...a, contribution: a.contribution ?? 0 },
      { ...b, contribution: b.contribution ?? 0 }
    )
  );
}

/**
 * Dual-faction Thế Lực Chiến leaderboard: Phe Xanh on the left, Phe Đỏ on the right,
 * each with faction header + total score, per-faction rank (1..18), and local player highlight.
 */
export function buildTheLucChienLeaderboard(summary: MatchResultSummary): HTMLDivElement {
  const wrap = document.createElement('div');
  wrap.className = styles.tlcDualGrid ?? '';
  wrap.dataset.testid = 'tlc-leaderboard';

  const all = summary.participants ?? [];
  const localId = summary.localFighterId ?? 0;

  for (const team of [0, 1] as const) {
    const teamList = sortTlcParticipants(all.filter((p) => p.teamId === team));
    const panelDom = createTlcFactionPanelDom({
      team,
      panelTestId: team === 0 ? 'tlc-leaderboard-panel-blue' : 'tlc-leaderboard-panel-red',
      scoreTestId: team === 0 ? 'tlc-score-blue' : 'tlc-score-red',
      tableTestId: team === 0 ? 'tlc-leaderboard-table-blue' : 'tlc-leaderboard-table-red',
      tbodyTestId: team === 0 ? 'tlc-leaderboard-tbody-blue' : 'tlc-leaderboard-tbody-red',
      ...(summary.mode === 'tamLo' ? { tierColKey: 'tamLo.level', contribColKey: 'score.colAssists' } : {}),
    });
    panelDom.scoreEl.textContent = t('tlc.panelScore', { score: summary.scores[team] });

    for (let i = 0; i < teamList.length; i += 1) {
      const p = teamList[i]!;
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
          ...(summary.mode === 'tamLo' && p.level !== undefined ? { level: p.level } : {}),
          ...(summary.mode === 'tamLo' && p.goldEarned !== undefined ? { goldEarned: p.goldEarned, items: p.items ?? [] } : {}),
          ...(summary.mode === 'tamLo' ? { assists: p.assists ?? 0 } : {}),
        },
        localId,
        i + 1
      );
      panelDom.tbody.appendChild(rowDom.tr);
    }
    wrap.appendChild(panelDom.panel);
  }

  return wrap;
}

/** 67: Format a Tam Lộ scoreboard row name as "Tên người chơi / Máy + độ khó (Tên tướng)". */
export function formatTamLoScoreboardName(p: Pick<ParticipantStat, 'name' | 'characterId' | 'tier'>): string {
  const charName = t(getCharacter(p.characterId ?? DEFAULT_CHARACTER_ID).nameKey);
  if (p.tier && p.tier !== 'human') {
    const tierLabel = t(`tlc.tier.${p.tier}` as Parameters<typeof t>[0]);
    const hasTier = p.name.toLowerCase().includes(tierLabel.toLowerCase());
    const base = hasTier ? p.name : `${p.name} ${tierLabel}`;
    return `${base} (${charName})`;
  }
  return `${p.name} (${charName})`;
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

  // 26a Tam Lộ: Hạ gục · Bại · Hỗ trợ · Vàng (gold earned) · Sát thương (no kẹp column); other modes unchanged.
  const isTamLo = summary.mode === 'tamLo';
  const colKeys = isTamLo
    ? ['score.colName', 'score.colKills', 'score.colDeaths', 'score.colAssists', 'score.colGold', 'score.colDamage']
    : ['score.colName', 'score.colKills', 'score.colDeaths', 'score.colKep', 'score.colDamage'];
  table.dataset.cols = String(colKeys.length);
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  for (const key of colKeys) {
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
    th.colSpan = colKeys.length;
    th.textContent = `${localId < 0 ? '' : `${t(labelKey)} · `}${t(team === 0 ? 'lobby.teamBlue' : 'lobby.teamRed')}`;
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
      const cells: Array<[string, boolean]> = isTamLo
        ? [
            [formatTamLoScoreboardName(p), true],
            [String(p.kills), false],
            [String(p.deaths), false],
            [String(p.assists ?? 0), false],
            [String(p.goldEarned ?? 0), false],
            [String(p.damage), false],
          ]
        : [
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
  let reopenBtn: HTMLButtonElement | null = null;
  const cleanups: Array<() => void> = [];
  return {
    mount(container: HTMLElement): void {
      if (root) return;
      const { summary } = opts;
      const isTlc = summary.mode === 'theLucChien';
      const isTamLo = summary.mode === 'tamLo';
      const isFaction = isTlc || isTamLo;
      root = document.createElement('div');
      root.className = `${styles.modalBackdrop ?? ''} ${styles.fitBackdrop ?? ''} ${styles.overlayInteractive ?? ''}`;
      root.dataset.testid = 'scoreboard-screen';

      const card = document.createElement('div');
      card.className = `${styles.scrollCard ?? ''} ${styles.resultCard ?? ''} ${styles.fitCard ?? ''} ${isTlc ? (styles.tlcSummaryCard ?? '') : (styles.scoreCard ?? '')}`;
      attachCloudCorners(card);

      const wt = summary.winnerTeam ?? null;
      const banner = document.createElement('h1');
      banner.className = `${styles.scoreBanner ?? ''} ${wt === 0 ? (styles.scoreBannerBlue ?? '') : wt === 1 ? (styles.scoreBannerRed ?? '') : (styles.roundSummaryDraw ?? '')}`;
      banner.dataset.testid = 'score-banner';
      banner.dataset.winnerTeam = wt === null ? '' : String(wt);
      if (isFaction) {
        banner.textContent = wt === null ? t('tlc.draw') : t(wt === 0 ? 'tlc.winBlue' : 'tlc.winRed');
      } else {
        banner.textContent = wt === null ? t('score.tie') : t(wt === 0 ? 'score.winBlue' : 'score.winRed');
      }

      const scoreEl = document.createElement('div');
      scoreEl.className = styles.resultScore ?? '';
      scoreEl.textContent = isFaction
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
      if (isFaction) {
        // 66: Allow hiding/reopening the post-match summary in Tam Lộ and Thế Lực Chiến to explore the arena freely.
        const hideBtn = document.createElement('button');
        hideBtn.type = 'button';
        hideBtn.className = styles.btnSecondary ?? '';
        hideBtn.dataset.testid = 'btn-hide-result';
        hideBtn.textContent = t('result.hideSummary');

        reopenBtn = document.createElement('button');
        reopenBtn.type = 'button';
        reopenBtn.className = `${styles.btnPrimary ?? ''} ${styles.overlayInteractive ?? ''}`;
        reopenBtn.dataset.testid = 'btn-show-result';
        reopenBtn.textContent = t('result.showSummary');
        reopenBtn.style.cssText =
          'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:80;display:none;padding:0.42rem 1.05rem;font-size:0.85rem;';

        const setHidden = (hidden: boolean): void => {
          if (root) root.style.display = hidden ? 'none' : '';
          if (reopenBtn) reopenBtn.style.display = hidden ? 'inline-flex' : 'none';
        };
        const onHide = (): void => {
          opts.uiAudio.playClick();
          setHidden(true);
        };
        const onShow = (): void => {
          opts.uiAudio.playClick();
          setHidden(false);
        };
        hideBtn.addEventListener('click', onHide);
        reopenBtn.addEventListener('click', onShow);
        cleanups.push(
          bindUiHoverAudio(hideBtn, opts.uiAudio),
          bindUiHoverAudio(reopenBtn, opts.uiAudio),
          () => {
            hideBtn.removeEventListener('click', onHide);
            reopenBtn?.removeEventListener('click', onShow);
          }
        );
        actions.appendChild(hideBtn);
        container.appendChild(reopenBtn);
      }

      if (isTlc) {
        const tlcN =
          Math.max(
            summary.participants?.filter((p) => p.teamId === 0).length ?? 0,
            summary.participants?.filter((p) => p.teamId === 1).length ?? 0
          ) || 18;
        const modeEl = document.createElement('div');
        modeEl.className = styles.resultDifficulty ?? '';
        const reasonText = summary.winReason === 'bossLarge' ? ` · ${t('tlc.winReasonBossLarge')}` : '';
        modeEl.textContent = `${t('select.modeTheLucChien')} · ${tlcN}v${tlcN}${reasonText}`;
        if (summary.winReason) {
          modeEl.dataset.winReason = summary.winReason;
        }
        card.append(banner, scoreEl, modeEl, buildTheLucChienLeaderboard(summary), actions);
      } else {
        card.append(banner, scoreEl, buildScoreboardTable(summary), actions);
      }
      root.appendChild(card);
      container.appendChild(root);
      cleanups.push(keepCardFitted(root, card));
    },
    unmount(): void {
      for (const fn of cleanups) fn();
      cleanups.length = 0;
      root?.remove();
      root = null;
      reopenBtn?.remove();
      reopenBtn = null;
    },
  };
}
