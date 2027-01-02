import type { RoundFighterSummaryRow, RoundSummaryData } from '../game/roundStats';
import { t } from '../i18n';
import { getCharacter } from '../sim/characters';
import { TICKS_PER_REAL_SEC } from '../sim/config';
import { fitCard } from './fitCard';
import styles from './styles/ui.module.css';
import { attachCloudCorners } from './svgIcons';

export interface RoundSummaryScreenOptions {
  readonly localPlayerId?: number;
}

export interface RoundSummaryScreenHandle {
  mount(container: HTMLElement): void;
  update(summary: RoundSummaryData | null, ticksLeft?: number): void;
  unmount(): void;
}

function sortRoundRows(
  list: readonly RoundFighterSummaryRow[],
  localTeam: 0 | 1
): { mine: RoundFighterSummaryRow[]; enemy: RoundFighterSummaryRow[] } {
  const cmp = (a: RoundFighterSummaryRow, b: RoundFighterSummaryRow): number =>
    b.damage - a.damage || a.id - b.id;
  return {
    mine: list.filter((p) => p.teamId === localTeam).sort(cmp),
    enemy: list.filter((p) => p.teamId !== localTeam).sort(cmp),
  };
}

function buildContentKey(summary: RoundSummaryData, localId: number): string {
  const parts = [
    String(summary.round),
    String(summary.winnerTeam ?? 'draw'),
    `${summary.scores[0]}-${summary.scores[1]}`,
    String(localId),
  ];
  for (const p of summary.participants) {
    parts.push(`${p.id}:${p.name}:${p.characterId}:${p.teamId}:${p.damage}:${p.kills}:${p.hpPotionsUsed}`);
  }
  return parts.join('|');
}

/**
 * Inter-round (3s / 180 base ticks) summary overlay shown between non-final rounds:
 * round winner team, current match score, countdown, and per-fighter round stats
 * (name, character, damage dealt in round, kills, HP potions drunk).
 */
