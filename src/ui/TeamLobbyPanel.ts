import type { AiDifficulty, TeamSizeOption } from '../game/flow';
import { formatTeamBotDisplayName, t } from '../i18n';
import { isCharacterSelectable } from '../sim/characters';
import { createBotCharSelect } from './CharacterPicker';
import styles from './styles/ui.module.css';
import { attachCloudCorners } from './svgIcons';
import { bindUiHoverAudio, type UiAudioController } from './uiAudio';

export interface TeamLobbyPanelOptions {
  readonly uiAudio: UiAudioController;
  readonly initialTeamSize: TeamSizeOption;
  readonly initialBlueAiDifficulties: readonly AiDifficulty[];
  readonly initialRedAiDifficulties: readonly AiDifficulty[];
  readonly initialBlueBotCharacters: readonly string[];
  readonly initialRedBotCharacters: readonly string[];
  readonly onBlueSlotCharacterChange: (slotIndex: number, characterId: string) => void;
  readonly onRedSlotCharacterChange: (slotIndex: number, characterId: string) => void;
  readonly onTeamSizeChange: (size: TeamSizeOption) => void;
  readonly onBlueSlotDifficultyChange: (slotIndex: number, difficulty: AiDifficulty) => void;
  readonly onRedSlotDifficultyChange: (slotIndex: number, difficulty: AiDifficulty) => void;
}

export interface TeamLobbyPanelHandle {
  readonly root: HTMLDivElement;
  sync(
    teamSize: TeamSizeOption,
    blueAiDifficulties: readonly AiDifficulty[],
    redAiDifficulties: readonly AiDifficulty[]
  ): void;
  dispose(): void;
}

const TEAM_SIZES: readonly TeamSizeOption[] = [1, 2, 3, 4, 5];
const DIFF_OPTIONS: ReadonlyArray<readonly [AiDifficulty, string]> = [
  ['easy', 'select.diffEasy'],
  ['normal', 'select.diffNormal'],
  ['hard', 'select.diffHard'],
];

/**
 * Reusable 2-column Team Lobby panel (Team Blue vs Team Red, size 1v1..5v5, per-slot AI difficulty).
 * Designed for offline Team Mode (09a) and direct reuse in online rooms (9c).
 */
