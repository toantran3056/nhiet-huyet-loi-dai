import type { MatchResultSummary } from '../game/flow';
import { t } from '../i18n';
import styles from './styles/ui.module.css';
import { buildScoreboardTable, buildTheLucChienLeaderboard } from './ScoreboardScreen';
import { keepCardFitted } from './fitCard';
import { attachCloudCorners } from './svgIcons';
import { bindUiHoverAudio, type UiAudioController } from './uiAudio';

export interface ResultScreenOptions {
  readonly summary: MatchResultSummary;
  readonly uiAudio: UiAudioController;
  readonly onRematch: () => void;
  readonly onExitToSelect: () => void;
}

export interface ResultScreenHandle {
  mount(container: HTMLElement): void;
  unmount(): void;
}

/**
 * Post-match outcome screen showing Thắng / Bại, round score, two-sided statistics table,
 * Rematch (preserving configuration) and Exit to Character Select buttons.
 */
export function createResultScreen(opts: ResultScreenOptions): ResultScreenHandle {
  let root: HTMLDivElement | null = null;
  let reopenBtn: HTMLButtonElement | null = null;
  const cleanups: Array<() => void> = [];

  return {
    mount(container: HTMLElement): void {
      if (root) return;
      const { summary } = opts;
      const isTlcMode = summary.mode === 'theLucChien';
      const isTamLoMode = summary.mode === 'tamLo';
      const isFactionMode = isTlcMode || isTamLoMode;

      root = document.createElement('div');
      root.className = `${styles.modalBackdrop ?? ''} ${styles.fitBackdrop ?? ''} ${styles.overlayInteractive ?? ''}`;
      root.dataset.testid = 'result-screen';

      const card = document.createElement('div');
      card.className = `${styles.scrollCard ?? ''} ${styles.resultCard ?? ''} ${styles.fitCard ?? ''} ${isTlcMode ? (styles.tlcSummaryCard ?? '') : ''}`;
      attachCloudCorners(card);

      const isWin = isFactionMode ? summary.winnerTeam === 0 : summary.winner === 0;
      const isLose = isFactionMode ? summary.winnerTeam === 1 : summary.winner === 1;
      const watched = summary.localFighterId !== undefined && summary.localFighterId < 0;
      const outcomeEl = document.createElement('h1');
      if (watched && !isFactionMode) {
        outcomeEl.className = `${styles.resultOutcome ?? ''} ${isWin ? (styles.scoreBannerBlue ?? '') : isLose ? (styles.scoreBannerRed ?? '') : (styles.roundSummaryDraw ?? '')}`;
        outcomeEl.dataset.testid = 'result-outcome';
        outcomeEl.textContent = t(isWin ? 'score.winBlue' : isLose ? 'score.winRed' : 'score.tie');
      } else if (isFactionMode) {
        const wt = summary.winnerTeam ?? null;
        outcomeEl.className = `${styles.resultOutcome ?? ''} ${wt === 0 ? (styles.scoreBannerBlue ?? '') : wt === 1 ? (styles.scoreBannerRed ?? '') : (styles.roundSummaryDraw ?? '')}`;
        outcomeEl.dataset.testid = 'result-outcome';
        outcomeEl.textContent = wt === 0 ? t('tlc.winBlue') : wt === 1 ? t('tlc.winRed') : t('tlc.draw');
      } else {
        outcomeEl.className = `${styles.resultOutcome ?? ''} ${isWin ? (styles.resultWin ?? '') : (styles.resultLose ?? '')}`;
        outcomeEl.dataset.testid = 'result-outcome';
        outcomeEl.textContent = isWin ? t('result.win') : isLose ? t('result.lose') : t('result.draw');
      }

      const scoreEl = document.createElement('div');
      scoreEl.className = styles.resultScore ?? '';
      scoreEl.dataset.testid = 'result-score';
      scoreEl.textContent = isFactionMode
        ? `${t('tlc.teamBlue')} ${summary.scores[0]} – ${summary.scores[1]} ${t('tlc.teamRed')}`
        : t('result.score', {
            p1: summary.scores[0],
            p2: summary.scores[1],
          });

      const modeEl = document.createElement('div');
      modeEl.className = styles.resultDifficulty ?? '';
      modeEl.dataset.testid = 'result-difficulty';
      const isTeamMode = summary.mode === 'team';
      if (isTamLoMode) {
        const reasonText = summary.winReason === 'nexus' ? ` · ${t('tamLo.winReasonNexus')}` : '';
        modeEl.textContent = `${t('select.modeTamLo')} · 5v5${reasonText}`;
        if (summary.winReason) {
          modeEl.dataset.winReason = summary.winReason;
        }
      } else if (isTlcMode) {
        const tlcN =
          Math.max(
            summary.participants?.filter((p) => p.teamId === 0).length ?? 0,
            summary.participants?.filter((p) => p.teamId === 1).length ?? 0
          ) || 18;
        const reasonText = summary.winReason === 'bossLarge' ? ` · ${t('tlc.winReasonBossLarge')}` : '';
        modeEl.textContent = `${t('select.modeTheLucChien')} · ${tlcN}v${tlcN}${reasonText}`;
        if (summary.winReason) {
          modeEl.dataset.winReason = summary.winReason;
        }
      } else if (isTeamMode) {
        modeEl.textContent = t('result.teamMode', { n: summary.teamSize ?? 5 });
      } else {
        const oppKind = summary.opponentKind ?? 'ai';
        if (oppKind === 'ai') {
          const diff = summary.aiDifficulty ?? 'normal';
          const diffKey =
            diff === 'easy'
              ? 'select.diffEasy'
              : diff === 'hard'
                ? 'select.diffHard'
                : 'select.diffNormal';
          modeEl.textContent = t(watched ? 'result.watched' : 'result.opponentAi', { difficulty: t(diffKey) });
        } else {
          modeEl.textContent = t(
            summary.opponentPotions ? 'result.opponentDummyPot' : 'result.opponentDummy'
          );
        }
      }

      const table = document.createElement('table');
      table.className = styles.statsTable ?? '';
      table.dataset.testid = 'result-stats-table';

      const thead = document.createElement('thead');
      const headRow = document.createElement('tr');
      const thStat = document.createElement('th');
      thStat.style.textAlign = 'left';
      thStat.textContent = t('result.statCol');
      const thP1 = document.createElement('th');
      thP1.textContent = isTeamMode || watched
        ? t('result.teamBlueCol')
        : `${t('result.playerCol')} (${t(summary.playerVariant === 'azure' ? 'select.variantAzure' : 'select.variantCrimson')})`;
      const thP2 = document.createElement('th');
      thP2.textContent = isTeamMode || watched
        ? t('result.teamRedCol')
        : `${t('result.opponentCol')} (${t(summary.opponentVariant === 'azure' ? 'select.variantAzure' : 'select.variantCrimson')})`;
      headRow.append(thStat, thP1, thP2);
      thead.appendChild(headRow);
      table.appendChild(thead);

      const tbody = document.createElement('tbody');
      const [s0, s1] = summary.stats;
      const rows: ReadonlyArray<readonly [string, number, number]> = [
        [t('result.totalDamage'), s0.totalDamage, s1.totalDamage],
        [t('result.kepCount'), s0.kepCount, s1.kepCount],
        [t('result.maxRelease'), s0.maxRelease, s1.maxRelease],
        [t('result.whiffCount'), s0.whiffCount, s1.whiffCount],
        [t('result.potionsUsed'), s0.hpPotionsUsed, s1.hpPotionsUsed],
      ];

      for (const [label, v0, v1] of rows) {
        const tr = document.createElement('tr');
        const tdL = document.createElement('td');
        tdL.textContent = label;
        const td0 = document.createElement('td');
        td0.textContent = String(v0);
        const td1 = document.createElement('td');
        td1.textContent = String(v1);
        tr.append(tdL, td0, td1);
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);

      const actions = document.createElement('div');
      actions.className = styles.resultActions ?? '';

      const rematchBtn = document.createElement('button');
      rematchBtn.type = 'button';
      rematchBtn.className = styles.btnPrimary ?? '';
      rematchBtn.dataset.testid = 'btn-rematch';
      rematchBtn.textContent = t('result.rematch');
      const onRematch = () => {
        opts.uiAudio.playClick();
        opts.onRematch();
      };
      rematchBtn.addEventListener('click', onRematch);

      const exitBtn = document.createElement('button');
      exitBtn.type = 'button';
      exitBtn.className = isTlcMode ? (styles.btnPrimary ?? '') : (styles.btnSecondary ?? '');
      exitBtn.dataset.testid = 'btn-result-select';
      exitBtn.textContent = isTlcMode ? t('tlc.backLobby') : t('result.backToSelect');
      const onExit = () => {
        opts.uiAudio.playClick();
        opts.onExitToSelect();
      };
      exitBtn.addEventListener('click', onExit);

      cleanups.push(
        bindUiHoverAudio(rematchBtn, opts.uiAudio),
        bindUiHoverAudio(exitBtn, opts.uiAudio),
        () => {
          rematchBtn.removeEventListener('click', onRematch);
          exitBtn.removeEventListener('click', onExit);
        }
      );

      if (isTlcMode) {
        actions.append(exitBtn, rematchBtn);
        card.append(outcomeEl, scoreEl, modeEl, buildTheLucChienLeaderboard(summary), actions);
      } else {
        actions.append(rematchBtn, exitBtn);
        const useScoreboard = (isTeamMode || isTamLoMode) && (summary.participants?.length ?? 0) > 0;
        card.append(outcomeEl, scoreEl, modeEl, useScoreboard ? buildScoreboardTable(summary) : table, actions);
      }
      if (isFactionMode) {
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