export function createRoundSummaryScreen(
  opts: RoundSummaryScreenOptions = {}
): RoundSummaryScreenHandle {
  const localId = opts.localPlayerId ?? 0;

  let root: HTMLDivElement | null = null;
  let bannerEl: HTMLHeadingElement | null = null;
  let scoreEl: HTMLDivElement | null = null;
  let timerEl: HTMLDivElement | null = null;
  let tbodyEl: HTMLTableSectionElement | null = null;
  let lastContentKey = '';
  let lastSec = -1;
  let visible = false;
  let cardEl: HTMLDivElement | null = null;
  const fit = (): void => {
    if (visible && root && cardEl) fitCard(root, cardEl);
  };

  const renderSummary = (summary: RoundSummaryData): void => {
    if (!bannerEl || !scoreEl || !tbodyEl) return;

    const wt = summary.winnerTeam;
    bannerEl.className = `${styles.scoreBanner ?? ''} ${styles.roundSummaryBanner ?? ''} ${
      wt === 0
        ? (styles.scoreBannerBlue ?? '')
        : wt === 1
          ? (styles.scoreBannerRed ?? '')
          : (styles.roundSummaryDraw ?? '')
    }`;
    bannerEl.dataset.winnerTeam = wt === null ? '' : String(wt);
    bannerEl.textContent =
      wt === null
        ? t('roundSummary.draw', { round: summary.round })
        : t(wt === 0 ? 'roundSummary.winBlue' : 'roundSummary.winRed', { round: summary.round });

    scoreEl.textContent = t('result.score', {
      p1: summary.scores[0],
      p2: summary.scores[1],
    });

    const localTeam = summary.participants.find((p) => p.id === localId)?.teamId ?? 0;
    const { mine, enemy } = sortRoundRows(summary.participants, localTeam);
    const bodyNodes: HTMLTableRowElement[] = [];

    const appendGroup = (rows: RoundFighterSummaryRow[], team: 0 | 1, labelKey: string): void => {
      if (rows.length === 0) return;
      const head = document.createElement('tr');
      head.className = `${styles.scoreTeamHead ?? ''} ${
        team === 0 ? (styles.scoreTeamHeadBlue ?? '') : (styles.scoreTeamHeadRed ?? '')
      }`;
      head.dataset.testid = `round-summary-team-${team}`;
      const th = document.createElement('th');
      th.colSpan = 5;
      th.textContent = `${localId < 0 ? '' : `${t(labelKey)} · `}${t(team === 0 ? 'lobby.teamBlue' : 'lobby.teamRed')}`;
      head.appendChild(th);
      bodyNodes.push(head);

      for (const p of rows) {
        const tr = document.createElement('tr');
        tr.dataset.testid = `round-summary-row-${p.id}`;
        tr.dataset.team = String(p.teamId);
        const me = p.id === localId;
        if (me) {
          tr.className = styles.scoreMe ?? '';
          tr.dataset.me = '1';
        }
        const charName = t(getCharacter(p.characterId).nameKey);
        const cells: Array<[string, boolean]> = [
          [me ? `${p.name} (${t('score.you')})` : p.name, true],
          [charName, true],
          [String(p.damage), false],
          [String(p.kills), false],
          [String(p.hpPotionsUsed), false],
        ];
        for (const [text, leftAlign] of cells) {
          const td = document.createElement('td');
          td.textContent = text;
          if (leftAlign) td.className = styles.scoreName ?? '';
          tr.appendChild(td);
        }
        bodyNodes.push(tr);
      }
    };

    appendGroup(mine, localTeam, 'score.myTeam');
    appendGroup(enemy, localTeam === 0 ? 1 : 0, 'score.enemyTeam');
    tbodyEl.replaceChildren(...bodyNodes);
  };

  return {
    mount(container: HTMLElement): void {
      if (root) return;
      root = document.createElement('div');
      root.className = `${styles.roundSummaryBackdrop ?? ''} ${styles.fitBackdrop ?? ''}`;
      root.dataset.testid = 'round-summary-screen';
      root.dataset.visible = 'false';
      root.style.display = 'none';

      const card = document.createElement('div');
      card.className = `${styles.scrollCard ?? ''} ${styles.resultCard ?? ''} ${styles.scoreCard ?? ''} ${styles.roundSummaryCard ?? ''} ${styles.fitCard ?? ''}`;
      cardEl = card;
      attachCloudCorners(card);

      bannerEl = document.createElement('h2');
      bannerEl.dataset.testid = 'round-summary-banner';

      scoreEl = document.createElement('div');
      scoreEl.className = styles.resultScore ?? '';
      scoreEl.dataset.testid = 'round-summary-score';

      timerEl = document.createElement('div');
      timerEl.className = styles.roundSummaryTimer ?? '';
      timerEl.dataset.testid = 'round-summary-timer';

      const table = document.createElement('table');
      table.className = `${styles.statsTable ?? ''} ${styles.scoreTable ?? ''}`;
      table.dataset.testid = 'round-summary-table';

      const thead = document.createElement('thead');
      const hr = document.createElement('tr');
      const cols: ReadonlyArray<readonly [string, boolean]> = [
        ['score.colName', true],
        ['roundSummary.colChar', true],
        ['roundSummary.colDamage', false],
        ['score.colKills', false],
        ['roundSummary.colPotions', false],
      ];
      for (const [key, leftAlign] of cols) {
        const th = document.createElement('th');
        th.textContent = t(key);
        if (leftAlign) th.style.textAlign = 'left';
        hr.appendChild(th);
      }
      thead.appendChild(hr);

      tbodyEl = document.createElement('tbody');
      table.append(thead, tbodyEl);

      card.append(bannerEl, scoreEl, timerEl, table);
      root.appendChild(card);
      container.appendChild(root);
      window.addEventListener('resize', fit);
    },
    update(summary: RoundSummaryData | null, ticksLeft: number = 0): void {
      if (!root) return;
      if (!summary) {
        if (visible) {
          visible = false;
          root.style.display = 'none';
          root.dataset.visible = 'false';
          lastContentKey = '';
          lastSec = -1;
        }
        return;
      }

      if (!visible) {
        visible = true;
        root.style.display = 'flex';
        root.dataset.visible = 'true';
      }

      const key = buildContentKey(summary, localId);
      if (key !== lastContentKey) {
        lastContentKey = key;
        renderSummary(summary);
        fit();
      }

      if (timerEl) {
        const sec = Math.max(1, Math.ceil(Math.max(1, ticksLeft) / TICKS_PER_REAL_SEC));
        if (sec !== lastSec) {
          lastSec = sec;
          timerEl.textContent = t('roundSummary.nextIn', { sec });
        }
      }
    },
    unmount(): void {
      window.removeEventListener('resize', fit);
      root?.remove();
      cardEl = null;
      root = null;
      bannerEl = null;
      scoreEl = null;
      timerEl = null;
      tbodyEl = null;
      lastContentKey = '';
      lastSec = -1;
      visible = false;
    },
  };
}