export function createTeamLobbyPanel(opts: TeamLobbyPanelOptions): TeamLobbyPanelHandle {
  const root = document.createElement('div');
  root.className = `${styles.scrollCard ?? ''} ${styles.teamLobbyCard ?? ''} ${styles.overlayInteractive ?? ''}`;
  root.dataset.testid = 'team-lobby';
  attachCloudCorners(root);

  const cleanups: Array<() => void> = [];

  let curSize = opts.initialTeamSize;
  let curBlue = [...opts.initialBlueAiDifficulties];
  let curRed = [...opts.initialRedAiDifficulties];
  const curBlueChars = [...opts.initialBlueBotCharacters];
  const curRedChars = [...opts.initialRedBotCharacters];

  // Top bar: Title + Size 1v1..5v5
  const topBar = document.createElement('div');
  topBar.className = styles.teamLobbyTopBar ?? '';

  const titleEl = document.createElement('h2');
  titleEl.className = styles.teamLobbyTitle ?? '';
  titleEl.textContent = t('lobby.title');

  const sizeRow = document.createElement('div');
  sizeRow.className = styles.teamSizeRow ?? '';
  const sizeLabel = document.createElement('span');
  sizeLabel.className = styles.teamSizeLabel ?? '';
  sizeLabel.textContent = `${t('select.teamSizeLabel')}:`;
  sizeRow.appendChild(sizeLabel);

  const sizeBtns = new Map<TeamSizeOption, HTMLButtonElement>();
  for (const n of TEAM_SIZES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.testid = `team-size-${n}`;
    b.textContent = t('select.teamSizeValue', { n });
    const onClick = () => {
      opts.uiAudio.playClick();
      curSize = n;
      opts.onTeamSizeChange(n);
      renderAll();
    };
    b.addEventListener('click', onClick);
    cleanups.push(bindUiHoverAudio(b, opts.uiAudio), () => b.removeEventListener('click', onClick));
    sizeBtns.set(n, b);
    sizeRow.appendChild(b);
  }

  topBar.append(titleEl, sizeRow);

  // Columns container: Team Blue | Team Red
  const columns = document.createElement('div');
  columns.className = styles.lobbyColumns ?? '';

  const blueCol = document.createElement('div');
  blueCol.className = styles.lobbyColumn ?? '';
  blueCol.dataset.testid = 'lobby-col-blue';

  const redCol = document.createElement('div');
  redCol.className = styles.lobbyColumn ?? '';
  redCol.dataset.testid = 'lobby-col-red';

  columns.append(blueCol, redCol);
  root.append(topBar, columns);

  let slotCleanups: Array<() => void> = [];
  const clearSlotCleanups = () => {
    for (const fn of slotCleanups) fn();
    slotCleanups = [];
  };

  const makeBotSlotRow = (
    teamKey: 'blue' | 'red',
    slotIdx: number,
    displayNum: number,
    difficulty: AiDifficulty,
    onDiffSelect: (d: AiDifficulty) => void,
    charId: string,
    onCharSelect: (id: string) => void
  ): HTMLDivElement => {
    const row = document.createElement('div');
    row.className = styles.lobbySlotRow ?? '';
    row.dataset.testid = `lobby-${teamKey}-slot-${slotIdx}`;

    const top = document.createElement('div');
    top.className = styles.lobbySlotTop ?? '';
    const nm = document.createElement('div');
    nm.className = styles.lobbySlotName ?? '';
    nm.textContent = formatTeamBotDisplayName(difficulty, displayNum, teamKey === 'blue' ? 0 : 1);
    top.appendChild(nm);

    const diffRow = document.createElement('div');
    diffRow.className = styles.lobbyDiffRow ?? '';
    for (const [dVal, dKey] of DIFF_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `${styles.lobbyDiffBtn ?? ''} ${dVal === difficulty ? (styles.lobbyDiffBtnActive ?? '') : ''}`;
      btn.dataset.testid = `lobby-${teamKey}-${slotIdx}-diff-${dVal}`;
      btn.textContent = t(dKey);
      const fn = () => {
        opts.uiAudio.playClick();
        onDiffSelect(dVal);
      };
      btn.addEventListener('click', fn);
      slotCleanups.push(
        bindUiHoverAudio(btn, opts.uiAudio),
        () => btn.removeEventListener('click', fn)
      );
      diffRow.appendChild(btn);
    }

    const charSel = createBotCharSelect({
      selectedId: charId,
      isSelectable: isCharacterSelectable,
      onPick: (id) => {
        opts.uiAudio.playClick();
        onCharSelect(id);
      },
      testId: `lobby-${teamKey}-${slotIdx}-char`,
    });
    charSel.style.flex = 'none';
    charSel.style.width = '7.2rem';
    top.appendChild(charSel);

    row.append(top, diffRow);
    return row;
  };

  const renderAll = () => {
    clearSlotCleanups();

    for (const [n, btn] of sizeBtns) {
      btn.className = `${styles.teamSizeBtn ?? ''} ${n === curSize ? (styles.teamSizeBtnActive ?? '') : ''}`;
    }

    // Team Blue column
    const blueNodes: HTMLElement[] = [];
    const blueHdr = document.createElement('div');
    blueHdr.className = `${styles.lobbyColHeader ?? ''} ${styles.lobbyColHeaderBlue ?? ''}`;
    blueHdr.textContent = `${t('lobby.teamBlue')} (${curSize}/${curSize})`;
    blueNodes.push(blueHdr);

    // Slot 0 = Player
    const playerRow = document.createElement('div');
    playerRow.className = `${styles.lobbySlotRow ?? ''} ${styles.lobbySlotPlayer ?? ''}`;
    playerRow.dataset.testid = 'lobby-blue-slot-0';
    const pTop = document.createElement('div');
    pTop.className = styles.lobbySlotTop ?? '';
    const pName = document.createElement('div');
    pName.className = styles.lobbySlotName ?? '';
    pName.textContent = t('lobby.playerSlot');
    const pBadge = document.createElement('span');
    pBadge.className = styles.lobbyPlayerBadge ?? '';
    pBadge.textContent = t('lobby.you');
    pTop.append(pName, pBadge);
    playerRow.appendChild(pTop);
    blueNodes.push(playerRow);

    for (let i = 1; i < curSize; i += 1) {
      const botIdx = i - 1;
      const diff = curBlue[botIdx] ?? 'normal';
      blueNodes.push(
        makeBotSlotRow('blue', i, i + 1, diff, (nextDiff) => {
          curBlue[botIdx] = nextDiff;
          opts.onBlueSlotDifficultyChange(botIdx, nextDiff);
          renderAll();
        }, curBlueChars[botIdx] ?? 'thietThuong', (id) => {
          curBlueChars[botIdx] = id;
          opts.onBlueSlotCharacterChange(botIdx, id);
        })
      );
    }
    blueCol.replaceChildren(...blueNodes);

    // Team Red column
    const redNodes: HTMLElement[] = [];
    const redHdr = document.createElement('div');
    redHdr.className = `${styles.lobbyColHeader ?? ''} ${styles.lobbyColHeaderRed ?? ''}`;
    redHdr.textContent = `${t('lobby.teamRed')} (${curSize}/${curSize})`;
    redNodes.push(redHdr);

    for (let j = 0; j < curSize; j += 1) {
      const diff = curRed[j] ?? 'normal';
      redNodes.push(
        makeBotSlotRow('red', j, j + 1, diff, (nextDiff) => {
          curRed[j] = nextDiff;
          opts.onRedSlotDifficultyChange(j, nextDiff);
          renderAll();
        }, curRedChars[j] ?? 'thietThuong', (id) => {
          curRedChars[j] = id;
          opts.onRedSlotCharacterChange(j, id);
        })
      );
    }
    redCol.replaceChildren(...redNodes);
  };

  renderAll();

  return {
    root,
    sync(
      teamSize: TeamSizeOption,
      blueAiDifficulties: readonly AiDifficulty[],
      redAiDifficulties: readonly AiDifficulty[]
    ): void {
      curSize = teamSize;
      curBlue = [...blueAiDifficulties];
      curRed = [...redAiDifficulties];
      renderAll();
    },
    dispose(): void {
      clearSlotCleanups();
      for (const fn of cleanups) fn();
      cleanups.length = 0;
    },
  };
}
